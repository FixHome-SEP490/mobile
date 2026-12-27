import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { visitDue, visitGrandTotal, visitInspectionFeeLine } from '../../../screens/customer/customer-visit';
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Clock, HandCoins, Layers, LogOut, Wallet, Wrench } from 'lucide-react-native';
import { isHistoricalOrder, ordersApi } from '../../../api/orders.api';
import { fundedCheckoutApi, NoFundedCashReservationError } from '../../../api/funded-checkout.api';
import { REPAIR_FAILURE_REASONS, visitGroupsApi, type RepairFailureReason, type VisitCheckout } from '../../../api/visit-groups.api';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLiveRefresh } from '../../../hooks/useLiveRefresh';
import { formatVnd } from '../../../utils/format';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { rememberedVisitGroup, rememberVisitDevice, useRegisterVisitDevices, visitDeviceTabName } from '../navigation/visit-device-tabs';
import { PanelRow } from '../shared/VisitPanelRow';
import { CASH_VOUCHER_UNCHECKED, INSPECTION_FEE_INVOICE_ONLY } from './technician-cash-controller';
import { useCashIntent } from '../customer/useCashIntent';
import { confirmAction } from '../../../utils/confirm-action';
import { WITHDRAW_OTHER, WITHDRAW_REASONS } from './withdraw-reasons';
import { canReportTechnicianIssue } from './technician-report';
import { captureCameraPhoto } from './camera-capture';
import type { CameraOrderAsset } from './arrival-proof-controller';
import {
  REPAIR_FAILED_CHANGED, REPAIR_FAILED_LOCKED, REPAIR_FAILED_NOTE_MAX, REPAIR_FAILED_PHOTO_MAX, REPAIR_FAILED_UNKNOWN,
  repairFailedBody, repairFailedProblem,
} from './repair-failed-form';
import {
  canDeclareVisitCash,
  nextOpenVisitDevice,
  repairFailedAllowed,
  visitCashStatus,
  visitDeviceTechnicianStatus,
} from './technician-visit';

/**
 * One visit holds up to three devices, each with its own order. This panel only moves between the
 * orders and acts on the whole visit (cash, leaving, "Không sửa được"); quotes and photos stay per order.
 * `section` limits what is shown: the hub shows devices and actions, the payment-waiting step shows the visit cash.
 */
export default function VisitTechnicianPanel({ section }: { section: 'devices' | 'cash' }) {
  const { snapshot } = useOrderSession();
  const value = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  // Only a device of a visit mounts the panel's hooks (socket, reads).
  // A cancelled order is only a summary with no visit: the body looks its visit up.
  return value && (isHistoricalOrder(value) || value.visitGroupId) ? <VisitPanelBody section={section} /> : null;
}

// The service names the device; the stored label ("Máy 1") only repeats the number the row already shows.
const deviceName = (d: { serviceName: string | null; deviceLabel: string | null }) => d.serviceName || d.deviceLabel || 'Thiết bị';

