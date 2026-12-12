(() => {
	'use strict';

	const formatTime = value => {
		if (!Number.isFinite(value)) return '미확인';
		const date = new Date(value);
		const pad = n => String(n).padStart(2, '0');
		return date.getFullYear() + '.' + pad(date.getMonth() + 1) + '.' + pad(date.getDate())
			+ ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
	};

	// 서버 응답이나 예외 내용을 그대로 표시하지 않는다.
	const setupNotice = '관리자가 라이선스 서버와 발급자 공개키를 설정해야 합니다.';
	function errorText(message, active = false) {
		if (/만료되었거나 변경/.test(message)) return '라이선스가 만료되었거나 등록 정보가 변경되었습니다. 새로고침하세요.';
		if (/기기 시각/.test(message)) return '기기 시각을 확인한 뒤 새로고침하세요.';
		if (/이미 등록/.test(message)) return '이미 등록한 지표입니다.';
		if (/요청이 너무 많/.test(message)) return '요청이 많습니다. 잠시 후 다시 시도하세요.';
		if (/버전이나 내용/.test(message)) return '이전 등록 정보와 일치하지 않습니다. 발급자에게 문의하세요.';
		if (/찾을 수 없/.test(message)) return '등록 정보를 찾을 수 없습니다. 새로고침하세요.';
		if (/회수|철회|취소된/.test(message)) return '라이선스 권한이 회수되었습니다. 발급자에게 문의하세요.';
		if (/만료/.test(message)) return '사용 기간이 만료되었습니다. 갱신 후 새로고침하세요.';
		if (/기기.*(제한|초과|한도|다른)|다른 기기/.test(message)) return '기기 등록 한도를 확인하세요. 기존 기기에서 해제한 뒤 다시 시도하세요.';
		if (/오프라인|네트워크|연결|통신|시간 초과/.test(message)) return active
			? '서버에 연결할 수 없습니다. 현재 지표는 앱 종료 또는 개별 만료 시각 중 이른 쪽까지 사용할 수 있습니다. 연결 후 새로고침하세요.'
			: '서버에 연결할 수 없습니다. 연결 후 새로고침하세요.';
		if (/발급자|공개키|서버 설정/.test(message)) return setupNotice;
		if (/코드/.test(message)) return '라이선스 코드를 확인하고 다시 입력하세요.';
		return '라이선스를 확인하지 못했습니다. 잠시 후 다시 시도하세요.';
	}

	let current;
	function settings(sections, { el, serviceHeading, credentialField }) {
		function licenseSection() {
			current?.destroy();
			const runtime = window.ChartDeskLicenses;
			const hint = text => el('p', { class: 'hint', text });
			const button = (text, onclick) => el('button', { type: 'button', text, onclick });
			const badge = el('span', { class: 'connection-state', role: 'status' });
			const heading = serviceHeading('지표 라이선스', badge);
			const root = el('div', { class: 'license-settings' }, heading);
			if (!runtime) {
				badge.textContent = '연결 불가';
				root.append(hint('라이선스 서비스를 불러오지 못했습니다. 앱을 다시 열어 주세요.'));
				return root;
			}

			const input = el('input', {
				type: 'password', placeholder: 'CD-로 시작하는 발급 코드', autocomplete: 'off',
				autocapitalize: 'none', spellcheck: 'false', autocorrect: 'off', 'aria-describedby': 'license-feedback',
				onkeydown(event) {
					if (event.key !== 'Enter' || event.isComposing) return;
					event.preventDefault();
					register();
				},
				oninput() {
					input.removeAttribute('aria-invalid');
					feedback.textContent = '';
				},
			});
			const submit = button('등록', register);
			submit.className = 'primary';
			const refresh = button('새로고침', () => run('sync'));
			const feedback = el('p', { id: 'license-feedback', class: 'hint', role: 'status' });
			const warning = el('p', { class: 'hint license-warning', role: 'alert' });
			const checkHint = hint('앱을 시작할 때 한 번 확인합니다. 새 버전과 회수 내역을 확인하려면 새로고침하세요.');
			const checked = hint('');
			const lease = hint('');
			const count = el('span');
			const list = el('div', { class: 'license-list' });
			root.append(hint('주문한 지표는 등록 후 차트의 지표 → 개인 지표에서 선택하세요.'),
				el('div', { class: 'license-entry' }, credentialField('라이선스 코드', input), submit),
				feedback, warning, serviceHeading('이 기기 등록 목록', count), checkHint,
				el('div', { class: 'license-check' }, el('div', {}, checked, lease), refresh), list);

			let state, pending, unsubscribe, timer;
			let confirming = null;
			let generation = 0;
			let removed = '';
			let previousGrants = [];
			const view = { clear, destroy };
			current = view;

			function clear() {
				if (!root.closest?.('dialog')?.open) return destroy();
				generation++;
				input.value = '';
				input.removeAttribute('aria-invalid');
				feedback.textContent = '';
				removed = '';
				confirming = null;
				if (state) render();
			}

			function destroy() {
				if (current !== view) return;
				current = null;
				input.value = '';
				feedback.textContent = '';
				unsubscribe?.();
				window.clearTimeout?.(timer);
			}

			function register() {
				if (submit.disabled || current !== view) return;
				const code = input.value;
				input.value = '';
				if (!/^CD-[A-Za-z0-9_-]{32}$/.test(code)) {
					input.setAttribute('aria-invalid', 'true');
					feedback.textContent = 'CD- 뒤에 영문, 숫자, - 또는 _가 32자 이어지는 코드를 입력하세요.';
					input.focus();
					return;
				}
				input.removeAttribute('aria-invalid');
				return run('activate', code);
			}

			async function run(action, value) {
				if (current !== view || pending || state.busy || !state.configured) return;
				if (action === 'detach' && (confirming !== value || !state.grants.some(g => g.licenseId === value))) return;
				const request = generation;
				pending = action;
				confirming = null;
				removed = '';
				feedback.textContent = '';
				render();
				try {
					const result = action === 'sync' ? await runtime.sync() : await runtime[action](value);
					if (current !== view) return;
					update(result);
					if (request === generation && !result.error && !removed) {
						feedback.textContent = {
							activate: '등록을 완료했습니다.', sync: '등록 상태를 갱신했습니다.', detach: '이 기기에서 해제했습니다.',
						}[action];
					}
				} catch (error) {
					if (current === view && request === generation && !state.error) {
						feedback.textContent = errorText(error?.message, state.grants.length > 0 && state.leaseUntil === null);
					}
				} finally {
					pending = null;
					if (current === view) render();
				}
			}

			function grantRow(group, busy, expired, index) {
				const { licenseId, expiresAt } = group[0];
				const bundled = group.length > 1;
				const name = bundled ? '지표 ' + group.length + '종 묶음' : group[0].name;
				const ended = Number.isFinite(expiresAt) && expiresAt <= Date.now();
				const status = expired ? '재확인 필요' : '등록됨';
				const info = el('div');
				if (bundled) info.append(el('strong', { text: name }), hint('이 기기에서 묶음 전체가 함께 해제됩니다.'));
				for (const item of group) {
					info.append(el('div', {}, el(bundled ? 'span' : 'strong', { text: item.name }),
						el('span', { class: 'license-version', text: 'v' + item.version })));
					if (bundled && item.builtin) info.append(hint('내장 지표 · 기존 버전을 유지합니다.'));
				}
				info.append(hint(ended ? formatTime(expiresAt) + ' 만료됨' : status + ' · 만료 ' + formatTime(expiresAt)));
				if (!bundled && group[0].builtin) info.append(hint('내장 지표 · 기존 버전을 유지합니다.'));
				const row = el('div', { class: 'license-row' }, info);
				if (confirming === licenseId) {
					const cancel = button('취소', () => {
						confirming = null;
						render();
						list.children[index]?.querySelector?.('button')?.focus();
					});
					const confirm = button(bundled ? group.length + '종 모두 해제' : '이 기기에서 해제', () => run('detach', licenseId));
					confirm.className = 'license-remove';
					row.append(el('div', { class: 'license-confirm' },
						hint(name + ' 라이선스를 이 기기에서 해제할까요?'), cancel, confirm));
				} else {
					const detach = button(bundled ? '묶음 해제' : '해제', () => {
						if (busy || current !== view) return;
						confirming = licenseId;
						render();
						list.querySelector?.('.license-confirm button')?.focus();
					});
					detach.disabled = busy || !state.configured;
					detach.setAttribute('aria-label', name + ' 라이선스 해제');
					row.append(detach);
				}
				return row;
			}

			function update(next) {
				if (current !== view) return;
				if (next.busy || next.error) feedback.textContent = '';
				if (!next.busy) {
					const lost = previousGrants.filter(g => !next.grants.some(item => item.licenseId === g.licenseId));
					if (next.grants.length > previousGrants.length) removed = '';
					if (lost.length && !next.error && pending !== 'detach') {
						feedback.textContent = '';
						removed = lost.map(g => g.name).join(', ') + ' · 만료, 해제 또는 권한 회수로 등록이 종료되었습니다.';
					}
					previousGrants = next.grants;
				}
				state = next;
				render();
			}

			function render() {
				const { configured, grants, checkedAt, leaseUntil, error } = state;
				const busy = Boolean(pending || state.busy);
				const now = Date.now();
				const expired = grants.length > 0 && Number.isFinite(leaseUntil) && leaseUntil <= now;
				const allEnded = grants.length > 0 && grants.every(g => Number.isFinite(g.expiresAt) && g.expiresAt <= now);
				if (busy || !configured || !grants.some(g => g.licenseId === confirming)) confirming = null;
				if (!configured) input.value = '';
				input.disabled = !configured;
				refresh.disabled = submit.disabled = busy || !configured;
				badge.textContent = !configured ? '설정 필요' : busy ? '처리 중…' : expired ? '인증 만료'
					: error ? '확인 필요' : allEnded ? '만료' : grants.length ? '등록됨' : '미등록';
				badge.className = 'connection-state' + (badge.textContent === '등록됨' ? ' connected' : '');
				warning.textContent = !configured ? setupNotice : error ? errorText(error, grants.length > 0 && leaseUntil === null)
					: expired ? '인증 기한이 지났습니다. 서버에 연결한 뒤 새로고침하세요.' : removed;
				checkHint.hidden = !configured;
				checked.textContent = '마지막 확인 ' + formatTime(checkedAt);
				lease.textContent = Number.isFinite(leaseUntil) ? '인증 기한 ' + formatTime(leaseUntil) : '';
				lease.hidden = !Number.isFinite(leaseUntil);
				count.textContent = grants.length + '개';
				const groups = new Map();
				for (const grant of grants) {
					if (!groups.has(grant.licenseId)) groups.set(grant.licenseId, []);
					groups.get(grant.licenseId).push(grant);
				}
				list.replaceChildren(...Array.from(groups.values(), (group, index) => grantRow(group, busy, expired, index)));
				if (!grants.length) list.append(hint(busy ? '등록 상태 확인 중…' : '이 기기에 등록된 지표가 없습니다.'));

				window.clearTimeout?.(timer);
				const deadlines = [leaseUntil, ...grants.map(g => g.expiresAt)].filter(t => Number.isFinite(t) && t > now);
				if (deadlines.length) timer = window.setTimeout?.(render, Math.min(2147483647, Math.min(...deadlines) - now));
			}

			unsubscribe = runtime.subscribe(update);
			// 탭을 다시 열 때 같은 패널을 사용하므로 구독은 설정 창이 닫힐 때 정리한다.
			Promise.resolve().then(() => {
				if (current !== view) return;
				const dialog = root.closest?.('dialog');
				if (dialog?.open) dialog.addEventListener('close', destroy, { once: true });
			});
			return root;
		}

		sections.push(['license', '라이선스', licenseSection]);
	}

	settings.clear = () => current?.clear();
	window.ChartDeskLicenseSettings = settings;
})();
