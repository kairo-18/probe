package dev.probe.signin;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Encrypted by a key that the device never gives away, like EncryptedSharedPreferences. */
final class TokenStore {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String KEY = "token";
    private final SharedPreferences saved;

    TokenStore(Context context) {
        saved = context.getSharedPreferences("tokens", Context.MODE_PRIVATE);
    }

    boolean exists() {
        return saved.contains("text");
    }

    void save(String token) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, findKey());
        String text = encode(cipher.doFinal(token.getBytes("UTF-8")));
        saved.edit().putString("text", text).putString("vector", encode(cipher.getIV())).commit();
    }

    String read() throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, findKey(), new GCMParameterSpec(128, decode("vector")));
        return new String(cipher.doFinal(decode("text")), "UTF-8");
    }

    void clear() {
        saved.edit().clear().commit();
    }

    private static SecretKey findKey() throws Exception {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        if (store.containsAlias(KEY)) return (SecretKey) store.getKey(KEY, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        int purposes = KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT;
        generator.init(new KeyGenParameterSpec.Builder(KEY, purposes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    private byte[] decode(String name) {
        return Base64.decode(saved.getString(name, ""), Base64.NO_WRAP);
    }
}
