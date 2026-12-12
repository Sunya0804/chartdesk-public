// 판매판 HTML에서만 개인 스크립트와 신호 버튼이 모두 빠진다.
(() => {
	if (window.ChartDeskNative || window.chartdeskApp?.platform === 'android') return;
	if (document.querySelector('script[src^="personal/"]') || document.getElementById('signals-btn')) return;

	window.ChartDeskMarketSettings = (sections, { el, field, selectInput, serviceHeading, openExchange }) => {
		const hint = text => el('p', { class: 'hint', text });
		const heading = (title, text) => serviceHeading(title, el('span', { class: 'connection-state', text }));

		function tradingSection() {
			const runner = window.ChartDeskSimPanel?.mount && window.ChartDeskSimRunner;
			const editor = el('button', { type: 'button', class: 'primary', 'data-sim-editor': '',
				text: runner ? '백테스트 및 모의 실행 관리' : '규칙 편집 및 백테스트', onclick: () => {
					document.getElementById('settings-dialog').close();
					window.ChartDeskLab.openBacktest();
				} });
			const ready = typeof window.ChartDeskLab?.openBacktest === 'function' && window.ChartDeskApp?.pane();
			editor.disabled = !ready;
			const status = el('p', { class: 'hint sim-settings-status', role: 'status', 'data-sim-settings-status': '' });
			if (runner) {
				const render = ({ status: mode }) => {
					const label = mode === 'running' ? '실행 중' : mode === 'paused' ? '일시 정지' : '시작 전';
					status.textContent = `모의 실행 · ${ label } · 실제 주문은 전송하지 않습니다.`;
				};
				render(runner.snapshot());
				// 설정 탭이 모두 만들어진 다음에 대화상자 수명에 맞춰 구독한다.
				Promise.resolve().then(() => {
					const dialog = status.closest?.('dialog');
					if (dialog?.open) dialog.addEventListener('close', runner.subscribe(render), { once: true });
				});
			}
			const exchanges = [
				['okx', 'OKX'], ['binance', 'Binance'], ['bybit', 'Bybit'], ['bitget', 'Bitget'],
				['gate', 'Gate'], ['coinbase', 'Coinbase'], ['upbit', '업비트'], ['bithumb', '빗썸'],
			];
			const exchange = selectInput('okx', exchanges, () => {});
			const openAccount = el('button', { type: 'button', text: '거래소 계좌 열기', onclick: () => {
				const id = exchange.value;
				if (exchanges.some(([value]) => value === id)) openExchange(id);
			} });

			return el('div', {},
				heading('자동매매 실행 상태', '실거래 미연결'),
				runner ? status : hint('자동매매는 실행되지 않으며 실제 주문을 보내지 않습니다.'),
				el('div', { class: 'sync-row' }, editor),
				hint(!ready ? '차트와 전략 편집기가 준비되면 설정을 다시 열어 주세요.'
					: runner ? '전략 창에서 ‘모의 실행·관리’를 누르세요. 새로 시작하려면 현재 차트에서 백테스트를 먼저 실행하세요.'
						: '현재 차트에서 진입·청산 조건을 편집하고 과거 데이터로 테스트합니다.'),
				heading('거래소 계좌', '읽기 전용'),
				field('거래소', exchange),
				hint('선택한 거래소의 계좌 정보는 조회만 할 수 있습니다. 자동매매에는 사용하지 않습니다.'),
				el('div', { class: 'sync-row' }, openAccount));
		}

		sections.push(['trading', '자동매매', tradingSection]);
	};
})();
