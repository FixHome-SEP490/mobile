import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuaranteeConsent } from '../../api/booking-guarantee.api';
import { guaranteeRefusal } from '../../api/booking-guarantee.api';
import { isInspectionFeeConsentError, type InspectionFeeConsent } from '../../api/inspection-fee.api';
import {
  assistedBookingDraftsApi, quoteChangedDetails, type AssistedAvailability, type AssistedDraft, type AssistedQuote, type AssistedRequest,
} from '../../api/assisted-booking-drafts.api';
import { normalizeSupportChatDraftEvent } from '../../api/support-chat.api';
import { isPendingVisitLimitError, isServiceAreaPausedError } from '../../screens/customer/customer-booking-create';
import { chatSocketService } from '../../services/chat-socket.service';
import { newCommandId } from '../../utils/command-id';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { applyEdit, draftToEdit, errorStatus, sameEdit, type DraftEdit } from './assisted-draft-edit';
import { assistedDraftOpen, changedQuoteLines } from './assisted-draft-copy';

/** `several`: not a one-device draft, confirmed on its own screen and not in the booking form. */
export type AssistedBookingView = 'loading' | 'open' | 'ended' | 'several' | 'missing' | 'error';

/** What was priced: only this content, at this price, can be confirmed. */
interface Priced { edit: DraftEdit; quote: AssistedQuote; availability: AssistedAvailability | null }

/**
 * SM-02 (27/12/2026): the booking form filled from a draft FixHome prepared, same rules as the web. The draft is read from
 * the server by the id in the route, and the only things ever sent are that draft's own preview and accept. The server
 * books a draft at most once, so a reload, a double tap or a resend after a lost reply still gives one booking; the same
 * content keeps its operation key.
 */
