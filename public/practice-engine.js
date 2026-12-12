// 호출자가 전달한 마지막 시세만 사용하는 메모리 전용 연습 계좌.
window.ChartDeskPracticeEngine = (() => {
	'use strict';

	const positive = value => Number.isFinite(value) && value > 0;
	const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
	const number = new Intl.NumberFormat('ko-KR', { maximumSignificantDigits: 12 });
	const fmt = value => number.format(value);
	const details = (qty, price) => `수량 ${ fmt(qty) } · 가격 ${ fmt(price) }`;

	function check(ok, message) {
		if (!ok) throw new Error(message);
	}

	function create(options) {
		const risk = window.ChartDeskSimLimits;
		check(record(options), '연습 계좌 설정을 입력하세요.');
		const config = { ...options };
		risk.validate(config);
		check(typeof config.futures === 'boolean', '선물 여부를 확인하세요.');
		check(Number.isInteger(config.leverage) && config.leverage >= 1 && config.leverage <= 125,
			'배율은 1~125 사이 정수로 입력하세요.');
		for (const [key, name] of [['fee', '수수료'], ['stop', '손절'], ['target', '익절']]) {
			check(Number.isFinite(config[key]) && config[key] >= 0 && config[key] < 100,
				`${ name } 비율은 0% 이상 100% 미만으로 입력하세요.`);
		}

		const account = new window.ChartDeskPaper.Account(config);
		const history = [];
		let price = null, time = null, nextId = 1;
		let limits = { blocked: false, reason: '', dailyLossPct: 0, drawdownPct: 0 };

		function log(text) {
			history.unshift({ time, text });
			if (history.length > 100) history.pop();
		}

		function remove(order, reason) {
			account.cancel(order.id);
			log(`지정가 취소 · ${ reason } · ${ details(order.qty, order.price) }`);
		}

		function updateLimits() {
			// 급변으로 청산가를 건너뛰어도 격리 포지션의 손실은 증거금까지다.
			const equity = Math.max(account.cash, account.equity(price));
			const previous = limits;
			limits = risk.step(previous, equity, Math.floor(time / 1000), config);
			if (limits.reason !== previous.reason)
				log(limits.blocked ? `신규 진입 차단 · ${ limits.reason }` : '신규 진입 차단 해제');
			const [order] = account.orders;
			if (limits.blocked && order && !order.reduce) remove(order, limits.reason);
		}

		// 수수료를 포함하여 감당할 수 있는 증거금과 현재 평가금 기준 한도를 모두 적용한다.
		function entryQty(at, pct) {
			const equity = account.equity(price);
			const margin = Math.min(equity * (pct / 100), risk.budget(equity, config),
				account.available() / (1 + account.leverage * account.fee));
			return margin * account.leverage / at;
		}

		function preview(input) {
			check(record(input), '주문 내용을 확인하세요.');
			const { side, pct, limit } = input;
			check(side === 1 || side === -1, '주문 방향을 확인하세요.');
			check(positive(pct) && pct <= 100, '주문 비율은 0% 초과 100% 이하로 입력하세요.');
			check(limit === null || positive(limit), '지정가는 0보다 큰 숫자로 입력하세요.');
			check(price !== null, '시세를 먼저 받아 주세요.');
			const immediate = limit === null || (side > 0 ? limit >= price : limit <= price);
			const at = immediate ? price : limit;
			const p = account.position;
			const reduce = Boolean(p && p.side !== side);
			if (!reduce) {
				check(pct <= config.sizePct, `진입 비율 ${ pct }%가 1회 주문 한도 ${ config.sizePct }%를 초과합니다.`);
				check(!limits.blocked, `신규 진입 차단 · ${ limits.reason }`);
			}
			check(!account.orders.length || (reduce && immediate), '대기 중인 지정가 주문을 먼저 취소하세요.');
			const qty = reduce ? p.qty * (pct / 100) : entryQty(at, pct);
			if (reduce) check(p.qty - qty < p.qty, '축소 수량이 너무 작습니다.');
			else check(positive(qty), '주문 가능한 금액이 부족하거나 수량이 유효하지 않습니다.');
			const reserve = reduce ? 0 : account.size(side, { mode: 'qty', value: qty }, at).reserve;
			const fee = qty * at * account.fee;
			check(positive(qty) && Number.isFinite(fee) && (reduce || positive(reserve)),
				'주문 금액과 수량을 확인하세요.');
			return { qty, price: at, fee, reserve, reduce, immediate };
		}

		function enter(side, qty, how) {
			const before = account.position?.qty ?? 0;
			const cash = account.cash;
			account.fill(side, qty, price, time, how);
			// 전액 사용 후 연산 오차만 남은 경우 저가 종목의 추가 주문을 막는다.
			if (Math.abs(account.cash) <= 4 * Number.EPSILON * cash) account.cash = 0;
			const filled = account.position.qty - before;
			log(`${ how } ${ account.sideName(side) } 체결 · ${ details(filled, price) } · 수수료 ${ fmt(filled * price * account.fee) }`);
			account.fills.length = 0;
			updateLimits();
		}

		// 자동 청산과 수동 축소 모두 실제 체결 손익을 기록하고 남은 주문을 맞춘다.
		function afterClose(order) {
			const trade = account.trades.pop();
			account.fills.length = 0;
			const { reason, qty, exit, pnl } = trade;
			log(`${ reason } · ${ details(qty, exit) } · 순손익 ${ pnl > 0 ? '+' : '' }${ fmt(pnl) }`);
			if (order) {
				if (!order.reduce || !account.position) remove(order, '보유 포지션 변경');
				else if (order.qty > account.position.qty) {
					order.qty = account.position.qty;
					log(`축소 지정가 조정 · ${ details(order.qty, order.price) }`);
				}
			}
			updateLimits();
		}

		function reduceBy(qty, reason) {
			const [order] = account.orders;
			const p = account.position;
			// 반대 방향으로 다시 열 수 있는 fill 경로를 사용하지 않는다.
			account.closeQty(Math.min(qty, p.qty), price, time, reason);
			// 리플레이는 99.99% 이상을 전량으로 간주한다. 실제 남은 잔고는 보존한다.
			if (!account.position && p.qty > 0 && p.margin > 0) {
				account.position = p;
				if (order?.reduce && !account.orders.length) account.orders.push(order);
			}
			afterClose(order);
		}

		function place(input) {
			const request = { ...input };
			const order = preview(request);
			const { side, limit } = request;
			if (!order.immediate) {
				const { qty, price, reserve, reduce } = order;
				account.orders.push({ id: nextId++, side, price, qty, reserve, reduce, time });
				log(`지정가 ${ reduce ? '축소' : account.sideName(side) } 대기 · ${ details(qty, price) }`);
				return;
			}
			const how = limit === null ? '시장가' : '지정가 즉시';
			if (order.reduce) reduceBy(order.qty, `${ how } 축소`);
			else enter(side, order.qty, how);
		}

		function tick(last, nowMs) {
			check(positive(last) && Number.isFinite(last * 2), '시세는 유효한 양수로 입력하세요.');
			check(Number.isSafeInteger(nowMs) && nowMs > 0 && nowMs < 253402128000000,
				'시세 시각은 유효한 밀리초로 입력하세요.');
			if (nowMs <= time) return;
			check(Number.isFinite(account.equity(last)), '평가 금액을 계산할 수 없습니다.');
			price = last;
			time = nowMs;
			updateLimits();
			const [order] = account.orders;
			// onBar는 지정가를 먼저 처리한다. 여기서는 기존 포지션의 보호 주문이 우선이다.
			if (account.checkExits({ open: price, high: price, low: price, close: price, time })) {
				afterClose(order);
				return;
			}
			if (!order || (order.side > 0 ? price > order.price : price < order.price)) return;
			account.cancel(order.id);
			if (order.reduce) {
				if (!account.position || account.position.side === order.side) remove(order, '축소할 포지션 없음');
				else reduceBy(order.qty, '지정가 축소');
				return;
			}
			// 예약금을 풀고 체결가에서 다시 한도를 확인한다. 수량은 최초 주문 이내로 제한한다.
			const qty = Math.min(order.qty, entryQty(price, config.sizePct));
			if (qty > 1e-12) enter(order.side, qty, '지정가');
			else remove(order, '주문 가능 금액 부족');
		}

		function close(fraction) {
			check(positive(fraction) && fraction <= 1, '청산 비율은 0 초과 1 이하로 입력하세요.');
			check(account.position, '정리할 포지션이 없습니다.');
			const qty = account.position.qty * fraction;
			check(positive(qty) && account.position.qty - qty < account.position.qty, '청산 수량이 너무 작습니다.');
			reduceBy(qty, fraction === 1 ? '전량 청산' : '부분 청산');
		}

		function cancel(id) {
			const order = account.orders.find(item => item.id === id);
			check(order, '취소할 지정가 주문이 없습니다.');
			remove(order, '사용자 요청');
		}

		function snapshot() {
			return {
				price, equity: account.equity(price), available: account.available(), unrealized: account.unrealized(price),
				position: account.position && { ...account.position },
				orders: account.orders.map(order => ({ ...order })),
				limits: { ...limits }, history: history.map(event => ({ ...event })),
			};
		}

		return { tick, preview, place, cancel, close, snapshot };
	}

	return { create };
})();
