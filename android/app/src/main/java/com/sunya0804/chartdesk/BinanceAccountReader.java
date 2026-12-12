package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 조회마다 새로 만들며 자격 증명, 서명, 잔고를 저장하지 않는다. */
final class BinanceAccountReader {
    private static final String[] WRITE_PERMISSIONS = {
        "enableWithdrawals", "enableInternalTransfer", "permitsUniversalTransfer",
        "enableMargin", "enableFutures", "enableVanillaOptions", "enableFixApiTrade",
        "enableSpotAndMarginTrading", "enablePortfolioMarginTrading"
    };
    private static final Pattern PERMISSION = Pattern.compile("^(enable|permits)", Pattern.CASE_INSENSITIVE);
    private static final Pattern CREDENTIAL = Pattern.compile("[!-~]{1,256}");
    private static final Pattern SYMBOL = Pattern.compile("[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff._-]{0,127}");
    private static final Pattern DECIMAL = Pattern.compile("-?[0-9]+(?:\\.[0-9]+)?");
    private static final String HEX = "0123456789abcdef";

    private final String key;
    private final String secret;
    private final List<String> sensitive = new ArrayList<>();

    private BinanceAccountReader(String key, String secret) {
        this.key = key;
        this.secret = secret;
        sensitive.add(key);
        sensitive.add(secret);
    }

    static JSONObject read(String mode, String key, String secret, String passphrase, boolean includeFutures)
            throws ExchangeHttp.Failure {
        if (!"demo".equals(mode) && !"live".equals(mode)) {
            throw new ExchangeHttp.Failure(400, "계좌 유형을 확인해 주세요.");
        }
        if (key == null || secret == null || !CREDENTIAL.matcher(key).matches() || !CREDENTIAL.matcher(secret).matches()) {
            throw new ExchangeHttp.Failure(400, "바이낸스 API 키와 시크릿을 확인해 주세요.");
        }
        try {
            return new BinanceAccountReader(key, secret).account(mode, includeFutures);
        } catch (JSONException | GeneralSecurityException invalid) {
            throw invalidResponse();
        } catch (RuntimeException unexpected) {
            throw invalidResponse();
        }
    }

    private JSONObject account(String mode, boolean includeFutures)
            throws ExchangeHttp.Failure, GeneralSecurityException, JSONException {
        boolean demo = "demo".equals(mode);
        String spot = demo ? "https://demo-api.binance.com" : "https://api.binance.com";
        String futures = demo ? "https://demo-fapi.binance.com" : "https://fapi.binance.com";
        if (!demo) verifyPermissions(object(get(spot + "/sapi/v1/account/apiRestrictions")));
        JSONArray funds = new JSONArray();
        appendBalances(funds, object(get(spot + "/api/v3/account")).getJSONArray("balances"), false);
        JSONArray open = new JSONArray();
        if (includeFutures) {
            appendBalances(funds, object(get(futures + "/fapi/v3/account")).getJSONArray("assets"), true);
            Object risk = get(futures + "/fapi/v3/positionRisk");
            if (!(risk instanceof JSONArray)) throw invalidResponse();
            open = positions((JSONArray) risk);
        }
        rejectEcho(funds);
        rejectEcho(open);
        String scope = includeFutures ? "현물 잔고, USDⓈ-M 선물 지갑 잔고(미실현 손익 제외) 및 포지션" : "현물 잔고";
        if (demo) scope += " · 모의 계좌는 읽기 전용 키인지 직접 확인해 주세요.";
        return new JSONObject().put("exchange", "binance").put("mode", mode).put("connected", true)
            .put("totalEq", "").put("balances", funds).put("positions", open)
            .put("updatedAt", System.currentTimeMillis()).put("permissionVerified", !demo).put("scope", scope);
    }

    private Object get(String endpoint) throws GeneralSecurityException, ExchangeHttp.Failure {
        String query = "timestamp=" + System.currentTimeMillis();
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        StringBuilder signature = new StringBuilder(64);
        for (byte b : mac.doFinal(query.getBytes(StandardCharsets.UTF_8))) {
            signature.append(HEX.charAt((b & 255) >>> 4)).append(HEX.charAt(b & 15));
        }
        sensitive.add(signature.toString());
        try {
            return ExchangeHttp.get(endpoint + "?" + query + "&signature=" + signature,
                Collections.singletonMap("X-MBX-APIKEY", key));
        } catch (ExchangeHttp.Failure error) {
            if (error.status == 429) throw new ExchangeHttp.Failure(429, "바이낸스 요청이 많습니다. 잠시 후 다시 시도해 주세요.");
            if (error.status == 504) throw new ExchangeHttp.Failure(504, "바이낸스 계좌 조회 시간이 초과되었습니다.");
            throw new ExchangeHttp.Failure(502, "바이낸스 계좌를 조회하지 못했습니다. 계좌 유형과 키 설정을 확인해 주세요.");
        }
    }

