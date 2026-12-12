package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 조회 한 번에만 사용하는 Bybit V5 통합거래계좌 리더. */
final class BybitAccountReader {
    private static final String SCOPE = "Bybit 통합거래계좌(UTA) 잔액과 USDT 결제 선형 포지션";
    private static final String WINDOW = "5000";
    private static final String POSITION_QUERY = "category=linear&settleCoin=USDT";
    private static final String HEX = "0123456789abcdef";
    private static final Pattern TOKEN = Pattern.compile("[!-~]{1,256}");
    private static final Pattern SYMBOL = Pattern.compile("[A-Z0-9][A-Z0-9._-]{0,127}");
    private static final Pattern DECIMAL = Pattern.compile("[+-]?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?");

    private final String origin;
    private final String key;
    private final Mac mac;
    private final Set<String> sensitive = new HashSet<>();

    private BybitAccountReader(String mode, String key, String secret) throws GeneralSecurityException {
        origin = "demo".equals(mode) ? "https://api-demo.bybit.com" : "https://api.bybit.com";
        this.key = key;
        sensitive.add(key);
        sensitive.add(secret);
        mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    }

    static JSONObject read(String mode, String key, String secret, String passphrase) throws ExchangeHttp.Failure {
        if (!"demo".equals(mode) && !"live".equals(mode)) {
            throw new ExchangeHttp.Failure(400, "Bybit 계좌 유형을 확인해 주세요.");
        }
        if (key == null || secret == null || !TOKEN.matcher(key).matches() || !TOKEN.matcher(secret).matches()) {
            throw new ExchangeHttp.Failure(400, "Bybit API 키와 시크릿을 확인해 주세요.");
        }
        try {
            return new BybitAccountReader(mode, key, secret).account(mode);
        } catch (GeneralSecurityException signing) {
            throw new ExchangeHttp.Failure(500, "Bybit 인증 서명을 만들 수 없습니다.");
        } catch (JSONException malformed) {
            throw invalid();
        } catch (RuntimeException unexpected) {
            throw invalid();
        }
    }

    private static ExchangeHttp.Failure invalid() {
        return new ExchangeHttp.Failure(502, "Bybit 계좌 응답을 확인할 수 없습니다.");
    }

    private void rejectEcho(String value) throws ExchangeHttp.Failure {
        for (String token : sensitive) {
            if (value.equals(token) || (token.length() >= 8 && value.contains(token))) throw invalid();
        }
    }

    private void rejectEcho(JSONObject row) throws JSONException, ExchangeHttp.Failure {
        for (Iterator<String> names = row.keys(); names.hasNext();) rejectEcho(row.getString(names.next()));
    }

    private static boolean numberIs(Object value, int expected) {
        return value instanceof Number && ((Number) value).doubleValue() == expected;
    }

    private JSONObject get(String path, String query) throws ExchangeHttp.Failure {
        String timestamp = Long.toString(System.currentTimeMillis());
        byte[] digest = mac.doFinal((timestamp + key + WINDOW + query).getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest) hex.append(HEX.charAt((b & 255) >> 4)).append(HEX.charAt(b & 15));
        String signature = hex.toString();
        sensitive.add(signature);
        Map<String, String> headers = new HashMap<>();
        headers.put("X-BAPI-API-KEY", key);
        headers.put("X-BAPI-TIMESTAMP", timestamp);
        headers.put("X-BAPI-RECV-WINDOW", WINDOW);
        headers.put("X-BAPI-SIGN", signature);
        Object reply;
        try {
            reply = ExchangeHttp.get(origin + path + (query.isEmpty() ? "" : "?" + query), headers);
        } catch (ExchangeHttp.Failure error) {
            int status = error.status == 429 || error.status == 504 ? error.status : 502;
            throw new ExchangeHttp.Failure(status, "Bybit 계좌에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
        }
        if (!(reply instanceof JSONObject)) throw invalid();
        JSONObject envelope = (JSONObject) reply;
        Object code = envelope.opt("retCode");
        if (!numberIs(code, 0)) {
            throw new ExchangeHttp.Failure(numberIs(code, 10006) ? 429 : 502,
                "Bybit 조회에 실패했습니다. 계좌 유형과 API 키 설정을 확인해 주세요.");
        }
        Object result = envelope.opt("result");
        if (!(result instanceof JSONObject)) throw invalid();
        return (JSONObject) result;
    }

    private JSONObject account(String mode) throws JSONException, ExchangeHttp.Failure {
        // Order 등의 범위명은 읽기 전용 키에도 존재한다.
        JSONObject info = get("/v5/user/query-api", "");
        if (!numberIs(info.opt("readOnly"), 1)) {
            throw new ExchangeHttp.Failure(403, "Bybit에서 읽기 전용으로 발급한 API 키를 사용해 주세요.");
        }
        JSONArray list = get("/v5/account/wallet-balance", "accountType=UNIFIED").getJSONArray("list");
        if (list.length() != 1) throw invalid();
        JSONObject wallet = list.getJSONObject(0);
        if (!"UNIFIED".equals(wallet.opt("accountType"))) throw invalid();
        String totalEq = "".equals(wallet.opt("totalEquity")) ? "" : decimal(wallet, "totalEquity", false);
        rejectEcho(totalEq);
        JSONArray balances = new JSONArray();
        JSONArray coins = wallet.getJSONArray("coin");
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < coins.length(); i++) {
            JSONObject coin = coins.getJSONObject(i);
            String ccy = symbol(coin, "coin");
            if (!seen.add(ccy)) throw invalid();
            // UTA의 availableToWithdraw는 폐기되었다.
            JSONObject row = new JSONObject().put("ccy", ccy).put("eq", decimal(coin, "equity", false))
                .put("availBal", "");
            rejectEcho(row);
            balances.put(row);
        }
        return new JSONObject().put("exchange", "bybit").put("mode", mode).put("connected", true)
            .put("totalEq", totalEq).put("balances", balances).put("positions", positions())
            .put("updatedAt", System.currentTimeMillis()).put("scope", SCOPE).put("permissionVerified", true);
    }

