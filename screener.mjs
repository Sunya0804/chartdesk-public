// 주식선물 스크리너. 백테스트에서 고른 두 전략(IBS 눌림, 50일선 추세)을 OKX에 상장된 미국 주식 무기한 선물 24종에 매일 적용한다.
// 신호는 백테스트와 같은 미국 정규장 일봉(야후)으로 계산하고, 현재가 확인과 모의 주문은 OKX로 한다.
// 주문은 OKX로 한다. 모의 키 요청에는 항상 모의투자 머리말(x-simulated-trading: 1)을 붙인다. 실계좌 주문은 사용자가 켠
// '읽기+거래' 키(출금 권한 있으면 거절)로만, 원 전략 비중(노출 배수 설정으로 줄일 수 있음)과 안전장치(LIVE_LIMITS) 안에서 한다. 이체·출금 주소는 부르지 않는다.
// 안드로이드 앱(android/.../Screener.java)이 같은 규칙을 Java로 옮겨 쓴다. 규칙을 바꾸면 둘 다 고친다.
import { createHmac } from "node:crypto";
import { fmtPrice, signalChartSvg } from "./signal-chart.mjs";
import { closedPositions, createWeekly } from "./screener-weekly.mjs";
import { BAR, COINS, COIN_RULES, ICT_COINS, addRetOf, amountLine, atrOf, coinChartSvg, ladderChartSvg, evaluateCoins, formatCoinReport, legsOf, loadCoin, loadMinutes, migrateAdds, openFromEntry, watchCoins } from "./screener-coins.mjs";

