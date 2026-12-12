// 자동매매 스타일: 안정형(VIX 확대 + 하락장 숏), 공격형(+ 불타기 사다리). 실제 OKX·야후·바이낸스로 나가지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAR, evaluateCoins, ladderChartSvg, migrateAdds, openFromEntry, watchCoins } from '../personal/screener-coins.mjs';
import { breakerLimit, coinOrders, createScreener, dayOf, desk, exposureOf, hedgeChartSvg, hedgeWant, HEDGE, PRESETS, presetOf, vixBefore } from '../personal/screener.mjs';

const DAY = 86400;
const LADDER = PRESETS.attack.coin.ladder;
const coinBars = (n, tweak = () => {}) => Array.from({ length: n }, (_, i) => { const bar = { time: 1.7e9 + i * BAR, open: 100, high: 101, low: 99, close: 100, volume: 1 }; tweak(i, bar); return bar; });
const lots = (usdt, px) => (Math.floor(usdt / px / 0.01 + 1e-9) * 0.01).toFixed(2);

test('스타일 목록: 안정형·공격형의 최대 노출과 낙폭 차단 한도', () => {
	assert.equal(PRESETS.steady.vix.above, 28);
	assert.equal(PRESETS.attack.hedge.size, 0.2);
	assert.ok(Math.abs(exposureOf(PRESETS.attack) - 4.2) < 1e-9); // 주식 0.1×8×2 + 코인 0.3×8 + 숏 0.2
	assert.ok(Math.abs(exposureOf(PRESETS.balanced) - 3.2) < 1e-9);
	assert.equal(breakerLimit({ preset: 'attack' }), 0.5);
	assert.equal(breakerLimit({ preset: 'steady' }), 0.35);
	assert.equal(breakerLimit({ preset: 'attack', exposure: 2 }), 0.25);
	const half = presetOf({ preset: 'attack', exposure: 2.1 });
	assert.ok(Math.abs(half.hedge.size - 0.1) < 1e-9 && Math.abs(half.coin.size - 0.15) < 1e-9);
	for (const p of [PRESETS.steady, PRESETS.attack]) assert.match(p.note, /연\s+\d+%.*최대 낙폭 −\d+%/); // 화면이 이 글에서 숫자를 읽는다
});

test('사다리 불타기: 1.5 ATR마다 최대 3번, 살 때마다 손절을 직전 단계로 올리고 자리가 없으면 멈춘다', () => {
	const rise = coinBars(250, (i, b) => { if (i >= 240) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } });
	const position = openFromEntry({ sym: 'SOL', kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, rise[239].time);
	const r = evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position] }, 8, 0, LADDER);
	const p = r.keep[0];
	assert.deepEqual(p.adds.map((a) => a.price), [103, 106, 109]);
	assert.equal(p.floor, 106); // 3번째 뒤 바닥 = 2번째 추가가
	assert.ok(p.stop >= 106);
	assert.equal(position.adds, undefined); // 원래 장부는 건드리지 않는다
	// 자리 2개만 남으면 두 번까지만.
	const others = Array.from({ length: 5 }, (_, k) => openFromEntry({ sym: `Z${k}`, kind: 'lshape', dir: 1, entry: 100, stop: 92, atr: 2 }, rise[239].time));
	assert.equal(evaluateCoins({ BTC: rise, SOL: rise }, { positions: [position, ...others] }, 8, 0, LADDER).keep[0].adds.length, 2);
	// 바닥 밑으로 떨어지면 올린 손절에서 나가고, 불타기분 평균 수익률을 적는다.
	const drop = coinBars(260, (i, b) => { if (i >= 240 && i < 250) { b.high = 100 + (i - 239) * 3; b.close = b.high - 1; b.low = b.high - 2; } if (i >= 250) { b.high = 100; b.low = 90; b.close = 95; } });
	const out = evaluateCoins({ BTC: drop, SOL: drop }, { positions: [p] }, 8, 0, LADDER).exits[0];
	assert.ok(out.exit >= 106);
	assert.ok(Math.abs(out.addRet - [103, 106, 109].reduce((s, x) => s + out.exit / x - 1, 0) / 3) < 1e-12);
});

