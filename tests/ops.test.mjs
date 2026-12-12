// 워커 4: tick 단계 분리 · 마지막 확인 시각 · 보고 결론 줄 · 알림 중복 줄이기 · 거래 키로 금액 · 차단기 입출금 반영 · 화면용 현황.
// 실제 OKX·야후·바이낸스로 나가지 않는다. fetch를 가짜로 바꿔 주소별로 답한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreener, dayOf, formatReport, holdingsOf, nextCoinBar, nextStockCheck, perfOf, transferStep, verdict } from '../personal/screener.mjs';
import { BAR, formatCoinReport, watchCoins } from '../personal/screener-coins.mjs';

const DAY = 86400, MIN = 60_000;
const key = (name) => ({ key: `KEY-${name}`, secret: `SECRET-${name}`, passphrase: `PASS-${name}` });

function daily(trend) {
	const last = Math.floor(Date.now() / 1000 - 7 * 3600);
	return Array.from({ length: 220 }, (_, i) => {
		const close = trend && i === 218 ? 150 : 100 + i;
		return { time: last - (219 - i) * DAY, high: close + 1, low: close - 1, close };
	});
}
const yesterday = () => dayOf(daily(false).at(-2).time);

/** OKX·야후 흉내. down: 야후·바이낸스가 죽었다. bills: 이체 내역(null이면 조회 실패). */
function fakeWorld(t, { equity = 1000, signals = [], positions = [], history = [], bills = [], down = false } = {}) {
	const world = { equity, calls: [], down, bills };
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url), path = u.pathname;
		if (!u.hostname.includes('okx')) {
			if (world.down || !u.hostname.includes('yahoo')) throw new Error('연결 끊김');
			const bars = daily(signals.includes(path.split('/').pop()));
			return new Response(JSON.stringify({ chart: { result: [{ timestamp: bars.map((b) => b.time), indicators: { quote: [{ high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close) }] } }] } }));
		}
		assert.doesNotMatch(path, /withdraw|transfer/);
		world.calls.push({ path, query: u.search, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
		if (path.endsWith('/account/bills') && world.bills === null) return new Response(JSON.stringify({ code: '1', msg: '조회 실패', data: [] }));
		const sym = (u.searchParams.get('instId') ?? '').replace('-USDT-SWAP', '');
		const data = path.endsWith('/account/config') ? [{ perm: 'read_only,trade', posMode: 'net_mode' }]
			: path.endsWith('/account/balance') ? [{ details: [{ ccy: 'USDT', eq: String(world.equity), availBal: String(world.equity) }] }]
			: path.endsWith('/account/positions') ? positions
			: path.endsWith('/account/positions-history') ? history
			: path.endsWith('/account/bills') ? world.bills
			: path.endsWith('/public/instruments') ? [{ instId: `${sym}-USDT-SWAP`, ctVal: '1', lotSz: '0.01', minSz: '0.01', tickSz: '0.01', lever: '20' }]
			: path.endsWith('/trade/order') ? [{ ordId: 'o1' }]
			: [];
		return new Response(JSON.stringify({ code: '0', data }));
	});
	return world;
}

function harness(config, state) {
	const box = { state, sent: [] };
	box.make = () => (box.screener = createScreener({ settings: async () => config, loadState: async () => structuredClone(box.state), saveState: async (next) => { box.state = structuredClone(next); }, broadcast: async (title, body) => { box.sent.push({ title, body }); } }));
	box.make();
	return box;
}
const titled = (box, re) => box.sent.filter((m) => re.test(m.title) || re.test(m.body));
const entryOrders = (world) => world.calls.filter((c) => c.path.endsWith('/trade/order') && c.method === 'POST' && !c.body.reduceOnly);

