package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.Iterator;
import java.util.Locale;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;

/** 거래소 계좌 화면 전용. 자격 증명과 조회 결과를 보관하지 않는다. */
final class OkxAccountReader {
    private static final String BASE = "https://openapi.okx.com";
    private static final int TIMEOUT_MS = 10_000;
    private static final int MAX_BYTES = 4 * 1024 * 1024;
    private static final DateTimeFormatter STAMP = DateTimeFormatter
        .ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC);
    private static final Pattern SYMBOL = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}");
    private static final Pattern DECIMAL = Pattern.compile("[+-]?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?");

    private enum Endpoint {
        CONFIG("/api/v5/account/config"),
        BALANCE("/api/v5/account/balance"),
        POSITIONS("/api/v5/account/positions");

        final String path;

        Endpoint(String path) {
            this.path = path;
        }
    }

    static final class ReadException extends Exception {
        final int status;

        private ReadException(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private OkxAccountReader() {}

    static JSONObject read(String mode, String key, String secret, String passphrase) throws ReadException {
        boolean demo = "demo".equals(mode);
        if (!demo && !"live".equals(mode)) {
            throw new ReadException(400, "계좌 유형을 확인해 주세요.");
        }
        if (!validCredential(key) || !validCredential(secret) || !validCredential(passphrase)) {
            throw new ReadException(400, "API 키, 시크릿, 패스프레이즈를 확인해 주세요.");
        }

        try {
            JSONArray config = get(Endpoint.CONFIG, demo, key, secret, passphrase);
            if (config.length() != 1 || !"read_only".equals(config.getJSONObject(0).opt("perm"))) {
                throw new ReadException(403, "OKX에서 읽기 권한만 부여한 API 키를 사용해 주세요.");
            }

            JSONArray accounts = get(Endpoint.BALANCE, demo, key, secret, passphrase);
            if (accounts.length() != 1) throw invalidResponse();
            JSONObject account = accounts.getJSONObject(0);
            String[] credentials = {key, secret, passphrase};
            String totalEq = decimal(account, "totalEq", true);
            rejectEcho(totalEq, credentials);
            JSONArray balances = balances(account);
            rejectEcho(balances, credentials);
            JSONArray positions = positions(get(Endpoint.POSITIONS, demo, key, secret, passphrase));
            rejectEcho(positions, credentials);
            return new JSONObject().put("mode", mode).put("connected", true)
                .put("totalEq", totalEq).put("balances", balances).put("positions", positions)
                .put("updatedAt", System.currentTimeMillis());
        } catch (SocketTimeoutException timeout) {
            throw new ReadException(504, "OKX 계좌 조회 시간이 초과되었습니다. 다시 시도해 주세요.");
        } catch (IOException network) {
            throw new ReadException(502, "OKX에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요.");
        } catch (GeneralSecurityException signing) {
            throw new ReadException(500, "OKX 인증 서명을 만들 수 없습니다.");
        } catch (JSONException malformed) {
            throw invalidResponse();
        } catch (RuntimeException unexpected) {
            // 통신·JSON 구현체가 예외에 헤더나 응답 일부를 포함할 수 있다.
            throw invalidResponse();
        }
    }

    private static boolean validCredential(String value) {
        if (value == null || value.isEmpty() || value.length() > 256) return false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < '!' || c > '~') return false;
        }
        return true;
    }

    // 허용한 필드에도 원격 서버가 자격 증명을 넣어 돌려줄 수 있다.
    private static void rejectEcho(JSONArray rows, String[] credentials) throws JSONException, ReadException {
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            for (Iterator<String> fields = row.keys(); fields.hasNext();) {
                rejectEcho(row.getString(fields.next()), credentials);
            }
        }
    }

    private static void rejectEcho(String value, String[] credentials) throws ReadException {
        for (String credential : credentials) {
            if (value.equals(credential) || (credential.length() >= 8 && value.contains(credential))) {
                throw invalidResponse();
            }
        }
    }

    private static String sign(String secret, String timestamp, String path) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        byte[] signature = mac.doFinal((timestamp + "GET" + path).getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(signature);
    }

    private static JSONArray get(Endpoint endpoint, boolean demo, String key, String secret, String passphrase)
            throws IOException, GeneralSecurityException, JSONException, ReadException {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(BASE + endpoint.path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestMethod("GET");
            connection.setRequestProperty("Cache-Control", "no-store");
            String timestamp = STAMP.format(Instant.now());
            connection.setRequestProperty("OK-ACCESS-KEY", key);
            connection.setRequestProperty("OK-ACCESS-PASSPHRASE", passphrase);
            connection.setRequestProperty("OK-ACCESS-TIMESTAMP", timestamp);
            connection.setRequestProperty("OK-ACCESS-SIGN", sign(secret, timestamp, endpoint.path));
            if (demo) connection.setRequestProperty("x-simulated-trading", "1");

            int status = connection.getResponseCode();
            if (status == 429) throw new ReadException(429, "OKX 요청이 많습니다. 잠시 후 다시 시도해 주세요.");
            if (status != 200) throw requestFailed();
            try (InputStream stream = connection.getInputStream()) {
                JSONTokener json = new JSONTokener(readBody(stream));
                Object value = json.nextValue();
                if (!(value instanceof JSONObject) || json.nextClean() != 0) throw invalidResponse();
                JSONObject reply = (JSONObject) value;
                if (!"0".equals(reply.opt("code"))) throw requestFailed();
                return reply.getJSONArray("data");
            }
        } finally {
            connection.disconnect();
        }
    }

    private static String readBody(InputStream stream) throws IOException, ReadException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = stream.read(buffer)) != -1) {
            if (bytes.size() + count > MAX_BYTES) throw invalidResponse();
            bytes.write(buffer, 0, count);
        }
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
    }

    private static ReadException requestFailed() {
        return new ReadException(502, "OKX 계좌를 조회할 수 없습니다. 계좌 유형과 API 키 설정을 확인해 주세요.");
    }

    private static ReadException invalidResponse() {
        return new ReadException(502, "OKX 계좌 응답을 확인할 수 없습니다. 다시 시도해 주세요.");
    }

    private static JSONArray balances(JSONObject account) throws JSONException, ReadException {
        JSONArray result = new JSONArray();
        JSONArray details = account.getJSONArray("details");
        for (int i = 0; i < details.length(); i++) {
            JSONObject row = details.getJSONObject(i);
            result.put(new JSONObject().put("ccy", symbol(row, "ccy", true))
                .put("eq", decimal(row, "eq", true)).put("availBal", decimal(row, "availBal", false)));
        }
        return result;
    }

    private static JSONArray positions(JSONArray rows) throws JSONException, ReadException {
        JSONArray result = new JSONArray();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            String pos = field(row, "pos", true);
            if (parseDecimal(pos).signum() == 0) continue;
            Object side = row.opt("posSide");
            if (!"long".equals(side) && !"short".equals(side) && !"net".equals(side)) throw invalidResponse();
            result.put(new JSONObject().put("instId", symbol(row, "instId", true))
                .put("posSide", side).put("pos", pos).put("avgPx", decimal(row, "avgPx", false))
                .put("markPx", decimal(row, "markPx", false)).put("upl", decimal(row, "upl", false))
                .put("ccy", symbol(row, "ccy", false)));
        }
        return result;
    }

    private static String field(JSONObject row, String name, boolean required) throws ReadException {
        if (!required && row.isNull(name)) return "";
        Object value = row.opt(name);
        if (!(value instanceof String) || (required && ((String) value).isEmpty())) throw invalidResponse();
        return (String) value;
    }

    private static String symbol(JSONObject row, String name, boolean required) throws ReadException {
        String value = field(row, name, required);
        if (!value.isEmpty() && !SYMBOL.matcher(value).matches()) throw invalidResponse();
        return value;
    }

    // 검증할 때만 숫자로 해석한다. 부호, 후행 0, 미세한 수량은 원문 그대로 반환한다.
    private static String decimal(JSONObject row, String name, boolean required) throws ReadException {
        String value = field(row, name, required);
        if (!value.isEmpty()) parseDecimal(value);
        return value;
    }

    private static BigDecimal parseDecimal(String value) throws ReadException {
        if (value.length() > 128 || !DECIMAL.matcher(value).matches()) throw invalidResponse();
        BigDecimal number = new BigDecimal(value);
        // Node와 같은 범위 검사에만 double을 쓴다. 0 판정에는 원래 정밀도가 필요하다.
        if (!Double.isFinite(number.doubleValue())) throw invalidResponse();
        return number;
    }
}
