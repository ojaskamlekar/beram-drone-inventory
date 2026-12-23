import { Router } from 'express';
import { query } from '../../config/db';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [
      valueRes,
      lowStockRes,
      pendingReqRes,
      topUsedRes,
      categoryValueRes,
      countsRes,
      recentLedgerRes,
    ] = await Promise.all([
      query<{ total_stock_value: string; total_units: number; total_parts: number }>(
        `SELECT COALESCE(SUM(GREATEST(COALESCE(ps.current_stock, 0), 0) * p.unit_price), 0)::NUMERIC(14,2) AS total_stock_value,
                COALESCE(SUM(COALESCE(ps.current_stock, 0)), 0)::INTEGER AS total_units,
                COUNT(p.id)::INTEGER AS total_parts
         FROM parts p
         LEFT JOIN part_stock_view ps ON ps.part_id = p.id`
      ),
      query(
        `SELECT p.id, p.part_code, p.name, p.category, p.rack_location, p.minimum_stock_level, p.unit_price,
                COALESCE(ps.current_stock, 0)::INTEGER AS current_stock,
                draft_po.id AS open_draft_po_id,
                draft_po.po_number AS open_draft_po_number
         FROM parts p
         LEFT JOIN part_stock_view ps ON ps.part_id = p.id
         LEFT JOIN LATERAL (
           SELECT po.id, po.po_number
           FROM purchase_orders po
           LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
           WHERE po.status = 'draft' AND (po.auto_for_part_id = p.id OR poi.part_id = p.id)
           ORDER BY po.created_at ASC
           LIMIT 1
         ) draft_po ON TRUE
         WHERE COALESCE(ps.current_stock, 0) < p.minimum_stock_level
         ORDER BY (p.minimum_stock_level - COALESCE(ps.current_stock, 0)) DESC, p.part_code ASC`
      ),
      query(
        `SELECT pr.id, pr.request_number, pr.status, pr.reason, pr.created_at,
                d.drone_id AS drone_code, d.model AS drone_model,
                u.name AS requested_by_name,
                COALESCE(SUM(pri.quantity_requested), 0)::INTEGER AS total_units
         FROM part_requests pr
         JOIN drones d ON d.id = pr.drone_id
         JOIN users u ON u.id = pr.requested_by
         LEFT JOIN part_request_items pri ON pri.part_request_id = pr.id
         WHERE pr.status IN ('pending', 'approved')
           ${req.user!.role === 'technician' ? `AND pr.requested_by = $1` : ''}
         GROUP BY pr.id, d.drone_id, d.model, u.name
         ORDER BY CASE WHEN pr.status = 'pending' THEN 0 ELSE 1 END, pr.created_at DESC
         LIMIT 12`,
        req.user!.role === 'technician' ? [req.user!.id] : []
      ),
      query(
        `SELECT p.id, p.part_code, p.name, p.category,
                SUM(ABS(sl.quantity_change))::INTEGER AS used_this_month,
                SUM(ABS(sl.quantity_change) * sl.unit_price_at_time)::NUMERIC(12,2) AS used_value
         FROM stock_ledger sl
         JOIN parts p ON p.id = sl.part_id
         WHERE sl.entry_type = 'OUT'
           AND date_trunc('month', sl.created_at) = date_trunc('month', NOW())
         GROUP BY p.id, p.part_code, p.name, p.category
         ORDER BY used_this_month DESC, p.part_code ASC
         LIMIT 5`
      ),
      query(
        `SELECT p.category,
                COUNT(p.id)::INTEGER AS sku_count,
                COALESCE(SUM(COALESCE(ps.current_stock, 0)), 0)::INTEGER AS total_units,
                COALESCE(SUM(COALESCE(ps.current_stock, 0) * p.unit_price), 0)::NUMERIC(14,2) AS stock_value
         FROM parts p
         LEFT JOIN part_stock_view ps ON ps.part_id = p.id
         GROUP BY p.category
         ORDER BY stock_value DESC`
      ),
      query<{
        open_pos: number;
        draft_pos: number;
        total_drones: number;
        blocked_batteries: number;
        pending_requests_count: number;
        approved_requests_count: number;
      }>(
        `SELECT
           (SELECT COUNT(*)::INTEGER FROM purchase_orders WHERE status IN ('draft','ordered','partly_received')) AS open_pos,
           (SELECT COUNT(*)::INTEGER FROM purchase_orders WHERE status = 'draft') AS draft_pos,
           (SELECT COUNT(*)::INTEGER FROM drones) AS total_drones,
           (SELECT COUNT(*)::INTEGER FROM battery_units WHERE cycle_count > 300 AND status <> 'retired') AS blocked_batteries,
           (SELECT COUNT(*)::INTEGER FROM part_requests WHERE status = 'pending') AS pending_requests_count,
           (SELECT COUNT(*)::INTEGER FROM part_requests WHERE status = 'approved') AS approved_requests_count`
      ),
      query(
        `SELECT sl.id, sl.entry_type, sl.quantity_change, sl.balance_after, sl.reason, sl.created_at,
                p.part_code, p.name AS part_name,
                d.drone_id AS drone_code,
                u.name AS performed_by_name
         FROM stock_ledger sl
         JOIN parts p ON p.id = sl.part_id
         LEFT JOIN drones d ON d.id = sl.drone_id
         LEFT JOIN users u ON u.id = sl.performed_by
         ORDER BY sl.created_at DESC, sl.id DESC
         LIMIT 8`
      ),
    ]);

    res.json({
      kpis: {
        total_stock_value: Number(valueRes.rows[0]?.total_stock_value ?? 0),
        total_units: valueRes.rows[0]?.total_units ?? 0,
        total_parts: valueRes.rows[0]?.total_parts ?? 0,
        low_stock_count: lowStockRes.rows.length,
        ...countsRes.rows[0],
      },
      low_stock_parts: lowStockRes.rows,
      pending_requests: pendingReqRes.rows,
      top_used_this_month: topUsedRes.rows,
      value_by_category: categoryValueRes.rows.map((r) => ({
        ...r,
        stock_value: Number(r.stock_value),
      })),
      recent_ledger: recentLedgerRes.rows,
    });
  })
);

export default router;
