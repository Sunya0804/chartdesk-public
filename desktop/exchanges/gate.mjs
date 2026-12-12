import { createHash, createHmac } from "node:crypto";
import { AccountError, getJson } from "./transport.mjs";

const emptyHash = createHash("sha512").digest("hex");
const symbol = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const zero = /^[+-]?0+(?:\.0+)?(?:[eE][+-]?\d+)?$/;

function invalid() {
  return new AccountError(502, "Gate 계좌 응답을 확인할 수 없습니다.");
}

function row(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      "label" in value || "message" in value || "error" in value || "code" in value) throw invalid();
  return value;
}

function decimal(value, optional = false) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value !== "string" || value.length > 128 ||
      !/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(value) ||
      !Number.isFinite(Number(value))) throw invalid();
  return value;
}

// Align base-10 scales before adding. Never round a balance through a JS number.
function spotTotal(available, locked) {
  if ([available, locked].some(s => s.startsWith("-") && !zero.test(s))) throw invalid();
  if (zero.test(locked)) return available;
  if (zero.test(available)) return locked;
  function parts(s) {
    const [mantissa, exponent = "0"] = s.split(/[eE]/);
    const [whole, fraction = ""] = mantissa.split(".");
    return { digits: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
  }
  const a = parts(available);
  const b = parts(locked);
  const scale = Math.max(0, a.scale, b.scale);
  const align = n => n.digits * 10n ** BigInt(scale - n.scale);
  const digits = String(align(a) + align(b)).padStart(scale + 1, "0");
  return decimal(scale ? digits.slice(0, -scale) + "." + digits.slice(-scale) : digits);
}

function spotBalance(item) {
  const { currency, available, locked } = row(item);
  if (typeof currency !== "string" || !symbol.test(currency)) throw invalid();
  const eq = spotTotal(decimal(available), decimal(locked));
  return { wallet: "spot", ccy: currency, eq, availBal: available };
}

function position(item) {
  const { contract, size, mode, entry_price, mark_price, unrealised_pnl } = row(item);
  if (typeof contract !== "string" || !symbol.test(contract) || !contract.endsWith("_USDT")) throw invalid();
  // Older integer responses are usable only when the JSON parser preserved every digit.
  const pos = decimal(Number.isSafeInteger(size) ? String(size) : size);
  const posSide = mode === "single" ? "net" : mode === "dual_long" ? "long" : mode === "dual_short" ? "short" : null;
  if (!posSide) throw invalid();
  return {
    instId: contract, posSide, pos, avgPx: decimal(entry_price, true),
    markPx: decimal(mark_price, true), upl: decimal(unrealised_pnl, true), ccy: "USDT", unit: "계약",
  };
}

export async function readAccount(mode, credentials) {
  const demo = mode === "demo";
  if (!demo && mode !== "live") throw new AccountError(400, "Gate 계좌 유형을 확인해 주세요.");
  const field = name => Object.getOwnPropertyDescriptor(credentials, name)?.value;
  if (!credentials || typeof credentials !== "object" || Array.isArray(credentials)) {
    throw new AccountError(400, "Gate API 키와 시크릿을 확인해 주세요.");
  }
  const key = field("key");
  const secret = field("secret");
  if (![key, secret].every(s => typeof s === "string" && /^[!-~]{1,256}$/.test(s))) {
    throw new AccountError(400, "Gate API 키와 시크릿을 확인해 주세요.");
  }
  const futures = demo || field("includeFutures") === true;
  const origin = demo ? "https://api-testnet.gateapi.io" : "https://api.gateio.ws";
  const sensitive = [key, secret];
  async function get(path) {
    const Timestamp = String(Math.floor(Date.now() / 1000));
    const SIGN = createHmac("sha512", secret)
      .update(["GET", path, "", emptyHash, Timestamp].join("\n")).digest("hex");
    sensitive.push(SIGN);
    return getJson(origin + path, { KEY: key, Timestamp, SIGN, "X-Gate-Size-Decimal": "1" });
  }

  try {
    const balances = [];
    let positions = [];
    if (!demo) {
      const spot = await get("/api/v4/spot/accounts");
      if (!Array.isArray(spot)) throw invalid();
      const currencies = new Set();
      for (const item of spot) {
        const balance = spotBalance(item);
        if (currencies.has(balance.ccy)) throw invalid();
        currencies.add(balance.ccy);
        balances.push(balance);
      }
    }
    if (futures) {
      const account = row(await get("/api/v4/futures/usdt/accounts"));
      if (account.currency !== "USDT") throw invalid();
      balances.push({ wallet: "futures", ccy: "USDT", eq: decimal(account.total), availBal: decimal(account.available) });
      const rows = await get("/api/v4/futures/usdt/positions");
      if (!Array.isArray(rows)) throw invalid();
      positions = rows.map(position).filter(p => !zero.test(p.pos));
    }
    for (const item of [...balances, ...positions]) {
      for (const value of Object.values(item)) {
        if (sensitive.some(s => value === s || (s.length >= 8 && value.includes(s)))) throw invalid();
      }
    }
    const derivatives = "USDT 무기한 선물 잔고(미실현 손익 제외) 및 포지션";
    const scope = demo ? "모의 " + derivatives : "현물 잔고" + (futures ? " 및 " + derivatives : "");
    // account/detail.key.mode identifies account type. main_keys masks the key ID.
    return {
      exchange: "gate", mode, connected: true, totalEq: "", balances, positions, updatedAt: Date.now(),
      scope: scope + " · 읽기 전용 키 확인 필수", permissionVerified: false,
    };
  } catch (error) {
    // Do not propagate upstream messages, bodies or error causes.
    if (error instanceof AccountError && error.status === 504) {
      throw new AccountError(504, "Gate 계좌 조회 시간이 초과되었습니다.");
    }
    throw invalid();
  }
}
