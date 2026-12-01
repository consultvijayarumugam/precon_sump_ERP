// "Handed over": leads a telecaller qualified and handed to sales (GET /handovers).
import type { LeadStatus, StageRef } from './workflow.ts';

export interface HandoverItem {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  status: LeadStatus;
  stage: StageRef | null;
  constructionStage: { id: string; name: string; isActive?: boolean } | null;
  assignedTo: { id: string; fullName: string } | null;
  qualifiedAt: string;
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

/** GET /handovers with the screen's filters (empty ones left out). */
export function handoverQuery(f: {
  telecallerId?: string | null;
  salespersonId?: string | null;
  stageId?: string | null;
  constructionStageId?: string | null;
  search?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize?: number;
}): string {
  const params: [string, string][] = [];
  const term = f.search?.trim();
  if (f.telecallerId) params.push(['telecallerId', f.telecallerId]);
  if (f.salespersonId) params.push(['salespersonId', f.salespersonId]);
  if (f.stageId) params.push(['stageId', f.stageId]);
  if (f.constructionStageId) params.push(['constructionStageId', f.constructionStageId]);
  if (term) params.push(['search', term]);
  if (f.from) params.push(['from', f.from]);
  if (f.to) params.push(['to', f.to]);
  params.push(['page', String(f.page)], ['pageSize', String(f.pageSize ?? 30)]);
  return `/handovers?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

/** "Suresh 42". */
export const salespersonChip = (s: Pick<SalespersonSummary, 'fullName' | 'total'>) => `${s.fullName} ${s.total}`;

/** "Handed over today", "Handed over 1 day ago", "… 12 days ago". */
export const sinceLabel = (days: number) => (days <= 0 ? 'Handed over today' : `Handed over ${days} day${days === 1 ? '' : 's'} ago`);

/** A pending follow-up whose time has passed. */
export const isLate = (at: string | null, now = Date.now()) => Boolean(at && new Date(at).getTime() < now);

/** One salesperson's summary line: "42 handed over · 8 won · 4 lost · 5 not touched". */
export function summaryLine(s: Pick<SalespersonSummary, 'total' | 'won' | 'lost' | 'untouched'>): string {
  return [`${s.total} handed over`, `${s.won} won`, `${s.lost} lost`, `${s.untouched} not touched`].join(' · ');
}

/** Their statuses in pipeline order: "Follow Up 3 · Quote Shared 2". */
export function stageLine(s: SalespersonSummary, stages: { id: string; name: string }[]): string {
  const order = new Map(stages.map((st, i) => [st.id, i]));
  return [...s.byStage]
    .sort((a, b) => (order.get(a.stageId ?? '') ?? 999) - (order.get(b.stageId ?? '') ?? 999))
    .map((b) => `${stages.find((st) => st.id === b.stageId)?.name ?? 'No status'} ${b.count}`)
    .join(' · ');
}
