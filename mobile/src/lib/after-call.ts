// The after-call update sheet (POST /leads/:id/call-update): when it opens, and what one Save sends.
// Pure, so it's tested; the sheet is components/call-update-sheet.tsx.
import type { CallOutcome } from './workflow.ts';

/** As in workflow.ts: these close the lead as Lost (kept here so this file stays runnable on its own in tests). */
const CLOSING_OUTCOMES: CallOutcome[] = ['NOT_INTERESTED', 'WRONG_NUMBER'];

/** A call the app placed from a lead, waiting for its update (kept on the phone). */
export interface PlacedCall {
  leadId: string;
  leadName: string;
  /** When the dialer opened (ISO). */
  placedAt: string;
}

/** After this long the sheet doesn't pop up by itself any more (the lead keeps its "call not updated" marker). */
export const AFTER_CALL_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** Open the sheet now? Only for a call placed recently (and never one from the future: clock changes). */
export function shouldOpenAfterCall(placed: PlacedCall | null, now = Date.now()): boolean {
  if (!placed) return false;
  const age = now - Date.parse(placed.placedAt);
  return Number.isFinite(age) && age >= -60_000 && age <= AFTER_CALL_MAX_AGE_MS;
}

export const closesLead = (outcome: CallOutcome | null) => outcome !== null && CLOSING_OUTCOMES.includes(outcome);

/**
 * The body for one Save. The lead status and construction stage are sent only when the
 * person changed them (the server then leaves them, and its first-call rule, alone).
 * A closing outcome makes the lead Lost on the server, so no status or callback is sent.
 */
export function callUpdateBody(input: {
  outcome: CallOutcome;
  note: string;
  callback: Date | null;
  stage: { current: string | null; picked: string | null };
  construction: { current: string | null; picked: string | null };
  placedAt?: string | null;
}) {
  const closes = closesLead(input.outcome);
  const body: Record<string, unknown> = { outcome: input.outcome };
  const note = input.note.trim();
  if (note) body.note = note;
  if (!closes && input.callback) body.nextCallbackAt = input.callback.toISOString();
  if (!closes && input.stage.picked && input.stage.picked !== input.stage.current) body.stageId = input.stage.picked;
  if (input.construction.picked !== input.construction.current) body.constructionStageId = input.construction.picked;
  if (input.placedAt) body.placedAt = input.placedAt;
  return body;
}

/** "Call not updated" on a worklist card: the person tapped Call and saved no outcome. */
export const notUpdatedLabel = (at: string | null | undefined) => (at ? 'Call not updated' : null);
