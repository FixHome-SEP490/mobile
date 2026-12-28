import type { EarningsPayout, EarningsSummary } from '../../api/technician-earnings.api';
import { feeSplit, fetchPayoutsInRange, netBuckets, netChartRange, payoutDayKey, serviceFeeLabel, NET_PAGE_SIZE } from './earnings-net';

const NOW = Date.parse('2026-12-26T05:00:00Z'); // Sat 26/12/2026 VN, week starts Mon 21/12

const payout = (over: Partial<EarningsPayout> = {}): EarningsPayout => ({
  orderId: 'o1', orderCode: 'C1', date: '21/12/2026', completedAt: '2026-12-21T03:00:00.000Z', customer: null, serviceName: null,
  gross: 2250000, platformFee: 212250, net: 2037750, orderValue: 2250000, paid: true, status: 'COMPLETED', ...over,
});

const summary = (over: Partial<EarningsSummary> = {}): EarningsSummary => ({
  totalCompletedOrders: 0, totalGross: 0, totalCommission: 0, totalNet: 0, paidOrders: 0, pendingDueCount: 0, pendingDueAmount: 0,
  commissionRatePercent: 10, payouts: [], page: 1, pageSize: NET_PAGE_SIZE, total: 0, ...over,
});

describe('net income chart (bug 435)', () => {
  it('plots net income per week, not the order value', () => {
    const { weeks } = netBuckets([payout()], NOW);
    expect(weeks).toHaveLength(8);
    const last = weeks[weeks.length - 1];
    expect(last).toMatchObject({ key: '2026-12-21', label: '21/12', amount: 2037750, gross: 2250000, count: 1 });
    expect(weeks.slice(0, -1).every((w) => w.amount === 0)).toBe(true);
  });

  it('sums several orders per week and per month, using Vietnam days', () => {
    const rows = [
      payout(),
      payout({ orderId: 'o2', net: 100000, gross: 120000, completedAt: '2026-12-20T18:30:00.000Z' }), // Mon 21/12 01:30 VN
      payout({ orderId: 'o3', net: 300000, gross: 330000, completedAt: '2026-12-20T15:00:00.000Z' }), // Sun 20/12 22:00 VN
      payout({ orderId: 'o4', net: 50000, gross: 60000, completedAt: '2026-11-03T03:00:00.000Z' }),
    ];
    const { weeks, months } = netBuckets(rows, NOW);
    expect(weeks[7].amount).toBe(2137750);
    expect(weeks[6]).toMatchObject({ key: '2026-12-14', amount: 300000, count: 1 });
    expect(months.map((m) => m.label)).toEqual(['T7', 'T8', 'T9', 'T10', 'T11', 'T12']);
    expect(months[5]).toMatchObject({ key: '2026-12', amount: 2437750, gross: 2700000, count: 3 });
    expect(months[4]).toMatchObject({ key: '2026-11', amount: 50000, count: 1 });
  });

  it('falls back to the dd/MM/yyyy date when the ISO time is missing', () => {
    expect(payoutDayKey({ completedAt: null, date: '21/12/2026' })).toBe('2026-12-21');
    expect(payoutDayKey({ completedAt: null, date: '' })).toBeNull();
  });

  it('asks for a range covering both 8 weeks and 6 months', () => {
    expect(netChartRange(NOW)).toEqual({ from: '2026-07-01', to: '2026-12-26' });
  });

  it('loads every page of the range and reports a cut-short list', async () => {
    const full = Array.from({ length: NET_PAGE_SIZE }, (_, i) => payout({ orderId: `a${i}` }));
    const getPage = jest.fn()
      .mockResolvedValueOnce(summary({ payouts: full, total: NET_PAGE_SIZE + 1 }))
      .mockResolvedValueOnce(summary({ payouts: [payout({ orderId: 'b' })], total: NET_PAGE_SIZE + 1 }));
    const r = await fetchPayoutsInRange(getPage, { from: '2026-07-01', to: '2026-12-26' });
    expect(getPage).toHaveBeenNthCalledWith(2, { from: '2026-07-01', to: '2026-12-26', page: 2, pageSize: NET_PAGE_SIZE });
    expect(r).toMatchObject({ complete: true });
    expect(r.payouts).toHaveLength(NET_PAGE_SIZE + 1);

    const capped = jest.fn().mockResolvedValue(summary({ payouts: full, total: 5000 }));
    expect((await fetchPayoutsInRange(capped, { from: 'a', to: 'b' }, 1)).complete).toBe(false);
  });
});

describe('fee split (bugs 426/429)', () => {
  it('splits the service fee and the parts fee from server numbers', () => {
    expect(feeSplit({ totalGross: 2250000, totalCommission: 212250, totalNet: 2037750, totalServiceFee: 150000, totalPartsFee: 62250, totalShippingShare: 0 }))
      .toEqual({ revenue: 2250000, serviceFee: 150000, partsFee: 62250, platformFee: 212250, shippingShare: 0, net: 2037750 });
  });

  it('falls back to one platform fee line when the split is absent', () => {
    const f = feeSplit({ totalGross: 1000, totalCommission: 100, totalNet: 900 });
    expect(f.serviceFee).toBeNull();
    expect(f.partsFee).toBeNull();
    expect(f.platformFee).toBe(100);
  });

  it('puts the commission rate on the service fee only', () => {
    expect(serviceFeeLabel(10)).toBe('Phí dịch vụ (10% tiền công)');
    expect(serviceFeeLabel(7.5)).toBe('Phí dịch vụ (7,5% tiền công)');
    expect(serviceFeeLabel(null)).toBe('Phí dịch vụ');
  });
});
