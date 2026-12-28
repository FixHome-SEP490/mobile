import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import OrderProgressHistoryScreen from './OrderProgressHistoryScreen';

let mockSnapshot: OrderSessionSnapshot;
const mockLoadResource = jest.fn();
jest.mock('../runtime/OrderSessionProvider', () => ({ useOptionalOrderSession: () => null, useOrderSession: () => ({ key: mockSnapshot.key, snapshot: mockSnapshot, loadResource: mockLoadResource }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

it('keeps historical technician history at the seven-field summary and does not request history', async () => {
  const key = { userId: 'technician-1', role: 'technician' as const, sessionGeneration: 3, serviceOrderId: 'order-history' };
  mockSnapshot = createOrderSessionSnapshot(key);
  mockSnapshot.access = 'historical';
  mockSnapshot.order = readyResource({ id: key.serviceOrderId, code: 'SO-9', status: 'COMPLETED', historical: true,
    createdAt: '2026-10-13T00:00:00Z', completedAt: '2026-10-13T01:00:00Z', cancelledAt: null }, 1, 1);
  mockLoadResource.mockClear();
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<OrderProgressHistoryScreen />); });
  expect(mockLoadResource).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType(Text).some(node => String(node.props.children).includes('Đơn lịch sử chỉ có bản tóm tắt'))).toBe(true);
  await act(async () => renderer.unmount());
});

describe('bug 378: progress history never shows the raw English server reason', () => {
  const { historyEntryTitle, historyEntryNote } = jest.requireActual('./OrderProgressHistoryScreen');
  const { normalizeOrderResource } = jest.requireActual('../domain/order-view-models');

  it('uses the server Vietnamese title when present and keeps it through the normalizer', () => {
    const rows = normalizeOrderResource('history', [{ id: 'h1', serviceOrderId: 'o1', fromStatus: null, toStatus: 'accepted',
      actorRole: 'TECHNICIAN', reason: 'Technician accepted booking', title: ' Kỹ thuật viên Minh đã nhận đơn ', createdAt: '2026-12-01T00:00:00Z' }], 'o1', 'customer');
    expect(rows[0].title).toBe('Kỹ thuật viên Minh đã nhận đơn');
    expect(historyEntryTitle(rows[0])).toBe('Kỹ thuật viên Minh đã nhận đơn');
    expect(historyEntryNote(rows[0])).toBeNull();
  });

  it('falls back to a local Vietnamese label on older servers and hides an English reason or title', () => {
    expect(historyEntryTitle({ toStatus: 'EN_ROUTE', title: null })).toBe('Kỹ thuật viên đang đến');
    expect(historyEntryTitle({ toStatus: 'UNDER_REPAIR', title: 'Repair started' })).toBe('Đang sửa chữa');
    expect(historyEntryNote({ toStatus: 'CANCELLED', title: null, reason: 'Auto-cancelled after timeout' })).toBeNull();
    expect(historyEntryNote({ toStatus: 'CANCELLED', title: null, reason: '   ' })).toBeNull();
  });

  it('keeps a Vietnamese note that adds information', () => {
    expect(historyEntryNote({ toStatus: 'CANCELLED', title: 'Đơn đã hủy', reason: 'Khách đổi ý, không cần sửa nữa' })).toBe('Khách đổi ý, không cần sửa nữa');
  });

  it('renders the title and no "Ghi chú máy chủ" row on the ready list', async () => {
    const key = { userId: 'customer-1', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'o1' };
    mockSnapshot = createOrderSessionSnapshot(key);
    mockSnapshot.access = 'current';
    mockSnapshot.order = readyResource({ id: 'o1', code: 'SO-1', status: 'EN_ROUTE', createdAt: '2026-12-01T00:00:00Z' } as never, 1, 1);
    (mockSnapshot as unknown as { resources: Record<string, unknown> }).resources = { ...(mockSnapshot as unknown as { resources: Record<string, unknown> }).resources,
      history: readyResource([{ id: 'h1', serviceOrderId: 'o1', fromStatus: 'ACCEPTED', toStatus: 'EN_ROUTE', actorRole: 'TECHNICIAN',
        reason: 'Technician started moving', createdAt: '2026-12-01T00:05:00Z' }], 1, 1) };
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<OrderProgressHistoryScreen />); });
    const texts = renderer.root.findAllByType(Text).map(node => String(node.props.children));
    expect(texts.join('|')).not.toContain('Technician started moving');
    expect(texts.join('|')).not.toContain('Ghi chú máy chủ');
    expect(JSON.stringify(renderer.toJSON())).toContain('Kỹ thuật viên đang đến');
    await act(async () => renderer.unmount());
  });
});
