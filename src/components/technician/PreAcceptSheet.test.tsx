import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { InvitationItem } from '../../api/bookings.api';
import PreAcceptSheet, { needsPreAccept, preAcceptPrint } from './PreAcceptSheet';
import { guaranteeIndicatorText } from './GuaranteeIndicator';

const mockContact = jest.fn();
const mockChat = jest.fn();
const mockOpen = jest.fn();
let mockNotify: (s: unknown) => void = () => undefined;
jest.mock('../../api/bookings.api', () => ({ bookingsApi: { getInvitationContact: (...a: unknown[]) => mockContact(...a), openInvitationConversation: (...a: unknown[]) => mockChat(...a) } }));
jest.mock('../../utils/external-links', () => ({ ...jest.requireActual('../../utils/external-links'), openExternal: (...a: unknown[]) => mockOpen(...a) }));
jest.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../store/auth.store', () => ({ useAuthStore: {
  getState: () => ({ isAuthenticated: true, user: { id: 't', role: 'technician' } }),
  subscribe: (fn: (s: unknown) => void) => { mockNotify = fn; return () => undefined; },
} }));

const inv = (over: object = {}) => ({ id: 'i-1', bookingId: 'b-1', status: 'PENDING', priorityOrder: 1, invitedAt: '', expiresAt: '2031-01-01T00:00:00Z', booking: null, contactAvailable: true, guaranteeStatus: 'NONE', ...over }) as unknown as InvitationItem;
const on = { onAccept: jest.fn(), onDecline: jest.fn(), onClose: jest.fn(), onOpenChat: jest.fn() };
const text = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(n => [n.props.children].flat().join('')).join('\n');
const press = (r: ReactTestRenderer, id: string) => act(async () => { r.root.findByProps({ testID: id }).props.onPress(); });
async function open(over: object = {}) {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<PreAcceptSheet invitation={inv(over)} busy={false} {...on} />); });
  return r;
}
beforeEach(() => jest.clearAllMocks());

it('says each combination in its own words', () => {
  expect(guaranteeIndicatorText({ guaranteeStatus: 'NONE' }, false)).toBe('Khách thanh toán sau • Chưa có khoản đảm bảo');
  expect(guaranteeIndicatorText({ guaranteeStatus: 'NONE' }, true)).toBe('Đơn chưa có khoản đảm bảo');
  expect(guaranteeIndicatorText({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 }, false)).toMatch(/^Đã có đảm bảo 50\.000/);
  expect(guaranteeIndicatorText({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 }, true)).toMatch(/^Đã giữ 50\.000.* đảm bảo$/);
  expect(guaranteeIndicatorText({ guaranteeStatus: 'UNKNOWN' }, false)).toBe('Chưa xác nhận khoản đảm bảo');
  expect(guaranteeIndicatorText({}, true)).toBeNull();
});

it('is needed without a held guarantee or with a high-risk customer, never for an older server', () => {
  expect(needsPreAccept(inv())).toBe(true);
  expect(needsPreAccept(inv({ guaranteeStatus: 'UNKNOWN' }))).toBe(true);
  expect(needsPreAccept(inv({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 }))).toBe(false);
  expect(needsPreAccept(inv({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000, customerHighRisk: true }))).toBe(true);
  expect(needsPreAccept(inv({ guaranteeStatus: undefined, customerHighRisk: true }))).toBe(false);
  expect(preAcceptPrint(inv())).not.toBe(preAcceptPrint(inv({ customerHighRisk: true })));
});

it('asks for the phone only on the tap, once for a double tap, and never accepts', async () => {
  let answer!: (v: unknown) => void;
  mockContact.mockReturnValue(new Promise(r => { answer = r; }));
  const r = await open();
  expect(mockContact).not.toHaveBeenCalled();
  const call = r.root.findByProps({ testID: 'pre-accept-call' });
  await act(async () => { call.props.onPress(); call.props.onPress(); });
  expect(mockContact).toHaveBeenCalledTimes(1);
  await act(async () => { answer({ customerName: 'Lan', phone: '0900000001' }); });
  expect(text(r)).toContain('Lan · 0900000001');
  expect(mockOpen.mock.calls[0][0]).toBe('tel:0900000001');
  expect(on.onAccept).not.toHaveBeenCalled();
  // Signing out or changing role drops the number at once.
  await act(async () => { mockNotify({ isAuthenticated: false, user: null }); });
  expect(text(r)).not.toContain('0900000001');
});

