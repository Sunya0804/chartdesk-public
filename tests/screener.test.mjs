import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { evaluate, formatReport, okxSign, dayOf, PRESETS } from '../personal/screener.mjs';
import { evaluateCoins, openFromEntry, watchCoins, BAR } from '../personal/screener-coins.mjs';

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
	assert.match(text, /🟢 매수 · PLTR 50일선 추세/);
	assert.match(text, /⏸ 자리 없음: AAPL/);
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
  const { COIN_RULES, formatCoinReport } = await import('../personal/screener-coins.mjs');
  assert.deepEqual(Object.keys(COIN_RULES).filter((k) => COIN_RULES[k].trade), ['lshape', 'ictLong']);
  const result = { last: 1.7e9, btcTrend: '하락', exits: [], fills: [], cancels: [], entries: [], skipped: [], keep: [], waiting: [],
    notices: [{ sym: 'SOL', kind: 'oversold', dir: 1, entry: 100, stop: 94, tp: 106 }] };
  const text = formatCoinReport(result, 0, { ...PRESETS.balanced, ...PRESETS.balanced.coin, coin: PRESETS.balanced.coin });
  assert.match(text, /ℹ️ 참고\(자동매매 안 함\) · SOL 과매도 반등 롱/);
  assert.match(text, /코인 자리 0\/8/);
  assert.equal(PRESETS.balanced.size * PRESETS.balanced.max + PRESETS.balanced.coin.size * PRESETS.balanced.coin.max <= 4, true);
});

test('불타기: 진입가+2 ATR에 닿으면 한 번만 추가하고, 청산 때 추가분 수익도 따로 계산한다', async () => {
	const { formatCoinReport } = await import('../personal/screener-coins.mjs');
	const rise = coinBars(250, (i, b) => { if (i >= 240) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } });
	const position = openFromEntry({ sym: 'SOL', kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, rise[239].time);
	assert.equal(evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position] }, 8).adds.length, 0);
	const r = evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position] }, 8, 0, { n: 1, step: 2, move: false });
	assert.equal(r.adds.length, 1);
	assert.equal(r.keep[0].adds[0].price, 104); // 240번 봉 고가 103, 241번 봉에서 104에 닿음
	assert.match(formatCoinReport(r, 2, { ...PRESETS.pyramid, ...PRESETS.pyramid.coin, coin: PRESETS.pyramid.coin }), /➕ 불타기 · SOL ㄴ자 · 104/);
	// 이미 추가한 포지션은 다시 추가하지 않고, 손절 때 추가분 수익률을 따로 낸다.
	const drop = coinBars(260, (i, b) => { if (i >= 240 && i < 250) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } if (i >= 250) { b.high = 80; b.low = 70; b.close = 75; } });
	const later = evaluateCoins({ BTC: drop, SOL: drop }, { positions: [r.keep[0]] }, 8, 0, { n: 1, step: 2, move: false });
	assert.equal(later.adds.length, 0);
	assert.equal(later.exits.length, 1);
	assert.ok(Math.abs(later.exits[0].addRet - (later.exits[0].exit / 104 - 1)) < 1e-12);
	// 자리가 없으면 추가하지 않는다.
	const full = Array.from({ length: 7 }, (_, k) => openFromEntry({ sym: `Z${k}`, kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, rise[239].time));
	assert.equal(evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position, ...full] }, 8, 0, { n: 1, step: 2, move: false }).adds.length, 0);
});

