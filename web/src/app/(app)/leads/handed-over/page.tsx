"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ConstructionBadge } from "@/components/construction-breakdown";
import { DateRangeFilter } from "@/components/date-range-filter";
import { Pager } from "@/components/leads-table";
import {
  Badge,
  ErrorText,
  inputClass,
  NoAccess,
  overdueRowClass,
  PageHeader,
  panelClass,
  StatusBadge,
  tableClass,
  tableWrapClass,
  tbodyClass,
  tdClass,
  thClass,
  theadClass,
} from "@/components/ui";
import { queryString } from "@/lib/api";
import { NOT_KNOWN, useConstructionStages } from "@/lib/construction";
import { formatDate, formatDateTime, TAGS } from "@/lib/crm";
import { rangeFromParams, type DateRange } from "@/lib/date-range";
import { daysLabel, isLate, salespersonChip, stageBreakdown, totals, type HandoverView, type SalespersonSummary } from "@/lib/handovers";
import { leadLabel } from "@/lib/phone";
import { useStages } from "@/lib/stages";
import { useApi } from "@/lib/use-api";

const PAGE_SIZE = 30;

const chipClass = (on: boolean) =>
  `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition ${
    on
      ? "border-brand-600 bg-brand-600 text-white"
      : "border-neutral-200 bg-white text-neutral-700 hover:border-brand-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
  }`;

/** One salesperson's line in the summary: totals, then how many sit in each lead status. */
function SummaryRow({ s, stages, active, onPick }: { s: SalespersonSummary; stages: { id: string; name: string }[]; active: boolean; onPick: () => void }) {
  return (
    <tr className={active ? "bg-brand-50/60 dark:bg-brand-950/30" : ""}>
      <td className={tdClass}>
        <button type="button" onClick={onPick} className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
          {s.fullName}
        </button>
      </td>
      <td className={`${tdClass} tabular-nums font-semibold`}>{s.total}</td>
      <td className={tdClass}>
        <div className="flex flex-wrap gap-1.5">
          {stageBreakdown(s, stages).map((b) => (
            <span key={b.name} className="whitespace-nowrap rounded bg-neutral-100 px-1.5 py-0.5 text-xs dark:bg-neutral-800">
              {b.name} <strong className="tabular-nums">{b.count}</strong>
            </span>
          ))}
        </div>
      </td>
      <td className={`${tdClass} tabular-nums text-emerald-700 dark:text-emerald-400`}>{s.won}</td>
      <td className={`${tdClass} tabular-nums text-neutral-500`}>{s.lost}</td>
      <td className={`${tdClass} tabular-nums ${s.untouched ? "font-semibold text-amber-700 dark:text-amber-400" : "text-neutral-500"}`}>{s.untouched}</td>
    </tr>
  );
}

/**
 * Handed over: every lead the telecaller qualified and handed to sales, even now
 * the salesperson owns it, so they can see how their handovers are going. Filters
 * (salesperson, lead status, construction stage, handover dates, search) live in the URL.
 * Admins pick any telecaller. Opening a lead uses the normal lead page and its rules.
 */
