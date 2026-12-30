import React from 'react';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create } from 'react-test-renderer';
import ChatListScreen, { chatReadOnlyTag, initialsOf } from './ChatListScreen';
import ChatThreadScreen from './ChatThreadScreen';
import { messagingApi } from '../../api/messaging.api';
import { useAuthStore } from '../../store/auth.store';

const mockNavigate = jest.fn();
jest.mock('../../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Medium: 'medium' },
}));

jest.mock('@expo/vector-icons', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { View: NativeView } = jest.requireActual<typeof import('react-native')>('react-native');
  const Icon = () => ReactModule.createElement(NativeView, null);
  return { Ionicons: Icon };
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useFocusEffect: (callback: () => void) => callback(),
  useRoute: () => ({
    params: { conversationId: 'conv-1', counterpartName: 'Đối phương' },
  }),
}));

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { View: NativeView } = jest.requireActual<typeof import('react-native')>('react-native');
  const Passthrough = ({ children, ...props }: { children?: React.ReactNode }) =>
    ReactModule.createElement(NativeView, props, children);
  return {
    SafeAreaProvider: Passthrough,
    SafeAreaView: Passthrough,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
jest.mock('../../api/messaging.api', () => ({
  messagingApi: {
    listConversations: jest.fn(),
    getConversation: jest.fn(),
    listMessages: jest.fn(),
    sendMessage: jest.fn(),
    editMessage: jest.fn(),
    deleteMessage: jest.fn(),
    markRead: jest.fn(),
  },
}));

jest.mock('../../services/chat-socket.service', () => ({
  chatSocketService: {
    connect: jest.fn(async () => undefined),
    subscribe: jest.fn(() => () => undefined),
    joinConversation: jest.fn(),
    forgetConversation: jest.fn(),
    sendTyping: jest.fn(),
  },
}));

const mockedApi = messagingApi as unknown as {
  listConversations: jest.Mock;
  getConversation: jest.Mock;
  listMessages: jest.Mock;
  markRead: jest.Mock;
};

async function flushMicrotasks(times = 3) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function visibleText(renderer: ReturnType<typeof create>) {
  return renderer.root
    .findAllByType(Text)
    .map((node) => {
      const children = node.props.children;
      if (typeof children === 'string') return children;
      if (Array.isArray(children))
        return children.filter((child) => typeof child === 'string').join('');
      return '';
    })
    .join('\n');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.markRead.mockResolvedValue(undefined);
});

describe('ChatListScreen real-UI presentation', () => {
  it('shows the Vietnamese title, loading copy, then honest empty copy without fake actions', async () => {
    mockedApi.listConversations.mockResolvedValue([]);
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatListScreen />);
    });
    await flushMicrotasks();

    const text = visibleText(renderer);
    expect(text).toContain('Tin nhắn');
    expect(text).toContain('Chưa có cuộc trò chuyện nào');
    expect(text).toContain('Cuộc trò chuyện sẽ mở ra sau khi bạn đặt lịch');
    // No compose CTA: conversations only open from a received job, never created here.
    expect(
      renderer.root.findAllByProps({ accessibilityLabel: 'Soạn tin nhắn mới' }),
    ).toHaveLength(0);
    // No fabricated delivery, read-receipt, success or address claims.
    expect(text).not.toMatch(/đã gửi thành công|gửi thành công|đã đọc|đã nhận|chưa đọc/i);
    expect(text).not.toMatch(/\b(?:số nhà|đường|phường|quận)\b/i);
  });

  it.each([['customer', 1], ['technician', 0]] as const)('offers "Liên hệ hỗ trợ" above the conversations to a %s: %i', async (role, count) => {
    mockedApi.listConversations.mockResolvedValue([]);
    useAuthStore.setState({ user: { id: 'u1', role } as never, isAuthenticated: true });
    let renderer!: ReturnType<typeof create>;
    try {
      await act(async () => { renderer = create(<ChatListScreen />); });
      await flushMicrotasks();
      const buttons = renderer.root.findAllByType(TouchableOpacity).filter((node) => node.props.testID === 'chat-contact-support');
      expect(buttons).toHaveLength(count);
      buttons.forEach((button) => act(() => button.props.onPress()));
      if (count) expect(mockNavigate).toHaveBeenLastCalledWith('SupportGeneralCreate');
    } finally {
      act(() => renderer.unmount());
      useAuthStore.setState({ user: null, isAuthenticated: false });
    }
  });

  it('renders backend-provided rows and retries after a load failure', async () => {
    mockedApi.listConversations.mockRejectedValue(new Error('offline'));
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatListScreen />);
    });
    await flushMicrotasks();

    expect(visibleText(renderer)).toContain('Không tải được danh sách tin nhắn');
    const callsBeforeRetry = mockedApi.listConversations.mock.calls.length;
    mockedApi.listConversations.mockResolvedValue([
      {
        id: 'conv-1',
        bookingId: 'booking-1',
        serviceOrderId: null,
        status: 'active',
        serviceName: 'Sửa điều hòa',
        counterpart: { id: 'user-2', fullName: 'Đối phương', avatarUrl: null, role: 'technician' },
        lastMessageAt: null,
        lastMessagePreview: 'Xin chào',
        unreadCount: 3,
        canSend: true,
      },
    ]);
    await act(async () => {
      renderer.root
        .findByProps({ accessibilityLabel: 'Thử tải lại danh sách tin nhắn' })
        .props.onPress();
    });
    await flushMicrotasks();

    expect(mockedApi.listConversations.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
    const text = visibleText(renderer);
    expect(text).toContain('Đối phương');
    expect(text).toContain('Xin chào');
    expect(
      renderer.root.findAll(
        (node) =>
          node.type === TouchableOpacity &&
          node.props.accessibilityLabel === 'Cuộc trò chuyện với Đối phương',
      ),
    ).toHaveLength(1);
  });
});