test('장중 감시: 계획 가격에 닿은 1분봉이 있으면 한 번만 알리고, 불타기는 바로 적는다', () => {
	const book = {
		positions: [{ sym: 'SOL', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2 }],
		pending: [{ sym: 'ETH', kind: 'ictLong', dir: 1, entry: 50, stop: 48 }],
	};
	const minutes = { SOL: [{ time: 1, high: 104.5, low: 101, close: 104 }], ETH: [{ time: 1, high: 52, low: 49.9, close: 50 }] };
	const first = watchCoins(book, minutes, { ladder: { n: 1, step: 2, move: false }, free: 1 });
	assert.equal(first.adds.length, 1);
	assert.equal(book.positions[0].adds[0].price, 104);
	assert.ok(first.alerts.some((a) => a.startsWith('➕ 불타기 · SOL')));
	assert.ok(first.alerts.some((a) => a.startsWith('🔔 지정가 도달 · ETH')));
	assert.deepEqual(watchCoins(book, minutes, { ladder: { n: 1, step: 2, move: false }, free: 1 }).alerts, []);
	// 손절선에 닿으면 알리고, 자리가 없으면 불타기는 하지 않는다.
	const other = { positions: [{ sym: 'BTC', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2 }] };
	const hit = watchCoins(other, { BTC: [{ time: 1, high: 110, low: 94, close: 96 }] }, { ladder: { n: 1, step: 2, move: false }, free: 0 });
	assert.equal(hit.adds.length, 0);
	assert.ok(hit.alerts[0].startsWith('🛑 손절가 도달 · BTC'));
});

test('매수 알림에 매수 지정가와 걸어 둘 매도 지정가·손절을 같이 적는다', async () => {
	const { formatCoinReport } = await import('../personal/screener-coins.mjs');
	const result = { last: 1.7e9, btcTrend: '상승', exits: [], fills: [], cancels: [], skipped: [], keep: [], waiting: [], notices: [],
		entries: [{ sym: 'BTC', kind: 'ictLong', dir: 1, entry: 100, stop: 95, cancel: 120, atr: 2, limit: true }, { sym: 'SOL', kind: 'lshape', dir: 1, entry: 200, stop: 184, atr: 4 }] };
	const coin = formatCoinReport(result, 2, { ...PRESETS.balanced, ...PRESETS.balanced.coin, coin: PRESETS.balanced.coin });
	assert.match(coin, /🟢 지정가 매수 · BTC ICT 롱\n💰 살 때: 지정가 100\.00\n   ⌛ 2일 안에 안 닿거나 120\.00 넘으면 주문 취소\n🛑 손절: 95\.0000 \(-5\.0%\)\n📈 팔 때: 105\.00\(\+1R\) 넘은 뒤 고점에서 6\.0000 내려오면\n   ↳ 거래소 트레일링 스탑: 활성가 105\.00 · 되돌림 6\.0000\n🎯 \(선택\) 절반만 익절 지정가 125\.00 \(\+25\.0%\)[^\n]*\n🕒 보유: 보통 1일/);
	assert.match(coin, /🟢 매수 · SOL ㄴ자\n💰 살 때: 지금 200\.00 근처 \(지정가 201\.00까지\)\n🛑 손절: 184\.00 \(-8\.0%\)[^\n]*\n📈 팔 때: 고점에서 16\.0000 내려오면\n[^\n]*되돌림 16\.0000[^\n]*\n🎯 \(선택\) 절반만 익절 지정가 232\.00 \(\+16\.0%\)[^\n]*\n🕒 보유: 보통 4일/);
	const ibsBars = series(220, (i, b) => { if (i === 219) { b.high = b.close + 5; b.low = b.close - 0.5; } });
	const trendBars = series(220, (i, b) => { if (i === 218) { b.close = 150; b.low = 149; b.high = 151; } });
	const r = evaluate({ AAPL: ibsBars, PLTR: trendBars }, [], PRESETS.balanced, sessionOf(ibsBars));
	const stock = formatReport({ session: sessionOf(ibsBars), result: r, preset: PRESETS.balanced });
	assert.match(stock, /🟢 매수 · AAPL IBS 눌림\n💰 살 때: 지정가 319\.00 \(319\.96까지\)\n📈 팔 때: 지정가 [\d.]+ \(\+[\d.]+%, 오늘 고가\+1 ATR\) · 사자마자 걸어 두기\n   ↳ 그 전에 종가가 324\.00\(오늘 고가\) 위로 마감하면/);
	assert.match(stock, /🟢 매수 · PLTR 50일선 추세\n💰 살 때:[^\n]*\n🛑 손절: 종가가 50일선[^\n]*\n   ↳ 걸어 둘 손절 [\d.]+ \(50일선 −2%\)[^\n]*\n📈 팔 때: 익절 지정가 없음/);
});

