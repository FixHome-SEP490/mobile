import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { bookingsApi, type SessionOption } from '../api/bookings.api';
import { useAppTheme } from '../constants/theme';
import { useReduceMotion } from '../hooks/useReduceMotion';
import { extractApiErrorMessage } from '../utils/input-validation';
import { SLOT_SHORT, sessionDayLabel } from '../utils/booking-session';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../constants/keyboard';
import { useAuthStore } from '../store/auth.store';
import { isServerRefusal } from '../screens/customer/customer-request-outcome';
import {
  REBOOK_NOT_CREATED,
  REBOOK_SETTLE_MS,
  REBOOK_UNKNOWN,
  forgetRebook,
  pendingRebook,
  rememberRebook,
  settleRebook,
  type RebookMarker,
} from '../screens/customer/customer-rebook-attempt';

/**
 * "Đặt lại thợ": new booking with the same service and address from a finished
 * or cancelled one. The former technician is invited when free in the chosen
 * session; otherwise the customer picks another technician.
 */
export default function RebookSheet({ bookingId, visible, onClose }: { bookingId: string; visible: boolean; onClose: () => void }) {
  const { colors } = useAppTheme();
  const navigation = useNavigation<any>();
  const reduceMotion = useReduceMotion();
  const insets = useSafeAreaInsets();
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [hasPrevious, setHasPrevious] = useState(false);
  const [selected, setSelected] = useState<SessionOption | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const ownerId = useAuthStore((state) => state.user?.id ?? null);
  // Night 27/12: the server has no idempotency key for a rebook, so a second tap or a resend after a timeout booked twice.
  // The ref closes the gap before React redraws; `unknown` is a rebook that got no answer and must be read back first.
  const sendingRef = useRef(false);
  const [unknown, setUnknown] = useState<RebookMarker | null>(null);
  const visibleRef = useRef(visible);
  useEffect(() => { visibleRef.current = visible; }, [visible]);

  useEffect(() => {
    if (!visible) return undefined;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset and load the sessions each time the sheet opens
    setLoading(true); setError(''); setSelected(null); setNote(''); setLoadFailed(false);
    // A rebook of this booking that got no answer is still waiting to be read back, even after the sheet was closed.
    const leftover = pendingRebook(ownerId, bookingId);
    setUnknown(leftover);
    if (leftover) setError(REBOOK_UNKNOWN);
    bookingsApi.availableSessions(bookingId, true)
      .then((r) => { if (live) { setSessions(r.sessions); setHasPrevious(!!r.technicianId); } })
      .catch((e) => { if (live) { setLoadFailed(true); setError(extractApiErrorMessage(e, 'Chưa tải được các buổi, vui lòng thử lại.')); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [visible, bookingId, ownerId, loadKey]);

  const openNew = useCallback((id: string, invited: boolean | null) => {
    onClose();
    if (invited === false) navigation.navigate('CustomerMatching', { bookingId: id, rebooked: 'choose' });
    // Found by the read-back: whether the former technician was invited is not known, the request page shows it.
    else navigation.navigate('CustomerBookingDetail', invited ? { bookingId: id, rebooked: 'invited' } : { bookingId: id });
  }, [navigation, onClose]);

  const check = useCallback(async (marker: RebookMarker) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      const outcome = await settleRebook(async () => (await bookingsApi.getMyBookingsPage(1, 20)).data, marker);
      if (!visibleRef.current) return;
      if (outcome.kind === 'found') { setUnknown(null); setError(''); openNew(outcome.booking.id, null); }
      else if (outcome.kind === 'absent') { setUnknown(null); setError(REBOOK_NOT_CREATED); }
      else setError(REBOOK_UNKNOWN);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }, [openNew]);

  // While unknown: read back again once the server has surely finished, and whenever the app comes back to the front.
  useEffect(() => {
    if (!visible || !unknown) return undefined;
    const wait = Math.max(1000, unknown.dispatchedAt + REBOOK_SETTLE_MS - Date.now() + 500);
    const timer = setTimeout(() => { void check(unknown); }, wait);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void check(unknown); });
    return () => { clearTimeout(timer); sub.remove(); };
  }, [visible, unknown, check]);

  const confirm = async () => {
    if (sendingRef.current || busy) return;
    if (unknown) { void check(unknown); return; }
    if (!selected) { setError('Vui lòng chọn ngày và buổi.'); return; }
    if (!ownerId) { setError('Phiên đăng nhập đã hết, vui lòng đăng nhập lại.'); return; }
    sendingRef.current = true;
    setBusy(true); setError('');
    const marker: RebookMarker = { ownerId, sourceBookingId: bookingId, date: selected.date, slot: selected.slot, dispatchedAt: Date.now() };
    rememberRebook(marker);
    let unanswered = false;
    try {
      const r = await bookingsApi.rebook(bookingId, {
        date: selected.date, slot: selected.slot, ...(note.trim() ? { customerNote: note.trim() } : {}),
      });
      forgetRebook(ownerId, bookingId);
      openNew(r.booking.id, r.previousTechnicianInvited);
    } catch (e) {
      if (isServerRefusal(e)) {
        // A clear refusal (old booking not finished, service stopped...): nothing was created.
        forgetRebook(ownerId, bookingId);
        setError(extractApiErrorMessage(e, 'Chưa đặt lại được. Vui lòng kiểm tra rồi thử lại.'));
      } else {
        unanswered = true;
        setUnknown(marker);
        setError(REBOOK_UNKNOWN);
      }
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
    // The server may have answered just after the phone gave up: one read-back at once, before any resend.
    if (unanswered) void check(marker);
  };

  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={KEYBOARD_AVOIDING_BEHAVIOR} style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: 20 + insets.bottom }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Đặt lại thợ</Text>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            Tạo yêu cầu mới cùng dịch vụ và địa chỉ. Thợ cũ rảnh buổi bạn chọn thì lời mời gửi thẳng cho thợ cũ; bận thì bạn chọn thợ khác.
          </Text>
          {loading ? <ActivityIndicator style={styles.loader} color={colors.primary} /> : (
            <ScrollView style={styles.list}>
              {!hasPrevious && <Text style={[styles.hint, { color: colors.textSecondary }]}>Yêu cầu cũ chưa có thợ nhận, bạn sẽ chọn thợ sau khi đặt.</Text>}
              {/* The server label names only the session: several mornings in a row read alike, so each day gets its own heading. */}
              {[...new Set(sessions.map((s) => s.date))].map((date) => (
              <View key={date} style={styles.day}>
              <Text style={[styles.dayTitle, { color: colors.text }]}>{sessionDayLabel(date)}</Text>
              {sessions.filter((s) => s.date === date).map((s) => {
                const on = selected?.date === s.date && selected.slot === s.slot;
                return (
                  <Pressable
                    key={`${s.date}-${s.slot}`}
                    testID={`rebook-session-${s.date}-${s.slot}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on, disabled: !!unknown }}
                    disabled={!!unknown}
                    onPress={() => setSelected(s)}
                    style={({ pressed }) => [styles.row, { borderColor: on ? colors.primary : colors.border, opacity: pressed ? 0.8 : 1 }]}
                  >
                    <Text style={{ color: colors.text, fontWeight: on ? '700' : '500' }}>{SLOT_SHORT[s.slot] ?? s.label}</Text>
                    {!s.available && <Text style={[styles.busy, { color: colors.textSecondary }]}>{s.reason ?? 'Thợ cũ bận'} · chọn thợ khác</Text>}
                  </Pressable>
                );
              })}
              </View>
              ))}
              {!loadFailed && sessions.length === 0 && <Text style={[styles.hint, { color: colors.textSecondary }]}>Chưa có buổi nào để chọn.</Text>}
              {loadFailed && (
                <Pressable testID="rebook-sessions-retry" accessibilityRole="button" onPress={() => setLoadKey((k) => k + 1)} style={styles.btn}>
                  <Text style={{ color: colors.primary, fontWeight: '600' }}>Tải lại các buổi</Text>
                </Pressable>
              )}
            </ScrollView>
          )}
          <TextInput accessibilityLabel="Ghi chú cho thợ"
            testID="rebook-note"
            value={note}
            onChangeText={setNote}
            editable={!unknown}
            maxLength={1000}
            multiline
            placeholder="Ghi chú cho thợ (không bắt buộc)"
            placeholderTextColor={colors.textSecondary}
            style={[styles.input, { borderColor: colors.border, color: colors.text }]}
          />
          {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.btn}><Text style={{ color: colors.text, fontWeight: '600' }}>Quay lại</Text></Pressable>
            <Pressable
              testID="rebook-confirm"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || loading, busy }}
              disabled={busy || loading}
              onPress={() => void confirm()}
              style={({ pressed }) => [styles.btn, { backgroundColor: colors.primary, opacity: busy || loading ? 0.6 : pressed ? 0.8 : 1 }]}
            >
              {busy ? <ActivityIndicator color={colors.surface} /> : <Text style={{ color: colors.surface, fontWeight: '700' }}>{unknown ? 'Kiểm tra lại' : 'Đặt lại'}</Text>}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { padding: 16, gap: 12, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '85%' },
  title: { fontSize: 20, fontWeight: '700' },
  hint: { fontSize: 13, lineHeight: 19 },
  loader: { paddingVertical: 32 },
  list: { maxHeight: 280 },
  day: { gap: 8, marginBottom: 8 },
  dayTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  row: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderRadius: 12, marginBottom: 8 },
  busy: { fontSize: 12, lineHeight: 18 },
  input: { minHeight: 56, borderWidth: 1, borderRadius: 12, padding: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
  btn: { minHeight: 48, minWidth: 96, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderRadius: 12 },
});
