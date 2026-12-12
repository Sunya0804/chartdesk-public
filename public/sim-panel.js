// 백테스트 확인은 이 편집 창에만 속한다. 장부와 시세 조회는 창 밖의 runner가 관리한다.
window.ChartDeskSimPanel = (() => {
	'use strict';

	const fields = [
		['seed', '시작 평가금', 10000],
		['sizePct', '진입 비중 (%)', 10],
		['dailyLossPct', '일일 손실 한도 (%)', 3],
		['drawdownPct', '최대 낙폭 한도 (%)', 10],
	];
	const number = value => Number.isFinite(value) ? value.toLocaleString('ko-KR', { maximumSignificantDigits: 10 }) : '—';
	const clock = new Intl.DateTimeFormat('ko-KR', {
		timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
	});
	const when = ms => Number.isFinite(ms) ? clock.format(ms) : '—';

	function mount({ read, pane }) {
		const app = window.ChartDeskApp;
		const { el } = app;
		const runner = window.ChartDeskSimRunner;
		const { symbol, interval, replaying } = pane;
		const matches = target => target?.symbol === symbol && target.interval === interval;
		const market = target => {
			const name = app.symbolTitle(target.symbol);
			return `${ name === target.symbol ? name : name + ' (' + target.symbol + ')' } · ${ app.intervalLabel(target.interval) }봉`;
		};
		let proof = null;
		let disposed = false;
		let operation = null;
		let message = '';

		const inputs = {};
		const settings = el('div', { class: 'sim-settings' }, ...fields.map(([key, label, value]) => {
			const input = el('input', { type: 'number', step: 'any', inputmode: 'decimal', required: '',
				'data-sim-field': key, min: '0', ...(key !== 'seed' && { max: '100' }) });
			input.value = String(value);
			inputs[key] = input;
			return el('label', {}, el('span', { text: label }), input);
		}));
		const status = el('strong', { class: 'sim-status', 'data-sim-status': '', role: 'status' });
		const target = el('b', { 'data-sim-target': '' });
		const guidance = el('p', { class: 'sim-note', 'data-sim-guide': '', role: 'status' });
		const error = el('p', { class: 'sim-error', role: 'alert', tabindex: '-1', 'data-sim-error': '' });
		const blocked = el('p', { class: 'sim-warning', role: 'status', 'data-sim-blocked': '' });
		const updated = el('span', { class: 'sim-note', 'data-sim-updated': '' });
		const log = el('ol', { class: 'sim-log', 'data-sim-events': '', 'aria-label': '최근 모의 기록, 한국 시간' });
		const stats = {};
		function metric(key, label) {
			stats[key] = el('dd', { 'data-sim-value': key });
			return el('div', {}, el('dt', { text: label }), stats[key]);
		}
		const ledger = el('div', { class: 'sim-ledger' },
			el('dl', { class: 'sim-stats' },
				metric('equity', '평가금'), metric('risk', '일일 손실 / 낙폭'),
				metric('position', '포지션'), metric('protection', '손절 / 익절'),
				metric('pending', '다음 봉 대기'), metric('lastTime', '마지막 마감 봉 (한국 시간)')),
			blocked, el('h4', { text: '최근 기록 · 한국 시간' }), log);

		function button(action, label) {
			const control = el('button', { type: 'button', 'data-sim-action': action, text: label, onclick: () => act(action, control) });
			return control;
		}
		const start = button('start', '모의 시작');
		const pause = button('pause', '일시정지');
		const resume = button('resume', '재개');
		const refresh = button('refresh', '지금 확인');
		const cancel = button('cancel', '요청 취소');
		const clear = button('clear', '장부 초기화');
		const nextControl = { start: pause, pause: resume, resume: pause, refresh, clear: inputs.seed };
		const idleControl = () => proof ? start : inputs.seed;
		const actions = el('div', {
			class: 'sim-actions', role: 'group', 'aria-label': '모의 실행 조작', tabindex: '-1',
			onblur: () => { if (operation) operation.restoreFocus = false; },
		}, start, pause, resume, refresh, cancel, clear);
		const node = el('section', { class: 'sim-panel', 'data-sim-panel': '', 'aria-label': '모의 자동매매' },
			el('div', { class: 'sim-head' }, el('h3', { text: '모의 자동매매' }), status, updated),
			target, guidance, settings, actions, error, ledger,
			el('p', { class: 'sim-note', text: '이 창 전용 모의 장부 · 실거래 없음 · 새로고침하면 일시정지됩니다.' }),
			el('p', { class: 'sim-note', text: '차트 시세를 15초마다 확인합니다. 시작 후 새 마감 봉에서 신호를 찾고 다음 봉 마감 후 체결을 정산합니다. 재개하면 멈춘 동안의 봉도 차례로 반영합니다.' }));

		function render({ state, status: mode, busy, error: failure, updatedAt, resetRequired }) {
			if (disposed) return;
			const running = mode === 'running';
			const paused = mode === 'paused';
			const idle = mode === 'idle' && !state && !resetRequired;
			const waiting = busy || !!operation;
			const canCancel = busy && (idle || paused);
			// 대기 중 Tab으로 옮겨 간 버튼이 응답과 함께 사라질 때만 초점을 이어 준다.
			const active = actions.ownerDocument?.activeElement;
			const losingFocus = (active === cancel && !canCancel) || (active === pause && !running);
			if (losingFocus) {
				actions.focus({ preventScroll: true });
				if (operation) operation.restoreFocus = true;
			}
			node.setAttribute('data-sim-mode', mode);
			status.textContent = resetRequired ? '장부 확인 필요' : running ? '실행 중' : paused ? '일시정지' : '시작 전';
			target.textContent = market(state ?? pane);
			updated.textContent = waiting ? '처리 중…' : updatedAt == null ? '' : `확인 ${ when(updatedAt) } (한국 시간)`;
			settings.hidden = !idle;
			for (const input of Object.values(inputs)) input.disabled = !idle || waiting;
			start.hidden = !idle;
			start.disabled = !idle || !proof || waiting;
			pause.hidden = refresh.hidden = !running;
			pause.disabled = !running || operation?.action === 'pause';
			refresh.disabled = !running || waiting;
			cancel.hidden = !canCancel;
			cancel.disabled = !canCancel || operation?.action === 'cancel';
			resume.hidden = !paused;
			resume.disabled = !paused || waiting;
			clear.hidden = !paused && !resetRequired;
			clear.disabled = clear.hidden || waiting;
			error.textContent = message || failure || '';
			error.hidden = !error.textContent;
			if (losingFocus && !operation && actions.ownerDocument.activeElement === actions) {
				if (!error.hidden) error.focus();
				else if (running) pause.focus();
				else if (paused) resume.focus();
				else if (idle) idleControl().focus();
			}
			ledger.hidden = !state;
			if (resetRequired) {
				guidance.textContent = '저장된 장부를 검증할 수 없습니다. 새로고침해 복구를 다시 시도하세요. 장부 초기화는 저장된 장부를 삭제합니다.';
				return;
			}
			if (!state) {
				guidance.textContent = replaying ? '리플레이를 종료한 뒤 다시 여세요.'
					: proof ? '백테스트 확인 완료 · 시작할 때 전략을 다시 확인합니다.' : '현재 전략으로 백테스트를 먼저 실행하세요.';
				return;
			}

			const { risk, position, pending, strategy, config, tzOffset } = state;
			guidance.textContent = `종목·주기 고정 · 진입 ${ config.sizePct }% · 일일 손실 한도 ${ config.dailyLossPct }% · 낙폭 한도 ${ config.drawdownPct }%`;
			const chartTime = time => when((time - tzOffset) * 1000);
			stats.equity.textContent = `${ number(state.equity) } · 시작 ${ number(config.seed) }`;
			stats.risk.textContent = `${ number(risk.dailyLossPct) }% / ${ number(risk.drawdownPct) }%`;
			stats.position.textContent = position
				? `${ strategy.side === 'short' ? '숏' : '롱' } ${ number(position.qty) } · 진입가 ${ number(position.price) }` : '없음';
			stats.protection.textContent = position ? `${ number(position.stop) } / ${ number(position.target) }` : '—';
			let next = '없음';
			if (position && pending?.exit) next = '시가 청산';
			if (!position && pending?.entry && !risk.blocked) {
				next = pending.entryPrice == null ? '시가 진입' : `진입가 ${ number(pending.entryPrice) }`;
			}
			stats.pending.textContent = next;
			stats.lastTime.textContent = chartTime(state.lastTime);
			blocked.hidden = !risk.blocked;
			blocked.textContent = risk.blocked ? `신규 진입 차단 · ${ risk.reason || '손실 한도 도달' } · 청산과 보호 주문은 유지됩니다.` : '';
			const events = state.events.slice(-5).reverse();
			log.replaceChildren(...events.map(event => el('li', {}, el('span', { text: chartTime(event.time) }), el('span', { text: event.text }))));
			if (!events.length) log.append(el('li', { text: '아직 기록이 없습니다.' }));
		}

		function startOptions() {
			const current = app.pane();
			if (replaying || current?.replaying || !matches(current)) {
				proof = null;
				throw new Error('리플레이를 종료하고 같은 종목과 주기로 다시 백테스트하세요.');
			}
			// 확인 이후 편집, 비동기 백테스트 중 변경, read() 오류를 모두 시작 직전에 걸러낸다.
			const checked = proof;
			proof = null;
			const strategy = read();
			if (!checked || JSON.stringify(strategy) !== checked) throw new Error('전략이 변경됐습니다. 다시 백테스트하세요.');
			proof = checked;
			const config = Object.fromEntries(fields.map(([key]) => [key, Number(inputs[key].value)]));
			window.ChartDeskSimLimits.validate(config);
			return { strategy, config, symbol, interval };
		}

		async function act(action, control) {
			if (disposed) return;
			const { status, busy, state, resetRequired } = runner.snapshot();
			if (resetRequired && action !== 'clear') return;
			// 조회 중에도 일시정지는 가능해야 한다. 늦게 끝난 조회가 제어 상태를 되돌리지 않게 한다.
			if (action === 'cancel') {
				if (!busy || (status !== 'idle' && status !== 'paused') || operation?.action === 'cancel') return;
			}
			else if (action === 'pause') {
				if (status !== 'running' || operation?.action === 'pause') return;
			}
			else if (busy || operation) return;
			if (action === 'start' && (status !== 'idle' || state || !proof)) return;
			if (action === 'refresh' && status !== 'running') return;
			if (action === 'resume' && status !== 'paused') return;
			if (action === 'clear' && status !== 'paused' && !resetRequired) return;
			const doc = control.ownerDocument;
			const focused = doc?.activeElement === control;
			if (action === 'clear' && !window.confirm(resetRequired
				? '검증하지 못한 저장 장부를 삭제할까요? 새로고침하면 복구될 수도 있습니다. 삭제하면 되돌릴 수 없습니다.'
				: '모의 포지션과 대기 신호, 기록을 모두 삭제할까요? 되돌릴 수 없습니다.')) return;
			message = '';
			const request = { action, restoreFocus: focused && doc.activeElement === control };
			let next = control;
			operation = request;
			try {
				// 버튼이 사라지거나 비활성화되기 전에 같은 위치에 초점을 둔다. 한 번이라도 떠나면 복원하지 않는다.
				if (request.restoreFocus) actions.focus({ preventScroll: true });
				render(runner.snapshot());
				if (action === 'start') await runner.start(startOptions());
				else if (action === 'cancel') await runner.pause();
				else await runner[action]();
				// 취소된 조회도 정상 반환한다. 새 요청의 확인·메시지·초점은 건드리지 않는다.
				if (operation !== request) return;
				if (action === 'start' && runner.snapshot().status !== 'running') return;
				if (action === 'start' || action === 'clear') proof = null;
				if (action === 'cancel') next = status === 'paused' ? resume : idleControl();
				else next = nextControl[action];
			}
			catch (err) {
				if (operation === request) message = err.message || '모의 실행 상태를 확인하세요.';
			}
			finally {
				if (operation === request) {
					operation = null;
					if (!disposed) {
						render(runner.snapshot());
						if (request.restoreFocus && doc.activeElement === actions) {
							if (!next.hidden && !next.disabled) next.focus();
							else if (!error.hidden) error.focus();
						}
					}
				}
			}
		}

		const unsubscribe = runner.subscribe(render);
		render(runner.snapshot());
		return {
			node,
			verified(strategy, tested) {
				if (disposed) return;
				proof = !replaying && matches(tested) && !tested.replaying && strategy ? JSON.stringify(strategy) : null;
				message = proof ? '' : '종목과 주기를 확인하고 리플레이를 종료한 뒤 다시 백테스트하세요.';
				render(runner.snapshot());
			},
			invalidate() {
				if (disposed) return;
				proof = null;
				render(runner.snapshot());
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				operation = null;
				unsubscribe();
			},
		};
	}

	return { mount };
})();