test('스크리닝 시작·종료를 알린다', async () => {
	const { createScreener } = await import('../personal/screener.mjs');
	const sent = [];
	const screener = createScreener({ settings: async () => ({ enabled: true }), loadState: async () => ({}), saveState: async () => {}, broadcast: async (title, body) => sent.push(body) });
	await screener.announce(true, '설정에서 켬');
	await screener.announce(false, '앱 종료');
	assert.match(sent[0], /^▶ 스크리닝 시작 \(설정에서 켬\) · 추천/);
	assert.match(sent[0], /코인 20종\(ㄴ자는 8종\)/);
	assert.match(sent[1], /^■ 스크리닝 종료 \(앱 종료\)/);
});

test('매수 신호 차트에 매수·손절·익절 가격선과 예상 경로를 그린다', async () => {
	const { stockChartSvg } = await import('../personal/screener.mjs');
	const { coinChartSvg } = await import('../personal/screener-coins.mjs');
	const bars = series(80);
	const svgs = {
		ict: coinChartSvg({ sym: 'BTC', kind: 'ictLong', dir: 1, entry: 175, stop: 170, cancel: 185, atr: 2 }, bars),
		lshape: coinChartSvg({ sym: 'SOL', kind: 'lshape', dir: 1, entry: 179, stop: 171, atr: 2 }, bars),
		ibs: stockChartSvg({ sym: 'NVDA', kind: 'ibs', price: 179, target: 180, atr: 2 }, bars),
		trend: stockChartSvg({ sym: 'PLTR', kind: 'trend', price: 179, stopLine: 170, atr: 2 }, bars),
	};
	for (const [kind, svg] of Object.entries(svgs)) {
		assert.match(svg, /^<svg [^>]*width="1080" height="640"/, kind);
		assert.doesNotMatch(svg, /NaN|undefined|Infinity/, kind);
		assert.equal((svg.match(/<polyline /g) ?? []).length, 2, kind);
		assert.match(svg, /예상 시나리오 \(보장 아님\)/, kind);
	}
	assert.match(svgs.ict, /매수 지정가.*?175\.00/s);
	assert.match(svgs.ict, /절반 익절.*?200\.00/s); // 175 + 5R(5)
	assert.match(svgs.ibs, /매도 지정가.*?182\.00/s); // 오늘 고가 + 1 ATR
	assert.match(svgs.trend, /손절.*?166\.60/s); // 50일선 −2%
});

test('매수 신호가 있으면 차트 사진을 같이 보내고, 그림이 실패해도 글은 보낸다', async () => {
	const { createScreener } = await import('../personal/screener.mjs');
	for (const renderImage of [async () => Buffer.from('png'), async () => { throw new Error('gpu'); }]) {
		const calls = [];
		const screener = createScreener({ settings: async () => ({ enabled: true }), loadState: async () => ({}), saveState: async () => {}, broadcast: async (...args) => calls.push(args), renderImage });
		await screener.announce(true, '테스트');
		assert.equal(calls.length, 1);
	}
});

test('실계좌 읽기 전용 키는 권한이 정확히 read_only일 때만 받고, GET으로 정해진 주소만 부른다', async (t) => {
	const { checkReadKey, okxReadGet } = await import('../personal/screener.mjs');
	const calls = [];
	let perm = 'read_only,trade';
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		calls.push({ url: String(url), init });
		return new Response(JSON.stringify({ code: '0', data: [{ perm, uid: '123456789', ip: '' }] }));
	});
	const creds = { key: 'k-read', secret: 's-secret', passphrase: 'p-pass' };
	await assert.rejects(checkReadKey(creds), /'읽기'만/);
	perm = 'read_only';
	assert.deepEqual(await checkReadKey(creds), { perm: 'read_only', ipBound: false, uidTail: '6789' });
	for (const call of calls) {
		assert.equal(call.init.method ?? 'GET', 'GET');
		assert.equal(call.init.body, undefined);
		assert.equal(call.init.headers['x-simulated-trading'], undefined);
	}
	await assert.rejects(okxReadGet(creds, '/api/v5/trade/order'), /읽기 전용 주소가 아닙니다/);
	assert.equal(calls.length, 2);
});

