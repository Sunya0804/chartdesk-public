// 설치 파일에 서버가 불러오는 모듈이 빠지면 앱이 조용히 서버를 못 띄운다(1.6.8에서 screener-weekly.mjs 누락).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('서버가 불러오는 로컬 모듈이 모두 build.files에 있다', () => {
	const files = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).build.files;
	const seen = new Set(), queue = ['server.mjs'];
	while (queue.length) {
		const file = queue.shift();
		if (seen.has(file)) continue;
		seen.add(file);
		const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
		for (const [, path] of source.matchAll(/from\s+["']\.\/([^"']+)["']/g)) queue.push(path);
	}
	for (const file of seen) assert.ok(files.includes(file), `${file}이 package.json build.files에 없습니다`);
});
