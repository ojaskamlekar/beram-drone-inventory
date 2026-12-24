import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { query } from './config/db';
import { errorHandler } from './middleware/errorHandler';
import authRoutes from './modules/auth/auth.routes';
import usersRoutes from './modules/users/users.routes';
import suppliersRoutes from './modules/suppliers/suppliers.routes';
import dronesRoutes from './modules/drones/drones.routes';
import partsRoutes from './modules/parts/parts.routes';
import ledgerRoutes from './modules/ledger/ledger.routes';
import purchaseOrdersRoutes from './modules/purchaseOrders/purchaseOrders.routes';
import partRequestsRoutes from './modules/partRequests/partRequests.routes';
import batteriesRoutes from './modules/batteries/batteries.routes';
import dashboardRoutes from './modules/dashboard/dashboard.routes';
import reportsRoutes from './modules/reports/reports.routes';
import auditRoutes from './modules/audit/audit.routes';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigins.length ? env.corsOrigins : true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  if (env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  // Public health check
  app.get('/api/health', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ status: 'ok', service: 'beram-inventory-api', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'error', error: 'Database unavailable' });
    }
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/suppliers', suppliersRoutes);
  app.use('/api/drones', dronesRoutes);
  app.use('/api/parts', partsRoutes);
  app.use('/api/ledger', ledgerRoutes);
  app.use('/api/purchase-orders', purchaseOrdersRoutes);
  app.use('/api/part-requests', partRequestsRoutes);
  app.use('/api/batteries', batteriesRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/audit-logs', auditRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: 'API endpoint not found', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);

  return app;
}
