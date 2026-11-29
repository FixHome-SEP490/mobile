import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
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
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  User,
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
import WarrantyNextStepBanner from '../../components/customer/WarrantyNextStepBanner';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { useLiveRefresh, type LiveBatch } from '../../hooks/useLiveRefresh';
import { formatVnd } from '../../utils/format';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { vnDateTimeString } from '../../utils/vn-time';
import PublicOrderTrackingMap from '../guest/PublicOrderTrackingMap';
import { chosenSessionLabel, warrantyTimelineSteps } from './warranty-timeline';
import {
  claimNeedsCustomerResponse,
  customerNextStep,
  inspectionResultLabel,
  notCoveredReasonLabel,
  outcomeLabel,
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

  const coverageTitle = useMemo(() => {
    if (!claim) return '';
    const cov = coverages.find((c) => c.id === claim.warrantyCoverageId);
    return cov ? warrantyCoverageShortName(cov) : '';
  }, [claim, coverages]);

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
  const trimmedNoteLen = note.trim().length;

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <BackButton />
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Yêu cầu bảo hành</Text>
        <View style={styles.headerSpace} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {!claim && !loadError && <ActivityIndicator color={colors.primaryStrong} style={styles.loader} />}

        {!claim && !!loadError && (
          <View style={[styles.card, cardStyle, { alignItems: 'center', paddingVertical: 24 }]}>
            <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, textAlign: 'center' }}>{loadError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void load()}
              style={[styles.button, { borderColor: colors.border, paddingHorizontal: 20, marginTop: 4 }]}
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
            {/* Hero Summary Card (mirrors Web CustomerWarrantyDetailPage header) */}
            <View style={[styles.heroCard, cardStyle]}>
              <View style={styles.badgesRow}>
                <View style={[styles.pill, { backgroundColor: metaTone.bg }]}>
                  <ShieldCheck size={13} strokeWidth={iconStroke} color={metaTone.text} />
                  <PillText style={[styles.pillText, { color: metaTone.text }]}>{meta.label}</PillText>
                </View>
                {claim.submittedAfterExpiry ? (
                  <View style={[styles.pill, { backgroundColor: colors.tone.warning.bg }]}>
                    <PillText style={[styles.pillText, { color: colors.tone.warning.text }]}>Gửi sau hạn bảo hành</PillText>
                  </View>
                ) : null}
                {claim.order ? (
                  <Pressable
                    testID="warranty-order-link"
                    accessibilityRole="link"
                    accessibilityLabel={`Xem đơn gốc ${claim.order.code}`}
                    onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: claim.order!.id })}
                    style={({ pressed }) => [
                      styles.orderPill,
                      { borderColor: colors.border, backgroundColor: colors.background, opacity: pressed ? 0.8 : 1 },
                    ]}
                  >
                    <PillText style={[styles.orderPillText, { color: colors.primaryStrong }]}>
                      Xem đơn gốc #{claim.order.code}
                    </PillText>
                    <ExternalLink size={12} strokeWidth={iconStroke} color={colors.primaryStrong} />
                  </Pressable>
                ) : null}
              </View>

              <View style={{ gap: 4 }}>
                <Text style={[styles.heroTitle, { color: colors.text }]}>
                  {coverageTitle || 'Yêu cầu bảo hành'}
                </Text>
                {claim.technician?.fullName ? (
                  <View style={styles.metaLine}>
                    <User size={14} strokeWidth={iconStroke} color={colors.textSecondary} />
                    <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                      Kỹ thuật viên: <Text style={{ color: colors.text, fontWeight: '600' }}>{claim.technician.fullName}</Text>
                    </Text>
                  </View>
                ) : null}
                <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                  Gửi lúc {vnDateTimeString(claim.submittedAt)}
                </Text>
              </View>

              {session ? (
                <View style={[styles.appointmentBar, { borderTopColor: colors.divider }]} testID="warranty-schedule">
                  <View style={[styles.scheduleIconTile, { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint }]}>
                    <CalendarClock size={iconSize.md} strokeWidth={iconStroke} color={colors.primaryStrong} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Buổi hẹn kiểm tra</Text>
                    <Text style={[styles.strong, { color: colors.text }]}>{session}</Text>
                  </View>
                  {claim.canReschedule ? (
                    <Pressable
                      testID="warranty-reschedule"
                      accessibilityRole="button"
                      onPress={() => { setMoveError(''); setMoving(true); }}
                      style={({ pressed }) => [
                        styles.rescheduleBtn,
                        { borderColor: colors.border, backgroundColor: colors.surface, opacity: pressed ? 0.8 : 1 },
                      ]}
                    >
                      <Text style={{ color: colors.primaryStrong, fontWeight: '700', fontSize: 13 }}>Đổi lịch</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Next Step Guidance (mirrors Web WarrantyNextStep) */}
            {nextStep ? <WarrantyNextStepBanner step={nextStep} /> : null}

            {/* Customer Description & Attachments */}
            <View style={[styles.card, cardStyle]}>
              <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>MÔ TẢ SỰ CỐ</Text>
              <Text style={[styles.bodyText, { color: colors.text }]}>{claim.description}</Text>
              {claim.evidenceRefs?.length ? (
                <View style={styles.photos}>
                  {claim.evidenceRefs.map((url, index) => (
                    <Image
                      key={url}
                      source={{ uri: url }}
                      accessibilityIgnoresInvertColors
                      accessibilityLabel={`Ảnh đính kèm ${index + 1}`}
                      style={[styles.photo, { borderColor: colors.border }]}
                    />
                  ))}
                </View>
              ) : null}
              {claim.resolutionNotes ? (
                <View style={[styles.noteBox, { backgroundColor: colors.background }]}>
                  <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>
                    <Text style={{ fontWeight: '700' }}>Phản hồi: </Text>
                    {claim.resolutionNotes}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Inspection Result (mirrors Web WarrantyClaimCard claim-inspection) */}
            {claim.inspection ? (
              <View
                testID="claim-inspection"
                style={[
                  styles.card,
                  claim.inspection.result === 'not_covered'
                    ? { backgroundColor: colors.background, borderColor: colors.border }
                    : { backgroundColor: colors.tone.success.bg, borderColor: colors.tone.success.fg + '44' },
                ]}
              >
                <Text style={[styles.sectionEyebrow, { color: claim.inspection.result === 'not_covered' ? colors.textSecondary : colors.tone.success.text }]}>
                  KẾT QUẢ KIỂM TRA
                </Text>
                <Text style={[styles.strong, { color: colors.text }]}>
                  {inspectionResultLabel[claim.inspection.result] ?? 'Chưa xác định'}
                </Text>
                {claim.inspection.result === 'not_covered' && claim.inspection.reasonCode ? (
                  <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>
                    <Text style={{ fontWeight: '700' }}>Lý do: </Text>
                    {notCoveredReasonLabel[claim.inspection.reasonCode] ?? 'Lý do khác'}
                  </Text>
                ) : null}
                {claim.outcomeCode ? (
                  <View style={[styles.outcomeBox, { backgroundColor: colors.surface }]}>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Kết cục</Text>
                    <Text style={{ color: colors.text, fontSize: 14, fontWeight: '700' }}>
                      {outcomeLabel[claim.outcomeCode] ?? claim.outcomeCode}
                      {claim.outcomeCode === 'unfixed' && claim.refundAmount
                        ? ` · Đã hoàn ${formatVnd(claim.refundAmount)} vào ví`
                        : ''}
                    </Text>
                  </View>
                ) : null}
                {claim.inspection.findings ? (
                  <Text style={[styles.bodyText, { color: colors.text }]}>
                    <Text style={{ fontWeight: '700' }}>Chẩn đoán của kỹ thuật viên: </Text>
                    {claim.inspection.findings}
                  </Text>
                ) : null}
                {claim.inspection.reServiceNotes ? (
                  <Text style={[styles.bodyText, { color: colors.text }]}>
                    <Text style={{ fontWeight: '700' }}>Ghi chú sau khi xử lý: </Text>
                    {claim.inspection.reServiceNotes}
                  </Text>
                ) : null}
                {claim.inspection.evidenceRefs?.length ? (
                  <View style={styles.photos}>
                    {claim.inspection.evidenceRefs.map((url, idx) => (
                      <Image key={url} source={{ uri: url }} accessibilityIgnoresInvertColors accessibilityLabel={`Ảnh kiểm tra ${idx + 1}`} style={[styles.photo, { borderColor: colors.border }]} />
                    ))}
                  </View>
                ) : null}
                {claim.inspection.reServiceEvidenceRefs?.length ? (
                  <View style={styles.photos}>
                    {claim.inspection.reServiceEvidenceRefs.map((url, idx) => (
                      <Image key={url} source={{ uri: url }} accessibilityIgnoresInvertColors accessibilityLabel={`Ảnh sau xử lý ${idx + 1}`} style={[styles.photo, { borderColor: colors.border }]} />
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Customer Decision Block (right under inspection result, matching Web) */}
            {waiting ? (
              <View
                testID="warranty-respond"
                style={[styles.decisionCard, { borderColor: colors.warning, backgroundColor: colors.tone.warning.bg }]}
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
                          { borderColor: colors.border, backgroundColor: colors.surface, opacity: pressed ? 0.85 : 1 },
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
                      style={[styles.input, { borderColor: colors.border, backgroundColor: colors.surface, color: colors.text }]}
                    />
                    {!!respondError && <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, fontSize: 13 }}>{respondError}</Text>}
                    <View style={styles.row}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={sending}
                        onPress={() => { setDisputing(false); setRespondError(''); }}
                        style={[styles.button, styles.flex, { borderColor: colors.border, backgroundColor: colors.surface }]}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700' }}>Quay lại</Text>
                      </Pressable>
                      <Pressable
                        testID="warranty-respond-send"
                        accessibilityRole="button"
                        disabled={sending || trimmedNoteLen < MIN_NOTE}
                        onPress={() => submitDecision('dispute')}
                        style={[styles.primary, styles.flex, { backgroundColor: colors.primaryStrong, opacity: sending || trimmedNoteLen < MIN_NOTE ? 0.5 : 1 }]}
                      >
                        <Text style={styles.primaryText}>{sending ? 'Đang gửi…' : 'Gửi phản hồi'}</Text>
                      </Pressable>
                    </View>
                  </>
                )}
              </View>
            ) : null}

            {/* Live Tracking & Site Proof */}
            {hasProof && proof ? (
              <View style={[styles.card, cardStyle]} testID="warranty-customer-proof">
                <Text style={[styles.sectionEyebrow, { color: colors.textSecondary }]}>MINH CHỨNG TẠI HIỆN TRƯỜNG</Text>
                {proof.enRouteAt ? (
                  <Text style={[styles.metaText, { color: colors.text }]}>
                    Kỹ thuật viên bắt đầu di chuyển lúc <Text style={{ fontWeight: '700' }}>{vnDateTimeString(proof.enRouteAt)}</Text>
                  </Text>
                ) : null}
                {proof.arrivedAt ? (
                  <Text style={[styles.metaText, { color: colors.text }]}>
                    Đã có mặt kiểm tra lúc <Text style={{ fontWeight: '700' }}>{vnDateTimeString(proof.arrivedAt)}</Text>
                    {proof.distanceMeters !== null ? ` (cách điểm hẹn ${Math.round(proof.distanceMeters)} m)` : ''}
                  </Text>
                ) : null}
                {proof.faceVerified ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={15} strokeWidth={iconStroke} color={colors.success} />
                    <Text style={{ color: colors.success, fontSize: 13, fontWeight: '700' }}>
                      Đã xác minh khuôn mặt kỹ thuật viên tại điểm hẹn
                    </Text>
                  </View>
                ) : null}

                {trackingActive && tracking?.technicianLocation ? (
                  <PublicOrderTrackingMap technicianLocation={tracking.technicianLocation} destination={tracking.destination} />
                ) : null}
                {trackingActive && !tracking?.technicianLocation ? (
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                    Kỹ thuật viên đang di chuyển tới địa chỉ bảo hành.
                  </Text>
                ) : null}

                {([
                  ['Ảnh hiện trường trước sửa', proof.beforePhotos],
                  ['Ảnh sau khi bảo hành', proof.afterPhotos],
                ] as const).map(([label, urls]) =>
                  urls.length ? (
                    <View key={label} style={{ gap: 6, marginTop: 4 }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>{label}</Text>
                      <View style={styles.photos}>
                        {urls.map((url, index) => (
                          <Image
                            key={url}
                            source={{ uri: url }}
                            accessibilityIgnoresInvertColors
                            accessibilityLabel={`${label} ${index + 1}`}
                            style={[styles.photo, { borderColor: colors.border }]}
                          />
                        ))}
                      </View>
                    </View>
                  ) : null,
                )}
              </View>
            ) : null}

            {/* Timeline Card */}
            <View style={[styles.card, cardStyle]} testID="warranty-timeline">
              <Text style={[styles.strong, { color: colors.text }]}>Tiến trình</Text>
              <View style={{ gap: 2 }}>
                {steps.map((step, index) => {
                  const isLast = index === steps.length - 1;
                  const dotColor = step.done
                    ? colors.success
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
                              ? { backgroundColor: colors.success, borderColor: colors.success }
                              : step.current
                                ? { backgroundColor: colors.primarySoft, borderColor: colors.primaryStrong, borderWidth: 2 }
                                : { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1.5 },
                          ]}
                        >
                          {step.done ? <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '800' }}>✓</Text> : null}
                          {step.current && !step.done ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor }} /> : null}
                        </View>
                        {!isLast ? (
                          <View style={[styles.stepLine, { backgroundColor: step.done ? colors.success + '55' : colors.border }]} />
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
            </View>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700' },
  headerSpace: { width: 44 },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  loader: { paddingVertical: 32 },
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
  orderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  orderPillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  heroTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { fontSize: 13, lineHeight: 19 },
  appointmentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  scheduleIconTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rescheduleBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 8 },
  decisionCard: { borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 10 },
  sectionEyebrow: { fontSize: 11, lineHeight: 16, fontWeight: '700', letterSpacing: 0.4 },
  bodyText: { fontSize: 14, lineHeight: 20 },
  noteBox: { borderRadius: 10, padding: 10 },
  outcomeBox: { borderRadius: 10, padding: 10, gap: 2 },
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
  step: { flexDirection: 'row', gap: 12 },
  stepRail: { width: 20, alignItems: 'center' },
  stepDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepLine: { width: 2, flex: 1, minHeight: 14, marginVertical: 2 },
  stepText: { flex: 1, gap: 2 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  photo: { width: 72, height: 72, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  input: { minHeight: 96, borderWidth: 1, borderRadius: 12, padding: 12, textAlignVertical: 'top', fontSize: 14 },
  primary: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
