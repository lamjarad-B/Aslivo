/**
 * The only place this application talks to the API.
 *
 * Centralised so three things are guaranteed rather than remembered: the access
 * token is attached, an expired one is refreshed exactly once before the caller
 * sees a failure, and an error arrives as a typed value rather than a rejected
 * promise carrying an HTML error page.
 */

const TOKEN_KEY = 'aslivo.pro.access';
const REFRESH_KEY = 'aslivo.pro.refresh';

export interface ApiError {
  code: string;
  message: string;
  fields?: { path: string; message: string }[];
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly detail: ApiError,
  ) {
    super(detail.message);
    this.name = 'ApiRequestError';
  }
}

export const session = {
  get accessToken(): string | null {
    return read(TOKEN_KEY);
  },
  get refreshToken(): string | null {
    return read(REFRESH_KEY);
  },
  start(accessToken: string, refreshToken: string): void {
    write(TOKEN_KEY, accessToken);
    write(REFRESH_KEY, refreshToken);
  },
  end(): void {
    write(TOKEN_KEY, null);
    write(REFRESH_KEY, null);
  },
};

/**
 * localStorage throws outright in some privacy modes rather than returning
 * null. An operator with third-party storage disabled must still get a login
 * screen, not a white page.
 */
function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Nothing to do: the session then lasts as long as the tab, which is worse
    // but still usable.
  }
}

/** Guards against a refresh storm when several queries expire at once. */
let inFlightRefresh: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  const token = session.refreshToken;
  if (!token) return false;

  inFlightRefresh ??= (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: token }),
      });

      if (!response.ok) return false;

      const body = (await response.json()) as { accessToken: string; refreshToken: string };
      session.start(body.accessToken, body.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; retryOnExpiry?: boolean } = {},
): Promise<T> {
  const { method = 'GET', body, retryOnExpiry = true } = options;
  const token = session.accessToken;

  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  // Exactly once. Retrying repeatedly on a session that was deliberately
  // revoked would hammer the API and still fail.
  if (response.status === 401 && retryOnExpiry && (await refreshSession())) {
    return api<T>(path, { ...options, retryOnExpiry: false });
  }

  if (response.status === 204) return undefined as T;

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const detail = (payload as { error?: ApiError } | null)?.error ?? {
      code: 'INTERNAL_ERROR',
      // Never the raw body: an upstream error page rendered inside a toast
      // tells an operator nothing and can leak internals.
      message: 'Le service est momentanément indisponible. Réessayez dans un instant.',
    };

    throw new ApiRequestError(response.status, detail);
  }

  return payload as T;
}
