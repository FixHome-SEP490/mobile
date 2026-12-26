import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import QuoteReportSheet from './QuoteReportSheet';
import { ordersApi } from '../../../api/orders.api';

jest.mock('../../../api/orders.api', () => ({ ordersApi: { reportQuotation: jest.fn() } }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('../../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));
jest.mock('../aftercare/WarrantyPhotos', () => ({ WarrantyPhotos: () => null }));
jest.mock('../../../components/InspectionFeeConsent', () => ({ InspectionFeeCheckbox: () => null }));
const api = ordersApi as unknown as { reportQuotation: jest.Mock };

const render = () => {
  let r!: ReactTestRenderer;
  act(() => { r = create(<QuoteReportSheet quotationId="q1" title="Báo giá không hợp lý" hint="h" visible onClose={jest.fn()} onReported={jest.fn()} />); });
  return r;
};
const type = (r: ReactTestRenderer, text: string) => act(() => { r.root.findByProps({ testID: 'quote-report-reason' }).props.onChangeText(text); });
const send = async (r: ReactTestRenderer) => { await act(async () => { r.root.findAll(n => n.props.testID === 'quote-report-send' && n.props.onPress)[0].props.onPress(); }); };
const reasonValue = (r: ReactTestRenderer) => r.root.findByProps({ testID: 'quote-report-reason' }).props.value;

beforeEach(() => jest.clearAllMocks());

it('K10/C20: the sheet starts empty again after a report is sent', async () => {
  api.reportQuotation.mockResolvedValueOnce({ supportCaseId: 'c1', caseCode: 'HS-1' });
  const r = render();
  type(r, 'Giá linh kiện cao hơn nơi khác');
  await send(r);
  expect(api.reportQuotation).toHaveBeenCalledTimes(1);
  expect(reasonValue(r)).toBe('');
  act(() => r.unmount());
});

it('K10: a refused report keeps the text and shows the reason; emoji-only text is not sent', async () => {
  api.reportQuotation.mockRejectedValueOnce({ response: { status: 409, data: { error: { message: 'Báo giá này đã được gửi xem xét.' } } } });
  const r = render();
  type(r, 'Giá linh kiện cao hơn nơi khác');
  await send(r);
  expect(reasonValue(r)).toBe('Giá linh kiện cao hơn nơi khác');
  expect(r.root.findByProps({ testID: 'quote-report-error' }).props.children).toBe('Báo giá này đã được gửi xem xét.');
  type(r, '😡😡😡😡😡😡😡😡😡😡');
  await send(r);
  expect(api.reportQuotation).toHaveBeenCalledTimes(1);
  act(() => r.unmount());
});
