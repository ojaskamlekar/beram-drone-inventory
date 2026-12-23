import React from 'react';

const STYLES: Record<string, string> = {
  // PO statuses
  draft: 'bg-surface-container-low text-on-surface-variant',
  ordered: 'bg-secondary-container text-on-secondary-container',
  partly_received: 'bg-warning-container text-on-warning-container',
  received: 'bg-success-container text-on-success-container',
  cancelled: 'bg-error-container text-on-error-container',
  // Request statuses
  pending: 'bg-warning-container text-on-warning-container',
  approved: 'bg-success-container text-on-success-container',
  issued: 'bg-secondary-container text-on-secondary-container',
  rejected: 'bg-error-container text-on-error-container',
  // Ledger types
  IN: 'bg-success-container text-on-success-container font-mono',
  OUT: 'bg-error-container text-on-error-container font-mono',
  ADJUST: 'bg-warning-container text-on-warning-container font-mono',
  // Drone / Battery
  active: 'bg-success-container text-on-success-container',
  maintenance: 'bg-warning-container text-on-warning-container',
  building: 'bg-secondary-container text-on-secondary-container',
  retired: 'bg-surface-container text-on-surface-variant',
  in_stock: 'bg-success-container text-on-success-container',
};

export const StatusBadge: React.FC<{ status: string; className?: string }> = ({
  status,
  className = '',
}) => {
  const style = STYLES[status] || 'bg-surface-container-low text-on-surface-variant';
  const label =
    status === 'IN' || status === 'OUT' || status === 'ADJUST'
      ? status
      : status.replace(/_/g, ' ');

  return (
    <span
      role="status"
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-label text-label-sm uppercase whitespace-nowrap ${style} ${className}`}
    >
      {label}
    </span>
  );
};
