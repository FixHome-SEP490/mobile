import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { bookingGuaranteeApi, readGuaranteePolicy, type BookingGuaranteePolicy, type GuaranteeConsent, type GuaranteeRefusal } from '../api/booking-guarantee.api';
import { lightTheme as colors, spacing } from '../constants/theme';
import { formatVnd } from '../utils/format';

/**
 * The optional guarantee on the last step of a booking. "Không cần đảm bảo" is always the default and never waits for
 * anything. A policy that is not offered leaves the screen as it was; one that cannot be read says so with a retry.
 */
export function useBookingGuarantee() {
  const [policy, setPolicy] = useState<BookingGuaranteePolicy | null>(null);
  const [chosen, setChosen] = useState(false);
  const [notice, setNotice] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [contactNotice, setContactNotice] = useState(false);
  const seq = useRef(0);
  const seen = useRef<BookingGuaranteePolicy | null>(null);
  const chosenRef = useRef(false);

  const pick = useCallback((value: boolean) => { chosenRef.current = value; setChosen(value); }, []);
  /** True when a choice already made was undone because the terms are no longer the ones chosen. */
  const adopt = useCallback((next: BookingGuaranteePolicy | null): boolean => {
    const before = seen.current;
    seen.current = next;
    setPolicy(next);
    setRefreshFailed(false);
    if (!before || (next && next.policyVersion === before.policyVersion && next.amountVnd === before.amountVnd)) return false;
    // Other terms than the ones chosen: the customer chooses again.
    const dropped = chosenRef.current;
    pick(false);
    return dropped;
  }, [pick]);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setRefreshing(true);
    try {
      const next = await bookingGuaranteeApi.policy();
      if (mine !== seq.current) return;
      setContactNotice(next.invitedContact);
      if (adopt(next.policy)) {
        setNotice(next.policy
          ? 'Khoản đảm bảo vừa thay đổi. Vui lòng xem và chọn lại.'
          : 'Khoản đảm bảo hiện không áp dụng. Bạn vẫn đặt lịch bình thường.');
      }
    } catch {
      if (mine === seq.current) setRefreshFailed(true);
    } finally {
      if (mine === seq.current) setRefreshing(false);
    }
  }, [adopt]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the policy once when the booking screen opens
  useEffect(() => { void reload(); return () => { seq.current += 1; }; }, [reload]);

  const short = !!policy && policy.shortfallVnd > 0;
  const consent: GuaranteeConsent | undefined = chosen && policy && !short ? { policyVersion: policy.policyVersion } : undefined;
  return {
    policy, chosen, notice, refreshing, refreshFailed, short, consent, reload, contactNotice,
    /** Chosen but the wallet is short: top up or go on without it. Booking without the guarantee is never blocked. */
    blocked: chosen && short,
    choose: (value: boolean) => { setNotice(''); pick(value); },
    /** The server refused the guarantee, so nothing was booked: show the new facts and let the customer decide again. */
    onRefused: (refusal: GuaranteeRefusal) => {
      if (refusal.kind === 'insufficient') {
        const current = seen.current;
        if (current && refusal.shortfallVnd !== null) {
          seq.current += 1;
          setRefreshing(false);
          adopt({ ...current, availableBalanceVnd: refusal.availableVnd ?? current.availableBalanceVnd, shortfallVnd: refusal.shortfallVnd });
        } else void reload(); // The refusal does not say how much is missing: read it, never guess it.
        setNotice('Số dư ví không đủ nên yêu cầu chưa được gửi. Bạn nạp thêm hoặc đặt không cần đảm bảo.');
        return;
      }
      pick(false);
      if (refusal.kind === 'not_offered') {
        seq.current += 1;
        setRefreshing(false);
        adopt(null);
        setNotice('Khoản đảm bảo hiện không áp dụng nên yêu cầu chưa được gửi. Bạn vẫn đặt lịch bình thường.');
        return;
      }
      const sent = readGuaranteePolicy(refusal.policy);
      if (sent) { seq.current += 1; setRefreshing(false); adopt(sent); } else void reload();
      setNotice('Khoản đảm bảo vừa thay đổi nên yêu cầu chưa được gửi. Vui lòng xem và chọn lại.');
    },
  };
}
export type BookingGuaranteeState = ReturnType<typeof useBookingGuarantee>;