test('읽기 전용 계좌 상태에는 키·시크릿·암호가 없다', async (t) => {
	const { readAccountStatus } = await import('../personal/screener.mjs');
	t.mock.method(globalThis, 'fetch', async (url) => {
		const path = new URL(url).pathname;
		const data = path.endsWith('/config') ? [{ perm: 'read_only', uid: '99887766', ip: '1.2.3.4' }]
			: path.endsWith('/balance') ? [{ details: [{ ccy: 'USDT', eq: '1000', availBal: '800' }] }]
			: [{ instId: 'BTC-USDT-SWAP', pos: '2', avgPx: '90000', upl: '-12.5', lever: '3' }, { instId: 'ETH-USDT-SWAP', pos: '0' }];
		return new Response(JSON.stringify({ code: '0', data }));
	});
	const creds = { key: 'KEY-status-test', secret: 'SECRET-status-test', passphrase: 'PASS-status-test' };
	const status = await readAccountStatus(creds);
	assert.deepEqual(status, { connected: true, perm: 'read_only', ipBound: true, uidTail: '7766', equity: 1000, available: 800, positions: [{ instId: 'BTC-USDT-SWAP', pos: 2, avgPx: 90000, upl: -12.5, lever: 3 }] });
	const text = JSON.stringify(status);
	for (const value of Object.values(creds)) assert.equal(text.includes(value), false);
	assert.deepEqual(await readAccountStatus(undefined), { connected: false });
});

test('실계좌 자산을 알면 진입 금액·수량과 내 계좌를 적고, 모르면 예전 알림 그대로다', async () => {
	const { formatCoinReport } = await import('../personal/screener-coins.mjs');
	const preset = { ...PRESETS.pyramid, ...PRESETS.pyramid.coin, coin: PRESETS.pyramid.coin };
	const result = { last: 1.7e9, btcTrend: '상승', exits: [], fills: [], cancels: [], skipped: [], keep: [], waiting: [], notices: [],
		entries: [{ sym: 'BTC', kind: 'ictLong', dir: 1, entry: 100, stop: 95, cancel: 120, atr: 2, limit: true }] };
	const account = { equity: 10000, available: 7000, positions: [{ instId: 'SOL-USDT-SWAP', pos: 5, avgPx: 150, upl: 12.3, lever: 3 }] };
	const plain = formatCoinReport(result, 1, preset);
	const sized = formatCoinReport(result, 1, preset, account);
	assert.doesNotMatch(plain, /💵|💼/);
	assert.match(sized, /⌛ 2일 안에[^\n]*\n💵 넣을 금액: 3,000 USDT \(총자산 10,000의 30%\) · 수량 ≈ 30 BTC\n🛑 손절/);
	assert.match(sized, /➕ 불타기: [^\n]*한 번 더 \(3,000 USDT\)/);
	assert.match(sized, /💼 내 계좌: 총 10,000 USDT · 주문 가능 7,000 USDT\n   · SOL-USDT-SWAP 5계약 · 평단 150\.00 · 미실현 \+12\.3 USDT · 3배/);
	assert.equal(sized.replace(/\n💵[^\n]*/g, '').replace(/ \(3,000 USDT\)/g, '').replace(/\n💼[\s\S]*$/, ''), plain);
	const ibsBars = series(220, (i, b) => { if (i === 219) { b.high = b.close + 5; b.low = b.close - 0.5; } });
	const r = evaluate({ AAPL: ibsBars }, [], PRESETS.balanced, sessionOf(ibsBars));
	const args = { session: sessionOf(ibsBars), result: r, preset: PRESETS.balanced };
	assert.doesNotMatch(formatReport(args), /💵/);
	assert.match(formatReport({ ...args, account }), /💰 살 때: 지정가 319\.00[^\n]*\n💵 넣을 금액: 1,000 USDT \(총자산 10,000의 10%\) · 수량 ≈ 3\.13 AAPL\n📈 팔 때/);
	assert.doesNotMatch(formatReport({ ...args, account: { equity: 0, available: 0, positions: [] } }), /💵/);
});

