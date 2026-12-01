import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, ToastAndroid, View } from 'react-native';
import { emitLeadsChanged } from '../data-events';
import { callUpdateBody, closesLead } from '../lib/after-call';
import type { ConstructionList } from '../lib/construction';
import type { PendingVoiceNote } from '../lib/pending-voice-notes';
import { leadLabel } from '../lib/phone';
import type { PipelineStage } from '../lib/sales';
import { CALL_OUTCOME_LABELS, CALL_OUTCOMES, defaultCallbackFor, type CallOutcome } from '../lib/workflow';
import { sendPending } from '../pending-voice-notes';
import { useSession, useUser } from '../session';
import { colors } from '../theme';
import { CallbackPicker } from './callback-picker';
import { Button, Chip, ErrorBanner, FieldLabel, inputStyle, Sheet } from './ui';
import { Recorder } from './voice-notes';

/** Fetched once when the sheet opens (it can open over any screen, so not tied to screen focus). */
function useLive<T>(path: string) {
  const { api } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<T>(path).then(setData, (err) => setError(err instanceof Error ? err.message : 'Could not load this.'));
  }, [api, path]);
  return { data, error };
}

export interface CallUpdateLead {
  id: string;
  name: string | null;
  phone: string;
  stage: { id: string; name: string } | null;
  constructionStage?: { id: string; name: string } | null;
  /** Who has the lead: only they (or an admin) change its status or construction stage. */
  assignedTo: { id: string; fullName: string } | null;
}

/**
 * After a call: outcome, lead status, construction stage, next callback, a quick note and a
 * voice note, saved together (POST /leads/:id/call-update, one transaction, all in the lead
 * history). Statuses and stages are fetched live. Changing them never reassigns the lead.
 * Skip leaves the lead marked "Call not updated" on the worklist.
 */
