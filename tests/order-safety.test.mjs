// 주문 안전: 키 없음 → 장부 유지, 끊긴 주문 응답 확인, 체결 수량, 못 판 포지션 강제 재정리, 주문마다 장부 저장, 불타기 건너뛰기, IBS 비상 손절.
// 실제 OKX·야후로 나가지 않는다. fetch를 가짜로 바꿔 주소별로 답한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAR } from '../personal/screener-coins.mjs';
import { createScreener, coinOrders, dayOf, desk, presetOf, stockOrders, STRATEGIES } from '../personal/screener.mjs';

const DAY = 86400;
const key = { key: 'k', secret: 's', passphrase: 'p' };
const live = { preset: 'balanced', liveTrading: true, okxTrade: key };

/** 꾸준히 오르는 일봉 220개(마지막 정규장은 30분 전에 끝남). 신호도 청산 조건도 없다. */
function daily() {
	const last = Math.floor(Date.now() / 1000 - 7 * 3600);
	return Array.from({ length: 220 }, (_, i) => ({ time: last - (219 - i) * DAY, high: 101 + i, low: 99 + i, close: 100 + i }));
}

/**
 * OKX·야후 흉내. world.orders: clOrdId → 거래소에 있는 주문(POST가 성공하면 생긴다).
 * postFails(body): 주문 POST 응답을 끊을지. accepts: 응답이 끊겨도 주문은 접수됨. fill(body): 체결 수량(기본은 전량).
 */
function fakeWorld(t, { equity = 1000, pending = [], positions = [], postFails = () => false, accepts = false, fill = (body) => body.sz, lookupFails = false, cancelFails = false } = {}) {
	const world = { calls: [], orders: {}, pending };
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url), path = u.pathname, method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : null;
		if (u.hostname.includes('binance')) { // BTC만 4시간봉 320개(가격 100 그대로), 나머지는 못 받음
			if (u.searchParams.get('symbol') !== 'BTCUSDT') return new Response('', { status: 404 });
			const last = (Math.floor((Date.now() / 1000 - 60) / BAR) * BAR - BAR) * 1000;
			return new Response(JSON.stringify(Array.from({ length: 320 }, (_, i) => [last - (319 - i) * BAR * 1000, '100', '101', '99', '100', '1', last - (319 - i) * BAR * 1000 + BAR * 1000 - 1])));
		}
		if (u.hostname.includes('yahoo')) {
			const bars = daily();
			return new Response(JSON.stringify({ chart: { result: [{ timestamp: bars.map((b) => b.time), indicators: { quote: [{ high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close) }] } }] } }));
		}
		assert.equal(u.hostname, 'www.okx.com', `모르는 주소: ${url}`);
		assert.doesNotMatch(path, /withdraw|transfer/);
		world.calls.push({ path, query: u.search, method, headers: init.headers ?? {}, body });
		const reply = (data) => new Response(JSON.stringify({ code: '0', data }));
		if (path.endsWith('/trade/order') && method === 'POST') {
			const failed = postFails(body);
			if (!failed || accepts) world.orders[body.clOrdId] = { ordId: `o-${body.clOrdId}`, clOrdId: body.clOrdId, accFillSz: fill(body), state: Number(fill(body)) >= Number(body.sz) ? 'filled' : 'canceled' };
			if (failed) throw new Error('The operation was aborted due to timeout');
			return reply([{ ordId: `o-${body.clOrdId}`, clOrdId: body.clOrdId }]);
		}
		if (path.endsWith('/trade/order')) {
			const order = world.orders[u.searchParams.get('clOrdId')];
			if (lookupFails || !order) return new Response(JSON.stringify({ code: '51603', msg: 'Order does not exist', data: [] }));
			return reply([order]);
		}
		if (cancelFails && path.endsWith('/cancel-order')) return new Response(JSON.stringify({ code: '1', msg: '', data: [{ sCode: '50001', sMsg: 'Service temporarily unavailable' }] }));
		const sym = (u.searchParams.get('instId') ?? '').replace('-USDT-SWAP', '');
		return reply(path.endsWith('/account/config') ? [{ perm: 'read_only,trade', posMode: 'net_mode' }]
			: path.endsWith('/account/balance') ? [{ details: [{ ccy: 'USDT', eq: String(equity), availBal: String(equity) }] }]
			: path.endsWith('/account/positions') ? positions
			: path.endsWith('/public/instruments') ? [{ instId: `${sym}-USDT-SWAP`, ctVal: '1', lotSz: '0.01', minSz: '0.01', tickSz: '0.01', lever: '20' }]
			: path.endsWith('/orders-algo-pending') ? (u.searchParams.get('ordType').includes('conditional') ? world.pending : [])
			: []);
	});
	return world;
}
const posts = (world, reduceOnly) => world.calls.filter((c) => c.path.endsWith('/trade/order') && c.method === 'POST' && Boolean(c.body.reduceOnly) === reduceOnly);
const linesOf = async (d) => (await d.summary())?.lines ?? [];

