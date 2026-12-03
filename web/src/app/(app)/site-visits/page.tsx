"use client";

import { MapPin } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { CheckInButton, VisitsMap } from "@/components/check-in";
import { DateRangeFilter, DAY_REPORT_PRESETS, presetRange, type DateRange } from "@/components/date-range-filter";
import { DayGrid, DetailDialog, ExportButtons, PeopleFilter } from "@/components/day-reports";
import { SiteVisitForm } from "@/components/site-visit-form";
import { buttonClass, ErrorText, NoAccess, PageHeader, panelClass, secondaryButtonClass, TagChip } from "@/components/ui";
import { apiPost, queryString } from "@/lib/api";
import { dayTitle, idsParam, istDateTime, istTime, type VisitReport } from "@/lib/day-reports";
import { formatDateOnly } from "@/lib/finance";
import { SiteVisit, SiteVisitTag } from "@/lib/service";
import { TAGS } from "@/lib/tags";
import { useApi } from "@/lib/use-api";

const th = "px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ps-ink-3)]";
const td = "px-3 py-2.5 align-middle";
const num = `${td} text-right tabular-nums`;

/**
 * Site visits (#18): filters (salespeople, India-day presets or a custom range, tags) that
 * the counts, summary, day-by-day grid, map and list all follow. Admins see everyone and can
 * export; salespeople see only their own visits (the API enforces it too).
 */
