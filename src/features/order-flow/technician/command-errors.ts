/**
 * How a technician command failed, for the network rule of the order flow:
 * a clear 4xx answer (not 401, 408 or 429) means the server refused it and nothing was applied, so the lock is released
 * and the server's reason is shown; no answer, a timeout or a 5xx is "not known yet" and goes through a read-back first.
 */
export function httpStatusOf(error: unknown): number | undefined {
  const status = (error as { response?: { status?: unknown } } | null | undefined)?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

export function errorCodeOf(error: unknown): string | undefined {
  const data = (error as { response?: { data?: { error?: { code?: unknown }; code?: unknown } } } | null | undefined)?.response?.data;
  const code = data?.error?.code ?? data?.code;
  return typeof code === 'string' ? code : undefined;
}

export function isClearRejection(error: unknown): boolean {
  const status = httpStatusOf(error);
  return status !== undefined && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

/** A send older than this that is still "submitting" can no longer be in flight (request timeouts are far shorter). */
export const STALE_SUBMIT_MS = 3 * 60 * 1000;
