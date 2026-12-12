const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { el, all } = require('./dom-helper.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
const source = read('app.js');
const screen = read('personal/screener.js');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const code = [
	section('\tfunction formatPrice(', '\tfunction cssColors('),
	section('\tconst field =', '\tfunction listen('),
	section('\t// ---------- 주식·코인 스크리너', '\t// ---------- 메시지 알림'),
].join('\n');
const tick = () => new Promise(resolve => setImmediate(resolve));
const find = (box, predicate) => {
	const node = all(box, predicate)[0];
	assert.ok(node, '화면에서 요소를 찾을 수 있어야 한다');
	return node;
};
const named = (box, label) => find(box, node => node.textContent === label);
const okxCard = (box, title) => find(box, n => n.className === 'okx-card' && n.children[0].children[0].textContent.startsWith(title));
const keyForm = card => find(card, n => n.className === 'sync-row screener-keys');
const input = (box, label) => find(box, node => node['aria-label'] === label);
const toggle = (box, label) => find(box, node => node.tag === 'label' && node.children[0].textContent === label).children[1];

function setup({ platform, native, missing, missingAccount, connected = false, tradeConnected = false, liveTrading = false, readAccount = { connected: false }, confirm = () => true } = {}) {
	const calls = [];
	const state = {
		livePositions: 0, lastRun: null,
		okxTrade: { connected: tradeConnected, hint: tradeConnected ? '…7788' : '' }, liveTrading, liveLimits: { maxEntry: 0.35, dailyLoss: 0.1 },
		exposure: 'full', exposures: [
			{ value: 'full', name: '원 전략 그대로', note: '추천은 3.2배 · 백테스트 연 62% · 최대 낙폭 −33%' },
			{ value: 2, name: '2배', note: '자산의 2배 노출' },
			{ value: 1, name: '1배 (레버리지 없음)', note: '자산의 1배 노출' },
		],
		okxRead: { connected: readAccount.connected }, enabled: false, preset: 'balanced', presets: {
			balanced: { name: '추천(주식 40·코인 60)', size: 0.1, max: 8, coin: { size: 0.3, max: 8 }, note: '백테스트(2020-06~2026-12, 매일 평가) 연 62%, 최대 낙폭 −32%. 추천 방식의 서버 안내' },
			pyramid: { name: '수익형(추천+불타기)', size: 0.1, max: 8, coin: { size: 0.3, max: 8, ladder: { n: 1, step: 2, move: false } }, note: '백테스트 연 89%, 최대 낙폭 −41%' },
			steady: { name: '안정형(추천+VIX+하락장 숏)', size: 0.1, max: 8, coin: { size: 0.3, max: 8 }, maxExposure: 4.2,
				vix: { above: 28, mult: 2 }, hedge: { size: 0.2 }, note: '백테스트 연 77%, 최대 낙폭 −33%' },
			attack: { name: '공격형(불타기 사다리+VIX+하락장 숏)', size: 0.1, max: 8, coin: { size: 0.3, max: 8, ladder: { n: 3, step: 1.5, move: true } }, maxExposure: 4.2,
				vix: { above: 28, mult: 2 }, hedge: { size: 0.2 }, note: '백테스트 연 135%, 최대 낙폭 −39%' },
			basic: { name: '기본', size: 0.25, max: 8, note: '기본 방식의 서버 안내' },
			aggressive: { name: '옛 공격(주식 몰빵)', size: 0.5, max: 8, note: '주식만 매일 평가 시 최대 낙폭 -82%. 권하지 않음' },
		},
		strategies: { ibs: { name: 'IBS 눌림' } }, demoTrading: connected, okx: { connected, hint: connected ? '…1234' : '' },
		positions: [{ sym: 'AMD', kind: 'ibs', day: '2026-12-01', entry: 100, held: 2 }],
		coin: { positions: [{ sym: 'BTC', kind: 'ictShort', dir: -1, entry: 200, stop: 220, tp: 140, held: 1 }],
			pending: [{ sym: 'ETH', kind: 'ictLong', entry: 50, stop: 48, cancel: 60, waited: 3 }], lastReport: '저장된 코인 보고서' },
		history: Array.from({ length: 52 }, (_, i) => ({ sym: `종목${ i }`, kind: 'ibs', exitDay: '2026-12-02', entry: 100, exit: i % 2 ? 105 : 98, ret: i % 2 ? 0.05 : -0.02, why: '청산' })),
		lastReport: '저장된 주식 보고서',
	};
	const app = { readAccount, calls, previews: [], state, errors: {}, result: { stocks: { fresh: false, preview: '주식\n미리보기' }, coins: { fresh: false, preview: '코인\n미리보기' } } };
	const ctx = vm.createContext({ el, confirm, setInterval: (fn, ms) => { app.timer = { fn, ms }; return 7; }, clearInterval: id => { app.cleared = id; }, window: { chartdeskApp: platform && { platform }, ChartDeskNative: native },
		fetch: async (url, options) => {
			const route = url.replace('/api/screener/', '');
			const body = options.body && JSON.parse(options.body);
			// 금액 미리보기는 화면을 그릴 때마다 따라붙는 읽기 요청이라 따로 모은다. 기본은 옛 서버처럼 404.
			if (route.startsWith('live/preview')) {
				app.previews.push(route);
				return app.preview ? { status: 200, ok: true, json: async () => app.preview }
					: { status: 404, ok: false, json: async () => { throw new Error('HTML 응답'); } };
			}
			calls.push({ route, options, body });
			if ((missing && route === 'status') || (missingAccount && route === 'account')) return { status: 404, ok: false, json: async () => { throw new Error('HTML 응답'); } };
			if (app.errors[route]) return { status: 400, ok: false, json: async () => ({ error: app.errors[route] }) };
			let result = state;
			switch (route) {
				case 'status': break;
				case 'account': result = options.method === 'DELETE' ? { connected: false } : await app.readAccount; break;
				case 'demo': result = { equity: 12345.67, posMode: 'net_mode' }; break;
				case 'config':
					if ('okx' in body) {
						state.okx = { connected: !!body.okx, hint: body.okx ? '…5678' : '' };
						if (!body.okx) state.demoTrading = false;
					}
					else if ('okxTrade' in body) {
						state.okxTrade = { connected: !!body.okxTrade, hint: body.okxTrade ? '…7788' : '' };
						if (!body.okxTrade) state.liveTrading = false;
					}
					else Object.assign(state, body);
					break;
				case 'live/stop':
					state.liveTrading = false;
					if (body.closeAll) state.livePositions = 0;
					result = { ...state, lines: ['자동매매 중지', body.closeAll ? '포지션 정리' : '포지션 유지'] };
					break;
				case 'run':
					result = await app.result;
					break;
				case 'breaker/reset':
					state.breaker.tripped = false;
					result = { ok: true };
					break;
				default: throw new Error(`없는 경로 ${ route }`);
			}
			return { status: 200, ok: true, json: async () => structuredClone(result) };
		} });
	vm.runInContext(screen, ctx);
	vm.runInContext(code, ctx);
	app.open = vm.runInContext('screenerSection', ctx);
	app.box = app.open();
	return app;
}

test('개인 스크리너는 앱보다 먼저 한 번만 등록하고 판매판은 모듈 없이 초기화한다', () => {
	const scripts = [...read('index.html').matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
	const index = scripts.indexOf('personal/screener.js');
	assert.ok(index >= 0 && index < scripts.indexOf('app.js'));
	assert.equal(scripts.lastIndexOf('personal/screener.js'), index);
	const ctx = vm.createContext({ window: {}, el });
	vm.runInContext(code, ctx);
	assert.equal(vm.runInContext('screenerSection', ctx), undefined);
	assert.equal(vm.runInContext('screenerRequest', ctx), undefined);
});

test('미리보기 중 신호 창을 다시 열면 완료 후에만 현황을 다시 읽는다', async () => {
	const app = setup();
	await tick();
	const result = app.result;
	let finish;
	app.result = new Promise(resolve => { finish = resolve; });
	const pending = named(app.box, '지금 확인(미리보기)').emit('click');
	app.box.isConnected = false;
	const reopened = app.open();
	const requests = () => app.calls.map(call => call.route).filter(route => route === 'status' || route === 'run');
	await tick();
	assert.deepEqual(requests(), ['status', 'run']);
	assert.equal(reopened.hidden, true);
	finish(result);
	await pending;
	await tick();
	assert.deepEqual(requests(), ['status', 'run', 'status']);
	assert.equal(reopened.hidden, false);
	named(reopened, 'BTC · ICT 숏');
});

test('신호 스크리너에 보유·대기와 최근 50건, 지난 보고서를 표시한다', async () => {
	const { box, calls } = setup({ connected: true });
	await tick();
	assert.equal(box.hidden, false);
	for (const title of ['주식 보유(전략 장부) (1)', '코인 보유(전략 장부) (1)', '코인 대기 (1)', '최근 기록 (50)', 'AMD · IBS 눌림', 'ETH · ICT 롱',
		'BTC · ICT 숏', '저장된 주식 보고서', '저장된 코인 보고서', '…1234', '모의 계좌 자산 12,345.67 USDT']) named(box, title);
	const records = all(box, n => n.tag === 'li' && n.children[0].textContent.startsWith('종목'));
	assert.equal(records.length, 50);
	assert.equal(records[0].children[0].textContent, '종목51 · IBS 눌림');
	assert.equal(records.at(-1).children[0].textContent, '종목2 · IBS 눌림');
	assert.equal(named(box, '+5.00%').className, 'up');
	assert.equal(named(box, '-2.00%').className, 'down');
	assert.deepEqual(calls.map(c => [c.route, c.options.method]), [['status', 'GET'], ['demo', 'GET']]);
});

test('자동매매 스타일마다 서버의 진입 비율, 자리 수, 최대 노출과 안내를 표시한다', async () => {
	const { box, state } = setup();
	await tick();
	assert.equal(named(box, '자동매매 스타일').tag, 'b');
	const group = input(box, '자동매매 스타일');
	const descriptions = {
		balanced: '주식 진입 10%·최대 8개 / 코인 진입 30%·최대 8개 · 최대 노출 320%',
		pyramid: '주식 진입 10%·최대 8개 / 코인 진입 30%·최대 8개 · 최대 노출 320%',
		steady: '주식 진입 10%·최대 8개 / 코인 진입 30%·최대 8개 · 최대 노출 420%',
		attack: '주식 진입 10%·최대 8개 / 코인 진입 30%·최대 8개 · 최대 노출 420%',
		basic: '진입 25% · 최대 8개 (주식·코인 공용 자리) · 최대 노출 200%',
		aggressive: '진입 50% · 최대 8개 (주식·코인 공용 자리) · 최대 노출 400%',
	};
	const summaries = {
		balanced: '주식 10% · 코인 30% · 연 62% · 최대 낙폭 −32%',
		pyramid: '주식 10% · 코인 30% · 불타기 · 연 89% · 최대 낙폭 −41%',
		steady: '주식 10% · 코인 30% · VIX 확대 · 하락장 숏 · 연 77% · 최대 낙폭 −33%',
		attack: '주식 10% · 코인 30% · VIX 확대 · 하락장 숏 · 불타기 3단 · 연 135% · 최대 낙폭 −39%',
		basic: '진입 25%',
		aggressive: '진입 50% · 최대 낙폭 -82% · 권하지 않음',
	};
	for (const [id, preset] of Object.entries(state.presets)) {
		const label = find(group, n => n.tag === 'label' && n.children[0].value === id);
		assert.equal(label.children[0].checked, id === 'balanced');
		named(label, preset.name);
		const card = find(box, n => n.children.includes(label));
		const details = find(card, n => n.tag === 'details');
		named(details, '자세히');
		named(details, descriptions[id]);
		named(details, preset.note);
		const summary = find(label, n => n.tag === 'small');
		assert.equal(summary.textContent, summaries[id]);
		assert.equal(summary.className === 'down', id === 'aggressive');
	}
	assert.equal(all(box, n => n.textContent.includes('−54%')).length, 0);
	named(box, '코인은 ICT 롱(20종)과 ㄴ자(8종)만 자동매매하고, 과매도·꼬리·ICT 숏은 참고 알림만 보냅니다.');
});

test('노출 배수 세 가지 중 원 전략이 선택되어 있고 1배를 고르면 숫자로 저장한다', async () => {
	const { box, calls, state } = setup();
	await tick();
	const group = input(box, '노출 배수 (레버리지)');
	const radios = all(group, n => n.type === 'radio' && n.name === 'screener-exposure');
	assert.deepEqual(radios.map(r => r.value), ['full', '2', '1']);
	assert.deepEqual(radios.map(r => r.checked), [true, false, false]);
	for (const { name, note } of state.exposures) {
		assert.equal(named(group, name).tag, 'b');
		assert.equal(named(group, note).tag, 'small');
	}
	await radios[2].emit('change');
	const { route, options, body } = calls.at(-1);
	assert.equal(route, 'config');
	assert.equal(options.method, 'POST');
	assert.deepEqual(body, { exposure: 1 });
	assert.deepEqual(radios.map(r => r.checked), [false, false, true]);
});

test('부분 설정 저장, OKX 키 연결·삭제와 모의 자동매매 활성 조건', async () => {
	const { box, calls } = setup();
	await tick();
	const demo = toggle(box, '모의 자동매매'), enabled = toggle(box, '스크리너 켜기');
	assert.equal(demo.disabled, true);
	enabled.checked = true;
	await enabled.emit('change');
	await find(box, n => n.type === 'radio' && n.value === 'aggressive').emit('change');
	assert.ok(find(box, n => n.type === 'radio' && n.value === 'aggressive').checked);
	const fields = ['API 키', '시크릿', '암호 (Passphrase)'].map(label => input(box, `OKX ${ label }`));
	const values = ['api-key', 'api-secret', 'passphrase'];
	fields.forEach((n, i) => { assert.equal(n.type, 'password'); n.value = values[i]; });
	await named(okxCard(box, '모의투자'), '연결').emit('click');
	assert.ok(fields.every(n => n.value === ''));
	assert.ok(keyForm(okxCard(box, '모의투자')).hidden);
	named(box, '…5678');
	assert.equal(demo.disabled, false);
	demo.checked = true;
	await demo.emit('change');
	await named(okxCard(box, '모의투자'), '연결 끊기').emit('click');
	assert.equal(demo.checked, false);
	assert.equal(demo.disabled, true);
	assert.equal(keyForm(okxCard(box, '모의투자')).hidden, false);
	assert.equal(all(box, n => n.textContent.includes('12,345.67')).length, 0);
	assert.ok(calls.every(c => c.options.credentials === 'same-origin'));
	const saves = calls.filter(c => c.route === 'config');
	assert.ok(saves.every(c => c.options.method === 'POST' && c.options.headers['Content-Type'] === 'application/json'));
	assert.deepEqual(saves.map(c => c.body), [{ enabled: true }, { preset: 'aggressive' },
		{ okx: { key: values[0], secret: values[1], passphrase: values[2] } }, { demoTrading: true }, { okx: null }]);
});

test('키 검증 오류를 그대로 표시하고 실패한 설정은 서버 값으로 되돌린다', async () => {
	const { box, errors, calls } = setup();
	await tick();
	errors.config = 'OKX 모의투자 키 확인 실패: 암호가 일치하지 않습니다.';
	input(box, 'OKX 암호 (Passphrase)').value = '재입력할 암호';
	await named(okxCard(box, '모의투자'), '연결').emit('click');
	assert.equal(named(box, errors.config).role, 'status');
	assert.equal(input(box, 'OKX 암호 (Passphrase)').value, '재입력할 암호');
	assert.equal(toggle(box, '모의 자동매매').disabled, true);
	assert.ok(calls.every(c => c.route !== 'demo'));
	const enabled = toggle(box, '스크리너 켜기');
	enabled.checked = true;
	await enabled.emit('change');
	assert.equal(enabled.checked, false);
});

test('지금 확인은 두 시장의 미리보기와 주문 없음 안내를 표시한다', async () => {
	const app = setup();
	await tick();
	const run = named(app.box, '지금 확인(미리보기)');
	await run.emit('click');
	assert.equal(named(app.box, '주식\n미리보기').tag, 'pre');
	named(app.box, '코인 미리보기');
	named(app.box, '저장된 주식 보고서');
	assert.deepEqual(app.calls.map(c => c.route), ['status', 'run']);
	assert.equal(app.calls[1].options.method, 'POST');
	named(app.box, '미리보기(주문 없음)');
	assert.equal(named(app.box, '코인\n미리보기').tag, 'pre');
});

test('주식·코인 보유 줄에 주문 계좌를 표시하고 실계좌 배지를 강조한다', async () => {
	const { box, state } = setup();
	for (const book of [state, state.coin]) {
		const [signal] = book.positions;
		book.positions.push({ ...signal, sym: 'LIVE', demo: { acct: 'live' } }, { ...signal, sym: 'DEMO', demo: { acct: 'demo' } });
	}
	await tick();
	for (const market of ['주식', '코인']) {
		const group = find(box, n => n.tag === 'details' && n.children[0].textContent === market + ' 보유(전략 장부) (3)');
		const rows = all(group, n => n.tag === 'li');
		named(rows[0], '신호만');
		assert.notEqual(named(rows[1], '실계좌').className, named(rows[2], '모의').className);
	}
	named(box, '거래 키 없음 · 실계좌 포지션 0개 · 마지막 확인 아직 없음');
});

test('자동매매를 멈춰도 남은 실계좌 포지션 수와 정리 버튼을 표시한다', async () => {
	let approved = false;
	const { box, state, calls } = setup({ tradeConnected: true, liveTrading: true, confirm: prompt => {
		assert.equal(prompt, '실계좌에 남은 앱 포지션 2개를 시장가로 정리할까요?');
		return approved;
	} });
	state.livePositions = 2;
	state.lastRun = Date.parse('2026-12-10T11:40:00Z');
	await tick();
	const summary = box.children[1];
	assert.match(summary.textContent, /^실계좌 자동매매 켜짐 · 실계좌 포지션 2개 · 마지막 확인 12\D+10\D+20:40$/);
	const stop = named(box, '자동매매 멈춤');
	const close = named(box, '멈추고 실계좌 포지션 정리');
	const row = find(box, n => n.children.includes(close));
	await stop.emit('click');
	assert.match(summary.textContent, /^실계좌 자동매매 꺼짐 · 실계좌 포지션 2개/);
	assert.equal(stop.hidden, true);
	assert.equal(row.hidden, false);
	assert.ok(!close.hidden);
	await close.emit('click');
	assert.deepEqual(calls.map(c => c.body), [undefined, { closeAll: false }]);
	approved = true;
	await close.emit('click');
	assert.equal(calls.at(-1).route, 'live/stop');
	assert.equal(calls.at(-1).options.method, 'POST');
	assert.deepEqual(calls.at(-1).body, { closeAll: true });
	assert.equal(row.hidden, true);
});

test('status가 없으면 읽기 키를 연결하고 계좌 API도 없으면 PC 안내만 보인다', async () => {
	for (const options of [{ platform: 'android' }, { native: {} }, { missingAccount: true }]) {
		const { box, calls } = setup({ ...options, missing: true });
		await tick();
		assert.equal(box.hidden, false);
		assert.deepEqual(calls.map(c => c.route), ['status', 'account']);
		if (options.missingAccount) {
			assert.equal(box.children.length, 1);
			named(box, '신호·자동매매는 스크리너를 지원하는 PC에서 사용할 수 있습니다.');
		}
		else {
			assert.equal(keyForm(box).hidden, false);
			assert.ok(readFields(box).every(n => n.type === 'password' && n.autocomplete === 'off'));
			named(box, '연결');
		}
	}
});

test('status 404에서 실계좌 자산과 포지션을 표시하고 스크리너 설정은 빼 둔다', async () => {
	const positions = [
		{ instId: 'BTC-USDT-SWAP', posSide: 'short', pos: '2', avgPx: '100', markPx: '90', upl: '20', lever: '3' },
		{ instId: 'ETH-USDT-SWAP', pos: '-1', avgPx: '50', upl: '-2', lever: '2' },
	];
	const app = setup({ missing: true, readAccount: { connected: true, equity: 1000, available: 800, positions } });
	await tick();
	const card = okxCard(app.box, '실계좌 현황 (읽기 전용)');
	named(card, '자산 1,000 USDT · 주문 가능 800 USDT');
	for (const [prefix, css, pnl, leverage] of [
		['BTC-USDT-SWAP · 숏 · 평단 100 → 현재가 90 · ', 'up', '손익 20 USDT', ' · 3배'],
		['ETH-USDT-SWAP · 숏 · 평단 50 · ', 'down', '손익 -2 USDT', ' · 2배'],
	]) {
		const row = named(card, prefix);
		assert.equal(named(row, pnl).className, css);
		assert.equal(row.children.at(-1), leverage);
	}
	assert.equal(all(app.box, n => n.textContent === '스크리너 켜기').length, 0);
	app.readAccount = { ...balance, positions: [] };
	await named(card, '새로고침').emit('click');
	named(card, '보유 포지션 없음');
	assert.equal(named(card, '연결 끊기').hidden, false);
});

const readFields = box => ['API 키', '시크릿', '암호 (Passphrase)'].map(label => input(box, `실계좌 ${ label }`));
const balance = { connected: true, uidTail: '7766', equity: 1000, available: 987.654, ipBound: false, positions: [] };

test('실계좌 미연결 카드는 입력 세 칸을 표시하고 빈 값과 권한 오류를 안내한다', async () => {
	const { box, calls, errors } = setup();
	await tick();
	named(box, '실계좌 · 읽기 전용 (알림에 금액 표시용)');
	named(okxCard(box, '실계좌'), '미연결');
	const fields = readFields(box);
	const connect = named(okxCard(box, '실계좌'), '연결');
	const form = find(box, n => n.children?.includes(connect));
	assert.equal(form.hidden, false);
	assert.ok(fields.every(n => all(form, child => child === n).length && n.autocomplete === 'off'));
	assert.deepEqual(fields.map(n => n.type), ['text', 'password', 'password']);
	assert.equal(named(okxCard(box, '실계좌'), '연결 끊기').hidden, true);
	await connect.emit('click');
	named(box, '세 칸을 모두 넣으세요');
	assert.equal(calls.filter(c => c.route === 'account').length, 0);
	const values = [' key ', ' secret ', ' passphrase '];
	fields.forEach((n, i) => { n.value = values[i]; });
	errors.account = 'OKX 키 확인 실패: 이 키의 권한이 읽기 전용이어야 합니다.';
	const pending = connect.emit('click');
	named(box, 'OKX에 권한 확인 중…');
	assert.equal(connect.disabled, true);
	await pending;
	const call = calls.at(-1);
	assert.equal(call.route, 'account');
	assert.equal(call.options.method, 'POST');
	assert.deepEqual(call.body, { key: 'key', secret: 'secret', passphrase: 'passphrase' });
	named(box, errors.account);
	assert.equal(connect.disabled, false);
	assert.deepEqual(fields.map(n => n.value), values);
});

test('실계좌 연결 후 잔고를 표시하고 입력값을 지우며 확인하면 연결을 끊는다', async () => {
	let approved = false;
	const app = setup({ confirm: prompt => {
		assert.equal(prompt, '실계좌 읽기 키를 지울까요?');
		return approved;
	} });
	await tick();
	app.readAccount = balance;
	const fields = readFields(app.box);
	fields.forEach(n => { n.value = 'test'; });
	await named(okxCard(app.box, '실계좌'), '연결').emit('click');
	named(app.box, 'UID …7766 · 총 1,000 USDT · 주문 가능 987.65 USDT');
	named(app.box, 'IP 제한 없음 (권장: OKX에서 이 PC 공인 IP 등록)');
	named(app.box, '열린 포지션 없음');
	assert.ok(fields.every(n => n.value === ''));
	assert.equal(keyForm(okxCard(app.box, '실계좌')).hidden, true);
	const disconnect = named(okxCard(app.box, '실계좌'), '연결 끊기');
	assert.equal(disconnect.hidden, false);
	await disconnect.emit('click');
	assert.equal(app.calls.at(-1).options.method, 'POST');
	approved = true;
	await disconnect.emit('click');
	assert.equal(app.calls.at(-1).route, 'account');
	assert.equal(app.calls.at(-1).options.method, 'DELETE');
	assert.equal(app.calls.at(-1).options.body, undefined);
	named(okxCard(app.box, '실계좌'), '미연결');
	assert.equal(disconnect.hidden, true);
});

test('설정을 열면 실계좌 포지션 또는 조회 오류를 표시한다', async () => {
	const positions = [{ instId: 'BTC-USDT-SWAP', pos: '2', avgPx: '95000', upl: '8', lever: '3' }];
	for (const [readAccount, line] of [
		[{ ...balance, positions }, 'BTC-USDT-SWAP · 2계약 · 평단 95000 · 미실현 8 USDT · 3배'],
		[{ connected: true, error: '조회 실패' }, '지금 못 읽음: 조회 실패'],
	]) {
		const { box, calls } = setup({ readAccount });
		await tick();
		assert.equal(calls.at(-1).options.method, 'GET');
		assert.equal(calls.at(-1).route, 'account');
		named(box, line);
		assert.equal(named(okxCard(box, '실계좌'), '연결 끊기').hidden, false);
	}
});

test('연결을 끊은 뒤에 도착한 계좌 조회 결과는 표시하지 않는다', async () => {
	const app = setup({ readAccount: balance });
	let finish;
	app.readAccount = new Promise(resolve => { finish = resolve; });
	await tick();
	await named(okxCard(app.box, '실계좌'), '연결 끊기').emit('click');
	finish(balance);
	await tick();
	named(okxCard(app.box, '실계좌'), '미연결');
	assert.equal(named(okxCard(app.box, '실계좌'), '연결 끊기').hidden, true);
	assert.equal(all(app.box, n => n.textContent.includes('UID …7766')).length, 0);
});

test('실계좌 거래 키 세 칸을 검증하고 연결 후 입력값을 지운다', async () => {
	const { box, calls } = setup();
	await tick();
	const card = okxCard(box, '실계좌 자동매매');
	const fields = ['API 키', '시크릿', '암호 (Passphrase)'].map(label => input(card, `실계좌 거래 ${ label }`));
	const connect = named(card, '연결');
	const live = toggle(card, '실계좌 자동매매');
	assert.equal(live.disabled, true);
	const values = [' key ', 'secret', '   '];
	fields.forEach((field, i) => { field.value = values[i]; });
	await connect.emit('click');
	named(box, '실계좌 거래 키 세 칸을 모두 넣으세요.');
	assert.deepEqual(calls.map(c => c.route), ['status']);
	fields[2].value = 'pass';
	await connect.emit('click');
	assert.equal(calls.at(-1).route, 'config');
	assert.deepEqual(calls.at(-1).body, { okxTrade: { key: 'key', secret: 'secret', passphrase: 'pass' } });
	assert.ok(fields.every(field => field.value === ''));
	assert.equal(keyForm(card).hidden, true);
	assert.equal(live.disabled, false);
	named(card, '…7788');
});

test('실계좌 자동매매는 한도 확인 후 켜고 확인 없이 끈다', async () => {
	let approved = false;
	const prompts = [];
	const { box, calls } = setup({ tradeConnected: true, confirm: prompt => { prompts.push(prompt); return approved; } });
	await tick();
	named(okxCard(box, '실계좌 자동매매'), '켜면 새 신호부터 모의 대신 실계좌로, 자동매매 스타일의 비중 그대로 주문합니다. 안전장치: 1회 최대 자산의 35%, 하루 확정 손실이 자산의 10%면 그날 새 진입을 멈춥니다.');
	const live = toggle(box, '실계좌 자동매매');
	live.checked = true;
	await live.emit('change');
	assert.equal(live.checked, false);
	assert.deepEqual(calls.map(c => c.route), ['status']);
	approved = true;
	live.checked = true;
	await live.emit('change');
	assert.equal(live.checked, true);
	live.checked = false;
	await live.emit('change');
	const prompt = 'OKX 실계좌로 실제 주문을 넣습니다.\n자동매매 스타일 비중 그대로 주문하고, 1회 최대 자산의 35%, 하루 확정 손실이 자산의 10%면 그날 새 진입을 멈춥니다.\n켤까요?';
	assert.deepEqual(prompts, [prompt, prompt]);
	assert.deepEqual(calls.filter(c => c.route === 'config').map(c => c.body), [{ liveTrading: true }, { liveTrading: false }]);
});

test('실계좌 거래 키 연결 끊기는 확인 후 키를 지우고 자동매매를 끈다', async () => {
	let approved = false;
	const { box, calls } = setup({ tradeConnected: true, liveTrading: true, confirm: () => approved });
	await tick();
	const card = okxCard(box, '실계좌 자동매매');
	const disconnect = named(card, '연결 끊기');
	await disconnect.emit('click');
	assert.deepEqual(calls.map(c => c.route), ['status']);
	approved = true;
	await disconnect.emit('click');
	assert.equal(calls.at(-1).route, 'config');
	assert.deepEqual(calls.at(-1).body, { okxTrade: null });
	assert.equal(keyForm(card).hidden, false);
	assert.equal(toggle(card, '실계좌 자동매매').checked, false);
	assert.equal(toggle(card, '실계좌 자동매매').disabled, true);
});

test('실계좌 멈춤과 포지션 정리는 선택한 주문 결과를 줄마다 표시한다', async () => {
	for (const closeAll of [false, true]) {
		let approved = false;
		const { box, calls } = setup({ tradeConnected: true, liveTrading: true, confirm: () => approved });
		await tick();
		const card = okxCard(box, '실계좌 자동매매');
		const stop = named(card, closeAll ? '멈추고 실계좌 포지션 정리' : '자동매매 멈춤');
		const row = find(card, n => n.children.includes(stop));
		assert.equal(row.hidden, false);
		if (closeAll) {
			await stop.emit('click');
			assert.deepEqual(calls.map(c => c.route), ['status']);
			approved = true;
		}
		await stop.emit('click');
		const call = calls.at(-1);
		assert.equal(call.route, 'live/stop');
		assert.equal(call.options.method, 'POST');
		assert.deepEqual(call.body, { closeAll });
		assert.equal(named(box, '자동매매 중지\n' + (closeAll ? '포지션 정리' : '포지션 유지')).role, 'status');
		assert.equal(toggle(card, '실계좌 자동매매').checked, false);
		assert.equal(row.hidden, true);
	}
});

test('실계좌를 켤 때 금액 미리보기를 확인 창과 노출 배수 아래에 보여 준다', async () => {
	const prompts = [];
	const app = setup({ tradeConnected: true, confirm: prompt => { prompts.push(prompt); return false; } });
	app.preview = { equity: 1000, exposure: 'full', preset: 'balanced', stock: { perEntry: 100, lever: 3, slots: 8 }, coin: null, tooSmall: [{ sym: 'BTC', minUsdt: 500 }] };
	await tick();
	const live = toggle(app.box, '실계좌 자동매매');
	live.checked = true;
	await live.emit('change');
	assert.equal(app.previews.at(-1), 'live/preview?exposure=full&preset=balanced');
	assert.match(prompts[0], /자산 약 1,?000(\.00)? USDT · 주식 1회 약 100(\.00)? USDT\(최대 8칸\) · 최소 수량 때문에 못 사는 종목: BTC\n켤까요\?$/);
	assert.ok(!/코인 1회/.test(prompts[0]));
	const hint = find(app.box, n => n.textContent === prompts[0].split('\n').at(-2));
	assert.equal(hint.hidden, false);
});

test('낙폭 차단 경고와 신호 처리 내역을 표시하고, 필드가 없으면 숨긴다', async () => {
	const old = setup();
	await tick();
	assert.equal(named(old.box, '낙폭 한도에 닿아 새 진입을 멈췄습니다').textContent.length > 0, true);
	assert.equal(find(old.box, n => n.role === 'alert').hidden, true);
	assert.throws(() => named(old.box, '신호 처리 내역'));

	const app = setup({ confirm: () => true });
	app.state.breaker = { limit: 0.25, peak: 1000, equity: 700, drawdown: 0.3, warned: true, tripped: true, trippedAt: 1 };
	app.state.journal = [{ time: Date.parse('2026-12-10T01:00:00Z'), market: 'coin', sym: 'BTC', strategy: 'ibs', action: 'entry', result: 'skipped', reason: '자리 없음', acct: 'live' }];
	await tick();
	find(app.box, n => /^자산 700(\.00)? USDT · 고점 대비 −30% \(한도 −25%\)$/.test(n.textContent));
	const alert = find(app.box, n => n.role === 'alert');
	assert.equal(alert.hidden, false);
	const row = find(app.box, n => n.tag === 'li' && /BTC/.test(n.textContent));
	assert.match(row.textContent, /BTC · IBS 눌림 · 진입 · 건너뜀 · 자리 없음 · 실계좌$/);
	await named(alert, '다시 시작').emit('click');
	assert.equal(app.calls.some(c => c.route === 'breaker/reset' && c.options.method === 'POST'), true);
	assert.equal(alert.hidden, true);

	const empty = setup();
	empty.state.journal = [];
	await tick();
	named(empty.box, '아직 기록 없음');
});

test('현황에 상태 줄·성과·보유 표·내역 5줄·주간 보고를 표시하고, 필드가 없으면 그 줄만 숨긴다', async () => {
	const old = setup();
	await tick();
	for (const text of ['보유 없음', '주간 보고 보기', '설정 완료']) assert.equal(all(old.box, n => n.textContent.includes(text)).length, 0);
	assert.equal(all(old.box, n => n.tag === 'table' || n.className === 'screener-perf' || n.className === 'screener-checklist').length, 0);
	assert.equal(find(old.box, n => n.className === 'screener-settings').open, true);

	const app = setup({ tradeConnected: true, liveTrading: true });
	Object.assign(app.state, {
		enabled: true, lastTick: Date.now() - 60500, nextStock: Date.parse('2026-12-11T21:05:00Z'), nextCoinBar: Date.parse('2026-12-11T04:00:00Z'),
		holdings: [
			{ sym: 'PLTR', market: 'stock', strategy: 'ibs', acct: 'live', entry: 180, mark: 184.5, pnlPct: 2.5, upl: 1.2, stop: 171, tp: 200, since: Date.now() - 3 * 86400000 - 5000 },
			{ sym: 'BTC', market: 'coin', strategy: 'ictLong', acct: 'demo', entry: 90000, mark: 89000, pnlPct: -1.11, upl: -3.4, stop: null },
		],
		perf: { today: 1.5, week: -3.25, total: null, trades: 20, winRate: 0.55, dailyLossLeft: 27.4 },
		journal: Array.from({ length: 7 }, (_, i) => ({ time: 1, sym: `J${ i }`, strategy: 'ibs', action: 'entry', result: 'ordered' })),
		weeklyText: '지난 7일 확정 +3 USDT', checks: { telegram: true, tradeKey: true, screener: true, live: true },
	});
	await tick();
	const view = find(app.box, n => n.className === 'screener-overview');
	assert.match(view.children[0].textContent, /^마지막 확인 \d\d:\d\d \(1분 전\) · 다음 주식 06:05 · 다음 코인 봉 13:00$/);
	assert.equal(all(view, n => n.role === 'alert' && !n.hidden).length, 0);
	const perf = find(view, n => n.className === 'screener-perf');
	assert.deepEqual(perf.children.map(n => [n.textContent, n.className ?? '']), [['오늘 +1.50 USDT', 'up'], ['7일 -3.25 USDT', 'down'],
		['승률 55% (20건)', ''], ['하루 손실 한도까지 27.40 USDT', '']]);
	named(view, '보유 (2)');
	const rows = all(view, n => n.tag === 'tr').slice(1).map(row => all(row, n => n.textContent).map(n => [n.textContent, n.className ?? '']));
	assert.deepEqual(rows[0], [['PLTR', ''], ['IBS 눌림', ''], ['180 → 184.50 ', ''], ['(+2.50%)', 'up'], ['+1.20', 'up'], ['171', ''], ['200', ''], ['3일', ''], ['실계좌', 'connection-state connected']]);
	assert.deepEqual(rows[1].slice(3), [['(-1.11%)', 'down'], ['-3.40', 'down'], ['–', ''], ['–', ''], ['–', ''], ['모의', 'connection-state']]);
	assert.equal(all(app.box, n => /보유\(전략 장부\)/.test(n.textContent)).length, 0);
	const lists = all(view, n => n.tag === 'ul');
	assert.deepEqual(lists.map(n => n.children.length), [5, 2]);
	named(view, '전체 보기 (7)');
	assert.equal(find(view, n => n.tag === 'pre').textContent, '지난 7일 확정 +3 USDT');
	const list = find(app.box, n => n.className === 'screener-checklist');
	assert.equal(list.open, false);
	assert.equal(list.children[0].textContent, '처음 설정 완료 (5/5)');
	assert.equal(find(app.box, n => n.className === 'screener-settings').open, false);
	assert.equal(find(okxCard(app.box, '실계좌 · 읽기 전용'), n => n.tag === 'details').open, false);

	const stale = setup();
	Object.assign(stale.state, { enabled: true, lastTick: Date.now() - 7 * 60000, holdings: [], perf: { today: null, week: null, total: null, trades: 0, winRate: null, dailyLossLeft: null } });
	await tick();
	assert.equal(find(stale.box, n => n.role === 'alert' && /멈춰/.test(n.textContent)).textContent, '7분째 확인이 멈춰 있습니다. 앱이 켜져 있는지 확인하세요.');
	named(stale.box, '보유 없음');
	assert.equal(all(stale.box, n => n.className === 'screener-perf').length, 0);
	assert.equal(find(okxCard(stale.box, '실계좌 · 읽기 전용'), n => n.tag === 'details').open, true);
});

test('처음 설정 체크리스트는 남은 단계를 펼쳐 보이고, 알림이 없으면 실계좌 확인 창에서 경고한다', async () => {
	const prompts = [];
	const app = setup({ tradeConnected: true, confirm: prompt => { prompts.push(prompt); return false; } });
	app.state.checks = { telegram: false, tradeKey: true, screener: false, live: false };
	await tick();
	const list = find(app.box, n => n.className === 'screener-checklist');
	assert.equal(list.open, true);
	assert.equal(list.children[0].textContent, '처음 설정 2/5');
	assert.deepEqual(all(list, n => n.tag === 'li').map(n => n.textContent), ['1. 텔레그램 연결 — 아직', '2. 거래 키 — 완료',
		'3. 자동매매 스타일·배수 — 완료', '4. 스크리너 켜기 — 아직', '5. 실계좌 켜기 — 아직']);
	assert.equal(find(app.box, n => n.className === 'screener-settings').open, true);
	const live = toggle(app.box, '실계좌 자동매매');
	live.checked = true;
	await live.emit('change');
	assert.match(prompts[0], /\n⚠ 알림이 연결돼 있지 않아 체결·경고를 못 받습니다\.\n켤까요\?$/);
});

test('PC 꺼짐 알림 주소는 https만 저장하고 비우면 지운다', async () => {
	const app = setup();
	app.state.healthcheckUrl = 'https://hc-ping.com/old';
	await tick();
	const ping = input(app.box, 'PC 꺼짐 알림 주소');
	assert.equal(ping.value, 'https://hc-ping.com/old');
	const save = named(find(app.box, n => n.children?.includes(ping)), '저장');
	ping.value = 'http://hc-ping.com/abc';
	await save.emit('click');
	named(app.box, 'PC 꺼짐 알림 주소는 https:// 로 시작해야 합니다.');
	assert.deepEqual(app.calls.map(c => c.route), ['status']);
	ping.value = ' https://hc-ping.com/abc ';
	await save.emit('click');
	assert.deepEqual(app.calls.at(-1).body, { healthcheckUrl: 'https://hc-ping.com/abc' });
	assert.equal(ping.value, 'https://hc-ping.com/abc');
	ping.value = '';
	await save.emit('click');
	assert.deepEqual(app.calls.at(-1).body, { healthcheckUrl: null });
});

test('창이 열려 있는 동안 60초마다 현황을 다시 읽고, 닫히면 멈춘다', async () => {
	const app = setup();
	Object.assign(app.state, { holdings: [], journal: Array.from({ length: 6 }, (_, i) => ({ time: 1, sym: `J${ i }`, strategy: 'ibs', action: 'entry', result: 'ordered' })), weeklyText: '주간' });
	await tick();
	assert.equal(app.timer.ms, 60000);
	named(app.box, '보유 없음');
	const fold = () => find(app.box, n => n.className === 'screener-journal-all');
	fold().open = true;
	const ping = input(app.box, 'PC 꺼짐 알림 주소');
	ping.value = '입력 중';
	app.state.holdings = [{ sym: 'NEW', strategy: 'ibs', acct: 'live', entry: 1, mark: 1, since: '2026-12-01' }];
	app.timer.fn();
	await tick();
	assert.equal(app.calls.filter(c => c.route === 'status').length, 2);
	named(app.box, '보유 (1)');
	assert.match(find(app.box, n => n.tag === 'td' && /^\d+일$/.test(n.textContent)).textContent, /^\d+일$/);
	assert.equal(fold().open, true);
	assert.ok(!find(app.box, n => n.className === 'screener-report' && n.tag === 'details').open);
	assert.equal(ping.value, '입력 중');
	app.box.isConnected = false;
	app.timer.fn();
	await tick();
	assert.equal(app.cleared, 7);
	assert.equal(app.calls.filter(c => c.route === 'status').length, 2);

	const phone = setup({ missing: true });
	await tick();
	phone.timer.fn();
	await tick();
	assert.equal(phone.calls.filter(c => c.route === 'status').length, 1);
});
