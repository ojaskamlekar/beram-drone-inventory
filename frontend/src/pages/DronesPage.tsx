import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cpu, Plus, Search } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { Drone } from '../types';
import { formatCurrency } from '../utils/format';

export const DronesPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = user?.role === 'admin';

  const [drones, setDrones] = useState<Drone[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ drone_id: '', model: '', status: 'active' as Drone['status'], notes: '' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ drones: Drone[] }>('/drones', {
        params: { search: search || undefined },
      });
      setDrones(res.data.drones);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load drones'), 'error');
    } finally {
      setLoading(false);
    }
  }, [search, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['drone:updated', 'inventory:updated'], load);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/drones', form);
      showToast(`Drone ${form.drone_id.toUpperCase()} added`, 'success');
      setModalOpen(false);
      setForm({ drone_id: '', model: '', status: 'active', notes: '' });
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to create drone'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Drone Fleet</h1>
          <p className="text-sm text-slate-500">
            Open any drone to inspect every part ever issued to it from the stock ledger.
          </p>
        </div>
        {isAdmin && (
          <button onClick={() => setModalOpen(true)} className="btn-primary self-start sm:self-auto">
            <Plus className="h-4 w-4" /> Add Drone
          </button>
        )}
      </div>

      <div className="card p-4">
        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            className="input pl-9"
            placeholder="Search by drone ID or model..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading drones...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {drones.map((d) => (
            <Link
              key={d.id}
              to={`/drones/${d.id}`}
              className="card p-5 hover:border-brand-400 hover:shadow-md transition group"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="h-10 w-10 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center group-hover:bg-brand-700 group-hover:text-white transition">
                  <Cpu className="h-5 w-5" />
                </div>
                <StatusBadge status={d.status} />
              </div>
              <div className="mt-4">
                <div className="font-mono text-xs font-semibold text-brand-700">{d.drone_id}</div>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">{d.model}</h3>
                {d.notes && <p className="text-xs text-slate-500 mt-1 line-clamp-2">{d.notes}</p>}
              </div>
              <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                <div>
                  <span className="text-slate-500">Issued: </span>
                  <span className="font-semibold text-slate-900 tabular-nums">{d.total_parts_issued ?? 0} units</span>
                </div>
                <div className="font-semibold text-slate-700 tabular-nums">
                  {formatCurrency(d.total_issued_cost ?? 0)}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Drone">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="label">Drone ID (unique) *</label>
            <input
              required
              className="input font-mono uppercase"
              value={form.drone_id}
              onChange={(e) => setForm({ ...form, drone_id: e.target.value.toUpperCase() })}
              placeholder="DRN-011"
            />
          </div>
          <div>
            <label className="label">Model *</label>
            <input
              required
              className="input"
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              placeholder="BeRam SurveyQuad X6"
            />
          </div>
          <div>
            <label className="label">Status</label>
            <select
              className="input"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as Drone['status'] })}
            >
              <option value="active">Active</option>
              <option value="building">Building</option>
              <option value="maintenance">Maintenance</option>
              <option value="retired">Retired</option>
            </select>
          </div>
          <div>
            <label className="label">Notes</label>
            <textarea
              className="input"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'Adding...' : 'Add Drone'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
