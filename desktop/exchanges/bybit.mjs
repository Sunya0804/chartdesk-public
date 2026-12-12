import { createHmac } from "node:crypto";
import { AccountError, getJson } from "./transport.mjs";

const scope = "Bybit 통합거래계좌(UTA) 잔액과 USDT 결제 선형 포지션";
const recvWindow = "5000";
const positionQuery = "category=linear&settleCoin=USDT";

function invalid() {
  return new AccountError(502, "Bybit 계좌 응답을 확인할 수 없습니다.");
}

function credentialsFor(input) {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const key = Object.getOwnPropertyDescriptor(input, "key")?.value;
    const secret = Object.getOwnPropertyDescriptor(input, "secret")?.value;
    if ([key, secret].every(value => typeof value === "string" && /^[!-~]{1,256}$/.test(value))) {
      return { key, secret };
    }
  }
  throw new AccountError(400, "Bybit API 키와 시크릿을 확인해 주세요.");
}

function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value;
}

function decimal(value, optional = false) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value !== "string" || value.length > 128 ||
      !/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(value) || !Number.isFinite(Number(value))) {
    throw invalid();
  }
  return value;
}

function symbol(value) {
  if (typeof value !== "string" || !/^[A-Z0-9][A-Z0-9._-]{0,127}$/.test(value)) throw invalid();
  return value;
}

function wallet({ list }) {
  if (!Array.isArray(list) || list.length !== 1) throw invalid();
  const { accountType, totalEquity, coin } = object(list[0]);
  if (accountType !== "UNIFIED" || !Array.isArray(coin)) throw invalid();
  // 격리 마진에서는 계좌 단위 합계가 비어 있을 수 있다.
  const totalEq = totalEquity === "" ? "" : decimal(totalEquity);
  const seen = new Set();
  const balances = coin.map(item => {
    const row = object(item);
    const ccy = symbol(row.coin);
    if (seen.has(ccy)) throw invalid();
    seen.add(ccy);
    // UTA에서 availableToWithdraw는 폐기되었고 walletBalance는 가용액이 아니다.
    return { ccy, eq: decimal(row.equity), availBal: "" };
  });
  return { totalEq, balances };
}

function position(item) {
  const row = object(item);
  const instId = symbol(row.symbol);
  const pos = decimal(row.size);
  // settleCoin 조회는 열린 포지션만 반환한다. 미세 수량도 원문으로 검사한다.
  if (!/^.+USDT(?:-[A-Z0-9]+)?$/.test(instId) ||
      pos.startsWith("-") || !/[1-9]/.test(pos.split(/[eE]/)[0]) ||
      (row.side !== "Buy" && row.side !== "Sell")) throw invalid();
  return {
    instId, posSide: row.side === "Buy" ? "long" : "short", pos,
    avgPx: decimal(row.avgPrice, true), markPx: decimal(row.markPrice, true),
    upl: decimal(row.unrealisedPnl, true), ccy: "USDT",
  };
}

function encodeCursor(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

async function read(mode, { key, secret }) {
  const origin = mode === "demo" ? "https://api-demo.bybit.com" : "https://api.bybit.com";
  const sensitive = [key, secret];
  function rejectEcho(value) {
    if (sensitive.some(token => value === token || (token.length >= 8 && value.includes(token)))) throw invalid();
  }

  async function get(path, query = "") {
    const timestamp = String(Date.now());
    const signature = createHmac("sha256", secret).update(timestamp + key + recvWindow + query).digest("hex");
    sensitive.push(signature);
    let reply;
    try {
      reply = await getJson(origin + path + (query ? "?" + query : ""), {
        "X-BAPI-API-KEY": key, "X-BAPI-TIMESTAMP": timestamp,
        "X-BAPI-RECV-WINDOW": recvWindow, "X-BAPI-SIGN": signature,
      });
    } catch (error) {
      const status = [429, 504].includes(error?.status) ? error.status : 502;
      throw new AccountError(status, "Bybit 계좌에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
    }
    if (object(reply).retCode !== 0) {
      throw new AccountError(reply.retCode === 10006 ? 429 : 502,
        "Bybit 조회에 실패했습니다. 계좌 유형과 API 키 설정을 확인해 주세요.");
    }
    return object(reply.result);
  }

  // 읽기 전용 키에도 Order 등의 조회 범위가 표시된다. 쓰기 가능 여부는 readOnly로 판단한다.
  const info = await get("/v5/user/query-api");
  if (info.readOnly !== 1) {
    throw new AccountError(403, "Bybit에서 읽기 전용으로 발급한 API 키를 사용해 주세요.");
  }
  const { totalEq, balances } = wallet(await get("/v5/account/wallet-balance", "accountType=UNIFIED"));
  rejectEcho(totalEq);
  for (const row of balances) Object.values(row).forEach(rejectEcho);

  const positions = [];
  const cursors = new Set();
  const seen = new Set();
  let query = positionQuery;
  for (;;) {
    const { category, list, nextPageCursor: cursor } = await get("/v5/position/list", query);
    if (category !== "linear" || !Array.isArray(list) || typeof cursor !== "string") throw invalid();
    for (const item of list) {
      const row = position(item);
      Object.values(row).forEach(rejectEcho);
      const id = row.instId + ":" + row.posSide;
      if (seen.has(id)) throw invalid();
      seen.add(id);
      positions.push(row);
    }
    if (cursor === "") break;
    // 순환·과도한 페이지는 부분 결과로 성공 처리하지 않는다.
    if (!/^[!-~]{1,2048}$/.test(cursor) || cursors.has(cursor) || cursors.size >= 99) throw invalid();
    rejectEcho(cursor);
    cursors.add(cursor);
    query = positionQuery + "&cursor=" + encodeCursor(cursor);
  }
  return {
    exchange: "bybit", mode, connected: true, totalEq, balances, positions,
    updatedAt: Date.now(), scope, permissionVerified: true,
  };
}

export async function readAccount(mode, credentials) {
  if (mode !== "demo" && mode !== "live") throw new AccountError(400, "Bybit 계좌 유형을 확인해 주세요.");
  try {
    return await read(mode, credentialsFor(credentials));
  } catch (error) {
    if (error instanceof AccountError) throw error;
    throw invalid();
  }
}
