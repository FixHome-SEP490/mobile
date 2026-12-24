import type { AssistedDraft, AssistedQuote, AssistedQuoteLine } from '../../api/assisted-booking-drafts.api';
import { SLOT_LABELS, type BookingSlot } from '../../utils/booking-session';
import { formatVnd } from '../../utils/format';
import { vnDateTimeString } from '../../utils/vn-time';

/** D2 wording, shared by the card in the support case and the confirmation screen (same title as the web). */
export const ASSISTED_DRAFT_TITLE = 'Đề xuất đặt dịch vụ từ FixHome';

const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const SESSION: Record<BookingSlot, string> = { morning: 'Buổi sáng', afternoon: 'Buổi chiều', evening: 'Buổi tối' };

/** "Thứ 6, 26/12/2026 · Buổi sáng (8:00 - 12:00)" from the calendar date and slot the server stores. */
export function assistedScheduleText(schedule: AssistedDraft['schedule']): string {
  const match = schedule.date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(schedule.date) : null;
  const day = match ? `${WEEKDAYS[new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])).getUTCDay()]}, ${match[3]}/${match[2]}/${match[1]}` : 'Chưa có ngày';
  const slot = schedule.slot as BookingSlot | null;
  const session = slot && SESSION[slot] ? `${SESSION[slot]} (${SLOT_LABELS[slot]})` : 'Chưa có buổi';
  return `${day} · ${session}`;
}

/** One quote line: quantity × unit price, or "báo giá sau khi kiểm tra" when the server has no price yet. */
export function assistedLineText(line: AssistedQuoteLine): string {
  if (line.unitPriceVnd === null) return `${line.quantity} × báo giá sau khi kiểm tra`;
  return `${line.quantity} × ${formatVnd(line.unitPriceVnd)}`;
}

export const assistedStatusText: Record<AssistedDraft['status'], string> = {
  PENDING: 'Đang chờ bạn xác nhận',
  ACCEPTED: 'Bạn đã xác nhận, yêu cầu đặt lịch đã được tạo.',
  DECLINED: 'Bạn đã từ chối đề xuất này.',
  WITHDRAWN: 'FixHome đã rút lại đề xuất này.',
  EXPIRED: 'Đề xuất đã hết hạn. Nhắn FixHome nếu bạn vẫn muốn đặt lịch.',
  INVALIDATED: 'Đề xuất không còn hiệu lực. Nhắn FixHome nếu bạn vẫn muốn đặt lịch.',
};

export function assistedExpiryText(draft: Pick<AssistedDraft, 'expiresAt'>): string | null {
  return draft.expiresAt ? `Hết hạn lúc ${vnDateTimeString(draft.expiresAt)}` : null;
}

/** Why accepting may not go through right now, from the server's availability; null when nothing is known to block. */
export function assistedBlockText(draft: Pick<AssistedDraft, 'availability' | 'quoteChanged' | 'currentQuote'>): string | null {
  const a = draft.availability;
  if (a?.customerSuspended) return 'Tài khoản của bạn đang tạm khóa đặt lịch nên chưa xác nhận được.';
  if (a?.areaPaused) return 'Khu vực của địa chỉ này đang tạm dừng nhận lịch.';
  if (a && !a.slotValid) return 'Buổi hẹn này không còn đặt được. Nhắn FixHome để chọn buổi khác.';
  if (a && !a.pendingVisitQuotaOk) return 'Bạn đang có đủ số lịch chờ cho phép. Hãy hoàn tất hoặc hủy bớt rồi xác nhận.';
  if (draft.quoteChanged && draft.currentQuote) return 'Giá đã thay đổi so với lúc FixHome gửi. Xem giá mới trước khi xác nhận.';
  return null;
}

/** Lines whose price differs between two quotes (by service and variant), for the "Giá đã thay đổi" box. */
export function changedQuoteLines(before: AssistedQuote | null, after: AssistedQuote): { name: string; from: string; to: string }[] {
  const key = (l: AssistedQuoteLine) => `${l.serviceId}|${l.variantCode ?? ''}`;
  const old = new Map((before?.lines ?? []).map((l) => [key(l), l]));
  return after.lines.flatMap((line) => {
    const prev = old.get(key(line));
    const from = prev ? assistedLineText(prev) : 'chưa có';
    const to = assistedLineText(line);
    return from === to ? [] : [{ name: line.serviceName, from, to }];
  });
}
