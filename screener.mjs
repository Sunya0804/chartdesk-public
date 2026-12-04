// 주식선물 스크리너. 백테스트에서 고른 두 전략(IBS 눌림, 50일선 추세)을 OKX에 상장된 미국 주식 무기한 선물 24종에 매일 적용한다.
// 신호는 백테스트와 같은 미국 정규장 일봉(야후)으로 계산하고, 현재가 확인과 모의 주문은 OKX로 한다.
// 실제 돈으로 주문하는 경로는 없다. OKX 계정 요청에는 항상 모의투자 머리말(x-simulated-trading: 1)을 붙인다.
// 안드로이드 앱(android/.../Screener.java)이 같은 규칙을 Java로 옮겨 쓴다. 규칙을 바꾸면 둘 다 고친다.
import { createHmac } from "node:crypto";
import { BAR, ICT_COINS, evaluateCoins, formatCoinReport, loadCoin, loadMinutes, openFromEntry, watchCoins } from "./screener-coins.mjs";

export const SECTORS = {
  반도체: ["NVDA", "AMD", "AVGO", "TSM", "MU", "QCOM", "INTC", "AMAT", "LRCX", "ASML"],
  빅테크: ["AAPL", "MSFT", "GOOGL", "META", "AMZN", "ORCL", "NFLX", "CRM", "ADBE"],
  고변동성장: ["TSLA", "PLTR", "COIN", "MSTR", "HOOD"],
};
export const STRATEGIES = {
  ibs: { name: "IBS 눌림", sectors: ["반도체", "빅테크"], maxHold: 5 },
  trend: { name: "50일선 추세", sectors: ["반도체", "고변동성장"], maxHold: 300 },
};
// size: 진입마다 자산의 몇 배(명목), max: 동시에 들 수 있는 포지션 수.
// coin이 있으면 코인은 자리를 따로 쓴다(주식과 코인 상관이 낮아 나눠 담는 편이 낙폭이 작았다). note는 화면 안내 문구.
export const PRESETS = {
  balanced: { name: "추천(주식 40·코인 60)", size: 0.1, max: 8, coin: { size: 0.3, max: 8 }, note: "백테스트(2020-06~2026-12, 매일 평가) 연 62%, 최대 낙폭 −32%. 주식 진입 10%·코인 진입 30%, 최대 노출 320%" },
  pyramid: { name: "수익형(추천+불타기)", size: 0.1, max: 8, coin: { size: 0.3, max: 8, pyramid: 2 }, note: "추천과 같고, 코인이 진입가+2 ATR에 닿으면 같은 크기로 한 번 더 산다. 백테스트 연 89%, 최대 낙폭 −41%. 최대 노출은 추천과 같은 320%" },
  basic: { name: "기본", size: 0.25, max: 8, note: "주식·코인이 자리 8개를 같이 씀. 주식만 매일 평가 시 최대 낙폭 −52%" },
  aggressive: { name: "공격", size: 0.5, max: 8, note: "주식만 매일 평가 시 최대 낙폭 −82%. 권하지 않음" },
};
export const SYMBOLS = [...new Set(Object.values(SECTORS).flat())];
const symbolsOf = (kind) => STRATEGIES[kind].sectors.flatMap((sector) => SECTORS[sector]);
const YAHOO = process.env.CHARTDESK_YAHOO_BASE ?? "https://query1.finance.yahoo.com";
const OKX = process.env.CHARTDESK_OKX_BASE ?? "https://www.okx.com";
// 마감 직후 일봉이 고쳐질 시간을 둔다. OKX 1분봉 비교에서 +5분과 +10분 체결 차이는 0.01%p 미만이라 5분이면 된다.
const AFTER_CLOSE = 5 * 60_000;

export function sma(values, n) {
  const out = [];
  let sum = 0;
  values.forEach((value, i) => {
    sum += value;
    if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  });
  return out;
}

export const dayOf = (time) => new Date(time * 1000).toISOString().slice(0, 10);
const fmt = (value) => (value >= 100 ? value.toFixed(2) : value.toPrecision(4));
const pct = (value) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;

