import React, { useCallback, useEffect, useState } from 'react';
import {
  BatteryWarning,
  CheckCircle2,
  Minus,
  PackageCheck,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { BatteryUnit, Drone, Part, PartRequest } from '../types';
import { formatDateTime, reasonLabel } from '../utils/format';

const TABS = ['all', 'pending', 'approved', 'issued', 'rejected'];
const REASONS = ['repair', 'new_build', 'upgrade', 'testing', 'maintenance'] as const;

export const PartRequestsPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isTech = user?.role === 'technician';
  const isManager = user?.role === 'store_manager';

  const [requests, setRequests] = useState<PartRequest[]>([]);
  const [drones, setDrones] = useState<Drone[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [batteries, setBatteries] = useState<BatteryUnit[]>([]);
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);

  // Technician create form (mobile friendly)
  const [createOpen, setCreateOpen] = useState(false);
  const [droneId, setDroneId] = useState('');
  const [reason, setReason] = useState<(typeof REASONS)[number]>('repair');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ part_id: string; quantity_requested: number }>>([
    { part_id: '', quantity_requested: 1 },
  ]);
  const [saving, setSaving] = useState(false);

  // Reject modal
  const [rejectTarget, setRejectTarget] = useState<PartRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Issue modal (with optional battery serial selection)
  const [issueTarget, setIssueTarget] = useState<PartRequest | null>(null);
  const [batteryPick, setBatteryPick] = useState<Record<string, string[]>>({});
  const [actingId, setActingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [reqRes, droneRes, partRes, batRes] = await Promise.all([
        api.get<{ part_requests: PartRequest[] }>('/part-requests', {
          params: { status: status !== 'all' ? status : undefined },
        }),
        api.get<{ drones: Drone[] }>('/drones'),
        api.get<{ parts: Part[] }>('/parts'),
        api.get<{ batteries: BatteryUnit[] }>('/batteries', { params: { status: 'in_stock' } }),
      ]);
      setRequests(reqRes.data.part_requests);
      setDrones(droneRes.data.drones);
      setParts(partRes.data.parts);
      setBatteries(batRes.data.batteries);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load part requests'), 'error');
    } finally {
      setLoading(false);
    }
  }, [status, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['request:updated', 'inventory:updated', 'battery:updated'], load);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post('/part-requests', {
        drone_id: droneId,
        reason,
        notes: notes || null,
        items: lines,
      });
      showToast(`Submitted ${res.data.part_request.request_number}`, 'success');
      setCreateOpen(false);
      setDroneId('');
      setReason('repair');
      setNotes('');
      setLines([{ part_id: '', quantity_requested: 1 }]);
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to submit request'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (pr: PartRequest) => {
    setActingId(pr.id);
    try {
      await api.post(`/part-requests/${pr.id}/approve`);
      showToast(`Approved ${pr.request_number}`, 'success');
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to approve'), 'error');
    } finally {
      setActingId(null);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setActingId(rejectTarget.id);
    try {
      await api.post(`/part-requests/${rejectTarget.id}/reject`, { reason: rejectReason });
      showToast(`Rejected ${rejectTarget.request_number}`, 'success');
      setRejectTarget(null);
      setRejectReason('');
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to reject'), 'error');
    } finally {
      setActingId(null);
    }
  };

  const openIssueModal = (pr: PartRequest) => {
    setIssueTarget(pr);
    setBatteryPick({});
  };

  const toggleBatterySerial = (partId: string, batId: string, maxNeeded: number) => {
    setBatteryPick((prev) => {
      const current = prev[partId] || [];
      if (current.includes(batId)) {
        return { ...prev, [partId]: current.filter((x) => x !== batId) };
      }
      if (current.length >= maxNeeded) return prev;
      return { ...prev, [partId]: [...current, batId] };
    });
  };

  const confirmIssue = async () => {
    if (!issueTarget) return;
    setActingId(issueTarget.id);
    try {
      const cleaned: Record<string, string[]> = {};
      for (const [partId, ids] of Object.entries(batteryPick)) {
        if (ids.length > 0) cleaned[partId] = ids;
      }
      const res = await api.post(`/part-requests/${issueTarget.id}/issue`, {
        battery_assignments: Object.keys(cleaned).length > 0 ? cleaned : undefined,
      });
      const alerts = res.data.low_stock_alerts || [];
      const createdAuto = alerts.filter((a: { createdNewDraft?: boolean }) => a.createdNewDraft);
      showToast(
        createdAuto.length > 0
          ? `Issued ${issueTarget.request_number}. Auto-draft ${createdAuto[0].autoDraftPoNumber} created for low stock.`
          : `Issued ${issueTarget.request_number} and updated stock ledger.`,
        'success'
      );
      setIssueTarget(null);
      load();
    } catch (err) {
      showToast(getApiError(err, 'Issue blocked'), 'error');
    } finally {
      setActingId(null);
    }
  };

  const adjustQty = (idx: number, delta: number) => {
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx ? { ...l, quantity_requested: Math.max(1, l.quantity_requested + delta) } : l
      )
    );
  };

  return (
    <div className="space-y-5 pb-20 sm:pb-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Part Requests</h1>
          <p className="text-sm text-slate-500">
            pending → approved → issued (or rejected with reason). Stock decreases only when issued.
          </p>
        </div>
        {isTech && (
          <button onClick={() => setCreateOpen(true)} className="btn-primary hidden sm:inline-flex">
            <Plus className="h-4 w-4" /> New Request
          </button>
        )}
      </div>

      {/* Status Filter Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setStatus(t)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium capitalize shrink-0 transition ${
              status === t
                ? 'bg-brand-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Responsive Card Feed (great on both mobile phones & desktop) */}
      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading requests...</div>
      ) : requests.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-400">No part requests found.</div>
      ) : (
        <div className="space-y-3">
          {requests.map((pr) => (
            <div key={pr.id} className="card p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">{pr.request_number}</span>
                    <StatusBadge status={pr.status} />
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {reasonLabel(pr.reason)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    Drone: <strong className="font-mono text-slate-900">{pr.drone_code}</strong> ({pr.drone_model})
                    · Requested by <strong>{pr.requested_by_name}</strong>
                  </div>
                  <div className="text-[11px] text-slate-400">{formatDateTime(pr.created_at)}</div>
                </div>

                {/* Store Manager Actions */}
                {isManager && (pr.status === 'pending' || pr.status === 'approved') && (
                  <div className="flex flex-wrap gap-2 pt-1 sm:pt-0">
                    {pr.status === 'pending' && (
                      <button
                        onClick={() => handleApprove(pr)}
                        disabled={actingId === pr.id}
                        className="btn-primary text-xs py-1.5 px-3"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                      </button>
                    )}
                    {pr.status === 'approved' && (
                      <button
                        onClick={() => openIssueModal(pr)}
                        disabled={actingId === pr.id}
                        className="btn-primary text-xs py-1.5 px-3"
                      >
                        <PackageCheck className="h-3.5 w-3.5" /> Issue Parts
                      </button>
                    )}
                    <button
                      onClick={() => { setRejectTarget(pr); setRejectReason(''); }}
                      disabled={actingId === pr.id}
                      className="btn-secondary text-xs py-1.5 px-3 text-rose-700 border-rose-200 hover:bg-rose-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>

              {pr.notes && <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">{pr.notes}</p>}

              {pr.status === 'rejected' && pr.rejection_reason && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  <strong>Rejection reason:</strong> {pr.rejection_reason}
                </div>
              )}

              {/* Requested Parts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {pr.items.map((item) => {
                  const short = pr.status !== 'issued' && pr.status !== 'rejected' && item.current_stock < item.quantity_requested;
                  return (
                    <div
                      key={item.part_id}
                      className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                        short ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 truncate">{item.part_code}</div>
                        <div className="text-slate-500 truncate">{item.part_name}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-slate-900">×{item.quantity_requested}</div>
                        <div className={`text-[10px] ${short ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                          {item.current_stock} in stock
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Mobile-only Sticky Bottom CTA for Technicians */}
      {isTech && (
        <div className="sm:hidden fixed bottom-0 left-0 right-0 p-3 bg-white/95 backdrop-blur border-t border-slate-200 z-30">
          <button onClick={() => setCreateOpen(true)} className="btn-primary w-full py-3 text-base">
            <Plus className="h-5 w-5" /> New Part Request
          </button>
        </div>
      )}

      {/* Create Part Request Modal (Touch-friendly steppers) */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Request Parts for Drone"
        subtitle="Store manager will review, approve, and issue from stock."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Drone *</label>
              <select required className="input py-2.5" value={droneId} onChange={(e) => setDroneId(e.target.value)}>
                <option value="">Select drone...</option>
                {drones.map((d) => (
                  <option key={d.id} value={d.id}>{d.drone_id} — {d.model}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Reason *</label>
              <select className="input py-2.5" value={reason} onChange={(e) => setReason(e.target.value as (typeof REASONS)[number])}>
                {REASONS.map((r) => (
                  <option key={r} value={r}>{reasonLabel(r)}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="label mb-0">Parts Needed *</label>
              <button
                type="button"
                onClick={() => setLines([...lines, { part_id: '', quantity_requested: 1 }])}
                className="text-xs font-semibold text-brand-700"
              >
                + Add part
              </button>
            </div>
            {lines.map((line, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 p-3 space-y-2 bg-slate-50/50">
                <div className="flex gap-2 items-center">
                  <select
                    required
                    className="input flex-1"
                    value={line.part_id}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, part_id: e.target.value } : l)))
                    }
                  >
                    <option value="">Choose part...</option>
                    {parts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.part_code} · {p.name} ({p.current_stock} avail)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">Quantity</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => adjustQty(idx, -1)}
                      className="h-9 w-9 rounded-lg border border-slate-300 bg-white flex items-center justify-center active:bg-slate-100"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-10 text-center font-mono font-bold text-base tabular-nums">
                      {line.quantity_requested}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustQty(idx, 1)}
                      className="h-9 w-9 rounded-lg border border-slate-300 bg-white flex items-center justify-center active:bg-slate-100"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="label">Notes (optional)</label>
            <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Describe issue or build step..." />
          </div>

          <button type="submit" disabled={saving} className="btn-primary w-full py-2.5">
            {saving ? 'Submitting...' : 'Submit Part Request'}
          </button>
        </form>
      </Modal>

      {/* Reject Modal (reason required) */}
      <Modal
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title={`Reject ${rejectTarget?.request_number || ''}`}
        subtitle="A rejection reason is required and stored in the audit history."
      >
        <form onSubmit={handleReject} className="space-y-4">
          <div>
            <label className="label">Reason for rejection *</label>
            <textarea
              required
              minLength={3}
              rows={3}
              className="input"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Stock reserved for urgent field mission..."
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRejectTarget(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={!!actingId} className="btn-danger">Confirm Reject</button>
          </div>
        </form>
      </Modal>

      {/* Issue Modal (checks live stock + optional battery serial selector) */}
      <Modal
        open={!!issueTarget}
        onClose={() => setIssueTarget(null)}
        title={`Issue Parts — ${issueTarget?.request_number || ''}`}
        subtitle={`Issuing to ${issueTarget?.drone_code}. Stock deducts atomically using PostgreSQL row locks.`}
        maxWidth="max-w-xl"
      >
        {issueTarget && (
          <div className="space-y-4">
            {issueTarget.items.map((item) => {
              const batOptions =
                item.category === 'Batteries'
                  ? batteries.filter((b) => b.part_id === item.part_id)
                  : [];
              const selected = batteryPick[item.part_id] || [];
              const short = item.current_stock < item.quantity_requested;

              return (
                <div key={item.part_id} className={`rounded-xl border p-3.5 space-y-2.5 ${short ? 'border-rose-300 bg-rose-50/60' : 'border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{item.part_name}</div>
                      <div className="text-xs font-mono text-slate-500">{item.part_code}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-mono font-bold">Issue: {item.quantity_requested}</div>
                      <div className={`text-xs ${short ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                        Available: {item.current_stock}
                      </div>
                    </div>
                  </div>

                  {batOptions.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-600">
                        Optional: assign battery serial(s) ({selected.length}/{item.quantity_requested}) — server blocks &gt;300 cycles
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {batOptions.map((b) => {
                          const isSel = selected.includes(b.id);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => toggleBatterySerial(item.part_id, b.id, item.quantity_requested)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-mono transition ${
                                isSel
                                  ? 'bg-brand-700 text-white border-brand-700'
                                  : b.is_blocked
                                    ? 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
                              }`}
                            >
                              {b.is_blocked && <BatteryWarning className="h-3 w-3" />}
                              {b.serial_number} ({b.cycle_count}c)
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setIssueTarget(null)} className="btn-secondary">Cancel</button>
              <button onClick={confirmIssue} disabled={!!actingId} className="btn-primary">
                <PackageCheck className="h-4 w-4" /> {actingId ? 'Issuing...' : 'Confirm & Issue'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
