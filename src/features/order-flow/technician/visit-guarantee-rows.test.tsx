// The visit's bill with a guarantee: what the technician collects and what the customer still pays are the server's amount due.
import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { VisitCheckout } from '../../../api/visit-groups.api';
import { visitGroupsApi } from '../../../api/visit-groups.api';
import VisitDevicesSummary from '../shared/VisitDevicesSummary';
import VisitTechnicianPanel from './VisitTechnicianPanel';

let mockIntent: unknown = { cashFirstEnabled: false, intent: null };
let mockIntentFails = 0;
jest.mock('../../../api/cash-intents.api', () => ({ cashIntentsApi: { get: async () => { if (mockIntentFails > 0) { mockIntentFails -= 1; throw new Error('Network Error'); } return mockIntent; } } }));
jest.mock('../../../hooks/useLiveRefresh', () => ({ useLiveRefresh: jest.fn() }));
jest.mock('../runtime/OrderSessionProvider', () => {
  const session = {
    key: { userId: 'tech-1', role: 'technician', sessionGeneration: 1, serviceOrderId: 'order-1' },
    snapshot: { access: 'current', order: { status: 'ready', data: { id: 'order-1', bookingId: 'b-1', visitGroupId: 'v-1', status: 'UNDER_REPAIR', createdAt: '2026-10-13T00:00:00.000Z' } } },
    refresh: jest.fn(),
  };
  return { useOrderSession: () => session };
});
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn(), isFocused: () => true }), useFocusEffect: jest.fn() }));

const checkout = (over: Partial<VisitCheckout> = {}) => ({
  visitGroupId: 'v-1', total: 300000, waiting: 0, ready: true, paid: false, pendingCash: null, inspectionFee: null, guaranteeAppliedVnd: 50000, amountDueVnd: 250000,
  devices: [{ sequence: 1, bookingId: 'b-1', deviceLabel: 'Máy 1', serviceName: 'Sửa máy lạnh', serviceOrderId: 'order-1', orderCode: 'SO-1', state: 'succeeded', invoiceId: 'i-1', amount: 300000, paid: false }],
  ...over,
}) as unknown as VisitCheckout;
const views: [string, React.ReactElement, string, string][] = [
  ['technician cash panel', <VisitTechnicianPanel key="t" section="cash" />, 'visit-cash-guarantee', 'Còn phải thu'],
  ['devices summary', <VisitDevicesSummary key="s" groupId="v-1" stateLabel={() => 'Sửa xong'} />, 'visit-summary-guarantee', 'Còn phải trả'],
];
async function show(element: React.ReactElement, data: VisitCheckout) {
  jest.spyOn(visitGroupsApi, 'getCheckout').mockResolvedValue(data);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(element); });
  const texts = (id: string) => r.root.findAllByProps({ testID: id }).slice(0, 1).flatMap((n) => n.findAllByType(Text)).map((n) => String(n.props.children).replace(/\u00a0/g, ' ')).join('\n');
  return { r, texts };
}
afterEach(() => { mockIntent = { cashFirstEnabled: false, intent: null }; jest.restoreAllMocks(); });

describe.each(views)('%s', (_name, element, id, dueLabel) => {
  it('unpaid: says what was taken off and what is left', async () => {
    const { r, texts } = await show(element, checkout());
    expect(texts(id)).toMatch(new RegExp(`Đã trừ khoản đảm bảo: -50\\.000.*\\n${dueLabel}: 250\\.000`));
    await act(async () => r.unmount());
  });
  it('paid: nothing is left to say about what remains', async () => {
    const { r, texts } = await show(element, checkout({ paid: true }));
    expect(texts(id)).toMatch(/Đã trừ khoản đảm bảo: -50\.000/);
    expect(texts(id)).not.toContain(dueLabel);
    await act(async () => r.unmount());
  });
  it.each([['an older server', { guaranteeAppliedVnd: undefined, amountDueVnd: undefined }], ['no guarantee', { guaranteeAppliedVnd: 0, amountDueVnd: 300000 }], ['results still awaited', { waiting: 1, ready: false }]])(
    'shows nothing with %s', async (_case, over) => {
      const { r } = await show(element, checkout(over));
      expect(r.root.findAllByProps({ testID: id })).toHaveLength(0);
      await act(async () => r.unmount());
    });
});

it('a cash request with a voucher: the amount to collect is the one in the request', async () => {
  mockIntent = { cashFirstEnabled: true, intent: { id: 'x', scopeKind: 'VISIT_GROUP', scopeId: 'v-1', status: 'pending', grossVnd: 300000, customerDueVnd: 220000, technicianId: 'tech-1', createdAt: '2026-10-13T04:00:00.000Z', receivedAt: null, receiptId: null } };
  const { r, texts } = await show(views[0][1], checkout());
  expect(texts('visit-cash-guarantee')).toMatch(/Còn phải thu: 220\.000/);
  await act(async () => r.unmount());
});

describe('cash panel reads that fail (night 27/12)', () => {
  const label = (r: ReturnType<typeof create>, id: string) => r.root.findAllByProps({ testID: id }).slice(0, 1).flatMap((n) => n.findAllByType(Text)).map((n) => String(n.props.children)).join(' ');
  it('a failed cash request read says so and offers Kiểm tra lại, which recovers', async () => {
    mockIntentFails = 1;
    const { r } = await show(views[0][1], checkout());
    expect(label(r, 'visit-cash-status')).toContain('Chưa kiểm tra được trạng thái tiền mặt');
    expect(r.root.findAllByProps({ testID: 'visit-declare-cash' })).toHaveLength(0);
    await act(async () => { r.root.findAllByProps({ testID: 'visit-cash-recheck' })[0].props.onPress(); });
    expect(r.root.findAllByProps({ testID: 'visit-cash-recheck' })).toHaveLength(0);
    expect(r.root.findAllByProps({ testID: 'visit-declare-cash' }).length).toBeGreaterThan(0);
    await act(async () => r.unmount());
  });
  it('a failed visit read shows the reason with a retry row', async () => {
    const spy = jest.spyOn(visitGroupsApi, 'getCheckout').mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue(checkout());
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<VisitTechnicianPanel section="cash" />); });
    expect(label(r, 'visit-cash-status')).toContain('Chưa tải được các máy trong lượt');
    await act(async () => { r.root.findAllByProps({ testID: 'visit-cash-recheck' })[0].props.onPress(); });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(r.root.findAllByProps({ testID: 'visit-cash-total' }).length).toBeGreaterThan(0);
    await act(async () => r.unmount());
  });
});
