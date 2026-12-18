import { DELAY_CHOICES, delayNoticeState, delayReasonText, delayWaitingText, VISIT_DELAY_CHOICES } from './delay-notice';

const order = (status: string, delayNotice: object | null | undefined) => ({ status, delayNotice }) as never;
const notice = (decision: string | null) => ({ minutes: 60, noticedAt: '2026-10-31T03:00:00Z', decision, reasonCode: 'new_fault_found' });

describe('customer delay notice', () => {
  it('asks the customer while the order still waits for the technician and nobody answered', () => {
    expect(delayNoticeState(order('ACCEPTED', notice(null)))).toEqual({ kind: 'ask', minutes: 60, reason: 'phát sinh lỗi thêm' });
    expect(delayNoticeState(order('EN_ROUTE', notice(null)))?.kind).toBe('ask');
  });

  it('shows only a reminder after "wait" and nothing after switch or cancel (the order itself changed)', () => {
    expect(delayNoticeState(order('ACCEPTED', notice('wait')))).toEqual({ kind: 'waiting', minutes: 60, waitUntil: null });
    expect(delayNoticeState(order('ACCEPTED', notice('switch')))).toBeNull();
    expect(delayNoticeState(order('CANCELLED', notice('cancel')))).toBeNull();
  });

  it('shows nothing without a notice or once the technician is working', () => {
    expect(delayNoticeState(order('ACCEPTED', null))).toBeNull();
    expect(delayNoticeState(order('ACCEPTED', undefined))).toBeNull();
    expect(delayNoticeState(order('UNDER_REPAIR', notice(null)))).toBeNull();
    expect(delayNoticeState({ status: 'EN_ROUTE', delayNotice: notice(null), arrivalVerified: true } as never)).toBeNull();
  });

  it('names the agreed time, says when it has passed, and falls back to the minutes without one', () => {
    const waitUntil = '2026-10-31T03:30:00Z';
    expect(delayWaitingText({ minutes: 60, waitUntil }, Date.parse('2026-10-31T03:00:00Z'))).toEqual({ text: 'Bạn đã đồng ý đợi đến 10:30.', overdue: false });
    const late = delayWaitingText({ minutes: 60, waitUntil }, Date.parse('2026-10-31T03:30:00Z'));
    expect(late.overdue).toBe(true);
    expect(late.text).toContain('Đã quá giờ kỹ thuật viên báo (10:30)');
    expect(delayWaitingText({ minutes: 60, waitUntil: null })).toEqual({ text: expect.stringContaining('60 phút'), overdue: false });
  });

  it('a visit is waited for or cancelled as a whole, never given another technician for one device', () => {
    expect(VISIT_DELAY_CHOICES.map((c) => c.decision)).toEqual(['wait', 'cancel']);
    expect(VISIT_DELAY_CHOICES[1].confirmText).toContain('Tất cả thiết bị');
  });

  it('names the reason, and falls back for one it does not know', () => {
    expect(delayReasonText('waiting_parts')).toBe('chờ linh kiện');
    expect(delayReasonText(null)).toBe('lý do khác');
    expect(delayReasonText('whatever' as never)).toBe('lý do khác');
  });

  it('asks twice before the two choices that end the technician or the order, never for waiting', () => {
    const by = Object.fromEntries(DELAY_CHOICES.map((c) => [c.decision, c]));
    expect(by.wait.confirmText).toBeNull();
    expect(by.switch.confirmText).toContain('giá và lịch hẹn giữ nguyên');
    expect(by.cancel.confirmText).toContain('không mất phí');
  });
});
