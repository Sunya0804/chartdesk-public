import { readFileSync } from 'node:fs';
import { Script, createContext } from 'node:vm';

const frames = {
	'1m': [60, '1분'], '3m': [180, '3분'], '5m': [300, '5분'], '15m': [900, '15분'], '30m': [1800, '30분'],
	'1h': [3600, '1시간'], '2h': [7200, '2시간'], '4h': [14400, '4시간'], '6h': [21600, '6시간'], '12h': [43200, '12시간'],
	'1d': [86400, '일'], '1w': [604800, '주'], '1M': [2592000, '월'],
};

function script(file) {
	return new Script(readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8'), { filename: file });
}

// 공급원이 내부에서 만드는 공개 시세 요청만 허용한다. 로컬 프록시나 장외 거래량 서버로 연결하지 않는다.
const routes = new Map([
	['data-api.binance.vision', /^\/api\/v3\/klines$/],
	['api.binance.com', /^\/api\/v3\/klines$/],
	['fapi.binance.com', /^\/fapi\/v1\/klines$/],
	...['api.upbit.com', 'api.bithumb.com'].map(host => [host, /^\/v1\/(ticker|candles\/(minutes\/\d+|days|weeks|months))$/]),
	['api.bybit.com', /^\/v5\/market\/(kline|tickers)$/],
	['www.okx.com', /^\/api\/v5\/market\/(candles|history-candles|tickers)$/],
	['query1.finance.yahoo.com', /^\/v8\/finance\/chart\/[^/]+$/],
]);

const MAX_REQUESTS = 32;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_HISTORIES = 64;
const MAX_HISTORY_BARS = 4096;

async function readJson(response) {
	if (!response.body) return response.json(); // 간단한 모의 응답
	const chunks = [];
	let size = 0;
	for await (const chunk of response.body) {
		size += chunk.length;
		if (size > MAX_BYTES) throw new Error('시세 응답 크기 초과');
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function marketFetch(fetchImpl, timeoutMs) {
	let remaining = MAX_REQUESTS;
	const deadline = Date.now() + 12000;
	const available = () => remaining > 0 && Date.now() < deadline;
	async function fetch(path) {
		const proxy = path.startsWith('/api/proxy?');
		const url = new URL(proxy ? new URLSearchParams(path.slice(path.indexOf('?') + 1)).get('url') : path);
		if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash
			|| !routes.get(url.hostname)?.test(url.pathname) || (proxy && url.hostname !== 'query1.finance.yahoo.com')) {
			throw new Error('허용되지 않은 시세 경로');
		}
		const wait = Math.min(timeoutMs, deadline - Date.now());
		if (wait <= 0 || remaining-- <= 0) throw new Error('시세 조회 한도 초과');
		const controller = new AbortController();
		let timer;
		const timeout = new Promise((_, reject) => {
			timer = setTimeout(() => {
				controller.abort();
				reject(new Error('시세 조회 시간 초과'));
			}, wait);
		});
		async function request() {
			const response = await fetchImpl(url.href, { method: 'GET', redirect: 'error', signal: controller.signal });
			if (!response.ok) {
				await response.body?.cancel();
				return { ok: false, status: response.status };
			}
			const data = await readJson(response);
			return { ok: true, json: () => data };
		}
		try {
			return await Promise.race([request(), timeout]);
		} finally {
			clearTimeout(timer);
		}
	}
	return { available, fetch };
}

function format(price) {
	const size = Math.abs(price);
	return price.toLocaleString('ko-KR', {
		minimumFractionDigits: Number.isInteger(price) ? 0 : 2,
		maximumFractionDigits: size >= 100 ? 2 : size >= 1 ? 4 : size >= 0.01 ? 5 : 8,
	});
}

// 작도 좌표는 UTC 초, 조건 봉의 checked만 차트 시간이다.
function drawingLevel({ type, points, style }, time) {
	const [a, b] = points;
	if (type === 'hline') return a.p;
	if (type === 'hray') return (style?.direction === 'left' ? time <= a.t : time >= a.t) ? a.p : null;
	if (!b || a.t === b.t) return null;
	const position = (time - a.t) / (b.t - a.t);
	const extend = style?.extend;
	if (position < 0 && extend !== 'both' && extend !== 'left') return null;
	if (position > 1 && extend !== 'both' && extend !== 'right') return null;
	return a.p + (b.p - a.p) * position;
}

function quoteDetail(alert, price, now) {
	if (alert.kind === 'price') {
		const above = alert.direction === 'above';
		if (above ? price >= alert.price : price <= alert.price) {
			return `${format(alert.price)} ${above ? '이상' : '이하'} 도달 (현재 ${format(price)})`;
		}
		return;
	}
	const { drawing, previousPrice, op } = alert;
	if (!Number.isFinite(previousPrice)) return;
	const level = drawingLevel(drawing, now / 1000);
	if (!Number.isFinite(level)) return;
	const up = previousPrice < level && price >= level;
	const down = previousPrice > level && price <= level;
	if ((op !== 'crossDown' && up) || (op !== 'crossUp' && down)) {
		const name = { hline: '수평선', hray: '수평 레이', line: '추세선' }[drawing.type];
		return `${name} ${up ? '상향' : '하향'} 돌파 · ${format(level)} (현재 ${format(price)})`;
	}
}

async function checkQuotes(group, now, results) {
	const { provider, code } = group[0];
	// 바이낸스의 실시간 시세는 소켓 전용이라 폴링에서는 최신 1분봉 현재가를 쓴다.
	const prices = provider.quotes
		? new Map(await provider.quotes([...new Set(group.map(item => item.code))], now))
		: new Map([[code, { price: (await provider.klines(code, '1m', undefined, 1)).bars.at(-1)?.close }]]);
	for (const { alert, code } of group) {
		const price = prices.get(code)?.price;
		if (!Number.isFinite(price) || price <= 0) continue;
		const detail = quoteDetail(alert, price, now);
		results.set(alert.id, { id: alert.id, price, ...(detail && { detail }) });
	}
}

function precisionOf(bars) {
	let digits = 0, high = 0;
	for (const bar of bars.slice(-60)) {
		high = Math.max(high, bar.high);
		for (const price of [bar.open, bar.high, bar.low, bar.close]) {
			digits = Math.max(digits, price.toFixed(8).split('.')[1]?.replace(/0+$/, '').length ?? 0);
		}
	}
	return high < 1000 ? Math.max(2, digits) : digits;
}

function closeTime(time, interval, sessionEndUtc, nextTime) {
	let end = time + frames[interval][0];
	if (interval === '1M') {
		// 거래소 현지 1일 자정이 UTC로는 전날일 수 있다. 실제 월 길이만큼 이동한다.
		const date = new Date((time + 86400) * 1000);
		const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
		end = time + days * 86400;
	}
	if (Number.isFinite(sessionEndUtc) && sessionEndUtc > time) end = Math.min(end, sessionEndUtc);
	if (Number.isFinite(nextTime) && nextTime > time) end = Math.min(end, nextTime);
	return end;
}

// UTC 봉만 보관한다. 호출별 공급원 VM이나 알림 객체는 캐시에 남기지 않는다.
function rememberHistory(histories, key, byTime, incomplete) {
	const bars = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-MAX_HISTORY_BARS);
	histories.delete(key);
	histories.set(key, { bars: bars.map(bar => ({ ...bar })), incomplete });
	if (histories.size > MAX_HISTORIES) histories.delete(histories.keys().next().value);
}

// 시간표가 없거나 휴장 중이면 짧은 시세로 변화만 찾는다. 판정에는 항상 전체 이력을 쓴다.
function unchangedYahooTail(bars, { time, sessionEndUtc, closed }) {
	const current = bars.at(-1);
	if (!current || current.time !== time || current.sessionEndUtc !== sessionEndUtc
		|| ![current.open, current.high, current.low, current.close, current.volume].every(Number.isFinite)) return false;
	const latest = time === closed.time ? current : bars.at(-2);
	return latest && ['time', 'sessionEndUtc', 'open', 'high', 'low', 'close', 'volume'].every(k => latest[k] === closed[k]);
}

async function checkConditions(group, { rules, indicators, providers, now, tzOffset, histories, yahooChecks }, results) {
	const { provider, code, alert: { symbol, interval } } = group[0];
	const [, label] = frames[interval];
	const key = symbol + '|' + interval;
	const yahoo = provider.id === 'YAHOO' && providers.customInterval(interval);
	const closeOnly = yahoo && !group.some(item => item.includeLive);
	const previous = closeOnly && yahooChecks.get(group[0].alert)?.check;
	if (previous && previous.key === key && previous.tzOffset === tzOffset && previous.extended === providers.options.extended
		&& now >= previous.seen && now < previous.until && group.every(({ alert }) => {
			const entry = yahooChecks.get(alert);
			return entry?.check === previous && entry.createdAt === alert.createdAt && alert.checked === previous.checked;
		})) {
		if (!previous.probe || await provider.tail(code, interval)
			.then(bars => unchangedYahooTail(bars, previous.probe)).catch(() => false)) return;
	}
	// 실패·빈 응답 뒤에는 이전 예약으로 건너뛰지 않고 다음 회차에 다시 확인한다.
	if (yahoo) for (const { alert } of group) yahooChecks.delete(alert);
	const needsHistory = !provider.noPaging && group.some(({ cond }) => rules.planAlertFor(cond));
	const known = needsHistory && histories.get(key)?.bars;
	// 추천 이력에는 화면용 세 봉보다 앞의 정정도 필요하다. 기존 1시간봉 한 페이지를 갱신한다.
	const grouped = known?.length && ['UPBIT', 'BITHUMB'].includes(provider.id) && ['2h', '6h', '12h'].includes(interval);
	let recent = grouped ? await provider.recentGroups(code, interval) : await provider.klines(code, interval);
	const byTime = new Map();
	function merge(page, before = Infinity) {
		for (const bar of page) {
			if (bar.time < before && bar.time * 1000 <= now && [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)) {
				byTime.set(bar.time, bar);
			}
		}
	}
	merge(recent.bars);
	if (grouped) {
		const first = Math.min(...byTime.keys());
		// 장기 중단이나 중간 봉 누락 때는 짧은 구간만으로 일반 조건까지 판정하지 않는다.
		if (byTime.size !== recent.bars.length || !byTime.has(known.at(-1).time)
			|| known.some(bar => bar.time >= first && !byTime.has(bar.time))) {
			recent = await provider.klines(code, interval);
			byTime.clear();
			merge(recent.bars);
		}
	}
	// 미래 봉은 merge에서 제외했다. 실제 다음 봉이 열렸다면 그 앞의 봉은 이미 마감됐다.
	const ordered = [...byTime.values()].sort((a, b) => a.time - b.time);
	const current = ordered.at(-1);
	if (!current) return;
	const end = closeTime(current.time, interval, current.sessionEndUtc) * 1000;
	const liveBar = end > now;
	const latest = liveBar ? ordered.at(-2) : current;
	if (!latest) return;
	const checked = latest.time + tzOffset;
	if (closeOnly && ordered.length === recent.bars.length) {
		const { time, sessionEndUtc } = current;
		const scheduled = liveBar && Number.isSafeInteger(sessionEndUtc) && sessionEndUtc > time && sessionEndUtc - time <= 86400;
		const check = { key, tzOffset, extended: providers.options.extended, seen: now, checked, until: liveBar ? end : Infinity };
		if (!scheduled) check.probe = { time, sessionEndUtc, closed: { ...latest } };
		// monitor가 이번 checked를 실제 반영한 알림에만 다음 회차의 대기가 적용된다.
		for (const { alert } of group) yahooChecks.set(alert, { check, createdAt: alert.createdAt });
	}
	const closedAt = closeTime(latest.time, interval, latest.sessionEndUtc, liveBar ? current.time : undefined) * 1000;
	const pending = group.filter(({ alert }) => (!Number.isFinite(alert.checked) || alert.checked < checked)
		&& (alert.createdAt ?? 0) < closedAt);
	const intrabar = liveBar ? group.filter(({ alert, includeLive }) =>
		includeLive && (!Number.isFinite(alert.checked) || alert.checked < current.time + tzOffset)) : [];
	if (!pending.length && !intrabar.length) return;

	// 최근 페이지와 겹치지 않는 오래된 캐시를 붙이면 중간에 누락된 봉을 건너뛰게 된다.
	let minimum = 0;
	for (const item of pending) {
		item.required = rules.planAlertFor(item.cond) ? indicators.byId.get(item.cond.type).historyLength?.(item.cond.params) ?? 0 : 0;
		minimum = Math.max(minimum, item.required);
	}
	let exhausted = provider.noPaging;
	// 추천 조건이 이번 판정 대상이 아니어도 함께 등록한 일반 지표의 이력은 보전한다.
	if (known && (minimum || grouped)) {
		const first = Math.min(...byTime.keys());
		if (known.some(bar => byTime.has(bar.time))) merge(known, first);
	}
	if (minimum && !provider.noPaging) {
		// 한도·시간 초과 시 성공한 페이지까지 남긴다. 실제 상장 이력이 짧은 경우와 구분한다.
		try {
			for (let page = 1; byTime.size < Math.min(minimum, MAX_HISTORY_BARS) && page < 6; page++) {
				const before = Math.min(...byTime.keys());
				const size = byTime.size;
				const older = await provider.klines(code, interval, before * 1000 - 1);
				merge(older.bars, before);
				if (size === byTime.size) {
					exhausted = older.bars.length === 0;
					break;
				}
			}
		} catch {
			// 조회가 중단돼도 이미 준비된 일반 조건과 짧은 추천 조건은 확인할 수 있다.
		}
		rememberHistory(histories, key, byTime, !exhausted && byTime.size < minimum && byTime.size < MAX_HISTORY_BARS);
	}
	if (byTime.size < 3) return;
	const bars = [...byTime.values()].filter(bar => bar.time <= latest.time)
		.sort((a, b) => a.time - b.time).map(bar => ({ ...bar, time: bar.time + tzOffset }));
	const context = { symbol, interval, tzOffset, info: providers.describe(symbol),
		pricePrecision: recent.precision ?? precisionOf(bars) };
	const run = pending.length && rules.evaluator(bars, context);
	const index = bars.length - 1;
	for (const { alert: { id }, cond, required } of pending) {
		if (!exhausted && byTime.size < required) continue;
		const result = { id, checked };
		if (run.truth(cond)[index]) {
			const reason = run.detail(cond, index);
			const text = rules.planAlertFor(cond) ? reason
				: `${rules.describe(cond)} (종가 ${format(latest.close)})${reason ? ' · ' + reason : ''}`;
			result.detail = `${label}봉 · ${text}`;
		}
		results.set(id, result);
	}
	if (!intrabar.length) return;
	const live = rules.evaluator([...bars, { ...current, time: current.time + tzOffset }], context);
	for (const { alert: { id }, cond } of intrabar) {
		// 미충족이면 마감 봉까지만 checked에 남겨 같은 진행 봉을 다시 확인한다.
		if (!live.truth(cond)[bars.length]) continue;
		const reason = live.detail(cond, bars.length);
		const detail = `${label}봉 · ${rules.describe(cond)} (진행 중 · 현재가 ${format(current.close)})${reason ? ' · ' + reason : ''}`;
		const result = { id, checked: current.time + tzOffset, detail };
		const previous = results.get(id);
		// 두 조회 사이에 직전 봉 마감과 새 봉에서 각각 처음 충족될 수 있다.
		results.set(id, previous?.detail ? [previous, result] : result);
	}
}

export function createAlertEvaluator({ personal = false, fetch: fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
	const providerScript = script('providers.js');
	const context = createContext({ window: {}, URLSearchParams });
	providerScript.runInContext(context);
	for (const name of ['indicators.js', 'rules.js']) {
		script(name).runInContext(context);
		if (personal === true) script('personal/' + name).runInContext(context);
	}
	const { ChartDeskRules: rules, ChartDeskIndicators: indicators } = context.window;
	const histories = new Map();
	// 화면에서 재등록하거나 다른 기기에서 넘어온 규칙은 별도 객체다.
	const yahooChecks = new WeakMap();
	let resumeAt;

	return async function evaluate(alerts, { tzOffset = 0, extended = false, now = Date.now() } = {}) {
		if (!Array.isArray(alerts) || !Number.isFinite(now) || !Number.isFinite(tzOffset)) return [];
		// 동시 호출 사이에 장외 설정과 요청 한도가 섞이지 않도록 공급원만 호출별로 분리한다.
		const window = {};
		const market = marketFetch(fetchImpl, timeoutMs);
		providerScript.runInNewContext({ window, URLSearchParams, fetch: market.fetch });
		const providers = window.ChartDeskProviders;
		providers.options.extended = extended === true;
		const groups = new Map(), ids = new Set(), results = new Map();
		for (const alert of alerts) {
			if (!alert || alert.active === false || typeof alert.id !== 'string' || !alert.id || ids.has(alert.id)
				|| (alert.expiresAt != null && !(alert.expiresAt > now)) || alert.createdAt > now) continue;
			if (typeof alert.symbol !== 'string' || !/^[A-Z]+:[A-Za-z0-9^][A-Za-z0-9._=-]{0,47}$/.test(alert.symbol)) continue;
			const target = providers.resolve(alert.symbol);
			if (!target) continue;
			const { provider } = target;
			let key, cond, includeLive;
			if (alert.kind === 'cond') {
				if (typeof alert.interval !== 'string') continue;
				if (!Object.hasOwn(frames, alert.interval)) {
					const frame = providers.customInterval(alert.interval);
					if (!frame) continue;
					frames[alert.interval] = [frame.seconds, frame.label];
				}
				try {
					cond = rules.cleanCond(alert.cond);
				} catch {
					continue;
				}
				if (!cond) continue;
				// 화면의 needsClosedBar와 같은 제약을 직접 등록된 조건에도 적용한다.
				includeLive = alert.frequency === 'bar' && !rules.planAlertFor(cond)
					&& cond.kind !== 'ict' && cond.left?.type !== 'ict' && cond.right?.type !== 'ict'
					&& !(cond.kind === 'signal' && indicators.byId.get(cond.type)?.group === 'personal');
				// Yahoo 합성 봉은 세션마다 짧아질 수 있어 checked만으로 다음 조회를 미룰 수 없다.
				if (Number.isFinite(alert.checked) && !(provider.id === 'YAHOO' && providers.customInterval(alert.interval))) {
					const next = closeTime(alert.checked - tzOffset, alert.interval);
					if ((includeLive ? next : closeTime(next, alert.interval)) * 1000 > now) continue;
				}
				// 일부 지표의 기간은 UI에서도 상한이 없어 계산에 쓸 봉 수를 넘는 입력을 거른다.
				if ([cond, cond.left, cond.right].some(part => part?.params && Object.entries(part.params)
					.some(([key, value]) => /length|period|window|lookback/i.test(key) && value > 10000))) continue;
				key = alert.symbol + '|' + alert.interval;
			} else {
				if (alert.kind === 'price') {
					if (!Number.isFinite(alert.price) || !['above', 'below'].includes(alert.direction)) continue;
				} else if (alert.kind === 'drawing') {
					const d = alert.drawing;
					if (!d || d.hidden || !['hline', 'hray', 'line'].includes(d.type) || !Array.isArray(d.points) || !d.points[0]) continue;
				} else continue;
				// Yahoo의 quotes는 코드마다 별도 요청을 만들므로 작업 큐에서 개별 제한한다.
				key = provider.quotes && provider.id !== 'YAHOO' ? provider.id : alert.symbol;
			}
			ids.add(alert.id);
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push({ ...target, alert, cond, includeLive });
		}
		// 아직 시작하지 못한 그룹부터 순환하고, 마지막 그룹에서 소진한 경우도 순서를 바꾼다.
		const keys = [...groups.keys()];
		const start = Math.max(0, keys.indexOf(resumeAt));
		keys.push(...keys.splice(0, start));
		// 캐시보다 종목이 많아도 미완료 이력이 매번 퇴출되지 않게 최대 두 작업만 먼저 재개한다.
		if (keys.length > MAX_HISTORIES) {
			const priority = [];
			for (const [key, entry] of histories) {
				if (entry.incomplete && groups.has(key)) priority.push(key);
				if (priority.length === 2) break;
			}
			for (const key of priority.reverse()) keys.unshift(...keys.splice(keys.indexOf(key), 1));
		}
		let next = 0;
		async function worker() {
			while (next < keys.length && market.available()) {
				const group = groups.get(keys[next++]);
				try {
					if (group[0].cond) await checkConditions(group, { rules, indicators, providers, now, tzOffset, histories, yahooChecks }, results);
					else await checkQuotes(group, now, results);
				} catch {
					// 조회 실패 시 checked/price를 전진시키지 않아 다음 폴링에서 다시 확인한다.
				}
			}
		}
		await Promise.all(Array.from({ length: Math.min(groups.size, 4) }, worker));
		resumeAt = market.available() ? undefined : keys[next] ?? keys[1];
		return [...ids].filter(id => results.has(id)).flatMap(id => results.get(id));
	};
}
