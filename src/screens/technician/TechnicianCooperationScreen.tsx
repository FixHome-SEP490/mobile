// V3 C: "Hợp tác với FixHome". Kỹ thuật viên dừng hợp tác qua hai bước (xem trước → xác nhận, máy chủ cấp biên nhận),
// xem lại biên nhận và xin quay lại. Mọi điều kiện do Backend quyết; mất phản hồi thì đọc lại trạng thái, không tự gửi lại.
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { AlertTriangle, Info } from 'lucide-react-native';
import { useAppTheme } from '../../constants/theme';
import BackButton from '../../components/BackButton';
import ToneNote from '../../components/ToneNote';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import {
  COOPERATION_ERROR_TEXT, EXIT_REASONS, cooperationErrorCode, returnGuardsOf, technicianCooperationApi,
  type CooperationMine, type ReturnGuards, type CooperationTerms, type ExitPreview, type ExitReasonCode, type ExitReceipt,
} from '../../api/technician-cooperation.api';
import { walletApi } from '../../api/wallet.api';
import { formatVnd } from '../../utils/format';
import { newCommandId } from '../../utils/command-id';
import { validateDescriptionText } from '../../utils/input-validation';
import {
  EXIT_REASON_LABEL, MINIMUM_KEPT_LINE, MINIMUM_NOTE, formatCooperationTime, hasPreviewReserve, hasReserveRecord, jobThresholdText, obligationLines, previewReserveText, receiptReserveText,
  returnStatusText, securityHoldLines, termsFor,
} from './cooperation-view';
import TechnicianObligations from './TechnicianObligations';

type Step = 'overview' | 'reason' | 'confirm';
const UNKNOWN_TEXT = 'Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.';
const statusOf = (error: unknown) => Number((error as { response?: { status?: number } })?.response?.status) || 0;
const unclear = (error: unknown) => { const s = statusOf(error); return s === 0 || s >= 500; };

