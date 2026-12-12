// 키 파일 읽기·쓰기 안전, 장부 저장 재시도, 텔레그램 명령·offset, 알림 재전송, 업데이트 알림, 생존 신호.
// 실제 OKX·텔레그램·디스코드로 나가지 않는다. fetch를 가짜로 바꿔 주소별로 답하고, 이 서버(127.0.0.1)로 가는 것만 진짜로 보낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { announceUpdateReady, configure, flushNotifyQueue, pingHealth, readKeys, registerTelegramCommands, startServer, stopServer, swapIn, telegramCommand, telegramStartOffset, updateKeys, writeKeys } from '../server.mjs';

const TOKEN = `123456789:${'A'.repeat(35)}`;
const NOTIFY = { telegram: { token: TOKEN, chatId: '42' }, discord: { webhook: 'https://discord.com/api/webhooks/1/abc' } };
const TRADE = { key: 'KEY-T', secret: 'SECRET-T', passphrase: 'PASS-T' };
const PORT = 51793; // 설치된 앱(51730)·개발 서버(5173)와 겹치지 않는 번호
const realFetch = globalThis.fetch;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

test('차트 감시는 로컬 쿠키와 출처를 확인하고 같은 이벤트를 채널별로 한 번만 전송한다', async t => {
	const env = await setup(t);
	const { url } = await startServer({ port: PORT, keyFile: env.keyFile, screener: false });
	t.after(stopServer);
	const cookie = (await realFetch(url)).headers.get('set-cookie').split(';')[0];
	const event = { id: 'x', createdAt: 123, at: 456, bar: null, body: '가격 도달' };
	const data = { client: 'test-monitor-client', seq: 5, tzOffset: 0, remote: true, alerts: [], fired: [event] };
	const post = (body, headers = {}) => realFetch(url + 'api/alerts/sync', {
		method: 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: JSON.stringify(body),
	});
	assert.equal((await post(data, { cookie: '' })).status, 403);
	assert.equal((await post(data, { origin: 'https://example.org' })).status, 403);
	assert.equal((await post(data, { 'content-type': 'text/plain' })).status, 415);
	assert.equal((await post({})).status, 400);
	assert.equal((await post(data)).status, 200);
	assert.equal((await post(data)).status, 200);
	for (let i = 0; i < 50 && !env.calls.length; i++) await sleep(10);
	for (const channel of ['api.telegram.org', 'discord.com']) assert.deepEqual(env.texts(channel), ['🔔 ChartDesk 알림\n가격 도달']);
});

/**
 * 임시 폴더에 키 파일을 두고 fetch를 가짜로 바꾼다. 보낸 것을 calls에 { host, path, query, body }로 남긴다.
 * down(call) → true면 그 요청은 끊긴 것으로 한다. okxGate: OKX 응답을 붙잡아 둘 Promise.
 */
async function setup(t, { keys = { notify: NOTIFY }, down = () => false, updates = [], equity = 1000, okxGate = null, notifyLocal, retryWaits = [20, 20] } = {}) {
	const dir = await mkdtemp(join(tmpdir(), 'chartdesk-ss-'));
	const keyFile = join(dir, 'ai-keys.json');
	if (keys) await writeFile(keyFile, JSON.stringify(keys));
	configure({ keyFile, notifyLocal, retryWaits });
	const calls = [];
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		const u = new URL(url);
		if (u.hostname === '127.0.0.1') return realFetch(url, init);
		const call = { host: u.hostname, path: u.pathname, query: u.search, body: typeof init.body === 'string' ? JSON.parse(init.body) : null };
		calls.push(call);
		if (down(call)) throw new TypeError('fetch failed');
		if (u.hostname === 'api.telegram.org') return Response.json({ ok: true, result: u.pathname.endsWith('/getUpdates') ? updates : true });
		if (u.hostname === 'discord.com' || u.hostname === 'hc-ping.com') return new Response('ok');
		assert.equal(u.hostname, 'www.okx.com', `모르는 주소: ${url}`);
		assert.doesNotMatch(u.pathname, /withdraw|transfer/);
		if (okxGate) await okxGate;
		const data = u.pathname.endsWith('/account/config') ? [{ perm: 'read_only,trade', uid: '11112222', ip: '', posMode: 'net_mode' }]
			: u.pathname.endsWith('/account/balance') ? [{ totalEq: String(equity), details: [{ ccy: 'USDT', eq: String(equity), availBal: String(equity) }] }]
			: [];
		return Response.json({ code: '0', data });
	});
	t.mock.method(console, 'error', () => {});
	t.after(async () => {
		await updateKeys(() => {}).catch(() => {}); // 걸려 있는 일이 끝난 뒤 지운다
		await flushNotifyQueue(0);
		configure({});
		await rm(dir, { recursive: true, force: true });
	});
	const onDisk = () => readFile(keyFile, 'utf8').then(JSON.parse);
	const texts = (host) => calls.filter((c) => c.host === host && (c.path.endsWith('/sendMessage') || host === 'discord.com')).map((c) => c.body.text ?? c.body.content);
	return { dir, keyFile, calls, onDisk, texts };
}

