package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPrivateKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/** Coinbase Advanced Trade 실계좌의 조회 전용 포트폴리오. */
final class CoinbaseAccountReader {
    private static final String HOST = "api.coinbase.com";
    private static final String PERMISSIONS = "/api/v3/brokerage/key_permissions";
    private static final String ACCOUNTS = "/api/v3/brokerage/accounts";
    private final String key;
    private final String[] ids;
    private final PrivateKey privateKey;
    private final SecureRandom random = new SecureRandom();

    private CoinbaseAccountReader(String key, String pem) throws GeneralSecurityException {
        this.key = key;
        String[] parts = key.split("/");
        ids = new String[] {parts[1], parts[3]};
        privateKey = parseKey(pem);
    }

    static JSONObject read(String mode, String key, String secret, String passphrase) throws ExchangeHttp.Failure {
        CoinbaseAccountReader reader;
        try {
            if (!"live".equals(mode) || !"".equals(passphrase) || key == null ||
                !key.matches("organizations/[a-zA-Z0-9_-]{1,128}/apiKeys/[a-zA-Z0-9_-]{1,128}") ||
                secret == null || secret.length() > 4096) throw new IllegalArgumentException();
            reader = new CoinbaseAccountReader(key, secret.trim());
        } catch (GeneralSecurityException | RuntimeException e) {
            throw new ExchangeHttp.Failure(400, "Coinbase 실계좌용 CDP 키 이름과 P-256 개인 키를 확인해 주세요.");
        }

        try {
            JSONObject permissions = reader.get(PERMISSIONS, "");
            boolean allowed = Boolean.TRUE.equals(permissions.opt("can_view"))
                && Boolean.FALSE.equals(permissions.opt("can_trade"))
                && Boolean.FALSE.equals(permissions.opt("can_transfer"));
            for (Iterator<String> it = permissions.keys(); it.hasNext();) {
                String field = it.next();
                if (field.startsWith("can_") && !field.equals("can_view")
                    && !Boolean.FALSE.equals(permissions.opt(field))) allowed = false;
            }
            if (!allowed) throw new ExchangeHttp.Failure(403, "Coinbase에서 조회 권한만 부여한 API 키를 사용해 주세요.");
            JSONArray balances = reader.balances();
            return new JSONObject().put("exchange", "coinbase").put("mode", mode).put("connected", true)
                .put("totalEq", "").put("balances", balances).put("positions", new JSONArray())
                .put("updatedAt", System.currentTimeMillis())
                .put("scope", "Coinbase Advanced Trade 키에 허용된 포트폴리오의 현물 잔액(보류액 포함)")
                .put("permissionVerified", true);
        } catch (ExchangeHttp.Failure e) {
            throw e;
        } catch (Exception e) {
            throw invalid();
        }
    }

    private static ExchangeHttp.Failure invalid() {
        return new ExchangeHttp.Failure(502, "Coinbase 계좌 응답을 확인할 수 없습니다.");
    }