/**
 * 완성된 일봉으로 보유 포지션의 청산과 새 진입을 정한다(입출력 없음).
 * series: { 종목: [{time, high, low, close}] } 오래된 순. positions: [{sym, kind, day, lastDay, entry, held}]
 * session: 마지막으로 끝난 정규장 날짜(YYYY-MM-DD). 그날 봉이 없는 종목에서는 새로 진입하지 않는다.
 */
export function evaluate(series, positions, preset, session, taken = 0) {
  const exits = [], keep = [];
  for (const position of positions) {
    const bars = series[position.sym];
    let next = { ...position }, done = null;
    const start = bars ? bars.findIndex((bar) => dayOf(bar.time) > position.lastDay) : -1;
    if (start > 0) {
      const m50 = sma(bars.map((bar) => bar.close), 50);
      for (let k = start; k < bars.length && !done; k++) {
        const close = bars[k].close;
        next = { ...next, held: next.held + 1, lastDay: dayOf(bars[k].time) };
        if (position.kind === "ibs" && close > bars[k - 1].high) done = `종가 ${fmt(close)}가 전날 고가 ${fmt(bars[k - 1].high)} 위`;
        else if (position.kind === "trend" && m50[k] !== null && close < m50[k]) done = `종가 ${fmt(close)}가 50일선 ${fmt(m50[k])} 아래`;
        else if (next.held >= STRATEGIES[position.kind].maxHold) done = `${next.held}거래일 보유 한도`;
        if (done) exits.push({ ...next, exit: close, ret: close / position.entry - 1, why: done });
      }
    }
    if (!done) keep.push(next);
  }

  const candidates = [];
  for (const kind of Object.keys(STRATEGIES)) {
    for (const sym of symbolsOf(kind)) {
      const bars = series[sym];
      if (!bars || bars.length < 201 || dayOf(bars.at(-1).time) !== session) continue;
      // 같은 전략으로 이미 들고 있거나 오늘 막 판 종목은 다시 사지 않는다(백테스트와 같음).
      if (keep.some((p) => p.sym === sym && p.kind === kind) || exits.some((p) => p.sym === sym && p.kind === kind)) continue;
      const closes = bars.map((bar) => bar.close), i = bars.length - 1, bar = bars[i];
      const m50 = sma(closes, 50), m200 = sma(closes, 200);
      if (kind === "ibs") {
        const range = bar.high - bar.low, ibs = range > 0 ? (bar.close - bar.low) / range : null;
        if (closes[i] > m200[i] && ibs !== null && ibs < 0.2) candidates.push({ sym, kind, day: session, price: bar.close, ibs, target: bar.high });
      } else if (m50[i] > m200[i] && closes[i] > m50[i] && closes[i - 1] <= m50[i - 1]) {
        candidates.push({ sym, kind, day: session, price: bar.close, stopLine: m50[i] });
      }
    }
  }
  // 자리가 모자라면 추세 신호를 먼저, IBS는 더 깊게 눌린(값이 작은) 순으로.
  candidates.sort((a, b) => (a.kind === b.kind ? (a.ibs ?? 0) - (b.ibs ?? 0) : a.kind === "trend" ? -1 : 1));
  const room = Math.max(0, preset.max - keep.length - taken); // taken: 코인이 쓰는 자리

  const holding = keep.map((position) => {
    const bars = series[position.sym];
    if (!bars) return { ...position };
    const last = bars.at(-1), m50 = sma(bars.map((bar) => bar.close), 50).at(-1);
    return { ...position, close: last.close, ret: last.close / position.entry - 1, target: position.kind === "ibs" ? last.high : undefined, stopLine: position.kind === "trend" ? m50 : undefined };
  });
  return { exits, keep, holding, entries: candidates.slice(0, room), skipped: candidates.slice(room) };
}