/** 장부를 메모리에 두는 스크리너. saves: 저장할 때마다의 장부. */
function harness(config, state) {
	const box = { state, sent: [], saves: [] };
	box.screener = createScreener({
		settings: async () => config, loadState: async () => structuredClone(box.state),
		saveState: async (next) => { box.state = structuredClone(next); box.saves.push(box.state); },
		broadcast: async (title, body) => { box.sent.push({ title, body }); },
	});
	return box;
}
const yesterday = () => dayOf(daily().at(-2).time);
/** 평가가 보유로 남길 IBS 포지션(어제 샀고 오늘 종가는 전날 고가 아래). */
const heldIbs = (extra = {}) => ({ sym: 'AAPL', kind: 'ibs', day: yesterday(), lastDay: yesterday(), entry: 300, held: 1, demo: { sz: '1.00', tag: 'cdabc', acct: 'live' }, ...extra });

test('키가 없는 계좌의 포지션은 팔린 것으로 적지 않고 장부에 남기며 알린다(주식·코인·지정가 취소)', async (t) => {
	const world = fakeWorld(t);
	const noKeys = { preset: 'balanced' };
	const x = { sym: 'NVDA', kind: 'ibs', demo: { sz: '1.00', tag: 'cdabc', acct: 'live' } };
	let d = desk(noKeys, presetOf(noKeys));
	await stockOrders(d, { exits: [x], entries: [] });
	assert.equal(x.closeFailed, true);
	assert.deepEqual(await linesOf(d), ['⚠️ NVDA 실계좌 키가 없어 청산하지 못했습니다(장부에 남김)']);
	assert.equal(d.notes.get(x).reason, '계좌 키 없음');

	const coin = { sym: 'BTC', kind: 'oversold', dir: 1, demo: { sz: '1', tag: 'cdbtc', acct: 'live' } };
	const cancel = { sym: 'ETH', kind: 'ictLong', dir: 1, demo: { sz: '1', ordId: 'o9', tag: 'cdeth', acct: 'live' } };
	const paper = { sym: 'SOL', kind: 'ictLong', dir: 1 }; // 주문이 없던 신호 전용 대기는 그냥 지운다
	d = desk(noKeys, presetOf(noKeys));
	await coinOrders(d, { exits: [coin], cancels: [cancel, paper], keep: [], entries: [] });
	assert.equal(coin.closeFailed, true);
	assert.deepEqual([cancel.cancelFailed, cancel.settled, paper.settled], [true, false, true]);
	assert.deepEqual(await linesOf(d), ['⚠️ BTC 실계좌 키가 없어 청산하지 못했습니다(장부에 남김)', '⚠️ ETH 실계좌 키가 없어 지정가를 취소하지 못했습니다(장부에 남김)']);
	assert.equal(world.calls.length, 0);
});

test('키가 없어 못 판 포지션은 장부에 pendingExit로 남고 매도 내역에 적지 않는다', async (t) => {
	fakeWorld(t);
	const closes = daily();
	// 5거래일 한도에 닿아 오늘 팔아야 하는 실계좌 IBS. 거래 키는 지워졌다.
	const due = heldIbs({ day: dayOf(closes[214].time), lastDay: yesterday(), held: 4 });
	const box = harness({ enabled: true, preset: 'balanced' }, { lastDay: yesterday(), positions: [due] });
	await box.screener.run();
	assert.equal(box.state.positions.length, 1);
	assert.equal(box.state.positions[0].demo.tag, 'cdabc');
	assert.match(box.state.positions[0].pendingExit.why, /5거래일 보유 한도/);
	assert.equal(box.state.history.length, 0);
	assert.match(box.state.lastReport, /AAPL 실계좌 키가 없어 청산하지 못했습니다\(장부에 남김\)/);
	assert.match(box.state.lastReport, /조건이 바뀌어도 다시 매도합니다/);
});

