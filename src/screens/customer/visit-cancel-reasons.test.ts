import { acceptedInvitationTechnician, resolveVisitCancelReason, VISIT_CANCEL_OTHER } from './visit-cancel-reasons';

describe('visit cancel reason (bug 450)', () => {
  it('a preset is sent as is; "Lý do khác" needs real words', () => {
    expect(resolveVisitCancelReason(null, '')).toEqual({ error: 'Chọn lý do hủy lượt sửa.' });
    expect(resolveVisitCancelReason('Tôi không còn nhu cầu sửa', '')).toEqual({ reason: 'Tôi không còn nhu cầu sửa' });
    expect(resolveVisitCancelReason(VISIT_CANCEL_OTHER, ' abc ')).toHaveProperty('error');
    expect(resolveVisitCancelReason(VISIT_CANCEL_OTHER, '🙂🙂🙂🙂🙂')).toHaveProperty('error');
    expect(resolveVisitCancelReason(VISIT_CANCEL_OTHER, 'x'.repeat(2001))).toHaveProperty('error');
    expect(resolveVisitCancelReason(VISIT_CANCEL_OTHER, '  Có việc đột xuất ')).toEqual({ reason: 'Có việc đột xuất' });
  });

  it('names only an accepted invitation with a name', () => {
    const base = { bookingId: 'b1', priorityOrder: 1, invitedAt: 'x', expiresAt: null };
    const tech = (fullName: string) => ({ id: 't', fullName, avatarUrl: null, ratingAverage: null, ratingCount: 0, trades: [] });
    expect(acceptedInvitationTechnician([{ ...base, id: '1', status: 'DECLINED', technician: tech('A') }])).toBeNull();
    expect(acceptedInvitationTechnician([{ ...base, id: '2', status: 'ACCEPTED', technician: tech('Bình') }])).toEqual({ fullName: 'Bình' });
    expect(acceptedInvitationTechnician(null)).toBeNull();
  });
});
