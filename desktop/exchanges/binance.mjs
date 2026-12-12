import { createHmac } from "node:crypto";
import { AccountError, getJson } from "./transport.mjs";

const writePermissions = [
  "enableWithdrawals", "enableInternalTransfer", "permitsUniversalTransfer",
  "enableMargin", "enableFutures", "enableVanillaOptions", "enableFixApiTrade",
  "enableSpotAndMarginTrading", "enablePortfolioMarginTrading",
];

function invalidResponse() {
  return new AccountError(502, "바이낸스 계좌 응답을 확인할 수 없습니다.");
}

function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      "code" in value || "msg" in value || "error" in value || value.success === false) {
    throw invalidResponse();
  }
  return value;
}

function verifyPermissions(value) {
  const flags = object(value);
  // canTrade는 현물 계좌의 속성이다. 키 권한은 apiRestrictions에서만 확인한다.
  if (flags.enableReading !== true || writePermissions.some(name => flags[name] !== false) ||
      Object.keys(flags).some(name => /^(enable|permits)/i.test(name) &&
        name !== "enableReading" && name !== "enableFixReadOnly" && flags[name] !== false)) {
    throw new AccountError(403, "바이낸스에서 읽기 권한만 부여한 API 키를 사용해 주세요.");
  }
}

function symbol(value, optional = false) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value !== "string" || !/^[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff._-]{0,127}$/.test(value)) {
    throw invalidResponse();
  }
  return value;
}

function decimal(value, optional = false) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value !== "string" || value.length > 128 || !/^-?\d+(?:\.\d+)?$/.test(value)) {
    throw invalidResponse();
  }
  return value;
}

const nonzero = value => /[1-9]/.test(value);

// 현물은 합계 필드가 없다. 소수 자릿수를 맞춰 정수로 더해 후행 0도 유지한다.
function spotEquity(free, locked) {
  if (free.startsWith("-") || locked.startsWith("-")) throw invalidResponse();
  const [a, b = ""] = free.split(".");
  const [c, d = ""] = locked.split(".");
  const scale = Math.max(b.length, d.length);
  const sum = BigInt(a + b.padEnd(scale, "0")) + BigInt(c + d.padEnd(scale, "0"));
  if (!scale) return String(sum);
  const digits = String(sum).padStart(scale + 1, "0");
  return digits.slice(0, -scale) + "." + digits.slice(-scale);
}

function balances(rows, futures) {
  if (!Array.isArray(rows)) throw invalidResponse();
  const result = [];
  const seen = new Set();
  for (const row of rows) {
    const ccy = symbol(object(row).asset);
    if (seen.has(ccy)) throw invalidResponse();
    seen.add(ccy);
    const availBal = futures ? decimal(row.availableBalance, true) : decimal(row.free);
    const eq = futures ? decimal(row.walletBalance) : spotEquity(availBal, decimal(row.locked));
    if (nonzero(eq) || nonzero(availBal)) {
      result.push({ ccy, eq, availBal, wallet: futures ? "futures" : "spot" });
    }
  }
  return result;
}

function positions(rows) {
  if (!Array.isArray(rows)) throw invalidResponse();
  const result = [];
  const seen = new Set();
  for (const row of rows) {
    const instId = symbol(object(row).symbol);
    const side = row.positionSide;
    if (!["BOTH", "LONG", "SHORT"].includes(side)) throw invalidResponse();
    const posSide = side === "BOTH" ? "net" : side.toLowerCase();
    const id = instId + ":" + posSide;
    if (seen.has(id)) throw invalidResponse();
    seen.add(id);
    const pos = decimal(row.positionAmt);
    const avgPx = decimal(row.entryPrice, true);
    const markPx = decimal(row.markPrice, true);
    const upl = decimal(row.unRealizedProfit, true);
    const ccy = symbol(row.marginAsset, true);
    if (avgPx.startsWith("-") || markPx.startsWith("-")) throw invalidResponse();
    if (!nonzero(pos)) continue;
    if ((side === "LONG" && pos.startsWith("-")) || (side === "SHORT" && !pos.startsWith("-"))) {
      throw invalidResponse();
    }
    result.push({ instId, posSide, pos, avgPx, markPx, upl, ccy });
  }
  return result;
}

export async function readAccount(mode, credentials) {
  const demo = mode === "demo";
  if (!demo && mode !== "live") throw new AccountError(400, "계좌 유형을 확인해 주세요.");
  const field = name => Object.getOwnPropertyDescriptor(credentials ?? {}, name)?.value;
  const key = field("key");
  const secret = field("secret");
  const includeFutures = field("includeFutures") === true;
  if (Array.isArray(credentials) || ![key, secret].every(v => typeof v === "string" && /^[!-~]{1,256}$/.test(v))) {
    throw new AccountError(400, "바이낸스 API 키와 시크릿을 확인해 주세요.");
  }

  const spot = demo ? "https://demo-api.binance.com" : "https://api.binance.com";
  const futures = demo ? "https://demo-fapi.binance.com" : "https://fapi.binance.com";
  const sensitive = [key, secret];
  async function get(endpoint) {
    try {
      const query = "timestamp=" + Date.now();
      const signature = createHmac("sha256", secret).update(query).digest("hex");
      sensitive.push(signature);
      return await getJson(endpoint + "?" + query + "&signature=" + signature, { "X-MBX-APIKEY": key });
    } catch (error) {
      // 전송 예외에 전체 서명 URL이나 원격 메시지가 들어 있어도 전달하지 않는다.
      if (error?.status === 429) throw new AccountError(429, "바이낸스 요청이 많습니다. 잠시 후 다시 시도해 주세요.");
      if (error?.status === 504) throw new AccountError(504, "바이낸스 계좌 조회 시간이 초과되었습니다.");
      throw new AccountError(502, "바이낸스 계좌를 조회하지 못했습니다. 계좌 유형과 키 설정을 확인해 주세요.");
    }
  }

  if (!demo) verifyPermissions(await get(spot + "/sapi/v1/account/apiRestrictions"));
  const funds = balances(object(await get(spot + "/api/v3/account")).balances, false);
  let open = [];
  if (includeFutures) {
    const assets = object(await get(futures + "/fapi/v3/account")).assets;
    funds.push(...balances(assets, true));
    open = positions(await get(futures + "/fapi/v3/positionRisk"));
  }
  for (const row of [...funds, ...open]) {
    for (const value of Object.values(row)) {
      if (sensitive.some(s => value === s || (s.length >= 8 && value.includes(s)))) throw invalidResponse();
    }
  }
  return {
    exchange: "binance", mode, connected: true, totalEq: "", balances: funds, positions: open,
    updatedAt: Date.now(), permissionVerified: !demo,
    scope: (includeFutures ? "현물 잔고, USDⓈ-M 선물 지갑 잔고(미실현 손익 제외) 및 포지션" : "현물 잔고") +
      (demo ? " · 모의 계좌는 읽기 전용 키인지 직접 확인해 주세요." : ""),
  };
}
