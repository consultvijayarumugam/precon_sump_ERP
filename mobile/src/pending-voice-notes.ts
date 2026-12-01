// Keeps unsent voice notes safe on the phone (documents folder + a list in secure storage)
// and sends them. See lib/pending-voice-notes.ts for the rules.
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { ApiError } from './api';
import { addPending, markFailed, pendingForLead, pendingId, removePending, type PendingVoiceNote } from './lib/pending-voice-notes';
import { voiceNoteFailure, type FailureKind } from './lib/request-errors';
import type { UploadOptions } from './upload';

type Upload = <T>(path: string, options: Omit<UploadOptions, 'token'>) => Promise<T>;

const key = (userId: string) => `precon.pendingVoiceNotes.${userId}`;
const listeners = new Set<() => void>();

async function load(userId: string): Promise<PendingVoiceNote[]> {
  try {
    const saved = await SecureStore.getItemAsync(key(userId));
    return saved ? (JSON.parse(saved) as PendingVoiceNote[]) : [];
  } catch {
    return [];
  }
}

async function save(userId: string, list: PendingVoiceNote[]) {
  await SecureStore.setItemAsync(key(userId), JSON.stringify(list)).catch(() => undefined);
  for (const l of listeners) l();
}

const exists = (uri: string) => {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
};

/** Copies a finished recording out of the recorder's cache and lists it as not sent yet. */
export async function keepRecording(userId: string, leadId: string, recordingUri: string, durationMs: number): Promise<PendingVoiceNote> {
  const id = pendingId(leadId);
  let uri = recordingUri;
  try {
    const dir = new Directory(Paths.document, 'voice-notes');
    dir.create({ idempotent: true, intermediates: true });
    const dest = new File(dir, `${id}.m4a`);
    await new File(recordingUri).copy(dest);
    uri = dest.uri;
  } catch {
    // Couldn't copy (storage full?): keep pointing at the recorder's file; it stays until the next recording.
  }
  const note: PendingVoiceNote = { id, leadId, uri, durationMs, recordedAt: new Date().toISOString(), lastError: null };
  await save(userId, addPending(await load(userId), note));
  return note;
}

/** This lead's unsent notes whose file is still on the phone (gone ones are dropped). */
export async function pendingNotes(userId: string, leadId: string): Promise<PendingVoiceNote[]> {
  const list = await load(userId);
  const gone = list.filter((n) => !exists(n.uri));
  if (gone.length) await save(userId, list.filter((n) => exists(n.uri)));
  return pendingForLead(list.filter((n) => exists(n.uri)), leadId);
}

/** Done with it (sent, or discarded): forget it and delete the kept copy. */
export async function forgetPending(userId: string, note: PendingVoiceNote) {
  await save(userId, removePending(await load(userId), note.id));
  if (note.uri.includes('/voice-notes/')) {
    try {
      new File(note.uri).delete();
    } catch {
      // already gone
    }
  }
}

/**
 * Sends one kept note. On success it's forgotten; on failure it stays, with the reason, and
 * the error says what happened (offline, timed out, too large, refused...).
 */
export async function sendPending(upload: Upload, userId: string, note: PendingVoiceNote, onProgress?: (f: number) => void): Promise<void> {
  if (!exists(note.uri)) {
    await forgetPending(userId, note);
    throw new ApiError(0, 'That recording is no longer on this phone. Record it again.', { kind: 'app' });
  }
  try {
    await upload(`/leads/${note.leadId}/voice-notes`, {
      field: 'audio',
      file: { uri: note.uri, name: 'voice-note.m4a', type: 'audio/mp4' },
      fields: { durationMs: String(Math.round(note.durationMs)) },
      // 2 minutes is ~0.5 MB; a minute allows for a weak mobile signal.
      timeoutMs: 90_000,
      onProgress,
    });
  } catch (err) {
    const kind = (err instanceof ApiError ? (err.details.kind as FailureKind | undefined) : undefined) ?? 'app';
    const message = voiceNoteFailure({ kind, status: err instanceof ApiError ? err.status : 0, message: err instanceof Error ? err.message : String(err) });
    await save(userId, markFailed(await load(userId), note.id, message));
    throw new ApiError(err instanceof ApiError ? err.status : 0, message, { kind });
  }
  await forgetPending(userId, note);
}

export function onPendingChanged(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
