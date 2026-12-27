import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import { FixedActionFooter, StepProgressBar } from '../../features/order-flow/shared/TaskScreenShell';
import { PanelRow, visitPanelStyles as panelStyles } from '../../features/order-flow/shared/VisitPanelRow';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  LifeBuoy,
  Package,
  RefreshCw,
  ShieldCheck,
  User,
  Wrench,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react-native';
import {
  ordersApi,
  type WarrantyClaimView,
  type WarrantyCoverageItem,
  type WarrantyTrackingResponse,
} from '../../api/orders.api';
import BackButton from '../../components/BackButton';
import PillText from '../../components/PillText';
import WarrantySlotSheet from '../../components/WarrantySlotSheet';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import WarrantyNextStepBanner from '../../components/customer/WarrantyNextStepBanner';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { useLiveRefresh, type LiveBatch } from '../../hooks/useLiveRefresh';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { isServerRefusal } from './customer-request-outcome';
import { confirmAction } from '../../utils/confirm-action';
import { vnDateTimeString } from '../../utils/vn-time';
import PublicOrderTrackingMap from '../guest/PublicOrderTrackingMap';
import { chosenSessionLabel, customerWarrantyStepBar } from './warranty-timeline';
import { isCustomerCancelledClaim } from '../../features/order-flow/shared/warranty-customer-cancel';
import { partWarrantyText } from '../../features/order-flow/shared/PartDeclarationEditor';
import {
  claimNeedsCustomerResponse,
  customerNextStep,
  customerInspectionLabel,
  warrantyCoverageKindLabel,
  warrantyCoverageStanding,
  notCoveredReasonLabel,
  warrantyClaimDisplayMeta,
  warrantyCoverageShortName,
  warrantyCustomerPromptCopy,
  warrantyToneColors,
  partWarrantyStanding,
} from './customer-warranty';

const MIN_NOTE = 10;
/** A send with no answer whose claim could not be read back either. */
const UNCLEAR_SEND = 'Chưa xác định được kết quả. Kiểm tra kết nối rồi thử lại.';

/**
 * One warranty claim on its own screen (matches Web CustomerWarrantyDetailPage + WarrantyClaimCard):
 * follows the technician live like a booking and links back to the original order.
 */
type ClaimScreenMode = 'step' | 'detail';
/** A claim opens on its current step: the title is the step, the bar under the header shows how far it is. */
export default function CustomerWarrantyClaimDetailScreen() { return <CustomerWarrantyClaimView mode="step" />; }
/** Everything about the claim, read-only (like the booking's order information): no step bar, nothing to answer. */
export function CustomerWarrantyDetailScreen() { return <CustomerWarrantyClaimView mode="detail" />; }

