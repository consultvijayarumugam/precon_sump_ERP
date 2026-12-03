"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { DateRangeFilter, DAY_REPORT_PRESETS, presetRange, type DateRange } from "@/components/date-range-filter";
import { DayGrid, DetailDialog, ExportButtons, PeopleFilter } from "@/components/day-reports";
import { ErrorText } from "@/components/ui";
import { queryString } from "@/lib/api";
import { indiaToday } from "@/lib/date-range";
import {
  dayTitle,
  DIRECTION_LABELS,
  FLAG_SHORT,
  idsParam,
  istDateTime,
  istTime,
  ROLE_LABELS,
  talkCell,
  talkMetric,
  TALK_METRICS,
  talkTitle,
  type TalkDayCalls,
  type TalkMetric,
  type TalkReport,
} from "@/lib/day-reports";
import { TAGS } from "@/lib/tags";
import { useApi } from "@/lib/use-api";

type RoleFilter = "all" | "telecaller" | "sales";
const ROLES: { key: RoleFilter; label: string }[] = [
  { key: "all", label: "Everyone" },
  { key: "telecaller", label: "Telecallers" },
  { key: "sales", label: "Salespeople" },
];

const th = "px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ps-ink-3)]";
const td = "px-3 py-2.5 align-middle";
const num = `${td} text-right tabular-nums`;
const segment = (on: boolean) =>
  `rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${on ? "bg-[var(--ps-card)] text-[var(--ps-ink)] shadow-sm" : "text-[var(--ps-ink-2)]"}`;

/**
 * Talk-time by date (admin): real call durations synced from staff phones, for Today,
 * Yesterday, This week, This month, Last month, any single day or a custom range (India days).
 * Per person: totals, Last synced and a warning when a zero may not mean no work; then a
 * person x day grid (pick the figure), daily and per-person totals. Click a cell for that
 * day's calls.
 */
