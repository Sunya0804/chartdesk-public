import { createHmac } from "node:crypto";

const origin = "https://openapi.okx.com";
const maxResponseBytes = 4 * 1024 * 1024;

export class AccountReadError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "AccountReadError";
    this.status = status;
  }
}

function invalidResponse() {
  return new AccountReadError(502, "OKX 계좌 응답을 확인할 수 없습니다.");
}

function credentialsFor(mode, input) {
  if (mode !== "demo" && mode !== "live") {
    throw new AccountReadError(400, "모의 계좌 또는 실계좌를 선택해 주세요.");
  }
  const invalid = () => new AccountReadError(400, "OKX API 키, 시크릿과 패스프레이즈를 확인해 주세요.");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  // 조회 도중 호출자가 입력 객체를 바꾸어도 세 요청은 같은 키로 서명한다.
  const credentials = {};
  for (const field of ["key", "secret", "passphrase"]) {
    const value = Object.getOwnPropertyDescriptor(input, field)?.value;
    if (typeof value !== "string" || !/^[!-~]{1,256}$/.test(value)) throw invalid();
    credentials[field] = value;
  }
  return credentials;
}

// 압축 해제 후 실제 읽은 크기를 제한한다. JSON 파싱 오류나 원격 msg는 전달하지 않는다.
async function readBody(response) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxResponseBytes) throw invalidResponse();
    text += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

async function accountGet(path, mode, { key, secret, passphrase }, signal) {
  const url = origin + path;
  const timestamp = new Date().toISOString();
  const signature = createHmac("sha256", secret).update(timestamp + "GET" + path).digest("base64");
  const headers = {
    "OK-ACCESS-KEY": key,
    "OK-ACCESS-SIGN": signature,
    "OK-ACCESS-TIMESTAMP": timestamp,
    "OK-ACCESS-PASSPHRASE": passphrase,
  };
  if (mode === "demo") headers["x-simulated-trading"] = "1";

  let payload;
  try {
    signal.throwIfAborted();
    const response = await fetch(url, {
      method: "GET", headers, signal, redirect: "error", cache: "no-store", credentials: "omit",
    });
    if (!response.ok || response.redirected || (response.url && response.url !== url) || response.status !== 200) {
      await response.body?.cancel();
      throw invalidResponse();
    }
    payload = await readBody(response);
    signal.throwIfAborted();
  } catch (error) {
    if (signal.aborted || error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new AccountReadError(504, "OKX 계좌 조회 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.");
    }
    throw invalidResponse();
  }
  if (typeof payload?.code !== "string" || !Array.isArray(payload.data)) throw invalidResponse();
  if (payload.code !== "0") {
    throw new AccountReadError(502, "OKX 계좌를 조회하지 못했습니다. 계좌 종류와 API 키 설정을 확인해 주세요.");
  }
  return payload.data;
}

function singleRow(rows) {
  if (rows.length !== 1 || !rows[0] || typeof rows[0] !== "object" || Array.isArray(rows[0])) {
    throw invalidResponse();
  }
  return rows[0];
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
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    throw invalidResponse();
  }
  return value;
}

function readBalance(rows) {
  const { totalEq, details } = singleRow(rows);
  if (!Array.isArray(details)) throw invalidResponse();
  return {
    totalEq: decimal(totalEq),
    balances: details.map(row => ({
      ccy: symbol(row?.ccy),
      eq: decimal(row.eq),
      availBal: decimal(row.availBal, true),
    })),
  };
}

function readPositions(rows) {
  const positions = [];
  for (const row of rows) {
    const pos = decimal(row?.pos);
    // OKX가 돌려주는 청산된 행만 제외한다. 작은 계약 수를 Number로 반올림하지 않는다.
    if (/^[+-]?0+(?:\.0+)?(?:[eE][+-]?\d+)?$/.test(pos)) continue;
    if (!["long", "short", "net"].includes(row.posSide)) throw invalidResponse();
    positions.push({
      instId: symbol(row.instId),
      posSide: row.posSide,
      pos,
      avgPx: decimal(row.avgPx, true),
      markPx: decimal(row.markPx, true),
      upl: decimal(row.upl, true),
      ccy: row.ccy == null || row.ccy === "" ? "" : symbol(row.ccy),
    });
  }
  return positions;
}

// 응답에 다른 필드가 섞여도 무시하되, 반환할 값에 인증 정보가 반사되면 거절한다.
function checkForEcho(rows, secrets) {
  for (const row of rows) {
    for (const value of Object.values(row)) {
      if (secrets.some(secret => value === secret || (secret.length >= 8 && value.includes(secret)))) {
        throw invalidResponse();
      }
    }
  }
}

async function readAccount(mode, keys) {
  // 권한 확인부터 마지막 본문 수신까지 하나의 제한 시간을 적용한다.
  const signal = AbortSignal.timeout(10_000);
  const get = path => accountGet(path, mode, keys, signal);
  const config = singleRow(await get("/api/v5/account/config"));
  if (config.perm !== "read_only") {
    throw new AccountReadError(403, "OKX에서 읽기 권한만 설정한 API 키를 사용해 주세요.");
  }
  const { totalEq, balances } = readBalance(await get("/api/v5/account/balance"));
  const secrets = Object.values(keys);
  checkForEcho([{ totalEq }, ...balances], secrets);
  const positions = readPositions(await get("/api/v5/account/positions"));
  checkForEcho(positions, secrets);
  return { mode, connected: true, totalEq, balances, positions, updatedAt: Date.now() };
}

export async function readOkxAccount(mode, credentials) {
  try {
    return await readAccount(mode, credentialsFor(mode, credentials));
  } catch (error) {
    if (error instanceof AccountReadError) throw error;
    throw invalidResponse();
  }
}
