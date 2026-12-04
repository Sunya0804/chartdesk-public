import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { evaluate, formatReport, okxSign, dayOf, PRESETS } from '../screener.mjs';
import { evaluateCoins, openFromEntry, watchCoins, BAR } from '../screener-coins.mjs';

const DAY = 86400, START = Date.UTC(2025, 0, 2) / 1000 + 14.5 * 3600;
// 꾸준히 오르는 일봉. tweak(i, bar)로 원하는 봉만 바꾼다.
function series(n, tweak = () => {}) {
	return Array.from({ length: n }, (_, i) => {
		const close = 100 + i, bar = { time: START + i * DAY, high: close + 1, low: close - 1, close };
		tweak(i, bar);
		return bar;
	});
}
const sessionOf = bars => dayOf(bars.at(-1).time);

test('IBS: 200일선 위에서 아래쪽 20% 안에 마감하면 매수, 오늘 고가가 매도 기준', () => {
	const bars = series(220, (i, b) => { if (i === 219) { b.high = b.close + 5; b.low = b.close - 0.5; } });
	const r = evaluate({ NVDA: bars }, [], PRESETS.basic, sessionOf(bars));
	assert.deepEqual(r.entries.map(e => [e.sym, e.kind]), [['NVDA', 'ibs']]);
	assert.equal(r.entries[0].target, bars[219].high);
	// 마지막 봉 날짜가 장 날짜와 다르면(멈춘 종목) 사지 않는다.
	assert.equal(evaluate({ NVDA: bars }, [], PRESETS.basic, '2099-01-01').entries.length, 0);
	// 200일선 아래 종목은 사지 않는다.
	const down = series(220, (i, b) => { b.close = 400 - i; b.high = b.close + 5; b.low = b.close - 0.5; });
	assert.equal(evaluate({ NVDA: down }, [], PRESETS.basic, sessionOf(down)).entries.length, 0);
});

test('IBS 청산: 종가가 전날 고가 위면 매도, 아니면 5거래일째 매도', () => {
	const bars = series(220, (i, b) => { if (i === 218) b.close = 318.5; }); // 217번 고가 318 위
	const position = { sym: 'AAPL', kind: 'ibs', day: dayOf(bars[217].time), lastDay: dayOf(bars[217].time), entry: 300, held: 0 };
	const r = evaluate({ AAPL: bars }, [position], PRESETS.basic, sessionOf(bars));
	assert.equal(r.exits.length, 1);
	assert.equal(r.exits[0].lastDay, dayOf(bars[218].time));
	assert.equal(r.keep.length, 0);
	// 같은 날 같은 전략으로 다시 사지 않는다.
	assert.equal(r.entries.filter(e => e.sym === 'AAPL').length, 0);

	const flat = series(220, (i, b) => { if (i > 210) { b.close = 300; b.high = 301; b.low = 299; } });
	const held = { sym: 'AAPL', kind: 'ibs', day: dayOf(flat[214].time), lastDay: dayOf(flat[214].time), entry: 300, held: 0 };
	const t = evaluate({ AAPL: flat }, [held], PRESETS.basic, sessionOf(flat));
	assert.equal(t.exits[0].held, 5);
	assert.match(t.exits[0].why, /5거래일/);
});

test('추세: 50일선을 위로 돌파하면 매수, 아래로 마감하면 매도', () => {
	const bars = series(220, (i, b) => { if (i === 218) { b.close = 150; b.low = 149; b.high = 151; } });
	const r = evaluate({ TSLA: bars }, [], PRESETS.basic, sessionOf(bars));
	assert.deepEqual(r.entries.map(e => [e.sym, e.kind]), [['TSLA', 'trend']]);
	assert.ok(r.entries[0].stopLine > 150 && r.entries[0].stopLine < 319);

	const drop = series(220, (i, b) => { if (i === 219) { b.close = 150; b.low = 149; b.high = 151; } });
	const position = { sym: 'TSLA', kind: 'trend', day: dayOf(drop[210].time), lastDay: dayOf(drop[218].time), entry: 310, held: 8 };
	const x = evaluate({ TSLA: drop }, [position], PRESETS.basic, sessionOf(drop));
	assert.equal(x.exits.length, 1);
	assert.match(x.exits[0].why, /50일선/);
});

