import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKTEST, closedPositions, tradeOf, ledgerOf, weekSlot, weeklyLines } from '../personal/screener-weekly.mjs';
import { createScreener } from '../personal/screener.mjs';

const utc = (day, hour = 0, minute = 0) => Date.UTC(2026, 11, day, hour, minute);
const NOW = utc(13, 23, 30); // 한국 시간 2026-12-14(월) 08:30
const record = (sym, opened, closed, open, close, pnl, fee, funding, extra = {}) => ({
	instId: `${sym}-USDT-SWAP`, direction: 'long', openAvgPx: String(open), closeAvgPx: String(close), pnl: String(pnl), fee: String(fee), fundingFee: String(funding),
	realizedPnl: String(pnl + fee + funding), cTime: String(opened), uTime: String(closed), ...extra,
});
// 장부: 주식 IBS 두 번, 코인 ㄴ자 한 번, 지난달 추세 한 번(history에 계좌 표시는 없다).
const state = {
	history: [
		{ sym: 'NVDA', kind: 'ibs', day: '2026-12-08', entry: 100 },
		{ sym: 'NVDA', kind: 'ibs', day: '2026-12-09', entry: 100 },
		{ sym: 'BTC', kind: 'lshape', coin: true, day: new Date(utc(10)).toISOString(), entry: 50000 },
		{ sym: 'AMD', kind: 'trend', day: '2026-11-20', entry: 200 },
	],
};
const records = [
	record('NVDA', utc(8, 21, 5), utc(9, 21, 5), 100.1, 102.102, 2, -0.2, -0.1),
	record('NVDA', utc(9, 21, 5), utc(10, 21, 5), 100, 99, -1, -0.2, 0),
	record('BTC', utc(10, 4, 1), utc(12, 4), 50000, 51000, 10, -0.5, 0),
	record('DOGE', utc(11, 3), utc(11, 9), 0.1, 0.103, 3, 0, 0),
	record('AMD', Date.UTC(2026, 10, 20, 21, 5), Date.UTC(2026, 10, 25, 21, 5), 200, 210, 5, -0.1, -0.1),
];

test('주간 보고 칸은 가장 최근에 지난 월요일 한국 8시의 날짜다', () => {
	assert.equal(weekSlot(utc(13, 22, 59)), '2026-12-07'); // 월 07:59는 아직 지난주
	assert.equal(weekSlot(utc(13, 23, 0)), '2026-12-14'); // 월 08:00
	assert.equal(weekSlot(utc(14, 14, 59)), '2026-12-14'); // 월 23:59
	assert.equal(weekSlot(utc(14, 23, 0)), '2026-12-14'); // 화 08:00
	assert.equal(weekSlot(utc(12, 23, 0)), '2026-12-07'); // 일 08:00
});

test('닫힌 포지션을 장부의 전략과 맞추고 슬리피지·비용 반영 수익률을 구한다', () => {
	const ledger = ledgerOf(state);
	const nvda = tradeOf(records[0], ledger);
	assert.equal(nvda.kind, 'ibs');
	assert.ok(Math.abs(nvda.slip - 0.001) < 1e-9); // 기준가 100, 체결 100.1
	assert.ok(Math.abs(nvda.ret - 0.02 * 1.7 / 2) < 1e-9); // 가격 +2%에서 수수료·펀딩 15%가 빠짐
	assert.equal(tradeOf(records[2], ledger).kind, 'lshape'); // 코인은 봉 시작 4시간 뒤 주문
	assert.equal(tradeOf(records[3], ledger).kind, null); // 장부에 없는 종목
	assert.equal(tradeOf({ ...records[0], cTime: String(utc(9, 5)) }, ledger).kind, null); // 주문 시각에서 6시간 넘게 벗어남
	assert.equal(tradeOf({ ...records[0], direction: 'short' }, ledger).kind, null); // 장부는 롱뿐
	// 아직 든 포지션(거래소 손절·일부 청산)도 맞춘다
	const open = ledgerOf({ positions: [{ sym: 'TSLA', kind: 'trend', day: '2026-12-10', entry: 300 }], coin: { positions: [{ sym: 'ETH', kind: 'ictLong', opened: utc(11) / 1000, entry: 3000 }] } });
	assert.equal(tradeOf(record('TSLA', utc(10, 21, 6), utc(11, 15), 300, 290, -1, 0, 0), open).kind, 'trend');
	assert.equal(tradeOf(record('ETH', utc(11, 2), utc(11, 9), 3000, 2950, -1, 0, 0), open).kind, 'ictLong');
});

