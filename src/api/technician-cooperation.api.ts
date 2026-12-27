// V3 C (Backend `technicians/me/cooperation*`, hợp đồng backend docs/V3-C-HOP-TAC-KTV.md): kỹ thuật viên dừng hợp tác
// qua hai bước (xem trước, xác nhận có biên nhận) và xin quay lại. Mọi quyền và điều kiện do Backend quyết; app chỉ đọc
// cờ khả năng (`canStartExit`, `canRequestReturn`) và hiển thị. Dữ liệu sai dạng thì bỏ, không đoán.
import apiClient, { type FreshReadConfig } from './client';

export const EXIT_REASONS = ['TEMPORARY_BREAK', 'CHANGE_JOB', 'OTHER'] as const;
export type ExitReasonCode = typeof EXIT_REASONS[number];
export type CooperationState = 'ACTIVE' | 'EXITED';
export type ReserveState = 'NONE' | 'HELD' | 'RELEASED' | 'OWNER_REVIEW';
export type ReserveQuoteStatus = 'NOT_APPLIED' | 'QUOTED' | 'UNKNOWN';
export type ReturnStatus = 'REQUESTED' | 'NEEDS_INFO' | 'APPROVED' | 'REJECTED';

export interface Obligations { activeOrders: number; activeWarranties: number; openClaims: number; observedAt: string | null }
export interface ExitReceipt {
  episodeId: string;
  receiptNo: string;
  confirmedAt: string;
  reasonCode: ExitReasonCode | null;
  reasonText: string | null;
  policyVersion: string;
  obligationsAtConfirm: Obligations | null;
  obligationsClearedAt: string | null;
  endedAt: string | null;
  reserve: { state: ReserveState; amountVnd: number; live: boolean; quoteStatus: ReserveQuoteStatus; heldAt: string | null; releasedAt: string | null;
    /** FINAL F11: khoản giữ dùng chung của lần dừng này (sổ thử nghiệm), null nếu không có. */
    holdId: string | null; sandbox: boolean } | null;
}
/** FINAL F11: lý do khoản bảo đảm chưa được trả, theo lần kiểm tra gần nhất của máy chủ. */
export type HoldPendingReason = 'ACTIVE_ORDERS' | 'ACTIVE_WARRANTIES' | 'OPEN_CLAIMS' | 'READ_FAILED';
/** FINAL F11: một khoản bảo đảm của kỹ thuật viên, dùng chung cho các lần dừng hợp tác. */
export interface SecurityHold {
  id: string;
  ledger: 'SANDBOX' | 'LIVE';
  state: 'HELD' | 'RELEASED';
  amountVnd: number;
  heldAt: string | null;
  releasedAt: string | null;
  pendingReason: HoldPendingReason | null;
  lastCheckedAt: string | null;
  reviewRequired: boolean;
}
export interface ReturnRequest {
  id: string; episodeId: string; status: ReturnStatus; reason: string; publicNote: string | null;
  createdAt: string; decidedAt: string | null; version: number;
}
/** V5: điều khoản dừng hợp tác có phiên bản, máy chủ trả nguyên văn; app chỉ hiển thị. */
export interface CooperationTerms {
  version: string;
  /** Có giá trị khi là bản thử nghiệm, ví dụ "Môi trường kiểm thử". */
  environmentLabel: string | null;
  title: string;
  sections: { title: string; body: string }[];
  confirmStatement: string;
}
export interface CooperationMine {
  state: CooperationState;
  policyVersion: string;
  /** null: máy chủ chưa gửi điều khoản dùng được, nên chưa cho xác nhận. */
  terms: CooperationTerms | null;
  exitEnabled: boolean;
  canStartExit: boolean;
  canRequestReturn: boolean;
  currentReceipt: ExitReceipt | null;
  /** null: chưa đọc được (KHÔNG có nghĩa là đã xong). */
  currentObligations: Obligations | null;
  returnRequest: ReturnRequest | null;
  /** FINAL F11: số dư cần giữ trong ví để nhận việc (khác khoản bảo đảm). null: máy chủ chưa gửi. */
  jobMinimumBalanceVnd: number | null;
  /** FINAL F11: khoản bảo đảm đang giữ, hoặc khoản gần nhất; null nếu chưa có. */
  securityHold: SecurityHold | null;
  pastReceipts: { episodeId: string; receiptNo: string; confirmedAt: string; endedAt: string | null }[];
}
export interface ExitPreview {
  previewId: string;
  expiresAt: string;
  policyVersion: string;
  terms: CooperationTerms | null;
  reasonCode: ExitReasonCode;
  reasonText: string | null;
  obligations: Obligations;
  reserve: {
    status: ReserveQuoteStatus; amountVnd: number; live: boolean; sufficient: boolean | null; sandbox: boolean;
    /** L06: an existing HELD amount this exit will share instead of holding more (only while live holds are off). */
    sharedHold: { id: string; amountVnd: number; ledger?: 'LIVE' | 'SANDBOX' } | null;
  };
}