export default function SiteVisitsPage() {
  const { can, operations } = useAuth();
  const canRead = can(TAGS.SITEVISIT_READ);
  const ownOnly = can(TAGS.LEADS_RECEIVE_QUALIFIED) && !can(TAGS.LEADS_READ_ALL);
  const [tagId, setTagId] = useState("");
  const [range, setRange] = useState<DateRange>(() => presetRange("month"));
  const [people, setPeople] = useState<string[]>([]);
  const [cell, setCell] = useState<{ personId: string; day: string } | null>(null);
  const [adding, setAdding] = useState(false);

  const filters = { from: range.from, to: range.to, personIds: ownOnly ? undefined : idsParam(people), tagId: tagId || undefined };
  const qs = queryString(filters);
  const tags = useApi<SiteVisitTag[]>(canRead ? "/site-visit-tags?includeInactive=true" : null);
  const visits = useApi<SiteVisit[]>(canRead ? `/site-visits${qs}` : null);
  const report = useApi<VisitReport>(canRead ? `/site-visits/report${qs}` : null);
  const reload = () => {
    visits.reload();
    report.reload();
  };
  if (!canRead) return <NoAccess tag={TAGS.SITEVISIT_READ} />;
  const r = report.data;
  const located = visits.data?.filter((v) => v.latitude !== null).length ?? 0;
  const nameOf = (id: string) => r?.people.find((p) => p.id === id)?.fullName ?? r?.salespeople.find((p) => p.id === id)?.fullName ?? "";

  return (
    <>
      <PageHeader
        title="Site visits"
        subtitle={ownOnly ? "Your visits. Days are India time." : "Every salesperson's visits, per person and per day. Days are India time."}
        action={
          <div className="flex gap-2">
            {can(TAGS.SITEVISIT_MANAGE_TAGS) && <Link href="/site-visits/tags" className={secondaryButtonClass}>Manage tags</Link>}
            {/* The free-form visit (not tied to a lead) belongs to the operations modules. */}
            {operations && can(TAGS.SITEVISIT_WRITE) && !adding && (
              <button className={buttonClass} onClick={() => setAdding(true)}>
                Record visit
              </button>
            )}
          </div>
        }
      />
      {can(TAGS.SITEVISIT_WRITE) && (
        <section className={`${panelClass} mb-6 p-4`}>
          <h2 className="mb-2 font-semibold">Check in at a lead&apos;s site</h2>
          <CheckInButton onCheckedIn={reload} />
        </section>
      )}
      {adding && (
        <div className="mb-6">
          <SiteVisitForm
            submitLabel="Save visit"
            onCancel={() => setAdding(false)}
            onSubmit={async (values) => {
              await apiPost("/site-visits", values);
              setAdding(false);
              reload();
              tags.reload();
            }}
          />
        </div>
      )}

      <DateRangeFilter value={range} onChange={setRange} count={visits.data?.length} noun={["visit", "visits"]} presets={DAY_REPORT_PRESETS} />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-4">
          {!ownOnly && (
            <PeopleFilter
              label="Salesperson"
              allLabel="All salespeople"
              people={r?.salespeople ?? []}
              value={people}
              onChange={setPeople}
            />
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-xs font-medium text-[var(--ps-ink-3)]">Tag:</span>
            <button
              className={`rounded-full border px-2 py-0.5 text-xs ${tagId === "" ? "border-neutral-900 dark:border-white" : "border-neutral-300 dark:border-neutral-700"}`}
              onClick={() => setTagId("")}
            >
              All
            </button>
            {tags.data?.map((t) => (
              <TagChip key={t.id} tag={t} selected={tagId === t.id} onClick={() => setTagId(tagId === t.id ? "" : t.id)} />
            ))}
          </div>
        </div>
        {can(TAGS.REPORTS_EXPORT) && (
          <ExportButtons
            path="/site-visits/export"
            body={{ from: range.from, to: range.to, personIds: ownOnly ? undefined : people, tagId: tagId || undefined }}
            tables={[
              { key: "visits", label: "Visits" },
              { key: "summary", label: "Summary" },
              { key: "days", label: "Day by day" },
            ]}
            fallbackName="precon-site-visits"
          />
        )}
      </div>

      <ErrorText error={visits.error ?? report.error ?? tags.error} />

      {r && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="visit-counts">
            {[
              { label: "Visits", value: r.total },
              { label: "With GPS check-in", value: r.withGps },
              { label: "Distinct leads visited", value: r.distinctLeads },
              { label: ownOnly ? "Days with a visit" : "Salespeople with a visit", value: ownOnly ? r.dayTotals.filter((n) => n > 0).length : r.people.filter((p) => p.total > 0).length },
            ].map((t) => (
              <div key={t.label} className={`${panelClass} p-4`}>
                <p className="text-2xl font-bold tracking-tight tabular-nums">{t.value.toLocaleString("en-IN")}</p>
                <p className="text-sm text-[var(--ps-ink-2)]">{t.label}</p>
              </div>
            ))}
          </div>

          {!ownOnly && (
            <section className={`${panelClass} mb-6 p-4`} aria-labelledby="visit-summary">
              <h2 id="visit-summary" className="mb-2 font-semibold">
                By salesperson
              </h2>
              <div className="relative -mx-1 overflow-x-auto px-1">
                <table className="w-full min-w-[680px] text-sm">
                  <thead>
                    <tr className="border-b border-[var(--ps-line)]">
                      <th className={th}>Salesperson</th>
                      <th className={`${th} text-right`}>Visits</th>
                      <th className={`${th} text-right`}>With GPS</th>
                      <th className={`${th} text-right`}>Distinct leads</th>
                      <th className={`${th} text-right`}>First check-in</th>
                      <th className={`${th} text-right`}>Last check-in</th>
                      <th className={th}>
                        <span className="sr-only">Filter</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.people.map((p) => (
                      <tr key={p.id} className="border-b border-[var(--ps-line)] last:border-0">
                        <td className={`${td} font-medium`}>{p.fullName}</td>
                        <td className={`${num} font-semibold`}>{p.total}</td>
                        <td className={num}>{p.withGps}</td>
                        <td className={num}>{p.distinctLeads}</td>
                        <td className={`${num} text-xs text-[var(--ps-ink-2)]`}>{istDateTime(p.firstCheckInAt)}</td>
                        <td className={`${num} text-xs text-[var(--ps-ink-2)]`}>{istDateTime(p.lastCheckInAt)}</td>
                        <td className={`${td} text-right`}>
                          {people.length === 1 && people[0] === p.id ? (
                            <button type="button" className="text-xs font-semibold text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]" onClick={() => setPeople([])}>
                              Show everyone
                            </button>
                          ) : (
                            <button type="button" className="text-xs font-semibold text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]" onClick={() => setPeople([p.id])}>
                              Only {p.fullName.split(" ")[0]}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {r.people.length === 0 && (
                      <tr>
                        <td colSpan={7} className={`${td} text-[var(--ps-ink-3)]`}>
                          No salespeople yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {r.people.length > 1 && (
                    <tfoot>
                      <tr className="border-t border-[var(--ps-line)]">
                        <td className={`${td} font-semibold`}>Team</td>
                        <td className={`${num} font-semibold`}>{r.total}</td>
                        <td className={`${num} font-semibold`}>{r.withGps}</td>
                        <td className={`${num} font-semibold`}>{r.distinctLeads}</td>
                        <td colSpan={3} />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {visits.data && visits.data.length > 0 && (
        <section className={`${panelClass} mb-6 p-4`}>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Where the visits were</h2>
            <span className="text-xs text-neutral-500">
              {located} of {visits.data.length} with a GPS check-in · tap a pin to open the visit
            </span>
          </div>
          <VisitsMap visits={visits.data} height={400} link emptyText="None of these visits has a GPS location yet." />
        </section>
      )}

      {r && r.days.length > 0 && r.people.length > 0 && (
        <section className={`${panelClass} mb-6 p-4`} aria-labelledby="visit-days">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="visit-days" className="font-semibold">
              Day by day
            </h2>
            <span className="text-xs text-[var(--ps-ink-3)]">Visits per day · 0 = no visit that day · click a number to see those visits</span>
          </div>
          <DayGrid
            corner="Salesperson"
            days={r.days}
            rows={r.people.map((p) => ({
              id: p.id,
              label: p.fullName,
              cells: p.byDay.map((n) => ({ text: String(n), value: n })),
              total: String(p.total),
            }))}
            dayTotals={r.dayTotals.map(String)}
            grandTotal={String(r.total)}
            onCell={(personId, day) => setCell({ personId, day })}
            cellLabel={(row, day, text) => `${nameOf(row.id)}, ${dayTitle(day)}: ${text} visit${text === "1" ? "" : "s"}`}
          />
        </section>
      )}

      {visits.data?.length === 0 && <p className="text-sm text-neutral-500">No site visits match.</p>}
      <ul className="space-y-2">
        {visits.data?.map((v) => (
          <li key={v.id} className="rounded-lg border border-neutral-200 bg-white shadow-xs p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{formatDateOnly(v.visitDate)}</span>
                <Link href={`/site-visits/${v.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {v.customerName}
                </Link>
                {v.tags.map((t) => (
                  <TagChip key={t.id} tag={t} />
                ))}
              </div>
              <span className="text-neutral-500">by {v.person.fullName}</span>
            </div>
            <p className="mt-1">{v.purpose}</p>
            {v.notes && <p className="mt-0.5 text-neutral-600 dark:text-neutral-400">{v.notes}</p>}
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500">
              {v.latitude !== null && v.checkedInAt && (
                <Link
                  href={`/site-visits/${v.id}`}
                  className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 font-medium text-brand-700 hover:bg-brand-100 dark:bg-brand-950 dark:text-brand-300"
                >
                  <MapPin className="size-3" aria-hidden /> Checked in {istDateTime(v.checkedInAt)} · view map
                </Link>
              )}
              <span>
                {v.siteAddress}
                {v.installation && ` · ${v.installation.orderNumberLabel} installation`}
              </span>
            </p>
          </li>
        ))}
      </ul>

      {cell && <DayVisits personId={cell.personId} name={nameOf(cell.personId)} day={cell.day} tagId={tagId} onClose={() => setCell(null)} />}
    </>
  );
}

/** One salesperson's visits on one day: lead, time, location, note. */
function DayVisits({ personId, name, day, tagId, onClose }: { personId: string; name: string; day: string; tagId: string; onClose: () => void }) {
  const { data, error } = useApi<SiteVisit[]>(`/site-visits${queryString({ personIds: personId, from: day, to: day, tagId: tagId || undefined })}`);
  const sorted = data ? [...data].sort((a, b) => (a.checkedInAt ?? a.createdAt).localeCompare(b.checkedInAt ?? b.createdAt)) : null;
  return (
    <DetailDialog title={`${name || "Visits"} · ${dayTitle(day)}`} subtitle={sorted ? `${sorted.length} visit${sorted.length === 1 ? "" : "s"} · times in India time` : undefined} onClose={onClose}>
      <ErrorText error={error} />
      {!data && !error && <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>}
      {sorted?.length === 0 && <p className="text-sm text-[var(--ps-ink-3)]">No visits that day.</p>}
      {sorted && sorted.length > 0 && (
        <>
          {sorted.some((v) => v.latitude !== null) && (
            <div className="mb-3">
              <VisitsMap visits={sorted} height={220} link />
            </div>
          )}
          <ol className="divide-y divide-[var(--ps-line)] text-sm">
            {sorted.map((v) => (
              <li key={v.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
                <span className="w-16 shrink-0 font-semibold tabular-nums text-[var(--ps-ink)]">{istTime(v.checkedInAt)}</span>
                <div className="min-w-0 flex-1">
                  {v.lead ? (
                    <Link href={`/leads/${v.lead.id}`} className="font-medium text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]">
                      {v.lead.name ?? v.lead.phone}
                    </Link>
                  ) : (
                    <span className="font-medium">{v.customerName}</span>
                  )}
                  <p className="text-xs text-[var(--ps-ink-3)]">
                    {v.latitude !== null && v.longitude !== null ? (
                      <Link href={`/site-visits/${v.id}`} className="inline-flex items-center gap-1 hover:underline">
                        <MapPin className="size-3" aria-hidden /> {v.latitude.toFixed(5)}, {v.longitude.toFixed(5)}
                        {v.accuracyMeters !== null && ` (±${v.accuracyMeters} m)`}
                      </Link>
                    ) : (
                      v.siteAddress
                    )}
                  </p>
                  {v.notes && <p className="mt-0.5 text-[var(--ps-ink-2)]">{v.notes}</p>}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </DetailDialog>
  );
}
