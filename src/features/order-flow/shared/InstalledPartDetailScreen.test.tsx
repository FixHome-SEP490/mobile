import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import InstalledPartDetailScreen from './InstalledPartDetailScreen';

let mockSnapshot: OrderSessionSnapshot;
jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({ key: mockSnapshot.key, snapshot: mockSnapshot, refresh: jest.fn(async () => {}), loadResource: jest.fn(async () => {}) }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: { declarationId: 'decl-1' } }),
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

const photo = (id: string) => ({ id, type: 'part_new', mediaUrl: `https://x/${id}.jpg`, capturedAt: null, createdAt: '2026-12-11T00:00:00.000Z' });

it('shows the facts and every photo of one installed part', async () => {
  const key = { userId: 'user-1', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order-1' };
  mockSnapshot = createOrderSessionSnapshot(key);
  mockSnapshot.access = 'current';
  mockSnapshot.order = readyResource({ id: 'order-1', code: 'SO-1', status: 'COMPLETED' } as any, 1, 1);
  mockSnapshot.resources.parts = readyResource([{
    id: 'decl-1', serviceOrderId: 'order-1', name: 'Tụ đề 35uF', brandModel: 'Daikin', quantity: 2, source: 'technician_bought', referencePriceVnd: 250000,
    note: null, status: 'installed', serial: 'SN-77', noSerial: false, noOldPart: false, oldPartDisposition: 'customer_kept',
    photos: { partOld: [photo('a')], partNew: [photo('b'), photo('c')], partInstalled: [photo('d')], partReceipt: [] }, missing: [],
  }] as any, 1, 1);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<InstalledPartDetailScreen />); });
  const text = JSON.stringify(r.toJSON()).replace(/","/g, '');
  for (const s of ['Tụ đề 35uF', 'Daikin', 'SN-77', 'Khách giữ', 'Linh kiện cũ đã tháo', 'Linh kiện mới', 'Đã lắp vào thiết bị kèm tem']) expect(text).toContain(s);
  expect(text).not.toContain('Hóa đơn mua linh kiện');
  for (const kind of ['old', 'new', 'installed']) expect(r.root.findAllByProps({ testID: `installed-part-block-${kind}` })).not.toHaveLength(0);
  expect(r.root.findAllByProps({ testID: 'installed-part-block-receipt' })).toHaveLength(0);
  const preview = r.root.findAllByProps({ testID: 'installed-part-old-preview' })[0];
  expect(r.root.findAllByProps({ testID: 'evidence-photo-close' })).toHaveLength(0);
  const stage = r.root.findAll(n => n.props.accessibilityRole === 'imagebutton' && typeof n.props.onPress === 'function' && String(n.props.accessibilityLabel).includes('Chạm để xem toàn màn hình'))[0];
  expect(preview).toBeTruthy();
  await act(async () => { stage.props.onPress(); });
  expect(r.root.findAllByProps({ testID: 'evidence-photo-close' }).length).toBeGreaterThan(0);
  await act(async () => r.unmount());
});
