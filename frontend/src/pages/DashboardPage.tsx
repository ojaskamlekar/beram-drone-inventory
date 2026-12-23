import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Download,
  Package,
  PlusSquare,
  ReceiptText,
  Send,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { DashboardData } from '../types';
import { formatCurrency, reasonLabel } from '../utils/format';

function formatCompactINR(val: number): string {
  if (val >= 100000) return `₹${(val / 100000).toFixed(2)}L`;
  if (val >= 1000) return `₹${(val / 1000).toFixed(1)}k`;
  return formatCurrency(val);
}

function relativeTime(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queueTab, setQueueTab] = useState<'requests' | 'lowstock' | 'analytics'>('requests');
  const [railTab, setRailTab] = useState<'fleet' | 'ledger'>('fleet');
  const [mobileFocus, setMobileFocus] = useState<'queue' | 'batteries'>('queue');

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

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/reports/stock.csv', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `beram-stock-report-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Stock report CSV downloaded', 'success');
    } catch (err) {
      showToast(getApiError(err, 'CSV export failed'), 'error');
    }
  };

  if (loading) {
    return (
      <div className="py-12 text-center font-body text-body-md text-on-surface-variant">
        Loading workshop overview...
      </div>
    );
  }
  if (error || !data) {
    return <div className="card p-6 font-body text-body-md text-error">{error || 'No data'}</div>;
  }

  const { kpis } = data;
  const role = user?.role || 'technician';

  // Role-specific hero brief matching Stitch design tokens (backed by live data)
  const hero =
    role === 'store_manager'
      ? {
          eyebrow: 'STORE MANAGER · SHIFT BRIEF',
          headline: `${kpis.approved_requests_count} ${kpis.approved_requests_count === 1 ? 'request' : 'requests'} ready to issue, ${kpis.draft_pos} auto-draft POs waiting`,
          subcopy: `Stock ledger is synchronized (${kpis.ledger_entries_count} immutable entries). ${kpis.blocked_batteries} battery ${kpis.blocked_batteries === 1 ? 'pack exceeds' : 'packs exceed'} the 300-cycle safety limit and are locked from issuance.`,
          primaryLabel: 'Issue Next Request',
          primaryAction: () => navigate('/requests'),
          PrimaryIcon: Send,
          secondaryLabel: `Review Draft POs (${kpis.draft_pos})`,
          secondaryAction: () => navigate('/purchase-orders?status=draft'),
        }
      : role === 'admin'
        ? {
            eyebrow: 'ADMIN · WORKSHOP OVERSIGHT',
            headline: `${formatCurrency(kpis.total_stock_value)} total stock value across ${kpis.total_parts} active SKUs`,
            subcopy: `Immutable PostgreSQL ledger is healthy with ${kpis.ledger_entries_count} verified entries. ${kpis.low_stock_count} low-stock parts have auto-draft POs.`,
            primaryLabel: 'Export Stock CSV',
            primaryAction: handleExportCsv,
            PrimaryIcon: Download,
            secondaryLabel: 'Open Parts Catalog',
            secondaryAction: () => navigate('/parts'),
          }
        : {
            eyebrow: 'TECHNICIAN · BAY FLOOR',
            headline: `${data.pending_requests.length} active part ${data.pending_requests.length === 1 ? 'request' : 'requests'} in progress`,
            subcopy: `Check rack locations before pickup. ${kpis.blocked_batteries} battery ${kpis.blocked_batteries === 1 ? 'pack is' : 'packs are'} blocked (>300 cycles).`,
            primaryLabel: 'Request Parts',
            primaryAction: () => navigate('/requests'),
            PrimaryIcon: PlusSquare,
            secondaryLabel: `Check Drone Fleet (${kpis.total_drones})`,
            secondaryAction: () => navigate('/drones'),
          };

  const maxCatValue = Math.max(...data.value_by_category.map((c) => c.stock_value), 1);
  const maxUsedMonth = Math.max(...data.top_used_this_month.map((u) => u.used_this_month), 1);
  const monthLabel = new Date().toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }).toUpperCase();
  const topPriorityReq = data.pending_requests[0];
  const PrimaryIcon = hero.PrimaryIcon;

  return (
    <div className="flex flex-col gap-4 lg:gap-6 pb-20 lg:pb-0">
      {/* Urgent Triage Banner (Desktop + Mobile Hero Card) */}
      <section className="rounded-lg bg-surface-container-lowest border border-outline-variant p-4 lg:p-6 flex flex-wrap items-center justify-between gap-4 lg:gap-6">
        <div className="flex flex-col gap-1 max-w-2xl">
          <span className="font-mono text-mono-sm text-primary uppercase">{hero.eyebrow}</span>
          <h1 className="font-headline text-display-lg-mobile lg:text-display-lg text-on-surface text-balance">
            {hero.headline}
          </h1>
          <p className="font-body text-body-sm lg:text-body-md text-on-surface-variant text-pretty">
            {hero.subcopy}
          </p>
        </div>

        <div className="hidden sm:flex items-center gap-3 shrink-0">
          <button type="button" onClick={hero.secondaryAction} className="btn-secondary px-4 py-2.5">
            {hero.secondaryLabel}
          </button>
          <button type="button" onClick={hero.primaryAction} className="btn-primary px-4 py-2.5">
            <PrimaryIcon className="h-[18px] w-[18px]" />
            <span>{hero.primaryLabel}</span>
          </button>
        </div>
      </section>

      {/* Mobile Compact 2-Column KPI Summary */}
      <div className="grid grid-cols-2 gap-3 lg:hidden">
        <div className="rounded-md bg-surface-container-lowest border border-outline-variant p-4 flex flex-col justify-between gap-2">
          <span className="font-label text-label-sm text-on-surface-variant uppercase">Stock Value</span>
          <div>
            <div className="font-headline text-headline-md text-on-surface tabular-nums">
              {formatCompactINR(kpis.total_stock_value)}
            </div>
            <div className="font-body text-body-sm text-on-surface-variant tabular-nums">
              {kpis.total_parts} SKUs
            </div>
          </div>
        </div>

        <Link
          to="/parts?low_stock=true"
          className="rounded-md bg-surface-container-lowest border border-outline-variant p-4 flex flex-col justify-between gap-2"
        >
          <span className="font-label text-label-sm text-on-surface-variant uppercase">Low Stock</span>
          <div>
            <div className="font-headline text-headline-md text-warning tabular-nums">
              {kpis.low_stock_count} SKUs
            </div>
            <div className="font-body text-body-sm text-on-surface-variant tabular-nums">
              {kpis.draft_pos} Draft POs
            </div>
          </div>
        </Link>
      </div>

      {/* Mobile Focused Floor Section (Priority | Batteries) */}
      <section className="flex flex-col gap-3 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded bg-surface-container-low p-1 border border-outline-variant">
            <button
              type="button"
              onClick={() => setMobileFocus('queue')}
              className={`px-3 py-1 rounded-sm font-label text-label-sm border transition-colors duration-state-change ${
                mobileFocus === 'queue'
                  ? 'bg-surface-container-lowest text-on-surface border-outline-variant'
                  : 'text-on-surface-variant border-transparent'
              }`}
            >
              Priority ({data.pending_requests.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileFocus('batteries')}
              className={`px-3 py-1 rounded-sm font-label text-label-sm border transition-colors duration-state-change ${
                mobileFocus === 'batteries'
                  ? 'bg-surface-container-lowest text-on-surface border-outline-variant'
                  : 'text-on-surface-variant border-transparent'
              }`}
            >
              Batteries ({kpis.blocked_batteries})
            </button>
          </div>
          <Link to={mobileFocus === 'queue' ? '/requests' : '/batteries'} className="font-label text-label-sm text-primary">
            View all
          </Link>
        </div>

        {mobileFocus === 'queue' ? (
          topPriorityReq ? (
            <article className="rounded-md bg-surface-container-lowest border border-outline-variant p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-mono text-mono-md text-on-surface">
                    {topPriorityReq.request_number} · {topPriorityReq.drone_code}
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-variant">
                    {topPriorityReq.requested_by_name} · {reasonLabel(topPriorityReq.reason)}
                  </p>
                </div>
                <StatusBadge status={topPriorityReq.status} />
              </div>
              {topPriorityReq.items?.[0] && (
                <p className="font-body text-body-md text-on-surface">
                  {topPriorityReq.items[0].quantity_requested} × {topPriorityReq.items[0].part_name} ·{' '}
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    {topPriorityReq.items[0].rack_location} ({topPriorityReq.items[0].current_stock} avail)
                  </span>
                </p>
              )}
              <Link to="/requests" className="btn-primary w-full">
                {topPriorityReq.status === 'approved' && role === 'store_manager' ? 'Issue Request' : 'Open Requests'}
              </Link>
            </article>
          ) : (
            <div className="card p-4 text-center font-body text-body-sm text-on-surface-variant">
              No active requests right now.
            </div>
          )
        ) : (
          <div className="rounded-md bg-surface-container-lowest border border-outline-variant p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-title text-title-md text-on-surface">Battery Cycle Guard</h2>
              <span className="inline-flex items-center rounded-full bg-error-container px-2.5 py-0.5 font-label text-label-sm text-on-error-container">
                {kpis.blocked_batteries} BLOCKED
              </span>
            </div>
            <div className="flex flex-col divide-y divide-outline-variant/50">
              {data.blocked_battery_units.length === 0 ? (
                <p className="py-2 font-body text-body-sm text-on-surface-variant">All battery packs are within limit.</p>
              ) : (
                data.blocked_battery_units.map((b) => (
                  <div key={b.id} className="py-2 flex items-center justify-between">
                    <span className="font-mono text-mono-md text-on-surface">{b.serial_number}</span>
                    <span className="font-mono text-mono-sm text-error tabular-nums">{b.cycle_count} / 300 cyc</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* Desktop Asymmetric 12-Column Ops Split */}
      <div className="hidden lg:grid grid-cols-12 gap-6 items-start">
        {/* Left 8 Columns: 3-Card KPI Strip + Tabbed Queue & Analytics */}
        <div className="col-span-8 flex flex-col gap-6">
          <div className="grid grid-cols-3 gap-4 items-stretch">
            <article className="h-full rounded-md bg-surface-container-lowest border border-outline-variant p-5 flex flex-col justify-between gap-3">
              <header className="flex items-center justify-between gap-2">
                <h2 className="font-title text-title-md text-on-surface">Total Stock Value</h2>
                <Package className="h-5 w-5 text-primary" />
              </header>
              <div className="flex flex-col gap-1">
                <p className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {formatCurrency(kpis.total_stock_value)}
                </p>
                <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                  {kpis.total_units.toLocaleString('en-IN')} units across {kpis.total_parts} SKUs
                </p>
              </div>
            </article>

            <button
              type="button"
              onClick={() => setQueueTab('lowstock')}
              className="text-left h-full rounded-md bg-surface-container-lowest border border-outline-variant p-5 flex flex-col justify-between gap-3 hover:border-primary transition-colors duration-state-change"
            >
              <header className="flex items-center justify-between gap-2 w-full">
                <h2 className="font-title text-title-md text-on-surface">Low Stock Alerts</h2>
                <span className="inline-flex items-center rounded-full bg-warning-container px-2.5 py-0.5 font-label text-label-sm text-on-warning-container tabular-nums">
                  {kpis.low_stock_count} SKUs
                </span>
              </header>
              <div className="flex flex-col gap-1">
                <p className="font-headline text-headline-lg text-warning tabular-nums">
                  {kpis.draft_pos} Draft POs
                </p>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Auto-generated 1 per part
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setQueueTab('requests')}
              className="text-left h-full rounded-md bg-surface-container-lowest border border-outline-variant p-5 flex flex-col justify-between gap-3 hover:border-primary transition-colors duration-state-change"
            >
              <header className="flex items-center justify-between gap-2 w-full">
                <h2 className="font-title text-title-md text-on-surface">Active Requests</h2>
                <span className="inline-flex items-center justify-center rounded-full bg-primary px-2.5 py-0.5 font-label text-label-sm text-on-primary tabular-nums">
                  {kpis.pending_requests_count + kpis.approved_requests_count}
                </span>
              </header>
              <div className="flex flex-col gap-1">
                <p className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {kpis.approved_requests_count} Approved
                </p>
                <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                  {kpis.pending_requests_count} pending manager review
                </p>
              </div>
            </button>
          </div>

          {/* Unified Action & Analytics Workspace (Tabbed) */}
          <section className="rounded-md bg-surface-container-lowest border border-outline-variant overflow-hidden">
            <div className="px-5 py-4 border-b border-outline-variant flex items-center justify-between gap-4">
              <div className="flex items-center gap-2" role="tablist" aria-label="Workshop queues and analytics">
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === 'requests'}
                  onClick={() => setQueueTab('requests')}
                  className={`px-3 py-1.5 rounded font-label text-label-lg transition-colors duration-state-change ${
                    queueTab === 'requests'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-low'
                  }`}
                >
                  Part Requests ({data.pending_requests.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === 'lowstock'}
                  onClick={() => setQueueTab('lowstock')}
                  className={`px-3 py-1.5 rounded font-label text-label-lg transition-colors duration-state-change ${
                    queueTab === 'lowstock'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-low'
                  }`}
                >
                  Low Stock &amp; Draft POs ({data.low_stock_parts.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === 'analytics'}
                  onClick={() => setQueueTab('analytics')}
                  className={`px-3 py-1.5 rounded font-label text-label-lg transition-colors duration-state-change ${
                    queueTab === 'analytics'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-low'
                  }`}
                >
                  Valuation &amp; Burn
                </button>
              </div>
              <Link
                to={queueTab === 'lowstock' ? '/purchase-orders?status=draft' : queueTab === 'analytics' ? '/parts' : '/requests'}
                className="font-label text-label-lg text-primary hover:underline"
              >
                View all
              </Link>
            </div>

            {queueTab === 'requests' && (
              <div className="overflow-x-auto">
                {data.pending_requests.length === 0 ? (
                  <div className="p-8 text-center font-body text-body-sm text-on-surface-variant">
                    No active part requests.
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>
                        <th className="th">Request / Drone</th>
                        <th className="th">Parts &amp; Rack</th>
                        <th className="th">Status</th>
                        <th className="th text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant/50">
                      {data.pending_requests.map((r) => {
                        const first = r.items?.[0];
                        const short = first && first.current_stock < first.quantity_requested;
                        return (
                          <tr key={r.id} className="hover:bg-surface-container-low/60 transition-colors duration-state-change">
                            <td className="px-5 py-3.5">
                              <div className="font-mono text-mono-md text-on-surface">{r.request_number}</div>
                              <div className="font-body text-body-sm text-on-surface-variant">
                                {r.drone_code} · {r.requested_by_name}
                              </div>
                            </td>
                            <td className="px-5 py-3.5">
                              {first ? (
                                <>
                                  <div className="font-body text-body-md text-on-surface">
                                    {first.quantity_requested} × {first.part_name}
                                    {r.items.length > 1 && (
                                      <span className="text-on-surface-variant text-body-sm whitespace-nowrap ml-1">
                                        +{r.items.length - 1} more
                                      </span>
                                    )}
                                  </div>
                                  <div className={`font-mono text-mono-sm ${short ? 'text-error' : 'text-on-surface-variant'}`}>
                                    {first.rack_location} · {short ? `Only ${first.current_stock} in stock` : `${first.current_stock} in stock`}
                                  </div>
                                </>
                              ) : (
                                <span className="font-body text-body-sm text-on-surface-variant">{r.total_units} units</span>
                              )}
                            </td>
                            <td className="px-5 py-3.5">
                              <StatusBadge status={r.status} />
                            </td>
                            <td className="px-5 py-3.5 text-right whitespace-nowrap">
                              <Link
                                to="/requests"
                                className={
                                  r.status === 'approved' && role === 'store_manager'
                                    ? 'btn-primary px-3 py-1.5 whitespace-nowrap'
                                    : 'btn-secondary px-3 py-1.5 whitespace-nowrap'
                                }
                              >
                                {r.status === 'approved' && role === 'store_manager' ? 'Issue Request' : 'Review'}
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {queueTab === 'lowstock' && (
              <div className="overflow-x-auto">
                {data.low_stock_parts.length === 0 ? (
                  <div className="p-8 text-center font-body text-body-sm text-on-surface-variant">
                    All parts are above minimum stock level.
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>
                        <th className="th">Part / SKU</th>
                        <th className="th">Rack</th>
                        <th className="th text-right">Stock / Min</th>
                        <th className="th text-right">Auto-Draft PO</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant/50">
                      {data.low_stock_parts.map((p) => (
                        <tr key={p.id} className="hover:bg-surface-container-low/60 transition-colors duration-state-change">
                          <td className="px-5 py-3.5">
                            <Link to={`/parts/${p.id}`} className="font-body text-body-md text-on-surface hover:text-primary font-medium">
                              {p.name}
                            </Link>
                            <div className="font-mono text-mono-sm text-on-surface-variant">{p.part_code}</div>
                          </td>
                          <td className="px-5 py-3.5 font-mono text-mono-sm text-on-surface-variant">{p.rack_location}</td>
                          <td className="px-5 py-3.5 text-right font-mono text-mono-md text-error tabular-nums">
                            {p.current_stock} / {p.minimum_stock_level}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            {p.open_draft_po_id ? (
                              <Link
                                to={`/purchase-orders/${p.open_draft_po_id}`}
                                className="inline-flex items-center justify-center rounded border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-mono text-mono-sm text-primary hover:bg-surface-container-low"
                              >
                                {p.open_draft_po_number}
                              </Link>
                            ) : (
                              <span className="font-mono text-mono-sm text-outline">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {queueTab === 'analytics' && (
              <div className="p-5 grid grid-cols-2 gap-6">
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-title text-title-md text-on-surface">Stock Value by Category</h3>
                    <span className="font-mono text-mono-sm text-primary tabular-nums">
                      {formatCompactINR(kpis.total_stock_value)}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {data.value_by_category.map((cat, idx) => (
                      <div key={cat.category} className="flex flex-col gap-1">
                        <div className="flex justify-between font-body text-body-sm">
                          <span className="text-on-surface">{cat.category}</span>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                            {formatCurrency(cat.stock_value)}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-surface-container-low overflow-hidden">
                          <div
                            className={`h-2 rounded-full ${
                              idx === 0 ? 'bg-primary' : idx < 3 ? 'bg-primary-container' : 'bg-secondary'
                            }`}
                            style={{ width: `${Math.max(4, Math.round((cat.stock_value / maxCatValue) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-title text-title-md text-on-surface">Top Issued This Month</h3>
                    <span className="font-mono text-mono-sm text-on-surface-variant">{monthLabel}</span>
                  </div>
                  {data.top_used_this_month.length === 0 ? (
                    <p className="font-body text-body-sm text-on-surface-variant">No parts issued yet this month.</p>
                  ) : (
                    <div className="flex flex-col gap-3 pt-1">
                      {data.top_used_this_month.map((item, idx) => (
                        <div key={item.id} className="flex items-center justify-between gap-3">
                          <Link
                            to={`/parts/${item.id}`}
                            className="font-mono text-mono-sm text-on-surface hover:text-primary w-28 shrink-0 truncate"
                          >
                            {item.part_code}
                          </Link>
                          <div className="flex-1 h-2 rounded-full bg-surface-container-low overflow-hidden">
                            <div
                              className={`h-2 rounded-full ${idx < 2 ? 'bg-primary' : 'bg-primary-container'}`}
                              style={{ width: `${Math.max(6, Math.round((item.used_this_month / maxUsedMonth) * 100))}%` }}
                            />
                          </div>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums w-8 text-right">
                            {item.used_this_month}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Right 4 Columns: Tabbed Fleet & Batteries / Recent Ledger Rail */}
        <aside className="col-span-4">
          <section className="rounded-md bg-surface-container-lowest border border-outline-variant overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-outline-variant flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5" role="tablist" aria-label="Readiness and ledger">
                <button
                  type="button"
                  role="tab"
                  aria-selected={railTab === 'fleet'}
                  onClick={() => setRailTab('fleet')}
                  className={`px-3 py-1.5 rounded font-label text-label-sm transition-colors duration-state-change ${
                    railTab === 'fleet'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-low'
                  }`}
                >
                  Fleet &amp; Batteries
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={railTab === 'ledger'}
                  onClick={() => setRailTab('ledger')}
                  className={`px-3 py-1.5 rounded font-label text-label-sm transition-colors duration-state-change ${
                    railTab === 'ledger'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-low'
                  }`}
                >
                  Recent Ledger
                </button>
              </div>
              <Link
                to={railTab === 'fleet' ? '/batteries' : '/ledger'}
                className="font-label text-label-sm text-primary hover:underline"
              >
                {railTab === 'fleet' ? 'Inspect' : 'Full Ledger'}
              </Link>
            </div>

            {railTab === 'fleet' ? (
              <div className="p-5 flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded bg-surface-container-low p-3 flex flex-col gap-1">
                    <span className="font-label text-label-sm text-on-surface-variant">FLIGHT READY</span>
                    <span className="font-headline text-headline-md text-success tabular-nums">
                      {kpis.flight_ready_drones} / {kpis.total_drones}
                    </span>
                  </div>
                  <div className="rounded bg-error-container p-3 flex flex-col gap-1">
                    <span className="font-label text-label-sm text-on-error-container">&gt;300 CYC BLOCKED</span>
                    <span className="font-headline text-headline-md text-on-error-container tabular-nums">
                      {kpis.blocked_batteries} {kpis.blocked_batteries === 1 ? 'Pack' : 'Packs'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col divide-y divide-outline-variant/50">
                  {data.blocked_battery_units.length === 0 ? (
                    <div className="py-4 text-center font-body text-body-sm text-on-surface-variant">
                      No batteries over the 300-cycle limit.
                    </div>
                  ) : (
                    data.blocked_battery_units.map((b) => (
                      <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono text-mono-md text-on-surface">{b.serial_number}</div>
                          <div className="font-body text-body-sm text-on-surface-variant">
                            {b.drone_code ? `Assigned last: ${b.drone_code}` : `${b.rack_location} · Hold`}
                          </div>
                        </div>
                        <span className="inline-flex items-center rounded-full bg-error-container px-2.5 py-0.5 font-mono text-mono-sm text-on-error-container tabular-nums">
                          {b.cycle_count} cyc
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="p-5 flex flex-col divide-y divide-outline-variant/50">
                {data.recent_ledger.map((e) => (
                  <div key={e.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-mono-sm ${
                            e.entry_type === 'IN'
                              ? 'text-success'
                              : e.entry_type === 'OUT'
                                ? 'text-error'
                                : 'text-warning'
                          }`}
                        >
                          {e.entry_type === 'ADJUST' ? 'ADJ' : e.entry_type}
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface truncate">{e.part_code}</span>
                      </div>
                      <div className="font-body text-body-sm text-on-surface-variant truncate">
                        {e.drone_code || e.reason || 'Ledger entry'} · {relativeTime(e.created_at)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono text-mono-md tabular-nums ${
                          e.quantity_change > 0 ? 'text-success' : 'text-error'
                        }`}
                      >
                        {e.quantity_change > 0 ? `+${e.quantity_change}` : e.quantity_change}
                      </div>
                      <div className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        Bal: {e.balance_after}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Mobile Sticky Bottom Action Dock */}
      <nav
        aria-label="Quick floor actions"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface-container-lowest border-t border-outline-variant px-4 py-2.5 flex items-center gap-2"
      >
        <button type="button" onClick={hero.primaryAction} className="btn-primary flex-1 py-2.5">
          <PrimaryIcon className="h-[18px] w-[18px]" />
          <span>{hero.primaryLabel}</span>
        </button>
        <Link to="/ledger" className="btn-secondary px-3.5 py-2.5">
          <ReceiptText className="h-[18px] w-[18px]" />
          <span>Ledger</span>
        </Link>
      </nav>
    </div>
  );
};
