// The "Handed over" view's maths, kept pure so it can be tested on its own: given every
// lead a telecaller handed to sales (already narrowed by date and search), apply the
// salesperson / lead status / construction filters, count each picker under the OTHER
// filters, and build the per-salesperson summary.
import type { LeadStatus } from '../generated/prisma/client.js';

export interface HandoverBaseRow {
  id: string;
  qualifiedAt: Date;
  status: LeadStatus;
  stageId: string | null;
  constructionStageId: string | null;
  salesperson: { id: string; fullName: string } | null;
  /** Someone other than the telecaller worked the lead after the handover. */
  touched: boolean;
}

export interface HandoverFilters {
  salespersonId?: string;
  stageId?: string;
  /** A construction stage id, or 'none' for Not known. */
  constructionStageId?: string;
}

export interface SalespersonSummary {
  /** null = the lead has nobody on it now. */
  id: string | null;
  fullName: string;
  total: number;
  open: number;
  won: number;
  lost: number;
  untouched: number;
  /** How many of their leads sit in each lead status (stage id; null = no stage). */
  byStage: { stageId: string | null; count: number }[];
}

const NOBODY = 'Not assigned';

const matches = (r: HandoverBaseRow, f: HandoverFilters, omit: keyof HandoverFilters | null) =>
  (omit === 'salespersonId' || !f.salespersonId || (r.salesperson?.id ?? 'none') === f.salespersonId) &&
  (omit === 'stageId' || !f.stageId || r.stageId === f.stageId) &&
  (omit === 'constructionStageId' ||
    !f.constructionStageId ||
    (f.constructionStageId === 'none' ? r.constructionStageId === null : r.constructionStageId === f.constructionStageId));

function countBy<T>(rows: HandoverBaseRow[], key: (r: HandoverBaseRow) => T) {
  const m = new Map<T, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return m;
}

export function buildHandoverView(base: HandoverBaseRow[], f: HandoverFilters) {
  // Per salesperson: under the status and construction filters, never the salesperson one,
  // so the chips say "Suresh 42, Meena 58" whichever one is picked.
  const forPeople = base.filter((r) => matches(r, f, 'salespersonId'));
  const people = new Map<string, SalespersonSummary>();
  for (const r of forPeople) {
    const key = r.salesperson?.id ?? 'none';
    let s = people.get(key);
    if (!s) {
      s = { id: r.salesperson?.id ?? null, fullName: r.salesperson?.fullName ?? NOBODY, total: 0, open: 0, won: 0, lost: 0, untouched: 0, byStage: [] };
      people.set(key, s);
    }
    s.total += 1;
    if (r.status === 'WON') s.won += 1;
    else if (r.status === 'LOST') s.lost += 1;
    else s.open += 1;
    if (!r.touched) s.untouched += 1;
    const stage = s.byStage.find((b) => b.stageId === r.stageId);
    if (stage) stage.count += 1;
    else s.byStage.push({ stageId: r.stageId, count: 1 });
  }
  const salespeople = [...people.values()].sort((a, b) => b.total - a.total || a.fullName.localeCompare(b.fullName));

  const stageCounts = countBy(base.filter((r) => matches(r, f, 'stageId')), (r) => r.stageId);
  const constructionCounts = countBy(base.filter((r) => matches(r, f, 'constructionStageId')), (r) => r.constructionStageId);
  const rows = base.filter((r) => matches(r, f, null)).sort((a, b) => b.qualifiedAt.getTime() - a.qualifiedAt.getTime());

  return {
    rows,
    salespeople,
    stages: [...stageCounts].map(([stageId, count]) => ({ stageId, count })),
    construction: [...constructionCounts].map(([constructionStageId, count]) => ({ constructionStageId, count })),
  };
}

/** Whole days since the handover (0 on the day itself). */
export function daysSince(at: Date, now = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / 86_400_000));
}
