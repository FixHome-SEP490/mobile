// 27/12: messages that arrived while the socket was down show up in the badge once it reconnects.
import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useChatUnreadCount } from './useChatUnreadCount';
import { messagingApi } from '../api/messaging.api';
import { chatSocketService } from '../services/chat-socket.service';
import { useAuthStore } from '../store/auth.store';
import { UserRole } from '../types';

jest.mock('@react-navigation/native', () => ({ useFocusEffect: (fn: () => void) => { const R = jest.requireActual<typeof import('react')>('react'); R.useEffect(fn, [fn]); } }));
jest.mock('../api/messaging.api', () => ({ messagingApi: { listConversations: jest.fn() } }));
const handlers: Record<string, () => void>[] = [];
jest.mock('../services/chat-socket.service', () => ({ chatSocketService: { connect: jest.fn(async () => undefined), subscribe: jest.fn((h: Record<string, () => void>) => { handlers.push(h); return () => undefined; }) } }));

function Probe() { return <Text>{useChatUnreadCount()}</Text>; }
let tree: ReactTestRenderer;
const seen = () => tree.root.findByType(Text).props.children;
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });

it('reloads the unread total when the socket reconnects', async () => {
  useAuthStore.getState().setAuth('t', { id: 'u1', email: 'u1@fixhome.test', fullName: 'U', role: UserRole.CUSTOMER });
  (messagingApi.listConversations as jest.Mock).mockResolvedValueOnce([{ unreadCount: 1 }]).mockResolvedValueOnce([{ unreadCount: 1 }, { unreadCount: 3 }]);
  await act(async () => { tree = create(<Probe />); });
  await flush();
  expect(seen()).toBe(1);
  expect(chatSocketService.subscribe).toHaveBeenCalledWith(expect.objectContaining({ onReconnected: expect.any(Function) }));
  await act(async () => { handlers[handlers.length - 1].onReconnected(); });
  await flush();
  expect(seen()).toBe(4);
});

it('keeps the last value when the reload fails offline', async () => {
  (messagingApi.listConversations as jest.Mock).mockReset().mockResolvedValueOnce([{ unreadCount: 2 }]).mockRejectedValueOnce(new Error('offline'));
  await act(async () => { tree = create(<Probe />); });
  await flush();
  await act(async () => { handlers[handlers.length - 1].onReconnected(); });
  await flush();
  expect(seen()).toBe(2);
});
