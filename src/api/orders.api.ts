// src/api/orders.api.ts
import { Platform } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import apiClient from './client';
import { formatAddressText } from '../utils/vn-text';
import { readCancellation, type OrderCancellation } from '../utils/order-cancellation';
import { readTechnicianOutcome, type TechnicianGuaranteeOutcome } from './booking-guarantee.api';
import type { SessionOption } from './bookings.api';
import type { QuotationDispute } from '../features/order-flow/domain/order-session.types';
import { readFailedWorkFinance, type FailedWorkFinance } from './order-work-stopped';
import type { CheckInDto, UpdateLocationDto, EvidenceUploadMetadata, CompletionRequestDto, OrderStatusHistoryResponse } from '../types/api.types';

// Browsers need a real Blob; the {uri,name,type} shape only works in React Native.
export async function appendImage(form: FormData, image: { uri: string; name: string; type: string }, field = 'file') {
  if (Platform.OS !== 'web') { form.append(field, { uri: image.uri, name: image.name, type: image.type } as unknown as Blob); return; }
  const blob = await (await fetch(image.uri)).blob();
  form.append(field, blob.type ? blob : new Blob([blob], { type: image.type }), image.name);
}

/** Repair photos go up at most 1600 px on the long side, JPEG 0.8: a 12 MP phone photo drops from several MB to a few hundred KB. Falls back to the original on any failure. */
async function shrinkImage<T extends { uri: string; name: string; type: string }>(image: T): Promise<T> {
  try {
    const ref = await ImageManipulator.manipulate(image.uri, { maxWidth: 1600, maxHeight: 1600 }).renderAsync();
    const out = await ref.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
    return { ...image, uri: out.uri, type: 'image/jpeg', name: image.name.replace(/\.\w+$/, '') + '.jpg' };
  } catch {
    return image;
  }
}

// Backend's Cloudinary round-trip for evidence photos is observed at 30s+
// (see service-orders.service.ts uploadEvidence comment); the shared 15s
// client default aborts these before the server finishes, so override it here.
export const EVIDENCE_UPLOAD_TIMEOUT = 60000;

function unwrap<T>(payload: { data: T } | T): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export type OverrunReleaseBlock =
  | 'NOT_ASSIGNED'
  | 'ORDER_NOT_WAITING'
  | 'ALREADY_ARRIVED'
  | 'NO_CURRENT_JOB'
  | 'NOT_STARTING_SOON';

/** PO 31/10/2026: why the technician cannot reach the next order in time; Backend stores it with the report. */
export type DelayReasonCode = 'new_fault_found' | 'waiting_parts' | 'repair_longer' | 'other';
export type DelayDecision = 'wait' | 'switch' | 'cancel';

/** A report of a late or released next order is never a bare tap: reason, 1 to 3 photos of the job under repair, confirmation. */
export interface DelayReportPayload {
  reasonCode: DelayReasonCode;
  reason: string;
  evidenceIds: string[];
  confirm: true;
}
export interface DelayNoticePayload extends DelayReportPayload { delayMinutes: number }

export interface DelayNoticeView {
  minutes: number;
  noticedAt: string;
  decision: DelayDecision | null;
  reasonCode: DelayReasonCode | null;
  /** Until when the customer agreed to wait; null until they choose "wait", absent on an older Backend. */
  waitUntil?: string | null;
  /** Only in the technician's own read (`overrun-release`): what they wrote and the photos they attached. The customer's order never carries these. */
  reason?: string | null;
  evidenceIds?: string[];
}

export interface OverrunReleaseStatus {
  /** May report this order late. */
  eligible: boolean;
  /** May release it alone: never a device of a visit. Null when an older Backend does not say. */
  canRelease: boolean | null;
  block: OverrunReleaseBlock | null;
  currentOrderCode: string | null;
  /** The job the technician is on: its order screen holds the report form and its photos. */
  currentOrderId: string | null;
  currentOrderStatus: string | null;
  windowMinutes: number | null;
  delayNotice: DelayNoticeView | null;
}

export interface OrdersPage {
  data: ServiceOrderItem[];
  total: number;
}

