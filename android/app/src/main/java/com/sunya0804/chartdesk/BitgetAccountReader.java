package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import com.sunya0804.chartdesk.ExchangeHttp.Failure;

/** 한 번의 UTA 조회에서만 같은 모드와 키를 사용한다. */
final class BitgetAccountReader {
    private static final String ORIGIN = "https://api.bitget.com";
    private static final String INFO = "/api/v3/account/info";
    private static final String ASSETS = "/api/v3/account/assets";
    private static final String POSITIONS = "/api/v3/position/current-position?category=USDT-FUTURES";
    private static final Pattern CREDENTIAL = Pattern.compile("[!-~]{1,256}");
    private static final Pattern SYMBOL = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}");
    private static final Pattern DECIMAL = Pattern.compile("[+-]?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?");

    private final String mode;
    private final String key;
    private final String secret;
    private final String passphrase;

    private BitgetAccountReader(String mode, String key, String secret, String passphrase) {
        this.mode = mode;
        this.key = key;
        this.secret = secret;
        this.passphrase = passphrase;
    }

    static JSONObject read(String mode, String key, String secret, String passphrase) throws Failure {
        if (!"demo".equals(mode) && !"live".equals(mode)) {
            throw new Failure(400, "계좌 유형을 확인해 주세요.");
        }
        if (!validCredential(key) || !validCredential(secret) || !validCredential(passphrase)) {
            throw new Failure(400, "Bitget API 키, 시크릿과 패스프레이즈를 확인해 주세요.");
        }
        try {
            return new BitgetAccountReader(mode, key, secret, passphrase).snapshot();
        } catch (JSONException | GeneralSecurityException malformed) {
            throw invalidResponse();
        } catch (RuntimeException unexpected) {
            throw invalidResponse();
        }
    }

    private static boolean validCredential(String value) {
        return value != null && CREDENTIAL.matcher(value).matches();
    }

    private static Failure invalidResponse() {
        return new Failure(502, "Bitget 계좌 응답을 확인할 수 없습니다.");
    }

    private JSONObject snapshot() throws Failure, GeneralSecurityException, JSONException {
        checkPermission(get(INFO));
        JSONObject account = get(ASSETS);
        String totalEq = decimal(account, "accountEquity", false);
        JSONArray balances = balances(account.getJSONArray("assets"));
        JSONArray positions = positions(get(POSITIONS).getJSONArray("list"));
        return new JSONObject().put("exchange", "bitget").put("mode", mode).put("connected", true)
            .put("totalEq", totalEq).put("balances", balances).put("positions", positions)
            .put("updatedAt", System.currentTimeMillis())
            .put("scope", "Bitget 통합 계좌(UTA) 잔고 및 USDT 선물 포지션").put("permissionVerified", true);
    }

    private JSONObject get(String path) throws GeneralSecurityException, Failure, JSONException {
        String timestamp = Long.toString(System.currentTimeMillis());
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        byte[] signature = mac.doFinal((timestamp + "GET" + path).getBytes(StandardCharsets.UTF_8));
        Map<String, String> headers = new HashMap<>();
        headers.put("ACCESS-KEY", key);
        headers.put("ACCESS-PASSPHRASE", passphrase);
        headers.put("ACCESS-TIMESTAMP", timestamp);
        headers.put("ACCESS-SIGN", Base64.getEncoder().encodeToString(signature));
        headers.put("Content-Type", "application/json");
        if ("demo".equals(mode)) headers.put("paptrading", "1");

        Object reply;
        try {
            reply = ExchangeHttp.get(ORIGIN + path, headers);
        } catch (Failure error) {
            if (error.status == 429 || error.status == 504) {
                throw new Failure(error.status, "Bitget 계좌를 조회하지 못했습니다. 잠시 후 다시 시도해 주세요.");
            }
            throw invalidResponse();
        }
        if (!(reply instanceof JSONObject) || !"00000".equals(((JSONObject) reply).opt("code"))) {
            throw invalidResponse();
        }
        return ((JSONObject) reply).getJSONObject("data");
    }

    private static void checkPermission(JSONObject info) throws Failure {
        // uta_trade는 읽기 전용 키로 포지션을 조회할 때도 쓰인다.
        if (!"read-only".equals(info.opt("permType"))) throw denied();
        if (!info.has("permissions")) return;
        JSONArray permissions = info.optJSONArray("permissions");
        if (permissions == null) throw denied();
        for (int i = 0; i < permissions.length(); i++) {
            Object permission = permissions.opt(i);
            if (!"uta_mgt".equals(permission) && !"uta_trade".equals(permission)) throw denied();
        }
    }

    private static Failure denied() {
        return new Failure(403, "Bitget에서 통합 계좌 읽기 권한만 부여한 API 키를 사용해 주세요.");
    }

    private String checked(String value) throws Failure {
        if (value.contains(key) || value.contains(secret) || value.contains(passphrase)) throw invalidResponse();
        return value;
    }

    private String symbol(JSONObject row, String field) throws Failure {
        Object value = row.opt(field);
        if (!(value instanceof String) || !SYMBOL.matcher((String) value).matches()) throw invalidResponse();
        return checked((String) value);
    }

    private String decimal(JSONObject row, String field, boolean optional) throws Failure {
        Object raw = row.opt(field);
        if (optional && (row.isNull(field) || "".equals(raw))) return "";
        if (!(raw instanceof String)) throw invalidResponse();
        String value = (String) raw;
        if (value.length() > 128 || !DECIMAL.matcher(value).matches() ||
                !Double.isFinite(Double.parseDouble(value))) throw invalidResponse();
        return checked(value);
    }

    private JSONArray balances(JSONArray rows) throws Failure, JSONException {
        JSONArray result = new JSONArray();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            result.put(new JSONObject().put("ccy", symbol(row, "coin"))
                .put("eq", decimal(row, "equity", false)).put("availBal", decimal(row, "available", true)));
        }
        return result;
    }

    private JSONArray positions(JSONArray rows) throws Failure, JSONException {
        JSONArray result = new JSONArray();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            String pos = decimal(row, "total", false);
            Object side = row.opt("posSide");
            Object coin = row.isNull("marginCoin") ? "" : row.opt("marginCoin");
            if ((row.has("category") && !"USDT-FUTURES".equals(row.opt("category"))) ||
                    (!"long".equals(side) && !"short".equals(side)) ||
                    (!"".equals(coin) && !"USDT".equals(coin))) throw invalidResponse();
            JSONObject position = new JSONObject().put("instId", symbol(row, "symbol"))
                .put("posSide", checked((String) side)).put("pos", pos)
                .put("avgPx", decimal(row, "avgPrice", true)).put("markPx", decimal(row, "markPrice", true))
                .put("upl", decimal(row, "unrealisedPnl", true)).put("ccy", checked((String) coin));
            int sign = new BigDecimal(pos).signum();
            if (sign < 0) throw invalidResponse();
            if (sign > 0) result.put(position);
        }
        return result;
    }
}
