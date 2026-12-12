// 장부 ↔ 거래소 대조: ICT 지정가 체결을 OKX 주문 상태로 확인 · 거래소가 닫은 포지션 장부 정리 · 앱 시작 대조 · 진입 전 실제 노출 확인.
// 실제 OKX·야후·바이낸스로 나가지 않는다. fetch를 가짜로 바꿔 주소별로 답한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreener, dayOf } from '../personal/screener.mjs';
import { evaluateCoins, BAR } from '../personal/screener-coins.mjs';

const DAY = 86400;
const key = (name) => ({ key: `KEY-${name}`, secret: `SECRET-${name}`, passphrase: `PASS-${name}` });

/** 꾸준히 오르는 일봉 220개(정규장이 30분 전에 끝남). trend면 마지막 날 50일선 돌파 신호가 난다. */
function daily(trend) {
	const last = Math.floor(Date.now() / 1000 - 7 * 3600);
	return Array.from({ length: 220 }, (_, i) => {
		const close = trend && i === 218 ? 150 : 100 + i;
		return { time: last - (219 - i) * DAY, high: close + 1, low: close - 1, close };
	});
}
/** 100 근처에서 옆으로 가는 4시간봉 n개. 마지막 봉이 last에 시작한다. */
function flat(n, last, tweak = () => {}) {
	return Array.from({ length: n }, (_, i) => {
		const bar = { time: last - (n - 1 - i) * BAR, open: 100, high: 101, low: 99, close: 100, volume: 1 };
		tweak(i, bar);
		return bar;
	});
}

/**
 * OKX·야후·바이낸스 흉내. signals: 추세 신호를 낼 주식, coins: { SOL: 4시간봉 }, order: 지정가 주문 상태(취소하면 canceled로 바뀜),
 * positions/pending/closed: 거래소 포지션·예약 주문·닫힌 포지션 내역, positionsError: 포지션 조회 실패 글.
 */
function fakeWorld(t, { equity = 1000, signals = [], coins = {}, order = null, positions = [], pending = [], closed = [], positionsError = null } = {}) {
	const calls = [], world = { calls, order };
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url), path = u.pathname;
		if (u.hostname.includes('yahoo')) {
			const bars = daily(signals.includes(path.split('/').pop()));
			return new Response(JSON.stringify({ chart: { result: [{ timestamp: bars.map((b) => b.time), indicators: { quote: [{ high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close) }] } }] } }));
		}
		if (u.hostname.includes('binance')) {
			const bars = coins[u.searchParams.get('symbol').replace('USDT', '')];
			if (!bars || u.searchParams.get('interval') !== '4h') return new Response('[]', { status: bars ? 200 : 404 });
			return new Response(JSON.stringify(bars.map((b) => [b.time * 1000, b.open, b.high, b.low, b.close, b.volume, (b.time + BAR) * 1000 - 1])));
		}
		assert.equal(u.hostname, 'www.okx.com', `모르는 주소: ${url}`);
		assert.doesNotMatch(path, /withdraw|transfer/);
		const method = init.method ?? 'GET';
		calls.push({ path, query: u.search, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
		if (positionsError && path.endsWith('/account/positions')) return new Response(JSON.stringify({ code: '1', msg: positionsError, data: [] }));
		if (path.endsWith('/trade/cancel-order')) world.order = { ...world.order, state: 'canceled' };
		const sym = (u.searchParams.get('instId') ?? '').replace('-USDT-SWAP', '');
		const data = path.endsWith('/account/config') ? [{ perm: 'read_only,trade', posMode: 'net_mode' }]
			: path.endsWith('/account/balance') ? [{ details: [{ ccy: 'USDT', eq: String(equity), availBal: String(equity) }] }]
			: path.endsWith('/account/positions') ? positions
			: path.endsWith('/account/positions-history') ? closed
			: path.endsWith('/public/instruments') ? [{ instId: `${sym}-USDT-SWAP`, ctVal: '1', lotSz: '0.01', minSz: '0.01', tickSz: '0.01', lever: '20' }]
			: path.endsWith('/trade/order') ? (method === 'GET' ? [world.order ?? { ordId: 'o1', state: 'filled' }] : [{ ordId: 'o1' }])
			: path.endsWith('/orders-algo-pending') ? (u.searchParams.get('ordType').includes('conditional') ? pending : [])
			: [];
		return new Response(JSON.stringify({ code: '0', data }));
	});
	return world;
}

