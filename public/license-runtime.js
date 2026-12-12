// 서명 검증은 client, 실제 지표 목록 변경은 registry가 담당한다.
'use strict';
(() => {
	const client = window.ChartDeskLicenseClient;
	const configured = !!client?.configured();
	const listeners = new Set();
	const versions = new Map(); // 회수 후 재등록도 비교한다. 이 페이지에서만 유지.
	const messages = {
		UNCONFIGURED: '라이선스 서버가 설정되지 않았습니다.',
		INVALID_REQUEST: '라이선스 요청을 확인해 주세요.',
		INVALID_CODE: '라이선스 코드가 올바르지 않습니다.',
		EXPIRED: '라이선스가 만료되었습니다.',
		REVOKED: '라이선스가 회수되었습니다.',
		DEVICE_LIMIT: '등록 가능한 기기 수를 초과했습니다.',
		ALREADY_LICENSED: '이미 등록한 지표입니다.',
		NOT_FOUND: '등록된 라이선스를 찾을 수 없습니다.',
		REPLAY: '라이선스 확인 요청이 중복되었습니다.',
		CLOCK_SKEW: '기기 시각을 확인한 뒤 다시 동기화해 주세요.',
		RATE_LIMIT: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
		UNAVAILABLE: '라이선스 서버에 연결할 수 없습니다.',
		STALE: '라이선스 정보가 만료되었거나 변경되었습니다. 다시 확인해 주세요.',
		VERSION: '지표 버전이나 내용이 이전 등록 정보와 일치하지 않습니다.',
		LOAD: '라이선스 지표를 불러오지 못했습니다.',
	};
	let started = false;
	let pending = 0;
	let queue = Promise.resolve();
	let deviceId = '';
	let checkedAt = null;
	let leaseUntil = null;
	let error = '';
	let grants = [];
	let timer;
	let generation = 0;
	let latestIssue = 0;
	let lastWall = Date.now();
	let anchor = null;

	function errorCode(cause, fallback) {
		const code = cause?.code;
		return typeof code === 'string' && Object.hasOwn(messages, code) ? code : fallback;
	}

	function failure(code) {
		return Object.assign(new Error(messages[code]), { code });
	}

	function state() {
		return { configured, busy: pending > 0, deviceId, checkedAt, leaseUntil, error,
			grants: grants.map(grant => ({ ...grant })) };
	}

	function notify(fn) {
		try { fn(state()); }
		catch { /* 한 화면의 오류가 다른 구독자나 동기화를 막지 않도록 한다. */ }
	}

	function publish(change) {
		if (change) {
			const { added, removed, updated } = change;
			if (added.length || removed.length || updated.length) {
				const detail = { added: [...added], removed: [...removed], updated: [...updated] };
				window.dispatchEvent(new CustomEvent('chartdesk:licenses-changed', { detail }));
			}
		}
		listeners.forEach(notify);
	}

	// 서버보다 느린 시계나 절전 중 멈춘 단조 시계가 사용 기한을 늘리지 않게 한다.
	const monotonic = () => globalThis.performance?.now() ?? Date.now();
	function time() {
		const wall = Date.now();
		// 관측 사이에 시계가 뒤로 조정된 경우도 검사한다. 두 시계의 정밀도 차이는 허용한다.
		const back = wall < lastWall || (anchor && monotonic() - anchor.tick > wall - anchor.wall + 1000);
		lastWall = wall;
		if (back) {
			anchor = null;
			error = messages.CLOCK_SKEW;
			revoke();
		}
		if (!anchor) return wall;
		return Math.max(wall, anchor.issuedAt + Math.max(wall - anchor.wall, monotonic() - anchor.tick));
	}

	function schedule(now) {
		clearTimeout(timer);
		// 세션 응답은 지표별 만료만 적용한다. 긴 기한은 브라우저 타이머 범위 안에서 나눈다.
		const deadline = Math.min(leaseUntil ?? Infinity, ...grants.map(grant => grant.expiresAt));
		if (!Number.isFinite(deadline)) return;
		timer = setTimeout(expire, Math.min(0x7fffffff, Math.max(0, Math.ceil(deadline - now))));
	}

	function retain(remaining) {
		const changed = grants.length !== remaining.length;
		const diff = changed && window.ChartDeskLicenseRegistry.prune(remaining.map(grant => grant.id));
		grants = remaining;
		publish(diff);
	}

	function revoke() {
		generation++;
		leaseUntil = null;
		clearTimeout(timer);
		retain([]);
	}

	function expire() {
		const now = time();
		if (leaseUntil !== null && now >= leaseUntil) {
			if (grants.length) error = messages.STALE;
			revoke();
		} else {
			const remaining = grants.filter(grant => grant.expiresAt > now);
			if (remaining.length !== grants.length) {
				generation++;
				retain(remaining);
			}
			schedule(now);
		}
		return now;
	}

	function snapshot() {
		if (configured) expire();
		return state();
	}

	function subscribe(fn) {
		if (configured) expire();
		listeners.add(fn);
		notify(fn);
		return () => listeners.delete(fn);
	}

	// 전송이나 모듈 준비가 멈춰도 다음 사용자 요청은 진행한다.
	// 시간 초과 후 뒤늦게 완료된 작업은 commit에 도달하지 못한다.
	async function bounded(operation, code) {
		const controller = new AbortController();
		let timeout;
		try {
			const limit = new Promise((_, reject) => {
				timeout = setTimeout(() => {
					reject(failure(code));
					controller.abort();
				}, 20000);
			});
			return await Promise.race([operation(controller.signal), limit]);
		} finally {
			clearTimeout(timeout);
		}
	}

	function checkVersions(incoming) {
		for (const { id, version, name, source } of incoming) {
			const prev = versions.get(id);
			if (prev && (version < prev.version ||
				(version === prev.version && (name !== prev.name || source !== prev.source)))) {
				throw failure('VERSION');
			}
		}
		for (const { id, version, name, source } of incoming) versions.set(id, { version, name, source });
	}

	function checkCurrent(epoch, response) {
		const now = Math.max(expire(), response.issuedAt);
		if (epoch !== generation || response.issuedAt < latestIssue ||
			(response.leaseUntil !== null && now >= response.leaseUntil) ||
			response.grants.some(grant => grant.expiresAt <= now)) {
			throw failure('STALE');
		}
		return now;
	}

	async function apply(response, epoch) {
		const registry = window.ChartDeskLicenseRegistry;
		const { issuedAt, grants: incoming } = response;
		const now = expire();
		if ((response.leaseUntil !== null && !Number.isSafeInteger(response.leaseUntil)) ||
			issuedAt < latestIssue || (deviceId && deviceId !== response.deviceId)) {
			throw failure('STALE');
		}
		latestIssue = issuedAt;
		anchor = { issuedAt: Math.max(now, issuedAt), wall: lastWall, tick: monotonic() };

		// 전송 중 일부가 만료돼도 나머지 지표의 회수·기한 단축은 즉시 반영한다.
		// 세대가 바뀐 응답은 아래 checkCurrent에서 등록과 연장을 차단한다.
		if (grants.length) {
			const allowed = new Map(incoming.map(grant => [grant.id, grant]));
			const remaining = [];
			for (const grant of grants) {
				const next = allowed.get(grant.id);
				if (next?.licenseId !== grant.licenseId) continue;
				const expiresAt = Math.min(grant.expiresAt, next.expiresAt);
				if (expiresAt > anchor.issuedAt) remaining.push({ ...grant, expiresAt });
			}
			if (response.leaseUntil !== null) leaseUntil = Math.min(leaseUntil ?? Infinity, response.leaseUntil);
			retain(remaining);
		}
		const before = checkCurrent(epoch, response);
		checkVersions(incoming);
		let change;
		let commitTime = before;
		if (incoming.length) {
			let prepared;
			try {
				prepared = await bounded(() => registry.prepare(incoming), 'LOAD');
			} catch {
				throw failure('LOAD');
			}
			commitTime = checkCurrent(epoch, response);
			change = registry.commit(prepared);
		}
		deviceId = response.deviceId;
		checkedAt = issuedAt;
		leaseUntil = response.leaseUntil;
		grants = incoming.map(({ id, licenseId, name, version, expiresAt }) => ({
			id, licenseId, name, version, expiresAt, builtin: change.builtin.includes(id),
		}));
		schedule(commitTime);
		publish(change);
	}

	async function request(action, value) {
		if (!configured) throw failure('UNCONFIGURED');
		expire();
		const epoch = generation;
		let response;
		try {
			response = await bounded(signal => client.request(action, value, signal), 'UNAVAILABLE');
		} catch (cause) {
			const code = errorCode(cause, 'UNAVAILABLE');
			if (code === 'CLOCK_SKEW') revoke();
			else if (['EXPIRED', 'REVOKED', 'NOT_FOUND'].includes(code)) {
				// 잘못된 신규 코드로 기존의 다른 권한이 사라지지 않게 한다.
				if (action === 'sync') revoke();
				if (action === 'detach') retain(grants.filter(grant => grant.licenseId !== value));
			}
			throw failure(code);
		}
		await apply(response, epoch);
	}

	function enqueue(action, value) {
		pending++;
		const task = queue.then(async () => {
			error = '';
			if (configured) expire();
			publish();
			try {
				await request(action, value);
			} catch (cause) {
				const code = errorCode(cause, 'LOAD');
				error = messages[code];
				throw failure(code);
			} finally {
				pending--;
				if (configured) expire();
				publish();
			}
			return state();
		});
		queue = task.catch(() => {});
		return task;
	}

	const sync = () => enqueue('sync');

	function start() {
		if (started || !configured) return;
		started = true;
		// 복귀 시 밀린 만료만 처리한다. 자동 서버 확인은 문서가 처음 열릴 때 한 번이다.
		document.addEventListener('visibilitychange', () => {
			if (!document.hidden) expire();
		});
		window.addEventListener('pageshow', event => {
			if (event.persisted) expire();
		});
		sync().catch(() => {});
	}

	window.ChartDeskLicenses = Object.freeze({
		start, snapshot, subscribe, sync,
		activate: code => enqueue('activate', typeof code === 'string' ? code.trim() : code),
		detach: licenseId => enqueue('detach', licenseId),
	});
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
	else start();
})();
