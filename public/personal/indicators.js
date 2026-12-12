(() => {
	'use strict';

	const { register, source, lib } = window.ChartDeskIndicators;
	const {
		custom, num, line, hist, shapes, drawIndicatorNotes,
		blank, signed, sma, atr, trueRange, rsi, pivots, crossUp, crossDown,
		MA_TYPES, movingBy, volumeAverage, divergenceSignals, scanDivergences, ictGapDirection,
		fractionDigits: bulldanDigits, formatNumber, formatPrice,
	} = lib;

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

	register([custom('wonyo', 'GOSU 지표', 'GOSU Indicator', 'GOSU 지표', 'gosu 고수 워뇨띠 변동성 역추세 급등 급락 환경 레짐 추격', '공개 거래내역(비트멕스 2018~2021) 직접 분석', false, 'osc',
		[
			num('vol', '고변동 기준 (7일 변동폭 %)', 15, 1, 1),
			num('quiet', '저변동 기준 (7일 변동폭 %)', 7, 1, 1),
			num('stretch', '과열 기준 (20시간 평균에서 ATR 배수)', 3, 0.5, 0.5),
			num('crash', '하루 급락 기준 (%)', 10, 1, 1),
			num('plan', '진입·목표선 표시 (1 켬 · 0 끔)', 1, 0, 1),
		],
		[line('move', '7일 변동폭 %', '#f5a623', { width: 2 }), hist('three', '3일 등락 %')],
		wonyoRegime, { draw: drawWonyo, drawSeriesKeys: ['upper', 'lower', 'top', 'bottom'], group: 'personal', levels: [15, 7] })], {}, { after: 'ict' });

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
	function bulldanLegendText(out, precision) {
		const plan = out?.$plan?.latest;
		const latestSetup = out?.$bulldanSetup;
		if (!plan) return latestSetup ? `최근 타점 · ${ latestSetup.reason }` : '';
		const { close, cycle, ma50, position, actions } = plan;
		const price = value => bulldanFormat(value, 'price', precision);
		const percent = value => `${ bulldanFormat(value, 'percent') }%`;
		const level = value => {
			if (close <= 0) return price(value);
			const change = (value / close - 1) * 100;
			return `${ price(value) }(${ change >= 0 ? '+' : '' }${ percent(change) })`;
		};
		const parts = [];
		if (actions.length) parts.push(`지금: ${ actions.map(action => {
			return [action.text, action.kind === 'entry' ? null : action.reason, action.detail].filter(Boolean).join(' · ');
		}).join(' / ') }`);
		if (position) {
			parts.push('보유 중', `진입 이유: ${ position.setup.reason }`,
				`${ position.rescue ? '구조 중' : '분할' } ${ position.filled }/${ position.splits }`,
				`남은 ${ percent(position.remaining) }`, `실효 평단 ${ price(position.average) }`,
				`${ position.rescue ? '탈출가' : position.half ? '전량 익절가' : '절반 익절가' } ${ level(position.goal) }`, `손절 ${ level(position.stop) }`);
			const funding = position.funding;
			if (funding) {
				const unit = funding.quote === 'KRW' ? '원' : funding.quote;
				const amount = value => `${ bulldanFormat(value, 'money') }${ unit ? ` ${ unit }` : '' }`;
				parts.push(`계획 전체: 증거금 ${ amount(funding.margin) } / 포지션 ${ amount(funding.notional) }`,
					`보유분 손절 예상 -${ amount(funding.stopLoss) }(시드 -${ percent(funding.stopPct) })`);
			}
			const liquidation = position.liquidation;
			if (liquidation?.price != null) parts.push(`청산가(근사) ${ level(liquidation.price) }`);
			if (liquidation?.warning) parts.push(liquidation.warning);
		}
		else {
			parts.push('대기', `사이클 ${ cycle }`);
			if (ma50 !== null) parts.push(`MA50 ${ level(ma50) }`);
		}
		if (latestSetup && latestSetup.reason !== position?.setup.reason) parts.push(`최근 타점 · ${ latestSetup.reason }`);
		if (plan.leverageCaution) parts.push(`${ plan.leverageCaution }배 설정 주의`);
		return parts.join(' · ');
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
	function bulldanFormat(value, kind, precision) {
		if (kind === 'price') return formatPrice(value, precision);
		let digits = 2, minimum = 0;
		if (kind === 'quantity') digits = bulldanDigits(precision);
		else if (kind === 'rsi' || kind === 'multiple') minimum = digits = 1;
		else if (kind === 'money') minimum = digits;
		return formatNumber(value, digits, minimum, kind === 'money' || kind === 'quantity');
	}
	const bulldanSum = (lots, value) => lots.reduce((total, lot) => total + value(lot), 0);
	const bulldanCost = pos => bulldanSum(pos.lots, lot => lot.qty * lot.price);
	const bulldanQty = pos => bulldanSum(pos.lots, lot => lot.qty);
	const bulldanAverage = pos => (bulldanCost(pos) - pos.realized) / bulldanQty(pos);
	const bulldanEpsilon = 1e-8;
	const bulldanMaintenance = 0.005;
	const bulldanLiquidation = (price, leverage) => leverage > 1 ? price * (1 - 1 / leverage + bulldanMaintenance) : null;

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

	function bulldanSignals(s, p, context, ma) {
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
		return marks;
	}

	// 각 차트에서 마감한 신호·계획만 공유한다. 진행 봉의 이평과 박스는 매번 갱신한다.
	const bulldanRecent = [];
	const bulldanFields = ['t', 'o', 'h', 'l', 'c', 'v'];
	function bulldanSameHistory(previous, s, cutoff, planCutoff) {
		const last = s.n - 1, same = Object.is;
		if (previous.t.length !== s.n || previous.t[last] !== s.t[last]) return false;
		// 마감 시각 자체는 틱마다 이동한다. 두 경계 중 하나라도 봉을 지나면 다시 계산한다.
		for (let i = 0; i < last; i++) {
			const time = s.t[i];
			if (previous.t[i] !== time || (time < cutoff) !== (time < previous.cutoff)
				|| (time < planCutoff) !== (time < previous.planCutoff)) return false;
			if (!same(previous.c[i], s.c[i]) || !same(previous.v[i], s.v[i]) || !same(previous.o[i], s.o[i])
				|| !same(previous.h[i], s.h[i]) || !same(previous.l[i], s.l[i])) return false;
		}
		return true;
	}

	// 상태 안의 이벤트와 선도 공유되므로 소비자가 다음 틱의 결과를 수정할 수 없게 한다.
	function bulldanFreeze(state) {
		const { freeze, isFrozen, values } = Object;
		function visit(value) {
			if (!value || typeof value !== 'object' || isFrozen(value)) return;
			for (const child of values(value)) visit(child);
			freeze(value);
		}
		visit(state);
	}

	function bulldanClosedState(s, p, context, ma) {
		const live = !context?.simulate && s.n > 1 && Number.isFinite(context?.closedBefore)
			&& s.t[s.n - 1] >= context.closedBefore;
		const cutoff = context?.closedBefore;
		const planCutoff = Number.isFinite(context?.planClosedBefore) ? context.planClosedBefore : Infinity;
		const info = context?.info;
		const key = live && [context.symbol, context.interval, context.pricePrecision,
			info?.base, info?.quote, info?.quantityPrecision, ...Object.values(p)];
		const cacheable = live && key.every(v => v === null || typeof v !== 'object');
		if (cacheable) {
			const index = bulldanRecent.findIndex(entry => key.every((v, i) => Object.is(v, entry.key[i])));
			if (index >= 0) {
				const [previous] = bulldanRecent.splice(index, 1);
				if (bulldanSameHistory(previous, s, cutoff, planCutoff)) {
					bulldanRecent.unshift(previous);
					return previous.state;
				}
			}
		}
		const marks = bulldanSignals(s, p, context, ma);
		const state = { marks, plan: p.plan ? bulldanPlan(s, p, context, marks) : null };
		if (cacheable) {
			bulldanFreeze(state);
			const entry = { key, cutoff, planCutoff, state };
			// source 배열을 제자리에서 수정해도 과거 보정·추가를 감지하도록 복사한다.
			for (const field of bulldanFields) entry[field] = s[field].slice();
			bulldanRecent.unshift(entry);
			if (bulldanRecent.length > 4) bulldanRecent.pop();
		}
		return state;
	}

	function bulldanCalc(s, params, context) {
		const p = bulldanSettings(params), ma = {};
		for (const n of [7, 25, 50, 100, 200]) ma[`ma${ n }`] = movingBy(p.type, s, s.c, p[`ma${ n }`]);
		ma.vwma = volumeAverage(s, s.c, p.vwma);
		const { marks, plan } = bulldanClosedState(s, p, context, ma);
		const segs = [];
		if (p.showBoxes && s.n >= 2) {
			const end = s.n - 1, start = Math.max(0, s.n - p.boxBars);
			const { low, high } = bulldanBox(s, start, end);
			if (high > low) for (const level of [-3, -2, -1, 0, 0.5, 1, 2, 3, 4]) segs.push({ a: start, b: end, pa: low + level * (high - low), pb: low + level * (high - low), color: level === 0.5 ? '#4b5563' : '#9ca3af', dash: [4, 4] });
		}
		const latestSetup = marks.findLast(mark => mark.reason) ?? null;
		if (!p.plan) return { ...ma, $signalMarks: marks, $bulldanSetup: latestSetup, $draw: { marks: marks.slice(-300), segs } };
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
	register([
		custom('bulldan', '불장단타왕', 'Bulldan Trading Set', '불장단타왕', '불장 단타왕 이평 rsi 트랩 권총 눌림', '불장단타왕 공개 강의', true, 'price', bulldanParams,
			[...[7, 25, 50, 100, 200].map((n, i) => line(`ma${ n }`, `${ n }선`, ['#a855f7', '#f97316', '#22c55e', '#38bdf8', '#ef4444'][i], { width: n === 50 || n === 200 ? 2 : 1 })), line('vwma', 'VWMA', '#e5e7eb')], bulldanCalc,
			shapes({ group: 'personal', compactLegend: true, signalDetail: bulldanSignalDetail,
				historyLength: params => params.plan ? bulldanHistoryLength(params) : 0,
				legendText: bulldanLegendText,
				frameMetadata(out) {
					const metadata = {};
					if (out.$plan) metadata.$plan = { latest: out.$plan.latest };
					if (out.$bulldanSetup) metadata.$bulldanSetup = out.$bulldanSetup;
					return metadata;
				},
				companions: [['showRsi', 'bulldanRsi'], ['showProfile', 'vpsr']],
				signals: [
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
			] }))], {}, { before: 'vpsr' });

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
	const strategyDefs = [];
	for (const [id, group, sector] of [['stratSemi', 'semi', '반도체'], ['stratTech', 'tech', '빅테크'], ['stratGrowth', 'growth', '고변동 성장주']]) {
		const name = `커스텀 전략 (${ sector })`;
		strategyDefs.push(custom(id, name, name, name, '주식 전략 IBS 눌림 50일선 추세 일봉', 'ChartDesk', true, 'price',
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
	strategyDefs.push(custom('stratCoin', '커스텀 전략 (코인)', '커스텀 전략 (코인)', '커스텀 전략 (코인)', '코인 전략 과매도 ㄴ자 꼬리 ICT 4시간봉', 'ChartDesk', true, 'price',
		[], [line('ma200', 'SMA200', '#a855f7')], coinStrategyCalc,
		shapes({ group: 'personal', compactLegend: true, signals: strategySignals(coinStrategyConditions), signalDetail: coinStrategyDetail })));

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

	register(strategyDefs, {
		bulldanPlanSimulate, bulldanFormat, bulldanAlertKinds, bulldanAlertMask, bulldanAlertSetups, bulldanHistoryLength,
	});
})();
