import { Router } from 'express';
import { stringify } from 'csv-stringify/sync';
import { query } from '../../config/db';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { actorFromReq, logAudit } from '../../services/auditService';

const router = Router();
router.use(requireAuth);

/**
 * Bonus: Download live stock report as CSV (computed strictly from stock_ledger).
 */
router.get(
  '/stock.csv',
  requireRole('admin', 'store_manager'),
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT p.part_code,
              p.name,
              p.category,
              p.rack_location,
              p.unit_price,
              p.minimum_stock_level,
              COALESCE(ps.current_stock, 0)::INTEGER AS current_stock,
              (COALESCE(ps.current_stock, 0) * p.unit_price)::NUMERIC(14,2) AS stock_value,
              CASE WHEN COALESCE(ps.current_stock, 0) < p.minimum_stock_level THEN 'LOW' ELSE 'OK' END AS stock_status,
              s.name AS default_supplier
       FROM parts p
       LEFT JOIN part_stock_view ps ON ps.part_id = p.id
       LEFT JOIN suppliers s ON s.id = p.default_supplier_id
       ORDER BY p.category ASC, p.part_code ASC`
    );

    const csv = stringify(result.rows, {
      header: true,
      columns: [
        { key: 'part_code', header: 'Part Code' },
        { key: 'name', header: 'Name' },
        { key: 'category', header: 'Category' },
        { key: 'rack_location', header: 'Rack Location' },
        { key: 'unit_price', header: 'Unit Price' },
        { key: 'minimum_stock_level', header: 'Minimum Stock' },
        { key: 'current_stock', header: 'Current Stock' },
        { key: 'stock_value', header: 'Stock Value' },
        { key: 'stock_status', header: 'Status' },
        { key: 'default_supplier', header: 'Default Supplier' },
      ],
    });

    const stamp = new Date().toISOString().slice(0, 10);
    await logAudit(null, {
      actor: actorFromReq(req),
      action: 'report.exported',
      entityType: 'report',
      entityLabel: `beram-stock-report-${stamp}.csv`,
      summary: `Exported stock report CSV (${result.rows.length} parts)`,
      metadata: { row_count: result.rows.length, format: 'csv' },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="beram-stock-report-${stamp}.csv"`);
    res.send(csv);
  })
);

export default router;
