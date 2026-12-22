import ExcelJS from 'exceljs';
import { saveBlobToDevice } from './deviceDownload.ts';

export const MAX_SPREADSHEET_BYTES = 15 * 1024 * 1024;
export const MAX_SPREADSHEET_ROWS = 10_000;

export interface ParsedSpreadsheet {
  fileName: string;
  sourceType: 'csv' | 'xlsx';
  headers: string[];
  rows: Array<Record<string, string>>;
  sheetName: string;
  truncated?: boolean;
}

export function parseCsvText(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const lines: string[][] = [];
  let current = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(current.trim());
      current = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(current.trim());
      if (row.some((c) => c.length > 0)) lines.push(row);
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }
  row.push(current.trim());
  if (row.some((c) => c.length > 0)) lines.push(row);

  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = lines[0].map((h, i) => h || `Column ${i + 1}`);
  const rows = lines.slice(1).map((cols) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => {
      rec[h] = cols[i] ?? '';
    });
    return rec;
  });
  return { headers, rows };
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSpreadsheet> {
  if (file.size > MAX_SPREADSHEET_BYTES) {
    throw new Error(`Spreadsheet exceeds the ${MAX_SPREADSHEET_BYTES / (1024 * 1024)} MB safety limit.`);
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || file.type === 'text/csv') {
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    const truncated = rows.length > MAX_SPREADSHEET_ROWS;
    return {
      fileName: file.name,
      sourceType: 'csv',
      headers,
      rows: truncated ? rows.slice(0, MAX_SPREADSHEET_ROWS) : rows,
      sheetName: 'CSV',
      truncated,
    };
  }

  const arrayBuffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('The Excel workbook contains no readable worksheets.');
  }

  const headers: string[] = [];
  const rows: Array<Record<string, string>> = [];

  sheet.eachRow((excelRow, rowNumber) => {
    const values = excelRow.values as Array<unknown>;
    if (rowNumber === 1) {
      for (let i = 1; i < values.length; i++) {
        headers.push(String(values[i] ?? `Column ${i}`).trim() || `Column ${i}`);
      }
      return;
    }
    if (headers.length === 0) return;
    const rec: Record<string, string> = {};
    let nonEmpty = false;
    headers.forEach((h, idx) => {
      const raw = values[idx + 1];
      let str = '';
      if (raw !== null && raw !== undefined) {
        if (typeof raw === 'object' && 'result' in (raw as Record<string, unknown>)) {
          str = String((raw as { result: unknown }).result ?? '');
        } else if (typeof raw === 'object' && 'text' in (raw as Record<string, unknown>)) {
          str = String((raw as { text: unknown }).text ?? '');
        } else if (raw instanceof Date) {
          str = raw.toISOString().slice(0, 10);
        } else {
          str = String(raw);
        }
      }
      str = str.trim();
      if (str) nonEmpty = true;
      rec[h] = str;
    });
    if (nonEmpty) rows.push(rec);
  });

  const truncated = rows.length > MAX_SPREADSHEET_ROWS;
  return {
    fileName: file.name,
    sourceType: 'xlsx',
    headers,
    rows: truncated ? rows.slice(0, MAX_SPREADSHEET_ROWS) : rows,
    sheetName: sheet.name,
    truncated,
  };
}

export interface ValidationReport {
  validRows: Array<Record<string, string>>;
  duplicateCount: number;
  errorCount: number;
  errorsSample: string[];
}

export function validateMappedRows(
  rows: Array<Record<string, string>>,
  mapping: Record<string, string>,
  requiredSystemFields: string[],
  uniqueSystemField: string,
  existingKeys: Set<string>,
): ValidationReport {
  const validRows: Array<Record<string, string>> = [];
  const seenKeys = new Set<string>(Array.from(existingKeys).map((k) => k.toLowerCase()));
  let duplicateCount = 0;
  let errorCount = 0;
  const errorsSample: string[] = [];

  rows.forEach((row, idx) => {
    const mapped: Record<string, string> = {};
    for (const [sysField, srcCol] of Object.entries(mapping)) {
      if (srcCol) mapped[sysField] = (row[srcCol] ?? '').trim();
    }

    const missing = requiredSystemFields.filter((f) => !mapped[f]);
    if (missing.length > 0) {
      errorCount += 1;
      if (errorsSample.length < 10) {
        errorsSample.push(`Row ${idx + 2}: missing required field(s) ${missing.join(', ')}`);
      }
      return;
    }

    const uniqVal = (mapped[uniqueSystemField] ?? '').toLowerCase();
    if (uniqVal && seenKeys.has(uniqVal)) {
      duplicateCount += 1;
      return;
    }
    if (uniqVal) seenKeys.add(uniqVal);
    validRows.push(mapped);
  });

  return { validRows, duplicateCount, errorCount, errorsSample };
}

