import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { normalizeBooking, type CustomerBookingInvitation } from '../../api/bookings.api';
import InvitedTechnicians, { sortedInvitations } from './InvitedTechnicians';

const base = { bookingId: 'b', invitedAt: '2026-12-25T01:00:00.000Z', expiresAt: null, priorityOrder: 1 };
const lan = { id: 't1', fullName: 'Trần Lan', avatarUrl: null, ratingAverage: 4.5, ratingCount: 12, trades: ['Máy giặt', 'Tủ lạnh'], phoneNumber: '0900000000' };
const read = (invitations: unknown[]) => normalizeBooking({ id: 'b', status: 'matching', invitations } as never).invitations as CustomerBookingInvitation[];
const words = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().join('')).join('\n');
const show = (invitations: CustomerBookingInvitation[]) => {
  let r!: ReactTestRenderer;
  act(() => { r = create(<InvitedTechnicians invitations={invitations} />); });
  return r;
};

it('shows who is awaited from the booking alone, as a question and not an assignment', () => {
  const invitations = read([{ ...base, id: 'i1', status: 'pending', technician: lan }]);
  expect(invitations[0].technician).not.toHaveProperty('phoneNumber');
  const text = words(show(invitations));
  expect(text).toContain('Đang chờ Trần Lan xác nhận');
  expect(text).toContain('Máy giặt, Tủ lạnh');
  expect(text).toContain('4,5/5 · 12 lượt đánh giá');
  expect(text).not.toMatch(/phân công|Đã nhận/);
});

it('puts a new invitation by a manager before the ones that ended', () => {
  const invitations = read([
    { ...base, id: 'old', status: 'expired', technician: lan },
    { ...base, id: 'back', status: 'standby', priorityOrder: 2, technician: null },
    { ...base, id: 'new', status: 'pending', invitedAt: '2026-12-25T02:00:00.000Z', technician: { ...lan, id: 't2', fullName: 'Lê Minh' } },
  ]);
  expect(sortedInvitations(invitations).map((i) => i.id)).toEqual(['new', 'back', 'old']);
  expect(words(show(invitations))).toContain('Đang chờ Lê Minh xác nhận');
});

it('an older server without the technician still renders', () => {
  expect(words(show(read([{ ...base, id: 'i1', status: 'pending' }])))).toContain('Đang chờ kỹ thuật viên xác nhận');
});
