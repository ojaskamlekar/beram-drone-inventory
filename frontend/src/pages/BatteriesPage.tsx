import React, { useCallback, useEffect, useState } from 'react';
import { BatteryCharging, BatteryWarning, Edit3, Plus } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { BatteryUnit, Part } from '../types';

export const BatteriesPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const canEdit = user?.role === 'admin' || user?.role === 'store_manager';

  const [batteries, setBatteries] = useState<BatteryUnit[]>([]);
  const [batteryParts, setBatteryParts] = useState<Part[]>([]);
  const [maxCycles, setMaxCycles] = useState(300);
  const [overLimitOnly, setOverLimitOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ part_id: '', serial_number: '', cycle_count: '0', notes: '' });
  const [editTarget, setEditTarget] = useState<BatteryUnit | null>(null);
  const [editCycles, setEditCycles] = useState('0');
  const [editStatus, setEditStatus] = useState<BatteryUnit['status']>('in_stock');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [batRes, partRes] = await Promise.all([
        api.get<{ batteries: BatteryUnit[]; max_cycles: number }>('/batteries', {
          params: { over_limit: overLimitOnly ? 'true' : undefined },
        }),
        api.get<{ parts: Part[] }>('/parts', { params: { category: 'Batteries' } }),
      ]);
      setBatteries(batRes.data.batteries);
      setMaxCycles(batRes.data.max_cycles);
      setBatteryParts(partRes.data.parts);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load batteries'), 'error');
    } finally {
      setLoading(false);
    }
  }, [overLimitOnly, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['battery:updated'], load);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/batteries', { ...form, cycle_count: Number(form.cycle_count) });
      showToast(`Registered ${form.serial_number.toUpperCase()}`, 'success');
      setCreateOpen(false);
      setForm({ part_id: '', serial_number: '', cycle_count: '0', notes: '' });
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to register battery'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    try {
      await api.patch(`/batteries/${editTarget.id}`, {
        cycle_count: Number(editCycles),
        status: editStatus,
      });
      showToast(`Updated ${editTarget.serial_number}`, 'success');
      setEditTarget(null);
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to update battery'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Battery Cycle Tracker</h1>
          <p className="text-sm text-slate-500">
            Tracks packs by serial number. The server blocks issuing any battery above <strong>{maxCycles} charge cycles</strong>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setOverLimitOnly(!overLimitOnly)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
              overLimitOnly
                ? 'bg-rose-50 border-rose-300 text-rose-700'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <BatteryWarning className="h-4 w-4" /> Over {maxCycles} Cycles
          </button>
          {canEdit && (
            <button onClick={() => setCreateOpen(true)} className="btn-primary">
              <Plus className="h-4 w-4" /> Register Pack
            </button>
          )}
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading battery units...</div>
        ) : batteries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No battery units found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Serial Number</th>
                  <th className="th">Battery SKU</th>
                  <th className="th">Status</th>
                  <th className="th">Charge Cycles</th>
                  <th className="th">Assigned Drone</th>
                  <th className="th text-right">Issue Guard</th>
                  {canEdit && <th className="th text-right">Update</th>}
                </tr>
              </thead>
              <tbody>
                {batteries.map((b) => {
                  const pct = Math.min(100, Math.round((b.cycle_count / maxCycles) * 100));
                  const barColor = b.cycle_count > maxCycles ? 'bg-rose-600' : b.cycle_count > 250 ? 'bg-amber-500' : 'bg-emerald-600';
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="td font-mono text-xs font-bold text-slate-900 inline-flex items-center gap-2">
                        <BatteryCharging className={`h-4 w-4 ${b.is_blocked ? 'text-rose-600' : 'text-brand-600'}`} />
                        {b.serial_number}
                      </td>
                      <td className="td">
                        <div className="text-xs font-medium text-slate-800">{b.part_name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{b.part_code}</div>
                      </td>
                      <td className="td"><StatusBadge status={b.status} /></td>
                      <td className="td">
                        <div className="flex items-center gap-2.5">
                          <div className="w-24 h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                          </div>
                          <span className={`font-mono text-xs font-bold tabular-nums ${b.is_blocked ? 'text-rose-600' : 'text-slate-800'}`}>
                            {b.cycle_count} / {maxCycles}
                          </span>
                        </div>
                      </td>
                      <td className="td font-mono text-xs text-slate-600">{b.drone_code || '—'}</td>
                      <td className="td text-right">
                        {b.is_blocked ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
                            Blocked
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                            Safe
                          </span>
                        )}
                      </td>
                      {canEdit && (
                        <td className="td text-right">
                          <button
                            onClick={() => {
                              setEditTarget(b);
                              setEditCycles(String(b.cycle_count));
                              setEditStatus(b.status);
                            }}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-700"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Register Battery */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register Battery Serial">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="label">Battery SKU *</label>
            <select required className="input" value={form.part_id} onChange={(e) => setForm({ ...form, part_id: e.target.value })}>
              <option value="">Select battery part...</option>
              {batteryParts.map((p) => (
                <option key={p.id} value={p.id}>{p.part_code} — {p.name}</option>
              ))}
            </select>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Serial Number *</label>
              <input required className="input font-mono uppercase" value={form.serial_number} onChange={(e) => setForm({ ...form, serial_number: e.target.value.toUpperCase() })} placeholder="BRM-6S13-007" />
            </div>
            <div>
              <label className="label">Initial Cycle Count</label>
              <input type="number" min="0" className="input font-mono" value={form.cycle_count} onChange={(e) => setForm({ ...form, cycle_count: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving...' : 'Register'}</button>
          </div>
        </form>
      </Modal>

      {/* Update Cycles / Status */}
      <Modal open={!!editTarget} onClose={() => setEditTarget(null)} title={`Update ${editTarget?.serial_number || ''}`}>
        <form onSubmit={handleUpdate} className="space-y-4">
          <div>
            <label className="label">Charge Cycle Count</label>
            <input type="number" min="0" className="input font-mono" value={editCycles} onChange={(e) => setEditCycles(e.target.value)} />
            {Number(editCycles) > maxCycles && (
              <p className="text-xs text-rose-600 mt-1">
                Above {maxCycles} cycles — server will block this pack from being issued.
              </p>
            )}
          </div>
          <div>
            <label className="label">Status</label>
            <select className="input" value={editStatus} onChange={(e) => setEditStatus(e.target.value as BatteryUnit['status'])}>
              <option value="in_stock">In Stock</option>
              <option value="issued">Issued</option>
              <option value="retired">Retired</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditTarget(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving...' : 'Save Changes'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
