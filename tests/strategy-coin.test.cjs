const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ window: {} });
for (const file of ['indicators.js', 'personal/indicators.js', 'rules.js', 'personal/rules.js']) {
	vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), ctx);
}
const { ChartDeskIndicators: IND, ChartDeskRules: RULES } = ctx.window;
const def = IND.byId.get('stratCoin');
const bar = (i, close, extra = {}) => ({ time: 1600000000 + i * 14400, open: close, high: close + 1, low: close - 1, close, volume: 100, ...extra });
function calc(bars, context = {}) {
	const s = IND.source(bars), out = def.calc(s, {}, { interval: '4h', ...context });
	const evaluator = RULES.evaluator(bars, context);
	const cond = signal => RULES.cleanCond({ kind: 'signal', type: def.id, signal });
	return { marks: Array.from(out.$draw.marks), segs: Array.from(out.$draw.segs), draw: out.$draw,
		hits: signal => Array.from(evaluator.truth(cond(signal))).flatMap((hit, i) => hit ? [i] : []),
		detail: (signal, i) => evaluator.detail(cond(signal), i) };
}
function oversoldBars() {
	const bars = Array.from({ length: 20 }, (_, i) => bar(i, 150 - i));
	bars.push(bar(20, 130, { open: 129, volume: 1000 }));
	return bars;
}
function lshapeBars() {
	const bars = Array.from({ length: 200 }, (_, i) => bar(i, 100));
	bars.push(bar(200, 98), bar(201, 102.5), bar(202, 101));
	return bars;
}
function overlapBars(distance) {
	const bars = Array.from({ length: 200 }, (_, i) => bar(i, i < 150 ? 100 : 110));
	bars.push(bar(200, 100, { open: 99.5, low: 97, volume: distance === 0 ? 1000 : 100 }));
	if (distance === 0) return bars;
	while (bars.length < 200 + distance) bars.push(bar(bars.length, 100));
	bars.push(bar(bars.length, 100, { low: 98, volume: 1000 }));
	return bars;
}
function ictBars(dir, { delay = 1, gap = true, rising = true } = {}) {
	const bars = Array.from({ length: 200 }, (_, i) => bar(i, rising ? 85 + i / 10 : 155 - i / 10));
	// 120을 중심으로 고저를 뒤집어 같은 스윕·구조 돌파를 양방향으로 검증한다.
	const append = (close, high, low) => bars.push(bar(bars.length, 120 + dir * (close - 120), {
		high: dir > 0 ? high : 240 - low, low: dir > 0 ? low : 240 - high,
	}));
	for (let i = 200; i < 212; i++) append(120, i === 205 ? 125 : 121, i === 205 ? 115 : 119);
	append(120, 121, 114);
	append(124, 124.5, 119);
	append(127, 128, gap ? 123 : 121);
	for (let i = 1; i < delay; i++) append(127, 128, 126);
	append(120, 121, 118);
	return bars;
}

test('과매도2 종가에 진입하고 최초 ATR의 세 배에 고정 익절한다', () => {
	const bars = [...oversoldBars(), bar(21, 131, { high: 136 })], r = calc(bars);
	assert.deepEqual(r.hits('oversold'), [20]);
	assert.deepEqual(r.hits('buy'), [20]);
	assert.deepEqual(r.hits('sell'), [21]);
	assert.equal(r.marks.at(-1).price, 136);
	assert.equal(r.marks.at(-1).text, '+4.6%');
	assert.equal(r.marks.at(-1).color, '#3b82f6');
	assert.match(r.detail('buy', 20), /과매도 반등.*진입가 130.*손절가 124.*익절가 136/);
	assert.deepEqual(r.segs.map(s => [s.a, s.b, s.pa, s.pb, s.color, Array.from(s.dash)]),
		[[20, 21, 124, 124, '#ef4444', []], [20, 21, 136, 136, '#22c55e', [2, 3]]]);
});

test('고정 익절·손절이 한 봉에 모두 닿으면 손절가로 청산한다', () => {
	const r = calc([...oversoldBars(), bar(21, 134, { high: 137, low: 123 })]);
	assert.deepEqual(r.hits('sell'), [21]);
	assert.match(r.detail('sell', 21), /손절 청산가 124/);
	assert.equal(r.marks.at(-1).color, '#ef4444');
});

