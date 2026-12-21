import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import SupportChatButton from './SupportChatButton';
import { supportChatApi } from '../../../api/support-chat.api';
import type { ChatSocketHandlers } from '../../../services/chat-socket.service';

const mockHandlers: ChatSocketHandlers[] = [];
jest.mock('../../../services/chat-socket.service', () => ({
  chatSocketService: { subscribe: jest.fn((h: ChatSocketHandlers) => { mockHandlers.push(h); return () => undefined; }) },
}));
jest.mock('../../../api/support-chat.api', () => ({
  ...jest.requireActual('../../../api/support-chat.api'),
  supportChatApi: { getChannel: jest.fn() },
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }), useIsFocused: () => true }));

const getChannel = supportChatApi.getChannel as jest.Mock;
const view = (unreadCount: number, caseId = 'case-1') => ({ caseId, channel: 'customer', canSend: true, readOnlyReason: null, unreadCount,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null });
const badge = (r: ReactTestRenderer) => r.root.findAllByProps({ testID: 'support-chat-unread' }).length > 0;

beforeEach(() => { mockHandlers.length = 0; getChannel.mockReset(); });

describe('V4b M2: the "Nhắn FixHome" badge', () => {
  it('reads fresh on open and again after a reconnect (messages missed while offline)', async () => {
    getChannel.mockResolvedValueOnce(view(0)).mockResolvedValueOnce(view(2));
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<SupportChatButton caseId="case-1" />); });
    expect(getChannel).toHaveBeenCalledWith('case-1', { fresh: true });
    expect(badge(r)).toBe(false);
    await act(async () => { mockHandlers.forEach(h => h.onReconnected?.()); });
    expect(getChannel).toHaveBeenCalledTimes(2);
    expect(badge(r)).toBe(true);
  });

  it('drops an older answer that lands after a newer one', async () => {
    let first!: (v: unknown) => void;
    getChannel.mockReturnValueOnce(new Promise(done => { first = done; })).mockResolvedValueOnce(view(0));
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<SupportChatButton caseId="case-1" />); });
    await act(async () => { mockHandlers.forEach(h => h.onSupportChatMessage?.({ caseId: 'case-1' } as never)); });
    await act(async () => { first(view(5)); });
    expect(badge(r)).toBe(false);
  });
});
