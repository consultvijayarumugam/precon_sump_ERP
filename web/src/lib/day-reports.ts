// The admin day-by-day reports: site visits per salesperson and talk-time per caller.
// Types for what the API sends, and the small rules the pages use (kept here so they're tested).

/** GET /site-visits/report */
export interface VisitReport {
  from: string;
  to: string;
  days: string[];
  people: {
    id: string;
    fullName: string;
    total: number;
    withGps: number;
    distinctLeads: number;
    firstCheckInAt: string | null;
    lastCheckInAt: string | null;
    byDay: number[];
  }[];
  dayTotals: number[];
  total: number;
  withGps: number;
  distinctLeads: number;
  salespeople: { id: string; fullName: string }[];
}

export type CallerRole = "telecaller" | "sales" | "other";
export type SyncFlag = "tracking_off" | "never" | "not_today";

export interface TalkStats {
  calls: number;
  connected: number;
  talkSeconds: number;
  avgConnectedSeconds: number | null;
  firstCallAt: string | null;
  lastCallAt: string | null;
}

/** GET /talk-time */
export interface TalkReport {
  from: string;
  to: string;
  today: string;
  days: string[];
  people: {
    id: string;
    fullName: string;
    role: CallerRole;
    lastSyncAt: string | null;
    flag: SyncFlag | null;
    flagText: string | null;
    totals: TalkStats;
    byDay: TalkStats[];
    pendingByDay: boolean[];
  }[];
  dayTotals: TalkStats[];
  totals: TalkStats;
  options: { id: string; fullName: string; role: CallerRole }[];
}

/** GET /talk-time/calls */
export interface TalkDayCalls {
  person: { id: string; fullName: string };
  date: string;
  calls: {
    id: string;
    startedAt: string;
    direction: "OUTGOING" | "INCOMING" | "MISSED" | "REJECTED";
    durationSeconds: number;
    phone: string;
    lead: { id: string; name: string | null; phone: string } | null;
    outcome: string | null;
    outcomeText: string | null;
    note: string | null;
  }[];
}

export const ROLE_LABELS: Record<CallerRole, string> = { telecaller: "Telecaller", sales: "Sales", other: "Other" };
export const DIRECTION_LABELS: Record<TalkDayCalls["calls"][number]["direction"], string> = {
  OUTGOING: "Outgoing",
  INCOMING: "Incoming",
  MISSED: "Missed",
  REJECTED: "Rejected",
};
export const FLAG_SHORT: Record<SyncFlag, string> = {
  tracking_off: "Tracking looks off",
  never: "Never synced",
  not_today: "Not synced today",
};

const IST = "Asia/Kolkata";
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

/** "9:05 am" in India time ("–" when none). */
export const istTime = (iso: string | null | undefined) => (iso ? timeFmt.format(new Date(iso)) : "–");
/** "3 Dec, 9:05 am" in India time. */
export const istDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : "–");

/** A grid column header for a YYYY-MM-DD day: { weekday: "Wed", date: "3 Dec" }. */
export function dayHead(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  return {
    weekday: new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short" }).format(d),
    date: new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }).format(d),
    sunday: d.getUTCDay() === 0,
  };
}

/** "3 Dec 2026 (Wed)" for a drill-down title. */
export const dayTitle = (day: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${day}T00:00:00Z`));

/** How strong a grid cell's shade is: 0 for zero, then 1-4 in quarters of the busiest cell. */
export function heatLevel(value: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4))) as 1 | 2 | 3 | 4;
}

/** Tick or untick one person in a multi-select. */
export const togglePerson = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

/** "All salespeople", "Ravi", "Ravi + 2 more". */
export function peopleLabel(ids: string[], people: { id: string; fullName: string }[], all: string): string {
  if (ids.length === 0) return all;
  const names = ids.map((id) => people.find((p) => p.id === id)?.fullName ?? "Someone");
  return names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`;
}

/** Talk-time in a cell or total: a zero is a zero ("0m"), never a blank. */
export function talkCell(seconds: number): string {
  if (seconds <= 0) return "0m";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** Comma-separated ids for a query string, or undefined for "everyone". */
export const idsParam = (ids: string[]) => (ids.length ? ids.join(",") : undefined);

/** What the talk-time grid shows in each cell (one metric at a time; the export has them all). */
export const TALK_METRICS = [
  { key: "talk", label: "Talk-time" },
  { key: "calls", label: "Calls" },
  { key: "connected", label: "Connected" },
  { key: "avg", label: "Avg per connected" },
  { key: "first", label: "First call" },
  { key: "last", label: "Last call" },
] as const;
export type TalkMetric = (typeof TALK_METRICS)[number]["key"];

/** One cell (or total) of the talk-time grid: the text, and the amount that sets its shade. */
export function talkMetric(s: TalkStats, metric: TalkMetric): { text: string; value: number } {
  switch (metric) {
    case "talk":
      return { text: talkCell(s.talkSeconds), value: s.talkSeconds };
    case "calls":
      return { text: String(s.calls), value: s.calls };
    case "connected":
      return { text: String(s.connected), value: s.connected };
    case "avg":
      return { text: s.avgConnectedSeconds === null ? "–" : talkCell(s.avgConnectedSeconds), value: s.avgConnectedSeconds ?? 0 };
    case "first":
      return { text: istTime(s.firstCallAt), value: 0 };
    case "last":
      return { text: istTime(s.lastCallAt), value: 0 };
  }
}

/** The hover text on a talk-time cell: everything for that person and day. */
export function talkTitle(s: TalkStats, pending: boolean): string {
  const parts = [
    `${talkCell(s.talkSeconds)} talk`,
    `${s.calls} call${s.calls === 1 ? "" : "s"}, ${s.connected} connected`,
    s.avgConnectedSeconds !== null ? `avg ${talkCell(s.avgConnectedSeconds)} per connected call` : null,
    s.firstCallAt ? `first ${istTime(s.firstCallAt)}, last ${istTime(s.lastCallAt)}` : null,
    pending ? "phone has not synced since this day began, so calls may still be missing" : null,
  ];
  return parts.filter(Boolean).join(" · ");
}