/** Shown on the booking confirmation, with or without a guarantee, only when the server allows that contact (`contactNotice`). */
export function InvitedContactNote() {
  return <Text testID="booking-contact-note" style={styles.body}>Kỹ thuật viên được mời có thể gọi hoặc nhắn tin để xác nhận lịch với bạn.</Text>;
}

interface TopUpNavigation { navigate: (...args: never[]) => void; addListener: (...args: never[]) => () => void }

/** Opens the wallet on top of the booking screen (the form stays as it is) and reads the balance again on the way back. */
export function openGuaranteeTopUp(navigation: TopUpNavigation, state: BookingGuaranteeState): void {
  if (!state.policy) return;
  const go = navigation as unknown as { navigate: (name: string, params: object) => void; addListener: (event: string, run: () => void) => () => void };
  const off = go.addListener('focus', () => { off(); void state.reload(); });
  go.navigate('CustomerWallet', { topUpAmount: Math.max(state.policy.shortfallVnd, state.policy.minTopUpVnd) });
}

function Choice({ label, selected, disabled, onPress, testID }: { label: string; selected: boolean; disabled: boolean; onPress: () => void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: selected, disabled }} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [styles.choice, selected && styles.choiceOn, (pressed || disabled) && styles.dim]}>
      <View style={[styles.dot, selected && styles.dotOn]}>{selected ? <View style={styles.dotInner} /> : null}</View>
      <Text style={styles.choiceText}>{label}</Text>
    </Pressable>
  );
}

