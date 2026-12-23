import type { CreateSupportCasePayload, SupportCaseType } from '../../../api/support-cases.api';
import type { PartCheck, PartDeclarationView, PartSealStatus, WarrantyClaimView, WarrantyCoverageItem, WarrantyCustomerProof } from '../../../api/orders.api';
import { allowedCustomerComplaintTypes } from '../../../screens/customer/customer-support-cases';
import { validateWarrantyText } from '../../../screens/customer/customer-warranty';
export const PRIVATE_ATTACHMENT_NOTICE = 'Đính kèm ảnh đang chờ hỗ trợ lưu trữ riêng tư.';
export const uuid4 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
/** User ids: seeded accounts use fixed, non-v4 UUIDs (c0000000-…), so only the canonical shape is checked. */
export const uuidAny = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const deniedRead = (error: unknown) => [401, 403, 404].includes(Number((error as { response?: { status?: number } })?.response?.status));
export function record(value: unknown, fields?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Dữ liệu chưa xác định.');
  const row = value as Record<string, unknown>;
  if (fields && Object.keys(row).some(k => !fields.includes(k))) throw Error('Thông tin gửi chưa hợp lệ.');
  return row;
}
export function boundedText(value: unknown, min: number, max: number) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) throw Error('Hãy kiểm tra nội dung đã nhập.');
  return value.trim();
}
export function warrantyText(value: unknown) {
  if (typeof value !== 'string' || validateWarrantyText(value)) throw Error('Nội dung cần từ 10 đến 2.000 ký tự.');
  return value.trim();
}
export function existingRefs(value: unknown, authorized: readonly string[], max = 10): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > max) throw Error(PRIVATE_ATTACHMENT_NOTICE);
  const refs = value.map(v => boundedText(v, 1, 512));
  if (new Set(refs).size !== refs.length || refs.some(ref => /^(file|content|data|blob):/i.test(ref) || !authorized.includes(ref))) throw Error(PRIVATE_ATTACHMENT_NOTICE);
  return refs;
}
export function allowedSupportTypes(role: string, phase: string): SupportCaseType[] {
  if (role === 'customer') return phase === 'no_order' ? ['matching_exhausted', 'other'] : allowedCustomerComplaintTypes(phase);
  if (role !== 'technician') return [];
  const table: Record<string, SupportCaseType[]> = {
    ACCEPTED: ['arrival_abnormal', 'conduct', 'other'], EN_ROUTE: ['arrival_abnormal', 'technician_replacement', 'conduct', 'other'],
    UNDER_REPAIR: ['mid_job_interruption', 'parts_dispute', 'pricing_dispute', 'property_damage', 'technician_replacement', 'conduct', 'other'],
    COMPLETED: ['cash_mismatch', 'conduct', 'other'], CANCELLED: ['cancellation_review', 'other'],
  };
  return table[phase] ?? [];
}
export function supportPayload(value: unknown, refs: readonly string[]): CreateSupportCasePayload {
  const r = record(value, ['caseType', 'reason', 'description', 'evidenceRefs', 'bookingId', 'serviceOrderId', 'isUrgent']);
  const all = new Set(['matching_exhausted', ...allowedSupportTypes('customer', 'ACCEPTED'), ...allowedSupportTypes('customer', 'UNDER_REPAIR'), ...allowedSupportTypes('customer', 'COMPLETED'), 'technician_replacement']);
  if (!all.has(String(r.caseType)) || (!r.bookingId && !r.serviceOrderId)
    || (r.bookingId !== undefined && !uuid4(r.bookingId)) || (r.serviceOrderId !== undefined && !uuid4(r.serviceOrderId))
    || (r.isUrgent !== undefined && typeof r.isUrgent !== 'boolean')) throw Error('Ngữ cảnh hỗ trợ chưa hợp lệ.');
  const description = r.description === undefined ? undefined : typeof r.description === 'string' && !r.description.trim() ? undefined : boundedText(r.description, 1, 5000);
  const evidenceRefs = existingRefs(r.evidenceRefs, refs, 20);
  return { caseType: r.caseType as SupportCaseType, reason: boundedText(r.reason, 1, 2000), ...(description ? { description } : {}),
    ...(r.bookingId ? { bookingId: r.bookingId as string } : {}), ...(r.serviceOrderId ? { serviceOrderId: r.serviceOrderId as string } : {}),
    ...(r.isUrgent === undefined ? {} : { isUrgent: r.isUrgent as boolean }), ...(evidenceRefs ? { evidenceRefs } : {}) };
}
export interface ReviewDto { rating: number; comment?: string }
export interface AftercareReview { id: string; serviceOrderId: string; customerId: string; rating: number; comment: string | null; createdAt: string }
export function reviewPayload(value: unknown): ReviewDto {
  const r = record(value, ['rating', 'comment']);
  if (typeof r.rating !== 'number' || !Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5
    || (r.comment !== undefined && (typeof r.comment !== 'string' || r.comment.length > 2000))) throw Error('Hãy chọn mức đánh giá từ 1 đến 5.');
  return { rating: r.rating, ...(r.comment === undefined ? {} : { comment: r.comment as string }) };
}
export function normalizeReview(value: unknown, orderId: string, customerId: string): AftercareReview | null {
  if (value === null) return null;
  const r = record(value), dto = reviewPayload({ rating: r.rating, ...(r.comment == null ? {} : { comment: r.comment }) });
  if (!uuid4(r.id) || r.serviceOrderId !== orderId || r.customerId !== customerId || !validTimestamp(r.createdAt)) throw Error('Đánh giá chưa xác định.');
  return { id: r.id, serviceOrderId: orderId, customerId, rating: dto.rating, comment: dto.comment ?? null, createdAt: r.createdAt };
}
/** A claim is for the whole order: no warranty line is named here, the technician finds the faulty ones at the inspection. */
export interface ClaimDto { description: string; evidenceRefs?: string[]; preferredDate?: string; preferredSlot?: 'morning' | 'afternoon' | 'evening' }
export interface ResponseDto { decision: 'agree' | 'dispute'; note?: string }
export function claimPayload(value: unknown, refs: readonly string[]): ClaimDto {
  const r = record(value, ['description', 'evidenceRefs', 'preferredDate', 'preferredSlot']);
  // The server requires the session the customer picked; the form does not let a claim go out without one.
  const session = r.preferredDate === undefined && r.preferredSlot === undefined ? null : r;
  if (session && (typeof session.preferredDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(session.preferredDate) || !['morning', 'afternoon', 'evening'].includes(String(session.preferredSlot)))) throw Error('Buổi hẹn kiểm tra bảo hành chưa hợp lệ.');
  const evidenceRefs = existingRefs(r.evidenceRefs, refs);
  return { description: warrantyText(r.description), ...(session ? { preferredDate: session.preferredDate as string, preferredSlot: session.preferredSlot as ClaimDto['preferredSlot'] } : {}), ...(evidenceRefs ? { evidenceRefs } : {}) };
}
export function responsePayload(value: unknown): ResponseDto {
  const r = record(value, ['decision', 'note']); if (r.decision !== 'agree' && r.decision !== 'dispute') throw Error('Phản hồi chưa hợp lệ.');
  const note = r.decision === 'dispute' || r.note !== undefined ? warrantyText(r.note) : undefined;
  return { decision: r.decision, ...(note === undefined ? {} : { note }) };
}
export const claimStatuses = ['submitted', 'accepted', 'inspected', 'in_progress', 'awaiting_customer', 'disputed', 'resolved', 'rejected'] as const;
export const validTimestamp = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
function nullableText(v: unknown): string | null { if (v === null) return null; if (typeof v !== 'string') throw Error('Dữ liệu chưa xác định.'); return v; }
const optText = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const photoUrls = (v: unknown) => (Array.isArray(v) && v.length && v.every(x => typeof x === 'string' && /^https?:\/\//.test(x)) ? (v as string[]) : null);
/** Read leniently: a missing or odd result only means the customer is shown none. */
/** Server view of the reason and photos per faulty line; anything malformed is dropped (older visits have none). */
export function lineFindingsOf(value: unknown): WarrantyLineFindingDto[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const f = raw as Record<string, unknown>;
    if (!['labor', 'part'].includes(String(f.kind)) || !uuid4(f.id) || typeof f.reason !== 'string') return [];
    return [{ kind: f.kind as 'labor' | 'part', id: f.id as string, reason: f.reason, evidenceRefs: photoUrls(f.evidenceRefs) ?? [] }];
  });
  return out.length ? out : undefined;
}
export function lineCompletionsOf(value: unknown): { id: string; notes: string; evidenceRefs: string[] }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const f = raw as Record<string, unknown>;
    if (!uuid4(f.id) || typeof f.notes !== 'string') return [];
    return [{ id: f.id as string, notes: f.notes, evidenceRefs: photoUrls(f.evidenceRefs) ?? [] }];
  });
  return out.length ? out : undefined;
}
function inspectionOf(value: unknown): WarrantyClaimView['inspection'] {
  if (!value || typeof value !== 'object') return null;
  const i = value as Record<string, unknown>;
  if (typeof i.result !== 'string') return null;
  return { result: i.result, reasonCode: optText(i.reasonCode), findings: optText(i.findings), evidenceRefs: photoUrls(i.evidenceRefs),
    reServiceNotes: optText(i.reServiceNotes), reServiceEvidenceRefs: photoUrls(i.reServiceEvidenceRefs), faultyPartIds: Array.isArray(i.faultyPartIds) ? i.faultyPartIds.filter(uuid4) : null, ...(lineFindingsOf(i.lineFindings) ? { lineFindings: lineFindingsOf(i.lineFindings) } : {}), ...(lineCompletionsOf(i.lineCompletions) ? { lineCompletions: lineCompletionsOf(i.lineCompletions) } : {}), completedAt: validTimestamp(i.completedAt) ? i.completedAt : null };
}
function customerProofOf(value: unknown): WarrantyCustomerProof | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  return {
    enRouteAt: validTimestamp(p.enRouteAt) ? p.enRouteAt : null,
    arrivedAt: validTimestamp(p.arrivedAt) ? p.arrivedAt : null,
    distanceMeters: typeof p.distanceMeters === 'number' && Number.isFinite(p.distanceMeters) ? p.distanceMeters : null,
    faceVerified: p.faceVerified === true,
    beforePhotos: photoUrls(p.beforePhotos) ?? [],
    afterPhotos: photoUrls(p.afterPhotos) ?? [],
  };
}
function sanitizePartRecords(v: unknown): PartDeclarationView[] | undefined {
  return Array.isArray(v) ? (v as PartDeclarationView[]) : undefined;
}
function sanitizePartChecks(v: unknown): PartCheck[] | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (!Array.isArray(v)) return undefined;
  return v.filter((c): c is PartCheck =>
    !!c && typeof c === 'object'
    && typeof (c as PartCheck).declarationId === 'string'
    && ['intact', 'broken', 'missing'].includes(String((c as PartCheck).sealStatus))
    && typeof (c as PartCheck).photoRef === 'string',
  );
}
export function normalizeClaim(value: unknown, orderId?: string): WarrantyClaimView {
  const r = record(value);
  if (!uuid4(r.id) || !uuid4(r.serviceOrderId) || (r.warrantyCoverageId != null && !uuid4(r.warrantyCoverageId)) || (orderId && r.serviceOrderId !== orderId)
    || !claimStatuses.includes(r.status as never) || typeof r.submittedAfterExpiry !== 'boolean' || !validTimestamp(r.submittedAt)
    || (r.resolvedAt !== null && !validTimestamp(r.resolvedAt)) || ![null, 'agreed', 'disputed'].includes(r.customerResponse as never)
    || ![null, 'conclusion', 'completion'].includes(r.awaitingPrompt as never)) throw Error('Yêu cầu bảo hành chưa xác định.');
  const evidenceRefs = r.evidenceRefs === null ? null : existingRefs(r.evidenceRefs, Array.isArray(r.evidenceRefs) ? r.evidenceRefs : []);
  if (evidenceRefs === undefined) throw Error('Bằng chứng chưa xác định.');
  const tech = r.technician === null ? null : record(r.technician);
  if (tech && (!uuidAny(tech.id) || typeof tech.fullName !== 'string')) throw Error('Phân công chưa xác định.');
  return { id: r.id, serviceOrderId: r.serviceOrderId, warrantyCoverageId: (r.warrantyCoverageId ?? null) as string | null,
    coveredCoverageIds: Array.isArray(r.coveredCoverageIds) ? r.coveredCoverageIds.filter(uuid4) as string[] : [], status: r.status as string,
    description: warrantyText(r.description), evidenceRefs, submittedAfterExpiry: r.submittedAfterExpiry,
    customerResponse: r.customerResponse as 'agreed' | 'disputed' | null, awaitingPrompt: r.awaitingPrompt as 'conclusion' | 'completion' | null,
    resolutionNotes: nullableText(r.resolutionNotes), submittedAt: r.submittedAt, resolvedAt: r.resolvedAt as string | null,
    technician: tech ? { id: tech.id as string, fullName: tech.fullName as string } : null,
    ...(validTimestamp(r.inspectionScheduledAt) ? { inspectionScheduledAt: r.inspectionScheduledAt } : {}),
    ...(r.inspection ? { inspection: inspectionOf(r.inspection) } : {}),
    ...(['fixed', 'unfixed', 'rejected'].includes(r.outcomeCode as never) ? { outcomeCode: r.outcomeCode as 'fixed' | 'unfixed' | 'rejected' } : {}),
    ...(typeof r.refundAmount === 'number' && Number.isFinite(r.refundAmount) ? { refundAmount: r.refundAmount } : {}),
    ...(r.proof !== undefined ? { proof: customerProofOf(r.proof) } : {}),
    ...(r.customerSlotRequired === true ? { customerSlotRequired: true } : {}),
    ...(r.unavailableReview === true ? { unavailableReview: true } : {}),
    ...(r.unfixableReview === true ? { unfixableReview: true } : {}),
    ...(validTimestamp(r.customerResponseDeadline) ? { customerResponseDeadline: r.customerResponseDeadline as string } : {}),
    ...(typeof r.preferredDate === 'string' && ['morning', 'afternoon', 'evening'].includes(r.preferredSlot as never) ? { preferredDate: r.preferredDate.slice(0, 10), preferredSlot: r.preferredSlot as 'morning' | 'afternoon' | 'evening' } : {}),
    ...(sanitizePartRecords(r.originalPartRecords) ? { originalPartRecords: sanitizePartRecords(r.originalPartRecords) } : {}),
    ...(sanitizePartRecords(r.replacedPartRecords) ? { replacedPartRecords: sanitizePartRecords(r.replacedPartRecords) } : {}),
    ...(sanitizePartChecks(r.partChecks) !== undefined ? { partChecks: sanitizePartChecks(r.partChecks) } : {}) };
}
export function normalizeCoverage(value: unknown, orderId: string): WarrantyCoverageItem {
  const r = record(value);
  if (!uuid4(r.id) || r.serviceOrderId !== orderId || !['pending', 'active', 'expired', 'voided'].includes(String(r.status))
    || !validTimestamp(r.startsAt) || !validTimestamp(r.expiresAt) || typeof r.warrantyDaysSnapshot !== 'number' || !Number.isSafeInteger(r.warrantyDaysSnapshot) || r.warrantyDaysSnapshot < 0) throw Error('Hạng mục bảo hành chưa xác định.');
  return { id: r.id, serviceOrderId: orderId, warrantyDaysSnapshot: r.warrantyDaysSnapshot, startsAt: r.startsAt, expiresAt: r.expiresAt, status: r.status as string,
    ...(r.note === undefined ? {} : { note: nullableText(r.note) }), ...(r.invoiceItemId === undefined ? {} : { invoiceItemId: nullableText(r.invoiceItemId) }),
    // What the coverage is for (the invoice line it came from), so the customer can tell which item to claim.
    ...(r.itemType === 'labor' || r.itemType === 'parts_equipment' ? { itemType: r.itemType } : {}),
    ...(typeof r.itemDescription === 'string' && r.itemDescription.trim() ? { itemDescription: r.itemDescription.trim() } : {}) };
}
export type WarrantyCommand = 'accept' | 'en-route' | 'check-in' | 'propose' | 'complete';
export type InspectionResult = 'covered_workmanship' | 'covered_part' | 'not_covered';
export interface WarrantyPartCheckDto {
  declarationId: string;
  sealStatus: PartSealStatus;
  observedSerial?: string;
  photoRef: string;
}
export interface WarrantyCommandDto { scheduledAt?: string; reasonCode?: 'busy' | 'on_leave' | 'out_of_area' | 'other'; note?: string; lat?: number; lng?: number; accuracyMeters?: number; deviceInfo?: string; result?: InspectionResult; findings?: string; notCoveredReasonCode?: string; evidenceRefs?: string[]; coveredCoverageIds?: string[]; faultyPartIds?: string[]; partChecks?: WarrantyPartCheckDto[]; lineFindings?: WarrantyLineFindingDto[]; lineCompletions?: WarrantyLineCompletionDto[]; notes?: string }
export interface WarrantyLineCompletionDto { id: string; notes: string; evidenceRefs: string[] }
export interface WarrantyLineFindingDto { kind: 'labor' | 'part'; id: string; reason: string; evidenceRefs: string[] }
function validCoords(r: Record<string, unknown>) {
  for (const [key, bound] of [['lat', 90], ['lng', 180]] as const) if (r[key] !== undefined && (typeof r[key] !== 'number' || !Number.isFinite(r[key]) || Math.abs(r[key] as number) > bound)) throw Error('Vị trí chưa hợp lệ.');
  if (r.accuracyMeters !== undefined && (typeof r.accuracyMeters !== 'number' || !Number.isFinite(r.accuracyMeters) || r.accuracyMeters < 0)) throw Error('Độ chính xác GPS chưa hợp lệ.');
  return {
    ...(r.lat === undefined ? {} : { lat: r.lat as number }),
    ...(r.lng === undefined ? {} : { lng: r.lng as number }),
    ...(r.accuracyMeters === undefined ? {} : { accuracyMeters: r.accuracyMeters as number }),
  };
}
const LINE_FINDINGS_MISSING = 'Kết luận bảo hành cần lý do theo từng hạng mục. Hãy cập nhật ứng dụng FixHome lên bản mới nhất.';
export function warrantyCommandPayload(op: WarrantyCommand, value: unknown, refs: readonly string[], options: { proofRequired?: boolean } = {}): WarrantyCommandDto {
  const proof = !!options.proofRequired;
  const fields = {
    accept: ['scheduledAt'],
    'en-route': [],
    'check-in': proof ? ['lat', 'lng', 'accuracyMeters', 'deviceInfo'] : ['lat', 'lng'],
    propose: ['result', 'findings', 'notCoveredReasonCode', 'evidenceRefs', 'coveredCoverageIds', 'faultyPartIds', 'partChecks', 'lineFindings'],
    complete: proof ? ['notes', 'lineCompletions', 'evidenceRefs', 'lat', 'lng', 'accuracyMeters'] : ['notes', 'lineCompletions', 'evidenceRefs'],
  };
  if (!Object.prototype.hasOwnProperty.call(fields, op)) throw Error('Thao tác bảo hành chưa hợp lệ.');
  const r = record(value ?? {}, fields[op]);
  if (op === 'en-route') return {};
  // A claim whose customer chose the session is accepted as it is; older claims still need a time from the technician.
  if (op === 'accept') { if (r.scheduledAt === undefined) return {}; if (!validTimestamp(r.scheduledAt)) throw Error('Hãy chọn lịch kiểm tra trước khi nhận.'); return { scheduledAt: r.scheduledAt as string }; }
  if (op === 'check-in') {
    if (proof && (typeof r.lat !== 'number' || typeof r.lng !== 'number' || typeof r.accuracyMeters !== 'number')) {
      throw Error('Cần tọa độ GPS để xác nhận đã đến.');
    }
    const deviceInfo = r.deviceInfo === undefined ? undefined : boundedText(r.deviceInfo, 1, 160);
    return { ...validCoords(r), ...(deviceInfo === undefined ? {} : { deviceInfo }) };
  }
  const evidenceRefs = existingRefs(r.evidenceRefs, refs);
  if (op === 'complete') {
    let lineCompletions: WarrantyLineCompletionDto[] | undefined;
    if (r.lineCompletions !== undefined) {
      if (!Array.isArray(r.lineCompletions) || r.lineCompletions.length > 50) throw Error('Ghi chú theo từng hạng mục chưa hợp lệ.');
      lineCompletions = r.lineCompletions.map((raw) => {
        const c = record(raw, ['id', 'notes', 'evidenceRefs']);
        const photos = existingRefs(c.evidenceRefs, refs);
        if (!uuid4(c.id) || typeof c.notes !== 'string' || c.notes.trim().length < 5 || c.notes.trim().length > 2000 || !photos?.length || photos.length > 3) throw Error('Mỗi hạng mục công cần ghi đã làm lại gì và có từ 1 đến 3 ảnh sau bảo hành.');
        return { id: c.id as string, notes: c.notes.trim(), evidenceRefs: photos };
      });
      if (new Set(lineCompletions.map((c) => c.id)).size !== lineCompletions.length) throw Error('Hạng mục công bị trùng.');
    }
    return { ...(lineCompletions?.length && r.notes === undefined ? {} : { notes: warrantyText(r.notes) }), ...(lineCompletions?.length ? { lineCompletions } : {}), ...(evidenceRefs ? { evidenceRefs } : {}), ...validCoords(r) };
  }
  if (!['covered_workmanship', 'covered_part', 'not_covered'].includes(String(r.result))) throw Error('Kết luận chưa hợp lệ.');
  const reasons = ['customer_misuse', 'normal_wear', 'other_component', 'not_workmanship_related', 'expired', 'cannot_reproduce', 'customer_unavailable', 'third_party_repair', 'force_majeure', 'transport_damage', 'part_defect', 'other'];
  if ((r.notCoveredReasonCode !== undefined && !reasons.includes(String(r.notCoveredReasonCode))) || (r.result === 'not_covered' && !r.notCoveredReasonCode) || (r.result === 'not_covered' && !evidenceRefs?.length)) throw Error(PRIVATE_ATTACHMENT_NOTICE);
  // The warranty lines the technician found faulty (the customer named none when filing); 
  const covered = r.coveredCoverageIds;
  if (covered !== undefined && (!Array.isArray(covered) || covered.length > 30 || covered.some(id => !uuid4(id)))) throw Error('Hạng mục bảo hành chưa hợp lệ.');
  // The installed parts of the original job the technician found faulty; a part fault must name at least one.
  const faulty = r.faultyPartIds;
  if (faulty !== undefined && (!Array.isArray(faulty) || faulty.length > 20 || faulty.some(id => !uuid4(id)) || new Set(faulty).size !== faulty.length)) throw Error('Linh kiện bị lỗi chưa hợp lệ.');
  if (r.result === 'covered_part' && !(Array.isArray(faulty) && faulty.length)) throw Error('Hãy chọn linh kiện bị lỗi.');
  if (r.result === 'not_covered' && Array.isArray(faulty) && faulty.length) throw Error('Kết luận không bảo hành không kèm linh kiện lỗi.');
  // One reason and 1-3 uploaded photos for each faulty labour line and part (PO 23/12/2026).
  let lineFindings: WarrantyLineFindingDto[] | undefined;
  if (r.lineFindings !== undefined) {
    if (r.result === 'not_covered' || !Array.isArray(r.lineFindings) || r.lineFindings.length > 50) throw Error('Lý do theo từng hạng mục chưa hợp lệ.');
    lineFindings = r.lineFindings.map((raw) => {
      const f = record(raw, ['kind', 'id', 'reason', 'evidenceRefs']);
      if (!['labor', 'part'].includes(String(f.kind)) || !uuid4(f.id)) throw Error('Lý do theo từng hạng mục chưa hợp lệ.');
      // A labour line may have no photo (0 to 3); a part always needs 1 to 3. Every photo sent must be one already uploaded.
      const photos = existingRefs(f.evidenceRefs, refs) ?? [];
      if (photos.length > 3 || (f.kind === 'part' && !photos.length)) throw Error(f.kind === 'part' ? 'Mỗi linh kiện lỗi cần lý do và từ 1 đến 3 ảnh bằng chứng.' : 'Mỗi hạng mục công lỗi cần lý do, ảnh bằng chứng tối đa 3 ảnh.');
      return { kind: f.kind as 'labor' | 'part', id: f.id as string, reason: warrantyText(f.reason), evidenceRefs: photos };
    });
    const keys = lineFindings.map((f) => `${f.kind}:${f.id}`);
    if (new Set(keys).size !== keys.length) throw Error('Hạng mục lỗi bị trùng.');
  }
  // The lines named faulty and the lines given a reason must be the very same set: none missing, none extra (the server checks it too).
  if (r.result !== 'not_covered') {
    const need = [
      ...(Array.isArray(covered) ? [...new Set(covered as string[])].map((id) => `labor:${id}`) : []),
      ...(Array.isArray(faulty) ? (faulty as string[]).map((id) => `part:${id}`) : []),
    ];
    const given = (lineFindings ?? []).map((f) => `${f.kind}:${f.id}`);
    if (need.length && !lineFindings) throw Error(LINE_FINDINGS_MISSING);
    if (given.length !== need.length || given.some((key) => !need.includes(key))) throw Error('Mỗi hạng mục công và linh kiện lỗi cần có lý do riêng, không thừa và không thiếu.');
  }
  let partChecks: WarrantyPartCheckDto[] | undefined;
  if (r.partChecks !== undefined) {
    if (!Array.isArray(r.partChecks) || r.partChecks.length > 20) throw Error('Danh sách kiểm tra linh kiện chưa hợp lệ.');
    partChecks = r.partChecks.map((raw) => {
      const c = record(raw, ['declarationId', 'sealStatus', 'observedSerial', 'photoRef']);
      if (!uuid4(c.declarationId) || !['intact', 'broken', 'missing'].includes(String(c.sealStatus))) {
        throw Error('Thông tin kiểm tra tem linh kiện chưa hợp lệ.');
      }
      const photoRef = boundedText(c.photoRef, 1, 512);
      if (/^(file|content|data|blob):/i.test(photoRef)) throw Error('Ảnh tem linh kiện cần tải lên máy chủ trước.');
      const observedSerial = c.observedSerial === undefined || c.observedSerial === null
        ? undefined
        : typeof c.observedSerial === 'string' && c.observedSerial.trim()
          ? boundedText(c.observedSerial, 1, 120)
          : undefined;
      return {
        declarationId: c.declarationId,
        sealStatus: c.sealStatus as PartSealStatus,
        ...(observedSerial ? { observedSerial } : {}),
        photoRef,
      };
    });
  }
  return { result: r.result as InspectionResult, ...(r.findings === undefined && r.result !== 'not_covered' && lineFindings?.length ? {} : { findings: warrantyText(r.findings) }), ...(r.result !== 'not_covered' && Array.isArray(covered) && covered.length ? { coveredCoverageIds: [...new Set(covered as string[])] } : {}), ...(Array.isArray(faulty) && faulty.length ? { faultyPartIds: faulty as string[] } : {}), ...(r.result === 'not_covered' ? { notCoveredReasonCode: r.notCoveredReasonCode as string } : {}), ...(partChecks ? { partChecks } : {}), ...(lineFindings?.length ? { lineFindings } : {}), ...(evidenceRefs ? { evidenceRefs } : {}) };
}
