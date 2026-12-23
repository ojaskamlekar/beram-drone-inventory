import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../config/db';
import { emitEvent } from '../../config/socket';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { notFound } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

const createSupplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  contact_name: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  phone: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  lead_time_days: z.coerce.number().int().min(0).max(180).default(5),
});

const updateSupplierSchema = createSupplierSchema.partial();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const result = await query(
      `SELECT s.*,
              COUNT(DISTINCT p.id)::INTEGER AS part_count,
              COUNT(DISTINCT po.id) FILTER (WHERE po.status IN ('draft','ordered','partly_received'))::INTEGER AS open_po_count
       FROM suppliers s
       LEFT JOIN parts p ON p.default_supplier_id = s.id
       LEFT JOIN purchase_orders po ON po.supplier_id = s.id
       GROUP BY s.id
       ORDER BY s.name ASC`
    );
    res.json({ suppliers: result.rows });
  })
);

router.post(
  '/',
  requireRole('admin', 'store_manager'),
  validateBody(createSupplierSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createSupplierSchema>;
    const result = await query(
      `INSERT INTO suppliers (name, contact_name, email, phone, address, lead_time_days)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        data.name,
        data.contact_name || null,
        data.email || null,
        data.phone || null,
        data.address || null,
        data.lead_time_days,
      ]
    );
    emitEvent('supplier:updated', { supplierId: result.rows[0].id });
    res.status(201).json({ supplier: result.rows[0] });
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'store_manager'),
  validateBody(updateSupplierSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof updateSupplierSchema>;
    const fields: string[] = [];
    const values: unknown[] = [];

    for (const key of ['name', 'contact_name', 'email', 'phone', 'address', 'lead_time_days'] as const) {
      if (data[key] !== undefined) {
        values.push(data[key] === '' ? null : data[key]);
        fields.push(`${key} = $${values.length}`);
      }
    }

    if (fields.length === 0) {
      const existing = await query(`SELECT * FROM suppliers WHERE id = $1`, [req.params.id]);
      if (!existing.rows[0]) throw notFound('Supplier not found');
      res.json({ supplier: existing.rows[0] });
      return;
    }

    values.push(req.params.id);
    const result = await query(
      `UPDATE suppliers SET ${fields.join(', ')}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING *`,
      values
    );

    if (!result.rows[0]) throw notFound('Supplier not found');
    emitEvent('supplier:updated', { supplierId: result.rows[0].id });
    res.json({ supplier: result.rows[0] });
  })
);

export default router;
