import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import type { InvitationItem } from '../../../api/bookings.api';
import { useAppTheme } from '../../../constants/theme';
import { visitServiceTitle } from '../../../utils/visit-label';

export interface InvitationDecisionViewProps {
  invitation: InvitationItem;
  /** Frozen inbox actionability (PENDING + live server deadline). */
  actionable: boolean;
  /** Closed-state label for expired/answered invitations. */
  closedLabel: string;
  countdownLabel: string | null;
  countdownUrgent: boolean;
  inFlight: 'ACCEPT' | 'DECLINE' | null;
  onAccept: () => void;
  /** Set only when the server lets the technician reach the customer before accepting. */
  onContact?: () => void;
  /** Called only after the separate explicit decline confirm below. */
  onDecline: () => void;
  /** GET-only inbox reload. */
}

/**
 * T01 — bounded presenter for one invitation decision. Props-driven only:
 * no inbox controller, provider, or POST lives here. The existing
 * TechnicianInvitationsScreen owns the single durable inbox and passes its
 * callbacks in; Back/refresh never write.
 */
export default function InvitationDecisionView({
  invitation,
  actionable,
  closedLabel,
  countdownLabel,
  countdownUrgent,
  inFlight,
  onAccept,
  onContact,
  onDecline,
}: InvitationDecisionViewProps) {
  const { colors } = useAppTheme();
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  const booking = invitation.booking;
  const disabled = !actionable || inFlight !== null;
  const busy = inFlight !== null;
  // #445(2): accepting a visit takes every device, so the button names them all.
  const devices = invitation.visitDevices;
  const jobName = devices && devices.length > 1
    ? visitServiceTitle(devices.map((d) => d.booking?.serviceName || d.deviceLabel))
    : booking?.serviceName ?? '';

  return (
    <View
      style={{
        gap: 12,
        padding: 16,
        borderRadius: 16,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.text }}>Trước khi nhận việc</Text>
      <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>
        {onContact ? 'Bạn có thể gọi hoặc nhắn khách để xác nhận lịch. Địa chỉ chi tiết chỉ mở sau khi bạn nhận việc.' : 'Địa chỉ chi tiết và thông tin liên hệ của khách chỉ mở sau khi bạn nhận việc.'}
      </Text>
      {actionable && onContact ? (
        <TouchableOpacity testID="invitation-contact" accessibilityRole="button" disabled={disabled} onPress={onContact}
          style={{ minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: colors.primarySoft, opacity: disabled ? 0.5 : 1 }}>
          <Text style={{ color: colors.primaryStrong, fontWeight: '700', fontSize: 14, lineHeight: 20 }}>Liên hệ khách trước khi nhận</Text>
        </TouchableOpacity>
      ) : null}
      {!actionable && (
        <Text testID="invitation-closed" style={{ fontSize: 12, lineHeight: 18, color: colors.textSecondary }}>
          {closedLabel}. Bạn không thể phản hồi lời mời này.
        </Text>
      )}
      {inFlight && (
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.textSecondary }}>
          Đã gửi phản hồi. Nếu chờ lâu, hãy làm mới để kiểm tra; lời mời tạm khóa để tránh gửi trùng.
        </Text>
      )}
      {actionable && (
        <View style={{ gap: 12 }}>
          <TouchableOpacity
            testID="invitation-accept"
            accessibilityRole="button"
            accessibilityLabel={`Nhận việc ${jobName}`.trim()}
            accessibilityState={{ disabled, busy: inFlight === 'ACCEPT' }}
            disabled={disabled}
            onPress={() => {
              if (!disabled) onAccept();
            }}
            style={{
              minHeight: 52,
              paddingHorizontal: 16,
              borderRadius: 12,
              backgroundColor: colors.primaryStrong,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: disabled ? 0.5 : 1,
            }}
          >
            <Text style={{ color: colors.surface, fontWeight: '700', fontSize: 16, lineHeight: 24 }}>
              {inFlight === 'ACCEPT' ? 'Đang xác minh…' : devices && devices.length > 1 ? `Nhận việc cả ${devices.length} thiết bị` : 'Nhận việc'}

            </Text>
          </TouchableOpacity>
          {confirmingDecline ? (
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, color: colors.text }}>Bạn chắc chắn muốn từ chối lời mời này?</Text>
              <TouchableOpacity
                testID="invitation-decline-confirm"
                accessibilityRole="button"
                accessibilityLabel="Xác nhận từ chối lời mời"
                disabled={busy}
                onPress={() => {
                  setConfirmingDecline(false);
                  onDecline();
                }}
                style={{
                  minHeight: 52,
                  paddingHorizontal: 16,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: colors.error,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: busy ? 0.5 : 1,
                }}
              >
                <Text style={{ color: colors.error, fontWeight: '700', fontSize: 14, lineHeight: 20 }}>
                  {inFlight === 'DECLINE' ? 'Đang xác minh…' : 'Xác nhận từ chối'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="invitation-decline-cancel"
                accessibilityRole="button"
                accessibilityLabel="Giữ lại lời mời"
                onPress={() => setConfirmingDecline(false)}
                style={{ minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ color: colors.primaryStrong, fontWeight: '600', fontSize: 14, lineHeight: 20 }}>Giữ lại lời mời</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              testID="invitation-decline"
              accessibilityRole="button"
              accessibilityLabel="Từ chối lời mời"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => {
                if (!disabled) setConfirmingDecline(true);
              }}
              style={{
                minHeight: 52,
                paddingHorizontal: 16,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: disabled ? 0.5 : 1,
              }}
            >
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14, lineHeight: 20 }}>
                {inFlight === 'DECLINE' ? 'Đang xác minh…' : 'Từ chối lời mời'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}
