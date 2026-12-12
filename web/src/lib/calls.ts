// The Calls page and the Live board: shapes from the API and rules that don't need a browser (tested).

import type { CallerRole } from "./day-reports.ts";

export type CallResult = "answered" | "not_answered" | "missed" | "rejected";
export type CallDirection = "inbound" | "outbound";

export const RESULT_LABELS: Record<CallResult, string> = { answered: "Answered", not_answered: "Not answered", missed: "Missed", rejected: "Rejected" };
export const DIRECTION_LABELS: Record<CallDirection, string> = { inbound: "Inbound", outbound: "Outbound" };

export interface CallStats {
  calls: number;
  answered: number;
  inbound: number;
  outbound: number;
  missed: number;
  talkSeconds: number;
  answeredPct: number | null;
  avgTalkSeconds: number | null;
}

export interface PersonOption {
  id: string;
  fullName: string;
  role: CallerRole;
}

interface Scoped {
  from: string;
  to: string;
  seesAll: boolean;
  options: PersonOption[];
}

export interface CallsOverview extends Scoped {
  today: string;
  totals: CallStats;
  days: (CallStats & { day: string })[];
}

export interface CallHistoryItem {
  id: string;
  startedAt: string;
  direction: CallDirection;
  result: CallResult;
  durationSeconds: number;
  phone: string | null;
  lead: { id: string; name: string | null; phone: string } | null;
  person: { id: string; fullName: string };
  outcome: string | null;
}

export interface CallHistory extends Scoped {
  total: number;
  page: number;
  pageSize: number;
  items: CallHistoryItem[];
}

export interface CallAgents extends Scoped {
  rows: (CallStats & { id: string; fullName: string; role: CallerRole; firstCallAt: string | null; lastCallAt: string | null; lastSyncAt: string | null })[];
  totals: CallStats;
}

export interface CallAnalysis extends Scoped {
  hours: (CallStats & { hour: number; label: string })[];
  highlights: { busiest: number | null; bestToReach: number | null };
  unreached: { lead: { id: string; name: string | null; phone: string; city: string | null }; stage: string | null; owner: string | null; calls: number; lastAt: string; people: number }[];
  unreachedMinCalls: number;
}

export interface MissedCalls {
  count: number;
  items: { followUpId: string; lead: { id: string; name: string | null; phone: string }; missedAt: string; rejected: boolean; note: string | null }[];
}

export type LiveStatus = "on_call" | "ringing" | "idle" | "offline" | "off";

export interface LiveBoard {
  serverTime: string;
  offlineAfterSeconds: number;
  counts: { onCall: number; ringing: number; idle: number; offline: number; off: number };
  people: {
    id: string;
    fullName: string;
    role: CallerRole;
    status: LiveStatus;
    statusText: string;
    since: string | null;
    lead: { id: string; name: string | null; phone: string } | null;
    lastReportAt: string | null;
    lastCallEndedAt: string | null;
    device: string | null;
  }[];
}

/** "63%", or a dash when there were no calls. */
export const pctText = (v: number | null) => (v === null ? "–" : `${v}%`);

/** A running call timer: "0:07", "4:05", "1:02:03". Never negative. */
export function timerText(sinceIso: string, nowMs: number): string {
  const total = Math.max(0, Math.floor((nowMs - Date.parse(sinceIso)) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "just now", "12 min ago", "2 h 5 min ago", "3 days ago". */
export function agoText(iso: string | null, nowMs: number): string {
  if (!iso) return "–";
  const min = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min ago` : `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

/** How far this browser's clock is from the server's, so timers agree with the board's data. */
export const clockOffset = (serverTimeIso: string, receivedAtMs: number) => Date.parse(serverTimeIso) - receivedAtMs;

/** A bar's height as a percentage of the tallest (at least 2% when there is something, so it shows). */
export function barPct(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0;
  return Math.max(2, Math.round((value * 100) / max));
}

/** "Rahul (9876543210)" or the number alone. */
export const leadName = (lead: { name: string | null; phone: string } | null, phone?: string | null) => (lead ? (lead.name ?? lead.phone) : (phone ?? "Unknown number"));