function Money({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return <View style={styles.row}><Text style={styles.body}>{label}</Text><Text testID={testID} style={styles.value}>{value}</Text></View>;
}

const HOW_IT_WORKS = [
  'Đây là lựa chọn thêm. Không chọn, bạn vẫn đặt lịch bình thường.',
  'Tiền được giữ trong ví FixHome của bạn, chưa phải phí.',
  'Khi máy được sửa, tiền này được trừ vào hóa đơn. Phần dư trả về ví.',
  'Nếu yêu cầu kết thúc trước khi kỹ thuật viên xuất phát, tiền được trả đủ về ví.',
  'Nếu bạn hủy sau khi kỹ thuật viên đã xuất phát hoặc từ chối báo giá, FixHome xem xét trước khi quyết định. Tiền không tự bị thu.',
];

export function BookingGuaranteeChoice({ state, disabled = false, onTopUp }: { state: BookingGuaranteeState; disabled?: boolean; onTopUp: () => void }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const { policy } = state;
  if (!policy && state.notice) return <View style={styles.card}><Text testID="guarantee-notice" accessibilityLiveRegion="polite" style={styles.strong}>{state.notice}</Text></View>;
  // Never a blocker: the booking goes on without the guarantee while this is unread.
  if (!policy) return state.refreshFailed ? (
    <View testID="guarantee-load-error" style={styles.card}>
      <Text accessibilityRole="alert" style={styles.body}>Chưa tải được lựa chọn đảm bảo. Bạn vẫn đặt lịch bình thường, chưa có khoản tiền nào bị giữ.</Text>
      <Pressable testID="guarantee-load-retry" accessibilityRole="button" accessibilityState={{ busy: state.refreshing, disabled: state.refreshing || disabled }} disabled={state.refreshing || disabled}
        onPress={() => void state.reload()} style={styles.linkRow}>
        <Text style={styles.link}>{state.refreshing ? 'Đang tải lại…' : 'Thử lại'}</Text>
      </Pressable>
    </View>
  ) : null;
  const amount = formatVnd(policy.amountVnd);
  return (
    <View testID="booking-guarantee" style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>{`Khoản đảm bảo ${amount} (không bắt buộc)`}</Text>
      <Text style={styles.body}>Có thể giúp kỹ thuật viên yên tâm nhận lịch. Nếu sửa, tiền này được trừ vào hóa đơn. Nếu không phát sinh khoản giữ hợp lệ, tiền được trả về ví.</Text>
      <Pressable testID="guarantee-help" accessibilityRole="button" onPress={() => setHelpOpen(true)} style={styles.linkRow}>
        <Text style={styles.link}>Cách sử dụng khoản đảm bảo</Text>
      </Pressable>
      {!!state.notice && <Text testID="guarantee-notice" accessibilityLiveRegion="polite" style={styles.strong}>{state.notice}</Text>}
      <View accessibilityRole="radiogroup" style={styles.choices}>
        <Choice testID="guarantee-none" label="Đặt lịch không cần đảm bảo" selected={!state.chosen} disabled={disabled} onPress={() => state.choose(false)} />
        <Choice testID="guarantee-hold" label={`Đặt lịch với ${amount} đảm bảo`} selected={state.chosen} disabled={disabled} onPress={() => state.choose(true)} />
      </View>
      {state.chosen ? (
        <View testID="guarantee-amounts" style={styles.amounts}>
          <Money label="Số dư ví dùng được" value={formatVnd(policy.availableBalanceVnd)} />
          <Money label="Số tiền giữ" value={amount} />
          {state.short
            ? <Money testID="guarantee-short" label="Còn thiếu" value={formatVnd(policy.shortfallVnd)} />
            : <Money testID="guarantee-left" label="Còn lại sau khi giữ" value={formatVnd(Math.max(0, policy.availableBalanceVnd - policy.amountVnd))} />}
        </View>
      ) : null}
      {state.chosen && state.short ? (
        <View style={styles.choices}>
          <Pressable testID="guarantee-top-up" accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onTopUp} style={[styles.button, disabled && styles.dim]}>
            <Text style={styles.buttonText}>Nạp thêm qua VNPay</Text>
          </Pressable>
          <Pressable testID="guarantee-continue-without" accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={() => state.choose(false)} style={[styles.button, styles.buttonPlain, disabled && styles.dim]}>
            <Text style={styles.link}>Tiếp tục đặt không đảm bảo</Text>
          </Pressable>
        </View>
      ) : null}
      {state.chosen && (state.short || state.refreshFailed) ? (
        <View style={styles.choices}>
          <Pressable testID="guarantee-recheck" accessibilityRole="button" accessibilityState={{ busy: state.refreshing, disabled: state.refreshing || disabled }} disabled={state.refreshing || disabled} onPress={() => void state.reload()} style={styles.linkRow}>
            <Text style={styles.link}>{state.refreshing ? 'Đang kiểm tra số dư…' : 'Kiểm tra lại số dư'}</Text>
          </Pressable>
          {state.refreshFailed && !state.refreshing ? <Text accessibilityRole="alert" style={styles.strong}>Chưa đọc được số dư. Vui lòng thử lại.</Text> : null}
        </View>
      ) : null}
      <Modal visible={helpOpen} transparent animationType="fade" onRequestClose={() => setHelpOpen(false)}>
        {/* The backdrop is next to the sheet, not around it: a pressable parent would swallow the text and the button for screen readers. */}
        <View style={styles.backdrop}>
          <Pressable testID="guarantee-help-backdrop" style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Đóng" onPress={() => setHelpOpen(false)} />
          <View testID="guarantee-help-sheet" accessibilityViewIsModal style={styles.sheet}>
            <Text accessibilityRole="header" style={styles.title}>Cách sử dụng khoản đảm bảo</Text>
            {HOW_IT_WORKS.map(line => <Text key={line} style={styles.body}>{`• ${line}`}</Text>)}
            <Pressable testID="guarantee-help-close" accessibilityRole="button" onPress={() => setHelpOpen(false)} style={[styles.button, styles.buttonPlain]}>
              <Text style={styles.link}>Đã hiểu</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: '700' },
  body: { flexShrink: 1, color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  strong: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  linkRow: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  choices: { gap: spacing.sm },
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 12 },
  choiceOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  choiceText: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  dotOn: { borderColor: colors.primary },
  dotInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  amounts: { gap: 6, padding: 12, borderRadius: 12, backgroundColor: colors.background },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  value: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 12, backgroundColor: colors.primaryStrong },
  buttonPlain: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  buttonText: { color: colors.surface, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  dim: { opacity: 0.6 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: colors.surface },
});
