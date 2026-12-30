import apiClient from './client';
import { formatAddressText } from '../utils/vn-text';
import { appendImage, EVIDENCE_UPLOAD_TIMEOUT, type CheckInFaceChallenge, type EvidenceUploadImage, type PartDeclarationPatch, type PartDeclarationSource, type PartDeclarationView, type WarrantyClaimView } from './orders.api';
import { claimStatuses, existingRefs, lineCompletionsOf, lineFindingsOf, normalizeClaim, record, uuid4, validTimestamp, warrantyCommandPayload, type WarrantyCommand } from '../features/order-flow/aftercare/aftercare-contracts';

export type TechnicianWarrantyClaimStatus =
  | 'submitted'
  | 'accepted'
  | 'inspected'
  | 'in_progress'
  | 'awaiting_customer'
  | 'disputed'
  | 'resolved'
  | 'rejected';

export type TechnicianWarrantyVisitStatus =
  | 'scheduled'
  | 'checked_in'
  | 'inspected'
  | 'completed'
  | 'cancelled';

export interface TechnicianWarrantyOverview {
  id: string;
  status: TechnicianWarrantyClaimStatus;
  submittedAt: string;
  orderCode: string;
  serviceName: string;
  coverageItemDescription: string | null;
  coverageExpiresAt: string | null;
  visitStatus: TechnicianWarrantyVisitStatus | null;
  scheduledAt: string | null;
}

const CLAIM_STATUSES = new Set<TechnicianWarrantyClaimStatus>([
  'submitted',
  'accepted',
  'inspected',
  'in_progress',
  'awaiting_customer',
  'disputed',
  'resolved',
  'rejected',
]);

const VISIT_STATUSES = new Set<TechnicianWarrantyVisitStatus>([
  'scheduled',
  'checked_in',
  'inspected',
  'completed',
  'cancelled',
]);

const LIST_ERROR = 'Không thể tải danh sách bảo hành. Vui lòng thử lại.';
const STATUS_ERROR = 'Trạng thái bảo hành không hợp lệ.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(LIST_ERROR);
  }
  return value;
}

function asDateString(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || Number.isNaN(Date.parse(value))) {
    throw new Error(LIST_ERROR);
  }
  return value;
}

function asNullableDateString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !value.trim() || Number.isNaN(Date.parse(value))) {
    throw new Error(LIST_ERROR);
  }
  return value;
}

function asOrderText(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error(LIST_ERROR);
  }
  return value;
}

function asNullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new Error(LIST_ERROR);
  }
  return value;
}

function normalizeCoverage(value: unknown): Pick<
  TechnicianWarrantyOverview,
  'coverageItemDescription' | 'coverageExpiresAt'
> {
  if (value === null || value === undefined) {
    return { coverageItemDescription: null, coverageExpiresAt: null };
  }
  if (!isRecord(value)) {
    throw new Error(LIST_ERROR);
  }
  return {
    coverageItemDescription: asNullableText(value.itemDescription),
    coverageExpiresAt: asNullableDateString(value.expiresAt),
  };
}

function normalizeVisit(
  value: unknown,
): Pick<TechnicianWarrantyOverview, 'visitStatus' | 'scheduledAt'> {
  if (value === null || value === undefined) {
    return { visitStatus: null, scheduledAt: null };
  }
  if (!isRecord(value)) {
    throw new Error(LIST_ERROR);
  }
  const status = value.status;
  if (!VISIT_STATUSES.has(status as TechnicianWarrantyVisitStatus)) {
    throw new Error(LIST_ERROR);
  }
  return {
    visitStatus: status as TechnicianWarrantyVisitStatus,
    scheduledAt: asNullableDateString(value.scheduledAt),
  };
}