export function buildPivotSummary(
  rows: Array<Record<string, string>>,
  groupByColumn: string,
  numericColumn: string,
): Array<{ group: string; count: number; sum: number; avg: number }> {
  const map = new Map<string, { count: number; sum: number }>();
  for (const row of rows) {
    const group = row[groupByColumn] || '(Blank)';
    const num = parseFloat((row[numericColumn] ?? '').replace(/[^0-9.-]/g, ''));
    const cur = map.get(group) ?? { count: 0, sum: 0 };
    cur.count += 1;
    if (Number.isFinite(num)) cur.sum += num;
    map.set(group, cur);
  }
  return Array.from(map.entries())
    .map(([group, v]) => ({
      group,
      count: v.count,
      sum: Number(v.sum.toFixed(2)),
      avg: v.count > 0 ? Number((v.sum / v.count).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.sum - a.sum)
    .slice(0, 20);
}

export async function exportRowsToXlsx(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(sheetName.slice(0, 31) || 'Report');
  sheet.addRow(headers);
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  for (const r of rows) {
    sheet.addRow(r);
  }
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return saveBlobToDevice(blob, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`, true);
}

export async function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>,
) {
  const escape = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers, ...rows].map((r) => r.map(escape).join(',')).join('\n');
  return saveBlobToDevice(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    filename.endsWith('.csv') ? filename : `${filename}.csv`,
    true,
  );
}

/**
 * Safe deterministic formula evaluator (no eval / Function).
 * Supports: =SUM(column), =AVG(column), =MIN(column), =MAX(column), =COUNT(column).
 */
export function evaluateSafeFormula(
  expression: string,
  headers: string[],
  rows: Array<Record<string, string>>,
): { ok: boolean; label: string; value: number | null; error?: string } {
  const trimmed = expression.trim();
  const match = /^=\s*(SUM|AVG|AVERAGE|MIN|MAX|COUNT)\s*\(\s*([^()]+?)\s*\)\s*$/i.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      label: trimmed,
      value: null,
      error: 'Supported formulas: =SUM(col), =AVG(col), =MIN(col), =MAX(col), =COUNT(col)',
    };
  }

  const fn = match[1].toUpperCase();
  const requestedCol = match[2].trim();
  const col = headers.find((h) => h.toLowerCase() === requestedCol.toLowerCase());
  if (!col) {
    return {
      ok: false,
      label: `${fn}(${requestedCol})`,
      value: null,
      error: `Column "${requestedCol}" not found.`,
    };
  }

  if (fn === 'COUNT') {
    const count = rows.filter((r) => (r[col] ?? '').trim().length > 0).length;
    return { ok: true, label: `COUNT(${col})`, value: count };
  }

  const nums = rows
    .map((r) => parseFloat((r[col] ?? '').replace(/[^0-9.-]/g, '')))
    .filter((n) => Number.isFinite(n));

  if (nums.length === 0) {
    return {
      ok: false,
      label: `${fn}(${col})`,
      value: null,
      error: `Column "${col}" has no numeric values.`,
    };
  }

  let value = 0;
  if (fn === 'SUM') value = nums.reduce((s, n) => s + n, 0);
  else if (fn === 'AVG' || fn === 'AVERAGE') value = nums.reduce((s, n) => s + n, 0) / nums.length;
  else if (fn === 'MIN') value = Math.min(...nums);
  else if (fn === 'MAX') value = Math.max(...nums);

  return {
    ok: true,
    label: `${fn === 'AVERAGE' ? 'AVG' : fn}(${col})`,
    value: Number(value.toFixed(2)),
  };
}
