import BookingActionBar from '../../components/BookingActionBar';
import { sessionLabel } from '../../utils/booking-session';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { List, MapPin } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { bookingsApi, type BookingItem, type CandidateEmptyReason, type TechnicianCandidate } from '../../api/bookings.api';
import { matchingEmptyView } from './customer-matching-empty';
import { visitGroupsApi } from '../../api/visit-groups.api';

import { ordersApi, type ServiceOrderItem } from '../../api/orders.api';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { CUSTOMER_UI_ARTWORK } from '../../constants/customer-artwork';
import { useAuthStore } from '../../store';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { UserRole, type RootStackParamList } from '../../types';
import { canChooseTechnicians, mayRequestLinkedReplacement, orderedCandidateIds, toggleCandidate } from '../../utils/booking-candidate-selection';
import {
  MatchingTechnicianCard,
  MatchingTechnicianDetailSheet,
  MatchingTechnicianSkeleton,
} from './MatchingTechnicianPresentation';
import {
  classifyLinkedShortlistPostError,
  hasPositiveNewInvitations,
  invitationIds,
  isVisibleBookingOwner,
  validateLinkedReselectPrePost,
  type LinkedReselectPrePostSnapshot,
} from './customer-linked-reselect';
import {
  clearLinkedReselectAttempt,
  readLinkedReselectAttempt,
  saveLinkedReselectAttemptBeforePost,
  type LinkedReselectAttempt,
} from './customer-linked-reselect-attempt';
import {
  candidateAvailabilityState,
  classifyInitialShortlistPostError,
  clearInitialShortlistAttempt,
  readInitialShortlistAttempt,
  saveInitialShortlistAttemptBeforePost,
  verifiedLinkedOrderId,
  type InitialShortlistAttempt,
} from './customer-initial-shortlist-attempt';
import { vnDateTimeString } from '../../utils/vn-time';
import CustomerMatchingAcceptedScene from './CustomerMatchingAcceptedScene';
import BackButton from '../../components/BackButton';
import CustomerMatchingRadar from './CustomerMatchingRadar';
import { canShowCustomerMatchingRadar } from './customer-matching-radar-state';
import PillText from '../../components/PillText';
// A multi-device visit lists candidates and takes the shortlist on the visit; its lead booking carries everything else.
const readCandidates = (bookingId: string, visitGroupId?: string, onEmptyReason?: (reason: CandidateEmptyReason | null) => void, onCustomerLocation?: (location: { lat: number; lng: number } | null) => void) =>
  visitGroupId ? visitGroupsApi.getCandidates(visitGroupId, onEmptyReason) : bookingsApi.getCandidates(bookingId, onEmptyReason, onCustomerLocation);
const postShortlist = (bookingId: string, visitGroupId: string | undefined, ids: Parameters<typeof bookingsApi.sendShortlist>[1]) =>
  visitGroupId ? visitGroupsApi.sendShortlist(visitGroupId, ids) : bookingsApi.sendShortlist(bookingId, ids);

// The map (MapLibre) is loaded only when the customer opens it, so the list screen never pays for it.
function NearbyTechniciansMapLazy(props: { candidates: TechnicianCandidate[]; customerLocation: { lat: number; lng: number } | null; selectedIds: string[]; onPick: (userId: string) => void; onOpenDetails: (candidate: TechnicianCandidate) => void; fill?: boolean }) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Map = (require('./NearbyTechniciansMap') as typeof import('./NearbyTechniciansMap')).default;
  return <Map {...props} />;
}

type MatchingRoute = RouteProp<RootStackParamList, 'CustomerMatching'>;
type CandidateDetailTarget = { bookingId: string; ownerId: string; candidateUserId: string };

function matchingSessionKey(
  bookingId: string,
  userId: string | null | undefined,
  role: string | null | undefined,
  sessionGeneration: number,
): string {
  return `${bookingId}::${userId ?? ''}::${role ?? ''}::${sessionGeneration}`;
}

function isTransientMatchingReadFailure(problem: unknown): boolean {
  if (!problem || typeof problem !== 'object') return false;
  const failure = problem as {
    code?: unknown;
    request?: unknown;
    response?: { status?: unknown } | null;
  };
  if (failure.response) {
    const status = failure.response.status;
    return typeof status === 'number'
      && (status === 408 || status === 425 || status === 429 || status >= 500);
  }
  return failure.request != null
    || ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(String(failure.code));
}

function describeBooking(booking: BookingItem): string {
  if (booking.serviceOrderId && booking.status === 'CLOSED') return 'Lượt mời trước đã kết thúc. Thử yêu cầu chọn kỹ thuật viên mới; hệ thống kiểm tra trước khi gửi.';
  if (booking.serviceOrderId && booking.status === 'MATCHING') return 'Đang tìm kỹ thuật viên thay thế; đơn vẫn chờ kỹ thuật viên phản hồi lời mời còn lại.';
  if (booking.serviceOrderId && booking.status === 'MATCHED') return 'Đã ghép kỹ thuật viên. Xem đơn sửa chữa liên kết để theo dõi trạng thái thực hiện.';
  if (booking.status === 'MATCHED') return 'Đã có kỹ thuật viên nhận lời mời. Đang kiểm tra liên kết đơn sửa chữa.';
  if (booking.status === 'MATCHING') {
    const pending = (booking.invitations ?? []).find((invitation) => invitation.status === 'PENDING');
    return pending
      ? `Đang chờ phản hồi từ kỹ thuật viên ưu tiên số ${pending.priorityOrder}. Kỹ thuật viên dự phòng chỉ được mời khi người trước từ chối hoặc hết hạn.`
      : 'Đang xử lý lời mời kỹ thuật viên.';
  }
  if (booking.status === 'CANCELLED') return 'Yêu cầu đặt lịch này đã bị hủy.';
  if (booking.status === 'CLOSED') return 'Vòng tìm kỹ thuật viên trước đã kết thúc. Kiểm tra lịch hẹn trước khi chọn lại.';
  return 'Yêu cầu đã được ghi nhận. Bạn có thể chọn 1 hoặc 2 kỹ thuật viên theo thứ tự ưu tiên.';
}

function bookingStatusLabel(status: string): string {
  switch (String(status).toUpperCase()) {
    case 'SUBMITTED': return 'Đã gửi yêu cầu';
    case 'MATCHING': return 'Đang tìm kỹ thuật viên';
    case 'MATCHED': return 'Đã ghép kỹ thuật viên';
    case 'CONFIRMED': return 'Đã xác nhận';
    case 'CLOSED': return 'Chưa có thợ nhận';
    case 'CANCELLED': return 'Đã hủy';
    default: return 'Đang xử lý yêu cầu';
  }
}

