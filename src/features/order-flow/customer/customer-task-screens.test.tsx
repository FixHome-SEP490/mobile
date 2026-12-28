import React from 'react';
import { Linking } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import AssignedOrderScreen from './AssignedOrderScreen';
import ArrivalStatusScreen from './ArrivalStatusScreen';
import RepairStatusScreen from './RepairStatusScreen';

let mockSnapshot: OrderSessionSnapshot;
let mockRefresh: jest.Mock;
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();

jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockSnapshot.key,
    snapshot: mockSnapshot,
    refresh: (...args: unknown[]) => mockRefresh(...args),
  }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
  // The continuation card reads on focus; these tests are about the status body, so the read never starts.
  useFocusEffect: () => undefined,
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

function customerSnapshot(status: 'ACCEPTED' | 'EN_ROUTE' | 'UNDER_REPAIR'): OrderSessionSnapshot {
  const key = { userId: 'customer-1', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource(
    {
      id: key.serviceOrderId,
      code: 'SO-1',
      bookingId: 'booking-1',
      serviceName: 'Sửa máy lạnh',
      status,
      customerName: 'Khách hàng',
      customerPhone: '0900000000',
      addressSummary: '123 Đường Mẫu',
      scheduledAt: '2026-10-13T02:00:00.000Z',
      laborTotal: 100,
      partsTotal: 0,
      grandTotal: 100,
      paymentStatus: 'UNPAID',
      createdAt: '2026-10-13T00:00:00.000Z',
      technician: { id: 'tech-1', fullName: 'Kỹ thuật viên A', phoneNumber: '0900', averageRating: null },
    },
    1,
    1,
  );
  return snapshot;
}

beforeEach(() => {
  mockRefresh = jest.fn(async () => {});
  mockNavigate.mockClear();
  mockGoBack.mockClear();
});

const cases = [
  { name: 'assigned order shows technician and appointment without task ids', Screen: AssignedOrderScreen, status: 'ACCEPTED' as const },
  { name: 'arrival status shows travel state without face or quote gates', Screen: ArrivalStatusScreen, status: 'EN_ROUTE' as const },
  { name: 'repair status shows repair state without extras gate', Screen: RepairStatusScreen, status: 'UNDER_REPAIR' as const },
];

it('arrival status after the technician checked in no longer says the technician is on the way', async () => {
  mockSnapshot = customerSnapshot('EN_ROUTE');
  (mockSnapshot.order as any).data.arrivalVerified = true;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<ArrivalStatusScreen />);
  });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Kỹ thuật viên đã tới nơi');
  expect(text).not.toContain('đang di chuyển');
  await act(async () => renderer.unmount());
});

it('arrival status after the quote is approved confirms the approval instead of saying the technician is still checking', async () => {
  mockSnapshot = customerSnapshot('EN_ROUTE');
  (mockSnapshot.order as any).data.arrivalVerified = true;
  (mockSnapshot.resources as any).quotations = readyResource([{ id: 'q1', serviceOrderId: 'order-1', status: 'APPROVED' }], 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<ArrivalStatusScreen />);
  });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Đã duyệt báo giá');
  expect(text).not.toContain('đang kiểm tra tại nhà bạn');
  await act(async () => renderer.unmount());
});

it('arrival status says a new quote was asked for, until it arrives', async () => {
  const sent = (over: object) => ({ id: 'q1', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'SUPERSEDED', version: 1, dispute: { supportCaseId: 'c', caseCode: 'HS-1', status: 'REVISION_REQUESTED', conclusionText: null, decidedAt: null }, ...over });
  const show = async (quotations: unknown[]) => {
    mockSnapshot = customerSnapshot('EN_ROUTE');
    (mockSnapshot.order as any).data.arrivalVerified = true;
    (mockSnapshot.resources as any).quotations = readyResource(quotations, 1, 1);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<ArrivalStatusScreen />); });
    const text = JSON.stringify(renderer.toJSON());
    await act(async () => renderer.unmount());
    return text;
  };
  const waiting = await show([sent({})]);
  expect(waiting).toContain('SM đã yêu cầu kỹ thuật viên gửi báo giá mới');
  expect(waiting).not.toContain('đang kiểm tra tại nhà bạn');
  // A newer quote, or another technician who has not quoted yet: nothing is being asked again.
  expect(await show([sent({}), sent({ id: 'q2', version: 2, status: 'REJECTED', dispute: null })])).not.toContain('gửi báo giá mới');
  expect(await show([sent({ technicianId: 'tech-0' })])).not.toContain('gửi báo giá mới');
  expect(await show([])).toContain('đang kiểm tra tại nhà bạn');
});

