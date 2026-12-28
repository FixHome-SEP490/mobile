import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import QuoteDeclinedCard from './QuoteDeclinedCard';

const mockAck = jest.fn();
const mockReport = jest.fn();
const mockNavigate = jest.fn();
jest.mock('../../../api/orders.api', () => ({ ordersApi: { acknowledgeQuoteDecline: (...a: unknown[]) => mockAck(...a), reportQuotation: (...a: unknown[]) => mockReport(...a) } }));
jest.mock('../aftercare/WarrantyPhotos', () => ({ WarrantyPhotos: () => null }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const declined = { quotationId: 'q-1', declinedAt: '2026-12-24T01:00:00Z', reason: 'Giá cao', acknowledgedAt: null, canReport: true, supportCaseId: null };
const text = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(n => [n.props.children].flat().join('')).join('\n');
const at = (r: ReactTestRenderer, id: string) => r.root.findByProps({ testID: id }).props;
async function open(over: object = {}) {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<QuoteDeclinedCard orderCode="SO-1" declined={{ ...declined, ...over }} />); });
  return r;
}
beforeEach(() => jest.clearAllMocks());

it('shows the refusal; "Kết thúc đơn" is recorded once on a double tap and a failure can be retried', async () => {
  const r = await open();
  expect(text(r)).toContain('Khách đã từ chối báo giá');
  expect(text(r)).toContain('Đơn #SO-1');
  mockAck.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { at(r, 'quote-declined-finish').onPress(); });
  mockAck.mockResolvedValue(undefined);
  await act(async () => { const { onPress } = at(r, 'quote-declined-finish'); onPress(); onPress(); });
  expect(mockAck).toHaveBeenCalledTimes(2);
  expect(mockAck).toHaveBeenLastCalledWith('q-1');
  expect(text(r)).toContain('Bạn đã kết thúc đơn này');
});

it('"Gửi bộ phận hỗ trợ xem xét" needs a reason, keeps one request id on a retry and then opens the case', async () => {
  const r = await open();
  await act(async () => { at(r, 'quote-declined-report').onPress(); });
  await act(async () => { at(r, 'quote-report-send').onPress(); });
  expect(mockReport).not.toHaveBeenCalled();
  await act(async () => { at(r, 'quote-report-reason').onChangeText('Linh kiện chính hãng nên giá cao'); });
  mockReport.mockRejectedValueOnce(new Error('timeout'));
  await act(async () => { const { onPress } = at(r, 'quote-report-send'); onPress(); onPress(); });
  expect(mockReport).toHaveBeenCalledTimes(1);
  mockReport.mockResolvedValueOnce({ supportCaseId: 'case-1', caseCode: 'HS-1' });
  await act(async () => { at(r, 'quote-report-send').onPress(); });
  expect(mockReport.mock.calls[1][1].requestId).toBe(mockReport.mock.calls[0][1].requestId);
  expect(text(r)).toContain('Mã hồ sơ: HS-1');
  await act(async () => { at(r, 'quote-case-chat').onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('SupportCaseChat', { caseId: 'case-1' });
});

it('hides both actions once acknowledged and past the time to report', async () => {
  const r = await open({ acknowledgedAt: '2026-12-24T02:00:00Z', canReport: false });
  expect(r.root.findAllByProps({ testID: 'quote-declined-finish' })).toHaveLength(0);
  expect(r.root.findAllByProps({ testID: 'quote-declined-report' })).toHaveLength(0);
});