it('a customer without a number: says so, opens no call and keeps the chat', async () => {
  mockContact.mockResolvedValue({ customerName: 'Lan', phone: null });
  mockChat.mockResolvedValue('c-1');
  const r = await open();
  await press(r, 'pre-accept-call');
  expect(text(r)).toContain('Khách chưa có số điện thoại, bạn nhắn qua FixHome nhé');
  expect(mockOpen).not.toHaveBeenCalled();
  await press(r, 'pre-accept-chat');
  expect(on.onOpenChat).toHaveBeenCalledWith('c-1');
  expect(on.onAccept).not.toHaveBeenCalled();
});

it.each([[403, undefined, 'chưa được liên hệ'], [409, 'INVITATION_ALREADY_TAKEN', 'đã có người nhận'], [409, 'INVITATION_EXPIRED', 'hết hạn'], [429, undefined, 'đợi vài phút'], [503, undefined, 'thử lại']])(
  'error %s %s is said plainly and can be tried again', async (status, code, words) => {
    mockContact.mockRejectedValue({ response: { status, data: { error: { code } } } });
    const r = await open();
    await press(r, 'pre-accept-call');
    expect(text(r)).toContain(words);
    expect(text(r)).not.toMatch(/INVITATION_|\b(403|409|429|503)\b/);
    expect(r.root.findByProps({ testID: 'pre-accept-call' }).props.disabled).toBe(false);
  });

it('has no contact buttons when the server does not allow it', async () => {
  const r = await open({ contactAvailable: undefined, customerHighRisk: true });
  expect(r.root.findAllByProps({ testID: 'pre-accept-call' })).toHaveLength(0);
  expect(text(r)).not.toMatch(/gọi hoặc nhắn/i);
  await press(r, 'pre-accept-confirm');
  expect(on.onAccept).toHaveBeenCalledTimes(1);
});

it('"Không nhận" asks once more: one tap declines nothing, and the invitation can be kept', async () => {
  const r = await open();
  await press(r, 'pre-accept-decline');
  expect(on.onDecline).not.toHaveBeenCalled();
  expect(text(r)).toContain('Bạn chắc chắn muốn từ chối lời mời này?');
  expect(r.root.findAllByProps({ testID: 'pre-accept-confirm' })).toHaveLength(0);
  await press(r, 'pre-accept-decline-cancel');
  expect(on.onDecline).not.toHaveBeenCalled();
  expect(r.root.findAllByProps({ testID: 'pre-accept-confirm' }).length).toBeGreaterThan(0);
  await press(r, 'pre-accept-decline');
  await press(r, 'pre-accept-decline-confirm');
  expect(on.onDecline).toHaveBeenCalledTimes(1);
  expect(on.onAccept).not.toHaveBeenCalled();
});

it('"Để sau" closes the sheet and answers nothing', async () => {
  const r = await open();
  await press(r, 'pre-accept-close');
  expect(on.onClose).toHaveBeenCalledTimes(1);
  expect(on.onDecline).not.toHaveBeenCalled();
  expect(on.onAccept).not.toHaveBeenCalled();
});

it('while the inbox cannot be read nothing is answered; closing still works', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<PreAcceptSheet invitation={inv()} busy={false} stale {...on} />); });
  expect(text(r)).toContain('Chưa tải lại được lời mời.');
  expect(r.root.findByProps({ testID: 'pre-accept-confirm' }).props.disabled).toBe(true);
  expect(r.root.findByProps({ testID: 'pre-accept-decline' }).props.disabled).toBe(true);
  await press(r, 'pre-accept-close');
  expect(on.onClose).toHaveBeenCalledTimes(1);
});
