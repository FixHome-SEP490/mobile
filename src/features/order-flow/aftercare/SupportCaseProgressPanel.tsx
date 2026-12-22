import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { StackActions, useNavigation } from '@react-navigation/native';
import { supportCasesApi, type MySupportCase, type SupportCaseType } from '../../../api/support-cases.api';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { newCommandId } from '../../../utils/command-id';
import { caseTypeLabel } from './support-case-copy';
import { DECISION_TEXT, useProposalDecision, type ProposalReload } from './useProposalDecision';

export type SupportCaseReader = 'customer' | 'technician';

const PROPOSAL_STATUS_TEXT: Record<string, string> = {
  PENDING: 'Đang chờ bạn trả lời',
  ACCEPTED: 'Bạn đã đồng ý',
  DECLINED: 'Bạn đã không đồng ý',
};

/**
 * What the reader of one support case can do next, from the server only (V3 B02/B03, S10–S13): the customer's answer to
 * a rebook proposal, the step to choose a new schedule, the link to a new order once the server confirms it, and a
 * follow-up case when the server allows one. A technician never sees the customer's actions. Every write reads the case
 * again through `reload`; nothing here changes the order on its own.
 */
export default function SupportCaseProgressPanel({ item, reader, reload, followUpTypes, current = true }: {
  item: MySupportCase;
  reader: SupportCaseReader;
  /** Reads the case again; may resolve false when that read failed. */
  reload: ProposalReload;
  /** Case types a follow-up may use here; the server re-checks them. Empty hides the follow-up form. */
  followUpTypes: readonly SupportCaseType[];
  /**
   * V5 P0: false while the case is being read again or the last read failed. The panel stays mounted (the phase and the
   * commandId of an action in flight survive) but offers no new action from this copy until a fresh one arrives.
   */
  current?: boolean;
}) {
  const navigation = useNavigation<any>();
  const customer = reader === 'customer';
  const proposal = customer ? item.rebookProposal ?? null : null;
  // The case object itself is the freshness token: a fresh GET hands a new one.
  const decision = useProposalDecision(item.id, proposal, reload, item, current);
  const [note, setNote] = useState('');
  const sending = decision.phase === 'sending';
  const checking = sending || decision.phase === 'reconciling';
  const ready = current && (decision.phase === 'idle' || decision.phase === 'unknown');

  // While the case is read again after an answer, its old next steps are not offered.
  const settled = current && !checking && decision.phase !== 'stale';
  const rebookBookingId = settled && customer && item.nextStep === 'CONFIRM_REBOOK' ? item.rebookBookingId ?? null : null;
  const newOrderId = settled && customer && item.nextStep === 'VIEW_NEW_ORDER' ? item.rebookServiceOrderId ?? null : null;

  return <View testID="support-case-progress" style={styles.wrap}>
    {proposal ? <View testID="support-proposal" style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>Phương án từ FixHome</Text>
      {proposal.publicReason ? <Text style={styles.body}>{proposal.publicReason}</Text> : null}
      <Text testID="support-proposal-status" style={styles.muted}>
        {proposal.status ? PROPOSAL_STATUS_TEXT[proposal.status] : 'Đang đồng bộ trạng thái phương án…'}
      </Text>
      {proposal.status === 'PENDING' ? <Text style={styles.body}>
        Nếu bạn đồng ý, đơn hiện tại sẽ dừng và bạn chọn lịch mới với kỹ thuật viên khác. Nếu không đồng ý, đơn hiện tại giữ nguyên.
      </Text> : null}
      {proposal.status === 'PENDING' && proposal.acceptUnavailableReason ? <Text testID="support-proposal-blocked" style={styles.notice}>
        {proposal.acceptUnavailableReason}
      </Text> : null}

      {current && decision.phase === 'confirm-accept' ? <View style={styles.confirm}>
        <Text style={styles.body}>Xác nhận đồng ý? Đơn hiện tại sẽ dừng. Đơn mới chỉ có khi kỹ thuật viên nhận lịch bạn chọn.</Text>
        <View style={styles.row}>
          <Button testID="support-proposal-confirm-accept" label="Xác nhận đồng ý" primary onPress={() => void decision.send('accept')} />
          <Button label="Quay lại" onPress={decision.cancel} />
        </View>
      </View> : null}
      {current && decision.phase === 'confirm-decline' ? <View style={styles.confirm}>
        <Text style={styles.body}>Xác nhận không đồng ý? Đơn hiện tại giữ nguyên. FixHome sẽ liên hệ lại với bạn.</Text>
        <TextInput accessibilityLabel="Ghi chú cho FixHome (không bắt buộc)" placeholder="Ghi chú cho FixHome (không bắt buộc)" value={note}
          onChangeText={setNote} maxLength={500} multiline style={styles.input} />
        <View style={styles.row}>
          <Button testID="support-proposal-confirm-decline" label="Xác nhận không đồng ý" primary onPress={() => void decision.send('decline', note)} />
          <Button label="Quay lại" onPress={decision.cancel} />
        </View>
      </View> : null}
      {proposal.status === 'PENDING' && ready ? <View style={styles.row}>
        {proposal.canAccept ? <Button testID="support-proposal-accept" label="Đồng ý đặt lại" primary
          onPress={() => decision.ask('accept')} /> : null}
        {proposal.canDecline ? <Button testID="support-proposal-decline" label="Không đồng ý"
          onPress={() => decision.ask('decline')} /> : null}
      </View> : null}
      {checking ? <Text testID="support-proposal-checking" accessibilityLiveRegion="polite" style={styles.muted}>
        {sending ? 'Đang gửi…' : DECISION_TEXT.checking}
      </Text> : null}
      {decision.phase === 'stale' ? <View style={styles.confirm}>
        <Text testID="support-proposal-stale" style={styles.notice}>{DECISION_TEXT.stale}</Text>
        <Button testID="support-proposal-check" label="Kiểm tra trạng thái" onPress={decision.check} />
      </View> : null}
      {decision.message ? <Text testID="support-proposal-message" accessibilityLiveRegion="polite" style={styles.notice}>{decision.message}</Text> : null}
    </View> : null}

    {rebookBookingId ? <Button testID="support-rebook-choose" label="Chọn lịch mới" primary
      onPress={() => navigation.navigate('CustomerInterruptionRebook', { bookingId: rebookBookingId })} /> : null}
    {item.nextStep === 'WAIT_FOR_TECHNICIAN' ? <Text testID="support-wait-technician" style={styles.notice}>
      {customer ? 'Bạn đã chọn lịch mới. Đang chờ kỹ thuật viên nhận lịch; đơn mới chỉ có khi kỹ thuật viên nhận.' : 'Đang chờ kỹ thuật viên nhận lịch mới.'}
    </Text> : null}
    {newOrderId ? <Button testID="support-open-new-order" label="Xem đơn mới" primary
      onPress={() => navigation.dispatch(StackActions.push('CustomerOrderDetail', { serviceOrderId: newOrderId }))} /> : null}

    {/* Kept mounted while the copy is not current (its draft stays); sending waits for a fresh copy. */}
    {item.canFollowUp && followUpTypes.length ? <FollowUp caseId={item.id} types={followUpTypes} locked={!current} onCreated={(id) => {
      navigation.dispatch(StackActions.push(navigationTargetForCase(navigation), { caseId: id }));
    }} /> : null}
  </View>;
}

