// 연습용 공개 시세 전용. 요청에서 받은 문자열은 아래 표를 찾을 때만 사용한다.
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 8000;

function check(valid) {
  if (!valid) throw new Error("시세 응답을 확인할 수 없습니다");
}

function record(value) {
  check(value && typeof value === "object" && !Array.isArray(value));
  check(!("error" in value || "errors" in value || "label" in value || value.success === false));
  return value;
}

function single(rows) {
  check(Array.isArray(rows) && rows.length === 1);
  return record(rows[0]);
}

function okx(instId, instType) {
  return body => {
    check(record(body).code === "0");
    const row = single(body.data);
    check(row.instId === instId && (row.instType === undefined || row.instType === instType));
    return row.last;
  };
}

function binance(body) {
  check(record(body).symbol === "BTCUSDT" && !("code" in body || "msg" in body));
  return body.price;
}

function bybit(category) {
  return body => {
    check(record(body).retCode === 0 && record(body.result).category === category);
    const row = single(body.result.list);
    check(row.symbol === "BTCUSDT");
    return row.lastPrice;
  };
}

function bitget(category) {
  return body => {
    check(record(body).code === "00000");
    const row = single(body.data);
    check(row.symbol === "BTCUSDT" && row.category === category);
    return row.lastPrice;
  };
}

function gate(field) {
  return body => {
    const row = single(body);
    check(row[field] === "BTC_USDT");
    return row.last;
  };
}

function coinbase(body) {
  // Exchange ticker는 상품 ID를 돌려주지 않는다. 고정 URL과 체결 정보로 확인한다.
  check(Number.isSafeInteger(record(body).trade_id) && body.trade_id > 0);
  check(typeof body.time === "string" && Number.isFinite(Date.parse(body.time)));
  check(!("message" in body || "code" in body));
  for (const field of ["product_id", "symbol", "market"]) {
    check(!(field in body) || body[field] === "BTC-USD");
  }
  return body.price;
}

function krw(body) {
  const row = single(body);
  check(row.market === "KRW-BTC" && typeof row.trade_price === "number");
  return String(row.trade_price);
}

const tickers = new Map([
  ["okx/spot", ["https://openapi.okx.com/api/v5/market/ticker?instId=BTC-USDT", okx("BTC-USDT", "SPOT")]],
  ["okx/futures", ["https://openapi.okx.com/api/v5/market/ticker?instId=BTC-USDT-SWAP", okx("BTC-USDT-SWAP", "SWAP")]],
  ["binance/spot", ["https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT", binance]],
  ["binance/futures", ["https://fapi.binance.com/fapi/v2/ticker/price?symbol=BTCUSDT", binance]],
  ["bybit/spot", ["https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT", bybit("spot")]],
  ["bybit/futures", ["https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT", bybit("linear")]],
  ["bitget/spot", ["https://api.bitget.com/api/v3/market/tickers?category=SPOT&symbol=BTCUSDT", bitget("SPOT")]],
  ["bitget/futures", ["https://api.bitget.com/api/v3/market/tickers?category=USDT-FUTURES&symbol=BTCUSDT", bitget("USDT-FUTURES")]],
  ["gate/spot", ["https://api.gateio.ws/api/v4/spot/tickers?currency_pair=BTC_USDT", gate("currency_pair")]],
  ["gate/futures", ["https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=BTC_USDT", gate("contract")]],
  ["coinbase/spot", ["https://api.exchange.coinbase.com/products/BTC-USD/ticker", coinbase, "USD"]],
  ["upbit/spot", ["https://api.upbit.com/v1/ticker?markets=KRW-BTC", krw, "KRW"]],
  ["bithumb/spot", ["https://api.bithumb.com/v1/ticker?markets=KRW-BTC", krw, "KRW"]],
]);

async function readTicker(url) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const response = await fetch(url, {
    method: "GET", redirect: "error", credentials: "omit", cache: "no-store", signal,
    headers: { accept: "application/json", "user-agent": "ChartDesk" },
  });
  try {
    check(response.status === 200 && !response.redirected && (!response.url || response.url === url));
    check(/^application\/json\s*(?:;|$)/i.test(response.headers.get("content-type") ?? ""));
    check(Number(response.headers.get("content-length")) <= MAX_BYTES);
    // 압축 해제 후나 Content-Length가 없는 경우에도 읽는 중에 제한한다.
    const bytes = new Uint8Array(MAX_BYTES);
    let size = 0;
    for await (const chunk of response.body) {
      check(size + chunk.length <= MAX_BYTES);
      bytes.set(chunk, size);
      size += chunk.length;
    }
    signal.throwIfAborted();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } finally {
    if (!response.bodyUsed) await response.body?.cancel();
  }
}

export async function readPracticeQuote(exchange, market) {
  const ticker = tickers.get(`${exchange}/${market}`);
  if (!ticker) return null;
  const [url, extract, currency = "USDT"] = ticker;
  const price = extract(await readTicker(url));
  check(typeof price === "string" && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(price));
  check(Number.isFinite(Number(price)) && Number(price) > 0);
  return { exchange, market, currency, price, receivedAt: Date.now() };
}
