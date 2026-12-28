import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { Image, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { sameOrderSession, type OrderSessionKey } from '../domain/order-session.types';
import { isHistoricalOrder, type CostRequest, type TechnicianOrderItem } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useCustomerExtraCostDecision } from './useCustomerExtraCostDecision';
import { canCustomerReportCost, isCostExpired, isCostUnderReview, latestCostClosedByReview } from '../domain/extra-cost-dispute';
import { getRestoredExtraRecovery } from '../domain/extra-and-parts-recovery';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { extraGrandTotal } from '../shared/cost-totals';
import ExtraCostCase, { costReportItems } from '../shared/ExtraCostCase';
import QuoteReportSheet, { type QuoteReportReceipt } from '../shared/QuoteReportSheet';
import { quoteMoneyText } from '../shared/DecisionSummary';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { partSourceLabel, partWarrantyText } from '../shared/PartDeclarationEditor';
import { Info } from 'lucide-react-native';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import PillText from '../../../components/PillText';

interface FrozenConfirmSheet {
  costId: string;
  action: 'approve' | 'reject';
  ownerKey: string | null;
  key: OrderSessionKey;
  signature: string;
}

const UNREADABLE_RETRY_MS = 8000;
export const EXTRA_DECISION_OFFLINE = 'Mạng chập chờn nên chưa tải được đơn. Ứng dụng sẽ tự tải lại khi có mạng.';
const costTotal = (c: CostRequest | null | undefined): number | null => extraGrandTotal(c);

