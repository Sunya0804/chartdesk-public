// 조건 엔진. 조건 알림, 백테스트, 스크리너가 같은 조건 모양을 쓴다.
//
// 피연산자(operand)
//   { kind: 'ind', type: 'rsi', params: { length: 14 }, plot: 'rsi' }   지표 선 하나
//   { kind: 'price', field: 'close' }                                    봉 값 (open, high, low, close, volume)
//   { kind: 'value', value: 30 }                                          고정 값
// 조건(cond)
//   { kind: 'compare', left, op, right }   op: crossUp(상향 돌파), crossDown(하향 돌파), gt(보다 큼), lt(보다 작음)
//   { kind: 'signal', type: 'utbot', params: {}, signal: 'up' }   커스텀 지표의 확인된 신호
//   { kind: 'ict', event: 'bosUp', params: {} }   봉 마감 시점의 ICT 조건
// 조건은 봉이 마감된 값으로 판단한다. i번째 봉의 조건은 i번째 봉까지의 값만 쓴다.
window.ChartDeskRules = (() => {
	'use strict';

	const IND = window.ChartDeskIndicators;
	const OPS = [['crossUp', '상향 돌파'], ['crossDown', '하향 돌파'], ['gt', '보다 큼'], ['lt', '보다 작음']];
	const PRICE_FIELDS = [['close', '종가'], ['open', '시가'], ['high', '고가'], ['low', '저가'], ['volume', '거래량']];
	const condKinds = new Map();
	const quickPresets = new Map();
	const registerCondKind = kind => condKinds.set(kind.id, kind);
	const registerQuickPreset = (id, label, conds) => quickPresets.set(id, [id, label, conds]);
	const FIELD_KEYS = { close: 'c', open: 'o', high: 'h', low: 'l', volume: 'v' };
	const ICT_ZONES = ['bullOB', 'bearOB', 'bullFVG', 'bearFVG'];
	const ICT_LEVELS = new Set(['high', 'low', 'eq', 'liqHigh', 'liqLow',
		...ICT_ZONES.flatMap(zone => [`${ zone }.top`, `${ zone }.bottom`, `${ zone }.mid`])]);
	const ICT_EVENTS = new Map([
		['bullOB', '상승 오더블록 접촉'], ['bearOB', '하락 오더블록 접촉'],
		['bullFVG', '상승 FVG 접촉'], ['bearFVG', '하락 FVG 접촉'],
		['liqHigh', '고점 유동성 접촉'], ['liqLow', '저점 유동성 접촉'],
		['bosUp', '상승 BOS'], ['bosDown', '하락 BOS'], ['chochUp', '상승 CHoCH'], ['chochDown', '하락 CHoCH'],
		['sweepUp', '저점 스윕 후 상승'], ['sweepDown', '고점 스윕 후 하락'],
		['premium', '프리미엄'], ['discount', '디스카운트'],
	]);

	/** 조건에 쓸 수 있는 선. 미래 값을 끌어오는 선(일목 후행 스팬처럼 왼쪽으로 민 선)은 뺀다. */
	function usablePlots(def) {
		return def.plots.filter(plot => typeof plot.shift !== 'function' || plot.shift(defaultParams(def)) >= 0);
	}

	/** 다른 주기의 봉이 필요한 지표(매물대·지지저항)는 조건에 쓰지 않는다. */
	const usable = def => !def.basis && usablePlots(def).length > 0;
	const usableDefs = () => IND.defs.filter(usable);
	const signalDefs = () => IND.defs.filter(def => def.signals?.length > 0);

	function defaultParams(def) {
		return Object.fromEntries(def.params.map(param => [param.k, param.def]));
	}

	/** 저장되거나 AI가 만든 입력값을 지표가 받는 값으로 정리한다. */
	function cleanParams(def, params = {}) {
		const out = {};
		for (const param of def.params) {
			const value = Number(params?.[param.k]);
			out[param.k] = Number.isFinite(value) ? Math.min(param.max ?? Infinity, Math.max(param.min ?? -Infinity, value)) : param.def;
		}
		return out;
	}

	// ---------- 확인과 정리 ----------

	const ictParams = params => cleanParams(IND.byId.get('ict'), params);

	function cleanIctLevels(levels) {
		if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return null;
		const { entry = 'open', stop = 'percent', target = 'percent' } = levels;
		if (entry !== 'open' && !ICT_LEVELS.has(entry)) return null;
		if (stop !== 'percent' && !ICT_LEVELS.has(stop)) return null;
		if (target !== 'percent' && !ICT_LEVELS.has(target)) return null;
		return { entry, stop, target, params: ictParams(levels.params) };
	}

	function planAlertFor(cond) {
		if (cond?.kind !== 'signal') return null;
		const plan = IND.byId.get(cond.type)?.planAlert;
		return plan && plan.signal === cond.signal ? plan : null;
	}

	/** 피연산자를 정리한다. 쓸 수 없으면 null. */
	function cleanOperand(operand) {
		if (!operand || typeof operand !== 'object') return null;
		if (operand.kind === 'value') return Number.isFinite(Number(operand.value)) ? { kind: 'value', value: Number(operand.value) } : null;
		if (operand.kind === 'price') return FIELD_KEYS[operand.field] ? { kind: 'price', field: operand.field } : null;
		if (operand.kind === 'ind') {
			const def = IND.byId.get(operand.type);
			if (!def || !usable(def)) return null;
			const plots = usablePlots(def);
			const plot = plots.find(item => item.k === operand.plot) ?? plots[0];
			return { kind: 'ind', type: def.id, params: cleanParams(def, operand.params), plot: plot.k };
		}
		return null;
	}

	/** 조건을 정리한다. 쓸 수 없으면 null. */
	function cleanCond(cond) {
		if (!cond || typeof cond !== 'object') return null;
		if (cond.kind === 'ict') {
			if (!ICT_EVENTS.has(cond.event)) return null;
			return { kind: 'ict', event: cond.event, params: ictParams(cond.params) };
		}
		const kind = condKinds.get(cond.kind);
		if (kind) return kind.normalize(cond);
		if (cond.kind === 'signal') {
			const def = IND.byId.get(cond.type);
			if (!def?.signals?.some(([id]) => id === cond.signal)) return null;
			const result = { kind: 'signal', type: def.id, params: cleanParams(def, cond.params), signal: cond.signal };
			const plan = planAlertFor(result);
			if (plan) {
				const mask = Number(cond.planAlertKinds ?? plan.mask);
				if (!Number.isInteger(mask) || mask < 1 || (mask & plan.mask) !== mask) return null;
				result.planAlertKinds = mask;
				Object.assign(result.params, plan.params);
			}
			return result;
		}
		if (cond.kind !== undefined && cond.kind !== 'compare') return null;
		const left = cleanOperand(cond.left);
		const right = cleanOperand(cond.right);
		if (!left || !right || !OPS.some(([id]) => id === cond.op)) return null;
		return { kind: 'compare', left, op: cond.op, right };
	}

	// ---------- 글로 설명 ----------

	function operandText(operand) {
		if (operand.kind === 'value') return String(operand.value);
		if (operand.kind === 'price') return PRICE_FIELDS.find(([id]) => id === operand.field)[1];
		const def = IND.byId.get(operand.type);
		const args = def.params.map(param => operand.params[param.k]).join(',');
		const plot = def.plots.find(item => item.k === operand.plot);
		const name = args ? `${ def.short }(${ args })` : def.short;
		return def.plots.length > 1 ? `${ name } ${ plot.label }` : name;
	}

	function describe(cond, interval) {
		if (cond.kind === 'ict') return `ICT ${ ICT_EVENTS.get(cond.event) }`;
		const plan = planAlertFor(cond);
		if (plan) {
			const mask = cond.planAlertKinds ?? plan.mask;
			const labels = plan.kinds.filter(([bit]) => mask & bit).map(([, , short]) => short).join('·');
			return ['추천 타점', interval, labels].filter(Boolean).join(' · ');
		}
		const kind = condKinds.get(cond.kind);
		if (kind) return kind.describe(cond, interval);
		if (cond.kind === 'signal') {
			const def = IND.byId.get(cond.type);
			return `${ def.short } ${ def.signals.find(([id]) => id === cond.signal)[1] }`;
		}
		const [left, right] = [operandText(cond.left), operandText(cond.right)];
		if (cond.op === 'gt') return `${ left } > ${ right }`;
		if (cond.op === 'lt') return `${ left } < ${ right }`;
		return `${ left } ↗ ${ right } ${ cond.op === 'crossUp' ? '상향 돌파' : '하향 돌파' }`.replace('↗', cond.op === 'crossUp' ? '↗' : '↘');
	}

	// ---------- 계산 ----------

	function validZone(zone) {
		return Number.isFinite(zone?.top) && Number.isFinite(zone.bottom) && zone.bottom <= zone.top;
	}

	function ictLevel(row, key) {
		if (!row || !ICT_LEVELS.has(key)) return null;
		const [name, part] = key.split('.');
		const value = row[name];
		if (!part) return Number.isFinite(value) ? value : null;
		if (!validZone(value)) return null;
		return part === 'mid' ? value.top / 2 + value.bottom / 2 : value[part];
	}

	function ictHit(row, previous, event, bar) {
		if (!row) return false;
		// 현재 봉에서 소멸·교체된 선과 구역도 관통을 잡고, 새로 확정된 것은 다음 봉부터 접촉을 본다.
		if (ICT_ZONES.includes(event)) {
			const zone = previous?.[event];
			return validZone(zone) && bar.low <= zone.top && bar.high >= zone.bottom;
		}
		switch (event) {
			case 'liqHigh':
			case 'liqLow': {
				const level = previous?.[event];
				return Number.isFinite(level) && bar.low <= level && bar.high >= level;
			}
			case 'bosUp': return row.bos === 1;
			case 'bosDown': return row.bos === -1;
			case 'chochUp': return row.choch === 1;
			case 'chochDown': return row.choch === -1;
			case 'sweepUp': return row.sweep === 1;
			case 'sweepDown': return row.sweep === -1;
			case 'premium': return Number.isFinite(row.eq) && bar.close > row.eq;
			case 'discount': return Number.isFinite(row.eq) && bar.close < row.eq;
			default: return false;
		}
	}

	/**
	 * 봉 묶음 하나에 대한 계산기. 같은 지표·입력값은 한 번만 계산한다.
	 * context: 지표 계산에 넘기는 값 { tzOffset, symbol, interval, info }
	 */
	function evaluator(bars, context = {}) {
		const source = IND.source(bars);
		const outputs = new Map();
		const signals = new Map();
		const n = bars.length;
		const timelines = new Map();
		const closedBefore = context?.planClosedBefore ?? context?.closedBefore;
		// 차트용 calc는 마지막 레인지를 과거 봉에도 그린다. 비교·이벤트·주문 좌표는 봉별 확정값만 공유한다.
		const ictTimeline = params => {
			const normalized = ictParams(params);
			const key = JSON.stringify(normalized);
			if (!timelines.has(key)) {
				let rows = [];
				try {
					const result = IND.ictTimeline(bars, normalized);
					if (Array.isArray(result) && result.length === n) rows = result;
				}
				catch {
					// 계산 실패 시 차트용 값으로 대체하면 미래를 참조하게 된다.
				}
				if (Number.isFinite(closedBefore)) rows = rows.map((row, i) => bars[i].time < closedBefore ? row : null);
				timelines.set(key, rows);
			}
			return timelines.get(key);
		};

		const output = (type, params) => {
			const key = `${ type }|${ JSON.stringify(params) }`;
			if (!outputs.has(key)) {
				const def = IND.byId.get(type);
				let out = null;
				try {
					out = def.calc(source, params, context);
				}
				catch {
					// 계산할 수 없는 지표는 값이 없는 것으로 본다.
				}
				outputs.set(key, out);
			}
			return outputs.get(key);
		};

		/** 피연산자의 봉마다 값. 값이 없으면 null. */
		const values = (operand) => {
			if (operand.kind === 'value') return new Array(n).fill(operand.value);
			if (operand.kind === 'price') return source[FIELD_KEYS[operand.field]];
			if (operand.type === 'ict') {
				const rows = ictTimeline(operand.params);
				return Array.from({ length: n }, (_, i) => ictLevel(rows[i], operand.plot));
			}
			const def = IND.byId.get(operand.type);
			const out = output(operand.type, operand.params);
			const raw = out?.[operand.plot];
			if (!raw) return new Array(n).fill(null);
			const plot = def.plots.find(item => item.k === operand.plot);
			const shift = typeof plot.shift === 'function' ? plot.shift(operand.params) : 0;
			// 오른쪽으로 민 선(선행 스팬)은 i번째 봉에 i - shift번째 값이 그려진다.
			return Array.from({ length: n }, (_, i) => {
				const value = raw[i - shift];
				return value === null || value === undefined || !Number.isFinite(value) ? null : value;
			});
		};

		/** 조건이 봉마다 맞는지. */
		const truth = (cond) => {
			const hits = new Array(n).fill(false);
			if (cond.kind === 'ict') {
				const rows = ictTimeline(cond.params);
				for (let i = 0; i < n; i++) hits[i] = ictHit(rows[i], rows[i - 1], cond.event, bars[i]);
				return hits;
			}
			if (cond.kind === 'signal') {
				const key = `${ cond.type }|${ JSON.stringify(cond.params) }|${ cond.signal }|${ cond.planAlertKinds ?? '' }`;
				if (!signals.has(key)) {
					try {
						const def = IND.byId.get(cond.type);
						const signal = def.signals.find(([id]) => id === cond.signal);
						const result = signal[2](output(cond.type, cond.params), source, cond.params, cond);
						if (!Array.isArray(result) || result.length !== n) throw new Error('신호 길이가 맞지 않습니다.');
						for (let i = 0; i < n; i++) hits[i] = result[i] === true;
					}
					catch {
						// 계산에 실패한 신호는 어느 봉에서도 맞지 않는 것으로 본다.
						hits.fill(false);
					}
					signals.set(key, hits);
				}
				return signals.get(key);
			}
			const kind = condKinds.get(cond.kind);
			if (kind) return kind.evaluate(cond, { output, hits });
			const left = values(cond.left);
			const right = values(cond.right);
			for (let i = 0; i < n; i++) {
				const [a, b] = [left[i], right[i]];
				if (a === null || b === null) continue;
				if (cond.op === 'gt') hits[i] = a > b;
				else if (cond.op === 'lt') hits[i] = a < b;
				else if (i > 0 && left[i - 1] !== null && right[i - 1] !== null) {
					hits[i] = cond.op === 'crossUp' ? left[i - 1] <= right[i - 1] && a > b : left[i - 1] >= right[i - 1] && a < b;
				}
			}
			return hits;
		};

		/** 조건 목록이 모두(all) 또는 하나라도(any) 맞는 봉. */
		const combine = (conds, mode = 'all') => {
			const result = new Array(n).fill(conds.length > 0 && mode === 'all');
			for (const cond of conds) {
				const hits = truth(cond);
				for (let i = 0; i < n; i++) result[i] = mode === 'all' ? result[i] && hits[i] : result[i] || hits[i];
			}
			return result;
		};

		const detail = (cond, i) => {
			if (cond.kind !== 'signal') return;
			const describe = IND.byId.get(cond.type)?.signalDetail;
			return describe?.(output(cond.type, cond.params), cond.signal, i, cond, context);
		};
		return { values, truth, combine, detail, ictTimeline };
	}

	// ---------- 마감 신호와 모의 체결 ----------

	const validPrice = value => Number.isFinite(value) && value > 0;
	function direction({ side = 'long' }) {
		return side === 'short' ? -1 : side === 'long' ? 1 : 0;
	}

	// null은 시가·퍼센트 전용이다. 지정한 좌표가 비었거나 방향이 틀리면 진입을 막는다.
	function validLevel(price, key, fallback) {
		return price === null ? key === undefined || key === fallback : validPrice(price);
	}

	function validPlan({ entryPrice, stopPrice, targetPrice }, strategy, levels) {
		const dir = direction(strategy);
		if (!dir || (strategy.ictLevels != null && !levels)) return false;
		if (!validLevel(entryPrice, levels?.entry, 'open') || !validLevel(stopPrice, levels?.stop, 'percent')
			|| !validLevel(targetPrice, levels?.target, 'percent')) return false;
		if (stopPrice !== null && targetPrice !== null && dir * (targetPrice - stopPrice) <= 0) return false;
		return entryPrice === null || ((stopPrice === null || dir * (entryPrice - stopPrice) > 0)
			&& (targetPrice === null || dir * (targetPrice - entryPrice) > 0));
	}

	// 한 묶음에서 조건과 ICT 타임라인을 한 번 계산하고 필요한 봉의 계획만 꺼낸다.
	function preparePlans(bars, strategy, context) {
		const run = evaluator(bars, context);
		const entry = run.combine(strategy.entry, 'all');
		const exit = run.combine(strategy.exit ?? [], 'any');
		const levels = cleanIctLevels(strategy.ictLevels);
		const rows = levels && (levels.entry !== 'open' || levels.stop !== 'percent' || levels.target !== 'percent')
			? run.ictTimeline(levels.params) : null;
		const at = i => {
			const row = rows?.[i];
			const plan = {
				time: bars[i].time, entry: !!entry[i], exit: !!exit[i],
				entryPrice: ictLevel(row, levels?.entry),
				stopPrice: ictLevel(row, levels?.stop),
				targetPrice: ictLevel(row, levels?.target),
			};
			if (!validPlan(plan, strategy, levels)) plan.entry = false;
			return plan;
		};
		return { entry, exit, at };
	}

	/** 시간순으로 마감된 마지막 봉의 신호. 다음 시가를 미리 참조하지 않는다. */
	function planAtClose(bars, strategy, context = {}) {
		if (!bars.length) return null;
		return preparePlans(bars, strategy, context).at(bars.length - 1);
	}

	/** 호출자는 신호 직후 한 봉만 전달하고, 미체결 계획도 그 봉에서 폐기한다. */
	function resolveEntry(plan, bar, strategy) {
		if (plan?.entry !== true) return null;
		const levels = cleanIctLevels(strategy.ictLevels);
		if (!validPlan(plan, strategy, levels)) return null;
		return fillEntry(plan, bar, strategy);
	}

	function fillEntry(plan, bar, strategy) {
		if (!plan.entry || !Number.isFinite(plan.time) || !Number.isFinite(bar.time)
			|| bar.time <= plan.time || !validPrice(bar.open)) return null;
		const dir = direction(strategy);
		const planned = plan.entryPrice ?? bar.open;
		let price = bar.open;
		if (plan.entryPrice !== null) {
			if (!(dir > 0 ? bar.low <= planned : bar.high >= planned)) return null;
			price = dir > 0 ? Math.min(bar.open, planned) : Math.max(bar.open, planned);
		}
		// 갭으로 개선된 체결가가 손절을 넘으면 무효. 익절은 원래 지정가 너머여야 한다.
		if (plan.stopPrice !== null && dir * (price - plan.stopPrice) <= 0) return null;
		if (plan.targetPrice !== null && dir * (plan.targetPrice - planned) <= 0) return null;
		const stop = plan.stopPrice ?? (strategy.stopLoss > 0 ? price * (1 - dir * strategy.stopLoss / 100) : null);
		const target = plan.targetPrice ?? (strategy.takeProfit > 0 ? price * (1 + dir * strategy.takeProfit / 100) : null);
		return { time: bar.time, price, stop, target };
	}

	function resolveProtection(position, bar, strategy) {
		const dir = direction(strategy);
		if (!position || !dir || bar.time < position.time || !validPrice(bar.open)) return null;
		const { stop, target } = position;
		if (stop !== null && (dir > 0 ? bar.low <= stop : bar.high >= stop)) {
			return { price: dir > 0 ? Math.min(bar.open, stop) : Math.max(bar.open, stop), reason: '손절' };
		}
		// 장중 지정가 체결 전의 고가·저가는 순서를 알 수 없으므로 종가로 확인된 익절만 인정한다.
		const intrabar = position.time === bar.time && position.price !== bar.open;
		const best = intrabar ? bar.close : dir > 0 ? bar.high : bar.low;
		if (target !== null && dir * (best - target) >= 0) {
			return { price: intrabar ? target : dir > 0 ? Math.max(bar.open, target) : Math.min(bar.open, target), reason: '익절' };
		}
		return null;
	}

	// ---------- 백테스트 ----------

	/**
	 * strategy: { side: 'long'|'short', entry: [cond], exit: [cond], stopLoss: %, takeProfit: %, fee: % (한 번 거래할 때) }
	 * 진입 조건이 모두 맞은 봉이 마감되면 다음 한 봉에서 시가 또는 ICT 지정가로 진입한다.
	 * 청산 조건 중 하나가 맞으면 다음 봉 시가에 나온다. ICT 좌표는 진입 신호 봉에서 고정한다.
	 * 손절·익절은 봉 안에서 그 가격에 닿으면 그 가격에 나온다(한 봉에서 둘 다 닿으면 손절로 본다).
	 * 수익은 매번 자산 전체로 들어간다고 보고 복리로 쌓는다.
	 */
	function backtest(bars, strategy, context = {}) {
		const n = bars.length;
		const plans = preparePlans(bars, strategy, context);
		const dir = direction(strategy);
		const fee = (strategy.fee ?? 0) / 100;
		const trades = [];
		const equity = new Array(n).fill(1);
		let cash = 1;
		let position = null;
		let entryIndex;
		const entryInfo = () => ({ index: entryIndex, time: position.time, price: position.price });

		const close = (i, price, reason) => {
			const change = dir * (price - position.price) / position.price;
			const ret = (1 + change) * (1 - fee) * (1 - fee) - 1;
			cash *= 1 + ret;
			trades.push({ ...entryInfo(), exitIndex: i, exitTime: bars[i].time, exitPrice: price, reason, ret });
			position = null;
		};

		for (let i = 0; i < n; i++) {
			const bar = bars[i];
			// 직전 봉 신호만 실행한다. 미체결 지정가는 이월하지 않는다.
			if (i > 0) {
				if (position && plans.exit[i - 1]) close(i, bar.open, '청산 조건');
				if (!position && plans.entry[i - 1]) {
					position = fillEntry(plans.at(i - 1), bar, strategy);
					if (position) entryIndex = i;
				}
			}
			if (position) {
				const hit = resolveProtection(position, bar, strategy);
				if (hit) close(i, hit.price, hit.reason);
			}
			equity[i] = position ? cash * (1 + dir * (bar.close - position.price) / position.price) * (1 - fee) : cash;
		}
		const open = position ? { ...entryInfo(), mark: bars[n - 1].close, ret: dir * (bars[n - 1].close - position.price) / position.price } : null;

		let peak = 1;
		let drawdown = 0;
		for (const value of equity) {
			peak = Math.max(peak, value);
			drawdown = Math.min(drawdown, value / peak - 1);
		}
		const wins = trades.filter(trade => trade.ret > 0);
		const losses = trades.filter(trade => trade.ret <= 0);
		const gain = wins.reduce((sum, trade) => sum + trade.ret, 0);
		const loss = -losses.reduce((sum, trade) => sum + trade.ret, 0);
		const held = trades.reduce((sum, trade) => sum + trade.exitIndex - trade.index, 0);
		return {
			trades,
			open,
			equity,
			total: equity[n - 1] - 1,
			buyHold: n > 1 ? dir * (bars[n - 1].close - bars[0].open) / bars[0].open : 0,
			winRate: trades.length ? wins.length / trades.length : 0,
			profitFactor: loss > 0 ? gain / loss : gain > 0 ? Infinity : 0,
			maxDrawdown: drawdown,
			avgWin: wins.length ? gain / wins.length : 0,
			avgLoss: losses.length ? -loss / losses.length : 0,
			avgBars: trades.length ? held / trades.length : 0,
			exposure: equity.length ? trades.reduce((sum, trade) => sum + trade.exitIndex - trade.index, 0) / n : 0,
		};
	}

	/** 전략을 정리한다. 진입 조건이 하나도 없으면 null. */
	function cleanStrategy(strategy) {
		if (!strategy || typeof strategy !== 'object') return null;
		const entry = (Array.isArray(strategy.entry) ? strategy.entry : []).map(cleanCond).filter(Boolean);
		if (entry.length === 0) return null;
		const ictLevels = cleanIctLevels(strategy.ictLevels);
		if (strategy.ictLevels != null && !ictLevels) return null;
		const percent = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0);
		return {
			name: typeof strategy.name === 'string' ? strategy.name.slice(0, 80) : '',
			side: strategy.side === 'short' ? 'short' : 'long',
			entry,
			...(ictLevels ? { ictLevels } : {}),
			exit: (Array.isArray(strategy.exit) ? strategy.exit : []).map(cleanCond).filter(Boolean),
			stopLoss: percent(strategy.stopLoss),
			takeProfit: percent(strategy.takeProfit),
			fee: Number.isFinite(Number(strategy.fee)) && Number(strategy.fee) >= 0 ? Number(strategy.fee) : 0.1,
		};
	}

	/** AI에게 보낼, 쓸 수 있는 지표 목록. */
	function catalogText() {
		return IND.defs.filter(def => usable(def) || def.signals?.length).map((def) => {
			const params = def.params.map(param => `${ param.k}=${ param.def }`).join(', ');
			const plots = usablePlots(def).map(plot => `${ plot.k }(${ plot.label })`).join(', ');
			const signals = def.signals?.map(([id, label]) => `${ id }(${ label })`).join(', ');
			return `- ${ def.id }: ${ def.short } ${ def.ko } | params: ${ params || '없음' } | plots: ${ plots || '없음' }${ signals ? ` | signals: ${ signals }` : '' }`;
		}).join('\n');
	}

	return {
		OPS, PRICE_FIELDS, condKinds, registerCondKind, quickPresets, registerQuickPreset,
		usable, usableDefs, usablePlots, signalDefs, defaultParams, cleanParams, cleanOperand, cleanCond, cleanStrategy, planAlertFor,
		operandText, describe, evaluator, planAtClose, resolveEntry, resolveProtection, backtest, catalogText,
	};
})();
