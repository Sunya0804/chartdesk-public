// 모의 장부의 평가 자산 기준. blocked는 신규 진입에만 적용한다.
window.ChartDeskSimLimits = (() => {
	'use strict';

	const positive = value => Number.isFinite(value) && value > 0;

	function validate(config) {
		if (!positive(config?.seed)) throw new Error('시작 자산은 0보다 큰 숫자로 입력하세요.');
		if (!positive(config.sizePct) || config.sizePct > 100)
			throw new Error('진입 비율은 0% 초과 100% 이하로 입력하세요.');
		if (!positive(config.dailyLossPct) || config.dailyLossPct >= 100)
			throw new Error('일일 손실 한도는 0% 초과 100% 미만으로 입력하세요.');
		if (!positive(config.drawdownPct) || config.drawdownPct >= 100)
			throw new Error('고점 대비 낙폭 한도는 0% 초과 100% 미만으로 입력하세요.');
	}

	function budget(equity, config) {
		validate(config);
		return positive(equity) ? equity * (config.sizePct / 100) : 0;
	}

	function koreanDay(seconds) {
		if (!Number.isFinite(seconds)) return '';
		const date = new Date((seconds + 9 * 3600) * 1000);
		return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
	}

	function loss(base, equity, limit) {
		const pct = Math.max(0, (base - equity) / base * 100);
		const threshold = base * ((100 - limit) / 100);
		// 손실률은 그대로 두고, 실현액 계산에서 생기는 경계 금액의 몇 ULP만 허용한다.
		const tolerance = 2 * Number.EPSILON * threshold;
		const reached = equity < base && (pct >= limit || equity - threshold <= tolerance);
		return { pct, reached };
	}

	function step(previous, equity, utcSeconds, config) {
		validate(config);
		const day = koreanDay(utcSeconds);
		const peakBefore = previous?.peak ?? config.seed;
		const startBefore = previous?.dayStart ?? config.seed;
		const validDay = day && (!previous?.day || day >= previous.day);
		if (!validDay || !Number.isFinite(equity)) {
			// 누락된 표본으로 고점이나 새 날짜의 기준 자산을 바꾸지 않는다.
			return {
				peak: peakBefore, equity: previous?.equity ?? 0, day: previous?.day || day,
				dayStart: startBefore, drawdownPct: previous?.drawdownPct ?? 0,
				dailyLossPct: previous?.dailyLossPct ?? 0, tripped: previous?.tripped ?? false,
				blocked: true, reason: validDay ? '평가 자산 확인 불가' : '평가 시각 확인 불가',
			};
		}

		const peak = Math.max(peakBefore, equity);
		const newDay = previous?.day && previous.day !== day;
		const dayStart = newDay && equity > 0 ? equity : startBefore;
		const drawdown = loss(peak, Math.max(0, equity), config.drawdownPct);
		const daily = loss(dayStart, Math.max(0, equity), config.dailyLossPct);
		const tripped = drawdown.reached || previous?.tripped === true;
		// 같은 날에는 자산이 회복되어도 기존 차단 사유를 유지한다.
		const priorReason = previous?.day === day && previous.blocked ? previous.reason : '';
		const reason = equity <= 0 ? '평가 자산 소진'
			: tripped ? '고점 대비 낙폭 한도 도달'
			: daily.reached ? '일일 손실 한도 도달' : priorReason;
		return {
			peak, equity, day, dayStart, drawdownPct: drawdown.pct, dailyLossPct: daily.pct,
			tripped, blocked: Boolean(reason), reason,
		};
	}

	return { validate, step, budget };
})();