export const SECTORS = {
  반도체: ["NVDA", "AMD", "AVGO", "TSM", "MU", "QCOM", "INTC", "AMAT", "LRCX", "ASML"],
  빅테크: ["AAPL", "MSFT", "GOOGL", "META", "AMZN", "ORCL", "NFLX", "CRM", "ADBE"],
  고변동성장: ["TSLA", "PLTR", "COIN", "MSTR", "HOOD"],
};
export const STRATEGIES = {
  // typical: 2020-06~ 백테스트 보유 기간(chartdesk-quant/claude/bt/holding-stocks.cjs).
  // limitAtr: 사자마자 걸어 둘 매도 지정가 = 신호일 고가 + limitAtr×ATR. 고가 그대로(+0)는 건당 +0.59→+0.30%로 나빴고 +1 ATR은 +0.51%(univ-stock/out.txt).
  // maxLever: 손절이 없어 거래소 레버리지를 2배까지만 쓴다. 4배면 약 −24%에서 청산되는데 2020-06~ 2,657건 중 1건(MU 2026-10)이 거기까지 빠졌다. 비중은 같아 수익은 그대로.
  // emergencyStop: 진입가 −25% 비상 손절을 거래소에 같이 건다. 백테스트 2,657건 중 MAE −25% 이하 1건 · 2배 격리 청산선 약 −48%보다 안쪽.
  ibs: { name: "IBS 눌림", sectors: ["반도체", "빅테크"], maxHold: 5, limitAtr: 1, maxLever: 2, emergencyStop: 0.25, typical: "보통 3거래일 · 길어야 5거래일" },
  // 고정 익절(+2~+10 ATR, +10~+50%)은 모두 50일선 청산보다 나빠 걸지 않는다.
  trend: { name: "50일선 추세", sectors: ["반도체", "고변동성장"], maxHold: 300, typical: "보통 4거래일(대부분 금방 손절) · 4번 중 1번은 15거래일 넘게, 10번 중 1번은 50거래일 넘게" },
};
// 자동매매 스타일. size: 진입마다 자산의 몇 배(명목), max: 동시에 들 수 있는 포지션 수.
// coin이 있으면 코인은 자리를 따로 쓴다(주식과 코인 상관이 낮아 나눠 담는 편이 낙폭이 작았다). note는 화면 안내 문구.
// coin.ladder: 코인 불타기 { n 횟수, step ATR 간격, move 추가 뒤 손절 올림 }(screener-coins.mjs evaluateCoins).
// vix(B): 전날 VIX 종가가 above를 넘으면 그날 주식 진입 비중을 mult배로(bt/regime/vix.cjs, 28·2배).
// hedge(C): BTC가 일봉 200일선 아래이고 그 선이 20일 전보다 낮으면 자산의 size만큼 BTC 숏(bt/wonyo-short/r5.cjs).
// breaker: '원 전략 그대로'일 때의 낙폭 차단 한도(없으면 BREAKER_LIMITS.full). 숫자는 bt/combined/combo.cjs 1분 경로 2020-06~2026-12.
const VIX_RULE = { above: 28, mult: 2 }, HEDGE_RULE = { size: 0.2 };
export const PRESETS = {
  balanced: { name: "추천(주식 40·코인 60)", size: 0.1, max: 8, coin: { size: 0.3, max: 8 }, note: "백테스트(2020-06~2026-12, 매일 평가) 연 62%, 최대 낙폭 −32%. 주식 진입 10%·코인 진입 30%, 최대 노출 320%" },
  pyramid: { name: "수익형(추천+불타기)", size: 0.1, max: 8, coin: { size: 0.3, max: 8, ladder: { n: 1, step: 2, move: false } }, note: "추천과 같고, 코인이 진입가+2 ATR에 닿으면 같은 크기로 한 번 더 산다. 백테스트 연 89%, 최대 낙폭 −41%. 최대 노출은 추천과 같은 320%" },
  steady: { name: "안정형(추천+VIX+하락장 숏)", size: 0.1, max: 8, vix: VIX_RULE, hedge: HEDGE_RULE, coin: { size: 0.3, max: 8 }, note: "추천에 두 가지를 더함: 전날 VIX가 28을 넘으면 주식 진입 10→20%, BTC가 내리는 200일선 아래면 BTC 숏 20%. 백테스트 연 77%, 최대 낙폭 −33%. 나쁜 가정을 겹친 스트레스 테스트에서도 추천보다 나았다" },
  attack: { name: "공격형(불타기 사다리+VIX+하락장 숏)", size: 0.1, max: 8, vix: VIX_RULE, hedge: HEDGE_RULE, coin: { size: 0.3, max: 8, ladder: { n: 3, step: 1.5, move: true } }, breaker: 0.5, note: "안정형에 코인 불타기 사다리를 더함: 진입가+1.5·3·4.5 ATR에서 같은 크기로 더 사고, 살 때마다 손절을 직전 단계로 올린다. 백테스트 연 135%, 최대 낙폭 −39%(최근 1년 연 121%). 나쁜 가정을 겹친 스트레스 테스트에서 크게 잃을 확률 40%. 낙폭 차단 −50%" },
  basic: { name: "기본", size: 0.25, max: 8, note: "주식·코인이 자리 8개를 같이 씀. 주식만 매일 평가 시 최대 낙폭 −52%" },
  aggressive: { name: "옛 공격(주식 몰빵)", size: 0.5, max: 8, note: "주식만 매일 평가 시 최대 낙폭 −82%. 권하지 않음" },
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
const fmt = (value) => (value >= 1000 ? value.toLocaleString("en-US", { maximumFractionDigits: 1 }) : value >= 100 ? value.toFixed(2) : value.toPrecision(4));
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
        if (closes[i] > m200[i] && ibs !== null && ibs < 0.2) candidates.push({ sym, kind, day: session, price: bar.close, ibs, target: bar.high, atr: atrOf(bars).at(-1) });
      } else if (m50[i] > m200[i] && closes[i] > m50[i] && closes[i - 1] <= m50[i - 1]) {
        candidates.push({ sym, kind, day: session, price: bar.close, stopLine: m50[i], atr: atrOf(bars).at(-1) });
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

// ---------- 하락장 숏(C) · VIX 확대(B) ----------
// 하락장 숏: BTC 4시간 종가 < 1200봉 평균(일봉 200일선)이고 그 평균이 120봉(20일) 전보다 낮으면 BTC 숏, 풀리면 정리. 4시간봉 마감마다 본다.
// 백테스트에는 손절이 없다. 거래소엔 2배 격리(청산선 약 +48%)에 +40% 비상 손절만 건다(2022-11 저점 뒤 200일선 회복까지 약 +29%).
export const HEDGE = { sym: "BTC", name: "하락장 숏", ma: 1200, slope: 120, bars: 1500, lever: 2, emergencyStop: 0.4 };
/** 끝난 BTC 4시간봉으로 하락장 숏 조건. 봉이 모자라면 null. */
export function hedgeWant(bars) {
  if (!bars || bars.length < HEDGE.ma + HEDGE.slope) return null;
  const ma = sma(bars.map((bar) => bar.close), HEDGE.ma), i = bars.length - 1;
  return { want: ma[i] < ma[i - HEDGE.slope] && bars[i].close < ma[i], close: bars[i].close, ma: ma[i], time: bars[i].time };
}
/** 하락장 숏 차트(SVG): BTC 4시간봉을 일봉으로 묶어 최근 120일 + 200일선(4시간봉 SMA1200을 그날 마지막 봉에서 읽음) + 진입가·비상 손절. */
export function hedgeChartSvg(open, bars, closing = null) {
  const ma = sma(bars.map((bar) => bar.close), HEDGE.ma), days = [], line = [];
  bars.forEach((bar, i) => {
    const day = Math.floor(bar.time / 86_400), d = days.at(-1);
    if (d?.day === day) Object.assign(d, { high: Math.max(d.high, bar.high), low: Math.min(d.low, bar.low), close: bar.close });
    else days.push({ day, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
    line[days.length - 1] = ma[i] ?? null;
  });
  const levels = [{ price: open.entry, label: "숏 진입", color: "#ef5350" }, { price: ma.at(-1), label: "200일선", color: "#f0b429", dash: true }];
  if (!closing) levels.push({ price: open.entry * (1 + HEDGE.emergencyStop), label: "비상 손절", color: "#9aa3b5", dash: true });
  const subtitle = closing
    ? `정리 ${fmtPrice(closing.exit)} · ${closing.why}`
    : `BTC가 200일선 아래이고 200일선이 20일 전보다 낮음 → 자산의 일부로 BTC 숏 · 조건이 끝나면 정리`;
  return signalChartSvg({ title: `🐻 BTC ${HEDGE.name}${closing ? " 정리" : ""} · 일봉`, subtitle, note: "노란 선이 200일선입니다. 숏은 BTC가 내려야 이익입니다.", bars: days, levels, lines: [{ color: "#f0b429", values: line }], show: 120, ahead: 4 });
}
/** 신호일(session) 전 거래일의 VIX 종가(백테스트와 같은 '전날 종가'). 없으면 null. */
export const vixBefore = (bars, session) => bars.filter((bar) => dayOf(bar.time) < session).at(-1)?.close ?? null;

/** 주식 매수 신호 차트(SVG, 일봉). 시나리오 날짜 수는 보유 기간 백테스트 중앙값(IBS 3일, 추세 4일·길면 15일+) 근처. */
export function stockChartSvg(e, bars) {
  const levels = [{ price: e.price, to: e.price * 1.003, label: "매수 가격대", color: "#26a69a" }];
  let paths, subtitle, ahead;
  if (e.kind === "ibs") {
    const limit = e.target + STRATEGIES.ibs.limitAtr * e.atr;
    levels.push({ price: limit, to: e.price, label: "매도 지정가", color: "#4f8ff7" }, { price: e.target, label: "오늘 고가", color: "#f0b429", dash: true });
    paths = [{ color: "#4f8ff7", label: "매도 지정가 도달", points: [[1, e.target], [2, limit]] }, { color: "#9aa3b5", label: "5일째 정리", points: [[2, e.price * 0.99], [5, e.price]] }];
    subtitle = `${fmtPrice(e.price)}에 사서 · 매도 지정가 ${fmtPrice(limit)} · 안 닿으면 5거래일째 정리 · 손절 없음`;
    ahead = 14;
  } else {
    const stop = e.stopLine * 0.98;
    levels.push({ price: stop, to: e.price, label: "손절", color: "#ef5350" }, { price: e.stopLine, label: "50일선", color: "#f0b429", dash: true });
    paths = [{ color: "#4f8ff7", label: "추세 지속 (4번 중 1번꼴 15일+)", points: [[5, e.price + e.atr], [15, e.price + 3 * e.atr]] }, { color: "#ef5350", label: "손절", points: [[2, e.price], [4, stop]] }];
    subtitle = `${fmtPrice(e.price)}에 사서 · 종가가 50일선 아래면 매도(걸어 둘 손절 ${fmtPrice(stop)}) · 익절 지정가 없음`;
    ahead = 20;
  }
  return signalChartSvg({ title: `🟢 ${e.sym} ${STRATEGIES[e.kind].name} · 일봉`, subtitle, note: "점선은 백테스트 평균으로 그린 예상 경로일 뿐 가격 예측이 아닙니다.", bars, levels, paths, ahead });
}

/** 알림 본문. prices는 OKX 현재가 { 종목: 가격 }. */
/** auto: 자동매매가 켜져 있다. 손으로 걸 주문 안내와 '신호 없음' 줄을 뺀다(결론 줄은 verdict가 맨 위에 붙인다). */
export function formatReport({ session, result, preset, prices = {}, demo = null, taken = 0, account = null, auto = false }) {
  const head = [`📊 ${session} 미국장 마감 · ${preset.name} · 진입당 자산 ${preset.size * 100}%`];
  for (const x of result.exits) head.push(`🔴 매도 · ${x.sym} ${STRATEGIES[x.kind].name} · ${x.why} · ${pct(x.ret)} (${x.day} 진입)`);
  if (!auto && !result.exits.length && !result.entries.length) head.push("💤 오늘은 새 매수·매도 신호가 없습니다.");
  const blocks = [head.join("\n")];
  for (const e of result.entries) {
    const now = prices[e.sym], gap = now ? ` · OKX 지금 ${fmt(now)} (${pct(now / e.price - 1)})` : "";
    const lines = [`🟢 매수 · ${e.sym} ${STRATEGIES[e.kind].name}`, `💰 살 때: 지정가 ${fmt(e.price)} (${fmt(e.price * 1.003)}까지)${gap}`, amountLine(account, preset.size, now ?? e.price, e.sym)].filter(Boolean);
    if (e.kind === "ibs") {
      const limit = e.target + STRATEGIES.ibs.limitAtr * e.atr;
      lines.push(
        `📈 팔 때: 지정가 ${fmt(limit)} (${pct(limit / e.price - 1)}, 오늘 고가+1 ATR)${auto ? "" : " · 사자마자 걸어 두기"}`,
        `   ↳ 그 전에 종가가 ${fmt(e.target)}(오늘 고가) 위로 마감하면 매도 알림이 옵니다`,
        "⌛ 둘 다 아니면: 5거래일째 종가에 정리",
        "🛑 손절: 없음 (짧게 들고 기간으로 정리)",
        `🕒 보유: ${STRATEGIES.ibs.typical}`,
      );
    } else {
      lines.push(
        `🛑 손절: 종가가 50일선(지금 ${fmt(e.stopLine)}) 아래로 마감하면`,
        auto ? `   ↳ 거래소 손절 ${fmt(e.stopLine * 0.98)} (50일선 −2%) · 50일선이 오르면 자동으로 올림` : `   ↳ 걸어 둘 손절 ${fmt(e.stopLine * 0.98)} (50일선 −2%) · 50일선이 오르면 같이 올리기`,
        "📈 팔 때: 익절 지정가 없음 · 추세가 이어지는 동안 들고, 위 손절로만 나옵니다",
        `🕒 보유: ${STRATEGIES.trend.typical}`,
      );
    }
    blocks.push(lines.join("\n"));
  }
  const tail = [];
  if (result.skipped.length) tail.push(`⏸ 자리 없음: ${result.skipped.map((e) => `${e.sym}(${STRATEGIES[e.kind].name})`).join(", ")}`);
  for (const h of result.holding) {
    const rule = h.kind === "ibs" ? `종가 ${h.target === undefined ? "-" : fmt(h.target)} 위면 매도 · ${h.held}/5일` : `50일선 ${h.stopLine == null ? "-" : fmt(h.stopLine)} 아래면 매도`;
    tail.push(`📦 보유 · ${h.sym} ${STRATEGIES[h.kind].name} ${h.ret === undefined ? "" : pct(h.ret)} · ${rule}`);
  }
  tail.push(preset.coin ? `🪑 주식 자리 ${result.keep.length + result.entries.length}/${preset.max} (코인은 따로)` : `🪑 주식 보유 ${result.keep.length + result.entries.length} · 전체 자리 ${result.keep.length + result.entries.length + taken}/${preset.max} (코인 포함)`);
  // 2026년 OKX 호가 재생: 종가 대비 평균 +0.11% 비싸게 체결, 1만 USDT 주문은 27번 중 7번만 전량 체결. 모의 자동 주문 방식이다.
  if (demo) tail.push("🤖 자동 주문 (OKX 시장가 · 추세는 손절, IBS는 매도 지정가를 같이 걸어 둠)", ...demo.lines);
  blocks.push(tail.filter(Boolean).join("\n"));
  return blocks.join("\n\n");
}

// ---------- 데이터 ----------
/** 야후 일봉 중 끝난 정규장 봉만 돌려준다. */
export async function loadDaily(sym, now = Date.now()) {
  const upstream = await fetch(`${YAHOO}/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=2y`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15_000) });
  if (!upstream.ok) throw new Error(`${sym} 일봉 HTTP ${upstream.status}`);
  const result = (await upstream.json()).chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error(`${sym} 일봉이 비었습니다`);
  const regular = result.meta?.currentTradingPeriod?.regular;
  const open = regular && now < regular.end * 1000 + AFTER_CLOSE ? regular.start : Infinity;
  return result.timestamp
    .map((time, i) => ({ time, open: quote.open?.[i], high: quote.high[i], low: quote.low[i], close: quote.close[i] }))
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
      // 모의 키는 항상 모의투자로 보낸다. 머리말을 빼는 건 liveCreds()가 만든 실계좌 거래 키(live: true)뿐이다.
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

// ---------- OKX 실계좌 읽기 전용 ----------
// 알림에 정확한 주문 금액을 적으려고 실계좌 잔고·포지션만 읽는다. GET만 하고 아래 세 주소 말고는 부르지 않는다
// (주문·이체 주소는 이 함수로 닿지 않는다). 키도 저장할 때 권한이 '읽기'뿐인지 확인한다.
const READ_PATHS = new Set(["/api/v5/account/config", "/api/v5/account/balance?ccy=USDT", "/api/v5/account/positions"]);
export async function okxReadGet(credentials, path) {
  if (!READ_PATHS.has(path)) throw new Error("읽기 전용 주소가 아닙니다");
  const timestamp = new Date().toISOString();
  const upstream = await fetch(OKX + path, {
    headers: {
      "OK-ACCESS-KEY": credentials.key,
      "OK-ACCESS-SIGN": okxSign(credentials.secret, timestamp, "GET", path),
      "OK-ACCESS-TIMESTAMP": timestamp,
      "OK-ACCESS-PASSPHRASE": credentials.passphrase,
    },
    signal: AbortSignal.timeout(10_000),
  });
  const reply = await upstream.json().catch(() => ({}));
  if (reply.code !== "0") throw new Error(reply.msg || `HTTP ${upstream.status}`);
  return reply.data ?? [];
}

/** 키 권한 확인. 정확히 read_only가 아니면 거절한다. */
export async function checkReadKey(credentials) {
  const [config] = await okxReadGet(credentials, "/api/v5/account/config");
  if (config?.perm !== "read_only") throw new Error(`이 키의 권한이 '${config?.perm ?? "알 수 없음"}'입니다. OKX에서 권한을 '읽기'만 체크한 키를 새로 만들어 넣으세요 (거래·출금 권한이 있는 키는 저장하지 않습니다)`);
  return { perm: config.perm, ipBound: Boolean(config.ip), uidTail: String(config.uid ?? "").slice(-4) };
}

// ---------- OKX 실계좌 거래 ----------
// 실계좌 안전장치(자산 대비 비율). 원 전략 비중보다 넉넉해서 평소엔 걸리지 않고, 수량 계산 버그나 연속 손실만 막는다.
// maxEntry: 진입 한 번의 명목 금액 상한(전략 최대는 코인 30%). dailyLoss: 한국 시간 그날 확정 손실이 이만큼이면 새 진입을 멈춘다(청산은 계속).
export const LIVE_LIMITS = { maxEntry: 0.35, dailyLoss: 0.1 };
// 노출 배수: 자리가 다 찼을 때 명목 노출이 자산의 몇 배인지. 'full'은 운용 방식 그대로(추천 3.2배), 숫자면 진입 비중을 같은 비율로 줄인다.
// 백테스트(chartdesk-quant/claude/bt/lev.cjs, 2020-06~2026-12, 추천 40/60): 1배 연 19.1%/MDD 12, 2배 38.5%/22, 3.2배 61.7%/33.
export const EXPOSURES = [
  { value: "full", name: "원 전략 그대로", note: "추천은 3.2배 · 백테스트 연 62% · 최대 낙폭 −33%" },
  { value: 2, name: "2배", note: "추천 기준 백테스트 연 39% · 최대 낙폭 −22%" },
  { value: 1, name: "1배 (레버리지 없음)", note: "추천 기준 백테스트 연 19% · 최대 낙폭 −12%" },
];
/** 자리가 다 찼을 때 명목 노출(자산 배수). VIX 확대일의 주식과 하락장 숏까지 넣은 최대치. 불타기분은 코인 자리 안에서 산다. */
export const exposureOf = (p) => p.size * p.max * (p.vix?.mult ?? 1) + (p.coin ? p.coin.size * p.coin.max : 0) + (p.hedge?.size ?? 0);
/** 설정의 자동매매 스타일에 노출 배수를 적용한 비중. */
export function presetOf(config) {
  const base = PRESETS[config.preset] ?? PRESETS.balanced;
  const scale = typeof config.exposure === "number" ? Math.min(1, config.exposure / exposureOf(base)) : 1;
  if (scale === 1) return base;
  return { ...base, size: base.size * scale, ...(base.coin ? { coin: { ...base.coin, size: base.coin.size * scale } } : {}), ...(base.hedge ? { hedge: { ...base.hedge, size: base.hedge.size * scale } } : {}) };
}
const leverOf = (config) => Math.max(1, Math.ceil(exposureOf(presetOf(config)) - 1e-9));
/** 진입 1회 명목 금액(USDT). 실제 주문과 미리보기가 같이 쓴다. */
const budgetOf = (equity, size, limits = null) => equity * Math.min(size, limits?.maxEntry ?? Infinity);
/** 그 금액으로 살 수 있는 계약 수(수량 단위로 내림). */
const contractsOf = (budget, price, spec) => Math.floor(budget / (price * Number(spec.ctVal)) / Number(spec.lotSz) + 1e-9) * Number(spec.lotSz);

// ---------- 계좌 낙폭 차단기 ----------
// 실계좌 USDT 자산(평가손익 포함)이 고점에서 이만큼 빠지면 새 진입만 멈춘다(청산·손절·익절은 계속).
// 백테스트 최대 낙폭(33/22/12%)보다 조금 넉넉해 정상 하락에선 안 걸리고 고장·폭락만 잡는다. 60%에서 주의 알림 한 번.
export const BREAKER_LIMITS = { full: 0.35, 2: 0.25, 1: 0.15 };
export const breakerLimit = (config) => (typeof config.exposure === "number" ? BREAKER_LIMITS[config.exposure] : PRESETS[config.preset]?.breaker) ?? BREAKER_LIMITS.full;
/** 새 자산으로 차단기 상태를 갱신한다(입출력 없음). alerts: 이번에 처음 넘은 단계의 알림 글. */
export function breakerStep(prev, equity, limit, now = Date.now()) {
  const b = { peak: 0, equity: 0, warned: false, tripped: false, trippedAt: null, ...prev }, alerts = [];
  if (!(equity > 0)) return { breaker: b, alerts }; // 못 읽은 값으로 차단하지 않는다
  b.equity = equity;
  if (equity > b.peak) {
    b.peak = equity;
    if (!b.tripped) b.warned = false; // 고점을 새로 쓰면 주의 알림을 다시 무장
  }
  const drawdown = 1 - equity / b.peak, text = `자산 ${equity.toFixed(2)} USDT · 고점 ${b.peak.toFixed(2)} USDT 대비 −${(drawdown * 100).toFixed(1)}% (한도 −${limit * 100}%)`;
  if (!b.tripped && drawdown >= limit) {
    Object.assign(b, { tripped: true, warned: true, trippedAt: now });
    alerts.push(`🧯 낙폭 차단기 작동 · ${text}\n실계좌 새 진입을 멈춥니다. 청산·손절·익절은 계속합니다. 다시 시작하려면 텔레그램 /재개 또는 앱의 차단 해제.`);
  } else if (!b.warned && drawdown >= limit * 0.6) {
    b.warned = true;
    alerts.push(`⚠️ 낙폭 주의 · ${text}\n한도에 닿으면 실계좌 새 진입을 멈춥니다.`);
  }
  return { breaker: b, alerts };
}
/** 화면에 돌려줄 차단기 상태. 아직 자산을 읽은 적이 없으면 null. */
export function breakerView(config, state) {
  const b = state?.breaker;
  if (!config?.okxTrade?.key || !(b?.peak > 0)) return null;
  return { limit: breakerLimit(config), peak: b.peak, equity: b.equity, drawdown: Math.max(0, 1 - b.equity / b.peak), warned: Boolean(b.warned), tripped: Boolean(b.tripped), trippedAt: b.trippedAt ?? null };
}

/**
 * 입출금 반영: 마지막 확인 뒤 거래 계정으로 들어오고 나간 USDT(OKX account/bills type=1의 balChg) 순액만큼 고점과 기준 자산을 옮긴다.
 * 입금이 고점을 부풀리거나 출금이 낙폭으로 잡히지 않게 한다. 처음이면 시각만 적는다(그 전 이체는 알 수 없다).
 */
export function transferStep(prev, bills, now = Date.now()) {
  const b = { ...prev };
  if (!b.lastBillTs) return { ...b, lastBillTs: now };
  const fresh = bills.filter((x) => x.ccy === "USDT" && Number(x.ts) > b.lastBillTs);
  if (!fresh.length) return b;
  const net = fresh.reduce((sum, x) => sum + Number(x.balChg || 0), 0);
  for (const field of ["peak", "equity"]) if (b[field] > 0) b[field] = Math.max(0, b[field] + net);
  b.lastBillTs = Math.max(...fresh.map((x) => Number(x.ts)));
  return b;
}

const pickKey = (c) => ({ key: c.key, secret: c.secret, passphrase: c.passphrase });
export const liveCreds = (c) => (c?.key ? { ...pickKey(c), live: true } : null);
export const demoCreds = (c) => (c?.key ? { ...pickKey(c), live: false } : null);

/** 실계좌 거래 키 확인. 거래 권한이 있어야 하고, 출금 권한이 있으면 거절한다. */
export async function checkTradeKey(credentials) {
  const [config] = await okx(liveCreds(credentials), "GET", "/api/v5/account/config");
  const perm = String(config?.perm ?? "");
  if (perm.includes("withdraw")) throw new Error("이 키에 출금 권한이 있습니다. OKX에서 '읽기'와 '거래'만 체크한 키를 새로 만들어 넣으세요");
  if (!perm.includes("trade")) throw new Error(`이 키의 권한이 '${perm || "알 수 없음"}'입니다. '거래' 권한이 있어야 주문할 수 있습니다`);
  return { perm, ipBound: Boolean(config.ip), uidTail: String(config.uid ?? "").slice(-4) };
}

/** 한국 시간 오늘 0시 뒤에 닫힌 포지션의 확정 손익 합(USDT, OKX realizedPnl = 손익+수수료+펀딩). */
export async function realizedToday(credentials, now = Date.now()) {
  const day = 86_400_000, kst = 9 * 3_600_000, midnight = Math.floor((now + kst) / day) * day - kst;
  const list = await okx(credentials, "GET", `/api/v5/account/positions-history?instType=SWAP&before=${midnight}&limit=100`);
  return list.filter((p) => Number(p.uTime) >= midnight).reduce((sum, p) => sum + Number(p.realizedPnl ?? 0), 0);
}

let accountCache = { key: null, at: 0, value: null };
/** 실계좌 USDT 자산·주문 가능 금액과 열린 포지션. 1분 동안은 다시 묻지 않는다. */
export async function readAccount(credentials, now = Date.now()) {
  if (accountCache.key === credentials.key && now - accountCache.at < 60_000) return accountCache.value;
  const [[balance], positions] = await Promise.all([okxReadGet(credentials, "/api/v5/account/balance?ccy=USDT"), okxReadGet(credentials, "/api/v5/account/positions")]);
  const usdt = balance?.details?.find((d) => d.ccy === "USDT");
  const value = {
    equity: Number(usdt?.eq ?? 0),
    available: Number(usdt?.availBal ?? 0),
    positions: positions.filter((p) => Number(p.pos)).map((p) => ({ instId: p.instId, pos: Number(p.pos), avgPx: Number(p.avgPx), upl: Number(p.upl), lever: Number(p.lever), ...(p.markPx ? { markPx: Number(p.markPx) } : {}), ...(p.posSide ? { posSide: p.posSide } : {}) })),
  };
  accountCache = { key: credentials.key, at: now, value };
  return value;
}

/** 화면에 돌려줄 연결 상태. 키·시크릿·암호는 넣지 않는다. */
export async function readAccountStatus(credentials) {
  if (!credentials?.key) return { connected: false };
  try {
    return { connected: true, ...(await checkReadKey(credentials)), ...(await readAccount(credentials)) };
  } catch (error) {
    return { connected: true, error: String(error?.message ?? error) };
  }
}

const decimals = (step) => (String(step).split(".")[1] ?? "").length;
const toStep = (value, step, round = Math.round) => (round(value / Number(step) + 1e-9) * Number(step)).toFixed(decimals(step));

const specs = new Map();
async function instrument(sym) {
  if (specs.has(sym)) return specs.get(sym);
  const upstream = await fetch(`${OKX}/api/v5/public/instruments?instType=SWAP&instId=${instId(sym)}`, { signal: AbortSignal.timeout(10_000) });
  const spec = (await upstream.json()).data?.[0];
  if (!spec) throw new Error("OKX에 없는 종목입니다");
  specs.set(sym, spec);
  return spec;
}

/** 미리보기용: 무기한 선물 규격을 한 번에 받아 둔다(종목마다 묻지 않게). */
async function loadSpecs() {
  const upstream = await fetch(`${OKX}/api/v5/public/instruments?instType=SWAP`, { signal: AbortSignal.timeout(10_000) });
  for (const spec of (await upstream.json()).data ?? []) if (String(spec.instId).endsWith("-USDT-SWAP")) specs.set(spec.instId.slice(0, -10), spec);
}

/**
 * 실계좌 금액 미리보기. 진입 1회 명목 금액은 주문과 같은 식(budgetOf·contractsOf)으로 낸다. 키는 돌려주지 않는다.
 * tooSmall: OKX 최소 수량 때문에 그 금액으로 못 사는 종목과 필요한 최소 금액.
 */
export async function livePreview(config, { exposure, preset } = {}) {
  const creds = liveCreds(config.okxTrade);
  if (!creds) return { error: "거래 키 없음" };
  const view = { ...config, ...(preset ? { preset } : {}), ...(exposure === undefined ? {} : { exposure }) };
  const p = presetOf(view), lever = leverOf(view);
  const out = { equity: null, exposure: typeof view.exposure === "number" ? view.exposure : "full", preset: PRESETS[view.preset] ? view.preset : "balanced", stock: null, coin: null, tooSmall: [] };
  try {
    const equity = (await demoAccount(creds)).equity;
    const side = (part) => ({ perEntry: budgetOf(equity, part.size, LIVE_LIMITS), lever, slots: part.max });
    Object.assign(out, { equity, stock: { ...side(p), ibsLever: Math.min(lever, STRATEGIES.ibs.maxLever) }, coin: p.coin ? side(p.coin) : null });
    const [prices] = await Promise.all([okxPrices(), loadSpecs()]);
    const check = (syms, budget) => {
      for (const sym of syms) {
        const spec = specs.get(sym), price = prices[sym];
        if (spec && price && !(contractsOf(budget, price, spec) >= Number(spec.minSz))) out.tooSmall.push({ sym, minUsdt: Number(spec.minSz) * Number(spec.ctVal) * price });
      }
    };
    check(SYMBOLS, out.stock.perEntry);
    check(ICT_COINS, (out.coin ?? out.stock).perEntry); // 코인 비중이 따로 없는 방식은 주식과 같은 금액
  } catch (error) {
    out.error = String(error?.message ?? error);
  }
  return out;
}

/**
 * 주문 도우미(모의·실계좌 공용, credentials.live로 갈린다). 격리 마진, 레버리지는 최대 노출만큼(최소 2배)이라 포지션마다 증거금이 자산의 1/max 안팎이 된다.
 * lever: 거래소 레버리지(격리). 전체 노출 배수를 올림해서 모든 자리가 차도 증거금 합이 자산을 넘지 않게 한다.
 * limits(실계좌만): 진입 금액을 자산×maxEntry 안으로 줄이고, 그날 손실이 자산×dailyLoss면 새 진입을 막는다.
 * open(): 진입(시장가 또는 지정가, 손절·익절을 같이 건다). close(): 우리가 연 수량만 줄이기 주문으로 정리하고 우리가 건 예약 주문을 지운다.
 */
async function demoTrader(credentials, preset, { lever = 1, limits = null, guard = null } = {}) {
  const account = await demoAccount(credentials), lines = [], name = credentials.live ? "실계좌" : "모의";
  // guard(실계좌만): 낙폭 차단기. 방금 읽은 자산으로 갱신한다(자산을 따로 더 묻지 않는다).
  if (guard) {
    const step = breakerStep(guard.state, account.equity, guard.limit, guard.now);
    guard.state = step.breaker;
    guard.alerts.push(...step.alerts);
  }
  let blocked = null, lastError = null; // 새 진입을 막은 이유 / 마지막 주문 실패 글(신호 처리 내역용)
  const hedge = account.posMode === "long_short_mode";
  const sideOf = (dir) => (hedge ? { posSide: dir > 0 ? "long" : "short" } : {});
  const tag = () => `cd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  async function open({ sym, dir, price, limit = null, tp = null, sl = null, maxLever = Infinity, size = preset.size }) {
    const spec = await instrument(sym);
    const sz = contractsOf(budgetOf(account.equity, size, limits), price, spec);
    if (!(sz >= Number(spec.minSz))) throw new Error(`수량 ${sz}이 최소 ${spec.minSz}보다 작습니다`);
    const text = sz.toFixed(decimals(spec.lotSz)), id = tag();
    await okx(credentials, "POST", "/api/v5/account/set-leverage", { instId: instId(sym), lever: String(Math.min(lever, maxLever, Number(spec.lever) || lever)), mgnMode: "isolated", ...sideOf(dir) });
    const attach = sl || tp ? [{ attachAlgoClOrdId: id, ...(sl ? { slTriggerPx: toStep(sl, spec.tickSz), slOrdPx: "-1" } : {}), ...(tp ? { tpTriggerPx: toStep(tp, spec.tickSz), tpOrdPx: "-1" } : {}) }] : undefined;
    let order, seen = null;
    try {
      [order] = await okx(credentials, "POST", "/api/v5/trade/order", {
        instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "buy" : "sell", ordType: limit ? "limit" : "market", sz: text, clOrdId: id,
        ...(limit ? { px: toStep(limit, spec.tickSz) } : {}), ...sideOf(dir), ...(attach ? { attachAlgoOrds: attach } : {}),
      });
    } catch (error) {
      // 응답이 끊겨도(시간 초과·네트워크·5xx) 주문은 접수됐을 수 있다. 미리 정한 clOrdId로 찾아 있을 때만 성공으로 본다.
      order = seen = await lookup(sym, id);
      if (!order) throw error;
      lines.push(`${name} ${sym} 주문 응답이 끊겼지만 거래소에 접수된 것을 확인했습니다`);
    }
    // guarded: 거래소에 손절·익절을 같이 걸었다. 정리할 때 그 주문이 사라졌으면 거래소가 이미 체결한 것으로 본다.
    const demo = { sz: text, ordId: order?.ordId, tag: id, acct: credentials.live ? "live" : "demo", ...(sl ? { stop: sl } : {}), ...(sl || tp ? { guarded: true } : {}) };
    if (limit && seen?.state !== "canceled") return demo; // 지정가는 걸려 있는 주문이라 체결 수량을 여기서 보지 않는다
    // 시장가: 실제 체결 수량을 장부에 적는다. 못 읽으면 주문한 수량 그대로 둔다(줄이기 주문이라 많아도 더 팔리지 않는다).
    seen ??= await lookup(sym, id);
    const filled = Number(seen?.accFillSz);
    if (!seen || !Number.isFinite(filled)) return demo;
    if (!(filled > 0)) {
      if (seen.state === "canceled") throw new Error("주문이 체결되지 않고 취소됐습니다");
      lines.push(`${name} ${sym} 체결 수량을 아직 확인하지 못했습니다. OKX에서 확인하세요`);
      return demo;
    }
    if (filled < sz - 1e-9) {
      demo.sz = filled.toFixed(decimals(spec.lotSz));
      lines.push(`${name} ${sym} 부분 체결: 주문 ${text}계약 중 ${demo.sz}계약만 체결됐습니다`);
    }
    return demo;
  }

  /** 우리가 정한 clOrdId로 주문을 찾는다. 없거나 못 읽으면 null(다른 주문을 우리 것으로 착각하지 않게 clOrdId가 같을 때만). */
  async function lookup(sym, id) {
    const [order] = await okx(credentials, "GET", `/api/v5/trade/order?instId=${instId(sym)}&clOrdId=${id}`).catch(() => []);
    return order?.clOrdId === id ? order : null;
  }

  /** 고점(저점)에서 distance만큼 따라붙는 추적 손절. 거래소가 장중에 처리한다. */
  async function trail({ sym, dir, demo, distance, activate = null }) {
    const spec = await instrument(sym);
    await okx(credentials, "POST", "/api/v5/trade/order-algo", {
      instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "sell" : "buy", ordType: "move_order_stop", sz: demo.sz, reduceOnly: true,
      callbackSpread: toStep(distance, spec.tickSz), algoClOrdId: `${demo.tag}t`, ...(activate ? { activePx: toStep(activate, spec.tickSz) } : {}), ...sideOf(dir),
    });
    demo.guarded = true;
  }

  /** 이 포지션에 우리가 건 예약 주문(손절·익절·추적). 못 읽으면 오류를 던진다. */
  async function pendingOf(sym, demo, keep = null, kinds = ["conditional,oco", "move_order_stop"]) {
    const found = [];
    for (const types of kinds) {
      const list = await okx(credentials, "GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId(sym)}&ordType=${types}`);
      found.push(...list.filter((algo) => String(algo.algoClOrdId ?? "").startsWith(demo.tag) && algo.algoClOrdId !== keep).map((algo) => ({ algoId: algo.algoId, instId: instId(sym) })));
    }
    return found;
  }

  async function forget({ sym, demo, keep = null, kinds }) {
    if (!demo?.tag) return;
    const mine = await pendingOf(sym, demo, keep, kinds).catch(() => []);
    if (mine.length) await okx(credentials, "POST", "/api/v5/trade/cancel-algos", mine).catch(() => {});
  }

  const openSize = async (sym) => (await okx(credentials, "GET", `/api/v5/account/positions?instType=SWAP&instId=${instId(sym)}`)).reduce((sum, p) => sum + Math.abs(Number(p.pos || 0)), 0);
  const gone = (sym) => lines.push(`${name} ${sym}은 거래소 손절·익절로 이미 정리됐습니다`);

  /**
   * 우리가 연 수량만 줄이기 주문으로 정리한다. true: 정리함, "already": 거래소가 먼저 정리함.
   * 그 밖의 실패는 던진다. 부르는 쪽은 장부에서 지우지 않고 다음에 다시 정리한다.
   */
  async function close({ sym, dir, demo }) {
    if (!demo?.sz) return true;
    // 걸어 둔 손절·익절이 하나도 안 남았으면 거래소가 이미 체결한 것이다. 또 팔면 같은 종목의 다른 전략 포지션을 줄인다.
    if (demo.guarded && !(await pendingOf(sym, demo)).length) return (gone(sym), "already");
    let sz = demo.sz;
    if (demo.closeId) {
      // 재시도: 장부 수량이 아니라 거래소에 실제 남은 수량만 줄인다. 지난 시도가 일부·전부 체결됐을 수 있다.
      // 같은 종목의 다른 전략 포지션을 줄이지 않게 우리 몫(장부 수량 − 지난 시도 체결분)을 넘지 않는다. 포지션을 못 읽으면 우리 몫 그대로.
      const prev = await lookup(sym, demo.closeId), held = await openSize(sym).catch(() => null);
      const left = Math.min(Number(demo.sz) - (Number(prev?.accFillSz) || 0), held ?? Infinity);
      if (!(left > 1e-9)) {
        lines.push(`${name} ${sym}은 이미 정리돼 있습니다`);
        await forget({ sym, demo });
        return "already";
      }
      sz = left.toFixed(decimals((await instrument(sym)).lotSz));
    }
    // 시도마다 다른 clOrdId(OKX는 같은 ID를 다시 받지 않는다). 장부에 적어 두어 다음 시도가 이 주문의 체결분을 확인한다.
    const id = `${demo.tag}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}c`;
    Object.assign(demo, { sz, closeId: id });
    let error = null;
    await okx(credentials, "POST", "/api/v5/trade/order", { instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "sell" : "buy", ordType: "market", sz, reduceOnly: true, clOrdId: id, ...sideOf(dir) }).catch((e) => (error = e));
    const sent = await lookup(sym, id), filled = Number(sent?.accFillSz) || 0;
    if (sent?.state === "canceled" && filled > 0 && filled < Number(sz) - 1e-9) throw new Error(`청산이 일부만 체결됐습니다(${sz}계약 중 ${filled}계약)`);
    if (error && (!sent || sent.state === "canceled")) {
      // 응답만 끊기고 주문은 접수됐으면 정리된 것이다. 접수되지 않았으면 줄일 포지션이 정말 없을 때만 끝난 것으로 본다.
      if ((await openSize(sym)) > 0) throw error;
      gone(sym);
      await forget({ sym, demo });
      return "already";
    }
    if (error) lines.push(`${name} ${sym} 청산 주문 응답이 끊겼지만 거래소에 접수된 것을 확인했습니다`);
    await forget({ sym, demo });
    return true;
  }

  /**
   * 롱 손절 올리기(주식 추세의 50일선, 코인 불타기 사다리). 손절이 비는 틈이 없게 새 손절을 먼저 걸고 예전 손절·익절 주문을 지운다.
   * 거래소 추적 손절(move_order_stop)은 그대로 둔다.
   */
  async function restop({ sym, demo, stop }) {
    const spec = await instrument(sym), id = `${demo.tag}s${Date.now().toString(36)}`;
    await okx(credentials, "POST", "/api/v5/trade/order-algo", { instId: instId(sym), tdMode: "isolated", side: "sell", ordType: "conditional", sz: demo.sz, reduceOnly: true, slTriggerPx: toStep(stop, spec.tickSz), slOrdPx: "-1", algoClOrdId: id, ...sideOf(1) });
    await forget({ sym, demo, keep: id, kinds: ["conditional,oco"] });
    demo.stop = stop;
    demo.guarded = true;
    return stop;
  }

  /** 실계좌 새 진입 허용 여부: 낙폭 차단기와 하루 손실 한도. 손익을 못 읽으면 안전하게 새 진입을 막는다. */
  async function underLossLimit() {
    if (guard?.state.tripped) {
      blocked = "낙폭 차단";
      const line = `${name} 낙폭 차단기가 작동 중이라 새 진입을 멈춥니다(고점 ${guard.state.peak.toFixed(2)} → ${account.equity.toFixed(2)} USDT). 다시 시작: 텔레그램 /재개`;
      if (!lines.includes(line)) lines.push(line);
      return false;
    }
    if (!limits) return true;
    try {
      const pnl = await realizedToday(credentials);
      const cap = account.equity * limits.dailyLoss;
      if (pnl > -cap) return true;
      blocked = "하루 손실 한도";
      lines.push(`${name} 오늘 확정 손익 ${pnl.toFixed(2)} USDT로 하루 손실 한도(자산의 ${limits.dailyLoss * 100}%, −${cap.toFixed(2)} USDT)에 닿아 새 진입을 멈춥니다`);
    } catch (error) {
      blocked = "오늘 손익 조회 실패";
      lines.push(`${name} 오늘 손익을 못 읽어 새 진입을 건너뜁니다: ${error.message}`);
    }
    return false;
  }

  /** 대기 지정가 취소. 이미 취소·체결됐으면 끝난 것으로 보고, 그 밖의 실패는 던진다. */
  async function cancel({ sym, demo }) {
    if (!demo?.ordId) return true;
    try {
      await okx(credentials, "POST", "/api/v5/trade/cancel-order", { instId: instId(sym), ordId: demo.ordId });
    } catch (error) {
      const [order] = await okx(credentials, "GET", `/api/v5/trade/order?instId=${instId(sym)}&ordId=${demo.ordId}`);
      if (order?.state === "filled") lines.push(`${name} ${sym} 지정가가 이미 체결돼 취소하지 못했습니다. OKX에서 포지션을 확인하세요`);
      else if (order?.state !== "canceled") throw error;
    }
    return true;
  }

  /** 실패해도 다음 일을 계속하고 줄 하나로 남긴다. */
  async function attempt(label, work) {
    try {
      const value = await work();
      lines.push(`${name} ${label}`);
      return value;
    } catch (error) {
      lastError = error.message;
      lines.push(`${name} ${label} 실패: ${error.message}`);
      return null;
    }
  }

  return { name, equity: account.equity, lines, open, trail, close, cancel, restop, underLossLimit, attempt, pendingOf, get blocked() { return blocked; }, get lastError() { return lastError; } };
}

