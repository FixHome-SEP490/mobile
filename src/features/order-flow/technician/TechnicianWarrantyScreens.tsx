import { chosenSessionLabel } from '../../../screens/customer/warranty-timeline';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Keyboard, LayoutAnimation, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import {
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleDot,
  Clock,
  ExternalLink,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Phone,
  Plus,
  ShieldCheck,
  Square,
  SquareCheck,
  User,
  Wrench,
  X,
  ZoomIn,
} from 'lucide-react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { WarrantyCommandDto } from '../aftercare/aftercare-contracts';
import { useTechnicianWarranty } from './useTechnicianWarranty';
import { technicianWarrantyTask } from './technician-warranty-controller';
import { warrantyStepperSteps } from './warranty-stepper';
import { technicianWarrantyApi, type TechnicianWarrantyClaim, type WarrantyEvidenceItem } from '../../../api/technician-warranty.api';

import { partRequestsApi } from '../../../api/part-requests.api';
import { WarrantyPhotos } from '../aftercare/WarrantyPhotos';
import { FaultyReturnCard } from './FaultyReturnCard';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import PillText from '../../../components/PillText';
import { spacing, useAppTheme, type ThemeColors } from '../../../constants/theme';
import { vnDateString, vnDateTimeString } from '../../../utils/vn-time';
import BookingSessionPicker from '../../../components/BookingSessionPicker';
import { scheduleSummary, sessionWindow, type BookingSchedule } from '../../../utils/booking-session';
import { formatVnd } from '../../../utils/format';
import { extractApiErrorMessage, NETWORK_ERROR } from '../../../utils/input-validation';
import {
  inspectionResultLabel,
  outcomeLabel,
  warrantyCoverageKindLabel,
  warrantyCoverageShortName,
  warrantyCoverageStanding,
} from '../../../screens/customer/customer-warranty';
import { ordersApi, type CheckInFaceChallenge, type EvidenceUploadImage, type WarrantyCoverageItem } from '../../../api/orders.api';
import { findChatForBooking } from '../../../screens/technician/technician-chat-shortcut';
import { backFromFlow } from '../navigation/resume-order';
import { goHome } from '../../../components/BackButton';
import { useLiveRefresh } from '../../../hooks/useLiveRefresh';
import { useReduceMotion } from '../../../hooks/useReduceMotion';
import { technicianClaimLabel } from '../../../screens/technician/warranty/technician-warranty-groups';
import { captureFreshOrderPosition } from './arrival-proof-production';
import { isFreshOrderPosition } from './arrival-proof-controller';
import { captureCameraPhoto } from './camera-capture';
import FaceLivenessCamera, { type FaceCameraResult } from './FaceLivenessCamera';
import { createProductionWarrantyLocationTracker } from './warranty-location-tracker';


const makeFieldStyle = (colors: ThemeColors) => ({ minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, color: colors.text, backgroundColor: colors.background, textAlignVertical: 'top' as const, fontSize: 15, lineHeight: 22 });
const makeChoiceStyle = (colors: ThemeColors) => ({ minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: 10, justifyContent: 'center' as const, backgroundColor: colors.surface });
const makeChoiceTextStyle = (colors: ThemeColors) => ({ color: colors.text, fontSize: 15, lineHeight: 21 });

/** The warranty claims live in the "Bảo hành" part of the Jobs tab; the old entry points land there. */
export function TechnicianWarrantyInboxScreen() {
  const navigation = useNavigation<any>();
  useEffect(() => { navigation.replace('TechnicianMain', { screen: 'Jobs', params: { mode: 'warranty' } }); }, [navigation]);
  return null;
}

/** Read inside event handlers only; the React compiler rejects a direct Date.now() in a component body. */
const nowMs = () => Date.now();
export function TechnicianWarrantyTaskScreen() {
  const route = useRoute<any>(); const claimId = route.params?.claimId as string | undefined;
  return <TechnicianWarrantyTaskForClaim key={claimId ?? 'missing'} claimId={claimId} />;
}

/** The inspection session agreed with the customer, same date + morning/afternoon/evening choice as booking. */
function SlotPicker({ value, onChange, onSummaryChange, disabled }: { value: string | null; onChange: (iso: string | null) => void; onSummaryChange?: (summary: string) => void; disabled: boolean }) {
  const { colors } = useAppTheme();
  const [schedule, setSchedule] = useState<BookingSchedule | null>(null);
  const pick = (next: BookingSchedule | null) => {
    setSchedule(next);
    const window = next && next.mode === 'scheduled' ? sessionWindow(next) : null;
    // A session already under way starts "in a few minutes", so the server still sees a future time.
    onChange(window ? new Date(Math.max(window.start.getTime(), Date.now() + 10 * 60_000)).toISOString() : null);
    onSummaryChange?.(window && next ? scheduleSummary(next) : '');
  };
  return <View style={{ gap: spacing.sm }} pointerEvents={disabled ? 'none' : 'auto'}>
    <BookingSessionPicker value={schedule} onChange={pick} allowUrgent={false} />
    {value && schedule ? <Text style={{ color: colors.primaryStrong, fontSize: 13, fontWeight: '600' }}>Đã chọn: {scheduleSummary(schedule)}</Text> : null}
  </View>;
}

const animateAccordion = (reduceMotion: boolean) => {
  if (!reduceMotion && typeof LayoutAnimation?.configureNext === 'function') {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  }
};

