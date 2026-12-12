// 설치 파일에 서버가 불러오는 모듈이 빠지면 앱이 조용히 서버를 못 띄운다(1.6.8에서 screener-weekly.mjs 누락).
// 판매판(market.config.cjs)에는 개인 기능 폴더가 들어가면 안 된다. 설치 파일을 풀면 JS가 그대로 보이기 때문.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const build = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).build;
const market = createRequire(import.meta.url)('../market.config.cjs');

/** server.mjs에서 시작해 ./로 정적 import하는 로컬 모듈. personal/ 안쪽도 따라간다. */
function imported() {
	const seen = new Set(), queue = ['server.mjs', 'personal/screener.mjs'];
	while (queue.length) {
		const file = queue.shift();
		if (seen.has(file)) continue;
		seen.add(file);
		const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
		const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
		for (const [, path] of source.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)) queue.push(new URL(path, `file:///x/${dir}`).pathname.slice(3));
	}
	return seen;
}
const covered = (files, file) => files.some((pattern) => pattern === file || (pattern.endsWith('/**') && file.startsWith(pattern.slice(0, -2))));

test('서버가 불러오는 로컬 모듈이 모두 build.files에 있다', () => {
	for (const file of imported()) assert.ok(covered(build.files, file), `${file}이 package.json build.files에 없습니다`);
});

test('판매판은 개인 기능 폴더를 빼고, 나머지 공통 모듈은 다 담는다', () => {
	assert.ok(market.files.includes('!personal/**') && market.files.includes('!public/personal/**'));
	assert.ok(!market.files.includes('personal/**'));
	for (const file of imported()) if (!file.startsWith('personal/')) assert.ok(covered(market.files, file), `${file}이 판매판 files에 없습니다`);
	assert.notEqual(market.appId, build.appId);
	assert.notEqual(market.directories.output, build.directories.output);
	assert.equal(market.publish, null);
	assert.notEqual(market.extraMetadata?.productName, 'ChartDesk', '설정 폴더가 내 앱과 겹치지 않게 이름을 바꿔야 한다');
});
