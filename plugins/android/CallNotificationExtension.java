package com.fixhome.push;

import android.content.Context;
import com.onesignal.notifications.INotificationReceivedEvent;
import com.onesignal.notifications.INotificationServiceExtension;
import org.json.JSONObject;

/**
 * OneSignal hands every push here before showing it, also when the app is closed (registered in
 * AndroidManifest.xml as com.onesignal.NotificationServiceExtension).
 *
 * kind "call" becomes the ringing call notification of CallNotifications instead of an ordinary
 * banner; when the app is on screen nothing is shown, its own call screen is already ringing.
 * kind "call_end" (sent by the backend once the call stops ringing) takes that notification down
 * and is never shown. Every other push is left to OneSignal untouched.
 */
public class CallNotificationExtension implements INotificationServiceExtension {
  @Override
  public void onNotificationReceived(INotificationReceivedEvent event) {
    JSONObject data = event.getNotification().getAdditionalData();
    String kind = data == null ? "" : data.optString("kind", "");
    if (!"call".equals(kind) && !"call_end".equals(kind)) return;
    // A call push is never shown by OneSignal itself, nor restored after a reboot.
    event.preventDefault(true);
    if (event.getRestoring()) return;
    String callId = data.optString("callId", "");
    if (callId.isEmpty()) return;
    Context context = event.getContext();
    if ("call_end".equals(kind)) {
      CallNotifications.stop(context, callId);
      return;
    }
    if (CallNotifications.isAppInFront()) return;
    CallNotifications.show(context, callId, data.optString("conversationId", ""), data.optString("callerName", ""));
  }
}