function toPositiveInt(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export type CanonicalOrderStatus =
  | 'ACCEPTED'
  | 'EN_ROUTE'
  | 'UNDER_REPAIR'
  | 'COMPLETED'
  | 'CANCELLED';

export interface HistoricalOrderItem {
  id: string;
  code: string;
  status: CanonicalOrderStatus;
  createdAt: string;
  completedAt?: string | null;
  cancelledAt?: string | null;
  /** Kept for a technician released after stopping on site: the status itself stays EN_ROUTE / UNDER_REPAIR. */
  workStopped?: boolean;
  operationalDisposition?: string | null;
  historical: true;
  /** Who ended the order and, for a system sentence or this technician's own words, why. Never what a customer typed. */
  cancelledBy?: 'customer' | 'system' | 'technician' | 'service_manager' | 'admin' | null;
  cancelReason?: string | null;
  serviceName?: string | null;
  /** Set by the server only for the quoting technician while the visit's inspection fee is due: the visit that collects it. */
  inspectionVisitGroupId?: string;
  quoteDeclined?: QuoteDeclined | null;
  cancellation?: OrderCancellation | null;
  /** What the customer's guarantee brought this technician, once concluded. */
  guaranteeOutcome?: TechnicianGuaranteeOutcome | null;
}

/** Technician only: the customer refused this technician's quote, so the order ended. */
export interface QuoteDeclined {
  quotationId: string;
  declinedAt: string | null;
  reason: string | null;
  /** The technician already pressed "Kết thúc đơn". */
  acknowledgedAt: string | null;
  canReport: boolean;
  supportCaseId: string | null;
}
export function readQuoteDeclined(value: unknown): QuoteDeclined | null {
  if (!value || typeof value !== 'object') return null;
  const d = value as Record<string, unknown>;
  if (typeof d.quotationId !== 'string' || !d.quotationId) return null;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return { quotationId: d.quotationId, declinedAt: str(d.declinedAt), reason: str(d.reason), acknowledgedAt: str(d.acknowledgedAt),
    canReport: d.canReport === true, supportCaseId: str(d.supportCaseId) };
}

export type TechnicianOrderItem = ServiceOrderItem | HistoricalOrderItem;
export interface TechnicianOrdersPage {
  data: TechnicianOrderItem[];
  total: number;
}

export function isHistoricalOrder(order: unknown): order is HistoricalOrderItem {
  return typeof order === 'object' && order !== null
    && 'historical' in order && order.historical === true;
}

/** `source: 'estimate'` is a straight-line guess used when MapTiler could not answer: show it as "khoảng". */
export interface OrderEta { seconds: number; distanceMeters: number | null; source: 'maptiler' | 'estimate'; updatedAt: string }
export interface TravelSummary { distanceMeters: number; durationSeconds: number }
/** `points` are [lng, lat]; a customer gets only the stretch near their address. */
export interface OrderRoute { points: [number, number][]; plannedGeometry: string | null; travelSummary: TravelSummary | null }
export interface RoutePreview { distanceMeters: number; durationSeconds: number; geometry: string | null; source: 'maptiler' | 'estimate' }
export interface TravelStats { trips: number; distanceMeters: number; durationSeconds: number }

const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export function normalizeOrderRoute(value: unknown): OrderRoute {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const summary = row.travelSummary as Partial<TravelSummary> | null | undefined;
  return {
    points: (Array.isArray(row.points) ? row.points : []).filter((p): p is [number, number] => Array.isArray(p) && finiteNumber(p[0]) && finiteNumber(p[1])),
    plannedGeometry: typeof row.plannedGeometry === 'string' ? row.plannedGeometry : null,
    travelSummary: summary && finiteNumber(summary.distanceMeters) && finiteNumber(summary.durationSeconds)
      ? { distanceMeters: summary.distanceMeters, durationSeconds: summary.durationSeconds } : null,
  };
}
export function normalizeRoutePreview(value: unknown): RoutePreview | null {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (!finiteNumber(row.distanceMeters) || !finiteNumber(row.durationSeconds)) return null;
  return {
    distanceMeters: row.distanceMeters, durationSeconds: row.durationSeconds,
    geometry: typeof row.geometry === 'string' ? row.geometry : null,
    source: row.source === 'maptiler' ? 'maptiler' : 'estimate',
  };
}

export interface ServiceOrderItem {
  /** Customer: the optional guarantee of this order. Read with readGuarantee. */
  guarantee?: unknown;
  /** Technician: whether the customer's guarantee is held. Read with readTechnicianGuarantee. */
  guaranteeStatus?: unknown;
  guaranteeAmountVnd?: unknown;
  /** Set on a cancelled order. Read with readCancellation. */
  cancellation?: unknown;
  quoteDeclined?: QuoteDeclined | null;
  /** Technician views only: the server flags the customer as high risk. Shown only when exactly true. */
  customerHighRisk?: boolean;
  id: string;
  code: string;
  bookingId: string;
  /** Set when this order is one device of a multi-device visit (paid, rescheduled and cancelled as a whole). */
  visitGroupId?: string | null;
  serviceName: string;
  /** Backend sanitized history marker: never a full detail payload. */
  historical?: boolean;
  pricingMode?: string;
  fixedUnitPrice?: number;
  quantity?: number;
  scopeDescription?: string;
  bookingDescription?: string;
  /** Photos/videos the customer attached when booking; read per item through /bookings/:bookingId/media. */
  bookingMedia?: { id: string; url: string | null; isPrivate: boolean; mimeType: string }[];
  completionRequestedAt?: string;
  /** The customer asked the technician to update the declared parts; the handover is reopened until it is sent again (PO 21/12/2026). */
  handoverUpdateRequestedAt?: string | null;
  /** The customer already reported once and it timed out: no second report. */
  handoverUpdateExhausted?: boolean;
  handoverUpdateNote?: string | null;
  /** Technician only: what they would receive if the invoice were issued now. */
  /** laborTotal/partsTotal are the figures the server used for this estimate; compare them with what the screen shows before trusting `net`. */
  /** PO 30/12/2026 (d): `estimate` is true until the invoice is issued (today's rates), false once its rates are fixed; absent on an older server. */
  technicianNetPreview?: { laborTotal?: number; partsTotal?: number; commissionAmount: number; partsWarrantyOpsFee: number; partsWarrantyOpsFeeBps?: number; commissionBps?: number; estimate?: boolean; net: number } | null;

  customerConfirmed?: boolean;
  arrivalVerified?: boolean;
  /** PO 14/12/2026: where the technician is (while EN_ROUTE), where they are going, and the ETA/road Backend worked out from MapTiler. */
  technicianLocation?: { lat: number; lng: number; updatedAt: string | null } | null;
  destination?: { lat: number; lng: number } | null;
  eta?: OrderEta | null;
  /** Planned road as a precision-6 polyline (decode with `decodePolyline6`); only while EN_ROUTE and only when MapTiler answered. */
  routeGeometry?: string | null;
  /** Fixed at the valid check-in: distance driven and time from setting out. */
  travelSummary?: TravelSummary | null;
  /** The valid check-in: where the technician stood, for the zone map. Detail read only. */
  arrivalCheckIn?: { lat: number; lng: number; accuracyMeters: number; distanceMeters: number | null; checkedInAt: string } | null;
  geofenceRadiusMeters?: number | null;
  /** On-site work was stopped and the technician released (web #183): the status stays EN_ROUTE / UNDER_REPAIR, the money is under review. */
  workStopped?: boolean;
  assignmentReleased?: boolean;
  operationalDisposition?: 'STOPPED' | 'INTERRUPTION_RECORDED' | null;
  oldObligationsReviewRequired?: boolean;
  /** Customer-visible finance state of stopped work: nothing owed, refund not decided. */
  failedWorkFinance?: FailedWorkFinance;
  /** The technician's check-in face while it waits for, or was refused by, a service manager (PO 20/11/2026); absent or null when no review applies. */
  checkinFaceReview?: { status: 'pending' | 'approved' | 'rejected'; note: string | null } | null;
  beforeEvidenceCount?: number;
  afterEvidenceCount?: number;
  status: CanonicalOrderStatus;
  customerName: string;
  customerPhone: string;
  addressSummary: string;
  scheduledAt: string;
  /** scheduled = one morning/afternoon/evening session; urgent = come now (PO 08/10/2026). */
  bookingMode?: 'scheduled' | 'urgent';
  slot?: 'morning' | 'afternoon' | 'evening' | null;
  customerNote?: string | null;
  /** Labor warranty (days) fixed when the technician was assigned. */
  laborWarrantyDays?: number | null;
  /** The technician may set out from this instant (one hour before the appointment). */
  departAvailableAt?: string | null;
  /** PO 31/10/2026: set when the technician told the customer this order will start late; `decision` is the customer's answer. */
  delayNotice?: DelayNoticeView | null;
  technician?: {
    id: string;
    fullName: string;
    phoneNumber: string;
    avatarUrl?: string;
    averageRating: number | null;
  };
  partRecord?: OrderPartRecordSummary;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
  paymentStatus: 'UNPAID' | 'PAID' | 'REFUNDED';
  createdAt: string;
  completedAt?: string;
  completionNote?: string | null;
  timeline?: {
    status: string;
    title: string;
    timestamp: string;
    actor: string;
  }[];
  quotation?: {
    id: string;
    status: string;
    laborTotal: number;
    partsTotal: number;
    items: QuotationLineItem[];
    partDeclarations?: PartDeclarationView[];
  };
  cashSettlement?: {
    id: string;
    declaredAmount: number;
    confirmedAmount?: number;
    status: string;
    technicianNotes?: string;
  };
}

export interface QuotationLineItem {
  id?: string;
  type: 'LABOR';
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  warrantyDays?: number;
  /** Additional-cost lines only: 'catalog' = FixHome list price, 'custom' = price typed by the technician. */
  priceSource?: 'catalog' | 'custom';
  serviceId?: string | null;
  variantCode?: string | null;
  scopeSnapshot?: string | null;
}

/** A fixed-price labour line a technician may add to an additional cost (GET /service-orders/:id/extra-labor-options). */
export interface ExtraLaborOption {
  serviceId: string;
  serviceName: string;
  variantCode: string | null;
  scopeVi: string | null;
  laborPriceVnd: number;
  warrantyDays: number;
  categoryId?: string | null;
  categoryName?: string | null;
  serviceCode?: string | null;
}

export type PartDeclarationSource = 'technician_bought' | 'customer_supplied';
export type PartDeclarationStatus = 'declared' | 'approved' | 'installed' | 'not_used' | 'replaced';
export type OldPartDisposition = 'customer_kept' | 'technician_took';
export type PartSealStatus = 'intact' | 'broken' | 'missing';
export type PartEvidenceKind = 'part_old' | 'part_new' | 'part_installed' | 'part_receipt';
export type PartMissingCode =
  | 'PART_OLD_PHOTO'
  | 'OLD_PART_DISPOSITION'
  | 'PART_NEW_PHOTO'
  | 'SERIAL'
  | 'PART_INSTALLED_PHOTO'
  | 'PART_RECEIPT_PHOTO'
  | 'RECEIPT_AMOUNT';

export interface PartDeclarationInput {
  name: string;
  brandModel?: string;
  quantity: number;
  source: PartDeclarationSource;
  referencePriceVnd: number;
  /** Days the technician promises for the part (0 = none). Required for technician_bought; FixHome warrants labour only. */
  warrantyDays?: number;
  note?: string;
}

export interface PartDeclarationView {
  id: string;
  serviceOrderId: string;
  quotationId: string | null;
  additionalCostRequestId: string | null;
  name: string;
  brandModel: string | null;
  quantity: number;
  source: PartDeclarationSource;
  referencePriceVnd: number;
  note: string | null;
  /** Days the technician promises for this part; FixHome does not warrant parts. Null when not recorded. */
  warrantyDays?: number | null;
  status: PartDeclarationStatus;
  serial: string | null;
  noSerial: boolean;
  noOldPart: boolean;
  noOldPartReason: string | null;
  oldPartDisposition: OldPartDisposition | null;
  receiptRequired: boolean;
  /** The price is in the invoice total; absent from an older server, which never billed parts. */
  billed?: boolean;
  receiptAmountVnd: number | null;
  notUsedReason: string | null;
  installedAt: string | null;
  /** Set on a part recorded during a warranty visit; `replacesId` is the part it replaced, `replacedById` the part that replaced this one. */
  warrantyClaimId?: string | null;
  replacesId?: string | null;
  replacedById?: string | null;
  replacedAt?: string | null;
  photos: {
    partOld: EvidenceResponse[];
    partNew: EvidenceResponse[];
    partInstalled: EvidenceResponse[];
    partReceipt: EvidenceResponse[];
  };
  missing: PartMissingCode[];
}

export interface PartDeclarationPatch {
  serial?: string | null;
  noSerial?: boolean;
  noOldPart?: boolean;
  noOldPartReason?: string | null;
  oldPartDisposition?: OldPartDisposition | null;
  receiptAmountVnd?: number | null;
}

export interface OrderPartRecordSummary {
  approved: number;
  installed: number;
  notUsed: number;
  installedReferenceTotalVnd: number;
  customerReportedPaidVnd: number | null;
}

export interface PartCheck {
  declarationId: string;
  sealStatus: PartSealStatus;
  observedSerial: string | null;
  serialMatches: boolean | null;
  photoRef: string;
}

export type WarrantyNotCoveredReason =
  | 'customer_misuse'
  | 'normal_wear'
  | 'other_component'
  | 'not_workmanship_related'
  | 'expired'
  | 'cannot_reproduce'
  | 'customer_unavailable'
  | 'third_party_repair'
  | 'force_majeure'
  | 'transport_damage'
  | 'part_defect'
  | 'other';

export interface EvidenceResponse {
  id: string;
  serviceOrderId: string;
  type: 'BEFORE' | 'AFTER' | 'ADDITIONAL' | 'CHECKIN_FACE' | 'PART_OLD' | 'PART_NEW' | 'PART_INSTALLED' | 'PART_RECEIPT';
  uploaderId?: string;
  partDeclarationId?: string | null;
  mediaUrl: string;
  note?: string;
  capturedAt?: string;
  createdAt: string;
}

export interface EvidenceUploadImage {
  uri: string;
  name: string;
  type: string;
  /** Check-in face only: the second photo (doing the server's challenge) and the token that proves which challenge. */
  liveness?: { token: string; image: { uri: string; name: string; type: string } };
}

/** `challenge` is null when the server has face checks off: then one photo is enough. */
export interface CheckInFaceChallenge {
  challenge: 'turn_left' | 'turn_right' | 'look_up' | 'look_down' | null;
  token?: string;
  /** The read failed, so nothing is known about whether the face check is on. */
  unavailable?: boolean;
}

export interface CreateQuotationLaborItem {
  type: 'labor';
  description: string;
  quantity: number;
  unitPrice: number;
  warrantyDays?: number;
  /** Additional cost only: a line picked from the catalog. Backend sets its price and ignores unitPrice. */
  serviceId?: string;
  variantCode?: string | null;
}

export type CreateQuotationItem = CreateQuotationLaborItem;

export interface CreateQuotationPayload {
  items: CreateQuotationItem[];
  note?: string;
  partDeclarations?: PartDeclarationInput[];
}

export interface CreateAdditionalCostItem {
  type: 'labor';
  description: string;
  quantity: number;
  unitPrice: number;
  warrantyDays?: number;
  serviceId?: string;
  variantCode?: string | null;
}

export interface CreateAdditionalCostPayload {
  reason: string;
  items: CreateAdditionalCostItem[];
  note?: string;
  evidenceUrls?: string[];
  partDeclarations?: PartDeclarationInput[];
}

export interface CostRequest {
  id: string;
  serviceOrderId: string;
  technicianId?: string;
  status: string;
  /** Compatibility only; AdditionalCostRequest has NO version in Backend. Must not drive authority. */
  version?: number;
  supersedesId?: string | null;
  reason: string;
  totalLaborDelta: number;
  /** Declared parts of this request; part of what the customer pays. Absent on an older server. */
  totalPartsDelta?: number;
  createdAt: string;
  expiresAt?: string;
  decidedAt?: string | null;
  decidedByCustomerId?: string | null;
  evidenceUrls?: string[] | null;
  items: (QuotationLineItem & { id: string; lineTotal: number })[];
  partDeclarations?: PartDeclarationView[];
  /** SM-03: the report about this cost and what the manager concluded. Null: none yet. Absent: an older server without such reports. */
  dispute?: QuotationDispute | null;
}

export interface RepairHistoryItem {
  orderId: string;
  bookingId: string;
  code: string;
  status: string;
  serviceName?: string;
  technicianName?: string;
  addressSummary?: string;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
  completedAt?: string;
  cancelledAt?: string;
}

export interface ReviewItem {
  id: string;
  rating: number;
  comment?: string;
  createdAt?: string;
}

export type WarrantyClaimStatus =
  | 'submitted'
  | 'accepted'
  | 'inspected'
  | 'in_progress'
  | 'awaiting_customer'
  | 'disputed'
  | 'resolved'
  | 'rejected';

export interface WarrantyCoverageItem {
  id: string;
  serviceOrderId?: string;
  invoiceItemId?: string | null;
  /** Invoice line this coverage covers (backend #130); null on coverages without one. */
  itemType?: 'labor' | 'parts_equipment' | null;
  itemDescription?: string | null;
  warrantyDaysSnapshot: number;
  note?: string | null;
  startsAt: string;
  expiresAt: string;
  status: string;
}

export interface WarrantyCustomerProof {
  enRouteAt: string | null;
  arrivedAt: string | null;
  distanceMeters: number | null;
  faceVerified: boolean;
  beforePhotos: string[];
  afterPhotos: string[];
}

export interface WarrantyTrackingResponse {
  technicianLocation: { lat: number; lng: number; updatedAt: string | null } | null;
  destination: { lat: number; lng: number } | null;
}

export interface WarrantyClaimView {
  id: string;
  serviceOrderId: string;
  /** Only claims filed before claims became order-level carry a line; the technician names the faulty lines at the inspection. */
  warrantyCoverageId: string | null;
  /** The warranty lines the technician found faulty (empty until the inspection). */
  coveredCoverageIds?: string[];
  status: WarrantyClaimStatus | string;
  description: string;
  evidenceRefs: string[] | null;
  submittedAfterExpiry: boolean;
  customerResponse: 'agreed' | 'disputed' | null;
  awaitingPrompt: 'conclusion' | 'completion' | null;
  resolutionNotes: string | null;
  submittedAt: string;
  resolvedAt: string | null;
  technician: { id: string; fullName: string } | null;
  /** When the technician comes to inspect; null until the claim is accepted. */
  inspectionScheduledAt?: string | null;
  /** The approved inspection result, once the service manager has decided. */
  inspection?: WarrantyInspectionResult | null;
  outcomeCode?: 'fixed' | 'unfixed' | 'rejected' | null;
  /** Whole VND refunded to the wallet when the item could not be fixed. */
  refundAmount?: number | null;
  proof?: WarrantyCustomerProof | null;
  /** The visit session the customer picked from the technician's calendar; null on older claims. */
  preferredDate?: string | null;
  preferredSlot?: 'morning' | 'afternoon' | 'evening' | null;
  rescheduleCount?: number;
  /** When the technician checked in; the only arrival signal of a visit without field proof. */
  visitCheckedInAt?: string | null;
  /** The customer may still move the visit. */
  canReschedule?: boolean;
  /** A manager accepted the technician's reason: the customer picks a new session (not counted as a reschedule). */
  customerSlotRequired?: boolean;
  /** The technician reported they cannot come and a manager has not judged it yet. */
  unavailableReview?: boolean;
  /** The technician reported the fault cannot be fixed; a manager will reassign or close it. */
  unfixableReview?: boolean;
  /** When the customer must answer by (the claim closes itself after the silence window); only while awaiting the customer. */
  customerResponseDeadline?: string | null;
  /** Only on the single-claim read. */
  order?: { id: string; code: string; serviceName?: string } | null;
  originalPartRecords?: PartDeclarationView[];
  /** Parts swapped during warranty visits: kept as history, each linked to the part that replaced it. */
  replacedPartRecords?: PartDeclarationView[];
  partChecks?: PartCheck[] | null;
  partSuggestion?: { result: 'not_covered'; reasonCode: 'third_party_repair' } | null;
}

export interface WarrantyInspectionResult {
  result: 'covered_workmanship' | 'covered_part' | 'not_covered' | string;
  reasonCode: string | null;
  findings: string | null;
  evidenceRefs: string[] | null;
  reServiceNotes: string | null;
  reServiceEvidenceRefs: string[] | null;
  faultyPartIds?: string[] | null;
  /** Reason and photos for each faulty labour line and part; absent on older claims. */
  lineFindings?: { kind: 'labor' | 'part'; id: string; reason: string; evidenceRefs: string[] }[];
  /** What was redone for each faulty labour line, with its photos; absent on older claims. */
  lineCompletions?: { id: string; notes: string; evidenceRefs: string[] }[];
  completedAt: string | null;
}

export interface CreateWarrantyClaimPayload {
  description: string;
  evidenceRefs?: string[];
  preferredDate?: string;
  preferredSlot?: 'morning' | 'afternoon' | 'evening';
}

/**
 * The API sends Postgres numerics as strings ("220000.00"). Adding those
 * concatenates them, so totals are turned into numbers once, here.
 */
const toMoney = (value: unknown): number => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
};