test('tick: 코인 확인이 던져도 브리핑은 가고, 15분 넘게 실패하면 한 번·복구되면 한 번 알리며 재시작해도 겹치지 않는다', async (t) => {
	fakeWorld(t, { down: true });
	const now = Date.UTC(2026, 11, 11, 3, 0); // 한국 금 12:00
	const box = harness({ enabled: true, preset: 'balanced', okxTrade: key('tick') }, { lastDay: yesterday(), positions: [], weekly: '2026-12-07', coin: { lastBar: 1, positions: [], pending: [] } });
	await box.screener.tick(now);
	assert.equal(titled(box, /실계좌 현황/).length, 1); // 코인·주식 단계가 실패해도 뒤 단계는 돈다
	assert.equal(box.state.lastTick, now);
	assert.equal(box.state.stages['코인 신호'].since, now);
	await box.screener.tick(now + 8 * MIN);
	assert.equal(titled(box, /실패/).length, 0);
	await box.screener.tick(now + 16 * MIN);
	assert.deepEqual(titled(box, /코인 신호/).map((m) => m.body), ['⚠️ 코인 신호 16분째 실패: BTC 4시간봉을 받지 못했습니다']);
	assert.match(titled(box, /주식 신호/)[0].body, /^⚠️ 주식 신호 1\d분째 실패/);
	box.make(); // 앱 재시작
	await box.screener.tick(now + 17 * MIN);
	assert.equal(titled(box, /코인 신호/).length, 1);
	assert.equal((await box.screener.status({}, box.state)).lastTick, now + 17 * MIN);
	box.state = { ...box.state, coin: { ...box.state.coin, lastBar: Math.floor((Date.now() / 1000 - 60) / BAR) * BAR - BAR } }; // 이미 처리한 봉 → 성공
	await box.screener.tick(now + 18 * MIN);
	await box.screener.tick(now + 19 * MIN);
	assert.deepEqual(titled(box, /코인 신호/).map((m) => m.body).slice(1), ['✅ 코인 신호 복구']);
	assert.equal(box.state.stages['코인 신호'], undefined);
	assert.equal(titled(box, /실계좌 현황/).length, 1); // 브리핑은 칸마다 한 번
});

test('다음 확인 시각: 주식은 다음 평일 뉴욕 16:05, 코인은 다음 4시간봉 마감', () => {
	assert.equal(nextStockCheck(Date.UTC(2026, 11, 11, 12)), Date.UTC(2026, 11, 11, 21, 5)); // 겨울(EST)
	assert.equal(nextStockCheck(Date.UTC(2026, 11, 11, 21, 4)), Date.UTC(2026, 11, 11, 21, 5));
	assert.equal(nextStockCheck(Date.UTC(2026, 11, 11, 21, 5)), Date.UTC(2026, 11, 14, 21, 5)); // 금요일 확인 뒤엔 월요일
	assert.equal(nextStockCheck(Date.UTC(2026, 6, 1, 12)), Date.UTC(2026, 6, 1, 20, 5)); // 여름(EDT)
	assert.equal(nextCoinBar(Date.UTC(2026, 11, 11, 3, 30)), Date.UTC(2026, 11, 11, 4));
	assert.equal(nextCoinBar(Date.UTC(2026, 11, 11, 4)), Date.UTC(2026, 11, 11, 8));
});

test('결론 줄: 꺼져 있으면 없고, 주문 완료·신호 없음·직접 확인 필요를 가른다', () => {
	const row = (rest) => ({ market: 'stock', sym: 'TSLA', action: 'entry', result: 'ordered', reason: '주문함', ...rest });
	assert.equal(verdict(null, [row()]), null);
	assert.deepEqual(verdict('live', [row()]), { warn: false, line: '✅ 자동 주문 완료 · 할 일 없음' });
	assert.deepEqual(verdict('demo', []), { warn: false, line: '💤 신호 없음' });
	assert.equal(verdict('live', [row({ result: 'skipped', reason: '자리 없음' })]).warn, false);
	assert.equal(verdict('live', [row({ result: 'failed', reason: '잔고 부족' }), row({ market: 'coin', sym: 'SOL', action: 'exit', result: 'skipped', reason: '계좌 키 없음' })]).line, '⚠️ 직접 확인 필요: TSLA 매수 실패(잔고 부족), SOL 청산 건너뜀(계좌 키 없음)');
	assert.equal(verdict('live', [], ['실계좌 손절 올림 NVDA → 90 실패: 시간 초과']).line, '⚠️ 직접 확인 필요: 실계좌 손절 올림 NVDA → 90 실패: 시간 초과');
});

