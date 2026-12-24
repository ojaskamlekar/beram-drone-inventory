import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Lock, Search, ShieldCheck } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { AuditLogEntry } from '../types';
import { formatDateTime, roleLabel } from '../utils/format';

const PAGE_SIZE = 30;

const ENTITY_STYLE: Record<string, string> = {
  auth: 'bg-secondary-container text-on-secondary-container',
  purchase_order: 'bg-success-container text-on-success-container',
  part_request: 'bg-warning-container text-on-warning-container',
  stock_ledger: 'bg-surface-container text-on-surface',
  supplier: 'bg-secondary-container text-on-secondary-container',
  part: 'bg-surface-container-low text-on-surface-variant',
  drone: 'bg-surface-container-low text-on-surface-variant',
  battery: 'bg-error-container text-on-error-container',
  report: 'bg-surface-container text-on-surface-variant',
};

function actionTone(action: string): string {
  if (action.includes('failed') || action.includes('cancelled') || action.includes('rejected')) {
    return 'bg-error-container text-on-error-container';
  }
  if (action.includes('approved') || action.includes('received') || action.includes('issued') || action.includes('created')) {
    return 'bg-success-container text-on-success-container';
  }
  if (action.includes('updated') || action.includes('adjusted') || action.includes('auto_draft')) {
    return 'bg-warning-container text-on-warning-container';
  }
  return 'bg-secondary-container text-on-secondary-container';
}

interface AuditMeta {
  entity_types: string[];
  actions: string[];
  actors: Array<{ actor_id: string; actor_name: string; actor_email: string; actor_role: string }>;
}

