import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../config/db';
import { emitEvent } from '../../config/socket';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { canTransitionRequest, PartRequestStatus } from '../../services/stateMachine';
import {
  getPartStock,
  lockPartsOrdered,
  LowStockAlertEvent,
  nextRequestNumber,
  syncLowStockAndAutoDraft,
} from '../../services/stockService';
import { actorFromReq, emitAuditEvent, logAudit } from '../../services/auditService';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

const MAX_BATTERY_CYCLES = 300;

const createRequestSchema = z.object({
  drone_id: z.string().uuid(),
  reason: z.enum(['repair', 'new_build', 'upgrade', 'testing', 'maintenance']),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        part_id: z.string().uuid(),
        quantity_requested: z.coerce.number().int().positive(),
      })
    )
    .min(1, 'At least one part must be requested'),
});

const rejectSchema = z.object({
  reason: z.string().trim().min(3, 'A rejection reason (min 3 characters) is required').max(400),
});

const issueSchema = z
  .object({
    // Optional map of part_id -> array of battery_unit UUIDs for tracked battery packs
    battery_assignments: z.record(z.string().uuid(), z.array(z.string().uuid())).optional(),
  })
  .optional();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const droneId = typeof req.query.drone_id === 'string' ? req.query.drone_id : '';

    const conditions: string[] = [];
    const params: unknown[] = [];

    // Technicians only see their own requests (enforced server-side)
    if (req.user!.role === 'technician') {
      params.push(req.user!.id);
      conditions.push(`pr.requested_by = $${params.length}`);
    }
    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`pr.status = $${params.length}`);
    }
    if (droneId) {
      params.push(droneId);
      conditions.push(`pr.drone_id = $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT pr.*,
              d.drone_id AS drone_code,
              d.model AS drone_model,
              req_u.name AS requested_by_name,
              app_u.name AS approved_by_name,
              iss_u.name AS issued_by_name,
              rej_u.name AS rejected_by_name,
              COUNT(pri.id)::INTEGER AS item_count,
              COALESCE(SUM(pri.quantity_requested), 0)::INTEGER AS total_units,
              COALESCE(
                json_agg(
                  json_build_object(
                    'part_id', p.id,
                    'part_code', p.part_code,
                    'part_name', p.name,
                    'category', p.category,
                    'quantity_requested', pri.quantity_requested,
                    'current_stock', COALESCE(ps.current_stock, 0)
                  ) ORDER BY p.part_code
                ) FILTER (WHERE pri.id IS NOT NULL),
                '[]'::json
              ) AS items
       FROM part_requests pr
       JOIN drones d ON d.id = pr.drone_id
       JOIN users req_u ON req_u.id = pr.requested_by
       LEFT JOIN users app_u ON app_u.id = pr.approved_by
       LEFT JOIN users iss_u ON iss_u.id = pr.issued_by
       LEFT JOIN users rej_u ON rej_u.id = pr.rejected_by
       LEFT JOIN part_request_items pri ON pri.part_request_id = pr.id
       LEFT JOIN parts p ON p.id = pri.part_id
       LEFT JOIN part_stock_view ps ON ps.part_id = p.id
       ${where}
       GROUP BY pr.id, d.drone_id, d.model, req_u.name, app_u.name, iss_u.name, rej_u.name
       ORDER BY pr.created_at DESC`,
      params
    );

    res.json({ part_requests: result.rows });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const prRes = await query(
      `SELECT pr.*,
              d.drone_id AS drone_code,
              d.model AS drone_model,
              req_u.name AS requested_by_name,
              app_u.name AS approved_by_name,
              iss_u.name AS issued_by_name,
              rej_u.name AS rejected_by_name
       FROM part_requests pr
       JOIN drones d ON d.id = pr.drone_id
       JOIN users req_u ON req_u.id = pr.requested_by
       LEFT JOIN users app_u ON app_u.id = pr.approved_by
       LEFT JOIN users iss_u ON iss_u.id = pr.issued_by
       LEFT JOIN users rej_u ON rej_u.id = pr.rejected_by
       WHERE pr.id = $1`,
      [req.params.id]
    );
    const pr = prRes.rows[0];
    if (!pr) throw notFound('Part request not found');

    if (req.user!.role === 'technician' && pr.requested_by !== req.user!.id) {
      throw forbidden('You can only view your own part requests');
    }

    const itemsRes = await query(
      `SELECT pri.*,
              p.part_code,
              p.name AS part_name,
              p.category,
              p.rack_location,
              p.unit_price,
              COALESCE(ps.current_stock, 0)::INTEGER AS current_stock
       FROM part_request_items pri
       JOIN parts p ON p.id = pri.part_id
       LEFT JOIN part_stock_view ps ON ps.part_id = p.id
       WHERE pri.part_request_id = $1
       ORDER BY p.part_code ASC`,
      [pr.id]
    );

    res.json({ part_request: pr, items: itemsRes.rows });
  })
);

