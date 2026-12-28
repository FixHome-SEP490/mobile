import type { ToneName } from '../constants/theme';

export const REVIEW_COMMENT_MAX_LENGTH = 2000;

/**
 * Suggestion chips per star level, kept identical to Web `ReviewTechnicianModal.vue`
 * so reviews submitted from either Web or Mobile render consistently as `[Tag 1, Tag 2] ...`.
 */
export const REVIEW_SUGGESTION_CHIPS: Record<number, readonly string[]> = {
  5: [
    'Xuất sắc',
    'Rất nhiệt tình & tận tâm',
    'Đúng giờ & chuẩn hẹn',
    'Tay nghề chuyên môn cao',
    'Giá cả minh bạch',
    'Dọn dẹp sạch sẽ',
  ],
  4: [
    'Hài lòng với dịch vụ',
    'Thợ thân thiện lịch sự',
    'Xử lý nhanh nhẹn',
    'Kỹ năng chuyên môn tốt',
    'Chi phí hợp lý',
    'Đúng hẹn & gọn gàng',
  ],
  3: [
    'Chất lượng tạm ổn',
    'Cần cải thiện thời gian',
    'Chi phí hơi cao',
    'Đúng hẹn',
    'Cần tư vấn rõ hơn',
    'Thái độ phục vụ ổn',
  ],
  2: [
    'Đến muộn giờ hẹn',
    'Thao tác chưa cẩn thận',
    'Chưa dọn dẹp sạch sẽ',
    'Phát sinh thêm chi phí',
    'Cần nâng cao tay nghề',
    'Tư vấn chưa rõ ràng',
  ],
  1: [
    'Thái độ chưa tốt',
    'Tay nghề kém',
    'Chưa xử lý triệt để lỗi',
    'Trễ hẹn quá lâu',
    'Chi phí bất hợp lý',
    'Thiếu chuyên nghiệp',
  ],
};

export const REVIEW_RATING_META: Record<
  number,
  { text: string; shortLabel: string; tone: ToneName }
> = {
  5: { text: 'Xuất sắc — Rất hài lòng', shortLabel: 'Xuất sắc', tone: 'success' },
  4: { text: 'Hài lòng — Dịch vụ tốt', shortLabel: 'Hài lòng', tone: 'success' },
  3: { text: 'Bình thường — Tạm ổn', shortLabel: 'Tạm ổn', tone: 'warning' },
  2: { text: 'Chưa hài lòng', shortLabel: 'Chưa hài lòng', tone: 'warning' },
  1: { text: 'Rất không hài lòng', shortLabel: 'Không hài lòng', tone: 'danger' },
};

/** Customers can send `[tag1, tag2] free text`; split the tags from the text. */
export function parseReviewComment(raw?: string | null): { tags: string[]; text: string } {
  const value = (raw ?? '').trim();
  const match = /^\[(.*?)\]\s*([\s\S]*)$/.exec(value);
  if (!match) return { tags: [], text: value };
  return {
    tags: match[1]
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    text: match[2].trim(),
  };
}

/**
 * Format selected chips and free comment into the canonical Web/Mobile string. Never cut silently (C19): a text over
 * REVIEW_COMMENT_MAX_LENGTH is reported by `reviewCommentTooLongMessage` and not sent.
 */
export function formatReviewComment(tags: readonly string[], comment: string): string {
  const cleanTags = tags.map((t) => t.trim()).filter(Boolean);
  const trimmedComment = comment.trim();
  if (cleanTags.length === 0) {
    return trimmedComment;
  }
  const prefix = `[${cleanTags.join(', ')}]`;
  if (!trimmedComment) {
    return prefix;
  }
  return `${prefix} ${trimmedComment}`;
}

export const REVIEW_COMMENT_TOO_LONG = `Nhận xét kèm các nhãn đã chọn vượt ${REVIEW_COMMENT_MAX_LENGTH} ký tự. Hãy rút gọn hoặc bỏ bớt nhãn.`;

/** The sentence to show when the combined text is too long, or null when it fits. */
export function reviewCommentTooLongMessage(formatted: string): string | null {
  return formatted.length > REVIEW_COMMENT_MAX_LENGTH ? REVIEW_COMMENT_TOO_LONG : null;
}

/** Extract up to 2 uppercase initials from technician name for avatar fallback. */
export function technicianInitials(fullName?: string | null): string {
  const parts = (fullName ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'KT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}