function HandedOverView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { can } = useAuth();
  const isAdmin = can(TAGS.LEADS_READ_ALL);

  const filters = {
    telecallerId: params.get("telecallerId") ?? "",
    salespersonId: params.get("salespersonId") ?? "",
    stageId: params.get("stageId") ?? "",
    constructionStageId: params.get("constructionStageId") ?? "",
    search: params.get("search") ?? "",
    page: Number(params.get("page") ?? 1),
  };
  const period = params.get("period") ?? "";
  const handed = rangeFromParams(period || null, params.get("from"), params.get("to"));
  const dates = { period: period || undefined, from: period === "custom" ? handed.from : undefined, to: period === "custom" ? handed.to : undefined };

  function setFilter(key: string, value: string | number) {
    const next = { ...filters, [key]: value, ...(key === "page" ? {} : { page: 1 }) };
    router.replace(`${pathname}${queryString({ ...next, ...dates, page: next.page > 1 ? next.page : undefined })}`);
  }
  function setRange(r: DateRange) {
    const keep = r.preset === "custom" ? { period: "custom", from: r.from, to: r.to } : { period: r.preset === "all" ? undefined : r.preset };
    router.replace(`${pathname}${queryString({ ...filters, ...keep, page: undefined })}`);
  }

  const [searchInput, setSearchInput] = useState(filters.search);
  useEffect(() => {
    if (searchInput === filters.search) return;
    const t = setTimeout(() => setFilter("search", searchInput), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const telecallers = useApi<{ id: string; fullName: string; isActive: boolean; handedOver: number }[]>(isAdmin ? "/handovers/telecallers" : null);
  const stages = useStages();
  const construction = useConstructionStages();
  const { data, error } = useApi<HandoverView>(`/handovers${queryString({ ...filters, from: handed.from, to: handed.to, pageSize: PAGE_SIZE })}`);
  const [now] = useState(() => Date.now());

  const stageList = stages.data?.map((s) => ({ id: s.id, name: s.name })) ?? [];
  const countOf = (id: string) => data?.stages.find((c) => c.stageId === id)?.count ?? 0;
  const constructionCountOf = (id: string | null) => data?.construction.find((c) => c.constructionStageId === id)?.count ?? 0;
  const all = data ? totals(data.salespeople) : null;
  const whose = isAdmin ? (data?.telecaller ? data.telecaller.fullName : "all telecallers") : null;

  return (
    <>
      <PageHeader
        title="Handed over"
        subtitle={
          isAdmin
            ? `Leads ${whose} handed to sales, and how each salesperson is doing with them.`
            : "Every lead you qualified and handed to sales, and how each salesperson is doing with them."
        }
      />

      <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {isAdmin && (
          <select className={inputClass} value={filters.telecallerId} onChange={(e) => setFilter("telecallerId", e.target.value)} aria-label="Telecaller">
            <option value="">All telecallers</option>
            {telecallers.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fullName} ({t.handedOver}){t.isActive ? "" : " - inactive"}
              </option>
            ))}
          </select>
        )}
        <input className={inputClass} placeholder="Search name, phone, city" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label="Search" />
        <select className={inputClass} value={filters.stageId} onChange={(e) => setFilter("stageId", e.target.value)} aria-label="Lead status">
          <option value="">All lead statuses</option>
          {stages.data
            ?.filter((s) => s.isActive || countOf(s.id) > 0 || s.id === filters.stageId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {data ? ` (${countOf(s.id)})` : ""}
              </option>
            ))}
        </select>
        <select className={inputClass} value={filters.constructionStageId} onChange={(e) => setFilter("constructionStageId", e.target.value)} aria-label="Construction stage">
          <option value="">All construction stages</option>
          <option value="none">
            {NOT_KNOWN}
            {data ? ` (${constructionCountOf(null)})` : ""}
          </option>
          {construction.data?.stages
            .filter((c) => c.isActive || constructionCountOf(c.id) > 0 || c.id === filters.constructionStageId)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {data ? ` (${constructionCountOf(c.id)})` : ""}
              </option>
            ))}
        </select>
      </div>

      {/* Salesperson filter: each with how many of these leads they have, under the other filters. */}
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Salesperson">
        <button type="button" className={chipClass(!filters.salespersonId)} onClick={() => setFilter("salespersonId", "")}>
          All salespeople{all ? ` ${all.total}` : ""}
        </button>
        {data?.salespeople.map((s) => (
          <button key={s.id ?? "none"} type="button" className={chipClass(filters.salespersonId === (s.id ?? "none"))} onClick={() => setFilter("salespersonId", s.id ?? "none")}>
            {salespersonChip(s)}
          </button>
        ))}
      </div>

      <DateRangeFilter key={period} value={handed} onChange={setRange} count={data?.total} noun={["lead handed over", "leads handed over"]} />
      <ErrorText error={error} />

      {data && data.salespeople.length > 0 && (
        <section className={`${tableWrapClass} mb-4`} aria-labelledby="handover-summary">
          <h2 id="handover-summary" className="px-4 pt-3 text-sm font-semibold">
            By salesperson
            {all && (
              <span className="font-normal text-neutral-500">
                {" "}
                · {all.total} handed over · {all.won} won · {all.lost} lost · {all.untouched} not touched yet
              </span>
            )}
          </h2>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>Salesperson</th>
                <th className={thClass}>Handed over</th>
                <th className={thClass}>In each status</th>
                <th className={thClass}>Won</th>
                <th className={thClass}>Lost</th>
                <th className={thClass} title="Nobody but the telecaller has called, noted or changed it since the handover">
                  Not touched yet
                </th>
              </tr>
            </thead>
            <tbody className={tbodyClass}>
              {data.salespeople.map((s) => (
                <SummaryRow
                  key={s.id ?? "none"}
                  s={s}
                  stages={stageList}
                  active={filters.salespersonId === (s.id ?? "none")}
                  onPick={() => setFilter("salespersonId", filters.salespersonId === (s.id ?? "none") ? "" : (s.id ?? "none"))}
                />
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data && data.items.length === 0 && <p className="text-sm text-neutral-500">No handed-over leads match.</p>}
      {data && data.items.length > 0 && (
        <>
          {/* Phones: cards. */}
          <ul className="space-y-3 sm:hidden">
            {data.items.map((l) => {
              const late = isLate(l.nextFollowUpAt, now);
              return (
                <li key={l.id} className={`${panelClass} p-4 ${late ? "border-red-200 dark:border-red-900" : ""}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/leads/${l.id}`} className="text-base font-semibold text-brand-700 dark:text-brand-300">
                      {leadLabel(l)}
                    </Link>
                    <StatusBadge status={l.status} stage={l.stage} />
                    <ConstructionBadge stage={l.constructionStage} />
                  </div>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {[l.name ? l.phone : null, l.assignedTo?.fullName ?? "Not assigned", `handed over ${daysLabel(l.daysSinceHandover).toLowerCase()}${l.daysSinceHandover > 0 ? " ago" : ""}`].filter(Boolean).join(" · ")}
                  </p>
                  {l.latestRemark && (
                    <p className="mt-1 line-clamp-2 text-sm text-neutral-700 dark:text-neutral-300">
                      {l.latestRemark.text} <span className="text-xs text-neutral-500">({formatDate(l.latestRemark.at)})</span>
                    </p>
                  )}
                  <p className={`mt-1 text-sm ${late ? "font-semibold text-red-600 dark:text-red-400" : "text-neutral-600 dark:text-neutral-400"}`}>
                    {l.nextFollowUpAt ? `Next: ${formatDateTime(l.nextFollowUpAt)}${late ? " (overdue)" : ""}` : "No follow-up planned"}
                  </p>
                  {!l.touched && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-400">Not touched since handover</p>}
                </li>
              );
            })}
          </ul>
          <div className={`hidden sm:block ${tableWrapClass}`}>
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th className={thClass}>Lead</th>
                  <th className={thClass}>Salesperson</th>
                  <th className={thClass}>Lead status</th>
                  <th className={thClass}>Construction</th>
                  <th className={thClass}>Last remark</th>
                  <th className={thClass}>Next follow-up</th>
                  <th className={thClass}>Since handover</th>
                </tr>
              </thead>
              <tbody className={tbodyClass}>
                {data.items.map((l) => {
                  const late = isLate(l.nextFollowUpAt, now);
                  return (
                    <tr key={l.id} className={late ? overdueRowClass : ""}>
                      <td className={tdClass}>
                        <Link href={`/leads/${l.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                          {leadLabel(l)}
                        </Link>
                        <div className="text-xs tabular-nums text-neutral-500">{l.name ? l.phone : l.city}</div>
                      </td>
                      <td className={tdClass}>{l.assignedTo?.fullName ?? <span className="font-semibold text-amber-700 dark:text-amber-300">Not assigned</span>}</td>
                      <td className={tdClass}>
                        <StatusBadge status={l.status} stage={l.stage} />
                      </td>
                      <td className={tdClass}>
                        <ConstructionBadge stage={l.constructionStage} />
                      </td>
                      <td className={`${tdClass} max-w-xs`}>
                        {l.latestRemark ? (
                          <>
                            <p className="line-clamp-2">{l.latestRemark.text}</p>
                            <p className="text-xs text-neutral-500">
                              {formatDate(l.latestRemark.at)}
                              {l.latestRemark.author ? ` · ${l.latestRemark.author}` : ""}
                            </p>
                          </>
                        ) : (
                          <span className="text-neutral-400">-</span>
                        )}
                      </td>
                      <td className={tdClass}>
                        {l.nextFollowUpAt ? (
                          <span className={late ? "font-semibold text-red-600 dark:text-red-400" : ""}>
                            {formatDateTime(l.nextFollowUpAt)}
                            {late && " (overdue)"}
                          </span>
                        ) : (
                          <span className="text-neutral-400">-</span>
                        )}
                      </td>
                      <td className={`${tdClass} whitespace-nowrap`}>
                        <span className="tabular-nums">{daysLabel(l.daysSinceHandover)}</span>
                        <div className="text-xs text-neutral-500">{formatDate(l.qualifiedAt)}</div>
                        {!l.touched && (
                          <div className="mt-1">
                            <Badge tone="amber">Not touched</Badge>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setFilter("page", p)} />
        </>
      )}
    </>
  );
}

export default function HandedOverPage() {
  const { can } = useAuth();
  if (!can(TAGS.LEADS_QUALIFY) && !can(TAGS.LEADS_READ_ALL)) return <NoAccess tag={TAGS.LEADS_QUALIFY} />;
  return (
    <Suspense>
      <HandedOverView />
    </Suspense>
  );
}