/**
 * L06 (§1.3 of V3-C-HOP-TAC-KTV): what the screen showed when the technician pressed send, so a manager's decision in
 * between is refused (409 COOPERATION_VERSION_CHANGED) instead of the answer landing on another request. First request of
 * an exit: only `episodeId`; answering a shown request: its id and version as well.
 */
export interface ReturnGuards { episodeId: string | null; returnRequestId: string | null; expectedVersion: number | null }

export function returnGuardsOf(mine: Pick<CooperationMine, 'currentReceipt' | 'returnRequest'> | null): ReturnGuards {
  const episodeId = mine?.currentReceipt?.episodeId ?? null;
  const request = mine?.returnRequest && mine.returnRequest.episodeId === episodeId ? mine.returnRequest : null;
  return { episodeId, returnRequestId: request?.id ?? null, expectedVersion: request ? request.version : null };
}

/** SM-07: one thing still open after stopping: an order, a warranty or a warranty claim. */
export const OBLIGATION_KINDS = ['ORDER', 'WARRANTY', 'CLAIM'] as const;
export type ObligationKind = (typeof OBLIGATION_KINDS)[number];
export interface ObligationItem {
  kind: ObligationKind;
  orderId: string;
  orderCode: string | null;
  claimId: string | null;
  status: string;
  dueAt: string | null;
  coverages: { id: string; label: string; status: string; expiresAt: string | null }[];
  canOpen: boolean;
  /** Shown only: the claim is with another technician. */
  readOnly: boolean;
  blockedReason: string | null;
}
/** Rows and counts of one server read. `clearedAt` is the server's own confirmation, never worked out here. */
export interface ObligationPage { items: ObligationItem[]; total: number; page: number; totalPages: number; counts: Obligations; clearedAt: string | null }

type Rec = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const unwrap = (body: unknown): unknown => (isRec(body) && 'data' in body ? body.data : body);
const id = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const date = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const money = (v: unknown) => { const n = typeof v === 'string' ? Number(v) : v; return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null; };
const oneOf = <T extends string>(v: unknown, values: readonly T[]): T | null => (values.includes(v as T) ? (v as T) : null);
const RESERVE_STATES = ['NONE', 'HELD', 'RELEASED', 'OWNER_REVIEW'] as const;
const QUOTE_STATUSES = ['NOT_APPLIED', 'QUOTED', 'UNKNOWN'] as const;
const RETURN_STATUSES = ['REQUESTED', 'NEEDS_INFO', 'APPROVED', 'REJECTED'] as const;
const PENDING_REASONS = ['ACTIVE_ORDERS', 'ACTIVE_WARRANTIES', 'OPEN_CLAIMS', 'READ_FAILED'] as const;

/** FINAL F11: khoản bảo đảm; thiếu mã, trạng thái hay số tiền thì bỏ (không đoán). */
export function normalizeSecurityHold(v: unknown): SecurityHold | null {
  if (!isRec(v)) return null;
  const hid = id(v.id); const ledger = oneOf(v.ledger, ['SANDBOX', 'LIVE'] as const);
  const state = oneOf(v.state, ['HELD', 'RELEASED'] as const); const amountVnd = money(v.amountVnd);
  if (!hid || !ledger || !state || amountVnd === null) return null;
  return { id: hid, ledger, state, amountVnd, heldAt: date(v.heldAt), releasedAt: date(v.releasedAt),
    pendingReason: state === 'HELD' ? oneOf(v.pendingReason, PENDING_REASONS) : null, lastCheckedAt: date(v.lastCheckedAt),
    reviewRequired: v.reviewRequired === true };
}

