package dev.probe.signin;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Scanner;
import org.json.JSONObject;

/** Notes behind a sign-in. The refresh token outlives the app, and a new access token is needed at every start. */
public class MainActivity extends Activity {
    private TokenStore tokens;
    private int noteCount;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        tokens = new TokenStore(this);
        if (tokens.exists()) showHome();
        else showSignIn("");
    }

    private void showSignIn(String problem) {
        setContentView(R.layout.sign_in);
        text(R.id.problem).setText(problem);
        findViewById(R.id.sign_in).setOnClickListener(view -> inBackground(() -> {
            JSONObject given = new JSONObject();
            given.put("name", text(R.id.name).getText().toString());
            given.put("password", text(R.id.password).getText().toString());
            tokens.save(send("/sign-in", given).getString("refreshToken"));
            runOnUiThread(this::showHome);
        }));
    }

    private void showHome() {
        setContentView(R.layout.home);
        findViewById(R.id.add).setOnClickListener(view -> addNote());
        findViewById(R.id.sign_out).setOnClickListener(view -> {
            tokens.clear();
            showSignIn("");
        });
        inBackground(() -> {
            JSONObject given = new JSONObject();
            given.put("refreshToken", tokens.read());
            JSONObject session = send("/refresh", given);
            tokens.save(session.getString("refreshToken"));
            String account = "Signed in as " + session.getString("email");
            runOnUiThread(() -> text(R.id.account).setText(account));
        });
    }

    /** Correct for the first note. The broken build then counts one too many. */
    private void addNote() {
        noteCount++;
        int shown = Variant.IS_BROKEN && noteCount > 1 ? noteCount + 1 : noteCount;
        text(R.id.status).setText(shown == 1 ? "1 note" : shown + " notes");
    }

    private TextView text(int id) {
        return findViewById(id);
    }

    private JSONObject send(String path, JSONObject body) throws Exception {
        URL url = new URL("http://localhost:" + Variant.SERVER_PORT + path);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setDoOutput(true);
        try (OutputStream output = connection.getOutputStream()) {
            output.write(body.toString().getBytes("UTF-8"));
        }
        if (connection.getResponseCode() == 401) throw new SecurityException();
        try (Scanner answer = new Scanner(connection.getInputStream(), "UTF-8").useDelimiter("\\A")) {
            return new JSONObject(answer.next());
        }
    }

    private interface Work {
        void run() throws Exception;
    }

    private void inBackground(Work work) {
        new Thread(() -> {
            try {
                work.run();
            } catch (SecurityException refused) {
                tokens.clear();
                runOnUiThread(() -> showSignIn("Sign in to go on"));
            } catch (Exception failure) {
                runOnUiThread(() -> {
                    TextView problem = findViewById(R.id.problem);
                    (problem == null ? text(R.id.account) : problem).setText("The server cannot be reached");
                });
            }
        }).start();
    }
}
