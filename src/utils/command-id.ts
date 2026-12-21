/**
 * A UUIDv4 for one user action sent to a Backend command (`commandId`). It only identifies the action so a manual retry of
 * the same intent is recognised as the same command; it is not a secret. Uses the platform generator when there is one.
 */
export function newCommandId(): string {
  const platform = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof platform?.randomUUID === 'function') return platform.randomUUID();
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const variant = '89ab'[Math.floor(Math.random() * 4)];
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}
