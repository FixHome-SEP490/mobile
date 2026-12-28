// Night 28/12: tab badges belong to the signed-in account.
import { useAuthStore } from './auth.store';
import { useBadgeStore } from './badge.store';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const signIn = (id: string) => useAuthStore.setState({ isAuthenticated: true, user: { id, role: 'customer' } as never });

beforeEach(() => {
  signIn('customer-1');
  useBadgeStore.setState({ unreadNotifications: 5, pendingInvitations: 2, pendingWarranty: 1 });
});

it('signing out clears the previous account counts', async () => {
  useAuthStore.getState().logout();
  await settle();
  expect(useBadgeStore.getState()).toMatchObject({ unreadNotifications: 0, pendingInvitations: 0, pendingWarranty: 0 });
});

it('another account signing in does not inherit the counts', async () => {
  signIn('customer-2');
  await settle();
  expect(useBadgeStore.getState().unreadNotifications).toBe(0);
});

it('the same account refreshing its token keeps its counts', async () => {
  useAuthStore.setState({ token: 'rotated' });
  await settle();
  expect(useBadgeStore.getState()).toMatchObject({ unreadNotifications: 5, pendingInvitations: 2, pendingWarranty: 1 });
});