router.post(
  '/',
  requireRole('technician'),
  validateBody(createRequestSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createRequestSchema>;

    const uniqueParts = new Set(data.items.map((i) => i.part_id));
    if (uniqueParts.size !== data.items.length) {
      throw badRequest('Duplicate parts in request items are not allowed');
    }

    const created = await withTransaction(async (client) => {
      const droneRes = await client.query(`SELECT id FROM drones WHERE id = $1`, [data.drone_id]);
      if (droneRes.rows.length === 0) throw notFound('Drone not found');

      const requestNumber = await nextRequestNumber(client);
      const ins = await client.query(
        `INSERT INTO part_requests (request_number, drone_id, requested_by, reason, notes, status)
         VALUES ($1, $2, $3, $4, $5, 'pending')
         RETURNING *`,
        [requestNumber, data.drone_id, req.user!.id, data.reason, data.notes || null]
      );
      const pr = ins.rows[0];

      for (const item of data.items) {
        const partRes = await client.query(`SELECT id FROM parts WHERE id = $1`, [item.part_id]);
        if (partRes.rows.length === 0) throw notFound(`Part ${item.part_id} not found`);

        await client.query(
          `INSERT INTO part_request_items (part_request_id, part_id, quantity_requested)
           VALUES ($1, $2, $3)`,
          [pr.id, item.part_id, item.quantity_requested]
        );
      }
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'request.created',
        entityType: 'part_request',
        entityId: pr.id,
        entityLabel: pr.request_number,
        summary: `Submitted ${pr.request_number} (${data.reason}, ${data.items.length} part(s))`,
        metadata: { drone_id: data.drone_id, reason: data.reason, item_count: data.items.length, notes: data.notes || null },
      });
      return pr;
    });

    emitEvent('request:updated', { requestId: created.id, status: 'pending' });
    emitAuditEvent('request.created', 'part_request');
    res.status(201).json({ part_request: created });
  })
);

router.post(
  '/:id/approve',
  requireRole('store_manager'),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const prRes = await client.query(
        `SELECT * FROM part_requests WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const pr = prRes.rows[0];
      if (!pr) throw notFound('Part request not found');

      if (!canTransitionRequest(pr.status as PartRequestStatus, 'approved')) {
        throw conflict(
          `Cannot approve request in status '${pr.status}'`,
          { current_status: pr.status, attempted_status: 'approved' },
          'INVALID_STATUS_TRANSITION'
        );
      }

      const updRes = await client.query(
        `UPDATE part_requests
         SET status = 'approved', approved_by = $1, approved_at = NOW(), updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [req.user!.id, pr.id]
      );
      const updated = updRes.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'request.approved',
        entityType: 'part_request',
        entityId: updated.id,
        entityLabel: updated.request_number,
        summary: `Approved ${updated.request_number} (pending → approved)`,
        metadata: { from_status: 'pending', to_status: 'approved' },
      });
      return updated;
    });

    emitEvent('request:updated', { requestId: updated.id, status: 'approved' });
    emitAuditEvent('request.approved', 'part_request');
    res.json({ part_request: updated });
  })
);

