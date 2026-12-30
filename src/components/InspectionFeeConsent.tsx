import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { inspectionFeeApi, inspectionFeePolicyFromError, readInspectionPolicy, type InspectionFeeConsent as Consent, type InspectionFeePolicy } from '../api/inspection-fee.api';
import { lightTheme as colors, spacing } from '../constants/theme';
import { formatVnd } from '../utils/format';

export const INSPECTION_FEE_CHANGED_MESSAGE = 'Phí kiểm tra vừa thay đổi, vui lòng xem lại và xác nhận.';

/**
 * The fee policy shown before a booking is sent. `required` is true when at least one
 * device is quoted on site (local guess); once the server refused for the fee
 * (`serverAsked`) the consent is asked whatever the guess. The confirm button waits for
 * `blocked(required)` only while a known, enabled policy is not agreed: a policy still
 * loading or not readable never blocks, the server decides and its 422/409 asks again.
 * `scope` names what the customer agrees for: once it changes, an earlier tick no longer counts.
 * `waived`: the guarantee is chosen and replaces the fee, so nothing is asked, blocked or sent, even after
 * `serverAsked`. Dropping it reads the policy again and the customer agrees again.
 */
export function useInspectionFeeConsent({ load = true, scope = '', waived = false }: { load?: boolean; scope?: string; waived?: boolean } = {}) {
  const [policy, setPolicy] = useState<InspectionFeePolicy | null>(null);
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [serverAsked, setServerAsked] = useState(false);
  const [seenScope, setSeenScope] = useState(scope);
  if (seenScope !== scope) { setSeenScope(scope); setAcceptedVersion(null); setServerAsked(false); setNotice(''); }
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
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the policy from the server once the screen needs it
  useEffect(() => { if (load) void reload(); }, [load, reload]);
  const wasWaived = useRef(waived);
  useEffect(() => {
    const dropped = wasWaived.current && !waived;
    wasWaived.current = waived;
    if (dropped) { setServerAsked(false); setNotice(''); void reload(); }
  }, [waived, reload]);
  const consent: Consent | undefined = policy?.enabled && acceptedVersion === policy.policyVersion
    ? { policyVersion: policy.policyVersion } : undefined;
  const needed = (required: boolean) => !waived && (required || serverAsked);
  return {
    policy, consent, error, notice, serverAsked,
    accepted: !!consent,
    reload,
    toggle: () => { setNotice(''); setAcceptedVersion(consent ? null : policy?.policyVersion ?? null); },
    /** Whether the consent block applies: a device needs it, or the server asked for it. */
    needed,
    /** Consent body field for the request, only when a device needs it or the server asked. */
    consentFor: (required: boolean) => (needed(required) ? consent : undefined),
    /** Confirm stays off only while a known, enabled policy is not agreed; an unknown policy lets the server decide. */
    blocked: (required: boolean) => needed(required) && !!policy?.enabled && !consent,
    /**
     * 409/422 from the server: it wants the consent (or the policy moved). `source` is that error or the policy taken from it;
     * the policy the server sent is used as is, without one the policy is read again. Either way the customer agrees again.
     */
    onPolicyChanged: async (source?: unknown) => {
      setServerAsked(true);
      let sent = inspectionFeePolicyFromError(source);
      if (!sent && source) { try { sent = readInspectionPolicy(source); } catch { sent = null; } }
      if (sent) { seq.current += 1; setPolicy(sent); setAcceptedVersion(null); setError(''); }
      else await reload();
      setNotice(INSPECTION_FEE_CHANGED_MESSAGE);
    },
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
  if (!state.needed(required)) return null;
  // A policy that could not be read hides the block until the server itself asks: it then sends the policy (422/409).
  if (!state.policy && state.error && !state.serverAsked) return null;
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
      <Text style={styles.body}>Chỉ áp dụng khi bạn từ chối báo giá sau khi kỹ thuật viên đã đến kiểm tra, và được thanh toán qua hóa đơn FixHome.</Text>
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
