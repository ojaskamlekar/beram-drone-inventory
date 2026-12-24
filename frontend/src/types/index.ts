export type UserRole = 'admin' | 'store_manager' | 'technician';

export type PartCategory =
  | 'Batteries'
  | 'Propellers'
  | 'Motors'
  | 'ESCs'
  | 'Frames'
  | 'Cameras';

export const PART_CATEGORIES: PartCategory[] = [
  'Batteries',
  'Propellers',
  'Motors',
  'ESCs',
  'Frames',
  'Cameras',
];

export type PurchaseOrderStatus =
  | 'draft'
  | 'ordered'
  | 'partly_received'
  | 'received'
  | 'cancelled';

export type PartRequestStatus = 'pending' | 'approved' | 'issued' | 'rejected';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  created_at?: string;
}

export interface Supplier {
  id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  lead_time_days: number;
  part_count?: number;
  open_po_count?: number;
}

export interface Part {
  id: string;
  name: string;
  part_code: string;
  category: PartCategory;
  unit_price: string;
  minimum_stock_level: number;
  reorder_quantity: number;
  rack_location: string;
  description: string | null;
  default_supplier_id: string | null;
  default_supplier_name?: string | null;
  is_low_stock: boolean;
  current_stock: number;
  stock_value: string;
  open_draft_po_id?: string | null;
  open_draft_po_number?: string | null;
}

export interface Drone {
  id: string;
  drone_id: string;
  model: string;
  status: 'active' | 'maintenance' | 'building' | 'retired';
  notes: string | null;
  total_parts_issued?: number;
  total_issued_cost?: string;
  unique_parts_count?: number;
}

export interface BatteryUnit {
  id: string;
  part_id: string;
  part_code?: string;
  part_name?: string;
  rack_location?: string;
  serial_number: string;
  cycle_count: number;
  status: 'in_stock' | 'issued' | 'retired';
  drone_id: string | null;
  drone_code?: string | null;
  drone_model?: string | null;
  notes?: string | null;
  is_blocked: boolean;
  last_issued_at?: string | null;
}

export interface LedgerEntry {
  id: number;
  part_id: string;
  part_code?: string;
  part_name?: string;
  category?: PartCategory;
  rack_location?: string;
  entry_type: 'IN' | 'OUT' | 'ADJUST';
  quantity_change: number;
  balance_after: number;
  unit_price_at_time: string;
  reason: string | null;
  reference_type: string;
  reference_id: string | null;
  drone_id: string | null;
  drone_code?: string | null;
  drone_model?: string | null;
  battery_serial?: string | null;
  performed_by_name?: string | null;
  performed_by_role?: string | null;
  created_at: string;
}

export interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_id: string;
  supplier_name?: string;
  supplier_email?: string;
  supplier_phone?: string;
  lead_time_days?: number;
  status: PurchaseOrderStatus;
  is_auto_generated: boolean;
  auto_for_part_id: string | null;
  notes: string | null;
  created_by_name?: string;
  item_count?: number;
  total_ordered?: number;
  total_received?: number;
  total_amount?: string | number;
  ordered_at?: string | null;
  cancelled_at?: string | null;
  received_at?: string | null;
  created_at: string;
}

export interface PurchaseOrderItem {
  id: string;
  purchase_order_id: string;
  part_id: string;
  part_code: string;
  part_name: string;
  category: PartCategory;
  rack_location: string;
  quantity_ordered: number;
  quantity_received: number;
  quantity_remaining: number;
  current_stock: number;
  unit_price: string;
}

export interface PartRequestItem {
  part_id: string;
  part_code: string;
  part_name: string;
  category: PartCategory;
  quantity_requested: number;
  current_stock: number;
  rack_location?: string;
}

export interface PartRequest {
  id: string;
  request_number: string;
  drone_id: string;
  drone_code: string;
  drone_model: string;
  requested_by: string;
  requested_by_name: string;
  approved_by_name?: string | null;
  issued_by_name?: string | null;
  rejected_by_name?: string | null;
  reason: 'repair' | 'new_build' | 'upgrade' | 'testing' | 'maintenance';
  notes: string | null;
  status: PartRequestStatus;
  rejection_reason: string | null;
  total_units: number;
  item_count: number;
  items: PartRequestItem[];
  created_at: string;
  approved_at?: string | null;
  issued_at?: string | null;
  rejected_at?: string | null;
}

export interface AuditLogEntry {
  id: number;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  entity_type:
    | 'auth'
    | 'part'
    | 'drone'
    | 'supplier'
    | 'purchase_order'
    | 'part_request'
    | 'stock_ledger'
    | 'battery'
    | 'report';
  entity_id: string | null;
  entity_label: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface DashboardData {
  kpis: {
    total_stock_value: number;
    total_units: number;
    total_parts: number;
    low_stock_count: number;
    open_pos: number;
    draft_pos: number;
    total_drones: number;
    flight_ready_drones: number;
    blocked_batteries: number;
    ledger_entries_count: number;
    pending_requests_count: number;
    approved_requests_count: number;
  };
  low_stock_parts: Array<{
    id: string;
    part_code: string;
    name: string;
    category: string;
    rack_location: string;
    minimum_stock_level: number;
    current_stock: number;
    unit_price: string;
    open_draft_po_id: string | null;
    open_draft_po_number: string | null;
  }>;
  pending_requests: Array<{
    id: string;
    request_number: string;
    status: PartRequestStatus;
    reason: string;
    created_at: string;
    drone_code: string;
    drone_model: string;
    requested_by_name: string;
    total_units: number;
    items: Array<{
      part_id: string;
      part_code: string;
      part_name: string;
      rack_location: string;
      quantity_requested: number;
      current_stock: number;
    }>;
  }>;
  top_used_this_month: Array<{
    id: string;
    part_code: string;
    name: string;
    category: string;
    used_this_month: number;
    used_value: string;
  }>;
  value_by_category: Array<{
    category: string;
    sku_count: number;
    total_units: number;
    stock_value: number;
  }>;
  recent_ledger: Array<{
    id: number;
    entry_type: 'IN' | 'OUT' | 'ADJUST';
    quantity_change: number;
    balance_after: number;
    reason: string | null;
    created_at: string;
    part_code: string;
    part_name: string;
    drone_code: string | null;
    performed_by_name: string | null;
  }>;
  blocked_battery_units: Array<{
    id: string;
    serial_number: string;
    cycle_count: number;
    status: string;
    part_code: string;
    rack_location: string;
    drone_code: string | null;
  }>;
}
