// Incoming calls ring like a phone call while the app is closed or in the background (PO 29/11/2026).
//
// OneSignal alone shows a call push as an ordinary banner that slides away. This plugin adds a
// OneSignal notification service extension (plugins/android/*.java, package com.fixhome.push) that
// turns a call push into Android's call-style notification with "Từ chối" / "Nghe", a repeating
// ringtone, and a full-screen call on a locked phone. See plugins/android/CallNotifications.java.
//
// Three things go into the native project at prebuild:
//   1. the Java sources, copied to app/src/main/java/com/fixhome/push/;
//   2. AndroidManifest: the extension's meta-data and USE_FULL_SCREEN_INTENT;
//   3. MainApplication.onCreate: CallNotifications.install(this), which tracks whether the app is on
//      screen and lets it open over the lock screen while a call rings.
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('expo/config-plugins');

const JAVA_PACKAGE = 'com.fixhome.push';
const SOURCES = ['CallNotifications.java', 'CallNotificationExtension.java'];
const EXTENSION_META = 'com.onesignal.NotificationServiceExtension';
const EXTENSION_CLASS = `${JAVA_PACKAGE}.CallNotificationExtension`;
const FULL_SCREEN = 'android.permission.USE_FULL_SCREEN_INTENT';
const MARKER = '// FixHome call notifications (plugins/with-call-notifications.js)';
const INSTALL = `${JAVA_PACKAGE}.CallNotifications.install(this)`;

/** Adds the permission and the extension's meta-data once. */
function addManifestEntries(manifest) {
  const root = manifest.manifest;
  root['uses-permission'] = root['uses-permission'] ?? [];
  if (!root['uses-permission'].some((p) => p.$?.['android:name'] === FULL_SCREEN)) {
    root['uses-permission'].push({ $: { 'android:name': FULL_SCREEN } });
  }
  const app = root.application?.[0];
  if (!app) throw new Error('with-call-notifications: <application> not found in AndroidManifest');
  app['meta-data'] = (app['meta-data'] ?? []).filter((m) => m.$?.['android:name'] !== EXTENSION_META);
  app['meta-data'].push({ $: { 'android:name': EXTENSION_META, 'android:value': EXTENSION_CLASS } });
  return manifest;
}

/** Adds the install call right after super.onCreate() in MainApplication.kt, once. */
function addInstallCall(contents) {
  if (contents.includes(MARKER)) return contents;
  const anchor = /super\.onCreate\(\)\s*\n/;
  if (!anchor.test(contents)) throw new Error('with-call-notifications: super.onCreate() not found in MainApplication');
  return contents.replace(anchor, (match) => `${match}    ${MARKER}\n    ${INSTALL}\n`);
}

function copySources(projectRoot, platformProjectRoot) {
  const target = path.join(platformProjectRoot, 'app', 'src', 'main', 'java', ...JAVA_PACKAGE.split('.'));
  fs.mkdirSync(target, { recursive: true });
  for (const file of SOURCES) fs.copyFileSync(path.join(projectRoot, 'plugins', 'android', file), path.join(target, file));
}

const withCallNotifications = (config) => {
  config = withDangerousMod(config, ['android', (mod) => {
    copySources(mod.modRequest.projectRoot, mod.modRequest.platformProjectRoot);
    return mod;
  }]);
  config = withAndroidManifest(config, (mod) => {
    mod.modResults = addManifestEntries(mod.modResults);
    return mod;
  });
  config = withMainApplication(config, (mod) => {
    if (mod.modResults.language !== 'kt') throw new Error('with-call-notifications: MainApplication must be Kotlin');
    mod.modResults.contents = addInstallCall(mod.modResults.contents);
    return mod;
  });
  return config;
};

module.exports = withCallNotifications;
module.exports.SOURCES = SOURCES;
module.exports.EXTENSION_CLASS = EXTENSION_CLASS;
module.exports.addManifestEntries = addManifestEntries;
module.exports.addInstallCall = addInstallCall;
module.exports.copySources = copySources;