test('주문 응답이 끊겨도 접수됐으면 주문 정보를 장부에 적고, 접수되지 않았으면 실패로 둔다', async (t) => {
	const entry = () => ({ sym: 'PLTR', kind: 'trend', price: 100, stopLine: 95, atr: 3 });
	let world = fakeWorld(t, { postFails: () => true, accepts: true });
	let e = entry(), d = desk(live, presetOf(live));
	await stockOrders(d, { exits: [], entries: [e], prices: { PLTR: 100 } });
	const sent = posts(world, false)[0].body;
	assert.deepEqual([e.demo.tag, e.demo.ordId, e.demo.sz, e.demo.guarded], [sent.clOrdId, `o-${sent.clOrdId}`, '1.00', true]);
	assert.ok(world.calls.some((c) => c.method === 'GET' && c.query.includes(`clOrdId=${sent.clOrdId}`)));
	assert.ok((await linesOf(d)).some((line) => /PLTR 주문 응답이 끊겼지만 거래소에 접수된 것을 확인했습니다/.test(line)));

	t.mock.restoreAll();
	world = fakeWorld(t, { postFails: () => true });
	e = entry();
	d = desk(live, presetOf(live));
	await stockOrders(d, { exits: [], entries: [e], prices: { PLTR: 100 } });
	assert.equal(e.demo, undefined);
	assert.equal(posts(world, false).length, 1); // 다시 보내지 않는다
	assert.ok((await linesOf(d)).some((line) => /매수 PLTR 실패/.test(line)));
});

test('청산 주문 응답이 끊겨도 접수됐으면 정리된 것으로 보고 걸어 둔 주문을 지운다', async (t) => {
	const world = fakeWorld(t, { postFails: () => true, accepts: true, pending: [{ algoId: 'a1', algoClOrdId: 'cdabc' }], positions: [{ instId: 'NVDA-USDT-SWAP', pos: '1' }] });
	const x = { sym: 'NVDA', kind: 'ibs', demo: { sz: '1.00', tag: 'cdabc', acct: 'live', guarded: true } };
	await stockOrders(desk(live, presetOf(live)), { exits: [x], entries: [] });
	const id = posts(world, true)[0].body.clOrdId;
	assert.match(id, /^cdabc[a-z0-9]+c$/); // 시도마다 다른 ID, '신호 청산' 체결 알림이 알아보도록 cd…c
	assert.ok(id.length <= 32 && world.calls.some((c) => c.method === 'GET' && c.query.includes(`clOrdId=${id}`))); // 접수 조회도 그 시도의 ID로
	assert.equal(x.demo.closeId, id);
	assert.deepEqual([x.closeFailed, x.settled], [undefined, true]);
	assert.ok(world.calls.some((c) => c.path.endsWith('/cancel-algos')));
});

test('시장가 진입은 실제 체결 수량을 장부에 적고, 하나도 체결되지 않고 취소되면 실패로 둔다', async (t) => {
	const entry = () => ({ sym: 'PLTR', kind: 'trend', price: 100, stopLine: 95, atr: 3 });
	fakeWorld(t, { fill: () => '0.4' });
	let e = entry(), d = desk(live, presetOf(live));
	await stockOrders(d, { exits: [], entries: [e], prices: { PLTR: 100 } });
	assert.equal(e.demo.sz, '0.40');
	assert.ok((await linesOf(d)).some((line) => /PLTR 부분 체결: 주문 1\.00계약 중 0\.40계약만 체결됐습니다/.test(line)));

	t.mock.restoreAll();
	fakeWorld(t, { fill: () => '0' });
	e = entry();
	d = desk(live, presetOf(live));
	await stockOrders(d, { exits: [], entries: [e], prices: { PLTR: 100 } });
	assert.equal(e.demo, undefined);
	assert.ok((await linesOf(d)).some((line) => /매수 PLTR 실패: 주문이 체결되지 않고 취소됐습니다/.test(line)));

	t.mock.restoreAll(); // 체결 수량을 못 읽으면 주문한 수량 그대로
	fakeWorld(t, { lookupFails: true });
	e = entry();
	await stockOrders(desk(live, presetOf(live)), { exits: [], entries: [e], prices: { PLTR: 100 } });
	assert.equal(e.demo.sz, '1.00');
});

