import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { actionableExtras } from '../domain/order-task-resolver';
import { isCostUnderReview, latestCostClosedByReview } from '../domain/extra-cost-dispute';
import { isHistoricalOrder } from '../../../api/orders.api';
import { getRestoredExtraRecovery } from '../domain/extra-and-parts-recovery';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import TechnicianOrderHub from '../shared/TechnicianOrderHub';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';
import { NOT_OPENABLE } from '../shared/notice-copy';
import ExtraCostDecisionBanner from '../shared/ExtraCostDecisionBanner';

/** T09 — UNDER_REPAIR with no actionable extra. Focused current task; later branches stay honestly disabled. */
const AUTHENTICATED_AFTER = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/authenticated\/s--[^/]+\//;

export default function RepairWorkspaceScreen() {
  const { key, snapshot, loadResource, journal } = useOrderSession();
  useLoadUnloadedResources(snapshot, ['evidence', 'extras', 'parts'], loadResource);
  const navigation = useNavigation<any>();

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const assignmentValid = !!order && !!key && order.technician?.id === key.userId && order.id === key.serviceOrderId;
  const revoked = !snapshot || snapshot.access !== 'current' || !key || !order || !assignmentValid;
  const isFixedPrice = order?.pricingMode?.toUpperCase() === 'FIXED_PRICE';
  const pending = snapshot ? actionableExtras(snapshot) ?? [] : [];
  const allUnderReview = pending.length > 0 && pending.every(isCostUnderReview);
  const closed = !revoked && !pending.length && snapshot?.resources.extras.status === 'ready' ? latestCostClosedByReview(snapshot.resources.extras.data.filter(e => e.serviceOrderId === key?.serviceOrderId && e.technicianId === key?.userId)) : null;
  const toResend = closed?.dispute?.status === 'REVISION_REQUESTED' ? closed : null;

  const open = (screen: 'EvidenceGallery' | 'AfterEvidence' | 'CompletionRequest' | 'PartRecords') => {
    if (!revoked) navigation.navigate(screen as never);
  };

  const partsList = snapshot?.resources.parts.status === 'ready' ? snapshot.resources.parts.data : [];
  const hasOpenParts = partsList.some((p) => p.status === 'approved');

  // With the after photos already sent, the handover is one tap from here instead of through the photo screen.
  const evidence = snapshot?.resources.evidence;
  const ownAfter = evidence?.status === 'ready'
    ? evidence.data.filter((e) => e.serviceOrderId === key?.serviceOrderId && e.uploaderId === key?.userId && e.type === 'AFTER' && AUTHENTICATED_AFTER.test(e.mediaUrl))
    : [];
  const afterMinimum = snapshot?.proofPolicy?.afterMinimum;
  const knownInsufficient = typeof afterMinimum === 'number' && Number.isInteger(afterMinimum) && afterMinimum > 0 && ownAfter.length < afterMinimum;
  // A proposal send whose result is unknown blocks every other command; its own screen is the only place that can clear it.
  const extraRecovery = key && snapshot && journal ? getRestoredExtraRecovery(journal, key, snapshot) : null;
  const stuckExtra = !!snapshot?.pendingIntent && !!extraRecovery?.hasRecovery && extraRecovery.isUnresolved;
  const canHandOver = !revoked && !snapshot?.pendingIntent && !order?.completionRequestedAt && ownAfter.length > 0 && !knownInsufficient;

  return (
    <TaskScreenShell
      title={order?.handoverUpdateRequestedAt ? 'Cập nhật linh kiện theo yêu cầu khách' : 'Đang sửa chữa'}
      stage={3}
      onBack={() => backFromFlow(navigation)}
      secondary={{
        label: 'Xem ảnh',
        testID: 'task-evidence-link',
        accessibilityHint: 'Xem ảnh trước sửa chữa, ảnh sau sửa chữa và ảnh khuôn mặt',
        disabled: revoked,
        onPress: () => open('EvidenceGallery'),
      }}
      primary={hasOpenParts
        ? {
          label: 'Hoàn tất hồ sơ linh kiện',
          testID: 'task-part-records-primary',
          accessibilityHint: 'Mở danh sách linh kiện cần chụp ảnh và điền thông tin trước khi bàn giao',
          disabled: revoked,
          onPress: () => open('PartRecords'),
        }
        : canHandOver
          ? {
            label: 'Bàn giao',
            testID: 'task-handover-primary',
            accessibilityHint: 'Mở bước bàn giao; ảnh sau sửa chữa đã được máy chủ xác nhận',
            onPress: () => open('CompletionRequest'),
          }
          : {
            label: 'Chụp ảnh sau sửa chữa',
            testID: 'task-gallery-link',
            disabled: revoked,
            onPress: () => open('AfterEvidence'),
          }}
    >
      <ExtraCostDecisionBanner orderId={order?.id} />
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <DetailRow label="Mã đơn" value={order?.code} />
        <DetailRow label="Dịch vụ" value={order?.serviceName} />
        <DetailRow
          label="Lịch hẹn"
          value={order?.scheduledAt ? vnDateTimeString(order.scheduledAt) : 'Chưa có thông tin'}
        />
        <DetailRow label="Địa chỉ" value={order?.addressSummary} />
        <DetailRow
          label="Phạm vi đã chốt"
          value={
            isFixedPrice && typeof order?.fixedUnitPrice === 'number'
              ? `${formatVnd(order.fixedUnitPrice)}${order?.quantity ? ` · Số lượng ${order.quantity}` : ''}`
              : isFixedPrice
                ? 'Giá cố định theo đơn'
                : 'Theo báo giá đã được duyệt'
          }
        />
        {order?.scopeDescription ? <DetailRow label="Mô tả phạm vi" value={order.scopeDescription} /> : null}
      </View>
      {revoked ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {!revoked && order?.handoverUpdateRequestedAt ? <ReadOnlyNotice>{`Khách báo thiếu hoặc sai linh kiện: "${order.handoverUpdateNote ?? ''}". Thêm linh kiện còn thiếu ở mục bên dưới. Linh kiện khai sai: vào Hồ sơ linh kiện, đánh dấu không dùng rồi thêm lại đúng. Xong thì bàn giao lại.`}</ReadOnlyNotice> : null}
      {!revoked && stuckExtra ? (
        <Pressable testID="workspace-stuck-extra" accessibilityRole="button" onPress={() => navigation.navigate((order?.handoverUpdateRequestedAt ? 'HandoverPartsUpdate' : 'ExtraProposal') as never)}
          style={{ backgroundColor: colors.tone.warning.bg, borderRadius: 14, padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text style={{ flex: 1, color: colors.tone.warning.text, fontSize: 15, lineHeight: 22, fontWeight: '600' }}>Chưa rõ đề xuất lần trước đã gửi được chưa. Bấm để kiểm tra lại.</Text>
          <ChevronRight size={20} strokeWidth={1.75} color={colors.tone.warning.fg} />
        </Pressable>
      ) : null}
      {!revoked && snapshot && pending.length > 0 ? (
        <Pressable testID="workspace-pending-extra" accessibilityRole="button" onPress={() => navigation.navigate('ExtraWaiting')}
          style={{ backgroundColor: colors.tone.warning.bg, borderRadius: 14, padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.tone.warning.text, fontSize: 15, lineHeight: 22, fontWeight: '600' }}>
              {allUnderReview ? 'Chi phí phát sinh đang được FixHome xem xét' : pending.length > 1 ? `${pending.length} đề xuất phát sinh đang chờ khách duyệt` : 'Đề xuất phát sinh đang chờ khách duyệt'}
            </Text>
            <Text style={{ color: colors.tone.warning.text, fontSize: 13, lineHeight: 19 }}>{allUnderReview ? 'Bạn vẫn sửa phạm vi cũ. Bấm để xem.' : 'Bạn vẫn có thể sửa phạm vi cũ. Bấm để xem hoặc sửa đề xuất.'}</Text>
          </View>
          <ChevronRight size={20} strokeWidth={1.75} color={colors.tone.warning.fg} />
        </Pressable>
      ) : null}
      {toResend ? (
        <Pressable testID="workspace-resend-extra" accessibilityRole="button" onPress={() => navigation.navigate('ExtraWaiting')}
          style={{ backgroundColor: colors.tone.warning.bg, borderRadius: 14, padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.tone.warning.text, fontSize: 15, lineHeight: 22, fontWeight: '600' }}>FixHome yêu cầu gửi lại chi phí phát sinh</Text>
            <Text style={{ color: colors.tone.warning.text, fontSize: 13, lineHeight: 19 }}>Khoản cũ không còn hiệu lực. Bấm để xem kết luận, sửa và gửi lại.</Text>
          </View>
          <ChevronRight size={20} strokeWidth={1.75} color={colors.tone.warning.fg} />
        </Pressable>
      ) : null}
      <TechnicianOrderHub />
    </TaskScreenShell>
  );
}
