import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cpu, Lock, ShieldCheck } from 'lucide-react';
import { getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

const DEMO_ACCOUNTS = [
  { role: 'Admin', email: 'admin@beram.local', pass: 'Admin@123', desc: 'Parts, drones, CSV import' },
  { role: 'Store Manager', email: 'manager@beram.local', pass: 'Manager@123', desc: 'POs, approvals, issue, adjust' },
  { role: 'Technician', email: 'tech@beram.local', pass: 'Tech@123', desc: 'Request parts for drones' },
];

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const user = await login(email, password);
      navigate(user.role === 'technician' ? '/requests' : '/');
    } catch (err) {
      setError(getApiError(err, 'Invalid credentials'));
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demoEmail: string, demoPass: string) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setError('');
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-[#F5F7F6]">
      {/* Left Brand Panel */}
      <div className="hidden lg:flex flex-col justify-between bg-[#0E2B20] text-white p-12 relative overflow-hidden">
        <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-600/20 blur-3xl" />
        <div className="absolute -left-24 -bottom-24 h-96 w-96 rounded-full bg-emerald-400/10 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-brand-500/25 border border-brand-400/40 flex items-center justify-center">
            <Cpu className="h-6 w-6 text-brand-300" />
          </div>
          <div>
            <div className="text-lg font-bold tracking-tight">BeRam Pvt Ltd</div>
            <div className="text-xs text-emerald-200/75">Drone Workshop Inventory System</div>
          </div>
        </div>

        <div className="relative max-w-md space-y-5">
          <h1 className="text-3xl font-bold leading-tight tracking-tight">
            Every spare part tracked in an immutable stock ledger.
          </h1>
          <p className="text-sm text-emerald-100/75 leading-relaxed">
            Built for real workshop workflows: partial purchase order receiving, concurrency-safe
            stock checks that never go below zero, automatic low-stock draft orders, and live
            Socket.IO updates across the bench and store.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-xl bg-white/5 border border-white/10 p-3.5">
              <div className="text-xs font-semibold text-brand-300 flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" /> Zero Negative Stock
              </div>
              <div className="text-[11px] text-emerald-100/70 mt-1">
                PostgreSQL row locks serialize concurrent issues.
              </div>
            </div>
            <div className="rounded-xl bg-white/5 border border-white/10 p-3.5">
              <div className="text-xs font-semibold text-brand-300 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" /> Append-Only Ledger
              </div>
              <div className="text-[11px] text-emerald-100/70 mt-1">
                DB triggers forbid editing or deleting history.
              </div>
            </div>
          </div>
        </div>

        <div className="relative text-xs text-emerald-200/50">
          Round 2 Engineering Assignment · PostgreSQL · Express · React · Socket.IO
        </div>
      </div>

      {/* Right Login Form */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden flex items-center gap-3 mb-2">
            <div className="h-10 w-10 rounded-xl bg-brand-700 flex items-center justify-center text-white">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <div className="font-bold text-slate-900">BeRam Inventory</div>
              <div className="text-xs text-slate-500">Drone Parts System</div>
            </div>
          </div>

          <div className="card p-6 sm:p-8">
            <h2 className="text-xl font-bold text-slate-900">Sign in to workshop</h2>
            <p className="text-sm text-slate-500 mt-1">Use your role credentials to continue.</p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {error && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-700">
                  {error}
                </div>
              )}

              <div>
                <label className="label" htmlFor="email">Email address</label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input"
                  placeholder="manager@beram.local"
                />
              </div>

              <div>
                <label className="label" htmlFor="password">Password</label>
                <input
                  id="password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input"
                  placeholder="••••••••"
                />
              </div>

              <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
                {submitting ? 'Signing in...' : 'Sign in'}
              </button>
            </form>
          </div>

          {/* Demo Accounts Quick Fill */}
          <div className="card p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Demo Accounts (click to fill)
            </div>
            <div className="space-y-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => fillDemo(acc.email, acc.pass)}
                  className="w-full text-left rounded-lg border border-slate-200 hover:border-brand-400 hover:bg-brand-50/50 px-3 py-2 transition flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-800">{acc.role}</div>
                    <div className="text-[11px] font-mono text-slate-500">{acc.email}</div>
                  </div>
                  <div className="text-[11px] text-slate-500 text-right">{acc.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