    private static ExchangeHttp.Failure invalidResponse() {
        return new ExchangeHttp.Failure(502, "바이낸스 계좌 응답을 확인할 수 없습니다.");
    }

    private static JSONObject object(Object value) throws ExchangeHttp.Failure {
        if (!(value instanceof JSONObject)) throw invalidResponse();
        JSONObject row = (JSONObject) value;
        if (row.has("code") || row.has("msg") || row.has("error") || Boolean.FALSE.equals(row.opt("success"))) {
            throw invalidResponse();
        }
        return row;
    }

    private static void verifyPermissions(JSONObject flags) throws ExchangeHttp.Failure {
        boolean safe = Boolean.TRUE.equals(flags.opt("enableReading"));
        for (String name : WRITE_PERMISSIONS) {
            if (!Boolean.FALSE.equals(flags.opt(name))) safe = false;
        }
        for (Iterator<String> keys = flags.keys(); keys.hasNext();) {
            String name = keys.next();
            if (PERMISSION.matcher(name).find() && !"enableReading".equals(name) && !"enableFixReadOnly".equals(name)
                    && !Boolean.FALSE.equals(flags.opt(name))) safe = false;
        }
        if (!safe) throw new ExchangeHttp.Failure(403, "바이낸스에서 읽기 권한만 부여한 API 키를 사용해 주세요.");
    }

    private static String field(JSONObject row, String name, Pattern format, boolean optional) throws ExchangeHttp.Failure {
        if (optional && (row.isNull(name) || "".equals(row.opt(name)))) return "";
        Object raw = row.opt(name);
        if (!(raw instanceof String) || ((String) raw).length() > 128 || !format.matcher((String) raw).matches()) {
            throw invalidResponse();
        }
        return (String) raw;
    }

    private static void appendBalances(JSONArray result, JSONArray rows, boolean futures)
            throws ExchangeHttp.Failure, JSONException {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = object(rows.get(i));
            String ccy = field(row, "asset", SYMBOL, false);
            if (!seen.add(ccy)) throw invalidResponse();
            String avail = field(row, futures ? "availableBalance" : "free", DECIMAL, futures);
            String eq;
            if (futures) {
                eq = field(row, "walletBalance", DECIMAL, false);
            } else {
                String locked = field(row, "locked", DECIMAL, false);
                if (avail.startsWith("-") || locked.startsWith("-")) throw invalidResponse();
                eq = new BigDecimal(avail).add(new BigDecimal(locked)).toPlainString();
            }
            if (new BigDecimal(eq).signum() != 0 || (!avail.isEmpty() && new BigDecimal(avail).signum() != 0)) {
                result.put(new JSONObject().put("ccy", ccy).put("eq", eq).put("availBal", avail)
                    .put("wallet", futures ? "futures" : "spot"));
            }
        }
    }

    private static JSONArray positions(JSONArray rows) throws ExchangeHttp.Failure, JSONException {
        JSONArray result = new JSONArray();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = object(rows.get(i));
            String instId = field(row, "symbol", SYMBOL, false);
            Object side = row.opt("positionSide");
            String posSide;
            if ("BOTH".equals(side)) posSide = "net";
            else if ("LONG".equals(side)) posSide = "long";
            else if ("SHORT".equals(side)) posSide = "short";
            else throw invalidResponse();
            if (!seen.add(instId + ":" + posSide)) throw invalidResponse();
            String pos = field(row, "positionAmt", DECIMAL, false);
            String avgPx = field(row, "entryPrice", DECIMAL, true);
            String markPx = field(row, "markPrice", DECIMAL, true);
            String upl = field(row, "unRealizedProfit", DECIMAL, true);
            String ccy = field(row, "marginAsset", SYMBOL, true);
            if (avgPx.startsWith("-") || markPx.startsWith("-")) throw invalidResponse();
            int sign = new BigDecimal(pos).signum();
            if (sign == 0) continue;
            if (("LONG".equals(side) && sign < 0) || ("SHORT".equals(side) && sign > 0)) throw invalidResponse();
            result.put(new JSONObject().put("instId", instId).put("posSide", posSide).put("pos", pos)
                .put("avgPx", avgPx).put("markPx", markPx).put("upl", upl).put("ccy", ccy));
        }
        return result;
    }

    private void rejectEcho(JSONArray rows) throws JSONException, ExchangeHttp.Failure {
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            for (Iterator<String> fields = row.keys(); fields.hasNext();) {
                String value = row.getString(fields.next());
                for (String token : sensitive) {
                    if (value.equals(token) || (token.length() >= 8 && value.contains(token))) throw invalidResponse();
                }
            }
        }
    }
}
