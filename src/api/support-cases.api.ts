import apiClient, { type FreshReadConfig } from './client';

export type SupportCaseType =
  | 'matching_exhausted'
  | 'arrival_abnormal'
  | 'cash_non_response'
  | 'cash_mismatch'
  | 'cancellation_review'
  | 'parts_dispute'
  | 'warranty_dispute'
  | 'mid_job_interruption'
  | 'property_damage'
  | 'quality'
  | 'pricing_dispute'
  | 'conduct'
  | 'other'
  | 'technician_replacement';

export type SupportCaseStatus = 'open' | 'in_review' | 'resolved' | 'rejected';

/** Who the case waits for now (backend mine-progress.ts, SM 18/12/2026); null when an older server does not say. */
export type SupportCaseWaitingOn = 'fixhome' | 'customer' | 'technician' | 'none';
/**
 * What happens next for the reader of the case. SM R2 phase 2 added CONFIRM_PROPOSAL, WAIT_FOR_TECHNICIAN and VIEW_NEW_ORDER;
 * an unknown value from a newer server stays null and the screen only reads.
 */
export type SupportCaseNextStep = 'WAIT_FOR_REVIEW' | 'BEING_HANDLED' | 'CONFIRM_PROPOSAL' | 'CONFIRM_REBOOK'
  | 'WAIT_FOR_TECHNICIAN' | 'VIEW_NEW_ORDER' | 'VIEW_RESULT';

/**
 * The customer's view of a rebook proposal (backend MyRebookProposalDto). Only the server says whether it can be accepted or
 * declined; `version` (0 is valid) is sent back as `expectedVersion`. A technician never receives it.
 */
export interface MyRebookProposal {
  id: string;
  /** PENDING, ACCEPTED, DECLINED; null when a newer server sends something else (read-only, refresh). */
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | null;
  version: number;
  publicReason: string;
  proposedAt: string | null;
  decidedAt: string | null;
  canAccept: boolean;
  canDecline: boolean;
  /** Public sentence when the proposal waits but cannot be accepted right now (V3 A01); null otherwise or on older servers. */
  acceptUnavailableReason: string | null;
}

/** The receipt of an accept/decline (`{data:{receipt,case},meta:{replayed}}`); only what the app reads. */
export interface RebookDecisionResult {
  replayed: boolean;
  outcome: string | null;
  rebookBookingId: string | null;
}

export interface MySupportCase {
  id: string;
  caseType: SupportCaseType;
  status: SupportCaseStatus;
  /** `stop_or_replace` for the customer's request to stop the repair or change the technician (backend P0/P1, 28/10/2026). */
  requestIntent?: 'stop_or_replace' | null;
  /** `interrupted_for_rebook` when the manager closed the job so the customer can book again. */
  resolutionCode?: string | null;
  bookingId: string | null;
  serviceOrderId: string | null;
  reason: string;
  description: string | null;
  resolutionReason: string | null;
  evidenceRefs: string[] | null;
  isUrgent: boolean;
  respondBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  waitingOn?: SupportCaseWaitingOn | null;
  nextStep?: SupportCaseNextStep | null;
  /** Customer only, from the server; null when absent (older server, technician, no proposal). */
  rebookProposal?: MyRebookProposal | null;
  /** The closed booking the interruption draft opens from; only with nextStep CONFIRM_REBOOK. Never a new order. */
  rebookBookingId?: string | null;
  /** The new order, only when the server confirms it (nextStep VIEW_NEW_ORDER). The only link to "Xem đơn mới". */
  rebookServiceOrderId?: string | null;
  /** Set on a follow-up case: the closed case it continues. */
  parentCaseId?: string | null;
  /** The server allows a follow-up case on this closed case. */
  canFollowUp?: boolean;
}

export interface CreateSupportCasePayload {
  caseType: SupportCaseType;
  reason: string;
  description?: string;
  evidenceRefs?: string[];
  bookingId?: string;
  serviceOrderId?: string;
  isUrgent?: boolean;
}

export interface MySupportCaseQuery {
  page?: number;
  limit?: number;
  status?: SupportCaseStatus;
  serviceOrderId?: string;
  /** A booking with or without an order yet; the backend narrows to the reader's own cases only. */
  bookingId?: string;
}