test('수동용 안내는 자동매매가 꺼져 있을 때만 적는다', () => {
	const preset = { name: '추천', size: 0.1, max: 8, coin: { size: 0.3, max: 8 } };
	const result = { exits: [], keep: [], holding: [], skipped: [], entries: [{ sym: 'AAPL', kind: 'ibs', day: '2026-12-10', price: 100, target: 104, atr: 2 }, { sym: 'TSLA', kind: 'trend', day: '2026-12-10', price: 200, stopLine: 190, atr: 5 }] };
	const off = formatReport({ session: '2026-12-10', result, preset }), on = formatReport({ session: '2026-12-10', result, preset, auto: true });
	assert.match(off, /사자마자 걸어 두기/);
	assert.match(off, /걸어 둘 손절/);
	assert.doesNotMatch(on, /사자마자|걸어 둘 손절/);
	assert.match(on, /거래소 손절 186\.20/);
	const none = { ...result, entries: [] };
	assert.match(formatReport({ session: 's', result: none, preset }), /💤 오늘은 새 매수·매도 신호가 없습니다/);
	assert.doesNotMatch(formatReport({ session: 's', result: none, preset, auto: true }), /💤/);
	const coin = { last: 0, exits: [], fills: [], cancels: [], skipped: [], keep: [], waiting: [], entries: [{ sym: 'SOL', kind: 'ictLong', dir: 1, entry: 100, stop: 95, cancel: 110, atr: 2 }] };
	assert.match(formatCoinReport(coin, 1, preset), /거래소 트레일링 스탑[\s\S]*\(선택\) 절반만 익절/);
	assert.doesNotMatch(formatCoinReport(coin, 1, preset, null, true), /거래소 트레일링 스탑|\(선택\)/);
});

test('장중 감시: 주문이 걸린 포지션의 가격 도달은 알리지 않고(체결 알림만) 불타기는 알린다', () => {
	const demo = { sz: '1', tag: 'cdx', acct: 'live' };
	const book = {
		positions: [{ sym: 'BTC', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2, demo }, { sym: 'SOL', kind: 'ictLong', dir: 1, entry: 100, stop: 95, tp: 104, atr: 2, demo }, { sym: 'XRP', kind: 'ictLong', dir: 1, entry: 100, stop: 95, atr: 2 }],
		pending: [{ sym: 'ETH', kind: 'ictLong', dir: 1, entry: 50, stop: 48, demo }],
	};
	const low = { time: 1, high: 99, low: 94, close: 96 };
	const { alerts, adds } = watchCoins(book, { BTC: [low], XRP: [low], SOL: [{ time: 1, high: 104.5, low: 101, close: 104 }], ETH: [{ time: 1, high: 52, low: 49.9, close: 50 }] }, { ladder: { n: 1, step: 2, move: false }, free: 1 });
	assert.equal(alerts.length, 2);
	assert.ok(alerts[0].startsWith('➕ 불타기 · SOL'));
	assert.ok(alerts[1].startsWith('🛑 손절가 도달 · XRP')); // 신호만 있는 포지션은 그대로 알린다
	assert.equal(adds.length, 1);
});

test('실계좌: 결론 줄이 맨 위에 붙고, 읽기 키 없이 거래 키로 금액을 적으며, 신호 없는 날은 보고 대신 다음 브리핑에 한 줄', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('live-ops') };
	const world = fakeWorld(t, { signals: ['TSLA'] });
	const box = harness(config, { lastDay: yesterday(), positions: [] });
	await box.screener.run();
	assert.equal(entryOrders(world).length, 1);
	const [signal] = titled(box, /주식선물 신호/);
	assert.equal(signal.title, 'ChartDesk 주식선물 신호 · 매수 1 매도 0');
	assert.match(signal.body, /^✅ 자동 주문 완료 · 할 일 없음\n📊/);
	assert.match(signal.body, /💵 넣을 금액: 100 USDT/);
	assert.doesNotMatch(signal.body, /걸어 둘 손절/);

	const quiet = harness(config, { lastDay: yesterday(), positions: [] });
	fakeWorld(t, {});
	await quiet.screener.run();
	assert.equal(quiet.sent.length, 0);
	assert.match(quiet.state.lastReport, /^💤 신호 없음\n/);
	const day = quiet.state.quietDay;
	assert.equal(day, quiet.state.lastDay);
	await quiet.screener.brief(Date.UTC(2026, 11, 11, 3, 0));
	assert.ok(quiet.sent[0].body.includes(`💤 주식 ${day} 미국장 마감: 신호 없음`));
	assert.equal(quiet.state.quietDay, undefined);
});