export const AuditLogPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const allowed = user?.role === 'admin' || user?.role === 'store_manager';

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [meta, setMeta] = useState<AuditMeta>({ entity_types: [], actions: [], actors: [] });
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('all');
  const [action, setAction] = useState('all');
  const [actorId, setActorId] = useState('all');

  const loadMeta = useCallback(async () => {
    if (!allowed) return;
    try {
      const res = await api.get<AuditMeta>('/audit-logs/meta');
      setMeta(res.data);
    } catch {
      // non-fatal
    }
  }, [allowed]);

  const load = useCallback(async () => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    try {
      const res = await api.get<{ logs: AuditLogEntry[]; total: number }>('/audit-logs', {
        params: {
          search: search || undefined,
          entity_type: entityType !== 'all' ? entityType : undefined,
          action: action !== 'all' ? action : undefined,
          actor_id: actorId !== 'all' ? actorId : undefined,
          limit: PAGE_SIZE,
          offset,
        },
      });
      setLogs(res.data.logs);
      setTotal(res.data.total);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load audit log'), 'error');
    } finally {
      setLoading(false);
    }
  }, [allowed, search, entityType, action, actorId, offset, showToast]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  useLiveEvents(['audit:created'], () => {
    load();
    loadMeta();
  });

  if (!allowed) {
    return (
      <div className="card p-8 text-center space-y-2">
        <ShieldCheck className="h-8 w-8 text-on-surface-variant mx-auto" />
        <h1 className="font-headline text-headline-md text-on-surface">Restricted Access</h1>
        <p className="font-body text-body-md text-on-surface-variant">
          The system-wide Activity &amp; Audit Log is restricted to Admins and Store Managers.
        </p>
      </div>
    );
  }

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + logs.length, total);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg text-on-surface">Activity &amp; Audit Log</h1>
          <p className="font-body text-body-sm text-on-surface-variant flex items-center gap-1.5 mt-0.5">
            <Lock className="h-3.5 w-3.5 text-primary shrink-0" />
            Immutable trail ({total.toLocaleString('en-IN')} events) covering logins, approvals, cancellations, and master-data edits.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-container-low border border-outline-variant px-3 py-1 font-mono text-mono-sm text-on-surface-variant self-start sm:self-auto">
          Separate from Stock Ledger
        </span>
      </div>

      {/* Filters */}
      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            className="input pl-9"
            placeholder="Search summary, actor, PO, SKU..."
            value={search}
            onChange={(e) => { setOffset(0); setSearch(e.target.value); }}
          />
        </div>
        <select
          className="input"
          value={entityType}
          onChange={(e) => { setOffset(0); setEntityType(e.target.value); }}
        >
          <option value="all">All Entities</option>
          {meta.entity_types.map((t) => (
            <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <select
          className="input font-mono text-xs"
          value={action}
          onChange={(e) => { setOffset(0); setAction(e.target.value); }}
        >
          <option value="all">All Actions</option>
          {meta.actions.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          className="input"
          value={actorId}
          onChange={(e) => { setOffset(0); setActorId(e.target.value); }}
        >
          <option value="all">All Actors</option>
          {meta.actors.map((a) => (
            <option key={a.actor_id} value={a.actor_id}>
              {a.actor_name} ({roleLabel(a.actor_role)})
            </option>
          ))}
        </select>
      </div>

      {/* Audit Log Table */}
      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-8 text-center font-body text-body-sm text-on-surface-variant">
            Loading audit events...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center font-body text-body-sm text-on-surface-variant">
            No audit events match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr>
                  <th className="th">Timestamp</th>
                  <th className="th">Actor</th>
                  <th className="th">Action</th>
                  <th className="th">Entity</th>
                  <th className="th">Summary</th>
                  <th className="th text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const isOpen = expandedId === log.id;
                  const hasMeta = log.metadata && Object.keys(log.metadata).length > 0;
                  return (
                    <React.Fragment key={log.id}>
                      <tr className="hover:bg-surface-container-low/60 transition-colors duration-state-change">
                        <td className="td font-mono text-mono-sm text-on-surface-variant whitespace-nowrap tabular-nums">
                          {formatDateTime(log.created_at)}
                        </td>
                        <td className="td whitespace-nowrap">
                          <div className="font-label text-label-lg text-on-surface">
                            {log.actor_name || 'Unknown'}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-variant">
                            {log.actor_email || '—'}
                            {log.actor_role ? ` · ${roleLabel(log.actor_role)}` : ''}
                          </div>
                        </td>
                        <td className="td whitespace-nowrap">
                          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${actionTone(log.action)}`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="td whitespace-nowrap">
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-label text-[10px] uppercase ${ENTITY_STYLE[log.entity_type] || 'bg-surface-container-low text-on-surface-variant'}`}>
                            {log.entity_type.replace(/_/g, ' ')}
                          </span>
                          {log.entity_label && (
                            <div className="font-mono text-mono-sm text-on-surface mt-0.5">
                              {log.entity_label}
                            </div>
                          )}
                        </td>
                        <td className="td font-body text-body-sm text-on-surface max-w-md">
                          {log.summary}
                        </td>
                        <td className="td text-right whitespace-nowrap">
                          {hasMeta ? (
                            <button
                              type="button"
                              onClick={() => setExpandedId(isOpen ? null : log.id)}
                              className="inline-flex items-center gap-1 rounded border border-outline-variant bg-surface-container-lowest px-2.5 py-1 font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-primary transition-colors duration-state-change"
                            >
                              {isOpen ? 'Hide' : 'View'}
                              {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </button>
                          ) : (
                            <span className="font-mono text-mono-sm text-outline">—</span>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-surface-container-low/70">
                          <td colSpan={6} className="px-5 py-3 border-b border-outline-variant/60">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono text-on-surface-variant">
                              <span>Event #{log.id} · Entity ID: {log.entity_id || '—'}</span>
                              <span>IP: {log.ip_address || '—'}</span>
                            </div>
                            <pre className="rounded bg-surface-container-lowest border border-outline-variant p-3 font-mono text-xs text-on-surface overflow-x-auto">
                              {JSON.stringify(log.metadata, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {total > 0 && (
          <div className="px-5 py-3 border-t border-outline-variant bg-surface-container-low flex items-center justify-between gap-3">
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              Showing {pageStart}–{pageEnd} of {total}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
