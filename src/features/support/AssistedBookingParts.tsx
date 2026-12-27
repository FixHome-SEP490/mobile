import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { AssistedDraft } from '../../api/assisted-booking-drafts.api';
import { lightTheme as colors, spacing } from '../../constants/theme';
import {
  ASSISTED_DRAFT_NOT_BOOKED, ASSISTED_DRAFT_TITLE, assistedBlockText, assistedDraftOpen, assistedExpiryText, assistedStatusText, changedQuoteLines,
} from './assisted-draft-copy';
import type { AssistedDraftBookingState } from './useAssistedDraftBooking';

const QUANTITY_MAX = 1000;

function PriceMoved({ title, lines, testID }: { title: string; lines: { name: string; from: string; to: string }[]; testID: string }) {
  return <View testID={testID} accessibilityLiveRegion="polite" style={styles.warnBox}>
    <Text style={styles.warnText}>{title}</Text>
    {lines.map((line) => <Text key={line.name} style={styles.warnText}>{`${line.name}: ${line.from} → ${line.to}`}</Text>)}
  </View>;
}

/** Top of the booking form opened on a draft FixHome prepared. */
export function AssistedBookingIntro({ state }: { state: AssistedDraftBookingState }) {
  const { draft, notice } = state;
  if (!draft) return null;
  const expiry = assistedExpiryText(draft);
  const moved = draft.quoteChanged && draft.currentQuote ? changedQuoteLines(draft.quote, draft.currentQuote) : [];
  return <View testID="assisted-booking-intro" style={styles.card}>
    <Text accessibilityRole="header" style={styles.strong}>FixHome đã điền sẵn đơn này</Text>
    <Text style={styles.body}>{`Kiểm tra và sửa nếu cần. ${ASSISTED_DRAFT_NOT_BOOKED}${expiry ? ` ${expiry}.` : ''}`}</Text>
    {draft.contextNote ? <Text style={styles.body}>{`Lời nhắn: ${draft.contextNote}`}</Text> : null}
    {notice ? <Text testID="assisted-booking-notice" accessibilityRole="alert" style={styles.warnText}>{notice}</Text> : null}
    {moved.length ? <PriceMoved testID="assisted-booking-price-moved" title="Giá đã thay đổi so với lúc FixHome gửi:" lines={moved} /> : null}
  </View>;
}

const closedText = (view: AssistedDraftBookingState['view'], draft: AssistedDraft | null): string => {
  if (view === 'missing') return 'Không tìm thấy đơn nháp này, hoặc đơn không thuộc tài khoản của bạn.';
  if (view === 'error') return 'Chưa tải được đơn nháp từ FixHome.';
  if (view === 'several') return draft?.kind === 'visit_group' ? 'Đơn nháp này có nhiều thiết bị. Mở để xem và xác nhận cả lượt.' : 'Mở đơn nháp để xem và xác nhận.';
  if (!draft) return '';
  if (draft.status === 'PENDING') return assistedDraftOpen(draft) ? 'Hiện chưa xác nhận được đơn nháp này. Bạn nhắn FixHome để được hỗ trợ.' : assistedStatusText.EXPIRED;
  return assistedStatusText[draft.status];
};

/** In place of the form when the draft cannot be booked in it: what became of it, never a way to book it again. */
export function AssistedBookingClosed({ state, onOpenBooking, onOpenSeveral, onBack }: {
  state: AssistedDraftBookingState;
  onOpenBooking: (ids: { bookingId: string | null; visitGroupId: string | null }) => void;
  onOpenSeveral: () => void;
  onBack: () => void;
}) {
  const { view, draft, booked } = state;
  if (view === 'loading' || booked) {
    return <View testID="assisted-booking-loading" accessibilityRole="progressbar" accessibilityLabel={booked ? 'Đang mở yêu cầu đặt lịch' : 'Đang tải đơn nháp'} style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
    </View>;
  }
  const result = draft?.status === 'ACCEPTED' && (draft.bookingId || draft.visitGroupId) ? draft : null;
  const main = result ? { label: 'Xem yêu cầu đặt lịch', testID: 'assisted-booking-open', onPress: () => onOpenBooking(result) }
    : view === 'several' ? { label: 'Xem và xác nhận', testID: 'assisted-booking-several', onPress: onOpenSeveral }
      : view === 'error' ? { label: 'Thử lại', testID: 'assisted-booking-retry', onPress: state.load } : null;
  return <View testID="assisted-booking-closed" style={styles.closed}>
    <Text accessibilityRole="header" style={styles.title}>{ASSISTED_DRAFT_TITLE}</Text>
    <Text accessibilityRole={view === 'error' ? 'alert' : undefined} style={styles.bodyDark}>{closedText(view, draft)}</Text>
    {main ? <Pressable testID={main.testID} accessibilityRole="button" onPress={main.onPress} style={styles.primary}><Text style={styles.primaryText}>{main.label}</Text></Pressable> : null}
    <Pressable testID="assisted-booking-back" accessibilityRole="button" onPress={onBack} style={styles.secondary}><Text style={styles.secondaryText}>Quay lại</Text></Pressable>
  </View>;
}

