// 이 기기의 차트 알림만 로컬 서버에 맡긴다. 토큰은 설정 내보내기와 Gist에 포함하지 않는다.
'use strict';
window.ChartDeskAlertSync = ({ snapshot, receive, status }) => {
	const key = 'chartdesk-alert-client';
	let client = localStorage.getItem(key);
	if (!client || !/^[a-zA-Z0-9_-]{16,80}$/.test(client)) {
		client = crypto.randomUUID();
		localStorage.setItem(key, client);
	}
	const pending = new Set();
	let seq = 0, applied = 0, ack = 0;
	let restoring = true, registered = true, lastFailure = 0;
	let detached = false;

	async function sync() {
		const state = snapshot();
		if (!state) {
			restoring = false;
			return;
		}
		const fired = [...pending];
		if (!registered && !state.alerts.length && !fired.length) {
			restoring = false;
			return;
		}
		const sent = seq = Math.max(Date.now(), seq + 1);
		try {
			const body = JSON.stringify({ ...state, client, seq: sent, ack, detached, fired });
			const response = await fetch('/api/alerts/sync', {
				method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
				body, keepalive: new Blob([body]).size < 60000, signal: AbortSignal.timeout(6000),
			});
			if (!response.ok) throw new Error();
			const result = await response.json();
			for (const event of fired) pending.delete(event);
			if (sent < applied) return;
			applied = sent;
			registered = state.alerts.length > 0 || result.events.length > 0;
			// 저장에 실패하면 다음 접속에서 다시 받을 수 있게 서버에 수신 확인을 보내지 않는다.
			if (receive(result) !== false) {
				for (const event of result.events) ack = Math.max(ack, event.number);
			}
			status(true, result.failedAt > lastFailure);
			if (result.failedAt) lastFailure = result.failedAt;
		}
		catch {
			if (sent >= applied) {
				// 삭제·정지 요청도 성공할 때까지 재시도한다.
				registered = true;
				status(false, false);
			}
		}
		finally {
			if (sent === seq) restoring = false;
		}
	}

	window.addEventListener('pagehide', () => {
		detached = true;
		sync();
	});
	window.addEventListener('pageshow', event => {
		if (event.persisted) {
			detached = false;
			restoring = true;
			sync();
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden && registered) {
			restoring = true;
			sync();
		}
	});
	setInterval(() => { if (!detached) sync(); }, 10000);
	return {
		get restoring() { return restoring; },
		publish(event) {
			if (pending.size >= 100) pending.delete(pending.values().next().value);
			pending.add(event);
		},
		sync,
	};
};
