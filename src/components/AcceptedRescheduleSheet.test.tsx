import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { bookingsApi } from '../api/bookings.api';
import AcceptedRescheduleSheet from './AcceptedRescheduleSheet';

jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View };
});
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('../hooks/useReduceMotion', () => ({ useReduceMotion: () => false }));
jest.mock('../api/bookings.api', () => ({ bookingsApi: { availableSessions: jest.fn(), reschedule: jest.fn(), getBooking: jest.fn() } }));

const api = bookingsApi as jest.Mocked<typeof bookingsApi>;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const timeout = Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' });
// 07:00 VN on 21/10/2030 = the morning session that was picked.
const moved = { id: 'b1', customerId: 'u1', bookingMode: 'scheduled', slot: 'morning', preferredStartAt: '2030-10-21T01:00:00.000Z' };
const notMoved = { ...moved, slot: 'afternoon', preferredStartAt: '2030-10-20T07:00:00.000Z' };

let onDone: jest.Mock;
let onClose: jest.Mock;
async function mount() {
  api.availableSessions.mockResolvedValue({
    technicianId: 't1',
    sessions: [{ date: '2030-10-21', slot: 'morning', label: 'Sáng 21/10', available: true, reason: null }],
  });
  onDone = jest.fn();
  onClose = jest.fn();
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(<AcceptedRescheduleSheet bookingId="b1" current={{ bookingMode: 'scheduled', slot: 'afternoon', start: null }} visible onClose={onClose} onDone={onDone} />);
  });
  await flush();
  await act(async () => { r.root.findByProps({ testID: 'accepted-session-2030-10-21-morning' }).props.onPress(); });
  return r;
}
const save = (r: ReactTestRenderer) => act(async () => { r.root.findByProps({ testID: 'accepted-reschedule-save' }).props.onPress(); });
const shown = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());

beforeEach(() => jest.clearAllMocks());

describe('AcceptedRescheduleSheet', () => {
  it('moves the booking and closes', async () => {
    api.reschedule.mockResolvedValue(moved as never);
    const r = await mount();
    await save(r);
    expect(api.reschedule).toHaveBeenCalledWith('b1', { mode: 'scheduled', date: '2030-10-21', slot: 'morning' });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
  });

  it('two quick taps send one move', async () => {
    let answer!: (v: unknown) => void;
    api.reschedule.mockImplementation(() => new Promise((resolve) => { answer = resolve as (v: unknown) => void; }));
    const r = await mount();
    await act(async () => { const { onPress } = r.root.findByProps({ testID: 'accepted-reschedule-save' }).props; onPress(); onPress(); });
    expect(api.reschedule).toHaveBeenCalledTimes(1);
    await act(async () => { answer(moved); });
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
  });

  it('a timeout that did move it is read back as done', async () => {
    api.reschedule.mockRejectedValue(timeout);
    api.getBooking.mockResolvedValue(moved as never);
    const r = await mount();
    await save(r);
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
  });

  it('a timeout that did not move it says so and the save works again', async () => {
    api.reschedule.mockRejectedValueOnce(timeout).mockResolvedValueOnce(moved as never);
    api.getBooking.mockResolvedValue(notMoved as never);
    const r = await mount();
    await save(r);
    expect(onDone).not.toHaveBeenCalled();
    expect(shown(r)).toContain('Chưa xác nhận được việc đổi lịch');
    expect(r.root.findByProps({ testID: 'accepted-reschedule-save' }).props.disabled).toBe(false);
    await save(r);
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
  });

  it('a refusal after an earlier lost move that did land counts as done', async () => {
    api.reschedule.mockRejectedValue({ response: { status: 409, data: { error: { message: 'Mỗi đơn chỉ được đổi lịch hẹn một lần.' } } } });
    api.getBooking.mockResolvedValue(moved as never);
    const r = await mount();
    await save(r);
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
  });

  it('a refusal shows the server reason; the read-back failing does not hide it', async () => {
    api.reschedule.mockRejectedValue({ response: { status: 422, data: { error: { message: 'Kỹ thuật viên của đơn không rảnh buổi này, vui lòng chọn buổi khác' } } } });
    api.getBooking.mockRejectedValue(timeout);
    const r = await mount();
    await save(r);
    expect(onDone).not.toHaveBeenCalled();
    expect(shown(r)).toContain('Kỹ thuật viên của đơn không rảnh buổi này');
    act(() => r.unmount());
  });
});
