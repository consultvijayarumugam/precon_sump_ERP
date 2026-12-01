// File uploads (voice notes) over React Native's own XMLHttpRequest.
//
// Why not fetch: since Expo SDK 52+ the global fetch is expo/fetch, and its multipart encoder
// only takes Blob/File parts. React Native's file part ({ uri, name, type }) makes it throw
// "Unsupported FormDataPart implementation" before anything is sent, which the app used to
// report as "Can't reach the server". XMLHttpRequest is React Native's own networking: it
// streams { uri } parts from disk natively, reports real HTTP statuses, and has a timeout.
import { ApiError } from './api';
import { badAnswer, noAnswer, type Failure } from './lib/request-errors';

export interface UploadFile {
  uri: string;
  name: string;
  type: string;
}

export interface UploadOptions {
  token: string;
  /** Multipart field name of the file. */
  field: string;
  file: UploadFile;
  /** Plain text fields sent before the file (multer reads them first). */
  fields?: Record<string, string>;
  timeoutMs?: number;
  onProgress?: (fraction: number) => void;
}

/** ApiError with the reason, so screens can word it (details.kind). */
const fail = (f: Failure, extra: Record<string, unknown> = {}) => new ApiError(f.status, f.message, { kind: f.kind, ...extra });

export function uploadFile<T>(baseUrl: string, path: string, o: UploadOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(o.fields ?? {})) form.append(k, v);
    form.append(o.field, { uri: o.file.uri, name: o.file.name, type: o.file.type } as unknown as Blob);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${baseUrl}${path}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Authorization', `Bearer ${o.token}`);
    // No Content-Type: XMLHttpRequest sets multipart/form-data with its boundary.
    xhr.timeout = o.timeoutMs ?? 120_000;
    if (o.onProgress && xhr.upload) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) o.onProgress!(e.loaded / e.total);
      };
    }
    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try {
        body = xhr.responseText ? (JSON.parse(xhr.responseText) as Record<string, unknown>) : {};
      } catch {
        // not JSON (e.g. a proxy's HTML error page)
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as T);
      const said = Array.isArray(body.message) ? body.message.join(', ') : typeof body.message === 'string' ? body.message : null;
      reject(fail(badAnswer(xhr.status, said), body));
    };
    xhr.ontimeout = () => reject(fail(noAnswer(baseUrl, { timedOut: true })));
    xhr.onerror = () => reject(fail(noAnswer(baseUrl, { error: new Error('Network request failed') })));
    try {
      xhr.send(form);
    } catch (err) {
      reject(fail(noAnswer(baseUrl, { error: err })));
    }
  });
}
