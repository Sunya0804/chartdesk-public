import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { broadcast, configure, flushNotifyQueue, forget, queueNotices, readKeys, writeKeys } from '../server.mjs';

const TOKEN = `123456789:${'A'.repeat(35)}`;
const WEBHOOK = 'https://discord.com/api/webhooks/1/abc';
const NOTIFY = { telegram: { token: TOKEN, chatId: '42' }, discord: { webhook: WEBHOOK } };
// 가짜 암호화: 뒤집어서 base64. 진짜 safeStorage와 같은 모양(글 → base64, base64 → 글)이다.
const fakeProtect = { encrypt: (text) => Buffer.from([...text].reverse().join('')).toString('base64'), decrypt: (data) => [...Buffer.from(data, 'base64').toString()].reverse().join('') };

/** 임시 폴더에 키 파일을 두고, fetch를 가짜로 바꾼다. reply(url, 본문 글) → Response | 던지기. */
async function setup(t, { keys = { notify: NOTIFY }, protect, reply = () => Response.json({ ok: true }), notifyLocal } = {}) {
	const dir = await mkdtemp(join(tmpdir(), 'chartdesk-nk-'));
	const keyFile = join(dir, 'ai-keys.json');
	if (keys) await writeFile(keyFile, JSON.stringify(keys));
	configure({ keyFile, protect, notifyLocal });
	const sent = [];
	t.mock.method(globalThis, 'fetch', async (url, init) => {
		const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
		const call = { channel: String(url).includes('/bot') ? 'telegram' : 'discord', text: body.text ?? body.content };
		const response = await reply(call);
		sent.push(call);
		return response;
	});
	t.mock.method(console, 'error', () => {});
	t.after(async () => {
		await flushNotifyQueue(0); // 걸려 있는 큐 작업이 끝난 뒤 지운다
		configure({});
		await rm(dir, { recursive: true, force: true });
	});
	const file = (name) => readFile(join(dir, name), 'utf8').then(JSON.parse);
	return { dir, keyFile, sent, queue: () => file('notify-queue.json'), keysOnDisk: () => file('ai-keys.json') };
}
const offline = () => { throw new TypeError('fetch failed'); };
const at = (h, m) => new Date(2026, 0, 5, h, m).getTime();

test('끊겨서 못 보낸 알림은 채널별로 보관하고, 통신이 돌아오면 순서대로 지연 표시를 붙여 다시 보낸다', async (t) => {
	let down = true;
	const env = await setup(t, { reply: () => (down ? offline() : Response.json({ ok: true })) });
	const lost = [];
	const result = await broadcast(NOTIFY, '체결', 'AAPL 매수', [], lost);
	assert.notEqual(result.telegram, 'ok');
	assert.deepEqual(lost.sort((a, b) => b.channel.localeCompare(a.channel)), [{ channel: 'telegram', text: '체결\nAAPL 매수' }, { channel: 'discord', text: '체결\nAAPL 매수' }]);
	await queueNotices(lost, at(9, 5));
	await queueNotices([{ channel: 'telegram', text: '브리핑' }], at(9, 30));
	assert.deepEqual((await env.queue()).telegram.map((item) => item.text), ['체결\nAAPL 매수', '브리핑']);
	assert.equal((await env.queue()).discord.length, 1);
	assert.ok(!existsSync(join(env.dir, 'notify-queue.json.tmp')));

	// 아직 끊겨 있으면 그대로 남는다.
	await flushNotifyQueue(at(9, 40));
	assert.equal((await env.queue()).telegram.length, 2);

	down = false;
	await flushNotifyQueue(at(10, 0));
	assert.deepEqual(env.sent.filter((call) => call.channel === 'telegram').map((call) => call.text), ['(지연 전송 · 원래 09:05)\n체결\nAAPL 매수', '(지연 전송 · 원래 09:30)\n브리핑']);
	assert.deepEqual(env.sent.filter((call) => call.channel === 'discord').map((call) => call.text), ['(지연 전송 · 원래 09:05)\n체결\nAAPL 매수']);
	assert.deepEqual(await env.queue(), { telegram: [], discord: [] });
});

