import { useEffect, useState } from 'react';
import { AppState, ToastAndroid } from 'react-native';
import { takePlacedCall } from '../after-call';
import { emitLeadsChanged } from '../data-events';
import { shouldOpenAfterCall, type PlacedCall } from '../lib/after-call';
import { leadLabel } from '../lib/phone';
import type { LeadDetail } from '../lib/workflow';
import { useSession, useUser } from '../session';
import { CallUpdateSheet } from './call-update-sheet';
import { QualifySheet } from './sheets';

/**
 * When the person comes back to the app after placing a call from a lead (Call on a lead,
 * a worklist card or a list row), opens the after-call update sheet for that lead, over
 * whichever screen is showing. Also on launch, in case Android closed the app during a
 * long call. "Interested" goes on to Qualify & hand over, as before.
 */
export function AfterCallHost() {
  const { api } = useSession();
  const { user, can } = useUser();
  const [open, setOpen] = useState<{ placed: PlacedCall; lead: LeadDetail } | null>(null);
  const [qualify, setQualify] = useState<LeadDetail | null>(null);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const placed = await takePlacedCall(user.id);
      if (!alive || !placed || !shouldOpenAfterCall(placed)) return;
      try {
        const lead = await api<LeadDetail>(`/leads/${placed.leadId}`);
        if (alive) setOpen({ placed, lead });
      } catch {
        ToastAndroid.show(`Couldn't open the call update for ${placed.leadName}. Update it from the lead.`, ToastAndroid.LONG);
      }
    };
    void check();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [api, user.id]);

  if (qualify) {
    return (
      <QualifySheet
        lead={qualify}
        onClose={() => setQualify(null)}
        onDone={(handedTo) => {
          ToastAndroid.show(`${leadLabel(qualify)} handed to ${handedTo}`, ToastAndroid.LONG);
          setQualify(null);
          emitLeadsChanged();
        }}
      />
    );
  }
  if (!open) return null;
  return (
    <CallUpdateSheet
      lead={open.lead}
      placedAt={open.placed.placedAt}
      onSkip={() => {
        setOpen(null);
        emitLeadsChanged(); // the "Call not updated" marker shows
      }}
      onDone={({ outcome }) => {
        const lead = open.lead;
        setOpen(null);
        if (outcome === 'INTERESTED' && can('leads.qualify') && lead.assignedTo?.id === user.id && !lead.qualifiedAt) setQualify(lead);
      }}
    />
  );
}