/**
 * 주문할 계좌 묶음. active: 새 진입을 넣을 계좌(실계좌를 켰으면 실계좌, 아니면 모의를 켰을 때 모의, 둘 다 아니면 없음).
 * 이미 연 포지션의 청산·손절 이동은 그 포지션을 연 계좌(demo.acct)로 한다. 계좌마다 도우미는 한 번만 만든다.
 */
export function desk(config, preset, guard = null) {
  const creds = { live: liveCreds(config.okxTrade), demo: demoCreds(config.okx) };
  const active = config.liveTrading && creds.live ? "live" : config.demoTrading && creds.demo ? "demo" : null;
  const cache = {}, lever = leverOf(config), notes = new Map(); // notes: 신호(entry·exit 객체) → { result, reason }
  const warns = []; // 계좌 도우미를 못 만들 때(키 없음) 알림에 붙일 줄
  const of = (acct = "demo") => {
    if (!creds[acct]) return Promise.resolve(null);
    cache[acct] ??= demoTrader(creds[acct], preset, { lever, limits: acct === "live" ? LIVE_LIMITS : null, guard: acct === "live" ? guard : null })
      .catch((error) => ({ failed: true, lines: [`${acct === "live" ? "실계좌" : "모의"} 계좌 연결 실패: ${error.message}`] }));
    return cache[acct];
  };
  const usable = async (acct) => {
    const trader = await of(acct);
    return trader && !trader.failed ? trader : null;
  };
  /** 알림 끝에 붙일 줄: 주문 결과와 새 진입 계좌 자산. */
  async function summary() {
    const traders = await Promise.all(Object.values(cache));
    const main = active ? await of(active) : null;
    const lines = [...warns, ...traders.flatMap((t) => t.lines)];
    if (main && !main.failed) lines.push(`${main.name} 계좌 자산 ${main.equity.toFixed(2)} USDT`);
    return lines.length ? { lines } : null;
  }
  // checkpoint: 주문이 성공할 때마다 부르는 장부 저장 함수(stocks·coins가 넣는다).
  return { active, creds, of, usable, summary, notes, guard, warns, checkpoint: null };
}