function normalizeOverview(row: unknown): TechnicianWarrantyOverview {
  if (!isRecord(row)) {
    throw new Error(LIST_ERROR);
  }
  const status = row.status;
  if (!CLAIM_STATUSES.has(status as TechnicianWarrantyClaimStatus)) {
    throw new Error(LIST_ERROR);
  }
  const order = row.order;
  if (!isRecord(order)) {
    throw new Error(LIST_ERROR);
  }
  const coverage = normalizeCoverage(row.coverage);
  const visit = normalizeVisit(row.visit);
  return {
    id: asId(row.id),
    status: status as TechnicianWarrantyClaimStatus,
    submittedAt: asDateString(row.submittedAt),
    orderCode: asOrderText(order.code),
    serviceName: asOrderText(order.serviceName),
    coverageItemDescription: coverage.coverageItemDescription,
    coverageExpiresAt: coverage.coverageExpiresAt,
    visitStatus: visit.visitStatus,
    scheduledAt: visit.scheduledAt,
  };
}

const assignedOverviewApi = {
  async listAssigned(status?: TechnicianWarrantyClaimStatus): Promise<TechnicianWarrantyOverview[]> {
    if (status !== undefined && !CLAIM_STATUSES.has(status)) {
      throw new Error(STATUS_ERROR);
    }
    const response =
      status === undefined
        ? await apiClient.get('/warranty-claims/mine')
        : await apiClient.get('/warranty-claims/mine', { params: { status } });
    const body: unknown = response?.data;
    if (!isRecord(body) || !Array.isArray(body.data)) {
      throw new Error(LIST_ERROR);
    }
    return body.data.map(normalizeOverview);
  },
};
export interface WarrantyVisitProof {
  proofRequired: boolean;
  enRouteAt: string | null;
  departAvailableAt: string | null;
  arrivalVerifiedAt: string | null;
  arrivalResult: 'on_site' | 'too_far' | 'poor_accuracy' | null;
  distanceMeters: number | null;
  faceStatus: 'pending' | 'approved' | 'rejected' | null;
  faceClearedAt: string | null;
  beforeCount: number;
  afterCount: number;
  completeDistanceMeters: number | null;
}

export interface WarrantyEvidenceItem {
  id: string;
  type: 'before' | 'after' | 'checkin_face';
  url: string;
  capturedAt: string;
  note: string | null;
}

