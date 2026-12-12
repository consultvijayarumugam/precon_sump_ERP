"use client";

import { ChevronLeft, ChevronRight, PhoneIncoming, PhoneMissed, PhoneOutgoing, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { DateRangeFilter, presetRange, type DateRange } from "@/components/date-range-filter";
import { ExportButtons, PeopleFilter } from "@/components/day-reports";
import { ErrorText, NoAccess, PageHeader, secondaryButtonSmClass } from "@/components/ui";
import { queryString } from "@/lib/api";
import {
  agoText,
  barPct,
  DIRECTION_LABELS,
  leadName,
  pctText,
  RESULT_LABELS,
  type CallAgents,
  type CallAnalysis,
  type CallDirection,
  type CallHistory,
  type CallResult,
  type CallsOverview,
  type CallStats,
  type PersonOption,
} from "@/lib/calls";
import { CALLS_PRESETS } from "@/lib/date-range";
import { dayHead, idsParam, istDateTime, ROLE_LABELS, talkCell } from "@/lib/day-reports";
import { TAGS } from "@/lib/tags";
import { useApi } from "@/lib/use-api";
import { useNow } from "@/lib/use-now";

type Tab = "overview" | "history" | "agents" | "analysis";
const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "history", label: "Call history" },
  { key: "agents", label: "Agents" },
  { key: "analysis", label: "Analysis" },
];
type RoleFilter = "all" | "telecaller" | "sales";
const ROLES: { key: RoleFilter; label: string }[] = [
  { key: "all", label: "Everyone" },
  { key: "telecaller", label: "Telecallers" },
  { key: "sales", label: "Salespeople" },
];

const card = "rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-card)] p-4 shadow-xs sm:p-5";
const th = "px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ps-ink-3)]";
const td = "px-3 py-2.5 align-middle";
const num = `${td} text-right tabular-nums`;
const segment = (on: boolean) =>
  `rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${on ? "bg-[var(--ps-card)] text-[var(--ps-ink)] shadow-sm" : "text-[var(--ps-ink-2)]"}`;
const talk = (s: number | null) => (s === null ? "–" : talkCell(s));

/**
 * Calls: real calls synced from staff phones (India days). Everyone sees their own calls;
 * admins (leads.read_all / reports.view_all) see everyone and can filter by role and person.
 * Export (reports.export) is admin only and logged.
 */
export default function CallsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const [range, setRange] = useState<DateRange>(() => presetRange("today"));
  const [role, setRole] = useState<RoleFilter>("all");
  const [people, setPeople] = useState<string[]>([]);
  const [options, setOptions] = useState<PersonOption[] | null>(null);
  const [seesAll, setSeesAll] = useState(false);
  // The people to pick from (admins) come with the first answer.
  const scoped = useCallback((d: { options: PersonOption[]; seesAll: boolean } | null) => {
    if (!d) return;
    setOptions((have) => have ?? d.options);
    setSeesAll(d.seesAll);
  }, []);
  if (!can(TAGS.LEADS_READ)) return <NoAccess tag={TAGS.LEADS_READ} />;

  const filters = { from: range.from, to: range.to, role: role === "all" ? undefined : role, personIds: idsParam(people) };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calls"
        subtitle={seesAll ? "Every call synced from staff phones: telecallers and salespeople, by India day." : "Your calls, synced from your phone, by India day."}
        action={
          can(TAGS.REPORTS_EXPORT) ? (
            <ExportButtons
              path="/calls/export"
              body={{ from: range.from, to: range.to, role: filters.role, personIds: people }}
              tables={[
                { key: "calls", label: "Every call" },
                { key: "agents", label: "Agents" },
                { key: "days", label: "Calls per day" },
                { key: "hours", label: "By hour" },
                { key: "unreached", label: "No answer 3+ times" },
              ]}
              fallbackName="precon-calls"
            />
          ) : undefined
        }
      />

      <div>
        <DateRangeFilter key={`${range.preset}-${range.from}-${range.to}`} value={range} onChange={setRange} noun={["", ""]} presets={CALLS_PRESETS} />
        {seesAll && (
          <div className="mb-4 flex flex-wrap items-end gap-4">
            <div>
              <span className="mb-1 block text-xs font-medium text-[var(--ps-ink-3)]">Role</span>
              <div className="flex rounded-lg bg-[var(--ps-tint-50)] p-0.5" role="group" aria-label="Role">
                {ROLES.map((r) => (
                  <button key={r.key} type="button" aria-pressed={role === r.key} onClick={() => setRole(r.key)} className={segment(role === r.key)}>
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            <PeopleFilter
              label="Person"
              allLabel="Everyone in the role"
              people={(options ?? []).filter((o) => role === "all" || o.role === role).map((o) => ({ id: o.id, fullName: o.fullName, hint: ROLE_LABELS[o.role] }))}
              value={people}
              onChange={setPeople}
            />
          </div>
        )}
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-[var(--ps-line)]" role="tablist" aria-label="Calls views">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold whitespace-nowrap ${tab === t.key ? "border-[var(--ps-blue-600)] text-[var(--ps-ink)]" : "border-transparent text-[var(--ps-ink-3)] hover:text-[var(--ps-ink)]"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && <Overview filters={filters} onScope={scoped} />}
      {tab === "history" && <History filters={filters} seesAll={seesAll} onScope={scoped} />}
      {tab === "agents" && <Agents filters={filters} onScope={scoped} />}
      {tab === "analysis" && <Analysis filters={filters} seesAll={seesAll} onScope={scoped} />}
    </div>
  );
}

type Filters = { from?: string; to?: string; role?: string; personIds?: string };
type OnScope = (d: { options: PersonOption[]; seesAll: boolean } | null) => void;

function useScoped<T extends { options: PersonOption[]; seesAll: boolean }>(path: string, onScope: OnScope) {
  const result = useApi<T>(path);
  useEffect(() => onScope(result.data), [result.data, onScope]);
  return result;
}

function Tile({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: "red" | "green" }) {
  const color = tone === "red" ? "text-red-600 dark:text-red-400" : tone === "green" ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--ps-ink)]";
  return (
    <div className={card}>
      <p className="text-xs font-medium text-[var(--ps-ink-3)]">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-[var(--ps-ink-3)]">{sub}</p>}
    </div>
  );
}

