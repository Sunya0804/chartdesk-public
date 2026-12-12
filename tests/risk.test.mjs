// 낙폭 차단기 · 브리핑 보호 주문 점검 · 실계좌 금액 미리보기 · 신호 처리 내역(journal).
// 실제 OKX·야후로 나가지 않는다. fetch를 가짜로 바꿔 주소별로 답한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakerStep, breakerLimit, breakerView, createScreener, dayOf, livePreview } from '../personal/screener.mjs';

const DAY = 86400;
const key = (name) => ({ key: `KEY-${name}`, secret: `SECRET-${name}`, passphrase: `PASS-${name}` });

/** 꾸준히 오르는 일봉 220개. 마지막 봉의 정규장이 lateHours 전에 끝났다. trend면 마지막 날 50일선 돌파 신호가 난다. */
function daily(trend, lateHours = 0.5) {
	const last = Math.floor(Date.now() / 1000 - (6.5 + lateHours) * 3600);
	return Array.from({ length: 220 }, (_, i) => {
		const close = trend && i === 218 ? 150 : 100 + i;
		return { time: last - (219 - i) * DAY, high: close + 1, low: close - 1, close };
	});
}

/** OKX·야후 흉내. signals: 추세 신호를 낼 종목. 보낸 OKX 요청을 calls에 남긴다. */
function fakeWorld(t, { equity = 1000, signals = [], lateHours, pending = [], pendingError = null, positions = [], tickers = [], instruments = null } = {}) {
	const calls = [], world = { equity, pending, calls };
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url), path = u.pathname;
		if (u.hostname.includes('yahoo')) {
			const bars = daily(signals.includes(path.split('/').pop()), lateHours);
			return new Response(JSON.stringify({ chart: { result: [{ timestamp: bars.map((b) => b.time), indicators: { quote: [{ high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close) }] } }] } }));
		}
		assert.equal(u.hostname, 'www.okx.com', `모르는 주소: ${url}`);
		assert.doesNotMatch(path, /withdraw|transfer/);
		calls.push({ path, query: u.search, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
		if (pendingError && path.endsWith('/orders-algo-pending')) return new Response(JSON.stringify({ code: '1', msg: pendingError, data: [] }));
		const sym = (u.searchParams.get('instId') ?? '').replace('-USDT-SWAP', '');
		const data = path.endsWith('/account/config') ? [{ perm: 'read_only,trade', posMode: 'net_mode' }]
			: path.endsWith('/account/balance') ? [{ details: [{ ccy: 'USDT', eq: String(world.equity), availBal: String(world.equity) }] }]
			: path.endsWith('/account/positions') ? positions
			: path.endsWith('/public/instruments') ? (instruments ?? [{ instId: `${sym}-USDT-SWAP`, ctVal: '1', lotSz: '0.01', minSz: sym === 'MSTR' ? '5' : '0.01', tickSz: '0.01', lever: '20' }])
			: path.endsWith('/market/tickers') ? tickers
			: path.endsWith('/trade/order') ? [{ ordId: 'o1' }]
			: path.endsWith('/orders-algo-pending') ? (u.searchParams.get('ordType').includes('conditional') ? world.pending : [])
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
const entryOrders = (world) => world.calls.filter((c) => c.path.endsWith('/trade/order') && c.method === 'POST' && !c.body.reduceOnly);
const sellOrders = (world) => world.calls.filter((c) => c.path.endsWith('/trade/order') && c.method === 'POST' && c.body.reduceOnly);
// 자리만 차지하는 신호 전용 보유(평가되지 않게 lastDay를 먼 미래로).
const fillers = (n) => Array.from({ length: n }, (_, k) => ({ sym: `X${k}`, kind: 'ibs', day: '2025-01-01', lastDay: '2099-01-01', entry: 1, held: 0 }));
const yesterday = () => dayOf(daily(false).at(-2).time);
/** 같은 마감을 다시 처리하게 장부를 되돌린다. */
const rewind = (box, positions) => { box.state = { ...box.state, lastDay: yesterday(), positions, ordering: undefined }; };

test('낙폭 차단기: 한도의 60%에서 주의 한 번, 한도에서 차단 한 번, 고점을 새로 쓰면 주의를 다시 무장한다', () => {
	assert.deepEqual([breakerLimit({}), breakerLimit({ exposure: 2 }), breakerLimit({ exposure: 1 })], [0.35, 0.25, 0.15]);
	let b, alerts;
	({ breaker: b, alerts } = breakerStep(undefined, 1000, 0.25, 1));
	assert.deepEqual([b.peak, alerts.length], [1000, 0]);
	({ breaker: b, alerts } = breakerStep(b, 860, 0.25, 2)); // −14% < 15%(한도의 60%)
	assert.equal(alerts.length, 0);
	({ breaker: b, alerts } = breakerStep(b, 850, 0.25, 3));
	assert.match(alerts[0], /낙폭 주의/);
	assert.equal(breakerStep(b, 840, 0.25, 4).alerts.length, 0); // 주의는 한 번만
	({ breaker: b, alerts } = breakerStep(b, 1100, 0.25, 5)); // 새 고점
	assert.deepEqual([b.peak, b.warned], [1100, false]);
	assert.match(breakerStep(b, 930, 0.25, 6).alerts[0], /낙폭 주의/);
	({ breaker: b, alerts } = breakerStep(b, 825, 0.25, 7)); // 정확히 −25%
	assert.match(alerts[0], /차단기 작동/);
	assert.deepEqual([b.tripped, b.trippedAt], [true, 7]);
	assert.equal(breakerStep(b, 700, 0.25, 8).alerts.length, 0); // 차단 알림도 한 번만
	assert.equal(breakerStep(b, 2000, 0.25, 9).breaker.tripped, true); // 다시 시작하기 전에는 안 풀린다
	assert.equal(breakerStep(b, 0, 0.25, 9).breaker.equity, 825); // 못 읽은 자산(0)은 무시
	assert.deepEqual(breakerView({ okxTrade: key('v'), exposure: 2 }, { breaker: b }), { limit: 0.25, peak: 1100, equity: 825, drawdown: 0.25, warned: true, tripped: true, trippedAt: 7 });
	assert.equal(breakerView({ okxTrade: key('v') }, {}), null);
});

test('낙폭 차단: 실계좌 새 진입만 멈추고 청산은 계속하며, 다시 시작하면 진입한다', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('trip') };
	const closes = daily(false), held = { sym: 'AAPL', kind: 'ibs', day: dayOf(closes[214].time), lastDay: dayOf(closes[218].time), entry: 300, held: 4, demo: { sz: '1.00', tag: 'cdabc', acct: 'live', guarded: true } };
	const world = fakeWorld(t, { equity: 600, signals: ['TSLA'], pending: [{ algoId: 'a1', algoClOrdId: 'cdabc' }] });
	const box = harness(config, { lastDay: yesterday(), positions: [held], breaker: { peak: 1000, equity: 1000, warned: false, tripped: false, trippedAt: null } });

	await box.screener.run();
	assert.equal(entryOrders(world).length, 0); // 고점 1000 → 600(−40%), 한도 35%
	assert.equal(sellOrders(world).length, 1); // 청산은 그대로
	assert.equal(box.state.breaker.tripped, true);
	assert.equal(box.sent.filter((m) => /차단기 작동/.test(m.body)).length, 1);
	assert.match(box.state.lastReport, /낙폭 차단기가 작동 중이라 새 진입을 멈춥니다/);
	const [exit, entry] = box.state.journal;
	assert.deepEqual([exit.market, exit.sym, exit.strategy, exit.action, exit.result, exit.acct, exit.size], ['stock', 'AAPL', 'IBS 눌림', 'exit', 'ordered', 'live', '1.00']);
	assert.deepEqual([entry.sym, entry.action, entry.result, entry.reason, entry.acct], ['TSLA', 'entry', 'skipped', '낙폭 차단', 'live']);

	rewind(box, []);
	await box.screener.run(); // 여전히 차단 중: 주문도, 두 번째 차단 알림도 없다
	assert.equal(entryOrders(world).length, 0);
	assert.equal(box.sent.filter((m) => /차단기 작동/.test(m.body)).length, 1);

	const reset = await box.screener.resetBreaker();
	assert.deepEqual([reset.was, reset.breaker.peak, reset.breaker.tripped, reset.breaker.drawdown], [true, 600, false, 0]);
	assert.match(box.sent.at(-1).body, /낙폭 차단기 다시 시작/);
	rewind(box, []);
	await box.screener.run();
	assert.equal(entryOrders(world).length, 1);
	assert.equal(entryOrders(world)[0].headers['x-simulated-trading'], undefined);
	assert.deepEqual([box.state.journal.at(-1).result, box.state.journal.at(-1).size], ['ordered', '0.18']); // 600 × 10% / 319
});