/** 알림 본문. prices는 OKX 현재가 { 종목: 가격 }. */
export function formatReport({ session, result, preset, prices = {}, demo = null, taken = 0 }) {
  const lines = [`${session} 미국장 마감 기준 · ${preset.name}(진입당 자산 ${preset.size * 100}%, 최대 ${preset.max}개)`];
  for (const x of result.exits) lines.push(`[매도] ${x.sym} ${STRATEGIES[x.kind].name} · ${x.why} · ${pct(x.ret)} (${x.day} 진입)`);
  for (const e of result.entries) {
    const now = prices[e.sym], gap = now ? ` · OKX 현재 ${fmt(now)} (${pct(now / e.price - 1)})` : "";
    const exit = e.kind === "ibs" ? `매도: 이후 종가가 ${fmt(e.target)}(오늘 고가) 위로 마감하면, 아니면 5거래일째 종가` : `손절: 종가가 50일선(지금 ${fmt(e.stopLine)}) 아래로 마감하면`;
    lines.push(`[매수] ${e.sym} ${STRATEGIES[e.kind].name} · 기준가 ${fmt(e.price)}${gap}\n  ${exit}`);
  }
  if (result.skipped.length) lines.push(`[자리 없음] ${result.skipped.map((e) => `${e.sym}(${STRATEGIES[e.kind].name})`).join(", ")}`);
  for (const h of result.holding) {
    const rule = h.kind === "ibs" ? `종가 ${h.target === undefined ? "-" : fmt(h.target)} 위면 매도 · ${h.held}/5일` : `50일선 ${h.stopLine == null ? "-" : fmt(h.stopLine)} 아래면 매도`;
    lines.push(`[보유] ${h.sym} ${STRATEGIES[h.kind].name} ${h.ret === undefined ? "" : pct(h.ret)} · ${rule}`);
  }
  // 2026년 OKX 호가 재생: 종가 대비 평균 +0.11% 비싸게 체결, 1만 USDT 주문은 27번 중 7번만 전량 체결.
  if (result.entries.length) lines.push("주문: OKX 최우선 매도호가 +0.05% 이내 지정가(IOC), 남으면 5분 뒤 같은 가격으로 한 번 더. 1만 USDT 이상은 나눠서.");
  if (!result.exits.length && !result.entries.length) lines.push("오늘은 새 매수·매도 신호가 없습니다.");
  lines.push(preset.coin ? `주식 자리 ${result.keep.length + result.entries.length}/${preset.max} (코인은 따로)` : `주식 보유 ${result.keep.length + result.entries.length} · 전체 자리 ${result.keep.length + result.entries.length + taken}/${preset.max} (코인 포함)`);
  if (demo) lines.push(...demo.lines, demo.equity === undefined ? "" : `모의 계좌 자산 ${demo.equity.toFixed(2)} USDT`);
  return lines.filter(Boolean).join("\n");
}

// ---------- 데이터 ----------
/** 야후 일봉 중 끝난 정규장 봉만 돌려준다. */
export async function loadDaily(sym, now = Date.now()) {
  const upstream = await fetch(`${YAHOO}/v8/finance/chart/${sym}?interval=1d&range=2y`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15_000) });
  if (!upstream.ok) throw new Error(`${sym} 일봉 HTTP ${upstream.status}`);
  const result = (await upstream.json()).chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error(`${sym} 일봉이 비었습니다`);
  const regular = result.meta?.currentTradingPeriod?.regular;
  const open = regular && now < regular.end * 1000 + AFTER_CLOSE ? regular.start : Infinity;
  return result.timestamp
    .map((time, i) => ({ time, high: quote.high[i], low: quote.low[i], close: quote.close[i] }))
    .filter((bar) => bar.time < open && [bar.high, bar.low, bar.close].every((v) => typeof v === "number" && v > 0));
}

async function loadAll(now) {
  const series = {}, failed = [];
  const queue = [...SYMBOLS];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let sym = queue.shift(); sym; sym = queue.shift()) {
      try {
        series[sym] = await loadDaily(sym, now);
      } catch {
        failed.push(sym);
      }
    }
  }));
  return { series, failed };
}