test('매도에 실패한 포지션은 pendingExit로 남고, 다음 마감에 조건이 바뀌어도 다시 판다', async (t) => {
	// 첫 마감: 5거래일 한도로 팔아야 하는데 매도 주문이 거절되고 포지션은 거래소에 남아 있다.
	const closes = daily();
	const due = heldIbs({ day: dayOf(closes[214].time), held: 4 });
	let world = fakeWorld(t, { postFails: (body) => body.reduceOnly, positions: [{ instId: 'AAPL-USDT-SWAP', pos: '1' }] });
	const box = harness({ enabled: true, ...live }, { lastDay: yesterday(), positions: [due] });
	await box.screener.run();
	assert.equal(posts(world, true).length, 1);
	const [stuck] = box.state.positions;
	assert.match(stuck.pendingExit.why, /5거래일 보유 한도/);
	assert.ok(stuck.pendingExit.since > 0);
	assert.deepEqual([stuck.exit, stuck.why, stuck.closeFailed, box.state.history.length], [undefined, undefined, undefined, 0]);

	// 다음 마감: 평가로는 보유(보유 일수를 되돌려 조건이 사라진 상황)여도 무조건 청산 대상이다.
	t.mock.restoreAll();
	world = fakeWorld(t, { positions: [{ instId: 'AAPL-USDT-SWAP', pos: '1' }] });
	box.state = { ...box.state, lastDay: yesterday(), ordering: undefined, positions: [{ ...stuck, lastDay: yesterday(), held: 1 }] };
	await box.screener.run();
	assert.equal(posts(world, true).length, 1);
	assert.deepEqual(posts(world, true)[0].body.sz, '1.00');
	assert.equal(box.state.positions.length, 0);
	assert.match(box.state.history.at(-1).why, /5거래일 보유 한도 · 지난번에 못 판 것을 다시 정리/);
	assert.match(box.state.lastReport, /🔴 매도 · AAPL/);

	// pendingExit가 없으면 같은 포지션은 그대로 보유한다(강제 청산이 pendingExit 때문임을 확인).
	t.mock.restoreAll();
	world = fakeWorld(t, { positions: [{ instId: 'AAPL-USDT-SWAP', pos: '1' }] }); // 거래소에 실제로 남아 있어야 closedSync가 장부를 닫지 않는다
	box.state = { ...box.state, lastDay: yesterday(), ordering: undefined, positions: [heldIbs()] };
	await box.screener.run();
	assert.equal(posts(world, true).length, 0);
	assert.equal(box.state.positions.length, 1);
});

test('주문이 성공할 때마다 장부를 저장해, 마지막 저장 전에 끊겨도 주문 정보와 못 끝낸 매도가 남는다', async (t) => {
	const closes = daily();
	const first = heldIbs({ day: dayOf(closes[214].time), held: 4 });
	const second = heldIbs({ sym: 'MSFT', day: dayOf(closes[214].time), held: 4, demo: { sz: '2.00', tag: 'cdmsf', acct: 'live' } });
	const world = fakeWorld(t, { positions: [{ instId: 'AAPL-USDT-SWAP', pos: '1' }, { instId: 'MSFT-USDT-SWAP', pos: '2' }] });
	const box = harness({ enabled: true, ...live }, { lastDay: yesterday(), positions: [first, second] });
	await box.screener.run();
	assert.equal(posts(world, true).length, 2);
	// 저장 순서: '주문 중' 표시 → 첫 매도 뒤 → 둘째 매도 뒤 → 마지막 저장(→ 코인 첫 실행 표시).
	const [mark, afterFirst, afterSecond, final] = box.saves;
	assert.deepEqual([mark.ordering.stock, mark.positions.length], [dayOf(closes.at(-1).time), 2]);
	// 첫 매도 직후 끊겼다면: AAPL은 내역으로 가고, 아직 못 판 MSFT는 pendingExit로 남아 다음에 무조건 판다. 마감 날짜는 그대로.
	assert.deepEqual(afterFirst.positions.map((p) => [p.sym, p.demo.tag, Boolean(p.pendingExit)]), [['MSFT', 'cdmsf', true]]);
	assert.deepEqual([afterFirst.history.map((h) => h.sym), afterFirst.lastDay, afterFirst.ordering.stock], [['AAPL'], yesterday(), mark.ordering.stock]);
	assert.deepEqual([afterSecond.positions.length, afterSecond.history.length], [0, 2]);
	assert.deepEqual([final.positions.length, final.history.length, final.lastDay], [0, 2, mark.ordering.stock]);
});

