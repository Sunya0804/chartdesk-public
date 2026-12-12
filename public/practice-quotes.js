(() => {
	'use strict';

	const futures = new Set(['okx', 'binance', 'bybit', 'bitget', 'gate']);

	function hasFutures(exchange) {
		return futures.has(exchange);
	}

	function currency(exchange) {
		if (hasFutures(exchange)) return 'USDT';
		if (exchange === 'coinbase') return 'USD';
		if (exchange === 'upbit' || exchange === 'bithumb') return 'KRW';
		throw new Error('지원하지 않는 거래소입니다.');
	}

	function normalize(data, exchange, market, unit) {
		const invalid = () => new Error('시세 정보가 올바르지 않습니다. 다시 조회해 주세요.');
		const fields = ['exchange', 'market', 'currency', 'price', 'receivedAt'];
		if (!data || typeof data !== 'object' || Array.isArray(data)
			|| Object.keys(data).length !== fields.length || !fields.every(key => Object.hasOwn(data, key))
			|| data.exchange !== exchange || data.market !== market || data.currency !== unit) {
			throw invalid();
		}

		const { price, receivedAt } = data;
		if (typeof price !== 'string' || !/^\d+(?:\.\d+)?$/.test(price)) throw invalid();
		const value = Number(price);
		if (!Number.isFinite(value) || value <= 0 || !Number.isSafeInteger(receivedAt)) throw invalid();
		const age = Date.now() - receivedAt;
		if (age <= -5000 || age >= 60000) throw new Error('시세 수신 시각을 확인할 수 없습니다. 다시 조회해 주세요.');
		return { exchange, market, currency: unit, price: value, receivedAt };
	}

	async function request(exchange, market, signal) {
		const response = await fetch('/api/practice-quote/' + exchange + '/' + market, {
			method: 'GET',
			mode: 'same-origin',
			credentials: 'same-origin',
			referrerPolicy: 'no-referrer',
			headers: { 'X-ChartDesk-Practice': '1' },
			cache: 'no-store',
			redirect: 'error',
			signal,
		});
		if (signal.aborted || !response.ok || response.redirected
			|| !/^application\/json\s*(?:;|$)/i.test(response.headers.get('content-type'))) {
			throw new Error('시세 응답을 읽을 수 없습니다.');
		}
		return response.json();
	}

	async function fetchQuote(exchange, market, signal) {
		const unit = currency(exchange);
		if (market !== 'spot' && !(market === 'futures' && hasFutures(exchange))) {
			throw new Error('지원하지 않는 시장입니다.');
		}

		const controller = new AbortController();
		const abort = () => controller.abort();
		let timer;
		let data;
		try {
			if (signal?.aborted) throw new Error();
			signal?.addEventListener('abort', abort, { once: true });
			// 본문을 읽는 도중에도 취소나 시간 초과가 즉시 호출자에게 전달되어야 한다.
			const stopped = new Promise((_, reject) => {
				controller.signal.addEventListener('abort', () => reject(), { once: true });
			});
			timer = setTimeout(abort, 12000);
			data = await Promise.race([request(exchange, market, controller.signal), stopped]);
		} catch {
			if (signal?.aborted) throw new Error('시세 조회를 취소했습니다.');
			if (controller.signal.aborted) throw new Error('시세 조회 시간이 초과되었습니다. 다시 조회해 주세요.');
			throw new Error('시세를 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.');
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener('abort', abort);
		}
		return normalize(data, exchange, market, unit);
	}

	window.ChartDeskPracticeQuotes = Object.freeze({ fetchQuote, currency, hasFutures });
})();
