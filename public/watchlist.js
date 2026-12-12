// 관심목록의 화면과 검색 별표. 저장 형식과 이전 처리는 앱의 상태 로더에서 관리한다.
'use strict';
window.ChartDeskWatchlist = ({
	state, save, newWatchlist, WATCH_COLUMNS, WATCH_FLAGS,
	$, el, icon, field, checkInput, openPopover, closePopover, openPresetDialog, openSymbolPicker,
	symbolTitle, symbolInfo, logo, formatPrice, formatPercent, showSymbol, prices, syncQuotes, requestFrame,
}) => {
	const currentWatchlist = () => state.watchlists.find(list => list.id === state.activeWatchlist);

	function activateWatchlist(list) {
		state.activeWatchlist = list.id;
		save();
		renderWatchlist();
		syncQuotes();
	}

	function toggleWatch(symbol) {
		const list = currentWatchlist();
		if (list.symbols.includes(symbol)) {
			list.symbols = list.symbols.filter(id => id !== symbol);
			delete list.flags[symbol];
		}
		else list.symbols.push(symbol);
		activateWatchlist(list);
	}

	function watchStar(symbol, remember) {
		const list = currentWatchlist();
		const label = `관심종목에 추가 / 제거 · ${ list.name }`;
		const star = el('button', {
			class: `star${ list.symbols.includes(symbol) ? ' on' : '' }`,
			title: label, 'aria-label': label, 'aria-pressed': list.symbols.includes(symbol),
			onclick: (event) => {
				event.stopPropagation();
				remember();
				toggleWatch(symbol);
				const selected = list.symbols.includes(symbol);
				star.classList.toggle('on', selected);
				star.setAttribute('aria-pressed', selected);
			},
		}, icon('star'));
		return star;
	}

	$('wl-add').append(icon('plus'));
	$('wl-add').addEventListener('click', () => {
		openSymbolPicker($('wl-add'), (symbol) => {
			if (!currentWatchlist().symbols.includes(symbol)) toggleWatch(symbol);
			showSymbol(symbol);
		});
	});

	const watchRows = new Map();
	let watchFrame = 0;
	const visible = new Set();
	const rowSymbols = new WeakMap();
	let observer;

	// 목록 자체와 바깥 패널의 스크롤, 접기, 재정렬을 모두 반영한다.
	currentWatchlist.observeVisible = notify => {
		if (typeof IntersectionObserver === 'undefined') return null;
		observer = new IntersectionObserver(entries => {
			let changed = false;
			for (const { target, isIntersecting } of entries) {
				const symbol = rowSymbols.get(target);
				if (watchRows.get(symbol)?.node !== target || visible.has(symbol) === isIntersecting) continue;
				if (isIntersecting) visible.add(symbol);
				else visible.delete(symbol);
				changed = true;
			}
			if (changed) notify();
		});
		for (const { node } of watchRows.values()) observer.observe(node);
		return visible;
	};

	$('wl-select').addEventListener('change', event => {
		const list = state.watchlists.find(item => item.id === event.target.value);
		if (!list) return;
		// 키보드로 목록을 전환할 때도 이전 목록의 깃발·검색 메뉴를 닫는다.
		closePopover();
		activateWatchlist(list);
	});
	$('wl-menu').append(icon('more'));
	$('wl-menu').addEventListener('click', () => {
		const list = currentWatchlist();
		const action = (text, run) => el('button', { class: 'option', text, onclick: () => {
			closePopover();
			run();
		} });
		const create = action('새 목록 만들기', () => openPresetDialog('새 관심목록', '만들기', name => {
			const next = newWatchlist(name);
			state.watchlists.push(next);
			activateWatchlist(next);
		}, { items: state.watchlists }));
		const rename = action('이름 바꾸기', () => openPresetDialog('관심목록 이름 바꾸기', '변경', name => {
			list.name = name;
			save();
			renderWatchlist();
		}, { items: state.watchlists, current: list }));
		const remove = action('목록 삭제', () => openPresetDialog('관심목록 삭제', '삭제', () => {
			const index = state.watchlists.indexOf(list);
			state.watchlists.splice(index, 1);
			activateWatchlist(state.watchlists[index] ?? state.watchlists[index - 1]);
		}, { message: `‘${ list.name }’ 목록과 여기에 담긴 종목 ${ list.symbols.length }개를 삭제할까요? 다른 목록은 유지됩니다.` }));
		remove.disabled = state.watchlists.length === 1;
		if (remove.disabled) remove.title = '목록이 하나 이상 필요합니다.';
		const columns = Object.entries(WATCH_COLUMNS).map(([key, label]) =>
			field(label, checkInput(list.columns.includes(key), show => {
				if (show) list.columns.push(key);
				else list.columns = list.columns.filter(column => column !== key);
				if (!show && list.sort?.key === key) list.sort = null;
				save();
				renderWatchlist();
			})));
		openPopover($('wl-menu'), el('p', { class: 'title', text: '관심목록 관리' }), create, rename, remove,
			el('p', { class: 'title', text: '열 선택' }), ...columns,
			el('p', { class: 'hint', text: '열 제목을 누르면 오름차순, 내림차순, 추가한 순서로 바뀝니다.' }));
	});

	function watchFlag(list, symbol) {
		const color = list.flags[symbol];
		const title = `${ symbolTitle(symbol) } 깃발 · ${ WATCH_FLAGS[color] ?? '없음' }`;
		const button = el('button', {
			class: 'wl-flag', 'data-flag': color ?? '', title, 'aria-label': title, text: color ? '⚑' : '⚐',
			onclick: event => {
				event.stopPropagation();
				const options = Object.entries({ ...WATCH_FLAGS, '': '깃발 해제' }).map(([key, label]) =>
					el('button', { class: 'option', 'aria-pressed': key === (color ?? ''), onclick: () => {
						closePopover();
						if (key) list.flags[symbol] = key;
						else delete list.flags[symbol];
						save();
						renderWatchlist();
						watchRows.get(symbol).flag.focus();
					} }, el('span', { class: 'wl-flag', 'data-flag': key, text: key ? '⚑' : '⚐' }), label));
				openPopover(button, el('p', { class: 'title', text: '색 깃발' }), ...options);
			},
		});
		return button;
	}

	function sortedWatchSymbols(list) {
		if (!list.sort) return list.symbols;
		const { key, desc } = list.sort;
		const colors = Object.keys(WATCH_FLAGS);
		const value = symbol => {
			if (key === 'symbol') return symbolTitle(symbol);
			if (key === 'flag') return list.flags[symbol] ? colors.indexOf(list.flags[symbol]) : null;
			const number = prices.get(symbol)?.[key];
			return Number.isFinite(number) ? number : null;
		};
		return [...list.symbols].sort((a, b) => {
			const x = value(a), y = value(b);
			if (x == null || y == null) return Number(x == null) - Number(y == null);
			return (desc ? -1 : 1) * (key === 'symbol' ? x.localeCompare(y, 'ko', { numeric: true }) : x - y);
		});
	}

	function updateWatchRow(symbol) {
		const row = watchRows.get(symbol);
		const quote = prices.get(symbol);
		if (!row || !quote) return;
		row.price.textContent = Number.isFinite(quote.price) ? formatPrice(quote.price) : '–';
		row.change.textContent = Number.isFinite(quote.change) ? formatPercent(quote.change) : '–';
		row.change.className = !Number.isFinite(quote.change) ? '' : quote.change >= 0 ? 'up' : 'down';
		// 한 번에 도착한 시세는 모아서 정렬하고, 순서가 바뀐 행만 옮긴다.
		const list = currentWatchlist();
		if (watchFrame || !['price', 'change'].includes(list.sort?.key)) return;
		watchFrame = requestFrame(() => {
			watchFrame = 0;
			const root = $('watchlist');
			sortedWatchSymbols(currentWatchlist()).forEach((id, index) => {
				const node = watchRows.get(id).node;
				const before = root.children[index + 1];
				if (node !== before) root.insertBefore(node, before);
			});
		});
	}

	function renderWatchlist() {
		const list = currentWatchlist();
		const select = $('wl-select');
		select.replaceChildren(...state.watchlists.map(item => el('option', { value: item.id, text: item.name })));
		select.value = list.id;
		select.title = list.name;
		const root = $('watchlist');
		observer?.disconnect();
		visible.clear();
		watchRows.clear();
		if (!list.symbols.length) {
			root.style.gridTemplateColumns = '1fr';
			root.replaceChildren(el('li', { class: 'empty', text: '＋ 버튼으로 종목을 추가하세요.' }));
			return;
		}
		const keys = ['flag', 'symbol', 'price', 'change'].filter(key => key === 'symbol' || list.columns.includes(key));
		root.style.gridTemplateColumns = keys.map(key => key === 'symbol' ? 'minmax(76px, 1fr)' : 'max-content').join(' ') + ' 22px';
		const head = el('li', { class: 'wl-head' }, ...keys.map(key => {
			const sort = list.sort?.key === key ? list.sort : null;
			const title = (WATCH_COLUMNS[key] ?? '종목') + (sort ? sort.desc ? ' · 정렬 해제' : ' · 내림차순' : ' · 오름차순');
			const button = el('button', {
				title, 'aria-label': title, class: key, text: (key === 'flag' ? '⚑' : WATCH_COLUMNS[key] ?? '종목') + (sort ? sort.desc ? '↓' : '↑' : ''),
				onclick: () => {
					list.sort = sort?.desc ? null : { key, desc: Boolean(sort) };
					save();
					renderWatchlist();
					root.querySelector('.wl-head .' + key).focus();
				},
			});
			return button;
		}));
		root.replaceChildren(head, ...sortedWatchSymbols(list).map(symbol => {
			const price = el('span', { text: '–' });
			const change = el('span', { text: '–' });
			const flag = watchFlag(list, symbol);
			const info = symbolInfo(symbol);
			const caption = el('span', { class: 'wl-caption' }, el('span', { text: symbolTitle(symbol) }));
			if (list.columns.includes('exchange')) caption.append(el('small', { text: info.exch }));
			const name = el('button', { class: 'sym', title: `${ symbolTitle(symbol) } · ${ symbol }` }, logo(symbol), caption);
			const remove = el('button', {
				class: 'x',
				title: '삭제', 'aria-label': '관심종목 삭제',
				text: '×',
				onclick: (event) => {
					event.stopPropagation();
					toggleWatch(symbol);
				},
			});
			const cells = { flag, symbol: name, price, change };
			const node = el('li', { class: 'row clickable', onclick: () => showSymbol(symbol) },
				...keys.map(key => cells[key]), remove);
			watchRows.set(symbol, { node, price, change, flag });
			rowSymbols.set(node, symbol);
			observer?.observe(node);
			return node;
		}));
		list.symbols.forEach(updateWatchRow);
	}

	return { currentWatchlist, watchStar, updateWatchRow, renderWatchlist };
};
