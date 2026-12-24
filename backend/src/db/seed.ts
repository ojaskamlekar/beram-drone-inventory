import bcrypt from 'bcryptjs';
import { pool } from '../config/db';
import { runMigrations } from './migrate';

const RESET = process.argv.includes('--reset');

function daysAgo(days: number, hour = 10): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hour, Math.floor(Math.random() * 50) + 5, 0, 0);
  return d;
}

// Deterministic pseudo-random helper so seed data is reproducible & rich
let rngState = 42069;
function rand(): number {
  rngState = (rngState * 1664525 + 1013904223) % 4294967296;
  return rngState / 4294967296;
}
function randInt(min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

const SUPPLIERS = [
  { name: 'AeroCell Energy', contact: 'Rohan Mehta', email: 'orders@aerocell.in', phone: '+91-98201-11001', address: 'Peenya Industrial Area, Bengaluru', lead: 4 },
  { name: 'RotorCraft India', contact: 'Ananya Nair', email: 'sales@rotorcraft.in', phone: '+91-98202-22002', address: 'HITEC City, Hyderabad', lead: 5 },
  { name: 'SkyCore Electronics', contact: 'Vikram Rao', email: 'supply@skycore.in', phone: '+91-98203-33003', address: 'Bhosari MIDC, Pune', lead: 6 },
  { name: 'CarbonFrame Works', contact: 'Deepak Joshi', email: 'dispatch@carbonframe.in', phone: '+91-98204-44004', address: 'Guindy Estate, Chennai', lead: 7 },
  { name: 'OptiGimbal Systems', contact: 'Meera Iyer', email: 'procurement@optigimbal.in', phone: '+91-98205-55005', address: 'Electronic City, Bengaluru', lead: 8 },
];

type SeedPart = {
  code: string;
  name: string;
  category: 'Batteries' | 'Propellers' | 'Motors' | 'ESCs' | 'Frames' | 'Cameras';
  price: number;
  min: number;
  rack: string;
  supplierIdx: number;
  initIn: number;
  forceLow?: boolean;
};

// 54 realistic drone parts across all 6 categories (9 per category)
const PARTS: SeedPart[] = [
  // Batteries (9) - supplier 0
  { code: 'BAT-6S-1300', name: 'Tattu R-Line 6S 1300mAh 130C LiPo', category: 'Batteries', price: 3250, min: 8, rack: 'R1-A1', supplierIdx: 0, initIn: 24, forceLow: true },
  { code: 'BAT-6S-1550', name: 'CNHL Black 6S 1550mAh 100C LiPo', category: 'Batteries', price: 2890, min: 6, rack: 'R1-A2', supplierIdx: 0, initIn: 20 },
  { code: 'BAT-6S-4000', name: 'Molicel P42A 6S 4000mAh Li-Ion', category: 'Batteries', price: 4600, min: 6, rack: 'R1-A3', supplierIdx: 0, initIn: 18 },
  { code: 'BAT-4S-1500', name: 'GNB 4S 1500mAh 120C LiPo', category: 'Batteries', price: 1950, min: 8, rack: 'R1-B1', supplierIdx: 0, initIn: 22 },
  { code: 'BAT-4S-850', name: 'Tattu 4S 850mAh 75C Cinewhoop', category: 'Batteries', price: 1290, min: 10, rack: 'R1-B2', supplierIdx: 0, initIn: 26 },
  { code: 'BAT-6S-10000', name: 'Tattu Plus 6S 10000mAh Smart Pack', category: 'Batteries', price: 14500, min: 4, rack: 'R1-B3', supplierIdx: 0, initIn: 9, forceLow: true },
  { code: 'BAT-6S-6000', name: 'Gens Ace 6S 6000mAh 25C Survey', category: 'Batteries', price: 7200, min: 5, rack: 'R1-C1', supplierIdx: 0, initIn: 14 },
  { code: 'BAT-2S-550', name: 'BetaFPV 2S 550mAh HV Micro', category: 'Batteries', price: 680, min: 10, rack: 'R1-C2', supplierIdx: 0, initIn: 24 },
  { code: 'BAT-12S-16000', name: 'Herewin 12S 16000mAh Heavy Lift', category: 'Batteries', price: 32500, min: 3, rack: 'R1-C3', supplierIdx: 0, initIn: 8 },

  // Propellers (9) - supplier 1
  { code: 'PRP-5146-CF', name: 'HQProp 5x4.6x3 Carbon Poly (Pair)', category: 'Propellers', price: 240, min: 20, rack: 'R2-A1', supplierIdx: 1, initIn: 75 },
  { code: 'PRP-5143-V2', name: 'Gemfan Hurricane 51433 Tri-Blade', category: 'Propellers', price: 195, min: 24, rack: 'R2-A2', supplierIdx: 1, initIn: 80, forceLow: true },
  { code: 'PRP-7040-LR', name: 'HQProp 7x4x3 Long Range (Pair)', category: 'Propellers', price: 320, min: 16, rack: 'R2-A3', supplierIdx: 1, initIn: 48 },
  { code: 'PRP-3016-CW', name: 'Gemfan D76 3-Inch Ducted 5-Blade', category: 'Propellers', price: 260, min: 16, rack: 'R2-B1', supplierIdx: 1, initIn: 44 },
  { code: 'PRP-1555-FLD', name: 'T-Motor 15x5.5 Folding Carbon', category: 'Propellers', price: 2150, min: 8, rack: 'R2-B2', supplierIdx: 1, initIn: 22 },
  { code: 'PRP-1861-FLD', name: 'Tarot 18x6.1 Hex Folding Prop', category: 'Propellers', price: 2800, min: 6, rack: 'R2-B3', supplierIdx: 1, initIn: 16 },
  { code: 'PRP-1045-NY', name: 'APC 10x4.5 MR Multi-Rotor Pair', category: 'Propellers', price: 480, min: 12, rack: 'R2-C1', supplierIdx: 1, initIn: 36 },
  { code: 'PRP-2266-AG', name: 'Hobbywing 22x6.6 Ag-Sprayer Pair', category: 'Propellers', price: 3900, min: 6, rack: 'R2-C2', supplierIdx: 1, initIn: 15 },
  { code: 'PRP-4024-BI', name: 'Gemfan 4024 Bi-Blade Lightweight', category: 'Propellers', price: 165, min: 20, rack: 'R2-C3', supplierIdx: 1, initIn: 52 },

  // Motors (9) - supplier 1
  { code: 'MTR-2306-1950', name: 'T-Motor F60 Pro V 2306 1950KV', category: 'Motors', price: 2250, min: 10, rack: 'R3-A1', supplierIdx: 1, initIn: 30, forceLow: true },
  { code: 'MTR-2207-1850', name: 'iFlight XING2 2207 1850KV', category: 'Motors', price: 1850, min: 12, rack: 'R3-A2', supplierIdx: 1, initIn: 36 },
  { code: 'MTR-2806-1300', name: 'BrotherHobby 2806.5 1300KV LR', category: 'Motors', price: 2650, min: 8, rack: 'R3-A3', supplierIdx: 1, initIn: 24 },
  { code: 'MTR-1505-3750', name: 'EMAX ECO II 1505 3750KV Cine', category: 'Motors', price: 1180, min: 10, rack: 'R3-B1', supplierIdx: 1, initIn: 28 },
  { code: 'MTR-4014-400', name: 'T-Motor MN4014 400KV Antigravity', category: 'Motors', price: 6900, min: 6, rack: 'R3-B2', supplierIdx: 1, initIn: 18 },
  { code: 'MTR-5010-360', name: 'Tarot 5010 360KV Heavy Survey', category: 'Motors', price: 5400, min: 6, rack: 'R3-B3', supplierIdx: 1, initIn: 14 },
  { code: 'MTR-1404-4600', name: 'Flywoo Robo 1404 4600KV Micro', category: 'Motors', price: 1320, min: 8, rack: 'R3-C1', supplierIdx: 1, initIn: 22 },
  { code: 'MTR-6215-170', name: 'Hobbywing X6 Plus 6215 Power', category: 'Motors', price: 16200, min: 4, rack: 'R3-C2', supplierIdx: 1, initIn: 10 },
  { code: 'MTR-2004-3000', name: 'T-Motor F2004 3000KV Toothpick', category: 'Motors', price: 1650, min: 8, rack: 'R3-C3', supplierIdx: 1, initIn: 22 },

  // ESCs (9) - supplier 2
  { code: 'ESC-55A-4IN1', name: 'SpeedyBee BLS 55A 4-in-1 ESC', category: 'ESCs', price: 4200, min: 6, rack: 'R4-A1', supplierIdx: 2, initIn: 18, forceLow: true },
  { code: 'ESC-65A-F7', name: 'T-Motor F55A Pro II 4-in-1 65A', category: 'ESCs', price: 6100, min: 5, rack: 'R4-A2', supplierIdx: 2, initIn: 14 },
  { code: 'ESC-45A-AIO', name: 'Flywoo Goku 45A AIO F745', category: 'ESCs', price: 5400, min: 5, rack: 'R4-A3', supplierIdx: 2, initIn: 14 },
  { code: 'ESC-60A-SNGL', name: 'Hobbywing XRotor 60A Single ESC', category: 'ESCs', price: 2900, min: 8, rack: 'R4-B1', supplierIdx: 2, initIn: 24 },
  { code: 'ESC-80A-HV', name: 'T-Motor Flame 80A 12S HV ESC', category: 'ESCs', price: 7800, min: 4, rack: 'R4-B2', supplierIdx: 2, initIn: 12 },
  { code: 'ESC-35A-MINI', name: 'iFlight SucceX 35A Mini 4-in-1', category: 'ESCs', price: 3150, min: 6, rack: 'R4-B3', supplierIdx: 2, initIn: 16 },
  { code: 'ESC-40A-OPTO', name: 'KDE Direct 40A Opto Multi-Rotor', category: 'ESCs', price: 4950, min: 6, rack: 'R4-C1', supplierIdx: 2, initIn: 15 },
  { code: 'ESC-100A-AG', name: 'Hobbywing FOC 100A Sprayer ESC', category: 'ESCs', price: 11200, min: 3, rack: 'R4-C2', supplierIdx: 2, initIn: 9 },
  { code: 'ESC-20A-WHOOP', name: 'BetaFPV 20A Toothpick ESC', category: 'ESCs', price: 2100, min: 6, rack: 'R4-C3', supplierIdx: 2, initIn: 16 },

  // Frames (9) - supplier 3
  { code: 'FRM-5IN-APEX', name: 'ImpulseRC Apex 5" Carbon Frame', category: 'Frames', price: 6200, min: 4, rack: 'R5-A1', supplierIdx: 3, initIn: 12 },
  { code: 'FRM-7IN-LR', name: 'iFlight Chimera7 Pro V2 7" Frame', category: 'Frames', price: 7400, min: 3, rack: 'R5-A2', supplierIdx: 3, initIn: 10 },
  { code: 'FRM-3IN-CINE', name: 'Cinelifter 3.5" Ducted Whoop Kit', category: 'Frames', price: 4300, min: 5, rack: 'R5-A3', supplierIdx: 3, initIn: 14 },
  { code: 'FRM-650-HEX', name: 'Tarot T650 Carbon Folding Hex', category: 'Frames', price: 18500, min: 2, rack: 'R5-B1', supplierIdx: 3, initIn: 6 },
  { code: 'FRM-960-HVY', name: 'Tarot T960 Heavy Lift Hex Frame', category: 'Frames', price: 28900, min: 2, rack: 'R5-B2', supplierIdx: 3, initIn: 5 },
  { code: 'FRM-ARM-5MM', name: 'Replacement 5mm Carbon Arm Set', category: 'Frames', price: 1150, min: 10, rack: 'R5-B3', supplierIdx: 3, initIn: 28, forceLow: true },
  { code: 'FRM-ARM-HEX', name: 'T650 Carbon Tube Arm 25mm', category: 'Frames', price: 1850, min: 6, rack: 'R5-C1', supplierIdx: 3, initIn: 16 },
  { code: 'FRM-LAND-SKD', name: 'Retractable Carbon Landing Gear', category: 'Frames', price: 4800, min: 4, rack: 'R5-C2', supplierIdx: 3, initIn: 10 },
  { code: 'FRM-CAN-TPU', name: 'Shock-Mounted TPU Canopy Kit', category: 'Frames', price: 890, min: 8, rack: 'R5-C3', supplierIdx: 3, initIn: 22 },

  // Cameras (9) - supplier 4
  { code: 'CAM-O3-AIR', name: 'DJI O3 Air Unit 4K Digital FPV', category: 'Cameras', price: 21500, min: 4, rack: 'R6-A1', supplierIdx: 4, initIn: 10, forceLow: true },
  { code: 'CAM-RCR-PHX', name: 'RunCam Phoenix 2 SP Analog', category: 'Cameras', price: 2650, min: 6, rack: 'R6-A2', supplierIdx: 4, initIn: 16 },
  { code: 'CAM-CDX-RBL', name: 'Caddx Ratel 2 Low-Light Micro', category: 'Cameras', price: 2950, min: 6, rack: 'R6-A3', supplierIdx: 4, initIn: 18 },
  { code: 'CAM-GMB-3AX', name: 'SIYI ZR10 2K 30x Optical Gimbal', category: 'Cameras', price: 36500, min: 2, rack: 'R6-B1', supplierIdx: 4, initIn: 6 },
  { code: 'CAM-THM-640', name: 'FLIR Boson 640 Thermal Core Kit', category: 'Cameras', price: 128000, min: 2, rack: 'R6-B2', supplierIdx: 4, initIn: 4 },
  { code: 'CAM-MAP-24MP', name: 'Sony RX0 II Survey Mapping Cam', category: 'Cameras', price: 54000, min: 2, rack: 'R6-B3', supplierIdx: 4, initIn: 5 },
  { code: 'CAM-VTX-16W', name: 'TBS Unify Pro32 HV 1W VTX', category: 'Cameras', price: 4400, min: 6, rack: 'R6-C1', supplierIdx: 4, initIn: 15 },
  { code: 'CAM-ANT-58G', name: 'Lumenier AXII 2 5.8GHz LHCP', category: 'Cameras', price: 1750, min: 10, rack: 'R6-C2', supplierIdx: 4, initIn: 24 },
  { code: 'CAM-ND-SET', name: 'O3 Air Unit ND8/16/32 Filter Kit', category: 'Cameras', price: 3200, min: 6, rack: 'R6-C3', supplierIdx: 4, initIn: 15 },
];

const DRONES = [
  { code: 'DRN-001', model: 'BeRam SurveyQuad X4', status: 'active', notes: 'Primary photogrammetry quadcopter' },
  { code: 'DRN-002', model: 'BeRam CineWhoop 3.5', status: 'active', notes: 'Indoor inspection unit' },
  { code: 'DRN-003', model: 'BeRam Apex Freestyle 5"', status: 'maintenance', notes: 'Arm & ESC bench repair' },
  { code: 'DRN-004', model: 'BeRam CargoHex T650', status: 'active', notes: 'Payload delivery testbed' },
  { code: 'DRN-005', model: 'BeRam ThermalScout 7"', status: 'active', notes: 'Solar farm thermal inspection' },
  { code: 'DRN-006', model: 'BeRam HeavyLift T960', status: 'building', notes: 'New 12S build in progress' },
  { code: 'DRN-007', model: 'BeRam LongRange Chimera7', status: 'active', notes: 'Pipeline corridor patrol' },
  { code: 'DRN-008', model: 'BeRam AgSprayer Pro 20L', status: 'maintenance', notes: 'Motor bearing replacement' },
  { code: 'DRN-009', model: 'BeRam MicroScout 2.5"', status: 'active', notes: 'Warehouse indoor mapping' },
  { code: 'DRN-010', model: 'BeRam TrainerQuad 5"', status: 'active', notes: 'Pilot certification airframe' },
];

async function seed() {
  await runMigrations();

  const client = await pool.connect();
  try {
    if (RESET) {
      console.log('Resetting existing data...');
      await client.query('BEGIN');
      // Temporarily disable immutability triggers ONLY for explicit --reset seed wipe
      await client.query('ALTER TABLE stock_ledger DISABLE TRIGGER trg_stock_ledger_immutable');
      await client.query('ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable');
      await client.query(`
        TRUNCATE audit_logs, stock_ledger, part_request_items, part_requests,
                 purchase_order_items, purchase_orders, battery_units,
                 parts, drones, suppliers, users RESTART IDENTITY CASCADE
      `);
      await client.query('ALTER TABLE stock_ledger ENABLE TRIGGER trg_stock_ledger_immutable');
      await client.query('ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable');
      await client.query('ALTER SEQUENCE seq_po_number RESTART WITH 1001');
      await client.query('ALTER SEQUENCE seq_request_number RESTART WITH 1001');
      await client.query('COMMIT');
    } else {
      const existing = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::INTEGER AS cnt FROM users'
      );
      if ((existing.rows[0]?.cnt ?? 0) > 0) {
        console.log('Database already seeded. Pass --reset to wipe and re-seed.');
        return;
      }
    }

    await client.query('BEGIN');

    // 1. Demo Users (passwords strictly hashed with bcrypt)
    const [adminHash, managerHash, techHash] = await Promise.all([
      bcrypt.hash('Admin@123', 10),
      bcrypt.hash('Manager@123', 10),
      bcrypt.hash('Tech@123', 10),
    ]);

    const adminRes = await client.query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'admin') RETURNING id`,
      ['Arjun Admin', 'admin@beram.local', adminHash]
    );
    const managerRes = await client.query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'store_manager') RETURNING id`,
      ['Priya Store Manager', 'manager@beram.local', managerHash]
    );
    const techRes = await client.query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'technician') RETURNING id`,
      ['Karthik Technician', 'tech@beram.local', techHash]
    );

    const adminId = adminRes.rows[0].id;
    const managerId = managerRes.rows[0].id;
    const techId = techRes.rows[0].id;

    // 2. Suppliers (5)
    const supplierIds: string[] = [];
    for (const s of SUPPLIERS) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO suppliers (name, contact_name, email, phone, address, lead_time_days)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [s.name, s.contact, s.email, s.phone, s.address, s.lead]
      );
      supplierIds.push(r.rows[0].id);
    }

    // 3. Drones (10)
    const droneIds: string[] = [];
    for (const d of DRONES) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO drones (drone_id, model, status, notes)
         VALUES ($1,$2,$3,$4) RETURNING id`,
        [d.code, d.model, d.status, d.notes]
      );
      droneIds.push(r.rows[0].id);
    }

    // 4. Parts (54 across 6 categories)
    const partMap = new Map<
      string,
      { id: string; code: string; name: string; price: number; min: number; supplierId: string; balance: number }
    >();

    for (const p of PARTS) {
      const supId = supplierIds[p.supplierIdx];
      const r = await client.query<{ id: string }>(
        `INSERT INTO parts (name, part_code, category, unit_price, minimum_stock_level, reorder_quantity, rack_location, default_supplier_id, is_low_stock)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE) RETURNING id`,
        [p.name, p.code, p.category, p.price, p.min, Math.max(p.min * 2, 10), p.rack, supId]
      );
      partMap.set(p.code, {
        id: r.rows[0].id,
        code: p.code,
        name: p.name,
        price: p.price,
        min: p.min,
        supplierId: supId,
        balance: 0,
      });
    }

    // Helper to insert ledger rows with exact running balance
    let ledgerCount = 0;
    async function addLedger(opts: {
      partCode: string;
      type: 'IN' | 'OUT' | 'ADJUST';
      delta: number;
      reason: string;
      refType: 'purchase_order' | 'part_request' | 'adjustment' | 'seed';
      refId: string;
      droneId?: string | null;
      batteryUnitId?: string | null;
      userId: string;
      createdAt: Date;
    }) {
      const part = partMap.get(opts.partCode)!;
      const newBalance = part.balance + opts.delta;
      if (newBalance < 0) return false;
      part.balance = newBalance;

      await client.query(
        `INSERT INTO stock_ledger (part_id, entry_type, quantity_change, balance_after, unit_price_at_time, reason, reference_type, reference_id, drone_id, battery_unit_id, performed_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          part.id,
          opts.type,
          opts.delta,
          newBalance,
          part.price,
          opts.reason,
          opts.refType,
          opts.refId,
          opts.droneId ?? null,
          opts.batteryUnitId ?? null,
          opts.userId,
          opts.createdAt,
        ]
      );
      ledgerCount++;
      return true;
    }

    // 5. Initial IN ledger entries (~54 entries, ~55-60 days ago)
    for (const p of PARTS) {
      await addLedger({
        partCode: p.code,
        type: 'IN',
        delta: p.initIn,
        reason: 'Opening supplier batch received',
        refType: 'seed',
        refId: `INIT-${p.code}`,
        userId: managerId,
        createdAt: daysAgo(randInt(48, 59), 9),
      });
    }

    // 6. Battery serial units (24 packs, including 3 over 300 cycles!)
    const bat6s1300 = partMap.get('BAT-6S-1300')!;
    const bat6s1550 = partMap.get('BAT-6S-1550')!;
    const bat6s4000 = partMap.get('BAT-6S-4000')!;
    const bat4s1500 = partMap.get('BAT-4S-1500')!;

    const batteryDefs = [
      { partId: bat6s1300.id, serial: 'BRM-6S13-001', cycles: 42, status: 'in_stock', droneIdx: null },
      { partId: bat6s1300.id, serial: 'BRM-6S13-002', cycles: 88, status: 'in_stock', droneIdx: null },
      { partId: bat6s1300.id, serial: 'BRM-6S13-003', cycles: 165, status: 'in_stock', droneIdx: null },
      { partId: bat6s1300.id, serial: 'BRM-6S13-004', cycles: 274, status: 'in_stock', droneIdx: null },
      { partId: bat6s1300.id, serial: 'BRM-6S13-005', cycles: 318, status: 'in_stock', droneIdx: null },
      { partId: bat6s1300.id, serial: 'BRM-6S13-006', cycles: 120, status: 'issued', droneIdx: 2 },
      { partId: bat6s1550.id, serial: 'BRM-6S15-001', cycles: 35, status: 'in_stock', droneIdx: null },
      { partId: bat6s1550.id, serial: 'BRM-6S15-002', cycles: 109, status: 'in_stock', droneIdx: null },
      { partId: bat6s1550.id, serial: 'BRM-6S15-003', cycles: 289, status: 'in_stock', droneIdx: null },
      { partId: bat6s1550.id, serial: 'BRM-6S15-004', cycles: 342, status: 'in_stock', droneIdx: null },
      { partId: bat6s1550.id, serial: 'BRM-6S15-005', cycles: 64, status: 'issued', droneIdx: 0 },
      { partId: bat6s1550.id, serial: 'BRM-6S15-006', cycles: 152, status: 'issued', droneIdx: 9 },
      { partId: bat6s4000.id, serial: 'BRM-6S40-001', cycles: 21, status: 'in_stock', droneIdx: null },
      { partId: bat6s4000.id, serial: 'BRM-6S40-002', cycles: 77, status: 'in_stock', droneIdx: null },
      { partId: bat6s4000.id, serial: 'BRM-6S40-003', cycles: 140, status: 'in_stock', droneIdx: null },
      { partId: bat6s4000.id, serial: 'BRM-6S40-004', cycles: 256, status: 'in_stock', droneIdx: null },
      { partId: bat6s4000.id, serial: 'BRM-6S40-005', cycles: 55, status: 'issued', droneIdx: 4 },
      { partId: bat6s4000.id, serial: 'BRM-6S40-006', cycles: 93, status: 'issued', droneIdx: 6 },
      { partId: bat4s1500.id, serial: 'BRM-4S15-001', cycles: 48, status: 'in_stock', droneIdx: null },
      { partId: bat4s1500.id, serial: 'BRM-4S15-002', cycles: 132, status: 'in_stock', droneIdx: null },
      { partId: bat4s1500.id, serial: 'BRM-4S15-003', cycles: 211, status: 'in_stock', droneIdx: null },
      { partId: bat4s1500.id, serial: 'BRM-4S15-004', cycles: 309, status: 'in_stock', droneIdx: null },
      { partId: bat4s1500.id, serial: 'BRM-4S15-005', cycles: 78, status: 'issued', droneIdx: 1 },
      { partId: bat4s1500.id, serial: 'BRM-4S15-006', cycles: 355, status: 'retired', droneIdx: null },
    ];

    for (const b of batteryDefs) {
      await client.query(
        `INSERT INTO battery_units (part_id, serial_number, cycle_count, status, drone_id, last_issued_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          b.partId,
          b.serial,
          b.cycles,
          b.status,
          b.droneIdx !== null ? droneIds[b.droneIdx] : null,
          b.status === 'issued' ? daysAgo(randInt(3, 18), 14) : null,
        ]
      );
    }

    // 7. Two months of realistic OUT entries (150+ entries, heavier on popular consumables this month)
    const reasons = ['Routine repair', 'Build assembly', 'Field crash replacement', 'Scheduled overhaul', 'Test bench swap'];
    for (let i = 0; i < 150; i++) {
      const p = PARTS[i % PARTS.length];
      const isRecentMonth = i % 3 === 0 || i >= 95;
      const days = isRecentMonth ? randInt(0, 20) : randInt(22, 47);
      const qty = p.category === 'Propellers' ? randInt(2, 6) : p.category === 'Motors' ? randInt(1, 3) : randInt(1, 2);
      const droneId = droneIds[randInt(0, droneIds.length - 1)];

      await addLedger({
        partCode: p.code,
        type: 'OUT',
        delta: -qty,
        reason: reasons[randInt(0, reasons.length - 1)],
        refType: 'seed',
        refId: `ISS-${100 + i}`,
        droneId,
        userId: managerId,
        createdAt: daysAgo(days, randInt(9, 17)),
      });
    }

    // Boost current month usage on top 5 consumables so dashboard chart looks crisp
    const hotParts = ['PRP-5146-CF', 'PRP-5143-V2', 'MTR-2306-1950', 'BAT-6S-1300', 'FRM-ARM-5MM'];
    for (const code of hotParts) {
      for (let j = 0; j < 4; j++) {
        await addLedger({
          partCode: code,
          type: 'OUT',
          delta: code.startsWith('PRP') ? -4 : -2,
          reason: 'Workshop flight-line replenishment',
          refType: 'seed',
          refId: `HOT-${code}-${j}`,
          droneId: droneIds[(j + hotParts.indexOf(code)) % droneIds.length],
          userId: managerId,
          createdAt: daysAgo(randInt(0, 14), randInt(10, 18)),
        });
      }
    }

    // 8. Mid-month restock IN entries (18 entries)
    for (let i = 0; i < 18; i++) {
      const p = PARTS[(i * 3) % PARTS.length];
      if (p.forceLow) continue;
      await addLedger({
        partCode: p.code,
        type: 'IN',
        delta: randInt(4, 12),
        reason: 'Supplier mid-month restock',
        refType: 'seed',
        refId: `RSTK-${200 + i}`,
        userId: managerId,
        createdAt: daysAgo(randInt(8, 28), 11),
      });
    }

    // 9. ADJUST entries (damaged / lost / recount) — 14 entries
    const adjReasons = [
      'Damaged during bench voltage test',
      'Lost in field transport crate',
      'Cracked housing found in QC audit',
      'Water ingress during rain test',
      'Found extra unit during shelf recount',
    ];
    for (let i = 0; i < 14; i++) {
      const p = PARTS[(i * 4 + 1) % PARTS.length];
      const delta = i % 5 === 4 ? 1 : -1;
      await addLedger({
        partCode: p.code,
        type: 'ADJUST',
        delta,
        reason: adjReasons[i % adjReasons.length],
        refType: 'adjustment',
        refId: `ADJ-SEED-${i + 1}`,
        userId: managerId,
        createdAt: daysAgo(randInt(2, 40), 15),
      });
    }

    // 10. Force designated parts genuinely below minimum stock level
    const lowStockTargets = PARTS.filter((p) => p.forceLow);
    for (const p of lowStockTargets) {
      const state = partMap.get(p.code)!;
      const desired = Math.max(1, Math.floor(p.min / 2) - 1);
      if (state.balance > desired) {
        const drop = state.balance - desired;
        await addLedger({
          partCode: p.code,
          type: 'OUT',
          delta: -drop,
          reason: 'Major fleet maintenance draw',
          refType: 'seed',
          refId: `LOW-${p.code}`,
          droneId: droneIds[randInt(0, 4)],
          userId: managerId,
          createdAt: daysAgo(randInt(0, 4), 16),
        });
      }
    }

    // 11. Sync parts.is_low_stock flags & create ONE open auto-draft PO per low-stock part
    async function nextPoNum(): Promise<string> {
      const r = await client.query<{ n: string }>(`SELECT nextval('seq_po_number')::TEXT AS n`);
      return `PO-${r.rows[0].n}`;
    }
    async function nextReqNum(): Promise<string> {
      const r = await client.query<{ n: string }>(`SELECT nextval('seq_request_number')::TEXT AS n`);
      return `REQ-${r.rows[0].n}`;
    }

    for (const [, p] of partMap) {
      const isLow = p.balance < p.min;
      await client.query(`UPDATE parts SET is_low_stock = $1 WHERE id = $2`, [isLow, p.id]);
      if (isLow) {
        const poNum = await nextPoNum();
        const orderQty = Math.max(p.min * 2 - p.balance, p.min, 10);
        const poRes = await client.query<{ id: string }>(
          `INSERT INTO purchase_orders (po_number, supplier_id, status, is_auto_generated, auto_for_part_id, notes, created_by, created_at)
           VALUES ($1,$2,'draft',TRUE,$3,$4,$5,$6) RETURNING id`,
          [
            poNum,
            p.supplierId,
            p.id,
            `Auto-generated low stock draft for ${p.code} (${p.balance}/${p.min} in stock).`,
            managerId,
            daysAgo(1, 16),
          ]
        );
        await client.query(
          `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
           VALUES ($1,$2,$3,0,$4)`,
          [poRes.rows[0].id, p.id, orderQty, p.price]
        );
      }
    }

    // 12. Sample Purchase Orders in every other state (ordered, partly_received, received, cancelled)
    const sampleOrd = partMap.get('PRP-7040-LR')!;
    const poOrdRes = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, notes, created_by, ordered_at, created_at)
       VALUES ($1,$2,'ordered','Quarterly long-range propeller order — ready to receive in demo',$3,$4,$5) RETURNING id`,
      [await nextPoNum(), sampleOrd.supplierId, managerId, daysAgo(4, 10), daysAgo(5, 9)]
    );
    await client.query(
      `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
       VALUES ($1,$2,50,0,$3)`,
      [poOrdRes.rows[0].id, sampleOrd.id, sampleOrd.price]
    );

    const samplePart = partMap.get('MTR-2207-1850')!;
    const poPartNum = await nextPoNum();
    const poPartRes = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, notes, created_by, ordered_at, created_at)
       VALUES ($1,$2,'partly_received','First shipment of 40/50 arrived; 10 pending from supplier',$3,$4,$5) RETURNING id`,
      [poPartNum, samplePart.supplierId, managerId, daysAgo(7, 10), daysAgo(9, 10)]
    );
    await client.query(
      `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
       VALUES ($1,$2,50,40,$3)`,
      [poPartRes.rows[0].id, samplePart.id, samplePart.price]
    );
    await addLedger({
      partCode: samplePart.code,
      type: 'IN',
      delta: 40,
      reason: `Partial receipt on ${poPartNum} (40 of 50)`,
      refType: 'purchase_order',
      refId: poPartRes.rows[0].id,
      userId: managerId,
      createdAt: daysAgo(2, 12),
    });

    const sampleRec = partMap.get('CAM-RCR-PHX')!;
    const poRecNum = await nextPoNum();
    const poRecRes = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, notes, created_by, ordered_at, received_at, created_at)
       VALUES ($1,$2,'received','Full batch inspected and shelved',$3,$4,$5,$6) RETURNING id`,
      [poRecNum, sampleRec.supplierId, managerId, daysAgo(15, 9), daysAgo(11, 14), daysAgo(16, 11)]
    );
    await client.query(
      `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
       VALUES ($1,$2,10,10,$3)`,
      [poRecRes.rows[0].id, sampleRec.id, sampleRec.price]
    );
    await addLedger({
      partCode: sampleRec.code,
      type: 'IN',
      delta: 10,
      reason: `Received in full on ${poRecNum}`,
      refType: 'purchase_order',
      refId: poRecRes.rows[0].id,
      userId: managerId,
      createdAt: daysAgo(11, 14),
    });

    const sampleCan = partMap.get('FRM-7IN-LR')!;
    const poCanRes = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, notes, created_by, ordered_at, cancelled_at, created_at)
       VALUES ($1,$2,'cancelled','Cancelled before dispatch — switched frame revision',$3,$4,$5,$6) RETURNING id`,
      [await nextPoNum(), sampleCan.supplierId, managerId, daysAgo(12, 10), daysAgo(10, 15), daysAgo(13, 12)]
    );
    await client.query(
      `INSERT INTO purchase_order_items (purchase_order_id, part_id, quantity_ordered, quantity_received, unit_price)
       VALUES ($1,$2,6,0,$3)`,
      [poCanRes.rows[0].id, sampleCan.id, sampleCan.price]
    );

    // 13. Sample Part Requests across all states (pending, approved, issued, rejected)
    const pr1 = await client.query<{ id: string }>(
      `INSERT INTO part_requests (request_number, drone_id, requested_by, reason, notes, status, created_at)
       VALUES ($1,$2,$3,'repair','Hard landing damaged front-left motor and prop set','pending',$4) RETURNING id`,
      [await nextReqNum(), droneIds[2], techId, daysAgo(0, 9)]
    );
    await client.query(
      `INSERT INTO part_request_items (part_request_id, part_id, quantity_requested) VALUES ($1,$2,2),($1,$3,4)`,
      [pr1.rows[0].id, partMap.get('MTR-2207-1850')!.id, partMap.get('PRP-5146-CF')!.id]
    );

    const pr2 = await client.query<{ id: string }>(
      `INSERT INTO part_requests (request_number, drone_id, requested_by, reason, notes, status, created_at)
       VALUES ($1,$2,$3,'new_build','Parts for HeavyLift T960 propulsion test','pending',$4) RETURNING id`,
      [await nextReqNum(), droneIds[5], techId, daysAgo(1, 11)]
    );
    await client.query(
      `INSERT INTO part_request_items (part_request_id, part_id, quantity_requested) VALUES ($1,$2,2),($1,$3,2)`,
      [pr2.rows[0].id, partMap.get('MTR-5010-360')!.id, partMap.get('ESC-80A-HV')!.id]
    );

    const pr3 = await client.query<{ id: string }>(
      `INSERT INTO part_requests (request_number, drone_id, requested_by, reason, notes, status, approved_by, approved_at, created_at)
       VALUES ($1,$2,$3,'maintenance','Approved — ready for store manager to issue','approved',$4,$5,$6) RETURNING id`,
      [await nextReqNum(), droneIds[0], techId, managerId, daysAgo(0, 11), daysAgo(1, 14)]
    );
    await client.query(
      `INSERT INTO part_request_items (part_request_id, part_id, quantity_requested) VALUES ($1,$2,2),($1,$3,4)`,
      [pr3.rows[0].id, partMap.get('BAT-6S-1550')!.id, partMap.get('PRP-1045-NY')!.id]
    );

    const pr4Num = await nextReqNum();
    const pr4 = await client.query<{ id: string }>(
      `INSERT INTO part_requests (request_number, drone_id, requested_by, reason, notes, status, approved_by, approved_at, issued_by, issued_at, created_at)
       VALUES ($1,$2,$3,'upgrade','VTX antenna & camera upgrade completed','issued',$4,$5,$4,$6,$7) RETURNING id`,
      [pr4Num, droneIds[4], techId, managerId, daysAgo(4, 10), daysAgo(3, 15), daysAgo(5, 9)]
    );
    await client.query(
      `INSERT INTO part_request_items (part_request_id, part_id, quantity_requested) VALUES ($1,$2,1),($1,$3,2)`,
      [pr4.rows[0].id, partMap.get('CAM-CDX-RBL')!.id, partMap.get('CAM-ANT-58G')!.id]
    );
    await addLedger({
      partCode: 'CAM-CDX-RBL',
      type: 'OUT',
      delta: -1,
      reason: `Issued for ${pr4Num} (upgrade)`,
      refType: 'part_request',
      refId: pr4.rows[0].id,
      droneId: droneIds[4],
      userId: managerId,
      createdAt: daysAgo(3, 15),
    });
    await addLedger({
      partCode: 'CAM-ANT-58G',
      type: 'OUT',
      delta: -2,
      reason: `Issued for ${pr4Num} (upgrade)`,
      refType: 'part_request',
      refId: pr4.rows[0].id,
      droneId: droneIds[4],
      userId: managerId,
      createdAt: daysAgo(3, 15),
    });

    const pr5 = await client.query<{ id: string }>(
      `INSERT INTO part_requests (request_number, drone_id, requested_by, reason, notes, status, rejection_reason, rejected_by, rejected_at, created_at)
       VALUES ($1,$2,$3,'testing','Requesting spare thermal core for bench demo','rejected','Thermal core reserved for scheduled solar inspection DRN-005 this week.',$4,$5,$6) RETURNING id`,
      [await nextReqNum(), droneIds[9], techId, managerId, daysAgo(2, 13), daysAgo(3, 10)]
    );
    await client.query(
      `INSERT INTO part_request_items (part_request_id, part_id, quantity_requested) VALUES ($1,$2,1)`,
      [pr5.rows[0].id, partMap.get('CAM-THM-640')!.id]
    );

    // 14. Baseline Activity Audit Log entries matching seeded events
    const seedAudits = [
      { actorId: adminId, name: 'Arjun Admin', email: 'admin@beram.local', role: 'admin', action: 'auth.login', entityType: 'auth', entityId: adminId, label: 'admin@beram.local', summary: 'Arjun Admin signed in as admin', meta: { email: 'admin@beram.local', role: 'admin' }, days: 5 },
      { actorId: adminId, name: 'Arjun Admin', email: 'admin@beram.local', role: 'admin', action: 'part.csv_imported', entityType: 'part', entityId: null, label: `${PARTS.length} part(s)`, summary: `Initial catalog seeded with ${PARTS.length} parts across 6 categories`, meta: { imported_count: PARTS.length, categories: 6 }, days: 5 },
      { actorId: managerId, name: 'Priya Store Manager', email: 'manager@beram.local', role: 'store_manager', action: 'po.cancelled', entityType: 'purchase_order', entityId: poCanRes.rows[0].id, label: 'PO-AUTO-CAN', summary: 'Cancelled sample frame PO before dispatch — switched frame revision', meta: { from_status: 'ordered', to_status: 'cancelled' }, days: 10 },
      { actorId: managerId, name: 'Priya Store Manager', email: 'manager@beram.local', role: 'store_manager', action: 'po.received', entityType: 'purchase_order', entityId: poPartRes.rows[0].id, label: poPartNum, summary: `Received 40 unit(s) on ${poPartNum} (partly_received)`, meta: { from_status: 'ordered', to_status: 'partly_received', total_received_now: 40 }, days: 2 },
      { actorId: techId, name: 'Karthik Technician', email: 'tech@beram.local', role: 'technician', action: 'request.created', entityType: 'part_request', entityId: pr1.rows[0].id, label: 'REQ-1001', summary: 'Submitted REQ-1001 (repair, 2 part(s))', meta: { reason: 'repair', item_count: 2 }, days: 0 },
      { actorId: managerId, name: 'Priya Store Manager', email: 'manager@beram.local', role: 'store_manager', action: 'request.approved', entityType: 'part_request', entityId: pr3.rows[0].id, label: 'REQ-1003', summary: 'Approved REQ-1003 (pending → approved)', meta: { from_status: 'pending', to_status: 'approved' }, days: 0 },
      { actorId: managerId, name: 'Priya Store Manager', email: 'manager@beram.local', role: 'store_manager', action: 'request.rejected', entityType: 'part_request', entityId: pr5.rows[0].id, label: 'REQ-1005', summary: 'Rejected REQ-1005: Thermal core reserved for scheduled solar inspection DRN-005 this week.', meta: { from_status: 'pending', to_status: 'rejected', rejection_reason: 'Thermal core reserved for scheduled solar inspection DRN-005 this week.' }, days: 2 },
    ];
    for (const a of seedAudits) {
      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_name, actor_email, actor_role, action, entity_type, entity_id, entity_label, summary, metadata, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
        [a.actorId, a.name, a.email, a.role, a.action, a.entityType, a.entityId, a.label, a.summary, JSON.stringify(a.meta), daysAgo(a.days, 11)]
      );
    }

    await client.query('COMMIT');
    console.log(
      `Seed completed: 3 users, ${SUPPLIERS.length} suppliers, ${DRONES.length} drones, ${PARTS.length} parts, ${batteryDefs.length} battery units, ${ledgerCount} ledger entries, ${lowStockTargets.length} low-stock parts with auto-draft POs.`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

seed()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Seed failed:', err);
    await pool.end();
    process.exit(1);
  });