test('신호 처리 내역: 주문·최소 수량 미달·자리 없음·늦은 신호를 적고, 지금 확인(미리보기)은 적지 않는다', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('journal') };
	let world = fakeWorld(t, { signals: ['TSLA', 'MSTR', 'HOOD'] });
	let box = harness(config, { lastDay: yesterday(), positions: fillers(6) });
	await box.screener.run({ manual: true }).catch(() => {}); // 코인 미리보기는 데이터가 없어 실패한다
	assert.equal(box.state.journal, undefined);
	assert.equal(world.calls.filter((c) => c.method === 'POST').length, 0);

	await box.screener.run();
	assert.deepEqual(box.state.journal.map((j) => [j.sym, j.result, j.reason]), [['TSLA', 'ordered', '주문함'], ['MSTR', 'skipped', '최소 수량 미달'], ['HOOD', 'skipped', '자리 없음']]);
	const row = box.state.journal[0];
	assert.deepEqual(Object.keys(row), ['time', 'market', 'sym', 'strategy', 'action', 'result', 'reason', 'acct', 'size', 'price']);
	assert.deepEqual([row.market, row.strategy, row.action, row.acct, row.size, row.price], ['stock', '50일선 추세', 'entry', 'live', '0.31', 319]);
	assert.equal(box.state.breaker.peak, 1000); // 주문하면서 읽은 자산으로 고점을 적는다

	t.mock.restoreAll();
	world = fakeWorld(t, { signals: ['TSLA'], lateHours: 5 });
	box = harness(config, { lastDay: dayOf(daily(false, 5).at(-2).time), positions: [] });
	await box.screener.run();
	assert.equal(entryOrders(world).length, 0);
	assert.deepEqual(box.state.journal.map((j) => [j.sym, j.result, j.reason]), [['TSLA', 'skipped', '늦은 신호']]);

	// 최신 200개만 남긴다.
	t.mock.restoreAll();
	fakeWorld(t, { signals: ['TSLA'] });
	box = harness({ enabled: true, preset: 'balanced' }, { lastDay: yesterday(), positions: [], journal: Array.from({ length: 200 }, (_, i) => ({ time: i })) });
	await box.screener.run();
	assert.equal(box.state.journal.length, 200);
	assert.deepEqual([box.state.journal[0].time, box.state.journal.at(-1).reason, box.state.journal.at(-1).acct], [1, '자동매매 꺼짐', null]);
});