export interface SupportCasePage {
  data: MySupportCase[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const CASE_TYPES = new Set<SupportCaseType>([
  'matching_exhausted',
  'arrival_abnormal',
  'cash_non_response',
  'cash_mismatch',
  'cancellation_review',
  'parts_dispute',
  'warranty_dispute',
  'mid_job_interruption',
  'property_damage',
  'quality',
  'pricing_dispute',
  'conduct',
  'other',
  'technician_replacement',
]);

const CASE_STATUSES = new Set<SupportCaseStatus>([
  'open',
  'in_review',
  'resolved',
  'rejected',
]);

const WAITING_ON = new Set<SupportCaseWaitingOn>(['fixhome', 'customer', 'technician', 'none']);
const NEXT_STEPS = new Set<SupportCaseNextStep>(['WAIT_FOR_REVIEW', 'BEING_HANDLED', 'CONFIRM_PROPOSAL', 'CONFIRM_REBOOK',
  'WAIT_FOR_TECHNICIAN', 'VIEW_NEW_ORDER', 'VIEW_RESULT']);
const PROPOSAL_STATUSES = new Set(['PENDING', 'ACCEPTED', 'DECLINED']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Phản hồi hỗ trợ không hợp lệ: thiếu ${field}.`);
  }
  return value.trim();
}

function asNullableString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') throw new Error('Phản hồi hỗ trợ không hợp lệ.');
  return value;
}

function optionalId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** A proposal that cannot be read safely (no id, no integer version) becomes null: never a button built on guesses. */
function normalizeProposal(value: unknown): MyRebookProposal | null {
  if (!isRecord(value)) return null;
  const id = optionalId(value.id);
  const version = value.version;
  if (!id || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) return null;
  const status = PROPOSAL_STATUSES.has(String(value.status)) ? (value.status as MyRebookProposal['status']) : null;
  return {
    id,
    status,
    version,
    publicReason: typeof value.publicReason === 'string' ? value.publicReason : '',
    proposedAt: optionalText(value.proposedAt),
    decidedAt: optionalText(value.decidedAt),
    // An unknown status never gets an action, whatever the flags say.
    canAccept: status === 'PENDING' && value.canAccept === true,
    canDecline: status === 'PENDING' && value.canDecline === true,
    acceptUnavailableReason: optionalText(value.acceptUnavailableReason),
  };
}

function unwrapData(value: unknown): unknown {
  if (isRecord(value) && 'data' in value) return value.data;
  return value;
}

function normalizeMine(value: unknown): MySupportCase {
  const raw = unwrapData(value);
  if (!isRecord(raw)) throw new Error('Backend trả về khiếu nại không hợp lệ.');
  const caseType = raw.caseType;
  const status = raw.status;
  if (!CASE_TYPES.has(caseType as SupportCaseType)) {
    throw new Error('Backend trả về loại khiếu nại không được hỗ trợ.');
  }
  if (!CASE_STATUSES.has(status as SupportCaseStatus)) {
    throw new Error('Backend trả về trạng thái khiếu nại không được hỗ trợ.');
  }
  const evidenceRefs = raw.evidenceRefs;
  if (
    evidenceRefs != null &&
    (!Array.isArray(evidenceRefs) || evidenceRefs.some((ref) => typeof ref !== 'string'))
  ) {
    throw new Error('Backend trả về ảnh minh chứng khiếu nại không hợp lệ.');
  }
  return {
    id: asString(raw.id, 'id'),
    caseType: caseType as SupportCaseType,
    status: status as SupportCaseStatus,
    requestIntent: raw.requestIntent === 'stop_or_replace' ? 'stop_or_replace' : null,
    resolutionCode: typeof raw.resolutionCode === 'string' ? raw.resolutionCode : null,
    bookingId: asNullableString(raw.bookingId),
    serviceOrderId: asNullableString(raw.serviceOrderId),
    reason: asString(raw.reason, 'reason'),
    description: asNullableString(raw.description),
    resolutionReason: asNullableString(raw.resolutionReason),
    evidenceRefs: evidenceRefs == null ? null : evidenceRefs.map(String),
    isUrgent: raw.isUrgent === true,
    respondBy: asNullableString(raw.respondBy),
    resolvedAt: asNullableString(raw.resolvedAt),
    createdAt: asString(raw.createdAt, 'createdAt'),
    updatedAt: asString(raw.updatedAt, 'updatedAt'),
    // Unknown or missing values stay null instead of failing the whole case: an older server simply does not send them.
    waitingOn: WAITING_ON.has(raw.waitingOn as SupportCaseWaitingOn) ? (raw.waitingOn as SupportCaseWaitingOn) : null,
    nextStep: NEXT_STEPS.has(raw.nextStep as SupportCaseNextStep) ? (raw.nextStep as SupportCaseNextStep) : null,
    rebookProposal: normalizeProposal(raw.rebookProposal),
    rebookBookingId: optionalId(raw.rebookBookingId),
    rebookServiceOrderId: optionalId(raw.rebookServiceOrderId),
    parentCaseId: optionalId(raw.parentCaseId),
    canFollowUp: raw.canFollowUp === true,
  };
}

function normalizeDecision(value: unknown): RebookDecisionResult {
  const body = isRecord(value) ? value : {};
  const data = isRecord(body.data) ? body.data : body;
  const receipt = isRecord(data.receipt) ? data.receipt : {};
  const meta = isRecord(body.meta) ? body.meta : {};
  return {
    replayed: meta.replayed === true,
    outcome: typeof receipt.outcome === 'string' ? receipt.outcome : null,
    rebookBookingId: optionalId(receipt.rebookBookingId),
  };
}

/** Participant-only projection shared by the bounded aftercare controller. */
export { normalizeMine as normalizeMySupportCase };

function normalizePositiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : fallback;
}

function normalizeQuery(query: MySupportCaseQuery): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  if (query.page !== undefined) params.page = query.page;
  if (query.limit !== undefined) params.limit = query.limit;
  if (query.status) params.status = query.status;
  if (query.serviceOrderId) params.serviceOrderId = query.serviceOrderId;
  if (query.bookingId) params.bookingId = query.bookingId;
  return params;
}

export const supportCasesApi = {
  /** `fresh` as for getMine: only this list read skips the short cache (live update, foreground, reconnect). */
  async listMine(query: MySupportCaseQuery = {}, options: { fresh?: boolean } = {}): Promise<SupportCasePage> {
    const config: FreshReadConfig = { params: normalizeQuery(query), ...(options.fresh ? { skipCache: true } : {}) };
    const response = await apiClient.get('/support/cases/mine', config);
    const body = response.data;
    if (!isRecord(body) || !Array.isArray(body.data)) {
      throw new Error('Backend trả về danh sách khiếu nại không hợp lệ.');
    }
    const meta = isRecord(body.meta) ? body.meta : {};
    const page = normalizePositiveInt(meta.page, query.page ?? 1) || 1;
    const limit = normalizePositiveInt(meta.limit, query.limit ?? 20) || 20;
    const total = normalizePositiveInt(meta.total, body.data.length);
    const totalPages = normalizePositiveInt(
      meta.totalPages,
      total === 0 ? 0 : Math.ceil(total / limit),
    );
    return {
      data: body.data.map(normalizeMine),
      total,
      page,
      limit,
      totalPages,
    };
  },

  /**
   * One case of the reader. `fresh` skips the short GET cache for this read only: a live update, coming back to the app,
   * a reconnect, a 409 or an unclear result must see the server, without turning the cache off for the rest of the app.
   */
  async getMine(id: string, options: { fresh?: boolean } = {}): Promise<MySupportCase> {
    const url = `/support/cases/mine/${encodeURIComponent(id)}`;
    const fresh: FreshReadConfig = { skipCache: true };
    const response = options.fresh ? await apiClient.get(url, fresh) : await apiClient.get(url);
    return normalizeMine(response.data);
  },

  /**
   * The customer accepts a rebook proposal. One user action = one `commandId` (UUIDv4); `expectedVersion` is the proposal's
   * `version`. Never retried automatically: a 409 means read the case again.
   */
  async acceptProposal(caseId: string, proposalId: string, body: { commandId: string; expectedVersion: number }): Promise<RebookDecisionResult> {
    const response = await apiClient.post(
      `/support/cases/mine/${encodeURIComponent(caseId)}/rebook-proposals/${encodeURIComponent(proposalId)}/accept`,
      { commandId: body.commandId, expectedVersion: body.expectedVersion },
    );
    return normalizeDecision(response.data);
  },

  /** The customer declines; the optional note (≤ 500) goes to FixHome only. The old order stays as it is. */
  async declineProposal(caseId: string, proposalId: string, body: { commandId: string; expectedVersion: number; note?: string }): Promise<RebookDecisionResult> {
    const note = body.note?.trim();
    const response = await apiClient.post(
      `/support/cases/mine/${encodeURIComponent(caseId)}/rebook-proposals/${encodeURIComponent(proposalId)}/decline`,
      { commandId: body.commandId, expectedVersion: body.expectedVersion, ...(note ? { note } : {}) },
    );
    return normalizeDecision(response.data);
  },

  /** A new case that continues a closed one (only when the server sent `canFollowUp`); never reopens the old case. */
  async createFollowUp(caseId: string, body: { commandId: string; caseType: SupportCaseType; reason: string; description?: string }): Promise<MySupportCase> {
    const description = body.description?.trim();
    const response = await apiClient.post(`/support/cases/mine/${encodeURIComponent(caseId)}/follow-up`, {
      commandId: body.commandId, caseType: body.caseType, reason: body.reason.trim(), ...(description ? { description } : {}),
    });
    return normalizeMine(response.data);
  },

  /**
   * The customer asks the manager to stop the repair or change the technician (one order under repair). The server holds
   * completion; this is a request, not a cancellation. The same open request comes back if it is sent twice.
   */
  async requestStopReplace(serviceOrderId: string, reason: string): Promise<void> {
    await apiClient.post(`/service-orders/${encodeURIComponent(serviceOrderId)}/stop-replace-request`, { reason: reason.trim() });
  },

  /** Technician typed report for manager review (REPORT_ONLY: never stops or cancels the order). */
  async createTechnicianReport(payload: {
    intent: 'REPORT_ONLY'; serviceOrderId: string; reasonClass: string; reasonCode: string; reason: string;
  }): Promise<void> {
    await apiClient.post('/support/cases/technician-report', payload);
  },

  async createCase(payload: CreateSupportCasePayload): Promise<MySupportCase> {
    const response = await apiClient.post('/support/cases', payload);
    return normalizeMine(response.data);
  },
};
