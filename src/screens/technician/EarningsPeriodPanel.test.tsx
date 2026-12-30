import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import { technicianEarningsApi, type EarningsSummary } from '../../api/technician-earnings.api';
import { ordersApi } from '../../api/orders.api';
import EarningsPeriodPanel from './EarningsPeriodPanel';

jest.mock('lucide-react-native', () => ({ ChevronLeft: () => null, ChevronRight: () => null, Navigation: () => null }));
jest.mock('../../api/technician-earnings.api', () => ({ technicianEarningsApi: { getMyEarnings: jest.fn() } }));
jest.mock('../../api/orders.api', () => ({ ordersApi: { getTravelStats: jest.fn() } }));
const travelApi = ordersApi.getTravelStats as jest.Mock;
const api = technicianEarningsApi as jest.Mocked<typeof technicianEarningsApi>;
const NOW = Date.parse('2026-10-14T22:00:00Z'); // Thu 15/10/2026 VN

const payout = (n: number) => ({ orderId: `o${n}`, orderCode: `C${n}`, date: '15/10/2026', completedAt: null, customer: null, serviceName: 'Sửa điện', gross: 100, platformFee: 10, net: 90, orderValue: 100, paid: true, status: 'COMPLETED' });
const summary = (over: Partial<EarningsSummary> = {}): EarningsSummary => ({
  totalCompletedOrders: 12, totalGross: 1000, totalCommission: 100, totalNet: 900, paidOrders: 12, pendingDueCount: 0, pendingDueAmount: 0,
  commissionRatePercent: 10, payouts: [payout(1)], page: 1, pageSize: 10, total: 12, ...over,
});
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const byId = (r: ReturnType<typeof create>, id: string) => r.root.findAllByProps({ testID: id });

async function mount() {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<EarningsPeriodPanel nowMs={NOW} />); });
  await flush();
  return r;
}
beforeEach(() => { jest.clearAllMocks(); api.getMyEarnings.mockResolvedValue(summary()); travelApi.mockResolvedValue({ trips: 0, distanceMeters: 0, durationSeconds: 0 }); });

