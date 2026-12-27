import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import SupportCaseStandaloneScreen from './SupportCaseStandaloneScreen';
import { supportCasesApi } from '../../../api/support-cases.api';

// V6 MOB-02: the standalone case locks new actions the moment a read starts and unlocks only on a fresh copy.
const mockPanel = jest.fn((_: Record<string, unknown>) => null);
jest.mock('./SupportCaseProgressPanel', () => ({ __esModule: true, default: (p: Record<string, unknown>) => mockPanel(p) }));
const mockChat = jest.fn((_: Record<string, unknown>) => null);
jest.mock('./SupportChatButton', () => ({ __esModule: true, default: (p: Record<string, unknown>) => mockChat(p) }));
const mockDraftCard = jest.fn((_: Record<string, unknown>) => null);
jest.mock('../../support/AssistedDraftCard', () => ({ __esModule: true, default: (p: Record<string, unknown>) => mockDraftCard(p) }));
jest.mock('./useSupportCaseLive', () => ({ useSupportCaseLive: jest.fn() }));
jest.mock('../../../store/auth.store', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { role: mockRole } }) }));
let mockRole = 'customer';
let mockFocused = true;
let mockParams: Record<string, unknown> = { caseId: 'case-1' };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
  useIsFocused: () => mockFocused,
}));
let mockRefresh: (() => unknown) | null = null;
const mockRows: { label: string; value: unknown }[] = [];
jest.mock('../shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  return {
    TaskScreenShell: ({ children, secondary }: { children?: React.ReactNode; secondary?: { onPress: () => unknown } }) => {
      mockRefresh = secondary?.onPress ?? null;
      return R.createElement(R.Fragment, null, children);
    },
    Section: Pass, DetailRow: (p: { label: string; value: unknown }) => { mockRows.push(p); return null; },
    ReadOnlyNotice: ({ children }: { children?: React.ReactNode }) => R.createElement(Text, { testID: 'notice' }, children),
  };
});
jest.mock('../../../api/support-cases.api', () => ({ supportCasesApi: { getMine: jest.fn() } }));
const api = supportCasesApi as unknown as { getMine: jest.Mock };
const item = (over: Record<string, unknown> = {}) => ({ id: 'case-1', status: 'in_review', caseType: 'other', reason: 'r', description: null,
  resolutionReason: null, resolvedAt: null, serviceOrderId: null, ...over });
const last = () => mockPanel.mock.calls[mockPanel.mock.calls.length - 1]?.[0];
const notices = (r: ReactTestRenderer) => r.root.findAllByProps({ testID: 'notice' }).map(n => [].concat(n.props.children).join(''));

beforeEach(() => { jest.clearAllMocks(); mockFocused = true; mockRefresh = null; mockParams = { caseId: 'case-1' }; });

it('a manual refresh locks at once (current=false, same panel), a fresh copy unlocks; a network error keeps a locked copy', async () => {
  api.getMine.mockResolvedValueOnce(item());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(last()).toMatchObject({ current: true });
  let answer!: (v: unknown) => void;
  api.getMine.mockImplementationOnce(() => new Promise(res => { answer = res; }));
  await act(async () => { void mockRefresh?.(); });
  expect(last()).toMatchObject({ current: false });
  expect(notices(r).join(' ')).toContain('Đang kiểm tra trạng thái mới');
  await act(async () => { answer(item({ status: 'resolved' })); });
  expect(last()).toMatchObject({ current: true, item: expect.objectContaining({ status: 'resolved' }) });
  api.getMine.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { void mockRefresh?.(); });
  expect(last()).toMatchObject({ current: false });
  expect(mockChat).toHaveBeenCalled();
  act(() => r.unmount());
});

it('an official 403/404 drops the content and the chat entry', async () => {
  api.getMine.mockResolvedValueOnce(item());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  mockPanel.mockClear(); mockChat.mockClear();
  api.getMine.mockRejectedValueOnce({ response: { status: 404 } });
  await act(async () => { void mockRefresh?.(); });
  expect(mockPanel).not.toHaveBeenCalled();
  expect(mockChat).not.toHaveBeenCalled();
  expect(notices(r).join(' ')).toContain('Bạn không có quyền xem nội dung này.');
  act(() => r.unmount());
});

