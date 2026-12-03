package com.steelridge.game.lan;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Phone-to-phone networking for Wi-Fi games, with no Android dependencies so it can be
 * tested on a desktop JVM. The host listens on TCP and broadcasts a UDP beacon every
 * second so joining phones can list the game. Messages are one line of JSON each.
 */
public class LanCore {
    public static final int PORT = 7350;
    public static final int BEACON_PORT = 7351;
    static final String BEACON_TAG = "SRLAN1 ";
    static final int CONNECT_TIMEOUT_MS = 4000;

    public interface Listener {
        void onPeer(int peer, boolean joined);

        /** A line from a peer (host side) or from the host (peer is -1). */
        void onMessage(int peer, String data);

        void onFound(String addr, String info);

        /** The connection to the host ended. */
        void onClosed();
    }

    private final Listener listener;

    // Hosting
    private ServerSocket server;
    private final Map<Integer, Conn> peers = new ConcurrentHashMap<>();
    private final AtomicInteger nextPeer = new AtomicInteger(1);
    private volatile String beaconInfo = "{}";
    private DatagramSocket beaconSocket;

    // Finding games
    private DatagramSocket scanSocket;

    // Joined
    private Conn host;

    public LanCore(Listener listener) {
        this.listener = listener;
    }

    /** One TCP connection: a reader thread, and a writer thread fed from a queue. */
    private static final class Conn {
        final Socket socket;
        final LinkedBlockingQueue<String> out = new LinkedBlockingQueue<>();
        volatile boolean open = true;

        Conn(Socket socket) {
            this.socket = socket;
        }

