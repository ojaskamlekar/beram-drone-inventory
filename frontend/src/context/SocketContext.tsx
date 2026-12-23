import React, { createContext, useContext, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ socket: null, connected: false });

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token } = useAuth();
  const { showToast } = useToast();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!token) {
      setSocket((prev) => {
        prev?.disconnect();
        return null;
      });
      setConnected(false);
      return;
    }

    const url = import.meta.env.VITE_SOCKET_URL || undefined;
    const s = io(url, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    s.on('alert:low_stock', (payload: { partCode?: string; currentStock?: number; minStock?: number; autoDraftPoNumber?: string }) => {
      if (payload.partCode) {
        showToast(
          `Low stock alert: ${payload.partCode} (${payload.currentStock}/${payload.minStock}). Draft ${payload.autoDraftPoNumber ?? 'PO'} created.`,
          'info'
        );
      }
    });

    setSocket(s);

    return () => {
      s.disconnect();
      setConnected(false);
    };
  }, [token, showToast]);

  return (
    <SocketContext.Provider value={{ socket, connected }}>
      {children}
    </SocketContext.Provider>
  );
};

export function useSocket() {
  return useContext(SocketContext);
}

/**
 * Helper hook to subscribe to one or more Socket.IO events and re-run a loader callback.
 */
export function useLiveEvents(events: string[], callback: () => void) {
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return;
    const handler = () => callback();
    for (const evt of events) {
      socket.on(evt, handler);
    }
    return () => {
      for (const evt of events) {
        socket.off(evt, handler);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, callback, events.join('|')]);
}
