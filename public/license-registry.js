// 서명과 사용 기한은 각각 client와 runtime에서 확인한다. Blob 모듈은 샌드박스가
// 아니므로 발행자가 검토하고 서명한 독립 모듈만 이 경로로 받는다.
window.ChartDeskLicenseRegistry = (() => {
	'use strict';

	const client = window.ChartDeskLicenseClient;
	const pending = new WeakMap();
	const installedHelpers = new Map();
	let managed = new Map();

	function check(valid) {
		if (!valid) throw new Error('지표 등록 정보를 확인할 수 없습니다.');
	}

	async function load(source) {
		const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
		try {
			check(url.startsWith('blob:'));
			return await import(url);
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	function checkPersonal(def, name) {
		// 주문 지표는 서명된 이름으로 하나만 표시하며 다른 지표에 연결하지 않는다.
		check(def.group === 'personal' && def.ko === name);
		check(!def.setOnly && !def.companions && !def.planAlert);
		def.short ??= name;
		def.name ??= name;
		def.params ??= [];
		def.plots ??= [];
		check(typeof def.short === 'string' && def.short.trim() && def.name === name);
		for (const list of [def.params, def.plots]) {
			check(Array.isArray(list));
			for (const item of list) check(typeof item?.k === 'string' && item.k && item.k !== '__proto__');
		}
	}

	async function collect({ id, name, source, version }) {
		const { default: install } = await load(source);
		check(typeof install === 'function');
		const core = window.ChartDeskIndicators;
		let entry;
		let calls = 0;
		function register(definitions, extras = {}, options = {}) {
			check(++calls === 1 && Array.isArray(definitions) && definitions.length === 1);
			const def = { ...definitions[0] };
			check(def.id === id && typeof def.calc === 'function');
			check(extras && typeof extras === 'object' && !Array.isArray(extras));
			const keys = Reflect.ownKeys(extras);
			const { before, after } = options;
			if (client.isDynamic(id)) {
				check(!keys.length && before == null && after == null);
				checkPersonal(def, name);
			} else def.group ??= 'tech';
			const values = Object.create(null);
			for (const key of keys) {
				check(typeof key === 'string');
				values[key] = extras[key];
			}
			check(before == null || typeof before === 'string');
			check(after == null || typeof after === 'string');
			// 차트나 알림이 보관한 이전 함수 참조도 교체·회수 즉시 무효화한다.
			function guard(value) {
				if (Array.isArray(value)) return value.map(guard);
				if (typeof value !== 'function') return value;
				return function (...args) {
					check(managed.get(id)?.def === def);
					return value.apply(this, args);
				};
			}
			def.calc = guard(def.calc);
			for (const key of Object.keys(values)) values[key] = guard(values[key]);
			entry = { def, extras: values, before, after, name, source, version };
		}

		await install(Object.freeze({
			lib: Object.freeze({ ...core.lib }), source: core.source, ictTimeline: core.ictTimeline, register,
		}));
		check(calls === 1 && entry);
		for (const key of Object.keys(entry.extras)) check(await client.allows(id, key));
		return entry;
	}

	async function prepare(grants) {
		try {
			check(Array.isArray(grants) && client && client === window.ChartDeskLicenseClient);
			const sources = new Map();
			// 전체 목록의 원본 여부와 중복부터 확인한 후에만 모듈을 실행한다.
			for (const grant of grants) {
				check(client?.isVerified(grant) === true);
				const { id, source } = grant;
				check(!sources.has(id) && typeof source === 'string' && source.trim() && await client.allows(id));
				sources.set(id, grant);
			}
			const entries = new Map();
			for (const [id, grant] of sources) {
				const current = managed.get(id);
				entries.set(id, current?.source === grant.source && current.version === grant.version && current.name === grant.name
					? current : await collect(grant));
			}
			const token = Object.freeze({});
			pending.set(token, { entries, sources });
			return token;
		} catch {
			// 모듈 구문 오류나 예외에 포함된 원문을 외부로 전달하지 않는다.
			throw new Error('라이선스 지표를 준비할 수 없습니다.');
		}
	}

	function replaceHelpers(core, extras = {}) {
		for (const [key, getter] of installedHelpers) {
			if (Object.getOwnPropertyDescriptor(core, key)?.get === getter) delete core[key];
		}
		installedHelpers.clear();
		for (const [key, value] of Object.entries(extras)) {
			if (key in core) continue;
			// 개인판 register의 Object.assign이 같은 숫자를 써도 소유권을 넘긴다.
			const getter = () => value;
			Object.defineProperty(core, key, {
				configurable: true, enumerable: true, get: getter,
				set(replacement) {
					Object.defineProperty(core, key, {
						configurable: true, enumerable: true, writable: true, value: replacement,
					});
				},
			});
			installedHelpers.set(key, getter);
		}
	}

	// 같은 ID라도 개인판이 따로 등록한 객체는 소유하지 않는다.
	function replace(entries, pruning = false) {
		const core = window.ChartDeskIndicators;
		const { defs, byId } = core;
		const result = { added: [], removed: [], updated: [], builtin: [] };
		const next = new Map();
		const own = def => managed.get(def.id)?.def === def;
		const list = defs.filter(def => !own(def));
		for (const [id, entry] of entries) {
			const old = managed.get(id);
			if (list.some(def => def.id === id) || (byId.has(id) && byId.get(id) !== old?.def)) {
				result.builtin.push(id);
				continue;
			}
			next.set(id, entry);
			if (!old) result.added.push(id);
			else if (entry !== old) result.updated.push(id);
			if (pruning) continue;

			const { before, after, def } = entry;
			const anchor = list.findIndex(item => item.id === (before ?? after));
			const index = anchor < 0 ? list.length : anchor + (before ? 0 : 1);
			list.splice(index, 0, def);
		}
		for (const id of managed.keys()) {
			if (!next.has(id)) result.removed.push(id);
		}

		// 허용 목록에서 공통 도움함수를 제공하는 지표는 한 종류다.
		const provider = entries => [...entries.values()].find(item => Object.keys(item.extras).length);
		const previous = provider(managed);
		const current = provider(next);
		if (previous !== current) replaceHelpers(core, current?.extras);
		// prune은 기준 지표가 사라져도 남은 목록을 재배치하지 않는다.
		const ordered = pruning ? defs.filter(def => !own(def) || next.has(def.id)) : list;
		if (ordered.length !== defs.length || ordered.some((def, i) => def !== defs[i])) {
			defs.splice(0, defs.length, ...ordered);
			byId.clear();
			for (const def of defs) byId.set(def.id, def);
		}
		managed = next;
		return result;
	}

	function commit(prepared) {
		const batch = pending.get(prepared);
		check(batch);
		pending.delete(prepared);
		// 준비 중에 만료되거나 다음 응답에서 해제된 권한을 되살리지 않는다.
		for (const grant of batch.sources.values()) check(client.isVerified(grant) === true);
		return replace(batch.entries);
	}

	function prune(allowedIds) {
		const allowed = new Set(allowedIds);
		return replace(new Map([...managed].filter(([id]) => allowed.has(id))), true);
	}

	return Object.freeze({ prepare, commit, prune });
})();
