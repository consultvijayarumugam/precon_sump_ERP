"use client";

import { Phone, PhoneIncoming, Radio, WifiOff } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorText } from "@/components/ui";
import { agoText, clockOffset, leadName, timerText, type LiveBoard, type LiveStatus } from "@/lib/calls";
import { ROLE_LABELS } from "@/lib/day-reports";
import { api } from "@/lib/api";
import { useNow } from "@/lib/use-now";

/** How often the board asks the server again (only while the tab is visible). */
const POLL_MS = 5000;

/** The live board's data, fetched again every few seconds without reloading the page. */
export function useLiveBoard(enabled = true) {
  const [state, setState] = useState<{ data: LiveBoard | null; error: string | null; offset: number }>({ data: null, error: null, offset: 0 });
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      api<LiveBoard>("/live")
        // Timers follow the server's clock, not this computer's.
        .then((data) => alive && setState({ data, error: null, offset: clockOffset(data.serverTime, Date.now()) }))
        .catch((err) => alive && setState((s) => ({ ...s, error: err instanceof Error ? err.message : "Could not load the live board" })));
    };
    load();
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [enabled]);
  return state;
}

const DOT: Record<LiveStatus, string> = {
  on_call: "bg-emerald-500",
  ringing: "bg-amber-500 animate-pulse",
  idle: "bg-sky-500",
  offline: "bg-red-500",
  off: "bg-neutral-300 dark:bg-neutral-600",
};
const PILL: Record<LiveStatus, string> = {
  on_call: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
  ringing: "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  idle: "bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300",
  offline: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300",
  off: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400",
};

/** What to show beside a person's status: the running timer, time since the last call, or when they last reported. */
function detail(p: LiveBoard["people"][number], now: number) {
  if (p.status === "on_call" && p.since) return timerText(p.since, now);
  if (p.status === "ringing" && p.since) return `ringing ${timerText(p.since, now)}`;
  if (p.status === "idle") return p.lastCallEndedAt ? `last call ended ${agoText(p.lastCallEndedAt, now)}` : "no call yet";
  if (p.status === "offline") return p.lastReportAt ? `last heard ${agoText(p.lastReportAt, now)}` : "never reported";
  return "logged out or not set up on the phone";
}

/** The full board: everyone, on a call first. */
export function LiveBoardList({ compact = false }: { compact?: boolean }) {
  const { data, error, offset } = useLiveBoard();
  const now = useNow(1000) + offset;
  if (error) return <ErrorText error={error} />;
  if (!data) return <p className="text-sm text-[var(--ps-ink-3)]">Loading…</p>;
  const people = compact ? data.people.filter((p) => p.status !== "off") : data.people;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-xs font-semibold" aria-live="polite">
        <span className={`rounded-full px-2.5 py-1 ${PILL.on_call}`}>{data.counts.onCall} on a call</span>
        {data.counts.ringing > 0 && <span className={`rounded-full px-2.5 py-1 ${PILL.ringing}`}>{data.counts.ringing} ringing</span>}
        <span className={`rounded-full px-2.5 py-1 ${PILL.idle}`}>{data.counts.idle} idle</span>
        <span className={`rounded-full px-2.5 py-1 ${PILL.offline}`}>{data.counts.offline} not reporting</span>
        {!compact && <span className={`rounded-full px-2.5 py-1 ${PILL.off}`}>{data.counts.off} off</span>}
      </div>
      <ul className="divide-y divide-[var(--ps-line)]">
        {people.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2.5">
            <span className={`size-2.5 shrink-0 rounded-full ${DOT[p.status]}`} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-[var(--ps-ink)]">
                {p.fullName}
                <span className="ml-1.5 text-[11px] font-normal text-[var(--ps-ink-3)]">{ROLE_LABELS[p.role]}</span>
              </span>
              {(p.status === "on_call" || p.status === "ringing") && (
                <span className="flex items-center gap-1 text-sm text-[var(--ps-ink-2)]">
                  {p.status === "on_call" ? <Phone className="size-3.5" aria-hidden /> : <PhoneIncoming className="size-3.5" aria-hidden />}
                  {p.lead ? (
                    <Link href={`/leads/${p.lead.id}`} className="truncate text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]">
                      {leadName(p.lead)}
                    </Link>
                  ) : (
                    <span className="text-[var(--ps-ink-3)]">not a lead&apos;s number</span>
                  )}
                </span>
              )}
              {!compact && p.status === "offline" && p.device && <span className="block text-xs text-[var(--ps-ink-3)]">{p.device}</span>}
            </span>
            <span className="text-right">
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${PILL[p.status]}`}>
                {p.status === "offline" && <WifiOff className="size-3" aria-hidden />}
                {p.statusText}
              </span>
              <span className={`block text-xs tabular-nums ${p.status === "on_call" ? "text-base font-bold text-emerald-700 dark:text-emerald-400" : "text-[var(--ps-ink-3)]"}`}>{detail(p, now)}</span>
            </span>
          </li>
        ))}
        {people.length === 0 && <li className="py-3 text-sm text-[var(--ps-ink-3)]">Nobody is reporting yet. Live status starts when staff log in to the Precon Sump app.</li>}
      </ul>
    </div>
  );
}

/** Dashboard card: who's on a call right now. */
export function LiveCard() {
  return (
    <section className="rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-card)] p-4 shadow-xs sm:p-5" aria-labelledby="live-card">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="live-card" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[var(--ps-ink)]">
          <Radio className="size-4 text-emerald-600" aria-hidden /> Live now
        </h2>
        <Link href="/live" className="text-sm font-medium text-[var(--ps-blue-600)] hover:underline dark:text-[var(--ps-mark)]">
          Full board
        </Link>
      </div>
      <LiveBoardList compact />
    </section>
  );
}
