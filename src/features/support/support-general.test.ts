import { createFailure, generalCategoriesFor, supportMessageError, supportMessageLength, supportStatusLabel, supportThreadTitle, threadsLoadError } from './support-general';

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

describe('447(1): the message is checked like the server', () => {
  it('blocks emoji or symbol-only text with a clear reason', () => {
    expect(supportMessageError('😀😀😀😀😀😀')).toBe('Mô tả cần có chữ hoặc số, không chỉ emoji hay ký hiệu.');
    expect(supportMessageError('!!!!!!!!!!!!')).toBe('Mô tả cần có chữ hoặc số, không chỉ emoji hay ký hiệu.');
    expect(supportMessageError('Lỗi ví 😀😀😀😀')).toBeNull();
  });
  it('counts characters, not UTF-16 units: six emoji are six characters', () => {
    expect(supportMessageLength('  😀😀😀😀😀😀  ')).toBe(6);
    expect(supportMessageError('a😀😀😀😀😀😀😀😀')).toBe('Mô tả ít nhất 10 ký tự.');
  });
  it('shows the server reason on a 400 instead of the generic sentence', () => {
    const refused = { response: { status: 400, data: { error: { message: 'Nội dung cần có chữ hoặc số.' } } } };
    expect(createFailure(refused, 'general').message).toBe('Nội dung cần có chữ hoặc số.');
    expect(createFailure({ response: { status: 400, data: { error: { message: 'message must contain a letter' } } } }, 'general').message)
      .toBe('Thông tin chưa hợp lệ. Vui lòng kiểm tra lại nội dung.');
  });
});

it('SM-03: a disputed additional cost is named as such; a disputed quotation keeps its name', () => {
  const row = { scope: 'ORDER' as const, category: null, caseType: 'quote_dispute' as const, orderCode: 'FH-1', serviceOrderId: 'abc' };
  expect(supportThreadTitle({ ...row, target: { type: 'ADDITIONAL_COST', id: 'c1' } })).toBe('Đơn #FH-1 · Chi phí phát sinh');
  expect(supportThreadTitle({ ...row, target: { type: 'INITIAL_QUOTATION', id: 'q1' } })).toBe('Đơn #FH-1 · Tranh chấp báo giá');
  expect(supportThreadTitle(row)).toBe('Đơn #FH-1 · Tranh chấp báo giá');
});