/** OKX 무기한 선물 현재가 { NVDA: 148.9, … }. 실패하면 빈 객체. */
async function okxPrices() {
  try {
    const upstream = await fetch(`${OKX}/api/v5/market/tickers?instType=SWAP`, { signal: AbortSignal.timeout(10_000) });
    const body = await upstream.json();
    const prices = {};
    for (const t of body.data ?? []) if (t.instId.endsWith("-USDT-SWAP")) prices[t.instId.slice(0, -10)] = Number(t.last);
    return prices;
  } catch {
    return {};
  }
}

// ---------- OKX 모의투자 ----------
export const okxSign = (secret, timestamp, method, path, body = "") => createHmac("sha256", secret).update(timestamp + method + path + body).digest("base64");
const instId = (sym) => `${sym}-USDT-SWAP`;

async function okx(credentials, method, path, body) {
  const timestamp = new Date().toISOString(), text = body ? JSON.stringify(body) : "";
  const upstream = await fetch(OKX + path, {
    method,
    headers: {
      "content-type": "application/json",
      "OK-ACCESS-KEY": credentials.key,
      "OK-ACCESS-SIGN": okxSign(credentials.secret, timestamp, method, path, text),
      "OK-ACCESS-TIMESTAMP": timestamp,
      "OK-ACCESS-PASSPHRASE": credentials.passphrase,
      "x-simulated-trading": "1", // 모의투자 전용. 지우면 실계좌로 주문이 나가므로 절대 바꾸지 않는다.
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
  return { equity: Number(balance?.totalEq ?? 0), posMode: config?.posMode ?? "net_mode" };
}

const decimals = (step) => (String(step).split(".")[1] ?? "").length;
const toStep = (value, step, round = Math.round) => (round(value / Number(step) + 1e-9) * Number(step)).toFixed(decimals(step));

async function instrument(sym) {
  const upstream = await fetch(`${OKX}/api/v5/public/instruments?instType=SWAP&instId=${instId(sym)}`, { signal: AbortSignal.timeout(10_000) });
  const spec = (await upstream.json()).data?.[0];
  if (!spec) throw new Error("OKX에 없는 종목입니다");
  return spec;
}

/**
 * 모의 계좌 주문 도우미. 격리 마진, 레버리지는 최대 노출만큼(기본 2배, 공격 4배)이라 포지션마다 증거금이 자산의 1/max 안팎이 된다.
 * open(): 진입(시장가 또는 지정가, 손절·익절을 같이 건다). close(): 우리가 연 수량만 줄이기 주문으로 정리하고 우리가 건 예약 주문을 지운다.
 */
async function demoTrader(credentials, preset) {
  const account = await demoAccount(credentials), lines = [];
  const hedge = account.posMode === "long_short_mode";
  const sideOf = (dir) => (hedge ? { posSide: dir > 0 ? "long" : "short" } : {});
  const lever = Math.max(1, Math.ceil(preset.size * preset.max));
  const tag = () => `cd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  async function open({ sym, dir, price, limit = null, tp = null, sl = null }) {
    const spec = await instrument(sym), lot = Number(spec.lotSz);
    const sz = Math.floor((account.equity * preset.size) / (price * Number(spec.ctVal)) / lot + 1e-9) * lot;
    if (!(sz >= Number(spec.minSz))) throw new Error(`수량 ${sz}이 최소 ${spec.minSz}보다 작습니다`);
    const text = sz.toFixed(decimals(spec.lotSz)), id = tag();
    await okx(credentials, "POST", "/api/v5/account/set-leverage", { instId: instId(sym), lever: String(Math.min(lever, Number(spec.lever) || lever)), mgnMode: "isolated", ...sideOf(dir) });
    const attach = sl || tp ? [{ attachAlgoClOrdId: id, ...(sl ? { slTriggerPx: toStep(sl, spec.tickSz), slOrdPx: "-1" } : {}), ...(tp ? { tpTriggerPx: toStep(tp, spec.tickSz), tpOrdPx: "-1" } : {}) }] : undefined;
    const [order] = await okx(credentials, "POST", "/api/v5/trade/order", {
      instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "buy" : "sell", ordType: limit ? "limit" : "market", sz: text,
      ...(limit ? { px: toStep(limit, spec.tickSz) } : {}), ...sideOf(dir), ...(attach ? { attachAlgoOrds: attach } : {}),
    });
    return { sz: text, ordId: order?.ordId, tag: id };
  }

  /** 고점(저점)에서 distance만큼 따라붙는 추적 손절. 거래소가 장중에 처리한다. */
  async function trail({ sym, dir, demo, distance, activate = null }) {
    const spec = await instrument(sym);
    await okx(credentials, "POST", "/api/v5/trade/order-algo", {
      instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "sell" : "buy", ordType: "move_order_stop", sz: demo.sz, reduceOnly: true,
      callbackSpread: toStep(distance, spec.tickSz), algoClOrdId: `${demo.tag}t`, ...(activate ? { activePx: toStep(activate, spec.tickSz) } : {}), ...sideOf(dir),
    });
  }

  async function forget({ sym, demo }) {
    if (!demo?.tag) return;
    for (const types of ["conditional,oco", "move_order_stop"]) {
      const list = await okx(credentials, "GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId(sym)}&ordType=${types}`).catch(() => []);
      const mine = list.filter((algo) => String(algo.algoClOrdId ?? "").startsWith(demo.tag)).map((algo) => ({ algoId: algo.algoId, instId: instId(sym) }));
      if (mine.length) await okx(credentials, "POST", "/api/v5/trade/cancel-algos", mine).catch(() => {});
    }
  }

  async function close({ sym, dir, demo }) {
    if (!demo?.sz) return;
    // 거래소의 손절·익절이 먼저 정리했으면 줄일 포지션이 없다는 오류가 나는데, 그건 이미 끝난 것이다.
    await okx(credentials, "POST", "/api/v5/trade/order", { instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "sell" : "buy", ordType: "market", sz: demo.sz, reduceOnly: true, ...sideOf(dir) }).catch(() => {});
    await forget({ sym, demo });
  }

  async function cancel({ sym, demo }) {
    if (demo?.ordId) await okx(credentials, "POST", "/api/v5/trade/cancel-order", { instId: instId(sym), ordId: demo.ordId }).catch(() => {});
  }

  /** 실패해도 다음 일을 계속하고 줄 하나로 남긴다. */
  async function attempt(label, work) {
    try {
      const value = await work();
      lines.push(`모의 ${label}`);
      return value;
    } catch (error) {
      lines.push(`모의 ${label} 실패: ${error.message}`);
      return null;
    }
  }

  return { equity: account.equity, lines, open, trail, close, cancel, attempt };
}

