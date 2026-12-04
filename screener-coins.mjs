// 코인 4시간봉 스크리너. 백테스트의 "우리 전략" 규칙(과매도·ㄴ자는 장세 무관, 꼬리는 BTC 혼조, ICT 숏은 자기 상승 추세, ICT 롱은 BTC 상승)을
// 백테스트와 같은 바이낸스 4시간봉으로 계산한다. 불단왕 타점은 앱의 public/indicators.js를 그대로 읽어 쓴다(고치지 않는다).
// 4시간봉이 끝날 때마다 한 번: 보유 포지션을 그 사이 봉으로 정리(익절·손절·추적 손절·보유 한도), 지정가 대기를 체결·취소, 새 신호를 낸다.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

export const COINS = ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "LINK"];
// ICT 롱은 처음 보는 알트 12종에서도 두 구간(2020-22, 2022-12~) 모두 수익이라 이 종목들까지 넓힌다.
export const ICT_COINS = [...COINS, "AVAX", "DOT", "LTC", "TRX", "BCH", "NEAR", "ATOM", "UNI", "FIL", "ETC", "XLM", "AAVE"];
export const BAR = 4 * 3600;
// trade: false는 처음 보는 2020-06~2022-11 구간에서 손실이라 자리를 쓰지 않고 참고 알림만 보낸다.
export const COIN_RULES = {
  oversold: { name: "과매도 반등", dir: 1, tp: 3, sl: 3, hold: 96, trade: false },
  lshape: { name: "ㄴ자", dir: 1, sl: 4, trail: 4, hold: 300, trade: true },
  tail: { name: "꼬리", dir: 1, tp: 3, sl: 3, hold: 96, trade: false },
  ictLong: { name: "ICT 롱", dir: 1, trail: 3, hold: 96, wait: 12, trade: true },
  ictShort: { name: "ICT 숏", dir: -1, rr: 3, hold: 96, wait: 12, trade: false },
};
const BINANCE = process.env.CHARTDESK_BINANCE_BASE ?? "https://fapi.binance.com";

let indicators = null;
function bulldanMarks(bars) {
  if (!indicators) {
    const context = vm.createContext({ window: {} });
    vm.runInContext(readFileSync(fileURLToPath(new URL("./public/indicators.js", import.meta.url)), "utf8"), context);
    indicators = context.window.ChartDeskIndicators;
  }
  return indicators.byId.get("bulldan").calc(indicators.source(bars), {}).$signalMarks.filter((mark) => mark.reason);
}

const sma = (values, n) => {
  const out = [];
  let sum = 0;
  values.forEach((value, i) => {
    sum += value;
    if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  });
  return out;
};
export function atrOf(bars, n = 14) {
  const out = [];
  let atr = null;
  bars.forEach((bar, i) => {
    const prev = bars[i - 1];
    const tr = prev ? Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close)) : bar.high - bar.low;
    atr = atr === null ? tr : (atr * (n - 1) + tr) / n;
    out.push(atr);
  });
  return out;
}
/** 상승: 50선>200선이고 종가>200선, 하락: 반대, 나머지 혼조. */
export function trendOf(bars) {
  const closes = bars.map((bar) => bar.close), m50 = sma(closes, 50).at(-1), m200 = sma(closes, 200).at(-1), close = closes.at(-1);
  if (m200 === null) return null;
  return m50 > m200 && close > m200 ? "상승" : m50 < m200 && close < m200 ? "하락" : "혼조";
}

