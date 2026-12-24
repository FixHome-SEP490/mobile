import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import TechnicianHistoricalAppealScreen from './TechnicianHistoricalAppealScreen';
import { supportCasesApi } from '../../api/support-cases.api';

const mockReplace = jest.fn();
const mockNavigation = { goBack: jest.fn(), replace: mockReplace, addListener: () => () => undefined, dispatch: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: { serviceOrderId: 'order-1', orderCode: 'FH-1' } }),
}));
let mockPrimary: { onPress?: () => unknown; disabled?: boolean; label: string } | null = null;
jest.mock('../order-flow/shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  return {
    TaskScreenShell: ({ children, primary }: { children?: React.ReactNode; primary?: typeof mockPrimary }) => { mockPrimary = primary ?? null; return R.createElement(R.Fragment, null, children); },
    Section: Pass, DetailRow: () => null, ReadOnlyNotice: () => null,
  };
});
const mockPick = jest.fn();
jest.mock('../order-flow/aftercare/warranty-photos', () => ({ WARRANTY_PHOTO_MAX: 5, pickAndUploadWarrantyPhoto: (...a: unknown[]) => mockPick(...a) }));
jest.mock('../../api/support-cases.api', () => ({ supportCasesApi: { createHistoricalAppeal: jest.fn() } }));
const send = supportCasesApi.createHistoricalAppeal as unknown as jest.Mock;
const REASON = 'Tôi đã đến đúng giờ nhưng đơn bị hủy';
const render = () => { let r!: ReactTestRenderer; act(() => { r = create(<TechnicianHistoricalAppealScreen />); }); act(() => r.root.findByProps({ testID: 'historical-appeal-reason' }).props.onChangeText(REASON)); return r; };
const submit = async () => { await act(async () => { await mockPrimary?.onPress?.(); }); };

beforeEach(() => { jest.clearAllMocks(); });

it('sends no photo field without photos', async () => {
  render();
  send.mockResolvedValueOnce({ item: { id: 'case-1' }, reused: false, replayed: false });
  await submit();
  expect(send.mock.calls[0][0]).toEqual({ requestId: expect.any(String), serviceOrderId: 'order-1', reason: REASON });
  expect(mockReplace).toHaveBeenCalled();
});

it('holds the button while a photo uploads, then sends its link; other photos make another request', async () => {
  const r = render();
  let finish: (url: string) => void = () => undefined;
  mockPick.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const add = () => r.root.findByProps({ accessibilityLabel: 'Chọn ảnh từ thư viện' }).props.onPress();
  await act(async () => { add(); });
  expect(mockPrimary).toMatchObject({ disabled: true, label: 'Đang tải ảnh…' });
  await act(async () => { finish('https://cdn.test/a.jpg'); });
  expect(mockPrimary?.disabled).toBe(false);
  send.mockRejectedValue(new Error('Network Error'));
  await submit();
  await submit();
  expect(send.mock.calls[0][0]).toMatchObject({ evidenceRefs: ['https://cdn.test/a.jpg'] });
  expect(send.mock.calls[1][0].requestId).toBe(send.mock.calls[0][0].requestId);
  mockPick.mockResolvedValueOnce('https://cdn.test/b.jpg');
  await act(async () => { add(); });
  await submit();
  expect(send.mock.calls[2][0].evidenceRefs).toHaveLength(2);
  expect(send.mock.calls[2][0].requestId).not.toBe(send.mock.calls[0][0].requestId);
});