test('실패가 있으면 결론과 제목에 ⚠️가 붙는다', async (t) => {
	fakeWorld(t, { equity: 0.5, signals: ['TSLA'] }); // 자산이 작아 최소 수량 미달
	const box = harness({ enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('warn-ops') }, { lastDay: yesterday(), positions: [] });
	await box.screener.run();
	const [signal] = titled(box, /주식선물 신호/);
	assert.equal(signal.title, 'ChartDesk 주식선물 신호 · ⚠️ 매수 1 매도 0');
	assert.match(signal.body, /^⚠️ 직접 확인 필요: TSLA 매수 건너뜀\(최소 수량 미달\)\n/);
});

test('낙폭 차단기: 이체 순액만큼 고점을 옮기고, 처음이면 시각만 적는다', () => {
	assert.deepEqual(transferStep(undefined, [{ ccy: 'USDT', ts: '5', balChg: '-500' }], 10), { lastBillTs: 10 });
	const b = { peak: 1000, equity: 1000, tripped: false, lastBillTs: 10 };
	assert.deepEqual(transferStep(b, [], 20), b);
	assert.deepEqual(transferStep(b, [{ ccy: 'USDT', ts: '10', balChg: '-900' }, { ccy: 'BTC', ts: '11', balChg: '1' }], 20), b); // 이미 본 것·다른 코인
	assert.deepEqual(transferStep(b, [{ ccy: 'USDT', ts: '12', balChg: '-600' }, { ccy: 'USDT', ts: '15', balChg: '100' }], 20), { peak: 500, equity: 500, tripped: false, lastBillTs: 15 });
	assert.equal(transferStep(b, [{ ccy: 'USDT', ts: '12', balChg: '-5000' }], 20).peak, 0);
});

test('출금은 낙폭으로 세지 않는다. 이체 조회가 실패하면 조정 없이 예전처럼 잰다', async (t) => {
	const config = { enabled: true, preset: 'balanced', liveTrading: true, okxTrade: key('bills-ops') };
	const breaker = { peak: 1000, equity: 1000, warned: false, tripped: false, trippedAt: null, lastBillTs: 1000 };
	const world = fakeWorld(t, { equity: 500, signals: ['TSLA'], bills: [{ ccy: 'USDT', ts: '2000', balChg: '-500', type: '1' }] });
	const box = harness(config, { lastDay: yesterday(), positions: [], breaker });
	await box.screener.run();
	assert.deepEqual([box.state.breaker.peak, box.state.breaker.tripped, box.state.breaker.lastBillTs], [500, false, 2000]);
	assert.equal(entryOrders(world).length, 1);
	const bill = world.calls.find((c) => c.path.endsWith('/account/bills'));
	assert.deepEqual([bill.method, bill.query, bill.headers['x-simulated-trading']], ['GET', '?type=1', undefined]);

	const failing = fakeWorld(t, { equity: 500, signals: ['TSLA'], bills: null });
	const old = harness(config, { lastDay: yesterday(), positions: [], breaker });
	await old.screener.run();
	assert.deepEqual([old.state.breaker.peak, old.state.breaker.tripped, old.state.breaker.lastBillTs], [1000, true, 1000]);
	assert.equal(entryOrders(failing).length, 0);
});

