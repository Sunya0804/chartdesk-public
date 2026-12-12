// 코인 4시간봉 스크리너. 백테스트의 "우리 전략" 규칙(과매도·ㄴ자는 장세 무관, 꼬리는 BTC 혼조, ICT 숏은 자기 상승 추세, ICT 롱은 BTC 상승)을
// 백테스트와 같은 바이낸스 4시간봉으로 계산한다. 불단왕 타점은 앱의 public/indicators.js를 그대로 읽어 쓴다(고치지 않는다).
// 4시간봉이 끝날 때마다 한 번: 보유 포지션을 그 사이 봉으로 정리(익절·손절·추적 손절·보유 한도), 지정가 대기를 체결·취소, 새 신호를 낸다.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { fmtPrice, signalChartSvg } from "../signal-chart.mjs";

export const COINS = ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "LINK"];
// ICT 롱은 처음 보는 알트 12종에서도 두 구간(2020-22, 2022-12~) 모두 수익이라 이 종목들까지 넓힌다.
export const ICT_COINS = [...COINS, "AVAX", "DOT", "LTC", "TRX", "BCH", "NEAR", "ATOM", "UNI", "FIL", "ETC", "XLM", "AAVE"];
export const BAR = 4 * 3600;
// trade: false는 처음 보는 2020-06~2022-11 구간에서 손실이라 자리를 쓰지 않고 참고 알림만 보낸다.
export const COIN_RULES = {
  oversold: { name: "과매도 반등", dir: 1, tp: 3, sl: 3, hold: 96, trade: false },
  // limitTp: 알림에 적는 절반 익절 지정가(손절폭 R의 배수). 자동 규칙은 추적 손절이다.
  // 전량 고정 익절은 추적보다 나빴고, 절반만 걸면 거의 같았다(univ-coin/run.cjs: ICT 5R +1.77/+0.99% vs 추적 +2.15/+1.37%, ㄴ자 2R +1.63/+0.80% vs +1.53/+1.15%).
  lshape: { name: "ㄴ자", dir: 1, sl: 4, trail: 4, hold: 300, trade: true, limitTp: 2 },
  tail: { name: "꼬리", dir: 1, tp: 3, sl: 3, hold: 96, trade: false },
  ictLong: { name: "ICT 롱", dir: 1, trail: 3, hold: 96, wait: 12, trade: true, limitTp: 5 },
  ictShort: { name: "ICT 숏", dir: -1, rr: 3, hold: 96, wait: 12, trade: false },
};
const BINANCE = process.env.CHARTDESK_BINANCE_BASE ?? "https://fapi.binance.com";

