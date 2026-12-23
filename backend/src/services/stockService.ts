import { PoolClient } from 'pg';

export interface LockedPart {
  id: string;
  name: string;
  part_code: string;
  category: string;
  unit_price: string;
  minimum_stock_level: number;
  reorder_quantity: number;
  default_supplier_id: string | null;
  is_low_stock: boolean;
}

export interface LowStockAlertEvent {
  partId: string;
  partCode: string;
  partName: string;
  currentStock: number;
  minStock: number;
  autoDraftPoId: string | null;
  autoDraftPoNumber: string | null;
  createdNewDraft: boolean;
}

/**
 * Locks part rows in deterministic ascending UUID order to eliminate deadlocks
 * when concurrent transactions operate on overlapping sets of parts.
 */
export async function lockPartsOrdered(
  client: PoolClient,
  partIds: string[]
): Promise<Map<string, LockedPart>> {
  const uniqueSorted = [...new Set(partIds)].sort();
  if (uniqueSorted.length === 0) {
    return new Map();
  }

  const res = await client.query<LockedPart>(
    `SELECT id, name, part_code, category, unit_price, minimum_stock_level,
            reorder_quantity, default_supplier_id, is_low_stock
     FROM parts
     WHERE id = ANY($1::uuid[])
     ORDER BY id ASC
     FOR UPDATE`,
    [uniqueSorted]
  );

  const map = new Map<string, LockedPart>();
  for (const row of res.rows) {
    map.set(row.id, row);
  }
  return map;
}

/**
 * Computes current stock strictly from the immutable stock_ledger table.
 * Call only while holding a FOR UPDATE lock on the part row during write transactions.
 */
export async function getPartStock(client: PoolClient, partId: string): Promise<number> {
  const res = await client.query<{ current_stock: number }>(
    `SELECT COALESCE(SUM(quantity_change), 0)::INTEGER AS current_stock
     FROM stock_ledger
     WHERE part_id = $1`,
    [partId]
  );
  return res.rows[0]?.current_stock ?? 0;
}

/**
 * Generates sequential human-readable PO or Request numbers safely in Postgres.
 */
export async function nextPoNumber(client: PoolClient): Promise<string> {
  const res = await client.query<{ n: string }>(`SELECT nextval('seq_po_number')::TEXT AS n`);
  return `PO-${res.rows[0].n}`;
}

export async function nextRequestNumber(client: PoolClient): Promise<string> {
  const res = await client.query<{ n: string }>(`SELECT nextval('seq_request_number')::TEXT AS n`);
  return `REQ-${res.rows[0].n}`;
}

/**
 * Checks whether a part is below its minimum stock level after a stock change
 * (or minimum level edit). If below minimum:
 *   - marks parts.is_low_stock = TRUE
 *   - ensures at most ONE open draft PO exists for this part (auto-creates if none exists)
 * If at or above minimum:
 *   - marks parts.is_low_stock = FALSE
 *
 * Must be executed inside the SAME transaction while holding the part row lock.
 */
export async function syncLowStockAndAutoDraft(
  client: PoolClient,
  part: LockedPart,
  currentStock: number,
  performedBy: string
): Promise<LowStockAlertEvent | null> {
  const isLow = currentStock < part.minimum_stock_level;

  if (part.is_low_stock !== isLow) {
    await client.query(
      `UPDATE parts SET is_low_stock = $1, updated_at = NOW() WHERE id = $2`,
      [isLow, part.id]
    );
  }

  if (!isLow) {
    return null;
  }

  // Check if ANY open draft PO already includes this part (manual or auto-generated)
  const existingDraft = await client.query<{ id: string; po_number: string }>(
    `SELECT po.id, po.po_number
     FROM purchase_orders po
     LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
     WHERE po.status = 'draft'
       AND (po.auto_for_part_id = $1 OR poi.part_id = $1)
     ORDER BY po.created_at ASC
     LIMIT 1`,
    [part.id]
  );

  if (existingDraft.rows.length > 0) {
    return {
      partId: part.id,
      partCode: part.part_code,
      partName: part.name,
      currentStock,
      minStock: part.minimum_stock_level,
      autoDraftPoId: existingDraft.rows[0].id,
      autoDraftPoNumber: existingDraft.rows[0].po_number,
      createdNewDraft: false,
    };
  }

  // Pick default supplier or fallback to earliest supplier
  let supplierId = part.default_supplier_id;
  if (!supplierId) {
    const supRes = await client.query<{ id: string }>(
      `SELECT id FROM suppliers ORDER BY created_at ASC LIMIT 1`
    );
    supplierId = supRes.rows[0]?.id ?? null;
  }

  if (!supplierId) {
    return {
      partId: part.id,
      partCode: part.part_code,
      partName: part.name,
      currentStock,
      minStock: part.minimum_stock_level,
      autoDraftPoId: null,
      autoDraftPoNumber: null,
      createdNewDraft: false,
    };
  }

  const poNumber = await nextPoNumber(client);
  const targetQty = Math.max(part.minimum_stock_level * 2 - currentStock, part.reorder_quantity, 1);

  const insertPo = await client.query<{ id: string; po_number: string }>(
    `INSERT INTO purchase_orders (po_number, supplier_id, status, is_auto_generated, auto_for_part_id, notes, created_by)
     VALUES ($1, $2, 'draft', TRUE, $3, $4, $5)
     ON CONFLICT (auto_for_part_id) WHERE status = 'draft' AND auto_for_part_id IS NOT NULL
     DO NOTHING
     RETURNING id, po_number`,
    [
      poNumber,
      supplierId,
      part.id,
      `Auto-generated low stock draft for ${part.part_code} (${currentStock}/${part.minimum_stock_level} in stock).`,
      performedBy,
    ]
  );

  if (insertPo.rows.length === 0) {
    const raced = await client.query<{ id: string; po_number: string }>(
      `SELECT id, po_number FROM purchase_orders WHERE auto_for_part_id = $1 AND status = 'draft' LIMIT 1`,
      [part.id]
    );
    return {
      partId: part.id,
      partCode: part.part_code,
      partName: part.name,
      currentStock,
      minStock: part.minimum_stock_level,
      autoDraftPoId: raced.rows[0]?.id ?? null,
      autoDraftPoNumber: raced.rows[0]?.po_number ?? null,
      createdNewDraft: false,
    };
  }

  const po = insertPo.rows[0];
  await client.query(
    `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
     VALUES ($1, $2, $3, 0, $4)`,
    [po.id, part.id, targetQty, part.unit_price]
  );

  return {
    partId: part.id,
    partCode: part.part_code,
    partName: part.name,
    currentStock,
    minStock: part.minimum_stock_level,
    autoDraftPoId: po.id,
    autoDraftPoNumber: po.po_number,
    createdNewDraft: true,
  };
}
