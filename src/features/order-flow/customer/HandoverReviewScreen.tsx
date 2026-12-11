import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder, ordersApi } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { hasCompletionRequest } from './payment-facts';
import { handoverSeenKey, markHandoverSeen } from './handover-seen';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { M6InvoiceSummary } from '../shared/M6InvoiceSummary';
import VisitDevicesSummary from '../shared/VisitDevicesSummary';
import { VISIT_DEVICE_STATE_LABEL } from '../../../screens/customer/customer-visit';
import { HubSection, type HubLink } from '../shared/TechnicianOrderHub';
import { InstalledPartsList } from '../shared/InstalledPartsList';
import { Camera, CheckCircle2, Info, ReceiptText } from 'lucide-react-native';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { vnDateTimeString } from '../../../utils/vn-time';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';

/**
 * C08 — handover review. Shows actual AFTER, completion note, approved scope
 * and invoice links. Navigation-only continue; no acceptance mutation.
 */
const LINKS: HubLink[] = [
  { screen: 'EvidenceGallery', label: 'Ảnh bàn giao', Icon: Camera },
  { screen: 'OrderInformation', label: 'Thông tin đơn', Icon: Info },
  { screen: 'InvoiceDetail', label: 'Chi tiết hóa đơn', Icon: ReceiptText },
];

