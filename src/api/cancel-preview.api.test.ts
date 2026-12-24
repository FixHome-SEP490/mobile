import apiClient from './client';
import { cancelPreviewLocks, cancelPreviewToken, fetchCancelPreview, isCancelPreviewStale, readCancelPreview } from './cancel-preview.api';
import { cancelBlockedText, cancelPreviewLines } from '../features/order-flow/shared/cancel-preview-text';

jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock };
const TOKEN = 'a'.repeat(64);
const raw = (over: object = {}) => ({
  scope: 'order', allowed: true, technicianHolds: true, previewToken: TOKEN, waivers: [],
  penalty: { penaltyKnown: true, applies: true, subject: 'customer', rule: 'CUSTOMER_CANCEL_HELD_ORDER', configuredPoints: 10, pointsBefore: 90, delta: -10, pointsAfter: 80, consequence: { kind: 'none' } },
  ...over,
});

it('says the points, the consequence, the waiver and the fee', () => {
  const preview = readCancelPreview(raw({
    penalty: { ...raw().penalty, consequence: { kind: 'suspend', hours: 24, label: '24 giờ', target: 'booking' } },
    waivers: [{ code: 'DELAY_NOTICE_CANCEL', available: true }], inspectionFee: { agreedAmountVnd: 50000, appliesOnCancel: false },
  }));
  const lines = cancelPreviewLines(preview, 'customer');
  expect(lines).toContain('Trừ 10 điểm uy tín: 90 → 80.');
  expect(lines).toContain('Tài khoản sẽ tạm khóa đặt lịch 24 giờ.');
  expect(lines.some((l) => l.startsWith('Thợ đã báo trễ hẹn'))).toBe(true);
  expect(lines.some((l) => l.startsWith('Hủy lịch không mất phí kiểm tra'))).toBe(true);
  // The technician only reads what concerns them.
  expect(cancelPreviewLines(preview, 'technician')).toEqual(['Trừ 10 điểm uy tín: 90 → 80.', 'Tài khoản sẽ tạm khóa đặt lịch 24 giờ.']);
});

it('never shows unknown points as zero', () => {
  const lines = cancelPreviewLines(readCancelPreview(raw({ penalty: { ...raw().penalty, penaltyKnown: false, delta: null } })), 'technician');
  expect(lines).toEqual(['Chưa xác định được số điểm uy tín bị trừ.']);
});

it('locks a refusal it trusts, any refusal after a stale confirm, and never sends the token of a refused preview', () => {
  const arrived = readCancelPreview(raw({ allowed: false, blockedReason: 'TECHNICIAN_ARRIVED' }));
  const review = readCancelPreview(raw({ allowed: false, blockedReason: 'MANAGER_REVIEW_REQUIRED' }));
  expect(cancelPreviewLocks(arrived)).toBe(true);
  expect(cancelPreviewLocks(review)).toBe(false);
  expect(cancelPreviewLocks(review, true)).toBe(true);
  expect(cancelPreviewToken(review)).toBeUndefined();
  expect(cancelBlockedText(arrived)).toContain('đã đến nơi');
  expect(cancelBlockedText(readCancelPreview(raw({ allowed: false, blockedReason: 'NEW_REASON' })))).toBe('Hiện chưa hủy được đơn này.');
});

it('reads the order or visit route; an error, an unusable or a slow answer is null', async () => {
  api.get.mockResolvedValueOnce({ data: { data: raw() } });
  expect((await fetchCancelPreview('order', 'o-1'))?.previewToken).toBe(TOKEN);
  expect(api.get).toHaveBeenLastCalledWith('/service-orders/o-1/cancel-preview', { timeout: 3000 });
  api.get.mockResolvedValueOnce({ data: { data: raw({ previewToken: 'x' }) } });
  expect(await fetchCancelPreview('visit', 'v-1')).toBeNull();
  expect(api.get).toHaveBeenLastCalledWith('/visit-groups/v-1/cancel-preview', { timeout: 3000 });
  api.get.mockRejectedValueOnce(new Error('403'));
  expect(await fetchCancelPreview('order', 'o-1')).toBeNull();
  jest.useFakeTimers();
  api.get.mockReturnValueOnce(new Promise(() => undefined));
  const slow = fetchCancelPreview('order', 'o-1');
  jest.advanceTimersByTime(3000);
  await expect(slow).resolves.toBeNull();
  jest.useRealTimers();
});

it('recognises only 409 CANCEL_PREVIEW_STALE', () => {
  const error = (status: number, code: string) => ({ response: { status, data: { error: { code } } } });
  expect(isCancelPreviewStale(error(409, 'CANCEL_PREVIEW_STALE'))).toBe(true);
  expect(isCancelPreviewStale(error(409, 'CONFLICT'))).toBe(false);
  expect(isCancelPreviewStale(new Error('timeout'))).toBe(false);
});

it('tells the customer, and only the customer, what happens to the guarantee when cancelling', () => {
  const lines = (outcome: string) => cancelPreviewLines(readCancelPreview(raw({ guarantee: { amountVnd: 50000, outcome } })), 'customer').join('\n');
  expect(lines('RELEASE')).toMatch(/50\.000.*về ví/);
  expect(lines('REVIEW')).toMatch(/xem xét/);
  expect(cancelPreviewLines(readCancelPreview(raw({ guarantee: { amountVnd: 50000, outcome: 'REVIEW' } })), 'technician').join('\n')).not.toMatch(/50\.000/);
  expect(cancelPreviewLines(readCancelPreview(raw()), 'customer').join('\n')).not.toMatch(/đảm bảo/);
});
