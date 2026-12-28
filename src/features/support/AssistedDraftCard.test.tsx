import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AssistedDraftCard from './AssistedDraftCard';
import { assistedBookingDraftsApi } from '../../api/assisted-booking-drafts.api';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
let mockLive: ((event: { name: string; payload: unknown }) => void) | null = null;
jest.mock('../../services/chat-socket.service', () => ({
  chatSocketService: { subscribe: (h: { onLiveUpdate: (e: { name: string; payload: unknown }) => void }) => { mockLive = h.onLiveUpdate; return () => { mockLive = null; }; } },
}));
jest.mock('../../utils/command-id', () => { let n = 0; return { newCommandId: () => `key-${++n}` }; });
jest.mock('../../api/assisted-booking-drafts.api', () => ({ assistedBookingDraftsApi: { latestForCase: jest.fn(), detail: jest.fn(), decline: jest.fn() } }));
const api = assistedBookingDraftsApi as unknown as { latestForCase: jest.Mock; detail: jest.Mock; decline: jest.Mock };

const draft = (over: Record<string, unknown> = {}) => ({
  id: 'd-1', caseId: 'case-1', status: 'PENDING', version: 2, kind: 'booking', schedule: { date: '2026-12-26', slot: 'morning' },
  quote: { lines: [{ serviceId: 's-1', serviceName: 'Vệ sinh điều hòa', pricingMode: 'fixed', unitPriceVnd: 150000, quantity: 1, variantCode: null, scope: null }], computedAt: null, fingerprint: 'fp' },
  contextNote: null, expiresAt: null, decidedAt: null, declineNote: null, invalidatedReason: null, bookingId: null, visitGroupId: null,
  canAccept: true, canDecline: true, itemCount: null, address: { label: 'Nhà', text: 'Quận 1', areaPaused: false }, currentQuote: null,
  availability: { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false }, quoteChanged: false, ...over,
});
const byId = (r: ReactTestRenderer, id: string) => r.root.findAll((n) => n.props.testID === id && typeof n.type !== 'string')[0];
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((t) => [].concat(t.props.children).join(''));

beforeEach(() => { jest.clearAllMocks(); mockLive = null; });

it('renders nothing when the case has no draft', async () => {
  api.latestForCase.mockResolvedValueOnce(null);
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedDraftCard caseId="case-1" refreshKey={1} />); });
  expect(r.toJSON()).toBeNull();
});

it('a waiting draft shows its content and opens the booking form on that draft; several devices keep their own review', async () => {
  api.latestForCase.mockResolvedValueOnce(draft());
  api.detail.mockResolvedValueOnce(draft());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedDraftCard caseId="case-1" refreshKey={1} />); });
  expect(texts(r)).toContain('Đơn nháp từ FixHome');
  expect(texts(r)).toContain('Vệ sinh điều hòa');
  await act(async () => { byId(r, 'assisted-draft-review').props.onPress(); });
  expect(mockNavigate).toHaveBeenLastCalledWith('CustomerBookingCreate', { assistedDraft: 'd-1' });
  api.latestForCase.mockResolvedValueOnce(draft({ kind: 'visit_group' }));
  api.detail.mockResolvedValueOnce(draft({ kind: 'visit_group', schedule: { mode: 'urgent', date: null, slot: null } }));
  await act(async () => { r = create(<AssistedDraftCard caseId="case-1" refreshKey={2} />); });
  expect(texts(r)).toContain('Lịch: Tới ngay');
  await act(async () => { byId(r, 'assisted-draft-review').props.onPress(); });
  expect(mockNavigate).toHaveBeenLastCalledWith('AssistedBookingConfirm', { draftId: 'd-1' });
});

it('declines with the trimmed note and the draft version, keeping the key after an unclear failure', async () => {
  api.latestForCase.mockResolvedValue(draft());
  api.detail.mockResolvedValue(draft());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedDraftCard caseId="case-1" refreshKey={1} />); });
  await act(async () => { byId(r, 'assisted-draft-decline').props.onPress(); });
  await act(async () => { byId(r, 'assisted-draft-decline-note').props.onChangeText(' Đổi buổi chiều '); });
  api.decline.mockRejectedValueOnce(Object.assign(new Error('net'), { response: undefined }));
  await act(async () => { byId(r, 'assisted-draft-decline-send').props.onPress(); });
  api.decline.mockResolvedValueOnce({ draft: draft({ status: 'DECLINED' }), bookingId: null, visitGroupId: null, replayed: false });
  await act(async () => { byId(r, 'assisted-draft-decline-send').props.onPress(); });
  expect(api.decline.mock.calls[0]).toEqual(['d-1', { operationKey: 'key-1', expectedVersion: 2, note: 'Đổi buổi chiều' }]);
  expect(api.decline.mock.calls[1][1].operationKey).toBe('key-1');
});

it('an accepted draft opens the created booking; a draft notice for this case reads again, another case does not', async () => {
  api.latestForCase.mockResolvedValue(draft({ status: 'ACCEPTED', bookingId: 'b-1', canAccept: false, canDecline: false }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedDraftCard caseId="case-1" refreshKey={1} />); });
  expect(byId(r, 'assisted-draft-review')).toBeUndefined();
  await act(async () => { byId(r, 'assisted-draft-open-booking').props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-1' });
  await act(async () => { mockLive?.({ name: 'notification:new', payload: { notification: { type: 'ASSISTED_BOOKING_DRAFT_REVISED', referenceId: 'case-2' } } }); });
  expect(api.latestForCase).toHaveBeenCalledTimes(1);
  await act(async () => { mockLive?.({ name: 'notification:new', payload: { type: 'ASSISTED_BOOKING_DRAFT_REVISED', referenceId: 'case-1' } }); });
  expect(api.latestForCase).toHaveBeenCalledTimes(2);
});
