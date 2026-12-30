// Pure view logic for the technician Notifications tab.
import type { NotificationItem } from '../../api/notifications.api';
import type { VisitCheckout } from '../../api/visit-groups.api';
import { isSameVnDay, vnParts, vnTimeString } from '../../utils/vn-time';

export type NotificationSection = { key: 'today' | 'earlier'; title: string; data: NotificationItem[] };

const isToday = (iso: string | undefined, now: number) =>
  !!iso && Number.isFinite(Date.parse(iso)) && isSameVnDay(iso, now);

const pad = (n: number) => String(n).padStart(2, '0');

/** "Hôm nay" / "Trước đó" by Asia/Ho_Chi_Minh calendar day; order within a group is preserved. */
export function groupNotificationsByDay(items: NotificationItem[], now: number): NotificationSection[] {
  const today = items.filter((i) => isToday(i.createdAt, now));
  const earlier = items.filter((i) => !isToday(i.createdAt, now));
  const sections: NotificationSection[] = [];
  if (today.length) sections.push({ key: 'today', title: 'Hôm nay', data: today });
  if (earlier.length) sections.push({ key: 'earlier', title: 'Trước đó', data: earlier });
  return sections;
}

/** `HH:mm` for today, otherwise `dd/MM` (year only when it differs). */
export function formatNotificationTime(iso: string, now: number): string {
  if (isToday(iso, now)) return vnTimeString(iso, { hour: '2-digit', minute: '2-digit' });
  const p = vnParts(iso);
  const day = `${pad(p.day)}/${pad(p.month)}`;
  return p.year === vnParts(now).year ? day : `${day}/${p.year}`;
}

/** Append a fetched page without duplicating items the list already has (ids are optional). */
export function mergeNotificationPage(current: NotificationItem[], page: NotificationItem[]): NotificationItem[] {
  const seen = new Set(current.map((i) => i.id).filter(Boolean));
  return [...current, ...page.filter((i) => !i.id || !seen.has(i.id))];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/**
 * The order a notification points at (e.g. ORDER_DEPARTURE_WARNING), or null.
 * Only a real SERVICE_ORDER reference opens a screen; nothing is guessed. Cash notices of a single order
 * (CASH_INTENT_CREATED / CASH_INTENT_CANCELLED) carry the order id as a SOLO reference (bug 448).
 */
export function technicianNotificationOrderId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
): string | null {
  const kind = item.referenceType?.trim().toUpperCase();
  if (kind !== 'SERVICE_ORDER' && kind !== 'SOLO') return null;
  const id = item.referenceId?.trim() ?? '';
  return UUID.test(id) ? id : null;
}

/**
 * The support case a notification points at (manager decisions, chat messages `SUPPORT_CHAT_MESSAGE`), or null.
 * The screen reads the case first and opens it inside its order; nothing is guessed from the text.
 */
export function technicianNotificationSupportCaseId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
): string | null {
  if (item.referenceType?.trim().toUpperCase() !== 'SUPPORT_CASE') return null;
  const id = item.referenceId?.trim() ?? '';
  return UUID.test(id) ? id : null;
}

/**
 * The multi-device visit a notification points at (cash notices of a visit, guarantee outcomes), or null. The id names
 * the visit, never an order: `technicianVisitDevice` finds the order to open from the visit the server returns.
 */
export function technicianNotificationVisitId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
): string | null {
  if (item.referenceType?.trim().toUpperCase() !== 'VISIT_GROUP') return null;
  const id = item.referenceId?.trim() ?? '';
  return UUID.test(id) ? id : null;
}

/**
 * Which device of a visit opens: the one last worked on or any still open, then a repaired one (it carries the bill),
 * then the one whose inspection fee is due, then the first with an order. Null when no device has an order.
 */
export function technicianVisitDevice(
  visit: Pick<VisitCheckout, 'devices' | 'inspectionFee'>,
  remembered?: string,
): { orderIds: string[]; orderId: string } | null {
  const devices = visit.devices.filter((d) => !!d.serviceOrderId);
  const pick = devices.find((d) => d.state === 'open' && d.serviceOrderId === remembered)
    ?? devices.find((d) => d.state === 'open')
    ?? devices.find((d) => d.state === 'succeeded')
    ?? devices.find((d) => d.serviceOrderId === visit.inspectionFee?.serviceOrderId)
    ?? devices[0];
  return pick ? { orderIds: devices.map((d) => d.serviceOrderId!), orderId: pick.serviceOrderId! } : null;
}

/** The warranty claim a notification is about (reference WARRANTY_CLAIM), or null. An order id is never used as a claim id. */
export function technicianNotificationClaimId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
): string | null {
  if (item.referenceType?.trim().toUpperCase() !== 'WARRANTY_CLAIM') return null;
  const id = item.referenceId?.trim() ?? '';
  return UUID.test(id) ? id : null;
}

/**
 * A new invitation (`BOOKING_INVITATION`, reference BOOKING) has no order yet, so it opens the Invitations tab,
 * as the web bell does. A notification that names a real order still opens that order first.
 */
export function technicianNotificationOpensInvitations(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType' | 'type'>,
): boolean {
  const type = String(item.type ?? '').trim().toUpperCase();
  if (type === 'WARRANTY_CLAIM_SUBMITTED') return true;
  if (technicianNotificationOrderId(item)) return false;
  const referenceType = item.referenceType?.trim().toUpperCase() ?? '';
  return referenceType === 'BOOKING' || type.includes('INVITATION');
}

/** The chat a missed call (`CALL_MISSED`, reference `conversation`) came from, or null. */
export function technicianNotificationConversationId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
): string | null {
  if (item.referenceType?.trim().toUpperCase() !== 'CONVERSATION') return null;
  const id = item.referenceId?.trim() ?? '';
  return UUID.test(id) ? id : null;
}

/** A new review of the technician (reference `review`): it is read on the reviews screen, which has no single-review page. */
export function technicianNotificationOpensReviews(item: Pick<NotificationItem, 'referenceType'>): boolean {
  return item.referenceType?.trim().toUpperCase() === 'REVIEW';
}

/** Notices about the technician's own wallet: a balance change, the first top-up, or a withdrawal. All are read on the wallet screen. */
const WALLET_REFERENCES = ['WALLET', 'WALLET_TRANSACTION', 'WITHDRAWAL_REQUEST'];
export function technicianNotificationOpensWallet(item: Pick<NotificationItem, 'referenceType'>): boolean {
  return WALLET_REFERENCES.includes(item.referenceType?.trim().toUpperCase() ?? '');
}
