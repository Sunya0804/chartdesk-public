// 데스크톱 앱. server.mjs를 이 프로세스 안에서 띄우고 그 주소를 창에 연다.
// 개인판의 새 버전은 GitHub Releases(Sunya0804/chartdesk-public)에서 받는다.
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerSaveBlocker, safeStorage, session, shell, Tray } from "electron";
import electronUpdater from "electron-updater";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { svgToPng } from "./svg-to-png.mjs";

// market.config.cjs의 extraMetadata.productName은 설치본의 앱 이름과 설정 폴더를 구분한다.
const market = app.getName() === "ChartDesk Market";
const appId = market ? "com.sunya0804.chartdesk.market" : "com.sunya0804.chartdesk";
const autoUpdater = app.isPackaged && !market ? electronUpdater.autoUpdater : null;
const here = fileURLToPath(new URL(".", import.meta.url));
// 화면 설정(localStorage)은 주소의 포트마다 따로 저장되므로 포트를 고정한다.
// 브라우저용 `node server.mjs`(5173)와 겹치지 않는 번호를 쓴다.
const PORT = 51730;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let window = null;
let origin = "";
let updateStatus = market ? "ChartDesk Market (앱 내 업데이트 미지원)"
  : app.isPackaged ? "" : "개발 실행이라 업데이트를 확인하지 않습니다";
// 켜진 알림이 있을 때 창을 닫으면 트레이로 숨겨 알림 확인을 이어 간다. 트레이 메뉴의 "종료"로만 완전히 끈다.
let tray = null;
let quitting = false;
let toldAboutTray = false;
let announceStop = null;
let announceUpdate = null;
let updating = false;
let sessionEnding = false;
// Windows 로그인 때 자동으로 켜진 경우(--hidden): 창을 띄우지 않고 트레이에서 스크리너만 돌린다.
const startHidden = process.argv.includes("--hidden");

const log = (text) => appendFile(join(app.getPath("userData"), "update.log"), `${new Date().toISOString()} ${text}\n`).catch(() => {});

// 터미널에서 켠 뒤 그 터미널이 닫히면 console 쓰기(업데이트 확인 로그 등)가 EPIPE로 터진다.
// 그러면 메인 프로세스 오류 창이 뜬 채 서버·스크리너가 모두 멈추므로(2026-12-05), 콘솔 오류는 버리고 나머지 오류는 창 없이 적어 둔다.
for (const stream of [process.stdout, process.stderr]) stream?.on?.("error", () => {});
process.on("uncaughtException", (error) => log(`잡히지 않은 오류: ${error?.stack ?? error}`));

function setStatus(text) {
  updateStatus = text;
  log(text);
  window?.webContents.send("update-status", text);
}

function openWindow() {
  window = new BrowserWindow({
    width: 1600,
    height: 950,
    minWidth: 900,
    minHeight: 600,
    title: "ChartDesk",
    show: !startHidden,
    backgroundColor: "#0b0e14",
    icon: join(here, "icon.png"),
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      // 트레이로 숨어 있는 동안에도 알림 확인 타이머가 느려지지 않게 한다.
      backgroundThrottling: false,
      additionalArguments: [`--chartdesk-version=${app.getVersion()}`],
    },
  });
  // AI의 "웹에서" 버튼이나 바깥 링크는 기본 브라우저로 연다.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url) && !url.startsWith(origin)) shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(origin)) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    hideOrQuit();
  });
  // Windows를 끄거나 로그아웃할 때는 트레이로 숨기지 않고 그대로 끈다. 닫기를 막으면 Windows 종료가 멈춘다.
  const endSession = () => {
    quitting = true;
    sessionEnding = true;
  };
  window.on("query-session-end", endSession);
  window.on("session-end", endSession);
  window.on("closed", () => {
    window = null;
  });
  window.loadURL(origin);
}

/** 화면에 저장된 알림 중 켜진 것이 있는지 본다. 읽지 못하면 없는 것으로 본다. */
async function hasActiveAlerts() {
  try {
    return await window.webContents.executeJavaScript(
      "(JSON.parse(localStorage.getItem('chartdesk.workspace.v1') ?? 'null')?.alerts ?? []).some((alert) => alert.active)",
    );
  } catch {
    return false;
  }
}

