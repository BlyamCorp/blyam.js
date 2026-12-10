export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
}

interface ErrorBody {
  code?: string;
  message?: string;
  details?: unknown;
  request_id?: string;
}

export class BlyamApiError extends Error {
  readonly code: string | undefined;
  readonly details: unknown;
  readonly requestId: string | undefined;

  constructor(
    readonly status: number,
    readonly retryAfterMs: number | undefined,
    error?: ErrorBody,
  ) {
    super(typeof error?.message === 'string' ? error.message : `Blyam API returned HTTP ${status}`);
    this.name = 'BlyamApiError';
    this.code = typeof error?.code === 'string' ? error.code : undefined;
    this.details = error?.details;
    this.requestId = typeof error?.request_id === 'string' ? error.request_id : undefined;
  }
}

function retryAfterMs(value: string | null): number | undefined {
  if (value === null) return undefined;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

export function segment(value: string): string {
  if (!value || value === '.' || value === '..') throw new TypeError('Invalid bot API path parameter');
  return encodeURIComponent(value);
}

export class RestTransport {
  constructor(private readonly base: URL, private readonly authorization?: string) {}

  async request<T = unknown>(method: Method, path: `/${string}`, options: RequestOptions = {}): Promise<T> {
    if (!path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path)) {
      throw new TypeError('Expected a relative API route without a query or fragment');
    }
    const url = new URL(this.base.href + path.slice(1));
    if (!url.pathname.startsWith(this.base.pathname)) {
      throw new TypeError('API route must stay under the configured base URL');
    }
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.authorization) headers.Authorization = this.authorization;
    const requestBody = options.body;
    const form = requestBody instanceof FormData;
    if (requestBody !== undefined && !form) headers['Content-Type'] = 'application/json';
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(url, {
      method,
      headers,
      body: form ? requestBody : JSON.stringify(requestBody),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      redirect: 'manual',
    });
    const body = await response.text();
    if (!response.ok) {
      let payload: { error?: ErrorBody } | undefined;
      try {
        payload = JSON.parse(body);
      } catch {
        // A proxy can return an empty or non-JSON error.
      }
      throw new BlyamApiError(response.status, retryAfterMs(response.headers.get('Retry-After')), payload?.error);
    }
    return (body.length ? JSON.parse(body) : undefined) as T;
  }

  async items<T>(path: `/${string}`, options?: RequestOptions): Promise<T[]> {
    return (await this.request<{ items: T[] }>('GET', path, options)).items;
  }
}
