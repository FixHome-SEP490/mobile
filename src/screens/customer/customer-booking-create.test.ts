import type { BookingItem } from '../../api/bookings.api';
import {
  addressReadyForBooking,
  appendBookingDescriptionSuggestion,
  classifyBookingCreatePostError,
  findCreatedBookingEvidence,
  getBookingDescriptionSuggestions,
  hasBookingDescriptionSuggestion,
  isPendingVisitLimitError,
  isServiceAreaPausedError,
  SERVICE_AREA_PAUSED_FALLBACK,
  serviceAreaPausedMessage,
  PENDING_VISIT_LIMIT_FALLBACK,
  pendingVisitLimitMessage,
  toggleBookingDescriptionSuggestion,
  type BookingCreationAttempt,
} from './customer-booking-create';

const attempt: BookingCreationAttempt = {
  ownerUserId: 'customer-a',
  serviceId: '11111111-1111-4111-8111-111111111111',
  addressId: '22222222-2222-4222-8222-222222222222',
  description: 'Máy lạnh chảy nước',
  preferredStartAt: '2026-09-26T02:00:00.000Z',
  preferredEndAt: '2026-09-26T04:00:00.000Z',
  baselineIds: ['old-booking'],
};

function booking(overrides: Partial<BookingItem> = {}): BookingItem {
  return {
    id: 'new-booking',
    customerId: 'customer-a',
    serviceId: attempt.serviceId,
    addressId: attempt.addressId,
    description: attempt.description,
    preferredAt: attempt.preferredStartAt,
    preferredStartAt: attempt.preferredStartAt,
    preferredEndAt: attempt.preferredEndAt,
    urgency: 'NORMAL',
    status: 'SUBMITTED',
    createdAt: '2026-09-25T03:00:00.000Z',
    ...overrides,
  };
}