export function CallUpdateSheet({
  lead,
  placedAt,
  onSkip,
  onDone,
}: {
  lead: CallUpdateLead;
  /** When the dialer opened (pairs the outcome with the phone's call record). */
  placedAt?: string | null;
  onSkip: () => void;
  onDone: (result: { outcome: CallOutcome }) => void;
}) {
  const { api, upload } = useSession();
  const { user, can } = useUser();
  const stages = useLive<PipelineStage[]>('/pipeline-stages');
  const construction = useLive<ConstructionList>('/construction-stages');
  const noun = can('leads.receive_qualified') ? 'follow-up' : 'callback';
  const canLabel = can('leads.read_all') || lead.assignedTo?.id === user.id;

  const currentStage = lead.stage?.id ?? null;
  const currentConstruction = lead.constructionStage?.id ?? null;
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [stageId, setStageId] = useState<string | null>(currentStage);
  const [constructionId, setConstructionId] = useState<string | null>(currentConstruction);
  const [callback, setCallback] = useState<Date | null>(null);
  const [note, setNote] = useState('');
  const [voice, setVoice] = useState<PendingVoiceNote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The call saved but the voice note didn't: offer to retry it (it stays on the phone either way).
  const [savedButVoice, setSavedButVoice] = useState<CallOutcome | null>(null);
  const closes = closesLead(outcome);

  const statusChoices = (stages.data ?? []).filter((s) => s.isActive || s.id === currentStage);
  const constructionChoices = (construction.data?.stages ?? []).filter((c) => c.isActive || c.id === currentConstruction);

  async function sendVoice(o: CallOutcome) {
    if (!voice) return onDone({ outcome: o });
    try {
      await sendPending(upload, user.id, voice);
      emitLeadsChanged();
      onDone({ outcome: o });
    } catch (err) {
      setSavedButVoice(o);
      setError(`Call saved. ${err instanceof Error ? err.message : 'The voice note was not sent; it is kept on this phone.'}`);
    }
  }

  async function save() {
    if (!outcome) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/leads/${lead.id}/call-update`, {
        method: 'POST',
        body: callUpdateBody({
          outcome,
          note,
          callback,
          stage: { current: currentStage, picked: canLabel ? stageId : currentStage },
          construction: { current: currentConstruction, picked: canLabel ? constructionId : currentConstruction },
          placedAt,
        }),
      });
      ToastAndroid.show('Call updated', ToastAndroid.SHORT);
      emitLeadsChanged();
      await sendVoice(outcome);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the call update.');
    } finally {
      setBusy(false);
    }
  }

  async function retryVoice() {
    if (!savedButVoice) return;
    setBusy(true);
    setError(null);
    await sendVoice(savedButVoice);
    setBusy(false);
  }

  if (savedButVoice) {
    return (
      <Sheet title={`Voice note not sent: ${leadLabel(lead)}`} onClose={() => onDone({ outcome: savedButVoice })}>
        <ErrorBanner message={error} />
        <Text style={styles.hint}>It is kept on this phone and also waits on the lead page, where you can send it later.</Text>
        <Button testID="retry-voice" label="Try sending again" icon="refresh" onPress={retryVoice} busy={busy} style={styles.save} />
        <Button label="Close" tone="secondary" onPress={() => onDone({ outcome: savedButVoice })} style={styles.gap} />
      </Sheet>
    );
  }

  return (
    <Sheet
      title={`How did the call go? ${leadLabel(lead)}`}
      onClose={onSkip}
      footer={
        <>
          <ErrorBanner message={error} />
          <Button testID="save-call-update" label="Save" icon="checkmark" onPress={save} disabled={!outcome} busy={busy} />
          <Button testID="skip-call-update" label="Skip for now" tone="secondary" style={styles.gap} onPress={onSkip} disabled={busy} />
        </>
      }
    >
      <FieldLabel>Call outcome</FieldLabel>
      <View style={styles.grid}>
        {CALL_OUTCOMES.map((o) => (
          <Pressable
            key={o}
            testID={`update-outcome-${o}`}
            onPress={() => {
              setOutcome(o);
              setCallback(defaultCallbackFor(o));
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: outcome === o }}
            style={[styles.outcome, outcome === o && { backgroundColor: closesLead(o) ? colors.red : o === 'INTERESTED' ? colors.green : colors.blue, borderColor: 'transparent' }]}
          >
            <Text style={[styles.outcomeText, outcome === o && styles.outcomeOn]}>{CALL_OUTCOME_LABELS[o]}</Text>
          </Pressable>
        ))}
      </View>

      <FieldLabel>Lead status</FieldLabel>
      {closes ? (
        <Text style={styles.warning}>This outcome closes the lead as Lost.</Text>
      ) : !canLabel ? (
        <Text style={styles.hint}>
          {lead.stage?.name ?? 'No status'} · only {lead.assignedTo?.fullName ?? 'its owner'} or an admin can change it.
        </Text>
      ) : (
        <View style={styles.chips} testID="update-status">
          {statusChoices.map((s) => (
            <Chip
              key={s.id}
              testID={`update-status-${s.name}`}
              label={s.id === currentStage ? `${s.name} (now)` : s.name}
              active={stageId === s.id}
              onPress={() => setStageId(s.id)}
              tone={s.kind === 'WON' ? 'good' : s.kind === 'LOST' ? 'danger' : undefined}
            />
          ))}
          {stages.error && <ErrorBanner message={stages.error} />}
        </View>
      )}

      <FieldLabel>Construction stage</FieldLabel>
      {!canLabel ? (
        <Text style={styles.hint}>{lead.constructionStage?.name ?? 'Not known'}</Text>
      ) : (
        <View style={styles.chips} testID="update-construction">
          <Chip
            testID="update-construction-none"
            label={`${construction.data?.notKnown.name ?? 'Not known'}${currentConstruction === null ? ' (now)' : ''}`}
            active={constructionId === null}
            onPress={() => setConstructionId(null)}
          />
          {constructionChoices.map((c) => (
            <Chip
              key={c.id}
              testID={`update-construction-${c.name}`}
              label={c.id === currentConstruction ? `${c.name} (now)` : c.name}
              active={constructionId === c.id}
              onPress={() => setConstructionId(c.id)}
            />
          ))}
        </View>
      )}

      {outcome && !closes && (
        <>
          <FieldLabel>{`Next ${noun}`}</FieldLabel>
          <CallbackPicker value={callback} onChange={setCallback} allowNone noun={noun} />
        </>
      )}

      <FieldLabel>Quick note (optional)</FieldLabel>
      <TextInput testID="update-note" style={inputStyle} value={note} onChangeText={setNote} placeholder="What did they say?" placeholderTextColor={colors.ink3} maxLength={1000} multiline />

      <View style={styles.voice}>
        <View style={styles.voiceHead}>
          <Ionicons name="mic-outline" size={18} color={colors.ink2} />
          <Text style={styles.voiceTitle}>Voice note (optional)</Text>
        </View>
        <Recorder leadId={lead.id} mode="attach" onAttached={setVoice} onTypeNote={() => undefined} />
      </View>

      <Text style={styles.skipHint}>Skipping marks the lead “Call not updated” in your list until you update it.</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  outcome: { minHeight: 48, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card, justifyContent: 'center' },
  outcomeText: { fontSize: 15, fontWeight: '700', color: colors.ink },
  outcomeOn: { color: '#FFFFFF' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  warning: { fontSize: 14, fontWeight: '700', color: colors.red },
  hint: { fontSize: 14, color: colors.ink3 },
  voice: { marginTop: 14, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.card },
  voiceHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingTop: 12 },
  voiceTitle: { fontSize: 14, fontWeight: '700', color: colors.ink2 },
  save: { marginTop: 16 },
  gap: { marginTop: 10 },
  skipHint: { fontSize: 12, color: colors.ink3, textAlign: 'center', marginTop: 8 },
});
