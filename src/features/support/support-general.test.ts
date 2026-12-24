import { createFailure, generalCategoriesFor, supportMessageError, supportStatusLabel, supportThreadTitle, threadsLoadError } from './support-general';

const err = (status: number, code?: string) => ({ response: { status, data: code ? { success: false, error: { code } } : {} } });

describe('N01 support wording', () => {
  it('offers "Đặt dịch vụ" to customers only', () => {
    expect(generalCategoriesFor('customer')).toContain('booking_help');
    expect(generalCategoriesFor('technician')).not.toContain('booking_help');
  });

  it('checks the message length after trim (10–2000)', () => {
    expect(supportMessageError('   ngắn   ')).toBe('Mô tả ít nhất 10 ký tự.');
    expect(supportMessageError('x'.repeat(10))).toBeNull();
    expect(supportMessageError('x'.repeat(2001))).toBe('Mô tả tối đa 2000 ký tự.');
  });

  it('titles a row by scope; an appeal never shows the order', () => {
    expect(supportThreadTitle({ scope: 'GENERAL', category: 'wallet_payment', caseType: 'other', orderCode: null, serviceOrderId: null }))
      .toBe('Hỗ trợ chung · Tiền nạp / rút');
    expect(supportThreadTitle({ scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review', orderCode: 'FH-1', serviceOrderId: 'abc' }))
      .toBe('Khiếu nại sau hủy');
    expect(supportThreadTitle({ scope: 'ORDER', category: null, caseType: 'quality', orderCode: 'FH-123', serviceOrderId: 'abc' }))
      .toBe('Đơn #FH-123 · Chất lượng sửa chữa');
  });

  it('reads a closed general case as "Đã đóng" and keeps order wording', () => {
    expect(supportStatusLabel('rejected', 'GENERAL')).toBe('Đã đóng');
    expect(supportStatusLabel('rejected', 'ORDER')).toBe('Không được chấp nhận');
    expect(supportStatusLabel(null, 'GENERAL')).toBe('Trạng thái chưa xác định');
  });

  it('maps create errors: limit, reused content (blocked), 429 and unclear results (safe retry)', () => {
    expect(createFailure(err(409, 'SUPPORT_OPEN_CASE_LIMIT'), 'general').message).toContain('Bạn đang có 3 yêu cầu hỗ trợ chung chưa xong');
    expect(createFailure(err(409, 'SUPPORT_COMMAND_REUSED'), 'general')).toMatchObject({ blockContent: true });
    expect(createFailure(err(429), 'general')).toMatchObject({ safeRetry: true, message: 'Bạn gửi hơi nhanh. Đợi một chút rồi thử lại.' });
    expect(createFailure(new Error('Network Error'), 'general')).toMatchObject({ safeRetry: true });
    expect(createFailure(err(409, 'SUPPORT_ACTION_UNAVAILABLE'), 'appeal').message).toContain('chưa thể khiếu nại');
    expect(createFailure(err(404, 'OWNERSHIP_DENIED'), 'appeal').safeRetry).toBeUndefined();
    expect(threadsLoadError(err(429))).toContain('hơi nhanh');
  });
});
