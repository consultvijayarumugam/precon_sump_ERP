"use client";

import { PhoneMissed } from "lucide-react";
import Link from "next/link";
import { leadName, type MissedCalls } from "@/lib/calls";
import { istDateTime } from "@/lib/day-reports";
import { useApi } from "@/lib/use-api";

/**
 * "Missed calls": leads who called you and weren't answered, still waiting for a call back.
 * Each has a callback follow-up due now; it clears when you call the lead back (from the app)
 * or log the call. Hidden when there are none.
 */
export function MissedCallsCard() {
  const { data } = useApi<MissedCalls>("/calls/missed");
  if (!data || data.count === 0) return null;
  return (
    <section className="rounded-2xl border border-red-200 bg-red-50/60 p-4 shadow-xs dark:border-red-900 dark:bg-red-950/30 sm:p-5" aria-labelledby="missed-calls">
      <h2 id="missed-calls" className="flex items-center gap-2 text-[15px] font-semibold text-red-800 dark:text-red-200">
        <PhoneMissed className="size-4" aria-hidden /> Missed calls
        <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white tabular-nums">{data.count}</span>
      </h2>
      <p className="mt-0.5 text-xs text-red-800/80 dark:text-red-200/80">Leads who called you and weren&apos;t answered. Call them back.</p>
      <ul className="mt-2 divide-y divide-red-200/70 dark:divide-red-900/60">
        {data.items.slice(0, 5).map((m) => (
          <li key={m.followUpId} className="flex items-baseline justify-between gap-3 py-2 text-sm">
            <Link href={`/leads/${m.lead.id}`} className="font-medium text-[var(--ps-ink)] hover:underline">
              {leadName(m.lead)}
            </Link>
            <span className="shrink-0 text-xs text-[var(--ps-ink-3)]">
              {m.rejected ? "Rejected" : "Missed"} {istDateTime(m.missedAt)}
            </span>
          </li>
        ))}
      </ul>
      {data.count > 5 && (
        <Link href="/follow-ups" className="mt-1 inline-block text-sm font-medium text-red-800 hover:underline dark:text-red-200">
          All {data.count} in follow-ups
        </Link>
      )}
    </section>
  );
}
