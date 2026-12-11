// 매수 신호 한 건을 캔들 차트 그림(SVG)으로 그린다. 텔레그램에는 앱(Electron)이 PNG로 바꿔 사진으로 보낸다.
// 최근 봉 + 매수 가격대·손절·익절·트레일링 활성가 가로선 + 오른쪽 빈 칸에 예상 시나리오 점선(성공·실패).

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const fmtPrice = (v) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toPrecision(4));

/**
 * bars: [{open, high, low, close}] 오래된 순(마지막 봉이 신호 봉). 최근 show개만 그린다.
 * levels: [{ price, label, color, dash?, to? }] — to가 있으면 price~to 사이를 옅게 칠한다(매수 가격대 등).
 * paths: [{ color, label, points: [[봉 뒤 몇 칸, 가격], …] }] — 마지막 종가에서 시작하는 예상 경로.
 * ahead: 오른쪽에 비워 둘 봉 칸 수.
 * lines: [{ color, values }] — bars와 같은 길이의 값(이동평균 등)을 캔들 위에 선으로 그린다. null인 칸은 건너뛴다.
 */
export function signalChartSvg({ title, subtitle = "", note = "", bars, levels = [], paths = [], lines = [], show = 60, ahead = 30, width = 1080, height = 640 }) {
  const shown = bars.slice(-show);
  const top = 70, bottom = height - 46, left = 14, right = width - 150;
  const slots = shown.length + ahead, step = (right - left) / slots, body = Math.max(1, step * 0.62);
  const overlays = lines.map((l) => ({ ...l, values: l.values.slice(-show) }));
  const prices = [...shown.flatMap((b) => [b.high, b.low]), ...overlays.flatMap((l) => l.values.filter((v) => v != null)), ...levels.flatMap((l) => [l.price, l.to ?? l.price]), ...paths.flatMap((p) => p.points.map(([, v]) => v))];
  let lo = Math.min(...prices), hi = Math.max(...prices);
  const pad = (hi - lo) * 0.06 || hi * 0.01;
  lo -= pad;
  hi += pad;
  const y = (v) => top + ((hi - v) / (hi - lo)) * (bottom - top);
  const x = (slot) => left + (slot + 0.5) * step;
  const last = shown.length - 1, lastClose = shown[last].close;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="'Malgun Gothic','Apple SD Gothic Neo',sans-serif">`);
  out.push(`<rect width="${width}" height="${height}" fill="#0b0e14"/>`);
  for (let k = 0; k <= 4; k++) {
    const v = lo + ((hi - lo) * k) / 4;
    out.push(`<line x1="${left}" x2="${right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#1c2230" stroke-width="1"/>`);
  }
  // 신호 봉 이후(미래) 영역
  out.push(`<rect x="${(x(last) + step / 2).toFixed(1)}" y="${top}" width="${(right - x(last) - step / 2).toFixed(1)}" height="${bottom - top}" fill="#121826"/>`);
  if (paths.length) out.push(`<text x="${(x(last) + step).toFixed(1)}" y="${top + 18}" fill="#6b7489" font-size="14">예상 시나리오 (보장 아님)</text>`);
  // 가격대 칠하기 → 선 → 캔들 순으로 그려 캔들이 위에 보이게 한다.
  for (const l of levels.filter((l) => l.to !== undefined)) {
    const a = y(Math.max(l.price, l.to)), b = y(Math.min(l.price, l.to));
    out.push(`<rect x="${left}" y="${a.toFixed(1)}" width="${right - left}" height="${Math.max(2, b - a).toFixed(1)}" fill="${l.color}" fill-opacity="0.16"/>`);
  }
  for (const l of levels) {
    out.push(`<line x1="${left}" x2="${right}" y1="${y(l.price).toFixed(1)}" y2="${y(l.price).toFixed(1)}" stroke="${l.color}" stroke-width="2"${l.dash ? ' stroke-dasharray="8 6"' : ""}/>`);
  }
  shown.forEach((bar, i) => {
    // 시가가 없는 일봉(야후 일부)은 전날 종가로 대신한다.
    const b = { ...bar, open: bar.open ?? shown[i - 1]?.close ?? bar.close };
    const up = b.close >= b.open, color = up ? "#26a69a" : "#ef5350", cx = x(i).toFixed(1);
    out.push(`<line x1="${cx}" x2="${cx}" y1="${y(b.high).toFixed(1)}" y2="${y(b.low).toFixed(1)}" stroke="${color}" stroke-width="1.2"/>`);
    const a = y(Math.max(b.open, b.close)), h = Math.max(1, y(Math.min(b.open, b.close)) - a);
    out.push(`<rect x="${(x(i) - body / 2).toFixed(1)}" y="${a.toFixed(1)}" width="${body.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}"/>`);
  });
  for (const l of overlays) {
    const pts = l.values.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
    if (pts) out.push(`<polyline points="${pts}" fill="none" stroke="${l.color}" stroke-width="2.5" stroke-linejoin="round"/>`);
  }
  for (const p of paths) {
    const pts = [[0, lastClose], ...p.points].map(([dx, v]) => `${x(last + dx).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    out.push(`<polyline points="${pts}" fill="none" stroke="${p.color}" stroke-width="2.5" stroke-dasharray="7 5" stroke-linejoin="round"/>`);
    const [dx, v] = p.points.at(-1);
    out.push(`<circle cx="${x(last + dx).toFixed(1)}" cy="${y(v).toFixed(1)}" r="5" fill="${p.color}"/>`);
    // 위쪽 끝이면 점 아래에, 아래쪽 끝이면 점 위에 적어 "예상 시나리오" 글씨·바닥과 겹치지 않게 한다.
    const below = v < lastClose ? y(v) + 22 < bottom : y(v) - 12 < top + 34;
    // 점 오른쪽에 자리가 있으면 오른쪽(캔들을 가리지 않게), 없으면 왼쪽에 적는다. 한글 한 글자 ≈ 15px.
    const room = x(last + dx) + 10 + p.label?.length * 15 < right;
    if (p.label) out.push(`<text x="${(x(last + dx) + (room ? 10 : -8)).toFixed(1)}" y="${(y(v) + (below ? 22 : -12)).toFixed(1)}" fill="${p.color}" font-size="15" text-anchor="${room ? "start" : "end"}">${esc(p.label)}</text>`);
  }
  // 오른쪽 가격 라벨(겹치면 아래로 민다)
  let prev = -Infinity;
  for (const l of [...levels].sort((a, b) => b.price - a.price)) {
    const ly = Math.max(y(l.price), prev + 34);
    prev = ly;
    out.push(`<rect x="${right + 4}" y="${(ly - 15).toFixed(1)}" width="${width - right - 8}" height="30" rx="4" fill="${l.color}"/>`);
    out.push(`<text x="${right + 10}" y="${(ly - 2).toFixed(1)}" fill="#0b0e14" font-size="12" font-weight="700">${esc(l.label)}</text>`);
    out.push(`<text x="${right + 10}" y="${(ly + 11).toFixed(1)}" fill="#0b0e14" font-size="12">${esc(fmtPrice(l.price))}</text>`);
  }
  out.push(`<text x="${left}" y="30" fill="#e6e9ef" font-size="24" font-weight="700">${esc(title)}</text>`);
  out.push(`<text x="${left}" y="54" fill="#9aa3b5" font-size="15">${esc(subtitle)}</text>`);
  out.push(`<text x="${left}" y="${height - 16}" fill="#6b7489" font-size="13">${esc(note)}</text>`);
  out.push("</svg>");
  return out.join("");
}