describe('customer booking create safety helpers', () => {
  it.each([
    ['VE_SINH_DIEU_HOA_1HP', ['Bụi bám dàn lạnh', 'Mùi hôi ẩm mốc', 'Luồng gió yếu', 'Lâu chưa vệ sinh']],
    ['VE_SINH_DIEU_HOA', ['Bụi bám dàn lạnh', 'Mùi hôi ẩm mốc', 'Luồng gió yếu', 'Lâu chưa vệ sinh']],
    ['SUA_DIEU_HOA_2HP', ['Máy không mát / kém lạnh', 'Chảy nước dàn lạnh', 'Kêu to / rung lắc mạnh', 'Mùi hôi ẩm mốc', 'Không nhận điều khiển', 'Bám tuyết ống đồng']],
    ['SUA_RO_RI_NUOC', ['Rò rỉ lavabo / bồn rửa', 'Rò rỉ đường ống nước', 'Rò nước tại van / vòi', 'Tường / sàn bị thấm nước']],
    ['LAP_TV_GIA_TREO', ['Đã có giá treo TV', 'Lắp trên tường bê tông', 'Lắp trên tường gạch', 'Lắp trên tường thạch cao']],
  ])('offers symptoms appropriate to service %s', (code, expected) => {
    expect(getBookingDescriptionSuggestions(code)).toEqual(expected);
  });

  it.each([
    ['Điện lạnh', 'Máy không mát / kém lạnh'],
    ['Điều hòa', 'Máy không mát / kém lạnh'],
    ['Điện nước', 'Rò rỉ lavabo / bồn rửa'],
    ['Bếp', 'Bếp từ báo lỗi không nóng'],
    ['Cửa / Khóa', 'Khóa vân tay không nhận'],
    ['Khác', 'Thiết bị không lên nguồn'],
  ])('falls back to Web symptoms for category %s', (category, firstSymptom) => {
    expect(getBookingDescriptionSuggestions('UNKNOWN', category)[0]).toBe(firstSymptom);
  });

  it('#445(1) a fridge or washer in the "Điện lạnh" category never gets air-conditioner symptoms', () => {
    for (const code of ['SUA_TU_LANH', 'FR-01']) {
      const list = getBookingDescriptionSuggestions(code, 'Điện lạnh');
      expect(list[0]).toBe('Tủ không lạnh / kém lạnh');
      expect(list).not.toContain('Chảy nước dàn lạnh');
      expect(list).not.toContain('Bám tuyết ống đồng');
    }
    expect(getBookingDescriptionSuggestions('WM-01', 'Điện lạnh')[0]).toBe('Máy không vắt / vắt yếu');
    expect(getBookingDescriptionSuggestions('SUA_MAY_GIAT', 'Điện lạnh')).not.toContain('Máy không mát / kém lạnh');
    expect(getBookingDescriptionSuggestions('UNKNOWN', 'Tủ lạnh')[0]).toBe('Tủ không lạnh / kém lạnh');
    expect(getBookingDescriptionSuggestions('SUA_DIEU_HOA', 'Điện lạnh')[0]).toBe('Máy không mát / kém lạnh');
  });

  it('prioritizes a known service over category and uses defaults without catalog metadata', () => {

    expect(getBookingDescriptionSuggestions(' lap_tv_gia_treo ', 'Điện lạnh')[0]).toBe('Đã có giá treo TV');
    expect(getBookingDescriptionSuggestions()).toEqual([
      'Thiết bị không lên nguồn', 'Phát ra tiếng ồn lạ', 'Cần bảo dưỡng vệ sinh', 'Hỏng linh kiện / cần thay mới',
    ]);
  });

  it('adds exact literal text and removes it on a second tap, preserving custom/AI text', () => {
    const custom = 'AI gợi ý: kiểm tra máy, chưa rõ lỗi.\n  Ghi chú riêng  ';
    const added = toggleBookingDescriptionSuggestion(custom, 'Mùi hôi ẩm mốc');
    expect(added).toBe(`${custom}\nMùi hôi ẩm mốc`);
    expect(hasBookingDescriptionSuggestion(added, 'Mùi hôi ẩm mốc')).toBe(true);
    expect(toggleBookingDescriptionSuggestion(added, 'Mùi hôi ẩm mốc')).toBe(custom);
    expect(toggleBookingDescriptionSuggestion('', 'Mùi hôi ẩm mốc')).toBe('Mùi hôi ẩm mốc');
    expect(toggleBookingDescriptionSuggestion('Mùi hôi ẩm mốc', 'Mùi hôi ẩm mốc')).toBe('');
  });

  it('does not duplicate case-insensitive comma/newline symptoms and removes only exact parts', () => {
    const description = 'Máy KHÔNG MÁT / KÉM LẠNH, Ghi chú riêng\nMùi hôi ẩm mốc';
    expect(appendBookingDescriptionSuggestion(description, 'Máy không mát / kém lạnh')).toBe(description);
    expect(toggleBookingDescriptionSuggestion(description, 'Máy không mát / kém lạnh')).toBe('Ghi chú riêng\nMùi hôi ẩm mốc');
    const custom = 'Không có Mùi hôi ẩm mốc hôm nay';
    expect(hasBookingDescriptionSuggestion(custom, 'Mùi hôi ẩm mốc')).toBe(false);
    expect(toggleBookingDescriptionSuggestion(custom, 'Mùi hôi ẩm mốc')).toBe(`${custom}\nMùi hôi ẩm mốc`);
    expect(toggleBookingDescriptionSuggestion('Riêng, mùi hôi ẩm mốc, Cuối', 'Mùi hôi ẩm mốc')).toBe('Riêng, Cuối');
    expect(toggleBookingDescriptionSuggestion('Riêng\nMùi hôi ẩm mốc\nmùi hôi ẩm mốc', 'Mùi hôi ẩm mốc')).toBe('Riêng');
  });

  it('keeps additions idempotent and never truncates custom text or a chip at 5000 characters', () => {
    expect(appendBookingDescriptionSuggestion('Mùi hôi ẩm mốc', 'MÙI HÔI ẨM MỐC')).toBe('Mùi hôi ẩm mốc');
    expect(appendBookingDescriptionSuggestion('Riêng\n', 'Mùi hôi ẩm mốc')).toBe('Riêng\n\nMùi hôi ẩm mốc');
    expect(toggleBookingDescriptionSuggestion(
      appendBookingDescriptionSuggestion('Riêng\n', 'Mùi hôi ẩm mốc'), 'Mùi hôi ẩm mốc',
    )).toBe('Riêng\n');
    const full = 'x'.repeat(5000);
    expect(toggleBookingDescriptionSuggestion(full, 'Mùi hôi ẩm mốc')).toBe(full);
    const fits = 'x'.repeat(4996);
    expect(appendBookingDescriptionSuggestion(fits, 'Bụi')).toBe(`${fits}\nBụi`);
    expect(appendBookingDescriptionSuggestion(`${fits}x`, 'Bụi')).toBe(`${fits}x`);
    expect(appendBookingDescriptionSuggestion('Riêng', '')).toBe('Riêng');
    expect(toggleBookingDescriptionSuggestion(`${fits}\nBụi`, 'Bụi')).toBe(fits);
  });

  it.each([
    [400, 'definitive'],
    [401, 'definitive'],
    [403, 'definitive'],
    [404, 'definitive'],
    [422, 'definitive'],
    [409, 'ambiguous'],
    [500, 'ambiguous'],
    [503, 'ambiguous'],
  ] as const)('classifies HTTP %s as %s', (status, expected) => {
    expect(classifyBookingCreatePostError({ response: { status } })).toBe(expected);
  });

  it('keeps timeout/offline/unknown failures ambiguous', () => {
    expect(classifyBookingCreatePostError({ code: 'ECONNABORTED' })).toBe(
      'ambiguous',
    );
    expect(classifyBookingCreatePostError(new Error('offline'))).toBe(
      'ambiguous',
    );
  });

  it('requires finite in-range coordinates for a saved repair address', () => {
    expect(addressReadyForBooking({ lat: 10.7769, lng: 106.7009 })).toBe(true);
    expect(addressReadyForBooking({ lat: 0, lng: 0 })).toBe(true);
    expect(addressReadyForBooking({ lat: Number.NaN, lng: 106 })).toBe(false);
    expect(addressReadyForBooking({ lat: 91, lng: 106 })).toBe(false);
    expect(
      addressReadyForBooking({ lat: null as unknown as number, lng: 106 }),
    ).toBe(false);
  });

  it('does not correlate a unique matching row created by another device with this attempt', () => {
    expect(findCreatedBookingEvidence(attempt, [booking()])).toBeNull();
  });

  it('does not treat a baseline booking as new evidence', () => {
    expect(
      findCreatedBookingEvidence(attempt, [booking({ id: 'old-booking' })]),
    ).toBeNull();
  });

  it('keeps the lock when no pre-POST baseline was captured', () => {
    expect(
      findCreatedBookingEvidence({ ...attempt, baselineIds: null }, [booking()]),
    ).toBeNull();
  });

  it.each([
    ['owner', { customerId: 'different-customer' }],
    ['service', { serviceId: 'different-service' }],
    ['address', { addressId: 'different-address' }],
    ['description', { description: 'Khác' }],
    ['start', { preferredStartAt: '2026-09-26T03:00:00.000Z' }],
    ['end', { preferredEndAt: '2026-09-26T05:00:00.000Z' }],
  ])('rejects a %s mismatch during reconciliation', (_label, overrides) => {
    expect(
      findCreatedBookingEvidence(attempt, [booking(overrides)]),
    ).toBeNull();
  });

  it('keeps the lock when multiple exact new rows make the outcome non-unique', () => {
    expect(
      findCreatedBookingEvidence(attempt, [
        booking({ id: 'new-1' }),
        booking({ id: 'new-2' }),
      ]),
    ).toBeNull();
  });
});

