import { Router } from 'express';
import { query } from '../../config/db';
import { requireAuth, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';

const router = Router();

router.use(requireAuth);

router.get(
  '/',
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const result = await query(
      `SELECT id, name, email, role, created_at FROM users ORDER BY role, name`
    );
    res.json({ users: result.rows });
  })
);

export default router;
