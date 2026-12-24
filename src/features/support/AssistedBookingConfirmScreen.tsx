import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { assistedBookingDraftsApi, quoteChangedDetails, type AssistedDraft } from '../../api/assisted-booking-drafts.api';
import { BookingGuaranteeChoice, InvitedContactNote, openGuaranteeTopUp, useBookingGuarantee } from '../../components/BookingGuaranteeChoice';
import { guaranteeRefusal } from '../../api/booking-guarantee.api';
import { newCommandId } from '../../utils/command-id';
import { lightTheme as colors } from '../../constants/theme';
import { ReadOnlyNotice, Section, TaskScreenShell } from '../order-flow/shared/TaskScreenShell';
import { AssistedDraftSummary } from './AssistedDraftCard';
import { ASSISTED_DRAFT_TITLE, assistedBlockText, assistedExpiryText, assistedStatusText, changedQuoteLines } from './assisted-draft-copy';

type Load = { status: 'loading' } | { status: 'ready'; draft: AssistedDraft } | { status: 'error'; draft: AssistedDraft | null } | { status: 'denied' };
type Changed = { name: string; from: string; to: string }[];

const statusOf = (error: unknown) => Number((error as { response?: { status?: number } })?.response?.status) || 0;
const codeOf = (error: unknown): string => {
  const data = (error as { response?: { data?: { error?: { code?: unknown }; code?: unknown } } })?.response?.data;
  return String(data?.error?.code ?? data?.code ?? '');
};

/**
 * D2 M2: the customer reviews a booking draft FixHome prepared and accepts it. The detail is read fresh on open; accept
 * sends the draft version and the fingerprint of the quote shown here. When the price changed in between (409
 * ASSISTED_DRAFT_QUOTE_CHANGED) nothing is booked: the new price is shown and the customer must confirm again, with a new
 * operation key. A reply that never arrived keeps the same key, so sending again never books twice. On success the
 * created booking (or the multi-device visit) opens in place of this screen.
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
  const asked = useRef(0);
  const command = useRef<{ key: string; print: string } | null>(null);

  const reload = useCallback(async (): Promise<AssistedDraft | null> => {
    if (!draftId) return null;
    const mine = ++asked.current;
    try {
      const draft = await assistedBookingDraftsApi.detail(draftId);
      if (mine === asked.current) setLoad({ status: 'ready', draft });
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

  const draft = load.status === 'ready' || load.status === 'error' ? load.draft : null;
  const fingerprint = draft?.currentQuote?.fingerprint ?? '';
  const block = draft && draft.status === 'PENDING' ? assistedBlockText({ ...draft, quoteChanged: false }) : null;
  const canSend = load.status === 'ready' && !!draft && draft.status === 'PENDING' && draft.canAccept && !!fingerprint && !block;

  const openResult = (bookingId: string | null, visitGroupId: string | null) => {
    if (visitGroupId) { navigation.replace('CustomerVisit', { visitGroupId }); return true; }
    if (bookingId) { navigation.replace('CustomerBookingDetail', { bookingId }); return true; }
    return false;
  };

  const accept = async () => {
    if (!draft || !canSend || busy || guarantee.blocked) return;
    const consent = guarantee.consent;
    const print = `${draft.version}|${fingerprint}|${consent?.policyVersion ?? ''}`;
    if (!command.current || command.current.print !== print) command.current = { key: newCommandId(), print };
    setBusy(true); setFailure(null); setUnclear(false);
    try {
      const result = await assistedBookingDraftsApi.accept(draft.id, { operationKey: command.current.key, expectedVersion: draft.version, quoteFingerprint: fingerprint, ...(consent ? { guaranteeConsent: consent } : {}) });
      command.current = null;
      if (!openResult(result.bookingId ?? result.draft?.bookingId ?? null, result.visitGroupId ?? result.draft?.visitGroupId ?? null)) await reload();
    } catch (error) {
      const status = statusOf(error);
      if (status === 0 || status >= 500) { setUnclear(true); setFailure('Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng yêu cầu.'); return; }
      if (status === 429) { setFailure('Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.'); return; }
      command.current = null;
      const refusal = guaranteeRefusal(error);
      if (refusal) { guarantee.onRefused(refusal); return; }
      const quoteChange = quoteChangedDetails(error);
      if (quoteChange) {
        const before = draft.currentQuote;
        const fresh = await reload();
        const after = fresh?.currentQuote ?? quoteChange.quote;
        setChanged(after ? changedQuoteLines(before, after) : []);
        return;
      }
      const code = codeOf(error);
      setFailure(code === 'SUPPORT_ACTION_UNAVAILABLE' ? 'Đề xuất đã hết hạn hoặc không còn hiệu lực. Bạn có thể nhắn FixHome trong yêu cầu hỗ trợ.'
        : 'Đề xuất vừa thay đổi hoặc chưa đặt được lúc này. Vui lòng xem lại.');
      void reload();
    } finally { setBusy(false); }
  };

  const label = changed ? 'Xác nhận với giá mới' : unclear ? 'Gửi lại' : 'Xác nhận đặt lịch';
  const expiry = draft && draft.status === 'PENDING' ? assistedExpiryText(draft) : null;

  return <TaskScreenShell title={ASSISTED_DRAFT_TITLE} onBack={() => navigation.goBack()} hideVisitPanel
    primary={draft && draft.status === 'PENDING' ? { label, onPress: () => void accept(), disabled: !canSend || guarantee.blocked, loading: busy, testID: 'assisted-confirm-submit' } : undefined}>
    {load.status === 'loading' ? <ReadOnlyNotice>Đang tải đề xuất…</ReadOnlyNotice> : null}
    {load.status === 'denied' ? <ReadOnlyNotice>Bạn không có quyền xem đề xuất này.</ReadOnlyNotice> : null}
    {load.status === 'error' ? <ReadOnlyNotice tone="error">{draft ? 'Chưa cập nhật được. Đang hiện nội dung lần đọc trước.' : 'Không thể tải đề xuất. Vui lòng thử lại.'}</ReadOnlyNotice> : null}
    {draft ? <>
      {draft.status !== 'PENDING' ? <ReadOnlyNotice>{assistedStatusText[draft.status]}</ReadOnlyNotice> : null}
      {changed ? <View testID="assisted-confirm-changed">
        <ReadOnlyNotice tone="warning">{['Giá đã thay đổi. Chưa đặt lịch; hãy xem giá mới và xác nhận lại.',
          ...changed.map((line) => `${line.name}: ${line.from} → ${line.to}`)].join('\n')}</ReadOnlyNotice>
      </View> : null}
      <Section title="Nội dung đề xuất">
        <AssistedDraftSummary draft={draft} />
        {expiry ? <Text style={{ color: colors.textSecondary, fontSize: 14 }}>{expiry}</Text> : null}
      </Section>
      {draft.status === 'PENDING' ? <ReadOnlyNotice>Chưa tạo đơn, chưa thu tiền, chưa giao thợ. Bấm “Xác nhận đặt lịch” để gửi yêu cầu đặt lịch theo nội dung trên.</ReadOnlyNotice> : null}
      {draft.status === 'PENDING' && guarantee.contactNotice ? <InvitedContactNote /> : null}
      {canSend ? <BookingGuaranteeChoice state={guarantee} disabled={busy || unclear} onTopUp={() => openGuaranteeTopUp(navigation, guarantee)} /> : null}
      {block ? <ReadOnlyNotice tone="warning">{block}</ReadOnlyNotice> : null}
      {failure ? <ReadOnlyNotice tone="error">{failure}</ReadOnlyNotice> : null}
    </> : null}
  </TaskScreenShell>;
}
