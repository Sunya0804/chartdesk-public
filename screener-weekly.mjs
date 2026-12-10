// 실거래 대 백테스트 주간 보고. 매주 월요일 08시(한국) 브리핑 뒤에 지난 7일 실계좌에서 닫힌 포지션을 종목·전략별로 묶어 보낸다.
// 거래소 기록은 OKX positions-history(GET)만 읽는다. 요청은 screener.mjs가 넘겨준 get(실계좌 키, 주소)으로 하고 여기서는 주문·이체 주소를 부르지 않는다.

// 백테스트 거래당 평균 수익률(왕복 비용 0.14% 반영). 두 검증 구간 중 낮은 쪽을 기대치로 쓴다.
// 출처: chartdesk-quant/claude/REPORT.md
//  - ibs: '2026-12-06 주식 종목 확대 검증' 익절 지정가 표 "지정가=신호일 고가+1ATR + 현재 규칙" +0.51 | +0.59 (screener.mjs STRATEGIES.ibs 주석의 +0.51%와 같음)
//  - trend: 같은 표 "추세 현재(종가<50일선)" +2.27 | +4.82
//  - lshape: '2026-12-04 1차' 1번 +1.53(2020-06~22-11), screener-coins.mjs COIN_RULES 주석 +1.53/+1.15
//  - ictLong: '2026-12-06 코인 종목 확대 검증' "ICT롱 20종 현재 추적 방식" +2.15 / +1.37
export const BACKTEST = {
  ibs: { name: "IBS 눌림", avg: 0.0051 },
  trend: { name: "50일선 추세", avg: 0.0227 },
  lshape: { name: "코인 ㄴ자", avg: 0.0115 },
  ictLong: { name: "코인 ICT 롱", avg: 0.0137 },
};
export const FEW = 5; // 이보다 적으면 '표본 적음'

const DAY = 86_400_000, HOUR = 3_600_000, KST = 9 * HOUR;
const num = (value) => Number(value || 0);
const signed = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;
const pct = (value) => `${signed(value * 100)}%`;
const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;

