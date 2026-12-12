import { createHmac } from "node:crypto";

export const OKX = process.env.CHARTDESK_OKX_BASE ?? "https://www.okx.com";
export const okxSign = (secret, timestamp, method, path, body = "") => createHmac("sha256", secret).update(timestamp + method + path + body).digest("base64");
export const instId = (sym) => `${sym}-USDT-SWAP`;

export async function okx(credentials, method, path, body) {
  const timestamp = new Date().toISOString(), text = body ? JSON.stringify(body) : "";
  const upstream = await fetch(OKX + path, {
    method,
    headers: {
      "content-type": "application/json",
      "OK-ACCESS-KEY": credentials.key,
      "OK-ACCESS-SIGN": okxSign(credentials.secret, timestamp, method, path, text),
      "OK-ACCESS-TIMESTAMP": timestamp,
      "OK-ACCESS-PASSPHRASE": credentials.passphrase,
      // live가 명시적으로 true인 경우에만 모의투자 머리말을 뺀다.
      ...(credentials.live === true ? {} : { "x-simulated-trading": "1" }),
    },
    body: text || undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const reply = await upstream.json().catch(() => ({}));
  if (reply.code !== "0") throw new Error(reply.data?.[0]?.sMsg || reply.msg || `HTTP ${upstream.status}`);
  return reply.data;
}

/** 모의 계좌 자산(USDT 환산)과 포지션 방식. 키 확인에도 쓴다. */
export async function demoAccount(credentials) {
  const [balance] = await okx(credentials, "GET", "/api/v5/account/balance");
  const [config] = await okx(credentials, "GET", "/api/v5/account/config");
  // 비중은 USDT 자산으로 잡는다. 계좌의 다른 코인까지 더한 totalEq로 잡으면 의도보다 크게 산다.
  const usdt = balance?.details?.find((d) => d.ccy === "USDT");
  return { equity: Number(usdt?.eq ?? balance?.totalEq ?? 0), posMode: config?.posMode ?? "net_mode" };
}

/** 한국 시간 오늘 0시 뒤에 닫힌 포지션의 확정 손익 합(USDT, OKX realizedPnl = 손익+수수료+펀딩). */
export async function realizedToday(credentials, now = Date.now()) {
  const day = 86_400_000, kst = 9 * 3_600_000, midnight = Math.floor((now + kst) / day) * day - kst;
  const list = await okx(credentials, "GET", `/api/v5/account/positions-history?instType=SWAP&before=${midnight}&limit=100`);
  return list.filter((p) => Number(p.uTime) >= midnight).reduce((sum, p) => sum + Number(p.realizedPnl ?? 0), 0);
}

export const decimals = (step) => (String(step).split(".")[1] ?? "").length;
export const toStep = (value, step, round = Math.round) => (round(value / Number(step) + 1e-9) * Number(step)).toFixed(decimals(step));

const specs = new Map();
export const cachedSpec = (sym) => specs.get(sym);

export async function instrument(sym) {
  if (specs.has(sym)) return specs.get(sym);
  const upstream = await fetch(`${OKX}/api/v5/public/instruments?instType=SWAP&instId=${instId(sym)}`, { signal: AbortSignal.timeout(10_000) });
  const spec = (await upstream.json()).data?.[0];
  if (!spec) throw new Error("OKX에 없는 종목입니다");
  specs.set(sym, spec);
  return spec;
}

/** 미리보기용: 무기한 선물 규격을 한 번에 받아 둔다(종목마다 묻지 않게). */
export async function loadSpecs() {
  const upstream = await fetch(`${OKX}/api/v5/public/instruments?instType=SWAP`, { signal: AbortSignal.timeout(10_000) });
  for (const spec of (await upstream.json()).data ?? []) if (String(spec.instId).endsWith("-USDT-SWAP")) specs.set(spec.instId.slice(0, -10), spec);
}