function obligations(v: unknown): Obligations | null {
  if (!isRec(v)) return null;
  const o = count(v.activeOrders); const w = count(v.activeWarranties); const c = count(v.openClaims);
  return o === null || w === null || c === null ? null : { activeOrders: o, activeWarranties: w, openClaims: c, observedAt: date(v.observedAt) };
}

/** Thiếu dòng hay số đếm là đọc lỗi, không phải "không còn gì". */
export function normalizeObligationPage(body: unknown): ObligationPage {
  const meta = isRec(body) && isRec(body.meta) ? body.meta : {};
  const rows = isRec(body) && Array.isArray(body.data) ? body.data : null;
  const counts = obligations(meta.obligations); const total = count(meta.total); const page = count(meta.page); const totalPages = count(meta.totalPages);
  if (!rows || !counts || total === null || page === null || totalPages === null) throw new Error('Backend trả về danh sách nghĩa vụ không hợp lệ.');
  const items = rows.map((raw): ObligationItem => {
    const r = isRec(raw) ? raw : {};
    const kind = oneOf(r.kind, OBLIGATION_KINDS); const orderId = str(r.orderId);
    if (!kind || !orderId) throw new Error('Backend trả về nghĩa vụ không hợp lệ.');
    return { kind, orderId, orderCode: str(r.orderCode), claimId: str(r.claimId), status: str(r.status) ?? '', dueAt: date(r.dueAt),
      coverages: (Array.isArray(r.coverages) ? r.coverages : []).filter(isRec).map((c, i) => ({
        id: str(c.id) ?? String(i), label: str(c.label) ?? 'Bảo hành dịch vụ', status: str(c.status) ?? '', expiresAt: date(c.expiresAt) })),
      canOpen: r.canOpen === true,
      // Only an explicit false gives back the right to act.
      readOnly: r.readOnly !== false, blockedReason: str(r.blockedReason) };
  });
  return { items, total, page, totalPages, counts, clearedAt: date(meta.obligationsClearedAt) };
}

/** Điều khoản đủ phần mới dùng: thiếu phiên bản, mục hay câu xác nhận thì coi như chưa có (không cho xác nhận). */
export function normalizeTerms(v: unknown): CooperationTerms | null {
  if (!isRec(v)) return null;
  const version = str(v.version); const title = str(v.title); const confirmStatement = str(v.confirmStatement);
  const sections = Array.isArray(v.sections) ? v.sections.flatMap((x) => {
    if (!isRec(x)) return [];
    const t = str(x.title); const b = str(x.body);
    return t && b ? [{ title: t, body: b }] : [];
  }) : [];
  if (!version || !title || !confirmStatement || !sections.length || sections.length !== (v.sections as unknown[]).length) return null;
  return { version, environmentLabel: str(v.environmentLabel), title, sections, confirmStatement };
}

export function normalizeReceipt(v: unknown): ExitReceipt | null {
  if (!isRec(v)) return null;
  const episodeId = id(v.episodeId); const receiptNo = str(v.receiptNo); const confirmedAt = date(v.confirmedAt);
  if (!episodeId || !receiptNo || !confirmedAt) return null;
  let reserve: ExitReceipt['reserve'] = null;
  if (isRec(v.reserve)) {
    const state = oneOf(v.reserve.state, RESERVE_STATES); const amountVnd = money(v.reserve.amountVnd);
    if (state && amountVnd !== null) {
      reserve = { state, amountVnd, live: v.reserve.live === true, quoteStatus: oneOf(v.reserve.quoteStatus, QUOTE_STATUSES) ?? 'UNKNOWN',
        heldAt: date(v.reserve.heldAt), releasedAt: date(v.reserve.releasedAt), holdId: id(v.reserve.holdId), sandbox: v.reserve.sandbox === true };
    }
  }
  return { episodeId, receiptNo, confirmedAt, reasonCode: oneOf(v.reasonCode, EXIT_REASONS), reasonText: str(v.reasonText),
    policyVersion: str(v.policyVersion) ?? '', obligationsAtConfirm: obligations(v.obligationsAtConfirm),
    obligationsClearedAt: date(v.obligationsClearedAt), endedAt: date(v.endedAt), reserve };
}

