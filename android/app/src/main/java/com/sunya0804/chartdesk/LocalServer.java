package com.sunya0804.chartdesk;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.util.JsonReader;
import android.util.JsonToken;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringReader;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * 데스크톱 앱의 server.mjs를 옮긴 것. 화면(public 폴더)을 내주고, 웹뷰에서 직접 부를 수 없는 주소(시세, AI)를 대신 부른다.
 * 127.0.0.1에서만 듣고, /api/ 요청은 앱이 웹뷰에 넣어 둔 쿠키(token)가 있어야 받는다. 같은 휴대폰의 다른 앱이 키를 쓰지 못하게 하려는 것이다.
 */
final class LocalServer {
    // 웹뷰의 저장소(localStorage)는 주소의 포트마다 따로라서 포트를 고정한다. 다른 앱이 쓰고 있으면 다음 번호를 쓴다.
    private static final int[] PORTS = { 47380, 47381, 47382, 47383 };
    // 판매판은 IndexedDB 기기 키의 origin을 유지해야 하므로 점유 시에도 다른 포트로 바꾸지 않는다.
    private static final int[] MARKET_PORTS = { 47383 };
    static final String COOKIE = "chartdesk_token";
    private static final String EXCHANGE = "/api/exchange/";
    private static final String PRACTICE = "/api/practice-quote/";
    private static final Pattern JSON_TYPE = Pattern.compile(
        "application/json(?:\\s*;\\s*charset\\s*=\\s*(?:utf-8|\"utf-8\"))?", Pattern.CASE_INSENSITIVE);

    private static final Map<String, String> TYPES = new HashMap<>();
    static {
        TYPES.put("html", "text/html; charset=utf-8");
        TYPES.put("js", "text/javascript; charset=utf-8");
        TYPES.put("css", "text/css; charset=utf-8");
        TYPES.put("svg", "image/svg+xml");
        TYPES.put("json", "application/json; charset=utf-8");
        TYPES.put("png", "image/png");
        TYPES.put("woff2", "font/woff2");
    }

    // 대신 불러 줄 수 있는 주소. 여기에 없는 호스트나 경로는 거절한다.
    private static final String[][] PROXY_ROUTES = {
        { "query1.finance.yahoo.com", "/v8/finance/chart/" },
        { "query2.finance.yahoo.com", "/v1/finance/search" },
        // 오른쪽 패널의 관련 뉴스(한국어 기사)
        { "news.google.com", "/rss/search" },
    };

    private final AssetManager assets;
    private final Context appContext;
    private final SharedPreferences keys;
    private final SharedPreferences notifyPrefs;
    private final SharedPreferences okxPrefs;
    private final String token;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket socket;
    private int port;

    LocalServer(Context context, String token) {
        this.appContext = context.getApplicationContext();
        this.assets = context.getAssets();
        this.keys = context.getSharedPreferences("ai-keys", Context.MODE_PRIVATE);
        this.notifyPrefs = context.getSharedPreferences("notify", Context.MODE_PRIVATE);
        this.okxPrefs = context.getSharedPreferences("okx-read", Context.MODE_PRIVATE);
        this.token = token;
    }

    int start(boolean market) throws IOException {
        IOException last = null;
        for (int candidate : market ? MARKET_PORTS : PORTS) {
            try {
                socket = new ServerSocket(candidate, 50, InetAddress.getByName("127.0.0.1"));
                port = candidate;
                break;
            } catch (IOException error) {
                last = error;
            }
        }
        if (socket == null) throw last;
        Thread accept = new Thread(() -> {
            while (!socket.isClosed()) {
                try {
                    Socket client = socket.accept();
                    pool.execute(() -> serve(client));
                } catch (IOException ignored) {
                    // 닫힐 때 여기로 온다.
                }
            }
        }, "chartdesk-server");
        accept.setDaemon(true);
        accept.start();
        return port;
    }

    void stop() {
        try {
            if (socket != null) socket.close();
        } catch (IOException ignored) {
        }
        pool.shutdownNow();
    }

    // ---------- HTTP ----------

    private static final class Request {
        String method;
        String path;
        boolean invalidExchangeRequest;
        final Map<String, String> query = new HashMap<>();
        final Map<String, String> headers = new HashMap<>();
        byte[] body = new byte[0];

        boolean exchangeRequest() {
            return path.startsWith(EXCHANGE) || path.startsWith(PRACTICE);
        }

        JSONObject json() throws JSONException {
            return new JSONObject(new String(body, StandardCharsets.UTF_8));
        }
    }

    /** 사람이 읽을 오류가 담긴 응답. */
    private static final class Failure extends Exception {
        final int status;

