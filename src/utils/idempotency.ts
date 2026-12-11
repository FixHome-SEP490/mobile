/** One key per user action, reused only when the same action is retried; the Backend rejects a key reused with a different request. */
export function createIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
