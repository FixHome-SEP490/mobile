import type { GuaranteeConsent } from './booking-guarantee.api';
import type { InspectionFeeConsent } from './inspection-fee.api';
import apiClient, { type FreshReadConfig } from './client';

/**
 * D2: a booking draft a service manager prepared for the customer inside a support case (backend contract "D2" in
 * `docs/V4-SM-CONSOLE-CONTRACT.md`). The customer only reads, accepts or declines; nothing is booked until the accept
 * succeeds, and the booking is then made exactly as if the customer had sent it.
 */
export type AssistedDraftStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN' | 'EXPIRED' | 'INVALIDATED';
const STATUSES = new Set<AssistedDraftStatus>(['PENDING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED', 'INVALIDATED']);

export interface AssistedQuoteLine {
  serviceId: string;
  serviceName: string;
  pricingMode: string | null;
  /** Null when the price is set after the inspection. */
  unitPriceVnd: number | null;
  quantity: number;
  variantCode: string | null;
  scope: string | null;
}

export interface AssistedQuote { lines: AssistedQuoteLine[]; computedAt: string | null; fingerprint: string }

export interface AssistedAvailability { slotValid: boolean; areaPaused: boolean; pendingVisitQuotaOk: boolean; customerSuspended: boolean }

/** What accepting would submit, as stored on the draft. Kept as the server sent it: an edit changes only the fields it knows. */
export interface AssistedRequest { kind: 'booking' | 'visit_group'; data: Record<string, unknown> }

export interface AssistedDraft {
  id: string;
  caseId: string;
  status: AssistedDraftStatus;
  version: number;
  kind: 'booking' | 'visit_group';
  /** `urgent` ("Tới ngay") has no date and no session. An older server sends no mode: that is `scheduled`. */
  schedule: { mode: 'scheduled' | 'urgent'; date: string | null; slot: string | null };
  /** The quote the service manager saw when sending. */
  quote: AssistedQuote | null;
  contextNote: string | null;
  expiresAt: string | null;
  decidedAt: string | null;
  declineNote: string | null;
  invalidatedReason: string | null;
  bookingId: string | null;
  visitGroupId: string | null;
  canAccept: boolean;
  canDecline: boolean;
  /** Number of devices of a visit group request; null for a single booking. */
  itemCount: number | null;
  /** Null when the server did not send one (the card in the support chat, an older server): nothing to edit then. */
  request: AssistedRequest | null;
  /** Detail only (`GET mine/:id`). */
  address: { label: string | null; text: string | null; areaPaused: boolean } | null;
  currentQuote: AssistedQuote | null;
  availability: AssistedAvailability | null;
  quoteChanged: boolean;
}

export interface AssistedDecision { draft: AssistedDraft | null; bookingId: string | null; visitGroupId: string | null; replayed: boolean }

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const unwrap = (v: unknown): unknown => (isRec(v) && 'data' in v ? v.data : v);

function quoteOf(value: unknown): AssistedQuote | null {
  if (!isRec(value) || !Array.isArray(value.lines)) return null;
  const fingerprint = text(value.fingerprint);
  if (!fingerprint) return null;
  const lines = value.lines.flatMap((line): AssistedQuoteLine[] => {
    if (!isRec(line)) return [];
    const serviceId = text(line.serviceId);
    const quantity = Number(line.quantity);
    if (!serviceId || !Number.isInteger(quantity) || quantity < 1) return [];
    const price = line.unitPriceVnd;
    return [{
      serviceId, serviceName: text(line.serviceName) ?? 'Dịch vụ', pricingMode: text(line.pricingMode),
      unitPriceVnd: typeof price === 'number' && Number.isFinite(price) && price >= 0 ? price : null,
      quantity, variantCode: text(line.variantCode), scope: text(line.scope),
    }];
  });
  return { lines, computedAt: text(value.computedAt), fingerprint };
}

/** Same rule as the server: the inspection fee concerns a device whose price is set after the inspection. */
export const quoteNeedsInspectionFee = (quote: AssistedQuote | null | undefined): boolean =>
  !!quote?.lines.some((line) => line.pricingMode?.toLowerCase() === 'inspection_required');

function availabilityOf(value: unknown): AssistedAvailability | null {
  if (!isRec(value)) return null;
  return { slotValid: value.slotValid !== false, areaPaused: value.areaPaused === true,
    pendingVisitQuotaOk: value.pendingVisitQuotaOk !== false, customerSuspended: value.customerSuspended === true };
}