        Failure(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private void serve(Socket client) {
        try (Socket ignored = client; InputStream in = client.getInputStream(); OutputStream out = client.getOutputStream()) {
            client.setSoTimeout(30000);
            Request request;
            try {
                request = read(in);
            } catch (IllegalArgumentException malformedUrl) {
                sendJson(out, 400, error("잘못된 요청입니다"));
                return;
            }
            if (request == null) return;
            client.setSoTimeout(0);
            try {
                route(request, out);
            } catch (Failure failure) {
                sendJson(out, failure.status, error(failure.getMessage()));
            } catch (JSONException error) {
                sendJson(out, 400, error("잘못된 요청입니다"));
            } catch (IOException error) {
                if (request.exchangeRequest()) return; // 응답 소켓이 닫혔다.
                sendJson(out, 502, error(String.valueOf(error.getMessage())));
            }
        } catch (IOException ignored) {
            // 웹뷰가 연결을 끊었다.
        }
    }

    private static Request read(InputStream in) throws IOException {
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int b = in.read();
            if (b < 0) return null;
            head.write(b);
            matched = (b == (matched % 2 == 0 ? '\r' : '\n')) ? matched + 1 : (b == '\r' ? 1 : 0);
            if (head.size() > 65536) return null;
        }
        String[] lines = head.toString("ISO-8859-1").split("\r\n");
        String[] first = lines[0].split(" ");
        if (first.length < 2) return null;
        Request request = new Request();
        request.method = first[0];
        String target = first[1];
        int mark = target.indexOf('?');
        request.path = URLDecoder.decode(mark < 0 ? target : target.substring(0, mark), "UTF-8");
        boolean exchange = request.exchangeRequest();
        if (exchange) {
            request.invalidExchangeRequest = !target.equals(request.path) || first.length != 3
                || !("HTTP/1.1".equals(first[2]) || "HTTP/1.0".equals(first[2]));
        } else if (mark >= 0) {
            for (String pair : target.substring(mark + 1).split("&")) {
                if (pair.isEmpty()) continue;
                int equals = pair.indexOf('=');
                String name = URLDecoder.decode(equals < 0 ? pair : pair.substring(0, equals), "UTF-8");
                request.query.put(name, equals < 0 ? "" : URLDecoder.decode(pair.substring(equals + 1), "UTF-8"));
            }
        }
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon <= 0) {
                request.invalidExchangeRequest = true;
                continue;
            }
            String name = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
            String previous = request.headers.put(name, lines[i].substring(colon + 1).trim());
            if (exchange && (previous != null || name.length() != colon || lines[i].indexOf('\0') >= 0
                    || lines[i].indexOf('\r') >= 0 || lines[i].indexOf('\n') >= 0)) {
                request.invalidExchangeRequest = true;
            }
        }
        int length = 0;
        try {
            length = Integer.parseInt(request.headers.getOrDefault("content-length", "0"));
        } catch (NumberFormatException ignored) {
            request.invalidExchangeRequest = true;
        }
        if (exchange && (request.invalidExchangeRequest || request.headers.containsKey("transfer-encoding")
                || !request.headers.getOrDefault("content-length", "0").matches("[0-9]+")
                || length < 0 || length > 8192
                || (length != 0 && (request.path.startsWith(PRACTICE) || !"POST".equals(request.method))))) {
            request.invalidExchangeRequest = true;
            return request;
        }
        if (length < 0 || length > 2_000_000) return null;
        request.body = new byte[length];
        int read = 0;
        while (read < length) {
            int n = in.read(request.body, read, length - read);
            if (n < 0) {
                if (!exchange) return null;
                request.invalidExchangeRequest = true;
                return request;
            }
            read += n;
        }
        return request;
    }

    private static void writeHead(OutputStream out, int status, String type, long length) throws IOException {
        StringBuilder head = new StringBuilder("HTTP/1.1 ").append(status).append(status < 400 ? " OK" : " Error").append("\r\n")
            .append("Content-Type: ").append(type).append("\r\n")
            .append("Cache-Control: no-store\r\n")
            .append("Connection: close\r\n");
        if (length >= 0) head.append("Content-Length: ").append(length).append("\r\n");
        out.write(head.append("\r\n").toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void send(OutputStream out, int status, String type, byte[] body) throws IOException {
        writeHead(out, status, type, body.length);
        out.write(body);
        out.flush();
    }

    private static void sendJson(OutputStream out, int status, Object body) throws IOException {
        send(out, status, TYPES.get("json"), body.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static JSONObject error(String message) {
        try {
            return new JSONObject().put("error", message);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    // ---------- 길 찾기 ----------

    private void route(Request request, OutputStream out) throws IOException, JSONException, Failure {
        if (!request.path.startsWith("/api/")) {
            serveFile(request, out);
            return;
        }
        if (request.path.startsWith(EXCHANGE)) {
            try {
                sendJson(out, 200, exchangeAccount(request));
            } finally {
                Arrays.fill(request.body, (byte) 0);
            }
            return;
        }
        if (request.path.startsWith(PRACTICE)) {
            sendJson(out, 200, practiceQuote(request));
            return;
        }
        if (!authorized(request)) throw new Failure(403, "허용되지 않은 요청입니다");
        if (request.path.equals("/api/proxy") && request.method.equals("GET")) {
            proxy(request.query.getOrDefault("url", ""), out);
            return;
        }
        if (request.path.equals("/api/tv/bars")) throw new Failure(404, "장외 거래량 모듈이 없습니다");
        if (request.path.startsWith("/api/ai/")) {
            ai(request, out);
            return;
        }
        if (request.path.startsWith("/api/notify/")) {
            notify(request, out);
            return;
        }
        if (request.path.equals("/api/screener/account")) {
            account(request, out);
            return;
        }
        throw new Failure(404, "없는 주소입니다");
    }

    /** 앱이 웹뷰에 넣어 둔 쿠키가 있고, 다른 사이트에서 부른 것이 아닌지 본다. */
    private boolean authorized(Request request) {
        String origin = request.headers.get("origin");
        if (origin != null && !origin.equals("http://127.0.0.1:" + port)) return false;
        boolean found = false;
        for (String part : request.headers.getOrDefault("cookie", "").split(";")) {
            String[] pair = part.trim().split("=", 2);
            if (pair.length != 2 || !pair[0].equals(COOKIE)) continue;
            if (request.exchangeRequest() && (found || !pair[1].equals(token))) return false;
            found |= pair[1].equals(token);
        }
        return found;
    }

    private JSONObject practiceQuote(Request request) throws Failure {
        if (request.invalidExchangeRequest) throw new Failure(400, "잘못된 시세 요청입니다");
        if (!authorized(request) || !("127.0.0.1:" + port).equals(request.headers.get("host"))
                || !"1".equals(request.headers.get("x-chartdesk-practice"))) {
            throw new Failure(403, "허용되지 않은 요청입니다");
        }
        if (!"GET".equals(request.method)) throw new Failure(405, "허용되지 않은 요청 방식입니다");
        JSONObject quote;
        try {
            quote = PracticeQuote.read(request.path.substring(PRACTICE.length()));
        } catch (java.net.SocketTimeoutException timeout) {
            throw new Failure(504, "시세 조회 시간이 초과되었습니다");
        } catch (Exception failure) {
            throw new Failure(502, "시세를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요");
        }
        if (quote == null) throw new Failure(404, "지원하지 않는 거래소 또는 시장입니다");
        return quote;
    }

    // 거래소 계좌는 스크리너의 키·캐시와 공유하지 않는다. 일반 GET에는 Origin이 없을 수 있다.
    private JSONObject exchangeAccount(Request request) throws Failure {
        if (request.invalidExchangeRequest) throw new Failure(400, "잘못된 요청입니다");
        String host = "127.0.0.1:" + port;
        boolean get = "GET".equals(request.method);
        boolean post = "POST".equals(request.method);
        boolean delete = "DELETE".equals(request.method);
        if (!authorized(request) || !host.equals(request.headers.get("host"))
                || !"1".equals(request.headers.get("x-chartdesk-account"))
                || (!get && !("http://" + host).equals(request.headers.get("origin")))) {
            throw new Failure(403, "허용되지 않은 요청입니다");
        }
        try {
            String[] path = request.path.substring(EXCHANGE.length()).split("/", -1);
            String id = path[0];
            OkxAccountStore live = OkxAccountStore.find(id, "live");
            if (live == null || path.length > 2) throw new Failure(404, "없는 주소입니다");
            if (path.length == 1) {
                if (!get) throw new Failure(405, "허용되지 않은 요청 방식입니다");
                OkxAccountStore demo = OkxAccountStore.find(id, "demo");
                return new JSONObject().put("storage", "device")
                    .put("demo", new JSONObject().put("connected", demo != null && demo.connected(appContext)))
                    .put("live", new JSONObject().put("connected", live.connected(appContext)));
            }
            OkxAccountStore store = OkxAccountStore.find(id, path[1]);
            if (store == null) throw new Failure(404, "없는 주소입니다");
            if (!get && !post && !delete) {
                throw new Failure(405, "허용되지 않은 요청 방식입니다");
            }
            long revision = store.revision();
            JSONObject input = post ? exchangeCredentials(request, store) : null;
            synchronized (store) {
                // 대기 중 다른 연결이 저장되거나 해제된 경우 오래된 POST를 적용하지 않는다.
                if (post && revision != store.revision()) {
                    throw new Failure(409, "계좌 연결 상태가 바뀌었습니다. 다시 확인해 주세요");
                }
                if (delete) store.clear(appContext);
                if (delete || (get && !store.connected(appContext))) {
                    JSONObject result = new JSONObject().put("mode", store.mode).put("connected", false);
                    if (!"okx".equals(id)) result.put("exchange", id);
                    return result;
                }
                JSONObject credentials = post ? input : store.load(appContext);
                JSONObject result = ExchangeRegistry.read(store, credentials);
                if (post) store.save(appContext, credentials);
                return result;
            }
        } catch (OkxAccountReader.ReadException failure) {
            throw new Failure(failure.status, failure.getMessage());
        } catch (ExchangeHttp.Failure failure) {
            // 외부 예외의 메시지나 원문을 응답에 넣지 않는다.
            int status = failure.status >= 400 && failure.status <= 599 ? failure.status : 502;
            String message = switch (status) {
                case 401, 403 -> "계좌 유형과 API 키의 읽기 전용 권한을 확인하세요";
                case 429 -> "요청이 많습니다. 잠시 후 다시 시도해 주세요";
                case 504 -> "거래소 계좌 조회 시간이 초과되었습니다";
                default -> "거래소 계좌를 조회할 수 없습니다. 연결 정보와 조회 범위를 확인하세요";
            };
            throw new Failure(status, message);
        } catch (Failure failure) {
            throw failure;
        } catch (Exception failure) {
            throw new Failure(500, "기기에서 거래소 계좌를 처리할 수 없습니다");
        }
    }

    // Android JsonReader가 허용하는 대문자 불리언, 문자열 안의 생 제어문자와 임의 이스케이프를 거른다.
    private static boolean validExchangeTokens(String body) {
        boolean quoted = false;
        for (int i = 0; i < body.length(); i++) {
            char c = body.charAt(i);
            if (c == '"') {
                quoted = !quoted;
            } else if (quoted) {
                if (c < 0x20) return false;
                if (c == '\\' && (++i == body.length() || "\"\\/bfnrtu".indexOf(body.charAt(i)) < 0)) return false;
            } else if ("{}:, \r\n\t".indexOf(c) < 0) {
                if (body.startsWith("true", i)) i += 3;
                else if (body.startsWith("false", i)) i += 4;
                else return false;
            }
        }
        return !quoted;
    }

    private static JSONObject exchangeCredentials(Request request, OkxAccountStore store) throws Failure {
        if (!JSON_TYPE.matcher(request.headers.getOrDefault("content-type", "")).matches()) {
            throw new Failure(415, "JSON 형식으로 요청하세요");
        }
        // JSONObject(String)의 느슨한 문법과 중복 필드 덮어쓰기를 피한다.
        JSONObject fields = new JSONObject();
        String body = new String(request.body, StandardCharsets.UTF_8);
        if (!validExchangeTokens(body)) throw new Failure(400, "JSON 형식을 확인하세요");
        try (JsonReader reader = new JsonReader(new StringReader(body))) {
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                if (fields.has(name)) throw new IOException();
                if (name.equals("readOnlyConfirmed") || name.equals("includeFutures")) {
                    if (reader.peek() != JsonToken.BOOLEAN) throw new IOException();
                    fields.put(name, reader.nextBoolean());
                } else {
                    if (!(name.equals("key") || name.equals("secret") || name.equals("passphrase"))
                            || reader.peek() != JsonToken.STRING) throw new IOException();
                    fields.put(name, reader.nextString());
                }
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT) throw new IOException();
            if (!"okx".equals(store.exchange) && !Boolean.TRUE.equals(fields.remove("readOnlyConfirmed"))) {
                throw new Failure(400, "읽기 전용 API 키인지 확인해 주세요");
            }
            if (!ExchangeRegistry.validCredentials(store, fields)) throw new IOException();
            return fields;
        } catch (IOException | JSONException | IllegalStateException | NumberFormatException malformed) {
            throw new Failure(400, "API 키와 계좌 연결 입력값을 확인하세요");
        }
    }

    private void serveFile(Request request, OutputStream out) throws IOException {
        String path = request.path.equals("/") ? "index.html" : request.path.substring(1);
        if (path.contains("..") || path.startsWith("/")) {
            send(out, 403, "text/plain; charset=utf-8", "Forbidden".getBytes(StandardCharsets.UTF_8));
            return;
        }
        byte[] body;
        try (InputStream in = assets.open(path)) {
            body = readAll(in);
        } catch (IOException missing) {
            send(out, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
            return;
        }
        // 화면 스크립트보다 먼저 앱 기능(버전, 업데이트, 파일 저장, 알림)을 붙인다.
        if (path.equals("index.html")) {
            String html = new String(body, StandardCharsets.UTF_8).replace("</head>", "\t<script src=\"android-bridge.js\"></script>\n</head>");
            body = html.getBytes(StandardCharsets.UTF_8);
        }
        String extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        send(out, 200, TYPES.getOrDefault(extension, "application/octet-stream"), body);
    }

    private static void proxy(String target, OutputStream out) throws IOException, Failure {
        URL url;
        try {
            url = new URL(target);
        } catch (IOException bad) {
            throw new Failure(403, "Forbidden");
        }
        boolean allowed = false;
        for (String[] route : PROXY_ROUTES) {
            allowed |= url.getProtocol().equals("https") && url.getHost().equals(route[0]) && url.getPath().startsWith(route[1]);
        }
        if (!allowed) throw new Failure(403, "Forbidden");
        String key = url.toString();
        Cached hit;
        synchronized (PROXY_CACHE) {
            hit = PROXY_CACHE.get(key);
        }
        if (hit != null && System.currentTimeMillis() - hit.at < cacheTtl(url)) {
            send(out, 200, hit.type, hit.body);
            return;
        }
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(15000);
        connection.setRequestProperty("User-Agent", "Mozilla/5.0 (ChartDesk Android)");
        connection.setRequestProperty("Accept", "application/json, application/rss+xml;q=0.9, */*;q=0.8");
        try {
            int status = connection.getResponseCode();
            // 받은 형식을 그대로 알려 준다(Yahoo는 JSON, Google 뉴스는 RSS).
            String type = connection.getContentType() != null ? connection.getContentType() : "application/octet-stream";
            byte[] body = readAll(bodyOf(connection));
            if (status == 200) {
                synchronized (PROXY_CACHE) {
                    PROXY_CACHE.put(key, new Cached(type, body));
                }
            }
            send(out, status, type, body);
        } finally {
            connection.disconnect();
        }
    }

    // 대신 불러 온 응답을 잠깐 기억한다. 같은 주소를 여러 번 부르면 한 번만 받아 차단될 위험을 줄인다.
    // 시세(차트)는 실시간에 가까워야 하므로 짧게(3초) 둔다. 오래된 것부터 300개까지만 남긴다.
    private static final class Cached {
        final long at = System.currentTimeMillis();
        final String type;
        final byte[] body;

        Cached(String type, byte[] body) {
            this.type = type;
            this.body = body;
        }
    }

    private static final Map<String, Cached> PROXY_CACHE = new LinkedHashMap<String, Cached>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Cached> eldest) {
            return size() > 300;
        }
    };

    private static long cacheTtl(URL url) {
        if (url.getHost().equals("news.google.com")) return 5 * 60_000L;
        if (url.getPath().startsWith("/v1/finance/search")) return 60_000L;
        return 3_000L;
    }

    // ---------- AI ----------
    // API 키는 이 앱의 저장소에만 두고 화면으로 돌려보내지 않는다. 키는 해당 회사의 API 주소로만 보낸다.

    private interface Provider {
        String base();
        Map<String, String> headers(String key);
        String modelsPath();
        List<String> models(JSONObject body) throws JSONException;
        String chatPath(String model);
        JSONObject chatBody(String model, String system, JSONArray messages) throws JSONException;
    }

    private static final Pattern OPENAI_CHAT = Pattern.compile("^(gpt|o\\d|chatgpt).*");
    private static final Pattern OPENAI_OTHER = Pattern.compile(".*(embedding|audio|tts|whisper|image|realtime|transcribe|moderation|instruct).*");

    private static final Map<String, Provider> PROVIDERS = new HashMap<>();
    static {
        PROVIDERS.put("anthropic", new Provider() {
            public String base() { return "https://api.anthropic.com"; }
            public Map<String, String> headers(String key) {
                Map<String, String> headers = new HashMap<>();
                headers.put("x-api-key", key);
                headers.put("anthropic-version", "2023-06-01");
                return headers;
            }
            public String modelsPath() { return "/v1/models?limit=100"; }
            public List<String> models(JSONObject body) throws JSONException {
                List<String> ids = new ArrayList<>();
                JSONArray data = body.getJSONArray("data");
                for (int i = 0; i < data.length(); i++) ids.add(data.getJSONObject(i).getString("id"));
                return ids;
            }
            public String chatPath(String model) { return "/v1/messages"; }
            public JSONObject chatBody(String model, String system, JSONArray messages) throws JSONException {
                return new JSONObject().put("model", model).put("max_tokens", 8192).put("system", system).put("messages", messages).put("stream", true);
            }
        });
        PROVIDERS.put("openai", new Provider() {
            public String base() { return "https://api.openai.com"; }
            public Map<String, String> headers(String key) { return Collections.singletonMap("authorization", "Bearer " + key); }
            public String modelsPath() { return "/v1/models"; }
            // 대화에 쓸 수 없는 모델(임베딩, 음성, 이미지 등)은 목록에서 뺀다.
            public List<String> models(JSONObject body) throws JSONException {
                List<String> ids = new ArrayList<>();
                JSONArray data = body.getJSONArray("data");
                for (int i = 0; i < data.length(); i++) {
                    String id = data.getJSONObject(i).getString("id");
                    if (OPENAI_CHAT.matcher(id).matches() && !OPENAI_OTHER.matcher(id).matches()) ids.add(id);
                }
                Collections.sort(ids, Collections.reverseOrder());
                return ids;
            }
            public String chatPath(String model) { return "/v1/chat/completions"; }
            public JSONObject chatBody(String model, String system, JSONArray messages) throws JSONException {
                JSONArray all = new JSONArray().put(new JSONObject().put("role", "system").put("content", system));
                for (int i = 0; i < messages.length(); i++) all.put(messages.get(i));
                return new JSONObject().put("model", model).put("messages", all).put("stream", true);
            }
        });
        PROVIDERS.put("gemini", new Provider() {
            public String base() { return "https://generativelanguage.googleapis.com"; }
            public Map<String, String> headers(String key) { return Collections.singletonMap("x-goog-api-key", key); }
            public String modelsPath() { return "/v1beta/models?pageSize=200"; }
            public List<String> models(JSONObject body) throws JSONException {
                List<String> ids = new ArrayList<>();
                JSONArray models = body.getJSONArray("models");
                for (int i = 0; i < models.length(); i++) {
                    JSONObject model = models.getJSONObject(i);
                    JSONArray methods = model.optJSONArray("supportedGenerationMethods");
                    boolean generates = false;
                    for (int j = 0; methods != null && j < methods.length(); j++) generates |= "generateContent".equals(methods.optString(j));
                    if (generates) ids.add(model.getString("name").replaceFirst("^models/", ""));
                }
                Collections.reverse(ids);
                return ids;
            }
            public String chatPath(String model) {
                try {
                    return "/v1beta/models/" + java.net.URLEncoder.encode(model, "UTF-8") + ":streamGenerateContent?alt=sse";
                } catch (IOException impossible) {
                    throw new IllegalStateException(impossible);
                }
            }
            public JSONObject chatBody(String model, String system, JSONArray messages) throws JSONException {
                JSONArray contents = new JSONArray();
                for (int i = 0; i < messages.length(); i++) {
                    JSONObject message = messages.getJSONObject(i);
                    contents.put(new JSONObject()
                        .put("role", "assistant".equals(message.getString("role")) ? "model" : "user")
                        .put("parts", new JSONArray().put(new JSONObject().put("text", message.getString("content")))));
                }
                return new JSONObject()
                    .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", system))))
                    .put("contents", contents);
            }
        });
    }

    private static final String NO_ACCOUNT = "안드로이드 앱에서는 구독 계정으로 연결할 수 없습니다. API 키로 연결하세요";

    private void ai(Request request, OutputStream out) throws IOException, JSONException, Failure {
        String route = request.method + " " + request.path;

        if (route.equals("GET /api/ai/status")) {
            JSONObject status = new JSONObject();
            for (String id : PROVIDERS.keySet()) {
                String key = keys.getString(id, "");
                status.put(id, new JSONObject()
                    .put("connected", !key.isEmpty())
                    .put("hint", key.isEmpty() ? "" : "…" + key.substring(Math.max(0, key.length() - 4)))
                    .put("account", JSONObject.NULL));
            }
            sendJson(out, 200, status);
            return;
        }

        if (route.equals("POST /api/ai/login")) throw new Failure(400, NO_ACCOUNT);

        if (route.equals("POST /api/ai/key")) {
            JSONObject body = request.json();
            String id = body.optString("provider");
            Object key = body.opt("key");
            if (!PROVIDERS.containsKey(id) || !(key instanceof String)) throw new Failure(400, "잘못된 요청입니다");
            String trimmed = ((String) key).trim();
            if (trimmed.isEmpty()) keys.edit().remove(id).apply();
            else keys.edit().putString(id, trimmed).apply();
            sendJson(out, 200, new JSONObject().put("connected", !trimmed.isEmpty()));
            return;
        }

        if (route.equals("GET /api/ai/models")) {
            if ("account".equals(request.query.get("via"))) throw new Failure(400, NO_ACCOUNT);
            String id = request.query.getOrDefault("provider", "");
            Provider provider = PROVIDERS.get(id);
            String key = keys.getString(id, "");
            if (provider == null || key.isEmpty()) throw new Failure(400, "먼저 API 키를 연결하세요");
            HttpURLConnection connection = open(provider.base() + provider.modelsPath(), provider.headers(key));
            connection.setReadTimeout(20000);
            try {
                int status = connection.getResponseCode();
                String text = new String(readAll(bodyOf(connection)), StandardCharsets.UTF_8);
                if (status >= 400) throw new Failure(status, upstreamError(text));
                sendJson(out, 200, new JSONObject().put("models", new JSONArray(provider.models(new JSONObject(text)))));
            } finally {
                connection.disconnect();
            }
            return;
        }

        if (route.equals("POST /api/ai/chat")) {
            JSONObject body = request.json();
            String id = body.optString("provider");
            Provider provider = PROVIDERS.get(id);
            String model = body.optString("model");
            Object system = body.opt("system");
            JSONArray messages = body.optJSONArray("messages");
            boolean valid = provider != null && !model.isEmpty() && system instanceof String && messages != null;
            for (int i = 0; valid && i < messages.length(); i++) {
                JSONObject message = messages.optJSONObject(i);
                valid = message != null && ("user".equals(message.opt("role")) || "assistant".equals(message.opt("role"))) && message.opt("content") instanceof String;
            }
            if (!valid) throw new Failure(400, "잘못된 요청입니다");
            if ("account".equals(body.optString("via"))) throw new Failure(400, NO_ACCOUNT);
            String key = keys.getString(id, "");
            if (key.isEmpty()) throw new Failure(400, "먼저 API 키를 연결하세요");
            HttpURLConnection connection = open(provider.base() + provider.chatPath(model), provider.headers(key));
            try {
                connection.setDoOutput(true);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("content-type", "application/json");
                // 긴 답은 오래 걸리므로 읽기 시간 제한을 넉넉히 둔다.
                connection.setReadTimeout(300000);
                try (OutputStream upstream = connection.getOutputStream()) {
                    upstream.write(provider.chatBody(model, (String) system, messages).toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                if (status >= 400) throw new Failure(status, upstreamError(new String(readAll(bodyOf(connection)), StandardCharsets.UTF_8)));
                // 응답은 오는 대로 그대로 흘려보낸다. 해석은 화면이 한다. 화면이 연결을 끊으면 쓰기에서 오류가 나 여기서 멈춘다.
                writeHead(out, 200, "text/event-stream; charset=utf-8", -1);
                try (InputStream in = connection.getInputStream()) {
                    byte[] buffer = new byte[8192];
                    int n;
                    while ((n = in.read(buffer)) >= 0) {
                        out.write(buffer, 0, n);
                        out.flush();
                    }
                } catch (IOException cut) {
                    // 머리를 이미 보냈으니 오류 응답을 따로 보낼 수 없다. 화면은 끊긴 답으로 본다.
                }
            } finally {
                connection.disconnect();
            }
            return;
        }

        throw new Failure(404, "없는 주소입니다");
    }

    // ---------- 메시지 알림 (텔레그램, 디스코드) ----------
    // 데스크톱 server.mjs와 같은 주소와 응답. 봇 토큰과 웹후크 주소는 앱 저장소(notify)에만 두고 화면으로 돌려보내지 않는다.

    private static final String TELEGRAM_BASE = "https://api.telegram.org";
    private static final String[] DISCORD_BASES = { "https://discord.com", "https://discordapp.com" };
    private static final Pattern TELEGRAM_TOKEN = Pattern.compile("^\\d{5,}:[A-Za-z0-9_-]{30,}$");
    private static final Pattern CHAT_ID = Pattern.compile("^-?\\d+$|^@\\w{4,}$");
    // 알림이 한꺼번에 쏟아져도 메시지 서비스에서 막히지 않게 1분에 보낼 수 있는 수를 제한한다.
    private static final int NOTIFY_PER_MINUTE = 20;
    private final List<Long> notifySent = new ArrayList<>();

    private static String hint(String text) {
        return text.isEmpty() ? "" : "…" + text.substring(Math.max(0, text.length() - 4));
    }

    private static boolean validWebhook(String url) {
        for (String base : DISCORD_BASES) if (url.startsWith(base + "/api/webhooks/")) return true;
        return false;
    }

    private JSONObject notifyStatus() throws JSONException {
        String token = notifyPrefs.getString("telegramToken", "");
        String chatId = notifyPrefs.getString("telegramChat", "");
        String webhook = notifyPrefs.getString("discordWebhook", "");
        return new JSONObject()
            .put("telegram", new JSONObject()
                .put("connected", !token.isEmpty() && !chatId.isEmpty())
                .put("token", !token.isEmpty())
                .put("hint", hint(token))
                .put("chatId", chatId)
                .put("chatName", notifyPrefs.getString("telegramChatName", "")))
            .put("discord", new JSONObject().put("connected", !webhook.isEmpty()).put("hint", hint(webhook)));
    }

    /** JSON을 보내고 응답 코드와 본문을 받는다. */
    private static String[] postJson(String address, JSONObject body) throws IOException {
        HttpURLConnection connection = open(address, Collections.<String, String>emptyMap());
        try {
            connection.setReadTimeout(10000);
            connection.setDoOutput(true);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("content-type", "application/json");
            try (OutputStream upstream = connection.getOutputStream()) {
                upstream.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            InputStream in = status == 204 ? null : bodyOf(connection);
            return new String[] { String.valueOf(status), in == null ? "" : new String(readAll(in), StandardCharsets.UTF_8) };
        } finally {
            connection.disconnect();
        }
    }

    /** 텔레그램 응답의 오류 설명(description). 없으면 HTTP 상태. */
    private static String telegramError(String[] reply) {
        try {
            JSONObject body = new JSONObject(reply[1]);
            if (body.optBoolean("ok", true) && Integer.parseInt(reply[0]) < 400) return null;
            return body.optString("description", "HTTP " + reply[0]);
        } catch (JSONException bad) {
            return Integer.parseInt(reply[0]) < 400 ? null : "HTTP " + reply[0];
        }
    }

    /** 설정된 곳마다 보내고 결과를 { telegram: "ok" | "off" | 오류 문장, discord: … }로 돌려준다. */
    private JSONObject broadcast(String title, String body) throws JSONException {
        String text = (title.isEmpty() ? "" : title + "\n") + body;
        if (text.length() > 1500) text = text.substring(0, 1500);
        JSONObject status = notifyStatus();
        JSONObject result = new JSONObject();
        if (!status.getJSONObject("telegram").getBoolean("connected")) result.put("telegram", "off");
        else {
            try {
                String[] reply = postJson(TELEGRAM_BASE + "/bot" + notifyPrefs.getString("telegramToken", "") + "/sendMessage", new JSONObject()
                    .put("chat_id", notifyPrefs.getString("telegramChat", "")).put("text", text).put("disable_web_page_preview", true));
                String error = telegramError(reply);
                result.put("telegram", error == null ? "ok" : error);
            } catch (IOException error) {
                result.put("telegram", String.valueOf(error.getMessage()));
            }
        }
        if (!status.getJSONObject("discord").getBoolean("connected")) result.put("discord", "off");
        else {
            try {
                String[] reply = postJson(notifyPrefs.getString("discordWebhook", ""), new JSONObject()
                    .put("content", text).put("username", "ChartDesk").put("allowed_mentions", new JSONObject().put("parse", new JSONArray())));
                result.put("discord", Integer.parseInt(reply[0]) < 400 ? "ok" : upstreamError(reply[1]));
            } catch (IOException error) {
                result.put("discord", String.valueOf(error.getMessage()));
            }
        }
        return result;
    }

    private void notify(Request request, OutputStream out) throws IOException, JSONException, Failure {
        String route = request.method + " " + request.path;

        if (route.equals("GET /api/notify/status")) {
            sendJson(out, 200, notifyStatus());
            return;
        }

        // 빈 문자열은 지우기, 보내지 않은 칸은 그대로 둔다.
        if (route.equals("POST /api/notify/config")) {
            JSONObject body = request.json();
            SharedPreferences.Editor edit = notifyPrefs.edit();
            JSONObject telegram = body.optJSONObject("telegram");
            if (telegram != null) {
                if (telegram.opt("token") instanceof String) {
                    String token = telegram.getString("token").trim();
                    if (!token.isEmpty() && !TELEGRAM_TOKEN.matcher(token).matches()) throw new Failure(400, "텔레그램 봇 토큰 모양이 아닙니다 (예: 123456789:AA…)");
                    // 다른 봇으로 바꾸면 그 봇이 찾은 대화 이름은 맞지 않는다.
                    if (!token.equals(notifyPrefs.getString("telegramToken", ""))) edit.remove("telegramChatName");
                    if (token.isEmpty()) edit.remove("telegramToken");
                    else edit.putString("telegramToken", token);
                }
                Object chat = telegram.opt("chatId");
                if (chat instanceof String || chat instanceof Number) {
                    String id = String.valueOf(chat).trim();
                    if (!id.isEmpty() && !CHAT_ID.matcher(id).matches()) throw new Failure(400, "채팅 ID는 숫자(또는 @채널이름)입니다");
                    if (!id.equals(notifyPrefs.getString("telegramChat", ""))) edit.remove("telegramChatName");
                    if (id.isEmpty()) edit.remove("telegramChat");
                    else edit.putString("telegramChat", id);
                }
            }
            JSONObject discord = body.optJSONObject("discord");
            if (discord != null && discord.opt("webhook") instanceof String) {
                String webhook = discord.getString("webhook").trim();
                if (!webhook.isEmpty() && !validWebhook(webhook)) throw new Failure(400, "디스코드 웹후크 주소가 아닙니다 (https://discord.com/api/webhooks/…)");
                if (webhook.isEmpty()) edit.remove("discordWebhook");
                else edit.putString("discordWebhook", webhook);
            }
            edit.commit();
            sendJson(out, 200, notifyStatus());
            return;
        }

        // 텔레그램에서 봇에게 아무 메시지나 보낸 뒤 부르면, 가장 최근에 말을 건 대화를 채팅 ID로 저장한다.
        if (route.equals("POST /api/notify/telegram/find-chat")) {
            String token = notifyPrefs.getString("telegramToken", "");
            if (token.isEmpty()) throw new Failure(400, "먼저 봇 토큰을 저장하세요");
            HttpURLConnection connection = open(TELEGRAM_BASE + "/bot" + token + "/getUpdates?limit=50", Collections.<String, String>emptyMap());
            String[] reply;
            try {
                connection.setReadTimeout(10000);
                reply = new String[] { String.valueOf(connection.getResponseCode()), new String(readAll(bodyOf(connection)), StandardCharsets.UTF_8) };
            } finally {
                connection.disconnect();
            }
            String error = telegramError(reply);
            if (error != null) throw new Failure(502, error);
            JSONArray updates = new JSONObject(reply[1]).optJSONArray("result");
            JSONObject chat = null;
            for (int i = 0; updates != null && i < updates.length(); i++) {
                JSONObject update = updates.getJSONObject(i);
                JSONObject holder = update.optJSONObject("message");
                if (holder == null) holder = update.optJSONObject("channel_post");
                if (holder == null) holder = update.optJSONObject("my_chat_member");
                if (holder != null && holder.optJSONObject("chat") != null) chat = holder.getJSONObject("chat");
            }
            if (chat == null) throw new Failure(404, "봇이 받은 메시지가 없습니다. 텔레그램에서 봇에게 아무 메시지나 보낸 뒤 다시 누르세요");
            String name = chat.optString("title", "");
            if (name.isEmpty()) name = (chat.optString("first_name", "") + " " + chat.optString("last_name", "")).trim();
            if (name.isEmpty()) name = chat.optString("username", "");
            notifyPrefs.edit().putString("telegramChat", String.valueOf(chat.get("id"))).putString("telegramChatName", name).commit();
            sendJson(out, 200, notifyStatus());
            return;
        }

        if (route.equals("POST /api/notify/send") || route.equals("POST /api/notify/test")) {
            boolean test = route.endsWith("/test");
            JSONObject body = test ? new JSONObject() : request.json();
            String message = test ? "ChartDesk 알림이 여기로 옵니다." : body.opt("body") instanceof String ? body.getString("body").trim() : "";
            if (message.isEmpty()) throw new Failure(400, "보낼 내용이 없습니다");
            synchronized (notifySent) {
                long now = System.currentTimeMillis();
                while (!notifySent.isEmpty() && now - notifySent.get(0) >= 60_000L) notifySent.remove(0);
                if (notifySent.size() >= NOTIFY_PER_MINUTE) throw new Failure(429, "1분에 보낼 수 있는 알림 수를 넘었습니다");
                notifySent.add(now);
            }
            String title = test ? "ChartDesk 테스트" : body.optString("title", "").trim();
            if (!test && title.isEmpty()) title = "ChartDesk 알림";
            if (title.length() > 100) title = title.substring(0, 100);
            sendJson(out, 200, broadcast(title, message));
            return;
        }

        throw new Failure(404, "없는 주소입니다");
    }

    // ---------- OKX 실계좌 읽기 전용 현황 ----------
    // 데스크톱 server.mjs의 /api/screener/account와 같은 요청·응답. 권한이 정확히 read_only인 키만 앱 저장소(okx-read)에 두고,
    // 키·시크릿·암호는 화면으로 돌려보내지 않는다. OKX는 OkxRead의 세 주소(GET)로만 부른다.

    // 머리말에 넣을 값이라 줄바꿈 같은 글자가 섞이면 요청을 만들다 앱이 죽는다. 보이는 ASCII만 받는다.
    private static final Pattern OKX_FIELD = Pattern.compile("^[\\x20-\\x7e]{1,200}$");
    private String accountCacheKey;
    private long accountCacheAt;
    private JSONObject accountCache;

    /** 연결 상태. 성공한 답은 1분 동안 다시 묻지 않는다. 실패는 { connected: true, error }로 돌려준다. */
    private JSONObject accountStatus(String key, String secret, String passphrase) throws JSONException {
        long now = System.currentTimeMillis();
        if (accountCache != null && key.equals(accountCacheKey) && now - accountCacheAt < 60_000L) return accountCache;
        try {
            JSONObject status = OkxRead.status(key, secret, passphrase);
            accountCacheKey = key;
            accountCacheAt = now;
            accountCache = status;
            return status;
        } catch (IOException | JSONException error) {
            return new JSONObject().put("connected", true).put("error", String.valueOf(error.getMessage()));
        }
    }

    // 한 번에 하나씩 처리한다. 화면이 겹쳐 불러도 OKX는 한 번만 부르고, 저장과 지우기가 엇갈리지 않는다.
    private synchronized void account(Request request, OutputStream out) throws IOException, JSONException, Failure {
        if (request.method.equals("GET")) {
            String key = okxPrefs.getString("key", "");
            sendJson(out, 200, key.isEmpty() ? new JSONObject().put("connected", false)
                : accountStatus(key, okxPrefs.getString("secret", ""), okxPrefs.getString("passphrase", "")));
            return;
        }
        if (request.method.equals("POST")) {
            JSONObject body = request.json();
            String[] creds = new String[3];
            String[] names = { "key", "secret", "passphrase" };
            for (int i = 0; i < names.length; i++) {
                creds[i] = body.opt(names[i]) instanceof String ? body.getString(names[i]).trim() : "";
                if (!OKX_FIELD.matcher(creds[i]).matches()) throw new Failure(400, "API 키, 시크릿, 암호를 모두 넣으세요");
            }
            try {
                OkxRead.keyInfo(OkxRead.get(creds[0], creds[1], creds[2], OkxRead.CONFIG));
            } catch (IOException error) {
                throw new Failure(400, "OKX 키 확인 실패: " + error.getMessage());
            }
            okxPrefs.edit().putString("key", creds[0]).putString("secret", creds[1]).putString("passphrase", creds[2]).commit();
            accountCache = null;
            sendJson(out, 200, accountStatus(creds[0], creds[1], creds[2]));
            return;
        }
        if (request.method.equals("DELETE")) {
            okxPrefs.edit().clear().commit();
            accountCache = null;
            sendJson(out, 200, new JSONObject().put("connected", false));
            return;
        }
        throw new Failure(404, "없는 주소입니다");
    }

    private static HttpURLConnection open(String address, Map<String, String> headers) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(20000);
        for (Map.Entry<String, String> header : headers.entrySet()) connection.setRequestProperty(header.getKey(), header.getValue());
        return connection;
    }

    /** 회사마다 다른 오류 본문에서 사람이 읽을 문장을 꺼낸다. */
    private static String upstreamError(String text) {
        try {
            Object parsed = text.trim().startsWith("[") ? new JSONArray(text).getJSONObject(0) : new JSONObject(text);
            Object error = ((JSONObject) parsed).opt("error");
            if (error instanceof String) return (String) error;
            if (error instanceof JSONObject && ((JSONObject) error).has("message")) return ((JSONObject) error).getString("message");
            // 디스코드는 오류를 error가 아니라 message에 담는다.
            if (((JSONObject) parsed).opt("message") instanceof String) return ((JSONObject) parsed).getString("message");
        } catch (JSONException | ClassCastException ignored) {
        }
        return text.isEmpty() ? "응답 오류" : text.substring(0, Math.min(300, text.length()));
    }

    private static InputStream bodyOf(HttpURLConnection connection) throws IOException {
        InputStream error = connection.getErrorStream();
        return error != null ? error : connection.getInputStream();
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        int n;
        while ((n = in.read(buffer)) >= 0) out.write(buffer, 0, n);
        return out.toByteArray();
    }
}
