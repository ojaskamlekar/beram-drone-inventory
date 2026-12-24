import { Server as HttpServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from './env';

let io: SocketIOServer | null = null;

export type InventoryEventName =
  | 'inventory:updated'
  | 'po:updated'
  | 'request:updated'
  | 'alert:low_stock'
  | 'battery:updated'
  | 'drone:updated'
  | 'supplier:updated'
  | 'audit:created';

export function initSocket(server: HttpServer): SocketIOServer {
  io = new SocketIOServer(server, {
    cors: {
      origin: env.corsOrigins.length ? env.corsOrigins : '*',
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token =
      (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
      (typeof socket.handshake.headers.authorization === 'string'
        ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
        : '');

    if (!token) {
      return next(new Error('Authentication required'));
    }
    try {
      const payload = jwt.verify(token, env.JWT_SECRET) as { sub: string; role: string; email: string };
      socket.data.user = payload;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const role = socket.data.user?.role;
    if (role) {
      socket.join(`role:${role}`);
    }
    socket.on('disconnect', () => {
      // client disconnected cleanly
    });
  });

  return io;
}

export function emitEvent(event: InventoryEventName, payload: Record<string, unknown> = {}): void {
  if (!io) return;
  io.emit(event, {
    ...payload,
    timestamp: new Date().toISOString(),
  });
}

export function getIO(): SocketIOServer | null {
  return io;
}
