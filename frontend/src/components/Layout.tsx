import React, { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Cpu, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { roleLabel } from '../utils/format';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', end: true, roles: ['admin', 'store_manager', 'technician'] },
  { to: '/parts', label: 'Parts', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/drones', label: 'Drones', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/requests', label: 'Requests', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/purchase-orders', label: 'Purchase Orders', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/ledger', label: 'Ledger', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/batteries', label: 'Batteries', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/suppliers', label: 'Suppliers', roles: ['admin', 'store_manager', 'technician'] },
  { to: '/audit-log', label: 'Audit Log', roles: ['admin', 'store_manager'] },
];

export const Layout: React.FC = () => {
  const { user, logout } = useAuth();
  const { connected } = useSocket();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      {/* Stitch Horizontal Top Navigation & Utility Bar */}
      <header className="sticky top-0 z-30 bg-surface-container-lowest border-b border-outline-variant">
        <div className="max-w-[1440px] mx-auto px-4 lg:px-6 h-14 lg:h-16 flex items-center justify-between gap-4 lg:gap-6">
          <div className="flex items-center gap-3 lg:gap-6 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex items-center justify-center h-9 w-9 rounded border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low transition-colors duration-state-change"
            >
              <Menu className="h-5 w-5" />
            </button>

            <Link to="/" className="flex items-center gap-2.5 shrink-0">
              <div className="h-9 w-9 rounded bg-primary flex items-center justify-center text-on-primary">
                <Cpu className="h-5 w-5" />
              </div>
              <div className="flex flex-col">
                <span className="font-headline text-title-md text-on-surface leading-none">
                  BeRam
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant leading-none mt-0.5">
                  <span className="hidden sm:inline">DRONE OPS</span>
                  <span className="sm:hidden">OPS</span>
                </span>
              </div>
            </Link>

            <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-1 overflow-x-auto">
              {NAV_ITEMS.filter((item) => item.roles.includes(user?.role || '')).map(({ to, label, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `px-3 py-1.5 rounded font-label text-label-lg whitespace-nowrap transition-colors duration-state-change ease-state-change ${
                      isActive
                        ? 'bg-secondary-container text-on-secondary-container'
                        : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'
                    }`
                  }
                >
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 lg:gap-3 shrink-0">
            {/* Live Socket.IO Badge */}
            <div
              role="status"
              aria-label={connected ? 'Live Socket.IO connected' : 'Socket.IO offline'}
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1 font-mono text-mono-sm ${
                connected
                  ? 'bg-success-container text-on-success-container'
                  : 'bg-surface-container text-on-surface-variant'
              }`}
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  connected ? 'bg-success animate-pulse' : 'bg-outline'
                }`}
              />
              <span>{connected ? 'LIVE' : 'OFFLINE'}</span>
            </div>

            {/* Signed-in Role Pill */}
            <div className="hidden md:inline-flex items-center gap-2 rounded bg-surface-container-low p-1 pl-3 border border-outline-variant">
              <div className="flex flex-col leading-none pr-1">
                <span className="font-label text-label-sm text-on-surface">
                  {roleLabel(user?.role || '')}
                </span>
                <span className="font-mono text-[10px] text-on-surface-variant mt-0.5 truncate max-w-[140px]">
                  {user?.email}
                </span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="inline-flex items-center gap-1 rounded-sm bg-surface-container-lowest border border-outline-variant px-2.5 py-1 font-label text-label-sm text-on-surface-variant hover:text-error hover:border-error/40 transition-colors duration-state-change"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Sign out</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-on-background/40" onClick={() => setDrawerOpen(false)} />
          <div className="relative w-72 max-w-[82vw] h-full bg-surface-container-lowest border-r border-outline-variant flex flex-col">
            <div className="px-4 h-14 flex items-center justify-between border-b border-outline-variant">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded bg-primary flex items-center justify-center text-on-primary">
                  <Cpu className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-headline text-title-md text-on-surface leading-none">BeRam</div>
                  <div className="font-mono text-[10px] text-on-surface-variant">DRONE OPS</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="h-8 w-8 rounded inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.filter((item) => item.roles.includes(user?.role || '')).map(({ to, label, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center px-3 py-2.5 rounded font-label text-label-lg transition-colors duration-state-change ${
                      isActive
                        ? 'bg-secondary-container text-on-secondary-container'
                        : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'
                    }`
                  }
                >
                  {label}
                </NavLink>
              ))}
            </nav>

            <div className="p-3 border-t border-outline-variant bg-surface-container-low">
              <div className="mb-2">
                <div className="font-label text-label-lg text-on-surface truncate">{user?.name}</div>
                <div className="font-mono text-mono-sm text-on-surface-variant truncate">{user?.email}</div>
                <div className="mt-1.5 inline-flex rounded-full bg-secondary-container text-on-secondary-container px-2.5 py-0.5 font-label text-label-sm uppercase">
                  {roleLabel(user?.role || '')}
                </div>
              </div>
              <button onClick={handleLogout} className="btn-secondary w-full">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 lg:px-6 py-4 lg:py-6">
        <Outlet />
      </main>
    </div>
  );
};