/** 주식과 자리를 같이 쓰는 스타일(기본·옛 공격)에서 코인이 쓰는 자리: 보유 + 불타기분 + 대기 지정가. */
const coinSlots = (state) => (state.coin?.positions ?? []).reduce((sum, p) => sum + 1 + (p.adds?.length ?? 0), 0) + (state.coin?.pending?.length ?? 0);

/** 키를 지운 계좌의 포지션·주문은 앱이 건드릴 수 없다. 끝난 것으로 적지 않고 장부에 남기며 알린다. */
function noKey(d, acct, sym, what) {
  if (d.creds[acct]) return false;
  d.warns.push(`⚠️ ${sym} ${acct === "live" ? "실계좌" : "모의"} 키가 없어 ${what}하지 못했습니다(장부에 남김)`);
  return true;
}

/** 새 진입을 통째로 못 넣은 이유. */
const blockNote = (d, t) => (!d.active ? { result: "skipped", reason: "자동매매 꺼짐" } : !t ? { result: "failed", reason: "계좌 연결 실패" } : { result: "skipped", reason: t.blocked });
const failNote = (t) => (!t ? { result: "failed", reason: "계좌 연결 실패" } : /최소/.test(t.lastError ?? "") ? { result: "skipped", reason: "최소 수량 미달" } : { result: "failed", reason: t.lastError ?? "주문 실패" });

/** 주식: 매도 → 추세 손절 올리기 → 새 매수(추세는 손절, IBS는 매도 지정가를 거래소에 같이 건다). 주문 정보는 entries[i].demo에 적는다. */
export async function stockOrders(d, { exits, entries, keep = [], stopLines = {}, prices = {} }) {
  for (const x of exits) {
    // settled: 정리가 끝났다(걸린 주문이 없거나 매도 성공). 그렇지 않은 매도는 장부에 남는다.
    if (!x.demo?.sz) {
      x.settled = true;
      continue;
    }
    if (noKey(d, x.demo.acct ?? "demo", x.sym, "청산")) {
      (x.closeFailed = true), d.notes.set(x, { result: "failed", reason: "계좌 키 없음" });
      continue;
    }
    const t = await d.usable(x.demo.acct);
    // 못 판 포지션은 closeFailed로 표시해 장부에 남긴다(거래소에 아직 있으므로).
    if (!(t && (await t.attempt(`매도 ${x.sym} ${x.demo.sz}계약`, () => t.close({ sym: x.sym, dir: 1, demo: x.demo }))))) (x.closeFailed = true), d.notes.set(x, failNote(t));
    else (x.settled = true), await d.checkpoint?.();
  }
  for (const p of keep) {
    const stop = stopLines[p.sym] * 0.98;
    if (p.kind !== "trend" || !p.demo?.stop || !(stop > p.demo.stop * 1.001)) continue;
    const t = await d.usable(p.demo.acct);
    if (t && (await t.attempt(`손절 올림 ${p.sym} → ${fmt(stop)}`, () => t.restop({ sym: p.sym, demo: p.demo, stop })))) p.demo.stop = stop;
  }
  const t = (entries.length && d.active && (await d.usable(d.active))) || null;
  if (!t || !(await t.underLossLimit())) return entries.forEach((e) => d.notes.set(e, blockNote(d, t)));
  for (const e of entries) {
    const price = prices[e.sym] ?? e.price;
    const guard = e.kind === "trend" ? { sl: e.stopLine * 0.98 } : { tp: e.target + STRATEGIES.ibs.limitAtr * e.atr, sl: price * (1 - STRATEGIES.ibs.emergencyStop) };
    // 레버리지는 종목 단위라, 같은 종목을 IBS로 들고 있으면 추세 진입도 IBS 한도를 따른다(올리면 IBS 쪽 청산선이 다시 가까워진다).
    const ibsHeld = e.kind === "ibs" || keep.some((p) => p.sym === e.sym && p.kind === "ibs" && p.demo?.acct === d.active);
    const demo = await t.attempt(`매수 ${e.sym}`, () => t.open({ sym: e.sym, dir: 1, price, ...guard, ...(ibsHeld ? { maxLever: STRATEGIES.ibs.maxLever } : {}) }));
    if (demo) (e.demo = demo), await d.checkpoint?.();
    else d.notes.set(e, failNote(t));
  }
}

/** 코인: 청산·취소 → 추적 손절·불타기 → 새 진입. 손절·익절·추적은 거래소에 걸어 두어 장중에 바로 처리되게 한다. */
export async function coinOrders(d, result) {
  for (const x of result.exits) {
    for (const [demo, label] of [[x.demo, `청산 ${x.sym}`], ...(x.adds ?? []).map((a, k) => [a.demo, `청산 ${x.sym} 불타기분 ${k + 1}`])]) {
      if (!demo) continue;
      if (noKey(d, demo.acct ?? "demo", x.sym, "청산")) {
        (x.closeFailed = true), d.notes.set(x, { result: "failed", reason: "계좌 키 없음" });
        continue;
      }
      const t = await d.usable(demo.acct);
      if (!(t && (await t.attempt(label, () => t.close({ ...x, demo }))))) (x.closeFailed = true), d.notes.set(x, failNote(t));
    }
    if (!x.closeFailed) (x.settled = true), legsOf(x).length && (await d.checkpoint?.());
  }
  for (const c of result.cancels) {
    // cancelFailed는 지난번 실패 표시일 수 있다(다시 시도하러 온 것). 이번 결과로 새로 적는다.
    const t = c.demo && !noKey(d, c.demo.acct ?? "demo", c.sym, "지정가를 취소") ? await d.usable(c.demo.acct) : null;
    c.cancelFailed = Boolean(c.demo) && !(t && (await t.attempt(`지정가 취소 ${c.sym}`, () => t.cancel(c))));
    c.settled = !c.cancelFailed;
  }
  for (const p of result.keep) {
    const t = p.demo && (await d.usable(p.demo.acct));
    if (!t) continue;
    if (p.kind === "ictLong" && p.trailing && !p.demo.trail) {
      if (await t.attempt(`추적 손절 ${p.sym}`, () => t.trail({ ...p, distance: 3 * p.atr }).then(() => true))) (p.demo.trail = true), await d.checkpoint?.();
    }
    const adds = p.adds ?? [];
    // 늦었거나 지난번에 끊긴 봉(noAdds)은 불타기도 내지 않는다. skipped를 적어 다음 봉에 뒤늦게 사지도 않는다(신호만 기록).
    if (result.noAdds) for (const a of adds) if (!a.demo) a.skipped = true;
    // 불타기분: 시장가로 같은 크기를 더 사고, 손절은 지금 손절선, 추적 중이면 같은 폭으로 따로 건다. 노출이 늘어나므로 하루 손실 한도를 지킨다.
    for (const [k, a] of adds.entries()) {
      if (a.demo || a.skipped || !(await t.underLossLimit())) continue;
      const demo = await t.attempt(`불타기 ${p.sym} ${k + 1}번째`, () => t.open({ sym: p.sym, dir: p.dir, price: a.price, sl: p.stop }));
      if (demo) (a.demo = demo), await d.checkpoint?.();
    }
    // 사다리 손절: 올린 바닥(floor)보다 낮게 걸린 다리의 거래소 손절을 올린다(추적 손절은 그대로).
    for (const demo of legsOf(p).filter((leg) => p.floor > (leg.stop ?? -Infinity) * 1.0001)) {
      if (await t.attempt(`손절 올림 ${p.sym} → ${fmt(p.floor)}`, () => t.restop({ sym: p.sym, demo, stop: p.floor }))) await d.checkpoint?.();
    }
    const distance = p.kind === "lshape" ? 4 * p.atr : 3 * p.atr;
    for (const a of adds) {
      if (!a.demo || a.demo.trail || !(p.kind === "lshape" || p.trailing)) continue;
      if (await t.attempt(`추적 손절 ${p.sym} 불타기분`, () => t.trail({ ...p, demo: a.demo, distance }).then(() => true))) (a.demo.trail = true), await d.checkpoint?.();
    }
  }
  const t = (result.entries.length && d.active && (await d.usable(d.active))) || null;
  if (!t || !(await t.underLossLimit())) return result.entries.forEach((e) => d.notes.set(e, blockNote(d, t)));
  for (const e of result.entries) {
    const label = `${e.limit ? "지정가 " : ""}${e.dir > 0 ? "매수" : "매도"} ${e.sym}`;
    const demo = await t.attempt(label, () => t.open({ sym: e.sym, dir: e.dir, price: e.entry, limit: e.limit ? e.entry : null, tp: e.tp, sl: e.stop }));
    if (!demo) {
      d.notes.set(e, failNote(t));
      continue;
    }
    e.demo = demo;
    if (e.kind === "lshape") await t.attempt(`추적 손절 ${e.sym}`, () => t.trail({ sym: e.sym, dir: 1, demo, distance: 4 * e.atr }));
    await d.checkpoint?.();
  }
}

// ---------- 체결 알림 ----------
const UNIVERSE = new Set([...SYMBOLS, ...ICT_COINS].map(instId));
const signed = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;

/** OKX 체결 주문 하나를 알림 한 줄로. net: 수수료를 뺀 확정 손익(진입은 수수료만). */
export async function fillLine(order) {
  const sym = order.instId.replace(/-USDT-SWAP$/, ""), spec = await instrument(sym);
  const qty = Number(order.accFillSz) * Number(spec.ctVal), px = Number(order.avgPx), value = qty * px;
  const pnl = Number(order.pnl || 0), fee = Number(order.fee || 0), net = pnl + fee;
  const closing = order.reduceOnly === "true" || pnl !== 0;
  if (!closing) return { net, line: `🟢 ${order.side === "buy" ? "매수(롱)" : "매도(숏)"} 체결 · ${sym} ${+qty.toPrecision(6)} @ ${fmt(px)} (${value.toFixed(2)} USDT)` };
  const cost = order.side === "sell" ? value - pnl : value + pnl;
  const ours = String(order.clOrdId ?? "");
  const kind = ours.startsWith("cd") && ours.endsWith("c") ? "신호 청산" : order.algoId || order.algoClOrdId ? (net < 0 ? "손절" : "익절") : "청산";
  return { net, line: `${net < 0 ? "🛑" : "💰"} ${kind} 체결 · ${sym} ${+qty.toPrecision(6)} @ ${fmt(px)} · ${signed(net)} USDT (${pct(cost > 0 ? pnl / cost : 0)})` };
}

// ---------- 보고 결론 줄 ----------
const NORMAL_SKIPS = new Set(["자리 없음", "걸린 주문 없음(신호만 기록)"]);
/**
 * 자동매매가 켜져 있을 때 신호 보고 맨 위에 붙일 결론. active: 새 진입 계좌(없으면 null을 돌려준다), rows: 이번 신호 처리 내역(journal 줄),
 * lines: 주문 도우미가 남긴 줄(내역에 안 잡히는 손절 올림 실패 등), quiet: 이번에 아무 일도 없었다. warn이면 제목에도 ⚠️를 붙인다.
 */
export function verdict(active, rows, lines = [], quiet = !rows.length) {
  if (!active) return null;
  const word = (r) => (r.market === "stock" ? (r.action === "exit" ? "매도" : "매수") : r.action === "exit" ? "청산" : "진입");
  const problems = rows
    .filter((r) => r.result === "failed" || (r.result === "skipped" && !NORMAL_SKIPS.has(r.reason)))
    .map((r) => `${r.sym} ${word(r)} ${r.result === "failed" ? "실패" : "건너뜀"}(${r.reason})`);
  const bad = problems.length ? null : lines.find((line) => /실패|오류/.test(line));
  if (bad) problems.push(bad);
  if (problems.length) return { warn: true, line: `⚠️ 직접 확인 필요: ${problems.join(", ")}` };
  return { warn: false, line: quiet ? "💤 신호 없음" : "✅ 자동 주문 완료 · 할 일 없음" };
}

// ---------- 화면용 현황 ----------
const NY_HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" });
/**
 * 다음 주식 확인 예정 시각(ms): 다음 평일 뉴욕 16시 + 5분.
 * shortcut: 미국 휴장일·조기 폐장은 모른다(그날은 새 일봉이 없어 확인만 하고 지나간다). 정확히 하려면 거래소 달력을 넣는다.
 */
export function nextStockCheck(now = Date.now()) {
  const hour = 3_600_000;
  for (let t = Math.floor(now / hour) * hour - hour; ; t += hour) {
    if (t + AFTER_CLOSE <= now) continue;
    const parts = Object.fromEntries(NY_HOUR.formatToParts(t).map((part) => [part.type, part.value]));
    if (Number(parts.hour) === 16 && parts.weekday !== "Sat" && parts.weekday !== "Sun") return t + AFTER_CLOSE;
  }
}
/** 다음 코인 4시간봉 마감 시각(ms). 확인은 그 1분 뒤에 돈다. */
export const nextCoinBar = (now = Date.now()) => (Math.floor(now / 1000 / BAR) + 1) * BAR * 1000;

/**
 * 장부 보유 목록. 실계좌로 연 것은 거래소 포지션(account: readAccount 결과, 못 읽었으면 null)의 표시 가격·평가손익을 붙인다.
 * pnlPct는 장부 진입가 대비, upl은 거래소가 그 종목 포지션 전체로 계산한 값(같은 종목을 두 전략으로 들면 둘에 같은 값이 붙는다).
 * since: 주식은 신호가 난 미국 장 날짜, 코인은 진입 시각(ISO).
 */
export function holdingsOf(state, account = null) {
  const row = (p, market, strategy, stop, since) => {
    const tp = p.tp ?? null; // 주식 IBS는 매도 지정가(1.6.9까지 연 포지션은 장부에 없어 null), 추세는 익절이 없어 null
    const acct = p.demo?.acct ?? null, pos = acct === "live" ? account?.positions.find((x) => x.instId === instId(p.sym)) : null;
    const mark = pos?.markPx ?? null;
    return { sym: p.sym, market, strategy, acct, entry: p.entry, mark, pnlPct: mark && p.entry > 0 ? (p.dir ?? 1) * (mark / p.entry - 1) : null, upl: pos ? pos.upl : null, stop: stop ?? null, tp, since };
  };
  return [
    ...(state.positions ?? []).map((p) => row(p, "stock", STRATEGIES[p.kind]?.name ?? p.kind, p.demo?.stop, p.day)),
    ...(state.coin?.positions ?? []).map((p) => row(p, "coin", COIN_RULES[p.kind]?.name ?? p.kind, p.stop, new Date(p.opened * 1000).toISOString())),
    ...(state.hedge?.open ? [row({ sym: HEDGE.sym, dir: -1, ...state.hedge.open }, "coin", `${HEDGE.name}(숏)`, state.hedge.open.demo?.stop, new Date(state.hedge.open.time * 1000).toISOString())] : []),
  ];
}

/**
 * 실계좌 확정 손익(USDT). records: OKX positions-history 줄(못 읽었으면 null → 전부 null). total·trades·winRate는 OKX가 보관하는 최근 3개월 기준.
 * dailyLossLeft: 하루 손실 한도까지 남은 여유 = 자산×dailyLoss + 오늘 손익(0 이하면 오늘 새 진입이 멈춘다).
 */
/** since: 앱의 첫 실계좌 주문 시각. 그 전 기록(직접 매매 등)은 성과에서 뺀다. 하루 손실 여유는 차단 기준과 같게 계좌 전체로 센다. */
export function perfOf(account, records, now = Date.now(), since = 0) {
  if (!records) return { today: null, week: null, total: null, trades: null, winRate: null, dailyLossLeft: null };
  const day = 86_400_000, kst = 9 * 3_600_000, midnight = Math.floor((now + kst) / day) * day - kst;
  const sum = (list, from) => list.filter((r) => Number(r.uTime) >= from).reduce((total, r) => total + Number(r.realizedPnl ?? 0), 0);
  // shortcut: 첫 주문 뒤의 직접 매매도 섞인다. 앱 주문만 가리려면 positions-history에 없는 clOrdId를 주문 내역과 맞춰야 한다.
  const ours = records.filter((r) => Number(r.uTime) >= since);
  return {
    today: sum(ours, midnight), week: sum(ours, now - 7 * day), total: sum(ours, 0), trades: ours.length,
    winRate: ours.length ? ours.filter((r) => Number(r.realizedPnl) > 0).length / ours.length : null,
    dailyLossLeft: account?.equity > 0 ? account.equity * LIVE_LIMITS.dailyLoss + sum(records, midnight) : null,
  };
}

