import type { TechnicianScheduleSlot, TechnicianTimeOff } from '../../api/technician-profile.api';
import { isClearRejection } from '../../features/order-flow/technician/command-errors';
import { parseVnDateInput } from '../../utils/format';

export function replaceDaySchedule(slots: TechnicianScheduleSlot[], day: number, intervals: { startTime: string; endTime: string }[]): TechnicianScheduleSlot[] {
  return [...slots.filter(slot => slot.dayOfWeek !== day), ...intervals.map(slot => ({ ...slot, dayOfWeek: day }))];
}

export function validateSchedule(slots: TechnicianScheduleSlot[]): string {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const slot of slots) {
    if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6 || !time.test(slot.startTime) || !time.test(slot.endTime) || slot.endTime <= slot.startTime) return 'Nhập giờ theo HH:mm, giờ kết thúc phải sau giờ bắt đầu.';
  }
  for (let day = 0; day < 7; day++) {
    const intervals = slots.filter(slot => slot.dayOfWeek === day).sort((a, b) => a.startTime.localeCompare(b.startTime));
    if (intervals.some((slot, index) => index > 0 && slot.startTime < intervals[index - 1].endTime)) return 'Các khung giờ trong cùng ngày không được trùng nhau.';
  }
  return '';
}

export function timeOffPayload(startText: string, endText: string, reason: string) {
  const start = parseVnDateInput(startText);
  const end = parseVnDateInput(endText);
  if (!start || !end || end < start) return null;
  // #417: whole Vietnam days, with the offset: a bare "T00:00:00" is read in the server's own time zone (UTC), 7 hours off.
  return { startAt: `${start}T00:00:00+07:00`, endAt: `${end}T23:59:59+07:00`, reason: reason.trim() || undefined };

}

interface TimeOffApi {
  createTimeOff: (data: { startAt: string; endAt: string; reason?: string }) => Promise<TechnicianTimeOff>;
  deleteTimeOff: (id: string) => Promise<void>;
  getMyTimeOff: () => Promise<TechnicianTimeOff[]>;
}
const sameInstant = (a: string, b: string) => Date.parse(a) === Date.parse(b);
const statusOf = (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status;

/**
 * Adds a time off and returns the new list. Backend has no duplicate guard, so after an unclear failure (no answer,
 * timeout, 5xx) the list is read back first: a row with the same days that was not there before means the first send
 * went through, and a retry would have added a second one. A clear refusal (4xx) is thrown as is.
 */
export async function createTimeOffChecked(api: TimeOffApi, payload: { startAt: string; endAt: string; reason?: string }, current: TechnicianTimeOff[]): Promise<TechnicianTimeOff[]> {
  try {
    const saved = await api.createTimeOff(payload);
    return [...current.filter((item) => item.id !== saved.id), saved];
  } catch (err) {
    if (isClearRejection(err)) throw err;
    const known = new Set(current.map((item) => item.id));
    const list = await api.getMyTimeOff().catch(() => null);
    if (list?.some((item) => !known.has(item.id) && sameInstant(item.startAt, payload.startAt) && sameInstant(item.endAt, payload.endAt))) return list;
    throw err;
  }
}

/**
 * Deletes a time off and returns the new list. A retry after a lost answer gets 404 because the first delete went through:
 * that is success, not an error. After an unclear failure the list is read back to see whether the row is gone.
 */
export async function deleteTimeOffChecked(api: TimeOffApi, id: string, current: TechnicianTimeOff[]): Promise<TechnicianTimeOff[]> {
  try {
    await api.deleteTimeOff(id);
    return current.filter((item) => item.id !== id);
  } catch (err) {
    if (statusOf(err) === 404) return current.filter((item) => item.id !== id);
    if (isClearRejection(err)) throw err;
    const list = await api.getMyTimeOff().catch(() => null);
    if (list && !list.some((item) => item.id === id)) return list;
    throw err;
  }
}