        void start(LineHandler onLine, Runnable onEnd) {
            Thread reader = new Thread(() -> {
                try (BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while (open && (line = in.readLine()) != null) {
                        if (!line.isEmpty()) onLine.handle(line);
                    }
                } catch (IOException ignored) {
                    // Connection dropped
                } catch (RuntimeException e) {
                    // A bad message or a listener error ends this connection, not the app
                } finally {
                    close();
                    safe(onEnd);
                }
            }, "lan-read");
            Thread writer = new Thread(() -> {
                try (BufferedWriter w = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8))) {
                    while (open) {
                        String line = out.poll(500, TimeUnit.MILLISECONDS);
                        if (line == null) continue;
                        w.write(line);
                        w.write('\n');
                        // Send everything queued in one go
                        String more;
                        while ((more = out.poll()) != null) {
                            w.write(more);
                            w.write('\n');
                        }
                        w.flush();
                    }
                } catch (IOException | InterruptedException | RuntimeException ignored) {
                    // Connection dropped or closing
                } finally {
                    close();
                }
            }, "lan-write");
            reader.setDaemon(true);
            writer.setDaemon(true);
            reader.start();
            writer.start();
        }

        void send(String line) {
            if (open) out.offer(line);
        }

        void close() {
            open = false;
            try {
                socket.close();
            } catch (IOException ignored) {
                // Already closed
            }
        }
    }

    private interface LineHandler {
        void handle(String line);
    }

    private static void safe(Runnable r) {
        try {
            r.run();
        } catch (RuntimeException ignored) {
            // Never let a callback take a network thread (and the app) down
        }
    }

    // ---- Hosting ----

    /** Opens a game and returns the addresses other players can type in to join. */
    public synchronized List<String> host(String info) throws IOException {
        stopHost();
        beaconInfo = info;
        ServerSocket ss = new ServerSocket();
        ss.setReuseAddress(true);
        ss.bind(new InetSocketAddress(PORT));
        server = ss;
        Thread accept = new Thread(() -> {
            while (!ss.isClosed()) {
                try {
                    Socket s = ss.accept();
                    s.setTcpNoDelay(true);
                    int id = nextPeer.getAndIncrement();
                    Conn c = new Conn(s);
                    peers.put(id, c);
                    listener.onPeer(id, true);
                    c.start(line -> listener.onMessage(id, line), () -> {
                        if (peers.remove(id) != null) listener.onPeer(id, false);
                    });
                } catch (IOException e) {
                    // Server closed
                } catch (RuntimeException e) {
                    // Keep accepting other players
                }
            }
        }, "lan-accept");
        accept.setDaemon(true);
        accept.start();

        DatagramSocket bs = new DatagramSocket();
        bs.setBroadcast(true);
        beaconSocket = bs;
        Thread beacon = new Thread(() -> {
            while (!bs.isClosed()) {
                byte[] data = (BEACON_TAG + beaconInfo).getBytes(StandardCharsets.UTF_8);
                for (InetAddress a : broadcastAddresses()) {
                    try {
                        bs.send(new DatagramPacket(data, data.length, a, BEACON_PORT));
                    } catch (IOException | RuntimeException ignored) {
                        // That network may be down; try the others
                    }
                }
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }, "lan-beacon");
        beacon.setDaemon(true);
        beacon.start();
        return localAddresses();
    }

    public void advertise(String info) {
        beaconInfo = info;
    }

    public void hostSend(int peer, String data) {
        Conn c = peers.get(peer);
        if (c != null) c.send(data);
    }

    public void hostBroadcast(String data) {
        for (Conn c : peers.values()) c.send(data);
    }

    public synchronized void stopHost() {
        if (beaconSocket != null) beaconSocket.close();
        beaconSocket = null;
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
                // Already closed
            }
        }
        server = null;
        for (Conn c : peers.values()) c.close();
        peers.clear();
    }

    // ---- Finding games ----

    public synchronized void scanStart() throws IOException {
        scanStop();
        DatagramSocket s = new DatagramSocket(null);
        s.setReuseAddress(true);
        s.setBroadcast(true);
        s.bind(new InetSocketAddress(BEACON_PORT));
        scanSocket = s;
        Thread t = new Thread(() -> {
            byte[] buf = new byte[4096];
            while (!s.isClosed()) {
                try {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    s.receive(p);
                    String msg = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                    if (msg.startsWith(BEACON_TAG)) {
                        listener.onFound(p.getAddress().getHostAddress(), msg.substring(BEACON_TAG.length()));
                    }
                } catch (IOException e) {
                    // Socket closed
                } catch (RuntimeException e) {
                    // Ignore that packet
                }
            }
        }, "lan-scan");
        t.setDaemon(true);
        t.start();
    }

    public synchronized void scanStop() {
        if (scanSocket != null) scanSocket.close();
        scanSocket = null;
    }

    // ---- Joining ----

    /** Connects to a host; accepts "1.2.3.4" or "1.2.3.4:port". Blocks up to a few seconds. */
    public void connect(String address) throws IOException {
        disconnect();
        String hostName = address.trim();
        int port = PORT;
        int colon = hostName.lastIndexOf(':');
        if (colon > 0 && hostName.indexOf(':') == colon) {
            try {
                port = Integer.parseInt(hostName.substring(colon + 1));
            } catch (NumberFormatException e) {
                throw new IOException("Bad port in " + address);
            }
            hostName = hostName.substring(0, colon);
        }
        if (port < 1 || port > 65535) throw new IOException("Bad port in " + address);
        Socket s = new Socket();
        s.connect(new InetSocketAddress(hostName, port), CONNECT_TIMEOUT_MS);
        s.setTcpNoDelay(true);
        Conn c = new Conn(s);
        host = c;
        c.start(line -> listener.onMessage(-1, line), () -> {
            if (host == c) listener.onClosed();
        });
    }

    public void send(String data) {
        Conn c = host;
        if (c != null) c.send(data);
    }

    public void disconnect() {
        Conn c = host;
        host = null;
        if (c != null) c.close();
    }

    public void shutdown() {
        stopHost();
        scanStop();
        disconnect();
    }

    // ---- Addresses ----

    /** This device's IPv4 addresses on Wi-Fi, hotspot or Ethernet. */
    public static List<String> localAddresses() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address) out.add(a.getHostAddress());
                }
            }
        } catch (IOException ignored) {
            // No networks
        }
        return out;
    }

    /** Where to send beacons: the general broadcast address plus each network's own. */
    static List<InetAddress> broadcastAddresses() {
        List<InetAddress> out = new ArrayList<>();
        try {
            out.add(InetAddress.getByName("255.255.255.255"));
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b != null && !out.contains(b)) out.add(b);
                }
            }
        } catch (IOException ignored) {
            // Use what we have
        }
        return out;
    }
}