/** 장부를 메모리에 두는 스크리너. */
function harness(config, state) {
	const box = { state, sent: [] };
	box.screener = createScreener({ settings: async () => config, loadState: async () => structuredClone(box.state), saveState: async (next) => { box.state = structuredClone(next); }, broadcast: async (title, body) => { box.sent.push({ title, body }); } });
	return box;
}
const posts = (world, tail) => world.calls.filter((c) => c.method === 'POST' && c.path.endsWith(tail));
const entryOrders = (world) => posts(world, '/trade/order').filter((c) => !c.body.reduceOnly);
const today = () => dayOf(daily(false).at(-1).time), yesterday = () => dayOf(daily(false).at(-2).time);
const lastBar = () => Math.floor((Date.now() / 1000 - 60) / BAR) * BAR - BAR;
const waitingOrder = (last, extra = {}) => ({ sym: 'SOL', kind: 'ictLong', dir: 1, entry: 97, stop: 90, cancel: 110, atr: 2, waited: 0, lastBar: last - BAR, placed: last - BAR, demo: { sz: '1.00', ordId: 'L1', tag: 'cdsol', acct: 'live', guarded: true }, ...extra });
const live = (sym, tag, extra = {}) => ({ sym, kind: 'trend', day: '2025-01-01', lastDay: '2099-01-01', entry: 100, held: 0, demo: { sz: '1.00', tag, acct: 'live', guarded: true, stop: 95 }, ...extra });

test('ICT 지정가: 거래소 주문 상태가 있으면 바이낸스 봉이 아니라 그 상태를 따른다', () => {
	const last = 1000 * BAR, quiet = flat(60, last), touched = flat(60, last, (i, b) => { if (i === 59) b.low = 96; });
	const book = (extra) => ({ lastBar: last - BAR, positions: [], pending: [waitingOrder(last, extra)] });
	const run = (sol, state, extra) => evaluateCoins({ BTC: quiet, SOL: sol }, book(extra), 8, 0, 0, state && new Map([['L1', state]]));

	assert.equal(run(touched, null).fills.length, 1); // 상태를 모르면 예전처럼 봉으로 체결
	let r = run(touched, { state: 'live' }); // 봉은 닿았지만 거래소는 미체결
	assert.deepEqual([r.fills.length, r.waiting.length, r.waiting[0].waited], [0, 1, 1]);
	r = run(quiet, { state: 'filled', px: 97.2 }); // 봉은 안 닿았지만 거래소는 체결
	assert.deepEqual([r.fills.length, r.keep[0].entry, r.keep[0].demo.ordId, r.waiting.length], [1, 97.2, 'L1', 0]);
	r = run(quiet, { state: 'canceled' });
	assert.deepEqual([r.cancels[0].why, r.cancels[0].demo, r.waiting.length, r.fills.length], ['거래소에서 취소됨', undefined, 0, 0]);
	r = run(quiet, { state: 'live' }, { waited: 11 }); // 대기 만료는 그대로 취소(주문 정보를 달고 가서 거래소 주문을 지운다)
	assert.deepEqual([r.cancels[0].why, r.cancels[0].demo.ordId], ['12봉 안에 안 닿음', 'L1']);
	r = run(flat(60, last, (i, b) => { if (i === 59) b.high = 111; }), { state: 'filled', px: 97 }, { waited: 11 }); // 체결된 주문은 취소하지 않는다
	assert.deepEqual([r.cancels.length, r.fills.length], [0, 1]);
});