// ---------- 실계좌 자동매매 ----------
// OKX 흉내: 주소별로 답하고, 보낸 요청을 남긴다.
function fakeOkx(t, { perm = 'read_only,trade', equity = 1000, realized = [], orders = [], pending = [], positions = [], orderError = null } = {}) {
	const calls = [];
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url), path = u.pathname;
		calls.push({ path, query: u.search, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
		const data = path.endsWith('/account/config') ? [{ perm, uid: '11112222', ip: '', posMode: 'net_mode' }]
			: path.endsWith('/account/balance') ? [{ totalEq: String(equity) }]
			: path.endsWith('/positions-history') ? realized.map((pnl) => ({ realizedPnl: String(pnl), uTime: String(Date.now()) }))
			: path.endsWith('/public/instruments') ? [{ instId: u.searchParams.get('instId'), ctVal: '1', lotSz: '0.01', minSz: '0.01', tickSz: '0.01', lever: '20' }]
			: path.endsWith('/orders-history') ? orders
			: path.endsWith('/trade/order') ? [{ ordId: 'o1' }]
			: path.endsWith('/orders-algo-pending') ? (u.searchParams.get('ordType').includes('conditional') ? pending : [])
			: path.endsWith('/account/positions') ? positions
			: [];
		if (orderError && path.endsWith('/trade/order') && init.method === 'POST') return new Response(JSON.stringify({ code: '1', msg: '', data: [{ sCode: '50001', sMsg: orderError }] }));
		return new Response(JSON.stringify({ code: '0', data }));
	});
	return calls;
}
const key = { key: 'k', secret: 's', passphrase: 'p' };

test('모의 키 요청에는 항상 모의투자 머리말이 붙고, 실계좌 거래 키에만 빠진다', async (t) => {
	const { demoAccount, liveCreds, demoCreds } = await import('../personal/screener.mjs');
	const calls = fakeOkx(t);
	await demoAccount(key);
	await demoAccount(demoCreds({ ...key, live: true })); // 저장된 값에 live가 섞여 있어도 모의는 모의
	const demoCalls = calls.splice(0);
	assert.ok(demoCalls.length && demoCalls.every((c) => c.headers['x-simulated-trading'] === '1'));
	await demoAccount(liveCreds(key));
	assert.ok(calls.length && calls.every((c) => c.headers['x-simulated-trading'] === undefined));
});

test('실계좌 거래 키는 거래 권한이 있고 출금 권한이 없을 때만 받는다', async (t) => {
	const { checkTradeKey } = await import('../personal/screener.mjs');
	for (const [perm, ok] of [['read_only,trade', true], ['read_only,trade,withdraw', false], ['read_only', false]]) {
		t.mock.restoreAll();
		fakeOkx(t, { perm });
		if (ok) assert.equal((await checkTradeKey(key)).perm, perm);
		else await assert.rejects(checkTradeKey(key), perm.includes('withdraw') ? /출금 권한/ : /'거래' 권한/);
	}
});

