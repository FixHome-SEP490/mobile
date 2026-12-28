import React, { useMemo, useState } from 'react';
import { NOT_OPENABLE, UNKNOWN_RESULT } from '../shared/notice-copy';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Clock, FileText, PencilLine } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianQuotation } from './useTechnicianQuotation';
import { getRestoredQuotationRecovery } from '../domain/quotation-recovery';
import type { OrderQuotation } from '../domain/order-session.types';
import { ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import TechnicianOrderHub from '../shared/TechnicianOrderHub';
import { quotationGrandTotal } from '../shared/cost-totals';
import { quoteMoneyText } from '../shared/DecisionSummary';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';
import QuoteDeclinedCard from './QuoteDeclinedCard';
import QuotationFormScreen from './QuotationFormScreen';
import PillText from '../../../components/PillText';

function latestOwnQuote(quotations: OrderQuotation[] | undefined, serviceOrderId: string, technicianId: string): OrderQuotation | null {
  if (!quotations) return null;
  const own = quotations.filter(q => q.serviceOrderId === serviceOrderId && q.technicianId === technicianId);
  if (!own.length) return null;
  return [...own].sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
}

/**
 * T08 — technician waits for the customer decision on the exact current own
 * SENT quote. Server state only: compact version/time/total and who is
 * awaited. Navigation follows the readback server state; history and BEFORE
 * evidence stay on their own screens, never faked from here.
 */
export default function QuotationWaitingScreen() {
  const { key, snapshot, refresh, loadResource, journal } = useOrderSession();
  const navigation = useNavigation<any>();
  const { controller, state } = useTechnicianQuotation();

  useLoadUnloadedResources(snapshot, ['quotations'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && order.id === key.serviceOrderId && order.technician?.id === key.userId;
  const quotationsReady = snapshot?.resources.quotations.status === 'ready';
  const latest = current && quotationsReady
    ? latestOwnQuote(
        (snapshot?.resources.quotations.status === 'ready' ? snapshot.resources.quotations.data : undefined),
        key!.serviceOrderId,
        key!.userId,
      )
    : null;
  const sentQuote = latest && String(latest.status).toUpperCase() === 'SENT' ? latest : null;
  const quoteTotal = sentQuote ? quotationGrandTotal(sentQuote) ?? undefined : undefined;
  // T6: while the customer has not decided and no report is under review, the technician may send a corrected version (it replaces this one).
  const underReview = !!sentQuote?.dispute && sentQuote.dispute.status !== 'REASONABLE';
  const canRevise = !!sentQuote && (!underReview || sentQuote.dispute?.status === 'REVISION_REQUESTED') && order?.status === 'EN_ROUTE' && order.arrivalVerified === true
    && String(order.pricingMode ?? '').toUpperCase() === 'INSPECTION_REQUIRED';
  // T6: the edit keeps its own copy of the quote. Sending re-reads the quotes (briefly "loading") and then shows the new
  // version; neither may unmount the form mid-send, or its controller loses ownership and the revision is never sent.
  const [editFromQuote, setEditFromQuote] = useState<typeof sentQuote>(null);
  const orderReady = snapshot?.order.status === 'ready';
  const editTargetGone = !!editFromQuote && orderReady && quotationsReady && (
    !current
    || order?.status !== 'EN_ROUTE'
    || (!!latest && latest.id === editFromQuote.id && String(latest.status).toUpperCase() !== 'SENT')
  );

  const recovery = useMemo(
    () => (key && snapshot ? getRestoredQuotationRecovery(journal, key, snapshot) : { hasRecovery: false as const, isUnresolved: false as const }),
    [journal, key, snapshot],
  );
  const showRecovery = recovery.hasRecovery && recovery.operation === 'quote-create';

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const editing = !!editFromQuote && !editTargetGone;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.quotations.status === 'loading';

  const approved = latest && String(latest.status).toUpperCase() === 'APPROVED';
  const serverNext = approved && order?.status === 'UNDER_REPAIR'
    ? 'Khách đã duyệt. Đơn đang sửa chữa.'
    : approved
      ? 'Khách đã duyệt. Chờ máy chủ chuyển bước.'
      : latest && String(latest.status).toUpperCase() === 'REJECTED' && order?.status === 'CANCELLED'
        ? 'Báo giá bị từ chối, đơn đã hủy.'
        : null;

  const onPrimary = () => {
    if (busy) return;
    if (state.phase === 'unknown' || (state.phase === 'idle' && showRecovery)) {
      void controller.verify();
      return;
    }
    navigation.navigate('OrderTask');
  };

  // The refusal stays readable, with its two actions, after the order left the technician.
  const declined = (snapshot?.access === 'current' || snapshot?.access === 'historical') && orderValue?.id === key?.serviceOrderId ? orderValue?.quoteDeclined : null;

  if (editing && editFromQuote) {
    return <QuotationFormScreen key={editFromQuote.id} editFrom={editFromQuote} onExitEdit={() => setEditFromQuote(null)} />;
  }

  if (!current || !order) {
    return (
      <TaskScreenShell title="Chờ duyệt báo giá" onBack={() => backFromFlow(navigation)}>
        {declined ? <QuoteDeclinedCard orderCode={orderValue!.code} declined={declined} onChanged={() => void refresh('manual')} /> : <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Báo giá không được tải cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>}
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Chờ duyệt báo giá"
      stage={2}
      onBack={() => backFromFlow(navigation)}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: busy || refreshing,
        onPress: () => {
          if (!busy && !refreshing) void refresh('manual');
        },
      }}
      primary={{
        label: busy ? 'Đang xử lý.' : state.phase === 'unknown' || (state.phase === 'idle' && showRecovery) ? 'Kiểm tra lại' : 'Tiếp tục',
        testID: state.phase === 'unknown' || (state.phase === 'idle' && showRecovery) ? 'quote-verify' : 'quote-continue',
        disabled: busy,
        onPress: onPrimary,
      }}
    >
      {showRecovery && (
        <ReadOnlyNotice>
          Có thao tác tạo báo giá chưa rõ kết quả từ phiên trước (mã {recovery.hasRecovery ? recovery.entityId : ''}). Hãy kiểm tra lại từ máy chủ, không tạo mới.
        </ReadOnlyNotice>
      )}

      {!quotationsReady && <ReadOnlyNotice>Đang tải báo giá từ máy chủ.</ReadOnlyNotice>}

      {sentQuote && (
        <View style={styles.card}>
          <View style={styles.cardBody}>
            <View style={styles.head}>
              <View style={styles.headMain}>
                <Text accessibilityRole="header" style={styles.title}>Báo giá lần {sentQuote.version ?? '—'}</Text>
                {sentQuote.sentAt ? <Text style={styles.meta}>Gửi lúc {vnDateTimeString(sentQuote.sentAt)}</Text> : null}
              </View>
              <View style={[styles.chip, { backgroundColor: colors.tone.warning.bg }]}>
                <PillText style={[styles.chipText, { color: colors.tone.warning.text }]}>Chờ duyệt</PillText>
              </View>
            </View>

            <View style={[styles.banner, { backgroundColor: colors.tone.info.bg }]}>
              <View style={styles.bannerIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Clock size={18} strokeWidth={iconStroke} color={colors.tone.info.fg} />
              </View>
              <View style={styles.bannerText}>
                <Text style={[styles.bannerTitle, { color: colors.tone.info.text }]}>{underReview ? 'Báo giá đang được bộ phận hỗ trợ FixHome xem xét' : 'Đang chờ khách hàng duyệt'}</Text>
                <Text style={styles.meta}>{underReview ? 'Bạn sẽ nhận thông báo khi bộ phận hỗ trợ FixHome kết luận.' : 'Sau khi khách duyệt, bạn có thể bắt đầu sửa chữa.'}</Text>
              </View>
            </View>

            <View style={styles.totals}>
              <View style={styles.row}><Text style={styles.label}>Tiền công</Text><Text style={styles.value}>{quoteMoneyText(sentQuote.laborTotal)}</Text></View>
              {Number(sentQuote.partsTotal) > 0 ? <View style={styles.row}><Text style={styles.label}>Linh kiện</Text><Text style={styles.value}>{quoteMoneyText(sentQuote.partsTotal)}</Text></View> : null}
              {quoteTotal !== undefined && (
                <View style={styles.totalBox}>
                  <Text style={styles.totalLabel}>
                    {sentQuote.items.length > 0 ? `Tổng báo giá (${sentQuote.items.length} hạng mục)` : 'Tổng báo giá'}
                  </Text>
                  <Text style={styles.totalValue}>{formatVnd(quoteTotal)}</Text>
                </View>
              )}
            </View>

            {sentQuote.note?.trim() ? (
              <Text style={styles.note}>Ghi chú: {sentQuote.note.trim()}</Text>
            ) : null}
          </View>

          <Pressable
            testID="quote-proposal-link"
            accessibilityRole="button"
            onPress={() => navigation.navigate('ProposalDetail', { proposalId: sentQuote.id })}
            style={({ pressed }) => [styles.detailRow, pressed && styles.pressedRow]}
          >
            <View style={styles.detailTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <FileText size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
            </View>
            <Text style={styles.detailLabel}>Xem chi tiết báo giá</Text>
            <ChevronRight size={20} strokeWidth={iconStroke} color={colors.muted} />
          </Pressable>
          {canRevise ? (
            <Pressable
              testID="quote-revise"
              accessibilityRole="button"
              accessibilityHint="Gửi bản báo giá đã sửa thay cho bản đang chờ khách duyệt"
              disabled={busy}
              onPress={() => { if (!busy) setEditFromQuote(sentQuote); }}
              style={({ pressed }) => [styles.detailRow, pressed && styles.pressedRow]}
            >
              <View style={styles.detailTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <PencilLine size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <Text style={styles.detailLabel}>Sửa báo giá</Text>
              <ChevronRight size={20} strokeWidth={iconStroke} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      )}

      {!sentQuote && quotationsReady && latest && String(latest.status).toUpperCase() === 'SUPERSEDED' && (
        <ReadOnlyNotice>Báo giá này đã được thay thế bằng bản mới hơn.</ReadOnlyNotice>
      )}
      {!sentQuote && quotationsReady && (!latest || !['SUPERSEDED', 'APPROVED', 'REJECTED'].includes(String(latest.status).toUpperCase())) && (
        <ReadOnlyNotice>Chưa có báo giá nào đang chờ duyệt cho đơn này.</ReadOnlyNotice>
      )}

      {declined ? <QuoteDeclinedCard orderCode={order.code} declined={declined} onChanged={() => void refresh('manual')} /> : null}
      {serverNext && <ReadOnlyNotice>{serverNext}</ReadOnlyNotice>}
      {state.phase === 'unknown' && <ReadOnlyNotice>{state.message ?? UNKNOWN_RESULT}</ReadOnlyNotice>}

      <TechnicianOrderHub />
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  cardBody: { padding: spacing.md, gap: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  headMain: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  chip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, borderRadius: 12, padding: spacing.md },
  bannerIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  bannerText: { flex: 1, minWidth: 0, gap: 2 },
  bannerTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  totals: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  label: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  value: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  totalBox: { backgroundColor: colors.primarySoft, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 2 },
  totalLabel: { flex: 1, color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  totalValue: { color: colors.primaryStrong, fontSize: 17, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  note: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, paddingTop: 4 },
  detailRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.md, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  detailTile: { width: 34, height: 34, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  detailLabel: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  pressedRow: { backgroundColor: colors.divider },
});