test('ICT 지정가 부분 체결: 나머지를 취소하고 체결분만 보유하며 손절이 없으면 따로 건다', async (t) => {
	const last = lastBar(), bars = flat(60, last);
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('partial') };
	const state = () => ({ lastDay: today(), positions: [], coin: { lastBar: last - BAR, positions: [], pending: [waitingOrder(last)] } });

	let world = fakeWorld(t, { coins: { BTC: bars, SOL: bars }, order: { ordId: 'L1', state: 'partially_filled', accFillSz: '0.40', avgPx: '97.1' } });
	let box = harness(config, state());
	await box.screener.run();
	assert.equal(posts(world, '/trade/cancel-order').length, 1);
	const [stop] = posts(world, '/trade/order-algo');
	assert.deepEqual([stop.body.sz, stop.body.slTriggerPx, stop.body.reduceOnly, stop.body.side], ['0.40', '90.00', true, 'sell']);
	assert.deepEqual([box.state.coin.pending.length, box.state.coin.positions[0].entry, box.state.coin.positions[0].demo.sz], [0, 97.1, '0.40']);
	assert.match(box.sent.at(-1).body, /✅ 체결 · SOL ICT 롱/);
	assert.ok(world.calls.every((c) => c.headers['x-simulated-trading'] === undefined)); // 실계좌 키

	// 봉은 지정가에 닿았지만 거래소는 미체결: 장부는 대기 그대로, 주문도 건드리지 않는다.
	t.mock.restoreAll();
	world = fakeWorld(t, { coins: { BTC: bars, SOL: flat(60, last, (i, b) => { if (i === 59) b.low = 96; }) }, order: { ordId: 'L1', state: 'live', accFillSz: '0' } });
	box = harness({ ...config, okxTrade: key('waiting') }, state());
	await box.screener.run();
	assert.deepEqual([box.state.coin.pending.length, box.state.coin.positions.length, box.state.coin.pending[0].waited], [1, 0, 1]);
	assert.equal(world.calls.filter((c) => c.method === 'POST').length, 0);

	// 대기 만료로 취소하는 사이에 체결된 몫은 보유로 적는다.
	t.mock.restoreAll();
	world = fakeWorld(t, { coins: { BTC: bars, SOL: bars }, order: { ordId: 'L1', state: 'live', accFillSz: '0.30', avgPx: '97' }, pending: [{ algoId: 'a1', algoClOrdId: 'cdsol' }] });
	box = harness({ ...config, okxTrade: key('expired') }, { ...state(), coin: { lastBar: last - BAR, positions: [], pending: [waitingOrder(last, { waited: 11 })] } });
	await box.screener.run();
	assert.equal(posts(world, '/trade/cancel-order').length, 1);
	assert.equal(posts(world, '/trade/order-algo').length, 0); // 붙어 있는 손절이 있으면 또 걸지 않는다
	assert.deepEqual([box.state.coin.pending.length, box.state.coin.positions[0].demo.sz, box.state.coin.positions[0].entry], [0, '0.30', 97]);
});

test('거래소가 이미 닫은 포지션: 수량 0·예약 주문 없음이면 장부에서 닫고 기록·알림, 못 읽으면 그대로 둔다', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('closed') };
	const coin = { sym: 'SOL', kind: 'lshape', dir: 1, entry: 200, stop: 190, risk: 10, best: 200, held: 3, lastBar: 0, opened: 1_700_000_000, atr: 2, demo: { sz: '1', tag: 'cdsol', acct: 'live', guarded: true } };
	// 코인 쪽은 이미 처리한 봉으로 두어(lastBar) 주식 확인의 장부 정리만 본다.
	const state = () => ({ lastDay: yesterday(), positions: [live('NVDA', 'cdnv'), live('AMD', 'cdamd'), { sym: 'AAPL', kind: 'ibs', day: '2025-01-01', lastDay: '2099-01-01', entry: 1, held: 0 }], coin: { lastBar: lastBar(), positions: [coin], pending: [] } });

	// AMD는 거래소에 아직 있고, AAPL은 신호만 있는 보유라 건드리지 않는다.
	let world = fakeWorld(t, { positions: [{ instId: 'AMD-USDT-SWAP', pos: '1', avgPx: '100' }], closed: [{ closeAvgPx: '96' }] });
	let box = harness(config, state());
	await box.screener.run();
	assert.deepEqual(box.state.positions.map((p) => p.sym), ['AMD', 'AAPL']);
	assert.equal(box.state.coin.positions.length, 0);
	assert.deepEqual(box.state.history.map((h) => [h.sym, h.exit, h.why, Boolean(h.coin)]), [['NVDA', 96, '거래소 체결', false], ['SOL', 96, '거래소 체결', true]]);
	assert.ok(Math.abs(box.state.history[0].ret + 0.04) < 1e-12);
	const note = box.sent.find((m) => m.title === 'ChartDesk 장부 정리');
	assert.match(note.body, /실계좌 NVDA 50일선 추세 · 거래소 손절·익절로 정리됨 · 96\.00 \(-4\.0%\)/);
	assert.match(note.body, /실계좌 SOL ㄴ자/);
	assert.equal(posts(world, '/trade/order').length, 0); // 닫힌 포지션에 매도 주문을 내지 않는다

	// 포지션 조회 실패 → 장부 그대로.
	t.mock.restoreAll();
	fakeWorld(t, { positionsError: 'Service temporarily unavailable' });
	box = harness({ ...config, okxTrade: key('closed2') }, state());
	await box.screener.run();
	assert.deepEqual([box.state.positions.length, box.state.coin.positions.length, box.state.history?.length ?? 0], [3, 1, 0]);
	assert.equal(box.sent.some((m) => m.title === 'ChartDesk 장부 정리'), false);

	// 수량은 0이어도 우리 예약 주문이 남아 있으면 그대로 둔다.
	t.mock.restoreAll();
	fakeWorld(t, { pending: [{ algoId: 'a1', algoClOrdId: 'cdnv' }, { algoId: 'a2', algoClOrdId: 'cdamd' }, { algoId: 'a3', algoClOrdId: 'cdsol' }] });
	box = harness({ ...config, okxTrade: key('closed3') }, state());
	await box.screener.run();
	assert.deepEqual([box.state.positions.length, box.state.coin.positions.length], [3, 1]);
});