test('장중 감시: 한 1분봉이 여러 단계를 넘으면 그만큼 사고 손절을 올린다', () => {
	const book = { positions: [{ sym: 'SOL', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2 }] };
	const { adds, alerts } = watchCoins(book, { SOL: [{ time: 1, high: 106.5, low: 101, close: 106 }] }, { ladder: LADDER, free: 5 });
	assert.equal(adds.length, 1);
	assert.deepEqual(book.positions[0].adds.map((a) => a.price), [103, 106]);
	assert.equal(book.positions[0].stop, 103);
	assert.equal(alerts.filter((a) => a.startsWith('➕ 불타기')).length, 2);
});

test('예전 장부의 단일 불타기(added)는 사다리 목록으로 옮긴다', () => {
	const book = migrateAdds({ positions: [{ sym: 'SOL', added: { price: 104, time: 1, demo: { sz: '1' } } }, { sym: 'ETH' }] });
	assert.deepEqual(book.positions[0].adds, [{ price: 104, time: 1, demo: { sz: '1' } }]);
	assert.equal('added' in book.positions[0], false);
	assert.equal(book.positions[1].adds, undefined);
});

test('하락장 숏 조건: 1200봉 평균 아래이고 평균이 120봉 전보다 낮을 때만', () => {
	const fall = Array.from({ length: 1500 }, (_, i) => ({ time: i * BAR, close: 300 - i * 0.1 }));
	assert.equal(hedgeWant(fall).want, true);
	const rise = Array.from({ length: 1500 }, (_, i) => ({ time: i * BAR, close: 100 + i * 0.1 }));
	assert.equal(hedgeWant(rise).want, false);
	const bounce = fall.map((b, i) => (i === 1499 ? { ...b, close: 500 } : b)); // 평균 위로 튀면 정리
	assert.equal(hedgeWant(bounce).want, false);
	assert.equal(hedgeWant(fall.slice(-1000)), null); // 봉이 모자라면 판단하지 않는다
});

test('VIX: 신호일 전 거래일 종가를 쓴다', () => {
	const bars = [{ time: Date.UTC(2026, 11, 8, 14, 30) / 1000, close: 20 }, { time: Date.UTC(2026, 11, 9, 14, 30) / 1000, close: 31 }, { time: Date.UTC(2026, 11, 10, 14, 30) / 1000, close: 25 }];
	assert.equal(vixBefore(bars, '2026-12-10'), 31);
	assert.equal(vixBefore(bars, '2026-12-08'), null);
});

/** OKX 흉내. pending: 거래소에 걸린 우리 예약 주문(종류별). binance·yahoo: 주소 → 응답(없으면 404). */
function okxWorld(t, { equity = 1000, binance = null, yahoo = null, pending = { conditional: [], move: [] } } = {}) {
	const world = { calls: [], pending, tags: [] };
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url), path = u.pathname, method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : null;
		if (u.hostname.includes('binance')) return binance ? binance(u) : new Response('', { status: 404 });
		if (u.hostname.includes('yahoo')) return yahoo ? yahoo(u) : new Response('', { status: 404 });
		assert.equal(u.hostname, 'www.okx.com');
		assert.doesNotMatch(path, /withdraw|transfer/);
		world.calls.push({ path, query: u.search, method, body });
		if (path.endsWith('/trade/order') && method === 'POST' && !body.reduceOnly) world.tags.push(body.clOrdId); // 진입에 붙인 손절이 거래소에 걸려 있다
		const reply = (data) => new Response(JSON.stringify({ code: '0', data }));
		const sym = (u.searchParams.get('instId') ?? '').replace('-USDT-SWAP', '');
		if (path.endsWith('/trade/order') && method === 'GET') return reply([{ ordId: 'o1', clOrdId: u.searchParams.get('clOrdId'), accFillSz: '100', state: 'filled' }]);
		return reply(path.endsWith('/account/config') ? [{ perm: 'read_only,trade', posMode: 'net_mode' }]
			: path.endsWith('/account/balance') ? [{ details: [{ ccy: 'USDT', eq: String(equity), availBal: String(equity) }] }]
			: path.endsWith('/public/instruments') ? [{ instId: `${sym}-USDT-SWAP`, ctVal: '1', lotSz: '0.01', minSz: '0.01', tickSz: '0.01', lever: '20' }]
			: path.endsWith('/trade/order') ? [{ ordId: 'o1' }]
			: path.endsWith('/orders-algo-pending') ? (u.searchParams.get('ordType').includes('conditional') ? (world.pending.conditional === 'ours' ? world.tags.map((tag) => ({ algoId: `a-${tag}`, algoClOrdId: tag })) : world.pending.conditional) : world.pending.move)
			: []);
	});
	return world;
}
const key = { key: 'k', secret: 's', passphrase: 'p' };
const attackLive = { preset: 'attack', liveTrading: true, okxTrade: key };
const harness = (state) => {
	const box = { state, sent: [] };
	box.screener = createScreener({ settings: async () => ({ enabled: true, ...attackLive }), loadState: async () => structuredClone(box.state), saveState: async (s) => { box.state = structuredClone(s); }, broadcast: async (title, body) => { box.sent.push({ title, body }); } });
	return box;
};

