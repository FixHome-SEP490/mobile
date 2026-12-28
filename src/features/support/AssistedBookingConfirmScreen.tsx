import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { assistedBookingDraftsApi, quoteChangedDetails, quoteNeedsInspectionFee, type AssistedDraft } from '../../api/assisted-booking-drafts.api';
import { BookingGuaranteeChoice, InvitedContactNote, openGuaranteeTopUp, useBookingGuarantee } from '../../components/BookingGuaranteeChoice';
import { InspectionFeeConsent, useInspectionFeeConsent } from '../../components/InspectionFeeConsent';
import { guaranteeRefusal } from '../../api/booking-guarantee.api';
import { isInspectionFeeConsentError } from '../../api/inspection-fee.api';
import { normalizeSupportChatDraftEvent } from '../../api/support-chat.api';
import { chatSocketService } from '../../services/chat-socket.service';
import { newCommandId } from '../../utils/command-id';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { lightTheme as colors } from '../../constants/theme';
import { ReadOnlyNotice, Section, TaskScreenShell } from '../order-flow/shared/TaskScreenShell';
import { AssistedDraftSummary } from './AssistedDraftCard';
import AssistedDraftEditor, { type AppliedEdit } from './AssistedDraftEditor';
import { draftToEdit, errorCode as codeOf, errorStatus as statusOf } from './assisted-draft-edit';
import { ASSISTED_DRAFT_CONFIRM, ASSISTED_DRAFT_NOT_BOOKED, ASSISTED_DRAFT_TITLE, assistedBlockText, assistedExpiryText, assistedStatusText, changedQuoteLines } from './assisted-draft-copy';

type Load = { status: 'loading' } | { status: 'ready'; draft: AssistedDraft } | { status: 'error'; draft: AssistedDraft | null } | { status: 'denied' };
type Changed = { name: string; from: string; to: string }[];

/**
 * D2 M2: the customer reviews a booking draft FixHome prepared and accepts it. Since SM-02 (27/12/2026) a draft for one
 * device opens the booking form instead (see AssistedDraftCard); this screen stays for a visit with several devices. The detail is read fresh on open; accept
 * sends the draft version and the fingerprint of the quote shown here. When the price changed in between (409
 * ASSISTED_DRAFT_QUOTE_CHANGED) nothing is booked: the new price is shown and the customer must confirm again, with a new
 * operation key. A reply that never arrived keeps the same key, so sending again never books twice. On success the
 * created booking (or the multi-device visit) opens in place of this screen.
 *
 * PO 27/12/2026: "Chỉnh sửa" lets the customer change the content first (AssistedDraftEditor). The edited content, its
 * price and its checks replace what is shown here and travel with accept as `request`. An edit belongs to the draft version
 * it was made on: when FixHome revises the draft meanwhile, the new draft is shown and the edit is dropped, with a notice.
 */
