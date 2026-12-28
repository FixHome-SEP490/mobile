import apiClient from './client';
import { assistedBookingDraftsApi, normalizeAssistedDraft, quoteChangedDetails, quoteNeedsInspectionFee } from './assisted-booking-drafts.api';
import { assistedBlockText, assistedLineText, assistedScheduleText, changedQuoteLines } from '../features/support/assisted-draft-copy';

jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };

const quote = (price: number | null, fingerprint = 'fp-1') => ({
  lines: [{ serviceId: 's-1', serviceName: 'Vệ sinh điều hòa', pricingMode: 'fixed', unitPriceVnd: price, quantity: 2, variantCode: null, scope: null }],
  computedAt: '2026-12-24T03:00:00.000Z', fingerprint,
});
const row = (over: Record<string, unknown> = {}) => ({
  id: 'd-1', caseId: 'case-1', status: 'PENDING', version: 2, kind: 'booking', schedule: { mode: 'scheduled', date: '2026-12-26', slot: 'morning' },
  quote: quote(150000), capabilities: { canAccept: true, canDecline: true, canRevise: true, canWithdraw: true }, ...over,
});
const httpError = (status: number, data?: unknown) => Object.assign(new Error('http'), { response: { status, data } });

beforeEach(() => jest.clearAllMocks());

it('reads the newest draft of the case with ?caseId= and skips rows of another case', async () => {
  api.get.mockResolvedValueOnce({ data: { data: [row({ id: 'd-x', caseId: 'case-2' }), row()] } });
  const draft = await assistedBookingDraftsApi.latestForCase('case-1');
  expect(draft?.id).toBe('d-1');
  expect(api.get).toHaveBeenCalledWith('/assisted-booking-drafts/mine', { params: { caseId: 'case-1', page: 1, limit: 50 }, skipCache: true });
});

it('an older server refusing caseId (400) falls back to the newest 50 filtered here; other errors propagate', async () => {
  api.get.mockRejectedValueOnce(httpError(400)).mockResolvedValueOnce({ data: { data: [row({ caseId: 'case-9' })] } });
  await expect(assistedBookingDraftsApi.latestForCase('case-1')).resolves.toBeNull();
  expect(api.get).toHaveBeenLastCalledWith('/assisted-booking-drafts/mine', { params: { page: 1, limit: 50 }, skipCache: true });
  api.get.mockRejectedValueOnce(httpError(500));
  await expect(assistedBookingDraftsApi.latestForCase('case-1')).rejects.toThrow();
});

it('offers actions only on a waiting draft the server allows, whatever the flags say', () => {
  expect(normalizeAssistedDraft(row())?.canAccept).toBe(true);
  expect(normalizeAssistedDraft(row({ status: 'EXPIRED' }))?.canAccept).toBe(false);
  expect(normalizeAssistedDraft(row({ capabilities: { canAccept: false, canDecline: true } }))?.canAccept).toBe(false);
  expect(normalizeAssistedDraft({ ...row(), version: 0 })).toBeNull();
});

it('SM-01: "Tới ngay" has no date or session; a server that sends no mode means a schedule', () => {
  expect(normalizeAssistedDraft(row({ schedule: { mode: 'urgent', date: null, slot: null } }))?.schedule).toEqual({ mode: 'urgent', date: null, slot: null });
  expect(normalizeAssistedDraft(row({ schedule: { date: '2026-12-26', slot: 'morning' } }))?.schedule).toEqual({ mode: 'scheduled', date: '2026-12-26', slot: 'morning' });
  expect(assistedScheduleText({ mode: 'urgent', date: null, slot: null })).toBe('Tới ngay');
});

it('accept sends key, version and fingerprint and returns the created booking; decline trims and omits an empty note', async () => {
  api.post.mockResolvedValueOnce({ data: { data: { receipt: { bookingId: 'b-1', visitGroupId: null }, draft: row({ status: 'ACCEPTED' }) }, meta: { replayed: true } } });
  const decision = await assistedBookingDraftsApi.accept('d-1', { operationKey: 'k', expectedVersion: 2, quoteFingerprint: 'fp-1' });
  expect(decision).toMatchObject({ bookingId: 'b-1', replayed: true });
  expect(api.post).toHaveBeenCalledWith('/assisted-booking-drafts/mine/d-1/accept', { operationKey: 'k', expectedVersion: 2, quoteFingerprint: 'fp-1' });
  api.post.mockResolvedValue({ data: { data: { receipt: {}, draft: row({ status: 'DECLINED' }) } } });
  await assistedBookingDraftsApi.decline('d-1', { operationKey: 'k2', expectedVersion: 2, note: '   ' });
  expect(api.post).toHaveBeenLastCalledWith('/assisted-booking-drafts/mine/d-1/decline', { operationKey: 'k2', expectedVersion: 2 });
  await assistedBookingDraftsApi.decline('d-1', { operationKey: 'k3', expectedVersion: 2, note: ' Đổi sang buổi chiều ' });
  expect(api.post).toHaveBeenLastCalledWith('/assisted-booking-drafts/mine/d-1/decline', { operationKey: 'k3', expectedVersion: 2, note: 'Đổi sang buổi chiều' });
});

