import apiClient from './client';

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
export type SupportCaseWaitingOn = 'fixhome' | 'customer' | 'none';
/** What happens next for the reader of the case. */
export type SupportCaseNextStep = 'WAIT_FOR_REVIEW' | 'BEING_HANDLED' | 'CONFIRM_REBOOK' | 'VIEW_RESULT';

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

const WAITING_ON = new Set<SupportCaseWaitingOn>(['fixhome', 'customer', 'none']);
const NEXT_STEPS = new Set<SupportCaseNextStep>(['WAIT_FOR_REVIEW', 'BEING_HANDLED', 'CONFIRM_REBOOK', 'VIEW_RESULT']);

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
  return params;
}

export const supportCasesApi = {
  async listMine(query: MySupportCaseQuery = {}): Promise<SupportCasePage> {
    const response = await apiClient.get('/support/cases/mine', {
      params: normalizeQuery(query),
    });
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

  async getMine(id: string): Promise<MySupportCase> {
    const response = await apiClient.get(
      `/support/cases/mine/${encodeURIComponent(id)}`,
    );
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
