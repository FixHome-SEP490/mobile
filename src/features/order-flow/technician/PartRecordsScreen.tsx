import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  AlertCircle,
  Camera,
  Check,
  Circle,
  CircleDot,
  ChevronRight,
  Package,
  Square,
  SquareCheck,
  X,
} from 'lucide-react-native';
import {
  isHistoricalOrder,
  ordersApi,
  type OldPartDisposition,
  type PartDeclarationPatch,
  type PartDeclarationView,
  type PartEvidenceKind,
  type PartMissingCode,
} from '../../../api/orders.api';
import PillText from '../../../components/PillText';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { partSourceLabel, partWarrantyValue } from '../shared/PartDeclarationEditor';
import { ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { captureCameraPhoto } from './camera-capture';
import { isClearRejection } from './command-errors';
import SentEvidenceGallery from './SentEvidenceGallery';

const MISSING_LABEL: Record<PartMissingCode, string> = {
  PART_OLD_PHOTO: 'Chưa chụp ảnh linh kiện cũ đã tháo',
  OLD_PART_DISPOSITION: 'Chưa chọn người giữ linh kiện cũ',
  PART_NEW_PHOTO: 'Chưa chụp ảnh linh kiện mới',
  SERIAL: 'Chưa nhập serial hoặc chọn không có serial',
  PART_INSTALLED_PHOTO: 'Chưa chụp ảnh đã lắp kèm tem',
  PART_RECEIPT_PHOTO: 'Chưa chụp ảnh hóa đơn mua',
  RECEIPT_AMOUNT: 'Chưa nhập số tiền trên hóa đơn',
};

const MISSING_SHORT_LABEL: Record<PartMissingCode, string> = {
  PART_OLD_PHOTO: 'Ảnh linh kiện cũ',
  OLD_PART_DISPOSITION: 'Người giữ linh kiện cũ',
  PART_NEW_PHOTO: 'Ảnh linh kiện mới',
  SERIAL: 'Số serial',
  PART_INSTALLED_PHOTO: 'Ảnh đã lắp kèm tem',
  PART_RECEIPT_PHOTO: 'Ảnh hóa đơn mua',
  RECEIPT_AMOUNT: 'Số tiền hóa đơn',
};

const STATUS_META: Record<PartDeclarationView['status'], { label: string; tone: 'warning' | 'success' | 'neutral' }> = {
  declared: { label: 'Đã khai báo', tone: 'neutral' },
  approved: { label: 'Cần bổ sung', tone: 'warning' },
  installed: { label: 'Đã lắp đặt', tone: 'success' },
  not_used: { label: 'Không dùng', tone: 'neutral' },
  replaced: { label: 'Đã thay', tone: 'neutral' },
};

interface LocalPartDraft {
  serial: string;
  noSerial: boolean;
  noOldPart: boolean;
  noOldPartReason: string;
  oldPartDisposition: OldPartDisposition | null;
  receiptAmountText: string;
}

function draftFromView(decl: PartDeclarationView): LocalPartDraft {
  return {
    serial: decl.serial ?? '',
    noSerial: decl.noSerial,
    noOldPart: decl.noOldPart,
    noOldPartReason: decl.noOldPartReason ?? '',
    oldPartDisposition: decl.oldPartDisposition,
    receiptAmountText: decl.receiptAmountVnd != null ? String(decl.receiptAmountVnd) : '',
  };
}

export function StepHeader({
  step,
  title,
  hint,
  done,
  showStatus,
}: {
  step: number;
  title: string;
  hint: string;
  done: boolean;
  showStatus: boolean;
}) {
  const tone = done ? colors.tone.success : colors.tone.warning;
  return (
    <View style={styles.stepHeader}>
      <View style={styles.stepTitleRow}>
        <View style={styles.stepNumPill}>
          <Text style={styles.stepNumText}>{step}</Text>
        </View>
        <Text style={styles.blockTitle}>{title}</Text>
        {showStatus ? (
          <View style={[styles.badge, { backgroundColor: tone.bg }]}>
            <PillText style={[styles.badgeText, { color: tone.text }]}>{done ? 'Đã đủ' : 'Còn thiếu'}</PillText>
          </View>
        ) : null}
      </View>
      <Text style={styles.blockHint}>{hint}</Text>
    </View>
  );
}

/** Structured key-value summary so every part field is self-explanatory. */
export function PartMetaBox({ decl, includeNote, extra }: { decl: PartDeclarationView; includeNote?: boolean; extra?: { label: string; value: string }[] }) {
  const bought = decl.source === 'technician_bought';
  const rows: { label: string; value: string; bold?: boolean }[] = [
    ...(decl.brandModel ? [{ label: 'Hãng / model', value: decl.brandModel }] : []),
    { label: 'Số lượng', value: String(decl.quantity) },
    { label: 'Nguồn linh kiện', value: partSourceLabel(decl.source) },
    ...(bought ? [{ label: 'Thành tiền', value: formatVnd(decl.referencePriceVnd), bold: true }] : []),
    ...(partWarrantyValue(decl) ? [{ label: 'Bảo hành của thợ', value: partWarrantyValue(decl)! }] : []),
    ...(extra ?? []),
    ...(includeNote && decl.note?.trim() ? [{ label: 'Ghi chú', value: decl.note.trim() }] : []),
  ];
  return (
    <View style={styles.metaBox}>
      {rows.map((row, idx) => (
        <View key={row.label} style={[styles.metaRow, idx > 0 && styles.metaRowDivider]}>
          <Text style={styles.metaLabel}>{row.label}</Text>
          <Text style={[styles.metaValue, row.bold && styles.metaValueBold]}>{row.value}</Text>
        </View>
      ))}
    </View>
  );
}

/** A reload reports 'loading' without data; keep showing the last list so the screen does not blink and scroll back to the top. */
function useStableParts(resource: { status: string; data?: unknown } | undefined): PartDeclarationView[] {
  const [last, setLast] = useState<PartDeclarationView[]>([]);
  const ready = resource?.status === 'ready' ? (resource.data as PartDeclarationView[]) : null;
  if (ready && ready !== last) setLast(ready);
  return ready ?? last;
}

/** The approved parts of the order, one tap each to open its record. */
export default function PartRecordsScreen() {
  const { key, snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);
  const resource = snapshot?.resources.parts;
  const parts = useStableParts(resource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && key.role === 'technician'
    && order.id === key.serviceOrderId && order.technician?.id === key.userId;
  if (!current || !order) {
    return (
      <TaskScreenShell title="Hồ sơ linh kiện" onBack={() => backFromFlow(navigation)}>
        <View testID="part-records-readonly">
          <ReadOnlyNotice>
            {snapshot?.access === 'historical' ? 'Không thể chỉnh sửa hồ sơ linh kiện của đơn lịch sử.' : NOT_OPENABLE}
          </ReadOnlyNotice>
        </View>
      </TaskScreenShell>
    );
  }
  const isLocked = order.status !== 'UNDER_REPAIR' || !!order.completionRequestedAt;
  const done = parts.filter(p => p.status !== 'approved').length;

  return (
    <TaskScreenShell
      title="Hồ sơ linh kiện"
      stage={3}
      onBack={() => backFromFlow(navigation)}
      primary={{ label: 'Quay lại sửa chữa', testID: 'part-records-done', onPress: () => backFromFlow(navigation) }}
    >
      {isLocked ? (
        <View testID="part-records-locked-notice">
          <ReadOnlyNotice>
            {order.completionRequestedAt
              ? 'Đã gửi yêu cầu bàn giao, hồ sơ linh kiện đã được khóa và chỉ xem.'
              : 'Chỉ có thể cập nhật hồ sơ linh kiện khi đơn đang sửa chữa và chưa yêu cầu bàn giao.'}
          </ReadOnlyNotice>
        </View>
      ) : null}
      {parts.length === 0 && (resource?.status === 'loading' || resource?.status === 'unloaded') ? <ReadOnlyNotice>Đang tải danh sách linh kiện…</ReadOnlyNotice> : null}
      {resource?.status === 'error' ? (
        <View style={{ gap: spacing.sm }}>
          <ReadOnlyNotice tone="error">Không tải được danh sách linh kiện từ máy chủ.</ReadOnlyNotice>
          <Pressable testID="part-records-retry" accessibilityRole="button" onPress={() => void loadResource('parts')} style={({ pressed }) => [styles.cameraBtn, pressed && styles.pressed]}>
            <Text style={styles.cameraBtnText}>Tải lại danh sách</Text>
          </Pressable>
        </View>
      ) : null}
      {resource?.status === 'ready' && parts.length === 0 ? <ReadOnlyNotice>Đơn này chưa có linh kiện nào được khách hàng duyệt.</ReadOnlyNotice> : null}
      {parts.length > 0 ? (
        <View style={styles.listHead}>
          <Text testID="part-records-progress" style={styles.listProgress}>{`${done}/${parts.length} linh kiện đã hoàn tất`}</Text>
          {!isLocked ? <Text style={styles.blockHint}>Chọn từng linh kiện bên dưới để chụp ảnh và bổ sung thông tin trước khi bàn giao.</Text> : null}
        </View>
      ) : null}
      {parts.map((decl) => {
        const meta = STATUS_META[decl.status] ?? STATUS_META.approved;
        const tone = colors.tone[meta.tone];
        const missingItems = decl.missing.map((code) => MISSING_SHORT_LABEL[code] ?? code).join(' · ');
        const actionLabel = isLocked || decl.status !== 'approved'
          ? 'Xem hồ sơ linh kiện'
          : decl.missing.length > 0
            ? 'Bổ sung ảnh & thông tin'
            : 'Mở để xác nhận đã lắp';
        return (
          <Pressable
            key={decl.id}
            testID={`part-row-${decl.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${decl.name}, ${meta.label}`}
            accessibilityHint="Mở hồ sơ của linh kiện này"
            onPress={() => navigation.navigate('PartRecordDetail', { declarationId: decl.id })}
            style={({ pressed }) => [styles.card, styles.listCard, pressed && styles.pressed]}
          >
            <View style={styles.cardHead}>
              <View style={styles.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Package size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <Text style={[styles.partTitle, styles.listName]} numberOfLines={2}>{decl.name}</Text>
              <View style={[styles.badge, { backgroundColor: tone.bg }]}>
                <PillText style={[styles.badgeText, { color: tone.text }]}>{meta.label}</PillText>
              </View>
            </View>

            <PartMetaBox decl={decl} />

            {decl.status === 'approved' && decl.missing.length > 0 ? (
              <View style={styles.missingBox}>
                <View style={styles.missingHead}>
                  <AlertCircle size={15} strokeWidth={iconStroke} color={colors.tone.warning.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <Text style={styles.missingTitle}>{`Còn thiếu ${decl.missing.length} mục`}</Text>
                </View>
                <Text style={styles.missingItem}>{missingItems}</Text>
              </View>
            ) : null}

            {decl.status === 'approved' && decl.missing.length === 0 ? (
              <View style={styles.readyBox}>
                <Check size={15} strokeWidth={2} color={colors.tone.success.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <Text style={styles.readyText}>Đã đủ thông tin, sẵn sàng xác nhận đã lắp</Text>
              </View>
            ) : null}

            {decl.status === 'not_used' && decl.notUsedReason ? (
              <View style={styles.notUsedNoteBox}>
                <Text style={styles.notUsedNoteText}>{`Lý do không dùng: ${decl.notUsedReason}`}</Text>
              </View>
            ) : null}

            <View style={styles.listActionRow}>
              <Text style={styles.listActionText}>{actionLabel}</Text>
              <ChevronRight size={16} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            </View>
          </Pressable>
        );
      })}
    </TaskScreenShell>
  );
}

/** One part's record: photos, serial, old-part choice and the install / not-used actions. */
export function PartRecordDetailScreen() {
  const { key, snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const declarationId = (useRoute<any>().params as { declarationId?: string } | undefined)?.declarationId;
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);
  const goBackToList = () => (typeof navigation.canGoBack === 'function' && !navigation.canGoBack() ? backFromFlow(navigation) : navigation.goBack());

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key
    && !!order
    && snapshot?.access === 'current'
    && key.role === 'technician'
    && order.id === key.serviceOrderId
    && order.technician?.id === key.userId;
  const isLocked = !current || !order || order.status !== 'UNDER_REPAIR' || !!order.completionRequestedAt;
  const canEdit = !isLocked;

  const partsResource = snapshot?.resources.parts;
  const parts = useStableParts(partsResource).filter(p => p.id === declarationId);

  const [drafts, setDrafts] = useState<Record<string, LocalPartDraft>>({});
  const [photoIndex, setPhotoIndex] = useState<Record<string, number>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notUsedTarget, setNotUsedTarget] = useState<PartDeclarationView | null>(null);
  const [notUsedReason, setNotUsedReason] = useState('');
  const [notUsedError, setNotUsedError] = useState<string | null>(null);
  // The last field save that failed: the banner offers to send it again instead of asking the technician to retype it.
  const [failedPatch, setFailedPatch] = useState<{ decl: PartDeclarationView; body: PartDeclarationPatch } | null>(null);
  // One action at a time, held synchronously: two quick taps never send install, delete or upload twice.
  const actionLock = useRef(false);
  const takeLock = () => { if (actionLock.current) return false; actionLock.current = true; return true; };
  /**
   * After an unclear failure (no answer, timeout, 5xx) the server may still have applied the change: read the record back
   * before telling the technician it failed. A clear 4xx is the server's "no" and is shown as is.
   */
  const appliedOnServer = async (err: unknown, declId: string, status: PartDeclarationView['status']) => {
    if (!order || isClearRejection(err)) return false;
    try { return (await ordersApi.getPartDeclarations(order.id)).some((p) => p.id === declId && p.status === status); }
    catch { return false; }
  };

  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const getDraft = (decl: PartDeclarationView): LocalPartDraft => drafts[decl.id] ?? draftFromView(decl);

  const setLocalDraft = (declId: string, base: PartDeclarationView, patch: Partial<LocalPartDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [declId]: { ...(prev[declId] ?? draftFromView(base)), ...patch },
    }));
  };

  const clearTimer = (timerKey: string) => {
    const existing = timersRef.current.get(timerKey);
    if (existing) {
      clearTimeout(existing);
      timersRef.current.delete(timerKey);
    }
  };

  const sendPatch = async (decl: PartDeclarationView, body: PartDeclarationPatch) => {
    if (!order || isLocked || decl.status !== 'approved') return;
    setErrorMsg(null);
    setFailedPatch(null);
    setBusyKey(`patch:${decl.id}`);
    try {
      // The local draft stays: overwriting it with the reply would drop what was typed while this request ran.
      await ordersApi.patchPartDeclaration(order.id, decl.id, body);
      await loadResource('parts');
    } catch (err) {
      setErrorMsg(extractApiErrorMessage(err, 'Không thể lưu thông tin linh kiện. Vui lòng thử lại.'));
      // A field save sets values only, so sending the same body again is safe.
      setFailedPatch({ decl, body });
    } finally {
      setBusyKey(null);
    }
  };

  const schedulePatch = (timerKey: string, decl: PartDeclarationView, body: PartDeclarationPatch) => {
    clearTimer(timerKey);
    const t = setTimeout(() => {
      timersRef.current.delete(timerKey);
      void sendPatch(decl, body);
    }, 600);
    timersRef.current.set(timerKey, t);
  };

  const captureAndUpload = async (decl: PartDeclarationView, kind: PartEvidenceKind) => {
    if (!order || isLocked || decl.status !== 'approved' || busyKey || !takeLock()) return;
    setErrorMsg(null);
    setFailedPatch(null);
    try {
      const shot = await captureCameraPhoto();
      if (!shot.ok) {
        if (shot.reason !== 'cancelled') setErrorMsg(shot.message);
        return;
      }
      setBusyKey(`upload:${decl.id}:${kind}`);
      await ordersApi.uploadPartPhoto(order.id, decl.id, kind, shot.asset);
      await loadResource('parts');
    } catch (err) {
      setErrorMsg(extractApiErrorMessage(err, 'Chưa tải được ảnh linh kiện lên máy chủ. Vui lòng chụp lại.'));
    } finally {
      actionLock.current = false;
      setBusyKey(null);
    }
  };

  const confirmDeletePhoto = async (decl: PartDeclarationView, evidenceId: string) => {
    if (!order || isLocked || decl.status !== 'approved' || busyKey || !takeLock()) return;
    setErrorMsg(null);
    setFailedPatch(null);
    setBusyKey(`delete:${evidenceId}`);
    try {
      await ordersApi.deleteEvidence(order.id, evidenceId);
      setConfirmDeleteId(null);
      await loadResource('parts');
    } catch (err) {
      setErrorMsg(extractApiErrorMessage(err, 'Không thể xóa ảnh này. Vui lòng thử lại.'));
    } finally {
      actionLock.current = false;
      setBusyKey(null);
    }
  };

  const handleInstall = async (decl: PartDeclarationView) => {
    if (!order || isLocked || decl.status !== 'approved' || decl.missing.length > 0 || busyKey || !takeLock()) return;
    setErrorMsg(null);
    setFailedPatch(null);
    setBusyKey(`install:${decl.id}`);
    try {
      await ordersApi.installPartDeclaration(order.id, decl.id);
      await loadResource('parts');
      goBackToList();
    } catch (err) {
      if (await appliedOnServer(err, decl.id, 'installed')) { await loadResource('parts'); goBackToList(); return; }
      setErrorMsg(extractApiErrorMessage(err, 'Chưa thể xác nhận đã lắp linh kiện. Kiểm tra kết nối rồi thử lại.'));
    } finally {
      actionLock.current = false;
      setBusyKey(null);
    }
  };

  const handleReopen = async (decl: PartDeclarationView) => {
    if (!order || isLocked || decl.status === 'approved' || busyKey || !takeLock()) return;
    setErrorMsg(null);
    setFailedPatch(null);
    setBusyKey(`reopen:${decl.id}`);
    try {
      const updated = await ordersApi.reopenPartDeclaration(order.id, decl.id);
      setDrafts((prev) => ({ ...prev, [decl.id]: draftFromView(updated) }));
      await loadResource('parts');
    } catch (err) {
      if (await appliedOnServer(err, decl.id, 'approved')) { await loadResource('parts'); return; }
      setErrorMsg(extractApiErrorMessage(err, 'Không thể mở lại hồ sơ linh kiện này.'));
    } finally {
      actionLock.current = false;
      setBusyKey(null);
    }
  };

  const openNotUsedModal = (decl: PartDeclarationView) => {
    if (!canEdit || decl.status !== 'approved' || busyKey) return;
    setNotUsedTarget(decl);
    setNotUsedReason('');
    setNotUsedError(null);
  };

  const submitNotUsed = async () => {
    if (!order || !notUsedTarget || busyKey) return;
    const trimmed = notUsedReason.trim();
    if (!trimmed) {
      setNotUsedError('Vui lòng nhập lý do không dùng linh kiện này.');
      return;
    }
    if (!takeLock()) return;
    const target = notUsedTarget;
    setNotUsedError(null);
    setBusyKey(`not-used:${target.id}`);
    const done = async () => {
      setNotUsedTarget(null);
      setNotUsedReason('');
      await loadResource('parts');
      goBackToList();
    };
    try {
      await ordersApi.markPartNotUsed(order.id, target.id, trimmed);
      await done();
    } catch (err) {
      // The typed reason stays in the sheet so a retry does not need it again.
      if (await appliedOnServer(err, target.id, 'not_used')) { await done(); return; }
      setNotUsedError(extractApiErrorMessage(err, 'Không thể cập nhật trạng thái linh kiện. Kiểm tra kết nối rồi thử lại.'));
    } finally {
      actionLock.current = false;
      setBusyKey(null);
    }
  };

  const renderPhotoBlock = (
    decl: PartDeclarationView,
    kind: PartEvidenceKind,
    photos: PartDeclarationView['photos']['partOld'],
    captureTestID: string,
    captureLabel: string,
    editable: boolean,
  ) => {
    const idxKey = `${decl.id}:${kind}`;
    const uploading = busyKey === `upload:${decl.id}:${kind}`;
    const deleting = busyKey?.startsWith('delete:') ?? false;
    const atLimit = photos.length >= 5;
    return (
      <View style={styles.photoBlock}>
        {photos.length > 0 ? (
          <View style={styles.photoGalleryWrap}>
            <SentEvidenceGallery
              photos={photos}
              index={photoIndex[idxKey] ?? 0}
              onSelect={(next) => setPhotoIndex((prev) => ({ ...prev, [idxKey]: next }))}
              label={captureLabel}
              testPrefix={`part-${decl.id}-${kind}`}
              canDelete={editable && !busyKey}
              busy={deleting}
              confirmDeleteId={confirmDeleteId}
              onAskDelete={setConfirmDeleteId}
              onCancelDelete={() => setConfirmDeleteId(null)}
              onConfirmDelete={(evidenceId) => void confirmDeletePhoto(decl, evidenceId)}
            />
          </View>
        ) : null}
        {editable ? (
          <Pressable
            testID={captureTestID}
            accessibilityRole="button"
            accessibilityLabel={captureLabel}
            accessibilityState={{ disabled: !!busyKey || atLimit, busy: uploading }}
            disabled={!!busyKey || atLimit}
            onPress={() => void captureAndUpload(decl, kind)}
            style={({ pressed }) => [
              styles.cameraBtn,
              pressed && !(!!busyKey || atLimit) && styles.pressed,
              (!!busyKey || atLimit) && styles.disabled,
            ]}
          >
            {uploading ? (
              <ActivityIndicator size="small" color={colors.primaryStrong} />
            ) : (
              <Camera
                size={18}
                strokeWidth={iconStroke}
                color={colors.primaryStrong}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
            )}
            <Text style={styles.cameraBtnText}>
              {uploading ? 'Đang tải ảnh…' : atLimit ? 'Đã đủ 5 ảnh' : photos.length > 0 ? `Chụp thêm ảnh (${photos.length}/5)` : captureLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title="Chi tiết linh kiện" onBack={() => backFromFlow(navigation)}>
        <View testID="part-records-readonly">
          <ReadOnlyNotice>
            {snapshot?.access === 'historical' ? 'Không thể chỉnh sửa hồ sơ linh kiện của đơn lịch sử.' : NOT_OPENABLE}
          </ReadOnlyNotice>
        </View>
      </TaskScreenShell>
    );
  }

  const activePart = parts[0];
  const activeEditable = canEdit && activePart?.status === 'approved';
  const footerProps = activePart
    ? activePart.status === 'approved'
      ? {
          summary: (
            <Text style={[styles.footerSummary, activePart.missing.length === 0 && styles.footerSummaryReady]}>
              {activePart.missing.length > 0
                ? `Còn thiếu ${activePart.missing.length} mục bên trên để xác nhận đã lắp`
                : 'Đã đủ thông tin — bấm Xác nhận đã lắp để hoàn tất'}
            </Text>
          ),
          secondary: {
            label: 'Không dùng',
            testID: `part-${activePart.id}-not-used`,
            disabled: !activeEditable || !!busyKey,
            accessibilityHint: `Đánh dấu không dùng linh kiện ${activePart.name}`,
            onPress: () => openNotUsedModal(activePart),
          },
          primary: {
            label: 'Xác nhận đã lắp',
            testID: `part-${activePart.id}-install`,
            disabled: !activeEditable || !!busyKey || activePart.missing.length > 0,
            loading: busyKey === `install:${activePart.id}`,
            accessibilityHint: `Xác nhận đã lắp linh kiện ${activePart.name}`,
            onPress: () => void handleInstall(activePart),
          },
        }
      : {
          secondary: {
            label: 'Sửa lại',
            testID: `part-${activePart.id}-reopen`,
            disabled: !canEdit || !!busyKey,
            loading: busyKey === `reopen:${activePart.id}`,
            accessibilityHint: `Mở lại hồ sơ ${activePart.name} để chỉnh sửa`,
            onPress: () => void handleReopen(activePart),
          },
          primary: {
            label: 'Quay lại danh sách',
            testID: 'part-records-done',
            onPress: goBackToList,
          },
        }
    : {
        secondary: {
          label: 'Quay lại danh sách',
          testID: 'part-records-done',
          onPress: goBackToList,
        },
      };

  return (
    <TaskScreenShell
      title="Chi tiết linh kiện"
      stage={3}
      onBack={goBackToList}
      {...footerProps}
    >
      {isLocked ? (
        <View testID="part-records-locked-notice">
          <ReadOnlyNotice>
            {order.completionRequestedAt
              ? 'Đã gửi yêu cầu bàn giao, hồ sơ linh kiện đã được khóa và chỉ xem.'
              : 'Chỉ có thể cập nhật hồ sơ linh kiện khi đơn đang sửa chữa và chưa yêu cầu bàn giao.'}
          </ReadOnlyNotice>
        </View>
      ) : null}

      {errorMsg ? (
        <View testID="part-records-error" accessibilityRole="alert" style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{errorMsg}</Text>
          {failedPatch && !isLocked ? (
            <Pressable testID="part-records-patch-retry" accessibilityRole="button" disabled={!!busyKey}
              onPress={() => { if (!busyKey) void sendPatch(failedPatch.decl, failedPatch.body); }} style={styles.bannerRetry}>
              <Text style={styles.bannerRetryText}>Thử lại</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {parts.length === 0 && (partsResource?.status === 'loading' || partsResource?.status === 'unloaded') ? (
        <ReadOnlyNotice>Đang tải danh sách linh kiện…</ReadOnlyNotice>
      ) : null}

      {partsResource?.status === 'error' ? (
        <View style={{ gap: spacing.sm }}>
          <ReadOnlyNotice tone="error">Không tải được danh sách linh kiện từ máy chủ.</ReadOnlyNotice>
          <Pressable
            testID="part-records-retry"
            accessibilityRole="button"
            onPress={() => void loadResource('parts')}
            style={({ pressed }) => [styles.cameraBtn, pressed && styles.pressed]}
          >
            <Text style={styles.cameraBtnText}>Tải lại danh sách</Text>
          </Pressable>
        </View>
      ) : null}

      {partsResource?.status === 'ready' && parts.length === 0 ? (
        <ReadOnlyNotice>Không tìm thấy hồ sơ của linh kiện này.</ReadOnlyNotice>
      ) : null}

      {parts.map((decl) => {
        const draft = getDraft(decl);
        const statusMeta = STATUS_META[decl.status] ?? STATUS_META.approved;
        const tone = colors.tone[statusMeta.tone];
        const cardEditable = canEdit && decl.status === 'approved';
        // Saving a field must not lock the inputs: a disabled TextInput loses focus and the keyboard closes mid-typing.
        const cardBusy = !!busyKey && !busyKey.startsWith('patch:');

        const showStepStatus = decl.status === 'approved';
        const oldDone = !decl.missing.includes('PART_OLD_PHOTO') && !decl.missing.includes('OLD_PART_DISPOSITION');
        const newDone = !decl.missing.includes('PART_NEW_PHOTO') && !decl.missing.includes('SERIAL');
        const installedDone = !decl.missing.includes('PART_INSTALLED_PHOTO');
        const receiptDone = !decl.missing.includes('PART_RECEIPT_PHOTO') && !decl.missing.includes('RECEIPT_AMOUNT');
        const receiptPreview = draft.receiptAmountText ? formatVnd(Number(draft.receiptAmountText)) : null;

        return (
          <View key={decl.id} testID={`part-card-${decl.id}`} style={styles.detailWrap}>
            {/* Summary header card */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <View style={styles.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Package size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
                </View>
                <Text accessibilityRole="header" style={[styles.partTitle, styles.listName]}>
                  {decl.name}
                </Text>
                <View style={[styles.badge, { backgroundColor: tone.bg }]}>
                  <PillText style={[styles.badgeText, { color: tone.text }]}>{statusMeta.label}</PillText>
                </View>
              </View>

              <PartMetaBox decl={decl} includeNote />

              {decl.status === 'not_used' && decl.notUsedReason ? (
                <View style={styles.notUsedNoteBox}>
                  <Text style={styles.notUsedNoteText}>{`Lý do không dùng: ${decl.notUsedReason}`}</Text>
                </View>
              ) : null}

              {/* Always mounted: showing and hiding this row moved every block below it. */}
              <View
                style={[styles.savingRow, busyKey !== `patch:${decl.id}` && styles.savingRowIdle]}
                accessibilityElementsHidden={busyKey !== `patch:${decl.id}`}
                importantForAccessibility={busyKey === `patch:${decl.id}` ? 'auto' : 'no-hide-descendants'}
              >
                <ActivityIndicator size="small" color={colors.primaryStrong} />
                <Text style={styles.savingText}>Đang lưu thay đổi…</Text>
              </View>
            </View>

            {/* 1. Linh kiện cũ đã tháo */}
            <View testID={`part-${decl.id}-block-old`} style={styles.card}>
              <StepHeader
                step={1}
                title="Linh kiện cũ đã tháo"
                hint="Chụp ảnh linh kiện vừa tháo ra khỏi thiết bị và chọn người giữ."
                done={oldDone}
                showStatus={showStepStatus}
              />

              <Pressable
                testID={`part-${decl.id}-no-old-part`}
                accessibilityRole="checkbox"
                accessibilityLabel="Không có linh kiện cũ (lắp mới)"
                accessibilityState={{ checked: draft.noOldPart, disabled: !cardEditable || cardBusy }}
                disabled={!cardEditable || cardBusy}
                onPress={() => {
                  const nextNoOld = !draft.noOldPart;
                  clearTimer(`old-reason:${decl.id}`);
                  setLocalDraft(decl.id, decl, {
                    noOldPart: nextNoOld,
                    ...(nextNoOld ? { oldPartDisposition: null } : { noOldPartReason: '' }),
                  });
                  if (!nextNoOld) {
                    void sendPatch(decl, { noOldPart: false });
                  } else if (draft.noOldPartReason.trim()) {
                    void sendPatch(decl, { noOldPart: true, noOldPartReason: draft.noOldPartReason.trim() });
                  }
                }}
                style={({ pressed }) => [styles.checkRow, pressed && cardEditable && styles.pressed]}
              >
                {draft.noOldPart ? (
                  <SquareCheck size={20} strokeWidth={2} color={colors.primaryStrong} />
                ) : (
                  <Square size={20} strokeWidth={iconStroke} color={colors.textSecondary} />
                )}
                <Text style={styles.checkLabel}>Không có linh kiện cũ (lắp mới)</Text>
              </Pressable>

              {draft.noOldPart ? (
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>Lý do không có linh kiện cũ</Text>
                  <TextInput
                    testID={`part-${decl.id}-no-old-reason`}
                    accessibilityLabel="Lý do không có linh kiện cũ"
                    editable={cardEditable && !cardBusy}
                    value={draft.noOldPartReason}
                    maxLength={500}
                    onChangeText={(text) => {
                      setLocalDraft(decl.id, decl, { noOldPartReason: text });
                      if (text.trim()) {
                        schedulePatch(`old-reason:${decl.id}`, decl, {
                          noOldPart: true,
                          noOldPartReason: text.trim(),
                        });
                      }
                    }}
                    onBlur={() => {
                      clearTimer(`old-reason:${decl.id}`);
                      if (draft.noOldPart && draft.noOldPartReason.trim()) {
                        void sendPatch(decl, { noOldPart: true, noOldPartReason: draft.noOldPartReason.trim() });
                      }
                    }}
                    placeholder="Ví dụ: Lắp bổ sung mới, trước đó chưa có"
                    placeholderTextColor={colors.muted}
                    style={styles.input}
                  />
                </View>
              ) : (
                <>
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Ai giữ linh kiện cũ?</Text>
                    <View style={styles.radioList}>
                      {(
                        [
                          { value: 'customer_kept' as const, label: 'Khách hàng giữ lại' },
                          { value: 'technician_took' as const, label: 'Kỹ thuật viên mang đi' },
                        ]
                      ).map((opt) => {
                        const selected = draft.oldPartDisposition === opt.value;
                        return (
                          <Pressable
                            key={opt.value}
                            testID={`part-${decl.id}-disp-${opt.value}`}
                            accessibilityRole="radio"
                            accessibilityLabel={opt.label}
                            accessibilityState={{ checked: selected, disabled: !cardEditable || cardBusy }}
                            disabled={!cardEditable || cardBusy}
                            onPress={() => {
                              setLocalDraft(decl.id, decl, { oldPartDisposition: opt.value, noOldPart: false });
                              void sendPatch(decl, { noOldPart: false, oldPartDisposition: opt.value });
                            }}
                            style={({ pressed }) => [
                              styles.radioOption,
                              selected && styles.radioOptionSelected,
                              pressed && cardEditable && styles.pressed,
                              (!cardEditable || cardBusy) && styles.disabled,
                            ]}
                          >
                            {selected ? (
                              <CircleDot size={18} strokeWidth={2} color={colors.primaryStrong} />
                            ) : (
                              <Circle size={18} strokeWidth={iconStroke} color={colors.muted} />
                            )}
                            <Text style={[styles.radioLabel, selected && styles.radioLabelSelected]}>{opt.label}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                  {renderPhotoBlock(
                    decl,
                    'part_old',
                    decl.photos.partOld,
                    `part-${decl.id}-capture-old`,
                    'Chụp ảnh linh kiện cũ',
                    cardEditable,
                  )}
                </>
              )}
            </View>

            {/* 2. Linh kiện mới */}
            <View testID={`part-${decl.id}-block-new`} style={styles.card}>
              <StepHeader
                step={2}
                title="Linh kiện mới"
                hint="Chụp rõ nhãn, model và nhập số serial trên linh kiện."
                done={newDone}
                showStatus={showStepStatus}
              />
              {renderPhotoBlock(
                decl,
                'part_new',
                decl.photos.partNew,
                `part-${decl.id}-capture-new`,
                'Chụp ảnh linh kiện mới',
                cardEditable,
              )}
              <Pressable
                testID={`part-${decl.id}-no-serial`}
                accessibilityRole="checkbox"
                accessibilityLabel="Không có serial"
                accessibilityState={{ checked: draft.noSerial, disabled: !cardEditable || cardBusy }}
                disabled={!cardEditable || cardBusy}
                onPress={() => {
                  const nextNoSerial = !draft.noSerial;
                  clearTimer(`serial:${decl.id}`);
                  setLocalDraft(decl.id, decl, {
                    noSerial: nextNoSerial,
                    ...(nextNoSerial ? { serial: '' } : {}),
                  });
                  void sendPatch(decl, { noSerial: nextNoSerial });
                }}
                style={({ pressed }) => [styles.checkRow, pressed && cardEditable && styles.pressed]}
              >
                {draft.noSerial ? (
                  <SquareCheck size={20} strokeWidth={2} color={colors.primaryStrong} />
                ) : (
                  <Square size={20} strokeWidth={iconStroke} color={colors.textSecondary} />
                )}
                <Text style={styles.checkLabel}>Không có serial trên linh kiện</Text>
              </Pressable>
              {!draft.noSerial ? (
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>Số serial</Text>
                  <TextInput
                    testID={`part-${decl.id}-serial`}
                    accessibilityLabel={`Số serial ${decl.name}`}
                    editable={cardEditable && !cardBusy}
                    value={draft.serial}
                    maxLength={120}
                    autoCapitalize="characters"
                    onChangeText={(serial) => {
                      setLocalDraft(decl.id, decl, { serial });
                      schedulePatch(`serial:${decl.id}`, decl, {
                        serial: serial.trim() || null,
                        noSerial: false,
                      });
                    }}
                    onBlur={() => {
                      clearTimer(`serial:${decl.id}`);
                      if (!draft.noSerial) {
                        void sendPatch(decl, { serial: draft.serial.trim() || null, noSerial: false });
                      }
                    }}
                    placeholder="Nhập mã serial in trên linh kiện"
                    placeholderTextColor={colors.muted}
                    style={styles.input}
                  />
                </View>
              ) : null}
            </View>

            {/* 3. Đã lắp vào thiết bị kèm tem */}
            <View testID={`part-${decl.id}-block-installed`} style={styles.card}>
              <StepHeader
                step={3}
                title="Đã lắp vào thiết bị kèm tem"
                hint="Dán tem qua vị trí tháo lắp, chụp rõ tem và linh kiện đã lắp."
                done={installedDone}
                showStatus={showStepStatus}
              />
              {renderPhotoBlock(
                decl,
                'part_installed',
                decl.photos.partInstalled,
                `part-${decl.id}-capture-installed`,
                'Chụp ảnh đã lắp kèm tem',
                cardEditable,
              )}
            </View>

            {/* 4. Hóa đơn mua linh kiện (chỉ khi receiptRequired) */}
            {decl.receiptRequired ? (
              <View testID={`part-${decl.id}-block-receipt`} style={styles.card}>
                <StepHeader
                  step={4}
                  title="Hóa đơn mua linh kiện"
                  hint="Chụp rõ cửa hàng, ngày mua và nhập số tiền trên hóa đơn."
                  done={receiptDone}
                  showStatus={showStepStatus}
                />
                {renderPhotoBlock(
                  decl,
                  'part_receipt',
                  decl.photos.partReceipt,
                  `part-${decl.id}-capture-receipt`,
                  'Chụp ảnh hóa đơn mua',
                  cardEditable,
                )}
                <View style={styles.field}>
                  <View style={styles.fieldLabelRow}>
                    <Text style={styles.fieldLabel}>Số tiền trên hóa đơn (₫)</Text>
                    {receiptPreview ? <Text style={styles.amountPreview}>{receiptPreview}</Text> : null}
                  </View>
                  <TextInput
                    testID={`part-${decl.id}-receipt-amount`}
                    accessibilityLabel={`Số tiền trên hóa đơn ${decl.name}`}
                    editable={cardEditable && !cardBusy}
                    value={draft.receiptAmountText}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={9}
                    onChangeText={(text) => {
                      const digits = text.replace(/\D/g, '');
                      setLocalDraft(decl.id, decl, { receiptAmountText: digits });
                      schedulePatch(`receipt:${decl.id}`, decl, {
                        receiptAmountVnd: digits ? Number(digits) : null,
                      });
                    }}
                    onBlur={() => {
                      clearTimer(`receipt:${decl.id}`);
                      const digits = draft.receiptAmountText.trim();
                      void sendPatch(decl, { receiptAmountVnd: digits ? Number(digits) : null });
                    }}
                    placeholder="Ví dụ: 500000"
                    placeholderTextColor={colors.muted}
                    style={styles.input}
                  />
                </View>
              </View>
            ) : null}

            {/* Missing list */}
            {decl.status === 'approved' && decl.missing.length > 0 ? (
              <View testID={`part-${decl.id}-missing`} style={styles.missingBox}>
                <View style={styles.missingHead}>
                  <AlertCircle size={15} strokeWidth={iconStroke} color={colors.tone.warning.fg} />
                  <Text style={styles.missingTitle}>{`Còn thiếu ${decl.missing.length} mục để xác nhận đã lắp`}</Text>
                </View>
                {decl.missing.map((code) => (
                  <Text key={code} style={styles.missingItem}>
                    • {MISSING_LABEL[code] ?? code}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        );
      })}

      {/* Modal nhập lý do không dùng linh kiện */}
      <Modal
        visible={!!notUsedTarget}
        transparent
        animationType="slide"
        onRequestClose={() => setNotUsedTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <Text accessibilityRole="header" style={styles.modalTitle}>
                Không dùng linh kiện
              </Text>
              <Pressable
                testID="part-not-used-close"
                accessibilityRole="button"
                accessibilityLabel="Đóng"
                onPress={() => setNotUsedTarget(null)}
                hitSlop={6}
                style={styles.closeBtn}
              >
                <X size={20} strokeWidth={iconStroke} color={colors.textSecondary} />
              </Pressable>
            </View>
            <Text style={styles.modalSub}>
              {notUsedTarget ? `Ghi lý do không sử dụng "${notUsedTarget.name}" để khách hàng nắm thông tin.` : ''}
            </Text>
            <TextInput
              testID="part-not-used-reason-input"
              accessibilityLabel="Lý do không dùng linh kiện"
              value={notUsedReason}
              onChangeText={(text) => {
                setNotUsedReason(text);
                if (notUsedError) setNotUsedError(null);
              }}
              placeholder="Ví dụ: Kiểm tra lại tụ cũ vẫn hoạt động tốt"
              placeholderTextColor={colors.muted}
              maxLength={500}
              multiline
              style={[styles.input, styles.reasonInput]}
            />
            {notUsedError ? (
              <Text accessibilityRole="alert" style={styles.errorText}>{notUsedError}</Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                testID="part-not-used-cancel"
                accessibilityRole="button"
                onPress={() => setNotUsedTarget(null)}
                style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryActionText}>Hủy</Text>
              </Pressable>
              <Pressable
                testID="part-not-used-confirm"
                accessibilityRole="button"
                disabled={!!busyKey}
                onPress={() => void submitNotUsed()}
                style={({ pressed }) => [styles.primaryAction, pressed && styles.pressed, !!busyKey && styles.disabled]}
              >
                <Text style={styles.primaryActionText}>Xác nhận không dùng</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 14,
  },
  listCard: { gap: 10 },
  listName: { flex: 1, minWidth: 0 },
  listHead: { gap: 4, paddingBottom: 2 },
  listProgress: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  partTitle: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  metaBox: {
    backgroundColor: colors.background,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 6,
  },
  metaRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  metaLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  metaValue: {
    flex: 1,
    textAlign: 'right',
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  metaValueBold: { fontWeight: '700' },
  readyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.tone.success.bg,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  readyText: { flex: 1, color: colors.tone.success.text, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  notUsedNoteBox: {
    backgroundColor: colors.background,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  notUsedNoteText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  listActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  listActionText: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  badge: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center', flexShrink: 0 },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  detailWrap: { gap: spacing.sm },
  savingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2, minHeight: 22 },
  savingRowIdle: { opacity: 0 },
  savingText: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  stepHeader: { gap: 4 },
  stepTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepNumPill: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stepNumText: { color: colors.primaryStrong, fontSize: 12, lineHeight: 16, fontWeight: '700' },
  blockTitle: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  blockHint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  photoBlock: { gap: 8 },
  photoGalleryWrap: {
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  cameraBtn: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primaryStrong,
    backgroundColor: colors.primarySoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
  },
  cameraBtnText: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  checkRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  checkLabel: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  field: { gap: 6 },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  fieldLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  amountPreview: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 16,
    backgroundColor: colors.background,
  },
  reasonInput: { minHeight: 92, paddingTop: 10, textAlignVertical: 'top' },
  radioList: { gap: 8 },
  radioOption: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
  },
  radioOptionSelected: { borderColor: colors.primaryStrong, backgroundColor: colors.primarySoft },
  radioLabel: { flex: 1, color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  radioLabelSelected: { color: colors.primaryStrong, fontWeight: '600' },
  missingBox: {
    backgroundColor: colors.tone.warning.bg,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  missingHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  missingTitle: { color: colors.tone.warning.text, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  missingItem: { color: colors.tone.warning.text, fontSize: 13, lineHeight: 19 },
  footerSummary: { color: colors.tone.warning.text, fontSize: 12, lineHeight: 17, fontWeight: '600', textAlign: 'center' },
  footerSummaryReady: { color: colors.tone.success.text },
  primaryAction: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: colors.primaryStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  primaryActionText: { color: colors.surface, fontSize: 14, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  secondaryAction: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  secondaryActionText: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  errorBanner: {
    backgroundColor: colors.tone.danger.bg,
    borderLeftWidth: 4,
    borderLeftColor: colors.tone.danger.fg,
    borderRadius: 12,
    padding: spacing.md,
  },
  errorBannerText: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  bannerRetry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  bannerRetryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  errorText: { color: colors.error, fontSize: 13, lineHeight: 18 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: spacing.md,
    gap: 12,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  modalSub: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  modalActions: { flexDirection: 'row', gap: 8, paddingTop: 4 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
});

/** The look of the technician's part records, reused by the read-only record the customer and the technician open after the handover. */
export const partRecordStyles = {
  card: styles.card, listCard: styles.listCard, cardHead: styles.cardHead, iconTile: styles.iconTile, partTitle: styles.partTitle,
  listName: styles.listName, badge: styles.badge, badgeText: styles.badgeText, detailWrap: styles.detailWrap,
  listActionRow: styles.listActionRow, listActionText: styles.listActionText, pressed: styles.pressed,
};
