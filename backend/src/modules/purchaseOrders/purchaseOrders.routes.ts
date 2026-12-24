import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../config/db';
import { emitEvent } from '../../config/socket';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { canTransitionPO, PurchaseOrderStatus } from '../../services/stateMachine';
import {
  getPartStock,
  lockPartsOrdered,
  nextPoNumber,
  syncLowStockAndAutoDraft,
} from '../../services/stockService';
import { actorFromReq, emitAuditEvent, logAudit } from '../../services/auditService';
import { badRequest, conflict, notFound } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

const poItemSchema = z.object({
  part_id: z.string().uuid(),
  quantity_ordered: z.coerce.number().int().positive(),
  unit_price: z.coerce.number().min(0),
});

const createPoSchema = z.object({
  supplier_id: z.string().uuid(),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z.array(poItemSchema).min(1, 'At least one line item is required'),
});

const updateDraftPoSchema = z.object({
  supplier_id: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z.array(poItemSchema).min(1).optional(),
});

const receivePoSchema = z.object({
  items: z
    .array(
      z.object({
        part_id: z.string().uuid(),
        quantity_received: z.coerce.number().int().positive(),
      })
    )
    .min(1, 'Provide at least one item quantity to receive'),
  notes: z.string().trim().max(300).optional().nullable(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const supplierId = typeof req.query.supplier_id === 'string' ? req.query.supplier_id : '';
    const autoOnly = req.query.auto === 'true';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`po.status = $${params.length}`);
    }
    if (supplierId) {
      params.push(supplierId);
      conditions.push(`po.supplier_id = $${params.length}`);
    }
    if (autoOnly) {
      conditions.push(`po.is_auto_generated = TRUE`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT po.*,
              s.name AS supplier_name,
              u.name AS created_by_name,
              COUNT(poi.id)::INTEGER AS item_count,
              COALESCE(SUM(poi.quantity_ordered), 0)::INTEGER AS total_ordered,
              COALESCE(SUM(poi.quantity_received), 0)::INTEGER AS total_received,
              COALESCE(SUM(poi.quantity_ordered * poi.unit_price), 0)::NUMERIC(14,2) AS total_amount
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN users u ON u.id = po.created_by
       LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
       ${where}
       GROUP BY po.id, s.name, u.name
       ORDER BY po.created_at DESC`,
      params
    );

    res.json({ purchase_orders: result.rows });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const poRes = await query(
      `SELECT po.*,
              s.name AS supplier_name,
              s.email AS supplier_email,
              s.phone AS supplier_phone,
              s.lead_time_days,
              u.name AS created_by_name
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN users u ON u.id = po.created_by
       WHERE po.id = $1`,
      [req.params.id]
    );
    const po = poRes.rows[0];
    if (!po) throw notFound('Purchase order not found');

    const itemsRes = await query(
      `SELECT poi.*,
              p.part_code,
              p.name AS part_name,
              p.category,
              p.rack_location,
              (poi.quantity_ordered - poi.quantity_received)::INTEGER AS quantity_remaining,
              COALESCE(ps.current_stock, 0)::INTEGER AS current_stock
       FROM purchase_order_items poi
       JOIN parts p ON p.id = poi.part_id
       LEFT JOIN part_stock_view ps ON ps.part_id = p.id
       WHERE poi.purchase_order_id = $1
       ORDER BY p.part_code ASC`,
      [req.params.id]
    );

    const ledgerRes = await query(
      `SELECT sl.*,
              p.part_code,
              p.name AS part_name,
              u.name AS performed_by_name
       FROM stock_ledger sl
       JOIN parts p ON p.id = sl.part_id
       LEFT JOIN users u ON u.id = sl.performed_by
       WHERE sl.reference_type = 'purchase_order' AND sl.reference_id = $1
       ORDER BY sl.created_at DESC, sl.id DESC`,
      [req.params.id]
    );

    const totalAmount = itemsRes.rows.reduce(
      (sum, item) => sum + Number(item.quantity_ordered) * Number(item.unit_price),
      0
    );

    res.json({
      purchase_order: { ...po, total_amount: Number(totalAmount.toFixed(2)) },
      items: itemsRes.rows,
      ledger_entries: ledgerRes.rows,
    });
  })
);

router.post(
  '/',
  requireRole('store_manager'),
  validateBody(createPoSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createPoSchema>;

    const uniquePartIds = new Set(data.items.map((i) => i.part_id));
    if (uniquePartIds.size !== data.items.length) {
      throw badRequest('Duplicate parts in purchase order line items are not allowed');
    }

    const createdPo = await withTransaction(async (client) => {
      const supCheck = await client.query(`SELECT id FROM suppliers WHERE id = $1`, [data.supplier_id]);
      if (supCheck.rows.length === 0) throw notFound('Supplier not found');

      const poNumber = await nextPoNumber(client);
      const ins = await client.query(
        `INSERT INTO purchase_orders (po_number, supplier_id, status, notes, created_by)
         VALUES ($1, $2, 'draft', $3, $4)
         RETURNING *`,
        [poNumber, data.supplier_id, data.notes || null, req.user!.id]
      );
      const po = ins.rows[0];

      for (const item of data.items) {
        const partCheck = await client.query(`SELECT id FROM parts WHERE id = $1`, [item.part_id]);
        if (partCheck.rows.length === 0) {
          throw notFound(`Part ${item.part_id} not found`);
        }
        await client.query(
          `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
           VALUES ($1, $2, $3, 0, $4)`,
          [po.id, item.part_id, item.quantity_ordered, item.unit_price]
        );
      }

      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'po.created',
        entityType: 'purchase_order',
        entityId: po.id,
        entityLabel: po.po_number,
        summary: `Created draft ${po.po_number} (${data.items.length} line item(s))`,
        metadata: { supplier_id: data.supplier_id, item_count: data.items.length, notes: data.notes || null },
      });
      return po;
    });

    emitEvent('po:updated', { poId: createdPo.id, status: createdPo.status });
    emitAuditEvent('po.created', 'purchase_order');
    res.status(201).json({ purchase_order: createdPo });
  })
);

router.patch(
  '/:id',
  requireRole('store_manager'),
  validateBody(updateDraftPoSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof updateDraftPoSchema>;

    const updatedPo = await withTransaction(async (client) => {
      const poRes = await client.query(
        `SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const po = poRes.rows[0];
      if (!po) throw notFound('Purchase order not found');
      if (po.status !== 'draft') {
        throw conflict(`Only draft purchase orders can be edited (current status: ${po.status})`);
      }

      if (data.items) {
        const unique = new Set(data.items.map((i) => i.part_id));
        if (unique.size !== data.items.length) {
          throw badRequest('Duplicate parts in line items are not allowed');
        }
        await client.query(`DELETE FROM purchase_order_items WHERE purchase_order_id = $1`, [po.id]);
        for (const item of data.items) {
          await client.query(
            `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
             VALUES ($1, $2, $3, 0, $4)`,
            [po.id, item.part_id, item.quantity_ordered, item.unit_price]
          );
        }
      }

      const updRes = await client.query(
        `UPDATE purchase_orders
         SET supplier_id = COALESCE($1, supplier_id),
             notes = CASE WHEN $2::BOOLEAN THEN $3 ELSE notes END,
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [data.supplier_id ?? null, data.notes !== undefined, data.notes ?? null, po.id]
      );
      const updated = updRes.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'po.updated',
        entityType: 'purchase_order',
        entityId: updated.id,
        entityLabel: updated.po_number,
        summary: `Edited draft ${updated.po_number}`,
        metadata: { updated_items: Boolean(data.items), supplier_id: updated.supplier_id, notes: updated.notes },
      });
      return updated;
    });

    emitEvent('po:updated', { poId: updatedPo.id, status: updatedPo.status });
    emitAuditEvent('po.updated', 'purchase_order');
    res.json({ purchase_order: updatedPo });
  })
);

router.post(
  '/:id/order',
  requireRole('store_manager'),
  asyncHandler(async (req, res) => {
    const updatedPo = await withTransaction(async (client) => {
      const poRes = await client.query(
        `SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const po = poRes.rows[0];
      if (!po) throw notFound('Purchase order not found');

      if (!canTransitionPO(po.status as PurchaseOrderStatus, 'ordered')) {
        throw conflict(
          `Cannot mark purchase order as ordered from status '${po.status}'`,
          { current_status: po.status, attempted_status: 'ordered' },
          'INVALID_STATUS_TRANSITION'
        );
      }

      const itemCountRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::INTEGER AS cnt FROM purchase_order_items WHERE purchase_order_id = $1`,
        [po.id]
      );
      if ((itemCountRes.rows[0]?.cnt ?? 0) === 0) {
        throw badRequest('Cannot order a purchase order with no items');
      }

      const updRes = await client.query(
        `UPDATE purchase_orders
         SET status = 'ordered', ordered_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [po.id]
      );
      const updated = updRes.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'po.ordered',
        entityType: 'purchase_order',
        entityId: updated.id,
        entityLabel: updated.po_number,
        summary: `Placed order for ${updated.po_number} (draft → ordered)`,
        metadata: { from_status: 'draft', to_status: 'ordered' },
      });
      return updated;
    });

    emitEvent('po:updated', { poId: updatedPo.id, status: 'ordered' });
    emitAuditEvent('po.ordered', 'purchase_order');
    res.json({ purchase_order: updatedPo });
  })
);