test('진입 주문도 성공 직후 저장한다(주문 정보가 든 매수만, 아직 주문하지 않은 신호는 넣지 않는다)', async (t) => {
	fakeWorld(t);
	const d = desk(live, presetOf(live)), saved = [];
	const entries = [{ sym: 'NVDA', kind: 'ibs', price: 100, target: 101, atr: 3 }, { sym: 'AMD', kind: 'trend', price: 100, stopLine: 95, atr: 3 }];
	d.checkpoint = async () => saved.push(entries.filter((e) => e.demo).map((e) => e.sym));
	await stockOrders(d, { exits: [], entries, prices: { NVDA: 100, AMD: 100 } });
	assert.deepEqual(saved, [['NVDA'], ['NVDA', 'AMD']]);
});

test('늦었거나 끊긴 봉(noAdds)에는 불타기 주문도 내지 않고 다음 봉에 뒤늦게 사지도 않는다', async (t) => {
	const world = fakeWorld(t);
	const pyramid = { ...live, preset: 'pyramid' };
	const held = () => ({ sym: 'BTC', kind: 'oversold', dir: 1, entry: 100, stop: 90, atr: 5, demo: { sz: '1.00', tag: 'cdbtc', acct: 'live', guarded: true }, adds: [{ price: 110, time: 1 }] });
	let p = held();
	await coinOrders(desk(pyramid, presetOf(pyramid).coin), { exits: [], cancels: [], keep: [p], entries: [], noAdds: true });
	assert.equal(posts(world, false).length, 0);
	assert.deepEqual([p.adds[0].demo, p.adds[0].skipped], [undefined, true]);
	await coinOrders(desk(pyramid, presetOf(pyramid).coin), { exits: [], cancels: [], keep: [p], entries: [] }); // 다음 봉
	assert.equal(posts(world, false).length, 0);

	p = held(); // 평소에는 산다(장중 감시의 불타기도 이 길)
	await coinOrders(desk(pyramid, presetOf(pyramid).coin), { exits: [], cancels: [], keep: [p], entries: [] });
	assert.equal(posts(world, false).length, 1);
	assert.equal(p.adds[0].demo.acct, 'live');
});

test('IBS 매수는 매도 지정가와 함께 진입가 −25% 비상 손절을 거래소에 건다', async (t) => {
	assert.equal(STRATEGIES.ibs.emergencyStop, 0.25);
	const world = fakeWorld(t);
	const e = { sym: 'NVDA', kind: 'ibs', price: 100, target: 101, atr: 3 };
	await stockOrders(desk(live, presetOf(live)), { exits: [], entries: [e], prices: { NVDA: 100 } });
	const [attach] = posts(world, false)[0].body.attachAlgoOrds;
	assert.deepEqual([attach.tpTriggerPx, attach.slTriggerPx, attach.slOrdPx], ['104.00', '75.00', '-1']);
	assert.deepEqual([e.demo.stop, e.demo.guarded], [75, true]);
	// 추세 손절 올리기는 IBS 비상 손절을 건드리지 않는다
	world.calls.length = 0;
	await stockOrders(desk(live, presetOf(live)), { exits: [], entries: [], keep: [{ sym: 'NVDA', kind: 'ibs', demo: e.demo }], stopLines: { NVDA: 200 } });
	assert.ok(!world.calls.some((c) => c.path.endsWith('/order-algo')));
});

