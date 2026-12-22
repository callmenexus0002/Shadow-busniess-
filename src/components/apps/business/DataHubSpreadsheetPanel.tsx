import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Table2,
  Upload,
} from 'lucide-react';
import type {
  EnterpriseWorkspaceData,
  OrgCustomer,
  OrgDataImport,
  OrgExpense,
  OrgProduct,
} from '../../../types/enterprise.ts';
import {
  buildPivotSummary,
  evaluateSafeFormula,
  exportRowsToCsv,
  exportRowsToXlsx,
  parseSpreadsheetFile,
  validateMappedRows,
  type ParsedSpreadsheet,
} from '../../../lib/spreadsheet.ts';

import {
  getCurrencyDecimals,
  minorToMajorUnits,
} from '../../../lib/internationalCurrency.ts';

interface DataHubSpreadsheetPanelProps {
  data: EnterpriseWorkspaceData;
  currency?: string;
  onImportCustomers: (rows: OrgCustomer[], log: OrgDataImport) => void;
  onImportProducts: (rows: OrgProduct[], log: OrgDataImport) => void;
  onImportExpenses: (rows: OrgExpense[], log: OrgDataImport) => void;
  onFlash: (msg: string) => void;
}

const TARGET_FIELDS: Record<
  'products' | 'customers' | 'expenses',
  { required: string[]; unique: string; fields: Array<{ key: string; label: string }> }
> = {
  products: {
    required: ['name'],
    unique: 'sku',
    fields: [
      { key: 'name', label: 'Product Name *' },
      { key: 'sku', label: 'SKU (Unique)' },
      { key: 'category', label: 'Category' },
      { key: 'price', label: 'Selling Price' },
      { key: 'cost', label: 'Cost Price' },
      { key: 'stockQty', label: 'Stock Quantity' },
    ],
  },
  customers: {
    required: ['name'],
    unique: 'email',
    fields: [
      { key: 'name', label: 'Customer Name *' },
      { key: 'email', label: 'Email (Unique)' },
      { key: 'phone', label: 'Phone' },
      { key: 'company', label: 'Company' },
      { key: 'notes', label: 'Notes / Feedback' },
    ],
  },
  expenses: {
    required: ['title', 'amount'],
    unique: 'title',
    fields: [
      { key: 'title', label: 'Expense Title *' },
      { key: 'category', label: 'Category' },
      { key: 'amount', label: 'Amount *' },
      { key: 'expenseDate', label: 'Date (YYYY-MM-DD)' },
      { key: 'notes', label: 'Notes' },
    ],
  },
};

