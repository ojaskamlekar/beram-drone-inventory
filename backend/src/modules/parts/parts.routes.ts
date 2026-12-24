import { Router } from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { query, withTransaction } from '../../config/db';
import { emitEvent } from '../../config/socket';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import {
  getPartStock,
  lockPartsOrdered,
  syncLowStockAndAutoDraft,
} from '../../services/stockService';
import { actorFromReq, diffFields, emitAuditEvent, logAudit } from '../../services/auditService';
import { badRequest, notFound } from '../../utils/errors';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.use(requireAuth);

export const PART_CATEGORIES = [
  'Batteries',
  'Propellers',
  'Motors',
  'ESCs',
  'Frames',
  'Cameras',
] as const;

const createPartSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    part_code: z.string().trim().min(2).max(50),
    category: z.enum(PART_CATEGORIES),
    unit_price: z.coerce.number().min(0).max(1000000),
    minimum_stock_level: z.coerce.number().int().min(0).max(100000),
    reorder_quantity: z.coerce.number().int().positive().max(100000).optional(),
    rack_location: z.string().trim().min(1).max(40),
    description: z.string().trim().max(500).optional().nullable(),
    default_supplier_id: z.string().uuid().optional().nullable(),
  })
  .strict();

const updatePartSchema = createPartSchema.partial().strict();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const lowStockOnly = req.query.low_stock === 'true';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(
        `(p.name ILIKE $${params.length} OR p.part_code ILIKE $${params.length} OR p.rack_location ILIKE $${params.length})`
      );
    }
    if (category && category !== 'all') {
      params.push(category);
      conditions.push(`p.category = $${params.length}`);
    }
    if (lowStockOnly) {
      conditions.push(`COALESCE(ps.current_stock, 0) < p.minimum_stock_level`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT p.*,
              COALESCE(ps.current_stock, 0)::INTEGER AS current_stock,
              (COALESCE(ps.current_stock, 0) < p.minimum_stock_level) AS is_low_stock,
              (COALESCE(ps.current_stock, 0) * p.unit_price)::NUMERIC(14,2) AS stock_value,
              s.name AS default_supplier_name,
              draft_po.id AS open_draft_po_id,
              draft_po.po_number AS open_draft_po_number
       FROM parts p
       LEFT JOIN part_stock_view ps ON ps.part_id = p.id
       LEFT JOIN suppliers s ON s.id = p.default_supplier_id
       LEFT JOIN LATERAL (
         SELECT po.id, po.po_number
         FROM purchase_orders po
         LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
         WHERE po.status = 'draft' AND (po.auto_for_part_id = p.id OR poi.part_id = p.id)
         ORDER BY po.created_at ASC
         LIMIT 1
       ) draft_po ON TRUE
       ${whereClause}
       ORDER BY p.category ASC, p.part_code ASC`,
      params
    );

    res.json({ parts: result.rows });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const partRes = await query(
      `SELECT p.*,
              COALESCE(ps.current_stock, 0)::INTEGER AS current_stock,
              (COALESCE(ps.current_stock, 0) < p.minimum_stock_level) AS is_low_stock,
              (COALESCE(ps.current_stock, 0) * p.unit_price)::NUMERIC(14,2) AS stock_value,
              s.name AS default_supplier_name,
              draft_po.id AS open_draft_po_id,
              draft_po.po_number AS open_draft_po_number
       FROM parts p
       LEFT JOIN part_stock_view ps ON ps.part_id = p.id
       LEFT JOIN suppliers s ON s.id = p.default_supplier_id
       LEFT JOIN LATERAL (
         SELECT po.id, po.po_number
         FROM purchase_orders po
         LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
         WHERE po.status = 'draft' AND (po.auto_for_part_id = p.id OR poi.part_id = p.id)
         ORDER BY po.created_at ASC
         LIMIT 1
       ) draft_po ON TRUE
       WHERE p.id = $1`,
      [req.params.id]
    );

    const part = partRes.rows[0];
    if (!part) throw notFound('Part not found');

    const ledgerRes = await query(
      `SELECT sl.*,
              u.name AS performed_by_name,
              d.drone_id AS drone_code,
              d.model AS drone_model,
              bu.serial_number AS battery_serial
       FROM stock_ledger sl
       LEFT JOIN users u ON u.id = sl.performed_by
       LEFT JOIN drones d ON d.id = sl.drone_id
       LEFT JOIN battery_units bu ON bu.id = sl.battery_unit_id
       WHERE sl.part_id = $1
       ORDER BY sl.created_at DESC, sl.id DESC
       LIMIT 100`,
      [req.params.id]
    );

    const batteriesRes =
      part.category === 'Batteries'
        ? await query(
            `SELECT bu.*, d.drone_id AS drone_code
             FROM battery_units bu
             LEFT JOIN drones d ON d.id = bu.drone_id
             WHERE bu.part_id = $1
             ORDER BY bu.serial_number ASC`,
            [req.params.id]
          )
        : { rows: [] };

    res.json({
      part,
      ledger: ledgerRes.rows,
      batteries: batteriesRes.rows,
    });
  })
);

router.post(
  '/',
  requireRole('admin'),
  validateBody(createPartSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createPartSchema>;
    const reorderQty =
      data.reorder_quantity ?? Math.max(data.minimum_stock_level * 2, 10);

    const { part } = await withTransaction(async (client) => {
      const insertRes = await client.query(
        `INSERT INTO parts (name, part_code, category, unit_price, minimum_stock_level, reorder_quantity, rack_location, description, default_supplier_id, is_low_stock)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          data.name,
          data.part_code.toUpperCase(),
          data.category,
          data.unit_price,
          data.minimum_stock_level,
          reorderQty,
          data.rack_location.toUpperCase(),
          data.description || null,
          data.default_supplier_id || null,
          data.minimum_stock_level > 0,
        ]
      );
      const created = insertRes.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'part.created',
        entityType: 'part',
        entityId: created.id,
        entityLabel: created.part_code,
        summary: `Added part ${created.part_code} (${created.name}) at ${created.rack_location}`,
        metadata: {
          part_code: created.part_code,
          name: created.name,
          category: created.category,
          unit_price: created.unit_price,
          minimum_stock_level: created.minimum_stock_level,
          rack_location: created.rack_location,
        },
      });
      return { part: { ...created, current_stock: 0 } };
    });

    emitEvent('inventory:updated', { partIds: [part.id] });
    emitAuditEvent('part.created', 'part');
    res.status(201).json({ part });
  })
);

