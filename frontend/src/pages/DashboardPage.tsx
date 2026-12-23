import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BatteryWarning,
  ClipboardList,
  Cpu,
  IndianRupee,
  Package,
  ShoppingCart,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { useLiveEvents } from '../context/SocketContext';
import { DashboardData } from '../types';
import { formatCurrency, formatDateTime, reasonLabel } from '../utils/format';

export const DashboardPage: React.FC = () => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get<DashboardData>('/dashboard');
      setData(res.data);
      setError('');
    } catch (err) {
      setError(getApiError(err, 'Failed to load dashboard'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents(['inventory:updated', 'po:updated', 'request:updated', 'battery:updated'], load);

  if (loading) {
    return <div className="text-sm text-slate-500 py-10 text-center">Loading dashboard...</div>;
  }
  if (error || !data) {
    return <div className="card p-6 text-sm text-rose-600">{error || 'No data'}</div>;
  }

  const { kpis } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Workshop Overview</h1>
          <p className="text-sm text-slate-500">
            Live inventory valuation, alerts, pending requests, and monthly consumption.
          </p>
        </div>
        <Link to="/ledger" className="btn-secondary text-xs self-start sm:self-auto">
          View Stock Ledger <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Total Stock Value
            </span>
            <div className="h-8 w-8 rounded-lg bg-brand-50 text-brand-700 flex items-center justify-center">
              <IndianRupee className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">
            {formatCurrency(kpis.total_stock_value)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {kpis.total_units.toLocaleString()} units across {kpis.total_parts} SKUs
          </div>
        </div>

        <Link to="/parts?low_stock=true" className="card p-5 hover:border-amber-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Low Stock Parts
            </span>
            <div className="h-8 w-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-amber-700 mt-3 tabular-nums">
            {kpis.low_stock_count}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {kpis.draft_pos} open draft PO(s) waiting
          </div>
        </Link>

        <Link to="/requests" className="card p-5 hover:border-sky-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Pending Requests
            </span>
            <div className="h-8 w-8 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
              <ClipboardList className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">
            {kpis.pending_requests_count}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {kpis.approved_requests_count} approved ready to issue
          </div>
        </Link>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Open POs & Alerts
            </span>
            <div className="h-8 w-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
              <ShoppingCart className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">
            {kpis.open_pos}
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500 mt-1">
            <span className="inline-flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5" /> {kpis.total_drones} drones
            </span>
            {kpis.blocked_batteries > 0 && (
              <Link to="/batteries" className="inline-flex items-center gap-1 text-rose-600 font-medium">
                <BatteryWarning className="h-3.5 w-3.5" /> {kpis.blocked_batteries} &gt;300 cyc
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Top 5 Parts Used This Month</h2>
              <p className="text-xs text-slate-500">Quantity issued (OUT ledger entries)</p>
            </div>
            <Package className="h-4 w-4 text-slate-400" />
          </div>
          {data.top_used_this_month.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-400">
              No parts issued yet this month.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.top_used_this_month} layout="vertical" margin={{ left: 10, right: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="part_code"
                    width={105}
                    tick={{ fontSize: 11, fill: '#334155', fontFamily: 'JetBrains Mono' }}
                  />
                  <Tooltip
                    formatter={(value: number) => [`${value} units`, 'Issued']}
                    contentStyle={{ borderRadius: 10, borderColor: '#e2e8f0', fontSize: 12 }}
                  />
                  <Bar dataKey="used_this_month" fill="#164b35" radius={[0, 6, 6, 0]} barSize={24} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900">Stock Value by Category</h2>
            <p className="text-xs text-slate-500">Derived live from ledger balance × unit price</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.value_by_category} margin={{ left: 10, right: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v) => `₹${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  formatter={(value: number) => [formatCurrency(value), 'Value']}
                  contentStyle={{ borderRadius: 10, borderColor: '#e2e8f0', fontSize: 12 }}
                />
                <Bar dataKey="stock_value" fill="#2d8662" radius={[6, 6, 0, 0]} barSize={34} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Low Stock & Pending Requests */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Low Stock Alerts</h2>
              <p className="text-xs text-slate-500">Auto-draft POs created automatically (1 per part)</p>
            </div>
            <Link to="/purchase-orders?status=draft" className="text-xs font-medium text-brand-700 hover:underline">
              Draft POs
            </Link>
          </div>
          {data.low_stock_parts.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400">All parts are above minimum stock.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th">Part</th>
                    <th className="th">Rack</th>
                    <th className="th text-right">Stock / Min</th>
                    <th className="th text-right">Draft PO</th>
                  </tr>
                </thead>
                <tbody>
                  {data.low_stock_parts.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="td">
                        <Link to={`/parts/${p.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                          {p.name}
                        </Link>
                        <div className="text-[11px] font-mono text-slate-500">{p.part_code}</div>
                      </td>
                      <td className="td font-mono text-xs text-slate-600">{p.rack_location}</td>
                      <td className="td text-right tabular-nums">
                        <span className="font-bold text-rose-600">{p.current_stock}</span>
                        <span className="text-slate-400"> / {p.minimum_stock_level}</span>
                      </td>
                      <td className="td text-right">
                        {p.open_draft_po_id ? (
                          <Link
                            to={`/purchase-orders/${p.open_draft_po_id}`}
                            className="inline-flex items-center rounded-md bg-brand-50 border border-brand-200 px-2 py-0.5 text-[11px] font-mono font-semibold text-brand-800 hover:bg-brand-100"
                          >
                            {p.open_draft_po_number}
                          </Link>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Active Part Requests</h2>
              <p className="text-xs text-slate-500">Pending approval and approved awaiting issue</p>
            </div>
            <Link to="/requests" className="text-xs font-medium text-brand-700 hover:underline">
              View all
            </Link>
          </div>
          {data.pending_requests.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400">No active requests.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.pending_requests.map((r) => (
                <Link
                  key={r.id}
                  to="/requests"
                  className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {r.request_number}
                      </span>
                      <StatusBadge status={r.status} />
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5 truncate">
                      {r.drone_code} · {reasonLabel(r.reason)} · {r.requested_by_name}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-semibold text-slate-800 tabular-nums">
                      {r.total_units} units
                    </div>
                    <div className="text-[11px] text-slate-400">{formatDateTime(r.created_at)}</div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Ledger Activity */}
      <div className="card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Ledger Activity</h2>
          <Link to="/ledger" className="text-xs font-medium text-brand-700 hover:underline">
            Full audit log
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Type</th>
                <th className="th">Part</th>
                <th className="th text-right">Delta</th>
                <th className="th text-right">Balance</th>
                <th className="th">Reason / Drone</th>
                <th className="th">When</th>
              </tr>
            </thead>
            <tbody>
              {data.recent_ledger.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50/70">
                  <td className="td"><StatusBadge status={e.entry_type} /></td>
                  <td className="td">
                    <span className="font-mono text-xs font-semibold text-slate-900">{e.part_code}</span>
                    <div className="text-xs text-slate-500 truncate max-w-[200px]">{e.part_name}</div>
                  </td>
                  <td className={`td text-right font-mono font-semibold tabular-nums ${e.quantity_change > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {e.quantity_change > 0 ? `+${e.quantity_change}` : e.quantity_change}
                  </td>
                  <td className="td text-right font-mono tabular-nums text-slate-700">{e.balance_after}</td>
                  <td className="td text-xs text-slate-600">
                    {e.drone_code && <span className="font-mono font-semibold mr-1.5 text-slate-800">[{e.drone_code}]</span>}
                    {e.reason || '—'}
                  </td>
                  <td className="td text-xs text-slate-500 whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