test('키 파일: 없으면 빈 키, 깨졌으면 백업에서 읽고 한 번 알리며, 백업도 없으면 빈 키로 돌려주지 않고 던진다', async (t) => {
	const local = [];
	const env = await setup(t, { keys: null, notifyLocal: (title) => local.push(title) });
	assert.deepEqual(await readKeys(), {});

	// 쓸 때마다 직전 파일이 .bak으로 남는다.
	await writeKeys({ notify: NOTIFY, openai: 'sk-1' });
	await writeKeys({ notify: NOTIFY, openai: 'sk-2' });
	assert.equal(JSON.parse(await readFile(`${env.keyFile}.bak`, 'utf8')).openai, 'sk-1');

	await writeFile(env.keyFile, '{"notify": {"tele'); // 쓰다 끊긴 파일
	assert.equal((await readKeys()).openai, 'sk-1');
	await readKeys();
	assert.deepEqual(local, ['ChartDesk 키 파일 오류']);
	// 깨진 파일은 백업을 덮지 않는다: 이어서 저장해도 백업은 멀쩡한 직전 것 그대로다.
	await updateKeys((keys) => { keys.openai = 'sk-3'; });
	assert.equal(JSON.parse(await readFile(`${env.keyFile}.bak`, 'utf8')).openai, 'sk-1');
	assert.deepEqual((await env.onDisk()).notify, NOTIFY);

	await writeFile(env.keyFile, 'null'); // 객체가 아닌 내용도 깨진 파일로 보고 백업에서 읽는다
	assert.equal((await readKeys()).openai, 'sk-1'); // 백업은 멀쩡한 직전 것(sk-1)
	await writeFile(env.keyFile, 'not json');
	await rm(`${env.keyFile}.bak`);
	await assert.rejects(readKeys(), /키 파일이 깨졌고/);
	// 읽지 못하면 저장도 하지 않는다(빈 키로 덮어쓰지 않는다).
	await assert.rejects(updateKeys((keys) => { keys.screener = { liveTrading: false }; }), /키 파일이 깨졌고/);
	assert.equal(await readFile(env.keyFile, 'utf8'), 'not json');
});

test('키 파일: ENOENT가 아닌 읽기 오류는 다시 읽어 보고 던진다', async (t) => {
	const env = await setup(t, { keys: null });
	await mkdir(env.keyFile); // 파일 자리에 폴더 → EISDIR
	await assert.rejects(readKeys(), /키 파일을 읽지 못했습니다/);
});

test('키 파일 읽고-쓰기는 한 줄로 서서 서로 덮지 않고, 고치다 던지면 쓰지 않는다', async (t) => {
	const env = await setup(t, { keys: { notify: NOTIFY, screener: { liveTrading: true, okxTrade: TRADE } } });
	const slow = updateKeys(async (keys) => {
		await sleep(40);
		keys.openai = 'sk-slow';
	});
	const fast = updateKeys((keys) => { keys.gemini = 'g-fast'; });
	const stop = telegramCommand('/멈춤');
	await Promise.all([slow, fast, stop]);
	const disk = await env.onDisk();
	assert.equal(disk.openai, 'sk-slow');
	assert.equal(disk.gemini, 'g-fast');
	assert.equal(disk.screener.liveTrading, false);
	assert.deepEqual(disk.screener.okxTrade, TRADE);

	await assert.rejects(updateKeys((keys) => {
		delete keys.notify;
		throw new Error('검사 실패');
	}), /검사 실패/);
	assert.deepEqual((await env.onDisk()).notify, NOTIFY);
});

