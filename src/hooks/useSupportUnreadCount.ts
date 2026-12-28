// src/hooks/useSupportUnreadCount.ts
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { supportCasesApi } from '../api/support-cases.api';
import { chatSocketService } from '../services/chat-socket.service';

/** True when the reader's own side read (here or on another device). FixHome reading a message moves no count of theirs. */
export function isOwnSupportRead(payload: unknown): boolean {
  return !!payload && typeof payload === 'object' && (payload as { side?: unknown }).side === 'party';
}

/**
 * How many of the reader's support cases have a message from FixHome not read yet (`meta.unreadThreads` of
 * `GET /support/cases/mine/threads`), for the "Hỗ trợ FixHome" tab. Always the server's number, read again on focus,
 * on a new message, when the reader reads one, and when the connection comes back.
 */
export function useSupportUnreadCount(): number {
  const [unread, setUnread] = useState(0);
  const asked = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const { unreadThreads } = await supportCasesApi.listMyThreads({ limit: 1 });
      if (mine === asked.current) setUnread(unreadThreads);
    } catch {
      // A badge is not worth an error state; leave the previous value.
    }
  }, []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  useEffect(() => {
    void chatSocketService.connect();
    return chatSocketService.subscribe({
      onSupportChatMessage: () => void refresh(),
      onSupportChatRead: (payload) => { if (isOwnSupportRead(payload)) void refresh(); },
      onReconnected: () => void refresh(),
    });
  }, [refresh]);

  return unread;
}
