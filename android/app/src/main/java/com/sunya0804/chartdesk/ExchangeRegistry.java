package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Iterator;
import java.util.regex.Pattern;

/** 로컬 계좌 API의 입력과 읽기 전용 리더 간 계약. 경로와 리더는 앱에 고정한다. */
final class ExchangeRegistry {
    private static final Pattern FIELD = Pattern.compile("[!-~]{1,256}");
    // Binance의 자산명과 종목 코드에는 한자가 올 수 있다. 키와 별도로 검사한다.
    private static final Pattern SYMBOL = Pattern.compile("[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff._-]{0,127}");
    private static final Pattern PEM = Pattern.compile(
        "-----BEGIN (EC PRIVATE KEY|PRIVATE KEY)-----\\n[A-Za-z0-9+/][A-Za-z0-9+/\\n]*={0,2}\\n-----END \\1-----\\n?");
    private static final Pattern NUMBER = Pattern.compile("[+-]?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?");
    private static final Pattern KOREAN = Pattern.compile("[가-힣]");

    private ExchangeRegistry() {}

    private static boolean field(Object value) {
        return value instanceof String && FIELD.matcher((String) value).matches();
    }

    private static boolean symbol(Object value) {
        return value instanceof String && SYMBOL.matcher((String) value).matches();
    }

    private static boolean pem(Object value) {
        if (!(value instanceof String)) return false;
        String text = (String) value;
        return text.length() <= 4096 && PEM.matcher(text.replace("\r\n", "\n")).matches();
    }

    private static boolean hasWallets(String id) {
        return "binance".equals(id) || "gate".equals(id);
    }

    static boolean validCredentials(OkxAccountStore store, JSONObject fields) {
        String id = store.exchange;
        boolean passphrase = "okx".equals(id) || "bitget".equals(id);
        boolean futures = hasWallets(id);
        if (!field(fields.opt("key"))) return false;
        Object secret = fields.opt("secret");
        if ("coinbase".equals(id) ? !pem(secret) : !field(secret)) return false;
        if (passphrase && !field(fields.opt("passphrase"))) return false;
        if (futures && !(fields.opt("includeFutures") instanceof Boolean)) return false;
        if (store == OkxAccountStore.GATE_DEMO && !Boolean.TRUE.equals(fields.opt("includeFutures"))) return false;
        return fields.length() == 2 + (passphrase ? 1 : 0) + (futures ? 1 : 0);
    }

    static JSONObject read(OkxAccountStore store, JSONObject fields)
            throws JSONException, OkxAccountReader.ReadException, ExchangeHttp.Failure {
        if (!validCredentials(store, fields)) throw new ExchangeHttp.Failure(500, "저장된 연결 정보를 확인하세요");
        String mode = store.mode;
        String key = fields.getString("key");
        String secret = fields.getString("secret");
        String pass = fields.optString("passphrase", "");
        boolean futures = Boolean.TRUE.equals(fields.opt("includeFutures"));
        if ("okx".equals(store.exchange)) return OkxAccountReader.read(mode, key, secret, pass);
        JSONObject result = switch (store.exchange) {
            case "binance" -> BinanceAccountReader.read(mode, key, secret, "", futures);
            case "bybit" -> BybitAccountReader.read(mode, key, secret, "");
            case "bitget" -> BitgetAccountReader.read(mode, key, secret, pass);
            case "gate" -> GateAccountReader.read(mode, key, secret, "", futures);
            case "coinbase" -> CoinbaseAccountReader.read(mode, key, secret, "");
            case "upbit" -> UpbitAccountReader.read(mode, key, secret, "");
            case "bithumb" -> BithumbAccountReader.read(mode, key, secret, "");
            default -> throw new ExchangeHttp.Failure(404, "없는 거래소입니다");
        };
        boolean verified = switch (store.exchange) {
            case "binance" -> store == OkxAccountStore.BINANCE_LIVE;
            case "bybit", "bitget", "coinbase" -> true;
            default -> false;
        };
        if (result == null || !(result.opt("permissionVerified") instanceof Boolean)) throw invalid();
        if (!Boolean.valueOf(verified).equals(result.opt("permissionVerified"))) {
            throw new ExchangeHttp.Failure(403, "읽기 전용 권한을 확인할 수 없습니다");
        }
        checkResult(store, result, futures, new String[]{key, secret, pass});
        String scope = result.getString("scope");
        if (!verified && !(scope.contains("권한") && scope.contains("자동"))) {
            result.put("scope", scope + " · 추가 권한은 자동으로 확인할 수 없습니다. 읽기 전용 키를 사용하세요.");
        }
        return result;
    }

