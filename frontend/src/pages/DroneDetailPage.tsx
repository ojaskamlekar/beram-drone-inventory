import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BatteryCharging, Cpu } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { useLiveEvents } from '../context/SocketContext';
import { Drone } from '../types';
import { formatCurrency, formatDateTime } from '../utils/format';

interface DroneDetailResponse {
  drone: Drone;
  summary: {
    total_units_issued: number;
    total_cost: number;
    by_part: Array<{
      part_code: string;
      part_name: string;
      category: string;
      total_quantity: number;
      total_cost: string;
    }>;
  };
  issued_history: Array<{
    ledger_id: number;
    part_id: string;
    part_code: string;
    part_name: string;
    category: string;
    quantity: number;
    unit_price_at_time: string;
    line_total: string;
    reason: string | null;
    request_number: string | null;
    battery_serial: string | null;
    issued_by_name: string | null;
    created_at: string;
  }>;
  assigned_batteries: Array<{
    id: string;
    serial_number: string;
    cycle_count: number;
    status: string;
    part_code: string;
    last_issued_at: string | null;
  }>;
}

export const DroneDetailPage: React.FC = () => {
  const { id } = useParams();
  const [data, setData] = useState<DroneDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<DroneDetailResponse>(`/drones/${id}`);
      setData(res.data);
      setError('');
    } catch (err) {
      setError(getApiError(err, 'Failed to load drone'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['inventory:updated', 'battery:updated', 'drone:updated'], load);

  if (loading) return <div className="py-10 text-center text-sm text-slate-500">Loading drone...</div>;
  if (error || !data) return <div className="card p-6 text-sm text-rose-600">{error || 'Drone not found'}</div>;

  const { drone, summary, issued_history, assigned_batteries } = data;

  return (
    <div className="space-y-6">
      <Link to="/drones" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Back to Drones
      </Link>

      <div className="card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="h-12 w-12 rounded-2xl bg-brand-700 text-white flex items-center justify-center shrink-0">
            <Cpu className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold text-brand-700">{drone.drone_id}</span>
              <StatusBadge status={drone.status} />
            </div>
            <h1 className="text-2xl font-bold text-slate-900">{drone.model}</h1>
            {drone.notes && <p className="text-sm text-slate-500 mt-0.5">{drone.notes}</p>}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-6 shrink-0">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Parts Issued</div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums">{summary.total_units_issued}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Cost</div>
            <div className="text-2xl font-bold text-brand-700 tabular-nums">{formatCurrency(summary.total_cost)}</div>
          </div>
        </div>
      </div>

      {assigned_batteries.length > 0 && (
        <div className="card p-5">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-3">
            <BatteryCharging className="h-4 w-4 text-brand-700" /> Assigned Battery Packs
          </h2>
          <div className="flex flex-wrap gap-2">
            {assigned_batteries.map((b) => (
              <div key={b.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="font-mono font-semibold text-slate-900">{b.serial_number}</div>
                <div className="text-slate-500 mt-0.5">{b.part_code} · {b.cycle_count} cycles</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Issued Parts History */}
      <div className="card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Parts Issued History (Stock Ledger OUT)</h2>
        </div>
        {issued_history.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No parts issued to this drone yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Part</th>
                  <th className="th text-right">Qty</th>
                  <th className="th text-right">Unit Price</th>
                  <th className="th text-right">Line Total</th>
                  <th className="th">Request / Reason</th>
                  <th className="th">Issued By</th>
                  <th className="th">Date</th>
                </tr>
              </thead>
              <tbody>
                {issued_history.map((h) => (
                  <tr key={h.ledger_id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link to={`/parts/${h.part_id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {h.part_name}
                      </Link>
                      <div className="text-[11px] font-mono text-slate-500">
                        {h.part_code}
                        {h.battery_serial && ` · ${h.battery_serial}`}
                      </div>
                    </td>
                    <td className="td text-right font-mono font-semibold tabular-nums">{h.quantity}</td>
                    <td className="td text-right tabular-nums">{formatCurrency(h.unit_price_at_time)}</td>
                    <td className="td text-right font-semibold tabular-nums">{formatCurrency(h.line_total)}</td>
                    <td className="td text-xs text-slate-600">
                      {h.request_number && (
                        <span className="font-mono font-semibold text-brand-700 mr-1.5">{h.request_number}</span>
                      )}
                      {h.reason || '—'}
                    </td>
                    <td className="td text-xs text-slate-600">{h.issued_by_name || '—'}</td>
                    <td className="td text-xs text-slate-500 whitespace-nowrap">{formatDateTime(h.created_at)}</td>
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
