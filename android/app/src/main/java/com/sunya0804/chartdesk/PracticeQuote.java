package com.sunya0804.chartdesk;

import android.util.JsonReader;
import android.util.JsonToken;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.math.BigDecimal;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

/** 연습 화면에서 요청한 BTC 시세 한 건만 읽는다. 계좌와 인증 정보는 받지 않는다. */
final class PracticeQuote {
    private static final int TIMEOUT_MS = 8000;
    private static final int MAX_BYTES = 64 * 1024;
    private static final Pattern JSON_STRING = Pattern.compile(
        "\"(?:[^\"\\\\\\x00-\\x1f]++|\\\\(?:[\"\\\\/bfnrt]|u[0-9a-fA-F]{4}))*+\"");

    private PracticeQuote() {}

    // 요청 경로의 일부를 외부 주소에 붙이지 않는다.
    private static String endpoint(String pair) {
        return switch (pair) {
            case "okx/spot" -> "https://openapi.okx.com/api/v5/market/ticker?instId=BTC-USDT";
            case "okx/futures" -> "https://openapi.okx.com/api/v5/market/ticker?instId=BTC-USDT-SWAP";
            case "binance/spot" -> "https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT";
            case "binance/futures" -> "https://fapi.binance.com/fapi/v2/ticker/price?symbol=BTCUSDT";
            case "bybit/spot" -> "https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT";
            case "bybit/futures" -> "https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT";
            case "bitget/spot" -> "https://api.bitget.com/api/v3/market/tickers?category=SPOT&symbol=BTCUSDT";
            case "bitget/futures" -> "https://api.bitget.com/api/v3/market/tickers?category=USDT-FUTURES&symbol=BTCUSDT";
            case "gate/spot" -> "https://api.gateio.ws/api/v4/spot/tickers?currency_pair=BTC_USDT";
            case "gate/futures" -> "https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=BTC_USDT";
            case "coinbase/spot" -> "https://api.exchange.coinbase.com/products/BTC-USD/ticker";
            case "upbit/spot" -> "https://api.upbit.com/v1/ticker?markets=KRW-BTC";
            case "bithumb/spot" -> "https://api.bithumb.com/v1/ticker?markets=KRW-BTC";
            default -> null;
        };
    }

    static JSONObject read(String pair) throws IOException, JSONException {
        String url = endpoint(pair);
        if (url == null) return null;
        String[] path = pair.split("/");
        String currency = switch (path[0]) {
            case "coinbase" -> "USD";
            case "upbit", "bithumb" -> "KRW";
            default -> "USDT";
        };
        String body = fetch(url);
        long receivedAt = System.currentTimeMillis();
        String price = price(path[0], path[1].equals("futures"), body);
        if (price.length() > 64 || !price.matches("(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?")
                || new BigDecimal(price).signum() <= 0) throw new IOException();
        return new JSONObject().put("exchange", path[0]).put("market", path[1])
            .put("currency", currency).put("price", price).put("receivedAt", receivedAt);
    }

