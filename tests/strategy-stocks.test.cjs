const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ window: {} });
for (const file of ['indicators.js', 'rules.js']) {
	vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), ctx);
}
const { ChartDeskIndicators: IND, ChartDeskRules: RULES } = ctx.window;
const bar = (i, close, high = close + 1, low = close - 1) =>
	({ time: 1600000000 + i * 86400, open: close, close, high, low, volume: 100 });
const history = () => Array.from({ length: 200 }, (_, i) => bar(i, 100));
function fixture() {
	// 직전 종가가 SMA50과 같고 이번 종가는 두 이평 위에서 저가 가까이 마감한다.
	return [...history(), bar(200, 102, 112, 101), bar(201, 103, 104, 103), bar(202, 105, 111, 105), bar(203, 96)];
}
function calc(type, bars, params = {}, context = {}) {
	const def = IND.byId.get(type), s = IND.source(bars);
	const out = def.calc(s, RULES.cleanParams(def, params), context);
	const run = RULES.evaluator(bars, context);
	const cond = signal => RULES.cleanCond({ kind: 'signal', type, params, signal });
	return { out, marks: out.$draw.marks, segs: out.$draw.segs,
		hits: signal => Array.from(run.truth(cond(signal))).flatMap((hit, i) => hit ? [i] : []),
		detail: (signal, i) => run.detail(cond(signal), i) };
}

test('IBS는 진입 봉 고가에 선을 긋고 직전 봉 고가를 넘은 종가로 한 번만 청산한다', () => {
	const r = calc('stratTech', fixture());
	assert.deepEqual(r.hits('buy'), [200]);
	assert.deepEqual(r.hits('ibsBuy'), [200]);
	assert.deepEqual(r.hits('sell'), [202]);
	assert.deepEqual(Array.from(r.marks, m => [m.i, m.price, m.dir, m.text, m.color]), [
		[200, 102, 1, 'IBS', '#22c55e'], [202, 105, -1, '+2.9%', '#3b82f6'],
	]);
	assert.deepEqual(Array.from(r.segs, s => [s.a, s.b, s.pa, s.pb]), [[200, 202, 112, 112]]);
	assert.match(r.detail('ibsBuy', 200), /기준가 102.*매도 기준가.*112.*5봉 만료/);
	assert.match(r.detail('sell', 202), /기준가 105.*112/);
});

test('IBS는 고가와 같은 종가에 팔지 않고 진입 후 다섯 번째 봉에 만료된다', () => {
	const bars = [...history(), bar(200, 102, 110, 101), bar(201, 110, 111, 109)];
	for (let i = 202; i <= 206; i++) bars.push(bar(i, 101, 110, 101));
	const r = calc('stratTech', bars);
	assert.deepEqual(r.hits('sell'), [205]);
	assert.deepEqual(r.hits('buy'), [200, 206]);
	assert.equal(r.segs[0].b, 205);
	assert.equal(r.marks[1].color, '#9ca3af');
	assert.equal(r.marks[1].text, '-1.0%');
	assert.match(r.detail('sell', 205), /기간 만료/);
});

test('추세는 SMA50 상향 돌파에 사고 이탈한 종가에 팔며 보유 중의 손절선을 계단으로 잇는다', () => {
	const r = calc('stratGrowth', fixture());
	assert.deepEqual(r.hits('trendBuy'), [200]);
	assert.deepEqual(r.hits('sell'), [203]);
	assert.equal(r.marks[1].color, '#ef4444');
	assert.equal(r.marks[1].text, '-5.9%');
	assert.match(r.detail('trendBuy', 200), /기준가 102.*SMA50 손절선 100\.04/);
	assert.match(r.detail('sell', 203), /기준가 96.*SMA50 손절선 100\.12/);
	assert.deepEqual(Array.from(r.segs, s => [s.a, s.b, s.pa, s.pb]), [
		[200, 200, 100.04, 100.04], [200, 201, 100.04, 100.04], [201, 201, 100.04, 100.1],
		[201, 202, 100.1, 100.1], [202, 202, 100.1, 100.2], [202, 203, 100.2, 100.2], [203, 203, 100.2, 100.12],
	]);
});