router.patch(
  '/:id',
  requireRole('admin'),
  validateBody(updatePartSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof updatePartSchema>;
    const partId = String(req.params.id);
    const { part, alert } = await withTransaction(async (client) => {
      const lockedMap = await lockPartsOrdered(client, [partId]);
      if (!lockedMap.has(partId)) {
        throw notFound('Part not found');
      }

      const fields: string[] = [];
      const values: unknown[] = [];

      if (data.part_code !== undefined) {
        values.push(data.part_code.toUpperCase());
        fields.push(`part_code = $${values.length}`);
      }
      if (data.rack_location !== undefined) {
        values.push(data.rack_location.toUpperCase());
        fields.push(`rack_location = $${values.length}`);
      }
      for (const key of [
        'name',
        'category',
        'unit_price',
        'minimum_stock_level',
        'reorder_quantity',
        'description',
        'default_supplier_id',
      ] as const) {
        if (data[key] !== undefined) {
          values.push(data[key]);
          fields.push(`${key} = $${values.length}`);
        }
      }

      let updated = lockedMap.get(partId)!;
      const before = { ...updated } as Record<string, unknown>;
      if (fields.length > 0) {
        values.push(partId);
        const updRes = await client.query(
          `UPDATE parts SET ${fields.join(', ')}, updated_at = NOW()
           WHERE id = $${values.length}
           RETURNING *`,
          values
        );
        updated = updRes.rows[0];
        const changes = diffFields(before, updated as unknown as Record<string, unknown>, [
          'name',
          'part_code',
          'category',
          'unit_price',
          'minimum_stock_level',
          'reorder_quantity',
          'rack_location',
          'description',
          'default_supplier_id',
        ]);
        if (Object.keys(changes).length > 0) {
          await logAudit(client, {
            actor: actorFromReq(req),
            action: 'part.updated',
            entityType: 'part',
            entityId: updated.id,
            entityLabel: updated.part_code,
            summary: `Updated part ${updated.part_code} (${Object.keys(changes).join(', ')})`,
            metadata: { changes },
          });
        }
      }

      const currentStock = await getPartStock(client, updated.id);
      const alertEvent = await syncLowStockAndAutoDraft(client, updated, currentStock, req.user!.id);
      if (alertEvent?.createdNewDraft) {
        await logAudit(client, {
          actor: actorFromReq(req),
          action: 'po.auto_draft_created',
          entityType: 'purchase_order',
          entityId: alertEvent.autoDraftPoId,
          entityLabel: alertEvent.autoDraftPoNumber,
          summary: `Auto-created draft PO ${alertEvent.autoDraftPoNumber} for low stock part ${updated.part_code} (${currentStock}/${updated.minimum_stock_level})`,
          metadata: { part_code: updated.part_code, current_stock: currentStock, min_stock: updated.minimum_stock_level },
        });
      }

      return {
        part: { ...updated, current_stock: currentStock, is_low_stock: currentStock < updated.minimum_stock_level },
        alert: alertEvent,
      };
    });

    emitEvent('inventory:updated', { partIds: [part.id] });
    emitAuditEvent('part.updated', 'part');
    if (alert?.createdNewDraft) {
      emitEvent('po:updated', { poId: alert.autoDraftPoId, status: 'draft', isAutoGenerated: true });
      emitEvent('alert:low_stock', { ...alert });
    }
    res.json({ part, low_stock_alert: alert });
  })
);

