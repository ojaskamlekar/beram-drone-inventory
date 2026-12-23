export type PurchaseOrderStatus =
  | 'draft'
  | 'ordered'
  | 'partly_received'
  | 'received'
  | 'cancelled';

export type PartRequestStatus = 'pending' | 'approved' | 'issued' | 'rejected';

export const PO_ALLOWED_TRANSITIONS: Record<PurchaseOrderStatus, PurchaseOrderStatus[]> = {
  draft: ['ordered', 'cancelled'],
  ordered: ['partly_received', 'received', 'cancelled'],
  partly_received: ['partly_received', 'received'],
  received: [],
  cancelled: [],
};

export const REQUEST_ALLOWED_TRANSITIONS: Record<PartRequestStatus, PartRequestStatus[]> = {
  pending: ['approved', 'rejected'],
  approved: ['issued', 'rejected'],
  issued: [],
  rejected: [],
};

export function canTransitionPO(from: PurchaseOrderStatus, to: PurchaseOrderStatus): boolean {
  return PO_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canTransitionRequest(from: PartRequestStatus, to: PartRequestStatus): boolean {
  return REQUEST_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}
