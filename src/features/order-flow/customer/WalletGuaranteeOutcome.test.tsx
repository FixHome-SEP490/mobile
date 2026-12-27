import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { normalizeCustomerWalletSummary } from '../../../api/customer-wallet.api';
import { readTechnicianOutcome } from '../../../api/booking-guarantee.api';
import { cancellationLines, readCancellation } from '../../../utils/order-cancellation';
import TechnicianGuaranteeCard from '../technician/TechnicianGuaranteeCard';
import WalletGuaranteeOutcome from './WalletGuaranteeOutcome';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }), useFocusEffect: jest.fn(), useIsFocused: () => true }));
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));

const REASON = 'Báo giá đúng với thiết bị';
const kept = { guaranteeId: 'g1', status: 'RETAINED', amountVnd: 50000, releasedVnd: 0, appliedVnd: 0, retainedVnd: 50000, orderId: 'o1', orderCode: 'FH-1', bookingId: 'b1', visitGroupId: null,
  supportCaseId: 's1', settledAt: '2026-12-26T10:00:00.000Z', reasonText: REASON };
const wallet = (guarantee: unknown) => normalizeCustomerWalletSummary({ balance: 30000, heldVnd: 0, meta: { page: 1, limit: 20, total: 1, totalPages: 1 }, transactions: [{ id: 't1', type: 'guarantee_hold', amount: 50000,
  balanceAfter: 30000, description: 'Giữ khoản đảm bảo đặt lịch', referenceType: 'BOOKING_GUARANTEE', referenceId: 'g1', createdAt: '2026-12-25T10:00:00.000Z', ...(guarantee === undefined ? {} : { guarantee }) }] }).transactions[0];
const text = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(n => [n.props.children].flat(3).join('')).join('\n').replace(/\u00a0/g, ' ');
async function render(node: React.ReactElement) {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(node); });
  return r;
}
const press = (r: ReactTestRenderer, testID: string) => act(async () => { r.root.findAllByProps({ testID }).find(n => n.props.onPress)!.props.onPress(); });
beforeEach(() => mockNavigate.mockClear());

it('the wallet entry says what became of the hold, why and when, and opens the order and the case', async () => {
  const r = await render(<WalletGuaranteeOutcome guarantee={wallet(kept).guarantee!} />);
  expect(text(r)).toContain('Đã giữ lại 50.000 ₫ theo kết luận của FixHome');
  expect(text(r)).toContain(`Lý do: ${REASON}`);
  expect(text(r)).toContain('Kết quả lúc');
  await press(r, 'wallet-guarantee-open');
  await press(r, 'wallet-guarantee-case');
  expect(mockNavigate.mock.calls).toEqual([['CustomerOrderDetail', { serviceOrderId: 'o1' }], ['SupportCaseStandalone', { caseId: 's1' }]]);
});

it('while held it opens the visit or the booking; an unknown state is not confirmed', async () => {
  const held = { ...kept, status: 'HELD', retainedVnd: 0, orderId: null, orderCode: null, supportCaseId: null, settledAt: null, reasonText: null };
  await press(await render(<WalletGuaranteeOutcome guarantee={wallet({ ...held, visitGroupId: 'v1', bookingId: null }).guarantee!} />), 'wallet-guarantee-open');
  await press(await render(<WalletGuaranteeOutcome guarantee={wallet(held).guarantee!} />), 'wallet-guarantee-open');
  expect(mockNavigate.mock.calls).toEqual([['CustomerVisit', { visitGroupId: 'v1' }], ['CustomerBookingDetail', { bookingId: 'b1' }]]);
  expect(text(await render(<WalletGuaranteeOutcome guarantee={wallet({ ...kept, status: 'LATER' }).guarantee!} />))).toContain('Chưa xác nhận khoản đảm bảo');
});

it('an older server or an entry without a guarantee leaves the wallet as it was', () => {
  expect(wallet(undefined)).not.toHaveProperty('guarantee');
  expect(wallet(null)).not.toHaveProperty('guarantee');
});

it('the technician reads the share they received, never the amount held or the part of FixHome', async () => {
  const outcome = readTechnicianOutcome({ status: 'RETAINED', creditedVnd: 45000, reasonText: REASON, supportCaseId: 's1', settledAt: '2026-12-26T10:00:00.000Z', amountVnd: 50000, platformShareVnd: 5000 });
  expect(Object.keys(outcome!).sort()).toEqual(['creditedVnd', 'reasonText', 'settledAt', 'status', 'supportCaseId']);
  const shown = text(await render(<TechnicianGuaranteeCard outcome={outcome} />));
  expect(shown).toContain('45.000 ₫');
  expect(shown).toContain(`Lý do: ${REASON}`);
  expect(shown).not.toMatch(/50\.000|\b5\.000/);
  expect(readTechnicianOutcome({ status: 'RETAINED' })).toBeNull();
});

it('a cancelled order carries the manager\'s words after the conclusion', () => {
  const c = readCancellation({ by: 'customer', quoteDispute: { decision: 'REASONABLE', decidedAt: null, caseId: null, conclusionText: REASON } });
  expect(cancellationLines(c, 'customer')).toEqual(['Bạn đã hủy đơn.', 'Quản lý dịch vụ kết luận báo giá hợp lý.', `Lý do kết luận: ${REASON}`]);
});