/** ICT 2022 모델(유동성 스윕 → 12봉 안 구조 돌파 + FVG → OTE 70.5% 되돌림 지정가). 백테스트 lib.cjs의 ictSignals와 같다. */
export function ictSignals(bars, atr) {
  const L = 3, out = [], lows = [], highs = [];
  let sweepUp = null, sweepDn = null;
  for (let i = 2 * L; i < bars.length; i++) {
    const p = i - L;
    let isLow = true, isHigh = true;
    for (let k = p - L; k <= p + L; k++) {
      if (bars[k].low < bars[p].low) isLow = false;
      if (bars[k].high > bars[p].high) isHigh = false;
    }
    if (isLow) lows.push([p, bars[p].low]);
    if (isHigh) highs.push([p, bars[p].high]);
    const lastLow = lows.findLast(([j]) => i - j <= 60), lastHigh = highs.findLast(([j]) => i - j <= 60);
    if (lastLow && bars[i].low < lastLow[1] && bars[i].close > lastLow[1]) sweepUp = { i, low: bars[i].low, ref: lastHigh?.[1] ?? null };
    if (lastHigh && bars[i].high > lastHigh[1] && bars[i].close < lastHigh[1]) sweepDn = { i, high: bars[i].high, ref: lastLow?.[1] ?? null };
    if (sweepUp && i - sweepUp.i > 12) sweepUp = null;
    if (sweepDn && i - sweepDn.i > 12) sweepDn = null;
    for (const [sweep, d] of [[sweepUp, 1], [sweepDn, -1]]) {
      if (!sweep || sweep.ref === null || i === sweep.i) continue;
      const broke = d > 0 ? bars[i].close > sweep.ref && bars[i - 1].close <= sweep.ref : bars[i].close < sweep.ref && bars[i - 1].close >= sweep.ref;
      if (!broke) continue;
      let fvg = false;
      for (let k = i; k >= Math.max(sweep.i + 2, 2) && !fvg; k--) fvg = d > 0 ? bars[k - 2].high < bars[k].low : bars[k - 2].low > bars[k].high;
      if (d > 0) sweepUp = null;
      else sweepDn = null;
      if (!fvg) continue;
      const seg = bars.slice(sweep.i, i + 1), ext = d > 0 ? Math.max(...seg.map((x) => x.high)) : Math.min(...seg.map((x) => x.low));
      const origin = d > 0 ? sweep.low : sweep.high, leg = Math.abs(ext - origin);
      out.push({ i, dir: d, entry: ext - d * 0.705 * leg, stop: origin - d * 0.1 * atr[i], cancel: ext + d * 0.5 * leg });
    }
  }
  return out;
}

/** 포지션 하나를 봉 하나로 갱신. 청산이면 { exit, why }를 돌려준다. first: 지정가가 체결된 봉(손절만 본다). */
function step(position, bar, atr, first = false) {
  const rule = COIN_RULES[position.kind], d = position.dir;
  if (d > 0 ? bar.low <= position.stop : bar.high >= position.stop) return { exit: position.stop, why: position.trailing ? "추적 손절" : "손절" };
  if (!first && position.tp && (d > 0 ? bar.high >= position.tp : bar.low <= position.tp)) return { exit: position.tp, why: "익절" };
  if (!first && rule.trail) {
    position.best = Math.max(position.best, bar.high);
    // ㄴ자는 처음부터, ICT 롱은 +1R을 넘은 뒤부터 고점에서 trail ATR 아래로 손절선을 올린다.
    if (position.kind === "lshape" || position.best - position.entry >= position.risk) {
      const next = position.best - rule.trail * atr;
      if (next > position.stop) position.stop = next;
      position.trailing = true;
    }
  }
  return null;
}

/**
 * 끝난 4시간봉으로 코인 포지션·대기 주문을 정리하고 새 신호를 낸다(입출력 없음).
 * series: { BTC: [{time, open, high, low, close, volume}] } 오래된 순(끝난 봉만). book: { lastBar, positions, pending }
 * max: 전체 자리 수, taken: 주식이 쓰는 자리(자리는 주식과 같이 쓴다).
 * pyramid: 불타기 ATR 배수(0이면 안 함). 롱이 진입가 + pyramid×ATR에 닿으면 같은 크기로 한 번 더 사고, 청산은 원래 포지션과 같이 한다.
 * 2020-06~2026-12 백테스트(bt/more.cjs)에서 1~3 ATR 모두 수익을 올렸고, 추가분도 자리 하나를 쓴다.
 */
