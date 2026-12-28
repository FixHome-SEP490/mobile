/**
 * Network rule for customer writes (PO 27/12): a clear 4xx other than 408/429 means the server
 * refused and nothing was applied, so every lock or marker of that command is released and the
 * server's reason is shown. No answer, a timeout, 408, 429 or a 5xx is an unknown outcome that
 * must be settled by reading the server state back, never by locking forever.
 */
export function httpStatusOf(err: unknown): number | undefined {
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

export function isServerRefusal(err: unknown): boolean {
  const status = httpStatusOf(err);
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function errorCodeOf(err: unknown): string | undefined {
  const code = (err as { response?: { data?: { error?: { code?: unknown } } } } | null)?.response?.data?.error?.code;
  return typeof code === 'string' ? code : undefined;
}
