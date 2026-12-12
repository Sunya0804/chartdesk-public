import { createHmac, randomUUID } from "node:crypto";
import { AccountError, getJson } from "./transport.mjs";

function token(key, secret) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({ access_key: key, nonce: randomUUID(), timestamp: Date.now() });
  const input = header + "." + payload;
  return input + "." + createHmac("sha256", secret).update(input).digest("base64url");
}

function invalidResponse() {
  return new AccountError(502, "빗썸 계좌 응답을 확인할 수 없습니다.");
}

function amount(value) {
  if (typeof value !== "string" || value.length > 128 || !/^[0-9]+(?:\.[0-9]+)?$/.test(value)) {
    throw invalidResponse();
  }
  return value;
}

// 소수 자릿수를 맞춘 정수끼리 더해 아주 작은 잠금 수량도 보존한다.
function addAmounts(balance, locked) {
  const [a, b = ""] = balance.split(".");
  const [c, d = ""] = locked.split(".");
  const scale = Math.max(b.length, d.length);
  const sum = BigInt(a + b.padEnd(scale, "0")) + BigInt(c + d.padEnd(scale, "0"));
  const digits = sum.toString().padStart(scale + 1, "0");
  return scale ? digits.slice(0, -scale) + "." + digits.slice(-scale) : digits;
}

function balances(rows, credentials) {
  if (!Array.isArray(rows)) throw invalidResponse();
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row) || "error" in row) throw invalidResponse();
    const { currency: ccy, balance, locked } = row;
    if (typeof ccy !== "string" || !/^[A-Z0-9]{1,32}$/.test(ccy) || seen.has(ccy)) throw invalidResponse();
    seen.add(ccy);
    const eq = addAmounts(amount(balance), amount(locked));
    for (const value of [ccy, balance, locked, eq]) {
      if (credentials.some(s => value === s || (s.length >= 8 && value.includes(s)))) throw invalidResponse();
    }
    result.push({ ccy, eq, availBal: balance });
  }
  return result;
}

export async function readAccount(mode, credentials) {
  if (mode !== "live") throw new AccountError(400, "빗썸은 실계좌만 지원합니다.");
  const invalidKey = () => new AccountError(400, "빗썸 API 키와 시크릿을 확인해 주세요.");
  if (!credentials || typeof credentials !== "object" || Array.isArray(credentials)) throw invalidKey();
  const key = Object.getOwnPropertyDescriptor(credentials, "key")?.value;
  const secret = Object.getOwnPropertyDescriptor(credentials, "secret")?.value;
  if (![key, secret].every(s => typeof s === "string" && /^[!-~]{1,256}$/.test(s))) throw invalidKey();

  let rows;
  try {
    rows = await getJson("https://api.bithumb.com/v1/accounts", { Authorization: "Bearer " + token(key, secret) });
  } catch (error) {
    // 전송 오류의 메시지와 원인은 인증 헤더나 원격 본문을 포함할 수 있다.
    const status = error instanceof AccountError ? error.status : 502;
    if (status === 401 || status === 403) {
      throw new AccountError(status, "빗썸 API 키와 자산 조회 권한을 확인해 주세요.");
    }
    if (status === 429 || status === 504) {
      throw new AccountError(status, "빗썸 계좌를 잠시 후 다시 조회해 주세요.");
    }
    throw invalidResponse();
  }
  return {
    exchange: "bithumb", mode, connected: true, totalEq: "",
    balances: balances(rows, [key, secret]), positions: [], updatedAt: Date.now(),
    scope: "빗썸 현물 잔고 (잠금 포함) · 읽기 전용 키 확인 필요",
    permissionVerified: false,
  };
}