let indicators = null;
function bulldanMarks(bars) {
  if (!indicators) {
    const context = vm.createContext({ window: {} });
    // 불단은 개인 지표라 공통 지표 다음에 개인 지표 파일을 같은 곳에서 이어 읽는다.
    for (const file of ["../public/indicators.js", "../public/personal/indicators.js"]) vm.runInContext(readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8"), context);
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
 * ladder: 불타기 { n: 최대 횟수, step: 간격(진입 ATR 배수), move: 추가 뒤 손절 올림 } (null이면 안 함).
 * 롱이 진입가 + k×step×ATR(k = 1…n)에 닿으면 같은 크기로 더 사고, 청산은 원래 포지션과 같이 한다. 추가분도 자리 하나를 쓴다.
 * move면 k번째 추가 뒤 손절을 직전 단계 가격으로 올린다(1번째 → 진입가, 2번째 → 1번째 추가가 …). 올린 바닥은 floor에 적는다.
 * 백테스트: 수익형 +2 ATR 1회(bt/more.cjs), 공격형 1.5 ATR×3 사다리(bt/wonyo-pyramid/run1m.cjs, 1분 경로 연 115%/MDD 39).
 * orders: 거래소에 실제로 걸린 지정가의 상태(Map ordId → { state: "live"|"filled"|"canceled", px: 평균 체결가 }).
 * 상태가 있는 대기 주문은 바이낸스 봉이 닿았는지가 아니라 거래소 체결을 따른다(없으면 예전처럼 봉으로만 본다).
 */
export function evaluateCoins(series, book, max, taken = 0, ladder = null, orders = null) {
  const exits = [], keep = [], fills = [], cancels = [], adds = [];
  const doubled = (list) => list.reduce((sum, p) => sum + (p.adds?.length ?? 0), 0);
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
      for (let level = nextLevel(position, ladder); level !== null && free > 0 && bars[k].high >= level; level = nextLevel(position, ladder)) {
        addLeg(position, ladder, Math.max(level, bars[k].open), bars[k].time);
        free--;
        if (!adds.includes(position)) adds.push(position);
      }
    }
    return null;
  };
  const close = (position, done) => exits.push({ ...done, ret: position.dir * (done.exit / position.entry - 1), ...addRetOf(done, done.exit) });

  for (const original of book.positions ?? []) {
    const position = { ...original, ...(original.adds ? { adds: [...original.adds] } : {}) }, bars = series[position.sym], from = bars ? indexAfter(bars, position.lastBar) : -1;
    const done = from >= 0 ? run(position, bars, from) : null;
    if (done) close(position, done);
    else keep.push(position);
  }

  // 지정가 대기: 너무 멀리 가면 취소, 닿으면 체결(시가가 더 유리하면 시가), wait봉 지나면 취소.
  const waiting = [];
  for (const original of book.pending ?? []) {
    const order = { ...original }, bars = series[order.sym], from = bars ? indexAfter(bars, order.lastBar) : -1;
    const ex = orders?.get(order.demo?.ordId) ?? null, filled = ex?.state === "filled";
    if (ex?.state === "canceled") {
      cancels.push({ ...order, demo: undefined, why: "거래소에서 취소됨" }); // 이미 없는 주문이라 다시 취소하지 않게 주문 정보를 뗀다
      continue;
    }
    let settled = from < 0;
    if (settled) waiting.push(order);
    for (let k = from; !settled && k < bars.length; k++) {
      const bar = bars[k], d = order.dir, touched = d > 0 ? bar.low <= order.entry : bar.high >= order.entry;
      order.waited++;
      order.lastBar = bar.time;
      if (!filled && (d > 0 ? bar.high >= order.cancel : bar.low <= order.cancel)) {
        cancels.push({ ...order, why: "진입 전에 너무 멀리 감" });
        settled = true;
      } else if (ex ? filled && (touched || k === bars.length - 1) : touched) { // 거래소가 체결했는데 봉이 안 닿았으면 마지막 봉에 체결로 적는다
        settled = true;
        const entry = (filled && ex.px) || (d > 0 ? Math.min(order.entry, bar.open) : Math.max(order.entry, bar.open)), risk = Math.abs(entry - order.stop);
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
      } else if (!filled && order.waited >= COIN_RULES[order.kind].wait) {
        cancels.push({ ...order, why: `${order.waited}봉 안에 안 닿음` });
        settled = true;
      }
    }
    if (!settled) waiting.push(order);
  }

  // 새 신호(마지막 끝난 봉).
  const btc = series.BTC, btcTrend = btc ? trendOf(btc) : null, last = btc?.at(-1)?.time;
  const candidates = [];
  // hedge: 하락장 BTC 숏을 들고 있으면(또는 이번 봉에 연다면) BTC 롱은 내지 않는다(넷 모드에서 서로 상쇄되지 않게).
  const busy = (sym, kind, dir) => (book.hedge && sym === "BTC" && dir > 0) || [...keep, ...waiting].some((p) => p.sym === sym && (p.kind === kind || p.dir !== dir)) || exits.some((p) => p.sym === sym && p.kind === kind && p.lastBar === last);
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

/** 다음 불타기 가격(더 살 수 없으면 null). */
export function nextLevel(p, ladder) {
  const n = p.adds?.length ?? 0;
  return ladder && p.dir > 0 && n < ladder.n ? p.entry + (n + 1) * ladder.step * p.atr : null;
}
/** 불타기 한 번을 적고, move면 손절 바닥(floor)을 직전 단계 가격으로 올린다. */
export function addLeg(p, ladder, price, time) {
  p.adds = [...(p.adds ?? []), { price, time }];
  if (!ladder.move) return;
  const floor = p.adds.length === 1 ? p.entry : p.adds.at(-2).price;
  p.floor = Math.max(p.floor ?? -Infinity, floor);
  if (floor > p.stop) p.stop = floor;
}
/** 청산 기록용 불타기분 평균 수익률. */
export const addRetOf = (p, exit) => (p.adds?.length ? { addRet: p.adds.reduce((sum, a) => sum + exit / a.price - 1, 0) / p.adds.length } : {});
/** 예전 장부의 단일 불타기(added)를 사다리 목록(adds)으로 옮긴다. 그 자리에서 고친다. */
export function migrateAdds(book) {
  for (const p of book?.positions ?? []) {
    if (p.added) (p.adds = [p.added]), delete p.added;
  }
  return book;
}
/** 실주문이 걸린 다리들(원 포지션 + 불타기분). */
export const legsOf = (p) => [p.demo, ...(p.adds ?? []).map((a) => a.demo)].filter(Boolean);

/** 새로 열 포지션/대기 주문으로 바꾼다(체결 정보 demo는 주문 뒤에 붙는다). */
export function openFromEntry(entry, time) {
  if (entry.limit) return { sym: entry.sym, kind: entry.kind, dir: entry.dir, entry: entry.entry, stop: entry.stop, cancel: entry.cancel, atr: entry.atr, waited: 0, lastBar: time, placed: time, demo: entry.demo };
  return { sym: entry.sym, kind: entry.kind, dir: entry.dir, entry: entry.entry, stop: entry.stop, tp: entry.tp, risk: entry.entry - entry.stop, best: entry.entry, held: 0, lastBar: time, opened: time, atr: entry.atr, demo: entry.demo };
}

const fmt = (value) => (value >= 1000 ? value.toLocaleString("en-US", { maximumFractionDigits: 1 }) : value >= 100 ? value.toFixed(2) : value >= 1 ? value.toFixed(4) : value.toPrecision(4));
const pct = (value) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;
const at = (time) => new Date(time * 1000 + 9 * 3600_000).toISOString().slice(5, 16).replace("T", " ");
export const usdt = (value) => value.toLocaleString("en-US", { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2 });
const qty = (value) => (value >= 100 ? Math.round(value).toLocaleString("en-US") : String(Number(value.toPrecision(3))));
/**
 * 실계좌(읽기 전용 키)를 연결했을 때 진입 1건 금액. account: { equity, available, positions }, share: 진입당 자산 비율.
 * 금액은 포지션 크기(명목)라 레버리지를 쓰면 증거금은 이보다 작다. 자산을 모르면 null(알림은 예전 그대로).
 */
export function amountLine(account, share, price, sym) {
  if (!(account?.equity > 0)) return null;
  const amount = account.equity * share;
  return `💵 넣을 금액: ${usdt(amount)} USDT (총자산 ${usdt(account.equity)}의 ${Math.round(share * 100)}%) · 수량 ≈ ${qty(amount / price)} ${sym}`;
}

// 보유 기간·절반 익절 도달률은 2020-06~2026-12 백테스트(chartdesk-quant/claude/bt/holding.cjs) 결과다.
const TYPICAL = {
  ictLong: { hold: "보통 1일 · 90%는 5일 안에 끝남", tpOdds: "5번 중 1번꼴" },
  lshape: { hold: "보통 4일 · 90%는 10일 안에 끝남", tpOdds: "5번 중 1번꼴" },
};

/** 매수 신호 한 건: 살 때 → 손절 → 팔 때(거래소 트레일링 스탑 값) → 선택 절반 익절 → 보통 보유 기간. */
export function entryBlock(e, ladder = null, account = null, share = 0, auto = false) {
  const rule = COIN_RULES[e.kind], r = Math.abs(e.entry - e.stop), down = `${fmt(e.stop)} (${pct(-r / e.entry)})`;
  if (!rule.limitTp) return `🟢 매수 · ${e.sym} ${rule.name}\n💰 살 때: ${fmt(e.entry)}\n🛑 손절: ${down}${e.tp ? `\n📈 익절: ${fmt(e.tp)}` : ""}`;
  const tp = e.entry + rule.limitTp * r, money = amountLine(account, share, e.entry, e.sym);
  const lines = e.kind === "ictLong"
    ? [`🟢 지정가 매수 · ${e.sym} ICT 롱`,
      `💰 살 때: 지정가 ${fmt(e.entry)}`,
      `   ⌛ 2일 안에 안 닿거나 ${fmt(e.cancel)} 넘으면 주문 취소`,
      money,
      `🛑 손절: ${down}`,
      `📈 팔 때: ${fmt(e.entry + r)}(+1R) 넘은 뒤 고점에서 ${fmt(3 * e.atr)} 내려오면`,
      `   ↳ 거래소 트레일링 스탑: 활성가 ${fmt(e.entry + r)} · 되돌림 ${fmt(3 * e.atr)}`]
    : [`🟢 매수 · ${e.sym} ㄴ자`,
      `💰 살 때: 지금 ${fmt(e.entry)} 근처 (지정가 ${fmt(e.entry * 1.005)}까지)`,
      money,
      `🛑 손절: ${down} · 값이 오르면 손절선도 따라 올라감`,
      `📈 팔 때: 고점에서 ${fmt(4 * e.atr)} 내려오면`,
      `   ↳ 거래소 트레일링 스탑: 되돌림 ${fmt(4 * e.atr)} (이것 하나로 손절까지 됨)`];
  // auto: 자동매매가 주문을 걸어 주므로 손으로 걸 주문 안내(트레일링 스탑 값·선택 익절)는 뺀다.
  if (auto) lines.splice(0, lines.length, ...lines.filter((line) => !line?.startsWith("   ↳ 거래소 트레일링")));
  else lines.push(`🎯 (선택) 절반만 익절 지정가 ${fmt(tp)} (${pct(rule.limitTp * r / e.entry)}) · 닿는 건 ${TYPICAL[e.kind].tpOdds}`);
  const each = money ? ` (${usdt(account.equity * share)} USDT)` : "";
  if (ladder?.n === 1) lines.push(`➕ 불타기: ${fmt(e.entry + ladder.step * e.atr)}(+${ladder.step} ATR) 닿으면 같은 크기 한 번 더${each}`);
  else if (ladder) lines.push(`➕ 불타기: ${Array.from({ length: ladder.n }, (_, k) => fmt(e.entry + (k + 1) * ladder.step * e.atr)).join(" · ")}(+${ladder.step} ATR 간격) 닿을 때마다 같은 크기 더${each}${ladder.move ? " · 살 때마다 손절을 직전 단계로 올림" : ""}`);
  lines.push(`🕒 보유: ${TYPICAL[e.kind].hold}`);
  return lines.filter(Boolean).join("\n");
}

/** 매수 신호 차트(SVG). 시나리오 봉 수는 보유 기간 백테스트의 중앙값(ICT 1~2일, ㄴ자 4일) 근처로 잡는다. */
export function coinChartSvg(e, bars) {
  const rule = COIN_RULES[e.kind], r = Math.abs(e.entry - e.stop), tp = e.entry + (rule.limitTp ?? 2) * r;
  const levels = [
    { price: e.stop, to: e.entry, label: "손절", color: "#ef5350" },
    { price: tp, to: e.entry, label: "절반 익절", color: "#4f8ff7" },
  ];
  let paths, subtitle;
  if (e.kind === "ictLong") {
    levels.push({ price: e.entry, label: "매수 지정가", color: "#26a69a" }, { price: e.entry + r, label: "트레일링 활성", color: "#f0b429", dash: true }, { price: e.cancel, label: "넘으면 취소", color: "#6b7489", dash: true });
    paths = [{ color: "#4f8ff7", label: "익절 (5번 중 1번꼴)", points: [[2, e.entry], [6, e.entry + r], [14, tp]] }, { color: "#ef5350", label: "손절", points: [[2, e.entry], [5, e.stop]] }];
    subtitle = `지정가 ${fmtPrice(e.entry)}에 사서 · ${fmtPrice(e.entry + r)} 넘으면 고점에서 ${fmtPrice(3 * e.atr)} 되돌림에 매도 · 보통 1일 보유`;
  } else {
    levels.push({ price: e.entry, to: e.entry * 1.005, label: "매수 가격대", color: "#26a69a" });
    paths = [{ color: "#4f8ff7", label: "익절 (5번 중 1번꼴)", points: [[10, e.entry + (tp - e.entry) * 0.5], [24, tp]] }, { color: "#ef5350", label: "손절", points: [[4, e.entry - r * 0.4], [8, e.stop]] }];
    subtitle = `지금 ${fmtPrice(e.entry)} 근처에 사서 · 고점에서 ${fmtPrice(4 * e.atr)} 되돌림에 매도 · 보통 4일 보유`;
  }
  return signalChartSvg({ title: `🟢 ${e.sym} ${rule.name} · 4시간봉`, subtitle, note: "점선은 백테스트 평균으로 그린 예상 경로일 뿐 가격 예측이 아닙니다.", bars, levels, paths });
}

/** 불타기 차트(SVG, 4시간봉): 첫 진입가, 지금까지 산 단계, 올라간 손절, 다음 불타기 가격. */
export function ladderChartSvg(p, bars, ladder) {
  const n = p.adds.length, next = nextLevel(p, ladder);
  const levels = [
    { price: p.entry, label: "첫 진입", color: "#26a69a" },
    ...p.adds.map((a, k) => ({ price: a.price, label: `불타기 ${k + 1}`, color: "#4f8ff7" })),
    { price: p.stop, label: "손절", color: "#ef5350" },
  ];
  if (next !== null) levels.push({ price: next, label: "다음 불타기", color: "#f0b429", dash: true });
  if (p.tp) levels.push({ price: p.tp, label: "절반 익절", color: "#9aa3b5", dash: true });
  const subtitle = `첫 진입 ${fmtPrice(p.entry)} → 불타기 ${p.adds.map((a) => fmtPrice(a.price)).join(" · ")} · 손절 ${fmtPrice(p.stop)}${next === null ? " · 단계 끝" : ` · 다음 ${fmtPrice(next)}`}`;
  return signalChartSvg({ title: `➕ ${p.sym} ${COIN_RULES[p.kind].name} 불타기 ${n}번째 · 4시간봉`, subtitle, note: "같은 크기로 더 샀습니다. 손절선 아래로 내려오면 전부 정리됩니다.", bars, levels, ahead: 6 });
}

export function formatCoinReport(result, used, preset, account = null, auto = false) {
  const share = preset.coin?.size ?? preset.size, extra = account?.equity > 0 ? ` (${usdt(account.equity * share)} USDT)` : "";
  const ladder = preset.coin?.ladder ?? null, addAt = (p) => (nextLevel(p, ladder) === null ? "" : ` · ${fmt(nextLevel(p, ladder))} 닿으면 불타기`);
  const head = [`📊 코인 4시간봉 ${at(result.last + BAR)} 마감 · BTC ${result.btcTrend ?? "-"}`];
  for (const x of result.exits) head.push(`🔴 청산 · ${x.sym} ${COIN_RULES[x.kind].name} · ${x.why} ${fmt(x.exit)} · ${pct(x.ret)}${x.adds?.length ? ` · 불타기분 ${x.adds.length}번 평균 ${pct(x.addRet)}` : ""}`);
  for (const a of result.adds ?? []) head.push(`➕ 불타기 · ${a.sym} ${COIN_RULES[a.kind].name} · ${fmt(a.adds.at(-1).price)}에서 같은 크기 추가(${a.adds.length}번째)${extra} · 손절 ${fmt(a.stop)}`);
  for (const f of result.fills) head.push(`✅ 체결 · ${f.sym} ${COIN_RULES[f.kind].name} · ${fmt(f.entry)}`);
  for (const c of result.cancels) head.push(`❎ 취소 · ${c.sym} ${COIN_RULES[c.kind].name} 지정가 · ${c.why}`);
  const blocks = [head.join("\n"), ...result.entries.map((e) => entryBlock(e, ladder, account, share, auto))];
  const tail = [];
  for (const n of result.notices ?? []) tail.push(`ℹ️ 참고(자동매매 안 함) · ${n.sym} ${COIN_RULES[n.kind].name} ${n.dir > 0 ? "롱" : "숏"} · 기준가 ${fmt(n.entry)} · 손절 ${fmt(n.stop)}${n.tp ? ` · 익절 ${fmt(n.tp)}` : ""} (검증에서 손실)`);
  if (result.skipped.length) tail.push(`⏸ 자리 없음: ${result.skipped.map((e) => `${e.sym}(${COIN_RULES[e.kind].name})`).join(", ")}`);
  for (const p of result.keep) tail.push(`📦 보유 · ${p.sym} ${COIN_RULES[p.kind].name} · 진입 ${fmt(p.entry)}${p.adds?.length ? `(+불타기 ${p.adds.map((a) => fmt(a.price)).join("·")})` : ""} · 손절 ${fmt(p.stop)}${p.tp ? ` · 익절 ${fmt(p.tp)}` : ""}${addAt(p)}`);
  for (const w of result.waiting) tail.push(`⏳ 대기 · ${w.sym} ${COIN_RULES[w.kind].name} 지정가 ${fmt(w.entry)} · ${w.waited}/12봉`);
  tail.push(preset.coin ? `🪑 코인 자리 ${used}/${preset.coin.max}` : `🪑 자리 ${used}/${preset.max} (주식 포함)`);
  if (account) {
    tail.push(`💼 내 계좌: 총 ${usdt(account.equity)} USDT · 주문 가능 ${usdt(account.available)} USDT`);
    for (const p of account.positions) tail.push(`   · ${p.instId} ${p.pos}계약 · 평단 ${fmt(p.avgPx)} · 미실현 ${p.upl >= 0 ? "+" : ""}${usdt(p.upl)} USDT · ${p.lever}배`);
    if (!account.positions.length) tail.push("   · 열린 OKX 포지션 없음");
  }
  blocks.push(tail.join("\n"));
  return blocks.join("\n\n");
}

/**
 * 장중 감시: 4시간봉 마감 때 세운 계획 가격(지정가·손절·익절·불타기)에 최근 1분봉이 닿았는지 본다. 같은 가격은 한 번만 알린다.
 * 실계좌·모의 주문이 걸린 포지션(demo)의 지정가·손절·익절 도달은 알리지 않는다(거래소 체결 알림과 겹친다). 불타기는 그대로 알린다.
 * 불타기는 닿는 즉시 adds에 적어 마감 처리(evaluateCoins)가 다시 추가하지 않게 한다. 백테스트도 닿은 가격에 산다고 봤다.
 * minutes: { SOL: [{time, high, low, close}] }, free: 불타기에 쓸 수 있는 남은 자리.
 */
export function watchCoins(book, minutes, { ladder = null, free = 0 } = {}) {
  const alerts = [], adds = [];
  const touched = (sym, test) => (minutes[sym] ?? []).find(test);
  for (const o of book.pending ?? []) {
    if (o.seen?.fill || o.demo) continue; // 거래소에 주문이 걸린 건(o.demo) 체결 알림(fills)이 알린다
    if (touched(o.sym, (m) => (o.dir > 0 ? m.low <= o.entry : m.high >= o.entry))) {
      o.seen = { ...o.seen, fill: true };
      alerts.push(`🔔 지정가 도달 · ${o.sym} ${COIN_RULES[o.kind].name} ${fmt(o.entry)} · 손절 ${fmt(o.stop)}`);
    }
  }
  for (const p of book.positions ?? []) {
    const d = p.dir;
    if (p.seen?.stop !== p.stop && touched(p.sym, (m) => (d > 0 ? m.low <= p.stop : m.high >= p.stop))) {
      p.seen = { ...p.seen, stop: p.stop };
      if (!p.demo) alerts.push(`🛑 ${p.trailing ? "추적 손절" : "손절"}가 도달 · ${p.sym} ${COIN_RULES[p.kind].name} ${fmt(p.stop)} · 진입 ${fmt(p.entry)}`);
      continue;
    }
    if (p.tp && !p.seen?.tp && touched(p.sym, (m) => (d > 0 ? m.high >= p.tp : m.low <= p.tp))) {
      p.seen = { ...p.seen, tp: true };
      if (!p.demo) alerts.push(`🎯 익절가 도달 · ${p.sym} ${COIN_RULES[p.kind].name} ${fmt(p.tp)}`);
    }
    for (let level = nextLevel(p, ladder), hit; level !== null && free > 0 && (hit = touched(p.sym, (m) => m.high >= level)); level = nextLevel(p, ladder)) {
      addLeg(p, ladder, level, hit.time);
      free--;
      if (!adds.includes(p)) adds.push(p);
      alerts.push(`➕ 불타기 · ${p.sym} ${COIN_RULES[p.kind].name} · ${fmt(level)}(+${p.adds.length * ladder.step} ATR) 도달, 같은 크기 추가 매수(${p.adds.length}번째) · 손절 ${fmt(p.stop)}`);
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

/** 바이낸스 4시간봉 limit개(최대 1500) 중 끝난 봉만. */
export async function loadCoin(sym, now = Date.now(), limit = 1000) {
  const upstream = await fetch(`${BINANCE}/fapi/v1/klines?symbol=${sym}USDT&interval=4h&limit=${limit}`, { signal: AbortSignal.timeout(15_000) });
  if (!upstream.ok) throw new Error(`${sym} 4시간봉 HTTP ${upstream.status}`);
  return (await upstream.json())
    .filter((k) => k[6] < now)
    .map((k) => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
}