/** Where the visit stands, in the same chain as the web page: "Bước X/Y · label" over one bar per step. */
function ProofStepper({ claim }: { claim: TechnicianWarrantyClaim }) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const ui = useMemo(() => getUi(colors), [colors]);
  const steps = warrantyStepperSteps(claim);
  const current = steps.find(s => s.state === 'current') ?? steps[steps.length - 1];
  const [open, setOpen] = useState(false);
  // Seven labelled circles do not fit a phone: show the current step and a bar, and open the full list on tap.
  return (
    <Pressable
      testID="warranty-proof-stepper"
      accessibilityRole="button"
      accessibilityLabel={`Bước ${current.n} trên ${steps.length}: ${current.label}. ${open ? 'Thu gọn' : 'Xem tất cả các bước'}`}
      accessibilityState={{ expanded: open }}
      onPress={() => { animateAccordion(reduceMotion); setOpen(v => !v); }}
      style={ui.stepperCard}
    >
      <View style={ui.stepperTop}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={ui.stepBadge}>
            <PillText style={ui.stepBadgeText}>Bước {current.n}/{steps.length}</PillText>
          </View>
          <Text style={ui.stepperTitle}>{current.label}</Text>
        </View>
        <View style={ui.chevronBox}>
          {open ? <ChevronUp size={18} strokeWidth={2} color={colors.textSecondary} /> : <ChevronDown size={18} strokeWidth={2} color={colors.textSecondary} />}
        </View>
      </View>
      <View style={ui.stepBars}>
        {steps.map(s => (
          <View
            key={s.n}
            style={[
              ui.stepBar,
              {
                backgroundColor: s.state === 'todo' ? colors.border : colors.primaryStrong,
                opacity: s.state === 'current' ? 0.55 : 1,
              },
            ]}
          />
        ))}
      </View>
      {open ? (
        <View style={ui.stepList}>
          {steps.map(s => (
            <View key={s.n} style={ui.stepListRow}>
              {s.state === 'done' ? (
                <CheckCircle2 size={20} strokeWidth={2} color={colors.primaryStrong} />
              ) : s.state === 'current' ? (
                <CircleDot size={20} strokeWidth={2} color={colors.primaryStrong} />
              ) : (
                <Circle size={20} strokeWidth={1.75} color={colors.muted} />
              )}
              <Text
                style={{
                  flex: 1,
                  fontSize: 14,
                  lineHeight: 20,
                  color: s.state === 'todo' ? colors.textSecondary : colors.text,
                  fontWeight: s.state === 'current' ? '700' : '500',
                }}
              >
                {s.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

const incomingText: Record<string, string> = { requested: 'Kho đang chuẩn bị linh kiện thay thế.', ready: 'Linh kiện đã sẵn sàng, hãy nhận hàng và quét mã QR xác nhận.', delivering: 'Linh kiện đang được giao, quét mã QR khi nhận.' };
let lastTechClaim: TechnicianWarrantyClaim | null = null;
function TechnicianWarrantyTaskForClaim({ claimId }: { claimId?: string }) {
  const { colors } = useAppTheme();
  const ui = useMemo(() => getUi(colors), [colors]);
  const field = useMemo(() => makeFieldStyle(colors), [colors]);
  const choice = useMemo(() => makeChoiceStyle(colors), [colors]);
  const choiceText = useMemo(() => makeChoiceTextStyle(colors), [colors]);
  const navigation = useNavigation<any>();
  const { controller, state } = useTechnicianWarranty(claimId ?? null);
  useEffect(() => () => controller.cancelConfirmation(), [controller]);
  // The controller drops its data whenever the app goes to the background (camera, picker) or the page is left; show the last read, read-only
  // (every command stays disabled until the claim is verified again), instead of blanking the whole task while it reloads.
  const fresh = state.claim.status === 'ready' ? state.claim.data : null;
  useEffect(() => { if (fresh) lastTechClaim = fresh; }, [fresh]);
  // Labour and each part have their own term; the claim only names the one being claimed.
  const orderId = fresh?.order.id;
  const [coverages, setCoverages] = useState<WarrantyCoverageItem[]>([]);
  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    ordersApi.getOrderWarranties(orderId).then(rows => { if (alive) setCoverages(Array.isArray(rows) ? rows : []); }).catch(() => undefined);
    return () => { alive = false; };
  }, [orderId]);
  const revalidating = !fresh && ['loading', 'unloaded'].includes(state.claim.status) && lastTechClaim?.id === claimId;
  const claim = fresh ?? (revalidating ? lastTechClaim : null);
  const task = state.task ?? (claim ? technicianWarrantyTask(claim) : null);
  const commands = controller.availableCommands();
  const [slot, setSlot] = useState<string | null>(null); const [slotSummary, setSlotSummary] = useState(''); const [moving, setMoving] = useState(false); const [moveError, setMoveError] = useState<string | null>(null); const [note, setNote] = useState(''); const [reason] = useState<'busy' | 'on_leave' | 'out_of_area' | 'other'>('busy');
  const [result, setResult] = useState<'covered_workmanship' | 'covered_part' | 'not_covered' | null>(null); const [findings, setFindings] = useState(''); const [notCoveredReasonCode, setNotCoveredReasonCode] = useState('customer_misuse'); const [photos, setPhotos] = useState<string[]>([]); const [openedAt] = useState(() => Date.now()); const [faultyIds, setFaultyIds] = useState<string[]>([]); const [coveredIds, setCoveredIds] = useState<string[]>([]); const [faultyCounts, setFaultyCounts] = useState<Record<string, number>>({}); const [returning, setReturning] = useState(false); const [returnError, setReturnError] = useState<string | null>(null);
  const [proofBusy, setProofBusy] = useState(false); const [gpsCapturing, setGpsCapturing] = useState(false); const [proofError, setProofError] = useState<string | null>(null); const [evidences, setEvidences] = useState<WarrantyEvidenceItem[]>([]); const [faceChallenge, setFaceChallenge] = useState<CheckInFaceChallenge | null>(null);
  const [reasonSheetOpen, setReasonSheetOpen] = useState(false); const [descExpanded, setDescExpanded] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; label: string } | null>(null);
  const openZoom = (url: string, label: string) => setZoomPhoto({ url, label });
  const proof = claim?.visit?.proof ?? null;
  const proofRequired = !!proof?.proofRequired;
  const proofActive = !!claim && proofRequired && claim.id === claimId;
  const reloadEvidences = useCallback(async (id: string) => {
    try { setEvidences(await technicianWarrantyApi.listEvidence(id)); }
    catch { /* Keep current thumbnails on transient read errors. */ }
  }, []);
  useEffect(() => {
    if (!proofActive || !claim || !['TW03c', 'TW04', 'TW05'].includes(task)) return;
    let alive = true;
    technicianWarrantyApi.listEvidence(claim.id).then(rows => { if (alive) setEvidences(rows); }).catch(() => undefined);
    return () => { alive = false; };
  }, [proofActive, claim, task, proof?.beforeCount, proof?.afterCount]);
  useEffect(() => {
    if (!proofActive || !claim || task !== 'TW03' || !proof?.enRouteAt || proof.arrivalVerifiedAt) return;
    let alive = true;
    const tracker = createProductionWarrantyLocationTracker(
      claim.id,
      () => alive && proofRequired && !!proof?.enRouteAt && !proof.arrivalVerifiedAt,
    );
    void tracker.start();
    return () => { alive = false; tracker.stop(); };
  }, [proofActive, claim, task, proofRequired, proof?.enRouteAt, proof?.arrivalVerifiedAt]);
  const bookingId = claim?.order.bookingId;
  const partLines = claim?.order.partLines ?? [];
  // The warranty lines the technician ticks as faulty; a backend that does not send them keeps the old part picker.
  const warrantyLines = (claim?.order.warrantyLines ?? []).filter(line => line.eligible);
  const useLines = warrantyLines.length > 0;
  const pickedParts = warrantyLines.filter(line => line.kind === 'part' && line.invoiceItemId && coveredIds.includes(line.id));
  const pickResult = (value: 'covered_workmanship' | 'covered_part' | 'not_covered') => {
    setResult(value);
    if (useLines) setCoveredIds(value === 'covered_workmanship' ? warrantyLines.filter(line => line.kind === 'labor').map(line => line.id) : []);
  };
  const part = claim?.partRequest && ['received', 'completed'].includes(claim.partRequest.status.toLowerCase()) ? claim.partRequest : null;
  const incoming = claim?.partRequest && ['requested', 'ready', 'delivering'].includes(claim.partRequest.status.toLowerCase()) ? claim.partRequest : null;
  // Declaring the replacement part as fitted (or returned) comes before reporting the warranty done; the faulty part can follow.
  const partsPending = !!claim?.partRequest && claim.partRequest.status.toLowerCase() !== 'cancelled' && (!part || !!part.items?.some(item => item.usageStatus === 'pending'));
  const markUsage = async (itemId: string, usage: 'used' | 'returned') => {
    if (!part || returning) return;
    setReturning(true); setReturnError(null);
    try { await partRequestsApi.updateItemUsage(part.id, itemId, usage); await controller.refreshClaim(); }
    catch { setReturnError('Chưa ghi nhận được. Vui lòng thử lại.'); }
    finally { setReturning(false); }
  };
  const reschedule = async () => {
    if (!claim || !slot || moving) return;
    setMoving(true); setMoveError(null);
    try { await technicianWarrantyApi.rescheduleVisit(claim.id, slot); setSlot(null); await controller.refreshClaim(); }
    catch { setMoveError('Chưa đổi được lịch. Vui lòng thử lại.'); }
    finally { setMoving(false); }
  };
  const openChat = async () => {
    if (!bookingId) return;
    try {
      const target = await findChatForBooking(bookingId);
      if (!target) { Alert.alert('Chưa có cuộc trò chuyện', 'Chưa có cuộc trò chuyện nào cho đơn này.'); return; }
      navigation.navigate('ChatThread', { conversationId: target.conversationId, counterpartName: target.counterpartName, serviceName: target.serviceName });
    } catch { Alert.alert('Không mở được', 'Không thể mở cuộc trò chuyện. Vui lòng thử lại.'); }
  };
  const confirmed = !!state.confirmation; const busy = ['verifying', 'submitting'].includes(state.phase) || proofBusy || gpsCapturing; const locked = busy || state.phase === 'confirming' || state.phase === 'unknown' || confirmed;
  // Real-time (PO 22/11/2026): a change of this order reads the claim again quietly, not while a command or its confirmation is open.
  useLiveRefresh(['order:updated'], () => { if (!locked) void controller.refreshClaim(); }, event => !event.payload.serviceOrderId || event.payload.serviceOrderId === claim?.order.id, { pollMs: 30_000 });
  const handleProofCheckIn = async () => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    try {
      const pos = await captureFreshOrderPosition();
      if (pos.permission !== 'granted' || !isFreshOrderPosition(pos, nowMs())) {
        setProofError('Chưa lấy được tọa độ GPS hợp lệ. Vui lòng bật định vị chính xác cao và thử lại.');
        return;
      }
      void controller.prepare('check-in', {
        lat: pos.lat, lng: pos.lng, accuracyMeters: pos.accuracyMeters, deviceInfo: Platform.OS,
      });
    } catch {
      setProofError('Không đọc được vị trí GPS hiện tại. Vui lòng thử lại.');
    } finally {
      setProofBusy(false);
    }
  };
  const openFaceCapture = async () => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    try {
      setFaceChallenge(await technicianWarrantyApi.getFaceChallenge(claim.id));
    } catch {
      setProofError('Chưa mở được máy ảnh xác minh khuôn mặt. Vui lòng thử lại.');
    } finally {
      setProofBusy(false);
    }
  };
  const submitFaceCapture = async (shot: FaceCameraResult) => {
    const chal = faceChallenge;
    setFaceChallenge(null);
    if (!claim || !shot.plain) return;
    setProofBusy(true); setProofError(null);
    try {
      const payload: EvidenceUploadImage = {
        uri: shot.plain.uri, name: shot.plain.name, type: shot.plain.type,
        ...(chal?.challenge && chal.token && shot.second ? { liveness: { token: chal.token, image: { uri: shot.second.uri, name: shot.second.name, type: shot.second.type } } } : {}),
      };
      await technicianWarrantyApi.uploadFace(claim.id, payload);
      await controller.refreshClaim();
    } catch (err) {
      setProofError(extractApiErrorMessage(err, 'Gửi ảnh khuôn mặt chưa thành công. Vui lòng chụp lại trực tiếp.'));
    } finally {
      setProofBusy(false);
    }
  };
  const captureProofEvidence = async (type: 'before' | 'after') => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    try {
      const shot = await captureCameraPhoto();
      if (!shot.ok) {
        if (shot.reason !== 'cancelled') setProofError(shot.message);
        return;
      }
      let uploadAsset: EvidenceUploadImage = shot.asset;
      if (Platform.OS !== 'web') {
        try {
          const normalized = await manipulateAsync(
            shot.asset.uri,
            [{ resize: { width: 1600 } }],
            { compress: 0.85, format: SaveFormat.JPEG },
          );
          if (normalized?.uri) {
            uploadAsset = {
              uri: normalized.uri,
              name: `${shot.asset.name.replace(/\.[^.]+$/, '') || 'evidence'}.jpg`,
              type: 'image/jpeg',
            };
          }
        } catch {
          // Keep original captured camera asset if image manipulator is unavailable.
        }
      }
      await technicianWarrantyApi.uploadEvidence(claim.id, type, uploadAsset);
      await reloadEvidences(claim.id);
      await controller.refreshClaim();
    } catch (err) {
      if (__DEV__) {
        const ax = err as { response?: { status?: number; data?: unknown }; message?: string };
        console.warn('[WarrantyProofUpload]', { status: ax?.response?.status, data: ax?.response?.data, message: ax?.message });
      }
      const ax = err as { isAxiosError?: boolean; response?: unknown };
      if (ax?.isAxiosError && !ax.response) {
        setProofError(NETWORK_ERROR);
      } else {
        setProofError(extractApiErrorMessage(err, 'Chưa tải được ảnh lên máy chủ. Vui lòng chụp lại.'));
      }
    } finally {
      setProofBusy(false);
    }
  };
  const removeProofEvidence = async (evidenceId: string) => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    try {
      await technicianWarrantyApi.deleteEvidence(claim.id, evidenceId);
      await reloadEvidences(claim.id);
      await controller.refreshClaim();
    } catch {
      setProofError('Không xóa được ảnh này. Vui lòng thử lại.');
    } finally {
      setProofBusy(false);
    }
  };
  const prepare = async (op: string) => {
    Keyboard.dismiss();
    let dto: WarrantyCommandDto = {};
    if (op === 'accept') dto = claim?.preferredSlot ? {} : { scheduledAt: slot ?? undefined };
    if (op === 'decline') dto = { reasonCode: reason, ...(reason === 'other' || note.trim() ? { note: note.trim() } : {}) };
    if (op === 'propose') dto = { result: result ?? undefined, ...(useLines && result && result !== 'not_covered' ? { coveredCoverageIds: coveredIds } : {}), ...(result === 'covered_part' && useLines ? { faultyInvoiceItemIds: pickedParts.map(l => l.invoiceItemId as string), faultyQuantities: Object.fromEntries(pickedParts.map(l => [l.invoiceItemId as string, faultyCounts[l.invoiceItemId as string] ?? l.quantity])) } : {}), ...(result === 'covered_part' && !useLines ? { faultyInvoiceItemIds: faultyIds, faultyQuantities: Object.fromEntries(faultyIds.map(id => [id, faultyCounts[id] ?? partLines.find(l => l.id === id)?.quantity ?? 1])) } : {}), findings: findings.trim(), ...(result === 'not_covered' ? { notCoveredReasonCode } : {}), ...(!proofRequired && result !== 'covered_workmanship' && photos.length ? { evidenceRefs: photos } : {}) };
    if (op === 'complete') {
      let gps: { lat?: number; lng?: number; accuracyMeters?: number } = {};
      if (proofRequired) {
        setGpsCapturing(true);
        try {
          const pos = await Promise.race([
            captureFreshOrderPosition(),
            new Promise<null>(resolve => setTimeout(() => resolve(null), 4000)),
          ]);
          if (pos && pos.permission === 'granted' && isFreshOrderPosition(pos, nowMs())) gps = { lat: pos.lat, lng: pos.lng, accuracyMeters: pos.accuracyMeters };
        } catch { /* Best-effort completion position; server records when present. */ }
        finally { setGpsCapturing(false); }
      }
      dto = { notes: note.trim(), ...(!proofRequired && photos.length ? { evidenceRefs: photos } : {}), ...gps };
    }
    // The controller forgets uploaded URLs whenever the app is backgrounded (picker, camera); the photos on screen are the ones just uploaded, so tell it again.
    if (!proofRequired && (op === 'propose' || op === 'complete')) controller.registerUploadedPhotos(photos);
    void controller.prepare(op as any, dto);
  };
  const afterPhotoCount = proof?.afterCount ?? 0;
  const footerSummaryText = !claim || confirmed ? null
    : task === 'TW02' ? (!slot && !claim?.preferredSlot ? 'Chọn ngày và buổi kiểm tra để bật nút nhận yêu cầu' : null)
    : task === 'TW04' ? (
      !result ? 'Hãy chọn loại kết luận kiểm tra'
        : findings.trim().length < 10 ? `Mô tả phát hiện tối thiểu 10 ký tự (${findings.trim().length}/10)`
          : useLines && result !== 'not_covered' && coveredIds.length === 0 ? 'Hãy chọn ít nhất 1 hạng mục bảo hành bị lỗi'
            : useLines && result === 'covered_part' && pickedParts.length === 0 ? 'Lỗi linh kiện: hãy chọn ít nhất 1 linh kiện bị hỏng'
          : !useLines && result === 'covered_part' && faultyIds.length === 0 ? 'Hãy chọn ít nhất 1 linh kiện bị hỏng'
            : !proofRequired && (result === 'not_covered' || result === 'covered_part') && photos.length === 0 ? 'Cần tải lên ít nhất 1 ảnh kiểm tra'
              : null
    ) : task === 'TW05' ? (
      partsPending ? 'Cần nhận & khai sử dụng linh kiện thay thế trước khi hoàn tất'
        : proofRequired && afterPhotoCount < 1 ? 'Cần chụp ít nhất 1 ảnh sau bảo hành'
          : note.trim().length < 10 ? `Ghi chú hoàn tất tối thiểu 10 ký tự (${note.trim().length}/10)`
            : null
    ) : null;
  const footerSummary = footerSummaryText ? <Text style={ui.footerHint}>{footerSummaryText}</Text> : undefined;
  const action = confirmed
    ? { label: busy ? 'Đang gửi…' : WARRANTY_CONFIRM_LABEL[state.confirmation!.operation] ?? 'Xác nhận thao tác', loading: busy, disabled: busy || state.phase !== 'confirming', testID: 'technician-warranty-primary-action', onPress: () => { Keyboard.dismiss(); void controller.submitConfirmation(); } }
    : busy && claim
      ? { label: gpsCapturing ? 'Đang lấy GPS…' : state.phase === 'verifying' ? 'Đang kiểm tra…' : 'Đang gửi…', loading: true, disabled: true, testID: 'technician-warranty-primary-action' }
      : (state.phase !== 'idle' && state.phase !== 'resolved') || !claim ? undefined
        : task === 'TW02' ? { label: 'Nhận yêu cầu bảo hành', disabled: locked || !commands.includes('accept') || (!slot && !claim?.preferredSlot), testID: 'technician-warranty-primary-action', onPress: () => void prepare('accept') }
        : task === 'TW02b' ? { label: busy ? 'Đang gửi…' : 'Bắt đầu di chuyển', disabled: locked || !commands.includes('en-route'), testID: 'technician-warranty-primary-action', onPress: () => { setProofError(null); void controller.depart?.(); } }
          : task === 'TW03' ? (proofRequired
            ? { label: proofBusy ? 'Đang lấy GPS…' : 'Xác nhận đã đến nơi', disabled: locked || !commands.includes('check-in'), testID: 'technician-warranty-primary-action', onPress: () => void handleProofCheckIn() }
            : { label: 'Xác nhận đã đến kiểm tra', disabled: locked || !commands.includes('check-in'), testID: 'technician-warranty-primary-action', onPress: () => void prepare('check-in') })
            : task === 'TW03b' ? (proof?.faceStatus === 'pending' ? undefined : { label: proofBusy ? 'Đang xử lý…' : 'Chụp khuôn mặt xác minh', disabled: locked, testID: 'technician-warranty-primary-action', onPress: () => void openFaceCapture() })
              : task === 'TW03c' ? { label: proofBusy ? 'Đang tải ảnh…' : 'Chụp ảnh trước kiểm tra', disabled: locked, testID: 'technician-warranty-primary-action', onPress: () => void captureProofEvidence('before') }
                : task === 'TW04' ? { label: 'Đề xuất kết quả kiểm tra', disabled: locked || !commands.includes('propose') || !result || findings.trim().length < 10 || (useLines && result !== 'not_covered' && (coveredIds.length === 0 || (result === 'covered_part' && pickedParts.length === 0))) || (!useLines && result === 'covered_part' && faultyIds.length === 0) || (!proofRequired && (result === 'not_covered' || result === 'covered_part') && photos.length === 0) || (result === 'not_covered' && !notCoveredReasonCode), testID: 'technician-warranty-primary-action', onPress: () => void prepare('propose') }
                  : task === 'TW05' ? { label: 'Đề xuất hoàn tất bảo hành', disabled: locked || !commands.includes('complete') || note.trim().length < 10 || partsPending || (proofRequired && afterPhotoCount < 1), testID: 'technician-warranty-primary-action', onPress: () => void prepare('complete') }
                    : task === 'TW06' ? { label: 'Về trang chủ', testID: 'technician-warranty-home', onPress: goHome }
                    : undefined;
  const secondary = confirmed
    ? { label: 'Sửa nội dung', disabled: busy, testID: 'technician-warranty-secondary-action', onPress: () => { Keyboard.dismiss(); controller.cancelConfirmation(); } }
    // The technician who did the order is the one who handles its warranty, so there is no decline action (PO 26/11/2026).
    // The screen follows the server live, so there is no refresh button; one is left only to recover from a failed or unknown command or a failed read.
    : (!claim && state.claim.status === 'error') || ['denied', 'failed-known', 'unknown'].includes(state.phase)
        ? { label: state.phase === 'unknown' ? 'Kiểm tra lại' : 'Thử lại', disabled: !claimId || busy, onPress: () => { if (!claimId) return; if (state.phase === 'denied' || state.phase === 'failed-known') controller.cancelConfirmation(); void (state.phase === 'unknown' ? controller.verify() : controller.refreshClaim()); } }
        : undefined;

  const session = claim ? chosenSessionLabel(claim) : '';
  const scheduleText = session || (claim?.visit?.scheduledAt ? vnDateTimeString(claim.visit.scheduledAt) : '');
  const coverageGroups = useMemo(() => {
    const mapped = coverages.map(item => ({
      item,
      kind: warrantyCoverageKindLabel(item.itemType),
      name: warrantyCoverageShortName(item),
      standing: warrantyCoverageStanding(item),
      faulty: !!claim?.coveredCoverages?.some(c => c.id === item.id),
    }));
    return [
      { key: 'labor', title: 'Công sửa', rows: mapped.filter(r => r.kind === 'Công sửa') },
      { key: 'parts', title: 'Linh kiện', rows: mapped.filter(r => r.kind === 'Linh kiện') },
      { key: 'other', title: 'Hạng mục khác', rows: mapped.filter(r => r.kind !== 'Công sửa' && r.kind !== 'Linh kiện') },
    ].filter(g => g.rows.length > 0);
  }, [coverages, claim?.coveredCoverages]);
  const warrantyLineGroups = [
    { key: 'labor', title: 'Công sửa', lines: warrantyLines.filter(l => l.kind !== 'part') },
    { key: 'part', title: 'Linh kiện', lines: warrantyLines.filter(l => l.kind === 'part') },
  ].filter(g => g.lines.length > 0);
  const descriptionCard = claim ? (
    <Card title="Khách mô tả">
      <View style={ui.quoteStripe}>
        <Text style={ui.bodyText} numberOfLines={!descExpanded && claim.description.length > 140 ? 3 : undefined}>{claim.description}</Text>
        {claim.description.length > 140 ? (
          <Pressable accessibilityRole="button" onPress={() => setDescExpanded(v => !v)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} style={ui.expandLink}>
            <Text style={ui.expandLinkText}>{descExpanded ? 'Thu gọn' : 'Xem thêm'}</Text>
          </Pressable>
        ) : null}
      </View>
      <PhotoRow urls={claim.evidenceRefs} name="Ảnh khách gửi" onPressPhoto={openZoom} />
    </Card>
  ) : null;

  return <TaskScreenShell
    title="Chi tiết bảo hành"
    hideVisitPanel
    onBack={() => { controller.cancelConfirmation(); backFromFlow(navigation); }}
    primary={action}
    secondary={secondary}
    summary={footerSummary}
    scrollToTopKey={confirmed ? `confirm:${state.confirmation?.operation}` : task}
  >
    {!claim ? state.access === 'revoked' || state.access === 'not-assigned' ? <ReadOnlyNotice>Yêu cầu này không còn được phân công cho tài khoản hiện tại.</ReadOnlyNotice> : state.claim.status === 'error' ? <ReadOnlyNotice tone="error">Chưa xác minh được phân công. Hãy quay lại hộp thư và mở lại yêu cầu.</ReadOnlyNotice> : <View style={ui.loadingBox}><ActivityIndicator size="small" color={colors.primaryStrong} /><Text style={ui.loadingText}>Đang tải chi tiết bảo hành…</Text></View> : <>
      <ProofStepper claim={claim} />
      <Card>
        <View style={ui.badgeGroup}>
          <StatusPill claim={claim} />
          {claim.submittedAfterExpiry ? (
            <View style={[ui.pill, { backgroundColor: colors.tone.warning.bg }]}>
              <PillText style={[ui.pillText, { color: colors.tone.warning.text }]}>Sau hạn bảo hành</PillText>
            </View>
          ) : null}
        </View>

        <View style={ui.heroTopRow}>
          <View style={ui.serviceTile}>
            <Wrench size={20} strokeWidth={1.75} color={colors.primaryStrong} />
          </View>
          <View style={ui.heroCopy}>
            <Text accessibilityRole="header" style={ui.heroTitle}>
              {claim.order.serviceName || 'Bảo hành dịch vụ'}
            </Text>
            <View style={ui.timeMetaRow}>
              <Clock size={12} strokeWidth={1.75} color={colors.textSecondary} />
              <Text style={ui.heroSubMeta}>Gửi lúc {vnDateTimeString(claim.submittedAt)}</Text>
            </View>
            {claim.resolvedAt ? (
              <View style={ui.timeMetaRow}>
                <CheckCircle2 size={12} strokeWidth={1.75} color={colors.tone.success.fg} />
                <Text style={ui.heroSubMeta}>Hoàn tất lúc {vnDateTimeString(claim.resolvedAt)}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={ui.heroInfoSection}>
          <View style={ui.infoRow}>
            <View style={ui.neutralTile}>
              <User size={17} strokeWidth={1.75} color={colors.textSecondary} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={ui.infoEyebrow}>Khách hàng</Text>
              <Text style={ui.infoValue}>
                {claim.order.customerName}
                {claim.status !== 'submitted' && claim.order.customerPhone ? ` · ${claim.order.customerPhone}` : ''}
              </Text>
            </View>
          </View>

          <View style={ui.infoRow}>
            <View style={ui.neutralTile}>
              <MapPin size={17} strokeWidth={1.75} color={colors.textSecondary} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={ui.infoEyebrow}>Địa chỉ kiểm tra</Text>
              <Text style={ui.metaTextMuted}>{claim.order.addressSummary}</Text>
            </View>
          </View>
        </View>

        {scheduleText ? (
          <View style={ui.appointmentBar}>
            <View style={ui.scheduleIconTile}>
              <CalendarClock size={18} strokeWidth={1.75} color={colors.primaryStrong} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={ui.infoEyebrow}>
                {session ? 'Buổi hẹn kiểm tra' : 'Lịch kiểm tra'}
              </Text>
              <Text style={ui.infoValue}>{scheduleText}</Text>
            </View>
          </View>
        ) : null}

        {claim.status !== 'submitted' && (claim.order.customerPhone || bookingId) ? (
          <View style={ui.contactRow}>
            {claim.order.customerPhone ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Gọi khách hàng"
                onPress={() => void Linking.openURL(`tel:${claim.order.customerPhone}`)}
                style={({ pressed }) => [ui.contactBtn, pressed && { opacity: 0.8 }]}
              >
                <Phone size={16} strokeWidth={1.75} color={colors.text} />
                <PillText style={ui.contactBtnText}>Gọi điện</PillText>
              </Pressable>
            ) : null}
            {bookingId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Nhắn tin cho khách hàng"
                onPress={() => void openChat()}
                style={({ pressed }) => [ui.contactBtn, ui.contactBtnPrimary, pressed && { opacity: 0.82 }]}
              >
                <MessageCircle size={16} strokeWidth={1.75} color={colors.primaryStrong} />
                <PillText style={[ui.contactBtnText, { color: colors.primaryStrong }]}>Nhắn tin</PillText>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Xem đơn gốc"
          onPress={() => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: claim.order.id })}
          style={({ pressed }) => [ui.orderLinkRow, pressed && { opacity: 0.72 }]}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
            Đơn gốc <Text style={{ color: colors.text, fontWeight: '700' }}>#{claim.order.code}</Text>
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Text style={ui.orderPillText}>Xem đơn gốc</Text>
            <ExternalLink size={14} strokeWidth={2} color={colors.primaryStrong} />
          </View>
        </Pressable>
      </Card>

      {confirmed ? (
        <Card title="Xác nhận trước khi gửi">
          <View style={ui.confirmSummaryBox}>
            <Text style={ui.confirmOpLabel}>
              {WARRANTY_CONFIRM_LABEL[state.confirmation!.operation] ?? 'Thao tác bảo hành'}
            </Text>
            {state.confirmation?.operation === 'accept' ? (
              <Text style={ui.confirmDetailText}>
                Buổi kiểm tra: {claim.preferredSlot ? chosenSessionLabel(claim) : (slotSummary || (slot ? vnDateTimeString(slot) : 'Chưa chọn'))}
              </Text>
            ) : null}
            {state.confirmation?.operation === 'propose' && result ? (
              <Text style={ui.confirmDetailText}>Kết luận: {inspectionResultLabel[result]}</Text>
            ) : null}
            {state.confirmation?.operation === 'propose' && findings.trim() ? (
              <Text style={ui.confirmDetailText} numberOfLines={3}>Phát hiện: {findings.trim()}</Text>
            ) : null}
            {state.confirmation?.operation === 'complete' && note.trim() ? (
              <Text style={ui.confirmDetailText} numberOfLines={3}>Ghi chú: {note.trim()}</Text>
            ) : null}
            {state.confirmation?.operation === 'complete' && proofRequired ? (
              <Text style={ui.confirmDetailText}>Ảnh sau bảo hành: {afterPhotoCount} ảnh</Text>
            ) : null}
          </View>
        </Card>
      ) : null}

      {task === 'TW06' ? <ReadOnlyNotice>Màn này chỉ đọc · Chờ phản hồi hoặc đã đóng.</ReadOnlyNotice> : null}

      {claim.noShowFlaggedAt ? <ReadOnlyNotice tone="warning">Hệ thống ghi nhận bạn chưa đến kiểm tra đúng hạn. Quản lý dịch vụ sẽ xét lý do.</ReadOnlyNotice> : null}

      {claim.outcomeCode === 'unfixed' ? <ReadOnlyNotice tone="warning">Không khắc phục được trong hạn: tiền đã hoàn cho khách và trừ vào ví của bạn.</ReadOnlyNotice> : null}

      {task === 'TW02' ? descriptionCard : null}

      {task === 'TW02' ? <Card title="Nhận yêu cầu bảo hành">
        {claim.preferredSlot
          ? <ReadOnlyNotice>Khách đã chọn buổi {chosenSessionLabel(claim)}. Sau khi nhận yêu cầu, bạn có thể liên hệ khách nếu cần dời lịch.</ReadOnlyNotice>
          : <><ReadOnlyNotice>Chọn ngày và buổi kiểm tra đã hẹn với khách trước khi nhận yêu cầu.</ReadOnlyNotice>
            <SlotPicker value={slot} onChange={setSlot} onSummaryChange={setSlotSummary} disabled={locked} /></>}
        </Card> : null}

      {task === 'TW02b' ? <Card title="Di chuyển tới nơi kiểm tra">
        <ReadOnlyNotice>Bấm &ldquo;Bắt đầu di chuyển&rdquo; khi xuất phát.</ReadOnlyNotice>
        {proof?.departAvailableAt ? <DetailRow label="Có thể xuất phát từ" value={vnDateTimeString(proof.departAvailableAt)} /> : null}
      </Card> : null}

      {task === 'TW03' ? <Card title={proofRequired ? 'Xác nhận đã đến nơi' : 'Đến nơi kiểm tra'}>
        <ReadOnlyNotice>{proofRequired ? 'Khi tới điểm hẹn, bấm "Xác nhận đã đến nơi" để kiểm tra GPS.' : 'Xác nhận khi bạn đã tới điểm hẹn bảo hành.'}</ReadOnlyNotice>
        {proofRequired && proof?.arrivalResult === 'too_far' ? <ReadOnlyNotice tone="warning">{proof.distanceMeters !== null ? `Vị trí hiện tại cách điểm hẹn khoảng ${Math.round(proof.distanceMeters)} m. Vui lòng di chuyển tới gần hơn rồi thử lại.` : 'Bạn chưa ở gần điểm hẹn bảo hành. Vui lòng tới gần hơn rồi thử lại.'}</ReadOnlyNotice> : null}
        {proofRequired && proof?.arrivalResult === 'poor_accuracy' ? <ReadOnlyNotice tone="warning">Tín hiệu GPS chưa đủ chính xác. Vui lòng ra nơi thoáng rồi bấm thử lại.</ReadOnlyNotice> : null}
      </Card> : null}

      {task === 'TW03b' ? <Card title="Xác minh khuôn mặt tại điểm hẹn">
        {proof?.faceStatus === 'pending'
          ? <ReadOnlyNotice tone="info">Đang chờ Quản lý dịch vụ xét duyệt ảnh khuôn mặt.</ReadOnlyNotice>
          : <>
              {proof?.faceStatus === 'rejected' ? <ReadOnlyNotice tone="warning">Ảnh khuôn mặt chưa đạt. Vui lòng chụp lại bằng camera trước.</ReadOnlyNotice> : null}
              <ReadOnlyNotice>Chụp ảnh khuôn mặt tại điểm hẹn.</ReadOnlyNotice>
            </>}
      </Card> : null}

      {(task === 'TW03b' || task === 'TW03' || task === 'TW02b') && claim.visit?.status === 'scheduled' && !claim.preferredSlot ? <Card title="Khách bận, cần đổi lịch?">
        <SlotPicker value={slot} onChange={setSlot} disabled={locked || moving} />
        <Pressable accessibilityRole="button" accessibilityLabel="Đổi lịch kiểm tra" disabled={locked || moving || !slot} onPress={() => void reschedule()} style={[ui.primaryOutlineBtn, { opacity: locked || moving || !slot ? 0.5 : 1 }]}>
          <CalendarClock size={16} strokeWidth={1.75} color={colors.primaryStrong} />
          <PillText style={ui.primaryOutlineBtnText}>{moving ? 'Đang đổi…' : 'Đổi lịch và báo khách'}</PillText>
        </Pressable>
        {moveError ? <ReadOnlyNotice tone="error">{moveError}</ReadOnlyNotice> : null}
      </Card> : null}

      {proofRequired && (task === 'TW03c' || task === 'TW04') ? <Card title="Ảnh hiện trường trước kiểm tra">
        <ReadOnlyNotice>{task === 'TW03c' ? 'Chụp tối thiểu 1 ảnh hiện trường trước khi kết luận.' : `Đã có ${evidences.filter(e => e.type === 'before').length || proof?.beforeCount || 0} ảnh trước kiểm tra.`}</ReadOnlyNotice>
        <ProofEvidenceGallery items={evidences.filter(e => e.type === 'before')} label="Ảnh trước kiểm tra" disabled={locked} onDelete={id => void removeProofEvidence(id)} onPressPhoto={openZoom} />
        {task === 'TW04' ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Chụp thêm ảnh trước kiểm tra" disabled={locked} onPress={() => void captureProofEvidence('before')} style={[ui.primaryOutlineBtn, { opacity: locked ? 0.5 : 1 }]}>
            <Camera size={16} strokeWidth={1.75} color={colors.primaryStrong} />
            <PillText style={ui.primaryOutlineBtnText}>{proofBusy ? 'Đang tải ảnh…' : 'Chụp thêm ảnh hiện trường'}</PillText>
          </Pressable>
        ) : null}
      </Card> : null}

      {task === 'TW04' ? <Card title="Kết luận kiểm tra">
        <Text style={{ ...choiceText, fontWeight: '600' }}>Bạn thấy lỗi thuộc loại nào?</Text>
        {(['covered_workmanship', 'covered_part', 'not_covered'] as const).map(value => {
          const selected = result === value;
          return (
            <Pressable
              key={value}
              disabled={locked}
              accessibilityRole="radio"
              accessibilityState={{ disabled: locked, checked: selected }}
              onPress={() => pickResult(value)}
              style={[choice, ui.radioRow, selected && ui.radioRowSelected]}
            >
              {selected ? <CircleDot size={18} strokeWidth={2} color={colors.primaryStrong} /> : <Circle size={18} strokeWidth={1.75} color={colors.muted} />}
              <Text style={[choiceText, { flex: 1, fontWeight: selected ? '700' : '500', color: selected ? colors.primaryStrong : colors.text }]}>
                {inspectionResultLabel[value]}
              </Text>
            </Pressable>
          );
        })}
        <View style={{ gap: 4 }}>
          <View style={ui.inputHeader}>
            <Text style={ui.inputLabel}>Mô tả phát hiện (tối thiểu 10 ký tự)</Text>
            <Text style={[ui.charCount, { color: findings.trim().length < 10 ? colors.textSecondary : colors.tone.success.text }]}>
              {findings.trim().length < 10 ? `${findings.trim().length}/10` : `${findings.trim().length} ký tự`}
            </Text>
          </View>
          <TextInput accessibilityLabel="Kết quả kiểm tra" placeholder="Mô tả chi tiết tình trạng kiểm tra được..." placeholderTextColor={colors.muted} value={findings} editable={!locked} onChangeText={setFindings} multiline maxLength={2000} style={[field, { minHeight: 100 }]} />
        </View>
        {useLines && result && result !== 'not_covered' ? <View testID="covered-lines" style={{ gap: 10 }}>
          <Text style={{ ...choiceText, fontWeight: '600' }}>Hạng mục bảo hành nào bị lỗi?</Text>
          {warrantyLineGroups.map(group => (
            <View key={group.key} style={{ gap: 6 }}>
              <Text style={ui.coverageGroupTitle}>{group.title}</Text>
              <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, overflow: 'hidden' }}>
                {group.lines.map((line, index) => {
                  const on = coveredIds.includes(line.id); const key = line.invoiceItemId ?? line.id; const count = faultyCounts[key] ?? line.quantity;
                  const step = (delta: number) => setFaultyCounts(current => ({ ...current, [key]: Math.min(line.quantity, Math.max(1, count + delta)) }));
                  const showCount = on && line.kind === 'part' && !!line.invoiceItemId && line.quantity > 1;
                  return <View key={line.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderTopWidth: index ? 0.5 : 0, borderTopColor: colors.border, borderLeftWidth: 3, borderLeftColor: on ? colors.primaryStrong : 'transparent', backgroundColor: on ? colors.primarySoft : colors.surface }}>
                    <Pressable disabled={locked} accessibilityRole="checkbox" accessibilityState={{ disabled: locked, checked: on }} onPress={() => setCoveredIds(current => on ? current.filter(id => id !== line.id) : [...current, line.id])} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56 }}>
                      {on ? <SquareCheck size={22} strokeWidth={2} color={colors.primaryStrong} /> : <Square size={22} strokeWidth={1.75} color={colors.textSecondary} />}
                      <View style={{ flex: 1 }}>
                        <Text style={{ ...choiceText, fontWeight: on ? '700' : '500' }}>{line.name}</Text>
                        {line.kind === 'part' ? <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Đã dùng {line.quantity}</Text> : null}
                      </View>
                    </Pressable>
                    {showCount ? <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 22, backgroundColor: colors.surface }}>
                      <Pressable disabled={locked || count <= 1} accessibilityRole="button" accessibilityLabel={`Giảm số lượng hỏng ${line.name}`} onPress={() => step(-1)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: count > 1 ? 1 : 0.35 }}><Minus size={18} strokeWidth={2} color={colors.text} /></Pressable>
                      <Text accessibilityLabel={`${count} trên ${line.quantity} cái hỏng`} style={{ ...choiceText, fontWeight: '700', minWidth: 36, textAlign: 'center' }}>{count}/{line.quantity}</Text>
                      <Pressable disabled={locked || count >= line.quantity} accessibilityRole="button" accessibilityLabel={`Tăng số lượng hỏng ${line.name}`} onPress={() => step(1)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: count < line.quantity ? 1 : 0.35 }}><Plus size={18} strokeWidth={2} color={colors.text} /></Pressable>
                    </View> : null}
                  </View>;
                })}
              </View>
            </View>
          ))}
        </View> : null}
        {!useLines && result === 'covered_part' ? <>
          <Text style={{ ...choiceText, fontWeight: '600' }}>Linh kiện nào bị hỏng?</Text>
          {partLines.length === 0 ? <Text style={{ color: colors.textSecondary }}>Đơn gốc không có linh kiện. Hãy chọn kết luận khác.</Text> : null}
          {partLines.length > 0 ? <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, overflow: 'hidden' }}>
            {partLines.map((line, index) => {
              const on = faultyIds.includes(line.id); const count = faultyCounts[line.id] ?? line.quantity;
              const step = (delta: number) => setFaultyCounts(current => ({ ...current, [line.id]: Math.min(line.quantity, Math.max(1, count + delta)) }));
              const canDown = !locked && count > 1, canUp = !locked && count < line.quantity;
              return <View key={line.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderTopWidth: index ? 0.5 : 0, borderTopColor: colors.border, borderLeftWidth: 3, borderLeftColor: on ? colors.primaryStrong : 'transparent', backgroundColor: on ? colors.primarySoft : colors.surface }}>
                <Pressable disabled={locked} accessibilityRole="checkbox" accessibilityState={{ disabled: locked, checked: on }} onPress={() => setFaultyIds(current => on ? current.filter(id => id !== line.id) : [...current, line.id])} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56 }}>
                  {on ? <SquareCheck size={22} strokeWidth={2} color={colors.primaryStrong} /> : <Square size={22} strokeWidth={1.75} color={colors.textSecondary} />}
                  <View style={{ flex: 1 }}>
                    <Text style={{ ...choiceText, fontWeight: on ? '700' : '500' }}>{line.name}</Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Đã dùng {line.quantity}</Text>
                  </View>
                </Pressable>
                {on && line.quantity > 1 ? <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 22, backgroundColor: colors.surface }}>
                  <Pressable disabled={!canDown} accessibilityRole="button" accessibilityLabel={`Giảm số lượng hỏng ${line.name}`} onPress={() => step(-1)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: canDown ? 1 : 0.35 }}><Minus size={18} strokeWidth={2} color={colors.text} /></Pressable>
                  <Text accessibilityLabel={`${count} trên ${line.quantity} cái hỏng`} style={{ ...choiceText, fontWeight: '700', minWidth: 36, textAlign: 'center' }}>{count}/{line.quantity}</Text>
                  <Pressable disabled={!canUp} accessibilityRole="button" accessibilityLabel={`Tăng số lượng hỏng ${line.name}`} onPress={() => step(1)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: canUp ? 1 : 0.35 }}><Plus size={18} strokeWidth={2} color={colors.text} /></Pressable>
                </View> : null}
              </View>;
            })}
          </View> : null}
        </> : null}
        {!proofRequired && (result === 'not_covered' || result === 'covered_part') ? <>
          <ReadOnlyNotice>Cần ít nhất 1 ảnh do bạn chụp.</ReadOnlyNotice>
          <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={urls => controller.registerUploadedPhotos(urls)} disabled={locked} />
        </> : null}
        {result === 'not_covered' ? <View style={{ gap: 6 }}>
          <Text style={ui.inputLabel}>Lý do không thuộc bảo hành</Text>
          <Pressable
            testID="warranty-not-covered-reason-trigger"
            disabled={locked}
            accessibilityRole="button"
            accessibilityLabel={`Lý do không thuộc bảo hành: ${reasonLabel[notCoveredReasonCode] || notCoveredReasonCode}`}
            onPress={() => { Keyboard.dismiss(); setReasonSheetOpen(true); }}
            style={({ pressed }) => [choice, ui.selectorRow, pressed && !locked && { opacity: 0.85 }, locked && { opacity: 0.6 }]}
          >
            <Text style={[choiceText, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>
              {reasonLabel[notCoveredReasonCode] || 'Chọn lý do'}
            </Text>
            <ChevronDown size={18} strokeWidth={1.75} color={colors.textSecondary} />
          </Pressable>
        </View> : null}
        <ReadOnlyNotice>{result === 'covered_workmanship' ? 'Lỗi lắp đặt được duyệt tự động (đơn gửi sau hạn chờ quản lý duyệt).' : 'Chờ quản lý duyệt trước khi sửa.'}</ReadOnlyNotice>
      </Card> : null}

      {task === 'TW05' && incoming ? <Card title="Nhận linh kiện thay thế">
        <Text style={choiceText}>{incomingText[incoming.status.toLowerCase()]}</Text>
        {['ready', 'delivering'].includes(incoming.status.toLowerCase()) ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Nhận linh kiện" onPress={() => navigation.push('TechnicianOrderDetail', { serviceOrderId: claim.order.id, screen: 'PartsLifecycle', params: { from: 'warranty' } })} style={ui.primaryOutlineBtn}>
            <Package size={16} strokeWidth={1.75} color={colors.primaryStrong} />
            <PillText style={ui.primaryOutlineBtnText}>Nhận linh kiện</PillText>
          </Pressable>
        ) : null}
      </Card> : null}

      {task === 'TW05' && part && partsPending ? <Card title="Linh kiện thay thế đã nhận">
        {part.items?.map(item => <View key={item.id} style={ui.partItemCard}>
          <Text style={{ ...choiceText, fontWeight: '600' }}>{item.name} × {item.quantity}</Text>
          {item.usageStatus === 'pending' ? <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Đã lắp ${item.name}`} disabled={returning} onPress={() => void markUsage(item.id, 'used')} style={[ui.primaryOutlineBtn, { flex: 1 }]}>
              <PillText style={ui.primaryOutlineBtnText}>Đã lắp</PillText>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Trả lại ${item.name}`} disabled={returning} onPress={() => void markUsage(item.id, 'returned')} style={[choice, { flex: 1, alignItems: 'center' }]}>
              <Text style={choiceText}>Trả lại</Text>
            </Pressable>
          </View> : <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '600' }}>{item.usageStatus === 'used' ? 'Đã lắp' : 'Đã trả lại'}</Text>}
        </View>)}
        <Pressable accessibilityRole="button" accessibilityLabel="Mở màn linh kiện" onPress={() => navigation.push('TechnicianOrderDetail', { serviceOrderId: claim.order.id, screen: 'PartsLifecycle', params: { from: 'warranty' } })} style={ui.primaryOutlineBtn}>
          <Package size={16} strokeWidth={1.75} color={colors.primaryStrong} />
          <PillText style={ui.primaryOutlineBtnText}>Mở màn linh kiện</PillText>
        </Pressable>
      </Card> : null}

      {task === 'TW05' ? <Card title="Báo hoàn tất bảo hành">
        <View style={ui.checklistBox}>
          {claim.partRequest && claim.partRequest.status.toLowerCase() !== 'cancelled' ? (
            <View style={ui.checkRow}>
              {!partsPending ? <CheckCircle2 size={16} color={colors.tone.success.fg} /> : <Circle size={16} color={colors.muted} />}
              <Text style={[ui.checkText, !partsPending && { color: colors.tone.success.text }]}>Đã nhận & khai sử dụng linh kiện</Text>
            </View>
          ) : null}
          {proofRequired ? (
            <View style={ui.checkRow}>
              {afterPhotoCount >= 1 ? <CheckCircle2 size={16} color={colors.tone.success.fg} /> : <Circle size={16} color={colors.muted} />}
              <Text style={[ui.checkText, afterPhotoCount >= 1 && { color: colors.tone.success.text }]}>Chụp ảnh sau bảo hành ({afterPhotoCount}/1)</Text>
            </View>
          ) : null}
          <View style={ui.checkRow}>
            {note.trim().length >= 10 ? <CheckCircle2 size={16} color={colors.tone.success.fg} /> : <Circle size={16} color={colors.muted} />}
            <Text style={[ui.checkText, note.trim().length >= 10 && { color: colors.tone.success.text }]}>Ghi chú hoàn tất tối thiểu 10 ký tự ({Math.min(note.trim().length, 10)}/10)</Text>
          </View>
        </View>
        {proofRequired ? <>
          <ProofEvidenceGallery items={evidences.filter(e => e.type === 'after')} label="Ảnh sau bảo hành" disabled={locked} onDelete={id => void removeProofEvidence(id)} onPressPhoto={openZoom} />
          <Pressable accessibilityRole="button" accessibilityLabel="Chụp ảnh sau bảo hành" disabled={locked} onPress={() => void captureProofEvidence('after')} style={[ui.primaryOutlineBtn, { opacity: locked ? 0.5 : 1 }]}>
            <Camera size={16} strokeWidth={1.75} color={colors.primaryStrong} />
            <PillText style={ui.primaryOutlineBtnText}>{proofBusy ? 'Đang tải ảnh…' : afterPhotoCount >= 1 ? 'Chụp thêm ảnh sau bảo hành' : 'Chụp ảnh sau bảo hành'}</PillText>
          </Pressable>
        </> : <>
          <ReadOnlyNotice>Ảnh sau sửa (không bắt buộc).</ReadOnlyNotice>
          <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={urls => controller.registerUploadedPhotos(urls)} disabled={locked} />
        </>}
        <View style={{ gap: 4 }}>
          <View style={ui.inputHeader}>
            <Text style={ui.inputLabel}>Ghi chú hoàn tất (tối thiểu 10 ký tự)</Text>
            <Text style={[ui.charCount, { color: note.trim().length < 10 ? colors.textSecondary : colors.tone.success.text }]}>
              {note.trim().length < 10 ? `${note.trim().length}/10` : `${note.trim().length} ký tự`}
            </Text>
          </View>
          <TextInput accessibilityLabel="Ghi chú hoàn tất bảo hành" placeholder="Đã làm gì, thay linh kiện nào..." placeholderTextColor={colors.muted} value={note} editable={!locked} onChangeText={setNote} multiline maxLength={2000} style={[field, { minHeight: 100 }]} />
        </View>
      </Card> : null}

      {task !== 'TW02' ? descriptionCard : null}

      {claim.visit?.proposedResult ? <CollapsibleCard title="Kết luận bạn đã đề xuất" summary={inspectionResultLabel[claim.visit.proposedResult]} defaultOpen={task === 'TW06'}>
        <View style={ui.quoteStripe}>
          <Text style={{ ...choiceText, fontWeight: '700' }}>{inspectionResultLabel[claim.visit.proposedResult]}</Text>
          {claim.visit.findings ? <Text style={{ color: colors.textSecondary, lineHeight: 20, fontSize: 14, marginTop: 4 }}>{claim.visit.findings}</Text> : null}
        </View>
        <PhotoRow urls={claim.visit.evidenceRefs} name="Ảnh kiểm tra" onPressPhoto={openZoom} />
      </CollapsibleCard> : null}

      {claim.visit?.reServiceNotes || claim.visit?.reServiceEvidenceRefs?.length ? <CollapsibleCard title="Bạn đã báo bảo hành xong" summary={claim.visit.completedAt ? vnDateTimeString(claim.visit.completedAt) : undefined} defaultOpen={task === 'TW06'}>
        {claim.visit.reServiceNotes ? <View style={ui.quoteStripe}><Text style={ui.bodyText}>{claim.visit.reServiceNotes}</Text></View> : null}
        <PhotoRow urls={claim.visit.reServiceEvidenceRefs} name="Ảnh sau bảo hành" onPressPhoto={openZoom} />
        {claim.visit.completedAt ? <DetailRow label="Hoàn tất lúc" value={vnDateTimeString(claim.visit.completedAt)} /> : null}
      </CollapsibleCard> : null}

      {claim.customerResponse ? <Card title="Phản hồi của khách">
        <View style={ui.quoteStripe}>
          <Text style={ui.bodyText}>{claim.customerResponse === 'agreed' ? 'Khách đồng ý với kết quả.' : 'Khách phản đối kết quả. Quản lý dịch vụ sẽ xem xét.'}</Text>
        </View>
      </Card> : null}

      {claim.resolutionNotes ? <Card title="Phản hồi của quản lý dịch vụ">
        <View style={ui.quoteStripe}><Text style={ui.bodyText}>{claim.resolutionNotes}</Text></View>
      </Card> : null}

      {task !== 'TW05' && incoming ? <Card title="Nhận linh kiện thay thế">
        <Text style={choiceText}>{incomingText[incoming.status.toLowerCase()]}</Text>
        {['ready', 'delivering'].includes(incoming.status.toLowerCase()) ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Nhận linh kiện" onPress={() => navigation.push('TechnicianOrderDetail', { serviceOrderId: claim.order.id, screen: 'PartsLifecycle', params: { from: 'warranty' } })} style={ui.primaryOutlineBtn}>
            <Package size={16} strokeWidth={1.75} color={colors.primaryStrong} />
            <PillText style={ui.primaryOutlineBtnText}>Nhận linh kiện</PillText>
          </Pressable>
        ) : null}
      </Card> : null}

      {part && (task !== 'TW05' || !partsPending) ? <Card title="Linh kiện thay thế đã nhận">
        {part.items?.map(item => <View key={item.id} style={ui.partItemCard}>
          <Text style={{ ...choiceText, fontWeight: '600' }}>{item.name} × {item.quantity}</Text>
          {item.usageStatus === 'pending' ? <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Đã lắp ${item.name}`} disabled={returning} onPress={() => void markUsage(item.id, 'used')} style={[ui.primaryOutlineBtn, { flex: 1 }]}>
              <PillText style={ui.primaryOutlineBtnText}>Đã lắp</PillText>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Trả lại ${item.name}`} disabled={returning} onPress={() => void markUsage(item.id, 'returned')} style={[choice, { flex: 1, alignItems: 'center' }]}>
              <Text style={choiceText}>Trả lại</Text>
            </Pressable>
          </View> : <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '600' }}>{item.usageStatus === 'used' ? 'Đã lắp' : 'Đã trả lại'}</Text>}
        </View>)}
        <Pressable accessibilityRole="button" accessibilityLabel="Mở màn linh kiện" onPress={() => navigation.push('TechnicianOrderDetail', { serviceOrderId: claim.order.id, screen: 'PartsLifecycle', params: { from: 'warranty' } })} style={ui.primaryOutlineBtn}>
          <Package size={16} strokeWidth={1.75} color={colors.primaryStrong} />
          <PillText style={ui.primaryOutlineBtnText}>Mở màn linh kiện</PillText>
        </Pressable>
      </Card> : null}

      {returnError ? <ReadOnlyNotice tone="error">{returnError}</ReadOnlyNotice> : null}
      {part ? <FaultyReturnCard request={part} onDone={() => controller.refreshClaim()} now={openedAt} /> : null}

      {coverageGroups.length || claim.coverage ? (
        <CollapsibleCard title="Bảo hành của đơn này" summary={coverages.length ? `${coverages.length} hạng mục` : vnDateString(claim.coverage!.expiresAt)} defaultOpen={task === 'TW06'}>
          {coverageGroups.length ? (
            <View style={ui.coverageGroups}>
              {coverageGroups.map(group => (
                <View key={group.key} style={ui.coverageGroup}>
                  <Text style={ui.coverageGroupTitle}>{group.title}</Text>
                  <View style={ui.coverageList}>
                    {group.rows.map((row, idx) => (
                      <View
                        key={row.item.id}
                        style={[
                          ui.coverageRowBase,
                          row.faulty
                            ? {
                                backgroundColor: colors.primarySoft,
                                borderColor: colors.primaryTint,
                                borderWidth: 1,
                                borderRadius: 12,
                              }
                            : {
                                borderBottomColor: colors.divider,
                                borderBottomWidth: idx < group.rows.length - 1 ? StyleSheet.hairlineWidth : 0,
                              },
                        ]}
                      >
                        <View style={ui.coverageTitleRow}>
                          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', flex: 1 }}>
                            {row.name}
                            {row.faulty ? (
                              <Text style={{ color: colors.primaryStrong, fontWeight: '700' }}> · Bị lỗi</Text>
                            ) : null}
                          </Text>
                          {row.item.warrantyDaysSnapshot ? (
                            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 20, fontWeight: '600' }}>
                              BH {row.item.warrantyDaysSnapshot} ngày
                            </Text>
                          ) : null}
                        </View>
                        <Text style={{ color: row.standing.active ? colors.success : colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '600' }}>
                          {row.standing.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          ) : claim.coverage ? <DetailRow label="Bảo hành đến" value={vnDateTimeString(claim.coverage.expiresAt)} /> : null}
        </CollapsibleCard>
      ) : null}

      {claim.visit?.checkedInAt || claim.outcomeCode ? <CollapsibleCard title="Thông tin" defaultOpen={task === 'TW06'}>
        {claim.visit?.checkedInAt ? <DetailRow label="Đã có mặt lúc" value={vnDateTimeString(claim.visit.checkedInAt)} /> : null}
        {claim.outcomeCode ? <DetailRow label="Kết quả xử lý" value={outcomeLabel[claim.outcomeCode]} /> : null}
        {claim.outcomeCode === 'unfixed' && claim.refundAmount ? <DetailRow label="Đã hoàn cho khách" value={formatVnd(claim.refundAmount)} /> : null}
      </CollapsibleCard> : null}
    </>}
    {proofError ? <ReadOnlyNotice tone="error">{proofError}</ReadOnlyNotice> : null}
    {state.message ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
    {faceChallenge ? <FaceLivenessCamera challenge={faceChallenge.challenge ?? 'turn_left'} mode={faceChallenge.challenge ? 'both' : 'plain'} onDone={shot => void submitFaceCapture(shot)} onCancel={() => setFaceChallenge(null)} /> : null}
    <Modal visible={reasonSheetOpen} transparent animationType="slide" onRequestClose={() => setReasonSheetOpen(false)}>
      <View style={ui.sheetRoot}>
        <Pressable accessibilityRole="button" accessibilityLabel="Đóng chọn lý do" style={ui.sheetBackdrop} onPress={() => setReasonSheetOpen(false)} />
        <View style={ui.sheetPanel}>
          <View style={ui.sheetHandle} />
          <View style={ui.sheetHeader}>
            <Text style={ui.cardHeading}>Lý do không thuộc bảo hành</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Đóng" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} onPress={() => setReasonSheetOpen(false)} style={ui.chevronBox}>
              <X size={18} strokeWidth={2} color={colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView style={ui.sheetScroll} contentContainerStyle={ui.sheetList} showsVerticalScrollIndicator={false}>
            {reasonCodes.map(value => {
              const selected = notCoveredReasonCode === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => { setNotCoveredReasonCode(value); setReasonSheetOpen(false); }}
                  style={[choice, ui.radioRow, selected && ui.radioRowSelected]}
                >
                  {selected ? <CircleDot size={18} strokeWidth={2} color={colors.primaryStrong} /> : <Circle size={18} strokeWidth={1.75} color={colors.muted} />}
                  <Text style={[choiceText, { flex: 1, fontWeight: selected ? '700' : '500', color: selected ? colors.primaryStrong : colors.text }]}>{reasonLabel[value] || value}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
    <Modal visible={!!zoomPhoto} transparent animationType="fade" onRequestClose={() => setZoomPhoto(null)}>
      <View style={ui.viewerBackdrop}>
        <Text style={ui.viewerTitle} numberOfLines={1}>{zoomPhoto?.label}</Text>
        <Pressable
          testID="tech-warranty-photo-viewer-close"
          accessibilityRole="button"
          accessibilityLabel="Đóng ảnh"
          onPress={() => setZoomPhoto(null)}
          style={({ pressed }) => [ui.viewerClose, pressed && { opacity: 0.75 }]}
        >
          <X size={22} strokeWidth={2} color="#FFFFFF" />
        </Pressable>
        {zoomPhoto ? (
          <Image
            source={{ uri: zoomPhoto.url }}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
            accessibilityLabel={zoomPhoto.label}
            style={ui.viewerImage}
          />
        ) : null}
      </View>
    </Modal>
  </TaskScreenShell>;
}

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  const { colors } = useAppTheme();
  const ui = useMemo(() => getUi(colors), [colors]);
  return <View style={ui.card}>
    {title ? <Text accessibilityRole="header" style={ui.cardHeading}>{title}</Text> : null}
    {children}
  </View>;
}
function CollapsibleCard({ title, summary, defaultOpen = false, children }: { title: string; summary?: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const ui = useMemo(() => getUi(colors), [colors]);
  const [override, setOverride] = useState<{ defaultOpen: boolean; open: boolean } | null>(null);
  const open = override?.defaultOpen === defaultOpen ? override.open : defaultOpen;
  return <View style={ui.card}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}${summary ? `, ${summary}` : ''}`}
      accessibilityState={{ expanded: open }}
      onPress={() => { animateAccordion(reduceMotion); setOverride({ defaultOpen, open: !open }); }}
      style={ui.collapseHeader}
    >
      <Text accessibilityRole="header" style={[ui.cardHeading, { flex: 1 }]}>{title}</Text>
      {!open && summary ? <Text style={ui.collapseSummary} numberOfLines={1}>{summary}</Text> : null}
      <View style={ui.chevronBox}>
        {open ? <ChevronUp size={16} strokeWidth={2} color={colors.textSecondary} /> : <ChevronDown size={16} strokeWidth={2} color={colors.textSecondary} />}
      </View>
    </Pressable>
    {open ? children : null}
  </View>;
}
function StatusPill({ claim }: { claim: Parameters<typeof technicianClaimLabel>[0] }) {
  const { colors } = useAppTheme();
  const ui = useMemo(() => getUi(colors), [colors]);
  const status = technicianClaimLabel(claim); const tone = colors.tone[status.tone];
  return <View style={[ui.pill, { backgroundColor: tone.bg }]}>
    <ShieldCheck size={13} strokeWidth={2} color={tone.text} />
    <PillText style={[ui.pillText, { color: tone.text }]}>{status.label}</PillText>
  </View>;
}
/** The confirm button names what it confirms (it used to say only "Xác nhận thao tác" for accepting and declining alike). */
export const WARRANTY_CONFIRM_LABEL: Record<string, string> = {
  accept: 'Xác nhận nhận bảo hành',
  decline: 'Xác nhận từ chối phân công',
  'en-route': 'Xác nhận bắt đầu di chuyển',
  'check-in': 'Xác nhận đã đến kiểm tra',
  propose: 'Xác nhận gửi kết quả kiểm tra',
  complete: 'Xác nhận hoàn tất bảo hành',
};
function ProofEvidenceGallery({ items, label, disabled, onDelete, onPressPhoto }: { items: WarrantyEvidenceItem[]; label: string; disabled: boolean; onDelete: (id: string) => void; onPressPhoto?: (url: string, label: string) => void }) {
  const { colors } = useAppTheme();
  const ui = useMemo(() => getUi(colors), [colors]);
  if (!items.length) return null;
  return <View style={ui.photosWrap}>
    {items.map((item, idx) => {
      const itemLabel = `${label} ${idx + 1}`;
      return (
        <View key={item.id} style={ui.photoThumbWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Phóng to ${itemLabel.toLowerCase()}`}
            onPress={() => onPressPhoto?.(item.url, itemLabel)}
            style={({ pressed }) => [pressed && { opacity: 0.8 }]}
          >
            <Image source={{ uri: item.url }} accessibilityIgnoresInvertColors accessibilityLabel={itemLabel} style={ui.thumbPhoto} />
            <View style={ui.zoomBadge} pointerEvents="none">
              <ZoomIn size={12} strokeWidth={1.75} color="#FFFFFF" />
            </View>
          </Pressable>
          {!disabled ? <Pressable accessibilityRole="button" accessibilityLabel={`Xóa ${itemLabel}`} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} onPress={() => onDelete(item.id)} style={{ position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.error, alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2.2} color="#fff" /></Pressable> : null}
        </View>
      );
    })}
  </View>;
}
const reasonLabel: Record<string, string> = { busy: 'Đang bận', on_leave: 'Đang nghỉ', out_of_area: 'Ngoài khu vực', other: 'Lý do khác', customer_misuse: 'Sử dụng không đúng cách', normal_wear: 'Hao mòn thông thường', other_component: 'Linh kiện khác', not_workmanship_related: 'Không liên quan chất lượng sửa chữa', expired: 'Đã hết hạn', cannot_reproduce: 'Không tái hiện được sự cố', customer_unavailable: 'Không liên hệ được khách hàng', third_party_repair: 'Đã có người khác sửa', force_majeure: 'Thiên tai, cháy nổ, ngập', transport_damage: 'Hỏng do vận chuyển' };
function PhotoRow({ urls, name, onPressPhoto }: { urls?: string[] | null; name: string; onPressPhoto?: (url: string, label: string) => void }) {
  const { colors } = useAppTheme();
  const ui = useMemo(() => getUi(colors), [colors]);
  return urls?.length ? <View style={ui.photosWrap}>
    {urls.map((url, index) => {
      const label = `${name} ${index + 1}/${urls.length}`;
      return (
        <Pressable
          key={url}
          accessibilityRole="button"
          accessibilityLabel={`Phóng to ${label.toLowerCase()}`}
          onPress={() => onPressPhoto?.(url, `${name} ${index + 1}`)}
          style={({ pressed }) => [ui.photoThumbWrap, pressed && { opacity: 0.8 }]}
        >
          <Image source={{ uri: url }} accessibilityIgnoresInvertColors accessibilityLabel={label} style={ui.thumbPhoto} />
          <View style={ui.zoomBadge} pointerEvents="none">
            <ZoomIn size={12} strokeWidth={1.75} color="#FFFFFF" />
          </View>
        </Pressable>
      );
    })}
  </View> : null;
}
const reasonCodes = ['customer_misuse', 'normal_wear', 'other_component', 'not_workmanship_related', 'expired', 'cannot_reproduce', 'customer_unavailable', 'third_party_repair', 'force_majeure', 'transport_damage', 'other'];

const getUi = (colors: ThemeColors) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 10 },
  loadingBox: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  cardHeading: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  stepperCard: { gap: 10, padding: spacing.md, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  stepperTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.primarySoft },
  stepBadgeText: { color: colors.primaryStrong, fontSize: 11, fontWeight: '700', lineHeight: 16 },
  stepperTitle: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '800' },
  chevronBox: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  stepBars: { flexDirection: 'row', gap: 4 },
  stepBar: { flex: 1, height: 5, borderRadius: 4 },
  stepList: { marginTop: 4, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider, gap: 4 },
  stepListRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  badgeGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 10, minHeight: 26, justifyContent: 'center' },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  heroTopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  serviceTile: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  heroCopy: { flex: 1, gap: 3 },
  heroTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  timeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroSubMeta: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  heroInfoSection: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider, paddingTop: 12, gap: 10 },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  neutralTile: { width: 38, height: 38, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  infoEyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.textSecondary },
  infoValue: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text },
  metaTextMuted: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  appointmentBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  scheduleIconTile: { width: 38, height: 38, borderRadius: 10, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  contactRow: { flexDirection: 'row', gap: spacing.sm, marginTop: 2 },
  contactBtn: { flex: 1, minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12 },
  contactBtnPrimary: { borderColor: colors.primaryTint, backgroundColor: colors.primarySoft },
  contactBtnText: { fontSize: 14, fontWeight: '700', color: colors.text },
  orderLinkRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  orderPillText: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  coverageGroups: { gap: 12 },
  coverageGroup: { gap: 4 },
  coverageGroupTitle: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.2, color: colors.textSecondary, paddingHorizontal: 12 },
  coverageList: { gap: 4 },
  coverageRowBase: { paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  coverageTitleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  quoteStripe: { borderLeftWidth: 3, borderLeftColor: colors.primaryTint, paddingLeft: 12, paddingVertical: 2 },
  confirmSummaryBox: { backgroundColor: colors.background, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryTint, padding: 12, gap: 4 },
  confirmOpLabel: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.primaryStrong },
  confirmDetailText: { fontSize: 13, lineHeight: 19, color: colors.text },
  checklistBox: { backgroundColor: colors.background, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 12, gap: 6 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkText: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.textSecondary },
  footerHint: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, textAlign: 'center' },
  bodyText: { color: colors.text, fontSize: 14, lineHeight: 21 },
  photosWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  photoThumbWrap: { position: 'relative' },
  thumbPhoto: { width: 78, height: 78, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  zoomBadge: { position: 'absolute', right: 5, bottom: 5, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(15, 23, 42, 0.62)', alignItems: 'center', justifyContent: 'center' },
  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(8, 12, 20, 0.96)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
  viewerTitle: { position: 'absolute', top: 48, left: 18, right: 76, color: '#FFFFFF', fontSize: 16, lineHeight: 22, fontWeight: '700' },
  viewerClose: { position: 'absolute', top: 36, right: 16, width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.16)' },
  viewerImage: { width: '100%', height: '78%' },
  primaryOutlineBtn: { minHeight: 44, borderRadius: 12, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 14 },
  primaryOutlineBtnText: { fontSize: 14, fontWeight: '700', color: colors.primaryStrong },
  partItemCard: { backgroundColor: colors.background, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 12, gap: 8 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'flex-start' },
  radioRowSelected: { borderColor: colors.primaryStrong, backgroundColor: colors.primarySoft },
  inputHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
  charCount: { fontSize: 12, fontWeight: '600' },
  selectorRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  expandLink: { alignSelf: 'flex-start', marginTop: 4 },
  expandLinkText: { fontSize: 13, fontWeight: '700', color: colors.primaryStrong },
  collapseHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  collapseSummary: { maxWidth: 150, fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheetBackdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(15, 23, 42, 0.4)' },
  sheetPanel: { maxHeight: '72%', backgroundColor: colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: spacing.md, paddingTop: 10, paddingBottom: spacing.lg, gap: 10 },
  sheetHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  sheetScroll: { flexGrow: 0 },
  sheetList: { gap: 8, paddingBottom: spacing.md },
});