test('화면용 현황: 보유에 실계좌 표시 가격·평가손익을 붙이고 확정 손익·남은 하루 한도를 낸다', async (t) => {
	const now = Date.UTC(2026, 11, 11, 3, 0), opened = Date.UTC(2026, 11, 10) / 1000;
	const state = {
		positions: [{ sym: 'NVDA', kind: 'trend', day: '2026-12-09', entry: 100, demo: { acct: 'live', sz: '1', stop: 95 } }, { sym: 'AAPL', kind: 'ibs', day: '2026-12-10', entry: 200, tp: 210 }],
		coin: { positions: [{ sym: 'SOL', kind: 'ictLong', opened, entry: 50, stop: 48, tp: 56, demo: { acct: 'demo', sz: '1' } }] },
		weeklyText: '이번 주 실거래 없음',
		journal: [{ time: now - 60 * DAY * 1000, acct: 'live', result: 'ordered' }], // 첫 실계좌 주문이 기록보다 앞선다
	};
	const expected = [
		{ sym: 'NVDA', market: 'stock', strategy: '50일선 추세', acct: 'live', entry: 100, mark: 110, pnlPct: 110 / 100 - 1, upl: 10, stop: 95, tp: null, since: '2026-12-09' },
		{ sym: 'AAPL', market: 'stock', strategy: 'IBS 눌림', acct: null, entry: 200, mark: null, pnlPct: null, upl: null, stop: null, tp: 210, since: '2026-12-10' },
		{ sym: 'SOL', market: 'coin', strategy: 'ICT 롱', acct: 'demo', entry: 50, mark: null, pnlPct: null, upl: null, stop: 48, tp: 56, since: '2026-12-10T00:00:00.000Z' },
	];
	const history = [{ uTime: String(now - 3600_000), realizedPnl: '-4' }, { uTime: String(now - 3 * DAY * 1000), realizedPnl: '10' }, { uTime: String(now - 30 * DAY * 1000), realizedPnl: '6' }];
	const world = fakeWorld(t, { equity: 300, positions: [{ instId: 'NVDA-USDT-SWAP', pos: '1', avgPx: '100.5', upl: '10', lever: '4', markPx: '110' }], history });
	const box = harness({}, state), config = { okxTrade: key('status-ops') };
	const view = await box.screener.status(config, state, now);
	assert.deepEqual(view.holdings.map((h) => ({ ...h, strategy: undefined })), expected.map((h) => ({ ...h, strategy: undefined })));
	assert.deepEqual(view.holdings.map((h) => typeof h.strategy), ['string', 'string', 'string']);
	assert.deepEqual(view.perf, { today: -4, week: 6, total: 12, trades: 3, winRate: 2 / 3, dailyLossLeft: 300 * 0.1 - 4 });
	assert.deepEqual([view.lastTick, view.nextStock, view.nextCoinBar, view.weeklyText], [null, Date.UTC(2026, 11, 11, 21, 5), Date.UTC(2026, 11, 11, 4), '이번 주 실거래 없음']);
	const asked = world.calls.length;
	await box.screener.status(config, state, now + 30_000); // 1분 캐시
	assert.equal(world.calls.length, asked);
	assert.ok(world.calls.every((c) => c.method === 'GET'));
	// 키가 없거나 못 읽으면 null
	assert.deepEqual(holdingsOf(state, null)[0].mark, null);
	assert.deepEqual(perfOf(null, null), { today: null, week: null, total: null, trades: null, winRate: null, dailyLossLeft: null });
	assert.equal((await box.screener.status({}, {}, now)).perf.today, null);
});

test('성과는 앱의 첫 실계좌 주문 뒤 기록만 센다(그 전 직접 매매 제외), 주문이 없으면 0건', () => {
	const now = Date.UTC(2026, 11, 11, 0, 0), first = now - 3_600_000;
	const records = [{ uTime: String(first - 86_400_000), realizedPnl: '-500' }, { uTime: String(first + 60_000), realizedPnl: '2' }];
	const perf = perfOf({ equity: 100 }, records, now, first);
	assert.deepEqual([perf.total, perf.trades, perf.winRate], [2, 1, 1]);
	assert.equal(perfOf({ equity: 100 }, records, now, Infinity).trades, 0);
});
