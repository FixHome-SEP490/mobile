import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CustomerBookingInvitation } from '../../api/bookings.api';
import { useAppTheme } from '../../constants/theme';
import { ratingSummary } from '../../utils/rating';
import { vnDateTimeString } from '../../utils/vn-time';
import { TechnicianAvatar } from './MatchingTechnicianPresentation';

const ORDER: Record<string, number> = { ACCEPTED: 0, PENDING: 1, STANDBY: 2 };
const invitedAt = (invitation: CustomerBookingInvitation) => Date.parse(invitation.invitedAt) || 0;

/** The invitations still in play first (by priority), then the ended ones, newest first. */
export function sortedInvitations(invitations: readonly CustomerBookingInvitation[]): CustomerBookingInvitation[] {
  return [...invitations].sort((a, b) => {
    const rank = (ORDER[a.status] ?? 3) - (ORDER[b.status] ?? 3);
    if (rank) return rank;
    return (a.status in ORDER ? 0 : invitedAt(b) - invitedAt(a)) || a.priorityOrder - b.priorityOrder;
  });
}

/** `known` holds names this screen already saw, for a server that does not send the technician yet. */
export function invitedName(invitation: CustomerBookingInvitation, known: Record<string, string> = {}): string | null {
  return invitation.technician?.fullName || (invitation.technicianId && known[invitation.technicianId]) || null;
}

/** An invitation is a question, not an assignment: only ACCEPTED says the technician took the job. */
export function invitationStatusText(invitation: CustomerBookingInvitation, name: string | null): string {
  switch (invitation.status) {
    case 'PENDING': return `Đang chờ ${name ?? 'kỹ thuật viên'} xác nhận`;
    case 'STANDBY': return 'Dự phòng · chưa được mời';
    case 'ACCEPTED': return 'Đã nhận';
    case 'DECLINED': return 'Đã từ chối';
    case 'EXPIRED': return 'Đã hết hạn';
    default: return 'Đã kết thúc';
  }
}

/** Customer: who was invited, read from the booking itself so it survives a restart and an invitation sent by a manager. */
export default function InvitedTechnicians({ invitations, knownNames }: { invitations: CustomerBookingInvitation[] | null | undefined; knownNames?: Record<string, string> }) {
  const { colors } = useAppTheme();
  if (!Array.isArray(invitations) || !invitations.length) return null;
  return (
    <View testID="invited-technicians" style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Kỹ thuật viên được mời</Text>
      {sortedInvitations(invitations).map((invitation) => {
        const technician = invitation.technician;
        const name = invitedName(invitation, knownNames);
        const pending = invitation.status === 'PENDING';
        const expiresAt = pending && invitation.expiresAt ? Date.parse(invitation.expiresAt) : Number.NaN;
        return (
          <View key={invitation.id} testID={`invited-technician-${invitation.id}`} style={[styles.row, { borderColor: colors.border }]}>
            <TechnicianAvatar candidate={{ fullName: name ?? '', avatarUrl: technician?.avatarUrl }} size={44} />
            <View style={styles.copy}>
              <Text style={[styles.name, { color: colors.text }]}>{name ?? `Thợ ưu tiên ${invitation.priorityOrder}`}</Text>
              {technician?.trades.length ? <Text style={[styles.note, { color: colors.textSecondary }]}>{technician.trades.join(', ')}</Text> : null}
              {technician ? <Text style={[styles.note, { color: colors.textSecondary }]}>{ratingSummary(technician.ratingAverage, technician.ratingCount)}</Text> : null}
              <Text style={[styles.status, { color: pending ? colors.primaryStrong : colors.textSecondary }]}>
                {`Ưu tiên ${invitation.priorityOrder}: ${invitationStatusText(invitation, name)}`}
              </Text>
              {Number.isFinite(expiresAt) ? <Text style={[styles.note, { color: colors.textSecondary }]}>{`Hết hạn dự kiến: ${vnDateTimeString(expiresAt)}`}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, borderWidth: 1, borderRadius: 16, gap: 12 },
  heading: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 12, borderTopWidth: 1 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 20 },
  status: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
});