test('24시간 지난 알림은 버리고, 서비스가 거절한 것은 건너뛰며, 큐는 채널마다 200개까지다', async (t) => {
	const env = await setup(t, { reply: ({ text }) => (text.includes('거절') ? Response.json({ ok: false, description: 'Bad Request' }, { status: 400 }) : Response.json({ ok: true })) });
	const now = at(12, 0);
	await queueNotices([{ channel: 'telegram', text: '어제 것' }], now - 25 * 3600_000);
	await queueNotices([{ channel: 'telegram', text: '거절될 것' }, { channel: 'telegram', text: '오늘 것' }], now - 3600_000);
	await flushNotifyQueue(now);
	// 거절된 것은 한 번만 시도하고 버려서 뒤의 알림을 막지 않는다.
	assert.deepEqual(env.sent.map((call) => call.text), ['(지연 전송 · 원래 11:00)\n거절될 것', '(지연 전송 · 원래 11:00)\n오늘 것']);
	assert.deepEqual((await env.queue()).telegram, []);

	await queueNotices(Array.from({ length: 205 }, (_, i) => ({ channel: 'discord', text: `m${i}` })), now);
	const { discord } = await env.queue();
	assert.equal(discord.length, 200);
	assert.equal(discord[0].text, 'm5');
});

test('거절(4xx)은 보관하지 않고, 긴 글은 이미 간 조각을 빼고 남은 조각만 보관한다', async (t) => {
	let calls = 0;
	await setup(t, { reply: ({ channel }) => (channel === 'discord' ? Response.json({ message: 'Unknown Webhook' }, { status: 404 }) : (calls += 1) === 1 ? Response.json({ ok: true }) : offline()) });
	const lost = [];
	const body = `${'가'.repeat(3990)}\n${'나'.repeat(100)}`;
	const result = await broadcast(NOTIFY, '', body, [], lost);
	assert.equal(result.discord, 'Unknown Webhook');
	assert.deepEqual(lost, [{ channel: 'telegram', text: '나'.repeat(100) }]);
});

test('protect가 없으면 키 파일은 지금처럼 평문이다', async (t) => {
	const env = await setup(t, { keys: null });
	const keys = { openai: 'sk-plain', notify: NOTIFY, screener: { enabled: true, okxTrade: { key: 'k', secret: 's', passphrase: 'p' } } };
	await writeKeys(keys);
	assert.deepEqual(await env.keysOnDisk(), keys);
	assert.deepEqual(await readKeys(), keys);
});

test('protect가 있으면 비밀 값만 enc:v1:로 저장하고 읽을 때 풀며, 설정값은 평문으로 둔다', async (t) => {
	const env = await setup(t, { keys: null, protect: fakeProtect });
	const keys = {
		openai: 'sk-secret-1234',
		notify: { telegram: { token: TOKEN, chatId: '42', chatName: '나' }, discord: { webhook: WEBHOOK } },
		screener: { enabled: true, liveTrading: true, exposure: 2, preset: 'both', okx: { key: 'dk', secret: 'ds', passphrase: 'dp' }, okxRead: { key: 'rk', secret: 'rs', passphrase: 'rp' }, okxTrade: { key: 'tk', secret: 'ts', passphrase: 'tp' } },
	};
	await writeKeys(keys);
	const disk = await env.keysOnDisk();
	const text = JSON.stringify(disk);
	for (const secret of ['sk-secret-1234', TOKEN, WEBHOOK, '"dk"', '"ds"', '"dp"', '"rk"', '"rs"', '"rp"', '"tk"', '"ts"', '"tp"']) assert.ok(!text.includes(secret), secret);
	for (const sealed of [disk.openai, disk.notify.telegram.token, disk.notify.discord.webhook, ...['okx', 'okxRead', 'okxTrade'].flatMap((slot) => Object.values(disk.screener[slot]))]) assert.match(sealed, /^enc:v1:[A-Za-z0-9+/=]+$/);
	assert.deepEqual({ ...disk.screener, okx: 0, okxRead: 0, okxTrade: 0 }, { enabled: true, liveTrading: true, exposure: 2, preset: 'both', okx: 0, okxRead: 0, okxTrade: 0 });
	assert.equal(disk.notify.telegram.chatId, '42');
	assert.equal(disk.notify.telegram.chatName, '나');
	assert.deepEqual(await readKeys(), keys);
	assert.ok(!existsSync(`${env.keyFile}.tmp`));
});