export default function ExtraDecisionScreen() {
  const { key, snapshot, refresh, loadResource, journal } = useOrderSession();
  const navigation = useNavigation<any>();
  const focused = useIsFocused();
  const { controller, state } = useCustomerExtraCostDecision();

  useLoadUnloadedResources(snapshot, ['extras'], loadResource);
  const [viewingPhoto, setViewingPhoto] = useState<string | null>(null);
  const [photoFailedFor, setPhotoFailedFor] = useState<string[]>([]);
  const photoRetried = useRef<Set<string>>(new Set());
  // The photo links live for minutes only: one silent reload gets fresh ones, a second failure is shown to the customer.
  const onPhotoError = (costId: string) => {
    if (!photoRetried.current.has(costId)) { photoRetried.current.add(costId); void refresh('manual'); return; }
    setPhotoFailedFor(ids => (ids.includes(costId) ? ids : [...ids, costId]));
  };

  // A refresh ("loading") or a failed read (offline) is not "cannot open": the last good read of this session stays on
  // screen, decisions wait, and the order is read again by itself (same rule as the technician's proposal screen).
  const [held, setHeld] = useState<{ key: typeof key; order: TechnicianOrderItem | null; extras: CostRequest[] | null }>({ key, order: null, extras: null });
  const heldValid = held.key === key || (!!held.key && !!key && sameOrderSession(held.key, key));
  const readyOrder = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const readyExtras = snapshot?.resources.extras.status === 'ready' && Array.isArray(snapshot.resources.extras.data) ? snapshot.resources.extras.data as unknown as CostRequest[] : null;
  if (!heldValid || (readyOrder && readyOrder !== held.order) || (readyExtras && readyExtras !== held.extras)) {
    setHeld({ key, order: readyOrder ?? (heldValid ? held.order : null), extras: readyExtras ?? (heldValid ? held.extras : null) });
  }
  const orderUnreadable = snapshot?.order.status === 'error';
  const orderReading = snapshot?.order.status === 'loading';
  const offline = orderUnreadable || snapshot?.resources.extras.status === 'error';
  useEffect(() => {
    if (!focused || !key || snapshot?.access !== 'current' || !offline) return;
    const timer = setInterval(() => { void refresh('focus'); }, UNREADABLE_RETRY_MS);
    return () => clearInterval(timer);
  }, [focused, key, snapshot?.access, offline, refresh]);
  const orderValue = readyOrder ?? ((orderUnreadable || orderReading) && heldValid ? held.order : null);
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = focused && !!key && !!order && snapshot?.access === 'current' && sameOrderSession(snapshot.key, key) && key.role === 'customer' && order.id === key.serviceOrderId;
  const ownerKey = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;

  // Lấy danh sách các đề xuất phát sinh đang chờ duyệt
  const extrasResource = snapshot?.resources.extras;
  const heldExtras = heldValid ? held.extras : null;
  // The answer to a report that was just sent, until the next read brings the case.
  const [reported, setReported] = useState<({ costId: string } & QuoteReportReceipt) | null>(null);
  const [reporting, setReporting] = useState(false);
  const readExtras = useMemo(() => {
    return extrasResource && extrasResource.status === 'ready' && Array.isArray(extrasResource.data)
      ? (extrasResource.data as unknown as CostRequest[])
      : heldExtras ?? [];
  }, [extrasResource, heldExtras]);
  const rawExtras = useMemo(() => readExtras.map(cost => (reported?.costId === cost.id && !cost.dispute
    ? { ...cost, dispute: { supportCaseId: reported.supportCaseId, caseCode: reported.caseCode, status: 'OPEN' as const, conclusionText: null, decidedAt: null } }
    : cost)), [readExtras, reported]);

  const supersededIds = useMemo(() => new Set(rawExtras.map((e) => e.supersedesId).filter(Boolean)), [rawExtras]);

  const pendingProposals = useMemo(() => {
    if (!current) return [];
    return rawExtras.filter(
      (e) =>
        e.serviceOrderId === key?.serviceOrderId &&
        !supersededIds.has(e.id) &&
        String(e.status).toUpperCase() === 'PENDING_APPROVAL',
    );
  }, [current, rawExtras, key?.serviceOrderId, supersededIds]);

  const [activeCostId, setActiveCostId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<FrozenConfirmSheet | null>(null);
  const [draftKey, setDraftKey] = useState(key);
  const [draftCurrent, setDraftCurrent] = useState(current);
  if (draftCurrent !== current || !(draftKey === key || !!key && sameOrderSession(draftKey, key))) {
    setDraftCurrent(current);
    setDraftKey(key);
    setActiveCostId(null);
    setSheet(null);
    setReporting(false);
  }

  // Chọn proposal đầu tiên nếu chưa chọn hoặc id đã chọn không còn trong list
  const selectedCost = useMemo(() => {
    if (!pendingProposals.length) return null;
    if (activeCostId) {
      const found = pendingProposals.find((p) => p.id === activeCostId);
      if (found) return found;
    }
    // One that waits for the customer comes before one the manager is looking at.
    return pendingProposals.find((p) => !isCostUnderReview(p)) ?? pendingProposals[0];
  }, [pendingProposals, activeCostId]);

  const targetKey = selectedCost ? selectedCost.id : null;
  const signature = JSON.stringify(selectedCost);
  const [selectionTarget, setSelectionTarget] = useState(targetKey);
  if (selectionTarget !== targetKey) { setSelectionTarget(targetKey); setSheet(null); setReporting(false); }
  const sheetValid = current && sheet !== null && sameOrderSession(sheet.key, key) && sheet.ownerKey === ownerKey && sheet.costId === targetKey && sheet.signature === signature;

  const recovery = useMemo(
    () => (key && snapshot ? getRestoredExtraRecovery(journal, key, snapshot) : { hasRecovery: false as const, isUnresolved: false as const }),
    [journal, key, snapshot],
  );
  const showRecovery = recovery.hasRecovery && recovery.isUnresolved && recovery.operation === 'extra-decision';
  const recoveryIntentId = recovery.hasRecovery && recovery.isUnresolved ? recovery.intentId : null;

  const underReview = isCostUnderReview(selectedCost);
  const isExpired = selectedCost ? isCostExpired(selectedCost) : false;
  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const verifyAvailable = state.phase === 'unknown' || showRecovery;
  const frozen = busy || state.phase === 'unknown' || showRecovery;
  const resolved = state.phase === 'resolved' && (!selectedCost || state.targetCostId === targetKey);
  const canDecide = current && !offline && !orderReading && order?.status === 'UNDER_REPAIR' && !order.completionRequestedAt && !!selectedCost && !underReview && !isExpired && !frozen && !resolved;
  const latest = useRef({ key, current, sheet, sheetValid, canDecide, busy, targetKey, signature });
  useLayoutEffect(() => { latest.current = { key, current, sheet, sheetValid, canDecide, busy, targetKey, signature }; });
  const appliedTarget = useRef(targetKey);
  useLayoutEffect(() => {
    if (appliedTarget.current === targetKey || busy || frozen) return;
    appliedTarget.current = targetKey;
    if (targetKey) controller.reset();
  }, [controller, targetKey, busy, frozen]);
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.extras.status === 'loading';

  const openConfirm = (action: 'approve' | 'reject') => {
    if (!canDecide || !selectedCost || !key || !latest.current.canDecide || latest.current.targetKey !== selectedCost.id || latest.current.signature !== signature || !sameOrderSession(latest.current.key, key)) return;
    controller.prepareDecision(key, selectedCost.id, action);
    setSheet({
      costId: selectedCost.id,
      action,
      ownerKey,
      key: { ...key }, signature,
    });
  };

  const cancelConfirm = () => {
    controller.reset();
    setSheet(null);
    latest.current = { ...latest.current, sheet: null };
  };

  const submitConfirm = () => {
    const live = latest.current;
    if (!sheet || !key || !sheetValid || live.sheet !== sheet || !live.sheetValid || !live.canDecide || live.busy || !sameOrderSession(live.key, sheet.key)) return;
    const action = sheet.action;
    setSheet(null);
    latest.current = { ...live, sheet: null };
    void controller.submitDecision(sheet.key, sheet.costId, action);
  };

  const onPrimary = () => {
    if (busy) return;
    if (verifyAvailable) {
      if (recoveryIntentId && key) {
        void controller.verify(key, recoveryIntentId);
      } else {
        // The marker behind "unknown" is gone (expired or settled elsewhere): nothing is left to check, so unlock and read again.
        controller.reset();
        void refresh('manual');
      }
      return;
    }
    if (resolved) {
      navigation.navigate('OrderTask');
      return;
    }
    openConfirm('approve');
  };

  const onBack = () => {
    if (sheetValid && sheet) {
      cancelConfirm();
      return;
    }
    navigation.goBack();
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title="Chi phí phát sinh" onBack={() => navigation.goBack()}>
        <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Chi phí phát sinh không được tải cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  // Nothing waits because the manager's conclusion closed the last proposal: say so instead of "nothing to handle".
  const closedByReview = selectedCost ? null : latestCostClosedByReview(rawExtras.filter(e => e.serviceOrderId === key?.serviceOrderId));
  // The customer reported missing parts and this is the technician's parts-only answer: wording is about the part, not extra work.
  const partsUpdate = !!order?.handoverUpdateRequestedAt && !!selectedCost && Number(selectedCost.totalLaborDelta) === 0 && Number(selectedCost.totalPartsDelta) > 0;

  return (
    <TaskScreenShell
      title={partsUpdate ? 'Linh kiện bổ sung' : 'Chi phí phát sinh'}
      stage={3}
      onBack={onBack}
      secondary={
        sheetValid && sheet
          ? {
              label: 'Hủy',
              testID: 'extra-confirm-cancel',
              disabled: busy,
              onPress: cancelConfirm,
            }
          : resolved || underReview || state.phase === 'unknown' || showRecovery
            ? {
                label: 'Làm mới dữ liệu',
                testID: 'task-refresh',
                disabled: busy || refreshing,
                onPress: () => {
                  if (!busy && !refreshing) void refresh('manual');
                },
              }
            : {
                label: partsUpdate ? 'Từ chối linh kiện' : 'Từ chối phát sinh',
                testID: 'extra-reject',
                disabled: !canDecide,
                accessibilityHint: 'Từ chối chi phí phát sinh nhưng vẫn tiếp tục sửa chữa theo phạm vi cũ',
                onPress: () => openConfirm('reject'),
              }
      }
      primary={
        sheetValid && sheet
          ? {
              label: sheet.action === 'approve' ? 'Xác nhận duyệt' : 'Xác nhận từ chối',
              testID: 'extra-confirm-submit',
              disabled: busy,
              accessibilityHint: sheet.action === 'approve' ? 'Duyệt chi phí phát sinh chưa phải thanh toán ngay' : 'Từ chối phát sinh và tiếp tục sửa chữa ban đầu',
              onPress: submitConfirm,
            }
          : {
              label: busy
                ? 'Đang xử lý…'
                : verifyAvailable
                  ? 'Kiểm tra lại'
                  : resolved
                    ? 'Tiếp tục'
                    : underReview ? 'FixHome đang xem xét'
                    : partsUpdate ? 'Duyệt linh kiện' : 'Duyệt chi phí',
              testID: verifyAvailable ? 'extra-verify' : resolved ? 'extra-continue' : 'extra-approve',
              disabled: busy || (!canDecide && !verifyAvailable && !resolved),
              accessibilityHint: 'Duyệt chi phí phát sinh bổ sung',
              onPress: onPrimary,
            }
      }
    >
      {showRecovery && state.phase !== 'resolved' && (
        <ReadOnlyNotice>
          Chưa rõ quyết định chi phí phát sinh lần trước đã gửi chưa. Nhấn “Kiểm tra lại”.
          {recovery.intentId && (
            <TouchableOpacity
              testID="extra-recovery-verify"
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                if (!busy && key) void controller.verify(key, recovery.intentId);
              }}
              style={styles.recoveryButton}
            >
              <Text style={styles.recoveryButtonText}>Kiểm tra lại từ máy chủ</Text>
            </TouchableOpacity>
          )}
        </ReadOnlyNotice>
      )}

      {offline ? (
        <View testID="extra-offline" style={{ gap: spacing.sm }}>
          <ReadOnlyNotice tone="error">{EXTRA_DECISION_OFFLINE}</ReadOnlyNotice>
          <TouchableOpacity testID="extra-offline-retry" accessibilityRole="button" disabled={refreshing} onPress={() => { if (!refreshing) void refresh('manual'); }}
            style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
            <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {(!state.targetCostId || state.targetCostId === targetKey || frozen) && state.error && <ReadOnlyNotice>{state.error}</ReadOnlyNotice>}
      {resolved && state.actionSuccess && <ReadOnlyNotice>{state.actionSuccess}</ReadOnlyNotice>}

      {pendingProposals.length > 1 && (
        <View style={styles.multiProposalCard} testID="extra-proposal-selector">
          <Text style={styles.multiProposalTitle}>
            Có {pendingProposals.length} đề xuất phát sinh {pendingProposals.some(isCostUnderReview) ? 'chưa quyết định' : 'đang chờ duyệt'}:
          </Text>
          <View style={styles.proposalTabs}>
            {pendingProposals.map((prop, idx) => {
              const isSelected = selectedCost?.id === prop.id;
              return (
                <TouchableOpacity
                  key={prop.id}
                  testID={`extra-select-proposal-${prop.id}`}
                  accessibilityRole="button"
                  disabled={frozen}
                  accessibilityState={{ selected: isSelected, disabled: frozen }}
                  style={[styles.proposalTab, isSelected && styles.proposalTabSelected]}
                  onPress={() => {
                    if (!frozen) {
                      setActiveCostId(prop.id);
                      controller.reset();
                      setSheet(null);
                      latest.current = { ...latest.current, sheet: null };
                    }
                  }}
                >
                  <Text style={[styles.proposalTabText, isSelected && styles.proposalTabTextSelected]}>
                    Đề xuất #{idx + 1} ({quoteMoneyText(costTotal(prop))})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}

      {selectedCost ? (
        <>
          {selectedCost.dispute ? <ExtraCostCase cost={selectedCost} role="customer" /> : null}
          <View style={styles.card}>
            <DetailRow label="Lý do phát sinh" value={selectedCost.reason || 'Kỹ thuật viên không ghi lý do'} />
            {selectedCost.expiresAt && !underReview ? (
              <DetailRow
                label="Hạn duyệt"
                value={`${vnDateTimeString(selectedCost.expiresAt)}${isExpired ? ' (Đã hết hạn)' : ''}`}
              />
            ) : null}
          </View>

          {isExpired && (
            <ReadOnlyNotice>
              Đề xuất chi phí phát sinh này đã hết hạn duyệt theo thời gian từ máy chủ. Bạn không thể duyệt hoặc từ chối đề xuất này nữa.
            </ReadOnlyNotice>
          )}

          {sheetValid && sheet ? (
            <View style={styles.confirmBox} testID="extra-confirm-sheet">
              <Text style={styles.confirmHeader}>
                {sheet.action === 'approve' ? 'Xác nhận duyệt chi phí' : 'Xác nhận từ chối chi phí'}
              </Text>
              {sheet.action === 'approve' ? (
                <Text style={styles.confirmText}>
                  {partsUpdate
                    ? `Duyệt chưa phải thanh toán ngay. Số tiền ${quoteMoneyText(costTotal(selectedCost))} được cộng vào hóa đơn sau khi thợ bàn giao lại.`
                    : `Duyệt chi phí phát sinh chưa phải thanh toán ngay. Số tiền ${quoteMoneyText(costTotal(selectedCost))} sẽ được cộng vào hóa đơn cuối cùng khi hoàn tất sửa chữa.`}
                </Text>
              ) : (
                <Text style={styles.confirmText}>
                  {partsUpdate
                    ? 'Linh kiện này sẽ không tính vào hóa đơn. Thợ sẽ cập nhật hồ sơ và bàn giao lại.'
                    : 'Từ chối chi phí phát sinh không hủy đơn sửa chữa gốc. Kỹ thuật viên sẽ tiếp tục thực hiện công việc theo phạm vi đã thống nhất ban đầu.'}
                </Text>
              )}
            </View>
          ) : null}

          {(selectedCost.items ?? []).length > 0 ? <View style={styles.card}>
            <Text style={styles.sectionTitle}>Chi tiết hạng mục phát sinh</Text>
            {(selectedCost.items ?? []).map((it, idx) => {
              const lineTotal = typeof it.lineTotal === 'number'
                ? it.lineTotal
                : (it.unitPrice ?? 0) * (it.quantity ?? 1);
              return (
                <View key={it.id || String(idx)} style={styles.itemRow} testID={`extra-item-${it.id || idx}`}>
                  <View style={styles.itemMain}>
                    <Text style={styles.itemDescription}>{it.description}</Text>
                    <Text style={styles.itemSubtext}>
                      {it.priceSource === 'catalog' ? 'Giá niêm yết FixHome' : it.priceSource === 'custom' ? 'Giá thợ tự đề xuất' : 'Công thợ'} · {it.quantity ?? 1} x {formatVnd(it.unitPrice ?? 0)}
                    </Text>
                    {it.priceSource === 'catalog' && it.scopeSnapshot ? <Text style={styles.itemSubtext}>Phạm vi: {it.scopeSnapshot}</Text> : null}
                  </View>
                  <Text style={styles.itemLineTotal}>{formatVnd(lineTotal)}</Text>
                </View>
              );
            })}
          </View> : null}

          {selectedCost.evidenceUrls?.length ? (
            <View style={styles.card} testID="extra-evidence">
              <Text style={styles.sectionTitle}>Ảnh kỹ thuật viên đính kèm</Text>
              <View style={styles.photoGrid}>
                {selectedCost.evidenceUrls.map((url, index) => (
                  <TouchableOpacity key={url} testID={`extra-evidence-${index}`} accessibilityRole="button" accessibilityLabel={`Xem ảnh đính kèm ${index + 1}`}
                    onPress={() => setViewingPhoto(url)} style={styles.photoTile}>
                    <Image source={{ uri: url }} accessibilityIgnoresInvertColors style={styles.photo} onError={() => onPhotoError(selectedCost.id)} />
                  </TouchableOpacity>
                ))}
              </View>
              {photoFailedFor.includes(selectedCost.id) ? <Text testID="extra-evidence-error" style={styles.itemSubtext}>Không tải được ảnh. Hãy thử mở lại màn này sau ít phút.</Text> : null}
            </View>
          ) : null}

          {selectedCost.partDeclarations?.length ? (
            <View style={styles.card} testID="extra-part-declarations">
              <Text style={styles.sectionTitle}>Linh kiện và vật tư</Text>
              {selectedCost.partDeclarations.map((part, idx) => {
                const supplied = String(part.source) === 'customer_supplied';
                return (
                  <View key={part.id || `part-${idx}`} style={styles.itemRow}>
                    <View style={styles.itemMain}>
                      <Text style={styles.itemDescription}>{part.name}</Text>
                      <Text style={styles.itemSubtext}>
                        {`${part.brandModel ? `${part.brandModel} · ` : ''}SL ${part.quantity} · ${partSourceLabel(part.source)}${partWarrantyText(part) ? ` · ${partWarrantyText(part)}` : ''}`}
                      </Text>
                    </View>
                    {supplied ? (
                      <PillText style={styles.suppliedTag}>Khách có sẵn</PillText>
                    ) : (
                      <Text style={styles.itemLineTotal}>{formatVnd(part.referencePriceVnd)}</Text>
                    )}
                  </View>
                );
              })}
              <View style={styles.partsFootnoteBox}>
                <Info size={14} strokeWidth={iconStroke} color={colors.tone.info.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <Text style={styles.partsFootnote}>
                  Tiền linh kiện đã nằm trong tổng thanh toán, bạn trả một lần cho FixHome. Linh kiện không khai báo thì FixHome chỉ chịu trách nhiệm tiền công.
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.card} testID="extra-total-amount">
            <DetailRow
              label="Tổng tiền phát sinh"
              value={quoteMoneyText(costTotal(selectedCost))}
            />
          </View>
          {canDecide && !sheetValid && canCustomerReportCost(selectedCost) ? (
            <TouchableOpacity testID="extra-report" accessibilityRole="button" onPress={() => setReporting(true)} style={styles.reportButton}>
              <Text style={styles.reportText}>Báo chi phí phát sinh không hợp lý</Text>
            </TouchableOpacity>
          ) : null}
          <QuoteReportSheet key={selectedCost.id} target="additional_cost" quotationId={selectedCost.id} title="Báo chi phí phát sinh không hợp lý"
            visible={reporting && !underReview} onClose={() => setReporting(false)}
            hint="Quản lý dịch vụ sẽ xem khoản này và phản hồi. Trong lúc chờ, bạn chưa cần đồng ý hay từ chối. Phần việc đã duyệt vẫn tiếp tục."
            items={costReportItems(selectedCost)}
            onReported={(receipt) => { setActiveCostId(selectedCost.id); setReported({ costId: selectedCost.id, ...receipt }); setSheet(null); void refresh('manual'); }} />
        </>
      ) : closedByReview ? <ExtraCostCase cost={closedByReview} role="customer" /> : (
        <ReadOnlyNotice>Hiện không có đề xuất chi phí phát sinh nào cần xử lý.</ReadOnlyNotice>
      )}
      <Modal visible={!!viewingPhoto} transparent animationType="fade" onRequestClose={() => setViewingPhoto(null)}>
        <View style={styles.viewerBackdrop}>
          {viewingPhoto ? <Image testID="extra-evidence-large" source={{ uri: viewingPhoto }} resizeMode="contain" accessibilityIgnoresInvertColors style={styles.viewerImage} /> : null}
          <TouchableOpacity testID="extra-evidence-close" accessibilityRole="button" accessibilityLabel="Đóng ảnh" onPress={() => setViewingPhoto(null)} style={styles.viewerClose}>
            <Text style={styles.viewerCloseText}>Đóng</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  reportButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: spacing.md },
  reportText: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  multiProposalCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  multiProposalTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  proposalTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  proposalTab: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  proposalTabSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  proposalTabText: {
    fontSize: 14,
    color: colors.text,
    fontWeight: '500',
  },
  proposalTabTextSelected: {
    color: colors.primaryStrong,
    fontWeight: '700',
  },
  confirmBox: {
    backgroundColor: colors.tone.warning.bg,
    borderColor: colors.tone.warning.fg,
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  confirmHeader: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.tone.warning.text,
    marginBottom: 4,
  },
  confirmText: {
    fontSize: 14,
    color: colors.text,
    lineHeight: 20,
  },
  recoveryButton: {
    marginTop: 8,
    minHeight: 48,
    justifyContent: 'center',
  },
  recoveryButtonText: {
    color: colors.primaryStrong,
    fontSize: 15,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  itemMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemDescription: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  itemSubtext: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  itemLineTotal: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: spacing.md },
  photoTile: { width: 96, height: 96, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.divider },
  photo: { width: '100%', height: '100%' },
  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', justifyContent: 'center', padding: spacing.md },
  viewerImage: { width: '100%', height: '80%' },
  viewerClose: { minHeight: 48, justifyContent: 'center', alignSelf: 'center' },
  viewerCloseText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  suppliedTag: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  partsFootnoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginVertical: spacing.sm,
    backgroundColor: colors.tone.info.bg,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  partsFootnote: {
    flex: 1,
    fontSize: 12,
    color: colors.tone.info.text,
    lineHeight: 17,
  },
});
