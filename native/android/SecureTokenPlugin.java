package ai.nexus.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SecureToken")
public class SecureTokenPlugin extends Plugin {
    private static final String KEY_ALIAS = "nexus_access_token_aes_v1";
    private static final String PREFS = "nexus_secure_token_v1";
    private static final String CIPHER = "AES/GCM/NoPadding";

    @PluginMethod
    public void save(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.reject("Token is required.");
            return;
        }
        try {
            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] encrypted = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            boolean saved = getContext().getSharedPreferences(PREFS, 0).edit()
                .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .commit();
            if (!saved) {
                call.reject("Secure token storage could not commit the encrypted token.");
                return;
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Secure token storage failed.", error);
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        try {
            android.content.SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
            String ivValue = prefs.getString("iv", null);
            String encryptedValue = prefs.getString("ciphertext", null);
            JSObject result = new JSObject();
            if (ivValue == null || encryptedValue == null) {
                result.put("token", "");
                call.resolve(result);
                return;
            }
            byte[] iv = Base64.decode(ivValue, Base64.NO_WRAP);
            byte[] encrypted = Base64.decode(encryptedValue, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
            String token = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
            result.put("token", token);
            call.resolve(result);
        } catch (Exception error) {
            clearStoredToken();
            call.reject("Secure token could not be decrypted; stored token was cleared.", error);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        try {
            clearStoredToken();
            call.resolve();
        } catch (Exception error) {
            call.reject("Secure token storage could not be cleared.", error);
        }
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    private void clearStoredToken() {
        boolean cleared = getContext().getSharedPreferences(PREFS, 0).edit().clear().commit();
        if (!cleared) throw new IllegalStateException("Secure token storage could not clear preferences.");
    }
}
