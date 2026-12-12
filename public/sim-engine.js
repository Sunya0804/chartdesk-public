// 마감 봉 전용 모의 장부. 시각은 차트 기준으로 보관하고 한도 계산에만 UTC를 쓴다.
window.ChartDeskSimEngine = (() => {
	'use strict';

	const positive = value => Number.isFinite(value) && value > 0;
	const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
	const label = value => typeof value === 'string' && value.trim().length > 0;
	// 한도 모듈에서 날짜를 YYYY-MM-DD로 비교할 수 있는 범위 (시차 여유 포함).
	const validTime = time => Number.isSafeInteger(time) && time >= -62135424000 && time < 253402128000;
	const koreanDay = utc => new Date((utc + 9 * 3600) * 1000).toISOString().slice(0, 10);
	const direction = strategy => strategy.side === 'short' ? -1 : 1;
	const afterFee = strategy => 1 - strategy.fee / 100;
	// 기록에만 유효 자릿수를 적용해 작은 가격도 0으로 표시되지 않게 한다.
	const eventPrice = new Intl.NumberFormat('ko-KR', { maximumSignificantDigits: 15 });

	function check(ok, message = '모의 장부 데이터가 올바르지 않습니다.') {
		if (!ok) throw new Error(message);
	}

	// JSON.stringify가 무한대·NaN을 null(기본 주문 좌표)로 바꾸기 전에 거부한다.
	function copy(value) {
		return JSON.parse(JSON.stringify(value, (key, item) => {
			check(item === null || ['boolean', 'string', 'object'].includes(typeof item) || Number.isFinite(item));
			return item;
		}));
	}

	// 기본값 추가는 허용하되, 정리 중 조건 삭제·좌표 교체·숫자 강제 변환은 허용하지 않는다.
	function preserved(input, result) {
		if (input === result) return true;
		if (Array.isArray(input)) return Array.isArray(result) && input.length === result.length &&
			input.every((item, i) => preserved(item, result[i]));
		return record(input) && record(result) && Object.keys(input).every(key =>
			Object.hasOwn(result, key) && preserved(input[key], result[key]));
	}

	function prepareStrategy(input) {
		const strategy = window.ChartDeskRules.cleanStrategy(input);
		check(strategy && preserved(input, strategy), '손상되거나 적용할 수 없는 전략 조건이 있습니다.');
		const levels = strategy.ictLevels;
		const stopPct = !levels || levels.stop === 'percent';
		const targetPct = !levels || levels.target === 'percent';
		check(strategy.side === 'long' ? !stopPct || strategy.stopLoss < 100 : !targetPct || strategy.takeProfit < 100,
			'손절·익절 가격이 0 이하가 됩니다.');
		for (const condition of [...strategy.entry, ...strategy.exit]) {
			for (const operand of [condition.left, condition.right]) {
				if (operand?.kind === 'price') check(window.ChartDeskRules.PRICE_FIELDS.some(([field]) => field === operand.field));
			}
		}
		check(strategy.fee < 100 && afterFee(strategy) > 0, '수수료는 0 이상 100% 미만이어야 합니다.');
		return strategy;
	}

	function checkBars(bars) {
		check(Array.isArray(bars) && bars.length, '마감 봉이 없습니다.');
		let previous = -Infinity;
		for (const bar of bars) {
			check(validTime(bar?.time) && bar.time > previous, '마감 봉 시각이 잘못되었거나 중복·역전되었습니다.');
			const { open, high, low, close, volume = 0 } = bar;
			check([open, high, low, close].every(positive) && low <= Math.min(open, close) &&
				high >= Math.max(open, close) && Number.isFinite(high + low + close) &&
				Number.isFinite(volume) && volume >= 0, '마감 봉 가격 또는 거래량이 올바르지 않습니다.');
			previous = bar.time;
		}
		return previous;
	}

	function checkPlan(plan, time, strategy) {
		check(plan?.time === time && typeof plan.entry === 'boolean' && typeof plan.exit === 'boolean',
			'마감 신호의 시각 또는 조건이 올바르지 않습니다.');
		for (const [key, fallback] of [['entry', 'open'], ['stop', 'percent'], ['target', 'percent']]) {
			const price = plan[key + 'Price'];
			check(price === null || Number.isFinite(price));
			if (plan.entry) {
				const level = strategy.ictLevels?.[key] ?? fallback;
				check(level === fallback ? price === null : positive(price), '모의 진입에 필요한 좌표가 올바르지 않습니다.');
			}
		}
		if (plan.entry) {
			const prices = [plan.stopPrice, plan.entryPrice, plan.targetPrice].filter(price => price !== null);
			for (let i = 1; i < prices.length; i++) {
				check(direction(strategy) * (prices[i] - prices[i - 1]) > 0, '모의 진입 좌표 방향이 일치하지 않습니다.');
			}
		}
	}

	function budget(capital, config) {
		const amount = window.ChartDeskSimLimits.budget(capital, config);
		check(positive(amount) && amount <= capital && capital - amount < capital, '모의 진입 금액이 올바르지 않습니다.');
		return amount;
	}

	// 투자하지 않은 현금은 그대로 두고, 진입분에만 백테스트와 같은 수익 배수를 적용한다.
	function valueAt(state, price, closing) {
		const { cash, position, strategy } = state;
		if (!position) return cash;
		const change = direction(strategy) * (price - position.price) / position.price;
		let factor = (1 + change) * afterFee(strategy);
		if (closing) factor *= afterFee(strategy);
		const value = cash + position.amount * factor;
		check(Number.isFinite(value), '모의 평가금 계산 범위를 벗어났습니다.');
		return value;
	}

	function checkPosition(state) {
		const { position: p, cash, config, strategy, lastTime } = state;
		check(validTime(p.time) && p.time <= lastTime && positive(p.price) && positive(p.mark));
		check(positive(p.capital) && p.amount === budget(p.capital, config) && cash === p.capital - p.amount);
		check(positive(p.qty) && p.qty === p.amount * afterFee(strategy) / p.price);
		for (const [key, rate, sign] of [['stop', strategy.stopLoss, -1], ['target', strategy.takeProfit, 1]]) {
			const dir = direction(strategy) * sign;
			if (strategy.ictLevels && strategy.ictLevels[key] !== 'percent') {
				check(positive(p[key]) && dir * (p[key] - p.price) > 0);
			}
			else {
				check(p[key] === (rate > 0 ? p.price * (1 + dir * rate / 100) : null));
				check(p[key] === null || (positive(p[key]) && dir * (p[key] - p.price) > 0));
			}
		}
	}

	function checkRisk(state) {
		const { risk, config, equity, lastTime, tzOffset } = state;
		check(risk?.day === koreanDay(lastTime - tzOffset) && risk.equity === equity &&
			risk.peak >= Math.max(config.seed, equity) && positive(risk.peak * 100) &&
			positive(risk.dayStart) && positive(risk.dayStart / 100) && risk.dayStart <= risk.peak);
		check(typeof risk.blocked === 'boolean' && typeof risk.tripped === 'boolean' &&
			typeof risk.reason === 'string' && risk.blocked === Boolean(risk.reason) &&
			Number.isFinite(risk.drawdownPct) && Number.isFinite(risk.dailyLossPct));
	}

	function checkState(state) {
		const { strategy, config, symbol, interval, tzOffset, lastTime, cash, equity, position, pending, events, tradeCount } = state;
		window.ChartDeskSimLimits.validate(config);
		budget(config.seed, config);
		check(preserved(prepareStrategy(strategy), strategy), '저장된 모의 전략이 올바르지 않습니다.');
		check(label(symbol) && label(interval) && Number.isInteger(tzOffset) && Math.abs(tzOffset) <= 86400 && validTime(lastTime));
		check(Number.isSafeInteger(tradeCount) && tradeCount >= 0 && Number.isFinite(cash) && Number.isFinite(equity));
		if (position !== null) checkPosition(state);
		check(equity === valueAt(state, position?.mark, false));
		if (pending !== null) checkPlan(pending, lastTime, strategy);
		checkRisk(state);
		// 같은 표본에서 다시 산출한 값과 대조해 차단 플래그나 손실률만 바꾼 저장본을 거른다.
		check(preserved(window.ChartDeskSimLimits.step(state.risk, equity, lastTime - tzOffset, config), state.risk),
			'모의 손실 한도 상태가 일치하지 않습니다.');
		if (tradeCount === 0) check((position ? position.capital : cash) === config.seed);
		if (pending === null) check(position === null && tradeCount === 0 && state.risk.peak === config.seed && !state.risk.blocked);
		check(Array.isArray(events) && events.length <= 100);
		let previous = -Infinity;
		for (const event of events) {
			check(validTime(event.time) && event.time >= previous && event.time <= lastTime && label(event.text));
			previous = event.time;
		}
	}

	function validate(state) {
		try {
			checkState(copy(state));
			return true;
		}
		catch {
			return false;
		}
	}

	function log(state, text) {
		state.events.push({ time: state.lastTime, text });
		if (state.events.length > 100) state.events.shift();
	}

	function create({ strategy, config, symbol, interval, tzOffset }, closedBars, context = {}) {
		const lastTime = checkBars(closedBars);
		config = copy(config);
		window.ChartDeskSimLimits.validate(config);
		const state = {
			strategy: prepareStrategy(copy(strategy)), config, symbol, interval, tzOffset, lastTime,
			cash: config.seed, equity: config.seed, position: null, pending: null, events: [], tradeCount: 0,
			risk: window.ChartDeskSimLimits.step(null, config.seed, lastTime - tzOffset, config),
		};
		log(state, '모의 실행 시작');
		checkState(state);
		return state;
	}

	function close(state, price, reason) {
		check(positive(price) && label(reason), '모의 청산 결과가 올바르지 않습니다.');
		state.cash = valueAt(state, price, true);
		state.position = null;
		state.tradeCount++;
		log(state, `모의 청산 · ${ reason } · ${ eventPrice.format(price) }`);
	}

	function updateRisk(state) {
		const { risk, equity, lastTime, tzOffset, config } = state;
		state.risk = window.ChartDeskSimLimits.step(risk, equity, lastTime - tzOffset, config);
		checkRisk(state);
		if (state.risk.blocked !== risk.blocked) {
			log(state, state.risk.blocked ? '손실 한도 도달 · 신규 진입 중단' : '신규 진입 재개');
		}
	}

	function settle(state, bar) {
		const { pending, strategy, config } = state;
		const rules = window.ChartDeskRules;
		// 전일 최종 평가금으로 새 날을 열어 첫 봉 손익도 일일 한도에 포함한다.
		if (state.risk.day !== koreanDay(bar.time - state.tzOffset)) updateRisk(state);
		if (state.position && pending?.exit) {
			close(state, bar.open, '청산 조건');
			// 같은 시가에 다시 진입하기 전에 왕복 수수료를 반영한 확정 잔액으로 한도를 확인한다.
			state.equity = state.cash;
			updateRisk(state);
		}
		if (!state.position && pending?.entry && (state.risk.blocked || state.cash <= 0)) {
			log(state, '모의 신규 진입 차단 · ' + (state.risk.reason || '평가 자산 소진'));
		}
		else if (!state.position && pending?.entry) {
			const fill = rules.resolveEntry(pending, bar, strategy);
			if (fill === null) log(state, '모의 진입 미체결');
			else {
				check(fill.time === bar.time && fill.price >= bar.low && fill.price <= bar.high);
				const capital = state.cash;
				const amount = budget(capital, config);
				const qty = amount * afterFee(strategy) / fill.price;
				state.cash -= amount;
				state.position = { ...fill, capital, amount, qty, mark: bar.close };
				checkPosition(state);
				log(state, `모의 ${ strategy.side === 'short' ? '숏' : '롱' } 진입 · ${ eventPrice.format(fill.price) }`);
			}
		}
		if (state.position) {
			state.position.mark = bar.close;
			const hit = rules.resolveProtection(state.position, bar, strategy);
			if (hit !== null) close(state, hit.price, hit.reason);
		}
		state.equity = valueAt(state, bar.close, false);
		updateRisk(state);
	}

	function advance(previous, closedBars, context = {}) {
		const state = copy(previous);
		checkState(state);
		checkBars(closedBars);
		const index = closedBars.findIndex(bar => bar.time === state.lastTime);
		check(index >= 0, '이전 기준 마감 봉이 없습니다. 봉 이력을 확인하세요.');
		const { symbol, interval, tzOffset, strategy } = state;
		const options = { ...context, symbol, interval, tzOffset };
		const replayWindow = Object.hasOwn(options, 'replayWindow') ? options.replayWindow : closedBars.length;
		check(Number.isSafeInteger(replayWindow) && replayWindow > 0, 'replayWindow는 양의 안전한 정수여야 합니다.');
		for (let i = index + 1; i < closedBars.length; i++) {
			state.lastTime = closedBars[i].time;
			settle(state, closedBars[i]);
			// 복구용으로 앞에 보충한 이력도 각 마감 시점의 조회 범위까지만 사용한다.
			const start = Math.max(0, i + 1 - replayWindow);
			state.pending = copy(window.ChartDeskRules.planAtClose(closedBars.slice(start, i + 1), strategy, options));
			checkPlan(state.pending, state.lastTime, strategy);
		}
		checkState(state);
		return state;
	}

	return { create, advance, validate };
})();
