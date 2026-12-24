import { Router } from 'express';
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
import { actorFromReq, emitAuditEvent, logAudit } from '../../services/auditService';
import { badRequest, conflict, notFound } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

const adjustSchema = z.object({
  part_id: z.string().uuid(),
  quantity_change: z.coerce
    .number()
    .int()
    .refine((n) => n !== 0, 'quantity_change must be non-zero'),
  reason: z.string().trim().min(3, 'A reason (min 3 characters) is required for stock adjustments').max(400),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const partId = typeof req.query.part_id === 'string' ? req.query.part_id : '';
    const entryType = typeof req.query.entry_type === 'string' ? req.query.entry_type.toUpperCase() : '';
    const droneId = typeof req.query.drone_id === 'string' ? req.query.drone_id : '';
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (partId) {
      params.push(partId);
      conditions.push(`sl.part_id = $${params.length}`);
    }
    if (entryType && ['IN', 'OUT', 'ADJUST'].includes(entryType)) {
      params.push(entryType);
      conditions.push(`sl.entry_type = $${params.length}`);
    }
    if (droneId) {
      params.push(droneId);
      conditions.push(`sl.drone_id = $${params.length}`);
    }
    if (from) {
      params.push(from);
      conditions.push(`sl.created_at >= $${params.length}::TIMESTAMPTZ`);
    }
    if (to) {
      params.push(to);
      conditions.push(`sl.created_at <= $${params.length}::TIMESTAMPTZ`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::INTEGER AS total FROM stock_ledger sl ${where}`,
      params
    );

    const dataParams = [...params, limit, offset];
    const result = await query(
      `SELECT sl.*,
              p.part_code,
              p.name AS part_name,
              p.category,
              p.rack_location,
              u.name AS performed_by_name,
              u.role AS performed_by_role,
              d.drone_id AS drone_code,
              d.model AS drone_model,
              bu.serial_number AS battery_serial
       FROM stock_ledger sl
       JOIN parts p ON p.id = sl.part_id
       LEFT JOIN users u ON u.id = sl.performed_by
       LEFT JOIN drones d ON d.id = sl.drone_id
       LEFT JOIN battery_units bu ON bu.id = sl.battery_unit_id
       ${where}
       ORDER BY sl.created_at DESC, sl.id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    res.json({
      entries: result.rows,
      total: countRes.rows[0]?.total ?? 0,
      limit,
      offset,
    });
  })
);

/**
 * Append-only ADJUST ledger entry (damaged, lost, or audit recount).
 * Protected by FOR UPDATE row lock so stock can NEVER go below zero.
 */
router.post(
  '/adjust',
  requireRole('store_manager'),
  validateBody(adjustSchema),
  asyncHandler(async (req, res) => {
    const { part_id, quantity_change, reason } = req.body as z.infer<typeof adjustSchema>;
    if (!reason || reason.trim().length < 3) {
      throw badRequest('Reason is required for ADJUST entries');
    }

    const { entry, alert } = await withTransaction(async (client) => {
      const lockedMap = await lockPartsOrdered(client, [part_id]);
      const part = lockedMap.get(part_id);
      if (!part) throw notFound('Part not found');

      const currentStock = await getPartStock(client, part.id);
      const newBalance = currentStock + quantity_change;

      if (newBalance < 0) {
        throw conflict(
          `Adjustment blocked: ${part.part_code} has only ${currentStock} in stock (cannot adjust by ${quantity_change})`,
          { part_code: part.part_code, available: currentStock, requested_change: quantity_change },
          'INSUFFICIENT_STOCK'
        );
      }

      const ledgerRes = await client.query(
        `INSERT INTO stock_ledger (part_id, entry_type, quantity_change, balance_after, unit_price_at_time, reason, reference_type, reference_id, performed_by)
         VALUES ($1, 'ADJUST', $2, $3, $4, $5, 'adjustment', $6, $7)
         RETURNING *`,
        [
          part.id,
          quantity_change,
          newBalance,
          part.unit_price,
          reason.trim(),
          `ADJ-${Date.now()}`,
          req.user!.id,
        ]
      );

      const alertEvent = await syncLowStockAndAutoDraft(client, part, newBalance, req.user!.id);
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'ledger.adjusted',
        entityType: 'stock_ledger',
        entityId: String(ledgerRes.rows[0].id),
        entityLabel: part.part_code,
        summary: `Adjusted ${part.part_code} by ${quantity_change > 0 ? `+${quantity_change}` : quantity_change} (balance: ${newBalance}): ${reason.trim()}`,
        metadata: { part_code: part.part_code, quantity_change, previous_stock: currentStock, new_balance: newBalance, reason: reason.trim() },
      });
      if (alertEvent?.createdNewDraft) {
        await logAudit(client, {
          actor: actorFromReq(req),
          action: 'po.auto_draft_created',
          entityType: 'purchase_order',
          entityId: alertEvent.autoDraftPoId,
          entityLabel: alertEvent.autoDraftPoNumber,
          summary: `Auto-created draft PO ${alertEvent.autoDraftPoNumber} for low stock part ${part.part_code} (${newBalance}/${part.minimum_stock_level})`,
          metadata: { part_code: part.part_code, current_stock: newBalance, min_stock: part.minimum_stock_level },
        });
      }
      return { entry: ledgerRes.rows[0], alert: alertEvent };
    });

    emitEvent('inventory:updated', { partIds: [part_id] });
    emitAuditEvent('ledger.adjusted', 'stock_ledger');
    if (alert?.createdNewDraft) {
      emitEvent('po:updated', { poId: alert.autoDraftPoId, status: 'draft', isAutoGenerated: true });
      emitEvent('alert:low_stock', { ...alert });
    }

    res.status(201).json({ entry, low_stock_alert: alert });
  })
);

export default router;