function VisitPanelBody({ section }: { section: 'devices' | 'cash' }) {
  const { key, snapshot, refresh } = useOrderSession();
  const navigation = useNavigation<any>();
  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const live = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  // A cancelled order (quote refused) is only a summary: its visit comes from what the panel remembered while the order was live.
  const order = orderValue;
  const [foundGroup, setFoundGroup] = useState<string | null>(null);
  const summaryId = !live && order ? order.id : null;
  // The server names the visit that still collects a refused quote's inspection fee: no lookup needed then.
  const feeGroup = !live && order && isHistoricalOrder(order) ? order.inspectionVisitGroupId ?? null : null;
  const groupId = live?.visitGroupId ?? (summaryId ? feeGroup ?? rememberedVisitGroup(summaryId) ?? foundGroup : null);
  // Not named nor remembered (the app was reopened): find the visit among the technician's own.
  useEffect(() => {
    if (!summaryId || feeGroup || rememberedVisitGroup(summaryId)) return;
    let alive = true;
    visitGroupsApi.getAssignedPage(1, 100).then((page) => {
      const hit = page.data.find((g) => g.items.some((i) => i.orderId === summaryId));
      if (alive && hit) setFoundGroup(hit.id);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [summaryId, feeGroup]);
  const [checkout, setCheckout] = useState<VisitCheckout | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failedOpen, setFailedOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  // The first steps (accepted, on the way) are about getting there: the visit starts folded, one tap opens it. From the repair on it is open.
  const [openChoice, setOpenChoice] = useState<boolean | null>(null);
  const generation = useRef(0);
  const switching = useRef(false);
  const registerDevices = useRegisterVisitDevices();
  // Cash first (web #184): the technician confirms the customer's request for the whole visit instead of declaring an amount.
  const cashIntent = useCashIntent('VISIT_GROUP', groupId);

  const load = useCallback(async () => {
    if (!groupId) return;
    const mine = ++generation.current;
    try {
      const next = await visitGroupsApi.getCheckout(groupId);
      if (mine === generation.current && next.visitGroupId === groupId) { setCheckout(next); setError(''); }
    } catch (e) {
      if (mine === generation.current) setError(extractApiErrorMessage(e, 'Chưa tải được các máy trong lượt. Vui lòng thử lại.'));
    }
  }, [groupId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the visit once the order says it belongs to one
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(['order:updated', 'realtime:resync'], () => { void load(); }, undefined, { pollMs: 30_000 });
  // Events of the time this device's tab was behind another one are lost: read again when it comes back to the front.
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    void load();
  }, [load]));
  const orderId = order?.id;
  useFocusEffect(useCallback(() => { if (groupId && orderId) rememberVisitDevice(groupId, orderId); }, [groupId, orderId]));

  const devices = useMemo(() => [...(checkout?.devices ?? [])].sort((a, b) => a.sequence - b.sequence).slice(0, 3), [checkout]);
  // Each device order gets its own tab in the order screen once the visit is known.
  useEffect(() => { registerDevices(devices.flatMap((d) => (d.serviceOrderId ? [d.serviceOrderId] : []))); }, [devices, registerDevices]);
  if (!groupId || !order || !key) return null;
  const resolved = devices.filter((d) => d.state !== 'open').length;
  const next = nextOpenVisitDevice(devices, order.id);
  const cash = checkout ? visitCashStatus(checkout) : null;
  const afterAction = () => { void load(); void refresh('manual'); };
  // Each device is its own tab: one switch at a time keeps the transitions from piling up.
  const goDevice = (serviceOrderId: string) => {
    if (switching.current || !navigation.isFocused()) return;
    switching.current = true;
    setTimeout(() => { switching.current = false; }, 800);
    const tab = visitDeviceTabName(serviceOrderId);
    // The tab of a device exists once the visit has been registered; if it does not yet (registered a moment ago, or the screen was
    // rebuilt), register now and go on the next tick, after the tab has been added.
    if (navigation.getParent?.()?.getState?.()?.routeNames?.includes(tab)) navigation.navigate(tab);
    else {
      registerDevices(devices.flatMap((d) => (d.serviceOrderId ? [d.serviceOrderId] : [])));
      setTimeout(() => navigation.navigate(tab), 50);
    }
  };
  const early = order.status === 'ACCEPTED' || order.status === 'EN_ROUTE';
  const open = openChoice ?? !early;

  const declareCash = async () => {
    if (!checkout || busy) return;
    // Ask the server whether the customer holds a voucher before anything is said about the amount. Only an explicit "none"
    // allows the full total; a failed lookup collects nothing.
    setBusy(true); setMessage('');
    let due = visitDue(checkout);
    let reservationId: string | null = null;
    try {
      const held = await fundedCheckoutApi.cashReservation({ kind: 'VISIT_GROUP', id: groupId });
      due = held.customerDueVnd;
      reservationId = held.voucherReservationId;
    } catch (e) {
      if (!(e instanceof NoFundedCashReservationError)) { setMessage(CASH_VOUCHER_UNCHECKED); setBusy(false); return; }
    }
    setBusy(false);
    const voucherNote = reservationId ? ' Khách đang dùng voucher nên đây là số sau khi trừ phần giảm.' : '';
    Alert.alert('Khai báo tiền mặt cả lượt?', `Bạn xác nhận đã thu ${formatVnd(due)} tiền mặt cho cả lượt.${voucherNote} Khách sẽ được hỏi xác nhận.`, [
      { text: 'Chưa', style: 'cancel' },
      {
        text: 'Đã thu đủ',
        onPress: async () => {
          setBusy(true); setMessage('');
          try {
            if (reservationId) await fundedCheckoutApi.declareCash({ kind: 'VISIT_GROUP', id: groupId }, reservationId, { declaredAmount: due });
            else await visitGroupsApi.declareCash(groupId, due);
            setMessage('Đã báo nhận tiền mặt cả lượt, chờ khách xác nhận.');
          } catch (e) {
            // The server takes no cash for an inspection fee on a cash-first visit (409): the customer pays the FixHome invoice.
            const status = Number((e as { response?: { status?: number } })?.response?.status) || 0;
            setMessage(status === 409 && checkout.inspectionFee?.status === 'due' ? INSPECTION_FEE_INVOICE_ONLY
              : extractApiErrorMessage(e, 'Chưa khai báo được tiền mặt. Vui lòng kiểm tra lại trạng thái trước khi thử lại.'));
          } finally { setBusy(false); afterAction(); }
        },
      },
    ]);
  };

  const receiveCash = () => {
    const intent = cashIntent.intent;
    if (cashIntent.busy || intent?.status !== 'pending') return;
    confirmAction({
      title: 'Xác nhận đã nhận tiền mặt cả lượt?',
      message: `Bạn xác nhận đã thực nhận ${formatVnd(intent.customerDueVnd)} tiền mặt cho cả lượt. Chỉ xác nhận khi đã nhận đủ.`,
      cancelLabel: 'Chưa',
      confirmLabel: 'Đã nhận đủ',
      onConfirm: () => { void cashIntent.receive().then((done) => { if (done) afterAction(); }); },
    });
  };

  const withdraw = async () => {
    const reason = withdrawReason.trim();
    if (!reason) return;
    setBusy(true); setMessage('');
    try {
      await visitGroupsApi.withdraw(groupId, reason);
      setWithdrawOpen(false);
      navigation.navigate('TechnicianMain');
    } catch (e) {
      setWithdrawOpen(false);
      setMessage(extractApiErrorMessage(e, 'Chưa rút khỏi lượt được. Vui lòng thử lại.'));
      setBusy(false);
    }
  };

  if (section === 'cash') {
    // An order no longer held (the quote was refused) collects only the visit's due inspection fee.
    if (!live && checkout?.inspectionFee?.status !== 'due') return null;
    const feeLine = visitInspectionFeeLine(checkout?.inspectionFee);
    const state = checkout ? cash : null;
    // Only the inspection fee is left on a cash-first visit: no cash request exists for it, the customer pays the FixHome invoice.
    const feeInvoiceOnly = !live && checkout?.inspectionFee?.status === 'due' && cashIntent.cashFirst;
    const status = !checkout ? { Icon: Clock, label: error || 'Đang tải…', sub: undefined as string | undefined }
      : state === 'paid' ? { Icon: CheckCircle2, label: 'Khách đã thanh toán cả lượt', sub: undefined }
      : state === 'pending_cash' ? { Icon: Clock, label: 'Chờ khách xác nhận tiền mặt', sub: undefined }
      : state === 'zero_due' ? { Icon: CheckCircle2, label: 'Không phát sinh khoản cần thanh toán', sub: undefined }
      : state === 'waiting' ? { Icon: Clock, label: 'Chờ các máy khác trong lượt', sub: 'Khách trả tiền một lần khi mọi thiết bị đã có kết quả.' }
      : feeInvoiceOnly && state === 'ready' ? { Icon: Clock, label: INSPECTION_FEE_INVOICE_ONLY, sub: 'Không nhận tiền mặt cho phí kiểm tra của lượt này.' }
      : cashIntent.readFailed && state === 'ready' ? { Icon: Clock, label: 'Chưa kiểm tra được trạng thái tiền mặt', sub: 'Kiểm tra kết nối rồi bấm Kiểm tra lại.' }
      : cashIntent.capability === null && state === 'ready' ? { Icon: Clock, label: 'Đang kiểm tra trạng thái tiền mặt…', sub: 'Chưa khai báo khi chưa xác nhận được yêu cầu của khách.' }
      : cashIntent.cashFirst && state === 'ready' && cashIntent.intent?.status === 'pending' ? { Icon: HandCoins, label: `Khách cần trả ${formatVnd(cashIntent.intent.customerDueVnd)} tiền mặt`, sub: 'Chỉ xác nhận sau khi đã nhận đủ tiền.' }
      : cashIntent.cashFirst && state === 'ready' && cashIntent.intent?.status === 'received' ? { Icon: Clock, label: 'Đã báo nhận tiền mặt', sub: `Hệ thống ghi nhận ${formatVnd(cashIntent.intent.customerDueVnd)}. Đang chờ trạng thái thanh toán cập nhật.` }
      : cashIntent.cashFirst && state === 'ready' ? { Icon: Clock, label: 'Chờ khách tạo yêu cầu tiền mặt', sub: 'Chỉ nhận tiền sau khi khách gửi yêu cầu trên ứng dụng.' }
      : { Icon: Clock, label: 'Chờ khách thanh toán', sub: 'Khách thanh toán một lần cho cả lượt.' };
    return (
      <View testID="visit-cash-panel" style={styles.wrap}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Thu tiền cả lượt</Text>
        <View style={styles.card}>
          {checkout && (
            <PanelRow testID="visit-cash-total" Icon={Wallet} readOnly label="Tổng cả lượt"
              sub={state === 'waiting' ? 'Chờ kết quả các máy' : formatVnd(visitGrandTotal(checkout))} />
          )}
          {!!checkout?.guaranteeAppliedVnd && state !== 'waiting' && (
            <View testID="visit-cash-guarantee" style={styles.divider}>
              <Text style={styles.note}>{[
                `Đã trừ khoản đảm bảo: -${formatVnd(checkout.guaranteeAppliedVnd)}`,
                // A cash request already carries the server's amount to collect (a voucher may lower it further).
                checkout.paid ? '' : `Còn phải thu: ${formatVnd(cashIntent.cashFirst && cashIntent.intent && cashIntent.intent.status !== 'cancelled' ? cashIntent.intent.customerDueVnd : visitDue(checkout))}`,
              ].filter(Boolean).join('\n')}</Text>
            </View>
          )}
          {!!feeLine && (
            <View style={styles.divider}>
              <Text testID="visit-cash-inspection-fee" style={styles.note}>{feeLine}</Text>
            </View>
          )}
          <View style={checkout ? styles.divider : undefined}>
            <PanelRow testID="visit-cash-status" Icon={status.Icon} readOnly label={status.label} sub={status.sub} />
          </View>
          {checkout && canDeclareVisitCash(checkout) && cashIntent.capability !== null && !cashIntent.cashFirst && (
            <View style={styles.divider}>
              <PanelRow testID="visit-declare-cash" Icon={HandCoins} label="Khai báo đã thu tiền mặt cả lượt" disabled={busy} chevron onPress={declareCash} />
            </View>
          )}
          {checkout && canDeclareVisitCash(checkout) && cashIntent.cashFirst && !feeInvoiceOnly && cashIntent.intent?.status === 'pending' && (
            <View style={styles.divider}>
              <PanelRow testID="visit-receive-cash" Icon={HandCoins} label="Xác nhận đã nhận tiền mặt" disabled={busy || cashIntent.busy} chevron onPress={receiveCash} />
            </View>
          )}
          {/* A failed read (the visit or the cash request) gets the same retry; the 30-second poll alone left no button. */}
          {((checkout && cashIntent.cashFirst && cashIntent.intent?.status !== 'received') || (cashIntent.readFailed && state === 'ready') || (!checkout && !!error)) && (
            <View style={styles.divider}>
              <PanelRow testID="visit-cash-recheck" Icon={Clock} label="Kiểm tra lại" disabled={busy || cashIntent.busy} chevron onPress={() => { void cashIntent.refresh(); void load(); }} />
            </View>
          )}
          {!!cashIntent.error && <Text accessibilityRole="alert" style={styles.note}>{cashIntent.error}</Text>}
          {!!message && <Text accessibilityRole="alert" style={styles.note}>{message}</Text>}
        </View>
      </View>
    );
  }

  const rows: React.ReactNode[] = [];
  devices.forEach((d) => {
    const active = d.serviceOrderId === order.id;
    const status = visitDeviceTechnicianStatus(d.state);
    rows.push(
      <PanelRow
        key={d.bookingId}
        testID={`tech-visit-device-${d.sequence}`}
        Icon={Wrench}
        label={`Máy ${d.sequence} · ${deviceName(d)}`}
        sub={d.serviceOrderId ? status : 'Chưa có công việc'}
        badge={active ? 'Đang xem' : undefined}
        selected={active}
        disabled={active || !d.serviceOrderId}
        chevron={!active && !!d.serviceOrderId}
        accessibilityLabel={`Máy ${d.sequence}: ${deviceName(d)}, ${status}`}
        onPress={() => d.serviceOrderId && goDevice(d.serviceOrderId)}
      />,
    );
  });
  if (next) {
    rows.push(<PanelRow key="next" testID="visit-next-device" Icon={ArrowRight} label={`Xử lý tiếp: Máy ${next.sequence}`} chevron onPress={() => goDevice(next.serviceOrderId!)} />);
  }
  if (live && canReportTechnicianIssue(live)) {
    rows.push(<PanelRow key="report" testID="visit-cannot-continue" Icon={AlertTriangle} label="Báo cáo vấn đề sửa chữa" disabled={busy} chevron onPress={() => navigation.navigate('CannotContinue')} />);
  }
  if (live && repairFailedAllowed(live)) {
    rows.push(<PanelRow key="failed" testID="visit-repair-failed" Icon={AlertTriangle} label="Không sửa được" disabled={busy} chevron onPress={() => setFailedOpen(true)} />);
  }
  // Same rule as the server and the web: only before arrival (accepted, or on the way and not yet checked in).
  if (live && ['ACCEPTED', 'EN_ROUTE'].includes(live.status) && live.arrivalVerified === false) {
    rows.push(<PanelRow key="withdraw" testID="visit-withdraw" Icon={LogOut} label="Rút khỏi cả lượt" danger disabled={busy} onPress={() => { setWithdrawReason(''); setWithdrawOpen(true); }} />);
  }

  return (
    <View testID="visit-device-panel" style={styles.wrap}>
      <View style={styles.card}>
        <PanelRow
          testID="visit-panel-toggle"
          Icon={Layers}
          label={`Thiết bị trong lượt${devices.length ? ` (${devices.length})` : ''}`}
          sub={devices.length > 0 ? `Đã có kết quả ${resolved}/${devices.length} máy` : undefined}
          subTestID="visit-progress"
          accessibilityLabel={`Thiết bị trong lượt, ${open ? 'đang mở' : 'đang thu gọn'}`}
          expanded={open}
          toggle={open ? ChevronUp : ChevronDown}
          onPress={() => setOpenChoice(!open)}
        />
        {open && (
          <>
            {!!error && <Text accessibilityRole="alert" style={styles.note}>{error}</Text>}
            {rows.map((row) => <View key={(row as React.ReactElement).key} style={styles.divider}>{row}</View>)}
            {!!message && <Text accessibilityRole="alert" style={styles.note}>{message}</Text>}
          </>
        )}
      </View>
      <Modal visible={withdrawOpen} transparent animationType="slide" onRequestClose={() => { if (!busy) setWithdrawOpen(false); }}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text accessibilityRole="header" style={styles.title}>Rút khỏi cả lượt sửa?</Text>
            <Text style={styles.hint}>Bạn rời tất cả thiết bị trong lượt, các đơn quay lại bước tìm thợ. Rút lúc này sẽ bị trừ điểm uy tín. Chọn hoặc nhập lý do:</Text>
            <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }}>
              {WITHDRAW_REASONS.map((r) => (
                <Pressable key={r} accessibilityRole="radio" accessibilityState={{ selected: withdrawReason === r }} onPress={() => setWithdrawReason(r)}
                  style={[styles.device, withdrawReason === r && styles.deviceActive]}>
                  <Text style={styles.deviceTitle}>{r}</Text>
                </Pressable>
              ))}
              <TextInput accessibilityLabel={WITHDRAW_OTHER} value={WITHDRAW_REASONS.some((r) => r === withdrawReason) ? '' : withdrawReason} onChangeText={setWithdrawReason}
                maxLength={2000} multiline placeholder={`${WITHDRAW_OTHER} (tự nhập)`} placeholderTextColor={colors.muted} style={styles.input} />
            </ScrollView>
            <View style={styles.row}>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => setWithdrawOpen(false)} style={[styles.secondary, { flex: 1 }]}><Text style={styles.secondaryText}>Giữ lại</Text></Pressable>
              <Pressable testID="visit-withdraw-confirm" accessibilityRole="button" disabled={busy || !withdrawReason.trim()} onPress={() => void withdraw()} style={[styles.primary, { flex: 1 }, (busy || !withdrawReason.trim()) && styles.disabled]}>
                {busy ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.primaryText}>Rút khỏi lượt</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <RepairFailedSheet
        visible={failedOpen}
        orderId={order.id}
        onClose={() => setFailedOpen(false)}
        onDone={() => { setFailedOpen(false); setMessage('Đã ghi nhận kết quả không sửa được. Máy này không tính tiền, quản lý sẽ kiểm tra.'); afterAction(); }}
      />
    </View>
  );
}