test('자리가 모자라면 남는 신호는 건너뛰고, 추세 신호를 먼저 고른다', () => {
	const ibsBars = series(220, (i, b) => { if (i === 219) { b.high = b.close + 5; b.low = b.close - 0.5; } });
	const trendBars = series(220, (i, b) => { if (i === 218) { b.close = 150; b.low = 149; b.high = 151; } });
	const holding = Array.from({ length: 7 }, (_, k) => ({ sym: `X${k}`, kind: 'ibs', day: '2025-01-01', lastDay: '2099-01-01', entry: 1, held: 0 }));
	const r = evaluate({ AAPL: ibsBars, PLTR: trendBars }, holding, PRESETS.basic, sessionOf(ibsBars));
	assert.deepEqual(r.entries.map(e => e.sym), ['PLTR']);
	assert.deepEqual(r.skipped.map(e => e.sym), ['AAPL']);
	const text = formatReport({ session: sessionOf(ibsBars), result: r, preset: PRESETS.basic, prices: { PLTR: 320 } });
	assert.match(text, /\[매수\] PLTR 50일선 추세/);
	assert.match(text, /\[자리 없음\] AAPL/);
	assert.match(text, /전체 자리 8\/8/);
});

test('OKX 서명은 시각+방식+경로+본문의 HMAC-SHA256 base64', () => {
	const ts = '2026-12-04T00:00:00.000Z', body = '{"a":1}';
	assert.equal(okxSign('s3cret', ts, 'POST', '/api/v5/trade/order', body), createHmac('sha256', 's3cret').update(`${ts}POST/api/v5/trade/order${body}`).digest('base64'));
});

// 코인: 250봉(새 신호 계산은 300봉부터라 여기선 보유·대기 정리만 본다). 4시간 간격, 종가 100 근처에서 고가·저가 ±1.
function coinBars(n, tweak = () => {}) {
	return Array.from({ length: n }, (_, i) => { const bar = { time: 1.7e9 + i * BAR, open: 100, high: 101, low: 99, close: 100, volume: 1 }; tweak(i, bar); return bar; });
}

test('코인 고정 익절·손절: 익절에 닿으면 익절, 한 봉에 둘 다 닿으면 손절로 친다', () => {
	const bars = coinBars(250, (i, b) => { if (i === 248) b.high = 107; });
	const position = openFromEntry({ sym: 'ETH', kind: 'oversold', dir: 1, entry: 100, tp: 106, stop: 94, atr: 2 }, bars[246].time);
	const r = evaluateCoins({ BTC: bars, ETH: bars }, { positions: [position] }, 8);
	assert.equal(r.exits.length, 1);
	assert.equal(r.exits[0].why, '익절');
	assert.equal(r.exits[0].exit, 106);
	const both = coinBars(250, (i, b) => { if (i === 248) { b.high = 107; b.low = 93; } });
	assert.equal(evaluateCoins({ BTC: both, ETH: both }, { positions: [position] }, 8).exits[0].why, '손절');
});

test('ㄴ자 추적 손절은 고점을 따라 올라가고 내려오지 않는다', () => {
	const bars = coinBars(250, (i, b) => { if (i >= 240) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } });
	const position = openFromEntry({ sym: 'SOL', kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, bars[239].time);
	const r = evaluateCoins({ BTC: bars, SOL: bars }, { positions: [position] }, 8);
	assert.equal(r.exits.length, 0);
	assert.ok(r.keep[0].stop > 92 && r.keep[0].trailing);
});

test('ICT 지정가: 닿으면 시가와 지정가 중 유리한 값에 체결, 너무 멀리 가면 취소, 12봉 지나면 취소', () => {
	const order = openFromEntry({ sym: 'XRP', kind: 'ictLong', dir: 1, entry: 98, stop: 95, cancel: 110, atr: 1, limit: true }, 0);
	const fill = coinBars(250, (i, b) => { if (i === 245) { b.open = 97; b.low = 96.5; } });
	const r = evaluateCoins({ BTC: fill, XRP: fill }, { pending: [{ ...order, lastBar: fill[243].time }] }, 8);
	assert.equal(r.fills.length, 1);
	assert.equal(r.fills[0].entry, 97);
	assert.equal(r.keep[0].risk, 2);
	const run = coinBars(250, (i, b) => { if (i === 245) b.high = 111; });
	assert.match(evaluateCoins({ BTC: run, XRP: run }, { pending: [{ ...order, lastBar: run[243].time }] }, 8).cancels[0].why, /멀리/);
	const idle = coinBars(250);
	assert.match(evaluateCoins({ BTC: idle, XRP: idle }, { pending: [{ ...order, lastBar: idle[230].time }] }, 8).cancels[0].why, /12봉/);
});

