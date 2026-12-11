import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  LayoutAnimation,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  User,
  Wrench,
  X,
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
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { vnDateTimeString } from '../../utils/vn-time';
import PublicOrderTrackingMap from '../guest/PublicOrderTrackingMap';
import { chosenSessionLabel, warrantyTimelineSteps } from './warranty-timeline';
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
} from './customer-warranty';

const MIN_NOTE = 10;

/**
 * One warranty claim on its own screen (matches Web CustomerWarrantyDetailPage + WarrantyClaimCard):
 * follows the technician live like a booking and links back to the original order.
 */
export default function CustomerWarrantyClaimDetailScreen() {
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
    setMoveBusy(true);
    setMoveError('');
    try {
      const updated = await ordersApi.rescheduleWarrantyClaim(claimId, session);
      if (alive.current) {
        setClaim((prev) => (prev ? { ...prev, ...updated, order: prev.order } : updated));
        setMoving(false);
      }
    } catch (error) {
      if (alive.current) setMoveError(extractApiErrorMessage(error, 'Chưa đổi được lịch. Vui lòng chọn buổi khác.'));
    } finally {
      if (alive.current) setMoveBusy(false);
    }
  };

  const copy = useMemo(() => warrantyCustomerPromptCopy(claim ?? ({} as never)), [claim]);
  const waiting = claim ? claimNeedsCustomerResponse(claim) : false;

  const submitDecision = (decision: 'agree' | 'dispute') => {
    if (!claim || sending) return;
    if (decision === 'dispute' && note.trim().length < MIN_NOTE) {
      setRespondError(`Vui lòng mô tả lý do ít nhất ${MIN_NOTE} ký tự.`);
      return;
    }
    Alert.alert('Xác nhận phản hồi', decision === 'agree' ? copy.agree : copy.dispute, [
      { text: 'Quay lại', style: 'cancel' },
      {
        text: 'Gửi',
        onPress: () => {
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
            .catch((error) => {
              if (alive.current) setRespondError(extractApiErrorMessage(error, 'Chưa gửi được phản hồi. Vui lòng thử lại.'));
            })
            .finally(() => {
              if (alive.current) setSending(false);
            });
        },
      },
    ]);
  };

  const cardStyle = { backgroundColor: colors.surface, borderColor: colors.border };
  const steps = claim ? warrantyTimelineSteps(claim) : [];
  const session = claim ? chosenSessionLabel(claim) : '';
  const meta = claim ? warrantyClaimDisplayMeta(claim) : null;
  const metaTone = meta ? warrantyToneColors(colors, meta.tone) : null;
  const nextStep = claim ? customerNextStep(claim) : null;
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
          faulty: !!claim.coveredCoverageIds?.includes(c.id),
        }))
    : [];
  const faultyRows = lineRows.filter((row) => row.faulty);
  const lineGroups = [
    { key: 'labor', title: 'Công sửa', rows: lineRows.filter((row) => row.kind === 'Công sửa') },
    { key: 'parts', title: 'Linh kiện', rows: lineRows.filter((row) => row.kind === 'Linh kiện') },
    { key: 'other', title: 'Hạng mục khác', rows: lineRows.filter((row) => row.kind !== 'Công sửa' && row.kind !== 'Linh kiện') },
  ].filter((group) => group.rows.length > 0);
  const trimmedNoteLen = note.trim().length;
  const currentStep = steps.find((step) => step.current) ?? steps[steps.length - 1];
  const proofPhotoCount = proof ? proof.beforePhotos.length + proof.afterPhotos.length : 0;

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <BackButton />
        <View style={styles.headerCenter}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Yêu cầu bảo hành</Text>
          {claim?.order?.code ? (
            <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
              #{claim.order.code}
            </Text>
          ) : null}
        </View>
        <View style={styles.headerSpace} />
      </View>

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
                    {claim.canReschedule && claim.rescheduleCount ? (
                      <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 15 }}>
                        Đã đổi lịch {claim.rescheduleCount} lần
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

              {claim.order ? (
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
            {nextStep ? <WarrantyNextStepBanner step={nextStep} compact /> : null}

            {/* Kết luận kiểm tra: only once a manager decided. */}
            {claim.inspection ? (
              <View style={styles.sectionWrap}>
                <View style={styles.sectionHeaderRow}>
                  <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Kết luận kiểm tra</Text>
                  <View style={[styles.pill, { backgroundColor: claim.inspection.result === 'not_covered' ? colors.tone.neutral.bg : colors.tone.success.bg }]}>
                    <PillText style={[styles.pillText, { color: claim.inspection.result === 'not_covered' ? colors.tone.neutral.text : colors.tone.success.text }]}>
                      {claim.inspection.result === 'not_covered' ? 'Không bảo hành' : 'Được bảo hành'}
                    </PillText>
                  </View>
                </View>
                <View testID="claim-inspection" style={[styles.card, cardStyle]}>
                  <Text style={[styles.verdictText, { color: colors.text }]}>
                    {customerInspectionLabel[claim.inspection.result] ?? 'Chưa xác định'}
                  </Text>
                  {claim.inspection.result === 'not_covered' && claim.inspection.reasonCode ? (
                    <View style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}>
                      <Text style={[styles.detailEyebrow, { color: colors.textSecondary }]}>Lý do</Text>
                      <Text style={[styles.bodyText, { color: colors.text }]}>
                        {notCoveredReasonLabel[claim.inspection.reasonCode] ?? 'Lý do khác'}
                      </Text>
                    </View>
                  ) : null}
                  {faultyRows.length ? (
                    <View testID="claim-faulty-lines" style={{ gap: 8 }}>
                      <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>Hạng mục bị lỗi</Text>
                      {faultyRows.map((row) => (
                        <CoverageLineRow key={row.id} row={row} variant="boxed" />
                      ))}
                    </View>
                  ) : null}
                  {claim.inspection.findings ? (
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
                  {claim.partChecks?.length ? (
                    <View testID="claim-part-checks" style={{ gap: 8 }}>
                      <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>Kiểm tra linh kiện</Text>
                      {claim.partChecks.map((check) => {
                        const part = claim.originalPartRecords?.find((p) => p.id === check.declarationId);
                        const sealText = check.sealStatus === 'intact'
                          ? 'Tem còn nguyên'
                          : check.sealStatus === 'broken'
                            ? 'Tem bị rách, bóc'
                            : 'Không còn tem';
                        const serialText = check.serialMatches === true
                          ? 'Serial khớp'
                          : check.serialMatches === false
                            ? 'Serial không khớp'
                            : 'Không có serial';
                        const hasPhotoUrl = /^https?:\/\//i.test(check.photoRef);
                        return (
                          <View
                            key={check.declarationId}
                            style={[styles.detailBlock, { backgroundColor: colors.background, borderColor: colors.divider }]}
                          >
                            <Text style={[styles.bodyText, { color: colors.text, fontWeight: '600' }]}>
                              {part?.name ?? 'Linh kiện đã lắp'}
                            </Text>
                            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                              {sealText} · {serialText}
                            </Text>
                            {hasPhotoUrl ? (
                              <PhotoStrip
                                urls={[check.photoRef]}
                                labelPrefix={`Ảnh tem ${part?.name ?? 'linh kiện'}`}
                                onPressPhoto={(url, label) => setZoomPhoto({ url, label })}
                              />
                            ) : (
                              <Text style={[styles.metaText, { color: colors.textSecondary }]}>Đã đính kèm ảnh tem kiểm tra</Text>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Sau khi xử lý: what the technician did and the photos of the result */}
            {claim.inspection?.reServiceNotes || claim.inspection?.reServiceEvidenceRefs?.length ? (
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
                  {claim.inspection?.reServiceNotes ? (
                    <Text style={[styles.bodyText, { color: colors.textSecondary }]}>{claim.inspection.reServiceNotes}</Text>
                  ) : null}
                  {claim.inspection?.reServiceEvidenceRefs?.length ? (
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
            {lineRows.length ? (
              <View style={styles.sectionWrap}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleGroup}>
                    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Bảo hành của đơn này</Text>
                    <View style={[styles.countPill, { backgroundColor: colors.divider }]}>
                      <PillText style={[styles.countPillText, { color: colors.textSecondary }]}>{lineRows.length}</PillText>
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
                          {group.rows.map((row, idx) => (
                            <CoverageLineRow
                              key={row.id}
                              row={row}
                              showDays
                              showKind={false}
                              showFaultyBadge
                              isLast={idx === group.rows.length - 1}
                            />
                          ))}
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              </View>
            ) : null}

            {/* Customer Decision Block */}
            {waiting ? (
              <View
                testID="warranty-respond"
                style={[
                  styles.decisionCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.primaryTint,
                    borderLeftColor: colors.primaryStrong,
                  },
                ]}
              >
                {!disputing ? (
                  <>
                    <Text style={[styles.strong, { color: colors.text }]}>{copy.question}</Text>
                    {!!respondError && <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, fontSize: 13 }}>{respondError}</Text>}
                    <View style={styles.row}>
                      <Pressable
                        testID="warranty-respond-agree"
                        accessibilityRole="button"
                        disabled={sending}
                        onPress={() => submitDecision('agree')}
                        style={({ pressed }) => [
                          styles.primary,
                          styles.flex,
                          { backgroundColor: colors.primaryStrong, opacity: sending ? 0.5 : pressed ? 0.88 : 1 },
                        ]}
                      >
                        <Text style={styles.primaryText}>{sending ? 'Đang gửi…' : copy.agree}</Text>
                      </Pressable>
                      <Pressable
                        testID="warranty-respond-dispute"
                        accessibilityRole="button"
                        disabled={sending}
                        onPress={() => { setRespondError(''); setDisputing(true); }}
                        style={({ pressed }) => [
                          styles.button,
                          styles.flex,
                          { borderColor: colors.border, backgroundColor: colors.background, opacity: pressed ? 0.85 : 1 },
                        ]}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700' }}>{copy.dispute}</Text>
                      </Pressable>
                    </View>
                  </>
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
                    {!!respondError && <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, fontSize: 13 }}>{respondError}</Text>}
                    <View style={styles.row}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={sending}
                        onPress={() => { setDisputing(false); setRespondError(''); }}
                        style={({ pressed }) => [
                          styles.button,
                          styles.flex,
                          { borderColor: colors.border, backgroundColor: colors.background, opacity: pressed ? 0.85 : 1 },
                        ]}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700' }}>Quay lại</Text>
                      </Pressable>
                      <Pressable
                        testID="warranty-respond-send"
                        accessibilityRole="button"
                        disabled={sending || trimmedNoteLen < MIN_NOTE}
                        onPress={() => submitDecision('dispute')}
                        style={({ pressed }) => [
                          styles.primary,
                          styles.flex,
                          { backgroundColor: colors.primaryStrong, opacity: sending || trimmedNoteLen < MIN_NOTE ? 0.5 : pressed ? 0.88 : 1 },
                        ]}
                      >
                        <Text style={styles.primaryText}>{sending ? 'Đang gửi…' : 'Gửi phản hồi'}</Text>
                      </Pressable>
                    </View>
                  </>
                )}
              </View>
            ) : null}

            {/* Customer Description & Attachments */}
            <View style={styles.sectionWrap}>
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
            </View>

            {/* Live Tracking & Site Proof */}
            {hasProof && proof ? (
              <SectionAccordion
                testID="warranty-customer-proof"
                title="Minh chứng hiện trường"
                summary={trackingActive ? 'Đang di chuyển' : proofPhotoCount > 0 ? `${proofPhotoCount} ảnh` : 'Đã ghi nhận'}
                defaultOpen={trackingActive}
              >
                <View style={styles.proofMetaGroup}>
                  {proof.enRouteAt ? (
                    <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                      Xuất phát: <Text style={{ fontWeight: '600', color: colors.text }}>{vnDateTimeString(proof.enRouteAt)}</Text>
                    </Text>
                  ) : null}
                  {proof.arrivedAt ? (
                    <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                      Đã đến: <Text style={{ fontWeight: '600', color: colors.text }}>{vnDateTimeString(proof.arrivedAt)}</Text>
                      {proof.distanceMeters !== null ? ` (cách ${Math.round(proof.distanceMeters)} m)` : ''}
                    </Text>
                  ) : null}
                  {proof.faceVerified ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2 size={14} strokeWidth={iconStroke} color={colors.tone.success.fg} />
                      <Text style={{ color: colors.tone.success.text, fontSize: 13, fontWeight: '600' }}>
                        Đã xác minh khuôn mặt
                      </Text>
                    </View>
                  ) : null}
                </View>

                {trackingActive && tracking?.technicianLocation ? (
                  <PublicOrderTrackingMap technicianLocation={tracking.technicianLocation} destination={tracking.destination} />
                ) : null}
                {trackingActive && !tracking?.technicianLocation ? (
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                    Kỹ thuật viên đang di chuyển tới địa chỉ bảo hành.
                  </Text>
                ) : null}

                {([
                  ['Ảnh trước sửa', proof.beforePhotos],
                  ['Ảnh sau bảo hành', proof.afterPhotos],
                ] as const).map(([label, urls]) =>
                  urls.length ? (
                    <View key={label} style={{ gap: 6, marginTop: 4 }}>
                      <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>{label}</Text>
                      <PhotoStrip
                        urls={urls}
                        labelPrefix={label}
                        onPressPhoto={(url, photoLabel) => setZoomPhoto({ url, label: photoLabel })}
                      />
                    </View>
                  ) : null,
                )}
              </SectionAccordion>
            ) : null}

            {/* Timeline Card */}
            <SectionAccordion
              testID="warranty-timeline"
              title="Tiến trình"
              summary={currentStep?.label}
              defaultOpen={false}
            >
              <View style={{ gap: 2, paddingTop: 4 }}>
                {steps.map((step, index) => {
                  const isLast = index === steps.length - 1;
                  const dotColor = step.done
                    ? colors.tone.success.fg
                    : step.current
                      ? colors.primaryStrong
                      : colors.muted;
                  return (
                    <View key={step.key} style={styles.step}>
                      <View style={styles.stepRail}>
                        <View
                          style={[
                            styles.stepDot,
                            step.done
                              ? { backgroundColor: colors.tone.success.fg, borderColor: colors.tone.success.fg }
                              : step.current
                                ? { backgroundColor: colors.primarySoft, borderColor: colors.primaryStrong, borderWidth: 2 }
                                : { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1.5 },
                          ]}
                        >
                          {step.done ? <Check size={11} strokeWidth={2.5} color="#FFFFFF" /> : null}
                          {step.current && !step.done ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor }} /> : null}
                        </View>
                        {!isLast ? (
                          <View style={[styles.stepLine, { backgroundColor: step.done ? colors.tone.success.fg + '44' : colors.border }]} />
                        ) : null}
                      </View>
                      <View style={[styles.stepText, !isLast && { paddingBottom: 14 }]}>
                        <Text
                          style={{
                            color: step.done || step.current ? colors.text : colors.textSecondary,
                            fontWeight: step.current ? '700' : '600',
                            fontSize: 14,
                            lineHeight: 20,
                          }}
                        >
                          {step.label}
                        </Text>
                        {step.note ? (
                          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{step.note}</Text>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            </SectionAccordion>
          </>
        )}
      </ScrollView>

      {claim ? (
        <WarrantySlotSheet
          orderId={claim.serviceOrderId}
          excludeClaimId={claim.id}
          visible={moving}
          title="Đổi buổi hẹn bảo hành"
          confirmLabel="Xác nhận đổi lịch"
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
      <View style={styles.coverageTitleRow}>
        <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', flex: 1 }}>
          {row.name}
          {highlighted ? (
            <Text style={{ color: colors.primaryStrong, fontWeight: '700' }}> · Bị lỗi</Text>
          ) : null}
        </Text>
        {daysText ? (
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 20, fontWeight: '600' }}>
            {daysText}
          </Text>
        ) : null}
      </View>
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

function SectionAccordion({
  testID,
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  testID?: string;
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [override, setOverride] = useState<{ defaultOpen: boolean; open: boolean } | null>(null);
  const open = override?.defaultOpen === defaultOpen ? override.open : defaultOpen;

  return (
    <View testID={testID} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}${summary ? `, ${summary}` : ''}`}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          if (!reduceMotion && typeof LayoutAnimation?.configureNext === 'function') {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          }
          setOverride({ defaultOpen, open: !open });
        }}
        style={styles.accordionHeader}
      >
        <Text style={[styles.cardHeading, { color: colors.text, flex: 1 }]}>{title}</Text>
        {!open && summary ? (
          <Text style={[styles.accordionSummary, { color: colors.textSecondary }]} numberOfLines={1}>
            {summary}
          </Text>
        ) : null}
        <View style={[styles.chevronTile, { backgroundColor: colors.background }]}>
          {open
            ? <ChevronUp size={16} strokeWidth={iconStroke} color={colors.textSecondary} />
            : <ChevronDown size={16} strokeWidth={iconStroke} color={colors.textSecondary} />}
        </View>
      </Pressable>
      {open ? children : null}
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
  accordionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  accordionSummary: { maxWidth: 160, fontSize: 12, lineHeight: 16, fontWeight: '600' },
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