let liveCache = { key: null, at: 0, value: null };
/** 화면용 실계좌 읽기(잔고·포지션 + 닫힌 포지션 기록, GET만). 화면이 자주 물어도 1분에 한 번만 나가고, 실패도 그동안은 다시 묻지 않는다. */
function liveView(creds, now) {
  if (liveCache.key !== creds.key || now - liveCache.at >= 60_000) {
    const value = Promise.all([readAccount(creds, now).catch(() => null), closedPositions((path) => okx(creds, "GET", path)).catch(() => null)]).then(([account, records]) => ({ account, records }));
    liveCache = { key: creds.key, at: now, value };
  }
  return liveCache.value;
}

// ---------- 늦은 신호 ----------
// PC가 자다 깨는 등으로 마감 뒤 이만큼 지나 처리하면 새 진입 주문은 내지 않는다(신호만 기록). 청산은 늦어도 한다.
export const LATE = { stockHours: 3, coinHours: 1 };
const PAUSE_ALERT = 10 * 60_000;
const STAGE_ALERT = 15 * 60_000; // 1분 확인의 한 단계가 이만큼 계속 실패하면 한 번 알린다
/** 못 판 포지션을 장부에 다시 넣는다. 청산 결과 필드는 떼고, 다음 실행 때 무조건 다시 정리하도록 pendingExit를 남긴다. */
const unexit = ({ exit, ret, addRet, why, closeFailed, settled, pendingExit, ...position }) => ({ ...position, pendingExit: { why: pendingExit?.why ?? why, since: pendingExit?.since ?? Date.now() } });
/** 정리가 안 끝난 청산: 주문이 실패했거나, 주문 처리가 중간에 끊겨 아직 시도하지 못했다. */
const unsoldOf = (exits) => exits.filter((x) => x.closeFailed || !x.settled);
/**
 * 지난번에 못 판 포지션(pendingExit)은 이번 평가에서 보유로 나와도 청산 대상에 넣는다. closeOf: 포지션 → 지금 종가.
 * 지난번에 못 지운 지정가(cancelFailed)도 아직 대기 중이면 다시 취소 대상에 넣는다.
 */
function forceExits(result, closeOf) {
  const stale = (result.waiting ?? []).filter((c) => c.cancelFailed);
  if (stale.length) (result.cancels.push(...stale), (result.waiting = result.waiting.filter((c) => !c.cancelFailed)));
  for (const p of result.keep.filter((q) => q.pendingExit)) {
    const exit = closeOf(p) ?? p.entry;
    result.exits.push({ ...p, exit, ret: (p.dir ?? 1) * (exit / p.entry - 1), ...addRetOf(p, exit), why: `${p.pendingExit.why} · 지난번에 못 판 것을 다시 정리` });
  }
  for (const list of ["keep", "holding", "adds"]) if (result[list]) result[list] = result[list].filter((p) => !p.pendingExit);
  return result;
}

// ---------- 정기 현황 브리핑 ----------
// 한국 시간 8시(미국 장 마감 주문 뒤)와 20시에 실계좌 보유·평가손익을 보낸다.
export const BRIEF_HOURS = [8, 20];

/** 지금 보낼 브리핑 칸('2026-12-10 20시'), 아직 첫 시각 전이면 null. */
export function briefSlot(now = Date.now()) {
  const kst = new Date(now + 9 * 3_600_000), hour = BRIEF_HOURS.filter((h) => kst.getUTCHours() >= h).at(-1);
  return hour === undefined ? null : `${kst.toISOString().slice(0, 10)} ${hour}시`;
}

/**
 * 브리핑 본문. account: readAccount 결과, labels: instId → 전략 이름, paper: 신호만 있고 실주문이 없는 보유(sym·전략),
 * today: 오늘 확정 손익(null이면 못 읽음), total: 체결 알림이 센 누적 확정 손익.
 */
export function briefing(account, { labels = {}, paper = [], today = null, total = null } = {}) {
  const held = account.positions, upl = held.reduce((sum, p) => sum + p.upl, 0);
  const lines = [`💼 자산 ${account.equity.toFixed(2)} USDT · 주문 가능 ${account.available.toFixed(2)} USDT`];
  lines.push(held.length ? `📦 보유 ${held.length}종목 · 평가손익 ${signed(upl)} USDT` : "📦 보유 없음");
  for (const p of held) {
    const short = p.posSide === "short" || p.pos < 0, sym = p.instId.replace(/-USDT-SWAP$/, "");
    const move = p.markPx && p.avgPx ? (p.markPx / p.avgPx - 1) * (short ? -1 : 1) : null;
    const price = p.markPx ? `${fmt(p.avgPx)} → ${fmt(p.markPx)}${move === null ? "" : ` (${pct(move)})`}` : `@ ${fmt(p.avgPx)}`;
    lines.push(`· ${sym} ${short ? "숏" : "롱"} ${price} · ${signed(p.upl)} USDT${p.lever ? ` · ${p.lever}배` : ""}${labels[p.instId] ? ` · ${labels[p.instId]}` : ""}`);
  }
  if (paper.length) lines.push(`📝 신호만 있고 실주문 없는 보유: ${paper.map((p) => `${p.sym}(${p.name})`).join(", ")}`);
  const sums = [today === null ? null : `오늘 확정 ${signed(today)} USDT`, total === null ? null : `누적 확정 ${signed(total)} USDT`].filter(Boolean);
  if (sums.length) lines.push(`📊 ${sums.join(" · ")}`);
  return lines;
}

/**
 * 계좌 하나의 새 체결(스크리너 종목만)을 찾는다. mark: { since, seen: [ordId], total } (처음이면 지금부터 센다).
 * orders-history는 최근 7일·생성 시각 순이라 오래 걸려 있던 지정가도 잡히도록 날짜로 거르지 않고 ordId로 중복을 뺀다.
 */
export async function newFills(credentials, mark, now = Date.now()) {
  if (!mark) return { mark: { since: now, seen: [], total: 0 }, lines: [] };
  const list = await okx(credentials, "GET", "/api/v5/trade/orders-history?instType=SWAP&state=filled&limit=100");
  const fresh = list.filter((o) => UNIVERSE.has(o.instId) && Number(o.uTime) >= mark.since - 60_000 && !mark.seen.includes(o.ordId)).sort((a, b) => Number(a.uTime) - Number(b.uTime));
  if (!fresh.length) return { mark, lines: [] };
  const lines = [];
  let total = mark.total;
  for (const order of fresh) {
    const { line, net } = await fillLine(order);
    total += net;
    lines.push(line);
  }
  return { mark: { since: Math.max(mark.since, ...fresh.map((o) => Number(o.uTime))), seen: [...mark.seen, ...fresh.map((o) => o.ordId)].slice(-300), total }, lines };
}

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

// ---------- 장부 ↔ 거래소 대조 ----------
const symOf = (id) => id.replace(/-USDT-SWAP$/, "");
/** 거래소의 실제 포지션(거래 키로 읽는다). size: instId → 수량 합, notional: 명목 합(USDT). */
async function exchangeOf(credentials) {
  const size = new Map();
  let notional = 0;
  for (const p of await okx(credentials, "GET", "/api/v5/account/positions?instType=SWAP")) {
    const pos = Math.abs(Number(p.pos || 0));
    if (!pos) continue;
    size.set(p.instId, (size.get(p.instId) ?? 0) + pos);
    notional += Math.abs(Number(p.notionalUsd)) || pos * Number(p.markPx || p.avgPx) * Number((await instrument(symOf(p.instId))).ctVal);
  }
  return { size, notional };
}
/** 실계좌 장부와 거래소 포지션(instId 목록)의 차이. 장부에만 있으면 거래소가 이미 정리했을 수 있고, 거래소에만 있으면 직접 매매했거나 장부가 놓친 것이다. */
export function ledgerDiff(state, ids) {
  const ledger = new Set([...(state.positions ?? []), ...(state.coin?.positions ?? []), ...(state.hedge?.open ? [{ sym: HEDGE.sym, ...state.hedge.open }] : [])].filter((p) => legsOf(p).some((leg) => leg.acct === "live")).map((p) => instId(p.sym)));
  const exchange = new Set(ids);
  return { ledger, exchange, onlyLedger: [...ledger].filter((id) => !exchange.has(id)).map(symOf), onlyExchange: [...exchange].filter((id) => !ledger.has(id)).map(symOf) };
}

/**
 * settings(): { enabled, preset, demoTrading, okx: 모의 키, liveTrading, okxTrade: 실계좌 거래 키, okxRead: 실계좌 읽기 키 }
 * loadState()/saveState(state): { lastDay, lastRun, positions, history, lastReport, coin: { lastBar, positions, pending, lastReport } }
 * broadcast(title, body, photos): 텔레그램·디스코드로 보낸다. photos는 사진 배열의 Promise일 수 있다(글을 먼저 보내고 기다린다). notifyLocal(title, body): 기기 알림(없어도 됨).
 * renderImage(svg) → PNG Buffer: 매수 신호 차트 사진용(없거나 실패하면 글만 보낸다).
 * 주식(미국장 마감 뒤 하루 한 번)과 코인(4시간봉 마감마다)은 같은 상태 파일을 쓰므로 한 줄로 차례차례 돌린다.
 */