test('실계좌 주식 매수는 전략 비중대로 사고 추세 손절을 같이 걸며, 하루 손실 한도에 닿으면 사지 않는다', async (t) => {
	const { desk, stockOrders, presetOf } = await import('../personal/screener.mjs');
	const config = { preset: 'balanced', liveTrading: true, okxTrade: key, demoTrading: true, okx: key };
	const entry = () => ({ sym: 'PLTR', kind: 'trend', price: 100, stopLine: 95, atr: 3 });
	let calls = fakeOkx(t, { equity: 1000 });
	let e = entry();
	await stockOrders(desk(config, presetOf(config)), { exits: [], entries: [e], prices: { PLTR: 100 } });
	const order = calls.find((c) => c.path.endsWith('/trade/order'));
	assert.equal(order.headers['x-simulated-trading'], undefined); // 실계좌가 모의보다 먼저
	assert.equal(order.body.sz, '1.00'); // 자산 1000의 10% = 100 USDT
	assert.equal(calls.find((c) => c.path.endsWith('/set-leverage')).body.lever, '4'); // 노출 3.2배 → 4배라 자리가 다 차도 증거금 80%
	assert.equal(order.body.attachAlgoOrds[0].slTriggerPx, '93.10'); // 50일선 95 −2%
	assert.equal(e.demo.acct, 'live');
	assert.equal(e.demo.stop, 95 * 0.98);
	assert.ok(!calls.some((c) => /withdraw|transfer/.test(c.path)));

	t.mock.restoreAll();
	calls = fakeOkx(t, { equity: 1000, realized: [-60, -45] }); // 자산의 10%(100 USDT)를 넘게 잃음
	e = entry();
	await stockOrders(desk(config, presetOf(config)), { exits: [], entries: [e], prices: { PLTR: 100 } });
	assert.ok(!calls.some((c) => c.path.endsWith('/trade/order')));
	assert.equal(e.demo, undefined);
});

test('IBS 매수는 거래소 레버리지를 2배까지만 쓰고, 같은 종목을 IBS로 들고 있으면 추세 매수도 2배', async (t) => {
	const { desk, stockOrders, presetOf } = await import('../personal/screener.mjs');
	const config = { preset: 'balanced', liveTrading: true, okxTrade: key };
	const levers = async (entries, keep = []) => {
		t.mock.restoreAll();
		const calls = fakeOkx(t, { equity: 1000 });
		await stockOrders(desk(config, presetOf(config)), { exits: [], entries, keep, prices: { NVDA: 100, AMD: 100 } });
		return calls.filter((c) => c.path.endsWith('/set-leverage')).map((c) => c.body.lever);
	};
	assert.deepEqual(await levers([{ sym: 'NVDA', kind: 'ibs', price: 100, target: 101, atr: 3 }, { sym: 'AMD', kind: 'trend', price: 100, stopLine: 95, atr: 3 }]), ['2', '4']);
	assert.deepEqual(await levers([{ sym: 'NVDA', kind: 'trend', price: 100, stopLine: 95, atr: 3 }], [{ sym: 'NVDA', kind: 'ibs', demo: { acct: 'live', sz: '1' } }]), ['2']);
});

test('노출 배수를 1배로 하면 진입 비중이 1/3.2로 줄고 레버리지 1배로 주문한다', async (t) => {
	const { desk, stockOrders, presetOf } = await import('../personal/screener.mjs');
	const config = { preset: 'balanced', exposure: 1, liveTrading: true, okxTrade: key };
	assert.ok(Math.abs(presetOf(config).coin.size - 0.09375) < 1e-12);
	const calls = fakeOkx(t, { equity: 1000 });
	await stockOrders(desk(config, presetOf(config)), { exits: [], entries: [{ sym: 'PLTR', kind: 'trend', price: 100, stopLine: 95, atr: 3 }], prices: { PLTR: 100 } });
	assert.equal(calls.find((c) => c.path.endsWith('/trade/order')).body.sz, '0.31'); // 1000 × 10% / 3.2 = 31.25 USDT
	assert.equal(calls.find((c) => c.path.endsWith('/set-leverage')).body.lever, '1');
});

test('50일선이 오르면 주식 손절을 새로 걸고 예전 손절을 지운다', async (t) => {
	const { desk, stockOrders, PRESETS } = await import('../personal/screener.mjs');
	const calls = fakeOkx(t);
	const p = { sym: 'PLTR', kind: 'trend', demo: { sz: '0.30', tag: 'cdabc', acct: 'live', stop: 93.1 } };
	await stockOrders(desk({ okxTrade: key }, PRESETS.balanced), { exits: [], entries: [], keep: [p], stopLines: { PLTR: 100 } });
	const algo = calls.find((c) => c.path.endsWith('/order-algo'));
	assert.equal(algo.body.slTriggerPx, '98.00');
	assert.equal(algo.body.reduceOnly, true);
	assert.equal(p.demo.stop, 98);
	// 50일선이 그대로면 다시 걸지 않는다
	calls.length = 0;
	await stockOrders(desk({ okxTrade: key }, PRESETS.balanced), { exits: [], entries: [], keep: [p], stopLines: { PLTR: 100 } });
	assert.ok(!calls.some((c) => c.path.endsWith('/order-algo')));
});

