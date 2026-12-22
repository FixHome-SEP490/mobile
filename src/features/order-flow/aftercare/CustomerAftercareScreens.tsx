import React, { useEffect, useMemo, useState } from 'react';
import {
  claimNeedsCustomerResponse,
  formatWarrantyDate,
  sortWarrantyClaimsByPriority,
  warrantyCoverageKindLabel,
  warrantyCoverageUiStatus,
} from '../../../screens/customer/customer-warranty';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CalendarClock, ChevronRight, Pencil, ShieldCheck } from 'lucide-react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useCustomerAftercare } from '../customer/useCustomerAftercare';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { WarrantyPhotos } from './WarrantyPhotos';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { vnDateTimeString } from '../../../utils/vn-time';
import { formatReviewComment } from '../../../utils/review-tags';
import { type ServiceOrderItem, type WarrantyClaimView } from '../../../api/orders.api';
import OrderReviewCard from '../../../components/customer/OrderReviewCard';
import { validateDescriptionText } from '../../../utils/input-validation';
import WarrantySlotSheet from '../../../components/WarrantySlotSheet';
import WarrantyClaimLinkCard from '../../../components/customer/WarrantyClaimLinkCard';
import PillText from '../../../components/PillText';
import { SLOT_SHORT } from '../../../utils/booking-session';
import { formatDayKey } from '../../../screens/customer/warranty-timeline';

const coverageLabel: Record<string, string> = { active: 'Còn hiệu lực', expired: 'Đã hết hạn', voided: 'Đã hủy', pending: 'Đang chờ xác minh' };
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
  // One claim for the whole order, with no line named: the technician finds the fault and names the lines at the inspection.
  const canCreate = coverages.some((coverage: any) => String(coverage.status).toLowerCase() !== 'voided') && !claims.some(isOpen);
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

          {canCreate ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tạo yêu cầu bảo hành"
              onPress={() => navigation.navigate('WarrantyClaimCreate', { returnTab })}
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
                : openClaims.some(claimNeedsCustomerResponse)
                  ? 'Đang có yêu cầu chờ bạn phản hồi bên dưới. Phản hồi xong mới có thể gửi yêu cầu mới.'
                  : 'Đang có yêu cầu bảo hành chưa hoàn tất. Bạn có thể gửi yêu cầu mới sau khi yêu cầu hiện tại kết thúc.'}
            </ReadOnlyNotice>
          ) : null}
        </View>
      ) : null}

      {/* Tappable claim cards (prompt and status are consolidated inside each card) */}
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
  const trimmedLen = description.trim().length;
  const descError = trimmedLen >= 10 ? validateDescriptionText(description.trim()) : null;

  useEffect(() => {
    if (state.phase !== 'resolved' || state.claims.status !== 'ready') return;
    const claim = state.claims.data.find((item: any) => item.status === 'submitted');
    if (claim) navigation.navigate('CustomerWarrantyClaimDetail', { claimId: claim.id });
  }, [navigation, state.phase, state.claims]);

  const listedCoverages = showAllCoverages ? covered : covered.slice(0, 3);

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
        disabled: locked || state.phase !== 'idle' || !can || !session || trimmedLen < 10 || !!descError,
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
        <Loading>Đang xác minh phạm vi bảo hành…</Loading>
      ) : (
        <>
          {stage === 0 ? <>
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
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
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
