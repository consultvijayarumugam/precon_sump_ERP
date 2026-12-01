// Admin lead export (POST /lead-exports): what to send and how to describe it. Pure, so it's tested.

export type ExportFormat = "xlsx" | "csv";
export type ExportMode = "filters" | "selected";

export interface ExportColumn {
  key: string;
  label: string;
  default: boolean;
}

/** The Leads list filters the export follows (the same names as GET /leads). */
export const EXPORT_FILTER_KEYS = ["status", "stageId", "constructionStageId", "source", "productInterest", "assignedToId", "search", "createdFrom", "createdTo"] as const;

/** The request body: ticked rows win over the filters; empty filters are left out. */
export function exportBody(opts: {
  mode: ExportMode;
  filters: Partial<Record<(typeof EXPORT_FILTER_KEYS)[number], string | undefined>>;
  ids: string[];
  columns: string[];
  format: ExportFormat;
}) {
  const body: Record<string, unknown> = { format: opts.format, columns: opts.columns };
  if (opts.mode === "selected") return { ...body, ids: opts.ids };
  for (const k of EXPORT_FILTER_KEYS) {
    const v = opts.filters[k];
    if (v) body[k] = v;
  }
  return body;
}

/** "Export 137 leads" / "Export 1 lead". */
export const exportLabel = (n: number) => `Export ${n} lead${n === 1 ? "" : "s"}`;

/** The columns to start from: the server's default set. */
export const defaultColumns = (columns: ExportColumn[]) => columns.filter((c) => c.default).map((c) => c.key);
