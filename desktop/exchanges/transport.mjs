// Readers own the fixed endpoint, mode and signature. Never reconstruct a signed query.
const HOSTS = new Set([
  "api.binance.com", "testnet.binance.vision", "demo-api.binance.com",
  "fapi.binance.com", "demo-fapi.binance.com",
  "api.bybit.com", "api-demo.bybit.com", "api.bitget.com",
  "api.gateio.ws", "api-testnet.gateapi.io", "api.coinbase.com",
  "api.upbit.com", "api.bithumb.com",
]);
const MAX_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

export class AccountError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "AccountError";
    this.status = status;
  }
}

function requestHeaders(url, headers) {
  // Check raw authority before URL normalization (including empty userinfo and :443).
  const match = typeof url === "string" && url.length <= 8192 &&
    /^https:\/\/([a-z0-9.-]+)(\/[A-Za-z0-9_./-]+)(?:\?[A-Za-z0-9_.~%=&+,-]+)?$/.exec(url);
  if (!match || !HOSTS.has(match[1]) || match[2].includes("//") ||
      /\/(?:\.{1,2})(?:\/|$)/.test(match[2]) || /%(?![\da-fA-F]{2})/.test(url) ||
      new URL(url).href !== url) throw new TypeError();

  const result = Object.create(null);
  const seen = new Set();
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!/^[a-zA-Z0-9-]+$/.test(name) || seen.has(lower) ||
        /^(?:host|cookie|connection|transfer-encoding|content-length|upgrade|te|trailer|expect|forwarded|proxy-.*|x-forwarded-.*|x-.*method.*|x-original-url|x-rewrite-url)$/.test(lower) ||
        typeof value !== "string" || !/^[\x20-\x7e]+$/.test(value)) throw new TypeError();
    result[name] = value;
    seen.add(lower);
  }
  return result;
}

async function readJson(response, url) {
  const reader = response.body.getReader();
  try {
    const type = response.headers.get("content-type");
    const size = response.headers.get("content-length");
    if (response.status !== 200 || response.redirected || (response.url && response.url !== url) ||
        (type !== null && !/^application\/(?:[a-z0-9.+-]+\+)?json\s*(?:;|$)/i.test(type)) ||
        (size !== null && (!/^\d+$/.test(size) || Number(size) > MAX_BYTES))) throw new Error();

    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let body = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new Error();
      body += decoder.decode(value, { stream: true });
    }
    // fetch decodes compressed bodies, while Content-Length counts wire bytes.
    if (size !== null && !response.headers.get("content-encoding") && bytes !== Number(size)) throw new Error();
    const data = JSON.parse(body + decoder.decode(), (_, value) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new Error();
      return value;
    });
    if (!data || typeof data !== "object") throw new Error();
    return data;
  } catch (error) {
    await reader.cancel();
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function getJson(url, headers) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET", headers: requestHeaders(url, headers), signal,
      redirect: "error", cache: "no-store", credentials: "omit",
    });
    const result = await readJson(response, url);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    // Never propagate network/parser exceptions, causes, signed URLs or response bodies.
    if (signal.aborted || error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new AccountError(504, "거래소 계좌 조회 시간이 초과되었습니다. 다시 시도해 주세요.");
    }
    throw new AccountError(502, "거래소 계좌를 조회할 수 없습니다. 연결 상태와 API 키 설정을 확인해 주세요.");
  }
}
