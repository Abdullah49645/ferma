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
/**
 * Calls `primary`, and for paths `applies` accepts switches to `fallback` after the first 403 (then stays there).
 * Used for Assets: on some sites the app identity may not create object schemas, but the admin who clicked may.
 */
export function withFallbackOn403(
  primary: ProductClient,
  fallback: ProductClient,
  applies: (path: string) => boolean,
  opts: { startOnFallback?: boolean; onSwitch?: (usingFallback: boolean) => void } = {},
): ProductClient {
  let useFallback = !!opts.startOnFallback;
  return {
    async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
      if (!applies(path)) return primary.request<T>(method, path, body);
      if (useFallback) {
        try {
          return await fallback.request<T>(method, path, body);
        } catch (e) {
          if (e instanceof ApiError) throw e;
          // The fallback stopped working (no user token): go back to the primary identity.
          useFallback = false;
          opts.onSwitch?.(false);
          return primary.request<T>(method, path, body);
        }
      }
      try {
        return await primary.request<T>(method, path, body);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 403) throw e;
        try {
          const result = await fallback.request<T>(method, path, body);
          useFallback = true;
          opts.onSwitch?.(true);
          return result;
        } catch (fallbackError) {
          // The fallback could not run at all (e.g. no user token on this site): report the app's 403, not a consent loop.
          if (fallbackError instanceof ApiError) throw fallbackError;
          throw e;
        }
      }
    },
  };
}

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
