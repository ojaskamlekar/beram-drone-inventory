import { Router } from 'express';
import { query } from '../../config/db';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';

const router = Router();
router.use(requireAuth);
// System-wide audit trail (including login attempts) is restricted to Admin & Store Manager
router.use(requireRole('admin', 'store_manager'));

router.get(
  '/meta',
  asyncHandler(async (_req, res) => {
    const [entityRes, actionRes, actorRes] = await Promise.all([
      query<{ entity_type: string }>(
        `SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type ASC`
      ),
      query<{ action: string }>(
        `SELECT DISTINCT action FROM audit_logs ORDER BY action ASC`
      ),
      query<{ actor_id: string; actor_name: string; actor_email: string; actor_role: string }>(
        `SELECT DISTINCT actor_id, actor_name, actor_email, actor_role
         FROM audit_logs
         WHERE actor_id IS NOT NULL
         ORDER BY actor_name ASC`
      ),
    ]);

    res.json({
      entity_types: entityRes.rows.map((r) => r.entity_type),
      actions: actionRes.rows.map((r) => r.action),
      actors: actorRes.rows,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const entityType = typeof req.query.entity_type === 'string' ? req.query.entity_type.trim() : '';
    const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    const actorId = typeof req.query.actor_id === 'string' ? req.query.actor_id.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const from = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const to = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (entityType && entityType !== 'all') {
      params.push(entityType);
      conditions.push(`entity_type = $${params.length}`);
    }
    if (action && action !== 'all') {
      params.push(action);
      conditions.push(`action = $${params.length}`);
    }
    if (actorId && actorId !== 'all') {
      params.push(actorId);
      conditions.push(`actor_id = $${params.length}::uuid`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(
        `(summary ILIKE $${params.length} OR entity_label ILIKE $${params.length} OR actor_name ILIKE $${params.length} OR actor_email ILIKE $${params.length} OR action ILIKE $${params.length})`
      );
    }
    if (from) {
      params.push(from);
      conditions.push(`created_at >= $${params.length}::TIMESTAMPTZ`);
    }
    if (to) {
      params.push(to);
      conditions.push(`created_at <= $${params.length}::TIMESTAMPTZ`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::INTEGER AS total FROM audit_logs ${where}`,
      params
    );

    const dataParams = [...params, limit, offset];
    const result = await query(
      `SELECT id, actor_id, actor_name, actor_email, actor_role,
              action, entity_type, entity_id, entity_label,
              summary, metadata, ip_address, created_at
       FROM audit_logs
       ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    res.json({
      logs: result.rows,
      total: countRes.rows[0]?.total ?? 0,
      limit,
      offset,
    });
  })
);

export default router;