    private static String fetch(String url) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(url).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Accept-Encoding", "identity");
            long start = System.nanoTime();
            if (connection.getResponseCode() != 200 || !url.equals(connection.getURL().toString())) throw new IOException();
            String type = connection.getHeaderField("Content-Type");
            String encoding = connection.getHeaderField("Content-Encoding");
            String length = connection.getHeaderField("Content-Length");
            if (type == null || !type.split(";", 2)[0].trim().equalsIgnoreCase("application/json")
                    || (encoding != null && !"identity".equalsIgnoreCase(encoding))
                    || (length != null && (!length.matches("[0-9]+") || Long.parseLong(length) > MAX_BYTES))) {
                throw new IOException();
            }
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                for (;;) {
                    int count = input.read(buffer);
                    if (System.nanoTime() - start > TIMEOUT_MS * 1_000_000L) throw new SocketTimeoutException();
                    if (count < 0) break;
                    if (body.size() + count > MAX_BYTES) throw new IOException();
                    body.write(buffer, 0, count);
                }
                if (length != null && body.size() != Long.parseLong(length)) throw new IOException();
                return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(body.toByteArray())).toString();
            }
        } finally {
            connection.disconnect();
        }
    }

    // 중복 키와 여러 종목이 섞인 배열을 거부하고 숫자는 double 변환 없이 원문으로 읽는다.
    private static JSONObject object(JsonReader reader, String exchange, int depth) throws IOException, JSONException {
        if (depth > 2) throw new IOException();
        JSONObject fields = new JSONObject();
        Set<String> names = new HashSet<>();
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if (!names.add(key)) throw new IOException();
            switch (key) {
                case "error", "errors", "message", "label", "errorCode", "error_code", "status" -> throw new IOException();
                case "success" -> {
                    if (reader.peek() != JsonToken.BOOLEAN || !reader.nextBoolean()) throw new IOException();
                }
                case "data", "list" -> {
                    reader.beginArray();
                    fields.put(key, object(reader, exchange, depth + 1));
                    reader.endArray();
                }
                case "result" -> fields.put(key, object(reader, exchange, depth + 1));
                case "retCode", "trade_price", "trade_id" -> {
                    if (reader.peek() != JsonToken.NUMBER) throw new IOException();
                    String value = reader.nextString();
                    if (key.equals("retCode") && !(depth == 0 && exchange.equals("bybit") && value.equals("0"))) {
                        throw new IOException();
                    }
                    fields.put(key, value);
                }
                case "code", "msg", "retMsg", "symbol", "instId", "instType", "category", "contract",
                        "currency_pair", "market", "product_id", "price", "last", "lastPrice", "time" -> {
                    if (key.equals("time") && !exchange.equals("coinbase")) {
                        reader.skipValue();
                        break;
                    }
                    if (reader.peek() != JsonToken.STRING) throw new IOException();
                    String value = reader.nextString();
                    // 문서에 없는 위치에 다른 종목이 섞인 응답도 사용하지 않는다.
                    boolean validInstrument = switch (key) {
                        case "symbol" -> value.equals(exchange.equals("coinbase") ? "BTC-USD" : "BTCUSDT");
                        case "product_id" -> value.equals("BTC-USD");
                        case "instId" -> value.equals("BTC-USDT") || value.equals("BTC-USDT-SWAP");
                        case "contract", "currency_pair" -> value.equals("BTC_USDT");
                        case "market" -> value.equals("KRW-BTC");
                        default -> true;
                    };
                    if (!validInstrument) throw new IOException();
                    if (key.equals("code") && !(depth == 0 && (exchange.equals("okx") || exchange.equals("bitget")))) {
                        throw new IOException();
                    }
                    if (key.equals("msg") && !value.isEmpty() && !(exchange.equals("bitget") && value.equals("success"))) {
                        throw new IOException();
                    }
                    if (key.equals("retMsg") && !value.equals("OK")) throw new IOException();
                    fields.put(key, value);
                }
                default -> reader.skipValue();
            }
        }
        reader.endObject();
        return fields;
    }

    private static void expect(JSONObject fields, String key, String value) throws IOException {
        if (!value.equals(fields.opt(key))) throw new IOException();
    }

    private static String price(String exchange, boolean futures, String body) throws IOException, JSONException {
        // Android JsonReader가 허용하는 비표준 이스케이프로 숫자나 종목을 위조할 수 없게 한다.
        Matcher string = JSON_STRING.matcher(body);
        for (int i = body.indexOf('"'); i >= 0; i = body.indexOf('"', string.end())) {
            if (!string.region(i, body.length()).lookingAt()) throw new IOException();
        }
        boolean array = exchange.equals("gate") || exchange.equals("upbit") || exchange.equals("bithumb");
        JSONObject root;
        try (JsonReader reader = new JsonReader(new StringReader(body))) {
            if (array) reader.beginArray();
            root = object(reader, exchange, 0);
            if (array) reader.endArray();
            if (reader.peek() != JsonToken.END_DOCUMENT) throw new IOException();
        }
        return switch (exchange) {
            case "okx" -> {
                expect(root, "code", "0");
                JSONObject ticker = root.getJSONObject("data");
                expect(ticker, "instId", futures ? "BTC-USDT-SWAP" : "BTC-USDT");
                expect(ticker, "instType", futures ? "SWAP" : "SPOT");
                yield ticker.getString("last");
            }
            case "binance" -> {
                expect(root, "symbol", "BTCUSDT");
                yield root.getString("price");
            }
            case "bybit" -> {
                expect(root, "retCode", "0");
                JSONObject result = root.getJSONObject("result");
                expect(result, "category", futures ? "linear" : "spot");
                JSONObject ticker = result.getJSONObject("list");
                expect(ticker, "symbol", "BTCUSDT");
                yield ticker.getString("lastPrice");
            }
            case "bitget" -> {
                expect(root, "code", "00000");
                JSONObject ticker = root.getJSONObject("data");
                expect(ticker, "category", futures ? "USDT-FUTURES" : "SPOT");
                expect(ticker, "symbol", "BTCUSDT");
                yield ticker.getString("lastPrice");
            }
            case "gate" -> {
                expect(root, futures ? "contract" : "currency_pair", "BTC_USDT");
                yield root.getString("last");
            }
            case "coinbase" -> {
                // Exchange ticker 응답은 보통 상품 ID 없이 체결 번호와 시각을 보낸다.
                if (!root.getString("trade_id").matches("[0-9]+")) throw new IOException();
                java.time.Instant.parse(root.getString("time"));
                yield root.getString("price");
            }
            case "upbit", "bithumb" -> {
                expect(root, "market", "KRW-BTC");
                yield root.getString("trade_price");
            }
            default -> throw new IOException();
        };
    }
}