it('coming back to the screen reads the case again', async () => {
  api.getMine.mockResolvedValue(item());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(api.getMine).toHaveBeenCalledTimes(1);
  mockFocused = false;
  await act(async () => { r.update(<SupportCaseStandaloneScreen />); });
  mockFocused = true;
  await act(async () => { r.update(<SupportCaseStandaloneScreen />); });
  expect(api.getMine).toHaveBeenCalledTimes(2);
  act(() => r.unmount());
});

it('N01: a closed general case offers only a new request; a closed appeal offers nothing', async () => {
  api.getMine.mockResolvedValueOnce(item({ status: 'rejected', scope: 'GENERAL', category: 'wallet_payment' }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(notices(r).join(' ')).toContain('Yêu cầu này đã đóng nên không gửi thêm tin được');
  expect(r.root.findAllByProps({ testID: 'support-standalone-new-general' }).length).toBeGreaterThan(0);
  act(() => r.unmount());

  api.getMine.mockResolvedValueOnce(item({ status: 'resolved', scope: 'HISTORICAL_APPEAL' }));
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(notices(r).join(' ')).toContain('Yêu cầu này đã đóng.');
  expect(r.root.findAllByProps({ testID: 'support-standalone-new-general' })).toHaveLength(0);
  act(() => r.unmount());
});

it('a general case shows the typed message as "Nội dung" and hides the empty description row', async () => {
  mockRows.length = 0;
  api.getMine.mockResolvedValueOnce(item({ scope: 'GENERAL', category: 'app_issue', reason: 'Ứng dụng bị treo khi mở ví', description: null }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(mockRows).toContainEqual(expect.objectContaining({ label: 'Nội dung', value: 'Ứng dụng bị treo khi mở ví' }));
  expect(mockRows.some(row => row.label === 'Mô tả' || row.label === 'Lý do')).toBe(false);
  act(() => r.unmount());

  mockRows.length = 0;
  api.getMine.mockResolvedValueOnce(item({ scope: 'ORDER', reason: 'Máy vẫn kêu', description: null }));
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(mockRows).toContainEqual(expect.objectContaining({ label: 'Lý do', value: 'Máy vẫn kêu' }));
  expect(mockRows.some(row => row.label === 'Mô tả')).toBe(true);
  act(() => r.unmount());
});

it('the draft card is offered on every customer case, whatever its category; not on an appeal and not to a technician', async () => {
  const shown = async (over: Record<string, unknown>) => {
    mockDraftCard.mockClear();
    api.getMine.mockResolvedValueOnce(item(over));
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
    const calls = mockDraftCard.mock.calls.map(([props]) => props.caseId);
    act(() => r.unmount());
    return calls.includes('case-1');
  };
  expect(await shown({ scope: 'GENERAL', category: 'booking_help' })).toBe(true);
  expect(await shown({ scope: 'GENERAL', category: 'wallet_payment' })).toBe(true);
  expect(await shown({ scope: 'ORDER', caseType: 'other', serviceOrderId: 'o-1' })).toBe(true);
  expect(await shown({})).toBe(true);
  expect(await shown({ scope: 'HISTORICAL_APPEAL' })).toBe(false);
  mockRole = 'technician';
  expect(await shown({ scope: 'GENERAL', category: 'booking_help' })).toBe(false);
  mockRole = 'customer';
});

it('shows the closing time in Vietnam time and drops the "sent" note once the case is closed', async () => {
  mockParams = { caseId: 'case-1', notice: 'created' };
  mockRows.length = 0;
  api.getMine.mockResolvedValueOnce(item({ scope: 'GENERAL', category: 'app_issue' }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(notices(r).join(' ')).toContain('Đã gửi yêu cầu.');
  act(() => r.unmount());

  mockRows.length = 0;
  api.getMine.mockResolvedValueOnce(item({ scope: 'GENERAL', category: 'app_issue', status: 'rejected', resolvedAt: '2026-12-27T13:33:50.008Z' }));
  await act(async () => { r = create(<SupportCaseStandaloneScreen />); });
  expect(notices(r).join(' ')).not.toContain('Đã gửi yêu cầu.');
  expect(mockRows).toContainEqual(expect.objectContaining({ label: 'Thời điểm xử lý', value: '20:33 27/12/2026' }));
  act(() => r.unmount());
});
