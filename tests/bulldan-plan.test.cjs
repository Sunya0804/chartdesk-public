const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Node, el, all } = require('./dom-helper.cjs');
const read = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
const ctx = vm.createContext({ window: {} });
vm.runInContext(read('indicators.js'), ctx);
vm.runInContext(read('personal/indicators.js'), ctx);
vm.runInContext(read('rules.js'), ctx);
vm.runInContext(read('personal/rules.js'), ctx);
const { ChartDeskIndicators: IND, ChartDeskRules: RULES } = ctx.window;
const def = IND.byId.get('bulldan');
const plain = value => JSON.parse(JSON.stringify(value));
const bar = (i, close, extra = {}) => ({ time: 1600000000 + i * 3600, open: close - 0.05, close, high: close + 0.1, low: close - 0.1, volume: 100, ...extra });
const append = (data, close, extra) => data.push(bar(data.length, close, extra));
const trend = () => Array.from({ length: 260 }, (_, i) => bar(i, 100 + i * 0.2));
const calc = (data, params = {}, context = {}) => plain(def.calc(IND.source(data), params, context));
const plan = (data, params, context) => calc(data, params, context).$plan;
const sim = (data, params = {}) => plain(IND.bulldanPlanSimulate(data, params));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${ actual } ≈ ${ expected }`);
const entryAt = result => result.events.find(event => event.kind === 'entry');

function wickBars() {
	const data = trend();
	append(data, 149, { open: 149.4, high: 149.6, low: 145, volume: 10000 });
	return data;
}

function pistolBars() {
	const data = trend();
	append(data, 152, { high: 250, low: 149 });
	for (let i = 261; i < 275; i++) append(data, 150 + (i - 261) * 0.02, { low: 149 + (i - 261) * 0.03, high: 150.2 + (i - 261) * 0.02 });
	return data;
}

function snapshot(data = wickBars(), params) {
	const { latest: { position }, events } = plan(data, params);
	return { data, price: events[0].price, atr: position.atr };
}

function react(data, price, atr) {
	append(data, price, { open: price - 0.1 * atr, high: price + 0.15 * atr, low: price - 0.2 * atr });
}

test('기본 계획은 꼬리·권총만 사용하고 다른 셋업 표시와 개별 신호를 유지한다', () => {
	assert.deepEqual(Array.from(def.params.filter(p => p.label.startsWith('계획 진입') && p.def), p => p.k).sort(), ['planPistol', 'planWick']);
	for (const [fixture, id] of [[wickBars, 'wick'], [pistolBars, 'pistol']]) {
		const data = fixture(), out = calc(data), entry = entryAt(out.$plan);
		assert.equal(entry.setup, id);
		near(entry.qty, 25);
		assert.match(entry.text, /^매수 1\/4 · (꼬리|권총)$/);
		assert.ok(out.$draw.marks.some(mark => mark.text === (id === 'wick' ? '꼬리' : '권총')));
	}
	const data = trend();
	append(data, 152, { low: 146, volume: 50 });
	const out = calc(data);
	assert.ok(out.$draw.marks.some(mark => mark.text === '눌림' && mark.reason.endsWith('(자동 계획 진입에는 안 씀)')));
	assert.equal(entryAt(out.$plan), undefined);
	assert.equal(entryAt(plan(data, { planPullback: 1 })).setup, 'pullback');
	const withNoPlan = calc(data, { plan: 0 });
	assert.equal(withNoPlan.$plan, undefined);
	assert.deepEqual(withNoPlan.$signalMarks, out.$signalMarks);
});

test('하락 사이클에서는 켜 둔 과매도만 진입하고 꼬리 표시는 남는다', () => {
	const data = Array.from({ length: 240 }, (_, i) => bar(i, 200 - i * 0.2));
	append(data, 150.1, { open: 149, high: 150.2, low: 140, volume: 10000 });
	const out = calc(data);
	assert.ok(out.$signalMarks.some(mark => mark.text === '꼬리'));
	assert.equal(entryAt(out.$plan), undefined);
	const entry = entryAt(plan(data, { planOversold: 1 }));
	assert.equal(entry.setup, 'oversold');
	assert.match(entry.reason, /RSI \d+\.\d\(기준 \d+\.\d 이하\).*MA50 [\d.]+ < MA200 [\d.]+/);
});

test('순환 매수는 최저 매수가 −1.5 ATR에 닿고 반응이 나온 봉에서 한 칸만 산다', () => {
	const { data, price, atr } = snapshot();
	append(data, price - 1.65 * atr, { open: price - 1.5 * atr, high: price - 1.4 * atr, low: price - 1.67 * atr });
	react(data, price - 1.29 * atr, atr);
	assert.equal(plan(data).events.length, 1);
	react(data, price - 1.65 * atr, atr);
	const out = plan(data), buy = out.events.at(-1);
	assert.equal(buy.kind, 'rotateBuy');
	near(buy.qty, 25);
	assert.match(buy.reason, /저가 [\d.]+ ≤ 최저 매수가 149 −1.5 ATR = [\d.]+ · 양봉 [\d.]+ → [\d.]+/);
	assert.equal(out.latest.position.rescue, true);
	assert.equal(out.latest.position.filled, 2);
});

test('순환 덜기는 LIFO이며 덜기가 구조 탈출보다 먼저고 사용한 칸은 다시 쓰지 않는다', () => {
	const { data, price, atr } = snapshot();
	const low1 = price - 1.65 * atr, low2 = price - 3.3 * atr;
	react(data, low1, atr);
	react(data, low2, atr);
	react(data, price + 2 * atr, atr);
	react(data, price + 2 * atr, atr);
	const beforeEscape = plan(data), sales = beforeEscape.events.filter(event => event.kind === 'rotateSell');
	assert.equal(sales.length, 2);
	near(sales[0].fill.qty, beforeEscape.events[2].fill.qty);
	near(sales[1].fill.qty, beforeEscape.events[1].fill.qty);
	assert.match(sales[0].reason, /최근 매수가 [\d.]+ \+1 ATR/);
	assert.equal(beforeEscape.latest.position.filled, 3);
	assert.equal(beforeEscape.latest.position.rescue, true);
	assert.equal(beforeEscape.latest.position.remaining, 25);
	const netRotation = sales.reduce((sum, event) => sum + event.fill.notional - (event === sales[0] ? low2 : low1) * event.fill.qty - event.fill.fee, 0);
	const avg = (price * beforeEscape.events[0].fill.qty - netRotation) / beforeEscape.events[0].fill.qty;
	near(beforeEscape.latest.position.average, avg);
	near(beforeEscape.latest.position.goal, avg * 1.004);
	append(data, Math.max(beforeEscape.latest.position.goal, beforeEscape.latest.position.stop) + 0.01);
	const out = plan(data);
	assert.deepEqual(out.events.map(event => event.kind), ['entry', 'rotateBuy', 'rotateBuy', 'rotateSell', 'rotateSell', 'escape']);
	assert.match(out.events.at(-1).reason, /실효 평단 [\d.]+ × \(1 \+ 왕복 수수료 0.1% \+ 0.3%\)/);
	assert.equal(out.latest.position, null);
});

test('네 칸을 채우면 마지막 매수가 −1.5 ATR에서 종가로 최종 손절한다', () => {
	const { data, price, atr } = snapshot();
	near(plan(data).latest.position.stop, price - 8 * atr);
	for (let n = 1; n <= 3; n++) react(data, price - n * 1.65 * atr, atr);
	const out = plan(data), stop = price - 6.45 * atr;
	near(out.latest.position.stop, stop);
	assert.equal(out.latest.position.filled, 4);
	append(data, stop + 0.1 * atr, { low: stop - 0.1 * atr });
	assert.ok(plan(data).latest.position);
	append(data, stop - 0.1 * atr);
	assert.equal(plan(data).latest.actions[0].text, '최종 손절');
	assert.match(plan(data).latest.actions[0].reason, /마지막 매수가 −1.5 ATR [\d.]+ · 하향 이탈/);
});

test('전저점 모드는 좌우 5봉 확정 뒤에만 순환 매수하고 전저 아래 0.5 ATR에 손절선을 둔다', () => {
	const { data, price, atr } = snapshot();
	const params = { rotationWhere: 1, planSplits: 2 };
	for (let i = 0; i < 5; i++) append(data, price - 0.2 * atr);
	assert.equal(plan(data, params).events.length, 1);
	append(data, 145.3, { open: 145.2, low: 145.05, high: 145.5 });
	const out = plan(data, params);
	assert.equal(out.events.at(-1).kind, 'rotateBuy');
	assert.match(out.events.at(-1).reason, /확정 전저 145 \+0.5 ATR/);
	assert.ok(out.latest.position.stop < 145);
	assert.ok(out.latest.position.stop > price - 8 * atr);
});

test('일반 익절은 +1.5 ATR에서 절반을 덜고 본절선·MA25·+3 ATR을 적용한다', () => {
	const { data, price, atr } = snapshot();
	append(data, price + 0.1 * atr, { high: price + 3.1 * atr });
	const half = plan(data), sale = half.events.at(-1);
	assert.equal(half.events.length, 2);
	assert.equal(sale.text, '익절 절반');
	near(sale.qty, 12.5);
	near(sale.price, price + 1.5 * atr);
	near(half.latest.position.stop, price);
	const maExit = data.slice(), stop = data.slice(), target = data.slice();
	append(maExit, price + 0.05 * atr);
	assert.match(plan(maExit).events.at(-1).reason, /종가 [\d.]+ < MA25 [\d.]+ · 아래에서 마감/);
	append(stop, price - 0.1 * atr);
	assert.equal(plan(stop).events.at(-1).text, '본절 청산');
	append(target, price + atr, { high: price + 3.1 * atr });
	near(plan(target).events.at(-1).price, price + 3 * atr);
});

test('급락 손절 설정은 구조 전 급락을 정리하고 꺼져 있으면 간격 순환 매수를 허용한다', () => {
	const { data, price, atr } = snapshot();
	react(data, price - 3.4 * atr, atr);
	const stopped = plan(data, { crashStop: 1 });
	assert.equal(stopped.events.at(-1).kind, 'crash');
	assert.match(stopped.events.at(-1).reason, /최근 5봉 고가 [\d.]+ 대비 [\d.]+ ATR 하락/);
	assert.equal(stopped.latest.position, null);
	assert.equal(plan(data).events.at(-1).kind, 'rotateBuy');
});

test('새 봉과 진행 중인 봉으로 이미 확정된 상태와 이유가 바뀌지 않는다', () => {
	const { data, price, atr } = snapshot();
	react(data, price - 1.65 * atr, atr);
	react(data, price - 3.3 * atr, atr);
	react(data, price + 2 * atr, atr);
	const full = plan(data);
	for (let n = 250; n <= data.length; n++) {
		const prefix = plan(data.slice(0, n));
		assert.deepEqual(prefix.states, full.states.slice(0, n));
		assert.deepEqual(prefix.marks, full.marks.filter(mark => mark.i < n));
	}
	for (const key of ['closedBefore', 'planClosedBefore']) {
		const pending = plan(data, {}, { [key]: data.at(-1).time });
		assert.equal(pending.states.at(-1), null);
		assert.deepEqual(pending.latest, full.states.at(-2));
	}
});

test('개별 신호와 계획 조건이 같은 숫자 근거를 제공하고 마커 둘째 줄에 표시한다', () => {
	const data = wickBars(), context = { pricePrecision: 1 }, out = calc(data, {}, context), i = data.length - 1;
	const mark = out.$signalMarks.find(mark => mark.text === '꼬리');
	assert.match(mark.reason, /꼬리: 종가 149 < MA25 149\.5, 아래꼬리 \d+(\.\d{1,2})?% · 거래량 평균의 16\.8배/);
	const conditions = RULES.evaluator(data, context);
	const condition = signal => RULES.cleanCond({ kind: 'signal', type: 'bulldan', signal });
	assert.ok(conditions.truth(condition('wick'))[i]);
	assert.equal(conditions.detail(condition('wick'), i), mark.reason);
	assert.ok(conditions.truth(condition('planEntry'))[i]);
	assert.match(conditions.detail(condition('planEntry'), i), /매수 1\/4 · 꼬리 — 꼬리: 종가 149/);
	assert.ok(out.$draw.marks.some(item => item.subtitle === out.$plan.events[0].reason));
});

const recommendation = (mask, params) => RULES.cleanCond({ kind: 'signal', type: 'bulldan', signal: 'planAny', planAlertKinds: mask, params });

test('추천 타점 조건은 선택과 기본값을 정리하고 왕복 저장과 짧은 설명을 지원한다', () => {
	const cond = recommendation(11, { plan: 0, seed: 5000, leverage: 200, extra: 1 });
	assert.equal(cond.planAlertKinds, 11);
	assert.equal(cond.params.plan, 1);
	assert.equal(cond.params.seed, 5000);
	assert.equal(cond.params.leverage, 125);
	assert.equal(cond.params.extra, undefined);
	assert.deepEqual(plain(RULES.cleanCond(plain(cond))), plain(cond));
	assert.equal(RULES.describe(cond, '4시간봉'), '추천 타점 · 4시간봉 · 매수·순환·청산');
	assert.equal(recommendation().planAlertKinds, 15);
	for (const invalid of [0, 16, 1.5, '익절']) assert.equal(recommendation(invalid), null);
	assert.equal(RULES.cleanCond({ kind: 'signal', type: 'bulldan', signal: 'planEntry', params: { plan: 0 } }).params.plan, 0);
});

test('추천 타점은 시점별로 평가하고 같은 이벤트의 중복 선택을 한 번만 설명한다', () => {
	const { data, price, atr } = snapshot();
	react(data, price - 1.65 * atr, atr);
	react(data, price + 2 * atr, atr);
	react(data, price + 2 * atr, atr);
	const params = { seed: 10000, leverage: 3 };
	const run = RULES.evaluator(data, { pricePrecision: 2, info: { quote: 'USDT', base: 'BTC' } });
	const first = data.length - 4;
	const indices = mask => Array.from(run.truth(recommendation(mask, params))).flatMap((hit, i) => hit ? [i] : []);
	assert.deepEqual(indices(1), [first]);
	assert.deepEqual(indices(2), [first + 1]);
	assert.deepEqual(indices(4), [first + 2, first + 3]);
	assert.deepEqual(indices(8), [first + 3]);
	assert.deepEqual(indices(12), [first + 2, first + 3]);
	const entry = run.detail(recommendation(1, params), first);
	assert.match(entry, /매수 1\/4 · 꼬리 · 증거금 1,000\.00 USDT .* — 꼬리: 종가 149/);
	assert.match(entry, /\n다음: 순환 매수 ≤ [\d.]+ · 구조 시 탈출 ≥ [\d.]+ · 최종 손절 < [\d.]+/);
	const rotation = run.detail(recommendation(2, params), first + 1);
	assert.match(rotation, /순환 매수 2\/4 .* — 저가 [\d.]+ ≤ 최저 매수가/);
	assert.match(rotation, /\n진입 이유: 꼬리:.*\n다음: 순환 매수 ≤ [\d.]+ · 탈출 ≥ [\d.]+ · 최종 손절 < [\d.]+/);
	const exit = run.detail(recommendation(12, params), first + 3);
	assert.equal(exit.match(/^구조 탈출/gm).length, 1);
	assert.match(exit, /\n진입 이유: 꼬리:/);
	assert.doesNotMatch(exit, /다음:/);
});

test('추천 탭은 종목 검색 뒤에도 선택을 유지하고 차트 설정을 복사해 한 알림을 저장한다', async () => {
	const source = read('app.js'), root = new Node('div'), added = [];
	const indicator = { type: 'bulldan', tf: '4h', params: { plan: 0, seed: 4321, leverage: 4, planPistol: 0 } };
	const pane = { cfg: { symbol: 'BINANCE:BTCUSDT', interval: '1h' }, lastPrice() {}, frameOf: ({ cfg }) => cfg.tf };
	const app = vm.createContext({
		IND, RULES, el, popover: {}, state: { indicators: [indicator] }, INTERVALS: [['1h', '1시간'], ['4h', '4시간']],
		intervalLabel: id => id, symbolTitle: id => id, addCondAlert: (...args) => added.push(args), toast() {},
		openPopover: (_, ...nodes) => root.replaceChildren(...nodes), closePopover: () => root.replaceChildren(),
		openSymbolPicker: (_, pick, initial, back) => { app.pick = pick; app.back = back; },
	});
	vm.runInContext(source.slice(source.indexOf('\tconst field ='), source.indexOf('\tconst WIDTH_OPTIONS')), app);
	vm.runInContext(source.slice(source.indexOf('\tfunction openAlertEditor'), source.indexOf('\t// ---------- 지표 검색과 설정')), app);
	app.openAlertEditor({ isConnected: true }, pane, 'recommended', null, indicator);
	const label = text => all(root, node => node.tag === 'label' && node.children.some(child => child.textContent === text))[0];
	const checkbox = text => label(text).children.find(child => child.tag === 'input');
	assert.equal(label('봉').children[1].value, '4h');
	assert.equal(label('시드 (호가 통화)').children[1].value, '4321');
	assert.equal(checkbox('권총').checked, false);
	assert.equal(checkbox('꼬리').checked, true);
	assert.equal(checkbox('봉 마감 때마다 반복').checked, true);
	for (const name of ['1차 매수', '익절', '전량 청산', '봉 마감 때마다 반복']) {
		const input = checkbox(name);
		input.checked = false;
		await input.emit('change');
	}
	await all(root, node => node['aria-label'] === '알림 종목 검색')[0].emit('click');
	app.pick('UPBIT:KRW-ETH');
	assert.equal(checkbox('1차 매수').checked, false);
	assert.equal(checkbox('순환 매수').checked, true);
	const breakout = checkbox('돌파');
	breakout.checked = true;
	await breakout.emit('change');
	await all(root, node => node.tag === 'button' && node.textContent === '알림 추가')[0].emit('click');
	assert.equal(added.length, 1);
	const [symbol, interval, cond, repeat] = added[0];
	assert.deepEqual([symbol, interval, repeat], ['UPBIT:KRW-ETH', '4h', false]);
	assert.equal(cond.params.plan, 1);
	assert.equal(cond.params.seed, 4321);
	assert.equal(cond.params.leverage, 4);
	assert.equal(cond.params.planBreakout, 1);
	assert.equal(cond.params.breakout, 1);
	assert.equal(cond.planAlertKinds, 2);
	assert.equal(indicator.params.plan, 0);
});

test('추천 타점 검사는 차트보다 짧은 공급원 첫 페이지를 채우고 새 마감봉에만 알린다', async () => {
	const source = read('app.js'), data = wickBars();
	append(data, 149);
	const old = data.length - 200, live = data.at(-1), closedAt = live.time * 1000;
	let now = closedAt + 4000;
	const requests = [], messages = [];
	const target = 'BINANCE:BTCUSDT', key = `${ target }|1h`;
	const chart = { bars: data.slice(old + 10), loadedBarsKey: key, alignAlertHistory: bars => { chart.bars = Array.from(bars); } };
	const alerts = [closedAt - 1000, closedAt + 1000].map(createdAt => ({ kind: 'cond', symbol: target, interval: '1h',
		active: true, repeat: false, createdAt, cond: recommendation(1) }));
	const app = vm.createContext({
		IND, RULES, Date: class extends Date { static now() { return now; } }, state: { alerts, alertHistory: [] }, alertSync: null,
		PROV: { resolve: () => ({ provider: {} }) }, TZ_OFFSET: 0, INTERVAL_SECONDS: { '1h': 3600 }, panes: [chart], basisBars: new Map(),
		symbolInfo: () => ({}), symbolTitle: symbol => symbol.split(':')[1], formatPrice: String, intervalLabel: () => '1시간',
		alertsChanged() {}, announceAlert: message => messages.push(message),
		loadBars: async (_, interval, before) => {
			requests.push([interval, before]);
			return { bars: before === undefined ? data.slice(old) : data.filter(bar => bar.time * 1000 <= before), precision: 2 };
		},
	});
	vm.runInContext(source.slice(source.indexOf('\tfunction mergeCandleHistory'), source.indexOf('\tfunction heikinAshi')), app);
	vm.runInContext(source.slice(source.indexOf('\tfunction fire('), source.indexOf('\tfunction announceAlert(')), app);
	await app.checkCondAlerts();
	assert.equal(requests.length, 3);
	assert.deepEqual(chart.bars, data);
	assert.equal(messages.length, 1);
	assert.match(messages[0], /^BTCUSDT 1시간봉 · 매수 1\/4 · 꼬리 — 꼬리:/);
	assert.match(messages[0], /\n다음: 순환 매수 ≤/);
	assert.equal(alerts[0].checked, data.at(-2).time);
	assert.equal(alerts[0].active, false);
	assert.equal(alerts[1].active, true);
	now += 4000;
	await app.checkCondAlerts();
	assert.equal(messages.length, 1);
});

test('공통 포맷은 RSI·배수·비율·차트 가격·금액·수량 자릿수를 구분한다', () => {
	const { bulldanFormat: format } = IND;
	assert.equal(format(43.79589, 'rsi'), '43.8');
	assert.equal(format(48.60024, 'rsi'), '48.6');
	assert.equal(format(3.322637, 'multiple'), '3.3');
	assert.equal(format(4.626287, 'multiple'), '4.6');
	assert.equal(format(0.7337501, 'ratio'), '0.73');
	assert.equal(format(0.4711476, 'percent'), '0.47');
	assert.equal(format(16860.6, 'price', 1), '16860.6');
	assert.equal(format(23296.456, 'price', 2), '23296.46');
	assert.equal(format(0.04207886, 'quantity', 3), '0.042');
	assert.equal(format(0.04207886, 'quantity'), '0.04208');
	assert.equal(format(-0.03072388, 'money'), '-0.03');
	assert.equal(format(1.2, 'money'), '1.20');
});

test('트랩은 가격 뒤 조사를 생략하고 권총과 ㄴ자 이유를 짧게 쓰도록 반올림한다', () => {
	const trap = Array.from({ length: 61 }, (_, i) => bar(i, 150 - i));
	for (let i = 61; i < 69; i++) append(trap, 93 + (i - 61) * 1.5);
	append(trap, 95, { open: 94, low: 88, high: 97 });
	const trapReason = calc(trap).$signalMarks.find(mark => mark.text.startsWith('트랩')).reason;
	assert.match(trapReason, /전저 [\d.]+ → 저가 88 이탈 뒤 종가 95 회복, RSI \d+\.\d → \d+\.\d/);
	const pistol = calc(pistolBars()).$signalMarks.find(mark => mark.text === '권총').reason;
	assert.match(pistol, /급등 \d+\.\d ATR .*단기\/장기 ATR \d+(\.\d{1,2})? < 0\.8/);
	const lshape = [210, 210, 210, 210, 210, 100, 98, 96, 99, 100].map((price, i) => bar(i, price));
	lshape.at(-1).low = 99;
	const lshapeReason = calc(lshape, { ma25: 2, ma50: 3, ma100: 4, ma200: 8, slopeBars: 1 }).$signalMarks.find(mark => mark.text === 'ㄴ자').reason;
	assert.match(lshapeReason, /급락 조건 이번 봉, 이평 3개 이격 \d+(\.\d{1,2})?%/);
});

test('범례는 보유 중 진입 이유와 최신 셋업을 되짚을 수 있다', () => {
	const source = read('app.js'), { data, price, atr } = snapshot();
	react(data, price - 1.65 * atr, atr);
	const out = calc(data), app = vm.createContext({ IND });
	vm.runInContext(source.slice(source.indexOf('\tfunction formatPrice'), source.indexOf('\tfunction cssColors')), app);
	vm.runInContext(`globalThis.Pane = class { ${ source.slice(source.indexOf('\t\tupdateLegend('), source.indexOf('\t\tsyncPriceLines()')) } }`, app);
	const pane = new app.Pane(), planValue = {};
	Object.assign(pane, { bars: data, cells: {}, compares: [], positionLegends() {}, inds: [{ def: { ...def, plots: [] }, out, legendValue: planValue }] });
	pane.updateLegend(20);
	assert.match(planValue.textContent, /보유 중 · 진입 이유: 꼬리: 종가 149.*구조 중 2\/4.*탈출가/);
	pane.inds[0].out = calc(data, { plan: 0 });
	pane.updateLegend();
	assert.match(planValue.textContent, /^최근 타점 · 꼬리: 종가 149/);
});

test('시드·레버리지·수수료와 수량 정밀도를 유지하고 마지막 봉에서는 선택적으로 평가한다', () => {
	const data = wickBars(), params = { seed: 10000, leverage: 3, feePct: 0.05, quantityPrecision: 4 };
	const open = sim(data, { ...params, closeAtEnd: false });
	const entry = open.events[0];
	near(entry.qty, Number((3000 / 149).toFixed(4)));
	near(entry.margin, entry.notional / 3);
	near(open.open.funding.notional, 12000);
	near(open.open.liquidation.price, 149 * (1 - 1 / 3 + 0.005));
	assert.equal(open.trades.length, 0);
	const ended = sim(data, params);
	assert.equal(ended.events.at(-1).type, 'end');
	assert.equal(ended.open, null);
	assert.equal(ended.trades.length, 1);
	near(ended.stats.netPnl, -2 * entry.fee);
	near(ended.equity.at(-1), 10000 + ended.stats.netPnl);
	const out = plan(data, params, { info: { quote: 'USDT', base: 'BTC' } });
	assert.match(out.marks[0].text, /증거금 [\d,]+\.\d{2} USDT .* BTC/);
	assert.ok(out.segs.some(seg => seg.color === '#a855f7' && seg.dash.length));
});

test('장중 강제 청산은 차수별 증거금을 잃고 종가 회복 뒤 같은 봉에 재진입하지 않는다', () => {
	const params = { seed: 10000, leverage: 25, closeAtEnd: false };
	const { data, price, atr } = snapshot(wickBars(), params);
	const liquidation = price * (1 - 1 / 25 + 0.005);
	append(data, price - 0.8 * atr, { low: liquidation - 0.1 * atr });
	const result = sim(data, params);
	const [entry, exit] = result.events;
	assert.deepEqual(result.events.map(event => event.type), ['entry', 'liquidation']);
	near(exit.price, liquidation);
	near(exit.pnl, -entry.margin - entry.fee);
	assert.equal(result.open, null);
	assert.match(plan(wickBars(), { seed: 10000, leverage: 125 }).latest.position.liquidation.warning, /최대 \d+배 권장/);
});