export default function CustomerMatchingScreen() {
  const { colors } = useAppTheme();
  const route = useRoute<MatchingRoute>();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const isFocused = useIsFocused();
  const [isForeground, setIsForeground] = useState(AppState.currentState === 'active');
  const bookingId = route.params.bookingId;
  const visitGroupId = route.params.visitGroupId;
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const role = useAuthStore((state) => state.user?.role);
  const userId = useAuthStore((state) => state.user?.id);
  const sessionGeneration = useAuthStore((state) => state.sessionGeneration);
  const [booking, setBooking] = useState<BookingItem | null>(null);
  const [linkedOrder, setLinkedOrder] = useState<ServiceOrderItem | null>(null);
  const [candidates, setCandidates] = useState<TechnicianCandidate[]>([]);
  // Cards appear 5 at a time; the rest load when the customer scrolls down (the list itself is read once).
  const [shownCount, setShownCount] = useState(5);
  const [emptyReason, setEmptyReason] = useState<CandidateEmptyReason | null>(null);
  // PO 14/12/2026: "technicians near you" map, closed until the customer opens it.
  const [customerLocation, setCustomerLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [techNames, setTechNames] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sentConfirmed, setSentConfirmed] = useState(false);
  const [uncertainSend, setUncertainSend] = useState(false);
  const [attemptLocked, setAttemptLocked] = useState(false);
  const [rejectedDefinitive, setRejectedDefinitive] = useState(false);
  const [detailTarget, setDetailTarget] = useState<CandidateDetailTarget | null>(null);
  const [loadedContextKey, setLoadedContextKey] = useState('');
  const sendingRef = useRef(false);
  // A shortlist POST is never repeated because a timeout may follow a successful write.
  const shortlistRequestLockedRef = useRef(false);
  const uncertainSendRef = useRef(false);
  const rejectedDefinitiveRef = useRef(false);
  const baselineInvitationIdsRef = useRef<string[]>([]);
  const sessionKeyRef = useRef('');
  const loadedContextKeyRef = useRef('');
  const loadGeneration = useRef(0);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setIsForeground(state === 'active');
    });
    return () => subscription?.remove();
  }, []);

  const clearCandidateView = useCallback(() => {
    setEmptyReason(null);
    setCandidates([]);
    setSelected([]);
    setDetailTarget(null);
  }, []);

  const publishCandidates = useCallback((list: TechnicianCandidate[]) => {
    // Invited technicians can drop out of the candidate list later; keep their names for the invitation status card.
    setTechNames((previous) => {
      const next = { ...previous };
      for (const candidate of list) next[candidate.userId] = candidate.fullName;
      return next;
    });
    const available = list.filter((candidate) => candidate.isAvailable);
    const candidateIds = new Set(available.map((candidate) => candidate.userId));
    setCandidates(available);
    setSelected((previous) => previous.filter((candidateUserId) => candidateIds.has(candidateUserId)));
    setDetailTarget((current) => current && !candidateIds.has(current.candidateUserId) ? null : current);
  }, []);

  const loadCurrent = useCallback(async () => {
    // P1a: hook values drive effect identity (an A->B switch refires the load); live
    // store values are re-verified after every await because they may change mid-flight.
    const hookUserId = userId ?? null;
    const hookRole = role ?? null;
    const hookSessionGeneration = sessionGeneration;
    const liveUserId = useAuthStore.getState().user?.id ?? null;
    const liveRole = useAuthStore.getState().user?.role ?? null;
    const liveSessionGeneration = useAuthStore.getState().sessionGeneration;
    if (liveUserId !== hookUserId
      || liveRole !== hookRole
      || liveSessionGeneration !== hookSessionGeneration) return;
    const currentUserId = liveUserId;
    const currentRole = liveRole;
    const currentSessionGeneration = liveSessionGeneration;
    // Revisit/focus/auth/account/booking change invalidates stale GETs, selection and locks.
    const sessionKey = matchingSessionKey(
      bookingId,
      currentUserId,
      currentRole,
      currentSessionGeneration,
    );
    if (sessionKeyRef.current !== sessionKey) {
      sessionKeyRef.current = sessionKey;
      loadedContextKeyRef.current = '';
      setLoadedContextKey('');
      shortlistRequestLockedRef.current = false;
      sendingRef.current = false;
      uncertainSendRef.current = false;
      rejectedDefinitiveRef.current = false;
      baselineInvitationIdsRef.current = [];
      setUncertainSend(false);
      setSending(false);
      setSentConfirmed(false);
      setAttemptLocked(false);
      setRejectedDefinitive(false);
      setBooking(null);
      setLinkedOrder(null);
      clearCandidateView();
      setLoading(true);
      setRefreshing(false);
    }
    if (!isAuthenticated || role !== UserRole.CUSTOMER || !currentUserId) {
      // Logged out / wrong role: never keep the previous account's private state visible.
      shortlistRequestLockedRef.current = false;
      sendingRef.current = false;
      uncertainSendRef.current = false;
      rejectedDefinitiveRef.current = false;
      baselineInvitationIdsRef.current = [];
      loadedContextKeyRef.current = '';
      setLoadedContextKey('');
      setBooking(null);
      setLinkedOrder(null);
      clearCandidateView();
      setUncertainSend(false);
      setSending(false);
      setSentConfirmed(false);
      setAttemptLocked(false);
      setRejectedDefinitive(false);
      setError('');
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const generation = ++loadGeneration.current;
    // Every publish below requires the same session that started the load.
    const sessionAlive = () =>
      loadGeneration.current === generation
      && useAuthStore.getState().user?.id === currentUserId
      && useAuthStore.getState().user?.role === currentRole
      && useAuthStore.getState().sessionGeneration === currentSessionGeneration;
    const isOwnerBoundRefresh = loadedContextKeyRef.current === sessionKey;
    let ownerBoundSnapshotValidated = false;
    setLoading(!isOwnerBoundRefresh);
    setRefreshing(isOwnerBoundRefresh);
    setError('');
    if (!isOwnerBoundRefresh) {
      setLinkedOrder(null);
      setAttemptLocked(false);
    }
    try {
      const nextBooking = await bookingsApi.getBooking(bookingId);
      if (!sessionAlive()) return;
      if (nextBooking.id !== bookingId) throw new Error('Thông tin trả về không khớp yêu cầu.');
      // Owner binding including the unlinked flow; a missing customerId fails closed.
      if (nextBooking.customerId !== currentUserId) {
        loadedContextKeyRef.current = '';
        setLoadedContextKey('');
        setBooking(null);
        setLinkedOrder(null);
        clearCandidateView();
        setUncertainSend(false);
        setSentConfirmed(false);
        setAttemptLocked(false);
        setRejectedDefinitive(false);
        setError('Yêu cầu này không thuộc tài khoản đang đăng nhập. Hãy kiểm tra lại tài khoản.');
        return;
      }
      ownerBoundSnapshotValidated = true;
      setBooking(nextBooking);

      // K03: the FIRST shortlist uses its own durable owner+Booking marker.
      // It is deliberately separate from the existing linked-reselect marker.
      let initialAttempt: InitialShortlistAttempt | null = null;
      let initialAttemptBlocked = false;
      try {
        const initialRead = await readInitialShortlistAttempt(
          AsyncStorage,
          currentUserId,
          bookingId,
        );
        if (!sessionAlive()) return;
        if (initialRead.state === 'invalid') {
          initialAttemptBlocked = true;
          setAttemptLocked(true);
        } else if (initialRead.state === 'valid') {
          initialAttempt = initialRead.attempt;
          if (
            hasPositiveNewInvitations(
              initialAttempt.baselineInvitationIds,
              nextBooking.invitations,
            )
          ) {
            await clearInitialShortlistAttempt(
              AsyncStorage,
              currentUserId,
              bookingId,
            ).catch(() => undefined);
            if (!sessionAlive()) return;
            initialAttempt = null;
            setAttemptLocked(false);
            setSentConfirmed(true);
          }
        }
      } catch {
        if (!sessionAlive()) return;
        initialAttemptBlocked = true;
        setAttemptLocked(true);
        setError(
          'Chưa thể kiểm tra lượt mời trước đó. Không gửi lại để tránh trùng; hãy thử làm mới hoặc liên hệ hỗ trợ.',
        );
      }

      if (!nextBooking.serviceOrderId) {
        if (initialAttempt || initialAttemptBlocked) {
          setAttemptLocked(true);
          clearCandidateView();
          return;
        }

        if (
          uncertainSendRef.current &&
          hasPositiveNewInvitations(
            baselineInvitationIdsRef.current,
            nextBooking.invitations,
          )
        ) {
          uncertainSendRef.current = false;
          setUncertainSend(false);
          setSentConfirmed(true);
          clearCandidateView();
        }
        if (canChooseTechnicians(nextBooking) && !shortlistRequestLockedRef.current) {
          try {
            let reason: CandidateEmptyReason | null = null;
            let place: { lat: number; lng: number } | null = null;
            const list = await readCandidates(bookingId, visitGroupId, (value) => { reason = value; }, (value) => { place = value; });
            if (!sessionAlive()) return;
            publishCandidates(list);
            setEmptyReason(reason);
            setCustomerLocation(place);
          } catch (candidateError) {
            if (!sessionAlive()) return;
            if (!isTransientMatchingReadFailure(candidateError)) clearCandidateView();
            setError('Không thể tải danh sách kỹ thuật viên. Kiểm tra kết nối và thử lại.');
          }
        } else {
          clearCandidateView();
        }
        return;
      }
      // Linked flow: a tentative reselect CTA needs BOTH fresh owner-scoped GETs to agree.
      let nextOrder: ServiceOrderItem;
      try {
        nextOrder = await ordersApi.getOrder(nextBooking.serviceOrderId);
      } catch (orderError) {
        if (!sessionAlive()) return;
        const kind = classifyLinkedShortlistPostError(orderError);
        if (!isTransientMatchingReadFailure(orderError)) {
          setLinkedOrder(null);
          clearCandidateView();
        }
        setError(kind === 'denied'
          ? 'Không có quyền xem đơn sửa chữa liên kết. Hãy kiểm tra lại tài khoản và thử lại.'
          : 'Không thể tải đơn sửa chữa liên kết. Kiểm tra kết nối và thử lại.');
        return;
      }
      if (!sessionAlive()) return;
      if (nextOrder.id !== nextBooking.serviceOrderId || nextOrder.bookingId !== nextBooking.id) {
        setLinkedOrder(null);
        clearCandidateView();
        setError('Thông tin liên kết yêu cầu–đơn sửa chữa không khớp. Hãy làm mới hoặc liên hệ hỗ trợ.');
        return;
      }
      setLinkedOrder(nextOrder);

      // An exact authorized Booking <-> ServiceOrder crosswalk is decisive proof
      // that an initial shortlist produced the same Booking's real order.
      if (initialAttempt) {
        await clearInitialShortlistAttempt(
          AsyncStorage,
          currentUserId,
          bookingId,
        ).catch(() => undefined);
        if (!sessionAlive()) return;
        initialAttempt = null;
        setAttemptLocked(false);
        setSentConfirmed(true);
      }
      if (initialAttemptBlocked) {
        // Keep read-only order visibility, but fail closed for any new mutation.
        clearCandidateView();
        return;
      }

      // A persisted ambiguous-POST lock lifts only on positive new-invitation evidence.
      // P2: a corrupt/cross-scoped marker is LOCKED support state — never auto-cleared,
      // never overwritten, never treated as absent. Unreadable storage also locks.
      let markerAttempt: LinkedReselectAttempt | null = null;
      try {
        const markerRead = await readLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId);
        if (!sessionAlive()) return;
        if (markerRead.state === 'invalid') {
          setAttemptLocked(true);
          clearCandidateView();
          return;
        }
        if (markerRead.state === 'valid') markerAttempt = markerRead.attempt;
      } catch {
        if (!sessionAlive()) return;
        setAttemptLocked(true);
        clearCandidateView();
        setError('Chưa thể kiểm tra trạng thái yêu cầu trước đó. Không gửi lại để tránh trùng; hãy thử lại hoặc liên hệ hỗ trợ.');
        return;
      }
      if (markerAttempt) {
        if (hasPositiveNewInvitations(markerAttempt.baselineInvitationIds, nextBooking.invitations)) {
          await clearLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId).catch(() => undefined);
          if (!sessionAlive()) return;
          setAttemptLocked(false);
          setSentConfirmed(true);
        } else {
          setAttemptLocked(true);
          clearCandidateView();
          return;
        }
      }
      if (uncertainSendRef.current
        && hasPositiveNewInvitations(baselineInvitationIdsRef.current, nextBooking.invitations)) {
        uncertainSendRef.current = false;
        setUncertainSend(false);
        setSentConfirmed(true);
        clearCandidateView();
      }
      if (mayRequestLinkedReplacement(nextBooking, nextOrder, currentUserId)
        && !shortlistRequestLockedRef.current && !uncertainSendRef.current && !rejectedDefinitiveRef.current) {
        try {
          let reason: CandidateEmptyReason | null = null;
          let place: { lat: number; lng: number } | null = null;
          const list = await readCandidates(bookingId, visitGroupId, (value) => { reason = value; }, (value) => { place = value; });
          if (!sessionAlive()) return;
          publishCandidates(list);
          setEmptyReason(reason);
          setCustomerLocation(place);
        } catch (candidateError) {
          if (!sessionAlive()) return;
          // Denied/invalid reads fail closed; a transient refresh keeps last-good owner-bound data.
          if (!isTransientMatchingReadFailure(candidateError)) clearCandidateView();
          setError('Không thể tải danh sách kỹ thuật viên. Kiểm tra kết nối và thử lại.');
        }
      } else {
        clearCandidateView();
      }
    } catch (problem) {
      if (sessionAlive()) {
        const kind = classifyLinkedShortlistPostError(problem);
        const preserveLastGood = loadedContextKeyRef.current === sessionKey
          && isTransientMatchingReadFailure(problem);
        if (!preserveLastGood) {
          loadedContextKeyRef.current = '';
          setLoadedContextKey('');
          setBooking(null);
          setLinkedOrder(null);
          clearCandidateView();
        }
        setError(kind === 'denied'
          ? 'Phiên đăng nhập đã hết hạn hoặc không có quyền xem yêu cầu này. Hãy đăng nhập lại.'
          : 'Không thể tải trạng thái yêu cầu hoặc danh sách kỹ thuật viên. Kiểm tra kết nối và thử lại.');
      }
    } finally {
      if (sessionAlive()) {
        if (ownerBoundSnapshotValidated) {
          loadedContextKeyRef.current = sessionKey;
          setLoadedContextKey(sessionKey);
        }
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [bookingId, clearCandidateView, isAuthenticated, publishCandidates, role, sessionGeneration, userId, visitGroupId]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) void loadCurrent(); });
    return () => { active = false; loadGeneration.current += 1; };
  }, [loadCurrent]));

  // A technician accepting, declining or running out changes this booking: read it again, quietly (never while a send is in flight).
  useLiveRefresh(['booking:updated'], () => { if (!sendingRef.current) void loadCurrent(); },
    (event) => !event.payload.bookingId || event.payload.bookingId === bookingId, { pollMs: 30_000 });

  const linkedTentative = !!booking && !!linkedOrder && !!userId
    && mayRequestLinkedReplacement(booking, linkedOrder, userId);

  const choose = (candidateUserId: string) => {
    if (!booking || booking.id !== bookingId || sending || loading || refreshing || !!error
      || uncertainSend || sentConfirmed || attemptLocked || rejectedDefinitive
      || !candidates.some((candidate) => candidate.userId === candidateUserId)) return;
    const currentUserId = useAuthStore.getState().user?.id ?? null;
    // P1a: selection requires the CURRENT session to own the visible booking.
    if (!isVisibleBookingOwner(booking, currentUserId)) return;
    if (!canChooseTechnicians(booking)
      && !(linkedOrder && mayRequestLinkedReplacement(booking, linkedOrder, currentUserId))) return;
    Haptics.selectionAsync();
    setSelected((previous) => toggleCandidate(previous, candidateUserId));
  };

  const sendShortlist = async () => {
    const dispatchSession = useAuthStore.getState();
    const dispatchUserId = dispatchSession.user?.id ?? null;
    const dispatchSessionGeneration = dispatchSession.sessionGeneration;
    const isCurrentCustomerSession = () => {
      const currentSession = useAuthStore.getState();
      return currentSession.isAuthenticated
        && currentSession.user?.role === UserRole.CUSTOMER
        && currentSession.user?.id === dispatchUserId
        && currentSession.sessionGeneration === dispatchSessionGeneration;
    };
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (booking?.serviceOrderId && linkedOrder) {
      await sendLinkedReselect();
      return;
    }
    if (
      sendingRef.current ||
      shortlistRequestLockedRef.current ||
      loading ||
      refreshing ||
      !!error ||
      sentConfirmed ||
      uncertainSend ||
      attemptLocked ||
      !booking ||
      !canChooseTechnicians(booking)
    ) {
      return;
    }

    let orderedIds: ReturnType<typeof orderedCandidateIds>;
    try {
      orderedIds = orderedCandidateIds(selected);
      if (
        !orderedIds.every((id) =>
          candidates.some((candidate) => candidate.userId === id),
        )
      ) {
        throw new Error(
          'Kỹ thuật viên đã chọn không còn nằm trong danh sách hiện tại.',
        );
      }
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : 'Vui lòng chọn 1 hoặc 2 kỹ thuật viên.',
      );
      return;
    }

    if (!dispatchSession.isAuthenticated
      || dispatchSession.user?.role !== UserRole.CUSTOMER
      || !dispatchUserId
      || !isVisibleBookingOwner(booking, dispatchUserId)) {
      setError(
        'Tài khoản đăng nhập đã thay đổi. Hãy làm mới và kiểm tra lại trước khi gửi.',
      );
      return;
    }
    const baselineInvitationIds = invitationIds(booking.invitations);

    shortlistRequestLockedRef.current = true;
    sendingRef.current = true;
    setSending(true);
    setError('');

    let markerSaved = false;
    let postDispatched = false;
    try {
      try {
        await saveInitialShortlistAttemptBeforePost(AsyncStorage, {
          customerId: dispatchUserId,
          bookingId,
          baselineInvitationIds,
          selectedTechnicianUserIds: orderedIds,
        });
        markerSaved = true;
        if (!isCurrentCustomerSession()) return;
      } catch (saveError) {
        if (!isCurrentCustomerSession()) return;
        // Persistence failed before dispatch, so there is provably no POST to
        // reconcile. Release only the in-memory request lock and let a later
        // explicit user retry persist a fresh marker first.
        shortlistRequestLockedRef.current = false;
        setAttemptLocked(false);
        setError(
          saveError instanceof Error
            ? saveError.message
            : 'Chưa thể lưu trạng thái lượt mời. Chưa gửi yêu cầu; hãy thử lại sau.',
        );
        return;
      }

      // Re-read the same owned Booking immediately before dispatch. If anything
      // relevant drifted, no POST occurs and this attempt marker is safe to clear.
      let freshBooking: BookingItem;
      try {
        freshBooking = await bookingsApi.getBooking(bookingId);
      } catch {
        if (!isCurrentCustomerSession()) return;
        setError(
          'Chưa thể xác nhận trạng thái yêu cầu mới nhất. Chưa gửi lời mời; hãy làm mới rồi thử lại.',
        );
        return;
      }
      if (!isCurrentCustomerSession()) return;

      const freshInvitationIds = invitationIds(freshBooking.invitations);
      const sortedFreshInvitationIds = [...freshInvitationIds].sort();
      const sortedBaselineInvitationIds = [...baselineInvitationIds].sort();
      const sameInvitations =
        sortedFreshInvitationIds.length === sortedBaselineInvitationIds.length &&
        sortedFreshInvitationIds.every(
          (id, index) => id === sortedBaselineInvitationIds[index],
        );
      if (
        freshBooking.id !== bookingId ||
        freshBooking.customerId !== dispatchUserId ||
        freshBooking.serviceOrderId ||
        !canChooseTechnicians(freshBooking) ||
        !sameInvitations
      ) {
        if (!isCurrentCustomerSession()) return;
        setBooking(freshBooking);
        setSelected([]);
        setError(
          'Trạng thái yêu cầu vừa thay đổi. Chưa gửi lời mời; hãy kiểm tra trạng thái mới nhất.',
        );
        return;
      }

      if (!isCurrentCustomerSession()) return;
      postDispatched = true;
      try {
        await postShortlist(bookingId, visitGroupId, orderedIds);
      } catch (postError) {
        if (!isCurrentCustomerSession()) return;
        const kind = classifyInitialShortlistPostError(postError);

        if (kind === 'denied' || kind === 'definitive') {
          // Current Backend guards/transaction return these only with no
          // committed shortlist. Release this exact marker; never auto-resend.
          try {
            await clearInitialShortlistAttempt(
              AsyncStorage,
              dispatchUserId,
              bookingId,
            );
            if (!isCurrentCustomerSession()) return;
            markerSaved = false;
          } catch {
            if (!isCurrentCustomerSession()) return;
            setAttemptLocked(true);
          }
          if (!isCurrentCustomerSession()) return;
          shortlistRequestLockedRef.current = false;
          uncertainSendRef.current = false;
          setUncertainSend(false);
          setSelected([]);

          if (kind === 'denied') {
            setCandidates([]);
            setError(
              'Phiên đăng nhập không còn hợp lệ hoặc không có quyền gửi lời mời. Hãy đăng nhập lại.',
            );
            return;
          }

          try {
            const reconciled = await bookingsApi.getBooking(bookingId);
            if (!isCurrentCustomerSession()) return;
            if (
              reconciled.id === bookingId &&
              reconciled.customerId === dispatchUserId
            ) {
              setBooking(reconciled);
            }
          } catch {
            if (!isCurrentCustomerSession()) return;
            // The server rejection itself is decisive; GET is for fresh UX only.
          }
          if (!isCurrentCustomerSession()) return;
          const status = (
            postError as { response?: { status?: unknown } }
          )?.response?.status;
          setError(
            'Hệ thống đã từ chối lượt mời' +
              (typeof status === 'number' ? ' (mã ' + status + ')' : '') +
              '. Không tự gửi lại; hãy làm mới và chọn lại nếu trạng thái vẫn cho phép.',
          );
          return;
        }

        // Timeout/network/5xx is ambiguous: preserve the durable marker.
        uncertainSendRef.current = true;
        setUncertainSend(true);
        setAttemptLocked(true);
        setError(
          'Chưa xác định được kết quả gửi lời mời. Không gửi lại; đang giữ khóa an toàn và chỉ đối chiếu bằng trạng thái mới nhất.',
        );
        try {
          const reconciled = await bookingsApi.getBooking(bookingId);
          if (!isCurrentCustomerSession()) return;
          if (
            reconciled.id === bookingId &&
            reconciled.customerId === dispatchUserId
          ) {
            setBooking(reconciled);
            if (
              hasPositiveNewInvitations(
                baselineInvitationIds,
                reconciled.invitations,
              )
            ) {
              await clearInitialShortlistAttempt(
                AsyncStorage,
                dispatchUserId,
                bookingId,
              ).catch(() => undefined);
              if (!isCurrentCustomerSession()) return;
              markerSaved = false;
              uncertainSendRef.current = false;
              setUncertainSend(false);
              setAttemptLocked(false);
              setSentConfirmed(true);
              setSelected([]);
              setError('');
            }
          }
        } catch {
          if (!isCurrentCustomerSession()) return;
          // Keep the durable lock; absence of GET proof never means POST failed.
        }
        return;
      }

      // A 201 confirms invitation creation, not technician acceptance.
      if (!isCurrentCustomerSession()) return;
      await clearInitialShortlistAttempt(
        AsyncStorage,
        dispatchUserId,
        bookingId,
      ).catch(() => undefined);
      if (!isCurrentCustomerSession()) return;
      markerSaved = false;
      setAttemptLocked(false);
      setSentConfirmed(true);
      setSelected([]);
      try {
        const updated = await bookingsApi.getBooking(bookingId);
        if (!isCurrentCustomerSession()) return;
        if (
          updated.id === bookingId &&
          updated.customerId === dispatchUserId
        ) {
          setBooking(updated);
        }
      } catch {
        if (!isCurrentCustomerSession()) return;
        setError(
          'Lời mời đã được hệ thống xác nhận nhưng chưa tải được trạng thái mới. Hãy bấm làm mới.',
        );
      }
    } finally {
      if (markerSaved && !postDispatched && isCurrentCustomerSession()) {
        // Nothing was dispatched, so this exact marker is safe to remove.
        await clearInitialShortlistAttempt(
          AsyncStorage,
          dispatchUserId,
          bookingId,
        ).catch(() => undefined);
        if (isCurrentCustomerSession()) shortlistRequestLockedRef.current = false;
      }
      if (isCurrentCustomerSession()) {
        sendingRef.current = false;
        setSending(false);
      }
    }
  };

  const sendLinkedReselect = async () => {
    const dispatchSession = useAuthStore.getState();
    const currentUserId = dispatchSession.user?.id ?? null;
    const dispatchSessionGeneration = dispatchSession.sessionGeneration;
    const isCurrentCustomerSession = () => {
      const currentSession = useAuthStore.getState();
      return currentSession.isAuthenticated
        && currentSession.user?.role === UserRole.CUSTOMER
        && currentSession.user?.id === currentUserId
        && currentSession.sessionGeneration === dispatchSessionGeneration;
    };
    if (!dispatchSession.isAuthenticated || dispatchSession.user?.role !== UserRole.CUSTOMER) return;
    if (sendingRef.current || shortlistRequestLockedRef.current || loading || refreshing || !!error || sentConfirmed
      || uncertainSend || attemptLocked || rejectedDefinitive
      || !booking || !linkedOrder || !currentUserId) return;
    if (!mayRequestLinkedReplacement(booking, linkedOrder, currentUserId)) return;
    let orderedIds: ReturnType<typeof orderedCandidateIds>;
    try {
      orderedIds = orderedCandidateIds(selected);
      if (!orderedIds.every((id) => candidates.some((candidate) => candidate.userId === id))) {
        throw new Error('Kỹ thuật viên đã chọn không còn nằm trong danh sách hiện tại.');
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Vui lòng chọn 1 hoặc 2 kỹ thuật viên.');
      return;
    }
    const snapshot: LinkedReselectPrePostSnapshot = {
      bookingId: booking.id,
      serviceOrderId: linkedOrder.id,
      customerId: currentUserId,
      bookingStatus: booking.status,
      orderStatus: linkedOrder.status,
      preferredStartAt: booking.preferredStartAt,
      preferredEndAt: booking.preferredEndAt,
      invitationIds: invitationIds(booking.invitations),
      selectedIds: [...selected],
      candidateUserIds: candidates.map((candidate) => candidate.userId),
    };
    // Sync refs first so a rapid second tap cannot slip past while the marker persists.
    shortlistRequestLockedRef.current = true;
    sendingRef.current = true;
    setSending(true);
    setError('');
    let posted = false;
    let markerSaved = false;
    try {
      try {
        await saveLinkedReselectAttemptBeforePost(AsyncStorage, {
          customerId: currentUserId, bookingId, baselineInvitationIds: snapshot.invitationIds,
        });
        markerSaved = true;
        if (!isCurrentCustomerSession()) return;
      } catch (saveError) {
        if (!isCurrentCustomerSession()) return;
        // P2: an existing (valid or corrupt) lock or unreadable storage — fail closed,
        // lock the UI, and never dispatch. A refresh re-evaluates from durable state.
        setAttemptLocked(true);
        setError(saveError instanceof Error ? saveError.message : 'Chưa thể lưu trạng thái yêu cầu. Không gửi lời mời để tránh trùng; hãy thử lại.');
        return;
      }
      baselineInvitationIdsRef.current = [...snapshot.invitationIds];
      // Re-fetch the SAME Booking + original Order before exactly one POST; no auto retries.
      let freshBooking: BookingItem;
      let freshOrder: ServiceOrderItem;
      try {
        freshBooking = await bookingsApi.getBooking(bookingId);
        if (!isCurrentCustomerSession()) return;
        if (freshBooking.id !== bookingId) throw new Error('stale');
        freshOrder = await ordersApi.getOrder(snapshot.serviceOrderId);
        if (!isCurrentCustomerSession()) return;
      } catch {
        if (!isCurrentCustomerSession()) return;
        setError('Chưa thể xác nhận trạng thái mới nhất. Không gửi lại để tránh trùng; hãy làm mới yêu cầu hoặc liên hệ hỗ trợ.');
        return;
      }
      // P1a, directly before dispatch: the session that built the snapshot must still
      // own it. Publish nothing on identity change; the render gate hides stale content.
      if (!isCurrentCustomerSession() || currentUserId !== snapshot.customerId) return;
      // P1b: dispatch-time end-of-window is rechecked inside (now defaults to dispatch time).
      if (!validateLinkedReselectPrePost(
        snapshot, freshBooking, freshOrder, currentUserId, [...selected],
        candidates.map((candidate) => candidate.userId),
      )) {
        if (isCurrentCustomerSession()) {
          setBooking(freshBooking);
          setLinkedOrder(freshOrder);
        }
        if (isCurrentCustomerSession()) {
          setSelected([]);
          setError('Trạng thái yêu cầu hoặc đơn sửa chữa vừa thay đổi. Đã làm mới; hãy kiểm tra lại trước khi gửi.');
        }
        return;
      }
      // Only the Backend locked POST decides eligibility, assignment, and concurrency.
      if (!isCurrentCustomerSession()) return;
      posted = true;
      try {
        await postShortlist(bookingId, visitGroupId, orderedIds);
        if (!isCurrentCustomerSession()) return;
      } catch (postError) {
        if (!isCurrentCustomerSession()) return;
        const kind = classifyLinkedShortlistPostError(postError);
        if (kind === 'denied') {
          // Auth guards run before the Backend transaction, so nothing was written.
          await clearLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId).catch(() => undefined);
          if (!isCurrentCustomerSession()) return;
          setCandidates([]);
          setSelected([]);
          setError('Phiên đăng nhập đã hết hạn hoặc không có quyền gửi yêu cầu. Hãy đăng nhập lại.');
          return;
        }
        if (kind === 'definitive') {
          // The server answered: reconcile with a fresh owner GET, drop the stale draft.
          setSelected([]);
          rejectedDefinitiveRef.current = true;
          setRejectedDefinitive(true);
          try {
            const reconciled = await bookingsApi.getBooking(bookingId);
            if (!isCurrentCustomerSession()) return;
            if (reconciled.id === bookingId && reconciled.customerId === currentUserId) {
              setBooking(reconciled);
              await clearLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId).catch(() => undefined);
              if (!isCurrentCustomerSession()) return;
            }
          } catch {
            if (!isCurrentCustomerSession()) return;
            /* Keep the lock; the marker stays until a successful adjudicating GET. */
          }
          if (!isCurrentCustomerSession()) return;
          const status = (postError as { response?: { status?: unknown } })?.response?.status;
          setError(`Hệ thống đã kiểm tra và từ chối yêu cầu chọn lại theo trạng thái mới nhất${typeof status === 'number' ? ` (mã ${status})` : ''}. Không gửi lại; hãy làm mới để xem trạng thái hiện tại hoặc liên hệ hỗ trợ.`);
          return;
        }
        // Ambiguous: the POST may have committed. Keep the lock; only proof reconciles.
        uncertainSendRef.current = true;
        setUncertainSend(true);
        setError('Chưa xác định được kết quả gửi yêu cầu chọn lại. Không gửi lại để tránh trùng; hãy làm mới yêu cầu hoặc liên hệ hỗ trợ.');
        try {
          const reconciled = await bookingsApi.getBooking(bookingId);
          if (!isCurrentCustomerSession()) return;
          if (reconciled.id === bookingId && reconciled.customerId === currentUserId) {
            setBooking(reconciled);
            if (hasPositiveNewInvitations(snapshot.invitationIds, reconciled.invitations)) {
              await clearLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId).catch(() => undefined);
              if (!isCurrentCustomerSession()) return;
              uncertainSendRef.current = false;
              setUncertainSend(false);
              setSentConfirmed(true);
              setError('');
            }
          }
        } catch {
          if (!isCurrentCustomerSession()) return;
          /* Keep the ambiguous POST locked; no blind retry. */
        }
        return;
      }
      // Positive 201 confirms a new round only — never a technician acceptance.
      if (!isCurrentCustomerSession()) return;
      await clearLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId).catch(() => undefined);
      if (!isCurrentCustomerSession()) return;
      setSentConfirmed(true);
      setSelected([]);
      try {
        const updated = await bookingsApi.getBooking(bookingId);
        if (!isCurrentCustomerSession()) return;
        if (updated.id === bookingId) setBooking(updated);
      } catch {
        if (!isCurrentCustomerSession()) return;
        setError('Yêu cầu chọn lại đã được gửi nhưng chưa tải được trạng thái mới. Hãy bấm làm mới.');
      }
    } finally {
      if (markerSaved && !posted && isCurrentCustomerSession()) {
        // P2: only a marker saved by THIS attempt may be released here, and only
        // because nothing was dispatched. A failed clear keeps the safe direction.
        await clearLinkedReselectAttempt(AsyncStorage, currentUserId, bookingId).catch(() => undefined);
        if (isCurrentCustomerSession()) shortlistRequestLockedRef.current = false;
      }
      if (isCurrentCustomerSession()) {
        sendingRef.current = false;
        setSending(false);
      }
    }
  };

  const refresh = () => { if (!sending) void loadCurrent(); };
  // P1a hard render guard: private Booking content renders ONLY for the currently
  // signed-in owner, so an A->B switch can never flash A's card/candidates to B —
  // not even for one frame before the refired load clears state.
  const currentContextKey = matchingSessionKey(bookingId, userId, role, sessionGeneration);
  const ownsVisibleBooking = booking?.id === bookingId
    && loadedContextKey === currentContextKey
    && isVisibleBookingOwner(booking, userId);
  const waiting = ownsVisibleBooking && (booking?.status === 'MATCHING' || booking?.status === 'MATCHED'
    || (!!booking?.serviceOrderId && !linkedTentative) || sentConfirmed || uncertainSend
    || attemptLocked || rejectedDefinitive);
  const candidateFlowAvailable = ownsVisibleBooking && !!booking
    && (canChooseTechnicians(booking) || linkedTentative) && !waiting;
  const pickerActionsEnabled = candidateFlowAvailable && !loading && !refreshing && !error;
  const pickerVisible = candidateFlowAvailable;
  const radarActive = canShowCustomerMatchingRadar(booking, {
    authenticatedCustomer: isAuthenticated && role === UserRole.CUSTOMER,
    ownsBooking: ownsVisibleBooking,
    focused: isFocused,
    foreground: isForeground,
    loading,
    refreshing,
    hasError: Boolean(error),
    uncertainSend,
    attemptLocked,
    rejectedDefinitive,
  });
  const linkedMode = !!booking?.serviceOrderId;
  const candidateState = candidateAvailabilityState(candidates.length);
  const emptyView = matchingEmptyView(emptyReason, !!visitGroupId);
  // Detail goes back to the request; "rebook" opens a fresh form (same service and description) so the old request stays as it is.
  const openEmptyAction = (kind: 'detail' | 'rebook') => {
    if (!booking || booking.id !== bookingId) return;
    if (kind === 'detail') {
      if (visitGroupId) navigation.navigate('CustomerVisit', { visitGroupId });
      else navigation.navigate('CustomerBookingDetail', { bookingId: booking.id });
      return;
    }
    if (visitGroupId) navigation.navigate('CustomerVisitCreate');
    else navigation.navigate('CustomerBookingCreate', {
      prefill: { serviceId: booking.serviceId, description: (booking.description ?? '').slice(0, 1000) },
    });
  };
  const verifiedOrderId = verifiedLinkedOrderId(booking, linkedOrder, userId);
  // Presentation only: an invitation or a Booking never stands in for an accepted order.
  const acceptedHandoff = isAuthenticated && role === UserRole.CUSTOMER
    && ownsVisibleBooking && !!verifiedOrderId
    && booking?.status === 'MATCHED' && linkedOrder?.status === 'ACCEPTED'
    && !loading && !refreshing && !error;
  const detailCandidate = detailTarget
    && isAuthenticated
    && role === UserRole.CUSTOMER
    && ownsVisibleBooking
    && !waiting
    && detailTarget.bookingId === bookingId
    && detailTarget.bookingId === booking?.id
    && detailTarget.ownerId === userId
    ? candidates.find((candidate) => candidate.userId === detailTarget.candidateUserId) ?? null
    : null;
  const openDetails = (candidate: TechnicianCandidate) => {
    if (!userId || !ownsVisibleBooking || waiting || booking?.id !== bookingId
      || !candidates.some((item) => item.userId === candidate.userId)) return;
    setDetailTarget({ bookingId, ownerId: userId, candidateUserId: candidate.userId });
  };

  // Dedicated C08 scene only after BOTH owner-scoped Backend records agree.
  // It never creates an order, accepts an invitation, or changes Booking status.
  if (acceptedHandoff && verifiedOrderId && booking && linkedOrder) {
    return (
      <SafeAreaView style={[styles.page, { backgroundColor: colors.background }]}>
        <CustomerMatchingAcceptedScene
          booking={booking}
          order={linkedOrder}
          onBack={() => navigation.goBack()}
          onViewOrder={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: verifiedOrderId })}
          onHome={() => navigation.navigate('CustomerMain')}
          onRefresh={refresh}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={[styles.bar, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <BackButton />
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {acceptedHandoff ? 'Có người cùng bạn lo nhà.' : isAuthenticated && role === UserRole.CUSTOMER && waiting ? 'Trạng thái lời mời' : 'Chọn kỹ thuật viên'}
          </Text>
        </View>
        <View style={styles.barSpacer} />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: e }) => {
          if (e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 300) setShownCount((n) => n + 5);
        }}
      >
        {!isAuthenticated || role !== UserRole.CUSTOMER ? (
          <Text style={{ color: colors.error }}>Hãy đăng nhập bằng tài khoản khách hàng để xem yêu cầu này.</Text>
        ) : (
          <>
            {loading && !refreshing && candidates.length === 0 && !waiting && (
              <MatchingTechnicianSkeleton />
            )}
            {refreshing && ownsVisibleBooking && (
              <Text testID="matching-refresh-status" style={[styles.note, { color: colors.textSecondary }]}>
                Đang cập nhật trạng thái…
              </Text>
            )}
            {!!error && <Text accessibilityRole="alert" style={[styles.note, { color: colors.error }]}>{error}</Text>}
            {!!booking && ownsVisibleBooking && (
              <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                {acceptedHandoff ? (
                  <View testID="matching-accepted-handoff" style={styles.accepted}>
                    <View style={[styles.acceptedMark, { backgroundColor: colors.tone.success.bg }]}>
                      <Ionicons name="checkmark-circle-outline" size={56} color={colors.tone.success.text} />
                    </View>
                    <PillText style={[styles.statusPill, { backgroundColor: colors.tone.success.bg, color: colors.tone.success.text }]}>
                      Kỹ thuật viên đã nhận đơn
                    </PillText>
                    <Text style={[styles.serviceTitle, { color: colors.text }]}>{booking.serviceName || 'Yêu cầu dịch vụ'}</Text>
                    <Text style={[styles.note, { color: colors.textSecondary }]}>Đơn sửa chữa đã được xác nhận trên hệ thống.</Text>
                  </View>
                ) : (
                  <View style={styles.matchingVisual}>
                    {radarActive
                      ? <CustomerMatchingRadar active />
                      : <Image source={CUSTOMER_UI_ARTWORK.technicianMatch} style={{ width: 64, height: 64 }} resizeMode="contain" accessible={false} testID="matching-status-art" />}
                    <View style={styles.visualCopy}>
                      <PillText style={[styles.statusPill, { backgroundColor: colors.primarySoft, color: colors.primaryStrong }]}>
                        {booking.status === 'MATCHING' && booking.invitations?.some((invite) => invite.status === 'PENDING')
                          ? 'Đã gửi lời mời · Chờ phản hồi' : bookingStatusLabel(booking.status)}
                      </PillText>
                      <Text style={[styles.serviceTitle, { color: colors.text }]}>{booking.serviceName || 'Yêu cầu dịch vụ'}</Text>
                      {!!booking.preferredStartAt && Number.isFinite(Date.parse(booking.preferredStartAt)) && (
                        <View style={styles.infoRow}>
                          <Ionicons name="calendar-outline" size={16} color={colors.textSecondary} />
                          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                            {booking.bookingMode || booking.slot ? 'Buổi hẹn' : 'Giờ mong muốn'}: {booking.bookingMode || booking.slot
                              ? sessionLabel({ bookingMode: booking.bookingMode, slot: booking.slot, start: booking.preferredStartAt })
                              : vnDateTimeString(booking.preferredStartAt)}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                )}
                {route.params.released && (
                  <Text testID="released-choose-notice" accessibilityRole="alert" style={[styles.note, { color: colors.tone.warning.text }]}>
                    Thợ trước không kịp tới buổi hẹn. Bạn chọn thợ khác, giá và lịch hẹn giữ nguyên.
                  </Text>
                )}
                {route.params.rebooked === 'choose' && (
                  <Text testID="rebook-choose-notice" accessibilityRole="alert" style={[styles.note, { color: colors.tone.warning.text }]}>
                    Thợ cũ không rảnh buổi bạn chọn. Vui lòng chọn thợ khác cho yêu cầu mới.
                  </Text>
                )}
                <Text style={[styles.note, { color: colors.textSecondary }]}>{describeBooking(booking)}</Text>
                {verifiedOrderId && (
                  <View style={[styles.orderReference, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>ĐƠN SỬA CHỮA</Text>
                    <Text selectable style={[styles.heading, { color: colors.text }]}>{linkedOrder?.code || verifiedOrderId.slice(0, 8)}</Text>
                  </View>
                )}
              </View>
            )}
            {!!booking &&
              ownsVisibleBooking &&
              Array.isArray(booking.invitations) &&
              booking.invitations.length > 0 && (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
                    Trạng thái lời mời
                  </Text>
                  {[...booking.invitations]
                    .sort((a, b) => a.priorityOrder - b.priorityOrder)
                    .map((invitation) => {
                      const status = invitation.status;
                      const statusText =
                        status === 'PENDING'
                          ? 'Đang chờ phản hồi'
                          : status === 'STANDBY'
                            ? 'Dự phòng · chưa được mời'
                            : status === 'ACCEPTED'
                              ? 'Đã nhận'
                              : status === 'DECLINED'
                                ? 'Đã từ chối'
                                : status === 'EXPIRED'
                                  ? 'Đã hết hạn'
                                  : 'Đã kết thúc';
                      const tone = status === 'ACCEPTED' ? colors.tone.success
                        : status === 'DECLINED' || status === 'EXPIRED' ? colors.tone.warning
                          : status === 'PENDING' ? { bg: colors.primarySoft, text: colors.primaryStrong }
                            : null;
                      const expiresAt =
                        status === 'PENDING' && invitation.expiresAt
                          ? Date.parse(invitation.expiresAt)
                          : Number.NaN;
                      return (
                        <View key={invitation.id} style={[styles.invitationRow, { borderColor: colors.border }]}>
                          <View style={[styles.invitationRank, { backgroundColor: tone?.bg ?? colors.divider }]}>
                            <Text style={[styles.eyebrow, { color: tone?.text ?? colors.textSecondary }]}>#{invitation.priorityOrder}</Text>
                          </View>
                          <View style={styles.visualCopy}>
                          <Text style={[styles.invitationText, { color: tone?.text ?? colors.text }]}>
                            {(invitation.technicianId && techNames[invitation.technicianId]) || `Thợ ưu tiên ${invitation.priorityOrder}`}
                          </Text>
                          <Text style={[styles.note, { color: colors.textSecondary }]}>
                            Ưu tiên {invitation.priorityOrder}: {statusText}
                          </Text>
                          {Number.isFinite(expiresAt) && (
                            <Text style={[styles.note, { color: colors.textSecondary }]}>
                              Hết hạn dự kiến:{' '}
                              {vnDateTimeString(expiresAt)}
                            </Text>
                          )}
                          </View>
                        </View>
                      );
                    })}
                </View>
              )}
            {!!booking && loadedContextKey === currentContextKey && !ownsVisibleBooking && (
              <Text style={[styles.note, { color: colors.textSecondary }]}>Tài khoản hiện tại không sở hữu yêu cầu này. Hãy đăng nhập đúng tài khoản khách hàng.</Text>
            )}
            {pickerVisible && (
              <>
                <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
                  {linkedMode
                    ? 'Chọn kỹ thuật viên mới (' + selected.length + '/2)'
                    : 'Chọn theo thứ tự ưu tiên (' + selected.length + '/2)'}
                </Text>
                {!loading && !refreshing && !error && candidateState === 'none' && (
                  <View testID="matching-empty-none" style={styles.card}>
                    <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
                      {emptyView.title}
                    </Text>
                    <Text style={{ color: colors.textSecondary }}>
                      {emptyView.description}
                    </Text>
                    <Text style={[styles.note, { color: colors.textSecondary }]}>
                      Yêu cầu và lịch hẹn vẫn được giữ nguyên.
                    </Text>
                    {booking && booking.id === bookingId ? (
                      <>
                        <TouchableOpacity
                          testID="matching-empty-action"
                          accessibilityRole="button"
                          accessibilityLabel={emptyView.action}
                          style={[styles.secondaryAction, { borderColor: colors.primaryStrong }]}
                          onPress={() => openEmptyAction(emptyView.actionKind)}
                        >
                          <Text style={[styles.secondaryActionText, { color: colors.primaryStrong }]}>{emptyView.action}</Text>
                        </TouchableOpacity>
                        {emptyView.secondaryAction ? (
                          <TouchableOpacity
                            testID="matching-empty-secondary"
                            accessibilityRole="button"
                            accessibilityLabel={emptyView.secondaryAction}
                            style={styles.bookingDetailLink}
                            onPress={() => openEmptyAction('detail')}
                          >
                            <Text style={{ color: colors.primaryStrong, fontSize: 13, fontWeight: '600' }}>{emptyView.secondaryAction}</Text>
                          </TouchableOpacity>
                        ) : null}
                      </>
                    ) : null}
                  </View>
                )}
                {!loading && !refreshing && !error && candidateState === 'one' && (
                  <View testID="matching-empty-one" style={styles.card}>
                    <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
                      Có 1 kỹ thuật viên phù hợp
                    </Text>
                    <Text style={{ color: colors.textSecondary }}>
                      Bạn có thể chọn và gửi lời mời ngay.
                    </Text>
                  </View>
                )}
                {candidates.some((candidate) => !!candidate.approxLocation) ? (
                  <>
                    <View style={[styles.viewToggleRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      <Pressable
                        testID="matching-toggle-list"
                        accessibilityRole="button"
                        accessibilityState={{ selected: !showMap }}
                        onPress={() => setShowMap(false)}
                        style={({ pressed }) => [
                          styles.viewToggleBtn,
                          !showMap && { backgroundColor: colors.primarySoft },
                          pressed && styles.viewTogglePressed,
                        ]}
                      >
                        <List size={iconSize.sm} strokeWidth={iconStroke} color={!showMap ? colors.primaryStrong : colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                        <Text style={[styles.viewToggleText, { color: !showMap ? colors.primaryStrong : colors.textSecondary }]}>
                          Danh sách ({candidates.length})
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="matching-toggle-map"
                        accessibilityRole="button"
                        accessibilityState={{ selected: showMap }}
                        onPress={() => setShowMap(true)}
                        style={({ pressed }) => [
                          styles.viewToggleBtn,
                          showMap && { backgroundColor: colors.primarySoft },
                          pressed && styles.viewTogglePressed,
                        ]}
                      >
                        <MapPin size={iconSize.sm} strokeWidth={iconStroke} color={showMap ? colors.primaryStrong : colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                        <Text style={[styles.viewToggleText, { color: showMap ? colors.primaryStrong : colors.textSecondary }]}>
                          Bản đồ gần bạn
                        </Text>
                      </Pressable>
                    </View>
                    {/* A full-screen map: panning a map inside a scrolling page fights the page scroll on Android. */}
                    <Modal visible={showMap} animationType="slide" onRequestClose={() => setShowMap(false)}>
                      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background, padding: 12, gap: 8 }}>
                        <TouchableOpacity testID="matching-map-close" accessibilityRole="button" accessibilityLabel="Đóng bản đồ" onPress={() => setShowMap(false)} style={{ alignSelf: 'flex-end', padding: 8 }}>
                          <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Đóng</Text>
                        </TouchableOpacity>
                        {showMap ? <NearbyTechniciansMapLazy fill candidates={candidates} customerLocation={customerLocation} selectedIds={selected} onPick={choose} onOpenDetails={(candidate) => { setShowMap(false); openDetails(candidate); }} /> : null}
                      </SafeAreaView>
                    </Modal>
                  </>
                ) : null}
                {candidates.slice(0, shownCount).map((candidate) => {
                  const priority = selected.indexOf(candidate.userId) + 1;
                  return (
                    <MatchingTechnicianCard
                      key={candidate.userId}
                      candidate={candidate}
                      priority={priority}
                      selectionDisabled={!pickerActionsEnabled || sending || (selected.length === 2 && priority === 0)}
                      onOpenDetails={() => openDetails(candidate)}
                      onToggleSelection={() => choose(candidate.userId)}
                      entranceIndex={candidates.indexOf(candidate)}
                    />
                  );
                })}
                {candidates.length > shownCount && (
                  <TouchableOpacity testID="matching-show-more" accessibilityRole="button" onPress={() => setShownCount((n) => n + 5)}>
                    <Text style={{ color: colors.primary, fontWeight: '600', textAlign: 'center', paddingVertical: 12 }}>{`Xem thêm ${candidates.length - shownCount} thợ`}</Text>
                  </TouchableOpacity>
                )}

              </>
            )}
            {waiting && ownsVisibleBooking && (
              <>
                <TouchableOpacity
                  testID="matching-booking-detail"
                  accessibilityRole="button"
                  accessibilityLabel="Xem chi tiết yêu cầu"
                  disabled={loading || refreshing || sending || !!error}
                  accessibilityState={{ disabled: loading || refreshing || sending || !!error }}
                  style={styles.bookingDetailLink}
                  onPress={() => {
                    const session = useAuthStore.getState();
                    if (!ownsVisibleBooking || !booking || booking.id !== bookingId
                      || loading || refreshing || sending || error
                      || !session.isAuthenticated || session.user?.role !== UserRole.CUSTOMER
                      || session.user?.id !== booking.customerId
                      || matchingSessionKey(bookingId, session.user.id, session.user.role, session.sessionGeneration) !== currentContextKey) return;
                    navigation.navigate('CustomerBookingDetail', { bookingId: booking.id });
                  }}
                >
                  <Text style={{ color: colors.primaryStrong, fontSize: 13, fontWeight: '600' }}>Xem chi tiết yêu cầu</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.primaryStrong} />
                </TouchableOpacity>
                <View style={[styles.infoBox, { backgroundColor: colors.primarySoft }]}>
                  <Ionicons name="information-circle-outline" size={18} color={colors.primaryStrong} />
                  <Text style={[styles.infoBoxText, { color: colors.text }]}>
                    Rời màn hình không hủy lời mời.
                  </Text>
                </View>

              </>
            )}
            {ownsVisibleBooking && uncertainSend && <Text style={[styles.note, { color: colors.error }]}>Chưa thể xác nhận kết quả gửi. Không gửi lại khi chưa kiểm tra yêu cầu trên hệ thống.</Text>}
            {ownsVisibleBooking && attemptLocked && (
              <Text style={[styles.note, { color: colors.error }]}>
                Đã có một lượt mời đang chờ xác minh. Không gửi lại để tránh trùng; hãy làm mới
                yêu cầu. Chỉ bằng chứng từ hệ thống mới được gỡ khóa.
              </Text>
            )}
            {ownsVisibleBooking && rejectedDefinitive && <Text style={[styles.note, { color: colors.textSecondary }]}>Hệ thống đã từ chối yêu cầu chọn lại theo trạng thái mới nhất. Hãy làm mới để xem trạng thái hiện tại.</Text>}
            {!waiting && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Làm mới trạng thái" onPress={refresh} disabled={loading || refreshing || sending}
                style={[styles.secondaryAction, { borderColor: colors.border }]}
                accessibilityState={{ disabled: loading || refreshing || sending }}>
                <Text style={[styles.secondaryActionText, { color: colors.text }]}>
                  {loading || refreshing ? 'Đang cập nhật…' : 'Làm mới trạng thái'}
                </Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>
      {isAuthenticated && role === UserRole.CUSTOMER && (pickerVisible || (waiting && ownsVisibleBooking)) && (
        <BookingActionBar>
          {pickerVisible && (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Gửi danh sách kỹ thuật viên đã chọn" accessibilityHint="Gửi 1 hoặc 2 kỹ thuật viên theo thứ tự ưu tiên. Người thứ nhất được mời trước." onPress={sendShortlist} disabled={!pickerActionsEnabled || selected.length < 1 || sending}
                  style={[styles.action, { backgroundColor: pickerActionsEnabled && selected.length >= 1 ? colors.primaryStrong : colors.border }]}
                  accessibilityState={{ disabled: !pickerActionsEnabled || selected.length < 1 || sending }}>
                  <Text style={[styles.actionText, { color: pickerActionsEnabled && selected.length >= 1 ? colors.surface : colors.textSecondary }]}>
                    {sending ? 'Đang gửi...' : linkedMode ? 'Gửi yêu cầu chọn ' + selected.length + ' kỹ thuật viên mới' : 'Xác nhận mời ' + selected.length + ' kỹ thuật viên'}
                  </Text>
                </TouchableOpacity>
          )}
          {waiting && ownsVisibleBooking && (
            <>

                {verifiedOrderId && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('CustomerMain')}
                    style={[styles.secondaryAction, { borderColor: colors.border }]}
                  >
                    <Text style={[styles.secondaryActionText, { color: colors.text }]}>Về trang chủ</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  testID="matching-waiting-refresh"
                  accessibilityRole="button"
                  accessibilityLabel="Làm mới trạng thái"
                  onPress={refresh}
                  disabled={loading || refreshing || sending}
                  accessibilityState={{ disabled: loading || refreshing || sending }}
                  style={[styles.secondaryAction, { borderColor: colors.border }]}
                >
                  <Text style={[styles.secondaryActionText, { color: colors.text }]}>
                    {loading || refreshing ? 'Đang cập nhật…' : 'Làm mới trạng thái'}
                  </Text>
                </TouchableOpacity>
<TouchableOpacity
                  testID="matching-waiting-primary"
                  accessibilityRole="button"
                  onPress={() => verifiedOrderId
                    ? navigation.navigate('CustomerOrderDetail', { serviceOrderId: verifiedOrderId })
                    : navigation.navigate('CustomerMain')}
                  style={[styles.action, { backgroundColor: colors.primaryStrong }]}
                >
                  <Text style={[styles.actionText, { color: colors.surface }]}>{verifiedOrderId ? 'Xem đơn sửa chữa' : 'Về trang chủ'}</Text>
                </TouchableOpacity>
            </>
          )}
        </BookingActionBar>
      )}
      <MatchingTechnicianDetailSheet
        candidate={detailCandidate}
        priority={detailCandidate ? selected.indexOf(detailCandidate.userId) + 1 : 0}
        selectionDisabled={!pickerActionsEnabled || sending || (!!detailCandidate && selected.length === 2 && !selected.includes(detailCandidate.userId))}
        onToggleSelection={() => { if (detailCandidate) choose(detailCandidate.userId); }}
        onClose={() => setDetailTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  bookingDetailLink: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  bar: { minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  barSpacer: { width: 44 },
  headerCopy: { flex: 1, minWidth: 0, gap: 2, alignItems: 'center' },
  eyebrow: { fontSize: 12, lineHeight: 18, fontWeight: '600', letterSpacing: 0.5 },
  backBtn: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '700', textAlign: 'center' },
  refNote: { fontSize: 12, lineHeight: 16, textAlign: 'center' },
  serviceTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700' },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  infoText: { flex: 1, fontSize: 13, lineHeight: 19 },
  infoBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 12, borderRadius: 12 },
  infoBoxText: { flex: 1, fontSize: 13, lineHeight: 19 },
  sectionTitle: { fontSize: 20, lineHeight: 28, fontWeight: '600', marginTop: 8 },
  heading: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 22 },
  summary: { padding: 16, borderWidth: 1, borderRadius: 16, gap: 12 },
  matchingVisual: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 8 },
  visualCopy: { flex: 1, minWidth: 0, gap: 8 },
  statusPill: { alignSelf: 'flex-start', fontSize: 12, lineHeight: 18, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  accepted: { alignItems: 'center', gap: 16, paddingVertical: 8 },
  acceptedMark: { width: 100, height: 100, borderRadius: 50, alignItems: 'center', justifyContent: 'center' },
  orderReference: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 8 },
  card: { padding: 16, borderWidth: 1, borderRadius: 16, gap: 12 },
  invitationRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 12, borderTopWidth: 1 },
  invitationRank: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  invitationText: { fontSize: 14, lineHeight: 22, fontWeight: '600' },
  footer: { padding: 16, gap: 8, borderTopWidth: 1 },
  action: { minHeight: 52, padding: 15, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondaryAction: { minHeight: 48, padding: 12, borderWidth: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  secondaryActionText: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  actionText: { fontSize: 16, lineHeight: 24, fontWeight: '600', textAlign: 'center' },
  viewToggleRow: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, borderWidth: 1 },
  viewToggleBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  viewTogglePressed: { opacity: 0.78 },
  viewToggleText: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
});
