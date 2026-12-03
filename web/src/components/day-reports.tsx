"use client";

import { Check, ChevronDown, FileSpreadsheet, FileText, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorText, secondaryButtonSmClass } from "@/components/ui";
import { apiDownloadPost } from "@/lib/api";
import { dayHead, heatLevel, peopleLabel, togglePerson } from "@/lib/day-reports";

// Shared pieces of the admin day-by-day reports (site visits, talk-time).

// Dark text on every shade, so the busiest cells stay readable (light and dark themes).
const SHADE = [0, 12, 24, 38, 55];

/** A multi-select of people: a button that opens a checklist, with "All" to clear. */
export function PeopleFilter({
  people,
  value,
  onChange,
  allLabel,
  label,
}: {
  people: { id: string; fullName: string; hint?: string }[];
  value: string[];
  onChange: (ids: string[]) => void;
  allLabel: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="relative" ref={box}>
      <span className="mb-1 block text-xs font-medium text-[var(--ps-ink-3)]">{label}</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex min-w-48 items-center justify-between gap-2 rounded-lg border border-[var(--ps-line)] bg-[var(--ps-card)] px-3 py-1.5 text-sm text-[var(--ps-ink)]"
      >
        <span className="truncate">{peopleLabel(value, people, allLabel)}</span>
        <ChevronDown className="size-4 text-[var(--ps-ink-3)]" aria-hidden />
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label={label}
          className="absolute z-30 mt-1 max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-[var(--ps-line)] bg-[var(--ps-card)] p-1 shadow-lg"
        >
          <button
            type="button"
            role="option"
            aria-selected={value.length === 0}
            onClick={() => onChange([])}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-[var(--ps-ink)] hover:bg-[var(--ps-tint-50)]"
          >
            <span className="grid size-4 place-items-center">{value.length === 0 && <Check className="size-4 text-[var(--ps-blue-600)]" aria-hidden />}</span>
            {allLabel}
          </button>
          {people.map((p) => {
            const on = value.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => onChange(togglePerson(value, p.id))}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-[var(--ps-ink)] hover:bg-[var(--ps-tint-50)]"
              >
                <span
                  className={`grid size-4 shrink-0 place-items-center rounded border ${on ? "border-[var(--ps-blue-600)] bg-[var(--ps-blue-600)] text-white" : "border-[var(--ps-line)]"}`}
                >
                  {on && <Check className="size-3" aria-hidden />}
                </span>
                <span className="flex-1 truncate">{p.fullName}</span>
                {p.hint && <span className="text-xs text-[var(--ps-ink-3)]">{p.hint}</span>}
              </button>
            );
          })}
          {people.length === 0 && <p className="px-2.5 py-2 text-sm text-[var(--ps-ink-3)]">Nobody to pick.</p>}
        </div>
      )}
    </div>
  );
}

export interface GridRow {
  id: string;
  label: ReactNode;
  /** One per day: what to show, and the number that sets the shade. */
  cells: { text: string; value: number; title?: string; pending?: boolean }[];
  /** Under the name (e.g. a role or a sync warning). */
  sub?: ReactNode;
  total: string;
}

/**
 * Person x day: one column per day, a total per person on the right and per day at the
 * bottom. A zero is shown as a zero, so a missed day stands out. Click a cell for that day.
 */
