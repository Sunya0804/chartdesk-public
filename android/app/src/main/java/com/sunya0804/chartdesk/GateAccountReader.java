package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class GateAccountReader {
    private static final Pattern TOKEN = Pattern.compile("[!-~]{1,256}");
    private static final Pattern SYMBOL = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}");
    private static final Pattern DECIMAL = Pattern.compile("[+-]?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?");
    private final String origin;
    private final String key;
    private final String secret;
    private final List<String> sensitive = new ArrayList<>();

    private GateAccountReader(boolean demo, String key, String secret) {
        origin = demo ? "https://api-testnet.gateapi.io" : "https://api.gateio.ws";
        this.key = key;
        this.secret = secret;
        sensitive.add(key);
        sensitive.add(secret);
    }

    static JSONObject read(String mode, String key, String secret, String passphrase, boolean includeFutures)
            throws ExchangeHttp.Failure {
        boolean demo = "demo".equals(mode);
        if (!demo && !"live".equals(mode)) throw new ExchangeHttp.Failure(400, "Gate 계좌 유형을 확인해 주세요.");
        if (key == null || secret == null || !TOKEN.matcher(key).matches() || !TOKEN.matcher(secret).matches()) {
            throw new ExchangeHttp.Failure(400, "Gate API 키와 시크릿을 확인해 주세요.");
        }
        GateAccountReader reader = new GateAccountReader(demo, key, secret);
        try {
            JSONArray balances = new JSONArray();
            JSONArray positions = new JSONArray();
            if (!demo) {
                JSONArray spot = (JSONArray) reader.get("/api/v4/spot/accounts");
                HashSet<String> currencies = new HashSet<>();
                for (int i = 0; i < spot.length(); i++) {
                    JSONObject balance = spotBalance(row(spot.get(i)));
                    if (!currencies.add(balance.getString("ccy"))) throw invalid();
                    balances.put(balance);
                }
            }
            if (demo || includeFutures) {
                JSONObject account = row(reader.get("/api/v4/futures/usdt/accounts"));
                if (!"USDT".equals(account.opt("currency"))) throw invalid();
                balances.put(new JSONObject().put("wallet", "futures").put("ccy", "USDT")
                    .put("eq", decimal(account.opt("total")))
                    .put("availBal", decimal(account.opt("available"))));
                JSONArray rows = (JSONArray) reader.get("/api/v4/futures/usdt/positions");
                for (int i = 0; i < rows.length(); i++) {
                    JSONObject position = position(row(rows.get(i)));
                    if (new BigDecimal(position.getString("pos")).signum() != 0) positions.put(position);
                }
            }
            reader.rejectEcho(balances);
            reader.rejectEcho(positions);
            String derivatives = "USDT 무기한 선물 잔고(미실현 손익 제외) 및 포지션";
            String scope = demo ? "모의 " + derivatives : "현물 잔고" + (includeFutures ? " 및 " + derivatives : "");
            // account/detail.key.mode is the account type. main_keys returns masked key IDs.
            return new JSONObject().put("exchange", "gate").put("mode", mode).put("connected", true)
                .put("totalEq", "").put("balances", balances).put("positions", positions)
                .put("updatedAt", System.currentTimeMillis()).put("scope", scope + " · 읽기 전용 키 확인 필수")
                .put("permissionVerified", false);
        } catch (ExchangeHttp.Failure failure) {
            if (failure.status == 504) throw new ExchangeHttp.Failure(504, "Gate 계좌 조회 시간이 초과되었습니다.");
            throw invalid();
        } catch (Exception ignored) {
            throw invalid();
        }
    }

    private Object get(String path) throws GeneralSecurityException, ExchangeHttp.Failure {
        String timestamp = Long.toString(System.currentTimeMillis() / 1000);
        String emptyHash = hex(MessageDigest.getInstance("SHA-512").digest());
        String payload = "GET\n" + path + "\n\n" + emptyHash + "\n" + timestamp;
        Mac mac = Mac.getInstance("HmacSHA512");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA512"));
        String signature = hex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        sensitive.add(signature);
        Map<String, String> headers = new HashMap<>();
        headers.put("KEY", key);
        headers.put("Timestamp", timestamp);
        headers.put("SIGN", signature);
        headers.put("X-Gate-Size-Decimal", "1");
        return ExchangeHttp.get(origin + path, headers);
    }

    private static String hex(byte[] bytes) {
        String alphabet = "0123456789abcdef";
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) result.append(alphabet.charAt((b & 255) >>> 4)).append(alphabet.charAt(b & 15));
        return result.toString();
    }

    private static ExchangeHttp.Failure invalid() {
        return new ExchangeHttp.Failure(502, "Gate 계좌 응답을 확인할 수 없습니다.");
    }

    private static JSONObject row(Object value) throws ExchangeHttp.Failure {
        if (!(value instanceof JSONObject)) throw invalid();
        JSONObject row = (JSONObject) value;
        if (row.has("label") || row.has("message") || row.has("error") || row.has("code")) throw invalid();
        return row;
    }

    private static String symbol(Object value) throws ExchangeHttp.Failure {
        if (!(value instanceof String) || !SYMBOL.matcher((String) value).matches()) throw invalid();
        return (String) value;
    }

    private static String decimal(Object value) throws ExchangeHttp.Failure {
        if (!(value instanceof String)) throw invalid();
        String text = (String) value;
        if (text.length() > 128 || !DECIMAL.matcher(text).matches()
                || !Double.isFinite(Double.parseDouble(text))) throw invalid();
        return text;
    }

    private static String optional(JSONObject row, String name) throws ExchangeHttp.Failure {
        return row.isNull(name) || "".equals(row.opt(name)) ? "" : decimal(row.opt(name));
    }

    private static JSONObject spotBalance(JSONObject row) throws ExchangeHttp.Failure, JSONException {
        String available = decimal(row.opt("available"));
        String locked = decimal(row.opt("locked"));
        BigDecimal a = new BigDecimal(available);
        BigDecimal b = new BigDecimal(locked);
        if (a.signum() < 0 || b.signum() < 0) throw invalid();
        String total = b.signum() == 0 ? available : a.signum() == 0 ? locked : decimal(a.add(b).toPlainString());
        return new JSONObject().put("wallet", "spot").put("ccy", symbol(row.opt("currency")))
            .put("eq", total).put("availBal", available);
    }

    private static JSONObject position(JSONObject row) throws ExchangeHttp.Failure, JSONException {
        String contract = symbol(row.opt("contract"));
        if (!contract.endsWith("_USDT")) throw invalid();
        Object size = row.opt("size");
        if (size instanceof Integer || size instanceof Long) {
            long n = ((Number) size).longValue();
            if (n < -9007199254740991L || n > 9007199254740991L) throw invalid();
            size = Long.toString(n);
        }
        String side;
        Object mode = row.opt("mode");
        if ("single".equals(mode)) side = "net";
        else if ("dual_long".equals(mode)) side = "long";
        else if ("dual_short".equals(mode)) side = "short";
        else throw invalid();
        return new JSONObject().put("instId", contract).put("posSide", side).put("pos", decimal(size))
            .put("avgPx", optional(row, "entry_price")).put("markPx", optional(row, "mark_price"))
            .put("upl", optional(row, "unrealised_pnl")).put("ccy", "USDT").put("unit", "계약");
    }

    private void rejectEcho(JSONArray rows) throws JSONException, ExchangeHttp.Failure {
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            Iterator<String> keys = row.keys();
            while (keys.hasNext()) {
                String value = row.getString(keys.next());
                for (String token : sensitive) {
                    if (value.equals(token) || (token.length() >= 8 && value.contains(token))) throw invalid();
                }
            }
        }
    }
}
