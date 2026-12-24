import request from 'supertest';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { pool } from '../src/config/db';
import { runMigrations } from '../src/db/migrate';

const app = createApp();

let adminToken = '';
let managerToken = '';
let techToken = '';
let supplierId = '';
let droneId = '';

async function resetDb() {
  await runMigrations();
  await pool.query('ALTER TABLE stock_ledger DISABLE TRIGGER trg_stock_ledger_immutable');
  await pool.query('ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable');
  await pool.query(`
    TRUNCATE audit_logs, stock_ledger, part_request_items, part_requests,
             purchase_order_items, purchase_orders, battery_units,
             parts, drones, suppliers, users RESTART IDENTITY CASCADE
  `);
  await pool.query('ALTER TABLE stock_ledger ENABLE TRIGGER trg_stock_ledger_immutable');
  await pool.query('ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable');
  await pool.query('ALTER SEQUENCE seq_po_number RESTART WITH 1001');
  await pool.query('ALTER SEQUENCE seq_request_number RESTART WITH 1001');

  const [adminHash, managerHash, techHash] = await Promise.all([
    bcrypt.hash('Admin@123', 10),
    bcrypt.hash('Manager@123', 10),
    bcrypt.hash('Tech@123', 10),
  ]);

  await pool.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES
     ('Admin Test', 'admin@test.local', $1, 'admin'),
     ('Manager Test', 'manager@test.local', $2, 'store_manager'),
     ('Tech Test', 'tech@test.local', $3, 'technician')`,
    [adminHash, managerHash, techHash]
  );

  const [adminLogin, managerLogin, techLogin] = await Promise.all([
    request(app).post('/api/auth/login').send({ email: 'admin@test.local', password: 'Admin@123' }),
    request(app).post('/api/auth/login').send({ email: 'manager@test.local', password: 'Manager@123' }),
    request(app).post('/api/auth/login').send({ email: 'tech@test.local', password: 'Tech@123' }),
  ]);

  adminToken = adminLogin.body.token;
  managerToken = managerLogin.body.token;
  techToken = techLogin.body.token;

  const supRes = await request(app)
    .post('/api/suppliers')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test Aero Supply', lead_time_days: 3 });
  supplierId = supRes.body.supplier.id;

  const droneRes = await request(app)
    .post('/api/drones')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ drone_id: 'DRN-T1', model: 'Test Quad X4', status: 'active' });
  droneId = droneRes.body.drone.id;
}

async function createPart(opts: {
  name: string;
  code: string;
  category?: string;
  min?: number;
  price?: number;
  initialStock?: number;
}) {
  const res = await request(app)
    .post('/api/parts')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: opts.name,
      part_code: opts.code,
      category: opts.category ?? 'Batteries',
      unit_price: opts.price ?? 1000,
      minimum_stock_level: opts.min ?? 3,
      rack_location: 'R1-A1',
      default_supplier_id: supplierId,
    });
  expect(res.status).toBe(201);
  const part = res.body.part;

  if (opts.initialStock && opts.initialStock > 0) {
    const poRes = await request(app)
      .post('/api/purchase-orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        supplier_id: supplierId,
        items: [{ part_id: part.id, quantity_ordered: opts.initialStock, unit_price: opts.price ?? 1000 }],
      });
    await request(app)
      .post(`/api/purchase-orders/${poRes.body.purchase_order.id}/order`)
      .set('Authorization', `Bearer ${managerToken}`);
    await request(app)
      .post(`/api/purchase-orders/${poRes.body.purchase_order.id}/receive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ items: [{ part_id: part.id, quantity_received: opts.initialStock }] });
  }

  return part;
}

