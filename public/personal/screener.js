'use strict';
window.ChartDeskScreener = ({ el, field, credentialField, serviceHeading, showConnection, formatPrice, formatPercent }) => {
	async function screenerRequest(path, body, method = body === undefined ? 'GET' : 'POST') {
		const response = await fetch(`/api/screener/${ path }`, {
			method,
			credentials: 'same-origin',
			...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
		});
		// 스크리너가 없는 서버는 JSON 대신 일반 404 페이지를 보낼 수도 있다.
		if (path === 'status' && response.status === 404) return null;
		if (!response.ok) {
			const result = await response.json().catch(() => ({}));
			throw Object.assign(new Error(result.error ?? `HTTP ${ response.status }`), { status: response.status });
		}
		return response.json();
	}

	const coinStrategyNames = { oversold: '과매도 반등', lshape: 'ㄴ자', tail: '꼬리', ictLong: 'ICT 롱', ictShort: 'ICT 숏' };

	function screenerBook(state) {
		const { coin, strategies } = state;
		const strategy = row => strategies[row.kind]?.name ?? coinStrategyNames[row.kind] ?? row.kind;
		const accountBadge = ({ demo }) => el('span', {
			class: demo?.acct === 'live' ? 'connection-state connected' : 'connection-state',
			text: demo?.acct === 'live' ? '실계좌' : demo?.acct === 'demo' ? '모의' : '신호만',
		});
		const item = (row, detail, ...extra) => el('li', {},
			el('b', { text: `${ row.sym } · ${ strategy(row) }` }), ...extra, el('p', { class: 'hint', text: detail }));
		const group = (title, rows) => el('details', {}, el('summary', { text: `${ title } (${ rows.length })` }),
			rows.length ? el('ul', {}, ...rows) : el('p', { class: 'hint', text: '없음' }));
		const recent = state.history.slice(-50).reverse();
		return [
			...(Array.isArray(state.holdings) ? [] : [group('주식 보유(전략 장부)', state.positions.map(p => item(p,
				`${ p.day } 진입 · 진입가 ${ formatPrice(p.entry) } · ${ p.held }거래일 보유`, accountBadge(p)))),
			group('코인 보유(전략 장부)', coin.positions.map(p => item(p, [
				p.dir < 0 ? '숏' : '롱', `진입가 ${ formatPrice(p.entry) }`, `손절 ${ formatPrice(p.stop) }`,
				...(p.tp == null ? [] : [`익절 ${ formatPrice(p.tp) }`]), `${ p.held }봉 보유`,
			].join(' · '), accountBadge(p))))]),
			group('코인 대기', coin.pending.map(p => item(p,
				`지정가 ${ formatPrice(p.entry) } · 손절 ${ formatPrice(p.stop) } · 취소선 ${ formatPrice(p.cancel) } · ${ p.waited }봉 대기`))),
			group('최근 기록', recent.map(p => item(p,
				`${ p.coin ? '코인' : '주식' } · ${ p.exitDay } 청산 · ${ formatPrice(p.entry) } → ${ formatPrice(p.exit) } · ${ p.why }`,
				el('span', { class: p.ret > 0 ? 'up' : p.ret < 0 ? 'down' : '', text: formatPercent(p.ret * 100) })))),
			el('details', {}, el('summary', { text: '마지막 보고서' }),
				...screenerReports(state.lastReport, coin.lastReport)),
		];
	}

	function screenerJournal(rows, strategies) {
		const actions = { entry: '진입', exit: '청산' };
		const results = { ordered: '주문', skipped: '건너뜀', failed: '실패' };
		const accounts = { live: '실계좌', demo: '모의' };
		const entries = rows.filter(Boolean).map(row => {
			const date = row.time == null ? null : new Date(row.time);
			const time = date && Number.isFinite(date.getTime()) && date.toLocaleString('ko-KR', {
				month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
			});
			const strategy = strategies?.[row.strategy]?.name ?? coinStrategyNames[row.strategy] ?? row.strategy;
			return el('li', { text: [time, row.sym, strategy, actions[row.action], results[row.result],
				row.reason, accounts[row.acct]].filter(Boolean).join(' · ') });
		});
		return [el('b', { text: '신호 처리 내역' }), entries.length
			? el('ul', {}, ...entries.slice(0, 5)) : el('p', { class: 'hint', text: '아직 기록 없음' }),
			...(entries.length > 5 ? [el('details', { class: 'screener-journal-all' }, el('summary', { text: `전체 보기 (${ entries.length })` }),
				el('ul', {}, ...entries.slice(5)))] : [])];
	}

	// 서버가 아직 보내지 않는 필드는 그 줄만 숨긴다.
	function screenerOverview(state) {
		const clock = ms => new Date(ms).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
		const signed = value => `${ value > 0 ? '+' : '' }${ formatPrice(value, 2) }`;
		const tone = value => value > 0 ? 'up' : value < 0 ? 'down' : '';
		const ago = Number.isFinite(state.lastTick) ? Math.max(0, Math.floor((Date.now() - state.lastTick) / 60000)) : null;
		const times = [
			ago == null ? null : `마지막 확인 ${ clock(state.lastTick) } (${ ago ? `${ ago }분 전` : '방금' })`,
			Number.isFinite(state.nextStock) ? `다음 주식 ${ clock(state.nextStock) }` : null,
			Number.isFinite(state.nextCoinBar) ? `다음 코인 봉 ${ clock(state.nextCoinBar) }` : null,
		].filter(Boolean);
		const status = times.length ? [el('p', { class: 'hint', text: times.join(' · ') })] : [];
		if (state.enabled && ago > 5) {
			status.push(el('p', { class: 'down', role: 'alert', text: `${ ago }분째 확인이 멈춰 있습니다. 앱이 켜져 있는지 확인하세요.` }));
		}

		const rest = [];
		const perf = state.perf;
		if (perf) {
			const parts = [['오늘', perf.today], ['7일', perf.week], ['누적', perf.total]].filter(([, value]) => Number.isFinite(value))
				.map(([label, value]) => el('span', { class: tone(value), text: `${ label } ${ signed(value) } USDT` }));
			if (Number.isFinite(perf.winRate)) {
				const trades = Number.isFinite(perf.trades) ? ` (${ perf.trades }건)` : '';
				parts.push(el('span', { text: `승률 ${ Math.round(perf.winRate * 100) }%${ trades }` }));
			}
			if (Number.isFinite(perf.dailyLossLeft)) {
				parts.push(el('span', { text: `하루 손실 한도까지 ${ formatPrice(perf.dailyLossLeft, 2) } USDT` }));
			}
			if (parts.length) rest.push(el('p', { class: 'screener-perf', 'aria-label': '확정 손익' }, ...parts));
		}
		if (Array.isArray(state.holdings)) {
			const price = value => Number.isFinite(value) ? formatPrice(value) : '–';
			const held = since => {
				const days = since == null ? NaN : Math.floor((Date.now() - new Date(since).getTime()) / 86400000);
				return Number.isFinite(days) ? `${ Math.max(0, days) }일` : '–';
			};
			const rows = state.holdings.filter(Boolean).map(h => el('tr', {},
				el('td', {}, el('b', { text: h.sym })),
				el('td', { text: state.strategies?.[h.strategy]?.name ?? coinStrategyNames[h.strategy] ?? h.strategy ?? '' }),
				el('td', {}, el('span', { text: `${ price(h.entry) } → ${ price(h.mark) } ` }),
					...(Number.isFinite(h.pnlPct) ? [el('span', { class: tone(h.pnlPct), text: `(${ formatPercent(h.pnlPct) })` })] : [])),
				Number.isFinite(h.upl) ? el('td', { class: tone(h.upl), text: signed(h.upl) }) : el('td', { text: '–' }),
				el('td', { text: price(h.stop) }),
				el('td', { text: price(h.tp) }),
				el('td', { text: held(h.since) }),
				el('td', {}, el('span', {
					class: h.acct === 'live' ? 'connection-state connected' : 'connection-state',
					text: h.acct === 'live' ? '실계좌' : h.acct === 'demo' ? '모의' : '신호만',
				}))));
			rest.push(el('b', { text: `보유 (${ rows.length })` }), rows.length
				? el('div', { class: 'bt-table' }, el('table', {},
					el('thead', {}, el('tr', {}, ...['종목', '전략', '진입가 → 현재가', '손익 USDT', '손절가', '익절가', '보유일', '계좌'].map(text => el('th', { scope: 'col', text })))),
					el('tbody', {}, ...rows)))
				: el('p', { class: 'hint', text: '보유 없음' }));
		}
		if (Array.isArray(state.journal)) rest.push(...screenerJournal(state.journal, state.strategies));
		if (state.weeklyText) {
			rest.push(el('details', { class: 'screener-report' }, el('summary', { text: '주간 보고 보기' }), el('pre', { text: state.weeklyText })));
		}
		return { status, rest };
	}

	function screenerChecklist(state) {
		const checks = state.checks;
		if (!checks) return null;
		const steps = [['1. 텔레그램 연결', checks.telegram], ['2. 거래 키', checks.tradeKey],
			['3. 자동매매 스타일·배수', state.preset != null && state.exposure != null], ['4. 스크리너 켜기', checks.screener], ['5. 실계좌 켜기', checks.live]];
		const done = steps.filter(([, ok]) => ok).length;
		const list = el('details', { class: 'screener-checklist' },
			el('summary', { text: done === steps.length ? `처음 설정 완료 (${ done }/${ done })` : `처음 설정 ${ done }/${ steps.length }` }),
			el('ul', {}, ...steps.map(([label, ok]) => el('li', { class: ok ? 'done' : '', text: `${ label } — ${ ok ? '완료' : '아직' }` }))));
		list.open = done < steps.length;
		return list;
	}

	function screenerReports(stocks, coins) {
		return [['주식', stocks], ['코인', coins]].map(([label, result]) => {
			const text = typeof result === 'string' ? result : result?.report ?? result?.preview;
			const title = result?.preview ? `${ label } 미리보기` : label;
			return el('div', { class: 'screener-report' }, el('b', { text: title }),
				el('pre', { text: text || (result?.started ? '다음 마감부터 확인합니다.' : '보고서가 없습니다.') }));
		});
	}

	// 처리 도중 설정 창을 다시 열어도 저장·실행이 끝난 뒤의 상태를 읽는다.
	let screenerPending;
	function screenerSection() {
		const box = el('section', { class: 'sync screener' });
		box.hidden = true;

		const message = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite', style: 'white-space: pre-line' });
		const controls = el('fieldset', { 'aria-label': '스크리너 설정' });
		const account = el('div', { class: 'hint' });
		const results = el('div', {});
		const book = el('div', { class: 'screener-book' });
		const overview = el('div', { class: 'screener-overview' });
		const checklist = el('div', {});
		const settings = el('details', { class: 'screener-settings' }, el('summary', { text: '설정' }));
		const readFold = el('details', {}, el('summary', { text: '자세히' }));
		const ping = el('input', { type: 'url', placeholder: 'https://hc-ping.com/…', 'aria-label': 'PC 꺼짐 알림 주소', autocomplete: 'off', spellcheck: 'false' });
		const enabled = el('input', { type: 'checkbox' });
		const demo = el('input', { type: 'checkbox' });
		const modes = el('div', { class: 'screener-modes', role: 'group', 'aria-label': '자동매매 스타일' });
		const radios = [];
		const exposures = el('div', { class: 'screener-modes', role: 'group', 'aria-label': '노출 배수 (레버리지)' });
		const exposureRadios = [];
		const demoBadge = el('span', {});
		const readBadge = el('span', {});
		const keyLabels = ['API 키', '시크릿', '암호 (Passphrase)'];
		const keys = keyLabels.map(label => el('input', {
			type: 'password', placeholder: label, 'aria-label': `OKX ${ label }`, autocomplete: 'off', spellcheck: 'false',
		}));
		const button = (text, onclick, className = 'text-btn') => el('button', { class: className, text, onclick });
		const saveKeys = button('연결', () => save({ okx: { key: keys[0].value.trim(), secret: keys[1].value.trim(), passphrase: keys[2].value.trim() } }));
		const keyForm = el('div', { class: 'sync-row screener-keys' }, ...keys.map((input, i) => credentialField(keyLabels[i], input)), saveKeys);
		const hint = el('span', { class: 'hint' });
		const savedKey = el('div', { class: 'sync-row' }, hint, button('연결 끊기', () => save({ okx: null }), 'clear-btn'));
		const readKeys = keyLabels.map((label, i) => el('input', {
			type: i === 0 ? 'text' : 'password', placeholder: label, 'aria-label': `실계좌 ${ label }`, autocomplete: 'off', spellcheck: 'false',
		}));
		const readStatus = el('div', { class: 'hint', role: 'status', 'aria-live': 'polite' });
		const connect = button('연결', () => {
			const [key, secret, passphrase] = readKeys.map(input => input.value.trim());
			if (!key || !secret || !passphrase) {
				readStatus.textContent = '세 칸을 모두 넣으세요';
				return;
			}
			return changeReadAccount('POST', { key, secret, passphrase });
		});
		const readForm = el('div', { class: 'sync-row screener-keys' }, ...readKeys.map((input, i) => credentialField(keyLabels[i], input)), connect);
		const disconnect = button('연결 끊기', () => {
			if (confirm('실계좌 읽기 키를 지울까요?')) return changeReadAccount('DELETE');
		}, 'clear-btn');
		const refreshRead = button('새로고침', () => loadReadAccount());
		const tradeBadge = el('span', {});
		const tradeHint = el('span', { class: 'hint' });
		const tradeLimits = el('p', { class: 'hint' });
		const live = el('input', { type: 'checkbox', 'aria-label': '실계좌 자동매매' });
		const tradeKeys = keyLabels.map(label => el('input', {
			type: 'password', placeholder: label, 'aria-label': `실계좌 거래 ${ label }`, autocomplete: 'off', spellcheck: 'false',
		}));
		const tradeForm = el('div', { class: 'sync-row screener-keys' },
			...tradeKeys.map((input, i) => credentialField(keyLabels[i], input)), button('연결', () => {
				const [key, secret, passphrase] = tradeKeys.map(input => input.value.trim());
				if (!key || !secret || !passphrase) {
					message.textContent = '실계좌 거래 키 세 칸을 모두 넣으세요.';
					return;
				}
				return save({ okxTrade: { key, secret, passphrase } });
			}));
		const tradeSaved = el('div', { class: 'sync-row' }, tradeHint, button('연결 끊기', () => {
			if (confirm('실계좌 거래 키를 지우고 실계좌 자동매매를 끌까요?')) return save({ okxTrade: null });
		}, 'clear-btn'));
		const summary = el('p', { class: 'hint' });
		const stop = button('자동매매 멈춤', () => stopLive(false));
		const stopButtons = el('div', { class: 'sync-row' }, stop, button('멈추고 실계좌 포지션 정리', () => stopLive(true)));
		const previewHint = el('p', { class: 'hint', hidden: true });
		const breakerLine = el('p', { class: 'hint', hidden: true });
		const breakerAlert = el('div', { class: 'sync-row', role: 'alert', hidden: true },
			el('b', { class: 'down', text: '낙폭 한도에 닿아 새 진입을 멈췄습니다' }),
			button('다시 시작', () => {
				if (!confirm('낙폭 차단을 해제하고 새 진입을 다시 시작할까요?')) return;
				return action('차단 해제 중…', async () => {
					await screenerRequest('breaker/reset', {});
					await loadStatus();
					message.textContent = '';
				});
			}));
		let previewRequest = 0;
		let readRequest = 0;
		let state;

		function drawReadAccount(data) {
			showConnection(readBadge, data.connected);
			readForm.hidden = data.connected;
			disconnect.hidden = !data.connected;
			refreshRead.hidden = !data.connected;
			const line = text => el('p', { class: 'hint', text });
			if (!data.connected || data.error) {
				readStatus.replaceChildren();
				if (data.connected) readStatus.append(line(`지금 못 읽음: ${ data.error }`));
				return;
			}
			const amount = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
			const prefix = state ? `UID …${ data.uidTail } · 총` : '자산';
			readStatus.replaceChildren(line(`${ prefix } ${ amount(data.equity) } USDT · 주문 가능 ${ amount(data.available) } USDT`));
			if (state && data.ipBound === false) readStatus.append(line('IP 제한 없음 (권장: OKX에서 이 PC 공인 IP 등록)'));
			for (const p of data.positions ?? []) {
				if (state) {
					readStatus.append(line(`${ p.instId } · ${ p.pos }계약 · 평단 ${ p.avgPx } · 미실현 ${ p.upl } USDT · ${ p.lever }배`));
					continue;
				}
				const short = p.posSide === 'short' || (p.posSide !== 'long' && Number(p.pos) < 0);
				const price = p.markPx != null && p.markPx !== '' ? ' → 현재가 ' + p.markPx : '';
				const row = line(`${ p.instId } · ${ short ? '숏' : '롱' } · 평단 ${ p.avgPx }${ price } · `);
				row.append(el('span', { class: p.upl > 0 ? 'up' : p.upl < 0 ? 'down' : '', text: `손익 ${ p.upl } USDT` }), ` · ${ p.lever }배`);
				readStatus.append(row);
			}
			if (!data.positions?.length) readStatus.append(line(state ? '열린 포지션 없음' : '보유 포지션 없음'));
		}

		async function loadReadAccount() {
			const id = ++readRequest;
			if (state) showConnection(readBadge, state.okxRead?.connected);
			if (state?.okxRead?.connected === false) return drawReadAccount({ connected: false });
			readForm.hidden = true;
			if (state) disconnect.hidden = !state.okxRead?.connected;
			readStatus.textContent = '실계좌 조회 중…';
			try {
				const data = await screenerRequest('account');
				if (id === readRequest) drawReadAccount(data);
			}
			catch (error) {
				if (id === readRequest) {
					readStatus.textContent = error.message;
					readForm.hidden = state ? !!state.okxRead?.connected : !disconnect.hidden;
					if (!state && error.status === 404) {
						box.replaceChildren(el('p', { class: 'hint', text: '신호·자동매매는 스크리너를 지원하는 PC에서 사용할 수 있습니다.' }));
					}
				}
			}
		}

		function changeReadAccount(method, body) {
			return action('', async () => {
				// 연결 상태를 변경하기 전에 시작한 조회 결과는 무시한다.
				++readRequest;
				connect.disabled = true;
				readStatus.textContent = body ? 'OKX에 권한 확인 중…' : '연결 끊는 중…';
				try {
					const data = await screenerRequest('account', body, method);
					drawReadAccount(data);
					if (body) readKeys.forEach(input => { input.value = ''; });
				}
				catch (error) {
					readStatus.textContent = error.message;
				}
				finally {
					connect.disabled = false;
				}
			});
		}

		const percent = ratio => Number((ratio * 100).toFixed(2));

		async function loadPreview() {
			const id = ++previewRequest;
			previewHint.hidden = true;
			previewHint.textContent = '';
			if (!state?.okxTrade?.connected || state.exposure == null || state.preset == null) return '';
			const query = `exposure=${ encodeURIComponent(state.exposure) }&preset=${ encodeURIComponent(state.preset) }`;
			try {
				const data = await screenerRequest(`live/preview?${ query }`);
				if (id !== previewRequest || !data || data.error) return '';
				const parts = [];
				if (Number.isFinite(data.equity)) parts.push(`자산 약 ${ formatPrice(data.equity, 2) } USDT`);
				for (const [label, market] of [['주식', data.stock], ['코인', data.coin]]) {
					if (!Number.isFinite(market?.perEntry)) continue;
					const slots = Number.isFinite(market.slots) ? `(최대 ${ market.slots }칸)` : '';
					parts.push(`${ label } 1회 약 ${ formatPrice(market.perEntry, 2) } USDT${ slots }`);
				}
				const symbols = Array.isArray(data.tooSmall) && data.tooSmall.map(item => item?.sym).filter(Boolean);
				if (symbols.length) parts.push(`최소 수량 때문에 못 사는 종목: ${ symbols.join(', ') }`);
				previewHint.textContent = parts.join(' · ');
				previewHint.hidden = !parts.length;
				return previewHint.textContent;
			}
			catch {
				return '';
			}
		}

		function addModes(presets) {
			for (const [id, preset] of Object.entries(presets)) {
				const { size, max, coin } = preset;
				const slots = coin
					? `주식 진입 ${ percent(size) }%·최대 ${ max }개 / 코인 진입 ${ percent(coin.size) }%·최대 ${ coin.max }개`
					: `진입 ${ percent(size) }% · 최대 ${ max }개 (주식·코인 공용 자리)`;
				const exposure = Number.isFinite(preset.maxExposure) ? preset.maxExposure : size * max + (coin ? coin.size * coin.max : 0);
				const radio = el('input', { type: 'radio', name: 'screener-preset', value: id });
				radio.addEventListener('change', () => save({ preset: id }));
				radios.push(radio);
				const summary = coin ? `주식 ${ percent(size) }% · 코인 ${ percent(coin.size) }%` : `진입 ${ percent(size) }%`;
				const steps = coin?.ladder?.n;
				const ladder = steps >= 2 ? `불타기 ${ steps }단` : steps === 1 && '불타기';
				const annual = preset.note?.match(/연\s+[−-]?\d+(?:\.\d+)?%/)?.[0];
				const drawdown = preset.note?.match(/최대 낙폭\s+[−-]\d+(?:\.\d+)?%/)?.[0];
				const warning = id === 'aggressive' ? ' · 권하지 않음' : '';
				modes.append(el('div', { class: 'preset-card' },
					el('label', {}, radio, el('span', {}, el('b', { text: preset.name }),
						el('small', { class: warning ? 'down' : '', text: [summary, preset.vix && 'VIX 확대', preset.hedge && '하락장 숏', ladder, annual, drawdown].filter(Boolean).join(' · ') + warning }))),
					el('details', {}, el('summary', { text: '자세히' }),
						el('small', { text: `${ slots } · 최대 노출 ${ percent(exposure) }%` }),
						...(preset.note ? [el('small', { text: preset.note })] : []))));
			}
		}

		function addExposures(options) {
			for (const { value, name, note } of options) {
				const radio = el('input', { type: 'radio', name: 'screener-exposure', value });
				radio.addEventListener('change', () => save({ exposure: value }));
				exposureRadios.push(radio);
				exposures.append(el('div', { class: 'preset-card' },
					el('label', {}, radio, el('span', {}, el('b', { text: name }), el('small', { text: note })))));
			}
		}

		function drawSettings() {
			enabled.checked = state.enabled;
			radios.forEach(radio => { radio.checked = radio.value === state.preset; });
			exposureRadios.forEach(radio => { radio.checked = radio.value === String(state.exposure); });
			demo.checked = state.okx.connected && state.demoTrading;
			demo.disabled = !state.okx.connected;
			showConnection(demoBadge, state.okx.connected);
			hint.textContent = state.okx.hint;
			savedKey.hidden = !state.okx.connected;
			keyForm.hidden = state.okx.connected;

			const { connected, hint: keyHint } = state.okxTrade;
			const { maxEntry, dailyLoss } = state.liveLimits;
			showConnection(tradeBadge, connected);
			tradeForm.hidden = connected;
			tradeSaved.hidden = !connected;
			tradeHint.textContent = keyHint;
			live.disabled = !connected;
			live.checked = state.liveTrading;
			stop.hidden = !state.liveTrading;
			const count = state.livePositions ?? 0;
			stopButtons.hidden = !state.liveTrading && count === 0;
			const trading = connected ? `실계좌 자동매매 ${ state.liveTrading ? '켜짐' : '꺼짐' }` : '거래 키 없음';
			const last = state.lastRun == null ? '아직 없음' : new Date(state.lastRun).toLocaleString('ko-KR', {
				timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
			});
			summary.textContent = `${ trading } · 실계좌 포지션 ${ count }개 · 마지막 확인 ${ last }`;
			const breaker = state.breaker;
			breakerLine.hidden = !Number.isFinite(breaker?.drawdown) || !Number.isFinite(breaker?.limit);
			breakerLine.textContent = breakerLine.hidden ? '' :
				`${ Number.isFinite(breaker.equity) ? `자산 ${ formatPrice(breaker.equity, 2) } USDT · ` : '' }고점 대비 −${ percent(Math.abs(breaker.drawdown)) }% (한도 −${ percent(Math.abs(breaker.limit)) }%)`;
			breakerAlert.hidden = !breaker?.tripped;
			tradeLimits.textContent = `켜면 새 신호부터 모의 대신 실계좌로, 자동매매 스타일의 비중 그대로 주문합니다. 안전장치: 1회 최대 자산의 ${ percent(maxEntry) }%, 하루 확정 손실이 자산의 ${ percent(dailyLoss) }%면 그날 새 진입을 멈춥니다.`;
		}

		async function loadAccount() {
			account.replaceChildren();
			if (!state.okx.connected) return;
			// 늦게 도착한 이전 계좌 응답은 이미 분리한 표시 칸만 갱신한다.
			const line = el('p', { class: 'hint', text: '모의 계좌 자산 조회 중…' });
			account.append(line);
			try {
				const { equity } = await screenerRequest('demo');
				line.textContent = `모의 계좌 자산 ${ formatPrice(equity, 2) } USDT`;
			}
			catch (error) {
				line.textContent = error.message;
			}
		}

		function showState(next) {
			state = next;
			box.hidden = !state;
			if (!state) return;
			if (!radios.length) addModes(state.presets);
			if (!exposureRadios.length) addExposures(state.exposures);
			drawSettings();
			const { status, rest } = screenerOverview(state);
			// 자동 갱신 때 펼쳐 둔 전체 내역·주간 보고가 도로 접히지 않게 한다.
			const open = [...overview.children].filter(node => node.open).map(node => node.className);
			for (const node of rest) if (node.className && open.includes(node.className)) node.open = true;
			overview.replaceChildren(...status, breakerLine, breakerAlert, ...rest);
			const list = screenerChecklist(state);
			checklist.replaceChildren(...(list ? [list] : []));
			book.replaceChildren(...screenerBook(state));
		}

		async function loadStatus() {
			const status = await screenerRequest('status');
			if (!status) {
				state = null;
				for (const input of readKeys) input.type = 'password';
				controls.setAttribute('aria-label', '실계좌 현황 (읽기 전용)');
				refreshRead.hidden = true;
				disconnect.hidden = true;
				controls.replaceChildren(el('section', { class: 'okx-card' }, serviceHeading('실계좌 현황 (읽기 전용)', readBadge),
					readForm, readStatus, el('div', { class: 'sync-row' }, refreshRead, disconnect)));
				box.replaceChildren(controls);
				box.hidden = false;
				return loadReadAccount();
			}
			showState(status);
			// 처음 설정을 마친 뒤에는 현황이 먼저 보이게 설정을 접어 둔다.
			settings.open = checklist.children[0]?.open ?? true;
			// 거래 키가 있으면 현황이 같은 계좌를 보여 주므로 읽기 전용 카드는 접어 둔다.
			readFold.open = !status.okxTrade?.connected;
			ping.value = status.healthcheckUrl ?? '';
			loadPreview();
			loadAccount();
			loadReadAccount();
		}

		async function action(progress, work) {
			if (screenerPending) return;
			controls.disabled = true;
			message.textContent = progress;
			try {
				screenerPending = work();
				await screenerPending;
			}
			catch (error) {
				if (state) drawSettings();
				message.textContent = error.message;
			}
			finally {
				screenerPending = null;
				controls.disabled = false;
			}
		}

		function save(body) {
			return action('저장 중…', async () => {
				const refresh = 'exposure' in body || 'preset' in body || 'okxTrade' in body;
				if (refresh) {
					++previewRequest;
					previewHint.hidden = true;
				}
				try {
					showState(await screenerRequest('config', body));
				}
				finally {
					if (refresh) loadPreview();
				}
				if ('okx' in body) {
					keys.forEach(input => { input.value = ''; });
					loadAccount();
				}
				if (body.okxTrade) tradeKeys.forEach(input => { input.value = ''; });
				if ('healthcheckUrl' in body) ping.value = state.healthcheckUrl ?? '';
				message.textContent = '저장했습니다.';
			});
		}

		function stopLive(closeAll) {
			if (closeAll && !confirm(state.liveTrading
				? '자동매매를 멈추고 앱이 실계좌로 연 포지션을 시장가로 정리할까요?'
				: `실계좌에 남은 앱 포지션 ${ state.livePositions }개를 시장가로 정리할까요?`)) return;
			return action('실계좌 자동매매 멈추는 중…', async () => {
				const next = await screenerRequest('live/stop', { closeAll });
				showState(next);
				message.textContent = next.lines?.join('\n') || '실계좌 자동매매를 멈췄습니다.';
			});
		}

		live.addEventListener('change', async () => {
			if (!live.checked) return save({ liveTrading: false });
			const preview = loadPreview();
			const id = previewRequest;
			const amount = await preview;
			if (id !== previewRequest || !live.checked || box.isConnected === false || controls.disabled) {
				live.checked = state.liveTrading;
				return;
			}
			const { maxEntry, dailyLoss } = state.liveLimits;
			const silent = state.checks?.telegram === false ? '\n⚠ 알림이 연결돼 있지 않아 체결·경고를 못 받습니다.' : '';
			if (!confirm(`OKX 실계좌로 실제 주문을 넣습니다.\n자동매매 스타일 비중 그대로 주문하고, 1회 최대 자산의 ${ percent(maxEntry) }%, 하루 확정 손실이 자산의 ${ percent(dailyLoss) }%면 그날 새 진입을 멈춥니다.${ amount ? `\n${ amount }` : '' }${ silent }\n켤까요?`)) {
				live.checked = false;
				return;
			}
			return save({ liveTrading: live.checked });
		});

		const run = button('지금 확인(미리보기)', () => action('주식·코인 미리보기 중…', async () => {
			const { stocks, coins } = await screenerRequest('run', {});
			results.replaceChildren(...screenerReports(stocks, coins));
			message.textContent = '미리보기(주문 없음)';
		}));
		enabled.addEventListener('change', () => save({ enabled: enabled.checked }));
		demo.addEventListener('change', () => save({ demoTrading: demo.checked }));
		controls.append(field('스크리너 켜기', enabled), el('b', { text: '자동매매 스타일' }), modes,
			el('b', { text: '노출 배수 (레버리지)' }), exposures, previewHint,
			el('p', { class: 'hint', text: '자리가 다 찼을 때 자산 대비 총 노출입니다. 낮추면 진입 비중이 같은 비율로 줄고, 거래소 레버리지(격리)는 이 배수에 맞춰 정해집니다. 모의·실계좌 모두에 적용됩니다.' }),
			el('b', { text: 'OKX 키' }),
			el('section', { class: 'okx-card' }, serviceHeading('모의투자 키 (자동매매 연습용)', demoBadge),
				el('p', { class: 'hint', text: '연습 주문에 씁니다' }),
				keyForm, savedKey, field('모의 자동매매', demo), account,
				el('p', { class: 'hint', text: '코인은 ICT 롱(20종)과 ㄴ자(8종)만 자동매매하고, 과매도·꼬리·ICT 숏은 참고 알림만 보냅니다.' })),
			el('section', { class: 'okx-card' }, serviceHeading('실계좌 · 읽기 전용 (알림에 금액 표시용)', readBadge),
				readFold),
			el('section', { class: 'okx-card' }, serviceHeading('실계좌 자동매매 (거래 키)', tradeBadge),
				el('p', { class: 'hint', text: '실계좌 자동매매에 씁니다. OKX에서 읽기·거래 권한만 체크하세요. 출금 권한이 있는 키는 거절됩니다.' }),
				tradeForm, tradeSaved, field('실계좌 자동매매', live), stopButtons, tradeLimits,
				el('p', { class: 'hint', text: '이미 연 포지션의 손절·청산은 그 포지션을 연 계좌에서 계속합니다.' })),
			el('b', { text: 'PC 꺼짐 알림 (선택)' }),
			el('p', { class: 'hint', text: 'healthchecks.io에서 받은 무료 핑 주소를 넣으면, 이 PC가 꺼지거나 앱이 멈춰 신호가 끊겼을 때 그 서비스가 메일 등으로 알려 줍니다.' }),
			el('div', { class: 'sync-row' }, ping, button('저장', () => {
				const url = ping.value.trim();
				if (url && !url.startsWith('https://')) {
					message.textContent = 'PC 꺼짐 알림 주소는 https:// 로 시작해야 합니다.';
					return;
				}
				return save({ healthcheckUrl: url || null });
			})),
			el('div', { class: 'sync-row' }, run));
		readFold.append(el('p', { class: 'hint', text: '알림에 금액을 표시하는 데 씁니다' }),
			readForm, readStatus, el('div', { class: 'sync-row' }, disconnect));
		settings.append(el('p', { class: 'hint', text: '이 PC에서 ChartDesk가 켜져 있는 동안 미국장 마감 5분 뒤와 코인 4시간봉 마감마다 신호를 확인하고, 1분마다 코인 가격을 감시해 텔레그램·디스코드·윈도우로 알립니다. 실계좌 자동매매를 켜면 OKX 실계좌로 주문합니다(출금 권한 없는 키만). 스크리너를 켜 두면 Windows 로그인 때 트레이로 자동 시작합니다.' }),
			controls);
		box.append(el('p', { class: 'title', text: '주식·코인 스크리너' }), summary, overview, checklist, settings, message, results, book);
		Promise.resolve(screenerPending).catch(() => {}).then(loadStatus).catch(error => {
			box.hidden = false;
			controls.hidden = true;
			message.textContent = error.message;
		});
		// 창이 열려 있는 동안 현황을 1분마다 다시 읽는다. 창이 닫히면 멈춘다.
		const timer = setInterval(() => {
			if (box.isConnected === false) return clearInterval(timer);
			if (!state || screenerPending) return;
			screenerRequest('status').then(next => {
				if (next && !screenerPending && box.isConnected !== false) showState(next);
			}).catch(() => {});
		}, 60000);
		return box;
	}

	return { screenerRequest, screenerSection };
};
