import { cashAgreeWarning, cashDisputeReasonError } from './cash-confirmation-copy';

describe('cash confirmation checks (bug 418)', () => {
  it('warns when the agreed amount is 0 or differs from the declaration, not when it matches or is left empty', () => {
    expect(cashAgreeWarning(120000, 0)).toMatch(/0\s₫/);
    expect(cashAgreeWarning(120000, 100000)).toMatch(/120\.000\s₫/);
    expect(cashAgreeWarning(120000, 120000)).toBeNull();
    expect(cashAgreeWarning(120000, undefined)).toBeNull();
  });

  it('a reason needs words and at most 2000 characters', () => {
    expect(cashDisputeReasonError('  ')).toContain('Hãy nhập lý do');
    expect(cashDisputeReasonError('🙂🙂🙂🙂🙂')).toContain('chữ hoặc số');
    expect(cashDisputeReasonError('a'.repeat(2001))).toContain('2000');
    expect(cashDisputeReasonError('Tôi chỉ trả 100.000 ₫')).toBeNull();
  });
});
