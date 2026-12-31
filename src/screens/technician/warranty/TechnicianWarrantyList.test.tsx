import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TouchableOpacity } from 'react-native';
import { TechnicianWarrantyList } from './TechnicianWarrantyList';
import { WarrantyInvitations } from './WarrantyInvitations';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';
import { useBadgeStore } from '../../../store/badge.store';

const mockNavigate = jest.fn();
let mockFocusListeners: (() => void)[] = [];
const emitFocus = async () => {
  await act(async () => {
    for (const listener of [...mockFocusListeners]) listener();
  });
};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    addListener: (event: string, listener: () => void) => {
      if (event === 'focus') mockFocusListeners.push(listener);
      return () => { mockFocusListeners = mockFocusListeners.filter(fn => fn !== listener); };
    },
  }),
}));
jest.mock('../../../hooks/useLiveRefresh', () => ({ useLiveRefresh: jest.fn() }));
jest.mock('../../../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../api/technician-warranty.api', () => ({ technicianWarrantyApi: { listMine: jest.fn() } }));
const listMine = technicianWarrantyApi.listMine as unknown as jest.Mock;

const claim = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, status, submittedAt: '2026-11-05T08:00:00.000Z', submittedAfterExpiry: false, customerResponse: null, description: 'Máy lại lỗi như cũ', visit: null,
  coverage: { id: 'c', itemDescription: 'Tụ khởi động', expiresAt: '2026-12-05T00:00:00.000Z' },
  order: { id: 'o', code: `FH-${id}`, serviceName: 'Sửa máy giặt', addressSummary: '12 Lê Lợi', customerName: 'Khách A', customerPhone: '0911222333' }, ...extra,
}) as any;
const page = (rows: unknown[]) => ({ data: rows, meta: { page: 1, pageSize: 20, total: rows.length } });
const mount = async (element: React.ReactElement) => { let r!: ReturnType<typeof create>; await act(async () => { r = create(element); }); return r; };
const texts = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map(t => String(Array.isArray(t.props.children) ? t.props.children.join('') : t.props.children));
const pressByTestId = async (r: ReturnType<typeof create>, id: string) => { const node = r.root.findAll(n => n.props.testID === id && typeof n.props.onPress === 'function')[0]; await act(async () => { await node.props.onPress(); }); };

beforeEach(() => { listMine.mockReset(); mockNavigate.mockReset(); mockFocusListeners = []; useBadgeStore.setState({ pendingWarranty: 0 }); });

describe('TechnicianWarrantyList', () => {
  it('lists the claims with what, who, where and what the customer said, and the next step', async () => {
    listMine.mockResolvedValue(page([claim('a', 'submitted'), claim('b', 'resolved')]));
    const r = await mount(<TechnicianWarrantyList />);
    const all = texts(r).join('|');
    expect(all).toContain('#FH-a');
    expect(all).toContain('Chờ bạn nhận');
    expect(all).toContain('Sửa máy giặt');
    expect(all).toContain('Hạng mục: Tụ khởi động');
    expect(all).not.toContain('Hạn BH');
    expect(all).toContain('Khách A');
    expect(all).toContain('Khách mô tả');
    expect(all).toContain('Nhận yêu cầu');
    expect(all).toContain('Xem chi tiết');
    expect(listMine).toHaveBeenCalledWith({ page: 1, pageSize: 20 });
    await act(async () => { r.unmount(); });
  });

  it('filters into distinct stage groups with consistent counts, and opens a claim on a tap', async () => {
    listMine.mockResolvedValue(page([claim('a', 'submitted'), claim('b', 'inspected'), claim('c', 'resolved'), claim('d', 'accepted')]));
    const r = await mount(<TechnicianWarrantyList />);
    const labels = r.root.findAll(n => n.type === TouchableOpacity && n.props.accessibilityRole === 'radio').map(n => n.props.accessibilityLabel);
    expect(labels).toEqual(['Tất cả, 4', 'Chờ nhận, 1', 'Cần kiểm tra, 1', 'Đang bảo hành, 0', 'Chờ duyệt · Khách, 1', 'Đã đóng, 1']);

    await pressByTestId(r, 'warranty-filter-closed');
    expect(texts(r).join('|')).toContain('#FH-c');
    expect(texts(r).join('|')).not.toContain('#FH-a');

    await pressByTestId(r, 'warranty-filter-submitted');
    await pressByTestId(r, 'warranty-claim-a');
    expect(mockNavigate).toHaveBeenCalledWith('TechnicianWarrantyTask', { claimId: 'a' });
    await act(async () => { r.unmount(); });
  });

  it('searches by order code and says so when nothing matches, and shows an empty and an error state', async () => {
    listMine.mockResolvedValue(page([claim('a', 'submitted')]));
    const found = await mount(<TechnicianWarrantyList search="zzz" />);
    expect(texts(found).join('|')).toContain('Không có yêu cầu bảo hành ở mục này');
    await act(async () => { found.unmount(); });

    listMine.mockResolvedValue(page([]));
    const empty = await mount(<TechnicianWarrantyList />);
    expect(texts(empty).join('|')).toContain('Chưa có yêu cầu bảo hành');
    await act(async () => { empty.unmount(); });

    listMine.mockRejectedValue(new Error('network'));
    const failed = await mount(<TechnicianWarrantyList />);
    expect(texts(failed).join('|')).toContain('Không thể tải danh sách bảo hành');
    await act(async () => { failed.unmount(); });
  });

  it('re-reads the list when the screen gains focus again', async () => {
    listMine
      .mockResolvedValueOnce(page([claim('a', 'submitted')]))
      .mockResolvedValueOnce(page([claim('a', 'accepted')]));
    const r = await mount(<TechnicianWarrantyList />);
    expect(texts(r).join('|')).toContain('Chờ bạn nhận');

    await emitFocus();
    const after = texts(r).join('|');
    expect(after).toContain('Bạn đã nhận');
    expect(after).not.toContain('Chờ bạn nhận');
    expect(listMine).toHaveBeenCalledTimes(2);
    await act(async () => { r.unmount(); });
  });
});

