import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ExtraCostCase from './ExtraCostCase';
import { ordersApi } from '../../../api/orders.api';

const mockNavigate = jest.fn();
jest.mock('../../../api/orders.api', () => ({ ordersApi: { reportQuotation: jest.fn(), reportAdditionalCost: jest.fn() } }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('../../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));
jest.mock('../aftercare/WarrantyPhotos', () => ({ WarrantyPhotos: () => null }));
jest.mock('../../../components/InspectionFeeConsent', () => ({ InspectionFeeCheckbox: () => null }));
const api = ordersApi as unknown as { reportQuotation: jest.Mock; reportAdditionalCost: jest.Mock };

const refused = (over: object = {}) => ({ id: 'cost-1', status: 'rejected', decidedAt: new Date(Date.now() - 3_600_000).toISOString(), items: [], dispute: null, ...over }) as any;
const render = (cost: any, role: 'customer' | 'technician', onReported = jest.fn()) => {
  let r!: ReactTestRenderer;
  act(() => { r = create(<ExtraCostCase cost={cost} role={role} onReported={onReported} />); });
  return r;
};
const press = async (r: ReactTestRenderer, id: string) => { await act(async () => { r.root.findAll(n => n.props.testID === id && n.props.onPress)[0].props.onPress(); }); };
beforeEach(() => jest.clearAllMocks());

it('technician reports a refused cost to the additional-cost endpoint, and the case takes the place of the button', async () => {
  api.reportAdditionalCost.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ supportCaseId: 'case-1', caseCode: 'HS-1' });
  const onReported = jest.fn();
  const r = render(refused(), 'technician', onReported);
  await press(r, 'cost-report-cost-1');
  act(() => { r.root.findByProps({ testID: 'quote-report-reason' }).props.onChangeText('Khoản này cần thiết để máy chạy'); });
  await press(r, 'quote-report-send');
  await press(r, 'quote-report-send');
  // The lost answer is sent again with the same request id: the server never opens two cases.
  const [first, second] = api.reportAdditionalCost.mock.calls;
  expect(first[0]).toBe('cost-1');
  expect(second[1].requestId).toBe(first[1].requestId);
  expect(api.reportQuotation).not.toHaveBeenCalled();
  expect(onReported).toHaveBeenCalledTimes(1);
  expect(r.root.findAllByProps({ testID: 'cost-report-cost-1' })).toHaveLength(0);
  expect(JSON.stringify(r.toJSON())).toContain('Mã hồ sơ: HS-1');
  act(() => r.unmount());
});

it('the customer never sees the technician report button, and a late refusal has none', () => {
  expect(render(refused(), 'customer').toJSON()).toBeNull();
  expect(render(refused({ decidedAt: '2020-01-01T00:00:00Z' }), 'technician').toJSON()).toBeNull();
});

it('shows the conclusion of the case and opens its conversation', async () => {
  const r = render(refused({ status: 'cancelled', dispute: { supportCaseId: 'case-1', caseCode: 'HS-1', status: 'UNREASONABLE', conclusionText: 'Giá cao hơn bảng giá', decidedAt: null } }), 'customer');
  const out = JSON.stringify(r.toJSON());
  expect(out).toContain('FixHome đã kết luận: chi phí phát sinh không hợp lý');
  expect(out).toContain('Bạn không phải trả khoản này. Phần đã duyệt không thay đổi.');
  expect(out).toContain('Kết luận: Giá cao hơn bảng giá');
  await press(r, 'quote-case-chat');
  expect(mockNavigate).toHaveBeenCalledWith('SupportCaseChat', { caseId: 'case-1' });
});