test('추세는 SMA50과 같은 종가에 보유를 유지하고 300번째 봉에 만료된다', () => {
	const bars = fixture().slice(0, 201);
	for (let i = 201; i <= 501; i++) bars.push(bar(i, 102));
	const r = calc('stratGrowth', bars);
	assert.deepEqual(r.hits('buy'), [200]);
	assert.deepEqual(r.hits('sell'), [500]);
	assert.equal(r.marks[1].color, '#9ca3af');
	assert.match(r.detail('sell', 500), /기간 만료/);
});

test('진행 중인 마지막 봉은 진입·청산 마커와 조건 알림에서 제외한다', () => {
	for (const [index, signals] of [[200, ['buy', 'ibsBuy', 'trendBuy']], [202, ['sell']], [203, ['sell']]]) {
		const bars = fixture().slice(0, index + 1);
		const pending = calc('stratSemi', bars, {}, { closedBefore: bars[index].time });
		const closed = calc('stratSemi', bars, {}, { closedBefore: bars[index].time + 1 });
		assert.ok(pending.marks.every(m => m.i < index));
		assert.ok(pending.segs.every(s => s.b < index));
		for (const signal of signals) {
			assert.equal(pending.hits(signal).includes(index), false);
			assert.equal(pending.detail(signal, index), '');
			assert.equal(closed.hits(signal).includes(index), true);
		}
	}
});

test('그룹별로 전략을 선택하고 동시 진입도 개별 신호와 알림 설명을 유지한다', () => {
	const bars = fixture(), semi = calc('stratSemi', bars);
	for (const type of ['stratSemi', 'stratTech', 'stratGrowth']) {
		const def = RULES.signalDefs().find(d => d.id === type);
		assert.equal(def.group, 'personal');
		assert.equal(def.overlay, true);
		assert.deepEqual(Array.from(def.signals, ([id]) => id), ['buy', 'sell', 'ibsBuy', 'trendBuy']);
	}
	assert.deepEqual(Array.from(semi.marks, m => m.text), ['IBS', '추세', '+2.9%', '-5.9%']);
	assert.match(semi.detail('buy', 200), /IBS.*\n추세/);
	assert.doesNotMatch(semi.detail('trendBuy', 200), /IBS/);
	assert.deepEqual(calc('stratTech', bars).hits('trendBuy'), []);
	assert.deepEqual(calc('stratGrowth', bars).hits('ibsBuy'), []);
	assert.deepEqual(calc('stratGrowth', bars, { ibs: 1 }).hits('ibsBuy'), [200]);
});

test('SMA200 준비 전, 추세 필터 미충족, IBS 경계값과 폭 없는 봉은 진입에서 제외한다', () => {
	const bars = history().slice(0, 198);
	bars.push(bar(198, 102, 112, 101), bar(199, 99, 110, 99), bar(200, 104, 108, 103), bar(201, 105, 105, 105));
	assert.deepEqual(calc('stratTech', bars).hits('buy'), []);
	const falling = Array.from({ length: 200 }, (_, i) => bar(i, 300 - i));
	falling.push(bar(200, 140));
	assert.deepEqual(calc('stratGrowth', falling).hits('buy'), []);
});

test('일봉 이외 주기에서만 차트 하단에 백테스트 주의를 그린다', () => {
	const def = IND.byId.get('stratSemi');
	for (const interval of ['1d', '1h', '1w']) {
		const { out } = calc(def.id, history(), {}, { interval }), labels = [];
		const canvas = { save() {}, restore() {}, fillRect() {}, measureText: s => ({ width: s.length * 10 }),
			fillText: s => labels.push(s) };
		def.draw(canvas, { width: 500, height: 300 }, out.$draw);
		assert.deepEqual(labels, interval === '1d' ? [] : ['백테스트는 일봉 기준']);
	}
});
