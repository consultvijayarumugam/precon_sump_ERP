"use client";

import { useAuth } from "@/components/auth-provider";
import { LiveBoardList } from "@/components/live-board";
import { NoAccess, PageHeader } from "@/components/ui";
import { TAGS } from "@/lib/tags";

/** The live status board (admin, live.view): updates by itself every few seconds. */
export default function LivePage() {
  const { can } = useAuth();
  if (!can(TAGS.LIVE_VIEW)) return <NoAccess tag={TAGS.LIVE_VIEW} />;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Live"
        subtitle="What each telecaller's and salesperson's phone is doing now, from the Precon Sump app. Updates by itself. Not reporting = no word from the phone for 5 minutes (phone off, no signal, or the app stopped by battery saving)."
      />
      <section className="rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-card)] p-4 shadow-xs sm:p-6">
        <LiveBoardList />
      </section>
      <p className="text-xs text-[var(--ps-ink-3)]">Only the call state and, when the number belongs to a lead, the lead are shared. Other numbers never leave the phone.</p>
    </div>
  );
}