export function evaluateCoins(series, book, max, taken = 0, pyramid = 0) {
  const exits = [], keep = [], fills = [], cancels = [], adds = [];
  const doubled = (list) => list.filter((p) => p.added).length;
  let free = max - taken - (book.positions?.length ?? 0) - (book.pending?.length ?? 0) - doubled(book.positions ?? []);
  const indexAfter = (bars, time) => bars.findIndex((bar) => bar.time > time);
  const atrs = Object.fromEntries(Object.entries(series).map(([sym, bars]) => [sym, atrOf(bars)]));

  const run = (position, bars, from) => {
    const atr = atrs[position.sym];
    for (let k = from; k < bars.length; k++) {
      position.held++;
      position.lastBar = bars[k].time;
      const hit = step(position, bars[k], atr[k]);
      if (hit) return { ...position, ...hit };
      if (position.held >= COIN_RULES[position.kind].hold) return { ...position, exit: bars[k].close, why: `${position.held}봉 보유 한도` };
      const level = position.entry + pyramid * position.atr;
      if (pyramid && position.dir > 0 && !position.added && free > 0 && bars[k].high >= level) {
        position.added = { price: Math.max(level, bars[k].open), time: bars[k].time };
        free--;
        adds.push(position);
      }
    }
    return null;
  };
  const close = (position, done) => exits.push({ ...done, ret: position.dir * (done.exit / position.entry - 1), ...(done.added ? { addRet: done.exit / done.added.price - 1 } : {}) });

  for (const original of book.positions ?? []) {
    const position = { ...original }, bars = series[position.sym], from = bars ? indexAfter(bars, position.lastBar) : -1;
    const done = from >= 0 ? run(position, bars, from) : null;
    if (done) close(position, done);
    else keep.push(position);
  }

  // 지정가 대기: 너무 멀리 가면 취소, 닿으면 체결(시가가 더 유리하면 시가), wait봉 지나면 취소.
  const waiting = [];
  for (const original of book.pending ?? []) {
    const order = { ...original }, bars = series[order.sym], from = bars ? indexAfter(bars, order.lastBar) : -1;
    let settled = from < 0;
    if (settled) waiting.push(order);
    for (let k = from; !settled && k < bars.length; k++) {
      const bar = bars[k], d = order.dir;
      order.waited++;
      order.lastBar = bar.time;
      if (d > 0 ? bar.high >= order.cancel : bar.low <= order.cancel) {
        cancels.push({ ...order, why: "진입 전에 너무 멀리 감" });
        settled = true;
      } else if (d > 0 ? bar.low <= order.entry : bar.high >= order.entry) {
        settled = true;
        const entry = d > 0 ? Math.min(order.entry, bar.open) : Math.max(order.entry, bar.open), risk = Math.abs(entry - order.stop);
        if (!(risk > 0) || (d > 0 ? entry <= order.stop : entry >= order.stop)) {
          cancels.push({ ...order, why: "체결가가 손절선 너머" });
          break;
        }
        const position = { sym: order.sym, kind: order.kind, dir: d, entry, stop: order.stop, risk, best: entry, held: 0, lastBar: bar.time, opened: bar.time, atr: order.atr, demo: order.demo };
        if (order.kind === "ictShort") position.tp = entry - COIN_RULES.ictShort.rr * risk;
        fills.push(position);
        const hit = step(position, bar, atrs[order.sym][k], true);
        const done = hit ? { ...position, ...hit } : run(position, bars, k + 1);
        if (done) close(position, done);
        else keep.push(position);
      } else if (order.waited >= COIN_RULES[order.kind].wait) {
        cancels.push({ ...order, why: `${order.waited}봉 안에 안 닿음` });
        settled = true;
      }
    }
    if (!settled) waiting.push(order);
  }

  // 새 신호(마지막 끝난 봉).
  const btc = series.BTC, btcTrend = btc ? trendOf(btc) : null, last = btc?.at(-1)?.time;
  const candidates = [];
  const busy = (sym, kind, dir) => [...keep, ...waiting].some((p) => p.sym === sym && (p.kind === kind || p.dir !== dir)) || exits.some((p) => p.sym === sym && p.kind === kind && p.lastBar === last);
  for (const sym of ICT_COINS) {
    const bars = series[sym];
    if (!bars || bars.length < 300 || bars.at(-1).time !== last) continue;
    const i = bars.length - 1, atr = atrs[sym][i], close = bars[i].close, own = trendOf(bars);
    const marks = COINS.includes(sym) ? bulldanMarks(bars).filter((mark) => mark.i === i).map((mark) => mark.text) : [];
    const add = (kind, extra) => !busy(sym, kind, COIN_RULES[kind].dir) && candidates.push({ sym, kind, dir: COIN_RULES[kind].dir, atr, ...extra });
    if (marks.includes("과매도") || marks.includes("과매도2")) add("oversold", { entry: close, tp: close + 3 * atr, stop: close - 3 * atr });
    if (marks.includes("ㄴ자")) add("lshape", { entry: close, stop: close - 4 * atr });
    if (marks.includes("꼬리") && btcTrend === "혼조") add("tail", { entry: close, tp: close + 3 * atr, stop: close - 3 * atr });
    for (const signal of ictSignals(bars, atrs[sym]).filter((s) => s.i === i)) {
      if (signal.dir > 0 && btcTrend === "상승") add("ictLong", { entry: signal.entry, stop: signal.stop, cancel: signal.cancel, limit: true });
      if (signal.dir < 0 && own === "상승") add("ictShort", { entry: signal.entry, stop: signal.stop, cancel: signal.cancel, limit: true, tp: signal.entry - 3 * Math.abs(signal.entry - signal.stop) });
    }
  }
  const entries = [], skipped = [], notices = [], room = max - taken - keep.length - waiting.length - doubled(keep);
  for (const c of candidates) {
    if (!COIN_RULES[c.kind].trade) { notices.push(c); continue; }
    // 같은 봉에서 같은 코인에 반대 방향이 겹치면 먼저 나온 것만(넷 모드에서 서로 상쇄되지 않게).
    if (entries.some((e) => e.sym === c.sym && e.dir !== c.dir)) continue;
    (entries.length < room ? entries : skipped).push(c);
  }
  return { exits, keep, fills, cancels, waiting, entries, skipped, notices, btcTrend, last, adds: adds.filter((p) => keep.includes(p)) };
}

