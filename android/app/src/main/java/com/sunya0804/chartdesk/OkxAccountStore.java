package com.sunya0804.chartdesk;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** 서버가 다시 만들어져도 거래소와 모드마다 항상 같은 인스턴스를 잠근다. */
enum OkxAccountStore {
    DEMO("okx", "demo"), LIVE("okx", "live"),
    BINANCE_DEMO("binance", "demo"), BINANCE_LIVE("binance", "live"),
    BYBIT_DEMO("bybit", "demo"), BYBIT_LIVE("bybit", "live"),
    BITGET_DEMO("bitget", "demo"), BITGET_LIVE("bitget", "live"),
    GATE_DEMO("gate", "demo"), GATE_LIVE("gate", "live"),
    COINBASE_LIVE("coinbase", "live"),
    UPBIT_LIVE("upbit", "live"),
    BITHUMB_LIVE("bithumb", "live");

    private static final int IV_BYTES = 12;
    private static final String PROVIDER = "AndroidKeyStore";
    final String exchange;
    final String mode;
    private final String alias;
    private volatile long revision;

    OkxAccountStore(String exchange, String mode) {
        this.exchange = exchange;
        this.mode = mode;
        // 기존 OKX 파일명, Keystore 별칭, GCM AAD가 모두 이 문자열을 사용한다.
        this.alias = "chartdesk.exchange." + exchange + ".v1." + mode;
    }

    static OkxAccountStore find(String exchange, String mode) {
        for (OkxAccountStore store : values()) {
            if (store.exchange.equals(exchange) && store.mode.equals(mode)) return store;
        }
        return null;
    }

    long revision() {
        return revision;
    }

    private Path file(Context context) throws IOException {
        File dir = context.getNoBackupFilesDir();
        if (dir == null) throw new IOException();
        return new File(dir, alias).toPath();
    }

    private SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(alias, null);
        if (key != null) return key;
        if (!create) throw new GeneralSecurityException();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    boolean connected(Context context) throws IOException {
        return Files.isRegularFile(file(context));
    }

    JSONObject load(Context context) throws IOException, GeneralSecurityException, JSONException {
        byte[] record = Files.readAllBytes(file(context));
        if (record.length < IV_BYTES + 16) throw new IOException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, record, 0, IV_BYTES));
        cipher.updateAAD(alias.getBytes(StandardCharsets.UTF_8));
        byte[] plain = cipher.doFinal(record, IV_BYTES, record.length - IV_BYTES);
        try {
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        } finally {
            Arrays.fill(plain, (byte) 0);
        }
    }

    void save(Context context, JSONObject credentials) throws IOException, GeneralSecurityException {
        Path target = file(context);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        // 기존 파일이 있으면 일시적인 Keystore 장애 중에 복호화 키를 재생성하지 않는다.
        cipher.init(Cipher.ENCRYPT_MODE, key(Files.notExists(target)));
        cipher.updateAAD(alias.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        if (iv.length != IV_BYTES) throw new GeneralSecurityException();
        byte[] plain = credentials.toString().getBytes(StandardCharsets.UTF_8);
        byte[] encrypted;
        try {
            encrypted = cipher.doFinal(plain);
        } finally {
            Arrays.fill(plain, (byte) 0);
        }

        // 같은 디렉터리에 IV와 인증 태그가 포함된 암호문만 쓴다. 교체 실패 시 기존 파일을 유지한다.
        Path pending = target.resolveSibling(alias + ".new");
        try {
            try (FileOutputStream out = new FileOutputStream(pending.toFile())) {
                out.write(iv);
                out.write(encrypted);
                out.getFD().sync();
            }
            Files.move(pending, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            revision++;
        } catch (IOException failed) {
            Files.deleteIfExists(pending);
            throw failed;
        }
    }

    void clear(Context context) throws IOException {
        Path target = file(context);
        Files.deleteIfExists(target.resolveSibling(alias + ".new"));
        Files.deleteIfExists(target);
        revision++;
    }
}
