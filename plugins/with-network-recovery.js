// HTTP connections recover right after the phone changes network (emulator 28/12/2026).
//
// After airplane mode was turned off every screen failed for about four and a half minutes: React
// Native's OkHttp kept sending requests down an HTTP/2 connection that had died with the old network.
// plugins/android/NetworkRecovery.java gives the network module a shared connection pool that is emptied
// when Android reports a new or lost default network, and an HTTP/2 ping that closes a silent connection.
//
// Three things go into the native project at prebuild:
//   1. the Java source, copied to app/src/main/java/com/fixhome/net/;
//   2. AndroidManifest: ACCESS_NETWORK_STATE, needed to hear about network changes;
//   3. MainApplication.onCreate: NetworkRecovery.install(this), before React Native creates its client.
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('expo/config-plugins');

const JAVA_PACKAGE = 'com.fixhome.net';
const SOURCES = ['NetworkRecovery.java'];
const NETWORK_STATE = 'android.permission.ACCESS_NETWORK_STATE';
const MARKER = '// FixHome network recovery (plugins/with-network-recovery.js)';
const INSTALL = `${JAVA_PACKAGE}.NetworkRecovery.install(this)`;

/** Adds the network state permission once. */
function addManifestEntries(manifest) {
  const root = manifest.manifest;
  root['uses-permission'] = root['uses-permission'] ?? [];
  if (!root['uses-permission'].some((p) => p.$?.['android:name'] === NETWORK_STATE)) {
    root['uses-permission'].push({ $: { 'android:name': NETWORK_STATE } });
  }
  return manifest;
}

/** Adds the install call right after super.onCreate() in MainApplication.kt, once. */
function addInstallCall(contents) {
  if (contents.includes(MARKER)) return contents;
  const anchor = /super\.onCreate\(\)\s*\n/;
  if (!anchor.test(contents)) throw new Error('with-network-recovery: super.onCreate() not found in MainApplication');
  return contents.replace(anchor, (match) => `${match}    ${MARKER}\n    ${INSTALL}\n`);
}

function copySources(projectRoot, platformProjectRoot) {
  const target = path.join(platformProjectRoot, 'app', 'src', 'main', 'java', ...JAVA_PACKAGE.split('.'));
  fs.mkdirSync(target, { recursive: true });
  for (const file of SOURCES) fs.copyFileSync(path.join(projectRoot, 'plugins', 'android', file), path.join(target, file));
}

const withNetworkRecovery = (config) => {
  config = withDangerousMod(config, ['android', (mod) => {
    copySources(mod.modRequest.projectRoot, mod.modRequest.platformProjectRoot);
    return mod;
  }]);
  config = withAndroidManifest(config, (mod) => {
    mod.modResults = addManifestEntries(mod.modResults);
    return mod;
  });
  config = withMainApplication(config, (mod) => {
    if (mod.modResults.language !== 'kt') throw new Error('with-network-recovery: MainApplication must be Kotlin');
    mod.modResults.contents = addInstallCall(mod.modResults.contents);
    return mod;
  });
  return config;
};

module.exports = withNetworkRecovery;
module.exports.SOURCES = SOURCES;
module.exports.INSTALL = INSTALL;
module.exports.addManifestEntries = addManifestEntries;
module.exports.addInstallCall = addInstallCall;
module.exports.copySources = copySources;