function CustomerWarrantyClaimView({ mode }: { mode: ClaimScreenMode }) {
  const { colors, isDark } = useAppTheme();
  const navigation = useNavigation<any>();
  const claimId = String(useRoute<any>().params?.claimId ?? '');
  const [claim, setClaim] = useState<WarrantyClaimView | null>(null);
  const [coverages, setCoverages] = useState<WarrantyCoverageItem[]>([]);
  const [loadError, setLoadError] = useState('');
  const [tracking, setTracking] = useState<WarrantyTrackingResponse | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState('');
  const [disputing, setDisputing] = useState(false);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [respondError, setRespondError] = useState('');
  const [descExpanded, setDescExpanded] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; label: string } | null>(null);
  const alive = useRef(true);
  // Locks a send synchronously: two fast taps on "Gửi"/"Hủy yêu cầu" must not post twice.
  const sendingRef = useRef(false);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    try {
      const next = await ordersApi.getWarrantyClaim(claimId);
      if (alive.current) {
        setClaim(next);
        setLoadError('');
      }
    } catch (error) {
      if (alive.current) setLoadError(extractApiErrorMessage(error, 'Chưa tải được yêu cầu bảo hành.'));
    }
  }, [claimId]);

  useEffect(() => {
    let active = true;
    ordersApi.getWarrantyClaim(claimId)
      .then((next) => {
        if (active && alive.current) {
          setClaim(next);
          setLoadError('');
        }
      })
      .catch((error) => {
        if (active && alive.current) {
          setLoadError(extractApiErrorMessage(error, 'Chưa tải được yêu cầu bảo hành.'));
        }
      });
    return () => { active = false; };
  }, [claimId]);

  const orderId = claim?.serviceOrderId;
  useEffect(() => {
    if (!orderId) return;
    ordersApi.getOrderWarranties(orderId)
      .then((rows) => { if (alive.current) setCoverages(Array.isArray(rows) ? rows : []); })
      .catch(() => undefined);
  }, [orderId]);

  const trackingActive = !!claim?.proof?.enRouteAt && !claim.proof.arrivedAt;
  useEffect(() => {
    if (!trackingActive) return;
    ordersApi.getWarrantyClaimTracking(claimId)
      .then((res) => { if (alive.current) setTracking(res); })
      .catch(() => undefined);
  }, [claimId, trackingActive]);

  useLiveRefresh(['order:updated', 'warranty:location'], (batch: LiveBatch) => {
    const moved = [...batch.events].reverse().find((event) => event.name === 'warranty:location');
    if (moved) {
      const { lat, lng, updatedAt } = moved.payload as { lat: number; lng: number; updatedAt: string | null };
      setTracking((prev) => ({ technicianLocation: { lat, lng, updatedAt }, destination: prev?.destination ?? null }));
    }
    if (batch.resync || batch.events.some((event) => event.name === 'order:updated')) void load();
  }, (event) => {
    if (event.name === 'warranty:location') return event.payload.warrantyClaimId === claimId;
    if (!orderId || event.payload.serviceOrderId !== orderId) return false;
    const ids = event.payload.warrantyClaimIds;
    return !Array.isArray(ids) || ids.includes(claimId);
  }, { pollMs: 15_000 });

  const reschedule = async (session: { date: string; slot: 'morning' | 'afternoon' | 'evening' }) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setMoveBusy(true);
    setMoveError('');
    try {
      const updated = await ordersApi.rescheduleWarrantyClaim(claimId, session);
      if (alive.current) {
        setClaim((prev) => (prev ? { ...prev, ...updated, order: prev.order } : updated));
        setMoving(false);
      }
    } catch (error) {
      if (isServerRefusal(error)) {
        if (alive.current) setMoveError(extractApiErrorMessage(error, 'Chưa đổi được lịch. Vui lòng chọn buổi khác.'));
        return;
      }
      // No clear answer: the new session may already be booked. Read the claim back before asking again.
      const fresh = await readBack();
      if (!alive.current) return;
      if (fresh && fresh.preferredDate === session.date && fresh.preferredSlot === session.slot) { setMoving(false); return; }
      setMoveError(fresh ? 'Lịch hẹn chưa được đổi. Bạn có thể thử lại.' : UNCLEAR_SEND);
    } finally {
      sendingRef.current = false;
      if (alive.current) setMoveBusy(false);
    }
  };

  /** The claim as the server has it now, shown on screen; null when it cannot be read either. */
  const readBack = async (): Promise<WarrantyClaimView | null> => {
    try {
      const fresh = await ordersApi.getWarrantyClaim(claimId);
      if (alive.current) { setClaim((prev) => (prev ? { ...prev, ...fresh } : fresh)); setLoadError(''); }
      return fresh;
    } catch {
      return null;
    }
  };

  const copy = useMemo(() => warrantyCustomerPromptCopy(claim ?? ({} as never)), [claim]);
  const waiting = claim ? claimNeedsCustomerResponse(claim) : false;

  // The customer may withdraw until the technician sets out.
  const canCancel = !!claim && (claim.status === 'submitted' || (claim.status === 'accepted' && !claim.proof?.enRouteAt && !claim.visitCheckedInAt));
  const cancelClaim = () => {
    if (!claim || sending) return;
    confirmAction({
      title: 'Hủy yêu cầu bảo hành',
      message: 'Bạn muốn hủy yêu cầu này? Kỹ thuật viên sẽ được báo và buổi hẹn được nhả.',
      confirmLabel: 'Hủy yêu cầu',
      onConfirm: () => {
        if (sendingRef.current) return;
        sendingRef.current = true;
        setSending(true); setRespondError('');
        ordersApi.cancelWarrantyClaim(claim.serviceOrderId, claim.id)
          .then((next) => { if (alive.current) setClaim((prev) => (prev ? { ...prev, ...next, order: prev.order } : next)); })
          .catch(async (error) => {
            // Refused or not, the claim is read back: a lost answer may hide a cancel that did land.
            const fresh = await readBack();
            if (!alive.current) return;
            if (!isServerRefusal(error) && fresh && fresh.status !== claim.status) return;
            setRespondError(isServerRefusal(error)
              ? extractApiErrorMessage(error, 'Chưa hủy được yêu cầu. Vui lòng tải lại.')
              : fresh ? 'Yêu cầu chưa được hủy. Bạn có thể thử lại.' : UNCLEAR_SEND);
          })
          .finally(() => { sendingRef.current = false; if (alive.current) setSending(false); });
      },
    });
  };

  const submitDecision = (decision: 'agree' | 'dispute') => {
    if (!claim || sending) return;
    if (decision === 'dispute' && note.trim().length < MIN_NOTE) {
      setRespondError(`Vui lòng mô tả lý do ít nhất ${MIN_NOTE} ký tự.`);
      return;
    }
    confirmAction({
      title: 'Xác nhận phản hồi',
      message: decision === 'agree' ? copy.agree : copy.dispute,
      confirmLabel: 'Gửi',
      onConfirm: () => {
        if (sendingRef.current) return;
        sendingRef.current = true;
        setSending(true);
        setRespondError('');
        ordersApi.respondWarrantyClaim(claim.serviceOrderId, claim.id, {
          decision,
          ...(decision === 'dispute' ? { note: note.trim() } : {}),
        })
          .then((next) => {
            if (alive.current) {
              setClaim((prev) => (prev ? { ...prev, ...next, order: prev.order } : next));
              setDisputing(false);
              setNote('');
            }
          })
          .catch(async (error) => {
            // A lost answer may hide a response that did land: read the claim back before asking for a resend.
            const fresh = await readBack();
            if (!alive.current) return;
            if (fresh && fresh.customerResponse) { setDisputing(false); setNote(''); return; }
            setRespondError(isServerRefusal(error)
              ? extractApiErrorMessage(error, 'Chưa gửi được phản hồi. Vui lòng thử lại.')
              : fresh ? 'Phản hồi chưa được gửi. Bạn có thể gửi lại.' : UNCLEAR_SEND);
          })
          .finally(() => {
            sendingRef.current = false;
            if (alive.current) setSending(false);
          });
      },
    });
  };

  const cardStyle = { backgroundColor: colors.surface, borderColor: colors.border };
  // A claim the customer withdrew never had its visit: no appointment row to read as still booked.
  const session = claim && !isCustomerCancelledClaim(claim) ? chosenSessionLabel(claim) : '';
  const meta = claim ? warrantyClaimDisplayMeta(claim) : null;
  const metaTone = meta ? warrantyToneColors(colors, meta.tone) : null;
  const nextStep = claim ? customerNextStep(claim) : null;
  const stepBar = claim ? customerWarrantyStepBar(claim) : null;
  const title = mode === 'detail' || !stepBar ? 'Chi tiết bảo hành' : stepBar.label;
  const insets = useSafeAreaInsets();
  const keyboardInset = useKeyboardInset();
  const proof = claim?.proof ?? null;
  const hasProof = !!proof && (
    !!proof.enRouteAt
    || !!proof.arrivedAt
    || proof.faceVerified
    || proof.beforePhotos.length > 0
    || proof.afterPhotos.length > 0
  );
  // Every warranty line of the order with its standing, and the ones the technician found faulty (named only once a manager decided).
  const lineRows = claim
    ? coverages
        .filter((c) => String(c.status).toLowerCase() !== 'voided' || claim.coveredCoverageIds?.includes(c.id))
        .map((c) => ({
          id: c.id,
          kind: warrantyCoverageKindLabel(c.itemType),
          name: warrantyCoverageShortName(c),
          days: c.warrantyDaysSnapshot,
          standing: warrantyCoverageStanding(c),
          // A part fault covers the labour lines too, but they are not what was found faulty.
          faulty: claim.inspection?.result !== 'covered_part' && !!claim.coveredCoverageIds?.includes(c.id),
        }))
    : [];
  const faultyRows = lineRows.filter((row) => row.faulty);
  const lineFindingRows = (claim?.inspection?.lineFindings ?? []).map((f) => ({
    ...f,
    name: f.kind === 'labor'
      ? lineRows.find((row) => row.id === f.id)?.name ?? 'Hạng mục công'
      : [...(claim?.originalPartRecords ?? []), ...(claim?.replacedPartRecords ?? [])].find((p) => p.id === f.id)?.name ?? 'Linh kiện',
  }));
  const brief = mode === 'step'; // the step shows the verdict only; the reasons, photos and seal checks live on the details page
  const merged = lineFindingRows.length > 0; // new claims: one card per faulty line with its reason and photos; old ones keep the separate blocks
  const faultyPartNames = (claim?.inspection?.faultyPartIds ?? []).map((id) => {
    const part = [...(claim?.originalPartRecords ?? []), ...(claim?.replacedPartRecords ?? [])].find((p) => p.id === id);
    const promise = part ? partWarrantyText(part) : null;
    return `${part?.name ?? 'Linh kiện'}${promise ? ` (${promise})` : ''}`;
  });
  // Parts the technician installed and warrants himself: tracked here from the install day, though FixHome itself warrants labour only.
  const replacedNow = (claim?.replacedPartRecords ?? []).filter((p) => p.status === 'installed' && p.warrantyClaimId === claim?.id);
  const techParts = [...(claim?.originalPartRecords ?? []), ...(claim?.replacedPartRecords ?? [])]
    .filter((p, i, all) => p.status === 'installed' && p.source !== 'customer_supplied' && all.findIndex((q) => q.id === p.id) === i)
    .map((p) => ({
      id: p.id,
      kind: 'Linh kiện',
      name: p.name,
      days: p.warrantyDays ?? 0,
      standing: partWarrantyStanding(p),
      // A part already replaced in this visit is the new record: it carries the id of the faulty one in replacesId.
      faulty: !!claim?.inspection?.faultyPartIds?.some((id) => id === p.id || id === p.replacesId),
    }));
  const lineGroups = [
    { key: 'labor', title: 'Công sửa', rows: lineRows.filter((row) => row.kind === 'Công sửa') },
    { key: 'parts', title: 'Linh kiện', rows: lineRows.filter((row) => row.kind === 'Linh kiện') },
    { key: 'tech-parts', title: 'Linh kiện (thợ bảo hành riêng)', rows: techParts },
    { key: 'other', title: 'Hạng mục khác', rows: lineRows.filter((row) => row.kind !== 'Công sửa' && row.kind !== 'Linh kiện') },
  ].filter((group) => group.rows.length > 0);
  const trimmedNoteLen = note.trim().length;
  const proofPhotoCount = proof ? proof.beforePhotos.length + proof.afterPhotos.length : 0;

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <BackButton />
        <View style={styles.headerCenter}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
          {claim?.order?.code ? (
            <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
              #{claim.order.code}
            </Text>
          ) : null}
        </View>
        <View style={styles.headerSpace} />
      </View>

      {mode === 'step' && stepBar ? <StepProgressBar total={stepBar.total} reached={stepBar.reached} /> : null}

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {!claim && !loadError && (
          <View style={styles.skeletonWrap} accessibilityRole="progressbar" accessibilityLabel="Đang tải yêu cầu bảo hành">
            <CustomerSkeleton variant="orderDetail" rows={4} />
          </View>
        )}

        {!claim && !!loadError && (
          <View style={[styles.card, cardStyle, { alignItems: 'center', paddingVertical: 24 }]}>
            <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, textAlign: 'center' }}>{loadError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void load()}
              style={({ pressed }) => [
                styles.button,
                { borderColor: colors.border, paddingHorizontal: 20, marginTop: 4, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={16} strokeWidth={iconStroke} color={colors.primaryStrong} />
                <Text style={{ color: colors.primaryStrong, fontWeight: '700' }}>Thử lại</Text>
              </View>
            </Pressable>
          </View>
        )}

        {claim && meta && metaTone && (
          <>
            {/* Hero Summary Card */}
            <View style={[styles.heroCard, cardStyle]}>
              {mode === 'detail' ? <>
              <View style={styles.badgesRow}>
                <View style={[styles.pill, { backgroundColor: metaTone.bg }]}>
                  <ShieldCheck size={13} strokeWidth={iconStroke} color={metaTone.text} />
                  <PillText style={[styles.pillText, { color: metaTone.text }]}>{meta.label}</PillText>
                </View>
                {claim.submittedAfterExpiry ? (
                  <View style={[styles.pill, { backgroundColor: colors.tone.warning.bg }]}>
                    <PillText style={[styles.pillText, { color: colors.tone.warning.text }]}>Sau hạn bảo hành</PillText>
                  </View>
                ) : null}
              </View>

              <View style={styles.heroTopRow}>
                <View style={[styles.serviceTile, { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint }]}>
                  <Wrench size={iconSize.md} strokeWidth={iconStroke} color={colors.primaryStrong} />
                </View>
                <View style={styles.heroCopy}>
                  <Text style={[styles.heroTitle, { color: colors.text }]}>
                    {claim.order?.serviceName || 'Yêu cầu bảo hành'}
                  </Text>
                  <View style={styles.timeMetaRow}>
                    <Clock size={12} strokeWidth={iconStroke} color={colors.textSecondary} />
                    <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                      Gửi lúc {vnDateTimeString(claim.submittedAt)}
                    </Text>
                  </View>
                  {claim.resolvedAt ? (
                    <View style={styles.timeMetaRow}>
                      <CheckCircle2 size={12} strokeWidth={iconStroke} color={colors.tone.success.fg} />
                      <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                        Hoàn tất lúc {vnDateTimeString(claim.resolvedAt)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              </> : null}

              {claim.technician?.fullName ? (
                <View style={[styles.heroRow, { borderTopColor: colors.divider }]}>
                  <View style={[styles.infoTile, { backgroundColor: colors.background, borderColor: colors.border }]}>
                    <User size={18} strokeWidth={iconStroke} color={colors.textSecondary} />
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={[styles.infoEyebrow, { color: colors.textSecondary }]}>Kỹ thuật viên phụ trách</Text>
                    <Text style={[styles.infoValue, { color: colors.text }]}>{claim.technician.fullName}</Text>
                  </View>
                </View>
              ) : null}

              {session ? (
                <View style={[styles.heroRow, { borderTopColor: colors.divider }]} testID="warranty-schedule">
                  <View style={[styles.infoTile, { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint }]}>
                    <CalendarClock size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={[styles.infoEyebrow, { color: colors.textSecondary }]}>Buổi hẹn kiểm tra</Text>
                    <Text style={[styles.infoValue, { color: colors.text }]}>{session}</Text>
                    {claim.rescheduleCount ? (
                      <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 15 }}>
                        {claim.canReschedule ? `Đã đổi lịch ${claim.rescheduleCount} lần` : `Bạn đã dùng hết lượt đổi lịch (${claim.rescheduleCount} lần)`}
                      </Text>
                    ) : null}
                  </View>
                  {claim.canReschedule ? (
                    <Pressable
                      testID="warranty-reschedule"
                      accessibilityRole="button"
                      hitSlop={6}
                      onPress={() => { setMoveError(''); setMoving(true); }}
                      style={({ pressed }) => [
                        styles.rescheduleBtn,
                        { borderColor: colors.primaryTint, backgroundColor: colors.primarySoft, opacity: pressed ? 0.8 : 1 },
                      ]}
                    >
                      <Text style={{ color: colors.primaryStrong, fontWeight: '700', fontSize: 13 }}>Đổi lịch</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {mode === 'detail' && claim.order ? (
                <Pressable
                  testID="warranty-order-link"
                  accessibilityRole="link"
                  accessibilityLabel={`Xem đơn gốc ${claim.order.code}`}
                  onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: claim.order!.id })}
                  style={({ pressed }) => [
                    styles.orderLinkRow,
                    { borderTopColor: colors.divider, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                    Đơn gốc <Text style={{ color: colors.text, fontWeight: '700' }}>#{claim.order.code}</Text>
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <PillText style={[styles.orderPillText, { color: colors.primaryStrong }]}>Xem đơn gốc</PillText>
                    <ExternalLink size={14} strokeWidth={iconStroke} color={colors.primaryStrong} />
                  </View>
                </Pressable>
              ) : null}
            </View>

            {/* Next Step Guidance (compact single semantic callout) */}
            {mode === 'step' && nextStep ? <WarrantyNextStepBanner step={nextStep} compact /> : null}
            {mode === 'step' && claim.resolutionNotes ? (
              <View style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]} testID="warranty-step-manager-note">
                <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Phản hồi từ FixHome</Text>
                <Text style={[styles.bodyText, { color: colors.text }]}>{claim.resolutionNotes}</Text>
              </View>
            ) : null}
            {mode === 'step' && claim.customerSlotRequired && claim.canReschedule ? (
              <Pressable
                testID="warranty-choose-slot"
                accessibilityRole="button"
                onPress={() => { setMoveError(''); setMoving(true); }}
                style={({ pressed }) => [styles.rescheduleBtn, { alignSelf: 'stretch', alignItems: 'center', paddingVertical: 12, borderColor: colors.primaryTint, backgroundColor: colors.primarySoft, opacity: pressed ? 0.8 : 1 }]}
              >
                <Text style={{ color: colors.primaryStrong, fontWeight: '700', fontSize: 14 }}>Chọn buổi hẹn mới</Text>
              </Pressable>
            ) : null}

            {mode === 'step' && canCancel ? (
              <Pressable testID="warranty-cancel-claim" accessibilityRole="button" disabled={sending} onPress={cancelClaim}
                style={({ pressed }) => [styles.rescheduleBtn, { alignSelf: 'stretch', alignItems: 'center', paddingVertical: 12, borderColor: colors.border, opacity: pressed || sending ? 0.7 : 1 }]}>
                <Text style={{ color: colors.textSecondary, fontWeight: '700', fontSize: 14 }}>Hủy yêu cầu</Text>
              </Pressable>
            ) : null}
            {respondError && canCancel ? <Text style={{ color: colors.error }}>{respondError}</Text> : null}

            {/* Kết luận kiểm tra: only once a manager decided. */}
            {claim.inspection ? (() => {
              const notCovered = claim.inspection.result === 'not_covered';
              const verdictTone = notCovered ? colors.tone.neutral : colors.tone.success;
              const VerdictIcon = notCovered ? XCircle : ShieldCheck;
              const faultyBriefNames = lineFindingRows.length
                ? lineFindingRows.map((f) => f.name)
                : [...faultyRows.map((r) => r.name), ...faultyPartNames];
              const showBriefFaults = brief && !notCovered && faultyBriefNames.length > 0;
              const verdictTitle = claim.inspection.result === 'covered_workmanship' && faultyPartNames.length
                ? 'Được bảo hành miễn phí: lỗi do công sửa chữa và linh kiện'
                : customerInspectionLabel[claim.inspection.result] ?? 'Chưa xác định';
              const verdictTag = notCovered ? 'Không bảo hành' : 'Đủ điều kiện bảo hành';
              const hasDetailSections = !brief && (
                (notCovered && !!claim.inspection.reasonCode) ||
                (claim.inspection.result === 'covered_part' && !!claim.coveredCoverageIds?.length) ||
                (!merged && claim.inspection.result !== 'covered_part' && faultyRows.length > 0) ||
                (!merged && faultyPartNames.length > 0) ||
                merged ||
                (!merged && !!claim.inspection.findings) ||
                !!claim.inspection.evidenceRefs?.length ||
                !!claim.partChecks?.length
              );
              const verdictHeader = (
                <View style={styles.verdictHead}>
                  <View
                    style={[
                      styles.verdictIconTile,
                      { backgroundColor: !brief && hasDetailSections ? colors.surface : verdictTone.bg },
                    ]}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    <VerdictIcon size={20} strokeWidth={iconStroke} color={verdictTone.fg} />
                  </View>
                  <View style={styles.verdictCopy}>
                    <PillText style={[styles.verdictTag, { color: verdictTone.text }]}>
                      {verdictTag}
                    </PillText>
                    <Text style={[styles.verdictText, { color: colors.text }]}>
                      {verdictTitle}
                    </Text>
                  </View>
                </View>
              );
              return (
                <View style={styles.sectionWrap}>
                  <View style={styles.sectionHeaderRow}>
                    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Kết luận kiểm tra</Text>
                  </View>
                  <View testID="claim-inspection" style={[styles.verdictCard, cardStyle]}>
                    {brief ? (
                      <View style={styles.verdictBody}>
                        {verdictHeader}
                        {showBriefFaults ? (
                          <View
                            testID="claim-faulty-brief"
                            style={[styles.faultyBriefBox, { backgroundColor: colors.background, borderColor: colors.divider }]}
                          >
                            <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>
                              {lineFindingRows.length ? `${lineFindingRows.length} hạng mục bị lỗi` : 'Hạng mục bị lỗi'}
                            </Text>
                            <View style={styles.faultyChipWrap}>
                              {faultyBriefNames.map((name, i) => (
                                <View
                                  key={`${name}-${i}`}
                                  style={[styles.faultyChip, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                >
                                  <PillText style={[styles.faultyChipText, { color: colors.text }]}>{name}</PillText>
                                </View>
                              ))}
                            </View>
                          </View>
                        ) : null}
                        {notCovered && claim.inspection.reasonCode ? (
                          <View style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}>
                            <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Lý do</Text>
                            <Text style={[styles.bodyText, { color: colors.text }]}>
                              {notCoveredReasonLabel[claim.inspection.reasonCode] ?? 'Lý do khác'}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : (
                      <>
                        {hasDetailSections ? (
                          <View style={styles.verdictBody}>
                            {claim.partChecks?.length ? (
                              <View testID="claim-part-checks" style={{ gap: 8 }}>
                                <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>Kiểm tra linh kiện</Text>
                                {claim.partChecks.map((check) => {
                                  const part = [...(claim.originalPartRecords ?? []), ...(claim.replacedPartRecords ?? [])].find((p) => p.id === check.declarationId);
                                  const sealText = check.sealStatus === 'intact'
                                    ? 'Tem còn nguyên'
                                    : check.sealStatus === 'broken'
                                      ? 'Tem bị rách, bóc'
                                      : 'Không còn tem';
                                  const hasPhotoUrl = /^https?:\/\//i.test(check.photoRef);
                                  const sealTone = check.sealStatus === 'intact'
                                    ? colors.tone.success.text
                                    : check.sealStatus === 'broken'
                                      ? colors.tone.danger.text
                                      : colors.tone.warning.text;
                                  const photoLabel = `Ảnh tem ${part?.name ?? 'linh kiện'}`;
                                  return (
                                    <View
                                      key={check.declarationId}
                                      style={[styles.partCheckCard, { backgroundColor: colors.background, borderColor: colors.border }]}
                                    >
                                      <View style={[styles.findingHead, { flex: 1, minWidth: 0 }]}>
                                        <View
                                          style={[styles.findingIconTile, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                          accessibilityElementsHidden
                                          importantForAccessibility="no-hide-descendants"
                                        >
                                          <Package size={16} strokeWidth={iconStroke} color={colors.textSecondary} />
                                        </View>
                                        <View style={styles.findingCopy}>
                                          <Text style={[styles.findingName, { color: colors.text }]}>
                                            {part?.name ?? 'Linh kiện đã lắp'}
                                          </Text>
                                          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                                            Tình trạng:{' '}
                                            <Text style={{ color: sealTone, fontWeight: '600' }}>{sealText}</Text>
                                          </Text>
                                          {!hasPhotoUrl ? (
                                            <Text style={[styles.metaText, { color: colors.muted }]}>Đã đính kèm ảnh tem kiểm tra</Text>
                                          ) : null}
                                        </View>
                                      </View>
                                      {hasPhotoUrl ? (
                                        <Pressable
                                          accessibilityRole="button"
                                          accessibilityLabel={`Phóng to ${photoLabel.toLowerCase()}`}
                                          onPress={() => setZoomPhoto({ url: check.photoRef, label: photoLabel })}
                                          style={({ pressed }) => [styles.partCheckThumbWrap, { opacity: pressed ? 0.8 : 1 }]}
                                        >
                                          <Image
                                            source={{ uri: check.photoRef }}
                                            accessibilityIgnoresInvertColors
                                            accessibilityLabel={photoLabel}
                                            style={[styles.partCheckThumb, { borderColor: colors.border }]}
                                          />
                                          <View style={styles.zoomBadge} pointerEvents="none">
                                            <ZoomIn size={11} strokeWidth={iconStroke} color="#FFFFFF" />
                                          </View>
                                        </Pressable>
                                      ) : null}
                                    </View>
                                  );
                                })}
                              </View>
                            ) : null}
                            {notCovered && claim.inspection.reasonCode ? (
                              <View style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}>
                                <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Lý do</Text>
                                <Text style={[styles.bodyText, { color: colors.text }]}>
                                  {notCoveredReasonLabel[claim.inspection.reasonCode] ?? 'Lý do khác'}
                                </Text>
                              </View>
                            ) : null}
                            {!merged && claim.inspection.result !== 'covered_part' && faultyRows.length ? (
                              <View testID="claim-faulty-lines" style={{ gap: 8 }}>
                                <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>Hạng mục bị lỗi</Text>
                                {faultyRows.map((row) => (
                                  <CoverageLineRow key={row.id} row={row} variant="boxed" />
                                ))}
                              </View>
                            ) : null}
                            {!merged && faultyPartNames.length ? (
                              <View testID="claim-faulty-parts" style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}>
                                <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Linh kiện bị lỗi</Text>
                                <Text style={[styles.bodyText, { color: colors.text }]}>{faultyPartNames.join(', ')}</Text>
                                <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>Bạn không phải trả thêm khi thợ xử lý lại.</Text>
                              </View>
                            ) : null}
                            {merged ? (
                              <View testID="claim-line-findings" style={{ gap: 10 }}>
                                <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>Hạng mục bị lỗi</Text>
                                {lineFindingRows.map((f) => {
                                  const row = f.kind === 'labor' ? lineRows.find((r) => r.id === f.id) : undefined;
                                  const part = f.kind === 'part' ? [...(claim.originalPartRecords ?? []), ...(claim.replacedPartRecords ?? [])].find((p) => p.id === f.id) : undefined;
                                  const promise = part ? partWarrantyText(part) : null;
                                  const KindIcon = f.kind === 'labor' ? Wrench : Package;
                                  return (
                                    <View key={`${f.kind}:${f.id}`} style={[styles.findingCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
                                      <View style={styles.findingHead}>
                                        <View
                                          style={[styles.findingIconTile, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                          accessibilityElementsHidden
                                          importantForAccessibility="no-hide-descendants"
                                        >
                                          <KindIcon size={16} strokeWidth={iconStroke} color={colors.primaryStrong} />
                                        </View>
                                        <View style={styles.findingCopy}>
                                          <View style={styles.findingTitleRow}>
                                            <Text style={[styles.findingName, { color: colors.text }]}>{f.name}</Text>
                                            <View style={[styles.findingKindChip, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                                              <PillText style={[styles.findingKindText, { color: colors.textSecondary }]}>
                                                {f.kind === 'labor' ? 'Công sửa' : 'Linh kiện'}
                                              </PillText>
                                            </View>
                                          </View>
                                          {row ? (
                                            <Text style={{ color: row.standing.active ? colors.success : colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '600' }}>
                                              {row.standing.label}
                                            </Text>
                                          ) : null}
                                          {promise ? (
                                            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{promise}</Text>
                                          ) : null}
                                        </View>
                                      </View>
                                      <View style={[styles.findingReason, { borderTopColor: colors.border }]}>
                                        <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Lý do</Text>
                                        <Text style={[styles.bodyText, { color: colors.text }]}>{f.reason}</Text>
                                        {f.evidenceRefs.length ? (
                                          <PhotoStrip urls={f.evidenceRefs} labelPrefix={`Ảnh ${f.name}`} onPressPhoto={(url, label) => setZoomPhoto({ url, label })} />
                                        ) : null}
                                      </View>
                                    </View>
                                  );
                                })}
                                {lineFindingRows.some((f) => f.kind === 'part') ? (
                                  <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>Bạn không phải trả thêm khi thợ xử lý lại.</Text>
                                ) : null}
                              </View>
                            ) : null}
                            {!merged && claim.inspection.findings ? (
                              <View style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}>
                                <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Chẩn đoán</Text>
                                <Text style={[styles.bodyText, { color: colors.text }]}>{claim.inspection.findings}</Text>
                              </View>
                            ) : null}
                            {claim.inspection.evidenceRefs?.length ? (
                              <PhotoStrip
                                urls={claim.inspection.evidenceRefs}
                                labelPrefix="Ảnh kiểm tra"
                                onPressPhoto={(url, label) => setZoomPhoto({ url, label })}
                              />
                            ) : null}
                            {claim.inspection.result === 'covered_part' && claim.coveredCoverageIds?.length ? (
                              <Text testID="claim-labor-covered" style={[styles.bodyText, { color: colors.text }]}>Tiền công sửa lại do FixHome bảo hành, bạn không phải trả thêm.</Text>
                            ) : null}
                          </View>
                        ) : null}
                        <View
                          style={[
                            styles.verdictResultBand,
                            hasDetailSections && {
                              backgroundColor: verdictTone.bg,
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: colors.border,
                            },
                          ]}
                        >
                          {verdictHeader}
                        </View>
                      </>
                    )}
                    {brief ? (
                      <Pressable
                        testID="claim-inspection-details-link"
                        accessibilityRole="button"
                        onPress={() => navigation.navigate('CustomerWarrantyDetail', { claimId })}
                        style={({ pressed }) => [
                          styles.verdictFooter,
                          { backgroundColor: colors.background, borderTopColor: colors.border },
                          pressed && { opacity: 0.72 },
                        ]}
                      >
                        <Text style={{ color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>
                          Xem lý do và ảnh chi tiết
                        </Text>
                        <ChevronRight size={18} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            })() : null}

            {/* Sau khi xử lý: what the technician did and the photos of the result */}
            {!brief && (claim.inspection?.reServiceNotes || claim.inspection?.reServiceEvidenceRefs?.length) ? (
              <View style={styles.sectionWrap}>
                <View style={styles.sectionHeaderRow}>
                  <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Sau khi xử lý</Text>
                  {claim.inspection?.completedAt ? (
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {vnDateTimeString(claim.inspection.completedAt)}
                    </Text>
                  ) : null}
                </View>
                <View testID="claim-after-service" style={[styles.card, cardStyle]}>
                  {!brief && replacedNow.length ? (
                    <Text testID="claim-replaced-parts" style={[styles.bodyText, { color: colors.text }]}>
                      {`Đã thay linh kiện: ${replacedNow.map((p) => p.name).join(', ')}`}
                    </Text>
                  ) : null}
                  {brief ? null : claim.inspection?.lineCompletions?.length ? claim.inspection.lineCompletions.map((c) => (
                    <View key={c.id} testID="claim-line-completion" style={{ gap: 6 }}>
                      <Text style={[styles.bodyText, { color: colors.text, fontWeight: '600' }]}>Công: {lineRows.find((row) => row.id === c.id)?.name ?? 'Hạng mục công'}</Text>
                      <Text style={[styles.bodyText, { color: colors.textSecondary }]}>{c.notes}</Text>
                      {c.evidenceRefs.length ? <PhotoStrip urls={c.evidenceRefs} labelPrefix="Ảnh sau bảo hành" onPressPhoto={(url, label) => setZoomPhoto({ url, label })} /> : null}
                    </View>
                  )) : claim.inspection?.reServiceNotes ? (
                    <Text style={[styles.bodyText, { color: colors.textSecondary }]}>{claim.inspection.reServiceNotes}</Text>
                  ) : null}
                  {!brief && claim.inspection?.reServiceEvidenceRefs?.length ? (
                    <PhotoStrip
                      urls={claim.inspection.reServiceEvidenceRefs}
                      labelPrefix="Ảnh sau xử lý"
                      onPressPhoto={(url, label) => setZoomPhoto({ url, label })}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Bảo hành của đơn này: every line, still covered or not */}
            {mode === 'detail' && lineGroups.length ? (
              <View style={styles.sectionWrap}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleGroup}>
                    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Bảo hành của đơn này</Text>
                    <View style={[styles.countPill, { backgroundColor: colors.divider }]}>
                      <PillText style={[styles.countPillText, { color: colors.textSecondary }]}>{lineGroups.reduce((n, g) => n + g.rows.length, 0)}</PillText>
                    </View>
                  </View>
                </View>
                <View testID="claim-order-lines" style={[styles.card, cardStyle]}>
                  <View style={styles.coverageGroups}>
                    {lineGroups.map((group) => (
                      <View key={group.key} style={styles.coverageGroup}>
                        <Text style={[styles.coverageGroupTitle, { color: colors.textSecondary }]}>
                          {group.title}
                        </Text>
                        <View style={styles.coverageList}>
                          {group.rows.map((row) => (
                            <CoverageLineRow
                              key={row.id}
                              row={row}
                              showDays
                              showKind={false}
                              showFaultyBadge
                              variant="boxed"
                            />
                          ))}
                        </View>
                      </View>
                    ))}
                  </View>
                  {techParts.length ? <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>Linh kiện do thợ bảo hành riêng. FixHome ghi lại để theo dõi.</Text> : null}
                </View>
              </View>
            ) : null}

            {/* Customer Decision Block */}
            {mode === 'step' && waiting ? (
              <View
                testID="warranty-respond"
                style={[
                  styles.decisionCard,
                  { backgroundColor: colors.surface, borderColor: colors.primaryTint, borderLeftColor: colors.primaryStrong },
                ]}
              >
                {!disputing ? (
                  <Text style={[styles.strong, { color: colors.text }]}>{copy.question}</Text>
                ) : (
                  <>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={[styles.strong, { color: colors.text, flex: 1 }]}>{copy.reason}</Text>
                      <Text style={{ fontSize: 12, fontWeight: '600', color: trimmedNoteLen < MIN_NOTE ? colors.textSecondary : colors.success }}>
                        {trimmedNoteLen < MIN_NOTE ? `${trimmedNoteLen}/${MIN_NOTE}` : `${trimmedNoteLen} ký tự`}
                      </Text>
                    </View>
                    <TextInput
                      accessibilityLabel="Lý do phản hồi"
                      value={note}
                      onChangeText={setNote}
                      multiline
                      maxLength={2000}
                      placeholder={copy.reason}
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { borderColor: colors.border, backgroundColor: colors.background, color: colors.text }]}
                    />
                  </>
                )}
                {!!respondError && <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, fontSize: 13 }}>{respondError}</Text>}
              </View>
            ) : null}

            {/* Customer Description & Attachments */}
            {mode === 'detail' ? <View style={styles.sectionWrap}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Mô tả sự cố</Text>
              <View style={[styles.card, cardStyle]}>
                <Text
                  style={[styles.bodyText, { color: colors.text }]}
                  numberOfLines={!descExpanded && claim.description.length > 140 ? 3 : undefined}
                >
                  {claim.description}
                </Text>
                {claim.description.length > 140 ? (
                  <Pressable accessibilityRole="button" onPress={() => setDescExpanded((v) => !v)} hitSlop={8} style={styles.expandLink}>
                    <Text style={{ color: colors.primaryStrong, fontSize: 13, fontWeight: '700' }}>
                      {descExpanded ? 'Thu gọn' : 'Xem thêm'}
                    </Text>
                  </Pressable>
                ) : null}
                {claim.evidenceRefs?.length ? (
                  <PhotoStrip
                    urls={claim.evidenceRefs}
                    labelPrefix="Ảnh đính kèm"
                    onPressPhoto={(url, label) => setZoomPhoto({ url, label })}
                  />
                ) : null}
                {claim.resolutionNotes ? (
                  <View style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}>
                    <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Phản hồi</Text>
                    <Text style={[styles.bodyText, { color: colors.text }]}>{claim.resolutionNotes}</Text>
                  </View>
                ) : null}
              </View>
            </View> : null}

            {/* Live tracking while the technician is on the way; the proof itself is its own page. */}
            {trackingActive ? (
              <View style={styles.sectionWrap}>
                <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Kỹ thuật viên đang di chuyển</Text>
                {tracking?.technicianLocation ? (
                  <PublicOrderTrackingMap technicianLocation={tracking.technicianLocation} destination={tracking.destination} />
                ) : (
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Kỹ thuật viên đang di chuyển tới địa chỉ bảo hành.</Text>
                )}
              </View>
            ) : null}
            {(() => {
              const hasParts = !!claim.originalPartRecords?.some(p => p.status === 'installed') || !!claim.replacedPartRecords?.length;
              const installed = claim.originalPartRecords?.filter(p => p.status === 'installed').length ?? 0;
              const replacedCount = claim.replacedPartRecords?.length ?? 0;
              const rows = [
                hasProof && proof ? <PanelRow key="proof" testID="warranty-customer-proof" Icon={Camera} label="Minh chứng hiện trường" sub={proofPhotoCount > 0 ? `${proofPhotoCount} ảnh trước và sau khi xử lý` : 'Lịch trình của kỹ thuật viên'} chevron onPress={() => navigation.navigate('WarrantyProof', { claimId: claim.id })} /> : null,
                hasParts ? <PanelRow key="parts" testID="claim-part-records-link" Icon={Package} label="Hồ sơ linh kiện" sub={replacedCount > 0 ? `${installed} đã lắp · ${replacedCount} đã thay` : `${installed} linh kiện đã lắp`} chevron onPress={() => navigation.navigate('WarrantyPartRecords', { claimId: claim.id, role: 'customer' })} /> : null,
                mode === 'step' ? <PanelRow key="support" testID="warranty-open-support" Icon={LifeBuoy} label="Liên hệ hỗ trợ" sub="Cần giúp đỡ hoặc muốn khiếu nại" chevron onPress={() => navigation.navigate('SupportCases')} /> : null,
                mode === 'step' ? <PanelRow key="details" testID="warranty-details-link" Icon={ShieldCheck} label="Chi tiết bảo hành" sub={claim.order?.code ? `#${claim.order.code}` : undefined} chevron onPress={() => navigation.navigate('CustomerWarrantyDetail', { claimId })} /> : null,
              ].filter(Boolean);
              return rows.length ? (
                <View style={panelStyles.wrap}>
                  <View style={panelStyles.card}>
                    {rows.map((row, index) => <React.Fragment key={index}>{index > 0 ? <View style={panelStyles.divider} /> : null}{row}</React.Fragment>)}
                  </View>
                </View>
              ) : null;
            })()}
          </>
        )}
      </ScrollView>

      {mode === 'step' && waiting ? (
        <FixedActionFooter
          bottomInset={insets.bottom}
          keyboardInset={keyboardInset}
          primary={disputing
            ? { label: sending ? 'Đang gửi…' : 'Gửi phản hồi', disabled: sending || trimmedNoteLen < MIN_NOTE, testID: 'warranty-respond-send', onPress: () => submitDecision('dispute') }
            : { label: sending ? 'Đang gửi…' : copy.agree, disabled: sending, testID: 'warranty-respond-agree', onPress: () => submitDecision('agree') }}
          secondary={disputing
            ? { label: 'Quay lại', disabled: sending, onPress: () => { setDisputing(false); setRespondError(''); } }
            : { label: copy.dispute, disabled: sending, testID: 'warranty-respond-dispute', onPress: () => { setRespondError(''); setDisputing(true); } }}
        />
      ) : null}

      {claim ? (
        <WarrantySlotSheet
          orderId={claim.serviceOrderId}
          excludeClaimId={claim.id}
          visible={moving}
          title={claim.customerSlotRequired ? 'Chọn buổi hẹn mới' : 'Đổi buổi hẹn bảo hành'}
          confirmLabel={claim.customerSlotRequired ? 'Xác nhận buổi hẹn' : 'Xác nhận đổi lịch'}
          busy={moveBusy}
          error={moveError}
          onClose={() => setMoving(false)}
          onPick={(picked) => void reschedule(picked)}
        />
      ) : null}

      <Modal
        visible={!!zoomPhoto}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomPhoto(null)}
      >
        <View style={styles.viewerBackdrop}>
          <Text style={styles.viewerTitle} numberOfLines={1}>{zoomPhoto?.label}</Text>
          <Pressable
            testID="warranty-photo-viewer-close"
            accessibilityRole="button"
            accessibilityLabel="Đóng ảnh"
            onPress={() => setZoomPhoto(null)}
            style={({ pressed }) => [styles.viewerClose, { opacity: pressed ? 0.75 : 1 }]}
          >
            <X size={22} strokeWidth={iconStroke} color="#FFFFFF" />
          </Pressable>
          {zoomPhoto ? (
            <Image
              source={{ uri: zoomPhoto.url }}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
              accessibilityLabel={zoomPhoto.label}
              style={styles.viewerImage}
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

type CoverageRowData = {
  id: string;
  kind: string;
  name: string;
  days: number;
  standing: { label: string; active: boolean };
  faulty: boolean;
};

function CoverageLineRow({
  row,
  showDays = false,
  showKind = true,
  showFaultyBadge = false,
  variant = 'list',
  isLast = false,
}: {
  row: CoverageRowData;
  showDays?: boolean;
  showKind?: boolean;
  showFaultyBadge?: boolean;
  variant?: 'list' | 'boxed';
  isLast?: boolean;
}) {
  const { colors } = useAppTheme();
  const highlighted = showFaultyBadge && row.faulty;
  const boxed = variant === 'boxed' || highlighted;
  const kindLabel = showKind ? row.kind : '';
  const daysText = showDays && row.days > 0 ? `BH ${row.days} ngày` : '';

  return (
    <View
      style={[
        styles.coverageRowBase,
        boxed
          ? {
              backgroundColor: highlighted ? colors.primarySoft : colors.background,
              borderColor: highlighted ? colors.primaryTint : colors.divider,
              borderWidth: 1,
              borderRadius: 12,
              paddingHorizontal: 12,
            }
          : {
              borderBottomColor: colors.divider,
              borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
            },
      ]}
    >
      {kindLabel ? (
        <Text style={{ color: colors.textSecondary, fontSize: 11, lineHeight: 15, fontWeight: '700' }}>
          {kindLabel}
        </Text>
      ) : null}
      <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>
        {row.name}
        {highlighted ? (
          <Text style={{ color: colors.primaryStrong, fontWeight: '700' }}> · Bị lỗi</Text>
        ) : null}
        {daysText ? <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>  ·  {daysText}</Text> : null}
      </Text>
      <Text style={{ color: row.standing.active ? colors.success : colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '600' }}>
        {row.standing.label}
      </Text>
    </View>
  );
}

function PhotoStrip({
  urls,
  labelPrefix,
  onPressPhoto,
}: {
  urls: string[];
  labelPrefix: string;
  onPressPhoto: (url: string, label: string) => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.photos}>
      {urls.map((url, idx) => {
        const label = `${labelPrefix} ${idx + 1}`;
        return (
          <Pressable
            key={url}
            accessibilityRole="button"
            accessibilityLabel={`Phóng to ${label.toLowerCase()}`}
            onPress={() => onPressPhoto(url, label)}
            style={({ pressed }) => [styles.photoThumbWrap, { opacity: pressed ? 0.8 : 1 }]}
          >
            <Image
              source={{ uri: url }}
              accessibilityIgnoresInvertColors
              accessibilityLabel={label}
              style={[styles.photo, { borderColor: colors.border }]}
            />
            <View style={styles.zoomBadge} pointerEvents="none">
              <ZoomIn size={12} strokeWidth={iconStroke} color="#FFFFFF" />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerCenter: { flex: 1, alignItems: 'center' },
  title: { textAlign: 'center', fontSize: 18, lineHeight: 24, fontWeight: '700' },
  headerSubtitle: { fontSize: 12, lineHeight: 16, fontWeight: '600', marginTop: 1 },
  headerSpace: { width: 44 },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  skeletonWrap: { marginHorizontal: -16 },
  heroCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  badgesRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  heroTopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  serviceTile: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { flex: 1, gap: 3 },
  heroTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  timeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 13, lineHeight: 18 },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  infoTile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoEyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  infoValue: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  rescheduleBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderLinkRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  orderPillText: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  sectionWrap: { gap: 8 },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionTitleGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  countPill: { minWidth: 24, height: 22, borderRadius: 999, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  countPillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  verdictCard: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  verdictBody: { padding: 14, gap: 12 },
  verdictHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  verdictIconTile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  verdictCopy: { flex: 1, minWidth: 0, gap: 2 },
  verdictTag: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  verdictResultBand: { padding: 14 },
  findingCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 10 },
  partCheckCard: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  partCheckThumbWrap: { position: 'relative', flexShrink: 0 },
  partCheckThumb: { width: 48, height: 48, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  findingHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  findingIconTile: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  findingCopy: { flex: 1, minWidth: 0, gap: 2 },
  findingTitleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  findingName: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  findingKindChip: { borderRadius: 6, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 2 },
  findingKindText: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
  findingReason: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, gap: 4 },
  faultyBriefBox: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  faultyChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  faultyChip: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  faultyChipText: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  verdictFooter: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  decisionCard: { borderWidth: 1, borderLeftWidth: 3, borderRadius: 16, padding: 14, gap: 10 },
  cardHeading: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  verdictText: { fontSize: 15, lineHeight: 22, fontWeight: '700' },
  sectionEyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  detailBlock: { borderRadius: 12, borderWidth: 1, padding: 11, gap: 3 },
  detailEyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  coverageGroups: { gap: 12 },
  coverageGroup: { gap: 4 },
  coverageGroupTitle: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.2, paddingHorizontal: 12 },
  coverageList: { gap: 4 },
  coverageRowBase: { paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  coverageTitleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  chevronTile: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  expandLink: { alignSelf: 'flex-start', paddingVertical: 2 },
  bodyText: { fontSize: 14, lineHeight: 20 },
  strong: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  button: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  row: { flexDirection: 'row', gap: 8 },
  flex: { flex: 1 },
  proofMetaGroup: { gap: 4 },
  step: { flexDirection: 'row', gap: 12 },
  stepRail: { width: 20, alignItems: 'center' },
  stepDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepLine: { width: 2, flex: 1, minHeight: 14, marginVertical: 2 },
  stepText: { flex: 1, gap: 2 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  photoThumbWrap: { position: 'relative' },
  photo: { width: 78, height: 78, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  zoomBadge: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(15, 23, 42, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 12, 20, 0.96)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  viewerTitle: {
    position: 'absolute',
    top: 48,
    left: 18,
    right: 76,
    color: '#FFFFFF',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  viewerClose: {
    position: 'absolute',
    top: 36,
    right: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  viewerImage: { width: '100%', height: '78%' },
  input: { minHeight: 96, borderWidth: 1, borderRadius: 12, padding: 12, textAlignVertical: 'top', fontSize: 14 },
  primary: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