describe('ChatThreadScreen real-UI presentation', () => {
  function mockThreadLoaded(canSend: boolean) {
    mockedApi.getConversation.mockResolvedValue({
      id: 'conv-1',
      bookingId: 'booking-1',
      serviceOrderId: null,
      status: 'active',
      serviceName: null,
      counterpart: { id: 'user-2', fullName: 'Đối phương', avatarUrl: null, role: 'technician' },
      lastMessageAt: null,
      lastMessagePreview: null,
      unreadCount: 0,
      canSend,
    });
    mockedApi.listMessages.mockResolvedValue({ data: [], nextBefore: null });
  }

  it('shows the real counterpart name with an honest empty state and labelled composer', async () => {
    mockThreadLoaded(true);
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatThreadScreen />);
    });
    await flushMicrotasks();

    const text = visibleText(renderer);
    expect(text).toContain('Đối phương');
    expect(text).toContain('Hãy gửi tin nhắn đầu tiên để trao đổi về công việc.');
    expect(
      renderer.root.findAll(
        (node) =>
          node.type === TextInput && node.props.accessibilityLabel === 'Nhập tin nhắn',
      ),
    ).toHaveLength(1);
    expect(text).not.toMatch(/đã gửi thành công|gửi thành công|đã đọc|đã nhận|đã xem/i);
    expect(text).not.toMatch(/\b(?:số nhà|đường|phường|quận)\b/i);
  });

  it('shows a call log line as a call history entry, not as an automated chat bubble', async () => {
    mockThreadLoaded(true);
    mockedApi.listMessages.mockResolvedValue({
      data: [{
        id: 'm-call', conversationId: 'conv-1', senderId: 'user-2', content: 'Cuộc gọi nhỡ',
        isAutomated: true, isDeleted: false, editedAt: null, createdAt: '2026-12-26T03:00:00.000Z',
      }],
      nextBefore: null,
    });
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatThreadScreen />);
    });
    await flushMicrotasks();

    expect(renderer.root.findAll((node) => node.props.testID === 'chat-call-log').length).toBeGreaterThan(0);
    const text = visibleText(renderer);
    expect(text).toContain('Cuộc gọi nhỡ');
    expect(text).not.toContain('Tin nhắn tự động');
  });

  it('shows a retryable error instead of a misleading empty state when loading fails', async () => {
    mockedApi.getConversation.mockRejectedValue(new Error('offline'));
    mockedApi.listMessages.mockResolvedValue({ data: [], nextBefore: null });
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatThreadScreen />);
    });
    await flushMicrotasks();

    expect(visibleText(renderer)).toContain('Không tải được cuộc trò chuyện');
    const callsBeforeRetry = mockedApi.getConversation.mock.calls.length;
    mockedApi.getConversation.mockResolvedValue({
      id: 'conv-1',
      bookingId: 'booking-1',
      serviceOrderId: null,
      status: 'active',
      serviceName: null,
      counterpart: { id: 'user-2', fullName: 'Đối phương', avatarUrl: null, role: 'technician' },
      lastMessageAt: null,
      lastMessagePreview: null,
      unreadCount: 0,
      canSend: true,
    });
    await act(async () => {
      renderer.root
        .findByProps({ accessibilityLabel: 'Thử tải lại cuộc trò chuyện' })
        .props.onPress();
    });
    await flushMicrotasks();

    expect(mockedApi.getConversation.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
    expect(visibleText(renderer)).toContain('Đối phương');
  });

  it('keeps the send composer hidden until the server confirms chat permission', async () => {
    mockedApi.getConversation.mockImplementation(() => new Promise(() => undefined));
    mockedApi.listMessages.mockImplementation(() => new Promise(() => undefined));
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatThreadScreen />);
    });
    expect(visibleText(renderer)).toContain('Đang xác minh quyền nhắn tin');
    expect(renderer.root.findAll((node) =>
      node.type === TextInput && node.props.accessibilityLabel === 'Nhập tin nhắn',
    )).toHaveLength(0);
    expect(renderer.root.findAll((node) =>
      node.type === TouchableOpacity && node.props.accessibilityLabel === 'Gửi tin nhắn',
    )).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('hides the composer and keeps an honest read-only note when sending is not allowed', async () => {
    mockThreadLoaded(false);
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<ChatThreadScreen />);
    });
    await flushMicrotasks();

    expect(visibleText(renderer)).toContain(
      'Cuộc trò chuyện này chỉ còn xem lại được.',
    );
    expect(
      renderer.root.findAll(
        (node) =>
          node.type === TextInput && node.props.accessibilityLabel === 'Nhập tin nhắn',
      ),
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByType(TouchableOpacity).filter(
        (node) => node.props.accessibilityLabel === 'Gửi tin nhắn',
      ),
    ).toHaveLength(0);
  });
});