test('사다리 주문: 새 불타기분을 사고, 바닥보다 낮은 다리 손절만 올리며 거래소 추적 손절은 남긴다', async (t) => {
	const world = okxWorld(t, { pending: { conditional: [{ algoId: 'a-sl', algoClOrdId: 'cdsol' }], move: [{ algoId: 'a-trail', algoClOrdId: 'cdsolt' }] } });
	const p = { sym: 'SOL', kind: 'lshape', dir: 1, entry: 100, stop: 103, floor: 100, atr: 2, demo: { sz: '1.00', tag: 'cdsol', acct: 'live', guarded: true, stop: 92, trail: true }, adds: [{ price: 103, time: 1 }] };
	await coinOrders(desk(attackLive, presetOf(attackLive).coin), { exits: [], cancels: [], keep: [p], entries: [] });
	const posts = world.calls.filter((c) => c.method === 'POST');
	const buy = posts.find((c) => c.path.endsWith('/trade/order'));
	assert.equal(buy.body.side, 'buy');
	assert.equal(buy.body.attachAlgoOrds[0].slTriggerPx, '103.00'); // 새 다리는 지금 손절로
	assert.ok(p.adds[0].demo);
	const restop = posts.find((c) => c.path.endsWith('/order-algo') && c.body.ordType === 'conditional');
	assert.equal(restop.body.slTriggerPx, '100.00'); // 원 포지션 손절 92 → 바닥 100
	assert.equal(p.demo.stop, 100);
	const cancelled = posts.filter((c) => c.path.endsWith('/cancel-algos')).flatMap((c) => c.body.map((x) => x.algoId));
	assert.deepEqual(cancelled, ['a-sl']); // 추적 손절(a-trail)은 지우지 않는다
	assert.ok(posts.some((c) => c.body?.ordType === 'move_order_stop')); // ㄴ자 불타기분도 추적 손절
});

/** 끝난 BTC 4시간봉 n개(마지막이 방금 끝난 봉). 꾸준히 내린다. bounce면 마지막 봉이 평균 위로 튄다. */
function btcKlines(n, { bounce = false } = {}) {
	const last = (Math.floor((Date.now() / 1000 - 60) / BAR) * BAR - BAR) * 1000;
	return Array.from({ length: n }, (_, i) => {
		const close = bounce && i === n - 1 ? 900 : 400 - (1500 - n + i) * 0.1, time = last - (n - 1 - i) * BAR * 1000;
		return [time, String(close), String(close + 1), String(close - 1), String(close), '1', time + BAR * 1000 - 1];
	});
}

test('하락장 숏: 조건이 서면 BTC를 자산의 20%만큼 2배 격리로 숏하고 비상 손절을 걸며, 풀리면 정리한다', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Math.floor(Date.now() / 1000 / BAR) * BAR * 1000 + 2 * 60_000 }); // 봉 마감 2분 뒤(늦은 신호 아님)
	let bounce = false;
	const world = okxWorld(t, { pending: { conditional: 'ours', move: [] }, binance: (u) => (u.searchParams.get('symbol') === 'BTCUSDT' ? new Response(JSON.stringify(btcKlines(Number(u.searchParams.get('limit')), { bounce }))) : new Response('', { status: 404 })) });
	const box = harness({ coin: { lastBar: 1, positions: [], pending: [] } });
	await box.screener.tick(); // 주식(야후 없음) 단계는 실패해도 코인 단계는 돈다
	const short = world.calls.find((c) => c.method === 'POST' && c.path.endsWith('/trade/order'));
	assert.equal(short.body.side, 'sell');
	assert.equal(short.body.instId, 'BTC-USDT-SWAP');
	const px = Number(btcKlines(1500).at(-1)[4]);
	assert.equal(short.body.sz, lots(1000 * 0.2, px));
	assert.ok(Math.abs(Number(short.body.attachAlgoOrds[0].slTriggerPx) - px * 1.4) < 0.01);
	assert.equal(world.calls.find((c) => c.path.endsWith('/set-leverage')).body.lever, String(HEDGE.lever));
	assert.equal(box.state.hedge.open.demo.acct, 'live');
	assert.ok(box.state.journal.some((r) => r.strategy === HEDGE.name && r.result === 'ordered'));
	assert.ok(box.sent.some((m) => /하락장 숏 진입/.test(m.title)));

	// 다음 봉: 평균 위로 튀면 정리(우리 비상 손절이 아직 걸려 있으니 거래소가 닫은 게 아니다).
	bounce = true;
	world.calls.length = 0;
	box.state.coin.lastBar = 1;
	await box.screener.tick();
	const close = world.calls.find((c) => c.method === 'POST' && c.path.endsWith('/trade/order'));
	assert.deepEqual([close.body.side, close.body.reduceOnly], ['buy', true]);
	assert.equal(box.state.hedge.open, null);
	assert.equal(box.state.history.at(-1).kind, 'hedge');
});