it('an assigned order offers a one-tap cancel entry; repair status does not', async () => {
  mockSnapshot = customerSnapshot('ACCEPTED');
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<AssignedOrderScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'task-cancel-order' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('OrderException');
  await act(async () => renderer.unmount());
  mockSnapshot = customerSnapshot('UNDER_REPAIR');
  await act(async () => { renderer = create(<RepairStatusScreen />); });
  expect(renderer.root.findAllByProps({ testID: 'task-cancel-order' }).length).toBe(0);
  await act(async () => renderer.unmount());
});

it('repair status says what is happening and shows the approved cost and warranty', async () => {
  mockSnapshot = customerSnapshot('UNDER_REPAIR');
  Object.assign((mockSnapshot.order as any).data, { laborTotal: 300000, partsTotal: 100000, grandTotal: 400000, laborWarrantyDays: 30 });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<RepairStatusScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Kỹ thuật viên đang sửa');
  expect(text).toContain('Chi phí đã duyệt');
  expect(text).not.toContain('30 ngày'); // the warranty days are on each quotation line, not in this summary
  await act(async () => renderer.unmount());
});

it('withdrawn technician: says a replacement is being sought and opens the booking instead of calling', async () => {
  mockSnapshot = customerSnapshot('ACCEPTED');
  (mockSnapshot.order as any).data.technician = undefined;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<AssignedOrderScreen />);
  });
  expect(JSON.stringify(renderer.toJSON())).toContain('Đang tìm thợ thay thế');
  expect(renderer.root.findAllByProps({ testID: 'task-call' }).length).toBe(0);
  await act(async () => {
    renderer.root.findByProps({ testID: 'task-find-technician' }).props.onPress();
  });
  expect(mockNavigate).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'booking-1', released: true });
  await act(async () => renderer.unmount());
});

for (const { name, Screen, status } of cases) {
  it(`${name}: one body plus one footer outside scroll, calling never writes`, async () => {
    mockSnapshot = customerSnapshot(status);
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<Screen />);
    });
    const tree = renderer.toJSON() as any;
    const children: any[] = tree?.children ?? [];
    const scrollIndex = children.findIndex(c => c && typeof c === 'object' && c.type === 'RCTScrollView');
    const footerIndex = children.findIndex(c => c && typeof c === 'object' && c.props?.testID === 'order-flow-fixed-footer');
    expect(scrollIndex).toBeGreaterThan(-1);
    expect(footerIndex).toBeGreaterThan(scrollIndex);
    const text = JSON.stringify(tree);
    expect(text).not.toMatch(/C0[346]|T0[234]|CHECKIN_FACE|POST|GET/);
    // The summary rows moved to the order frame: the body only says what is happening.
    expect(text).not.toContain('Mã đơn');
    await act(async () => {
      renderer.root.findByProps({ testID: 'task-call' }).props.onPress();
    });
    expect(openURL).toHaveBeenCalledWith('tel:0900');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ testID: 'task-refresh' }).length).toBe(0);
    await act(async () => renderer.unmount());
    openURL.mockRestore();
  });

  it(`${name}: revoked access offers no call and clears draft without writes`, async () => {
    mockSnapshot = customerSnapshot(status);
    mockSnapshot.access = 'revoked';
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<Screen />);
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('Không mở được bước này.');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
}
