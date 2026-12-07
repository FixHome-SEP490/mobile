import React, { useEffect, useMemo, useState } from 'react';
import {
  claimNeedsCustomerResponse,
  formatWarrantyDate,
  inspectionResultLabel,
  notCoveredReasonLabel,
  outcomeLabel,
  sortWarrantyClaimsByPriority,
  warrantyClaimDisplayMeta,
  warrantyCoverageKindLabel,
  warrantyCoverageShortName,
  warrantyCoverageUiStatus,
  warrantyCustomerPromptCopy,
} from '../../../screens/customer/customer-warranty';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CalendarClock, ChevronRight, ShieldCheck } from 'lucide-react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useCustomerAftercare } from '../customer/useCustomerAftercare';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { WarrantyPhotos } from './WarrantyPhotos';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { vnDateTimeString } from '../../../utils/vn-time';
import { formatVnd } from '../../../utils/format';
import { formatReviewComment } from '../../../utils/review-tags';
import { ordersApi, type ServiceOrderItem, type WarrantyClaimView, type WarrantyTrackingResponse } from '../../../api/orders.api';
import OrderReviewCard from '../../../components/customer/OrderReviewCard';
import { validateDescriptionText } from '../../../utils/input-validation';
import PublicOrderTrackingMap from '../../../screens/guest/PublicOrderTrackingMap';
import WarrantySlotSheet from '../../../components/WarrantySlotSheet';
import WarrantyClaimLinkCard from '../../../components/customer/WarrantyClaimLinkCard';
import WarrantyNextStepBanner from '../../../components/customer/WarrantyNextStepBanner';
import PillText from '../../../components/PillText';
import { SLOT_SHORT } from '../../../utils/booking-session';
import { formatDayKey } from '../../../screens/customer/warranty-timeline';