test('장부 바꿔 끼우기: EPERM이면 다시 해 보고, 끝내 안 되면 바로 덮어쓴다. 다른 오류는 던진다', async (t) => {
	const dir = await mkdtemp(join(tmpdir(), 'chartdesk-swap-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const file = join(dir, 'state.json'), temp = `${file}.tmp`;
	const eperm = () => Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
	await writeFile(file, 'old');

	let tries = 0;
	await writeFile(temp, 'new');
	await swapIn(temp, file, 'new', async () => { tries += 1; throw eperm(); });
	assert.equal(tries, 4);
	assert.equal(await readFile(file, 'utf8'), 'new');
	assert.ok(!existsSync(temp));

	// 두 번째에 풀리면 덮어쓰지 않고 바꿔 끼운다.
	tries = 0;
	let moved = false;
	await swapIn(temp, file, 'newer', async () => { if ((tries += 1) < 2) throw eperm(); moved = true; });
	assert.ok(moved && tries === 2);
	assert.equal(await readFile(file, 'utf8'), 'new');

	await assert.rejects(swapIn(temp, file, 'x', async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); }), /no space/);
	assert.equal(await readFile(file, 'utf8'), 'new');
});

test('텔레그램: 켤 때 쌓인 업데이트를 버리고 그 다음 것부터 받으며, 영문 명령 7개를 등록한다', async (t) => {
	let env = await setup(t, { updates: [{ update_id: 77, message: { text: '/재개' } }] });
	assert.equal(await telegramStartOffset(TOKEN), 78);
	assert.match(env.calls[0].query, /offset=-1/);
	await registerTelegramCommands(TOKEN);
	const { commands } = env.calls.find((c) => c.path.endsWith('/setMyCommands')).body;
	assert.deepEqual(commands.map((c) => c.command), ['status', 'stop', 'on', 'close', 'resume', 'weekly', 'help']);
	assert.ok(commands.every((c) => /[가-힣]/.test(c.description)));

	env = await setup(t, { updates: [] });
	assert.equal(await telegramStartOffset(TOKEN), 0);
});

test('텔레그램 /시작: 거래 키가 없으면 이유를 답하고 켜지 않는다. 있으면 켜고 진입 금액 한 줄을 답한다', async (t) => {
	let env = await setup(t, { keys: { notify: NOTIFY, screener: { enabled: true } } });
	assert.match(await telegramCommand('/시작'), /거래 키가 없어/);
	assert.ok(!(await env.onDisk()).screener.liveTrading);
	assert.deepEqual(env.calls, []);

	env = await setup(t, { keys: { notify: NOTIFY, screener: { enabled: true, okxTrade: TRADE } }, equity: 1000 });
	const reply = await telegramCommand('/on');
	assert.match(reply, /실계좌 자동매매를 켰습니다/);
	assert.match(reply, /진입 1회 금액: 주식 약 \d+ USDT/);
	assert.doesNotMatch(reply, /스크리너가 꺼져/);
	assert.equal((await env.onDisk()).screener.liveTrading, true);
	assert.ok(env.texts('api.telegram.org').some((text) => text.includes('실계좌 자동매매 켬')));
	assert.ok(!JSON.stringify(reply).includes(TRADE.secret));
	assert.match(await telegramCommand('/시작'), /이미 켜져 있습니다/);
});

test('텔레그램 /멈춤·/재개 답장: 다시 켜는 법과 자동매매가 지금 켜졌는지 알려 준다', async (t) => {
	const env = await setup(t, { keys: { notify: NOTIFY, screener: { liveTrading: true, okxTrade: TRADE } } });
	assert.match(await telegramCommand('/재개'), /낙폭 차단기만 풀었습니다 · 자동매매는 지금 켜짐/);
	assert.equal(await telegramCommand('/멈춤'), null);
	assert.ok(env.texts('api.telegram.org').some((text) => text.includes('다시 켜려면 /시작')));
	assert.match(await telegramCommand('/멈춤'), /이미 꺼져 있습니다. 다시 켜려면 \/시작/);
	assert.match(await telegramCommand('/resume'), /자동매매는 지금 꺼짐/);
	assert.match(await telegramCommand('/도움'), /\/시작/);
});

