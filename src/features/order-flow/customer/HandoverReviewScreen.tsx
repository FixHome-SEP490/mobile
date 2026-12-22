import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { useNavigation, useRoute } from '@react-navigation/native';
import { isHistoricalOrder, ordersApi } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { hasCompletionRequest } from './payment-facts';
import { handoverSeenKey, markHandoverSeen } from './handover-seen';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { M6InvoiceSummary } from '../shared/M6InvoiceSummary';
import VisitDevicesSummary from '../shared/VisitDevicesSummary';
import { visitDeviceStateLabel } from '../../../screens/customer/customer-visit';
import { HubSection, type HubLink } from '../shared/TechnicianOrderHub';
import { InstalledPartsList } from '../shared/InstalledPartsList';
import { Camera, Info, ReceiptText } from 'lucide-react-native';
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
  const route = useRoute();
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
  const partsReady = snapshot?.resources.parts.status === 'ready';
  const partsTotal = installedParts.reduce((sum, p) => sum + (p.source === 'customer_supplied' || p.billed === false || !Number.isFinite(p.referencePriceVnd) ? 0 : p.referencePriceVnd), 0);
  const [complaintOpen, setComplaintOpen] = useState(false);
  const [complaintNote, setComplaintNote] = useState('');
  const [complaintSending, setComplaintSending] = useState(false);
  const [complaintError, setComplaintError] = useState<string | null>(null);

  const submitComplaint = async () => {
    if (!order || complaintSending) return;
    const note = complaintNote.trim();
    if (note.length < 10) {
      setComplaintError('Mô tả ít nhất 10 ký tự: linh kiện nào thiếu hoặc sai.');
      return;
    }
    setComplaintError(null);
    setComplaintSending(true);
    try {
      await ordersApi.requestHandoverUpdate(order.id, note);
      await refresh('manual');
      // Inline in the order task the refresh already switches to the waiting screen; leaving would drop the customer out of the order.
      if (route.name === 'HandoverReview' && navigation.canGoBack()) navigation.goBack();
    } catch (err) {
      setComplaintError(extractApiErrorMessage(err, 'Không thể gửi yêu cầu. Vui lòng thử lại.'));
    } finally {
      setComplaintSending(false);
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
      {partsReady ? (
        <Section title="Linh kiện đã lắp">
          <View testID="handover-installed-parts" style={styles.partsWrap}>
            {installedParts.length > 0 ? (
              <>
                <InstalledPartsList parts={installedParts} />
                <Text style={styles.paidLabel}>Tổng tiền linh kiện: {formatVnd(partsTotal)} (đã nằm trong hóa đơn, bạn trả một lần cho FixHome)</Text>
              </>
            ) : (
              <Text testID="handover-no-parts" style={styles.paidLabel}>Kỹ thuật viên không khai linh kiện nào cho đơn này. Hóa đơn chỉ gồm tiền công.</Text>
            )}
            <Text style={styles.partMeta}>Linh kiện không có trong danh sách này thì FixHome chỉ chịu trách nhiệm tiền công. Nếu thợ có thay linh kiện mà chưa khai, hãy báo trước khi thanh toán.</Text>
            {order.handoverUpdateExhausted ? (
              <Text testID="handover-update-exhausted" style={styles.partMeta}>Thợ chưa cập nhật trong 24 giờ nên hóa đơn được giữ như trên. Cần hỗ trợ thêm, vui lòng liên hệ FixHome.</Text>
            ) : null}
            {order.paymentStatus === 'UNPAID' && !visitGroupId && !order.handoverUpdateExhausted && snapshot?.resources.cash.status === 'ready' && snapshot.resources.cash.data === null ? (
              <View style={styles.paidBox}>
                {complaintOpen ? (
                  <>
                    <Text style={styles.partMeta}>Thanh toán tạm dừng cho đến khi thợ bàn giao lại. Voucher đang giữ sẽ được nhả, bạn áp lại sau. Chỉ báo được một lần.</Text>
                    <TextInput
                      testID="handover-update-note"
                      accessibilityLabel="Linh kiện thiếu hoặc sai"
                      value={complaintNote}
                      editable={!complaintSending}
                      multiline
                      maxLength={1000}
                      onChangeText={(text) => { setComplaintNote(text); if (complaintError) setComplaintError(null); }}
                      placeholder="Linh kiện nào thiếu hoặc sai?"
                      placeholderTextColor={colors.muted}
                      style={[styles.paidInput, { minHeight: 80, paddingTop: 10, textAlignVertical: 'top' }]}
                    />
                    {complaintError ? <Text accessibilityRole="alert" style={styles.paidError}>{complaintError}</Text> : null}
                    <Pressable
                      testID="handover-update-submit"
                      accessibilityRole="button"
                      accessibilityLabel="Gửi yêu cầu cập nhật linh kiện"
                      disabled={complaintSending}
                      onPress={() => void submitComplaint()}
                      style={({ pressed }) => [styles.paidBtn, pressed && !complaintSending && styles.pressed, complaintSending && styles.disabled]}
                    >
                      <Text style={styles.paidBtnText}>{complaintSending ? 'Đang gửi…' : 'Gửi yêu cầu'}</Text>
                    </Pressable>
                    <Pressable testID="handover-update-cancel" accessibilityRole="button" accessibilityLabel="Đóng" disabled={complaintSending} onPress={() => { setComplaintOpen(false); setComplaintError(null); }} style={styles.paidBtn}>
                      <Text style={styles.paidBtnText}>Đóng</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    testID="handover-update-open"
                    accessibilityRole="button"
                    accessibilityLabel="Báo thiếu hoặc sai linh kiện"
                    onPress={() => setComplaintOpen(true)}
                    style={({ pressed }) => [styles.paidBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.paidBtnText}>Báo thiếu hoặc sai linh kiện</Text>
                  </Pressable>
                )}
              </View>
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
      {visitGroupId ? <VisitDevicesSummary groupId={visitGroupId} stateLabel={visitDeviceStateLabel} /> : null}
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
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
});