describe('WarrantyInvitations', () => {
  it('shows the claims waiting for the technician at the top of the invitations, opens them, and feeds the tab badge', async () => {
    listMine.mockResolvedValue(page([claim('a', 'submitted'), claim('b', 'submitted')]));
    const r = await mount(<WarrantyInvitations />);
    const all = texts(r).join('|');
    expect(all).toContain('Lời mời bảo hành (2)');
    expect(all).toContain('Nhận yêu cầu');
    expect(all).not.toContain('Không nhận được');
    expect(listMine).toHaveBeenCalledWith({ page: 1, pageSize: 20, status: 'submitted' });
    expect(useBadgeStore.getState().pendingWarranty).toBe(2);

    const accept = r.root.findAll(n => n.props.accessibilityLabel === 'Nhận yêu cầu bảo hành #FH-a' && typeof n.props.onPress === 'function')[0];
    act(() => accept.props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('TechnicianWarrantyTask', { claimId: 'a' });

    await pressByTestId(r, 'warranty-invitation-b');
    expect(mockNavigate).toHaveBeenCalledWith('TechnicianWarrantyTask', { claimId: 'b' });
    await act(async () => { r.unmount(); });
  });

  it('draws nothing when no claim waits', async () => {
    listMine.mockResolvedValue(page([]));
    const r = await mount(<WarrantyInvitations />);
    expect(r.toJSON()).toBeNull();
    expect(useBadgeStore.getState().pendingWarranty).toBe(0);
    await act(async () => { r.unmount(); });
  });

  it('shows an error banner with retry when loading warranty invitations fails', async () => {
    listMine.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(page([claim('a', 'submitted')]));
    const r = await mount(<WarrantyInvitations />);
    expect(texts(r).join('|')).toContain('Không thể tải lời mời bảo hành.');
    const retry = r.root.findAll(n => n.props.accessibilityLabel === 'Thử tải lại lời mời bảo hành' && typeof n.props.onPress === 'function')[0];
    await act(async () => { retry.props.onPress(); });
    expect(texts(r).join('|')).toContain('Lời mời bảo hành (1)');
    await act(async () => { r.unmount(); });
  });

  it('re-reads when focused again so accepted claims disappear and badge clears', async () => {
    listMine
      .mockResolvedValueOnce(page([claim('a', 'submitted')]))
      .mockResolvedValueOnce(page([]));
    const r = await mount(<WarrantyInvitations />);
    expect(texts(r).join('|')).toContain('Lời mời bảo hành (1)');
    expect(useBadgeStore.getState().pendingWarranty).toBe(1);

    await emitFocus();
    expect(r.toJSON()).toBeNull();
    expect(useBadgeStore.getState().pendingWarranty).toBe(0);
    expect(listMine).toHaveBeenCalledTimes(2);
    await act(async () => { r.unmount(); });
  });
});

describe('P1-03: customer number in the warranty list', () => {
  const withPhone = (phone: string) => { const row = claim('p', 'resolved'); return { ...row, order: { ...row.order, customerPhone: phone } }; };
  it('shows no number when the server sends an empty one, nor the one from an earlier read', async () => {
    listMine.mockResolvedValue(page([withPhone('0911222333')]));
    const first = await mount(<TechnicianWarrantyList />);
    expect(texts(first)).toContain('Khách A · 0911222333');
    await act(async () => { first.unmount(); });
    let answer!: (value: unknown) => void;
    listMine.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const again = await mount(<TechnicianWarrantyList />);
    expect(texts(again)).toContain('Khách A');
    expect(texts(again).join('|')).not.toContain('0911222333');
    await act(async () => { answer(page([withPhone('')])); });
    expect(texts(again)).toContain('Khách A');
    await act(async () => { again.unmount(); });
  });
});