export default function TechnicianCooperationScreen() {
  const { colors } = useAppTheme();
  const s = makeStyles(colors);
  const navigation = useNavigation<any>();
  // The return reason and "Lý do khác" fields sit low on the page: keep them above the keyboard (edge to edge Android).
  const keyboardInset = useKeyboardInset();
  const [mine, setMine] = useState<CooperationMine | null>(null);
  /** What the wallet still lets out while a real hold is on; null = not read, then nothing is said about it. */
  const [withdrawable, setWithdrawable] = useState<number | null>(null);
  /** Each good read of the state (focus, confirm, retry) also refreshes the list of obligations. */
  const [reads, setReads] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('overview');
  const [reason, setReason] = useState<ExitReasonCode | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [preview, setPreview] = useState<ExitPreview | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');
  // V4 C2: the receipt the confirmation returned. Shown at once and kept until a fresh read of the state succeeds,
  // so a failed reload never hides it or offers the exit again.
  const [confirmed, setConfirmed] = useState<ExitReceipt | null>(null);
  // One user action = one request id; kept after an unclear result so a manual retry gets the same receipt.
  const confirmRequest = useRef<{ previewId: string; requestId: string } | null>(null);
  // L06: one press = one request id together with the guards shown at that moment; kept only for a retry of the same text
  // after an unclear result (same id + same guards = replayed). Different text gets a new id and the guards read now.
  const returnRequest = useRef<{ requestId: string; text: string; guards: ReturnGuards } | null>(null);
  const generation = useRef(0);
  // V4b M4: one past receipt opened by its episode id, read fresh from the server.
  const [pastOpen, setPastOpen] = useState<{ episodeId: string; status: 'loading' | 'error' } | { episodeId: string; status: 'ready'; receipt: ExitReceipt } | null>(null);
  const pastAsk = useRef(0);
  const openPast = useCallback(async (episodeId: string) => {
    const mine = ++pastAsk.current;
    setPastOpen({ episodeId, status: 'loading' });
    try {
      const receipt = await technicianCooperationApi.receipt(episodeId);
      if (mine !== pastAsk.current) return;
      // Only the episode asked for: an answer for another one is not shown.
      setPastOpen(receipt.episodeId === episodeId ? { episodeId, status: 'ready', receipt } : { episodeId, status: 'error' });
    } catch {
      if (mine === pastAsk.current) setPastOpen({ episodeId, status: 'error' });
    }
  }, []);

  const load = useCallback(async () => {
    const run = ++generation.current;
    try {
      const next = await technicianCooperationApi.getMine();
      if (run !== generation.current) return null;
      setMine(next); setReads((n) => n + 1); setLoadError(null); setWithdrawable(null);
      if (next.securityHold?.ledger === 'LIVE' && next.securityHold.state === 'HELD') {
        walletApi.getMyWallet().then((wallet) => {
          const left = Number(wallet?.securityHold?.withdrawableVnd ?? wallet?.withdrawableBalance ?? NaN);
          if (run === generation.current && Number.isFinite(left)) setWithdrawable(left);
        }).catch(() => undefined);
      }
      return next;
    } catch {
      if (run === generation.current) setLoadError('Không tải được trạng thái hợp tác. Vui lòng thử lại.');
      return null;
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  // V6 COOP-01: one preview session = the reason and text it was asked for. Any change ends it: a late answer for the old
  // form is dropped, and the confirmation can only use the preview of the form on screen.
  const previewAsk = useRef(0);
  const dropPreview = () => { previewAsk.current += 1; setPreview(null); setAccepted(false); confirmRequest.current = null; setBusy(false); };
  const resetExit = () => { setStep('overview'); setReason(null); setReasonText(''); dropPreview(); };
  const samePreview = (p: ExitPreview | null): p is ExitPreview => !!p && p.reasonCode === reason
    && (reason !== 'OTHER' || (p.reasonText ?? '') === reasonText.trim());
  // Bug 434: blank or emoji-only "Lý do khác" used to fail silently or go through.
  const otherError = reason !== 'OTHER' ? ''
    : [...reasonText.trim()].length < 5 ? 'Nhập lý do ít nhất 5 ký tự.'
    : validateDescriptionText(reasonText.trim()).replace('Mô tả', 'Lý do');
  const otherValid = !otherError;

  const loadPreview = async () => {
    if (!reason || !otherValid || busy) return;
    const ask = ++previewAsk.current;
    const sentReason = reason; const sentText = reason === 'OTHER' ? reasonText.trim() : null;
    setBusy(true); setMessage(null);
    try {
      const next = await technicianCooperationApi.preview(sentReason, sentText ?? undefined);
      // The form changed while this was in flight, or the answer is for another reason: not this session's preview.
      if (ask !== previewAsk.current) return;
      if (next.reasonCode !== sentReason || (sentReason === 'OTHER' && (next.reasonText ?? '') !== sentText)) {
        setMessage('Bản xem trước không khớp lý do đã chọn. Vui lòng xem trước lại.');
        return;
      }
      setPreview(next);
      // A new preview may carry another policy version: the tick never carries over.
      setAccepted(false);
      confirmRequest.current = null;
    } catch (error) {
      if (ask !== previewAsk.current) return;
      const code = cooperationErrorCode(error);
      setMessage((code && COOPERATION_ERROR_TEXT[code]) || 'Chưa tạo được bản xem trước. Vui lòng thử lại.');
      if (code === 'COOPERATION_ALREADY_EXITED' || code === 'COOPERATION_EXIT_DISABLED') { resetExit(); void load(); }
    } finally { if (ask === previewAsk.current) setBusy(false); }
  };

  const confirm = async () => {
    if (!samePreview(preview) || !accepted || busy || !termsFor(preview.terms, preview.policyVersion)) return;
    if (confirmRequest.current?.previewId !== preview.previewId) confirmRequest.current = { previewId: preview.previewId, requestId: newCommandId() };
    setBusy(true); setMessage(null);
    let receipt: ExitReceipt;
    try {
      ({ receipt } = await technicianCooperationApi.confirm(preview.previewId, preview.policyVersion, confirmRequest.current.requestId));
    } catch (error) {
      const code = cooperationErrorCode(error);
      if (unclear(error)) {
        // The server may have recorded it: read first; the next press reuses the same request id.
        const next = await load();
        if (next?.state === 'EXITED') { resetExit(); setMessage('Đã ghi nhận bạn dừng hợp tác. Biên nhận ở bên dưới.'); }
        else setMessage(UNKNOWN_TEXT);
      } else {
        confirmRequest.current = null;
        if (code === 'COOPERATION_PREVIEW_STALE') { setPreview(null); setAccepted(false); setStep('reason'); }
        else { resetExit(); void load(); }
        setMessage((code && COOPERATION_ERROR_TEXT[code]) || 'Chưa dừng hợp tác được. Vui lòng tải lại.');
      }
      setBusy(false);
      return;
    }
    setConfirmed(receipt);
    resetExit();
    setMessage('Đã ghi nhận bạn dừng hợp tác. Biên nhận ở bên dưới.');
    setBusy(false);
    await reloadAfterConfirm();
  };

  /** Status and remaining work come from a fresh read; the receipt is already shown whatever that read does. */
  const reloadAfterConfirm = async () => {
    const next = await load();
    if (next) { setConfirmed(null); return; }
    setLoadError(null);
    setMessage('Đã ghi nhận yêu cầu. Chưa tải lại được tình trạng.');
  };

  const sendReturn = async () => {
    if (returnReason.trim().length < 10 || busy) return;
    const text = returnReason.trim();
    if (!returnRequest.current || returnRequest.current.text !== text) {
      returnRequest.current = { requestId: newCommandId(), text, guards: returnGuardsOf(mine) };
    }
    const command = returnRequest.current;
    setBusy(true); setMessage(null);
    try {
      await technicianCooperationApi.requestReturn(returnReason, command.requestId, command.guards);
      returnRequest.current = null; setReturnReason('');
      setMessage('Đã gửi yêu cầu quay lại. FixHome sẽ xem xét và báo bạn.');
      await load();
    } catch (error) {
      if (unclear(error)) { await load(); setMessage(UNKNOWN_TEXT); return; }
      returnRequest.current = null;
      const code = cooperationErrorCode(error);
      setMessage((code && COOPERATION_ERROR_TEXT[code]) || 'Chưa gửi được yêu cầu. Vui lòng tải lại.');
      void load();
    } finally { setBusy(false); }
  };


  const receiptCard = (r: ExitReceipt, current: boolean) => (
    <View testID="cooperation-receipt" style={s.card}>
      <Text style={s.title} accessibilityRole="header">Biên nhận dừng hợp tác</Text>
      <Text style={s.text}>Mã: {r.receiptNo} · {formatCooperationTime(r.confirmedAt)}</Text>
      {r.reasonCode ? <Text style={s.text}>Lý do: {EXIT_REASON_LABEL[r.reasonCode]}{r.reasonText ? ` (${r.reasonText})` : ''}</Text> : null}
      {r.policyVersion ? <Text style={s.text}>Điều khoản: phiên bản {r.policyVersion}</Text> : null}
      <Text testID="cooperation-receipt-intake" style={s.text}>
        Nhận đơn mới: {r.endedAt ? 'đã mở lại sau khi được duyệt quay lại' : 'đã dừng từ lúc xác nhận'}
      </Text>
      {hasReserveRecord(r.reserve) ? <Text style={s.text}>Khoản bảo đảm: {receiptReserveText(r.reserve)}</Text> : null}
      {r.obligationsAtConfirm ? <Text style={s.muted}>Lúc xác nhận: {r.obligationsAtConfirm.activeOrders} đơn đang làm, {r.obligationsAtConfirm.activeWarranties} bảo hành, {r.obligationsAtConfirm.openClaims} yêu cầu bảo hành</Text> : null}
      {r.endedAt ? <Text style={s.muted}>Đã quay lại hợp tác lúc {formatCooperationTime(r.endedAt)}</Text> : null}
      {current ? <>
        <CoopButton s={s} testID="cooperation-receipt-orders" label="Xem đơn đã nhận" onPress={() => navigation.navigate('TechnicianMain', { screen: 'Jobs' })} />
        <Text style={s.muted}>Cần hỗ trợ một đơn: mở đơn đó trong Công việc rồi chọn Hỗ trợ. Muốn hợp tác lại: dùng mục Xin quay lại bên dưới.</Text>
      </> : null}
    </View>
  );

  const overview = (m: CooperationMine) => (
    <View style={s.stack}>
      <View testID="cooperation-state" style={s.card}>
        <Text style={s.title} accessibilityRole="header">Trạng thái</Text>
        <Text style={s.strong}>{m.state === 'ACTIVE' ? 'Đang hợp tác' : 'Đã dừng hợp tác'}</Text>
        {m.state === 'EXITED' ? <Text style={s.muted}>Bạn không nhận đơn hoặc lời mời mới. Việc cũ và bảo hành của đơn cũ vẫn tiếp tục.</Text> : null}
        {m.canStartExit ? <CoopButton s={s} testID="cooperation-start-exit" label="Dừng hợp tác" onPress={() => { setMessage(null); setStep('reason'); }} /> : null}
      </View>
      {/* FINAL F11: two different amounts, shown apart so neither is read as the other. */}
      <View testID="cooperation-amounts" style={s.card}>
        <Text style={s.title} accessibilityRole="header">Số tiền liên quan</Text>
        <Text testID="cooperation-job-threshold" style={s.text}>{jobThresholdText(m.jobMinimumBalanceVnd)}</Text>
        <Text style={s.muted}>{MINIMUM_NOTE}</Text>
        <View testID="cooperation-security-hold" style={s.stack}>
          {m.securityHold && securityHoldLines(m.securityHold).map((line, i) => <Text key={line} style={i === 0 ? s.text : s.muted}>{line}</Text>)}
          {withdrawable !== null ? <Text testID="cooperation-withdrawable" style={s.text}>Có thể rút: {formatVnd(withdrawable)}</Text> : null}
        </View>
      </View>
      {m.state === 'EXITED' && m.currentReceipt ? receiptCard(m.currentReceipt, !stale) : null}
      {/* Until a fresh read after confirming lands, the list would describe the state before it. */}
      {m.state === 'EXITED' && !stale ? <TechnicianObligations refreshKey={reads} /> : null}
      {m.state === 'EXITED' ? (
        <View testID="cooperation-return" style={s.card}>
          <Text style={s.title} accessibilityRole="header">Xin quay lại</Text>
          {m.returnRequest ? <>
            <Text testID="cooperation-return-status" style={s.strong}>{returnStatusText(m.returnRequest)}</Text>
            {m.returnRequest.publicNote ? <Text style={s.text}>Lời nhắn của FixHome: {m.returnRequest.publicNote}</Text> : null}
          </> : null}
          {m.canRequestReturn ? <>
            <TextInput accessibilityLabel="Lý do muốn quay lại" placeholder={m.returnRequest?.status === 'NEEDS_INFO' ? 'Bổ sung thông tin (ít nhất 10 ký tự)' : 'Lý do muốn quay lại (ít nhất 10 ký tự)'}
              value={returnReason} onChangeText={setReturnReason} maxLength={2000} multiline editable={!busy} style={s.input} />
            <CoopButton s={s} testID="cooperation-return-submit" primary label={busy ? 'Đang gửi…' : m.returnRequest?.status === 'NEEDS_INFO' ? 'Gửi bổ sung' : 'Gửi yêu cầu quay lại'}
              disabled={busy || returnReason.trim().length < 10} onPress={() => void sendReturn()} />
          </> : null}
        </View>
      ) : null}
      {m.pastReceipts.length ? (
        <View testID="cooperation-past" style={s.card}>
          <Text style={s.title} accessibilityRole="header">Biên nhận trước đây</Text>
          {m.pastReceipts.map((r) => (
            <Pressable key={r.episodeId} testID={`cooperation-past-${r.episodeId}`} accessibilityRole="button"
              accessibilityLabel={`Xem biên nhận ${r.receiptNo}`} onPress={() => void openPast(r.episodeId)} style={s.pastRow}>
              <Text style={s.link}>{r.receiptNo} · {formatCooperationTime(r.confirmedAt)}{r.endedAt ? ` · quay lại ${formatCooperationTime(r.endedAt)}` : ''} ›</Text>
            </Pressable>
          ))}
          {pastOpen?.status === 'loading' ? <ActivityIndicator color={colors.primaryStrong} /> : null}
          {pastOpen?.status === 'error' ? <View style={s.stack}>
            <Text testID="cooperation-past-error" style={s.muted}>Chưa tải được biên nhận này.</Text>
            <CoopButton s={s} testID="cooperation-past-retry" label="Thử lại" onPress={() => void openPast(pastOpen.episodeId)} />
          </View> : null}
        </View>
      ) : null}
      {pastOpen?.status === 'ready' ? receiptCard(pastOpen.receipt, false) : null}
    </View>
  );

  const termsBlock = (t: CooperationTerms) => (
    <View testID="cooperation-terms" style={s.card}>
      {t.environmentLabel ? <Text testID="cooperation-terms-env" style={s.envLabel}>{t.environmentLabel}</Text> : null}
      <Text style={s.title} accessibilityRole="header">{t.title}</Text>
      {t.sections.map((section, i) => (
        <View key={section.title} style={s.termSection}>
          <Text style={s.strong}>{i + 1}. {section.title}</Text>
          <Text style={s.text}>{section.body}</Text>
        </View>
      ))}
      <Text style={s.muted}>Phiên bản {t.version}</Text>
    </View>
  );

  const reasonStep = () => (
    <View testID="cooperation-step-1" style={s.stack}>
      <View style={s.card}>
        <Text style={s.title} accessibilityRole="header">Dừng hợp tác · Bước 1/2</Text>
        <Text style={s.muted}>Lý do</Text>
        <View style={s.chipRow}>
          {EXIT_REASONS.map((code) => (
            <Pressable key={code} testID={`cooperation-reason-${code}`} accessibilityRole="radio" accessibilityState={{ checked: reason === code }}
              onPress={() => { if (code !== reason) dropPreview(); setReason(code); }} style={[s.chip, reason === code && s.chipActive]}>
              <Text style={[s.chipText, reason === code && s.chipTextActive]}>{EXIT_REASON_LABEL[code]}</Text>
            </Pressable>
          ))}
        </View>
        {reason === 'OTHER' ? <TextInput accessibilityLabel="Lý do khác" placeholder="Lý do (ít nhất 5 ký tự)" value={reasonText}
          onChangeText={(t) => { setReasonText(t); if (preview || busy) dropPreview(); }} maxLength={500} multiline style={s.input} /> : null}
        {reason === 'OTHER' && otherError ? <Text accessibilityLiveRegion="polite" style={{ color: colors.error }}>{otherError}</Text> : null}
        {!preview ? <CoopButton s={s} testID="cooperation-preview" primary label={busy ? 'Đang kiểm tra…' : 'Xem trước'} disabled={busy || !reason || !otherValid} onPress={() => void loadPreview()} /> : null}
      </View>
      {preview ? (
        <View testID="cooperation-preview-result" style={s.card}>
          <Text style={s.strong}>Sau khi xác nhận:</Text>
          <Text style={s.text}>• Bạn không nhận đơn hoặc lời mời mới.</Text>
          {obligationLines(preview.obligations).map((line) => <Text key={line} style={s.text}>• {line}</Text>)}
          {hasPreviewReserve(preview.reserve) ? <Text testID="cooperation-preview-reserve" style={s.text}>• {previewReserveText(preview.reserve)}</Text> : null}
          <Text testID="cooperation-preview-minimum" style={s.text}>• {MINIMUM_KEPT_LINE}.</Text>
          <Text style={s.text}>• Không mất phí, không tự trừ tiền.</Text>
        </View>
      ) : null}
      {preview ? (termsFor(preview.terms, preview.policyVersion) ? termsBlock(preview.terms!) : (
        <View testID="cooperation-term-blocked">
          <ToneNote tone="warning" icon={AlertTriangle}>
            Chưa tải được điều khoản phiên bản {preview.policyVersion}, nên chưa thể xác nhận dừng hợp tác. Vui lòng xem trước lại sau.
          </ToneNote>
        </View>
      )) : null}
      <View style={s.row}>
        <CoopButton s={s} label="Quay lại" onPress={resetExit} disabled={busy} />
        <CoopButton s={s} testID="cooperation-next" primary label="Tiếp tục" disabled={busy || !samePreview(preview)} onPress={() => { setMessage(null); setStep('confirm'); }} />
      </View>
    </View>
  );

  const terms = termsFor(preview?.terms, preview?.policyVersion);
  const confirmStep = () => (
    <View testID="cooperation-step-2" style={s.card}>
      <Text style={s.title} accessibilityRole="header">Xác nhận dừng hợp tác · Bước 2/2</Text>
      {preview ? <Text testID="cooperation-confirm-reason" style={s.text}>
        Lý do: {EXIT_REASON_LABEL[preview.reasonCode]}{preview.reasonText ? ` (${preview.reasonText})` : ''}
      </Text> : null}
      {terms ? <Text style={s.muted}>Điều khoản phiên bản {terms.version}{terms.environmentLabel ? ` · ${terms.environmentLabel}` : ''}</Text> : <View testID="cooperation-term-blocked">
        <ToneNote tone="warning" icon={AlertTriangle}>
          Chưa tải được điều khoản phiên bản {preview?.policyVersion}, nên chưa thể xác nhận dừng hợp tác. Bạn vẫn xem được trạng thái và biên nhận.
        </ToneNote>
      </View>}
      <Pressable testID="cooperation-accept-policy" accessibilityRole="checkbox" disabled={!terms}
        accessibilityState={{ checked: accepted, disabled: !terms }} onPress={() => { if (terms) setAccepted((v) => !v); }}
        style={[s.checkRow, !terms && s.disabled]}>
        <View style={[s.checkbox, accepted && s.checkboxOn]}>{accepted ? <Text style={s.checkMark}>✓</Text> : null}</View>
        <Text style={s.text}>{terms?.confirmStatement ?? 'Tôi đã đọc điều khoản và hiểu rằng tôi sẽ ngừng nhận đơn mới. Các đơn đã nhận vẫn cần hoàn thành.'}</Text>
      </Pressable>
      <View style={s.row}>
        <CoopButton s={s} testID="cooperation-back" label="Quay lại" onPress={() => { setAccepted(false); setStep('reason'); }} disabled={busy} />
        <CoopButton s={s} testID="cooperation-confirm" primary label={busy ? 'Đang gửi…' : 'Xác nhận dừng hợp tác'} disabled={busy || !accepted || !terms || !samePreview(preview)} onPress={() => void confirm()} />
      </View>
    </View>
  );

  // Until a fresh read lands, the state shown is the one the confirmation proved: stopped, with this receipt, and no
  // second exit or return request offered from older data.
  const view: CooperationMine | null = confirmed && mine && !(mine.state === 'EXITED' && mine.currentReceipt)
    ? { ...mine, state: 'EXITED', currentReceipt: confirmed, canStartExit: false, canRequestReturn: false, returnRequest: null }
    : mine;
  const stale = !!confirmed && view !== mine;

  const goBack = () => (step !== 'overview' ? resetExit() : navigation.canGoBack?.() ? navigation.goBack() : navigation.navigate('TechnicianMain'));

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <BackButton onPress={goBack} />
        <Text style={s.headerTitle} accessibilityRole="header">Hợp tác với FixHome</Text>
        <View style={{ width: 44, height: 44 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 + keyboardInset, gap: 12 }} keyboardShouldPersistTaps="handled">
        {message ? <View testID="cooperation-message"><ToneNote tone="info" icon={Info} alert>{message}</ToneNote></View> : null}
        {!mine && !loadError ? <ActivityIndicator color={colors.primaryStrong} /> : null}
        {loadError ? <View style={s.stack}>
          <ToneNote tone="danger" icon={AlertTriangle} alert>{loadError}</ToneNote>
          <CoopButton s={s} testID="cooperation-retry" label="Thử lại" onPress={() => void load()} />
        </View> : null}
        {view && step === 'overview' ? overview(view) : null}
        {confirmed && step === 'overview' ? <CoopButton s={s} testID="cooperation-reload" label="Thử lại" disabled={busy} onPress={() => void reloadAfterConfirm()} /> : null}
        {mine && step === 'reason' ? reasonStep() : null}
        {mine && step === 'confirm' ? confirmStep() : null}
      </ScrollView>
    </SafeAreaView>
  );
}

type ButtonProps = { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; testID?: string };

function CoopButton({ label, onPress, primary, disabled, testID, s }: ButtonProps & { s: ReturnType<typeof makeStyles> }) {
  return (
    <TouchableOpacity testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[primary ? s.primaryBtn : s.secondaryBtn, disabled && s.disabled]}>
      <Text style={primary ? s.primaryText : s.secondaryText}>{label}</Text>
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.text },
  stack: { gap: 12 },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 8 },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  strong: { fontSize: 15, fontWeight: '600', color: colors.text },
  text: { fontSize: 15, lineHeight: 22, color: colors.text, flexShrink: 1 },
  muted: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  row: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  chipActive: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  chipTextActive: { color: '#FFFFFF' },
  input: { minHeight: 72, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' },
  checkRow: { flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 44, paddingVertical: 6 },
  termSection: { gap: 4 },
  envLabel: { alignSelf: 'flex-start', fontSize: 13, fontWeight: '700', color: colors.tone.warning.text, backgroundColor: colors.tone.warning.bg, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  checkbox: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  checkMark: { color: '#FFFFFF', fontWeight: '700' },
  primaryBtn: { flexGrow: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryStrong, paddingHorizontal: 16 },
  primaryText: { fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
  secondaryBtn: { flexGrow: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 16 },
  secondaryText: { fontSize: 16, fontWeight: '600', color: colors.text },
  disabled: { opacity: 0.6 },
  pastRow: { minHeight: 44, justifyContent: 'center' },
  link: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: colors.primaryStrong, flexShrink: 1 },
});