router.post(
  '/:id/cancel',
  requireRole('store_manager'),
  asyncHandler(async (req, res) => {
    const updatedPo = await withTransaction(async (client) => {
      const poRes = await client.query(
        `SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const po = poRes.rows[0];
      if (!po) throw notFound('Purchase order not found');

      if (!canTransitionPO(po.status as PurchaseOrderStatus, 'cancelled')) {
        throw conflict(
          `Purchase order cannot be cancelled once it is '${po.status}'. Cancellation is only allowed before any items are received.`,
          { current_status: po.status, attempted_status: 'cancelled' },
          'INVALID_STATUS_TRANSITION'
        );
      }

      const updRes = await client.query(
        `UPDATE purchase_orders
         SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [po.id]
      );
      const updated = updRes.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'po.cancelled',
        entityType: 'purchase_order',
        entityId: updated.id,
        entityLabel: updated.po_number,
        summary: `Cancelled ${updated.po_number} (from ${po.status})`,
        metadata: { from_status: po.status, to_status: 'cancelled' },
      });
      return updated;
    });

    emitEvent('po:updated', { poId: updatedPo.id, status: 'cancelled' });
    emitAuditEvent('po.cancelled', 'purchase_order');
    res.json({ purchase_order: updatedPo });
  })
);

/**
 * Partial or full receive.
 * Strictly requires status 'ordered' or 'partly_received'.
 * Adds ONLY newly received quantities to stock_ledger as IN entries.
 */
