// Date ranges for filters and dashboards: presets (Today ... All time) and custom from/to.

/** YYYY-MM-DD of a date in local time. */
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The India wall-clock time as a local Date (its year/month/day/hours read as India's), so
 * "Today" and "This week" are India's days whatever time zone the browser is in.
 */
export function indiaNow(at = new Date()): Date {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return new Date(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
}

/** Today's date in India, YYYY-MM-DD. */
export const indiaToday = (at = new Date()) => dayKey(indiaNow(at));

/** A chosen period: both ends are calendar days (YYYY-MM-DD, inclusive); none = all time. */
export interface DateRange {
  preset: PresetKey | "custom";
  from?: string;
  to?: string;
}

export const PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last7", label: "Last 7 days" },
  { key: "last15", label: "Last 15 days" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "lastMonth", label: "Last month" },
  { key: "year", label: "This year" },
  { key: "all", label: "All time" },
] as const;
export type PresetKey = (typeof PRESETS)[number]["key"];

/** The presets the dashboards offer (a dashboard always covers some period). */
export const DASHBOARD_PRESETS: PresetKey[] = ["today", "week", "month", "lastMonth"];

/** What a filter offers when it doesn't say (Yesterday only where a page asks for it). */
export const DEFAULT_PRESETS: PresetKey[] = ["today", "week", "month", "lastMonth", "year", "all"];

/** The day-by-day reports (site visits, talk-time): recent days, no open-ended ranges. */
export const DAY_REPORT_PRESETS: PresetKey[] = ["today", "yesterday", "week", "month", "lastMonth"];

/** The Calls page: recent days, counted back from today (India time). */
export const CALLS_PRESETS: PresetKey[] = ["today", "yesterday", "last7", "last15", "month"];

export const ALL_TIME: DateRange = { preset: "all" };

/** The days a preset covers, in India time (weeks start on Monday). */
export function presetRange(key: PresetKey, now = indiaNow()): DateRange {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = (date: Date) => dayKey(date);
  switch (key) {
    case "today":
      return { preset: key, from: d(now), to: d(now) };
    case "yesterday": {
      const y1 = new Date(y, m, now.getDate() - 1);
      return { preset: key, from: d(y1), to: d(y1) };
    }
    case "last7":
    case "last15": {
      const start = new Date(y, m, now.getDate() - (key === "last7" ? 6 : 14));
      return { preset: key, from: d(start), to: d(now) };
    }
    case "week": {
      const monday = new Date(y, m, now.getDate() - ((now.getDay() + 6) % 7));
      return { preset: key, from: d(monday), to: d(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)) };
    }
    case "month":
      return { preset: key, from: d(new Date(y, m, 1)), to: d(new Date(y, m + 1, 0)) };
    case "lastMonth":
      return { preset: key, from: d(new Date(y, m - 1, 1)), to: d(new Date(y, m, 0)) };
    case "year":
      return { preset: key, from: d(new Date(y, 0, 1)), to: d(new Date(y, 11, 31)) };
    default:
      return ALL_TIME;
  }
}

/** A range kept in the URL (?period=month or ?period=custom&from=..&to=..) back as a DateRange. */
export function rangeFromParams(period: string | null, from: string | null, to: string | null, fallback: DateRange = ALL_TIME): DateRange {
  if (period === "custom" && (from || to)) return { preset: "custom", from: from || undefined, to: to || undefined };
  const preset = PRESETS.find((p) => p.key === period);
  return preset ? presetRange(preset.key) : fallback;
}

const short = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const full = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const asDate = (k: string) => new Date(`${k}T00:00:00`);

/** "This month (1 Oct - 31 Oct 2026)", "1 Sep - 30 Sep 2026", "From 1 Sep 2026", "All time". */
export function rangeLabel(r: DateRange): string {
  const span =
    r.from && r.to
      ? r.from === r.to
        ? full.format(asDate(r.from))
        : `${(r.from.slice(0, 4) === r.to.slice(0, 4) ? short : full).format(asDate(r.from))} - ${full.format(asDate(r.to))}`
      : r.from
        ? `From ${full.format(asDate(r.from))}`
        : r.to
          ? `Up to ${full.format(asDate(r.to))}`
          : "";
  if (r.preset === "all" || !span) return "All time";
  if (r.preset === "custom") return span;
  return `${PRESETS.find((p) => p.key === r.preset)?.label} (${span})`;
}
