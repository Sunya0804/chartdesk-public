// 지표 정의와 계산. 모든 계산 결과는 봉 배열과 같은 길이의 배열이며, 값이 없는 자리는 null이다.
window.ChartDeskIndicators = (() => {
	'use strict';

	const UP = '#31bd65';
	const DOWN = '#eb4b6d';
	const UP_SOFT = 'rgba(49, 189, 101, 0.45)';
	const DOWN_SOFT = 'rgba(235, 75, 109, 0.45)';

	// ---------- 공통 계산 ----------

	const blank = length => new Array(length).fill(null);

	function firstValid(x) {
		let i = 0;
		while (i < x.length && x[i] === null) i++;
		return i;
	}

	function sma(x, n) {
		const out = blank(x.length);
		const start = firstValid(x);
		let sum = 0;
		for (let i = start; i < x.length; i++) {
			sum += x[i];
			if (i - start >= n) sum -= x[i - n];
			if (i - start >= n - 1) out[i] = sum / n;
		}
		return out;
	}

	/** 첫 값을 단순평균으로 잡는 지수 평활. k는 평활 계수. */
	function smooth(x, n, k) {
		const out = blank(x.length);
		const start = firstValid(x);
		if (x.length - start < n) return out;
		let value = 0;
		for (let i = start; i < start + n; i++) value += x[i];
		value /= n;
		out[start + n - 1] = value;
		for (let i = start + n; i < x.length; i++) {
			value = x[i] * k + value * (1 - k);
			out[i] = value;
		}
		return out;
	}

	const ema = (x, n) => smooth(x, n, 2 / (n + 1));
	/** 와일더 평활 (RSI, ATR, ADX에서 사용). */
	const rma = (x, n) => smooth(x, n, 1 / n);

	function wma(x, n) {
		const out = blank(x.length);
		const start = firstValid(x);
		const weight = n * (n + 1) / 2;
		for (let i = start + n - 1; i < x.length; i++) {
			let sum = 0;
			for (let j = 0; j < n; j++) sum += x[i - j] * (n - j);
			out[i] = sum / weight;
		}
		return out;
	}

	function stdev(x, n) {
		const out = blank(x.length);
		const start = firstValid(x);
		let sum = 0;
		let squares = 0;
		for (let i = start; i < x.length; i++) {
			sum += x[i];
			squares += x[i] * x[i];
			if (i - start >= n) {
				sum -= x[i - n];
				squares -= x[i - n] * x[i - n];
			}
			if (i - start >= n - 1) {
				const mean = sum / n;
				out[i] = Math.sqrt(Math.max(0, squares / n - mean * mean));
			}
		}
		return out;
	}

	function extreme(x, n, pick) {
		const out = blank(x.length);
		const start = firstValid(x);
		for (let i = start + n - 1; i < x.length; i++) {
			let value = x[i];
			for (let j = 1; j < n; j++) value = pick(value, x[i - j]);
			out[i] = value;
		}
		return out;
	}

	const highest = (x, n) => extreme(x, n, Math.max);
	const lowest = (x, n) => extreme(x, n, Math.min);

	/** 두 배열을 자리별로 합친다. 한쪽이라도 null이면 null. */
	function zip(a, b, fn) {
		return a.map((value, i) => (value === null || b[i] === null ? null : fn(value, b[i], i)));
	}

	const map = (a, fn) => a.map((value, i) => (value === null ? null : fn(value, i)));

	function trueRange(s) {
		return s.h.map((high, i) => (i === 0
			? high - s.l[0]
			: Math.max(high - s.l[i], Math.abs(high - s.c[i - 1]), Math.abs(s.l[i] - s.c[i - 1]))));
	}

	const atr = (s, n) => rma(trueRange(s), n);

	function rsi(x, n) {
		const gains = blank(x.length);
		const losses = blank(x.length);
		for (let i = firstValid(x) + 1; i < x.length; i++) {
			const change = x[i] - x[i - 1];
			gains[i] = Math.max(change, 0);
			losses[i] = Math.max(-change, 0);
		}
		return zip(rma(gains, n), rma(losses, n), (gain, loss) => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)));
	}

	/** 구간 내 위치를 0~100으로 환산한다. */
	function stochastic(value, high, low, n) {
		const top = highest(high, n);
		const bottom = lowest(low, n);
		return value.map((v, i) => {
			if (v === null || top[i] === null || bottom[i] === null) return null;
			return top[i] === bottom[i] ? 50 : (v - bottom[i]) / (top[i] - bottom[i]) * 100;
		});
	}

	const midpoint = (s, n) => zip(highest(s.h, n), lowest(s.l, n), (high, low) => (high + low) / 2);

	function parabolicSar(s, start, step, max) {
		const out = blank(s.n);
		if (s.n < 2) return out;
		let rising = true;
		let factor = start;
		let extremePoint = s.h[0];
		let sar = s.l[0];
		for (let i = 1; i < s.n; i++) {
			sar += factor * (extremePoint - sar);
			const before = i > 1 ? i - 2 : i - 1;
			if (rising) {
				sar = Math.min(sar, s.l[i - 1], s.l[before]);
				if (s.l[i] < sar) {
					rising = false;
					sar = extremePoint;
					extremePoint = s.l[i];
					factor = start;
				}
				else if (s.h[i] > extremePoint) {
					extremePoint = s.h[i];
					factor = Math.min(max, factor + step);
				}
			}
			else {
				sar = Math.max(sar, s.h[i - 1], s.h[before]);
				if (s.h[i] > sar) {
					rising = true;
					sar = extremePoint;
					extremePoint = s.h[i];
					factor = start;
				}
				else if (s.l[i] < extremePoint) {
					extremePoint = s.l[i];
					factor = Math.min(max, factor + step);
				}
			}
			out[i] = sar;
		}
		return out;
	}

	function supertrend(s, n, factor) {
		const range = atr(s, n);
		const line = blank(s.n);
		const colors = blank(s.n);
		let upper = null;
		let lower = null;
		let rising = true;
		for (let i = 0; i < s.n; i++) {
			if (range[i] === null) continue;
			const rawUpper = s.hl2[i] + factor * range[i];
			const rawLower = s.hl2[i] - factor * range[i];
			if (upper === null) {
				upper = rawUpper;
				lower = rawLower;
				rising = s.c[i] >= s.hl2[i];
			}
			else {
				upper = rawUpper < upper || s.c[i - 1] > upper ? rawUpper : upper;
				lower = rawLower > lower || s.c[i - 1] < lower ? rawLower : lower;
				if (rising && s.c[i] < lower) rising = false;
				else if (!rising && s.c[i] > upper) rising = true;
			}
			line[i] = rising ? lower : upper;
			colors[i] = rising ? UP : DOWN;
		}
		return { line, $colors: { line: colors } };
	}

	function directional(s, n) {
		const plus = [0];
		const minus = [0];
		for (let i = 1; i < s.n; i++) {
			const up = s.h[i] - s.h[i - 1];
			const down = s.l[i - 1] - s.l[i];
			plus.push(up > down && up > 0 ? up : 0);
			minus.push(down > up && down > 0 ? down : 0);
		}
		const range = atr(s, n);
		const plusDi = zip(rma(plus, n), range, (value, r) => (r === 0 ? 0 : 100 * value / r));
		const minusDi = zip(rma(minus, n), range, (value, r) => (r === 0 ? 0 : 100 * value / r));
		const dx = zip(plusDi, minusDi, (p, m) => (p + m === 0 ? 0 : 100 * Math.abs(p - m) / (p + m)));
		return { adx: rma(dx, n), plus: plusDi, minus: minusDi };
	}

	function moneyFlow(s, n) {
		const positive = blank(s.n);
		const negative = blank(s.n);
		for (let i = 1; i < s.n; i++) {
			const flow = s.hlc3[i] * s.v[i];
			positive[i] = s.hlc3[i] > s.hlc3[i - 1] ? flow : 0;
			negative[i] = s.hlc3[i] < s.hlc3[i - 1] ? flow : 0;
		}
		return zip(sma(positive, n), sma(negative, n), (pos, neg) => (neg === 0 ? 100 : 100 - 100 / (1 + pos / neg)));
	}

	function sessionVwap(s) {
		const out = blank(s.n);
		let day = null;
		let money = 0;
		let volume = 0;
		for (let i = 0; i < s.n; i++) {
			const today = Math.floor(s.t[i] / 86400);
			if (today !== day) {
				day = today;
				money = 0;
				volume = 0;
			}
			money += s.hlc3[i] * s.v[i];
			volume += s.v[i];
			out[i] = volume === 0 ? s.hlc3[i] : money / volume;
		}
		return out;
	}

	function cci(s, n) {
		const mean = sma(s.hlc3, n);
		return mean.map((average, i) => {
			if (average === null) return null;
			let deviation = 0;
			for (let j = 0; j < n; j++) deviation += Math.abs(s.hlc3[i - j] - average);
			deviation /= n;
			return deviation === 0 ? 0 : (s.hlc3[i] - average) / (0.015 * deviation);
		});
	}

	function obv(s) {
		let total = 0;
		return s.c.map((close, i) => {
			if (i > 0) total += close > s.c[i - 1] ? s.v[i] : close < s.c[i - 1] ? -s.v[i] : 0;
			return total;
		});
	}

	const shifted = (x, n, fn) => x.map((value, i) => (i < n ? null : fn(value, x[i - n])));

	// ---------- 지표 정의 ----------

	const length = (def, label = '기간') => ({ k: 'length', label, def, min: 1, step: 1 });
	const line = (k, label, color, extra) => ({ k, label, type: 'line', color, ...extra });
	const movingAverage = (id, short, name, ko, tags, def, calc) => ({
		id, short, name, ko, tags, cat: '추세', overlay: true, fmt: 'price',
		// 마지막 값을 오른쪽 가격 축에 선 색으로 표시한다.
		axisLabel: true,
		params: [length(def)],
		plots: [line('ma', short, '#f5a623')],
		calc: (s, p) => ({ ma: calc(s, p.length) }),
	});

	const defs = [
		movingAverage('sma', 'MA', 'Moving Average (Simple)', '단순 이동평균', 'sma 이평 이동평균선', 20, (s, n) => sma(s.c, n)),
		movingAverage('ema', 'EMA', 'Exponential Moving Average', '지수 이동평균', '이평 지수이평', 50, (s, n) => ema(s.c, n)),
		movingAverage('wma', 'WMA', 'Weighted Moving Average', '가중 이동평균', '이평 가중이평', 20, (s, n) => wma(s.c, n)),
		movingAverage('vwma', 'VWMA', 'Volume Weighted Moving Average', '거래량 가중 이동평균', '이평 거래량', 20,
			(s, n) => zip(sma(s.c.map((close, i) => close * s.v[i]), n), sma(s.v, n), (money, volume) => (volume === 0 ? null : money / volume))),
		movingAverage('hma', 'HMA', 'Hull Moving Average', '헐 이동평균', '이평 hull', 20, (s, n) => {
			const half = wma(s.c, Math.max(1, Math.floor(n / 2)));
			return wma(zip(half, wma(s.c, n), (fast, slow) => 2 * fast - slow), Math.max(1, Math.round(Math.sqrt(n))));
		}),
		{
			id: 'bb', short: 'BB', name: 'Bollinger Bands', ko: '볼린저 밴드', tags: 'bollinger 볼밴 밴드', cat: '변동성', overlay: true, fmt: 'price',
			params: [length(20), { k: 'mult', label: '승수', def: 2, min: 0.1, step: 0.1 }],
			plots: [line('upper', '상단', '#14b8a6'), line('basis', '중심', '#f5a623'), line('lower', '하단', '#14b8a6')],
			calc(s, p) {
				const basis = sma(s.c, p.length);
				const width = stdev(s.c, p.length);
				return {
					upper: zip(basis, width, (mean, sd) => mean + p.mult * sd),
					basis,
					lower: zip(basis, width, (mean, sd) => mean - p.mult * sd),
				};
			},
		},
		{
			id: 'vwap', short: 'VWAP', name: 'Volume Weighted Average Price', ko: '거래량 가중 평균가', tags: '브이왑 평균단가', cat: '거래량', overlay: true, fmt: 'price',
			params: [],
			plots: [line('vwap', 'VWAP', '#ec4899')],
			calc: s => ({ vwap: sessionVwap(s) }),
		},
		{
			id: 'ichimoku', short: '일목', name: 'Ichimoku Cloud', ko: '일목균형표', tags: 'ichimoku 구름 전환선 기준선 선행스팬 후행스팬', cat: '추세', overlay: true, fmt: 'price',
			params: [
				{ k: 'conversion', label: '전환선', def: 9, min: 1, step: 1 },
				{ k: 'base', label: '기준선', def: 26, min: 1, step: 1 },
				{ k: 'span', label: '선행스팬 B', def: 52, min: 1, step: 1 },
			],
			plots: [
				line('conversion', '전환', '#3b82f6'),
				line('base', '기준', '#ef4444'),
				line('spanA', '선행A', '#22c55e', { shift: p => p.base }),
				line('spanB', '선행B', '#f97316', { shift: p => p.base }),
				line('lagging', '후행', '#a855f7', { shift: p => -p.base }),
			],
			calc(s, p) {
				const conversion = midpoint(s, p.conversion);
				const base = midpoint(s, p.base);
				return {
					conversion,
					base,
					spanA: zip(conversion, base, (a, b) => (a + b) / 2),
					spanB: midpoint(s, p.span),
					lagging: s.c,
				};
			},
		},
		{
			id: 'psar', short: 'SAR', name: 'Parabolic SAR', ko: '파라볼릭 SAR', tags: 'parabolic 추세전환', cat: '추세', overlay: true, fmt: 'price',
			params: [
				{ k: 'start', label: '시작', def: 0.02, min: 0.001, step: 0.01 },
				{ k: 'step', label: '증가', def: 0.02, min: 0.001, step: 0.01 },
				{ k: 'max', label: '최대', def: 0.2, min: 0.01, step: 0.01 },
			],
			plots: [{ k: 'sar', label: 'SAR', type: 'dots', color: '#eab308' }],
			calc: (s, p) => ({ sar: parabolicSar(s, p.start, p.step, p.max) }),
		},
		{
			id: 'supertrend', short: '슈퍼트렌드', name: 'Supertrend', ko: '슈퍼트렌드', tags: 'super trend 추세', cat: '추세', overlay: true, fmt: 'price',
			params: [length(10, 'ATR 기간'), { k: 'factor', label: '승수', def: 3, min: 0.1, step: 0.1 }],
			plots: [line('line', '슈퍼트렌드', UP, { width: 2, fixedColor: true })],
			calc: (s, p) => supertrend(s, p.length, p.factor),
		},
		{
			id: 'donchian', short: 'DC', name: 'Donchian Channels', ko: '돈치안 채널', tags: 'donchian 채널 고가 저가', cat: '변동성', overlay: true, fmt: 'price',
			params: [length(20)],
			plots: [line('upper', '상단', '#06b6d4'), line('middle', '중심', '#f5a623'), line('lower', '하단', '#06b6d4')],
			calc(s, p) {
				const upper = highest(s.h, p.length);
				const lower = lowest(s.l, p.length);
				return { upper, middle: zip(upper, lower, (a, b) => (a + b) / 2), lower };
			},
		},
		{
			id: 'keltner', short: 'KC', name: 'Keltner Channels', ko: '켈트너 채널', tags: 'keltner 채널', cat: '변동성', overlay: true, fmt: 'price',
			params: [length(20), { k: 'mult', label: '승수', def: 2, min: 0.1, step: 0.1 }],
			plots: [line('upper', '상단', '#8b5cf6'), line('basis', '중심', '#f5a623'), line('lower', '하단', '#8b5cf6')],
			calc(s, p) {
				const basis = ema(s.c, p.length);
				const range = atr(s, p.length);
				return {
					upper: zip(basis, range, (mean, r) => mean + p.mult * r),
					basis,
					lower: zip(basis, range, (mean, r) => mean - p.mult * r),
				};
			},
		},
		{
			id: 'envelope', short: 'ENV', name: 'Envelope', ko: '엔벨로프', tags: 'envelope 이격', cat: '변동성', overlay: true, fmt: 'price',
			params: [length(20), { k: 'percent', label: '폭(%)', def: 5, min: 0.1, step: 0.1 }],
			plots: [line('upper', '상단', '#10b981'), line('basis', '중심', '#f5a623'), line('lower', '하단', '#10b981')],
			calc(s, p) {
				const basis = sma(s.c, p.length);
				return {
					upper: map(basis, mean => mean * (1 + p.percent / 100)),
					basis,
					lower: map(basis, mean => mean * (1 - p.percent / 100)),
				};
			},
		},
		{
			id: 'volume', short: '거래량', name: 'Volume', ko: '거래량', tags: 'vol 볼륨', cat: '거래량', overlay: true, scale: 'bottom', fmt: 'vol',
			params: [],
			plots: [{ k: 'vol', label: '거래량', type: 'hist', color: UP_SOFT }],
			calc: s => ({ vol: s.v, $colors: { vol: s.c.map((close, i) => (close >= s.o[i] ? UP_SOFT : DOWN_SOFT)) } }),
		},
		{
			id: 'rsi', short: 'RSI', name: 'Relative Strength Index', ko: '상대강도지수', tags: '과매수 과매도 알에스아이', cat: '모멘텀', overlay: false, fmt: 'osc',
			params: [length(14)],
			plots: [line('rsi', 'RSI', '#a855f7')],
			levels: [70, 30],
			calc: (s, p) => ({ rsi: rsi(s.c, p.length) }),
		},
		{
			id: 'macd', short: 'MACD', name: 'Moving Average Convergence Divergence', ko: '이동평균 수렴확산', tags: '맥디 시그널 오실레이터', cat: '모멘텀', overlay: false, fmt: 'price',
			params: [
				{ k: 'fast', label: '단기', def: 12, min: 1, step: 1 },
				{ k: 'slow', label: '장기', def: 26, min: 1, step: 1 },
				{ k: 'signal', label: '시그널', def: 9, min: 1, step: 1 },
			],
			plots: [
				{ k: 'hist', label: '히스토그램', type: 'hist', color: UP_SOFT },
				line('macd', 'MACD', '#3b82f6'),
				line('signal', '시그널', '#f97316'),
			],
			levels: [0],
			calc(s, p) {
				const macd = zip(ema(s.c, p.fast), ema(s.c, p.slow), (fast, slow) => fast - slow);
				const signal = ema(macd, p.signal);
				const hist = zip(macd, signal, (a, b) => a - b);
				return { hist, macd, signal, $colors: { hist: hist.map(value => (value >= 0 ? UP_SOFT : DOWN_SOFT)) } };
			},
		},
		{
			id: 'stoch', short: 'Stoch', name: 'Stochastic', ko: '스토캐스틱', tags: '스토캐스틱 슬로우 과매수 과매도', cat: '모멘텀', overlay: false, fmt: 'osc',
			params: [length(14, '%K 기간'), { k: 'smooth', label: '%K 평활', def: 3, min: 1, step: 1 }, { k: 'd', label: '%D 기간', def: 3, min: 1, step: 1 }],
			plots: [line('k', '%K', '#3b82f6'), line('d', '%D', '#f97316')],
			levels: [80, 20],
			calc(s, p) {
				const k = sma(stochastic(s.c, s.h, s.l, p.length), p.smooth);
				return { k, d: sma(k, p.d) };
			},
		},
		{
			id: 'stochrsi', short: 'Stoch RSI', name: 'Stochastic RSI', ko: '스토캐스틱 RSI', tags: '스토캐스틱 알에스아이', cat: '모멘텀', overlay: false, fmt: 'osc',
			params: [length(14, 'RSI 기간'), { k: 'stoch', label: '스토캐스틱 기간', def: 14, min: 1, step: 1 }, { k: 'smooth', label: '%K 평활', def: 3, min: 1, step: 1 }, { k: 'd', label: '%D 기간', def: 3, min: 1, step: 1 }],
			plots: [line('k', '%K', '#3b82f6'), line('d', '%D', '#f97316')],
			levels: [80, 20],
			calc(s, p) {
				const strength = rsi(s.c, p.length);
				const k = sma(stochastic(strength, strength, strength, p.stoch), p.smooth);
				return { k, d: sma(k, p.d) };
			},
		},
		{
			id: 'cci', short: 'CCI', name: 'Commodity Channel Index', ko: '상품채널지수', tags: '씨씨아이 과매수 과매도', cat: '모멘텀', overlay: false, fmt: 'osc',
			params: [length(20)],
			plots: [line('cci', 'CCI', '#06b6d4')],
			levels: [100, -100],
			calc: (s, p) => ({ cci: cci(s, p.length) }),
		},
		{
			id: 'willr', short: '%R', name: 'Williams %R', ko: '윌리엄스 %R', tags: 'williams 윌리엄스', cat: '모멘텀', overlay: false, fmt: 'osc',
			params: [length(14)],
			plots: [line('r', '%R', '#ec4899')],
			levels: [-20, -80],
			calc: (s, p) => ({ r: map(stochastic(s.c, s.h, s.l, p.length), value => value - 100) }),
		},
		{
			id: 'mfi', short: 'MFI', name: 'Money Flow Index', ko: '자금흐름지수', tags: 'money flow 자금', cat: '거래량', overlay: false, fmt: 'osc',
			params: [length(14)],
			plots: [line('mfi', 'MFI', '#22c55e')],
			levels: [80, 20],
			calc: (s, p) => ({ mfi: moneyFlow(s, p.length) }),
		},
		{
			id: 'adx', short: 'ADX', name: 'Average Directional Index (DMI)', ko: '평균방향성지수', tags: 'dmi di 방향성 추세강도', cat: '추세', overlay: false, fmt: 'osc',
			params: [length(14)],
			plots: [line('adx', 'ADX', '#f5a623', { width: 2 }), line('plus', '+DI', UP), line('minus', '-DI', DOWN)],
			levels: [25],
			calc: (s, p) => directional(s, p.length),
		},
		{
			id: 'atr', short: 'ATR', name: 'Average True Range', ko: '평균 실질 변동폭', tags: 'true range 변동성', cat: '변동성', overlay: false, fmt: 'price',
			params: [length(14)],
			plots: [line('atr', 'ATR', '#ef4444')],
			calc: (s, p) => ({ atr: atr(s, p.length) }),
		},
		{
			id: 'obv', short: 'OBV', name: 'On Balance Volume', ko: '누적 거래량', tags: 'on balance 거래량', cat: '거래량', overlay: false, fmt: 'vol',
			params: [],
			plots: [line('obv', 'OBV', '#3b82f6')],
			calc: s => ({ obv: obv(s) }),
		},
		{
			id: 'roc', short: 'ROC', name: 'Rate of Change', ko: '변화율', tags: 'rate of change 등락률', cat: '모멘텀', overlay: false, fmt: 'osc',
			params: [length(9)],
			plots: [line('roc', 'ROC', '#14b8a6')],
			levels: [0],
			calc: (s, p) => ({ roc: shifted(s.c, p.length, (now, before) => (before === 0 ? null : (now - before) / before * 100)) }),
		},
		{
			id: 'mom', short: 'MOM', name: 'Momentum', ko: '모멘텀', tags: 'momentum 탄력', cat: '모멘텀', overlay: false, fmt: 'price',
			params: [length(10)],
			plots: [line('mom', 'MOM', '#8b5cf6')],
			levels: [0],
			calc: (s, p) => ({ mom: shifted(s.c, p.length, (now, before) => now - before) }),
		},
	];

	// ---------- 추가 계산 ----------

	const num = (k, label, def, min = 1, step = 1) => ({ k, label, def, min, step });
	const hist = (k, label) => ({ k, label, type: 'hist', color: UP_SOFT });
	const colored = (k, label, width = 2) => line(k, label, UP, { width, fixedColor: true });
	const total = (x, n) => map(sma(x, n), value => value * n);
	const change = (x, n = 1) => x.map((value, i) => (i < n || value === null || x[i - n] === null ? null : value - x[i - n]));
	const lag = (x, n) => x.map((value, i) => (i < n ? null : x[i - n]));
	const rising = x => x.map((value, i) => (i > 0 && value !== null && x[i - 1] !== null && value < x[i - 1] ? DOWN : UP));
	const softRising = x => x.map((value, i) => (i > 0 && value !== null && x[i - 1] !== null && value < x[i - 1] ? DOWN_SOFT : UP_SOFT));
	const signed = x => x.map(value => (value !== null && value < 0 ? DOWN_SOFT : UP_SOFT));

	function cumulative(x) {
		let sum = 0;
		return x.map((value) => {
			sum += value ?? 0;
			return sum;
		});
	}

	/** n봉에 대한 최소제곱 직선의 끝값. offset만큼 과거 쪽 값을 준다. */
	function linreg(x, n, offset = 0) {
		const out = blank(x.length);
		const start = firstValid(x);
		const meanX = (n - 1) / 2;
		let spread = 0;
		for (let j = 0; j < n; j++) spread += (j - meanX) ** 2;
		for (let i = start + n - 1; i < x.length; i++) {
			let meanY = 0;
			for (let j = 0; j < n; j++) meanY += x[i - n + 1 + j];
			meanY /= n;
			let cross = 0;
			for (let j = 0; j < n; j++) cross += (j - meanX) * (x[i - n + 1 + j] - meanY);
			const slope = spread === 0 ? 0 : cross / spread;
			out[i] = meanY + slope * (n - 1 - offset - meanX);
		}
		return out;
	}

	function alma(x, n, offset, sigma) {
		const out = blank(x.length);
		const start = firstValid(x);
		const center = offset * (n - 1);
		const width = n / sigma;
		const weights = Array.from({ length: n }, (unused, j) => Math.exp(-((j - center) ** 2) / (2 * width * width)));
		const norm = weights.reduce((sum, weight) => sum + weight, 0);
		for (let i = start + n - 1; i < x.length; i++) {
			let sum = 0;
			for (let j = 0; j < n; j++) sum += x[i - n + 1 + j] * weights[j];
			out[i] = sum / norm;
		}
		return out;
	}

	/** 이전 값에 기대어 한 봉씩 나아가는 계산. step(값, 이전 결과, i)가 null을 주면 건너뛴다. */
	function recursive(x, step) {
		const out = blank(x.length);
		let previous = null;
		for (let i = 0; i < x.length; i++) {
			if (x[i] === null) continue;
			previous = step(x[i], previous, i);
			out[i] = previous;
		}
		return out;
	}

	function kama(x, n, fast, slow) {
		const fastest = 2 / (fast + 1);
		const slowest = 2 / (slow + 1);
		return recursive(x, (value, previous, i) => {
			if (i < n || x[i - n] === null) return previous ?? value;
			let noise = 0;
			for (let j = 0; j < n; j++) noise += Math.abs(x[i - j] - x[i - j - 1]);
			const ratio = noise === 0 ? 0 : Math.abs(value - x[i - n]) / noise;
			const smoothing = (ratio * (fastest - slowest) + slowest) ** 2;
			return previous + smoothing * (value - previous);
		});
	}

	/** 변동이 클수록 빨리 따라가는 평균 (VIDYA). OTT가 쓴다. */
	function vidya(x, n, window = 9) {
		const alpha = 2 / (n + 1);
		return recursive(x, (value, previous, i) => {
			if (previous === null || i < window) return value;
			let up = 0;
			let down = 0;
			for (let j = 0; j < window; j++) {
				const move = x[i - j] - x[i - j - 1];
				if (move > 0) up += move;
				else down -= move;
			}
			const strength = up + down === 0 ? 0 : Math.abs((up - down) / (up + down));
			return alpha * strength * value + (1 - alpha * strength) * previous;
		});
	}

	/** 구간에서 가장 높은(낮은) 값이 몇 봉 전에 나왔는지. */
	function barsSince(x, n, better) {
		const out = blank(x.length);
		for (let i = n - 1; i < x.length; i++) {
			let best = 0;
			for (let j = 1; j < n; j++) {
				if (better(x[i - j], x[i - best])) best = j;
			}
			out[i] = best;
		}
		return out;
	}

	function percentRank(x, n) {
		return x.map((value, i) => {
			if (value === null || i < n || x[i - n] === null) return null;
			let below = 0;
			for (let j = 1; j <= n; j++) {
				if (x[i - j] <= value) below++;
			}
			return below / n * 100;
		});
	}

	/** 가격이 선을 넘으면 방향이 바뀌는 추적 손절선. width[i]는 가격에서 띄울 거리. */
	function trailing(price, width) {
		const stop = blank(price.length);
		const colors = blank(price.length);
		let previous = null;
		for (let i = 0; i < price.length; i++) {
			if (price[i] === null || width[i] === null) continue;
			const value = price[i];
			const before = price[i - 1] ?? value;
			if (previous === null) previous = value - width[i];
			else if (value > previous && before > previous) previous = Math.max(previous, value - width[i]);
			else if (value < previous && before < previous) previous = Math.min(previous, value + width[i]);
			else previous = value > previous ? value - width[i] : value + width[i];
			stop[i] = previous;
			colors[i] = value >= previous ? UP : DOWN;
		}
		return { stop, colors };
	}

	const moneyFlowVolume = s => s.c.map((close, i) => (s.h[i] === s.l[i] ? 0 : ((close - s.l[i]) - (s.h[i] - close)) / (s.h[i] - s.l[i]) * s.v[i]));
	const dema = (x, n) => zip(ema(x, n), ema(ema(x, n), n), (one, two) => 2 * one - two);
	const average = (s, n) => sma(trueRange(s), n);

	function stochasticOf(x, n) {
		return stochastic(x, x, x, n);
	}

	// ---------- 추가 기술적 지표 ----------

	const tech = (id, short, name, ko, tags, cat, overlay, fmt, params, plots, calc, extra = {}) =>
		({ id, short, name, ko, tags, cat, overlay, fmt, params, plots, calc, ...extra });

	const moreDefs = [
		movingAverage('dema', 'DEMA', 'Double Exponential Moving Average', '이중 지수 이동평균', '이평 dema', 20, (s, n) => dema(s.c, n)),
		movingAverage('tema', 'TEMA', 'Triple Exponential Moving Average', '삼중 지수 이동평균', '이평 tema', 20, (s, n) => {
			const one = ema(s.c, n);
			const two = ema(one, n);
			const three = ema(two, n);
			return one.map((value, i) => (three[i] === null ? null : 3 * value - 3 * two[i] + three[i]));
		}),
		movingAverage('smma', 'SMMA', 'Smoothed Moving Average (RMA)', '평활 이동평균', '이평 rma 와일더', 7, (s, n) => rma(s.c, n)),
		movingAverage('lsma', 'LSMA', 'Least Squares Moving Average', '최소제곱 이동평균', '이평 선형회귀 linreg', 25, (s, n) => linreg(s.c, n)),
		movingAverage('alma', 'ALMA', 'Arnaud Legoux Moving Average', '아르노 르구 이동평균', '이평 alma', 9, (s, n) => alma(s.c, n, 0.85, 6)),
		movingAverage('kama', 'KAMA', 'Kaufman Adaptive Moving Average', '카우프만 적응 이동평균', '이평 적응 kama', 10, (s, n) => kama(s.c, n, 2, 30)),
		movingAverage('zlema', 'ZLEMA', 'Zero Lag Exponential Moving Average', '제로 랙 지수 이동평균', '이평 zero lag', 20, (s, n) => {
			const back = Math.floor((n - 1) / 2);
			return ema(s.c.map((close, i) => (i < back ? null : close + (close - s.c[i - back]))), n);
		}),
		movingAverage('mcginley', 'MGD', 'McGinley Dynamic', '맥긴리 다이내믹', '이평 mcginley', 14, (s, n) =>
			recursive(s.c, (close, previous) => (previous === null ? close : previous + (close - previous) / (n * (close / previous) ** 4)))),
		tech('alligator', '앨리게이터', 'Williams Alligator', '윌리엄스 앨리게이터', 'alligator 악어 턱 이빨 입술', '추세', true, 'price',
			[num('jaw', '턱 기간', 13), num('teeth', '이빨 기간', 8), num('lips', '입술 기간', 5)],
			[line('jaw', '턱', '#3b82f6', { shift: () => 8 }), line('teeth', '이빨', '#ef4444', { shift: () => 5 }), line('lips', '입술', '#22c55e', { shift: () => 3 })],
			(s, p) => ({ jaw: rma(s.hl2, p.jaw), teeth: rma(s.hl2, p.teeth), lips: rma(s.hl2, p.lips) })),
		tech('vstop', 'VStop', 'Volatility Stop', '변동성 스톱', 'volatility stop 추적 손절', '추세', true, 'price',
			[length(20), num('mult', '승수', 2, 0.1, 0.1)], [colored('stop', '스톱')],
			(s, p) => {
				const result = trailing(s.c, map(atr(s, p.length), value => value * p.mult));
				return { stop: result.stop, $colors: { stop: result.colors } };
			}),
		tech('aroon', 'Aroon', 'Aroon', '아룬', 'aroon 추세 강도', '추세', false, 'osc', [length(14)],
			[line('up', '상승', '#f59e0b'), line('down', '하락', '#3b82f6')],
			(s, p) => ({
				up: map(barsSince(s.h, p.length + 1, (a, b) => a > b), value => 100 * (p.length - value) / p.length),
				down: map(barsSince(s.l, p.length + 1, (a, b) => a < b), value => 100 * (p.length - value) / p.length),
			}), { levels: [70, 30] }),
		tech('vortex', 'VI', 'Vortex Indicator', '보텍스', 'vortex 추세', '추세', false, 'osc', [length(14)],
			[line('plus', 'VI+', '#22c55e'), line('minus', 'VI-', '#ef4444')],
			(s, p) => {
				const range = total(trueRange(s), p.length);
				const up = s.h.map((high, i) => (i === 0 ? null : Math.abs(high - s.l[i - 1])));
				const down = s.l.map((low, i) => (i === 0 ? null : Math.abs(low - s.h[i - 1])));
				return { plus: zip(total(up, p.length), range, (a, b) => (b === 0 ? 0 : a / b)), minus: zip(total(down, p.length), range, (a, b) => (b === 0 ? 0 : a / b)) };
			}),
		tech('chop', 'CHOP', 'Choppiness Index', '초피니스 지수', 'choppiness 횡보', '변동성', false, 'osc', [length(14)], [line('chop', 'CHOP', '#06b6d4')],
			(s, p) => {
				const span = zip(highest(s.h, p.length), lowest(s.l, p.length), (high, low) => high - low);
				return { chop: zip(total(trueRange(s), p.length), span, (sum, width) => (width === 0 ? null : 100 * Math.log10(sum / width) / Math.log10(p.length))) };
			}, { levels: [61.8, 38.2] }),
		tech('bbpct', '%B', 'Bollinger Bands %B', '볼린저 %B', 'bollinger percent b', '변동성', false, 'osc', [length(20), num('mult', '승수', 2, 0.1, 0.1)], [line('b', '%B', '#14b8a6')],
			(s, p) => {
				const basis = sma(s.c, p.length);
				const dev = stdev(s.c, p.length);
				return { b: basis.map((mid, i) => (mid === null || dev[i] === 0 ? null : (s.c[i] - (mid - p.mult * dev[i])) / (2 * p.mult * dev[i]))) };
			}, { levels: [1, 0.5, 0] }),
		tech('bbw', 'BBW', 'Bollinger Bands Width', '볼린저 밴드 폭', 'bollinger width 밴드폭 수축', '변동성', false, 'osc', [length(20), num('mult', '승수', 2, 0.1, 0.1)], [line('width', '폭', '#14b8a6')],
			(s, p) => ({ width: zip(sma(s.c, p.length), stdev(s.c, p.length), (mid, dev) => (mid === 0 ? null : 2 * p.mult * dev / mid)) })),
		tech('stddev', 'StdDev', 'Standard Deviation', '표준편차', 'standard deviation 변동성', '변동성', false, 'price', [length(20)], [line('dev', '표준편차', '#8b5cf6')],
			(s, p) => ({ dev: stdev(s.c, p.length) })),
		tech('mass', 'MI', 'Mass Index', '매스 인덱스', 'mass index 반전', '변동성', false, 'osc', [length(10)], [line('mass', 'MI', '#f97316')],
			(s, p) => {
				const span = s.h.map((high, i) => high - s.l[i]);
				const once = ema(span, 9);
				return { mass: total(zip(once, ema(once, 9), (a, b) => (b === 0 ? null : a / b)), p.length) };
			}),
		tech('ao', 'AO', 'Awesome Oscillator', '어썸 오실레이터', 'awesome 빌 윌리엄스', '모멘텀', false, 'price', [], [hist('ao', 'AO')],
			(s) => {
				const ao = zip(sma(s.hl2, 5), sma(s.hl2, 34), (fast, slow) => fast - slow);
				return { ao, $colors: { ao: softRising(ao) } };
			}),
		tech('cmo', 'CMO', 'Chande Momentum Oscillator', '챈드 모멘텀', 'chande momentum', '모멘텀', false, 'osc', [length(9)], [line('cmo', 'CMO', '#3b82f6')],
			(s, p) => {
				const move = change(s.c);
				const up = total(map(move, value => Math.max(value, 0)), p.length);
				const down = total(map(move, value => Math.max(-value, 0)), p.length);
				return { cmo: zip(up, down, (a, b) => (a + b === 0 ? 0 : 100 * (a - b) / (a + b))) };
			}, { levels: [50, 0, -50] }),
		tech('coppock', 'Coppock', 'Coppock Curve', '코폭 곡선', 'coppock 장기', '모멘텀', false, 'osc', [num('wma', 'WMA 기간', 10), num('long', '장기 ROC', 14), num('short', '단기 ROC', 11)], [line('curve', 'Coppock', '#3b82f6')],
			(s, p) => {
				const rate = n => shifted(s.c, n, (now, before) => (before === 0 ? null : (now - before) / before * 100));
				return { curve: wma(zip(rate(p.long), rate(p.short), (a, b) => a + b), p.wma) };
			}, { levels: [0] }),
		tech('dpo', 'DPO', 'Detrended Price Oscillator', '추세 제거 오실레이터', 'detrended 사이클', '모멘텀', false, 'price', [length(21)], [line('dpo', 'DPO', '#22c55e')],
			(s, p) => ({ dpo: zip(s.c, lag(sma(s.c, p.length), Math.floor(p.length / 2) + 1), (close, mean) => close - mean) }), { levels: [0] }),
		tech('fisher', 'Fisher', 'Fisher Transform', '피셔 변환', 'fisher ehlers', '모멘텀', false, 'osc', [length(9)], [line('fisher', 'Fisher', '#3b82f6'), line('trigger', '트리거', '#f97316')],
			(s, p) => {
				const top = highest(s.hl2, p.length);
				const bottom = lowest(s.hl2, p.length);
				let value = 0;
				let fish = 0;
				const fisher = s.hl2.map((price, i) => {
					if (top[i] === null) return null;
					const span = top[i] - bottom[i];
					value = 0.66 * ((span === 0 ? 0.5 : (price - bottom[i]) / span) - 0.5) + 0.67 * value;
					value = Math.max(-0.999, Math.min(0.999, value));
					fish = 0.5 * Math.log((1 + value) / (1 - value)) + 0.5 * fish;
					return fish;
				});
				return { fisher, trigger: lag(fisher, 1) };
			}, { levels: [1.5, 0, -1.5] }),
		tech('trix', 'TRIX', 'TRIX', '트릭스', 'trix 삼중 지수', '모멘텀', false, 'osc', [length(18)], [line('trix', 'TRIX', '#ef4444')],
			(s, p) => ({ trix: map(change(ema(ema(ema(s.c.map(Math.log), p.length), p.length), p.length)), value => value * 10000) }), { levels: [0] }),
		tech('tsi', 'TSI', 'True Strength Index', '진정 강도 지수', 'true strength', '모멘텀', false, 'osc', [num('long', '장기', 25), num('short', '단기', 13), num('signal', '시그널', 13)],
			[line('tsi', 'TSI', '#3b82f6'), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const move = change(s.c);
				const tsi = zip(ema(ema(move, p.long), p.short), ema(ema(map(move, Math.abs), p.long), p.short), (a, b) => (b === 0 ? 0 : 100 * a / b));
				return { tsi, signal: ema(tsi, p.signal) };
			}, { levels: [0] }),
		tech('uo', 'UO', 'Ultimate Oscillator', '얼티밋 오실레이터', 'ultimate', '모멘텀', false, 'osc', [num('fast', '단기', 7), num('middle', '중기', 14), num('slow', '장기', 28)], [line('uo', 'UO', '#ef4444')],
			(s, p) => {
				const buying = s.c.map((close, i) => (i === 0 ? null : close - Math.min(s.l[i], s.c[i - 1])));
				const range = trueRange(s).map((value, i) => (i === 0 ? null : value));
				const part = n => zip(total(buying, n), total(range, n), (a, b) => (b === 0 ? 0 : a / b));
				const [fast, middle, slow] = [part(p.fast), part(p.middle), part(p.slow)];
				return { uo: slow.map((value, i) => (value === null ? null : 100 * (4 * fast[i] + 2 * middle[i] + value) / 7)) };
			}, { levels: [70, 50, 30] }),
		tech('ppo', 'PPO', 'Percentage Price Oscillator', '가격 백분율 오실레이터', 'ppo macd 백분율', '모멘텀', false, 'osc', [num('fast', '단기', 12), num('slow', '장기', 26), num('signal', '시그널', 9)],
			[hist('hist', '히스토그램'), line('ppo', 'PPO', '#3b82f6'), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const ppo = zip(ema(s.c, p.fast), ema(s.c, p.slow), (fast, slow) => (slow === 0 ? null : 100 * (fast - slow) / slow));
				const signal = ema(ppo, p.signal);
				const bars = zip(ppo, signal, (a, b) => a - b);
				return { hist: bars, ppo, signal, $colors: { hist: signed(bars) } };
			}, { levels: [0] }),
		tech('kst', 'KST', 'Know Sure Thing', 'KST', 'know sure thing 프링', '모멘텀', false, 'osc', [num('signal', '시그널', 9)], [line('kst', 'KST', '#22c55e'), line('signal', '시그널', '#ef4444')],
			(s, p) => {
				const rate = (n, smoothing) => sma(shifted(s.c, n, (now, before) => (before === 0 ? null : (now - before) / before * 100)), smoothing);
				const parts = [rate(10, 10), rate(15, 10), rate(20, 10), rate(30, 15)];
				const kst = parts[3].map((value, i) => (value === null ? null : parts[0][i] + 2 * parts[1][i] + 3 * parts[2][i] + 4 * value));
				return { kst, signal: sma(kst, p.signal) };
			}, { levels: [0] }),
		tech('crsi', 'CRSI', 'Connors RSI', '코너스 RSI', 'connors rsi 연속', '모멘텀', false, 'osc', [num('rsi', 'RSI 기간', 3), num('streak', '연속 기간', 2), num('rank', '순위 기간', 100)], [line('crsi', 'CRSI', '#a855f7')],
			(s, p) => {
				let run = 0;
				const streak = s.c.map((close, i) => {
					if (i === 0) return 0;
					run = close > s.c[i - 1] ? Math.max(run, 0) + 1 : close < s.c[i - 1] ? Math.min(run, 0) - 1 : 0;
					return run;
				});
				const rank = percentRank(shifted(s.c, 1, (now, before) => (before === 0 ? 0 : (now - before) / before)), p.rank);
				const [price, runs] = [rsi(s.c, p.rsi), rsi(streak, p.streak)];
				return { crsi: rank.map((value, i) => (value === null || price[i] === null || runs[i] === null ? null : (price[i] + runs[i] + value) / 3)) };
			}, { levels: [90, 10] }),
		tech('smi', 'SMI', 'Stochastic Momentum Index', '스토캐스틱 모멘텀 지수', 'stochastic momentum smi', '모멘텀', false, 'osc', [length(10, '%K 기간'), num('smooth', '평활', 3), num('signal', '시그널', 3)],
			[line('smi', 'SMI', '#3b82f6'), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const top = highest(s.h, p.length);
				const bottom = lowest(s.l, p.length);
				const twice = x => ema(ema(x, p.smooth), p.smooth);
				const smi = zip(twice(top.map((high, i) => (high === null ? null : s.c[i] - (high + bottom[i]) / 2))), twice(zip(top, bottom, (high, low) => high - low)),
					(distance, span) => (span === 0 ? 0 : distance / (span / 2) * 100));
				return { smi, signal: ema(smi, p.signal) };
			}, { levels: [40, -40] }),
		tech('bbp', 'BBP', 'Bull Bear Power', '불 베어 파워', 'elder ray 엘더', '모멘텀', false, 'price', [length(13)], [hist('power', 'BBP')],
			(s, p) => {
				const power = ema(s.c, p.length).map((mean, i) => (mean === null ? null : s.h[i] + s.l[i] - 2 * mean));
				return { power, $colors: { power: signed(power) } };
			}),
		tech('adl', 'A/D', 'Accumulation/Distribution', '매집/분산', 'accumulation distribution', '거래량', false, 'vol', [], [line('adl', 'A/D', '#22c55e')],
			s => ({ adl: cumulative(moneyFlowVolume(s)) })),
		tech('cmf', 'CMF', 'Chaikin Money Flow', '차이킨 자금 흐름', 'chaikin money flow', '거래량', false, 'osc', [length(20)], [line('cmf', 'CMF', '#22c55e')],
			(s, p) => ({ cmf: zip(total(moneyFlowVolume(s), p.length), total(s.v, p.length), (flow, volume) => (volume === 0 ? 0 : flow / volume)) }), { levels: [0] }),
		tech('chaikin', 'CO', 'Chaikin Oscillator', '차이킨 오실레이터', 'chaikin oscillator', '거래량', false, 'vol', [num('fast', '단기', 3), num('slow', '장기', 10)], [line('osc', 'CO', '#f97316')],
			(s, p) => {
				const adl = cumulative(moneyFlowVolume(s));
				return { osc: zip(ema(adl, p.fast), ema(adl, p.slow), (fast, slow) => fast - slow) };
			}, { levels: [0] }),
		tech('efi', 'EFI', "Elder's Force Index", '엘더 포스 인덱스', 'force index elder', '거래량', false, 'vol', [length(13)], [line('efi', 'EFI', '#ef4444')],
			(s, p) => ({ efi: ema(s.c.map((close, i) => (i === 0 ? null : (close - s.c[i - 1]) * s.v[i])), p.length) }), { levels: [0] }),
		tech('eom', 'EOM', 'Ease of Movement', '이동 용이성', 'ease of movement', '거래량', false, 'osc', [length(14)], [line('eom', 'EOM', '#14b8a6')],
			(s, p) => ({ eom: sma(s.hl2.map((mid, i) => (i === 0 || s.v[i] === 0 ? (i === 0 ? null : 0) : 10000 * (mid - s.hl2[i - 1]) * (s.h[i] - s.l[i]) / s.v[i])), p.length) }), { levels: [0] }),
		tech('pvt', 'PVT', 'Price Volume Trend', '가격 거래량 추세', 'price volume trend', '거래량', false, 'vol', [], [line('pvt', 'PVT', '#3b82f6')],
			s => ({ pvt: cumulative(s.c.map((close, i) => (i === 0 || s.c[i - 1] === 0 ? 0 : s.v[i] * (close - s.c[i - 1]) / s.c[i - 1]))) })),
		tech('pvo', 'PVO', 'Percentage Volume Oscillator', '거래량 백분율 오실레이터', 'pvo volume oscillator', '거래량', false, 'osc', [num('fast', '단기', 12), num('slow', '장기', 26), num('signal', '시그널', 9)],
			[hist('hist', '히스토그램'), line('pvo', 'PVO', '#3b82f6'), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const pvo = zip(ema(s.v, p.fast), ema(s.v, p.slow), (fast, slow) => (slow === 0 ? null : 100 * (fast - slow) / slow));
				const signal = ema(pvo, p.signal);
				const bars = zip(pvo, signal, (a, b) => a - b);
				return { hist: bars, pvo, signal, $colors: { hist: signed(bars) } };
			}, { levels: [0] }),
		tech('netvol', '순거래량', 'Net Volume', '순거래량', 'net volume', '거래량', false, 'vol', [], [hist('net', '순거래량')],
			(s) => {
				const net = s.c.map((close, i) => (i === 0 ? 0 : close > s.c[i - 1] ? s.v[i] : close < s.c[i - 1] ? -s.v[i] : 0));
				return { net, $colors: { net: signed(net) } };
			}),
	];

	// ---------- 커스텀 지표 ----------
	// TradingView 커뮤니티에서 널리 쓰이는 공개 지표의 계산식을 이 프로그램에 맞게 다시 구현한 것이다.
	// 원본 스크립트의 코드를 옮긴 것이 아니며, by에는 그 지표를 알린 사람을 적는다. 값이 원본과 조금 다를 수 있다.

	const custom = (id, short, name, ko, tags, by, overlay, fmt, params, plots, calc, extra = {}) =>
		({ id, short, name, ko, tags, by, group: 'custom', cat: overlay ? '추세' : '모멘텀', overlay, fmt, params, plots, calc, ...extra });

	// 신호는 표시 개수 제한이나 선의 표시 위치와 관계없이, 확인된 봉에 남긴다.
	const colorFlip = (colors, from, to) => colors.map((color, i) => i > 0 && colors[i - 1] === from && color === to);
	const colorSignals = key => [
		['up', '상승 전환', out => colorFlip(out.$colors[key], DOWN, UP)],
		['down', '하락 전환', out => colorFlip(out.$colors[key], UP, DOWN)],
	];
	const markSignals = (up = '매수', down = '매도', breaksOnly = false) => [
		['up', up, (out, s) => markHits(out.$signalMarks, s.n, 1, breaksOnly)],
		['down', down, (out, s) => markHits(out.$signalMarks, s.n, -1, breaksOnly)],
	];
	function markHits(marks, n, dir, breaksOnly) {
		const hits = new Array(n).fill(false);
		for (const mark of marks) {
			if (mark.i >= 0 && mark.i < n && mark.dir * dir > 0 && (!breaksOnly || mark.text === 'B')) hits[mark.i] = true;
		}
		return hits;
	}
	const dotSignals = (up, down) => [
		['up', '매수 점', out => out[up].map(Number.isFinite)],
		['down', '매도 점', out => out[down].map(Number.isFinite)],
	];
	const squeezeReleased = (out, i, pro) => {
		const colors = out.$colors.state;
		if (i === 0 || colors[i - 1] == null || colors[i] == null) return false;
		return pro ? colors[i - 1] !== '#22c55e' && colors[i] === '#22c55e' : colors[i - 1] === '#f59e0b' && colors[i] !== '#f59e0b';
	};
	const squeezeSignals = (pro = false) => [
		['fire', '수축 해제', (out, s) => Array.from({ length: s.n }, (_, i) => squeezeReleased(out, i, pro))],
		['fireUp', '수축 해제 (위쪽)', (out, s) => Array.from({ length: s.n }, (_, i) => squeezeReleased(out, i, pro) && out.momentum[i] > 0)],
		['fireDown', '수축 해제 (아래쪽)', (out, s) => Array.from({ length: s.n }, (_, i) => squeezeReleased(out, i, pro) && out.momentum[i] < 0)],
	];
	const explosionSignals = () => ['up', 'down'].map(dir => [dir, dir === 'up' ? '상승 폭발' : '하락 폭발', (out, s) => {
		const strong = i => i >= 0 && [out[dir][i], out.explosion[i], out.dead[i]].every(Number.isFinite)
			&& out[dir][i] > out.explosion[i] && out.explosion[i] > out.dead[i];
		return Array.from({ length: s.n }, (_, i) => strong(i) && !strong(i - 1));
	}]);
	const divergenceSignals = () => [
		['up', '상승 다이버전스', 'up', false], ['down', '하락 다이버전스', 'down', false],
		['hiddenUp', '히든 상승 다이버전스', 'up', true], ['hiddenDown', '히든 하락 다이버전스', 'down', true],
	].map(([id, label, color, hidden]) => [id, label, (out, s, p) => {
		const hits = new Array(s.n).fill(false);
		for (const seg of out.$signalSegs) {
			const i = seg.b + p.prd;
			if (i >= 0 && i < s.n && seg.color === color && (seg.dash.length > 0) === hidden) hits[i] = true;
		}
		return hits;
	}]);

	/** 확정 피벗 사이의 다이버전스. 가격선을 봉이 가로지르는 후보는 제외한다. */
	function scanDivergences(s, p, oscillators, highs, lows) {
		const segs = [];
		const scan = (points, price, bull) => {
			for (let k = 1; k < points.length; k++) {
				const a = points[k];
				for (let m = k - 1; m >= 0 && a - points[m] <= p.bars; m--) {
					const b = points[m];
					for (const hidden of p.hidden >= 1 ? [false, true] : [false]) {
						const priceOk = bull ? (hidden ? price[a] > price[b] : price[a] < price[b]) : (hidden ? price[a] < price[b] : price[a] > price[b]);
						if (!priceOk) continue;
						const count = oscillators.filter(x => x[a] !== null && x[b] !== null
							&& (bull ? (hidden ? x[a] < x[b] : x[a] > x[b]) : (hidden ? x[a] > x[b] : x[a] < x[b]))).length;
						if (count < p.min) continue;
						let clear = true;
						for (let j = b + 1; j < a && clear; j++) {
							const onLine = price[b] + (price[a] - price[b]) * (j - b) / (a - b);
							clear = bull ? s.l[j] >= onLine : s.h[j] <= onLine;
						}
						if (clear) segs.push({ a: b, pa: price[b], b: a, pb: price[a], color: bull ? 'up' : 'down', width: 2, dash: hidden ? [4, 3] : [], text: `${ count }`, textUp: !bull });
					}
				}
			}
		};
		const at = x => x.map((value, i) => (value === null ? null : i - p.prd)).filter(i => i !== null && i >= 0);
		scan(at(lows), s.l, true);
		scan(at(highs), s.h, false);
		return segs;
	}

	const customDefs = [
		custom('squeeze', 'SQZMOM', 'Squeeze Momentum Indicator', '스퀴즈 모멘텀', 'squeeze momentum ttm 볼린저 켈트너 수축', 'LazyBear', false, 'price',
			[length(20, 'BB 기간'), num('bbMult', 'BB 승수', 2, 0.1, 0.1), num('kc', 'KC 기간', 20), num('kcMult', 'KC 승수', 1.5, 0.1, 0.1)],
			[hist('momentum', '모멘텀'), { k: 'state', label: '수축', type: 'dots', color: '#6b7280', fixedColor: true }],
			(s, p) => {
				const basis = sma(s.c, p.length);
				const dev = stdev(s.c, p.length);
				const mean = sma(s.c, p.kc);
				const range = average(s, p.kc);
				const middle = zip(zip(highest(s.h, p.kc), lowest(s.l, p.kc), (high, low) => (high + low) / 2), mean, (a, b) => (a + b) / 2);
				const momentum = linreg(s.c.map((close, i) => (middle[i] === null ? null : close - middle[i])), p.kc);
				const colors = momentum.map((value, i) => {
					if (value === null) return null;
					const up = value >= (momentum[i - 1] ?? value);
					return value >= 0 ? (up ? UP : UP_SOFT) : (up ? DOWN_SOFT : DOWN);
				});
				// 볼린저 밴드가 켈트너 채널 안으로 들어오면 수축 상태다.
				const state = basis.map((mid, i) => (mid === null || range[i] === null || mean[i] === null ? null : 0));
				const stateColors = basis.map((mid, i) => (mid === null || range[i] === null || mean[i] === null ? null
					: mid - p.bbMult * dev[i] > mean[i] - p.kcMult * range[i] && mid + p.bbMult * dev[i] < mean[i] + p.kcMult * range[i] ? '#f59e0b' : '#6b7280'));
				return { momentum, state, $colors: { momentum: colors, state: stateColors } };
			}, { signals: squeezeSignals() }),
		custom('wavetrend', 'WT', 'WaveTrend Oscillator', '웨이브트렌드', 'wavetrend wt 과매수 과매도', 'LazyBear', false, 'osc',
			[num('channel', '채널 기간', 10), num('average', '평균 기간', 21)],
			[hist('diff', '차이'), line('wt1', 'WT1', '#22c55e'), line('wt2', 'WT2', '#ef4444')],
			(s, p) => {
				const mean = ema(s.hlc3, p.channel);
				const spread = ema(s.hlc3.map((price, i) => (mean[i] === null ? null : Math.abs(price - mean[i]))), p.channel);
				const wt1 = ema(s.hlc3.map((price, i) => (spread[i] === null ? null : spread[i] === 0 ? 0 : (price - mean[i]) / (0.015 * spread[i]))), p.average);
				const wt2 = sma(wt1, 4);
				const diff = zip(wt1, wt2, (a, b) => a - b);
				return { diff, wt1, wt2, $colors: { diff: signed(diff) } };
			}, { levels: [60, 53, -53, -60] }),
		custom('utbot', 'UT Bot', 'UT Bot Alerts', 'UT 봇', 'ut bot atr 추적 손절 매수 매도', 'HPotter · QuantNomad', true, 'price',
			[num('key', '민감도', 1, 0.1, 0.1), num('atr', 'ATR 기간', 10)], [colored('stop', 'UT 스톱')],
			(s, p) => {
				const result = trailing(s.c, map(atr(s, p.atr), value => value * p.key));
				return { stop: result.stop, $colors: { stop: result.colors } };
			}, { signals: colorSignals('stop') }),
		custom('chandelier', 'CE', 'Chandelier Exit', '샹들리에 엑시트', 'chandelier exit 추적 손절', 'Chuck LeBeau · Everget', true, 'price',
			[length(22, 'ATR 기간'), num('mult', '승수', 3, 0.1, 0.1)], [colored('stop', '엑시트')],
			(s, p) => {
				const range = atr(s, p.length);
				const top = highest(s.c, p.length);
				const bottom = lowest(s.c, p.length);
				const stop = blank(s.n);
				const colors = blank(s.n);
				let long = null;
				let short = null;
				let direction = 1;
				for (let i = 0; i < s.n; i++) {
					if (range[i] === null) continue;
					const nextLong = top[i] - range[i] * p.mult;
					const nextShort = bottom[i] + range[i] * p.mult;
					const previousLong = long ?? nextLong;
					const previousShort = short ?? nextShort;
					long = s.c[i - 1] > previousLong ? Math.max(nextLong, previousLong) : nextLong;
					short = s.c[i - 1] < previousShort ? Math.min(nextShort, previousShort) : nextShort;
					if (s.c[i] > previousShort) direction = 1;
					else if (s.c[i] < previousLong) direction = -1;
					stop[i] = direction === 1 ? long : short;
					colors[i] = direction === 1 ? UP : DOWN;
				}
				return { stop, $colors: { stop: colors } };
			}, { signals: colorSignals('stop') }),
		custom('ssl', 'SSL', 'SSL Channel', 'SSL 채널', 'ssl channel 추세', 'ErwinBeckers', true, 'price', [length(10)],
			[line('up', 'SSL 상승', '#22c55e', { width: 2 }), line('down', 'SSL 하락', '#ef4444', { width: 2 })],
			(s, p) => {
				const high = sma(s.h, p.length);
				const low = sma(s.l, p.length);
				let side = 1;
				const up = blank(s.n);
				const down = blank(s.n);
				for (let i = 0; i < s.n; i++) {
					if (high[i] === null) continue;
					if (s.c[i] > high[i]) side = 1;
					else if (s.c[i] < low[i]) side = -1;
					up[i] = side < 0 ? low[i] : high[i];
					down[i] = side < 0 ? high[i] : low[i];
				}
				return { up, down };
			}),
		custom('hullsuite', 'Hull', 'Hull Suite', '헐 스위트', 'hull suite hma 추세 색', 'InSilico', true, 'price', [length(55)], [colored('hull', 'Hull')],
			(s, p) => {
				const half = wma(s.c, Math.max(1, Math.floor(p.length / 2)));
				const hull = wma(zip(half, wma(s.c, p.length), (fast, slow) => 2 * fast - slow), Math.max(1, Math.round(Math.sqrt(p.length))));
				return { hull, $colors: { hull: hull.map((value, i) => (value !== null && hull[i - 2] !== null && i >= 2 && value < hull[i - 2] ? DOWN : UP)) } };
			}, { signals: colorSignals('hull'), axisLabel: true }),
		custom('qqe', 'QQE', 'Quantitative Qualitative Estimation', 'QQE', 'qqe rsi 추적', 'Glaz', false, 'osc',
			[length(14, 'RSI 기간'), num('smooth', 'RSI 평활', 5), num('factor', '승수', 4.236, 0.1, 0.001)],
			[line('rsi', 'RSI 평활', '#3b82f6', { width: 2 }), line('trail', '추적선', '#f59e0b')],
			(s, p) => {
				const smoothed = ema(rsi(s.c, p.length), p.smooth);
				const wilder = p.length * 2 - 1;
				const delta = map(ema(ema(map(change(smoothed), Math.abs), wilder), wilder), value => value * p.factor);
				const trail = blank(s.n);
				let long = null;
				let short = null;
				let trend = 1;
				for (let i = 1; i < s.n; i++) {
					if (delta[i] === null) continue;
					const value = smoothed[i];
					const before = smoothed[i - 1];
					const previousLong = long ?? value - delta[i];
					const previousShort = short ?? value + delta[i];
					long = before > previousLong && value > previousLong ? Math.max(previousLong, value - delta[i]) : value - delta[i];
					short = before < previousShort && value < previousShort ? Math.min(previousShort, value + delta[i]) : value + delta[i];
					if (value > previousShort) trend = 1;
					else if (value < previousLong) trend = -1;
					trail[i] = trend === 1 ? long : short;
				}
				return { rsi: smoothed, trail };
			}, { levels: [50] }),
		custom('rangefilter', 'RF', 'Range Filter', '레인지 필터', 'range filter 노이즈 추세', 'DonovanWall · guikroth', true, 'price',
			[length(100, '기간'), num('mult', '승수', 3, 0.1, 0.1)], [colored('filter', '필터')],
			(s, p) => {
				const range = map(ema(ema(map(change(s.c), Math.abs), p.length), p.length * 2 - 1), value => value * p.mult);
				const filter = blank(s.n);
				let previous = null;
				for (let i = 0; i < s.n; i++) {
					if (range[i] === null) continue;
					const price = s.c[i];
					if (previous === null) previous = price;
					else if (price > previous) previous = Math.max(previous, price - range[i]);
					else previous = Math.min(previous, price + range[i]);
					filter[i] = previous;
				}
				let color = UP;
				return { filter, $colors: { filter: filter.map((value, i) => {
					if (value === null) return null;
					if (filter[i - 1] !== null && i > 0 && value !== filter[i - 1]) color = value > filter[i - 1] ? UP : DOWN;
					return color;
				}) } };
			}, { signals: colorSignals('filter') }),
		custom('halftrend', 'HalfTrend', 'HalfTrend', '하프트렌드', 'halftrend half trend 추세', 'Everget', true, 'price', [num('amplitude', '진폭', 2)], [colored('trend', 'HalfTrend')],
			(s, p) => {
				const highs = highest(s.h, p.amplitude);
				const lows = lowest(s.l, p.amplitude);
				const highMean = sma(s.h, p.amplitude);
				const lowMean = sma(s.l, p.amplitude);
				const line1 = blank(s.n);
				const colors = blank(s.n);
				let trend = 0;
				let next = 0;
				let maxLow = null;
				let minHigh = null;
				let up = null;
				let down = null;
				for (let i = 1; i < s.n; i++) {
					if (highMean[i] === null) continue;
					maxLow ??= s.l[i - 1];
					minHigh ??= s.h[i - 1];
					const before = trend;
					if (next === 1) {
						maxLow = Math.max(lows[i], maxLow);
						if (highMean[i] < maxLow && s.c[i] < s.l[i - 1]) {
							trend = 1;
							next = 0;
							minHigh = highs[i];
						}
					}
					else {
						minHigh = Math.min(highs[i], minHigh);
						if (lowMean[i] > minHigh && s.c[i] > s.h[i - 1]) {
							trend = 0;
							next = 1;
							maxLow = lows[i];
						}
					}
					if (trend === 0) up = before !== 0 ? (down ?? maxLow) : Math.max(maxLow, up ?? maxLow);
					else down = before !== 1 ? (up ?? minHigh) : Math.min(minHigh, down ?? minHigh);
					line1[i] = trend === 0 ? up : down;
					colors[i] = trend === 0 ? UP : DOWN;
				}
				return { trend: line1, $colors: { trend: colors } };
			}, { signals: colorSignals('trend') }),
		custom('trendmagic', 'Magic', 'Trend Magic', '트렌드 매직', 'trend magic cci atr', 'KivancOzbilgic', true, 'price',
			[length(20, 'CCI 기간'), num('atr', 'ATR 기간', 5), num('mult', '승수', 1, 0.1, 0.1)], [colored('magic', 'Trend Magic')],
			(s, p) => {
				const strength = cci(s, p.length);
				const range = average(s, p.atr);
				const magic = blank(s.n);
				const colors = blank(s.n);
				let previous = null;
				for (let i = 0; i < s.n; i++) {
					if (strength[i] === null || range[i] === null) continue;
					const rising1 = strength[i] >= 0;
					const next = rising1 ? s.l[i] - range[i] * p.mult : s.h[i] + range[i] * p.mult;
					previous = previous === null ? next : rising1 ? Math.max(next, previous) : Math.min(next, previous);
					magic[i] = previous;
					colors[i] = rising1 ? UP : DOWN;
				}
				return { magic, $colors: { magic: colors } };
			}, { signals: colorSignals('magic') }),
		custom('vixfix', 'WVF', 'Williams Vix Fix', '윌리엄스 빅스 픽스', 'vix fix 바닥 공포', 'Larry Williams · ChrisMoody', false, 'osc',
			[length(22, '기간'), num('band', '밴드 기간', 20), num('mult', '밴드 승수', 2, 0.1, 0.1), num('look', '백분위 기간', 50)],
			[hist('wvf', 'WVF'), line('upper', '상단 밴드', '#3b82f6')],
			(s, p) => {
				const top = highest(s.c, p.length);
				const wvf = top.map((high, i) => (high === null || high === 0 ? null : (high - s.l[i]) / high * 100));
				const upper = zip(sma(wvf, p.band), stdev(wvf, p.band), (mid, dev) => mid + p.mult * dev);
				const ceiling = map(highest(wvf, p.look), value => value * 0.85);
				// 밴드나 최근 고점 근처를 넘으면 공포가 큰 구간으로 본다.
				return { wvf, upper, $colors: { wvf: wvf.map((value, i) => (value === null ? null : (upper[i] !== null && value >= upper[i]) || (ceiling[i] !== null && value >= ceiling[i]) ? UP : 'rgba(125, 133, 150, 0.5)')) } };
			}),
		custom('coral', 'Coral', 'Coral Trend Indicator', '코랄 트렌드', 'coral trend 평활', 'LazyBear', true, 'price',
			[length(21, '평활 기간'), num('factor', '계수', 0.4, 0.05, 0.05)], [colored('coral', 'Coral', 3)],
			(s, p) => {
				const alpha = 2 / ((p.length - 1) / 2 + 2);
				const f = p.factor;
				const stages = [];
				let input = s.c;
				for (let stage = 0; stage < 6; stage++) {
					input = recursive(input, (value, previous) => (previous === null ? value : alpha * value + (1 - alpha) * previous));
					stages.push(input);
				}
				const coral = s.c.map((unused, i) => -f * f * f * stages[5][i] + 3 * (f * f + f * f * f) * stages[4][i] - 3 * (2 * f * f + f + f * f * f) * stages[3][i] + (3 * f + 1 + f * f * f + 3 * f * f) * stages[2][i]);
				return { coral, $colors: { coral: rising(coral) } };
			}, { signals: colorSignals('coral') }),
		custom('stc', 'STC', 'Schaff Trend Cycle', '샤프 트렌드 사이클', 'schaff trend cycle', 'Doug Schaff', false, 'osc',
			[num('cycle', '사이클', 10), num('fast', '단기', 23), num('slow', '장기', 50)], [line('stc', 'STC', '#ef4444', { width: 2 })],
			(s, p) => {
				const smoothHalf = x => recursive(x, (value, previous) => (previous === null ? value : previous + 0.5 * (value - previous)));
				const macd = zip(ema(s.c, p.fast), ema(s.c, p.slow), (fast, slow) => fast - slow);
				const first = smoothHalf(stochasticOf(macd, p.cycle));
				return { stc: smoothHalf(stochasticOf(first, p.cycle)) };
			}, { levels: [75, 25] }),
		custom('nwe', 'NW', 'Nadaraya-Watson Kernel Regression', '나다라야-왓슨 회귀', 'nadaraya watson kernel 회귀 추정', '커널 회귀 (jdehorty 방식의 끝점 추정)', true, 'price',
			[num('h', '창 크기', 8, 1, 1), num('r', '가중 형태', 8, 0.25, 0.25), num('window', '사용할 봉 수', 60, 10, 5)], [colored('estimate', '추정선')],
			(s, p) => {
				// 지난 봉만 써서 추정하므로, 새 봉이 생겨도 과거 값이 바뀌지 않는다.
				const weights = Array.from({ length: p.window }, (unused, j) => (1 + j * j / (2 * p.r * p.h * p.h)) ** -p.r);
				const estimate = s.c.map((unused, i) => {
					if (i < 25) return null;
					let sum = 0;
					let norm = 0;
					for (let j = 0; j < p.window && j <= i; j++) {
						sum += s.c[i - j] * weights[j];
						norm += weights[j];
					}
					return sum / norm;
				});
				return { estimate, $colors: { estimate: rising(estimate) } };
			}, { signals: colorSignals('estimate') }),
		custom('impulsemacd', 'IMACD', 'Impulse MACD', '임펄스 MACD', 'impulse macd 횡보 제거', 'LazyBear', false, 'price',
			[length(34, 'MA 기간'), num('signal', '시그널', 9)], [hist('impulse', '임펄스'), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const middle = dema(s.hlc3, p.length);
				const high = rma(s.h, p.length);
				const low = rma(s.l, p.length);
				// 평균이 고가·저가 평균 사이에 있으면 0으로 눌러 횡보 구간의 잔신호를 없앤다.
				const impulse = middle.map((value, i) => (value === null || high[i] === null ? null : value > high[i] ? value - high[i] : value < low[i] ? value - low[i] : 0));
				return { impulse, signal: sma(impulse, p.signal), $colors: { impulse: signed(impulse) } };
			}, { levels: [0] }),
		custom('laguerre', 'LaRSI', 'Laguerre RSI', '라게르 RSI', 'laguerre rsi ehlers', 'John Ehlers', false, 'osc', [num('gamma', '감마', 0.5, 0.05, 0.05)], [line('rsi', 'Laguerre RSI', '#a855f7', { width: 2 })],
			(s, p) => {
				const g = Math.min(0.99, p.gamma);
				let l = [0, 0, 0, 0];
				let started = false;
				return { rsi: s.c.map((close) => {
					if (!started) {
						l = [close, close, close, close];
						started = true;
					}
					const l0 = (1 - g) * close + g * l[0];
					const l1 = -g * l0 + l[0] + g * l[1];
					const l2 = -g * l1 + l[1] + g * l[2];
					const l3 = -g * l2 + l[2] + g * l[3];
					l = [l0, l1, l2, l3];
					const up = Math.max(l0 - l1, 0) + Math.max(l1 - l2, 0) + Math.max(l2 - l3, 0);
					const down = Math.max(l1 - l0, 0) + Math.max(l2 - l1, 0) + Math.max(l3 - l2, 0);
					return up + down === 0 ? 50 : 100 * up / (up + down);
				}) };
			}, { levels: [80, 20] }),
		custom('alphatrend', 'AlphaTrend', 'AlphaTrend', '알파트렌드', 'alphatrend alpha trend mfi atr', 'KivancOzbilgic', true, 'price',
			[length(14, '기간'), num('mult', '승수', 1, 0.1, 0.1)], [colored('alpha', 'AlphaTrend'), line('lagged', '2봉 전', '#787b86')],
			(s, p) => {
				const range = average(s, p.length);
				let hasVolume = false;
				// 그 봉까지 거래량이 없으면 RSI를 쓴다. 뒤에 생긴 거래량으로 과거 신호를 바꾸지 않는다.
				const flow = moneyFlow(s, p.length);
				const relative = rsi(s.c, p.length);
				const strength = s.v.map((volume, i) => {
					hasVolume ||= volume > 0;
					return hasVolume ? flow[i] : relative[i];
				});
				const alpha = blank(s.n);
				let previous = null;
				for (let i = 0; i < s.n; i++) {
					if (range[i] === null || strength[i] === null) continue;
					const rising1 = strength[i] >= 50;
					const next = rising1 ? s.l[i] - range[i] * p.mult : s.h[i] + range[i] * p.mult;
					previous = previous === null ? next : rising1 ? Math.max(next, previous) : Math.min(next, previous);
					alpha[i] = previous;
				}
				const lagged = lag(alpha, 2);
				return { alpha, lagged, $colors: { alpha: alpha.map((value, i) => (value !== null && lagged[i] !== null && value < lagged[i] ? DOWN : UP)) } };
			}, { signals: colorSignals('alpha') }),
		custom('ott', 'OTT', 'Optimized Trend Tracker', '옵티마이즈드 트렌드 트래커', 'ott optimized trend tracker', 'Anıl Özekşi · KivancOzbilgic', true, 'price',
			[length(2, '기간'), num('percent', '퍼센트', 1.4, 0.1, 0.1)], [colored('ott', 'OTT'), line('support', '지지선', '#3b82f6')],
			(s, p) => {
				const support = vidya(s.c, p.length);
				const ott = blank(s.n);
				const colors = blank(s.n);
				let long = null;
				let short = null;
				let direction = 1;
				for (let i = 0; i < s.n; i++) {
					const value = support[i];
					if (value === null) continue;
					const offset = value * p.percent * 0.01;
					const previousLong = long ?? value - offset;
					const previousShort = short ?? value + offset;
					long = value > previousLong ? Math.max(value - offset, previousLong) : value - offset;
					short = value < previousShort ? Math.min(value + offset, previousShort) : value + offset;
					if (direction === -1 && value > previousShort) direction = 1;
					else if (direction === 1 && value < previousLong) direction = -1;
					colors[i] = direction === 1 ? UP : DOWN;
					const stop = direction === 1 ? long : short;
					ott[i] = value > stop ? stop * (200 + p.percent) / 200 : stop * (200 - p.percent) / 200;
				}
				return { ott: lag(ott, 2), support, $colors: { ott: lag(colors, 2) } };
			}, { signals: colorSignals('ott') }),
		custom('ribbon', 'Ribbon', 'EMA Ribbon', 'EMA 리본', 'ema ribbon 리본 이평 다발', '여러 사람이 쓰는 방식', true, 'price', [length(20, '시작 기간'), num('step', '간격', 5)],
			['#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#6366f1', '#3b82f6', '#06b6d4'].map((color, i) => line(`e${ i }`, `EMA ${ i + 1 }`, color)),
			(s, p) => Object.fromEntries(Array.from({ length: 8 }, (unused, i) => [`e${ i }`, ema(s.c, p.length + p.step * i)]))),
		custom('smiergodic', 'SMIE', 'SMI Ergodic Indicator', 'SMI 에르고딕', 'smi ergodic tsi', 'William Blau', false, 'osc', [num('long', '장기', 20), num('short', '단기', 5), num('signal', '시그널', 5)],
			[hist('osc', '오실레이터'), line('smi', 'SMI', '#3b82f6'), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const move = change(s.c);
				const smi = zip(ema(ema(move, p.short), p.long), ema(ema(map(move, Math.abs), p.short), p.long), (a, b) => (b === 0 ? 0 : a / b));
				const signal = ema(smi, p.signal);
				const osc = zip(smi, signal, (a, b) => a - b);
				return { osc, smi, signal, $colors: { osc: signed(osc) } };
			}, { levels: [0] }),
	];

	// ---------- 매물대와 지지·저항 ----------
	// 선으로 그릴 수 없는 부분(가로 막대, 구간 띠)은 draw가 가격 차트 위에 직접 그린다.

	const tint = (hex, alpha) => `rgba(${ parseInt(hex.slice(1, 3), 16) }, ${ parseInt(hex.slice(3, 5), 16) }, ${ parseInt(hex.slice(5, 7), 16) }, ${ alpha })`;
	const clamp = value => Math.max(0, Math.min(1, value));
	const ZONE_CELLS = 8;

	// 코인 거래소에 무기한 선물로 올라오는 미국 주식·ETF. 기초 시장이 쉬는 주말에는 가격 움직임의 의미가 작다.
	const STOCK_TOKENS = new Set([
		...(window.ChartDeskProviders?.curated ?? [])
			.filter(item => (item.type === 'stock' || item.type === 'fund') && item.exch === '미국')
			.map(item => item.code.replace('-', '')),
		'GOOG', 'HOOD', 'CRCL', 'BABA', 'GME', 'AMC', 'MARA', 'RIOT', 'SMCI', 'SHOP', 'PYPL', 'COST',
	].filter(code => code.length >= 3));

	function isStockToken(info) {
		if (!info || info.type !== 'perp') return false;
		const base = String(info.base ?? info.display ?? '').toUpperCase().replace('.P', '').replace(/(USDT|USDC|USD|PERP)$/, '');
		return STOCK_TOKENS.has(base) || (base.endsWith('X') && STOCK_TOKENS.has(base.slice(0, -1)));
	}

	// 짧은 주기의 전환점은 잡음이 많아 구간이 화면을 덮는다. 지지·저항은 한 단계 위 주기의 봉으로 찾는다.
	const ZONE_BASIS_AUTO = { '1m': '1h', '3m': '1h', '5m': '1h', '15m': '4h', '30m': '4h', '1h': '1d', '2h': '1d' };
	const ZONE_BASIS_CHOICES = [null, null, '1h', '4h', '1d'];
	const ZONE_BASIS_ORDER = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M'];
	const ZONE_BASIS_NAMES = { '1h': '1시간봉', '4h': '4시간봉', '1d': '일봉' };

	/** 지지·저항을 찾을 주기. 차트 주기와 같거나 짧으면 null(차트 봉을 그대로 쓴다). */
	function zoneBasis(p, interval) {
		const choice = Math.round(p.basis ?? 0);
		const wanted = choice === 0 ? ZONE_BASIS_AUTO[interval] : ZONE_BASIS_CHOICES[choice];
		if (!wanted || ZONE_BASIS_ORDER.indexOf(wanted) <= ZONE_BASIS_ORDER.indexOf(interval)) return null;
		return wanted;
	}

	/** 전환점을 모아 지지·저항 구간을 만든다. 구간의 from·last는 봉 시간이다. */
	function findZones(s, p, context) {
		const from = p.bars > 0 ? Math.max(0, s.n - p.bars) : 0;
		const result = { zones: [], skipWeekend: false, skipped: 0 };
		if (s.n - from < 10) return result;
		let low = Infinity;
		let high = -Infinity;
		let sum = 0;
		const hasVolume = s.v.slice(from).some(volume => volume > 0);
		const weight = i => (hasVolume ? s.v[i] : 1);
		for (let i = from; i < s.n; i++) {
			low = Math.min(low, s.l[i]);
			high = Math.max(high, s.h[i]);
			sum += weight(i);
		}
		if (!(high > low)) return result;

		// 지지·저항: 앞뒤 봉보다 높거나 낮은 전환점을 모아, 가까운 가격끼리 한 구간으로 묶는다.
		const span = Math.max(2, Math.round(p.pivot));
		const ranges = atr(s, 14);
		const moves = trueRange(s);
		const usual = sma(s.v, 20);
		const tolerance = (ranges[s.n - 1] ?? (high - low) * 0.01) * 0.6;
		// 주식 선물 토큰은 주말 전환점을 뺀다. 평소의 두 배가 넘는 움직임이나 거래량이 나온 봉만 남긴다.
		const skipWeekend = p.weekend === 1 || (p.weekend === 0 && isStockToken(context.info));
		result.skipWeekend = skipWeekend;
		const quietWeekend = (i) => {
			if (!skipWeekend) return false;
			const day = new Date((s.t[i] - (context.tzOffset ?? 0)) * 1000).getUTCDay();
			if (day !== 6 && day !== 0) return false;
			const bigMove = ranges[i] !== null && moves[i] >= 2 * ranges[i];
			const bigVolume = hasVolume && usual[i] !== null && usual[i] > 0 && s.v[i] >= 2 * usual[i];
			return !bigMove && !bigVolume;
		};
		const pivots = [];
		for (let i = Math.max(from, span); i < s.n - span; i++) {
			let isHigh = true;
			let isLow = true;
			for (let j = i - span; j <= i + span; j++) {
				if (s.h[j] > s.h[i]) isHigh = false;
				if (s.l[j] < s.l[i]) isLow = false;
			}
			if (!isHigh && !isLow) continue;
			if (quietWeekend(i)) {
				result.skipped++;
				continue;
			}
			// 그 봉의 거래량이 평소의 몇 배였는지. 거래가 터지며 돌아선 자리일수록 무겁게 본다.
			const burst = hasVolume && usual[i] !== null && usual[i] > 0 ? s.v[i] / usual[i] : 1;
			if (isHigh) pivots.push({ price: s.h[i], index: i, burst });
			if (isLow) pivots.push({ price: s.l[i], index: i, burst });
		}
		pivots.sort((a, b) => a.price - b.price);
		const groups = [];
		for (const pivot of pivots) {
			const group = groups[groups.length - 1];
			// 가까운 값이 줄줄이 이어져 구간이 한없이 넓어지지 않도록 폭에 한도를 둔다.
			if (group && pivot.price - group.high <= tolerance && pivot.price - group.low <= tolerance * 2.5) {
				group.high = pivot.price;
				group.touches++;
				group.burst += pivot.burst;
				group.from = Math.min(group.from, pivot.index);
				group.last = Math.max(group.last, pivot.index);
			}
			else groups.push({ low: pivot.price, high: pivot.price, touches: 1, burst: pivot.burst, from: pivot.index, last: pivot.index });
		}
		const close = context.close ?? s.c[s.n - 1];
		const unit = ranges[s.n - 1] ?? (high - low) * 0.01;
		// 같은 가격대가 여러 묶음으로 쪼개져 있으면 하나씩은 약해 보이지만 함께 보면 단단한 자리다.
		// 구간 가장자리에서 ATR 하나 안쪽의 전환점까지 닿은 횟수로 센다.
		const nearby = group => groups.reduce((count, other) => (other.high >= group.low - unit && other.low <= group.high + unit ? count + other.touches : count), 0);
		const zones = groups
			.filter(group => group.touches >= 2)
			.map((group) => {
				const pad = tolerance * 0.15;
				const zone = { low: group.low - pad, high: group.high + pad, touches: nearby(group), from: s.t[group.from], last: s.t[group.last] };
				// 구간 안을 잘게 나눠 어느 가격에 거래가 몰렸는지 본다.
				const cellStep = (zone.high - zone.low) / ZONE_CELLS;
				const cells = new Array(ZONE_CELLS).fill(0);
				for (let i = from; i < s.n; i++) {
					if (s.h[i] < zone.low || s.l[i] > zone.high) continue;
					const barSpan = s.h[i] - s.l[i];
					for (let cell = 0; cell < ZONE_CELLS; cell++) {
						const cellLow = zone.low + cell * cellStep;
						const overlap = Math.min(s.h[i], cellLow + cellStep) - Math.max(s.l[i], cellLow);
						if (barSpan === 0 ? s.c[i] >= cellLow && s.c[i] < cellLow + cellStep : overlap > 0) cells[cell] += barSpan === 0 ? weight(i) : weight(i) * overlap / barSpan;
					}
				}
				const traded = cells.reduce((a, b) => a + b, 0);
				const peak = Math.max(...cells);
				zone.cells = cells.map(value => (peak > 0 ? value / peak : 0));
				zone.core = zone.low + (cells.indexOf(peak) + 0.5) * cellStep;
				zone.share = sum > 0 ? traded / sum : 0;
				zone.burst = group.burst / group.touches;
				// 신뢰도: 닿은 횟수, 구간에 쌓인 거래의 밀도(가격 폭에 비해 얼마나 많이 거래됐나),
				// 전환점에서 터진 거래량, 최근에 닿았는지를 0~1로 맞춰 더한다.
				const density = zone.share / ((zone.high - zone.low) / (high - low));
				const parts = {
					touches: clamp(zone.touches / 8),
					volume: clamp(density / 2.5),
					burst: clamp((zone.burst - 0.5) / 2.5),
					recent: clamp((group.last - from) / (s.n - from)),
				};
				zone.reliability = hasVolume
					? 0.3 * parts.touches + 0.35 * parts.volume + 0.2 * parts.burst + 0.15 * parts.recent
					: 0.55 * parts.touches + 0.25 * parts.volume + 0.2 * parts.recent;
				zone.kind = close > zone.high ? 'support' : close < zone.low ? 'resistance' : 'inside';
				return zone;
			})
			.sort((a, b) => b.reliability - a.reliability);
		// 최소 신뢰도에 못 미치거나 닿은 횟수가 3번이 안 되는 구간은 그리지 않는다.
		// 신뢰도 순으로 보며, 이미 남긴 구간과 ATR 2.5배 안으로 붙은 구간은 같은 자리로 보고 버린다(겹쳐 쌓이지 않게).
		const floor = (p.minrel ?? 50) / 100;
		const gap = unit * 2.5;
		const apart = [];
		for (const zone of zones) {
			if (zone.reliability < floor) break;
			if (zone.touches < 3) continue;
			if (apart.some(other => zone.low - other.high < gap && other.low - zone.high < gap)) continue;
			apart.push(zone);
		}
		// 현재가 위(저항)와 아래(지지)에서 각각 절반까지, 현재가에 가까운 구간부터 둔다.
		// 신뢰도만 보면 멀리 떨어진 오래된 구간이 자리를 차지해 짧은 차트 화면에는 하나도 안 보인다.
		const limit = Math.max(1, Math.round(p.zones));
		const perSide = Math.ceil(limit / 2);
		const distance = zone => Math.max(zone.low - close, close - zone.high, 0);
		const taken = { support: 0, resistance: 0, inside: 0 };
		for (const zone of apart.sort((a, b) => distance(a) - distance(b))) {
			if (result.zones.length >= limit) break;
			if (zone.kind === 'inside' ? taken.inside >= 1 : taken[zone.kind] >= perSide) continue;
			taken[zone.kind]++;
			result.zones.push(zone);
		}
		return result;
	}

	function volumeZones(s, p, context = {}) {
		const from = p.bars > 0 ? Math.max(0, s.n - p.bars) : 0;
		const out = { poc: blank(s.n), vah: blank(s.n), val: blank(s.n) };
		if (s.n - from < 10) return out;
		let low = Infinity;
		let high = -Infinity;
		for (let i = from; i < s.n; i++) {
			low = Math.min(low, s.l[i]);
			high = Math.max(high, s.h[i]);
		}
		if (!(high > low)) return out;

		// 매물대: 봉마다 거래량을 그 봉의 저가~고가에 고르게 나눠 가격 칸에 쌓는다. 차트에 보이는 봉으로 만든다.
		const rows = Math.max(10, Math.min(200, Math.round(p.rows)));
		const step = (high - low) / rows;
		// 거래량이 없는 종목(지수·환율)은 봉 하나를 1로 쳐서 머문 시간을 대신 쌓는다.
		const hasVolume = s.v.slice(from).some(volume => volume > 0);
		const weight = i => (hasVolume ? s.v[i] : 1);
		const up = new Array(rows).fill(0);
		const down = new Array(rows).fill(0);
		for (let i = from; i < s.n; i++) {
			const first = Math.min(rows - 1, Math.floor((s.l[i] - low) / step));
			const last = Math.min(rows - 1, Math.floor((s.h[i] - low) / step));
			const share = weight(i) / (last - first + 1);
			const side = s.c[i] >= s.o[i] ? up : down;
			for (let row = first; row <= last; row++) side[row] += share;
		}
		const totals = up.map((value, row) => value + down[row]);
		const sum = totals.reduce((a, b) => a + b, 0);
		let pocRow = 0;
		for (let row = 1; row < rows; row++) {
			if (totals[row] > totals[pocRow]) pocRow = row;
		}
		// 가장 많이 거래된 칸에서 위아래로 넓혀 가며 전체의 일정 비율이 담기는 범위(밸류 에어리어)를 구한다.
		let bottom = pocRow;
		let top = pocRow;
		let inside = totals[pocRow];
		while (inside < sum * p.area / 100 && (bottom > 0 || top < rows - 1)) {
			const below = bottom > 0 ? totals[bottom - 1] : -1;
			const above = top < rows - 1 ? totals[top + 1] : -1;
			if (above >= below) inside += totals[++top];
			else inside += totals[--bottom];
		}

		// 지지·저항은 위 주기의 봉이 있으면 그것으로, 아직 받지 못했거나 필요 없으면 차트 봉으로 찾는다.
		const basis = context.basis;
		const close = s.c[s.n - 1];
		const useBasis = basis?.source && basis.source.n >= 10;
		const found = basis?.loading
			? { zones: [], skipWeekend: false, skipped: 0 }
			: findZones(useBasis ? basis.source : s, p, { ...context, close });
		// 구간의 시작 시간을 차트의 봉 번호로 바꾼다. 차트보다 앞선 구간은 왼쪽 끝부터 그린다.
		const indexAt = (time) => {
			let lo = 0;
			let hi = s.n - 1;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (s.t[mid] < time) lo = mid + 1;
				else hi = mid;
			}
			return lo;
		};
		// 위 주기의 구간은 그 주기의 봉 폭만큼 두꺼워 짧은 차트에서는 화면을 덮는다.
		// 구간 안에서 거래가 몰린 부분(가장 진한 칸의 60% 이상인 이웃 칸)만 남기고, 폭은 차트 봉 평균 변동폭(ATR)의 2배까지로 줄인다.
		const chartRange = useBasis ? atr(s, 14)[s.n - 1] : null;
		const narrow = (zone) => {
			if (!useBasis || !chartRange) return zone;
			const peak = zone.cells.indexOf(1);
			let first = peak;
			let last = peak;
			while (first > 0 && zone.cells[first - 1] >= 0.6) first--;
			while (last < zone.cells.length - 1 && zone.cells[last + 1] >= 0.6) last++;
			const cellStep = (zone.high - zone.low) / zone.cells.length;
			let low = zone.low + first * cellStep;
			let high = zone.low + (last + 1) * cellStep;
			let cells = zone.cells.slice(first, last + 1);
			const cap = chartRange * 2;
			if (high - low > cap) {
				low = Math.max(low, zone.core - cap / 2);
				high = Math.min(high, zone.core + cap / 2);
				cells = [1];
			}
			const kind = close > high ? 'support' : close < low ? 'resistance' : 'inside';
			return { ...zone, low, high, cells, kind, fullLow: zone.low, fullHigh: zone.high };
		};
		const zones = found.zones.map(zone => narrow({ ...zone, from: indexAt(zone.from), last: indexAt(zone.last) }));

		const level = value => s.c.map((unused, i) => (i >= from ? value : null));
		return {
			poc: level(low + step * (pocRow + 0.5)),
			vah: level(low + step * (top + 1)),
			val: level(low + step * bottom),
			$draw: { from, low, step, up, down, peak: totals[pocRow], pocRow, bottom, top, zones, hasVolume, skipWeekend: found.skipWeekend, skipped: found.skipped,
				basis: useBasis ? ZONE_BASIS_NAMES[basis.interval] ?? basis.interval : null, loading: basis?.loading === true },
		};
	}

	/** view = { width, height, priceY(가격), barX(봉 번호), formatPrice, font, text, up, down } */
	function drawVolumeZones(context, view, data, p) {
		const right = view.width;
		const widest = right * Math.min(60, Math.max(3, p.size)) / 100;
		context.save();
		context.font = `11px ${ view.font }`;
		context.textBaseline = 'middle';
		for (const zone of data.zones) {
			const top = view.priceY(zone.high);
			const bottom = view.priceY(zone.low);
			if (top === null || bottom === null) continue;
			const color = zone.kind === 'support' ? view.up : zone.kind === 'resistance' ? view.down : '#f5a623';
			const left = Math.max(0, view.barX(zone.from) ?? 0);
			// 신뢰도가 높을수록 진하게, 구간 안에서는 거래가 몰린 가격일수록 진하게 칠한다.
			const strength = 0.05 + 0.32 * zone.reliability;
			zone.cells.forEach((cell, i) => {
				const cellTop = view.priceY(zone.low + (zone.high - zone.low) * (i + 1) / zone.cells.length);
				const cellBottom = view.priceY(zone.low + (zone.high - zone.low) * i / zone.cells.length);
				if (cellTop === null || cellBottom === null) return;
				context.fillStyle = tint(color, strength * (0.35 + 0.65 * cell));
				context.fillRect(left, cellTop, right - left, Math.max(1, cellBottom - cellTop));
			});
			context.strokeStyle = tint(color, 0.25 + 0.6 * zone.reliability);
			context.lineWidth = 1;
			context.setLineDash([4, 3]);
			context.beginPath();
			context.moveTo(left, top);
			context.lineTo(right, top);
			context.moveTo(left, bottom);
			context.lineTo(right, bottom);
			context.stroke();
			context.setLineDash([]);
			// 구간 안에서 거래가 가장 많이 몰린 가격.
			const core = view.priceY(zone.core);
			if (core !== null) {
				context.strokeStyle = tint(color, 0.45 + 0.55 * zone.reliability);
				context.lineWidth = 1.5;
				context.beginPath();
				context.moveTo(left, core);
				context.lineTo(right, core);
				context.stroke();
			}
			const name = `${ zone.kind === 'support' ? '지지' : zone.kind === 'resistance' ? '저항' : '현재가 구간' }${ data.basis ? ` (${ data.basis })` : '' }`;
			context.fillStyle = tint(color, 0.6 + 0.4 * zone.reliability);
			context.textAlign = 'right';
			context.fillText(`${ name } ${ view.formatPrice(zone.low) } ~ ${ view.formatPrice(zone.high) } · 신뢰도 ${ Math.round(zone.reliability * 100) }% · ${ zone.touches }회 · 거래 ${ (zone.share * 100).toFixed(0) }% · 핵심 ${ view.formatPrice(zone.core) }`,
				right - widest - 10, top - 8);
			context.textAlign = 'left';
		}
		for (let row = 0; row < data.up.length; row++) {
			const amount = data.up[row] + data.down[row];
			if (amount <= 0) continue;
			const top = view.priceY(data.low + data.step * (row + 1));
			const bottom = view.priceY(data.low + data.step * row);
			if (top === null || bottom === null) continue;
			const height = Math.max(1, bottom - top - 1);
			const width = amount / data.peak * widest;
			const upWidth = width * data.up[row] / amount;
			// 밸류 에어리어 안쪽은 진하게, 바깥은 옅게.
			const alpha = row >= data.bottom && row <= data.top ? 0.55 : 0.25;
			context.fillStyle = tint(view.up, alpha);
			context.fillRect(right - upWidth, top + 0.5, upWidth, height);
			context.fillStyle = tint(view.down, alpha);
			context.fillRect(right - width, top + 0.5, width - upWidth, height);
			if (row === data.pocRow) {
				context.strokeStyle = '#f5a623';
				context.lineWidth = 1;
				context.strokeRect(right - width + 0.5, top + 0.5, width - 1, height);
			}
		}
		context.restore();
	}

	// 개인 지표: 이 프로그램에서 직접 만든 지표.
	customDefs.unshift(custom('vpsr', '매물대·지지저항', 'Volume Profile & Support/Resistance Zones', '매물대와 지지·저항 구간', 'volume profile 매물대 지지 저항 poc vah val 밸류 에어리어 구간 신뢰도', 'ChartDesk', true, 'price',
		[
			num('bars', '분석할 최근 봉 수 (0 = 전부)', 800, 0, 50),
			num('rows', '매물대 칸 수', 40, 10, 1),
			num('area', '밸류 에어리어 %', 70, 10, 1),
			num('size', '매물대 폭 (차트의 %)', 10, 3, 1),
			num('pivot', '전환점 좌우 봉 수', 5, 2, 1),
			num('zones', '지지·저항 구간 수 (위·아래 절반씩)', 6, 1, 1),
			num('minrel', '지지·저항 최소 신뢰도 % (낮추면 약한 구간도 보임)', 50, 0, 5),
			num('basis', '지지·저항 기준 주기 (0 자동 · 1 차트 주기 · 2 1시간 · 3 4시간 · 4 일봉)', 0, 0, 1),
			num('weekend', '주말 전환점 제외 (0 주식 토큰만 · 1 항상 · 2 안 함)', 0, 0, 1),
		],
		[line('poc', 'POC', '#f5a623', { width: 2 }), line('vah', 'VAH', '#a855f7'), line('val', 'VAL', '#a855f7')],
		volumeZones, { draw: drawVolumeZones, axisLabel: true, group: 'personal', basis: zoneBasis }));

	// ---------- ICT (시장 구조, 오더블록, FVG, 유동성, 프리미엄·디스카운트) ----------
	// ICT에서 쓰는 개념을 봉 데이터만으로 기계적으로 찾는다. 재량 판단을 대신하지는 못한다.

	// 첫 봉과 셋째 봉 사이의 가격 틈이 생긴 방향. 셋째 봉 마감 때 확정한다.
	function ictGapDirection(s, i, minimum = 0) {
		if (s.l[i] - s.h[i - 2] > minimum) return 1;
		if (s.l[i - 2] - s.h[i] > minimum) return -1;
		return 0;
	}

	function ictStructure(s, p) {
		const from = p.bars > 0 ? Math.max(0, s.n - p.bars) : 0;
		const out = { eq: blank(s.n), high: blank(s.n), low: blank(s.n) };
		const span = Math.max(2, Math.round(p.swing));
		const wide = span * 4;
		if (s.n - from < wide * 2 + 5) return out;
		const ranges = atr(s, 14);
		const usual = sma(s.v, 20);
		const isPivot = (index, width, side) => {
			if (index - width < from || index + width >= s.n) return false;
			for (let j = index - width; j <= index + width; j++) {
				if (side > 0 ? s.h[j] > s.h[index] : s.l[j] < s.l[index]) return false;
			}
			return true;
		};
		const breaks = [];
		const blocks = [];
		const gaps = [];
		const pools = [];
		const sweeps = [];
		const major = { high: null, low: null };
		let trend = 0;
		let lastHigh = null;
		let lastLow = null;

		// 스윙 고점 위에는 매수 스톱이, 저점 아래에는 매도 스톱이 쌓인다고 본다. 비슷한 높이의 고점(저점)은 하나로 묶는다.
		const addPool = (dir, price, index) => {
			const tolerance = (ranges[index] ?? 0) * 0.1;
			const same = pools.find(pool => !pool.done && pool.dir === dir && Math.abs(pool.price - price) <= tolerance);
			if (same) {
				same.count++;
				same.price = dir > 0 ? Math.max(same.price, price) : Math.min(same.price, price);
			}
			else pools.push({ dir, price, index, count: 1 });
		};
		// 구조를 깬 움직임이 시작된 봉. 상승 돌파면 그 구간에서 저가가 가장 낮은 봉, 하락 돌파면 고가가 가장 높은 봉.
		const addBlock = (dir, start, end) => {
			let origin = start;
			for (let j = start; j < end; j++) {
				if (dir > 0 ? s.l[j] < s.l[origin] : s.h[j] > s.h[origin]) origin = j;
			}
			blocks.push({ dir, top: s.h[origin], bottom: s.l[origin], index: origin, to: end, strength: usual[origin] > 0 ? s.v[origin] / usual[origin] : 1 });
		};

		for (let i = from; i < s.n; i++) {
			// 이미 찾은 구간이 이번 봉에서 소화됐는지 본다.
			for (const block of blocks) {
				if (!block.done && i > block.to && (block.dir > 0 ? s.l[i] < block.bottom : s.h[i] > block.top)) block.done = i;
			}
			for (const gap of gaps) {
				if (gap.done || i <= gap.index + 1) continue;
				if (gap.dir > 0) {
					if (s.l[i] <= gap.bottom) gap.done = i;
					else gap.top = Math.min(gap.top, s.l[i]);
				}
				else if (s.h[i] >= gap.top) gap.done = i;
				else gap.bottom = Math.max(gap.bottom, s.h[i]);
			}
			for (const pool of pools) {
				if (pool.done || !(pool.dir > 0 ? s.h[i] > pool.price : s.l[i] < pool.price)) continue;
				pool.done = i;
				// 넘겼다가 종가가 다시 안쪽으로 돌아오면 유동성만 걷어 간 것으로 본다.
				if (pool.dir > 0 ? s.c[i] < pool.price : s.c[i] > pool.price) sweeps.push({ index: i, price: pool.price, dir: pool.dir });
			}

			// 전환점은 좌우 봉이 다 지난 뒤에야 확정된다.
			const confirmed = i - span;
			if (isPivot(confirmed, span, 1)) {
				lastHigh = { price: s.h[confirmed], index: confirmed, broken: false };
				addPool(1, s.h[confirmed], confirmed);
			}
			if (isPivot(confirmed, span, -1)) {
				lastLow = { price: s.l[confirmed], index: confirmed, broken: false };
				addPool(-1, s.l[confirmed], confirmed);
			}
			if (isPivot(i - wide, wide, 1)) major.high = i - wide;
			if (isPivot(i - wide, wide, -1)) major.low = i - wide;

			// FVG: 세 봉 중 가운데 봉이 급하게 움직여 첫 봉과 셋째 봉 사이에 거래되지 않은 틈이 남은 곳.
			if (i - 2 >= from && ranges[i] !== null) {
				const dir = ictGapDirection(s, i, ranges[i] * 0.15);
				if (dir === 1 && s.c[i - 1] > s.o[i - 1]) gaps.push({ dir, top: s.l[i], bottom: s.h[i - 2], index: i - 1 });
				else if (dir === -1 && s.c[i - 1] < s.o[i - 1]) gaps.push({ dir, top: s.l[i - 2], bottom: s.h[i], index: i - 1 });
			}

			// 종가가 직전 스윙을 넘으면 구조 돌파. 추세와 같은 방향이면 BOS, 반대 방향이면 CHoCH.
			if (lastHigh && !lastHigh.broken && s.c[i] > lastHigh.price) {
				lastHigh.broken = true;
				breaks.push({ kind: trend < 0 ? 'CHoCH' : 'BOS', dir: 1, from: lastHigh.index, to: i, price: lastHigh.price });
				trend = 1;
				addBlock(1, lastHigh.index, i);
			}
			if (lastLow && !lastLow.broken && s.c[i] < lastLow.price) {
				lastLow.broken = true;
				breaks.push({ kind: trend > 0 ? 'CHoCH' : 'BOS', dir: -1, from: lastLow.index, to: i, price: lastLow.price });
				trend = -1;
				addBlock(-1, lastLow.index, i);
			}
		}

		// 딜링 레인지: 가장 최근의 큰 스윙 고점·저점 중 먼저 나온 것부터 지금까지의 고가와 저가.
		const start = Math.min(major.high ?? from, major.low ?? from);
		let top = -Infinity;
		let bottom = Infinity;
		for (let i = start; i < s.n; i++) {
			top = Math.max(top, s.h[i]);
			bottom = Math.min(bottom, s.l[i]);
		}
		const latest = (items, dir, count) => (Math.round(count) > 0 ? items.filter(item => !item.done && item.dir === dir).slice(-Math.round(count)) : []);
		const level = value => s.c.map((unused, i) => (i >= start ? value : null));
		const close = s.c[s.n - 1];
		return {
			eq: level((top + bottom) / 2),
			high: level(top),
			low: level(bottom),
			$draw: {
				start,
				top,
				bottom,
				trend,
				place: close > (top + bottom) / 2 ? 'premium' : 'discount',
				breaks: breaks.slice(-Math.max(1, Math.round(p.breaks))),
				blocks: [...latest(blocks, 1, p.blocks), ...latest(blocks, -1, p.blocks)],
				gaps: [...latest(gaps, 1, p.gaps), ...latest(gaps, -1, p.gaps)],
				pools: [...latest(pools, 1, p.pools), ...latest(pools, -1, p.pools)],
				sweeps: sweeps.slice(-4),
				counts: { blocks: blocks.length, gaps: gaps.length, breaks: breaks.length, sweeps: sweeps.length },
			},
		};
	}

	function drawIct(context, view, data) {
		const right = view.width;
		const x = index => Math.max(0, view.barX(index) ?? 0);
		const label = (text, at, y, color, align = 'right') => {
			context.fillStyle = color;
			context.textAlign = align;
			context.fillText(text, at, y);
		};
		context.save();
		context.font = `10px ${ view.font }`;
		context.textBaseline = 'middle';

		// 프리미엄(평형 위)과 디스카운트(평형 아래).
		const [top, middle, bottom] = [view.priceY(data.top), view.priceY((data.top + data.bottom) / 2), view.priceY(data.bottom)];
		if (top !== null && middle !== null && bottom !== null) {
			const left = x(data.start);
			context.fillStyle = tint(view.down, 0.045);
			context.fillRect(left, top, right - left, middle - top);
			context.fillStyle = tint(view.up, 0.045);
			context.fillRect(left, middle, right - left, bottom - middle);
			label('프리미엄 (비싼 구간)', left + 6, top + 10, tint(view.down, 0.8), 'left');
			label('디스카운트 (싼 구간)', left + 6, bottom - 10, tint(view.up, 0.8), 'left');
		}

		// FVG: 점선 테두리의 옅은 상자.
		for (const gap of data.gaps) {
			const [high, low] = [view.priceY(gap.top), view.priceY(gap.bottom)];
			if (high === null || low === null) continue;
			const color = gap.dir > 0 ? view.up : view.down;
			const left = x(gap.index);
			context.fillStyle = tint(color, 0.1);
			context.fillRect(left, high, right - left, Math.max(1, low - high));
			context.strokeStyle = tint(color, 0.55);
			context.lineWidth = 1;
			context.setLineDash([2, 3]);
			context.strokeRect(left + 0.5, high + 0.5, right - left - 1, Math.max(1, low - high));
			context.setLineDash([]);
			label(`${ gap.dir > 0 ? '상승' : '하락' } FVG ${ view.formatPrice(gap.bottom) } ~ ${ view.formatPrice(gap.top) }`, right - 6, (high + low) / 2, tint(color, 0.9));
		}

		// 오더블록: 실선 테두리의 상자. 그 봉에 거래가 많이 실렸을수록 진하게.
		for (const block of data.blocks) {
			const [high, low] = [view.priceY(block.top), view.priceY(block.bottom)];
			if (high === null || low === null) continue;
			const color = block.dir > 0 ? view.up : view.down;
			const left = x(block.index);
			const weight = clamp((block.strength - 0.5) / 2.5);
			context.fillStyle = tint(color, 0.12 + 0.28 * weight);
			context.fillRect(left, high, right - left, Math.max(2, low - high));
			context.strokeStyle = tint(color, 0.6 + 0.4 * weight);
			context.lineWidth = 1;
			context.strokeRect(left + 0.5, high + 0.5, right - left - 1, Math.max(2, low - high));
			label(`${ block.dir > 0 ? '매수' : '매도' } 오더블록 ${ view.formatPrice(block.bottom) } ~ ${ view.formatPrice(block.top) } · 거래량 ${ block.strength.toFixed(1) }배`,
				left + 6, high - 7, color, 'left');
		}

		// 유동성: 아직 건드리지 않은 스윙 고점·저점.
		for (const pool of data.pools) {
			const y = view.priceY(pool.price);
			if (y === null) continue;
			const left = x(pool.index);
			context.strokeStyle = '#38bdf8';
			context.lineWidth = pool.count > 1 ? 1.5 : 1;
			context.setLineDash([1, 4]);
			context.beginPath();
			context.moveTo(left, y);
			context.lineTo(right, y);
			context.stroke();
			context.setLineDash([]);
			const name = pool.dir > 0 ? '매수측 유동성' : '매도측 유동성';
			label(`${ name }${ pool.count > 1 ? ` · 같은 ${ pool.dir > 0 ? '고점' : '저점' } ${ pool.count }개` : '' } ${ view.formatPrice(pool.price) }`, right - 6, y + (pool.dir > 0 ? -7 : 7), '#38bdf8');
		}

		// 구조 돌파: 깨진 스윙에서 돌파 봉까지의 선.
		for (const item of data.breaks) {
			const y = view.priceY(item.price);
			if (y === null) continue;
			const color = item.dir > 0 ? view.up : view.down;
			const [left, end] = [x(item.from), x(item.to)];
			context.strokeStyle = color;
			context.lineWidth = 1;
			context.setLineDash(item.kind === 'CHoCH' ? [5, 3] : []);
			context.beginPath();
			context.moveTo(left, y);
			context.lineTo(end, y);
			context.stroke();
			context.setLineDash([]);
			label(item.kind, (left + end) / 2, y + (item.dir > 0 ? -7 : 7), color, 'center');
		}

		// 유동성 스윕.
		for (const sweep of data.sweeps) {
			const y = view.priceY(sweep.price);
			if (y === null) continue;
			label('스윕', x(sweep.index), y + (sweep.dir > 0 ? -9 : 9), '#38bdf8', 'center');
		}
		context.restore();
	}

	customDefs.splice(1, 0, custom('ict', 'ICT', 'ICT Structure, Order Blocks, FVG & Liquidity', 'ICT 시장 구조·오더블록·FVG·유동성', 'ict smc 오더블록 order block fvg fair value gap 유동성 bos choch 프리미엄 디스카운트 스마트머니', 'ChartDesk', true, 'price',
		[
			num('bars', '분석할 최근 봉 수 (0 = 전부)', 800, 0, 50),
			num('swing', '스윙 좌우 봉 수', 5, 2, 1),
			num('blocks', '오더블록 수 (방향별)', 3, 0, 1),
			num('gaps', 'FVG 수 (방향별)', 3, 0, 1),
			num('pools', '유동성 선 수 (방향별)', 3, 0, 1),
			num('breaks', '구조 돌파 표시 수', 6, 1, 1),
		],
		[line('eq', '평형 50%', '#9ca3af'), line('high', '레인지 상단', '#6b7280'), line('low', '레인지 하단', '#6b7280')],
		ictStructure, { draw: drawIct, group: 'personal' }));

	// ---------- 워뇨띠 환경 점검 ----------
	// 워뇨띠가 공개한 비트멕스 체결 기록(2018.3~2021.12, 144만 행)에서 포지션 3,184개를 복원하고,
	// 2019년 이후 비트코인·이더리움 포지션 914개의 진입 시점을 시간봉에 대조해 얻은 통계를 옮긴 것이다.
	// 진입 신호가 아니다. 지금 자리가 그의 수익이 몰렸던 환경인지, 손실이 몰렸던 환경인지를 보여 준다.

	// 그의 포지션이 좋은 성과를 냈던 세 가지 자리. 수치는 2019년 이후 비트코인·이더리움 포지션 통계이고,
	// 목표 거리는 그 자리에서 이긴 포지션들이 실제로 잡은 가격 이동(시간봉 ATR 배수)의 중앙값·상위 25%·상위 10%다.
	const WONYO_PLANS = {
		dip: { name: '눌림 롱', dir: 1, ladder: [0, 0.35, 0.7], targets: [0.6, 1.6, 2.3], stat: '평균 아래 ATR 1.5~3배에서의 롱 76개: 승률 79%, 손익비 4.6', size: '잔고의 0.6배(상위 25%도 1배)' },
		roll: { name: '꺾인 숏', dir: -1, ladder: [0, 0.3, 0.56], targets: [0.6, 1.2, 3.0], stat: '24시간 범위 아래쪽 40%에서의 숏 126개: 승률 79%, 손익비 6.0', size: '잔고의 0.9배(상위 25%도 1.3배)' },
		trend: { name: '추세 롱', dir: 1, ladder: [0, 0.45, 0.89], targets: [0.6, 1.3, 2.4], stat: '평균 위에서의 롱 149개: 승률 73%, 손익비 4.3', size: '잔고의 0.8배(상위 25%도 1.2배)' },
	};

	function wonyoRegime(s, p) {
		const day = 86400;
		const hour = 3600;
		const move = blank(s.n);
		const three = blank(s.n);
		const stretch = blank(s.n);
		const upper = blank(s.n);
		const lower = blank(s.n);
		const top = blank(s.n);
		const bottom = blank(s.n);
		const highs = [];
		const lows = [];
		const dayHighs = [];
		const dayLows = [];
		const marks = [];
		const spans = [];
		let week = 0;
		let third = 0;
		let yesterday = 0;
		let hot = null;
		// 봉을 아직 받지 못했으면 그릴 것이 없다.
		if (s.n === 0) return { move, three, $colors: { three: [] }, $draw: { spans: [], marks: [], lines: [], tones: [], upper, lower, top, bottom, events: [], plan: null } };
		let was = { chaseShort: false, chaseLong: false, crash: false };
		let plan = null;
		let before = { stretch: null, place: null };
		const events = [];

		// 봉 주기와 상관없이 같은 기준을 쓰도록 시간봉으로 묶어 20시간 평균과 시간봉 ATR을 구한다.
		const step = s.n > 1 ? s.t[s.n - 1] - s.t[s.n - 2] : 0;
		const hourly = step > 0 && step <= hour;
		const hours = [];
		let mean = null;
		let range = null;

		for (let i = 0; i < s.n; i++) {
			while (highs.length && s.h[highs[highs.length - 1]] <= s.h[i]) highs.pop();
			highs.push(i);
			while (lows.length && s.l[lows[lows.length - 1]] >= s.l[i]) lows.pop();
			lows.push(i);
			while (s.t[week] < s.t[i] - 7 * day) week++;
			while (highs[0] < week) highs.shift();
			while (lows[0] < week) lows.shift();
			while (s.t[third] < s.t[i] - 3 * day) third++;
			while (s.t[yesterday] < s.t[i] - day) yesterday++;
			// 직전 24시간의 고가와 저가 (지금 봉은 빼고).
			while (dayHighs.length && dayHighs[0] < yesterday) dayHighs.shift();
			while (dayLows.length && dayLows[0] < yesterday) dayLows.shift();
			const covered = s.t[i] - s.t[0];
			if (covered >= day && dayHighs.length && step <= day / 2) {
				top[i] = s.h[dayHighs[0]];
				bottom[i] = s.l[dayLows[0]];
			}
			while (dayHighs.length && s.h[dayHighs[dayHighs.length - 1]] <= s.h[i]) dayHighs.pop();
			dayHighs.push(i);
			while (dayLows.length && s.l[dayLows[dayLows.length - 1]] >= s.l[i]) dayLows.pop();
			dayLows.push(i);

			if (covered >= 6.5 * day && s.l[lows[0]] > 0) move[i] = (s.h[highs[0]] - s.l[lows[0]]) / s.l[lows[0]] * 100;
			if (covered >= 3 * day) three[i] = (s.c[i] / s.c[third] - 1) * 100;
			const drop = covered >= day ? (s.c[i] / s.c[yesterday] - 1) * 100 : null;

			if (hourly) {
				const stamp = Math.floor(s.t[i] / hour);
				const current = hours[hours.length - 1];
				if (current && current.stamp === stamp) {
					current.high = Math.max(current.high, s.h[i]);
					current.low = Math.min(current.low, s.l[i]);
					current.close = s.c[i];
				}
				else {
					// 시간이 넘어가면 방금 끝난 시간봉까지로 평균과 ATR을 다시 잡는다.
					if (hours.length >= 21) {
						mean = 0;
						range = 0;
						for (let j = hours.length - 20; j < hours.length; j++) mean += hours[j].close / 20;
						for (let j = hours.length - 14; j < hours.length; j++) {
							const before = hours[j - 1].close;
							range += Math.max(hours[j].high - hours[j].low, Math.abs(hours[j].high - before), Math.abs(hours[j].low - before)) / 14;
						}
					}
					hours.push({ stamp, high: s.h[i], low: s.l[i], close: s.c[i] });
				}
				if (mean !== null && range > 0) {
					stretch[i] = (s.c[i] - mean) / range;
					upper[i] = mean + p.stretch * range;
					lower[i] = mean - p.stretch * range;
				}
			}

			// 진행 중인 계획이 끝났는지 본다: 무효화 가격에 닿았거나, 마지막 목표에 닿았거나, 하루가 지났거나.
			if (plan && i > plan.index) {
				const hitStop = plan.dir > 0 ? s.l[i] <= plan.stop : s.h[i] >= plan.stop;
				const reached = plan.targets.filter(price => (plan.dir > 0 ? s.h[i] >= price : s.l[i] <= price)).length;
				plan.reached = Math.max(plan.reached, reached);
				if (hitStop) plan = null;
				else if (plan.reached === plan.targets.length || s.t[i] - plan.time > day) plan = null;
			}
			// 새로 그 자리에 들어선 봉에서 계획을 세운다. 평균과 ATR은 그 봉의 값으로 고정한다.
			const place = top[i] !== null && top[i] > bottom[i] ? (s.c[i] - bottom[i]) / (top[i] - bottom[i]) : null;
			if (stretch[i] !== null && before.stretch !== null) {
				let kind = null;
				if (before.stretch > -1.5 && stretch[i] <= -1.5 && stretch[i] > -p.stretch) kind = 'dip';
				else if (place !== null && before.place !== null && before.place > 0.4 && place <= 0.4 && stretch[i] < -0.5 && stretch[i] > -p.stretch) kind = 'roll';
				else if (place !== null && before.place !== null && before.place < 0.6 && place >= 0.6 && stretch[i] >= 0.5 && stretch[i] < p.stretch) kind = 'trend';
				if (kind) {
					const rule = WONYO_PLANS[kind];
					const entry = s.c[i];
					// 눌림 롱은 과열 경계(평균 - ATR 3배)를 넘어가면 접고, 나머지 둘은 20시간 평균을 되넘으면 접는다.
					const stop = kind === 'dip' ? mean - p.stretch * range : mean;
					const entries = rule.ladder.map(offset => entry - rule.dir * offset * range).filter(price => (rule.dir > 0 ? price > stop : price < stop));
					plan = { kind, dir: rule.dir, index: i, time: s.t[i], entries, targets: rule.targets.map(distance => entry + rule.dir * distance * range), stop, reached: 0, hot: move[i] !== null && move[i] >= p.vol };
					events.push({ index: i, kind, price: rule.dir > 0 ? s.l[i] : s.h[i] });
				}
			}
			before = { stretch: stretch[i], place };

			const isHot = move[i] !== null && move[i] >= p.vol;
			if (isHot && hot === null) hot = i;
			if (!isHot && hot !== null) {
				spans.push([hot, i - 1]);
				hot = null;
			}
			const now = {
				chaseShort: stretch[i] !== null && stretch[i] >= p.stretch,
				chaseLong: stretch[i] !== null && stretch[i] <= -p.stretch,
				crash: drop !== null && drop <= -p.crash,
			};
			if (now.chaseShort && !was.chaseShort) marks.push({ index: i, kind: 'chaseShort', price: s.h[i] });
			if (now.chaseLong && !was.chaseLong) marks.push({ index: i, kind: 'chaseLong', price: s.l[i] });
			if (now.crash && !was.crash) marks.push({ index: i, kind: 'crash', price: s.l[i] });
			was = now;
		}
		if (hot !== null) spans.push([hot, s.n - 1]);

		// 왼쪽 아래 글 상자: 지금 장 상태와, 롱·숏을 볼 가격대와 피할 가격대. tones는 줄마다의 색(up, down, warn, 없으면 기본).
		const last = s.n - 1;
		const close = s.c[last];
		const digits = close >= 1000 ? 1 : close >= 10 ? 2 : close >= 1 ? 4 : 6;
		const price = value => value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
		const lines = [];
		const tones = [];
		const say = (text, tone = null) => {
			lines.push(text);
			tones.push(tone);
		};
		if (move[last] === null) say('7일치 봉이 부족합니다. 주기를 올리거나 과거 봉을 더 불러오면 계산됩니다.');
		else {
			const value = move[last].toFixed(1);
			if (move[last] >= p.vol) say(`장 상태: 매매할 장 (7일 변동폭 ${ value }%) · 수익의 84%가 이런 장에서 나왔습니다.`, 'up');
			else if (move[last] >= p.quiet) say(`장 상태: 애매한 장 (7일 변동폭 ${ value }%) · 이런 장에서는 거의 본전이었습니다. 크기를 줄이세요.`, 'warn');
			else say(`장 상태: 쉬는 장 (7일 변동폭 ${ value }%) · 이런 장에서는 거의 매매하지 않았습니다.`, 'warn');
		}
		// 지금 자리에서 하지 말 것.
		if (stretch[last] !== null && stretch[last] >= p.stretch) say(`지금 숏 금지 · 급등 중(평균보다 ATR ${ stretch[last].toFixed(1) }배 위). 급등을 받아치는 숏이 가장 큰 손실원이었습니다.`, 'down');
		else if (stretch[last] !== null && stretch[last] <= -p.stretch) say(`지금 롱 금지 · 급락 중(평균보다 ATR ${ Math.abs(stretch[last]).toFixed(1) }배 아래). 떨어지는 칼날을 받는 롱은 손실 구간이었습니다.`, 'down');
		else if (top[last] !== null && close > top[last]) say('지금 숏 금지 · 24시간 고점을 넘은 자리입니다. 여기서 잡은 숏은 합계 손실이었습니다.', 'down');
		else if (top[last] !== null && close < bottom[last]) say('지금 롱 금지 · 24시간 저점을 깬 자리입니다. 여기서 잡은 롱은 합계 손실이었습니다.', 'down');
		if (three[last] !== null && Math.abs(three[last]) <= 2) say(`숏 자제 · 3일 등락 ${ three[last] >= 0 ? '+' : '' }${ three[last].toFixed(1) }%로 방향이 없습니다.`, 'warn');
		// 볼 만한 가격대: 성과가 좋았던 세 자리를 지금 가격으로 옮긴다.
		if (mean !== null && range > 0 && stretch[last] !== null) {
			const dipHigh = mean - 1.5 * range;
			const dipLow = mean - p.stretch * range;
			const inDip = close <= dipHigh && close > dipLow;
			say(`롱 타점(눌림): ${ price(dipLow) } ~ ${ price(dipHigh) }${ inDip ? ' · 지금 이 구간' : '' } · 승률 79%, 손익비 4.6`, inDip ? 'up' : null);
			if (top[last] !== null && top[last] > bottom[last]) {
				const width = top[last] - bottom[last];
				const rollLine = bottom[last] + 0.4 * width;
				const trendLine = bottom[last] + 0.6 * width;
				const inRoll = close <= rollLine && close >= bottom[last] && stretch[last] < -0.5;
				const inTrend = close >= trendLine && close <= top[last] && stretch[last] >= 0.5;
				say(`숏 타점(꺾임): ${ price(bottom[last]) } ~ ${ price(rollLine) }, 평균(${ price(mean) }) 아래일 때${ inRoll ? ' · 지금 이 구간' : '' } · 승률 79%, 손익비 6.0`, inRoll ? 'down' : null);
				say(`롱 타점(추세): ${ price(trendLine) } ~ ${ price(top[last]) }, 평균(${ price(mean) }) 위일 때${ inTrend ? ' · 지금 이 구간' : '' } · 승률 73%, 손익비 4.3`, inTrend ? 'up' : null);
			}
			say(`금지선: ${ price(upper[last]) } 위에서 숏 ✕ · ${ price(lower[last]) } 아래에서 롱 ✕`);
		}
		else if (!hourly) say('타점 가격대는 1시간 이하 주기에서 계산됩니다.');
		if (plan && p.plan >= 1) {
			const rule = WONYO_PLANS[plan.kind];
			const done = plan.reached ? ` (목표 ${ plan.reached }까지 도달)` : '';
			say(`진행 중: ${ rule.name } · 진입 ${ plan.entries.map(price).join(' / ') } · 목표 ${ plan.targets.map(price).join(' / ') }${ done } · 무효화 ${ price(plan.stop) } · 크기 ${ rule.size }`, rule.dir > 0 ? 'up' : 'down');
		}
		say('지킬 것: 이길 때만 추가(물타기 ✕) · 잔고 4배 이하 · 통계일 뿐, 기계적으로 따라 하면 본전 수준이었습니다.', 'muted');
		return {
			move,
			three,
			$colors: { three: signed(three) },
			// 조건 알림·백테스트·스크리너가 쓰는 타점 신호 전체(봉 번호와 종류).
			$signals: events.map(({ index, kind }) => ({ index, kind })),
			$draw: { spans: spans.slice(-40), marks: marks.slice(-60), lines, tones, upper, lower, top, bottom, events: p.plan >= 1 ? events.slice(-80) : [], plan: p.plan >= 1 && plan ? { ...plan, name: WONYO_PLANS[plan.kind].name } : null },
		};
	}

	function drawWonyo(context, view, data) {
		context.save();
		context.font = `11px ${ view.font }`;
		context.textBaseline = 'middle';
		const x = index => view.barX(index);
		// 고변동 구간은 바탕을 옅게 칠한다.
		for (const [from, to] of data.spans) {
			const [left, right] = [x(from), x(to)];
			if (left === null || right === null || right < 0 || left > view.width) continue;
			context.fillStyle = 'rgba(245, 166, 35, 0.07)';
			context.fillRect(Math.max(0, left), 0, Math.min(view.width, right) - Math.max(0, left) + 1, view.height);
		}
		// 과열 경계: 20시간 평균에서 ATR 배수만큼 떨어진 선. 이 밖에서 반대로 받아친 매매가 손실이었다.
		const trace = (values, color, dash) => {
			context.strokeStyle = color;
			context.lineWidth = 1;
			context.setLineDash(dash);
			context.beginPath();
			let drawing = false;
			let end = null;
			for (let i = 0; i < values.length; i++) {
				const at = x(i);
				const y = values[i] === null ? null : view.priceY(values[i]);
				if (at === null || y === null || at < -20 || at > view.width + 20) {
					drawing = false;
					continue;
				}
				if (drawing) context.lineTo(at, y);
				else context.moveTo(at, y);
				drawing = true;
				end = { at, y };
			}
			context.stroke();
			context.setLineDash([]);
			return end;
		};
		const labelAt = (end, text, color, offset) => {
			if (!end) return;
			context.fillStyle = color;
			context.textAlign = 'right';
			context.fillText(text, Math.min(view.width - 6, end.at - 6), end.y + offset);
		};
		labelAt(trace(data.upper, view.down, [5, 4]), '이 위에서의 숏: 합계 손실', view.down, -8);
		labelAt(trace(data.lower, view.up, [5, 4]), '이 아래에서의 롱: 합계 손실', view.up, 8);
		trace(data.top, 'rgba(160, 160, 160, 0.6)', [1, 4]);
		trace(data.bottom, 'rgba(160, 160, 160, 0.6)', [1, 4]);

		context.textAlign = 'center';
		for (const mark of data.marks) {
			const [at, y] = [x(mark.index), view.priceY(mark.price)];
			if (at === null || y === null || at < 0 || at > view.width) continue;
			if (mark.kind === 'chaseShort') {
				context.fillStyle = view.down;
				context.fillText('✕ 추격 숏 주의', at, y - 12);
			}
			else {
				context.fillStyle = mark.kind === 'crash' ? '#f5a623' : view.up;
				context.fillText(mark.kind === 'crash' ? '▲ 하루 급락' : '✕ 추격 롱 주의', at, y + 12);
			}
		}
		// 그 자리에 들어선 봉.
		for (const event of data.events) {
			const [at, y] = [x(event.index), view.priceY(event.price)];
			if (at === null || y === null || at < 0 || at > view.width) continue;
			const long = event.kind !== 'roll';
			context.fillStyle = long ? view.up : view.down;
			context.fillText(event.kind === 'dip' ? '▲눌림' : event.kind === 'trend' ? '▲추세' : '▼꺾임', at, y + (long ? 12 : -12));
		}
		// 진행 중인 계획: 진입 사다리(실선), 목표(파선), 무효화(점선).
		if (data.plan) {
			const plan = data.plan;
			const left = Math.max(0, x(plan.index) ?? 0);
			const color = plan.dir > 0 ? view.up : view.down;
			const against = plan.dir > 0 ? view.down : view.up;
			const level = (price, stroke, dash, text, width = 1) => {
				const y = view.priceY(price);
				if (y === null) return;
				context.strokeStyle = stroke;
				context.lineWidth = width;
				context.setLineDash(dash);
				context.beginPath();
				context.moveTo(left, y);
				context.lineTo(view.width, y);
				context.stroke();
				context.setLineDash([]);
				context.textAlign = 'right';
				const label = `${ text } ${ view.formatPrice(price) }`;
				const size = context.measureText(label).width;
				context.fillStyle = 'rgba(0, 0, 0, 0.65)';
				context.fillRect(view.width - size - 12, y - 8, size + 8, 16);
				context.fillStyle = stroke;
				context.fillText(label, view.width - 8, y);
			};
			plan.entries.forEach((price, i) => level(price, view.text, [], `${ plan.name } 진입 ${ i + 1 }`, i === 0 ? 1.5 : 1));
			const notes = ['절반이 여기까지', '상위 25%', '상위 10%'];
			plan.targets.forEach((price, i) => level(price, color, [6, 4], `목표 ${ i + 1 }${ i < plan.reached ? ' ✓' : '' } (${ notes[i] })`));
			level(plan.stop, against, [2, 3], '무효화');
		}
		drawIndicatorNotes(context, view, data);
		context.restore();
	}

	// 차트 아래에 현재 상태나 주기 주의를 표시한다.
	function drawIndicatorNotes(context, view, data) {
		if (!data.lines?.length) return;
		context.textAlign = 'left';
		// 좁은 화면(휴대폰)에서는 글자를 줄이지 않고 줄을 바꾼다.
		const room = Math.min(view.width - 40, 760);
		const colors = { up: view.up, down: view.down, warn: '#f5a623', muted: 'rgba(200, 200, 200, 0.75)' };
		const rows = [];
		data.lines.forEach((text, i) => {
			const color = colors[data.tones?.[i]] ?? view.text;
			let row = '';
			for (const word of text.split(' ')) {
				const next = row ? `${ row } ${ word }` : word;
				if (row && context.measureText(next).width > room) {
					rows.push({ text: row, color });
					row = `  ${ word }`;
				}
				else row = next;
			}
			rows.push({ text: row, color });
		});
		const width = Math.max(...rows.map(row => context.measureText(row.text).width)) + 16;
		const top = view.height - rows.length * 16 - 14;
		context.fillStyle = 'rgba(0, 0, 0, 0.6)';
		context.fillRect(8, top, width, rows.length * 16 + 8);
		rows.forEach((row, i) => {
			context.fillStyle = row.color;
			context.fillText(row.text, 16, top + 12 + i * 16);
		});
	}

	customDefs.splice(2, 0, custom('wonyo', 'GOSU 지표', 'GOSU Indicator', 'GOSU 지표', 'gosu 고수 워뇨띠 변동성 역추세 급등 급락 환경 레짐 추격', '공개 거래내역(비트멕스 2018~2021) 직접 분석', false, 'osc',
		[
			num('vol', '고변동 기준 (7일 변동폭 %)', 15, 1, 1),
			num('quiet', '저변동 기준 (7일 변동폭 %)', 7, 1, 1),
			num('stretch', '과열 기준 (20시간 평균에서 ATR 배수)', 3, 0.5, 0.5),
			num('crash', '하루 급락 기준 (%)', 10, 1, 1),
			num('plan', '진입·목표선 표시 (1 켬 · 0 끔)', 1, 0, 1),
		],
		[line('move', '7일 변동폭 %', '#f5a623', { width: 2 }), hist('three', '3일 등락 %')],
		wonyoRegime, { draw: drawWonyo, drawSeriesKeys: ['upper', 'lower', 'top', 'bottom'], group: 'personal', levels: [15, 7] }));

	// ---------- 커스텀 지표: TradingView 인기 공개 스크립트 ----------
	// 위와 같이 공개된 계산식을 다시 구현한 것이다. 원본은 TradingView 공개 라이브러리에서 좋아요·부스트가 많은 오픈 소스 지표다.
	// 차트 위에 표시를 남기는 지표(신호, 상자, 추세선)는 drawShapes로 그린다.

	/** Pine의 pivothigh/pivotlow. 고점·저점이 확인되는 봉(오른쪽으로 right봉 뒤)에 그 값을 둔다. */
	function pivots(x, left, right, high) {
		const out = blank(x.length);
		for (let i = left + right; i < x.length; i++) {
			const at = i - right;
			const value = x[at];
			if (value === null) continue;
			let found = true;
			for (let j = at - left; j <= at + right && found; j++) {
				if (j === at || x[j] === null) continue;
				found = high ? (j < at ? value > x[j] : value >= x[j]) : (j < at ? value < x[j] : value <= x[j]);
			}
			if (found) out[i] = value;
		}
		return out;
	}

	/** 빈 자리를 직전 값으로 채운다 (Pine의 fixnan). */
	const carry = (x) => {
		let last = null;
		return x.map(value => (value === null ? last : (last = value)));
	};
	const crossUp = (a, b, i) => i > 0 && a[i] !== null && b[i] !== null && a[i - 1] !== null && b[i - 1] !== null && a[i] > b[i] && a[i - 1] <= b[i - 1];
	const crossDown = (a, b, i) => crossUp(b, a, i);
	/** 직전 값보다 오르면 up, 내리면 down, 같으면 앞의 색을 잇는다. */
	function slopeColors(x, back = 1, up = UP, down = DOWN) {
		let color = up;
		return x.map((value, i) => {
			if (value === null) return null;
			const before = x[i - back];
			if (i >= back && before !== null && value !== before) color = value > before ? up : down;
			return color;
		});
	}

	function hull(x, n) {
		const half = wma(x, Math.max(1, Math.floor(n / 2)));
		return wma(zip(half, wma(x, n), (fast, slow) => 2 * fast - slow), Math.max(1, Math.round(Math.sqrt(n))));
	}

	/** 틸슨 T3: 지수 이동평균 여섯 번을 계수로 섞는다. */
	function tillson(x, n, a) {
		const e1 = ema(x, n);
		const e2 = ema(e1, n);
		const e3 = ema(e2, n);
		const e4 = ema(e3, n);
		const e5 = ema(e4, n);
		const e6 = ema(e5, n);
		const c1 = -(a ** 3);
		const c2 = 3 * a ** 2 + 3 * a ** 3;
		const c3 = -6 * a ** 2 - 3 * a - 3 * a ** 3;
		const c4 = 1 + 3 * a + a ** 3 + 3 * a ** 2;
		return e6.map((value, i) => (value === null ? null : c1 * value + c2 * e5[i] + c3 * e4[i] + c4 * e3[i]));
	}

	const volumeAverage = (s, x, n) => zip(sma(x.map((value, i) => (value === null ? null : value * s.v[i])), n), sma(s.v, n), (money, volume) => (volume === 0 ? null : money / volume));
	const MA_TYPES = '1 SMA · 2 EMA · 3 WMA · 4 HMA · 5 VWMA · 6 RMA · 7 TEMA · 8 T3';
	/** 설정의 번호로 고르는 이동평균. */
	function movingBy(type, s, x, n) {
		switch (Math.round(type)) {
			case 2: return ema(x, n);
			case 3: return wma(x, n);
			case 4: return hull(x, n);
			case 5: return volumeAverage(s, x, n);
			case 6: return rma(x, n);
			case 7: {
				const one = ema(x, n);
				const two = ema(one, n);
				const three = ema(two, n);
				return one.map((value, i) => (three[i] === null ? null : 3 * value - 3 * two[i] + three[i]));
			}
			case 8: return tillson(x, n, 0.7);
			default: return sma(x, n);
		}
	}

	const pivotDots = (k, label, back) => ({ k, label, type: 'dots', color: '#9ca3af', fixedColor: true, shift: back });


	function drawTradeRanges(context, view, trades, paint, labels, showLabels, price) {
		for (const trade of trades) {
			const ax = view.barX(trade.from), bx = view.barX(trade.to);
			if (ax === null || bx === null || bx < 0 || ax > view.width) continue;
			const ay = view.priceY(trade.entry), by = view.priceY(trade.endPrice);
			if (ay === null || by === null) continue;
			const gain = trade.dir * (trade.endPrice - trade.entry) / trade.entry * 100;
			const color = paint(gain > 0 ? '#3b82f6' : gain < 0 ? '#ef4444' : '#9ca3af');
			context.fillStyle = tint(color, 0.12);
			context.fillRect(ax, Math.min(ay, by), Math.max(2, bx - ax), Math.max(2, Math.abs(by - ay)));
			context.strokeStyle = color;
			context.lineWidth = 1;
			context.setLineDash([4, 3]);
			context.beginPath();
			context.moveTo(ax, ay);
			context.lineTo(bx, by);
			context.stroke();
			context.setLineDash([]);
			const priority = trade === trades.at(-1);
			if ((showLabels || priority) && trade.open && bx <= view.width) {
				const text = '보유 중 ' + (trade.dir > 0 ? '매수가 ' : '진입가 ') + price(trade.entry) + ' · ' + (gain >= 0 ? '+' : '') + gain.toFixed(1) + '%';
				labels.push({ x: bx, y: by - 12, text, color, priority, pill: true, below: false });
			}
		}
	}

	function drawStrategyLabels(context, view, labels) {
		const placed = [];
		context.font = `bold 11px ${ view.font }`;
		context.textAlign = 'center';
		for (const label of labels.sort((a, b) => Number(!!b.priority) - Number(!!a.priority))) {
			const width = Math.min(view.width, context.measureText(label.text).width + 12);
			const preferred = Math.max(0, Math.min(view.width - width, label.x - width / 2));
			const positions = [preferred];
			if (label.priority) {
				// 필수 라벨이 두 줄을 모두 차지하면 가장 가까운 옆자리도 확인한다.
				const sides = placed.flatMap(r => [r.left - width - 2, r.right + 2]);
				positions.push(...sides.filter(x => x >= 0 && x + width <= view.width)
					.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred)));
			}
			let slot;
			for (const left of positions) {
				const right = left + width;
				const y = [label.y, label.y + (label.below ? 21 : -21)].find(y =>
					placed.every(r => right + 2 <= r.left || left >= r.right + 2 || Math.abs(y - r.y) >= 21));
				if (y !== undefined) {
					slot = { left, right, y };
					break;
				}
			}
			if (!slot) continue;
			placed.push(slot);
			const { left, y } = slot;
			context.fillStyle = label.color;
			if (label.pill) {
				context.beginPath();
				context.roundRect(left, y - 9, width, 18, 9);
				context.fill();
				context.fillStyle = 'rgba(0,0,0,0.34)';
				context.fill();
				context.fillStyle = '#fff';
			}
			context.fillText(label.text, left + width / 2, y, Math.max(1, width - 12));
		}
	}

	/** 선으로 그릴 수 없는 부분(신호 표시, 상자, 선분)을 가격 차트 위에 그린다. 색은 'up'/'down'이면 화면의 상승·하락 색을 쓴다. */
	function drawShapes(context, view, data) {
		const paint = color => (color === 'up' ? view.up : color === 'down' ? view.down : color);
		const x = index => view.barX(index);
		context.save();
		context.font = `10px ${ view.font }`;
		context.textBaseline = 'middle';
		const labels = [];
		const showLabels = data.trades && (data.trades.length || data.marks?.length) && Math.abs(x(1) - x(0)) >= 12;
		const price = value => view.formatPrice?.(value) ?? bulldanFormat(value, 'price', data.pricePrecision);
		if (data.trades) drawTradeRanges(context, view, data.trades, paint, labels, showLabels, price);
		for (const box of data.boxes ?? []) {
			const [top, bottom, from] = [view.priceY(box.top), view.priceY(box.bottom), x(box.from)];
			if (top === null || bottom === null || from === null) continue;
			const to = box.to === null || box.to === undefined ? view.width : x(box.to);
			const left = Math.max(0, from);
			if (to === null || to <= left || left > view.width) continue;
			const color = paint(box.color);
			context.fillStyle = tint(color, box.alpha ?? 0.14);
			context.fillRect(left, Math.min(top, bottom), Math.min(view.width, to) - left, Math.max(1, Math.abs(bottom - top)));
			if (box.text) {
				context.fillStyle = tint(color, 0.9);
				context.textAlign = 'right';
				context.fillText(box.text, Math.min(view.width, to) - 4, (top + bottom) / 2);
			}
		}
		for (const seg of data.segs ?? []) {
			const [ax, ay, bx, by] = [x(seg.a), view.priceY(seg.pa), x(seg.b), view.priceY(seg.pb)];
			if (ax === null || ay === null || bx === null || by === null) continue;
			if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > view.width) continue;
			context.strokeStyle = paint(seg.color);
			context.lineWidth = seg.width ?? 1;
			context.setLineDash(seg.dash ?? []);
			context.beginPath();
			context.moveTo(ax, ay);
			context.lineTo(bx + (ax === bx && ay === by && seg.point ? 4 : 0), by);
			context.stroke();
			context.setLineDash([]);
			if (seg.text && data.trades) {
				if (bx >= 0 && bx <= view.width) labels.push({ x: bx, y: by + 12, text: seg.text + ' ' + price(seg.pb), color: paint(seg.color), below: true, priority: true, pill: true });
			}
			else if (seg.text) {
				context.fillStyle = paint(seg.color);
				context.textAlign = 'left';
				context.fillText(seg.text, Math.min(view.width - 40, bx + 4), by + (seg.textUp ? -8 : 8));
			}
		}
		context.textAlign = 'center';
		for (const mark of data.marks ?? []) {
			if (mark.style === 'pill' || mark.style === 'star') {
				const at = x(mark.i), y = view.priceY(mark.anchor);
				if (at === null || y === null || at < 0 || at > view.width) continue;
				const sign = mark.below ? 1 : -1, tip = y + sign * 5;
				const color = paint(mark.color), star = mark.style === 'star';
				const size = star ? 4 : 6;
				context.fillStyle = color;
				context.beginPath();
				context.moveTo(at, tip);
				context.lineTo(at - size, tip + sign * 8);
				context.lineTo(at + size, tip + sign * 8);
				context.closePath();
				context.fill();
				const priority = mark.tradeIndex !== undefined && mark.tradeIndex === data.trades.length - 1;
				if (showLabels || priority) {
					const text = star ? mark.label : mark.label + ' ' + price(mark.price) + (mark.exit ? ' ' + mark.text : '');
					labels.push({ x: at, y: tip + sign * 20, text, color, below: mark.below, priority, pill: !star });
				}
				continue;
			}
			const [at, y] = [x(mark.i), view.priceY(mark.price)];
			if (at === null || y === null || at < -10 || at > view.width + 10) continue;
			const color = paint(mark.color ?? (mark.dir > 0 ? 'up' : 'down'));
			const tip = y + (mark.dir > 0 ? 1 : -1) * (6 + (mark.offset ?? 0));
			context.fillStyle = color;
			context.beginPath();
			context.moveTo(at, tip);
			context.lineTo(at - 4, tip + (mark.dir > 0 ? 7 : -7));
			context.lineTo(at + 4, tip + (mark.dir > 0 ? 7 : -7));
			context.closePath();
			context.fill();
			if (mark.text) context.fillText(mark.text, at, tip + (mark.dir > 0 ? 15 : -15));
			if (mark.subtitle) context.fillText(mark.subtitle, at, tip + (mark.dir > 0 ? 28 : -28), view.width - 12);
		}
		if (labels.length) drawStrategyLabels(context, view, labels);
		drawIndicatorNotes(context, view, data);
		context.restore();
	}

	const shapes = extra => ({ draw: drawShapes, ...extra });
	const lastOf = (list, n) => (n >= 1 ? list.slice(-Math.round(n)) : []);

	// 히스토그램 네 가지 색: 0 위에서 커지면 진한 청록, 줄면 파랑, 0 아래에서 커지면 빨강, 줄면 자주.
	const fourColors = (x, colors = ['#26c6da', '#1e88e5', '#ef5350', '#a21caf']) => x.map((value, i) => {
		if (value === null) return null;
		const before = x[i - 1] ?? value;
		return value >= 0 ? (value >= before ? colors[0] : colors[1]) : (value <= before ? colors[2] : colors[3]);
	});

	const communityDefs = [
		custom('cmmacd', 'CM MACD', 'CM_MacD_Ult_MTF', 'CM MACD 얼티밋', 'cm macd chrismoody 4색 히스토그램 교차', 'ChrisMoody', false, 'price',
			[num('fast', '단기', 12), num('slow', '장기', 26), num('signal', '시그널 (단순평균)', 9)],
			[hist('hist', '히스토그램'), colored('macd', 'MACD'), line('signal', '시그널', '#facc15', { width: 2 }),
				{ k: 'cross', label: '교차', type: 'dots', color: '#e5e7eb', fixedColor: true }],
			(s, p) => {
				const macd = zip(ema(s.c, p.fast), ema(s.c, p.slow), (fast, slow) => fast - slow);
				const signal = sma(macd, p.signal);
				const bars = zip(macd, signal, (a, b) => a - b);
				const cross = bars.map((value, i) => (value !== null && bars[i - 1] !== null && i > 0 && Math.sign(value) !== Math.sign(bars[i - 1]) ? macd[i] : null));
				const side = bars.map(value => (value === null ? null : value >= 0 ? UP : DOWN));
				return { hist: bars, macd, signal, cross, $colors: { hist: fourColors(bars), macd: side, cross: side } };
			}, { signals: [['up', '상승 교차', out => out.cross.map((value, i) => Number.isFinite(value) && out.$colors.cross[i] === UP)], ['down', '하락 교차', out => out.cross.map((value, i) => Number.isFinite(value) && out.$colors.cross[i] === DOWN)]], levels: [0] }),
		custom('bbrsi', 'BB+RSI', 'Bollinger + RSI, Double Strategy', '볼린저 + RSI 이중 전략', 'bollinger rsi double strategy chartart 매수 매도', 'ChartArt', true, 'price',
			[num('rsi', 'RSI 기간', 6), num('level', 'RSI 기준선', 50), length(200, 'BB 기간'), num('mult', 'BB 승수', 2, 0.1, 0.1)],
			[line('basis', '중심선', '#f59e0b'), line('upper', '상단', '#ef4444'), line('lower', '하단', '#22c55e')],
			(s, p) => {
				const basis = sma(s.c, p.length);
				const dev = stdev(s.c, p.length);
				const upper = zip(basis, dev, (mid, d) => mid + p.mult * d);
				const lower = zip(basis, dev, (mid, d) => mid - p.mult * d);
				const strength = rsi(s.c, p.rsi);
				const level = s.c.map(() => p.level);
				// RSI가 기준선을 넘는 봉에 가격도 밴드 밖에서 안으로(또는 안에서 밖으로) 넘어올 때만 신호를 낸다.
				const marks = [];
				for (let i = 1; i < s.n; i++) {
					if (crossUp(strength, level, i) && crossUp(s.c, lower, i)) marks.push({ i, price: s.l[i], dir: 1, text: '매수' });
					if (crossDown(strength, level, i) && crossDown(s.c, upper, i)) marks.push({ i, price: s.h[i], dir: -1, text: '매도' });
				}
				return { basis, upper, lower, $signalMarks: marks, $draw: { marks: marks.slice(-200) } };
			}, shapes({ signals: markSignals('매수', '매도') })),
		custom('cmultma', 'CM MA', 'CM_Ultimate_MA_MTF_V2', 'CM 얼티밋 이동평균', 'cm ultimate ma chrismoody 이평 색 기울기', 'ChrisMoody', true, 'price',
			[num('type', `종류 (${ MA_TYPES })`, 1), length(20), num('back', '기울기 비교 봉 수', 2), num('type2', '두 번째 선 종류 (0 = 끔)', 0, 0), num('length2', '두 번째 선 기간', 50)],
			[colored('ma', '이동평균'), colored('ma2', '두 번째 선', 1)],
			(s, p) => {
				const ma = movingBy(p.type, s, s.c, p.length);
				const ma2 = p.type2 >= 1 ? movingBy(p.type2, s, s.c, p.length2) : blank(s.n);
				return { ma, ma2, $colors: { ma: slopeColors(ma, p.back), ma2: slopeColors(ma2, p.back) } };
			}, { signals: colorSignals('ma'), axisLabel: true }),
		custom('tma', 'TMA', 'TMA Overlay', 'TMA 오버레이', 'tma overlay smma 21 50 100 200 장악형 engulfing arty', 'ArtyFXC', true, 'price',
			[num('one', '1번 기간', 21), num('two', '2번 기간', 50), num('three', '3번 기간', 100), num('four', '4번 기간', 200), num('engulf', '장악형 캔들 표시 (1 켬 · 0 끔)', 1, 0)],
			[line('one', 'SMMA 1', '#e5e7eb'), line('two', 'SMMA 2', '#22c55e'), line('three', 'SMMA 3', '#f59e0b'), line('four', 'SMMA 4', '#ef4444', { width: 2 })],
			(s, p) => {
				const marks = [];
				if (p.engulf >= 1) {
					for (let i = 1; i < s.n; i++) {
						if (s.c[i] > s.o[i] && s.o[i - 1] > s.c[i - 1] && s.c[i] >= s.o[i - 1] && s.o[i] <= s.c[i - 1]) marks.push({ i, price: s.l[i], dir: 1 });
						if (s.c[i] < s.o[i] && s.o[i - 1] < s.c[i - 1] && s.c[i] <= s.o[i - 1] && s.o[i] >= s.c[i - 1]) marks.push({ i, price: s.h[i], dir: -1 });
					}
				}
				return { one: rma(s.c, p.one), two: rma(s.c, p.two), three: rma(s.c, p.three), four: rma(s.c, p.four), $signalMarks: marks, $draw: { marks: marks.slice(-300) } };
			}, shapes({ signals: markSignals('상승 장악형', '하락 장악형') })),
		custom('srbreaks', 'S/R Breaks', 'Support and Resistance Levels with Breaks', '지지·저항 돌파', 'support resistance levels breaks luxalgo 지지 저항 돌파 거래량', 'LuxAlgo', true, 'price',
			[num('left', '왼쪽 봉 수', 15), num('right', '오른쪽 봉 수', 15), num('volume', '거래량 오실레이터 기준 (%)', 20, 0)],
			[line('resistance', '저항', '#ef4444', { width: 2, shift: p => -(p.right + 1) }), line('support', '지지', '#3b82f6', { width: 2, shift: p => -(p.right + 1) })],
			(s, p) => {
				const resistance = lag(carry(pivots(s.h, p.left, p.right, true)), 1);
				const support = lag(carry(pivots(s.l, p.left, p.right, false)), 1);
				const short = ema(s.v, 5);
				const long = ema(s.v, 10);
				const osc = zip(short, long, (a, b) => (b === 0 ? 0 : 100 * (a - b) / b));
				const marks = [];
				for (let i = 1; i < s.n; i++) {
					const loud = osc[i] !== null && osc[i] > p.volume;
					if (crossUp(s.c, resistance, i)) {
						if (s.o[i] - s.l[i] > s.c[i] - s.o[i]) marks.push({ i, price: s.l[i], dir: 1, text: '꼬리', color: '#22c55e' });
						else if (loud) marks.push({ i, price: s.l[i], dir: 1, text: 'B' });
					}
					if (crossDown(s.c, support, i)) {
						if (s.o[i] - s.c[i] < s.h[i] - s.o[i]) marks.push({ i, price: s.h[i], dir: -1, text: '꼬리', color: '#f97316' });
						else if (loud) marks.push({ i, price: s.h[i], dir: -1, text: 'B' });
					}
				}
				return { resistance, support, $signalMarks: marks, $draw: { marks: marks.slice(-200) } };
			}, shapes({ signals: markSignals('상승 돌파', '하락 돌파', true) })),
		custom('wae', 'WAE', 'Waddah Attar Explosion', '와다 아타르 익스플로전', 'waddah attar explosion wae 폭발 데드존', 'LazyBear', false, 'osc',
			[num('sensitivity', '민감도', 150), num('fast', 'MACD 단기', 20), num('slow', 'MACD 장기', 40), num('channel', 'BB 기간', 20), num('mult', 'BB 승수', 2, 0.1, 0.1)],
			[hist('up', '상승 힘'), hist('down', '하락 힘'), line('explosion', '폭발선', '#d2691e', { width: 2 }), line('dead', '데드존', '#3b82f6')],
			(s, p) => {
				const macd = zip(ema(s.c, p.fast), ema(s.c, p.slow), (fast, slow) => fast - slow);
				const t1 = map(change(macd), value => value * p.sensitivity);
				const basis = sma(s.c, p.channel);
				const explosion = map(stdev(s.c, p.channel), dev => 2 * p.mult * dev).map((value, i) => (basis[i] === null ? null : value));
				const dead = map(rma(trueRange(s), 100), value => value * 3.7);
				const up = map(t1, value => (value >= 0 ? value : 0));
				const down = map(t1, value => (value < 0 ? -value : 0));
				const grow = (x, strong, weak) => x.map((value, i) => (value === null ? null : value >= (x[i - 1] ?? 0) ? strong : weak));
				return { up, down, explosion, dead, $colors: { up: grow(up, UP, UP_SOFT), down: grow(down, DOWN, DOWN_SOFT) } };
			}, { signals: explosionSignals() }),
		custom('cipherb', 'Cipher B', 'VuManChu Cipher B', '뷰만추 사이퍼 B', 'vumanchu cipher b market cipher wavetrend money flow 매수 점', 'vumanchu', false, 'osc',
			[num('channel', 'WT 채널 기간', 9), num('average', 'WT 평균 기간', 12), num('ma', 'WT2 기간', 3), num('flow', '자금 흐름 기간', 60), num('ob', '과매수', 53), num('os', '과매도 (음수로 씀)', 53)],
			[hist('flow', '자금 흐름'), line('wt1', 'WT1', '#90caf9', { width: 2 }), line('wt2', 'WT2', '#3949ab'),
				{ k: 'buy', label: '매수 점', type: 'dots', color: '#22c55e' }, { k: 'sell', label: '매도 점', type: 'dots', color: '#ef4444' }],
			(s, p) => {
				const mean = ema(s.hlc3, p.channel);
				const spread = ema(s.hlc3.map((price, i) => (mean[i] === null ? null : Math.abs(price - mean[i]))), p.channel);
				const wt1 = ema(s.hlc3.map((price, i) => (spread[i] === null ? null : spread[i] === 0 ? 0 : (price - mean[i]) / (0.015 * spread[i]))), p.average);
				const wt2 = sma(wt1, p.ma);
				// 봉의 몸통이 전체 폭에서 차지하는 비율의 평균(원본의 RSI+MFI 영역).
				const flow = map(sma(s.c.map((close, i) => (s.h[i] === s.l[i] ? 0 : (close - s.o[i]) / (s.h[i] - s.l[i]) * 150)), p.flow), value => value - 2.5);
				const diff = zip(wt1, wt2, (a, b) => a - b);
				const buy = blank(s.n);
				const sell = blank(s.n);
				for (let i = 1; i < s.n; i++) {
					if (diff[i] === null || diff[i - 1] === null || Math.sign(diff[i]) === Math.sign(diff[i - 1])) continue;
					if (diff[i] >= 0 && wt2[i] <= -p.os) buy[i] = wt2[i];
					if (diff[i] < 0 && wt2[i] >= p.ob) sell[i] = wt2[i];
				}
				return { flow, wt1, wt2, buy, sell, $colors: { flow: signed(flow) } };
			}, { signals: dotSignals('buy', 'sell'), levels: [60, 53, 0, -53, -60] }),
		custom('ppst', 'PPST', 'Pivot Point SuperTrend', '피벗 포인트 슈퍼트렌드', 'pivot point supertrend lonesometheblue 피벗 추세', 'LonesomeTheBlue', true, 'price',
			[num('prd', '피벗 좌우 봉 수', 2), num('factor', 'ATR 승수', 3, 0.1, 0.1), num('atr', 'ATR 기간', 10)],
			[colored('trail', 'PPST'), line('center', '피벗 중심선', '#3b82f6')],
			(s, p) => {
				const highs = pivots(s.h, p.prd, p.prd, true);
				const lows = pivots(s.l, p.prd, p.prd, false);
				const range = atr(s, p.atr);
				const trail = blank(s.n);
				const centerLine = blank(s.n);
				const colors = blank(s.n);
				let center = null;
				let up = null;
				let down = null;
				let trend = 1;
				for (let i = 0; i < s.n; i++) {
					const point = highs[i] ?? lows[i];
					if (point !== null) center = center === null ? point : (center * 2 + point) / 3;
					if (center === null || range[i] === null) continue;
					const nextUp = center - p.factor * range[i];
					const nextDown = center + p.factor * range[i];
					const [beforeUp, beforeDown] = [up, down];
					up = beforeUp !== null && s.c[i - 1] > beforeUp ? Math.max(nextUp, beforeUp) : nextUp;
					down = beforeDown !== null && s.c[i - 1] < beforeDown ? Math.min(nextDown, beforeDown) : nextDown;
					if (beforeDown !== null && s.c[i] > beforeDown) trend = 1;
					else if (beforeUp !== null && s.c[i] < beforeUp) trend = -1;
					trail[i] = trend === 1 ? up : down;
					colors[i] = trend === 1 ? UP : DOWN;
					centerLine[i] = center;
				}
				return { trail, center: centerLine, $colors: { trail: colors } };
			}, { signals: colorSignals('trail') }),
		custom('dtr', 'DTR', 'Donchian Trend Ribbon', '돈치안 트렌드 리본', 'donchian trend ribbon lonesometheblue 돈치안 리본 추세', 'LonesomeTheBlue', false, 'osc',
			[length(20, '기본 기간 (10 이상)')],
			Array.from({ length: 10 }, (_, i) => line(`r${ i }`, `${ i + 1 }번 줄`, UP, { width: 4, fixedColor: true })),
			(s, p) => {
				const base = Math.max(10, p.length);
				// 기간 n의 돈치안 채널: 종가가 직전 최고가를 넘으면 상승, 최저가를 깨면 하락.
				const trendOf = (n) => {
					const top = lag(highest(s.h, n), 1);
					const bottom = lag(lowest(s.l, n), 1);
					let trend = 0;
					return s.c.map((close, i) => {
						if (top[i] === null) return null;
						if (close > top[i]) trend = 1;
						else if (close < bottom[i]) trend = -1;
						return trend;
					});
				};
				const main = trendOf(base);
				const out = { $colors: {} };
				for (let k = 0; k < 10; k++) {
					const trend = k === 0 ? main : trendOf(base - k);
					out[`r${ k }`] = trend.map((value, i) => (value === null || main[i] === null || main[i] === 0 ? null : 10 - k));
					out.$colors[`r${ k }`] = trend.map((value, i) => (main[i] === 1 ? (value === 1 ? UP : UP_SOFT) : main[i] === -1 ? (value === -1 ? DOWN : DOWN_SOFT) : null));
				}
				return out;
			}, { signals: colorSignals('r0'), axisLabel: false }),
		custom('srchannel', 'S/R 채널', 'Support Resistance Channels', '지지·저항 채널', 'support resistance channels lonesometheblue 지지 저항 채널 매물대', 'LonesomeTheBlue', true, 'price',
			[num('prd', '피벗 좌우 봉 수', 10, 4), num('width', '채널 최대 폭 (최근 300봉 범위의 %)', 5, 1), num('strength', '최소 세기 (피벗 수)', 1), num('count', '채널 수', 6), num('back', '살펴볼 최근 봉 수', 290, 100, 10)],
			[pivotDots('pivot', '피벗', p => -p.prd)],
			(s, p) => {
				const highs = pivots(s.h, p.prd, p.prd, true);
				const lows = pivots(s.l, p.prd, p.prd, false);
				const pivot = highs.map((value, i) => value ?? lows[i]);
				const last = s.n - 1;
				const from = Math.max(0, last - p.back);
				const values = [];
				for (let i = from; i <= last; i++) if (pivot[i] !== null) values.push(pivot[i]);
				const span = Math.min(300, s.n);
				let top = -Infinity;
				let bottom = Infinity;
				for (let i = s.n - span; i < s.n; i++) {
					top = Math.max(top, s.h[i]);
					bottom = Math.min(bottom, s.l[i]);
				}
				const room = (top - bottom) * p.width / 100;
				// 피벗마다 폭 안에 들어오는 다른 피벗을 모아 채널을 만들고, 피벗 수(×20)와 채널을 건드린 봉 수로 세기를 매긴다.
				const channels = values.map((value) => {
					let high = value;
					let low = value;
					let strength = 0;
					for (const other of values) {
						const width = other <= high ? high - other : other - low;
						if (width > room) continue;
						if (other <= high) low = Math.min(low, other);
						else high = Math.max(high, other);
						strength += 20;
					}
					for (let i = from; i <= last; i++) if ((s.h[i] <= high && s.h[i] >= low) || (s.l[i] <= high && s.l[i] >= low)) strength++;
					return { high, low, strength };
				}).sort((a, b) => b.strength - a.strength);
				const chosen = [];
				for (const channel of channels) {
					if (chosen.length >= p.count || channel.strength < p.strength * 20) break;
					if (chosen.some(other => channel.low <= other.high && channel.high >= other.low)) continue;
					chosen.push(channel);
				}
				const close = s.c[last];
				const boxes = chosen.map(channel => ({
					from, top: channel.high, bottom: channel.low, alpha: 0.18,
					color: close > channel.high ? 'up' : close < channel.low ? 'down' : '#9ca3af',
					text: close > channel.high ? '지지' : close < channel.low ? '저항' : '안',
				}));
				return { pivot: pivot.map((value, i) => (value === null ? null : i - p.prd >= 0 ? value : null)), $draw: { boxes } };
			}, shapes()),
		custom('tlbreaks', 'Trendlines', 'Trendlines with Breaks', '추세선 돌파', 'trendlines breaks luxalgo 추세선 돌파 자동', 'LuxAlgo', true, 'price',
			[length(14, '스윙 좌우 봉 수'), num('mult', '기울기 승수', 1, 0.1, 0.1)],
			[pivotDots('pivot', '스윙', p => -p.length)],
			(s, p) => {
				const highs = pivots(s.h, p.length, p.length, true);
				const lows = pivots(s.l, p.length, p.length, false);
				const slope = map(atr(s, p.length), value => value / p.length * p.mult);
				const marks = [];
				const lines = { up: [], down: [] };
				// 추세선 하나는 스윙 봉(i - length)에서 시작해 다음 스윙이 확정되기 전까지 같은 기울기로 이어진다.
				const close = (list, line, end, sign, color) => {
					if (line && end > line.a) list.push({ a: line.a, pa: line.pa, b: end, pb: line.pa + sign * line.slope * (end - line.a), color });
				};
				let [lineHigh, lineLow] = [null, null];
				let [top, bottom, slopeHigh, slopeLow, aboveTop, belowBottom] = [null, null, 0, 0, 0, 0];
				for (let i = 0; i < s.n; i++) {
					const fresh = [highs[i] !== null, lows[i] !== null];
					if (fresh[0]) {
						slopeHigh = slope[i] ?? 0;
						top = highs[i];
						close(lines.down, lineHigh, i - 1 - p.length, -1, '#ef4444');
						lineHigh = { a: i - p.length, pa: top, slope: slopeHigh };
					}
					else if (top !== null) top -= slopeHigh;
					if (fresh[1]) {
						slopeLow = slope[i] ?? 0;
						bottom = lows[i];
						close(lines.up, lineLow, i - 1 - p.length, 1, '#22c55e');
						lineLow = { a: i - p.length, pa: bottom, slope: slopeLow };
					}
					else if (bottom !== null) bottom += slopeLow;
					const wasTop = aboveTop;
					const wasBottom = belowBottom;
					aboveTop = fresh[0] ? 0 : top !== null && s.c[i] > top - slopeHigh * p.length ? 1 : aboveTop;
					belowBottom = fresh[1] ? 0 : bottom !== null && s.c[i] < bottom + slopeLow * p.length ? 1 : belowBottom;
					if (aboveTop > wasTop) marks.push({ i, price: s.l[i], dir: 1, text: 'B' });
					if (belowBottom > wasBottom) marks.push({ i, price: s.h[i], dir: -1, text: 'B' });
				}
				// 마지막 추세선은 확인된 곳까지 실선, 거기서 지금 봉까지는 점선으로 그린다.
				const last = s.n - 1;
				close(lines.down, lineHigh, last - p.length, -1, '#ef4444');
				close(lines.up, lineLow, last - p.length, 1, '#22c55e');
				const segs = [...lines.down.slice(-30), ...lines.up.slice(-30)];
				if (top !== null) segs.push({ a: last - p.length, pa: top, b: last, pb: top - slopeHigh * p.length, color: '#ef4444', dash: [4, 3] });
				if (bottom !== null) segs.push({ a: last - p.length, pa: bottom, b: last, pb: bottom + slopeLow * p.length, color: '#22c55e', dash: [4, 3] });
				return { pivot: highs.map((value, i) => value ?? lows[i]), $signalMarks: marks, $draw: { marks: marks.slice(-200), segs } };
			}, shapes({ signals: markSignals('상승 돌파', '하락 돌파', true) })),
		custom('impulse', 'Impulse', 'Elder Impulse System', '엘더 임펄스 시스템', 'elder impulse system 임펄스 ema macd', 'LazyBear (Alexander Elder)', false, 'price',
			[num('ema', 'EMA 기간', 13), num('fast', 'MACD 단기', 12), num('slow', 'MACD 장기', 26), num('signal', 'MACD 시그널', 9)],
			[hist('hist', '임펄스')],
			(s, p) => {
				const trend = ema(s.c, p.ema);
				const macd = zip(ema(s.c, p.fast), ema(s.c, p.slow), (fast, slow) => fast - slow);
				const bars = zip(macd, ema(macd, p.signal), (a, b) => a - b);
				// 추세(EMA)와 힘(MACD 히스토그램)이 함께 오르면 초록, 함께 내리면 빨강, 엇갈리면 파랑.
				const colors = bars.map((value, i) => {
					if (value === null || i === 0 || bars[i - 1] === null || trend[i - 1] === null) return null;
					const up = trend[i] > trend[i - 1] && value > bars[i - 1];
					const down = trend[i] < trend[i - 1] && value < bars[i - 1];
					return up ? UP : down ? DOWN : '#3b82f6';
				});
				return { hist: bars, $colors: { hist: colors } };
			}, { signals: [['up', '초록 전환', out => out.$colors.hist.map((color, i, colors) => i > 0 && colors[i - 1] != null && colors[i - 1] !== UP && color === UP)], ['down', '빨강 전환', out => out.$colors.hist.map((color, i, colors) => i > 0 && colors[i - 1] != null && colors[i - 1] !== DOWN && color === DOWN)]], levels: [0] }),
		custom('vfi', 'VFI', 'Volume Flow Indicator', '거래량 흐름 지표', 'volume flow indicator vfi 거래량 흐름 katsanos', 'LazyBear (Markos Katsanos)', false, 'osc',
			[length(130), num('coef', '잡음 기준 계수', 0.2, 0.01, 0.01), num('vcoef', '거래량 상한 배수', 2.5, 0.1, 0.1), num('signal', '시그널', 5)],
			[hist('diff', '차이'), line('vfi', 'VFI', '#22c55e', { width: 2 }), line('signal', '시그널', '#f97316')],
			(s, p) => {
				const logs = s.hlc3.map((price, i) => (i === 0 || price <= 0 || s.hlc3[i - 1] <= 0 ? null : Math.log(price) - Math.log(s.hlc3[i - 1])));
				const noise = stdev(logs, 30);
				const volume = lag(sma(s.v, p.length), 1);
				const flow = s.hlc3.map((price, i) => {
					if (i === 0 || noise[i] === null || volume[i] === null) return null;
					const cutoff = p.coef * noise[i] * s.c[i];
					const capped = Math.min(s.v[i], volume[i] * p.vcoef);
					const move = price - s.hlc3[i - 1];
					return move > cutoff ? capped : move < -cutoff ? -capped : 0;
				});
				const vfi = zip(total(flow, p.length), volume, (sum, average) => (average === 0 ? null : sum / average));
				const signal = ema(vfi, p.signal);
				const diff = zip(vfi, signal, (a, b) => a - b);
				return { diff, vfi, signal, $colors: { diff: signed(diff) } };
			}, { levels: [0] }),
		custom('itrend', 'iTrend', 'Ehlers Instantaneous Trendline', '엘러스 순간 추세선', 'ehlers instantaneous trendline itrend', 'LazyBear (John Ehlers)', true, 'price',
			[num('alpha', '알파', 0.07, 0.01, 0.01)],
			[line('trend', '순간 추세선', '#3b82f6', { width: 2 }), line('trigger', '트리거', '#ef4444')],
			(s, p) => {
				const a = p.alpha;
				const src = s.hl2;
				const trend = blank(s.n);
				for (let i = 0; i < s.n; i++) {
					trend[i] = i < 7
						? (src[i] + 2 * (src[i - 1] ?? src[i]) + (src[i - 2] ?? src[i])) / 4
						: (a - a * a / 4) * src[i] + 0.5 * a * a * src[i - 1] - (a - 0.75 * a * a) * src[i - 2] + 2 * (1 - a) * trend[i - 1] - (1 - a) ** 2 * trend[i - 2];
				}
				return { trend, trigger: trend.map((value, i) => (i < 2 ? null : 2 * value - trend[i - 2])) };
			}),
		custom('mama', 'MAMA', 'MESA Adaptive Moving Average', '메사 적응형 이동평균', 'mesa adaptive moving average mama fama ehlers', 'LazyBear (John Ehlers)', true, 'price',
			[num('fast', '빠른 한도', 0.5, 0.01, 0.01), num('slow', '느린 한도', 0.05, 0.01, 0.01)],
			[line('mama', 'MAMA', '#f59e0b', { width: 2 }), line('fama', 'FAMA', '#3b82f6')],
			(s, p) => {
				const src = s.hl2;
				const n = s.n;
				const [smooth, detrender, i1, q1, i2, q2, re, im, period, phase, mama, fama] = Array.from({ length: 12 }, () => new Array(n).fill(0));
				const at = (x, i) => (i >= 0 ? x[i] : 0);
				const hilbert = (x, i, k) => (0.0962 * at(x, i) + 0.5769 * at(x, i - 2) - 0.5769 * at(x, i - 4) - 0.0962 * at(x, i - 6)) * k;
				const deg = Math.PI / 180;
				const outMama = blank(n);
				const outFama = blank(n);
				for (let i = 0; i < n; i++) {
					smooth[i] = (4 * src[i] + 3 * (src[i - 1] ?? src[i]) + 2 * (src[i - 2] ?? src[i]) + (src[i - 3] ?? src[i])) / 10;
					const k = 0.075 * at(period, i - 1) + 0.54;
					detrender[i] = hilbert(smooth, i, k);
					i1[i] = at(detrender, i - 3);
					q1[i] = hilbert(detrender, i, k);
					const ji = hilbert(i1, i, k);
					const jq = hilbert(q1, i, k);
					i2[i] = 0.2 * (i1[i] - jq) + 0.8 * at(i2, i - 1);
					q2[i] = 0.2 * (q1[i] + ji) + 0.8 * at(q2, i - 1);
					re[i] = 0.2 * (i2[i] * at(i2, i - 1) + q2[i] * at(q2, i - 1)) + 0.8 * at(re, i - 1);
					im[i] = 0.2 * (i2[i] * at(q2, i - 1) - q2[i] * at(i2, i - 1)) + 0.8 * at(im, i - 1);
					let next = im[i] !== 0 && re[i] !== 0 ? 360 / (Math.atan(im[i] / re[i]) / deg) : at(period, i - 1);
					const before = at(period, i - 1);
					if (before > 0) next = Math.min(Math.max(next, 0.67 * before), 1.5 * before);
					next = Math.min(Math.max(next, 6), 50);
					period[i] = 0.2 * next + 0.8 * before;
					phase[i] = i1[i] !== 0 ? Math.atan(q1[i] / i1[i]) / deg : at(phase, i - 1);
					const delta = Math.max(at(phase, i - 1) - phase[i], 1);
					const alpha = Math.min(Math.max(p.fast / delta, p.slow), p.fast);
					mama[i] = i === 0 ? src[i] : alpha * src[i] + (1 - alpha) * mama[i - 1];
					fama[i] = i === 0 ? src[i] : 0.5 * alpha * mama[i] + (1 - 0.5 * alpha) * fama[i - 1];
					// 앞쪽 몇십 봉은 주기 추정이 자리를 잡기 전이라 그리지 않는다.
					if (i >= 50) {
						outMama[i] = mama[i];
						outFama[i] = fama[i];
					}
				}
				return { mama: outMama, fama: outFama };
			}),
		custom('t3', 'T3', 'Tillson T3 Moving Average', '틸슨 T3 이동평균', 'tillson t3 이평 kivancozbilgic', 'KivancOzbilgic', true, 'price',
			[length(8), num('factor', '볼륨 팩터', 0.7, 0.1, 0.1)], [colored('t3', 'T3')],
			(s, p) => {
				const t3 = tillson(s.c, p.length, p.factor);
				return { t3, $colors: { t3: slopeColors(t3) } };
			}, { signals: colorSignals('t3'), axisLabel: true }),
		custom('most', 'MOST', 'Moving Stop Loss (MOST)', '무빙 스톱 로스', 'most moving stop loss kivancozbilgic 추적 손절', 'KivancOzbilgic', true, 'price',
			[length(3, '이동평균 기간 (EMA)'), num('percent', '간격 (%)', 2, 0.1, 0.1)],
			[line('ma', '이동평균', '#3b82f6'), colored('most', 'MOST')],
			(s, p) => {
				const ma = ema(s.c, p.length);
				const most = blank(s.n);
				const colors = blank(s.n);
				let long = null;
				let short = null;
				let dir = 1;
				for (let i = 0; i < s.n; i++) {
					if (ma[i] === null) continue;
					const gap = ma[i] * p.percent / 100;
					const [beforeLong, beforeShort] = [long ?? ma[i] - gap, short ?? ma[i] + gap];
					long = ma[i] > beforeLong ? Math.max(ma[i] - gap, beforeLong) : ma[i] - gap;
					short = ma[i] < beforeShort ? Math.min(ma[i] + gap, beforeShort) : ma[i] + gap;
					if (dir === -1 && ma[i] > beforeShort) dir = 1;
					else if (dir === 1 && ma[i] < beforeLong) dir = -1;
					most[i] = dir === 1 ? long : short;
					colors[i] = ma[i] >= most[i] ? UP : DOWN;
				}
				return { ma, most, $colors: { most: colors } };
			}, { signals: colorSignals('most') }),
		custom('ifrsi', 'IFT RSI', 'Inverse Fisher Transform RSI', '역피셔 변환 RSI', 'inverse fisher transform rsi ift ehlers kivancozbilgic', 'KivancOzbilgic (John Ehlers)', false, 'osc',
			[length(5, 'RSI 기간'), num('smooth', 'WMA 기간', 9)], [colored('ift', 'IFT RSI')],
			(s, p) => {
				const smooth = wma(map(rsi(s.c, p.length), value => 0.1 * (value - 50)), p.smooth);
				const ift = map(smooth, value => (Math.exp(2 * value) - 1) / (Math.exp(2 * value) + 1));
				return { ift, $colors: { ift: ift.map(value => (value === null ? null : value >= 0 ? UP : DOWN)) } };
			}, { levels: [0.5, 0, -0.5] }),
		custom('mavilim', 'Mavilim', 'Mavilim', '마빌림', 'mavilim kivancozbilgic 가중 이평', 'KivancOzbilgic', true, 'price',
			[num('first', '첫 기간', 3), num('second', '둘째 기간', 5)], [colored('mavw', 'Mavilim')],
			(s, p) => {
				// 앞 두 기간을 더해 다음 기간을 만드는 피보나치식 가중 이동평균 6겹.
				const lengths = [p.first, p.second];
				while (lengths.length < 6) lengths.push(lengths[lengths.length - 1] + lengths[lengths.length - 2]);
				const mavw = lengths.reduce((x, n) => wma(x, n), s.c);
				return { mavw, $colors: { mavw: slopeColors(mavw) } };
			}, { signals: colorSignals('mavw'), axisLabel: true }),
		custom('vvidya', 'VIDYA', 'Volumatic Variable Index Dynamic Average', '볼륨매틱 VIDYA', 'volumatic vidya bigbeluga 가변 이평 cmo atr 밴드', 'BigBeluga', true, 'price',
			[length(10, 'VIDYA 기간'), num('momentum', 'CMO 기간', 20), num('band', 'ATR 밴드 배수', 2, 0.1, 0.1)],
			[colored('trend', 'VIDYA 추세'), line('vidya', 'VIDYA', '#9ca3af')],
			(s, p) => {
				const moves = change(s.c);
				const up = total(map(moves, value => Math.max(value, 0)), p.momentum);
				const down = total(map(moves, value => Math.max(-value, 0)), p.momentum);
				const alpha = 2 / (p.length + 1);
				const raw = blank(s.n);
				let value = null;
				for (let i = 0; i < s.n; i++) {
					if (up[i] === null) continue;
					const cmo = up[i] + down[i] === 0 ? 0 : Math.abs(100 * (up[i] - down[i]) / (up[i] + down[i]));
					value = value === null ? s.c[i] : alpha * cmo / 100 * s.c[i] + (1 - alpha * cmo / 100) * value;
					raw[i] = value;
				}
				const vidya = sma(raw, 15);
				const range = atr(s, 200);
				const trend = blank(s.n);
				const colors = blank(s.n);
				let side = 0;
				for (let i = 0; i < s.n; i++) {
					if (vidya[i] === null || range[i] === null) continue;
					const upper = vidya[i] + range[i] * p.band;
					const lower = vidya[i] - range[i] * p.band;
					if (s.c[i] > upper) side = 1;
					else if (s.c[i] < lower) side = -1;
					if (side === 0) continue;
					trend[i] = side === 1 ? lower : upper;
					colors[i] = side === 1 ? UP : DOWN;
				}
				return { trend, vidya, $colors: { trend: colors } };
			}, { signals: colorSignals('trend') }),
		custom('stai', 'ST AI', 'SuperTrend AI (Clustering)', '슈퍼트렌드 AI (군집)', 'supertrend ai clustering kmeans luxalgo 머신러닝 슈퍼트렌드', 'LuxAlgo', true, 'price',
			[length(10, 'ATR 기간'), num('min', '최소 승수', 1, 0.1, 0.1), num('max', '최대 승수', 5, 0.1, 0.1), num('step', '승수 간격', 0.5, 0.1, 0.1), num('alpha', '성과 기억 기간', 10, 2)],
			[colored('ts', '슈퍼트렌드'), colored('ama', '적응형 평균', 1)],
			(s, p) => {
				const factors = [];
				for (let f = p.min; f <= p.max + 1e-9 && factors.length < 60; f += Math.max(0.1, p.step)) factors.push(f);
				const range = atr(s, p.length);
				const k = 2 / (p.alpha + 1);
				// 승수마다 슈퍼트렌드를 돌리고, 그 방향을 따랐을 때의 성과를 지수 평활로 기억한다.
				const runs = factors.map(() => ({ upper: null, lower: null, trend: 0, output: null, perf: 0 }));
				const noise = ema(map(change(s.c), Math.abs), p.alpha);
				const [ts, ama, tsColors, amaColors] = [blank(s.n), blank(s.n), blank(s.n), blank(s.n)];
				let [upper, lower, side, average] = [null, null, 0, null];
				for (let i = 1; i < s.n; i++) {
					if (range[i] === null) continue;
					const move = s.c[i] - s.c[i - 1];
					factors.forEach((factor, j) => {
						const run = runs[j];
						const up = s.hl2[i] + range[i] * factor;
						const dn = s.hl2[i] - range[i] * factor;
						run.upper ??= s.hl2[i];
						run.lower ??= s.hl2[i];
						run.trend = s.c[i] > run.upper ? 1 : s.c[i] < run.lower ? 0 : run.trend;
						run.upper = s.c[i - 1] < run.upper ? Math.min(up, run.upper) : up;
						run.lower = s.c[i - 1] > run.lower ? Math.max(dn, run.lower) : dn;
						const diff = run.output === null ? 0 : Math.sign(s.c[i - 1] - run.output);
						run.perf += k * (move * diff - run.perf);
						run.output = run.trend === 1 ? run.lower : run.upper;
					});
					// 성과를 세 무리(k-평균)로 나누고 가장 좋은 무리의 승수 평균을 쓴다.
					const perfs = runs.map(run => run.perf);
					const sorted = [...perfs].sort((a, b) => a - b);
					let centers = [0.25, 0.5, 0.75].map(q => sorted[Math.floor(q * (sorted.length - 1))]);
					let groups = [[], [], []];
					for (let round = 0; round < 50; round++) {
						groups = [[], [], []];
						perfs.forEach((value, j) => {
							let best = 0;
							for (let c = 1; c < 3; c++) if (Math.abs(value - centers[c]) < Math.abs(value - centers[best])) best = c;
							groups[best].push(j);
						});
						const next = groups.map((group, c) => (group.length ? group.reduce((sum, j) => sum + perfs[j], 0) / group.length : centers[c]));
						if (next.every((value, c) => value === centers[c])) break;
						centers = next;
					}
					const best = groups[2].length ? groups[2] : groups[1].length ? groups[1] : groups[0];
					const factor = best.reduce((sum, j) => sum + factors[j], 0) / best.length;
					const bestPerf = best.reduce((sum, j) => sum + perfs[j], 0) / best.length;
					const up = s.hl2[i] + range[i] * factor;
					const dn = s.hl2[i] - range[i] * factor;
					upper = upper === null ? up : s.c[i - 1] < upper ? Math.min(up, upper) : up;
					lower = lower === null ? dn : s.c[i - 1] > lower ? Math.max(dn, lower) : dn;
					side = s.c[i] > upper ? 1 : s.c[i] < lower ? 0 : side;
					ts[i] = side ? lower : upper;
					const index = noise[i] ? Math.max(bestPerf, 0) / noise[i] : 0;
					average = average === null ? ts[i] : average + Math.min(1, index) * (ts[i] - average);
					ama[i] = average;
					tsColors[i] = side ? UP : DOWN;
					amaColors[i] = side ? UP_SOFT : DOWN_SOFT;
				}
				return { ts, ama, $colors: { ts: tsColors, ama: amaColors } };
			}, { signals: colorSignals('ts') }),
		custom('twinrf', 'Twin RF', 'Twin Range Filter', '트윈 레인지 필터', 'twin range filter colinmck 매수 매도', 'colinmck', true, 'price',
			[num('fast', '빠른 기간', 27), num('fastMult', '빠른 승수', 1.6, 0.1, 0.1), num('slow', '느린 기간', 55), num('slowMult', '느린 승수', 2, 0.1, 0.1)],
			[colored('filter', '필터')],
			(s, p) => {
				const smoothRange = (n, mult) => map(ema(ema(map(change(s.c), Math.abs), n), n * 2 - 1), value => value * mult);
				const range = zip(smoothRange(p.fast, p.fastMult), smoothRange(p.slow, p.slowMult), (a, b) => (a + b) / 2);
				const filter = blank(s.n);
				const colors = blank(s.n);
				const marks = [];
				let [value, upward, downward, state] = [null, 0, 0, 0];
				for (let i = 0; i < s.n; i++) {
					if (range[i] === null) continue;
					const price = s.c[i];
					const before = value;
					if (value === null) value = price;
					else if (price > value) value = price - range[i] < value ? value : price - range[i];
					else value = price + range[i] > value ? value : price + range[i];
					if (before !== null) {
						upward = value > before ? upward + 1 : value < before ? 0 : upward;
						downward = value < before ? downward + 1 : value > before ? 0 : downward;
					}
					filter[i] = value;
					colors[i] = upward > 0 ? UP : downward > 0 ? DOWN : '#f59e0b';
					const long = price > value && upward > 0;
					const short = price < value && downward > 0;
					if (long && state === -1) marks.push({ i, price: s.l[i], dir: 1, text: '매수' });
					if (short && state === 1) marks.push({ i, price: s.h[i], dir: -1, text: '매도' });
					state = long ? 1 : short ? -1 : state;
				}
				return { filter, $colors: { filter: colors }, $signalMarks: marks, $draw: { marks: marks.slice(-200) } };
			}, shapes({ signals: markSignals('매수', '매도') })),
		custom('slingshot', 'Sling Shot', 'CM Sling Shot System', 'CM 슬링샷 시스템', 'cm sling shot chrismoody ema 38 62 눌림 진입', 'ChrisMoody', true, 'price',
			[num('fast', '빠른 EMA', 38), num('slow', '느린 EMA', 62)],
			[colored('fast', '빠른 EMA'), colored('slow', '느린 EMA', 1)],
			(s, p) => {
				const fast = ema(s.c, p.fast);
				const slow = ema(s.c, p.slow);
				const side = zip(fast, slow, (a, b) => (a >= b ? UP : DOWN));
				// 추세 방향으로 빠른 선 아래(위)로 눌렸다가 다시 넘어오는 봉을 보수적 진입으로 표시한다.
				const marks = [];
				for (let i = 1; i < s.n; i++) {
					if (fast[i] === null || slow[i] === null || fast[i - 1] === null) continue;
					if (fast[i] >= slow[i] && s.c[i] > fast[i] && s.c[i - 1] < fast[i - 1]) marks.push({ i, price: s.l[i], dir: 1 });
					if (fast[i] < slow[i] && s.c[i] < fast[i] && s.c[i - 1] > fast[i - 1]) marks.push({ i, price: s.h[i], dir: -1 });
				}
				return { fast, slow, $colors: { fast: side, slow: side }, $signalMarks: marks, $draw: { marks: marks.slice(-200) } };
			}, shapes({ signals: markSignals('매수', '매도') })),
		custom('fibbb', 'Fib BB', 'Fibonacci Bollinger Bands', '피보나치 볼린저 밴드', 'fibonacci bollinger bands rashad 피보나치 볼린저', 'Rashad', true, 'price',
			[length(200), num('mult', '승수', 3, 0.1, 0.1)],
			[line('basis', '중심 (VWMA)', '#f59e0b', { width: 2 }),
				...[0.236, 0.382, 0.5, 0.618, 0.764, 1].flatMap((ratio, i) => [
					line(`u${ i }`, `상단 ${ ratio }`, ratio === 1 ? '#ef4444' : '#9ca3af'),
					line(`l${ i }`, `하단 ${ ratio }`, ratio === 1 ? '#22c55e' : '#9ca3af'),
				])],
			(s, p) => {
				const basis = s.v.some(value => value > 0) ? volumeAverage(s, s.hlc3, p.length) : sma(s.hlc3, p.length);
				const dev = map(stdev(s.hlc3, p.length), value => value * p.mult);
				const out = { basis };
				[0.236, 0.382, 0.5, 0.618, 0.764, 1].forEach((ratio, i) => {
					out[`u${ i }`] = zip(basis, dev, (mid, d) => mid + ratio * d);
					out[`l${ i }`] = zip(basis, dev, (mid, d) => mid - ratio * d);
				});
				return out;
			}),
		custom('tdi', 'TDI', "Traders Dynamic Index", '트레이더스 다이내믹 인덱스', 'traders dynamic index tdi rsi 밴드 goldminds', 'Goldminds (Dean Malone)', false, 'osc',
			[length(13, 'RSI 기간'), num('band', '밴드 기간', 34), num('mult', '밴드 승수', 1.6185, 0.1, 0.0001), num('fast', '가격선 기간', 2), num('slow', '시그널 기간', 7)],
			[line('upper', '상단 밴드', '#3b82f6'), line('lower', '하단 밴드', '#3b82f6'), line('mid', '중심선', '#f59e0b', { width: 2 }),
				line('price', 'RSI 가격선', '#22c55e', { width: 2 }), line('signal', '시그널', '#ef4444', { width: 2 })],
			(s, p) => {
				const strength = rsi(s.c, p.length);
				const mid = sma(strength, p.band);
				const dev = map(stdev(strength, p.band), value => value * p.mult);
				return {
					upper: zip(mid, dev, (m, d) => m + d), lower: zip(mid, dev, (m, d) => m - d), mid,
					price: sma(strength, p.fast), signal: sma(strength, p.slow),
				};
			}, { levels: [68, 50, 32] }),
		custom('ash', 'ASH', 'Absolute Strength Histogram', '절대 강도 히스토그램', 'absolute strength histogram ash 매수세 매도세 jiehonglim', 'jiehonglim', false, 'price',
			[length(9), num('smooth', '평활 기간', 3), num('mode', '방식 (0 RSI · 1 스토캐스틱)', 0, 0), num('type', '평균 종류 (1 SMA · 2 EMA · 3 WMA · 6 RMA)', 1)],
			[hist('diff', '차이'), line('bulls', '매수세', '#22c55e', { width: 2 }), line('bears', '매도세', '#ef4444', { width: 2 })],
			(s, p) => {
				const moves = change(s.c);
				const stoch = p.mode >= 1;
				const top = highest(s.h, p.length);
				const bottom = lowest(s.l, p.length);
				const rawBulls = stoch ? zip(s.c, bottom, (close, low) => close - low) : map(moves, value => 0.5 * (Math.abs(value) + value));
				const rawBears = stoch ? zip(top, s.c, (high, close) => high - close) : map(moves, value => 0.5 * (Math.abs(value) - value));
				const bulls = movingBy(p.type, s, movingBy(p.type, s, rawBulls, p.length), p.smooth);
				const bears = movingBy(p.type, s, movingBy(p.type, s, rawBears, p.length), p.smooth);
				const diff = zip(bulls, bears, (a, b) => Math.abs(a - b));
				const colors = diff.map((value, i) => (value === null ? null
					: bulls[i] > bears[i] ? (value >= (diff[i - 1] ?? value) ? UP : UP_SOFT) : (value >= (diff[i - 1] ?? value) ? DOWN : DOWN_SOFT)));
				return { diff, bulls, bears, $colors: { diff: colors } };
			}),
		custom('fvg', 'FVG', 'Fair Value Gap', '페어 밸류 갭', 'fair value gap fvg luxalgo 갭 불균형 imbalance', 'LuxAlgo', true, 'price',
			[num('threshold', '최소 갭 크기 (%) (0 = 자동)', 0, 0, 0.1), num('count', '표시할 미해소 갭 수 (방향별)', 5, 0), num('mitigated', '해소된 갭도 표시 (1 켬 · 0 끔)', 0, 0)],
			[{ k: 'gap', label: '새 갭', type: 'dots', color: '#9ca3af', fixedColor: true }],
			(s, p) => {
				const gap = blank(s.n);
				const signalMarks = [];
				const colors = blank(s.n);
				const open = [];
				const closed = [];
				let sumRange = 0;
				for (let i = 0; i < s.n; i++) {
					sumRange += s.l[i] > 0 ? (s.h[i] - s.l[i]) / s.l[i] : 0;
					// 이미 있는 갭이 메워졌는지(종가가 갭을 지나갔는지) 본다.
					for (let j = open.length - 1; j >= 0; j--) {
						const item = open[j];
						if ((item.dir > 0 && s.c[i] < item.bottom) || (item.dir < 0 && s.c[i] > item.top)) {
							closed.push({ ...item, to: i });
							open.splice(j, 1);
						}
					}
					if (i < 2) continue;
					const threshold = p.threshold > 0 ? p.threshold / 100 : sumRange / (i + 1);
					if (s.l[i] > s.h[i - 2] && s.c[i - 1] > s.h[i - 2] && (s.l[i] - s.h[i - 2]) / s.h[i - 2] > threshold) {
						open.push({ dir: 1, from: i - 2, top: s.l[i], bottom: s.h[i - 2] });
						gap[i - 1] = (s.l[i] + s.h[i - 2]) / 2;
						colors[i - 1] = UP;
						signalMarks.push({ i, dir: 1 });
					}
					if (s.h[i] < s.l[i - 2] && s.c[i - 1] < s.l[i - 2] && (s.l[i - 2] - s.h[i]) / s.h[i] > threshold) {
						open.push({ dir: -1, from: i - 2, top: s.l[i - 2], bottom: s.h[i] });
						gap[i - 1] = (s.l[i - 2] + s.h[i]) / 2;
						colors[i - 1] = DOWN;
						signalMarks.push({ i, dir: -1 });
					}
				}
				const box = (item, alpha) => ({ from: item.from, to: item.to ?? null, top: item.top, bottom: item.bottom, color: item.dir > 0 ? 'up' : 'down', alpha });
				const boxes = [
					...(p.mitigated >= 1 ? closed.slice(-40).map(item => box(item, 0.07)) : []),
					...lastOf(open.filter(item => item.dir > 0), p.count).map(item => box(item, 0.2)),
					...lastOf(open.filter(item => item.dir < 0), p.count).map(item => box(item, 0.2)),
				];
				return { gap, $signalMarks: signalMarks, $colors: { gap: colors }, $draw: { boxes } };
			}, shapes({ signals: markSignals('상승 갭 확인', '하락 갭 확인') })),
		custom('liqswings', 'Liquidity', 'Liquidity Swings', '유동성 스윙', 'liquidity swings luxalgo 유동성 스윙 고점 저점 스톱', 'LuxAlgo', true, 'price',
			[length(14, '스윙 좌우 봉 수'), num('count', '표시할 스윙 수 (방향별)', 5, 1)],
			[pivotDots('swing', '스윙', p => -p.length)],
			(s, p) => {
				const highs = pivots(s.h, p.length, p.length, true);
				const lows = pivots(s.l, p.length, p.length, false);
				const swing = highs.map((value, i) => value ?? lows[i]);
				const found = [];
				for (let i = 0; i < s.n; i++) {
					const at = i - p.length;
					// 고점 스윙의 영역은 고가부터 몸통 윗부분까지(윗꼬리), 저점은 몸통 아랫부분부터 저가까지.
					if (highs[i] !== null) found.push({ dir: -1, at, top: s.h[at], bottom: Math.max(s.c[at], s.o[at]) });
					if (lows[i] !== null) found.push({ dir: 1, at, top: Math.min(s.c[at], s.o[at]), bottom: s.l[at] });
				}
				const segs = [];
				const boxes = [];
				const pick = [...lastOf(found.filter(item => item.dir < 0), p.count), ...lastOf(found.filter(item => item.dir > 0), p.count)];
				for (const item of pick) {
					let touches = 0;
					let volume = 0;
					let end = null;
					for (let i = item.at + 1; i < s.n; i++) {
						if (s.l[i] < item.top && s.h[i] > item.bottom) {
							touches++;
							volume += s.v[i];
						}
						if ((item.dir < 0 && s.c[i] > item.top) || (item.dir > 0 && s.c[i] < item.bottom)) {
							end = i;
							break;
						}
					}
					const price = item.dir < 0 ? item.top : item.bottom;
					const color = item.dir < 0 ? 'down' : 'up';
					const amount = volume > 0 ? ` · ${ volume >= 1e6 ? `${ (volume / 1e6).toFixed(1) }M` : volume >= 1e3 ? `${ (volume / 1e3).toFixed(1) }K` : Math.round(volume) }` : '';
					segs.push({ a: item.at, pa: price, b: end ?? s.n - 1, pb: price, color, dash: end === null ? [] : [3, 3], text: end === null ? `${ touches }회${ amount }` : '', textUp: item.dir < 0 });
					boxes.push({ from: item.at, to: end, top: item.top, bottom: item.bottom, color, alpha: end === null ? 0.12 : 0.05 });
				}
				return { swing, $draw: { boxes, segs } };
			}, shapes()),
		custom('ursi', 'URSI', 'Ultimate RSI', '얼티밋 RSI', 'ultimate rsi luxalgo augmented rsi', 'LuxAlgo', false, 'osc',
			[length(14), num('signal', '시그널 (EMA)', 14)],
			[colored('ursi', 'Ultimate RSI'), line('signal', '시그널', '#f59e0b')],
			(s, p) => {
				// 구간 최고가·최저가가 새로 바뀌는 봉은 구간 폭 전체를, 아니면 종가 변화를 쓰는 RSI.
				const top = highest(s.c, p.length);
				const bottom = lowest(s.c, p.length);
				const diff = s.c.map((close, i) => {
					if (i === 0 || top[i] === null || top[i - 1] === null) return null;
					const span = top[i] - bottom[i];
					return top[i] > top[i - 1] ? span : bottom[i] < bottom[i - 1] ? -span : close - s.c[i - 1];
				});
				const ursi = zip(rma(diff, p.length), rma(map(diff, Math.abs), p.length), (n, d) => (d === 0 ? 50 : n / d * 50 + 50));
				return { ursi, signal: ema(ursi, p.signal), $colors: { ursi: ursi.map(value => (value === null ? null : value > 80 ? DOWN : value < 20 ? UP : '#c0c0c0')) } };
			}, { levels: [80, 50, 20] }),
		custom('divs', 'Divergences', 'Divergence for Many Indicators', '여러 지표 다이버전스', 'divergence many indicators lonesometheblue 다이버전스 rsi macd', 'LonesomeTheBlue', true, 'price',
			[num('prd', '피벗 좌우 봉 수', 5, 1), num('bars', '비교할 최대 봉 수', 100, 20, 10), num('min', '최소 지표 수', 2, 1), num('hidden', '히든 다이버전스도 (1 켬 · 0 끔)', 0, 0)],
			[pivotDots('pivot', '피벗', p => -p.prd)],
			(s, p) => {
				const macd = zip(ema(s.c, 12), ema(s.c, 26), (fast, slow) => fast - slow);
				const oscillators = [
					rsi(s.c, 14), macd, zip(macd, ema(macd, 9), (a, b) => a - b), sma(stochastic(s.c, s.h, s.l, 14), 3),
					cci(s, 10), change(s.c, 10), obv(s), moneyFlow(s, 14),
				];
				const highs = pivots(s.h, p.prd, p.prd, true);
				const lows = pivots(s.l, p.prd, p.prd, false);
				const segs = scanDivergences(s, p, oscillators, highs, lows);
				const pivot = highs.map((value, i) => value ?? lows[i]);
				return { pivot, $signalSegs: segs, $draw: { segs: segs.slice(-60) } };
			}, shapes({ signals: divergenceSignals() })),
		custom('sqzpro', 'SQZPRO', 'Squeeze PRO', '스퀴즈 프로', 'squeeze pro makit0 ttm 볼린저 켈트너 3단계 수축', 'Makit0 (John Carter)', false, 'price',
			[length(20), num('bbMult', 'BB 승수', 2, 0.1, 0.1), num('high', '강한 수축 KC 승수', 1, 0.1, 0.1), num('mid', '중간 수축 KC 승수', 1.5, 0.1, 0.1), num('low', '약한 수축 KC 승수', 2, 0.1, 0.1)],
			[hist('momentum', '모멘텀'), { k: 'state', label: '수축', type: 'dots', color: '#22c55e', fixedColor: true }],
			(s, p) => {
				const basis = sma(s.c, p.length);
				const dev = stdev(s.c, p.length);
				const range = sma(trueRange(s), p.length);
				const mid = zip(midpoint(s, p.length), basis, (a, b) => (a + b) / 2);
				const momentum = linreg(s.c.map((close, i) => (mid[i] === null ? null : close - mid[i])), p.length);
				// 볼린저 밴드 폭이 켈트너 채널(승수가 작을수록 좁음) 안으로 얼마나 깊이 들어왔는지로 수축 단계를 나눈다.
				const stateColors = basis.map((m, i) => {
					if (m === null || range[i] === null) return null;
					const width = p.bbMult * dev[i];
					return width <= p.high * range[i] ? '#f97316' : width <= p.mid * range[i] ? '#ef4444' : width <= p.low * range[i] ? '#6b7280' : '#22c55e';
				});
				return {
					momentum, state: stateColors.map(color => (color === null ? null : 0)),
					$colors: { momentum: fourColors(momentum, ['#00bcd4', '#1e88e5', '#ef4444', '#facc15']), state: stateColors },
				};
			}, { signals: squeezeSignals(true) }),
	];
	customDefs.push(...communityDefs);

	// ---------- 불장단타왕: 공개 강의 내용을 바탕으로 만든 세트 ----------
	const bool = (k, label, def = 1) => ({ ...num(k, label, def, 0), type: 'boolean' });
	const bulldanEntries = [['trap', '트랩', '트랩★'], ['pistol', '권총'], ['lshape', 'ㄴ자'], ['oversold', '과매도', '과매도2'], ['pullback', '눌림'], ['wick', '꼬리'], ['breakout', '돌파']];
	const bulldanEntryOption = id => `plan${ id[0].toUpperCase() }${ id.slice(1) }`;
	const bulldanAlertSetups = bulldanEntries.map(([id, label]) => [id, label, bulldanEntryOption(id)]);
	const bulldanRsiParams = [
		bool('stageColors', '단계 색칠'),
		num('rsiLen', 'RSI 기간', 14), num('os1', '과매도 1단계', 30, 0), num('os2', '과매도 2단계', 20, 0),
		num('ob1', '과매수 1단계', 70, 0), num('ob2', '과매수 2단계', 80, 0),
		bool('divergence', '다이버전스 표시'), num('prd', '다이버전스 피벗 좌우 봉 수', 5), num('divBars', '다이버전스 비교 봉 수', 100),
	];
	const bulldanPlanParams = [
		bool('plan', '매매 계획'),
		...bulldanAlertSetups.map(([id, label, key]) => bool(key, `계획 진입 · ${ label }`, Number(id === 'wick' || id === 'pistol'))),
		num('seed', '시드 (호가 통화)', 0, 0, 0.01), { ...num('leverage', '레버리지', 1), max: 125 }, num('feePct', '수수료 % (편도)', 0.05, 0, 0.01),
		{ ...num('budgetPct', '계획 예산 %', 40, 0.1, 0.1), max: 100 }, num('planSplits', '분할 수', 4),
		bool('crashStop', '급락 시 바로 손절', 0),
		{ ...num('rotationWhere', '순환 매수 위치', 0, 0), max: 1, options: [[0, '간격'], [1, '전저점']] },
	];
	const bulldanParams = [
		{ ...num('type', `이평 종류 (${ MA_TYPES })`, 1), options: [[1, 'SMA (코인)'], [2, 'EMA (주식)']] },
		...[7, 25, 50, 100, 200].map(n => num(`ma${ n }`, `${ n }선 기간`, n)),
		num('vwma', 'VWMA 기간', 100),
		bool('showRsi', 'RSI 칸 표시'), bool('showProfile', '매물대 표시', 0), bool('showBoxes', '박스 격자 표시', 0), num('boxBars', '박스 몸통 범위 봉 수', 100, 2),
		...bulldanPlanParams,
		{ ...num('base', '기준 이평', 50), options: [[25, '25선'], [50, '50선'], [100, '100선'], [200, '200선'], [0, 'VWMA']], min: 0 },
		bool('cycle', '사이클 필터'), bool('trap', '트랩 표시'), bool('pistol', '권총 표시'), bool('lshape', 'ㄴ자 표시'),
		bool('oversold', '과매도 표시'), bool('pullback', '눌림 표시'), bool('wick', '꼬리 표시'), bool('breakout', '돌파 표시', 0),
		bool('warnings', '경고 표시'), bool('short', '숏 신호 표시'),
		num('trapLookback', '트랩 피벗 검색 봉 수', 60), num('left', '트랩 피벗 왼쪽 봉 수', 5), num('right', '트랩 피벗 오른쪽 봉 수', 2), num('strongBars', '강한 트랩 RSI 확인 봉 수', 3),
		num('pistolLookback', '권총 급등 검색 봉 수', 30), num('pistolGap', '권총 급등 이격 (ATR 배수)', 3, 0, 0.1),
		num('touch', '이평 터치 허용 %', 0.3, 0, 0.1), num('lLookback', 'ㄴ자 급락 검색 봉 수', 80), num('converge', 'ㄴ자 이평 수렴 %', 1.5, 0, 0.1),
		num('retestBars', 'ㄴ자 올라탄 뒤 확인 봉 수', 10), num('crashGap', 'ㄴ자 급락 이격 (ATR 배수)', 3, 0, 0.1),
		num('atrLen', '기본 ATR 기간', 14), num('atrFast', '수렴 단기 ATR 기간', 5), num('atrSlow', '수렴 장기 ATR 기간', 30),
		num('squeezeRatio', '수렴 ATR 비율 미만', 0.8, 0.01, 0.05), num('riseBars', '저점 상승 비교 구간 봉 수', 4), num('slopeBars', '이평 기울기 비교 봉 수', 5),
		num('volLen', '평균 거래량 기간', 20), num('oversoldVol', '과매도 거래량 배수', 2, 0, 0.1), num('volMult', '꼬리 거래량 배수', 3, 0, 0.1),
		num('wickRatio', '아래꼬리 비율 이상', 0.5, 0, 0.1), num('pullbackMax', '같은 추세 눌림 최대 횟수', 2),
		num('squeezeBars', '돌파 수렴·고점 비교 봉 수', 20, 2), num('chopBars', '횡보 교차 확인 봉 수', 20), num('chopCount', '횡보 교차 횟수 이상', 4),
		...bulldanRsiParams,
	];
	const bulldanCounts = new Set(['ma7', 'ma25', 'ma50', 'ma100', 'ma200', 'vwma', 'boxBars', 'trapLookback', 'left', 'right', 'strongBars', 'pistolLookback', 'lLookback', 'retestBars', 'atrLen', 'atrFast', 'atrSlow', 'riseBars', 'slopeBars', 'volLen', 'pullbackMax', 'squeezeBars', 'chopBars', 'chopCount', 'rsiLen', 'prd', 'divBars', 'planSplits', 'rotationWhere']);
	function bulldanSettings(params) {
		const p = {};
		for (const param of bulldanParams) {
			const value = Number(params?.[param.k] ?? param.def);
			p[param.k] = Number.isFinite(value) ? Math.min(param.max ?? Infinity, Math.max(param.min, value)) : param.def;
			if (bulldanCounts.has(param.k)) p[param.k] = Math.round(p[param.k]);
		}
		p.os1 = Math.min(100, p.os1); p.os2 = Math.min(p.os1, p.os2);
		p.ob1 = Math.min(100, p.ob1); p.ob2 = Math.min(100, Math.max(p.ob1, p.ob2));
		p.quantityPrecision = params?.quantityPrecision;
		return p;
	}
	function bulldanHistoryLength(params) {
		const p = bulldanSettings(params);
		return Math.max(200, p.ma25, p.ma50, p.ma100, p.ma200, p.vwma, p.rsiLen, p.atrLen, p.atrFast, p.atrSlow, p.volLen, p.lLookback, p.trapLookback) + 100;
	}
	/** 실시간 차트에서는 마감 시각 전의 봉을 타점·피벗 확정에 사용하지 않는다. */
	const bulldanClosed = (s, i, context) => !Number.isFinite(context?.closedBefore) || s.t[i] < context.closedBefore;
	const bulldanMarkHits = (out, n, texts) => {
		const hits = new Array(n).fill(false);
		for (const mark of out.$signalMarks ?? []) if (texts.includes(mark.text)) hits[mark.i] = true;
		return hits;
	};
	const bulldanSetupIds = new Map(bulldanEntries.flatMap(([id, ...texts]) => texts.map(text => [text, id])));
	const bulldanBuyKinds = ['entry', 'rotateBuy'];
	const bulldanProfit = event => ['target', 'rotateSell', 'escape'].includes(event.kind);
	const bulldanAlertKinds = [
		[1, '1차 매수', '매수', event => event.kind === 'entry'],
		[2, '순환 매수', '순환', event => event.kind === 'rotateBuy'],
		[4, '익절', '익절', bulldanProfit],
		[8, '전량 청산', '청산', event => event.closed === true],
	];
	const bulldanAlertMask = bulldanAlertKinds.reduce((mask, [bit]) => mask | bit, 0);
	const bulldanAlertMatch = (event, cond) => bulldanAlertKinds.some(([bit, , , check]) => ((cond?.planAlertKinds ?? bulldanAlertMask) & bit) !== 0 && check(event));
	const bulldanPlanConditions = [
		['planBuy', '계획 매수', event => bulldanBuyKinds.includes(event.kind)],
		['planEntry', '계획 매수(1차)', event => event.kind === 'entry'],
		['planProfit', '계획 익절', bulldanProfit],
		['planExit', '계획 전량 청산', event => event.closed === true],
		['planAny', '추천 타점', bulldanAlertMatch],
	];
	const bulldanPlanSignals = bulldanPlanConditions.map(([id, label, check]) => [id, label, (out, s, params, cond) => {
		const hits = new Array(s.n).fill(false);
		for (const event of out?.$plan?.events ?? []) if (check(event, cond)) hits[event.i] = true;
		return hits;
	}]);
	function bulldanSignalDetail(out, id, index, cond, context) {
		const plan = bulldanPlanConditions.find(([key]) => key === id);
		if (plan) {
			const state = out?.$plan?.states[index];
			const events = state?.actions.filter(event => plan[2](event, cond)) ?? [];
			if (id !== 'planAny') return events.map(event => `${ event.text } — ${ event.reason }`).join(' / ');
			if (!events.length) return '';
			const lines = events.map(event => `${ event.text }${ event.detail ? ` · ${ event.detail }` : '' } — ${ event.reason }`);
			if (!events.some(event => event.kind === 'entry')) lines.push(`진입 이유: ${ events[0].setupReason }`);
			const position = state.position;
			if (position && events.some(event => bulldanBuyKinds.includes(event.kind))) {
				const price = value => bulldanFormat(value, 'price', context?.pricePrecision);
				const next = position.nextRotation;
				const buy = next === null ? '순환 매수 분할 완료' : next.price === null ? '순환 매수 전저 확인 대기'
					: `순환 매수 ≤ ${ price(next.price) }${ next.support === null ? '' : ` (전저 ${ price(next.support) } 회복)` }`;
				const escape = position.rescue ? '탈출' : '구조 시 탈출';
				lines.push(`다음: ${ buy } · ${ escape } ≥ ${ price(position.escape) } · 최종 손절 < ${ price(position.stop) }`);
			}
			return lines.join('\n');
		}
		return out?.$signalMarks?.find(mark => mark.i === index && bulldanSetupIds.get(mark.text) === id)?.reason;
	}
	const bulldanFormats = new Map();
	function bulldanFormat(value, kind, precision) {
		const size = Math.abs(value);
		let digits = 2, minimum = 0;
		if (kind === 'price') digits = bulldanDigits(precision) ?? (size >= 100 ? 2 : size >= 1 ? 4 : size >= 0.01 ? 5 : 8);
		else if (kind === 'quantity') digits = bulldanDigits(precision);
		else if (kind === 'rsi' || kind === 'multiple') minimum = digits = 1;
		else if (kind === 'money') minimum = digits;
		const key = `${ kind }/${ digits }`;
		if (!bulldanFormats.has(key)) {
			const rounding = digits === null ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: minimum, maximumFractionDigits: digits };
			bulldanFormats.set(key, new Intl.NumberFormat('ko-KR', { ...rounding, useGrouping: kind === 'money' || kind === 'quantity' }));
		}
		return bulldanFormats.get(key).format(value);
	}
	const bulldanSum = (lots, value) => lots.reduce((total, lot) => total + value(lot), 0);
	const bulldanCost = pos => bulldanSum(pos.lots, lot => lot.qty * lot.price);
	const bulldanQty = pos => bulldanSum(pos.lots, lot => lot.qty);
	const bulldanAverage = pos => (bulldanCost(pos) - pos.realized) / bulldanQty(pos);
	const bulldanEpsilon = 1e-8;
	const bulldanMaintenance = 0.005;
	const bulldanLiquidation = (price, leverage) => leverage > 1 ? price * (1 - 1 / leverage + bulldanMaintenance) : null;
	const bulldanDigits = value => Number.isInteger(value) && value >= 0 && value <= 15 ? value : null;

	function bulldanAccount(p, context) {
		const initial = p.seed || 100, feeRate = p.feePct / 100;
		const { quote, base, quantityPrecision } = context?.info ?? {};
		const digits = bulldanDigits(p.quantityPrecision) ?? (p.seed > 0 ? bulldanDigits(quantityPrecision) : null);
		let cash = initial, fees = 0;
		const buy = (pos, pct, price) => {
			const reserved = bulldanSum(pos.lots, lot => lot.margin);
			const available = Math.max(0, (cash - reserved) / (1 / p.leverage + feeRate));
			const slice = pos.funding.notional * pct / 100;
			const budget = Math.min(available, Math.max(0, pos.funding.notional - reserved * p.leverage));
			const rawQty = Math.min(slice, budget) / price;
			const scale = digits === null ? null : 10 ** digits;
			const qty = scale === null ? rawQty : Math.min(Math.round(rawQty * scale), Math.floor(budget / price * scale + 1e-9)) / scale;
			if (!(qty > 0)) return null;
			const notional = qty * price, margin = notional / p.leverage, fee = notional * feeRate;
			const allocation = pct * Math.min(1, notional / slice);
			if (!(allocation > bulldanEpsilon)) return null;
			const lot = { pct: allocation, qty, price, margin, fee, liquidation: bulldanLiquidation(price, p.leverage) };
			cash -= fee;
			fees += fee;
			pos.lots.push(lot);
			return { lot, qty, notional, margin, fee, pnl: 0 };
		};
		const sell = (pos, selected, fraction, price, liquidated = false) => {
			let qty = 0, margin = 0, fee = 0, entryFee = 0, gross = 0;
			const keep = 1 - fraction;
			for (const lot of selected) {
				const units = lot.qty * fraction, collateral = lot.margin * fraction;
				qty += units;
				margin += collateral;
				entryFee += lot.fee * fraction;
				fee += liquidated ? 0 : units * price * feeRate;
				gross += liquidated ? -collateral : (price - lot.price) * units;
				lot.pct *= keep;
				lot.qty *= keep;
				lot.margin *= keep;
				lot.fee *= keep;
			}
			pos.lots = pos.lots.filter(lot => lot.qty > 0);
			cash += gross - fee;
			fees += fee;
			return { qty, margin, notional: qty * price, fee, pnl: gross - fee - entryFee, realized: gross - fee };
		};
		return { initial, quote, base, digits, buy, sell, get cash() { return cash; }, get fees() { return fees; },
			equity: (pos, close) => cash + (pos ? bulldanSum(pos.lots, lot => lot.qty * (close - lot.price)) : 0) };
	}

	function bulldanLeverageInfo(pos, p) {
		if (p.leverage <= 1) return null;
		const stop = pos.stop;
		let price = null, maxLeverage = 125, unsafe = false;
		for (const lot of pos.lots) {
			const room = stop - Math.max(0, lot.price - stop) / 2;
			price = Math.max(price ?? 0, lot.liquidation);
			unsafe ||= lot.liquidation > room;
			const denominator = 1 + bulldanMaintenance - room / lot.price;
			if (denominator > 0) maxLeverage = Math.min(maxLeverage, Math.max(1, Math.floor(1 / denominator + 1e-9)));
		}
		return { price, leverage: p.leverage, caution: p.leverage > 5,
			warning: unsafe ? `레버리지 과다: 청산가가 손절가에 너무 가까움, 최대 ${ maxLeverage }배 권장` : null,
			maxLeverage };
	}

	function bulldanFillLabel(kind, fill, account, leverage) {
		const money = value => `${ bulldanFormat(value, 'money') }${ account.quote ? ` ${ account.quote === 'KRW' ? '원' : account.quote }` : '' }`;
		const quantity = `${ bulldanFormat(fill.qty, 'quantity', account.digits) }${ account.base ? ` ${ account.base }` : '개' }`;
		if (bulldanBuyKinds.includes(kind)) return `증거금 ${ money(fill.margin) } (${ leverage }배 → ${ money(fill.notional) }, ${ quantity })`;
		return `${ quantity } · 손익 ${ fill.pnl >= 0 ? '+' : '' }${ money(fill.pnl) }`;
	}

	function bulldanBox(s, start, end) {
		let low = Infinity, high = -Infinity;
		for (let i = start; i <= end; i++) {
			low = Math.min(low, s.o[i], s.c[i]);
			high = Math.max(high, s.o[i], s.c[i]);
		}
		return { low, mid: (low + high) / 2, high };
	}

	function bulldanPlan(s, p, context, marks) {
		const simulate = context?.simulate === true;
		const account = bulldanAccount(p, context);
		const states = simulate ? [] : blank(s.n), equity = simulate ? blank(s.n) : null;
		const events = [], drawMarks = [], segs = [], activeLines = new Map(), supports = [];
		const selected = new Map(), sellOffsets = new Map();
		for (const mark of marks) {
			const id = bulldanSetupIds.get(mark.text);
			if (!id || !p[bulldanEntryOption(id)]) continue;
			if (!selected.has(mark.i)) selected.set(mark.i, []);
			selected.get(mark.i).push({ ...mark, id });
		}
		// 계획의 사이클과 ATR은 기준 구현과 같은 고정 기간을 쓴다.
		const ma25 = sma(s.c, 25), ma50 = sma(s.c, 50), ma200 = sma(s.c, 200), vol20 = p.crashStop ? sma(s.v, 20) : [];
		let atrValue = 0;
		const range = trueRange(s).map((tr, i) => (atrValue = i === 0 ? tr : (atrValue * 13 + tr) / 14));
		const pct = 100 / p.planSplits, escapeFactor = 1 + 2 * p.feePct / 100 + 0.003;
		const planContext = { closedBefore: context?.planClosedBefore };
		const price = value => bulldanFormat(value, 'price', context?.pricePrecision);
		let pos = null, latest = null;
		const record = (i, kind, text, reason, fill, fields = {}) => {
			const { qty, notional, margin, fee, pnl } = fill;
			const event = { i, kind, text, reason, setupReason: pos.setup.reason, fill: { qty, notional, margin, fee, pnl }, ...fields };
			if (!simulate && p.seed > 0) event.detail = bulldanFillLabel(kind, fill, account, p.leverage);
			events.push(event);
			if (simulate) return;
			const buy = bulldanBuyKinds.includes(kind), offset = buy ? 28 : (sellOffsets.get(i) ?? 28);
			if (!buy) sellOffsets.set(i, offset + 44);
			drawMarks.push({ i, price: buy ? s.l[i] : s.h[i], dir: buy ? 1 : -1, offset,
				text: event.detail ? `${ text } · ${ event.detail }` : text, subtitle: reason,
				color: buy ? '#22c55e' : fields.loss ? '#ef4444' : '#3b82f6' });
		};
		const sell = (i, kind, text, reason, price, { lots = pos.lots, fraction = 1, loss = false, liquidated = false } = {}) => {
			const qty = bulldanSum(lots, lot => lot.pct) * fraction;
			const fill = account.sell(pos, lots, fraction, price, liquidated);
			pos.realized += fill.realized;
			record(i, kind, text, reason, fill, { qty, price, loss, closed: pos.lots.length === 0 });
		};
		const lineAt = (i, key, price, color, text, dash = []) => {
			if (!Number.isFinite(price)) return;
			const previous = activeLines.get(key);
			if (previous?.pa === price && previous.b === i - 1 && previous.text === text) previous.b = i;
			else {
				if (previous?.b === i - 1) previous.b = i;
				const seg = { a: i, b: i, pa: price, pb: price, color, text, dash, point: true };
				activeLines.set(key, seg);
				segs.push(seg);
			}
		};
		const lines = (i, average, liquidation, goal) => {
			if (simulate) return;
			lineAt(i, 'stop', pos.stop, '#ef4444', '손절', [4, 4]);
			lineAt(i, 'average', average, '#f8fafc', '');
			lineAt(i, 'liquidation', liquidation?.price, '#a855f7', '청산가', [4, 4]);
			lineAt(i, 'goal', goal, '#22c55e', pos.rescue ? '구조 탈출' : pos.half ? '전량 익절' : '절반 익절', [4, 4]);
		};
		const goal = average => pos.rescue ? average * escapeFactor : pos.entry + (pos.half ? 3 : 1.5) * pos.atr;
		const rotationSupport = (currentATR, low, close) => {
			let support = -Infinity;
			for (const value of supports) {
				if (value < pos.lowBuy - 0.5 * pos.atr && low <= value + 0.5 * currentATR && close > value) support = Math.max(support, value);
			}
			return Number.isFinite(support) ? support : null;
		};
		const nextRotation = currentATR => {
			if (pos.filled >= p.planSplits) return null;
			if (p.rotationWhere === 0) return { price: pos.lowBuy - 1.5 * pos.atr, support: null };
			const support = rotationSupport(currentATR, -Infinity, Infinity);
			return { price: support === null ? null : support + 0.5 * currentATR, support };
		};
		const buy = (i, kind, reason) => {
			const close = s.c[i], fill = account.buy(pos, pct, close);
			if (!fill) return false;
			pos.filled++;
			fill.lot.rotation = kind === 'rotateBuy';
			pos.lowBuy = Math.min(pos.lowBuy, close);
			const label = kind === 'entry' ? '매수' : '순환 매수';
			const text = `${ label } ${ pos.filled }/${ p.planSplits }${ kind === 'entry' ? ` · ${ pos.setup.text }` : '' }`;
			record(i, kind, text, reason, fill, { qty: fill.lot.pct, price: close, setup: pos.setup.id });
			return true;
		};

		for (let i = 0; i < s.n; i++) {
			if (!bulldanClosed(s, i, context) || !bulldanClosed(s, i, planContext)) continue;
			const close = s.c[i], first = events.length;
			const known = ma50[i] !== null && ma200[i] !== null;
			const up = known && ma50[i] > ma200[i], down = known && ma50[i] < ma200[i];
			if (p.rotationWhere === 1 && i >= 10) {
				const pivot = s.l[i - 5];
				if (s.l.slice(i - 10, i + 1).every(low => low >= pivot)) supports.push(pivot);
			}
			if (pos) {
				const priorAverage = bulldanAverage(pos), priorLiquidation = bulldanLeverageInfo(pos, p);
				// 강제 청산은 장중 저가, 계획의 손절·사이클은 종가로 판정한다.
				const liquidated = pos.lots.filter(lot => lot.liquidation !== null && s.l[i] <= lot.liquidation);
				for (const lot of liquidated.sort((a, b) => b.liquidation - a.liquidation)) {
					sell(i, 'liquidation', '강제 청산', `저가 ${ price(s.l[i]) } · 차수 청산가 ${ price(lot.liquidation) } 도달 (매수가 ${ price(lot.price) })`,
						lot.liquidation, { lots: [lot], loss: true, liquidated: true });
				}
				if (pos.lots.length && crossDown(ma50, ma200, i)) {
					sell(i, 'cycle', '사이클 붕괴', `MA50 ${ price(ma50[i]) } < MA200 ${ price(ma200[i]) } · 하향 교차`, close, { loss: true });
				}
				else if (pos.lots.length && close < pos.stop) {
					sell(i, 'stop', pos.half && !pos.rescue ? '본절 청산' : '최종 손절',
						`종가 ${ price(close) } < ${ pos.stopBasis } ${ price(pos.stop) } · 하향 이탈`, close, { loss: true });
				}
				else if (pos.lots.length) {
					const { atr: A, entry } = pos;
					const recentHigh = p.crashStop ? Math.max(...s.h.slice(Math.max(0, i - 4), i + 1)) : 0;
					const crashDrop = p.crashStop && recentHigh - close >= 3 * A;
					const crashVolume = p.crashStop && s.o[i] - close >= 1.5 * A && vol20[i] > 0 && s.v[i] >= 2 * vol20[i];
					const last = pos.lots.findLast(lot => lot.rotation), average = bulldanAverage(pos), escape = average * escapeFactor;
					if (!pos.rescue && close < entry - 1.5 * A && (crashDrop || crashVolume)) {
						const crashReason = crashDrop ? `최근 5봉 고가 ${ price(recentHigh) } 대비 ${ bulldanFormat((recentHigh - close) / A, 'multiple') } ATR 하락`
							: `음봉 몸통 ${ bulldanFormat((s.o[i] - close) / A, 'multiple') } ATR · 거래량 평균의 ${ bulldanFormat(s.v[i] / vol20[i], 'multiple') }배`;
						sell(i, 'crash', '급락 손절', `종가 ${ price(close) } < 진입가 −1.5 ATR(${ price(entry - 1.5 * A) }) · ${ crashReason }`, close, { loss: true });
					}
					else if (last && close >= last.price + A) {
						sell(i, 'rotateSell', '순환 덜기', `최근 매수가 ${ price(last.price) } +1 ATR(${ price(last.price + A) }) · 종가 ${ price(close) } 도달`, close, { lots: [last] });
					}
					else if (pos.rescue && close >= escape) {
						sell(i, 'escape', '구조 탈출', `종가 ${ price(close) } ≥ 실효 평단 ${ price(average) } × (1 + 왕복 수수료 ${ bulldanFormat(2 * p.feePct, 'percent') }% + 0.3%) = ${ price(escape) }`, close);
					}
					else if (pos.filled < p.planSplits && !crashDrop && !crashVolume) {
						const wick = s.h[i] > s.l[i] ? (Math.min(s.o[i], close) - s.l[i]) / (s.h[i] - s.l[i]) : 0;
						if (close > s.o[i] || wick > 0.5) {
							const grid = pos.lowBuy - 1.5 * A;
							const support = p.rotationWhere === 1 ? rotationSupport(range[i], s.l[i], close) : null;
							if (p.rotationWhere === 0 ? s.l[i] <= grid : support !== null) {
								const reaction = close > s.o[i] ? `양봉 ${ price(s.o[i]) } → ${ price(close) }` : `아래꼬리 ${ bulldanFormat(wick * 100, 'percent') }%`;
								const level = p.rotationWhere === 0 ? `최저 매수가 ${ price(pos.lowBuy) } −1.5 ATR = ${ price(grid) }`
									: `확정 전저 ${ price(support) } +0.5 ATR = ${ price(support + 0.5 * range[i]) }`;
								if (buy(i, 'rotateBuy', `저가 ${ price(s.l[i]) } ≤ ${ level } · ${ reaction }`)) {
									pos.rescue = true;
									if (pos.filled === p.planSplits) {
										const stop = p.rotationWhere === 0 ? close - 1.5 * A : support - 0.5 * range[i];
										if (stop > pos.stop) {
											pos.stop = stop;
											pos.stopBasis = p.rotationWhere === 0 ? '마지막 매수가 −1.5 ATR' : '전저 −0.5 ATR';
										}
									}
								}
							}
						}
					}

					if (pos.lots.length && !pos.rescue) {
						const half = entry + 1.5 * A, full = entry + 3 * A;
						if (!pos.half && s.h[i] >= half) {
							sell(i, 'target', '익절 절반', `고가 ${ price(s.h[i]) } ≥ 진입가 ${ price(entry) } +1.5 ATR(${ price(half) }) · 본절선 ${ price(entry) }`,
								half, { fraction: 0.5 });
							pos.half = true;
							pos.stop = entry;
							pos.stopBasis = '본절선';
						}
						else if (pos.half && (s.h[i] >= full || (ma25[i] !== null && close < ma25[i]))) {
							const hit = s.h[i] >= full;
							sell(i, 'target', '익절 전량', hit ? `고가 ${ price(s.h[i]) } ≥ 진입가 +3 ATR(${ price(full) })`
								: `종가 ${ price(close) } < MA25 ${ price(ma25[i]) } · 아래에서 마감`, hit ? full : close);
						}
					}
				}
				const holding = pos.lots.length > 0;
				const average = holding ? bulldanAverage(pos) : priorAverage;
				lines(i, average, holding ? bulldanLeverageInfo(pos, p) : priorLiquidation, goal(average));
				if (!holding) pos = null;
			}
			else {
				const mark = selected.get(i)?.find(candidate => up || (down && (candidate.id === 'trap' || candidate.id === 'oversold')));
				if (mark && range[i] > 0 && close > 0 && account.cash > 0) {
					const budget = account.cash * (p.budgetPct / 100) * p.leverage;
					pos = { entry: close, atr: range[i], stop: close - 8 * range[i], stopBasis: '초기 지지(진입가 −8 ATR)',
						funding: { notional: budget, margin: budget / p.leverage, seed: account.cash, quote: account.quote },
						setup: { id: mark.id, text: mark.text, reason: mark.reason }, lots: [], filled: 0, lowBuy: close, realized: 0, half: false, rescue: false };
					if (buy(i, 'entry', `${ mark.reason } · MA50 ${ price(ma50[i]) } ${ up ? '>' : '<' } MA200 ${ price(ma200[i]) }`)) {
						activeLines.clear();
						lines(i, close, bulldanLeverageInfo(pos, p), goal(close));
					}
					else pos = null;
				}
			}
			if (simulate && context.closeAtEnd !== false && i === s.n - 1 && pos) {
				sell(i, 'end', '기간 종료 청산', `마지막 마감봉 종가 ${ price(close) }`, close);
				pos = null;
			}
			const average = pos ? bulldanAverage(pos) : null;
			const stopLoss = pos && p.seed > 0 ? Math.max(0, bulldanCost(pos) - bulldanQty(pos) * pos.stop) : null;
			const funding = stopLoss === null ? null : { ...pos.funding, stopLoss, stopPct: stopLoss / pos.funding.seed * 100 };
			latest = { close, cycle: up ? '상승' : down ? '하락' : '중립', ma50: ma50[i], leverageCaution: p.leverage > 5 ? p.leverage : null,
				position: pos ? { qty: bulldanQty(pos), remaining: bulldanSum(pos.lots, lot => lot.pct), average, stop: pos.stop, atr: pos.atr, funding,
					filled: pos.filled, splits: p.planSplits, rescue: pos.rescue, half: pos.half, goal: goal(average),
					escape: average * escapeFactor, nextRotation: nextRotation(range[i]), setup: pos.setup, liquidation: bulldanLeverageInfo(pos, p) } : null, actions: events.slice(first) };
			if (simulate) equity[i] = account.equity(pos, close);
			else states[i] = latest;
		}
		return { states, events, latest, marks: drawMarks, segs, ...(simulate ? { equity, initial: account.initial, fees: account.fees } : {}) };
	}

	function bulldanCalc(s, params, context) {
		const p = bulldanSettings(params), ma = {};
		for (const n of [7, 25, 50, 100, 200]) ma[`ma${ n }`] = movingBy(p.type, s, s.c, p[`ma${ n }`]);
		ma.vwma = volumeAverage(s, s.c, p.vwma);
		const baseKey = p.base === 0 ? 'vwma' : `ma${ [25, 50, 100, 200].includes(p.base) ? p.base : 50 }`;
		const base = ma[baseKey], baseLabel = baseKey === 'vwma' ? `VWMA${ p.vwma }` : `MA${ p[baseKey] }`;
		const strength = rsi(s.c, p.rsiLen), range = atr(s, p.atrLen), fast = atr(s, p.atrFast), slow = atr(s, p.atrSlow), vol = sma(s.v, p.volLen);
		const lows = pivots(s.l, p.left, p.right, false), highs = pivots(s.h, p.left, p.right, true);
		const marks = [], lowPoints = [], highPoints = [], usedLow = new Set(), usedHigh = new Set(), crosses = [];
		let lastGap = -Infinity, lastCrash = -Infinity, lastCross = -Infinity, pistolUsed = false, lUsed = false, osUsed = false, wickUsed = false, pullCount = 0, touching = false, chopped = false, squeezeRun = 0;
		const price = value => bulldanFormat(value, 'price', context?.pricePrecision);
		const mark = (i, text, reason) => {
			const item = { i, price: reason ? s.l[i] : s.h[i], dir: reason ? 1 : -1, text, color: reason ? 'up' : '#9ca3af' };
			if (reason) {
				const id = bulldanSetupIds.get(text);
				item.reason = `${ text }: ${ reason }${ p[bulldanEntryOption(id)] ? '' : ' (자동 계획 진입에는 안 씀)' }`;
			}
			marks.push(item);
		};
		const minLow = (a, b) => { let value = Infinity; for (let j = Math.max(0, a); j <= b; j++) value = Math.min(value, s.l[j]); return value; };
		for (let i = 0; i < s.n; i++) {
			if (!bulldanClosed(s, i, context)) continue;
			if (lows[i] !== null) lowPoints.push(i - p.right);
			if (highs[i] !== null) highPoints.push(i - p.right);
			while (lowPoints.length && i - lowPoints[0] > p.trapLookback) lowPoints.shift();
			while (highPoints.length && i - highPoints[0] > p.trapLookback) highPoints.shift();
			if (strength[i] !== null) {
				const trap = lowPoints.findLast(at => !usedLow.has(at) && strength[at] !== null && s.l[i] < s.l[at] && s.c[i] > s.l[at] && strength[i] > strength[at]);
				if (trap !== undefined) {
					usedLow.add(trap);
					if (p.trap) {
						const recentRsi = strength.slice(Math.max(0, i - p.strongBars + 1), i + 1).reduce((min, value) => Math.min(min, value ?? Infinity), Infinity);
						const strong = recentRsi <= p.os2;
						mark(i, strong ? '트랩★' : '트랩', `전저 ${ price(s.l[trap]) } → 저가 ${ price(s.l[i]) } 이탈 뒤 종가 ${ price(s.c[i]) } 회복, RSI ${ bulldanFormat(strength[trap], 'rsi') } → ${ bulldanFormat(strength[i], 'rsi') }${ strong ? ` · 최근 RSI ${ bulldanFormat(recentRsi, 'rsi') } ≤ ${ bulldanFormat(p.os2, 'rsi') }` : '' } — 베어트랩`);
					}
				}
				const bull = highPoints.findLast(at => !usedHigh.has(at) && strength[at] !== null && s.h[i] > s.h[at] && s.c[i] < s.h[at] && strength[i] < strength[at]);
				if (bull !== undefined) { usedHigh.add(bull); if (p.warnings && p.short) mark(i, '불트랩'); }
			}
			const cycle = ma.ma50[i] !== null && ma.ma200[i] !== null && ma.ma50[i] > ma.ma200[i];
			const trendAllowed = !p.cycle || cycle;
			const squeeze = fast[i] !== null && slow[i] > 0 && fast[i] / slow[i] < p.squeezeRatio;
			const slope = i >= p.slopeBars && base[i] !== null && base[i - p.slopeBars] !== null && base[i] > base[i - p.slopeBars];
			const touch = base[i] !== null && s.l[i] <= base[i] * (1 + p.touch / 100) && s.c[i] > base[i];
			if (range[i] > 0 && base[i] !== null && (s.h[i] - base[i]) / range[i] >= p.pistolGap) lastGap = i;
			if (!squeeze) pistolUsed = false;
			if (i >= 2 * p.riseBars - 1 && squeeze && i - lastGap < p.pistolLookback && slope && touch && trendAllowed && !pistolUsed) {
				const older = minLow(i - 2 * p.riseBars + 1, i - p.riseBars), newer = minLow(i - p.riseBars + 1, i);
				if (newer > older) {
					pistolUsed = true;
					if (p.pistol) mark(i, '권총', `급등 ${ bulldanFormat((s.h[lastGap] - base[lastGap]) / range[lastGap], 'multiple') } ATR 뒤 저점 ${ price(older) } → ${ price(newer) }, 단기/장기 ATR ${ bulldanFormat(fast[i] / slow[i], 'ratio') } < ${ bulldanFormat(p.squeezeRatio, 'ratio') } — 상승 중인 ${ baseLabel } ${ price(base[i]) } 재확인`);
				}
			}
			if ((ma.ma50[i] !== null && ma.ma200[i] !== null && ma.ma50[i] < ma.ma200[i]) || (ma.ma200[i] !== null && range[i] !== null && s.c[i] < ma.ma200[i] - p.crashGap * range[i])) {
				lastCrash = i;
			}
			const trio = [ma.ma25[i], ma.ma50[i], ma.ma100[i]], valid = trio.every(value => value !== null), top = valid ? Math.max(...trio) : null;
			const converged = valid && s.c[i] > 0 && (top - Math.min(...trio)) / s.c[i] <= p.converge / 100;
			if (!converged || (valid && s.c[i] < Math.min(...trio))) lUsed = false;
			if (i > 0 && valid && s.c[i] > top && [ma.ma25[i - 1], ma.ma50[i - 1], ma.ma100[i - 1]].every(value => value !== null)
				&& s.c[i - 1] <= Math.max(ma.ma25[i - 1], ma.ma50[i - 1], ma.ma100[i - 1])) lastCross = i;
			if (converged && i - lastCrash < p.lLookback && i > lastCross && i - lastCross <= p.retestBars && i >= p.slopeBars
				&& ma.ma50[i - p.slopeBars] !== null && ma.ma50[i] >= ma.ma50[i - p.slopeBars] && s.l[i] <= top * (1 + p.touch / 100) && s.c[i] > top && !lUsed) {
				lUsed = true;
				if (p.lshape) mark(i, 'ㄴ자', `급락 조건 ${ i === lastCrash ? '이번 봉' : `${ i - lastCrash }봉 전` }, 이평 3개 이격 ${ bulldanFormat((top - Math.min(...trio)) / s.c[i] * 100, 'percent') }% ≤ ${ bulldanFormat(p.converge, 'percent') }%, 상단 ${ price(top) }, ${ i - lastCross }봉 만에 재접근 — 저가 ${ price(s.l[i]) }, 종가 ${ price(s.c[i]) }`);
			}
			const wickShare = s.h[i] > s.l[i] ? (Math.min(s.o[i], s.c[i]) - s.l[i]) / (s.h[i] - s.l[i]) : 0;
			const wick = s.h[i] > s.l[i] && wickShare >= p.wickRatio;
			if (strength[i] === null || strength[i] > p.os1) osUsed = false;
			else if (!osUsed && s.c[i] > s.o[i] && (wick || (vol[i] > 0 && s.v[i] >= vol[i] * p.oversoldVol))) {
				osUsed = true;
				const strong = strength[i] <= p.os2;
				if (p.oversold) mark(i, strong ? '과매도2' : '과매도', `RSI ${ bulldanFormat(strength[i], 'rsi') }(기준 ${ bulldanFormat(strong ? p.os2 : p.os1, 'rsi') } 이하), 양봉 + ${ wick ? `아래꼬리 ${ bulldanFormat(wickShare * 100, 'percent') }%` : `거래량 평균의 ${ bulldanFormat(s.v[i] / vol[i], 'multiple') }배` } — 과매도 반등 시도`);
			}
			if (base[i] !== null && s.c[i] < base[i]) { pullCount = 0; touching = false; }
			if (touch && !touching && i > 0 && base[i - 1] !== null && s.c[i - 1] > base[i - 1] && slope && trendAllowed && s.v[i] < s.v[i - 1] && pullCount < p.pullbackMax) {
				pullCount++;
				if (p.pullback) mark(i, '눌림', `상승 ${ baseLabel } ${ price(base[i - p.slopeBars]) } → ${ price(base[i]) }, 저가 ${ price(s.l[i]) } 터치 · 거래량 ${ bulldanFormat(s.v[i], 'volume') } < 직전 ${ bulldanFormat(s.v[i - 1], 'volume') } — ${ pullCount }번째 지지 확인`);
			}
			touching = touch;
			if (ma.ma25[i] !== null && s.c[i] > ma.ma25[i]) wickUsed = false;
			if (!wickUsed && ma.ma25[i] !== null && s.c[i] < ma.ma25[i] && vol[i] > 0 && s.v[i] >= vol[i] * p.volMult && wick) {
				wickUsed = true;
				if (p.wick) mark(i, '꼬리', `종가 ${ price(s.c[i]) } < MA${ p.ma25 } ${ price(ma.ma25[i]) }, 아래꼬리 ${ bulldanFormat(wickShare * 100, 'percent') }% · 거래량 평균의 ${ bulldanFormat(s.v[i] / vol[i], 'multiple') }배 — 아래에서 매수세가 받아냄`);
			}
			if (p.breakout && squeezeRun >= p.squeezeBars && i >= p.squeezeBars && trendAllowed && s.c[i] > s.o[i] && ma.vwma[i] !== null && s.c[i] > ma.vwma[i]) {
				const start = i - p.squeezeBars, middle = start + Math.floor(p.squeezeBars / 2);
				let high = -Infinity; for (let j = start; j < i; j++) high = Math.max(high, s.h[j]);
				const older = minLow(start, middle - 1), newer = minLow(middle, i - 1);
				if (s.c[i] > high && newer > older) mark(i, '돌파', `${ squeezeRun }봉 수렴 뒤 저점 ${ price(older) } → ${ price(newer) }, 종가 ${ price(s.c[i]) } > 전고 ${ price(high) }·VWMA${ p.vwma } ${ price(ma.vwma[i]) } — 양봉 돌파`);
			}
			squeezeRun = squeeze ? squeezeRun + 1 : 0;
			if (p.warnings && cycle && strength[i] !== null && strength[i] >= p.ob2 && i > 0 && strength[i - 1] !== null && strength[i - 1] < p.ob2) mark(i, '숏주의');
			crosses.push(Number(crossUp(s.c, ma.ma25, i) || crossDown(s.c, ma.ma25, i)) + Number(crossUp(s.c, ma.ma50, i) || crossDown(s.c, ma.ma50, i)));
			const chop = i >= p.chopBars - 1 && crosses.slice(-p.chopBars).reduce((a, b) => a + b, 0) >= p.chopCount;
			if (chop && !chopped && p.warnings) mark(i, '횡보');
			chopped = chop;
		}
		const segs = [];
		if (p.showBoxes && s.n >= 2) {
			const end = s.n - 1, start = Math.max(0, s.n - p.boxBars);
			const { low, high } = bulldanBox(s, start, end);
			if (high > low) for (const level of [-3, -2, -1, 0, 0.5, 1, 2, 3, 4]) segs.push({ a: start, b: end, pa: low + level * (high - low), pb: low + level * (high - low), color: level === 0.5 ? '#4b5563' : '#9ca3af', dash: [4, 4] });
		}
		const latestSetup = marks.findLast(mark => mark.reason) ?? null;
		if (!p.plan) return { ...ma, $signalMarks: marks, $bulldanSetup: latestSetup, $draw: { marks: marks.slice(-300), segs } };
		const plan = bulldanPlan(s, p, context, marks);
		return { ...ma, $signalMarks: marks, $bulldanSetup: latestSetup, $plan: plan, $draw: { marks: [...marks.slice(-300), ...plan.marks], segs: [...segs, ...plan.segs] } };
	}
	function bulldanRsiCalc(s, params, context) {
		const p = bulldanSettings(params), value = rsi(s.c, p.rsiLen);
		const highs = pivots(s.h, p.prd, p.prd, true), lows = pivots(s.l, p.prd, p.prd, false);
		for (let i = 0; i < s.n; i++) if (!bulldanClosed(s, i, context)) { highs[i] = null; lows[i] = null; }
		const segs = p.divergence ? scanDivergences(s, { prd: p.prd, bars: p.divBars, min: 1, hidden: 0 }, [value], highs, lows) : [];
		return { rsi: value, $closed: value.map((_, i) => bulldanClosed(s, i, context)), $colors: { rsi: value.map(v => !p.stageColors || v === null ? null : v <= p.os2 ? '#1d4ed8' : v <= p.os1 ? '#3b82f6' : v >= p.ob2 ? '#b91c1c' : v >= p.ob1 ? '#ef4444' : '#9ca3af') },
			$signalSegs: segs, $draw: { segs: segs.slice(-60).map(seg => ({ ...seg, pa: value[seg.a], pb: value[seg.b], text: '', color: seg.color === 'up' ? '#22c55e' : '#ef4444' })) } };
	}
	customDefs.unshift(
		custom('bulldan', '불장단타왕', 'Bulldan Trading Set', '불장단타왕', '불장 단타왕 이평 rsi 트랩 권총 눌림', '불장단타왕 공개 강의', true, 'price', bulldanParams,
			[...[7, 25, 50, 100, 200].map((n, i) => line(`ma${ n }`, `${ n }선`, ['#a855f7', '#f97316', '#22c55e', '#38bdf8', '#ef4444'][i], { width: n === 50 || n === 200 ? 2 : 1 })), line('vwma', 'VWMA', '#e5e7eb')], bulldanCalc,
			shapes({ group: 'personal', compactLegend: true, signalDetail: bulldanSignalDetail, companions: [['showRsi', 'bulldanRsi'], ['showProfile', 'vpsr']], signals: [
				...bulldanEntries.map(([id, ...texts]) => [id, `불장단타왕: ${ texts[0] } 매수`, (out, s) => bulldanMarkHits(out, s.n, texts)]), ...bulldanPlanSignals,
			] })),
		custom('bulldanRsi', '불장단타왕 RSI (세트)', 'Bulldan RSI', '불장단타왕 RSI', '불장 rsi 다이버전스', '불장단타왕 공개 강의', false, 'osc', bulldanRsiParams,
			[line('rsi', 'RSI', '#9ca3af', { width: 2 })], bulldanRsiCalc, shapes({ group: 'personal', setOnly: true, compactLegend: true, paneDraw: true, levels: params => {
				const p = bulldanSettings(params);
				return [p.os2, p.os1, p.ob1, p.ob2];
			}, signals: [
				...[[ 'os1', '과매도 1단계 진입', true ], [ 'os2', '과매도 2단계 진입', true ], [ 'ob1', '과매수 1단계 진입', false ], [ 'ob2', '과매수 2단계 진입', false ]].map(([id, label, low]) => [id, label, (out, s, params) => {
					const p = bulldanSettings(params), level = p[id];
					return out.rsi.map((v, i) => out.$closed?.[i] !== false && i > 0 && v !== null && out.rsi[i - 1] !== null && (low ? v <= level && out.rsi[i - 1] > level : v >= level && out.rsi[i - 1] < level));
				}]), ...divergenceSignals().slice(0, 2).map(([id, label, fn]) => [id, label, (out, s, p) => fn(out, s, bulldanSettings(p))]),
			] })));


	function strategyDrawData(s, marks, segs, context) {
		const trades = [], active = new Map();
		const drawMarks = marks.map(mark => {
			const coin = !!mark.kind, entry = coin ? mark.kind === 'entry' : mark.dir > 0;
			const star = mark.kind === 'confluence', below = (entry || star) && mark.dir > 0;
			const key = mark.key ?? mark.strategy;
			let label = mark.text, tradeIndex;
			if (entry) {
				const trade = { strategy: mark.strategy, dir: mark.dir, from: mark.i, to: s.n - 1, entry: mark.price, endPrice: s.c.at(-1), open: true };
				tradeIndex = trades.length;
				active.set(key, tradeIndex);
				trades.push(trade);
				const action = coin ? (below ? '롱' : '숏') : '매수';
				label = action + ' ' + mark.strategy.replace(/ (롱|숏)$/, '');
			}
			else if (!star) {
				tradeIndex = active.get(key);
				if (tradeIndex !== undefined) Object.assign(trades[tradeIndex], { to: mark.i, endPrice: mark.price, open: false });
				active.delete(key);
				label = '매도';
			}
			return { ...mark, tradeIndex, exit: !entry && !star, style: star ? 'star' : 'pill', anchor: below ? s.l[mark.i] : s.h[mark.i], below, label };
		});
		return { marks: drawMarks, segs, trades, pricePrecision: context?.pricePrecision };
	}

	// 주식 전략은 같은 봉에 신호가 나와도 보유 기간과 청산을 각각 계산한다.
	function stockStrategyCalc(s, p, context, group) {
		const useIbs = group !== 'growth' || p?.ibs >= 1, useTrend = group !== 'tech';
		const ma200 = sma(s.c, 200), ma50 = useTrend ? sma(s.c, 50) : null;
		const marks = [], segs = [];
		let ibsLine = null, trendEntry = null, trendLine = null;
		const record = (i, entry, strategy, level, expired = false) => {
			const price = s.c[i], buy = i === entry, dir = buy ? 1 : -1;
			const gain = (price / s.c[entry] - 1) * 100;
			const text = buy ? strategy : `${ gain > 0 ? '+' : '' }${ gain.toFixed(1) }%`;
			const color = buy ? '#22c55e' : expired || gain === 0 ? '#9ca3af' : gain > 0 ? '#3b82f6' : '#ef4444';
			const previous = marks.at(-1);
			const offset = previous?.i === i && previous.dir === dir ? 24 : 0;
			marks.push({ i, price, dir, text, color, offset, strategy, level, expired });
		};
		for (let i = 199; i < s.n; i++) {
			if (!bulldanClosed(s, i, context)) continue;
			const close = s.c[i];
			if (ibsLine) {
				ibsLine.b = i;
				const crossed = close > s.h[i - 1];
				if (crossed || i - ibsLine.a >= 5) {
					record(i, ibsLine.a, 'IBS', ibsLine.pa, !crossed);
					ibsLine = null;
				}
			}
			else if (useIbs && close > ma200[i] && s.h[i] > s.l[i] && (close - s.l[i]) / (s.h[i] - s.l[i]) < 0.2) {
				ibsLine = { a: i, b: i, pa: s.h[i], pb: s.h[i], color: '#3b82f6', dash: [4, 3], point: true };
				segs.push(ibsLine);
				record(i, i, 'IBS', s.h[i]);
			}
			if (!useTrend) continue;
			const stop = ma50[i];
			if (trendEntry !== null) {
				const previous = ma50[i - 1];
				segs.push({ a: i - 1, b: i, pa: previous, pb: previous, color: '#f97316', dash: [], text: '' });
				if (stop !== previous) segs.push({ a: i, b: i, pa: previous, pb: stop, color: '#f97316', dash: [], text: '' });
				trendLine = segs.at(-1);
				if (close < stop || i - trendEntry >= 300) {
					record(i, trendEntry, '추세', stop, close >= stop);
					trendEntry = null;
				}
			}
			else if (stop > ma200[i] && crossUp(s.c, ma50, i)) {
				trendEntry = i;
				record(i, i, '추세', stop);
				segs.push({ a: i, b: i, pa: stop, pb: stop, color: '#f97316', dash: [], point: true });
				trendLine = segs.at(-1);
			}
		}
		if (ibsLine) ibsLine.text = '매도 기준';
		if (trendEntry !== null) trendLine.text = 'SMA50 손절선';
		const draw = strategyDrawData(s, marks, segs, context);
		if (context?.interval && context.interval !== '1d') {
			draw.lines = ['백테스트는 일봉 기준'];
			draw.tones = ['warn'];
		}
		return { ma200, $signalMarks: marks, $draw: draw };
	}

	const stockStrategyConditions = [
		['buy', '모든 진입', mark => mark.dir > 0],
		['sell', '모든 청산', mark => mark.dir < 0],
		['ibsBuy', 'IBS 눌림 매수', mark => mark.dir > 0 && mark.strategy === 'IBS'],
		['trendBuy', '50일선 추세 매수', mark => mark.dir > 0 && mark.strategy === '추세'],
	];
	const strategySignals = conditions => conditions.map(([id, label, match]) => [id, label, (out, s) => {
		const hits = new Array(s.n).fill(false);
		for (const mark of out.$signalMarks) if (match(mark)) hits[mark.i] = true;
		return hits;
	}]);
	const stockStrategySignals = strategySignals(stockStrategyConditions);
	function stockStrategyDetail(out, id, index, cond, context) {
		const condition = stockStrategyConditions.find(([key]) => key === id);
		if (!condition) return;
		const price = value => bulldanFormat(value, 'price', context?.pricePrecision);
		return out.$signalMarks.filter(mark => mark.i === index && condition[2](mark)).map(mark => {
			const action = mark.dir > 0 ? '진입' : `${ mark.expired ? '기간 만료 ' : '' }청산 ${ mark.text }`;
			const rule = mark.strategy === 'IBS' ? `매도 기준가(진입 봉 고가) ${ price(mark.level) } · 진입 후 5봉 만료` : `SMA50 손절선 ${ price(mark.level) }`;
			return `${ mark.strategy } ${ action } · 기준가 ${ price(mark.price) } · ${ rule }`;
		}).join('\n');
	}
	for (const [id, group, sector] of [['stratSemi', 'semi', '반도체'], ['stratTech', 'tech', '빅테크'], ['stratGrowth', 'growth', '고변동 성장주']]) {
		const name = `커스텀 전략 (${ sector })`;
		customDefs.push(custom(id, name, name, name, '주식 전략 IBS 눌림 50일선 추세 일봉', 'ChartDesk', true, 'price',
			group === 'growth' ? [bool('ibs', 'IBS 눌림 사용', 0)] : [], [line('ma200', 'SMA200', '#a855f7')],
			(s, p, context) => stockStrategyCalc(s, p, context, group),
			shapes({ group: 'personal', compactLegend: true, signals: stockStrategySignals, signalDetail: stockStrategyDetail })));
	}

	// 확정된 최근 스윙만 사용한다. 스윕 당시의 반대편 스윙을 종가로 돌파해야 주문이 생긴다.
	function coinIctOrders(s, context, dir, sweptPivots, oppositePivots) {
		const orders = new Map(), long = dir > 0;
		let liquidity = null, structure = null, sweep = null;
		for (let i = 6; i < s.n && bulldanClosed(s, i, context); i++) {
			const wick = long ? s.l[i] : s.h[i], extreme = long ? s.h[i] : s.l[i];
			if (sweptPivots[i] !== null) liquidity = sweptPivots[i];
			if (oppositePivots[i] !== null) structure = oppositePivots[i];
			if (sweep && dir * (wick - sweep.stop) < 0) sweep = null;
			if (sweep) {
				sweep.extreme = long ? Math.max(sweep.extreme, extreme) : Math.min(sweep.extreme, extreme);
				if (i - sweep.i >= 2 && ictGapDirection(s, i) === dir) sweep.gap = true;
				if (dir * (s.c[i] - sweep.structure) > 0) {
					if (sweep.gap) orders.set(i, { i, dir, stop: sweep.stop, entry: sweep.extreme + 0.705 * (sweep.stop - sweep.extreme) });
					sweep = null;
				}
			}
			if (structure !== null && dir * (s.c[i] - structure) > 0) structure = null;
			if (liquidity !== null && dir * (wick - liquidity) < 0) {
				if (structure !== null && dir * (s.c[i] - liquidity) > 0) sweep = { i, stop: wick, extreme, structure, gap: false };
				liquidity = null;
			}
		}
		return orders;
	}

	const coinStrategies = { oversold: '과매도 반등', lshape: 'ㄴ자', wick: '꼬리', ictLong: 'ICT 롱', ictShort: 'ICT 숏' };
	function coinStrategyCalc(s, p, context) {
		const { ma50, ma200, $signalMarks: setups } = bulldanCalc(s, { plan: 0 }, context);
		const range = atr(s, 14), highs = pivots(s.h, 3, 3, true), lows = pivots(s.l, 3, 3, false);
		const orders = { ictLong: coinIctOrders(s, context, 1, lows, highs), ictShort: coinIctOrders(s, context, -1, highs, lows) };
		const pending = new Map(), positions = new Map(), lastEntries = new Map(), lastStars = new Map();
		const marks = [], segs = [];
		let nextSetup = 0, lastClosed = -1;
		const record = mark => {
			let offset = 0;
			for (let j = marks.length - 1; j >= 0 && marks[j].i === mark.i; j--) {
				if (marks[j].dir === mark.dir) offset += 20;
			}
			marks.push({ ...mark, offset });
		};
		const level = (i, price, color, dash = []) => {
			const seg = { a: i, b: i, pa: price, pb: price, color, dash, point: true };
			segs.push(seg);
			return seg;
		};
		const enter = (i, key, dir, entry, stop, target) => {
			const pos = { key, strategy: coinStrategies[key], dir, entry, stop, target, start: i, peak: entry, trailing: key === 'lshape',
				stopLine: level(i, stop, '#ef4444'), targetLine: target === null ? null : level(i, target, '#22c55e', [2, 3]) };
			positions.set(key, pos);
			const mark = { i, key, strategy: pos.strategy, dir, entry, stop, target, price: entry, kind: 'entry', text: pos.strategy, color: dir > 0 ? '#22c55e' : '#ef4444' };
			record(mark);
			const overlap = [...lastEntries.values()].filter(other => other.key !== key && other.dir === dir && i - other.i <= 2);
			if (overlap.length) {
				const star = lastStars.get(dir);
				if (star?.i === i) star.entries.push(mark);
				else {
					const entries = [...overlap, mark];
					record({ ...mark, kind: 'confluence', text: '★', color: '#fbbf24', entries });
					lastStars.set(dir, { i, entries });
				}
			}
			lastEntries.set(key, mark);
		};
		for (let i = 0; i < s.n && bulldanClosed(s, i, context); i++) {
			lastClosed = i;
			const close = s.c[i], up = ma200[i] !== null && ma50[i] > ma200[i] && close > ma200[i];
			const mixed = ma200[i] !== null && !up && !(ma50[i] < ma200[i] && close < ma200[i]);
			// 지정가는 MSS 다음 봉부터 12번째 봉까지 체결할 수 있다.
			for (const [key, order] of pending) {
				if (s.l[i] <= order.entry && order.entry <= s.h[i]) {
					pending.delete(key);
					if (up) enter(i, key, order.dir, order.entry, order.stop, order.dir > 0 ? null : order.entry - 3 * (order.stop - order.entry));
				}
				else if (i - order.i === 12) pending.delete(key);
			}
			for (const [key, pos] of positions) {
				pos.stopLine.b = i;
				if (pos.targetLine) pos.targetLine.b = i;
				const long = pos.dir > 0, stopped = long ? s.l[i] <= pos.stop : s.h[i] >= pos.stop;
				// 숏 지정가 체결 봉에서는 체결 전에 저가를 찍었을 수 있어, 체결 후 도달이 확인되는 목표만 인정한다.
				const canTake = pos.start < i || s.o[i] >= pos.entry || close <= pos.target;
				const reached = pos.target !== null && (long ? s.h[i] >= pos.target : canTake && s.l[i] <= pos.target);
				const expired = i - pos.start >= (key === 'lshape' ? 300 : 96);
				if (stopped || reached || expired) {
					const price = stopped ? pos.stop : reached ? pos.target : close;
					const gain = pos.dir * (price - pos.entry) / pos.entry * 100;
					const reason = stopped ? (pos.trailing ? '추적 손절' : '손절') : reached ? '익절' : '기간 만료';
					record({ i, key, strategy: pos.strategy, kind: 'exit', dir: -pos.dir, entry: pos.entry, stop: pos.stop, target: pos.target, price, reason,
						text: `${ gain > 0 ? '+' : '' }${ gain.toFixed(1) }%`, color: reason === '기간 만료' || gain === 0 ? '#9ca3af' : gain > 0 ? '#3b82f6' : '#ef4444' });
					positions.delete(key);
					continue;
				}
				if (pos.target !== null) continue;
				// 체결 봉에서 체결 이후임이 확실한 가격은 종가다. 새 손절선은 다음 봉부터 적용한다.
				const best = key === 'ictLong' && i > pos.start ? s.h[i] : close;
				pos.peak = Math.max(pos.peak, best);
				if (!pos.trailing && pos.peak > pos.entry + (pos.entry - pos.stop)) pos.trailing = true;
				const nextStop = pos.peak - (key === 'lshape' ? 4 : 3) * range[i];
				if (pos.trailing && nextStop > pos.stop) {
					segs.push({ a: i, b: i, pa: pos.stop, pb: nextStop, color: '#ef4444' });
					pos.stopLine = level(i, nextStop, '#ef4444');
					pos.stop = nextStop;
				}
			}
			// 불장단타왕 진입은 신호 봉의 종가이므로 그 봉의 고저로 즉시 청산하지 않는다.
			while (nextSetup < setups.length && setups[nextSetup].i === i) {
				const key = bulldanSetupIds.get(setups[nextSetup++].text);
				if (key !== 'oversold' && key !== 'lshape' && !(key === 'wick' && mixed)) continue;
				if (positions.has(key) || !(range[i] > 0)) continue;
				const stop = close - (key === 'lshape' ? 4 : 3) * range[i];
				enter(i, key, 1, close, stop, key === 'lshape' ? null : close + 3 * range[i]);
			}
			for (const key of ['ictLong', 'ictShort']) {
				const order = orders[key].get(i);
				if (order && up && !positions.has(key) && !pending.has(key)) pending.set(key, order);
			}
		}
		for (const pos of positions.values()) {
			pos.stopLine.text = '손절';
			if (pos.targetLine) pos.targetLine.text = '목표';
		}
		for (const order of pending.values()) {
			const entryLine = level(order.i, order.entry, order.dir > 0 ? '#22c55e' : '#ef4444', [4, 3]);
			const stopLine = level(order.i, order.stop, '#ef4444', [4, 3]);
			entryLine.b = stopLine.b = lastClosed;
			entryLine.text = order.dir > 0 ? '롱 지정가' : '숏 지정가';
			stopLine.text = '손절';
		}
		const draw = strategyDrawData(s, marks, segs, context);
		if (context?.interval && context.interval !== '4h') {
			draw.lines = ['백테스트는 4시간봉 기준'];
			draw.tones = ['warn'];
		}
		return { ma200, $signalMarks: marks, $draw: draw };
	}

	const coinStrategyConditions = [
		['buy', '롱 진입', m => m.kind === 'entry' && m.dir === 1],
		['sell', '모든 청산', m => m.kind === 'exit'],
		['short', '숏 진입', m => m.kind === 'entry' && m.dir === -1],
		['confluence', '같은 방향 진입 겹침', m => m.kind === 'confluence'],
		...['oversold', 'lshape', 'wick'].map(key => [key, coinStrategies[key], m => m.kind === 'entry' && m.key === key]),
		['ict', 'ICT 진입', m => m.kind === 'entry' && (m.key === 'ictLong' || m.key === 'ictShort')],
	];
	function coinStrategyDetail(out, id, index, cond, context) {
		const condition = coinStrategyConditions.find(([key]) => key === id);
		if (!condition) return;
		const price = value => bulldanFormat(value, 'price', context?.pricePrecision);
		return out.$signalMarks.filter(m => m.i === index && condition[2](m)).flatMap(m => m.entries ?? [m]).map(m => {
			const target = m.target !== null ? `익절가 ${ price(m.target) }` : m.key === 'lshape' ? '4 ATR 추적' : '+1R 초과 후 3 ATR 추적';
			const exit = m.kind === 'exit' ? ` · ${ m.reason } 청산가 ${ price(m.price) } (${ m.text })` : '';
			return `${ m.strategy } · 진입가 ${ price(m.entry) } · 손절가 ${ price(m.stop) } · ${ target }${ exit }`;
		}).join('\n');
	}
	customDefs.push(custom('stratCoin', '커스텀 전략 (코인)', '커스텀 전략 (코인)', '커스텀 전략 (코인)', '코인 전략 과매도 ㄴ자 꼬리 ICT 4시간봉', 'ChartDesk', true, 'price',
		[], [line('ma200', 'SMA200', '#a855f7')], coinStrategyCalc,
		shapes({ group: 'personal', compactLegend: true, signals: strategySignals(coinStrategyConditions), signalDetail: coinStrategyDetail })));

	function source(bars) {
		const s = { n: bars.length, t: [], o: [], h: [], l: [], c: [], v: [], hl2: [], hlc3: [] };
		for (const bar of bars) {
			s.t.push(bar.time);
			s.o.push(bar.open);
			s.h.push(bar.high);
			s.l.push(bar.low);
			s.c.push(bar.close);
			s.v.push(bar.volume);
			s.hl2.push((bar.high + bar.low) / 2);
			s.hlc3.push((bar.high + bar.low + bar.close) / 3);
		}
		return s;
	}

	/** 시간 오름차순으로 받은 마감봉을 실제 금액으로 시뮬레이션한다. */
	function bulldanPlanSimulate(bars, params = {}) {
		const plan = bulldanCalc(source(bars), params, { simulate: true, closeAtEnd: params?.closeAtEnd, pricePrecision: params?.pricePrecision }).$plan;
		const initialSeed = plan?.initial ?? (bulldanSettings(params).seed || 100);
		const equity = plan?.equity ?? new Array(bars.length).fill(initialSeed);
		const trades = [];
		let open = null;
		const events = (plan?.events ?? []).map(event => {
			const time = bars[event.i].time;
			const { qty = 0, margin = 0, notional = 0, fee = 0, pnl = 0 } = event.fill ?? {};
			if (event.kind === 'entry') open = { entryIndex: event.i, entryTime: time, entryPrice: event.price, setup: event.setup, setupReason: event.reason, pnl: 0, fees: 0 };
			if (open) {
				open.pnl += pnl;
				open.fees += fee;
				if (event.closed) {
					trades.push({ ...open, exitIndex: event.i, exitTime: time, exitPrice: event.price, holdBars: event.i - open.entryIndex, reason: event.text, detail: event.reason });
					open = null;
				}
			}
			return { i: event.i, time, type: event.kind, pct: event.qty, qty, price: event.price, pnl, label: event.text, reason: event.reason, margin, notional, fee, closed: event.closed === true };
		});
		let peak = initialSeed, maxDrawdownPct = 0;
		for (const value of equity) {
			peak = Math.max(peak, value);
			maxDrawdownPct = Math.max(maxDrawdownPct, (1 - value / peak) * 100);
		}
		const wins = trades.filter(trade => trade.pnl > 0), loss = -bulldanSum(trades.filter(trade => trade.pnl < 0), trade => trade.pnl);
		const gain = bulldanSum(wins, trade => trade.pnl), netPnl = (equity.at(-1) ?? initialSeed) - initialSeed;
		const stats = { trades: trades.length, winRate: trades.length ? wins.length / trades.length : 0, netPnl, netPct: netPnl / initialSeed * 100,
			maxDrawdownPct, profitFactor: loss ? gain / loss : gain ? Infinity : 0,
			avgHoldBars: trades.length ? bulldanSum(trades, trade => trade.holdBars) / trades.length : 0, fees: plan?.fees ?? 0 };
		return { initialSeed, events, trades, equity, stats, open: open ? { ...plan.latest.position, ...open } : null };
	}

	const all = [...defs, ...moreDefs, ...customDefs];
	for (const def of all) def.group ??= 'tech';

	return { defs: all, byId: new Map(all.map(def => [def.id, def])), source, bulldanPlanSimulate, bulldanFormat, bulldanAlertKinds, bulldanAlertMask, bulldanAlertSetups, bulldanHistoryLength };
})();
