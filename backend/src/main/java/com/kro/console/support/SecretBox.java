package com.kro.console.support;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Encrypts cluster tokens with AES-256-GCM before they are stored. The key never goes to the database, so a stolen
 * backup holds no usable token. Text is bound to its owner: a token copied to another cluster's row does not open.
 */
@Component
public class SecretBox {
    private static final String LOCAL = "jdbc:h2:file:";
    private static final int IV = 12;
    private final Map<String, SecretKeySpec> keys = new LinkedHashMap<>(); // the first one encrypts
    private final SecureRandom random = new SecureRandom();

    public SecretBox(KroProperties properties, @Value("${spring.datasource.url}") String database) {
        String key = properties.encryption().key();
        add(key.isBlank() && !properties.production() && database.startsWith(LOCAL) ? localKey(database) : key, "KRO_ENCRYPTION_KEY");
        properties.encryption().oldKeys().forEach(k -> add(k, "KRO_ENCRYPTION_OLD_KEYS"));
    }

    /** The local H2 database gets its own key in a file next to it, so tokens work without any setup. */
    private String localKey(String database) {
        Path file = Path.of(database.substring(LOCAL.length()).split(";")[0]).toAbsolutePath().normalize().resolveSibling("encryption.key");
        try {
            if (!Files.exists(file)) {
                byte[] key = new byte[32];
                random.nextBytes(key);
                Files.createDirectories(file.getParent());
                Files.writeString(file, Base64.getEncoder().encodeToString(key));
            }
            return Files.readString(file);
        } catch (IOException e) {
            throw new UncheckedIOException("The local encryption key " + file + " cannot be read or created.", e);
        }
    }

    private void add(String text, String setting) {
        if (text.isBlank()) {
            return;
        }
        byte[] key;
        try {
            key = Base64.getDecoder().decode(text.trim());
        } catch (IllegalArgumentException e) {
            key = new byte[0];
        }
        if (key.length != 32) {
            throw new IllegalStateException(setting + " must be 32 random bytes in base64.");
        }
        try {
            String id = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key), 0, 4);
            keys.putIfAbsent(id, new SecretKeySpec(key, "AES"));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    public boolean ready() {
        return !keys.isEmpty();
    }

    /** True when the text was encrypted with the newest key. */
    public boolean current(String sealed) {
        return ready() && sealed.startsWith("v1." + keys.keySet().iterator().next() + ".");
    }

    public String seal(String text, String owner) {
        if (!ready()) {
            throw ApiException.conflict("Secrets cannot be stored yet. Set KRO_ENCRYPTION_KEY on the backend and restart it.");
        }
        var key = keys.entrySet().iterator().next();
        byte[] iv = new byte[IV];
        random.nextBytes(iv);
        try {
            byte[] body = cipher(Cipher.ENCRYPT_MODE, key.getValue(), iv, owner).doFinal(text.getBytes(StandardCharsets.UTF_8));
            return "v1." + key.getKey() + "." + Base64.getEncoder().encodeToString(ByteBuffer.allocate(IV + body.length).put(iv).put(body).array());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    public String open(String sealed, String owner) {
        List<String> parts = List.of(sealed.split("\\.", 3));
        SecretKeySpec key = parts.size() == 3 ? keys.get(parts.get(1)) : null;
        if (key == null) {
            throw new IllegalStateException("The token of " + owner + " was encrypted with a key this backend does not have. Add it to KRO_ENCRYPTION_OLD_KEYS.");
        }
        byte[] all = Base64.getDecoder().decode(parts.get(2));
        try {
            return new String(cipher(Cipher.DECRYPT_MODE, key, Arrays.copyOf(all, IV), owner).doFinal(all, IV, all.length - IV), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("The stored token of " + owner + " was altered.", e);
        }
    }

    private static Cipher cipher(int mode, SecretKeySpec key, byte[] iv, String owner) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode, key, new GCMParameterSpec(128, iv));
        c.updateAAD(owner.getBytes(StandardCharsets.UTF_8));
        return c;
    }
}
