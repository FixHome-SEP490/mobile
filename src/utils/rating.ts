// Điểm thật giữ nguyên. Chỉ hiện điểm khởi tạo khi backend gửi initialRating=5,
// luôn kèm 0 đánh giá và nhãn Thợ mới / Điểm khởi tạo tại nơi hiển thị.

export const NO_RATING_TEXT = 'Chưa có đánh giá';

const ratingFormat = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Số sao trung bình đáng tin để hiển thị, hoặc `null` khi chưa có đánh giá. */
export function ratingValue(averageRating: unknown, ratingCount: unknown, initialRating?: number | null): number | null {
  const count = Number(ratingCount);
  if (count === 0 && initialRating === 5) return 5;
  if (!Number.isInteger(count) || count <= 0) return null;
  if (averageRating === null || averageRating === undefined || averageRating === '') return null;
  const average = Number(averageRating);
  if (!Number.isFinite(average) || average < 0 || average > 5) return null;
  return average;
}

/** `4,5` — một chữ số thập phân, dấu phẩy theo `vi-VN`. */
export function formatRating(value: number): string {
  return ratingFormat.format(value);
}

/** `4,5/5 · 12 lượt đánh giá`, hoặc `Chưa có đánh giá`. */
export function ratingSummary(averageRating: unknown, ratingCount: unknown, initialRating?: number | null): string {
  const value = ratingValue(averageRating, ratingCount, initialRating);
  if (value === null) return NO_RATING_TEXT;
  if (Number(ratingCount) === 0 && initialRating === 5) return '5,0/5 · 0 lượt đánh giá · Thợ mới · Điểm khởi tạo';
  return `${formatRating(value)}/5 · ${Number(ratingCount)} lượt đánh giá`;
}
