import React, { useCallback, useEffect, useState } from 'react';
import { Mail, Phone, Plus, Truck } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { Supplier } from '../types';

export const SuppliersPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const canEdit = user?.role === 'admin' || user?.role === 'store_manager';

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ name: '', contact_name: '', email: '', phone: '', address: '', lead_time_days: '5' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ suppliers: Supplier[] }>('/suppliers');
      setSuppliers(res.data.suppliers);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load suppliers'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['supplier:updated', 'po:updated'], load);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/suppliers', { ...form, lead_time_days: Number(form.lead_time_days) });
      showToast(`Added supplier ${form.name}`, 'success');
      setModalOpen(false);
      setForm({ name: '', contact_name: '', email: '', phone: '', address: '', lead_time_days: '5' });
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to save supplier'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Suppliers</h1>
          <p className="text-sm text-slate-500">Vendors supplying drone spares and batteries.</p>
        </div>
        {canEdit && (
          <button onClick={() => setModalOpen(true)} className="btn-primary self-start sm:self-auto">
            <Plus className="h-4 w-4" /> Add Supplier
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading suppliers...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {suppliers.map((s) => (
            <div key={s.id} className="card p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="h-10 w-10 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center">
                  <Truck className="h-5 w-5" />
                </div>
                <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                  {s.lead_time_days}d lead
                </span>
              </div>
              <div>
                <h3 className="font-bold text-slate-900">{s.name}</h3>
                {s.contact_name && <div className="text-xs text-slate-500">{s.contact_name}</div>}
              </div>
              <div className="space-y-1 text-xs text-slate-600">
                {s.email && (
                  <div className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 text-slate-400" /> {s.email}</div>
                )}
                {s.phone && (
                  <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-slate-400" /> {s.phone}</div>
                )}
                {s.address && <div className="text-slate-500 pt-1">{s.address}</div>}
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span><strong className="text-slate-800">{s.part_count ?? 0}</strong> default parts</span>
                <span><strong className="text-slate-800">{s.open_po_count ?? 0}</strong> open POs</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Supplier">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="label">Supplier Name *</label>
            <input required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Contact Name</label>
              <input className="input" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />
            </div>
            <div>
              <label className="label">Lead Time (days)</label>
              <input type="number" min="0" className="input" value={form.lead_time_days} onChange={(e) => setForm({ ...form, lead_time_days: e.target.value })} />
            </div>
            <div>
              <label className="label">Email</label>
              <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <label className="label">Phone</label>
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="label">Address</label>
            <textarea className="input" rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving...' : 'Create Supplier'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