function RepairFailedSheet({ visible, orderId, onClose, onDone }: {
  visible: boolean; orderId: string; onClose: () => void; onDone: () => void;
}) {
  const [reason, setReason] = useState<RepairFailureReason>('beyond_repair');
  const [note, setNote] = useState('');
  const [assets, setAssets] = useState<CameraOrderAsset[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A photo already uploaded keeps its evidence id; a body that got no answer is kept so the retry is the same report.
  const uploaded = useRef<Record<string, string>>({});
  const pending = useRef<string | null>(null);
  // Mirrors `pending` for the button label (a ref is not read while rendering).
  const [awaiting, setAwaiting] = useState(false);
  const problem = repairFailedProblem({ photoCount: assets.length });
  const capture = async () => {
    if (busy || assets.length >= REPAIR_FAILED_PHOTO_MAX) return;
    const result = await captureCameraPhoto();
    if (!result.ok) { if (result.reason !== 'cancelled') setError(result.message); return; }
    setError('');
    setAssets((list) => [...list, result.asset]);
  };
  const submit = async () => {
    if (busy) return;
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      const ids: string[] = [];
      for (const asset of assets) {
        uploaded.current[asset.uri] ??= (await ordersApi.uploadEvidenceAdditional(orderId, { uri: asset.uri, name: asset.name, type: asset.type })).id;
        ids.push(uploaded.current[asset.uri]);
      }
      const body = repairFailedBody({ reason, note, photoEvidenceIds: ids });
      const sent = JSON.stringify(body);
      if (pending.current && pending.current !== sent) { setError(REPAIR_FAILED_LOCKED); return; }
      // No answer last time: the report may be saved. A cancelled order means it was; otherwise send the very same report again.
      if (pending.current) {
        const current = await ordersApi.getOrder(orderId).catch(() => null);
        if (current && String(current.status).toUpperCase() === 'CANCELLED') { pending.current = null; setAwaiting(false); onDone(); return; }
      }
      await ordersApi.reportRepairFailed(orderId, body);
      pending.current = null;
      setAwaiting(false);
      onDone();
    } catch (e) {
      const status = (e as { response?: { status?: number } } | null)?.response?.status;
      const unknown = status === undefined || status === 408 || status >= 500;
      if (unknown) {
        pending.current = JSON.stringify(repairFailedBody({ reason, note, photoEvidenceIds: assets.map((a) => uploaded.current[a.uri]).filter(Boolean) }));
        setAwaiting(true);
        setError(REPAIR_FAILED_UNKNOWN);
      } else setError(status === 409 ? REPAIR_FAILED_CHANGED : extractApiErrorMessage(e, 'Chưa báo được. Vui lòng kiểm tra lại trạng thái đơn trước khi thử lại.'));
    } finally { setBusy(false); }
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text accessibilityRole="header" style={styles.title}>Không sửa được máy này</Text>
          <Text style={styles.hint}>Máy này không tính tiền và bạn không bị trừ điểm. Chọn lý do:</Text>
          <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }}>
            {REPAIR_FAILURE_REASONS.map((r) => (
              <Pressable key={r.code} testID={`repair-failed-${r.code}`} accessibilityRole="radio" accessibilityState={{ selected: reason === r.code }} onPress={() => setReason(r.code)}
                style={[styles.device, reason === r.code && styles.deviceActive]}>
                <Text style={styles.deviceTitle}>{r.label}</Text>
              </Pressable>
            ))}
            <TextInput accessibilityLabel="Ghi thêm" value={note} onChangeText={setNote} maxLength={REPAIR_FAILED_NOTE_MAX} multiline placeholder="Ghi thêm (không bắt buộc)"
              placeholderTextColor={colors.muted} style={styles.input} />
            <Text style={styles.hint}>{`Ảnh chứng cứ (không bắt buộc, tối đa ${REPAIR_FAILED_PHOTO_MAX})`}</Text>
            <View style={styles.row}>
              {assets.map((asset, i) => (
                <Pressable key={asset.uri} testID={`repair-failed-photo-${i}`} accessibilityRole="button" accessibilityLabel={`Xóa ảnh ${i + 1}`} disabled={busy}
                  onPress={() => setAssets((list) => list.filter((_, idx) => idx !== i))}>
                  <Image source={{ uri: asset.uri }} accessibilityIgnoresInvertColors style={{ width: 64, height: 64, borderRadius: 10 }} />
                </Pressable>
              ))}
              {assets.length < REPAIR_FAILED_PHOTO_MAX && (
                <Pressable testID="repair-failed-capture" accessibilityRole="button" accessibilityLabel="Chụp ảnh chứng cứ" disabled={busy} onPress={() => void capture()} style={[styles.pill, { flex: 0, minWidth: 96 }]}>
                  <Text style={styles.deviceTitle}>Chụp ảnh</Text>
                </Pressable>
              )}
            </View>
          </ScrollView>
          {!!error && <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text }}>{error}</Text>}
          <View style={styles.row}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={[styles.secondary, { flex: 1 }]}><Text style={styles.secondaryText}>Quay lại</Text></Pressable>
            <Pressable testID="repair-failed-confirm" accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={[styles.primary, { flex: 1 }, busy && styles.disabled]}>
              {busy ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.primaryText}>{awaiting ? 'Kiểm tra kết quả' : 'Xác nhận không sửa được'}</Text>}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  sectionTitle: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '600', marginTop: spacing.sm },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  note: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  cashCard: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '600' },
  hint: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  device: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.sm, gap: 2, minHeight: 48, justifyContent: 'center' },
  deviceActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  deviceTitle: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  status: { color: colors.primaryStrong, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  pill: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: spacing.md, minHeight: 44, justifyContent: 'center', flex: 1, alignItems: 'center' },
  primary: { minHeight: 48, borderRadius: 14, backgroundColor: colors.primaryStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  primaryText: { color: colors.surface, fontSize: 14, fontWeight: '600' },
  secondary: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  secondaryText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  input: { minHeight: 64, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.sm, color: colors.text },
});
