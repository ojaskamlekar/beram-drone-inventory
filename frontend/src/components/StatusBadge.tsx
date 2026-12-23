import React from 'react';

const STYLES: Record<string, string> = {
  // PO statuses
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  ordered: 'bg-sky-50 text-sky-700 border-sky-200',
  partly_received: 'bg-amber-50 text-amber-800 border-amber-200',
  received: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-700 border-rose-200',
  // Request statuses
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  approved: 'bg-sky-50 text-sky-700 border-sky-200',
  issued: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  // Ledger types
  IN: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OUT: 'bg-rose-50 text-rose-700 border-rose-200',
  ADJUST: 'bg-amber-50 text-amber-800 border-amber-200',
  // Drone / Battery
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  maintenance: 'bg-amber-50 text-amber-800 border-amber-200',
  building: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  retired: 'bg-slate-100 text-slate-600 border-slate-200',
  in_stock: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export const StatusBadge: React.FC<{ status: string; className?: string }> = ({
  status,
  className = '',
}) => {
  const style = STYLES[status] || 'bg-slate-100 text-slate-700 border-slate-200';
  const label = status === 'IN' || status === 'OUT' || status === 'ADJUST'
    ? status
    : status.replace(/_/g, ' ');

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize whitespace-nowrap ${style} ${className}`}
    >
      {label}
    </span>
  );
};