/** A draft the app cannot place (no id, unknown status) is rejected rather than shown half empty. */
export function normalizeAssistedDraft(value: unknown): AssistedDraft | null {
  const raw = unwrap(value);
  if (!isRec(raw)) return null;
  const id = text(raw.id); const caseId = text(raw.caseId);
  const version = Number(raw.version);
  if (!id || !caseId || !STATUSES.has(raw.status as AssistedDraftStatus) || !Number.isInteger(version) || version < 1) return null;
  const status = raw.status as AssistedDraftStatus;
  const schedule = isRec(raw.schedule) ? raw.schedule : {};
  const caps = isRec(raw.capabilities) ? raw.capabilities : {};
  const kind = raw.kind === 'visit_group' ? 'visit_group' : 'booking';
  const request = isRec(raw.request) && raw.request.kind === kind && isRec(raw.request.data) ? { kind, data: raw.request.data } as AssistedRequest : null;
  const data = request?.data ?? {};
  const address = isRec(raw.address) ? raw.address : null;
  const pending = status === 'PENDING';
  return {
    id, caseId, status, version,
    kind,
    schedule: schedule.mode === 'urgent' ? { mode: 'urgent', date: null, slot: null } : { mode: 'scheduled', date: text(schedule.date), slot: text(schedule.slot) },
    quote: quoteOf(raw.quote),
    contextNote: text(raw.contextNote),
    expiresAt: text(raw.expiresAt),
    decidedAt: text(raw.decidedAt),
    declineNote: text(raw.declineNote),
    invalidatedReason: text(raw.invalidatedReason),
    bookingId: text(raw.bookingId),
    visitGroupId: text(raw.visitGroupId),
    // An action is offered only when the server allows it and the draft is still waiting, whatever the flags say.
    canAccept: pending && caps.canAccept === true,
    canDecline: pending && caps.canDecline === true,
    itemCount: Array.isArray(data.items) ? data.items.length : null,
    request,
    address: address ? { label: text(address.label), text: text(address.text), areaPaused: address.areaPaused === true } : null,
    currentQuote: quoteOf(raw.currentQuote),
    availability: availabilityOf(raw.availability),
    quoteChanged: raw.quoteChanged === true,
  };
}

/** `POST mine/:id/preview`: the price and the checks for content the customer edited; nothing is written. */
export interface AssistedPreview { quote: AssistedQuote; availability: AssistedAvailability | null }

function decisionOf(body: unknown): AssistedDecision {
  const b = isRec(body) ? body : {};
  const data = isRec(b.data) ? b.data : b;
  const receipt = isRec(data.receipt) ? data.receipt : {};
  const meta = isRec(b.meta) ? b.meta : {};
  return { draft: normalizeAssistedDraft(data.draft), bookingId: text(receipt.bookingId), visitGroupId: text(receipt.visitGroupId), replayed: meta.replayed === true };
}

/** 409 ASSISTED_DRAFT_QUOTE_CHANGED carries the new quote and version; nothing was booked. */
export function quoteChangedDetails(error: unknown): { quote: AssistedQuote | null; version: number | null } | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (!isRec(data)) return null;
  const err = isRec(data.error) ? data.error : data;
  if (err.code !== 'ASSISTED_DRAFT_QUOTE_CHANGED') return null;
  const details = isRec(err.details) ? err.details : {};
  const version = Number(details.version);
  return { quote: quoteOf(details.quote), version: Number.isInteger(version) && version >= 1 ? version : null };
}

export const assistedBookingDraftsApi = {
  /**
   * The newest draft of one support case: `?caseId=` on the server; an older server refuses that field (400), then the
   * newest 50 are read and filtered here (one PENDING per case, newest first). Rows of another case are never used.
   */
  async latestForCase(caseId: string): Promise<AssistedDraft | null> {
    const read = (params: Record<string, unknown>) => {
      const config: FreshReadConfig = { params, skipCache: true };
      return apiClient.get('/assisted-booking-drafts/mine', config);
    };
    let body: unknown;
    try {
      body = (await read({ caseId, page: 1, limit: 50 })).data;
    } catch (error) {
      if (Number((error as { response?: { status?: number } })?.response?.status) !== 400) throw error;
      body = (await read({ page: 1, limit: 50 })).data;
    }
    const rows = isRec(body) && Array.isArray(body.data) ? body.data : [];
    for (const row of rows) {
      const draft = normalizeAssistedDraft(row);
      if (draft && draft.caseId === caseId) return draft;
    }
    return null;
  },

  /** One draft with the quote recomputed now, the address and the availability. Never cached. */
  async detail(id: string): Promise<AssistedDraft> {
    const config: FreshReadConfig = { skipCache: true };
    const draft = normalizeAssistedDraft((await apiClient.get(`/assisted-booking-drafts/mine/${encodeURIComponent(id)}`, config)).data);
    if (!draft || draft.id !== id) throw new Error('Backend trả về bản nháp không hợp lệ.');
    return draft;
  },

  /** Prices what the customer edited; the fingerprint of the answer is the one to send with `accept`. */
  async preview(id: string, request: AssistedRequest): Promise<AssistedPreview> {
    const body = unwrap((await apiClient.post(`/assisted-booking-drafts/mine/${encodeURIComponent(id)}/preview`, { request })).data);
    const quote = isRec(body) ? quoteOf(body.quote) : null;
    if (!quote) throw new Error('Backend trả về giá không hợp lệ.');
    return { quote, availability: availabilityOf((body as Rec).availability) };
  },

  /**
   * `request` only when the customer changed the content; without it the draft is accepted as prepared. The consents are the
   * customer's own and stay outside `request` (the server refuses them there); a guarantee replaces the inspection fee.
   */
  async accept(id: string, body: { operationKey: string; expectedVersion: number; quoteFingerprint: string; guaranteeConsent?: GuaranteeConsent; inspectionFeeConsent?: InspectionFeeConsent; request?: AssistedRequest }): Promise<AssistedDecision> {
    return decisionOf((await apiClient.post(`/assisted-booking-drafts/mine/${encodeURIComponent(id)}/accept`, body)).data);
  },

  async decline(id: string, body: { operationKey: string; expectedVersion: number; note?: string }): Promise<AssistedDecision> {
    const note = body.note?.trim();
    return decisionOf((await apiClient.post(`/assisted-booking-drafts/mine/${encodeURIComponent(id)}/decline`, {
      operationKey: body.operationKey, expectedVersion: body.expectedVersion, ...(note ? { note } : {}),
    })).data);
  },
};