export function DayGrid({
  days,
  rows,
  dayTotals,
  grandTotal,
  onCell,
  corner,
  cellLabel,
  heat = true,
}: {
  days: string[];
  rows: GridRow[];
  dayTotals: string[];
  grandTotal: string;
  onCell: (rowId: string, day: string) => void;
  corner: string;
  /** For screen readers: "Ravi, 3 Dec: 4 visits". */
  cellLabel: (row: GridRow, day: string, text: string) => string;
  /** Shade cells by size (off for times of day, which aren't amounts). */
  heat?: boolean;
}) {
  const max = Math.max(0, ...rows.flatMap((r) => r.cells.map((c) => c.value)));
  const sticky = "sticky left-0 z-10 bg-[var(--ps-card)]";
  return (
    <div className="relative -mx-1 overflow-x-auto px-1 pb-1">
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th scope="col" className={`${sticky} min-w-40 border-b border-[var(--ps-line)] px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ps-ink-3)]`}>
              {corner}
            </th>
            {days.map((d) => {
              const h = dayHead(d);
              return (
                <th key={d} scope="col" className={`min-w-14 border-b border-[var(--ps-line)] px-1 py-1.5 text-center text-[11px] font-medium ${h.sunday ? "text-red-600 dark:text-red-400" : "text-[var(--ps-ink-3)]"}`}>
                  <span className="block">{h.weekday}</span>
                  <span className="block font-semibold text-[var(--ps-ink-2)]">{h.date}</span>
                </th>
              );
            })}
            <th scope="col" className="border-b border-l border-[var(--ps-line)] px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ps-ink-3)]">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row" className={`${sticky} border-b border-[var(--ps-line)] px-3 py-1.5 text-left font-medium text-[var(--ps-ink)]`}>
                {r.label}
                {r.sub && <span className="block text-[11px] font-normal text-[var(--ps-ink-3)]">{r.sub}</span>}
              </th>
              {r.cells.map((c, i) => {
                const level = heat ? heatLevel(c.value, max) : 0;
                return (
                  <td key={days[i]} className="border-b border-[var(--ps-line)] p-0.5 text-center">
                    <button
                      type="button"
                      onClick={() => onCell(r.id, days[i])}
                      title={c.title}
                      aria-label={cellLabel(r, days[i], c.text)}
                      className={`w-full rounded-md px-1.5 py-1.5 text-xs tabular-nums outline-offset-1 hover:ring-2 hover:ring-[var(--ps-blue-600)] focus-visible:ring-2 focus-visible:ring-[var(--ps-blue-600)] ${
                        level === 0 ? (heat || c.text === "–" ? "text-[var(--ps-ink-3)]" : "text-[var(--ps-ink-2)]") : "font-semibold text-[var(--ps-ink)]"
                      } ${c.pending ? "italic" : ""}`}
                      style={level ? { backgroundColor: `color-mix(in srgb, var(--ps-mark) ${SHADE[level]}%, transparent)` } : undefined}
                    >
                      {c.text}
                      {c.pending && <span aria-hidden>*</span>}
                    </button>
                  </td>
                );
              })}
              <td className="border-b border-l border-[var(--ps-line)] px-3 py-1.5 text-right font-semibold tabular-nums text-[var(--ps-ink)]">{r.total}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={`${sticky} px-3 py-2 text-left font-semibold text-[var(--ps-ink)]`}>
              Total per day
            </th>
            {dayTotals.map((t, i) => (
              <td key={days[i]} className="px-1 py-2 text-center text-xs font-semibold tabular-nums text-[var(--ps-ink)]">
                {t}
              </td>
            ))}
            <td className="border-l border-[var(--ps-line)] px-3 py-2 text-right font-bold tabular-nums text-[var(--ps-ink)]">{grandTotal}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * Excel (every table as a sheet) or CSV (one table, picked here). Admin only (reports.export);
 * the server records each download in the admin's account history.
 */
export function ExportButtons({
  path,
  body,
  tables,
  fallbackName,
}: {
  path: string;
  body: Record<string, unknown>;
  tables: { key: string; label: string }[];
  fallbackName: string;
}) {
  const [table, setTable] = useState(tables[0].key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function download(format: "xlsx" | "csv") {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await apiDownloadPost(path, { ...body, format, ...(format === "csv" ? { table } : {}) }, `${fallbackName}.${format}`);
      setDone("Downloaded. This export is recorded in your account history.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={secondaryButtonSmClass} onClick={() => download("xlsx")} disabled={busy} title={`Excel: ${tables.map((t) => t.label).join(", ")} as sheets`}>
          <FileSpreadsheet className="size-4" aria-hidden /> Excel
        </button>
        <span className="inline-flex items-center overflow-hidden rounded-lg border border-[var(--ps-line)]">
          <label className="sr-only" htmlFor={`${fallbackName}-csv-table`}>
            Table for CSV
          </label>
          <select
            id={`${fallbackName}-csv-table`}
            value={table}
            onChange={(e) => setTable(e.target.value)}
            className="bg-[var(--ps-card)] py-1 pl-2 pr-1 text-xs text-[var(--ps-ink-2)]"
          >
            {tables.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => download("csv")} disabled={busy} className="inline-flex items-center gap-1 border-l border-[var(--ps-line)] px-2.5 py-1 text-sm font-medium text-[var(--ps-ink)] hover:bg-[var(--ps-tint-50)] disabled:opacity-50">
            <FileText className="size-4" aria-hidden /> CSV
          </button>
        </span>
      </div>
      <ErrorText error={error} />
      {done && <p className="text-xs text-emerald-700 dark:text-emerald-400" role="status">{done}</p>}
    </div>
  );
}

/** A dialog over the page for one cell's details (one person's visits or calls on one day). */
export function DetailDialog({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border border-[var(--ps-line)] bg-[var(--ps-card)] p-4 shadow-xl outline-none sm:max-w-2xl sm:rounded-2xl sm:p-5"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--ps-ink)]">{title}</h2>
            {subtitle && <p className="text-xs text-[var(--ps-ink-3)]">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-[var(--ps-ink-3)] hover:bg-[var(--ps-tint-50)]" aria-label="Close">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
