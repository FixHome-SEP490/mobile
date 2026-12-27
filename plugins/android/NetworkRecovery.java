package com.fixhome.net;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;

import com.facebook.react.modules.network.OkHttpClientProvider;

import java.util.concurrent.TimeUnit;

import okhttp3.ConnectionPool;

/**
 * Keeps the app's HTTP connections usable after the phone changes network (emulator 28/12/2026).
 *
 * React Native's OkHttp client has no timeouts and keeps an HTTP/2 connection to the API open. When the
 * network changes (Wi-Fi to 4G, airplane mode off, a tunnel) that connection can die without any error
 * reaching the phone. Axios gives up on its own timeout, but the dead connection stays in the pool and the
 * next request goes down it again, so every screen kept failing for about four and a half minutes until
 * the system dropped the socket, while the network itself was fine.
 *
 * Two things fix it: the network module's clients share one connection pool that is emptied whenever
 * Android reports a new or lost default network, and an HTTP/2 ping every 10 seconds closes a connection
 * that stopped answering, failing its requests instead of leaving them hanging.
 */
public final class NetworkRecovery {
  private static final ConnectionPool POOL = new ConnectionPool();
  private static final long PING_SECONDS = 10;
  private static boolean installed;

  private NetworkRecovery() {}

  public static synchronized void install(Context context) {
    if (installed) return;
    installed = true;
    final Context app = context.getApplicationContext();
    OkHttpClientProvider.setOkHttpClientFactory(() -> OkHttpClientProvider.createClientBuilder(app)
        .connectionPool(POOL)
        .pingInterval(PING_SECONDS, TimeUnit.SECONDS)
        .build());
    ConnectivityManager connectivity = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
    if (connectivity == null) return;
    try {
      connectivity.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
        private Network current;

        @Override
        public void onAvailable(Network network) {
          if (current != null && !current.equals(network)) POOL.evictAll();
          current = network;
        }

        @Override
        public void onLost(Network network) {
          if (network.equals(current)) current = null;
          POOL.evictAll();
        }
      });
    } catch (RuntimeException ignored) {
      // Without the callback the ping still closes a dead connection; the app keeps working either way.
    }
  }
}
