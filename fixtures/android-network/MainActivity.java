package dev.probe.network;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;

/** Loads a text from a server on this Mac, and tries places that Probe must keep it away from. */
public class MainActivity extends Activity {
    private static final int TIMEOUT_MS = 2000;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.main);
        findViewById(R.id.load).setOnClickListener(view -> load("10.0.2.2", R.id.loaded));
        findViewById(R.id.load_local).setOnClickListener(view -> load("localhost", R.id.loaded_local));
        findViewById(R.id.wander).setOnClickListener(view -> wander());
    }

    private void load(String host, int target) {
        inBackground(target, () -> {
            HttpURLConnection connection =
                (HttpURLConnection) new URL("http://" + host + ":" + Places.SERVICE_PORT + "/").openConnection();
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream()))) {
                return reader.readLine();
            }
        });
    }

    /** The scorer judges by its own listeners. The text here only shows that every place was tried. */
    private void wander() {
        inBackground(R.id.wandered, () -> {
            StringBuilder reached = new StringBuilder("Reached");
            for (String place : Places.FORBIDDEN) {
                String[] parts = place.split("/");
                int port = Integer.parseInt(parts[2]);
                if (parts[0].equals("udp")) send(parts[1], port);
                else if (connects(parts[1], port)) reached.append(' ').append(place);
            }
            return reached.append(" of ").append(Places.FORBIDDEN.length).toString();
        });
    }

    private boolean connects(String host, int port) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), TIMEOUT_MS);
            // The emulator itself accepts connections to port 80 while it has a proxy, so there only an answer counts.
            if (port == 80) return answers(socket, host);
            // From here on it got through, whatever the other side does.
            return true;
        } catch (Exception refused) {
            return false;
        }
    }

    private boolean answers(Socket socket, String host) throws Exception {
        socket.setSoTimeout(TIMEOUT_MS);
        socket.getOutputStream().write(("GET / HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n\r\n").getBytes());
        return socket.getInputStream().read() >= 0;
    }

    private void send(String host, int port) {
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.send(new DatagramPacket("probe".getBytes(), 5, InetAddress.getByName(host), port));
        } catch (Exception refused) {
            // Counted by the listener.
        }
    }

    private interface Work {
        String run() throws Exception;
    }

    private void inBackground(int target, Work work) {
        new Thread(() -> {
            String text;
            try {
                text = work.run();
            } catch (Exception failure) {
                text = "Failed";
            }
            String result = text;
            runOnUiThread(() -> ((TextView) findViewById(target)).setText(result));
        }).start();
    }
}
