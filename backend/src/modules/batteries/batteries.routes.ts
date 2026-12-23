import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../config/db';
import { emitEvent } from '../../config/socket';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { badRequest, notFound } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

export const MAX_BATTERY_CYCLES = 300;

const createBatterySchema = z.object({
  part_id: z.string().uuid(),
  serial_number: z.string().trim().min(3).max(60),
  cycle_count: z.coerce.number().int().min(0).max(5000).default(0),
  notes: z.string().trim().max(300).optional().nullable(),
});

const updateBatterySchema = z.object({
  cycle_count: z.coerce.number().int().min(0).max(5000).optional(),
  status: z.enum(['in_stock', 'issued', 'retired']).optional(),
  drone_id: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const partId = typeof req.query.part_id === 'string' ? req.query.part_id : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const overLimit = req.query.over_limit === 'true';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (partId) {
      params.push(partId);
      conditions.push(`bu.part_id = $${params.length}`);
    }
    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`bu.status = $${params.length}`);
    }
    if (overLimit) {
      conditions.push(`bu.cycle_count > ${MAX_BATTERY_CYCLES}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT bu.*,
              p.part_code,
              p.name AS part_name,
              p.rack_location,
              d.drone_id AS drone_code,
              d.model AS drone_model,
              (bu.cycle_count > ${MAX_BATTERY_CYCLES}) AS is_blocked
       FROM battery_units bu
       JOIN parts p ON p.id = bu.part_id
       LEFT JOIN drones d ON d.id = bu.drone_id
       ${where}
       ORDER BY (bu.cycle_count > ${MAX_BATTERY_CYCLES}) DESC, bu.cycle_count DESC, bu.serial_number ASC`,
      params
    );

    res.json({ batteries: result.rows, max_cycles: MAX_BATTERY_CYCLES });
  })
);

router.post(
  '/',
  requireRole('admin', 'store_manager'),
  validateBody(createBatterySchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createBatterySchema>;
    const partRes = await query<{ id: string; category: string }>(
      `SELECT id, category FROM parts WHERE id = $1`,
      [data.part_id]
    );
    if (!partRes.rows[0]) throw notFound('Part not found');
    if (partRes.rows[0].category !== 'Batteries') {
      throw badRequest('Battery serial numbers can only be registered for parts in the Batteries category');
    }

    const result = await query(
      `INSERT INTO battery_units (part_id, serial_number, cycle_count, status, notes)
       VALUES ($1, $2, $3, 'in_stock', $4)
       RETURNING *`,
      [data.part_id, data.serial_number.toUpperCase(), data.cycle_count, data.notes || null]
    );

    emitEvent('battery:updated', { batteryId: result.rows[0].id, partId: data.part_id });
    res.status(201).json({
      battery: {
        ...result.rows[0],
        is_blocked: result.rows[0].cycle_count > MAX_BATTERY_CYCLES,
      },
    });
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'store_manager'),
  validateBody(updateBatterySchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof updateBatterySchema>;
    const fields: string[] = [];
    const values: unknown[] = [];

    for (const key of ['cycle_count', 'status', 'drone_id', 'notes'] as const) {
      if (data[key] !== undefined) {
        values.push(data[key]);
        fields.push(`${key} = $${values.length}`);
      }
    }
    if (data.status === 'in_stock' && data.drone_id === undefined) {
      fields.push(`drone_id = NULL`);
    }

    if (fields.length === 0) {
      const existing = await query(`SELECT * FROM battery_units WHERE id = $1`, [req.params.id]);
      if (!existing.rows[0]) throw notFound('Battery unit not found');
      res.json({ battery: existing.rows[0] });
      return;
    }

    values.push(req.params.id);
    const result = await query(
      `UPDATE battery_units SET ${fields.join(', ')}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING *`,
      values
    );
    if (!result.rows[0]) throw notFound('Battery unit not found');

    emitEvent('battery:updated', {
      batteryId: result.rows[0].id,
      partId: result.rows[0].part_id,
      cycleCount: result.rows[0].cycle_count,
    });

    res.json({
      battery: {
        ...result.rows[0],
        is_blocked: result.rows[0].cycle_count > MAX_BATTERY_CYCLES,
      },
    });
  })
);

export default router;
