import { decimals, demoAccount, instId, instrument, okx, realizedToday, toStep } from "./okx.mjs";
import { breakerStep, budgetOf, contractsOf } from "./risk.mjs";

/**
 * 주문 도우미(모의·실계좌 공용, credentials.live로 갈린다). 격리 마진, 레버리지는 최대 노출만큼(최소 2배)이라 포지션마다 증거금이 자산의 1/max 안팎이 된다.
 * lever: 거래소 레버리지(격리). 전체 노출 배수를 올림해서 모든 자리가 차도 증거금 합이 자산을 넘지 않게 한다.
 * limits(실계좌만): 진입 금액을 자산×maxEntry 안으로 줄이고, 그날 손실이 자산×dailyLoss면 새 진입을 막는다.
 * open(): 진입(시장가 또는 지정가, 손절·익절을 같이 건다). close(): 우리가 연 수량만 줄이기 주문으로 정리하고 우리가 건 예약 주문을 지운다.
 */
export async function createOkxTrader(credentials, preset, { lever = 1, limits = null, guard = null } = {}) {
  const account = await demoAccount(credentials), lines = [], name = credentials.live ? "실계좌" : "모의";
  // guard(실계좌만): 낙폭 차단기. 방금 읽은 자산으로 갱신한다(자산을 따로 더 묻지 않는다).
  if (guard) {
    const step = breakerStep(guard.state, account.equity, guard.limit, guard.now);
    guard.state = step.breaker;
    guard.alerts.push(...step.alerts);
  }
  let blocked = null, lastError = null; // 새 진입을 막은 이유 / 마지막 주문 실패 글(신호 처리 내역용)
  const hedge = account.posMode === "long_short_mode";
  const sideOf = (dir) => (hedge ? { posSide: dir > 0 ? "long" : "short" } : {});
  const tag = () => `cd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  async function open({ sym, dir, price, limit = null, tp = null, sl = null, maxLever = Infinity, size = preset.size }) {
    const spec = await instrument(sym);
    const sz = contractsOf(budgetOf(account.equity, size, limits), price, spec);
    if (!(sz >= Number(spec.minSz))) throw new Error(`수량 ${sz}이 최소 ${spec.minSz}보다 작습니다`);
    const text = sz.toFixed(decimals(spec.lotSz)), id = tag();
    await okx(credentials, "POST", "/api/v5/account/set-leverage", { instId: instId(sym), lever: String(Math.min(lever, maxLever, Number(spec.lever) || lever)), mgnMode: "isolated", ...sideOf(dir) });
    const attach = sl || tp ? [{ attachAlgoClOrdId: id, ...(sl ? { slTriggerPx: toStep(sl, spec.tickSz), slOrdPx: "-1" } : {}), ...(tp ? { tpTriggerPx: toStep(tp, spec.tickSz), tpOrdPx: "-1" } : {}) }] : undefined;
    let order, seen = null;
    try {
      [order] = await okx(credentials, "POST", "/api/v5/trade/order", {
        instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "buy" : "sell", ordType: limit ? "limit" : "market", sz: text, clOrdId: id,
        ...(limit ? { px: toStep(limit, spec.tickSz) } : {}), ...sideOf(dir), ...(attach ? { attachAlgoOrds: attach } : {}),
      });
    } catch (error) {
      // 응답이 끊겨도(시간 초과·네트워크·5xx) 주문은 접수됐을 수 있다. 미리 정한 clOrdId로 찾아 있을 때만 성공으로 본다.
      order = seen = await lookup(sym, id);
      if (!order) throw error;
      lines.push(`${name} ${sym} 주문 응답이 끊겼지만 거래소에 접수된 것을 확인했습니다`);
    }
    // guarded: 거래소에 손절·익절을 같이 걸었다. 정리할 때 그 주문이 사라졌으면 거래소가 이미 체결한 것으로 본다.
    const demo = { sz: text, ordId: order?.ordId, tag: id, acct: credentials.live ? "live" : "demo", ...(sl ? { stop: sl } : {}), ...(sl || tp ? { guarded: true } : {}) };
    if (limit && seen?.state !== "canceled") return demo; // 지정가는 걸려 있는 주문이라 체결 수량을 여기서 보지 않는다
    // 시장가: 실제 체결 수량을 장부에 적는다. 못 읽으면 주문한 수량 그대로 둔다(줄이기 주문이라 많아도 더 팔리지 않는다).
    seen ??= await lookup(sym, id);
    const filled = Number(seen?.accFillSz);
    if (!seen || !Number.isFinite(filled)) return demo;
    if (!(filled > 0)) {
      if (seen.state === "canceled") throw new Error("주문이 체결되지 않고 취소됐습니다");
      lines.push(`${name} ${sym} 체결 수량을 아직 확인하지 못했습니다. OKX에서 확인하세요`);
      return demo;
    }
    if (filled < sz - 1e-9) {
      demo.sz = filled.toFixed(decimals(spec.lotSz));
      lines.push(`${name} ${sym} 부분 체결: 주문 ${text}계약 중 ${demo.sz}계약만 체결됐습니다`);
    }
    return demo;
  }

  /** 우리가 정한 clOrdId로 주문을 찾는다. 없거나 못 읽으면 null(다른 주문을 우리 것으로 착각하지 않게 clOrdId가 같을 때만). */
  async function lookup(sym, id) {
    const [order] = await okx(credentials, "GET", `/api/v5/trade/order?instId=${instId(sym)}&clOrdId=${id}`).catch(() => []);
    return order?.clOrdId === id ? order : null;
  }

  /** 고점(저점)에서 distance만큼 따라붙는 추적 손절. 거래소가 장중에 처리한다. */
  async function trail({ sym, dir, demo, distance, activate = null }) {
    const spec = await instrument(sym);
    await okx(credentials, "POST", "/api/v5/trade/order-algo", {
      instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "sell" : "buy", ordType: "move_order_stop", sz: demo.sz, reduceOnly: true,
      callbackSpread: toStep(distance, spec.tickSz), algoClOrdId: `${demo.tag}t`, ...(activate ? { activePx: toStep(activate, spec.tickSz) } : {}), ...sideOf(dir),
    });
    demo.guarded = true;
  }

  /** 이 포지션에 우리가 건 예약 주문(손절·익절·추적). 못 읽으면 오류를 던진다. */
  async function pendingOf(sym, demo, keep = null, kinds = ["conditional,oco", "move_order_stop"]) {
    const found = [];
    for (const types of kinds) {
      const list = await okx(credentials, "GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId(sym)}&ordType=${types}`);
      found.push(...list.filter((algo) => String(algo.algoClOrdId ?? "").startsWith(demo.tag) && algo.algoClOrdId !== keep).map((algo) => ({ algoId: algo.algoId, instId: instId(sym) })));
    }
    return found;
  }

  async function forget({ sym, demo, keep = null, kinds }) {
    if (!demo?.tag) return;
    const mine = await pendingOf(sym, demo, keep, kinds).catch(() => []);
    if (mine.length) await okx(credentials, "POST", "/api/v5/trade/cancel-algos", mine).catch(() => {});
  }

  const openSize = async (sym) => (await okx(credentials, "GET", `/api/v5/account/positions?instType=SWAP&instId=${instId(sym)}`)).reduce((sum, p) => sum + Math.abs(Number(p.pos || 0)), 0);
  const gone = (sym) => lines.push(`${name} ${sym}은 거래소 손절·익절로 이미 정리됐습니다`);

  /**
   * 우리가 연 수량만 줄이기 주문으로 정리한다. true: 정리함, "already": 거래소가 먼저 정리함.
   * 그 밖의 실패는 던진다. 부르는 쪽은 장부에서 지우지 않고 다음에 다시 정리한다.
   */
  async function close({ sym, dir, demo }) {
    if (!demo?.sz) return true;
    // 걸어 둔 손절·익절이 하나도 안 남았으면 거래소가 이미 체결한 것이다. 또 팔면 같은 종목의 다른 전략 포지션을 줄인다.
    if (demo.guarded && !(await pendingOf(sym, demo)).length) return (gone(sym), "already");
    let sz = demo.sz;
    if (demo.closeId) {
      // 재시도: 장부 수량이 아니라 거래소에 실제 남은 수량만 줄인다. 지난 시도가 일부·전부 체결됐을 수 있다.
      // 같은 종목의 다른 전략 포지션을 줄이지 않게 우리 몫(장부 수량 − 지난 시도 체결분)을 넘지 않는다. 포지션을 못 읽으면 우리 몫 그대로.
      const prev = await lookup(sym, demo.closeId), held = await openSize(sym).catch(() => null);
      const left = Math.min(Number(demo.sz) - (Number(prev?.accFillSz) || 0), held ?? Infinity);
      if (!(left > 1e-9)) {
        lines.push(`${name} ${sym}은 이미 정리돼 있습니다`);
        await forget({ sym, demo });
        return "already";
      }
      sz = left.toFixed(decimals((await instrument(sym)).lotSz));
    }
    // 시도마다 다른 clOrdId(OKX는 같은 ID를 다시 받지 않는다). 장부에 적어 두어 다음 시도가 이 주문의 체결분을 확인한다.
    const id = `${demo.tag}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}c`;
    Object.assign(demo, { sz, closeId: id });
    let error = null;
    await okx(credentials, "POST", "/api/v5/trade/order", { instId: instId(sym), tdMode: "isolated", side: dir > 0 ? "sell" : "buy", ordType: "market", sz, reduceOnly: true, clOrdId: id, ...sideOf(dir) }).catch((e) => (error = e));
    const sent = await lookup(sym, id), filled = Number(sent?.accFillSz) || 0;
    if (sent?.state === "canceled" && filled > 0 && filled < Number(sz) - 1e-9) throw new Error(`청산이 일부만 체결됐습니다(${sz}계약 중 ${filled}계약)`);
    if (error && (!sent || sent.state === "canceled")) {
      // 응답만 끊기고 주문은 접수됐으면 정리된 것이다. 접수되지 않았으면 줄일 포지션이 정말 없을 때만 끝난 것으로 본다.
      if ((await openSize(sym)) > 0) throw error;
      gone(sym);
      await forget({ sym, demo });
      return "already";
    }
    if (error) lines.push(`${name} ${sym} 청산 주문 응답이 끊겼지만 거래소에 접수된 것을 확인했습니다`);
    await forget({ sym, demo });
    return true;
  }

  /**
   * 롱 손절 올리기. 손절이 비는 틈이 없게 새 손절을 먼저 걸고 예전 손절·익절 주문을 지운다.
   * 거래소 추적 손절(move_order_stop)은 그대로 둔다.
   */
  async function restop({ sym, demo, stop }) {
    const spec = await instrument(sym), id = `${demo.tag}s${Date.now().toString(36)}`;
    await okx(credentials, "POST", "/api/v5/trade/order-algo", { instId: instId(sym), tdMode: "isolated", side: "sell", ordType: "conditional", sz: demo.sz, reduceOnly: true, slTriggerPx: toStep(stop, spec.tickSz), slOrdPx: "-1", algoClOrdId: id, ...sideOf(1) });
    await forget({ sym, demo, keep: id, kinds: ["conditional,oco"] });
    demo.stop = stop;
    demo.guarded = true;
    return stop;
  }

  /** 실계좌 새 진입 허용 여부: 낙폭 차단기와 하루 손실 한도. 손익을 못 읽으면 안전하게 새 진입을 막는다. */
  async function underLossLimit() {
    if (guard?.state.tripped) {
      blocked = "낙폭 차단";
      const line = `${name} 낙폭 차단기가 작동 중이라 새 진입을 멈춥니다(고점 ${guard.state.peak.toFixed(2)} → ${account.equity.toFixed(2)} USDT). 다시 시작: 텔레그램 /재개`;
      if (!lines.includes(line)) lines.push(line);
      return false;
    }
    if (!limits) return true;
    try {
      const pnl = await realizedToday(credentials);
      const cap = account.equity * limits.dailyLoss;
      if (pnl > -cap) return true;
      blocked = "하루 손실 한도";
      lines.push(`${name} 오늘 확정 손익 ${pnl.toFixed(2)} USDT로 하루 손실 한도(자산의 ${limits.dailyLoss * 100}%, −${cap.toFixed(2)} USDT)에 닿아 새 진입을 멈춥니다`);
    } catch (error) {
      blocked = "오늘 손익 조회 실패";
      lines.push(`${name} 오늘 손익을 못 읽어 새 진입을 건너뜁니다: ${error.message}`);
    }
    return false;
  }

  /** 대기 지정가 취소. 이미 취소·체결됐으면 끝난 것으로 보고, 그 밖의 실패는 던진다. */
  async function cancel({ sym, demo }) {
    if (!demo?.ordId) return true;
    try {
      await okx(credentials, "POST", "/api/v5/trade/cancel-order", { instId: instId(sym), ordId: demo.ordId });
    } catch (error) {
      const [order] = await okx(credentials, "GET", `/api/v5/trade/order?instId=${instId(sym)}&ordId=${demo.ordId}`);
      if (order?.state === "filled") lines.push(`${name} ${sym} 지정가가 이미 체결돼 취소하지 못했습니다. OKX에서 포지션을 확인하세요`);
      else if (order?.state !== "canceled") throw error;
    }
    return true;
  }

  /** 실패해도 다음 일을 계속하고 줄 하나로 남긴다. */
  async function attempt(label, work) {
    try {
      const value = await work();
      lines.push(`${name} ${label}`);
      return value;
    } catch (error) {
      lastError = error.message;
      lines.push(`${name} ${label} 실패: ${error.message}`);
      return null;
    }
  }

  return { name, equity: account.equity, lines, open, trail, close, cancel, restop, underLossLimit, attempt, pendingOf, get blocked() { return blocked; }, get lastError() { return lastError; } };
}
