// SEP-184 (05/12/2026): the assistant's daily allowance and temporary pause never stop a booking.
import { AI_QUOTA_MESSAGE, AI_TOO_FAST_MESSAGE, failureReason } from './ai.api';
import { showsManualBooking } from '../screens/customer/ai-chat-logic';

const refused = (code: string, message?: string) => ({ response: { status: 429, data: { error: { code, message } } } });

describe('AI allowance refusals', () => {
  it('tells a used-up day or a pause apart from typing too fast', () => {
    expect(failureReason(refused('AI_DAILY_QUOTA'), false)).toBe('quota');
    expect(failureReason(refused('AI_TEMPORARILY_BLOCKED'), true)).toBe('quota');
    expect(failureReason(refused('TEMPORARILY_BLOCKED'), false)).toBe('quota');
    expect(failureReason(refused('RATE_LIMITED'), false)).toBe('rate_limited');
    expect(failureReason({ response: { status: 429 } }, false)).toBe('rate_limited');
  });

  it('offers manual booking when the assistant is paused, but not for a short wait', () => {
    expect(showsManualBooking({ status: 'unavailable', failureReason: 'quota' }, false)).toBe(true);
    expect(showsManualBooking({ status: 'unavailable', failureReason: 'rate_limited' }, false)).toBe(false);
  });

  it('keeps its own sentences in plain Vietnamese', () => {
    for (const text of [AI_QUOTA_MESSAGE, AI_TOO_FAST_MESSAGE]) expect(text).not.toMatch(/[A-Z]{2,}_|429/);
  });
});
