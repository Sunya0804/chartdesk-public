// 서버가 실행 중일 때만 유지하는 기기별 감시 목록. 화면이 닫히거나 응답이 끊긴 동안만 시세를 직접 조회한다.
// 재실행 시에는 화면이 저장본을 다시 등록한다. 과거 조건을 별도 파일에서 되살리지 않는다.
const LEASE = 25_000;
const sameRule = (a, b) => a.id === b.id && a.createdAt === b.createdAt;
const live = (alert, now) => alert.active && !alert.paused && !alert.unavailable && (alert.expiresAt == null || alert.expiresAt > now);
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128;
const validRule = a => a && validId(a.id) && Number.isFinite(a.createdAt) && typeof a.symbol === 'string'
	&& ['price', 'drawing', 'cond'].includes(a.kind) && (a.expiresAt == null || Number.isFinite(a.expiresAt));

export function createAlertMonitor({ evaluate, deliver, clock = Date.now }) {
	const sessions = new Map();
	let stopped = false;

	// 같은 알림을 수정·재개하면 createdAt이 바뀐다. 반복은 UTC로 환산한 봉 시각까지 같을 때만 중복이다.
	function accept(session, event, background) {
		const key = JSON.stringify([event.id, event.createdAt]);
		const bar = event.bar ?? Infinity;
		if (session.sent.get(key) >= bar) return;
		session.sent.set(key, bar);
		// 화면의 발화가 스냅샷보다 늦게 도착해도 다음 감시와 복귀 응답에 즉시 반영한다.
		const rule = session.alerts.get(event.id);
		if (!background && rule?.kind === 'cond' && sameRule(rule, event)) {
			if (bar === Infinity) session.alerts.delete(event.id);
			else rule.checked = Math.max(rule.checked ?? -Infinity, bar + session.tzOffset);
		}
		if (session.sent.size > 1000) session.sent.delete(session.sent.keys().next().value);
		if (background) {
			session.pending.push(event);
			if (session.pending.length > 100) session.pending.shift();
		}
		if (background || session.remote) {
			Promise.resolve().then(() => deliver(event.body, { background, remote: session.remote }))
				.catch(() => { session.failedAt = clock(); });
		}
	}

	function sync(data) {
		if (!data || typeof data.client !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(data.client)
			|| !Number.isFinite(data.seq) || !Number.isFinite(data.tzOffset) || Math.abs(data.tzOffset) > 86400
			|| !Array.isArray(data.alerts) || data.alerts.length > 500 || !data.alerts.every(validRule)
			|| !Array.isArray(data.fired) || data.fired.length > 100
			|| data.fired.some(e => !e || !validId(e.id) || !Number.isFinite(e.createdAt) || !Number.isFinite(e.at)
				|| (e.bar !== null && !Number.isFinite(e.bar)) || typeof e.body !== 'string' || e.body.length > 16000)) {
			throw new TypeError('알림 동기화 형식이나 크기를 확인하세요.');
		}
		const now = clock();
		let session = sessions.get(data.client);
		if (!session) {
			if (sessions.size >= 16) throw new RangeError('등록된 기기가 너무 많습니다.');
			session = { seq: -1, sent: new Map(), pending: [], alerts: new Map(), tzOffset: 0 };
			sessions.set(data.client, session);
		}
		if (data.seq > session.seq) {
			session.seq = data.seq;
			session.remote = data.remote === true;
			session.extended = data.extended === true;
			session.lastSeen = now;
			session.until = data.detached ? now : now + LEASE;
			if (Number.isSafeInteger(data.ack)) session.pending = session.pending.filter(e => e.number > data.ack);
			const next = new Map();
			for (const alert of data.alerts) {
				if (!live(alert, now)) continue;
				const old = session.alerts.get(alert.id);
				if (old && sameRule(old, alert)) {
					if (Number.isFinite(old.checked)) {
						const shifted = old.checked - session.tzOffset + data.tzOffset;
						if (!Number.isFinite(alert.checked) || shifted > alert.checked) alert.checked = shifted;
					}
					if (alert.kind === 'drawing' && !Number.isFinite(alert.previousPrice)) alert.previousPrice = old.previousPrice;
				}
				const sent = session.sent.get(JSON.stringify([alert.id, alert.createdAt]));
				if (sent === Infinity) continue;
				if (Number.isFinite(sent)) alert.checked = Math.max(alert.checked ?? -Infinity, sent + data.tzOffset);
				next.set(alert.id, alert);
			}
			session.alerts = next;
			session.tzOffset = data.tzOffset;
		}
		for (const event of data.fired) accept(session, event, false);
		return {
			events: session.pending, failedAt: session.failedAt,
			checked: [...session.alerts.values()].filter(a => Number.isFinite(a.checked))
				.map(a => ({ id: a.id, createdAt: a.createdAt, bar: a.checked - session.tzOffset })),
		};
	}

	async function poll(session, now) {
		if (session.busy || session.until > now) return;
		for (const [id, alert] of session.alerts) if (!live(alert, now)) session.alerts.delete(id);
		if (!session.alerts.size) return;
		session.busy = true;
		const snapshot = session.alerts;
		try {
			const results = await evaluate([...snapshot.values()], { now, extended: session.extended, tzOffset: session.tzOffset });
			// 조회 중 화면에서 편집·삭제하거나 다시 접속한 경우 과거 결과를 버린다.
			if (stopped || session.alerts !== snapshot) return;
			for (const { id, detail, price, checked } of results) {
				const alert = snapshot.get(id);
				const at = clock();
				if (!alert || !live(alert, at)) continue;
				if (Number.isFinite(price)) alert.previousPrice = price;
				if (alert.kind === 'cond') {
					if (!Number.isFinite(checked) || (Number.isFinite(alert.checked) && checked <= alert.checked)) continue;
					alert.checked = checked;
				}
				if (!detail) continue;
				const repeat = alert.kind === 'cond' && (alert.frequency === 'bar' || alert.frequency === 'close'
					|| (alert.frequency !== 'once' && alert.repeat === true));
				const body = `${alert.symbol} ${detail}` + (alert.message ? '\n' + alert.message : '');
				session.number = (session.number ?? 0) + 1;
				accept(session, { id, createdAt: alert.createdAt, at, body, number: session.number,
					bar: repeat ? checked - session.tzOffset : null }, true);
				if (!repeat) snapshot.delete(id);
			}
		} finally {
			session.busy = false;
		}
	}

	async function tick() {
		const now = clock();
		for (const [id, session] of sessions) {
			if (stopped) return;
			if (!session.alerts.size && !session.pending.length && now - session.lastSeen > 86400000) sessions.delete(id);
			else await poll(session, now);
		}
	}

	return { sync, tick, stop() { stopped = true; sessions.clear(); } };
}