it('reads the new price from 409 ASSISTED_DRAFT_QUOTE_CHANGED only', () => {
  const changed = quoteChangedDetails(httpError(409, { success: false, error: { code: 'ASSISTED_DRAFT_QUOTE_CHANGED', details: { quote: quote(180000, 'fp-2'), version: 3 } } }));
  expect(changed?.version).toBe(3);
  expect(changed?.quote?.fingerprint).toBe('fp-2');
  expect(quoteChangedDetails(httpError(409, { error: { code: 'SUPPORT_ACTION_UNAVAILABLE' } }))).toBeNull();
});

it('copy: schedule, line price, changed lines and the first blocking reason', () => {
  expect(assistedScheduleText({ date: '2026-12-26', slot: 'morning' })).toContain('26/12/2026');
  const line = normalizeAssistedDraft(row())!.quote!.lines[0];
  expect(assistedLineText(line)).toMatch(/^2 × 150\.000/);
  expect(assistedLineText({ ...line, unitPriceVnd: null, quantity: 1 })).toContain('báo giá sau');
  const diff = changedQuoteLines(normalizeAssistedDraft(row())!.quote, normalizeAssistedDraft(row({ quote: quote(180000, 'fp-2') }))!.quote!);
  expect(diff).toHaveLength(1);
  expect(diff[0].name).toBe('Vệ sinh điều hòa');
  expect(assistedBlockText({ availability: { slotValid: false, areaPaused: true, pendingVisitQuotaOk: true, customerSuspended: false }, quoteChanged: false, currentQuote: null }))
    .toBeTruthy();
  expect(assistedBlockText({ availability: { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false }, quoteChanged: false, currentQuote: null }))
    .toBeNull();
});

it('preview posts the edited request and reads the price; accept carries `request` only when given', async () => {
  const request = { kind: 'booking' as const, data: { serviceId: 's-1', addressId: 'a-2', mode: 'scheduled', date: '2026-12-30', slot: 'evening' } };
  api.post.mockResolvedValueOnce({ data: { data: { quote: quote(300000, 'fp-9'), availability: { slotValid: true, areaPaused: true, pendingVisitQuotaOk: true, customerSuspended: false } } } });
  const preview = await assistedBookingDraftsApi.preview('d-1', request);
  expect(api.post).toHaveBeenCalledWith('/assisted-booking-drafts/mine/d-1/preview', { request });
  expect(preview.quote.fingerprint).toBe('fp-9');
  expect(preview.availability?.areaPaused).toBe(true);
  api.post.mockResolvedValueOnce({ data: { data: {} } });
  await expect(assistedBookingDraftsApi.preview('d-1', request)).rejects.toThrow();
});

it('keeps the stored request for editing, only when it matches the kind of the draft', () => {
  const data = { serviceId: 's-1', quantity: 2 };
  expect(normalizeAssistedDraft(row({ request: { kind: 'booking', data } }))?.request).toEqual({ kind: 'booking', data });
  expect(normalizeAssistedDraft(row({ request: { kind: 'visit_group', data } }))?.request).toBeNull();
  expect(normalizeAssistedDraft(row())?.request).toBeNull();
});

it('the inspection fee concerns a quote with a device priced after the inspection only; its consent is a field of accept', async () => {
  const lines = (...modes: (string | null)[]) => ({ computedAt: null, fingerprint: 'fp', lines: modes.map((pricingMode) => ({ serviceId: 's-1', serviceName: 'x', pricingMode, unitPriceVnd: null, quantity: 1, variantCode: null, scope: null })) });
  expect(quoteNeedsInspectionFee(lines('fixed_price', 'inspection_required'))).toBe(true);
  expect(quoteNeedsInspectionFee(lines('fixed_price', null))).toBe(false);
  expect(quoteNeedsInspectionFee(null)).toBe(false);
  api.post.mockResolvedValueOnce({ data: { data: { receipt: { bookingId: 'b-1' } } } });
  const body = { operationKey: 'k', expectedVersion: 2, quoteFingerprint: 'fp-1', inspectionFeeConsent: { policyVersion: 'IF1-50000' } };
  await assistedBookingDraftsApi.accept('d-1', body);
  expect(api.post).toHaveBeenLastCalledWith('/assisted-booking-drafts/mine/d-1/accept', body);
});