/**
 * Bonus: Import parts from CSV (Admin only).
 * Supports optional `initial_stock` column — ALWAYS recorded as an immutable IN ledger entry,
 * never as a direct stock edit!
 */
router.post(
  '/import-csv',
  requireRole('admin'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const csvText = req.file
      ? req.file.buffer.toString('utf8')
      : typeof req.body?.csv === 'string'
        ? req.body.csv
        : '';

    if (!csvText.trim()) {
      throw badRequest('CSV file or content is required');
    }

    let records: Record<string, string>[];
    try {
      records = parse(csvText, {
        columns: (header: string[]) => header.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_')),
        skip_empty_lines: true,
        trim: true,
      });
    } catch {
      throw badRequest('Could not parse CSV file. Verify headers and formatting.');
    }

    if (records.length === 0) {
      throw badRequest('CSV contains no data rows');
    }

    const rowSchema = z.object({
      name: z.string().min(2),
      part_code: z.string().min(2),
      category: z.enum(PART_CATEGORIES),
      unit_price: z.coerce.number().min(0),
      minimum_stock_level: z.coerce.number().int().min(0),
      rack_location: z.string().min(1),
      reorder_quantity: z.coerce.number().int().positive().optional(),
      initial_stock: z.coerce.number().int().min(0).optional(),
      description: z.string().optional(),
    });

    const created: Array<{ row: number; part_code: string; id: string }> = [];
    const errors: Array<{ row: number; part_code?: string; error: string }> = [];

    for (let i = 0; i < records.length; i++) {
      const rowNum = i + 2; // +1 header, +1 1-indexed
      const raw = records[i];
      const normalized = {
        name: raw.name,
        part_code: raw.part_code || raw.code,
        category: raw.category,
        unit_price: raw.unit_price ?? raw.price,
        minimum_stock_level: raw.minimum_stock_level ?? raw.min_stock ?? 0,
        rack_location: raw.rack_location || raw.rack || 'UNASSIGNED',
        reorder_quantity: raw.reorder_quantity ? Number(raw.reorder_quantity) : undefined,
        initial_stock: raw.initial_stock ? Number(raw.initial_stock) : 0,
        description: raw.description || undefined,
      };

      const parsed = rowSchema.safeParse(normalized);
      if (!parsed.success) {
        errors.push({
          row: rowNum,
          part_code: normalized.part_code,
          error: Object.entries(parsed.error.flatten().fieldErrors)
            .map(([k, v]) => `${k}: ${v?.join(', ')}`)
            .join('; '),
        });
        continue;
      }

      const d = parsed.data;
      try {
        const partId = await withTransaction(async (client) => {
          const reorderQty = d.reorder_quantity ?? Math.max(d.minimum_stock_level * 2, 10);
          const initStock = d.initial_stock ?? 0;

          const ins = await client.query<{ id: string }>(
            `INSERT INTO parts (name, part_code, category, unit_price, minimum_stock_level, reorder_quantity, rack_location, description, is_low_stock)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id`,
            [
              d.name,
              d.part_code.toUpperCase(),
              d.category,
              d.unit_price,
              d.minimum_stock_level,
              reorderQty,
              d.rack_location.toUpperCase(),
              d.description || null,
              initStock < d.minimum_stock_level,
            ]
          );

          const id = ins.rows[0].id;
          if (initStock > 0) {
            await client.query(
              `INSERT INTO stock_ledger (part_id, entry_type, quantity_change, balance_after, unit_price_at_time, reason, reference_type, reference_id, performed_by)
               VALUES ($1, 'IN', $2, $2, $3, 'Initial stock from CSV import', 'csv_import', $4, $5)`,
              [id, initStock, d.unit_price, d.part_code.toUpperCase(), req.user!.id]
            );
          }
          return id;
        });
        created.push({ row: rowNum, part_code: d.part_code.toUpperCase(), id: partId });
      } catch (err: unknown) {
        const pgErr = err as { code?: string };
        errors.push({
          row: rowNum,
          part_code: d.part_code,
          error: pgErr.code === '23505' ? 'Duplicate part_code' : 'Failed to insert row',
        });
      }
    }

    if (created.length > 0) {
      await logAudit(null, {
        actor: actorFromReq(req),
        action: 'part.csv_imported',
        entityType: 'part',
        entityLabel: `${created.length} part(s)`,
        summary: `Imported ${created.length} part(s) via CSV (${errors.length} skipped/errors)`,
        metadata: {
          imported_count: created.length,
          error_count: errors.length,
          part_codes: created.map((c) => c.part_code),
        },
      });
      emitEvent('inventory:updated', { partIds: created.map((c) => c.id) });
    }

    res.status(created.length > 0 ? 201 : 400).json({
      imported_count: created.length,
      error_count: errors.length,
      created,
      errors,
    });
  })
);

export default router;
