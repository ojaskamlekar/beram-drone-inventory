# BeRam Drone Parts Inventory System

[![CI](https://github.com/ojaskamlekar/beram-drone-inventory/actions/workflows/ci.yml/badge.svg)](https://github.com/ojaskamlekar/beram-drone-inventory/actions/workflows/ci.yml)

Full-stack inventory management system built for **BeRam Pvt Ltd — Round 2 Full-Stack Developer Assignment**.

Every spare part movement is recorded in an **immutable, append-only PostgreSQL stock ledger**. Stock can **never go below zero** (even under simultaneous concurrent requests), purchase orders support **partial receiving**, low-stock parts automatically generate a **single open draft PO**, and live updates propagate instantly over **Socket.IO**.

---

## Live Links & Demo Video

- **Live App (Frontend):** https://beram-drone-inventory.vercel.app
- **Live API (Backend Health):** https://beram-backend-f1mm.onrender.com/api/health
- **GitHub Repository:** https://github.com/ojaskamlekar/beram-drone-inventory
- **Demo Video (3–5 min):** `<add Google Drive / unlisted YouTube link or commit demo.mp4 here>`

> **Note:** The Render free-tier backend spins down after inactivity; the very first request after idle may take ~30–50 seconds to wake up.

---

## Demo Logins

All passwords are stored hashed with **bcrypt** (10 salt rounds).

| Role | Email | Password | Permissions |
|---|---|---|---|
| **Admin** | `admin@beram.local` | `Admin@123` | Add/edit parts & drones, CSV import, manage suppliers & battery units, read-only operational oversight |
| **Store Manager** | `manager@beram.local` | `Manager@123` | Create/order/receive/cancel POs, approve/reject/issue part requests, post `ADJUST` entries, CSV export, manage suppliers & batteries |
| **Technician** | `tech@beram.local` | `Tech@123` | View parts/drones/batteries, submit part requests for drones, track own requests (mobile-friendly UI) |

---

## Tech Stack

- **Backend:** Node.js, Express, TypeScript, PostgreSQL (`pg`), Socket.IO, Zod, JWT, `bcryptjs`, `csv-parse`/`csv-stringify`, `multer`
- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, Recharts, Lucide Icons, `socket.io-client`
- **Testing & CI:** Vitest, Supertest, GitHub Actions (with PostgreSQL 16 service container)
- **Containers & Hosting:** Docker Compose, Render (`render.yaml`), Vercel (`frontend/vercel.json`)

---

## Quick Start (Recommended: Docker Compose)

Make sure **Docker Desktop** is running, then from the repository root:

```bash
docker compose up --build
```

This automatically starts PostgreSQL 16, runs migrations, seeds demo data on an empty database, and serves:
- **Frontend:** http://localhost:3000
- **Backend API:** http://localhost:5000/api/health

---

## Local Development Setup (Without Docker for App)

### 1. Start PostgreSQL 16
Run Postgres locally (or just the DB container):
```bash
docker compose up -d postgres
```

### 2. Backend
```bash
cd backend
cp .env.example .env     # update DATABASE_URL & JWT_SECRET if needed
npm install
npm run migrate          # applies backend/src/db/migrations/001_init.sql
npm run seed             # seeds 3 users, 5 suppliers, 54 parts, 10 drones, 240+ ledger entries, batteries
npm run dev              # starts API + Socket.IO at http://localhost:5000
```

To wipe and re-seed from scratch:
```bash
npm run seed:reset
```

### 3. Frontend
```bash
cd frontend
npm install
npm run dev              # starts Vite at http://localhost:5173 (proxies /api & /socket.io)
```

---

## Seed Data Summary

Running `npm run seed` creates an idempotent workshop dataset:
- **3 users** (Admin, Store Manager, Technician)
- **5 suppliers** (*AeroCell Energy*, *RotorCraft India*, *SkyCore Electronics*, *CarbonFrame Works*, *OptiGimbal Systems*)
- **54 parts** across **6 categories** (`Batteries`, `Propellers`, `Motors`, `ESCs`, `Frames`, `Cameras` — 9 parts each)
- **10 drones** (`DRN-001` .. `DRN-010`)
- **240+ immutable ledger entries** across the past 2 months (`IN`, `OUT`, `ADJUST`)
- **7 low-stock parts** already flagged with **1 auto-generated open `draft` PO per part**
- **Sample Purchase Orders** across `draft`, `ordered`, `partly_received`, `received`, and `cancelled`
- **Sample Part Requests** across `pending`, `approved`, `issued`, and `rejected`
- **24 tracked battery packs** by serial number (including 3 packs above **300 charge cycles** so the block rule can be tested immediately)

---

## How We Guarantee Stock Never Goes Below Zero

Defense-in-depth at both the application and PostgreSQL layers:

1. **No mutable stock column on `parts`:**
   Current stock is strictly calculated from the immutable ledger via `part_stock_view` (`COALESCE(SUM(quantity_change), 0)`). No API endpoint accepts a direct stock quantity overwrite (enforced with Zod `.strict()`).

2. **Immutable append-only `stock_ledger`:**
   There are zero `PUT`, `PATCH`, or `DELETE` endpoints for ledger entries. A PostgreSQL trigger (`trg_stock_ledger_immutable`) raises an exception on any SQL `UPDATE` or `DELETE`.

3. **Transactional pessimistic row-level locking (`SELECT ... FOR UPDATE`):**
   When issuing a part request (`POST /api/part-requests/:id/issue`) or posting a stock adjustment (`POST /api/ledger/adjust`):
   - A single PostgreSQL transaction begins (`BEGIN`).
   - For part requests, the `part_requests` row is locked `FOR UPDATE` and confirmed `status = 'approved'` (prevents double-issuing the same request).
   - All distinct `part_id`s are **sorted ascending by UUID** and locked via:
     ```sql
     SELECT id, part_code, minimum_stock_level, ...
     FROM parts
     WHERE id = ANY($1::uuid[])
     ORDER BY id ASC
     FOR UPDATE;
     ```
     Sorting guarantees deadlock-freedom when two multi-part requests overlap.
   - While holding the row locks, the server computes `SUM(quantity_change)` from `stock_ledger`.
   - If two concurrent requests compete for the last 5 batteries, PostgreSQL **serializes** them on the battery part's row lock:
     - Request A reads `5`, inserts `-5`, commits (`balance_after = 0`).
     - Request B only then acquires the lock, reads `0`, detects `0 < 5`, rolls back, and returns **`409 Conflict: Insufficient stock`**.

4. **Single open auto-draft PO per low-stock part:**
   Inside the same transaction, if `newBalance < minimum_stock_level`, `parts.is_low_stock` is set to `true` and a `draft` PO is created only if no open `draft` PO already contains that part — backed by a PostgreSQL partial unique index:
   ```sql
   CREATE UNIQUE INDEX uniq_open_auto_draft_per_part
     ON purchase_orders (auto_for_part_id)
     WHERE status = 'draft' AND auto_for_part_id IS NOT NULL;
   ```

5. **Battery >300 cycle safety guard (Bonus):**
   When issuing specific battery serials, the server locks those `battery_units` rows `FOR UPDATE` and returns `409 Conflict (BATTERY_CYCLE_LIMIT_EXCEEDED)` if `cycle_count > 300`.

---

## State Machines (Enforced Server-Side)

- **Purchase Orders:**
  - `draft` → `ordered` | `cancelled`
  - `ordered` → `partly_received` | `received` | `cancelled`
  - `partly_received` → `partly_received` | `received` *(cancellation blocked!)*
  - `received` / `cancelled` → terminal
  - Over-receiving (`received_now > ordered - already_received`) is rejected with `400`.
- **Part Requests:**
  - `pending` → `approved` | `rejected` *(reason required)*
  - `approved` → `issued` | `rejected` *(reason required)*
  - `issued` / `rejected` → terminal
  - Stock goes down **only** when transitioning to `issued`.

---

## Bonus Features Implemented

- **Socket.IO live updates** (no polling) with live connection badge and instant low-stock alert toasts
- **Battery charge cycle tracking** by serial number with server-side block above **300 cycles**
- **CSV import & export** (`POST /api/parts/import-csv` with per-row validation & sample template in [`docs/sample-parts-import.csv`](docs/sample-parts-import.csv); `GET /api/reports/stock.csv`)
- **Docker Compose** (`docker compose up --build` starts Postgres, backend, and frontend)
- **Automated integration tests + GitHub Actions CI** (`.github/workflows/ci.yml`) testing concurrent negative stock, double-issue, partial receiving, status rules, immutability trigger, RBAC, battery cycle block, and CSV import/export
- **Mobile-friendly Technician Request page** with responsive navigation drawer, stacked cards, quantity steppers, and sticky bottom CTA

---

## Running Tests

```bash
cd backend
npm test
```

Tests run against a real PostgreSQL database (using `DATABASE_URL` from `.env` or CI) and execute cleanly via Vitest + Supertest.

---

## Deploying to Production

- **Backend + PostgreSQL (Render):** Connect the repo in Render and use the included [`render.yaml`](render.yaml) blueprint. Set `CORS_ORIGIN` to your Vercel frontend URL.
- **Frontend (Vercel):** Import the repo with **Root Directory** set to `frontend`, add env vars `VITE_API_URL` and `VITE_SOCKET_URL` pointing to your Render backend URL. [`frontend/vercel.json`](frontend/vercel.json) handles SPA routing.

---

## Demo Video Walkthrough Checklist (3–5 min)

1. Log in as Store Manager → open the `ordered` PO for **50** propellers → receive **40** → show status becomes `partly_received` and only `+40` enters the ledger (and Cancel button disappears).
2. Log in as Technician (on mobile viewport) → submit a Part Request for a drone.
3. Log in as Store Manager → approve and issue the request; show an issue **blocked** when stock is insufficient (and try issuing a **>300-cycle** battery serial like `BRM-6S13-005`).
4. Issue enough stock to push a part below its minimum level → show the live low-stock toast + automatically created single `draft` PO.
5. Open a Part Detail page and a Drone Detail page → show the complete immutable stock ledger history.
