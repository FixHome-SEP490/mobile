import type { RootStackParamList } from '../types';

export function appEntryRoute(authenticated: boolean, role: string | null, seen: boolean, generation: number, technicianApproved = false): keyof RootStackParamList {
  if (authenticated && role === 'customer') return 'CustomerMain';
  if (authenticated && role === 'technician') return technicianApproved ? 'TechnicianMain' : 'TechnicianOnboarding';
  return seen || generation > 0 ? 'CustomerGuestHome' : 'CustomerRoleChoice';
}

/**
 * Key of the root stack. It changes only when the person, their role or the technician workspace changes,
 * not on every session generation: sign-out advances the generation before it finishes, and keying on it
 * rebuilt the whole signed-in tree mid sign-out (27/12).
 */
export function appNavigatorKey(authenticated: boolean, role: string | null, userId: string | null, technicianApproved: boolean): string {
  return authenticated && (role === 'customer' || role === 'technician') ? `${role}:${userId ?? ''}:${technicianApproved}` : 'guest';
}