/** 주식선물 스크리너가 켜져 있는지(키 파일). 스크리너는 이 프로세스의 서버에서 돌아 앱을 끄면 멈춘다. */
async function screenerEnabled() {
  if (market) return false;
  try {
    return Boolean(JSON.parse(await readFile(join(app.getPath("userData"), "ai-keys.json"), "utf8")).screener?.enabled);
  } catch {
    return false;
  }
}

/**
 * 스크리너가 켜져 있으면 Windows 로그인 때 트레이로 자동 시작하고(개발 실행 제외), PC가 저절로 잠들지 않게 한다.
 * 절전 막기는 가만히 두면 잠드는 것만 막는다. 노트북 뚜껑을 닫거나 직접 재우는 것은 막지 못한다.
 */
let sleepBlocker = null;
async function syncLoginItem() {
  // 판매판에는 스크리너가 없으므로 기존 로그인 항목을 만들거나 지우지 않는다.
  if (market) return;
  const on = await screenerEnabled();
  if (app.isPackaged) app.setLoginItemSettings({ name: appId, openAtLogin: on, args: ["--hidden"] });
  if (on && sleepBlocker === null) sleepBlocker = powerSaveBlocker.start("prevent-app-suspension");
  else if (!on && sleepBlocker !== null) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = null;
  }
}

/** 창을 닫을 때: 켜진 알림이 있거나 스크리너가 켜져 있으면 트레이로 숨기고, 없으면 끈다. */
async function hideOrQuit() {
  syncLoginItem();
  if (!(await hasActiveAlerts()) && !(await screenerEnabled())) {
    quit();
    return;
  }
  showTray();
  window?.hide();
  if (!toldAboutTray && Notification.isSupported()) {
    toldAboutTray = true;
    new Notification({
      title: "ChartDesk가 트레이에서 알림을 확인합니다",
      body: "켜 둔 알림이나 스크리너·자동매매가 있어 창만 닫았습니다. 완전히 끄려면 작업 표시줄의 ChartDesk 아이콘 → 종료를 누르세요.",
    }).show();
  }
}

function showWindow() {
  if (!window) return;
  window.show();
  if (window.isMinimized()) window.restore();
  window.focus();
}

function quit() {
  quitting = true;
  app.quit();
}

function showTray() {
  if (tray) return;
  tray = new Tray(join(here, "icon.png"));
  tray.setToolTip("ChartDesk · 알림 확인 중");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "ChartDesk 열기", click: showWindow },
    { type: "separator" },
    { label: "종료 (알림 확인도 멈춤)", click: quit },
  ]));
  tray.on("click", showWindow);
}

async function checkForUpdates() {
  if (!autoUpdater) return updateStatus;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // 상태는 autoUpdater의 error 이벤트가 이미 적었다.
  }
  return updateStatus;
}