/** 새로 열 포지션/대기 주문으로 바꾼다(체결 정보 demo는 주문 뒤에 붙는다). */
export function openFromEntry(entry, time) {
  if (entry.limit) return { sym: entry.sym, kind: entry.kind, dir: entry.dir, entry: entry.entry, stop: entry.stop, cancel: entry.cancel, atr: entry.atr, waited: 0, lastBar: time, placed: time, demo: entry.demo };
  return { sym: entry.sym, kind: entry.kind, dir: entry.dir, entry: entry.entry, stop: entry.stop, tp: entry.tp, risk: entry.entry - entry.stop, best: entry.entry, held: 0, lastBar: time, opened: time, atr: entry.atr, demo: entry.demo };
}

const fmt = (value) => (value >= 100 ? value.toFixed(2) : value >= 1 ? value.toFixed(4) : value.toPrecision(4));
const pct = (value) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;
const at = (time) => new Date(time * 1000 + 9 * 3600_000).toISOString().slice(5, 16).replace("T", " ");

export function formatCoinReport(result, used, preset) {
  const pyramid = preset.coin?.pyramid ?? 0, addAt = (p) => (pyramid && p.dir > 0 ? ` · ${fmt(p.entry + pyramid * p.atr)}(+${pyramid} ATR) 닿으면 불타기` : "");
  const lines = [`코인 4시간봉 ${at(result.last + BAR)} 마감(한국 시간) · BTC ${result.btcTrend ?? "-"}`];
  for (const x of result.exits) lines.push(`[청산] ${x.sym} ${COIN_RULES[x.kind].name} · ${x.why} ${fmt(x.exit)} · ${pct(x.ret)}${x.added ? ` · 불타기분 ${pct(x.addRet)}` : ""}`);
  for (const a of result.adds ?? []) lines.push(`[불타기] ${a.sym} ${COIN_RULES[a.kind].name} · ${fmt(a.added.price)}에서 같은 크기 추가 매수 · 손절·청산은 기존 포지션과 같이`);
  for (const f of result.fills) lines.push(`[체결] ${f.sym} ${COIN_RULES[f.kind].name} · ${fmt(f.entry)}`);
  for (const c of result.cancels) lines.push(`[취소] ${c.sym} ${COIN_RULES[c.kind].name} 지정가 · ${c.why}`);
  for (const e of result.entries) {
    const rule = COIN_RULES[e.kind];
    if (e.kind === "lshape") lines.push(`[매수] ${e.sym} ㄴ자 · 기준가 ${fmt(e.entry)} · 손절 ${fmt(e.stop)}, 이후 고점에서 ${fmt(4 * e.atr)}(4 ATR) 아래로 추적 손절 · 최대 50일${addAt(e)}`);
    else if (e.kind === "ictLong") lines.push(`[지정가 매수] ${e.sym} ICT 롱 · ${fmt(e.entry)}(OTE) · 손절 ${fmt(e.stop)} · +1R(${fmt(2 * e.entry - e.stop)}) 넘으면 ${fmt(3 * e.atr)}(3 ATR) 추적 손절 · 2일 안에 안 닿거나 ${fmt(e.cancel)} 넘으면 취소${addAt(e)}`);
    else if (e.kind === "ictShort") lines.push(`[지정가 매도] ${e.sym} ICT 숏 · ${fmt(e.entry)}(OTE) · 손절 ${fmt(e.stop)} · 익절 ${fmt(e.tp)}(3R) · 2일 안에 안 닿거나 ${fmt(e.cancel)} 아래면 취소`);
    else lines.push(`[매수] ${e.sym} ${rule.name} · 기준가 ${fmt(e.entry)} · 익절 ${fmt(e.tp)} · 손절 ${fmt(e.stop)} (각 3 ATR) · 최대 16일`);
  }
  for (const n of result.notices ?? []) lines.push(`[참고·자동매매 안 함] ${n.sym} ${COIN_RULES[n.kind].name} ${n.dir > 0 ? "롱" : "숏"} · 기준가 ${fmt(n.entry)} · 손절 ${fmt(n.stop)}${n.tp ? ` · 익절 ${fmt(n.tp)}` : ""} (2020~22년 검증에서 손실)`);
  if (result.skipped.length) lines.push(`[자리 없음] ${result.skipped.map((e) => `${e.sym}(${COIN_RULES[e.kind].name})`).join(", ")}`);
  for (const p of result.keep) lines.push(`[보유] ${p.sym} ${COIN_RULES[p.kind].name} ${p.dir > 0 ? "롱" : "숏"} · 진입 ${fmt(p.entry)}${p.added ? `(+불타기 ${fmt(p.added.price)})` : ""} · 손절 ${fmt(p.stop)}${p.tp ? ` · 익절 ${fmt(p.tp)}` : ""}${p.added ? "" : addAt(p)}`);
  for (const w of result.waiting) lines.push(`[대기] ${w.sym} ${COIN_RULES[w.kind].name} 지정가 ${fmt(w.entry)} · ${w.waited}/12봉`);
  lines.push(preset.coin ? `코인 자리 ${used}/${preset.coin.max}` : `자리 ${used}/${preset.max} (주식 포함)`);
  return lines.join("\n");
}