export function TalkTimeReport() {
  const { can } = useAuth();
  const [range, setRange] = useState<DateRange>(() => presetRange("today"));
  const [role, setRole] = useState<RoleFilter>("all");
  const [people, setPeople] = useState<string[]>([]);
  const [metric, setMetric] = useState<TalkMetric>("talk");
  const [cell, setCell] = useState<{ userId: string; day: string } | null>(null);
  const singleDay = range.preset === "custom" && range.from && range.from === range.to ? range.from : "";

  const filters = { from: range.from, to: range.to, role: role === "all" ? undefined : role, personIds: idsParam(people) };
  const { data, error } = useApi<TalkReport>(`/talk-time${queryString(filters)}`);
  const flagged = data?.people.filter((p) => p.flag) ?? [];
  const nameOf = (id: string) => data?.people.find((p) => p.id === id)?.fullName ?? "";

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-card)] p-4 shadow-xs sm:p-6" aria-labelledby="talk-time-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="talk-time-heading" className="text-[15px] font-semibold tracking-tight text-[var(--ps-ink)]">
            Talk-time
          </h2>
          <p className="mt-0.5 max-w-2xl text-xs text-[var(--ps-ink-3)]">
            Real call durations synced from staff phones, by India day. A zero only means no calls once that phone has synced: check Last synced and the warnings.
          </p>
        </div>
        {can(TAGS.REPORTS_EXPORT) && (
          <ExportButtons
            path="/talk-time/export"
            body={{ from: range.from, to: range.to, role: filters.role, personIds: people }}
            tables={[
              { key: "days", label: "Day by day" },
              { key: "people", label: "Per person" },
              { key: "calls", label: "Every call" },
            ]}
            fallbackName="precon-talk-time"
          />
        )}
      </header>

      <div>
        <DateRangeFilter key={`${range.preset}-${range.from}-${range.to}`} value={range} onChange={setRange} noun={["", ""]} presets={DAY_REPORT_PRESETS} />
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-xs font-medium text-[var(--ps-ink-3)]">
            One day
            <input
              type="date"
              value={singleDay}
              max={indiaToday()}
              onChange={(e) => e.target.value && setRange({ preset: "custom", from: e.target.value, to: e.target.value })}
              className="mt-1 block rounded-lg border border-[var(--ps-line)] bg-[var(--ps-card)] px-2 py-1.5 text-sm text-[var(--ps-ink)]"
            />
          </label>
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
            people={(data?.options ?? []).filter((o) => role === "all" || o.role === role).map((o) => ({ id: o.id, fullName: o.fullName, hint: ROLE_LABELS[o.role] }))}
            value={people}
            onChange={setPeople}
          />
        </div>
      </div>

      <ErrorText error={error} />
      {!data && !error && <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>}

      {flagged.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="status">
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="size-4" aria-hidden /> {flagged.length} {flagged.length === 1 ? "phone" : "phones"} not synced today: their zeros may not mean no work
          </p>
          <ul className="mt-1 space-y-0.5">
            {flagged.map((p) => (
              <li key={p.id}>
                <strong>{p.fullName}</strong> · {p.flagText}
                {p.lastSyncAt ? ` (last synced ${istDateTime(p.lastSyncAt)})` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && (
        <div className="relative -mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-[var(--ps-line)]">
                <th className={th}>Person</th>
                <th className={`${th} text-right`}>Talk-time</th>
                <th className={`${th} text-right`}>Calls</th>
                <th className={`${th} text-right`}>Connected</th>
                <th className={`${th} text-right`}>Avg per connected</th>
                <th className={`${th} text-right`}>First call</th>
                <th className={`${th} text-right`}>Last call</th>
                <th className={`${th} text-right`}>Last synced</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.id} className="border-b border-[var(--ps-line)] last:border-0">
                  <td className={`${td} font-medium text-[var(--ps-ink)]`}>
                    {p.fullName}
                    <span className="ml-1.5 text-[11px] font-normal text-[var(--ps-ink-3)]">{ROLE_LABELS[p.role]}</span>
                  </td>
                  <td className={`${num} font-semibold text-[var(--ps-ink)]`}>{talkCell(p.totals.talkSeconds)}</td>
                  <td className={`${num} text-[var(--ps-ink-2)]`}>{p.totals.calls}</td>
                  <td className={`${num} text-[var(--ps-ink-2)]`}>{p.totals.connected}</td>
                  <td className={`${num} text-[var(--ps-ink-2)]`}>{p.totals.avgConnectedSeconds === null ? "–" : talkCell(p.totals.avgConnectedSeconds)}</td>
                  <td className={`${num} text-xs text-[var(--ps-ink-2)]`}>{data.days.length > 1 ? istDateTime(p.totals.firstCallAt) : istTime(p.totals.firstCallAt)}</td>
                  <td className={`${num} text-xs text-[var(--ps-ink-2)]`}>{data.days.length > 1 ? istDateTime(p.totals.lastCallAt) : istTime(p.totals.lastCallAt)}</td>
                  <td className={`${td} text-right text-xs`}>
                    <span className="text-[var(--ps-ink-3)]">{p.lastSyncAt ? istDateTime(p.lastSyncAt) : "Never"}</span>
                    {p.flag && (
                      <span
                        title={p.flagText ?? undefined}
                        className={`ml-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          p.flag === "tracking_off" ? "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300" : "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                        }`}
                      >
                        {FLAG_SHORT[p.flag]}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {data.people.length === 0 && (
                <tr>
                  <td colSpan={8} className={`${td} text-[var(--ps-ink-3)]`}>
                    Nobody matches these filters.
                  </td>
                </tr>
              )}
            </tbody>
            {data.people.length > 1 && (
              <tfoot>
                <tr className="border-t border-[var(--ps-line)]">
                  <td className={`${td} font-semibold text-[var(--ps-ink)]`}>Team</td>
                  <td className={`${num} font-semibold text-[var(--ps-ink)]`}>{talkCell(data.totals.talkSeconds)}</td>
                  <td className={`${num} font-semibold text-[var(--ps-ink)]`}>{data.totals.calls}</td>
                  <td className={`${num} font-semibold text-[var(--ps-ink)]`}>{data.totals.connected}</td>
                  <td className={`${num} text-[var(--ps-ink-2)]`}>{data.totals.avgConnectedSeconds === null ? "–" : talkCell(data.totals.avgConnectedSeconds)}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {data && data.people.length > 0 && (
        <div className="space-y-2 border-t border-[var(--ps-line)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--ps-ink)]">Day by day</h3>
            <div className="flex flex-wrap rounded-lg bg-[var(--ps-tint-50)] p-0.5" role="group" aria-label="Figure shown in each day">
              {TALK_METRICS.map((m) => (
                <button key={m.key} type="button" aria-pressed={metric === m.key} onClick={() => setMetric(m.key)} className={segment(metric === m.key)}>
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <DayGrid
            corner="Person"
            days={data.days}
            heat={metric !== "first" && metric !== "last"}
            rows={data.people.map((p) => ({
              id: p.id,
              label: p.fullName,
              sub: p.flag ? FLAG_SHORT[p.flag] : ROLE_LABELS[p.role],
              cells: p.byDay.map((s, i) => ({ ...talkMetric(s, metric), title: talkTitle(s, p.pendingByDay[i]), pending: p.pendingByDay[i] && s.calls === 0 })),
              total: talkMetric(p.totals, metric).text,
            }))}
            dayTotals={data.dayTotals.map((s) => talkMetric(s, metric).text)}
            grandTotal={talkMetric(data.totals, metric).text}
            onCell={(userId, day) => setCell({ userId, day })}
            cellLabel={(row, day, text) => `${nameOf(row.id)}, ${dayTitle(day)}: ${TALK_METRICS.find((m) => m.key === metric)?.label} ${text}`}
          />
          <p className="text-xs text-[var(--ps-ink-3)]">
            Click a day to see its calls. <span aria-hidden>*</span> The phone hadn&apos;t synced since that day began, so its calls may still be missing.
          </p>
        </div>
      )}

      {cell && <DayCalls userId={cell.userId} name={nameOf(cell.userId)} day={cell.day} onClose={() => setCell(null)} />}
    </section>
  );
}

/** One person's synced calls on one day: lead, time, direction, duration, outcome. */
function DayCalls({ userId, name, day, onClose }: { userId: string; name: string; day: string; onClose: () => void }) {
  const { data, error } = useApi<TalkDayCalls>(`/talk-time/calls${queryString({ userId, date: day })}`);
  const talk = data?.calls.reduce((n, c) => n + c.durationSeconds, 0) ?? 0;
  return (
    <DetailDialog
      title={`${name || data?.person.fullName || "Calls"} · ${dayTitle(day)}`}
      subtitle={data ? `${data.calls.length} call${data.calls.length === 1 ? "" : "s"} · ${talkCell(talk)} talk · times in India time` : undefined}
      onClose={onClose}
    >
      <ErrorText error={error} />
      {!data && !error && <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>}
      {data?.calls.length === 0 && <p className="text-sm text-[var(--ps-ink-3)]">No synced calls that day.</p>}
      {data && data.calls.length > 0 && (
        <div className="relative -mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b border-[var(--ps-line)]">
                <th className={th}>Time</th>
                <th className={th}>Lead</th>
                <th className={th}>Direction</th>
                <th className={`${th} text-right`}>Duration</th>
                <th className={th}>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.calls.map((c) => (
                <tr key={c.id} className="border-b border-[var(--ps-line)] last:border-0">
                  <td className={`${td} tabular-nums`}>{istTime(c.startedAt)}</td>
                  <td className={td}>
                    {c.lead ? (
                      <Link href={`/leads/${c.lead.id}`} className="font-medium text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]">
                        {c.lead.name ?? c.lead.phone}
                      </Link>
                    ) : (
                      <span className="text-[var(--ps-ink-3)]">{c.phone}</span>
                    )}
                  </td>
                  <td className={td}>{DIRECTION_LABELS[c.direction]}</td>
                  <td className={`${num}`}>{c.durationSeconds > 0 ? talkCell(c.durationSeconds) : <span className="text-[var(--ps-ink-3)]">Not connected</span>}</td>
                  <td className={td}>
                    {c.outcomeText ?? <span className="text-[var(--ps-ink-3)]">–</span>}
                    {c.note && <span className="block text-xs text-[var(--ps-ink-3)]">{c.note}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DetailDialog>
  );
}
