import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { Part, PurchaseOrder, Supplier } from '../types';
import { formatCurrency, formatDate } from '../utils/format';

const STATUS_TABS = ['all', 'draft', 'ordered', 'partly_received', 'received', 'cancelled'];

export const PurchaseOrdersPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const isManager = user?.role === 'store_manager';

  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(searchParams.get('status') || 'all');

  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ part_id: string; quantity_ordered: string; unit_price: string }>>([
    { part_id: '', quantity_ordered: '10', unit_price: '' },
  ]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [poRes, supRes, partRes] = await Promise.all([
        api.get<{ purchase_orders: PurchaseOrder[] }>('/purchase-orders', {
          params: { status: status !== 'all' ? status : undefined },
        }),
        api.get<{ suppliers: Supplier[] }>('/suppliers'),
        api.get<{ parts: Part[] }>('/parts'),
      ]);
      setOrders(poRes.data.purchase_orders);
      setSuppliers(supRes.data.suppliers);
      setParts(partRes.data.parts);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load purchase orders'), 'error');
    } finally {
      setLoading(false);
    }
  }, [status, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['po:updated', 'inventory:updated'], load);

  const selectStatus = (s: string) => {
    setStatus(s);
    setSearchParams(s === 'all' ? {} : { status: s });
  };

  const handlePartPick = (idx: number, partId: string) => {
    const part = parts.find((p) => p.id === partId);
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? { ...l, part_id: partId, unit_price: part ? String(part.unit_price) : l.unit_price }
          : l
      )
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post('/purchase-orders', {
        supplier_id: supplierId,
        notes: notes || null,
        items: lines.map((l) => ({
          part_id: l.part_id,
          quantity_ordered: Number(l.quantity_ordered),
          unit_price: Number(l.unit_price),
        })),
      });
      showToast(`Created draft ${res.data.purchase_order.po_number}`, 'success');
      setCreateOpen(false);
      setSupplierId('');
      setNotes('');
      setLines([{ part_id: '', quantity_ordered: '10', unit_price: '' }]);
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to create PO'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Purchase Orders</h1>
          <p className="text-sm text-slate-500">
            draft → ordered → partly received / received. Cancel only before items arrive.
          </p>
        </div>
        {isManager && (
          <button onClick={() => setCreateOpen(true)} className="btn-primary self-start sm:self-auto">
            <Plus className="h-4 w-4" /> New Purchase Order
          </button>
        )}
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {STATUS_TABS.map((s) => (
          <button
            key={s}
            onClick={() => selectStatus(s)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium capitalize transition ${
              status === s
                ? 'bg-brand-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {s.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading purchase orders...</div>
        ) : orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No purchase orders in this view.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">PO Number</th>
                  <th className="th">Supplier</th>
                  <th className="th">Status</th>
                  <th className="th text-right">Received</th>
                  <th className="th text-right">Total Value</th>
                  <th className="th">Created</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((po) => {
                  const pct =
                    po.total_ordered && po.total_ordered > 0
                      ? Math.round(((po.total_received ?? 0) / po.total_ordered) * 100)
                      : 0;
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/70">
                      <td className="td">
                        <Link
                          to={`/purchase-orders/${po.id}`}
                          className="font-mono text-xs font-bold text-brand-700 hover:underline inline-flex items-center gap-1.5"
                        >
                          {po.po_number}
                          {po.is_auto_generated && (
                            <span
                              title="Auto-generated low stock draft"
                              className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-sans font-semibold text-amber-800"
                            >
                              <Sparkles className="h-2.5 w-2.5" /> Auto
                            </span>
                          )}
                        </Link>
                        {po.notes && <div className="text-[11px] text-slate-400 truncate max-w-xs">{po.notes}</div>}
                      </td>
                      <td className="td text-sm text-slate-800">{po.supplier_name}</td>
                      <td className="td"><StatusBadge status={po.status} /></td>
                      <td className="td text-right">
                        <div className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                          {po.total_received ?? 0} / {po.total_ordered ?? 0}
                        </div>
                        <div className="w-20 h-1.5 bg-slate-100 rounded-full ml-auto mt-1 overflow-hidden">
                          <div className="h-full bg-brand-600 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="td text-right font-semibold tabular-nums">
                        {formatCurrency(po.total_amount ?? 0)}
                      </td>
                      <td className="td text-xs text-slate-500 whitespace-nowrap">{formatDate(po.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create PO Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Draft Purchase Order"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="label">Supplier *</label>
            <select
              required
              className="input"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">Select supplier...</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.lead_time_days}d lead)</option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="label mb-0">Line Items *</label>
              <button
                type="button"
                onClick={() => setLines([...lines, { part_id: '', quantity_ordered: '10', unit_price: '' }])}
                className="text-xs font-medium text-brand-700 hover:underline"
              >
                + Add line
              </button>
            </div>
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  required
                  className="input col-span-6"
                  value={line.part_id}
                  onChange={(e) => handlePartPick(idx, e.target.value)}
                >
                  <option value="">Select part...</option>
                  {parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.part_code} — {p.name}
                    </option>
                  ))}
                </select>
                <input
                  required
                  type="number"
                  min="1"
                  className="input col-span-2"
                  placeholder="Qty"
                  value={line.quantity_ordered}
                  onChange={(e) =>
                    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantity_ordered: e.target.value } : l)))
                  }
                />
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  className="input col-span-3"
                  placeholder="Unit ₹"
                  value={line.unit_price}
                  onChange={(e) =>
                    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit_price: e.target.value } : l)))
                  }
                />
                <button
                  type="button"
                  disabled={lines.length === 1}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div>
            <label className="label">Notes</label>
            <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'Creating...' : 'Create Draft PO'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
