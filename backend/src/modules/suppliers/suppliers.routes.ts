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
    const supplier = await withTransaction(async (client) => {
      const result = await client.query(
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
      const created = result.rows[0];
      await logAudit(client, {
        actor: actorFromReq(req),
        action: 'supplier.created',
        entityType: 'supplier',
        entityId: created.id,
        entityLabel: created.name,
        summary: `Added supplier ${created.name} (${created.lead_time_days}d lead time)`,
        metadata: {
          name: created.name,
          contact_name: created.contact_name,
          email: created.email,
          phone: created.phone,
          lead_time_days: created.lead_time_days,
        },
      });
      return created;
    });
    emitEvent('supplier:updated', { supplierId: supplier.id });
    emitAuditEvent('supplier.created', 'supplier');
    res.status(201).json({ supplier });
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

    const { supplier, changed } = await withTransaction(async (client) => {
      const existingRes = await client.query(`SELECT * FROM suppliers WHERE id = $1 FOR UPDATE`, [req.params.id]);
      const before = existingRes.rows[0];
      if (!before) throw notFound('Supplier not found');

      if (fields.length === 0) {
        return { supplier: before, changed: false };
      }

      values.push(req.params.id);
      const result = await client.query(
        `UPDATE suppliers SET ${fields.join(', ')}, updated_at = NOW()
         WHERE id = $${values.length}
         RETURNING *`,
        values
      );
      const after = result.rows[0];
      const changes = diffFields(before, after, ['name', 'contact_name', 'email', 'phone', 'address', 'lead_time_days']);
      if (Object.keys(changes).length > 0) {
        await logAudit(client, {
          actor: actorFromReq(req),
          action: 'supplier.updated',
          entityType: 'supplier',
          entityId: after.id,
          entityLabel: after.name,
          summary: `Updated supplier ${after.name} (${Object.keys(changes).join(', ')})`,
          metadata: { changes },
        });
        return { supplier: after, changed: true };
      }
      return { supplier: after, changed: false };
    });

    emitEvent('supplier:updated', { supplierId: supplier.id });
    if (changed) emitAuditEvent('supplier.updated', 'supplier');
    res.json({ supplier });
  })
);

export default router;
