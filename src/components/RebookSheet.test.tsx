import React from 'react';
import { act, create } from 'react-test-renderer';
import { bookingsApi } from '../api/bookings.api';
import RebookSheet from './RebookSheet';
import { REBOOK_SETTLE_MS, forgetRebook } from '../screens/customer/customer-rebook-attempt';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../hooks/useReduceMotion', () => ({ useReduceMotion: () => false }));
jest.mock('../api/bookings.api', () => ({ bookingsApi: { availableSessions: jest.fn(), rebook: jest.fn(), getMyBookingsPage: jest.fn() } }));
jest.mock('../store/auth.store', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: 'u1' } }) }));

const api = bookingsApi as jest.Mocked<typeof bookingsApi>;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

const pick = (r: ReturnType<typeof create>) => act(() => r.root.findByProps({ testID: 'rebook-session-2030-10-21-morning' }).props.onPress());
const tapConfirm = (r: ReturnType<typeof create>) => act(async () => { r.root.findByProps({ testID: 'rebook-confirm' }).props.onPress(); });
const shown = (r: ReturnType<typeof create>) => JSON.stringify(r.toJSON());
const timeout = Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' });
// The booking the rebook made: the chosen day and session, created now (07:00 VN = morning of 21/10/2030).
const made = (id: string) => ({ id, customerId: 'u1', bookingMode: 'scheduled', slot: 'morning', preferredStartAt: '2030-10-21T01:00:00.000Z', createdAt: new Date().toISOString() });

async function mount() {
  api.availableSessions.mockResolvedValue({
    technicianId: 'tech-1',
    sessions: [{ date: '2030-10-21', slot: 'morning', label: 'Sáng 21/10', available: true, reason: null }],
  });
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<RebookSheet bookingId="b1" visible onClose={jest.fn()} />); });
  await flush();
  return r;
}

beforeEach(() => { jest.clearAllMocks(); forgetRebook('u1', 'b1'); });
afterEach(() => { jest.useRealTimers(); });