test('VIX 확대: 전날 VIX가 28을 넘으면 그날 주식 진입 금액을 2배로', async (t) => {
	const last = Math.floor(Date.now() / 1000 - 7 * 3600);
	const daily = (sym) => Array.from({ length: 220 }, (_, i) => {
		const close = sym === '%5EVIX' ? (i === 218 ? 35 : 15) : sym === 'TSLA' && i === 218 ? 150 : 100 + i; // TSLA: 마지막 날 50일선 위로(추세 신호)
		return { time: last - (219 - i) * DAY, high: close + 1, low: close - 1, close };
	});
	const yahoo = (u) => {
		const bars = daily(u.pathname.split('/').pop());
		return new Response(JSON.stringify({ chart: { result: [{ timestamp: bars.map((b) => b.time), indicators: { quote: [{ high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close) }] } }] } }));
	};
	const world = okxWorld(t, { yahoo });
	const box = harness({ lastDay: dayOf(last - DAY), positions: [] });
	await box.screener.run().catch(() => {}); // 코인(바이낸스 없음)은 실패해도 된다
	const buys = world.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/trade/order') && !c.body.reduceOnly);
	assert.equal(buys.length, 1);
	assert.equal(buys[0].body.sz, lots(1000 * 0.2, 319)); // 자산 1000의 20% (평소 10%)
	assert.match(box.sent.find((m) => /주식/.test(m.title)).body, /전날 VIX 35\.0 > 28 · 오늘 주식 진입 2배/);
});

test('하락장 숏 차트: 4시간봉을 일봉으로 묶고 200일선·진입가·비상 손절을 그린다(정리 땐 비상 손절 없음)', () => {
	const bars = coinBars(1500, (i, bar) => { bar.close = 200 - i / 10; bar.high = bar.close + 1; bar.low = bar.close - 1; });
	const svg = hedgeChartSvg({ entry: 60 }, bars);
	assert.equal((svg.match(/<line x1="[^"]+" x2="[^"]+" y1="[^"]+" y2="[^"]+" stroke="#(26a69a|ef5350)" stroke-width="1.2"/g) ?? []).length, 120);
	assert.match(svg, /숏 진입/);
	assert.match(svg, /비상 손절/);
	assert.match(svg, /<polyline [^>]*stroke="#f0b429"/);
	const closed = hedgeChartSvg({ entry: 60 }, bars, { exit: 55, why: '200일선 위' });
	assert.match(closed, /정리 55/);
	assert.doesNotMatch(closed, /비상 손절/);
});

test('불타기 차트: 첫 진입·단계별 추가가·올린 손절·다음 단계를 그리고, 마지막 단계면 다음 단계가 없다', () => {
	const bars = coinBars(80, (i, bar) => { bar.close = 100 + i / 4; bar.high = bar.close + 1; bar.low = bar.close - 1; });
	const p = { sym: 'SOL', kind: 'lshape', dir: 1, entry: 100, atr: 2, stop: 100, adds: [{ price: 103, time: 0 }] };
	const svg = ladderChartSvg(p, bars, LADDER);
	for (const label of ['첫 진입', '불타기 1', '손절', '다음 불타기', 'SOL ㄴ자 불타기 1번째']) assert.match(svg, new RegExp(label));
	assert.match(svg, /다음 106/);
	const done = ladderChartSvg({ ...p, stop: 106, adds: [{ price: 103 }, { price: 106 }, { price: 109 }] }, bars, LADDER);
	assert.doesNotMatch(done, /다음 불타기/);
	assert.match(done, /단계 끝/);
});