const normalizeOrder = (order: ServiceOrderItem): ServiceOrderItem => ({
  ...order,
  // Old snapshots repeat the ward ("72916 Phường Tân Mỹ, Phường Tân Mỹ"): one clean line on every screen.
  ...(typeof order.addressSummary === 'string' ? { addressSummary: formatAddressText([order.addressSummary]) } : {}),
  ...(order.failedWorkFinance !== undefined && order.failedWorkFinance !== null ? { failedWorkFinance: readFailedWorkFinance(order.failedWorkFinance) } : {}),
  laborTotal: toMoney(order.laborTotal),
  partsTotal: toMoney(order.partsTotal),
  grandTotal: toMoney(order.grandTotal),
  status: (order.status?.toUpperCase?.() || order.status) as CanonicalOrderStatus,
  paymentStatus: (order.paymentStatus?.toUpperCase?.() ||
    order.paymentStatus) as ServiceOrderItem['paymentStatus'],
  quotation: order.quotation
    ? {
        ...order.quotation,
        status: order.quotation.status?.toUpperCase?.() || order.quotation.status,
        // Old payloads may still carry non-labor rows; drop them.
        items: (Array.isArray(order.quotation.items) ? order.quotation.items : [])
          .filter((item) => String(item.type).toLowerCase() === 'labor')
          .map((item) => ({ ...item, type: 'LABOR' as const })),
      }
    : undefined,
});

