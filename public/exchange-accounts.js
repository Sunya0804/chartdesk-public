// 설정 창의 읽기 전용 계좌. 설정 내보내기나 동기화 상태에 넣지 않는다.
(() => {
	'use strict';
	const providers = new Map([
		['okx', 'OKX'], ['binance', '바이낸스 (Binance)'], ['bybit', '바이비트 (Bybit)'],
		['bitget', '비트겟 (Bitget)'], ['gate', '게이트 (Gate)'], ['coinbase', '코인베이스 (Coinbase)'],
		['upbit', '업비트 (Upbit)'], ['bithumb', '빗썸 (Bithumb)'],
	]);
	const spotOnly = id => ['coinbase', 'upbit', 'bithumb'].includes(id);
	const verifies = (id, mode) => ['bybit', 'bitget', 'coinbase'].includes(id) || (id === 'binance' && mode === 'live');
	const ascii = value => typeof value === 'string' && /^[!-~]{1,256}$/.test(value);
	const validPem = value => typeof value === 'string' && value.length <= 4096 &&
		/^-----BEGIN (EC PRIVATE KEY|PRIVATE KEY)-----\r?\n(?:[A-Za-z0-9+/]+=*\r?\n)+-----END \1-----(?:\r?\n)?$/.test(value);

	// 설정 창을 다시 열어도 변경이 끝난 뒤 저장 상태를 읽는다. 응답·키는 공유하지 않는다.
	const changes = new Map();

	class AccountError extends Error {
		constructor(status) {
			super();
			this.status = status;
		}
	}

	function guidance(error, fallback) {
		if (!(error instanceof AccountError)) return fallback;
		switch (error.status) {
			case 403: return '접근할 수 없습니다. API 키에 읽기 권한만 있는지와 접근 제한을 확인해 주세요.';
			case 409: return '다른 계좌 요청을 처리 중입니다. 잠시 후 다시 확인해 주세요.';
			case 500: return '키를 안전하게 보관할 수 있는지 확인하지 못했습니다. 기기의 저장 보호 설정을 확인해 주세요.';
			case 504: return '응답 시간이 초과됐습니다. 잠시 후 탭을 다시 열어 연결 상태를 확인해 주세요.';
			default: return fallback;
		}
	}

	function bounded(promise, ms, controller) {
		let timer;
		const timeout = new Promise((resolve, reject) => {
			timer = setTimeout(() => {
				reject(new AccountError(504));
				controller?.abort();
			}, ms);
		});
		return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
	}

	function request(id, path, method, signal, credentials) {
		const headers = { 'X-ChartDesk-Account': '1' };
		const controller = new AbortController();
		const options = {
			method, headers, cache: 'no-store', mode: 'same-origin', redirect: 'error',
			signal: controller.signal,
		};
		if (method === 'POST') {
			headers['Content-Type'] = 'application/json';
			options.body = JSON.stringify(credentials);
		}
		const response = bounded(fetch('/api/exchange/' + id + path, options).then(readResponse), path ? 45000 : 8000, controller);
		if (signal) {
			// 구형 WebView에서도 탭 이탈과 요청 시간 제한이 같은 조회를 중단하도록 연결한다.
			const abort = () => controller.abort();
			if (signal.aborted) abort();
			else signal.addEventListener('abort', abort, { once: true });
			return response.finally(() => signal.removeEventListener('abort', abort));
		}
		const settled = response.then(() => {}, () => {});
		changes.set(settled, id);
		settled.then(() => changes.delete(settled));
		return response;
	}

	async function readResponse(response) {
		if (!response.ok) throw new AccountError(response.status);
		return response.json();
	}

	window.ChartDeskExchangeAccounts = ({ el, serviceHeading, credentialField }) => {
		const element = el('div', { class: 'exchange-accounts' });
		const hint = text => el('p', { class: 'hint', text });
		const button = (text, onclick, kind = '') => el('button', { type: 'button', class: kind, text, onclick });
		const actions = (...buttons) => el('div', { class: 'account-actions' }, ...buttons);
		const provider = el('select', { id: 'exchange-provider', autocomplete: 'off',
			onchange: () => showView(provider.value, session?.practice ?? false) },
			...Array.from(providers, ([value, text]) => el('option', { value, text })));
		const picker = el('label', { class: 'account-provider' }, el('span', { text: '거래소' }), provider);
		const toggle = button('키 없이 주문 연습', () => {
			if (session) return showView(session.id, !session.practice);
		}, 'account-practice-toggle');
		const toolbar = el('div', { class: 'account-toolbar' }, picker, toggle);
		const content = el('div', { class: 'account-content' });
		let session = null, destroyed = false;
		let cards = [];

		function summary(id, { mode, totalEq, balances, positions, updatedAt, scope, permissionVerified }, includeFutures) {
			if (typeof totalEq !== 'string' || !Array.isArray(balances) || !Array.isArray(positions) ||
				!Number.isSafeInteger(updatedAt) || updatedAt <= 0 || !Number.isFinite(new Date(updatedAt).getTime())) throw new Error();
			const legacy = id === 'okx';
			const label = value => {
				if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f<>]/.test(value)) throw new Error();
				return value;
			};
			// 원문 숫자의 부호와 소수 자릿수를 그대로 표시한다. 빈 값은 0과 구별한다.
			const amount = (value, unit = '', optional = false) => {
				if (unit !== '') label(unit);
				if (optional && value === '') return '—';
				if (typeof value !== 'string' || !/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(value) ||
					!Number.isFinite(Number(value))) throw new Error();
				return value + (unit ? ' ' + unit : '');
			};
			const heading = text => el('h4', { text });
			const view = el('div', { class: 'account-summary' });
			if (!legacy) {
				if (permissionVerified !== verifies(id, mode) || !/[가-힣]/.test(label(scope)) ||
					((spotOnly(id) || includeFutures === false) && positions.length)) throw new Error();
				view.append(el('strong', { text: '조회 범위 · ' + scope }),
					hint(permissionVerified ? '읽기 전용 권한 확인 완료' : '권한 자동 검증 없이 사용자가 직접 확인한 키입니다.'));
			}
			if (totalEq !== '') view.append(el('div', { class: 'account-total' }, el('span', { text: '총자산' }),
				el('strong', { text: amount(totalEq, 'USD') })));
			view.append(hint('조회 시각 · ' + new Date(updatedAt).toLocaleString('ko-KR')), heading('잔고'));
			if (balances.length) {
				const head = ['통화', '순자산', '사용 가능'].map(text => el('th', { scope: 'col', text }));
				const rows = balances.map(({ ccy, eq, availBal, wallet }) => {
					const currency = el('th', { scope: 'row', text: label(ccy) });
					if (id === 'binance' || id === 'gate') {
						if (!['spot', 'futures'].includes(wallet) ||
							(id === 'gate' && mode === 'demo' && wallet !== 'futures') ||
							(includeFutures === false && wallet !== 'spot')) throw new Error();
						currency.append(el('span', { class: 'account-wallet', text: wallet === 'spot' ? '현물' : '선물' }));
					}
					return el('tr', {}, currency, el('td', { text: amount(eq) }), el('td', { text: amount(availBal, '', true) }));
				});
				view.append(el('table', { 'aria-label': '통화별 잔고' },
					el('thead', {}, el('tr', {}, ...head)), el('tbody', {}, ...rows)));
			}
			else view.append(hint('잔고가 없습니다.'));

			if (spotOnly(id) || includeFutures === false) return view;
			view.append(heading('포지션'));
			if (!positions.length) view.append(hint(legacy ? '보유 포지션이 없습니다.' : '이번 조회 범위에 표시할 포지션이 없습니다.'));
			const metric = (label, text) => el('div', {}, el('dt', { text: label }), el('dd', { text }));
			for (const { instId, posSide, pos, avgPx, markPx, upl, ccy, unit } of positions) {
				label(instId);
				if (typeof ccy !== 'string' || !['long', 'short', 'net'].includes(posSide)) throw new Error();
				const side = { long: '롱', short: '숏', net: '순포지션' }[posSide];
				// 통화쌍만 있는 마진 상품은 계약 수로 표시하지 않는다.
				const quantity = legacy && instId.split('-').length !== 2 ? '계약 수' : '수량';
				view.append(el('div', { class: 'account-position' },
					el('b', { text: instId + ' · ' + side }),
					el('dl', {}, metric(quantity, amount(pos, unit)), metric('미실현 손익', amount(upl, ccy, true)),
						metric('평균 진입가', amount(avgPx, '', true)), metric('표시 가격', amount(markPx, '', true)))));
			}
			return view;
		}

		function account(id, mode, connected, signal) {
			const title = providers.get(id).split(' ')[0] + (mode === 'demo' ? ' 모의계좌' : ' 실계좌');
			const legacy = id === 'okx';
			const futuresOnly = id === 'gate' && mode === 'demo';
			const optionalFutures = id === 'binance' || (id === 'gate' && !futuresOnly);
			const coverage = spotOnly(id) ? '현물 잔고 전용 · 모의계좌 미지원'
				: futuresOnly ? 'USDT 선물 전용 · 현물 미지원'
				: optionalFutures ? '현물 기본 · 키 등록 시 선물 잔고와 포지션 추가 가능'
				: '잔고 및 포지션';
			const badge = el('span');
			const status = el('p', { class: 'account-status', role: 'status', tabindex: '-1' });
			const controls = el('div');
			const result = el('div');
			const section = el('section', { 'data-mode': mode, 'aria-label': title },
				serviceHeading(title, badge), hint(coverage));
			if (!legacy) section.append(verifies(id, mode)
				? hint('조회 시 읽기 전용 권한을 자동 확인합니다.')
				: el('p', { class: 'account-warning', text: '추가 권한 자동 확인 불가 · 거래소에서 거래·전송·출금 권한이 없는지 직접 확인하세요.' }));
			section.append(status, controls, result);
			let inputs = [];
			let confirmed, futures, pem = '';
			let busy = false;

			function wipe() {
				pem = '';
				for (const input of inputs) input.value = '';
				if (confirmed) confirmed.checked = false;
				if (futures) futures.checked = false;
			}

			function clear() {
				wipe();
				confirmed = futures = null;
				inputs = [];
				controls.replaceChildren();
				result.replaceChildren();
				status.textContent = '';
			}

			function showActions(message = '', failed = false) {
				clear();
				badge.className = connected ? 'connection-state connected' : 'connection-state';
				badge.textContent = connected ? '연결됨' : '미연결';
				status.className = failed ? 'account-status failed' : 'account-status';
				status.textContent = message;
				if (!connected) {
					const connect = button(title + ' 연결', editKeys, 'primary');
					controls.append(actions(connect));
					return connect;
				}
				const lookup = button(spotOnly(id) ? '잔고 조회' : '잔고·포지션 조회', () => run('GET'), 'primary');
				const edit = button('키 재등록', editKeys);
				const remove = button('연결 해제', confirmRemoval, 'clear-btn');
				for (const action of [lookup, edit, remove]) action.setAttribute('aria-label', title + ' ' + action.textContent);
				controls.append(actions(lookup, edit, remove));
				return lookup;
			}

			function cancel() {
				if (busy || signal.aborted) return;
				showActions().focus();
			}

			function confirmRemoval() {
				if (busy || signal.aborted) return;
				clear();
				const back = button('취소', cancel);
				controls.append(hint(title + '의 저장된 키를 삭제하고 연결을 해제할까요?'),
					actions(back, button(title + ' 해제', () => run('DELETE'), 'clear-btn')));
				back.focus();
			}

			function checkbox(name, label) {
				const box = el('input', { type: 'checkbox', name, autocomplete: 'off', 'aria-label': title + ' ' + label });
				controls.append(el('label', { class: 'account-check' }, box, el('span', { text: label })));
				return box;
			}

			function warn(message) {
				status.className = 'account-status failed';
				status.textContent = message;
			}

			function bindPem(input) {
				// password 입력은 줄바꿈을 버린다. 붙여넣은 원문은 폼 생존 중에만 유지한다.
				input.addEventListener('paste', event => {
					event.preventDefault();
					if (signal.aborted || inputs[1] !== input) return;
					pem = '';
					input.value = '';
					const value = event.clipboardData?.getData('text/plain');
					if (!validPem(value)) {
						warn('줄바꿈과 시작·끝 줄을 포함한 EC PEM 전체를 붙여넣어 주세요. 최대 4096자입니다.');
						return;
					}
					pem = value;
					input.value = '••••••••';
					status.className = 'account-status';
					status.textContent = '비밀 키를 붙여넣었습니다.';
				});
				input.addEventListener('input', () => {
					if (inputs[1] !== input) return;
					pem = '';
					input.value = '';
					warn('PEM 비밀 키는 전체를 한 번에 붙여넣어 주세요.');
				});
			}

			function editKeys() {
				if (busy || signal.aborted) return;
				clear();
				const labels = ['API 키', id === 'coinbase' ? 'EC PEM 비밀 키 (여러 줄 전체 붙여넣기)' : '비밀 키'];
				if (legacy || id === 'bitget') labels.push('패스프레이즈');
				const fields = labels.map(label => {
					const input = el('input', {
						type: 'password', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', autocorrect: 'off',
						'aria-label': title + ' ' + label, required: '',
					});
					inputs.push(input);
					return credentialField(label, input);
				});
				if (id === 'coinbase') bindPem(inputs[1]);
				const submit = button(title + (connected ? ' 교체 및 조회' : ' 연결 및 조회'), () => run('POST'), 'primary');
				controls.append(hint(title + '에서 발급한 읽기 전용 키를 입력하세요. 조회에 성공하면 ' +
					(connected ? '기존 키를 교체합니다.' : '키를 저장합니다.')),
					el('div', { class: 'account-fields' }, ...fields));
				if (optionalFutures) futures = checkbox('includeFutures', '선물 잔고·포지션 포함 (이후 조회에도 적용)');
				if (!legacy) {
					confirmed = checkbox('readOnlyConfirmed', '거래·전송·출금 권한이 없는 읽기 전용 키임을 확인했습니다.');
					confirmed.required = true;
				}
				controls.append(actions(submit, button('취소', cancel)));
				inputs[0].focus();
			}

			function credentials() {
				const [key, secret, passphrase] = inputs.map(input => input.value);
				if (legacy) {
					if (key.trim() && secret.trim() && passphrase.trim()) return { key, secret, passphrase };
					warn('세 항목을 모두 입력해 주세요. 입력값을 지웠습니다.');
				}
				else if (!ascii(key) || (id === 'coinbase' ? !pem : !ascii(secret)) || (id === 'bitget' && !ascii(passphrase))) {
					warn('입력값을 지웠습니다. 각 항목은 공백 없는 영문·숫자·기호 1~256자입니다.' +
						(id === 'coinbase' ? ' 비밀 키는 여러 줄 EC PEM 전체를 붙여넣으세요.' : ''));
				}
				else if (!confirmed.checked) {
					warn('읽기 전용 키인지 확인한 후 체크해 주세요.');
					confirmed.focus();
					return;
				}
				else {
					const data = { key, secret: id === 'coinbase' ? pem : secret, readOnlyConfirmed: true };
					if (id === 'bitget') data.passphrase = passphrase;
					if (futuresOnly || optionalFutures) data.includeFutures = futuresOnly || futures.checked;
					return data;
				}
				wipe();
				inputs[0].focus();
			}

			async function run(method) {
				if (busy || signal.aborted) return;
				if (method === 'POST' && !inputs.length) return;
				try {
					let body = method === 'POST' ? credentials() : undefined;
					if (method === 'POST' && !body) return;
					const includeFutures = body?.includeFutures;
					busy = true;
					// 조회는 이탈 시 중단한다. 이미 보낸 변경은 완료를 기다리되 화면을 갱신하지 않는다.
					const response = request(id, '/' + mode, method, method === 'GET' ? signal : undefined, body);
					body = undefined;
					clear();
					status.className = 'account-status';
					status.textContent = { GET: '조회 중…', POST: '키 확인 및 조회 중…', DELETE: '해제 중…' }[method];
					status.focus({ preventScroll: true });
					const data = await response;
					if (signal.aborted) return;
					if ((!legacy || data.exchange !== undefined) && data.exchange !== id) throw new Error();
					if (data.mode !== mode || typeof data.connected !== 'boolean' ||
						(method === 'POST' && !data.connected) || (method === 'DELETE' && data.connected)) throw new Error();
					const snapshot = data.connected ? summary(id, data, includeFutures) : null;
					connected = data.connected;
					showActions(connected ? '조회 완료' : method === 'DELETE' ? '연결을 해제했습니다.' : '저장된 키가 없습니다.');
					if (snapshot) result.append(snapshot);
				}
				catch (error) {
					if (signal.aborted) return;
					showActions(guidance(error, {
						GET: '조회하지 못했습니다. 연결 상태와 읽기 권한을 확인해 주세요.',
						POST: '연결을 확인하지 못했습니다. 계좌에 맞는 읽기 전용 키로 다시 시도해 주세요.',
						DELETE: '해제 여부를 확인하지 못했습니다. 탭을 다시 열어 확인해 주세요.',
					}[method]), true);
				}
				finally { busy = false; }
			}

			showActions();
			return { section, clear };
		}

		async function mountPractice(exchange, controller) {
			// 세션마다 새 컨테이너를 사용해 늦은 렌더링이 다른 화면에 닿지 않게 한다.
			const panel = el('div', { class: 'account-practice' });
			content.append(panel);
			const { signal } = controller;
			try {
				await window.ChartDeskPracticePanel.mount({
					element: panel, el, exchange, label: providers.get(exchange), signal,
				});
			}
			catch {
				if (signal.aborted) return;
				controller.abort();
				content.replaceChildren(el('p', { role: 'alert', class: 'account-status failed',
					text: '주문 연습을 열지 못했습니다. 계좌 조회로 돌아간 뒤 다시 시도해 주세요.' }));
			}
		}

		function activate(exchangeId = 'okx') {
			return showView(exchangeId, false);
		}

		async function showView(exchangeId, practice) {
			if (destroyed || (session?.id === exchangeId && session?.practice === practice)) return;
			if (!providers.has(exchangeId)) {
				deactivate();
				toggle.hidden = true;
				element.append(toolbar, hint('지원하는 거래소를 선택해 주세요.'));
				provider.value = '';
				return;
			}
			if (!session) element.replaceChildren(toolbar, content);
			reset();
			provider.value = exchangeId;
			toggle.hidden = false;
			toggle.textContent = practice ? '계좌 조회로 돌아가기' : '키 없이 주문 연습';
			session = { id: exchangeId, practice, controller: new AbortController() };
			if (practice) return mountPractice(exchangeId, session.controller);
			const { signal } = session.controller;
			const pending = Array.from(changes.keys()).filter(change => changes.get(change) === exchangeId);
			const state = el('p', { role: 'status', text: pending.length ? '계좌 변경을 마치는 중…' : '저장된 키 확인 중…' });
			content.append(state);
			try {
				// 확인이 지연되면 사용자가 재시도하도록 한다. 저장 중인 상태를 미리 읽지 않는다.
				if (pending.length) await bounded(Promise.all(pending), 5000);
				if (signal.aborted) return;
				const meta = await request(exchangeId, '', 'GET', signal);
				if (signal.aborted) return;
				if (!['device', 'session'].includes(meta.storage) ||
					typeof meta.demo?.connected !== 'boolean' || typeof meta.live?.connected !== 'boolean' ||
					(spotOnly(exchangeId) && meta.demo.connected)) throw new Error();
				const modes = spotOnly(exchangeId) ? ['live'] : ['demo', 'live'];
				cards = modes.map(mode => account(exchangeId, mode, meta[mode].connected, signal));
				content.replaceChildren(
					el('strong', { text: '읽기 전용 · 주문 및 거래 불가' }),
					hint('연결됨은 키가 저장된 상태입니다. 계좌는 요청할 때만 조회합니다.'),
					hint(meta.storage === 'device' ? '키는 이 기기에 암호화해 저장합니다.' : '키는 이 서버를 종료할 때까지 메모리에만 보관합니다.'),
					...cards.map(card => card.section));
			}
			catch (error) {
				if (signal.aborted) return;
				state.textContent = guidance(error, '연결 상태를 확인하지 못했습니다.');
				content.append(button('다시 확인', () => {
					if (signal.aborted) return;
					reset();
					provider.focus();
					return activate(exchangeId);
				}));
			}
		}

		function reset() {
			session?.controller.abort();
			session = null;
			for (const card of cards) card.clear();
			cards = [];
			content.replaceChildren();
		}

		function deactivate() {
			reset();
			element.replaceChildren();
		}

		function destroy() {
			destroyed = true;
			deactivate();
		}

		return { element, activate, deactivate, destroy };
	};
})();