/** 주간 보고를 보낼 칸: 가장 최근에 지난 월요일 8시(한국)의 날짜. 월요일 8시를 놓쳐도(PC 꺼짐) 그 주 안의 다음 확인에서 보낸다. */
export function weekSlot(now = Date.now()) {
  const kst = new Date(now + KST - 8 * HOUR); // 8시를 하루의 시작으로 본다
  return new Date(kst.getTime() - ((kst.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

/** 실계좌에서 닫힌 포지션 전부(OKX가 보관하는 최근 3개월). get(주소) → data 배열. */
export async function closedPositions(get) {
  const all = [];
  let after = "";
  // shortcut: 100건씩 10쪽(1,000건)까지만 읽는다. 석 달에 그보다 많이 닫으면 누적이 모자라게 나오니 쪽 수를 늘린다.
  for (let page = 0; page < 10; page++) {
    const list = await get(`/api/v5/account/positions-history?instType=SWAP&limit=100${after}`);
    all.push(...list);
    if (list.length < 100) break;
    after = `&after=${list.at(-1).uTime}`;
  }
  return all;
}

/** 앱 장부(끝난 거래 + 아직 든 포지션)를 종목·전략·신호 기준가·주문 시각으로 편다. 장부 포지션은 모두 롱이다. */
export function ledgerOf(state) {
  // 주식 day는 신호가 난 미국 장 날짜. 주문은 그날 마감 5분 뒤(20:05 또는 21:05 UTC)에 나간다.
  const stock = (p) => ({ sym: p.sym, kind: p.kind, entry: p.entry, at: Date.parse(`${p.day}T20:00:00Z`) });
  return [
    ...(state.history ?? []).map((h) => (h.coin ? { sym: h.sym, kind: h.kind, entry: h.entry, at: Date.parse(h.day) } : stock(h))),
    ...(state.positions ?? []).map(stock),
    ...(state.coin?.positions ?? []).map((p) => ({ sym: p.sym, kind: p.kind, entry: p.entry, at: p.opened * 1000 })),
  ].filter((p) => BACKTEST[p.kind] && p.entry > 0 && Number.isFinite(p.at));
}

/**
 * 거래소의 닫힌 포지션 하나를 거래 한 건으로. 같은 종목 롱이고 연 시각이 장부 주문 시각의 −1~+6시간 안이면 그 전략으로 본다
 * (주식은 늦은 신호 3시간, 코인은 봉 시작 뒤 4시간봉 마감 + 늦은 신호 1시간·지정가 체결까지 덮는다). 못 찾으면 kind가 null.
 * ret: 가격 수익률에 수수료·펀딩을 반영한 값. 명목 금액을 따로 묻지 않으려고 OKX의 pnl(가격 손익)과 realizedPnl(수수료·펀딩 포함) 비율로 구한다.
 * slip: 신호 기준가보다 얼마나 비싸게 샀는지(+면 불리).
 */
export function tradeOf(record, ledger) {
  const open = num(record.openAvgPx), close = num(record.closeAvgPx), opened = num(record.cTime), long = record.direction !== "short";
  const sym = String(record.instId).replace(/-USDT-SWAP$/, ""), pnl = num(record.pnl), realized = num(record.realizedPnl);
  const gross = open > 0 ? (close / open - 1) * (long ? 1 : -1) : 0;
  const ret = Math.abs(gross) > 1e-6 && pnl / gross > 0 ? (gross * realized) / pnl : gross;
  const match = ledger
    .filter((p) => long && p.sym === sym && opened >= p.at - HOUR && opened <= p.at + 6 * HOUR)
    .sort((a, b) => Math.abs(opened - a.at) - Math.abs(opened - b.at))[0];
  return { sym, closed: num(record.uTime), realized, fee: num(record.fee), funding: num(record.fundingFee), ret, kind: match?.kind ?? null, slip: match ? open / match.entry - 1 : null };
}

const stat = (trades) => ({
  n: trades.length,
  realized: trades.reduce((sum, t) => sum + t.realized, 0),
  fee: trades.reduce((sum, t) => sum + t.fee, 0),
  funding: trades.reduce((sum, t) => sum + t.funding, 0),
  winRate: trades.filter((t) => t.realized > 0).length / trades.length,
});
const costs = (s) => `수수료 ${signed(s.fee)} · 펀딩 ${signed(s.funding)}`;
const groupBy = (list, key) => Object.entries(Object.groupBy(list, key));
const versus = (trades) => `거래당 ${pct(mean(trades.map((t) => t.ret)))} / 백테스트 ${pct(mean(trades.map((t) => BACKTEST[t.kind].avg)))}`;

/** 보고 본문. records: closedPositions 결과(없으면 빈 배열), state: 앱 장부. */
export function weeklyLines(records, state, now = Date.now()) {
  const ledger = ledgerOf(state), trades = records.map((r) => tradeOf(r, ledger));
  const week = trades.filter((t) => t.closed >= now - 7 * DAY && t.closed <= now), lines = [];
  if (!week.length) lines.push("이번 주 실거래 없음");
  else {
    const all = stat(week);
    lines.push(`💰 지난 7일 확정 ${signed(all.realized)} USDT · ${all.n}건 · 승률 ${Math.round(all.winRate * 100)}% (${costs(all)})`);
    for (const [sym, list] of groupBy(week, (t) => t.sym)) {
      const s = stat(list);
      lines.push(`· ${sym} ${signed(s.realized)} USDT · ${s.n}건 (${costs(s)})`);
    }
    lines.push("🧭 전략별 · 실제 / 백테스트");
    for (const [kind, list] of groupBy(week.filter((t) => t.kind), (t) => t.kind)) {
      const s = stat(list);
      lines.push(`· ${BACKTEST[kind].name} ${s.n}건 · 승률 ${Math.round(s.winRate * 100)}% · ${versus(list)} · 슬리피지 ${pct(mean(list.map((t) => t.slip)))}${s.n < FEW ? " · 표본 적음" : ""}`);
    }
    const stray = week.filter((t) => !t.kind);
    if (stray.length) lines.push(`· 장부에 없음 ${stray.length}건 ${signed(stat(stray).realized)} USDT: ${[...new Set(stray.map((t) => t.sym))].join(", ")} (직접 매매했거나 앱이 모르는 포지션)`);
  }
  const total = trades.filter((t) => t.kind && t.closed <= now);
  if (total.length) lines.push(`📈 누적 ${total.length}건(장부와 맞는 거래) · ${versus(total)} · 확정 ${signed(stat(total).realized)} USDT${total.length < FEW ? " · 표본 적음" : ""}`);
  return lines;
}

/**
 * settings·loadState·saveState·broadcast는 createScreener가 받은 것 그대로. get(거래 키, 주소): 실계좌 GET.
 * 돌려주는 weekly(now, { force }): 주마다(월요일 8시 기준) 한 번만 보낸다. force면 시각과 상관없이 지금 보내고 보낸 칸 기록은 건드리지 않는다.
 * 거래 키가 없으면 정기 발송은 건너뛰고(브리핑과 같음), force일 때만 '실거래 없음'을 보낸다.
 */
export function createWeekly({ settings, loadState, saveState, broadcast, get }) {
  return async function weekly(now = Date.now(), { force = false } = {}) {
    const slot = weekSlot(now), state = await loadState();
    if (!force && state.weekly === slot) return;
    const config = await settings(), title = "ChartDesk 실계좌 주간 보고";
    if (!config.okxTrade?.key) return force ? broadcast(title, "이번 주 실거래 없음 (실계좌 거래 키가 연결돼 있지 않습니다)") : undefined;
    const lines = weeklyLines(await closedPositions((path) => get(config.okxTrade, path)), state, now);
    // weeklyText: 화면에 보여 줄 마지막 보고 본문.
    await saveState({ ...(await loadState()), ...(force ? {} : { weekly: slot }), weeklyText: lines.join("\n") });
    const day = (time) => new Date(time + KST).toISOString().slice(5, 10).replace("-", "/");
    return broadcast(`${title} · ${day(now - 7 * DAY)}~${day(now)}`, lines.join("\n"));
  };
}
