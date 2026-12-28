import React, { useState } from 'react';
import { NOT_OPENABLE } from './notice-copy';
import { Pressable, Text, TextInput, View } from 'react-native';
import { WITHDRAW_OTHER, WITHDRAW_REASONS } from '../technician/withdraw-reasons';
import { useNavigation } from '@react-navigation/native';
import { useOrderException } from '../aftercare/useOrderException';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { vnDateTimeString } from '../../../utils/vn-time';
import { backFromFlow } from '../navigation/resume-order';
import { CANCEL_STALE_TEXT, cancelBlockedText, cancelPreviewLines } from './cancel-preview-text';
import { useCancelPreview } from './useCancelPreview';
import { validateDescriptionText } from '../../../utils/input-validation';

export default function OrderExceptionScreen() {
  const navigation = useNavigation<any>(); const { controller, state, view, role, orderId, version } = useOrderException(); const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  // Bug 380/379: a blank or emoji-only reason left the button silently disabled.
  const reasonError = !reason.trim() ? 'Nhập lý do hủy để kiểm tra điều kiện hủy.' : validateDescriptionText(reason.trim()).replace('Mô tả', 'Lý do hủy');
  // Once the server confirmed the cancellation the form is done: no refusal notice next to the success, no grey button.
  const cancelled = state.result === 'cancelled';
  // L02: what cancelling costs, read from the server before the person confirms. What is on screen is what is confirmed (its token).
  const cancel = useCancelPreview(cancelled || view.summary || view.access === 'revoked' ? null : orderId, version, state.stale);
  const blockedText = cancel.locked ? cancelBlockedText(cancel.preview) : '';
  const lines = cancelPreviewLines(cancel.preview, role === 'technician' ? 'technician' : 'customer');
  const busy = ['verifying', 'submitting'].includes(state.phase); const confirming = !!state.confirmation; const locked = busy || ['confirming', 'unknown'].includes(state.phase) || confirming;
  const primary = cancelled
    ? { label: 'Xem đơn đã hủy', onPress: () => backFromFlow(navigation) }
    : cancel.reloadFailed && !busy
    ? { label: 'Tải lại thông tin hủy', onPress: cancel.retry }
    : confirming
    ? { label: busy ? 'Đang hủy…' : cancel.loading ? 'Đang kiểm tra…' : 'Xác nhận hủy đơn', disabled: busy || cancel.loading || cancel.locked || state.phase !== 'confirming', accessibilityHint: 'Xác nhận hủy đơn theo lý do đã nhập', onPress: () => void controller.submitConfirmation(cancel.token) }
    : { label: busy || cancel.loading ? 'Đang kiểm tra…' : 'Kiểm tra điều kiện hủy', disabled: locked || cancel.loading || cancel.locked || state.phase !== 'idle' || !controller.canCancel() || !!reasonError, accessibilityHint: blockedText || (!controller.canCancel() ? 'Máy chủ chưa cho phép hủy ở trạng thái hiện tại' : 'Xác minh lại quyền và trạng thái đơn trước khi hiển thị xác nhận'), onPress: () => { if (!busy && !cancel.loading && !cancel.locked && state.phase === 'idle' && controller.canCancel() && !reasonError) void controller.prepareCancellation(reason.trim()); } };
  return <TaskScreenShell title="Hủy đơn sửa chữa" onBack={() => { controller.cancelConfirmation(); backFromFlow(navigation); }} primary={primary} secondary={cancelled ? undefined : { label: confirming ? 'Sửa nội dung' : 'Quay lại', disabled: busy, onPress: () => { if (confirming) { controller.cancelConfirmation(); return; } controller.cancelConfirmation(); backFromFlow(navigation); } }}>
    {view.summary ? <><ReadOnlyNotice>Đây là bản tóm tắt lịch sử được phép xem. Thông tin liên hệ, lịch hẹn và bằng chứng của đơn không khả dụng.</ReadOnlyNotice><DetailRow label="Mã đơn" value={view.summary.code} /><DetailRow label="Tình trạng cuối" value={view.summary.status === 'COMPLETED' ? 'Đã hoàn thành' : view.summary.status === 'CANCELLED' ? 'Đã hủy' : 'Chưa xác định'} /><DetailRow label="Ngày tạo" value={vnDateTimeString(view.summary.createdAt)} /><DetailRow label="Hoàn tất" value={view.summary.completedAt ? vnDateTimeString(view.summary.completedAt) : null} /><DetailRow label="Đã hủy" value={view.summary.cancelledAt ? vnDateTimeString(view.summary.cancelledAt) : null} /></> : cancelled ? <ReadOnlyNotice>Đã hủy đơn. Máy chủ đã xác nhận đơn được hủy.</ReadOnlyNotice> : <>
      {cancel.staleNotice ? <ReadOnlyNotice tone="warning">{CANCEL_STALE_TEXT[cancel.staleNotice]}</ReadOnlyNotice> : null}
      {blockedText ? <ReadOnlyNotice tone="error">{blockedText}</ReadOnlyNotice>
        : cancel.loading ? <ReadOnlyNotice>Đang kiểm tra hệ quả của việc hủy…</ReadOnlyNotice>
          : lines.length ? <View testID="cancel-preview" style={{ gap: 4 }}>{lines.map(line => <Text key={line} style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{line}</Text>)}</View>
            : <ReadOnlyNotice>Hủy đơn có thể bị trừ điểm uy tín của bạn.</ReadOnlyNotice>}
      {role === 'technician' && WITHDRAW_REASONS.map(r => <Pressable key={r} accessibilityRole="radio" accessibilityState={{ selected: reason === r }} disabled={locked} onPress={() => setReason(r)} style={{ borderWidth: 1, borderColor: reason === r ? colors.primary : colors.border, borderRadius: 12, padding: spacing.md, backgroundColor: reason === r ? colors.surface : undefined }}><Text style={{ color: colors.text }}>{r}</Text></Pressable>)}
      {role === 'technician' && <Pressable accessibilityRole="button" disabled={locked} onPress={() => setReason('')}><Text style={{ color: colors.primary }}>{WITHDRAW_OTHER}: tự nhập bên dưới</Text></Pressable>}
      <TextInput accessibilityLabel="Lý do hủy đơn" placeholder="Nhập lý do hủy" value={reason} editable={!locked} onChangeText={value => { setTouched(true); setReason(value); }} onBlur={() => setTouched(true)} multiline maxLength={2000} style={{ minHeight: 100, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' }} />
      {!confirming && !locked && controller.canCancel() && (touched || reason) && reasonError ? <Text accessibilityLiveRegion="polite" style={{ color: colors.error }}>{reasonError}</Text> : null}
      {view.access === 'revoked' ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : !controller.canCancel() && !blockedText ? <ReadOnlyNotice>Chỉ có thể hủy khi đơn đang ở trạng thái được phép và chưa bắt đầu sửa chữa. Nếu cần trợ giúp ở bước hiện tại, hãy gửi yêu cầu hỗ trợ.</ReadOnlyNotice> : null}
      {confirming ? <ReadOnlyNotice>{`Đơn sẽ bị hủy với lý do: ${state.confirmation?.reason}`}</ReadOnlyNotice> : null}
      {state.result === 'no-longer-assigned' ? <ReadOnlyNotice>Đơn không còn được phân công cho bạn. Bản tóm tắt lịch sử đã được cập nhật.</ReadOnlyNotice> : null}
    </>}
    {state.message ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
  </TaskScreenShell>;
}