test('청산 재시도는 시도마다 다른 clOrdId로, 장부 수량이 아니라 거래소에 실제 남은 수량만 판다', async (t) => {
	const demo = { sz: '1.00', tag: 'cdabc', acct: 'live' };
	const exit = () => ({ sym: 'NVDA', kind: 'ibs', demo });
	// 첫 시도: 1.00 중 0.4만 체결되고 나머지는 취소됐다 → 실패로 장부에 남긴다.
	let world = fakeWorld(t, { fill: () => '0.4', positions: [{ instId: 'NVDA-USDT-SWAP', pos: '0.6' }] });
	let x = exit(), d = desk(live, presetOf(live));
	await stockOrders(d, { exits: [x], entries: [] });
	assert.equal(x.closeFailed, true);
	assert.ok((await linesOf(d)).some((line) => /청산이 일부만 체결됐습니다\(1\.00계약 중 0\.4계약\)/.test(line)));
	const firstId = posts(world, true)[0].body.clOrdId, firstOrders = world.orders;
	assert.equal(demo.closeId, firstId);

	// 재시도: 지난 시도의 체결분(0.4)을 빼고 거래소에 남은 0.6만, 새 ID로.
	t.mock.restoreAll();
	world = fakeWorld(t, { positions: [{ instId: 'NVDA-USDT-SWAP', pos: '0.6' }] });
	Object.assign(world.orders, firstOrders);
	x = exit();
	await stockOrders(desk(live, presetOf(live)), { exits: [x], entries: [] });
	const [retry] = posts(world, true);
	assert.equal(retry.body.sz, '0.60');
	assert.notEqual(retry.body.clOrdId, firstId);
	assert.match(retry.body.clOrdId, /^cdabc[a-z0-9]+c$/);
	assert.deepEqual([x.closeFailed, x.settled, demo.sz], [undefined, true, '0.60']);

	// 지난 시도를 조회하지 못해도 거래소 포지션이 장부보다 작으면 그만큼만 판다.
	t.mock.restoreAll();
	world = fakeWorld(t, { positions: [{ instId: 'NVDA-USDT-SWAP', pos: '0.25' }] });
	Object.assign(demo, { sz: '1.00', closeId: 'cdabcgonec' });
	await stockOrders(desk(live, presetOf(live)), { exits: [exit()], entries: [] });
	assert.equal(posts(world, true)[0].body.sz, '0.25');

	// 거래소에 남은 수량이 0이면 주문 없이 정리된 것으로 장부를 닫는다.
	t.mock.restoreAll();
	world = fakeWorld(t);
	Object.assign(demo, { sz: '1.00', closeId: 'cdabcgonec' });
	x = exit();
	d = desk(live, presetOf(live));
	await stockOrders(d, { exits: [x], entries: [] });
	assert.equal(posts(world, true).length, 0);
	assert.deepEqual([x.closeFailed, x.settled], [undefined, true]);
	assert.ok((await linesOf(d)).some((line) => /NVDA은 이미 정리돼 있습니다/.test(line)));
});

test('지정가 취소에 실패하면 표시를 남기고, 다음 봉에 조건과 상관없이 다시 취소한다', async (t) => {
	const lastBar = Math.floor((Date.now() / 1000 - 60) / BAR) * BAR - BAR;
	// 너무 멀리 가서(고가 101 ≥ 취소선 90) 이번 봉에 취소해야 하는 실계좌 대기 지정가.
	const order = { sym: 'BTC', kind: 'ictLong', dir: 1, entry: 50, stop: 40, cancel: 90, atr: 2, waited: 0, lastBar: lastBar - BAR, placed: lastBar - BAR, demo: { sz: '1', ordId: 'o7', tag: 'cdbtc', acct: 'live' } };
	const cancelPosts = (world) => world.calls.filter((c) => c.path.endsWith('/cancel-order'));
	let world = fakeWorld(t, { cancelFails: true });
	const box = harness({ enabled: true, ...live }, { lastDay: dayOf(daily().at(-1).time), positions: [], coin: { lastBar: lastBar - BAR, positions: [], pending: [order] } });
	await box.screener.run();
	assert.equal(cancelPosts(world).length, 1);
	let [left] = box.state.coin.pending;
	assert.deepEqual([box.state.coin.pending.length, left.cancelFailed, left.demo.ordId, left.settled], [1, true, 'o7', undefined]);
	assert.match(box.state.coin.lastReport, /지정가 취소 실패: BTC\. 대기 목록에 남겨 두고 다음 봉에 다시 취소합니다/);

	// 다음 봉: 새 봉이 없어 평가로는 그냥 대기지만, 표시가 있어 다시 취소한다.
	t.mock.restoreAll();
	world = fakeWorld(t);
	box.state = { ...box.state, ordering: undefined, coin: { ...box.state.coin, lastBar: lastBar - BAR } };
	await box.screener.run();
	assert.deepEqual(cancelPosts(world).map((c) => c.body.ordId), ['o7']);
	assert.equal(box.state.coin.pending.length, 0);

	// 표시가 없는 대기 주문은 그대로 둔다.
	t.mock.restoreAll();
	world = fakeWorld(t);
	({ cancelFailed: left, ...left } = { ...order, lastBar });
	box.state = { ...box.state, ordering: undefined, coin: { lastBar: lastBar - BAR, positions: [], pending: [left] } };
	await box.screener.run();
	assert.deepEqual([cancelPosts(world).length, box.state.coin.pending.length], [0, 1]);
});
