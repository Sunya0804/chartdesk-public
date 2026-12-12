(() => {
	'use strict';

	const IND = window.ChartDeskIndicators;
	const RULES = window.ChartDeskRules;
	const signals = [['any', '아무 타점'], ['dip', '▲눌림 (롱)'], ['roll', '▼꺾임 (숏)'], ['trend', '▲추세 (롱)']];
	const label = 'GOSU 타점 신호';
	const create = () => ({ kind: 'gosu', signal: 'any' });

	RULES.registerCondKind({
		id: 'gosu', label, create,
		normalize(cond) {
			return { kind: 'gosu', signal: signals.some(([id]) => id === cond.signal) ? cond.signal : 'any' };
		},
		describe(cond) {
			return `GOSU ${ signals.find(([id]) => id === cond.signal)[1] } 신호`;
		},
		evaluate(cond, { output, hits }) {
			const out = output('wonyo', RULES.defaultParams(IND.byId.get('wonyo')));
			for (const signal of out?.$signals ?? []) {
				if (cond.signal === 'any' || cond.signal === signal.kind) hits[signal.index] = true;
			}
			return hits;
		},
		editor(cond, { select }) {
			return [select(cond.signal, signals, signal => { cond.signal = signal; })];
		},
		prompt: '{"kind": "gosu", "signal": "any" | "dip" | "roll" | "trend"} (GOSU 지표의 타점 신호)',
	});
	RULES.registerQuickPreset('gosu', label, [create()]);

	IND.byId.get('bulldan').planAlert = {
		signal: 'planAny', kinds: IND.bulldanAlertKinds, mask: IND.bulldanAlertMask, params: { plan: 1 },
		setups: IND.bulldanAlertSetups, numberFields: ['seed', 'leverage'],
	};
})();