function Overview({ filters, onScope }: { filters: Filters; onScope: OnScope }) {
  const { data, error } = useScoped<CallsOverview>(`/calls/overview${queryString(filters)}`, onScope);
  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>;
  const t = data.totals;
  const max = Math.max(1, ...data.days.map((d) => d.calls));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Total calls" value={t.calls} />
        <Tile label="Answered" value={t.answered} sub={`${pctText(t.answeredPct)} of all calls`} tone="green" />
        <Tile label="Outbound" value={t.outbound} sub="Calls made" />
        <Tile label="Inbound" value={t.inbound} sub="Leads who called (incl. missed)" />
        <Tile label="Missed" value={t.missed} sub="Missed or rejected from leads" tone={t.missed ? "red" : undefined} />
        <Tile label="Talk-time" value={talk(t.talkSeconds)} />
        <Tile label="Avg per answered call" value={talk(t.avgTalkSeconds)} />
        <Tile label="Not answered" value={t.calls - t.answered - t.missed} sub="Calls made that didn't connect" />
      </div>
      <section className={card} aria-labelledby="per-day">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="per-day" className="text-sm font-semibold text-[var(--ps-ink)]">
            Calls per day
          </h2>
          <p className="flex items-center gap-3 text-xs text-[var(--ps-ink-3)]">
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-emerald-500" aria-hidden /> Answered
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-[var(--ps-blue-600)] opacity-40" aria-hidden /> Not answered
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-red-500" aria-hidden /> Missed
            </span>
          </p>
        </div>
        <div className="mt-4 flex h-48 items-end gap-1 overflow-x-auto" role="img" aria-label={`Calls per day from ${data.from} to ${data.to}`}>
          {data.days.map((d) => {
            const head = dayHead(d.day);
            const other = d.calls - d.answered - d.missed;
            return (
              <div key={d.day} className="flex h-full min-w-6 flex-1 flex-col items-center justify-end gap-1" title={`${d.day}: ${d.calls} calls, ${d.answered} answered, ${d.missed} missed`}>
                <span className="text-[10px] tabular-nums text-[var(--ps-ink-3)]">{d.calls || ""}</span>
                <div className="flex w-full max-w-10 flex-col justify-end overflow-hidden rounded-t" style={{ height: `${barPct(d.calls, max)}%` }}>
                  <div className="bg-red-500" style={{ height: `${d.calls ? (d.missed * 100) / d.calls : 0}%` }} />
                  <div className="bg-[var(--ps-blue-600)] opacity-40" style={{ height: `${d.calls ? (other * 100) / d.calls : 0}%` }} />
                  <div className="bg-emerald-500" style={{ height: `${d.calls ? (d.answered * 100) / d.calls : 0}%` }} />
                </div>
                <span className="text-[10px] whitespace-nowrap text-[var(--ps-ink-3)]">{data.days.length > 16 ? head.date.split(" ")[0] : data.days.length > 7 ? head.date : `${head.weekday} ${head.date}`}</span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

const RESULT_ICON: Record<CallResult, string> = {
  answered: "text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300",
  not_answered: "text-[var(--ps-ink-2)] bg-[var(--ps-tint-50)]",
  missed: "text-red-700 bg-red-50 dark:bg-red-950/40 dark:text-red-300",
  rejected: "text-amber-800 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300",
};

function History({ filters, seesAll, onScope }: { filters: Filters; seesAll: boolean; onScope: OnScope }) {
  const [direction, setDirection] = useState<CallDirection | "">("");
  const [result, setResult] = useState<CallResult | "">("");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);
  // Any filter change goes back to the first page.
  const filterKey = [filters.from, filters.to, filters.role, filters.personIds, direction, result, search].join("|");
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const page = paging.key === filterKey ? paging.page : 1;
  const setPage = (p: number) => setPaging({ key: filterKey, page: p });
  const { data, error } = useScoped<CallHistory>(`/calls/history${queryString({ ...filters, direction: direction || undefined, result: result || undefined, search: search || undefined, page })}`, onScope);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const select = "rounded-lg border border-[var(--ps-line)] bg-[var(--ps-card)] px-2 py-1.5 text-sm text-[var(--ps-ink)]";

  return (
    <section className={card}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-[var(--ps-ink-3)]">
          Direction
          <select value={direction} onChange={(e) => setDirection(e.target.value as CallDirection | "")} className={`mt-1 block ${select}`}>
            <option value="">Both</option>
            <option value="outbound">Outbound</option>
            <option value="inbound">Inbound</option>
          </select>
        </label>
        <label className="text-xs font-medium text-[var(--ps-ink-3)]">
          Result
          <select value={result} onChange={(e) => setResult(e.target.value as CallResult | "")} className={`mt-1 block ${select}`}>
            <option value="">Any</option>
            {(Object.keys(RESULT_LABELS) as CallResult[]).map((r) => (
              <option key={r} value={r}>
                {RESULT_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-56 flex-1 text-xs font-medium text-[var(--ps-ink-3)]">
          Search
          <span className="relative mt-1 block">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--ps-ink-3)]" aria-hidden />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Lead name or phone" className={`w-full pl-8 ${select}`} />
          </span>
        </label>
      </div>
      <ErrorText error={error} />
      {!data && !error && <p className="mt-3 text-sm text-[var(--ps-ink-3)]">Loading…</p>}
      {data && (
        <>
          <p className="mt-3 text-xs text-[var(--ps-ink-3)]">
            {data.total} call{data.total === 1 ? "" : "s"} · times in India time · click a lead to open it
          </p>
          <div className="relative -mx-1 mt-2 overflow-x-auto px-1">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-[var(--ps-line)]">
                  <th className={th}>Time</th>
                  <th className={th}>Lead</th>
                  {seesAll && <th className={th}>Person</th>}
                  <th className={th}>Direction</th>
                  <th className={th}>Result</th>
                  <th className={`${th} text-right`}>Duration</th>
                  <th className={th}>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <tr key={c.id} className="border-b border-[var(--ps-line)] last:border-0">
                    <td className={`${td} whitespace-nowrap tabular-nums text-[var(--ps-ink-2)]`}>{istDateTime(c.startedAt)}</td>
                    <td className={td}>
                      {c.lead ? (
                        <Link href={`/leads/${c.lead.id}`} className="font-medium text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]">
                          {leadName(c.lead)}
                        </Link>
                      ) : (
                        <span className="text-[var(--ps-ink-3)]">{leadName(null, c.phone)}</span>
                      )}
                    </td>
                    {seesAll && <td className={td}>{c.person.fullName}</td>}
                    <td className={td}>
                      <span className="inline-flex items-center gap-1">
                        {c.direction === "outbound" ? <PhoneOutgoing className="size-3.5 text-[var(--ps-ink-3)]" aria-hidden /> : <PhoneIncoming className="size-3.5 text-[var(--ps-ink-3)]" aria-hidden />}
                        {DIRECTION_LABELS[c.direction]}
                      </span>
                    </td>
                    <td className={td}>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${RESULT_ICON[c.result]}`}>
                        {(c.result === "missed" || c.result === "rejected") && <PhoneMissed className="size-3" aria-hidden />}
                        {RESULT_LABELS[c.result]}
                      </span>
                    </td>
                    <td className={num}>{c.durationSeconds > 0 ? talkCell(c.durationSeconds) : <span className="text-[var(--ps-ink-3)]">–</span>}</td>
                    <td className={`${td} text-[var(--ps-ink-2)]`}>{c.outcome ?? <span className="text-[var(--ps-ink-3)]">–</span>}</td>
                  </tr>
                ))}
                {data.items.length === 0 && (
                  <tr>
                    <td colSpan={7} className={`${td} text-[var(--ps-ink-3)]`}>
                      No calls match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-end gap-2 text-sm">
              <button type="button" className={secondaryButtonSmClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="size-4" aria-hidden /> Newer
              </button>
              <span className="text-[var(--ps-ink-3)]">
                Page {page} of {pages}
              </span>
              <button type="button" className={secondaryButtonSmClass} disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Older <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function StatCells({ s }: { s: CallStats }) {
  return (
    <>
      <td className={`${num} font-semibold text-[var(--ps-ink)]`}>{s.calls}</td>
      <td className={num}>{pctText(s.answeredPct)}</td>
      <td className={num}>{s.inbound}</td>
      <td className={num}>{s.outbound}</td>
      <td className={`${num} ${s.missed ? "text-red-600 dark:text-red-400" : ""}`}>{s.missed}</td>
      <td className={num}>{talk(s.talkSeconds)}</td>
      <td className={num}>{talk(s.avgTalkSeconds)}</td>
    </>
  );
}

function Agents({ filters, onScope }: { filters: Filters; onScope: OnScope }) {
  const { data, error } = useScoped<CallAgents>(`/calls/agents${queryString(filters)}`, onScope);
  const now = useNow(60_000);
  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>;
  const multiDay = data.from !== data.to;
  return (
    <section className={card}>
      <div className="relative -mx-1 overflow-x-auto px-1">
        <table className="w-full min-w-[980px] text-sm">
          <thead>
            <tr className="border-b border-[var(--ps-line)]">
              <th className={th}>Person</th>
              <th className={`${th} text-right`}>Calls</th>
              <th className={`${th} text-right`}>Answered</th>
              <th className={`${th} text-right`}>Inbound</th>
              <th className={`${th} text-right`}>Outbound</th>
              <th className={`${th} text-right`}>Missed</th>
              <th className={`${th} text-right`}>Talk-time</th>
              <th className={`${th} text-right`}>Avg per answered</th>
              <th className={`${th} text-right`}>First call</th>
              <th className={`${th} text-right`}>Last call</th>
              <th className={`${th} text-right`}>Last synced</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id} className="border-b border-[var(--ps-line)] last:border-0">
                <td className={`${td} font-medium text-[var(--ps-ink)]`}>
                  {r.fullName}
                  <span className="ml-1.5 text-[11px] font-normal text-[var(--ps-ink-3)]">{ROLE_LABELS[r.role]}</span>
                </td>
                <StatCells s={r} />
                <td className={`${num} text-xs`}>{r.firstCallAt ? (multiDay ? istDateTime(r.firstCallAt) : istDateTime(r.firstCallAt).split(", ").at(-1)) : "–"}</td>
                <td className={`${num} text-xs`}>{r.lastCallAt ? (multiDay ? istDateTime(r.lastCallAt) : istDateTime(r.lastCallAt).split(", ").at(-1)) : "–"}</td>
                <td className={`${num} text-xs text-[var(--ps-ink-3)]`} title={r.lastSyncAt ? istDateTime(r.lastSyncAt) : "This phone has never synced"}>
                  {r.lastSyncAt ? agoText(r.lastSyncAt, now) : "Never"}
                </td>
              </tr>
            ))}
            {data.rows.length === 0 && (
              <tr>
                <td colSpan={11} className={`${td} text-[var(--ps-ink-3)]`}>
                  Nobody matches these filters.
                </td>
              </tr>
            )}
          </tbody>
          {data.rows.length > 1 && (
            <tfoot>
              <tr className="border-t border-[var(--ps-line)]">
                <td className={`${td} font-semibold`}>Team</td>
                <StatCells s={data.totals} />
                <td colSpan={3} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--ps-ink-3)]">Answered % is of all calls. Inbound counts every call from a lead, missed ones too. A phone that hasn&apos;t synced lately may be missing calls.</p>
    </section>
  );
}

function Analysis({ filters, seesAll, onScope }: { filters: Filters; seesAll: boolean; onScope: OnScope }) {
  const { data, error } = useScoped<CallAnalysis>(`/calls/analysis${queryString(filters)}`, onScope);
  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>;
  // Working hours always show; other hours only when someone called then.
  const hours = data.hours.filter((h) => (h.hour >= 8 && h.hour <= 20) || h.calls > 0);
  const max = Math.max(1, ...hours.map((h) => h.calls));
  const label = (h: number | null) => (h === null ? "–" : data.hours[h].label);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Tile label="Busiest hour" value={label(data.highlights.busiest)} sub="Most calls" />
        <Tile label="Best hour to reach leads" value={label(data.highlights.bestToReach)} sub="Highest answered %, hours with 5+ calls" tone="green" />
      </div>
      <section className={card} aria-labelledby="by-hour">
        <h2 id="by-hour" className="text-sm font-semibold text-[var(--ps-ink)]">
          Calls and answered % by hour of day
        </h2>
        <div className="mt-4 flex h-48 items-end gap-1 overflow-x-auto" role="img" aria-label="Calls by hour of day">
          {hours.map((h) => (
            <div key={h.hour} className="flex h-full min-w-9 flex-1 flex-col items-center justify-end gap-1" title={`${h.label}: ${h.calls} calls, ${pctText(h.answeredPct)} answered`}>
              <span className="text-[10px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{h.answeredPct === null ? "" : `${h.answeredPct}%`}</span>
              <div className="relative w-full max-w-10 overflow-hidden rounded-t bg-[var(--ps-blue-600)]/30" style={{ height: `${barPct(h.calls, max)}%` }}>
                <div className="absolute inset-x-0 bottom-0 bg-emerald-500" style={{ height: `${h.calls ? (h.answered * 100) / h.calls : 0}%` }} />
              </div>
              <span className="text-[10px] whitespace-nowrap text-[var(--ps-ink-3)]">{h.label}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-[var(--ps-ink-3)]">Bar height: calls in that hour (India time). Green: answered. The figure above each bar is the answered %.</p>
      </section>
      <section className={card} aria-labelledby="unreached">
        <h2 id="unreached" className="text-sm font-semibold text-[var(--ps-ink)]">
          Called more than {data.unreachedMinCalls} times, never answered
        </h2>
        <p className="mt-0.5 text-xs text-[var(--ps-ink-3)]">In this period. Try another time of day, WhatsApp, or mark them RNR.</p>
        <div className="relative -mx-1 mt-2 overflow-x-auto px-1">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="border-b border-[var(--ps-line)]">
                <th className={th}>Lead</th>
                <th className={th}>City</th>
                <th className={th}>Status</th>
                {seesAll && <th className={th}>Assigned to</th>}
                <th className={`${th} text-right`}>Calls made</th>
                <th className={`${th} text-right`}>Last tried</th>
              </tr>
            </thead>
            <tbody>
              {data.unreached.map((u) => (
                <tr key={u.lead.id} className="border-b border-[var(--ps-line)] last:border-0">
                  <td className={td}>
                    <Link href={`/leads/${u.lead.id}`} className="font-medium text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]">
                      {leadName(u.lead)}
                    </Link>
                  </td>
                  <td className={td}>{u.lead.city ?? "–"}</td>
                  <td className={td}>{u.stage ?? "–"}</td>
                  {seesAll && <td className={td}>{u.owner ?? "Unassigned"}</td>}
                  <td className={`${num} font-semibold`}>{u.calls}</td>
                  <td className={`${num} text-xs`}>{istDateTime(u.lastAt)}</td>
                </tr>
              ))}
              {data.unreached.length === 0 && (
                <tr>
                  <td colSpan={6} className={`${td} text-[var(--ps-ink-3)]`}>
                    None in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