test('ㄴ자 추적선은 종가 최고값에서 4 ATR 아래로 올리고 변동성이 커져도 내려가지 않는다', () => {
	const bars = [...lshapeBars(), bar(203, 108), bar(204, 106, { high: 116 }), bar(205, 99, { low: 96 })];
	const r = calc(bars);
	assert.deepEqual(r.hits('lshape'), [202]);
	assert.deepEqual(r.hits('sell'), [205]);
	const { atr } = IND.byId.get('atr').calc(IND.source(bars), { length: 14 });
	const steps = r.segs.filter(s => s.a === s.b && s.pa !== s.pb);
	assert.equal(steps.length, 1);
	assert.equal(steps[0].a, 203);
	assert.equal(steps[0].pa, 101 - 4 * atr[202]);
	assert.equal(steps[0].pb, 108 - 4 * atr[203]);
	assert.equal(r.marks.at(-1).price, steps[0].pb);
	assert.match(r.detail('lshape', 202), /ㄴ자.*진입가 101.*손절가.*4 ATR 추적/);
});

test('진행 중인 봉에서는 진입·청산을 모두 보류한다', () => {
	for (const [bars, id] of [[oversoldBars(), 'buy'], [[...oversoldBars(), bar(21, 136)], 'sell'], [ictBars(1), 'ict']]) {
		const i = bars.length - 1;
		const live = calc(bars, { closedBefore: bars[i].time });
		assert.ok(live.marks.every(m => m.i < i));
		assert.ok(live.segs.every(s => s.b < i));
		assert.equal(live.hits(id).includes(i), false);
		assert.equal(live.detail(id, i), '');
		assert.equal(calc(bars, { closedBefore: bars[i].time + 1 }).hits(id).includes(i), true);
	}
});

test('혼조장에서 과매도 진입과 꼬리 진입이 두 봉 이내에 겹칠 때만 별을 표시한다', () => {
	for (const distance of [0, 1, 2, 3]) {
		const r = calc(overlapBars(distance)), i = 200 + distance;
		assert.deepEqual(r.hits('oversold'), [200]);
		assert.deepEqual(r.hits('wick'), [i]);
		assert.deepEqual(r.hits('confluence'), distance <= 2 ? [i] : []);
		assert.equal(r.marks.filter(m => m.text === '★').length, Number(distance <= 2));
		if (distance <= 2) assert.match(r.detail('confluence', i), /과매도 반등.*\n꼬리/);
	}
	const bars = overlapBars(1);
	for (const b of bars.slice(0, 150)) Object.assign(b, { open: 115, close: 115, high: 116, low: 114 });
	assert.deepEqual(calc(bars).hits('wick'), []);
});

test('보유 중인 꼬리 전략에 두 번째 꼬리 타점이 생겨도 중복 진입하지 않는다', () => {
	const bars = Array.from({ length: 200 }, (_, i) => bar(i, i < 150 ? 100 : i < 175 ? 110 : 101));
	bars.push(bar(200, 100, { low: 97, volume: 1000 }), bar(201, 102), bar(202, 100, { low: 97, volume: 1000 }));
	const { $signalMarks } = IND.byId.get('bulldan').calc(IND.source(bars), { plan: 0 });
	assert.deepEqual(Array.from($signalMarks).filter(m => m.text === '꼬리').map(m => m.i), [200, 202]);
	const r = calc(bars);
	assert.deepEqual(r.hits('wick'), [200]);
	assert.deepEqual(r.hits('sell'), []);
	assert.deepEqual(r.hits('confluence'), []);
});

test('ICT 롱·숏은 상승 종목의 스윕 뒤 FVG와 구조 돌파가 있어야 70.5% 지정가에 체결된다', () => {
	for (const dir of [1, -1]) {
		const r = calc(ictBars(dir)), id = dir > 0 ? 'buy' : 'short';
		assert.deepEqual(r.hits('ict'), [215]);
		assert.ok(r.hits(id).includes(215));
		const m = r.marks.find(m => m.kind === 'entry' && m.i === 215 && m.dir === dir);
		assert.ok(Math.abs(m.entry - (120 + dir * (118.13 - 120))) < 1e-8);
		assert.equal(m.stop, dir > 0 ? 114 : 126);
		assert.match(r.detail(id, 215), dir > 0 ? /ICT 롱.*3 ATR 추적/ : /ICT 숏.*익절가 109.48/);
		assert.deepEqual(calc(ictBars(dir, { delay: 12 })).hits('ict'), [226]);
		assert.deepEqual(calc(ictBars(dir, { delay: 13 })).hits('ict'), []);
		assert.deepEqual(calc(ictBars(dir, { gap: false })).hits('ict'), []);
		assert.deepEqual(calc(ictBars(dir, { rising: false })).hits('ict'), []);
	}
});

