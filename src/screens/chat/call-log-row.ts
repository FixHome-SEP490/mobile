/**
 * The server writes one automated line into the thread when a call ends
 * (backend callLogText): "Cuộc gọi thoại · mm:ss", "Cuộc gọi nhỡ" or
 * "Cuộc gọi bị từ chối". The thread shows those lines as call history entries,
 * worded from the reader's side, instead of as ordinary chat bubbles.
 */
export interface CallLogRow {
  label: string;
  /** Nobody talked: shown in red for the person who was called. */
  missed: boolean;
  outgoing: boolean;
}

const TALKED = /^Cuộc gọi thoại · (\d{2,}:\d{2})$/;

export function callLogRow(
  message: { content?: string | null; isAutomated?: boolean; isDeleted?: boolean; senderId: string },
  myId: string | null | undefined,
): CallLogRow | null {
  if (!message.isAutomated || message.isDeleted) return null;
  const text = (message.content ?? '').trim();
  // The caller is always the sender of the line.
  const outgoing = !!myId && message.senderId === myId;
  const talked = TALKED.exec(text);
  if (talked) {
    return { label: `${outgoing ? 'Cuộc gọi đi' : 'Cuộc gọi đến'} · ${talked[1]}`, missed: false, outgoing };
  }
  if (text === 'Cuộc gọi nhỡ') {
    return outgoing
      ? { label: 'Cuộc gọi đi, không ai nghe máy', missed: false, outgoing }
      : { label: 'Cuộc gọi nhỡ', missed: true, outgoing };
  }
  if (text === 'Cuộc gọi bị từ chối') {
    return outgoing
      ? { label: 'Cuộc gọi đi bị từ chối', missed: false, outgoing }
      : { label: 'Bạn đã từ chối cuộc gọi', missed: true, outgoing };
  }
  return null;
}
