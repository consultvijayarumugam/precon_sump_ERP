// "Handed over": leads a telecaller qualified and handed to sales (GET /handovers).
import type { StageRef } from "./stages";

export interface HandoverItem {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  status: "NEW" | "CONTACTED" | "QUALIFIED" | "QUOTED" | "WON" | "LOST";
  stage: StageRef | null;
  constructionStage: { id: string; name: string; isActive?: boolean } | null;
  assignedTo: { id: string; fullName: string } | null;
  qualifiedAt: string;
  qualifiedBy: { id: string; fullName: string } | null;
  nextFollowUpAt: string | null;
  latestRemark: { text: string; at: string; author: string | null } | null;
  daysSinceHandover: number;
  touched: boolean;
}

export interface SalespersonSummary {
  id: string | null;
  fullName: string;
  total: number;
  open: number;
  won: number;
  lost: number;
  untouched: number;
  byStage: { stageId: string | null; count: number }[];
}

export interface HandoverView {
  telecaller: { id: string; fullName: string } | null;
  total: number;
  page: number;
  pageSize: number;
  items: HandoverItem[];
  salespeople: SalespersonSummary[];
  stages: { stageId: string | null; count: number }[];
  construction: { constructionStageId: string | null; count: number }[];
}

/** "Today", "1 day", "12 days". */
export const daysLabel = (n: number) => (n <= 0 ? "Today" : n === 1 ? "1 day" : `${n} days`);

/** A pending follow-up whose time has passed. */
export const isLate = (at: string | null, now = Date.now()) => Boolean(at && new Date(at).getTime() < now);

/** The salesperson chip: "Suresh 42". */
export const salespersonChip = (s: Pick<SalespersonSummary, "fullName" | "total">) => `${s.fullName} ${s.total}`;

/** Their statuses in pipeline order, named ("Follow Up 3 · Quote Shared 2"), most useful first. */
export function stageBreakdown(s: SalespersonSummary, stages: { id: string; name: string }[]): { name: string; count: number }[] {
  const order = new Map(stages.map((st, i) => [st.id, i]));
  return [...s.byStage]
    .sort((a, b) => (order.get(a.stageId ?? "") ?? 999) - (order.get(b.stageId ?? "") ?? 999))
    .map((b) => ({ name: stages.find((st) => st.id === b.stageId)?.name ?? "No status", count: b.count }));
}

/** All the handovers added up, for the "All salespeople" summary row. */
export function totals(list: SalespersonSummary[]) {
  return list.reduce((t, s) => ({ total: t.total + s.total, open: t.open + s.open, won: t.won + s.won, lost: t.lost + s.lost, untouched: t.untouched + s.untouched }), {
    total: 0,
    open: 0,
    won: 0,
    lost: 0,
    untouched: 0,
  });
}