router.post(
  '/:id/reject',
  requireRole('store_manager'),
  validateBody(rejectSchema),
  asyncHandler(async (req, res) => {
    const { reason } = req.body as z.infer<typeof rejectSchema>;

    const updated = await withTransaction(async (client) => {
      const prRes = await client.query(
        `SELECT * FROM part_requests WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const pr = prRes.rows[0];
      if (!pr) throw notFound('Part request not found');

      if (!canTransitionRequest(pr.status as PartRequestStatus, 'rejected')) {
        throw conflict(
          `Cannot reject request in status '${pr.status}'`,
          { current_status: pr.status, attempted_status: 'rejected' },
          'INVALID_STATUS_TRANSITION'
        );
      }

      const updRes = await client.query(
        `UPDATE part_requests
         SET status = 'rejected',
             rejection_reason = $1,
             rejected_by = $2,
             rejected_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [reason.trim(), req.user!.id, pr.id]
      );
      const updated = updRes.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'request.rejected',
        entityType: 'part_request',
        entityId: updated.id,
        entityLabel: updated.request_number,
        summary: `Rejected ${updated.request_number}: ${reason.trim()}`,
        metadata: { from_status: pr.status, to_status: 'rejected', rejection_reason: reason.trim() },
      });
      return updated;
    });

    emitEvent('request:updated', { requestId: updated.id, status: 'rejected' });
    emitAuditEvent('request.rejected', 'part_request');
    res.json({ part_request: updated });
  })
);

/**
 * Concurrency-safe Issue operation.
 * 1. Locks the part_requests row FOR UPDATE and ensures status === 'approved' (prevents double-issue).
 * 2. Locks all distinct part rows in ascending UUID order FOR UPDATE (prevents race conditions & deadlocks).
 * 3. Reads live SUM(quantity_change) from stock_ledger while holding the lock.
 * 4. If stock is insufficient for ANY line item, rolls back and returns 409 Conflict.
 * 5. Bonus: if battery_assignments are supplied, locks those battery_units FOR UPDATE and blocks >300 cycles.
 * 6. Writes immutable OUT ledger entries (negative delta).
 * 7. Checks low-stock threshold & auto-creates at most ONE open draft PO per low-stock part.
 */