test('앱 시작 대조: 실계좌 장부와 거래소가 다르면 한 번 알리고, 같거나 키가 없으면 조용하다', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('start') };
	const state = { positions: [live('NVDA', 'cdnv')], coin: { positions: [], pending: [] } }, pending = [{ algoId: 'a1', algoClOrdId: 'cdnv' }];
	const row = (sym) => ({ instId: `${sym}-USDT-SWAP`, pos: '1', avgPx: '100' });

	const world = fakeWorld(t, { positions: [row('DOGE')], pending });
	let box = harness(config, structuredClone(state));
	const diff = await box.screener.reconcile();
	assert.deepEqual([diff.onlyLedger, diff.onlyExchange], [['NVDA'], ['DOGE']]);
	assert.deepEqual(box.sent.map((m) => m.title), ['ChartDesk 시작 점검']);
	assert.match(box.sent[0].body, /장부에만 있음: NVDA[^\n]*\n· 거래소에만 있음: DOGE/);
	assert.ok(world.calls.every((c) => c.method === 'GET'));

	t.mock.restoreAll();
	fakeWorld(t, { positions: [row('NVDA')], pending });
	box = harness(config, structuredClone(state));
	await box.screener.reconcile();
	assert.equal(box.sent.length, 0);

	box = harness({ enabled: true, preset: 'balanced' }, structuredClone(state));
	assert.equal(await box.screener.reconcile(), null);
});

test('진입 전 실제 노출 확인: 거래소 명목 합이 한도를 넘거나 장부 밖 포지션이 있으면 그 진입을 건너뛴다', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true };
	const run = async (name, options, signals = ['TSLA'], extra = {}) => {
		t.mock.restoreAll();
		const world = fakeWorld(t, { signals, ...options });
		const box = harness({ ...config, ...extra, okxTrade: key(name) }, { lastDay: yesterday(), positions: [] });
		await box.screener.run();
		return { world, box, rows: box.state.journal.map((j) => [j.sym, j.result, j.reason]) };
	};
	const row = (sym, pos) => ({ instId: `${sym}-USDT-SWAP`, pos, avgPx: '100' });

	// 자산 1000 × (3.2 + 0.5) = 3700 USDT 한도. 3700은 통과, 3800은 막는다.
	let r = await run('gate1', { positions: [row('DOGE', '37')] });
	assert.equal(entryOrders(r.world).length, 1);
	r = await run('gate2', { positions: [row('DOGE', '38')] });
	assert.equal(entryOrders(r.world).length, 0);
	assert.deepEqual(r.rows, [['TSLA', 'skipped', '거래소 노출 초과']]);
	assert.match(r.box.sent.at(-1).body, /실제 포지션 합 3800\.00 USDT가 한도 3700\.00 USDT\(자산의 3\.7배\)를 넘어 새 진입을 건너뜁니다/);

	// 노출 1배 설정이면 한도도 1.5배로 내려간다(거래소가 준 notionalUsd를 쓴다).
	const big = { positions: [{ ...row('DOGE', '1'), notionalUsd: '1600' }] };
	assert.equal(entryOrders((await run('gate3', big)).world).length, 1);
	r = await run('gate4', big, ['TSLA'], { exposure: 1 });
	assert.deepEqual([entryOrders(r.world).length, r.rows[0][2]], [0, '거래소 노출 초과']);

	// 진입할 종목에 장부에 없는 포지션이 있으면 그 종목만 건너뛴다.
	r = await run('gate5', { positions: [row('TSLA', '1')] }, ['TSLA', 'HOOD']);
	assert.deepEqual(entryOrders(r.world).map((c) => c.body.instId), ['HOOD-USDT-SWAP']);
	assert.deepEqual(r.rows, [['TSLA', 'skipped', '장부 밖 포지션'], ['HOOD', 'ordered', '주문함']]);
	assert.match(r.box.sent.at(-1).body, /TSLA: 거래소에 장부에 없는 포지션이 있어 새 진입을 건너뜁니다/);

	// 포지션을 못 읽으면 안전하게 건너뛴다.
	r = await run('gate6', { positionsError: 'Service temporarily unavailable' });
	assert.equal(entryOrders(r.world).length, 0);
	assert.deepEqual(r.rows, [['TSLA', 'skipped', '거래소 포지션 조회 실패']]);
});
