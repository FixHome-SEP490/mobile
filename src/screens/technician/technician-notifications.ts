// Pure view logic for the technician Notifications tab.
import type { NotificationItem } from '../../api/notifications.api';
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

/** PART_REQUEST_READY references a part request; its order comes from the request. */
export async function resolveTechnicianNotificationOrderId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
  getPartRequest: (id: string) => Promise<{ serviceOrderId: string }>,
): Promise<string | null> {
  if (item.referenceType?.trim().toUpperCase() !== 'PART_REQUEST') return technicianNotificationOrderId(item);
  const id = item.referenceId?.trim() ?? '';
  if (!UUID.test(id)) return null;
  const orderId = (await getPartRequest(id)).serviceOrderId?.trim() ?? '';
  return UUID.test(orderId) ? orderId : null;
}

/**
 * The order a notification points at (e.g. ORDER_DEPARTURE_WARNING), or null.
 * Only a real SERVICE_ORDER reference opens a screen; nothing is guessed.
 */
export function technicianNotificationOrderId(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
): string | null {
  if (item.referenceType?.trim().toUpperCase() !== 'SERVICE_ORDER') return null;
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
