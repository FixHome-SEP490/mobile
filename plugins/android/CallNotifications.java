package com.fixhome.push;

import android.app.Activity;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * The ringing call notification shown while the app is closed or in the background (PO 29/11/2026).
 *
 * An incoming-call push becomes what the phone shows for a real call: Android's call style with
 * "Từ chối" and "Nghe" buttons, the ringtone repeating until someone acts, a full-screen call on a
 * locked phone, and gone after 45 s at the latest (the server's ringing timeout). The buttons and a
 * tap open the app on fixhome://call?action=answer|decline|show, where the app's own call screen
 * takes over (src/services/call-intent.ts).
 *
 * It goes away when: a button or the notification is tapped, the app comes to the front (its own
 * call screen rings instead), a call_end push arrives (the caller hung up, the call was answered
 * elsewhere, nobody answered), or the 45 s timeout passes.
 *
 * Source of truth: mobile/plugins/android, copied into the native project by
 * plugins/with-call-notifications.js at prebuild.
 */
public final class CallNotifications {
  static final String TAG = "fh-call";
  static final String CHANNEL = "fh_calls";
  static final long RING_MS = 45_000L;

  /** Calls already over, so a call push that arrives after its call_end does not ring. */
  private static final Set<String> ended = Collections.synchronizedSet(new LinkedHashSet<String>());
  private static volatile long ringingUntil = 0L;
  private static volatile boolean appInFront = false;

  private CallNotifications() {}

  /** Called from MainApplication.onCreate: tracks whether the app is on screen. */
  public static void install(Application app) {
    app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
      @Override public void onActivityCreated(Activity activity, Bundle state) { showOverLockScreen(activity); }
      @Override public void onActivityStarted(Activity activity) { showOverLockScreen(activity); }
      @Override public void onActivityResumed(Activity activity) {
        appInFront = true;
        showOverLockScreen(activity);
        // The app's own call screen rings from here on.
        stopAll(activity);
      }
      @Override public void onActivityPaused(Activity activity) { appInFront = false; }
      @Override public void onActivityStopped(Activity activity) {
        if (Build.VERSION.SDK_INT >= 27) {
          activity.setShowWhenLocked(false);
          activity.setTurnScreenOn(false);
        }
      }
      @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
      @Override public void onActivityDestroyed(Activity activity) {}
    });
  }

  static boolean isAppInFront() {
    return appInFront;
  }

  /** While a call rings, the app may open over the lock screen so it can be answered there. */
  private static void showOverLockScreen(Activity activity) {
    if (System.currentTimeMillis() > ringingUntil || Build.VERSION.SDK_INT < 27) return;
    activity.setShowWhenLocked(true);
    activity.setTurnScreenOn(true);
  }

  public static void show(Context context, String callId, String conversationId, String callerName) {
    if (ended.contains(callId)) return;
    NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (manager == null) return;
    String name = callerName == null || callerName.trim().isEmpty() ? "Cuộc gọi FixHome" : callerName.trim();
    PendingIntent open = launch(context, "show", callId, conversationId);
    PendingIntent answer = launch(context, "answer", callId, conversationId);
    PendingIntent decline = launch(context, "decline", callId, conversationId);
    Person caller = new Person.Builder().setName(name).setImportant(true).build();
    NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(smallIcon(context))
        .setColor(0xFF2563EB)
        .setContentTitle(name)
        .setContentText("Cuộc gọi thoại đến qua FixHome")
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setAutoCancel(false)
        .setContentIntent(open)
        .setFullScreenIntent(open, true)
        .setTimeoutAfter(RING_MS)
        .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer));
    Notification notification = builder.build();
    // Ring like a phone call: the channel's ringtone repeats until the notification goes away.
    notification.flags |= Notification.FLAG_INSISTENT;
    ringingUntil = System.currentTimeMillis() + RING_MS;
    try {
      manager.notify(TAG, notificationId(callId), notification);
    } catch (RuntimeException error) {
      // Notifications blocked or the call style refused: the in-app call screen still works.
      ringingUntil = 0L;
    }
  }

  /** The call is over (or answered): stop ringing for it, now and if its push arrives late. */
  public static void stop(Context context, String callId) {
    ended.add(callId);
    synchronized (ended) {
      while (ended.size() > 50) ended.remove(ended.iterator().next());
    }
    NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (manager != null) manager.cancel(TAG, notificationId(callId));
    if (activeCount(manager) == 0) ringingUntil = 0L;
  }

  /** Every ringing call notification goes away (the app is on screen and rings by itself). */
  public static void stopAll(Context context) {
    NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (manager == null || Build.VERSION.SDK_INT < 23) return;
    for (StatusBarNotification shown : manager.getActiveNotifications()) {
      if (TAG.equals(shown.getTag())) manager.cancel(TAG, shown.getId());
    }
  }

  private static int activeCount(NotificationManager manager) {
    if (manager == null || Build.VERSION.SDK_INT < 23) return 0;
    int count = 0;
    for (StatusBarNotification shown : manager.getActiveNotifications()) {
      if (TAG.equals(shown.getTag())) count++;
    }
    return count;
  }

  static int notificationId(String callId) {
    return callId.hashCode();
  }

  private static PendingIntent launch(Context context, String action, String callId, String conversationId) {
    Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
    if (intent == null) intent = new Intent(Intent.ACTION_VIEW);
    intent.setAction(Intent.ACTION_VIEW);
    intent.setData(Uri.parse("fixhome://call").buildUpon()
        .appendQueryParameter("action", action)
        .appendQueryParameter("callId", callId)
        .appendQueryParameter("conversationId", conversationId == null ? "" : conversationId)
        .build());
    intent.setPackage(context.getPackageName());
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    int request = (callId + ":" + action).hashCode();
    return PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  /** The white FixHome house OneSignal's plugin generates, else the app icon. */
  private static int smallIcon(Context context) {
    int id = context.getResources().getIdentifier("ic_stat_onesignal_default", "drawable", context.getPackageName());
    return id != 0 ? id : context.getApplicationInfo().icon;
  }
}
