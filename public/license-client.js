(() => {
	'use strict';

	// 설치 파일에는 ID와 도움함수 이름 대신 SHA-256(JSON.stringify([id, ...]))만 둔다.
	// 지표별 도움함수 소유권까지 고정한다. 실제 사용 권한은 두 서명과 기기·기한으로 검증한다.
	const indicatorHashes = new Set([
		'10220824675a495bb285dc4f8b016ff7a8db328e8ea34b90364578248f4ace4a',
		'10f6ffc85175496823889d535a08e765efd7b778e28c4c4afac0c0a392e93c3b',
		'1a05d3480325cf967d4fa2b3907b70f312671ecc10015cc8a92339c63cb9abd5',
		'7fc6af88d07b8e6bee19e6ffb909f4c1e6867aa6830de4794b390625c1465102',
		'aa88853111225a01bf86b90b6dda4a0279c06eda381f966c2e89ad90c5822561',
		'd6617e4c6a2e45d12634dce73edbfd34803704f32000472efbc7df731c0ee6d6',
		'e49a78b07234366661ac09c814bcc09162b23d1b9e0f647b4ed84b48f0626959',
	]);
	const helperHashes = new Set([
		'64ec06e43b973c7536acc0d6439a309506aa49f40f538faf49551862b751a7cc',
		'69cc3062075593d88a3e419c8fa35b290e0c3618531e35b88ed49f2ad527eec2',
		'972283d1b778e0928dd0649c0bb8a9cd96f4ceef2f2d66b9e9e96861341f49bd',
		'b78153a2f7cfeaae493257f5e714d2bce23d93532fff291d41c6b885f155f661',
		'bbab89ba932f6a063147725492dd3d7133ce3474c6eee400968e07109ebc2a8f',
		'f5e051122740232568f466b201dd92c80845ea40072fda56942d04dcbb0d6889',
	]);
	const curve = { name: 'ECDSA', namedCurve: 'P-256' };
	const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
	const encoder = new TextEncoder();
	const maxResponse = 10 * 1024 * 1024;
	const maxSource = 512 * 1024;
	const maxGrants = 32;
	const isDynamic = id => typeof id === 'string' && /^cdx[A-Z0-9][A-Za-z0-9]{0,60}$/.test(id);
	// 이 페이지에서 마지막으로 검증한 기기의 번들만 보관한다. 권한은 매 요청의 새 서명으로 확인한다.
	let cache = { deviceId: '', bundles: new Map(), verified: new WeakSet(), sequence: 0 };
	let sequence = 0;

	async function sha256(bytes) {
		const hash = await crypto.subtle.digest('SHA-256', bytes);
		return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
	}

	async function allows(id, helper) {
		if (isDynamic(id)) return helper === undefined;
		const parts = helper === undefined ? [id] : [id, helper];
		if (!parts.every(part => typeof part === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(part))) return false;
		const hex = await sha256(encoder.encode(JSON.stringify(parts)));
		return (helper === undefined ? indicatorHashes : helperHashes).has(hex);
	}

	const messages = new Map(Object.entries({
		INVALID_REQUEST: '라이선스 요청이 올바르지 않습니다.',
		INVALID_CODE: '라이선스 코드가 올바르지 않습니다.',
		EXPIRED: '라이선스가 만료되었습니다.',
		REVOKED: '회수된 라이선스입니다.',
		DEVICE_LIMIT: '등록 가능한 기기 수를 초과했습니다.',
		ALREADY_LICENSED: '이미 이 기기에 등록된 지표입니다.',
		NOT_FOUND: '등록된 라이선스를 찾을 수 없습니다.',
		REPLAY: '이미 처리된 요청입니다. 다시 시도해 주세요.',
		CLOCK_SKEW: '기기 시각을 확인해 주세요.',
		RATE_LIMIT: '요청이 많습니다. 잠시 후 다시 시도해 주세요.',
		UNAVAILABLE: '라이선스를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
	}));

	class LicenseError extends Error {
		constructor(code) {
			super(messages.get(code));
			this.code = code;
		}
	}

	function check(condition, code = 'UNAVAILABLE') {
		if (!condition) throw new LicenseError(code);
	}

	function fields(value, keys) {
		return value !== null && typeof value === 'object' && !Array.isArray(value)
			&& Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
	}

	function encode(bytes) {
		let binary = '';
		for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
	}

	function decode(text) {
		check(typeof text === 'string' && text.length > 0 && !/[^A-Za-z0-9_-]/.test(text));
		// 패딩을 생략한 마지막 글자의 남는 비트까지 검사한다.
		const tail = text.length % 4;
		check(tail === 0 || (tail === 2 && /[AQgw]$/.test(text)) || (tail === 3 && /[AEIMQUYcgkosw048]$/.test(text)));
		const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < bytes.length; ++i) bytes[i] = binary.charCodeAt(i);
		return bytes;
	}

	function endpoint(origin) {
		check(typeof origin === 'string' && /^[\x21-\x7e]+$/.test(origin));
		const url = new URL(origin);
		const local = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin);
		check(local || url.protocol === 'https:');
		check(url.hostname && url.port !== '0' && !url.hostname.endsWith('.'));
		if (!url.hostname.startsWith('[')) {
			check(url.hostname.length <= 253 && url.hostname.split('.').every(label =>
				/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)));
		}
		const explicitDefault = url.protocol === 'https:' ? ':443' : ':80';
		check(origin.toLowerCase() === url.origin || (!url.port && origin.toLowerCase() === url.origin + explicitDefault));
		return origin + '/v1/licenses';
	}

	function spki(text) {
		// P-256 SPKI DER 고정 헤더와 비압축 점. 실제 곡선 검사는 전송 전 WebCrypto에서 한다.
		check(typeof text === 'string' && text.length === 122 && text.startsWith('MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE'));
		return decode(text);
	}

	function configuration() {
		try {
			const { url, serverKey, publisherKey } = window.ChartDeskLicenseConfig;
			return { url: endpoint(url), server: spki(serverKey), publisher: spki(publisherKey) };
		}
		catch {
			return null;
		}
	}
	const config = configuration();

	// 최초 DB 생성 때만 빈 슬롯을 만든다. 이후 슬롯 유실·읽기 실패는 신규 설치로 취급하지 않는다.
	const emptySlot = 'awaiting-first-key';
	function openDatabase() {
		return new Promise((resolve, reject) => {
			const open = indexedDB.open('chartdesk.license', 1);
			let blocked = false;
			open.onblocked = () => {
				blocked = true;
				reject();
			};
			open.onerror = () => reject();
			open.onupgradeneeded = event => {
				if (blocked || event.oldVersion !== 0) return open.transaction.abort();
				open.result.createObjectStore('keys').add(emptySlot, 'device');
			};
			open.onsuccess = () => {
				const db = open.result;
				if (blocked) return db.close();
				db.onversionchange = () => db.close();
				resolve(db);
			};
		});
	}

	function deviceSlot(db, candidate) {
		return new Promise((resolve, reject) => {
			const tx = db.transaction('keys', candidate ? 'readwrite' : 'readonly');
			const store = tx.objectStore('keys');
			const get = store.get('device');
			tx.onabort = tx.onerror = () => reject();
			tx.oncomplete = () => resolve(get.result);
			get.onsuccess = () => {
				// 같은 저장소의 readwrite 트랜잭션은 탭 사이에서도 직렬화된다.
				if (candidate && get.result === emptySlot) {
					try { store.put(candidate, 'device'); }
					catch { tx.abort(); }
				}
			};
		});
	}

	async function deviceKeys() {
		const db = await openDatabase();
		try {
			let pair = await deviceSlot(db);
			if (pair === emptySlot) {
				const candidate = await crypto.subtle.generateKey(curve, false, ['sign', 'verify']);
				await deviceSlot(db, candidate);
				// 저장 후 다시 읽은 키로만 요청한다.
				pair = await deviceSlot(db);
			}
			const { privateKey, publicKey } = pair;
			for (const key of [privateKey, publicKey]) {
				check(key.algorithm.name === curve.name && key.algorithm.namedCurve === curve.namedCurve);
			}
			check(privateKey.type === 'private' && !privateKey.extractable && publicKey.type === 'public');
			return { privateKey, publicKey };
		}
		finally {
			db.close();
		}
	}

	const licenseIdValid = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
	const positive = value => Number.isSafeInteger(value) && value > 0;

	function parameters(action, value) {
		if (action === 'activate') {
			const code = typeof value === 'string' ? value.trim() : '';
			check(/^CD-[A-Za-z0-9_-]{32}$/.test(code), 'INVALID_CODE');
			return { code };
		}
		if (action === 'detach') {
			check(licenseIdValid(value), 'INVALID_REQUEST');
			return { licenseId: value };
		}
		check(action === 'sync' && value === undefined, 'INVALID_REQUEST');
		return {};
	}

	async function signedRequest(action, extra) {
		const { privateKey, publicKey } = await deviceKeys();
		const der = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey));
		const deviceKey = encode(der);
		const deviceId = await sha256(der);
		const nonce = encode(crypto.getRandomValues(new Uint8Array(16)));
		const at = Date.now();
		const known = new Map();
		if (cache.deviceId === deviceId) {
			for (const [digest, { bundle, expiresAt }] of cache.bundles) {
				if (expiresAt > at) known.set(digest, bundle);
			}
		}
		const data = { v: 2, action, deviceKey, nonce, at, known: [...known.keys()], ...extra };
		// 짧은 목록은 기존 v2 요청과 같은 필드로 서명한다.
		if (known.size > indicatorHashes.size) data.dynamic = true;
		const payload = encode(encoder.encode(JSON.stringify(data)));
		const bytes = encoder.encode(payload);
		const signature = await crypto.subtle.sign(algorithm, privateKey, bytes);
		// 손상된 저장소에서 서로 다른 키 쌍을 읽은 경우에도 전송하지 않는다.
		check(signature.byteLength === 64 && await crypto.subtle.verify(algorithm, publicKey, signature, bytes));
		return { deviceId, nonce, known, body: JSON.stringify({ payload, signature: encode(new Uint8Array(signature)) }) };
	}

	async function responseJson(response) {
		// Content-Length가 없거나 압축 전후 크기가 달라도 실제 수신 바이트 수에 상한을 둔다.
		const reader = response.body.getReader();
		const decoder = new TextDecoder('utf-8', { fatal: true });
		let size = 0, text = '';
		try {
			check(!response.redirected && Number(response.headers.get('content-length')) <= maxResponse);
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				size += value.byteLength;
				check(size <= maxResponse);
				text += decoder.decode(value, { stream: true });
			}
			return JSON.parse(text + decoder.decode());
		}
		catch (error) {
			reader.cancel().catch(() => {});
			throw error;
		}
		finally {
			reader.releaseLock();
		}
	}

	async function unpack(envelope, key, version) {
		check(fields(envelope, ['payload', 'signature']));
		const { payload, signature } = envelope;
		check(typeof signature === 'string' && signature.length === 86 && typeof payload === 'string');
		check(await crypto.subtle.verify(algorithm, key, decode(signature), encoder.encode(payload)));
		const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(decode(payload));
		const data = JSON.parse(text);
		// 서명 본문은 JSON.stringify 결과여야 하며 중복 필드를 허용하지 않는다.
		check(JSON.stringify(data) === text && data.v === version);
		return data;
	}

	async function snapshot(envelope, request, server, publisher) {
		const data = await unpack(envelope, server, 2);
		check(fields(data, ['v', 'nonce', 'deviceId', 'issuedAt', 'leaseUntil', 'grants']));
		const { deviceId, issuedAt, leaseUntil, grants } = data;
		check(data.nonce === request.nonce && deviceId === request.deviceId);
		check(positive(issuedAt) && leaseUntil === null);
		check(Math.abs(Date.now() - issuedAt) <= 120000, 'CLOCK_SKEW');
		check(Array.isArray(grants) && grants.length <= maxGrants);

		const seenIds = new Set(), licenses = new Map(), bundles = new Map(), result = [];
		for (const grant of grants) {
			check(fields(grant, ['licenseId', 'id', 'expiresAt', 'version', 'digest', 'bundle']));
			const { licenseId, id, expiresAt, version, digest } = grant;
			check(licenseIdValid(licenseId) && !seenIds.has(id) && await allows(id));
			if (!licenses.has(licenseId)) licenses.set(licenseId, []);
			licenses.get(licenseId).push(grant);
			seenIds.add(id);
			check(positive(version) && positive(expiresAt) && expiresAt > issuedAt);
			check(typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest) && !bundles.has(digest));
			// 응답이 참조할 수 있는 것은 이 요청에 서명해 보낸 목록뿐이다.
			check((grant.bundle === null) === request.known.has(digest));
			const signed = grant.bundle === null ? request.known.get(digest) : grant.bundle;
			const bundle = await unpack(signed, publisher, 1);
			check(await sha256(encoder.encode(signed.payload)) === digest);
			check(fields(bundle, ['v', 'id', 'name', 'version', 'source']));
			check(bundle.id === id && bundle.version === version);
			const { name, source } = bundle;
			check(typeof name === 'string' && name.length <= 160 && name.trim() && [...name].length <= 80
				&& !/[\uD800-\uDFFF]/u.test(name));
			check(typeof source === 'string' && source.length <= maxSource && source.trim()
				&& encoder.encode(source).length <= maxSource && !/[\uD800-\uDFFF]/u.test(source));
			bundles.set(digest, { bundle: signed, expiresAt });
			result.push(Object.freeze({ licenseId, id, expiresAt, version, name, source }));
		}

		// ID 중복과 허용 목록을 위에서 검증했으므로, 같은 코드로 묶을 수 있는
		// 조합은 만료 시각이 같은 기존 카탈로그 전체뿐이다.
		for (const group of licenses.values()) {
			if (group.length === 1) continue;
			check(group.length === indicatorHashes.size &&
				group.every(item => !isDynamic(item.id) && item.expiresAt === group[0].expiresAt));
		}
		const now = Date.now();
		check(result.every(item => item.expiresAt > now));
		return { bundles, result: { deviceId, issuedAt, leaseUntil, grants: result } };
	}

	async function request(action, value, signal) {
		const current = ++sequence;
		try {
			const extra = parameters(action, value);
			check(config && !signal?.aborted);
			const [server, publisher] = await Promise.all([config.server, config.publisher].map(
				key => crypto.subtle.importKey('spki', key, curve, false, ['verify'])));
			const signed = await signedRequest(action, extra);
			check(!signal?.aborted);
			const response = await fetch(config.url, {
				method: 'POST', headers: { 'Content-Type': 'application/json' }, body: signed.body,
				credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal,
			});
			const body = await responseJson(response);
			if (response.status >= 400 && response.status <= 599 && fields(body, ['error']) && messages.has(body.error)) {
				throw new LicenseError(body.error);
			}
			check(response.status === 200 && !signal?.aborted);
			const { bundles, result } = await snapshot(body, signed, server, publisher);
			// 검증 도중 실패하거나 늦게 도착한 응답이 해제된 번들을 되살리지 않도록 통째로 교체한다.
			check(!signal?.aborted && current > cache.sequence);
			cache = { deviceId: result.deviceId, bundles, verified: new WeakSet(result.grants), sequence: current };
			return result;
		}
		catch (error) {
			throw new LicenseError(error instanceof LicenseError && messages.has(error.code) ? error.code : 'UNAVAILABLE');
		}
	}

	window.ChartDeskLicenseClient = Object.freeze({
		configured: () => config !== null,
		request,
		allows,
		isDynamic,
		isVerified: grant => cache.verified.has(grant) && grant.expiresAt > Date.now(),
	});
})();