describe('BeRam Drone Parts Inventory System — Integration Tests', () => {
  beforeAll(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('enforces JWT authentication and strict RBAC on protected endpoints', async () => {
    // Missing token -> 401
    const noAuth = await request(app).get('/api/parts');
    expect(noAuth.status).toBe(401);

    // Technician cannot create parts -> 403
    const techCreatePart = await request(app)
      .post('/api/parts')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        name: 'Forbidden Motor',
        part_code: 'MTR-NO',
        category: 'Motors',
        unit_price: 500,
        minimum_stock_level: 2,
        rack_location: 'R9-Z9',
      });
    expect(techCreatePart.status).toBe(403);

    // Admin cannot create part requests (technician-only) -> 403
    const part = await createPart({ name: 'RBAC Prop', code: 'PRP-RBAC', category: 'Propellers' });
    const adminCreateReq = await request(app)
      .post('/api/part-requests')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        drone_id: droneId,
        reason: 'repair',
        items: [{ part_id: part.id, quantity_requested: 1 }],
      });
    expect(adminCreateReq.status).toBe(403);

    // Direct stock editing field is rejected by strict Zod schema -> 400
    const badPart = await request(app)
      .post('/api/parts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sneaky Stock',
        part_code: 'SNK-01',
        category: 'Frames',
        unit_price: 100,
        minimum_stock_level: 1,
        rack_location: 'R1-A2',
        current_stock: 999,
      });
    expect(badPart.status).toBe(400);
  });

  it('enforces PO state machine, partial receiving (40/50), over-receive block, and cancel guards', async () => {
    const motor = await createPart({ name: 'Partial Motor', code: 'MTR-PART', category: 'Motors', min: 5, price: 2000 });

    // Create draft PO for 50 units
    const poRes = await request(app)
      .post('/api/purchase-orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        supplier_id: supplierId,
        items: [{ part_id: motor.id, quantity_ordered: 50, unit_price: 2000 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.purchase_order.id;
    expect(poRes.body.purchase_order.status).toBe('draft');

    // Cannot skip straight from draft -> receive
    const skipRec = await request(app)
      .post(`/api/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ items: [{ part_id: motor.id, quantity_received: 10 }] });
    expect(skipRec.status).toBe(409);

    // Move draft -> ordered
    const orderRes = await request(app)
      .post(`/api/purchase-orders/${poId}/order`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(orderRes.status).toBe(200);
    expect(orderRes.body.purchase_order.status).toBe('ordered');

    // Partial receive: 40 of 50
    const partRec = await request(app)
      .post(`/api/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ items: [{ part_id: motor.id, quantity_received: 40 }] });
    expect(partRec.status).toBe(200);
    expect(partRec.body.purchase_order.status).toBe('partly_received');

    // Verify ONLY 40 added to stock
    const after40 = await request(app).get(`/api/parts/${motor.id}`).set('Authorization', `Bearer ${managerToken}`);
    expect(after40.body.part.current_stock).toBe(40);

    // Cannot cancel once partly_received
    const badCancel = await request(app)
      .post(`/api/purchase-orders/${poId}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(badCancel.status).toBe(409);

    // Cannot over-receive (15 > 10 remaining)
    const overRec = await request(app)
      .post(`/api/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ items: [{ part_id: motor.id, quantity_received: 15 }] });
    expect(overRec.status).toBe(400);

    // Receive remaining 10 -> received
    const finalRec = await request(app)
      .post(`/api/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ items: [{ part_id: motor.id, quantity_received: 10 }] });
    expect(finalRec.status).toBe(200);
    expect(finalRec.body.purchase_order.status).toBe('received');

    const after50 = await request(app).get(`/api/parts/${motor.id}`).set('Authorization', `Bearer ${managerToken}`);
    expect(after50.body.part.current_stock).toBe(50);

    // Draft PO cancellation works BEFORE receive
    const draftPo = await request(app)
      .post('/api/purchase-orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        supplier_id: supplierId,
        items: [{ part_id: motor.id, quantity_ordered: 5, unit_price: 2000 }],
      });
    const cancelOk = await request(app)
      .post(`/api/purchase-orders/${draftPo.body.purchase_order.id}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(cancelOk.status).toBe(200);
    expect(cancelOk.body.purchase_order.status).toBe('cancelled');
  });

  it('prevents negative stock under concurrent requests for the last 5 batteries', async () => {
    const bat = await createPart({ name: 'Race 6S Battery', code: 'BAT-RACE', min: 3, initialStock: 5 });

    // Create two separate requests, each asking for all 5 remaining batteries
    const reqA = await request(app)
      .post('/api/part-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ drone_id: droneId, reason: 'repair', items: [{ part_id: bat.id, quantity_requested: 5 }] });
    const reqB = await request(app)
      .post('/api/part-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ drone_id: droneId, reason: 'new_build', items: [{ part_id: bat.id, quantity_requested: 5 }] });

    const idA = reqA.body.part_request.id;
    const idB = reqB.body.part_request.id;

    // Approve both — stock MUST still be 5!
    await request(app).post(`/api/part-requests/${idA}/approve`).set('Authorization', `Bearer ${managerToken}`);
    await request(app).post(`/api/part-requests/${idB}/approve`).set('Authorization', `Bearer ${managerToken}`);

    const beforeIssue = await request(app).get(`/api/parts/${bat.id}`).set('Authorization', `Bearer ${managerToken}`);
    expect(beforeIssue.body.part.current_stock).toBe(5);

    // Fire both ISSUE requests at the exact same time
    const [resA, resB] = await Promise.all([
      request(app).post(`/api/part-requests/${idA}/issue`).set('Authorization', `Bearer ${managerToken}`),
      request(app).post(`/api/part-requests/${idB}/issue`).set('Authorization', `Bearer ${managerToken}`),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const afterRace = await request(app).get(`/api/parts/${bat.id}`).set('Authorization', `Bearer ${managerToken}`);
    expect(afterRace.body.part.current_stock).toBe(0);
    expect(afterRace.body.part.is_low_stock).toBe(true);

    // Exactly ONE open auto-draft PO should have been created for BAT-RACE
    const draftsRes = await pool.query(
      `SELECT COUNT(*)::INTEGER AS cnt FROM purchase_orders WHERE auto_for_part_id = $1 AND status = 'draft'`,
      [bat.id]
    );
    expect(draftsRes.rows[0].cnt).toBe(1);
  });

  it('enforces part request state machine, required rejection reason, and prevents double-issue', async () => {
    const esc = await createPart({ name: 'ESC 55A', code: 'ESC-SM', category: 'ESCs', min: 2, initialStock: 10 });

    const reqRes = await request(app)
      .post('/api/part-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ drone_id: droneId, reason: 'upgrade', items: [{ part_id: esc.id, quantity_requested: 2 }] });
    const reqId = reqRes.body.part_request.id;

    // Cannot skip pending -> issued
    const skipIssue = await request(app)
      .post(`/api/part-requests/${reqId}/issue`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(skipIssue.status).toBe(409);

    // Reject without reason fails validation -> 400
    const badReject = await request(app)
      .post(`/api/part-requests/${reqId}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '' });
    expect(badReject.status).toBe(400);

    // Approve & fire double-issue simultaneously -> only 1 succeeds
    await request(app).post(`/api/part-requests/${reqId}/approve`).set('Authorization', `Bearer ${managerToken}`);
    const [i1, i2] = await Promise.all([
      request(app).post(`/api/part-requests/${reqId}/issue`).set('Authorization', `Bearer ${managerToken}`),
      request(app).post(`/api/part-requests/${reqId}/issue`).set('Authorization', `Bearer ${managerToken}`),
    ]);
    expect([i1.status, i2.status].sort()).toEqual([200, 409]);

    const partCheck = await request(app).get(`/api/parts/${esc.id}`).set('Authorization', `Bearer ${managerToken}`);
    expect(partCheck.body.part.current_stock).toBe(8);
  });

  it('enforces immutable stock_ledger trigger and ADJUST reason + non-negative rule', async () => {
    const cam = await createPart({ name: 'Cam Test', code: 'CAM-IMM', category: 'Cameras', min: 4, initialStock: 5 });

    // ADJUST without reason -> 400
    const noReason = await request(app)
      .post('/api/ledger/adjust')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ part_id: cam.id, quantity_change: -1, reason: '' });
    expect(noReason.status).toBe(400);

    // ADJUST that would make stock negative -> 409
    const negAdj = await request(app)
      .post('/api/ledger/adjust')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ part_id: cam.id, quantity_change: -6, reason: 'Lost too many' });
    expect(negAdj.status).toBe(409);

    // Valid ADJUST -2 drops stock 5 -> 3 (below min 4) -> creates exactly 1 draft PO
    const adj1 = await request(app)
      .post('/api/ledger/adjust')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ part_id: cam.id, quantity_change: -2, reason: 'Cracked lenses in transit' });
    expect(adj1.status).toBe(201);
    expect(adj1.body.low_stock_alert.createdNewDraft).toBe(true);

    // Second drop (3 -> 2) does NOT create a duplicate open draft PO
    const adj2 = await request(app)
      .post('/api/ledger/adjust')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ part_id: cam.id, quantity_change: -1, reason: 'Water damage on bench' });
    expect(adj2.status).toBe(201);
    expect(adj2.body.low_stock_alert.createdNewDraft).toBe(false);

    const draftCnt = await pool.query(
      `SELECT COUNT(*)::INTEGER AS cnt FROM purchase_orders WHERE auto_for_part_id = $1 AND status = 'draft'`,
      [cam.id]
    );
    expect(draftCnt.rows[0].cnt).toBe(1);

    // Direct SQL UPDATE/DELETE on stock_ledger must be blocked by DB trigger
    await expect(
      pool.query(`UPDATE stock_ledger SET quantity_change = 999 WHERE part_id = $1`, [cam.id])
    ).rejects.toThrow(/immutable/i);
    await expect(
      pool.query(`DELETE FROM stock_ledger WHERE part_id = $1`, [cam.id])
    ).rejects.toThrow(/immutable/i);
  });

  it('blocks issuing a battery pack with more than 300 charge cycles', async () => {
    const bat = await createPart({ name: 'Cycle Guard LiPo', code: 'BAT-CYC', min: 1, initialStock: 3 });

    const oldPack = await request(app)
      .post('/api/batteries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ part_id: bat.id, serial_number: 'CYC-OLD-301', cycle_count: 301 });
    expect(oldPack.status).toBe(201);

    const freshPack = await request(app)
      .post('/api/batteries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ part_id: bat.id, serial_number: 'CYC-NEW-050', cycle_count: 50 });
    expect(freshPack.status).toBe(201);

    const pr = await request(app)
      .post('/api/part-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ drone_id: droneId, reason: 'repair', items: [{ part_id: bat.id, quantity_requested: 1 }] });
    await request(app)
      .post(`/api/part-requests/${pr.body.part_request.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`);

    // Issuing 301-cycle pack MUST be blocked -> 409
    const blocked = await request(app)
      .post(`/api/part-requests/${pr.body.part_request.id}/issue`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ battery_assignments: { [bat.id]: [oldPack.body.battery.id] } });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('BATTERY_CYCLE_LIMIT_EXCEEDED');

    // Issuing 50-cycle pack succeeds -> 200
    const ok = await request(app)
      .post(`/api/part-requests/${pr.body.part_request.id}/issue`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ battery_assignments: { [bat.id]: [freshPack.body.battery.id] } });
    expect(ok.status).toBe(200);
  });

  it('imports parts from CSV and exports stock report CSV', async () => {
    const csv = [
      'name,part_code,category,unit_price,minimum_stock_level,rack_location,initial_stock',
      'CSV Prop 5in,PRP-CSV1,Propellers,250,10,R2-C9,15',
      'Bad Row,BAD-1,InvalidCategory,100,2,R1-Z1,0',
    ].join('\n');

    const imp = await request(app)
      .post('/api/parts/import-csv')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ csv });
    expect(imp.status).toBe(201);
    expect(imp.body.imported_count).toBe(1);
    expect(imp.body.error_count).toBe(1);

    const exp = await request(app)
      .get('/api/reports/stock.csv')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(exp.status).toBe(200);
    expect(exp.text).toContain('PRP-CSV1');
    expect(exp.text).toContain('15');
  });

  it('records immutable audit logs for logins, edits, approvals, cancellations, and blocks tampering', async () => {
    // Technician is forbidden from reading system-wide audit logs -> 403
    const techAudit = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${techToken}`);
    expect(techAudit.status).toBe(403);

    // Failed login is logged without ever storing the password
    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'manager@test.local', password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);

    // Supplier edit captures before/after diff
    const editSup = await request(app)
      .patch(`/api/suppliers/${supplierId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ lead_time_days: 9, contact_name: 'Riya Patel' });
    expect(editSup.status).toBe(200);

    // Admin fetches audit logs and verifies events + zero password leak
    const logsRes = await request(app)
      .get('/api/audit-logs?limit=100')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logsRes.status).toBe(200);
    const logs = logsRes.body.logs as Array<{ action: string; metadata: Record<string, unknown>; actor_email: string }>;
    const actions = new Set(logs.map((l) => l.action));
    expect(actions.has('auth.login')).toBe(true);
    expect(actions.has('auth.login_failed')).toBe(true);
    expect(actions.has('supplier.updated')).toBe(true);
    expect(actions.has('po.cancelled')).toBe(true);
    expect(actions.has('po.received')).toBe(true);
    expect(actions.has('request.approved')).toBe(true);
    expect(actions.has('request.issued')).toBe(true);
    expect(actions.has('po.auto_draft_created')).toBe(true);
    expect(actions.has('ledger.adjusted')).toBe(true);
    expect(actions.has('report.exported')).toBe(true);

    // Supplier diff metadata recorded
    const supUpdateLog = logs.find((l) => l.action === 'supplier.updated');
    expect(supUpdateLog?.metadata).toHaveProperty('changes');
    expect(JSON.stringify(logs)).not.toContain('WrongPassword!');

    // DB immutability trigger blocks UPDATE and DELETE on audit_logs
    await expect(
      pool.query(`UPDATE audit_logs SET summary = 'tampered' WHERE id = (SELECT id FROM audit_logs LIMIT 1)`)
    ).rejects.toThrow(/immutable/i);
    await expect(
      pool.query(`DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs LIMIT 1)`)
    ).rejects.toThrow(/immutable/i);
  });
});