const label = { color: colors.text, fontSize: 15, lineHeight: 22 };
const coverageLabel: Record<string, string> = { active: 'Còn hiệu lực', expired: 'Đã hết hạn', voided: 'Đã hủy', pending: 'Đang chờ xác minh' };
/** What happens next, in the customer's words, for a claim that is not waiting for them. */
const nextStep: Record<string, string> = {
  submitted: 'Đang chờ kỹ thuật viên nhận yêu cầu. Bạn sẽ nhận thông báo khi có tiến triển.',
  accepted: 'Kỹ thuật viên đã nhận yêu cầu. Hãy giữ liên lạc và có mặt theo lịch kiểm tra.',
  inspected: 'Kỹ thuật viên đã kiểm tra. Quản lý dịch vụ đang xem xét kết quả.',
  in_progress: 'Quản lý dịch vụ đã duyệt. Kỹ thuật viên đang xử lý bảo hành cho bạn.',
  disputed: 'Phản hồi của bạn đang được quản lý dịch vụ xem xét.',
  resolved: 'Yêu cầu bảo hành đã hoàn tất.',
  rejected: 'Yêu cầu không được bảo hành. Xem phản hồi bên dưới.',
};
const claimLabel = (claim: { status: string; customerResponse?: 'agreed' | 'disputed' | null }) => warrantyClaimDisplayMeta(claim as never).label;
const field = { minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' as const };
function Status({ children }: { children: React.ReactNode }) { return <ReadOnlyNotice>{children}</ReadOnlyNotice>; }
function Loading({ children = 'Đang tải dữ liệu…' }: { children?: string }) { return <Status>{children}</Status>; }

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
    : {
        label: busy ? 'Đang kiểm tra…' : 'Chuẩn bị gửi đánh giá',
        disabled: locked || state.phase !== 'idle' || !can || !Number.isInteger(rating) || formattedComment.length > 2000,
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
        <ReadOnlyNotice tone="error">Chưa tải được đánh giá. Hãy quay lại và mở lại màn hình này để thử lại.</ReadOnlyNotice>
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
  // One claim for the whole order, filed on the free item covered longest (matches Web WarrantyClaimModal).
  const free = coverages.filter((coverage: any) => String(coverage.status).toLowerCase() !== 'voided' && !claims.some((item: any) => item.warrantyCoverageId === coverage.id && isOpen(item)));
  const rank = (coverage: any) => (String(coverage.status).toLowerCase() === 'expired' ? 0 : 1) * 1e15 + (Date.parse(coverage.expiresAt) || 0);
  const best = [...free].sort((x: any, y: any) => rank(y) - rank(x))[0] as any;
  const loaded = state.coverages.status === 'ready' && state.claims.status === 'ready';
  const nothingOpen = !claims.some(isOpen);
  const returnTab = useRoute<any>().params?.returnTab as string | undefined;
  const [showAll, setShowAll] = useState(false);

  const sortedClaims = useMemo(() => sortWarrantyClaimsByPriority(claims as WarrantyClaimView[]), [claims]);
  const openClaims = useMemo(() => sortedClaims.filter(isOpen), [sortedClaims]);
  const hasActiveCoverage = useMemo(
    () => coverages.some((c: any) => warrantyCoverageUiStatus(c) === 'ACTIVE'),
    [coverages],
  );

  const summaryStatus = openClaims.length > 0
    ? { label: 'Đang xử lý bảo hành', tone: colors.tone.warning }
    : hasActiveCoverage
      ? { label: 'Còn hiệu lực', tone: colors.tone.success }
      : { label: 'Đã hết hạn', tone: colors.tone.neutral };

  const coverageTitle = (coverageId: string) => {
    const cov = coverages.find((c: any) => c.id === coverageId);
    return cov ? warrantyCoverageShortName(cov) : 'Yêu cầu bảo hành';
  };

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

      {/* Hero summary matching Web CustomerOrderDetailPage warranty section */}
      {coverages.length > 0 ? (
        <View style={wStyles.heroCard}>
          <View style={wStyles.heroTop}>
            <View style={[wStyles.heroIconTile, { backgroundColor: colors.primarySoft }]}>
              <ShieldCheck size={iconSize.md} strokeWidth={iconStroke} color={colors.primaryStrong} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <View style={wStyles.heroTitleRow}>
                <Text accessibilityRole="header" style={wStyles.heroTitle}>Bảo hành sau sửa chữa</Text>
                <View style={[wStyles.pill, { backgroundColor: summaryStatus.tone.bg }]}>
                  <PillText style={[wStyles.pillText, { color: summaryStatus.tone.text }]}>{summaryStatus.label}</PillText>
                </View>
              </View>
              {order ? (
                <Text style={wStyles.heroMeta} numberOfLines={1}>
                  #{order.code} · {order.serviceName}
                </Text>
              ) : null}
            </View>
          </View>

          {best ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tạo yêu cầu bảo hành"
              onPress={() => navigation.navigate('WarrantyClaimCreate', { coverageId: best.id, returnTab })}
              style={({ pressed }) => [
                wStyles.ctaButton,
                { backgroundColor: colors.primaryStrong, opacity: pressed ? 0.88 : 1 },
              ]}
            >
              <ShieldCheck size={18} strokeWidth={iconStroke} color="#FFFFFF" />
              <Text style={wStyles.ctaButtonText}>
                {hasActiveCoverage ? 'Yêu cầu bảo hành' : 'Gửi yêu cầu (sau hạn)'}
              </Text>
              <ChevronRight size={18} strokeWidth={iconStroke} color="#FFFFFF" />
            </Pressable>
          ) : loaded ? (
            <ReadOnlyNotice tone={nothingOpen ? 'warning' : 'info'}>
              {nothingOpen
                ? 'Đơn này không còn hạng mục nào có thể tạo yêu cầu bảo hành (bảo hành đã hủy).'
                : 'Đơn này đang có yêu cầu bảo hành chưa xử lý xong.'}
            </ReadOnlyNotice>
          ) : null}
        </View>
      ) : null}

      {/* Needs customer response callout + tappable claim cards (Web WarrantyClaimLink flow) */}
      {sortedClaims.length > 0 ? (
        <View style={wStyles.block}>
          <Text accessibilityRole="header" style={wStyles.blockTitle}>
            Yêu cầu bảo hành ({sortedClaims.length})
          </Text>
          {sortedClaims.map((item) => {
            const waiting = claimNeedsCustomerResponse(item);
            return (
              <View key={item.id} style={{ gap: 8 }}>
                {waiting ? (
                  <WarrantyNextStepBanner
                    compact
                    step={{
                      title: warrantyCustomerPromptCopy(item).question,
                      text: 'Chạm vào thẻ bên dưới để xem chi tiết và gửi phản hồi.',
                      tone: 'warning',
                      urgent: true,
                    }}
                  />
                ) : null}
                <WarrantyClaimLinkCard
                  claim={item}
                  coverageLabel={coverageTitle(item.warrantyCoverageId)}
                  onPress={() => navigation.navigate('CustomerWarrantyClaimDetail', { claimId: item.id })}
                />
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Covered items breakdown (Web orderWarranties list) */}
      {coverages.length > 0 ? (
        <Section title={`Hạng mục được bảo hành (${coverages.length})`}>
          {(showAll || coverages.length <= 5 ? coverages : coverages.slice(0, 3)).map((coverage: any, idx: number, arr: any[]) => {
            const days = Number(coverage.warrantyDaysSnapshot) || 0;
            const uiStatus = warrantyCoverageUiStatus(coverage);
            const active = uiStatus === 'ACTIVE';
            const voided = uiStatus === 'VOIDED';
            const kind = warrantyCoverageKindLabel(coverage.itemType);
            const statusTone = active ? colors.tone.success : voided ? colors.tone.danger : colors.tone.neutral;
            const statusText = active ? 'Còn hạn' : voided ? 'Đã hủy' : coverageLabel[String(coverage.status).toLowerCase()] || 'Hết hạn';
            return (
              <View
                key={coverage.id}
                style={[
                  wStyles.coverageRow,
                  idx === arr.length - 1 && coverages.length <= 5 && { borderBottomWidth: 0 },
                ]}
              >
                <View style={wStyles.coverageTop}>
                  <View style={wStyles.coverageTitleWrap}>
                    {kind ? (
                      <View style={[wStyles.kindChip, { backgroundColor: colors.divider }]}>
                        <PillText style={[wStyles.kindChipText, { color: colors.textSecondary }]}>{kind}</PillText>
                      </View>
                    ) : null}
                    <Text style={wStyles.coverageTitle}>{coverage.itemDescription || coverage.note || 'Bảo hành của đơn'}</Text>
                  </View>
                  <View style={[wStyles.pill, { backgroundColor: statusTone.bg }]}>
                    <PillText style={[wStyles.pillText, { color: statusTone.text }]}>{statusText}</PillText>
                  </View>
                </View>
                <Text style={wStyles.coverageMeta}>
                  {days ? `Bảo hành ${days} ngày` : 'Bảo hành theo chính sách'}
                  {coverage.expiresAt ? ` · hết hạn ${formatWarrantyDate(coverage.expiresAt)}` : ''}
                </Text>
                {coverage.startsAt ? (
                  <Text style={wStyles.coverageSub}>Từ {formatWarrantyDate(coverage.startsAt)}</Text>
                ) : null}
              </View>
            );
          })}
          {coverages.length > 5 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowAll((v) => !v)}
              style={wStyles.toggleRow}
            >
              <Text style={linkText}>{showAll ? 'Thu gọn ›' : `Xem thêm ${coverages.length - 3} hạng mục ›`}</Text>
            </Pressable>
          ) : null}
        </Section>
      ) : null}

      {state.message ? <Status>{state.message}</Status> : null}
    </TaskScreenShell>
  );
}

export function WarrantyClaimCreateScreen() {
  const route = useRoute<any>(); const coverageId = route.params?.coverageId as string | undefined;
  return <WarrantyClaimCreateForCoverage key={coverageId ?? 'missing'} coverageId={coverageId} />;
}

function WarrantyClaimCreateForCoverage({ coverageId }: { coverageId?: string }) {
  const navigation = useNavigation<any>();
  const { controller, state } = useCustomerAftercare('warranty');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [showAllCoverages, setShowAllCoverages] = useState(false);
  // The visit session comes from the technician's free calendar (PO 29/11/2026).
  const [session, setSession] = useState<{ date: string; slot: 'morning' | 'afternoon' | 'evening' } | null>(null);
  const [picking, setPicking] = useState(false);
  const { coverages: covered } = useWarrantySnapshot(state);
  const { snapshot } = useOrderSession();
  const order: any = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  useEffect(() => () => controller.cancelConfirmation(), [controller]);
  const coverage = useMemo(() => covered.find((item: any) => item.id === coverageId) ?? null, [covered, coverageId]);
  const can = !!coverageId && controller.canClaim(coverageId);
  const confirmed = state.confirmation?.operation === 'warranty-create';
  const busy = ['verifying', 'submitting'].includes(state.phase);
  const locked = busy || state.phase === 'confirming' || state.phase === 'unknown' || !!state.confirmation;
  const trimmedLen = description.trim().length;
  const descError = trimmedLen >= 10 ? validateDescriptionText(description.trim()) : null;

  useEffect(() => {
    if (state.phase !== 'resolved' || !coverageId || state.claims.status !== 'ready') return;
    const claim = state.claims.data.find((item: any) => item.warrantyCoverageId === coverageId && item.status === 'submitted');
    if (claim) navigation.navigate('CustomerWarrantyClaimDetail', { claimId: claim.id });
  }, [navigation, state.phase, state.claims, coverageId]);

  const listedCoverages = showAllCoverages ? covered : covered.slice(0, 3);

  return (
    <TaskScreenShell
      hideVisitPanel
      title="Tạo yêu cầu bảo hành"
      onBack={() => { controller.cancelConfirmation(); navigation.goBack(); }}
      primary={confirmed ? {
        label: busy ? 'Đang gửi…' : 'Xác nhận gửi yêu cầu',
        disabled: busy || state.phase !== 'confirming',
        onPress: () => void controller.submitConfirmation(),
      } : {
        label: busy ? 'Đang kiểm tra…' : 'Kiểm tra yêu cầu',
        disabled: locked || state.phase !== 'idle' || !can || !session || trimmedLen < 10 || !!descError,
        accessibilityHint: !can ? 'Chưa xác minh phạm vi bảo hành hoặc không đủ điều kiện' : 'Kiểm tra điều kiện trước khi gửi',
        onPress: () => coverageId && void controller.prepareClaim({
          warrantyCoverageId: coverageId,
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
          else { controller.cancelConfirmation(); navigation.goBack(); }
        },
      }}
    >
      {!coverage ? (
        <Loading>Đang xác minh phạm vi bảo hành…</Loading>
      ) : (
        <>
          {order ? (
            <Section title="Đơn sửa chữa">
              <DetailRow label="Mã đơn" value={`#${order.code} · ${order.serviceName}`} />
              {order.technician?.fullName ? <DetailRow label="Kỹ thuật viên" value={order.technician.fullName} /> : null}
            </Section>
          ) : null}

          <Section title={`Hạng mục bảo hành (${covered.length})`}>
            {listedCoverages.map((item: any, idx: number) => {
              const kind = warrantyCoverageKindLabel(item.itemType);
              return (
                <View
                  key={item.id}
                  style={[
                    wStyles.coverageRow,
                    idx === listedCoverages.length - 1 && covered.length <= 3 && { borderBottomWidth: 0 },
                  ]}
                >
                  <View style={wStyles.coverageTitleWrap}>
                    {kind ? (
                      <View style={[wStyles.kindChip, { backgroundColor: colors.divider }]}>
                        <PillText style={[wStyles.kindChipText, { color: colors.textSecondary }]}>{kind}</PillText>
                      </View>
                    ) : null}
                    <Text style={wStyles.coverageTitle}>{item.itemDescription || item.note || 'Bảo hành của đơn'}</Text>
                  </View>
                  <Text style={wStyles.coverageMeta}>
                    {item.warrantyDaysSnapshot ? `Bảo hành ${item.warrantyDaysSnapshot} ngày` : 'Thời hạn bảo hành theo đơn'}
                    {item.expiresAt ? ` · đến ${vnDateTimeString(item.expiresAt)}` : ''} · {coverageLabel[String(item.status).toLowerCase()] || 'Chưa xác định'}
                  </Text>
                </View>
              );
            })}
            {covered.length > 3 ? (
              <Pressable accessibilityRole="button" onPress={() => setShowAllCoverages((v) => !v)} style={wStyles.toggleRow}>
                <Text style={linkText}>
                  {showAllCoverages ? 'Thu gọn ›' : `Xem đầy đủ (và ${covered.length - 3} hạng mục khác) ›`}
                </Text>
              </Pressable>
            ) : null}
          </Section>

          {coverage.status === 'expired' ? (
            <ReadOnlyNotice tone="warning">
              Hạng mục này đã hết hạn bảo hành. Bạn vẫn có thể gửi yêu cầu, quản lý dịch vụ FixHome sẽ xem xét và phản hồi hướng hỗ trợ.
            </ReadOnlyNotice>
          ) : null}

          <ReadOnlyNotice>
            Một yêu cầu áp dụng cho cả đơn. Kỹ thuật viên sẽ kiểm tra và xác định lỗi do công hay do linh kiện.
          </ReadOnlyNotice>

          <View style={wStyles.inputCard}>
            <View style={wStyles.inputHeader}>
              <Text style={wStyles.inputLabel}>Mô tả sự cố bạn gặp phải *</Text>
              <Text style={[wStyles.charCount, { color: trimmedLen < 10 ? colors.textSecondary : colors.success }]}>
                {trimmedLen < 10 ? `${trimmedLen}/10 · cần ít nhất 10 ký tự` : `${trimmedLen} ký tự`}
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

          <View style={wStyles.inputCard}>
            <Text style={wStyles.inputLabel}>Chọn buổi hẹn kiểm tra *</Text>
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
          </View>

          <View style={wStyles.inputCard}>
            <WarrantyPhotos
              urls={photos}
              onChange={setPhotos}
              onUploaded={(urls) => controller.registerUploadedPhotos(urls)}
              disabled={locked}
            />
          </View>

          {confirmed || locked ? null : trimmedLen < 10 ? (
            <ReadOnlyNotice>Nhập mô tả sự cố từ 10 ký tự để kiểm tra và gửi yêu cầu.</ReadOnlyNotice>
          ) : descError ? (
            <ReadOnlyNotice tone="error">{descError}</ReadOnlyNotice>
          ) : !can ? (
            <ReadOnlyNotice tone="warning">Chưa thể tạo yêu cầu. Hãy làm mới thông tin phạm vi hoặc kiểm tra yêu cầu đang mở.</ReadOnlyNotice>
          ) : !session ? (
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

export function CustomerWarrantyClaimScreen() {
  const route = useRoute<any>(); const claimId = route.params?.claimId as string | undefined;
  return <CustomerWarrantyClaimForId key={claimId ?? 'missing'} claimId={claimId} />;
}

function Photos({ urls, name }: { urls: string[] | null; name: string }) {
  return urls?.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 }}>
    {urls.map((url, index) => <Image key={url} source={{ uri: url }} accessibilityIgnoresInvertColors accessibilityLabel={`${name} ${index + 1}`} style={{ width: 72, height: 72, borderRadius: 10 }} />)}
  </View> : null;
}
/** What the service manager approved and what the technician found and did; shown only once the claim is decided. */
function InspectionResult({ claim }: { claim: WarrantyClaimView }) {
  const i = claim.inspection; if (!i) return null;
  return <Section title="Kết quả kiểm tra">
    <DetailRow label="Kết luận" value={inspectionResultLabel[i.result] ?? 'Chưa xác định'} />
    {i.result === 'not_covered' && i.reasonCode ? <DetailRow label="Lý do" value={notCoveredReasonLabel[i.reasonCode] ?? 'Lý do khác'} /> : null}
    {i.findings ? <DetailRow label="Chẩn đoán của kỹ thuật viên" value={i.findings} /> : null}
    <Photos urls={i.evidenceRefs} name="Ảnh kiểm tra" />
    {i.reServiceNotes ? <DetailRow label="Kỹ thuật viên ghi chú sau khi xử lý" value={i.reServiceNotes} /> : null}
    <Photos urls={i.reServiceEvidenceRefs} name="Ảnh sau xử lý" />
    {claim.outcomeCode ? <DetailRow label="Kết cục" value={outcomeLabel[claim.outcomeCode]} /> : null}
    {claim.outcomeCode === 'unfixed' && claim.refundAmount ? <DetailRow label="Đã hoàn vào ví" value={formatVnd(claim.refundAmount)} /> : null}
  </Section>;
}

/** Customer-safe timeline, en-route live map (15s polling while moving), and before/after site photos. Never shows coordinates text, face similarity, or face photos. */
function WarrantyProofSection({ claim }: { claim: WarrantyClaimView }) {
  const p = claim.proof;
  const trackingActive = !!p?.enRouteAt && !p.arrivedAt;
  const [tracking, setTracking] = useState<WarrantyTrackingResponse | null>(null);
  useEffect(() => {
    if (!trackingActive) return;
    let alive = true;
    const poll = () => {
      ordersApi.getWarrantyClaimTracking(claim.id).then(res => { if (alive) setTracking(res); }).catch(() => undefined);
    };
    poll();
    const timer = setInterval(poll, 15_000);
    return () => { alive = false; clearInterval(timer); };
  }, [claim.id, trackingActive]);
  if (!p) return null;
  if (!p.enRouteAt && !p.arrivedAt && !p.faceVerified && !p.beforePhotos.length && !p.afterPhotos.length) return null;
  return <Section title="Minh chứng tại hiện trường">
    {p.enRouteAt ? <DetailRow label="Bắt đầu di chuyển" value={vnDateTimeString(p.enRouteAt)} /> : null}
    {trackingActive && tracking?.technicianLocation ? <PublicOrderTrackingMap technicianLocation={tracking.technicianLocation} destination={tracking.destination} /> : null}
    {trackingActive && !tracking?.technicianLocation ? <Status>Kỹ thuật viên đang di chuyển tới địa chỉ bảo hành.</Status> : null}
    {p.arrivedAt ? <DetailRow label="Đã có mặt kiểm tra" value={p.distanceMeters !== null ? `${vnDateTimeString(p.arrivedAt)} (cách điểm hẹn ${Math.round(p.distanceMeters)} m)` : vnDateTimeString(p.arrivedAt)} /> : null}
    {p.faceVerified ? <DetailRow label="Xác minh kỹ thuật viên" value="Đã xác minh khuôn mặt tại điểm hẹn" /> : null}
    {p.beforePhotos.length ? <View style={{ gap: 4 }}><Text style={{ ...label, fontWeight: '700' }}>Ảnh hiện trường trước sửa</Text><Photos urls={p.beforePhotos} name="Ảnh hiện trường trước sửa" /></View> : null}
    {p.afterPhotos.length ? <View style={{ gap: 4 }}><Text style={{ ...label, fontWeight: '700' }}>Ảnh sau khi bảo hành</Text><Photos urls={p.afterPhotos} name="Ảnh sau bảo hành" /></View> : null}
  </Section>;
}

function CustomerWarrantyClaimForId({ claimId }: { claimId?: string }) {
  const navigation = useNavigation<any>(); const { controller, state } = useCustomerAftercare('warranty');
  useEffect(() => () => controller.cancelConfirmation(), [controller]);
  const { claims: known } = useWarrantySnapshot(state);
  const claim = known.find((item: any) => item.id === claimId) ?? null;
  const [decision, setDecision] = useState<'agree' | 'dispute' | null>(null); const [choice, setChoice] = useState<'agree' | 'dispute' | null>(null); const [note, setNote] = useState('');
  const confirmed = state.confirmation?.operation === 'warranty-respond-agree' || state.confirmation?.operation === 'warranty-respond-dispute';
  const busy = ['verifying', 'submitting'].includes(state.phase); const locked = busy || state.phase === 'confirming' || state.phase === 'unknown' || !!state.confirmation; const can = !!claimId && controller.canRespond(claimId);
  const prepare = (next: 'agree' | 'dispute') => { setDecision(next); void controller.prepareResponse(claimId!, { decision: next, ...(note.trim() ? { note: note.trim() } : {}) }); };
  const { snapshot } = useOrderSession(); const order: any = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const copy = warrantyCustomerPromptCopy(claim ?? ({} as any));
  return <TaskScreenShell hideVisitPanel title="Yêu cầu bảo hành" onBack={() => { controller.cancelConfirmation(); navigation.goBack(); }} primary={confirmed ? { label: busy ? 'Đang gửi…' : 'Xác nhận phản hồi', disabled: busy || state.phase !== 'confirming', onPress: () => void controller.submitConfirmation() } : claim?.status === 'awaiting_customer' && !claim.customerResponse && can ? { label: 'Gửi phản hồi', disabled: locked || !choice || (choice === 'dispute' && note.trim().length < 10), onPress: () => choice && prepare(choice) } : undefined} secondary={{ label: confirmed ? 'Sửa nội dung' : 'Quay lại', disabled: busy, onPress: () => { if (confirmed) { controller.cancelConfirmation(); setDecision(null); } else { controller.cancelConfirmation(); navigation.goBack(); } } }}>
    {!claim ? state.claims.status === 'error' ? <Status>Không tải được yêu cầu bảo hành. Hãy quay lại và mở lại chi tiết.</Status> : <Loading>Đang tải yêu cầu bảo hành…</Loading> : <>
      <Section title="Thông tin yêu cầu">
      {order ? <DetailRow label="Đơn sửa chữa" value={`#${order.code} · ${order.serviceName}`} /> : null}
      <DetailRow label="Tình trạng" value={claimLabel(claim)} />
      {claim.technician?.fullName ? <DetailRow label="Kỹ thuật viên" value={claim.technician.fullName} /> : null}
      <DetailRow label="Gửi ngày" value={vnDateTimeString(claim.submittedAt)} />
      {claim.inspectionScheduledAt ? <DetailRow label="Lịch kiểm tra" value={vnDateTimeString(claim.inspectionScheduledAt)} /> : null}
      <DetailRow label="Mô tả" value={claim.description} />
      {claim.resolutionNotes ? <DetailRow label="Phản hồi" value={claim.resolutionNotes} /> : null}
      {claim.resolvedAt ? <DetailRow label="Hoàn tất" value={vnDateTimeString(claim.resolvedAt)} /> : null}
      {claim.evidenceRefs?.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 }}>
        {claim.evidenceRefs.map((url: string, index: number) => <Image key={url} source={{ uri: url }} accessibilityIgnoresInvertColors accessibilityLabel={`Ảnh đính kèm ${index + 1}`} style={{ width: 72, height: 72, borderRadius: 10 }} />)}
      </View> : null}
      </Section>
      <InspectionResult claim={claim} />
      <WarrantyProofSection claim={claim} />
      {claim.status === 'awaiting_customer' || claim.customerResponse ? <Section title="Phản hồi của bạn"><DetailRow label="Trạng thái" value={claim.customerResponse === 'agreed' ? 'Đã đồng ý' : claim.customerResponse === 'disputed' ? 'Đã gửi phản hồi vấn đề' : 'Chưa phản hồi'} /></Section> : null}
      {claim.submittedAfterExpiry ? <Status>Yêu cầu được gửi sau khi phạm vi bảo hành hết hạn. Quản lý dịch vụ sẽ quyết định việc tiếp nhận và xử lý.</Status> : null}
      {claim.status === 'awaiting_customer' && claim.customerResponse ? <Status>{claim.customerResponse === 'agreed' ? copy.agreed : 'Phản hồi của bạn đã được gửi. Quản lý dịch vụ sẽ xem xét và liên hệ lại.'}</Status> : claim.status === 'awaiting_customer' ? <Section title="Bạn có đồng ý với kết quả?">
        <View style={{ gap: spacing.sm, paddingVertical: spacing.md }}>
        <Text style={{ ...label, fontWeight: '700' }}>{copy.question}</Text>
        {!can ? <Status>Phản hồi hiện chưa được phép gửi.</Status> : <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['agree', 'dispute'] as const).map(value => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: choice === value, disabled: locked }} disabled={locked} onPress={() => setChoice(value)} style={[link, { flex: 1, alignItems: 'center' }, choice === value && { borderColor: colors.primaryStrong, borderWidth: 2 }]}><Text style={linkText}>{value === 'agree' ? copy.agree : copy.dispute}</Text></Pressable>)}
        </View>}
        {choice === 'dispute' ? <><Text style={label}>{copy.reason} (ít nhất 10 ký tự)</Text><TextInput accessibilityLabel="Ghi chú phản hồi" value={note} editable={!locked} onChangeText={setNote} multiline maxLength={2000} style={[field, { minHeight: 100 }]} /></> : null}
        </View>
      </Section> : <Status>{nextStep[String(claim.status).toLowerCase()] ?? 'Yêu cầu đang được xử lý.'}</Status>}
      {confirmed ? <Status>{decision === 'agree' ? copy.agree : copy.dispute}. Bấm Xác nhận phản hồi để gửi.</Status> : null}
    </>}
    {state.message ? <Status>{state.message}</Status> : null}
  </TaskScreenShell>;
}

const link = { minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: 'center' as const, paddingHorizontal: spacing.md };
const linkText = { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' as const };
const wStyles = StyleSheet.create({
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 14,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroIconTile: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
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
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  pillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  ctaButton: {
    minHeight: 48,
    borderRadius: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ctaButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    includeFontPadding: false,
  },
  block: {
    gap: 10,
  },
  blockTitle: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    marginTop: spacing.xs,
  },
  coverageRow: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: 4,
  },
  coverageTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  coverageTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  coverageTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  kindChip: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  kindChipText: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
  },
  coverageMeta: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  coverageSub: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.muted,
  },
  toggleRow: {
    minHeight: 44,
    justifyContent: 'center',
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
