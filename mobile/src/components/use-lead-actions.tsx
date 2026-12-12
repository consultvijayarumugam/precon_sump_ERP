import { ReactNode, useState } from 'react';
import { Linking, ToastAndroid } from 'react-native';
import { rememberPlacedCall } from '../after-call';
import { markCallPlaced } from '../call-sync';
import { CallUpdateSheet } from './call-update-sheet';
import { emitLeadsChanged } from '../data-events';
import { telNumber, leadLabel } from '../lib/phone';
import type { ProductInterest } from '../lib/workflow';
import { useSession, useUser } from '../session';
import { CallbackSheet, LogCallSheet, QualifySheet, WhatsAppSheet } from './sheets';

export interface ActionLead {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  productInterest: ProductInterest | null;
  sumpSizeLitres: number | null;
  nextCallbackAt: string | null;
  /** WHATSAPP leads open their chat in one tap. */
  source?: string;
  /** For the after-call update sheet (current labels, who has the lead). */
  stage?: { id: string; name: string } | null;
  constructionStage?: { id: string; name: string } | null;
  assignedTo?: { id: string; fullName: string } | null;
}

type Open = 'log' | 'callback' | 'qualify' | 'whatsapp' | 'update' | null;

/**
 * Call, WhatsApp, log outcome, callback and qualify for one lead, shared by
 * the worklist and the lead page. Render `sheets` once alongside the buttons.
 */
export function useLeadActions(
  lead: ActionLead,
  handlers: { onChanged: () => void; onHandedOver?: () => void },
  options: { incomingCall?: { calledAt: string; durationSeconds: number } } = {},
) {
  const { api } = useSession();
  const { can, user } = useUser();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const canLog = can('followups.write');
  const [opening, setOpening] = useState(false);
  const whatsAppLead = lead.source === 'WHATSAPP';
  /** Salespeople plan follow-ups; telecallers set callbacks. Same endpoint. */
  const followUpNoun: 'callback' | 'follow-up' = can('leads.receive_qualified') ? 'follow-up' : 'callback';

  /**
   * WhatsApp leads came from a chat, so one tap goes straight back to it. The
   * server logs it on the lead ("Chat opened") and gives the wa.me link.
   * If that fails, the template sheet opens instead so they're never stuck.
   */
  async function openChat() {
    if (opening) return;
    setOpening(true);
    try {
      const { url } = await api<{ url: string }>(`/leads/${lead.id}/whatsapp`, { method: 'POST', body: {} });
      await Linking.openURL(url);
      handlers.onChanged();
    } catch (err) {
      ToastAndroid.show(err instanceof Error ? err.message : 'Could not open WhatsApp', ToastAndroid.LONG);
      setOpen('whatsapp');
    } finally {
      setOpening(false);
    }
  }

  /**
   * Opens the dialer and logs the attempt. The after-call update sheet opens when they come
   * back to the app (components/after-call-host.tsx), from whichever screen.
   */
  async function call() {
    const tel = telNumber(lead.phone);
    if (!tel) {
      ToastAndroid.show(`${lead.phone} can't be dialled`, ToastAndroid.SHORT);
      return;
    }
    // Saved before leaving the app, so the sheet still opens if Android closes the app mid-call.
    if (canLog) await rememberPlacedCall(user.id, { leadId: lead.id, leadName: leadLabel(lead), placedAt: new Date().toISOString() });
    markCallPlaced(lead.id);
    api(`/leads/${lead.id}/call-attempts`, { method: 'POST' }).then(handlers.onChanged, () => undefined); // never get in the way of the call
    Linking.openURL(`tel:${tel}`).catch(() => ToastAndroid.show('This phone could not open the dialer', ToastAndroid.LONG));
  }

  let sheets: ReactNode = null;
  if (open === 'update') {
    sheets = (
      <CallUpdateSheet
        lead={{ id: lead.id, name: lead.name, phone: lead.phone, stage: lead.stage ?? null, constructionStage: lead.constructionStage ?? null, assignedTo: lead.assignedTo ?? null }}
        onSkip={close}
        onDone={({ outcome }) => {
          handlers.onChanged();
          emitLeadsChanged();
          setOpen(outcome === 'INTERESTED' && can('leads.qualify') && lead.assignedTo?.id === user.id ? 'qualify' : null);
        }}
      />
    );
  } else if (open === 'log') {
    sheets = (
      <LogCallSheet
        leadId={lead.id}
        leadName={leadLabel(lead)}
        incomingCall={options.incomingCall}
        noun={followUpNoun}
        onClose={close}
        onDone={({ interested }) => {
          handlers.onChanged();
          setOpen(interested && can('leads.qualify') ? 'qualify' : null);
        }}
      />
    );
  } else if (open === 'callback') {
    sheets = (
      <CallbackSheet
        leadId={lead.id}
        leadName={leadLabel(lead)}
        current={lead.nextCallbackAt}
        noun={followUpNoun}
        onClose={close}
        onDone={() => {
          close();
          handlers.onChanged();
        }}
      />
    );
  } else if (open === 'qualify') {
    sheets = (
      <QualifySheet
        lead={lead}
        onClose={close}
        onDone={(handedTo) => {
          close();
          ToastAndroid.show(`${leadLabel(lead)} handed to ${handedTo}`, ToastAndroid.LONG);
          handlers.onChanged();
          handlers.onHandedOver?.();
        }}
      />
    );
  } else if (open === 'whatsapp') {
    sheets = (
      <WhatsAppSheet
        leadId={lead.id}
        leadName={leadLabel(lead)}
        onClose={close}
        onDone={() => {
          close();
          handlers.onChanged();
        }}
      />
    );
  }

  return {
    call: () => void call(),
    /** The after-call update sheet for this lead (e.g. from its "Call not updated" marker). */
    updateCall: () => setOpen('update'),
    whatsapp: whatsAppLead ? () => void openChat() : () => setOpen('whatsapp'),
    /** The template sheet, also on a long press of a one-tap button. */
    whatsappTemplates: () => setOpen('whatsapp'),
    whatsAppLead,
    opening,
    followUpNoun,
    logCall: () => setOpen('log'),
    callback: () => setOpen('callback'),
    qualify: () => setOpen('qualify'),
    sheets,
    /** Whether one of the sheets is showing. */
    sheetOpen: open !== null,
    canLog,
    canQualify: can('leads.qualify'),
  };
}