function normalizeTechnicianOrder(order: TechnicianOrderItem): TechnicianOrderItem {
  if (isHistoricalOrder(order)) {
    const guaranteeOutcome = readTechnicianOutcome(order.guaranteeOutcome);
    return {
      id: order.id, code: order.code,
      status: String(order.status).toUpperCase() as CanonicalOrderStatus,
      createdAt: order.createdAt, completedAt: order.completedAt ?? null,
      cancelledAt: order.cancelledAt ?? null, historical: true,
      ...(order.cancelledBy ? { cancelledBy: order.cancelledBy } : {}),
      ...(order.cancelReason ? { cancelReason: order.cancelReason } : {}),
      ...(order.serviceName ? { serviceName: order.serviceName } : {}),
      ...(order.workStopped === true ? { workStopped: true } : {}),
      ...(typeof order.operationalDisposition === 'string' ? { operationalDisposition: order.operationalDisposition } : {}),
      ...(typeof order.inspectionVisitGroupId === 'string' && order.inspectionVisitGroupId ? { inspectionVisitGroupId: order.inspectionVisitGroupId } : {}),
      ...(readQuoteDeclined(order.quoteDeclined) ? { quoteDeclined: readQuoteDeclined(order.quoteDeclined) } : {}),
      ...(readCancellation(order.cancellation) ? { cancellation: readCancellation(order.cancellation) } : {}),
      ...(guaranteeOutcome ? { guaranteeOutcome } : {}),
    };
  }
  return normalizeOrder(order);
}