router.post(
  '/:id/receive',
  requireRole('store_manager'),
  validateBody(receivePoSchema),
  asyncHandler(async (req, res) => {
    const { items: incomingItems, notes } = req.body as z.infer<typeof receivePoSchema>;

    const result = await withTransaction(async (client) => {
      const poRes = await client.query(
        `SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const po = poRes.rows[0];
      if (!po) throw notFound('Purchase order not found');

      if (po.status !== 'ordered' && po.status !== 'partly_received') {
        throw conflict(
          `Cannot receive items for purchase order in status '${po.status}'. Only 'ordered' or 'partly_received' POs can be received.`,
          { current_status: po.status },
          'INVALID_STATUS_TRANSITION'
        );
      }

      const poItemsRes = await client.query<{
        id: string;
        part_id: string;
        quantity_ordered: number;
        quantity_received: number;
        unit_price: string;
      }>(
        `SELECT id, part_id, quantity_ordered, quantity_received, unit_price
         FROM purchase_order_items
         WHERE purchase_order_id = $1
         FOR UPDATE`,
        [po.id]
      );
      const poItemsByPart = new Map(poItemsRes.rows.map((row) => [row.part_id, row]));

      const incomingPartIds = incomingItems.map((i) => i.part_id);
      if (new Set(incomingPartIds).size !== incomingPartIds.length) {
        throw badRequest('Duplicate part_id entries in receive payload');
      }

      // Lock all affected parts in deterministic ascending UUID order
      const lockedParts = await lockPartsOrdered(client, incomingPartIds);

      const ledgerEntries = [];
      for (const inc of incomingItems) {
        const line = poItemsByPart.get(inc.part_id);
        if (!line) {
          throw badRequest(`Part ${inc.part_id} is not part of this purchase order`);
        }

        const remaining = line.quantity_ordered - line.quantity_received;
        if (inc.quantity_received > remaining) {
          const part = lockedParts.get(inc.part_id);
          throw badRequest(
            `Cannot receive ${inc.quantity_received} units of ${part?.part_code ?? inc.part_id}: only ${remaining} remaining on ${po.po_number}`,
            {
              part_code: part?.part_code,
              ordered: line.quantity_ordered,
              already_received: line.quantity_received,
              remaining,
              attempted: inc.quantity_received,
            },
            'OVER_RECEIVE'
          );
        }

        const part = lockedParts.get(inc.part_id)!;
        const currentStock = await getPartStock(client, part.id);
        const newBalance = currentStock + inc.quantity_received;

        await client.query(
          `UPDATE purchase_order_items
           SET quantity_received = quantity_received + $1
           WHERE id = $2`,
          [inc.quantity_received, line.id]
        );

        const ledgerRes = await client.query(
          `INSERT INTO stock_ledger (part_id, entry_type, quantity_change, balance_after, unit_price_at_time, reason, reference_type, reference_id, performed_by)
           VALUES ($1, 'IN', $2, $3, $4, $5, 'purchase_order', $6, $7)
           RETURNING *`,
          [
            part.id,
            inc.quantity_received,
            newBalance,
            line.unit_price,
            notes ? `Received on ${po.po_number}: ${notes}` : `Received on ${po.po_number}`,
            po.id,
            req.user!.id,
          ]
        );
        ledgerEntries.push(ledgerRes.rows[0]);

        // Re-check low stock flag (clears is_low_stock once stock >= minimum)
        await syncLowStockAndAutoDraft(client, part, newBalance, req.user!.id);
      }

      // Determine new PO status from updated line items
      const totalsRes = await client.query<{
        total_ordered: number;
        total_received: number;
      }>(
        `SELECT SUM(quantity_ordered)::INTEGER AS total_ordered,
                SUM(quantity_received)::INTEGER AS total_received
         FROM purchase_order_items
         WHERE purchase_order_id = $1`,
        [po.id]
      );
      const { total_ordered, total_received } = totalsRes.rows[0];
      const nextStatus: PurchaseOrderStatus =
        total_received >= total_ordered ? 'received' : 'partly_received';

      const updPoRes = await client.query(
        `UPDATE purchase_orders
         SET status = $1,
             received_at = CASE WHEN $1 = 'received' THEN NOW() ELSE received_at END,
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [nextStatus, po.id]
      );

      const totalAdded = incomingItems.reduce((sum, i) => sum + i.quantity_received, 0);
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'po.received',
        entityType: 'purchase_order',
        entityId: po.id,
        entityLabel: po.po_number,
        summary: `Received ${totalAdded} unit(s) on ${po.po_number} (${nextStatus})`,
        metadata: {
          from_status: po.status,
          to_status: nextStatus,
          total_received_now: totalAdded,
          items: incomingItems.map((i) => ({
            part_code: lockedParts.get(i.part_id)?.part_code ?? i.part_id,
            quantity_received: i.quantity_received,
          })),
          notes: notes || null,
        },
      });

      return {
        purchase_order: updPoRes.rows[0],
        ledger_entries: ledgerEntries,
        partIds: incomingPartIds,
      };
    });

    emitEvent('inventory:updated', { partIds: result.partIds });
    emitEvent('po:updated', {
      poId: result.purchase_order.id,
      status: result.purchase_order.status,
    });
    emitAuditEvent('po.received', 'purchase_order');

    res.json({
      purchase_order: result.purchase_order,
      ledger_entries: result.ledger_entries,
    });
  })
);

export default router;
