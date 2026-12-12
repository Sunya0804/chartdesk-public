/** 진입 1회 명목 금액(USDT). 실제 주문과 미리보기가 같이 쓴다. */
export const budgetOf = (equity, size, limits = null) => equity * Math.min(size, limits?.maxEntry ?? Infinity);
/** 그 금액으로 살 수 있는 계약 수(수량 단위로 내림). */
export const contractsOf = (budget, price, spec) => Math.floor(budget / (price * Number(spec.ctVal)) / Number(spec.lotSz) + 1e-9) * Number(spec.lotSz);

/** 새 자산으로 차단기 상태를 갱신한다(입출력 없음). alerts: 이번에 처음 넘은 단계의 알림 글. */
export function breakerStep(prev, equity, limit, now = Date.now()) {
  const b = { peak: 0, equity: 0, warned: false, tripped: false, trippedAt: null, ...prev }, alerts = [];
  if (!(equity > 0)) return { breaker: b, alerts }; // 못 읽은 값으로 차단하지 않는다
  b.equity = equity;
  if (equity > b.peak) {
    b.peak = equity;
    if (!b.tripped) b.warned = false; // 고점을 새로 쓰면 주의 알림을 다시 무장
  }
  const drawdown = 1 - equity / b.peak, text = `자산 ${equity.toFixed(2)} USDT · 고점 ${b.peak.toFixed(2)} USDT 대비 −${(drawdown * 100).toFixed(1)}% (한도 −${limit * 100}%)`;
  if (!b.tripped && drawdown >= limit) {
    Object.assign(b, { tripped: true, warned: true, trippedAt: now });
    alerts.push(`🧯 낙폭 차단기 작동 · ${text}\n실계좌 새 진입을 멈춥니다. 청산·손절·익절은 계속합니다. 다시 시작하려면 텔레그램 /재개 또는 앱의 차단 해제.`);
  } else if (!b.warned && drawdown >= limit * 0.6) {
    b.warned = true;
    alerts.push(`⚠️ 낙폭 주의 · ${text}\n한도에 닿으면 실계좌 새 진입을 멈춥니다.`);
  }
  return { breaker: b, alerts };
}

/**
 * 입출금 반영: 마지막 확인 뒤 거래 계정으로 들어오고 나간 USDT(OKX account/bills type=1의 balChg) 순액만큼 고점과 기준 자산을 옮긴다.
 * 입금이 고점을 부풀리거나 출금이 낙폭으로 잡히지 않게 한다. 처음이면 시각만 적는다(그 전 이체는 알 수 없다).
 */
export function transferStep(prev, bills, now = Date.now()) {
  const b = { ...prev };
  if (!b.lastBillTs) return { ...b, lastBillTs: now };
  const fresh = bills.filter((x) => x.ccy === "USDT" && Number(x.ts) > b.lastBillTs);
  if (!fresh.length) return b;
  const net = fresh.reduce((sum, x) => sum + Number(x.balChg || 0), 0);
  for (const field of ["peak", "equity"]) if (b[field] > 0) b[field] = Math.max(0, b[field] + net);
  b.lastBillTs = Math.max(...fresh.map((x) => Number(x.ts)));
  return b;
}
