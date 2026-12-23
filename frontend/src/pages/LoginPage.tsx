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
    <div className="min-h-screen grid lg:grid-cols-2 bg-surface text-on-surface">
      {/* Left Brand Panel */}
      <div className="hidden lg:flex flex-col justify-between bg-primary text-on-primary p-12 relative overflow-hidden">
        <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-primary-container/50 blur-3xl" />
        <div className="absolute -left-24 -bottom-24 h-96 w-96 rounded-full bg-on-primary-container/10 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="h-11 w-11 rounded bg-primary-container border border-on-primary-container/30 flex items-center justify-center">
            <Cpu className="h-6 w-6 text-on-primary-container" />
          </div>
          <div>
            <div className="font-headline text-lg font-bold tracking-tight">BeRam Pvt Ltd</div>
            <div className="font-mono text-mono-sm text-on-primary-container">DRONE WORKSHOP OPS</div>
          </div>
        </div>

        <div className="relative max-w-md space-y-5">
          <h1 className="font-headline text-display-lg text-on-primary text-balance">
            Every spare part tracked in an immutable stock ledger.
          </h1>
          <p className="font-body text-body-md text-secondary-container/90 leading-relaxed">
            Built for fast-paced drone workshops: partial purchase order receiving, concurrency-safe
            row locks that never go below zero, automatic low-stock draft orders, and live Socket.IO
            synchronization.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-md bg-primary-container/60 border border-on-primary-container/25 p-3.5">
              <div className="font-label text-label-sm text-on-primary-container flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" /> ZERO NEGATIVE STOCK
              </div>
              <div className="font-body text-body-sm text-secondary-container/85 mt-1">
                PostgreSQL row locks serialize concurrent issues.
              </div>
            </div>
            <div className="rounded-md bg-primary-container/60 border border-on-primary-container/25 p-3.5">
              <div className="font-label text-label-sm text-on-primary-container flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" /> APPEND-ONLY LEDGER
              </div>
              <div className="font-body text-body-sm text-secondary-container/85 mt-1">
                DB triggers forbid editing or deleting history.
              </div>
            </div>
          </div>
        </div>

        <div className="relative font-mono text-mono-sm text-on-primary-container/70">
          PostgreSQL · Express · React · Socket.IO
        </div>
      </div>

      {/* Right Login Form */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-5">
          <div className="lg:hidden flex items-center gap-2.5 mb-2">
            <div className="h-9 w-9 rounded bg-primary flex items-center justify-center text-on-primary">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <div className="font-headline text-title-md text-on-surface leading-none">BeRam</div>
              <div className="font-mono text-mono-sm text-on-surface-variant">DRONE OPS</div>
            </div>
          </div>

          <div className="card p-6 sm:p-8">
            <h2 className="font-headline text-headline-lg text-on-surface">Sign in to workshop</h2>
            <p className="font-body text-body-md text-on-surface-variant mt-1">
              Use your role credentials to continue.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {error && (
                <div className="rounded bg-error-container px-3 py-2 font-body text-body-sm text-on-error-container">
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

          <div className="card p-4">
            <div className="font-label text-label-sm uppercase text-on-surface-variant mb-3">
              Demo Accounts (click to fill)
            </div>
            <div className="space-y-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => fillDemo(acc.email, acc.pass)}
                  className="w-full text-left rounded border border-outline-variant hover:border-primary hover:bg-surface-container-low px-3 py-2 transition-colors duration-state-change flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-label text-label-lg text-on-surface">{acc.role}</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant">{acc.email}</div>
                  </div>
                  <div className="font-body text-body-sm text-on-surface-variant text-right">{acc.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
