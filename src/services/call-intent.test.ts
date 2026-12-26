// Buttons on the phone's ringing call notification (PO 29/11/2026).
import { CALL_INTENT_TTL_MS, FOREGROUND_GRACE_MS, clearPendingCallIntent, openedByNotification, parseCallUrl, setPendingCallIntent, takeCallIntent } from './call-intent';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../../plugins/with-call-notifications.js');

beforeEach(() => clearPendingCallIntent());

describe('parseCallUrl', () => {
  it('reads what the native notification puts on its buttons', () => {
    expect(parseCallUrl('fixhome://call?action=answer&callId=c-1&conversationId=conv-1')).toEqual({ action: 'answer', callId: 'c-1', conversationId: 'conv-1' });
    expect(parseCallUrl('fixhome://call?action=decline&callId=c%201&conversationId=')).toEqual({ action: 'decline', callId: 'c 1', conversationId: null });
    expect(parseCallUrl('fixhome://call/?action=show&callId=c-1')).toMatchObject({ action: 'show', callId: 'c-1' });
  });

  it('ignores every other link and anything malformed', () => {
    for (const url of [null, undefined, '', 'fixhome://wallet/return', 'https://fixhome.sbs/call?action=answer&callId=c', 'fixhome://call?action=hack&callId=c', 'fixhome://call?action=answer', 'fixhome://call?action=answer&callId=%E0%A4%A']) {
      expect(parseCallUrl(url)).toBeNull();
    }
  });
});

describe('pending choice', () => {
  const answer = { action: 'answer' as const, callId: 'c-1', conversationId: 'conv-1' };

  it('is handed to that call once', () => {
    setPendingCallIntent(answer, 1000);
    expect(takeCallIntent('other', 1001)).toBeNull();
    expect(takeCallIntent('c-1', 1002)).toEqual(answer);
    expect(takeCallIntent('c-1', 1003)).toBeNull();
  });

  it('is dropped once no call could still be ringing for it', () => {
    setPendingCallIntent(answer, 1000);
    expect(takeCallIntent('c-1', 1000 + CALL_INTENT_TTL_MS + 1)).toBeNull();
  });
});

describe('with-call-notifications plugin', () => {
  const manifest = () => ({ manifest: { 'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }], application: [{ $: {}, 'meta-data': [] as { $: Record<string, string> }[] }] } });

  it('registers the OneSignal extension and the full-screen call permission, once', () => {
    const once = plugin.addManifestEntries(manifest());
    const twice = plugin.addManifestEntries(once);
    const meta = twice.manifest.application[0]['meta-data'].filter((m: { $: Record<string, string> }) => m.$['android:name'] === 'com.onesignal.NotificationServiceExtension');
    expect(meta).toEqual([{ $: { 'android:name': 'com.onesignal.NotificationServiceExtension', 'android:value': 'com.fixhome.push.CallNotificationExtension' } }]);
    const full = twice.manifest['uses-permission'].filter((p: { $: Record<string, string> }) => p.$['android:name'] === 'android.permission.USE_FULL_SCREEN_INTENT');
    expect(full).toHaveLength(1);
  });

  it('installs the lifecycle tracker right after super.onCreate(), once', () => {
    const before = 'override fun onCreate() {\n    super.onCreate()\n    other()\n  }';
    const once = plugin.addInstallCall(before);
    expect(once.indexOf('super.onCreate()')).toBeLessThan(once.indexOf('com.fixhome.push.CallNotifications.install(this)'));
    expect(once.indexOf('CallNotifications.install(this)')).toBeLessThan(once.indexOf('other()'));
    expect(plugin.addInstallCall(once)).toBe(once);
    expect(() => plugin.addInstallCall('class X {}')).toThrow();
  });
  // The Java sources themselves are checked by app.config.contract.test.cjs (Node, reads files).
});

describe('openedByNotification (bug 400)', () => {
  it('steps back only when the notification tap is what opened the app', () => {
    expect(openedByNotification(true, 'active', 0, 99_999)).toBe(true);
    expect(openedByNotification(false, 'background', null, 1000)).toBe(true);
    expect(openedByNotification(false, 'active', 1000, 1000 + FOREGROUND_GRACE_MS)).toBe(true);
    expect(openedByNotification(false, 'active', 1000, 1000 + FOREGROUND_GRACE_MS + 1)).toBe(false);
  });
});