    private static String encode(JSONObject json) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(json.toString().getBytes(StandardCharsets.UTF_8));
    }

    private String token(String path) throws JSONException, GeneralSecurityException {
        byte[] nonce = new byte[16];
        random.nextBytes(nonce);
        StringBuilder hex = new StringBuilder();
        for (byte value : nonce) hex.append(Integer.toHexString(256 | (value & 255)).substring(1));
        String header = encode(new JSONObject().put("alg", "ES256").put("typ", "JWT")
            .put("kid", key).put("nonce", hex.toString()));
        long now = System.currentTimeMillis() / 1000;
        String claims = encode(new JSONObject().put("sub", key).put("iss", "cdp")
            .put("nbf", now).put("exp", now + 120).put("uri", "GET " + HOST + path));
        String input = header + "." + claims;
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(privateKey);
        signer.update(input.getBytes(StandardCharsets.US_ASCII));
        return input + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(jose(signer.sign()));
    }

    private JSONObject get(String path, String cursor) throws Exception {
        String url = "https://" + HOST + path;
        if (!cursor.isEmpty()) url += "?cursor=" + URLEncoder.encode(cursor, "UTF-8").replace("*", "%2A").replace("%7E", "~");
        String auth = "Bearer " + token(path);
        Object result;
        try {
            result = ExchangeHttp.get(url, Collections.singletonMap("Authorization", auth));
        } catch (ExchangeHttp.Failure e) {
            if (e.status == 504) throw new ExchangeHttp.Failure(504, "Coinbase 계좌 조회 시간이 초과되었습니다.");
            if (e.status == 401 || e.status == 403 || e.status == 429) {
                throw new ExchangeHttp.Failure(e.status, "Coinbase 계좌 조회 요청이 거절되었습니다.");
            }
            throw invalid();
        }
        if (!(result instanceof JSONObject)) throw invalid();
        JSONObject body = (JSONObject) result;
        if (body.has("error") || body.has("errors") || body.has("error_response") || body.has("message")
            || body.has("code") || (body.has("success") && !Boolean.TRUE.equals(body.opt("success")))) throw invalid();
        Object next = body.opt("cursor");
        if (next instanceof String && ((String) next).contains(auth.substring(auth.lastIndexOf('.') + 1))) throw invalid();
        return body;
    }

    private String checked(Object raw) throws ExchangeHttp.Failure {
        if (!(raw instanceof String)) throw invalid();
        String value = (String) raw;
        for (String id : ids) {
            if (value.equals(id) || (id.length() >= 8 && value.contains(id))) throw invalid();
        }
        return value;
    }

    private String amount(JSONObject field, String ccy) throws ExchangeHttp.Failure {
        if (field == null || !ccy.equals(field.opt("currency"))) throw invalid();
        String value = checked(field.opt("value"));
        if (value.length() > 128 || !value.matches("[0-9]+(?:\\.[0-9]+)?")) throw invalid();
        return value;
    }

    private JSONArray balances() throws Exception {
        JSONArray balances = new JSONArray();
        Set<String> cursors = new HashSet<>();
        Set<String> accounts = new HashSet<>();
        String cursor = "";
        for (int page = 0; page < 100; page++) {
            JSONObject data = get(ACCOUNTS, cursor);
            JSONArray rows = data.optJSONArray("accounts");
            Object size = data.opt("size");
            if (rows == null || rows.length() > 250 || !(data.opt("has_next") instanceof Boolean) ||
                (data.has("size") && (!(size instanceof Number) || ((Number) size).doubleValue() != rows.length()))) {
                throw invalid();
            }
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                String ccy = checked(row.opt("currency"));
                if (!ccy.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,31}")) throw invalid();
                if (row.has("uuid")) {
                    Object id = row.opt("uuid");
                    if (!(id instanceof String) || ((String) id).isEmpty() || !accounts.add((String) id)) throw invalid();
                }
                if ((row.has("platform") && !checked(row.opt("platform")).matches("[A-Z_]+")) ||
                    (row.has("type") && !checked(row.opt("type")).matches("[A-Z_]+"))) throw invalid();
                Object type = row.opt("type");
                if ((row.has("platform") && !"ACCOUNT_PLATFORM_CONSUMER".equals(row.opt("platform"))) ||
                    (row.has("type") && !"FIAT".equals(type) && !"CRYPTO".equals(type) &&
                     !"ACCOUNT_TYPE_FIAT".equals(type) && !"ACCOUNT_TYPE_CRYPTO".equals(type))) continue;
                String available = amount(row.optJSONObject("available_balance"), ccy);
                String hold = amount(row.optJSONObject("hold"), ccy);
                String eq = checked(new BigDecimal(available).add(new BigDecimal(hold)).toPlainString());
                balances.put(new JSONObject().put("ccy", ccy).put("eq", eq).put("availBal", available));
            }
            if (Boolean.FALSE.equals(data.opt("has_next"))) return balances;
            cursor = checked(data.opt("cursor"));
            if (rows.length() == 0 || !cursor.matches("[!-~]{1,1024}") || !cursors.add(cursor)) throw invalid();
        }
        throw invalid();
    }

    // 두 키 형식의 공통 ECPrivateKey 구조를 읽고 명명된 곡선이 P-256인지 확인한다.
    private static PrivateKey parseKey(String pem) throws GeneralSecurityException {
        boolean sec1 = pem.startsWith("-----BEGIN EC PRIVATE KEY-----");
        String label = sec1 ? "EC PRIVATE KEY" : "PRIVATE KEY";
        String begin = "-----BEGIN " + label + "-----";
        String end = "-----END " + label + "-----";
        if (!pem.matches(begin + "\\r?\\n[A-Za-z0-9+/=\\r\\n]+\\r?\\n" + end)) throw new IllegalArgumentException();
        String body = pem.substring(begin.length(), pem.length() - end.length()).replace("\r", "").replace("\n", "");
        ByteBuffer der = ByteBuffer.wrap(Base64.getDecoder().decode(body));
        byte[] p256 = {42, (byte) 134, 72, (byte) 206, 61, 3, 1, 7};
        if (!sec1) {
            ByteBuffer info = readDer(der, 0x30);
            requireEnd(der);
            expect(info, 2, new byte[] {0});
            ByteBuffer algorithm = readDer(info, 0x30);
            expect(algorithm, 6, new byte[] {42, (byte) 134, 72, (byte) 206, 61, 2, 1});
            expect(algorithm, 6, p256);
            requireEnd(algorithm);
            der = readDer(info, 4);
            requireEnd(info);
        }
        ByteBuffer ec = readDer(der, 0x30);
        requireEnd(der);
        expect(ec, 2, new byte[] {1});
        ByteBuffer scalar = readDer(ec, 4);
        if (scalar.remaining() != 32) throw new IllegalArgumentException();
        if (sec1 || (ec.hasRemaining() && (ec.get(ec.position()) & 255) == 0xa0)) {
            ByteBuffer params = readDer(ec, 0xa0);
            expect(params, 6, p256);
            requireEnd(params);
        }
        if (ec.hasRemaining()) {
            ByteBuffer pub = readDer(ec, 0xa1);
            ByteBuffer point = readDer(pub, 3);
            if (point.get() != 0 || (point.remaining() != 65 && point.remaining() != 33)) throw new IllegalArgumentException();
            requireEnd(pub);
        }
        requireEnd(ec);
        AlgorithmParameters params = AlgorithmParameters.getInstance("EC");
        params.init(new ECGenParameterSpec("secp256r1"));
        ECParameterSpec curve = params.getParameterSpec(ECParameterSpec.class);
        BigInteger s = new BigInteger(1, scalar.array());
        if (s.signum() == 0 || s.compareTo(curve.getOrder()) >= 0) throw new IllegalArgumentException();
        return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(s, curve));
    }

    private static ByteBuffer readDer(ByteBuffer source, int tag) {
        if ((source.get() & 255) != tag) throw new IllegalArgumentException();
        int length = source.get() & 255;
        if (length == 0x81) {
            length = source.get() & 255;
            if (length < 128) throw new IllegalArgumentException();
        } else if (length >= 128) throw new IllegalArgumentException();
        byte[] field = new byte[length];
        source.get(field);
        return ByteBuffer.wrap(field);
    }

    private static void requireEnd(ByteBuffer source) {
        if (source.hasRemaining()) throw new IllegalArgumentException();
    }

    private static void expect(ByteBuffer source, int tag, byte[] expected) {
        if (!Arrays.equals(readDer(source, tag).array(), expected)) throw new IllegalArgumentException();
    }

    // DER INTEGER의 부호 바이트를 제거하고 JOSE r || s를 각 32바이트로 맞춘다.
    private static byte[] jose(byte[] signature) {
        ByteBuffer der = ByteBuffer.wrap(signature);
        ByteBuffer pair = readDer(der, 0x30);
        requireEnd(der);
        byte[] result = new byte[64];
        for (int offset = 0; offset < 64; offset += 32) {
            byte[] part = readDer(pair, 2).array();
            int start = part[0] == 0 ? 1 : 0;
            int size = part.length - start;
            if (part[0] < 0 || size < 1 || size > 32) throw new IllegalArgumentException();
            System.arraycopy(part, start, result, offset + 32 - size, size);
        }
        requireEnd(pair);
        return result;
    }
}