/** 주식: 매도 먼저, 그다음 매수. 진입한 수량은 entries[i].demo에 적어 둔다(청산 때 그만큼만 판다). */
export async function demoExecute(credentials, { exits, entries, preset, prices }) {
  const trader = await demoTrader(credentials, preset);
  for (const x of exits) if (x.demo?.sz) await trader.attempt(`매도 ${x.sym} ${x.demo.sz}계약`, () => trader.close({ sym: x.sym, dir: 1, demo: x.demo }));
  for (const e of entries) {
    const demo = await trader.attempt(`매수 ${e.sym}`, () => trader.open({ sym: e.sym, dir: 1, price: prices[e.sym] ?? e.price }));
    if (demo) e.demo = demo;
  }
  return { equity: trader.equity, lines: trader.lines };
}

/** 코인: 청산·취소 → ICT 롱 추적 손절 걸기 → 새 진입. 손절·익절·추적은 거래소에 걸어 두어 장중에 바로 처리되게 한다. */
async function demoCoins(credentials, result, preset) {
  const trader = await demoTrader(credentials, preset);
  for (const x of result.exits) {
    if (x.demo) await trader.attempt(`청산 ${x.sym}`, () => trader.close(x));
    if (x.added?.demo) await trader.attempt(`청산 ${x.sym} 불타기분`, () => trader.close({ ...x, demo: x.added.demo }));
  }
  for (const c of result.cancels) if (c.demo) await trader.attempt(`지정가 취소 ${c.sym}`, () => trader.cancel(c));
  for (const p of result.keep) {
    if (p.kind === "ictLong" && p.trailing && p.demo && !p.demo.trail) {
      if (await trader.attempt(`추적 손절 ${p.sym}`, () => trader.trail({ ...p, distance: 3 * p.atr }).then(() => true))) p.demo.trail = true;
    }
    // 불타기분: 시장가로 같은 크기를 더 사고, 손절은 지금 손절선, 추적 중이면 같은 폭으로 따로 건다.
    if (p.added && p.demo && !p.added.demo) {
      const demo = await trader.attempt(`불타기 ${p.sym}`, () => trader.open({ sym: p.sym, dir: p.dir, price: p.added.price, sl: p.stop }));
      if (demo) p.added.demo = demo;
    }
    const distance = p.kind === "lshape" ? 4 * p.atr : 3 * p.atr;
    if (p.added?.demo && !p.added.demo.trail && (p.kind === "lshape" || p.trailing)) {
      if (await trader.attempt(`추적 손절 ${p.sym} 불타기분`, () => trader.trail({ ...p, demo: p.added.demo, distance }).then(() => true))) p.added.demo.trail = true;
    }
  }
  for (const e of result.entries) {
    const label = `${e.limit ? "지정가 " : ""}${e.dir > 0 ? "매수" : "매도"} ${e.sym}`;
    const demo = await trader.attempt(label, () => trader.open({ sym: e.sym, dir: e.dir, price: e.entry, limit: e.limit ? e.entry : null, tp: e.tp, sl: e.stop }));
    if (!demo) continue;
    e.demo = demo;
    if (e.kind === "lshape") await trader.attempt(`추적 손절 ${e.sym}`, () => trader.trail({ sym: e.sym, dir: 1, demo, distance: 4 * e.atr }));
  }
  return { equity: trader.equity, lines: trader.lines };
}

