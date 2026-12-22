import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text } from 'react-native';
import OrderSupportCard from './OrderSupportCard';
import { pickCardCase, supportCaseWaitingText } from './support-case-copy';

// NOT RUN in this change (static checks only).

const mockNavigate = jest.fn();
const mockController = { loadList: jest.fn() };
const mockState: any = { phase: 'idle', list: { status: 'ready', data: [] } };
jest.mock('./useOrderSupport', () => ({ useOrderSupport: () => ({ controller: mockController, state: mockState, allowedTypes: [] }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('./SupportChatButton', () => ({ __esModule: true, default: (p: { caseId: string }) => jest.requireActual('react').createElement('SupportChatButton', p) }));

const row = (over: Record<string, unknown>) => ({ id: 'c1', caseType: 'quality', status: 'open', createdAt: '2026-12-18T01:00:00.000Z', nextStep: null, ...over });

function render(rebook?: { label: string; press: () => void; disabled: boolean }) {
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<OrderSupportCard rebook={rebook} />); });
  const text = r.root.findAllByType(Text).map(t => [].concat(t.props.children).join('')).join(' | ');
  return { r, text };
}

beforeEach(() => { mockNavigate.mockReset(); mockState.list = { status: 'ready', data: [] }; mockState.listTotal = null; });

it('offers only a new request when the order has no case', () => {
  const { r, text } = render();
  expect(text).toContain('HỖ TRỢ ĐƠN NÀY');
  expect(text).toContain('Đơn này chưa có yêu cầu hỗ trợ.');
  expect(r.root.findAllByProps({ testID: 'order-support-card-open' })).toHaveLength(0);
  expect(r.root.findAllByType('SupportChatButton' as any)).toHaveLength(0);
  act(() => r.root.findByProps({ testID: 'order-support-card-create' }).props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('SupportCreate');
});

it('shows the open case, who it waits for, and opens it', () => {
  mockState.list = { status: 'ready', data: [row({ id: 'old', status: 'resolved', createdAt: '2026-12-19T00:00:00.000Z' }), row({ id: 'live', nextStep: 'BEING_HANDLED' })] };
  const { r, text } = render();
  expect(text).toContain('Chất lượng sửa chữa · Đang mở');
  expect(text).toContain('FixHome đang xử lý');
  act(() => r.root.findByProps({ testID: 'order-support-card-open' }).props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('SupportCaseDetail', { caseId: 'live' });
  expect(r.root.findByType('SupportChatButton' as any).props.caseId).toBe('live');
});

it('offers the existing rebook action only when the case asks for it, and never anything else', () => {
  const press = jest.fn();
  mockState.list = { status: 'ready', data: [row({ status: 'resolved', nextStep: 'CONFIRM_REBOOK' })] };
  const { r } = render({ label: 'Đặt lịch mới', press, disabled: false });
  act(() => r.root.findByProps({ testID: 'order-support-card-rebook' }).props.onPress());
  expect(press).toHaveBeenCalledTimes(1);
  mockState.list = { status: 'ready', data: [row({ status: 'resolved', nextStep: 'VIEW_RESULT' })] };
  expect(render({ label: 'Đặt lịch mới', press, disabled: false }).r.root.findAllByProps({ testID: 'order-support-card-rebook' })).toHaveLength(0);
});

it('falls back to the status when an older server sends no next step', () => {
  expect(supportCaseWaitingText({ status: 'open', nextStep: null })).toBe('FixHome đang xem yêu cầu của bạn');
  expect(supportCaseWaitingText({ status: 'rejected' })).toBe('Đã có kết quả');
  expect(pickCardCase([])).toBeNull();
});

describe('V4b M3: "Xem tất cả yêu cầu (n)"', () => {
  it('appears only when the server counts more than one case, and opens the order list', () => {
    mockState.list = { status: 'ready', data: [row({ id: 'live' })] };
    mockState.listTotal = 1;
    expect(render().r.root.findAllByProps({ testID: 'order-support-card-all' })).toHaveLength(0);
    mockState.listTotal = 7;
    const { r, text } = render();
    expect(text).toContain('Xem tất cả yêu cầu (7)');
    act(() => r.root.findByProps({ testID: 'order-support-card-all' }).props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('SupportCases');
    // One case still stands out.
    expect(r.root.findByType('SupportChatButton' as any).props.caseId).toBe('live');
  });
});