test('브리핑: 실계좌 포지션마다 거래소 손절 주문을 확인해 없으면 알리고, 못 읽으면 실패라고 적는다', async (t) => {
	const state = {
		positions: [{ sym: 'NVDA', kind: 'trend', demo: { sz: '1', tag: 'cdaaa', acct: 'live', guarded: true, stop: 90 } }, { sym: 'AMD', kind: 'trend' }],
		coin: { positions: [{ sym: 'SOL', kind: 'lshape', dir: 1, demo: { sz: '1', tag: 'cdbbb', acct: 'live', guarded: true } }, { sym: 'XRP', kind: 'ictLong', dir: 1, demo: { sz: '1', tag: 'cdccc', acct: 'live', guarded: true } }] },
	};
	const positions = ['NVDA', 'SOL'].map((sym) => ({ instId: `${sym}-USDT-SWAP`, pos: '1', avgPx: '100', upl: '0', lever: '2' }));
	const body = async (name, options) => {
		t.mock.restoreAll();
		fakeWorld(t, { positions, ...options });
		const box = harness({ enabled: true, liveTrading: true, okxTrade: key(name) }, structuredClone(state));
		await box.screener.brief(Date.now(), { force: true });
		return box.sent.at(-1).body;
	};
	const missing = await body('brief1', { pending: [{ algoId: 'a1', algoClOrdId: 'cdaaa' }] });
	assert.match(missing, /⚠️ SOL 손절 주문 없음/);
	assert.doesNotMatch(missing, /NVDA 손절 주문 없음|XRP 손절 주문 없음|보호 주문 \d+개 정상/); // XRP는 거래소에 없어 대조에서 알린다
	assert.match(missing, /장부·거래소 대조: 일치 \(2종목\)/); // XRP는 거래소 수량·예약 주문이 없어 장부에서 닫힌다(tests/reconcile.test.mjs)
	assert.match(missing, /📉 고점 1000\.00 USDT 대비 −0\.0% \(차단 한도 −35%\)/);
	assert.match(await body('brief2', { pending: [{ algoId: 'a1', algoClOrdId: 'cdaaa' }, { algoId: 'a2', algoClOrdId: 'cdbbbt' }] }), /🛡 보호 주문 2개 정상/);
	const failed = await body('brief3', { pendingError: 'Service temporarily unavailable' });
	assert.equal((failed.match(/🛡 보호 주문 조회 실패: Service temporarily unavailable/g) ?? []).length, 1);
	assert.doesNotMatch(failed, /정상|손절 주문 없음/);
});

