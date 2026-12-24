import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../config/db';
import { emitEvent } from '../../config/socket';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { actorFromReq, diffFields, emitAuditEvent, logAudit } from '../../services/auditService';
import { notFound } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

const createDroneSchema = z.object({
  drone_id: z.string().trim().min(2).max(40),
  model: z.string().trim().min(2).max(120),
  status: z.enum(['active', 'maintenance', 'building', 'retired']).default('active'),
  notes: z.string().trim().max(500).optional().nullable(),
});

const updateDroneSchema = createDroneSchema.partial();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const params: unknown[] = [];
    let where = '';
    if (search) {
      params.push(`%${search}%`);
      where = `WHERE d.drone_id ILIKE $1 OR d.model ILIKE $1`;
    }

    const result = await query(
      `SELECT d.*,
              COALESCE(SUM(CASE WHEN sl.entry_type = 'OUT' THEN ABS(sl.quantity_change) ELSE 0 END), 0)::INTEGER AS total_parts_issued,
              COALESCE(SUM(CASE WHEN sl.entry_type = 'OUT' THEN ABS(sl.quantity_change) * sl.unit_price_at_time ELSE 0 END), 0)::NUMERIC(12,2) AS total_issued_cost,
              COUNT(DISTINCT CASE WHEN sl.entry_type = 'OUT' THEN sl.part_id END)::INTEGER AS unique_parts_count
       FROM drones d
       LEFT JOIN stock_ledger sl ON sl.drone_id = d.id
       ${where}
       GROUP BY d.id
       ORDER BY d.drone_id ASC`,
      params
    );

    res.json({ drones: result.rows });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const droneRes = await query(`SELECT * FROM drones WHERE id = $1`, [req.params.id]);
    const drone = droneRes.rows[0];
    if (!drone) {
      throw notFound('Drone not found');
    }

    const issuedPartsRes = await query(
      `SELECT sl.id AS ledger_id,
              sl.part_id,
              p.part_code,
              p.name AS part_name,
              p.category,
              p.rack_location,
              ABS(sl.quantity_change)::INTEGER AS quantity,
              sl.unit_price_at_time,
              (ABS(sl.quantity_change) * sl.unit_price_at_time)::NUMERIC(12,2) AS line_total,
              sl.reference_type,
              sl.reference_id,
              sl.reason,
              sl.created_at,
              u.name AS issued_by_name,
              bu.serial_number AS battery_serial,
              bu.cycle_count AS battery_cycles,
              pr.request_number
       FROM stock_ledger sl
       JOIN parts p ON p.id = sl.part_id
       LEFT JOIN users u ON u.id = sl.performed_by
       LEFT JOIN battery_units bu ON bu.id = sl.battery_unit_id
       LEFT JOIN part_requests pr ON sl.reference_type = 'part_request' AND pr.id::TEXT = sl.reference_id
       WHERE sl.drone_id = $1 AND sl.entry_type = 'OUT'
       ORDER BY sl.created_at DESC, sl.id DESC`,
      [req.params.id]
    );

    const summaryRes = await query(
      `SELECT p.part_code,
              p.name AS part_name,
              p.category,
              SUM(ABS(sl.quantity_change))::INTEGER AS total_quantity,
              SUM(ABS(sl.quantity_change) * sl.unit_price_at_time)::NUMERIC(12,2) AS total_cost
       FROM stock_ledger sl
       JOIN parts p ON p.id = sl.part_id
       WHERE sl.drone_id = $1 AND sl.entry_type = 'OUT'
       GROUP BY p.id, p.part_code, p.name, p.category
       ORDER BY total_cost DESC`,
      [req.params.id]
    );

    const batteriesRes = await query(
      `SELECT bu.id, bu.serial_number, bu.cycle_count, bu.status, bu.last_issued_at,
              p.part_code, p.name AS part_name
       FROM battery_units bu
       JOIN parts p ON p.id = bu.part_id
       WHERE bu.drone_id = $1
       ORDER BY bu.last_issued_at DESC NULLS LAST`,
      [req.params.id]
    );

    const totalCost = issuedPartsRes.rows.reduce(
      (sum, row) => sum + Number(row.line_total || 0),
      0
    );
    const totalUnits = issuedPartsRes.rows.reduce(
      (sum, row) => sum + Number(row.quantity || 0),
      0
    );

    res.json({
      drone,
      summary: {
        total_units_issued: totalUnits,
        total_cost: Number(totalCost.toFixed(2)),
        by_part: summaryRes.rows,
      },
      issued_history: issuedPartsRes.rows,
      assigned_batteries: batteriesRes.rows,
    });
  })
);

router.post(
  '/',
  requireRole('admin'),
  validateBody(createDroneSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createDroneSchema>;
    const drone = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO drones (drone_id, model, status, notes)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [data.drone_id.toUpperCase(), data.model, data.status, data.notes || null]
      );
      const created = result.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'drone.created',
        entityType: 'drone',
        entityId: created.id,
        entityLabel: created.drone_id,
        summary: `Added drone ${created.drone_id} (${created.model})`,
        metadata: { drone_id: created.drone_id, model: created.model, status: created.status },
      });
      return created;
    });
    emitEvent('drone:updated', { droneId: drone.id });
    emitAuditEvent('drone.created', 'drone');
    res.status(201).json({ drone });
  })
);

router.patch(
  '/:id',
  requireRole('admin'),
  validateBody(updateDroneSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof updateDroneSchema>;
    const fields: string[] = [];
    const values: unknown[] = [];

    if (data.drone_id !== undefined) {
      values.push(data.drone_id.toUpperCase());
      fields.push(`drone_id = $${values.length}`);
    }
    for (const key of ['model', 'status', 'notes'] as const) {
      if (data[key] !== undefined) {
        values.push(data[key]);
        fields.push(`${key} = $${values.length}`);
      }
    }

    const { drone, changed } = await withTransaction(async (client) => {
      const existingRes = await client.query(`SELECT * FROM drones WHERE id = $1 FOR UPDATE`, [req.params.id]);
      const before = existingRes.rows[0];
      if (!before) throw notFound('Drone not found');

      if (fields.length === 0) {
        return { drone: before, changed: false };
      }

      values.push(req.params.id);
      const result = await client.query(
        `UPDATE drones SET ${fields.join(', ')}, updated_at = NOW()
         WHERE id = $${values.length}
         RETURNING *`,
        values
      );
      const after = result.rows[0];
      const changes = diffFields(before, after, ['drone_id', 'model', 'status', 'notes']);
      if (Object.keys(changes).length > 0) {
        await logAudit(client, {
          actor: actorFromReq(req),
          action: 'drone.updated',
          entityType: 'drone',
          entityId: after.id,
          entityLabel: after.drone_id,
          summary: `Updated drone ${after.drone_id} (${Object.keys(changes).join(', ')})`,
          metadata: { changes },
        });
        return { drone: after, changed: true };
      }
      return { drone: after, changed: false };
    });

    emitEvent('drone:updated', { droneId: drone.id });
    if (changed) emitAuditEvent('drone.updated', 'drone');
    res.json({ drone });
  })
);

export default router;
