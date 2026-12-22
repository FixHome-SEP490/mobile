import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { chatSocketService } from '../../../services/chat-socket.service';

export const SUPPORT_CASE_LIVE_DEBOUNCE_MS = 400;

/**
 * Keeps one open support case current (V3 B04, S14): the server's `support-case:updated` for this case, the app coming
 * back to the foreground and the socket reconnecting each ask the screen to read the case again (a fresh GET of this
 * case only). Bursts are merged; nothing from the event payload is shown. Subscriptions follow the case id and are
 * dropped when it changes or the screen leaves, so an event for another case or account never triggers a read here.
 */
export function useSupportCaseLive(caseId: string | null | undefined, reload: () => void, enabled = true): void {
  useSupportCasesLive(caseId ? (id) => id === caseId : null, reload, enabled && !!caseId, caseId ?? '');
}

/**
 * The same for a list scoped to one order or booking: `matches` decides which case ids concern it (a case id it does not
 * know yet may be a case just opened on that order, so a list usually accepts every id and re-reads its own scope).
 * `scopeKey` re-subscribes when the scope changes.
 */
export function useSupportCasesLive(matches: ((caseId: string) => boolean) | null, reload: () => void, enabled = true, scopeKey = ''): void {
  const latest = useRef({ reload, matches });
  useEffect(() => { latest.current = { reload, matches }; }, [reload, matches]);

  useEffect(() => {
    if (!enabled) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; if (alive) latest.current.reload(); }, SUPPORT_CASE_LIVE_DEBOUNCE_MS);
    };
    void chatSocketService.connect();
    const unsubscribe = chatSocketService.subscribe({
      onSupportCaseUpdated: (payload) => { if (latest.current.matches?.(payload.caseId)) schedule(); },
      onReconnected: schedule,
    });
    let wasActive = AppState.currentState === 'active';
    const appState = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      if (active && !wasActive) schedule();
      wasActive = active;
    });
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      unsubscribe();
      appState.remove();
    };
  }, [enabled, scopeKey]);
}
