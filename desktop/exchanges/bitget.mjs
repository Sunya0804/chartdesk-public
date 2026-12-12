import { createHmac } from "node:crypto";
import { AccountError, getJson } from "./transport.mjs";

const origin = "https://api.bitget.com";
const infoPath = "/api/v3/account/info";
const assetsPath = "/api/v3/account/assets";
const positionsPath = "/api/v3/position/current-position?category=USDT-FUTURES";

function invalidResponse() {
  return new AccountError(502, "Bitget 계좌 응답을 확인할 수 없습니다.");
}

function credentials(input) {
  const result = {};
  try {
    if (input && typeof input === "object" && !Array.isArray(input)) {
      for (const field of ["key", "secret", "passphrase"]) {
        const value = Object.getOwnPropertyDescriptor(input, field)?.value;
        if (typeof value !== "string" || !/^[!-~]{1,256}$/.test(value)) break;
        result[field] = value;
      }
      if (Object.hasOwn(result, "passphrase")) return result;
    }
  } catch {
    // 호출자의 접근자나 프록시가 던진 오류도 노출하지 않는다.
  }
  throw new AccountError(400, "Bitget API 키, 시크릿과 패스프레이즈를 확인해 주세요.");
}

async function get(path, mode, { key, secret, passphrase }) {
  let reply;
  try {
    const timestamp = String(Date.now());
    const headers = {
      "ACCESS-KEY": key,
      "ACCESS-PASSPHRASE": passphrase,
      "ACCESS-TIMESTAMP": timestamp,
      "ACCESS-SIGN": createHmac("sha256", secret).update(timestamp + "GET" + path).digest("base64"),
      "Content-Type": "application/json",
    };
    if (mode === "demo") headers.paptrading = "1";
    reply = await getJson(origin + path, headers);
  } catch (error) {
    // 전송 계층의 오류 메시지나 원인을 전달하지 않는다.
    if (error instanceof AccountError && (error.status === 429 || error.status === 504)) {
      throw new AccountError(error.status, "Bitget 계좌를 조회하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    throw invalidResponse();
  }
  if (reply?.code !== "00000" || !reply.data || typeof reply.data !== "object" || Array.isArray(reply.data)) {
    throw invalidResponse();
  }
  return reply.data;
}

function checkPermission({ permType, permissions }) {
  // uta_trade는 포지션 읽기에도 쓰인다. 읽기 전용 여부는 permType으로 확인한다.
  if (permType !== "read-only" || (permissions !== undefined &&
      (!Array.isArray(permissions) || permissions.some(value => value !== "uta_mgt" && value !== "uta_trade")))) {
    throw new AccountError(403, "Bitget에서 통합 계좌 읽기 권한만 부여한 API 키를 사용해 주세요.");
  }
}

function decimal(value, optional = false) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value !== "string" || value.length > 128 ||
      !/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(value) || !Number.isFinite(Number(value))) {
    throw invalidResponse();
  }
  return value;
}

function symbol(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) throw invalidResponse();
  return value;
}

function checkEcho(row, keys) {
  for (const value of Object.values(row)) {
    if (value.includes(keys.key) || value.includes(keys.secret) || value.includes(keys.passphrase)) {
      throw invalidResponse();
    }
  }
  return row;
}

function readBalances({ accountEquity, assets }, keys) {
  if (!Array.isArray(assets)) throw invalidResponse();
  const { totalEq } = checkEcho({ totalEq: decimal(accountEquity) }, keys);
  const balances = assets.map(row => checkEcho({
    ccy: symbol(row?.coin),
    eq: decimal(row.equity),
    availBal: decimal(row.available, true),
  }, keys));
  return { totalEq, balances };
}

function readPositions({ list }, keys) {
  if (!Array.isArray(list)) throw invalidResponse();
  const positions = [];
  for (const row of list) {
    const pos = decimal(row?.total);
    if ((row.category !== undefined && row.category !== "USDT-FUTURES") ||
        (row.posSide !== "long" && row.posSide !== "short") ||
        (row.marginCoin != null && row.marginCoin !== "" && row.marginCoin !== "USDT")) {
      throw invalidResponse();
    }
    const position = checkEcho({
      instId: symbol(row.symbol),
      posSide: row.posSide,
      pos,
      avgPx: decimal(row.avgPrice, true),
      markPx: decimal(row.markPrice, true),
      upl: decimal(row.unrealisedPnl, true),
      ccy: row.marginCoin ?? "",
    }, keys);
    // 부동소수점 변환으로 아주 작은 보유량을 0으로 처리하지 않는다.
    if (/^[+-]?0+(?:\.0+)?(?:[eE][+-]?\d+)?$/.test(pos)) continue;
    if (pos.startsWith("-")) throw invalidResponse();
    positions.push(position);
  }
  return positions;
}

export async function readAccount(mode, input) {
  if (mode !== "demo" && mode !== "live") throw new AccountError(400, "계좌 유형을 확인해 주세요.");
  const keys = credentials(input);
  checkPermission(await get(infoPath, mode, keys));
  const { totalEq, balances } = readBalances(await get(assetsPath, mode, keys), keys);
  const positions = readPositions(await get(positionsPath, mode, keys), keys);
  return {
    exchange: "bitget", mode, connected: true, totalEq, balances, positions,
    updatedAt: Date.now(), scope: "Bitget 통합 계좌(UTA) 잔고 및 USDT 선물 포지션", permissionVerified: true,
  };
}
