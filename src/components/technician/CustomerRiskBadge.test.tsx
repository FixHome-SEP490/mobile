import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import CustomerRiskBadge, { isCustomerHighRisk } from './CustomerRiskBadge';
import TechnicianCustomerRiskNotice from '../../features/order-flow/technician/TechnicianCustomerRiskNotice';
import apiClient from '../../api/client';
import { bookingsApi } from '../../api/bookings.api';

jest.mock('../../api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
let mockSession: unknown = null;
jest.mock('../../features/order-flow/runtime/OrderSessionProvider', () => ({ useOptionalOrderSession: () => mockSession }));

const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((t) => [].concat(t.props.children).join(''));
const session = (role: string, order: Record<string, unknown>) => ({
  snapshot: { key: { role, serviceOrderId: 'o-1', userId: 't-1' }, order: { status: 'ready', data: { id: 'o-1', status: 'IN_PROGRESS', ...order } } },
});

it('reads only an explicit true', () => {
  expect(isCustomerHighRisk({ customerHighRisk: true })).toBe(true);
  for (const v of [{ customerHighRisk: false }, { customerHighRisk: 'true' }, {}, null, undefined]) expect(isCustomerHighRisk(v)).toBe(false);
});

it('one label with the line for an invitation or for an accepted order, no count or reason', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<CustomerRiskBadge context="invitation" />); });
  expect(texts(r)).toEqual(['⚠ Khách có rủi ro cao', 'Bạn cân nhắc trước khi nhận việc.']);
  await act(async () => { r.update(<CustomerRiskBadge context="order" />); });
  expect(texts(r)).toEqual(['⚠ Khách có rủi ro cao', 'Lưu ý khi làm việc với khách này.']);
});

it('order screens: shown to the technician only when the order is flagged', async () => {
  let r!: ReactTestRenderer;
  mockSession = session('technician', { customerHighRisk: true });
  await act(async () => { r = create(<TechnicianCustomerRiskNotice />); });
  expect(texts(r)).toContain('Lưu ý khi làm việc với khách này.');
  mockSession = session('technician', {});
  await act(async () => { r.update(<TechnicianCustomerRiskNotice />); });
  expect(r.toJSON()).toBeNull();
  mockSession = session('customer', { customerHighRisk: true });
  await act(async () => { r.update(<TechnicianCustomerRiskNotice />); });
  expect(r.toJSON()).toBeNull();
  mockSession = null;
  await act(async () => { r.update(<TechnicianCustomerRiskNotice />); });
  expect(r.toJSON()).toBeNull();
});

it('invitations keep the flag from the invitation or its booking preview, only when true', async () => {
  const base = { bookingId: 'b', priorityOrder: 1, status: 'pending', invitedAt: '2026-12-24T00:00:00Z', expiresAt: null };
  (apiClient.get as jest.Mock).mockResolvedValueOnce({ data: { data: [
    { ...base, id: 'i-1', customerHighRisk: true },
    { ...base, id: 'i-2', booking: { id: 'b', customerHighRisk: true } },
    { ...base, id: 'i-3', customerHighRisk: false },
    { ...base, id: 'i-4' },
  ] } });
  const rows = await bookingsApi.getMyInvitations();
  expect(rows.map((row) => row.customerHighRisk ?? null)).toEqual([true, true, null, null]);
});
