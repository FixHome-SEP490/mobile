// 28/12: the "Hỗ trợ FixHome" tab shows how many support cases have a message from FixHome not read yet.
import React from 'react';
import { TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ChatListScreen from '../screens/chat/ChatListScreen';
import { supportCasesApi } from '../api/support-cases.api';
import { useAuthStore } from '../store/auth.store';
import { UserRole } from '../types';

let mockFocus: (() => void)[] = [];
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: undefined }),
  useFocusEffect: (fn: () => void) => { const R = jest.requireActual<typeof import('react')>('react'); R.useEffect(() => { mockFocus.push(fn); fn(); }, [fn]); },
}));
jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { SafeAreaView: ({ children }: { children?: React.ReactNode }) => R.createElement(View, null, children), useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('../api/messaging.api', () => ({ messagingApi: { listConversations: jest.fn(async () => []) } }));
jest.mock('../api/support-cases.api', () => ({ supportCasesApi: { listMyThreads: jest.fn() } }));
const mockHandlers = new Set<Record<string, (payload?: unknown) => void>>();
jest.mock('../services/chat-socket.service', () => ({ chatSocketService: {
  connect: jest.fn(async () => undefined),
  subscribe: jest.fn((h: Record<string, (payload?: unknown) => void>) => { mockHandlers.add(h); return () => { mockHandlers.delete(h); }; }),
} }));

const threads = supportCasesApi.listMyThreads as jest.Mock;
const answer = (unreadThreads: number) => threads.mockResolvedValue({ data: [], page: 1, totalPages: 0, total: 0, unreadThreads });
const flush = () => act(async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const emit = async (key: string, payload?: unknown) => { await act(async () => { for (const h of [...mockHandlers]) h[key]?.(payload); }); await flush(); };
let tree: ReactTestRenderer;
const tabLabel = () => tree.root.findAllByType(TouchableOpacity).find((n) => n.props.testID === 'chat-tab-support')!.props.accessibilityLabel;
const badge = () => tree.root.findAll((n) => n.props.testID === 'support-unread' && typeof n.type !== 'string')[0]?.props.children;
const open = async (role: UserRole) => {
  useAuthStore.getState().setAuth('t', { id: 'u1', email: 'u1@fixhome.test', fullName: 'U', role });
  await act(async () => { tree = create(<ChatListScreen />); });
  await flush();
};

beforeEach(() => { mockFocus = []; mockHandlers.clear(); threads.mockReset(); });
afterEach(async () => { await act(async () => tree.unmount()); });

it.each([UserRole.CUSTOMER, UserRole.TECHNICIAN])('%s: the tab shows the server count and follows a message, a read and a reconnect', async (role) => {
  answer(1);
  await open(role);
  expect(badge()).toBe(1);
  expect(tabLabel()).toBe('Hỗ trợ FixHome, 1 yêu cầu có tin chưa đọc');
  answer(2);
  await emit('onSupportChatMessage', {});
  expect(badge()).toBe(2);
  answer(0);
  await emit('onSupportChatRead', { side: 'party' });
  expect(badge()).toBeUndefined();
  expect(tabLabel()).toBe('Hỗ trợ FixHome');
  answer(3);
  await emit('onReconnected');
  expect(badge()).toBe(3);
});

it('reads it again on coming back to the screen, not when only FixHome read, and keeps the last count offline', async () => {
  answer(120);
  await open(UserRole.CUSTOMER);
  expect(badge()).toBe('99+');
  threads.mockClear();
  await emit('onSupportChatRead', { side: 'manager' });
  expect(threads).not.toHaveBeenCalled();
  threads.mockRejectedValue(new Error('offline'));
  await emit('onReconnected');
  expect(badge()).toBe('99+');
  answer(4);
  await act(async () => { mockFocus.forEach((fn) => fn()); });
  await flush();
  expect(badge()).toBe(4);
});

it('an older answer arriving late does not replace the newer count', async () => {
  answer(1);
  await open(UserRole.CUSTOMER);
  let late!: (value: unknown) => void;
  threads.mockReturnValueOnce(new Promise((done) => { late = done; }));
  await emit('onSupportChatMessage', {});
  answer(0);
  await emit('onSupportChatRead', { side: 'party' });
  await act(async () => late({ data: [], page: 1, totalPages: 0, total: 0, unreadThreads: 5 }));
  await flush();
  expect(badge()).toBeUndefined();
});
