import { chosenSessionLabel, formatDayKey } from '../../../screens/customer/warranty-timeline';
import React, { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActivityIndicator, Alert, Image, Keyboard, LayoutAnimation, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleDot,
  Clock,
  ExternalLink,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  RotateCcw,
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
import ReportUnavailableSheet, { type UnavailableReason } from './ReportUnavailableSheet';
import { warrantyStepperSteps } from './warranty-stepper';
import { technicianWarrantyApi, type TechnicianWarrantyClaim, type WarrantyEvidenceItem } from '../../../api/technician-warranty.api';

import { WarrantyPhotos } from '../aftercare/WarrantyPhotos';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { partWarrantyText } from '../shared/PartDeclarationEditor';
import { PanelRow, visitPanelStyles as panelStyles } from '../shared/VisitPanelRow';
import PillText from '../../../components/PillText';
import PhotoDraftGallery from '../../../components/technician/PhotoDraftGallery';
import { spacing, useAppTheme, type ThemeColors } from '../../../constants/theme';
import { vnDateString, vnDateTimeString } from '../../../utils/vn-time';
import BookingSessionPicker from '../../../components/BookingSessionPicker';
import { SLOT_LABELS, scheduleSummary, sessionWindow, type BookingSchedule } from '../../../utils/booking-session';
import { formatVnd } from '../../../utils/format';
import { extractApiErrorMessage, NETWORK_ERROR } from '../../../utils/input-validation';
import {
  inspectionResultLabel,
  outcomeLabel,
  warrantyCoverageKindLabel,
  warrantyCoverageShortName,
  warrantyCoverageStanding,
} from '../../../screens/customer/customer-warranty';
import { mediaApi } from '../../../api/media.api';
import {
  ordersApi,
  type CheckInFaceChallenge,
  type EvidenceUploadImage,
  type PartDeclarationView,
  type PartSealStatus,
  type WarrantyCoverageItem,
} from '../../../api/orders.api';
import { findChatForBooking } from '../../../screens/technician/technician-chat-shortcut';
import { backFromFlow } from '../navigation/resume-order';
import { goHome } from '../../../components/BackButton';
import { useLiveRefresh } from '../../../hooks/useLiveRefresh';
import { useReduceMotion } from '../../../hooks/useReduceMotion';
import { isCustomerCancelledClaim, technicianClaimLabel } from '../../../screens/technician/warranty/technician-warranty-groups';
import { captureFreshOrderPosition } from './arrival-proof-production';
import { isFreshOrderPosition, positionProblem } from './arrival-proof-controller';
import { showPermissionProblem } from '../../../utils/permission-settings';
import { captureCameraPhoto } from './camera-capture';
import { normalizeShot } from './evidence-image';
import { WarrantyPartReplacementList } from './WarrantyPartReplacement';
import FaceLivenessCamera, { type FaceCameraResult } from './FaceLivenessCamera';
import { createProductionWarrantyLocationTracker } from './warranty-location-tracker';


/** Field photos taken and not yet sent in one go. */
const MAX_PROOF_DRAFTS = 5;
type ProofKind = 'before' | 'after';
type ProofDrafts = Record<ProofKind, { assets: EvidenceUploadImage[]; index: number }>;
const EMPTY_PROOF_DRAFTS: ProofDrafts = { before: { assets: [], index: 0 }, after: { assets: [], index: 0 } };

const SLOT_PERIOD_LABEL = { morning: 'Buổi sáng', afternoon: 'Buổi chiều', evening: 'Buổi tối' } as const;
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
/** Entry point of lists, notifications and invitations: a claim opens on its current step. */
export function TechnicianWarrantyTaskScreen() {
  const navigation = useNavigation<any>(); const claimId = useRoute<any>().params?.claimId as string | undefined;
  useEffect(() => { navigation.replace('TechnicianWarrantyStep', { claimId }); }, [navigation, claimId]);
  return null;
}
/** One step of the visit on its own screen; the step itself follows the claim on the server. */
export function TechnicianWarrantyStepScreen() {
  const route = useRoute<any>(); const claimId = route.params?.claimId as string | undefined;
  return <TechnicianWarrantyTaskForClaim key={claimId ?? 'missing'} claimId={claimId} mode="step" />;
}
/** Everything about the claim, read-only (like the booking's order information); no step, no action. */
export function TechnicianWarrantyDetailScreen() {
  const route = useRoute<any>(); const claimId = route.params?.claimId as string | undefined;
  return <TechnicianWarrantyTaskForClaim key={claimId ?? 'missing'} claimId={claimId} mode="detail" />;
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

/** What a technician is waiting for once the claim is out of their hands (the last step of the bar). */
function waitingText(claim: TechnicianWarrantyClaim): string {
  switch (claim.status) {
    case 'inspected': return 'Đã gửi kết luận. Đang chờ quản lý dịch vụ duyệt.';
    case 'awaiting_customer':
      if (claim.customerResponse === 'agreed') return 'Khách đã đồng ý. Đang chờ quản lý dịch vụ đóng yêu cầu.';
      return claim.awaitingPrompt === 'conclusion' ? 'Quản lý đã chốt kết luận. Đang chờ khách phản hồi.' : 'Đã báo hoàn tất. Đang chờ khách xác nhận.';
    case 'disputed': return 'Khách phản đối kết quả. Quản lý dịch vụ đang xem xét.';
    case 'resolved': return claim.outcomeCode === 'unfixed' ? 'Không khắc phục được. Khách đã được hoàn tiền.' : 'Yêu cầu bảo hành đã hoàn tất.';
    case 'rejected': return isCustomerCancelledClaim(claim) ? 'Khách hàng đã hủy yêu cầu này. Buổi hẹn đã được nhả.' : 'Yêu cầu không thuộc phạm vi bảo hành.';
    default: return 'Đang chờ phản hồi.';
  }
}

/** The way to the claim's details from a step: one row at the foot, opening its own screen (same card and row as the booking's panels). */
function WarrantyDetailsLink({ claim, onOpen }: { claim: TechnicianWarrantyClaim; onOpen: () => void }) {
  return (
    <View style={panelStyles.wrap}>
      <View style={panelStyles.card}>
        <PanelRow
          testID="warranty-details-link"
          Icon={ShieldCheck}
          label="Chi tiết bảo hành"
          sub={`#${claim.order.code} · ${claim.order.customerName}`}
          chevron
          onPress={onOpen}
        />
      </View>
    </View>
  );
}

let lastTechClaim: TechnicianWarrantyClaim | null = null;
function TechnicianWarrantyTaskForClaim({ claimId, mode }: { claimId?: string; mode: 'detail' | 'step' }) {
  const isDetail = mode === 'detail';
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
  // The server leaves the number empty when this technician may no longer contact the customer (claim closed or handed over):
  // then there is no call and no message. A number kept from an earlier read is never used.
  const customerPhone = claim?.status !== 'submitted' ? fresh?.order.customerPhone || null : null;
  const task = state.task ?? (claim ? technicianWarrantyTask(claim) : null);
  const commands = controller.availableCommands();
  // A step screen has nothing left to do once the claim waits on someone else: go back to the hub that shows the result.
  const [slot, setSlot] = useState<string | null>(null); const [slotSummary, setSlotSummary] = useState(''); const [moving, setMoving] = useState(false); const [moveError, setMoveError] = useState<string | null>(null); const [note, setNote] = useState('');
  const [pickedDecision, setPickedDecision] = useState<'covered' | 'not_covered' | null>(null); const [faultyPartIds, setFaultyPartIds] = useState<string[]>([]); const [findings, setFindings] = useState(''); const [notCoveredReasonCode, setNotCoveredReasonCode] = useState('customer_misuse'); const [photos, setPhotos] = useState<string[]>([]); const [coveredIds, setCoveredIds] = useState<string[]>([]); const [doneData, setDoneData] = useState<Record<string, { notes: string; photos: string[] }>>({}); const [lineData, setLineData] = useState<Record<string, { reason: string; photos: string[] }>>({});
  const [partChecksMap, setPartChecksMap] = useState<Record<string, { sealStatus?: PartSealStatus; observedSerial?: string; photoRef?: string; previewUri?: string }>>({});
  // The seal photos are already uploaded: keep the checks on the phone so leaving the app does not ask for them again.
  // Keyed by visit too: a claim handed to another technician starts a new visit and must not inherit the previous checks.
  const sealKey = `warranty-seal-checks:${claimId}:${claim?.visit?.id ?? ''}`; const [sealLoadedKey, setSealLoadedKey] = useState(''); const sealLoaded = sealLoadedKey === sealKey;
  // The seal check of the installed parts is its own screen before the conclusion; pressing continue is remembered too.
  const [sealDone, setSealDone] = useState(false);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(sealKey).then(raw => { if (alive && raw) { const saved = JSON.parse(raw); setPartChecksMap(prev => ({ ...saved.checks, ...prev })); setSealDone(!!saved.done); } }).catch(() => undefined).finally(() => { if (alive) setSealLoadedKey(sealKey); });
    return () => { alive = false; };
  }, [sealKey]);
  useEffect(() => { if (sealLoaded) AsyncStorage.setItem(sealKey, JSON.stringify({ checks: partChecksMap, done: sealDone })).catch(() => undefined); }, [sealKey, sealLoaded, partChecksMap, sealDone]);
  const [proofBusy, setProofBusy] = useState(false); const [gpsCapturing, setGpsCapturing] = useState(false); const [proofError, setProofError] = useState<string | null>(null); const [evidences, setEvidences] = useState<WarrantyEvidenceItem[]>([]); const [faceChallenge, setFaceChallenge] = useState<CheckInFaceChallenge | null>(null);
  const [drafts, setDrafts] = useState<ProofDrafts>(EMPTY_PROOF_DRAFTS);
  const [sealDrafts, setSealDrafts] = useState<Record<string, EvidenceUploadImage>>({});
  const [unavailableOpen, setUnavailableOpen] = useState(false); const [unavailableBusy, setUnavailableBusy] = useState(false); const [unavailableError, setUnavailableError] = useState(''); const [unfixableOpen, setUnfixableOpen] = useState(false);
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
  // Warranty covers workmanship only: the technician ticks which labor lines are faulty.
  const warrantyLines = (claim?.order.warrantyLines ?? []).filter(line => line.eligible && line.kind !== 'part');
  const useLines = warrantyLines.length > 0;
  // The backend refuses every covered conclusion, a part fault included, when no labour line was in warranty on the day the
  // customer filed. An older server sends no line list: nothing is known then, so nothing is locked.
  const coveredLocked = Array.isArray(claim?.order.warrantyLines) && !useLines;
  const decision = coveredLocked && pickedDecision === 'covered' ? null : pickedDecision;
  const originalParts = useMemo(() => claim?.originalPartRecords ?? [], [claim?.originalPartRecords]);
  // One choice for the technician (covered or not); what is sent follows from what was ticked: any labour line means a workmanship
  // fault, only parts means a part fault. Nothing is ticked for them.
  const tickable = useLines || originalParts.length > 0;
  const result: 'covered_workmanship' | 'covered_part' | 'not_covered' | null = decision === 'not_covered' ? 'not_covered'
    : decision === 'covered' ? (coveredIds.length > 0 || faultyPartIds.length === 0 ? 'covered_workmanship' : 'covered_part') : null;
  const needTick = decision === 'covered' && tickable && coveredIds.length === 0 && faultyPartIds.length === 0;
  // Each ticked labour line and part needs its own reason; a part also 1-3 photos, a labour line 0-3 (PO 23/12/2026).
  const lineItems = decision === 'covered' ? [
    ...warrantyLines.filter(line => coveredIds.includes(line.id)).map(line => ({ kind: 'labor' as const, id: line.id, name: line.name })),
    ...originalParts.filter(p => faultyPartIds.includes(p.id)).map(p => ({ kind: 'part' as const, id: p.id, name: p.name })),
  ] : [];
  const noGeneral = lineItems.length > 0; // every faulty line has its own reason, so no general description
  const lineOf = (kind: 'labor' | 'part', id: string) => lineData[`${kind}:${id}`] ?? { reason: '', photos: [] };
  // Completion: every labour line named faulty at the conclusion needs what was redone and its own photos (PO 23/12/2026).
  const doneLines = (claim?.visit?.lineFindings ?? []).filter(f => f.kind === 'labor').map(f => ({ id: f.id, name: warrantyLines.find(l => l.id === f.id)?.name ?? 'Hạng mục công' }));
  const doneOf = (id: string) => doneData[id] ?? { notes: '', photos: [] };
  const doneMissing = doneLines.find(d => doneOf(d.id).notes.trim().length < 5 || doneOf(d.id).photos.length < 1);
  // A labour line needs only its reason (photos are optional); a part keeps its 1-3 photos.
  const lineMissing = lineItems.find(item => { const d = lineOf(item.kind, item.id); return d.reason.trim().length < 10 || (item.kind === 'part' && d.photos.length < 1); });
  // Faulty parts the technician named at the conclusion and has not replaced yet (a replaced part leaves the installed list).
  // Only the parts the technician named as faulty can be replaced here; a conclusion that names none (labour only, or an older claim) lists them all.
  const replaceable = claim?.visit?.faultyPartIds?.length ? originalParts.filter(p => claim.visit!.faultyPartIds!.includes(p.id)) : originalParts;
  const pendingFaulty = (claim?.visit?.faultyPartIds ?? []).map(id => originalParts.find(p => p.id === id)).filter((p): p is PartDeclarationView => !!p);
  const isPartMismatch = useCallback((part: PartDeclarationView, draft?: { sealStatus?: PartSealStatus; observedSerial?: string }) => {
    if (!draft) return false;
    if (draft.sealStatus === 'broken' || draft.sealStatus === 'missing') return true;
    if (!part.noSerial && part.serial && draft.observedSerial?.trim()) {
      return draft.observedSerial.trim().toUpperCase() !== part.serial.trim().toUpperCase();
    }
    return false;
  }, []);
  // The seal check of the installed parts is its own screen before the conclusion, only for an order that has recorded parts.
  const showSeal = !isDetail && task === 'TW04' && originalParts.length > 0 && !sealDone;
  const hasPartMismatch = originalParts.some(p => isPartMismatch(p, partChecksMap[p.id]));
  const allPartsChecked = originalParts.length === 0 || originalParts.every(p => {
    const d = partChecksMap[p.id];
    return !!d?.sealStatus && !!d?.photoRef;
  });
  
  const pickResult = (value: 'covered' | 'not_covered') => {
    setPickedDecision(value);
    setCoveredIds([]); setFaultyPartIds([]); setLineData({}); setDoneData({});
  };
  const applyMismatchSuggestion = (nextDrafts: typeof partChecksMap) => {
    if (decision === null && originalParts.some(p => isPartMismatch(p, nextDrafts[p.id]))) {
      pickResult('not_covered');
      setNotCoveredReasonCode('third_party_repair');
    }
  };
  /** The seal photo is only a draft until the technician accepts it. */
  const takeSealPhoto = async (partId: string) => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    try {
      const shot = await captureCameraPhoto();
      if (!shot.ok) {
        if (shot.reason !== 'cancelled') setProofError(shot.message);
        return;
      }
      const asset = await normalizeShot(shot.asset, 'seal');
      setSealDrafts(prev => ({ ...prev, [partId]: asset }));
    } catch {
      setProofError('Chưa chụp được ảnh. Hãy thử lại.');
    } finally {
      setProofBusy(false);
    }
  };
  const dropSealPhoto = (partId: string) => setSealDrafts(prev => { const { [partId]: _gone, ...rest } = prev; return rest; });
  const sendSealPhoto = async (partId: string) => {
    const uploadAsset = sealDrafts[partId];
    if (!claim || locked || !uploadAsset) return;
    setProofBusy(true); setProofError(null);
    try {
      // Not the visit's "before" evidence: those are the scene photos the customer sees as "before the work"; a seal photo belongs to the part check.
      const mime = uploadAsset.type === 'image/png' || uploadAsset.type === 'image/webp' ? uploadAsset.type : 'image/jpeg';
      const ref = (await mediaApi.uploadPublicImage({ uri: uploadAsset.uri, name: uploadAsset.name, type: mime })).url;
      setPartChecksMap(prev => ({
        ...prev,
        [partId]: { ...prev[partId], photoRef: ref, previewUri: uploadAsset.uri },
      }));
      dropSealPhoto(partId);
    } catch (err) {
      setProofError(extractApiErrorMessage(err, 'Chưa tải được ảnh tem lên máy chủ. Vui lòng chụp lại.'));
    } finally {
      setProofBusy(false);
    }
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
  const confirmed = !!state.confirmation; const busy = ['verifying', 'submitting'].includes(state.phase) || proofBusy || gpsCapturing; const locked = busy || state.phase === 'confirming' || state.phase === 'unknown' || confirmed || !!claim?.unavailableReview || !!claim?.customerSlotRequired || !!claim?.unfixableReportedAt || !!claim?.reassignedAway;
  // Real-time (PO 22/11/2026): a change of this order reads the claim again quietly, not while a command or its confirmation is open.
  // A change that arrives while a command is open is read as soon as it closes (before, it was dropped and the screen stayed stale).
  const missedWhileLocked = useRef(false);
  useLiveRefresh(['order:updated', 'realtime:resync'], () => { if (locked) missedWhileLocked.current = true; else void controller.refreshClaim(); }, event => !event.payload?.serviceOrderId || event.payload.serviceOrderId === claim?.order.id, { pollMs: 30_000 });
  useEffect(() => { if (!locked && missedWhileLocked.current) { missedWhileLocked.current = false; void controller.refreshClaim(); } }, [locked, controller]);
  const handleProofCheckIn = async () => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    try {
      const pos = await captureFreshOrderPosition();
      const problem = positionProblem(pos, nowMs());
      if (problem) {
        setProofError(problem.message);
        if (problem.settings) showPermissionProblem('Cần quyền vị trí', 'Bạn đã tắt quyền vị trí cho FixHome.', true);
        return;
      }
      await controller.prepare('check-in', {
        lat: pos.lat, lng: pos.lng, accuracyMeters: pos.accuracyMeters, deviceInfo: Platform.OS,
      });
      // Pressing "Xác nhận đã đến nơi" is the confirmation: do not ask again before the face step.
      if (controller.getState().phase === 'confirming') await controller.submitConfirmation();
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
  /** Takes a photo into the draft of that kind; nothing is sent until the technician presses send. `replace` swaps the photo on show. */
  const takeProofPhoto = async (type: ProofKind, replace = false) => {
    if (!claim || locked) return;
    if (!replace && drafts[type].assets.length >= MAX_PROOF_DRAFTS) { setProofError(`Mỗi lần gửi tối đa ${MAX_PROOF_DRAFTS} ảnh. Hãy gửi các ảnh này trước.`); return; }
    setProofBusy(true); setProofError(null);
    try {
      const shot = await captureCameraPhoto();
      if (!shot.ok) {
        if (shot.reason !== 'cancelled') setProofError(shot.message);
        return;
      }
      const uploadAsset = await normalizeShot(shot.asset, 'evidence');
      setDrafts(p => {
        const cur = p[type];
        const at = Math.min(cur.index, Math.max(0, cur.assets.length - 1));
        const assets = replace && cur.assets.length ? cur.assets.map((a, i) => (i === at ? uploadAsset : a)) : [...cur.assets, uploadAsset];
        return { ...p, [type]: { assets, index: replace && cur.assets.length ? at : assets.length - 1 } };
      });
    } catch {
      setProofError('Chưa chụp được ảnh. Hãy thử lại.');
    } finally {
      setProofBusy(false);
    }
  };
  const dropProofPhoto = (type: ProofKind) => setDrafts(p => {
    const cur = p[type];
    const at = Math.min(cur.index, Math.max(0, cur.assets.length - 1));
    const assets = cur.assets.filter((_, i) => i !== at);
    return { ...p, [type]: { assets, index: Math.min(at, Math.max(0, assets.length - 1)) } };
  });
  /** One photo at a time; the first failure stops and keeps the rest in the draft. */
  const sendProofDraft = async (type: ProofKind) => {
    if (!claim || locked) return;
    setProofBusy(true); setProofError(null);
    const sent: EvidenceUploadImage[] = [];
    try {
      for (const asset of drafts[type].assets) {
        await technicianWarrantyApi.uploadEvidence(claim.id, type, asset);
        sent.push(asset);
      }
    } catch (err) {
      if (__DEV__) {
        const ax = err as { response?: { status?: number; data?: unknown }; message?: string };
        console.warn('[WarrantyProofUpload]', { status: ax?.response?.status, data: ax?.response?.data, message: ax?.message });
      }
      const ax = err as { isAxiosError?: boolean; response?: unknown };
      if (ax?.isAxiosError && !ax.response) {
        setProofError(NETWORK_ERROR);
      } else {
        setProofError(extractApiErrorMessage(err, 'Chưa tải được ảnh lên máy chủ. Vui lòng thử gửi lại.'));
      }
    } finally {
      if (sent.length) {
        setDrafts(p => {
          const assets = p[type].assets.filter(a => !sent.includes(a));
          return { ...p, [type]: { assets, index: Math.min(p[type].index, Math.max(0, assets.length - 1)) } };
        });
        await reloadEvidences(claim.id);
        try { await controller.refreshClaim(); } catch { /* the photos are sent; the next refresh catches up */ }
      }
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
    if (op === 'propose') dto = {
      result: result ?? undefined,
      ...(result && result !== 'not_covered' && coveredIds.length ? { coveredCoverageIds: coveredIds } : {}),
      ...(result && result !== 'not_covered' && faultyPartIds.length ? { faultyPartIds } : {}),
      ...(result && result !== 'not_covered' && lineItems.length ? { lineFindings: lineItems.map(item => ({ kind: item.kind, id: item.id, reason: lineOf(item.kind, item.id).reason.trim(), evidenceRefs: lineOf(item.kind, item.id).photos })) } : {}),
      ...(noGeneral ? {} : { findings: findings.trim() }),
      ...(result === 'not_covered' ? { notCoveredReasonCode } : {}),
      ...(result === 'not_covered' && photos.length ? { evidenceRefs: photos } : {}),
      ...(originalParts.length > 0 ? {
        partChecks: originalParts.map(p => {
          const d = partChecksMap[p.id];
          return {
            declarationId: p.id,
            sealStatus: d!.sealStatus!,
            ...(!p.noSerial && d?.observedSerial?.trim() ? { observedSerial: d.observedSerial.trim() } : {}),
            photoRef: d!.photoRef!,
          };
        }),
      } : {}),
    };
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
      dto = {
        ...(doneLines.length ? { lineCompletions: doneLines.map(d => ({ id: d.id, notes: doneOf(d.id).notes.trim(), evidenceRefs: doneOf(d.id).photos })) } : { notes: note.trim() }),
        ...(!proofRequired && photos.length ? { evidenceRefs: photos } : {}), ...gps,
      };
    }
    // The controller forgets uploaded URLs whenever the app is backgrounded (picker, camera); the photos on screen are the ones just uploaded, so tell it again.
    if ((op === 'propose' && result === 'not_covered') || (!proofRequired && op === 'complete')) controller.registerUploadedPhotos(photos);
    if (op === 'complete' && doneLines.length) controller.registerUploadedPhotos([...(proofRequired ? [] : photos), ...doneLines.flatMap(d => doneOf(d.id).photos)]);
    // Covered conclusion: the photos of every faulty line (each line form uploads on its own, so register them all together).
    if (op === 'propose' && result && result !== 'not_covered') controller.registerUploadedPhotos(lineItems.flatMap(item => lineOf(item.kind, item.id).photos));
    void controller.prepare(op as any, dto);
  };
  const draftPending = drafts.before.assets.length > 0 || drafts.after.assets.length > 0;
  /** A ticked list for the conclusion: labour lines or faulty parts. */
  /** Reason and 1-3 photos of the line that is ticked, shown right under it. */
  const lineForm = (kind: 'labor' | 'part', id: string, name: string, title: string) => {
    const data = lineOf(kind, id);
    const key = `${kind}:${id}`;
    return (
      <View testID={`line-finding-${key}`} style={{ gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, backgroundColor: colors.surface }}>
        <Text style={{ ...choiceText, fontWeight: '700' }}>{title}</Text>
        <View style={ui.inputHeader}>
          <Text style={ui.inputLabel}>Lý do lỗi (tối thiểu 10 ký tự)</Text>
          <Text style={[ui.charCount, { color: data.reason.trim().length < 10 ? colors.textSecondary : colors.tone.success.text }]}>{data.reason.trim().length}/10</Text>
        </View>
        <TextInput testID={`line-reason-${key}`} accessibilityLabel={`Lý do lỗi của ${name}`} placeholder="Vì sao hạng mục này bị lỗi..." placeholderTextColor={colors.muted} value={data.reason} editable={!locked} onChangeText={reason => setLineData(cur => ({ ...cur, [key]: { ...lineOf(kind, id), reason } }))} multiline maxLength={2000} style={[field, { minHeight: 72 }]} />
        <Text style={ui.inputLabel}>{kind === 'part' ? 'Ảnh bằng chứng (1 đến 3 ảnh)' : 'Ảnh bằng chứng (tùy chọn, tối đa 3 ảnh)'}</Text>
        <WarrantyPhotos urls={data.photos} max={3} onChange={photos => setLineData(cur => ({ ...cur, [key]: { ...lineOf(kind, id), photos } }))} onUploaded={urls => controller.registerUploadedPhotos(urls)} disabled={locked} />
      </View>
    );
  };
  const tickList = (items: { id: string; name: string; sub?: string }[], selected: string[], toggle: (id: string) => void) => (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, overflow: 'hidden' }}>
      {items.map((item, index) => {
        const on = selected.includes(item.id);
        return (
          <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderTopWidth: index ? 0.5 : 0, borderTopColor: colors.border, borderLeftWidth: 3, borderLeftColor: on ? colors.primaryStrong : 'transparent', backgroundColor: on ? colors.primarySoft : colors.surface }}>
            <Pressable disabled={locked} accessibilityRole="checkbox" accessibilityState={{ disabled: locked, checked: on }} onPress={() => toggle(item.id)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56 }}>
              {on ? <SquareCheck size={22} strokeWidth={2} color={colors.primaryStrong} /> : <Square size={22} strokeWidth={1.75} color={colors.textSecondary} />}
              <View style={{ flex: 1 }}>
                <Text style={{ ...choiceText, fontWeight: on ? '700' : '500' }}>{item.name}</Text>
                {item.sub ? <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{item.sub}</Text> : null}
              </View>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
  /** Photos just taken: look at them, add, retake or drop, then send together. */
  const renderProofDraft = (type: ProofKind, label: string) => {
    const d = drafts[type];
    if (!d.assets.length) return null;
    const dim = { opacity: locked ? 0.5 : 1 };
    return (
      <View style={ui.draftWrap} testID={`warranty-draft-${type}`}>
        <Text style={ui.draftTitle}>{d.assets.length > 1 ? `Ảnh vừa chụp (${d.assets.length}/${MAX_PROOF_DRAFTS})` : 'Ảnh vừa chụp'}</Text>
        <PhotoDraftGallery photos={d.assets} index={d.index} onSelect={i => setDrafts(p => ({ ...p, [type]: { ...p[type], index: i } }))} previewTestID={`warranty-draft-${type}-preview`} label={label} />
        <View style={ui.draftActions}>
          {d.assets.length < MAX_PROOF_DRAFTS ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Chụp thêm ảnh" disabled={locked} onPress={() => void takeProofPhoto(type)} style={[ui.draftAction, dim]}>
              <Camera size={15} strokeWidth={1.75} color={colors.primaryStrong} />
              <Text numberOfLines={1} style={ui.draftActionText}>Chụp thêm</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Chụp lại ảnh" disabled={locked} onPress={() => void takeProofPhoto(type, true)} style={[ui.draftAction, dim]}>
            <RotateCcw size={15} strokeWidth={1.75} color={colors.primaryStrong} />
            <Text numberOfLines={1} style={ui.draftActionText}>Chụp lại</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Hủy ảnh vừa chụp" disabled={locked} onPress={() => dropProofPhoto(type)} style={[ui.draftAction, dim]}>
            <X size={15} strokeWidth={1.75} color={colors.textSecondary} />
            <Text numberOfLines={1} style={[ui.draftActionText, { color: colors.textSecondary }]}>Hủy ảnh</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={d.assets.length > 1 ? `Gửi ${d.assets.length} ảnh` : 'Gửi ảnh'} disabled={locked} onPress={() => void sendProofDraft(type)} style={[ui.draftSend, dim]}>
          <Text style={ui.draftSendText}>{proofBusy ? 'Đang gửi ảnh…' : d.assets.length > 1 ? `Gửi ${d.assets.length} ảnh` : 'Gửi ảnh'}</Text>
        </Pressable>
      </View>
    );
  };
  const afterPhotoCount = proof?.afterCount ?? 0;
  const footerSummaryText = !claim || confirmed ? null
    : (task === 'TW04' || task === 'TW05') && draftPending ? 'Hãy gửi hoặc hủy ảnh vừa chụp trước khi tiếp tục'
    : task === 'TW02' ? (!slot && !claim?.preferredSlot ? 'Chọn ngày và buổi kiểm tra để bật nút nhận yêu cầu' : null)
    : task === 'TW04' ? (
      showSeal ? (allPartsChecked ? null : 'Hãy kiểm tra đủ tem và chụp ảnh cho mọi linh kiện đã lắp')
        : !decision ? (coveredLocked ? 'Hãy chọn Không được bảo hành và lý do phù hợp' : 'Hãy chọn Được bảo hành hoặc Không được bảo hành')
          : needTick ? 'Hãy chọn ít nhất 1 hạng mục bị lỗi (công hoặc linh kiện)'
            : lineMissing ? (lineMissing.kind === 'part' ? `Hãy ghi lý do (từ 10 ký tự) và chụp ít nhất 1 ảnh cho: ${lineMissing.name}` : `Hãy ghi lý do (từ 10 ký tự) cho: ${lineMissing.name}`)
            : !noGeneral && findings.trim().length < 10 ? `Mô tả phát hiện tối thiểu 10 ký tự (${findings.trim().length}/10)`
              : decision === 'not_covered' && photos.length === 0 ? 'Cần tải lên ít nhất 1 ảnh bằng chứng cho lý do không bảo hành'
                : null
    ) : task === 'TW05' ? (
      pendingFaulty.length > 0 ? `Hãy ghi linh kiện mới thay cho: ${pendingFaulty.map(p => p.name).join(', ')}`
        : proofRequired && afterPhotoCount < 1 ? 'Cần chụp ít nhất 1 ảnh sau bảo hành'
          : doneMissing ? `Hãy ghi đã làm lại gì (từ 5 ký tự) và chụp ít nhất 1 ảnh cho: ${doneMissing.name}`
            : !doneLines.length && note.trim().length < 10 ? `Ghi chú hoàn tất tối thiểu 10 ký tự (${note.trim().length}/10)`
              : null
    ) : null;
  const footerSummary = footerSummaryText ? <Text style={ui.footerHint}>{footerSummaryText}</Text> : undefined;
  const steps = claim ? warrantyStepperSteps(claim) : [];
  const currentStep = steps.find(s => s.state === 'current') ?? steps[steps.length - 1];
  const baseAction = isDetail ? undefined : confirmed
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
              : task === 'TW03c' ? { label: proofBusy ? 'Đang xử lý ảnh…' : drafts.before.assets.length ? (drafts.before.assets.length > 1 ? `Gửi ${drafts.before.assets.length} ảnh` : 'Gửi ảnh') : 'Chụp ảnh trước kiểm tra', disabled: locked, testID: 'technician-warranty-primary-action', onPress: () => void (drafts.before.assets.length ? sendProofDraft('before') : takeProofPhoto('before')) }
                : task === 'TW04' ? showSeal ? { label: 'Tiếp tục', disabled: locked || !allPartsChecked, testID: 'technician-warranty-primary-action', onPress: () => setSealDone(true) } : { label: 'Đề xuất kết quả kiểm tra', disabled: locked || draftPending || !commands.includes('propose') || !allPartsChecked || !result || needTick || !!lineMissing || (!noGeneral && findings.trim().length < 10) || (result === 'not_covered' && photos.length === 0) || (result === 'not_covered' && !notCoveredReasonCode), testID: 'technician-warranty-primary-action', onPress: () => void prepare('propose') }
                  : task === 'TW05' ? { label: 'Đề xuất hoàn tất bảo hành', disabled: locked || draftPending || pendingFaulty.length > 0 || !commands.includes('complete') || !!doneMissing || (!doneLines.length && note.trim().length < 10) || (proofRequired && afterPhotoCount < 1), testID: 'technician-warranty-primary-action', onPress: () => void prepare('complete') }
                    : task === 'TW06' ? { label: 'Về trang chủ', testID: 'technician-warranty-home', onPress: goHome }
                    : undefined;
  // When a flag (not a command in flight) holds the claim, say why on the button itself instead of a dead copy of the usual label.
  const holdLabel = claim?.reassignedAway ? 'Đã giao cho thợ khác'
    : claim?.unfixableReportedAt ? 'Đã báo không khắc phục được, chờ giao lại'
    : claim?.unavailableReview ? 'Đã báo không đến được, chờ quản lý xét'
    : claim?.customerSlotRequired ? 'Chờ khách chọn buổi hẹn mới'
    : null;
  const action = baseAction && holdLabel && !busy && !confirmed && baseAction.testID === 'technician-warranty-primary-action'
    ? { ...baseAction, label: holdLabel, disabled: true, onPress: undefined }
    : baseAction;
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
    title={isDetail || !currentStep ? 'Chi tiết bảo hành' : showSeal ? 'Kiểm tra linh kiện đã lắp' : currentStep.label}
    progress={!isDetail && steps.length ? { total: steps.length, reached: steps.filter(step => step.state !== 'todo').length } : undefined}
    hideVisitPanel
    onBack={() => {
      // From the conclusion, back goes to the seal check (not out of the visit) while nothing is waiting to be confirmed.
      if (!isDetail && !confirmed && task === 'TW04' && originalParts.length > 0 && sealDone) { setSealDone(false); return; }
      controller.cancelConfirmation(); backFromFlow(navigation);
    }}
    primary={action}
    secondary={secondary}
    summary={footerSummary}
    scrollToTopKey={confirmed ? `confirm:${state.confirmation?.operation}` : task}
  >
    {!claim ? state.access === 'revoked' || state.access === 'not-assigned' ? <ReadOnlyNotice>Yêu cầu này không còn được phân công cho tài khoản hiện tại.</ReadOnlyNotice> : state.claim.status === 'error' ? <ReadOnlyNotice tone="error">Chưa xác minh được phân công. Hãy quay lại hộp thư và mở lại yêu cầu.</ReadOnlyNotice> : <View style={ui.loadingBox}><ActivityIndicator size="small" color={colors.primaryStrong} /><Text style={ui.loadingText}>Đang tải chi tiết bảo hành…</Text></View> : <>
      {isDetail ? (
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
              <Wrench size={18} strokeWidth={1.75} color={colors.primaryStrong} />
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

          <View style={ui.heroInfoBox}>
            <View style={ui.infoLine}>
              <User size={15} strokeWidth={1.75} color={colors.textSecondary} style={ui.infoLineIcon} />
              <Text style={ui.infoLineStrong}>
                {claim.order.customerName}
                {customerPhone ? ` · ${customerPhone}` : ''}
              </Text>
            </View>
            <View style={ui.infoLine}>
              <MapPin size={15} strokeWidth={1.75} color={colors.textSecondary} style={ui.infoLineIcon} />
              <Text style={ui.infoLineMuted}>{claim.order.addressSummary}</Text>
            </View>
            {scheduleText ? (
              <View style={[ui.infoLine, ui.scheduleHighlight]}>
                <CalendarClock size={15} strokeWidth={1.75} color={colors.primaryStrong} style={ui.infoLineIcon} />
                <Text style={ui.infoLineMuted}>
                  {session ? 'Buổi hẹn: ' : 'Lịch kiểm tra: '}
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{scheduleText}</Text>
                </Text>
              </View>
            ) : null}
          </View>

          {customerPhone ? (
            <View style={ui.contactRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Gọi khách hàng"
                onPress={() => void Linking.openURL(`tel:${customerPhone}`)}
                style={({ pressed }) => [ui.contactBtn, pressed && { opacity: 0.8 }]}
              >
                <Phone size={15} strokeWidth={1.75} color={colors.text} />
                <PillText style={ui.contactBtnText}>Gọi điện</PillText>
              </Pressable>
              {bookingId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Nhắn tin cho khách hàng"
                  onPress={() => void openChat()}
                  style={({ pressed }) => [ui.contactBtn, ui.contactBtnPrimary, pressed && { opacity: 0.82 }]}
                >
                  <MessageCircle size={15} strokeWidth={1.75} color={colors.primaryStrong} />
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
            <Text style={ui.orderCodeText}>#{claim.order.code}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Text style={ui.orderPillText}>Xem đơn gốc</Text>
              <ExternalLink size={14} strokeWidth={2} color={colors.primaryStrong} />
            </View>
          </Pressable>
        </Card>
      ) : null}

      {!isDetail && confirmed ? (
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
            {state.confirmation?.operation === 'propose' && result !== 'not_covered' && faultyPartIds.length ? (
              <Text style={ui.confirmDetailText} numberOfLines={3}>Linh kiện lỗi: {originalParts.filter(p => faultyPartIds.includes(p.id)).map(p => p.name).join(', ')}</Text>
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

      {!isDetail && task === 'TW06' ? <ReadOnlyNotice>{waitingText(claim)}</ReadOnlyNotice> : null}

      {claim.reassignedAway ? <ReadOnlyNotice tone="warning">Quản lý đã giao yêu cầu này cho kỹ thuật viên khác. Bạn chỉ xem lại, không thao tác được nữa.</ReadOnlyNotice> : null}
      {claim.unfixableReportedAt && !claim.reassignedAway ? <ReadOnlyNotice tone="warning">Bạn đã báo không khắc phục được. Đang chờ quản lý dịch vụ giao cho kỹ thuật viên khác.</ReadOnlyNotice> : null}
      {claim.unavailableReview ? <ReadOnlyNotice tone="warning">Bạn đã báo không đến được. Đang chờ quản lý dịch vụ xem xét lý do.</ReadOnlyNotice> : null}

      {claim.customerSlotRequired ? <ReadOnlyNotice>Quản lý đã chấp nhận lý do của bạn. Đang chờ khách chọn buổi hẹn mới.</ReadOnlyNotice> : null}

      {claim.noShowFlaggedAt ? <ReadOnlyNotice tone="warning">Hệ thống ghi nhận bạn chưa đến kiểm tra đúng hạn. Quản lý dịch vụ sẽ xét lý do.</ReadOnlyNotice> : null}

      {claim.outcomeCode === 'unfixed' ? <ReadOnlyNotice tone="warning">Không khắc phục được trong hạn: tiền đã hoàn cho khách và trừ vào ví của bạn.</ReadOnlyNotice> : null}

      {!isDetail ? <>
      {task === 'TW02' ? descriptionCard : null}

      {task === 'TW02' ? <Card title="Nhận yêu cầu bảo hành">
        {claim.preferredSlot ? (() => {
          const slotKey = claim.preferredSlot;
          const timeText = SLOT_LABELS[slotKey] ?? '';
          const dateText = claim.preferredDate ? formatDayKey(claim.preferredDate) : '';
          const periodLabel = SLOT_PERIOD_LABEL[slotKey];
          return (
            <>
              <View style={ui.appointmentBox} accessible accessibilityLabel={`Khách đã chọn ${periodLabel ? `${periodLabel}, ` : ''}${timeText}${dateText ? `, ngày ${dateText}` : ''}`}>
                <View style={ui.appointmentHeader}>
                  <View style={ui.appointmentIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <CalendarClock size={18} strokeWidth={1.75} color={colors.primaryStrong} />
                  </View>
                  <Text style={ui.appointmentEyebrow}>Lịch hẹn khách đã chọn</Text>
                  {periodLabel ? (
                    <View style={ui.appointmentPeriodPill}>
                      <PillText style={ui.appointmentPeriodText}>{periodLabel}</PillText>
                    </View>
                  ) : null}
                </View>
                <View style={ui.appointmentGrid}>
                  <View style={ui.appointmentCell}>
                    <Text style={ui.appointmentLabel}>Khung giờ</Text>
                    <Text style={[ui.appointmentValue, { color: colors.primaryStrong }]}>{timeText || chosenSessionLabel(claim)}</Text>
                  </View>
                  {dateText ? (
                    <>
                      <View style={ui.appointmentDivider} />
                      <View style={ui.appointmentCell}>
                        <Text style={ui.appointmentLabel}>Ngày hẹn</Text>
                        <Text style={ui.appointmentValue}>{dateText}</Text>
                      </View>
                    </>
                  ) : null}
                </View>
              </View>
              <Text style={ui.appointmentNote}>Sau khi nhận yêu cầu, bạn có thể liên hệ khách nếu cần dời lịch.</Text>
            </>
          );
        })() : claim.customerSlotRequired ? (
          <ReadOnlyNotice>Khách sẽ chọn buổi hẹn mới theo lịch của bạn. Bạn chưa cần chọn ngày.</ReadOnlyNotice>
        ) : (
          <>
            <ReadOnlyNotice>Chọn ngày và buổi kiểm tra đã hẹn với khách trước khi nhận yêu cầu.</ReadOnlyNotice>
            <SlotPicker value={slot} onChange={setSlot} onSummaryChange={setSlotSummary} disabled={locked} />
          </>
        )}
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
        <ReadOnlyNotice>Chỉ đổi lịch khi khách bận. Nếu chính bạn không đến được, hãy dùng nút Báo không đến được để quản lý xem lý do, đừng tự dời buổi hẹn.</ReadOnlyNotice>
        <SlotPicker value={slot} onChange={setSlot} disabled={locked || moving} />
        <Pressable accessibilityRole="button" accessibilityLabel="Đổi lịch kiểm tra" disabled={locked || moving || !slot} onPress={() => void reschedule()} style={[ui.primaryOutlineBtn, { opacity: locked || moving || !slot ? 0.5 : 1 }]}>
          <CalendarClock size={16} strokeWidth={1.75} color={colors.primaryStrong} />
          <PillText style={ui.primaryOutlineBtnText}>{moving ? 'Đang đổi…' : 'Đổi lịch và báo khách'}</PillText>
        </Pressable>
        {moveError ? <ReadOnlyNotice tone="error">{moveError}</ReadOnlyNotice> : null}
      </Card> : null}

      {proofRequired && (task === 'TW03c' || task === 'TW04') && !showSeal ? (
        <Card
          title="Ảnh hiện trường trước kiểm tra"
          right={
            <View style={ui.countPill}>
              <PillText style={ui.countPillText}>
                {evidences.filter(e => e.type === 'before').length || proof?.beforeCount || 0} ảnh
              </PillText>
            </View>
          }
        >
          {task === 'TW03c' && !drafts.before.assets.length ? <ReadOnlyNotice>Chụp tối thiểu 1 ảnh hiện trường trước khi kết luận.</ReadOnlyNotice> : null}
          <ProofEvidenceGallery items={evidences.filter(e => e.type === 'before')} label="Ảnh trước kiểm tra" disabled={locked} onDelete={id => void removeProofEvidence(id)} onPressPhoto={openZoom} />
          {renderProofDraft('before', 'Ảnh trước kiểm tra vừa chụp')}
          {task === 'TW04' && !drafts.before.assets.length ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Chụp thêm ảnh trước kiểm tra" disabled={locked} onPress={() => void takeProofPhoto('before')} style={[ui.primaryOutlineBtn, { opacity: locked ? 0.5 : 1 }]}>
              <Camera size={16} strokeWidth={1.75} color={colors.primaryStrong} />
              <PillText style={ui.primaryOutlineBtnText}>{proofBusy ? 'Đang tải ảnh…' : 'Chụp thêm ảnh hiện trường'}</PillText>
            </Pressable>
          ) : null}
        </Card>
      ) : null}

      {task === 'TW04' && !showSeal ? <Card title="Kết luận kiểm tra">
        {hasPartMismatch ? <ReadOnlyNotice tone="warning">Tem hoặc serial không khớp, gợi ý: Không bảo hành, lý do sửa chữa bên thứ ba</ReadOnlyNotice> : null}
        <Text style={{ ...choiceText, fontWeight: '600' }}>Kết luận của bạn là gì?</Text>
        {(['covered', 'not_covered'] as const).map(value => {
          const selected = decision === value;
          const blocked = value === 'covered' && coveredLocked;
          return (
            <Pressable
              key={value}
              disabled={locked || blocked}
              accessibilityRole="radio"
              accessibilityState={{ disabled: locked || blocked, checked: selected }}
              onPress={() => pickResult(value)}
              style={[choice, ui.radioRow, selected && ui.radioRowSelected, blocked && { opacity: 0.5 }]}
            >
              {selected ? <CircleDot size={18} strokeWidth={2} color={colors.primaryStrong} /> : <Circle size={18} strokeWidth={1.75} color={colors.muted} />}
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[choiceText, { fontWeight: selected ? '700' : '600', color: selected ? colors.primaryStrong : colors.text }]}>{DECISION_CHOICE[value].title}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>{DECISION_CHOICE[value].hint}</Text>
              </View>
            </Pressable>
          );
        })}
        {coveredLocked ? <View testID="warranty-covered-locked"><ReadOnlyNotice tone="warning">{COVERED_LOCKED_TEXT}</ReadOnlyNotice></View> : null}
        {decision === 'covered' && tickable ? <View testID="covered-lines" style={{ gap: 12 }}>
          <Text style={{ ...choiceText, fontWeight: '600' }}>Hạng mục nào bị lỗi? (chọn ít nhất 1)</Text>
          {useLines ? (
            <View style={{ gap: 6 }} testID="faulty-labor">
              <Text style={ui.coverageGroupTitle}>Công</Text>
              {tickList(warrantyLines.map(line => ({ id: line.id, name: line.name })), coveredIds, id => setCoveredIds(current => current.includes(id) ? current.filter(x => x !== id) : [...current, id]))}
              {lineItems.filter(i => i.kind === 'labor').map(i => <React.Fragment key={i.id}>{lineForm('labor', i.id, i.name, i.name)}</React.Fragment>)}
            </View>
          ) : null}
          {originalParts.length > 0 ? (
            <View style={{ gap: 6 }} testID="faulty-parts">
              <Text style={ui.coverageGroupTitle}>Linh kiện</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{(claim.handoverCount ?? 0) >= 1
                ? 'FixHome trả công và linh kiện thay thế cho bạn theo giá thật có hóa đơn; khoản này trừ vào ví thợ đã làm đơn gốc trước, phần thiếu FixHome bù. Linh kiện bị lỗi phải ghi hồ sơ linh kiện mới trước khi báo hoàn tất.'
                : 'Công thay lại và linh kiện thay thế do bạn chịu, không tính tiền khách. Lỗi do nhà sản xuất thì bạn tự liên hệ nơi bán, FixHome không chịu trách nhiệm. Linh kiện bị lỗi phải ghi hồ sơ linh kiện mới trước khi báo hoàn tất.'}</Text>
              {tickList(originalParts.map(p => ({ id: p.id, name: p.name, sub: [p.noSerial ? 'Không có serial' : p.serial ? `Serial ${p.serial}` : null, partWarrantyText(p)].filter(Boolean).join(' · ') || undefined })), faultyPartIds, id => setFaultyPartIds(current => current.includes(id) ? current.filter(x => x !== id) : [...current, id]))}
              {lineItems.filter(i => i.kind === 'part').map(i => <React.Fragment key={i.id}>{lineForm('part', i.id, i.name, i.name)}</React.Fragment>)}
            </View>
          ) : null}
        </View> : null}
        {decision === 'not_covered' ? <>
          <View style={{ gap: 6 }}>
            <Text style={ui.inputLabel}>Lý do không được bảo hành</Text>
            <Pressable
              testID="warranty-not-covered-reason-trigger"
              disabled={locked}
              accessibilityRole="button"
              accessibilityLabel={`Lý do không được bảo hành: ${reasonLabel[notCoveredReasonCode] || notCoveredReasonCode}`}
              onPress={() => { Keyboard.dismiss(); setReasonSheetOpen(true); }}
              style={({ pressed }) => [choice, ui.selectorRow, pressed && !locked && { opacity: 0.85 }, locked && { opacity: 0.6 }]}
            >
              <Text style={[choiceText, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>
                {reasonLabel[notCoveredReasonCode] || 'Chọn lý do'}
              </Text>
              <ChevronDown size={18} strokeWidth={1.75} color={colors.textSecondary} />
            </Pressable>
          </View>
          <View style={{ gap: 6 }} testID="not-covered-evidence">
            <ReadOnlyNotice>Bắt buộc có bằng chứng: chụp hoặc chọn ít nhất 1 ảnh cho lý do này.</ReadOnlyNotice>
            <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={urls => controller.registerUploadedPhotos(urls)} disabled={locked} />
          </View>
        </> : null}
        {noGeneral ? null : <View style={{ gap: 4 }}>
          <View style={ui.inputHeader}>
            <Text style={ui.inputLabel}>Mô tả phát hiện (tối thiểu 10 ký tự)</Text>
            <Text style={[ui.charCount, { color: findings.trim().length < 10 ? colors.textSecondary : colors.tone.success.text }]}>
              {findings.trim().length < 10 ? `${findings.trim().length}/10` : `${findings.trim().length} ký tự`}
            </Text>
          </View>
          <TextInput accessibilityLabel="Kết quả kiểm tra" placeholder="Mô tả chi tiết tình trạng kiểm tra được..." placeholderTextColor={colors.muted} value={findings} editable={!locked} onChangeText={setFindings} multiline maxLength={2000} style={[field, { minHeight: 100 }]} />
        </View>}
        {decision ? <ReadOnlyNotice>{decision === 'covered' ? 'Kết luận được duyệt tự động (yêu cầu gửi sau hạn bảo hành chờ quản lý duyệt).' : 'Quản lý dịch vụ sẽ xem kết luận rồi báo cho khách. Không có bảo hành miễn phí.'}</ReadOnlyNotice> : null}
      </Card> : null}

      {showSeal ? (
        <Card title="Kiểm tra linh kiện đã lắp">
          <View testID="warranty-part-checks-card" style={{ gap: 12 }}>
            {hasPartMismatch ? (
              <ReadOnlyNotice tone="warning">
                Tem hoặc serial không khớp, gợi ý: Không bảo hành, lý do sửa chữa bên thứ ba
              </ReadOnlyNotice>
            ) : null}
            {originalParts.map(part => {
              const draft = partChecksMap[part.id] ?? {};
              const installedPhoto = part.photos?.partInstalled?.[0]?.mediaUrl ?? null;
              return (
                <View key={part.id} testID={`warranty-part-check-${part.id}`} style={ui.partItemCard}>
                  <Text style={ui.cardHeading}>{part.name}</Text>
                  <Text style={ui.infoLineMuted}>
                    {`${part.brandModel ? `${part.brandModel} · ` : ''}SL ${part.quantity} · Serial gốc: ${part.noSerial ? 'Không có serial' : (part.serial || 'Chưa ghi')}`}
                  </Text>
                  {installedPhoto ? (
                    <PhotoRow urls={[installedPhoto]} name={`Ảnh lắp đặt ${part.name}`} onPressPhoto={openZoom} />
                  ) : null}
                  <Text style={ui.inputLabel}>Tình trạng tem</Text>
                  {(
                    [
                      { value: 'intact' as const, label: 'Còn nguyên' },
                      { value: 'broken' as const, label: 'Bị rách, bóc' },
                      { value: 'missing' as const, label: 'Không còn tem' },
                    ]
                  ).map(opt => {
                    const selected = draft.sealStatus === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        testID={`warranty-part-${part.id}-seal-${opt.value}`}
                        disabled={locked}
                        accessibilityRole="radio"
                        accessibilityLabel={`${part.name}: ${opt.label}`}
                        accessibilityState={{ disabled: locked, checked: selected }}
                        onPress={() => {
                          const next = { ...partChecksMap, [part.id]: { ...draft, sealStatus: opt.value } };
                          setPartChecksMap(next);
                          applyMismatchSuggestion(next);
                        }}
                        style={[choice, ui.radioRow, selected && ui.radioRowSelected]}
                      >
                        {selected ? <CircleDot size={18} strokeWidth={2} color={colors.primaryStrong} /> : <Circle size={18} strokeWidth={1.75} color={colors.muted} />}
                        <Text style={[choiceText, { flex: 1, fontWeight: selected ? '700' : '500', color: selected ? colors.primaryStrong : colors.text }]}>{opt.label}</Text>
                      </Pressable>
                    );
                  })}
                  {!part.noSerial ? (
                    <View style={{ gap: 4 }}>
                      <Text style={ui.inputLabel}>Serial đang thấy</Text>
                      <TextInput
                        testID={`warranty-part-${part.id}-observed-serial`}
                        accessibilityLabel={`Serial đang thấy của ${part.name}`}
                        editable={!locked}
                        value={draft.observedSerial ?? ''}
                        maxLength={120}
                        autoCapitalize="characters"
                        onChangeText={(observedSerial) => {
                          const next = { ...partChecksMap, [part.id]: { ...draft, observedSerial } };
                          setPartChecksMap(next);
                          applyMismatchSuggestion(next);
                        }}
                        placeholder="Nhập serial hiện tại trên linh kiện"
                        placeholderTextColor={colors.muted}
                        style={field}
                      />
                    </View>
                  ) : null}
                  {sealDrafts[part.id] ? (
                    <View style={ui.draftWrap} testID={`warranty-part-${part.id}-seal-draft`}>
                      <PhotoDraftGallery photos={[sealDrafts[part.id]]} index={0} onSelect={() => undefined} label={`Ảnh tem vừa chụp ${part.name}`} />
                      <View style={ui.draftActions}>
                        <Pressable accessibilityRole="button" accessibilityLabel={`Chụp lại tem ${part.name}`} disabled={locked} onPress={() => void takeSealPhoto(part.id)} style={[ui.draftAction, { opacity: locked ? 0.5 : 1 }]}>
                          <RotateCcw size={15} strokeWidth={1.75} color={colors.primaryStrong} />
                          <Text numberOfLines={1} style={ui.draftActionText}>Chụp lại</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" accessibilityLabel={`Hủy ảnh tem ${part.name}`} disabled={locked} onPress={() => dropSealPhoto(part.id)} style={[ui.draftAction, { opacity: locked ? 0.5 : 1 }]}>
                          <X size={15} strokeWidth={1.75} color={colors.textSecondary} />
                          <Text numberOfLines={1} style={[ui.draftActionText, { color: colors.textSecondary }]}>Hủy ảnh</Text>
                        </Pressable>
                      </View>
                      <Pressable testID={`warranty-part-${part.id}-send-seal`} accessibilityRole="button" accessibilityLabel={`Dùng ảnh tem cho ${part.name}`} disabled={locked} onPress={() => void sendSealPhoto(part.id)} style={[ui.draftSend, { opacity: locked ? 0.5 : 1 }]}>
                        <Text style={ui.draftSendText}>{proofBusy ? 'Đang gửi ảnh…' : 'Dùng ảnh này'}</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <>
                      {draft.previewUri ? (
                        <PhotoRow urls={[draft.previewUri]} name={`Ảnh tem hiện tại ${part.name}`} onPressPhoto={openZoom} />
                      ) : null}
                      <Pressable
                        testID={`warranty-part-${part.id}-capture-seal`}
                        accessibilityRole="button"
                        accessibilityLabel={`Chụp tem hiện tại cho ${part.name}`}
                        disabled={locked}
                        onPress={() => void takeSealPhoto(part.id)}
                        style={[ui.primaryOutlineBtn, { opacity: locked ? 0.5 : 1 }]}
                      >
                        <Camera size={16} strokeWidth={1.75} color={colors.primaryStrong} />
                        <PillText style={ui.primaryOutlineBtnText}>
                          {draft.photoRef ? 'Chụp lại tem hiện tại' : 'Chụp tem hiện tại'}
                        </PillText>
                      </Pressable>
                    </>
                  )}
                </View>
              );
            })}
          </View>
        </Card>
      ) : null}

      {task === 'TW05' ? <Card title="Báo hoàn tất bảo hành">
        {pendingFaulty.length > 0 ? <ReadOnlyNotice tone="warning">{`Hãy ghi linh kiện mới thay cho: ${pendingFaulty.map(p => p.name).join(', ')} (thẻ "Thay linh kiện" bên dưới).`}</ReadOnlyNotice> : null}
        <View style={ui.checklistBox}>
          {proofRequired ? (
            <View style={ui.checkRow}>
              {afterPhotoCount >= 1 ? <CheckCircle2 size={16} color={colors.tone.success.fg} /> : <Circle size={16} color={colors.muted} />}
              <Text style={[ui.checkText, afterPhotoCount >= 1 && { color: colors.tone.success.text }]}>Chụp ảnh sau bảo hành ({afterPhotoCount}/1)</Text>
            </View>
          ) : null}
          {doneLines.length ? <View style={ui.checkRow}>
            {!doneMissing ? <CheckCircle2 size={16} color={colors.tone.success.fg} /> : <Circle size={16} color={colors.muted} />}
            <Text style={[ui.checkText, !doneMissing && { color: colors.tone.success.text }]}>Ghi đã làm lại gì và chụp ảnh sau cho từng hạng mục công lỗi</Text>
          </View> : <View style={ui.checkRow}>
            {note.trim().length >= 10 ? <CheckCircle2 size={16} color={colors.tone.success.fg} /> : <Circle size={16} color={colors.muted} />}
            <Text style={[ui.checkText, note.trim().length >= 10 && { color: colors.tone.success.text }]}>Ghi chú hoàn tất tối thiểu 10 ký tự ({Math.min(note.trim().length, 10)}/10)</Text>
          </View>}
        </View>
        {doneLines.map(d => {
          const data = doneOf(d.id);
          return (
            <View key={d.id} testID={`line-done-${d.id}`} style={{ gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, backgroundColor: colors.surface }}>
              <Text style={{ ...choiceText, fontWeight: '700' }}>{d.name}</Text>
              <View style={ui.inputHeader}>
                <Text style={ui.inputLabel}>Đã làm lại gì (tối thiểu 5 ký tự)</Text>
                <Text style={[ui.charCount, { color: data.notes.trim().length < 5 ? colors.textSecondary : colors.tone.success.text }]}>{data.notes.trim().length}/5</Text>
              </View>
              <TextInput testID={`line-done-notes-${d.id}`} accessibilityLabel={`Đã làm lại ${d.name}`} placeholder="Việc đã làm cho hạng mục này..." placeholderTextColor={colors.muted} value={data.notes} editable={!locked} onChangeText={notes => setDoneData(cur => ({ ...cur, [d.id]: { ...doneOf(d.id), notes } }))} multiline maxLength={2000} style={[field, { minHeight: 72 }]} />
              <Text style={ui.inputLabel}>Ảnh sau bảo hành (1 đến 3 ảnh)</Text>
              <WarrantyPhotos urls={data.photos} max={3} onChange={ps => setDoneData(cur => ({ ...cur, [d.id]: { ...doneOf(d.id), photos: ps } }))} onUploaded={urls => controller.registerUploadedPhotos(urls)} disabled={locked} />
            </View>
          );
        })}
        {proofRequired ? <View testID="proof-after-block" style={{ gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, backgroundColor: colors.surface }}>
          <Text style={{ ...choiceText, fontWeight: '700' }}>Ảnh hiện trường sau bảo hành</Text>          <ProofEvidenceGallery items={evidences.filter(e => e.type === 'after')} label="Ảnh sau bảo hành" disabled={locked} onDelete={id => void removeProofEvidence(id)} onPressPhoto={openZoom} />
          {renderProofDraft('after', 'Ảnh sau bảo hành vừa chụp')}
          {!drafts.after.assets.length ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Chụp ảnh sau bảo hành" disabled={locked} onPress={() => void takeProofPhoto('after')} style={[ui.primaryOutlineBtn, { opacity: locked ? 0.5 : 1 }]}>
              <Camera size={16} strokeWidth={1.75} color={colors.primaryStrong} />
              <PillText style={ui.primaryOutlineBtnText}>{proofBusy ? 'Đang mở camera…' : afterPhotoCount >= 1 ? 'Chụp thêm ảnh sau bảo hành' : 'Chụp ảnh sau bảo hành'}</PillText>
            </Pressable>
          ) : null}
        </View> : <>
          <ReadOnlyNotice>Ảnh sau sửa (không bắt buộc).</ReadOnlyNotice>
          <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={urls => controller.registerUploadedPhotos(urls)} disabled={locked} />
        </>}
        {doneLines.length ? null : <View style={{ gap: 4 }}>
          <View style={ui.inputHeader}>
            <Text style={ui.inputLabel}>Ghi chú hoàn tất (tối thiểu 10 ký tự)</Text>
            <Text style={[ui.charCount, { color: note.trim().length < 10 ? colors.textSecondary : colors.tone.success.text }]}>
              {note.trim().length < 10 ? `${note.trim().length}/10` : `${note.trim().length} ký tự`}
            </Text>
          </View>
          <TextInput accessibilityLabel="Ghi chú hoàn tất bảo hành" placeholder="Đã làm gì, thay linh kiện nào..." placeholderTextColor={colors.muted} value={note} editable={!locked} onChangeText={setNote} multiline maxLength={2000} style={[field, { minHeight: 100 }]} />
        </View>}
      </Card> : null}
      </> : null}

      {['inspected', 'in_progress', 'awaiting_customer'].includes(claim.status) && replaceable.length > 0 ? (
        <Card title="Thay linh kiện">
          <WarrantyPartReplacementList claimId={claim.id} parts={replaceable} locked={locked} paid={(claim.handoverCount ?? 0) >= 1} onChanged={() => { void controller.refreshClaim(); }} />
        </Card>
      ) : null}

      {!isDetail && ['inspected', 'in_progress'].includes(claim.status) && !claim.unfixableReportedAt ? (
        <View style={panelStyles.wrap}>
          <View style={panelStyles.card}>
            <PanelRow testID="warranty-report-unfixable" Icon={Clock} label="Báo không khắc phục được" sub="Quản lý sẽ giao cho kỹ thuật viên khác" chevron onPress={() => { setUnavailableError(''); setUnfixableOpen(true); }} />
          </View>
        </View>
      ) : null}

      {!isDetail && ['submitted', 'accepted'].includes(claim.status) && !claim.unavailableReview && !claim.customerSlotRequired && claim.visit?.status !== 'checked_in' && !claim.visit?.proof?.enRouteAt ? (
        <View style={panelStyles.wrap}>
          <View style={panelStyles.card}>
            <PanelRow testID="warranty-report-unavailable" Icon={Clock} label="Báo không đến được" sub="Gửi lý do cho quản lý dịch vụ" chevron onPress={() => { setUnavailableError(''); setUnavailableOpen(true); }} />
          </View>
        </View>
      ) : null}

      {!isDetail && originalParts.length > 0 ? (
        <View style={panelStyles.wrap}>
          <View style={panelStyles.card}>
            <PanelRow testID="warranty-step-part-records-link" Icon={Package} label="Hồ sơ linh kiện" sub={`${originalParts.length} linh kiện đã lắp ở đơn gốc`} chevron onPress={() => navigation.navigate('WarrantyPartRecords', { claimId, role: 'technician' })} />
          </View>
        </View>
      ) : null}
      {!isDetail ? <WarrantyDetailsLink claim={claim} onOpen={() => navigation.navigate('TechnicianWarrantyDetail', { claimId })} /> : null}

      {isDetail ? <>
      {descriptionCard}
      {originalParts.length > 0 ? (
        <Pressable
          testID="warranty-part-records-link"
          accessibilityRole="button"
          accessibilityLabel={`Hồ sơ linh kiện của đơn, ${originalParts.length} linh kiện`}
          onPress={() => navigation.navigate('WarrantyPartRecords', { claimId, role: 'technician' })}
          style={({ pressed }) => [ui.partNavCard, pressed && { opacity: 0.78 }]}
        >
          <View style={ui.serviceTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Package size={18} strokeWidth={1.75} color={colors.primaryStrong} />
          </View>
          <View style={ui.heroCopy}>
            <Text style={ui.orderCodeText}>{`Hồ sơ linh kiện của đơn (${originalParts.length})`}</Text>
            <Text style={ui.heroSubMeta}>Xem ảnh và serial linh kiện đã lắp ở đơn gốc</Text>
          </View>
          <View style={ui.chevronBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ChevronRight size={16} strokeWidth={2} color={colors.textSecondary} />
          </View>
        </Pressable>
      ) : null}

      {claim.visit?.proposedResult ? <CollapsibleCard title="Kết luận bạn đã đề xuất" summary={inspectionResultLabel[claim.visit.proposedResult]} defaultOpen={task === 'TW06'}>
        <View style={ui.quoteStripe}>
          <Text style={{ ...choiceText, fontWeight: '700' }}>{inspectionResultLabel[claim.visit.proposedResult]}</Text>
          {claim.visit.findings ? <Text style={{ color: colors.textSecondary, lineHeight: 20, fontSize: 14, marginTop: 4 }}>{claim.visit.findings}</Text> : null}
          {claim.visit.faultyPartIds?.length ? (
            <Text style={{ color: colors.text, lineHeight: 20, fontSize: 14, marginTop: 4 }}>
              {`Linh kiện lỗi: ${claim.visit.faultyPartIds.map(id => [...originalParts, ...(claim.replacedPartRecords ?? [])].find(p => p.id === id)?.name ?? 'Linh kiện').join(', ')}`}
            </Text>
          ) : null}
        </View>
        {(claim.visit.lineFindings ?? []).map(f => (
          <View key={`${f.kind}:${f.id}`} style={{ gap: 4, marginTop: 6 }}>
            <Text style={{ ...choiceText, fontWeight: '700' }}>{`${f.kind === 'labor' ? 'Công' : 'Linh kiện'}: ${(f.kind === 'labor' ? warrantyLines.find(l => l.id === f.id)?.name : [...originalParts, ...(claim.replacedPartRecords ?? [])].find(p => p.id === f.id)?.name) ?? 'Hạng mục'}`}</Text>
            <Text style={{ color: colors.textSecondary, lineHeight: 20, fontSize: 14 }}>{f.reason}</Text>
            <PhotoRow urls={f.evidenceRefs} name="Ảnh bằng chứng" onPressPhoto={openZoom} />
          </View>
        ))}
        <PhotoRow urls={claim.visit.evidenceRefs} name="Ảnh kiểm tra" onPressPhoto={openZoom} />
      </CollapsibleCard> : null}

      {claim.visit?.reServiceNotes || claim.visit?.reServiceEvidenceRefs?.length ? <CollapsibleCard title="Bạn đã báo bảo hành xong" summary={claim.visit.completedAt ? vnDateTimeString(claim.visit.completedAt) : undefined} defaultOpen={task === 'TW06'}>
        {claim.visit.lineCompletions?.length ? claim.visit.lineCompletions.map(c => (
          <View key={c.id} style={{ gap: 4, marginBottom: 6 }}>
            <Text style={{ ...choiceText, fontWeight: '700' }}>{`Công: ${warrantyLines.find(l => l.id === c.id)?.name ?? 'Hạng mục công'}`}</Text>
            <View style={ui.quoteStripe}><Text style={ui.bodyText}>{c.notes}</Text></View>
            <PhotoRow urls={c.evidenceRefs} name="Ảnh sau bảo hành" onPressPhoto={openZoom} />
          </View>
        )) : claim.visit.reServiceNotes ? <View style={ui.quoteStripe}><Text style={ui.bodyText}>{claim.visit.reServiceNotes}</Text></View> : null}
        <PhotoRow urls={claim.visit.reServiceEvidenceRefs} name="Ảnh sau bảo hành" onPressPhoto={openZoom} />
        {claim.visit.completedAt ? <DetailRow label="Hoàn tất lúc" value={vnDateTimeString(claim.visit.completedAt)} /> : null}
      </CollapsibleCard> : null}

      {claim.customerResponse ? <Card title="Phản hồi của khách">
        <View style={ui.quoteStripe}>
          <Text style={ui.bodyText}>{claim.customerResponse === 'agreed' ? 'Khách đồng ý với kết quả.' : 'Khách phản đối kết quả. Quản lý dịch vụ sẽ xem xét.'}</Text>
        </View>
      </Card> : null}

      {claim.resolutionNotes && !isCustomerCancelledClaim(claim) ? <Card title="Phản hồi của quản lý dịch vụ">
        <View style={ui.quoteStripe}><Text style={ui.bodyText}>{claim.resolutionNotes}</Text></View>
      </Card> : null}

      {coverageGroups.length || claim.coverage ? (
        <CollapsibleCard title="Bảo hành của đơn này" summary={coverages.length ? `${coverages.length} hạng mục` : vnDateString(claim.coverage!.expiresAt)} defaultOpen={isDetail || task === 'TW06'}>
          {coverageGroups.length ? (
            <View style={ui.coverageGroups}>
              {coverageGroups.map(group => {
                const GroupIcon = group.key === 'labor' ? Wrench : group.key === 'parts' ? Package : ShieldCheck;
                return (
                  <View key={group.key} style={ui.coverageGroup}>
                    <View style={ui.coverageGroupHead}>
                      <GroupIcon size={13} strokeWidth={1.75} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                      <Text style={ui.coverageGroupTitle}>{group.title}</Text>
                    </View>
                    <View style={ui.coverageList}>
                      {group.rows.map(row => {
                        const statusTone = row.standing.active ? colors.tone.success : colors.tone.neutral;
                        return (
                          <View
                            key={row.item.id}
                            style={[
                              ui.coverageItemCard,
                              row.faulty && ui.coverageItemCardFaulty,
                            ]}
                          >
                            <View style={ui.coverageTitleRow}>
                              <View style={ui.coverageNameWrap}>
                                <Text style={ui.coverageItemName}>{row.name}</Text>
                                {row.faulty ? (
                                  <View style={ui.faultyPill}>
                                    <PillText style={ui.faultyPillText}>Bị lỗi</PillText>
                                  </View>
                                ) : null}
                              </View>
                              {row.item.warrantyDaysSnapshot ? (
                                <Text style={ui.daysPillText}>{`·  BH ${row.item.warrantyDaysSnapshot} ngày`}</Text>
                              ) : null}
                            </View>
                            <Text style={[ui.standingText, { color: statusTone.text }]}>
                              {row.standing.label}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </View>
          ) : claim.coverage ? <DetailRow label="Bảo hành đến" value={vnDateTimeString(claim.coverage.expiresAt)} /> : null}
        </CollapsibleCard>
      ) : null}

      {claim.visit?.checkedInAt || claim.outcomeCode ? <CollapsibleCard title="Thông tin" defaultOpen={task === 'TW06'}>
        {claim.visit?.checkedInAt ? <DetailRow label="Đã có mặt lúc" value={vnDateTimeString(claim.visit.checkedInAt)} /> : null}
        {claim.outcomeCode ? <DetailRow label="Kết quả xử lý" value={isCustomerCancelledClaim(claim) ? 'Khách đã hủy' : outcomeLabel[claim.outcomeCode]} /> : null}
        {claim.outcomeCode === 'unfixed' && claim.refundAmount ? <DetailRow label="Đã hoàn cho khách" value={formatVnd(claim.refundAmount)} /> : null}
      </CollapsibleCard> : null}
      </> : null}
    </>}
    {proofError ? <ReadOnlyNotice tone="error">{proofError}</ReadOnlyNotice> : null}
    {state.message ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
    {faceChallenge ? <FaceLivenessCamera challenge={faceChallenge.challenge ?? 'turn_left'} mode={faceChallenge.challenge ? 'both' : 'plain'} onDone={shot => void submitFaceCapture(shot)} onCancel={() => setFaceChallenge(null)} /> : null}
    {unfixableOpen ? <ReportUnavailableSheet
      visible
      unfixable
      busy={unavailableBusy}
      error={unavailableError}
      onClose={() => { if (!unavailableBusy) setUnfixableOpen(false); }}
      onSend={(_reason: UnavailableReason, text: string, proof: string[]) => {
        if (!claimId) return;
        setUnavailableBusy(true); setUnavailableError('');
        technicianWarrantyApi.reportUnfixable(claimId, text, proof)
          .then(() => { setUnfixableOpen(false); return controller.refreshClaim(); })
          .catch((error) => setUnavailableError(extractApiErrorMessage(error, 'Chưa gửi được báo cáo. Vui lòng thử lại.')))
          .finally(() => setUnavailableBusy(false));
      }}
    /> : null}
    {unavailableOpen ? <ReportUnavailableSheet
      visible
      busy={unavailableBusy}
      error={unavailableError}
      onClose={() => { if (!unavailableBusy) setUnavailableOpen(false); }}
      onSend={(reasonCode: UnavailableReason, text: string, proof: string[]) => {
        if (!claimId) return;
        setUnavailableBusy(true); setUnavailableError('');
        technicianWarrantyApi.reportUnavailable(claimId, reasonCode, text, proof)
          .then(() => { setUnavailableOpen(false); return controller.refreshClaim(); })
          .catch((error) => setUnavailableError(extractApiErrorMessage(error, 'Chưa gửi được lý do. Vui lòng thử lại.')))
          .finally(() => setUnavailableBusy(false));
      }}
    /> : null}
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

function Card({ title, right, children }: { title?: string; right?: React.ReactNode; children: React.ReactNode }) {
  const { colors } = useAppTheme();
  const ui = useMemo(() => getUi(colors), [colors]);
  if (!title) return <View style={ui.card}>{children}</View>;
  return (
    <View style={ui.sectionWrap}>
      <View style={ui.sectionHeaderRow}>
        <Text accessibilityRole="header" style={ui.sectionHeading}>{title}</Text>
        {right}
      </View>
      <View style={ui.card}>{children}</View>
    </View>
  );
}
function CollapsibleCard({ title, summary, defaultOpen = false, children }: { title: string; summary?: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const ui = useMemo(() => getUi(colors), [colors]);
  const [override, setOverride] = useState<{ defaultOpen: boolean; open: boolean } | null>(null);
  const open = override?.defaultOpen === defaultOpen ? override.open : defaultOpen;
  return (
    <View style={ui.sectionWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}${summary ? `, ${summary}` : ''}`}
        accessibilityState={{ expanded: open }}
        onPress={() => { animateAccordion(reduceMotion); setOverride({ defaultOpen, open: !open }); }}
        style={({ pressed }) => [ui.sectionCollapseHeader, pressed && { opacity: 0.72 }]}
      >
        <Text accessibilityRole="header" style={[ui.sectionHeading, { flex: 1 }]}>{title}</Text>
        {summary ? (
          <View style={ui.countPill}>
            <PillText style={ui.countPillText}>{summary}</PillText>
          </View>
        ) : null}
        <View style={[ui.chevronBox, { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
          {open ? <ChevronUp size={16} strokeWidth={2} color={colors.textSecondary} /> : <ChevronDown size={16} strokeWidth={2} color={colors.textSecondary} />}
        </View>
      </Pressable>
      {open ? <View style={ui.card}>{children}</View> : null}
    </View>
  );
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
  'en-route': 'Xác nhận bắt đầu di chuyển',
  'check-in': 'Xác nhận đã đến kiểm tra',
  propose: 'Xác nhận gửi kết quả kiểm tra',
  complete: 'Xác nhận hoàn tất bảo hành',
};
function ProofEvidenceGallery({ items, label, disabled, onDelete, onPressPhoto }: { items: WarrantyEvidenceItem[]; label: string; disabled: boolean; onDelete?: (id: string) => void; onPressPhoto?: (url: string, label: string) => void }) {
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
          {!disabled && onDelete ? <Pressable accessibilityRole="button" accessibilityLabel={`Xóa ${itemLabel}`} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} onPress={() => onDelete(item.id)} style={{ position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.error, alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2.2} color="#fff" /></Pressable> : null}
        </View>
      );
    })}
  </View>;
}
const reasonLabel: Record<string, string> = { busy: 'Đang bận', on_leave: 'Đang nghỉ', out_of_area: 'Ngoài khu vực', other: 'Lý do khác', customer_misuse: 'Sử dụng không đúng cách', normal_wear: 'Hao mòn thông thường', other_component: 'Linh kiện khác', not_workmanship_related: 'Không liên quan chất lượng sửa chữa', expired: 'Đã hết hạn', cannot_reproduce: 'Không tái hiện được sự cố', customer_unavailable: 'Không liên hệ được khách hàng', third_party_repair: 'Đã có người khác sửa', force_majeure: 'Thiên tai, cháy nổ, ngập', transport_damage: 'Hỏng do vận chuyển', part_defect: 'Linh kiện lỗi do nhà sản xuất (đã ghi hồ sơ)' };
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
const COVERED_LOCKED_TEXT = 'Đơn gốc không còn hạng mục công nào trong hạn bảo hành vào ngày khách gửi yêu cầu, nên hệ thống không nhận kết luận "Được bảo hành", kể cả khi lỗi ở linh kiện. Hãy chọn "Không được bảo hành" với lý do phù hợp, ví dụ "Đã hết hạn".';
const DECISION_CHOICE = {
  covered: { title: 'Được bảo hành', hint: 'Lỗi không do khách. Chọn công hoặc linh kiện bị lỗi bên dưới.' },
  not_covered: { title: 'Không được bảo hành', hint: 'Khách dùng sai, hao mòn... Chọn lý do và chụp ảnh bằng chứng.' },
} as const;

const getUi = (colors: ThemeColors) => StyleSheet.create({
  sectionWrap: { gap: spacing.sm },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionHeading: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  countPill: { minWidth: 24, height: 22, borderRadius: 999, paddingHorizontal: 8, backgroundColor: colors.divider, alignItems: 'center', justifyContent: 'center' },
  countPillText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.textSecondary },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
  loadingBox: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  cardHeading: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  stepperCard: { gap: 8, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  stepperTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.primarySoft },
  stepBadgeText: { color: colors.primaryStrong, fontSize: 11, fontWeight: '700', lineHeight: 16 },
  stepperTitle: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  chevronBox: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  stepBars: { flexDirection: 'row', gap: 4 },
  stepBar: { flex: 1, height: 5, borderRadius: 4 },
  stepList: { marginTop: 4, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider, gap: 4 },
  stepListRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  badgeGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 10, minHeight: 26, justifyContent: 'center' },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  serviceTile: { width: 38, height: 38, borderRadius: 10, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { fontSize: 17, lineHeight: 22, fontWeight: '700', color: colors.text },
  timeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroSubMeta: { fontSize: 12, lineHeight: 17, color: colors.textSecondary },
  heroInfoBox: { backgroundColor: colors.background, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 10, gap: 7 },
  infoLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  infoLineIcon: { marginTop: 2 },
  infoLineStrong: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '700', color: colors.text },
  infoLineMuted: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.textSecondary },
  scheduleHighlight: { paddingTop: 7, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  contactRow: { flexDirection: 'row', gap: spacing.sm },
  contactBtn: { flex: 1, minHeight: 42, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12 },
  contactBtnPrimary: { borderColor: colors.primaryTint, backgroundColor: colors.primarySoft },
  contactBtnText: { fontSize: 14, fontWeight: '700', color: colors.text },
  orderLinkRow: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  partNavCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
  },
  orderCodeText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.text },
  orderPillText: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  coverageGroups: { gap: 12 },
  coverageGroup: { gap: 8 },
  coverageGroupHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  coverageGroupTitle: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.2, color: colors.textSecondary },
  coverageList: { gap: 8 },
  coverageItemCard: { backgroundColor: colors.background, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 12, gap: 4 },
  coverageItemCardFaulty: { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint, borderWidth: 1 },
  coverageTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  coverageNameWrap: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  coverageItemName: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text, flexShrink: 1 },
  faultyPill: { backgroundColor: colors.primaryTint, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  faultyPillText: { fontSize: 11, lineHeight: 14, fontWeight: '700', color: colors.primaryStrong },
  daysPillText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  standingText: { fontSize: 12, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1 },
  quoteStripe: { borderLeftWidth: 3, borderLeftColor: colors.primaryTint, paddingLeft: 12, paddingVertical: 2 },
  confirmSummaryBox: { backgroundColor: colors.background, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryTint, padding: 12, gap: 4 },
  confirmOpLabel: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.primaryStrong },
  confirmDetailText: { fontSize: 13, lineHeight: 19, color: colors.text },
  appointmentBox: { backgroundColor: colors.primarySoft, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryTint, padding: 12, gap: 10 },
  appointmentHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  appointmentIconTile: { width: 30, height: 30, borderRadius: 8, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  appointmentEyebrow: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.textSecondary },
  appointmentPeriodPill: { backgroundColor: colors.surface, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.primaryTint, paddingHorizontal: 8, paddingVertical: 3 },
  appointmentPeriodText: { fontSize: 11, lineHeight: 14, fontWeight: '700', color: colors.primaryStrong },
  appointmentGrid: { flexDirection: 'row', alignItems: 'stretch', backgroundColor: colors.surface, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.primaryTint, paddingVertical: 10 },
  appointmentCell: { flex: 1, paddingHorizontal: 12, gap: 2 },
  appointmentDivider: { width: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  appointmentLabel: { fontSize: 11, lineHeight: 15, fontWeight: '600', color: colors.textSecondary },
  appointmentValue: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  appointmentNote: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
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
  draftWrap: { gap: 10 },
  draftTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.textSecondary },
  draftActions: { flexDirection: 'row', gap: 8 },
  draftAction: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  draftActionText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.primaryStrong, textAlign: 'center' },
  draftSend: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primaryStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  draftSendText: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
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
  sectionCollapseHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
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
