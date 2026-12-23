import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, PackageCheck, Send, Sparkles } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { LedgerEntry, PurchaseOrder, PurchaseOrderItem } from '../types';
import { formatCurrency, formatDateTime } from '../utils/format';

export const PurchaseOrderDetailPage: React.FC = () => {
  const { id } = useParams();
  const { user } = useAuth();
  const { showToast } = useToast();
  const isManager = user?.role === 'store_manager';

  const [po, setPo] = useState<PurchaseOrder | null>(null);
  const [items, setItems] = useState<PurchaseOrderItem[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [acting, setActing] = useState(false);

  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, string>>({});
  const [receiveNotes, setReceiveNotes] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{
        purchase_order: PurchaseOrder;
        items: PurchaseOrderItem[];
        ledger_entries: LedgerEntry[];
      }>(`/purchase-orders/${id}`);
      setPo(res.data.purchase_order);
      setItems(res.data.items);
      setLedger(res.data.ledger_entries);
      setError('');
    } catch (err) {
      setError(getApiError(err, 'Failed to load purchase order'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['po:updated', 'inventory:updated'], load);

  const handleOrder = async () => {
    if (!po) return;
    setActing(true);
    try {
      await api.post(`/purchase-orders/${po.id}/order`);
      showToast(`${po.po_number} marked as ordered`, 'success');
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to mark ordered'), 'error');
    } finally {
      setActing(false);
    }
  };

  const handleCancel = async () => {
    if (!po) return;
    if (!window.confirm(`Cancel ${po.po_number}? This cannot be undone.`)) return;
    setActing(true);
    try {
      await api.post(`/purchase-orders/${po.id}/cancel`);
      showToast(`${po.po_number} cancelled`, 'success');
      load();
    } catch (err) {
      showToast(getApiError(err, 'Cannot cancel PO'), 'error');
    } finally {
      setActing(false);
    }
  };

  const openReceive = () => {
    const init: Record<string, string> = {};
    for (const item of items) {
      if (item.quantity_remaining > 0) {
        init[item.part_id] = String(item.quantity_remaining);
      }
    }
    setReceiveQtys(init);
    setReceiveNotes('');
    setReceiveOpen(true);
  };

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!po) return;
    const payloadItems = Object.entries(receiveQtys)
      .map(([part_id, qty]) => ({ part_id, quantity_received: Number(qty) || 0 }))
      .filter((i) => i.quantity_received > 0);

    if (payloadItems.length === 0) {
      showToast('Enter at least one positive quantity to receive', 'error');
      return;
    }

    setActing(true);
    try {
      const res = await api.post(`/purchase-orders/${po.id}/receive`, {
        items: payloadItems,
        notes: receiveNotes || null,
      });
      showToast(
        `Received stock! PO status is now '${res.data.purchase_order.status.replace(/_/g, ' ')}'.`,
        'success'
      );
      setReceiveOpen(false);
      load();
    } catch (err) {
      showToast(getApiError(err, 'Receive failed'), 'error');
    } finally {
      setActing(false);
    }
  };

  if (loading) return <div className="py-10 text-center text-sm text-slate-500">Loading PO...</div>;
  if (error || !po) return <div className="card p-6 text-sm text-rose-600">{error || 'PO not found'}</div>;

  const canOrder = isManager && po.status === 'draft';
  const canReceive = isManager && (po.status === 'ordered' || po.status === 'partly_received');
  const canCancel = isManager && (po.status === 'draft' || po.status === 'ordered');

  return (
    <div className="space-y-6">
      <Link to="/purchase-orders" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Back to Purchase Orders
      </Link>

      <div className="card p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-bold text-slate-900">{po.po_number}</h1>
            <StatusBadge status={po.status} />
            {po.is_auto_generated && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                <Sparkles className="h-3 w-3" /> Auto-Generated Draft
              </span>
            )}
          </div>
          <div className="text-sm text-slate-600">
            Supplier: <strong className="text-slate-900">{po.supplier_name}</strong>
            {po.lead_time_days ? ` · ${po.lead_time_days}d lead time` : ''}
          </div>
          {po.notes && <p className="text-xs text-slate-500">{po.notes}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-4 text-right">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Order Value</div>
            <div className="text-xl font-bold tabular-nums text-slate-900">
              {formatCurrency(po.total_amount ?? 0)}
            </div>
          </div>
          {canOrder && (
            <button onClick={handleOrder} disabled={acting} className="btn-primary">
              <Send className="h-4 w-4" /> Place Order
            </button>
          )}
          {canReceive && (
            <button onClick={openReceive} disabled={acting} className="btn-primary">
              <PackageCheck className="h-4 w-4" /> Receive Items
            </button>
          )}
          {canCancel && (
            <button onClick={handleCancel} disabled={acting} className="btn-danger">
              <Ban className="h-4 w-4" /> Cancel PO
            </button>
          )}
        </div>
      </div>

      {/* Line Items */}
      <div className="card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Order Line Items</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Part</th>
                <th className="th">Rack</th>
                <th className="th text-right">Unit Price</th>
                <th className="th text-right">Ordered</th>
                <th className="th text-right">Received</th>
                <th className="th text-right">Remaining</th>
                <th className="th text-right">In Stock Now</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="td">
                    <Link to={`/parts/${item.part_id}`} className="font-medium text-slate-900 hover:text-brand-700">
                      {item.part_name}
                    </Link>
                    <div className="text-[11px] font-mono text-slate-500">{item.part_code}</div>
                  </td>
                  <td className="td font-mono text-xs text-slate-600">{item.rack_location}</td>
                  <td className="td text-right tabular-nums">{formatCurrency(item.unit_price)}</td>
                  <td className="td text-right font-mono font-semibold tabular-nums">{item.quantity_ordered}</td>
                  <td className="td text-right font-mono font-semibold text-emerald-700 tabular-nums">
                    {item.quantity_received}
                  </td>
                  <td className="td text-right font-mono font-semibold text-amber-700 tabular-nums">
                    {item.quantity_remaining}
                  </td>
                  <td className="td text-right font-mono tabular-nums text-slate-700">{item.current_stock}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Linked IN Ledger Entries */}
      <div className="card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Receiving Ledger History (IN Entries)</h2>
          <p className="text-xs text-slate-500">Each partial or full delivery creates immutable stock_ledger rows.</p>
        </div>
        {ledger.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No items received yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Ledger #</th>
                  <th className="th">Part</th>
                  <th className="th text-right">Qty Added</th>
                  <th className="th text-right">Balance After</th>
                  <th className="th">Notes</th>
                  <th className="th">By</th>
                  <th className="th">Date</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((e) => (
                  <tr key={e.id}>
                    <td className="td font-mono text-xs text-slate-400">#{e.id}</td>
                    <td className="td font-mono text-xs font-semibold text-slate-900">{e.part_code}</td>
                    <td className="td text-right font-mono font-bold text-emerald-700 tabular-nums">+{e.quantity_change}</td>
                    <td className="td text-right font-mono tabular-nums">{e.balance_after}</td>
                    <td className="td text-xs text-slate-600">{e.reason || '—'}</td>
                    <td className="td text-xs text-slate-600">{e.performed_by_name || '—'}</td>
                    <td className="td text-xs text-slate-500 whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Partial / Full Receive Modal */}
      <Modal
        open={receiveOpen}
        onClose={() => setReceiveOpen(false)}
        title={`Receive Items — ${po.po_number}`}
        subtitle="Enter exact quantities delivered now. Partial deliveries set status to 'partly received' and only add delivered stock."
      >
        <form onSubmit={handleReceive} className="space-y-4">
          {items
            .filter((i) => i.quantity_remaining > 0)
            .map((item) => (
              <div key={item.part_id} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">{item.part_name}</div>
                  <div className="text-xs font-mono text-slate-500">
                    {item.part_code} · Remaining: {item.quantity_remaining} / {item.quantity_ordered}
                  </div>
                </div>
                <input
                  type="number"
                  min="0"
                  max={item.quantity_remaining}
                  className="input w-24 text-right font-mono"
                  value={receiveQtys[item.part_id] ?? '0'}
                  onChange={(e) => setReceiveQtys({ ...receiveQtys, [item.part_id]: e.target.value })}
                />
              </div>
            ))}
          <div>
            <label className="label">Delivery / Challan Notes</label>
            <input
              className="input"
              placeholder="e.g. Box 1 of 2 arrived, invoice #INV-204"
              value={receiveNotes}
              onChange={(e) => setReceiveNotes(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReceiveOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={acting} className="btn-primary">
              {acting ? 'Recording...' : 'Confirm Receipt'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