export function createScreener({ settings, loadState: readState, saveState, broadcast, notifyLocal, renderImage }) {
  // 1.6.11까지의 장부는 코인 불타기를 하나(added)로 적었다. 읽을 때마다 사다리 목록(adds)으로 옮긴다.
  const loadState = async () => {
    const state = await readState();
    migrateAdds(state?.coin);
    return state;
  };
  /** 불타기한 포지션마다 차트 한 장. bars(sym)는 4시간봉(또는 그 Promise). */
  const addPhotos = (adds, bars) => charts(adds, async (p) => ladderChartSvg(p, await bars(p.sym), presetOf(await settings()).coin?.ladder ?? null), (p) => `${p.sym} 불타기 ${p.adds.length}번째 차트`);
  /** 매수 신호마다 차트 사진 하나. 그리다 실패한 건 빼고 보낸다. */
  async function charts(entries, draw, caption = (e) => `${e.sym} 매수 신호 차트 · 점선은 예상 경로(보장 아님)`) {
    const photos = [];
    for (const e of renderImage ? entries : []) {
      try {
        photos.push({ caption: caption(e), png: await renderImage(await draw(e)) });
      } catch (error) {
        console.error("차트 그림:", error?.message ?? error);
      }
    }
    return photos;
  }
  // 실계좌 읽기 전용 키(없으면 거래 키로 같은 GET)가 있으면 진입 금액을 적는다. 못 읽으면 금액 없이 예전 알림 그대로.
  const account = (config) => {
    const creds = config.okxRead?.key ? config.okxRead : liveCreds(config.okxTrade);
    return creds ? readAccount(creds).catch(() => null) : null;
  };
  let queue = Promise.resolve();
  const serial = (work) => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };

  // 낙폭 차단기: 실계좌 자동매매가 켜져 있을 때만 잰다. 주문 도우미가 자산을 읽을 때 상태를 갱신하고, 여기서 저장·알림한다.
  // 먼저 거래 계정 이체 내역(조회 GET)을 읽어 입출금만큼 고점을 옮긴다. 못 읽으면 조정 없이 그대로 간다.
  const guardOf = async (config, state, now) => {
    if (!(config.liveTrading && config.okxTrade?.key)) return null;
    let breaker = { ...state.breaker };
    try {
      // shortcut: 최근 100건만 본다. 확인 사이(길어야 4시간)에 이체가 100건을 넘으면 before/after로 이어 읽는다.
      breaker = transferStep(breaker, breaker.lastBillTs ? await okx(liveCreds(config.okxTrade), "GET", "/api/v5/account/bills?type=1") : [], now);
    } catch (error) {
      console.error("이체 내역:", error?.message ?? error);
    }
    return { state: breaker, limit: breakerLimit(config), now, alerts: [] };
  };
  const withGuard = (state, guard) => (guard ? { ...state, breaker: guard.state } : state);
  const tellGuard = async (guard) => {
    for (const text of guard?.alerts.splice(0) ?? []) await Promise.resolve(broadcast("ChartDesk 낙폭 차단기", text)).catch(() => {});
  };
  /** 신호 처리 내역(journal) 줄. hold: 주문을 아예 시도하지 않은 이유(늦은 신호·주문 끊김). */
  function journalRows(d, { now, market, nameOf, priceOf, entries, skipped, exits, hold }) {
    const row = (signal, action, rest) => ({ time: now, market, sym: signal.sym, strategy: nameOf(signal), action, ...rest });
    return [
      ...exits.map((x) => {
        const note = d.notes.get(x), leg = legsOf(x).find((demo) => demo.sz);
        return row(x, "exit", note ? { ...note, acct: legsOf(x)[0]?.acct ?? null } : leg ? { result: "ordered", reason: "주문함", acct: leg.acct, size: leg.sz, price: x.exit } : { result: "skipped", reason: "걸린 주문 없음(신호만 기록)", acct: null, price: x.exit });
      }),
      ...entries.map((e) => {
        if (e.demo) return row(e, "entry", { result: "ordered", reason: "주문함", acct: e.demo.acct, size: e.demo.sz, price: priceOf(e) });
        const note = !d.active ? blockNote(d, null) : hold ? { result: "skipped", reason: hold } : d.notes.get(e) ?? { result: "failed", reason: "자동매매 오류" };
        return row(e, "entry", { ...note, acct: d.active, price: priceOf(e) });
      }),
      ...skipped.map((e) => row(e, "entry", { result: "skipped", reason: "자리 없음", acct: d.active, price: priceOf(e) })),
    ];
  }
  const journalOf = (state, rows) => [...(state.journal ?? []), ...rows].slice(-200);

  const orderOf = (credentials, o) => okx(credentials, "GET", `/api/v5/trade/order?instId=${instId(o.sym)}&ordId=${o.demo.ordId}`).then(([order]) => order);
  /** 손절이 거래소에 안 걸려 있으면 따로 건다(restop은 롱 전용). */
  async function protect(t, o) {
    if ((await t.pendingOf(o.sym, o.demo)).length) return true;
    if (o.dir < 0) throw new Error("숏 손절은 자동으로 걸지 못합니다. OKX에서 직접 거세요");
    await t.restop({ sym: o.sym, demo: o.demo, stop: o.stop });
    o.demo.guarded = true;
    return true;
  }

  /**
   * 지정가 대기 주문의 거래소 상태(evaluateCoins의 orders). 부분 체결이면 나머지를 취소하고 체결분만 보유로 넘긴다(demo.sz = 체결 수량, 손절 없으면 따로).
   * 상태를 못 읽거나 나머지 취소에 실패하면 이번 봉은 대기로 둔다.
   */
  async function pendingSync(d, pending = []) {
    const orders = new Map();
    for (const o of pending) {
      const acct = o.demo?.acct ?? "demo", credentials = o.demo?.ordId ? d.creds[acct] : null;
      if (!credentials) continue;
      const status = { state: "live" };
      try {
        let order = await orderOf(credentials, o);
        const t = await d.usable(acct);
        if (order?.state === "partially_filled" && t && (await t.attempt(`부분 체결 ${o.sym} 나머지 취소`, () => t.cancel(o)))) order = await orderOf(credentials, o);
        const part = order?.state === "canceled" && Number(order.accFillSz) > 0;
        if (order?.state === "filled" || part) {
          o.demo.sz = order.accFillSz;
          Object.assign(status, { state: "filled", px: Number(order.avgPx) || undefined });
          if (part && t) await t.attempt(`부분 체결 ${o.sym} ${order.accFillSz}계약만 보유 · 손절 확인`, () => protect(t, o));
        } else if (order?.state === "canceled") status.state = "canceled";
      } catch (error) {
        console.error("지정가 상태:", o.sym, error?.message ?? error);
      }
      orders.set(o.demo.ordId, status);
    }
    return orders;
  }

  /** 방금 취소한 지정가에 체결분이 있으면(취소 직전 체결) 버리지 않고 보유로 적는다. */
  async function cancelledFills(d, result) {
    for (const c of [...result.cancels]) {
      const acct = c.demo?.acct ?? "demo", t = c.demo?.ordId && !c.cancelFailed && d.creds[acct] ? await d.usable(acct) : null;
      const order = t ? await orderOf(d.creds[acct], c).catch(() => null) : null;
      if (!(Number(order?.accFillSz) > 0)) continue;
      const entry = Number(order.avgPx) || c.entry;
      const position = { sym: c.sym, kind: c.kind, dir: c.dir, entry, stop: c.stop, risk: Math.abs(entry - c.stop), best: entry, held: 0, lastBar: result.last, opened: result.last, atr: c.atr, demo: { ...c.demo, sz: order.accFillSz } };
      await t.attempt(`취소한 ${c.sym} 지정가의 체결분 ${order.accFillSz}계약 보유 · 손절 확인`, () => protect(t, position));
      result.cancels.splice(result.cancels.indexOf(c), 1);
      result.fills.push(position);
      result.keep.push(position);
    }
  }

  /**
   * 거래소가 손절·익절로 이미 닫은 포지션을 장부에서 닫는다(state를 그 자리에서 고치고 저장). 거래소 수량이 0이고 우리 예약 주문도 없을 때만.
   * 수량·예약 주문을 못 읽으면 건드리지 않는다. 던지지 않는다.
   */
  async function closedSync(d, state) {
    try {
      const snaps = {}, lines = [];
      const gone = async (sym, demo) => {
        const acct = demo.acct ?? "demo", t = d.creds[acct] ? await d.usable(acct) : null;
        if (!t) return false;
        snaps[acct] ??= exchangeOf(d.creds[acct]);
        if ((await snaps[acct]).size.get(instId(sym)) || (await t.pendingOf(sym, demo)).length) return false;
        // 지정가 진입이 아직 체결 전이면 닫힌 게 아니다(예전 장부가 바이낸스 봉만 보고 보유로 옮긴 경우).
        return !demo.ordId || !["live", "partially_filled"].includes(await orderOf(d.creds[acct], { sym, demo }).then((order) => order?.state, () => "live")); // 못 읽으면 체결 전으로 보고 그대로 둔다
      };
      for (const [list, coin] of [[state.positions ?? [], false], [state.coin?.positions ?? [], true]]) {
        for (const p of [...list]) {
          const demos = legsOf(p).filter((x) => x?.sz);
          let all = demos.length > 0;
          try {
            for (const demo of demos) all &&= await gone(p.sym, demo);
          } catch {
            all = false; // 못 읽으면 그대로 둔다
          }
          if (!all) continue;
          const acct = demos[0].acct ?? "demo", when = new Date().toISOString();
          const last = await okx(d.creds[acct], "GET", `/api/v5/account/positions-history?instType=SWAP&instId=${instId(p.sym)}&limit=1`).then(([h]) => Number(h?.closeAvgPx), () => NaN);
          // 청산가를 못 읽으면 걸어 둔 손절가로 어림한다.
          const exit = last > 0 ? last : p.demo?.stop ?? p.stop ?? p.entry, ret = (p.dir ?? 1) * (exit / p.entry - 1);
          list.splice(list.indexOf(p), 1);
          const row = coin ? { sym: p.sym, kind: p.kind, coin: true, day: new Date(p.opened * 1000).toISOString(), exitDay: when } : { sym: p.sym, kind: p.kind, day: p.day, exitDay: when.slice(0, 10) };
          state.history = [...(state.history ?? []), { ...row, entry: p.entry, exit, ret, why: "거래소 체결" }].slice(-300);
          lines.push(`🧹 ${acct === "live" ? "실계좌" : "모의"} ${p.sym} ${(coin ? COIN_RULES : STRATEGIES)[p.kind]?.name ?? p.kind} · 거래소 손절·익절로 정리됨 · ${fmt(exit)} (${pct(ret)}) · 장부에서 닫았습니다`);
        }
      }
      // 하락장 숏이 거래소 비상 손절로 닫혔으면 장부에서 닫는다(조건이 남아 있으면 다음 봉에 다시 연다).
      const hedge = state.hedge?.open;
      if (hedge?.demo?.sz && (await gone(HEDGE.sym, hedge.demo).catch(() => false))) {
        const exit = await okx(d.creds[hedge.demo.acct ?? "demo"], "GET", `/api/v5/account/positions-history?instType=SWAP&instId=${instId(HEDGE.sym)}&limit=1`).then(([h]) => Number(h?.closeAvgPx), () => NaN);
        const px = exit > 0 ? exit : hedge.demo.stop ?? hedge.entry, ret = -(px / hedge.entry - 1);
        state.hedge = { ...state.hedge, open: null };
        state.history = [...(state.history ?? []), { sym: HEDGE.sym, kind: "hedge", coin: true, day: new Date(hedge.time * 1000).toISOString(), exitDay: new Date().toISOString(), entry: hedge.entry, exit: px, ret, why: "거래소 체결" }].slice(-300);
        lines.push(`🧹 ${hedge.demo.acct === "live" ? "실계좌" : "모의"} BTC ${HEDGE.name} · 거래소 손절로 정리됨 · ${fmt(px)} (${pct(ret)}) · 장부에서 닫았습니다`);
      }
      if (!lines.length) return;
      await saveState(state);
      await Promise.resolve(broadcast("ChartDesk 장부 정리", lines.join("\n"))).catch(() => {});
    } catch (error) {
      console.error("장부 정리:", error?.message ?? error);
    }
  }

  /**
   * 마지막 방어선: 실계좌 새 진입 직전에 거래소의 실제 포지션을 본다. 넣어도 되는 진입만 돌려주고, 막은 진입은 이유를 d.notes(신호 처리 내역)와 알림 줄에 적는다.
   * 명목 합이 자산 × (노출 배수 + 0.5)를 넘으면 모두, 진입할 종목에 장부에 없는 포지션이 있으면 그 종목만 막는다. 포지션을 못 읽어도 막는다.
   */
  async function gate(d, state, config, entries) {
    const t = d.active === "live" && entries.length ? await d.usable("live") : null;
    if (!t) return entries;
    const skip = (list, reason, line) => (list.forEach((e) => d.notes.set(e, { result: "skipped", reason })), t.lines.push(line));
    let held;
    try {
      held = await exchangeOf(d.creds.live);
    } catch (error) {
      skip(entries, "거래소 포지션 조회 실패", `실계좌 포지션을 못 읽어 새 진입을 건너뜁니다: ${error.message}`);
      return [];
    }
    const times = exposureOf(presetOf(config)) + 0.5, cap = t.equity * times;
    if (held.notional > cap) {
      skip(entries, "거래소 노출 초과", `⚠️ 실계좌 실제 포지션 합 ${held.notional.toFixed(2)} USDT가 한도 ${cap.toFixed(2)} USDT(자산의 ${times.toFixed(1)}배)를 넘어 새 진입을 건너뜁니다. OKX에서 확인하세요`);
      return [];
    }
    const { ledger } = ledgerDiff(state, []);
    const stray = entries.filter((e) => held.size.has(instId(e.sym)) && !ledger.has(instId(e.sym)));
    if (stray.length) skip(stray, "장부 밖 포지션", `⚠️ ${[...new Set(stray.map((e) => e.sym))].join(", ")}: 거래소에 장부에 없는 포지션이 있어 새 진입을 건너뜁니다. OKX에서 확인하세요`);
    return entries.filter((e) => !stray.includes(e));
  }

  /** 앱 시작 때 한 번: 거래소가 닫은 포지션을 장부에서 정리하고, 실계좌 장부와 거래소가 그래도 다르면 알린다. */
  const reconcile = () => serial(async () => {
    const config = await settings(), credentials = liveCreds(config.okxTrade);
    if (!credentials) return null;
    const state = await loadState();
    await closedSync(desk(config, presetOf(config)), state);
    const diff = ledgerDiff(state, [...(await exchangeOf(credentials)).size.keys()]);
    if (diff.onlyLedger.length || diff.onlyExchange.length) {
      await broadcast("ChartDesk 시작 점검", ["🔎 앱 시작 · 실계좌 장부와 거래소가 다릅니다",
        diff.onlyLedger.length ? `· 장부에만 있음: ${diff.onlyLedger.join(", ")} (예약 주문만 남았거나 조회가 덜 됨)` : null,
        diff.onlyExchange.length ? `· 거래소에만 있음: ${diff.onlyExchange.join(", ")} (직접 매매했거나 앱이 모르는 포지션 · 이 종목은 새로 사지 않습니다)` : null].filter(Boolean).join("\n"));
    }
    return diff;
  });

  /**
   * 하락장 숏(C) 한 봉. 조건이 서면 BTC를 자산의 hedge.size만큼 숏, 풀리면 정리한다. 주문 계좌는 새 진입과 같은 규칙(d.active)이고,
   * 자동매매가 꺼져 있으면 장부(종이)로만 들고 간다. 주문이 실패하면 열지 않고 다음 봉에 다시 본다. 정리가 실패하면 들고 있다가 다시 정리한다.
   * view가 없거나 늦은 봉(stale)이면 아무것도 바꾸지 않는다. btcLong: 코인 전략이 BTC 롱을 들고 있으면 넷 모드 상쇄를 피해 열지 않는다.
   */
  async function hedgeStep(d, state, view, preset, { now, hold, btcLong }) {
    const h = { ...state.hedge }, lines = [], rows = [], history = [];
    const row = (action, rest) => rows.push({ time: now, market: "coin", sym: HEDGE.sym, strategy: HEDGE.name, action, ...rest });
    if (!view || view.stale) {
      if (h.open || preset.hedge) lines.push(`⚠️ ${HEDGE.name}: BTC 긴 봉을 못 받아 이번 봉은 그대로 둡니다`);
      return { hedge: h, lines, rows, history };
    }
    const want = Boolean(preset.hedge && view.want), open = h.open;
    if (open && !want) {
      const why = preset.hedge ? `BTC ${fmt(view.close)}가 200일선 ${fmt(view.ma)} 위이거나 200일선이 오름` : "스타일을 바꿈";
      let done = true;
      if (open.demo?.sz) {
        const acct = open.demo.acct ?? "demo", t = noKey(d, acct, HEDGE.sym, "정리") ? null : await d.usable(acct);
        done = Boolean(t && (await t.attempt(`${HEDGE.name} 정리 BTC ${open.demo.sz}계약`, () => t.close({ sym: HEDGE.sym, dir: -1, demo: open.demo }))));
      }
      const ret = -(view.close / open.entry - 1);
      if (!done) {
        lines.push(`⚠️ ${HEDGE.name} 정리 실패 · 다음 봉에 다시 정리합니다. OKX에서 확인하세요`);
        row("exit", { result: "failed", reason: "정리 주문 실패", acct: open.demo.acct ?? null, price: view.close });
        return { hedge: h, lines, rows, history };
      }
      h.open = null;
      history.push({ sym: HEDGE.sym, kind: "hedge", coin: true, day: new Date(open.time * 1000).toISOString(), exitDay: new Date(view.time * 1000).toISOString(), entry: open.entry, exit: view.close, ret, why });
      lines.push(`🐻 ${HEDGE.name} 정리 · BTC ${fmt(open.entry)} → ${fmt(view.close)} · ${pct(ret)} · ${why}`);
      row("exit", open.demo?.sz ? { result: "ordered", reason: "주문함", acct: open.demo.acct, size: open.demo.sz, price: view.close } : { result: "skipped", reason: "걸린 주문 없음(신호만 기록)", acct: null, price: view.close });
    } else if (!open && want) {
      const size = preset.hedge.size, title = `${HEDGE.name} · BTC ${fmt(view.close)} · 자산의 ${Math.round(size * 100)}% · 200일선 ${fmt(view.ma)} 아래이고 내려가는 중`;
      if (btcLong) {
        lines.push(`⏸ ${title} · BTC 롱을 들고 있어 그 포지션이 끝난 뒤 엽니다`);
        return { hedge: h, lines, rows, history };
      }
      if (d.active && hold) {
        lines.push(`⏸ ${title} · ${hold}라 이번 봉엔 주문하지 않고 다음 봉에 다시 봅니다`);
        row("entry", { result: "skipped", reason: hold, acct: d.active, price: view.close });
        return { hedge: h, lines, rows, history };
      }
      let demo = null;
      if (d.active) {
        const t = await d.usable(d.active);
        if (t && (await t.underLossLimit())) demo = await t.attempt(`${HEDGE.name} BTC`, () => t.open({ sym: HEDGE.sym, dir: -1, price: view.close, sl: view.close * (1 + HEDGE.emergencyStop), size, maxLever: HEDGE.lever }));
        if (!demo) {
          const note = t ? (t.blocked ? { result: "skipped", reason: t.blocked } : failNote(t)) : { result: "failed", reason: "계좌 연결 실패" };
          lines.push(`⚠️ ${title} · 주문 못 함(${note.reason}) · 다음 봉에 다시 봅니다`);
          row("entry", { ...note, acct: d.active, price: view.close });
          return { hedge: h, lines, rows, history };
        }
        await d.checkpoint?.();
      }
      h.open = { entry: view.close, time: view.time, ...(demo ? { demo } : {}) };
      lines.push(`🐻 ${title}${demo ? "" : " (신호만 기록)"}`);
      row("entry", demo ? { result: "ordered", reason: "주문함", acct: demo.acct, size: demo.sz, price: view.close } : { result: "skipped", reason: "자동매매 꺼짐", acct: null, price: view.close });
    } else if (open) lines.push(`🐻 ${HEDGE.name} 보유 · BTC ${fmt(open.entry)} → ${fmt(view.close)} (${pct(-(view.close / open.entry - 1))})`);
    return { hedge: h, lines, rows, history };
  }

  async function stocks({ manual }) {
    const config = await settings();
    const state = await loadState();
    const base = presetOf(config);
    const now = Date.now();
    const spy = await loadDaily("SPY", now);
    const session = dayOf(spy.at(-1).time);
    // 야후가 마지막 날 종가를 잠깐 비우면 하루 전 날짜가 나온다. 그때 거꾸로 가서 지난 신호로 사지 않도록 더 새로운 날만 처리한다.
    const fresh = !state.lastDay || session > state.lastDay;
    if (!fresh && !manual) return { fresh: false, session };
    // 처음 켰을 때는 지난 마감의 신호로 늦게 사지 않도록 날짜만 적고 다음 마감부터 알린다.
    if (!state.lastDay && !manual) {
      await saveState({ ...state, lastDay: session, lastRun: now, positions: [] });
      return { fresh: true, session, started: true };
    }
    // VIX 확대(B): 전날 VIX 종가가 기준을 넘으면 오늘 주식 진입 비중을 키운다. 못 읽으면 평소 비중.
    let vix = null;
    if (base.vix) vix = await loadDaily("^VIX", now).then((bars) => vixBefore(bars, session), () => null);
    const boost = base.vix && vix > base.vix.above ? base.vix.mult : 1;
    const preset = boost > 1 ? { ...base, size: base.size * boost } : base;
    const vixLine = base.vix ? (vix === null ? "⚠️ VIX를 못 읽어 평소 비중으로 삽니다" : `🌡 전날 VIX ${vix.toFixed(1)}${boost > 1 ? ` > ${base.vix.above} · 오늘 주식 진입 ${boost}배(자산의 ${Math.round(preset.size * 100)}%)` : ` (${base.vix.above} 넘으면 주식 진입 ${base.vix.mult}배)`}`) : null;
    const guard = await guardOf(config, state, now), d = desk(config, preset, guard);
    if (!manual) await closedSync(d, state);
    const taken = preset.coin ? 0 : coinSlots(state);
    const [{ series, failed }, prices] = await Promise.all([loadAll(now), okxPrices()]);
    const result = forceExits(evaluate(series, state.positions ?? [], preset, session, taken), (p) => series[p.sym]?.at(-1)?.close);
    // 지금 확인(manual)은 주문 없이 미리보기만. 주문은 자동 확인만 낸다.
    if (manual || !fresh || !state.lastDay) return { fresh: false, session, preview: [formatReport({ session, result, preset, prices, taken, account: await account(config), auto: Boolean(desk(config, preset).active) }), vixLine].filter(Boolean).join("\n"), failed };

    const stopLines = Object.fromEntries(result.holding.filter((h) => h.stopLine).map((h) => [h.sym, h.stopLine]));
    const lateHours = (now / 1000 - (spy.at(-1).time + 6.5 * 3600)) / 3600; // 일봉 시각은 09:30 개장, 정규장은 6시간 30분
    const late = lateHours > LATE.stockHours;
    // 주문 전에 '주문 중'을 적어 둔다. 주문 뒤 저장 전에 앱이 꺼졌다 켜지면 같은 마감으로 다시 사지 않는다.
    const cut = state.ordering?.stock === session;
    const ordering = { ...state.ordering, stock: session };
    await saveState({ ...state, ordering });
    // 장부: 보유 + 못 판 것 + 새 매수. all이 아니면(주문 도중 저장) 실제로 주문이 들어간 매수만 넣는다.
    const ledger = (all) => {
      const unsold = unsoldOf(result.exits);
      return {
        positions: [...result.keep, ...unsold.map(unexit), ...result.entries.filter((e) => all || e.demo).map((e) => ({ sym: e.sym, kind: e.kind, day: e.day, lastDay: e.day, entry: e.price, held: 0, ...(e.kind === "ibs" ? { tp: e.target + STRATEGIES.ibs.limitAtr * e.atr } : {}), ...(e.demo ? { demo: e.demo } : {}) }))],
        history: [...(state.history ?? []), ...result.exits.filter((x) => !unsold.includes(x)).map(({ sym, kind, day, lastDay, entry, exit, ret, why }) => ({ sym, kind, day, exitDay: lastDay, entry, exit, ret, why }))].slice(-300),
      };
    };
    // 주문이 성공할 때마다 장부를 저장한다. 마감 날짜(lastDay)는 그대로라, 여기서 앱이 끊기면 다음에 같은 마감을 다시 보되
    // 주문 정보(demo)는 남아 있고 새 매수는 '주문 중' 표시(cut)로 건너뛰며 못 끝낸 매도는 pendingExit로 다시 정리한다.
    d.checkpoint = () => Promise.resolve(saveState({ ...state, ordering, ...ledger(false) })).catch((error) => console.error("장부 중간 저장:", error?.message ?? error));
    const demo = await stockOrders(d, { exits: result.exits, entries: late || cut ? [] : await gate(d, state, config, result.entries), keep: result.keep, stopLines, prices })
      .then(() => d.summary(), (error) => ({ lines: [`자동매매 오류: ${error.message}`] }));
    const rows = journalRows(d, { now, market: "stock", nameOf: (s) => STRATEGIES[s.kind].name, priceOf: (e) => prices[e.sym] ?? e.price, entries: result.entries, skipped: result.skipped, exits: result.exits, hold: late ? "늦은 신호" : cut ? "주문 끊김" : null });
    const outcome = verdict(d.active, rows, demo?.lines);
    let report = `${outcome ? `${outcome.line}\n` : ""}${formatReport({ session, result, preset, prices, demo, taken, account: await account(config), auto: Boolean(d.active) })}`;
    if (vixLine) report += `\n${vixLine}`;
    if (cut && result.entries.length && d.active) report += "\n⚠️ 이 마감의 주문 처리가 지난번에 중간에 끊겨, 중복 주문을 막으려고 새 매수는 건너뜁니다. OKX에서 확인하세요.";
    if (late && result.entries.length && d.active) report += `\n⏰ 마감 뒤 ${Math.floor(lateHours)}시간이 지나 새 매수 주문은 내지 않았습니다(신호만 기록). PC가 잠들어 있었을 수 있습니다.`;
    const unsold = unsoldOf(result.exits);
    if (unsold.length) report += `\n⚠️ 매도 주문 실패: ${unsold.map((x) => x.sym).join(", ")}. 장부에 남겨 두고 다음 마감에 조건이 바뀌어도 다시 매도합니다. OKX에서 확인하세요.`;
    if (failed.length) report += `\n일봉을 못 받은 종목: ${failed.join(", ")}`;
    const { positions, history } = ledger(true);
    const journal = journalOf(state, rows);
    // 실계좌가 켜져 있고 아무 일도 없는 날은 보고를 보내지 않고, 다음 브리핑에 한 줄로 적는다(quietDay).
    const quiet = d.active === "live" && !rows.length && !failed.length && !outcome.warn;
    await saveState(withGuard({ ...state, lastDay: session, lastRun: now, positions, history, journal, lastReport: report, ...(quiet ? { quietDay: session } : {}) }, guard));
    await tellGuard(guard);
    if (quiet) return { fresh: true, session, report };
    const title = `ChartDesk 주식선물 신호 · ${outcome?.warn ? "⚠️ " : ""}매수 ${result.entries.length} 매도 ${result.exits.length}`;
    const sent = await broadcast(title, report, charts(result.entries, (e) => stockChartSvg(e, series[e.sym])));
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
    const preset = presetOf(config);
    const { series, failed } = await loadCoins(now);
    if (!series.BTC) throw new Error("BTC 4시간봉을 받지 못했습니다");
    // 하락장 숏(C): 1200봉 평균에 봉이 더 필요해 BTC만 따로 길게 받는다. 못 받으면 이번 봉은 숏을 그대로 둔다(열지도 닫지도 않음).
    const hedgeBars = preset.hedge || state.hedge?.open ? await loadCoin(HEDGE.sym, now, HEDGE.bars).catch(() => null) : null;
    const hedgeView = hedgeWant(hedgeBars);
    if (hedgeView && hedgeView.time !== series.BTC.at(-1).time) hedgeView.stale = true;
    const shorting = Boolean(state.hedge?.open || (preset.hedge && hedgeView?.want));
    const shared = !preset.coin, coinPreset = preset.coin ? { ...preset, ...preset.coin } : preset;
    const guard = await guardOf(config, state, now), d = desk(config, coinPreset, guard);
    if (!manual) await closedSync(d, state);
    const result = forceExits(evaluateCoins(series, { ...book, hedge: shorting }, coinPreset.max, shared ? state.positions?.length ?? 0 : 0, coinPreset.ladder ?? null, manual ? null : await pendingSync(d, book.pending)), (p) => series[p.sym]?.at(-1)?.close);
    const used = () => (shared ? state.positions?.length ?? 0 : 0) + result.keep.reduce((sum, p) => sum + 1 + (p.adds?.length ?? 0), 0) + result.waiting.length + result.entries.length;
    const hedgeNote = () => (state.hedge?.open ? `🐻 ${HEDGE.name} 보유 · BTC 진입 ${fmt(state.hedge.open.entry)}${hedgeView ? ` → ${fmt(hedgeView.close)} (${pct(-(hedgeView.close / state.hedge.open.entry - 1))})` : ""}` : preset.hedge && hedgeView ? `🐻 ${HEDGE.name}: ${hedgeView.want ? "조건 충족" : `대기(BTC ${fmt(hedgeView.close)} · 200일선 ${fmt(hedgeView.ma)})`}` : null);
    if (manual || !fresh || !book.lastBar) return { fresh: false, lastBar, preview: [formatCoinReport(result, used(), preset, await account(config), Boolean(desk(config, coinPreset).active)), hedgeNote()].filter(Boolean).join("\n"), failed };

    const lateHours = (now / 1000 - (result.last + BAR)) / 3600;
    const late = lateHours > LATE.coinHours;
    const cut = state.ordering?.coin === result.last;
    const ordering = { ...state.ordering, coin: result.last };
    await saveState({ ...state, ordering });
    // 장부: all이 아니면(주문 도중 저장) 실제로 주문이 들어간 진입만 넣는다. 못 끝낸 청산·취소는 장부에 남는다.
    const ledger = (all) => {
      const opened = result.entries.filter((e) => all || e.demo).map((e) => openFromEntry(e, result.last)), unsold = unsoldOf(result.exits);
      return {
        positions: [...result.keep, ...unsold.map(unexit), ...opened.filter((p) => p.cancel === undefined)],
        pending: [...result.waiting, ...result.cancels.filter((c) => c.cancelFailed || !c.settled).map(({ settled, ...c }) => ({ ...c, cancelFailed: true })), ...opened.filter((p) => p.cancel !== undefined)],
        history: [...(state.history ?? []), ...result.exits.filter((x) => !unsold.includes(x)).map((x) => ({ sym: x.sym, kind: x.kind, coin: true, day: new Date(x.opened * 1000).toISOString(), exitDay: new Date(x.lastBar * 1000).toISOString(), entry: x.entry, exit: x.exit, ret: x.ret, ...(x.adds?.length ? { addRet: x.addRet, adds: x.adds.length } : {}), why: x.why }))].slice(-300),
      };
    };
    // 주문이 성공할 때마다 장부를 저장한다(봉 시각 lastBar는 그대로). 끊기면 다음에 같은 봉을 다시 보되 주문 정보는 남아 있다.
    d.checkpoint = () => {
      const { history, ...rest } = ledger(false);
      return Promise.resolve(saveState({ ...state, ordering, coin: { ...book, ...rest }, history })).catch((error) => console.error("장부 중간 저장:", error?.message ?? error));
    };
    const demo = await coinOrders(d, late || cut ? { ...result, entries: [], noAdds: true } : { ...result, entries: await gate(d, state, config, result.entries) }).then(() => cancelledFills(d, result)).then(() => d.summary(), (error) => ({ lines: [`자동매매 오류: ${error.message}`] }));
    const hedged = await hedgeStep(d, state, hedgeView, preset, { now, hold: late ? "늦은 신호" : cut ? "주문 끊김" : null, btcLong: [...result.keep, ...result.waiting, ...result.entries].some((p) => p.sym === HEDGE.sym && p.dir > 0) })
      .catch((error) => ({ hedge: state.hedge, lines: [`⚠️ ${HEDGE.name} 처리 오류: ${error.message}`], rows: [], history: [] }));
    const { history, ...rest } = ledger(true), unsold = unsoldOf(result.exits);
    const coin = { lastBar: result.last, ...rest };
    let report = formatCoinReport(result, used(), preset, await account(config), Boolean(d.active));
    if (hedged.lines.length) report += `\n${hedged.lines.join("\n")}`;
    if (demo) report += `\n${demo.lines.join("\n")}`;
    const held = result.entries.length + result.adds.length; // 건너뛴 새 진입·불타기
    if (cut && held && d.active) report += "\n⚠️ 이 봉의 주문 처리가 지난번에 중간에 끊겨, 중복 주문을 막으려고 새 진입·불타기는 건너뜁니다. OKX에서 확인하세요.";
    if (late && held && d.active) report += `\n⏰ 봉 마감 뒤 ${Math.floor(lateHours)}시간이 지나 새 진입·불타기 주문은 내지 않았습니다(신호만 기록).`;
    if (unsold.length) report += `\n⚠️ 청산 주문 실패: ${unsold.map((x) => x.sym).join(", ")}. 장부에 남겨 두고 다음 봉에 조건이 바뀌어도 다시 청산합니다. OKX에서 확인하세요.`;
    const uncancelled = result.cancels.filter((c) => c.cancelFailed || !c.settled);
    if (uncancelled.length) report += `\n⚠️ 지정가 취소 실패: ${uncancelled.map((c) => c.sym).join(", ")}. 대기 목록에 남겨 두고 다음 봉에 다시 취소합니다. OKX에서 확인하세요.`;
    if (failed.length) report += `\n4시간봉을 못 받은 코인: ${failed.join(", ")}`;
    const happened = result.exits.length + result.fills.length + result.cancels.length + result.entries.length + hedged.rows.length;
    const rows = [...journalRows(d, { now, market: "coin", nameOf: (s) => COIN_RULES[s.kind]?.name ?? s.kind, priceOf: (e) => e.entry, entries: result.entries, skipped: result.skipped, exits: result.exits, hold: late ? "늦은 신호" : cut ? "주문 끊김" : null }), ...hedged.rows];
    const outcome = verdict(d.active, rows, demo?.lines, !happened && !rows.length);
    if (outcome) report = `${outcome.line}\n${report}`;
    coin.lastReport = report;
    const journal = journalOf(state, rows);
    await saveState(withGuard({ ...state, coin, history: [...history, ...hedged.history].slice(-300), journal, hedge: hedged.hedge }, guard));
    await tellGuard(guard);
    // 4시간마다 오므로 새 일이 있거나 직접 확인할 것이 있을 때만 알린다.
    if (!happened && !outcome?.warn) return { fresh: true, lastBar, report };
    const title = `ChartDesk 코인 신호 · ${outcome?.warn ? "⚠️ " : ""}진입 ${result.entries.length} 청산 ${result.exits.length}${!state.hedge?.open && hedged.hedge.open ? ` · ${HEDGE.name} 진입` : state.hedge?.open && !hedged.hedge.open ? ` · ${HEDGE.name} 정리` : ""}`;
    // 하락장 숏을 새로 열거나 정리한 봉이면 그 차트도 한 장 붙인다.
    const hedgePhoto = async () => {
      const opened = !state.hedge?.open && hedged.hedge.open, closed = hedged.history[0];
      if (!renderImage || !hedgeBars || !(opened || closed)) return [];
      try {
        return [{ caption: `BTC ${HEDGE.name} ${opened ? "진입" : "정리"} 차트`, png: await renderImage(hedgeChartSvg(opened || state.hedge.open, hedgeBars, closed)) }];
      } catch (error) {
        console.error("차트 그림:", error?.message ?? error);
        return [];
      }
    };
    const sent = await broadcast(title, report, Promise.all([charts(result.entries, (e) => coinChartSvg(e, series[e.sym])), addPhotos(result.adds, (sym) => series[sym]), hedgePhoto()]).then((all) => all.flat()));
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
    const preset = presetOf(config), coinPreset = preset.coin ? { ...preset, ...preset.coin } : preset;
    const minutes = {};
    for (const sym of syms) minutes[sym] = (await loadMinutes(sym).catch(() => [])).filter((m) => m.time >= book.lastBar + BAR);
    const free = coinPreset.max - (preset.coin ? 0 : state.positions?.length ?? 0) - book.positions.reduce((sum, p) => sum + 1 + (p.adds?.length ?? 0), 0) - (book.pending?.length ?? 0);
    const { alerts, adds } = watchCoins(book, minutes, { ladder: coinPreset.ladder ?? null, free });
    if (!alerts.length) return;
    let lines = alerts, guard = null;
    if (adds.length) {
      guard = await guardOf(config, state, Date.now());
      const d = desk(config, coinPreset, guard);
      const demo = await coinOrders(d, { exits: [], cancels: [], keep: adds, entries: [] }).then(() => d.summary(), (error) => ({ lines: [`자동매매 오류: ${error.message}`] }));
      if (demo) lines = [...alerts, ...demo.lines];
    }
    await saveState(withGuard({ ...state, coin: book }, guard));
    await tellGuard(guard);
    const title = `ChartDesk 코인 가격 도달 · ${alerts.length}건`;
    await broadcast(title, lines.join("\n"), addPhotos(adds, (sym) => loadCoin(sym, Date.now())));
    notifyLocal?.(title, alerts.join(" · "));
  }

  /** manual: 지금 확인. 이미 처리한 봉이면 상태와 주문은 그대로 두고 미리보기만 돌려준다. */
  const run = ({ manual = false } = {}) => serial(async () => ({ stocks: await stocks({ manual }), coins: await coins({ manual }) }));

  /** 거래소에서 실제로 체결된 주문(진입·손절·익절·신호 청산)을 찾아 계좌별로 알린다. 손익은 OKX가 계산한 값에 수수료를 더한 것. */
  async function fills() {
    const config = await settings();
    const creds = { live: liveCreds(config.okxTrade), demo: demoCreds(config.okx) };
    const state = await loadState();
    const marks = { ...(state.fills ?? {}) };
    let changed = false;
    for (const acct of ["live", "demo"]) {
      if (!creds[acct]) continue;
      const found = await newFills(creds[acct], marks[acct]).catch((error) => (console.error("체결 확인:", error?.message ?? error), null));
      if (!found || found.mark === marks[acct]) continue;
      marks[acct] = found.mark;
      changed = true;
      if (!found.lines.length) continue;
      const today = acct === "live" ? await realizedToday(creds.live).catch(() => null) : null;
      found.lines.push(`누적 확정 손익 ${signed(found.mark.total)} USDT${today === null ? "" : ` · 오늘 ${signed(today)} USDT`}`);
      const title = `ChartDesk ${acct === "live" ? "실계좌" : "모의"} 체결 · ${found.lines.length - 1}건`;
      await broadcast(title, found.lines.join("\n"));
      notifyLocal?.(title, found.lines[0]);
    }
    if (changed) await saveState({ ...(await loadState()), fills: marks });
  }

  /** 정해진 시각마다 실계좌 현황을 한 번 보낸다. 거래 키가 없으면 보내지 않는다. */
  /** force: 텔레그램 /현황처럼 시각과 상관없이 지금 보낸다(보낸 칸 기록은 건드리지 않음). */
  async function brief(now = Date.now(), { force = false } = {}) {
    const slot = briefSlot(now), state = await loadState();
    if (!force && (!slot || state.briefed === slot)) return;
    const config = await settings(), creds = liveCreds(config.okxTrade);
    if (!creds) return force ? broadcast("ChartDesk 실계좌 현황", "실계좌 거래 키가 연결돼 있지 않습니다.") : undefined;
    const account = await readAccount(creds, now);
    await closedSync(desk(config, presetOf(config)), state);
    const labels = {}, paper = [];
    for (const p of state.positions ?? []) {
      const name = STRATEGIES[p.kind]?.name ?? p.kind;
      if (p.demo?.acct === "live") labels[instId(p.sym)] = name;
      else paper.push({ sym: p.sym, name });
    }
    for (const p of state.coin?.positions ?? []) if (legsOf(p).some((leg) => leg.acct === "live")) labels[instId(p.sym)] = `코인 ${COIN_RULES[p.kind]?.name ?? p.kind}${p.adds?.length ? ` +불타기 ${p.adds.length}` : ""}`;
    if (state.hedge?.open?.demo?.acct === "live") labels[instId(HEDGE.sym)] = HEDGE.name;
    const today = await realizedToday(creds, now).catch(() => null);
    const lines = briefing(account, { labels, paper, today, total: state.fills?.live?.total ?? null });
    if (!force && state.quietDay) lines.push(`💤 주식 ${state.quietDay} 미국장 마감: 신호 없음`);
    // 장부와 거래소 대조. 장부에만 있으면 거래소 손절·익절로 이미 정리됐을 수 있고, 거래소에만 있으면 직접 매매했거나 장부가 놓친 것이다.
    const { ledger, exchange, onlyLedger, onlyExchange } = ledgerDiff(state, account.positions.map((p) => p.instId));
    lines.push(onlyLedger.length || onlyExchange.length ? "🔎 장부·거래소 대조: 다름" : `🔎 장부·거래소 대조: 일치 (${ledger.size}종목)`);
    if (onlyLedger.length) lines.push(`· 장부에만 있음: ${onlyLedger.join(", ")} (거래소 손절·익절로 이미 정리됐을 수 있음)`);
    if (onlyExchange.length) lines.push(`· 거래소에만 있음: ${onlyExchange.join(", ")} (직접 매매했거나 앱이 모르는 포지션)`);
    // 보호 주문 점검: 장부의 실계좌 포지션마다 우리가 건 손절·추적(IBS는 매도 지정가)이 거래소에 실제로 남아 있는지 본다.
    // 거래소에 없는 포지션은 위 대조에서 이미 알렸으므로 뺀다. 주문 도우미가 자산을 읽으면서 낙폭 차단기도 같이 갱신한다.
    const guard = await guardOf(config, state, now);
    const t = await desk(config, presetOf(config), guard).of("live");
    const guarded = [
      ...(state.positions ?? []).map((p) => ({ sym: p.sym, demo: p.demo, what: p.kind === "ibs" ? "매도 지정가" : "손절" })),
      ...(state.coin?.positions ?? []).flatMap((p) => [{ sym: p.sym, demo: p.demo, what: "손절" }, ...(p.adds ?? []).map((a, k) => ({ sym: `${p.sym} 불타기분 ${k + 1}`, id: p.sym, demo: a.demo, what: "손절" }))]),
      ...(state.hedge?.open ? [{ sym: `BTC ${HEDGE.name}`, id: HEDGE.sym, demo: state.hedge.open.demo, what: "비상 손절" }] : []),
    ].filter((g) => g.demo?.acct === "live" && exchange.has(instId(g.id ?? g.sym)));
    if (t.failed) lines.push(`🛡 보호 주문 조회 실패: ${t.lines[0]}`);
    else if (guarded.length) {
      let ok = 0, unread = 0;
      for (const g of guarded) {
        try {
          if (g.demo.guarded && (await t.pendingOf(g.id ?? g.sym, g.demo)).length) ok++;
          else lines.push(`⚠️ ${g.sym} ${g.what} 주문 없음`);
        } catch (error) {
          if (!unread++) lines.push(`🛡 보호 주문 조회 실패: ${error.message}`);
        }
      }
      if (ok === guarded.length) lines.push(`🛡 보호 주문 ${ok}개 정상`);
    }
    const view = guard && breakerView(config, { breaker: guard.state });
    if (view) lines.push(`📉 고점 ${view.peak.toFixed(2)} USDT 대비 −${(view.drawdown * 100).toFixed(1)}% (차단 한도 −${view.limit * 100}%)${view.tripped ? " · 🧯 차단 중: 새 진입 멈춤, 다시 시작은 /재개" : ""}`);
    if (!config.enabled && ledger.size) lines.push("⚠️ 스크리너가 꺼져 있어 신호 청산(IBS 5일 정리 등)을 하지 않습니다. 거래소에 걸린 손절·익절만 작동합니다.");
    if (!force || guard) await saveState(withGuard({ ...(await loadState()), ...(force ? {} : { briefed: slot, quietDay: undefined }) }, guard));
    await tellGuard(guard);
    await broadcast(`ChartDesk 실계좌 현황 · ${force ? "지금" : slot.slice(5).replace("-", "/")}${config.liveTrading ? "" : " (자동매매 꺼짐)"}`, lines.join("\n"));
  }

  /** 월요일 8시 브리핑 뒤에 따로 보내는 실거래 대 백테스트 주간 보고(screener-weekly.mjs). */
  const weekly = createWeekly({ settings, loadState, saveState, broadcast, get: (key, path) => okx(liveCreds(key), "GET", path) });

  /** 실계좌 자동매매를 멈출 때 closeAll이면 실계좌로 연 우리 포지션을 시장가로 정리하고 대기 지정가를 지운다. */
  const stopLive = ({ closeAll = false } = {}) => serial(async () => {
    if (!closeAll) return [];
    const config = await settings();
    const d = desk({ okxTrade: config.okxTrade }, PRESETS.balanced);
    const t = await d.usable("live");
    if (!t) return ["실계좌 거래 키가 없거나 연결하지 못해 정리하지 못했습니다"];
    const state = await loadState();
    const mine = (p) => p.demo?.acct === "live";
    // 정리에 성공한 것만 주문 정보를 지운다. 실패한 건 남겨 두어 다시 누르거나 다음 확인 때 정리할 수 있게 한다.
    for (const p of (state.positions ?? []).filter(mine)) {
      if (await t.attempt(`정리 ${p.sym}`, () => t.close({ sym: p.sym, dir: 1, demo: p.demo }))) delete p.demo;
    }
    for (const p of state.coin?.positions ?? []) {
      for (const a of p.adds ?? []) if (a.demo?.acct === "live" && (await t.attempt(`정리 ${p.sym} 불타기분`, () => t.close({ ...p, demo: a.demo })))) delete a.demo;
      if (mine(p) && (await t.attempt(`정리 ${p.sym}`, () => t.close(p)))) delete p.demo;
    }
    const hedge = state.hedge?.open;
    if (mine(hedge ?? {}) && (await t.attempt(`정리 BTC ${HEDGE.name}`, () => t.close({ sym: HEDGE.sym, dir: -1, demo: hedge.demo })))) delete hedge.demo;
    for (const c of (state.coin?.pending ?? []).filter(mine)) {
      if (await t.attempt(`지정가 취소 ${c.sym}`, () => t.cancel(c))) delete c.demo;
    }
    await saveState(state);
    return t.lines;
  });

  /** 낙폭 차단기 다시 시작: 고점을 지금 자산으로 다시 잡고 차단을 푼다. 자산을 못 읽으면 던진다(그대로 둔다). */
  const resetBreaker = () => serial(async () => {
    const config = await settings(), creds = liveCreds(config.okxTrade);
    if (!creds) throw new Error("실계좌 거래 키가 연결돼 있지 않습니다");
    const { equity } = await demoAccount(creds);
    if (!(equity > 0)) throw new Error("실계좌 자산을 읽지 못했습니다");
    const state = await loadState(), was = Boolean(state.breaker?.tripped);
    const breaker = { peak: equity, equity, warned: false, tripped: false, trippedAt: null };
    await saveState({ ...state, breaker });
    await Promise.resolve(broadcast("ChartDesk 낙폭 차단기", `▶ 낙폭 차단기 다시 시작${was ? " · 실계좌 새 진입을 다시 허용합니다" : ""}\n고점을 지금 자산 ${equity.toFixed(2)} USDT로 다시 잡았습니다 (한도 −${breakerLimit(config) * 100}%).`)).catch(() => {});
    return { was, breaker: breakerView(config, { breaker }) };
  });

  let lastStockCheck = 0;
  // 1분마다 도는 확인이 오래 끊겼으면(PC 절전·종료 등) 한 번 알린다. 텔레그램이 조용한 이유를 구분할 수 있게.
  let lastTick = 0, lastTickSaved = 0;
  // 단계별 실패 기록 { 이름: { since, alerted } }. 장부(state.stages)에도 적어, 재시작해도 같은 알림을 다시 보내지 않는다.
  let stages = null;
  /** 확인 한 단계. 던져도 다음 단계는 계속 돈다. 15분 넘게 계속 실패하면 한 번, 그 뒤 복구되면 한 번 알린다. */
  async function stage(name, work, now) {
    let failure = null;
    try {
      await serial(work);
    } catch (error) {
      failure = String(error?.message ?? error);
      console.error(`${name}:`, failure);
    }
    await serial(async () => {
      stages ??= (await loadState()).stages ?? {};
      const was = stages[name];
      let text = null;
      if (!failure) {
        if (!was) return;
        delete stages[name];
        if (was.alerted) text = `✅ ${name} 복구`;
      } else if (!was) stages[name] = { since: now };
      else if (!was.alerted && now - was.since >= STAGE_ALERT) {
        was.alerted = true;
        text = `⚠️ ${name} ${Math.round((now - was.since) / 60_000)}분째 실패: ${failure}`;
      } else return;
      await saveState({ ...(await loadState()), stages });
      // 통신이 끊겨 실패한 것일 수 있으니 보내기를 기다리지 않는다(다음 단계를 막지 않게).
      if (text) Promise.resolve(broadcast("ChartDesk 점검", text)).catch(() => {});
    }).catch((error) => console.error("단계 기록:", error?.message ?? error));
  }

  async function tick(now = Date.now()) {
    const gap = lastTick ? now - lastTick : 0;
    lastTick = now;
    let config;
    try {
      config = await settings();
    } catch (error) {
      console.error("스크리너:", error?.message ?? error);
      return;
    }
    if (gap > PAUSE_ALERT && (config.enabled || config.okxTrade)) {
      Promise.resolve(broadcast("ChartDesk 다시 깨어남", `⏸ 앱이 약 ${Math.round(gap / 60_000)}분 동안 멈춰 있었습니다(PC 절전·종료 등). 그동안의 신호는 늦은 신호 규칙(주식 3시간·코인 1시간이 지나면 새로 사지 않음)대로 처리합니다. 거래소에 걸린 손절·익절은 그동안에도 작동했습니다.`)).catch(() => {});
    }
    // 화면의 '마지막 확인' 시각. 평소엔 메모리에 두고 장부에는 10분에 한 번만 적는다(재시작 직후 화면용).
    if (now - lastTickSaved >= 10 * 60_000) {
      lastTickSaved = now;
      await serial(async () => saveState({ ...(await loadState()), lastTick: now })).catch((error) => console.error("마지막 확인 기록:", error?.message ?? error));
    }
    // 스크리너를 꺼도 실계좌에 남은 포지션의 체결 알림과 브리핑은 계속한다.
    const kept = [["체결 확인", () => fills()], ["현황 브리핑", () => brief(now)], ["주간 보고", () => weekly(now)]];
    const steps = config.enabled ? [["코인 신호", () => coins({ manual: false })], ["가격 감시", () => watch()], ...kept] : config.okxTrade ? kept : [];
    for (const [name, work] of steps) await stage(name, work, now);
    // 야후는 5분에 한 번만 묻는다.
    if (config.enabled && now - lastStockCheck >= 5 * 60_000) {
      lastStockCheck = now;
      await stage("주식 신호", () => stocks({ manual: false }), now);
    }
  }

  /** 화면용 현황(server.mjs screenerStatus가 그대로 편다). 실계좌 값은 1분 캐시이고 못 읽으면 null이다. */
  async function status(config, state, now = Date.now()) {
    const creds = liveCreds(config.okxTrade);
    // OKX가 느려도 설정 저장·현황 응답을 붙잡지 않도록 2초만 기다린다(늦으면 이번엔 null, 다음 갱신 때 캐시에서 채워진다).
    const view = creds ? await Promise.race([liveView(creds, now), new Promise((done) => setTimeout(done, 2000, null).unref?.())]) : null;
    const { account, records } = view ?? { account: null, records: null };
    return { lastTick: lastTick || state.lastTick || null, nextStock: nextStockCheck(now), nextCoinBar: nextCoinBar(now), holdings: holdingsOf(state, account), perf: perfOf(account, records, now, Math.min(...(state.journal ?? []).filter((r) => r.acct === "live" && r.result === "ordered").map((r) => r.time))), weeklyText: state.weeklyText ?? null };
  }

  /** 스크리닝 시작·종료를 텔레그램·디스코드로 알린다. why: "앱 시작", "설정에서 끔" 같은 이유. */
  async function announce(on, why) {
    const preset = PRESETS[(await settings()).preset] ?? PRESETS.balanced;
    const body = on
      ? `▶ 스크리닝 시작 (${why}) · ${preset.name}\n주식 ${SYMBOLS.length}종목: 미국장 마감 5분 뒤 확인\n코인 ${ICT_COINS.length}종(ㄴ자는 ${COINS.length}종): 4시간봉 마감(한국 01·05·09·13·17·21시)마다 확인, 계획 가격은 1분마다 감시`
      : `■ 스크리닝 종료 (${why})\n다시 켤 때까지 신호를 보내지 않습니다. 걸어 둔 지정가·손절 주문은 거래소에 그대로 있습니다.`;
    return broadcast("ChartDesk 스크리너", body);
  }

  function start() {
    settings().then((config) => config.enabled && announce(true, "앱 시작")).catch(() => {});
    reconcile().catch((error) => console.error("시작 대조:", error?.message ?? error)); // 첫 확인 전에 장부·거래소 대조
    setTimeout(() => tick(), 30_000).unref?.();
    setInterval(() => tick(), 60_000).unref?.();
  }

  // 밖에서 부르는 브리핑(/현황)·주간 보고도 장부를 쓰므로(낙폭 차단기·보낸 칸) 같은 줄에 세운다.
  return { run, tick, start, announce, stopLive, fills, brief: (now, options) => serial(() => brief(now, options)), weekly: (now, options) => serial(() => weekly(now, options)), resetBreaker, reconcile, status };
}
