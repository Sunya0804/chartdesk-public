package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class BithumbAccountReader {
    private static final String URL = "https://api.bithumb.com/v1/accounts";
    private static final Pattern CREDENTIAL = Pattern.compile("[!-~]{1,256}");
    private static final Pattern CURRENCY = Pattern.compile("[A-Z0-9]{1,32}");
    private static final Pattern AMOUNT = Pattern.compile("[0-9]+(?:\\.[0-9]+)?");

    private BithumbAccountReader() {}

    static JSONObject read(String mode, String key, String secret, String passphrase) throws ExchangeHttp.Failure {
        if (!"live".equals(mode)) {
            throw new ExchangeHttp.Failure(400, "빗썸은 실계좌만 지원합니다.");
        }
        if (key == null || secret == null || !CREDENTIAL.matcher(key).matches() || !CREDENTIAL.matcher(secret).matches()) {
            throw new ExchangeHttp.Failure(400, "빗썸 API 키와 시크릿을 확인해 주세요.");
        }

        try {
            String auth = "Bearer " + token(key, secret);
            Object rows;
            try {
                rows = ExchangeHttp.get(URL, Collections.singletonMap("Authorization", auth));
            } catch (ExchangeHttp.Failure error) {
                // 전송 계층의 메시지나 원인에는 인증 헤더 또는 원격 본문이 포함될 수 있다.
                if (error.status == 401 || error.status == 403) {
                    throw new ExchangeHttp.Failure(error.status, "빗썸 API 키와 자산 조회 권한을 확인해 주세요.");
                }
                if (error.status == 429 || error.status == 504) {
                    throw new ExchangeHttp.Failure(error.status, "빗썸 계좌를 잠시 후 다시 조회해 주세요.");
                }
                throw invalidResponse();
            }
            if (!(rows instanceof JSONArray)) throw invalidResponse();
            JSONArray balances = balances((JSONArray) rows, key, secret);
            return new JSONObject().put("exchange", "bithumb").put("mode", mode).put("connected", true)
                .put("totalEq", "").put("balances", balances).put("positions", new JSONArray())
                .put("updatedAt", System.currentTimeMillis())
                .put("scope", "빗썸 현물 잔고 (잠금 포함) · 읽기 전용 키 확인 필요")
                .put("permissionVerified", false);
        } catch (GeneralSecurityException signing) {
            throw new ExchangeHttp.Failure(500, "빗썸 인증 서명을 만들 수 없습니다.");
        } catch (JSONException malformed) {
            throw invalidResponse();
        } catch (RuntimeException unexpected) {
            throw invalidResponse();
        }
    }

    private static String token(String key, String secret) throws GeneralSecurityException, JSONException {
        Base64.Encoder encoder = Base64.getUrlEncoder().withoutPadding();
        JSONObject header = new JSONObject().put("alg", "HS256").put("typ", "JWT");
        JSONObject payload = new JSONObject().put("access_key", key).put("nonce", UUID.randomUUID().toString())
            .put("timestamp", System.currentTimeMillis());
        String input = encoder.encodeToString(header.toString().getBytes(StandardCharsets.UTF_8)) + "."
            + encoder.encodeToString(payload.toString().getBytes(StandardCharsets.UTF_8));
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), mac.getAlgorithm()));
        return input + "." + encoder.encodeToString(mac.doFinal(input.getBytes(StandardCharsets.UTF_8)));
    }

    private static ExchangeHttp.Failure invalidResponse() {
        return new ExchangeHttp.Failure(502, "빗썸 계좌 응답을 확인할 수 없습니다.");
    }

    private static String amount(Object value) throws ExchangeHttp.Failure {
        if (!(value instanceof String) || ((String) value).length() > 128
                || !AMOUNT.matcher((String) value).matches()) throw invalidResponse();
        return (String) value;
    }

    private static boolean echoes(String value, String credential) {
        return value.equals(credential) || (credential.length() >= 8 && value.contains(credential));
    }

    private static JSONArray balances(JSONArray rows, String key, String secret)
            throws JSONException, ExchangeHttp.Failure {
        Set<String> seen = new HashSet<>();
        JSONArray result = new JSONArray();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            Object currency = row.opt("currency");
            if (row.has("error") || !(currency instanceof String)) throw invalidResponse();
            String ccy = (String) currency;
            if (!CURRENCY.matcher(ccy).matches() || !seen.add(ccy)) throw invalidResponse();
            String balance = amount(row.opt("balance"));
            String locked = amount(row.opt("locked"));
            String eq = new BigDecimal(balance).add(new BigDecimal(locked)).toPlainString();
            for (String value : new String[] {ccy, balance, locked, eq}) {
                if (echoes(value, key) || echoes(value, secret)) throw invalidResponse();
            }
            result.put(new JSONObject().put("ccy", ccy).put("eq", eq).put("availBal", balance));
        }
        return result;
    }
}
