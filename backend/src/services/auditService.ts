import { Request } from 'express';
import { PoolClient } from 'pg';
import { pool } from '../config/db';
import { emitEvent } from '../config/socket';

export type AuditEntityType =
  | 'auth'
  | 'part'
  | 'drone'
  | 'supplier'
  | 'purchase_order'
  | 'part_request'
  | 'stock_ledger'
  | 'battery'
  | 'report';

export interface AuditActor {
  id: string | null;
  name: string | null;
  email: string | null;
  role: string | null;
  ip?: string | null;
}

export interface AuditEntryInput {
  actor: AuditActor;
  action: string;
  entityType: AuditEntityType;
  entityId?: string | null;
  entityLabel?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN = /password|token|secret|authorization|hash/i;

function sanitizeMetadata(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

export function extractIp(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || null;
}

export function actorFromReq(req: Request): AuditActor {
  return {
    id: req.user?.id ?? null,
    name: req.user?.name ?? null,
    email: req.user?.email ?? null,
    role: req.user?.role ?? null,
    ip: extractIp(req),
  };
}

/**
 * Computes a clean field-level diff { field: { from, to } } for update operations.
 */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: string[]
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const f of fields) {
    const b = before[f] ?? null;
    const a = after[f] ?? null;
    if (String(b) !== String(a)) {
      changes[f] = { from: b, to: a };
    }
  }
  return changes;
}

/**
 * Inserts an immutable audit_logs row.
 * Pass the active transaction `PoolClient` when logging mutations so audit entries
 * commit/roll back atomically with the operation itself.
 */
export async function logAudit(
  executor: PoolClient | null,
  input: AuditEntryInput
): Promise<void> {
  const runner = executor ?? pool;
  await runner.query(
    `INSERT INTO audit_logs (
       actor_id, actor_name, actor_email, actor_role,
       action, entity_type, entity_id, entity_label,
       summary, metadata, ip_address
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
    [
      input.actor.id,
      input.actor.name,
      input.actor.email,
      input.actor.role,
      input.action,
      input.entityType,
      input.entityId ?? null,
      input.entityLabel ?? null,
      input.summary,
      JSON.stringify(sanitizeMetadata(input.metadata)),
      input.actor.ip ?? null,
    ]
  );

  // If writing outside a transaction, broadcast right away; transactional callers
  // call emitAuditEvent() after COMMIT so clients never see rolled-back events.
  if (!executor) {
    emitAuditEvent(input.action, input.entityType);
  }
}

export function emitAuditEvent(action?: string, entityType?: AuditEntityType): void {
  emitEvent('audit:created', { action, entityType });
}
