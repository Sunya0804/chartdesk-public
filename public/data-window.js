'use strict';

// 활성 칸이 이미 계산한 봉과 지표만 읽는다. 리플레이 중에도 pane.bars가 표시 범위다.
window.ChartDeskDataWindow = function ({ el, iconButton, activePane, barIndexAt, symbolTitle, intervalLabel, formatPercent, offset }) {
	const missing = '–';
	const volume = new Intl.NumberFormat('ko-KR', { maximumSignificantDigits: 15 });
	const zone = `UTC${ offset >= 0 ? '+' : '' }${ offset / 3600 }`;
	const title = el('b');
	const mode = el('span');
	const list = el('dl', { class: 'data-values' });
	const panel = el('section', { id: 'data-window', class: 'panel', 'aria-labelledby': 'data-window-title' },
		el('h2', {}, el('span', { id: 'data-window-title', text: '데이터 창' }), mode,
			iconButton('close', '데이터 창 닫기', { onclick: close })),
		title, list);
	const button = iconButton('table', '데이터 창', {
		id: 'data-window-btn', 'aria-controls': panel.id, 'aria-expanded': 'false',
		onclick: () => panel.hidden ? open() : close(),
	});
	panel.hidden = true;
	document.querySelector('.side').prepend(panel);
	document.getElementById('shot-btn').before(button);

	let frame = null;
	let cells = [];
	function open() {
		panel.hidden = false;
		button.setAttribute('aria-expanded', 'true');
		button.classList.toggle('on', true);
		render();
	}

	function close() {
		if (panel.hidden) return false;
		panel.hidden = true;
		button.classList.toggle('on', false);
		button.setAttribute('aria-expanded', 'false');
		if (frame !== null) cancelAnimationFrame(frame);
		frame = null;
		button.focus({ preventScroll: true });
		return true;
	}

	// 십자선, 범례와 지표가 같은 프레임에 여러 번 갱신돼도 최종 상태만 읽는다.
	function refresh(source) {
		if (panel.hidden || frame !== null || (source && source !== activePane())) return;
		frame = requestAnimationFrame(() => {
			frame = null;
			render();
		});
	}

	function render() {
		const pane = activePane();
		const cfg = pane?.cfg;
		const ready = pane && !pane.dead && pane.loadedBarsKey === `${ cfg.symbol }|${ cfg.interval }`;
		const bars = ready ? pane.bars : [];
		// 과거 내역이 앞에 추가될 수 있으므로 인덱스 대신 시각으로 다시 찾는다.
		const cursor = Number.isFinite(pane?.cursorTime) ? barIndexAt(bars, pane.cursorTime) : -1;
		const selected = cursor >= 0 && bars[cursor].time === pane.cursorTime;
		const index = selected ? cursor : bars.length - 1;
		const bar = bars[index];
		const position = selected ? '커서 봉' : '마지막 봉';
		const status = bar ? (pane.replay ? '리플레이 · ' : '') + position : '값 없음';
		const heading = cfg ? `${ symbolTitle(cfg.symbol) } · ${ intervalLabel(cfg.interval) }` : missing;
		if (mode.textContent !== status) mode.textContent = status;
		if (title.textContent !== heading) title.textContent = heading;

		// 봉의 time에는 차트 시간대가 이미 반영되어 있다.
		const date = Number.isFinite(bar?.time) ? new Date(bar.time * 1000) : null;
		const time = Number.isFinite(date?.getTime()) ? date.toISOString().slice(0, 19).replace('T', ' ') : missing;
		const price = value => Number.isFinite(value) ? pane.formatChartPrice(value) : missing;
		const delta = Number.isFinite(bar?.open) && Number.isFinite(bar?.close) ? bar.close - bar.open : NaN;
		const percent = bar?.open ? delta / bar.open * 100 : NaN;
		const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : '';
		const rows = [
			[`시각 (${ zone })`, time],
			['시가', price(bar?.open)], ['고가', price(bar?.high)],
			['저가', price(bar?.low)], ['종가', price(bar?.close)],
			['등락 (시가 대비)', (delta > 0 ? '+' : '') + price(delta), direction],
			['등락률', Number.isFinite(percent) ? formatPercent(percent) : missing, direction],
			['거래량', Number.isFinite(bar?.volume) ? volume.format(bar.volume) : missing],
		];
		const firstIndicator = rows.length;
		for (const ind of pane?.inds ?? []) {
			if (ind.cfg.hidden) continue;
			const name = pane.indicatorName(ind);
			for (const plot of ind.def.plots) {
				if (ind.cfg.style?.[plot.k]?.hidden) continue;
				// 차트 봉의 거래량은 기본 행에서 원값으로 표시한다.
				if (ind.def.id === 'volume' && plot.k === 'vol' && !ind.framed) continue;
				// pointAt이 선행·후행선을 이동시킨 만큼 역산한다. 위 주기 값은 이미 이동돼 있다.
				const shift = !ind.framed && typeof plot.shift === 'function' ? plot.shift(ind.cfg.params) : 0;
				const source = index - shift;
				const value = bar && source >= 0 && source < bars.length ? ind.out?.[plot.k]?.[source] : null;
				const label = plot.label === name ? name : `${ name } · ${ plot.label }`;
				rows.push([label, Number.isFinite(value) ? pane.formatValue(ind.def, value) : missing]);
			}
		}

		// 마우스를 움직일 때는 기존 행과 스크롤 위치를 유지한다.
		if (cells.length !== rows.length || rows.some(([label], i) => cells[i].label !== label)) {
			cells = rows.map(([label]) => ({ label, value: el('dd') }));
			list.replaceChildren(...cells.map(({ label, value }, i) =>
				el('div', { class: i === firstIndicator ? 'data-indicators' : '' }, el('dt', { text: label }), value)));
		}
		rows.forEach(([, text, color = ''], i) => {
			const { value } = cells[i];
			if (value.textContent !== text) value.textContent = text;
			if (value.className !== color) value.className = color;
		});
	}

	return { refresh, open, close };
};
