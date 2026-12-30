import apiClient from './client';
import { technicianEarningsApi } from './technician-earnings.api';

jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock };
beforeEach(() => jest.resetAllMocks());

const q = { from: '2026-12-21', to: '2026-12-27', page: 1, pageSize: 10 };
const payout = { orderId: 'o1', orderCode: 'C1', date: '21/12/2026', completedAt: '2026-12-21T03:00:00.000Z', customer: 'An', serviceName: 'Sửa máy giặt', gross: 2250000, platformFee: 212250, net: 2037750, orderValue: 2250000, paid: true, status: 'COMPLETED' };

describe('technicianEarningsApi.getMyEarnings (bug 429 fee split)', () => {
  it('reads the new revenue and fee split fields when the server sends them', async () => {
    api.get.mockResolvedValueOnce({ data: { data: {
      totalCompletedOrders: 1, totalGross: 2250000, totalCommission: 212250, totalNet: 2037750,
      totalLabor: 1500000, totalParts: 750000, totalServiceFee: 150000, totalPartsFee: 62250, totalShippingShare: 0,
      commissionRatePercent: 10, payouts: [{ ...payout, laborTotal: 1500000, partsTotal: 750000, serviceFee: 150000, partsFee: 62250 }],
      page: 1, pageSize: 10, total: 1,
    } } });
    const r = await technicianEarningsApi.getMyEarnings(q);
    expect(api.get).toHaveBeenCalledWith('/technicians/me/earnings', { params: q });
    expect(r).toMatchObject({ totalGross: 2250000, totalCommission: 212250, totalNet: 2037750, totalLabor: 1500000, totalParts: 750000, totalServiceFee: 150000, totalPartsFee: 62250, totalShippingShare: 0 });
    expect(r.payouts[0]).toMatchObject({ gross: 2250000, net: 2037750, laborTotal: 1500000, partsTotal: 750000, serviceFee: 150000, partsFee: 62250 });
  });

  it('keeps the new fields null when an older server does not send them, or sends junk', async () => {
    api.get.mockResolvedValueOnce({ data: { data: {
      totalCompletedOrders: 1, totalGross: 2250000, totalCommission: 212250, totalNet: 2037750,
      totalServiceFee: 'abc', totalPartsFee: null, commissionRatePercent: 10, payouts: [payout], total: 1,
    } } });
    const r = await technicianEarningsApi.getMyEarnings(q);
    expect(r.totalLabor).toBeNull();
    expect(r.totalParts).toBeNull();
    expect(r.totalServiceFee).toBeNull();
    expect(r.totalPartsFee).toBeNull();
    expect(r.totalShippingShare).toBeNull();
    expect(r.totalCommission).toBe(212250);
    expect(r.payouts[0]).toMatchObject({ net: 2037750, laborTotal: null, partsTotal: null, serviceFee: null, partsFee: null });
  });

  it('bug 469 (PO 30/12/2026): reads the inspection fees and kept-guarantee shares, zero on an older server', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { totalCompletedOrders: 0, payouts: [],
      inspectionFees: { count: 1, gross: 50000, serviceFee: '5000', net: 45000 }, guaranteeCompensation: { count: 2, amount: 90000 } } } });
    expect(await technicianEarningsApi.getMyEarnings(q)).toMatchObject({ inspectionFees: { count: 1, serviceFee: 5000, net: 45000 }, guaranteeCompensation: { count: 2, amount: 90000 } });
    api.get.mockResolvedValueOnce({ data: { data: { totalCompletedOrders: 0, payouts: [] } } });
    expect(await technicianEarningsApi.getMyEarnings(q)).toMatchObject({ inspectionFees: { count: 0, serviceFee: 0, net: 0 }, guaranteeCompensation: { count: 0, amount: 0 } });
  });

  it('allows an all-time read without a date range', async () => {
    api.get.mockResolvedValueOnce({ data: { totalNet: 500000, payouts: [] } });
    const r = await technicianEarningsApi.getMyEarnings({ page: 1, pageSize: 1 });
    expect(api.get).toHaveBeenCalledWith('/technicians/me/earnings', { params: { page: 1, pageSize: 1 } });
    expect(r.totalNet).toBe(500000);
  });
});