test('주간 보고: 종목별 손익·수수료·펀딩, 전략별 실제 대 백테스트, 표본 적음, 누적', () => {
	const lines = weeklyLines(records, state, NOW);
	assert.equal(lines[0], '💰 지난 7일 확정 +13.00 USDT · 4건 · 승률 75% (수수료 -0.90 · 펀딩 -0.10)');
	assert.ok(lines.includes('· NVDA +0.50 USDT · 2건 (수수료 -0.40 · 펀딩 -0.10)'));
	assert.ok(lines.includes('· BTC +9.50 USDT · 1건 (수수료 -0.50 · 펀딩 +0.00)'));
	assert.ok(!lines.some((l) => l.startsWith('· AMD'))); // 7일보다 오래된 건 이번 주에 없다
	assert.ok(lines.includes('· IBS 눌림 2건 · 승률 50% · 거래당 +0.25% / 백테스트 +0.51% · 슬리피지 +0.05% · 표본 적음'));
	assert.ok(lines.includes('· 코인 ㄴ자 1건 · 승률 100% · 거래당 +1.90% / 백테스트 +1.15% · 슬리피지 +0.00% · 표본 적음'));
	assert.ok(lines.includes('· 장부에 없음 1건 +3.00 USDT: DOGE (직접 매매했거나 앱이 모르는 포지션)'));
	// 누적은 장부와 맞는 4건(AMD 추세 포함, DOGE 제외): 실제 (1.7 −1.2 +1.9 +4.8)/4, 백테스트 (0.51×2 +1.15 +2.27)/4
	assert.equal(lines.at(-1), '📈 누적 4건(장부와 맞는 거래) · 거래당 +1.80% / 백테스트 +1.11% · 확정 +14.80 USDT · 표본 적음');
});

test('표본이 5건 이상이면 표본 적음을 붙이지 않고, 이번 주 거래가 없으면 그렇게 적는다', () => {
	const five = Array.from({ length: 5 }, () => records[0]);
	const lines = weeklyLines(five, state, NOW);
	assert.ok(lines.some((l) => l.startsWith('· IBS 눌림 5건') && !l.includes('표본 적음')));
	assert.ok(!lines.at(-1).includes('표본 적음'));
	assert.deepEqual(weeklyLines([], state, NOW), ['이번 주 실거래 없음']);
	assert.deepEqual(weeklyLines([records[4]], state, NOW), ['이번 주 실거래 없음', '📈 누적 1건(장부와 맞는 거래) · 거래당 +4.80% / 백테스트 +2.27% · 확정 +4.80 USDT · 표본 적음']);
	for (const k of Object.values(BACKTEST)) assert.ok(k.avg > 0 && k.avg < 0.05);
});

test('100건이 꽉 차면 다음 쪽을 after로 이어 읽는다', async () => {
	const paths = [];
	const all = await closedPositions(async (path) => (paths.push(path), paths.length === 1 ? Array.from({ length: 100 }, (_, i) => ({ uTime: String(1000 - i) })) : [{ uTime: '1' }]));
	assert.equal(all.length, 101);
	assert.deepEqual(paths, ['/api/v5/account/positions-history?instType=SWAP&limit=100', '/api/v5/account/positions-history?instType=SWAP&limit=100&after=901']);
});

function setup(t, { okxTrade = { key: 'k', secret: 's', passphrase: 'p' }, data = records } = {}) {
	const calls = [], sent = [];
	let saved = { ...state, weekly: '2026-12-07' }; // 지난주 보고는 이미 보냈다
	t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
		calls.push({ path: new URL(url).pathname, method: init.method ?? 'GET', headers: init.headers ?? {} });
		return new Response(JSON.stringify({ code: '0', data }));
	});
	const screener = createScreener({ settings: async () => ({ okxTrade }), loadState: async () => saved, saveState: async (next) => { saved = next; }, broadcast: async (title, body) => sent.push({ title, body }) });
	return { screener, calls, sent, state: () => saved };
}

test('screener.weekly는 월요일 8시에 한 번만 실계좌 기록을 읽어 보낸다', async (t) => {
	const { screener, calls, sent, state: saved } = setup(t);
	await screener.weekly(utc(13, 22, 59)); // 월 07:59
	await screener.weekly(utc(10, 23, 30)); // 금 08:30
	assert.equal(sent.length + calls.length, 0);
	await screener.weekly(NOW);
	await screener.weekly(NOW + 60_000);
	assert.equal(sent.length, 1);
	assert.equal(sent[0].title, 'ChartDesk 실계좌 주간 보고 · 12/07~12/14');
	assert.match(sent[0].body, /^💰 지난 7일 확정 \+13\.00 USDT/);
	assert.equal(saved().weekly, '2026-12-14');
	assert.equal(saved().history.length, 4); // 장부는 그대로
	// 실계좌 GET 하나뿐이고 모의투자 머리말이 없다
	assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ['GET /api/v5/account/positions-history']);
	assert.equal(calls[0].headers['x-simulated-trading'], undefined);
});

test('force면 아무 때나 보내고 보낸 칸은 건드리지 않으며, 거래가 없거나 키가 없으면 실거래 없음', async (t) => {
	let s = setup(t, { data: [] });
	await s.screener.weekly(utc(10, 3), { force: true });
	assert.equal(s.sent[0].body, '이번 주 실거래 없음');
	assert.equal(s.state().weekly, '2026-12-07');
	t.mock.restoreAll();
	s = setup(t, { okxTrade: null });
	await s.screener.weekly(NOW); // 정기 발송은 키가 없으면 조용히 넘어간다
	assert.equal(s.sent.length, 0);
	await s.screener.weekly(NOW, { force: true });
	assert.match(s.sent[0].body, /^이번 주 실거래 없음/);
	assert.equal(s.calls.length, 0);
});