    private JSONArray positions() throws JSONException, ExchangeHttp.Failure {
        JSONArray positions = new JSONArray();
        Set<String> seen = new HashSet<>();
        Set<String> cursors = new HashSet<>();
        String query = POSITION_QUERY;
        while (true) {
            JSONObject page = get("/v5/position/list", query);
            if (!"linear".equals(page.opt("category"))) throw invalid();
            JSONArray list = page.getJSONArray("list");
            String cursor = string(page, "nextPageCursor");
            for (int i = 0; i < list.length(); i++) {
                JSONObject row = position(list.getJSONObject(i));
                rejectEcho(row);
                if (!seen.add(row.getString("instId") + ":" + row.getString("posSide"))) throw invalid();
                positions.put(row);
            }
            if (cursor.isEmpty()) return positions;
            if (!cursor.matches("[!-~]{1,2048}") || cursors.size() >= 99 || !cursors.add(cursor)) throw invalid();
            rejectEcho(cursor);
            query = POSITION_QUERY + "&cursor=" + encodeCursor(cursor);
        }
    }

    // 커서는 출력 가능한 ASCII만 허용하고 쿼리 값 하나로 인코딩한 뒤 그대로 서명한다.
    private static String encodeCursor(String cursor) {
        StringBuilder result = new StringBuilder();
        String digits = "0123456789ABCDEF";
        for (int i = 0; i < cursor.length(); i++) {
            char c = cursor.charAt(i);
            if (Character.isLetterOrDigit(c) || "-._~".indexOf(c) >= 0) result.append(c);
            else result.append('%').append(digits.charAt(c >> 4)).append(digits.charAt(c & 15));
        }
        return result.toString();
    }

    private static JSONObject position(JSONObject item) throws JSONException, ExchangeHttp.Failure {
        String id = symbol(item, "symbol");
        String size = decimal(item, "size", false);
        String side = string(item, "side");
        if (!id.matches(".+USDT(?:-[A-Z0-9]+)?") || new BigDecimal(size).signum() <= 0 ||
                (!"Buy".equals(side) && !"Sell".equals(side))) throw invalid();
        return new JSONObject().put("instId", id).put("posSide", "Buy".equals(side) ? "long" : "short")
            .put("pos", size).put("avgPx", decimal(item, "avgPrice", true))
            .put("markPx", decimal(item, "markPrice", true)).put("upl", decimal(item, "unrealisedPnl", true))
            .put("ccy", "USDT");
    }

    private static String string(JSONObject row, String field) throws ExchangeHttp.Failure {
        Object value = row.opt(field);
        if (!(value instanceof String)) throw invalid();
        return (String) value;
    }

    private static String symbol(JSONObject row, String field) throws ExchangeHttp.Failure {
        String value = string(row, field);
        if (!SYMBOL.matcher(value).matches()) throw invalid();
        return value;
    }

    private static String decimal(JSONObject row, String field, boolean optional) throws ExchangeHttp.Failure {
        if (optional && row.isNull(field)) return "";
        String value = string(row, field);
        if (optional && value.isEmpty()) return "";
        if (value.length() > 128 || !DECIMAL.matcher(value).matches() ||
                !Double.isFinite(Double.parseDouble(value))) throw invalid();
        return value;
    }
}
