import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, BatteryCharging, MapPin } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { useLiveEvents } from '../context/SocketContext';
import { BatteryUnit, LedgerEntry, Part } from '../types';
import { formatCurrency, formatDateTime } from '../utils/format';

export const PartDetailPage: React.FC = () => {
  const { id } = useParams();
  const [part, setPart] = useState<Part | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [batteries, setBatteries] = useState<BatteryUnit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ part: Part; ledger: LedgerEntry[]; batteries: BatteryUnit[] }>(
        `/parts/${id}`
      );
      setPart(res.data.part);
      setLedger(res.data.ledger);
      setBatteries(res.data.batteries);
      setError('');
    } catch (err) {
      setError(getApiError(err, 'Failed to load part'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['inventory:updated', 'po:updated', 'battery:updated'], load);

  if (loading) return <div className="py-10 text-center text-sm text-slate-500">Loading part...</div>;
  if (error || !part) return <div className="card p-6 text-sm text-rose-600">{error || 'Part not found'}</div>;

  return (
    <div className="space-y-6">
      <Link to="/parts" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Back to Parts
      </Link>

      <div className="card p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-slate-700">
              {part.part_code}
            </span>
            <span className="text-xs text-slate-500">{part.category}</span>
            <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-600">
              <MapPin className="h-3.5 w-3.5" /> {part.rack_location}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900">{part.name}</h1>
          {part.description && <p className="text-sm text-slate-500">{part.description}</p>}
        </div>

        <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Current Stock</div>
            <div className={`text-2xl font-bold tabular-nums ${part.is_low_stock ? 'text-rose-600' : 'text-brand-700'}`}>
              {part.current_stock}
            </div>
            <div className="text-[11px] text-slate-400">Min: {part.minimum_stock_level}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Unit Price</div>
            <div className="text-xl font-bold tabular-nums text-slate-900">{formatCurrency(part.unit_price)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Value</div>
            <div className="text-xl font-bold tabular-nums text-slate-900">{formatCurrency(part.stock_value)}</div>
          </div>
        </div>
      </div>

      {part.is_low_stock && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900">
              <span className="font-semibold">Low Stock Alert:</span> {part.current_stock} in stock is
              below the minimum level of {part.minimum_stock_level}.
            </div>
          </div>
          {part.open_draft_po_id && (
            <Link to={`/purchase-orders/${part.open_draft_po_id}`} className="btn-primary text-xs shrink-0">
              Open Draft {part.open_draft_po_number}
            </Link>
          )}
        </div>
      )}

      {batteries.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
            <BatteryCharging className="h-4 w-4 text-brand-700" />
            <h2 className="text-sm font-semibold text-slate-900">Tracked Battery Serials</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Serial</th>
                  <th className="th">Status</th>
                  <th className="th text-right">Cycles</th>
                  <th className="th">Assigned Drone</th>
                  <th className="th text-right">Safety</th>
                </tr>
              </thead>
              <tbody>
                {batteries.map((b) => (
                  <tr key={b.id}>
                    <td className="td font-mono text-xs font-semibold text-slate-900">{b.serial_number}</td>
                    <td className="td"><StatusBadge status={b.status} /></td>
                    <td className={`td text-right font-mono font-bold tabular-nums ${b.cycle_count > 300 ? 'text-rose-600' : b.cycle_count > 250 ? 'text-amber-700' : 'text-slate-800'}`}>
                      {b.cycle_count} / 300
                    </td>
                    <td className="td font-mono text-xs text-slate-600">{b.drone_code || '—'}</td>
                    <td className="td text-right">
                      {b.is_blocked ? (
                        <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                          Blocked (&gt;300)
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                          OK
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Immutable Ledger for This Part */}
      <div className="card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Part Stock Ledger (Immutable)</h2>
          <p className="text-xs text-slate-500">Every IN, OUT, and ADJUST movement for {part.part_code}.</p>
        </div>
        {ledger.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No ledger entries yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">ID</th>
                  <th className="th">Type</th>
                  <th className="th text-right">Change</th>
                  <th className="th text-right">Balance After</th>
                  <th className="th">Drone / Serial</th>
                  <th className="th">Reason</th>
                  <th className="th">By</th>
                  <th className="th">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="td font-mono text-xs text-slate-400">#{e.id}</td>
                    <td className="td"><StatusBadge status={e.entry_type} /></td>
                    <td className={`td text-right font-mono font-bold tabular-nums ${e.quantity_change > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {e.quantity_change > 0 ? `+${e.quantity_change}` : e.quantity_change}
                    </td>
                    <td className="td text-right font-mono font-semibold tabular-nums">{e.balance_after}</td>
                    <td className="td text-xs font-mono text-slate-700">
                      {e.drone_code || '—'}
                      {e.battery_serial && <span className="ml-1.5 text-slate-400">({e.battery_serial})</span>}
                    </td>
                    <td className="td text-xs text-slate-600 max-w-xs">{e.reason || '—'}</td>
                    <td className="td text-xs text-slate-600">{e.performed_by_name || '—'}</td>
                    <td className="td text-xs text-slate-500 whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