router.post(
  '/:id/issue',
  requireRole('store_manager'),
  validateBody(issueSchema),
  asyncHandler(async (req, res) => {
    const body = (req.body || {}) as { battery_assignments?: Record<string, string[]> };
    const batteryAssignments = body.battery_assignments || {};

    const result = await withTransaction(async (client) => {
      const prRes = await client.query(
        `SELECT * FROM part_requests WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const pr = prRes.rows[0];
      if (!pr) throw notFound('Part request not found');

      if (!canTransitionRequest(pr.status as PartRequestStatus, 'issued')) {
        throw conflict(
          `Cannot issue request in status '${pr.status}'. Request must be 'approved' first.`,
          { current_status: pr.status, attempted_status: 'issued' },
          'INVALID_STATUS_TRANSITION'
        );
      }

      const itemsRes = await client.query<{
        part_id: string;
        quantity_requested: number;
      }>(
        `SELECT part_id, quantity_requested
         FROM part_request_items
         WHERE part_request_id = $1`,
        [pr.id]
      );
      if (itemsRes.rows.length === 0) {
        throw badRequest('Part request has no items');
      }

      // Deterministic sorted row locking prevents both negative stock races and deadlocks
      const partIds = itemsRes.rows.map((i) => i.part_id);
      const lockedParts = await lockPartsOrdered(client, partIds);

      // Step 1: Validate stock availability for EVERY item before mutating anything
      const currentStockByPart = new Map<string, number>();
      const shortages: Array<{
        part_id: string;
        part_code: string;
        part_name: string;
        requested: number;
        available: number;
      }> = [];

      for (const item of itemsRes.rows) {
        const part = lockedParts.get(item.part_id)!;
        const available = await getPartStock(client, part.id);
        currentStockByPart.set(part.id, available);
        if (available < item.quantity_requested) {
          shortages.push({
            part_id: part.id,
            part_code: part.part_code,
            part_name: part.name,
            requested: item.quantity_requested,
            available,
          });
        }
      }

      if (shortages.length > 0) {
        const first = shortages[0];
        throw conflict(
          `Insufficient stock to issue ${pr.request_number}: ${first.part_code} has ${first.available} available, requested ${first.requested}.`,
          { shortages },
          'INSUFFICIENT_STOCK'
        );
      }

      // Step 2: Validate optional battery serial assignments (Bonus: block > 300 cycles)
      const updatedBatteryIds: string[] = [];
      for (const item of itemsRes.rows) {
        const assignedIds = batteryAssignments[item.part_id] || [];
        if (assignedIds.length === 0) continue;

        const part = lockedParts.get(item.part_id)!;
        if (part.category !== 'Batteries') {
          throw badRequest(`Battery serial assignment only applies to Batteries (${part.part_code})`);
        }
        if (assignedIds.length !== item.quantity_requested) {
          throw badRequest(
            `Select exactly ${item.quantity_requested} battery serial(s) for ${part.part_code} (received ${assignedIds.length})`
          );
        }
        if (new Set(assignedIds).size !== assignedIds.length) {
          throw badRequest(`Duplicate battery serials selected for ${part.part_code}`);
        }

        const batRes = await client.query<{
          id: string;
          part_id: string;
          serial_number: string;
          cycle_count: number;
          status: string;
        }>(
          `SELECT id, part_id, serial_number, cycle_count, status
           FROM battery_units
           WHERE id = ANY($1::uuid[])
           ORDER BY id ASC
           FOR UPDATE`,
          [[...assignedIds].sort()]
        );

        if (batRes.rows.length !== assignedIds.length) {
          throw notFound(`One or more selected battery units for ${part.part_code} were not found`);
        }

        for (const bat of batRes.rows) {
          if (bat.part_id !== part.id) {
            throw badRequest(`Battery ${bat.serial_number} does not belong to ${part.part_code}`);
          }
          if (bat.status !== 'in_stock') {
            throw conflict(
              `Battery ${bat.serial_number} is not available (status: ${bat.status})`,
              { serial_number: bat.serial_number, status: bat.status },
              'BATTERY_UNAVAILABLE'
            );
          }
          if (bat.cycle_count > MAX_BATTERY_CYCLES) {
            throw conflict(
              `Battery ${bat.serial_number} is blocked from issue: ${bat.cycle_count} charge cycles exceeds the ${MAX_BATTERY_CYCLES}-cycle safety limit.`,
              {
                serial_number: bat.serial_number,
                cycle_count: bat.cycle_count,
                max_cycles: MAX_BATTERY_CYCLES,
              },
              'BATTERY_CYCLE_LIMIT_EXCEEDED'
            );
          }
        }
      }

      // Step 3: Insert immutable OUT ledger entries & mark batteries issued
      const ledgerEntries = [];
      const alerts: LowStockAlertEvent[] = [];

      for (const item of itemsRes.rows) {
        const part = lockedParts.get(item.part_id)!;
        const startStock = currentStockByPart.get(part.id)!;
        const assignedIds = batteryAssignments[item.part_id] || [];

        if (assignedIds.length > 0) {
          let runningBalance = startStock;
          for (const batId of assignedIds) {
            runningBalance -= 1;
            const ledRes = await client.query(
              `INSERT INTO stock_ledger (part_id, entry_type, quantity_change, balance_after, unit_price_at_time, reason, reference_type, reference_id, drone_id, battery_unit_id, performed_by)
               VALUES ($1, 'OUT', -1, $2, $3, $4, 'part_request', $5, $6, $7, $8)
               RETURNING *`,
              [
                part.id,
                runningBalance,
                part.unit_price,
                `Issued for ${pr.request_number} (${pr.reason})`,
                pr.id,
                pr.drone_id,
                batId,
                req.user!.id,
              ]
            );
            ledgerEntries.push(ledRes.rows[0]);

            await client.query(
              `UPDATE battery_units
               SET status = 'issued', drone_id = $1, last_issued_at = NOW(), updated_at = NOW()
               WHERE id = $2`,
              [pr.drone_id, batId]
            );
            updatedBatteryIds.push(batId);
          }
          const alert = await syncLowStockAndAutoDraft(client, part, runningBalance, req.user!.id);
          if (alert) alerts.push(alert);
        } else {
          const newBalance = startStock - item.quantity_requested;
          const ledRes = await client.query(
            `INSERT INTO stock_ledger (part_id, entry_type, quantity_change, balance_after, unit_price_at_time, reason, reference_type, reference_id, drone_id, performed_by)
             VALUES ($1, 'OUT', $2, $3, $4, $5, 'part_request', $6, $7, $8)
             RETURNING *`,
            [
              part.id,
              -item.quantity_requested,
              newBalance,
              part.unit_price,
              `Issued for ${pr.request_number} (${pr.reason})`,
              pr.id,
              pr.drone_id,
              req.user!.id,
            ]
          );
          ledgerEntries.push(ledRes.rows[0]);

          const alert = await syncLowStockAndAutoDraft(client, part, newBalance, req.user!.id);
          if (alert) alerts.push(alert);
        }
      }

      const updRes = await client.query(
        `UPDATE part_requests
         SET status = 'issued', issued_by = $1, issued_at = NOW(), updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [req.user!.id, pr.id]
      );

      const issuedItemsMeta = itemsRes.rows.map((i) => ({
        part_code: lockedParts.get(i.part_id)?.part_code ?? i.part_id,
        quantity: i.quantity_requested,
      }));
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'request.issued',
        entityType: 'part_request',
        entityId: pr.id,
        entityLabel: pr.request_number,
        summary: `Issued ${pr.request_number} (${issuedItemsMeta.reduce((s, x) => s + x.quantity, 0)} unit(s))`,
        metadata: { from_status: 'approved', to_status: 'issued', drone_id: pr.drone_id, items: issuedItemsMeta },
      });
      for (const alert of alerts) {
        if (alert.createdNewDraft) {
          await logAudit(client, {
            actor: actorFromReq(req),
            action: 'po.auto_draft_created',
            entityType: 'purchase_order',
            entityId: alert.autoDraftPoId,
            entityLabel: alert.autoDraftPoNumber,
            summary: `Auto-created draft PO ${alert.autoDraftPoNumber} for low stock part ${alert.partCode} (${alert.currentStock}/${alert.minStock})`,
            metadata: { part_code: alert.partCode, current_stock: alert.currentStock, min_stock: alert.minStock, triggered_by_request: pr.request_number },
          });
        }
      }

      return {
        part_request: updRes.rows[0],
        ledger_entries: ledgerEntries,
        alerts,
        partIds,
        updatedBatteryIds,
      };
    });

    emitEvent('inventory:updated', { partIds: result.partIds });
    emitEvent('request:updated', { requestId: result.part_request.id, status: 'issued' });
    emitAuditEvent('request.issued', 'part_request');
    for (const batId of result.updatedBatteryIds) {
      emitEvent('battery:updated', { batteryId: batId, status: 'issued' });
    }
    for (const alert of result.alerts) {
      if (alert.createdNewDraft) {
        emitEvent('po:updated', { poId: alert.autoDraftPoId, status: 'draft', isAutoGenerated: true });
        emitEvent('alert:low_stock', { ...alert });
      }
    }

    res.json({
      part_request: result.part_request,
      ledger_entries: result.ledger_entries,
      low_stock_alerts: result.alerts,
    });
  })
);

export default router;
