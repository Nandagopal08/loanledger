import { API_URL } from './config';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
  /** Field-level validation messages keyed by path. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (Array.isArray(this.details)) for (const d of this.details) if (d?.path) out[d.path] = d.message;
    return out;
  }
}

let token: string | null = null;

/** Sent on every request so ngrok-hosted servers never return their browser warning page instead of JSON. */
const BASE_HEADERS = { 'ngrok-skip-browser-warning': '1' };
let onUnauthorized: (() => void) | null = null;

export function setToken(t: string | null) {
  token = t;
}
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

type Query = Record<string, string | number | boolean | undefined | null>;

export function qs(q?: Query): string {
  if (!q) return '';
  const parts = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}${qs(query)}`, {
      method,
      headers: {
        ...BASE_HEADERS,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', `Cannot reach the server at ${API_URL}. Check your connection.`);
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/login')) onUnauthorized?.();
    const err = data?.error;
    throw new ApiError(res.status, err?.code ?? 'HTTP_' + res.status, err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};

/**
 * Fetch an authenticated file (PDF / Excel) and return its bytes. Uses fetch
 * so the bearer token is sent. Saving/sharing is platform-specific: see
 * components/files.ts (Android) and components/files.web.ts (web admin).
 */
export async function fetchFileBytes(path: string, query?: Query): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}${qs(query)}`, { headers: { ...BASE_HEADERS, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Download failed: cannot reach the server.');
  }
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      msg = (await res.json())?.error?.message ?? msg;
    } catch {}
    throw new ApiError(res.status, 'DOWNLOAD_FAILED', msg);
  }
  return new Uint8Array(await res.arrayBuffer());
}