/** 릴리스 노트(HTML 또는 버전별 목록)를 확인 창에 넣을 글로 바꾼다. 너무 길면 자른다. */
function releaseNotesText(notes) {
  const plain = (html) => String(html ?? "")
    .replace(/<li>/gi, "• ")
    .replace(/<\/(p|li|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{2,}/g, "\n")
    .trim();
  const parts = Array.isArray(notes)
    ? notes.map((item) => `[${item.version}]\n${plain(item.note)}`)
    : notes ? [plain(notes)] : [];
  if (parts.length === 0) return "";
  let text = parts.join("\n\n");
  if (text.length > 1800) text = `${text.slice(0, 1800)}…\n(전체 내용은 다시 시작한 뒤 앱에서 볼 수 있습니다)`;
  return `업데이트 내용\n${text}\n\n`;
}

function watchUpdates() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  // latest.yml이 가리키는 최신 버전을 곧바로 받는다. 지금 버전 이후의 릴리스 노트를 모두 받아 확인 창에 보여 준다.
  autoUpdater.fullChangelog = true;
  autoUpdater.on("checking-for-update", () => setStatus("업데이트 확인 중…"));
  autoUpdater.on("update-not-available", () => setStatus("최신 버전입니다"));
  autoUpdater.on("update-available", (info) => setStatus(`새 버전 ${info.version} 받는 중…`));
  autoUpdater.on("download-progress", (progress) => {
    updateStatus = `새 버전 받는 중… ${Math.round(progress.percent)}%`;
    window?.webContents.send("update-status", updateStatus);
  });
  autoUpdater.on("error", (error) => setStatus(`업데이트 오류: ${error?.message ?? error}`));
  autoUpdater.on("update-downloaded", async (info) => {
    setStatus(`새 버전 ${info.version} 준비됨. 앱을 다시 켜면 적용됩니다`);
    // 트레이에 숨어 돌 때는 확인 창을 볼 수 없으니 텔레그램·디스코드로도 한 번 알린다. 저절로 다시 켜지는 않는다.
    announceUpdate?.(info.version).catch(() => {});
    if (!window) return;
    const { response } = await dialog.showMessageBox(window, {
      type: "info",
      buttons: ["지금 다시 시작", "나중에"],
      defaultId: 0,
      cancelId: 1,
      title: "ChartDesk 업데이트",
      message: `새 버전 ${info.version}을 받았습니다.`,
      detail: `${releaseNotesText(info.releaseNotes)}지금 다시 시작하면 바로 적용됩니다. 나중을 고르면 앱을 끌 때 적용됩니다.`,
    });
    if (response === 0) {
      quitting = true;
      updating = true;
      autoUpdater.quitAndInstall();
    }
  });
  checkForUpdates();
  setInterval(checkForUpdates, CHECK_EVERY_MS).unref();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId(appId);
  Menu.setApplicationMenu(null);
  app.on("second-instance", showWindow);
  app.on("before-quit", (event) => {
    quitting = true;
    if (!announceStop) return;
    // 텔레그램에 스크리닝 종료를 알린 뒤 끈다. 네트워크가 막혀도 3초 뒤엔 끈다. 업데이트 설치·Windows 종료 때는 기다리지 않는다.
    const announce = announceStop;
    announceStop = null;
    if (updating || sessionEnding) return;
    event.preventDefault();
    Promise.race([announce("앱 종료"), new Promise((done) => setTimeout(done, 3000))]).catch(() => {}).finally(() => app.quit());
  });
  ipcMain.handle("update-status", () => updateStatus);
  ipcMain.handle("check-updates", () => checkForUpdates());
  app.on("window-all-closed", () => app.quit());

  app.whenReady().then(async () => {
    // 서버 모듈은 키 파일 위치를 정한 뒤에 띄운다. 앱 폴더는 읽기 전용이라 사용자 데이터 폴더에 둔다.
    const { startServer, announceScreenerStop, announceUpdateReady } = await import("../server.mjs");
    announceStop = announceScreenerStop;
    announceUpdate = announceUpdateReady;
    try {
      ({ url: origin } = await startServer({
        port: PORT,
        keyFile: join(app.getPath("userData"), "ai-keys.json"),
        // 주식선물 스크리너 신호를 윈도우 알림으로도 띄운다.
        notifyLocal: (title, body) => Notification.isSupported() && new Notification({ title, body }).show(),
        renderImage: (svg) => svgToPng(BrowserWindow, svg),
        telegramCommands: true,
        healthcheck: true,
        // 키 파일의 비밀 값을 윈도우 계정에 묶어 암호화한다(다른 PC·다른 계정에서는 풀리지 않는다). 쓸 수 없는 환경이면 평문 그대로.
        protect: safeStorage.isEncryptionAvailable()
          ? { encrypt: (text) => safeStorage.encryptString(text).toString("base64"), decrypt: (data) => safeStorage.decryptString(Buffer.from(data, "base64")) }
          : undefined,
      }));
    } catch (error) {
      dialog.showErrorBox("ChartDesk를 시작하지 못했습니다", `포트 ${PORT}을 쓸 수 없습니다. 다른 프로그램이 쓰고 있는지 확인하세요.\n\n${error?.message ?? error}`);
      app.quit();
      return;
    }
    // 창은 프록시 없이 바로 연결한다. 시세·뉴스를 대신 부르는 서버(Node)도 원래 프록시를 쓰지 않는다.
    // Windows의 "자동으로 설정 검색"(WPAD)을 기다리느라 첫 화면이 20초쯤 비어 있던 것을 막는다.
    await session.defaultSession.setProxy({ mode: "direct" });
    openWindow();
    if (startHidden) showTray();
    syncLoginItem();
    if (autoUpdater) watchUpdates();
  });
}
