// The existing Precon NestJS API. Same endpoints and users as the web dashboard.
import { badAnswer, noAnswer } from './lib/request-errors';

const TIMEOUT_MS = 15_000;

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: { key: string; name: string };
  permissions: string[];
  modules: string[];
}

export interface LoginResult {
  accessToken: string;
  expiresAt: string;
  user: User;
}

export interface RequestOptions {
  method?: string;
  /** JSON, or a FormData for file uploads (sent as multipart as it is). */
  body?: unknown;
  /** Uploads on a slow connection need longer than the usual 15 seconds. */
  timeoutMs?: number;
}

/** status is 0 when the server couldn't be reached at all. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** e.g. existingLeadId when the phone is already an open lead (409). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function request<T>(baseUrl: string, path: string, init: RequestOptions & { token?: string } = {}): Promise<T> {
  const abort = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, init.timeoutMs ?? TIMEOUT_MS);
  const multipart = typeof FormData !== 'undefined' && init.body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        // FormData sets its own multipart Content-Type (with the boundary).
        ...(init.body === undefined || multipart ? {} : { 'Content-Type': 'application/json' }),
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : multipart ? (init.body as FormData) : JSON.stringify(init.body),
      signal: abort.signal,
    });
  } catch (err) {
    // Say what really happened: no connection, too slow, or the app couldn't build the request.
    const f = noAnswer(baseUrl, { timedOut, error: err });
    throw new ApiError(0, f.message, { kind: f.kind });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] } & Record<string, unknown>;
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new ApiError(response.status, message ?? badAnswer(response.status).message, { kind: badAnswer(response.status).kind, ...(body ?? {}) });
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const login = (baseUrl: string, email: string, password: string) =>
  request<LoginResult>(baseUrl, '/auth/login', { method: 'POST', body: { email, password } });

export const fetchMe = (baseUrl: string, token: string) => request<User>(baseUrl, '/auth/me', { token });

/** Makes the token stop working on the server. */
export const logout = (baseUrl: string, token: string) => request<void>(baseUrl, '/auth/logout', { method: 'POST', token });