const get = async <T>(url: string, config?: { params?: Record<string, unknown> }): Promise<T> =>
  unwrap<T>((await (config ? apiClient.get(url, config) : apiClient.get(url))).data);

const post = async (
  url: string,
  body: unknown = {},
): Promise<Record<string, unknown>> =>
  unwrap((await apiClient.post(url, body)).data);

const del = async (url: string): Promise<void> => {
  await apiClient.delete(url);
};

/** The largest page /service-orders/my returns (Backend caps pageSize at 100). */
export const UNPAGED_ORDER_LIMIT = 100;

/** The case a report opened (or joined); without its id nothing is known to be sent. */
function reportReceipt(value: unknown): { supportCaseId: string; caseCode: string | null } {
  const data = value as { supportCaseId?: unknown; caseCode?: unknown } | null;
  if (typeof data?.supportCaseId !== 'string' || !data.supportCaseId) throw new Error('Chưa xác nhận được mã yêu cầu.');
  return { supportCaseId: data.supportCaseId, caseCode: typeof data.caseCode === 'string' && data.caseCode ? data.caseCode : null };
}

export const ordersApi = {
  /** `statuses` lets Backend filter before it builds each order (lowercase, comma separated on the wire); without it every order the technician ever held is built. */
  async getTechnicianJobs(options: { excludeVisitGroups?: boolean; statuses?: string[] } = {}): Promise<TechnicianOrderItem[]> {
    // Backend pages /service-orders/my (20 by default); ask for its largest page so older open jobs are not cut off.
    const params = {
      pageSize: UNPAGED_ORDER_LIMIT,
      ...(options.excludeVisitGroups ? { excludeVisitGroups: 'true' } : {}),
      ...(options.statuses?.length ? { statuses: options.statuses.join(',') } : {}),
    };
    const rows = unwrap<TechnicianOrderItem[]>((await apiClient.get('/service-orders/my', { params })).data);
    return rows.map(normalizeTechnicianOrder);
  },

  async getTechnicianJobsPage(page = 1, pageSize = 20, options: { excludeVisitGroups?: boolean } = {}): Promise<TechnicianOrdersPage> {
    const safePage = toPositiveInt(page, 1);
    const safePageSize = Math.min(toPositiveInt(pageSize, 20), 100);
    const res = await apiClient.get('/service-orders/my', {
      params: { page: safePage, pageSize: safePageSize, ...(options.excludeVisitGroups ? { excludeVisitGroups: 'true' } : {}) },
    });
    const body = res.data as { data?: TechnicianOrderItem[]; meta?: { total?: number } } | TechnicianOrderItem[];
    const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : null;
    if (rows === null) {
      throw new Error('Danh sách đơn sửa chữa từ máy chủ không hợp lệ.');
    }
    const total = !Array.isArray(body)
      && typeof body?.meta?.total === 'number' && body.meta.total >= 0
      ? body.meta.total : rows.length;
    return { data: rows.map(normalizeTechnicianOrder), total };
  },

  async getTechnicianOrder(id: string): Promise<TechnicianOrderItem> {
    return normalizeTechnicianOrder(await get<TechnicianOrderItem>(`/service-orders/${id}`));
  },


  async getMyOrders(options: { excludeVisitGroups?: boolean } = {}): Promise<ServiceOrderItem[]> {
    const params = { pageSize: UNPAGED_ORDER_LIMIT, ...(options.excludeVisitGroups ? { excludeVisitGroups: 'true' } : {}) };
    const rows = unwrap<ServiceOrderItem[]>((await apiClient.get('/service-orders/my', { params })).data);
    return rows.map(normalizeOrder);
  },

  /** `search` matches the code, service, customer or technician name on the server, accents ignored (at most 100 characters). */
  async getMyOrdersPage(page = 1, pageSize = 20, options: { excludeVisitGroups?: boolean; search?: string } = {}): Promise<OrdersPage> {
    const safePage = toPositiveInt(page, 1);
    const safePageSize = Math.min(toPositiveInt(pageSize, 20), 100);
    const res = await apiClient.get('/service-orders/my', {
      params: {
        page: safePage, pageSize: safePageSize,
        ...(options.excludeVisitGroups ? { excludeVisitGroups: 'true' } : {}),
        ...(options.search ? { search: options.search } : {}),
      },
    });
    const body = res.data as { data?: ServiceOrderItem[]; meta?: { total?: number } } | ServiceOrderItem[] | null | undefined;
    const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : undefined;
    if (!rows) throw new Error('Invalid orders page response');
    const total = !Array.isArray(body)
      && typeof body?.meta?.total === 'number' && body.meta.total >= 0
      ? body.meta.total : rows.length;
    return { data: rows.map(normalizeOrder), total };
  },

  /** Technician: orders left before arrival (withdrawn or cancelled); the server returns summaries only. */
  async getWithdrawnOrders(page = 1, pageSize = 50): Promise<ServiceOrderItem[]> {
    const body = (await apiClient.get('/service-orders/my', { params: { page, pageSize, history: 'withdrawn' } })).data as { data?: ServiceOrderItem[] } | ServiceOrderItem[] | null | undefined;
    const rows = Array.isArray(body) ? body : body?.data;
    if (!Array.isArray(rows)) throw new Error('Invalid withdrawn orders response');
    return rows.map(normalizeOrder);
  },

  async getOrder(id: string): Promise<ServiceOrderItem> {
    return normalizeOrder(
      await get<ServiceOrderItem>(`/service-orders/${id}`),
    );
  },

  async enRoute(id: string) {
    return post(`/service-orders/${id}/en-route`);
  },

  async checkIn(
    id: string,
    coords: CheckInDto,
  ) {
    return post(`/service-orders/${id}/check-in`, coords);
  },

  async updateOrderLocation(id: string, coords: UpdateLocationDto) {
    return unwrap((await apiClient.patch(`/service-orders/${id}/location`, coords)).data);
  },

  async getOrderRoute(id: string): Promise<OrderRoute> {
    return normalizeOrderRoute(await get<unknown>(`/service-orders/${id}/route`));
  },

  /** Technician, before setting out: road, distance and time from `from` to the customer's address; null when Backend could not work it out. */
  async getRoutePreview(id: string, from: { lat: number; lng: number }): Promise<RoutePreview | null> {
    return normalizeRoutePreview(unwrap((await apiClient.post(`/service-orders/${id}/route-preview`, from)).data));
  },

  /** Technician: trips and distance driven in a period of Vietnam dates (YYYY-MM-DD, both included). */
  async getTravelStats(from: string, to: string): Promise<TravelStats> {
    const row = await get<Partial<TravelStats>>('/service-orders/my/travel-stats', { params: { from, to } });
    return { trips: Number(row.trips) || 0, distanceMeters: Number(row.distanceMeters) || 0, durationSeconds: Number(row.durationSeconds) || 0 };
  },

  async startRepair(id: string) {
    return post(`/service-orders/${id}/start-repair`);
  },

  async requestCompletion(id: string, body?: CompletionRequestDto) {
    return post(`/service-orders/${id}/request-completion`, body);
  },

  async confirmCompletion(
    id: string,
    body?: { feedback?: string; rating?: number; signatureUrl?: string },
  ) {
    return post(`/service-orders/${id}/confirm-completion`, body);
  },

  async completeRepair(id: string, body?: { completionNote?: string }) {
    return post(`/service-orders/${id}/complete`, body);
  },

  /** `previewToken`: what the person confirmed (L02); the server answers 409 CANCEL_PREVIEW_STALE when that has changed. */
  async cancelOrder(id: string, reason: string, previewToken?: string) {
    return post(`/service-orders/${id}/cancel`, { reason, ...(previewToken ? { previewToken } : {}) });
  },

  /** BE 20/10/2026: may this upcoming order be released because the current job overruns (no reputation penalty)? */
  async overrunReleaseStatus(id: string): Promise<OverrunReleaseStatus> {
    const data = await get<Partial<OverrunReleaseStatus> | null>(`/service-orders/${id}/overrun-release`);
    return {
      eligible: data?.eligible === true,
      canRelease: typeof data?.canRelease === 'boolean' ? data.canRelease : null,
      block: data?.block ?? null,
      currentOrderCode: data?.currentOrderCode ?? null,
      currentOrderId: data?.currentOrderId ?? null,
      currentOrderStatus: data?.currentOrderStatus ?? null,
      windowMinutes: typeof data?.windowMinutes === 'number' ? data.windowMinutes : null,
      delayNotice: data?.delayNotice ?? null,
    };
  },

  /** BE 31/10/2026: tell the customer of the upcoming order it will start late; the customer then waits, picks another technician or cancels. */
  async sendDelayNotice(id: string, notice: DelayNoticePayload) {
    return post(`/service-orders/${id}/delay-notice`, notice);
  },

  /** BE 31/10/2026: the technician leaves the upcoming order (no points lost); the customer picks another technician. */
  async releaseForOverrun(id: string, report: DelayReportPayload) {
    return post(`/service-orders/${id}/overrun-release`, report);
  },

  /** The customer's answer to a delay notice. */
  async decideDelay(id: string, decision: DelayDecision) {
    return post(`/service-orders/${id}/delay-decision`, { decision });
  },

  /** ADDITIONAL photo of the job under repair (the evidence of a delay report). Returns the evidence id. */
  async uploadEvidenceAdditional(id: string, image: EvidenceUploadImage): Promise<{ id: string }> {
    const form = new FormData();
    form.append('type', 'additional');
    await appendImage(form, await shrinkImage(image));
    const row = unwrap<{ id?: unknown }>((await apiClient.post(`/service-orders/${id}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: EVIDENCE_UPLOAD_TIMEOUT,
    })).data);
    if (typeof row?.id !== 'string') throw new Error('Chưa xác nhận được ảnh đã tải lên.');
    return { id: row.id };
  },

  async getEvidence(id: string): Promise<EvidenceResponse[]> {
    return (
      await get<EvidenceResponse[]>(`/service-orders/${id}/evidence`)
    ).map((e) => ({
      ...e,
      type: e.type?.toUpperCase?.() as EvidenceResponse['type'],
    }));
  },

  async deleteEvidence(id: string, evidenceId: string): Promise<void> {
    await del(`/service-orders/${id}/evidence/${evidenceId}`);
  },

  async getPartDeclarations(orderId: string): Promise<PartDeclarationView[]> {
    return get<PartDeclarationView[]>(`/service-orders/${orderId}/part-declarations`);
  },

  async patchPartDeclaration(orderId: string, declId: string, body: PartDeclarationPatch): Promise<PartDeclarationView> {
    return unwrap<PartDeclarationView>((await apiClient.patch(`/service-orders/${orderId}/part-declarations/${declId}`, body)).data);
  },

  async installPartDeclaration(orderId: string, declId: string): Promise<PartDeclarationView> {
    return unwrap<PartDeclarationView>((await apiClient.post(`/service-orders/${orderId}/part-declarations/${declId}/install`, {})).data);
  },

  async markPartNotUsed(orderId: string, declId: string, reason: string): Promise<PartDeclarationView> {
    return unwrap<PartDeclarationView>((await apiClient.post(`/service-orders/${orderId}/part-declarations/${declId}/not-used`, { reason })).data);
  },

  async reopenPartDeclaration(orderId: string, declId: string): Promise<PartDeclarationView> {
    return unwrap<PartDeclarationView>((await apiClient.post(`/service-orders/${orderId}/part-declarations/${declId}/reopen`, {})).data);
  },

  /** Customer reports missing or wrong parts at handover; only while the invoice is unpaid. */
  async requestHandoverUpdate(orderId: string, note: string): Promise<void> {
    await apiClient.post(`/service-orders/${orderId}/handover/request-update`, { note });
  },

  async reportCustomerPartsPaid(orderId: string, amountVnd: number): Promise<{ customerReportedPaidVnd: number }> {
    return unwrap<{ customerReportedPaidVnd: number }>(
      (await apiClient.post(`/service-orders/${orderId}/part-declarations/customer-paid`, { amountVnd })).data,
    );
  },

  async uploadPartPhoto(
    orderId: string,
    declId: string,
    kind: PartEvidenceKind,
    image: EvidenceUploadImage,
  ): Promise<{ id: string }> {
    const form = new FormData();
    form.append('type', kind);
    form.append('partDeclarationId', declId);
    await appendImage(form, await shrinkImage(image));
    const row = unwrap<{ id?: unknown }>((await apiClient.post(`/service-orders/${orderId}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: EVIDENCE_UPLOAD_TIMEOUT,
    })).data);
    if (typeof row?.id !== 'string') throw new Error('Chưa xác nhận được ảnh đã tải lên.');
    return { id: row.id };
  },

  /**
   * BEFORE-only evidence upload (several photos: every photo but the last sets `deferAutoStart`). Native multipart/form-data with an explicit
   * per-request Content-Type override (the shared client defaults to JSON);
   * no boundary is hardcoded and the global default is untouched. The POST
   * response may carry a private storage reference — callers must ignore the
   * body and re-fetch signed GET URLs instead of rendering it.
   */
  async uploadEvidenceBefore(id: string, image: EvidenceUploadImage, options: { deferAutoStart?: boolean } = {}): Promise<unknown> {
    const form = new FormData();
    form.append('type', 'before');
    // BE 20/10/2026: `true` keeps a fixed-price order EN_ROUTE for the next photo; the last photo omits it or sends `false`.
    if (options.deferAutoStart !== undefined) form.append('deferAutoStart', String(options.deferAutoStart));
    await appendImage(form, await shrinkImage(image));
    const res = await apiClient.post(`/service-orders/${id}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: EVIDENCE_UPLOAD_TIMEOUT,
    });
    return unwrap(res.data);
  },

  /** Random liveness challenge for the check-in face. A failed call means "no challenge": the single photo path stays. */
  async getCheckInFaceChallenge(id: string): Promise<CheckInFaceChallenge> {
    try {
      const body = unwrap((await apiClient.get(`/service-orders/${id}/checkin-face/challenge`)).data) as Partial<CheckInFaceChallenge> | null;
      return body?.challenge && body.token ? { challenge: body.challenge, token: body.token } : { challenge: null };
    } catch {
      return { challenge: null, unavailable: true };
    }
  },

  async uploadCheckInFace(
    id: string,
    image: EvidenceUploadImage,
    metadata: EvidenceUploadMetadata = {},
  ): Promise<unknown> {
    const form = new FormData();
    const { liveness } = image;
    // With a challenge the server needs both photos in one request; without one the old single-photo route is used.
    if (liveness) {
      await appendImage(form, image);
      await appendImage(form, liveness.image, 'challengeFile');
      form.append('challengeToken', liveness.token);
    } else {
      form.append('type', 'checkin_face');
      await appendImage(form, image);
      if (metadata.note !== undefined) form.append('note', metadata.note);
    }
    if (metadata.capturedAt !== undefined) form.append('capturedAt', metadata.capturedAt);
    return unwrap((await apiClient.post(liveness ? `/service-orders/${id}/checkin-face` : `/service-orders/${id}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: EVIDENCE_UPLOAD_TIMEOUT,
    })).data);
  },

  /**
   * AFTER-only evidence upload. Same per-request multipart pattern as the
   * BEFORE helper with exact lowercase `type='after'`; the BEFORE helper is
   * untouched. The 201 body may carry a private storage reference — callers
   * must ignore it and re-fetch signed GET URLs instead of rendering it.
   */
  async uploadEvidenceAfter(id: string, image: EvidenceUploadImage): Promise<unknown> {
    const form = new FormData();
    form.append('type', 'after');
    await appendImage(form, await shrinkImage(image));
    const res = await apiClient.post(`/service-orders/${id}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: EVIDENCE_UPLOAD_TIMEOUT,
    });
    return unwrap(res.data);
  },

  async getQuotations(id: string) {
    return get(`/service-orders/${id}/quotations`);
  },

  async getQuotation(id: string): Promise<unknown> {
    return get(`/quotations/${id}`);
  },

  /**
   * Labor-only quotation proposal for INSPECTION_REQUIRED orders. This is a
   * proposal only — never payment, approval, or repair start. The 201 body is
   * returned for reconciliation; callers refresh detail rather than trusting
   * it as final quoted state.
   */
  async createQuotation(orderId: string, payload: CreateQuotationPayload): Promise<unknown> {
    return post(`/service-orders/${orderId}/quotations`, payload);
  },

  /**
   * Technician additional-cost PROPOSAL (one labor line + mandatory reason).
   * A proposal only — never a charge, approval, or payment. The 201 body is
   * returned for reconciliation; callers re-fetch the costs GET rather than
   * trusting it as decided state.
   */
  async createAdditionalCostProposal(orderId: string, payload: CreateAdditionalCostPayload): Promise<unknown> {
    return post(`/service-orders/${orderId}/additional-costs`, payload);
  },

  async getExtraLaborOptions(orderId: string): Promise<ExtraLaborOption[]> {
    return get(`/service-orders/${orderId}/extra-labor-options`);
  },

  async reviseAdditionalCost(proposalId: string, payload: CreateAdditionalCostPayload): Promise<unknown> {
    return post(`/additional-costs/${proposalId}/revise`, payload);
  },

  async approveQuotation(id: string) {
    return post(`/quotations/${id}/decision`, { action: 'APPROVE' });
  },

  /** `inspectionFeeAcknowledged` only when the booking agreed to the inspection fee (else 422 INSPECTION_FEE_ACK_REQUIRED). */
  async rejectQuotation(id: string, inspectionFeeAcknowledged = false, reason?: string) {
    const note = reason?.trim().slice(0, 300);
    return post(`/quotations/${id}/decision`, { action: 'REJECT', ...(inspectionFeeAcknowledged ? { inspectionFeeAcknowledged: true } : {}), ...(note ? { reason: note } : {}) });
  },

  /** "Báo giá không hợp lý" (customer) or "Báo SM xem xét" (technician): one case for this quote, joined when it is already open. */
  async reportQuotation(id: string, body: { requestId: string; reason: string; itemIds?: string[]; evidenceRefs?: string[] }): Promise<{ supportCaseId: string; caseCode: string | null }> {
    return reportReceipt(await post(`/quotations/${id}/report`, body));
  },

  /** SM-03: the same report about one additional cost. Only that cost waits; the order and what was approved go on. */
  async reportAdditionalCost(id: string, body: { requestId: string; reason: string; itemIds?: string[]; evidenceRefs?: string[] }): Promise<{ supportCaseId: string; caseCode: string | null }> {
    return reportReceipt(await post(`/additional-costs/${id}/report`, body));
  },

  /** "Kết thúc đơn": records that the technician saw the refusal. It cancels nothing and moves no money. */
  async acknowledgeQuoteDecline(id: string): Promise<void> {
    await post(`/quotations/${id}/decline-acknowledgement`);
  },

  async getAdditionalCosts(id: string): Promise<CostRequest[]> {
    return get(`/service-orders/${id}/additional-costs`);
  },

  async decideAdditionalCost(id: string, action: 'APPROVE' | 'REJECT') {
    return post(`/additional-costs/${id}/decision`, { action });
  },

  /** "Không sửa được" on a device of a multi-device visit: 0 đồng, no points taken. */
  async reportRepairFailed(
    id: string,
    body: { reason: string; note?: string; parts?: { partRequestId: string; outcome: 'installed' | 'returned' }[]; photoEvidenceIds?: string[] },
  ): Promise<void> {
    await apiClient.post(`/service-orders/${id}/repair-failed`, body);
  },

  async submitReview(id: string, body: { rating: number; comment?: string }) {
    return post(`/service-orders/${id}/reviews`, body);
  },

  async getOrderReview(id: string): Promise<ReviewItem | null> {
    return get(`/service-orders/${id}/reviews`);
  },

  async getRepairHistory(
    page = 1,
    pageSize = 20,
    status?: 'completed' | 'cancelled',
    options: { excludeVisitGroups?: boolean } = {},
  ): Promise<{ data: RepairHistoryItem[]; total: number }> {
    const res = await apiClient.get('/repair-history', {
      params: { page, pageSize, status, ...(options.excludeVisitGroups ? { excludeVisitGroups: 'true' } : {}) },
    });
    return { data: unwrap(res.data), total: res.data.meta?.total ?? 0 };
  },

  async getStatusHistory(id: string): Promise<OrderStatusHistoryResponse[]> {
    return get<OrderStatusHistoryResponse[]>(`/service-orders/${id}/status-history`);
  },

  async getOrderWarranties(id: string): Promise<WarrantyCoverageItem[]> {
    return get<WarrantyCoverageItem[]>(`/service-orders/${id}/warranties`);
  },

  /** Coverages and claims of several of the customer's orders in one read. */
  async getWarrantiesOfOrders(orderIds: string[]): Promise<{ orderId: string; coverages: WarrantyCoverageItem[]; claims: WarrantyClaimView[] }[]> {
    if (!orderIds.length) return [];
    const res = await get<{ orderId: string; coverages: WarrantyCoverageItem[]; claims: WarrantyClaimView[] }[]>('/warranties/mine', { params: { orderIds: orderIds.join(',') } });
    return Array.isArray(res) ? res : [];
  },

  async getOrderWarrantyClaims(id: string): Promise<WarrantyClaimView[]> {
    return get<WarrantyClaimView[]>(`/service-orders/${id}/warranty-claims`);
  },

  async getWarrantyClaim(claimId: string): Promise<WarrantyClaimView> {
    return get<WarrantyClaimView>(`/customer/warranty-claims/${claimId}`);
  },

  /** Free and busy sessions of the technician who did the job (same shape as a booking calendar). */
  async getWarrantySlots(orderId: string, excludeClaimId?: string): Promise<{ technicianId: string | null; sessions: SessionOption[] }> {
    return get<{ technicianId: string | null; sessions: SessionOption[] }>(`/service-orders/${orderId}/warranty-claims/available-slots`, { params: { days: 14, ...(excludeClaimId ? { excludeClaimId } : {}) } });
  },

  async rescheduleWarrantyClaim(claimId: string, payload: { date: string; slot: 'morning' | 'afternoon' | 'evening' }): Promise<WarrantyClaimView> {
    return unwrap<WarrantyClaimView>((await apiClient.post(`/customer/warranty-claims/${claimId}/reschedule`, payload)).data);
  },

  async getWarrantyClaimTracking(claimId: string): Promise<WarrantyTrackingResponse> {
    return get<WarrantyTrackingResponse>(`/warranty-claims/${claimId}/tracking`);
  },

  async createWarrantyClaim(
    id: string,
    payload: CreateWarrantyClaimPayload,
  ): Promise<WarrantyClaimView> {
    return unwrap<WarrantyClaimView>(
      (await apiClient.post(`/service-orders/${id}/warranty-claims`, payload)).data,
    );
  },

  async cancelWarrantyClaim(id: string, claimId: string): Promise<WarrantyClaimView> {
    return unwrap<WarrantyClaimView>((await apiClient.post(`/service-orders/${id}/warranty-claims/${claimId}/cancel`)).data);
  },

  async respondWarrantyClaim(
    id: string,
    claimId: string,
    payload: { decision: 'agree' | 'dispute'; note?: string },
  ): Promise<WarrantyClaimView> {
    return unwrap<WarrantyClaimView>(
      (
        await apiClient.post(
          `/service-orders/${id}/warranty-claims/${claimId}/respond`,
          payload,
        )
      ).data,
    );
  },

  async declareCashSettlement(
    id: string,
    body: {
      declaredAmount: number;
      technicianNotes?: string;
      receiptEvidenceUrl?: string;
    },
  ) {
    return post(`/service-orders/${id}/cash-settlement/declare`, body);
  },

  async confirmCashSettlement(
    id: string,
    body: { agreed: boolean; disputeReason?: string; confirmedAmount?: number },
  ) {
    return post(`/service-orders/${id}/cash-settlement/confirm`, body);
  },

  async getCashSettlement(id: string) {
    return get(`/service-orders/${id}/cash-settlement`);
  },

  async getInvoice(id: string) {
    return get(`/service-orders/${id}/invoice`);
  },

  async payInvoice(id: string, idempotencyKey: string) {
    return post(`/invoices/${id}/pay`, { idempotencyKey });
  },

  async payInvoiceWithWallet(id: string): Promise<unknown> {
    return unwrap((await apiClient.post(`/invoices/${id}/pay-with-wallet`)).data);
  },

  /** A genuine zero invoice is confirmed without a provider or wallet transaction (BE P013). */
  async confirmNoCharge(id: string): Promise<unknown> {
    return unwrap((await apiClient.post(`/invoices/${id}/no-charge`)).data);
  },

  async createVnpayUrl(id: string): Promise<string> {
    // The marker makes the backend deep-link back to the app after VNPay instead of the web page.
    const payload = unwrap((await apiClient.post(`/invoices/${id}/vnpay-url`, {}, { headers: { 'x-client-platform': 'mobile' } })).data);
    const url = typeof payload.paymentUrl === 'string'
      ? payload.paymentUrl.trim()
      : '';
    if (!/^https:\/\//i.test(url)) {
      throw new Error('Backend returned an invalid VNPay payment URL');
    }
    return url;
  },
};
