import type { AssistedQuote, AssistedRequest } from '../../api/assisted-booking-drafts.api';
import type { BookingDeviceAttributes } from '../../api/catalog-pricing.api';
import { BOOKING_SLOTS, type BookingSchedule, type BookingSlot } from '../../utils/booking-session';

/** What the customer may change on a draft FixHome prepared. The kind and the services are fixed (the server refuses them). */
export interface DraftEditItem {
  serviceId: string;
  serviceName: string;
  description: string;
  attributes: BookingDeviceAttributes;
  variantCode: string | null;
}

export interface DraftEdit {
  addressId: string;
  schedule: BookingSchedule | null;
  quantity: number;
  note: string;
  items: DraftEditItem[];
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const rowsOf = (request: AssistedRequest): Rec[] =>
  (request.kind === 'visit_group' ? (Array.isArray(request.data.items) ? request.data.items.filter(isRec) : []) : [request.data]);

/** The form of a stored request. A tier the server worked out from the device facts counts as already chosen. */
export function draftToEdit(request: AssistedRequest, quote: AssistedQuote | null): DraftEdit {
  const { data } = request;
  const slot = data.slot as BookingSlot;
  const quantity = Number(data.quantity ?? 1);
  return {
    addressId: text(data.addressId),
    schedule: data.mode === 'urgent' ? { mode: 'urgent' } : text(data.date) && BOOKING_SLOTS.includes(slot) ? { mode: 'scheduled', date: text(data.date), slot } : null,
    quantity: Number.isInteger(quantity) && quantity >= 1 ? quantity : 1,
    note: text(data.customerNote),
    items: rowsOf(request).map((row, index) => {
      const serviceId = text(row.serviceId);
      const line = quote?.lines[index]?.serviceId === serviceId ? quote.lines[index] : quote?.lines.find((l) => l.serviceId === serviceId);
      return {
        serviceId,
        serviceName: line?.serviceName ?? 'Dịch vụ',
        description: text(row.description),
        attributes: isRec(row.deviceAttributes) ? { ...row.deviceAttributes } as BookingDeviceAttributes : {},
        variantCode: text(row.selectedVariantCode) || text(row.variantCode) || line?.variantCode || null,
      };
    }),
  };
}

const print = (edit: DraftEdit): string => JSON.stringify([
  edit.addressId, edit.schedule, edit.quantity, edit.note.trim(),
  edit.items.map((item) => [item.serviceId, item.description.trim(), item.variantCode, Object.entries(item.attributes).sort(([a], [b]) => (a < b ? -1 : 1))]),
]);
export const sameEdit = (a: DraftEdit, b: DraftEdit): boolean => print(a) === print(b);

function put(target: Rec, key: string, value: unknown): void {
  if (value === undefined || value === null || value === '') delete target[key];
  else target[key] = value;
}

/** The request to price and accept: the stored one with only the editable fields replaced. */
export function applyEdit(request: AssistedRequest, edit: DraftEdit): AssistedRequest {
  const patchRow = (row: Rec, item: DraftEditItem | undefined): Rec => {
    if (!item) return row;
    const next = { ...row };
    put(next, 'description', item.description.trim());
    put(next, 'deviceAttributes', Object.keys(item.attributes).length ? { ...item.attributes } : undefined);
    // `variantCode` is an alias of `selectedVariantCode`: both must match, so only one is sent.
    delete next.variantCode;
    put(next, 'selectedVariantCode', item.variantCode);
    return next;
  };
  const single = request.kind === 'booking';
  const data: Rec = single ? patchRow(request.data, edit.items[0])
    : { ...request.data, items: rowsOf(request).map((row, index) => patchRow(row, edit.items[index])) };
  data.addressId = edit.addressId;
  if (edit.schedule) {
    // "Tới ngay" is refused when a date or a session comes with it.
    delete data.date; delete data.slot;
    data.mode = edit.schedule.mode;
    if (edit.schedule.mode === 'scheduled') { data.date = edit.schedule.date; data.slot = edit.schedule.slot; }
  }
  put(data, 'customerNote', edit.note.trim());
  if (single) data.quantity = edit.quantity;
  return { kind: request.kind, data };
}

export const errorStatus = (error: unknown): number => Number((error as { response?: { status?: number } })?.response?.status) || 0;
export function errorCode(error: unknown): string {
  const data = (error as { response?: { data?: { error?: { code?: unknown }; code?: unknown } } })?.response?.data;
  return String(data?.error?.code ?? data?.code ?? '');
}