test('실계좌 금액 미리보기: 주문과 같은 식의 진입 금액·레버리지·자리, 최소 수량에 못 미치는 종목, 키는 없다', async (t) => {
	assert.deepEqual(await livePreview({ preset: 'balanced' }), { error: '거래 키 없음' });
	const spec = (sym, ctVal, minSz) => ({ instId: `${sym}-USDT-SWAP`, ctVal, lotSz: minSz, minSz, tickSz: '0.01', lever: '20' });
	const world = fakeWorld(t, {
		equity: 1000,
		tickers: [['BTC', 90000], ['ETH', 3000], ['NVDA', 150]].map(([sym, last]) => ({ instId: `${sym}-USDT-SWAP`, last: String(last) })),
		instruments: [spec('BTC', '0.01', '0.01'), spec('ETH', '1', '1'), spec('NVDA', '1', '0.01')],
	});
	const creds = key('preview'), config = { preset: 'balanced', okxTrade: creds };
	const full = await livePreview(config);
	assert.deepEqual(full, { equity: 1000, exposure: 'full', preset: 'balanced', stock: { perEntry: 100, lever: 4, slots: 8, ibsLever: 2 }, coin: { perEntry: 300, lever: 4, slots: 8 }, tooSmall: [{ sym: 'ETH', minUsdt: 3000 }] });
	for (const secret of Object.values(creds)) assert.equal(JSON.stringify(full).includes(secret), false);
	assert.ok(world.calls.every((c) => c.method === 'GET')); // 주문은 내지 않는다
	const one = await livePreview(config, { exposure: 1 });
	assert.deepEqual([one.exposure, one.stock.perEntry, one.stock.lever, one.coin.perEntry], [1, 31.25, 1, 93.75]);
	assert.deepEqual((await livePreview({ ...config, exposure: 1 }, { exposure: 'full' })).stock.perEntry, 100); // 고른 값이 저장된 설정보다 먼저
	const basic = await livePreview(config, { preset: 'basic' });
	assert.deepEqual([basic.preset, basic.stock.perEntry, basic.stock.lever, basic.coin], ['basic', 250, 2, null]);
	t.mock.restoreAll(); // 자산을 못 읽으면 금액 없이 이유만
	t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ code: '50111', msg: 'Invalid OK-ACCESS-KEY' })));
	assert.deepEqual(await livePreview(config), { equity: null, exposure: 'full', preset: 'balanced', stock: null, coin: null, tooSmall: [], error: 'Invalid OK-ACCESS-KEY' });
});
