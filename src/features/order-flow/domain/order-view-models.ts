import { isHistoricalOrder, readQuoteDeclined, type EvidenceResponse, type TechnicianOrderItem } from '../../../api/orders.api';
import { additionalCostWireStatuses, type AdditionalCostWireStatus } from '../../../types/api.types';
import { vndOf } from '../../../api/booking-guarantee.api';
import type { OrderResourceData, OrderResourceKind, OrderRole, QuotationDispute } from './order-session.types';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid order resource');
  return value as Record<string, unknown>;
}
function validMoney(value: unknown): value is number | string {
  return typeof value === 'number' ? Number.isFinite(value) && value >= 0
    : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
}
function invoiceItems(value: unknown) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('Invalid invoice items');
  return value.map(entry => {
    const item = record(entry);
    if (typeof item.id !== 'string' || !item.id || typeof item.description !== 'string' || !item.description.trim()
      || typeof item.quantity !== 'number' || !Number.isInteger(item.quantity) || item.quantity <= 0 || !validMoney(item.lineTotal)) throw new Error('Invalid invoice item');
    return {
      id: item.id, description: item.description, quantity: item.quantity, lineTotal: item.lineTotal,
      ...(typeof item.type === 'string' ? { type: item.type } : {}),
      ...(typeof item.sourceType === 'string' ? { sourceType: item.sourceType } : {}),
      ...(typeof item.sourceItemId === 'string' ? { sourceItemId: item.sourceItemId } : {}),
    };
  });
}
export function normalizeSessionOrder(payload: unknown, orderId: string): TechnicianOrderItem {
  const row = record(payload);
  if (row.id !== orderId || typeof row.status !== 'string') throw new Error('Invalid order');
  const status = row.status.toUpperCase();
  if (!['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'COMPLETED', 'CANCELLED'].includes(status)) throw new Error('Invalid order status');
  if (isHistoricalOrder(row)) {
    if (typeof row.code !== 'string' || typeof row.createdAt !== 'string') throw new Error('Invalid history');
    return { id: orderId, code: row.code, status: status as TechnicianOrderItem['status'],
      createdAt: row.createdAt, completedAt: typeof row.completedAt === 'string' ? row.completedAt : null,
      cancelledAt: typeof row.cancelledAt === 'string' ? row.cancelledAt : null, historical: true,
      ...(row.workStopped === true ? { workStopped: true } : {}),
      ...(typeof row.operationalDisposition === 'string' ? { operationalDisposition: row.operationalDisposition } : {}),
      ...(typeof row.inspectionVisitGroupId === 'string' && row.inspectionVisitGroupId ? { inspectionVisitGroupId: row.inspectionVisitGroupId } : {}),
      ...(readQuoteDeclined(row.quoteDeclined) ? { quoteDeclined: readQuoteDeclined(row.quoteDeclined) } : {}) };
  }
  return { ...row, status } as unknown as TechnicianOrderItem;
}
/** Server voucher lines; absent unless both are whole, non-negative VND and the discount is positive. */
export function invoiceVoucher(row: Record<string, unknown>): { voucherDiscount?: number; amountDue?: number } {
  const discount = row.voucherDiscount;
  const due = row.amountDue;
  if (typeof discount !== 'number' || !Number.isSafeInteger(discount) || discount <= 0) return {};
  if (typeof due !== 'number' || !Number.isSafeInteger(due) || due < 0) return {};
  return { voucherDiscount: discount, amountDue: due };
}
/** The guarantee part of an invoice; absent unless the server took a positive amount off and says what is left. */
export function invoiceGuarantee(row: Record<string, unknown>): { guaranteeAppliedVnd?: number; amountDueVnd?: number } {
  const applied = vndOf(row.guaranteeAppliedVnd), due = vndOf(row.amountDueVnd);
  return applied && due !== null ? { guaranteeAppliedVnd: applied, amountDueVnd: due } : {};
}
const DISPUTE_STATUSES: readonly string[] = ['OPEN', 'REASONABLE', 'UNREASONABLE', 'REVISION_REQUESTED'];
export function readQuotationDispute(value: unknown): { dispute?: QuotationDispute | null } {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object') return { dispute: null };
  const d = value as Record<string, unknown>;
  if (typeof d.supportCaseId !== 'string' || !d.supportCaseId) return { dispute: null };
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return { dispute: {
    supportCaseId: d.supportCaseId, caseCode: str(d.caseCode), conclusionText: str(d.conclusionText), decidedAt: str(d.decidedAt),
    status: DISPUTE_STATUSES.includes(String(d.status)) ? d.status as QuotationDispute['status'] : null,
  } };
}
/** The customer cannot decide while the manager is looking at it, or once that version has to be sent again. */
export function quotationUnderReview(q: { dispute?: QuotationDispute | null } | null | undefined): boolean {
  return !!q?.dispute && q.dispute.status !== 'REASONABLE';
}
/** The quote the manager asked to send again, until a newer version is there. */
export function quotationToResend<Q extends { version?: number; dispute?: QuotationDispute | null }>(quotes: readonly Q[]): Q | null {
  const latest = [...quotes].sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
  return latest?.dispute?.status === 'REVISION_REQUESTED' ? latest : null;
}
export function normalizeOrderResource<K extends OrderResourceKind>(kind: K, payload: unknown, orderId: string, role: OrderRole): OrderResourceData[K] {
  if (kind === 'invoice' || kind === 'cash') {
    if (payload === null) return null as OrderResourceData[K];
    const row = record(payload);
    if (typeof row.id !== 'string' || !row.id || row.serviceOrderId !== orderId) throw new Error('Invalid financial resource');
    const status = kind === 'invoice' ? row.paymentStatus : row.status;
    if (typeof status !== 'string') throw new Error('Invalid financial status');
    const amount = kind === 'invoice' ? row.grandTotal : row.declaredAmount;
    // Preserve existing financial parsing policy. Missing/invalid values never become 0 here.
    if (!validMoney(amount)) throw new Error('Invalid financial amount');
    if (kind === 'cash' && ((row.declaredByTechnicianId !== undefined && (typeof row.declaredByTechnicianId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(row.declaredByTechnicianId)))
      || (row.declaredAt !== undefined && (typeof row.declaredAt !== 'string' || !Number.isFinite(Date.parse(row.declaredAt))))
      || (row.technicianNotes !== undefined && row.technicianNotes !== null && (typeof row.technicianNotes !== 'string' || row.technicianNotes.length > 2000)))) throw new Error('Invalid cash declaration');
    return (kind === 'invoice' ? {
      id: row.id, serviceOrderId: orderId, paymentStatus: status, grandTotal: amount,
      ...(row.kind === 'REPAIR' || row.kind === 'INSPECTION' ? { kind: row.kind } : {}),
      laborTotal: row.laborTotal, partsTotal: row.partsTotal, issuedAt: row.issuedAt, paidAt: row.paidAt, items: invoiceItems(row.items),
      ...invoiceVoucher(row),
      ...invoiceGuarantee(row),
    } : { id: row.id, serviceOrderId: orderId, status, declaredAmount: amount, confirmedAmount: row.confirmedAmount,
      ...(row.declaredByTechnicianId === undefined ? {} : { declaredByTechnicianId: row.declaredByTechnicianId }),
      ...(row.declaredAt === undefined ? {} : { declaredAt: row.declaredAt }),
      ...(row.technicianNotes === undefined ? {} : { technicianNotes: row.technicianNotes }) }) as OrderResourceData[K];
  }
  if (!Array.isArray(payload)) throw new Error('Invalid resource list');
  const rows = payload.map(record);
  if (rows.some(row => typeof row.id !== 'string' || !row.id || row.serviceOrderId !== orderId)) throw new Error('Mismatched resource');
  if (kind === 'history') {
    const statuses = ['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'COMPLETED', 'CANCELLED'];
    return rows.map(row => {
      const fromStatus = row.fromStatus === null ? null : typeof row.fromStatus === 'string' ? row.fromStatus.toUpperCase() : undefined;
      const toStatus = typeof row.toStatus === 'string' ? row.toStatus.toUpperCase() : '';
      if (fromStatus === undefined || (fromStatus !== null && !statuses.includes(fromStatus)) || !statuses.includes(toStatus)
        || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))) throw new Error('Invalid history');
      return { id: row.id, serviceOrderId: orderId, fromStatus, toStatus,
        actorRole: typeof row.actorRole === 'string' ? row.actorRole : null, reason: typeof row.reason === 'string' ? row.reason : null,
        ...(typeof row.title === 'string' && row.title.trim() ? { title: row.title.trim() } : {}), createdAt: row.createdAt };
    }) as OrderResourceData[K];
  }
  if (kind === 'evidence') {
    const data: EvidenceResponse[] = [];
    for (const row of rows) {
      const type = typeof row.type === 'string' ? row.type.toUpperCase() : '';
      if (role === 'customer' && type === 'CHECKIN_FACE') continue;
      if (!['BEFORE', 'AFTER', 'ADDITIONAL', 'CHECKIN_FACE', 'PART_OLD', 'PART_NEW', 'PART_INSTALLED', 'PART_RECEIPT'].includes(type) || typeof row.mediaUrl !== 'string') throw new Error('Invalid evidence');
      data.push({ id: row.id as string, serviceOrderId: orderId, type: type as EvidenceResponse['type'],
        mediaUrl: row.mediaUrl, uploaderId: typeof row.uploaderId === 'string' ? row.uploaderId : undefined,
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
        note: typeof row.note === 'string' ? row.note : undefined, capturedAt: typeof row.capturedAt === 'string' ? row.capturedAt : undefined,
        partDeclarationId: typeof row.partDeclarationId === 'string' ? row.partDeclarationId : null });
    }
    return data as OrderResourceData[K];
  }
  if (rows.some(row => typeof row.status !== 'string')) throw new Error('Invalid resource status');
  if (kind === 'extras') {
    return rows.map(row => {
      const status = String(row.status).toLowerCase();
      if (!additionalCostWireStatuses.includes(status as AdditionalCostWireStatus)) throw new Error('Invalid additional cost status');
      // Money columns are bigint, so the wire carries them as digit strings; screens read numbers.
      const money = (value: unknown) => (typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value);
      return {
        ...row, status, ...readQuotationDispute(row.dispute),
        totalLaborDelta: money(row.totalLaborDelta),
        totalPartsDelta: money(row.totalPartsDelta),
        ...(Array.isArray(row.items) ? { items: row.items.map(item => {
          const i = record(item);
          return { ...i, unitPrice: money(i.unitPrice), lineTotal: money(i.lineTotal) };
        }) } : {}),
      };
    }) as OrderResourceData[K];
  }
  if (kind === 'parts') {
    // Part records (approved, installed, not_used): server-computed views, passed through after a shape check.
    const statuses = ['declared', 'approved', 'installed', 'not_used', 'replaced'];
    return rows.map(row => {
      if (typeof row.name !== 'string' || !statuses.includes(String(row.status))) throw new Error('Invalid part declaration');
      return row;
    }) as unknown as OrderResourceData[K];
  }
function isSafeIntegerMoney(value: unknown): boolean {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return false;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0;
  }
  return false;
}

  if (kind === 'quotations') {
    const validStatuses = ['DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'SUPERSEDED'];
    return rows.map(row => {
      if (typeof row.technicianId !== 'string' || !row.technicianId.trim()) throw new Error('Invalid quotation technicianId');
      const status = String(row.status).toUpperCase();
      if (!validStatuses.includes(status)) throw new Error('Invalid quotation status');
      if (typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version < 1) {
        throw new Error('Invalid quotation version');
      }
      if (!isSafeIntegerMoney(row.laborTotal)) throw new Error('Invalid quotation laborTotal');
      if (!Array.isArray(row.items) || row.items.length < 1 || row.items.length > 100) {
        throw new Error('Invalid quotation items');
      }
      // Old payloads may still carry non-labor rows; they are dropped, never modelled.
      const items = row.items.map(item => {
        const i = record(item);
        if (typeof i.description !== 'string' || !i.description.trim()) throw new Error('Invalid quotation item description');
        if (typeof i.quantity !== 'number' || !Number.isSafeInteger(i.quantity) || i.quantity < 1 || i.quantity > 1000) {
          throw new Error('Invalid quotation item quantity');
        }
        if (!isSafeIntegerMoney(i.unitPrice)) throw new Error('Invalid quotation item unitPrice');
        if (typeof i.type !== 'string') throw new Error('Invalid quotation item type');
        if (i.type.toLowerCase() !== 'labor') return null;
        if (i.lineTotal !== undefined && !isSafeIntegerMoney(i.lineTotal)) throw new Error('Invalid quotation item lineTotal');
        return {
          id: typeof i.id === 'string' ? i.id : undefined,
          quotationId: typeof i.quotationId === 'string' ? i.quotationId : undefined,
          type: 'labor' as const,
          description: i.description.trim(),
          quantity: i.quantity,
          unitPrice: typeof i.unitPrice === 'number' ? i.unitPrice : Number(i.unitPrice),
          lineTotal: i.lineTotal !== undefined ? (typeof i.lineTotal === 'number' ? i.lineTotal : Number(i.lineTotal)) : undefined,
          warrantyDays: typeof i.warrantyDays === 'number' ? i.warrantyDays : undefined,
          warrantyDaysSnapshot: typeof i.warrantyDaysSnapshot === 'number' ? i.warrantyDaysSnapshot : undefined,
        };
      }).filter(item => item !== null);
      return {
        id: row.id as string,
        serviceOrderId: orderId,
        technicianId: row.technicianId.trim(),
        status,
        version: row.version,
        supersedesId: typeof row.supersedesId === 'string' ? row.supersedesId : null,
        laborTotal: row.laborTotal,
        ...(row.partsTotal !== undefined ? { partsTotal: row.partsTotal } : {}),
        note: typeof row.note === 'string' ? row.note : null,
        sentAt: typeof row.sentAt === 'string' ? row.sentAt : null,
        decidedAt: typeof row.decidedAt === 'string' ? row.decidedAt : null,
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : undefined,
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
        items,
        // Declared next to the labor lines; their prices are in partsTotal (PO 21/12/2026), never in laborTotal.
        partDeclarations: Array.isArray(row.partDeclarations) ? row.partDeclarations : [],
        ...readQuotationDispute(row.dispute),
      };
    }) as unknown as OrderResourceData[K];
  }
  return rows as unknown as OrderResourceData[K];
}
