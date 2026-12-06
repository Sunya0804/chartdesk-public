const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { el, all } = require('./dom-helper.cjs');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const code = source.slice(source.indexOf('	// ---------- 설정·신호 창'), source.indexOf('	// 관심종목의 ＋'));

function setup() {
	const buttons = new Map(['settings-btn', 'signals-btn'].map(id => [id, el('button')]));
	buttons.set('toasts', el('div'));
	const document = el('document');
	document.body = el('body');
	vm.runInNewContext(code, {
		document, window: {}, $: id => buttons.get(id), closePopover() {}, exportSettings() {}, importSettings() {},
		el(tag, ...args) {
			const node = el(tag, ...args);
			if (tag === 'dialog') node.showModal = () => { node.open = true; };
			return node;
		},
		notifySection: () => el('section', { text: '메시지 알림' }),
		syncSection: () => el('section', { text: 'GitHub 동기화' }),
		screenerSection: () => el('section', { text: '주식·코인 스크리너' }),
	});
	return { document, buttons };
}

test('설정은 알림 탭에서 열리고 선택한 탭의 내용만 보인다', async () => {
	const { document, buttons } = setup();
	await buttons.get('settings-btn').emit('click');
	const dialog = document.body.children[0];
	assert.equal(dialog.open, true);
	assert.equal(dialog.id, 'settings-dialog');
	const tabs = all(dialog, node => node.role === 'tab');
	const panels = all(dialog, node => node.role === 'tabpanel');
	assert.deepEqual(tabs.map(tab => tab.textContent), ['알림', '동기화', '일반']);
	for (const [i, content] of ['메시지 알림', 'GitHub 동기화', '설정 내보내기'].entries()) {
		if (i) await tabs[i].emit('click');
		assert.deepEqual(tabs.filter(tab => tab['aria-selected'] === 'true'), [tabs[i]]);
		assert.deepEqual(panels.filter(panel => !panel.hidden), [panels[i]]);
		assert.equal(tabs[i]['aria-controls'], panels[i].id);
		assert.equal(all(panels[i], node => node.textContent === content).length, 1);
	}
	assert.equal(all(dialog, node => node.textContent === '주식·코인 스크리너').length, 0);
});

test('신호·자동매매 버튼이 신호 스크리너 창을 연다', async () => {
	const { document, buttons } = setup();
	await buttons.get('signals-btn').emit('click');
	const dialog = document.body.children[0];
	assert.equal(dialog.open, true);
	assert.equal(dialog.id, 'signals-dialog');
	assert.equal(all(dialog, node => node.textContent === '신호·자동매매').length, 1);
	assert.equal(all(dialog, node => node.textContent === '주식·코인 스크리너').length, 1);
});
