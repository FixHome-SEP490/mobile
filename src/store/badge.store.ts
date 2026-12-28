import { create } from 'zustand';
import { onSessionEnd } from '../services/session-cleanup';

// Tab-bar badge counts shared between the tab bar and the screens that change them
// (read a notification, answer an invitation) so the badge updates without a refocus.
interface BadgeState {
  unreadNotifications: number;
  pendingInvitations: number;
  /** Warranty claims waiting for the technician to take them: they are invitations too. */
  pendingWarranty: number;
  setUnreadNotifications: (count: number) => void;
  setPendingInvitations: (count: number) => void;
  setPendingWarranty: (count: number) => void;
}

export const useBadgeStore = create<BadgeState>((set) => ({
  unreadNotifications: 0,
  pendingInvitations: 0,
  pendingWarranty: 0,
  setUnreadNotifications: (count) => set({ unreadNotifications: Math.max(0, count) }),
  setPendingInvitations: (count) => set({ pendingInvitations: Math.max(0, count) }),
  setPendingWarranty: (count) => set({ pendingWarranty: Math.max(0, count) }),
}));

// The counts belong to the signed-in account: the next person on this phone (or the same one offline,
// where the first count fails) must not see the previous account's unread or invitation numbers.
onSessionEnd(() => {
  useBadgeStore.setState({ unreadNotifications: 0, pendingInvitations: 0, pendingWarranty: 0 });
});
