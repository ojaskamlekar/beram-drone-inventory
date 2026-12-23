-- BeRam Pvt Ltd - Drone Parts Inventory System
-- Initial Schema: Immutable Stock Ledger, Concurrency-Safe Inventory, RBAC, POs, Requests, Batteries

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Migration tracking table
CREATE TABLE IF NOT EXISTS schema_migrations (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Users (RBAC: admin, store_manager, technician)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'store_manager', 'technician')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Suppliers
CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  lead_time_days INTEGER NOT NULL DEFAULT 5 CHECK (lead_time_days >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Parts (NO mutable current_stock column! Stock is strictly derived from stock_ledger)
CREATE TABLE IF NOT EXISTS parts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  part_code TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('Batteries', 'Propellers', 'Motors', 'ESCs', 'Frames', 'Cameras')),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  minimum_stock_level INTEGER NOT NULL DEFAULT 0 CHECK (minimum_stock_level >= 0),
  reorder_quantity INTEGER NOT NULL DEFAULT 10 CHECK (reorder_quantity > 0),
  rack_location TEXT NOT NULL,
  description TEXT,
  default_supplier_id UUID REFERENCES suppliers(id) ON DELETE SET NULL,
  is_low_stock BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_parts_category ON parts(category);
CREATE INDEX IF NOT EXISTS idx_parts_low_stock ON parts(is_low_stock) WHERE is_low_stock = TRUE;

-- 4. Drones
CREATE TABLE IF NOT EXISTS drones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  drone_id TEXT NOT NULL UNIQUE,
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'building', 'retired')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Battery serial units (Bonus: charge cycle tracking, >300 cycles blocked from issue)
CREATE TABLE IF NOT EXISTS battery_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  part_id UUID NOT NULL REFERENCES parts(id) ON DELETE RESTRICT,
  serial_number TEXT NOT NULL UNIQUE,
  cycle_count INTEGER NOT NULL DEFAULT 0 CHECK (cycle_count >= 0),
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'issued', 'retired')),
  drone_id UUID REFERENCES drones(id) ON DELETE SET NULL,
  notes TEXT,
  last_issued_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_battery_units_part ON battery_units(part_id);
CREATE INDEX IF NOT EXISTS idx_battery_units_status ON battery_units(status);

-- 6. Purchase Orders
CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number TEXT NOT NULL UNIQUE,
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'ordered', 'partly_received', 'received', 'cancelled')),
  is_auto_generated BOOLEAN NOT NULL DEFAULT FALSE,
  auto_for_part_id UUID REFERENCES parts(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ordered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Guarantees strictly AT MOST ONE open auto-generated draft PO per part even under race conditions
CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_auto_draft_per_part
  ON purchase_orders (auto_for_part_id)
  WHERE status = 'draft' AND auto_for_part_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON purchase_orders(supplier_id);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  part_id UUID NOT NULL REFERENCES parts(id) ON DELETE RESTRICT,
  quantity_ordered INTEGER NOT NULL CHECK (quantity_ordered > 0),
  quantity_received INTEGER NOT NULL DEFAULT 0 CHECK (quantity_received >= 0 AND quantity_received <= quantity_ordered),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  UNIQUE (purchase_order_id, part_id)
);

CREATE INDEX IF NOT EXISTS idx_po_items_part ON purchase_order_items(part_id);
CREATE INDEX IF NOT EXISTS idx_po_items_po ON purchase_order_items(purchase_order_id);

-- 7. Part Requests
CREATE TABLE IF NOT EXISTS part_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number TEXT NOT NULL UNIQUE,
  drone_id UUID NOT NULL REFERENCES drones(id) ON DELETE RESTRICT,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (reason IN ('repair', 'new_build', 'upgrade', 'testing', 'maintenance')),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'issued', 'rejected')),
  rejection_reason TEXT,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  issued_at TIMESTAMPTZ,
  rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rejected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status <> 'rejected' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
);

CREATE INDEX IF NOT EXISTS idx_part_requests_status ON part_requests(status);
CREATE INDEX IF NOT EXISTS idx_part_requests_drone ON part_requests(drone_id);
CREATE INDEX IF NOT EXISTS idx_part_requests_requested_by ON part_requests(requested_by);

CREATE TABLE IF NOT EXISTS part_request_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  part_request_id UUID NOT NULL REFERENCES part_requests(id) ON DELETE CASCADE,
  part_id UUID NOT NULL REFERENCES parts(id) ON DELETE RESTRICT,
  quantity_requested INTEGER NOT NULL CHECK (quantity_requested > 0),
  UNIQUE (part_request_id, part_id)
);

CREATE INDEX IF NOT EXISTS idx_pr_items_pr ON part_request_items(part_request_id);
CREATE INDEX IF NOT EXISTS idx_pr_items_part ON part_request_items(part_id);

-- 8. Stock Ledger (APPEND-ONLY, IMMUTABLE SINGLE SOURCE OF TRUTH)
CREATE TABLE IF NOT EXISTS stock_ledger (
  id BIGSERIAL PRIMARY KEY,
  part_id UUID NOT NULL REFERENCES parts(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('IN', 'OUT', 'ADJUST')),
  quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  unit_price_at_time NUMERIC(12, 2) NOT NULL CHECK (unit_price_at_time >= 0),
  reason TEXT,
  reference_type TEXT NOT NULL CHECK (reference_type IN ('purchase_order', 'part_request', 'adjustment', 'csv_import', 'seed')),
  reference_id TEXT,
  drone_id UUID REFERENCES drones(id) ON DELETE RESTRICT,
  battery_unit_id UUID REFERENCES battery_units(id) ON DELETE SET NULL,
  performed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (entry_type = 'IN' AND quantity_change > 0) OR
    (entry_type = 'OUT' AND quantity_change < 0) OR
    (entry_type = 'ADJUST' AND reason IS NOT NULL AND length(trim(reason)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_part_created ON stock_ledger(part_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_drone ON stock_ledger(drone_id) WHERE drone_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_ledger_type_created ON stock_ledger(entry_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_reference ON stock_ledger(reference_type, reference_id);

-- Database-level immutability: NO UPDATE OR DELETE allowed on stock_ledger
CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'stock_ledger entries are immutable and cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_ledger_immutable ON stock_ledger;
CREATE TRIGGER trg_stock_ledger_immutable
BEFORE UPDATE OR DELETE ON stock_ledger
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

-- Sequences for human-readable PO and Request numbers
CREATE SEQUENCE IF NOT EXISTS seq_po_number START 1001;
CREATE SEQUENCE IF NOT EXISTS seq_request_number START 1001;

-- View for live stock balance computed strictly from stock_ledger
CREATE OR REPLACE VIEW part_stock_view AS
SELECT
  p.id AS part_id,
  COALESCE(SUM(sl.quantity_change), 0)::INTEGER AS current_stock
FROM parts p
LEFT JOIN stock_ledger sl ON sl.part_id = p.id
GROUP BY p.id;
