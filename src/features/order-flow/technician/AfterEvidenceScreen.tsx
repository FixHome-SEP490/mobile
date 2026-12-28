import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { UNKNOWN_RESULT } from '../shared/notice-copy';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, ArrowLeft, Camera, CheckCircle2, FileText, RotateCcw, X } from 'lucide-react-native';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianCompletion } from './useTechnicianCompletion';
import { captureCameraPhoto, confirmCameraPermission } from './camera-capture';
import type { CameraOrderAsset } from './arrival-proof-controller';
import { sameOrderSession } from '../domain/order-session.types';
import { ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { LinkRow, Section } from './QuotationItemCards';
import PhotoDraftGallery from '../../../components/technician/PhotoDraftGallery';
import SentEvidenceGallery from './SentEvidenceGallery';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { backFromFlow } from '../navigation/resume-order';
import PillText from '../../../components/PillText';

/** Photos taken and not yet sent in one go. */
const MAX_AFTER_DRAFTS = 5;
const UNREADABLE_RETRY_MS = 8000;

interface AfterDraft {
  owner: string | null;
  assets: CameraOrderAsset[];
  index: number;
  error: string | null;
  confirmDeleteId: string | null;
}

const AUTHENTICATED_AFTER = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/authenticated\/s--[^/]+\//;

/**
 * T13 — AFTER evidence. Camera capture preview, explicit send with a
 * synchronous reservation around the permission await, and full stale/blur/
 * revoke handling. The local asset clears only after the exact owned
 * GET-confirmed upload; unknown stays on GET-only recovery with no duplicate
 * POST. Footer Next is navigation-only once a real confirmed AFTER allows
 * it; known-insufficient policy blocks the handover transition.
 */
export default function AfterEvidenceScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const { controller, state } = useTechnicianCompletion();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const focused = useIsFocused();
  useLoadUnloadedResources(snapshot, ['evidence'], loadResource);

  const [draft, setDraft] = useState<AfterDraft>({ owner: null, assets: [], index: 0, error: null, confirmDeleteId: null });
  const [capturing, setCapturing] = useState(false);
  const [sentIndex, setSentIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // While photos go up the page shows what it showed before the press; everything changes together when the send ends.
  const [frozenAfter, setFrozenAfter] = useState<readonly { id: string }[] | null>(null);
  const sendRef = useRef(false);

  const fromProposal = route.params?.fromProposal === true;
  const returnProposalId = typeof route.params?.proposalId === 'string' ? route.params.proposalId as string : undefined;

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const assignmentValid = !!order && !!key && order.technician?.id === key.userId && order.id === key.serviceOrderId;
  const underRepair = order?.status === 'UNDER_REPAIR' && !order?.completionRequestedAt;
  // A foreground refresh drops the order to 'loading' for a moment; that is not a revocation, so keep the draft.
  const orderLoading = snapshot?.order.status === 'loading';
  // A failed read (offline, timeout) is not a revocation either: the order is still this technician's, so keep the draft,
  // say the network is the problem and read again until it answers.
  const orderUnreadable = snapshot?.order.status === 'error';
  const revoked = !snapshot || snapshot.access !== 'current' || !key || (!orderLoading && !orderUnreadable && (!order || !assignmentValid || !underRepair));
  const owner = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;
  const evidenceReady = snapshot?.resources.evidence.status === 'ready';
  const evidenceLoading = snapshot?.resources.evidence.status === 'loading';
  const ownAfterLive = evidenceReady && snapshot?.resources.evidence.status === 'ready'
    ? snapshot.resources.evidence.data.filter(e => e.serviceOrderId === key?.serviceOrderId && e.uploaderId === key?.userId
      && e.type === 'AFTER' && AUTHENTICATED_AFTER.test(e.mediaUrl))
    : [];
  const ownAfter = (frozenAfter as typeof ownAfterLive | null) ?? ownAfterLive;
  const evidenceShown = evidenceReady || !!frozenAfter;
  const assets = !revoked && focused && draft.owner === owner ? draft.assets : [];
  const index = !revoked && draft.owner === owner ? Math.min(draft.index, Math.max(0, assets.length - 1)) : 0;
  // A draft of another order/session is dropped the moment this one writes.
  const current = (d: AfterDraft): AfterDraft => (d.owner === owner ? d : { owner, assets: [], index: 0, error: null, confirmDeleteId: null });
  const captureError = !revoked && draft.owner === owner ? draft.error : null;
  const confirmDeleteId = !revoked && draft.owner === owner ? draft.confirmDeleteId : null;
  const refreshing = snapshot?.order.status === 'loading' || evidenceLoading;
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;
  const busy = state.phase === 'submitting' || state.phase === 'verifying' || capturing || sending;
  const hasPendingIntent = snapshot?.pendingIntent === true;
  const isUnresolved = state.phase === 'unknown' || hasPendingIntent;
  const canVerify = !revoked && !busy && isUnresolved;
  const canCapture = focused && !revoked && !orderUnreadable && !orderLoading && !busy && !isUnresolved && !!evidenceReady;
  const canSend = canCapture && assets.length > 0 && !sending;

  // Live session view for async continuations: stale owner, blur, revoke or
  // reassignment observed after an await must drop the draft, never send.
  const live = useRef({ key, focused, owner, revoked });
  useLayoutEffect(() => { live.current = { key, focused, owner, revoked }; });

  // No network listener in this app: while the order or the photo list cannot be read, try again quietly every few seconds,
  // so the screen recovers by itself once the network is back.
  const evidenceUnreadable = snapshot?.resources.evidence.status === 'error';
  useEffect(() => {
    if (!focused || !key || snapshot?.access !== 'current' || (!orderUnreadable && !evidenceUnreadable)) return;
    const timer = setInterval(() => { void refresh('focus'); }, UNREADABLE_RETRY_MS);
    return () => clearInterval(timer);
  }, [focused, key, snapshot?.access, orderUnreadable, evidenceUnreadable, refresh]);

  // The exact owned GET-confirmed upload removes that photo from the draft (see `send`); photos still queued stay.

  const afterMinimum = snapshot?.proofPolicy?.afterMinimum;
  const knownMinimum = typeof afterMinimum === 'number' && Number.isInteger(afterMinimum) && afterMinimum > 0 ? afterMinimum : null;
  const knownInsufficient = knownMinimum !== null && ownAfter.length < knownMinimum;
  const handoverAllowed = !revoked && !busy && !knownInsufficient;
  const footerNext = !busy && !isUnresolved && ownAfter.length > 0 && !knownInsufficient;

  const capture = async (replace = false) => {
    if (!canCapture || capturing) return;
    if (!replace && assets.length >= MAX_AFTER_DRAFTS) {
      setDraft((dr) => ({ ...current(dr), error: `Mỗi lần gửi tối đa ${MAX_AFTER_DRAFTS} ảnh. Hãy gửi các ảnh này trước.` }));
      return;
    }
    setCapturing(true);
    setDraft((dr) => ({ ...current(dr), error: null, confirmDeleteId: null }));
    try {
      const result = await captureCameraPhoto();
      if (!result.ok) {
        setDraft((dr) => ({ ...current(dr), error: result.reason === 'cancelled' ? null : result.message }));
        return;
      }
      setDraft((dr) => {
        const base = current(dr);
        const at = Math.min(base.index, Math.max(0, base.assets.length - 1));
        const next = replace && base.assets.length > 0 ? base.assets.map((x, k) => (k === at ? result.asset : x)) : [...base.assets, result.asset];
        return { ...base, assets: next, index: replace && base.assets.length > 0 ? at : next.length - 1, error: null, confirmDeleteId: null };
      });
    } catch (e) {
      // ponytail: dev-only detail so a camera failure on a device can be read; remove once the cause is known.
      const detail = __DEV__ && e instanceof Error ? ` (${e.message})` : '';
      setDraft((dr) => ({ ...current(dr), error: `Chưa chụp được ảnh. Hãy thử lại.${detail}` }));
    } finally {
      setCapturing(false);
    }
  };

  const send = async () => {
    if (!canSend || sendRef.current) return;
    sendRef.current = true;
    setSending(true);
    const pressOwner = owner;
    // The photos stay on screen while they go up and leave the draft together, so the page does not jump photo by photo.
    const sent: typeof assets = [];
    setFrozenAfter(ownAfter);
    try {
      if (!(await confirmCameraPermission())) {
        if (live.current.owner === pressOwner) {
          setDraft({ owner: pressOwner, assets: [], index: 0, error: 'Quyền camera đã bị thu hồi trước khi gửi. Bản nháp đã được xóa; hãy chụp lại.', confirmDeleteId: null });
        }
        return;
      }
      // One photo at a time through the frozen command guards; the first failure stops the queue and keeps the rest.
      const queue = assets;
      setProgress({ done: 0, total: queue.length });
      for (const item of queue) {
        const liveState = live.current;
        if (!liveState.focused || liveState.revoked || liveState.owner !== pressOwner
          || !liveState.key || !sameOrderSession(liveState.key, key)) {
          setDraft({ owner: pressOwner, assets: [], index: 0, error: null, confirmDeleteId: null });
          return;
        }
        await controller.uploadAfter(item);
        if (controller.getState().phase !== 'resolved') return;
        sent.push(item);
        setProgress({ done: sent.length, total: queue.length });
      }
    } finally {
      if (sent.length) {
        setDraft((dr) => {
          const base = current(dr);
          const rest = base.assets.filter((x) => !sent.includes(x));
          return { ...base, assets: rest, index: Math.min(base.index, Math.max(0, rest.length - 1)) };
        });
      }
      sendRef.current = false;
      setSending(false);
      setProgress(null);
      setFrozenAfter(null);
    }
  };

  const askDelete = (evidenceId: string) => {
    if (!canCapture) return;
    void controller.requestDeleteAfter(evidenceId);
    setDraft((dr) => ({ ...current(dr), error: null, confirmDeleteId: evidenceId }));
  };

  const confirmDelete = () => {
    if (!canCapture || !confirmDeleteId) return;
    setDraft((dr) => ({ ...current(dr), error: null, confirmDeleteId: null }));
    void controller.submitConfirmation();
  };

  const returnToProposal = () => {
    if (!fromProposal) return;
    // Installed StackRouter 7 pushes a NEW route for a plain two-arg
    // navigate, which would orphan the mounted proposal draft. Pop back to
    // the existing ExtraProposal and merge only the typed refresh signal
    // (existing costId/proposalId params are preserved by merge). A missing
    // parent never falls back to a new blank proposal.
    const routes = navigation.getState?.()?.routes ?? [];
    const parent = [...routes].reverse().find(r => r.name === 'ExtraProposal');
    if (!parent) return;
    navigation.navigate('ExtraProposal',
      { ...(returnProposalId ? { proposalId: returnProposalId } : {}), capturedAfter: true },
      { pop: true, merge: true });
  };

  const primaryLabel = capturing
    ? 'Đang mở camera…'
      : sending
      ? (progress ? `Đang gửi ảnh ${Math.min(progress.done + 1, progress.total)}/${progress.total}` : 'Đang gửi ảnh…')
      : canVerify
        ? 'Kiểm tra lại'
        : assets.length > 1
          ? `Gửi ${assets.length} ảnh`
          : assets.length === 1
            ? 'Gửi ảnh'
            : 'Chụp ảnh';

  return (
    <TaskScreenShell
      title="Ảnh sau sửa chữa"
      stage={3}
      onBack={() => backFromFlow(navigation)}
      secondary={
        footerNext
          ? { label: 'Bàn giao', testID: 'task-handover-next', disabled: !handoverAllowed,
              accessibilityHint: 'Mở bước bàn giao đã có ảnh xác nhận từ máy chủ',
              onPress: () => { if (handoverAllowed) navigation.navigate('CompletionRequest'); } }
          : { label: 'Làm mới dữ liệu', testID: 'task-refresh', disabled: !canRefresh || busy,
              onPress: () => {
                if (canRefresh && !busy) {
                  if (snapshot?.resources.evidence.status === 'unloaded') void loadResource('evidence');
                  void refresh('manual');
                }
              } }
      }
      primary={{
        label: primaryLabel,
        testID: canVerify ? 'after-verify' : assets.length ? 'after-send' : 'after-capture',
        disabled: canVerify ? false : assets.length ? !canSend : !canCapture,
        loading: capturing || sending,
        onPress: () => {
          if (revoked || busy || sendRef.current) return;
          if (canVerify) {
            void controller.verify();
            return;
          }
          if (assets.length) void send();
          else if (canCapture) void capture();
        },
      }}
    >
      <View style={styles.summary}>
        <View style={styles.summaryHead}>
          <View style={styles.codeBlock}>
            <Text style={styles.caption}>Mã đơn</Text>
            <Text selectable style={styles.code}>{order?.code || 'Chưa có thông tin'}</Text>
          </View>
          {evidenceShown ? (() => {
            const chipTone = colors.tone[knownInsufficient ? 'warning' : ownAfter.length ? 'success' : 'neutral'];
            const ChipIcon = knownInsufficient ? AlertCircle : ownAfter.length ? CheckCircle2 : Camera;
            return (
              <View style={[styles.chip, { backgroundColor: chipTone.bg }]}>
                <ChipIcon size={13} strokeWidth={iconStroke} color={chipTone.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <PillText style={[styles.chipText, { color: chipTone.text }]}>
                  {knownInsufficient ? 'Cần thêm ảnh' : ownAfter.length ? 'Đã đủ ảnh' : 'Chưa có ảnh'}
                </PillText>
              </View>
            );
          })() : null}
        </View>
        <View style={styles.progressSection}>
          <View style={styles.progressHeader}>
            <Text style={styles.progressLabel}>Ảnh đã xác nhận</Text>
            <Text
              style={[
                styles.progressValue,
                {
                  color: colors.tone[evidenceShown && knownInsufficient ? 'warning' : evidenceShown && ownAfter.length ? 'success' : 'info'].text,
                },
              ]}
              accessibilityLabel={evidenceShown ? `${ownAfter.length} ảnh đã xác nhận` : 'Đang tải số ảnh'}
            >
              {evidenceShown
                ? knownMinimum !== null ? `${ownAfter.length}/${knownMinimum} ảnh` : `${ownAfter.length} ảnh`
                : '…'}
            </Text>
          </View>
          {knownMinimum !== null ? (
            <View style={styles.progressTrack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.min(100, Math.round((ownAfter.length / knownMinimum) * 100))}%`,
                    backgroundColor: colors.tone[knownInsufficient ? 'warning' : 'success'].fg,
                  },
                ]}
              />
            </View>
          ) : null}
          {knownInsufficient ? (
            <View style={styles.inlineWarnRow}>
              <AlertCircle size={14} strokeWidth={iconStroke} color={colors.tone.warning.fg} style={styles.inlineWarnIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <Text style={styles.inlineWarnText}>
                {`Cần ít nhất ${knownMinimum} ảnh, hiện có ${ownAfter.length}. Chụp thêm để sang bàn giao.`}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {revoked ? (
        <ReadOnlyNotice>Đơn đã qua bước sửa chữa hoặc không còn thuộc về bạn.</ReadOnlyNotice>
      ) : orderUnreadable ? (
        <ReadOnlyNotice tone="error">Mạng chập chờn nên chưa tải được đơn. Ảnh vừa chụp vẫn được giữ, ứng dụng sẽ tự tải lại khi có mạng.</ReadOnlyNotice>
      ) : snapshot?.resources.evidence.status === 'error' ? (
        <ReadOnlyNotice tone="error">Chưa tải được danh sách ảnh từ máy chủ. Kiểm tra kết nối, ứng dụng sẽ tự tải lại.</ReadOnlyNotice>
      ) : !evidenceShown ? (
        <ReadOnlyNotice>Đang tải ảnh…</ReadOnlyNotice>
      ) : null}
      {!revoked && evidenceShown && assets.length === 0 && ownAfter.length === 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Chụp ảnh sau sửa chữa"
          disabled={!canCapture}
          onPress={() => { if (canCapture) void capture(); }}
          style={({ pressed }) => [styles.emptyCard, !canCapture && styles.dim, pressed && styles.pressed]}
        >
          <View style={styles.emptyIconPlate} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Camera size={24} strokeWidth={iconStroke} color={colors.primaryStrong} />
          </View>
          <Text style={styles.emptyTitle}>Chưa có ảnh sau sửa chữa</Text>
          <Text style={styles.emptyDesc}>
            Chụp rõ thiết bị sau khi sửa xong để gửi khách nghiệm thu.
          </Text>
        </Pressable>
      ) : null}
      {assets.length ? (
        <Section title={assets.length > 1 ? `Ảnh vừa chụp (${assets.length}/${MAX_AFTER_DRAFTS})` : 'Ảnh vừa chụp'} >
          <View style={styles.previewWrap}>
            <PhotoDraftGallery
              photos={assets}
              index={index}
              onSelect={(next) => setDraft((dr) => ({ ...current(dr), index: next }))}
              previewTestID="after-preview"
              label="Ảnh sau sửa chữa vừa chụp"
            />
            <View style={styles.actions}>
              {assets.length < MAX_AFTER_DRAFTS ? (
                <Pressable testID="after-add" accessibilityRole="button" accessibilityLabel="Chụp thêm ảnh" disabled={busy}
                  onPress={() => { void capture(); }} style={({ pressed }) => [styles.action, busy && styles.dim, pressed && styles.pressed]}>
                  <Camera size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <Text numberOfLines={1} style={styles.actionText}>Chụp thêm</Text>
                </Pressable>
              ) : null}
              <Pressable testID="after-retake" accessibilityRole="button" accessibilityLabel="Chụp lại ảnh" disabled={busy}
                onPress={() => { void capture(true); }} style={({ pressed }) => [styles.action, busy && styles.dim, pressed && styles.pressed]}>
                <RotateCcw size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <Text numberOfLines={1} style={styles.actionText}>Chụp lại</Text>
              </Pressable>
              <Pressable testID="after-cancel" accessibilityRole="button" accessibilityLabel="Hủy ảnh vừa chụp" disabled={busy}
                onPress={() => {
                  setDraft((dr) => {
                    const base = current(dr);
                    const at = Math.min(base.index, Math.max(0, base.assets.length - 1));
                    const rest = base.assets.filter((_, k) => k !== at);
                    return { ...base, assets: rest, index: Math.min(at, Math.max(0, rest.length - 1)), error: null, confirmDeleteId: null };
                  });
                }} style={({ pressed }) => [styles.action, busy && styles.dim, pressed && styles.pressed]}>
                <X size={15} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <Text numberOfLines={1} style={styles.actionTextMuted}>Hủy ảnh</Text>
              </Pressable>
            </View>
          </View>
        </Section>
      ) : null}
      {ownAfter.length > 0 ? (
        <Section title={`Ảnh đã gửi (${ownAfter.length})`}>
          <SentEvidenceGallery
            photos={ownAfter}
            index={sentIndex}
            onSelect={setSentIndex}
            label="Ảnh sau sửa chữa đã gửi"
            testPrefix="after"
            canDelete={canCapture}
            busy={busy}
            confirmDeleteId={confirmDeleteId}
            onAskDelete={askDelete}
            onCancelDelete={() => setDraft((dr) => ({ ...current(dr), error: null, confirmDeleteId: null }))}
            onConfirmDelete={confirmDelete}
          />
        </Section>
      ) : null}
      {captureError ? <ReadOnlyNotice>{captureError}</ReadOnlyNotice> : null}
      {state.phase === 'denied' && state.message ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
      {isUnresolved ? (
        <ReadOnlyNotice>{UNKNOWN_RESULT}</ReadOnlyNotice>
      ) : null}
      <Section title="Xem thêm">
        {fromProposal ? (
          <LinkRow testID="after-return-proposal" label="Quay lại đề xuất phát sinh" Icon={ArrowLeft} onPress={returnToProposal} />
        ) : null}
        <LinkRow testID="task-handover-link" label="Xem bàn giao" Icon={FileText} disabled={!handoverAllowed}
          onPress={() => { if (handoverAllowed) navigation.navigate('CompletionRequest'); }} />
      </Section>
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  summary: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 12 },
  summaryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  codeBlock: { flex: 1, minWidth: 0, gap: 2 },
  caption: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  code: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressSection: { gap: 8, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  progressHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  progressLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  progressValue: { fontSize: 15, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressTrack: { height: 6, borderRadius: 999, backgroundColor: colors.divider, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 999 },
  inlineWarnRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, backgroundColor: colors.tone.warning.bg, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  inlineWarnIcon: { marginTop: 2 },
  inlineWarnText: { flex: 1, color: colors.tone.warning.text, fontSize: 12, lineHeight: 17, fontWeight: '500' },
  chip: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26 },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  emptyCard: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primaryTint, paddingHorizontal: spacing.lg, paddingVertical: 28, alignItems: 'center', gap: 8 },
  emptyIconPlate: { width: 52, height: 52, borderRadius: 14, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  emptyTitle: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700', textAlign: 'center' },
  emptyDesc: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, textAlign: 'center', maxWidth: 260 },
  previewWrap: { padding: spacing.md, gap: 12 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, minHeight: 48, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.sm },
  actionText: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '600', textAlign: 'center' },
  actionTextMuted: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '600', textAlign: 'center' },
  dim: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});
