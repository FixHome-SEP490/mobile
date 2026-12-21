import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import ScopedSupportCasesCard, { SCOPED_SUPPORT_PAGE_SIZE } from './ScopedSupportCasesCard';

const mockNavigate = jest.fn();
const mockListMine = jest.fn();
let mockUserId = 'customer-1';
let mockFocus: (() => void) | null = null;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: (cb: () => void) => {
    const react = jest.requireActual('react');
    react.useEffect(() => { mockFocus = cb; cb(); }, [cb]);
  },
}));
jest.mock('../../../api/support-cases.api', () => ({ supportCasesApi: { listMine: (...a: unknown[]) => mockListMine(...a) } }));
jest.mock('../../../store/auth.store', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: mockUserId } }) }));
jest.mock('./useSupportCaseLive', () => ({ useSupportCasesLive: jest.fn() }));

const row = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, caseType: 'quality', status: 'open', createdAt: '2026-12-20T01:00:00.000Z', nextStep: null, ...over });
const page = (data: unknown[], total = data.length, p = 1) =>
  ({ data, total, page: p, limit: SCOPED_SUPPORT_PAGE_SIZE, totalPages: Math.ceil(total / SCOPED_SUPPORT_PAGE_SIZE) });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const text = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(t => [].concat(t.props.children).join('')).join(' | ');
const has = (r: ReactTestRenderer, id: string) => r.root.findAllByProps({ testID: id }).length > 0;

async function mount(props: Partial<React.ComponentProps<typeof ScopedSupportCasesCard>> = {}) {
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(<ScopedSupportCasesCard scope={{ bookingId: 'b-1' }} eyebrow="HỖ TRỢ LỊCH NÀY" emptyText="Lịch này chưa có yêu cầu hỗ trợ."
      testID="card" {...props} />);
  });
  await flush();
  return r;
}

beforeEach(() => { mockNavigate.mockReset(); mockListMine.mockReset(); mockUserId = 'customer-1'; mockFocus = null; });

it('reads only this booking, fresh, and opens the standalone case by id', async () => {
  mockListMine.mockResolvedValue(page([row('c-old', { status: 'resolved' }), row('c-live', { nextStep: 'BEING_HANDLED' })]));
  const r = await mount();
  expect(mockListMine).toHaveBeenCalledWith({ bookingId: 'b-1', serviceOrderId: undefined, page: 1, limit: SCOPED_SUPPORT_PAGE_SIZE }, { fresh: true });
  expect(text(r)).toContain('Chất lượng sửa chữa · Đang mở');
  expect(text(r)).toContain('FixHome đang xử lý');
  act(() => r.root.findByProps({ testID: 'card-case' }).props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('SupportCaseStandalone', { caseId: 'c-live' });
  // Nothing that changes the booking: no cancel, rebook, technician change or new request here.
  expect(text(r)).not.toMatch(/Hủy|Đặt lịch|Đổi kỹ thuật viên|Gửi yêu cầu mới/);
});

it('tells empty, failed and denied apart, and retries a failure', async () => {
  mockListMine.mockResolvedValueOnce(page([]));
  const empty = await mount();
  expect(has(empty, 'card-empty')).toBe(true);
  expect(text(empty)).toContain('Lịch này chưa có yêu cầu hỗ trợ.');

  mockListMine.mockRejectedValueOnce(new Error('offline'));
  const failed = await mount();
  expect(text(failed)).toContain('Chưa tải được dữ liệu.');
  mockListMine.mockResolvedValueOnce(page([row('c-1')]));
  await act(async () => { failed.root.findByProps({ testID: 'card-retry' }).props.onPress(); });
  await flush();
  expect(has(failed, 'card-case')).toBe(true);

  mockListMine.mockRejectedValueOnce({ response: { status: 403 } });
  const denied = await mount();
  expect(text(denied)).toContain('Không mở được hồ sơ này.');
  expect(has(denied, 'card-retry')).toBe(false);
  expect(has(denied, 'card-case')).toBe(false);
});

it('lists every case of the scope across pages without duplicates', async () => {
  const first = [row('c1'), row('c2'), row('c3'), row('c4'), row('c5')];
  mockListMine.mockResolvedValueOnce(page(first, 7));
  const r = await mount();
  expect(text(r)).toContain('Xem tất cả yêu cầu (7)');
  act(() => r.root.findByProps({ testID: 'card-all' }).props.onPress());
  // c5 moved to page 2 while reading: shown once only.
  mockListMine.mockResolvedValueOnce(page([row('c5'), row('c6'), row('c7')], 7, 2));
  await act(async () => { r.root.findByProps({ testID: 'card-more' }).props.onPress(); });
  await flush();
  expect(mockListMine).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }), { fresh: true });
  // The renderer reports a Pressable and its host node; one id per case is what matters.
  const ids = [...new Set(r.root.findAllByProps({ accessibilityRole: 'button' }).map(n => n.props.testID)
    .filter((id: string) => id?.startsWith('card-row-')))];
  const shown = r.root.findAllByProps({ testID: 'card-case' }).length ? 1 : 0;
  expect(ids.length + shown).toBe(7);
  expect(has(r, 'card-more')).toBe(false);
});

it('drops a late answer for another account and shows the read-only note for an old order', async () => {
  let resolveOld!: (v: unknown) => void;
  mockListMine.mockReturnValueOnce(new Promise(res => { resolveOld = res; }));
  const r = await mount({ scope: { serviceOrderId: 'o-old' }, readOnlyNote: 'Chỉ xem. Bạn không còn phụ trách đơn này.' });
  mockUserId = 'technician-2';
  mockListMine.mockResolvedValueOnce(page([]));
  await act(async () => {
    r.update(<ScopedSupportCasesCard scope={{ serviceOrderId: 'o-old' }} eyebrow="HỖ TRỢ ĐƠN CŨ" emptyText="Không có" testID="card"
      readOnlyNote="Chỉ xem. Bạn không còn phụ trách đơn này." />);
  });
  await flush();
  await act(async () => { resolveOld(page([row('secret')])); });
  await flush();
  expect(has(r, 'card-case')).toBe(false);
  expect(has(r, 'card-empty')).toBe(true);

  mockListMine.mockResolvedValueOnce(page([row('mine', { status: 'resolved' })]));
  await act(async () => { mockFocus?.(); });
  await flush();
  expect(text(r)).toContain('Chỉ xem. Bạn không còn phụ trách đơn này.');
  expect(mockListMine).toHaveBeenLastCalledWith(expect.objectContaining({ serviceOrderId: 'o-old', bookingId: undefined }), { fresh: true });
});