export function AssistedQuantity({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (next: number) => void }) {
  const step = (label: string, sign: string, next: number, off: boolean, testID: string) => (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} disabled={off} onPress={() => onChange(next)} style={[styles.step, off && styles.dim]}>
      <Text style={styles.stepText}>{sign}</Text>
    </Pressable>
  );
  return <View style={styles.quantityRow}>
    <Text style={[styles.strong, styles.grow]}>Số lượng</Text>
    {step('Giảm số lượng', '−', value - 1, disabled || value <= 1, 'assisted-quantity-minus')}
    <Text testID="assisted-quantity" accessibilityLiveRegion="polite" style={styles.quantity}>{value}</Text>
    {step('Tăng số lượng', '+', value + 1, disabled || value >= QUANTITY_MAX, 'assisted-quantity-plus')}
  </View>;
}

/** Why the content on the last step cannot be confirmed yet; null when it can. */
export const assistedReviewBlock = (state: AssistedDraftBookingState): string | null =>
  (state.availability ? assistedBlockText({ availability: state.availability, quoteChanged: false, currentQuote: null }) : null);

/** Last step: a price that moved, a check that fails, or what the last confirmation answered. */
export function AssistedReviewStatus({ state, onRetryPrice }: { state: AssistedDraftBookingState; onRetryPrice: () => void }) {
  const block = assistedReviewBlock(state);
  return <>
    <Text style={styles.body}>{ASSISTED_DRAFT_NOT_BOOKED}</Text>
    {state.changed ? <PriceMoved testID="assisted-booking-changed" title="Giá đã thay đổi. Chưa đặt lịch; hãy xem giá mới và xác nhận lại." lines={state.changed} /> : null}
    {state.priceError ? <View style={styles.errorBox}>
      <Text testID="assisted-booking-price-error" accessibilityRole="alert" style={styles.errorText}>{state.priceError}</Text>
      <Pressable testID="assisted-booking-price-retry" accessibilityRole="button" onPress={onRetryPrice} style={styles.link}><Text style={styles.linkText}>Tính lại giá</Text></Pressable>
    </View> : null}
    {block ? <View style={styles.warnBox}><Text testID="assisted-booking-block" accessibilityRole="alert" style={styles.warnText}>{block}</Text></View> : null}
    {state.failure ? <View style={styles.errorBox}><Text testID="assisted-booking-failure" accessibilityRole="alert" style={styles.errorText}>{state.failure}</Text></View> : null}
  </>;
}

const styles = StyleSheet.create({
  card: { gap: 6, padding: spacing.md, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryTint, backgroundColor: colors.primarySoft },
  closed: { gap: spacing.md, padding: spacing.lg },
  loading: { padding: 32, alignItems: 'center' },
  title: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  strong: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  body: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  bodyDark: { color: colors.text, fontSize: 15, lineHeight: 22 },
  warnBox: { gap: 2, padding: 12, borderRadius: 12, backgroundColor: colors.tone.warning.bg },
  warnText: { color: colors.tone.warning.text, fontSize: 14, lineHeight: 20 },
  errorBox: { padding: 12, borderRadius: 12, backgroundColor: colors.tone.danger.bg },
  errorText: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 20 },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  primary: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  primaryText: { color: colors.surface, fontSize: 15, fontWeight: '700' },
  secondary: { minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  quantityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
  step: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.primaryStrong, fontSize: 20, lineHeight: 24, fontWeight: '700' },
  quantity: { minWidth: 36, textAlign: 'center', color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  dim: { opacity: 0.5 },
});