export default function HandoverReviewScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  useLoadUnloadedResources(snapshot, ['evidence', 'invoice', 'cash', 'parts'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && snapshot.key.userId === key.userId
    && snapshot.key.serviceOrderId === key.serviceOrderId && key.role === 'customer'
    && order.id === key.serviceOrderId && hasCompletionRequest(order);
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.invoice.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;
  const evidence = snapshot?.resources.evidence.status === 'ready'
    ? snapshot.resources.evidence.data.filter(e => e.serviceOrderId === key?.serviceOrderId && e.type === 'AFTER')
    : null;
  const installedParts = snapshot?.resources.parts.status === 'ready'
    ? snapshot.resources.parts.data.filter(p => p.status === 'installed')
    : [];
  const defaultPaidVnd = order?.partRecord?.customerReportedPaidVnd
    ?? order?.partRecord?.installedReferenceTotalVnd
    ?? installedParts.reduce((sum, p) => sum + (Number.isFinite(p.referencePriceVnd) ? p.referencePriceVnd : 0), 0);
  const [paidDraft, setPaidDraft] = useState<{ orderId: string; text: string } | null>(null);
  const [paidSaving, setPaidSaving] = useState(false);
  const [paidSaved, setPaidSaved] = useState(false);
  const [paidError, setPaidError] = useState<string | null>(null);
  const paidText = paidDraft && paidDraft.orderId === order?.id ? paidDraft.text : String(defaultPaidVnd);

  const submitCustomerPaid = async () => {
    if (!order || paidSaving) return;
    const digits = paidText.trim();
    if (!/^\d+$/.test(digits)) {
      setPaidError('Vui lòng nhập số tiền hợp lệ (đ).');
      return;
    }
    setPaidError(null);
    setPaidSaving(true);
    setPaidSaved(false);
    try {
      await ordersApi.reportCustomerPartsPaid(order.id, Number(digits));
      setPaidSaved(true);
    } catch (err) {
      setPaidError(extractApiErrorMessage(err, 'Không thể ghi nhận số tiền linh kiện. Vui lòng thử lại.'));
    } finally {
      setPaidSaving(false);
    }
  };
  const invoice = snapshot?.resources.invoice.status === 'ready' ? snapshot.resources.invoice.data : null;
  const invoiceReady = !!invoice;
  const revoked = !current;
  // A device of a multi-device visit is paid together with the others, from the visit.
  const visitGroupId = order?.visitGroupId ?? null;

  if (!current || !order) {
    return (
      <TaskScreenShell title="Bàn giao" onBack={() => navigation.goBack()}>
        <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Thông tin bàn giao không được tải cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Bàn giao"
      stage={4}
      onBack={() => navigation.goBack()}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh,
        onPress: () => { if (canRefresh) void refresh('manual'); },
      }}
      primary={visitGroupId
        ? {
          label: 'Thanh toán',
          testID: 'visit-payment-open',
          disabled: revoked,
          accessibilityHint: 'Mở lượt sửa nhiều thiết bị để thanh toán một lần cho cả lượt',
          onPress: () => { if (!revoked) navigation.navigate('CustomerVisit', { visitGroupId }); },
        }
        : {
          label: 'Tiếp tục thanh toán',
          testID: 'handover-continue-payment',
          disabled: revoked,
          accessibilityHint: 'Trở về bước thanh toán hiện tại theo trạng thái máy chủ',
          onPress: () => {
            if (revoked) return;
            markHandoverSeen(handoverSeenKey(order.id, order.completionRequestedAt));
            navigation.navigate('OrderTask');
          },
        }}
    >
      <Section title="Thông tin bàn giao">
        <DetailRow label="Mã đơn" value={order.code} />
        <DetailRow label="Thời điểm bàn giao" value={order.completionRequestedAt ? vnDateTimeString(order.completionRequestedAt) : 'Chưa có thông tin'} />
        {order.completionNote ? <DetailRow label="Ghi chú bàn giao" value={order.completionNote} /> : null}
        <DetailRow
          label="Ảnh sau sửa chữa"
          value={evidence === null ? 'Đang tải…' : evidence.length ? `${evidence.length} ảnh từ máy chủ` : 'Chưa có ảnh sau sửa chữa'}
        />
      </Section>
      {installedParts.length > 0 ? (
        <Section title="Linh kiện đã lắp">
          <View testID="handover-installed-parts" style={styles.partsWrap}>
            <InstalledPartsList parts={installedParts} />
            {order.status !== 'COMPLETED' && order.status !== 'CANCELLED' ? (
              <View style={styles.paidBox}>
                <Text style={styles.paidLabel}>Số tiền linh kiện bạn đã trả trực tiếp cho kỹ thuật viên</Text>
                <View style={styles.paidRow}>
                  <TextInput
                    testID="handover-parts-paid-input"
                    accessibilityLabel="Số tiền linh kiện bạn đã trả trực tiếp cho kỹ thuật viên"
                    value={paidText}
                    editable={!paidSaving}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={9}
                    onChangeText={(text) => {
                      setPaidDraft({ orderId: order.id, text: text.replace(/\D/g, '') });
                      setPaidSaved(false);
                      if (paidError) setPaidError(null);
                    }}
                    placeholder="0"
                    placeholderTextColor={colors.muted}
                    style={styles.paidInput}
                  />
                  <Pressable
                    testID="handover-parts-paid-submit"
                    accessibilityRole="button"
                    accessibilityLabel="Gửi số tiền linh kiện đã trả"
                    disabled={paidSaving}
                    onPress={() => void submitCustomerPaid()}
                    style={({ pressed }) => [styles.paidBtn, pressed && !paidSaving && styles.pressed, paidSaving && styles.disabled]}
                  >
                    <Text style={styles.paidBtnText}>{paidSaving ? 'Đang gửi…' : 'Gửi'}</Text>
                  </Pressable>
                </View>
                {paidError ? <Text accessibilityRole="alert" style={styles.paidError}>{paidError}</Text> : null}
                {paidSaved ? (
                  <View testID="handover-parts-paid-saved" style={styles.savedRow}>
                    <CheckCircle2 size={15} color={colors.tone.success.fg} />
                    <Text style={styles.savedText}>Đã ghi nhận</Text>
                  </View>
                ) : null}
              </View>
            ) : order.partRecord?.customerReportedPaidVnd != null ? (
              <DetailRow label="Tiền linh kiện đã báo" value={formatVnd(order.partRecord.customerReportedPaidVnd)} />
            ) : null}
          </View>
        </Section>
      ) : null}
      {!invoiceReady ? (
        <ReadOnlyNotice>Đang chờ hóa đơn từ máy chủ. Bạn vẫn có thể xem bàn giao; nút tiếp tục đưa bạn về đúng bước hiện tại.</ReadOnlyNotice>
      ) : invoice ? (
        <M6InvoiceSummary invoice={invoice} compact />
      ) : null}
      {visitGroupId ? (
        <ReadOnlyNotice>Máy này thuộc một lượt nhiều máy, bạn thanh toán một lần cho cả lượt.</ReadOnlyNotice>
      ) : null}
      {visitGroupId ? <VisitDevicesSummary groupId={visitGroupId} stateLabel={(state) => VISIT_DEVICE_STATE_LABEL[state]} /> : null}
      <HubSection title="Xem thêm" items={LINKS.map(link => ({ ...link, disabled: revoked }))} onOpen={screen => { if (!revoked) navigation.navigate(screen as never); }} />
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  partsWrap: { paddingVertical: spacing.sm, gap: 10 },
  partItem: { paddingVertical: 8, gap: 4 },
  partDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12 },
  partHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  partName: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  partPrice: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  partMeta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  paidBox: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12, gap: 8 },
  paidLabel: { color: colors.text, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  paidRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  paidInput: {
    flex: 1,
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 16,
    backgroundColor: colors.background,
    fontVariant: ['tabular-nums'],
  },
  paidBtn: {
    minHeight: 46,
    minWidth: 76,
    borderRadius: 10,
    backgroundColor: colors.primaryStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  paidBtnText: { color: colors.surface, fontSize: 14, fontWeight: '700' },
  paidError: { color: colors.error, fontSize: 13, lineHeight: 18 },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  savedText: { color: colors.tone.success.text, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
});