describe('description suggestions for Catalog V2 service codes', () => {
  it('gives the same suggestions as the older codes they replace', () => {
    expect(getBookingDescriptionSuggestions('AC-02')).toEqual(getBookingDescriptionSuggestions('VE_SINH_DIEU_HOA_1HP'));
    expect(getBookingDescriptionSuggestions('AC-01')).toEqual(getBookingDescriptionSuggestions('SUA_DIEU_HOA'));
    expect(getBookingDescriptionSuggestions('PI-01')).toEqual(getBookingDescriptionSuggestions('SUA_RO_RI_NUOC'));
    expect(getBookingDescriptionSuggestions('TV-01')).toEqual(getBookingDescriptionSuggestions('LAP_TV_GIA_TREO'));
  });
});

describe('pending visit limit error', () => {
  const limit = (data: unknown, status = 409) => ({ response: { status, data } });
  it('is recognised only for a 409 with the exact code', () => {
    expect(isPendingVisitLimitError(limit({ error: { code: 'PENDING_VISIT_LIMIT_REACHED' } }))).toBe(true);
    expect(isPendingVisitLimitError(limit({ code: 'PENDING_VISIT_LIMIT_REACHED' }))).toBe(true);
    expect(isPendingVisitLimitError(limit({ error: { code: 'PENDING_VISIT_LIMIT_REACHED' } }, 400))).toBe(false);
    expect(isPendingVisitLimitError(new Error('timeout'))).toBe(false);
  });
  it('keeps the server wording and falls back to the web one', () => {
    expect(pendingVisitLimitMessage(limit({ error: { message: ' Hai lượt đang chờ. ' } }))).toBe('Hai lượt đang chờ.');
    expect(pendingVisitLimitMessage(limit({}))).toBe(PENDING_VISIT_LIMIT_FALLBACK);
  });
});

describe('FINAL F05 paused service area', () => {
  const refusal = (status: number, code: string, message?: string) => ({ response: { status, data: { error: { code, message } } } });
  it('recognises the refusal by status and code only, and is a definitive pre-commit refusal', () => {
    expect(isServiceAreaPausedError(refusal(422, 'SERVICE_AREA_PAUSED'))).toBe(true);
    expect(isServiceAreaPausedError(refusal(409, 'SERVICE_AREA_PAUSED'))).toBe(false);
    expect(isServiceAreaPausedError(refusal(422, 'VALIDATION_FAILED'))).toBe(false);
    expect(classifyBookingCreatePostError(refusal(422, 'SERVICE_AREA_PAUSED'))).toBe('definitive');
  });
  it("shows the server's wording, or the same sentence as web when none came", () => {
    expect(serviceAreaPausedMessage(refusal(422, 'SERVICE_AREA_PAUSED', ' Vùng tạm dừng. '))).toBe('Vùng tạm dừng.');
    expect(serviceAreaPausedMessage(refusal(422, 'SERVICE_AREA_PAUSED'))).toBe(SERVICE_AREA_PAUSED_FALLBACK);
  });
});