test('체결 알림은 진입·손절·익절·신호 청산을 구분하고 수수료를 뺀 손익을 적는다', async (t) => {
	const { fillLine, newFills } = await import('../personal/screener.mjs');
	fakeOkx(t);
	const base = { instId: 'PLTR-USDT-SWAP', accFillSz: '0.3', ordId: 'a' };
	assert.match((await fillLine({ ...base, side: 'buy', avgPx: '100', pnl: '0', fee: '-0.015', reduceOnly: 'false' })).line, /🟢 매수\(롱\) 체결 · PLTR 0\.3 @ 100\.00 \(30\.00 USDT\)/);
	assert.match((await fillLine({ ...base, side: 'sell', avgPx: '93', pnl: '-2.1', fee: '-0.01', reduceOnly: 'true', algoId: '9' })).line, /🛑 손절 체결 · PLTR 0\.3 @ 93\.00 · -2\.11 USDT \(-7\.0%\)/);
	assert.match((await fillLine({ ...base, side: 'sell', avgPx: '110', pnl: '3', fee: '-0.02', reduceOnly: 'true', algoClOrdId: 'cdx' })).line, /💰 익절 체결 .* \+2\.98 USDT \(\+10\.0%\)/);
	assert.match((await fillLine({ ...base, side: 'sell', avgPx: '105', pnl: '1.5', fee: '-0.02', reduceOnly: 'true', clOrdId: 'cdxyzc' })).line, /💰 신호 청산 체결/);

	// 처음엔 지금부터 세고, 그 뒤 새 체결만(스크리너 종목만) 한 번씩 알린다.
	const first = await newFills(key, undefined, 1000);
	assert.deepEqual(first.lines, []);
	t.mock.restoreAll();
	const now = Date.now();
	fakeOkx(t, { orders: [{ ...base, side: 'buy', avgPx: '100', pnl: '0', fee: '-0.015', reduceOnly: 'false', uTime: String(now) }, { ...base, ordId: 'z', instId: 'PEPE-USDT-SWAP', side: 'buy', avgPx: '1', uTime: String(now) }] });
	const second = await newFills(key, { since: now - 1000, seen: [], total: 0 });
	assert.equal(second.lines.length, 1);
	const third = await newFills(key, second.mark);
	assert.equal(third.lines.length, 0);
});

test('정기 브리핑은 한국 시간 8시·20시 칸마다 한 번이고, 보유·평가손익·전략·가상 보유를 적는다', async () => {
	const { briefSlot, briefing } = await import('../personal/screener.mjs');
	const kst = (h, m = 0) => Date.UTC(2026, 11, 10, h - 9, m);
	assert.equal(briefSlot(kst(7, 59)), null);
	assert.equal(briefSlot(kst(8)), '2026-12-10 8시');
	assert.equal(briefSlot(kst(19, 59)), '2026-12-10 8시');
	assert.equal(briefSlot(kst(23)), '2026-12-10 20시');
	const lines = briefing(
		{ equity: 1000, available: 600, positions: [{ instId: 'NVDA-USDT-SWAP', pos: 1, avgPx: 150, markPx: 153, upl: 3, lever: 2 }, { instId: 'BTC-USDT-SWAP', pos: -0.01, avgPx: 90000, markPx: 91800, upl: -18, lever: 4 }] },
		{ labels: { 'NVDA-USDT-SWAP': 'IBS 눌림' }, paper: [{ sym: 'PLTR', name: '50일선 추세' }], today: -5, total: 12.5 },
	);
	assert.deepEqual(lines, [
		'💼 자산 1000.00 USDT · 주문 가능 600.00 USDT',
		'📦 보유 2종목 · 평가손익 -15.00 USDT',
		'· NVDA 롱 150.00 → 153.00 (+2.0%) · +3.00 USDT · 2배 · IBS 눌림',
		'· BTC 숏 90,000 → 91,800 (-2.0%) · -18.00 USDT · 4배',
		'📝 신호만 있고 실주문 없는 보유: PLTR(50일선 추세)',
		'📊 오늘 확정 -5.00 USDT · 누적 확정 +12.50 USDT',
	]);
	assert.deepEqual(briefing({ equity: 10, available: 10, positions: [] }), ['💼 자산 10.00 USDT · 주문 가능 10.00 USDT', '📦 보유 없음']);
});