describe('EarningsPeriodPanel', () => {
  it('bug 469/471 (PO 30/12/2026): inspection fees and kept-guarantee shares on their own lines, and the whole fee still owed', async () => {
    api.getMyEarnings.mockResolvedValue(summary({
      inspectionFees: { count: 1, serviceFee: 5000, net: 45000 },
      guaranteeCompensation: { count: 2, amount: 90000 },
      pendingDueCount: 1, pendingDueAmount: 65000,
    }));
    const r = await mount();
    const flat = (id: string) => [].concat(byId(r, id)[0].props.children).join('').replace(/\s/g, ' ');
    expect(flat('earnings-inspection')).toBe('Phí kiểm tra đơn đã huỷ: 1 đơn · 45.000 ₫ (đã trừ phí dịch vụ 5.000 ₫)');
    expect(flat('earnings-guarantee')).toBe('Tiền đền từ khoản đảm bảo: 2 lần · 90.000 ₫');
    expect(flat('earnings-pending-due')).toBe('Phí còn phải nộp FixHome: 1 đơn · 65.000 ₫');
    act(() => r.unmount());
    api.getMyEarnings.mockResolvedValue(summary());
    const none = await mount();
    expect(byId(none, 'earnings-inspection')).toHaveLength(0);
    expect(byId(none, 'earnings-guarantee')).toHaveLength(0);
    expect(byId(none, 'earnings-pending-due')).toHaveLength(0);
    act(() => none.unmount());
  });

  it('shows the distance driven in the same period, and hides the line when there were no trips or it fails', async () => {
    travelApi.mockResolvedValue({ trips: 34, distanceMeters: 126400, durationSeconds: 90000 });
    const r = await mount();
    expect(travelApi).toHaveBeenLastCalledWith('2026-10-12', '2026-10-18');
    expect(byId(r, 'earnings-travel')[0].props.children.join('')).toBe('Đã di chuyển 126,4 km · 34 chuyến');
    act(() => r.unmount());
    travelApi.mockRejectedValue(new Error('500'));
    const failed = await mount();
    expect(byId(failed, 'earnings-travel')).toHaveLength(0);
    expect(byId(failed, 'earnings-net').length).toBeGreaterThan(0);
    act(() => failed.unmount());
  });

  it('asks the server for the current week, then the previous one', async () => {
    const r = await mount();
    expect(api.getMyEarnings).toHaveBeenLastCalledWith({ from: '2026-10-12', to: '2026-10-18', page: 1, pageSize: 10 });
    await act(async () => { byId(r, 'earnings-prev')[0].props.onPress(); });
    await flush();
    expect(api.getMyEarnings).toHaveBeenLastCalledWith({ from: '2026-10-05', to: '2026-10-11', page: 1, pageSize: 10 });
    act(() => r.unmount());
  });

  it('switches to a single day', async () => {
    const r = await mount();
    await act(async () => { byId(r, 'earnings-period-day')[0].props.onPress(); });
    await flush();
    expect(api.getMyEarnings).toHaveBeenLastCalledWith({ from: '2026-10-15', to: '2026-10-15', page: 1, pageSize: 10 });
    act(() => r.unmount());
  });

  it('loads the next page and appends it', async () => {
    const r = await mount();
    api.getMyEarnings.mockResolvedValueOnce(summary({ payouts: [payout(2)], page: 2 }));
    await act(async () => { byId(r, 'earnings-more')[0].props.onPress(); });
    await flush();
    expect(api.getMyEarnings).toHaveBeenLastCalledWith({ from: '2026-10-12', to: '2026-10-18', page: 2, pageSize: 10 });
    const out = JSON.stringify(r.toJSON());
    expect(out).toContain('C1');
    expect(out).toContain('C2');
    act(() => r.unmount());
  });
  const textOf = (r: ReturnType<typeof create>, id: string) => {
    const c = byId(r, id)[0].props.children;
    return (Array.isArray(c) ? c.join('') : String(c)).replace(/\u00a0/g, ' ');
  };

  it('labels revenue and net, and splits the service fee and the parts fee (bugs 426/429)', async () => {
    api.getMyEarnings.mockResolvedValue(summary({
      totalGross: 2250000, totalCommission: 212250, totalNet: 2037750, totalServiceFee: 150000, totalPartsFee: 62250, totalShippingShare: 0,
      payouts: [{ ...payout(1), gross: 2250000, platformFee: 212250, net: 2037750, serviceFee: 150000, partsFee: 62250 }],
    }));
    const r = await mount();
    expect(textOf(r, 'earnings-net')).toBe('2.037.750 ₫');
    expect(textOf(r, 'earnings-net-caption')).toBe('Thu nhập ròng (đã trừ phí) · 12 đơn hoàn thành');
    expect(textOf(r, 'earnings-revenue')).toBe('Doanh thu (công + linh kiện) 2.250.000 ₫');
    expect(textOf(r, 'earnings-service-fee')).toBe('Phí dịch vụ (10% tiền công) 150.000 ₫');
    expect(textOf(r, 'earnings-parts-fee')).toBe('Phí linh kiện 62.250 ₫');
    expect(byId(r, 'earnings-platform-fee')).toHaveLength(0);
    expect(byId(r, 'earnings-shipping-share')).toHaveLength(0);
    expect(textOf(r, 'earnings-row-fees-o1')).toBe('Doanh thu 2.250.000 ₫ · Phí dịch vụ 150.000 ₫ · Phí linh kiện 62.250 ₫');
    const out = JSON.stringify(r.toJSON());
    expect(out).not.toContain('Tổng đơn');
    expect(out).not.toContain('(phí 10%)');
    act(() => r.unmount());
  });

  it('falls back to one platform fee line when the server does not send the split', async () => {
    const r = await mount();
    expect(textOf(r, 'earnings-platform-fee')).toBe('Phí nền tảng 100 ₫');
    expect(byId(r, 'earnings-service-fee')).toHaveLength(0);
    expect(byId(r, 'earnings-parts-fee')).toHaveLength(0);
    expect(byId(r, 'earnings-row-fees-o1')).toHaveLength(0);
    expect(textOf(r, 'earnings-revenue')).toBe('Doanh thu (công + linh kiện) 1.000 ₫');
    act(() => r.unmount());
  });
});

describe('night 27/12: a failed period change never shows the previous period money', () => {
  const allText = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().join('')).join('\n');

  it('drops the old totals and offers "Thử lại", which then loads the new period', async () => {
    api.getMyEarnings.mockResolvedValueOnce(summary({ totalNet: 900 }));
    const r = await mount();
    expect(byId(r, 'earnings-net').length).toBeGreaterThan(0);
    api.getMyEarnings.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { byId(r, 'earnings-prev')[0].props.onPress(); });
    await flush();
    expect(byId(r, 'earnings-net')).toHaveLength(0);
    expect(allText(r)).toContain('Chưa tải được thu nhập.');
    api.getMyEarnings.mockResolvedValueOnce(summary({ totalNet: 450, payouts: [], total: 0 }));
    const retry = r.root.findAll((n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t) => t.props.children === 'Thử lại'))[0];
    await act(async () => { retry.props.onPress(); });
    await flush();
    expect(api.getMyEarnings).toHaveBeenLastCalledWith({ from: '2026-10-05', to: '2026-10-11', page: 1, pageSize: 10 });
    expect(byId(r, 'earnings-net').length).toBeGreaterThan(0);
    act(() => r.unmount());
  });

  it('a failed "Tải thêm" keeps the period totals and the rows already shown', async () => {
    const r = await mount();
    api.getMyEarnings.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { byId(r, 'earnings-more')[0].props.onPress(); });
    await flush();
    expect(byId(r, 'earnings-net').length).toBeGreaterThan(0);
    expect(allText(r)).toContain('Không tải thêm được.');
    act(() => r.unmount());
  });
});
