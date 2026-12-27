import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { additionalCostStatusLabel, type AdditionalCostStatus } from '../../../screens/customer/order-additional-costs';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { isHistoricalOrder, ordersApi, type CreateAdditionalCostPayload, type CreateAdditionalCostItem, type CostRequest, type ExtraLaborOption, type TechnicianOrderItem } from '../../../api/orders.api';
import { servicesApi, type CategoryItem } from '../../../api/services.api';
import { fetchAllCatalogServices } from '../../../screens/customer/service-catalog';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { sameOrderSession } from '../domain/order-session.types';
import { QUOTE_MAX_ITEMS, QUOTE_NOTE_MAX, validateQuotationPayload } from './technician-quotation-controller';

import { useTechnicianExtraCost } from './useTechnicianExtraCost';
import { EXTRA_NETWORK_UNREAD } from './technician-extra-cost-controller';
import { getRestoredExtraRecovery } from '../domain/extra-and-parts-recovery';
import { canReviseCost, isCostUnderReview } from '../domain/extra-cost-dispute';
import ExtraCostCase from '../shared/ExtraCostCase';
import {
  costItemRowFromOption,
  costItemRowToPayloadItem,
  costItemRowSubtotal,
  createCostItemRow,
  isBlankCostItemRow,
  validateCostItemRows,
  type CostItemFieldErrors,
  type CostItemRow,
} from '../shared/CostItemEditor';
import { ConfirmSummary } from '../shared/ConfirmSummary';
import PartDeclarationEditor, {
  partFeeNote,
  partPolicyHint,
  partRowsToInputs,
  partRowsTotal,
  partSourceLabel,
  partViewToRow,
  validatePartDeclarationRows,
  type PartDeclarationFieldErrors,
  type PartDeclarationRow,
} from '../shared/PartDeclarationEditor';
import { EVIDENCE_MAX, EvidencePhotoPicker } from './EvidencePhotoPicker';
import { AddActionPair, LaborCard, Section } from './QuotationItemCards';
import { ExtraLaborPicker } from './ExtraLaborPicker';
import { captureCameraPhoto } from './camera-capture';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { extraGrandTotal } from '../shared/cost-totals';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import PillText from '../../../components/PillText';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';