test('매도: 거래소 손절·익절이 이미 체결됐으면 또 팔지 않고, 주문이 실패하고 포지션이 남아 있으면 장부에 남긴다', async (t) => {
	const { desk, stockOrders, presetOf } = await import('../personal/screener.mjs');
	const config = { preset: 'balanced', liveTrading: true, okxTrade: key };
	const exit = () => ({ sym: 'NVDA', kind: 'ibs', demo: { sz: '1.00', tag: 'cdabc', acct: 'live', guarded: true } });
	const sell = (calls) => calls.filter((c) => c.path.endsWith('/trade/order') && c.method === 'POST');

	let calls = fakeOkx(t); // 걸어 둔 익절이 안 보임 = 거래소가 이미 정리
	let x = exit();
	await stockOrders(desk(config, presetOf(config)), { exits: [x], entries: [] });
	assert.equal(sell(calls).length, 0);
	assert.equal(x.closeFailed, undefined);

	t.mock.restoreAll();
	calls = fakeOkx(t, { pending: [{ algoId: 'a1', algoClOrdId: 'cdabc' }], orderError: 'Service temporarily unavailable', positions: [{ instId: 'NVDA-USDT-SWAP', pos: '1' }] });
	x = exit();
	await stockOrders(desk(config, presetOf(config)), { exits: [x], entries: [] });
	assert.equal(sell(calls).length, 1);
	assert.equal(x.closeFailed, true);
	assert.ok(!calls.some((c) => c.path.endsWith('/cancel-algos'))); // 못 팔았으니 익절 주문도 그대로 둔다

	t.mock.restoreAll();
	calls = fakeOkx(t, { pending: [{ algoId: 'a1', algoClOrdId: 'cdabc' }] });
	x = exit();
	await stockOrders(desk(config, presetOf(config)), { exits: [x], entries: [] });
	assert.equal(sell(calls)[0].body.reduceOnly, true);
	assert.equal(x.closeFailed, undefined);
	assert.deepEqual(calls.find((c) => c.path.endsWith('/cancel-algos')).body, [{ algoId: 'a1', instId: 'NVDA-USDT-SWAP' }]);
});

test('알림 글은 줄 경계에서 나눠 모두 보낸다', async () => {
	const { chunks } = await import('../server.mjs');
	const text = Array.from({ length: 300 }, (_, i) => `줄 ${i} ${'x'.repeat(20)}`).join('\n');
	const parts = chunks(text, 4000);
	assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
	assert.equal(parts.join('\n'), text);
	assert.deepEqual(chunks('a'.repeat(9000), 4000).map((p) => p.length), [4000, 4000, 1000]);
});

test('텔레그램 명령: 모르는 명령은 도움말, 정리는 확인을 한 번 더 받아야 실행한다', async () => {
	const { telegramCommand, TELEGRAM_HELP } = await import('../server.mjs');
	assert.equal(await telegramCommand('/도움'), TELEGRAM_HELP);
	assert.equal(await telegramCommand('/아무거나'), TELEGRAM_HELP);
	assert.match(await telegramCommand('/정리확인'), /먼저 \/정리/); // 정리 요청 없이 확인만 오면 아무것도 하지 않는다
});