// ---------- 예약 실행 ----------
const coinSlots = (state) => (state.coin?.positions?.length ?? 0) + (state.coin?.pending?.length ?? 0);

async function loadCoins(now) {
  const series = {}, failed = [];
  await Promise.all(ICT_COINS.map(async (sym) => {
    try {
      series[sym] = await loadCoin(sym, now);
    } catch {
      failed.push(sym);
    }
  }));
  return { series, failed };
}

/**
 * settings(): { enabled, preset, demoTrading, okx: {key, secret, passphrase} }
 * loadState()/saveState(state): { lastDay, lastRun, positions, history, lastReport, coin: { lastBar, positions, pending, lastReport } }
 * broadcast(title, body): 텔레그램·디스코드로 보낸다. notifyLocal(title, body): 기기 알림(없어도 됨).
 * 주식(미국장 마감 뒤 하루 한 번)과 코인(4시간봉 마감마다)은 같은 상태 파일을 쓰므로 한 줄로 차례차례 돌린다.
 */
export function createScreener({ settings, loadState, saveState, broadcast, notifyLocal }) {
  let queue = Promise.resolve();
  const serial = (work) => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };

  async function stocks({ manual }) {
    const config = await settings();
    const state = await loadState();
    const preset = PRESETS[config.preset] ?? PRESETS.balanced;
    const now = Date.now();
    const spy = await loadDaily("SPY", now);
    const session = dayOf(spy.at(-1).time);
    // 야후가 마지막 날 종가를 잠깐 비우면 하루 전 날짜가 나온다. 그때 거꾸로 가서 지난 신호로 사지 않도록 더 새로운 날만 처리한다.
    const fresh = !state.lastDay || session > state.lastDay;
    if (!fresh && !manual) return { fresh: false, session };
    // 처음 켰을 때는 지난 마감의 신호로 늦게 사지 않도록 날짜만 적고 다음 마감부터 알린다.
    if (!state.lastDay && !manual) {
      await saveState({ ...state, lastDay: session, lastRun: now, positions: [] });
      await broadcast("ChartDesk 스크리너", "켜졌습니다. 주식은 다음 미국장 마감 5분 뒤부터, 코인은 다음 4시간봉 마감부터 신호를 보냅니다.");
      return { fresh: true, session, started: true };
    }
    const taken = preset.coin ? 0 : coinSlots(state);
    const [{ series, failed }, prices] = await Promise.all([loadAll(now), okxPrices()]);
    const result = evaluate(series, state.positions ?? [], preset, session, taken);
    if (!fresh || !state.lastDay) return { fresh: false, session, preview: formatReport({ session, result, preset, prices, taken }), failed };

    let demo = null;
    if (config.demoTrading && config.okx?.key) {
      demo = await demoExecute(config.okx, { exits: result.exits, entries: result.entries, preset, prices }).catch((error) => ({ lines: [`모의투자 오류: ${error.message}`] }));
    }
    let report = formatReport({ session, result, preset, prices, demo, taken });
    if (failed.length) report += `\n일봉을 못 받은 종목: ${failed.join(", ")}`;
    const positions = [...result.keep, ...result.entries.map((e) => ({ sym: e.sym, kind: e.kind, day: e.day, lastDay: e.day, entry: e.price, held: 0, ...(e.demo ? { demo: e.demo } : {}) }))];
    const history = [...(state.history ?? []), ...result.exits.map(({ sym, kind, day, lastDay, entry, exit, ret, why }) => ({ sym, kind, day, exitDay: lastDay, entry, exit, ret, why }))].slice(-300);
    await saveState({ ...state, lastDay: session, lastRun: now, positions, history, lastReport: report });
    const title = `ChartDesk 주식선물 신호 · 매수 ${result.entries.length} 매도 ${result.exits.length}`;
    const sent = await broadcast(title, report);
    if (result.entries.length || result.exits.length) notifyLocal?.(title, [...result.entries.map((e) => `매수 ${e.sym}`), ...result.exits.map((x) => `매도 ${x.sym}`)].join(" · "));
    return { fresh: true, session, report, sent };
  }

  async function coins({ manual }) {
    const now = Date.now();
    // 바이낸스가 봉을 마감하도록 1분 기다린 뒤의 마지막 끝난 4시간봉(시작 시각).
    const lastBar = Math.floor((now / 1000 - 60) / BAR) * BAR - BAR;
    const config = await settings();
    const state = await loadState();
    const book = state.coin ?? {};
    const fresh = book.lastBar !== lastBar;
    if (!fresh && !manual) return { fresh: false, lastBar };
    if (!book.lastBar && !manual) {
      await saveState({ ...state, coin: { lastBar, positions: [], pending: [] } });
      return { fresh: true, lastBar, started: true };
    }
    const preset = PRESETS[config.preset] ?? PRESETS.balanced;
    const { series, failed } = await loadCoins(now);
    if (!series.BTC) throw new Error("BTC 4시간봉을 받지 못했습니다");
    const shared = !preset.coin, coinPreset = preset.coin ? { ...preset, ...preset.coin } : preset;
    const result = evaluateCoins(series, book, coinPreset.max, shared ? state.positions?.length ?? 0 : 0, coinPreset.pyramid ?? 0);
    const used = () => (shared ? state.positions?.length ?? 0 : 0) + result.keep.length + result.keep.filter((p) => p.added).length + result.waiting.length + result.entries.length;
    if (!fresh || !book.lastBar) return { fresh: false, lastBar, preview: formatCoinReport(result, used(), preset), failed };

    let demo = null;
    if (config.demoTrading && config.okx?.key) demo = await demoCoins(config.okx, result, coinPreset).catch((error) => ({ lines: [`모의투자 오류: ${error.message}`] }));
    const opened = result.entries.map((e) => openFromEntry(e, result.last));
    const coin = {
      lastBar: result.last,
      positions: [...result.keep, ...opened.filter((p) => p.cancel === undefined)],
      pending: [...result.waiting, ...opened.filter((p) => p.cancel !== undefined)],
    };
    let report = formatCoinReport(result, used(), preset);
    if (demo) report += `\n${[...demo.lines, demo.equity === undefined ? "" : `모의 계좌 자산 ${demo.equity.toFixed(2)} USDT`].filter(Boolean).join("\n")}`;
    if (failed.length) report += `\n4시간봉을 못 받은 코인: ${failed.join(", ")}`;
    coin.lastReport = report;
    const history = [...(state.history ?? []), ...result.exits.map((x) => ({ sym: x.sym, kind: x.kind, coin: true, day: new Date(x.opened * 1000).toISOString(), exitDay: new Date(x.lastBar * 1000).toISOString(), entry: x.entry, exit: x.exit, ret: x.ret, ...(x.added ? { addRet: x.addRet } : {}), why: x.why }))].slice(-300);
    await saveState({ ...state, coin, history });
    // 4시간마다 오므로 새 일이 있을 때만 알린다.
    const happened = result.exits.length + result.fills.length + result.cancels.length + result.entries.length;
    if (!happened) return { fresh: true, lastBar, report };
    const title = `ChartDesk 코인 신호 · 진입 ${result.entries.length} 청산 ${result.exits.length}`;
    const sent = await broadcast(title, report);
    notifyLocal?.(title, [...result.entries.map((e) => `${e.dir > 0 ? "롱" : "숏"} ${e.sym}`), ...result.exits.map((x) => `청산 ${x.sym}`)].join(" · ") || "체결·취소 소식");
    return { fresh: true, lastBar, report, sent };
  }

  // 장중 감시: 마감 때 세운 계획 가격에 닿으면 다음 마감을 기다리지 않고 1분 안에 알린다. 불타기는 바로 산다.
  async function watch() {
    const state = await loadState();
    const book = state.coin;
    const syms = [...new Set([...(book?.positions ?? []), ...(book?.pending ?? [])].map((p) => p.sym))];
    if (!book?.lastBar || !syms.length) return;
    const config = await settings();
    const preset = PRESETS[config.preset] ?? PRESETS.balanced, coinPreset = preset.coin ? { ...preset, ...preset.coin } : preset;
    const minutes = {};
    for (const sym of syms) minutes[sym] = (await loadMinutes(sym).catch(() => [])).filter((m) => m.time >= book.lastBar + BAR);
    const free = coinPreset.max - (preset.coin ? 0 : state.positions?.length ?? 0) - book.positions.length - book.positions.filter((p) => p.added).length - (book.pending?.length ?? 0);
    const { alerts, adds } = watchCoins(book, minutes, { pyramid: coinPreset.pyramid ?? 0, free });
    if (!alerts.length) return;
    let lines = alerts;
    if (adds.length && config.demoTrading && config.okx?.key) {
      const demo = await demoCoins(config.okx, { exits: [], cancels: [], keep: adds, entries: [] }, coinPreset).catch((error) => ({ lines: [`모의투자 오류: ${error.message}`] }));
      lines = [...alerts, ...demo.lines];
    }
    await saveState({ ...state, coin: book });
    const title = `ChartDesk 코인 가격 도달 · ${alerts.length}건`;
    await broadcast(title, lines.join("\n"));
    notifyLocal?.(title, alerts.join(" · "));
  }

  /** manual: 지금 확인. 이미 처리한 봉이면 상태와 주문은 그대로 두고 미리보기만 돌려준다. */
  const run = ({ manual = false } = {}) => serial(async () => ({ stocks: await stocks({ manual }), coins: await coins({ manual }) }));

  let lastStockCheck = 0;
  async function tick() {
    try {
      if (!(await settings()).enabled) return;
      await serial(() => coins({ manual: false }));
      await serial(watch);
      // 야후는 5분에 한 번만 묻는다.
      if (Date.now() - lastStockCheck >= 5 * 60_000) {
        lastStockCheck = Date.now();
        await serial(() => stocks({ manual: false }));
      }
    } catch (error) {
      console.error("스크리너:", error?.message ?? error);
    }
  }

  function start() {
    setTimeout(tick, 30_000).unref?.();
    setInterval(tick, 60_000).unref?.();
  }

  return { run, tick, start };
}
