import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianCompletion } from './useTechnicianCompletion';
import { getOrderCapabilities } from '../domain/order-capabilities';
import { isExpiredCost } from '../domain/order-task-resolver';
import { isCostUnderReview } from '../domain/extra-cost-dispute';
import { sameOrderSession } from '../domain/order-session.types';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { backFromFlow } from '../navigation/resume-order';
import { formatVnd } from '../../../utils/format';

/**
 * T14 — completion request. Scope, explicit note (<=2000), known blockers
 * prevent sending; missing effective minimum may still ask the server with
 * own AFTER. Never claims enough images and never auto-completes.
 */
const UNREADABLE_RETRY_MS = 8000;

export default function CompletionRequestScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const { controller, state } = useTechnicianCompletion();
  const navigation = useNavigation<any>();
  useLoadUnloadedResources(snapshot, ['evidence', 'quotations', 'extras', 'parts', 'invoice'], loadResource);

  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [draftOwner, setDraftOwner] = useState(key);
  if (!(draftOwner === key || (!!key && !!draftOwner && sameOrderSession(draftOwner, key)))) {
    setDraftOwner(key);
    setNote('');
    setConfirming(false);
  }

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const assignmentValid = !!order && !!key && order.technician?.id === key.userId && order.id === key.serviceOrderId;
  const current = !!key && !!order && snapshot?.access === 'current' && sameOrderSession(snapshot.key, key)
    && key.role === 'technician' && assignmentValid && order.status === 'UNDER_REPAIR' && !order.completionRequestedAt;
  const refreshing = snapshot?.order.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;
  // A failed or running read (offline, timeout) says nothing about the order: it is not "no longer yours". Say so, keep the
  // note, and read again every few seconds (this app has no network listener) until the order answers.
  const orderUnreadable = snapshot?.access === 'current' && snapshot.order.status === 'error';
  useEffect(() => {
    if (!orderUnreadable || !key) return;
    const timer = setInterval(() => { void refresh('focus'); }, UNREADABLE_RETRY_MS);
    return () => clearInterval(timer);
  }, [orderUnreadable, key, refresh]);

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const unknown = state.phase === 'unknown' || (!!key && !!snapshot?.pendingIntent);
  const frozen = busy || unknown;
  const capabilities = snapshot ? getOrderCapabilities({ ...snapshot, pendingIntent: false }) : null;
  const evidence = snapshot?.resources.evidence.status === 'ready'
    ? snapshot.resources.evidence.data.filter(e => e.serviceOrderId === key?.serviceOrderId && e.uploaderId === key?.userId && e.type === 'AFTER')
    : null;
  const sentQuotes = snapshot?.resources.quotations.status === 'ready'
    ? snapshot.resources.quotations.data.filter(q => String(q.status).toUpperCase() === 'SENT')
    : null;
  const pendingExtras = snapshot?.resources.extras.status === 'ready'
    ? snapshot.resources.extras.data.filter(e => String(e.status).toUpperCase() === 'PENDING_APPROVAL' && e.serviceOrderId === key?.serviceOrderId && !isExpiredCost(e))
    : null;
  const openParts = snapshot?.resources.parts.status === 'ready'
    ? snapshot.resources.parts.data.filter(p => p.status === 'approved')
    : [];
  // What the invoice will bill: installed parts the technician declared (not the ones marked unused, nor warranty replacements).
  const billedParts = snapshot?.resources.parts.status === 'ready'
    ? snapshot.resources.parts.data.filter(p => p.status === 'installed' && !p.warrantyClaimId && p.billed !== false)
    : [];
  const partPrice = (p: (typeof billedParts)[number]) => (p.source === 'customer_supplied' || !Number.isFinite(p.referencePriceVnd) ? 0 : p.referencePriceVnd);
  const partsSum = billedParts.reduce((sum, p) => sum + partPrice(p), 0);
  // #421: the payout estimate comes with the order read, the parts list with its own read. When the parts change the
  // estimate is stale until the order is read again, so it is hidden ("Đang cập nhật") and the order is reloaded once.
  const rawPreview = order?.technicianNetPreview ?? null;
  // A fixed-price order has no labour total until its invoice: the package price is its labour (server's own estimate first,
  // else price × quantity). An older server sent an estimate built on 0 labour for such an order: it is not shown.
  const orderLabor = Number(order?.laborTotal);
  const fixedLabor = String(order?.pricingMode ?? '').toUpperCase() === 'FIXED_PRICE' && Number.isFinite(Number(order?.fixedUnitPrice)) && Number(order?.fixedUnitPrice) > 0
    ? Number(order?.fixedUnitPrice) * Math.max(1, Number(order?.quantity) || 1) : 0;
  const previewLabor = typeof rawPreview?.laborTotal === 'number' && Number.isFinite(rawPreview.laborTotal) ? rawPreview.laborTotal : null;
  const laborSum = Number.isFinite(orderLabor) && orderLabor > 0 ? orderLabor
    : fixedLabor > 0 ? (previewLabor !== null && previewLabor > 0 ? previewLabor : fixedLabor)
      : Number.isFinite(orderLabor) ? orderLabor : 0;
  const preview = rawPreview && !(fixedLabor > 0 && previewLabor === 0) ? rawPreview : null;
  const partsSignature = snapshot?.resources.parts.status === 'ready' ? billedParts.map(p => `${p.id}:${partPrice(p)}`).join('|') : null;
  const previewStale = !!preview && (
    (typeof preview.partsTotal === 'number' && preview.partsTotal !== partsSum)
    || (typeof preview.laborTotal === 'number' && preview.laborTotal !== laborSum)
  );
  const seenPartsSignature = useRef<string | null>(null);
  // The order read the parts change happened after; a newer read clears it (derived, no effect).
  const orderReadVersion = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const [partsChangedAtRead, setPartsChangedAtRead] = useState<{ read: typeof orderReadVersion } | null>(null);
  const partsChangedSinceRead = partsChangedAtRead !== null && partsChangedAtRead.read === orderReadVersion;
  useEffect(() => {
    if (partsSignature === null) return;
    const previous = seenPartsSignature.current;
    seenPartsSignature.current = partsSignature;
    if (previous === null || previous === partsSignature) return;
    setPartsChangedAtRead({ read: orderReadVersion });
    void refresh('parts-changed');
  }, [partsSignature, refresh, orderReadVersion]);
  const staleRefreshFor = useRef<string | null>(null);
  useEffect(() => {
    if (!previewStale || partsSignature === null || staleRefreshFor.current === partsSignature) return;
    staleRefreshFor.current = partsSignature;
    void refresh('parts-changed');
  }, [previewStale, partsSignature, refresh]);
  const netUnsure = previewStale || partsChangedSinceRead;
  const afterMinimum = snapshot?.proofPolicy?.afterMinimum;
  const afterTooFew = evidence !== null && typeof afterMinimum === 'number' && Number.isInteger(afterMinimum) && afterMinimum > 0 && evidence.length < afterMinimum;
  const knownBlockers: string[] = [];
  if (sentQuotes && sentQuotes.length) knownBlockers.push(`${sentQuotes.length} báo giá đang chờ khách duyệt.`);
  const reviewedExtras = pendingExtras?.filter(isCostUnderReview).length ?? 0;
  if (pendingExtras && pendingExtras.length > reviewedExtras) knownBlockers.push(`${pendingExtras.length - reviewedExtras} chi phí phát sinh đang chờ khách duyệt.`);
  if (reviewedExtras) knownBlockers.push(`${reviewedExtras} chi phí phát sinh đang được FixHome xem xét.`);
  for (const part of openParts) {
    knownBlockers.push(`Linh kiện ${part.name} chưa hoàn tất hồ sơ.`);
  }
  if (afterTooFew) {
    knownBlockers.push('Ảnh sau sửa chữa chưa đạt điều kiện gửi bàn giao.');
  } else if (capabilities && !capabilities.canRequestCompletion && !capabilities.canAttemptRequestCompletion && openParts.length === 0 && !sentQuotes?.length && !pendingExtras?.length) {
    knownBlockers.push('Chưa đủ điều kiện gửi bàn giao.');
  }
  const noteTooLong = note.trim().length > 2000;
  const sheetValid = current && confirming && state.confirmation !== null
    && state.confirmation.operation === 'request-completion' && !frozen;
  const canSend = current && !frozen && knownBlockers.length === 0 && !noteTooLong;

  const openConfirm = () => {
    if (!canSend || !key) return;
    setConfirming(true);
    void controller.requestCompletion(note.trim());
  };

  const cancelConfirm = () => {
    controller.cancelConfirmation();
    setConfirming(false);
  };

  const submitConfirm = () => {
    if (!sheetValid || busy) return;
    setConfirming(false);
    void controller.submitConfirmation().then(() => { if (controller.getState().phase === 'resolved') navigation.navigate('OrderTask'); });
  };

  if (orderUnreadable || (refreshing && !order && snapshot?.access === 'current')) {
    return (
      <TaskScreenShell
        title="Bàn giao và yêu cầu thanh toán"
        onBack={() => backFromFlow(navigation)}
        primary={orderUnreadable ? { label: 'Thử lại', testID: 'completion-retry-read', disabled: !canRefresh, onPress: () => { if (canRefresh) void refresh('manual'); } } : undefined}
      >
        {orderUnreadable
          ? <ReadOnlyNotice tone="error">Mạng chập chờn nên chưa tải được đơn. Ứng dụng sẽ tự tải lại khi có mạng, nội dung bạn đã nhập vẫn được giữ.</ReadOnlyNotice>
          : <ReadOnlyNotice>Đang tải đơn…</ReadOnlyNotice>}
      </TaskScreenShell>
    );
  }

  if (!current || !order) {
    return (
      <TaskScreenShell title="Bàn giao và yêu cầu thanh toán" onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>Bàn giao chỉ thực hiện trên đơn đang sửa chữa thuộc về bạn và chưa có yêu cầu bàn giao.</ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Bàn giao và yêu cầu thanh toán"
      stage={3}
      onBack={() => {
        if (sheetValid) cancelConfirm();
        else backFromFlow(navigation);
      }}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh || busy,
        onPress: () => { if (canRefresh && !busy) void refresh('manual'); },
      }}
      primary={
        unknown
          ? { label: 'Kiểm tra lại', testID: 'completion-verify', disabled: busy,
              onPress: () => { if (!busy) void controller.verify(); } }
          : sheetValid
            ? { label: 'Xác nhận gửi bàn giao', testID: 'completion-confirm-submit', disabled: busy,
                accessibilityHint: 'Gửi yêu cầu bàn giao và yêu cầu thanh toán cho đơn này', onPress: submitConfirm }
            : { label: 'Xem lại và gửi bàn giao', testID: 'completion-open-sheet', disabled: !canSend, onPress: openConfirm }
      }
    >
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <DetailRow label="Mã đơn" value={order.code} />
        <DetailRow label="Dịch vụ" value={order.serviceName} />
        <DetailRow
          label="Ảnh sau sửa chữa của bạn"
          value={evidence === null ? 'Đang tải…' : `${evidence.length} ảnh`}
        />
      </View>
      <View testID="completion-bill" style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <DetailRow label="Tiền công" value={formatVnd(laborSum)} />
        {billedParts.map(p => (
          <DetailRow key={p.id} label={`${p.name} × ${p.quantity}`} value={p.source === 'customer_supplied' ? 'Khách có sẵn' : formatVnd(partPrice(p))} />
        ))}
        <DetailRow label="Khách thanh toán" value={formatVnd(laborSum + partsSum)} />
        {preview ? <>
          <DetailRow label="Phí dịch vụ (trên tiền công)" value={`- ${formatVnd(preview.commissionAmount)}`} />
          {preview.partsWarrantyOpsFee > 0 ? <DetailRow label="Phí linh kiện (trên tiền linh kiện)" value={`- ${formatVnd(preview.partsWarrantyOpsFee)}`} /> : null}
          {/* PO 30/12/2026 (d): before the invoice the figures follow today's rates, so they are an estimate. */}
          <DetailRow label={preview.estimate === false ? 'Bạn nhận' : 'Bạn nhận (ước tính)'} value={netUnsure ? 'Đang cập nhật…' : formatVnd(preview.net)} />
          {preview.estimate === false ? null : (
            <Text testID="completion-net-estimate" style={{ color: colors.textSecondary, fontSize: 13, paddingBottom: spacing.sm }}>
              Tính theo mức phí hiện tại. Số chính thức chốt trên hóa đơn khi bạn gửi bàn giao.
            </Text>
          )}
        </> : null}
      </View>
      <ReadOnlyNotice>
        {billedParts.length
          ? 'Khách sẽ kiểm tra danh sách linh kiện này khi nhận bàn giao và có thể yêu cầu bạn cập nhật nếu thiếu hoặc sai.'
          : 'Chưa có linh kiện nào được ghi nhận là đã lắp. Linh kiện không khai báo thì FixHome chỉ chịu trách nhiệm tiền công và khách không phải trả thêm.'}
      </ReadOnlyNotice>
      {order.handoverUpdateRequestedAt ? (
        <ReadOnlyNotice>
          {`Khách yêu cầu cập nhật linh kiện: ${order.handoverUpdateNote ?? ''}
Hãy sửa hồ sơ linh kiện hoặc gửi phát sinh linh kiện, rồi gửi bàn giao lại. Hóa đơn sẽ được tính lại theo danh sách mới.`}
        </ReadOnlyNotice>
      ) : null}
      {knownBlockers.length ? (
        <ReadOnlyNotice>
          {`Chưa thể bàn giao:\n${knownBlockers.map((b) => `• ${b}`).join('\n')}`}
        </ReadOnlyNotice>
      ) : null}
      {unknown ? (
        <ReadOnlyNotice>Có thao tác chưa rõ kết quả. Bạn không thể gửi bàn giao mới; hãy kiểm tra lại từ máy chủ trước.</ReadOnlyNotice>
      ) : null}
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: spacing.md, gap: 8 }}>
        <Text accessibilityRole="none" style={{ color: colors.textSecondary, fontSize: 13 }}>
          Ghi chú bàn giao (không bắt buộc, tối đa 2.000 ký tự)
        </Text>
        <TextInput
          testID="completion-note"
          accessibilityLabel="Ghi chú bàn giao"
          editable={!frozen}
          multiline
          value={note}
          onChangeText={setNote}
          placeholder="Mô tả công việc đã hoàn tất"
          placeholderTextColor={colors.muted}
          style={{ borderWidth: 1, borderColor: noteTooLong ? colors.error : colors.border, borderRadius: 8, minHeight: 96, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 16, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' }}
        />
        {noteTooLong ? <Text style={{ color: colors.error, fontSize: 14 }}>Ghi chú bàn giao tối đa 2.000 ký tự.</Text> : null}
      </View>
      {sheetValid ? (
        <View style={{ backgroundColor: colors.tone.warning.bg, borderColor: colors.tone.warning.fg, borderWidth: 1, borderRadius: 12, padding: spacing.md }} testID="completion-confirm-sheet">
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.tone.warning.text }}>Xác nhận gửi bàn giao</Text>
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
            Gửi bàn giao và yêu cầu thanh toán cho đơn {order.code}. Khách hàng sẽ thấy hóa đơn để thanh toán; đơn chưa hoàn thành ở bước này.
          </Text>
        </View>
      ) : null}
      {state.message && state.phase !== 'unknown' ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
    </TaskScreenShell>
  );
}
