import { createPrivateKey, randomBytes, sign } from "node:crypto";
import { AccountError, getJson } from "./transport.mjs";

const host = "api.coinbase.com";
const permissionsPath = "/api/v3/brokerage/key_permissions";
const accountsPath = "/api/v3/brokerage/accounts";
const invalid = () => new AccountError(502, "Coinbase 계좌 응답을 확인할 수 없습니다.");
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");

function credentialsFor(mode, input) {
  try {
    if (mode !== "live" || !input || typeof input !== "object" || Array.isArray(input)) throw new Error();
    const { key, secret, passphrase = "" } = input;
    if (typeof key !== "string" || !/^organizations\/[a-zA-Z0-9_-]{1,128}\/apiKeys\/[a-zA-Z0-9_-]{1,128}$/.test(key) ||
        passphrase !== "" || typeof secret !== "string" || secret.length > 4096) throw new Error();
    const pem = secret.trim();
    if (!/^-----BEGIN (EC )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END \1PRIVATE KEY-----$/.test(pem)) {
      throw new Error();
    }
    const privateKey = createPrivateKey(pem);
    if (privateKey.asymmetricKeyType !== "ec" || privateKey.asymmetricKeyDetails.namedCurve !== "prime256v1") {
      throw new Error();
    }
    const [, orgId, , keyId] = key.split("/");
    return { key, privateKey, ids: [orgId, keyId] };
  } catch {
    throw new AccountError(400, "Coinbase 실계좌용 CDP 키 이름과 P-256 개인 키를 확인해 주세요.");
  }
}

async function get(auth, path, cursor = "") {
  // JWT에는 쿼리를 제외한 경로만 넣고 페이지마다 nonce와 서명을 새로 만든다.
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "ES256", typ: "JWT", kid: auth.key, nonce: randomBytes(16).toString("hex") });
  const claims = encode({ sub: auth.key, iss: "cdp", nbf: now, exp: now + 120, uri: `GET ${host}${path}` });
  const input = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: auth.privateKey, dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  const query = encodeURIComponent(cursor).replace(/[!'()*]/g, ch => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
  const url = `https://${host}${path}` + (cursor ? "?cursor=" + query : "");
  let body;
  try {
    body = await getJson(url, { Authorization: `Bearer ${input}.${signature}` });
  } catch (error) {
    // 전송 계층의 예외에는 인증 헤더나 응답 원문이 포함될 수 있다.
    if (error?.status === 504) throw new AccountError(504, "Coinbase 계좌 조회 시간이 초과되었습니다.");
    if ([401, 403, 429].includes(error?.status)) {
      throw new AccountError(error.status, "Coinbase 계좌 조회 요청이 거절되었습니다.");
    }
    throw invalid();
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      ["error", "errors", "error_response", "message", "code"].some(field => Object.hasOwn(body, field)) ||
      (Object.hasOwn(body, "success") && body.success !== true)) throw invalid();
  if (typeof body.cursor === "string" && body.cursor.includes(signature)) throw invalid();
  return body;
}

function checkEcho(value, ids) {
  if (ids.some(id => value === id || (id.length >= 8 && value.includes(id)))) throw invalid();
}

function amount(field, ccy, ids) {
  const value = field?.value;
  if (field?.currency !== ccy || typeof value !== "string" || value.length > 128 ||
      !/^\d+(?:\.\d+)?$/.test(value)) throw invalid();
  checkEcho(value, ids);
  return value;
}

// Number로 변환하지 않고 두 금액 중 더 긴 소수 자릿수를 유지한다.
function addAmounts(a, b) {
  const [x, f = ""] = a.split(".");
  const [y, g = ""] = b.split(".");
  const scale = Math.max(f.length, g.length);
  const sum = BigInt(x + f.padEnd(scale, "0")) + BigInt(y + g.padEnd(scale, "0"));
  const digits = sum.toString().padStart(scale + 1, "0");
  return scale ? digits.slice(0, -scale) + "." + digits.slice(-scale) : digits;
}

async function balancesFor(auth) {
  const balances = [];
  const cursors = new Set();
  const accounts = new Set();
  let cursor = "";
  for (let page = 0; page < 100; page++) {
    const data = await get(auth, accountsPath, cursor);
    if (!Array.isArray(data.accounts) || data.accounts.length > 250 || typeof data.has_next !== "boolean" ||
        ("size" in data && data.size !== data.accounts.length)) throw invalid();
    for (const row of data.accounts) {
      const ccy = row?.currency;
      if (typeof ccy !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(ccy)) throw invalid();
      checkEcho(ccy, auth.ids);
      if ("uuid" in row) {
        if (typeof row.uuid !== "string" || !row.uuid || accounts.has(row.uuid)) throw invalid();
        accounts.add(row.uuid);
      }
      for (const field of ["platform", "type"]) {
        if (field in row && (typeof row[field] !== "string" || !/^[A-Z_]+$/.test(row[field]))) throw invalid();
      }
      if (("platform" in row && row.platform !== "ACCOUNT_PLATFORM_CONSUMER") ||
          ("type" in row && !["FIAT", "CRYPTO", "ACCOUNT_TYPE_FIAT", "ACCOUNT_TYPE_CRYPTO"].includes(row.type))) {
        continue;
      }
      const availBal = amount(row.available_balance, ccy, auth.ids);
      const eq = addAmounts(availBal, amount(row.hold, ccy, auth.ids));
      checkEcho(eq, auth.ids);
      balances.push({ ccy, eq, availBal });
    }
    if (!data.has_next) return balances;
    cursor = data.cursor;
    if (!data.accounts.length || typeof cursor !== "string" || !/^[!-~]{1,1024}$/.test(cursor) ||
        cursors.has(cursor)) throw invalid();
    checkEcho(cursor, auth.ids);
    cursors.add(cursor);
  }
  throw invalid();
}

export async function readAccount(mode, credentials) {
  const auth = credentialsFor(mode, credentials);
  try {
    const permissions = await get(auth, permissionsPath);
    if (permissions.can_view !== true || permissions.can_trade !== false || permissions.can_transfer !== false ||
        Object.keys(permissions).some(k => k.startsWith("can_") && k !== "can_view" && permissions[k] !== false)) {
      throw new AccountError(403, "Coinbase에서 조회 권한만 부여한 API 키를 사용해 주세요.");
    }
    const balances = await balancesFor(auth);
    return {
      exchange: "coinbase", mode, connected: true, totalEq: "", balances, positions: [], updatedAt: Date.now(),
      scope: "Coinbase Advanced Trade 키에 허용된 포트폴리오의 현물 잔액(보류액 포함)",
      permissionVerified: true,
    };
  } catch (error) {
    if (error instanceof AccountError) throw error;
    throw invalid();
  }
}
