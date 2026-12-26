/**
 * A request failure that says nothing about the session: no answer at all (offline, timeout),
 * a server fault (5xx) or a rate limit (429). The session stays; the caller retries later.
 */
export function isTransientRequestError(err: unknown): boolean {
  const e = err as { response?: { status?: unknown }; isAxiosError?: boolean; request?: unknown; code?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  const status = typeof e.response?.status === 'number' ? e.response.status : undefined;
  if (status === undefined) return Boolean(e.isAxiosError || e.request !== undefined || e.code === 'ECONNABORTED' || e.code === 'ERR_NETWORK');
  return status === 429 || status >= 500;
}

/** The server said the credentials are no good: only then does the app end the session. */
export function isAuthRejection(err: unknown): boolean {
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  return status === 401;
}
