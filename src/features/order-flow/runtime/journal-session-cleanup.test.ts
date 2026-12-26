// PO 27/12/2026: the production journals expire their locks and drop them when the session ends.
import { entryAttemptJournal, JOURNAL_MARKER_TTL_MS } from './entry-attempt-production';
import { orderCommandJournal, ORDER_COMMAND_MARKER_TTL_MS } from './OrderSessionProvider';
import { useAuthStore } from '../../../store/auth.store';
import { UserRole } from '../../../types/auth.types';

const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: {
  getItem: jest.fn(async (key: string) => mockStore[key] ?? null),
  setItem: jest.fn(async (key: string, value: string) => { mockStore[key] = value; }),
} }));
const user = { id: 'customer', role: UserRole.CUSTOMER, email: 'fixture@example.test', fullName: 'Fixture' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

it('production locks live at most 15 minutes', () => {
  expect(JOURNAL_MARKER_TTL_MS).toBe(15 * 60_000);
  expect(ORDER_COMMAND_MARKER_TTL_MS).toBe(15 * 60_000);
});

it('sign-out drops every entry and order lock in memory and on disk', async () => {
  useAuthStore.getState().setAuth('fixture', user);
  await entryAttemptJournal.restore(); await orderCommandJournal.restore();
  await entryAttemptJournal.begin({ kind: 'booking-create', ownerUserId: 'customer', intentId: 'b1', createdAt: Date.now(), baselineIds: null });
  const key = { userId: 'customer', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order' };
  await orderCommandJournal.begin(key, { intentId: 'c1', entityId: 'invoice', operation: 'vnpay-url' });
  expect(entryAttemptJournal.blocked('customer', 'booking-create')).toBe(true);
  expect(orderCommandJournal.hasUnresolved(key)).toBe(true);

  useAuthStore.getState().logout();
  await flush(); await flush();

  expect(entryAttemptJournal.blocked('customer', 'booking-create')).toBe(false);
  expect(orderCommandJournal.hasUnresolved(key)).toBe(false);
  expect(JSON.parse(mockStore['fixhome.entry-command-intents.v1'])).toEqual([]);
  expect(JSON.parse(mockStore['fixhome.order-command-intents.v1'])).toEqual([]);
});
