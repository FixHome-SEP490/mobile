// Buttons on the ringing call notification (PO 29/11/2026).
//
// While the app is closed or in the background, an incoming call rings as Android's call-style
// notification (plugins/android/CallNotifications.java). Its "Nghe" / "Từ chối" buttons and a tap
// open the app on fixhome://call?action=answer|decline|show&callId=...&conversationId=...
// The app cannot act on the call until its socket is connected and the server has replayed the
// call (call:incoming), so the choice waits here and call.store applies it to that call.

export type CallIntentAction = 'answer' | 'decline' | 'show';

export interface CallIntent {
  action: CallIntentAction;
  callId: string;
  conversationId: string | null;
  /** The notification button brought the app up (cold start or from the background): "Từ chối" steps back out. */
  leaveAfter?: boolean;
}

/** A link that arrives this soon after the app came to the front is what brought it there. */
export const FOREGROUND_GRACE_MS = 1500;

/**
 * Whether the app should step back after a "Từ chối" from the notification: only when that tap opened
 * the app. When the person was already using the app, it stays where it was.
 */
export function openedByNotification(cold: boolean, appState: string | null | undefined, activeSince: number | null, now = Date.now()): boolean {
  if (cold) return true;
  if (appState !== 'active' || activeSince === null) return true;
  return now - activeSince <= FOREGROUND_GRACE_MS;
}

/** A choice older than the server's ringing timeout can no longer match a ringing call. */
export const CALL_INTENT_TTL_MS = 60_000;

const ACTIONS: readonly CallIntentAction[] = ['answer', 'decline', 'show'];

/** fixhome://call?... -> the choice, anything else -> null. */
export function parseCallUrl(url: string | null | undefined): CallIntent | null {
  if (!url) return null;
  const match = /^fixhome:\/\/call\/?\?(.*)$/i.exec(url.trim());
  if (!match) return null;
  const params = new Map<string, string>();
  for (const pair of match[1].split('&')) {
    const [key, value = ''] = pair.split('=');
    try {
      params.set(decodeURIComponent(key), decodeURIComponent(value.replace(/\+/g, ' ')));
    } catch {
      return null;
    }
  }
  const action = params.get('action') as CallIntentAction | undefined;
  const callId = (params.get('callId') ?? '').trim();
  if (!action || !ACTIONS.includes(action) || !callId) return null;
  return { action, callId, conversationId: (params.get('conversationId') ?? '').trim() || null };
}

let pending: { intent: CallIntent; at: number } | null = null;

export function setPendingCallIntent(intent: CallIntent, now = Date.now()): void {
  pending = { intent, at: now };
}

/** The choice made for this call, once; null when there is none, it was for another call, or it is stale. */
export function takeCallIntent(callId: string, now = Date.now()): CallIntent | null {
  if (!pending) return null;
  if (now - pending.at > CALL_INTENT_TTL_MS) {
    pending = null;
    return null;
  }
  if (pending.intent.callId !== callId) return null;
  const { intent } = pending;
  pending = null;
  return intent;
}

export function clearPendingCallIntent(): void {
  pending = null;
}