export interface WarrantyVisit {
  id: string; status: 'scheduled' | 'checked_in' | 'inspected' | 'completed' | 'cancelled'; scheduledAt: string | null; checkedInAt: string | null;
  proposedResult: 'covered_workmanship' | 'covered_part' | 'not_covered' | null; notCoveredReasonCode: string | null; findings: string | null;
  evidenceRefs: string[] | null; reServiceNotes: string | null; reServiceEvidenceRefs: string[] | null; completedAt: string | null;
  /** Part lines of the original job the technician named as faulty (part fault only). */
  faultyInvoiceItemIds?: string[] | null;
  faultyQuantities?: Record<string, number> | null;
  /** Installed part records of the original job the technician found faulty; each must be replaced before the re-service is reported done. */
  faultyPartIds?: string[] | null;
  lineFindings?: { kind: 'labor' | 'part'; id: string; reason: string; evidenceRefs: string[] }[];
  lineCompletions?: { id: string; notes: string; evidenceRefs: string[] }[];
  proof?: WarrantyVisitProof | null;
}
export interface TechnicianWarrantyLine { id: string; kind: 'labor' | 'part'; name: string; invoiceItemId: string | null; quantity: number; warrantyDays: number; expiresAt: string; status: string; eligible: boolean }
export interface TechnicianWarrantyClaim extends WarrantyClaimView {
  order: { id: string; code: string; serviceName: string; addressSummary: string; customerName: string; customerPhone: string; bookingId?: string; partLines?: { id: string; name: string; quantity: number; partSource: string | null }[];
    /** Every warranty line of the order: the technician ticks the faulty ones when proposing. */
    warrantyLines?: TechnicianWarrantyLine[] };
  /** The lines found faulty at the inspection (empty until then). */
  coveredCoverages?: { id: string; itemDescription: string; expiresAt: string }[];
  coverage: { id: string; itemDescription: string; expiresAt: string } | null; visit: WarrantyVisit | null;
  /** Backend 04/11: how a closed claim ended, and what went back to the customer. Absent on an older Backend. */
  outcomeCode?: 'fixed' | 'unfixed' | 'rejected' | null; refundAmount?: number | null;
  declineReview?: 'pending' | 'valid' | 'invalid' | null; noShowFlaggedAt?: string | null;
  /** How many times FixHome handed the claim to another technician; from the first, the replacement part is paid and needs its real price and receipt. */
  handoverCount?: number;
  /** When this technician reported the item cannot be fixed; a manager then hands the claim to another technician. */
  unfixableReportedAt?: string | null;
  /** The claim was handed to another technician: this one only reads it. */
  reassignedAway?: boolean;
}
export interface WarrantyMinePage { data: TechnicianWarrantyClaim[]; meta: { page: number; pageSize: number; total: number } }
export interface WarrantyMineQuery { status?: string; page?: number; pageSize?: number }
const ARRIVAL_RESULTS = new Set(['on_site', 'too_far', 'poor_accuracy']);
const FACE_STATUSES = new Set(['pending', 'approved', 'rejected']);
function normalizeVisitProof(value: unknown): WarrantyVisitProof | null {
  if (!isRecord(value)) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
  return {
    proofRequired: value.proofRequired === true,
    enRouteAt: iso(value.enRouteAt),
    departAvailableAt: iso(value.departAvailableAt),
    arrivalVerifiedAt: iso(value.arrivalVerifiedAt),
    arrivalResult: ARRIVAL_RESULTS.has(String(value.arrivalResult)) ? value.arrivalResult as WarrantyVisitProof['arrivalResult'] : null,
    distanceMeters: num(value.distanceMeters),
    faceStatus: FACE_STATUSES.has(String(value.faceStatus)) ? value.faceStatus as WarrantyVisitProof['faceStatus'] : null,
    faceClearedAt: iso(value.faceClearedAt),
    beforeCount: count(value.beforeCount),
    afterCount: count(value.afterCount),
    completeDistanceMeters: num(value.completeDistanceMeters),
  };
}
export function normalizeTechnicianWarrantyClaim(value: unknown): TechnicianWarrantyClaim {
  const r = record(value), base = normalizeClaim(r), order = record(r.order);
  if (order.id !== base.serviceOrderId || ['code', 'serviceName', 'addressSummary', 'customerName', 'customerPhone'].some(k => typeof order[k] !== 'string')) throw Error('Thông tin bảo hành chưa xác định.');
  const c = r.coverage === null ? null : record(r.coverage), v = r.visit === null ? null : record(r.visit);
  if (c && (c.id !== base.warrantyCoverageId || typeof c.itemDescription !== 'string' || !validTimestamp(c.expiresAt))) throw Error('Hạng mục bảo hành chưa xác định.');
  let visit: WarrantyVisit | null = null;
  if (v) {
    if (!uuid4(v.id) || !['scheduled', 'checked_in', 'inspected', 'completed', 'cancelled'].includes(String(v.status))
      || ['scheduledAt', 'checkedInAt', 'completedAt'].some(k => v[k] !== null && !validTimestamp(v[k]))
      || ![null, 'covered_workmanship', 'covered_part', 'not_covered'].includes(v.proposedResult as never)
      || ['notCoveredReasonCode', 'findings', 'reServiceNotes'].some(k => v[k] !== null && (typeof v[k] !== 'string' || (v[k] as string).length > 2000))) throw Error('Lượt bảo hành chưa xác định.');
    const refs = (value: unknown) => value === null ? null : existingRefs(value, Array.isArray(value) ? value : []) ?? (() => { throw Error('Bằng chứng chưa xác định.'); })();
    visit = { id: v.id, status: v.status as WarrantyVisit['status'], scheduledAt: v.scheduledAt as string | null, checkedInAt: v.checkedInAt as string | null,
      proposedResult: v.proposedResult as WarrantyVisit['proposedResult'], notCoveredReasonCode: v.notCoveredReasonCode as string | null, findings: v.findings as string | null,
      evidenceRefs: refs(v.evidenceRefs), reServiceNotes: v.reServiceNotes as string | null, reServiceEvidenceRefs: refs(v.reServiceEvidenceRefs), completedAt: v.completedAt as string | null,
      ...(Array.isArray(v.faultyPartIds) ? { faultyPartIds: v.faultyPartIds.filter(uuid4) as string[] } : {}),
      ...(lineFindingsOf(v.lineFindings) ? { lineFindings: lineFindingsOf(v.lineFindings) } : {}),
      ...(lineCompletionsOf(v.lineCompletions) ? { lineCompletions: lineCompletionsOf(v.lineCompletions) } : {}),
      ...(v.proof === undefined ? {} : { proof: normalizeVisitProof(v.proof) }) };
  }
  return { ...base, order: { id: base.serviceOrderId, code: order.code as string, serviceName: order.serviceName as string, addressSummary: formatAddressText([order.addressSummary as string]),
    customerName: order.customerName as string, customerPhone: order.customerPhone as string,
      ...(uuid4(order.bookingId) ? { bookingId: order.bookingId as string } : {}),
      ...(Array.isArray(order.partLines) ? { partLines: order.partLines.filter((l: any) => l && uuid4(l.id) && typeof l.name === 'string').map((l: any) => ({ id: l.id as string, name: l.name as string, quantity: Number(l.quantity) || 1, partSource: typeof l.partSource === 'string' ? l.partSource : null })) } : {}),
      ...(Array.isArray(order.warrantyLines) ? { warrantyLines: order.warrantyLines.filter((l: any) => l && uuid4(l.id) && typeof l.name === 'string' && typeof l.expiresAt === 'string').map((l: any) => ({ id: l.id as string, kind: l.kind === 'part' ? 'part' as const : 'labor' as const, name: l.name as string, invoiceItemId: uuid4(l.invoiceItemId) ? l.invoiceItemId as string : null, quantity: Number(l.quantity) || 1, warrantyDays: Number(l.warrantyDays) || 0, expiresAt: l.expiresAt as string, status: String(l.status ?? ''), eligible: l.eligible === true })) } : {}) },
    ...(Array.isArray(r.coveredCoverages) ? { coveredCoverages: r.coveredCoverages.filter((c: any) => c && uuid4(c.id) && typeof c.itemDescription === 'string' && typeof c.expiresAt === 'string').map((c: any) => ({ id: c.id as string, itemDescription: c.itemDescription as string, expiresAt: c.expiresAt as string })) } : {}),
    coverage: c ? { id: c.id as string, itemDescription: c.itemDescription as string, expiresAt: c.expiresAt as string } : null, visit,
    outcomeCode: ['fixed', 'unfixed', 'rejected'].includes(String(r.outcomeCode)) ? r.outcomeCode as TechnicianWarrantyClaim['outcomeCode'] : null,
    refundAmount: typeof r.refundAmount === 'number' && Number.isFinite(r.refundAmount) && r.refundAmount >= 0 ? r.refundAmount : null,
    unfixableReportedAt: typeof r.unfixableReportedAt === 'string' && validTimestamp(r.unfixableReportedAt) ? r.unfixableReportedAt : null,
    ...(r.reassignedAway === true ? { reassignedAway: true } : {}),
    handoverCount: typeof r.handoverCount === 'number' && Number.isInteger(r.handoverCount) && r.handoverCount >= 0 ? r.handoverCount : 0,
    declineReview: ['pending', 'valid', 'invalid'].includes(String(r.declineReview)) ? r.declineReview as TechnicianWarrantyClaim['declineReview'] : null,
    noShowFlaggedAt: typeof r.noShowFlaggedAt === 'string' && validTimestamp(r.noShowFlaggedAt) ? r.noShowFlaggedAt : null,
    ...(isRecord(r.partSuggestion) && r.partSuggestion.result === 'not_covered' && r.partSuggestion.reasonCode === 'third_party_repair'
      ? { partSuggestion: { result: 'not_covered' as const, reasonCode: 'third_party_repair' as const } }
      : r.partSuggestion === null ? { partSuggestion: null } : {}) };
}
const iso = (value: unknown) => (typeof value === 'string' && validTimestamp(value) ? value : null);
function query(input: WarrantyMineQuery) {
  const r = record(input, ['status', 'page', 'pageSize']), page = r.page ?? 1, pageSize = r.pageSize ?? 100;
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > 1000000 || typeof pageSize !== 'number' || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100
    || (r.status !== undefined && !claimStatuses.includes(r.status as never))) throw Error('Trang bảo hành chưa hợp lệ.');
  return { page, pageSize, ...(r.status === undefined ? {} : { status: r.status as string }) };
}
function body(value: unknown) {
  const b = record(value);
  if (b.success !== undefined && b.success !== true) throw Error('Phản hồi bảo hành chưa xác định.');
  return b;
}
export const technicianWarrantyApi = {
  ...assignedOverviewApi,
  /** Moves the inspection time before check-in. Setting the same time twice changes nothing, so no command journal is needed. */
  async rescheduleVisit(claimId: string, scheduledAt: string): Promise<void> {
    if (!uuid4(claimId) || !validTimestamp(scheduledAt)) throw Error('Lịch kiểm tra chưa hợp lệ.');
    await apiClient.post(`/warranty-claims/${claimId}/reschedule`, { scheduledAt });
  },
  /** The technician cannot come: a manager judges the reason. A repeat answers 409, so no command journal is needed. */
  async reportUnavailable(claimId: string, reason: 'busy' | 'sick' | 'on_leave' | 'other', note: string, evidenceRefs: string[]): Promise<void> {
    if (!uuid4(claimId) || !['busy', 'sick', 'on_leave', 'other'].includes(reason) || note.trim().length < 10 || note.length > 500
      || !evidenceRefs.length || evidenceRefs.length > 3) throw Error('Hãy mô tả lý do và đính kèm 1 đến 3 ảnh bằng chứng.');
    await apiClient.post(`/warranty-claims/${claimId}/report-unavailable`, { reason, note: note.trim(), evidenceRefs });
  },
  /** The item cannot be fixed: a manager hands the claim to another technician before any refund. A repeat answers 409. */
  async reportUnfixable(claimId: string, note: string, evidenceRefs: string[]): Promise<void> {
    if (!uuid4(claimId) || note.trim().length < 10 || note.length > 500 || !evidenceRefs.length || evidenceRefs.length > 3) throw Error('Hãy mô tả lý do và đính kèm 1 đến 3 ảnh.');
    await apiClient.post(`/warranty-claims/${claimId}/report-unfixable`, { note: note.trim(), evidenceRefs });
  },
  async listMine(input: WarrantyMineQuery = {}): Promise<WarrantyMinePage> {
    const params = query(input), b = body((await apiClient.get('/warranty-claims/mine', { params })).data), meta = record(b.meta);
    if (!Array.isArray(b.data) || meta.page !== params.page || meta.pageSize !== params.pageSize || typeof meta.total !== 'number' || !Number.isSafeInteger(meta.total) || meta.total < 0
      || b.data.length !== Math.min(params.pageSize, Math.max(0, meta.total - (params.page - 1) * params.pageSize))) throw Error('Danh sách bảo hành chưa xác định.');
    const data = b.data.map(normalizeTechnicianWarrantyClaim);
    if (new Set(data.map(r => r.id)).size !== data.length) throw Error('Danh sách bảo hành chưa xác định.');
    return { data, meta: { page: params.page, pageSize: params.pageSize, total: meta.total } };
  },
  async findMine(id: string, options: { pageSize?: number; isCurrent?: () => boolean } = {}): Promise<TechnicianWarrantyClaim | null> {
    if (!uuid4(id)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    const current = options.isCurrent ?? (() => true);
    if (!current()) throw Error('Phiên bảo hành đã thay đổi.');
    // One read of the claim itself (the server answers 404 for a claim that is not mine, and a read-only copy for one handed away).
    let response;
    try { response = await apiClient.get(`/warranty-claims/${id}`); } catch (error) {
      if ((error as { response?: { status?: number } })?.response?.status === 404) return null;
      throw error;
    }
    if (!current()) throw Error('Phiên bảo hành đã thay đổi.');
    const result = normalizeTechnicianWarrantyClaim(body(response.data).data);
    if (result.id !== id) throw Error('Yêu cầu bảo hành không khớp.');
    return result;
  },
  async command(id: string, operation: WarrantyCommand, input: unknown, authorizedRefs: readonly string[] = [], options: { proofRequired?: boolean } = {}): Promise<TechnicianWarrantyClaim> {
    if (!uuid4(id) || !['accept', 'en-route', 'check-in', 'propose', 'complete'].includes(operation)) throw Error('Thao tác bảo hành chưa hợp lệ.');
    const dto = warrantyCommandPayload(operation, input, authorizedRefs, options), b = body((await apiClient.post(`/warranty-claims/${id}/${operation}`, dto)).data);
    const result = normalizeTechnicianWarrantyClaim(b.data);
    if (result.id !== id) throw Error('Yêu cầu bảo hành không khớp.');
    return result;
  },
  async depart(claimId: string): Promise<{ enRouteAt: string }> {
    if (!uuid4(claimId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    const b = body((await apiClient.post(`/warranty-claims/${claimId}/en-route`, {})).data);
    const data = isRecord(b.data) ? b.data : {};
    if (!validTimestamp(data.enRouteAt)) throw Error('Phản hồi di chuyển chưa xác định.');
    return { enRouteAt: data.enRouteAt };
  },
  async updateLocation(claimId: string, coords: { lat: number; lng: number; accuracyMeters?: number }): Promise<void> {
    if (!uuid4(claimId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    await apiClient.patch(`/warranty-claims/${claimId}/location`, coords);
  },
  async getFaceChallenge(claimId: string): Promise<CheckInFaceChallenge> {
    if (!uuid4(claimId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    try {
      const b = body((await apiClient.get(`/warranty-claims/${claimId}/checkin-face/challenge`)).data);
      const data = isRecord(b.data) ? b.data : null;
      return data?.challenge && typeof data.challenge === 'string' && typeof data.token === 'string'
        ? { challenge: data.challenge as CheckInFaceChallenge['challenge'], token: data.token }
        : { challenge: null };
    } catch {
      return { challenge: null };
    }
  },
  async uploadFace(claimId: string, image: EvidenceUploadImage, capturedAt?: string): Promise<{ evidence: unknown; reviewStatus: 'pending' | null }> {
    if (!uuid4(claimId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    const form = new FormData();
    await appendImage(form, image);
    if (image.liveness) {
      await appendImage(form, image.liveness.image, 'challengeFile');
      form.append('challengeToken', image.liveness.token);
    }
    if (capturedAt) form.append('capturedAt', capturedAt);
    const res = await apiClient.post(`/warranty-claims/${claimId}/checkin-face`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: EVIDENCE_UPLOAD_TIMEOUT,
    });
    const b = body(res.data);
    const data = isRecord(b.data) ? b.data : {};
    return { evidence: data.evidence ?? null, reviewStatus: data.reviewStatus === 'pending' ? 'pending' : null };
  },
  async uploadEvidence(claimId: string, type: 'before' | 'after', image: EvidenceUploadImage, note?: string, capturedAt?: string): Promise<unknown> {
    if (!uuid4(claimId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    const form = new FormData();
    form.append('type', type);
    await appendImage(form, image);
    if (note) form.append('note', note);
    if (capturedAt) form.append('capturedAt', capturedAt);
    const res = await apiClient.post(`/warranty-claims/${claimId}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: EVIDENCE_UPLOAD_TIMEOUT,
    });
    return body(res.data).data ?? null;
  },
  async listEvidence(claimId: string): Promise<WarrantyEvidenceItem[]> {
    if (!uuid4(claimId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    const b = body((await apiClient.get(`/warranty-claims/${claimId}/evidence`)).data);
    if (!Array.isArray(b.data)) throw Error('Danh sách ảnh bảo hành chưa xác định.');
    return b.data.filter(isRecord).map((row) => ({
      id: asId(row.id),
      type: (['before', 'after', 'checkin_face'].includes(String(row.type)) ? row.type : 'before') as WarrantyEvidenceItem['type'],
      url: typeof row.url === 'string' ? row.url : '',
      capturedAt: validTimestamp(row.capturedAt) ? row.capturedAt : new Date(0).toISOString(),
      note: typeof row.note === 'string' ? row.note : null,
    }));
  },
  async deleteEvidence(claimId: string, evidenceId: string): Promise<void> {
    if (!uuid4(claimId) || !uuid4(evidenceId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    await apiClient.delete(`/warranty-claims/${claimId}/evidence/${evidenceId}`);
  },
  /** A part swapped during the visit: start its record (name, brand and quantity default to the old part's). */
  async startPartReplacement(claimId: string, input: { replacesId: string; name?: string; brandModel?: string | null; quantity?: number; source?: PartDeclarationSource; referencePriceVnd?: number; warrantyDays?: number }): Promise<PartDeclarationView> {
    if (!uuid4(claimId) || !uuid4(input.replacesId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    return body((await apiClient.post(`/warranty-claims/${claimId}/part-replacements`, input)).data).data as PartDeclarationView;
  },
  async uploadPartReplacementPhoto(claimId: string, declId: string, type: 'part_old' | 'part_new' | 'part_installed' | 'part_receipt', image: EvidenceUploadImage): Promise<PartDeclarationView> {
    if (!uuid4(claimId) || !uuid4(declId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    const form = new FormData();
    form.append('type', type);
    await appendImage(form, image);
    const res = await apiClient.post(`/warranty-claims/${claimId}/part-replacements/${declId}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: EVIDENCE_UPLOAD_TIMEOUT,
    });
    return body(res.data).data as PartDeclarationView;
  },
  async deletePartReplacementPhoto(claimId: string, declId: string, evidenceId: string): Promise<PartDeclarationView> {
    if (!uuid4(claimId) || !uuid4(declId) || !uuid4(evidenceId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    return body((await apiClient.delete(`/warranty-claims/${claimId}/part-replacements/${declId}/evidence/${evidenceId}`)).data).data as PartDeclarationView;
  },
  /** Finishes the record; the old part turns "replaced" on the server. */
  /** Autosave of the fields typed so far; the record stays unfinished. */
  async savePartReplacement(claimId: string, declId: string, patch: PartDeclarationPatch): Promise<PartDeclarationView> {
    if (!uuid4(claimId) || !uuid4(declId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    return body((await apiClient.patch(`/warranty-claims/${claimId}/part-replacements/${declId}`, patch)).data).data as PartDeclarationView;
  },
  async installPartReplacement(claimId: string, declId: string, patch: PartDeclarationPatch): Promise<PartDeclarationView> {
    if (!uuid4(claimId) || !uuid4(declId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    return body((await apiClient.post(`/warranty-claims/${claimId}/part-replacements/${declId}/install`, patch)).data).data as PartDeclarationView;
  },
  async discardPartReplacement(claimId: string, declId: string): Promise<void> {
    if (!uuid4(claimId) || !uuid4(declId)) throw Error('Yêu cầu bảo hành chưa hợp lệ.');
    await apiClient.delete(`/warranty-claims/${claimId}/part-replacements/${declId}`);
  },
};
