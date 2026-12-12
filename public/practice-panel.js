// 한 탭에서 거래소별로 장부만 보관한다. 화면, 요청, 미리보기는 mount 수명에 한정한다.
window.ChartDeskPracticePanel = (() => {
	'use strict';

	const books = new Map();
	const maxAge = 60000;
	const number = value => value == null ? '—' : value.toLocaleString('ko-KR', { maximumSignificantDigits: 12 });
	const clock = ms => new Date(ms).toLocaleTimeString('ko-KR', { hour12: false });
	const positive = value => Number.isFinite(value) && value > 0;
	let unmount;

	function mount({ element, el, exchange, label, signal }) {
		if (signal.aborted) return;
		unmount?.();
		const quotes = window.ChartDeskPracticeQuotes;
		const engine = window.ChartDeskPracticeEngine;
		const root = el('section', { class: 'practice-panel', 'aria-label': '키 없이 주문 연습' });
		const heading = el('h3', { text: label + ' · BTC 주문 연습', tabindex: '-1' });
		const hint = text => el('p', { class: 'practice-hint', text });
		const body = el('div', { class: 'practice-body' });
		root.append(heading, hint('실계좌와 분리된 가상 장부입니다. 주문은 전송되지 않으며 새로고침하면 내역이 사라집니다.'), body);
		element.replaceChildren(root);
		if (!engine || !quotes) {
			body.append(el('p', { role: 'alert', text: '연습 기능을 불러오지 못했습니다. 계좌 화면에서 다시 열어 주세요.' }));
			heading.focus();
			return;
		}
		const currency = quotes.currency(exchange);
		const money = value => number(value) + ' ' + currency;
		const grid = (...items) => el('div', { class: 'practice-grid' }, ...items);
		const field = (text, input) => el('label', { text }, input);
		const section = (title, ...items) => el('details', {}, el('summary', { text: title }), ...items);
		const metrics = entries => el('dl', { class: 'practice-metrics' },
			...entries.map(([text, value]) => el('div', {}, el('dt', { text }), el('dd', { text: value }))));
		function select(name, options, value = options[0][0]) {
			const node = el('select', { name, autocomplete: 'off' },
				...options.map(([value, text]) => el('option', { value, text })));
			node.value = value;
			return node;
		}
		const input = (name, value, attrs = {}) => el('input', {
			type: 'number', name, value, step: 'any', min: 0, inputmode: 'decimal', autocomplete: 'off', ...attrs,
		});
		function read(node, title, min = 0, max = Infinity, inclusive = false) {
			const value = node.valueAsNumber ?? Number(node.value);
			if (!node.value.trim() || !Number.isFinite(value) || (inclusive ? value < min : value <= min)
				|| value > max || node.validity?.stepMismatch) {
				node.closest?.('details')?.setAttribute('open', '');
				node.focus();
				throw new Error(title + ' 값을 확인하세요.');
			}
			return value;
		}

		let book = books.get(exchange);
		let disposed = false;
		let request, expiry, dismiss;
		let generation = 0;
		function button(text, action, className = '') {
			const version = generation;
			return el('button', { type: 'button', text, class: className, onclick: () => {
				if (!disposed && version === generation) return action();
			} });
		}
		function stopRequest() {
			clearTimeout(expiry);
			if (!request) return;
			clearTimeout(request.timer);
			const old = request;
			request = null;
			old.controller.abort();
		}
		unmount = function cleanup() {
			disposed = true;
			stopRequest();
			signal.removeEventListener('abort', cleanup);
			unmount = null;
		};
		signal.addEventListener('abort', unmount, { once: true });
		root.addEventListener('keydown', event => {
			if (event.key === 'Escape' && dismiss) {
				event.preventDefault();
				event.stopPropagation();
				dismiss();
			}
		});

		function setup(previous) {
			generation++;
			const config = previous?.config;
			const modes = [['public', '공개 시세'], ['manual', '직접 입력']];
			const markets = [['spot', '현물']];
			if (quotes.hasFutures(exchange)) markets.push(['futures', 'USDT 선물']);
			const mode = select('mode', modes, previous?.mode);
			const market = select('market', markets, previous?.market);
			const note = hint('');
			const error = el('p', { role: 'alert' });
			const definitions = [
				['seed', '가상 자금 (' + currency + ')', currency === 'KRW' ? 10000000 : 10000],
				['fee', '수수료 (%)', 0.05],
				['leverage', '선물 배율 (배)', 2],
				['stop', '손절 (%)', 0],
				['target', '익절 (%)', 0],
				['sizePct', '회당 증거금 한도 (%)', 25],
				['dailyLossPct', '일일 손실 한도 (%)', 3],
				['drawdownPct', '최대 낙폭 한도 (%)', 10],
			];
			const fields = {};
			const settings = section('상세 설정', grid(...definitions.map(([key, title, fallback]) => {
				const control = input(key, config?.[key] ?? fallback,
					key === 'leverage' ? { min: 1, step: 1, inputmode: 'numeric' } : {});
				fields[key] = { title, control, row: field(title, control) };
				return fields[key].row;
			})), hint('손절·익절은 0이면 사용하지 않습니다. 회당 한도는 평가금 기준입니다.'));
			const start = button('', () => {
				try {
					const futures = market.value === 'futures';
					const options = { futures };
					for (const [key, { title, control }] of Object.entries(fields)) {
						if (key === 'leverage' && !futures) options[key] = 1;
						else if (key === 'leverage') {
							options[key] = read(control, title);
							if (!Number.isSafeInteger(options[key])) throw new Error('선물 배율은 양의 정수로 입력하세요.');
						} else options[key] = read(control, title, 0, key === 'sizePct' ? 100 : Infinity,
							['fee', 'stop', 'target'].includes(key));
					}
					const session = engine.create(options);
					book = { session, config: options, mode: mode.value, market: market.value, receivedAt: null, error: '' };
					books.set(exchange, book);
					trade(true);
				} catch (err) {
					settings.open = true;
					error.textContent = err.message;
				}
			}, 'primary');
			function describe() {
				fields.leverage.row.hidden = market.value !== 'futures';
				const manual = mode.value === 'manual';
				note.textContent = manual ? '인터넷 연결 없이 입력한 가격으로만 연습합니다.'
					: '시작과 갱신 때만 시세를 조회합니다. 60초가 지나면 갱신해야 주문할 수 있습니다.';
				start.textContent = manual ? '직접 입력으로 시작' : '공개 시세로 시작';
			}
			mode.addEventListener('change', describe);
			market.addEventListener('change', describe);
			describe();
			body.replaceChildren(grid(field('시세 방식', mode), field('시장', market)), note, settings, error, start);
			heading.focus();
		}

		function trade(starting) {
			generation++;
			const { session, config, market } = book;
			const manual = book.mode === 'manual';
			const direction = side => config.futures ? (side === 1 ? '롱' : '숏') : (side === 1 ? '매수' : '매도');
			const title = (config.futures ? 'USDT 선물 ' + config.leverage + '배' : '현물') +
				' · ' + (manual ? '직접 입력' : '공개 시세');
			const price = el('strong', { class: 'practice-price' });
			const quoteStatus = el('p', { role: 'status', tabindex: '-1' });
			const manualPrice = input('price', manual ? session.snapshot().price ?? '' : '',
				{ placeholder: currency === 'KRW' ? '예시 100000000' : '예시 70000' });
			const update = button(manual ? '가격 적용' : '시세 갱신', manual ? applyPrice : () => {
				quoteStatus.focus();
				return refresh();
			});
			const summary = el('div');
			const holding = el('div', { class: 'practice-stack' });
			const pending = el('div', { class: 'practice-stack' });
			const log = el('ol');
			const history = section('거래 내역', log);
			const settings = section('장부 설정 · 초기화', metrics([
				['가상 자금', money(config.seed)], ['수수료', config.fee + '%'],
				['손절 / 익절', config.stop + '% / ' + config.target + '%'],
				['회당 증거금 한도', config.sizePct + '%'],
				['일일 손실 한도', config.dailyLossPct + '%'], ['최대 낙폭 한도', config.drawdownPct + '%'],
			]));
			const reset = button('방식·시장 변경 또는 초기화', confirmReset);
			const resetBox = el('div');
			settings.append(reset, resetBox);
			const side = select('side', [['1', direction(1)], ['-1', direction(-1)]]);
			const type = select('type', [['market', '시장가'], ['limit', '지정가']]);
			const pct = input('pct', Math.min(10, config.sizePct), { max: 100 });
			const limit = input('limit', '');
			const limitRow = field('지정가 (' + currency + ')', limit);
			const sizing = hint('');
			const preview = button('주문 미리보기', () => review(null, preview), 'primary');
			const reviewBox = el('div');
			const notice = el('p', { role: 'status', tabindex: '-1' });
			let state, ticket;
			let editingPrice = false;

			function usable() {
				if (request || book.error || !positive(state.price)) return false;
				if (manual) return !editingPrice && Number(manualPrice.value) === state.price;
				const age = Date.now() - book.receivedAt;
				return book.receivedAt !== null && age >= 0 && age <= maxAge;
			}
			function invalidate() {
				ticket = null;
				dismiss = null;
				reviewBox.replaceChildren();
				resetBox.replaceChildren();
				reset.hidden = false;
				notice.textContent = '';
			}
			function message(text, failed = false) {
				notice.className = failed ? 'practice-warning' : '';
				notice.textContent = text;
				notice.focus();
			}
			function confirmReset() {
				invalidate();
				reset.hidden = true;
				const back = button('장부 유지', () => { invalidate(); reset.focus(); });
				const cancelReset = dismiss = () => back.click();
				const confirm = button('초기화 확정', () => {
					if (dismiss !== cancelReset) return;
					stopRequest();
					invalidate();
					books.delete(exchange);
					const previous = { mode: book.mode, config, market };
					book = null;
					setup(previous);
				}, 'practice-warning');
				resetBox.replaceChildren(el('p', { text: label + '의 보유 수량, 대기 주문과 내역을 모두 지우고 다시 설정할까요?' }),
					grid(back, confirm));
				back.focus();
			}
			function describeOrder() {
				const reduce = state.position && state.position.side !== Number(side.value);
				limitRow.hidden = type.value !== 'limit';
				sizing.textContent = reduce ? '보유 수량 기준 · 최대 100%까지 정리합니다.'
					: '평가금 대비 요청 증거금 비율입니다(최대 ' + config.sizePct +
						'%). 가용 잔고와 수수료에 따라 적용 수량이 줄 수 있습니다.';
				preview.disabled = !usable() || (!reduce && (state.limits.blocked || (!config.futures && side.value === '-1')));
				if (!config.futures && side.value === '-1' && !reduce) sizing.textContent = '보유한 BTC가 있어야 매도할 수 있습니다.';
			}
			function render() {
				state = session.snapshot();
				const { limits, position, orders } = state;
				price.textContent = state.price == null ? '가격 미정' : money(state.price);
				update.disabled = Boolean(request);
				const time = book.receivedAt == null ? '' : clock(book.receivedAt) + ' · ';
				quoteStatus.textContent = request ? '시세 조회 중…' : editingPrice ? '변경한 가격을 적용한 뒤 주문하세요.' : book.error ||
					(manual ? (state.price == null ? '예시 대신 연습할 가격을 입력하세요.' : time + '직접 입력한 가상 가격입니다.')
						: time + (usable() ? '조회한 가격에서만 체결됩니다.' : '시세를 갱신해 주세요.'));
				quoteStatus.className = !request && !usable() && (!manual || book.error) ? 'practice-warning' : 'practice-hint';
				summary.replaceChildren(metrics([
					['평가금', money(state.equity)], ['주문 가능', money(state.available)],
					['미실현 손익', money(state.unrealized)],
					['일일 손실 / 낙폭', number(limits.dailyLossPct) + '% / ' + number(limits.drawdownPct) + '%'],
				]));
				if (limits.blocked) summary.append(el('p', { class: 'practice-warning', text: '신규 진입 제한 · ' + limits.reason }));
				holding.replaceChildren();
				if (position) {
					const close = (text, fraction) => {
						const node = button(text, () => review(fraction, node));
						node.disabled = !usable();
						return node;
					};
					holding.append(el('strong', { text: (config.futures ? direction(position.side) : '보유') +
						' ' + number(position.qty) + ' BTC' }), hint('평균 ' + money(position.entry) + ' · 손절 ' +
						number(position.stopPrice) + ' · 익절 ' + number(position.targetPrice)),
						grid(close('50% 정리', 0.5), close('전체 정리', 1)));
				}
				pending.replaceChildren();
				if (orders.length) pending.append(el('strong', { text: '대기 지정가 · ' + orders.length + '건' }));
				for (const order of orders) {
					const text = direction(order.side) + (order.reduce ? ' 정리' : '') + ' ' + number(order.qty) + ' BTC · ' + money(order.price);
					const cancel = button('대기 취소', () => execute(() => session.cancel(order.id), '대기 주문을 취소했습니다.'));
					cancel.setAttribute('aria-label', text + ' 대기 취소');
					pending.append(el('div', { class: 'practice-row' }, el('span', { text }), cancel));
				}
				log.replaceChildren(...state.history.map(item => el('li', { text: clock(item.time) + ' · ' + item.text })));
				if (!state.history.length) log.append(el('li', { text: '아직 거래 내역이 없습니다.' }));
				describeOrder();
			}

			function execute(command, success) {
				invalidate();
				try {
					command();
					render();
					message(success);
				} catch (err) {
					render();
					message(err.message, true);
				}
			}
			function orderInput() {
				return { side: Number(side.value), pct: read(pct, '비율', 0, 100),
					limit: type.value === 'limit' ? read(limit, '지정가') : null };
			}
			function review(fraction, opener) {
				invalidate();
				if (!usable()) return render();
				try {
					const order = fraction ? { side: -state.position.side, pct: fraction * 100, limit: null } : orderInput();
					const reduce = state.position && state.position.side !== order.side;
					if (!reduce && order.pct > config.sizePct) throw new Error('회당 증거금 한도 ' + config.sizePct + '%를 초과했습니다.');
					const plan = session.preview(order);
					const amount = plan.qty * plan.price;
					const current = ticket = { order, fraction };
					const back = button('수정', () => { invalidate(); opener.focus(); });
					dismiss = () => back.click();
					const confirm = button(fraction ? '정리 확정' : '주문 확정', () => {
						if (ticket !== current) return;
						invalidate();
						if (!usable()) return render();
						if (!fraction) {
							let latest;
							try { latest = orderInput(); } catch (err) { return message(err.message, true); }
							if (latest.side !== order.side || latest.pct !== order.pct || latest.limit !== order.limit)
								return message('주문 조건이 달라졌습니다. 다시 미리보기를 확인하세요.', true);
						}
						execute(() => fraction ? session.close(fraction) : session.place(order),
							plan.immediate ? '가상 주문을 체결했습니다.' : '지정가 주문을 접수했습니다.');
					}, 'primary');
					reviewBox.replaceChildren(el('div', { class: 'practice-review' },
						el('strong', { text: direction(order.side) + (plan.reduce ? ' · 보유 수량 정리 요청 ' : ' · 평가금 대비 요청 ') + order.pct +
							'% · ' + (order.limit == null ? '시장가' : '지정가 ' + number(order.limit)) +
							(plan.immediate ? ' · 즉시 체결' : ' · 대기') }),
						metrics([['적용 수량', number(plan.qty) + ' BTC'], ['예상 가격', money(plan.price)],
							['거래 금액', money(amount)], ...(!plan.reduce ? [['적용 증거금', money(amount / config.leverage)]] : []),
							['예상 수수료', money(plan.fee)], ['예약 금액', money(plan.reserve)]]), grid(back, confirm)));
					back.focus();
				} catch (err) {
					message(err.message, true);
				}
			}

			function applyPrice() {
				if (disposed || session !== book?.session) return;
				invalidate();
				editingPrice = false;
				try {
					const value = read(manualPrice, '연습 가격');
					const now = Date.now();
					session.tick(value, now);
					book.receivedAt = now;
					book.error = '';
					render();
				} catch (err) {
					book.error = err.message;
					render();
					manualPrice.focus();
				}
			}
			function scheduleExpiry() {
				clearTimeout(expiry);
				if (manual || !usable()) return;
				expiry = setTimeout(() => {
					if (disposed || session !== book?.session) return;
					if (usable()) return scheduleExpiry();
					const reviewing = Boolean(ticket);
					if (reviewing) invalidate();
					render();
					if (reviewing) update.focus();
				}, maxAge + 1 - (Date.now() - book.receivedAt));
			}
			async function refresh() {
				if (request) return;
				invalidate();
				clearTimeout(expiry);
				book.error = '시세를 다시 갱신해 주세요.';
				const current = request = { controller: new AbortController() };
				render();
				current.timer = setTimeout(() => {
					if (request !== current) return;
					stopRequest();
					book.error = '조회 시간이 초과되었습니다. 시세를 다시 갱신하세요.';
					render();
				}, 15000);
				try {
					const quote = await quotes.fetchQuote(exchange, market, current.controller.signal);
					if (request !== current) return;
					const now = Date.now();
					if (quote?.exchange !== exchange || quote.market !== market || quote.currency !== currency
						|| !positive(quote.price) || !Number.isSafeInteger(quote.receivedAt)
						|| quote.receivedAt > now || now - quote.receivedAt > maxAge)
						throw new Error('시세 정보가 올바르지 않습니다. 다시 갱신하세요.');
					session.tick(quote.price, now);
					book.receivedAt = quote.receivedAt;
					book.error = '';
				} catch (err) {
					if (request === current) book.error = err?.message || '시세 조회에 실패했습니다. 다시 갱신하세요.';
				} finally {
					if (request === current) {
						clearTimeout(current.timer);
						request = null;
						render();
						scheduleExpiry();
					}
				}
			}
			for (const control of [side, type, limit, pct]) {
				const changed = () => { invalidate(); describeOrder(); };
				control.addEventListener('input', changed);
				control.addEventListener('change', changed);
			}
			function editPrice() {
				if (disposed || session !== book?.session) return;
				invalidate();
				editingPrice = true;
				render();
			}
			manualPrice.addEventListener('input', editPrice);
			manualPrice.addEventListener('change', () => {
				if (!editingPrice && Number(manualPrice.value) !== state.price) editPrice();
			});
			manualPrice.addEventListener('keydown', event => {
				if (event.key === 'Enter' && !event.isComposing && !event.repeat) {
					event.preventDefault();
					applyPrice();
				}
			});
			const quote = el('div', { class: 'practice-quote' }, hint(title), price, quoteStatus,
				manual ? grid(field('연습 가격 (' + currency + ')', manualPrice), update) : update);
			body.replaceChildren(quote, summary, holding, pending,
				grid(field('방향', side), field('주문 유형', type), field('요청 비율 (%)', pct), limitRow),
				sizing, preview, reviewBox, notice, history, settings);
			render();
			heading.focus();
			if (starting && manual) manualPrice.focus();
			if (starting && !manual) refresh();
			else scheduleExpiry();
		}

		if (book) trade(false);
		else setup();
	}

	return { mount };
})();
