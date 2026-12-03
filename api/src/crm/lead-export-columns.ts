// The lead export's columns and file writing, kept free of the database so it can be tested
// on its own. Phone numbers always stay text: +91 kept, never turned into 9.19E+11.
import ExcelJS from 'exceljs';

export type Cell = string | number | null;

export interface ExportColumn {
  key: string;
  label: string;
  /** In the default set the admin starts from. */
  default: boolean;
  kind?: 'phone' | 'date' | 'datetime' | 'number' | 'long';
}

export const EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'name', label: 'Name', default: true },
  { key: 'phone', label: 'Phone', default: true, kind: 'phone' },
  { key: 'city', label: 'City', default: true },
  { key: 'product', label: 'Product', default: true },
  { key: 'sumpSize', label: 'Sump size (litres)', default: true, kind: 'number' },
  { key: 'source', label: 'Source', default: true },
  { key: 'leadStatus', label: 'Lead status', default: true },
  { key: 'constructionStage', label: 'Construction stage', default: true },
  { key: 'telecaller', label: 'Telecaller', default: true },
  { key: 'salesperson', label: 'Salesperson', default: true },
  { key: 'handedOverAt', label: 'Handed over on', default: true, kind: 'datetime' },
  { key: 'createdAt', label: 'Created on', default: true, kind: 'datetime' },
  { key: 'lastCallAt', label: 'Last call', default: true, kind: 'datetime' },
  { key: 'lastCallOutcome', label: 'Last call outcome', default: true },
  { key: 'nextFollowUpAt', label: 'Next follow-up', default: true, kind: 'datetime' },
  { key: 'latestRemark', label: 'Latest remark', default: true, kind: 'long' },
  { key: 'allRemarks', label: 'All remarks', default: true, kind: 'long' },
  { key: 'callCount', label: 'Calls', default: true, kind: 'number' },
  { key: 'voiceNoteCount', label: 'Voice notes', default: true, kind: 'number' },
  { key: 'closedAt', label: 'Won/lost on', default: true, kind: 'datetime' },
  // Extra columns the admin can tick.
  { key: 'email', label: 'Email', default: false },
  { key: 'sourceDetail', label: 'Source detail', default: false },
  { key: 'handedOverBy', label: 'Handed over by', default: false },
  { key: 'leadNotes', label: 'Lead notes (details field)', default: false, kind: 'long' },
  { key: 'leadId', label: 'Lead ID', default: false },
];

export const EXPORT_COLUMN_KEYS = EXPORT_COLUMNS.map((c) => c.key);
export const DEFAULT_EXPORT_COLUMNS = EXPORT_COLUMNS.filter((c) => c.default).map((c) => c.key);

/** The chosen columns in the catalogue's order (unknown keys dropped; none chosen = the default set). */
export function pickColumns(keys: string[] | undefined): ExportColumn[] {
  const wanted = new Set(keys?.length ? keys : DEFAULT_EXPORT_COLUMNS);
  return EXPORT_COLUMNS.filter((c) => wanted.has(c.key));
}

/** A spreadsheet program would run a cell starting with these as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(c: ExportColumn, v: Cell): string {
  if (v === null || v === '') return '';
  let text = String(v);
  if (c.kind === 'phone') {
    // ="+919791006137": Excel keeps it as text (no 9.19E+11, +91 kept). Only digits, +, spaces
    // and dashes get here, so it can't carry anything else.
    const clean = text.replace(/[^\d+\s-]/g, '');
    return `"=""${clean}"""`;
  }
  if (typeof v === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns: ExportColumn[], rows: Record<string, Cell>[]): Buffer {
  const header = columns.map((c) => csvCell({ ...c, kind: undefined }, c.label)).join(',');
  const lines = rows.map((r) => columns.map((c) => csvCell(c, r[c.key] ?? null)).join(','));
  // BOM so Excel reads UTF-8 (₹, Tamil names) correctly.
  return Buffer.from('﻿' + [header, ...lines].join('\r\n') + '\r\n', 'utf8');
}

/** One worksheet: a bold, frozen header row, filters on, phones as text. */
export function addSheet(wb: ExcelJS.Workbook, name: string, columns: ExportColumn[], rows: Record<string, Cell>[]) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: c.kind === 'long' ? 60 : c.kind === 'phone' ? 18 : c.kind === 'datetime' ? 22 : Math.max(12, c.label.length + 4),
    // Text format on the phone column, so a number typed in later stays text too.
    style: c.kind === 'phone' ? { numFmt: '@' } : c.kind === 'long' ? { alignment: { wrapText: true, vertical: 'top' } } : {},
  }));
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.eachCell((cell) => (cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEFD' } }));
  for (const r of rows) {
    // Strings stay strings (ExcelJS writes them as text cells), so phones keep their +91.
    ws.addRow(Object.fromEntries(columns.map((c) => [c.key, c.kind === 'phone' && r[c.key] !== null ? String(r[c.key]) : (r[c.key] ?? null)])));
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

/** A workbook of several sheets (e.g. the visits, the per-person summary and the day-by-day grid). */
export async function toXlsxSheets(sheets: { name: string; columns: ExportColumn[]; rows: Record<string, Cell>[] }[], title: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const sheet of sheets) addSheet(wb, sheet.name, sheet.columns, sheet.rows);
  wb.title = title;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toXlsx(columns: ExportColumn[], rows: Record<string, Cell>[], title: string): Promise<Buffer> {
  return toXlsxSheets([{ name: 'Leads', columns, rows }], title);
}
