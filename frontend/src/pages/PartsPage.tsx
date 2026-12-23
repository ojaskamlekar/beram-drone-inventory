import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Download,
  Edit3,
  Plus,
  Search,
  Upload,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { useLiveEvents } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { PART_CATEGORIES, Part, PartCategory, Supplier } from '../types';
import { formatCurrency } from '../utils/format';

const EMPTY_FORM = {
  name: '',
  part_code: '',
  category: 'Batteries' as PartCategory,
  unit_price: '',
  minimum_stock_level: '5',
  reorder_quantity: '',
  rack_location: '',
  default_supplier_id: '',
  description: '',
};

export const PartsPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = user?.role === 'admin';
  const canExport = user?.role === 'admin' || user?.role === 'store_manager';

  const [parts, setParts] = useState<Part[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [lowStockOnly, setLowStockOnly] = useState(searchParams.get('low_stock') === 'true');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Part | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [csvOpen, setCsvOpen] = useState(false);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvResult, setCsvResult] = useState<{ imported_count: number; error_count: number; errors: Array<{ row: number; error: string }> } | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [partsRes, supRes] = await Promise.all([
        api.get<{ parts: Part[] }>('/parts', {
          params: {
            search: search || undefined,
            category: category !== 'all' ? category : undefined,
            low_stock: lowStockOnly ? 'true' : undefined,
          },
        }),
        api.get<{ suppliers: Supplier[] }>('/suppliers'),
      ]);
      setParts(partsRes.data.parts);
      setSuppliers(supRes.data.suppliers);
    } catch (err) {
      showToast(getApiError(err, 'Failed to load parts'), 'error');
    } finally {
      setLoading(false);
    }
  }, [search, category, lowStockOnly, showToast]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  useLiveEvents(['inventory:updated', 'po:updated'], load);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (p: Part) => {
    setEditing(p);
    setForm({
      name: p.name,
      part_code: p.part_code,
      category: p.category,
      unit_price: String(p.unit_price),
      minimum_stock_level: String(p.minimum_stock_level),
      reorder_quantity: String(p.reorder_quantity),
      rack_location: p.rack_location,
      default_supplier_id: p.default_supplier_id || '',
      description: p.description || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        part_code: form.part_code,
        category: form.category,
        unit_price: Number(form.unit_price),
        minimum_stock_level: Number(form.minimum_stock_level),
        ...(form.reorder_quantity ? { reorder_quantity: Number(form.reorder_quantity) } : {}),
        rack_location: form.rack_location,
        default_supplier_id: form.default_supplier_id || null,
        description: form.description || null,
      };
      if (editing) {
        await api.patch(`/parts/${editing.id}`, payload);
        showToast(`Updated ${form.part_code}`, 'success');
      } else {
        await api.post('/parts', payload);
        showToast(`Created part ${form.part_code}`, 'success');
      }
      setModalOpen(false);
      load();
    } catch (err) {
      showToast(getApiError(err, 'Failed to save part'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/reports/stock.csv', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `beram-stock-report-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Stock report CSV downloaded', 'success');
    } catch (err) {
      showToast(getApiError(err, 'CSV export failed'), 'error');
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvFile) return;
    setImporting(true);
    setCsvResult(null);
    try {
      const fd = new FormData();
      fd.append('file', csvFile);
      const res = await api.post('/parts/import-csv', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setCsvResult(res.data);
      showToast(`Imported ${res.data.imported_count} part(s)`, 'success');
      load();
    } catch (err) {
      showToast(getApiError(err, 'CSV import failed'), 'error');
    } finally {
      setImporting(false);
    }
  };

  const toggleLowStock = () => {
    const next = !lowStockOnly;
    setLowStockOnly(next);
    setSearchParams(next ? { low_stock: 'true' } : {});
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Parts Catalog</h1>
          <p className="text-sm text-slate-500">
            Current stock is calculated live from the immutable stock ledger (never edited directly).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <button onClick={handleExportCsv} className="btn-secondary">
              <Download className="h-4 w-4" /> Export CSV
            </button>
          )}
          {isAdmin && (
            <>
              <button onClick={() => { setCsvFile(null); setCsvResult(null); setCsvOpen(true); }} className="btn-secondary">
                <Upload className="h-4 w-4" /> Import CSV
              </button>
              <button onClick={openCreate} className="btn-primary">
                <Plus className="h-4 w-4" /> Add Part
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, part code, or rack location..."
              className="input pl-9"
            />
          </div>
          <button
            type="button"
            onClick={toggleLowStock}
            className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition ${
              lowStockOnly
                ? 'bg-amber-50 border-amber-300 text-amber-800'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="h-4 w-4" /> Low Stock Only
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {['all', ...PART_CATEGORIES].map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                category === cat
                  ? 'bg-brand-700 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {cat === 'all' ? 'All Categories' : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Parts Table */}
      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading parts...</div>
        ) : parts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No parts match your filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Part</th>
                  <th className="th">Category</th>
                  <th className="th">Rack</th>
                  <th className="th text-right">Unit Price</th>
                  <th className="th text-right">Stock</th>
                  <th className="th text-right">Min</th>
                  <th className="th text-right">Value</th>
                  <th className="th text-right">Status / PO</th>
                  {isAdmin && <th className="th text-right">Edit</th>}
                </tr>
              </thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link to={`/parts/${p.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {p.name}
                      </Link>
                      <div className="text-[11px] font-mono text-slate-500">{p.part_code}</div>
                    </td>
                    <td className="td text-xs text-slate-600">{p.category}</td>
                    <td className="td font-mono text-xs text-slate-700">{p.rack_location}</td>
                    <td className="td text-right tabular-nums">{formatCurrency(p.unit_price)}</td>
                    <td className={`td text-right font-mono font-bold tabular-nums ${p.is_low_stock ? 'text-rose-600' : 'text-slate-900'}`}>
                      {p.current_stock}
                    </td>
                    <td className="td text-right font-mono text-slate-500 tabular-nums">{p.minimum_stock_level}</td>
                    <td className="td text-right tabular-nums text-slate-700">{formatCurrency(p.stock_value)}</td>
                    <td className="td text-right">
                      {p.is_low_stock ? (
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                            Low
                          </span>
                          {p.open_draft_po_id && (
                            <Link
                              to={`/purchase-orders/${p.open_draft_po_id}`}
                              className="text-[11px] font-mono font-semibold text-brand-700 hover:underline"
                            >
                              {p.open_draft_po_number}
                            </Link>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                          Healthy
                        </span>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="td text-right">
                        <button
                          onClick={() => openEdit(p)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-700"
                          title="Edit metadata"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Part Modal (strictly metadata — no stock input!) */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.part_code}` : 'Add New Part'}
        subtitle="Stock quantities can only change via Purchase Orders, Part Requests, or Ledger Adjustments."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Part Name *</label>
              <input
                required
                className="input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Tattu 6S 1300mAh LiPo"
              />
            </div>
            <div>
              <label className="label">Part Code (unique) *</label>
              <input
                required
                className="input font-mono uppercase"
                value={form.part_code}
                onChange={(e) => setForm({ ...form, part_code: e.target.value.toUpperCase() })}
                placeholder="BAT-6S-1300"
              />
            </div>
            <div>
              <label className="label">Category *</label>
              <select
                className="input"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as PartCategory })}
              >
                {PART_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Rack Location *</label>
              <input
                required
                className="input font-mono uppercase"
                value={form.rack_location}
                onChange={(e) => setForm({ ...form, rack_location: e.target.value.toUpperCase() })}
                placeholder="R2-B3"
              />
            </div>
            <div>
              <label className="label">Unit Price (INR) *</label>
              <input
                required
                type="number"
                min="0"
                step="0.01"
                className="input"
                value={form.unit_price}
                onChange={(e) => setForm({ ...form, unit_price: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Minimum Stock Level *</label>
              <input
                required
                type="number"
                min="0"
                className="input"
                value={form.minimum_stock_level}
                onChange={(e) => setForm({ ...form, minimum_stock_level: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Auto-Reorder Qty</label>
              <input
                type="number"
                min="1"
                className="input"
                value={form.reorder_quantity}
                onChange={(e) => setForm({ ...form, reorder_quantity: e.target.value })}
                placeholder="Default: 2× min"
              />
            </div>
            <div>
              <label className="label">Default Supplier</label>
              <select
                className="input"
                value={form.default_supplier_id}
                onChange={(e) => setForm({ ...form, default_supplier_id: e.target.value })}
              >
                <option value="">— None —</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label">Description</label>
            <textarea
              className="input"
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Part'}
            </button>
          </div>
        </form>
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        title="Import Parts from CSV"
        subtitle="Optional initial_stock values are safely inserted as immutable IN ledger entries."
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-700">Expected CSV Headers:</div>
            <code className="block font-mono text-[11px] bg-white p-2 rounded border border-slate-200 overflow-x-auto">
              name,part_code,category,unit_price,minimum_stock_level,rack_location,initial_stock
            </code>
          </div>
          <input
            type="file"
            accept=".csv,text/csv"
            required
            onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
            className="block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-brand-50 file:text-brand-700 hover:file:bg-brand-100"
          />
          {csvResult && (
            <div className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
              <div className="font-semibold text-emerald-700">
                Imported: {csvResult.imported_count} · Errors: {csvResult.error_count}
              </div>
              {csvResult.errors.map((err, i) => (
                <div key={i} className="text-rose-600">
                  Row {err.row}: {err.error}
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCsvOpen(false)} className="btn-secondary">Close</button>
            <button type="submit" disabled={!csvFile || importing} className="btn-primary">
              {importing ? 'Importing...' : 'Upload & Import'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
