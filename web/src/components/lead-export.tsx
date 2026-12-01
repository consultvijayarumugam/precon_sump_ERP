"use client";

import { Download, X } from "lucide-react";
import { useState } from "react";
import { buttonSmClass, ErrorText, panelClass, secondaryButtonSmClass } from "@/components/ui";
import { apiDownloadPost } from "@/lib/api";
import { defaultColumns, exportBody, exportLabel, type ExportColumn, type ExportFormat, type ExportMode } from "@/lib/lead-export";
import { useApi } from "@/lib/use-api";

/**
 * Admin lead export (leads.export): everything matching the current filters, or only the
 * ticked rows; pick columns and Excel or CSV. The button says how many leads it will hold.
 * Every export is recorded in the admin's account history.
 */
export function LeadExportPanel({
  filters,
  matching,
  selected,
  onClearSelection,
  onClose,
}: {
  filters: Record<string, string | undefined>;
  /** How many leads the current filters match. */
  matching: number | undefined;
  selected: string[];
  onClearSelection: () => void;
  onClose: () => void;
}) {
  const catalog = useApi<{ columns: ExportColumn[]; maxRows: number }>("/lead-exports/columns");
  const [picked, setMode] = useState<ExportMode>(selected.length ? "selected" : "filters");
  // Nothing ticked any more: it follows the filters.
  const mode: ExportMode = picked === "selected" && !selected.length ? "filters" : picked;
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  const [columns, setColumns] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);


  const count = mode === "selected" ? selected.length : (matching ?? 0);
  const tooMany = catalog.data ? count > catalog.data.maxRows : false;
  // Until the admin changes them, the server's default set.
  const chosen = columns ?? (catalog.data ? defaultColumns(catalog.data.columns) : []);

  function toggle(key: string) {
    setColumns(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);
  }

  async function download() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await apiDownloadPost("/lead-exports", exportBody({ mode, filters, ids: selected, columns: chosen, format }), `precon-leads.${format}`);
      setDone(`Downloaded ${count} lead${count === 1 ? "" : "s"}. This export is recorded in your account history.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${panelClass} mb-4 space-y-4 p-4`} aria-labelledby="export-heading">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="export-heading" className="text-base font-semibold">
            Export leads
          </h2>
          <p className="text-sm text-neutral-500">Excel or CSV. Phone numbers stay as text (+91 kept). Every export is logged.</p>
        </div>
        <button type="button" onClick={onClose} className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800" aria-label="Close export">
          <X className="size-4" aria-hidden />
        </button>
      </div>

      <fieldset className="space-y-1.5 text-sm">
        <legend className="mb-1 font-medium">Which leads</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="export-mode" checked={mode === "filters"} onChange={() => setMode("filters")} />
          All {matching ?? "…"} lead{matching === 1 ? "" : "s"} matching the current filters
        </label>
        <label className={`flex items-center gap-2 ${selected.length ? "" : "text-neutral-400"}`}>
          <input type="radio" name="export-mode" checked={mode === "selected"} onChange={() => setMode("selected")} disabled={!selected.length} />
          Only the {selected.length} ticked row{selected.length === 1 ? "" : "s"}
          {selected.length > 0 ? (
            <button type="button" onClick={onClearSelection} className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
              Clear ticks
            </button>
          ) : (
            <span className="text-xs">(tick rows in the list below)</span>
          )}
        </label>
      </fieldset>

      <fieldset className="text-sm">
        <legend className="mb-1 flex flex-wrap items-center gap-3 font-medium">
          Columns ({chosen.length})
          {catalog.data && (
            <span className="flex gap-2 text-xs font-semibold">
              <button type="button" className="text-brand-700 hover:underline dark:text-brand-300" onClick={() => setColumns(defaultColumns(catalog.data!.columns))}>
                Default set
              </button>
              <button type="button" className="text-brand-700 hover:underline dark:text-brand-300" onClick={() => setColumns(catalog.data!.columns.map((c) => c.key))}>
                All
              </button>
              <button type="button" className="text-brand-700 hover:underline dark:text-brand-300" onClick={() => setColumns([])}>
                None
              </button>
            </span>
          )}
        </legend>
        <ErrorText error={catalog.error} />
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-4">
          {catalog.data?.columns.map((c) => (
            <label key={c.key} className="flex items-center gap-2">
              <input type="checkbox" checked={chosen.includes(c.key)} onChange={() => toggle(c.key)} />
              {c.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-wrap items-center gap-4 text-sm">
        <legend className="mb-1 font-medium">Format</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="export-format" checked={format === "xlsx"} onChange={() => setFormat("xlsx")} /> Excel (.xlsx)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="export-format" checked={format === "csv"} onChange={() => setFormat("csv")} /> CSV
        </label>
      </fieldset>

      {tooMany && <p className="text-sm text-amber-700 dark:text-amber-400">One export holds up to {catalog.data?.maxRows} leads; narrow the filters and export in parts.</p>}
      <ErrorText error={error} />
      {done && <p className="text-sm text-emerald-700 dark:text-emerald-400">{done}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonSmClass} onClick={download} disabled={busy || count === 0 || chosen.length === 0 || tooMany}>
          <Download className="size-4" aria-hidden /> {busy ? "Preparing…" : `${exportLabel(count)} (${format === "xlsx" ? "Excel" : "CSV"})`}
        </button>
        <button type="button" className={secondaryButtonSmClass} onClick={onClose}>
          Close
        </button>
      </div>
    </section>
  );
}
