import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import SupportGeneralCreateScreen from './SupportGeneralCreateScreen';
import { supportCasesApi } from '../../api/support-cases.api';

const mockReplace = jest.fn();
let mockRole = 'customer';
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), replace: mockReplace, addListener: () => () => undefined, dispatch: jest.fn() }),
  useRoute: () => ({ params: undefined }),
}));
jest.mock('../../store/auth.store', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { role: mockRole } }) }));
let mockPrimary: { onPress?: () => unknown; disabled?: boolean; label: string } | null = null;
jest.mock('../order-flow/shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  return {
    TaskScreenShell: ({ children, primary }: { children?: React.ReactNode; primary?: typeof mockPrimary }) => { mockPrimary = primary ?? null; return R.createElement(R.Fragment, null, children); },
    Section: Pass,
    ReadOnlyNotice: ({ children, tone }: { children?: React.ReactNode; tone?: string }) => R.createElement(Text, { testID: tone === 'error' ? 'error' : 'notice' }, children),
  };
});
jest.mock('../../api/support-cases.api', () => ({ supportCasesApi: { createGeneral: jest.fn() } }));
const api = supportCasesApi as unknown as { createGeneral: jest.Mock };

const render = () => { let r!: ReactTestRenderer; act(() => { r = create(<SupportGeneralCreateScreen />); }); return r; };
const fill = (r: ReactTestRenderer, category: string, text: string) => act(() => {
  r.root.findByProps({ testID: `support-general-category-${category}` }).props.onPress();
  r.root.findByProps({ testID: 'support-general-message' }).props.onChangeText(text);
});
const submit = async () => { await act(async () => { await mockPrimary?.onPress?.(); }); };
const errorText = (r: ReactTestRenderer) => r.root.findAllByProps({ testID: 'error' }).map(n => [].concat(n.props.children).join(''));

beforeEach(() => { jest.clearAllMocks(); mockRole = 'customer'; mockPrimary = null; });

describe('SupportGeneralCreateScreen (N01)', () => {
  it('hides "Đặt dịch vụ" from a technician', () => {
    mockRole = 'technician';
    const r = render();
    expect(r.root.findAllByProps({ testID: 'support-general-category-booking_help' })).toHaveLength(0);
    expect(r.root.findAllByProps({ testID: 'support-general-category-account_login' }).length).toBeGreaterThan(0);
  });

  it('sends nothing until a group is chosen and the text has 10 characters', async () => {
    const r = render();
    act(() => { r.root.findByProps({ testID: 'support-general-message' }).props.onChangeText('ngắn'); });
    await submit();
    expect(api.createGeneral).not.toHaveBeenCalled();
  });

  it('keeps the same requestId after an unclear failure, then opens the created case', async () => {
    const r = render();
    fill(r, 'account_login', 'Tôi không đăng nhập được bằng số mới');
    api.createGeneral.mockRejectedValueOnce(new Error('Network Error'));
    await submit();
    expect(errorText(r)[0]).toContain('Chưa chắc yêu cầu đã được gửi');
    api.createGeneral.mockResolvedValueOnce({ item: { id: 'case-9' }, replayed: true, reused: false });
    await submit();
    const [first, second] = api.createGeneral.mock.calls.map(c => c[0]);
    expect(second.requestId).toBe(first.requestId);
    expect(first).toMatchObject({ category: 'account_login', message: 'Tôi không đăng nhập được bằng số mới' });
    expect(mockReplace).toHaveBeenCalledWith('SupportCaseStandalone', { caseId: 'case-9', notice: 'replayed' });
  });

  it('shows the open-case limit and uses a new requestId when the content changes after a reuse refusal', async () => {
    const r = render();
    fill(r, 'app_issue', 'Ứng dụng bị thoát khi mở ví');
    api.createGeneral.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_OPEN_CASE_LIMIT' } } } });
    await submit();
    expect(errorText(r)[0]).toContain('Bạn đang có 3 yêu cầu hỗ trợ chung chưa xong');

    api.createGeneral.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_COMMAND_REUSED' } } } });
    await submit();
    expect(mockPrimary?.disabled).toBe(true);
    act(() => { r.root.findByProps({ testID: 'support-general-message' }).props.onChangeText('Ứng dụng bị thoát khi mở ví tiền'); });
    expect(mockPrimary?.disabled).toBe(false);
    api.createGeneral.mockResolvedValueOnce({ item: { id: 'case-2' }, replayed: false, reused: false });
    await submit();
    const ids = api.createGeneral.mock.calls.map(c => c[0].requestId);
    expect(ids[2]).not.toBe(ids[1]);
    expect(mockReplace).toHaveBeenCalledWith('SupportCaseStandalone', { caseId: 'case-2', notice: 'created' });
  });

  it('night 2: two fast taps send one request (ref lock), then the button works again', async () => {
    const r = render();
    fill(r, 'app_issue', 'Ứng dụng bị thoát khi mở ví');
    let finish!: (v: unknown) => void;
    api.createGeneral.mockReturnValueOnce(new Promise((res) => { finish = res; }));
    const press = mockPrimary?.onPress;
    let first!: Promise<unknown>;
    await act(async () => { first = Promise.resolve(press?.()); void press?.(); });
    expect(api.createGeneral).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ item: { id: 'case-3' }, replayed: false, reused: false }); await first; });
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it('night 2: after a failed send the lock is released (unhappy 5xx), the next tap sends', async () => {
    const r = render();
    fill(r, 'app_issue', 'Ứng dụng bị thoát khi mở ví');
    api.createGeneral.mockRejectedValueOnce({ response: { status: 503 } });
    await submit();
    api.createGeneral.mockResolvedValueOnce({ item: { id: 'case-4' }, replayed: true, reused: false });
    await submit();
    expect(api.createGeneral).toHaveBeenCalledTimes(2);
  });
});
