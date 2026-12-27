import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from '../types';
import { useAuthStore } from '../store/auth.store';
import { clearSupportReturn, takeSupportReturn } from './support-return';

// Login may unmount when session role changes; dispatch handoff against the live root.
export const rootNavigationRef = createNavigationContainerRef<RootStackParamList>();

type LandingRoute = 'CustomerMain' | 'TechnicianMain' | 'TechnicianOnboarding';
let pending: { name: LandingRoute; userId: string; generation: number } | null = null;

export function flushAuthHandoff(): void {
  if (!pending) return;
  const session = useAuthStore.getState();
  if (!session.isAuthenticated || session.user?.id !== pending.userId || session.sessionGeneration !== pending.generation) { pending = null; clearSupportReturn(); return; }
  if (!rootNavigationRef.isReady() || !rootNavigationRef.getRootState()?.routeNames.includes(pending.name)) return;
  const target = pending.name === 'TechnicianMain' && !session.technicianWorkspaceApproved ? 'TechnicianOnboarding' : pending.name;
  pending = null;
  // A guest who asked for support lands on the form, with the customer home below it for Back.
  if (takeSupportReturn() && target === 'CustomerMain') {
    rootNavigationRef.resetRoot({ index: 1, routes: [{ name: target }, { name: 'SupportGeneralCreate' }] });
    return;
  }
  rootNavigationRef.resetRoot({ index: 0, routes: [{ name: target }] });
}

/** Wait for role routes to mount before resetting the root; never use an unmounted Auth navigator. */
export function handoffAuthenticatedRoute(name: LandingRoute): void {
  const session = useAuthStore.getState();
  const expectedRole = name === 'CustomerMain' ? 'customer' : 'technician';
  if (!session.isAuthenticated || !session.user?.id || session.user.role !== expectedRole) return;
  pending = { name, userId: session.user.id, generation: session.sessionGeneration };
  flushAuthHandoff();
}

/** Drop every pushed screen and land on the signed-in user's main tabs. */
export function goHome(): void {
  const role = useAuthStore.getState().user?.role;
  if (!rootNavigationRef.isReady() || !role) return;
  rootNavigationRef.resetRoot({ index: 0, routes: [{ name: role === 'technician' ? (useAuthStore.getState().technicianWorkspaceApproved ? 'TechnicianMain' : 'TechnicianOnboarding') : 'CustomerMain' }] });
}

/** Night 27/12: "Về đơn của tôi" on a finished order opened the home tab; it now lands on the order list tab. */
export function goToOrderList(): void {
  const session = useAuthStore.getState();
  const role = session.user?.role;
  if (!rootNavigationRef.isReady() || !role) return;
  if (role === 'technician' && !session.technicianWorkspaceApproved) { goHome(); return; }
  const route = role === 'technician'
    ? { name: 'TechnicianMain' as const, params: { screen: 'Jobs' as const } }
    : { name: 'CustomerMain' as const, params: { screen: 'Bookings' } };
  rootNavigationRef.resetRoot({ index: 0, routes: [route as never] });
}