describe('chat list read-only reason', () => {
  const row = {
    id: 'conv-9', bookingId: 'booking-9', serviceOrderId: 'order-9', status: 'closed', serviceName: 'Sửa điều hòa', orderCode: 'FH-20261031-6DFAA600',
    counterpart: { id: 'user-2', fullName: 'Khách', avatarUrl: null, role: 'customer' }, lastMessageAt: null, lastMessagePreview: 'Cảm ơn', unreadCount: 0,
  };
  it('takes the avatar letter from the given name, not from a note in brackets or a number', () => {
    expect(initialsOf('Trần Quốc Việt (kiểm thử 103)')).toBe('V');
    expect(initialsOf('Khach Hang 3')).toBe('H');
    expect(initialsOf('  ')).toBe('?');
    expect(initialsOf('123')).toBe('?');
  });

  it('says the order is finished when the server closed the chat for that, never "another technician"', async () => {
    expect(chatReadOnlyTag({ canSend: false, closedReason: 'order_completed' })).toBe('Chỉ xem lại — đơn đã hoàn tất');
    expect(chatReadOnlyTag({ canSend: false, closedReason: 'order_cancelled' })).toBe('Chỉ xem lại — đơn đã huỷ');
    expect(chatReadOnlyTag({ canSend: false, closedReason: null })).toBe('Chỉ xem lại');
    expect(chatReadOnlyTag({ canSend: true, closedReason: null })).toBeNull();
    mockedApi.listConversations.mockResolvedValue([{ ...row, canSend: false, closedReason: 'order_completed' }]);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<ChatListScreen />); });
    await flushMicrotasks();
    const text = visibleText(renderer);
    expect(text).toContain('Chỉ xem lại — đơn đã hoàn tất');
    expect(text).not.toContain('thợ khác');
    await act(async () => renderer.unmount());
  });
});