export function useAssistedDraftBooking(draftId: string, ownerId: string | null,
  /** The draft was read for the first time, or FixHome sent another version: fill the form from it. */
  onContent: (draft: AssistedDraft, edit: DraftEdit) => void) {
  const [view, setView] = useState<AssistedBookingView>('loading');
  const [draft, setDraft] = useState<AssistedDraft | null>(null);
  const [priced, setPriced] = useState<Priced | null>(null);
  const [pricing, setPricing] = useState(false);
  const [priceError, setPriceError] = useState('');
  /** Lines of a price refused at confirmation, old → new; null when none was. */
  const [changed, setChanged] = useState<{ name: string; from: string; to: string }[] | null>(null);
  const [failure, setFailure] = useState('');
  /** The last confirmation got no answer: pressing again sends the same thing. */
  const [unclear, setUnclear] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState<{ bookingId: string | null; visitGroupId: string | null } | null>(null);
  const asked = useRef(0);
  const priceRun = useRef(0);
  const filledVersion = useRef(0);
  const sending = useRef(false);
  const command = useRef<{ key: string; print: string } | null>(null);
  const fill = useRef(onContent);
  useEffect(() => { fill.current = onContent; });

  const forgetPrice = useCallback(() => {
    priceRun.current += 1;
    setPriced(null); setPricing(false); setPriceError(''); setChanged(null); setFailure(''); setUnclear(false);
  }, []);

  /** The draft as it is now, or null when it could not be read. */
  const load = useCallback(async (): Promise<AssistedDraft | null> => {
    if (!draftId || !ownerId) return null;
    const mine = ++asked.current;
    try {
      const next = await assistedBookingDraftsApi.detail(draftId);
      if (mine !== asked.current) return null;
      setDraft(next);
      if (!assistedDraftOpen(next) || !next.canAccept) { setView('ended'); return next; }
      if (next.request?.kind !== 'booking') { setView('several'); return next; }
      setView('open');
      if (next.version === filledVersion.current) return next;
      setNotice(filledVersion.current ? 'FixHome vừa cập nhật đơn nháp. Xem lại nội dung mới trước khi xác nhận.' : '');
      filledVersion.current = next.version;
      forgetPrice();
      fill.current(next, draftToEdit(next.request, next.currentQuote ?? next.quote));
      return next;
    } catch (error) {
      if (mine !== asked.current) return null;
      if ([403, 404].includes(errorStatus(error))) setView('missing');
      // What the customer is filling in stays: the server checks the next confirmation anyway.
      else setView((current) => (current === 'loading' ? 'error' : current));
      return null;
    }
  }, [draftId, ownerId, forgetPrice]);

  useEffect(() => {
    filledVersion.current = 0;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- another draft or another account starts from nothing
    setDraft(null); setView('loading'); setBooked(null);
    void load();
    return () => { asked.current += 1; priceRun.current += 1; };
  }, [load]);

  // Revised, withdrawn, or confirmed on another device while the form is open. During a send the answer says what happened.
  useEffect(() => (draftId ? chatSocketService.subscribe({
    onSupportChatDraft: (payload) => { if (!sending.current && normalizeSupportChatDraftEvent(payload)?.draft.id === draftId) void load(); },
  }) : undefined), [draftId, load]);

  const retryLoad = () => { setView('loading'); void load(); };

  /** What would be sent for this content: null when the customer changed nothing. */
  const requestOf = (edit: DraftEdit): { stored: AssistedRequest; edited: AssistedRequest | null } | null => {
    const stored = draft?.request;
    if (!stored) return null;
    return { stored, edited: sameEdit(edit, draftToEdit(stored, draft.currentQuote ?? draft.quote)) ? null : applyEdit(stored, edit) };
  };

  /** Reads the price and the checks of what would be confirmed; writes nothing. */
  const price = async (edit: DraftEdit): Promise<AssistedQuote | null> => {
    const content = requestOf(edit);
    if (!content) return null;
    forgetPrice();
    const run = priceRun.current;
    setPricing(true);
    try {
      const result = await assistedBookingDraftsApi.preview(draftId, content.edited ?? content.stored);
      if (run !== priceRun.current) return null;
      setPriced({ edit, ...result });
      return result.quote;
    } catch (error) {
      if (run !== priceRun.current) return null;
      const status = errorStatus(error);
      setPriceError(status === 429 ? 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.' : extractApiErrorMessage(error, 'Chưa tính được giá. Kiểm tra mạng rồi thử lại.'));
      if (status === 404 || status === 409) await load();
      return null;
    } finally {
      if (run === priceRun.current) setPricing(false);
    }
  };

  /**
   * Accepts the draft with the content and the price on screen. `uploadPhotos` runs inside the same guard as the send, and
   * its null means nothing may be sent. Returns the refusal the form handles itself (quota, area, guarantee, inspection fee), else null.
   */
  const confirm = async (uploadPhotos: () => Promise<string[] | null>, consents: { guarantee?: GuaranteeConsent; inspectionFee?: InspectionFeeConsent } = {}): Promise<unknown> => {
    if (!draft || !priced || sending.current) return null;
    const content = requestOf(priced.edit);
    if (!content) return null;
    const guaranteeConsent = consents.guarantee;
    const inspectionFeeConsent = guaranteeConsent ? undefined : consents.inspectionFee;
    sending.current = true;
    setBusy(true); setFailure('');
    try {
      const photoUploadIds = await uploadPhotos();
      if (!photoUploadIds) return null;
      const { stored, edited } = content;
      const base = edited ?? stored;
      const request = photoUploadIds.length ? { ...base, data: { ...base.data, photoUploadIds } } : edited;
      const print = JSON.stringify([draft.id, draft.version, priced.quote.fingerprint, guaranteeConsent?.policyVersion ?? null, inspectionFeeConsent?.policyVersion ?? null, request]);
      if (command.current?.print !== print) command.current = { key: newCommandId(), print };
      const result = await assistedBookingDraftsApi.accept(draft.id, {
        operationKey: command.current.key, expectedVersion: draft.version, quoteFingerprint: priced.quote.fingerprint,
        ...(guaranteeConsent ? { guaranteeConsent } : {}), ...(inspectionFeeConsent ? { inspectionFeeConsent } : {}), ...(request ? { request } : {}),
      });
      const bookingId = result.bookingId ?? result.draft?.bookingId ?? null;
      const visitGroupId = result.visitGroupId ?? result.draft?.visitGroupId ?? null;
      if (bookingId || visitGroupId) { setView('ended'); setBooked({ bookingId, visitGroupId }); } else await load();
      return null;
    } catch (error) {
      const status = errorStatus(error);
      if (status === 0 || status >= 500) { setUnclear(true); setFailure('Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng yêu cầu.'); return null; }
      if (status === 429) { setFailure('Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.'); return null; }
      command.current = null;
      setUnclear(false);
      if (isInspectionFeeConsentError(error) || guaranteeRefusal(error) || isPendingVisitLimitError(error) || isServiceAreaPausedError(error)) return error;
      const quoteChange = quoteChangedDetails(error);
      if (quoteChange) {
        const before = priced.quote;
        if (quoteChange.quote) setPriced({ ...priced, quote: quoteChange.quote });
        const after = quoteChange.quote ?? await price(priced.edit);
        if (after) setChanged(changedQuoteLines(before, after));
        return null;
      }
      const message = extractApiErrorMessage(error, 'Chưa đặt được lịch. Kiểm tra lại rồi thử lại.');
      // An earlier press may have got through although its answer was lost: the draft then reads as booked.
      if (status === 404 || status === 409) {
        const now = await load();
        if (now && now.version !== draft.version) return null;
      }
      setFailure(message);
      return null;
    } finally { sending.current = false; setBusy(false); }
  };

  return { view, draft, quote: priced?.quote ?? null, availability: priced?.availability ?? null, pricing, priceError, changed, failure, unclear, notice, busy, booked, load: retryLoad, price, confirm };
}
export type AssistedDraftBookingState = ReturnType<typeof useAssistedDraftBooking>;