export default function AssistedBookingConfirmScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const draftId = String(route.params?.draftId ?? '');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [changed, setChanged] = useState<Changed | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** The last send may have reached the server (no reply): the button says "Gửi lại" and keeps the key. */
  const [unclear, setUnclear] = useState(false);
  const guarantee = useBookingGuarantee();
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState<AppliedEdit | null>(null);
  const sending = useRef(false);
  const seenVersion = useRef<number | null>(null);
  const asked = useRef(0);
  const command = useRef<{ key: string; print: string } | null>(null);

  const reload = useCallback(async (): Promise<AssistedDraft | null> => {
    if (!draftId) return null;
    const mine = ++asked.current;
    try {
      const draft = await assistedBookingDraftsApi.detail(draftId);
      if (mine !== asked.current) return draft;
      setLoad({ status: 'ready', draft });
      if (seenVersion.current !== null && seenVersion.current !== draft.version && draft.status === 'PENDING') {
        setEditing(false); setEdited(null); setChanged(null);
        setFailure('FixHome vừa cập nhật đơn nháp. Vui lòng xem lại nội dung mới trước khi xác nhận.');
      }
      if (draft.status === 'ACCEPTED') { setFailure(null); setUnclear(false); setChanged(null); } // a send with no reply did arrive
      seenVersion.current = draft.version;
      return draft;
    } catch (error) {
      if (mine !== asked.current) return null;
      if ([403, 404].includes(statusOf(error))) setLoad({ status: 'denied' });
      else setLoad((current) => ({ status: 'error', draft: current.status === 'ready' || current.status === 'error' ? current.draft : null }));
      return null;
    }
  }, [draftId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- first read of the draft named by the route
  useEffect(() => { void reload(); return () => { asked.current += 1; }; }, [reload]);

  // FixHome revised or withdrew this draft while it is open. During a send the answer itself says what happened.
  useEffect(() => chatSocketService.subscribe({
    onSupportChatDraft: (payload) => { if (!sending.current && normalizeSupportChatDraftEvent(payload)?.draft.id === draftId) void reload(); },
  }), [draftId, reload]);

  const stored = load.status === 'ready' || load.status === 'error' ? load.draft : null;
  const applied = edited && stored?.status === 'PENDING' && edited.baseVersion === stored.version ? edited : null;
  /** What the customer is about to confirm: the draft as prepared, or with the customer's own changes and their price. */
  const draft: AssistedDraft | null = stored && applied ? {
    ...stored, address: applied.address, currentQuote: applied.preview.quote, availability: applied.preview.availability, quoteChanged: false,
    schedule: applied.form.schedule?.mode === 'scheduled' ? { mode: 'scheduled', date: applied.form.schedule.date, slot: applied.form.schedule.slot }
      : applied.form.schedule ? { mode: 'urgent', date: null, slot: null } : stored.schedule,
  } : stored;
  const form = applied?.form ?? (stored?.request ? draftToEdit(stored.request, stored.currentQuote ?? stored.quote) : null);
  const fingerprint = draft?.currentQuote?.fingerprint ?? '';
  const block = draft && draft.status === 'PENDING' ? assistedBlockText({ ...draft, quoteChanged: false }) : null;
  const canSend = load.status === 'ready' && !!draft && draft.status === 'PENDING' && draft.canAccept && !!fingerprint && !block;

  const canEdit = load.status === 'ready' && !!draft?.request && draft.status === 'PENDING' && draft.canAccept;

  // One consent for the whole visit, given here by the customer; a guarantee replaces the fee.
  const needsFee = !guarantee.chosen && quoteNeedsInspectionFee(draft?.currentQuote);
  const inspectionFee = useInspectionFeeConsent(true, `${draftId}|${stored?.version ?? ''}|${needsFee}|${guarantee.chosen}`);
  const feeBlocked = !guarantee.chosen && inspectionFee.blocked(needsFee);

  const openResult = (bookingId: string | null, visitGroupId: string | null) => {
    if (visitGroupId) { navigation.replace('CustomerVisit', { visitGroupId }); return true; }
    if (bookingId) { navigation.replace('CustomerBookingDetail', { bookingId }); return true; }
    return false;
  };

  const accept = async () => {
    if (!draft || !canSend || busy || sending.current || guarantee.blocked || feeBlocked) return;
    const consent = guarantee.consent;
    const feeConsent = consent ? undefined : inspectionFee.consentFor(needsFee);
    const print = `${draft.version}|${fingerprint}|${consent?.policyVersion ?? ''}|${feeConsent?.policyVersion ?? ''}|${applied ? JSON.stringify(applied.request) : ''}`;
    if (!command.current || command.current.print !== print) command.current = { key: newCommandId(), print };
    sending.current = true;
    setBusy(true); setFailure(null); setUnclear(false);
    try {
      const result = await assistedBookingDraftsApi.accept(draft.id, { operationKey: command.current.key, expectedVersion: draft.version, quoteFingerprint: fingerprint, ...(consent ? { guaranteeConsent: consent } : {}), ...(feeConsent ? { inspectionFeeConsent: feeConsent } : {}), ...(applied ? { request: applied.request } : {}) });
      command.current = null;
      if (!openResult(result.bookingId ?? result.draft?.bookingId ?? null, result.visitGroupId ?? result.draft?.visitGroupId ?? null)) await reload();
    } catch (error) {
      const status = statusOf(error);
      if (status === 0 || status >= 500) { setUnclear(true); setFailure('Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng yêu cầu.'); return; }
      if (status === 429) { setFailure('Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.'); return; }
      command.current = null;
      // Nothing was booked: the customer reads the terms and agrees again, their edit stays.
      if (isInspectionFeeConsentError(error)) { void inspectionFee.onPolicyChanged(error); return; }
      const refusal = guaranteeRefusal(error);
      if (refusal) { guarantee.onRefused(refusal); return; }
      const quoteChange = quoteChangedDetails(error);
      if (quoteChange) {
        const before = draft.currentQuote;
        const fresh = await reload();
        let after = fresh?.currentQuote ?? quoteChange.quote;
        if (applied && fresh?.version === applied.baseVersion && fresh.status === 'PENDING') {
          // The price of the edited content, from the refusal itself; asked again only when it did not carry one.
          const quote = quoteChange.quote ?? (await assistedBookingDraftsApi.preview(draft.id, applied.request).catch(() => null))?.quote ?? null;
          if (!quote) { setFailure('Giá đã thay đổi nhưng chưa đọc được giá mới. Bấm “Chỉnh sửa” rồi “Xem lại giá”. Chưa có đơn nào được tạo.'); return; }
          setEdited({ ...applied, preview: { ...applied.preview, quote } });
          after = quote;
        }
        setChanged(after ? changedQuoteLines(before, after) : []);
        return;
      }
      const code = codeOf(error);
      const generic = 'Đơn nháp vừa thay đổi hoặc chưa đặt được lúc này. Vui lòng xem lại.';
      setFailure(code === 'SUPPORT_ACTION_UNAVAILABLE' ? 'Đơn nháp đã hết hạn hoặc không còn hiệu lực. Bạn có thể nhắn FixHome trong yêu cầu hỗ trợ.'
        // A rule of the booking itself (missing description, paused area...): the server's sentence says what to change.
        : status === 400 || status === 422 ? extractApiErrorMessage(error, generic) : generic);
      void reload();
    } finally { sending.current = false; setBusy(false); }
  };

  if (editing && stored?.status === 'PENDING' && stored.request && form) {
    return <AssistedDraftEditor draft={stored} request={stored.request} initial={form} onCancel={() => setEditing(false)}
      onApplied={(next) => { setEdited(next); setChanged(null); setFailure(null); setEditing(false); }}
      onStale={(message) => { setEditing(false); setFailure(message); void reload(); }} />;
  }

  const label = changed ? 'Xác nhận với giá mới' : unclear ? 'Gửi lại' : ASSISTED_DRAFT_CONFIRM;
  const several = !!form && form.items.length > 1;
  const result = draft?.status === 'ACCEPTED' && (draft.bookingId || draft.visitGroupId) ? draft : null;
  const expiry = draft && draft.status === 'PENDING' ? assistedExpiryText(draft) : null;

  return <TaskScreenShell title={ASSISTED_DRAFT_TITLE} onBack={() => navigation.goBack()} hideVisitPanel
    // While the last send is unclear the content stays as sent, so "Gửi lại" is the same command.
    secondary={canEdit ? { label: 'Chỉnh sửa', disabled: busy || unclear, onPress: () => setEditing(true), testID: 'assisted-confirm-edit' }
      : load.status === 'error' ? { label: 'Thử lại', onPress: () => void reload(), testID: 'assisted-confirm-reload' } : undefined}
    primary={draft && draft.status === 'PENDING' ? { label, onPress: () => void accept(), disabled: !canSend || guarantee.blocked || feeBlocked, loading: busy, testID: 'assisted-confirm-submit' }
      : result ? { label: 'Xem yêu cầu đặt lịch', onPress: () => { openResult(result.bookingId, result.visitGroupId); }, testID: 'assisted-confirm-open' } : undefined}>
    {load.status === 'loading' ? <ReadOnlyNotice>Đang tải đơn nháp…</ReadOnlyNotice> : null}
    {load.status === 'denied' ? <ReadOnlyNotice>Bạn không có quyền xem đơn nháp này.</ReadOnlyNotice> : null}
    {load.status === 'error' ? <ReadOnlyNotice tone="error">{draft ? 'Chưa cập nhật được. Đang hiện nội dung lần đọc trước.' : 'Không thể tải đơn nháp. Vui lòng thử lại.'}</ReadOnlyNotice> : null}
    {draft ? <>
      {draft.status !== 'PENDING' ? <ReadOnlyNotice>{assistedStatusText[draft.status]}</ReadOnlyNotice> : null}
      {changed ? <View testID="assisted-confirm-changed">
        <ReadOnlyNotice tone="warning">{['Giá đã thay đổi. Chưa tạo đơn; hãy xem giá mới và xác nhận lại.',
          ...changed.map((line) => `${line.name}: ${line.from} → ${line.to}`)].join('\n')}</ReadOnlyNotice>
      </View> : null}
      <Section title={applied ? 'Nội dung bạn đã chỉnh sửa' : 'Nội dung đơn nháp'}>
        <AssistedDraftSummary draft={draft} />
        {form?.items.map((item, index) => (item.description.trim()
          ? <Text key={`${index}|${item.serviceId}`} style={metaText}>{several ? `Mô tả máy ${index + 1}` : 'Mô tả'}: {item.description.trim()}</Text> : null))}
        {form?.note.trim() ? <Text style={metaText}>Ghi chú cho thợ: {form.note.trim()}</Text> : null}
        {expiry ? <Text style={metaText}>{expiry}</Text> : null}
      </Section>
      {draft.status === 'PENDING' ? <ReadOnlyNotice>{`${ASSISTED_DRAFT_NOT_BOOKED} FixHome chưa thu tiền và chưa giao thợ. Bấm “${ASSISTED_DRAFT_CONFIRM}” để gửi yêu cầu theo nội dung trên.`}</ReadOnlyNotice> : null}
      {draft.status === 'PENDING' && guarantee.contactNotice ? <InvitedContactNote /> : null}
      {canSend && !guarantee.chosen ? <InspectionFeeConsent state={inspectionFee} required={needsFee} disabled={busy || (unclear && inspectionFee.accepted)} /> : null}
      {canSend ? <BookingGuaranteeChoice state={guarantee} disabled={busy || unclear} onTopUp={() => openGuaranteeTopUp(navigation, guarantee)} /> : null}
      {canEdit && !fingerprint ? <ReadOnlyNotice tone="warning">Chưa tính được giá cho nội dung này. Bấm “Chỉnh sửa” để kiểm tra lại địa chỉ và lịch hẹn.</ReadOnlyNotice> : null}
      {block ? <ReadOnlyNotice tone="warning">{block}</ReadOnlyNotice> : null}
      {failure ? <ReadOnlyNotice tone="error">{failure}</ReadOnlyNotice> : null}
    </> : null}
  </TaskScreenShell>;
}

const metaText = { color: colors.textSecondary, fontSize: 14, lineHeight: 20 } as const;
