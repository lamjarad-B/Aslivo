/**
 * The only place this application talks to the API.
 *
 * Centralised so four things are guaranteed rather than remembered: the access
 * token is attached, an expired one is refreshed exactly once before the caller
 * sees a failure, an error arrives as a typed value rather than a rejected
 * promise carrying an HTML error page, and no long-lived credential is ever
 * written anywhere a script can read it.
 */

/**
 * The versioned prefix the API actually serves on.
 *
 * `/api` alone reaches nothing: the server mounts every route under
 * `/api/v1`, health probes excepted. Same-origin in both development (the Vite
 * proxy) and production (the reverse proxy in front of the static bundle), so
 * the refresh cookie is sent without any cross-site configuration.
 */
const API_PREFIX = '/api/v1';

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

/**
 * The access token lives in a variable, and nowhere else.
 *
 * Not `localStorage`: anything stored there survives the tab, is readable by
 * every script on the origin, and stays behind on a shared desk phone after the
 * operator walks away. It is short-lived by design precisely so that losing it
 * on reload costs nothing — the refresh cookie, which no script can read,
 * restores the session on boot.
 */
let accessToken: string | null = null;
let generation = 0;
export function currentRole() {
  try {
    const claims = JSON.parse(
      atob((accessToken ?? '').split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')),
    ) as { role?: string; hotelRole?: string };
    return claims.role ?? claims.hotelRole ?? '';
  } catch {
    return '';
  }
}
export function canOperate() {
  return ['ADMIN', 'OPS'].includes(currentRole());
}

export const session = {
  get accessToken(): string | null {
    return accessToken;
  },

  /** Called after sign-in. The refresh token never reaches this code at all. */
  start(token: string): void {
    generation++;
    accessToken = token;
  },

  /**
   * Ends the session server-side as well as locally.
   *
   * Forgetting the token in this tab would leave the refresh cookie valid for
   * thirty days — signing out has to actually revoke it.
   */
  async end(): Promise<void> {
    generation++;
    accessToken = null;

    try {
      await fetch(`${API_PREFIX}/auth/logout`, { method: 'POST', credentials: 'same-origin' });
    } catch {
      // The local session is gone either way. A failed revoke is worth one
      // retry at most, not blocking the operator on the sign-out button.
    }
  },
};

/** Guards against a refresh storm when several queries expire at once. */
let inFlightRefresh: Promise<boolean> | null = null;

/**
 * Exchanges the refresh cookie for a new access token.
 *
 * Sends no credential of its own: the browser attaches the httpOnly cookie,
 * which is the entire point — this code cannot read it, so neither can anything
 * injected alongside it.
 */
export async function refreshSession(): Promise<boolean> {
  const started = generation;
  inFlightRefresh ??= (async () => {
    try {
      const response = await fetch(`${API_PREFIX}/auth/refresh`, {
        method: 'POST',
        credentials: 'same-origin',
      });

      if (!response.ok) return false;

      const body = (await response.json()) as { accessToken: string };
      if (started !== generation) return false;
      const previous = currentRole();
      accessToken = body.accessToken;
      if (previous && previous !== currentRole()) {
        window.location.reload();
        return false;
      }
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

  const sent = accessToken;
  const started = generation;
  const response = await fetch(`${API_PREFIX}${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  // Exactly once. Retrying repeatedly on a session that was deliberately
  // revoked would hammer the API and still fail.
  if (response.status === 401 && sent && started === generation) {
    if (
      retryOnExpiry &&
      (sent !== accessToken || (await refreshSession())) &&
      started === generation
    )
      return api<T>(path, { ...options, retryOnExpiry: false });
    if (started === generation) {
      accessToken = null;
      generation++;
      window.dispatchEvent(new Event('session-expired'));
    }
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
