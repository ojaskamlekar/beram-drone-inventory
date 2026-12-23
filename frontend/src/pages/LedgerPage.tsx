import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock, SlidersHorizontal } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { Drone, LedgerEntry, Part } from '../types';
import { formatDateTime } from '../utils/format';

export const LedgerPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isManager = user?.role === 'store_manager';

  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [parts, setParts] = useState<Part[]>([]);
  const [drones, setDrones] = useState<Drone[]>([]);
  const [loading, setLoading] = useState(true);

  const [partFilter, setPartFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [droneFilter, setDroneFilter] = useState('');

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjPartId, setAdjPartId] = useState('');
  const [adjDelta, setAdjDelta] = useState('-1');
  const [adjReason, setAdjReason] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [ledRes, partRes, droneRes] = await Promise.all([
        api.get<{ entries: LedgerEntry[]; total: number }>('/ledger', {
          params: {
            part_id: partFilter || undefined,
            entry_type: typeFilter || undefined,
            drone_id: droneFilter || undefined,
            limit: 150,
          },
        }),
        api.get<{ parts: Part[] }>('/parts'),
        api.get<{ drones: Drone[] }>('/drones'),
      ]);
      setEntries(ledRes.data.entries);
      setTotal(ledRes.data.total);
      setParts(partRes.data.parts);
      setDrones(droneRes.data.drones);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load stock ledger'), 'error');
    } finally {
      setLoading(false);
    }
  }, [partFilter, typeFilter, droneFilter, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['inventory:updated'], load);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post('/ledger/adjust', {
        part_id: adjPartId,
        quantity_change: Number(adjDelta),
        reason: adjReason,
      });
      showToast(
        res.data.low_stock_alert?.createdNewDraft
          ? `Adjustment recorded. Auto-draft ${res.data.low_stock_alert.autoDraftPoNumber} created.`
          : 'Stock adjustment recorded in ledger.',
        'success'
      );
      setAdjustOpen(false);
      setAdjPartId('');
      setAdjDelta('-1');
      setAdjReason('');
      load();
    } catch (err) {
      showToast(getApiError(err, 'Adjustment blocked'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Stock Ledger</h1>
          <p className="text-sm text-slate-500 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-brand-700" />
            Append-only audit trail ({total.toLocaleString()} entries). Database triggers block edits and deletes.
          </p>
        </div>
        {isManager && (
          <button onClick={() => setAdjustOpen(true)} className="btn-primary self-start sm:self-auto">
            <SlidersHorizontal className="h-4 w-4" /> Adjust Stock
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <select className="input" value={partFilter} onChange={(e) => setPartFilter(e.target.value)}>
          <option value="">All Parts</option>
          {parts.map((p) => (
            <option key={p.id} value={p.id}>{p.part_code} — {p.name}</option>
          ))}
        </select>
        <select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">All Types (IN / OUT / ADJUST)</option>
          <option value="IN">IN (Received)</option>
          <option value="OUT">OUT (Issued)</option>
          <option value="ADJUST">ADJUST (Damaged / Lost / Audit)</option>
        </select>
        <select className="input" value={droneFilter} onChange={(e) => setDroneFilter(e.target.value)}>
          <option value="">All Drones</option>
          {drones.map((d) => (
            <option key={d.id} value={d.id}>{d.drone_id} — {d.model}</option>
          ))}
        </select>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading ledger...</div>
        ) : entries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No ledger entries match filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">ID</th>
                  <th className="th">Type</th>
                  <th className="th">Part</th>
                  <th className="th text-right">Change</th>
                  <th className="th text-right">Balance</th>
                  <th className="th">Drone / Battery</th>
                  <th className="th">Reason</th>
                  <th className="th">By</th>
                  <th className="th">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="td font-mono text-xs text-slate-400">#{e.id}</td>
                    <td className="td"><StatusBadge status={e.entry_type} /></td>
                    <td className="td">
                      <Link to={`/parts/${e.part_id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">
                        {e.part_code}
                      </Link>
                      <div className="text-[11px] text-slate-500 truncate max-w-[180px]">{e.part_name}</div>
                    </td>
                    <td className={`td text-right font-mono font-bold tabular-nums ${e.quantity_change > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {e.quantity_change > 0 ? `+${e.quantity_change}` : e.quantity_change}
                    </td>
                    <td className="td text-right font-mono font-semibold tabular-nums">{e.balance_after}</td>
                    <td className="td text-xs font-mono text-slate-700">
                      {e.drone_id ? (
                        <Link to={`/drones/${e.drone_id}`} className="hover:text-brand-700 hover:underline">
                          {e.drone_code}
                        </Link>
                      ) : '—'}
                      {e.battery_serial && <div className="text-[10px] text-slate-400">{e.battery_serial}</div>}
                    </td>
                    <td className="td text-xs text-slate-600 max-w-xs">{e.reason || '—'}</td>
                    <td className="td text-xs text-slate-600 whitespace-nowrap">{e.performed_by_name || '—'}</td>
                    <td className="td text-xs text-slate-500 whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Adjust Stock Modal */}
      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="Post Stock Adjustment (ADJUST)"
        subtitle="Record damaged, lost, or recounted units. A reason is strictly required and stock cannot go below zero."
      >
        <form onSubmit={handleAdjust} className="space-y-4">
          <div>
            <label className="label">Part *</label>
            <select required className="input" value={adjPartId} onChange={(e) => setAdjPartId(e.target.value)}>
              <option value="">Select part...</option>
              {parts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.part_code} — {p.name} ({p.current_stock} in stock)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Quantity Change * (negative for damaged/lost, positive for found)</label>
            <input
              required
              type="number"
              className="input font-mono"
              value={adjDelta}
              onChange={(e) => setAdjDelta(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Reason * (required)</label>
            <textarea
              required
              minLength={3}
              rows={3}
              className="input"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="e.g. Damaged during voltage drop test on bench 2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjustOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'Posting...' : 'Post Ledger Adjustment'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