export const DataHubSpreadsheetPanel: React.FC<DataHubSpreadsheetPanelProps> = ({
  data,
  currency: propsCurrency,
  onImportCustomers,
  onImportProducts,
  onImportExpenses,
  onFlash,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<ParsedSpreadsheet | null>(null);
  const [target, setTarget] = useState<'products' | 'customers' | 'expenses'>('products');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [pivotGroup, setPivotGroup] = useState('');
  const [pivotValue, setPivotValue] = useState('');
  const [formulaInput, setFormulaInput] = useState('');
  const [formulaResult, setFormulaResult] = useState<string | null>(null);
  const [tableFilter, setTableFilter] = useState('');
  const [sortCol, setSortCol] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setParseError(null);
    try {
      const sheet = await parseSpreadsheetFile(file);
      if (!sheet.headers.length || !sheet.rows.length) {
        throw new Error('Spreadsheet appears empty (need a header row and at least 1 data row).');
      }
      setParsed(sheet);
      setPivotGroup(sheet.headers[0] ?? '');
      setPivotValue(sheet.headers[1] ?? sheet.headers[0] ?? '');
      // Auto-map obvious column names
      const auto: Record<string, string> = {};
      const cfg = TARGET_FIELDS[target];
      for (const f of cfg.fields) {
        const match = sheet.headers.find((h) =>
          h.toLowerCase().includes(f.key.toLowerCase()) ||
          h.toLowerCase().includes(f.label.split(' ')[0].toLowerCase()),
        );
        if (match) auto[f.key] = match;
      }
      setMapping(auto);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
    }
  };

  const validation = useMemo(() => {
    if (!parsed) return null;
    const cfg = TARGET_FIELDS[target];
    const existing =
      target === 'products'
        ? new Set(data.products.map((p) => p.sku).filter(Boolean))
        : target === 'customers'
          ? new Set(data.customers.map((c) => c.email).filter(Boolean))
          : new Set<string>();
    return validateMappedRows(parsed.rows, mapping, cfg.required, cfg.unique, existing);
  }, [parsed, target, mapping, data.products, data.customers]);

  const pivotRows = useMemo(() => {
    if (!parsed || !pivotGroup || !pivotValue) return [];
    return buildPivotSummary(parsed.rows, pivotGroup, pivotValue);
  }, [parsed, pivotGroup, pivotValue]);

  const previewRows = useMemo(() => {
    if (!parsed) return [];
    const q = tableFilter.trim().toLowerCase();
    let list = q
      ? parsed.rows.filter((r) => Object.values(r).some((v) => v.toLowerCase().includes(q)))
      : [...parsed.rows];
    if (sortCol) {
      list.sort((a, b) => {
        const av = a[sortCol] ?? '';
        const bv = b[sortCol] ?? '';
        const an = parseFloat(av.replace(/[^0-9.-]/g, ''));
        const bn = parseFloat(bv.replace(/[^0-9.-]/g, ''));
        const cmp =
          Number.isFinite(an) && Number.isFinite(bn) ? an - bn : av.localeCompare(bv);
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return list;
  }, [parsed, tableFilter, sortCol, sortDir]);

  const runFormula = () => {
    if (!parsed || !formulaInput.trim()) return;
    const res = evaluateSafeFormula(formulaInput, parsed.headers, previewRows);
    setFormulaResult(
      res.ok ? `${res.label} = ${res.value}` : res.error || 'Invalid formula.',
    );
  };

  const commitImport = () => {
    if (!parsed || !validation || validation.validRows.length === 0) return;
    const now = new Date().toISOString();
    const log: OrgDataImport = {
      id: `imp-${Date.now()}`,
      sourceName: parsed.fileName,
      sourceType: parsed.sourceType,
      targetEntity: target,
      rowCount: parsed.rows.length,
      importedCount: validation.validRows.length,
      duplicateCount: validation.duplicateCount,
      errorCount: validation.errorCount,
      errorsSample: validation.errorsSample,
      status: validation.errorCount > 0 ? 'partial' : 'completed',
      createdAt: now,
    };

    if (target === 'products') {
      const items: OrgProduct[] = validation.validRows.map((r, i) => ({
        id: `imp-prod-${Date.now()}-${i}`,
        sku: r['sku'] || `IMP-${Math.floor(1000 + Math.random() * 9000)}`,
        name: r['name'],
        category: r['category'] || 'General',
        variantLabel: 'Default',
        warehouseName: 'Main Warehouse',
        priceCents: Math.max(0, Math.round((parseFloat((r['price'] || '0').replace(/[^0-9.-]/g, '')) || 0) * 100)),
        costCents: Math.max(0, Math.round((parseFloat((r['cost'] || '0').replace(/[^0-9.-]/g, '')) || 0) * 100)),
        stockQty: Math.max(0, Math.round(parseFloat((r['stockQty'] || '0').replace(/[^0-9.-]/g, '')) || 0)),
        reservedQty: 0,
        damagedQty: 0,
        incomingQty: 0,
        lowStockThreshold: 5,
        reorderQty: 20,
        updatedAt: now,
      }));
      onImportProducts(items, log);
    } else if (target === 'customers') {
      const items: OrgCustomer[] = validation.validRows.map((r, i) => ({
        id: `imp-cust-${Date.now()}-${i}`,
        name: r['name'],
        email: r['email'] || '',
        phone: r['phone'] || '',
        company: r['company'] || '',
        segment: 'Standard',
        preferences: '',
        feedback: r['notes'] || '',
        notes: '',
        createdAt: now,
        updatedAt: now,
      }));
      onImportCustomers(items, log);
    } else {
      const items: OrgExpense[] = validation.validRows.map((r, i) => ({
        id: `imp-exp-${Date.now()}-${i}`,
        title: r['title'],
        category: r['category'] || 'Operations',
        amountCents: Math.max(0, Math.round((parseFloat((r['amount'] || '0').replace(/[^0-9.-]/g, '')) || 0) * 100)),
        taxCents: 0,
        expenseDate: r['expenseDate'] || now.slice(0, 10),
        notes: r['notes'] || '',
        createdAt: now,
      }));
      onImportExpenses(items, log);
    }

    onFlash(`Imported ${validation.validRows.length} ${target} row(s) (${validation.duplicateCount} duplicates skipped).`);
    setParsed(null);
  };

  const handleExportProductsXlsx = async () => {
    const cur = propsCurrency || 'USD';
    const dp = getCurrencyDecimals(cur);
    const res = await exportRowsToXlsx(
      `shadow-products-${new Date().toISOString().slice(0, 10)}.xlsx`,
      'Products',
      ['SKU', 'Name', 'Category', `Price (${cur})`, `Cost (${cur})`, 'Stock', 'Incoming'],
      data.products.map((p) => [
        p.sku,
        p.name,
        p.category,
        minorToMajorUnits(p.priceCents, cur).toFixed(dp),
        minorToMajorUnits(p.costCents, cur).toFixed(dp),
        p.stockQty,
        p.incomingQty,
      ]),
    );
    onFlash(res.message);
  };

  const handleExportOrdersCsv = async () => {
    const fallbackCur = propsCurrency || 'USD';
    const res = await exportRowsToCsv(
      `shadow-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Order #', 'Customer', 'Source', 'Currency', 'Subtotal', 'Tax', 'Total', 'Payment', 'Fulfilment', 'Date'],
      data.orders.map((o) => {
        const ordCur = o.currencyCode || fallbackCur;
        const dp = getCurrencyDecimals(ordCur);
        return [
          o.orderNumber,
          o.customerName,
          o.source,
          ordCur,
          minorToMajorUnits(o.subtotalCents, ordCur).toFixed(dp),
          minorToMajorUnits(o.taxCents, ordCur).toFixed(dp),
          minorToMajorUnits(o.totalCents, ordCur).toFixed(dp),
          o.paymentStatus,
          o.fulfilmentStatus,
          o.createdAt.slice(0, 10),
        ];
      }),
    );
    onFlash(res.message);
  };

  const pivotMax = Math.max(...pivotRows.map((r) => Math.abs(r.sum)), 1);

  return (
    <div className="space-y-4 text-xs">
      {/* Top Import / Export Controls */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold flex items-center gap-1.5">
              <FileSpreadsheet size={15} className="text-emerald-500" />
              Excel (.xlsx) &amp; CSV Intelligence Hub
            </div>
            <p className="text-[11px] text-slate-500">
              Preview rows, map spreadsheet columns, detect duplicates, run pivot summaries, and export verified records without overwriting existing entries.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => void handleFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1.5"
            >
              <Upload size={14} /> Import XLSX / CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExportProductsXlsx()}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Download size={14} /> Export Products .xlsx
            </button>
            <button
              type="button"
              onClick={() => void handleExportOrdersCsv()}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Download size={14} /> Export Orders .csv
            </button>
          </div>
        </div>

        {parseError && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500 flex items-center gap-2">
            <AlertCircle size={14} /> {parseError}
          </div>
        )}
      </div>

      {/* Column Mapping + Preview + Validation */}
      {parsed && (
        <div className="p-4 rounded-xl border border-sky-500/40 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold flex items-center gap-2">
              <Table2 size={15} className="text-sky-500" />
              <span>{parsed.fileName}</span>
              <span className="text-[11px] font-normal text-slate-500">
                {parsed.rows.length} rows · {parsed.headers.length} columns
              </span>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={target}
                onChange={(e) => {
                  setTarget(e.target.value as 'products' | 'customers' | 'expenses');
                  setMapping({});
                }}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                <option value="products">Target: Products</option>
                <option value="customers">Target: Customers</option>
                <option value="expenses">Target: Expenses</option>
              </select>
              <button
                type="button"
                onClick={() => setParsed(null)}
                className="px-2.5 py-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {TARGET_FIELDS[target].fields.map((f) => (
              <label key={f.key} className="space-y-1">
                <span className="text-[11px] font-medium text-slate-500">{f.label}</span>
                <select
                  value={mapping[f.key] ?? ''}
                  onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  className="w-full min-h-[34px] px-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                >
                  <option value="">-- Unmapped --</option>
                  {parsed.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          {validation && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap gap-4">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {validation.validRows.length} valid
                </span>
                <span className="text-amber-600 dark:text-amber-400">
                  {validation.duplicateCount} duplicate(s) skipped
                </span>
                <span className="text-rose-500">
                  {validation.errorCount} validation error(s)
                </span>
              </div>
              <button
                type="button"
                disabled={validation.validRows.length === 0}
                onClick={commitImport}
                className="min-h-[34px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-medium inline-flex items-center gap-1.5"
              >
                <CheckCircle2 size={14} /> Confirm Import
              </button>
            </div>
          )}

          {validation && validation.errorsSample.length > 0 && (
            <div className="text-[11px] text-rose-500 space-y-0.5">
              {validation.errorsSample.slice(0, 5).map((err, i) => (
                <div key={i}>• {err}</div>
              ))}
            </div>
          )}

          {parsed.truncated && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-[11px]">
              Large workbook safety cap applied: displaying and processing the first 10,000 rows.
            </div>
          )}

          {/* Safe Formula Bar + Filter/Sort */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex gap-1.5">
              <input
                value={formulaInput}
                onChange={(e) => setFormulaInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && runFormula()}
                placeholder={`=SUM(${parsed.headers[1] ?? parsed.headers[0] ?? 'amount'})`}
                className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={runFormula}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-[11px] font-medium"
              >
                Calc
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter rows..."
                className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
              />
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-[11px]"
              >
                Print PDF
              </button>
            </div>
          </div>
          {formulaResult && (
            <div className="px-3 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-700 dark:text-sky-300 font-mono text-[11px]">
              {formulaResult}
            </div>
          )}

          {/* Spreadsheet Preview Table */}
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-slate-100 dark:bg-slate-800/80">
                <tr>
                  {parsed.headers.slice(0, 8).map((h) => (
                    <th key={h} className="px-2.5 py-2 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          if (sortCol === h) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                          else {
                            setSortCol(h);
                            setSortDir('asc');
                          }
                        }}
                        className="hover:text-sky-500 inline-flex items-center gap-1"
                      >
                        {h}
                        {sortCol === h ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {previewRows.slice(0, 12).map((row, idx) => (
                  <tr key={idx}>
                    {parsed.headers.slice(0, 8).map((h) => (
                      <td key={h} className="px-2.5 py-1.5 whitespace-nowrap max-w-[160px] truncate">
                        {row[h]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pivot-Style Summary + SVG Bar Chart */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">Pivot Summary</span>
              <select value={pivotGroup} onChange={(e) => setPivotGroup(e.target.value)} className="px-2 py-1 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]">
                {parsed.headers.map((h) => <option key={h} value={h}>Group by: {h}</option>)}
              </select>
              <select value={pivotValue} onChange={(e) => setPivotValue(e.target.value)} className="px-2 py-1 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]">
                {parsed.headers.map((h) => <option key={h} value={h}>Sum column: {h}</option>)}
              </select>
            </div>
            {pivotRows.length > 0 && (
              <svg viewBox="0 0 420 120" className="w-full max-w-lg h-28 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                {pivotRows.slice(0, 6).map((p, i) => {
                  const barW = Math.max(24, Math.floor(380 / Math.min(6, pivotRows.length)) - 12);
                  const x = 16 + i * (barW + 12);
                  const h = Math.max(4, Math.round((Math.abs(p.sum) / pivotMax) * 80));
                  return (
                    <g key={p.group}>
                      <rect x={x} y={92 - h} width={barW} height={h} rx={4} className="fill-sky-500/80" />
                      <text x={x + barW / 2} y={108} textAnchor="middle" className="fill-slate-500 text-[9px]">
                        {p.group.slice(0, 8)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
            <div className="space-y-1.5">
              {pivotRows.slice(0, 8).map((p) => (
                <div key={p.group} className="space-y-0.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="truncate">{p.group} ({p.count} rows)</span>
                    <span className="font-mono-num">Sum: {p.sum} · Avg: {p.avg}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-500 rounded-full"
                      style={{ width: `${Math.max(3, Math.round((Math.abs(p.sum) / pivotMax) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="space-y-2">
        <div className="font-semibold">Import History &amp; Data Freshness</div>
        {data.imports.length === 0 ? (
          <p className="text-slate-500 py-4 text-center border border-dashed border-slate-300 dark:border-slate-800 rounded-xl">
            No spreadsheet imports recorded yet. Upload an .xlsx or .csv file above.
          </p>
        ) : (
          data.imports.map((imp) => (
            <div key={imp.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold">{imp.sourceName} → {imp.targetEntity}</div>
                <div className="text-[11px] text-slate-500">
                  {imp.importedCount}/{imp.rowCount} imported · {imp.duplicateCount} duplicates · {imp.errorCount} errors · {imp.createdAt.slice(0, 16).replace('T', ' ')}
                </div>
              </div>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 uppercase">
                {imp.status}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