describe('RebookSheet', () => {
  it('names the day above its sessions, so two mornings in a row read apart', async () => {
    api.availableSessions.mockResolvedValue({
      technicianId: 'tech-1',
      sessions: [
        { date: '2030-10-21', slot: 'morning', label: 'Buổi sáng (8:00 - 12:00)', available: true, reason: null },
        { date: '2030-10-21', slot: 'evening', label: 'Buổi tối (18:00 - 23:00)', available: true, reason: null },
        { date: '2030-10-22', slot: 'morning', label: 'Buổi sáng (8:00 - 12:00)', available: false, reason: 'Thợ cũ bận' },
      ],
    });
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<RebookSheet bookingId="b1" visible onClose={jest.fn()} />); });
    await flush();
    const text = shown(r);
    // 21/10/2030 is a Monday, 22/10/2030 a Tuesday.
    expect(text).toContain('21/10');
    expect(text).toContain('22/10');
    expect(text.indexOf('21/10')).toBeLessThan(text.indexOf('22/10'));
    expect(text.match(/21\/10/g)).toHaveLength(1);
    act(() => r.unmount());
  });

  it('asks for a session before booking', async () => {
    const r = await mount();
    await act(async () => { r.root.findByProps({ testID: 'rebook-confirm' }).props.onPress(); });
    expect(api.rebook).not.toHaveBeenCalled();
    act(() => r.unmount());
  });

  it('rebooks the chosen session and opens the new booking when the old technician was invited', async () => {
    api.rebook.mockResolvedValue({ booking: { id: 'nb' } as never, previousTechnicianInvited: true });
    const r = await mount();
    act(() => r.root.findByProps({ testID: 'rebook-session-2030-10-21-morning' }).props.onPress());
    await act(async () => { r.root.findByProps({ testID: 'rebook-confirm' }).props.onPress(); });
    await flush();
    expect(api.rebook).toHaveBeenCalledWith('b1', { date: '2030-10-21', slot: 'morning' });
    expect(mockNavigate).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'nb', rebooked: 'invited' });
    act(() => r.unmount());
  });

  it('sends the customer to choose a technician when the old one was not invited', async () => {
    api.rebook.mockResolvedValue({ booking: { id: 'nb' } as never, previousTechnicianInvited: false });
    const r = await mount();
    act(() => r.root.findByProps({ testID: 'rebook-session-2030-10-21-morning' }).props.onPress());
    await act(async () => { r.root.findByProps({ testID: 'rebook-confirm' }).props.onPress(); });
    await flush();
    expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: 'nb', rebooked: 'choose' });
    act(() => r.unmount());
  });

  it('two quick taps send one rebook', async () => {
    let answer!: (v: unknown) => void;
    api.rebook.mockImplementation(() => new Promise((resolve) => { answer = resolve as (v: unknown) => void; }));
    const r = await mount();
    await pick(r);
    await act(async () => { const { onPress } = r.root.findByProps({ testID: 'rebook-confirm' }).props; onPress(); onPress(); });
    expect(api.rebook).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ booking: { id: 'nb' }, previousTechnicianInvited: true }); });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
  });

  it('a clear refusal shows the server reason and lets the customer try again', async () => {
    api.rebook.mockRejectedValueOnce({ response: { status: 404, data: { error: { message: 'Dịch vụ của đơn cũ đã ngừng, vui lòng đặt yêu cầu mới' } } } });
    const r = await mount();
    await pick(r);
    await tapConfirm(r);
    expect(shown(r)).toContain('Dịch vụ của đơn cũ đã ngừng');
    expect(api.getMyBookingsPage).not.toHaveBeenCalled();
    api.rebook.mockResolvedValueOnce({ booking: { id: 'nb' } as never, previousTechnicianInvited: true });
    await tapConfirm(r);
    expect(api.rebook).toHaveBeenCalledTimes(2);
    act(() => r.unmount());
  });

  it('a timeout is read back: the booking it made opens and nothing is sent twice', async () => {
    api.rebook.mockRejectedValueOnce(timeout);
    api.getMyBookingsPage.mockResolvedValue({ data: [made('nb2')] as never, total: 1 });
    const r = await mount();
    await pick(r);
    await tapConfirm(r);
    await flush();
    expect(api.rebook).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'nb2' });
    act(() => r.unmount());
  });

  it('a timeout with nothing found yet keeps "Kiểm tra lại" (no resend), also after closing and opening again', async () => {
    api.rebook.mockRejectedValueOnce(timeout);
    api.getMyBookingsPage.mockResolvedValue({ data: [], total: 0 });
    const r = await mount();
    await pick(r);
    await tapConfirm(r);
    await flush();
    expect(shown(r)).toContain('Kiểm tra lại');
    expect(shown(r)).toContain('Chưa xác nhận được kết quả đặt lại');
    await tapConfirm(r);
    await flush();
    expect(api.rebook).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
    const again = await mount();
    expect(shown(again)).toContain('Kiểm tra lại');
    act(() => again.unmount());
  });

  it('offline, then the read-back after the settle delay proves nothing was made: the rebook may be sent again', async () => {
    const t0 = Date.now();
    const now = jest.spyOn(Date, 'now').mockReturnValue(t0);
    api.rebook.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    api.getMyBookingsPage.mockResolvedValue({ data: [], total: 0 });
    const r = await mount();
    await pick(r);
    await tapConfirm(r);
    await flush();
    now.mockReturnValue(t0 + REBOOK_SETTLE_MS + 1);
    await tapConfirm(r);
    await flush();
    expect(shown(r)).toContain('Yêu cầu đặt lại chưa được tạo');
    expect(shown(r)).not.toContain('Kiểm tra lại');
    api.rebook.mockResolvedValueOnce({ booking: { id: 'nb' } as never, previousTechnicianInvited: false });
    await pick(r);
    await tapConfirm(r);
    expect(api.rebook).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: 'nb', rebooked: 'choose' });
    now.mockRestore();
    act(() => r.unmount());
  });

  it('the read-back failing too keeps it unknown instead of sending again', async () => {
    api.rebook.mockRejectedValueOnce({ response: { status: 503 } });
    api.getMyBookingsPage.mockRejectedValue(timeout);
    const r = await mount();
    await pick(r);
    await tapConfirm(r);
    await flush();
    await tapConfirm(r);
    await flush();
    expect(api.rebook).toHaveBeenCalledTimes(1);
    expect(shown(r)).toContain('Kiểm tra lại');
    act(() => r.unmount());
  });

  it('a session list that fails to load can be loaded again', async () => {
    api.availableSessions.mockRejectedValueOnce(timeout);
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<RebookSheet bookingId="b1" visible onClose={jest.fn()} />); });
    await flush();
    api.availableSessions.mockResolvedValueOnce({ technicianId: 'tech-1', sessions: [{ date: '2030-10-21', slot: 'morning', label: 'Sáng 21/10', available: true, reason: null }] });
    await act(async () => { r.root.findByProps({ testID: 'rebook-sessions-retry' }).props.onPress(); });
    await flush();
    expect(r.root.findAllByProps({ testID: 'rebook-session-2030-10-21-morning' }).length).toBeGreaterThan(0);
    act(() => r.unmount());
  });
});
