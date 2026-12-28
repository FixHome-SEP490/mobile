import { createTimeOffChecked, deleteTimeOffChecked, validateSchedule, replaceDaySchedule, timeOffPayload } from './technician-availability';
test('editing one day preserves exact other saved intervals', () => {
  const original = [{ dayOfWeek: 1, startTime: '07:15', endTime: '11:45' }, { dayOfWeek: 1, startTime: '13:15', endTime: '18:45' }, { dayOfWeek: 2, startTime: '09:30', endTime: '17:30' }];
  expect(replaceDaySchedule(original, 2, [{ startTime: '08:00', endTime: '12:00' }])).toEqual([...original.slice(0, 2), { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' }]);
  expect(validateSchedule(original)).toBe('');
});
test.each([
  [{ dayOfWeek: 1, startTime: '25:00', endTime: '26:00' }],
  [{ dayOfWeek: 1, startTime: '12:00', endTime: '08:00' }],
  [{ dayOfWeek: 7, startTime: '08:00', endTime: '12:00' }],
  [{ dayOfWeek: 1, startTime: '08:00', endTime: '12:00' }, { dayOfWeek: 1, startTime: '11:00', endTime: '17:00' }],
])('rejects invalid or overlapping intervals %j', (...slots) => { expect(validateSchedule(slots)).not.toBe(''); });
test('time off preserves existing date payload and validates dates/range', () => {
  // #417: sent with the Vietnam offset so the server never reads the day in UTC.
  expect(timeOffPayload('12/10/2026', '13/10/2026', ' Nghỉ ')).toEqual({ startAt: '2026-10-12T00:00:00+07:00', endAt: '2026-10-13T23:59:59+07:00', reason: 'Nghỉ' });
  expect(new Date(timeOffPayload('12/10/2026', '12/10/2026', '')!.startAt).toISOString()).toBe('2026-10-11T17:00:00.000Z');

  expect(timeOffPayload('31/02/2026', '13/10/2026', '')).toBeNull();
  expect(timeOffPayload('14/10/2026', '13/10/2026', '')).toBeNull();
});

describe('time off over a bad network (night 28/12)', () => {
  const payload = { startAt: '2026-12-30T00:00:00+07:00', endAt: '2026-12-31T23:59:59+07:00' };
  const old = { id: 'old', startAt: '2026-12-20T00:00:00Z', endAt: '2026-12-21T00:00:00Z', reason: null };
  const made = { id: 'new', startAt: '2026-12-29T17:00:00.000Z', endAt: '2026-12-31T16:59:59.000Z', reason: null };
  const timeout = { isAxiosError: true, code: 'ECONNABORTED' };
  const api = () => ({ createTimeOff: jest.fn(), deleteTimeOff: jest.fn(), getMyTimeOff: jest.fn() });

  test('adds the saved row', async () => {
    const a = api(); a.createTimeOff.mockResolvedValue(made);
    await expect(createTimeOffChecked(a, payload, [old])).resolves.toEqual([old, made]);
    expect(a.getMyTimeOff).not.toHaveBeenCalled();
  });
  test('a lost answer whose row did reach the server counts as saved, so a retry never adds a second one', async () => {
    const a = api(); a.createTimeOff.mockRejectedValue(timeout); a.getMyTimeOff.mockResolvedValue([made, old]);
    await expect(createTimeOffChecked(a, payload, [old])).resolves.toEqual([made, old]);
  });
  test('a lost answer with no new row, or a read that fails too, is still an error to retry', async () => {
    const a = api(); a.createTimeOff.mockRejectedValue(timeout); a.getMyTimeOff.mockResolvedValue([old]);
    await expect(createTimeOffChecked(a, payload, [old])).rejects.toBe(timeout);
    a.getMyTimeOff.mockRejectedValue(timeout);
    await expect(createTimeOffChecked(a, payload, [old])).rejects.toBe(timeout);
  });
  test('a clear refusal is shown as is and reads nothing back', async () => {
    const refused = { response: { status: 400, data: { message: 'Thời gian nghỉ đã qua, hãy chọn thời gian từ bây giờ trở đi.' } } };
    const a = api(); a.createTimeOff.mockRejectedValue(refused);
    await expect(createTimeOffChecked(a, payload, [old])).rejects.toBe(refused);
    expect(a.getMyTimeOff).not.toHaveBeenCalled();
  });
  test('deletes the row', async () => {
    const a = api(); a.deleteTimeOff.mockResolvedValue(undefined);
    await expect(deleteTimeOffChecked(a, 'old', [old, made])).resolves.toEqual([made]);
  });
  test('a retried delete answered 404 already went through', async () => {
    const a = api(); a.deleteTimeOff.mockRejectedValue({ response: { status: 404, data: { message: 'Time off record not found' } } });
    await expect(deleteTimeOffChecked(a, 'old', [old, made])).resolves.toEqual([made]);
  });
  test('a lost delete answer is settled by reading the list back', async () => {
    const a = api(); a.deleteTimeOff.mockRejectedValue(timeout); a.getMyTimeOff.mockResolvedValue([made]);
    await expect(deleteTimeOffChecked(a, 'old', [old, made])).resolves.toEqual([made]);
    a.getMyTimeOff.mockResolvedValue([old, made]);
    await expect(deleteTimeOffChecked(a, 'old', [old, made])).rejects.toBe(timeout);
  });
  test('a 403 on delete is a refusal, not a success', async () => {
    const refused = { response: { status: 403 } };
    const a = api(); a.deleteTimeOff.mockRejectedValue(refused);
    await expect(deleteTimeOffChecked(a, 'old', [old])).rejects.toBe(refused);
  });
});