test('알림: 첫 전송만 기다리고, 못 간 것은 뒤에서 다시 보낸다. 같은 버전의 업데이트 알림은 한 번만', async (t) => {
	let offline = true;
	const env = await setup(t, { down: (call) => offline && call.host !== 'www.okx.com', retryWaits: [150, 30] });
	const started = Date.now();
	const first = await announceUpdateReady('9.9.9');
	assert.ok(Date.now() - started < 120, '재시도를 기다리지 않는다');
	assert.notEqual(first.telegram, 'ok');
	offline = false;
	await sleep(400);
	assert.deepEqual(env.texts('api.telegram.org').slice(1), ['ChartDesk 업데이트\n새 버전 9.9.9 준비됨 · 앱을 다시 켜야 적용됩니다.']);
	assert.equal(env.texts('discord.com').length, 2); // 실패 1 + 다시 보냄 1
	assert.ok(!existsSync(join(env.dir, 'notify-queue.json')) || !JSON.parse(await readFile(join(env.dir, 'notify-queue.json'), 'utf8')).telegram?.length);

	const before = env.calls.length;
	assert.equal(await announceUpdateReady('9.9.9'), null);
	assert.equal(env.calls.length, before);
});

test('알림: 다시 보내도 끝내 못 가면 보관한다', async (t) => {
	const env = await setup(t, { down: () => true, retryWaits: [10, 10] });
	await announceUpdateReady('9.9.10');
	for (let i = 0; i < 100 && !(await readFile(join(env.dir, 'notify-queue.json'), 'utf8').catch(() => '')); i++) await sleep(20); // 재전송은 백그라운드라 부하가 있으면 늦을 수 있다
	const queue = JSON.parse(await readFile(join(env.dir, 'notify-queue.json'), 'utf8'));
	assert.equal(queue.telegram.length, 1);
	assert.equal(queue.discord.length, 1);
	assert.equal(env.texts('api.telegram.org').length, 3); // 처음 + 두 번
});

test('생존 신호: 주소가 있으면 부르고, 없거나 실패해도 던지지 않는다', async (t) => {
	let env = await setup(t, { keys: { screener: { healthcheckUrl: 'https://hc-ping.com/abc' } } });
	assert.equal(await pingHealth(), true);
	assert.deepEqual(env.calls.map((c) => c.host + c.path), ['hc-ping.com/abc']);

	env = await setup(t, { keys: { screener: {} } });
	assert.equal(await pingHealth(), false);
	assert.deepEqual(env.calls, []);

	env = await setup(t, { keys: { screener: { healthcheckUrl: 'https://hc-ping.com/abc' } }, down: () => true });
	assert.equal(await pingHealth(), false);
});

test('설정 저장: 생존 신호 주소는 https만 받고, 키 확인을 기다리는 사이의 /멈춤을 되돌리지 않는다', async (t) => {
	let release;
	const gate = new Promise((done) => { release = done; });
	const env = await setup(t, { keys: { notify: {}, screener: { liveTrading: true, okxTrade: TRADE } }, okxGate: gate });
	await startServer({ port: PORT, keyFile: env.keyFile, screener: false, retryWaits: [20, 20] });
	t.after(stopServer);
	const base = `http://127.0.0.1:${PORT}`;
	const cookie = (await realFetch(`${base}/`)).headers.get('set-cookie').split(';')[0];
	const post = (body) => realFetch(`${base}/api/screener/config`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });

	for (const url of ['http://hc-ping.com/abc', 'ftp://x', 'hc-ping.com/abc', `https://hc-ping.com/${'a'.repeat(200)}`, 5]) assert.equal((await post({ healthcheckUrl: url })).status, 400, String(url));
	const saved = await (await post({ healthcheckUrl: ' https://hc-ping.com/abc ' })).json();
	assert.equal(saved.healthcheckUrl, 'https://hc-ping.com/abc');
	assert.equal((await env.onDisk()).screener.healthcheckUrl, 'https://hc-ping.com/abc');
	assert.ok(env.calls.some((c) => c.host === 'hc-ping.com'));
	assert.ok(!JSON.stringify(saved).includes(TRADE.secret));

	// 새 거래 키 확인(OKX 응답)을 붙잡아 둔 사이에 멈춘다.
	const fresh = { key: 'KEY-N', secret: 'SECRET-N', passphrase: 'PASS-N' };
	const saving = post({ okxTrade: fresh, preset: 'balanced' });
	await sleep(50);
	await telegramCommand('/멈춤');
	release();
	const after = await (await saving).json();
	assert.equal(after.liveTrading, false);
	const disk = await env.onDisk();
	assert.equal(disk.screener.liveTrading, false);
	assert.deepEqual(disk.screener.okxTrade, fresh);
	assert.equal(disk.screener.healthcheckUrl, 'https://hc-ping.com/abc');

	assert.equal((await (await post({ healthcheckUrl: '' })).json()).healthcheckUrl, '');
	assert.ok(!('healthcheckUrl' in (await env.onDisk()).screener));
});
