import React, { useEffect, useMemo, useState } from 'react';
import {
  claimNeedsCustomerResponse,
  formatWarrantyDate,
  sortWarrantyClaimsByPriority,
  warrantyCoverageKindLabel,
  warrantyCoverageUiStatus,
} from '../../../screens/customer/customer-warranty';
import { Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { CalendarClock, ChevronRight, Clock, Info, Package, Pencil, ShieldCheck, XCircle } from 'lucide-react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useCustomerAftercare } from '../customer/useCustomerAftercare';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { WarrantyPhotos } from './WarrantyPhotos';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { formatReviewComment, reviewCommentTooLongMessage } from '../../../utils/review-tags';
import { ordersApi, type PartDeclarationView, type ServiceOrderItem, type WarrantyClaimView } from '../../../api/orders.api';
import { partWarrantyValue } from '../shared/PartDeclarationEditor';
import OrderReviewCard from '../../../components/customer/OrderReviewCard';
import { textLength, validateDescriptionText } from '../../../utils/input-validation';
import WarrantySlotSheet from '../../../components/WarrantySlotSheet';
import WarrantyClaimLinkCard from '../../../components/customer/WarrantyClaimLinkCard';
import PillText from '../../../components/PillText';
import StatusBadge from '../../../components/StatusBadge';
import type { StatusView } from '../../../screens/technician/technician-status';
import { SLOT_SHORT } from '../../../utils/booking-session';
import { formatDayKey } from '../../../screens/customer/warranty-timeline';

const coverageLabel: Record<string, string> = { active: 'Còn hiệu lực', expired: 'Đã hết hạn', voided: 'Đã hủy', pending: 'Đang chờ xác minh' };
const field = { minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' as const };
function Status({ children }: { children: React.ReactNode }) { return <ReadOnlyNotice>{children}</ReadOnlyNotice>; }
function Loading({ children = 'Đang tải dữ liệu…' }: { children?: string }) { return <Status>{children}</Status>; }
/** Phases from which a new prepare may start: nothing pending, or the last attempt is known not to have landed. */
const RETRYABLE_PHASES: string[] = ['idle', 'failed-known'];

export function CustomerReviewScreen() {
  const navigation = useNavigation<any>();
  const { controller, state } = useCustomerAftercare('review');
  const { snapshot } = useOrderSession();
  const rawOrder = snapshot?.order?.status === 'ready' ? snapshot.order.data : null;
  const order = rawOrder && !('historical' in rawOrder && rawOrder.historical === true)
    ? (rawOrder as ServiceOrderItem)
    : null;
  const [rating, setRating] = useState(5);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const busy = ['verifying', 'submitting'].includes(state.phase);
  const locked = busy || state.phase === 'confirming' || state.phase === 'unknown' || !!state.confirmation;
  const can = controller.canSubmitReview();
  const confirmed = state.confirmation?.operation === 'review-create';
  const formattedComment = formatReviewComment(selectedTags, comment);

  const handleSelectRating = (nextRating: number) => {
    if (locked) return;
    if (nextRating !== rating) setSelectedTags([]);
    setRating(nextRating);
  };

  const handleToggleTag = (tag: string) => {
    if (locked) return;
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleChangeComment = (nextText: string) => {
    if (locked) return;
    setComment(nextText.slice(0, 2000));
  };

  const primary = confirmed
    ? { label: busy ? 'Đang gửi…' : 'Xác nhận gửi đánh giá', disabled: busy || state.phase !== 'confirming', accessibilityHint: 'Gửi đánh giá sau khi xác nhận', onPress: () => void controller.submitConfirmation() }
    : state.phase === 'unknown'
    // An unclear send is read back on demand, not only when the screen regains focus.
    ? { label: 'Kiểm tra lại', disabled: false, accessibilityHint: 'Đọc lại kết quả gửi đánh giá từ máy chủ', onPress: () => void controller.verify() }
    : {
        label: busy ? 'Đang kiểm tra…' : 'Chuẩn bị gửi đánh giá',
        // A refused or not-sent attempt ("failed-known") leaves the form ready for another try.
        disabled: locked || !RETRYABLE_PHASES.includes(state.phase) || !can || !Number.isInteger(rating) || formattedComment.length > 2000,
        accessibilityHint: !can ? 'Đánh giá hiện chưa được phép gửi' : 'Kiểm tra điều kiện và xem lại nội dung trước khi gửi',
        onPress: () => void controller.prepareReview({ rating, ...(formattedComment ? { comment: formattedComment } : {}) }),
      };
  const review = state.review.status === 'ready' ? state.review.data : null;
  // A sent review is read-only: no form actions are left to offer, only the way back.
  const footer = review
    ? { primary: undefined, secondary: { label: 'Quay lại', onPress: () => { controller.cancelConfirmation(); navigation.goBack(); } } }
    : { primary, secondary: { label: confirmed ? 'Sửa nội dung' : 'Để sau', disabled: busy, onPress: () => { if (confirmed) controller.cancelConfirmation(); else { controller.cancelConfirmation(); navigation.goBack(); } } } };

  const reviewCardState = {
    loading: state.review.status === 'loading' || state.review.status === 'unloaded',
    busy,
    error: null,
    needsVerify: false,
    review,
    rating,
    selectedTags,
    comment,
  };

  return (
    <TaskScreenShell title="Đánh giá dịch vụ" onBack={() => { controller.cancelConfirmation(); navigation.goBack(); }} primary={footer.primary} secondary={footer.secondary}>
      {state.review.status === 'error' ? (
        <View style={{ gap: spacing.sm }}>
          <ReadOnlyNotice tone="error">Chưa tải được đánh giá. Kiểm tra kết nối rồi thử lại.</ReadOnlyNotice>
          <TouchableOpacity testID="review-load-retry" accessibilityRole="button" accessibilityLabel="Thử tải lại đánh giá"
            onPress={() => void controller.loadReview()} style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <OrderReviewCard
          reviewState={reviewCardState}
          orderCode={order?.code}
          technician={order?.technician ? { fullName: order.technician.fullName, avatarUrl: order.technician.avatarUrl } : null}
          hideSubmitButton
          formLocked={locked}
          submittedBannerText="Bạn đã gửi đánh giá cho đơn này."
          onSelectRating={handleSelectRating}
          onToggleTag={handleToggleTag}
          onChangeComment={handleChangeComment}
        />
      )}
      {!review && reviewCommentTooLongMessage(formattedComment) ? (
        <ReadOnlyNotice tone="error">{reviewCommentTooLongMessage(formattedComment)}</ReadOnlyNotice>
      ) : null}
      {!review && state.review.status === 'ready' && !can ? (
        <ReadOnlyNotice>Đánh giá chỉ khả dụng khi đơn đã hoàn thành và bạn chưa gửi đánh giá.</ReadOnlyNotice>
      ) : null}
      {confirmed ? (
        <ReadOnlyNotice tone="warning">
          Đánh giá {state.confirmation?.operation === 'review-create' ? rating : ''} sao sẽ được gửi sau khi bạn xác nhận.
        </ReadOnlyNotice>
      ) : null}
      {state.message ? <Status>{state.message}</Status> : null}
    </TaskScreenShell>
  );
}

function WarrantyCoverageList({
  title,
  coverages,
  expanded,
  onToggle,
  collapseThreshold,
  collapsedCount = 3,
  moreLabel,
}: {
  title: string;
  coverages: any[];
  expanded: boolean;
  onToggle: () => void;
  collapseThreshold: number;
  collapsedCount?: number;
  moreLabel: (hidden: number) => string;
}) {
  const [nowMs] = useState(() => Date.now());
  if (!coverages.length) return null;
  const collapsible = coverages.length > collapseThreshold;
  const visible = !collapsible || expanded ? coverages : coverages.slice(0, collapsedCount);
  const mixedKinds = new Set(coverages.map((c: any) => warrantyCoverageKindLabel(c.itemType)).filter(Boolean)).size > 1;
  return (
    <View style={wStyles.group}>
      <View style={wStyles.groupHead}>
        <Text accessibilityRole="header" style={wStyles.groupTitle}>{title}</Text>
        <View style={wStyles.countPill}>
          <Text style={wStyles.countPillText}>{coverages.length}</Text>
        </View>
      </View>
      <View style={wStyles.groupCard}>
        {visible.map((coverage: any, idx: number, arr: any[]) => {
          const days = Number(coverage.warrantyDaysSnapshot) || 0;
          const uiStatus = warrantyCoverageUiStatus(coverage);
          const active = uiStatus === 'ACTIVE';
          const voided = uiStatus === 'VOIDED';
          const kind = warrantyCoverageKindLabel(coverage.itemType);
          const tone = active ? colors.tone.success : voided ? colors.tone.danger : colors.tone.neutral;
          const statusText = active ? 'Còn hạn' : voided ? 'Đã hủy' : coverageLabel[String(coverage.status).toLowerCase()] || 'Hết hạn';
          const StatusIcon = active ? ShieldCheck : voided ? XCircle : Clock;
          const startMs = coverage.startsAt ? new Date(coverage.startsAt).getTime() : NaN;
          const endMs = coverage.expiresAt ? new Date(coverage.expiresAt).getTime() : NaN;
          const progress = active && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
            ? Math.min(1, Math.max(0.06, (endMs - nowMs) / (endMs - startMs)))
            : null;
          const metaParts = [
            mixedKinds && kind ? kind : null,
            days ? `Bảo hành ${days} ngày` : 'Theo chính sách',
            coverage.expiresAt ? `Đến ${formatWarrantyDate(coverage.expiresAt)}` : null,
          ].filter(Boolean);
          return (
            <View
              key={coverage.id}
              style={[
                wStyles.itemRow,
                (idx < arr.length - 1 || collapsible) && wStyles.rowDivider,
              ]}
            >
              <View style={[wStyles.itemIconTile, { backgroundColor: tone.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <StatusIcon size={17} strokeWidth={iconStroke} color={tone.fg} />
              </View>
              <View style={wStyles.itemBody}>
                <View style={wStyles.itemTop}>
                  <Text style={wStyles.itemTitle}>
                    {coverage.itemDescription || coverage.note || 'Bảo hành của đơn'}
                  </Text>
                  <View style={[wStyles.termPill, { backgroundColor: tone.bg }]}>
                    <PillText style={[wStyles.termPillText, { color: tone.text }]}>{statusText}</PillText>
                  </View>
                </View>
                <Text style={wStyles.itemMeta}>{metaParts.join(' · ')}</Text>
                {progress !== null ? (
                  <View style={wStyles.progressTrack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <View style={[wStyles.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: tone.fg }]} />
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
        {collapsible ? (
          <Pressable
            accessibilityRole="button"
            onPress={onToggle}
            style={({ pressed }) => [wStyles.cardToggleRow, pressed && wStyles.pressed]}
          >
            <Text style={linkText}>{expanded ? 'Thu gọn ›' : moreLabel(coverages.length - collapsedCount)}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** The parts installed on the order and what the technician promised for each. FixHome warrants labour only; this is shown for transparency and disputes. */
const DAY_MS = 86_400_000;
function PartsCommitments() {
  const { key, snapshot } = useOrderSession();
  const orderId = key?.serviceOrderId;
  const orderData = snapshot?.order?.status === 'ready' ? snapshot.order.data : null;
  const completedAt = orderData && 'completedAt' in orderData && typeof orderData.completedAt === 'string'
    ? orderData.completedAt
    : null;
  const [parts, setParts] = useState<PartDeclarationView[]>([]);
  useEffect(() => {
    if (!orderId) return;
    let live = true;
    ordersApi.getPartDeclarations(orderId)
      .then((all) => { if (live) setParts(all.filter((p) => p.status === 'installed')); })
      .catch(() => { if (live) setParts([]); });
    return () => { live = false; };
  }, [orderId]);
  if (!parts.length) return null;
  return (
    <View style={wStyles.group}>
      <View style={wStyles.groupHead}>
        <Text accessibilityRole="header" style={wStyles.groupTitle}>Linh kiện đã thay</Text>
        <View style={wStyles.countPill}>
          <Text style={wStyles.countPillText}>{parts.length}</Text>
        </View>
      </View>
      <View style={wStyles.groupCard}>
        {parts.map((p, idx) => {
          const warrantyVal = partWarrantyValue(p);
          const customerSupplied = warrantyVal === null;
          const hasDays = typeof p.warrantyDays === 'number' && p.warrantyDays > 0 && !customerSupplied;
          const startRaw = p.installedAt ?? completedAt;
          const startMs = hasDays && startRaw ? new Date(startRaw).getTime() : NaN;
          const expiresIso = Number.isFinite(startMs)
            ? new Date(startMs + p.warrantyDays! * DAY_MS).toISOString()
            : null;
          const metaText = customerSupplied
            ? 'Khách tự cung cấp'
            : hasDays
              ? expiresIso
                ? `Thợ cam kết · Đến ${formatWarrantyDate(expiresIso)}`
                : 'Thợ cam kết bảo hành'
              : 'Không có bảo hành của thợ';
          return (
            <View key={p.id} style={[wStyles.itemRow, idx < parts.length - 1 && wStyles.rowDivider]}>
              <View style={[wStyles.itemIconTile, { backgroundColor: colors.primarySoft }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Package size={17} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <View style={wStyles.itemBody}>
                <View style={wStyles.itemTop}>
                  <Text style={wStyles.itemTitle}>{p.name}{p.quantity > 1 ? ` ×${p.quantity}` : ''}</Text>
                  <View style={[wStyles.termPill, { backgroundColor: hasDays ? colors.primarySoft : colors.divider }]}>
                    <PillText style={[wStyles.termPillText, { color: hasDays ? colors.primaryStrong : colors.textSecondary }]}>
                      {warrantyVal ?? 'Khách cung cấp'}
                    </PillText>
                  </View>
                </View>
                <Text style={wStyles.itemMeta}>{metaText}</Text>
              </View>
            </View>
          );
        })}
        <View style={wStyles.cardFootnote}>
          <Info size={14} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={wStyles.footnoteIcon} />
          <Text style={wStyles.footnoteText}>Linh kiện do thợ bảo hành riêng. FixHome ghi lại để theo dõi.</Text>
        </View>
      </View>
    </View>
  );
}

let lastWarranty: { orderId: string; coverages: any[]; claims: any[] } | null = null;
/**
 * Leaving the page (or the app going to the background, a picker opening) clears the controller's data on purpose; keep the last read
 * of this order and show it, read-only, while the refresh runs, so the three warranty screens never blank or fall back to a full-page loader.
 */
function useWarrantySnapshot(state: { coverages: any; claims: any }) {
  const orderId = useOrderSession().key?.serviceOrderId;
  const last = lastWarranty?.orderId === orderId ? lastWarranty : null;
  useEffect(() => {
    if (orderId && state.coverages.status === 'ready' && state.claims.status === 'ready') lastWarranty = { orderId, coverages: state.coverages.data, claims: state.claims.data };
  }, [orderId, state.coverages, state.claims]);
  const refreshing = ['loading', 'unloaded'].includes(state.coverages.status) || ['loading', 'unloaded'].includes(state.claims.status);
  const coverages: any[] = state.coverages.status === 'ready' ? state.coverages.data : refreshing ? (last?.coverages ?? []) : [];
  const claims: any[] = state.claims.status === 'ready' ? state.claims.data : refreshing ? (last?.claims ?? []) : [];
  return { coverages, claims, refreshing };
}
export function CustomerWarrantyScreen() {
  const navigation = useNavigation<any>();
  const { controller, state } = useCustomerAftercare('warranty');
  const { snapshot } = useOrderSession();
  const order: any = snapshot?.order?.status === 'ready' ? snapshot.order.data : null;
  const { coverages, claims, refreshing } = useWarrantySnapshot(state);
  const isOpen = (item: any) => !['resolved', 'rejected', 'closed'].includes(String(item.status).toLowerCase());
  // One claim for the whole order, with no line named: the technician finds the fault and names the lines at the inspection.
  const canCreate = coverages.some((coverage: any) => String(coverage.status).toLowerCase() !== 'voided') && !claims.some(isOpen);
  const loaded = state.coverages.status === 'ready' && state.claims.status === 'ready';
  const nothingOpen = !claims.some(isOpen);
  const returnTab = useRoute<any>().params?.returnTab as string | undefined;
  const [showAll, setShowAll] = useState(false);
  const sortedClaims = useMemo(() => sortWarrantyClaimsByPriority(claims as WarrantyClaimView[]), [claims]);
  const openClaims = useMemo(() => sortedClaims.filter(isOpen), [sortedClaims]);
  const activeCoverages = useMemo(
    () => coverages.filter((c: any) => warrantyCoverageUiStatus(c) === 'ACTIVE'),
    [coverages],
  );
  const hasActiveCoverage = activeCoverages.length > 0;
  const latestExpiry = useMemo(() => {
    const candidates = (hasActiveCoverage ? activeCoverages : coverages)
      .map((c: any) => ({ raw: c.expiresAt as string | undefined, ms: c.expiresAt ? new Date(c.expiresAt).getTime() : NaN }))
      .filter((item) => Number.isFinite(item.ms) && !!item.raw)
      .sort((a, b) => b.ms - a.ms);
    return candidates[0]?.raw ?? null;
  }, [activeCoverages, coverages, hasActiveCoverage]);

  const summaryStatus: StatusView = openClaims.length > 0
    ? { label: 'Đang xử lý', tone: 'warning', icon: 'Clock' }
    : hasActiveCoverage
      ? { label: 'Còn hiệu lực', tone: 'success', icon: 'CheckCircle2' }
      : { label: 'Đã hết hạn', tone: 'neutral', icon: 'Minus' };

  return (
    <TaskScreenShell
      title="Bảo hành"
      onBack={() => navigation.goBack()}
      secondary={{ label: 'Làm mới', onPress: () => void controller.loadWarranty(), disabled: state.phase === 'verifying' }}
    >
      {refreshing && !coverages.length ? <Loading /> : null}
      {state.coverages.status === 'error' || state.claims.status === 'error' ? (
        <ReadOnlyNotice tone="error">Chưa tải được thông tin bảo hành. Hãy thử làm mới.</ReadOnlyNotice>
      ) : null}
      {state.coverages.status === 'ready' && coverages.length === 0 ? (
        <ReadOnlyNotice>Đơn này chưa có thông tin phạm vi bảo hành.</ReadOnlyNotice>
      ) : null}

      {coverages.length > 0 ? (
        <View style={wStyles.heroCard}>
          <View style={wStyles.heroHead}>
            <View style={wStyles.heroIdentity}>
              <View style={wStyles.heroIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ShieldCheck size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <View style={wStyles.heroTitleWrap}>
                <Text accessibilityRole="header" style={wStyles.heroTitle}>Bảo hành sau sửa chữa</Text>
                {order ? (
                  <Text style={wStyles.heroMeta} numberOfLines={2}>
                    #{order.code} · {order.serviceName}
                  </Text>
                ) : null}
              </View>
            </View>
            <StatusBadge view={summaryStatus} />
          </View>

          <View style={wStyles.summaryStrip}>
            <View style={wStyles.summaryCell}>
              <Text style={wStyles.summaryLabel}>Đang còn hạn</Text>
              <Text style={wStyles.summaryValue}>{activeCoverages.length}/{coverages.length} hạng mục</Text>
            </View>
            {latestExpiry ? (
              <>
                <View style={wStyles.summaryDivider} />
                <View style={wStyles.summaryCell}>
                  <Text style={wStyles.summaryLabel}>{hasActiveCoverage ? 'Hạn xa nhất' : 'Đã hết hạn ngày'}</Text>
                  <Text style={wStyles.summaryValue}>{formatWarrantyDate(latestExpiry)}</Text>
                </View>
              </>
            ) : null}
          </View>

          {canCreate ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tạo yêu cầu bảo hành"
              onPress={() => navigation.navigate('WarrantyClaimCreate', { returnTab })}
              style={({ pressed }) => [
                wStyles.ctaButton,
                wStyles.ctaShadow,
                pressed && wStyles.pressed,
              ]}
            >
              <ShieldCheck size={18} strokeWidth={iconStroke} color={colors.surface} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <Text style={wStyles.ctaButtonText}>
                {hasActiveCoverage ? 'Yêu cầu bảo hành' : 'Gửi yêu cầu (sau hạn)'}
              </Text>
              <ChevronRight size={18} strokeWidth={iconStroke} color={colors.surface} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            </Pressable>
          ) : loaded ? (
            <ReadOnlyNotice tone={nothingOpen ? 'warning' : 'info'}>
              {nothingOpen
                ? 'Đơn này không còn hạng mục nào có thể tạo yêu cầu bảo hành (bảo hành đã hủy).'
                : openClaims.some(claimNeedsCustomerResponse)
                  ? 'Đang có yêu cầu chờ bạn phản hồi bên dưới. Phản hồi xong mới có thể gửi yêu cầu mới.'
                  : 'Đang có yêu cầu bảo hành chưa hoàn tất. Bạn có thể gửi yêu cầu mới sau khi yêu cầu hiện tại kết thúc.'}
            </ReadOnlyNotice>
          ) : null}
        </View>
      ) : null}

      {sortedClaims.length > 0 ? (
        <View style={wStyles.block}>
          <Text accessibilityRole="header" style={wStyles.blockTitle}>
            Yêu cầu bảo hành ({sortedClaims.length})
          </Text>
          {sortedClaims.map((item) => (
            <WarrantyClaimLinkCard
              key={item.id}
              claim={item}
              onPress={() => navigation.navigate('CustomerWarrantyClaimDetail', { claimId: item.id })}
            />
          ))}
        </View>
      ) : null}

      <WarrantyCoverageList
        title="Hạng mục được bảo hành"
        coverages={coverages}
        expanded={showAll}
        onToggle={() => setShowAll((v) => !v)}
        collapseThreshold={5}
        moreLabel={(hidden) => `Xem thêm ${hidden} hạng mục ›`}
      />

      <PartsCommitments />

      {state.message ? <Status>{state.message}</Status> : null}
    </TaskScreenShell>
  );
}

const CREATE_STEPS = ['Sự cố', 'Lịch hẹn', 'Kiểm tra và gửi'] as const;
/** One claim for the whole order: no warranty line is chosen here, the technician names the faulty ones at the inspection. */
export function WarrantyClaimCreateScreen() {
  const navigation = useNavigation<any>();
  const { controller, state } = useCustomerAftercare('warranty');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [showAllCoverages, setShowAllCoverages] = useState(false);
  // Same as booking: the claim is filled in over three screens, and Back goes one screen back before it leaves.
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  // The visit session comes from the technician's free calendar (PO 29/11/2026).
  const [session, setSession] = useState<{ date: string; slot: 'morning' | 'afternoon' | 'evening' } | null>(null);
  const [picking, setPicking] = useState(false);
  const { coverages: covered } = useWarrantySnapshot(state);
  const { snapshot } = useOrderSession();
  const order: any = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  useEffect(() => () => controller.cancelConfirmation(), [controller]);
  const can = controller.canClaim();
  const confirmed = state.confirmation?.operation === 'warranty-create';
  const busy = ['verifying', 'submitting'].includes(state.phase);
  const locked = busy || state.phase === 'confirming' || state.phase === 'unknown' || !!state.confirmation;
  // Counted like the server and the support form: one emoji is one character.
  const trimmedLen = textLength(description.trim());
  const descError = trimmedLen >= 10 ? validateDescriptionText(description.trim()) : null;

  useEffect(() => {
    if (state.phase !== 'resolved' || state.claims.status !== 'ready') return;
    const claim = state.claims.data.find((item: any) => item.status === 'submitted');
    // replace: Back from the claim must not return to the already-submitted form.
    if (claim) navigation.replace('CustomerWarrantyClaimDetail', { claimId: claim.id });
  }, [navigation, state.phase, state.claims]);

  return (
    <TaskScreenShell
      hideVisitPanel
      title={CREATE_STEPS[stage]}
      progress={{ total: CREATE_STEPS.length, reached: stage + 1 }}
      onBack={() => { if (stage > 0 && !confirmed) { setStage((stage - 1) as 0 | 1); return; } controller.cancelConfirmation(); navigation.goBack(); }}
      primary={confirmed ? {
        label: busy ? 'Đang gửi…' : 'Xác nhận gửi yêu cầu',
        disabled: busy || state.phase !== 'confirming',
        onPress: () => void controller.submitConfirmation(),
      } : state.phase === 'unknown' ? {
        label: 'Kiểm tra lại',
        disabled: false,
        accessibilityHint: 'Đọc lại kết quả gửi yêu cầu bảo hành từ máy chủ',
        onPress: () => void controller.verify(),
      } : stage === 0 ? {
        label: 'Tiếp tục',
        disabled: locked || !can || trimmedLen < 10 || !!descError,
        onPress: () => setStage(1),
      } : stage === 1 ? {
        label: 'Tiếp tục',
        disabled: locked || !session,
        onPress: () => setStage(2),
      } : {
        label: busy ? 'Đang kiểm tra…' : 'Kiểm tra yêu cầu',
        disabled: locked || !RETRYABLE_PHASES.includes(state.phase) || !can || !session || trimmedLen < 10 || !!descError,
        accessibilityHint: !can ? 'Chưa xác minh phạm vi bảo hành hoặc không đủ điều kiện' : 'Kiểm tra điều kiện trước khi gửi',
        onPress: () => void controller.prepareClaim({
          description: description.trim(),
          ...(session ? { preferredDate: session.date, preferredSlot: session.slot } : {}),
          ...(photos.length ? { evidenceRefs: photos } : {}),
        }),
      }}
      secondary={{
        label: confirmed ? 'Sửa nội dung' : 'Quay lại',
        disabled: busy,
        onPress: () => {
          if (confirmed) controller.cancelConfirmation();
          else if (stage > 0) setStage((stage - 1) as 0 | 1);
          else { controller.cancelConfirmation(); navigation.goBack(); }
        },
      }}
    >
      {!covered.length ? (
        // Bug 412: a failed read used to spin here forever with nothing to press.
        state.coverages.status === 'error' || state.claims.status === 'error' ? (
          <>
            <ReadOnlyNotice tone="error">Chưa tải được phạm vi bảo hành của đơn. Hãy thử lại.</ReadOnlyNotice>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tải lại phạm vi bảo hành" disabled={state.phase === 'verifying'} onPress={() => void controller.loadWarranty()} style={wStyles.retryButton}>
              <Text style={wStyles.retryText}>Thử lại</Text>
            </TouchableOpacity>
          </>
        ) : state.coverages.status === 'ready' ? (
          <ReadOnlyNotice>Đơn này chưa có thông tin phạm vi bảo hành.</ReadOnlyNotice>
        ) : (
          <Loading>Đang xác minh phạm vi bảo hành…</Loading>
        )
      ) : (
        <>
          {stage === 0 ? <>
          {order ? (
            <Section title="Đơn sửa chữa">
              <DetailRow label="Mã đơn" value={`#${order.code} · ${order.serviceName}`} />
              {order.technician?.fullName ? <DetailRow label="Kỹ thuật viên" value={order.technician.fullName} /> : null}
            </Section>
          ) : null}

          <WarrantyCoverageList
            title="Hạng mục bảo hành"
            coverages={covered}
            expanded={showAllCoverages}
            onToggle={() => setShowAllCoverages((v) => !v)}
            collapseThreshold={3}
            moreLabel={(hidden) => `Xem đầy đủ (và ${hidden} hạng mục khác) ›`}
          />

          <PartsCommitments />

          {covered.every((item: any) => String(item.status).toLowerCase() === 'expired') ? (
            <ReadOnlyNotice tone="warning">
              Các hạng mục của đơn này đã hết hạn bảo hành. Bạn vẫn có thể gửi yêu cầu, quản lý dịch vụ FixHome sẽ xem xét và phản hồi hướng hỗ trợ.
            </ReadOnlyNotice>
          ) : null}

          <ReadOnlyNotice>
            Một yêu cầu áp dụng cho cả đơn. Kỹ thuật viên sẽ kiểm tra và xác định lỗi do tay nghề hay không.
          </ReadOnlyNotice>

          <View style={wStyles.inputCard}>
            <View style={wStyles.inputHeader}>
              <Text style={wStyles.inputLabel}>Mô tả sự cố bạn gặp phải *</Text>
              <Text style={[wStyles.charCount, { color: trimmedLen < 10 ? colors.textSecondary : colors.success }]}>
                {trimmedLen < 10 ? `${trimmedLen} ký tự · cần ít nhất 10` : `${trimmedLen} ký tự`}
              </Text>
            </View>
            <TextInput
              accessibilityLabel="Mô tả sự cố"
              value={description}
              editable={!locked}
              onChangeText={setDescription}
              multiline
              maxLength={2000}
              placeholder="Mô tả cụ thể hiện tượng lỗi lặp lại (ví dụ: máy lại bị rò nước ở vị trí cũ...)"
              placeholderTextColor={colors.muted}
              style={[field, { minHeight: 120 }]}
            />
          </View>

          </> : null}

          {stage === 1 ? <View style={wStyles.inputCard}>
            <Text style={wStyles.inputLabel}>Chọn buổi hẹn kiểm tra *</Text>
            <Text style={wStyles.inputHint}>Chọn ngày và khung giờ rảnh của kỹ thuật viên để đến kiểm tra tại nhà.</Text>
            <Pressable
              accessibilityRole="button"
              testID="warranty-pick-session"
              disabled={locked || !order?.id}
              onPress={() => setPicking(true)}
              style={({ pressed }) => [
                wStyles.sessionPickerBtn,
                {
                  borderColor: session ? colors.primary : colors.border,
                  backgroundColor: session ? colors.primarySoft : colors.background,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <CalendarClock size={20} strokeWidth={iconStroke} color={session ? colors.primaryStrong : colors.textSecondary} />
              <Text style={[wStyles.sessionPickerText, { color: session ? colors.primaryDark : colors.textSecondary }]}>
                {session ? `${SLOT_SHORT[session.slot]}, ${formatDayKey(session.date)}` : 'Chọn buổi từ lịch rảnh của kỹ thuật viên'}
              </Text>
              <Text style={linkText}>{session ? 'Đổi buổi' : 'Chọn buổi'}</Text>
            </Pressable>
          </View> : null}

          {stage === 0 ? <View style={wStyles.inputCard}>
            <WarrantyPhotos
              urls={photos}
              onChange={setPhotos}
              onUploaded={(urls) => controller.registerUploadedPhotos(urls)}
              disabled={locked}
            />
          </View> : null}

          {stage === 2 ? <>
            <Section title="Tóm tắt yêu cầu">
              {order ? <DetailRow label="Đơn sửa chữa" value={`#${order.code} · ${order.serviceName}`} /> : null}
              <DetailRow label="Mô tả sự cố" value={description.trim()} />
              <DetailRow label="Buổi hẹn kiểm tra" value={session ? `${SLOT_SHORT[session.slot]}, ${formatDayKey(session.date)}` : 'Chưa chọn'} />
              <DetailRow label="Ảnh đính kèm" value={photos.length ? `${photos.length} ảnh` : 'Không có'} />
            </Section>
            {confirmed || locked ? null : (
              <View style={wStyles.editRow}>
                <Pressable
                  accessibilityRole="button"
                  testID="warranty-edit-incident"
                  onPress={() => setStage(0)}
                  style={({ pressed }) => [wStyles.editChip, pressed && wStyles.editChipPressed]}
                >
                  <Pencil size={14} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <Text style={wStyles.editChipText}>Sửa mô tả & ảnh</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  testID="warranty-edit-session"
                  onPress={() => setStage(1)}
                  style={({ pressed }) => [wStyles.editChip, pressed && wStyles.editChipPressed]}
                >
                  <CalendarClock size={14} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <Text style={wStyles.editChipText}>Đổi buổi hẹn</Text>
                </Pressable>
              </View>
            )}
          </> : null}

          {confirmed || locked ? null : stage === 0 ? (
            trimmedLen < 10 ? <ReadOnlyNotice>Nhập mô tả sự cố từ 10 ký tự để tiếp tục.</ReadOnlyNotice>
              : descError ? <ReadOnlyNotice tone="error">{descError}</ReadOnlyNotice>
                : !can ? <ReadOnlyNotice tone="warning">Chưa thể tạo yêu cầu. Hãy làm mới thông tin phạm vi hoặc kiểm tra yêu cầu đang mở.</ReadOnlyNotice> : null
          ) : stage === 1 && !session ? (
            <ReadOnlyNotice>Chọn một buổi hẹn kiểm tra từ lịch rảnh của kỹ thuật viên.</ReadOnlyNotice>
          ) : null}
        </>
      )}

      {confirmed ? <ReadOnlyNotice tone="info">Yêu cầu sẽ được gửi với phạm vi đã chọn và mô tả bạn vừa nhập.</ReadOnlyNotice> : null}
      {state.message ? <Status>{state.message}</Status> : null}
      {order?.id ? (
        <WarrantySlotSheet
          orderId={order.id}
          visible={picking}
          title="Chọn buổi hẹn bảo hành"
          confirmLabel="Chọn buổi này"
          onClose={() => setPicking(false)}
          onPick={(picked) => { setSession(picked); setPicking(false); }}
        />
      ) : null}
    </TaskScreenShell>
  );
}

const linkText = { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' as const };
const wStyles = StyleSheet.create({
  retryButton: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  retryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 12,
  },
  heroHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  heroIdentity: {
    flex: 1,
    minWidth: 180,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heroIconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  heroTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.text,
  },
  heroMeta: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 12,
  },
  summaryCell: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  summaryDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  summaryLabel: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  summaryValue: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  ctaButton: {
    minHeight: 48,
    borderRadius: 14,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.primaryStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ctaShadow: {
    shadowColor: colors.primaryStrong,
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  ctaButtonText: {
    color: colors.surface,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    includeFontPadding: false,
  },
  pressed: {
    opacity: 0.82,
  },
  block: {
    gap: 10,
  },
  blockTitle: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    marginTop: spacing.xs,
  },
  group: {
    gap: spacing.sm,
  },
  groupHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    paddingHorizontal: 2,
  },
  groupTitle: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
  },
  countPill: {
    minWidth: 22,
    height: 20,
    borderRadius: 999,
    paddingHorizontal: 7,
    backgroundColor: colors.divider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillText: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
  },
  itemIconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  itemBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  itemTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    color: colors.text,
  },
  itemMeta: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  termPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2,
    minHeight: 22,
    justifyContent: 'center',
  },
  termPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 4,
    borderRadius: 4,
    backgroundColor: colors.divider,
    overflow: 'hidden',
    marginTop: 4,
  },
  progressFill: {
    height: 4,
    borderRadius: 4,
  },
  cardFootnote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.divider,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  footnoteIcon: {
    marginTop: 2,
  },
  footnoteText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  cardToggleRow: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  inputCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  inputHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inputLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.text,
  },
  inputHint: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  editRow: {
    flexDirection: 'row',
    gap: 10,
  },
  editChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primaryTint,
    backgroundColor: colors.primarySoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  editChipPressed: {
    opacity: 0.78,
  },
  editChipText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.primaryStrong,
  },
  charCount: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  sessionPickerBtn: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sessionPickerText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
});
