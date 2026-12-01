// What to tell the person when a request or an upload fails, by what actually went wrong.
// Pure, so it's tested. "Can't reach the server" is only said when the network really failed.

export type FailureKind = 'offline' | 'timeout' | 'too_large' | 'rejected' | 'signed_out' | 'forbidden' | 'server' | 'app';

export interface Failure {
  kind: FailureKind;
  status: number;
  message: string;
}

/**
 * A request that never got an HTTP answer: the phone had no route to the server, it timed out,
 * or the app itself couldn't build the request (a bug, not the network; say so honestly).
 */
export function noAnswer(baseUrl: string, cause: { timedOut?: boolean; error?: unknown }): Failure {
  if (cause.timedOut) {
    return { kind: 'timeout', status: 0, message: `The server at ${baseUrl} took too long to answer. The connection may be slow; try again.` };
  }
  const text = cause.error instanceof Error ? cause.error.message : String(cause.error ?? '');
  // React Native / expo fetch report a dropped or impossible connection like this.
  if (!text || /network request failed|network|failed to connect|unable to resolve|timeout|socket|ssl|connection/i.test(text)) {
    return { kind: 'offline', status: 0, message: `Can't reach the server at ${baseUrl}. Check this phone's internet connection.` };
  }
  return { kind: 'app', status: 0, message: `The app couldn't send this request (${text}). Please tell the admin.` };
}

/** An HTTP answer that wasn't a success. `serverMessage` is the API's own explanation, if any. */
export function badAnswer(status: number, serverMessage?: string | null): Failure {
  const said = serverMessage?.trim();
  if (status === 401) return { kind: 'signed_out', status, message: 'Your login has ended. Log in again.' };
  if (status === 403) return { kind: 'forbidden', status, message: said || "You don't have permission to do that." };
  if (status === 413) return { kind: 'too_large', status, message: said || 'That is too large for the server to accept.' };
  if (status === 408 || status === 504) return { kind: 'timeout', status, message: 'The server took too long to answer. Try again.' };
  if (status >= 500) return { kind: 'server', status, message: `The server had a problem (${status}). Try again in a minute; tell the admin if it keeps happening.` };
  return { kind: 'rejected', status, message: said || `The server refused this (${status}).` };
}

/** The voice-note version: same reasons, and it always says the recording is safe to retry. */
export function voiceNoteFailure(f: Failure): string {
  switch (f.kind) {
    case 'offline':
      return 'No connection to the server, so the voice note was not sent. It is kept on this phone: tap Save again when you have signal.';
    case 'timeout':
      return 'Sending the voice note timed out (slow connection). It is kept on this phone: tap Save to try again.';
    case 'too_large':
      return `The server said the recording is too large: ${f.message} It is kept on this phone.`;
    case 'signed_out':
      return 'Your login has ended. Log in again; the recording is kept on this phone and can be saved after.';
    case 'server':
      return `${f.message} The recording is kept on this phone.`;
    case 'app':
      return `${f.message} The recording is kept on this phone.`;
    default:
      return `The server refused the voice note: ${f.message}`;
  }
}