/** The follow-up opens next to the case it came from: inside the order stack when there is one, else the standalone screen. */
function navigationTargetForCase(navigation: { getState?: () => { routeNames?: string[] } | undefined }): string {
  return navigation.getState?.()?.routeNames?.includes('SupportCaseDetail') ? 'SupportCaseDetail' : 'SupportCaseStandalone';
}

function FollowUp({ caseId, types, onCreated, locked = false }: { caseId: string; types: readonly SupportCaseType[]; onCreated: (id: string) => void; locked?: boolean }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<SupportCaseType | null>(types.length === 1 ? types[0] : null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const command = React.useRef<string | null>(null);
  const valid = !!type && reason.trim().length >= 10;

  const submit = async () => {
    if (!valid || busy || locked) return;
    command.current ??= newCommandId();
    setBusy(true); setMessage(null);
    try {
      const created = await supportCasesApi.createFollowUp(caseId, { commandId: command.current, caseType: type!, reason });
      command.current = null;
      onCreated(created.id);
    } catch (error) {
      const status = Number((error as { response?: { status?: number } })?.response?.status) || 0;
      if (status >= 400 && status < 500) command.current = null;
      setMessage(status >= 400 && status < 500 ? 'Chưa gửi được yêu cầu tiếp nối. Hãy làm mới hồ sơ rồi thử lại.'
        : 'Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.');
    } finally { setBusy(false); }
  };

  if (!open) return locked ? null : <Button testID="support-follow-up-open" label="Gửi yêu cầu tiếp nối" onPress={() => setOpen(true)} />;
  return <View testID="support-follow-up" style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>Yêu cầu tiếp nối</Text>
    <Text style={styles.muted}>Tạo một yêu cầu mới liên kết với yêu cầu này. Yêu cầu cũ giữ nguyên kết quả.</Text>
    {types.length > 1 ? types.map((value) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: type === value }}
      onPress={() => setType(value)} style={[styles.choice, type === value && styles.choiceOn]}>
      <Text style={styles.choiceText}>{caseTypeLabel[value] || 'Yêu cầu hỗ trợ'}</Text>
    </Pressable>) : null}
    <TextInput accessibilityLabel="Nội dung yêu cầu tiếp nối" placeholder="Nội dung (ít nhất 10 ký tự)" value={reason} onChangeText={setReason}
      maxLength={2000} multiline editable={!busy} style={styles.input} />
    <View style={styles.row}>
      <Button testID="support-follow-up-submit" label={busy ? 'Đang gửi…' : 'Gửi yêu cầu tiếp nối'} primary disabled={!valid || busy || locked} onPress={() => void submit()} />
      <Button label="Đóng" disabled={busy} onPress={() => setOpen(false)} />
    </View>
    {locked ? <Text testID="support-follow-up-locked" style={styles.muted}>Đang kiểm tra trạng thái mới. Nội dung bạn nhập vẫn được giữ.</Text> : null}
    {message ? <Text style={styles.notice}>{message}</Text> : null}
  </View>;
}

function Button({ label, onPress, primary, disabled, testID }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; testID?: string }) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={[styles.button, primary ? styles.primary : styles.secondary, disabled && styles.disabled]}>
    <Text style={primary ? styles.primaryText : styles.secondaryText}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm, marginTop: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  title: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  muted: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  notice: { color: colors.text, fontSize: 14, lineHeight: 20, backgroundColor: colors.background, borderRadius: 10, padding: spacing.sm },
  confirm: { gap: spacing.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  input: { minHeight: 72, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' },
  choice: { minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: spacing.md, justifyContent: 'center' },
  choiceOn: { borderColor: colors.primaryStrong },
  choiceText: { color: colors.text, fontSize: 15 },
  button: { minHeight: 44, borderRadius: 12, paddingHorizontal: spacing.md, justifyContent: 'center', alignItems: 'center' },
  primary: { backgroundColor: colors.primaryStrong },
  secondary: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  disabled: { opacity: 0.6 },
  primaryText: { color: colors.surface, fontSize: 15, fontWeight: '600' },
  secondaryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
});
