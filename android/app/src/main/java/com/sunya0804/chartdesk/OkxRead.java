package com.sunya0804.chartdesk;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * OKX 실계좌 읽기 전용. 데스크톱 screener.mjs의 okxReadGet·checkReadKey·readAccount를 옮긴 것이다.
 * GET만 하고 아래 세 주소 말고는 부르지 않는다(주문·이체 주소는 이 코드로 닿지 않는다). 오류는 사람이 읽을 문장의 IOException으로 던진다.
 */
final class OkxRead {
    private static final String BASE = "https://www.okx.com";
    static final String CONFIG = "/api/v5/account/config";
    static final String BALANCE = "/api/v5/account/balance?ccy=USDT";
    static final String POSITIONS = "/api/v5/account/positions";
    private static final List<String> PATHS = Arrays.asList(CONFIG, BALANCE, POSITIONS);
    // OKX는 밀리초까지 있는 UTC 시각을 받는다(자바스크립트의 toISOString 모양).
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    private OkxRead() {
    }

    /** base64(HMAC-SHA256(secret, timestamp + method + path)). GET이라 본문은 없다. */
    static String sign(String secret, String timestamp, String method, String path) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return Base64.getEncoder().encodeToString(mac.doFinal((timestamp + method + path).getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static JSONArray get(String key, String secret, String passphrase, String path) throws IOException {
        if (!PATHS.contains(path)) throw new IOException("읽기 전용 주소가 아닙니다");
        String timestamp = STAMP.format(Instant.now());
        HttpURLConnection connection = (HttpURLConnection) new URL(BASE + path).openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(10000);
        // 키가 담긴 머리말이 OKX 밖으로 따라가지 않게 한다.
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("OK-ACCESS-KEY", key);
        connection.setRequestProperty("OK-ACCESS-SIGN", sign(secret, timestamp, "GET", path));
        connection.setRequestProperty("OK-ACCESS-TIMESTAMP", timestamp);
        connection.setRequestProperty("OK-ACCESS-PASSPHRASE", passphrase);
        try {
            int status = connection.getResponseCode();
            InputStream error = connection.getErrorStream();
            return data(status, new String(LocalServer.readAll(error != null ? error : connection.getInputStream()), StandardCharsets.UTF_8));
        } finally {
            connection.disconnect();
        }
    }

    /** OKX 응답의 data. code가 "0"이 아니면 OKX가 준 문장(없으면 HTTP 상태)으로 던진다. */
    static JSONArray data(int status, String text) throws IOException {
        JSONObject reply;
        try {
            reply = new JSONObject(text);
        } catch (JSONException bad) {
            reply = new JSONObject();
        }
        if (!"0".equals(reply.optString("code"))) {
            String message = text(reply, "msg");
            throw new IOException(message.isEmpty() ? "HTTP " + status : message);
        }
        JSONArray data = reply.optJSONArray("data");
        return data != null ? data : new JSONArray();
    }

    /** 키 권한 확인(account/config의 data). 정확히 read_only가 아니면 거절한다. */
    static JSONObject keyInfo(JSONArray configData) throws IOException, JSONException {
        JSONObject config = configData.optJSONObject(0);
        String perm = config == null ? "" : text(config, "perm");
        if (!perm.equals("read_only")) throw new IOException("이 키의 권한이 '" + (perm.isEmpty() ? "알 수 없음" : perm) + "'입니다. OKX에서 권한을 '읽기'만 체크한 키를 새로 만들어 넣으세요 (거래·출금 권한이 있는 키는 저장하지 않습니다)");
        String uid = text(config, "uid");
        return new JSONObject().put("perm", perm).put("ipBound", !text(config, "ip").isEmpty()).put("uidTail", uid.substring(Math.max(0, uid.length() - 4)));
    }

    /** USDT 자산·주문 가능 금액과 열린 포지션(account/balance와 account/positions의 data). */
    static JSONObject account(JSONArray balanceData, JSONArray positionsData) throws JSONException {
        JSONObject balance = balanceData.optJSONObject(0);
        JSONArray details = balance == null ? null : balance.optJSONArray("details");
        JSONObject usdt = null;
        for (int i = 0; details != null && usdt == null && i < details.length(); i++) {
            JSONObject detail = details.optJSONObject(i);
            if (detail != null && "USDT".equals(detail.optString("ccy"))) usdt = detail;
        }
        JSONArray positions = new JSONArray();
        for (int i = 0; i < positionsData.length(); i++) {
            JSONObject p = positionsData.optJSONObject(i);
            if (p == null || number(p, "pos") == 0) continue;
            JSONObject position = new JSONObject().put("instId", text(p, "instId")).put("pos", number(p, "pos"))
                .put("avgPx", number(p, "avgPx")).put("upl", number(p, "upl")).put("lever", number(p, "lever"));
            if (!text(p, "markPx").isEmpty()) position.put("markPx", number(p, "markPx"));
            if (!text(p, "posSide").isEmpty()) position.put("posSide", text(p, "posSide"));
            positions.put(position);
        }
        return new JSONObject().put("equity", usdt == null ? 0 : number(usdt, "eq")).put("available", usdt == null ? 0 : number(usdt, "availBal")).put("positions", positions);
    }

    /** 화면에 돌려줄 연결 상태. 키·시크릿·암호는 넣지 않는다. */
    static JSONObject status(String key, String secret, String passphrase) throws IOException, JSONException {
        JSONObject status = keyInfo(get(key, secret, passphrase, CONFIG)).put("connected", true);
        JSONObject account = account(get(key, secret, passphrase, BALANCE), get(key, secret, passphrase, POSITIONS));
        return status.put("equity", account.get("equity")).put("available", account.get("available")).put("positions", account.get("positions"));
    }

    private static String text(JSONObject object, String name) {
        return object.isNull(name) ? "" : object.optString(name);
    }

    // OKX는 숫자를 문자열로 주고, 없는 값은 빈 문자열이다. 숫자가 아니면 0으로 본다(JSON에 NaN을 넣을 수 없다).
    private static double number(JSONObject object, String name) {
        double value = object.optDouble(name, 0);
        return Double.isNaN(value) || Double.isInfinite(value) ? 0 : value;
    }
}
