import api, { assumeTrustedRoute } from '@forge/api';

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** Minimal product API client. Paths are site-relative and must be built with `enc()` for dynamic parts. */
export interface ProductClient {
  request<T = unknown>(method: Method, path: string, body?: unknown): Promise<T>;
}

export class ApiError extends Error {
  constructor(
    readonly method: Method,
    readonly path: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`${method} ${path} failed with ${status}: ${body.slice(0, 500)}`);
  }
}

/** Encodes one dynamic path segment. */
export const enc = (value: string | number) => encodeURIComponent(String(value));

export function forgeClient(actor: 'app' | 'user'): ProductClient {
  const fetcher = actor === 'app' ? api.asApp() : api.asUser();
  return {
    async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
      const res = await fetcher.requestJira(assumeTrustedRoute(path), {
        method,
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) throw new ApiError(method, path, res.status, text);
      return (text ? JSON.parse(text) : undefined) as T;
    },
  };
}
