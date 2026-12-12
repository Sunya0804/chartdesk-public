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
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

/** Readers choose a fixed endpoint and sign the exact query before calling get. */
final class ExchangeHttp {
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
        "api.binance.com", "testnet.binance.vision", "demo-api.binance.com",
        "fapi.binance.com", "demo-fapi.binance.com",
        "api.bybit.com", "api-demo.bybit.com", "api.bitget.com",
        "api.gateio.ws", "api-testnet.gateapi.io", "api.coinbase.com",
        "api.upbit.com", "api.bithumb.com"
    ));
    private static final Pattern ADDRESS = Pattern.compile(
        "https://([a-z0-9.-]+)(/[A-Za-z0-9_./-]+)(?:\\?[A-Za-z0-9_.~%=&+,-]+)?");
    private static final Pattern UNSAFE = Pattern.compile("//|/(?:\\.{1,2})(?:/|$)");
    private static final Pattern BAD_ESCAPE = Pattern.compile("%(?![0-9a-fA-F]{2})");
    private static final Pattern RESERVED = Pattern.compile(
        "host|cookie|connection|transfer-encoding|content-length|upgrade|te|trailer|expect|"
        + "forwarded|proxy-.*|x-forwarded-.*|x-.*method.*|x-original-url|x-rewrite-url");
    private static final int TIMEOUT_MS = 10_000;
    private static final int MAX_BYTES = 4 * 1024 * 1024;

    private ExchangeHttp() {}

    static final class Failure extends Exception {
        final int status;

        Failure(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    static Object get(String url, Map<String, String> headers) throws Failure {
        try {
            return request(url, headers);
        } catch (SocketTimeoutException timeout) {
            throw new Failure(504, "거래소 계좌 조회 시간이 초과되었습니다. 다시 시도해 주세요.");
        } catch (Exception error) {
            // Network and JSON exceptions may contain signed URLs, headers or raw data.
            throw new Failure(502, "거래소 계좌를 조회할 수 없습니다. 연결 상태와 API 키 설정을 확인해 주세요.");
        }
    }

    private static Object request(String url, Map<String, String> headers) throws IOException, JSONException {
        if (url.length() > 8192) throw new IOException();
        Matcher address = ADDRESS.matcher(url);
        if (!address.matches() || !HOSTS.contains(address.group(1))
                || UNSAFE.matcher(address.group(2)).find() || BAD_ESCAPE.matcher(url).find()) {
            throw new IOException();
        }
        URL endpoint = new URL(url);
        HttpsURLConnection connection = (HttpsURLConnection) endpoint.openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("GET");
            connection.setDoOutput(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            Set<String> seen = new HashSet<>();
            for (Map.Entry<String, String> header : headers.entrySet()) {
                String name = header.getKey();
                String lower = name.toLowerCase(Locale.ROOT);
                String value = header.getValue();
                if (!name.matches("[A-Za-z0-9-]+") || !seen.add(lower) || RESERVED.matcher(lower).matches()
                        || !value.matches("[\\x20-\\x7e]+")) throw new IOException();
                connection.setRequestProperty(name, value);
            }

            long start = System.nanoTime();
            if (connection.getResponseCode() != 200 || !url.equals(connection.getURL().toString())) {
                throw new IOException();
            }
            String type = connection.getHeaderField("Content-Type");
            String size = connection.getHeaderField("Content-Length");
            if ((type != null && !type.split(";", 2)[0].trim().matches("(?i)application/(?:[a-z0-9.+-]+\\+)?json"))
                    || (size != null && (!size.matches("[0-9]+") || Long.parseLong(size) > MAX_BYTES))) {
                throw new IOException();
            }
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                for (;;) {
                    int count = input.read(chunk);
                    if (System.nanoTime() - start > TIMEOUT_MS * 1_000_000L) throw new SocketTimeoutException();
                    if (count < 0) break;
                    if (body.size() + count > MAX_BYTES) throw new IOException();
                    body.write(chunk, 0, count);
                }
                if (size != null && connection.getHeaderField("Content-Encoding") == null
                        && body.size() != Long.parseLong(size)) throw new IOException();
                String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(body.toByteArray())).toString();
                return new Json(text).parse();
            }
        } finally {
            connection.disconnect();
        }
    }

    // Android's JSONTokener alone accepts comments, bare keys, missing values and trailing commas.
    // Check the grammar and bound recursion before allowing data into the account readers.
    private static final class Json {
        private static final Pattern STRING = Pattern.compile(
            "\"(?:[^\"\\\\\\x00-\\x1f]++|\\\\(?:[\"\\\\/bfnrt]|u[0-9a-fA-F]{4}))*+\"");
        private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private final String text;
        private int index;

        Json(String text) {
            this.text = text;
            index = text.startsWith("\ufeff") ? 1 : 0;
        }

        Object parse() throws JSONException, IOException {
            Object result = value(0);
            space();
            if (index != text.length() || !(result instanceof JSONObject || result instanceof JSONArray)) {
                throw new IOException();
            }
            return result;
        }

        private void space() {
            while (index < text.length() && " \t\r\n".indexOf(text.charAt(index)) >= 0) index++;
        }

        private boolean take(char ch) {
            space();
            if (index >= text.length() || text.charAt(index) != ch) return false;
            index++;
            return true;
        }

        private String token(Pattern pattern) throws IOException {
            Matcher matcher = pattern.matcher(text).region(index, text.length());
            if (!matcher.lookingAt()) throw new IOException();
            index = matcher.end();
            return matcher.group();
        }

        private String string() throws IOException, JSONException {
            space();
            return (String) new JSONTokener(token(STRING)).nextValue();
        }

        private Object value(int depth) throws IOException, JSONException {
            if (depth > 64) throw new IOException();
            if (take('{')) {
                JSONObject object = new JSONObject();
                if (take('}')) return object;
                do {
                    String key = string();
                    if (object.has(key) || !take(':')) throw new IOException();
                    object.put(key, value(depth + 1));
                } while (take(','));
                if (!take('}')) throw new IOException();
                return object;
            }
            if (take('[')) {
                JSONArray array = new JSONArray();
                if (take(']')) return array;
                do {
                    array.put(value(depth + 1));
                } while (take(','));
                if (!take(']')) throw new IOException();
                return array;
            }
            if (text.startsWith("\"", index)) return string();
            if (text.startsWith("true", index)) { index += 4; return true; }
            if (text.startsWith("false", index)) { index += 5; return false; }
            if (text.startsWith("null", index)) { index += 4; return JSONObject.NULL; }
            String number = token(NUMBER);
            if (number.length() > 256) throw new IOException();
            try {
                return Long.valueOf(number);
            } catch (NumberFormatException decimal) {
                BigDecimal value = new BigDecimal(number);
                if (!Double.isFinite(value.doubleValue())) throw new IOException();
                return value;
            }
        }
    }
}