    private static ExchangeHttp.Failure invalid() {
        return new ExchangeHttp.Failure(502, "거래소 계좌 응답을 확인할 수 없습니다");
    }

    private static boolean decimal(Object value, boolean optional) {
        return value instanceof String && ((optional && "".equals(value)) || NUMBER.matcher((String) value).matches());
    }

    // 정상 응답에 허용한 필드로 자격 증명이 되돌아오는 경우도 막는다.
    private static void checkStrings(JSONObject row, String[] credentials) throws ExchangeHttp.Failure {
        for (Iterator<String> it = row.keys(); it.hasNext();) {
            String name = it.next();
            if ("exchange".equals(name) || "mode".equals(name) || "posSide".equals(name) || "wallet".equals(name)) continue;
            Object value = row.opt(name);
            if (!(value instanceof String)) continue;
            String text = (String) value;
            for (String credential : credentials) {
                if (!credential.isEmpty() && (text.equals(credential)
                        || (credential.length() >= 8 && text.contains(credential)))) throw invalid();
            }
        }
    }

    private static void checkResult(OkxAccountStore store, JSONObject result, boolean futures,
                                    String[] credentials) throws ExchangeHttp.Failure {
        boolean positionsAllowed = futures || "bybit".equals(store.exchange) || "bitget".equals(store.exchange);
        boolean wallets = hasWallets(store.exchange);
        JSONArray balances = result.optJSONArray("balances");
        JSONArray positions = result.optJSONArray("positions");
        Object updated = result.opt("updatedAt");
        Object scope = result.opt("scope");
        if (result.length() != 9 || !store.exchange.equals(result.opt("exchange"))
                || !store.mode.equals(result.opt("mode")) || !Boolean.TRUE.equals(result.opt("connected"))
                || !(updated instanceof Long || updated instanceof Integer) || ((Number) updated).longValue() <= 0
                || !(scope instanceof String) || !KOREAN.matcher((String) scope).find()
                || !decimal(result.opt("totalEq"), true) || balances == null || positions == null
                || (!positionsAllowed && positions.length() != 0)) throw invalid();
        checkStrings(result, credentials);
        for (int i = 0; i < balances.length(); i++) {
            JSONObject row = balances.optJSONObject(i);
            if (row == null || row.length() != (wallets ? 4 : 3) || !symbol(row.opt("ccy"))
                    || !decimal(row.opt("eq"), false) || !decimal(row.opt("availBal"), true)) throw invalid();
            if (wallets) {
                Object wallet = row.opt("wallet");
                boolean spot = store != OkxAccountStore.GATE_DEMO && "spot".equals(wallet);
                if (!spot && !(futures && "futures".equals(wallet))) throw invalid();
            }
            checkStrings(row, credentials);
        }
        for (int i = 0; i < positions.length(); i++) {
            JSONObject row = positions.optJSONObject(i);
            if (row == null || row.length() != (row.has("unit") ? 8 : 7)
                    || !symbol(row.opt("instId")) || !("".equals(row.opt("ccy")) || symbol(row.opt("ccy")))
                    || (row.has("unit") && !(row.opt("unit") instanceof String))
                    || !decimal(row.opt("pos"), false) || !decimal(row.opt("avgPx"), true)
                    || !decimal(row.opt("markPx"), true) || !decimal(row.opt("upl"), true)) throw invalid();
            Object side = row.opt("posSide");
            if (!"long".equals(side) && !"short".equals(side) && !"net".equals(side)) throw invalid();
            checkStrings(row, credentials);
        }
    }
}
