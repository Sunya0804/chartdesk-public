// 이 창의 자동 모의 장부. 차트 저장·동기화 대상과 실행 타이머를 분리한다.
window.ChartDeskSimRunner = (() => {
	'use strict';

	const KEY = 'ict-sim-ledger-v1';
	const CHECKED_KEY = 'ict-sim-checked-v1';
	const POLL_MS = 15000;
	const LOAD_TIMEOUT_MS = 30000;
	const HISTORY_LIMIT = 1000; // 기준 봉을 포함한 직전 조회의 마감 봉 수
	const VERIFY_ERROR = '저장된 모의 장부를 검증할 수 없어 원본을 보존했습니다. 새로고침 후 다시 확인해 주세요. 장부를 삭제하려면 장부 초기화를 선택해 주세요.';
	const YAHOO_GRACE_SECONDS = 5; // 프록시 캐시 3초에 여유를 둔다.
	// providers.js의 연속 시세만 검사한다. Yahoo 세션과 업비트·빗썸의 무거래 공백은 정상이다.
	const CONTINUOUS = new Set(['BINANCE', 'BINANCEF', 'BYBIT', 'BYBITF', 'OKX', 'OKXF']);
	const listeners = new Set();
	let state = null;
	let stateText = 'null';
	let checkpoint = null;
	let historyVerified = false;
	let savedAt = null;
	let updatedAt = null;
	let status = 'idle';
	let error = '';
	let timer = null;
	let request = null;
	let resetRequired = false;

	function encode(value) {
		return JSON.stringify(value, (_, item) => {
			if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('모의 값에 유효하지 않은 숫자가 있습니다.');
			return item;
		});
	}

	const message = (cause, fallback) => /[가-힣]/.test(cause?.message) ? cause.message : fallback;

	function copy(value) {
		try { return JSON.parse(encode(value)); }
		catch (cause) { throw new Error(message(cause, '모의 설정과 장부 형식을 확인해 주세요.')); }
	}

	function storage(action, key = KEY, value) {
		try {
			const session = window.sessionStorage ?? sessionStorage;
			if (action === 'get') return session.getItem(key);
			if (action === 'save') session.setItem(key, value);
			else session.removeItem(key);
		}
		catch {
			throw new Error('이 창의 모의 장부를 읽거나 저장할 수 없습니다. 세션 저장 권한과 용량을 확인해 주세요.');
		}
	}

	function removeLedger() {
		storage('remove');
		// 본문 삭제가 성공하면 보조 시각 정리 실패로 삭제된 장부를 다시 실행하지 않는다.
		try {
			if (storage('get', CHECKED_KEY) !== null) storage('remove', CHECKED_KEY);
		}
		catch { /* 해당 장부가 없으면 확인 시각만으로는 복원할 수 없다. */ }
	}

	// 이전 장부의 확인 시각이 새 기준 봉이나 정정된 이력에 적용되지 않도록 묶는다.
	function lastCheck(saved) {
		const raw = storage('get', CHECKED_KEY);
		if (raw !== null) {
			try {
				const check = JSON.parse(raw);
				if (check.savedAt === saved.updatedAt && check.time === saved.checkpoint?.time
					&& check.checksum === saved.checkpoint?.checksum
					&& Number.isSafeInteger(check.updatedAt) && check.updatedAt >= 0) return check.updatedAt;
			}
			catch { /* 확인 시각만 손상된 경우 장부 자체의 저장 시각을 쓴다. */ }
		}
		return saved.updatedAt;
	}

	function restore() {
		const raw = storage('get');
		if (raw === null) return;
		let saved;
		try {
			saved = JSON.parse(raw);
		}
		catch {
			saved = null;
		}
		if (!saved?.state || typeof saved.state !== 'object' || !Object.keys(saved.state).length) {
			removeLedger();
			throw new Error('손상된 모의 장부를 초기화했습니다. 설정을 확인하고 다시 시작해 주세요.');
		}
		// 의존 모듈 누락도 검증 실패를 일으키므로 내용이 있는 장부는 자동 삭제하지 않는다.
		let valid = false;
		try {
			valid = Number.isSafeInteger(saved.updatedAt) && saved.updatedAt >= 0
				&& window.ChartDeskSimEngine?.validate?.(saved.state);
		}
		catch { /* 엔진을 불러오지 못했거나 검증 중 오류가 발생했다. */ }
		if (!valid) {
			resetRequired = true;
			throw new Error(VERIFY_ERROR);
		}
		updatedAt = lastCheck(saved);
		savedAt = saved.updatedAt;
		stateText = encode(saved.state);
		state = saved.state;
		checkpoint = saved.checkpoint ?? null;
		status = 'paused';
		error = '';
	}

	function snapshot() {
		const result = { status, state: JSON.parse(stateText), busy: request !== null, error, updatedAt };
		if (resetRequired) result.resetRequired = true;
		return result;
	}

	function notify(fn) {
		try { fn(snapshot()); }
		catch (cause) { console.error('모의 실행 화면을 갱신하지 못했습니다.', cause); }
	}

	function publish() {
		listeners.forEach(notify);
	}

	function subscribe(fn) {
		if (typeof fn !== 'function') throw new Error('모의 실행 알림을 받을 함수를 지정해 주세요.');
		listeners.add(fn);
		notify(fn);
		return () => listeners.delete(fn);
	}

	function checkSource(data, { symbol, interval }) {
		if (data?.replaying || (data?.symbol != null && data.symbol !== symbol)
			|| (data?.interval != null && data.interval !== interval)) {
			throw new Error('모의 실행 대상과 다른 시세가 포함되어 있습니다.');
		}
	}

	function nextTime(time, { interval, tzOffset }, seconds) {
		if (interval !== '1M') return time + seconds;
		// app.js의 alertCloseTime처럼 거래소 월초가 UTC 전날인 경우도 포함한다.
		const date = new Date((time - tzOffset + 86400) * 1000);
		return time + new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate() * 86400;
	}

	function extendedHours(symbol) {
		const providers = window.ChartDeskProviders;
		if (!providers?.resolve(symbol)?.provider.sessions && !symbol.startsWith('YAHOO:')) return null;
		const extended = providers?.options?.extended;
		if (typeof extended !== 'boolean') throw new Error('장외 거래 표시 설정을 확인할 수 없습니다.');
		return extended;
	}

	function checkSession(symbol, expected) {
		if (extendedHours(symbol) !== expected) {
			throw new Error('장외 거래 표시 설정이 바뀌었습니다. 시작 당시 설정으로 복원한 뒤 다시 시도해 주세요.');
		}
	}

	// 새 봉이 없어 엔진을 호출하지 않는 갱신도 sim-engine의 checkBars와 같은 범위를 쓴다.
	const validTime = time => Number.isSafeInteger(time) && time >= -62135424000 && time < 253402128000;
	const prices = ({ open, high, low, close, volume = 0 }) => [open, high, low, close, volume];

	function validPrices(open, high, low, close, volume) {
		return [open, high, low, close, volume].every(Number.isFinite)
			&& low > 0 && low <= Math.min(open, close) && high >= Math.max(open, close)
			&& Number.isFinite(high + low + close) && volume >= 0;
	}

	function checkHistory(bars, target, seconds) {
		const index = bars.findIndex(bar => bar.time === target.lastTime);
		if (index < 0) throw new Error('이전 기준 봉이 시세에 없습니다. 장부를 확인하고 다시 시도해 주세요.');
		if (prices(bars[index]).some((value, i) => value !== checkpoint.prices[i])) {
			throw new Error('기준 봉 가격이나 거래량이 정정되어 정지했습니다. 기존 장부와 시세를 확인해 주세요.');
		}
		if (!CONTINUOUS.has(target.symbol.split(':')[0])) return index;
		// 워밍업 이력은 제외하고, 새 구간 전체를 정산 전에 검사한다.
		for (let i = index + 1; i < bars.length; i++) {
			if (bars[i].time !== nextTime(bars[i - 1].time, target, seconds)) {
				throw new Error('중간 마감 봉이 누락되었거나 간격이 잘못되어 정지했습니다. 시세가 채워진 뒤 재개해 주세요.');
			}
		}
		return index;
	}

	// 유효한 가격 범위 안에서 값이 바뀌거나 행이 잘린 저장 오류도 감지한다.
	function historyChecksum({ time, windowSize, history }) {
		const text = JSON.stringify([time, windowSize, history]);
		let hash = 0;
		for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
		return hash;
	}

	function makeCheckpoint(bars, extended) {
		const last = bars.at(-1);
		// 기준 봉은 기존 필드에 있다. 보강한 이력은 다음 회차에 다시 누적하지 않는다.
		const history = bars.slice(-HISTORY_LIMIT, -1).map(bar => [bar.time, ...prices(bar)]);
		const next = { time: last.time, prices: prices(last), extended, history, windowSize: bars.length };
		next.checksum = historyChecksum(next);
		return next;
	}

	// 기준 봉과 세션은 이미 검사했다. 재조회 때 앞쪽 봉만 바뀌어도 다음 복구 창을 갱신한다.
	function sameHistory(bars) {
		if (checkpoint.windowSize !== bars.length) return false;
		const { history } = checkpoint;
		const start = bars.length - 1 - history.length;
		for (let i = 0; i < history.length; i++) {
			const row = history[i], bar = bars[start + i];
			if (row[0] !== bar.time || row[1] !== bar.open || row[2] !== bar.high
				|| row[3] !== bar.low || row[4] !== bar.close || row[5] !== (bar.volume ?? 0)) return false;
		}
		return true;
	}

	function checkSavedHistory() {
		const { history, windowSize, checksum } = checkpoint;
		const invalid = '저장된 마감 봉 이력이 손상되어 정지했습니다. 장부를 확인해 주세요.';
		if (!Number.isSafeInteger(windowSize) || windowSize < 1 || !Array.isArray(history)
			|| history.length !== Math.min(windowSize, HISTORY_LIMIT) - 1) throw new Error(invalid);
		let previous = -Infinity;
		for (const row of history) {
			if (!Array.isArray(row) || row.length !== 6) throw new Error(invalid);
			const [time, open, high, low, close, volume] = row;
			if (!validTime(time) || time <= previous || time >= checkpoint.time
				|| !validPrices(open, high, low, close, volume)) {
				throw new Error(invalid);
			}
			previous = time;
		}
		if (historyChecksum(checkpoint) !== checksum) throw new Error(invalid);
	}

	function replayBars(bars, index, context) {
		const { history, windowSize, checksum } = checkpoint;
		// 기준 봉만 저장한 장부는 여러 봉 중 첫 신호에 필요한 조회 창을 복원할 수 없다.
		if (history === undefined && windowSize === undefined && checksum === undefined) {
			if (bars.length - index - 1 > 1) {
				throw new Error('이전 장부의 마감 봉 이력이 부족해 여러 봉을 한 번에 정산할 수 없습니다. 장부를 확인한 뒤 새로 시작하려면 장부 초기화를 선택해 주세요.');
			}
			return bars;
		}
		// 이력은 외부로 내보내지 않고 교체만 한다. 복원한 이력은 최초 사용 전에 검사한다.
		if (!historyVerified) {
			checkSavedHistory();
			historyVerified = true;
		}

		// 첫 새 봉까지 순차 조회에서 볼 수 있는 길이와 실제 응답 길이의 차이만 채운다.
		// 새 봉 하나이거나 왼쪽 끝이 그대로인 확장 조회에서는 차이가 없다.
		const needed = Math.min(windowSize + 1, bars.length) - (index + 2);
		if (needed <= 0) return bars;
		const end = history.length - index;
		if (end < needed) throw new Error('마감 봉 복구에 필요한 이력이 보관 한도를 초과해 정지했습니다.');
		// 원본의 기준 봉과 새 구간을 검사한 뒤에도 겹치는 워밍업 봉이 일치해야 한다.
		for (let i = 0; i < index; i++) {
			const row = history[end + i];
			if (row[0] !== bars[i].time || prices(bars[i]).some((price, j) => price !== row[j + 1])) {
				throw new Error('이전 마감 봉 이력에 누락 또는 정정이 있어 정지했습니다. 시세를 확인해 주세요.');
			}
		}
		const prefix = history.slice(end - needed, end).map(([time, open, high, low, close, volume]) =>
			({ time, open, high, low, close, volume }));
		context.replayWindow = bars.length;
		return prefix.concat(bars);
	}

	function closedBars(data, target, seconds, now) {
		checkSource(data, target);
		const bars = data?.bars;
		if (!Array.isArray(bars)) throw new Error('모의 실행 시세를 확인할 수 없습니다.');
		const { tzOffset } = target;
		const closed = [];
		for (const [i, bar] of bars.entries()) {
			checkSource(bar, target);
			if (!Number.isSafeInteger(bar?.time) || (i && bar.time <= bars[i - 1].time)) {
				throw new Error('봉 시각이 올바르지 않거나 중복·역전되었습니다.');
			}
			const { time, sessionEndUtc } = bar;
			if (time > now) continue;
			let end = nextTime(time, target, seconds);
			if (sessionEndUtc != null) {
				if (!Number.isSafeInteger(sessionEndUtc) || sessionEndUtc + tzOffset <= time) {
					throw new Error('봉의 거래 세션 종료 시각이 올바르지 않습니다.');
				}
				end = Math.min(end, sessionEndUtc + tzOffset);
			}
			// 다음 봉이 실제로 열리지 않았다면 Yahoo가 마감 직전 값을 돌려줄 수 있다.
			const nextOpened = bars[i + 1]?.time <= now;
			if (!nextOpened && target.symbol.startsWith('YAHOO:') && end <= now && now < end + YAHOO_GRACE_SECONDS) {
				// 시작 전 마감 봉을 다음 갱신에서 새 신호로 해석하지 않는다.
				if (!state) throw new Error('마감 시세가 확정될 때까지 잠시 기다린 뒤 다시 시작해 주세요.');
				continue;
			}
			if (end <= now || nextOpened) {
				if (!validTime(time)) throw new Error('마감 봉 시각이 허용 범위를 벗어났습니다.');
				if (!validPrices(...prices(bar))) {
					throw new Error('마감 봉의 가격이나 거래량이 올바르지 않습니다.');
				}
				closed.push(bar);
			}
		}
		if (!closed.length) throw new Error('마감된 봉이 없습니다. 시세를 확인해 주세요.');
		return closed;
	}

	// 공용 loadBars는 취소 신호를 받지 않는다. 실행기만 대기를 끝내고 늦은 실패도 소비한다.
	function waitForBars(token, app, symbol, interval) {
		return new Promise((resolve, reject) => {
			token.cancel = resolve;
			timer = setTimeout(() => {
				reject(new Error('시세 응답이 30초를 넘겼습니다. 연결을 확인한 뒤 다시 시도해 주세요.'));
			}, LOAD_TIMEOUT_MS);
			Promise.resolve(app.loadBars(symbol, interval)).then(resolve, reject);
		});
	}

	function stop() {
		if (timer !== null) clearTimeout(timer);
		timer = null;
		request?.cancel?.();
		request = null;
		status = state ? 'paused' : 'idle';
	}

	function pause() {
		stop();
		publish();
	}

	function forgetLedger() {
		state = null;
		stateText = 'null';
		checkpoint = null;
		historyVerified = false;
		savedAt = null;
		updatedAt = null;
		resetRequired = false;
		status = 'idle';
		error = '';
	}

	function clear() {
		if (status === 'running' || request) throw new Error('모의 실행을 정지한 뒤 장부를 초기화해 주세요.');
		try {
			removeLedger();
		}
		catch (cause) {
			error = resetRequired ? cause.message + ' ' + VERIFY_ERROR : cause.message;
			publish();
			throw cause;
		}
		forgetLedger();
		publish();
	}

	async function update(token, target) {
		const app = window.ChartDeskApp;
		const { symbol, interval, tzOffset } = target;
		try {
			const engine = window.ChartDeskSimEngine;
			if (!engine || !app) throw new Error('모의 실행 기능을 불러오지 못했습니다.');
			if (typeof symbol !== 'string' || !symbol.trim() || typeof interval !== 'string'
				|| !Object.hasOwn(app.INTERVAL_SECONDS, interval) || !Number.isSafeInteger(tzOffset)) {
				throw new Error('모의 실행 종목과 차트 주기를 확인해 주세요.');
			}
			const seconds = app.INTERVAL_SECONDS[interval];
			if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error('지원하지 않는 차트 주기입니다.');
			if (app.tzOffset !== tzOffset) throw new Error('장부를 만든 차트 시간대로 복원한 뒤 재개해 주세요.');
			// 검증 정보가 없는 구버전 장부도 지우지 않고 열람 가능한 상태로 둔다.
			if (state && (checkpoint?.time !== state.lastTime || !validTime(checkpoint.time)
				|| !Array.isArray(checkpoint.prices) || checkpoint.prices.length !== 5 || !validPrices(...checkpoint.prices))) {
				throw new Error('기준 봉 검증 정보가 없습니다. 장부를 확인한 뒤 초기화하고 새로 시작해 주세요.');
			}
			const extended = state ? checkpoint.extended : extendedHours(symbol);
			if (state) checkSession(symbol, extended);
			// 응답을 기다리는 동안 마감된 봉은 다음 조회에서 확정한다.
			const now = Date.now() / 1000 + tzOffset;
			const data = await waitForBars(token, app, symbol, interval);
			if (request !== token) return;
			clearTimeout(timer);
			timer = null;
			token.cancel = null;
			if (app.tzOffset !== tzOffset) throw new Error('차트 시간대가 변경되었습니다. 기존 시간대로 복원해 주세요.');
			checkSession(symbol, extended);
			const bars = closedBars(data, target, seconds, now);
			const index = state ? checkHistory(bars, state, seconds) : -1;
			const context = { symbol, interval, tzOffset, info: app.symbolInfo(symbol), pricePrecision: data.precision };
			const lastTime = bars.at(-1).time;
			const input = state ? replayBars(bars, index, context) : bars;
			let next = state;
			if (!state) next = engine.create(target, bars, context);
			else if (lastTime > state.lastTime) next = engine.advance(JSON.parse(stateText), input, context);
			// 같은 객체 안에서도 지표 정의나 검증 조건이 바뀔 수 있으므로 매번 검증한다.
			if (!engine.validate(next) || next.symbol !== symbol || next.interval !== interval
				|| next.tzOffset !== tzOffset || next.lastTime !== lastTime) {
				throw new Error('모의 장부와 마감 시세가 일치하지 않습니다.');
			}
			// 저장까지 성공해야 마지막으로 검증한 장부를 교체한다.
			const unchanged = state !== null && next === state && lastTime === state.lastTime;
			const stamp = Date.now();
			if (unchanged && sameHistory(bars)) {
				const { time, checksum } = checkpoint;
				storage('save', CHECKED_KEY, encode({ savedAt, time, checksum, updatedAt: stamp }));
			}
			else {
				const nextCheckpoint = makeCheckpoint(bars, extended);
				const text = unchanged ? stateText : encode(next);
				const ledger = `{"state":${text},"updatedAt":${stamp},"checkpoint":${encode(nextCheckpoint)}}`;
				storage('save', KEY, ledger);
				stateText = text;
				state = JSON.parse(text);
				checkpoint = nextCheckpoint;
				historyVerified = true;
				savedAt = stamp;
			}
			updatedAt = stamp;
			status = 'running';
			timer = setTimeout(() => refresh().catch(() => {}), POLL_MS);
			request = null;
		}
		catch (cause) {
			if (request !== token) return;
			stop();
			error = message(cause, '모의 시세 갱신에 실패했습니다. 연결과 설정을 확인해 주세요.');
			publish();
			throw new Error(error);
		}
		publish();
	}

	function run(target) {
		clearTimeout(timer);
		error = '';
		const token = {};
		request = token;
		token.promise = update(token, target);
		if (request === token) publish();
		return token.promise;
	}

	async function start(options) {
		if (request) throw new Error('모의 시세를 갱신하고 있습니다.');
		if (resetRequired) throw new Error(VERIFY_ERROR);
		if (!state) {
			try { restore(); }
			catch (cause) {
				error = cause.message;
				publish();
				throw cause;
			}
			if (state) publish();
		}
		if (state) throw new Error('기존 모의 장부를 정지하고 초기화한 뒤 새로 시작해 주세요.');
		const app = window.ChartDeskApp;
		const pane = app?.pane();
		const { symbol, interval, strategy, config } = options ?? {};
		if (!pane || pane.symbol !== symbol || pane.interval !== interval) {
			throw new Error('현재 차트의 종목과 주기를 확인해 주세요.');
		}
		if (pane.replaying) throw new Error('리플레이를 종료한 뒤 모의 실행을 시작해 주세요.');
		return run(copy({ symbol, interval, strategy, config, tzOffset: app.tzOffset }));
	}

	async function resume() {
		if (status !== 'paused' || request) throw new Error('정지된 모의 장부만 재개할 수 있습니다.');
		return run(state);
	}

	async function refresh() {
		if (status !== 'running') throw new Error('모의 실행 중에만 시세를 갱신할 수 있습니다.');
		if (request) return request.promise;
		return run(state);
	}

	function reloadLedger() {
		// 뒤로가기로 복귀한 문서의 메모리는 저장본보다 오래됐을 수 있다.
		stop();
		forgetLedger();
		try { restore(); }
		catch (cause) { error = message(cause, '모의 장부를 복원할 수 없습니다.'); }
		publish();
	}

	reloadLedger();
	window.addEventListener?.('pagehide', pause);
	window.addEventListener?.('pageshow', event => {
		if (event.persisted) reloadLedger();
	});

	return { start, pause, resume, clear, refresh, snapshot, subscribe };
})();