export const EXTRA_REASON_MAX = 2000;
const UNREADABLE_RETRY_MS = 8000;
export const OFFLINE_NOTICE = 'Mạng chập chờn nên chưa tải được đơn. Nội dung bạn nhập vẫn được giữ, ứng dụng sẽ tự tải lại khi có mạng.';
// Compare the same private server asset across renewed short-lived signatures.
const evidenceAsset = (url: string) => url.replace(/\/s--[^/]+\//, '/').split('?')[0];

const newLabor = (): CostItemRow => ({ ...createCostItemRow(), quantity: '1' });

/** `partsUpdate`: the page opened when the customer reported missing or wrong parts at the handover; parts only, no labour. */
export default function ExtraProposalScreen({ partsUpdate = false }: { partsUpdate?: boolean } = {}) {
  const { key, snapshot, refresh, loadResource, journal } = useOrderSession();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { controller, state } = useTechnicianExtraCost();

  const focused = useIsFocused();
  const revisingCostId: string | undefined = route.params?.proposalId ?? route.params?.costId;
  useLoadUnloadedResources(snapshot, ['extras', 'evidence'], loadResource);
  // A refresh drops the order and the extras to "loading", and a failed read (offline, timeout) to "error": neither is a
  // revocation. The last good read of this same session is kept so the form and what was typed stay (bug confirmed 27/12:
  // airplane mode wiped the draft and said the technician was not the assignee). Only a successful read decides ownership.
  const [held, setHeld] = useState<{ key: typeof key; order: TechnicianOrderItem | null; extras: CostRequest[] | null }>({ key, order: null, extras: null });
  const heldValid = held.key === key || (!!held.key && !!key && sameOrderSession(held.key, key));
  const readyOrder = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const readyExtras = snapshot?.resources.extras.status === 'ready' ? snapshot.resources.extras.data : null;
  if (!heldValid || (readyOrder && readyOrder !== held.order) || (readyExtras && readyExtras !== held.extras)) {
    setHeld({ key, order: readyOrder ?? (heldValid ? held.order : null), extras: readyExtras ?? (heldValid ? held.extras : null) });
  }
  const orderUnreadable = snapshot?.order.status === 'error';
  const orderReading = snapshot?.order.status === 'loading';
  const orderValue = readyOrder ?? ((orderUnreadable || orderReading) && heldValid ? held.order : null);
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const owns = !!key && !!order && snapshot?.access === 'current' && sameOrderSession(snapshot.key, key) && key.role === 'technician' && order.id === key.serviceOrderId && order.technician?.id === key.userId;
  const current = focused && owns;
  const isUnderRepair = order?.status === 'UNDER_REPAIR' && !order.completionRequestedAt;
  const extrasResource = snapshot?.resources.extras;
  const extrasUnreadable = extrasResource?.status === 'error';
  const rawExtras = readyExtras ?? (heldValid && held.extras ? held.extras : []);
  // While the order or the extras cannot be read, nothing is sent; the screen says why and reads again by itself.
  const offline = orderUnreadable || extrasUnreadable;
  const revisingTarget = rawExtras.find(c => c.id === revisingCostId && c.serviceOrderId === key?.serviceOrderId && c.technicianId === key?.userId) ?? null;
  const canRevise = !revisingCostId || (!!revisingTarget && canReviseCost(revisingTarget, rawExtras));
  const replacedIds = new Set(rawExtras.map(c => c.supersedesId).filter(Boolean));
  const history = rawExtras
    .filter(c => c.serviceOrderId === key?.serviceOrderId && c.technicianId === key?.userId)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  const baseTitle = partsUpdate ? 'Cập nhật linh kiện' : 'Đề xuất chi phí phát sinh';
  const [initialRow] = useState(newLabor);
  const [rows, setRows] = useState<CostItemRow[]>([initialRow]);
  const [partRows, setPartRows] = useState<PartDeclarationRow[]>([]);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [evidenceRefs, setEvidenceRefs] = useState<string[]>([]);
  const [expandedKey, setExpandedKey] = useState<string | null>(initialRow.key);
  const [confirmation, setConfirmation] = useState<{ payload: CreateAdditionalCostPayload; key: NonNullable<typeof key>; revision: string | undefined; signature: string } | null>(null);
  // The summary the technician just confirmed: stays on screen while sending and after it is sent, instead of falling back to the empty form.
  const [submitted, setSubmitted] = useState<(NonNullable<typeof confirmation> & { from: typeof state }) | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, CostItemFieldErrors>>({});
  const [partErrors, setPartErrors] = useState<Record<string, PartDeclarationFieldErrors>>({});
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [pendingPhotoId, setPendingPhotoId] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ open: boolean; options: ExtraLaborOption[]; categories: CategoryItem[]; loading: boolean; error: string | null; loaded: boolean }>({ open: false, options: [], categories: [], loading: false, error: null, loaded: false });
  const [draftScope, setDraftScope] = useState({ key, revision: revisingCostId, current: owns, hydrated: false });
  const evidence = current && snapshot?.resources.evidence.status === 'ready' ? snapshot.resources.evidence.data.filter(e => e.serviceOrderId === key?.serviceOrderId && e.uploaderId === key?.userId && (e.type === 'BEFORE' || e.type === 'AFTER' || e.type === 'ADDITIONAL') && /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/authenticated\/s--[^/]+\//.test(e.mediaUrl)) : [];
  // Prefill exactly once per owned revision. Never infer the latest root.
  // The draft belongs to the order session, not to the focus: going to the camera and back keeps it.
  if (!(draftScope.key === key || !!key && sameOrderSession(draftScope.key, key)) || draftScope.current !== owns || draftScope.revision !== revisingCostId || (!draftScope.hydrated && owns && canRevise && !!revisingTarget)) {
    const target = owns && canRevise ? revisingTarget : null;
    // Only labor goes back into the form; non-labor rows of an older proposal are dropped.
    const kept = target?.items.filter(i => String(i.type).toLowerCase() === 'labor') ?? [];
    const next = kept.length ? kept.map(rawItem => { const item = rawItem as unknown as CreateAdditionalCostItem; return ({
      ...createCostItemRow(),
      description: item.description, quantity: String(item.quantity), unitPrice: String(item.unitPrice),
      laborWarrantyDays: item.warrantyDays == null ? '' : String(item.warrantyDays),
      ...(rawItem.priceSource === 'catalog' && rawItem.serviceId ? { serviceId: rawItem.serviceId, variantCode: rawItem.variantCode ?? null, scopeVi: rawItem.scopeSnapshot ?? null } : {}),
    } as CostItemRow); }) : [newLabor()];
    setDraftScope({ key, revision: revisingCostId, current: owns, hydrated: !!target });
    setRows(next);
    setPartRows((target?.partDeclarations ?? []).map(partViewToRow));
    setExpandedKey(next[0].key); setReason(target?.reason ?? '');
    setNote((target as (CostRequest & { note?: string }) | null)?.note ?? '');
    setEvidenceRefs(target?.evidenceUrls ?? []);
    setConfirmation(null); setSubmitted(null); setFormError(null); setRowErrors({}); setPartErrors({}); setReasonError(null);
  }
  const recovery = useMemo(() => key && snapshot ? getRestoredExtraRecovery(journal, key, snapshot) : { hasRecovery: false as const, isUnresolved: false as const }, [journal, key, snapshot]);
  const showRecovery = recovery.hasRecovery && recovery.isUnresolved && (recovery.operation === 'extra-create' || recovery.operation === 'extra-revise');
  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const isUnknown = state.phase === 'unknown';
  const signature = JSON.stringify(revisingTarget);
  const confirming = !!confirmation && current && !!key && sameOrderSession(confirmation.key, key) && confirmation.revision === revisingCostId && confirmation.signature === signature;
  const frozen = busy || isUnknown || showRecovery;
  const shown = confirming ? confirmation : submitted && !(state.phase === 'denied' && state !== submitted.from) ? submitted : null;
  const canEdit = current && isUnderRepair && canRevise && extrasResource?.status === 'ready' && !orderUnreadable && !orderReading && !frozen && state.phase !== 'resolved' && !confirming;
  useEffect(() => {
    if (!focused || !key || snapshot?.access !== 'current' || !offline) return;
    const timer = setInterval(() => { void refresh('focus'); }, UNREADABLE_RETRY_MS);
    return () => clearInterval(timer);
  }, [focused, key, snapshot?.access, offline, refresh]);
  // The network sentence of a refused send goes once the order reads again; the draft is still there to send.
  const networkDenied = state.phase === 'denied' && state.error === EXTRA_NETWORK_UNREAD;
  useEffect(() => { if (networkDenied && !offline && !orderReading) controller.reset(); }, [networkDenied, offline, orderReading, controller]);
  const refreshing = snapshot?.order.status === 'loading' || extrasResource?.status === 'loading';
  // With parts declared, blank labour rows are dropped so an extra may be parts only.
  const usedRows = partsUpdate ? [] : partRows.length > 0 ? rows.filter(r => !isBlankCostItemRow(r)) : rows;
  const buildPayload = (): CreateAdditionalCostPayload => {
    const trimmedReason = reason.trim();
    if (!trimmedReason || trimmedReason.length > EXTRA_REASON_MAX) throw new Error('Vui lòng nhập lý do phát sinh, tối đa 2000 ký tự.');
    const parts = partRowsToInputs(partRows);
    const valid = validateQuotationPayload({
      items: usedRows.map(costItemRowToPayloadItem),
      note,
      ...(parts.length > 0 ? { partDeclarations: parts } : {}),
    }, { allowPartsOnly: true });
    if (evidenceRefs.some(ref => !evidence.some(e => evidenceAsset(e.mediaUrl) === evidenceAsset(ref)))) throw new Error('Ảnh đã chọn không còn khả dụng. Hãy tải lại ảnh.');
    const evidenceUrls = evidence.filter(e => evidenceRefs.some(ref => evidenceAsset(e.mediaUrl) === evidenceAsset(ref))).map(e => e.mediaUrl);
    if (evidenceUrls.length > 10) throw new Error('Chọn tối đa 10 ảnh bằng chứng.');
    return { reason: trimmedReason, ...valid, ...(evidenceUrls.length ? { evidenceUrls } : {}) };
  };
  const rowSubtotals = usedRows.map(costItemRowSubtotal);
  const estimatedTotal: number | null = rowSubtotals.some(v => v === null)
    ? null
    : (rowSubtotals as number[]).reduce((sum, v) => sum + v, 0) + partRowsTotal(partRows);
  const missingForTotal = rowSubtotals.filter(v => v === null).length;
  // Explicit return from AFTER capture: reload owned evidence once so a newly
  // confirmed image can be attached. Draft rows/reason/note stay untouched;
  // selection below still admits only authorized BEFORE/AFTER server assets.
  const capturedAfterReturn = route.params?.capturedAfter === true;
  useEffect(() => {
    if (!capturedAfterReturn || !focused || !current) return;
    navigation.setParams({ capturedAfter: undefined });
    void loadResource('evidence');
  }, [capturedAfterReturn, focused, current, navigation, loadResource]);
  // A photo taken here is uploaded as ADDITIONAL, then selected as soon as the reloaded list has it.
  const pendingPhoto = pendingPhotoId ? evidence.find(e => e.id === pendingPhotoId) : undefined;
  if (pendingPhoto) {
    setPendingPhotoId(null);
    setEvidenceRefs(refs => refs.length >= EVIDENCE_MAX || refs.some(ref => evidenceAsset(ref) === evidenceAsset(pendingPhoto.mediaUrl)) ? refs : [...refs, pendingPhoto.mediaUrl]);
  }
  const onCapturePhoto = async () => {
    if (!canEdit || capturing || !order) return;
    if (evidenceRefs.length >= EVIDENCE_MAX) { setFormError(`Chọn tối đa ${EVIDENCE_MAX} ảnh bằng chứng.`); return; }
    setCapturing(true);
    setFormError(null);
    try {
      const shot = await captureCameraPhoto();
      if (!shot.ok) { if (shot.reason !== 'cancelled') setFormError(shot.message); return; }
      const { id } = await ordersApi.uploadEvidenceAdditional(order.id, { uri: shot.asset.uri, name: shot.asset.name, type: shot.asset.type });
      setPendingPhotoId(id);
      await loadResource('evidence');
    } catch {
      setFormError('Không tải được ảnh lên. Kiểm tra kết nối rồi thử lại.');
    } finally {
      setCapturing(false);
    }
  };
  const latest = useRef({ key, current, rows, canEdit, confirmation, confirming, frozen });
  useLayoutEffect(() => { latest.current = { key, current, rows, canEdit, confirmation, confirming, frozen }; });
  const picks = useRef<Record<string, number>>({});
  useLayoutEffect(() => { picks.current = {}; }, [key?.userId, key?.role, key?.sessionGeneration, key?.serviceOrderId, current]);
  const onAddRow = () => {
    if (!canEdit || rows.length >= QUOTE_MAX_ITEMS) return;
    const row = newLabor(); setRows(prev => [...prev, row]); setExpandedKey(row.key);
  };
  const loadOptions = async () => {
    if (!key) return;
    setPicker(p => ({ ...p, loading: true, error: null }));
    try {
      const rawOptions = await ordersApi.getExtraLaborOptions(key.serviceOrderId);
      let options = rawOptions;
      let categories: CategoryItem[] = [];
      if (rawOptions.some(o => !o.categoryName || !o.serviceCode)) {
        const [catsRes, svcsRes] = await Promise.allSettled([
          servicesApi.getCategories(),
          fetchAllCatalogServices(params => servicesApi.getServices(params)),
        ]);
        if (catsRes.status === 'fulfilled' && Array.isArray(catsRes.value)) {
          categories = catsRes.value;
        }
        if (svcsRes.status === 'fulfilled' && Array.isArray(svcsRes.value)) {
          const catNames = new Map(categories.map(c => [c.id, c.name]));
          const byId = new Map(svcsRes.value.map(s => [s.id, s]));
          options = rawOptions.map(o => {
            const svc = byId.get(o.serviceId);
            if (!svc) return o;
            const categoryId = o.categoryId ?? svc.categoryId ?? null;
            const categoryName = o.categoryName ?? svc.categoryName ?? (categoryId ? catNames.get(categoryId) ?? null : null);
            return { ...o, categoryId, categoryName, serviceCode: o.serviceCode ?? svc.code ?? null };
          });
        }
      }
      setPicker(p => ({ ...p, options, categories, loading: false, loaded: true }));
    } catch {
      setPicker(p => ({ ...p, loading: false, error: 'Không thể tải danh mục công việc. Vui lòng thử lại.' }));
    }
  };
  const onOpenPicker = () => {
    if (!canEdit || rows.length >= QUOTE_MAX_ITEMS && !rows.some(isBlankCostItemRow)) return;
    setPicker(p => ({ ...p, open: true }));
    if (!picker.loaded) void loadOptions();
  };
  const onPickOption = (option: ExtraLaborOption) => {
    setPicker(p => ({ ...p, open: false }));
    if (!canEdit) return;
    const row = costItemRowFromOption(option);
    setRows(prev => [...prev.filter(r => !isBlankCostItemRow(r)), row]);
    setExpandedKey(row.key);
    setFormError(null);
  };
  const onRemoveRow = (rowKey: string) => {
    if (!canEdit || rows.length <= 1) return;
    picks.current[rowKey] = (picks.current[rowKey] ?? 0) + 1;
    setRows(prev => prev.filter(r => r.key !== rowKey));
    if (expandedKey === rowKey) setExpandedKey(null);
  };
  const onRowChange = (row: CostItemRow) => {
    if (!canEdit) return;
    picks.current[row.key] = (picks.current[row.key] ?? 0) + 1;
    setRows(prev => prev.map(r => r.key === row.key ? row : r));
    setRowErrors(prev => { const { [row.key]: _drop, ...rest } = prev; return rest; });
  };
  const onStartSubmit = () => {
    if (!canEdit || !key || !latest.current.canEdit || !sameOrderSession(latest.current.key, key)) return;
    if (partsUpdate && partRows.length === 0) { setFormError('Thêm ít nhất một linh kiện còn thiếu.'); return; }
    const errors = validateCostItemRows(usedRows);
    const pErrors = validatePartDeclarationRows(partRows);
    const missingReason = !reason.trim();
    setRowErrors(errors);
    setPartErrors(pErrors);
    setReasonError(missingReason ? (partsUpdate ? 'Nhập nội dung cập nhật để khách hiểu bạn đã bổ sung gì.' : 'Nhập lý do phát sinh để khách hàng hiểu vì sao cần thêm chi phí.') : null);
    const firstBad = rows.find(r => errors[r.key]);
    const pCount = Object.keys(pErrors).length;
    if (firstBad || missingReason || pCount > 0) {
      if (firstBad) setExpandedKey(firstBad.key);
      const n = Object.keys(errors).length;
      setFormError([
        missingReason ? (partsUpdate ? 'Chưa nhập nội dung cập nhật.' : 'Chưa nhập lý do phát sinh.') : '',
        n ? `${n} hạng mục cần bổ sung thông tin (báo đỏ bên dưới).` : '',
        pCount ? `${pCount} linh kiện cần bổ sung thông tin.` : '',
      ].filter(Boolean).join(' '));
      return;
    }
    try {
      const payload = buildPayload();
      setConfirmation({ payload, key: { ...key }, revision: revisingCostId, signature });
      latest.current = { ...latest.current, canEdit: false };
      setFormError(null);
    } catch (error) { setFormError(error instanceof Error ? error.message : 'Dữ liệu đề xuất không hợp lệ.'); }
  };
  const onConfirmSubmit = () => {
    const live = latest.current;
    if (offline) { setFormError(EXTRA_NETWORK_UNREAD); return; }
    if (!confirmation || live.confirmation !== confirmation || !live.confirming || !live.current || live.frozen || !sameOrderSession(live.key, confirmation.key)) return;
    latest.current = { ...live, confirmation: null, canEdit: false };
    setSubmitted({ ...confirmation, from: state });
    setConfirmation(null);
    if (confirmation.revision) void controller.reviseProposal(confirmation.key, confirmation.revision, confirmation.payload);
    else void controller.createProposal(confirmation.key, confirmation.payload);
  };
  const onCancelConfirm = () => { setConfirmation(null); latest.current = { ...latest.current, confirmation: null }; };

  const onPrimary = () => {
    if (busy) return;
    if (isUnknown || showRecovery) {
      if (recovery.hasRecovery && recovery.isUnresolved && recovery.intentId && key) {
        void controller.verify(key, recovery.intentId);
      } else {
        // The marker behind "unknown" is gone (expired or settled elsewhere): nothing is left to check, so unlock and read again.
        controller.reset();
        void refresh('manual');
      }
      return;
    }
    if (state.phase === 'resolved') {
      navigation.navigate('OrderTask');
      return;
    }
    if (confirming) {
      onConfirmSubmit();
      return;
    }
    onStartSubmit();
  };

  const onBack = () => {
    if (confirming) {
      onCancelConfirm();
      return;
    }
    backFromFlow(navigation);
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title={revisingCostId ? 'Sửa đề xuất phát sinh' : baseTitle} onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Không thể tạo đề xuất chi phí cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  if (partsUpdate && !order.handoverUpdateRequestedAt && !showRecovery && !isUnknown && state.phase !== 'resolved') {
    return (
      <TaskScreenShell title={baseTitle} stage={3} onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>Khách chưa yêu cầu cập nhật linh kiện, hoặc yêu cầu đã được xử lý.</ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  if (!isUnderRepair && !showRecovery && !isUnknown && state.phase !== 'resolved') {
    return (
      <TaskScreenShell title={baseTitle} stage={3} onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>
          Chỉ có thể đề xuất chi phí phát sinh khi đơn đang sửa chữa và chưa yêu cầu hoàn tất.
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  if (revisingCostId && !canRevise && !showRecovery && !isUnknown && state.phase !== 'resolved') {
    const t = revisingTarget;
    const st = t ? (replacedIds.has(t.id) ? 'SUPERSEDED' : String(t.status).toUpperCase()) : '';
    return (
      <TaskScreenShell title="Đề xuất phát sinh" stage={3} onBack={() => navigation.goBack()}>
        {t ? (
          <View testID="proposal-readonly" style={styles.section}>
            <View style={styles.card}>
              <DetailRow label="Trạng thái" value={additionalCostStatusLabel(st as AdditionalCostStatus)} />
              {t.createdAt ? <DetailRow label="Gửi lúc" value={vnDateTimeString(t.createdAt)} /> : null}
              {t.reason ? <DetailRow label="Lý do" value={t.reason} /> : null}
            </View>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Hạng mục chi phí</Text>
            <View style={styles.card}>
              {t.items.map(item => <DetailRow key={item.id} label={item.description} value={`${item.quantity} × ${formatVnd(item.unitPrice)} = ${formatVnd(item.lineTotal)}`} />)}
              {Number(t.totalPartsDelta) > 0 ? <DetailRow label="Linh kiện" value={formatVnd(Number(t.totalPartsDelta))} /> : null}
              <DetailRow label="Tổng" value={formatVnd(extraGrandTotal(t) ?? 0)} />
            </View>
            <ExtraCostCase cost={t} role="technician" onReported={() => void refresh('manual')} />
            {st === 'PENDING_APPROVAL' && !isCostUnderReview(t) ? <ReadOnlyNotice>Đề xuất đã hết hạn duyệt, không sửa được. Hãy tạo đề xuất mới nếu cần.</ReadOnlyNotice> : null}
          </View>
        ) : <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice>}
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title={revisingCostId ? 'Sửa đề xuất phát sinh' : baseTitle}
      stage={3}
      onBack={onBack}
      summary={
        <View testID="proposal-estimate-total" accessibilityLabel={`Tổng ước tính, chưa phải hóa đơn: ${estimatedTotal === null ? 'chưa xác định' : formatVnd(estimatedTotal)}`}>
          <View style={styles.totalBar}>
            <Text style={styles.totalLabel}>Tổng ước tính (chưa phải hóa đơn)</Text>
            <Text style={styles.totalValue}>{estimatedTotal === null ? 'Chưa xác định' : formatVnd(estimatedTotal)}</Text>
          </View>
          {estimatedTotal === null && <Text style={styles.totalHint}>{missingForTotal > 0 ? `Nhập đủ số lượng và đơn giá cho ${missingForTotal} hạng mục để tính tổng.` : 'Nhập đủ thông tin để tính tổng.'}</Text>}
        </View>
      }
      secondary={
        confirming
          ? {
              label: 'Hủy xác nhận',
              testID: 'proposal-confirm-cancel',
              disabled: busy,
              onPress: onCancelConfirm,
            }
          : state.phase === 'resolved' || isUnknown || showRecovery
            ? {
                label: 'Làm mới dữ liệu',
                testID: 'task-refresh',
                disabled: busy || refreshing,
                onPress: () => {
                  if (!busy && !refreshing) void refresh('manual');
                },
              }
            : undefined
      }
      primary={{
        label: busy
          ? 'Đang gửi…'
          : isUnknown || showRecovery
            ? 'Kiểm tra lại'
            : state.phase === 'resolved'
              ? 'Tiếp tục'
              : confirming
                ? revisingCostId
                  ? 'Xác nhận sửa đổi'
                  : 'Xác nhận gửi đề xuất'
                : revisingCostId
                  ? 'Gửi bản sửa đổi'
                  : partsUpdate ? 'Gửi khách duyệt giá' : 'Gửi đề xuất chi phí',
        testID: isUnknown || showRecovery
          ? 'proposal-verify'
          : state.phase === 'resolved'
            ? 'proposal-continue'
            : confirming
              ? 'proposal-confirm-submit'
              : 'proposal-submit',
        disabled: busy || (!canEdit && !confirming && !isUnknown && state.phase !== 'resolved' && !showRecovery),
        onPress: onPrimary,
      }}
    >
      {showRecovery && state.phase !== 'resolved' && (
        <ReadOnlyNotice tone="warning">
          Có thao tác đề xuất chi phí chưa rõ kết quả từ phiên trước. Vui lòng kiểm tra lại từ máy chủ trước khi tiếp tục.
        </ReadOnlyNotice>
      )}

      {offline ? (
        <View testID="proposal-offline" style={{ gap: spacing.sm }}>
          <ReadOnlyNotice tone="error">{OFFLINE_NOTICE}</ReadOnlyNotice>
          <Pressable testID="proposal-offline-retry" accessibilityRole="button" disabled={refreshing} onPress={() => { if (!refreshing) void refresh('manual'); }}
            style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
            <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Thử lại</Text>
          </Pressable>
        </View>
      ) : null}
      {state.error && !(offline && networkDenied) && <ReadOnlyNotice tone="error">{state.error}</ReadOnlyNotice>}
      {formError && !(offline && formError === EXTRA_NETWORK_UNREAD) && <ReadOnlyNotice tone="error">{formError}</ReadOnlyNotice>}
      {state.actionSuccess && <ReadOnlyNotice tone="success">{state.actionSuccess}</ReadOnlyNotice>}

      {revisingTarget?.dispute && !shown ? <ExtraCostCase cost={revisingTarget} role="technician" /> : null}
      {revisingCostId ? (
        <View style={styles.card}>
          <Text style={styles.inputLabel}>Đang sửa đề xuất #{revisingCostId.slice(-6).toUpperCase()}</Text>
          <Text style={styles.infoText}>Bản sửa đổi sẽ tạo một mã đề xuất mới thay thế cho bản cũ.</Text>
        </View>
      ) : null}

      {!revisingCostId && !shown && history.length > 0 ? (
        <View testID="proposal-history" style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Đề xuất trước</Text>
          {history.map(cost => {
            const status = replacedIds.has(cost.id) ? 'SUPERSEDED' : String(cost.status).toUpperCase();
            const tone = colors.tone[status === 'PENDING_APPROVAL' ? 'warning' : status === 'APPROVED' ? 'success' : status === 'REJECTED' ? 'danger' : 'neutral'];
            const total = extraGrandTotal(cost) ?? 0;
            return (
              <Pressable key={cost.id} testID={`proposal-history-${cost.id}`} accessibilityRole="button" accessibilityLabel={`Xem đề xuất ${cost.reason ?? ''}`}
                onPress={() => navigation.push(partsUpdate ? 'HandoverPartsUpdate' : 'ExtraProposal', { proposalId: cost.id })} style={({ pressed }) => [styles.historyCard, pressed && { backgroundColor: colors.divider }]}>
                <View style={styles.historyHead}>
                  <Text style={styles.historyTime}>{cost.createdAt ? vnDateTimeString(cost.createdAt) : 'Đề xuất phát sinh'}</Text>
                  <View style={[styles.historyChip, { backgroundColor: tone.bg }]}><PillText style={{ color: tone.text, fontSize: 12, lineHeight: 16, fontWeight: '600' }}>{isCostUnderReview(cost) ? 'Đang xem xét' : additionalCostStatusLabel(status as AdditionalCostStatus)}</PillText></View>
                </View>
                {cost.reason ? <Text numberOfLines={2} style={styles.historyReason}>{cost.reason}</Text> : null}
                <Text style={styles.historyTotal}>{formatVnd(total)}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {shown ? (
        <ConfirmSummary
          testID="proposal-confirm-sheet"
          title={!confirming ? (partsUpdate ? 'Đã gửi khách duyệt giá' : 'Đề xuất đã gửi cho khách') : revisingCostId ? 'Kiểm tra lại bản sửa đổi' : partsUpdate ? 'Kiểm tra lại linh kiện bổ sung' : 'Kiểm tra lại đề xuất chi phí'}
          intro={confirming ? 'Khách hàng sẽ nhận thông báo để duyệt đề xuất này. Bấm nút xác nhận bên dưới để gửi.' : state.phase === 'resolved' ? 'Khách hàng sẽ nhận thông báo để duyệt đề xuất này.' : 'Đang gửi đề xuất…'}
          items={shown.payload.items.map(item => ({
            title: item.description,
            detail: `${item.serviceId ? 'Giá có sẵn' : 'Tự báo giá'} · ${item.quantity} × ${formatVnd(item.unitPrice)}`,
            amount: formatVnd(item.quantity * item.unitPrice),
          }))}
          lines={[
            ...(partsUpdate ? [{ label: 'Khách báo', value: order?.handoverUpdateNote ?? '' }] : []),
            { label: partsUpdate ? 'Nội dung cập nhật' : 'Lý do', value: shown.payload.reason },
            ...(shown.payload.note ? [{ label: 'Ghi chú', value: shown.payload.note }] : []),
            ...(shown.payload.partDeclarations ?? []).map((p, idx) => ({
              label: `Linh kiện ${idx + 1}: ${p.name}`,
              value: p.source === 'customer_supplied'
                ? `SL ${p.quantity} · ${partSourceLabel(p.source)}`
                : `SL ${p.quantity} · ${formatVnd(p.referencePriceVnd)} (${partSourceLabel(p.source)}) · Bảo hành ${p.warrantyDays ?? 0} ngày`,
            })),
            ...(partsUpdate ? [] : [{ label: 'Ảnh bằng chứng', value: `${shown.payload.evidenceUrls?.length ?? 0} ảnh` }]),
          ]}
          total={{ label: 'Tổng ước tính', value: formatVnd(shown.payload.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) + (shown.payload.partDeclarations ?? []).reduce((sum, p) => sum + (p.source === 'customer_supplied' ? 0 : p.referencePriceVnd), 0)) }}
        />
      ) : (
        <>
          {partsUpdate ? (
            <ReadOnlyNotice>
              <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{'Khách báo\n'}</Text>
              <Text style={{ fontWeight: '600' }}>{order?.handoverUpdateNote ?? ''}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{'\nChỉ thêm linh kiện còn thiếu. Linh kiện khai sai thì sửa ở Hồ sơ linh kiện.'}</Text>
            </ReadOnlyNotice>
          ) : null}
          <Section title={partsUpdate ? 'Nội dung cập nhật' : 'Lý do phát sinh'} required>
            <View style={styles.pad}>
              <TextInput
                testID="proposal-reason-input"
                style={[styles.reasonInput, !!reasonError && styles.inputError]}
                multiline
                numberOfLines={3}
                placeholder={partsUpdate ? 'Ví dụ: đã lắp thêm tụ khởi động, quên khai lúc đầu' : 'Ví dụ: phát hiện hỏng van áp suất gas trong lúc sửa'}
                placeholderTextColor={colors.muted}
                value={reason}
                onChangeText={text => { if (canEdit) { setReason(text); if (reasonError) setReasonError(null); } }}
                editable={canEdit}
                accessibilityLabel={partsUpdate ? 'Nội dung cập nhật linh kiện' : 'Lý do phát sinh chi phí'}
                accessibilityHint={reasonError ?? undefined}
                maxLength={EXTRA_REASON_MAX}
              />
              {reasonError ? <Text testID="proposal-reason-error" accessibilityRole="alert" style={styles.fieldError}>{reasonError}</Text> : null}
              <Text style={styles.charCount}>{reason.length}/{EXTRA_REASON_MAX}</Text>
            </View>
          </Section>

          {canEdit ? (
            <>
              {!partsUpdate && <Section title="Tiền công" hint="Công kiểm tra, sửa chữa, lắp đặt.">
                {rows.map((row, index) => (
                  <LaborCard key={row.key} row={row} index={index} errors={rowErrors[row.key]} disabled={!canEdit}
                    onChange={next => onRowChange(next)} onRemove={() => onRemoveRow(row.key)} />
                ))}
                <AddActionPair
                  actions={[
                    {
                      testID: 'proposal-add-catalog',
                      label: 'Dịch vụ có giá sẵn',
                      subtitle: 'Giá niêm yết',
                      accessibilityLabel: 'Chọn dịch vụ có giá sẵn',
                      hint: 'Giá niêm yết của FixHome, không cần nhập giá',
                      tone: 'primary',
                      icon: 'catalog',
                      disabled: rows.length >= QUOTE_MAX_ITEMS && !rows.some(isBlankCostItemRow),
                      onPress: onOpenPicker,
                    },
                    {
                      testID: 'proposal-add-labor',
                      label: 'Lỗi hoặc việc khác',
                      subtitle: 'Tự nhập giá',
                      accessibilityLabel: 'Lỗi hoặc việc khác, tự nhập giá',
                      hint: 'Tự nhập nội dung và đơn giá công việc',
                      tone: 'neutral',
                      icon: 'plus',
                      disabled: rows.length >= QUOTE_MAX_ITEMS,
                      onPress: onAddRow,
                    },
                  ]}
                />
              </Section>}

              <Section
                title="Linh kiện và vật tư"
                hint={partsUpdate ? `Khách duyệt giá rồi mới tính vào hóa đơn.\n${partFeeNote(order?.technicianNetPreview?.partsWarrantyOpsFeeBps)}` : partPolicyHint(order?.technicianNetPreview?.partsWarrantyOpsFeeBps)}
              >
                <PartDeclarationEditor
                  rows={partRows}
                  errors={partErrors}
                  disabled={!canEdit}
                  testIDPrefix="proposal-part"
                  onChange={next => { if (canEdit) setPartRows(next); }}
                  onClearRowError={rowKey =>
                    setPartErrors(prev => {
                      if (!prev[rowKey]) return prev;
                      const { [rowKey]: _drop, ...rest } = prev;
                      return rest;
                    })
                  }
                />
              </Section>
            </>
          ) : (
            partsUpdate ? null : <View style={styles.section}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Hạng mục chi phí · {rows.length}</Text>
              {rows.map((row, index) => {
                const subtotal = rowSubtotals[index];
                return <View key={row.key} style={styles.card}><DetailRow label={row.description || 'Hạng mục'} value={subtotal === null ? `${row.quantity || '—'} × ${row.unitPrice || '—'}` : `${row.quantity} × ${formatVnd(Number(row.unitPrice))} = ${formatVnd(subtotal)}`} /></View>;
              })}
            </View>
          )}

          {!partsUpdate && <Section title="Ghi chú">
            <View style={styles.pad}>
              <TextInput accessibilityLabel="Ghi chú đề xuất" placeholder="Thông tin thêm cho khách hàng" placeholderTextColor={colors.muted} value={note} editable={canEdit} onChangeText={text => { if (canEdit) setNote(text); }} multiline maxLength={QUOTE_NOTE_MAX} style={styles.reasonInput} />
            </View>
          </Section>}

          {!partsUpdate && <Section title="Ảnh bằng chứng">
            <View style={styles.pad}>
              <EvidencePhotoPicker
                photos={evidence}
                isSelected={photo => evidenceRefs.some(ref => evidenceAsset(ref) === evidenceAsset(photo.mediaUrl))}
                disabled={!canEdit}
                loaded={snapshot?.resources.evidence.status === 'ready'}
                onToggle={photo => { if (canEdit) setEvidenceRefs(refs => refs.some(ref => evidenceAsset(ref) === evidenceAsset(photo.mediaUrl)) ? refs.filter(ref => evidenceAsset(ref) !== evidenceAsset(photo.mediaUrl)) : refs.length < EVIDENCE_MAX ? [...refs, photo.mediaUrl] : refs); }}
                capturing={capturing}
                onCapture={() => { void onCapturePhoto(); }}
                onReload={() => { void loadResource('evidence'); }}
              />
            </View>
          </Section>}
        </>
      )}
      <ExtraLaborPicker visible={picker.open && canEdit} options={picker.options} categories={picker.categories} loading={picker.loading} error={picker.error}
        onSelect={onPickOption} onClose={() => setPicker(p => ({ ...p, open: false }))} onRetry={() => { void loadOptions(); }} />
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  historyCard: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 6 },
  historyHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  historyTime: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, flexShrink: 1 },
  historyChip: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, minHeight: 24, justifyContent: 'center' },
  historyReason: { color: colors.text, fontSize: 15, lineHeight: 22 },
  historyTotal: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  pad: { padding: spacing.md, gap: 8 },
  section: { gap: 8 },
  sectionTitle: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  inputLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.text,
    marginBottom: spacing.xs,
  },
  reasonInput: {
    minHeight: 94,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
    lineHeight: 24,
    color: colors.text,
    backgroundColor: colors.surface,
    textAlignVertical: 'top',
  },
  singleLine: { minHeight: 48, textAlignVertical: 'center' },
  inputError: { borderColor: colors.error, borderWidth: 2 },
  fieldError: { color: colors.error, fontSize: 13, lineHeight: 19, marginTop: 4 },
  charCount: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'right',
    marginTop: 4,
  },
  infoText: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 4,
  },
  totalBar: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  totalLabel: { flex: 1, fontSize: 14, color: colors.textSecondary },
  totalValue: { fontSize: 18, fontWeight: '700', color: colors.primaryStrong },
  totalHint: { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
});
