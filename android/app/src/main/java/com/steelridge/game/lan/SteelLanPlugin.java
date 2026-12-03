package com.steelridge.game.lan;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Wi-Fi games for the web layer (src/net/link.ts). Incoming game messages are batched
 * and handed over every 16 ms, so a host with many players doesn't flood the bridge.
 */
@CapacitorPlugin(name = "SteelLan")
public class SteelLanPlugin extends Plugin implements LanCore.Listener {
    private LanCore core;
    private final ConcurrentLinkedQueue<JSObject> inbox = new ConcurrentLinkedQueue<>();
    private ScheduledExecutorService flusher;
    private WifiManager.MulticastLock multicast;

    @Override
    public void load() {
        core = new LanCore(this);
        flusher = Executors.newSingleThreadScheduledExecutor();
        flusher.scheduleAtFixedRate(this::flush, 16, 16, TimeUnit.MILLISECONDS);
    }

    // Runs on a timer: if it ever threw, the timer would stop delivering messages for good
    private void flush() {
        try {
            if (inbox.isEmpty()) return;
            JSArray items = new JSArray();
            JSObject m;
            while ((m = inbox.poll()) != null) items.put(m);
            JSObject o = new JSObject();
            o.put("items", items);
            notifyListeners("messages", o);
        } catch (RuntimeException e) {
            Log.w("SteelLan", "Dropped a batch of messages", e);
        }
    }

    private void tell(String event, JSObject data) {
        try {
            notifyListeners(event, data);
        } catch (RuntimeException e) {
            Log.w("SteelLan", "Could not deliver " + event, e);
        }
    }

    // ---- Hosting ----

    @PluginMethod
    public void host(PluginCall call) {
        String info = call.getString("info", "{}");
        new Thread(() -> {
            try {
                List<String> addresses = core.host(info);
                JSArray list = new JSArray();
                for (String a : addresses) list.put(a);
                JSObject r = new JSObject();
                r.put("addresses", list);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Could not open a game: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void advertise(PluginCall call) {
        core.advertise(call.getString("info", "{}"));
        call.resolve();
    }

    @PluginMethod
    public void hostSend(PluginCall call) {
        Integer peer = call.getInt("peer");
        String data = call.getString("data");
        if (peer != null && data != null) core.hostSend(peer, data);
        call.resolve();
    }

    @PluginMethod
    public void hostBroadcast(PluginCall call) {
        String data = call.getString("data");
        if (data != null) core.hostBroadcast(data);
        call.resolve();
    }

    @PluginMethod
    public void hostClose(PluginCall call) {
        // Let the goodbye message go out before the sockets close
        new Thread(() -> {
            try {
                Thread.sleep(200);
            } catch (InterruptedException ignored) {
                // Close now
            }
            core.stopHost();
        }).start();
        call.resolve();
    }

    // ---- Finding games ----

    @PluginMethod
    public void scanStart(PluginCall call) {
        try {
            // Many phones drop broadcast packets unless an app asks for them
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null && multicast == null) {
                multicast = wifi.createMulticastLock("steelridge-lan");
                multicast.setReferenceCounted(false);
                multicast.acquire();
            }
            core.scanStart();
            call.resolve();
        } catch (Exception e) {
            // e.g. another app holds the port; joining by address still works
            call.reject("Could not look for games: " + e.getMessage());
        }
    }

    @PluginMethod
    public void scanStop(PluginCall call) {
        core.scanStop();
        if (multicast != null) {
            multicast.release();
            multicast = null;
        }
        call.resolve();
    }

    // ---- Joining ----

    @PluginMethod
    public void connect(PluginCall call) {
        String host = call.getString("host");
        if (host == null) {
            call.reject("No address");
            return;
        }
        new Thread(() -> {
            try {
                core.connect(host);
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not connect: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data");
        if (data != null) core.send(data);
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        new Thread(() -> {
            try {
                Thread.sleep(200);
            } catch (InterruptedException ignored) {
                // Close now
            }
            core.disconnect();
        }).start();
        call.resolve();
    }

    // ---- From the network ----

    @Override
    public void onPeer(int peer, boolean joined) {
        flush();
        JSObject o = new JSObject();
        o.put("peer", peer);
        o.put("joined", joined);
        tell("peer", o);
    }

    @Override
    public void onMessage(int peer, String data) {
        JSObject o = new JSObject();
        o.put("peer", peer);
        o.put("data", data);
        inbox.add(o);
    }

    @Override
    public void onFound(String addr, String info) {
        JSObject o = new JSObject();
        o.put("addr", addr);
        o.put("info", info);
        tell("found", o);
    }

    @Override
    public void onClosed() {
        flush();
        tell("closed", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        core.shutdown();
        flusher.shutdownNow();
        if (multicast != null) multicast.release();
    }
}
