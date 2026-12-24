import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { query } from '../../config/db';
import { env } from '../../config/env';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { extractIp, logAudit } from '../../services/auditService';
import { unauthorized } from '../../utils/errors';

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

router.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const result = await query<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
      role: 'admin' | 'store_manager' | 'technician';
    }>(
      `SELECT id, name, email, password_hash, role FROM users WHERE LOWER(email) = LOWER($1)`,
      [email]
    );

    const user = result.rows[0];
    if (!user) {
      await logAudit(null, {
        actor: { id: null, name: null, email: email.toLowerCase(), role: null, ip: extractIp(req) },
        action: 'auth.login_failed',
        entityType: 'auth',
        entityLabel: email.toLowerCase(),
        summary: `Failed login attempt for ${email.toLowerCase()} (unknown email)`,
        metadata: { email: email.toLowerCase(), reason: 'unknown_email' },
      });
      throw unauthorized('Invalid email or password');
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      await logAudit(null, {
        actor: { id: user.id, name: user.name, email: user.email, role: user.role, ip: extractIp(req) },
        action: 'auth.login_failed',
        entityType: 'auth',
        entityId: user.id,
        entityLabel: user.email,
        summary: `Failed login attempt for ${user.name} (${user.email})`,
        metadata: { email: user.email, reason: 'invalid_password' },
      });
      throw unauthorized('Invalid email or password');
    }

    const token = jwt.sign(
      { sub: user.id, email: user.email, name: user.name, role: user.role },
      env.JWT_SECRET,
      { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
    );

    await logAudit(null, {
      actor: { id: user.id, name: user.name, email: user.email, role: user.role, ip: extractIp(req) },
      action: 'auth.login',
      entityType: 'auth',
      entityId: user.id,
      entityLabel: user.email,
      summary: `${user.name} signed in as ${user.role}`,
      metadata: { email: user.email, role: user.role },
    });

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{
      id: string;
      name: string;
      email: string;
      role: string;
      created_at: string;
    }>(`SELECT id, name, email, role, created_at FROM users WHERE id = $1`, [req.user!.id]);

    if (!result.rows[0]) {
      throw unauthorized('User account no longer exists');
    }
    res.json({ user: result.rows[0] });
  })
);

export default router;