test('검증에서 손실난 코인 전략은 참고로만 알리고, 추천 방식은 코인 자리를 따로 센다', async () => {
  const { COIN_RULES, formatCoinReport } = await import('../screener-coins.mjs');
  assert.deepEqual(Object.keys(COIN_RULES).filter((k) => COIN_RULES[k].trade), ['lshape', 'ictLong']);
  const result = { last: 1.7e9, btcTrend: '하락', exits: [], fills: [], cancels: [], entries: [], skipped: [], keep: [], waiting: [],
    notices: [{ sym: 'SOL', kind: 'oversold', dir: 1, entry: 100, stop: 94, tp: 106 }] };
  const text = formatCoinReport(result, 0, { ...PRESETS.balanced, ...PRESETS.balanced.coin, coin: PRESETS.balanced.coin });
  assert.match(text, /\[참고·자동매매 안 함\] SOL 과매도 반등 롱/);
  assert.match(text, /코인 자리 0\/8/);
  assert.equal(PRESETS.balanced.size * PRESETS.balanced.max + PRESETS.balanced.coin.size * PRESETS.balanced.coin.max <= 4, true);
});

test('불타기: 진입가+2 ATR에 닿으면 한 번만 추가하고, 청산 때 추가분 수익도 따로 계산한다', async () => {
	const { formatCoinReport } = await import('../screener-coins.mjs');
	const rise = coinBars(250, (i, b) => { if (i >= 240) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } });
	const position = openFromEntry({ sym: 'SOL', kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, rise[239].time);
	assert.equal(evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position] }, 8).adds.length, 0);
	const r = evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position] }, 8, 0, 2);
	assert.equal(r.adds.length, 1);
	assert.equal(r.keep[0].added.price, 104); // 240번 봉 고가 103, 241번 봉에서 104에 닿음
	assert.match(formatCoinReport(r, 2, { ...PRESETS.pyramid, ...PRESETS.pyramid.coin, coin: PRESETS.pyramid.coin }), /\[불타기\] SOL ㄴ자 · 104/);
	// 이미 추가한 포지션은 다시 추가하지 않고, 손절 때 추가분 수익률을 따로 낸다.
	const drop = coinBars(260, (i, b) => { if (i >= 240 && i < 250) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } if (i >= 250) { b.high = 80; b.low = 70; b.close = 75; } });
	const later = evaluateCoins({ BTC: drop, SOL: drop }, { positions: [r.keep[0]] }, 8, 0, 2);
	assert.equal(later.adds.length, 0);
	assert.equal(later.exits.length, 1);
	assert.ok(Math.abs(later.exits[0].addRet - (later.exits[0].exit / 104 - 1)) < 1e-12);
	// 자리가 없으면 추가하지 않는다.
	const full = Array.from({ length: 7 }, (_, k) => openFromEntry({ sym: `Z${k}`, kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, rise[239].time));
	assert.equal(evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position, ...full] }, 8, 0, 2).adds.length, 0);
});

test('장중 감시: 계획 가격에 닿은 1분봉이 있으면 한 번만 알리고, 불타기는 바로 적는다', () => {
	const book = {
		positions: [{ sym: 'SOL', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2 }],
		pending: [{ sym: 'ETH', kind: 'ictLong', dir: 1, entry: 50, stop: 48 }],
	};
	const minutes = { SOL: [{ time: 1, high: 104.5, low: 101, close: 104 }], ETH: [{ time: 1, high: 52, low: 49.9, close: 50 }] };
	const first = watchCoins(book, minutes, { pyramid: 2, free: 1 });
	assert.equal(first.adds.length, 1);
	assert.equal(book.positions[0].added.price, 104);
	assert.ok(first.alerts.some((a) => a.startsWith('[불타기] SOL')));
	assert.ok(first.alerts.some((a) => a.startsWith('[지정가 도달] ETH')));
	assert.deepEqual(watchCoins(book, minutes, { pyramid: 2, free: 1 }).alerts, []);
	// 손절선에 닿으면 알리고, 자리가 없으면 불타기는 하지 않는다.
	const other = { positions: [{ sym: 'BTC', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2 }] };
	const hit = watchCoins(other, { BTC: [{ time: 1, high: 110, low: 94, close: 96 }] }, { pyramid: 2, free: 0 });
	assert.equal(hit.adds.length, 0);
	assert.ok(hit.alerts[0].startsWith('[손절가 도달] BTC'));
});