test('평문 키 파일을 처음 읽으면 자동으로 암호화해 다시 저장하고, 암호화가 실패하면 파일을 그대로 둔다', async (t) => {
	const keys = { anthropic: 'sk-ant-plain', notify: NOTIFY, screener: { liveTrading: true, okxTrade: { key: 'tk', secret: 'ts', passphrase: 'tp' } } };
	const env = await setup(t, { keys, protect: fakeProtect });
	assert.deepEqual(await readKeys(), keys);
	const disk = await env.keysOnDisk();
	assert.match(disk.anthropic, /^enc:v1:/);
	assert.match(disk.screener.okxTrade.secret, /^enc:v1:/);
	assert.equal(disk.screener.liveTrading, true);
	assert.deepEqual(await readKeys(), keys);

	// 암호화가 깨진 환경: 키는 계속 쓸 수 있고 평문 파일도 건드리지 않는다.
	const broken = await setup(t, { keys, protect: { encrypt: () => { throw new Error('잠김'); }, decrypt: fakeProtect.decrypt } });
	assert.deepEqual(await readKeys(), keys);
	assert.deepEqual(await broken.keysOnDisk(), keys);
});

test('복호화에 실패한 키는 없는 것으로 동작하고 한 번 알리며, 다시 저장해도 암호문은 지워지지 않는다', async (t) => {
	const keys = { openai: 'sk-secret-1234', notify: NOTIFY, screener: { enabled: true, liveTrading: true, okxTrade: { key: 'tk', secret: 'ts', passphrase: 'tp' }, okxRead: { key: 'rk', secret: 'rs', passphrase: 'rp' } } };
	const first = await setup(t, { keys: null, protect: fakeProtect });
	await writeKeys(keys);
	const sealed = await first.keysOnDisk();

	// 다른 PC로 옮긴 것처럼 거래 키의 시크릿만 풀리지 않는다.
	const alerts = [];
	const bad = sealed.screener.okxTrade.secret.slice('enc:v1:'.length);
	const env = await setup(t, { keys: sealed, protect: { encrypt: fakeProtect.encrypt, decrypt: (data) => { if (data === bad) throw new Error('풀 수 없음'); return fakeProtect.decrypt(data); } }, notifyLocal: (title, body) => alerts.push(`${title} ${body}`) });
	const read = await readKeys();
	assert.equal(read.screener.okxTrade, undefined); // 반쪽 키로 주문하지 않게 묶음째 없음
	assert.deepEqual(read.screener.okxRead, keys.screener.okxRead);
	assert.equal(read.screener.liveTrading, true);
	assert.equal(read.openai, 'sk-secret-1234');
	await readKeys();
	assert.equal(alerts.length, 1);
	assert.match(alerts[0], /screener\.okxTrade/);
	assert.ok(!alerts[0].includes('ts'));
	await new Promise((done) => setTimeout(done, 50));
	assert.ok(env.sent.some((call) => call.channel === 'telegram' && call.text.includes('ChartDesk 키 오류')));

	// 다른 설정을 저장해도 못 푼 암호문은 그대로 남고, 키를 새로 넣으면 새 값이 이긴다.
	read.screener.enabled = false;
	await writeKeys(read);
	assert.deepEqual((await env.keysOnDisk()).screener.okxTrade, sealed.screener.okxTrade);
	assert.equal((await env.keysOnDisk()).screener.enabled, false);
	read.screener.okxTrade = { key: 'nk', secret: 'ns', passphrase: 'np' };
	await writeKeys(read);
	assert.deepEqual((await readKeys()).screener.okxTrade, { key: 'nk', secret: 'ns', passphrase: 'np' });

	// 풀지 못한 키를 화면에서 지우면 암호문도 파일에서 사라진다(지운 키가 되살아나지 않는다).
	const again = await setup(t, { keys: sealed });
	const locked = await readKeys();
	assert.equal(locked.screener.okxRead, undefined);
	forget(locked, 'screener.okxRead');
	await writeKeys(locked);
	const after = await again.keysOnDisk();
	assert.equal(after.screener.okxRead, undefined);
	assert.deepEqual(after.screener.okxTrade, sealed.screener.okxTrade);

	// protect 없이(안드로이드·node 직접 실행) 암호화된 파일을 만나도 암호문을 키로 쓰지 않는다.
	await setup(t, { keys: sealed });
	const plain = await readKeys();
	assert.equal(plain.openai, undefined);
	assert.equal(plain.notify.telegram, undefined);
	assert.equal(plain.screener.okxRead, undefined);
	assert.equal(plain.screener.enabled, true);
});