export function normalizeReturnRequest(v: unknown): ReturnRequest | null {
  if (!isRec(v)) return null;
  const rid = id(v.id); const episodeId = id(v.episodeId); const status = oneOf(v.status, RETURN_STATUSES);
  const version = count(v.version); const createdAt = date(v.createdAt);
  if (!rid || !episodeId || !status || version === null || !createdAt) return null;
  return { id: rid, episodeId, status, reason: typeof v.reason === 'string' ? v.reason : '', publicNote: str(v.publicNote),
    createdAt, decidedAt: date(v.decidedAt), version };
}

export function normalizeMine(body: unknown): CooperationMine {
  const v = unwrap(body);
  if (!isRec(v)) throw new Error('Backend trả về trạng thái hợp tác không hợp lệ.');
  const state = oneOf(v.state, ['ACTIVE', 'EXITED'] as const);
  if (!state) throw new Error('Backend trả về trạng thái hợp tác không hợp lệ.');
  return {
    state,
    policyVersion: str(v.policyVersion) ?? '',
    terms: normalizeTerms(v.terms),
    exitEnabled: v.exitEnabled === true,
    // Chỉ mở thao tác khi máy chủ nói rõ, và đúng trạng thái.
    canStartExit: v.canStartExit === true && state === 'ACTIVE',
    canRequestReturn: v.canRequestReturn === true && state === 'EXITED',
    currentReceipt: normalizeReceipt(v.currentReceipt),
    currentObligations: obligations(v.currentObligations),
    returnRequest: normalizeReturnRequest(v.returnRequest),
    jobMinimumBalanceVnd: money(v.jobMinimumBalanceVnd),
    securityHold: normalizeSecurityHold(v.securityHold),
    pastReceipts: Array.isArray(v.pastReceipts) ? v.pastReceipts.flatMap((r) => {
      if (!isRec(r)) return [];
      const episodeId = id(r.episodeId); const receiptNo = str(r.receiptNo); const confirmedAt = date(r.confirmedAt);
      return episodeId && receiptNo && confirmedAt ? [{ episodeId, receiptNo, confirmedAt, endedAt: date(r.endedAt) }] : [];
    }) : [],
  };
}

function normalizePreview(body: unknown): ExitPreview {
  const v = unwrap(body);
  const ob = isRec(v) ? obligations(v.obligations) : null;
  const previewId = isRec(v) ? id(v.previewId) : null;
  const reasonCode = isRec(v) ? oneOf(v.reasonCode, EXIT_REASONS) : null;
  const r = isRec(v) && isRec(v.reserve) ? v.reserve : null;
  const status = r ? oneOf(r.status, QUOTE_STATUSES) : null;
  const amountVnd = r ? money(r.amountVnd) : null;
  if (!isRec(v) || !previewId || !reasonCode || !ob || !date(v.expiresAt) || !str(v.policyVersion) || !status || amountVnd === null) {
    throw new Error('Backend trả về bản xem trước không hợp lệ.');
  }
  return { previewId, expiresAt: v.expiresAt as string, policyVersion: v.policyVersion as string,
    terms: normalizeTerms(v.terms), reasonCode, reasonText: str(v.reasonText),
    obligations: ob, reserve: { status, amountVnd, live: r!.live === true, sufficient: typeof r!.sufficient === 'boolean' ? r!.sufficient : null, sandbox: r!.sandbox === true,
      sharedHold: sharedHoldOf(r!.sharedHold) } };
}

function sharedHoldOf(value: unknown): ExitPreview['reserve']['sharedHold'] {
  if (!isRec(value)) return null;
  const holdId = id(value.id); const amountVnd = money(value.amountVnd);
  return holdId && amountVnd !== null ? { id: holdId, amountVnd,
    ...(value.ledger === 'LIVE' || value.ledger === 'SANDBOX' ? { ledger: value.ledger } : {}) } : null;
}