/**
 * 장중 감시: 4시간봉 마감 때 세운 계획 가격(지정가·손절·익절·불타기)에 최근 1분봉이 닿았는지 본다. 같은 가격은 한 번만 알린다.
 * 불타기는 닿는 즉시 added를 적어 마감 처리(evaluateCoins)가 다시 추가하지 않게 한다. 백테스트도 닿은 가격에 산다고 봤다.
 * minutes: { SOL: [{time, high, low, close}] }, free: 불타기에 쓸 수 있는 남은 자리.
 */
export function watchCoins(book, minutes, { pyramid = 0, free = 0 } = {}) {
  const alerts = [], adds = [];
  const touched = (sym, test) => (minutes[sym] ?? []).find(test);
  for (const o of book.pending ?? []) {
    if (o.seen?.fill) continue;
    if (touched(o.sym, (m) => (o.dir > 0 ? m.low <= o.entry : m.high >= o.entry))) {
      o.seen = { ...o.seen, fill: true };
      alerts.push(`[지정가 도달] ${o.sym} ${COIN_RULES[o.kind].name} ${fmt(o.entry)} · 손절 ${fmt(o.stop)}`);
    }
  }
  for (const p of book.positions ?? []) {
    const d = p.dir;
    if (p.seen?.stop !== p.stop && touched(p.sym, (m) => (d > 0 ? m.low <= p.stop : m.high >= p.stop))) {
      p.seen = { ...p.seen, stop: p.stop };
      alerts.push(`[${p.trailing ? "추적 손절" : "손절"}가 도달] ${p.sym} ${COIN_RULES[p.kind].name} ${fmt(p.stop)} · 진입 ${fmt(p.entry)}`);
      continue;
    }
    if (p.tp && !p.seen?.tp && touched(p.sym, (m) => (d > 0 ? m.high >= p.tp : m.low <= p.tp))) {
      p.seen = { ...p.seen, tp: true };
      alerts.push(`[익절가 도달] ${p.sym} ${COIN_RULES[p.kind].name} ${fmt(p.tp)}`);
    }
    const level = p.entry + pyramid * p.atr, hit = pyramid && d > 0 && !p.added && free > 0 && touched(p.sym, (m) => m.high >= level);
    if (hit) {
      p.added = { price: level, time: hit.time };
      free--;
      adds.push(p);
      alerts.push(`[불타기] ${p.sym} ${COIN_RULES[p.kind].name} · ${fmt(level)}(+${pyramid} ATR) 도달, 같은 크기 추가 매수 · 손절 ${fmt(p.stop)}`);
    }
  }
  return { alerts, adds };
}

/** 최근 1분봉 3개(진행 중인 봉 포함). 장중 감시용. */
export async function loadMinutes(sym) {
  const upstream = await fetch(`${BINANCE}/fapi/v1/klines?symbol=${sym}USDT&interval=1m&limit=3`, { signal: AbortSignal.timeout(10_000) });
  if (!upstream.ok) throw new Error(`${sym} 1분봉 HTTP ${upstream.status}`);
  return (await upstream.json()).map((k) => ({ time: Math.floor(k[0] / 1000), high: +k[2], low: +k[3], close: +k[4] }));
}

/** 바이낸스 4시간봉 1000개 중 끝난 봉만. */
export async function loadCoin(sym, now = Date.now()) {
  const upstream = await fetch(`${BINANCE}/fapi/v1/klines?symbol=${sym}USDT&interval=4h&limit=1000`, { signal: AbortSignal.timeout(15_000) });
  if (!upstream.ok) throw new Error(`${sym} 4시간봉 HTTP ${upstream.status}`);
  return (await upstream.json())
    .filter((k) => k[6] < now)
    .map((k) => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
}
