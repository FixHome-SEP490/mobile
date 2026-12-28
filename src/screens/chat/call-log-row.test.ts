import { callLogRow } from './call-log-row';

const line = (content: string, senderId: string, extra: Record<string, unknown> = {}) =>
  ({ content, senderId, isAutomated: true, ...extra });

describe('call history rows in the chat thread', () => {
  it('words a connected call from each side with its duration', () => {
    expect(callLogRow(line('Cuộc gọi thoại · 01:07', 'me'), 'me'))
      .toEqual({ label: 'Cuộc gọi đi · 01:07', missed: false, outgoing: true });
    expect(callLogRow(line('Cuộc gọi thoại · 01:07', 'peer'), 'me'))
      .toEqual({ label: 'Cuộc gọi đến · 01:07', missed: false, outgoing: false });
  });

  it('marks a missed or declined call red only for the person who was called', () => {
    expect(callLogRow(line('Cuộc gọi nhỡ', 'peer'), 'me')).toMatchObject({ label: 'Cuộc gọi nhỡ', missed: true });
    expect(callLogRow(line('Cuộc gọi nhỡ', 'me'), 'me')).toMatchObject({ label: 'Cuộc gọi đi, không ai nghe máy', missed: false });
    expect(callLogRow(line('Cuộc gọi bị từ chối', 'peer'), 'me')).toMatchObject({ label: 'Bạn đã từ chối cuộc gọi', missed: true });
    expect(callLogRow(line('Cuộc gọi bị từ chối', 'me'), 'me')).toMatchObject({ label: 'Cuộc gọi đi bị từ chối', missed: false });
  });

  it('leaves ordinary and other automated messages as chat bubbles', () => {
    expect(callLogRow({ content: 'Cuộc gọi nhỡ', senderId: 'peer', isAutomated: false }, 'me')).toBeNull();
    expect(callLogRow(line('Kỹ thuật viên đã nhận đơn', 'peer'), 'me')).toBeNull();
    expect(callLogRow(line('Cuộc gọi nhỡ', 'peer', { isDeleted: true }), 'me')).toBeNull();
  });
});
