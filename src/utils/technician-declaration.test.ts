import { experienceError, experienceLevel } from './technician-declaration';
import { ratingSummary, ratingValue } from './rating';
import { validateDob } from '../screens/technician/technician-onboarding';

jest.mock('../api/technician-onboarding.api', () => ({ technicianOnboardingApi: { getStatus: jest.fn() } }));
it.each([[0, 'Cơ bản'], [1, 'Có kinh nghiệm'], [3, 'Giàu kinh nghiệm'], [7, 'Kinh nghiệm lâu năm']])('maps %s years consistently with web', (years, label) => expect(experienceLevel(Number(years))).toBe(label));
it('validates limits, missing trusted dates, integers and Vietnam birthdays', () => {
  expect(experienceError(7, 7)).toBe('');
  for (const n of [8, 40, -1, 0.5, NaN]) expect(experienceError(n, 7)).not.toBe('');
  expect(experienceError(0, null)).not.toBe('');
  expect(validateDob('15/06/2008', new Date('2026-06-14T17:00:00Z'))).toBe('');
  expect(validateDob('15/06/2008', new Date('2026-06-14T16:59:59Z'))).not.toBe('');
});
it('requires an explicit initial score and replaces it with the first real review', () => {
  expect(ratingValue(0, 0)).toBeNull();
  expect(ratingSummary(0, 0, 5)).toBe('5,0/5 · 0 lượt đánh giá · Thợ mới · Điểm khởi tạo');
  expect(ratingValue(4, 1, 5)).toBe(4);
  expect(ratingSummary(4.5, 2, 5)).not.toContain('Thợ mới');
});
