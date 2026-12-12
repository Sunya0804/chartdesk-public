(() => {
	'use strict';

	const LC = window.LightweightCharts;
	const IND = window.ChartDeskIndicators;
	const DRAW = window.ChartDeskDrawings;
	const PROV = window.ChartDeskProviders;
	const RULES = window.ChartDeskRules;
	const STORAGE_KEY = 'chartdesk.workspace.v1';
	const INTERVALS = [
		['1m', '1분'], ['3m', '3분'], ['5m', '5분'], ['15m', '15분'], ['30m', '30분'],
		['1h', '1시간'], ['2h', '2시간'], ['4h', '4시간'], ['6h', '6시간'], ['12h', '12시간'],
		['1d', '일'], ['1w', '주'], ['1M', '월'],
	];
	// 차트 머리에 늘 보이는 주기. 나머지는 ▾ 메뉴에서 고른다.
	const MAIN_INTERVALS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
	const intervalLabel = id => INTERVALS.find(([key]) => key === id)?.[1] ?? id;
	// 기간 버튼: 이름, 주기, 보여 줄 봉 수(0은 전체).
	const RANGES = [['1일', '5m', 288], ['5일', '30m', 240], ['1개월', '1h', 720], ['3개월', '4h', 540], ['1년', '1d', 365], ['전체', '1w', 0]];
	const CHART_TYPES = [
		['candles', '캔들'], ['hollow', '속 빈 캔들'], ['heikin', '하이킨 아시'], ['bars', '바'], ['highlow', '고가·저가'],
		['line', '라인'], ['step', '계단식 라인'], ['area', '영역'], ['baseline', '기준선'], ['columns', '컬럼'],
	];
	const INDICATOR_CATEGORIES = ['추세', '모멘텀', '변동성', '거래량'];
	// 선 하나짜리 지표를 여러 개 올려도 구분되도록 돌려 쓰는 색.
	const PALETTE = ['#f5a623', '#a855f7', '#22c55e', '#ec4899', '#06b6d4', '#eab308', '#f97316'];
	// 월봉은 길이가 달마다 달라 30일로 어림한다(봉 경계는 countdown에서 따로 계산).
	const INTERVAL_SECONDS = {
		'1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '12h': 43200,
		'1d': 86400, '1w': 604800, '1M': 2592000,
	};
	const LAYOUTS = [1, 2, 3, 4, 6, 8];
	// [id, 이름, 미리 보기 색(바탕, 패널, 강조, 상승, 하락)]
	const THEMES = [
		['black', '블랙', ['#000000', '#161616', '#3d7eff', '#31bd65', '#eb4b6d']],
		['charcoal', '차콜', ['#0b0e13', '#1c2130', '#3d7eff', '#31bd65', '#eb4b6d']],
		['navy', '네이비', ['#060a16', '#141e38', '#4c8dff', '#31bd65', '#eb4b6d']],
		['graphite', '그라파이트', ['#18191c', '#2c2e33', '#5b9cff', '#31bd65', '#eb4b6d']],
		['nord', '노드', ['#242933', '#3b4252', '#88c0d0', '#a3be8c', '#bf616a']],
		['dracula', '드라큘라', ['#1e1f29', '#343746', '#bd93f9', '#50fa7b', '#ff5555']],
		['solarized', '솔라라이즈드', ['#00212b', '#073642', '#268bd2', '#859900', '#dc322f']],
		['light', '라이트', ['#e9ecf1', '#ffffff', '#2563eb', '#25a750', '#ca3f64']],
		['sepia', '세피아', ['#e6dcc8', '#f6f0e2', '#b0621f', '#25a750', '#ca3f64']],
	];
	const KOREAN_COLORS = { up: '#d63f60', down: '#3573d4' };
	const KOREAN_LIGHT_COLORS = { up: '#cf2849', down: '#2563eb' };

	const ICONS = {
		maximize: '<path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5"/>',
		restore: '<path d="M8 3v5H3m14 0h-5V3m0 14v-5h5M3 12h5v5"/>',
		tree: '<path d="M4 3v12h4M4 7h4"/><rect x="9" y="4" width="8" height="5" rx="1"/><rect x="9" y="12" width="8" height="5" rx="1"/>',
		cursor: '<path d="M5 3l10 6.2-4.6 1.1L13 15.5l-1.9.9-2.5-5L5 14z"/>',
		trend: '<path d="M5 14.5L15 5.5"/><circle cx="4" cy="15.5" r="1.6"/><circle cx="16" cy="4.5" r="1.6"/>',
		ray: '<path d="M5.2 13.8L18 6"/><circle cx="4" cy="14.5" r="1.6"/>',
		extended: '<path d="M2 15L18 5"/><circle cx="7" cy="11.9" r="1.6"/><circle cx="13" cy="8.1" r="1.6"/>',
		extendLeft: '<path d="M18 10H2m4-4-4 4 4 4"/><path d="M11 5v10" stroke-dasharray="2 2"/>',
		extendRight: '<path d="M2 10h16m-4-4 4 4-4 4"/><path d="M9 5v10" stroke-dasharray="2 2"/>',
		hline: '<path d="M2 10h6.4M11.6 10H18"/><circle cx="10" cy="10" r="1.6"/>',
		hray: '<path d="M7.6 10H18"/><circle cx="6" cy="10" r="1.6"/>',
		vline: '<path d="M10 2v6.4M10 11.6V18"/><circle cx="10" cy="10" r="1.6"/>',
		channel: '<path d="M3 12L14 4M6 17L17 9"/><path d="M4.5 14.5L15.5 6.5" stroke-dasharray="2 2"/>',
		rect: '<rect x="3.5" y="5" width="13" height="10" rx="1"/>',
		fib: '<path d="M3 4h14M3 8h14M3 12h14M3 16h14"/>',
		info: '<path d="M3 15L13 6"/><path d="M15.5 12v4.5M15.5 9.4v.2"/>',
		angle: '<path d="M4 16h12M4 16L14 5"/><path d="M9.5 16a5.5 5.5 0 00-1.7-4"/>',
		cross: '<path d="M10 2v16M2 10h16"/>',
		regression: '<path d="M3 12L17 4M3 17L17 9"/><path d="M3 14.5L17 6.5" stroke-dasharray="2 2"/>',
		flat: '<path d="M3 12L17 4M3 16h14"/>',
		disjoint: '<path d="M3 5l14 4M3 15l14-4"/>',
		pitchfork: '<path d="M3 15l6-5 8-6M6 6l6 8M6 6l8-4M12 14l6-4"/>',
		fibext: '<path d="M3 16l5-9 3 5"/><path d="M12 5h5M12 9h5M13 13h4"/>',
		fibchannel: '<path d="M3 9l11-6M3 13l13-7M3 17l14-8"/>',
		fibtime: '<path d="M4 3v14M7 3v14M11 3v14M17 3v14"/>',
		fibfan: '<path d="M3 16L17 4M3 16l14-6M3 16l8-12M3 16h14"/>',
		fibcircle: '<circle cx="10" cy="10" r="2.5"/><circle cx="10" cy="10" r="5"/><circle cx="10" cy="10" r="7.5"/>',
		fibarc: '<path d="M3 14a7 7 0 0114 0M6 14a4 4 0 018 0M2 14h16"/>',
		gannbox: '<rect x="3" y="3" width="14" height="14"/><path d="M3 10h14M10 3v14"/>',
		gannfan: '<path d="M3 17V3M3 17h14M3 17L16 4M3 17l14-6M3 17l6-13"/>',
		pattern: '<path d="M2 14l4-8 4 5 4-7 4 9"/>',
		wave: '<path d="M2 15l3-7 3 4 4-8 3 5 3-4"/>',
		cyclelines: '<path d="M4 3v14M10 3v14M16 3v14"/>',
		timecycles: '<path d="M2 14a4 4 0 018 0 4 4 0 018 0"/>',
		sine: '<path d="M2 10c2-7 6-7 8 0s6 7 8 0"/>',
		long: '<rect x="3" y="3" width="14" height="8"/><path d="M3 11v6h14v-6" stroke-dasharray="2 2"/><path d="M8 8.5l2-3 2 3"/>',
		short: '<rect x="3" y="9" width="14" height="8"/><path d="M3 9V3h14v6" stroke-dasharray="2 2"/><path d="M8 11.5l2 3 2-3"/>',
		avwap: '<path d="M3 15c3-1 4-8 7-8s4 4 7 2"/><circle cx="3.5" cy="15" r="1.4"/>',
		pricerange: '<path d="M10 3v14M7 6l3-3 3 3M7 14l3 3 3-3"/>',
		daterange: '<path d="M3 10h14M6 7l-3 3 3 3M14 7l3 3-3 3"/>',
		measure: '<rect x="3" y="3" width="14" height="14" stroke-dasharray="2 2"/><path d="M6 14l8-8M10 6h4v4"/>',
		highlighter: '<path d="M4 16.5h5M7 13l7-8 3 3-7 8z"/>',
		arrow: '<path d="M4 16L16 4M10 4h6v6"/>',
		arrowup: '<path d="M10 17V4M5 9l5-5 5 5"/>',
		arrowdown: '<path d="M10 3v13M5 11l5 5 5-5"/>',
		rotrect: '<path d="M9 2l9 7-7 9-9-7z"/>',
		path: '<path d="M3 15l4-8 5 5 4-7"/><path d="M13 4.5h3.5V8"/>',
		circle: '<circle cx="10" cy="10" r="6.5"/>',
		ellipse: '<ellipse cx="10" cy="10" rx="7.5" ry="4.5"/>',
		polyline: '<path d="M4 15l2-9 7-2 4 7-6 6z"/>',
		triangle: '<path d="M10 4l7 12H3z"/>',
		arc: '<path d="M3 15a8 8 0 0114 0"/>',
		curve: '<path d="M3 15c2-10 8-12 14-10"/>',
		callout: '<path d="M3 4h14v9H9l-4 4v-4H3z"/>',
		pricelabel: '<path d="M3 6h9l4 4-4 4H3z"/>',
		flag: '<path d="M5 17V3M5 4h10l-3 3 3 3H5"/>',
		ruler: '<path d="M3 13L13 3l4 4L7 17z"/><path d="M6.5 10.5l1.5 1.5M9 8l1.5 1.5M11.5 5.5L13 7"/>',
		zoom: '<circle cx="9" cy="9" r="5.5"/><path d="M13 13l4 4M9 6.5v5M6.5 9h5"/>',
		zoomout: '<circle cx="9" cy="9" r="5.5"/><path d="M13 13l4 4M6.5 9h5"/>',
		inside: '<path d="M3 15l6-5 8-6M6 6l6 8M9 10l7-5M9 10l8-2"/>',
		fibspiral: '<path d="M10 10a1 1 0 011-1 2 2 0 012 2 3 3 0 01-3 3 5 5 0 01-5-5 7 7 0 017-7"/>',
		fibwedge: '<path d="M3 16L16 5M3 16h14"/><path d="M9 16a6 6 0 00-1.5-4M14 16a11 11 0 00-2.6-7"/>',
		pitchfan: '<path d="M3 15L17 4M3 15l14-5M3 15l14 1M17 4v12"/>',
		gannsquare: '<rect x="3" y="3" width="14" height="14"/><path d="M3 17L17 3M3 17l14-7M3 17l7-14"/>',
		forecast: '<path d="M3 15c3-1 5-3 6-6" /><path d="M9 9c2-3 4-4 8-5" stroke-dasharray="2 2"/><path d="M13.5 3.5H17V7"/>',
		barspattern: '<path d="M5 4v10M10 7v9M15 3v9"/><path d="M3.5 6h3v6h-3zM8.500 9h3v5h-3zM13.5 5h3v4h-3z"/>',
		ghost: '<path d="M4 9v8M9 6v8M14 4v7"/><path d="M2.500 11h3v4h-3zM7.500 8h3v4h-3zM12.5 5h3v4h-3z" stroke-dasharray="1.5 1.5"/>',
		sector: '<path d="M4 16L15 5a11 11 0 012 11z"/>',
		profile: '<path d="M4 3v14M4 5h6M4 8h11M4 11h8M4 14h4"/>',
		arrowmarker: '<path d="M3 13l8-8-2-2h8v8l-2-2-8 8z"/>',
		doublecurve: '<path d="M3 14c3-12 6-12 7-4s4 8 7-4"/>',
		note: '<path d="M4 3h9l3 3v11H4z"/><path d="M7 8h6M7 11h6M7 14h3"/>',
		pricenote: '<path d="M3 15L9 8"/><path d="M9 5h8v6H9z"/><circle cx="3" cy="15" r="1.3"/>',
		pin: '<path d="M10 17s5-5.200 5-8.500a5 5 0 00-10 0C5 11.800 10 17 10 17z"/><circle cx="10" cy="8.500" r="1.800"/>',
		table: '<rect x="3" y="4" width="14" height="12"/><path d="M3 8h14M3 12h14M8 4v12"/>',
		comment: '<path d="M3 4h14v9H8l-4 4z"/>',
		signpost: '<path d="M10 17V9"/><rect x="4" y="3" width="12" height="6" rx="1"/>',
		image: '<rect x="3" y="4" width="14" height="12" rx="1"/><path d="M3 14l4-4 3 3 3-4 4 5"/><circle cx="7" cy="7.500" r="1.200"/>',
		help: '<circle cx="10" cy="10" r="7"/><path d="M8 8.2a2.1 2.1 0 113.4 1.7c-.8.6-1.4 1.1-1.4 2.1M10 14.3v.2"/>',
		search: '<circle cx="9" cy="9" r="5"/><path d="M13 13l4 4"/>',
		star: '<path d="M10 3l2.1 4.5 4.9.6-3.6 3.4.9 4.9L10 14l-4.3 2.4.9-4.9L3 8.1l4.9-.6z"/>',
		more: '<path d="M8 6l4 4-4 4"/>',
		text: '<path d="M5 5h10M10 5v11"/>',
		brush: '<path d="M3 15c2 0 2-3 4-3s2 3 4 0 3-7 6-8"/>',
		magnet: '<path d="M5 4v6a5 5 0 0010 0V4h-3v6a2 2 0 01-4 0V4z"/>',
		eye: '<path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><circle cx="10" cy="10" r="2.4"/>',
		lock: '<rect x="4" y="9" width="12" height="8" rx="2"/><path d="M6.5 9V6a3.5 3.5 0 017 0v3M10 12v2"/>',
		unlock: '<rect x="4" y="9" width="12" height="8" rx="2"/><path d="M6.5 9V6a3.5 3.5 0 016.8-1M10 12v2"/>',
		check: '<path d="m4 10 4 4 8-8"/>',
		eyeOff: '<path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><path d="M4 16L16 4"/>',
		refresh: '<path d="M16 7a6.5 6.5 0 1 0 .4 5M16 3v4h-4"/>',
		undo: '<path d="M7 5L3 9l4 4M3 9h9a4 4 0 010 8h-2"/>',
		redo: '<path d="M13 5l4 4-4 4M17 9H8a4 4 0 000 8h2"/>',
		trash: '<path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10"/>',
		camera: '<path d="M3 7h3l1.5-2h5L14 7h3v9H3z"/><circle cx="10" cy="11.2" r="2.8"/>',
		theme: '<path d="M15.5 12A6 6 0 018 4.5a6 6 0 107.5 7.5z"/>',
		sync: '<path d="M10 2v16M2 10h16"/><circle cx="10" cy="10" r="3"/>',
		link: '<path d="M8 12l4-4M7 9l-2 2a2.8 2.8 0 004 4l2-2M13 11l2-2a2.8 2.8 0 00-4-4L9 7"/>',
		candles: '<path d="M6 3v14M14 3v14"/><rect x="4" y="6" width="4" height="7"/><rect x="12" y="8" width="4" height="6"/>',
		indicator: '<path d="M3 15c3 0 3-9 6-9s2 6 4 6 2-4 4-4"/>',
		bell: '<path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13zM8.5 17.5h3"/>',
		gear: '<circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/>',
		close: '<path d="M5 5l10 10M15 5L5 15"/>',
		plus: '<path d="M10 4v12M4 10h12"/>',
		live: '<path d="M5 5l5 5-5 5M11 5l5 5-5 5"/>',
	};

	const $ = id => document.getElementById(id);
	const uid = () => Math.random().toString(36).slice(2, 10);

	function el(tag, props, ...children) {
		const node = document.createElement(tag);
		for (const [key, value] of Object.entries(props ?? {})) {
			if (key === 'class') node.className = value;
			else if (key === 'text') node.textContent = value;
			else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
			else node.setAttribute(key, value);
		}
		node.append(...children);
		return node;
	}

	/** ICONS의 고정된 SVG 조각으로 아이콘을 만든다. */
	function icon(name) {
		const node = el('span', { class: 'ico' });
		node.innerHTML = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ ICONS[name] }</svg>`;
		return node;
	}

	const iconButton = (name, title, props = {}) => el('button', { class: 'icon-btn', title, 'aria-label': title, ...props }, icon(name));

	// ---------- 상태와 저장 ----------

	/** 공급원이 붙지 않은 예전 심볼은 Binance 현물로 본다. */
	const normalizeId = symbol => (symbol.includes(':') ? symbol : `BINANCE:${ symbol.toUpperCase() }`);

	function sanitizeParams(def, params) {
		const merged = {};
		for (const param of def.params) {
			const value = Number(params?.[param.k]);
			merged[param.k] = Number.isFinite(value) && value >= param.min ? Math.min(param.max ?? Infinity, value) : param.def;
		}
		return merged;
	}

	function newIndicator(type, saved = {}, id = uid()) {
		const def = IND.byId.get(type);
		const style = {};
		for (const plot of def.plots) {
			const source = saved.style?.[plot.k];
			if (!source) continue;
			style[plot.k] = {};
			if (typeof source.color === 'string') style[plot.k].color = source.color;
			if (Number.isFinite(source.width)) style[plot.k].width = source.width;
			if (source.hidden === true) style[plot.k].hidden = true;
		}
		// 이전 버전은 선 색 하나만 저장했다.
		if (typeof saved.color === 'string') style[def.plots[0].k] = { ...style[def.plots[0].k], color: saved.color };
		const item = { id, type, params: sanitizeParams(def, saved.params), style };
		// 부속 지표의 표시와 세트 전용 주기는 syncIndicatorSets가 같은 순서로 복원한다.
		if (!saved.companionOf && saved.hidden === true) item.hidden = true;
		if (typeof saved.axisLabel === 'boolean') item.axisLabel = saved.axisLabel;
		if (Array.isArray(saved.levels)) item.levels = saved.levels.filter(Number.isFinite);
		if (typeof saved.tf === 'string' && INTERVAL_SECONDS[saved.tf] && frameable(def) && !(saved.companionOf && def.setOnly)) item.tf = saved.tf;
		if (typeof saved.companionOf === 'string') {
			item.companionOf = saved.companionOf;
			if (saved.treeHidden === true) item.treeHidden = true;
		}
		return item;
	}

	/** 세트가 만든 지표만 소유 id로 묶는다. 사용자가 따로 추가한 매물대는 건드리지 않는다. */
	function syncIndicatorSets(list, nextId = uid) {
		const parents = list.filter(item => IND.byId.get(item.type)?.companions);
		const parentIds = new Set(parents.map(item => item.id));
		list = list.filter(item => !item.companionOf || parentIds.has(item.companionOf));
		for (const parent of parents) {
			for (const [key, type] of IND.byId.get(parent.type).companions) {
				if (!IND.byId.has(type)) continue;
				const children = list.filter(item => item.companionOf === parent.id && item.type === type);
				if (!parent.params[key]) { list = list.filter(item => !children.includes(item)); continue; }
				const child = children[0] ?? newIndicator(type, { companionOf: parent.id }, nextId());
				list = list.filter(item => !children.includes(item) || item === child);
				if (!children.length) list.push(child);
				child.hidden = Boolean(parent.hidden || child.treeHidden);
				if (IND.byId.get(type).setOnly) {
					child.params = sanitizeParams(IND.byId.get(type), parent.params);
					delete child.levels;
					if (parent.tf) child.tf = parent.tf;
					else delete child.tf;
				}
			}
		}
		return list;
	}

	/** 별도 기준 봉을 직접 받는 매물대 지표만 다른 주기 계산에서 뺀다. */
	const frameable = def => !def.basis;
	/** 단계 설정을 따르는 기준선은 예전에 저장한 고정값보다 우선한다. */
	const indicatorLevels = (def, cfg) => typeof def.levels === 'function' ? def.levels(cfg.params) : cfg.levels ?? def.levels ?? [];

	const SCALE_MODES = { normal: '일반', log: '로그', percent: '퍼센트', indexed: '100 기준' };

	const SYNC_GROUPS = ['A', 'B', 'C', 'D'];

	function sanitizeSyncGroups(saved = {}) {
		return Object.fromEntries(SYNC_GROUPS.map(id => {
			// 예전 전역 설정은 모든 기존 차트가 속하는 A 그룹으로 옮긴다.
			const options = saved.syncGroups?.[id] ?? (id === 'A' ? saved : {});
			return [id, {
				crosshairSync: options.crosshairSync !== false,
				linkSymbols: options.linkSymbols === true,
				intervalSync: options.intervalSync === true,
				rangeSync: options.rangeSync === true,
			}];
		}));
	}

	function validSyncRange(range) {
		return Number.isFinite(range?.from) && Number.isFinite(range.to) && range.from < range.to
			&& range.from > -8.64e12 && range.to < 8.64e12;
	}

	function defaultPane(symbol = 'BINANCE:BTCUSDT', indicators = defaultIndicators()) {
		return {
			symbol,
			syncGroup: 'A',
			interval: '1h',
			chartType: 'candles',
			scaleMode: 'normal',
			invert: false,
			compare: [],
			indicators,
		};
	}

	const defaultIndicators = () => sanitizeIndicators();

	/** 접어 둔 칸도 다시 열 수 있으므로 전체 탭에서 id를 수집한다. */
	function indicatorIds(tabs, legacy) {
		const reserved = new Set(['main']);
		const reserve = list => {
			if (Array.isArray(list)) for (const item of list) reserved.add(item?.id);
		};
		reserve(legacy);
		for (const tab of tabs) {
			if (!Array.isArray(tab.panes)) continue;
			for (const pane of tab.panes) {
				reserve(pane?.indicators);
				if (Array.isArray(pane?.deferredIndicators)) {
					for (const entry of pane.deferredIndicators) reserved.add(entry?.item?.id);
				}
			}
		}
		return reserved;
	}

	/** 아직 읽지 않은 칸의 id도 피한다. 같은 저장본은 같은 순서로 이전된다. */
	function indicatorIdSource(tabs, legacy, sizes = {}) {
		const reserved = indicatorIds(tabs, legacy);
		for (const id of Object.keys(sizes)) reserved.add(id);
		let serial = 0;
		return () => {
			let id;
			do id = `ind-${ ++serial }`; while (reserved.has(id));
			return id;
		};
	}

	// 보관 목록에는 실행하지 못한 항목만 있다. 현재 목록을 기준으로 합쳐 사용자가 지운 항목은 되살리지 않는다.
	function restoreDeferred(current, deferred) {
		const list = Array.isArray(current) ? [...current] : [];
		if (Array.isArray(deferred)) {
			for (const entry of deferred) {
				if (Number.isSafeInteger(entry?.index) && entry.index >= 0 && entry.item != null) list.splice(entry.index, 0, entry.item);
			}
		}
		return list;
	}

	function sanitizeIndicators(saved, { nextId = indicatorIdSource([], saved), used = new Set(['main']), sizes = {} } = {}, deferred = []) {
		if (!Array.isArray(saved)) {
			// 처음 버전은 켜고 끄는 네 가지 지표만 저장했다.
			const legacy = saved ?? {};
			saved = [];
			if (legacy.vol !== false) saved.push({ type: 'volume' });
			if (legacy.ma !== false) saved.push({ type: 'sma', color: PALETTE[0] });
			if (legacy.ema) saved.push({ type: 'ema', color: PALETTE[1] });
			if (legacy.bb) saved.push({ type: 'bb' });
		}
		const parents = new Map();
		const entries = saved.filter(item => typeof item?.type === 'string' && item.type.trim()).map(item => {
			const old = item.id;
			const id = typeof old === 'string' && old && !used.has(old) ? old : nextId();
			used.add(id);
			if (!item.companionOf && old && !parents.has(old)) parents.set(old, { id, type: item.type });
			if (id !== old && typeof old === 'string' && Object.hasOwn(sizes, old)) sizes[id] = sizes[old];
			return { ...item, id };
		});
		// 부속 지표가 부모보다 앞에 있을 수 있으므로 칸 안의 id가 정해진 뒤 연결한다.
		const list = [];
		for (const item of entries) {
			const parent = parents.get(item.companionOf);
			if (item.companionOf && !parent) continue;
			if (parent) item.companionOf = parent.id;
			if (!IND.byId.has(item.type) || (parent && !IND.byId.has(parent.type))) {
				deferred.push({ index: list.length + deferred.length, item });
				continue;
			}
			list.push(newIndicator(item.type, item, item.id));
		}
		return syncIndicatorSets(list, nextId);
	}

	function paneIndicators(pane, ids) {
		const deferred = [];
		const saved = Array.isArray(pane?.indicators) ? restoreDeferred(pane.indicators, pane.deferredIndicators) : pane?.indicators;
		const indicators = sanitizeIndicators(saved, ids, deferred);
		return { indicators, deferredIndicators: deferred };
	}

	function setPaneIndicators(pane, { indicators, deferredIndicators }) {
		pane.indicators = indicators;
		if (deferredIndicators.length) pane.deferredIndicators = deferredIndicators;
		else delete pane.deferredIndicators;
		return pane;
	}

	function sanitizePane(pane, ids) {
		const base = setPaneIndicators(defaultPane(undefined, []), paneIndicators(pane, ids));
		if (!pane || typeof pane.symbol !== 'string') return base;
		const symbol = normalizeId(pane.symbol);
		return {
			...base,
			symbol: PROV.resolve(symbol) ? symbol : base.symbol,
			syncGroup: pane.syncGroup === '' || SYNC_GROUPS.includes(pane.syncGroup) ? pane.syncGroup : base.syncGroup,
			...(validSyncRange(pane.syncRange) && { syncRange: { from: pane.syncRange.from, to: pane.syncRange.to } }),
			interval: INTERVALS.some(([id]) => id === pane.interval) ? pane.interval : base.interval,
			chartType: CHART_TYPES.some(([id]) => id === pane.chartType) ? pane.chartType : 'candles',
			scaleMode: typeof pane.scaleMode === 'string' && Object.hasOwn(SCALE_MODES, pane.scaleMode)
				? pane.scaleMode : pane.log === true ? 'log' : base.scaleMode,
			invert: pane.invert === true,
			compare: (Array.isArray(pane.compare) ? pane.compare : [])
				.filter(item => item && typeof item.symbol === 'string' && PROV.resolve(normalizeId(item.symbol)))
				.slice(0, 5)
				.map((item, i) => ({ symbol: normalizeId(item.symbol), color: typeof item.color === 'string' ? item.color : PALETTE[(i + 1) % PALETTE.length] })),
		};
	}

	/**
	 * 알림 세 가지: 가격(price), 지표 조건(cond), 작도 돌파(drawing: 수평선·추세선을 가격이 넘을 때).
	 * 예전 알림은 kind가 없고 가격 알림이다.
	 */
	function sanitizeAlert(alert) {
		if (!alert || typeof alert.symbol !== 'string') return null;
		const expiresAt = Number.isFinite(alert.expiresAt) && Math.abs(alert.expiresAt) < 8.64e15 ? alert.expiresAt : null;
		const expired = expiresAt !== null && expiresAt <= Date.now();
		const base = {
			id: typeof alert.id === 'string' && alert.id ? alert.id : uid(),
			symbol: normalizeId(alert.symbol),
			active: !expired && !alert.paused && alert.active !== false,
			paused: alert.paused === true,
			expiresAt,
			message: typeof alert.message === 'string' ? alert.message.trim().slice(0, 240) : '',
			triggeredAt: Number.isFinite(alert.triggeredAt) ? alert.triggeredAt : null,
			createdAt: Number.isFinite(alert.createdAt) ? alert.createdAt : 0,
		};
		if (alert.kind === 'cond') {
			if (!Object.hasOwn(INTERVAL_SECONDS, alert.interval) || !alert.cond || typeof alert.cond !== 'object') return null;
			let cond;
			try { cond = RULES.cleanCond(alert.cond); }
			catch { return null; }
			// 다른 판에서 만든 조건은 판정하지 않고 원문을 보존한다. 다시 쓸 수 있을 때 직접 재개한다.
			return { ...base, kind: 'cond', interval: alert.interval, cond: cond ?? alert.cond,
				...(!cond && { unavailable: true, active: false, paused: true }),
				...conditionFrequency(cond, alert.frequency, alert.repeat), checked: Number.isFinite(alert.checked) ? alert.checked : null };
		}
		if (alert.kind === 'drawing') {
			if (typeof alert.drawingId !== 'string') return null;
			return { ...base, kind: 'drawing', drawingId: alert.drawingId, op: ['crossUp', 'crossDown', 'cross'].includes(alert.op) ? alert.op : 'cross' };
		}
		if (!Number.isFinite(alert.price)) return null;
		return { ...base, kind: 'price', price: alert.price, direction: alert.direction === 'below' ? 'below' : 'above' };
	}

	function needsClosedBar(cond) {
		if (cond?.kind === 'ict' || cond?.left?.type === 'ict' || cond?.right?.type === 'ict') return true;
		// 개인판의 지표 신호는 차트에서도 마감된 봉에서만 확정한다. 수치 비교는 진행 중에도 가능하다.
		return cond?.kind === 'signal' && (Boolean(RULES.planAlertFor(cond)) || IND.byId.get(cond.type)?.group === 'personal');
	}

	function conditionFrequency(cond, frequency, repeat) {
		if (!['once', 'bar', 'close'].includes(frequency)) frequency = repeat === true ? 'close' : 'once';
		if (frequency === 'bar' && needsClosedBar(cond)) frequency = 'close';
		return { frequency, repeat: frequency !== 'once' };
	}

	// 바 리플레이 모의 매매의 기본값. 시드는 원화 종목과 그 밖의 종목을 따로 기억한다.
	const PAPER_DEFAULTS = {
		seedKrw: 10000000, seedUsd: 10000, fee: 0.05, leverage: 10, stop: 0, target: 0,
		// 주문 방식(market, limit)과 주문 크기 방식(percent: size %, amount: 금액, qty: 개수)
		orderType: 'market', sizeMode: 'percent', size: 25, amount: 1000, qty: 1,
	};

	function sanitizePaper(saved) {
		const out = { ...PAPER_DEFAULTS };
		for (const key of Object.keys(PAPER_DEFAULTS)) {
			if (typeof PAPER_DEFAULTS[key] !== 'number') continue;
			const value = Number(saved?.[key]);
			if (Number.isFinite(value) && value >= 0) out[key] = value;
		}
		if (['market', 'limit'].includes(saved?.orderType)) out.orderType = saved.orderType;
		if (['percent', 'amount', 'qty'].includes(saved?.sizeMode)) out.sizeMode = saved.sizeMode;
		out.leverage = Math.min(125, Math.max(1, out.leverage));
		return out;
	}

	function sanitizeDrawings(saved) {
		const out = {};
		if (!saved || typeof saved !== 'object') return out;
		for (const [symbol, list] of Object.entries(saved)) {
			if (!Array.isArray(list)) continue;
			const valid = list.filter(item => {
				const tool = item && DRAW.byId.get(item.tool);
				if (!tool || tool.type !== item.type || tool.transient) return false;
				const required = Number.isInteger(tool.points) ? tool.points : 2;
				if (!Array.isArray(item.points) || item.points.length < required) return false;
				if (!item.style || typeof item.style !== 'object') return false;
				if (tool.id === 'barspattern') {
					const { pattern } = item.style;
					if (!Array.isArray(pattern) || !pattern.length || !pattern.every(row =>
						Array.isArray(row) && row.length === 4 && row.every(Number.isFinite))) return false;
				}
				return item.points.every(point => point && Number.isFinite(point.t) && Number.isFinite(point.p));
			});
			for (const item of valid) {
				item.style = DRAW.defaultStyle(item.tool, item.style);
				if (item.locked !== true) delete item.locked;
				if (item.hidden !== true) delete item.hidden;
			}
			if (valid.length) out[normalizeId(symbol)] = valid;
		}
		return out;
	}

	function sanitizeChartSettings(saved) {
		const settings = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
		const timezones = ['local', 'UTC', 'Asia/Seoul', 'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Singapore',
			'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles'];
		const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
		return {
			colorScheme: ['global', 'korean', 'custom'].includes(settings.colorScheme) ? settings.colorScheme : 'global',
			up: color(settings.up, '#31bd65'),
			down: color(settings.down, '#eb4b6d'),
			wick: settings.wick === 'neutral' ? 'neutral' : 'same',
			grid: ['both', 'horz', 'vert', 'none'].includes(settings.grid) ? settings.grid : 'both',
			...(typeof settings.showExtrema === 'boolean' ? { showExtrema: settings.showExtrema } : {}),
			timezone: timezones.includes(settings.timezone) ? settings.timezone : 'local',
			precision: Number.isInteger(settings.precision) && settings.precision >= 0 && settings.precision <= 8 ? settings.precision : 'auto',
		};
	}

	function chartTimezoneOffset(timezone) {
		const now = new Date();
		const local = -now.getTimezoneOffset() * 60;
		if (timezone === 'local') return local;
		if (timezone === 'UTC') return 0;
		// shortcut: 현재 오프셋 하나만 씀, 서머타임 정확도가 필요해지면 봉마다 오프셋 계산
		try {
			const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' }).formatToParts(now);
			const offset = parts.find(part => part.type === 'timeZoneName')?.value;
			if (offset === 'GMT') return 0;
			const match = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(offset);
			if (!match) return local;
			const hours = Number(match[2]), minutes = Number(match[3] ?? 0);
			if (hours > 23 || minutes > 59) return local;
			const seconds = (match[1] === '-' ? -1 : 1) * (hours * 60 + minutes) * 60;
			return Number.isFinite(seconds) ? seconds : local;
		}
		catch {
			return local;
		}
	}

	const WATCH_COLUMNS = { flag: '색 깃발', exchange: '거래소', price: '현재가', change: '등락률' };
	const WATCH_FLAGS = { red: '빨강', yellow: '노랑', green: '초록', blue: '파랑', purple: '보라' };

	function newWatchlist(name, symbols = []) {
		return { id: uid(), name, symbols, columns: Object.keys(WATCH_COLUMNS), sort: null, flags: {} };
	}

	function loadWatchlists(saved, base) {
		const symbolsOf = items => [...new Set(items.filter(s => typeof s === 'string' && s.trim())
			.map(s => normalizeId(s.trim())).filter(id => !id.endsWith(':') && PROV.resolve(id)))];
		const watchlists = [];
		for (const item of Array.isArray(saved.watchlists) ? saved.watchlists : []) {
			if (!Array.isArray(item?.symbols) || typeof item.name !== 'string' || !item.name.trim()) continue;
			const list = newWatchlist(item.name.trim(), symbolsOf(item.symbols));
			if (typeof item.id === 'string' && item.id && !watchlists.some(other => other.id === item.id)) list.id = item.id;
			if (Array.isArray(item.columns)) list.columns = list.columns.filter(key => item.columns.includes(key));
			const key = item.sort?.key;
			if (key === 'symbol' || (key !== 'exchange' && list.columns.includes(key))) {
				list.sort = { key, desc: item.sort.desc === true };
			}
			for (const symbol of list.symbols) {
				const flag = item.flags?.[symbol];
				if (typeof flag === 'string' && Object.hasOwn(WATCH_FLAGS, flag)) list.flags[symbol] = flag;
			}
			watchlists.push(list);
		}
		// 단일 목록을 쓰던 저장본은 빈 배열도 그대로 보존한다.
		if (!watchlists.length) {
			const list = base.watchlists[0];
			if (Array.isArray(saved.watchlist)) list.symbols = symbolsOf(saved.watchlist);
			watchlists.push(list);
		}
		const active = watchlists.find(list => list.id === saved.activeWatchlist) ?? watchlists[0];
		return { watchlists, activeWatchlist: active.id };
	}

	function defaultState() {
		const tab = { id: uid(), layout: 1, active: 0, panes: [defaultPane()] };
		const watch = newWatchlist('기본 목록', [
			'BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'UPBIT:KRW-BTC', 'BINANCEF:BTCUSDT',
			'YAHOO:^KS11', 'YAHOO:005930.KS', 'YAHOO:^GSPC', 'YAHOO:NVDA', 'YAHOO:KRW=X', 'YAHOO:GC=F',
		]);
		return {
			theme: 'black',
			chartSettings: sanitizeChartSettings(),
			syncGroups: sanitizeSyncGroups(),
			magnet: false,
			hideDrawings: false,
			extended: false,
			customIntervals: [],
			favoriteIndicators: [],
			layouts: [],
			activeLayout: null,
			indicatorTemplates: [],
			tabs: [tab],
			activeTab: tab.id,
			watchlists: [watch],
			activeWatchlist: watch.id,
			alerts: [],
			alertHistory: [],
			collapsed: { perf: false, news: false, watchlist: false, alerts: false },
			drawings: {},
			drawingDefaults: {},
			toolPicks: {},
			symbolMeta: {},
			paper: { ...PAPER_DEFAULTS },
			replayPos: null,
			paneSizes: {},
		};
	}

	/** 전역 목록이 없던 버전은 당시 활성 칸을 빈 설정의 기준으로 쓴다. 원본 저장본은 수정하지 않는다. */
	function migrateIndicators({ indicators, tabs, paneSizes, ...rest }, reservedTabs) {
		const active = tabs.find(tab => tab.id === rest.activeTab) ?? tabs[0];
		const legacy = indicators ?? (active.panes?.[active.active] ?? active.panes?.[0])?.indicators;
		const sizes = Object.fromEntries(Object.entries(paneSizes ?? {}).filter(([, size]) => Number.isFinite(size) && size > 0));
		const ids = {
			nextId: indicatorIdSource(reservedTabs ? tabs.concat(reservedTabs) : tabs, legacy, sizes),
			used: reservedTabs ? indicatorIds(tabs, legacy) : new Set(['main']),
			sizes,
		};
		const migrated = tabs.map(tab => {
			const panes = Array.isArray(tab.panes) && tab.panes.length ? tab.panes : [{}];
			return { ...tab, panes: panes.map(pane => sanitizePane({ ...pane, indicators: pane?.indicators ?? legacy }, ids)) };
		});
		const live = indicatorIds(migrated);
		for (const id of Object.keys(sizes)) if (!live.has(id)) delete sizes[id];
		return { ...rest, tabs: migrated, paneSizes: sizes };
	}

	const MAX_LAYOUTS = 20;
	const MAX_TEMPLATES = 30;

	function workspaceTabs({ tabs, layouts = [] }) {
		return tabs.concat(layouts.flatMap(layout => layout.tabs));
	}

	const TAB_NAME_LIMIT = 40;

	function cleanTabName(value) {
		if (typeof value !== 'string') return '';
		return value.trim().slice(0, TAB_NAME_LIMIT).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
	}

	/** 작업 공간과 저장한 레이아웃에 같은 탭·칸 검증을 적용한다. */
	function sanitizeTabs(source, reservedTabs) {
		const saved = migrateIndicators(source, reservedTabs);
		const tabIds = new Set(saved.tabs.map(tab => tab.id));
		let serial = 0;
		const tabs = saved.tabs.map(tab => {
			let id = tab.id;
			if (typeof id !== 'string' || !id.trim()) {
				do id = `tab-${ ++serial }`; while (tabIds.has(id));
			}
			const layout = LAYOUTS.includes(tab.layout) ? tab.layout : 1;
			return {
				id,
				name: cleanTabName(tab.name),
				layout,
				orientation: tab.orientation === 'vertical' ? 'vertical' : 'horizontal',
				active: Number.isInteger(tab.active) && tab.active >= 0 && tab.active < layout ? tab.active : 0,
				panes: tab.panes,
			};
		});
		const activeTab = tabs.some(tab => tab.id === saved.activeTab) ? saved.activeTab : tabs[0].id;
		return { tabs, activeTab, paneSizes: saved.paneSizes, syncGroups: sanitizeSyncGroups(source) };
	}

	/** 저장할 때와 불러올 때 모두 원본·다른 저장본의 id를 피하고 부속 관계와 높이를 함께 옮긴다. */
	function copyLayout({ tabs, activeTab, paneSizes, syncGroups }, workspace) {
		const copy = sanitizeTabs({ tabs, activeTab, paneSizes, syncGroups }, workspaceTabs(workspace));
		delete copy.paneSizes.main;
		return copy;
	}

	function sanitizeNamedItems(saved, limit, sanitize) {
		const items = [];
		if (!Array.isArray(saved)) return items;
		for (const entry of saved) {
			if (typeof entry?.id !== 'string' || !entry.id.trim() || typeof entry.name !== 'string' || !entry.name.trim()) continue;
			if (items.some(item => item.id === entry.id)) continue;
			try {
				const data = sanitize(entry);
				if (data) items.push({ id: entry.id, name: entry.name.trim(), ...data });
			}
			catch {
				// 잘못된 한 항목 때문에 다른 저장본이나 작업 공간 전체를 잃지 않는다.
				continue;
			}
			if (items.length === limit) break;
		}
		return items;
	}

	function sanitizeLayouts(saved) {
		return sanitizeNamedItems(saved, MAX_LAYOUTS, entry => {
			const { savedAt, tabs } = entry;
			if (!Number.isFinite(savedAt) || savedAt < 0 || !Array.isArray(tabs) || !tabs.length) return null;
			const ids = new Set();
			for (const tab of tabs) {
				if (typeof tab?.id !== 'string' || !tab.id.trim() || ids.has(tab.id)) return null;
				ids.add(tab.id);
				if (!LAYOUTS.includes(tab.layout) || !Array.isArray(tab.panes) || tab.panes.length < tab.layout) return null;
				if (tab.panes.some(pane => typeof pane?.symbol !== 'string' || !pane.symbol.trim())) return null;
			}
			const layout = sanitizeTabs(entry);
			delete layout.paneSizes.main;
			return { savedAt, ...layout };
		});
	}

	/** 템플릿은 부모의 배열 위치(0부터)를 저장한다. 부속 지표가 앞에 있어도 순서를 유지한다. */
	function templateIndicators(indicators, sizes = {}) {
		const index = new Map(indicators.map((item, i) => [item.id, i]));
		return indicators.map(({ id, companionOf, ...item }) => {
			if (companionOf) item.companionOf = index.get(companionOf);
			if (Number.isFinite(sizes[id]) && sizes[id] > 0) item.size = sizes[id];
			return structuredClone(item);
		});
	}

	function instantiateTemplate(indicators, tabs = [], sizes = {}) {
		const nextId = indicatorIdSource(tabs, undefined, sizes);
		// 항목을 빼기 전의 인덱스로 부모를 찾고, 동기화 후에도 남은 지표만 높이를 옮긴다.
		const ids = indicators.map(() => nextId());
		const list = [];
		const heights = new Map();
		for (const [i, item] of indicators.entries()) {
			if (!IND.byId.has(item?.type)) continue;
			const parentIndex = item.companionOf;
			if (parentIndex !== undefined) {
				const parent = indicators[parentIndex];
				if (!Number.isInteger(parentIndex) || !parent || parent.companionOf !== undefined
					|| !IND.byId.get(parent.type)?.companions?.some(([, type]) => type === item.type)) continue;
			}
			list.push(newIndicator(item.type, { ...item, companionOf: ids[parentIndex] }, ids[i]));
			if (Number.isFinite(item.size) && item.size > 0) heights.set(ids[i], item.size);
		}
		const result = syncIndicatorSets(list, nextId);
		for (const { id } of result) if (heights.has(id)) sizes[id] = heights.get(id);
		return result;
	}

	function sanitizeIndicatorTemplates(saved, hidden = [], reserved = 0) {
		const templates = sanitizeNamedItems(saved, MAX_TEMPLATES + reserved, ({ indicators, deferredIndicators }) => {
			if (!Array.isArray(indicators)) return null;
			// 실행 목록의 부모 번호는 보관 항목을 뺀 위치다. 합친 뒤 원래 위치로 다시 맞춘다.
			const merged = restoreDeferred(indicators, deferredIndicators);
			const positions = new Map(merged.map((item, index) => [item, index]));
			const current = new Set(indicators);
			const all = merged.map(item => {
				if (!Number.isInteger(item?.companionOf) || !current.has(item)) return item;
				return { ...item, companionOf: positions.get(indicators[item.companionOf]) ?? -1 };
			});
			const deferred = [];
			for (const [index, item] of all.entries()) {
				if (typeof item?.type !== 'string' || !item.type.trim()) continue;
				const parent = all[item.companionOf];
				if (item.companionOf !== undefined && (!Number.isInteger(item.companionOf) || !parent || parent.companionOf !== undefined)) continue;
				if (!IND.byId.has(item.type) || (parent && !IND.byId.has(parent.type))) deferred.push({ index, item });
			}
			const sizes = {};
			const list = instantiateTemplate(all, [], sizes);
			if (!list.length && !deferred.length) return null;
			return { indicators: templateIndicators(list, sizes), ...(deferred.length && { deferredIndicators: deferred }) };
		});
		// 빈 템플릿을 적용하면 현재 칸의 지표가 모두 지워지므로 불러올 수 있을 때까지 목록에서 뺀다.
		const visible = [];
		for (const [index, item] of templates.entries()) {
			if (item.indicators.length && visible.length < MAX_TEMPLATES) visible.push(item);
			else hidden.push({ index, item });
		}
		return visible;
	}

	function loadIndicatorLists(saved) {
		const favoriteIndicators = [], deferredFavorites = [], deferredTemplates = [];
		for (const item of restoreDeferred(saved.favoriteIndicators, saved.deferredFavorites)) {
			if (typeof item !== 'string' || !item.trim()) continue;
			if (IND.byId.has(item)) favoriteIndicators.push(item);
			else deferredFavorites.push({ index: favoriteIndicators.length + deferredFavorites.length, item });
		}
		const reserved = Array.isArray(saved.deferredTemplates) ? saved.deferredTemplates : [];
		const templates = restoreDeferred(saved.indicatorTemplates, reserved);
		const indicatorTemplates = sanitizeIndicatorTemplates(templates, deferredTemplates, reserved.length);
		return {
			favoriteIndicators, indicatorTemplates,
			...(deferredFavorites.length && { deferredFavorites }),
			...(deferredTemplates.length && { deferredTemplates }),
		};
	}

	// 열린 저장 폼도 같은 템플릿 목록을 보도록 배열을 유지한다.
	function refreshIndicatorLists(workspace) {
		const lists = loadIndicatorLists(workspace);
		workspace.indicatorTemplates.splice(0, workspace.indicatorTemplates.length, ...lists.indicatorTemplates);
		workspace.favoriteIndicators = lists.favoriteIndicators;
		for (const key of ['deferredFavorites', 'deferredTemplates']) {
			if (lists[key]) workspace[key] = lists[key];
			else delete workspace[key];
		}
	}

	// 탭·칸·저장 레이아웃의 참조를 유지한다.
	function refreshWorkspaceIndicators(workspace, changed) {
		const affected = new Set();
		const nextId = indicatorIdSource(workspaceTabs(workspace));
		// 세트를 먼저 켠 뒤 별도로 등록된 보조 지표는 보류 항목이 없을 수도 있다.
		const usesChanged = entry => entry.indicators.some(item => changed.has(item.type)
			|| IND.byId.get(item.type)?.companions?.some(([key, type]) => item.params[key] && changed.has(type)))
			|| entry.deferredIndicators?.some(({ item }) => changed.has(item.type));
		for (const owner of [workspace, ...workspace.layouts]) {
			for (const tab of owner.tabs) for (const pane of tab.panes) {
				if (!usesChanged(pane)) continue;
				setPaneIndicators(pane, paneIndicators(pane, { nextId, sizes: owner.paneSizes }));
				affected.add(pane);
			}
		}
		const listsChanged = workspace.favoriteIndicators.some(id => changed.has(id))
			|| workspace.deferredFavorites?.some(({ item }) => changed.has(item))
			|| workspace.indicatorTemplates.some(usesChanged)
			|| workspace.deferredTemplates?.some(({ item }) => usesChanged(item));
		if (listsChanged) refreshIndicatorLists(workspace);
		return { affected, listsChanged };
	}

	function registerInterval(id, saved) {
		const frame = PROV.customInterval(id);
		if (!frame || saved.includes(id)) return;
		saved.push(id);
		if (!Object.hasOwn(INTERVAL_SECONDS, id)) {
			INTERVAL_SECONDS[id] = frame.seconds;
			INTERVALS.push([id, frame.label]);
		}
	}

	function loadState() {
		const base = defaultState();
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
			if (!saved || !Array.isArray(saved.tabs) || saved.tabs.length === 0) return base;
			// 탭·레이아웃·지표·알림의 주기 검증보다 먼저 복원한다.
			const customIntervals = [];
			if (Array.isArray(saved.customIntervals)) {
				for (const id of saved.customIntervals) registerInterval(id, customIntervals);
			}
			const layouts = sanitizeLayouts(saved.layouts);
			return {
				customIntervals,
				theme: THEMES.some(([id]) => id === saved.theme) ? saved.theme : 'black',
				chartSettings: sanitizeChartSettings(saved.chartSettings),
				magnet: saved.magnet === true,
				hideDrawings: saved.hideDrawings === true,
				extended: saved.extended === true,
				...loadIndicatorLists(saved),
				...sanitizeTabs(saved),
				layouts,
				activeLayout: layouts.some(layout => layout.id === saved.activeLayout) ? saved.activeLayout : null,
				...loadWatchlists(saved, base),
				alerts: Array.isArray(saved.alerts) ? saved.alerts.map(sanitizeAlert).filter(Boolean) : [],
				alertHistory: Array.isArray(saved.alertHistory) ? saved.alertHistory.filter(item => item
					&& Number.isFinite(item.at) && typeof item.key === 'string' && typeof item.body === 'string').slice(0, 100) : [],
				collapsed: Object.fromEntries(Object.keys(base.collapsed).map(key => [key, saved.collapsed?.[key] === true])),
				drawings: sanitizeDrawings(saved.drawings),
				drawingDefaults: saved.drawingDefaults && typeof saved.drawingDefaults === 'object' ? saved.drawingDefaults : {},
				toolPicks: saved.toolPicks && typeof saved.toolPicks === 'object' ? saved.toolPicks : {},
				symbolMeta: saved.symbolMeta && typeof saved.symbolMeta === 'object' ? saved.symbolMeta : {},
				paper: sanitizePaper(saved.paper),
				// 리플레이 막대를 옮겨 둔 자리(차트 폭·높이에 대한 비율). null이면 아래 가운데.
				replayPos: saved.replayPos && Number.isFinite(saved.replayPos.x) && Number.isFinite(saved.replayPos.y)
					? { x: Math.min(1, Math.max(0, saved.replayPos.x)), y: Math.min(1, Math.max(0, saved.replayPos.y)) }
					: null,
			};
		}
		catch {
			return base;
		}
	}

	const state = loadState();
	const TZ_OFFSET = chartTimezoneOffset(state.chartSettings.timezone);
	PROV.options.extended = state.extended;
	let saveTimer = 0;
	let saveFailed = false;
	// 설정을 가져온 뒤 다시 불러오기 전까지는 지금 상태를 저장하지 않는다.
	let savingFrozen = false;
	// 저장할 때마다 부른다(Gist 자동 동기화).
	let onSave = null;

	function flushSave() {
		clearTimeout(saveTimer);
		saveTimer = 0;
		if (savingFrozen) return false;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
			saveFailed = false;
			return true;
		}
		catch {
			if (!saveFailed) toast('저장 공간이 부족해 마지막 변경을 저장하지 못했습니다');
			saveFailed = true;
			return false;
		}
	}

	function save() {
		clearTimeout(saveTimer);
		if (savingFrozen) return;
		onSave?.();
		saveTimer = setTimeout(flushSave, 200);
	}

	// 앱을 숨길 때 백업 쪽에서 읽기 전에 마지막 변경을 저장한다.
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') flushSave();
	});
	window.addEventListener('pagehide', flushSave);

	const activeTab = () => state.tabs.find(tab => tab.id === state.activeTab);

	// 보고 있는 종목이나 주기가 바뀌면 알린다.
	const changeListeners = [];
	const notifyChange = () => changeListeners.forEach(listener => listener());

	// ---------- 종목 표시와 시세 데이터 ----------

	/** 종목의 표시 정보. 검색에서 고른 종목은 저장해 둔 이름을 쓴다. */
	function symbolInfo(id) {
		return { ...PROV.describe(id), ...(state.symbolMeta[id] ?? {}) };
	}

	/** 화면에 보일 이름. 주식·지수처럼 이름이 있는 종목은 이름을, 코인은 심볼을 쓴다. */
	function symbolTitle(id) {
		const info = symbolInfo(id);
		return info.type === 'crypto' || info.type === 'perp' || !info.name ? info.display : info.name;
	}

	const brokenLogos = new Set();

	/** 종목 로고. 받아 올 이미지가 없거나 받지 못하면 이름 첫 글자로 대신한다. */
	function logo(id, info = symbolInfo(id)) {
		const title = info.type === 'crypto' || info.type === 'perp' || !info.name ? info.display : info.name;
		const node = el('span', { class: 'logo', text: title.replace(/^\^/, '').slice(0, 1).toUpperCase() });
		let hue = 0;
		for (const char of id) hue = (hue * 31 + char.charCodeAt(0)) % 360;
		node.style.background = `hsl(${ hue } 45% 42%)`;
		const candidates = PROV.logos(id, info.base).filter(url => !brokenLogos.has(url));
		const next = () => {
			const url = candidates.shift();
			if (!url) return;
			const image = el('img', { alt: '', referrerpolicy: 'no-referrer' });
			image.addEventListener('load', () => {
				// 투명한 바탕의 어두운 로고도 보이도록 흰 바탕을 깐다.
				node.style.background = '#ffffff';
				node.replaceChildren(image);
			});
			image.addEventListener('error', () => {
				brokenLogos.add(url);
				next();
			});
			image.src = url;
		};
		next();
		return node;
	}

	function decimalsOfNumber(value) {
		const text = Math.abs(value).toFixed(8);
		return text.slice(text.indexOf('.') + 1).replace(/0+$/, '').length;
	}

	function precisionOf(bars) {
		let decimals = 0;
		let top = 0;
		for (const bar of bars.slice(-60)) {
			top = Math.max(top, bar.high);
			for (const value of [bar.open, bar.high, bar.low, bar.close]) decimals = Math.max(decimals, decimalsOfNumber(value));
		}
		// 원화처럼 큰 정수 가격은 소수 자리를 붙이지 않는다.
		return decimals < 2 && top < 1000 ? 2 : decimals;
	}

	// 지표가 위 주기의 봉을 필요로 할 때(매물대·지지저항의 지지·저항) 받아 두는 곳. 종목·주기마다 하나, 5분이 지나면 다시 받는다.
	const basisBars = new Map();
	const BASIS_FRESH_MS = 5 * 60 * 1000;

	/** 위 주기의 봉. 받는 중이면 loading, 받지 못했으면 source가 null이다. 다 받으면 onReady를 부른다. */
	function basisFor(symbol, interval, onReady, minimum = 0, chartInterval) {
		const key = `${ symbol }|${ interval }`;
		// 예를 들어 10분봉은 15분 경계를 걸친다. 이런 봉으로 상위 봉을 덮어쓰지 않는다.
		const independent = Boolean(PROV.customInterval(interval) || PROV.customInterval(chartInterval));
		const freshness = independent ? 15000 : BASIS_FRESH_MS;
		let entry = basisBars.get(key);
		if (!entry || (!entry.loading && (entry.minimum < minimum || Date.now() - entry.at > freshness))) {
			entry = { at: Date.now(), loading: true, minimum: Math.max(minimum, entry?.minimum ?? 0), source: entry?.source ?? null, bars: entry?.bars ?? null, waiting: new Set() };
			const current = entry;
			basisBars.set(key, current);
			const history = current.minimum ? recommendationHistory.get(key) : null;
			const known = history ? mergeCandleHistory(history, current.bars ?? []) : current.bars;
			(current.minimum ? loadHistory(symbol, interval, current.minimum, known) : loadBars(symbol, interval))
				.then(({ bars }) => {
					current.source = IND.source(bars);
					current.bars = bars;
				})
				.catch(() => {})
				.finally(() => {
					current.loading = false;
					current.at = Date.now();
					const waiting = [...current.waiting];
					current.waiting.clear();
					waiting.forEach(callback => callback());
				});
		}
		if (entry.loading) entry.waiting.add(onReady);
		return { interval, independent, source: entry.source, bars: entry.bars, loading: entry.loading && !entry.source };
	}

	/**
	 * 위 주기의 봉에 차트의 최근 봉을 이어 붙인다. 위 주기 봉은 5분마다 다시 받으므로, 그 사이의 실시간 움직임은
	 * 차트 봉으로 마지막 봉을 고치고 새 봉을 만든다.
	 */
	function mergeFrame(frameBars, chartBars, interval) {
		const seconds = INTERVAL_SECONDS[interval];
		const out = frameBars.slice();
		let last = out[out.length - 1];
		if (!last) return out;
		const startIndex = barIndexAt(chartBars, last.time);
		for (let i = Math.max(0, startIndex); i < chartBars.length; i++) {
			const bar = chartBars[i];
			if (bar.time < last.time) continue;
			if (bar.time >= last.time + seconds) {
				const time = last.time + Math.floor((bar.time - last.time) / seconds) * seconds;
				last = { time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume };
				out.push(last);
				continue;
			}
			if (last === frameBars[frameBars.length - 1]) {
				last = { ...last };
				out[out.length - 1] = last;
			}
			last.high = Math.max(last.high, bar.high);
			last.low = Math.min(last.low, bar.low);
			last.close = bar.close;
		}
		return out;
	}

	/** 도형의 봉 번호만 옮긴다. 가격·두께·색·오른쪽 끝(null)은 그대로 둔다. */
	function mapFrameDraw(data, indexAt, seriesAt, def) {
		const indexKeys = new Set(def.drawIndexKeys ?? ['i', 'from', 'to', 'a', 'b', 'index', 'start', 'spans']);
		const seriesKeys = new Set(def.drawSeriesKeys ?? []);
		const visit = (value, key = '', indices = false) => {
			if (value === null || value === undefined) return value;
			const index = indices || indexKeys.has(key);
			if (Array.isArray(value)) {
				if (seriesKeys.has(key)) return seriesAt(value);
				return value.map(item => visit(item, '', index));
			}
			if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, visit(item, name, index)]));
			return index && typeof value === 'number' && Number.isFinite(value) ? indexAt(value) : value;
		};
		return visit(data);
	}

	/** 차트 시각은 공급원 경계에서만 UTC 초로 되돌린다. */
	async function loadTail(id, interval, lastTime) {
		const { provider, code } = PROV.resolve(id);
		const utc = lastTime == null ? undefined : lastTime - TZ_OFFSET;
		let bars = provider.tail ? await provider.tail(code, interval, utc) : (await provider.klines(code, interval, undefined, 3)).bars;
		// 거래소 전용 tail은 이미 초기 범위로 복구한다. 짧은 Yahoo·일반·합성 응답만 다시 받는다.
		// 합성 주기는 하위 봉 수가 다르므로 고정 개수를 지정하지 않고 최초 로딩과 같은 범위를 쓴다.
		if (utc != null && bars.length <= 3 && bars.at(-1)?.time > utc && !bars.some(bar => bar.time === utc)) {
			const recovered = provider.tail && ['OKX', 'OKXF', 'UPBIT', 'BITHUMB'].includes(provider.id);
			if (!recovered || PROV.customInterval(interval)) {
				bars = (await provider.klines(code, interval)).bars;
			}
		}
		return bars.map(bar => ({ ...bar, time: bar.time + TZ_OFFSET }));
	}

	// 같은 종류·종목·봉 주기·조회 간격의 구독만 하나의 타이머를 공유한다.
	const tailPolls = new Map();

	function subscribeTail(kind, symbol, interval, ms, poll) {
		const key = JSON.stringify([kind, symbol, interval, ms]);
		let group = tailPolls.get(key);
		if (!group) {
			const listeners = new Set();
			const timer = setInterval(() => {
				if (document.hidden) return;
				// 이번 주기 안에서만 같은 마지막 봉의 요청을 공유한다.
				const requests = new Map();
				return Promise.allSettled([...listeners].map(listener => listener(requests)));
			}, ms);
			group = { listeners, timer };
			tailPolls.set(key, group);
		}
		group.listeners.add(poll);
		return { close() {
			if (!group.listeners.delete(poll) || group.listeners.size) return;
			clearInterval(group.timer);
			tailPolls.delete(key);
		} };
	}

	function tailRequestKey(symbol, interval, lastTime) {
		return `${ symbol }|${ interval }|${ lastTime }|${ PROV.options?.extended }`;
	}

	// 늦은 응답은 버리고 다음 주기에 재시도할 수 있도록 요청과 복구 대기를 함께 제한한다.
	async function requestTail(requests, symbol, interval, lastTime) {
		const key = tailRequestKey(symbol, interval, lastTime);
		if (requests.has(key)) return requests.get(key);
		let timer;
		const pending = Promise.race([
			loadTail(symbol, interval, lastTime),
			new Promise(resolve => { timer = setTimeout(() => resolve([]), 15000); }),
		]);
		requests.set(key, pending);
		try {
			return await pending;
		}
		finally {
			clearTimeout(timer);
			if (requests.get(key) === pending) requests.delete(key);
		}
	}

	// 복구 후에도 마지막 봉이 없으면 두 이력을 잇지 않는다. 긴 구간은 한 번에 그린다.
	function applyTail(bars, fresh, tick, replace) {
		if (!fresh.length) return;
		const last = bars.at(-1);
		const start = last ? fresh.findIndex(bar => bar.time >= last.time) : 0;
		if (start < 0) return;
		const reset = last && fresh[start].time !== last.time;
		if (reset || fresh.length - start > 3) {
			const next = reset ? [] : bars.slice(0, -1);
			for (let i = reset ? 0 : start; i < fresh.length; i++) next.push({ ...fresh[i] });
			replace(next, reset);
			return;
		}
		for (let i = start; i < fresh.length; i++) tick({ ...fresh[i] });
	}

	/** 봉을 받아 차트 시간(현지 시각 기준)으로 바꾼다. */
	async function loadBars(id, interval, endMs, limit) {
		const { provider, code } = PROV.resolve(id);
		const result = await provider.klines(code, interval, endMs, limit);
		const bars = result.bars.map(bar => ({ ...bar, time: bar.time + TZ_OFFSET }));
		return { bars, precision: result.precision ?? precisionOf(bars) };
	}

	// 최신 공급원 봉을 같은 시각의 캐시보다 우선하고, 차트에서 이미 받은 과거 봉은 그대로 이용한다.
	function mergeCandleHistory(older, recent) {
		const byTime = new Map(older.map(bar => [bar.time, bar]));
		for (const bar of recent) byTime.set(bar.time, bar);
		return [...byTime.values()].sort((a, b) => a.time - b.time);
	}

	async function loadHistory(symbol, interval, minimum, known = []) {
		const { bars: recent, precision } = await loadBars(symbol, interval);
		let bars = mergeCandleHistory(known ?? [], recent);
		const { provider } = PROV.resolve(symbol);
		if (!provider.noPaging) {
			// 공급원당 페이지 크기가 다르므로 실제로 받은 봉 수로 판단한다.
			while (bars.length && bars.length < minimum) {
				const first = bars[0].time;
				let older;
				try {
					const page = await loadBars(symbol, interval, (first - TZ_OFFSET) * 1000 - 1);
					older = page.bars.filter(bar => bar.time < first);
				}
				catch {
					break;
				}
				if (!older.length) break;
				bars = older.concat(bars);
			}
		}
		return { bars, precision };
	}

	function heikinAshi(bars) {
		const out = [];
		for (const bar of bars) {
			const previous = out[out.length - 1];
			const close = (bar.open + bar.high + bar.low + bar.close) / 4;
			const open = previous ? (previous.open + previous.close) / 2 : (bar.open + bar.close) / 2;
			out.push({ time: bar.time, open, high: Math.max(bar.high, open, close), low: Math.min(bar.low, open, close), close });
		}
		return out;
	}

	// 고가~저가만 그리되 자동 눈금에는 양 끝을, 현재가에는 실제 종가를 제공한다.
	function highLowSeries() {
		let data;
		const renderer = {
			draw(target, priceToCoordinate) {
				if (!data?.visibleRange) return;
				const { bars, barSpacing, visibleRange } = data;
				target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio: rx, verticalPixelRatio: ry }) => {
					const width = Math.max(1, Math.floor(barSpacing * rx * 0.65));
					for (let i = visibleRange.from; i < visibleRange.to; i++) {
						const { x, originalData, barColor } = bars[i];
						const high = priceToCoordinate(originalData.high);
						const low = priceToCoordinate(originalData.low);
						if (high === null || low === null) continue;
						const top = Math.round(Math.min(high, low) * ry);
						const bottom = Math.round(Math.max(high, low) * ry);
						context.fillStyle = barColor;
						context.fillRect(Math.round(x * rx - width / 2), top, width, bottom - top + 1);
					}
				});
			},
		};
		return {
			defaultOptions: () => LC.customSeriesDefaultOptions,
			isWhitespace: bar => bar.close === undefined,
			priceValueBuilder: bar => [bar.high, bar.low, bar.close],
			update(next) { data = next; },
			renderer: () => renderer,
		};
	}

	/** time 이하인 마지막 봉의 인덱스. 없으면 -1. */
	function barIndexAt(bars, time) {
		let low = 0;
		let high = bars.length - 1;
		let found = -1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			if (bars[mid].time <= time) {
				found = mid;
				low = mid + 1;
			}
			else {
				high = mid - 1;
			}
		}
		return found;
	}

	// ---------- 표시 형식 ----------

	function formatPrice(price, precision, fixed = false) {
		const size = Math.abs(price);
		const digits = precision ?? (size >= 100 ? 2 : size >= 1 ? 4 : size >= 0.01 ? 5 : 8);
		// 자릿수를 모르는 정수 가격(원화 등)에는 소수 자리를 붙이지 않는다.
		const minimum = precision === undefined && Number.isInteger(price) ? 0 : Math.min(2, digits);
		return price.toLocaleString('ko-KR', { minimumFractionDigits: fixed ? digits : minimum, maximumFractionDigits: digits });
	}

	function formatVolume(volume) {
		if (volume >= 1e9) return `${ (volume / 1e9).toFixed(2) }B`;
		if (volume >= 1e6) return `${ (volume / 1e6).toFixed(2) }M`;
		if (volume >= 1e3) return `${ (volume / 1e3).toFixed(2) }K`;
		return volume.toFixed(2);
	}

	const formatPercent = value => `${ value >= 0 ? '+' : '' }${ value.toFixed(2) }%`;

	function formatChartTime(ms) {
		if (ms == null) return '–';
		const date = new Date(ms + TZ_OFFSET * 1000);
		return Number.isFinite(date.getTime()) ? date.toISOString().slice(11, 19) : '–';
	}

	function cssColors() {
		const style = getComputedStyle(document.documentElement);
		const read = name => style.getPropertyValue(name).trim();
		return {
			panel: read('--panel'),
			muted: read('--muted'),
			grid: read('--grid'),
			border: read('--border'),
			accent: read('--accent'),
			up: read('--up'),
			down: read('--down'),
			warn: read('--warn'),
			text: read('--text'),
			font: style.fontFamily,
		};
	}

	// ---------- 토스트와 팝오버 ----------

	function toast(message) {
		const node = el('div', { class: 'toast', text: message });
		$('toasts').append(node);
		setTimeout(() => node.remove(), 8000);
	}

	const popover = $('popover');
	let refreshIndicatorPicker = null;

	function closePopover() {
		refreshIndicatorPicker = null;
		popover.hidden = true;
		popover.className = 'popover';
		popover.replaceChildren();
	}

	function openPopover(anchor, ...content) {
		refreshIndicatorPicker = null;
		// 모든 창의 오른쪽 위에 닫기 버튼을 둔다. 제목이 있으면 제목 줄에, 검색창으로 시작하면 그 옆에 붙인다.
		const close = el('button', { class: 'pop-close', title: '닫기 (Esc)', 'aria-label': '닫기', text: '×', onclick: closePopover });
		const [first] = content;
		if (first instanceof HTMLElement && first.classList.contains('title')) {
			first.classList.add('with-close');
			first.append(close);
		}
		else if (first instanceof HTMLInputElement) content[0] = el('div', { class: 'pop-head' }, first, close);
		else content.unshift(el('div', { class: 'pop-head' }, close));
		popover.replaceChildren(...content);
		popover.hidden = false;
		const rect = anchor.getBoundingClientRect();
		// 왼쪽 도구 막대의 메뉴는 옆으로, 나머지는 아래로 편다.
		if (popover.classList.contains('indicators')) {
			popover.style.left = `${ Math.max(8, (window.innerWidth - popover.offsetWidth) / 2) }px`;
			popover.style.top = `${ Math.max(8, (window.innerHeight - popover.offsetHeight) / 2) }px`;
			return;
		}
		const beside = popover.classList.contains('toolmenu');
		const left = Math.max(8, Math.min(beside ? rect.right + 6 : rect.left, window.innerWidth - popover.offsetWidth - 8));
		const top = Math.min(beside ? rect.top : rect.bottom + 6, window.innerHeight - popover.offsetHeight - 8);
		popover.style.left = `${ left }px`;
		popover.style.top = `${ Math.max(8, top) }px`;
	}

	function openContextMenu(x, y, items, onEscape) {
		const menu = el('div', { role: 'menu' });
		const buttons = [];
		for (const item of items) {
			if (!item) {
				menu.append(el('div', { role: 'separator' }));
				continue;
			}
			const toggle = typeof item.checked === 'boolean';
			const row = el('button', {
				type: 'button', role: toggle ? 'menuitemcheckbox' : 'menuitem', tabindex: '-1',
				onclick: () => {
					closePopover();
					item.action();
				},
			}, el('span', { text: item.label }));
			row.disabled = Boolean(item.disabled);
			if (toggle) row.setAttribute('aria-checked', String(item.checked));
			if (item.checked) row.append(icon('check'));
			if (item.shortcut) row.append(el('span', { class: 'shortcut', text: item.shortcut }));
			if (!row.disabled) buttons.push(row);
			menu.append(row);
		}
		menu.addEventListener('keydown', (event) => {
			const index = buttons.indexOf(document.activeElement);
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				const step = event.key === 'ArrowDown' ? 1 : -1;
				buttons[(index + step + buttons.length) % buttons.length]?.focus();
			}
			else if (event.key === 'Enter') buttons[index]?.click();
			else if (event.key === 'Escape') {
				closePopover();
				onEscape?.();
			}
			else if (event.key === 'Tab') {
				closePopover();
				return;
			}
			else return;
			event.preventDefault();
			event.stopPropagation();
		});
		popover.className = 'popover context-menu';
		popover.replaceChildren(menu);
		popover.hidden = false;
		popover.style.left = Math.max(8, Math.min(x, window.innerWidth - popover.offsetWidth - 8)) + 'px';
		popover.style.top = Math.max(8, Math.min(y, window.innerHeight - popover.offsetHeight - 8)) + 'px';
		buttons[0]?.focus({ preventScroll: true });
	}

	function closeContextOnScroll(event) {
		if (!popover.classList.contains('context-menu')) return;
		// 작은 화면에서 메뉴 자체를 스크롤해야 아래 항목에 닿을 수 있다.
		if (popover.scrollHeight > popover.clientHeight && event.target instanceof Node && popover.contains(event.target)) return;
		closePopover();
	}
	window.addEventListener('scroll', closeContextOnScroll, true);
	window.addEventListener('wheel', closeContextOnScroll, { capture: true, passive: true });

	// 차트 위의 클릭은 작도 도구가 전파를 막으므로 캡처 단계에서 듣는다.
	document.addEventListener('mousedown', (event) => {
		if (!popover.hidden && !popover.contains(event.target)) closePopover();
	}, true);

	// ----- 설정 창에서 쓰는 입력 요소. onChange(값, 확정 여부) -----

	const field = (label, ...controls) => el('label', { class: 'field' }, el('span', { text: label }), ...controls);

	const credentialField = (label, input) => el('label', { class: 'credential-field' }, el('span', { text: label }), input);

	function serviceHeading(title, badge) {
		return el('h3', { class: 'service-heading' }, el('span', { text: title }), badge);
	}

	function showConnection(badge, connected) {
		badge.className = connected ? 'connection-state connected' : 'connection-state';
		badge.textContent = connected ? '연결됨' : '미연결';
	}

	function listen(input, read, onChange) {
		input.addEventListener('input', () => onChange(read(), false));
		input.addEventListener('change', () => onChange(read(), true));
		return input;
	}

	function colorInput(value, onChange) {
		const input = el('input', { type: 'color', value });
		return listen(input, () => input.value, onChange);
	}

	function numberInput(value, limits, onChange) {
		const input = el('input', { type: 'number', value: String(value), step: String(limits.step ?? 1) });
		if (limits.min !== undefined) input.min = String(limits.min);
		if (limits.max !== undefined) input.max = String(limits.max);
		return listen(input, () => Number(input.value), onChange);
	}

	function selectInput(value, options, onChange) {
		const input = el('select', {}, ...options.map(([id, label]) => el('option', { value: String(id), text: label })));
		input.value = String(value);
		input.addEventListener('change', () => onChange(input.value, true));
		return input;
	}

	function checkInput(value, onChange) {
		const input = el('input', { type: 'checkbox' });
		input.checked = value;
		input.addEventListener('change', () => onChange(input.checked, true));
		return input;
	}

	const WIDTH_OPTIONS = [1, 2, 3, 4, 5].map(width => [width, `${ width }px`]);
	const DASH_OPTIONS = [['solid', '실선'], ['dashed', '파선'], ['dotted', '점선']];

	// ---------- 종목 검색 ----------

	const SEARCH_TABS = [['all', '전체'], ['crypto', '코인'], ['derivs', '선물'], ['stock', '주식'], ['fund', '펀드'], ['index', '지수'], ['fx', '환율']];
	const TYPE_LABELS = { crypto: '코인 현물', perp: '코인 선물', stock: '주식', fund: '펀드', index: '지수', fx: '환율', futures: '선물' };
	const COIN_KINDS = [['all', '현물+선물'], ['crypto', '현물'], ['perp', '무기한 선물']];
	const EXCHANGE_GROUPS = ['Binance', 'Upbit', 'Bithumb', 'Bybit', 'OKX'];
	const QUOTE_RANK = { USDT: 0, KRW: 0, USD: 1, USDC: 2, BTC: 3 };
	const POPULAR_COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'TRX', 'AVAX', 'LINK', 'SUI', 'DOT', 'LTC', 'BCH', 'SHIB', 'PEPE'];
	// 검색어 없이 열었을 때 보여 주는 종목.
	const DEFAULT_PICKS = [
		'BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'UPBIT:KRW-BTC', 'UPBIT:KRW-ETH', 'BINANCEF:BTCUSDT',
		'YAHOO:005930.KS', 'YAHOO:000660.KS', 'YAHOO:AAPL', 'YAHOO:NVDA', 'YAHOO:TSLA',
		'YAHOO:^KS11', 'YAHOO:^KQ11', 'YAHOO:^GSPC', 'YAHOO:^IXIC', 'YAHOO:KRW=X', 'YAHOO:JPYKRW=X',
		'YAHOO:GC=F', 'YAHOO:CL=F', 'YAHOO:ES=F', 'YAHOO:NQ=F',
	];
	const SEARCH_PAGE = 100;

	/** 코인 탭은 현물과 무기한 선물을 함께 보여 주고 kind로 거른다. 무기한 선물은 선물 탭에도 나온다. */
	function inSearchTab(item, tab, kind) {
		if (tab === 'all') return true;
		if (tab === 'crypto') return kind === 'all' ? item.type === 'crypto' || item.type === 'perp' : item.type === kind;
		if (tab === 'derivs') return item.type === 'perp' || item.type === 'futures';
		return item.type === tab;
	}

	/** 종목 검색 창. 줄을 누르면 onPick으로 넘기고, 별을 누르면 창을 닫지 않고 관심종목에 넣거나 뺀다. */
	function openSymbolPicker(anchor, onPick, initial = '', onBack = null) {
		const input = el('input', { type: 'text', placeholder: '종목 검색 (예: BTC, 비트코인, 삼성전자, AAPL, 코스피, 달러)', spellcheck: 'false' });
		const tabs = el('div', { class: 'chips' });
		const exchanges = el('div', { class: 'chips' });
		const options = el('div', { class: 'options' });
		const providerOrder = new Map(PROV.list.map((provider, i) => [provider.id, i]));
		let tab = 'all';
		let kind = 'all';
		let group = 'all';
		let items = [...PROV.curated];
		let remote = [];
		let matches = [];
		let timer = 0;
		let shownKey = '';
		let pending = PROV.list.length;
		const total = el('p', { class: 'hint total' });

		const remember = (item) => {
			state.symbolMeta[item.id] = { display: item.display, name: item.name, type: item.type, exch: item.exch };
			if (item.base) state.symbolMeta[item.id].base = item.base;
			if (item.quote) state.symbolMeta[item.id].quote = item.quote;
			if (Number.isInteger(item.quantityPrecision)) state.symbolMeta[item.id].quantityPrecision = item.quantityPrecision;
		};
		const pick = (item) => {
			remember(item);
			save();
			closePopover();
			onPick(item.id);
		};
		const option = (item) => {
			const star = watchStar(item.id, () => remember(item));
			return el('div', { class: 'option sym-option', role: 'button', onclick: () => pick(item) },
				logo(item.id, item),
				el('b', { text: item.display }),
				el('span', { class: 'ind-desc', text: item.name }),
				el('span', { class: 'tag', text: TYPE_LABELS[item.type] ?? '' }),
				el('span', { class: 'badge', text: item.exch }),
				star);
		};

		/** 검색어와 얼마나 잘 맞는지. 맞지 않으면 null. */
		const score = (item, upper, lower) => {
			const display = item.display.toUpperCase().replace('.P', '');
			const base = (item.base ?? display).toUpperCase();
			const name = item.name.toLowerCase();
			let match;
			if (!upper) match = 0;
			else if (base === upper || display === upper || name === lower) match = 0;
			else if (base.startsWith(upper) || display.startsWith(upper) || name.startsWith(lower)) match = 1;
			else if (display.includes(upper) || name.includes(lower)) match = 2;
			else return null;
			const popular = item.base ? POPULAR_COINS.indexOf(base) : -1;
			return [
				match,
				popular < 0 ? POPULAR_COINS.length : popular,
				// 같은 이름이면 현물·주식을 무기한 선물보다 먼저 보여 준다.
				item.type === 'perp' ? 1 : 0,
				item.quote ? QUOTE_RANK[item.quote] ?? 4 : 0,
				providerOrder.get(item.provider) ?? 99,
				// 검색어가 없으면 목록에 넣어 둔 순서를 그대로 쓴다.
				upper ? item.display.length : 0,
			];
		};

		const renderChips = () => {
			tabs.replaceChildren(...SEARCH_TABS.map(([id, label]) => el('button', {
				class: `chip-btn${ id === tab ? ' on' : '' }`,
				text: label,
				onclick: () => {
					tab = id;
					if (!['all', 'crypto', 'derivs'].includes(tab)) group = 'all';
					render();
				},
			})));
			exchanges.hidden = !['all', 'crypto', 'derivs'].includes(tab);
			const chip = (label, on, onclick) => el('button', { class: `chip-btn small${ on ? ' on' : '' }`, text: label, onclick });
			exchanges.replaceChildren(
				...(tab === 'crypto' ? [...COIN_KINDS.map(([id, label]) => chip(label, id === kind, () => {
					kind = id;
					render();
				})), el('span', { class: 'chip-gap' })] : []),
				...[['all', '모든 거래소'], ...EXCHANGE_GROUPS.map(name => [name, name])].map(([id, label]) => chip(label, id === group, () => {
					group = id;
					render();
				})));
		};

		const render = () => {
			renderChips();
			const raw = input.value.trim();
			const upper = raw.toUpperCase().replace(/[\s/-]/g, '');
			const lower = raw.toLowerCase();
			// 검색어 없이 전체를 볼 때는 자주 찾는 종목을 맨 위에 둔다.
			const picks = !raw && tab === 'all' && group === 'all' ? DEFAULT_PICKS.map(id => ({ id, ...symbolInfo(id) })) : [];
			const seen = new Set(picks.map(item => item.id));
			const scored = [];
			for (const item of [...items, ...remote]) {
				if (seen.has(item.id) || !inSearchTab(item, tab, kind) || (group !== 'all' && item.group !== group)) continue;
				seen.add(item.id);
				const rank = score(item, upper, lower);
				if (rank) scored.push([rank, item]);
			}
			scored.sort(([a], [b]) => {
				for (let i = 0; i < a.length; i++) {
					if (a[i] !== b[i]) return a[i] - b[i];
				}
				return 0;
			});
			matches = picks.concat(scored.map(([, item]) => item));

			// 목록은 전부 담되, 화면에는 스크롤하는 만큼만 그린다. 조건이 그대로면 보던 위치를 지킨다.
			const key = `${ raw }|${ tab }|${ kind }|${ group }`;
			const keep = key === shownKey ? Math.max(SEARCH_PAGE, options.querySelectorAll('.sym-option').length) : SEARCH_PAGE;
			const top = key === shownKey ? options.scrollTop : 0;
			shownKey = key;
			options.replaceChildren();
			if (matches.length === 0) options.append(el('p', { class: 'hint', text: '일치하는 종목이 없습니다. 해외 주식은 영문 이름이나 티커로 찾아 보세요.' }));
			showMore(keep);
			options.scrollTop = top;
			const loading = pending > 0 ? ' · 거래소 목록을 받는 중…' : '';
			const limited = ['stock', 'fund', 'index', 'fx'].includes(tab) || tab === 'all' ? ' · 주식·펀드는 주요 종목만 목록에 있고, 나머지는 영문 이름이나 티커로 검색합니다.' : '';
			total.textContent = `${ matches.length.toLocaleString('ko-KR') }개${ loading }${ limited }`;
		};

		/** 아직 그리지 않은 결과를 count개 더 그린다. */
		const showMore = (count) => {
			const from = options.querySelectorAll('.sym-option').length;
			options.append(...matches.slice(from, from + count).map(option));
		};
		options.addEventListener('scroll', () => {
			if (options.scrollTop + options.clientHeight >= options.scrollHeight - 200) showMore(SEARCH_PAGE);
		});

		input.addEventListener('input', () => {
			render();
			clearTimeout(timer);
			const query = input.value.trim();
			// 주식·지수·환율은 미리 넣어 둔 목록 밖의 종목도 원격 검색으로 찾는다 (영문·숫자만).
			if (!query || !/^[\x20-\x7e]+$/.test(query)) return;
			timer = setTimeout(async() => {
				try {
					const found = await PROV.searchRemote(query);
					if (input.value.trim() !== query || !popover.contains(input)) return;
					remote = found;
					render();
				}
				catch {
					// 원격 검색이 실패해도 목록 검색은 계속 쓸 수 있다.
				}
			}, 300);
		});
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' && matches[0]) pick(matches[0]);
		});

		popover.className = 'popover search';
		input.value = initial;
		render();
		openPopover(anchor, input, tabs, exchanges, total, options,
			onBack ? el('button', { class: 'text-btn', text: '알림으로 돌아가기', onclick: onBack })
				: el('p', { class: 'hint', text: '줄을 누르면 차트에 바로 띄웁니다. ☆는 관심종목에 넣거나 뺍니다. 차트 화면에서 글자를 치거나 / 를 눌러도 이 창이 열립니다.' }));
		input.focus();
		if (initial) input.dispatchEvent(new Event('input'));
		for (const provider of PROV.list) {
			PROV.catalog(provider).finally(() => {
				pending--;
				if (popover.contains(input)) render();
			});
			PROV.catalog(provider).then((list) => {
				if (list.length === 0 || !popover.contains(input)) return;
				items = items.concat(list);
				render();
			});
		}
	}

	// ---------- 실시간 시세 (관심종목, 종목 정보, 알림) ----------

	const ticker = {
		prices: new Map(),
		streams: new Map(),
		polls: new Map(),
		yahooLimit: 4,
		yahooSlowGap: 1250, // 화면 밖 순환 조회는 분당 최대 48건

		wanted() {
			const wanted = new Set(currentWatchlist().symbols);
			for (const alert of state.alerts) {
				if (alert.active) wanted.add(alert.symbol);
			}
			const tab = activeTab();
			for (const pane of tab.panes.slice(0, tab.layout)) wanted.add(pane.symbol);
			return wanted;
		},

		/** 필요한 종목을 공급원별로 나눠, 스트림이 있으면 구독하고 없으면 주기적으로 받는다. */
		sync() {
			const byProvider = new Map();
			for (const id of this.wanted()) {
				const target = PROV.resolve(id);
				if (!target) continue;
				if (!byProvider.has(target.provider)) byProvider.set(target.provider, []);
				byProvider.get(target.provider).push(target.code);
			}
			for (const provider of PROV.list) {
				const codes = byProvider.get(provider) ?? [];
				if (provider.quoteStream) this.syncStream(provider, codes);
				else this.syncPoll(provider, codes);
			}
			refreshConnection();
		},

		syncStream(provider, codes) {
			let stream = this.streams.get(provider.id);
			if (!stream) {
				if (codes.length === 0) return;
				stream = { up: null, feed: null };
				this.streams.set(provider.id, stream);
				stream.feed = provider.quoteStream(
					(code, quote) => this.onQuote(`${ provider.id }:${ code }`, quote),
					(up) => {
						stream.up = up;
						refreshConnection();
					});
			}
			stream.feed.set(codes);
		},

		syncPoll(provider, codes) {
			let poll = this.polls.get(provider.id);
			// Yahoo만 종목마다 별도 요청을 보낸다. 묶음 조회와 스트림은 그대로 둔다.
			if (provider.id === 'YAHOO') {
				if (!poll) {
					if (!codes.length) return;
					const refresh = () => this.pollYahoo(provider, poll);
					poll = { codes: new Set(), last: new Map(), pending: new Set(),
						visible: currentWatchlist.observeVisible(refresh), nextSlow: Date.now() + this.yahooSlowGap };
					this.polls.set(provider.id, poll);
					document.addEventListener('visibilitychange', refresh);
					window.addEventListener('pageshow', refresh);
				}
				poll.codes = new Set(codes);
				for (const code of poll.last.keys()) {
					if (!poll.codes.has(code) && !poll.pending.has(code)) poll.last.delete(code);
				}
				this.pollYahoo(provider, poll);
				return;
			}
			if (!poll) {
				if (codes.length === 0) return;
				poll = { codes: [], busy: false };
				this.polls.set(provider.id, poll);
				setInterval(() => this.poll(provider, poll), provider.quoteMs);
			}
			const fresh = codes.some(code => !poll.codes.includes(code));
			poll.codes = codes;
			if (fresh) this.poll(provider, poll);
		},

		async poll(provider, poll) {
			if (provider.id === 'YAHOO') return this.pollYahoo(provider, poll);
			if (poll.busy || poll.codes.length === 0) return;
			let codes = poll.codes;
			const now = Date.now();
			if (document.hidden) {
				// 화면이 안 보이면 켜진 가격·작도 알림에 필요한 시세만 느리게 받는다.
				const symbols = new Set(state.alerts.filter(alert => alert.active && (alert.kind === 'price' || alert.kind === 'drawing')).map(alert => alert.symbol));
				codes = codes.filter(code => symbols.has(`${ provider.id }:${ code }`));
				if (codes.length === 0 || now - (poll.lastAt ?? -Infinity) < Math.max(provider.quoteMs * 2, 10000)) return;
			}
			poll.lastAt = now;
			poll.busy = true;
			try {
				for (const [code, quote] of await provider.quotes(codes)) this.onQuote(`${ provider.id }:${ code }`, quote);
			}
			catch {
				// 다음 주기에 다시 시도한다.
			}
			finally {
				poll.busy = false;
			}
		},

		// 응답·스크롤·복귀마다 현재 필요한 종목만 다시 고른다. 이전 목록의 대기열은 남기지 않는다.
		pollYahoo(provider, poll) {
			clearTimeout(poll.timer);
			if (!poll.codes.size || poll.pending.size >= this.yahooLimit) return;
			const now = Date.now();
			const hidden = document.hidden;
			const open = !hidden && !state.collapsed.watchlist;
			const fast = new Set();
			for (const alert of state.alerts) {
				if (alert.active && (!hidden || alert.kind === 'price' || alert.kind === 'drawing')) fast.add(alert.symbol);
			}
			if (!hidden) {
				const tab = activeTab();
				for (const pane of tab.panes.slice(0, tab.layout)) fast.add(pane.symbol);
			}
			if (open) {
				for (const id of poll.visible ?? currentWatchlist().symbols) fast.add(id);
			}
			let next = Infinity;
			const ready = [];
			for (const id of fast) {
				const target = PROV.resolve(id);
				if (target?.provider !== provider || !poll.codes.has(target.code) || poll.pending.has(target.code)) continue;
				const due = (poll.last.get(target.code) ?? -Infinity) + provider.quoteMs * (hidden ? 2 : 1);
				if (due > now) next = Math.min(next, due);
				else ready.push({ code: target.code, due });
			}
			// 응답이 한 주기보다 느려도 먼저 요청한 네 종목만 반복하지 않는다.
			for (const { code } of ready.sort((a, b) => a.due - b.due)) {
				this.fetchYahoo(provider, poll, code, now);
				if (poll.pending.size >= this.yahooLimit) return;
			}

			// 화면 밖은 오래된 순으로 2분 이상 간격을 둔다. 숫자 정렬의 최초 비교값만 빨리 채운다.
			// 느린 요청끼리 네 자리를 전부 차지하지 않게 한 자리는 비워 둔다.
			if (open && poll.pending.size < this.yahooLimit - 1) {
				const sorting = ['price', 'change'].includes(currentWatchlist().sort?.key);
				let oldest = Infinity, candidate;
				for (const code of poll.codes) {
					if (poll.pending.has(code) || fast.has(`YAHOO:${ code }`)) continue;
					const at = poll.last.get(code) ?? -Infinity;
					if (at < oldest) {
						oldest = at;
						candidate = code;
						if (oldest === -Infinity) break;
					}
				}
				if (candidate) {
					const due = sorting && oldest === -Infinity ? now : Math.max(poll.nextSlow, oldest + 120000);
					if (due > now) next = Math.min(next, due);
					else {
						this.fetchYahoo(provider, poll, candidate, now);
						poll.nextSlow = now + this.yahooSlowGap;
						next = Math.min(next, sorting ? now : poll.nextSlow);
					}
				}
			}
			if (Number.isFinite(next)) poll.timer = setTimeout(() => this.pollYahoo(provider, poll), next - now);
		},

		async fetchYahoo(provider, poll, code, now) {
			poll.pending.add(code);
			poll.last.set(code, now);
			try {
				const quotes = await provider.quotes([code]);
				if (poll.codes.has(code) && quotes.length) this.onQuote(`YAHOO:${ code }`, quotes[0][1]);
			}
			catch {
				// 한 종목의 오류는 다음 갱신 때 다시 시도한다.
			}
			finally {
				poll.pending.delete(code);
				if (!poll.codes.has(code)) poll.last.delete(code);
				this.pollYahoo(provider, poll);
			}
		},

		onQuote(id, quote) {
			this.prices.set(id, quote);
			updateWatchRow(id);
			if (id === activePane()?.cfg.symbol) renderDetail();
			checkAlerts(id, quote.price);
		},
	};

	function refreshConnection() {
		const providers = new Set([...ticker.wanted()].map(id => PROV.resolve(id)?.provider).filter(Boolean));
		const streams = [...providers].filter(provider => provider.quoteStream).map(provider => ticker.streams.get(provider.id));
		const down = streams.some(stream => stream?.up === false);
		const pending = streams.some(stream => stream?.up == null);
		const tab = activeTab();
		const compares = tab.panes.slice(0, tab.layout).some(pane => pane.compare?.length);
		const custom = tab.panes.slice(0, tab.layout).some(pane => PROV.customInterval(pane.interval));
		const periodic = custom || compares || [...providers].some(provider => !provider.quoteStream);
		const node = $('conn');
		node.className = down ? 'conn down' : pending ? 'conn' : 'conn up';
		node.textContent = down ? '연결 끊김' : pending ? '연결 중' : periodic ? '주기 갱신' : '실시간';
		const details = [...providers].map(provider => provider.quoteStream ? provider.label + ' 웹소켓'
			: provider.label + ' 시세 약 ' + provider.quoteMs / 1000 + '초마다 갱신' + (provider.id === 'YAHOO' ? ' (지연 시세)' : ''));
		if (compares) details.push('비교 차트 약 5초마다 갱신');
		if (custom) details.push('사용자 주기는 하위 봉을 합쳐 약 3초마다 갱신 (Yahoo 10초)');
		node.title = details.join(' · ');
	}

	function renderDetail() {
		const symbol = activePane()?.cfg.symbol;
		const quote = symbol ? ticker.prices.get(symbol) : undefined;
		const info = symbol ? symbolInfo(symbol) : null;
		const head = $('detail-symbol');
		if (head.dataset.symbol !== symbol) {
			head.dataset.symbol = symbol ?? '';
			head.replaceChildren(...(symbol ? [logo(symbol), symbolTitle(symbol)] : []));
		}
		$('detail-sub').textContent = info ? `${ info.display } · ${ info.exch }${ PROV.resolve(symbol).provider.realtime ? '' : ' · 주기적 갱신' }` : '';
		$('detail-price').textContent = quote ? formatPrice(quote.price) : '–';
		$('detail-change').textContent = quote ? formatPercent(quote.change) : '';
		$('detail-change').className = `change ${ quote && quote.change < 0 ? 'down' : 'up' }`;
		$('detail-price').className = `price ${ quote && quote.change < 0 ? 'down' : 'up' }`;
		const optional = (value, format) => (quote && Number.isFinite(value) ? format(value) : '–');
		$('detail-high').textContent = optional(quote?.high, formatPrice);
		$('detail-low').textContent = optional(quote?.low, formatPrice);
		$('detail-turnover').textContent = optional(quote?.turnover, formatVolume);
		renderSide();
	}

	// ---------- 수익률과 관련 뉴스 (오른쪽 패널) ----------
	// 종목마다 일봉·월봉·뉴스를 한 번 받아 두고 10분이 지나면 다시 받는다. 마지막 값은 실시간 가격으로 바꿔 계산한다.

	const sideData = new Map();
	const SIDE_FRESH_MS = 10 * 60 * 1000;
	let sideNewsShown = null;
	let performanceShown = null;

	function renderPanelCollapse() {
		for (const panel of document.querySelectorAll('.side [data-panel]')) {
			const collapsed = state.collapsed[panel.dataset.panel];
			panel.classList.toggle('collapsed', collapsed);
			panel.querySelector('.panel-toggle').setAttribute('aria-expanded', String(!collapsed));
			panel.querySelector('.panel-chevron').textContent = collapsed ? '▸' : '▾';
		}
	}

	for (const panel of document.querySelectorAll('.side [data-panel]')) {
		panel.querySelector('h2').addEventListener('click', (event) => {
			if (event.target.closest('button:not(.panel-toggle), select')) return;
			const key = panel.dataset.panel;
			state.collapsed[key] = !state.collapsed[key];
			renderPanelCollapse();
			save();
		});
	}
	renderPanelCollapse();

	function sideEntry(id) {
		let entry = sideData.get(id);
		if (!entry || (!entry.loading && Date.now() - entry.at > SIDE_FRESH_MS)) {
			entry = { at: Date.now(), loading: true, daily: entry?.daily ?? null, monthly: entry?.monthly ?? null, news: entry?.news ?? null };
			sideData.set(id, entry);
			const current = entry;
			// 뉴스는 한국어 기사(Google 뉴스)를 먼저 찾고, 없으면 Yahoo의 영어 기사로 대신한다.
			const news = PROV.koreanNews(id, symbolInfo(id).name, symbolInfo(id).base)
				.catch(() => [])
				.then(items => (items.length ? items : PROV.news(id, symbolInfo(id).base)));
			Promise.allSettled([loadBars(id, '1d'), loadBars(id, '1M'), news]).then(([daily, monthly, news]) => {
				if (daily.status === 'fulfilled') current.daily = daily.value.bars;
				if (monthly.status === 'fulfilled') current.monthly = monthly.value.bars;
				if (news.status === 'fulfilled') current.news = news.value;
				else current.news ??= [];
				current.loading = false;
				current.at = Date.now();
				renderSide();
			});
		}
		return entry;
	}

	function renderSide() {
		const id = activePane()?.cfg.symbol;
		if (!id) return;
		const entry = sideEntry(id);
		renderPerformance(id, entry);
		// 뉴스는 받은 목록이 바뀔 때만 다시 그린다(시세가 올 때마다 그리지 않는다).
		if (sideNewsShown !== entry.news || !entry.news) {
			renderNews(entry);
			sideNewsShown = entry.news;
		}
	}

	const signedCell = (label, value, title = '') => el('div', { class: 'perf-cell', title },
		el('small', { text: label }),
		el('b', { class: value === null ? '' : value >= 0 ? 'up' : 'down', text: value === null ? '–' : formatPercent(value * 100) }));

	/** 기간별(1주~3년, 연초 이후)과 최근 12개월 수익률. */
	function renderPerformance(id, entry) {
		const nowMs = Date.now();
		// 시세만 바뀌면 1초에 한 번, 종목이나 받은 데이터가 바뀌면 바로 그린다.
		if (performanceShown?.id === id && performanceShown.daily === entry.daily && performanceShown.monthly === entry.monthly
			&& performanceShown.loading === entry.loading && nowMs - performanceShown.at < 1000) return;
		performanceShown = { id, daily: entry.daily, monthly: entry.monthly, loading: entry.loading, at: nowMs };
		const box = $('perf');
		const daily = entry.daily;
		if (!daily?.length) {
			box.replaceChildren(el('p', { class: 'empty', text: entry.loading ? '불러오는 중…' : '수익률을 계산할 봉을 받지 못했습니다.' }));
			return;
		}
		const last = ticker.prices.get(id)?.price ?? daily[daily.length - 1].close;
		// 기준은 지금 시각이다(Yahoo 일봉은 하루이틀 늦게 올라오기도 한다).
		const now = Date.now() / 1000 + TZ_OFFSET;
		const monthly = entry.monthly ?? [];
		// days일 전 그날의 종가. 일봉이 모자라면(Upbit은 200일) 1년 이상은 월봉으로 어림한다.
		const before = (days) => {
			const index = barIndexAt(daily, now - days * 86400);
			if (index >= 0 && (index < daily.length - 1 || days <= 7)) return daily[index].close;
			const months = Math.round(days / 30.4);
			if (days >= 365 && monthly.length > months) return monthly[monthly.length - 1 - months].close;
			return null;
		};
		const change = reference => (reference ? last / reference - 1 : null);
		// 연초 이후: 지난해 마지막 일봉 종가 대비.
		const year = new Date().getFullYear();
		const yearStart = new Date(year, 0, 1).getTime() / 1000 + TZ_OFFSET;
		const lastOfYear = barIndexAt(daily, yearStart - 1);
		// 일봉이 올해 안쪽까지만 있으면(Upbit은 200일) 월봉의 지난해 12월 종가로 대신한다.
		// 월봉 시각은 거래소 현지 1일 0시라 반나절 더해 그 달로 읽는다.
		const december = monthly.find((bar) => {
			const date = new Date((bar.time - TZ_OFFSET + 43200) * 1000);
			return date.getUTCFullYear() === year - 1 && date.getUTCMonth() === 11;
		});
		const yearReference = lastOfYear >= 0 && lastOfYear < daily.length - 1 ? daily[lastOfYear].close : december?.close ?? null;
		const periods = [
			['1주', change(before(7))],
			['1개월', change(before(30))],
			['3개월', change(before(91))],
			['6개월', change(before(182))],
			['연초 이후', change(yearReference)],
			['1년', change(before(365))],
			['3년', change(before(1095))],
		];
		const rows = [el('div', { class: 'perf-grid' }, ...periods.map(([label, value]) => signedCell(label, value)))];
		if (monthly.length > 1) {
			const months = [];
			for (let i = Math.max(1, monthly.length - 12); i < monthly.length; i++) {
				const close = i === monthly.length - 1 ? last : monthly[i].close;
				// 월봉 시각은 거래소 현지 1일 0시라 UTC로는 전날일 수 있다(한국은 전날 15시). 반나절 더해 그 달로 읽는다.
				const date = new Date((monthly[i].time - TZ_OFFSET + 43200) * 1000);
				const label = `${ String(date.getUTCFullYear()).slice(2) }.${ String(date.getUTCMonth() + 1).padStart(2, '0') }`;
				months.push(signedCell(i === monthly.length - 1 ? `${ label } 진행` : label, close / monthly[i - 1].close - 1, '전월 종가 대비'));
			}
			rows.push(el('div', { class: 'perf-sub', text: '월별 (전월 종가 대비, 최근 달부터)' }), el('div', { class: 'perf-grid months' }, ...months.reverse()));
		}
		box.replaceChildren(...rows);
	}

	/** 몇 분 전, 몇 시간 전, 며칠 전. */
	function ago(seconds) {
		const passed = Math.max(0, Date.now() / 1000 - seconds);
		if (passed < 3600) return `${ Math.max(1, Math.round(passed / 60)) }분 전`;
		if (passed < 86400) return `${ Math.round(passed / 3600) }시간 전`;
		if (passed < 30 * 86400) return `${ Math.round(passed / 86400) }일 전`;
		return new Date(seconds * 1000).toLocaleDateString('ko-KR');
	}

	function renderNews(entry) {
		const list = $('news');
		if (!entry.news) {
			list.replaceChildren(el('li', { class: 'empty', text: '불러오는 중…' }));
			return;
		}
		if (entry.news.length === 0) {
			list.replaceChildren(el('li', { class: 'empty', text: '최근 뉴스를 찾지 못했습니다.' }));
			return;
		}
		// 이 종목과 관련된 기사만 보여 준다. 하나도 없으면 검색 결과를 그대로 보여 주고 그렇다고 알린다.
		const related = entry.news.filter(item => item.related);
		const shown = related.length ? related : entry.news;
		const note = related.length ? [] : [el('li', { class: 'empty', text: '이 종목을 직접 다룬 기사를 찾지 못해 검색 결과를 그대로 보여 줍니다.' })];
		list.replaceChildren(...note, ...shown.slice(0, 12).map(item => el('li', { class: 'news-row' },
			item.link
				? el('a', { href: item.link, target: '_blank', rel: 'noopener', text: item.title })
				: el('span', { text: item.title }),
			el('small', { text: `${ item.publisher ? `${ item.publisher } · ` : '' }${ ago(item.time) }` }))));
	}

	$('news-refresh').append(icon('refresh'));
	$('news-refresh').addEventListener('click', () => {
		const id = activePane()?.cfg.symbol;
		if (!id) return;
		sideData.delete(id);
		sideNewsShown = null;
		renderSide();
	});

	// ---------- 관심종목 ----------

	const { currentWatchlist, watchStar, updateWatchRow, renderWatchlist } = window.ChartDeskWatchlist({
		state, save, newWatchlist, WATCH_COLUMNS, WATCH_FLAGS,
		$, el, icon, field, checkInput, openPopover, closePopover, openPresetDialog, openSymbolPicker,
		symbolTitle, symbolInfo, logo, formatPrice, formatPercent,
		showSymbol: symbol => setSymbol(activePane(), symbol),
		prices: ticker.prices, syncQuotes: () => ticker.sync(), requestFrame: requestAnimationFrame,
	});

	// ---------- 알림 ----------

	// 조건을 바꿀 때 객체도 교체한다. 이전 조건의 비동기 조회 결과가 새 알림을 울리지 않게 한다.
	function putAlert(rule, { existing, message = '', expiresAt = null, paused = false } = {}) {
		const index = existing ? state.alerts.indexOf(existing) : state.alerts.length;
		if (index < 0) return;
		const next = { ...rule, id: existing?.id ?? uid(), message, expiresAt, paused, active: !paused,
			triggeredAt: null, createdAt: Math.max(Date.now(), (existing?.createdAt ?? 0) + 1) };
		state.alerts[index] = next;
		alertsChanged();
		if (next.kind === 'cond' && next.active) {
			nextCondCheck.delete(`${ next.symbol }|${ next.interval }`);
			checkCondAlerts();
		}
	}

	function addAlert(symbol, price, lastPrice, options) {
		const direction = options?.direction ?? (price >= lastPrice ? 'above' : 'below');
		putAlert({ kind: 'price', symbol, price, direction }, options);
	}

	function addCondAlert(symbol, interval, cond, frequency, options) {
		// 추천 탭은 기존 반복 체크박스를 사용한다.
		if (typeof frequency === 'boolean') frequency = frequency ? 'close' : 'once';
		putAlert({ kind: 'cond', symbol, interval, cond, ...conditionFrequency(cond, frequency), checked: null }, options);
	}

	function addDrawingAlert(symbol, drawingId, op, options) {
		const drawing = findDrawing(symbol, drawingId);
		if (!drawing || !drawingVisible(drawing) || !ALERTABLE_DRAWINGS.has(drawing.type)) return;
		putAlert({ kind: 'drawing', symbol, drawingId, op }, options);
	}

	function toggleAlert(alert) {
		const index = state.alerts.indexOf(alert);
		if (index < 0 || alert.unavailable || alertExpired(alert)) return;
		if (alert.active) state.alerts[index] = { ...alert, paused: true, active: false };
		else {
			const { message, expiresAt } = alert;
			putAlert({ ...alert, checked: null }, { existing: alert, message, expiresAt });
			return;
		}
		alertsChanged();
	}

	function alertExpired(alert, now = Date.now()) {
		return alert.expiresAt != null && alert.expiresAt <= now && !(alert.triggeredAt && !alert.repeat && !alert.active);
	}

	function expireAlerts() {
		let changed = false;
		for (const alert of state.alerts) {
			if ((alert.active || alert.paused) && alertExpired(alert)) {
				alert.active = alert.paused = false;
				changed = true;
			}
		}
		if (changed) alertsChanged();
	}

	// 가격이 닿는지 볼 수 있는 작도: 수평선, 수평 레이, 추세선 종류.
	const ALERTABLE_DRAWINGS = new Set(['hline', 'hray', 'line']);
	const findDrawing = (symbol, id) => drawingsFor(symbol).find(drawing => drawing.id === id);
	const drawingVisible = drawing => !state.hideDrawings && !drawing.hidden;

	/** 작도의 그 시각(UTC 초) 가격. 선이 그 시각에 닿지 않으면 null. */
	function drawingLevel(drawing, time) {
		const [a, b] = drawing.points;
		if (drawing.type === 'hline') return a.p;
		if (drawing.type === 'hray') return drawing.style.direction === 'left' ? (time <= a.t ? a.p : null) : (time >= a.t ? a.p : null);
		if (drawing.type !== 'line' || !b || a.t === b.t) return null;
		const extend = drawing.style.extend ?? 'none';
		// 0보다 작으면 첫 점 바깥, 1보다 크면 둘째 점 바깥이다. 점을 거꾸로 찍어도 같다.
		const position = (time - a.t) / (b.t - a.t);
		if (position < 0 && extend !== 'both' && extend !== 'left') return null;
		if (position > 1 && extend !== 'both' && extend !== 'right') return null;
		return a.p + (b.p - a.p) * position;
	}

	function drawingAlertText(alert) {
		const drawing = findDrawing(alert.symbol, alert.drawingId);
		const name = drawing ? DRAW.byId.get(drawing.tool).name : '지워진 작도';
		return `${ name } ${ { cross: '돌파', crossUp: '상향 돌파', crossDown: '하향 돌파' }[alert.op] }`;
	}

	const frequencyLabels = { once: '한 번', bar: '봉마다 한 번', close: '봉 마감마다' };

	function alertText(alert) {
		if (alert.unavailable) return '현재 사용할 수 없는 지표 조건';
		if (alert.kind === 'cond') {
			const frame = `${ intervalLabel(alert.interval) }봉`;
			const description = RULES.planAlertFor(alert.cond) ? RULES.describe(alert.cond, frame) : `${ frame } · ${ RULES.describe(alert.cond) }`;
			return `${ frequencyLabels[alert.frequency] } · ${ description }`;
		}
		if (alert.kind === 'drawing') return drawingAlertText(alert);
		return `${ formatPrice(alert.price) } ${ alert.direction === 'above' ? '이상' : '이하' }`;
	}

	function alertsChanged() {
		// 창을 바로 닫아도 트레이의 활성 알림 확인에 반영한다.
		if (flushSave()) onSave?.();
		renderAlerts();
		ticker.sync();
		panes.forEach(pane => pane.syncPriceLines());
		alertSync?.sync();
	}

	// 작도 돌파는 직전 시세와 지금 시세 사이에 선이 있는지로 본다.
	const previousPrices = new WeakMap();
	let alertSync = null;

	function checkAlerts(symbol, price) {
		if (!Number.isFinite(price) || alertSync?.restoring) return;
		let fired = false;
		const now = Date.now() / 1000;
		for (const alert of state.alerts) {
			if (!alert.active || alert.symbol !== symbol || alertExpired(alert)) continue;
			if (alert.kind === 'price' && (alert.direction === 'above' ? price >= alert.price : price <= alert.price)) {
				fire(alert, `${ formatPrice(alert.price) } ${ alert.direction === 'above' ? '이상' : '이하' } 도달 (현재 ${ formatPrice(price) })`);
				fired = true;
			}
			if (alert.kind === 'drawing') {
				const drawing = findDrawing(symbol, alert.drawingId);
				if (!drawing || !drawingVisible(drawing)) {
					previousPrices.delete(alert);
					continue;
				}
				const previous = previousPrices.get(alert);
				previousPrices.set(alert, price);
				if (previous === undefined) continue;
				const level = drawingLevel(drawing, now);
				if (level === null) continue;
				const up = previous < level && price >= level;
				const down = previous > level && price <= level;
				if ((alert.op !== 'crossDown' && up) || (alert.op !== 'crossUp' && down)) {
					fire(alert, `${ drawingAlertText(alert) } · ${ up ? '위로' : '아래로' } ${ formatPrice(level) } (현재 ${ formatPrice(price) })`);
					fired = true;
				}
			}
		}
		if (fired) alertsChanged();
	}

	function fire(alert, detail) {
		if (!alert.active || (alert.expiresAt != null && alert.expiresAt <= Date.now())) return;
		alert.triggeredAt = Date.now();
		if (!alert.repeat) alert.active = false;
		const body = `${ symbolTitle(alert.symbol) } ${ detail }` + (alert.message ? '\n' + alert.message : '');
		const event = { id: alert.id, createdAt: alert.createdAt, at: alert.triggeredAt, body,
			bar: alert.repeat ? alert.checked - TZ_OFFSET : null };
		if (!recordAlert(event)) return;
		if (alertSync && notifyEnabled) alertSync.publish(event);
		announceAlert(body, !alertSync);
	}

	function recordAlert(event) {
		const key = JSON.stringify([event.id, event.createdAt, event.bar]);
		if (state.alertHistory.some(item => item.key === key)) return false;
		state.alertHistory.unshift({ key, at: event.at, body: event.body });
		state.alertHistory.sort((a, b) => b.at - a.at);
		state.alertHistory.length = Math.min(100, state.alertHistory.length);
		return true;
	}

	// checked는 마감 판정을 끝냈거나 이미 알린 마지막 봉이다. 진행 중 미충족은 다음 조회에서 다시 본다.
	const nextCondCheck = new Map();
	const recommendationHistory = new Map();
	let checkingConds = false;

	function alertCloseTime(time, interval, sessionEndUtc, nextTime) {
		let end = time + INTERVAL_SECONDS[interval];
		if (interval === '1M') {
			const date = new Date((time - TZ_OFFSET + 86400) * 1000);
			const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
			end = time + days * 86400;
		}
		// 봉 시각은 차트 시간이고 공급원의 세션 종료만 절대 UTC 초다.
		if (Number.isFinite(sessionEndUtc) && sessionEndUtc > time - TZ_OFFSET) end = Math.min(end, sessionEndUtc + TZ_OFFSET);
		if (Number.isFinite(nextTime) && nextTime > time) end = Math.min(end, nextTime);
		return end;
	}

	async function loadRecommendedAlertBars(symbol, interval, alerts) {
		const key = `${ symbol }|${ interval }`;
		const extended = state.extended;
		const minimum = Math.max(0, ...alerts.map(({ cond }) => IND.byId.get(cond.type)?.historyLength?.(cond.params) ?? 0));
		const matching = panes.filter(pane => !pane.replay && pane.loadedBarsKey === key);
		const basis = basisBars.get(key);
		let known = recommendationHistory.get(key) ?? [];
		if (basis?.bars) known = mergeCandleHistory(known, basis.bars);
		for (const pane of matching) known = mergeCandleHistory(known, pane.bars);
		const loaded = await loadHistory(symbol, interval, minimum, known);
		if (extended !== state.extended && PROV.resolve(symbol).provider.sessions) throw new Error('거래 시간대 설정 변경');
		const now = Date.now() / 1000 + TZ_OFFSET;
		const last = loaded.bars.findLast(bar => bar.time <= now);
		const closedBefore = last && alertCloseTime(last.time, interval, last.sessionEndUtc) > now ? last.time : now;
		recommendationHistory.set(key, loaded.bars);
		for (const pane of matching) {
			if (!pane.dead && !pane.replay && pane.loadedBarsKey === key) pane.alignAlertHistory(loaded.bars, closedBefore);
		}
		if (basis && !basis.loading && basisBars.get(key) === basis) {
			basis.bars = loaded.bars;
			basis.source = IND.source(loaded.bars);
			basis.at = Date.now();
			basis.minimum = Math.max(basis.minimum, minimum);
			for (const pane of panes) {
				if (!pane.replay && pane.cfg.symbol === symbol && pane.inds.some(ind => ind.def.planAlert && pane.frameOf(ind) === interval)) pane.basisReady?.();
			}
		}
		return loaded;
	}

	async function checkCondAlerts() {
		if (checkingConds || alertSync?.restoring) return;
		checkingConds = true;
		let changed = false;
		try {
			const groups = new Map();
			const recommending = new Set();
			for (const alert of state.alerts) {
				if (!alert.active || alert.kind !== 'cond' || (alert.expiresAt != null && alert.expiresAt <= Date.now())) continue;
				const key = `${ alert.symbol }|${ alert.interval }`;
				if (!groups.has(key)) groups.set(key, []);
				groups.get(key).push(alert);
				if (RULES.planAlertFor(alert.cond)) recommending.add(key);
			}
			for (const key of recommendationHistory.keys()) if (!recommending.has(key)) recommendationHistory.delete(key);
			for (const [key, alerts] of groups) {
				const now = Date.now() / 1000 + TZ_OFFSET;
				if ((nextCondCheck.get(key) ?? 0) > now) continue;
				const { symbol, interval } = alerts[0];
				let bars, precision;
				try {
					const loaded = recommending.has(key)
						? await loadRecommendedAlertBars(symbol, interval, alerts.filter(alert => RULES.planAlertFor(alert.cond)))
						: await loadBars(symbol, interval);
					({ bars, precision } = loaded);
				}
				catch {
					nextCondCheck.set(key, now + 60);
					continue;
				}
				if (alertSync?.restoring) continue;
				const checkedAt = Date.now() / 1000 + TZ_OFFSET;
				bars = bars.filter(bar => bar.time <= checkedAt);
				if (bars.length < 3) continue;
				const last = bars.at(-1);
				const end = alertCloseTime(last.time, interval, last.sessionEndUtc);
				const closed = end > checkedAt ? bars.slice(0, -1) : bars;
				const intrabar = alerts.filter(alert => alert.frequency === 'bar' && !needsClosedBar(alert.cond));
				const context = { tzOffset: TZ_OFFSET, symbol, interval, info: symbolInfo(symbol), pricePrecision: precision };
				const run = RULES.evaluator(closed, context);
				const index = closed.length - 1;
				const { time: barTime, sessionEndUtc } = closed[index];
				// 공급원이 세션 종료를 주지 않아도 실제 열린 다음 봉보다 늦게 마감될 수 없다.
				const closedAt = (alertCloseTime(barTime, interval, sessionEndUtc, bars[index + 1]?.time) - TZ_OFFSET) * 1000;
				for (const alert of alerts) {
					if (!alert.active || !state.alerts.includes(alert) || (alert.checked != null && alert.checked >= barTime)
						|| (alert.expiresAt != null && alert.expiresAt <= Date.now())) continue;
					alert.checked = barTime;
					changed = true;
					// 알림을 만들기 전에 마감된 봉에서는 울리지 않는다.
					if (closedAt <= alert.createdAt) continue;
					if (run.truth(alert.cond)[index]) {
						const reason = run.detail?.(alert.cond, index);
						const frame = `${ intervalLabel(interval) }봉`;
						if (RULES.planAlertFor(alert.cond)) fire(alert, `${ frame } · ${ reason }`);
						else fire(alert, `${ frame } · ${ RULES.describe(alert.cond) } (종가 ${ formatPrice(closed[index].close) })${ reason ? ` · ${ reason }` : '' }`);
					}
				}
				// 직전 봉 마감에 처음 맞았을 수도 있으므로 마감 판정 후 진행 중인 봉을 따로 계산한다.
				let liveRun;
				for (const alert of intrabar) {
					if (end <= checkedAt || !alert.active || !state.alerts.includes(alert) || alertExpired(alert)
						|| alert.createdAt > Date.now() || (alert.checked != null && alert.checked >= last.time)) continue;
					liveRun ??= RULES.evaluator(bars, context);
					if (!liveRun.truth(alert.cond)[bars.length - 1]) continue;
					const reason = liveRun.detail?.(alert.cond, bars.length - 1);
					alert.checked = last.time;
					changed = true;
					fire(alert, `${ intervalLabel(interval) }봉 · ${ RULES.describe(alert.cond) } (진행 중 · 현재가 ${ formatPrice(last.close) })${ reason ? ` · ${ reason }` : '' }`);
				}
				if (intrabar.some(alert => end <= checkedAt || alert.checked == null || alert.checked < last.time)) nextCondCheck.delete(key);
				else {
					// 세션 정보가 없으면 새 봉이 먼저 열리는지 주기적으로 확인한다.
					const unknownSession = symbol.startsWith('YAHOO:') && PROV.customInterval(interval)
						&& !(Number.isFinite(last.sessionEndUtc) && last.sessionEndUtc > last.time - TZ_OFFSET);
					const retry = checkedAt + Math.min(60, INTERVAL_SECONDS[interval]);
					nextCondCheck.set(key, (end <= checkedAt ? retry : unknownSession ? Math.min(end, retry) : end) + 3);
				}
			}
		}
		finally {
			checkingConds = false;
		}
		if (changed) alertsChanged();
	}

	function announceAlert(message, remote = true) {
		toast(`🔔 ${ message }`);
		if (remote) sendNotify(message);
		if ('Notification' in window && Notification.permission === 'granted') {
			new Notification('ChartDesk 알림', { body: message });
		}
		try {
			const audio = new AudioContext();
			const oscillator = audio.createOscillator();
			const gain = audio.createGain();
			oscillator.frequency.value = 880;
			gain.gain.setValueAtTime(0.15, audio.currentTime);
			gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
			oscillator.connect(gain).connect(audio.destination);
			oscillator.start();
			oscillator.stop(audio.currentTime + 0.4);
			oscillator.onended = () => audio.close();
		}
		catch {
			// 소리는 부가 기능이다.
		}
	}

	function renderAlerts() {
		const list = $('alerts');
		$('alert-history-btn').textContent = state.alertHistory.length ? `기록 ${ state.alertHistory.length }` : '기록';
		if ($('alert-history')?.open) renderAlertHistory();
		if (state.alerts.length === 0) {
			const kinds = alertTabs().map(([, label]) => label).join(', ');
			list.replaceChildren(el('li', { class: 'empty', text: `차트 상단의 알림 버튼으로 ${ kinds } 알림을 만드세요.` }));
			return;
		}
		const ordered = [...state.alerts].sort((a, b) => Number(b.active) - Number(a.active));
		list.replaceChildren(...ordered.map((alert) => {
			const expired = alertExpired(alert);
			const status = alert.unavailable ? '사용 불가' : expired ? '만료' : alert.paused ? '일시정지'
				: alert.active ? '대기' : alert.triggeredAt ? '도달' : '중지';
			const text = alertText(alert);
			const symbol = symbolTitle(alert.symbol);
			const edit = el('button', {
				class: 'alert-edit', 'aria-label': `${ symbol } 알림 편집`,
				title: [text, alert.message, alert.expiresAt && `만료 ${ localAlertTime(alert.expiresAt) }`,
					alert.triggeredAt && `최근 ${ localAlertTime(alert.triggeredAt) }`].filter(Boolean).join('\n'),
				onclick: () => {
					const plan = alert.kind === 'cond' && RULES.planAlertFor(alert.cond);
					openAlertEditor(edit, activePane(), plan ? 'recommended' : alert.kind, alert.drawingId,
						plan ? alert.cond : null, alert.price, alert);
				},
			}, el('span', { class: 'sym', text: symbol }), el('span', { class: 'alert-status', text: status }),
			el('span', { class: 'alert-what', text: text + (alert.message ? ' · ' + alert.message : '') }));
			edit.disabled = Boolean(alert.unavailable);
			const action = alert.active ? '일시정지' : alert.paused ? '재개' : '다시 켜기';
			const toggle = el('button', { class: 'text-btn small', text: action, title: action,
				'aria-label': `${ symbol } 알림 ${ action }`, onclick: () => toggleAlert(alert) });
			toggle.hidden = expired || Boolean(alert.unavailable);
			const remove = el('button', {
				class: 'x',
				title: '삭제', 'aria-label': '알림 삭제',
				text: '×',
				onclick: () => {
					state.alerts = state.alerts.filter(a => a.id !== alert.id);
					alertsChanged();
				},
			});
			return el('li', { class: `alert-row${ alert.active ? ' active' : '' }` }, edit, toggle, remove);
		}));
	}

	// 만료 입력과 시각 표시는 기기 시간대를 함께 쓴다.
	function localAlertTime(ms) {
		return new Date(ms).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'medium' });
	}

	function renderAlertHistory() {
		const entries = state.alertHistory;
		const list = $('alert-history-list');
		if (!entries.length) {
			list.replaceChildren(el('li', { class: 'empty', text: '아직 울린 알림이 없습니다.' }));
			return;
		}
		list.replaceChildren(...entries.map(item => el('li', {},
			el('time', { text: localAlertTime(item.at) }), el('div', { text: item.body }))));
	}

	function openAlertHistory() {
		openAppDialog('alert-history', '알림 기록', el('div', { class: 'lab-body' },
			el('p', { class: 'hint', text: '최근 100건을 기기 시간으로 표시합니다. 알림을 삭제해도 기록은 남습니다.' }),
			el('ol', { id: 'alert-history-list' })));
		renderAlertHistory();
	}

	/** 알림 만들기. 탭과 선택한 작도·지표 설정을 받아 처음 열 내용을 정한다. */
	function openAlertEditor(anchor, pane, tab = 'price', drawingId = null, indicator = null, initialPrice = null, existing = null) {
		const symbol = existing?.symbol ?? pane.cfg.symbol;
		const last = symbol === pane.cfg.symbol ? pane.lastPrice() : ticker.prices.get(symbol)?.price;
		const planIndicator = indicator ?? pane.cfg.indicators.find(item => !item.hidden && IND.byId.get(item.type)?.planAlert)
			?? pane.cfg.indicators.find(item => IND.byId.get(item.type)?.planAlert);
		const planDef = planIndicator ? IND.byId.get(planIndicator.type) : IND.defs.find(def => def.planAlert);
		const tabs = alertTabs(Boolean(planDef?.planAlert));
		const nav = el('div', { class: 'seg alert-tabs' });
		const body = el('div', { class: 'alert-body' });
		const submitLabel = !existing ? '알림 추가' : existing.active || existing.paused ? '변경 저장' : '저장하고 다시 켜기';
		const wasActive = existing?.active;
		const message = el('input', { type: 'text', maxlength: '240', placeholder: '선택 사항', 'aria-label': '알림 메시지' });
		message.value = existing?.message ?? '';
		const expires = el('input', { type: 'datetime-local', 'aria-label': '만료 시각' });
		if (existing?.expiresAt) {
			const date = new Date(existing.expiresAt);
			expires.value = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
		}
		const warning = el('p', { class: 'hint', role: 'alert' });
		const options = el('div', { class: 'alert-options' }, field('메시지', message), field('만료 (기기 시간)', expires),
			el('p', { class: 'hint', text: '만료 시각을 비우면 계속 확인합니다.' }), warning);
		const finish = (apply) => {
			const expiresAt = expires.value ? new Date(expires.value).getTime() : null;
			if (expires.validity?.badInput || (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= Date.now()))) {
				warning.textContent = '앞으로의 시각을 입력하거나 비워 주세요.';
				expires.focus();
				return;
			}
			if (existing && (!state.alerts.includes(existing) || existing.active !== wasActive)) {
				warning.textContent = '알림이 변경됐습니다. 목록에서 다시 열어 주세요.';
				return;
			}
			closePopover();
			apply({ existing, message: message.value.trim().slice(0, 240), expiresAt, paused: existing?.paused === true });
		};
		let draft = null;

		const priceView = () => {
			if (last === undefined && !existing) {
				body.replaceChildren(el('p', { class: 'hint', text: '가격을 불러오면 가격 알림을 만들 수 있습니다.' }));
				return;
			}
			const input = el('input', { type: 'number', step: 'any', min: '0', value: String(initialPrice ?? last), 'aria-label': '목표 가격' });
			const choices = [['above', '이상'], ['below', '이하']];
			if (!existing) choices.unshift(['auto', '현재가 기준 자동']);
			const direction = selectInput(existing?.direction ?? 'auto', choices, () => {});
			const submit = () => {
				const price = Number(input.value);
				if (!Number.isFinite(price) || price <= 0) {
					warning.textContent = '0보다 큰 가격을 입력하세요.';
					input.focus();
					return;
				}
				finish(settings => addAlert(symbol, price, last, { ...settings, direction: direction.value === 'auto' ? null : direction.value }));
			};
			input.addEventListener('keydown', (event) => {
				if (event.key === 'Enter') submit();
			});
			body.replaceChildren(field('목표 가격', input), field('조건', direction), options,
				el('div', { class: 'actions' }, el('button', { class: 'primary', text: submitLabel, onclick: submit })));
			return input;
		};

		const condView = () => {
			const LAB = window.ChartDeskLab;
			// 차트에 올린 지표가 있으면 그 지표로 시작한다.
			const cfg = pane.cfg.indicators.find(item => item.type !== 'volume' && IND.byId.has(item.type) && RULES.usable(IND.byId.get(item.type)));
			const onChart = cfg && IND.byId.get(cfg.type);
			const interval = existing?.interval || (onChart && pane.frameOf({ def: onChart, cfg })) || pane.cfg.interval;
			const start = onChart
				? { kind: 'compare', left: { kind: 'ind', type: onChart.id, params: cfg.params }, op: 'crossUp', right: { kind: 'value', value: onChart.id === 'rsi' ? 30 : 0 } }
				: { kind: 'compare', left: { kind: 'ind', type: 'rsi' }, op: 'crossUp', right: { kind: 'value', value: 30 } };
			if (onChart && onChart.overlay && onChart.fmt !== 'osc') start.right = { kind: 'price', field: 'close' };
			const editor = LAB.condEditor(existing?.cond ?? RULES.cleanCond(start));
			const frequency = selectInput(existing?.frequency ?? 'once', Object.entries(frequencyLabels), () => {});
			const hint = el('p', { class: 'hint' });
			const updateFrequency = () => {
				const closeOnly = needsClosedBar(editor.value());
				for (const option of frequency.children) if (option.value === 'bar') option.disabled = closeOnly;
				if (closeOnly && frequency.value === 'bar') frequency.value = 'close';
				hint.textContent = closeOnly ? '이 신호는 종가가 확정된 뒤에만 확인합니다. 한 번 또는 봉 마감마다 선택하세요.'
					: frequency.value === 'bar' ? '진행 중인 봉도 확인해 조건이 맞으면 봉당 한 번 알립니다. 마감 전에 신호가 사라질 수 있습니다.'
					: frequency.value === 'once' ? '봉 마감 때 조건이 처음 맞으면 한 번 알리고 중지합니다.' : '봉이 마감될 때마다 조건이 맞으면 알립니다.';
			};
			editor.node.addEventListener('change', updateFrequency);
			frequency.addEventListener('change', updateFrequency);
			updateFrequency();
			const period = selectInput(interval, INTERVALS, () => {});
			body.replaceChildren(
				editor.node,
				field('봉', period), field('알림 빈도', frequency), hint, options,
				el('div', { class: 'actions' }, el('button', {
					class: 'primary',
					text: submitLabel,
					onclick: () => {
						const cond = RULES.cleanCond(editor.value());
						if (!cond) {
							warning.textContent = '지표 조건을 확인하세요.';
							return;
						}
						finish(settings => addCondAlert(symbol, period.value, cond, frequency.value, settings));
					},
				})));
		};

		const drawingView = () => {
			const lines = drawingsFor(symbol).filter(drawing => drawingVisible(drawing) && ALERTABLE_DRAWINGS.has(drawing.type));
			if (lines.length === 0) {
				body.replaceChildren(el('p', { class: 'hint', text: '수평선, 수평 레이, 추세선(레이·연장선 포함)을 먼저 그리세요. 가격이 그 선을 넘으면 알립니다.' }));
				return;
			}
			const now = Date.now() / 1000;
			const lineOptions = lines.map((drawing, i) => {
				const level = drawingLevel(drawing, now);
				return [drawing.id, `${ i + 1 }. ${ DRAW.byId.get(drawing.tool).name }${ level === null ? ' (지금 시각에 닿지 않음)' : ` · 지금 ${ pane.formatChartPrice(level) }` }`];
			});
			const picked = lines.some(drawing => drawing.id === drawingId) ? drawingId : pane.layer.selectedId && lines.some(drawing => drawing.id === pane.layer.selectedId) ? pane.layer.selectedId : lines[lines.length - 1].id;
			const missing = existing && !lines.some(line => line.id === drawingId);
			if (missing) lineOptions.unshift(['', '기존 선이 없습니다. 선을 선택하세요.']);
			const which = selectInput(missing ? '' : picked, lineOptions, () => {});
			const op = selectInput(existing?.op ?? 'cross', [['cross', '돌파 (위·아래 모두)'], ['crossUp', '상향 돌파'], ['crossDown', '하향 돌파']], () => {});
			body.replaceChildren(
				field('선', which),
				field('조건', op),
				el('p', { class: 'hint', text: '선을 옮기면 새 위치에서 돌파를 확인합니다.' }), options,
				el('div', { class: 'actions' }, el('button', {
					class: 'primary',
					text: submitLabel,
					onclick: () => {
						if (!which.value) {
							warning.textContent = '선을 선택하세요.';
							return;
						}
						finish(settings => addDrawingAlert(symbol, which.value, op.value, settings));
					},
				})));
		};

		const recommendedView = () => {
			const { planAlert: plan } = planDef;
			if (!draft) {
				const interval = existing?.interval ?? (planIndicator && pane.frameOf?.({ def: planDef, cfg: planIndicator }));
				draft = { symbol, interval: interval || pane.cfg.interval, params: RULES.cleanParams(planDef, planIndicator?.params),
					mask: existing?.cond.planAlertKinds ?? plan.mask, repeat: existing?.repeat ?? true };
			}
			const submit = el('button', { class: 'primary', text: submitLabel, onclick: () => {
				const cond = RULES.cleanCond({ kind: 'signal', type: planDef.id, signal: plan.signal, params: draft.params, planAlertKinds: draft.mask });
				if (!cond) return;
				finish(settings => addCondAlert(draft.symbol, draft.interval, cond, draft.repeat, settings));
			} });
			submit.disabled = !draft.mask;
			const checkbox = (label, selected, change) => el('label', { class: 'alert-check' },
				checkInput(selected, change), el('span', { text: label }));
			const group = (label, controls) => el('fieldset', { class: 'recommendation-checks' },
				el('legend', { text: label }), el('div', { class: 'recommendation-options' }, ...controls));
			const timing = plan.kinds.map(([bit, label]) => checkbox(label, Boolean(draft.mask & bit), on => {
				draft.mask = on ? draft.mask | bit : draft.mask & ~bit;
				submit.disabled = !draft.mask;
			}));
			const setups = plan.setups.map(([id, label, key]) => checkbox(label, Boolean(draft.params[key] && draft.params[id]), on => {
				draft.params[key] = Number(on);
				if (on) draft.params[id] = 1;
			}));
			const pick = el('button', { class: 'text-btn recommendation-symbol', text: symbolTitle(draft.symbol),
				'aria-label': '알림 종목 검색', onclick: () => openSymbolPicker(anchor.isConnected ? anchor : pane.body, id => {
					draft.symbol = id;
					show('recommended');
				}, '', () => show('recommended')) });
			const numberField = key => {
				const param = planDef.params.find(item => item.k === key);
				return field(param.label, numberInput(draft.params[key], param, value => { draft.params[key] = value; }));
			};
			body.replaceChildren(
				el('div', { class: 'field' }, el('span', { text: '종목' }), pick),
				field('봉', selectInput(draft.interval, INTERVALS, value => { draft.interval = value; })),
				group('받을 시점', timing),
				group('자동 진입 셋업', setups),
				...plan.numberFields.map(numberField),
				field('봉 마감 때마다 반복', checkInput(draft.repeat, value => { draft.repeat = value; })),
				el('p', { class: 'hint', text: '추천 신호는 종가가 확정된 뒤에만 확인합니다. 반복을 끄면 한 번만 알립니다.' }),
				options,
				el('div', { class: 'actions' }, submit));
		};

		const show = (id) => {
			nav.replaceChildren(...tabs.map(([key, label]) => el('button', { class: key === id ? 'on' : '', text: label, onclick: () => show(key) })));
			const input = ({ price: priceView, cond: condView, drawing: drawingView, recommended: recommendedView })[id]();
			warning.textContent = '';
			popover.className = 'popover alert-editor' + (id === 'cond' || id === 'recommended' ? ' indicator-alert' : '');
			const title = symbolTitle(id === 'recommended' ? draft.symbol : symbol) + (existing ? ' 알림 편집' : ' 알림');
			openPopover(anchor.isConnected ? anchor : pane.body, el('p', { class: 'title', text: title }), ...(existing ? [] : [nav]), body);
			input?.focus();
			input?.select();
		};
		show(tabs.some(([key]) => key === tab) ? tab : 'price');
	}

	function alertTabs(hasPlan = IND.defs.some(def => def.planAlert)) {
		const tabs = [['price', '가격'], ['cond', '지표 조건'], ['drawing', '작도 돌파']];
		if (hasPlan) tabs.push(['recommended', '추천 타점']);
		return tabs;
	}

	// ---------- 지표 검색과 설정 ----------

	const INDICATOR_SECTIONS = [['favorite', '즐겨찾기'], ['personal', '개인 지표'], ['tech', '기술적 지표'], ['custom', '커스텀 지표'], ['templates', '템플릿']];

	/** 지표 창. 왼쪽에서 즐겨찾기·기술적 지표·커스텀 지표를 고르고, 오른쪽 목록에서 눌러 추가한다. */
	/** 지표의 설명과 사용법. */
	function indicatorHelp(def) {
		const box = el('div', { class: 'ind-help' });
		if (!def.help) {
			box.append(el('p', { text: '설명이 아직 없습니다.' }));
			return box;
		}
		box.append(
			el('p', { class: 'ind-help-what', text: def.help.what }),
			el('div', { class: 'category', text: '보는 방법' }),
			el('ul', {}, ...def.help.use.map(text => el('li', { text }))));
		if (def.params.length) box.append(el('p', { class: 'hint', text: `입력값(기본): ${ def.params.map(param => `${ param.label } ${ param.def }`).join(' · ') }` }));
		if (def.group === 'custom') box.append(el('p', { class: 'hint', text: `알린 사람: ${ def.by }. 공개된 계산식을 다시 구현한 것이라 원본과 값이 조금 다를 수 있습니다.` }));
		box.append(el('p', { class: 'hint', text: '지표는 판단을 돕는 참고 자료입니다. 하나만 보고 매매하지 말고 추세, 거래량, 다른 지표와 함께 확인하세요.' }));
		return box;
	}

	function openIndicatorHelp(anchor, def) {
		popover.className = 'popover help';
		openPopover(anchor, el('p', { class: 'title', text: `${ def.short } · ${ def.ko }` }), indicatorHelp(def));
	}

	function renderTemplates(options, pane, reopen) {
		const items = state.indicatorTemplates;
		const create = el('button', {
			class: 'text-btn', text: '현재 칸 지표를 템플릿으로 저장',
			onclick: () => openPresetDialog('지표 템플릿 저장', '저장', name => {
				if (items.length >= MAX_TEMPLATES) return toast(`템플릿은 최대 ${ MAX_TEMPLATES }개까지 저장할 수 있습니다.`);
				const { indicators, deferredIndicators } = pane.cfg;
				const all = restoreDeferred(indicators, deferredIndicators);
				items.unshift({ id: uid(), name, indicators: templateIndicators(all, state.paneSizes) });
				if (deferredIndicators) refreshIndicatorLists(state);
				save();
				reopen();
			}, { items }),
		});
		create.disabled = items.length >= MAX_TEMPLATES;
		options.replaceChildren(el('div', { class: 'preset-actions' }, create, el('small', { text: `${ items.length }/${ MAX_TEMPLATES }` })));
		for (const template of items) {
			const apply = () => openPresetDialog('지표 템플릿 적용', '적용', () => {
				const current = items.find(item => item.id === template.id);
				if (!current) return toast('현재 사용할 수 없는 템플릿입니다.');
				const indicators = instantiateTemplate(current.indicators, workspaceTabs(state), state.paneSizes);
				for (const item of pane.cfg.indicators) delete state.paneSizes[item.id];
				pane.cfg.indicators = indicators;
				indicatorsChanged(pane);
			}, { message: `현재 칸의 지표를 ‘${ template.name }’ 템플릿으로 교체할까요?` });
			const remove = () => openPresetDialog('지표 템플릿 삭제', '삭제', () => {
				state.indicatorTemplates = items.filter(item => item.id !== template.id);
				if (state.deferredTemplates) {
					state.deferredTemplates = state.deferredTemplates.filter(({ item }) => item.id !== template.id);
					if (!state.deferredTemplates.length) delete state.deferredTemplates;
				}
				save();
				reopen();
			}, { message: `‘${ template.name }’ 템플릿을 삭제할까요?` });
			const names = template.indicators.filter(item => item.companionOf === undefined).map(item => IND.byId.get(item.type).short);
			options.append(presetRow(template, names.join(' · ') || '지표 없음', '적용', apply,
				iconButton('trash', '삭제 · ' + template.name, { onclick: remove })));
		}
	}

	function openIndicatorPicker(anchor, pane, initialSection) {
		const input = el('input', { type: 'text', placeholder: '지표 검색 (예: RSI, 볼린저, 이동평균, squeeze)', spellcheck: 'false' });
		const nav = el('div', { class: 'ind-nav' });
		const options = el('div', { class: 'options' });
		const normalize = text => text.toLowerCase().replace(/\s+/g, '');
		const searchText = def => normalize(`${ def.short } ${ def.name } ${ def.ko } ${ def.tags } ${ def.id } ${ def.by ?? '' }`);
		let section = initialSection ?? (state.favoriteIndicators.length ? 'favorite' : 'tech');
		let matches = [];
		let explained = null;

		const add = (def) => {
			pane.addIndicator(def.id);
			render();
		};
		const option = (def) => {
			const count = pane.cfg.indicators.filter(item => item.type === def.id).length;
			const star = el('button', {
				class: `star${ state.favoriteIndicators.includes(def.id) ? ' on' : '' }`,
				title: '즐겨찾기에 추가 / 제거', 'aria-label': '즐겨찾기에 추가 / 제거',
				onclick: (event) => {
					event.stopPropagation();
					state.favoriteIndicators = state.favoriteIndicators.includes(def.id)
						? state.favoriteIndicators.filter(id => id !== def.id)
						: [...state.favoriteIndicators, def.id];
					save();
					render();
				},
			}, icon('star'));
			const about = el('button', {
				class: `ind-btn about${ explained === def.id ? ' on' : '' }`,
				title: '설명과 사용법', 'aria-label': '설명과 사용법',
				onclick: (event) => {
					event.stopPropagation();
					explained = explained === def.id ? null : def.id;
					render();
				},
			}, icon('help'));
			const row = el('div', { class: 'option ind-option', role: 'button', 'data-indicator': def.id, onclick: () => add(def) },
				star,
				el('b', { text: def.short }),
				el('span', { class: 'ind-desc', text: `${ def.ko } · ${ def.name }${ def.by ? ` · ${ def.by }` : '' }` }),
				el('span', { class: 'ind-count', text: count ? `사용 중 ${ count }` : '' }),
				about);
			return explained === def.id ? [row, indicatorHelp(def)] : [row];
		};
		const inSection = def => (section === 'favorite' ? state.favoriteIndicators.includes(def.id) : def.group === section);
		const render = () => {
			nav.replaceChildren(...INDICATOR_SECTIONS.map(([id, label]) => {
				const size = id === 'templates' ? state.indicatorTemplates.length
					: IND.defs.filter(def => !def.setOnly && (id === 'favorite' ? state.favoriteIndicators.includes(def.id) : def.group === id)).length;
				return el('button', {
					class: `ind-nav-btn${ id === section ? ' on' : '' }`,
					'data-section': id,
					onclick: () => {
						if (id === 'templates') input.value = '';
						section = id;
						render();
					},
				}, el('span', { text: label }), el('small', { text: String(size) }));
			}));
			const query = normalize(input.value);
			if (section === 'templates' && !query) {
				matches = [];
				renderTemplates(options, pane, () => openIndicatorPicker(anchor, pane, 'templates'));
				return;
			}
			// 검색어가 있으면 고른 구역과 상관없이 전체에서 찾는다.
			matches = IND.defs.filter(def => !def.setOnly && (query ? searchText(def).includes(query) : inSection(def)));
			if (matches.length === 0) {
				options.replaceChildren(el('p', { class: 'hint', text: query ? '일치하는 지표가 없습니다.'
					: section === 'favorite' ? '아직 즐겨찾기가 없습니다. 지표 이름 앞의 ☆를 누르면 여기에 모입니다.' : '지표가 없습니다.' }));
				return;
			}
			if (query) {
				// 약칭이 검색어로 시작하는 지표를 먼저 보여 준다.
				const leads = def => Number(normalize(def.short).startsWith(query) || def.id.startsWith(query));
				matches.sort((a, b) => leads(b) - leads(a));
				options.replaceChildren(...matches.flatMap(option));
				return;
			}
			if (section === 'personal') {
				options.replaceChildren(el('p', { class: 'hint', text: '이 프로그램에서 직접 만든 지표입니다.' }), ...matches.flatMap(option));
				return;
			}
			if (section === 'custom') {
				options.replaceChildren(
					el('p', { class: 'hint', text: 'TradingView 커뮤니티에서 널리 쓰이는 공개 지표의 계산식을 다시 구현한 것입니다. 이름 뒤에 그 지표를 알린 사람을 적었습니다. 원본과 값이 조금 다를 수 있습니다.' }),
					...matches.flatMap(option));
				return;
			}
			options.replaceChildren(...INDICATOR_CATEGORIES.flatMap((category) => {
				const rows = matches.filter(def => def.cat === category);
				return rows.length ? [el('div', { class: 'category', text: category }), ...rows.flatMap(option)] : [];
			}));
		};

		input.addEventListener('input', render);
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' && input.value.trim() && matches[0]) add(matches[0]);
		});
		popover.className = 'popover indicators';
		render();
		openPopover(anchor, el('p', { class: 'title', text: '지표' }), input, el('div', { class: 'ind-layout' }, nav, options));
		refreshIndicatorPicker = render;
		input.focus();
	}

	/** 세트에서 빠진 보조 패널의 높이만 지우고 바뀐 칸만 다시 그린다. */
	function indicatorsChanged(pane, nextId = indicatorIdSource(workspaceTabs(state))) {
		const previous = pane.cfg.indicators;
		pane.cfg.indicators = syncIndicatorSets(previous, nextId);
		for (const item of previous) if (!pane.cfg.indicators.includes(item)) delete state.paneSizes[item.id];
		save();
		pane.buildIndicators();
		if (pane.loadedBarsKey) pane.ensureIndicatorHistory();
		onIndicatorListChange?.();
	}

	let onIndicatorListChange = null;

	function openIndicatorSettings(anchor, pane, id) {
		let item = pane.cfg.indicators.find(candidate => candidate.id === id);
		if (!item) return;
		if (item.companionOf && IND.byId.get(item.type).setOnly) {
			item = pane.cfg.indicators.find(candidate => candidate.id === item.companionOf);
			if (!item) return;
			id = item.id;
		}
		const def = IND.byId.get(item.type);
		const rows = [el('p', { class: 'title', text: `${ def.short } · ${ def.ko }` })];
		if (def.planAlert) rows.push(el('button', { class: 'text-btn', text: '이 종목 추천 타점 알림',
			onclick: () => openAlertEditor(anchor.isConnected ? anchor : pane.body, pane, 'recommended', null, item) }));

		if (def.params.length) rows.push(el('div', { class: 'category', text: '입력값' }));
		for (const param of def.params) {
			if (param.type === 'boolean') {
				rows.push(field(param.label, checkInput(Boolean(item.params[param.k]), value => pane.updateIndicator(id, { ...item.params, [param.k]: Number(value) }))));
				continue;
			}
			if (param.options) {
				rows.push(field(param.label, selectInput(item.params[param.k], param.options, value => pane.updateIndicator(id, { ...item.params, [param.k]: Number(value) }))));
				continue;
			}
			rows.push(field(param.label, numberInput(item.params[param.k], param, (value, commit) => {
				if (commit) pane.updateIndicator(id, { ...item.params, [param.k]: value });
			})));
		}

		if (frameable(def)) {
			rows.push(el('div', { class: 'category', text: '기준 주기' }),
				field('계산할 봉', selectInput(item.tf ?? '', [['', '차트와 같은 주기'], ...INTERVALS], (value) => {
					if (value) item.tf = value;
					else delete item.tf;
					indicatorsChanged(pane);
				})),
				el('p', { class: 'hint', text: '차트보다 긴 주기를 고르면 그 주기의 봉으로 계산해 얹습니다(예: 1시간 차트에 4시간 RSI). 차트 주기가 같거나 더 길면 차트 봉으로 계산합니다.' }));
		}

		// 세트 전용 보조 지표도 같은 설정 창에서 선 스타일을 바꾼다.
		const styleItems = [item, ...pane.cfg.indicators.filter(child => child.companionOf === item.id && IND.byId.get(child.type).setOnly)];
		const styled = styleItems.flatMap(cfg => IND.byId.get(cfg.type).plots.filter(plot => plot.type !== 'hist').map(plot => ({ cfg, plot })));
		if (styled.length) rows.push(el('div', { class: 'category', text: '스타일' }));
		for (const { cfg, plot } of styled) {
			const current = pane.styleOf(cfg, plot);
			const set = key => (value) => {
				cfg.style[plot.k] = { ...cfg.style[plot.k], [key]: value };
				save();
				pane.restyleIndicators();
			};
			const controls = [checkInput(!cfg.style[plot.k]?.hidden, visible => set('hidden')(!visible))];
			if (!plot.fixedColor) controls.push(colorInput(current.color, set('color')));
			if (plot.type === 'line') controls.push(selectInput(current.width, WIDTH_OPTIONS, value => set('width')(Number(value))));
			controls.forEach((control, i) => control.setAttribute('aria-label', `${ plot.label } ${ ['표시', ...(!plot.fixedColor ? ['색'] : []), '굵기'][i] }`));
			rows.push(el('div', { class: 'field style-row' }, el('span', { text: plot.label }), ...controls));
		}

		if (def.overlay && def.scale !== 'bottom') {
			rows.push(field('가격 축에 값 표시', checkInput(item.axisLabel ?? def.axisLabel === true, (on) => {
				item.axisLabel = on;
				indicatorsChanged(pane);
			})));
		}

		if (def.levels) {
			const followsParams = typeof def.levels === 'function';
			const input = el('input', { type: 'text', value: indicatorLevels(def, item).join(', ') });
			if (followsParams) input.readOnly = true;
			else input.addEventListener('change', () => {
				item.levels = input.value.split(',').map(part => Number(part.trim())).filter(Number.isFinite);
				indicatorsChanged(pane);
			});
			rows.push(el('div', { class: 'category', text: '기준선' }), field(followsParams ? '값 (단계 설정을 따름)' : '값 (쉼표로 구분)', input));
		}

		rows.push(el('div', { class: 'actions' }, el('button', {
			class: 'text-btn',
			text: '설명과 사용법',
			onclick: () => openIndicatorHelp(anchor.isConnected ? anchor : pane.body, def),
		}), el('button', {
			class: 'text-btn',
			text: '기본값으로',
			onclick: () => {
				item.params = sanitizeParams(def, {});
				for (const cfg of styleItems) cfg.style = {};
				delete item.levels;
				delete item.tf;
				delete item.axisLabel;
				indicatorsChanged(pane);
				// 지표 줄을 다시 만들었으므로 설정 창은 차트에 붙여 다시 연다.
				openIndicatorSettings(anchor.isConnected ? anchor : pane.body, pane, id);
			},
		})));
		popover.className = 'popover settings indicator-settings';
		openPopover(anchor, ...rows);
	}

	// ---------- 작도 ----------

	let activeTool = null;
	let drawingClipboard = null;
	const history = { past: [], future: [], current: JSON.stringify(state.drawings) };

	const drawingsFor = symbol => (state.drawings[symbol] ??= []);

	/** commit이 참이면 저장하고 되돌리기 기록에 남긴다. 끌어 옮기는 도중에는 거짓으로 부른다. */
	function drawingsChanged(commit) {
		if (commit) {
			if (state.alerts.some(alert => alert.kind === 'drawing')) {
				renderAlerts();
				alertSync?.sync();
			}
			const next = JSON.stringify(state.drawings);
			if (next !== history.current) {
				history.past.push(history.current);
				if (history.past.length > 100) history.past.shift();
				history.future = [];
				history.current = next;
			}
			save();
			refreshTools();
			renderObjectTree();
			for (const pane of panes) {
				if (pane.drawBar.hidden && pane.layer.selectedId) pane.showDrawingBar(pane.layer.selected());
			}
		}
		panes.forEach(pane => pane.layer.redraw());
	}

	function travel(from, to) {
		const duplicate = panes.find(pane => pane.layer.drag?.cancelDuplicate);
		if (duplicate) {
			duplicate.layer.drag.cancelDuplicate();
			return;
		}
		if (from.length === 0) return;
		to.push(history.current);
		history.current = from.pop();
		state.drawings = JSON.parse(history.current);
		if (state.alerts.some(alert => alert.kind === 'drawing')) {
			renderAlerts();
			alertSync?.sync();
		}
		closePopover();
		panes.forEach(pane => pane.layer.select(null));
		save();
		refreshTools();
		renderObjectTree();
		panes.forEach(pane => pane.layer.redraw());
	}

	function setTool(id) {
		activeTool = id;
		if (groupOfTool.has(id) && state.toolPicks[groupOfTool.get(id)] !== id) {
			state.toolPicks[groupOfTool.get(id)] = id;
			save();
		}
		panes.forEach((pane) => {
			pane.layer.cancel();
			pane.body.classList.toggle('drawing', id !== null);
		});
		refreshTools();
	}

	function removeSelectedDrawing() {
		const pane = activePane();
		const drawing = pane?.layer.selected();
		return drawing ? removeDrawing(pane, drawing) : false;
	}

	function removeDrawing(pane, drawing) {
		const list = drawingsFor(pane.cfg.symbol);
		const index = list.indexOf(drawing);
		if (drawing.locked || index < 0) return false;
		list.splice(index, 1);
		closePopover();
		clearDrawingSelection(pane.cfg.symbol, drawing.id);
		drawingsChanged(true);
		return true;
	}

	function clearDrawingSelection(symbol, id) {
		for (const pane of panes) {
			if (pane.cfg.symbol === symbol && pane.layer.selectedId === id) pane.layer.select(null);
		}
	}

	function copyDrawing(pane, drawing) {
		drawingClipboard = { symbol: pane.cfg.symbol, drawing: structuredClone(drawing), pastes: 0 };
	}

	function insertDrawingCopy(pane, drawing, offset) {
		const copy = pane.layer.makeCopy(drawing, offset);
		drawingsFor(pane.cfg.symbol).push(copy);
		drawingsChanged(true);
		pane.layer.select(copy.id);
	}

	function pasteDrawing(pane) {
		if (!drawingClipboard) return;
		const offset = drawingClipboard.symbol === pane.cfg.symbol ? 2 * ++drawingClipboard.pastes : 0;
		insertDrawingCopy(pane, drawingClipboard.drawing, offset);
	}

	function toggleDrawingLock(pane, drawing) {
		if (drawing.locked) delete drawing.locked;
		else drawing.locked = true;
		drawingsChanged(true);
		for (const other of panes) {
			if (other.cfg.symbol === pane.cfg.symbol && other.layer.selectedId === drawing.id) other.showDrawingBar(drawing);
		}
	}

	function toggleDrawingHidden(pane, drawing) {
		if (drawing.hidden) delete drawing.hidden;
		else {
			drawing.hidden = true;
			clearDrawingSelection(pane.cfg.symbol, drawing.id);
		}
		drawingsChanged(true);
	}

	function moveDrawing(list, drawing, target) {
		const index = list.indexOf(drawing);
		if (drawing.locked || index < 0 || target < 0 || target >= list.length || target === index) return;
		list.splice(index, 1);
		list.splice(target, 0, drawing);
		drawingsChanged(true);
	}

	function openDrawingMenu(pane, drawing, x, y, onEscape) {
		const list = drawingsFor(pane.cfg.symbol);
		const index = list.indexOf(drawing);
		const last = list.length - 1;
		const orderItem = (label, target) => ({
			label, disabled: drawing.locked || target === index || target < 0 || target > last,
			action: () => moveDrawing(list, drawing, target),
		});
		openContextMenu(x, y, [
			{ label: '설정…', disabled: !!drawing.locked, action: () => openDrawingSettings(pane, drawing) },
			{ label: '복제', action: () => insertDrawingCopy(pane, drawing, 2) },
			{ label: '복사', shortcut: 'Ctrl+C', action: () => copyDrawing(pane, drawing) },
			null,
			{ label: drawing.locked ? '잠금 해제' : '잠금', checked: !!drawing.locked, action: () => toggleDrawingLock(pane, drawing) },
			{ label: drawing.hidden ? '보이기' : '숨기기', action: () => toggleDrawingHidden(pane, drawing) },
			null,
			orderItem('맨 앞으로', last), orderItem('앞으로', index + 1),
			orderItem('뒤로', index - 1), orderItem('맨 뒤로', 0),
			null,
			{ label: '삭제', shortcut: 'Delete', disabled: drawing.locked, action: () => removeDrawing(pane, drawing) },
		], onEscape);
	}

	/** 선의 저장 형식을 유지하면서 좌우 체크와 빠른 토글이 같은 값을 쓰게 한다. */
	function drawingExtension(drawing, side) {
		if (drawing.type === 'line' && drawing.points[1] && drawing.points[0].t > drawing.points[1].t) side = side === 'left' ? 'right' : 'left';
		return DRAW.fieldsOf(drawing).includes('extend')
			? drawing.style.extend === side || drawing.style.extend === 'both'
			: drawing.style[side === 'left' ? 'extendLeft' : 'extendRight'] === true;
	}

	function setDrawingExtension(drawing, side, on) {
		if (drawing.locked || (drawing.type === 'line' && !drawing.points[1])) return;
		if (DRAW.fieldsOf(drawing).includes('extend')) {
			const left = side === 'left' ? on : drawingExtension(drawing, 'left');
			const right = side === 'right' ? on : drawingExtension(drawing, 'right');
			const reversed = drawing.type === 'line' && drawing.points[0].t > drawing.points[1].t;
			const [start, end] = reversed ? [right, left] : [left, right];
			drawing.style.extend = start ? (end ? 'both' : 'left') : (end ? 'right' : 'none');
		}
		else drawing.style[side === 'left' ? 'extendLeft' : 'extendRight'] = on;
	}

	function rememberDrawingStyle(drawing) {
		// 글, 이미지, 담아 둔 봉 모양은 그 작도만의 내용이라 기본값으로 남기지 않는다.
		const { text, image, ratio, pattern, ...style } = drawing.style;
		state.drawingDefaults[drawing.tool] = structuredClone(style);
	}

	/** 고른 이미지 파일을 작게 줄여 작도에 담는다. 저장 공간이 작아서 긴 변을 480px로 제한한다. */
	function imageField(drawing, apply) {
		const { style } = drawing;
		const input = el('input', { type: 'file', accept: 'image/*' });
		input.addEventListener('change', async() => {
			const file = input.files?.[0];
			if (!file) return;
			try {
				const bitmap = await createImageBitmap(file);
				const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
				const canvas = el('canvas', { width: String(Math.round(bitmap.width * scale)), height: String(Math.round(bitmap.height * scale)) });
				canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
				if (drawing.locked) return;
				style.image = canvas.toDataURL('image/webp', 0.85);
				style.ratio = canvas.height / canvas.width;
				apply(true);
			}
			catch {
				toast('이미지를 읽지 못했습니다.');
			}
		});
		return [
			field('이미지 파일', input),
			field('너비 (px)', numberInput(style.imageWidth, { min: 20, max: 1200, step: 10 }, (value, commit) => {
				if (drawing.locked || !(value >= 20 && value <= 1200)) return;
				style.imageWidth = value;
				apply(commit);
			})),
		];
	}

	function levelsEditor(drawing, apply) {
		const { style, tool: toolId } = drawing;
		const box = el('div', { class: 'levels' });
		const render = () => {
			box.replaceChildren(
				el('div', { class: 'category', text: '레벨' }),
				...style.levels.map((level, i) => el('div', { class: 'level-row' },
					checkInput(level.on, (on) => {
						if (drawing.locked) return;
						level.on = on;
						apply(true);
					}),
					numberInput(level.value, { step: 0.001 }, (value, commit) => {
						if (!Number.isFinite(value)) return;
						if (drawing.locked) return;
						level.value = value;
						apply(commit);
					}),
					colorInput(level.color, (color, commit) => {
						if (drawing.locked) return;
						level.color = color;
						apply(commit);
					}),
					el('button', {
						class: 'ind-btn',
						title: '레벨 삭제', 'aria-label': '레벨 삭제',
						text: '×',
						onclick: () => {
							if (drawing.locked) return;
							style.levels.splice(i, 1);
							apply(true);
							render();
						},
					}))),
				el('div', { class: 'actions' },
					el('button', {
						class: 'text-btn',
						text: '기본 레벨',
						onclick: () => {
							if (drawing.locked) return;
							style.levels = DRAW.levelsFor(toolId);
							apply(true);
							render();
						},
					}),
					el('button', {
						class: 'text-btn',
						text: '＋ 레벨 추가',
						onclick: () => {
							if (drawing.locked) return;
							style.levels.push({ value: 2.618, color: '#787b86', on: true });
							apply(true);
							render();
						},
					})));
		};
		render();
		return box;
	}

	function openDrawingSettings(pane, drawing) {
		if (drawing.locked) return;
		const tool = DRAW.byId.get(drawing.tool);
		const style = drawing.style;
		const apply = (commit) => {
			if (drawing.locked) return;
			rememberDrawingStyle(drawing);
			drawingsChanged(commit);
			if (commit) pane.showDrawingBar(drawing);
		};
		const set = (key, convert = value => value) => (value, commit) => {
			if (drawing.locked) return;
			style[key] = convert(value);
			apply(commit);
		};
		const rows = [el('p', { class: 'title', text: tool.name })];
		for (const key of DRAW.fieldsOf(drawing)) {
			if (key === 'color') rows.push(field('색', colorInput(style.color, set('color'))));
			else if (key === 'width') rows.push(field('굵기', selectInput(style.width, WIDTH_OPTIONS, set('width', Number))));
			else if (key === 'dash') rows.push(field('선 종류', selectInput(style.dash, DASH_OPTIONS, set('dash'))));
			else if (key === 'extend') {
				for (const [side, label] of [['left', '왼쪽으로 연장'], ['right', '오른쪽으로 연장']]) {
					rows.push(field(label, checkInput(drawingExtension(drawing, side), (on, commit) => {
						setDrawingExtension(drawing, side, on);
						apply(commit);
					})));
				}
			}
			else if (key === 'direction') rows.push(field('방향', selectInput(style.direction, [['right', '오른쪽'], ['left', '왼쪽']], set('direction'))));
			else if (key === 'extendLeft') rows.push(field('왼쪽으로 연장', checkInput(style.extendLeft, set('extendLeft'))));
			else if (key === 'fill') {
				const input = el('input', { type: 'range', min: '0', max: '0.5', step: '0.01', value: String(style.fill) });
				rows.push(field('채우기 농도', listen(input, () => Number(input.value), set('fill'))));
			}
			else if (key === 'extendRight') rows.push(field('오른쪽으로 연장', checkInput(style.extendRight, set('extendRight'))));
			else if (key === 'showPrices') rows.push(field('가격 표시', checkInput(style.showPrices, set('showPrices'))));
			else if (key === 'size') {
				rows.push(field('글자 크기', numberInput(style.size, { min: 8, max: 72 }, (value, commit) => {
					if (value >= 8 && value <= 72) set('size')(value, commit);
				})));
			}
			else if (key === 'text') {
				const input = el('textarea', { rows: '3', spellcheck: 'false' });
				input.value = style.text;
				rows.push(listen(input, () => input.value, set('text')));
			}
			else if (key === 'levels') rows.push(levelsEditor(drawing, apply));
			else if (key === 'image') rows.push(...imageField(drawing, apply));
			else if (key === 'dev') {
				rows.push(field('표준편차 배수', numberInput(style.dev, { min: 0.5, max: 5, step: 0.5 }, (value, commit) => {
					if (value >= 0.5 && value <= 5) set('dev')(value, commit);
				})));
			}
		}
		if (rows.length === 1) rows.push(el('p', { class: 'hint', text: '이 도구는 바꿀 수 있는 설정이 없습니다.' }));
		popover.className = 'popover settings';
		openPopover(pane.drawBar.hidden ? pane.body : pane.drawBar, ...rows);
		const input = popover.querySelector('textarea');
		if (tool.edit && input) {
			input.focus();
			input.select();
		}
	}

	// ---------- 화면 안 최고가·최저가 ----------

	function visibleExtrema(bars, scale, width) {
		// 비교 종목에만 있는 시각도 논리 인덱스를 차지하므로 시간으로 주 종목의 구간을 찾는다.
		const range = scale.getVisibleRange();
		if (!range || !bars.length) return [];
		let first = Math.max(0, barIndexAt(bars, range.from));
		let last = barIndexAt(bars, range.to);
		// 시간 범위는 양 끝의 부분 봉까지 반올림된다. 중심이 화면 밖인 봉은 제외한다.
		if (first <= last && (bars[first].time < range.from || scale.timeToCoordinate(bars[first].time) < 0)) first++;
		if (first <= last && scale.timeToCoordinate(bars[last].time) > width) last--;
		let high, low;
		for (let i = first; i <= last; i++) {
			const bar = bars[i];
			if (Number.isFinite(bar.high) && (!high || bar.high >= high.high)) high = bar;
			if (Number.isFinite(bar.low) && (!low || bar.low <= low.low)) low = bar;
		}
		return [
			high && { name: '최고', time: high.time, price: high.high, color: 'up' },
			low && { name: '최저', time: low.time, price: low.low, color: 'down' },
		].filter(Boolean);
	}

	// 봉 양옆에서 시작해 범례, 리플레이 막대, 앞서 놓은 라벨을 피해 가까운 자리를 찾는다.
	function extremaBox(x, y, width, height, view, occupied) {
		const gap = 4;
		if (width + gap * 2 > view.width || height + gap * 2 > view.height) return null;
		const xs = [x + 10, x - width - 10, x - width / 2];
		const ys = [y - height / 2, y - height - 8, y + 8];
		for (const box of occupied) {
			xs.push(box.left - width - gap, box.right + gap);
			ys.push(box.top - height - gap, box.bottom + gap);
		}
		let best = null, distance = Infinity;
		for (const rawX of xs) for (const rawY of ys) {
			const left = Math.max(gap, Math.min(rawX, view.width - width - gap));
			const top = Math.max(gap, Math.min(rawY, view.height - height - gap));
			const right = left + width, bottom = top + height;
			const dx = Math.max(left - x, x - right, 0), dy = Math.max(top - y, y - bottom, 0);
			// 같은 높이에서 짧은 가로선으로 연결하는 쪽을 우선한다.
			const score = dx ** 2 + (dy * 2) ** 2 + Math.abs(top + height / 2 - y);
			if (score >= distance) continue;
			if (occupied.some(box => left < box.right + gap && right > box.left - gap
				&& top < box.bottom + gap && bottom > box.top - gap)) continue;
			best = { left, right, top, bottom };
			distance = score;
		}
		return best;
	}

	function drawExtrema(pane, context, view) {
		const scale = pane.chart.timeScale();
		const points = visibleExtrema(pane.bars, scale, view.width)
			.map(point => ({ ...point, x: scale.timeToCoordinate(point.time), y: view.priceY(point.price) }))
			.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= view.width && y >= 0 && y <= view.height);
		if (!points.length) return;
		const current = pane.bars.at(-1).close; // 리플레이에서는 마지막으로 공개된 봉
		const origin = pane.chartHost.getBoundingClientRect();
		const occupied = [pane.legend, pane.replayBar, pane.drawBar, pane.liveButton, pane.zoomOutButton]
			.filter(node => !node.hidden && node.parentElement === pane.body)
			.map(node => {
				const box = node.getBoundingClientRect();
				return { left: box.left - origin.left, right: box.right - origin.left,
					top: box.top - origin.top, bottom: box.bottom - origin.top };
			});
		for (const { x, y } of points) occupied.push({ left: x - 6, right: x + 6, top: y - 4, bottom: y + 4 });
		const colors = cssColors();
		context.save();
		context.font = `11px ${ view.font }`;
		context.textAlign = 'left';
		context.textBaseline = 'middle';
		for (const point of points) {
			const { x, y } = point;
			const change = (point.price - current) / current * 100;
			const title = `${ point.name } ${ view.formatPrice(point.price) }`;
			// 봉 시각에는 이미 차트의 시간대 오프셋이 적용되어 있다.
			const date = new Date(point.time * 1000).toISOString().slice(0, 10);
			const detail = `${ Number.isFinite(change) ? formatPercent(change) : '–' } · ${ date }`;
			const width = Math.ceil(Math.max(context.measureText(title).width, context.measureText(detail).width)) + 14;
			const box = extremaBox(x, y, width, 36, view, occupied);
			if (!box) continue;
			occupied.push(box);
			context.strokeStyle = view[point.color];
			context.lineWidth = 1;
			context.beginPath();
			context.moveTo(x, y);
			context.lineTo(Math.max(box.left, Math.min(x, box.right)), Math.max(box.top, Math.min(y, box.bottom)));
			context.stroke();
			context.beginPath();
			context.roundRect(box.left, box.top, width, 36, 5);
			context.fillStyle = colors.panel;
			context.fill();
			context.stroke();
			context.fillStyle = view.text;
			context.fillText(title, box.left + 7, box.top + 11);
			context.fillStyle = colors.muted;
			context.fillText(detail, box.left + 7, box.top + 25);
		}
		context.restore();
	}

	// ---------- 차트 패널 ----------

	// 전체 차트를 캡처하지 않고 십자선 주위 48px만 레이어 순서대로 두 배 확대한다.
	function paintTouchLoupe(loupe, plot, point) {
		const box = plot.getBoundingClientRect();
		const size = 96;
		const side = point.x < box.width / 2 ? point.x + 32 : point.x - size - 32;
		loupe.style.left = Math.max(0, Math.min(side, box.width - size)) + 'px';
		loupe.style.top = Math.max(0, Math.min(point.y - size / 2, box.height - size)) + 'px';
		const ctx = loupe.getContext('2d');
		ctx.clearRect(0, 0, loupe.width, loupe.height);
		for (const canvas of plot.querySelectorAll('canvas')) {
			const rect = canvas.getBoundingClientRect();
			if (!rect.width || !rect.height || !canvas.width || !canvas.height) continue;
			const x = point.x + box.left - rect.left;
			const y = point.y + box.top - rect.top;
			if (x < 0 || x >= rect.width || y < 0 || y >= rect.height) continue;
			const sx = canvas.width / rect.width;
			const sy = canvas.height / rect.height;
			ctx.drawImage(canvas, (x - 24) * sx, (y - 24) * sy, 48 * sx, 48 * sy, 0, 0, loupe.width, loupe.height);
		}
	}

	function openTouchSheet(pane) {
		if (activePane() !== pane) setActivePane(pane.index);
		openChartMenu(pane, 0, 0);
		popover.classList.add('touch-sheet');
		popover.style.left = popover.style.top = '';
		popover.prepend(el('div', { class: 'touch-sheet-head' },
			el('strong', { text: '차트 메뉴' }),
			el('button', { type: 'button', text: '닫기', onclick: closePopover })));
		popover.scrollTop = 0;
	}

	// 차트 터치에서는 mousedown이 발생하지 않을 수 있다.
	document.addEventListener('touchstart', event => {
		if (popover.classList.contains('touch-sheet') && !popover.contains(event.target)) closePopover();
	}, { capture: true, passive: true });

	// 작도 레이어가 소비하지 않은 터치만 관찰한다. 길게 누르기와 이동·핀치 판정은 LC에 맡긴다.
	function bindChartTouch(pane) {
		let cancel;
		function start(event) {
			if (event.touches.length !== 1 || event.defaultPrevented || activeTool || pane.picking || !pane.bars.length) return;
			const finger = event.touches[0];
			if (!pane.layer.localPosition(finger)) return;
			const plot = pane.chart.panes()[0].getHTMLElement();
			const controller = new AbortController();
			const options = { capture: true, passive: true, signal: controller.signal };
			let loupe, frame, moved = false;
			function track({ point, sourceEvent, paneIndex, time }) {
				if (!point || !sourceEvent || paneIndex !== 0) return;
				// 터치는 mouseenter 없이도 온다. 포인터가 이미 올라와 있으면 공통 핸들러가 전달한다.
				if (!pane.hovered) broadcastCrosshair(pane, time);
				if (!loupe) {
					loupe = el('canvas', { class: 'touch-loupe', width: 192, height: 192, 'aria-hidden': 'true' });
					pane.body.append(loupe);
				}
				cancelAnimationFrame(frame);
				frame = requestAnimationFrame(() => paintTouchLoupe(loupe, plot, point));
			}
			function stop(event) {
				controller.abort();
				pane.chart.unsubscribeCrosshairMove(track);
				cancelAnimationFrame(frame);
				loupe?.remove();
				if (loupe) broadcastCrosshair(pane, undefined);
				// 정상 종료는 LC의 OnTouchEnd에서 지운다.
				if (loupe && event?.type !== 'touchend') pane.chart.clearCrosshairPosition();
				cancel = null;
			}
			cancel = stop;
			pane.chart.subscribeCrosshairMove(track);
			window.addEventListener('touchstart', stop, options);
			window.addEventListener('touchcancel', stop, options);
			window.addEventListener('blur', stop, { signal: controller.signal });
			window.addEventListener('touchmove', e => {
				const touch = e.touches[0];
				if (e.touches.length !== 1 || touch.identifier !== finger.identifier) return stop();
				if (Math.hypot(touch.clientX - finger.clientX, touch.clientY - finger.clientY) > 8) moved = true;
			}, options);
			window.addEventListener('touchend', e => {
				stop(e);
				if (loupe && !moved && !e.touches.length && !activeTool && !pane.picking) openTouchSheet(pane);
			}, options);
			// Android의 길게 누르기 메뉴와 기존 우클릭 메뉴가 동시에 열리지 않게 한다.
			pane.root.addEventListener('contextmenu', e => {
				if (e.pointerType === 'mouse' || !pane.chartHost.contains(e.target)) return;
				e.preventDefault();
				e.stopPropagation();
			}, { capture: true, signal: controller.signal });
		}
		pane.chartHost.addEventListener('touchstart', start, { passive: true });
		return () => {
			cancel?.();
			pane.chartHost.removeEventListener('touchstart', start);
		};
	}

	let panes = [];
	let paneSerial = 0;
	const activePane = () => panes[activeTab().active] ?? panes[0];

	// 실계좌 차트 표시. 판매판은 개인 스크립트가 빠지므로 현황도 요청하지 않는다.
	const personalCharts = !!document.querySelector('script[src="personal/indicators.js"]');
	const positionRefreshMs = 60000;
	let positionRequestAt = -Infinity;
	let positionValidUntil = 0;
	let positionLevels = new Map();

	function chartPositionLevels(status) {
		const levels = new Map();
		if (!personalCharts || status?.error || status?.okxTrade?.connected === false || !Array.isArray(status?.holdings)) return levels;
		const valid = price => Number.isFinite(price) && price > 0;
		for (const row of status.holdings) {
			if (row?.acct !== 'live' || !valid(row.entry) || !row.sym) continue;
			// 장부에만 남았거나 거래소 조회가 실패하면 두 값이 모두 비어 있다.
			if (!valid(row.mark) && !Number.isFinite(row.upl)) continue;
			// 실제 계약 및 전략의 기준 차트만 연결한다. 현물·다른 결제 통화는 제외한다.
			const symbols = [`OKXF:${ row.sym }-USDT-SWAP`];
			if (row.market === 'coin') symbols.push(`BINANCEF:${ row.sym }USDT`);
			else if (row.market === 'stock') symbols.push(`YAHOO:${ row.sym }`);
			else continue;
			for (const symbol of symbols) {
				if (!levels.has(symbol)) levels.set(symbol, { entries: new Set(), stops: new Set() });
				const group = levels.get(symbol);
				group.entries.add(row.entry);
				if (valid(row.stop)) group.stops.add(row.stop);
			}
		}
		return levels;
	}

	function syncPositionLines(pane) {
		if (!pane.main || pane.dead) return;
		for (const line of pane.positionLines ?? []) pane.main.removePriceLine(line);
		pane.positionLines = [];
		const { symbol, interval } = pane.cfg;
		if (pane.replay || pane.picking || pane.loadedBarsKey !== `${ symbol }|${ interval }`) return;
		const levels = positionLevels.get(symbol);
		if (!levels || Date.now() >= positionValidUntil) return;
		const colors = cssColors();
		const add = (price, title, color, lineStyle) => pane.positionLines.push(pane.main.createPriceLine({
			price, title, color, lineStyle, lineWidth: 1, axisLabelVisible: true,
		}));
		for (const price of levels.entries) add(price, '전략 진입가', colors.accent, LC.LineStyle.Solid);
		for (const price of levels.stops) add(price, '전략 손절가', colors.down, LC.LineStyle.Dashed);
	}

	async function refreshPositionLines() {
		if (!personalCharts) return;
		const now = Date.now();
		if (positionLevels.size && now >= positionValidUntil) {
			positionLevels.clear();
			panes.forEach(syncPositionLines);
		}
		if (document.hidden || now - positionRequestAt < positionRefreshMs) return;
		if (!panes.some(pane => !pane.dead && !pane.replay && pane.loadedBarsKey && /^(OKXF|BINANCEF|YAHOO):/.test(pane.cfg.symbol))) return;
		positionRequestAt = now;
		// 분할 차트가 같은 현황을 쓴다. 응답이 멈춰도 이전 선을 남기지 않는다.
		let timeout;
		const status = await Promise.race([
			screenerRequest('status').catch(() => null),
			new Promise(resolve => { timeout = setTimeout(() => resolve(null), 10000); }),
		]);
		clearTimeout(timeout);
		if (positionRequestAt !== now) return;
		positionValidUntil = now + positionRefreshMs + 10000;
		positionLevels = chartPositionLevels(Date.now() - now < 10000 ? status : null);
		panes.forEach(syncPositionLines);
	}

	class Pane {
		constructor(tab, index, host) {
			this.paneKey = ++paneSerial;
			this.refreshDataWindow = () => dataWindow.refresh(this);
			this.tab = tab;
			this.index = index;
			this.cfg = tab.panes[index];
			this.bars = [];
			this.inds = [];
			this.quotePrecision = 2;
			this.token = 0;
			this.socket = null;
			this.main = null;
			this.priceLines = [];
			this.pendingRange = null;
			this.hovered = false;
			this.dead = false;
			this.loadingMore = null;
			this.noMore = false;
			this.dateTimer = 0;
			this.centeringDate = false;
			// 비교 종목: { symbol, color, series, bars, row, value, timer }
			this.compares = [];
			// 바 리플레이: { all, index, timer, speed }
			this.replay = null;
			this.picking = false;
			this.markers = null;

			this.buildDom(host);
			this.chart = LC.createChart(this.chartHost, {
				autoSize: true,
				crosshair: { mode: LC.CrosshairMode.Normal },
				trackingMode: { exitMode: LC.TrackingModeExitMode.OnTouchEnd },
				timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 6 },
				localization: { locale: 'ko-KR' },
			});
			this.layer = new DRAW.Layer({
				chart: this.chart,
				body: this.body,
				surface: this.chartHost,
				tzOffset: TZ_OFFSET,
				series: () => this.main,
				bars: () => this.bars,
				list: () => drawingsFor(this.cfg.symbol),
				tool: () => (activeTool ? DRAW.byId.get(activeTool) : null),
				toolDone: () => setTool(null),
				magnet: () => state.magnet,
				hidden: () => state.hideDrawings,
				defaults: id => DRAW.defaultStyle(id, state.drawingDefaults[id]),
				changed: commit => drawingsChanged(commit),
				selected: (drawing) => {
					this.showDrawingBar(drawing);
					if (drawing) panes.forEach(other => other !== this && other.layer.selectedId && other.layer.select(null));
					updateTreeSelection();
				},
				openMenu: (x, y, drawing) => openDrawingMenu(this, drawing, x, y),
				openChartMenu: (x, y) => openChartMenu(this, x, y),
				openAxisMenu: (x, y, index, axis, localY) => this.openAxisMenu(x, y, index, axis, localY),
				openSettings: drawing => openDrawingSettings(this, drawing),
				startTool: id => setTool(id),
				zoom: box => this.zoomTo(box),
				activate: () => setActivePane(this.index),
				formatPrice: price => this.formatChartPrice(price),
				fontFamily: () => cssColors().font,
				textColor: () => cssColors().text,
				countdown: () => this.countdown(),
				palette: () => {
					const colors = cssColors();
					return { text: colors.text, up: colors.up, down: colors.down };
				},
				// 선으로 그릴 수 없는 지표(매물대 등)가 가격 차트 위에 직접 그리는 부분.
				overlays: () => this.inds
					.filter(ind => ind.def.draw && !ind.def.paneDraw && ind.out?.$draw && !ind.cfg.hidden)
					.map(ind => ({ draw: (context, view) => ind.def.draw(context, view, ind.out.$draw, ind.cfg.params) }))
					.concat(state.chartSettings.showExtrema === false || !this.loadedBarsKey ? []
						: [{ draw: (context, view) => drawExtrema(this, context, view) }]),
			});
			this.body.classList.toggle('drawing', activeTool !== null);
			this.unbindChartTouch = bindChartTouch(this);

			this.chart.subscribeCrosshairMove((param) => {
				if (param.sourceEvent) clearTimeout(this.dateTimer);
				const index = param.time === undefined ? -1 : barIndexAt(this.bars, param.time);
				this.cursorTime = this.bars[index]?.time === param.time ? param.time : undefined;
				this.updateLegend(this.cursorTime === undefined ? undefined : index);
				syncCrosshairMove(this, param);
				this.movePlus(param);
			});
			this.chart.subscribeClick(param => this.onChartClick(param));
			this.chart.timeScale().subscribeVisibleTimeRangeChange(range => broadcastRange(this, range));
			this.root.addEventListener('pointerdown', () => this.claimRangeSync(), true);
			this.chartHost.addEventListener('wheel', () => this.claimRangeSync(), { capture: true, passive: true });
			this.chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
				if (!range) return;
				if (range.from < 20 && !this.centeringDate) this.loadMore();
				this.liveButton.hidden = range.to >= this.bars.length - 1;
			});
			this.chartHost.addEventListener('wheel', event => this.handleAxisWheel(event), { capture: true, passive: false });
			// 가격축 자릿수가 바뀌어도 시간축 너비는 눈금을 제외한 실제 차트 폭이다.
			const fitLegend = width => this.body.style.setProperty('--legend-width', Math.max(0, width - 16) + 'px');
			this.chart.timeScale().subscribeSizeChange(fitLegend);
			fitLegend(this.chart.timeScale().width());
			this.resizeObserver = new ResizeObserver(() => {
				this.positionLegends();
				if (!this.replayBar.hidden) this.placeReplayBar();
			});
			// 패널 사이 경계를 끌면 이름표가 따라가고, 놓으면 높이를 저장한다.
			this.chartHost.addEventListener('pointerdown', () => this.followPaneDrag(), true);
			this.resizeObserver.observe(this.body);

			this.applyTheme();
			this.createMain();
			this.renderHead();
			this.buildIndicators();
			this.load();
		}

		buildDom(host) {
			this.symbolButton = el('button', {
				class: 'symbol-btn',
				title: '심볼 변경',
				onclick: () => openSymbolPicker(this.symbolButton, symbol => setSymbol(this, symbol)),
			});
			this.intervalButtons = MAIN_INTERVALS.map(id =>
				el('button', { text: intervalLabel(id), onclick: () => this.setInterval(id) }));
			this.moreIntervals = el('button', { class: 'more-int', title: '다른 주기', 'aria-label': '다른 주기 선택' });
			this.moreIntervals.addEventListener('click', () => this.openIntervalMenu());
			this.typeButton = el('button', { class: 'chip', title: '차트 종류', 'data-action': 'type' }, icon('candles'), el('span'));
			this.typeButton.addEventListener('click', () => this.openTypeMenu());
			const indicatorButton = el('button', { class: 'chip', title: '지표 검색', 'data-action': 'indicators' }, icon('indicator'), el('span', { text: '지표' }));
			indicatorButton.addEventListener('click', () => {
				if (activePane() !== this) setActivePane(this.index);
				openIndicatorPicker(indicatorButton, this);
			});
			const alertKinds = alertTabs().map(([, label]) => label).join(', ');
			const alertButton = el('button', { class: 'chip', title: `알림 추가: ${ alertKinds }`, 'data-action': 'alert' }, icon('bell'), el('span', { text: '알림' }));
			alertButton.addEventListener('click', () => openAlertEditor(alertButton, this));
			const compareButton = el('button', { class: 'chip', title: '종목 비교: 다른 종목을 % 기준으로 겹쳐 봅니다', 'data-action': 'compare' }, icon('plus'), el('span', { text: '비교' }));
			compareButton.addEventListener('click', () => openSymbolPicker(compareButton, symbol => this.addCompare(symbol)));
			const strategyButton = el('button', {
				class: 'chip', 'data-action': 'backtest', 'aria-haspopup': 'dialog',
				'aria-label': '전략 백테스트 및 모의 자동매매',
				title: '전략 백테스트 및 모의 자동매매 열기 · 실주문 없이 이 창에서만 실행합니다',
				onclick: () => {
					if (activePane() !== this) setActivePane(this.index);
					openStrategy();
				},
			}, icon('indicator'), el('span', { text: '전략·모의' }));

			const ohlc = el('div', { class: 'legend-row' });
			const cell = (label) => {
				const value = el('b');
				ohlc.append(el('span', {}, `${ label } `, value));
				return value;
			};
			this.cells = { open: cell('시'), high: cell('고'), low: cell('저'), close: cell('종'), change: el('b') };
			ohlc.append(this.cells.change);
			this.conditionAlerts = el('button', { class: 'legend-row cond-alerts', hidden: '', title: '오른쪽 알림 패널 보기', onclick: () => {
				state.collapsed.alerts = false;
				renderPanelCollapse();
				save();
				const heading = $('alerts-panel').querySelector('.panel-toggle');
				heading.focus({ preventScroll: true });
				$('alerts-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
			} });
			this.legend = el('div', { class: 'legend' }, ohlc, this.conditionAlerts);
			this.status = el('div', { class: 'status' });
			this.chartHost = el('div', { class: 'chart' });
			this.drawBar = el('div', { class: 'draw-bar', hidden: '' });
			this.liveButton = iconButton('live', '최신 봉으로 이동', { class: 'icon-btn live-btn', hidden: '' });
			this.liveButton.addEventListener('click', () => this.chart.timeScale().scrollToRealTime());
			this.body = el('div', { class: 'pane-body' }, this.chartHost, this.legend, this.status, this.drawBar, this.liveButton);

			this.clock = el('span', { class: 'clock' });
			this.logButton = el('button', { class: 'foot-btn', title: '로그 눈금 (Alt+L)', text: '로그', onclick: () => this.toggleLog() });
			this.invertButton = el('button', { class: 'foot-btn', title: '눈금 뒤집기 (Alt+I)', text: '뒤집기', onclick: () => this.toggleInvert() });
			this.autoButton = el('button', { class: 'foot-btn', title: '가격 눈금 자동 맞춤', text: '자동', onclick: () => this.toggleAuto() });
			this.sessionButton = el('button', {
				class: 'foot-btn',
				title: '확장 거래 시간: 장전·장후 거래를 분·시간 봉에 함께 보여 줍니다. 끄면 정규 거래 시간만 보입니다.',
				text: '확장 시간',
				onclick: () => toggleExtended(),
			});
			this.zoomOutButton = iconButton('zoomout', '확대 이전 화면으로', { class: 'icon-btn zoom-out-btn', hidden: '' });
			this.zoomOutButton.addEventListener('click', () => this.zoomOut());
			this.body.append(this.zoomOutButton);
			this.zoomStack = [];
			this.replayButton = el('button', { class: 'foot-btn', title: '바 리플레이: 고른 봉부터 한 봉씩 다시 보여 줍니다', text: '리플레이', onclick: () => this.toggleReplay() });
			this.clearTradesButton = el('button', { class: 'foot-btn', text: '거래 표시 지우기', hidden: '', onclick: () => this.clearTrades() });
			this.replayBar = el('div', { class: 'replay-bar', hidden: '' });
			this.plusButton = el('button', { class: 'price-plus', hidden: '', title: '이 가격에 지정가 주문(리플레이 모의 매매) 또는 알림', 'aria-label': '이 가격에 지정가 주문 또는 알림', text: '+' });
			this.plusButton.addEventListener('click', () => this.openPlusMenu());
			this.body.append(this.replayBar, this.plusButton);
			const foot = el('div', { class: 'pane-foot' },
				...RANGES.map(([label, interval, count]) =>
					el('button', { class: 'foot-btn range-btn', text: label, onclick: () => this.setRange(interval, count) })),
				el('span', { class: 'spacer' }),
				this.replayButton,
				this.clearTradesButton,
				this.clock,
				this.sessionButton,
				this.logButton,
				this.invertButton,
				this.autoButton);
			this.foot = foot;

			this.root = el('div', { class: 'pane' },
				el('div', { class: 'pane-head' },
					this.symbolButton,
					el('div', { class: 'seg' }, ...this.intervalButtons, this.moreIntervals),
					this.typeButton,
					indicatorButton,
					alertButton,
					compareButton,
					strategyButton),
				this.body,
				foot);
			this.root.addEventListener('mousedown', () => setActivePane(this.index));
			if (this.tab.layout > 1) {
				this.maximizeButton = iconButton('maximize', '칸 최대화', {
					'data-action': 'maximize', onclick: () => togglePaneMaximize(this),
				});
				const head = this.root.querySelector('.pane-head');
				head.append(this.maximizeButton);
				head.addEventListener('dblclick', event => {
					if (event.target === head) togglePaneMaximize(this);
				});
				this.chartHost.addEventListener('dblclick', event => {
					// 작도 완료 직후의 두 번째 클릭과 축 초기화는 차트에 맡긴다.
					if (event.defaultPrevented || activeTool || this.picking || performance.now() - this.layer.committedAt < 500) return;
					const rect = this.chartHost.getBoundingClientRect();
					const time = this.chart.timeScale();
					if (event.clientX - rect.left < time.width() && event.clientY < rect.bottom - time.height()) {
						togglePaneMaximize(this);
					}
				});
			}
			this.body.addEventListener('mouseenter', () => {
				this.hovered = true;
			});
			this.body.addEventListener('mouseleave', () => {
				this.hovered = false;
				this.cursorTime = undefined;
				this.plusButton.hidden = true;
				this.updateLegend();
				broadcastCrosshair(this, undefined);
			});
			host.append(this.root);
		}

		renderHead() {
			this.symbolButton.replaceChildren(
				logo(this.cfg.symbol),
				el('span', { text: symbolTitle(this.cfg.symbol) }),
				el('small', { text: symbolInfo(this.cfg.symbol).exch }));
			MAIN_INTERVALS.forEach((id, i) => this.intervalButtons[i].classList.toggle('on', id === this.cfg.interval));
			const extra = !MAIN_INTERVALS.includes(this.cfg.interval);
			this.moreIntervals.textContent = extra ? `${ intervalLabel(this.cfg.interval) } ▾` : '▾';
			this.moreIntervals.classList.toggle('on', extra);
			this.typeButton.lastChild.textContent = CHART_TYPES.find(([id]) => id === this.cfg.chartType)[1];
			this.refreshScaleButtons();
		}

		applyTheme(refreshCandles = true) {
			const colors = cssColors();
			// indicators.js의 신호 판정용 원색은 보존하고 차트 점에만 현재 색을 입힌다.
			this.indicatorColors = new Map([
				['#31bd65', colors.up], ['#eb4b6d', colors.down],
				['rgba(49, 189, 101, 0.45)', colors.up + '73'],
				['rgba(235, 75, 109, 0.45)', colors.down + '73'],
			]);
			this.chart.applyOptions({
				layout: {
					background: { type: LC.ColorType.Solid, color: colors.panel },
					textColor: colors.muted,
					fontFamily: colors.font,
					// 출처는 화면 하단의 문구와 링크로 표시한다.
					attributionLogo: false,
					panes: { separatorColor: colors.border },
				},
				grid: {
					vertLines: { color: colors.grid, visible: ['both', 'vert'].includes(state.chartSettings.grid) },
					horzLines: { color: colors.grid, visible: ['both', 'horz'].includes(state.chartSettings.grid) },
				},
				rightPriceScale: { borderColor: colors.border },
				timeScale: { borderColor: colors.border },
			});
			this.main?.applyOptions(this.mainOptions());
			if (refreshCandles && this.main) {
				if (['hollow', 'columns', 'highlow'].includes(this.cfg.chartType) || this.bars.some(bar => bar.ext)) {
					this.main.setData(this.mainData());
				}
				if (this.replay?.account) this.showPaperMarks();
			}
		}

		// ----- 가격 시리즈 -----

		mainOptions() {
			const colors = cssColors();
			const type = this.cfg.chartType;
			if (type === 'line') return { color: colors.accent, lineWidth: 2 };
			if (type === 'step') return { color: colors.accent, lineWidth: 2, lineType: LC.LineType.WithSteps };
			if (type === 'area') return { lineColor: colors.accent, topColor: `${ colors.accent }55`, bottomColor: `${ colors.accent }05`, lineWidth: 2 };
			if (type === 'baseline') return {
				baseValue: { type: 'price', price: this.bars[0]?.open ?? 0 }, lineWidth: 2,
				topLineColor: colors.up, topFillColor1: colors.up + '55', topFillColor2: colors.up + '05',
				bottomLineColor: colors.down, bottomFillColor1: colors.down + '05', bottomFillColor2: colors.down + '55',
			};
			if (type === 'columns' || type === 'highlow') return { color: colors.up };
			if (type === 'bars') return { upColor: colors.up, downColor: colors.down };
			// 양봉의 투명한 몸통 색이 현재가 선까지 지우지 않게 한다.
			if (type === 'hollow') return { borderVisible: true, priceLineColor: colors.accent };
			const neutral = state.chartSettings.wick === 'neutral';
			return { borderVisible: false, upColor: colors.up, downColor: colors.down,
				wickUpColor: neutral ? colors.muted : colors.up, wickDownColor: neutral ? colors.muted : colors.down };
		}

		/** 차트 종류에 맞는 가격 시리즈를 만든다. 가격 패널이 비지 않도록 새 것을 먼저 추가한다. */
		createMain() {
			const definition = {
				line: LC.LineSeries,
				step: LC.LineSeries,
				area: LC.AreaSeries,
				baseline: LC.BaselineSeries,
				columns: LC.HistogramSeries,
				bars: LC.BarSeries,
			}[this.cfg.chartType] ?? LC.CandlestickSeries;
			const previous = this.main;
			const order = previous?.seriesOrder?.();
			const options = { ...this.mainOptions(), priceFormat: this.seriesPriceFormat() };
			const next = this.cfg.chartType === 'highlow'
				? this.chart.addCustomSeries(highLowSeries(), options, 0)
				: this.chart.addSeries(definition, options, 0);
			if (previous) {
				if (this.replay?.account) this.clearPaperMarks();
				previous.detachPrimitive(this.layer);
				this.chart.removeSeries(previous);
				// 새로 추가한 컬럼 등이 기존 지표·비교선을 덮지 않도록 원래 순서를 지킨다.
				if (order >= 0) next.setSeriesOrder(order);
			}
			this.main = next;
			this.main.attachPrimitive(this.layer);
			this.main.setData(this.mainData());
			if (this.replay?.account) this.showPaperMarks();
			else if (this.markers) this.markers = LC.createSeriesMarkers(this.main, this.markers.markers());
			this.priceLines = [];
			this.positionLines = [];
			this.syncPriceLines();
			this.applyScale();
		}

		get precision() {
			const { precision } = state.chartSettings;
			return precision === 'auto' ? this.quotePrecision : precision;
		}

		formatChartPrice(price, autoPrecision = this.quotePrecision) {
			if (state.chartSettings.precision === 'auto') return formatPrice(price, autoPrecision);
			return formatPrice(price, this.precision, true);
		}

		seriesPriceFormat(autoPrecision = this.quotePrecision) {
			const precision = state.chartSettings.precision === 'auto' ? autoPrecision : this.precision;
			return { type: 'price', precision, minMove: 10 ** -precision };
		}

		// 같은 봉은 직전 확정값에서 다시 시작하고 새 봉에서만 기준을 한 칸 전진한다.
		heikinData(tailOnly) {
			const bars = this.bars, bar = bars.at(-1), tail = this.heikinTail;
			if (tailOnly && bar && tail?.bars === bars && tail.first === bars[0]) {
				const append = tail.count + 1 === bars.length && tail.raw === bars.at(-2);
				const replace = tail.count === bars.length && tail.raw.time === bar.time && tail.before === bars.at(-2);
				if (append || replace) {
					const previous = append ? tail.point : tail.previous;
					const open = previous ? (previous.open + previous.close) / 2 : (bar.open + bar.close) / 2;
					const close = (bar.open + bar.high + bar.low + bar.close) / 4;
					const point = { time: bar.time, open, high: Math.max(bar.high, open, close), low: Math.min(bar.low, open, close), close };
					this.heikinTail = { bars, first: bars[0], count: bars.length, before: bars.at(-2), raw: bar, previous, point };
					return [point];
				}
			}
			const data = heikinAshi(bars);
			this.heikinTail = bar && { bars, first: bars[0], count: bars.length, before: bars.at(-2), raw: bar, previous: data.at(-2), point: data.at(-1) };
			return data;
		}

		mainData(tailOnly = false) {
			const type = this.cfg.chartType;
			if (type === 'heikin') return this.heikinData(tailOnly);
			this.heikinTail = null;
			const bars = tailOnly ? this.bars.slice(-1) : this.bars;
			if (['line', 'step', 'area', 'baseline'].includes(type)) return bars.map(bar => ({ time: bar.time, value: bar.close }));
			let colors;
			return bars.map(({ time, open, high, low, close, ext }, index) => {
				if (!ext && (type === 'candles' || type === 'bars')) return { time, open, high, low, close };
				colors ??= cssColors();
				// 속 빈 캔들은 직전 종가로 색을, 시가로 몸통 채움을 정한다.
				const previousIndex = tailOnly ? this.bars.length - 2 : index - 1;
				const reference = type === 'hollow' ? this.bars[previousIndex]?.close ?? open : open;
				const alpha = ext ? '66' : '';
				const color = (close >= reference ? colors.up : colors.down) + alpha;
				if (type === 'columns') return { time, value: close, color };
				const point = { time, open, high, low, close };
				if (type === 'highlow' || (type === 'bars' && ext)) return { ...point, color };
				if (type !== 'hollow' && !ext) return point;
				const wickColor = state.chartSettings.wick === 'neutral' ? colors.muted + alpha : color;
				const hollow = type === 'hollow' && close >= open;
				return { ...point, color: hollow ? 'transparent' : color, wickColor, borderColor: color };
			});
		}

		/** 장전·장후 거래를 따로 받을 수 있는 종목인지. */
		hasSessions() {
			const type = symbolInfo(this.cfg.symbol).type;
			return PROV.resolve(this.cfg.symbol).provider.sessions === true && (type === 'stock' || type === 'fund');
		}

		/** 확대 도구로 고른 영역(봉 번호와 가격 범위)을 화면에 꽉 채운다. */
		zoomTo(box) {
			const timeScale = this.chart.timeScale();
			const scale = this.main.priceScale();
			this.zoomStack.push({ range: timeScale.getVisibleLogicalRange(), auto: scale.options().autoScale, prices: scale.getVisibleRange() });
			timeScale.setVisibleLogicalRange({ from: box.from - 0.5, to: box.to + 0.5 });
			// 상대 눈금은 보이는 첫 봉에 따라 기준가가 바뀌므로 시간축만 확대한다.
			if (this.relativeScale) scale.setAutoScale(true);
			else {
				scale.setAutoScale(false);
				scale.setVisibleRange({ from: box.low, to: box.high });
			}
			this.zoomOutButton.hidden = false;
			this.refreshScaleButtons();
		}

		zoomOut() {
			const previous = this.zoomStack.pop();
			this.zoomOutButton.hidden = this.zoomStack.length === 0;
			if (!previous) return;
			const scale = this.main.priceScale();
			if (previous.range) this.chart.timeScale().setVisibleLogicalRange(previous.range);
			if (this.relativeScale || previous.auto || !previous.prices) scale.setAutoScale(true);
			else scale.setVisibleRange(previous.prices);
			this.refreshScaleButtons();
		}

		canSetScaleMode(mode) {
			return !this.cfg.compare.length || mode === 'percent' || mode === 'indexed';
		}

		get scaleMode() {
			return this.canSetScaleMode(this.cfg.scaleMode) ? this.cfg.scaleMode : 'percent';
		}

		get relativeScale() {
			return this.scaleMode === 'percent' || this.scaleMode === 'indexed';
		}

		applyScale() {
			const overlayAtBottom = this.cfg.indicators.some(item => IND.byId.get(item.type)?.scale === 'bottom');
			const modes = {
				normal: LC.PriceScaleMode.Normal, log: LC.PriceScaleMode.Logarithmic,
				percent: LC.PriceScaleMode.Percentage, indexed: LC.PriceScaleMode.IndexedTo100,
			};
			const scale = this.main.priceScale();
			const mode = modes[this.scaleMode];
			const changed = scale.options().mode !== mode;
			scale.applyOptions({
				mode,
				invertScale: this.cfg.invert,
				scaleMargins: { top: 0.1, bottom: overlayAtBottom ? 0.22 : 0.08 },
			});
			if (changed) {
				scale.setAutoScale(true);
				this.zoomStack.length = 0;
				this.zoomOutButton.hidden = true;
			}
			// 보조 패널 지표는 항상 정방향 일반 눈금을 쓴다.
			for (let i = 1; i < this.chart.panes().length; i++) this.chart.panes()[i].priceScale('right').applyOptions({ mode: LC.PriceScaleMode.Normal, invertScale: false });
			this.refreshScaleButtons();
		}

		customIntervalFor(value) {
			const minutes = intervalMinutes(value);
			if (!minutes || minutes >= 1440) return null;
			return PROV.customInterval(minutes % 60 ? minutes + 'm' : minutes / 60 + 'h');
		}

		openIntervalMenu() {
			const groups = [['분', ['1m', '3m', '5m', '15m', '30m']], ['시간', ['1h', '2h', '4h', '6h', '12h']], ['일 이상', ['1d', '1w', '1M']]];
			if (state.customIntervals.length) groups.push(['사용자 정의', state.customIntervals]);
			popover.className = 'popover';
			openPopover(this.moreIntervals, ...groups.flatMap(([title, ids]) => [
				el('div', { class: 'category', text: title }),
				el('div', { class: ids === state.customIntervals ? 'int-grid custom' : 'int-grid' }, ...ids.map(id => el('button', {
					class: `option${ id === this.cfg.interval ? ' on' : '' }`,
					text: intervalLabel(id),
					onclick: () => {
						closePopover();
						this.setInterval(id);
					},
				}))),
			]), el('button', { class: 'option', text: '+ 사용자 주기 추가', onclick: () => {
				closePopover();
				openCommands(this, '');
			} }));
		}

		openTypeMenu() {
			openPopover(this.typeButton, ...CHART_TYPES.map(([id, label]) => el('button', {
				class: `option${ id === this.cfg.chartType ? ' on' : '' }`,
				text: label,
				onclick: () => {
					closePopover();
					if (id === this.cfg.chartType) return;
					this.cfg.chartType = id;
					save();
					this.createMain();
					this.renderHead();
				},
			})));
		}

		setScaleMode(mode) {
			if (!this.canSetScaleMode(mode)) return;
			this.cfg.scaleMode = mode;
			save();
			this.applyScale();
		}

		toggleLog() {
			this.setScaleMode(this.scaleMode === 'log' ? 'normal' : 'log');
		}

		toggleInvert() {
			this.cfg.invert = !this.cfg.invert;
			save();
			this.applyScale();
		}

		openAxisMenu(x, y, index, axis, localY) {
			const items = [{ label: '자동 맞춤', action: () => {
				axis.setAutoScale(true);
				this.refreshScaleButtons();
			} }];
			if (index === 0) {
				const { symbol, interval } = this.cfg;
				const token = this.token;
				const loaded = () => !this.dead && this.token === token && this.cfg.symbol === symbol && this.cfg.interval === interval
					&& this.loadedBarsKey === `${ symbol }|${ interval }` && Number.isFinite(this.bars.at(-1)?.time);
				// LC 5.2.1은 퍼센트·100 기준에서도 주 시리즈의 기준가로 실제 가격을 돌려준다.
				const rawPrice = loaded() ? this.main.coordinateToPrice(localY) : null;
				const price = Number.isFinite(rawPrice) ? Number(rawPrice.toFixed(this.quotePrecision)) : null;
				// 기준가가 0이거나 유효한 범위가 없으면 원래 좌표로 돌아오지 않는다.
				const yBack = this.relativeScale && price !== null ? this.main.priceToCoordinate(rawPrice) : localY;
				const ready = Number.isFinite(price) && Number.isFinite(yBack) && Math.abs(yBack - localY) < 1;
				items.push(
					null,
					...Object.entries(SCALE_MODES).map(([mode, label]) => ({
						label, checked: this.scaleMode === mode,
						disabled: !this.canSetScaleMode(mode),
						action: () => this.setScaleMode(mode),
					})),
					null,
					{ label: '눈금 뒤집기', checked: this.cfg.invert, action: () => this.toggleInvert() },
					null,
					{ label: '이 가격에 수평선 그리기', disabled: !ready, action: () => {
						if (!ready || !loaded()) return;
						const time = this.layer.timeOfLogical(this.bars.length - 1);
						const drawing = {
							id: uid(), tool: 'hline', type: 'hline', points: [{ t: time, p: price }],
							style: DRAW.defaultStyle('hline', state.drawingDefaults.hline),
						};
						drawingsFor(this.cfg.symbol).push(drawing);
						drawingsChanged(true);
						this.layer.select(drawing.id);
					} },
					{ label: '이 가격에 알림 추가', disabled: !ready || price <= 0, action: () => {
						if (ready && price > 0 && loaded()) openAlertEditor(this.autoButton, this, 'price', null, null, price);
					} });
			}
			openContextMenu(x, y, items);
		}

		toggleAuto() {
			const scale = this.main.priceScale();
			scale.setAutoScale(!scale.options().autoScale);
			this.refreshScaleButtons();
		}

		refreshScaleButtons() {
			if (!this.main) return;
			this.logButton.disabled = !this.canSetScaleMode('log');
			this.logButton.classList.toggle('on', this.scaleMode === 'log');
			this.logButton.setAttribute('aria-pressed', String(this.scaleMode === 'log'));
			this.invertButton.classList.toggle('on', this.cfg.invert);
			this.invertButton.setAttribute('aria-pressed', String(this.cfg.invert));
			this.sessionButton.hidden = !this.hasSessions();
			this.sessionButton.classList.toggle('on', state.extended);
			this.autoButton.disabled = this.relativeScale;
			this.autoButton.classList.toggle('on', this.main.priceScale().options().autoScale);
		}

		/** 가격 축 위에서 휠을 굴리면 그 패널의 가격 범위를 늘리거나 줄인다. Shift를 누르면 위아래로 민다. */
		handleAxisWheel(event) {
			const plotWidth = this.chart.timeScale().width();
			const chartPanes = this.chart.panes();
			for (let i = 0; i < chartPanes.length; i++) {
				const node = chartPanes[i].getHTMLElement();
				if (!node) continue;
				const rect = node.getBoundingClientRect();
				if (event.clientY < rect.top || event.clientY > rect.bottom) continue;
				if (event.clientX < rect.left + plotWidth) return;
				const ind = this.inds.find(candidate => candidate.pane === i);
				const series = i === 0 ? this.main : ind && Object.values(ind.series)[0];
				const scale = series?.priceScale();
				const range = scale?.getVisibleRange();
				if (!range) return;
				event.preventDefault();
				event.stopPropagation();
				if (i === 0 && this.relativeScale) {
					scale.setAutoScale(true);
					this.refreshScaleButtons();
					return;
				}
				let { from, to } = range;
				if (event.shiftKey) {
					const shift = (to - from) * event.deltaY * 0.001;
					from += shift;
					to += shift;
				}
				else {
					const pivot = series.coordinateToPrice(event.clientY - rect.top) ?? (from + to) / 2;
					const factor = Math.exp(event.deltaY * 0.0015);
					from = pivot - (pivot - from) * factor;
					to = pivot + (to - pivot) * factor;
				}
				// 자동 맞춤을 끄면 차트를 위아래로도 끌 수 있다.
				scale.setAutoScale(false);
				scale.setVisibleRange({ from, to });
				this.refreshScaleButtons();
				return;
			}
		}

		setInterval(interval) {
			if (!Object.hasOwn(INTERVAL_SECONDS, interval)) {
				registerInterval(interval, state.customIntervals);
				if (!Object.hasOwn(INTERVAL_SECONDS, interval)) return toast('지원하지 않는 차트 주기입니다.');
			}
			const changed = syncConfigs(this, 'intervalSync').filter(cfg => cfg.interval !== interval);
			if (!changed.length) return;
			for (const cfg of changed) cfg.interval = interval;
			for (const pane of panes) {
				if (!changed.includes(pane.cfg)) continue;
				if (pane !== this) pane.pendingRange = null;
				pane.renderHead();
				pane.load();
			}
			save();
			notifyChange();
		}

		claimRangeSync() {
			const options = state.syncGroups[this.cfg.syncGroup];
			if (options?.rangeSync) rangeSources.set(options, this.paneKey);
		}

		setRange(interval, count) {
			this.pendingRange = count;
			if (interval !== this.cfg.interval) this.setInterval(interval);
			else if (this.bars.length) this.applyRange();
			else this.load();
		}

		applyRange() {
			this.claimRangeSync();
			const count = this.pendingRange;
			this.pendingRange = null;
			const total = this.bars.length;
			if (count === 0) this.chart.timeScale().fitContent();
			else this.chart.timeScale().setVisibleLogicalRange({ from: total - count, to: total + 3 });
		}

		changeSymbol(symbol) {
			if (symbol === this.cfg.symbol) return;
			this.layer.cancel();
			this.layer.select(null);
			this.cfg.symbol = symbol;
			this.renderHead();
			this.load();
		}

		lastPrice() {
			return this.bars[this.bars.length - 1]?.close;
		}

		// ----- 지표 -----

		addIndicator(type) {
			const def = IND.byId.get(type);
			if (!def) return;
			const recolor = def.plots.length === 1 && def.plots[0].type === 'line' && !def.plots[0].fixedColor;
			const used = this.cfg.indicators.filter(item => Object.values(item.style).some(style => style.color)).length;
			const nextId = indicatorIdSource(workspaceTabs(state));
			const options = recolor ? { color: PALETTE[used % PALETTE.length] } : {};
			this.cfg.indicators.push(newIndicator(type, options, nextId()));
			indicatorsChanged(this, nextId);
		}

		removeIndicator(id) {
			const item = this.cfg.indicators.find(item => item.id === id);
			if (!item) return;
			const parent = item.companionOf && this.cfg.indicators.find(candidate => candidate.id === item.companionOf);
			if (parent) {
				const link = IND.byId.get(parent.type).companions.find(([, type]) => type === item.type);
				if (link) parent.params[link[0]] = 0;
			}
			this.cfg.indicators = this.cfg.indicators.filter(item => {
				if (item.id !== id && item.companionOf !== id) return true;
				delete state.paneSizes[item.id];
				return false;
			});
			indicatorsChanged(this);
		}

		moveIndicator(id, offset) {
			const list = this.cfg.indicators;
			const index = list.findIndex(item => item.id === id);
			const target = index + offset;
			if (index < 0 || target < 0 || target >= list.length) return;
			const [item] = list.splice(index, 1);
			list.splice(target, 0, item);
			indicatorsChanged(this);
		}

		updateIndicator(id, params) {
			const item = this.cfg.indicators.find(candidate => candidate.id === id);
			if (!item) return;
			item.params = sanitizeParams(IND.byId.get(item.type), params);
			indicatorsChanged(this);
		}

		toggleIndicator(id) {
			const item = this.cfg.indicators.find(candidate => candidate.id === id);
			if (!item) return;
			if (item.companionOf) { this.removeIndicator(id); return; }
			item.hidden = !item.hidden;
			// 세트가 만든 패널은 부모의 표시 여부에 따라 기존처럼 붙이거나 뗀다.
			if (this.cfg.indicators.some(child => child.companionOf === id)) { indicatorsChanged(this); return; }
			// 보조 패널의 값 라벨이 사라져도 모든 패널이 공유하는 가격 축 폭을 지킨다.
			const axis = this.chart.priceScale('right');
			const width = axis.width();
			if (width > axis.options().minimumWidth) axis.applyOptions({ minimumWidth: width });
			this.restyleIndicators();
			if (!item.hidden && this.loadedBarsKey) this.ensureIndicatorHistory();
			this.layer.redraw();
			save();
			onIndicatorListChange?.();
		}

		styleOf(item, plot) {
			const style = item.style[plot.k] ?? {};
			return {
				color: style.color ?? plot.color,
				width: style.width ?? plot.width ?? 1,
				visible: !item.hidden && !style.hidden,
			};
		}

		priceFormat(def) {
			if (def.fmt === 'vol') return { type: 'volume' };
			const precision = def.fmt === 'osc' ? 2 : this.precision;
			return { type: 'price', precision, minMove: 10 ** -precision };
		}

		formatValue(def, value, precision) {
			if (def.fmt === 'vol') return `${ value < 0 ? '-' : '' }${ formatVolume(Math.abs(value)) }`;
			if (def.fmt === 'osc') return value.toFixed(2);
			return precision === undefined ? this.formatChartPrice(value) : formatPrice(value, precision);
		}

		/** 설정이 바뀔 때마다 지표 시리즈를 모두 다시 만든다. 보조 패널 번호가 항상 연속이 된다. */
		buildIndicators() {
			const timeScale = this.chart.timeScale();
			const range = timeScale.getVisibleLogicalRange();
			for (const ind of this.inds) {
				for (const series of Object.values(ind.series)) this.chart.removeSeries(series);
				ind.row.remove();
			}
			this.inds = [];
			const muted = cssColors().muted;
			let nextPane = 1;
			for (const cfg of this.cfg.indicators) {
				if (cfg.companionOf && cfg.hidden) continue;
				const def = IND.byId.get(cfg.type);
				if (!def) continue;
				const pane = def.overlay ? 0 : nextPane++;
				const onBottom = def.scale === 'bottom';
				const series = {};
				for (const plot of def.plots) {
					const options = {
						color: plot.color,
						priceFormat: this.priceFormat(def),
						priceLineVisible: false,
						lastValueVisible: cfg.axisLabel ?? def.axisLabel ?? !def.overlay,
						crosshairMarkerVisible: false,
					};
					if (onBottom) options.priceScaleId = '';
					if (plot.type === 'hist') {
						series[plot.k] = this.chart.addSeries(LC.HistogramSeries, options, pane);
						continue;
					}
					if (plot.type === 'dots') Object.assign(options, { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 });
					series[plot.k] = this.chart.addSeries(LC.LineSeries, options, pane);
				}
				const first = series[def.plots[0].k];
				if (onBottom) first.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
				for (const price of indicatorLevels(def, cfg)) {
					first.createPriceLine({ price, color: muted, lineWidth: 1, lineStyle: LC.LineStyle.Dotted, axisLabelVisible: false });
				}
				const ind = { cfg, def, pane, series, out: null, values: {}, row: null };
				if (def.paneDraw) {
					// 보조 패널 전용 도형은 그 패널의 가격 좌표와 캔버스로 그린다.
					first.attachPrimitive({ paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw: target => target.useMediaCoordinateSpace(({ context, mediaSize }) => {
						if (cfg.hidden || !ind.out?.$draw) return;
						def.draw(context, { width: mediaSize.width, height: mediaSize.height, font: cssColors().font, up: cssColors().up, down: cssColors().down,
							barX: index => this.chart.timeScale().logicalToCoordinate(index), priceY: price => first.priceToCoordinate(price) }, ind.out.$draw, cfg.params);
					}) }) }] });
				}
				this.buildLegendRow(ind);
				this.inds.push(ind);
			}
			if (nextPane > 1) {
				// 저장된 숨김 지표를 처음 보일 때도 보조 패널의 가격 라벨 자리를 확보한다.
				const axis = this.chart.priceScale('right');
				const minimumWidth = 88;
				if (axis.options().minimumWidth < minimumWidth) axis.applyOptions({ minimumWidth });
			}
			this.applyScale();
			this.applyPaneSizes();
			this.restyleIndicators();
			this.setIndicatorData();
			if (range) timeScale.setVisibleLogicalRange(range);
			this.updateLegend();
			this.layer.redraw();
			requestAnimationFrame(() => this.positionLegends());
		}

		/** 색, 굵기, 표시 여부만 바꾼다. 시리즈를 다시 만들지 않으므로 색 선택기를 끄는 동안에도 가볍다. */
		restyleIndicators() {
			this.refreshDataWindow?.();
			for (const ind of this.inds) {
				ind.row.classList.toggle('off', ind.cfg.hidden === true);
				const title = ind.cfg.hidden ? '보이기' : '숨기기';
				if (ind.eye.title !== title) {
					ind.eye.title = title;
					ind.eye.setAttribute('aria-label', title);
					ind.eye.replaceChildren(icon(ind.cfg.hidden ? 'eyeOff' : 'eye'));
				}
				for (const plot of ind.def.plots) {
					const style = this.styleOf(ind.cfg, plot);
					const options = { visible: plot.type === 'hist' ? !ind.cfg.hidden : style.visible };
					if (plot.type !== 'hist') {
						if (!plot.fixedColor) options.color = style.color;
						options.lineWidth = style.width;
						ind.values[plot.k].style.color = style.color;
						ind.values[plot.k].hidden = !style.visible && !ind.cfg.hidden;
					}
					ind.series[plot.k].applyOptions(options);
				}
			}
		}

		indicatorName(ind) {
			const { def, cfg } = ind;
			const args = def.compactLegend ? '' : def.params.map(param => cfg.params[param.k]).join(' ');
			const frame = this.frameOf(ind);
			return `${ args ? `${ def.short } ${ args }` : def.short }${ frame ? ` · ${ intervalLabel(frame) }` : '' }`;
		}

		buildLegendRow(ind) {
			const { def, cfg } = ind;
			const nodes = [el('span', { class: 'ind-name', text: this.indicatorName(ind) })];
			// 값의 글자 폭이 변해도 버튼이 밀리지 않도록 버튼을 값보다 앞에 둔다.
			const eye = el('button', { class: 'ind-btn', title: cfg.hidden ? '보이기' : '숨기기', 'aria-label': cfg.hidden ? '보이기' : '숨기기' }, icon(cfg.hidden ? 'eyeOff' : 'eye'));
			eye.addEventListener('click', () => this.toggleIndicator(cfg.id));
			ind.eye = eye;
			const gear = el('button', { class: 'ind-btn', title: '설정', 'aria-label': '지표 설정' }, icon('gear'));
			gear.addEventListener('click', () => openIndicatorSettings(gear, this, cfg.id));
			const about = el('button', { class: 'ind-btn', title: '설명과 사용법', 'aria-label': '설명과 사용법' }, icon('help'));
			about.addEventListener('click', () => openIndicatorHelp(about, def));
			const remove = el('button', { class: 'ind-btn', title: '삭제', 'aria-label': '지표 삭제' }, icon('close'));
			remove.addEventListener('click', () => this.removeIndicator(cfg.id));
			const actions = el('span', { class: 'ind-actions' }, eye, gear, about, remove);
			if (def.planAlert) {
				const label = '이 종목 추천 타점 알림';
				const bell = el('button', { class: 'ind-btn', title: label, 'aria-label': label }, icon('bell'));
				bell.addEventListener('click', () => openAlertEditor(bell, this, 'recommended', null, cfg));
				actions.insertBefore(bell, remove);
			}
			nodes.push(actions);
			for (const plot of def.plots) {
				const value = el('b');
				ind.values[plot.k] = value;
				nodes.push(value);
			}
			if (def.legendText) {
				ind.legendValue = el('b');
				nodes.push(ind.legendValue);
			}
			ind.row = el('div', { class: `legend-row ind-row${ def.overlay ? '' : ' floating' }` }, ...nodes);
			(def.overlay ? this.legend : this.body).append(ind.row);
		}

		/** 저장된 높이 비율로 패널 높이를 맞춘다. 저장된 값이 없으면 가격 3 : 지표 1. */
		applyPaneSizes() {
			const chartPanes = this.chart.panes();
			chartPanes.forEach((pane, i) => {
				const ind = this.inds.find(candidate => candidate.pane === i);
				pane.setStretchFactor(i === 0 ? state.paneSizes.main ?? 3 : state.paneSizes[ind?.cfg.id] ?? 1);
			});
			this.appliedSizes = chartPanes.map(pane => pane.getStretchFactor());
			requestAnimationFrame(() => this.positionLegends());
		}

		/** 누르고 있는 동안 이름표를 패널 위쪽에 맞춰 옮기고, 놓았을 때 높이가 바뀌었으면 저장한다. */
		followPaneDrag() {
			if (this.inds.every(ind => ind.pane === 0)) return;
			let frame = 0;
			const follow = () => {
				this.positionLegends();
				frame = requestAnimationFrame(follow);
			};
			frame = requestAnimationFrame(follow);
			const done = () => {
				cancelAnimationFrame(frame);
				window.removeEventListener('pointerup', done, true);
				window.removeEventListener('pointercancel', done, true);
				this.positionLegends();
				this.savePaneSizes();
			};
			window.addEventListener('pointerup', done, true);
			window.addEventListener('pointercancel', done, true);
		}

		savePaneSizes() {
			if (this.dead) return;
			const sizes = this.chart.panes().map(pane => pane.getStretchFactor());
			if (this.appliedSizes && sizes.length === this.appliedSizes.length && sizes.every((size, i) => Math.abs(size - this.appliedSizes[i]) < 1e-6)) return;
			// 가격 패널의 공통 기준은 그대로 두고 이 칸의 상대 높이만 저장한다.
			if (!(sizes[0] > 0)) return;
			const factor = (state.paneSizes.main ?? 3) / sizes[0];
			for (const ind of this.inds) {
				if (ind.pane > 0) state.paneSizes[ind.cfg.id] = sizes[ind.pane] * factor;
			}
			this.appliedSizes = sizes;
			save();
		}

		/** 보조 패널 지표의 이름표를 각 패널의 왼쪽 위에 맞춘다. */
		positionLegends() {
			if (this.dead) return;
			const chartPanes = this.chart.panes();
			const origin = this.body.getBoundingClientRect();
			for (const ind of this.inds) {
				const node = ind.pane === 0 ? null : chartPanes[ind.pane]?.getHTMLElement();
				if (node) ind.row.style.top = `${ node.getBoundingClientRect().top - origin.top + 4 }px`;
			}
		}

		/** 지표 값 하나를 차트 점으로 바꾼다. 값이 없으면 null. */
		pointAt(ind, plot, i) {
			const value = ind.out[plot.k][i];
			if (value === null || !Number.isFinite(value)) return null;
			const count = this.bars.length;
			const shift = !ind.framed && typeof plot.shift === 'function' ? plot.shift(ind.cfg.params) : 0;
			const target = i + shift;
			if (target < 0) return null;
			let time;
			if (target < count) {
				time = this.bars[target].time;
			}
			else {
				// 선행 지표는 마지막 봉 뒤의 시간대에 그린다.
				const step = count > 1 ? this.bars[count - 1].time - this.bars[count - 2].time : 0;
				if (step <= 0) return null;
				time = this.bars[count - 1].time + (target - count + 1) * step;
			}
			const color = ind.out.$colors?.[plot.k]?.[i];
			return color ? { time, value, color: this.indicatorColors?.get(color) ?? color } : { time, value };
		}

		computeIndicators() {
			this.indicatorTail = null;
			this.refreshDataWindow?.();
			const source = IND.source(this.bars);
			const context = { tzOffset: TZ_OFFSET, symbol: this.cfg.symbol, interval: this.cfg.interval, info: symbolInfo(this.cfg.symbol), pricePrecision: this.quotePrecision,
				closedBefore: Date.now() / 1000 + TZ_OFFSET - INTERVAL_SECONDS[this.cfg.interval] };
			// 위 주기의 봉이 도착하면 지표를 다시 계산한다.
			this.basisReady ??= () => {
				if (this.dead || this.bars.length === 0) return;
				this.setIndicatorData();
				this.layer.redraw();
			};
			for (const ind of this.inds) {
				const frame = this.frameOf(ind);
				ind.framed = Boolean(frame);
				if (frame) {
					ind.out = this.computeOnFrame(ind, frame, context);
					continue;
				}
				const wanted = ind.def.basis?.(ind.cfg.params, this.cfg.interval);
				const own = wanted && INTERVAL_SECONDS[wanted] > INTERVAL_SECONDS[this.cfg.interval]
					? { ...context, basis: basisFor(this.cfg.symbol, wanted, this.basisReady) } : context;
				ind.out = ind.def.calc(source, ind.cfg.params, own);
			}
			this.seedIndicatorTail(source);
		}

		// 전체 계산 때만 SMA의 마지막 봉 직전 합계를 복원한다. 평균 × 기간으로
		// 역산하면 반올림 오차가 이후 봉에 누적되므로 sma와 같은 순서로 더하고 뺀다.
		seedIndicatorTail(source) {
			const { bars, inds } = this;
			if (!bars.length || inds.some(ind => ind.framed || !['volume', 'sma'].includes(ind.def.id))) return;
			const entries = [];
			for (const ind of inds) {
				const { def, out } = ind;
				const length = ind.cfg.params.length;
				let sum = 0, before = 0;
				if (def.id === 'sma') {
					if (!Number.isSafeInteger(length) || length < 1) return;
					for (let i = 0; i < bars.length; i++) {
						if (!Number.isFinite(source.c[i])) return;
						before = sum;
						sum += source.c[i];
						if (i >= length) sum -= source.c[i - length];
					}
					if (!Number.isFinite(sum)) return;
				}
				else if (!Number.isFinite(bars.at(-1).volume)) return;
				entries.push({ ind, def, out, length, before, sum });
			}
			this.indicatorTail = { bars, count: bars.length, last: bars.at(-1), entries,
				symbol: this.cfg.symbol, interval: this.cfg.interval };
		}

		/** 지표를 계산할 위 주기. 차트 주기와 같거나 짧으면 null(차트 봉으로 계산). */
		frameOf(ind) {
			const frame = ind.cfg.tf;
			return frame && frameable(ind.def) && INTERVAL_SECONDS[frame] > INTERVAL_SECONDS[this.cfg.interval] ? frame : null;
		}

		/** 위 주기의 봉으로 지표를 계산해, 차트의 봉마다 그 봉이 속한 위 주기 봉의 값을 놓는다. */
		computeOnFrame(ind, frame, context) {
			ind.framed = true;
			const count = this.bars.length;
			const empty = () => Object.fromEntries(ind.def.plots.map(plot => [plot.k, new Array(count).fill(null)]));
			if (!count) return empty();
			const minimum = ind.def.historyLength?.(ind.cfg.params) ?? 0;
			const basis = basisFor(this.cfg.symbol, frame, this.basisReady, minimum, this.cfg.interval);
			if (!basis.bars?.length) return empty();
			const merged = basis.independent ? basis.bars : mergeFrame(basis.bars, this.bars, frame);
			let out;
			try {
				const closedBefore = Number.isFinite(context.closedBefore) ? context.closedBefore + INTERVAL_SECONDS[this.cfg.interval] - INTERVAL_SECONDS[frame] : undefined;
				out = ind.def.calc(IND.source(merged), ind.cfg.params, { ...context, closedBefore, interval: frame });
			}
			catch {
				return empty();
			}
			const map = new Array(count);
			let j = 0;
			for (let i = 0; i < count; i++) {
				while (j + 1 < merged.length && merged[j + 1].time <= this.bars[i].time) j++;
				map[i] = merged[j].time <= this.bars[i].time ? j : -1;
			}
			const mapped = {};
			const shifts = new Map(ind.def.plots.map(plot => [plot.k, typeof plot.shift === 'function' ? plot.shift(ind.cfg.params) : 0]));
			// 먼저 위 주기의 봉 단위로 선을 민 뒤 차트 봉마다 펼친다.
			const seriesAt = (values, shift = 0) => map.map(index => (index >= 0 ? values?.[index - shift] ?? null : null));
			for (const plot of ind.def.plots) mapped[plot.k] = seriesAt(out[plot.k], shifts.get(plot.k));
			if (out.$colors) {
				mapped.$colors = {};
				for (const [key, colors] of Object.entries(out.$colors)) mapped.$colors[key] = seriesAt(colors, shifts.get(key) ?? 0);
			}
			if (out.$draw) {
				const chartSeconds = INTERVAL_SECONDS[this.cfg.interval];
				const frameSeconds = INTERVAL_SECONDS[frame];
				const indexAt = (index) => {
					const time = index < 0 ? merged[0].time + index * frameSeconds
						: index >= merged.length ? merged[merged.length - 1].time + (index - merged.length + 1) * frameSeconds : merged[index].time;
					if (time < this.bars[0].time) return (time - this.bars[0].time) / chartSeconds;
					if (time > this.bars[count - 1].time) return count - 1 + (time - this.bars[count - 1].time) / chartSeconds;
					// 휴장 등으로 시작 시각의 봉이 없으면 그 뒤의 첫 차트 봉에 놓는다.
					let [left, right] = [0, count];
					while (left < right) {
						const middle = Math.floor((left + right) / 2);
						if (this.bars[middle].time < time) left = middle + 1;
						else right = middle;
					}
					return left;
				};
				mapped.$draw = mapFrameDraw(out.$draw, indexAt, seriesAt, ind.def);
			}
			if (ind.def.frameMetadata) Object.assign(mapped, ind.def.frameMetadata(out));
			return mapped;
		}

		setIndicatorData() {
			this.computeIndicators();
			for (const ind of this.inds) this.setIndicatorSeries(ind);
		}

		setIndicatorSeries(ind) {
			for (const plot of ind.def.plots) {
				const points = [];
				for (let i = 0; i < this.bars.length; i++) {
					const point = this.pointAt(ind, plot, i);
					if (point) points.push(point);
				}
				ind.series[plot.k].setData(points);
			}
		}

		updateBasicIndicators(last) {
			const tail = this.indicatorTail, bars = this.bars;
			const i = bars.length - 1, bar = bars[i];
			const append = tail.count === i;
			if (tail.bars !== bars || tail.symbol !== this.cfg.symbol || tail.interval !== this.cfg.interval
				|| (append ? tail.last !== bars[i - 1] : tail.count !== bars.length || tail.last !== last || last.time !== bar.time)
				|| !Number.isFinite(bar.close) || tail.entries.length !== this.inds.length) return false;
			for (let index = 0; index < tail.entries.length; index++) {
				const { ind, def, out, length } = tail.entries[index];
				if (ind !== this.inds[index] || ind.def !== def || ind.out !== out || ind.cfg.params.length !== length
					|| this.frameOf(ind) || (def.id === 'volume' && !Number.isFinite(bar.volume))) return false;
			}
			for (const entry of tail.entries) {
				const { ind, def, out, length } = entry;
				if (def.id === 'volume') {
					if (!append && last.volume === bar.volume && (last.close >= last.open) === (bar.close >= bar.open)) continue;
					const point = def.calc(IND.source([bar]), ind.cfg.params);
					out.vol[i] = point.vol[0];
					out.$colors.vol[i] = point.$colors.vol[0];
				}
				else {
					if (!append && last.close === bar.close) continue;
					if (append) entry.before = entry.sum;
					entry.sum = entry.before + bar.close;
					if (i >= length) entry.sum -= bars[i - length].close;
					if (!Number.isFinite(entry.sum)) return false;
					out.ma[i] = i >= length - 1 ? entry.sum / length : null;
				}
				const plot = def.plots[0];
				const point = this.pointAt(ind, plot, i);
				if (point) ind.series[plot.k].update(point);
			}
			tail.count = bars.length;
			tail.last = bar;
			this.refreshDataWindow?.();
			return true;
		}

		updateIndicatorTail(last) {
			if (this.indicatorTail) {
				if (!this.updateBasicIndicators(last)) this.setIndicatorData();
				return;
			}
			this.computeIndicators();
			for (const ind of this.inds) {
				// 진행 중인 위 주기 봉의 값은 같은 구간에 속한 앞쪽 점들도 바꾼다.
				if (ind.framed) {
					this.setIndicatorSeries(ind);
					continue;
				}
				for (const plot of ind.def.plots) {
					for (let i = this.bars.length - 1; i >= 0; i--) {
						const point = this.pointAt(ind, plot, i);
						if (point) {
							ind.series[plot.k].update(point);
							break;
						}
					}
				}
			}
		}

		applyPriceFormats() {
			this.main.applyOptions({ priceFormat: this.seriesPriceFormat() });
			for (const compare of this.compares) compare.series.applyOptions({ priceFormat: this.seriesPriceFormat(compare.precision) });
			for (const ind of this.inds) {
				for (const series of Object.values(ind.series)) series.applyOptions({ priceFormat: this.priceFormat(ind.def) });
			}
		}

		// ----- 데이터 -----

		setAllData() {
			// 최초 로딩과 과거 봉 추가 시 기준선을 현재 이력의 첫 시가에 맞춘다.
			if (this.cfg.chartType === 'baseline') this.main.applyOptions(this.mainOptions());
			this.main.setData(this.mainData());
			this.setIndicatorData();
			this.compares.forEach(compare => this.showCompare(compare));
		}

		indicatorHistoryLength() {
			let minimum = 0;
			for (const ind of this.inds) {
				// 위 주기는 computeOnFrame에서 해당 주기의 봉을 따로 받는다.
				if (ind.cfg.hidden || this.frameOf(ind)) continue;
				minimum = Math.max(minimum, ind.def.historyLength?.(ind.cfg.params) ?? 0);
			}
			return minimum;
		}

		async ensureIndicatorHistory() {
			const token = this.token;
			while (token === this.token && !this.dead && !this.replay && !this.noMore && this.bars.length < this.indicatorHistoryLength()) {
				const first = this.bars[0]?.time;
				await this.loadMore();
				if (token !== this.token || this.dead || this.replay || !(this.bars[0]?.time < first)) break;
			}
		}

		async load() {
			const token = ++this.token;
			const { symbol, interval } = this.cfg;
			const options = state.syncGroups?.[this.cfg.syncGroup];
			if (options && rangeSources.get(options) === this.paneKey) rangeSources.delete(options);
			this.loadedBarsKey = null;
			this.cursorTime = undefined;
			this.refreshDataWindow?.();
			syncPositionLines(this);
			this.loadingMore = null;
			clearTimeout(this.dateTimer);
			this.endReplay();
			this.clearTrades();
			this.closeSocket();
			this.noMore = false;
			this.zoomStack = [];
			this.zoomOutButton.hidden = true;
			this.status.textContent = '불러오는 중…';
			try {
				const key = `${ symbol }|${ interval }`, known = recommendationHistory.get(key);
				const minimum = this.indicatorHistoryLength();
				const loaded = minimum || known ? await loadHistory(symbol, interval, minimum, known) : await loadBars(symbol, interval);
				if (token !== this.token || this.dead) return;
				if (loaded.bars.length === 0) throw new Error('데이터 없음');
				this.bars = loaded.bars;
				this.loadedBarsKey = key;
				this.quotePrecision = loaded.precision;
				// 과거 이어 받기를 지원하지 않는 공급원은 처음 받은 범위가 전부다.
				this.noMore = PROV.resolve(symbol).provider.noPaging === true;
				this.applyPriceFormats();
				this.setAllData();
				if (this.pendingRange !== null) this.applyRange();
				else if (!applySyncRange(this)) this.chart.timeScale().resetTimeScale();
				this.main.priceScale().setAutoScale(true);
				this.refreshScaleButtons();
				this.status.textContent = '';
				this.updateLegend();
				this.syncPriceLines();
				refreshPositionLines();
				this.openSocket(token);
				this.buildCompares();
				// 첫 요청을 기다리는 동안 지표를 바꿨을 수 있다.
				if (this.indicatorHistoryLength() > minimum) this.ensureIndicatorHistory();
			}
			catch {
				if (token !== this.token || this.dead) return;
				this.bars = [];
				this.pendingRange = null;
				this.setAllData();
				this.updateLegend();
				this.status.textContent = `${ symbolTitle(symbol) } 데이터를 불러오지 못했습니다.`;
			}
		}

		/** 알림과 같은 마감봉 이력을 쓰되 진행 중인 봉과 화면 위치를 지킨다. */
		alignAlertHistory(history, closedBefore) {
			const current = this.bars;
			if (!current.length || !history.length) return;
			const live = current.filter(bar => bar.time >= closedBefore);
			const merged = mergeCandleHistory(history, live);
			if (current.length === merged.length && current.every((bar, i) => {
				const other = merged[i];
				return bar.time === other.time && bar.open === other.open && bar.high === other.high && bar.low === other.low
					&& bar.close === other.close && bar.volume === other.volume && bar.sessionEndUtc === other.sessionEndUtc;
			})) return;
			const scale = this.chart.timeScale(), range = scale.getVisibleLogicalRange();
			const prepend = merged.findIndex(bar => bar.time === current[0].time);
			this.bars = merged;
			this.setAllData();
			this.updateLegend();
			this.layer.redraw();
			if (range && prepend > 0) scale.setVisibleLogicalRange({ from: range.from + prepend, to: range.to + prepend });
		}

		/** 스크롤과 날짜 이동이 겹치면 진행 중인 한 페이지를 함께 기다린다. */
		loadMore() {
			if (this.dead || !this.loadedBarsKey || this.noMore || !this.bars.length || this.replay) return;
			this.loadingMore ??= this.loadOlderPage(this.token);
			return this.loadingMore;
		}

		async loadOlderPage(token) {
			const first = this.bars[0].time;
			let timer;
			try {
				// 공유 요청 자체의 대기를 끝내야 재시도가 가능하고 늦게 온 응답도 무시된다.
				const loaded = await Promise.race([
					loadBars(this.cfg.symbol, this.cfg.interval, (first - TZ_OFFSET) * 1000 - 1),
					new Promise(resolve => { timer = setTimeout(() => resolve(null), 15000); }),
				]);
				if (!loaded) return 'timeout';
				if (token !== this.token || this.dead || this.replay) return;
				if (!loaded.bars.some(bar => bar.time < first)) this.noMore = true;
				this.prependBars(loaded.bars);
			}
			catch {
				// 다음 스크롤에서 다시 시도한다.
			}
			finally {
				clearTimeout(timer);
				if (token === this.token) this.loadingMore = null;
			}
		}

		/** 재연결 사이에 빠진 봉을 메운다. */
		async refreshTail(token) {
			try {
				const fresh = (await loadBars(this.cfg.symbol, this.cfg.interval, undefined, 200)).bars;
				if (token !== this.token || this.dead || this.replay || this.bars.length === 0 || fresh.length === 0) return;
				const kept = this.bars.filter(bar => bar.time < fresh[0].time);
				this.bars = kept.concat(fresh);
				this.setAllData();
			}
			catch {
				// 실시간 스트림이 이어서 갱신한다.
			}
		}

		/** 실시간 스트림이 있는 공급원은 스트림에 붙고, 없으면 최근 봉을 주기적으로 다시 받는다. */
		openSocket(token) {
			const { provider, code } = PROV.resolve(this.cfg.symbol);
			const { symbol, interval } = this.cfg;
			const current = () => token === this.token && !this.dead && !this.replay
				&& this.cfg.symbol === symbol && this.cfg.interval === interval;
			// 합성 주기는 거래소 스트림에 없는 키다. 최근 묶음을 통째로 교체해
			// 직전 봉 마감과 절전 중 누락도 반영하고 거래량을 중복 합산하지 않는다.
			const custom = PROV.customInterval(interval);
			if (provider.streamBars && !custom) {
				this.socket = provider.streamBars(code, interval, bar => {
					if (current()) this.applyTick({ ...bar, time: bar.time + TZ_OFFSET });
				}, () => this.refreshTail(token));
				return;
			}
			let busy = false;
			const socket = subscribeTail('main', symbol, interval, provider.pollMs ?? 3000, async requests => {
				const last = this.bars.at(-1);
				if (busy || !current() || !last) return;
				busy = true;
				try {
					const fresh = await requestTail(requests, symbol, interval, last.time);
					if (!current() || this.socket !== socket || this.bars.at(-1) !== last) return;
					applyTail(this.bars, fresh, bar => this.applyTick(bar), (bars, reset) => {
						this.bars = bars;
						if (reset) this.noMore = provider.noPaging === true;
						this.setAllData();
						if (!this.hovered) this.updateLegend();
					});
				}
				catch {
					// 다음 주기에 다시 시도한다.
				}
				finally {
					busy = false;
				}
			});
			this.socket = socket;
		}

		closeSocket() {
			this.socket?.close();
			this.socket = null;
		}

		applyTick(bar) {
			const last = this.bars[this.bars.length - 1];
			if (!last || bar.time < last.time) return;
			const replace = bar.time === last.time;
			if (replace) this.bars[this.bars.length - 1] = bar;
			else this.bars.push(bar);
			// 알림의 이력 병합은 숨긴 칸에서도 최신 원본 봉을 읽는다.
			if (!this.replay && this.root?.parentElement?.classList.contains('maximized') && !this.root.classList.contains('active')) {
				this.deferredTicks = true;
				return;
			}
			if (this.deferredTicks) return this.flushTicks();
			if (this.cfg.chartType === 'baseline' && this.bars.length === 1 && bar.open !== last.open) {
				this.main.applyOptions(this.mainOptions());
			}
			const samePrice = replace && last.open === bar.open && last.high === bar.high && last.low === bar.low
				&& last.close === bar.close && last.ext === bar.ext;
			if (!samePrice || !this.indicatorTail) {
				const data = this.mainData(true);
				this.main.update(data[data.length - 1]);
			}
			else if (this.heikinTail?.raw === last) this.heikinTail.raw = bar;
			this.updateIndicatorTail(last);
			if (samePrice && this.indicatorTail && last.volume === bar.volume) return;
			if (!this.hovered) this.updateLegend();
		}

		flushTicks() {
			if (!this.deferredTicks || this.dead) return;
			// setAllData 중 차트 콜백이 다시 들어와도 한 번만 복구한다.
			this.deferredTicks = false;
			try {
				this.setAllData();
			}
			catch (error) {
				this.deferredTicks = true;
				throw error;
			}
			const cursor = this.cursorTime;
			const index = cursor == null ? -1 : barIndexAt(this.bars, cursor);
			this.updateLegend(index >= 0 && this.bars[index].time === cursor ? index : undefined);
			this.layer.redraw();
		}

		// ----- 범례, 십자선, 알림선 -----

		updateLegend(index = this.bars.length - 1) {
			this.refreshDataWindow?.();
			const bar = this.bars[index];
			const direction = bar && bar.close < bar.open ? 'down' : 'up';
			for (const [key, node] of Object.entries(this.cells)) {
				node.className = direction;
				if (!bar) node.textContent = '';
				else if (key === 'change') node.textContent = formatPercent(bar.open ? (bar.close - bar.open) / bar.open * 100 : 0);
				else node.textContent = this.formatChartPrice(bar[key]);
			}
			for (const compare of this.compares) {
				const at = bar ? barIndexAt(compare.bars, bar.time) : -1;
				const point = compare.bars[at];
				const first = compare.bars[Math.max(0, barIndexAt(compare.bars, this.bars[0]?.time ?? 0))];
				compare.value.textContent = point ? `${ this.formatChartPrice(point.close, compare.precision) } (${ formatPercent((point.close / first.close - 1) * 100) })` : '–';
			}
			for (const ind of this.inds) {
				for (const plot of ind.def.plots) {
					const value = bar ? ind.out?.[plot.k]?.[index] : null;
					ind.values[plot.k].textContent = value === null || value === undefined || !Number.isFinite(value)
						? '–'
						: this.formatValue(ind.def, value);
				}
				if (ind.legendValue) ind.legendValue.textContent = ind.def.legendText(ind.out, this.precision);
			}
			this.positionLegends();
		}

		syncPriceLines() {
			if (!this.main) return;
			syncPositionLines(this);
			for (const line of this.priceLines) this.main.removePriceLine(line);
			const color = cssColors().warn;
			this.priceLines = state.alerts
				.filter(alert => alert.active && alert.kind === 'price' && alert.symbol === this.cfg.symbol)
				.map(alert => this.main.createPriceLine({
					price: alert.price,
					color,
					lineWidth: 1,
					lineStyle: LC.LineStyle.Dashed,
					axisLabelVisible: true,
					title: '알림',
				}));
			const count = state.alerts.filter(alert => alert.active && alert.kind === 'cond' && alert.symbol === this.cfg.symbol).length;
			this.conditionAlerts.hidden = count === 0;
			this.conditionAlerts.textContent = `🔔 조건 알림 ${ count }개`;
			this.syncDrawingAlert();
		}

		syncDrawingAlert() {
			const bell = this.drawBar.querySelector('[data-drawing-alert]');
			if (!bell) return;
			const on = state.alerts.some(alert => alert.active && alert.kind === 'drawing' && alert.symbol === this.cfg.symbol && alert.drawingId === bell.dataset.drawingAlert);
			bell.classList.toggle('on', on);
			bell.setAttribute('aria-pressed', String(on));
			bell.title = on ? '이 선에 알림이 설정되어 있습니다 · 알림 추가' : '이 선에 알림: 가격이 넘으면 알립니다';
			bell.setAttribute('aria-label', bell.title);
		}

		showCrosshairAt(time, displayedTime) {
			const index = time === undefined ? -1 : barIndexAt(this.bars, time);
			const bar = this.bars[index];
			// 이 패널의 데이터가 끝난 뒤의 시각이면 마지막 봉에 붙이지 않는다.
			if (!bar || time >= alertCloseTime(bar.time, this.cfg.interval, bar.sessionEndUtc)) {
				this.chart.clearCrosshairPosition();
				this.cursorTime = undefined;
				this.updateLegend();
				return;
			}
			if (bar.time !== displayedTime) this.chart.setCrosshairPosition(bar.close, bar.time, this.main);
			this.cursorTime = bar.time;
			this.updateLegend(index);
		}

		// ----- 작도 -----

		/** 선택한 작도 위에 뜨는 빠른 편집 막대. */
		showDrawingBar(drawing) {
			if (!drawing || !drawingVisible(drawing)) {
				this.drawBar.hidden = true;
				this.drawBar.replaceChildren();
				return;
			}
			const fields = DRAW.fieldsOf(drawing);
			const apply = (commit) => {
				if (drawing.locked) return;
				rememberDrawingStyle(drawing);
				drawingsChanged(commit);
			};
			const nodes = [el('span', { class: 'draw-name', text: DRAW.byId.get(drawing.tool).name })];
			if (fields.includes('color')) {
				nodes.push(colorInput(drawing.style.color, (color, commit) => {
					if (drawing.locked) return;
					drawing.style.color = color;
					apply(commit);
				}));
			}
			if (fields.includes('width')) {
				nodes.push(selectInput(drawing.style.width, WIDTH_OPTIONS, (width) => {
					if (drawing.locked) return;
					drawing.style.width = Number(width);
					apply(true);
				}));
			}
			for (const [side, key, title] of [['left', 'extendLeft', '왼쪽으로 연장'], ['right', 'extendRight', '오른쪽으로 연장']]) {
				if (!fields.includes('extend') && !fields.includes(key)) continue;
				const button = iconButton(key, title);
				const refresh = () => {
					const on = drawingExtension(drawing, side);
					button.classList.toggle('on', on);
					button.setAttribute('aria-pressed', String(on));
				};
				button.addEventListener('click', () => {
					setDrawingExtension(drawing, side, !drawingExtension(drawing, side));
					apply(true);
					refresh();
				});
				refresh();
				nodes.push(button);
			}
			if (fields.length) nodes.push(iconButton('gear', '설정', { onclick: () => openDrawingSettings(this, drawing) }));
			if (drawing.locked) {
				for (const control of nodes.slice(1)) control.disabled = true;
			}
			if (ALERTABLE_DRAWINGS.has(drawing.type)) {
				const bell = iconButton('bell', '이 선에 알림: 가격이 넘으면 알립니다', { 'data-drawing-alert': drawing.id });
				bell.addEventListener('click', () => openAlertEditor(bell, this, 'drawing', drawing.id));
				nodes.push(bell);
			}
			const lock = iconButton(drawing.locked ? 'lock' : 'unlock', drawing.locked ? '잠금 해제' : '잠금', {
				'aria-pressed': String(!!drawing.locked), onclick: () => toggleDrawingLock(this, drawing),
			});
			lock.classList.toggle('on', !!drawing.locked);
			const trash = iconButton('trash', '삭제 (Delete)', { onclick: () => removeDrawing(this, drawing) });
			trash.disabled = !!drawing.locked;
			nodes.push(lock, iconButton('eyeOff', '숨기기', { onclick: () => toggleDrawingHidden(this, drawing) }), trash);
			this.drawBar.replaceChildren(...nodes);
			this.drawBar.hidden = false;
			this.syncDrawingAlert();
		}

		// ----- 종목 비교 -----

		addCompare(symbol) {
			if (symbol === this.cfg.symbol || this.cfg.compare.some(item => item.symbol === symbol)) return;
			if (this.cfg.compare.length >= 5) {
				toast('비교 종목은 5개까지 넣을 수 있습니다.');
				return;
			}
			const used = new Set(this.cfg.compare.map(item => item.color));
			const color = PALETTE.find(candidate => !used.has(candidate)) ?? PALETTE[0];
			this.cfg.compare.push({ symbol, color });
			save();
			this.buildCompares();
		}

		removeCompare(symbol) {
			this.cfg.compare = this.cfg.compare.filter(item => item.symbol !== symbol);
			save();
			this.buildCompares();
		}

		/** 비교 종목 선을 가격 패널에 얹는다. 비교 중에는 퍼센트 또는 100 기준으로 표시한다. */
		buildCompares() {
			for (const compare of this.compares) {
				compare.subscription?.close();
				this.chart.removeSeries(compare.series);
				compare.row.remove();
			}
			const token = this.token;
			this.compares = this.cfg.compare.map((item) => {
				const series = this.chart.addSeries(LC.LineSeries, {
					color: item.color,
					lineWidth: 2,
					priceLineVisible: false,
					lastValueVisible: true,
					crosshairMarkerVisible: false,
					title: symbolTitle(item.symbol),
				}, 0);
				const value = el('b');
				const remove = el('button', { class: 'ind-btn', title: '비교 끄기', 'aria-label': '비교 끄기' }, icon('close'));
				const swatch = el('i', { class: 'swatch' });
				swatch.style.background = item.color;
				const row = el('div', { class: 'legend-row cmp-row' }, swatch, el('span', { class: 'ind-name', text: symbolTitle(item.symbol) }), el('span', { class: 'ind-actions' }, remove), value);
				remove.addEventListener('click', () => this.removeCompare(item.symbol));
				this.legend.append(row);
				return { ...item, series, bars: [], row, value, subscription: null };
			});
			this.applyScale();
			for (const compare of this.compares) this.loadCompare(compare, token);
			refreshConnection();
		}

		async loadCompare(compare, token) {
			const interval = this.cfg.interval;
			const current = () => token === this.token && !this.dead
				&& this.cfg.interval === interval && this.compares.includes(compare);
			try {
				const { bars, precision } = await loadBars(compare.symbol, interval);
				if (!current()) return;
				compare.bars = bars;
				compare.precision = precision;
				compare.series.applyOptions({ priceFormat: this.seriesPriceFormat(precision) });
				const range = this.chart.timeScale().getVisibleLogicalRange();
				this.showCompare(compare);
				if (range) this.chart.timeScale().setVisibleLogicalRange(range);
				this.updateLegend();
			}
			catch {
				if (current()) compare.value.textContent = '불러오지 못함';
				return;
			}
			let busy = false;
			compare.subscription = subscribeTail('compare', compare.symbol, interval, 5000, async requests => {
				if (busy || this.replay || !current()) return;
				const previous = compare.bars.at(-1);
				busy = true;
				try {
					const fresh = await requestTail(requests, compare.symbol, interval, previous?.time);
					if (this.replay || !current() || compare.bars.at(-1) !== previous) return;
					applyTail(compare.bars, fresh, bar => {
						compare.series.update({ time: bar.time, value: bar.close });
						if (bar.time === compare.bars.at(-1)?.time) compare.bars[compare.bars.length - 1] = bar;
						else compare.bars.push(bar);
					}, bars => {
						compare.bars = bars;
						this.showCompare(compare);
						if (!this.hovered) this.updateLegend();
					});
				}
				catch {
					// 다음 주기에 다시 받는다.
				}
				finally {
					busy = false;
				}
			});
		}

		/**
		 * 비교 선을 그린다. 차트의 첫 봉보다 앞은 그리지 않는다(앞에 시간이 늘어나면 보던 화면이 과거로 밀린다).
		 * 리플레이 중에는 지금 보이는 봉까지만 그린다.
		 */
		showCompare(compare) {
			const from = this.bars[0]?.time ?? Infinity;
			const until = this.replay ? this.bars[this.bars.length - 1]?.time ?? -Infinity : Infinity;
			compare.series.setData(compare.bars.filter(bar => bar.time >= from && bar.time <= until).map(bar => ({ time: bar.time, value: bar.close })));
		}

		// ----- 바 리플레이 -----

		toggleReplay() {
			if (this.replay || this.picking) {
				this.endReplay(true);
				return;
			}
			if (this.bars.length < 10) return;
			this.picking = true;
			syncPositionLines(this);
			this.body.classList.add('picking');
			this.replayButton.classList.add('on');
			this.replayBar.replaceChildren(el('div', { class: 'replay-row' },
				this.replayGrip('리플레이'),
				el('span', { text: '시작할 봉을 차트에서 누르세요' }),
				el('button', { class: 'text-btn', text: '취소 (Esc)', onclick: () => this.endReplay(true) })));
			this.replayBar.hidden = false;
			this.placeReplayBar();
		}

		onChartClick(param) {
			if (!this.picking || param.time === undefined) return;
			const index = barIndexAt(this.bars, param.time);
			if (index < 1) return;
			this.picking = false;
			this.body.classList.remove('picking');
			this.startReplay(index);
		}

		startReplay(index, all = this.bars) {
			this.closeSocket();
			clearInterval(this.replay?.timer);
			this.replay = { all, index, timer: 0, speed: this.replay?.speed ?? 2, setup: true, account: null };
			this.clearPaperMarks();
			this.bars = all.slice(0, index + 1);
			this.setAllData();
			this.compares.forEach(compare => this.showCompare(compare));
			this.chart.timeScale().scrollToRealTime();
			this.updateLegend();
			this.renderReplayBar();
		}

		/** 리플레이 막대의 손잡이. 끌어서 옮기고, 두 번 누르면 아래 가운데로 돌아간다. */
		replayGrip(label) {
			const grip = el('b', { class: 'replay-grip', title: '끌어서 옮기기 · 두 번 누르면 제자리' }, el('span', { class: 'grip-dots', text: '⠿ ' }), label);
			grip.addEventListener('pointerdown', event => this.dragReplayBar(event));
			grip.addEventListener('dblclick', () => {
				state.replayPos = null;
				save();
				panes.forEach(pane => !pane.replayBar.hidden && pane.placeReplayBar());
			});
			return grip;
		}

		/**
		 * 막대를 놓는다. PC는 차트 위에 떠서 저장된 자리로 옮기고,
		 * 휴대폰은 차트 바로 아래(기간 버튼 줄 위)에 붙여 차트를 가리지 않는다.
		 */
		placeReplayBar() {
			const bar = this.replayBar;
			const pos = state.replayPos;
			// 휴대폰 화면 규칙(styles.css의 max-width: 600px)과 같은 기준을 쓴다.
			const narrow = matchMedia('(max-width: 600px)').matches;
			const home = narrow ? this.root : this.body;
			if (bar.parentElement !== home) {
				if (narrow) this.root.insertBefore(bar, this.foot);
				else this.body.append(bar);
			}
			this.root.classList.toggle('replaying', !bar.hidden);
			bar.classList.toggle('docked', narrow);
			if (narrow) {
				for (const key of ['left', 'top', 'right', 'bottom', 'width', 'transform']) bar.style[key] = '';
				bar.classList.remove('moved');
				return;
			}
			bar.classList.toggle('moved', pos !== null);
			if (!pos) {
				for (const key of ['left', 'top', 'right', 'bottom', 'width', 'transform']) bar.style[key] = '';
				return;
			}
			const width = this.body.clientWidth;
			const height = this.body.clientHeight;
			const top = Math.min(Math.max(0, pos.y * height), Math.max(0, height - bar.offsetHeight));
			bar.style.top = `${ top }px`;
			bar.style.bottom = 'auto';
			bar.style.transform = 'none';
			bar.style.right = 'auto';
			bar.style.width = 'max-content';
			bar.style.left = `${ Math.min(Math.max(0, pos.x * width), Math.max(0, width - bar.offsetWidth)) }px`;
		}

		dragReplayBar(event) {
			// 휴대폰에서는 차트 아래에 붙어 있어 옮기지 않는다.
			if (event.button !== 0 || this.replayBar.classList.contains('docked')) return;
			event.preventDefault();
			const bar = this.replayBar;
			const box = this.body.getBoundingClientRect();
			const start = bar.getBoundingClientRect();
			const offset = { x: event.clientX - start.left, y: event.clientY - start.top };
			const move = (moveEvent) => {
				state.replayPos = {
					x: Math.min(1, Math.max(0, (moveEvent.clientX - offset.x - box.left) / box.width)),
					y: Math.min(1, Math.max(0, (moveEvent.clientY - offset.y - box.top) / box.height)),
				};
				this.placeReplayBar();
			};
			const done = () => {
				window.removeEventListener('pointermove', move, true);
				window.removeEventListener('pointerup', done, true);
				window.removeEventListener('pointercancel', done, true);
				bar.classList.remove('dragging');
				save();
				panes.forEach(pane => pane !== this && !pane.replayBar.hidden && pane.placeReplayBar());
			};
			bar.classList.add('dragging');
			// 차트의 작도 처리가 이벤트를 막기 전에 받도록 캡처 단계에서 듣는다.
			window.addEventListener('pointermove', move, true);
			window.addEventListener('pointerup', done, true);
			window.addEventListener('pointercancel', done, true);
		}

		/** 모의 매매에서 금액의 단위. */
		paperUnit() {
			const symbol = this.cfg.symbol;
			if (/KRW/.test(symbol) || symbol.endsWith('.KS') || symbol.endsWith('.KQ')) return '원';
			const quote = /(USDT|USDC|FDUSD|BTC|ETH)(\.P)?$/.exec(symbolInfo(symbol).display)?.[1];
			return quote ?? (PROV.resolve(symbol).provider.id === 'YAHOO' ? '달러' : 'USDT');
		}

		isFutures() {
			const type = symbolInfo(this.cfg.symbol).type;
			return type === 'perp' || type === 'futures';
		}

		/** 리플레이를 시작할 때 모의 매매 시드(선물이면 배율도)를 묻는다. */
		renderPaperSetup() {
			const paper = state.paper;
			const krw = this.paperUnit() === '원';
			const futures = this.isFutures();
			const number = (value, label, props = {}) => {
				const input = el('input', { type: 'number', step: 'any', min: '0', value: String(value), 'aria-label': label, ...props });
				return input;
			};
			const seed = number(krw ? paper.seedKrw : paper.seedUsd, '시드', { class: 'paper-seed' });
			const leverage = number(paper.leverage, '배율', { min: '1', max: '125', step: '1', class: 'paper-small' });
			const fee = number(paper.fee, '수수료', { class: 'paper-small' });
			const stop = number(paper.stop, '손절 %', { class: 'paper-small' });
			const target = number(paper.target, '익절 %', { class: 'paper-small' });
			const item = (label, input, unit) => el('label', { class: 'paper-field' }, el('span', { text: label }), input, unit ? el('small', { text: unit }) : '');
			const start = () => {
				const read = input => Math.max(0, Number(input.value) || 0);
				const amount = read(seed);
				if (amount <= 0) {
					seed.focus();
					return;
				}
				if (krw) paper.seedKrw = amount;
				else paper.seedUsd = amount;
				if (futures) paper.leverage = Math.min(125, Math.max(1, Math.round(read(leverage)) || 1));
				paper.fee = read(fee);
				paper.stop = read(stop);
				paper.target = read(target);
				save();
				this.replay.account = new window.ChartDeskPaper.Account({ seed: amount, fee: paper.fee, leverage: paper.leverage, futures, stop: paper.stop, target: paper.target });
				this.replay.setup = false;
				this.renderReplayBar();
			};
			this.replayBar.replaceChildren(
				el('div', { class: 'replay-row' }, this.replayGrip('모의 매매'), el('span', { class: 'muted', text: `${ futures ? '선물 (롱·숏, 배율)' : '현물 (매수·매도)' } · 체결은 지금 봉의 종가` })),
				el('div', { class: 'replay-row' },
					item('시드', seed, this.paperUnit()),
					futures ? item('배율', leverage, '배') : '',
					item('수수료', fee, '%'),
					item('손절', stop, '%'),
					item('익절', target, '%')),
				el('div', { class: 'replay-row' },
					el('button', { class: 'primary', text: '모의 매매로 시작', onclick: start }),
					el('button', { class: 'text-btn', text: '보기만', onclick: () => {
						this.replay.setup = false;
						this.renderReplayBar();
					} }),
					el('button', { class: 'text-btn', text: '✕', title: '리플레이 끝내기', 'aria-label': '리플레이 끝내기', onclick: () => this.endReplay(true) })),
				el('p', { class: 'paper-note', text: '손절·익절은 진입가 대비 가격 변화 %입니다(0이면 쓰지 않음). 선물은 격리 증거금으로 계산하고, 청산가에 닿으면 증거금을 모두 잃습니다.' }));
			this.replayBar.hidden = false;
			this.placeReplayBar();
			// 휴대폰에서는 키보드가 차트를 가리지 않게 바로 입력칸을 잡지 않는다.
			if (!matchMedia('(pointer: coarse)').matches) {
				seed.focus();
				seed.select();
			}
		}

		/** 지금 고른 주문 크기. */
		paperSizing() {
			const paper = state.paper;
			const value = paper.sizeMode === 'amount' ? paper.amount : paper.sizeMode === 'qty' ? paper.qty : paper.size;
			return { mode: paper.sizeMode, value };
		}

		/**
		 * 모의 매매 주문. side: 1 매수(롱), -1 매도(숏). price를 주면 그 가격의 지정가, 없으면 주문 창에서 고른 방식대로.
		 */
		paperOrder(side, price = null) {
			const account = this.replay?.account;
			const bar = this.bars[this.bars.length - 1];
			if (!account || !bar) return;
			const limit = price ?? (state.paper.orderType === 'limit' ? Number(this.replay.limitPrice) : null);
			try {
				const message = limit === null
					? account.market(side, this.paperSizing(), bar.close, bar.time)
					: account.limit(side, this.paperSizing(), limit, bar.close, bar.time);
				toast(price === null ? message : `${ message } · 주문가 ${ formatPrice(price, this.quotePrecision) }`);
			}
			catch (error) {
				toast(error.message);
			}
			this.showPaperMarks();
			this.refreshReplayInfo();
		}

		paperClose(fraction) {
			const account = this.replay?.account;
			const bar = this.bars[this.bars.length - 1];
			if (!account || !bar) return;
			try {
				toast(account.close(fraction, bar.close, bar.time, '시장가 청산'));
			}
			catch (error) {
				toast(error.message);
			}
			this.showPaperMarks();
			this.refreshReplayInfo();
		}

		paperCancel(id) {
			this.replay?.account?.cancel(id);
			this.showPaperMarks();
			this.refreshReplayInfo();
		}

		/** 체결 표시와 평단·청산가·손절·익절·대기 지정가 선. */
		showPaperMarks() {
			const account = this.replay?.account;
			this.clearPaperMarks();
			if (!account) return;
			const colors = cssColors();
			const markers = account.fills.map(fill => (fill.kind === 'open'
				? { time: fill.time, position: fill.side > 0 ? 'belowBar' : 'aboveBar', color: fill.side > 0 ? colors.up : colors.down, shape: fill.side > 0 ? 'arrowUp' : 'arrowDown', text: `${ fill.how === '지정가' ? '지정 ' : '' }${ account.sideName(fill.side) }` }
				: { time: fill.time, position: fill.side > 0 ? 'belowBar' : 'aboveBar', color: fill.pnl >= 0 ? colors.up : colors.down, shape: 'circle', text: `${ fill.reason } ${ fill.ret >= 0 ? '+' : '' }${ (fill.ret * 100).toFixed(1) }%` }));
			if (markers.length) this.showTrades(markers.sort((a, b) => a.time - b.time));
			const line = (price, color, title, style = LC.LineStyle.Dashed) => price && this.main.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
			const position = account.position;
			this.paperLines = [
				...account.orders.map(order => line(order.price, order.side > 0 ? colors.up : colors.down, `지정 ${ account.sideName(order.side) } ${ window.ChartDeskPaper.formatQty(order.qty) }`, LC.LineStyle.Dotted)),
				...(position ? [
					line(position.entry, colors.text, `평단 ${ position.side > 0 ? (account.futures ? '롱' : '매수') : '숏' }`, LC.LineStyle.Solid),
					line(account.liquidation(), colors.warn, '청산가'),
					line(position.stopPrice, colors.down, '손절'),
					line(position.targetPrice, colors.up, '익절'),
				] : []),
			].filter(Boolean);
		}

		clearPaperMarks() {
			for (const line of this.paperLines ?? []) this.main.removePriceLine(line);
			this.paperLines = [];
			this.clearTrades();
		}

		paperMoney(value) {
			const unit = this.paperUnit();
			return `${ value.toLocaleString('ko-KR', { maximumFractionDigits: unit === '원' ? 0 : 2 }) } ${ unit }`;
		}

		/** 모의 매매 상태 줄: 자산, 수익률, 포지션. */
		paperStatus() {
			const account = this.replay.account;
			const bar = this.bars[this.bars.length - 1];
			const money = value => this.paperMoney(value);
			const sum = account.summary(bar.close);
			const parts = [`자산 ${ money(sum.equity) } (${ formatPercent(sum.ret * 100) })`];
			const position = account.position;
			if (position) {
				const pnl = account.unrealized(bar.close);
				const name = position.side > 0 ? (account.futures ? '롱' : '보유') : '숏';
				parts.push(`${ name } ${ window.ChartDeskPaper.formatQty(position.qty) } @ ${ this.formatChartPrice(position.entry) }${ account.futures ? ` ×${ account.leverage }` : '' }`,
					`평가 ${ pnl > 0 ? '+' : pnl < 0 ? '-' : '' }${ money(Math.abs(pnl)) } (${ formatPercent((pnl / position.margin * 100) || 0) })`);
				const liq = account.liquidation();
				if (liq) parts.push(`청산가 ${ this.formatChartPrice(liq) }`);
			}
			parts.push(`주문 가능 ${ money(account.available()) }`);
			if (sum.trades) parts.push(`거래 ${ sum.trades }회 · 승률 ${ (sum.winRate * 100).toFixed(0) }%`);
			return parts.join(' · ');
		}

		/** 리플레이 막대에서 봉마다 바뀌는 부분(시각, 상태, 대기 주문)만 고친다. 입력 중인 칸은 그대로 둔다. */
		refreshReplayInfo() {
			const replay = this.replay;
			const refs = this.replayRefs;
			if (!replay || !refs) return;
			const time = this.bars[this.bars.length - 1]?.time;
			refs.pos.textContent = `${ time === undefined ? '' : new Date(time * 1000).toLocaleString('ko-KR', { timeZone: 'UTC', year: '2-digit', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) } · 남은 봉 ${ replay.all.length - 1 - replay.index }`;
			const account = replay.account;
			if (!account || !refs.status) return;
			refs.status.textContent = this.paperStatus();
			refs.orders.replaceChildren(...account.orders.map(order => el('span', { class: `paper-order ${ order.side > 0 ? 'up' : 'down' }` },
				`지정 ${ account.sideName(order.side) } ${ window.ChartDeskPaper.formatQty(order.qty) } @ ${ this.formatChartPrice(order.price) }`,
				el('button', { class: 'x', title: '주문 취소', 'aria-label': '주문 취소', text: '×', onclick: () => this.paperCancel(order.id) }))));
			refs.orders.hidden = account.orders.length === 0;
		}

		/** 주문 창: 시장가·지정가, 주문 크기(비율·금액·개수), 매수·매도 버튼. */
		paperControls() {
			const account = this.replay.account;
			const paper = state.paper;
			const futures = account.futures;
			const button = (text, title, onClick, extra = '') => el('button', { class: `text-btn ${ extra }`, text, title, onclick: onClick });
			const types = el('div', { class: 'seg paper-type' }, ...[['market', '시장가'], ['limit', '지정가']].map(([id, label]) => el('button', {
				class: paper.orderType === id ? 'on' : '',
				text: label,
				onclick: () => {
					paper.orderType = id;
					save();
					this.renderReplayBar();
				},
			})));
			const last = this.bars[this.bars.length - 1];
			this.replay.limitPrice ??= last?.close;
			const price = el('input', { type: 'number', step: 'any', min: '0', value: String(this.replay.limitPrice ?? ''), class: 'paper-price', 'aria-label': '지정가', title: '지정가. 차트 오른쪽 가격 축 옆의 + 로도 고를 수 있습니다' });
			price.addEventListener('input', () => {
				this.replay.limitPrice = Number(price.value);
			});
			const now = button('현재가', '지정가에 지금 봉 종가 넣기', () => {
				this.replay.limitPrice = this.bars[this.bars.length - 1]?.close;
				price.value = String(this.replay.limitPrice);
			});
			const unit = this.paperUnit();
			const modes = [['percent', '비율 %'], ['amount', `금액 (${ unit })`], ['qty', '개수']];
			const mode = selectInput(paper.sizeMode, modes, (value) => {
				paper.sizeMode = value;
				save();
				this.renderReplayBar();
			});
			mode.title = '주문 크기 방식. 비율은 주문 가능 현금의 %(반대 방향이면 포지션의 %), 금액은 넣을 증거금, 개수는 코인·주식·계약 수';
			const key = paper.sizeMode === 'amount' ? 'amount' : paper.sizeMode === 'qty' ? 'qty' : 'size';
			const amount = el('input', { type: 'number', step: 'any', min: '0', value: String(paper[key]), class: 'paper-amount', 'aria-label': '주문 크기' });
			amount.addEventListener('input', () => {
				const value = Number(amount.value);
				if (value > 0) {
					paper[key] = value;
					save();
				}
			});
			const quick = paper.sizeMode === 'percent'
				? [10, 25, 50, 100].map(value => button(`${ value }%`, `주문 가능 현금의 ${ value }%`, () => {
					paper.size = value;
					amount.value = String(value);
					save();
				}, 'paper-quick'))
				: [];
			const limit = paper.orderType === 'limit';
			this.replayRefs.status = el('div', { class: 'replay-row paper-status' });
			this.replayRefs.orders = el('div', { class: 'replay-row paper-orders' });
			return [
				el('div', { class: 'replay-row' }, types, ...(limit ? [price, now] : []), mode, amount, ...quick),
				el('div', { class: 'replay-row' },
					el('button', { class: 'paper-buy', text: `${ limit ? '지정가 ' : '' }${ futures ? '롱 ▲' : '매수 ▲' }`, title: limit ? '지정가에 매수 주문을 겁니다' : '지금 봉 종가로 매수', onclick: () => this.paperOrder(1) }),
					el('button', { class: 'paper-sell', text: `${ limit ? '지정가 ' : '' }${ futures ? '숏 ▼' : '매도 ▼' }`, title: limit ? '지정가에 매도 주문을 겁니다' : futures ? '지금 봉 종가로 숏 (롱이 있으면 그만큼 정리)' : '보유분을 지금 봉 종가로 매도', onclick: () => this.paperOrder(-1) }),
					button('½ 청산', '포지션 절반을 시장가로 정리', () => this.paperClose(0.5)),
					button('전체 청산', '포지션을 모두 시장가로 정리', () => this.paperClose(1))),
				this.replayRefs.orders,
				this.replayRefs.status,
			];
		}

		renderReplayBar() {
			const replay = this.replay;
			if (!replay) return;
			if (replay.setup) {
				this.renderPaperSetup();
				return;
			}
			const playing = replay.timer !== 0;
			const speeds = [1, 2, 5, 10, 30];
			const button = (text, title, onClick) => el('button', { class: 'text-btn', text, title, 'aria-label': title, onclick: onClick });
			const speed = selectInput(replay.speed, speeds.map(value => [value, `${ value }봉/초`]), (value) => {
				replay.speed = Number(value);
				if (replay.timer) this.playReplay(true);
			});
			this.replayRefs = { pos: el('span', { class: 'replay-pos' }) };
			const rows = replay.account ? this.paperControls() : [];
			this.replayBar.replaceChildren(el('div', { class: 'replay-row' },
				this.replayGrip('리플레이'),
				button('⟲', '다른 시작 봉 고르기', () => {
					clearInterval(replay.timer);
					replay.timer = 0;
					const all = replay.all;
					this.announcePaper();
					this.clearPaperMarks();
					this.bars = all;
					this.setAllData();
					this.replay = null;
					this.replayBar.hidden = true;
					this.toggleReplay();
				}),
				button(playing ? '⏸' : '▶', playing ? '멈춤 (Space)' : '재생 (Space)', () => this.playReplay(!playing)),
				button('⏭', '한 봉 앞으로 (→)', () => this.stepReplay()),
				speed,
				this.replayRefs.pos,
				button('✕', '리플레이 끝내기', () => this.endReplay(true))), ...rows);
			this.replayBar.hidden = false;
			this.placeReplayBar();
			this.refreshReplayInfo();
		}

		playReplay(on) {
			const replay = this.replay;
			if (!replay) return;
			clearInterval(replay.timer);
			replay.timer = on ? setInterval(() => this.stepReplay(), 1000 / replay.speed) : 0;
			this.renderReplayBar();
		}

		stepReplay() {
			const replay = this.replay;
			if (!replay) return;
			if (replay.index >= replay.all.length - 1) {
				this.playReplay(false);
				toast('리플레이: 마지막 봉까지 봤습니다.');
				this.announcePaper();
				return;
			}
			replay.index++;
			const bar = replay.all[replay.index];
			this.bars.push(bar);
			if (replay.account) {
				const events = replay.account.onBar(bar);
				for (const event of events) toast(event);
				// 체결·청산이 일어나면 확인할 수 있게 재생을 멈춘다.
				if (events.length && replay.timer) this.playReplay(false);
				this.showPaperMarks();
			}
			const data = this.mainData(true);
			this.main.update(data[data.length - 1]);
			this.updateIndicatorTail();
			for (const compare of this.compares) {
				const at = barIndexAt(compare.bars, this.bars[this.bars.length - 1].time);
				if (at >= 0) compare.series.update({ time: compare.bars[at].time, value: compare.bars[at].close });
			}
			this.updateLegend();
			this.refreshReplayInfo();
		}

		// ----- 가격 축의 + 버튼 -----

		/** 십자선이 가격 패널 위에 있으면 오른쪽 가격 축 옆에 + 버튼을 그 가격 높이로 띄운다. */
		movePlus(param) {
			if (!this.main || !param.point) return;
			const y = param.point.y;
			const height = this.chart.panes()[0]?.getHeight() ?? 0;
			const price = this.main.coordinateToPrice(y);
			if (y < 0 || y > height || price === null || !Number.isFinite(price)) {
				this.plusButton.hidden = true;
				return;
			}
			this.plusPrice = Number(price.toFixed(this.quotePrecision));
			this.plusButton.style.top = `${ y - 10 }px`;
			this.plusButton.style.left = `${ this.chart.timeScale().width() - 24 }px`;
			this.plusButton.hidden = false;
		}

		/** + 버튼: 리플레이 모의 매매 중이면 그 가격의 지정가 주문, 아니면 그 가격의 알림. */
		openPlusMenu() {
			const price = this.plusPrice;
			if (!Number.isFinite(price)) return;
			const account = this.replay?.account;
			const label = formatPrice(price, this.quotePrecision);
			const rows = [el('p', { class: 'title', text: label })];
			if (account) {
				const sizing = this.paperSizing();
				const sizeText = sizing.mode === 'percent' ? `${ sizing.value }%` : sizing.mode === 'amount' ? this.paperMoney(sizing.value) : `${ sizing.value }개`;
				rows.push(
					el('button', { class: 'menu-option plus-buy', text: `지정가 ${ account.sideName(1) } @ ${ label }`, onclick: () => {
						closePopover();
						this.paperOrder(1, price);
					} }),
					el('button', { class: 'menu-option plus-sell', text: `지정가 ${ account.sideName(-1) } @ ${ label }`, onclick: () => {
						closePopover();
						this.paperOrder(-1, price);
					} }),
					el('button', { class: 'menu-option', text: '주문 창의 지정가로 넣기', onclick: () => {
						closePopover();
						state.paper.orderType = 'limit';
						this.replay.limitPrice = price;
						this.renderReplayBar();
					} }),
					el('p', { class: 'hint', text: `주문 크기 ${ sizeText } (주문 창에서 바꿉니다). 지금가보다 불리한 쪽이면 바로 체결됩니다.` }));
			}
			else if (!this.replay) {
				rows.push(el('button', { class: 'menu-option', text: `${ label }에 가격 알림 추가`, onclick: () => {
					closePopover();
					const last = this.lastPrice();
					if (last !== undefined) addAlert(this.cfg.symbol, price, last);
					toast(`알림을 만들었습니다: ${ symbolTitle(this.cfg.symbol) } ${ label }`);
				} }));
			}
			else rows.push(el('p', { class: 'hint', text: '모의 매매로 시작한 리플레이에서 이 가격에 지정가 주문을 걸 수 있습니다.' }));
			popover.className = 'popover';
			openPopover(this.plusButton, ...rows);
		}

		/** 모의 매매 결과를 알린다. */
		announcePaper() {
			const account = this.replay?.account;
			const bar = this.bars[this.bars.length - 1];
			if (!account || !bar || (account.trades.length === 0 && !account.position)) return;
			const unit = this.paperUnit();
			const money = value => `${ value.toLocaleString('ko-KR', { maximumFractionDigits: unit === '원' ? 0 : 2 }) } ${ unit }`;
			const sum = account.summary(bar.close);
			toast(`모의 매매 결과: ${ money(account.seed) } → ${ money(sum.equity) } (${ formatPercent(sum.ret * 100) }) · 거래 ${ sum.trades }회 · 승률 ${ (sum.winRate * 100).toFixed(0) }%${ account.position ? ' · 열린 포지션은 마지막 종가로 평가' : '' }`);
		}

		/** 리플레이를 끝낸다. reload면 최신 봉을 다시 받고 실시간으로 돌아간다. */
		endReplay(reload = false) {
			const wasActive = this.replay !== null || this.picking;
			if (this.replay?.account && reload) this.announcePaper();
			if (this.replay) this.clearPaperMarks();
			if (this.replay) clearInterval(this.replay.timer);
			this.replay = null;
			this.picking = false;
			this.body.classList.remove('picking');
			this.replayBar.hidden = true;
			this.root.classList.remove('replaying');
			this.replayButton.classList.remove('on');
			if (reload && wasActive) this.load();
		}

		// ----- 백테스트 거래 표시 -----

		showTrades(markers) {
			this.clearTrades();
			if (!markers.length) return;
			this.markers = LC.createSeriesMarkers(this.main, markers);
			this.clearTradesButton.hidden = !!this.replay?.account;
		}

		clearTrades() {
			this.markers?.detach();
			this.markers = null;
			this.clearTradesButton.hidden = true;
		}

		/** 스크롤·날짜 이동·백테스트가 받아 온 과거 봉을 붙이고 보던 구간을 유지한다. */
		prependBars(older) {
			if (this.replay || older.length === 0 || this.bars.length === 0) return;
			const first = this.bars[0].time;
			const before = older.filter(bar => bar.time < first);
			if (before.length === 0) return;
			const range = this.chart.timeScale().getVisibleLogicalRange();
			this.bars = before.concat(this.bars);
			this.setAllData();
			this.updateLegend();
			this.layer.redraw();
			if (range) this.chart.timeScale().setVisibleLogicalRange({ from: range.from + before.length, to: range.to + before.length });
		}

		/** 그 시각 이하의 마지막 봉을 중심으로 현재 확대 비율을 유지한다. */
		scrollToTime(time, highlight = false) {
			const bar = this.bars[barIndexAt(this.bars, time)];
			if (!bar) return;
			const scale = this.chart.timeScale();
			// 비교 종목에만 있는 거래 시각도 차트의 논리 인덱스에 들어간다.
			const index = scale.timeToIndex(bar.time, false);
			if (index === null) return;
			const range = scale.getVisibleLogicalRange();
			const width = range ? range.to - range.from : 100;
			// 날짜 이동으로 왼쪽 끝을 볼 때 스크롤 감지가 한 페이지를 더 요청하지 않게 한다.
			this.centeringDate = highlight;
			this.claimRangeSync();
			scale.setVisibleLogicalRange({ from: index - width / 2, to: index + width / 2 });
			if (!highlight) return;
			const token = this.token;
			requestAnimationFrame(() => {
				this.centeringDate = false;
				if (this.dead || token !== this.token) return;
				clearTimeout(this.dateTimer);
				this.chart.setCrosshairPosition(bar.close, bar.time, this.main);
				this.dateTimer = setTimeout(() => this.chart.clearCrosshairPosition(), 1500);
			});
		}

		/** 지금 봉이 마감될 때까지 남은 시간. 장이 닫혀 봉이 더 만들어지지 않으면 null. */
		countdown() {
			const last = this.bars[this.bars.length - 1];
			if (!last || !INTERVAL_SECONDS[this.cfg.interval] || this.replay) return null;
			const seconds = alertCloseTime(last.time, this.cfg.interval, last.sessionEndUtc) - last.time;
			// 장이 정해진 종목의 일봉·주봉은 봉의 끝이 자정이 아니라 장 마감이라 표시하지 않는다.
			if (seconds >= 86400 && !PROV.resolve(this.cfg.symbol).provider.realtime && PROV.resolve(this.cfg.symbol).provider.sessions) return null;
			const left = Math.round(last.time + seconds - (Date.now() / 1000 + TZ_OFFSET));
			if (left <= 0 || left > seconds) return null;
			const pad = value => String(value).padStart(2, '0');
			const [days, hours, minutes] = [Math.floor(left / 86400), Math.floor(left % 86400 / 3600), Math.floor(left % 3600 / 60)];
			const text = days > 0 ? `${ days }일 ${ pad(hours) }:${ pad(minutes) }`
				: hours > 0 ? `${ hours }:${ pad(minutes) }:${ pad(left % 60) }`
					: `${ pad(minutes) }:${ pad(left % 60) }`;
			const colors = cssColors();
			return { price: last.close, text, color: last.close >= last.open ? colors.up : colors.down };
		}

		tick() {
			// 가격 축의 남은 시간 표시를 1초마다 새로 그린다.
			this.layer.redraw();
			const offset = TZ_OFFSET / 3600;
			this.clock.textContent = `${ formatChartTime(Date.now()) } (UTC${ offset >= 0 ? '+' : '' }${ offset })`;
			this.refreshScaleButtons();
		}

		destroy() {
			this.dead = true;
			this.unbindChartTouch();
			clearTimeout(this.dateTimer);
			this.endReplay();
			this.closeSocket();
			this.compares.forEach(compare => compare.subscription?.close());
			this.resizeObserver.disconnect();
			this.layer.destroy();
			this.chart.remove();
			this.root.remove();
		}
	}

	// 분할 수를 줄여도 같은 탭에 남아 있는 칸 설정은 주기와 날짜 변경을 이어받는다.
	// 화면에 없는 칸은 시세를 구독하지 않고 다시 열 때 저장된 설정을 쓴다.
	function syncConfigs(source, key) {
		if (source.dead || !panes.includes(source)) return [];
		const group = source.cfg.syncGroup;
		return state.syncGroups[group]?.[key] ? source.tab.panes.filter(cfg => cfg.syncGroup === group) : [source.cfg];
	}

	function syncPeers(source, key) {
		const group = source.cfg.syncGroup;
		if (source.dead || !panes.includes(source) || !state.syncGroups[group]?.[key]) return [];
		return panes.filter(pane => pane !== source && !pane.dead && pane.cfg.syncGroup === group);
	}

	const syncedCrosshairs = new WeakMap();

	function broadcastCrosshair(source, time) {
		const peers = syncPeers(source, 'crosshairSync');
		const cursor = time !== undefined && peers.length ? { source, time } : null;
		syncedCrosshairs.set(source, cursor);
		for (const pane of peers) {
			syncedCrosshairs.set(pane, cursor);
			pane.showCrosshairAt(time);
		}
	}

	function syncCrosshairMove(pane, { sourceEvent, point, time }) {
		if (sourceEvent) {
			if (pane.hovered) broadcastCrosshair(pane, time);
			return;
		}
		// LC는 드래그 직후와 연결된 차트의 범위 적용 후에 같은 픽셀의 시각을 다시 계산한다.
		// 원본의 재계산만 전파하고, 수신 차트에서는 이미 전달받은 봉으로 돌아간다.
		const cursor = syncedCrosshairs.get(pane);
		if (!point || !cursor || cursor.time === time) return;
		if (cursor.source === pane) {
			if (pane.hovered) broadcastCrosshair(pane, time);
		}
		else pane.showCrosshairAt(cursor.time, time);
	}

	// 수신 차트의 봉 간격에 맞춰 뒤늦게 발생하는 범위 이벤트도 되돌려 보내지 않는다.
	const rangeSources = new WeakMap();

	function startRangeSync(pane) {
		pane.claimRangeSync();
		broadcastRange(pane, pane.chart.timeScale().getVisibleRange());
	}

	function broadcastRange(source, range) {
		const options = state.syncGroups[source.cfg.syncGroup];
		if (!options?.rangeSync || rangeSources.get(options) !== source.paneKey
			|| !source.loadedBarsKey || source.dead || !validSyncRange(range)) return;
		const targets = syncConfigs(source, 'rangeSync');
		if (targets.length < 2) return;
		// 저장은 UTC 초, 차트에는 표시 시간대가 더해진 시각을 사용한다.
		const from = range.from - TZ_OFFSET, to = range.to - TZ_OFFSET;
		let changed = false;
		for (const cfg of targets) {
			const saved = cfg.syncRange;
			if (saved?.from === from && saved.to === to) continue;
			cfg.syncRange = { from, to };
			changed = true;
			const pane = panes.find(item => item.cfg === cfg);
			if (pane && pane !== source && !pane.dead) applySyncRange(pane);
		}
		if (changed) save();
	}

	function applySyncRange(pane) {
		const range = pane.cfg.syncRange;
		if (!state.syncGroups[pane.cfg.syncGroup]?.rangeSync || !range || !pane.loadedBarsKey || !pane.bars.length) return false;
		const from = Math.max(range.from + TZ_OFFSET, pane.bars[0].time);
		const to = Math.min(range.to + TZ_OFFSET, pane.bars.at(-1).time);
		if (from >= to) return false;
		pane.chart.timeScale().setVisibleRange({ from, to });
		return true;
	}

	function toggleExtended() {
		state.extended = !state.extended;
		PROV.options.extended = state.extended;
		alertSync?.sync();
		for (const cache of [basisBars, recommendationHistory, nextCondCheck]) {
			for (const key of cache.keys()) {
				const symbol = key.slice(0, key.lastIndexOf('|'));
				if (PROV.resolve(symbol)?.provider.sessions) cache.delete(key);
			}
		}
		save();
		for (const pane of panes) {
			pane.refreshScaleButtons();
			if (pane.hasSessions()) pane.load();
		}
	}

	function setSymbol(pane, symbol) {
		if (!pane) return;
		const targets = [pane, ...syncPeers(pane, 'linkSymbols')];
		targets.forEach(target => target.changeSymbol(symbol));
		notifyChange();
		save();
		renderTabs();
		renderDetail();
		ticker.sync();
	}

	function setActivePane(index) {
		const tab = activeTab();
		if (tab.active !== index) {
			const previous = activePane();
			if (previous?.layer.selectedId) previous.layer.select(null);
			tab.active = index;
			save();
		}
		panes.forEach((pane, i) => pane.root.classList.toggle('active', panes.length > 1 && i === tab.active));
		const selected = activePane();
		if (selected?.deferredTicks) selected.flushTicks();
		renderDetail();
		notifyChange();
	}

	// ---------- 레이아웃과 지표 템플릿 ----------

	function openPresetDialog(title, action, submit, { message, items, current } = {}) {
		const form = el('form', { class: 'lab-body' });
		const input = items && el('input', { type: 'text', required: '', autofocus: '', value: current?.name ?? '', autocomplete: 'off' });
		if (input) {
			input.addEventListener('input', () => input.setCustomValidity(''));
			form.append(el('label', {}, el('span', { text: '이름' }), input));
		}
		if (message) form.append(el('p', { text: message }));
		const cancel = el('button', { class: 'text-btn', type: 'button', text: '취소', onclick: () => dialog.close() });
		form.append(el('div', { class: 'preset-actions' }, cancel, el('button', { class: 'primary', type: 'submit', text: action })));
		const dialog = openAppDialog('preset-dialog', title, form);
		if (input) input.select();
		else cancel.focus();
		form.addEventListener('submit', event => {
			event.preventDefault();
			const name = input?.value.trim();
			if (input && (!name || items.some(item => item !== current && item.name === name))) {
				input.setCustomValidity(name ? '이미 사용 중인 이름입니다.' : '이름을 입력하세요.');
				input.reportValidity();
				return;
			}
			dialog.close();
			submit(name);
		});
	}

	function presetRow(item, detail, action, apply, control) {
		const label = action + ' · ' + item.name;
		return el('div', { class: 'preset-row' },
			el('button', { class: 'preset-pick', title: label, 'aria-label': label, onclick: apply },
				el('span', { class: 'preset-caption' }, el('b', { text: item.name }), el('small', { text: detail })),
				el('span', { text: action })),
			control);
	}

	const currentLayout = () => state.layouts.find(layout => layout.id === state.activeLayout);

	function updateLayoutName() {
		const name = currentLayout()?.name;
		const label = $('layout-name');
		label.hidden = !name;
		label.textContent = name ?? '';
		const button = $('layout-menu');
		button.title = name ? '레이아웃 · ' + name : '레이아웃';
		button.setAttribute('aria-label', button.title);
	}

	function saveLayout(layout) {
		const snapshot = { id: layout.id, name: layout.name, savedAt: Date.now(), ...copyLayout(state, state) };
		state.layouts = [snapshot, ...state.layouts.filter(item => item.id !== layout.id)];
		state.activeLayout = snapshot.id;
		updateLayoutName();
		save();
		if (flushSave()) toast('레이아웃 저장 완료 · ' + snapshot.name);
	}

	function saveLayoutAs() {
		if (state.layouts.length >= MAX_LAYOUTS) return toast(`레이아웃은 최대 ${ MAX_LAYOUTS }개까지 저장할 수 있습니다.`);
		openPresetDialog('다른 이름으로 저장', '저장', name => saveLayout({ id: uid(), name }), { items: state.layouts });
	}

	function saveCurrentLayout() {
		closePopover();
		const layout = currentLayout();
		if (layout) saveLayout(layout);
		else saveLayoutAs();
	}

	function loadLayout(layout) {
		openPresetDialog('레이아웃 불러오기', '불러오기', () => {
			const copy = copyLayout(layout, state);
			if (state.paneSizes.main) copy.paneSizes.main = state.paneSizes.main;
			Object.assign(state, copy, { activeLayout: layout.id });
			updateLayoutName();
			renderWorkspace();
			save();
		}, { message: `‘${ layout.name }’ 레이아웃으로 현재 탭을 모두 교체할까요? 저장하지 않은 탭 구성은 되돌릴 수 없습니다.` });
	}

	function openLayoutMenu() {
		const current = currentLayout();
		const create = el('button', { class: 'text-btn', text: '다른 이름으로 저장', onclick: saveLayoutAs });
		if (!current) create.append(el('kbd', { text: 'Ctrl+S' }));
		create.disabled = state.layouts.length >= MAX_LAYOUTS;
		const actions = el('div', { class: 'preset-actions' }, create);
		if (current) actions.append(el('button', {
			class: 'text-btn', text: '덮어쓰기', title: current.name, onclick: saveCurrentLayout,
		}, el('kbd', { text: 'Ctrl+S' })));
		const list = el('div', { class: 'options' });
		for (const layout of state.layouts) {
			const rename = () => openPresetDialog('레이아웃 이름 바꾸기', '변경', name => {
				layout.name = name;
				updateLayoutName();
				save();
				openLayoutMenu();
			}, { items: state.layouts, current: layout });
			const remove = () => openPresetDialog('레이아웃 삭제', '삭제', () => {
				state.layouts = state.layouts.filter(item => item !== layout);
				if (layout === current) state.activeLayout = null;
				updateLayoutName();
				save();
				openLayoutMenu();
			}, { message: `‘${ layout.name }’ 저장본을 삭제할까요? 현재 탭은 그대로 유지됩니다.` });
			const detail = `${ layout === current ? '현재 · ' : '' }탭 ${ layout.tabs.length }개 · ${ new Date(layout.savedAt).toLocaleDateString('ko-KR') }`;
			const overwrite = () => openPresetDialog('레이아웃 덮어쓰기', '덮어쓰기', () => saveLayout(layout),
				{ message: `‘${ layout.name }’ 저장본을 현재 탭 구성으로 덮어쓸까요?` });
			const more = iconButton('more', '더보기 · ' + layout.name, { 'aria-haspopup': 'menu', onclick: () => {
				const rect = more.getBoundingClientRect();
				openContextMenu(rect.left, rect.bottom, [
					{ label: '덮어쓰기', action: overwrite },
					{ label: '이름 바꾸기', action: rename },
					{ label: '삭제', action: remove },
				], openLayoutMenu);
			} });
			list.append(presetRow(layout, detail, '불러오기', () => loadLayout(layout), more));
		}
		popover.className = 'popover layouts';
		openPopover($('layout-menu'), el('p', { class: 'title', text: `레이아웃 (${ state.layouts.length }/${ MAX_LAYOUTS })` }), actions, list);
	}

	// ---------- 탭과 배치 ----------

	function tabTitle(tab) {
		if (tab.name) return tab.name;
		const symbols = [...new Set(tab.panes.slice(0, tab.layout).map(pane => symbolTitle(pane.symbol)))];
		return symbols.length > 2 ? `${ symbols.slice(0, 2).join(' · ') } 외 ${ symbols.length - 2 }` : symbols.join(' · ');
	}

	function renameTab(tab) {
		const input = el('input', {
			type: 'text', value: tab.name ?? '', maxlength: TAB_NAME_LIMIT, autocomplete: 'off', autofocus: '',
			placeholder: '비우면 종목명으로 표시',
		});
		const form = el('form', { class: 'lab-body' },
			el('label', {}, el('span', { text: '탭 이름' }), input),
			el('div', { class: 'preset-actions' },
				el('button', { type: 'button', class: 'text-btn', text: '취소', onclick: () => dialog.close() }),
				el('button', { type: 'submit', class: 'primary', text: '변경' })));
		const dialog = openAppDialog('preset-dialog', '탭 이름 바꾸기', form);
		input.select();
		form.addEventListener('submit', event => {
			event.preventDefault();
			dialog.close();
			const name = cleanTabName(input.value);
			if (name === (tab.name ?? '')) return;
			tab.name = name;
			save();
			renderTabs(tab);
		});
	}

	function moveTab(tab, to) {
		const from = state.tabs.indexOf(tab);
		if (from < 0 || from === to || to < 0 || to >= state.tabs.length) return;
		state.tabs.splice(from, 1);
		state.tabs.splice(to, 0, tab);
		save();
		renderTabs(tab);
	}

	function renderTabs(focusTab) {
		const strip = $('tabs');
		const single = state.tabs.length === 1;
		let dragged;
		let focusTarget;
		let reveal;
		strip.replaceChildren(...state.tabs.map((tab, index) => {
			const title = tabTitle(tab);
			const label = el('button', {
				class: 'tab-label', text: title, draggable: !single,
				title: title + ' · F2로 이름 바꾸기' + (single ? '' : ' · 드래그 또는 Alt+←/→로 이동'),
				'aria-pressed': tab.id === state.activeTab,
				'aria-keyshortcuts': single ? 'F2' : 'F2 Alt+ArrowLeft Alt+ArrowRight',
				ondblclick: () => renameTab(tab),
				ondragstart: event => {
					dragged = tab;
					event.dataTransfer.effectAllowed = 'move';
					event.dataTransfer.setData('application/x-chartdesk-tab', tab.id);
				},
				ondragend: () => { dragged = null; },
				onkeydown: event => {
					if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
					if (!event.altKey && event.key === 'F2') {
						event.preventDefault();
						if (!event.repeat) renameTab(tab);
					}
					if (!single && event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
						event.preventDefault();
						moveTab(tab, index + (event.key === 'ArrowLeft' ? -1 : 1));
					}
				},
				onclick: () => {
					if (tab.id === state.activeTab) return;
					state.activeTab = tab.id;
					save();
					renderWorkspace();
					strip.querySelector('.active .tab-label').focus({ preventScroll: true });
				},
			});
			if (tab === focusTab) focusTarget = label;
			const node = el('div', {
				class: `tab${ tab.id === state.activeTab ? ' active' : '' }`,
				onkeydown: event => {
					if (event.key === ' ') event.stopPropagation();
				},
				ondragover: event => {
					if (!dragged || dragged === tab) return;
					event.preventDefault();
					event.dataTransfer.dropEffect = 'move';
					node.setAttribute('data-drop', state.tabs.indexOf(dragged) < index ? 'after' : 'before');
				},
				ondragleave: () => node.removeAttribute('data-drop'),
				ondrop: event => {
					if (!dragged) return;
					event.preventDefault();
					moveTab(dragged, index);
					dragged = null;
				},
			}, label, el('button', {
				class: 'tab-rename', title: '탭 이름 바꾸기', 'aria-label': title + ' 탭 이름 바꾸기',
				text: '✎', onclick: () => renameTab(tab),
			}));
			if (!single) {
				node.append(el('button', {
					class: 'close',
					title: '탭 닫기', 'aria-label': title + ' 탭 닫기',
					text: '×',
					onclick: () => closeTab(tab.id),
				}));
			}
			if (focusTab ? tab === focusTab : tab.id === state.activeTab) reveal = node;
			return node;
		}));
		focusTarget?.focus({ preventScroll: true });
		// 추가·복원 시에는 초점을 옮기지 않고, 탭 바 안에서만 가려진 만큼 이동한다.
		if (reveal && strip.scrollWidth > strip.clientWidth) {
			const bar = strip.getBoundingClientRect();
			const item = reveal.getBoundingClientRect();
			if (item.left < bar.left || item.width > bar.width) strip.scrollLeft += item.left - bar.left;
			else if (item.right > bar.right) strip.scrollLeft += item.right - bar.right;
		}
	}

	function closeTab(id) {
		const index = state.tabs.findIndex(tab => tab.id === id);
		const [closed] = state.tabs.splice(index, 1);
		for (const pane of closed.panes) {
			for (const item of pane.indicators) delete state.paneSizes[item.id];
			for (const { item } of pane.deferredIndicators ?? []) delete state.paneSizes[item.id];
		}
		const wasActive = state.activeTab === id;
		if (wasActive) state.activeTab = state.tabs[Math.max(0, index - 1)].id;
		save();
		if (wasActive) renderWorkspace();
		else renderTabs();
	}

	/** 새 탭은 종목과 지표만, 배치를 늘릴 때는 나머지 차트 설정도 이어받는다. */
	function copyPane(source, newTab = false) {
		if (!source) return defaultPane();
		const used = indicatorIds([{ panes: [source] }]);
		const copy = newTab ? defaultPane(source.symbol, []) : { ...source, compare: structuredClone(source.compare) };
		return setPaneIndicators(copy, paneIndicators(source, { nextId: indicatorIdSource(workspaceTabs(state)), used, sizes: state.paneSizes }));
	}

	// 차트 인스턴스는 그대로 두고 표시만 바꾼다. 최대화는 저장 대상이 아니다.
	function togglePaneMaximize(pane) {
		if (activePane() !== pane) setActivePane(pane.index);
		const maximized = $('grid').classList.toggle('maximized');
		if (!maximized) {
			for (const item of panes) if (item.deferredTicks) item.flushTicks();
		}
		const button = pane.maximizeButton;
		button.title = maximized ? '분할 배치 복원' : '칸 최대화';
		button.setAttribute('aria-label', button.title);
		button.replaceChildren(icon(maximized ? 'restore' : 'maximize'));
		// 세로로 쌓인 칸을 숨기거나 복원하면 문서의 기존 스크롤 위치가 선택한 칸을 벗어날 수 있다.
		if (matchMedia('(max-width: 900px)').matches) requestAnimationFrame(() => {
			if (activePane() !== pane) return;
			const { top, bottom } = pane.root.getBoundingClientRect();
			const dy = top < 0 ? top : Math.min(top, Math.max(0, bottom - window.innerHeight));
			if (dy) window.scrollBy(0, dy);
		});
	}

	function updateGridLayout(tab) {
		const grid = $('grid');
		const vertical = tab.orientation === 'vertical';
		const rows = tab.layout >= 4 ? 2 : 1;
		const columns = tab.layout / rows;
		grid.className = `grid layout-${ tab.layout }`;
		grid.style.setProperty('--columns', vertical ? rows : columns);
		grid.style.setProperty('--rows', vertical ? columns : rows);
		for (const button of $('layout-seg').children) {
			const direction = button.dataset.orientation;
			const selected = direction ? direction === (vertical ? 'vertical' : 'horizontal') : Number(button.dataset.layout) === tab.layout;
			button.disabled = Boolean(direction) && rows === columns;
			button.classList.toggle('on', selected && !button.disabled);
			button.setAttribute('aria-pressed', String(selected && !button.disabled));
		}
	}

	function renderWorkspace() {
		closePopover();
		panes.forEach(pane => pane.destroy());
		panes = [];
		const tab = activeTab();
		const grid = $('grid');
		updateGridLayout(tab);
		// 배치를 줄였다가 다시 늘려도 예전 패널 설정이 남아 있도록 배열은 줄이지 않는다.
		while (tab.panes.length < tab.layout) tab.panes.push(copyPane(tab.panes[tab.active] ?? tab.panes[0]));
		if (tab.active >= tab.layout) tab.active = 0;
		for (let i = 0; i < tab.layout; i++) panes.push(new Pane(tab, i, grid));
		panes.forEach(pane => pane.tick());
		setActivePane(tab.active);
		renderTabs();
		ticker.sync();
	}

	// ---------- 차트 배경 메뉴 ----------

	function toggleAllDrawings() {
		state.hideDrawings = !state.hideDrawings;
		if (state.hideDrawings) {
			setTool(null);
			panes.forEach(pane => pane.layer.select(null));
		}
		drawingsChanged(true);
	}

	function clearSymbolDrawings(symbol) {
		const list = drawingsFor(symbol);
		const locked = list.filter(drawing => drawing.locked);
		const count = list.length - locked.length;
		const kept = locked.length ? `잠긴 드로잉 ${ locked.length }개는 남습니다.` : '';
		if (!count) {
			toast(kept || '삭제할 드로잉이 없습니다.');
			return;
		}
		if (!confirm(`${ symbolTitle(symbol) }의 드로잉 ${ count }개를 삭제할까요?${ kept ? '\n' + kept : '' }`)) return;
		state.drawings[symbol] = locked;
		for (const pane of panes) {
			if (pane.cfg.symbol === symbol && pane.layer.selectedId && !pane.layer.selected()) pane.layer.select(null);
		}
		drawingsChanged(true);
		toast(`${ symbolTitle(symbol) } 드로잉 ${ count }개를 삭제했습니다. Ctrl+Z로 되돌릴 수 있습니다.`);
	}

	function openGoToDate(pane) {
		if (!pane.loadedBarsKey || !pane.bars.length) {
			toast('차트 데이터를 불러온 뒤 다시 시도하세요.');
			return;
		}
		const token = pane.token;
		const intraday = /[mh]$/.test(pane.cfg.interval);
		const offset = TZ_OFFSET / 3600;
		const input = el('input', {
			type: intraday ? 'datetime-local' : 'date', required: '', autofocus: '',
			value: new Date(pane.bars.at(-1).time * 1000).toISOString().slice(0, intraday ? 16 : 10),
		});
		const submit = el('button', { class: 'primary', type: 'submit', text: '이동' });
		const form = el('form', { class: 'lab-body' },
			el('label', {}, el('span', { text: `차트 시간 (UTC${ offset >= 0 ? '+' : '' }${ offset })` }), input), submit);
		const dialog = openAppDialog('go-to-date-dialog', '날짜로 이동', form);
		form.addEventListener('submit', async (event) => {
			event.preventDefault();
			// valueAsNumber는 입력한 시각을 UTC로 읽으므로 TZ_OFFSET이 이미 더해진 봉 시간과 같다.
			// 일봉 이상은 자정 이후에 시작한 해당 날짜의 봉까지 포함한다.
			const time = input.valueAsNumber / 1000 + (intraday ? 0 : 86400 - 1);
			if (!Number.isFinite(time) || submit.disabled) return;
			input.disabled = submit.disabled = true;
			const current = () => dialog.open && !pane.dead && pane.token === token;
			const limit = 8;
			try {
				for (let page = 1; current() && time < pane.bars[0].time && page <= limit; page++) {
					if (pane.noMore || pane.replay) break;
					submit.textContent = `조회 ${ page }/${ limit }`;
					const first = pane.bars[0].time;
					const result = await pane.loadMore();
					if (!current()) break;
					if (result === 'timeout') {
						toast('과거 봉 조회 시간이 초과되었습니다. 다시 시도하세요.');
						return;
					}
					if (pane.bars[0].time >= first) break;
				}
				if (!current()) {
					dialog.close();
					return;
				}
				if (time < pane.bars[0].time) {
					toast('선택한 날짜까지 과거 봉을 불러오지 못했습니다.');
					return;
				}
				dialog.close();
				pane.scrollToTime(time, true);
			}
			finally {
				input.disabled = submit.disabled = false;
				submit.textContent = '이동';
			}
		});
	}

	function openChartMenu(pane, x, y) {
		const list = drawingsFor(pane.cfg.symbol);
		openContextMenu(x, y, [
			{ label: '명령 검색', shortcut: 'Ctrl+K', action: () => openCommands(pane) },
			{ label: '단축키 도움말', shortcut: '?', action: () => openShortcutHelp(pane) },
			{ label: '붙여넣기', shortcut: 'Ctrl+V', disabled: !drawingClipboard, action: () => pasteDrawing(pane) },
			{ label: '날짜로 이동…', shortcut: 'Alt+G', action: () => openGoToDate(pane) },
			{ label: '차트 초기화', action: () => {
				pane.chart.timeScale().fitContent();
				pane.main.priceScale().setAutoScale(true);
				pane.zoomStack.length = 0;
				pane.zoomOutButton.hidden = true;
				pane.refreshScaleButtons();
			} },
			null,
			{ label: state.hideDrawings ? '드로잉 모두 보이기' : '드로잉 모두 숨기기', checked: state.hideDrawings, action: toggleAllDrawings },
			{ label: '숨긴 드로잉 모두 보이기', disabled: state.hideDrawings || !list.some(drawing => drawing.hidden), action: () => {
				for (const drawing of list) delete drawing.hidden;
				drawingsChanged(true);
			} },
			{ label: '이 심볼의 드로잉 모두 삭제', disabled: !list.length, action: () => clearSymbolDrawings(pane.cfg.symbol) },
			null,
			{ label: '객체 트리 열기', action: () => setObjectTreeOpen(true) },
			{ label: '데이터 창 열기', action: () => dataWindow.open() },
			{ label: '차트 이미지 저장', shortcut: 'Alt+S', action: saveScreenshot },
			null,
			{ label: '차트 설정…', action: openChartSettings },
		]);
	}

	// ---------- 데이터 창 ----------

	const dataWindow = window.ChartDeskDataWindow({
		el, iconButton, activePane, barIndexAt, symbolTitle, intervalLabel, formatPercent, offset: TZ_OFFSET,
	});
	changeListeners.push(() => dataWindow.refresh());

	// ---------- 객체 트리 ----------

	const objectTree = $('object-tree');
	const treeButton = iconButton('tree', '객체 트리', {
		'aria-controls': 'object-tree', 'aria-expanded': 'false', onclick: () => setObjectTreeOpen(objectTree.hidden),
	});
	$('shot-btn').before(treeButton);
	$('object-tree-title').append(iconButton('close', '객체 트리 닫기', { onclick: () => setObjectTreeOpen(false) }));

	function setObjectTreeOpen(open) {
		objectTree.hidden = !open;
		treeButton.classList.toggle('on', open);
		treeButton.setAttribute('aria-expanded', String(open));
		onIndicatorListChange = open ? renderObjectTree : null;
		if (open) {
			renderObjectTree();
			objectTree.scrollIntoView({ block: 'nearest' });
		}
		else treeButton.focus({ preventScroll: true });
	}

	function updateTreeSelection() {
		if (objectTree.hidden) return;
		const selected = activePane()?.layer.selectedId;
		for (const button of objectTree.querySelectorAll('[data-drawing]')) {
			button.setAttribute('aria-pressed', String(button.dataset.drawing === selected));
		}
	}

	function restoreTreeFocus(key) {
		if (!key || objectTree.hidden) return;
		for (const button of objectTree.querySelectorAll('[data-tree-key]')) {
			if (button.dataset.treeKey === key) {
				button.focus({ preventScroll: true });
				return;
			}
		}
	}

	function renderObjectTree() {
		if (objectTree.hidden) return;
		const pane = activePane();
		if (!pane) return;
		const focusKey = document.activeElement?.dataset.treeKey;
		const list = drawingsFor(pane.cfg.symbol);
		const rows = [el('h3', { text: '드로잉' })];
		const eye = (hidden, action) => iconButton(hidden ? 'eyeOff' : 'eye', hidden ? '보이기' : '숨기기', { onclick: action });
		for (let i = list.length - 1; i >= 0; i--) {
			const drawing = list[i];
			const name = DRAW.byId.get(drawing.tool).name;
			const select = () => pane.layer.select(drawing.id);
			const control = (action, button) => {
				button.dataset.treeKey = `${ drawing.id }:${ action }`;
				return button;
			};
			const row = el('div', {
				class: 'object-row',
				onclick: event => { if (event.target === event.currentTarget) select(); },
				oncontextmenu: event => {
					event.preventDefault();
					select();
					const key = row.contains(document.activeElement) ? document.activeElement.dataset.treeKey : null;
					openDrawingMenu(pane, drawing, event.clientX, event.clientY, () => restoreTreeFocus(key));
				},
			});
			const up = iconButton('arrowup', '앞으로', { onclick: () => moveDrawing(list, drawing, i + 1) });
			const down = iconButton('arrowdown', '뒤로', { onclick: () => moveDrawing(list, drawing, i - 1) });
			const remove = iconButton('trash', '삭제', { onclick: () => removeDrawing(pane, drawing) });
			up.disabled = !!drawing.locked || i === list.length - 1;
			down.disabled = !!drawing.locked || i === 0;
			remove.disabled = !!drawing.locked;
			row.classList.toggle('off', !!drawing.hidden || state.hideDrawings);
			row.append(
				control('select', el('button', { class: 'object-name', text: name, title: name, 'data-drawing': drawing.id, onclick: select })),
				control('eye', eye(drawing.hidden, () => toggleDrawingHidden(pane, drawing))),
				control('lock', iconButton(drawing.locked ? 'lock' : 'unlock', drawing.locked ? '잠금 해제' : '잠금', { onclick: () => toggleDrawingLock(pane, drawing) })),
				control('up', up), control('down', down), control('delete', remove));
			rows.push(row);
		}
		if (!list.length) rows.push(el('p', { text: '드로잉 없음' }));
		rows.push(el('h3', { text: '지표' }));
		const indicators = pane.cfg.indicators;
		for (const [i, cfg] of indicators.entries()) {
			const name = pane.indicatorName({ cfg, def: IND.byId.get(cfg.type) });
			const key = `indicator:${ cfg.id }`;
			const visibility = eye(cfg.hidden, () => {
				if (!cfg.companionOf) return pane.toggleIndicator(cfg.id);
				if (cfg.treeHidden) delete cfg.treeHidden;
				else cfg.treeHidden = true;
				indicatorsChanged(pane);
			});
			visibility.dataset.treeKey = `${ key }:eye`;
			visibility.disabled = !!cfg.companionOf && indicators.some(parent => parent.id === cfg.companionOf && parent.hidden);
			const up = iconButton('arrowup', '지표 위로', { 'data-tree-key': `${ key }:up`, onclick: () => pane.moveIndicator(cfg.id, -1) });
			const down = iconButton('arrowdown', '지표 아래로', { 'data-tree-key': `${ key }:down`, onclick: () => pane.moveIndicator(cfg.id, 1) });
			up.disabled = i === 0;
			down.disabled = i === indicators.length - 1;
			rows.push(el('div', { class: `object-row${ cfg.hidden ? ' off' : '' }` },
				el('span', { class: 'object-name', text: name, title: name }),
				visibility,
				iconButton('gear', '지표 설정', { 'data-tree-key': `${ key }:settings`, onclick: event => openIndicatorSettings(event.currentTarget, pane, cfg.id) }),
				up, down,
				iconButton('trash', '지표 삭제', { 'data-tree-key': `${ key }:delete`, onclick: () => pane.removeIndicator(cfg.id) })));
		}
		if (!indicators.length) rows.push(el('p', { text: '지표 없음' }));
		$('object-list').replaceChildren(...rows);
		updateTreeSelection();
		restoreTreeFocus(focusKey);
	}

	changeListeners.push(renderObjectTree);

	// ---------- 왼쪽 작도 도구 막대 ----------

	const toolButtons = new Map();
	const toolGroups = new Map();
	const groupOfTool = new Map(DRAW.GROUPS.flatMap(group => group.sections.flatMap(([, ids]) => ids.map(id => [id, group.id]))));
	const toolIcon = tool => (ICONS[tool.id] ? tool.id : tool.icon);

	/** 묶음의 대표 도구. 마지막으로 고른 도구를 기억한다. */
	function pickedTool(group) {
		const picked = state.toolPicks[group.id];
		return groupOfTool.get(picked) === group.id ? picked : group.sections[0][1][0];
	}

	function buildTools() {
		const bar = $('tools');
		const add = (key, iconName, title, onClick) => {
			const button = iconButton(iconName, title, { 'data-tool': key, onclick: onClick });
			toolButtons.set(key, button);
			bar.append(button);
		};
		const separator = () => bar.append(el('span', { class: 'sep' }));

		add('cursor', 'cursor', '선택 (Esc)', () => setTool(null));
		separator();
		// 묶음마다 대표 도구 버튼 하나와, 같은 묶음의 다른 도구를 고르는 펼침 버튼을 둔다.
		for (const group of DRAW.GROUPS) {
			const main = el('button', { class: 'icon-btn' });
			main.addEventListener('click', () => setTool(activeTool === main.dataset.tool ? null : main.dataset.tool));
			const more = el('button', { class: 'tool-more', title: `${ group.name } 펼치기`, 'aria-label': `${ group.name } 펼치기`, 'data-group': group.id }, icon('more'));
			const node = el('div', { class: 'tool-group' }, main, more);
			const open = () => openToolMenu(node, group);
			more.addEventListener('click', open);
			node.addEventListener('contextmenu', (event) => {
				event.preventDefault();
				open();
			});
			toolGroups.set(group.id, { group, main });
			bar.append(node);
		}
		separator();
		add('ruler', 'ruler', '재기: 두 점 사이의 가격·기간을 잰다 (Shift+차트 클릭). 다음 클릭에서 사라집니다.', () => setTool(activeTool === 'ruler' ? null : 'ruler'));
		add('zoom', 'zoom', '확대: 차트에서 두 번 눌러 고른 영역을 화면에 채웁니다', () => setTool(activeTool === 'zoom' ? null : 'zoom'));
		separator();
		add('magnet', 'magnet', '자석: 시가·고가·저가·종가에 붙이기', () => {
			state.magnet = !state.magnet;
			save();
			refreshTools();
		});
		add('hide', 'eye', '작도 숨기기', toggleAllDrawings);
		separator();
		add('undo', 'undo', '되돌리기 (Ctrl+Z)', () => travel(history.past, history.future));
		add('redo', 'redo', '다시 실행 (Ctrl+Y)', () => travel(history.future, history.past));
		add('clear', 'trash', '이 종목의 작도 모두 지우기', () => clearSymbolDrawings(activePane().cfg.symbol));
	}

	function openToolMenu(anchor, group) {
		const rows = [];
		for (const [title, ids] of group.sections) {
			rows.push(el('div', { class: 'category', text: title }));
			for (const id of ids) {
				const tool = DRAW.byId.get(id);
				rows.push(el('button', {
					class: `option tool-option${ id === activeTool ? ' on' : '' }`,
					'data-tool-item': id,
					onclick: () => {
						closePopover();
						setTool(id);
					},
				}, icon(toolIcon(tool)), el('span', { text: tool.name }), el('kbd', { text: tool.key ? `Alt+${ tool.key }` : '' })));
			}
		}
		popover.className = 'popover toolmenu';
		openPopover(anchor, ...rows);
	}

	function refreshTools() {
		for (const { group, main } of toolGroups.values()) {
			const tool = DRAW.byId.get(pickedTool(group));
			if (main.dataset.tool !== tool.id) {
				main.dataset.tool = tool.id;
				main.title = `${ tool.name }${ tool.key ? ` (Alt+${ tool.key })` : '' } · 오른쪽 화살표로 다른 도구 선택`;
				main.setAttribute('aria-label', tool.name);
				main.replaceChildren(icon(toolIcon(tool)));
			}
			main.classList.toggle('on', tool.id === activeTool);
		}
		for (const [key, button] of toolButtons) {
			const on = key === 'cursor' ? activeTool === null
				: key === 'magnet' ? state.magnet
					: key === 'hide' ? state.hideDrawings
						: key === activeTool;
			if (['cursor', 'magnet', 'hide', 'ruler', 'zoom'].includes(key)) button.classList.toggle('on', on);
		}
		toolButtons.get('undo').disabled = history.past.length === 0;
		toolButtons.get('redo').disabled = history.future.length === 0;
	}

	// ---------- 상단 바와 단축키 ----------

	function applyChartColors() {
		const settings = state.chartSettings;
		const style = document.documentElement.style;
		const korean = ['light', 'sepia'].includes(state.theme) ? KOREAN_LIGHT_COLORS : KOREAN_COLORS;
		for (const key of ['up', 'down']) {
			if (settings.colorScheme === 'global') style.removeProperty('--' + key);
			else style.setProperty('--' + key, (settings.colorScheme === 'korean' ? korean : settings)[key]);
		}
	}

	function applyTheme() {
		document.documentElement.dataset.theme = state.theme;
		applyChartColors();
		panes.forEach((pane) => {
			pane.applyTheme();
			// 기준선과 알림선 색도 테마를 따른다.
			pane.buildIndicators();
			pane.syncPriceLines();
		});
	}

	const syncShortcuts = [['opt-sync', 'crosshairSync', '십자선 동기화'], ['opt-link', 'linkSymbols', '심볼 연동']];

	function renderSyncButtons() {
		const group = activePane()?.cfg.syncGroup;
		const options = state.syncGroups[group];
		const button = $('opt-sync-group');
		button.textContent = (group || '–') + ' ▾';
		button.title = '차트 동기화 설정 · ' + (group ? group + ' 그룹' : '독립');
		button.setAttribute('aria-label', button.title);
		for (const [id, key, label] of syncShortcuts) {
			const shortcut = $(id);
			shortcut.disabled = !options;
			shortcut.classList.toggle('on', !!options?.[key]);
			shortcut.setAttribute('aria-pressed', String(!!options?.[key]));
			shortcut.title = label + ' · ' + (group ? group + ' 그룹' : '독립');
		}
	}

	function setSyncOption(pane, key, enabled) {
		const group = pane.cfg.syncGroup;
		const options = state.syncGroups[group];
		if (!options) return;
		if (key === 'crosshairSync' && !enabled) {
			broadcastCrosshair(pane, undefined);
			pane.showCrosshairAt(undefined);
		}
		options[key] = enabled;
		if (key === 'intervalSync' && enabled) pane.setInterval(pane.cfg.interval);
		if (key === 'rangeSync') {
			if (enabled) startRangeSync(pane);
			else for (const tab of state.tabs) {
				for (const cfg of tab.panes) if (cfg.syncGroup === group) delete cfg.syncRange;
			}
		}
		renderSyncButtons();
		save();
	}

	function openSyncMenu() {
		const pane = activePane();
		const fields = el('div');
		const render = () => {
			const group = pane.cfg.syncGroup;
			const options = state.syncGroups[group];
			fields.replaceChildren();
			if (!options) return;
			const count = panes.filter(other => other.cfg.syncGroup === group).length;
			fields.append(el('p', { class: 'hint', text: `현재 탭의 ${ group } 그룹 · 차트 ${ count }개` }));
			for (const [key, label] of [['crosshairSync', '십자선'], ['linkSymbols', '심볼'], ['intervalSync', '주기'], ['rangeSync', '날짜 범위']]) {
				fields.append(field(label, checkInput(options[key], enabled => setSyncOption(pane, key, enabled))));
			}
		};
		const groups = [...SYNC_GROUPS.map(id => [id, id + ' 그룹']), ['', '독립']];
		const select = selectInput(pane.cfg.syncGroup, groups, group => {
			broadcastCrosshair(pane, undefined);
			pane.showCrosshairAt(undefined);
			pane.cfg.syncGroup = group;
			delete pane.cfg.syncRange;
			const peer = panes.find(other => other !== pane && other.cfg.syncGroup === group);
			if (peer && state.syncGroups[group]?.intervalSync) peer.setInterval(peer.cfg.interval);
			if (peer && state.syncGroups[group]?.rangeSync) startRangeSync(peer);
			renderSyncButtons();
			render();
			save();
		});
		render();
		popover.className = 'popover';
		openPopover($('opt-sync-group'), el('p', { class: 'title', text: '차트 동기화' }),
			field(`차트 ${ pane.index + 1 } 그룹`, select), fields);
		select.focus();
	}

	function capturePane(pane) {
		// 최상단 레이어의 드로잉과 지표는 포함하고 마우스 십자선은 제외한다.
		const image = pane.chart.takeScreenshot(true, false);
		if (!image.width || !image.height) throw new Error('빈 차트');
		return image;
	}

	function captureLayout() {
		if (panes.length === 1) return capturePane(panes[0]);
		const grid = $('grid');
		if (!grid.classList.contains('maximized')) return composeLayout();

		// 다음 화면이 그려지기 전에 분할 배치로 캡처하고 선택과 최대화 버튼은 그대로 둔다.
		const previous = panes.map(pane => pane.chartHost.getBoundingClientRect());
		grid.classList.remove('maximized');
		try {
			for (const pane of panes) if (pane.deferredTicks) pane.flushTicks();
			return composeLayout(previous);
		}
		finally {
			grid.classList.add('maximized');
		}
	}

	function captureSplitPane(pane, rect, previous) {
		// ResizeObserver가 실행되기 전이라 숨긴 차트는 아직 0 크기다.
		// 자동 크기 조정 중에는 resize가 무시되므로 잠시 끄고 즉시 다시 그린다.
		const { chart } = pane;
		const { style } = chart.chartElement();
		const { width, height } = style;
		chart.applyOptions({ autoSize: false });
		try {
			chart.resize(rect.width, rect.height, true);
			return capturePane(pane);
		}
		finally {
			try {
				chart.resize(previous.width, previous.height, true);
			}
			finally {
				// 수동 resize가 차트 요소에 지정한 고정 픽셀 크기도 되돌린다.
				style.width = width;
				style.height = height;
				chart.applyOptions({ autoSize: true });
			}
		}
	}

	function composeLayout(previous) {
		// 줄바꿈, 서로 다른 칸 크기, 모바일 세로 배치를 그대로 반영한다.
		const rects = panes.map(pane => pane.chartHost.getBoundingClientRect());
		if (!rects.length || rects.some(rect => !rect.width || !rect.height)) throw new Error('빈 차트 영역');
		const left = Math.min(...rects.map(rect => rect.left));
		const top = Math.min(...rects.map(rect => rect.top));
		const scale = window.devicePixelRatio || 1;
		const x = value => Math.round((value - left) * scale);
		const y = value => Math.round((value - top) * scale);
		const canvas = el('canvas');
		canvas.width = x(Math.max(...rects.map(rect => rect.right)));
		canvas.height = y(Math.max(...rects.map(rect => rect.bottom)));
		const context = canvas.getContext('2d');
		context.fillStyle = cssColors().border;
		context.fillRect(0, 0, canvas.width, canvas.height);
		rects.forEach((rect, index) => {
			const dx = x(rect.left);
			const dy = y(rect.top);
			const pane = panes[index];
			const image = previous ? captureSplitPane(pane, rect, previous[index]) : capturePane(pane);
			context.drawImage(image, dx, dy, x(rect.right) - dx, y(rect.bottom) - dy);
		});
		return canvas;
	}

	async function saveScreenshot({ layout = false, copy = false } = {}) {
		try {
			if (copy && (!navigator.clipboard?.write || typeof ClipboardItem !== 'function')) {
				toast('이 환경에서는 이미지 복사를 지원하지 않습니다. PNG로 저장하세요.');
				return;
			}
			const pane = activePane();
			const canvas = layout ? captureLayout() : capturePane(pane);
			const png = new Promise((resolve, reject) => {
				canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 변환 실패')), 'image/png');
			});
			if (copy) {
				// 사용자 클릭이 유효한 동안 쓰기를 시작하고 PNG 변환 결과를 전달한다.
				const write = async() => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
				await Promise.all([png, write()]);
				toast('차트 이미지를 클립보드에 복사했습니다.');
				return;
			}

			const name = layout ? 'chartdesk-layout' : `${ symbolInfo(pane.cfg.symbol).display.replace(/[^\w.-]/g, '') }_${ pane.cfg.interval }`;
			const download = `${ name }_${ new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') }.png`;
			const href = URL.createObjectURL(await png);
			try {
				// 안드로이드 브리지도 blob URL을 가진 다운로드 링크의 click()을 받는다.
				el('a', { href, download }).click();
			}
			finally {
				setTimeout(() => URL.revokeObjectURL(href), 1000);
			}
		}
		catch {
			toast(copy ? '이미지를 복사하지 못했습니다. 클립보드 권한을 확인하거나 PNG로 저장하세요.' : '차트 이미지를 저장하지 못했습니다. 다시 시도하세요.');
		}
	}

	function openScreenshotMenu() {
		const button = $('shot-btn');
		const { left, bottom } = button.getBoundingClientRect();
		openContextMenu(left, bottom + 6, [
			{ label: '현재 칸 PNG 저장', shortcut: 'Alt+S', action: saveScreenshot },
			{ label: '현재 칸 클립보드 복사', action: () => saveScreenshot({ copy: true }) },
			null,
			{ label: '전체 배치 PNG 저장', action: () => saveScreenshot({ layout: true }) },
			{ label: '전체 배치 클립보드 복사', action: () => saveScreenshot({ layout: true, copy: true }) },
		], () => button.focus());
	}

	$('chart-settings-btn').append(icon('gear'));
	$('chart-settings-btn').addEventListener('click', openChartSettings);
	$('theme-btn').append(icon('theme'));
	$('layout-menu').prepend(icon('table'));
	$('layout-menu').addEventListener('click', openLayoutMenu);
	updateLayoutName();
	$('shot-btn').append(icon('camera'));
	$('opt-sync').append(icon('sync'));
	$('opt-link').append(icon('link'));
	$('tab-add').append(icon('plus'));

	$('tab-add').addEventListener('click', () => {
		const tab = { id: uid(), layout: 1, active: 0, panes: [copyPane(activePane()?.cfg, true)] };
		state.tabs.push(tab);
		state.activeTab = tab.id;
		save();
		renderWorkspace();
	});

	$('layout-seg').replaceChildren(
		...LAYOUTS.map(count => el('button', {
			'data-layout': count, text: count, title: `차트 ${ count }개`, 'aria-label': `차트 ${ count }개`,
		})),
		el('button', { 'data-orientation': 'horizontal', text: '가로', title: '가로 분할 · 좌우로 배치', 'aria-label': '가로 분할' }),
		el('button', { 'data-orientation': 'vertical', text: '세로', title: '세로 분할 · 위아래로 배치', 'aria-label': '세로 분할' }));
	$('layout-seg').addEventListener('click', (event) => {
		const { layout: count, orientation } = event.target.dataset;
		const tab = activeTab();
		if ($('grid').classList.contains('maximized')) togglePaneMaximize(activePane());
		if (orientation === 'horizontal' || orientation === 'vertical') {
			tab.orientation = orientation;
			updateGridLayout(tab);
			save();
			return;
		}
		const layout = Number(count);
		if (!LAYOUTS.includes(layout) || layout === tab.layout) return;
		tab.layout = layout;
		renderWorkspace();
		save();
	});

	changeListeners.push(renderSyncButtons);
	$('opt-sync-group').addEventListener('click', openSyncMenu);
	for (const [id, key] of syncShortcuts) {
		$(id).addEventListener('click', () => {
			const pane = activePane();
			setSyncOption(pane, key, !state.syncGroups[pane.cfg.syncGroup]?.[key]);
		});
	}

	$('theme-btn').addEventListener('click', () => {
		popover.className = 'popover';
		openPopover($('theme-btn'), el('p', { class: 'title', text: '테마' }), ...THEMES.map(([id, label, colors]) => el('button', {
			class: `theme-option${ id === state.theme ? ' on' : '' }`,
			'data-theme-id': id,
			onclick: () => setTheme(id),
		}, el('span', { class: 'theme-chips' }, ...colors.map((color) => {
			const chip = el('i');
			chip.style.background = color;
			return chip;
		})), el('span', { text: label }))));
	});

	function setTheme(id) {
		closePopover();
		if (id === state.theme) return;
		state.theme = id;
		save();
		applyTheme();
	}

	$('shot-btn').title = '차트 캡처 (현재 칸 저장 Alt+S)';
	$('shot-btn').setAttribute('aria-label', '차트 캡처');
	$('shot-btn').setAttribute('aria-haspopup', 'menu');
	$('shot-btn').addEventListener('click', openScreenshotMenu);

	// ---------- 설정 내보내기·가져오기 ----------
	function cancelPendingSave() {
		clearTimeout(saveTimer);
	}

	// 동기화 중에는 일반 저장의 알림과 자동 동기화를 다시 예약하지 않는다.
	function flushWorkspace() {
		if (savingFrozen) return;
		cancelPendingSave();
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	}

	// ---------- 주식·코인 스크리너 ----------
	// 판매판은 개인 스크립트와 신호 버튼을 함께 제외한다.
	const { screenerRequest, screenerSection } = window.ChartDeskScreener?.({
		el, field, credentialField, serviceHeading, showConnection, formatPrice, formatPercent,
	}) ?? {};

	// ---------- 메시지 알림 ----------
	// 기기별 전송 여부는 동기화와 설정 내보내기에 넣지 않는다.
	const NOTIFY_DEVICE_KEY = 'chartdesk-notify-device';
	let notifyEnabled = window.chartdeskApp?.platform !== 'android' && !window.ChartDeskNative;
	try {
		const saved = localStorage.getItem(NOTIFY_DEVICE_KEY);
		if (saved === 'true' || saved === 'false') notifyEnabled = saved === 'true';
	}
	catch {
		// 저장소를 읽지 못하면 이 기기의 기본값을 쓴다.
	}
	let notifyStatus = null;
	let notifyError = '';

	async function notifyRequest(path, body, keepalive = false) {
		const response = await fetch(`/api/notify/${ path }`, {
			method: body === undefined ? 'GET' : 'POST',
			credentials: 'same-origin',
			...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
			keepalive,
		});
		const result = await response.json();
		if (!response.ok) throw new Error(result.error ?? `HTTP ${ response.status }`);
		return result;
	}

	// 알림마다 조회하지 않는다. 설정 저장·채팅 찾기는 응답의 상태로 캐시를 갱신한다.
	const notifyReady = notifyRequest('status').then((status) => {
		notifyStatus = status;
	}).catch((error) => {
		notifyError = error.message;
	});

	function sendNotify(message) {
		if (!notifyEnabled || (!notifyStatus?.telegram?.connected && !notifyStatus?.discord?.connected && !notifyStatus?.webhook?.connected)) return;
		notifyRequest('send', { title: '🔔 ChartDesk 알림', body: message }, true).catch(() => {
			// 메시지 서비스가 실패해도 화면과 소리 알림은 계속 동작한다.
		});
	}

	function notifySection() {
		const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
		const telegramBadge = el('span', {});
		const discordBadge = el('span', {});
		const chartBadge = el('span', {});
		const chartUrl = el('input', { type: 'password', placeholder: 'https://', 'aria-label': '차트 웹훅 주소', autocomplete: 'off', spellcheck: 'false' });
		const chartHook = el('div', { hidden: '' });
		const chatName = el('p', { class: 'hint' });
		const token = el('input', { type: 'password', placeholder: '123456:ABCdef', 'aria-label': '텔레그램 봇 토큰', autocomplete: 'off', spellcheck: 'false' });
		const chat = el('input', { type: 'text', placeholder: '123456789', 'aria-label': '텔레그램 채팅 ID', autocomplete: 'off', spellcheck: 'false' });
		const webhook = el('input', { type: 'password', placeholder: '웹후크 주소', 'aria-label': '디스코드 웹후크 주소', autocomplete: 'off', spellcheck: 'false' });
		let chatEdited = false;
		chat.addEventListener('input', () => { chatEdited = true; });
		const enabled = el('input', { type: 'checkbox' });
		enabled.checked = notifyEnabled;
		enabled.addEventListener('change', () => {
			notifyEnabled = enabled.checked;
			if (typeof alertSync !== 'undefined') alertSync?.sync();
			try {
				localStorage.setItem(NOTIFY_DEVICE_KEY, String(notifyEnabled));
			}
			catch {
				status.textContent = '이 기기의 선택을 저장하지 못했습니다. 앱을 켜 둔 동안은 적용됩니다.';
			}
		});
		const refresh = () => {
			token.placeholder = notifyStatus?.telegram?.hint ? `저장됨 ${ notifyStatus.telegram.hint }` : '123456:ABCdef';
			webhook.placeholder = notifyStatus?.discord?.hint ? `저장됨 ${ notifyStatus.discord.hint }` : '웹후크 주소';
			if (!chatEdited) chat.value = notifyStatus?.telegram?.chatId ?? '';
			chatName.textContent = notifyStatus?.telegram?.chatName ? `찾은 대화: ${ notifyStatus.telegram.chatName }` : '';
			showConnection(telegramBadge, notifyStatus?.telegram?.connected);
			showConnection(discordBadge, notifyStatus?.discord?.connected);
			chartHook.hidden = !notifyStatus?.webhook?.supported;
			chartUrl.placeholder = notifyStatus?.webhook?.connected ? '저장됨 ••••' : 'https://';
			showConnection(chartBadge, notifyStatus?.webhook?.connected);
		};
		const controls = [token, chat, webhook, chartUrl];
		let busy = false;
		const action = (text, path, body, after, className = 'text-btn') => {
			const button = el('button', { class: className, text });
			controls.push(button);
			button.addEventListener('click', async () => {
				if (busy) return;
				busy = true;
				controls.forEach(control => { control.disabled = true; });
				status.textContent = '처리 중…';
				try {
					await notifyReady;
					const result = await notifyRequest(path, body());
					if (path === 'test') status.textContent = `텔레그램: ${ result.telegram } · 디스코드: ${ result.discord }`
						+ (notifyStatus?.webhook?.supported ? ` · 웹훅: ${ result.webhook }` : '');
					else {
						notifyStatus = result;
						notifyError = '';
						after?.();
						refresh();
						status.textContent = path.endsWith('find-chat') ? '대화를 찾았습니다.' : '저장했습니다.';
					}
				}
				catch (error) {
					status.textContent = error.message;
				}
				finally {
					busy = false;
					controls.forEach(control => { control.disabled = false; });
				}
			});
			return button;
		};
		const tokenSave = action('저장', 'config', () => ({ telegram: token.value.trim() ? { token: token.value.trim() } : {} }), () => { token.value = ''; });
		const tokenClear = action('지우기', 'config', () => ({ telegram: { token: '' } }), () => { token.value = ''; }, 'clear-btn');
		const chatSave = action('저장', 'config', () => ({ telegram: { chatId: chat.value.trim() } }), () => { chatEdited = false; });
		const find = action('채팅 찾기', 'telegram/find-chat', () => ({}), () => { chatEdited = false; });
		const webhookSave = action('저장', 'config', () => ({ discord: webhook.value.trim() ? { webhook: webhook.value.trim() } : {} }), () => { webhook.value = ''; });
		const webhookClear = action('지우기', 'config', () => ({ discord: { webhook: '' } }), () => { webhook.value = ''; }, 'clear-btn');
		const hookSave = action('저장', 'config', () => chartUrl.value.trim() ? { webhook: { url: chartUrl.value.trim() } } : {}, () => { chartUrl.value = ''; });
		const hookClear = action('지우기', 'config', () => ({ webhook: { url: '' } }), () => { chartUrl.value = ''; }, 'clear-btn');
		chartHook.append(serviceHeading('차트 웹훅', chartBadge),
			el('p', { class: 'hint', text: '차트 알림과 테스트 메시지의 제목과 내용을 JSON으로 보냅니다. 신뢰하는 공개 HTTPS 주소만 입력하세요.' }),
			el('div', { class: 'sync-row' }, credentialField('웹훅 주소', chartUrl), hookSave, hookClear));
		const test = action('테스트 보내기', 'test', () => ({}));
		const box = el('div', { class: 'sync notify' },
			el('p', { class: 'title', text: '메시지 알림' }),
			el('label', { class: 'field' }, el('span', { text: '이 기기에서 메시지 보내기' }), enabled),
			el('p', { class: 'hint', text: '알림이 두 번 가지 않도록 보낼 기기에서만 켜세요.' }),
			serviceHeading('텔레그램', telegramBadge),
			el('p', { class: 'hint', text: "텔레그램 @BotFather로 봇을 만들어 토큰을 넣고, 그 봇에게 아무 메시지나 보낸 뒤 '채팅 찾기'를 누르세요." }),
			el('div', { class: 'sync-row' }, credentialField('봇 토큰', token), tokenSave, tokenClear),
			el('div', { class: 'sync-row' }, credentialField('채팅 ID', chat), chatSave, find), chatName,
			serviceHeading('디스코드', discordBadge),
			el('p', { class: 'hint', text: '디스코드 채널 설정 → 연동 → 웹후크에서 주소를 복사해 넣으세요.' }),
			el('div', { class: 'sync-row' }, credentialField('웹후크 주소', webhook), webhookSave, webhookClear),
			chartHook, el('div', { class: 'sync-row' }, test), status);
		refresh();
		notifyReady.then(() => {
			refresh();
			if (notifyError && !busy) status.textContent = notifyError;
		});
		return box;
	}

	// ---------- GitHub Gist 동기화 ----------
	const { exportSettings, importSettings, syncSection, onSave: scheduleSync } = window.ChartDeskWorkspaceSync({
		workspaceKey: STORAGE_KEY, flushWorkspace, cancelPendingSave,
		isSavingFrozen: () => savingFrozen,
		freezeSaving: () => { savingFrozen = true; },
		el, toast, closePopover, toasts: $('toasts'), credentialField, serviceHeading, showConnection,
	});
	onSave = scheduleSync;

	// ---------- 설정·신호 창 ----------
	function openAppDialog(id, title, ...content) {
		closePopover();
		const close = el('button', { class: 'icon-btn', title: '닫기', 'aria-label': '닫기', text: '×', onclick: () => dialog.close() });
		const dialog = el('dialog', { id, class: 'app-dialog', 'aria-labelledby': id + '-title' },
			el('div', { class: 'lab-head' }, el('b', { id: id + '-title', text: title }), el('span', { class: 'spacer' }), close),
			...content);
		// 동기화 충돌 알림의 선택 버튼도 모달 안에서 누를 수 있게 한다.
		const toasts = $('toasts');
		dialog.append(toasts);
		dialog.addEventListener('close', () => {
			if (toasts.parentNode === dialog) document.body.append(toasts);
			dialog.remove();
		});
		dialog.addEventListener('click', event => {
			if (event.target !== dialog) return;
			const rect = dialog.getBoundingClientRect();
			if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) dialog.close();
		});
		dialog.addEventListener('keydown', event => event.stopPropagation());
		document.body.append(dialog);
		dialog.showModal();
		return dialog;
	}

	function openChartSettings() {
		const settings = state.chartSettings;
		const select = (key, options) => selectInput(settings[key], options, value => {
			change({ [key]: key === 'precision' && value !== 'auto' ? Number(value) : value });
		});
		const colors = el('div', { class: 'seg', role: 'group', 'aria-label': '캔들 색' });
		const schemes = [['global', '초록·빨강(기본)'], ['korean', '빨강·파랑(한국식)'], ['custom', '직접 고르기']];
		for (const [id, label] of schemes) {
			colors.append(el('button', { text: label, 'data-scheme': id, onclick: () => change({ colorScheme: id }) }));
		}
		const up = colorInput(settings.up, value => change({ up: value }));
		const down = colorInput(settings.down, value => change({ down: value }));
		const custom = el('div', { class: 'chart-color-inputs' }, field('상승', up), field('하락', down));
		const wick = select('wick', [['same', '몸통과 같게'], ['neutral', '중립색']]);
		const grid = select('grid', [['both', '가로·세로'], ['horz', '가로만'], ['vert', '세로만'], ['none', '없음']]);
		const extrema = checkInput(settings.showExtrema !== false, showExtrema => change({ showExtrema }));
		const timezone = select('timezone', [
			['local', '기기 시간대'], ['UTC', 'UTC'], ['Asia/Seoul', '서울'], ['Asia/Tokyo', '도쿄'],
			['Asia/Shanghai', '상하이'], ['Asia/Singapore', '싱가포르'], ['Europe/London', '런던'],
			['Europe/Berlin', '베를린'], ['America/New_York', '뉴욕'], ['America/Chicago', '시카고'],
			['America/Los_Angeles', '로스앤젤레스'],
		]);
		const precision = select('precision', [['auto', '자동'], ...Array.from({ length: 9 }, (_, n) => [n, String(n)])]);
		const reset = el('button', { class: 'chart-settings-reset', text: '기본값으로', onclick: () => change(sanitizeChartSettings({ showExtrema: true })) });

		function syncControls() {
			const current = state.chartSettings;
			for (const button of colors.children) {
				const active = button.dataset.scheme === current.colorScheme;
				button.classList.toggle('on', active);
				button.setAttribute('aria-pressed', String(active));
			}
			custom.hidden = current.colorScheme !== 'custom';
			up.value = current.up;
			down.value = current.down;
			wick.value = current.wick;
			grid.value = current.grid;
			extrema.checked = current.showExtrema !== false;
			timezone.value = current.timezone;
			precision.value = String(current.precision);
		}

		function change(values) {
			const previous = state.chartSettings;
			const next = sanitizeChartSettings({ ...previous, ...values });
			const reload = next.timezone !== previous.timezone;
			if (reload && !confirm('시간대를 적용하려면 차트를 다시 불러와야 합니다. 다시 불러올까요?')) {
				syncControls();
				return;
			}
			if (Object.keys(next).every(key => next[key] === previous[key])) return;
			state.chartSettings = next;
			if (reload) {
				// 이미 확인한 마감봉을 새 시간대에서 다시 알리지 않는다.
				const delta = chartTimezoneOffset(next.timezone) - TZ_OFFSET;
				const checked = state.alerts.filter(alert => alert.kind === 'cond' && Number.isFinite(alert.checked));
				for (const alert of checked) alert.checked += delta;
				if (flushSave()) {
					onSave?.();
					location.reload();
					return;
				}
				for (const alert of checked) alert.checked -= delta;
				state.chartSettings = previous;
				if (!saveFailed) toast('설정을 저장하지 못했습니다. 시간대를 다시 선택해 주세요.');
			}
			else {
				save();
				const paletteChanged = ['colorScheme', 'up', 'down'].some(key => previous[key] !== next[key]);
				const wickChanged = previous.wick !== next.wick;
				if (paletteChanged) applyTheme();
				for (const pane of panes) {
					if (!paletteChanged && (wickChanged || previous.grid !== next.grid)) pane.applyTheme(wickChanged);
					if (previous.precision !== next.precision) {
						pane.applyPriceFormats();
						pane.updateLegend();
						if (pane.replay) pane.refreshReplayInfo();
					}
					pane.layer.redraw();
				}
			}
			syncControls();
		}

		syncControls();
		openAppDialog('chart-settings-dialog', '차트 설정', el('div', { class: 'lab-body chart-settings-body' },
			el('fieldset', {}, el('legend', { text: '캔들 색' }), colors, custom, field('심지 색', wick)),
			field('화면 안 최고가·최저가 라벨', extrema),
			field('그리드', grid), field('시간대', timezone), field('소수 자릿수', precision), reset));
	}

	function generalSection() {
		const desktop = window.chartdeskApp;
		const version = el('p', { class: 'version', text: desktop ? `ChartDesk ${ desktop.version }` : '브라우저에서 실행 중' });
		const items = [
			el('button', { class: 'menu-option', 'data-action': 'export-settings', text: '설정 내보내기', onclick: exportSettings }),
			el('button', { class: 'menu-option', 'data-action': 'import-settings', text: '설정 가져오기', onclick: importSettings }),
			el('p', { class: 'hint', text: '지표, 작도, 관심종목, 알림, 테마, AI 창 설정을 파일로 옮깁니다. AI API 키는 들어가지 않습니다. 가져오면 지금 설정을 덮어쓰고 화면을 다시 불러옵니다.' }),
			version,
			el('button', { class: 'menu-option', 'data-action': 'changelog', text: '업데이트 내역', onclick: () => {
				$('settings-dialog').close();
				window.ChartDeskLab?.openChangelog();
			} }),
		];
		if (desktop) {
			const status = el('p', { class: 'version', text: desktop.updateStatus() });
			items.push(status, el('button', { class: 'menu-option', 'data-action': 'check-update', text: '업데이트 확인', onclick: async () => {
				status.textContent = '업데이트 확인 중…';
				status.textContent = await desktop.checkForUpdates();
			} }));
		}
		return el('div', {}, ...items);
	}

	$('settings-btn').addEventListener('click', () => {
		const tabs = el('div', { class: 'settings-tabs seg', role: 'tablist', 'aria-label': '설정' });
		const body = el('div', { class: 'lab-body' });
		const sections = [['notify', '알림', notifySection], ['sync', '동기화', syncSection], ['general', '일반', generalSection]];
		const accounts = window.ChartDeskExchangeAccounts?.({ el, field, serviceHeading, credentialField });
		const exchangeIndex = sections.length;
		sections.push(['exchange', '거래소 계좌', () => accounts?.element
			?? el('p', { class: 'hint', text: '거래소 계좌 화면을 불러오지 못했습니다.' })]);
		window.ChartDeskMarketSettings?.(sections, {
			el, field, selectInput, serviceHeading, credentialField,
			openExchange(exchangeId) {
				selectTab(exchangeIndex, exchangeId);
				entries[exchangeIndex].tab.focus();
			},
		});
		window.ChartDeskLicenseSettings?.(sections, { el, field, serviceHeading, credentialField });
		const entries = sections.map(([key, title, section], index) => {
			const id = 'settings-' + key;
			const tab = el('button', { id: id + '-tab', role: 'tab', text: title, 'aria-controls': id,
				onclick: () => selectTab(index) });
			const panel = el('div', { id, role: 'tabpanel', 'aria-labelledby': tab.id }, section());
			tabs.append(tab);
			body.append(panel);
			return { tab, panel };
		});
		let selected = -1;
		function selectTab(index, exchangeId = 'okx') {
			if (selected === index) return;
			if (selected === exchangeIndex) accounts?.deactivate();
			if (sections[selected]?.[0] === 'license') window.ChartDeskLicenseSettings?.clear?.();
			selected = index;
			entries.forEach(({ tab, panel }, i) => {
				const active = i === index;
				tab.setAttribute('aria-selected', String(active));
				tab.tabIndex = active ? 0 : -1;
				panel.hidden = !active;
			});
			body.scrollTop = 0;
			if (selected === exchangeIndex) accounts?.activate(exchangeId);
		}
		tabs.addEventListener('keydown', event => {
			const current = entries.findIndex(({ tab }) => tab === event.target);
			const count = entries.length;
			const next = { ArrowLeft: (current + count - 1) % count, ArrowRight: (current + 1) % count, Home: 0, End: count - 1 }[event.key];
			if (next === undefined) return;
			event.preventDefault();
			selectTab(next);
			entries[next].tab.focus();
		});
		selectTab(0);
		const dialog = openAppDialog('settings-dialog', '설정', tabs, body);
		dialog.addEventListener('close', () => {
			window.ChartDeskLicenseSettings?.clear?.();
			accounts?.destroy();
		}, { once: true });
	});

	$('signals-btn')?.addEventListener('click', () => {
		const section = screenerSection();
		openAppDialog('signals-dialog', '신호·자동매매', el('div', { class: 'lab-body' }, section));
	});

	// 조건 검색 창이 열린 뒤 제목도 같은 버튼 이름으로 맞춘다.
	document.addEventListener('DOMContentLoaded', () => {
		const button = $('screener-btn');
		button.addEventListener('click', () => {
			const title = document.querySelector('.lab-backdrop .lab-head b');
			if (title) title.textContent = button.textContent;
		});
	});

	// 관심종목의 ＋로 고른 종목은 목록에 넣으면서 차트에도 바로 띄운다.
	// 이 동작은 watchlist.js에서 연결한다.

	// 모의 장부는 창마다 하나다. 칸을 교체해도 같은 상태 줄과 구독을 유지한다.
	document.addEventListener('DOMContentLoaded', () => {
		const runner = window.ChartDeskSimRunner;
		if (!runner?.snapshot || !runner.subscribe) return;
		const label = el('strong');
		const target = el('span', { class: 'sim-target' });
		const detail = el('span', { class: 'sim-detail' });
		const bar = el('div', { class: 'sim-status-bar', hidden: '' },
			el('div', { role: 'status', 'aria-atomic': 'true', id: 'sim-summary' }, label, target, detail),
			el('button', {
				type: 'button', text: '전략 열기', 'aria-haspopup': 'dialog',
				'aria-describedby': 'sim-summary', onclick: openStrategy,
			}));
		document.querySelector('.topbar').after(bar);

		function render({ status, state, busy, error }) {
			bar.hidden = status === 'idle' && !busy && !error;
			if (bar.hidden) return;
			const risk = state?.risk;
			const phase = status === 'running' ? '실행 중'
				: status === 'paused' ? (busy ? '재개 중' : '정지')
				: error ? '오류' : '준비 중';
			const heading = '모의 자동매매 ' + phase + (risk?.blocked ? ' · 신규 진입 차단' : '');
			const market = state ? `${ state.symbol } · ${ intervalLabel(state.interval) }봉` : '';
			const warning = error && status !== 'idle' ? '오류 · ' + error : error;
			const message = [warning, risk?.blocked && risk.reason].filter(Boolean).join(' · ');
			bar.setAttribute('data-status', error ? 'error' : risk?.blocked ? 'blocked' : status);
			// 같은 상태의 주기 갱신은 화면 읽기 프로그램에 반복해서 알리지 않는다.
			if (label.textContent !== heading) label.textContent = heading;
			if (target.textContent !== market) target.textContent = market;
			if (detail.textContent !== message) detail.textContent = message;
		}

		let unsubscribe;
		function connect() {
			if (unsubscribe) return;
			render(runner.snapshot());
			unsubscribe = runner.subscribe(render);
		}
		connect();
		window.addEventListener('pagehide', () => {
			unsubscribe?.();
			unsubscribe = null;
		});
		window.addEventListener('pageshow', connect);
	}, { once: true });

	function openSearch(initial = '') {
		openSymbolPicker($('search-btn'), symbol => setSymbol(activePane(), symbol), initial);
	}
	$('search-btn').prepend(icon('search'));
	$('search-btn').addEventListener('click', () => openSearch());
	$('alert-history-btn').addEventListener('click', openAlertHistory);

	if ('Notification' in window && Notification.permission === 'default') {
		const button = $('notify-btn');
		button.hidden = false;
		button.addEventListener('click', async() => {
			await Notification.requestPermission();
			button.hidden = true;
		});
	}

	// ---------- 차트 키보드 ----------
	// 숫자만 입력하면 분으로 해석한다. 1m(분)과 1M(월)은 구분한다.
	function intervalMinutes(value) {
		const match = /^(\d+)\s*(분|시간|일|주|[mhHdDwW])?$/.exec(value.trim());
		if (!match) return null;
		const unit = match[2]?.toLowerCase() ?? 'm';
		return Number(match[1]) * ({ 분: 1, m: 1, 시간: 60, h: 60, 일: 1440, d: 1440, 주: 10080, w: 10080 })[unit];
	}

	function parseInterval(value) {
		if (/^1\s*(M|월|개월)$/.test(value.trim())) return '1M';
		const minutes = intervalMinutes(value);
		return INTERVALS.find(([id]) => parseInt(id, 10) * ({ m: 1, h: 60, d: 1440, w: 10080 })[id.at(-1)] === minutes)?.[0] ?? null;
	}

	function openStrategy() {
		if (!window.ChartDeskLab?.openBacktest) return toast('전략 창을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.');
		window.ChartDeskLab.openBacktest();
	}

	function chartCommands(pane) {
		return [
			['단축키 도움말', '?', () => openShortcutHelp(pane)],
			['종목 검색', '/', () => openSearch()],
			['주기 변경', '숫자', () => openCommands(pane, '')],
			['차트 설정', '', openChartSettings],
			['모의 자동매매 · 전략 백테스트', '', openStrategy],
			['지표 검색 및 템플릿', '', () => openIndicatorPicker(pane.root.querySelector('[data-action="indicators"]'), pane)],
			['알림 추가', 'Alt+A', () => openAlertEditor(pane.root.querySelector('[data-action="alert"]'), pane)],
			['알림 기록', '', openAlertHistory],
			['날짜로 이동', 'Alt+G', () => openGoToDate(pane)],
			['로그 눈금 전환', 'Alt+L', () => pane.toggleLog()],
			['퍼센트 눈금 전환', 'Alt+P', () => {
				// 비교 중 자동으로 적용된 퍼센트 눈금을 원래 설정에 덮어쓰지 않는다.
				if (pane.scaleMode === 'percent' && !pane.canSetScaleMode('normal')) return;
				pane.setScaleMode(pane.scaleMode === 'percent' ? 'normal' : 'percent');
			}],
			['가격축 뒤집기', 'Alt+I', () => pane.toggleInvert()],
			['가격축 자동 맞춤 전환', '', () => pane.toggleAuto()],
			['차트 이미지 저장', 'Alt+S', saveScreenshot],
			['레이아웃 관리', '', openLayoutMenu],
			['레이아웃 저장', 'Ctrl+S', saveCurrentLayout],
			['객체 트리 열기', '', () => setObjectTreeOpen(true)],
			['데이터 창 열기', '', () => dataWindow.open()],
			['드로잉 전체 숨김 전환', '', toggleAllDrawings],
			...DRAW.TOOLS.map(tool => [tool.name, tool.key ? 'Alt+' + tool.key : '', () => setTool(tool.id)]),
		];
	}

	function openShortcutHelp(pane) {
		const rows = [
			['명령 검색', 'Ctrl+K'],
			...chartCommands(pane).filter(([, key]) => key),
			['이전 / 다음 봉으로 이동', '← / →'],
			['차트 확대 / 축소', 'Ctrl+↑ / ↓'],
			['드로잉 복사 / 붙여넣기', 'Ctrl+C / V'],
			['선택한 드로잉 삭제', 'Delete'],
			['실행 취소 / 다시 실행', 'Ctrl+Z / Y'],
			['리플레이 재생 / 정지', 'Space'],
			['리플레이 한 봉 진행', '→'],
			['닫기 또는 취소', 'Esc'],
		];
		openAppDialog('shortcut-help', '단축키 도움말',
			el('div', { class: 'command-list' }, ...rows.map(([label, key]) =>
				el('div', { class: 'command-row' }, label, el('kbd', { text: key })))));
	}

	// 주기 입력도 명령 검색과 같은 선택 창을 쓰되, 지원하지 않는 값은 자동으로 반올림하지 않는다.
	function openCommands(pane, initial = null) {
		const periods = initial !== null;
		const title = periods ? '주기 변경' : '명령 검색';
		const input = el('input', {
			type: 'text', autocomplete: 'off', role: 'combobox', 'aria-label': title,
			'aria-controls': 'command-list', 'aria-expanded': 'true', 'aria-autocomplete': 'list',
			placeholder: periods ? '10분, 3h, 1일, 1주, 1M' : '설정, 지표, 드로잉 이름으로 검색',
		});
		input.value = initial ?? '';
		const list = el('div', { id: 'command-list', class: 'command-list', role: 'listbox', 'aria-label': title });
		const hint = el('div', { class: 'command-hint', role: 'status' });
		const dialog = openAppDialog(periods ? 'interval-dialog' : 'command-dialog', title, input, list, hint);
		const choices = periods ? INTERVALS.map(([id, label]) =>
			[id === '1M' ? '1개월' : /^1[dw]$/.test(id) ? '1' + label : label, id, () => pane.setInterval(id)]) : chartCommands(pane);
		let selected = -1, matches = [];
		function select(index) {
			list.children[selected]?.setAttribute('aria-selected', 'false');
			selected = index;
			const row = list.children[index];
			if (!row) return input.removeAttribute('aria-activedescendant');
			row.setAttribute('aria-selected', 'true');
			input.setAttribute('aria-activedescendant', row.id);
			row.scrollIntoView({ block: 'nearest' });
		}
		function run(index) {
			if (!matches[index]) return;
			dialog.close();
			matches[index][2]();
		}
		function render() {
			const query = input.value.trim();
			const compact = s => s.replace(/\s+/g, '').toLowerCase();
			const id = periods && parseInterval(query);
			const candidate = periods && !id && pane.customIntervalFor?.(query);
			matches = choices.filter(([label, key]) => !query || (periods ? key === id : compact(label + ' ' + key).includes(compact(query))));
			if (candidate) matches.push([candidate.label + ' 저장 후 적용', candidate.id, () => pane.setInterval(candidate.id)]);
			list.replaceChildren(...matches.map(([label, key], i) =>
				el('div', { id: 'command-' + i, class: 'command-row', role: 'option', 'aria-selected': 'false', onclick: () => run(i) },
					label, el('kbd', { text: key }))));
			select(matches.length ? 0 : -1);
			hint.textContent = periods
				? (matches.length ? '숫자는 분 단위입니다. 1~240분 또는 1~23시간을 입력하고 Enter로 적용하세요.' : '지원하지 않는 주기입니다. 1~240분 또는 1~23시간의 정수를 입력하세요.')
				: (matches.length ? '↑ ↓ 선택　 Enter 실행　 Esc 닫기' : '일치하는 명령이 없습니다.');
		}
		input.addEventListener('input', render);
		input.addEventListener('keydown', event => {
			if (event.isComposing || event.keyCode === 229 || !matches.length) return;
			if (event.key === 'Enter') {
				event.preventDefault();
				if (!event.repeat) run(selected);
			}
			else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
				event.preventDefault();
				select((selected + (event.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length);
			}
		});
		input.focus();
		render();
	}

	function moveChart(pane, key, zoom) {
		pane.claimRangeSync?.();
		const scale = pane.chart.timeScale();
		const range = scale.getVisibleLogicalRange();
		if (!range) return;
		const { from, to } = range;
		if (!zoom) {
			const step = key === 'ArrowLeft' ? -1 : 1;
			scale.setVisibleLogicalRange({ from: from + step, to: to + step });
			return;
		}
		const center = (from + to) / 2;
		const half = Math.max(1, (to - from) / 2 * (key === 'ArrowUp' ? 0.8 : 1.25));
		scale.setVisibleLogicalRange({ from: center - half, to: center + half });
	}

	function shortcutLetter(event) {
		// 라틴 문자는 실제 자판 배열을 따르고 한글 입력 상태에서만큼은 물리 키도 인식한다.
		if (!/^[a-z]$/i.test(event.key) && /^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
		return event.key.toLowerCase();
	}

	const isLayoutSave = event => event.ctrlKey && !event.altKey && !event.shiftKey && shortcutLetter(event) === 's';

	// 대화상자가 키 이벤트의 전파를 멈추기 전에 브라우저 저장만 막는다.
	document.addEventListener('keydown', event => {
		if (isLayoutSave(event)) event.preventDefault();
	}, true);

	document.addEventListener('keydown', (event) => {
		if (event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open], .lab-backdrop')) return;
		const typing = event.target instanceof HTMLElement && (event.target.matches('input, textarea, select') || event.target.isContentEditable);
		if (event.key === 'Escape') {
			const picking = panes.find(pane => pane.picking);
			if (picking) picking.endReplay(true);
			else if (!popover.hidden) closePopover();
			else if (activeTool) setTool(null);
			else if (dataWindow.close()) return;
			else {
				panes.forEach((pane) => {
					pane.layer.cancel();
					if (pane.layer.selectedId) pane.layer.select(null);
				});
			}
			return;
		}
		if (typing || !popover.hidden || (event.defaultPrevented && !isLayoutSave(event))) return;
		const pane = activePane();
		const ctrl = event.ctrlKey || event.metaKey;
		const plain = !ctrl && !event.altKey && !event.shiftKey;
		const key = shortcutLetter(event);
		if (pane && ctrl && !event.altKey && !event.shiftKey && key === 'k') {
			event.preventDefault();
			if (!event.repeat) openCommands(pane);
			return;
		}
		if (pane?.replay && !pane.replay.setup && plain && (event.code === 'Space' || event.key === ' ' || event.key === 'ArrowRight')) {
			event.preventDefault();
			if (event.key === 'ArrowRight') pane.stepReplay();
			else if (!event.repeat) pane.playReplay(pane.replay.timer === 0);
			return;
		}
		if (isLayoutSave(event)) {
			if (!event.repeat) saveCurrentLayout();
			return;
		}
		if (pane && !event.altKey) {
			if (!ctrl && event.key === '?') {
				event.preventDefault();
				if (!event.repeat) openShortcutHelp(pane);
				return;
			}
			if (plain && /^\d$/.test(event.key)) {
				event.preventDefault();
				if (!event.repeat) openCommands(pane, event.key);
				return;
			}
			if (!event.shiftKey && (ctrl ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']).includes(event.key)) {
				event.preventDefault();
				moveChart(pane, event.key, ctrl);
				return;
			}
		}
		if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
			if (key === 'c') {
				const owner = panes.find(candidate => candidate.layer.selectedId);
				const drawing = owner?.layer.selected();
				if (drawing) {
					event.preventDefault();
					copyDrawing(owner, drawing);
				}
				return;
			}
			if (key === 'v' && pane && drawingClipboard) {
				event.preventDefault();
				closePopover();
				pasteDrawing(pane);
				return;
			}
		}
		if (event.key === 'Enter' && panes.some(pane => pane.layer.finish())) {
			event.preventDefault();
			return;
		}
		// 차트 화면에서 글자를 치면 그 글자로 종목 검색을 시작한다.
		if (!ctrl && !event.altKey && (event.key === '/' || /^[a-z]$/i.test(event.key))) {
			event.preventDefault();
			openSearch(event.key === '/' ? '' : event.key);
			return;
		}
		if (event.key === 'Delete' || event.key === 'Backspace') {
			if (removeSelectedDrawing()) event.preventDefault();
		}
		else if ((event.ctrlKey || event.metaKey) && key === 'z') {
			event.preventDefault();
			if (event.shiftKey) travel(history.future, history.past);
			else travel(history.past, history.future);
		}
		else if ((event.ctrlKey || event.metaKey) && key === 'y') {
			event.preventDefault();
			travel(history.future, history.past);
		}
		else if (pane && event.altKey && !ctrl && !event.shiftKey) {
			const command = chartCommands(pane).find(([, shortcut]) => shortcut === 'Alt+' + key.toUpperCase());
			if (!command) return;
			event.preventDefault();
			if (event.repeat) return;
			closePopover();
			command[2]();
		}
	});

	// 휴대폰의 뒤로 가기: 열린 창을 하나씩 닫는다. 닫을 것이 없으면 false(앱이 뒤로 간다).
	window.chartdeskBack = () => {
		const dialog = document.querySelector('.app-dialog[open]');
		if (dialog) {
			dialog.close();
			return true;
		}
		if (window.ChartDeskLab?.close()) return true;
		if (!popover.hidden) {
			closePopover();
			return true;
		}
		if (dataWindow.close()) return true;
		const busy = panes.find(pane => pane.picking || pane.replay);
		if (busy) {
			busy.endReplay(true);
			return true;
		}
		const ai = $('ai-panel');
		if (!ai.hidden) {
			ai.querySelector('.ai-head .icon-btn[title="닫기"]')?.click();
			return true;
		}
		return false;
	};

	// ---------- AI 창이 쓰는 창구 ----------

	window.ChartDeskApp = {
		el,
		icon,
		toast,
		formatPrice,
		formatPercent,
		formatVolume,
		tzOffset: TZ_OFFSET,
		INTERVALS,
		INTERVAL_SECONDS,
		intervalLabel,
		symbolTitle,
		symbolInfo,
		logo,
		loadBars,
		quote: id => ticker.prices.get(id) ?? null,
		watchlist: () => [...currentWatchlist().symbols],
		indicators: () => (activePane()?.cfg.indicators ?? []).map(item => ({ type: item.type, params: { ...item.params } })),
		closePopover,
		/** 백테스트·스크리너가 쓰는 지금 차트. */
		pane() {
			const pane = activePane();
			if (!pane) return null;
			return {
				paneKey: pane.paneKey,
				symbol: pane.cfg.symbol,
				interval: pane.cfg.interval,
				bars: pane.bars,
				precision: pane.quotePrecision,
				noPaging: PROV.resolve(pane.cfg.symbol).provider.noPaging === true,
				replaying: pane.replay !== null,
				showTrades: markers => pane.showTrades(markers),
				clearTrades: () => pane.clearTrades(),
				prependBars: bars => pane.prependBars(bars),
				scrollToTime: time => pane.scrollToTime(time),
			};
		},
		/** 지금 차트의 종목(과 주기)을 바꾼다. */
		show(symbol, interval) {
			const pane = activePane();
			if (!pane) return;
			setSymbol(pane, symbol);
			if (interval) pane.setInterval(interval);
		},
		onChange: listener => changeListeners.push(listener),
		/** 지금 보고 있는 차트의 종목, 봉, 지표 값, 사용자가 그은 수평선. */
		snapshot() {
			const pane = activePane();
			if (!pane) return null;
			const id = pane.cfg.symbol;
			return {
				id,
				info: symbolInfo(id),
				title: symbolTitle(id),
				interval: pane.cfg.interval,
				intervalLabel: `${ intervalLabel(pane.cfg.interval) }봉`,
				bars: pane.bars,
				precision: pane.quotePrecision,
				quote: ticker.prices.get(id) ?? null,
				extended: state.extended && pane.hasSessions(),
				indicators: pane.inds.filter(ind => !ind.cfg.hidden).map(ind => ({
					name: ind.row.querySelector('.ind-name').textContent,
					notes: ind.out?.$draw?.lines ?? [],
					values: ind.def.plots.map((plot) => {
						const series = ind.out?.[plot.k] ?? [];
						const value = series[series.length - 1];
						return `${ plot.label } ${ Number.isFinite(value) ? pane.formatValue(ind.def, value, pane.quotePrecision) : '없음' }`;
					}),
				})),
				lines: drawingsFor(id).filter(drawingVisible).filter(drawing => drawing.type === 'hline' || drawing.type === 'hray').map(drawing => drawing.points[0].p),
				daily: () => loadBars(id, '1d'),
			};
		},
	};

	function alertSnapshot() {
		if (savingFrozen) return null;
		const alerts = [];
		for (const alert of state.alerts) {
			if (!alert.active || alertExpired(alert)) continue;
			if (alert.kind !== 'drawing') alerts.push(alert);
			else {
				const drawing = findDrawing(alert.symbol, alert.drawingId);
				if (!drawing || !drawingVisible(drawing)) continue;
				alerts.push({ ...alert, previousPrice: previousPrices.get(alert),
					drawing: { type: drawing.type, points: drawing.points.slice(0, 2), style: { extend: drawing.style?.extend, direction: drawing.style?.direction } } });
			}
		}
		return { alerts, tzOffset: TZ_OFFSET, extended: state.extended, remote: notifyEnabled };
	}

	function receiveServerAlerts({ events, checked }) {
		if (savingFrozen) return false;
		let changed = false;
		for (const item of [...events, ...checked]) {
			if (item.body && recordAlert(item)) changed = true;
			const alert = state.alerts.find(a => a.id === item.id && a.createdAt === item.createdAt);
			if (!alert || alert.paused || alert.unavailable) continue;
			if (Number.isFinite(item.bar) && (alert.checked == null || item.bar + TZ_OFFSET > alert.checked)) {
				alert.checked = item.bar + TZ_OFFSET;
				changed = true;
			}
			if (item.body && item.at > (alert.triggeredAt ?? 0)) {
				alert.triggeredAt = item.at;
				if (!alert.repeat) alert.active = false;
				changed = true;
			}
		}
		if (changed || events.length) {
			// 저장 공간을 확보한 뒤 같은 기록이 다시 와도 저장을 재시도한다.
			const saved = flushSave();
			if (saved) onSave?.();
			renderAlerts();
			ticker.sync();
			panes.forEach(pane => pane.syncPriceLines());
			return saved;
		}
		return true;
	}

	function connectAlerts() {
		if (window.chartdeskApp?.platform === 'android' || window.ChartDeskNative) return;
		let offline = false;
		try {
			alertSync = window.ChartDeskAlertSync({
				snapshot: alertSnapshot, receive: receiveServerAlerts,
				status(connected, failed) {
					if (!connected && !offline && state.alerts.length) toast('알림 서버에 연결하지 못했습니다. 차트 화면을 열어 두세요.');
					offline = !connected;
					if (failed) toast('일부 메시지를 전송하지 못했습니다. 알림 설정을 확인하세요.');
				},
			});
			alertSync.sync();
		}
		catch {
			toast('백그라운드 알림을 시작하지 못했습니다. 차트 화면에서만 확인합니다.');
		}
	}

	// 레지스트리 교체 후 현재 메모리에서 지표만 갱신한다. 칸을 다시 만들면 리플레이도 끝난다.
	window.addEventListener('chartdesk:licenses-changed', ({ detail }) => {
		const { added = [], removed = [], updated = [] } = detail ?? {};
		const changed = new Set([...added, ...removed, ...updated]);
		if (!changed.size) return;
		const { affected, listsChanged } = refreshWorkspaceIndicators(state, changed);
		let alertsUpdated = false;
		for (const [index, alert] of state.alerts.entries()) {
			if (alert.kind !== 'cond') continue;
			const { cond } = alert;
			if (![cond.type, cond.left?.type, cond.right?.type].some(type => changed.has(type))) continue;
			// 조회 중이던 조건은 객체 교체로 무효화하고, 회수 후에는 직접 재개할 때까지 정지한다.
			state.alerts[index] = sanitizeAlert(alert) ?? { ...alert, unavailable: true, active: false, paused: true };
			alertsUpdated = true;
		}
		const staleSettings = popover.classList.contains('indicator-settings') && panes.some(pane => affected.has(pane.cfg));
		const staleEditor = (removed.length || updated.length)
			&& (popover.classList.contains('help') || popover.classList.contains('indicator-alert'));
		if (staleSettings || staleEditor) closePopover();
		for (const pane of panes) {
			if (!affected.has(pane.cfg)) continue;
			pane.buildIndicators();
			if (pane.loadedBarsKey && !pane.replay) pane.ensureIndicatorHistory();
		}
		if (affected.size) onIndicatorListChange?.();
		refreshIndicatorPicker?.();
		if (alertsUpdated) alertsChanged();
		else if (affected.size || listsChanged) save();
	});

	buildTools();
	applyTheme();
	renderWatchlist();
	renderAlerts();
	connectAlerts();
	renderWorkspace();
	refreshTools();
	setInterval(() => {
		expireAlerts();
		refreshPositionLines();
		panes.forEach(pane => pane.tick());
	}, 1000);
	setInterval(checkCondAlerts, 15000);
	setTimeout(checkCondAlerts, 3000);

	// 안드로이드가 타이머 대신 호출한다. 기존 폴링의 알림 종목·간격 제한은 그대로 쓴다.
	window.chartdeskBackgroundTick = () => {
		if (!document.hidden) return;
		for (const [id, poll] of ticker.polls) {
			if (poll.busy) continue;
			try {
				const provider = PROV.byId.get(id);
				if (provider) Promise.resolve(ticker.poll(provider, poll)).catch(() => {});
			}
			catch {
				// 한 공급원이 실패해도 다른 시세와 조건 알림은 확인한다.
			}
		}
		if (!checkingConds) {
			try {
				Promise.resolve(checkCondAlerts()).catch(() => {});
			}
			catch {
				// 앱의 다음 호출에서 다시 확인한다.
			}
		}
	};
})();
