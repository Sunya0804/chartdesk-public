// SVG 문자열을 PNG로 바꾼다(텔레그램 사진용). 화면 밖(offscreen) 창에 그리고 그려진 프레임(paint)을 받는다.
// 숨긴 창의 capturePage는 GPU 상태에 따라 UnknownVizError로 실패하고, 창을 매번 새로 만들면 두 번째 data: 주소가
// ERR_FAILED로 안 열려서, 창 하나를 만들어 두고 차례로 다시 쓴다. 스크립트·네트워크는 쓰지 않는다.
let window = null;
let queue = Promise.resolve();

function canvas(BrowserWindow) {
  if (window && !window.isDestroyed()) return window;
  window = new BrowserWindow({ show: false, width: 1080, height: 640, useContentSize: true, webPreferences: { offscreen: true, javascript: false, sandbox: true } });
  window.webContents.setFrameRate(10);
  return window;
}

async function render(BrowserWindow, svg, timeoutMs) {
  const [, width, height] = svg.match(/width="(\d+)" height="(\d+)"/) ?? [, 1080, 640];
  const view = canvas(BrowserWindow);
  view.setContentSize(Number(width), Number(height));
  let loaded = false, onPaint;
  const frame = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("그림을 그리지 못했습니다")), timeoutMs);
    onPaint = (_event, _dirty, image) => {
      if (!loaded || image.isEmpty()) return;
      clearTimeout(timer);
      done(image);
    };
    view.webContents.on("paint", onPaint);
  });
  try {
    await view.loadURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
    loaded = true;
    view.webContents.invalidate();
    return (await frame).toPNG();
  } finally {
    view.webContents.off("paint", onPaint);
  }
}

export function svgToPng(BrowserWindow, svg, timeoutMs = 10_000) {
  const next = queue.then(() => render(BrowserWindow, svg, timeoutMs));
  queue = next.catch(() => {});
  return next;
}