test('ICT 숏의 3R 익절과 체결 봉 손절, ICT 롱의 +1R 이후 추적 청산을 구분한다', () => {
	const short = ictBars(-1), win = calc([...short, bar(216, 110, { low: 108 })]);
	assert.deepEqual(win.hits('sell'), [216]);
	assert.match(win.detail('sell', 216), /ICT 숏.*익절 청산가 109.48.*\+10.2%/);
	short.at(-1).high = 127;
	short.at(-1).low = 108;
	assert.match(calc(short).detail('sell', 215), /ICT 숏.*손절 청산가 126/);
	const r = calc([...ictBars(1), bar(216, 135, { low: 118 }), bar(217, 125, { low: 114 })]);
	const exit = r.marks.find(m => m.kind === 'exit' && m.key === 'ictLong');
	assert.equal(exit.i, 217);
	assert.ok(exit.price > 114);
	assert.equal(exit.color, '#3b82f6');
});

test('보유 기한 96·300봉의 종가 청산은 회색으로 표시한다', () => {
	for (const [bars, limit, close] of [[oversoldBars(), 96, 130], [lshapeBars(), 300, 101]]) {
		const entry = bars.length - 1;
		while (bars.length <= entry + limit) bars.push(bar(bars.length, close));
		const r = calc(bars);
		assert.deepEqual(r.hits('sell'), [entry + limit]);
		assert.equal(r.marks.at(-1).color, '#9ca3af');
		assert.match(r.detail('sell', entry + limit), /기간 만료/);
	}
});

test('가격 오버레이로 등록하고 4시간봉 이외 주기에만 기준 주기를 그린다', () => {
	assert.equal(def.group, 'personal');
	assert.equal(def.overlay, true);
	assert.deepEqual(Array.from(def.signals, ([key]) => key), ['buy', 'sell', 'short', 'confluence', 'oversold', 'lshape', 'wick', 'ict']);
	for (const interval of ['4h', '1h', '1d']) {
		const labels = [], canvas = { save() {}, restore() {}, fillRect() {}, measureText: s => ({ width: s.length * 10 }), fillText: s => labels.push(s) };
		def.draw(canvas, { width: 500, height: 300 }, calc([], { interval }).draw);
		assert.deepEqual(labels, interval === '4h' ? [] : ['백테스트는 4시간봉 기준']);
	}
});

test('ICT 숏은 진입·청산 모두 고가에 표시하고 거래 구간은 실제 체결가를 잇는다', () => {
	const bars = [...ictBars(-1), bar(216, 110, { low: 108 })];
	const { marks, draw } = calc(bars);
	const [entry, exit] = marks.filter(m => m.key === 'ictShort' && m.kind !== 'confluence');
	assert.deepEqual([entry.anchor, exit.anchor], [bars[215].high, bars[216].high]);
	assert.deepEqual([entry.label, exit.label], ['숏 ICT', '매도']);
	const t = draw.trades.find(t => t.strategy === entry.strategy);
	assert.deepEqual([t.from, t.to, t.dir, t.entry, t.endPrice, t.open], [215, 216, -1, entry.price, exit.price, false]);
});

test('좁은 봉에서도 ICT 대기·보유 라벨에 해당 주문 가격을 그린다', () => {
	for (const dir of [1, -1]) {
		const bars = ictBars(dir);
		function labels(bars) {
			const texts = [];
			const canvas = new Proxy({ measureText: text => ({ width: text.length * 7 }), fillText: text => texts.push(text) },
				{ get: (obj, key) => obj[key] ?? (() => {}) });
			def.draw(canvas, { width: 330, height: 500, barX: i => 320 + (i - bars.length + 1) * 8,
				priceY: p => 300 - (p - 120) * 10, formatPrice: p => p.toFixed(2) }, calc(bars).draw);
			return texts;
		}
		const pending = labels(bars.slice(0, -1));
		assert.ok(pending.includes(dir > 0 ? '롱 지정가 118.13' : '숏 지정가 121.87'));
		assert.ok(pending.includes(dir > 0 ? '손절 114.00' : '손절 126.00'));
		const filled = labels(bars);
		assert.ok(filled.includes(dir > 0 ? '롱 ICT 118.13' : '숏 ICT 121.87'));
		assert.ok(filled.includes(dir > 0 ? '손절 114.00' : '손절 126.00'));
		if (dir < 0) assert.ok(filled.includes('목표 109.48'));
		assert.ok(!filled.some(t => t.includes('지정가')));
		assert.ok(!labels(ictBars(dir, { delay: 13 })).some(t => t.includes('지정가')));
	}
});
