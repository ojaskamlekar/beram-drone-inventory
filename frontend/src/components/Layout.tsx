import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BatteryCharging,
  BookOpenText,
  ClipboardList,
  Cpu,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Radio,
  ShoppingCart,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { roleLabel } from '../utils/format';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/parts', label: 'Parts', icon: Package },
  { to: '/drones', label: 'Drones', icon: Cpu },
  { to: '/requests', label: 'Part Requests', icon: ClipboardList },
  { to: '/purchase-orders', label: 'Purchase Orders', icon: ShoppingCart },
  { to: '/ledger', label: 'Stock Ledger', icon: BookOpenText },
  { to: '/batteries', label: 'Batteries', icon: BatteryCharging },
  { to: '/suppliers', label: 'Suppliers', icon: Truck },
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

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0E2B20] text-slate-100">
      <div className="px-5 py-5 flex items-center justify-between border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-brand-500/20 border border-brand-400/30 flex items-center justify-center">
            <Cpu className="h-5 w-5 text-brand-300" />
          </div>
          <div>
            <div className="font-bold text-sm tracking-tight leading-none">BeRam</div>
            <div className="text-[11px] text-emerald-200/70 mt-1">Drone Inventory</div>
          </div>
        </div>
        <button
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden rounded-lg p-1 text-emerald-200/70 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setDrawerOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                isActive
                  ? 'bg-brand-600/80 text-white shadow-sm'
                  : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="p-3 border-t border-white/10">
        <div className="rounded-xl bg-white/5 p-3 mb-2">
          <div className="text-sm font-medium text-white truncate">{user?.name}</div>
          <div className="text-[11px] text-emerald-200/70 truncate">{user?.email}</div>
          <div className="mt-2 inline-flex items-center rounded-md bg-brand-500/25 border border-brand-400/25 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-brand-200">
            {roleLabel(user?.role || '')}
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm text-emerald-100/80 hover:bg-white/10 hover:text-white transition"
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F5F7F6]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setDrawerOpen(false)} />
          <div className="relative w-64 max-w-[80vw] h-full shadow-2xl">{sidebarContent}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden font-semibold text-sm text-brand-800">BeRam Inventory</div>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                connected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
            >
              <Radio className={`h-3 w-3 ${connected ? 'animate-pulse' : ''}`} />
              <span>{connected ? 'Live' : 'Offline'}</span>
            </div>
            <div className="hidden sm:block text-xs text-slate-500">
              {roleLabel(user?.role || '')}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
