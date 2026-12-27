/**
 * "Liên hệ hỗ trợ" tapped by a guest: remember only that the support form was asked for, sign in, then open it once.
 * Same rule as customer-wallet-return: a safe destination, never a payload. Memory only, so a restart forgets it.
 */
let pending = false;

/** Call right before opening Auth. */
export function requestSupportAfterSignIn(): void {
  pending = true;
}

export function clearSupportReturn(): void {
  pending = false;
}

/** Single-spend: the first sign-in handoff takes it, whatever the role; only a customer handoff opens the form. */
export function takeSupportReturn(): boolean {
  const held = pending;
  pending = false;
  return held;
}

/** Drop it once a guest leaves the sign-in screens (cancelled, signed out) or somebody other than a customer is signed in. */
export function dropStaleSupportReturn(session: { authenticated: boolean; role: string | null }, rootRoute: string | undefined): void {
  if (!pending || !rootRoute) return;
  if (session.authenticated ? session.role !== 'customer' : rootRoute !== 'Auth') pending = false;
}
