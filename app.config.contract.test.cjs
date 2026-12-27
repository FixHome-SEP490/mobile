const assert = require('node:assert/strict');
const fs = require('node:fs');
const configFn = require('./app.config.js');
const base = require('./app.json').expo;
const saved = { key: process.env.EXPO_PUBLIC_MAPTILER_KEY, google: process.env.FIXHOME_ANDROID_MAPS_API_KEY, eas: process.env.EAS_BUILD_PLATFORM };
try {
  // Maps are MapTiler + MapLibre: the config never needs (or injects) a Google Maps key.
  delete process.env.EXPO_PUBLIC_MAPTILER_KEY;
  delete process.env.FIXHOME_ANDROID_MAPS_API_KEY;
  process.env.EAS_BUILD_PLATFORM = 'android';
  const noKey = configFn({ config: base });
  assert.deepEqual(noKey, base, 'a build without any map key keeps app.json as is and does not fail');
  process.env.EXPO_PUBLIC_MAPTILER_KEY = 'example-synthetic-not-a-real-key';
  assert.deepEqual(configFn({ config: base }), base, 'the MapTiler key goes to the JS bundle, not into the native config');
  const plugins = base.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
  assert.ok(plugins.includes('@maplibre/maplibre-react-native'), 'MapLibre config plugin is registered');
  assert.ok(!plugins.includes('react-native-maps'), 'no Google Maps plugin');
  const pkg = JSON.parse(fs.readFileSync('./package.json', 'utf8'));
  assert.ok(!pkg.dependencies['react-native-maps'], 'react-native-maps is not a dependency');
  assert.ok(!JSON.stringify(base).includes('googleMaps'), 'no Google Maps key in app.json');
  process.stdout.write('Maps (MapTiler + MapLibre) build-time config contract PASS\n');
  // Phone push (PO 28/11/2026): OneSignal plus the app's own Android channels. expo-notifications would
  // register a second FCM receiver and take pushes away from OneSignal, so it must stay out.
  assert.ok(plugins.includes('onesignal-expo-plugin'), 'OneSignal config plugin is registered');
  assert.ok(plugins.includes('./plugins/with-notification-channels.js'), 'notification channel plugin is registered');
  assert.ok(pkg.dependencies['react-native-onesignal'], 'react-native-onesignal is a dependency');
  assert.ok(!pkg.dependencies['expo-notifications'], 'expo-notifications is not a dependency');
  // The status-bar icon is the FixHome house in white (29/11/2026), not Expo's template chevron.
  const onesignalOptions = base.plugins.find((p) => Array.isArray(p) && p[0] === 'onesignal-expo-plugin')[1];
  assert.deepEqual(onesignalOptions.smallIcons, ['./assets/notification-icon.png'], 'push small icon is the FixHome house');
  assert.ok(fs.existsSync('./assets/notification-icon.png'), 'assets/notification-icon.png exists');
  // A push the app holds back while open (the chat on screen, a call already ringing) must be
  // discarded, not shown 30s later: the wrapper is patched to call preventDefault(true) (29/11/2026).
  assert.equal(pkg.scripts.postinstall, 'patch-package', 'patches are applied after every install');
  // The APK job installs with NODE_ENV=production (no devDependencies): postinstall's tool must be a dependency.
  assert.ok(pkg.dependencies['patch-package'], 'patch-package is a dependency, not a devDependency (APK build installs without dev)');
  assert.ok(!(pkg.devDependencies ?? {})['patch-package'], 'patch-package is not listed twice');
  const onesignalVersion = require('./node_modules/react-native-onesignal/package.json').version;
  const patch = `./patches/react-native-onesignal+${onesignalVersion}.patch`;
  assert.ok(fs.existsSync(patch), `${patch} exists for the installed react-native-onesignal (re-make it after an upgrade)`);
  assert.ok(fs.readFileSync(patch, 'utf8').includes('event.preventDefault(true);'), 'the patch discards held-back pushes');
  const wrapper = fs.readFileSync('./node_modules/react-native-onesignal/android/src/main/java/com/onesignal/rnonesignalandroid/RNOneSignal.java', 'utf8');
  assert.ok(wrapper.includes('event.preventDefault(true);'), 'the installed wrapper carries the patch');
  // Incoming calls ring like a phone call while the app is closed (29/11/2026): a OneSignal service
  // extension in Java, copied into the native project by plugins/with-call-notifications.js.
  assert.ok(plugins.includes('./plugins/with-call-notifications.js'), 'call notification plugin is registered');
  const callPlugin = require('./plugins/with-call-notifications.js');
  const os = require('node:os');
  const path = require('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-call-'));
  try {
    callPlugin.copySources(process.cwd(), tmp);
    const dir = path.join(tmp, 'app', 'src', 'main', 'java', 'com', 'fixhome', 'push');
    assert.deepEqual(fs.readdirSync(dir).sort(), [...callPlugin.SOURCES].sort(), 'the Java sources land in com/fixhome/push');
    const extension = fs.readFileSync(path.join(dir, 'CallNotificationExtension.java'), 'utf8');
    assert.ok(extension.includes('package com.fixhome.push;'), 'extension package matches its folder');
    assert.ok(extension.includes('public class CallNotificationExtension implements INotificationServiceExtension'), 'the class the manifest names exists');
    assert.equal(callPlugin.EXTENSION_CLASS, 'com.fixhome.push.CallNotificationExtension');
    const call = fs.readFileSync(path.join(dir, 'CallNotifications.java'), 'utf8');
    for (const piece of ['NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer)', 'Notification.FLAG_INSISTENT', 'setFullScreenIntent(open, true)', 'setTimeoutAfter(RING_MS)', 'CHANNEL = "fh_calls"', 'fixhome://call']) {
      assert.ok(call.includes(piece), `CallNotifications.java keeps ${piece}`);
    }
    for (const action of ['answer', 'decline', 'show']) {
      assert.ok(call.includes(`launch(context, "${action}", callId, conversationId)`), `button/tap link "${action}" (read by src/services/call-intent.ts)`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  process.stdout.write('Phone push (OneSignal) build-time config contract PASS\n');
  // Network change (emulator 28/12/2026): after airplane mode every request failed for minutes down a dead
  // HTTP/2 connection. plugins/with-network-recovery.js gives OkHttp a pool emptied on network change and a ping.
  assert.ok(plugins.includes('./plugins/with-network-recovery.js'), 'network recovery plugin is registered');
  const netPlugin = require('./plugins/with-network-recovery.js');
  const netTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-net-'));
  try {
    netPlugin.copySources(process.cwd(), netTmp);
    const netDir = path.join(netTmp, 'app', 'src', 'main', 'java', 'com', 'fixhome', 'net');
    assert.deepEqual(fs.readdirSync(netDir), ['NetworkRecovery.java'], 'the Java source lands in com/fixhome/net');
    const net = fs.readFileSync(path.join(netDir, 'NetworkRecovery.java'), 'utf8');
    for (const piece of ['package com.fixhome.net;', 'public static synchronized void install(Context context)', 'OkHttpClientProvider.setOkHttpClientFactory(', '.connectionPool(POOL)', '.pingInterval(PING_SECONDS, TimeUnit.SECONDS)', 'registerDefaultNetworkCallback(', 'POOL.evictAll()']) {
      assert.ok(net.includes(piece), `NetworkRecovery.java keeps ${piece}`);
    }
  } finally {
    fs.rmSync(netTmp, { recursive: true, force: true });
  }
  const app = 'class MainApplication : Application() {\n  override fun onCreate() {\n    super.onCreate()\n    other()\n  }\n}\n';
  const once = netPlugin.addInstallCall(app);
  assert.ok(once.includes('super.onCreate()\n    // FixHome network recovery'), 'install goes right after super.onCreate()');
  assert.ok(once.includes(netPlugin.INSTALL), 'MainApplication installs NetworkRecovery');
  assert.equal(netPlugin.addInstallCall(once), once, 'the install call is added once');
  assert.throws(() => netPlugin.addInstallCall('class X {}'), /super\.onCreate/, 'a MainApplication without onCreate fails the build');
  const both = callPlugin.addInstallCall(once);
  assert.ok(both.includes(netPlugin.INSTALL) && both.includes('CallNotifications.install(this)'), 'both plugins install side by side');
  const manifest = netPlugin.addManifestEntries(netPlugin.addManifestEntries({ manifest: { 'uses-permission': [] } }));
  assert.equal(manifest.manifest['uses-permission'].filter((p) => p.$['android:name'] === 'android.permission.ACCESS_NETWORK_STATE').length, 1, 'ACCESS_NETWORK_STATE declared once');
  process.stdout.write('Network change recovery build-time config contract PASS\n');
  // Live tracking (PO 14/12/2026): the technician keeps sending positions while in a navigation app, only between
  // "bắt đầu di chuyển" and the check-in. That needs the OS background-location permission and a visible Android
  // foreground-service notification, declared by the expo-location plugin, and the task library.
  const location = base.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-location')[1];
  assert.equal(location.isAndroidBackgroundLocationEnabled, true, 'Android background location is enabled');
  assert.equal(location.isAndroidForegroundServiceEnabled, true, 'Android foreground service (visible notification) is enabled');
  assert.equal(location.isIosBackgroundLocationEnabled, true, 'iOS background location is enabled');
  assert.ok(location.locationAlwaysAndWhenInUsePermission.includes('check-in'), 'the permission text says when background location is used');
  assert.ok(!/không theo dõi vị trí nền/i.test(JSON.stringify(location)), 'the old "no background tracking" promise is gone');
  assert.ok(pkg.dependencies['expo-task-manager'], 'expo-task-manager is a dependency');
  process.stdout.write('Live tracking (background location) build-time config contract PASS\n');
} finally {
  for (const [name, value] of [['EXPO_PUBLIC_MAPTILER_KEY', saved.key], ['FIXHOME_ANDROID_MAPS_API_KEY', saved.google], ['EAS_BUILD_PLATFORM', saved.eas]]) {
    if (value == null) delete process.env[name]; else process.env[name] = value;
  }
}
