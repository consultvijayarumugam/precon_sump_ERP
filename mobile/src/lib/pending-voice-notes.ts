// Voice notes recorded on this phone but not yet on the server (no signal, server error).
// They're copied out of the recorder's cache and listed here, so leaving the lead, closing
// the app or a failed upload never loses one. Pure list rules; the file work is in
// src/pending-voice-notes.ts.

export interface PendingVoiceNote {
  /** Unique per recording (the file name). */
  id: string;
  leadId: string;
  /** The kept copy in the app's documents folder. */
  uri: string;
  durationMs: number;
  recordedAt: string;
  /** Why the last try failed, shown next to it. */
  lastError?: string | null;
}

/** A phone keeps at most this many unsent notes (oldest dropped from the list). */
export const MAX_PENDING = 20;

export const pendingId = (leadId: string, now = Date.now()) => `${leadId}-${now}`;

export function addPending(list: PendingVoiceNote[], note: PendingVoiceNote): PendingVoiceNote[] {
  return [note, ...list.filter((n) => n.id !== note.id)].slice(0, MAX_PENDING);
}

export const removePending = (list: PendingVoiceNote[], id: string) => list.filter((n) => n.id !== id);

export const pendingForLead = (list: PendingVoiceNote[], leadId: string) =>
  list.filter((n) => n.leadId === leadId).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));

export function markFailed(list: PendingVoiceNote[], id: string, error: string): PendingVoiceNote[] {
  return list.map((n) => (n.id === id ? { ...n, lastError: error } : n));
}