const replayedOf = (body: unknown) => isRec(body) && isRec(body.meta) && body.meta.replayed === true;

export const technicianCooperationApi = {
  async getMine(): Promise<CooperationMine> {
    const config: FreshReadConfig = { skipCache: true };
    return normalizeMine((await apiClient.get('/technicians/me/cooperation', config)).data);
  },
  async obligations(query: { kind: ObligationKind | null; page: number; limit: number }): Promise<ObligationPage> {
    const config: FreshReadConfig = { skipCache: true, params: { page: query.page, limit: query.limit, ...(query.kind ? { kind: query.kind } : {}) } };
    return normalizeObligationPage((await apiClient.get('/technicians/me/cooperation/obligations', config)).data);
  },
  async preview(reasonCode: ExitReasonCode, reasonText?: string): Promise<ExitPreview> {
    const text = reasonText?.trim();
    return normalizePreview((await apiClient.post('/technicians/me/cooperation/exit-preview', { reasonCode, ...(text ? { reasonText: text } : {}) })).data);
  },
  async confirm(previewId: string, acceptedPolicyVersion: string, requestId: string): Promise<{ receipt: ExitReceipt; replayed: boolean }> {
    const body = (await apiClient.post('/technicians/me/cooperation/exit-confirm', { previewId, acceptedPolicyVersion, requestId })).data;
    const receipt = normalizeReceipt(unwrap(body));
    if (!receipt) throw new Error('Backend trả về biên nhận không hợp lệ.');
    return { receipt, replayed: replayedOf(body) };
  },
  async receipt(episodeId: string): Promise<ExitReceipt> {
    const config: FreshReadConfig = { skipCache: true };
    const receipt = normalizeReceipt(unwrap((await apiClient.get(`/technicians/me/cooperation/receipts/${episodeId}`, config)).data));
    if (!receipt) throw new Error('Backend trả về biên nhận không hợp lệ.');
    return receipt;
  },
  async requestReturn(reason: string, requestId: string, guards?: ReturnGuards): Promise<{ request: ReturnRequest; replayed: boolean }> {
    // A guard is sent only when known; the id and the version always go together (a version alone can match another request).
    const guard = guards?.episodeId ? {
      episodeId: guards.episodeId,
      ...(guards.returnRequestId && guards.expectedVersion !== null ? { returnRequestId: guards.returnRequestId, expectedVersion: guards.expectedVersion } : {}),
    } : {};
    const body = (await apiClient.post('/technicians/me/cooperation/return-requests', { reason: reason.trim(), requestId, ...guard })).data;
    const request = normalizeReturnRequest(unwrap(body));
    if (!request) throw new Error('Backend trả về yêu cầu không hợp lệ.');
    return { request, replayed: replayedOf(body) };
  },
};

/** Mã lỗi 409 của Backend → câu cho kỹ thuật viên. */
export const COOPERATION_ERROR_TEXT: Record<string, string> = {
  COOPERATION_EXIT_DISABLED: 'Chức năng dừng hợp tác hiện chưa mở.',
  COOPERATION_PREVIEW_STALE: 'Thông tin đã thay đổi so với bản xem trước. Vui lòng xem lại trước khi xác nhận.',
  COOPERATION_ALREADY_EXITED: 'Bạn đã dừng hợp tác trước đó.',
  COOPERATION_RETURN_OPEN: 'Bạn đã có yêu cầu quay lại đang chờ xem xét.',
  COOPERATION_VERSION_CHANGED: 'FixHome vừa cập nhật yêu cầu của bạn. Vui lòng xem trạng thái mới trước khi gửi.',
  COOPERATION_COMMAND_REUSED: 'Yêu cầu không hợp lệ. Vui lòng tải lại và thử lại.',
};

export function cooperationErrorCode(error: unknown): string | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (!isRec(data)) return null;
  const err = isRec(data.error) ? data.error : data;
  return typeof err.code === 'string' ? err.code : null;
}
