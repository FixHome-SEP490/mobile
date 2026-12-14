import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { inspectionFeeApi, type InspectionFeeConsent as Consent, type InspectionFeePolicy } from '../api/inspection-fee.api';
import { lightTheme as colors, spacing } from '../constants/theme';
import { formatVnd } from '../utils/format';

export const INSPECTION_FEE_CHANGED_MESSAGE = 'Phí kiểm tra vừa thay đổi, vui lòng xem lại và xác nhận.';

/**
 * The fee policy shown before a booking is sent. `required` is true when at least one
 * device is quoted on site; the confirm button waits for `blocked(required)` to be false.
 */
export function useInspectionFeeConsent(load = true) {
  const [policy, setPolicy] = useState<InspectionFeePolicy | null>(null);
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setPolicy(null); setAcceptedVersion(null); setError('');
    try {
      const next = await inspectionFeeApi.policy();
      if (mine === seq.current) setPolicy(next);
    } catch {
      if (mine === seq.current) setError('Chưa tải được phí kiểm tra.');
    }
  }, []);
  useEffect(() => { if (load) void reload(); }, [load, reload]);
  const consent: Consent | undefined = policy?.enabled && acceptedVersion === policy.policyVersion
    ? { policyVersion: policy.policyVersion } : undefined;
  return {
    policy, consent, error, notice,
    accepted: !!consent,
    reload,
    toggle: () => { setNotice(''); setAcceptedVersion(consent ? null : policy?.policyVersion ?? null); },
    /** Consent body field for the request, only when a device needs it. */
    consentFor: (required: boolean) => (required ? consent : undefined),
    /** Confirm stays off while the policy is unknown or not agreed for an inspected device. */
    blocked: (required: boolean) => required && (!policy || (policy.enabled && !consent)),
    /** 409/422 from the server: the policy moved, so read it again and ask again. */
    onPolicyChanged: async () => { await reload(); setNotice(INSPECTION_FEE_CHANGED_MESSAGE); },
  };
}
export type InspectionFeeConsentState = ReturnType<typeof useInspectionFeeConsent>;

/** One tick box, shared by the booking consent and the quotation refusal. */
export function InspectionFeeCheckbox({ checked, disabled = false, label, onToggle, testID }: {
  checked: boolean; disabled?: boolean; label: string; onToggle: () => void; testID?: string;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked, disabled }}
      disabled={disabled} onPress={onToggle} style={({ pressed }) => [styles.check, disabled && styles.off, pressed && styles.pressed]}>
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked && <Check size={16} strokeWidth={3} color={colors.surface} accessibilityElementsHidden importantForAccessibility="no" />}
      </View>
      <Text style={styles.checkText}>{label}</Text>
    </Pressable>
  );
}

export function InspectionFeeConsent({ state, required, disabled = false }: {
  state: InspectionFeeConsentState; required: boolean; disabled?: boolean;
}) {
  if (!required) return null;
  if (!state.policy) {
    return (
      <View testID="inspection-fee-consent" style={styles.card}>
        <Text style={styles.body}>{state.error || 'Đang tải phí kiểm tra…'}</Text>
        {!!state.error && (
          <Pressable testID="inspection-fee-retry" accessibilityRole="button" accessibilityLabel="Thử lại" onPress={() => void state.reload()} style={styles.retry}>
            <Text style={styles.link}>Thử lại</Text>
          </Pressable>
        )}
      </View>
    );
  }
  if (!state.policy.enabled) return null;
  return (
    <View testID="inspection-fee-consent" style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.title}>Phí kiểm tra</Text>
        <Text style={styles.amount}>{formatVnd(state.policy.amountVnd)} / lượt</Text>
      </View>
      <Text style={styles.body}>Chỉ thu khi bạn từ chối báo giá sau khi kỹ thuật viên đã đến kiểm tra.</Text>
      <Text style={styles.body}>Nếu đồng ý sửa, phí đã nằm trong tiền công.</Text>
      <Text style={styles.body}>Không áp dụng ưu đãi.</Text>
      {!!state.notice && <Text testID="inspection-fee-notice" accessibilityLiveRegion="polite" style={styles.notice}>{state.notice}</Text>}
      <InspectionFeeCheckbox testID="inspection-fee-accept" checked={state.accepted} disabled={disabled}
        label="Tôi đã đọc và đồng ý phí kiểm tra" onToggle={state.toggle} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.surface },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  title: { color: colors.text, fontSize: 16, fontWeight: '700' },
  amount: { color: colors.text, fontSize: 16, fontWeight: '700' },
  body: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  notice: { color: colors.tone.warning.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  retry: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { color: colors.primary, fontWeight: '600' },
  check: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.primary },
  checkText: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.8 },
});
