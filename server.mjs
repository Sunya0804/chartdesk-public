// 정적 파일과, 브라우저에서 직접 부를 수 없는 주소(시세, AI)를 대신 불러 주는 로컬 서버. 외부 의존성 없음.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createAlertMonitor } from "./desktop/alert-monitor.mjs";
import { createAlertEvaluator } from "./desktop/alert-evaluator.mjs";
import { AccountReadError, readOkxAccount } from "./desktop/exchange-account.mjs";
// 개인 기능(전략 스크리너·자동매매)은 personal/에 있다. 판매판에는 그 폴더가 없어서 스크리너 없이 뜬다.
// 폴더가 있는데 읽다 실패하면 조용히 넘기지 않고 그대로 던진다(내 앱이 몰래 자동매매 없이 뜨지 않게).
// CHARTDESK_EDITION=market이면 폴더가 있어도 판매판처럼 뜬다(테스트용).
const personalScreener = new URL("./personal/screener.mjs", import.meta.url);
export const personal = process.env.CHARTDESK_EDITION !== "market" && existsSync(personalScreener) ? await import(personalScreener.href) : null;
const { breakerView, checkReadKey, checkTradeKey, createScreener, demoAccount, EXPOSURES, exposureOf, LIVE_LIMITS, livePreview, PRESETS, readAccountStatus, SECTORS, STRATEGIES } = personal ?? {};

const home = fileURLToPath(new URL(".", import.meta.url));
const root = join(home, "public");
// startServer가 정한다. AI 요청의 출처 확인에 쓴다.
let port = 0;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

// 대신 불러 줄 수 있는 주소. 여기에 없는 호스트나 경로는 거절한다.
const proxyRoutes = [
  { host: "query1.finance.yahoo.com", path: "/v8/finance/chart/" },
  { host: "query2.finance.yahoo.com", path: "/v1/finance/search" },
  // 오른쪽 패널의 관련 뉴스(한국어 기사)
  { host: "news.google.com", path: "/rss/search" },
];

const sendJson = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

// 대신 불러 온 응답을 잠깐 기억한다. 같은 주소를 여러 번 부르면 한 번만 받아 차단될 위험을 줄인다.
// 시세(차트)는 실시간에 가까워야 하므로 동시에 몰린 요청만 합치는 정도(3초)로 둔다.
const proxyCache = new Map();
const proxyPending = new Map();
const PROXY_CACHE_LIMIT = 300;

function cacheTtl(url) {
  if (url.hostname === "news.google.com") return 5 * 60_000;
  if (url.pathname.startsWith("/v1/finance/search")) return 60_000;
  return 3_000;
}

async function cachedFetch(url) {
  const key = url.href;
  const hit = proxyCache.get(key);
  if (hit && Date.now() - hit.at < cacheTtl(url)) return hit;
  if (proxyPending.has(key)) return proxyPending.get(key);
  const request = (async () => {
    const upstream = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (ChartDesk local)", accept: "application/json, application/rss+xml;q=0.9, */*;q=0.8" },
      signal: AbortSignal.timeout(15000),
    });
    const result = {
      at: Date.now(),
      status: upstream.status,
      // 받은 형식을 그대로 알려 준다(Yahoo는 JSON, Google 뉴스는 RSS).
      type: upstream.headers.get("content-type") ?? "application/octet-stream",
      body: Buffer.from(await upstream.arrayBuffer()),
    };
    if (upstream.ok) {
      proxyCache.delete(key);
      proxyCache.set(key, result);
      // 오래된 것부터 지운다(Map은 넣은 순서를 지킨다).
      while (proxyCache.size > PROXY_CACHE_LIMIT) proxyCache.delete(proxyCache.keys().next().value);
    }
    return result;
  })();
  proxyPending.set(key, request);
  try {
    return await request;
  } finally {
    proxyPending.delete(key);
  }
}

async function proxy(target, res) {
  let url;
  try {
    url = new URL(target);
  } catch {
    url = null;
  }
  const allowed =
    url !== null &&
    url.protocol === "https:" &&
    proxyRoutes.some((route) => url.hostname === route.host && url.pathname.startsWith(route.path));
  if (!allowed) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end("Forbidden");
    return;
  }
  try {
    const result = await cachedFetch(url);
    res.writeHead(result.status, { "content-type": result.type, "cache-control": "no-store" });
    res.end(result.body);
  } catch (error) {
    sendJson(res, 502, { error: String(error?.message ?? error) });
  }
}

// ---------- AI ----------
// API 키는 이 컴퓨터의 ai-keys.json에만 두고 브라우저로 돌려보내지 않는다. 키는 해당 회사의 API 주소로만 보낸다.

// 데스크톱 앱은 앱 폴더가 읽기 전용이라 사용자 데이터 폴더를 넘겨준다.
let keyFile = join(home, "ai-keys.json");
// 주소는 시험용 서버로 바꿀 수 있다.
const ai = {
  anthropic: {
    base: process.env.CHARTDESK_ANTHROPIC_BASE ?? "https://api.anthropic.com",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
    modelsPath: "/v1/models?limit=100",
    models: (body) => body.data.map((model) => model.id),
    chat: ({ model, system, messages }) => ({
      path: "/v1/messages",
      body: { model, max_tokens: 8192, system, messages, stream: true },
    }),
  },
  openai: {
    base: process.env.CHARTDESK_OPENAI_BASE ?? "https://api.openai.com",
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    modelsPath: "/v1/models",
    // 대화에 쓸 수 없는 모델(임베딩, 음성, 이미지 등)은 목록에서 뺀다.
    models: (body) =>
      body.data
        .map((model) => model.id)
        .filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/embedding|audio|tts|whisper|image|realtime|transcribe|moderation|instruct/.test(id))
        .sort()
        .reverse(),
    chat: ({ model, system, messages }) => ({
      path: "/v1/chat/completions",
      body: { model, messages: [{ role: "system", content: system }, ...messages], stream: true },
    }),
  },
  gemini: {
    base: process.env.CHARTDESK_GEMINI_BASE ?? "https://generativelanguage.googleapis.com",
    headers: (key) => ({ "x-goog-api-key": key }),
    modelsPath: "/v1beta/models?pageSize=200",
    models: (body) =>
      body.models
        .filter((model) => model.supportedGenerationMethods?.includes("generateContent"))
        .map((model) => model.name.replace(/^models\//, ""))
        .reverse(),
    chat: ({ model, system, messages }) => ({
      path: `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: message.content }],
        })),
      },
    }),
  },
};

// 구독 계정으로 쓰기: 이 컴퓨터에 깔린 공식 CLI(Claude Code, Codex, Gemini CLI)에 본인 계정으로 로그인해 두면, 그 CLI를 불러 답을 받는다.
// 로그인과 토큰은 CLI가 맡고 ChartDesk는 보지 않는다. 사용량은 각 계정의 구독(또는 무료) 한도에서 빠진다.

const cliHome = join(tmpdir(), "chartdesk-ai");
// API 키가 환경 변수에 있으면 CLI가 계정 대신 그 키로 청구하므로 넘기지 않는다.
const cliEnv = (extra = {}) => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(ANTHROPIC_(API_KEY|AUTH_TOKEN)|OPENAI_API_KEY|CODEX_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY)$/.test(name)),
  ),
  ...extra,
});

/** PATH에서 명령을 찾는다. npm으로 깐 명령(.cmd)은 Node가 바로 못 돌리므로 안의 JS 파일을 node로 돌린다. 없으면 null. */
async function findCommand(name) {
  const exts = process.platform === "win32" ? [".exe", ".cmd"] : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const file = join(dir, name + ext);
      if (!existsSync(file)) continue;
      if (ext !== ".cmd") return { file, prefix: [] };
      const script = /"%dp0%\\([^"]+\.js)"/.exec(await readFile(file, "utf8"))?.[1];
      if (script) return { file: "node", prefix: [join(dir, script)] };
    }
  }
  return null;
}

/** Windows의 Codex 앱에는 CLI(codex.exe)가 들어 있다. 따로 깔지 않았으면 그것을 쓴다. */
async function codexFromApp() {
  if (process.platform !== "win32") return null;
  const { out } = await runCli({ file: "powershell.exe", prefix: [] }, ["-NoProfile", "-Command", "(Get-AppxPackage -Name OpenAI.Codex).InstallLocation"], "", 15000);
  const folder = out.trim().split(/\r?\n/)[0];
  const file = folder && join(folder, "app", "resources", "codex.exe");
  return file && existsSync(file) ? { file, prefix: [] } : null;
}

/** 대화를 한 덩어리의 글로 묶는다. CLI는 질문 하나만 받기 때문이다. */
function transcript(messages) {
  if (messages.length === 1) return messages[0].content;
  const earlier = messages.slice(0, -1).map((message) => `[${message.role === "user" ? "사용자" : "AI"}]\n${message.content}`);
  return `${["[지금까지의 대화]", ...earlier].join("\n\n")}\n\n[이번 질문]\n${messages[messages.length - 1].content}`;
}

// 응답은 모두 Anthropic API의 스트림 이벤트 모양으로 바꿔 보낸다. 브라우저는 API와 똑같이 읽는다.
const textEvent = (text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });
const errorEvent = (message) => ({ type: "error", error: { message: message || "응답 오류" } });

const accounts = {
  anthropic: {
    find: () => findCommand("claude"),
    login: ["auth", "login"],
    async status(found) {
      const { out } = await runCli(found, ["auth", "status", "--json"], "", 15000);
      try {
        const body = JSON.parse(out);
        return { loggedIn: body.loggedIn === true, plan: body.subscriptionType ?? body.authMethod ?? "" };
      } catch {
        return { loggedIn: false };
      }
    },
    // 별칭(opus·sonnet·haiku)은 늘 최신 버전을 가리킨다. 버전을 고정하려면 아래 ID를 고른다.
    // Fable은 구독 한도가 아니라 사용 크레딧이 있어야 쓸 수 있다.
    models: async () => [
      "opus", "sonnet", "haiku",
      "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6",
      "claude-sonnet-5-5", "claude-sonnet-5", "claude-sonnet-4-6",
      "claude-haiku-5-5", "claude-haiku-4-5",
      "claude-fable-5-1", "claude-fable-5",
    ],
    // 도구는 모두 끄고, 설정·MCP·CLAUDE.md를 읽지 않도록 빈 폴더에서 돌린다.
    run: ({ model, systemFile, messages }) => ({
      args: [
        "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
        "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config",
        "--system-prompt-file", systemFile, "--model", model,
      ],
      input: transcript(messages),
    }),
    events(line) {
      if (line.type === "stream_event") return [line.event];
      if (line.type === "result" && line.is_error) return [errorEvent(line.result || line.subtype)];
      return [];
    },
  },
  openai: {
    find: async () => (await findCommand("codex")) ?? codexFromApp(),
    login: ["login"],
    async status(found) {
      const { code, out } = await runCli(found, ["login", "status"], "", 15000);
      const loggedIn = code === 0 && /logged in/i.test(out);
      return { loggedIn, plan: loggedIn ? (/chatgpt/i.test(out) ? "ChatGPT" : "API 키") : "" };
    },
    // Codex가 받아 둔 모델 목록에서 고른다. 없으면 Codex의 기본 모델을 쓴다.
    async models() {
      try {
        const cache = JSON.parse(await readFile(join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "models_cache.json"), "utf8"));
        const listed = cache.models.filter((model) => model.visibility === "list").sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
        return ["default", ...listed.map((model) => model.slug)];
      } catch {
        return ["default"];
      }
    },
    // Codex는 코드 작업용이라 지시문을 바꿀 수 없다. 지시문은 질문 앞에 붙이고, 빈 폴더에서 읽기 전용으로 돌린다.
    run: ({ model, system, messages }) => ({
      args: [
        "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "-s", "read-only",
        ...(model === "default" ? [] : ["-m", model]), "-",
      ],
      input: `[지켜야 할 지시]\n${system}\n\n${transcript(messages)}`,
    }),
    events(line, state) {
      if (line.type === "item.completed" && line.item?.type === "agent_message" && line.item.text) {
        const text = state.wrote ? `\n\n${line.item.text}` : line.item.text;
        state.wrote = true;
        return [textEvent(text)];
      }
      if (line.type === "turn.failed") return [errorEvent(line.error?.message)];
      if (line.type === "error") return [errorEvent(line.message)];
      return [];
    },
  },
  gemini: {
    find: () => findCommand("gemini"),
    // Gemini CLI는 처음 실행할 때 로그인 방법을 묻는다. "Sign in with Google"을 고른다.
    login: [],
    async status() {
      const loggedIn = existsSync(join(homedir(), ".gemini", "oauth_creds.json"));
      return { loggedIn, plan: loggedIn ? "Google 계정" : "" };
    },
    models: async () => ["auto", "pro", "flash", "flash-lite"],
    // 지시문은 GEMINI_SYSTEM_MD로 바꾼다. 확장 기능은 끈다.
    // 신뢰하지 않은 폴더에서는 실행을 거부하므로, 돌리는 곳(ChartDesk의 빈 임시 폴더)을 신뢰한다고 알린다.
    run: ({ model, systemFile, messages }) => ({
      args: ["-p", "", "-o", "stream-json", "-e", "none", ...(model === "auto" ? [] : ["-m", model])],
      env: { GEMINI_SYSTEM_MD: systemFile, GEMINI_CLI_TRUST_WORKSPACE: "true" },
      input: transcript(messages),
    }),
    // Google은 무료 개인 계정(Gemini Code Assist for individuals)의 Gemini CLI 사용을 끝냈다. 이때는 키로 쓰라고 알린다.
    explain: (failure) =>
      /IneligibleTierError|no longer supported/i.test(failure)
        ? "Google이 이 계정 종류(무료 개인 계정)의 Gemini CLI 사용을 중단했습니다. Gemini는 API 키(aistudio.google.com, 무료 한도 있음)로 연결하세요."
        : null,
    events(line) {
      if (line.type === "message" && line.role === "assistant") {
        const text = typeof line.content === "string" ? line.content : (line.content ?? []).map((part) => part.text ?? "").join("");
        return text ? [textEvent(text)] : [];
      }
      if (line.type === "error" || (line.type === "result" && line.status === "error")) return [errorEvent(line.error?.message ?? line.message)];
      return [];
    },
  },
};

// 찾은 명령은 기억해 두되, 상태를 볼 때마다 다시 찾는다(그 사이에 설치했을 수 있다).
const commands = new Map();
async function command(id) {
  if (!commands.has(id)) commands.set(id, await accounts[id].find());
  return commands.get(id);
}

async function accountStatus(id) {
  commands.delete(id);
  const found = await command(id);
  if (!found) return { installed: false, loggedIn: false };
  return { installed: true, ...(await accounts[id].status(found)) };
}

/** 명령을 실행해 끝날 때까지 기다린다. 실행하지 못하면 code가 null이다. */
function runCli(found, args, input, timeout) {
  return new Promise((done) => {
    let out = "";
    let child;
    try {
      child = spawn(found.file, [...found.prefix, ...args], { cwd: tmpdir(), env: cliEnv(), windowsHide: true, timeout });
    } catch {
      done({ code: null, out });
      return;
    }
    child.on("error", () => done({ code: null, out }));
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => done({ code: code ?? -1, out }));
    child.stdin.end(input);
  });
}

async function chatWithAccount(id, body, res) {
  const account = accounts[id];
  const found = await command(id);
  if (!found) {
    sendJson(res, 502, { error: "이 서비스의 CLI를 찾지 못했습니다. 계정 연결에서 설치 안내를 보세요" });
    return;
  }
  await mkdir(cliHome, { recursive: true });
  const systemFile = join(cliHome, `system-${process.pid}-${Date.now()}.md`);
  await writeFile(systemFile, body.system);
  const run = account.run({ ...body, systemFile });
  const child = spawn(found.file, [...found.prefix, ...run.args], { cwd: cliHome, env: cliEnv(run.env), windowsHide: true });
  const state = {};
  let started = false;
  let failure = "";
  res.on("close", () => child.kill());
  child.stderr.on("data", (chunk) => (failure += chunk));
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const rows = buffer.split("\n");
    buffer = rows.pop();
    for (const row of rows) {
      let events = [];
      try {
        events = account.events(JSON.parse(row), state);
      } catch {
        // JSON이 아닌 줄(안내 문구 등)은 건너뛴다.
      }
      for (const event of events) {
        if (!started) res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
        started = true;
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    }
  });
  const code = await new Promise((done) => {
    child.on("error", () => done(null));
    child.on("close", done);
    child.stdin.end(run.input);
  });
  await rm(systemFile, { force: true });
  if (started) res.end();
  else sendJson(res, 502, { error: account.explain?.(failure) ?? (failure.trim().slice(-400) || `CLI가 답 없이 끝났습니다 (코드 ${code})`) });
}

/** 로그인은 CLI가 브라우저를 열어 처리한다. 입력이 필요할 수 있어 새 터미널 창에서 띄운다. */
async function openLogin(id) {
  const found = await command(id);
  if (!found) return false;
  const quote = (part) => (/[\s"]/.test(part) ? `"${part}"` : part);
  const line = [found.file, ...found.prefix, ...accounts[id].login].map(quote).join(" ");
  if (process.platform === "win32") {
    // cmd /k는 맨 앞뒤 따옴표를 떼므로 한 번 더 감싼다.
    spawn("cmd.exe", ["/c", "start", '""', "cmd", "/k", `"${line}"`], { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).unref();
  } else if (process.platform === "darwin") {
    spawn("osascript", ["-e", `tell application "Terminal" to do script ${JSON.stringify(line)}`], { detached: true, stdio: "ignore" }).unref();
  } else return false;
  return true;
}

// ---------- 키 파일 ----------
// 비밀 값(AI 키, 봇 토큰, 웹후크, OKX 키·시크릿·암호)은 데스크톱 앱이 넘겨 준 protect(Electron safeStorage)로 암호화해 `enc:v1:<base64>`로 적는다.
// protect가 없으면 기존 키는 평문 그대로 두며 차트 웹훅 URL은 새로 저장하지 않는다. 설정값(enabled, liveTrading, chatId 등)은 늘 평문이다.
const SEALED = "enc:v1:";
const SECRET_NAMES = new Set(["token", "webhook", "key", "secret", "passphrase"]);
let protect = null;
let sealBroken = false; // 암호화가 실패하면 읽을 때마다 파일을 다시 쓰지 않게 한다
let keyAlarm = false;
let bakAlarm = false;
const lockedOf = new WeakMap(); // 풀지 못한 값: readKeys가 돌려준 객체 → [{ path, raw }]. 다시 쓸 때 파일에서 사라지지 않게 한다

/** 비밀 문자열이 있는 자리를 [부모, 이름, 경로]로 모은다. 일반 url 중에서는 차트 웹훅만 보호한다. */
function secretLeaves(node, path = [], found = []) {
  for (const [name, value] of Object.entries(node)) {
    if (typeof value === "string") {
      const chartUrl = name === "url" && path.length === 2 && path[0] === "notify" && path[1] === "webhook";
      if (value && (chartUrl || (path.length ? SECRET_NAMES.has(name) : Object.hasOwn(ai, name)))) found.push([node, name, [...path, name]]);
    } else if (value && typeof value === "object") secretLeaves(value, [...path, name], found);
  }
  return found;
}

/** 평문 비밀 값을 암호화해 바꿔 넣고, 못 바꾼 개수를 돌려준다. 다시 풀어 같은 값인지 확인한 것만 바꾼다. */
function seal(tree) {
  let failed = 0;
  if (!protect) {
    const url = tree.notify?.webhook?.url;
    if (url && !url.startsWith(SEALED)) throw bad("웹훅 주소를 보호할 수 없습니다");
    return 0;
  }
  for (const [node, name] of secretLeaves(tree)) {
    const value = node[name];
    if (value.startsWith(SEALED)) continue;
    try {
      const sealed = protect.encrypt(value);
      if (typeof sealed !== "string" || protect.decrypt(sealed) !== value) throw new Error("다시 푼 값이 다릅니다");
      node[name] = SEALED + sealed;
    } catch (error) {
      // 차트 웹훅은 암호화 실패 시 URL을 평문으로 저장하거나 오류에 담지 않는다.
      if (name === "url") throw bad("웹훅 주소를 보호할 수 없습니다");
      failed += 1;
      console.error("키 암호화 실패:", error?.message ?? error);
    }
  }
  return failed;
}

// 동시에 두 곳이 써도 섞이지 않게 한 번에(동기) 임시 파일에 쓰고 바꿔 끼운다.
function writeKeyFile(tree) {
  const temp = `${keyFile}.tmp`, text = JSON.stringify(tree, null, 2);
  // 직전 파일을 .bak으로 남긴다(암호문 그대로). 깨진 파일로 멀쩡한 백업을 덮지 않게 읽히는 것만 남긴다.
  try {
    JSON.parse(readFileSync(keyFile, "utf8"));
    copyFileSync(keyFile, `${keyFile}.bak`);
  } catch {}
  writeFileSync(temp, text, { mode: 0o600 });
  try {
    renameSync(temp, keyFile);
  } catch {
    // 윈도우에서는 다른 곳이 파일을 읽는 순간 바꿔 끼우기가 EPERM으로 실패한다. 그때는 예전처럼 바로 덮어쓴다.
    writeFileSync(keyFile, text, { mode: 0o600 });
    rmSync(temp, { force: true });
  }
}

/** 키 파일을 쓰는 한 곳. 암호화에 실패한 값은 잃지 않도록 평문으로 둔다. */
export async function writeKeys(keys) {
  const out = structuredClone(keys);
  // 풀지 못해 빼 둔 값은 새로 넣은 값이 없으면 암호문 그대로 되돌려 적는다.
  for (const { path, raw } of lockedOf.get(keys) ?? []) {
    const parent = path.slice(0, -1).reduce((node, name) => node?.[name], out);
    if (parent && typeof parent === "object" && parent[path.at(-1)] === undefined) parent[path.at(-1)] = raw;
  }
  if (seal(out)) sealBroken = true;
  writeKeyFile(out);
}

/** 사용자가 키를 지웠으면 풀지 못해 빼 둔 암호문도 같이 버린다(지운 키가 저장할 때 되살아나지 않게). */
export function forget(keys, where) {
  const locked = lockedOf.get(keys);
  if (locked) lockedOf.set(keys, locked.filter(({ path }) => path.join(".") !== where));
}

/** 평문 키 파일을 처음 만나면 암호화해 다시 쓴다. 하나라도 암호화하지 못하면 파일을 그대로 둔다(키는 계속 평문으로 쓴다). */
function migrateKeys() {
  try {
    const raw = JSON.parse(readFileSync(keyFile, "utf8"));
    if (seal(raw)) sealBroken = true;
    else writeKeyFile(raw);
  } catch (error) {
    sealBroken = true;
    console.error("키 파일 암호화 이전 실패:", error?.message ?? error);
  }
}

/** 풀지 못한 키를 한 번 알린다. 그 키는 없는 것으로 동작한다(실계좌 키면 주문이 나가지 않는다). */
function keyTrouble(paths, reason) {
  if (keyAlarm) return;
  keyAlarm = true;
  const body = `저장된 키(${paths.join(", ")})를 풀지 못해 그 키 없이 동작합니다(${reason}). 실계좌 거래 키가 들어 있으면 새 주문이 나가지 않고, 거래소에 걸어 둔 손절·익절은 그대로 작동합니다. 설정에서 키를 다시 넣어 주세요.`;
  console.error("ChartDesk 키 오류:", body);
  try {
    notifyLocal?.("ChartDesk 키 오류", body);
  } catch {}
  screenerBroadcast("ChartDesk 키 오류", body).catch(() => {});
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const bad = (message) => Object.assign(new Error(message), { status: 400 });

/**
 * 키 파일을 읽어 { keys, fromBak }로 돌려준다. 파일이 없을 때만 빈 키다.
 * 잠깐 잠겼거나(EBUSY) 쓰는 중에 읽힌 것은 200ms 간격으로 세 번까지 다시 읽고, 끝내 깨져 있으면 .bak에서 읽고 한 번 알린다.
 * 그래도 못 읽으면 던진다. 빈 키로 돌려주면 그 순간의 저장이 모든 키를 지운다.
 */
async function readKeyTree() {
  let error;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await pause(200);
    try {
      const keys = JSON.parse(await readFile(keyFile, "utf8")); if (!keys || typeof keys !== "object") throw new SyntaxError("키 파일 내용이 객체가 아닙니다"); // null을 빈 키로 읽어 덮어쓰지 않는다
      bakAlarm = false;
      return { keys, fromBak: false };
    } catch (failure) {
      if (failure?.code === "ENOENT") return { keys: {}, fromBak: false };
      error = failure;
    }
  }
  if (!(error instanceof SyntaxError)) throw new Error(`키 파일을 읽지 못했습니다: ${error?.message ?? error}`);
  let keys;
  try {
    keys = JSON.parse(await readFile(`${keyFile}.bak`, "utf8"));
  } catch {
    throw new Error(`키 파일이 깨졌고 백업도 읽지 못했습니다: ${error.message}`);
  }
  if (!bakAlarm) {
    bakAlarm = true;
    const body = "키 파일(ai-keys.json)이 깨져 직전 백업(.bak)에서 읽었습니다. 마지막으로 바꾼 설정 하나가 빠졌을 수 있으니 설정을 확인해 주세요.";
    console.error("ChartDesk 키 파일 오류:", body);
    try {
      notifyLocal?.("ChartDesk 키 파일 오류", body);
    } catch {}
    screenerBroadcast("ChartDesk 키 파일 오류", body).catch(() => {});
  }
  return { keys, fromBak: true };
}

// 키 파일을 읽고-고치고-쓰는 일은 한 줄로 세운다. 겹치면 늦게 쓴 쪽이 앞의 변경(예: /멈춤)을 옛 값으로 덮는다.
let keyTurn = Promise.resolve();
/** 최신 키 파일을 읽어 change(keys)로 고치고 쓴다. change가 던지면 쓰지 않는다. 네트워크 확인은 부르기 전에 끝낸다(안에서 updateKeys를 다시 부르면 멈춘다). */
export function updateKeys(change) {
  const run = keyTurn.then(async () => {
    const keys = await readKeys();
    const out = await change(keys);
    await writeKeys(keys);
    return out;
  });
  keyTurn = run.catch(() => {});
  return run;
}

export async function readKeys() {
  const { keys, fromBak } = await readKeyTree();
  if (!keys || typeof keys !== "object") return {};
  const leaves = secretLeaves(keys);
  if (!fromBak && protect && !sealBroken && leaves.some(([node, name]) => !node[name].startsWith(SEALED))) migrateKeys();
  const sealed = leaves.filter(([node, name]) => node[name].startsWith(SEALED));
  if (!sealed.length) return keys;
  const raw = structuredClone(keys), failed = new Map();
  for (const [node, name, path] of sealed) {
    try {
      if (!protect) throw new Error("이 실행 방식에서는 암호화된 키를 풀 수 없습니다");
      const value = protect.decrypt(node[name].slice(SEALED.length));
      if (typeof value !== "string" || !value) throw new Error("빈 값");
      node[name] = value;
    } catch (error) {
      // OKX 키 묶음이나 텔레그램 설정처럼 한 덩어리로 쓰는 값은 반쪽만 남지 않게 덩어리째 뺀다.
      const where = path.length > 2 ? path.slice(0, -1) : path;
      failed.set(where.join("."), { path: where, reason: name === "url" ? "웹훅 복호화 실패" : String(error?.message ?? error) });
    }
  }
  if (!failed.size) {
    keyAlarm = false;
    return keys;
  }
  const at = (tree, path) => path.reduce((node, name) => node?.[name], tree);
  const locked = [...failed.values()].map(({ path }) => ({ path, raw: at(raw, path) }));
  for (const { path } of locked) delete at(keys, path.slice(0, -1))[path.at(-1)];
  lockedOf.set(keys, locked);
  keyTrouble([...failed.keys()], [...failed.values()][0].reason);
  return keys;
}

async function readBody(req, limit = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("요청이 너무 큽니다");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** 회사마다 다른 오류 본문에서 사람이 읽을 문장을 꺼낸다. */
async function upstreamError(upstream) {
  const text = await upstream.text();
  try {
    const body = JSON.parse(text);
    const error = Array.isArray(body) ? body[0]?.error : body.error;
    // 디스코드는 오류를 error가 아니라 message에 담는다.
    return (typeof error === "string" ? error : error?.message) ?? (typeof body.message === "string" ? body.message : null) ?? text.slice(0, 300);
  } catch {
    return text.slice(0, 300) || upstream.statusText;
  }
}

async function handleAi(req, res, url) {
  // 다른 사이트의 페이지가 이 서버를 부르지 못하게 한다.
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
    sendJson(res, 403, { error: "허용되지 않은 출처입니다" });
    return;
  }
  const keys = await readKeys();
  const route = `${req.method} ${url.pathname}`;

  if (route === "GET /api/ai/status") {
    // CLI 상태 확인은 몇 초 걸릴 수 있어 한꺼번에 돌린다.
    const ids = Object.keys(ai);
    const found = await Promise.all(ids.map((id) => (Object.hasOwn(accounts, id) ? accountStatus(id) : null)));
    const status = {};
    ids.forEach((id, i) => {
      const key = typeof keys[id] === "string" ? keys[id] : "";
      status[id] = { connected: key.length > 0, hint: key ? `…${key.slice(-4)}` : "", account: found[i] };
    });
    sendJson(res, 200, status);
    return;
  }

  if (route === "POST /api/ai/login") {
    const { provider: id } = await readBody(req);
    if (!Object.hasOwn(accounts, id)) {
      sendJson(res, 400, { error: "계정으로 로그인할 수 없는 서비스입니다" });
      return;
    }
    if (!(await openLogin(id))) {
      sendJson(res, 400, { error: "로그인 창을 열지 못했습니다. 터미널에서 CLI를 직접 실행해 로그인하세요" });
      return;
    }
    sendJson(res, 200, { opened: true });
    return;
  }

  if (route === "POST /api/ai/key") {
    const { provider, key } = await readBody(req);
    if (!ai[provider] || typeof key !== "string") {
      sendJson(res, 400, { error: "잘못된 요청입니다" });
      return;
    }
    const connected = await updateKeys((fresh) => {
      if (key.trim()) fresh[provider] = key.trim();
      else delete fresh[provider], forget(fresh, provider);
      return Boolean(fresh[provider]);
    });
    sendJson(res, 200, { connected });
    return;
  }

  const provider = ai[route === "GET /api/ai/models" ? url.searchParams.get("provider") : undefined];
  if (route === "GET /api/ai/models" && url.searchParams.get("via") === "account") {
    const id = url.searchParams.get("provider");
    if (!Object.hasOwn(accounts, id)) sendJson(res, 400, { error: "계정으로 로그인할 수 없는 서비스입니다" });
    else sendJson(res, 200, { models: await accounts[id].models() });
    return;
  }
  if (route === "GET /api/ai/models") {
    const key = keys[url.searchParams.get("provider")];
    if (!provider || !key) {
      sendJson(res, 400, { error: "먼저 API 키를 연결하세요" });
      return;
    }
    const upstream = await fetch(provider.base + provider.modelsPath, { headers: provider.headers(key), signal: AbortSignal.timeout(20000) });
    if (!upstream.ok) {
      sendJson(res, upstream.status, { error: await upstreamError(upstream) });
      return;
    }
    sendJson(res, 200, { models: provider.models(await upstream.json()) });
    return;
  }

  if (route === "POST /api/ai/chat") {
    const body = await readBody(req);
    const target = ai[body.provider];
    const key = keys[body.provider];
    const valid =
      target &&
      typeof body.model === "string" &&
      body.model.length > 0 &&
      typeof body.system === "string" &&
      Array.isArray(body.messages) &&
      body.messages.every((message) => ["user", "assistant"].includes(message?.role) && typeof message.content === "string");
    if (!valid) {
      sendJson(res, 400, { error: "잘못된 요청입니다" });
      return;
    }
    if (body.via === "account") {
      const id = body.provider;
      if (!Object.hasOwn(accounts, id) || !(await accounts[id].models()).includes(body.model) || body.messages.length === 0) sendJson(res, 400, { error: "잘못된 요청입니다" });
      else await chatWithAccount(id, body, res);
      return;
    }
    if (!key) {
      sendJson(res, 400, { error: "먼저 API 키를 연결하세요" });
      return;
    }
    const request = target.chat(body);
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const upstream = await fetch(target.base + request.path, {
      method: "POST",
      headers: { ...target.headers(key), "content-type": "application/json" },
      body: JSON.stringify(request.body),
      signal: abort.signal,
    });
    if (!upstream.ok || !upstream.body) {
      sendJson(res, upstream.ok ? 502 : upstream.status, { error: await upstreamError(upstream) });
      return;
    }
    // 응답은 오는 대로 그대로 흘려보낸다. 해석은 브라우저가 한다.
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
    for await (const chunk of upstream.body) res.write(chunk);
    res.end();
    return;
  }

  sendJson(res, 404, { error: "없는 주소입니다" });
}

// ---------- 장외 시간 거래량 (선택) ----------
// Yahoo는 장전·장후 봉의 거래량을 주지 않는다. local/tv-feed.mjs가 있으면 그 구간의 거래량을 받아 채운다.
// 공식 API가 아니어서 저장소에는 넣지 않았다. 없으면 장외 봉은 거래량 없이 그린다.
const extendedFeed = await import("./local/tv-feed.mjs").catch((error) => {
  if (error?.code === "ERR_MODULE_NOT_FOUND") return null;
  throw error;
});

// ---------- 메시지 알림 (텔레그램, 디스코드, 차트 전용 웹훅) ----------
import { sendChartWebhook, validChartWebhook } from "./desktop/chart-webhook.mjs";
// 봇 토큰과 웹후크 주소는 AI 키와 같은 파일(ai-keys.json의 notify)에만 두고 화면으로 돌려보내지 않는다.
// 주소는 시험용 서버로 바꿀 수 있다.
const TELEGRAM_BASE = process.env.CHARTDESK_TELEGRAM_BASE ?? "https://api.telegram.org";
const DISCORD_BASES = process.env.CHARTDESK_DISCORD_BASE ? [process.env.CHARTDESK_DISCORD_BASE] : ["https://discord.com", "https://discordapp.com"];
const TELEGRAM_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
// 알림이 한꺼번에 쏟아져도 메시지 서비스에서 막히지 않게 1분에 보낼 수 있는 수를 제한한다.
const NOTIFY_PER_MINUTE = 20;
let notifySent = [];

const notifyOf = (keys) => (keys.notify && typeof keys.notify === "object" ? keys.notify : {});
const hint = (text) => (text ? `…${text.slice(-4)}` : "");
const validWebhook = (url) => typeof url === "string" && DISCORD_BASES.some((base) => url.startsWith(`${base}/api/webhooks/`));

function notifyStatus(notify) {
  const telegram = notify.telegram ?? {};
  return {
    telegram: { connected: Boolean(telegram.token && telegram.chatId), token: Boolean(telegram.token), hint: hint(telegram.token), chatId: telegram.chatId ?? "", chatName: telegram.chatName ?? "" },
    discord: { connected: Boolean(notify.discord?.webhook), hint: hint(notify.discord?.webhook) },
    webhook: { connected: Boolean(notify.webhook?.url), hint: notify.webhook?.url ? "••••" : "", supported: Boolean(protect) },
  };
}

// 서비스가 거절한 것(잘못된 토큰·대화방 등 4xx)은 다시 보내도 안 되므로 permanent로 표시한다. 끊김·시간 초과·429·5xx는 나중에 다시 보낸다.
const refused = (status, message) => Object.assign(new Error(message), { permanent: status >= 400 && status < 500 && status !== 408 && status !== 429 });

/** 메시지 서비스 하나에 보낸다. 실패하면 사람이 읽을 이유를 던진다. */
async function deliver(channel, notify, text, extra = {}) {
  if (channel === "telegram") {
    const { token, chatId } = notify.telegram;
    const upstream = await fetch(`${TELEGRAM_BASE}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true, ...extra }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await upstream.json().catch(() => ({}));
    if (!upstream.ok || body.ok === false) throw refused(upstream.status, body.description ?? `HTTP ${upstream.status}`);
    return;
  }
  const upstream = await fetch(notify.discord.webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: text, username: "ChartDesk", allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!upstream.ok) throw refused(upstream.status, await upstreamError(upstream));
}

/** 사진 한 장(PNG)을 설명과 함께 보낸다. */
async function deliverPhoto(channel, notify, { png, caption }) {
  const form = new FormData(), file = new Blob([png], { type: "image/png" });
  if (channel === "telegram") {
    form.append("chat_id", notify.telegram.chatId);
    form.append("caption", caption.slice(0, 1000));
    form.append("photo", file, "chart.png");
    const upstream = await fetch(`${TELEGRAM_BASE}/bot${notify.telegram.token}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
    const body = await upstream.json().catch(() => ({}));
    if (!upstream.ok || body.ok === false) throw refused(upstream.status, body.description ?? `HTTP ${upstream.status}`);
    return;
  }
  form.append("payload_json", JSON.stringify({ content: caption.slice(0, 1900), username: "ChartDesk", allowed_mentions: { parse: [] } }));
  form.append("files[0]", file, "chart.png");
  const upstream = await fetch(notify.discord.webhook, { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
  if (!upstream.ok) throw refused(upstream.status, await upstreamError(upstream));
}

/** 긴 글을 줄 경계에서 size자 이하 조각으로 나눈다(한 줄이 더 길면 그 줄만 자른다). */
export function chunks(text, size) {
  const parts = [];
  let part = "";
  for (const line of text.split("\n")) {
    for (let piece = line; ; piece = piece.slice(size)) {
      const head = piece.slice(0, size);
      if (part && part.length + 1 + head.length > size) parts.push(part), (part = "");
      part = part ? `${part}\n${head}` : head;
      if (piece.length <= size) break;
    }
  }
  return [...parts, part];
}

/**
 * 설정된 곳마다 보내고 결과를 { telegram: 'ok' | 'off' | 오류 문장, discord: … }로 돌려준다. photos: [{ png, caption }](또는 그 Promise)는 글 뒤에 사진으로.
 * lost 배열을 주면 나중에 다시 보낼 만한 못 보낸 글을 { channel, text }로 담는다(사진은 설명만).
 */
export async function broadcast(notify, title, body, photos = [], lost = null) {
  const full = `${title ? `${title}\n` : ""}${body}`;
  const status = notifyStatus(notify);
  const result = {};
  await Promise.all(["telegram", "discord"].map(async (channel) => {
    if (!status[channel].connected) {
      result[channel] = "off";
      return;
    }
    // 매수 건마다 여러 줄이라 길어진다. 텔레그램은 4096자, 디스코드는 2000자까지 받는다.
    const parts = chunks(full, CHUNK[channel]);
    let sent = 0;
    try {
      for (; sent < parts.length; sent += 1) await deliver(channel, notify, parts[sent]);
      // 사진이 안 가도 글은 이미 갔으니 성공으로 두고 이유만 덧붙인다.
      for (const photo of await photos) {
        await deliverPhoto(channel, notify, photo).catch((error) => {
          console.error("사진 전송:", error?.message ?? error);
          if (!error?.permanent) lost?.push({ channel, text: `(사진은 못 보냄) ${photo.caption}` });
        });
      }
      result[channel] = "ok";
    } catch (error) {
      result[channel] = String(error?.message ?? error);
      // 이미 간 조각은 빼고 남은 조각만 보관한다.
      if (!error?.permanent) for (const text of parts.slice(sent)) lost?.push({ channel, text });
    }
  }));
  return result;
}

// 일반 차트 알림과 테스트에서만 호출한다. 주문·스크리너·개인 신호와 재전송은 기존 채널만 쓴다.
export async function broadcastChartAlert(notify, title, message) {
  const [result, webhook] = await Promise.all([
    broadcast(notify, title, message),
    sendChartWebhook(notify.webhook?.url, title, message),
  ]);
  return { ...result, webhook };
}

// 창에서 보낸 이벤트와 서버가 직접 감지한 이벤트는 같은 발송 제한을 적용한다.
function takeNotifySlot() {
  const now = Date.now();
  notifySent = notifySent.filter((time) => now - time < 60_000);
  if (notifySent.length >= NOTIFY_PER_MINUTE) return false;
  notifySent.push(now);
  return true;
}

let alertMonitor, alertTimer;
async function deliverChartEvent(message, { background, remote }) {
  if (background) notifyLocal?.("ChartDesk 알림", message);
  if (!remote) return;
  const notify = notifyOf(await readKeys());
  if (!Object.values(notifyStatus(notify)).some(channel => channel.connected)) return;
  if (!takeNotifySlot()) throw new Error("전송 제한");
  const result = await broadcastChartAlert(notify, "🔔 ChartDesk 알림", message);
  if (Object.values(result).some(status => status !== "ok" && status !== "off")) throw new Error("알림 전송 실패");
}

// ---------- 못 보낸 알림 ----------
// 다시 보내도 끝내 못 간 알림은 키 파일 옆 notify-queue.json에 { telegram: [{ at, text }], discord: […] }로 두고,
// 1분마다(그리고 다른 알림이 간 직후) 오래된 것부터 `(지연 전송 · 원래 HH:MM)`을 붙여 다시 보낸다.
const CHUNK = { telegram: 4000, discord: 1900 };
const QUEUE_MAX = 200;
const QUEUE_KEEP = 24 * 3600_000;
const queueFile = () => join(dirname(keyFile), "notify-queue.json");
// 읽고-고치고-쓰는 일이 겹치지 않게 한 줄로 세운다.
let queueTurn = Promise.resolve();
const inTurn = (work) => (queueTurn = queueTurn.then(work, work));

async function loadQueue() {
  try {
    const queue = JSON.parse(await readFile(queueFile(), "utf8"));
    return queue && typeof queue === "object" ? queue : {};
  } catch {
    return {};
  }
}
async function saveQueue(queue) {
  const file = queueFile(), temp = `${file}.tmp`, text = JSON.stringify(queue, null, 2);
  await writeFile(temp, text);
  await swapIn(temp, file, text);
}

/** 못 보낸 글 [{ channel, text }]을 보관한다. 채널마다 200개까지, 넘치면 오래된 것부터 버린다. */
export function queueNotices(items, now = Date.now()) {
  if (!items.length) return Promise.resolve();
  return inTurn(async () => {
    const queue = await loadQueue();
    for (const { channel, text } of items) {
      if (!Object.hasOwn(CHUNK, channel) || !text) continue;
      queue[channel] = [...(Array.isArray(queue[channel]) ? queue[channel] : []), { at: now, text }].slice(-QUEUE_MAX);
    }
    await saveQueue(queue);
  }).catch((error) => console.error("알림 보관:", error?.message ?? error));
}

/** 보관한 알림을 채널마다 순서대로 다시 보낸다. 24시간 지난 것은 버리고, 또 끊겨 있으면 거기서 멈춰 다음에 이어 보낸다. */
export function flushNotifyQueue(now = Date.now()) {
  return inTurn(async () => {
    const queue = await loadQueue();
    if (!Object.keys(CHUNK).some((channel) => queue[channel]?.length)) return;
    const notify = notifyOf(await readKeys()), status = notifyStatus(notify);
    for (const channel of Object.keys(CHUNK)) {
      const list = (Array.isArray(queue[channel]) ? queue[channel] : []).filter((item) => now - item.at < QUEUE_KEEP);
      // 연결을 지웠으면 24시간이 지날 때까지 두기만 한다.
      while (status[channel].connected && list.length) {
        const { at, text } = list[0], time = new Date(at);
        const stamp = `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
        try {
          await deliver(channel, notify, `(지연 전송 · 원래 ${stamp})\n${text}`);
        } catch (error) {
          if (!error?.permanent) break;
          console.error("지연 알림을 버립니다:", error?.message ?? error);
        }
        list.shift();
      }
      queue[channel] = list;
    }
    await saveQueue(queue);
  }).catch((error) => console.error("지연 알림 전송:", error?.message ?? error));
}

export async function handleNotify(req, res, url) {
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
    sendJson(res, 403, { error: "허용되지 않은 출처입니다" });
    return;
  }
  const keys = await readKeys();
  const notify = notifyOf(keys);
  const route = `${req.method} ${url.pathname}`;

  if (route === "GET /api/notify/status") {
    sendJson(res, 200, notifyStatus(notify));
    return;
  }

  // 빈 문자열은 지우기, 보내지 않은 칸은 그대로 둔다. 최신 파일을 다시 읽어 보낸 칸만 고친다.
  if (route === "POST /api/notify/config") {
    let status;
    try {
      const body = await readBody(req, 10_000).catch(() => { throw bad("알림 설정 요청이 올바르지 않습니다"); });
      if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("알림 설정 요청이 올바르지 않습니다");
      let chartUrl;
      if (body.webhook !== undefined) {
        if (typeof body.webhook?.url !== "string") throw bad("웹훅 주소를 확인해 주세요");
        chartUrl = body.webhook.url.trim();
        if (chartUrl && !protect) throw bad("웹훅 주소를 보호할 수 없습니다");
        // DNS 조회 중에는 다른 키 설정 저장을 막지 않는다.
        if (chartUrl && !await validChartWebhook(chartUrl)) throw bad("공인 HTTPS 웹훅 주소를 확인해 주세요");
      }
      status = await updateKeys((keys) => {
        const notify = notifyOf(keys);
        if (body.telegram && typeof body.telegram === "object") {
          const { token, chatId } = body.telegram;
          notify.telegram ??= {};
          if (typeof token === "string") {
            const value = token.trim();
            if (value && !TELEGRAM_TOKEN.test(value)) throw bad("텔레그램 봇 토큰 모양이 아닙니다 (예: 123456789:AA…)");
            // 다른 봇으로 바꾸면 그 봇이 찾은 대화 이름은 맞지 않는다.
            if (value !== notify.telegram.token) delete notify.telegram.chatName;
            if (value) notify.telegram.token = value;
            else delete notify.telegram.token, forget(keys, "notify.telegram");
          }
          if (typeof chatId === "string" || typeof chatId === "number") {
            const id = String(chatId).trim();
            if (id && !/^-?\d+$|^@\w{4,}$/.test(id)) throw bad("채팅 ID는 숫자(또는 @채널이름)입니다");
            if (id !== notify.telegram.chatId) delete notify.telegram.chatName;
            if (id) notify.telegram.chatId = id;
            else delete notify.telegram.chatId;
          }
          if (!notify.telegram.token && !notify.telegram.chatId) delete notify.telegram;
        }
        if (body.discord && typeof body.discord === "object" && typeof body.discord.webhook === "string") {
          const webhook = body.discord.webhook.trim();
          if (webhook && !validWebhook(webhook)) throw bad("디스코드 웹후크 주소가 아닙니다 (https://discord.com/api/webhooks/…)");
          if (webhook) notify.discord = { webhook };
          else delete notify.discord, forget(keys, "notify.discord");
        }
        if (chartUrl !== undefined) {
          if (chartUrl) notify.webhook = { url: chartUrl };
          else delete notify.webhook, forget(keys, "notify.webhook");
        }
        keys.notify = notify;
        return notifyStatus(notify);
      });
    } catch (error) {
      if (!error?.status) throw error;
      sendJson(res, error.status, { error: error.message });
      return;
    }
    sendJson(res, 200, status);
    return;
  }

  // 텔레그램에서 봇에게 아무 메시지나 보낸 뒤 부르면, 가장 최근에 말을 건 대화를 채팅 ID로 저장한다.
  if (route === "POST /api/notify/telegram/find-chat") {
    const token = notify.telegram?.token;
    if (!token) {
      sendJson(res, 400, { error: "먼저 봇 토큰을 저장하세요" });
      return;
    }
    const upstream = await fetch(`${TELEGRAM_BASE}/bot${token}/getUpdates?limit=50`, { signal: AbortSignal.timeout(10_000) });
    const body = await upstream.json().catch(() => ({}));
    if (!upstream.ok || body.ok === false) {
      sendJson(res, 502, { error: body.description ?? `HTTP ${upstream.status}` });
      return;
    }
    const chats = (body.result ?? []).map((update) => (update.message ?? update.channel_post ?? update.my_chat_member)?.chat).filter(Boolean);
    const chat = chats[chats.length - 1];
    if (!chat) {
      sendJson(res, 404, { error: "봇이 받은 메시지가 없습니다. 텔레그램에서 봇에게 아무 메시지나 보낸 뒤 다시 누르세요" });
      return;
    }
    try {
      sendJson(res, 200, await updateKeys((keys) => {
        const fresh = notifyOf(keys);
        // 찾는 사이에 토큰을 바꾸거나 지웠으면 그 봇의 대화를 저장하지 않는다.
        if (fresh.telegram?.token !== token) throw bad("찾는 사이에 봇 토큰이 바뀌었습니다. 다시 눌러 주세요");
        fresh.telegram.chatId = String(chat.id);
        fresh.telegram.chatName = chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "");
        keys.notify = fresh;
        return notifyStatus(fresh);
      }));
    } catch (error) {
      if (!error?.status) throw error;
      sendJson(res, error.status, { error: error.message });
    }
    return;
  }

  if (route === "POST /api/notify/send" || route === "POST /api/notify/test") {
    const test = route.endsWith("/test");
    const body = test ? {} : await readBody(req, 20_000);
    const message = test ? "ChartDesk 알림이 여기로 옵니다." : typeof body.body === "string" ? body.body.trim() : "";
    if (!message) {
      sendJson(res, 400, { error: "보낼 내용이 없습니다" });
      return;
    }
    if (!takeNotifySlot()) {
      sendJson(res, 429, { error: "1분에 보낼 수 있는 알림 수를 넘었습니다" });
      return;
    }
    const title = test ? "ChartDesk 테스트" : typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 100) : "ChartDesk 알림";
    sendJson(res, 200, await broadcastChartAlert(notify, title, message));
    return;
  }

  sendJson(res, 404, { error: "없는 주소입니다" });
}

// ---------- 주식선물 스크리너 ----------
// 설정과 OKX 모의투자 키는 ai-keys.json의 screener에, 보유·기록은 같은 폴더의 screener-state.json에 둔다. 키는 화면으로 돌려보내지 않는다.
const stateFile = () => join(dirname(keyFile), "screener-state.json");
const screenerOf = (keys) => (keys.screener && typeof keys.screener === "object" ? keys.screener : {});
// 장부(보유·주문 정보)는 깨지면 실계좌 포지션을 잃으므로 임시 파일에 쓰고 바꿔 끼우며, 직전 것을 .bak으로 둔다.
// 읽지 못하면 빈 장부로 다시 시작하지 않고 멈춘 뒤 한 번 알린다.
let stateAlarm = false;
async function loadScreenerState() {
  const file = stateFile();
  let firstError = null;
  for (const path of [file, `${file}.bak`]) {
    try {
      const state = JSON.parse(await readFile(path, "utf8"));
      if (path !== file) console.error("장부 파일을 못 읽어 백업으로 읽었습니다:", firstError?.message);
      return state;
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError?.code === "ENOENT" && !existsSync(`${file}.bak`)) return {}; // 처음 켬
  if (!stateAlarm) {
    stateAlarm = true;
    screenerBroadcast("ChartDesk 장부 파일 오류", `screener-state.json을 읽지 못해 신호 처리와 자동매매를 멈췄습니다(${firstError?.message}). 거래소에 걸린 손절·익절은 그대로 작동합니다. 파일을 확인해 주세요.`).catch(() => {});
  }
  throw new Error(`장부 파일을 읽지 못했습니다: ${firstError?.message}`);
}
/**
 * 임시 파일을 제자리로 바꿔 끼운다. 윈도우에서는 다른 곳(백신·백업 등)이 파일을 잡은 순간 EPERM이 난다.
 * 그때는 잠깐씩 세 번 다시 해 보고, 그래도 안 되면 키 파일처럼 바로 덮어쓴다(저장을 못 하면 방금 낸 주문이 장부에서 빠진다).
 */
export async function swapIn(temp, file, text, move = rename) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await move(temp, file);
      return;
    } catch (error) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(error?.code)) throw error;
      if (attempt < 3) {
        await pause(100);
        continue;
      }
      await writeFile(file, text);
      await rm(temp, { force: true });
      return;
    }
  }
}
async function saveScreenerState(state) {
  const file = stateFile(), temp = `${file}.tmp`, text = JSON.stringify(state, null, 2);
  await writeFile(temp, text);
  if (existsSync(file)) await copyFile(file, `${file}.bak`);
  await swapIn(temp, file, text);
  stateAlarm = false;
}
let notifyLocal = null;
let renderImage = null;
const screener = personal && createScreener({
  settings: async () => screenerOf(await readKeys()),
  loadState: loadScreenerState,
  saveState: saveScreenerState,
  broadcast: (title, body, photos) => screenerBroadcast(title, body, photos),
  notifyLocal: (title, body) => notifyLocal?.(title, body),
  // 데스크톱 앱에서만 SVG를 PNG로 바꿀 수 있다. 브라우저용 node 실행에서는 사진 없이 글만 보낸다.
  renderImage: (svg) => (renderImage ? renderImage(svg) : Promise.reject(new Error("그림 변환기가 없습니다"))),
});

let retryWaits = [10_000, 60_000];
/**
 * 첫 전송 결과만 기다려 돌려준다. 스크리너는 이 알림을 매매 순서(serial) 안에서 기다리므로, 여기서 70초를 붙잡으면 그동안 청산·진입이 밀린다.
 * 아무 데도 못 갔으면 뒤에서 10초, 60초 뒤 남은 조각만 다시 보내고, 끝내 못 간 것은 보관한다.
 */
async function screenerBroadcast(title, body, photos = []) {
  const notify = notifyOf(await readKeys());
  const lost = [];
  const result = await broadcast(notify, title, body, photos, lost);
  const states = Object.values(result);
  // 보낸 결과를 남겨서 알림이 왜 안 왔는지 나중에 확인할 수 있게 한다.
  const log = (note, value) => appendFile(join(dirname(keyFile), "notify-log.txt"), `${new Date().toISOString()} ${title}${note} ${JSON.stringify(value)}\n`).catch(() => {});
  if (states.includes("ok") || !lost.length) {
    // 한 곳이라도 갔으면 중복을 피하려고 다시 보내지 않고 못 간 것만 보관한다. 통신이 돌아온 것이니 밀린 것도 바로 보낸다.
    await queueNotices(lost);
    if (states.includes("ok")) flushNotifyQueue();
  } else retryLater(notify, lost, photos, log).catch((error) => console.error("알림 재전송:", error?.message ?? error));
  await log("", result);
  return result;
}

/** 못 간 조각 [{ channel, text }]만 채널별 순서대로 다시 보낸다. 글이 다 간 채널에는 처음에 못 보낸 사진도 보낸다. */
async function retryLater(notify, lost, photos, log) {
  let left = lost;
  const waiting = new Set(lost.map((item) => item.channel));
  for (const wait of retryWaits) {
    await new Promise((done) => setTimeout(done, wait).unref());
    const still = [], down = new Set();
    for (const item of left) {
      // 한 채널의 조각은 순서대로 가야 하니 하나가 막히면 그 채널의 나머지는 다음 차례로 미룬다.
      if (down.has(item.channel)) still.push(item);
      else {
        try {
          await deliver(item.channel, notify, item.text);
        } catch (error) {
          if (error?.permanent) console.error("알림을 버립니다:", error?.message ?? error);
          else down.add(item.channel), still.push(item);
        }
      }
    }
    for (const channel of [...waiting].filter((name) => !down.has(name))) {
      waiting.delete(channel);
      for (const photo of await photos) await deliverPhoto(channel, notify, photo).catch((error) => console.error("사진 전송:", error?.message ?? error));
    }
    left = still;
    if (!left.length) break;
  }
  await queueNotices(left);
  if (!left.length) flushNotifyQueue();
  await log(" (다시 보냄)", { left: left.length });
}

/** 새 버전을 내려받아 준비됐다고 버전마다 한 번 알린다. 다시 켜는 것은 사용자가 한다(포지션을 든 채 저절로 꺼지지 않게). */
let updateTold = "";
export async function announceUpdateReady(version) {
  if (!version || updateTold === version) return null;
  updateTold = version;
  return screenerBroadcast("ChartDesk 업데이트", `새 버전 ${version} 준비됨 · 앱을 다시 켜야 적용됩니다.`);
}

/** 생존 신호: 설정한 주소(healthchecks.io 등)를 부른다. 앱이나 PC가 꺼져 핑이 끊기면 그 서비스가 알려 준다. 실패는 적어만 둔다. */
export async function pingHealth() {
  try {
    const url = screenerOf(await readKeys()).healthcheckUrl;
    if (typeof url !== "string" || !url.startsWith("https://")) return false;
    const upstream = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
    return true;
  } catch (error) {
    console.error("생존 신호:", error?.message ?? error);
    return false;
  }
}

/** 실계좌 자동매매를 켜고 끌 때 텔레그램·디스코드로 알린다. */
function announceLive(on, lines = []) {
  const body = on
    ? `▶ 실계좌 자동매매 켬\n새 신호부터 OKX 실계좌로 전략 비중대로 주문합니다. 안전장치: 1회 최대 자산의 ${LIVE_LIMITS.maxEntry * 100}%, 하루 확정 손실이 자산의 ${LIVE_LIMITS.dailyLoss * 100}%면 그날 새 진입을 멈춥니다.\n키 권한은 읽기+거래뿐이라 출금·이체는 할 수 없습니다.`
    : ["■ 실계좌 자동매매 멈춤", "새 진입을 하지 않습니다. 거래소에 걸어 둔 손절·익절은 그대로 둡니다.", ...lines].join("\n");
  return screenerBroadcast("ChartDesk 실계좌", body);
}

// ---------- 텔레그램 원격 조작 ----------
// 알림을 받는 개인 대화(chatId, 1:1 대화만)에서 온 명령만 받는다. 앱이 꺼져 있던 동안 쌓인 5분 넘은 명령은 실행하지 않는다.
// 정리는 실수로 누르지 않게 2분 안에 /정리확인을 한 번 더 보내야 한다. 데스크톱 앱에서만 돈다.
export const TELEGRAM_HELP = ["ChartDesk 명령", "/현황 · 지금 실계좌 자산·보유·손익", "/멈춤 · 실계좌 새 진입을 멈춤(포지션과 손절·익절은 그대로)", "/시작 · 실계좌 자동매매를 다시 켬(거래 키가 있어야 함)", "/정리 · 앱이 연 실계좌 포지션을 시장가로 정리(확인 한 번 더)", "/재개 · 낙폭 차단기만 풀고 고점을 지금 자산으로 다시 잡음(자동매매를 켜지는 않음)", "/주간 · 지난 7일 실거래 대 백테스트", "/도움 · 이 목록"].join("\n");
const COMMANDS = { "/현황": "status", "/status": "status", "/멈춤": "stop", "/stop": "stop", "/시작": "on", "/on": "on", "/정리": "close", "/close": "close", "/정리확인": "confirm", "/confirm": "confirm", "/재개": "resume", "/resume": "resume", "/주간": "weekly", "/weekly": "weekly", "/도움": "help", "/help": "help", "/start": "help" };
// 텔레그램 입력창의 명령 목록(영문 이름만 등록할 수 있다)과 답장에 붙이는 고정 버튼.
const TELEGRAM_MENU = [["status", "현황 · 실계좌 자산·보유·손익"], ["stop", "멈춤 · 실계좌 새 진입 멈춤"], ["on", "시작 · 실계좌 자동매매 켜기"], ["close", "정리 · 실계좌 포지션 시장가 정리(확인 한 번 더)"], ["resume", "재개 · 낙폭 차단기 풀기"], ["weekly", "주간 · 지난 7일 실거래 대 백테스트"], ["help", "도움 · 명령 목록"]];
const TELEGRAM_KEYBOARD = { reply_markup: { keyboard: [["/현황", "/주간"], ["/멈춤", "/시작", "/도움"]], resize_keyboard: true } };
let closeAsked = 0;

/** 실계좌 자동매매를 켜고 끈다. 거래 키가 없으면 켜지지 않는다. { was: 전에 켜져 있었나, on: 지금 켜졌나, config } */
function setLiveTrading(on) {
  return updateKeys((keys) => {
    const config = screenerOf(keys), was = Boolean(config.liveTrading);
    config.liveTrading = on && Boolean(config.okxTrade);
    keys.screener = config;
    return { was, on: config.liveTrading, config };
  });
}

/** 진입 1회 금액 한 줄(실계좌 자산을 읽는다). 못 읽어도 명령은 이미 처리됐으니 이유만 적는다. */
async function previewLine(config) {
  const view = await livePreview(config).catch((error) => ({ error: String(error?.message ?? error) }));
  if (!view.stock) return `진입 금액을 읽지 못했습니다(${view.error ?? "자산 없음"}).`;
  const usdt = (amount) => `${Math.round(amount)} USDT`;
  return `진입 1회 금액: 주식 약 ${usdt(view.stock.perEntry)}${view.coin ? ` · 코인 약 ${usdt(view.coin.perEntry)}` : ""} (자산 ${usdt(view.equity)})`;
}

/** 명령 하나를 처리하고 답할 글을 돌려준다(현황·멈춤·정리는 그 결과 알림이 따로 가므로 짧게). */
export async function telegramCommand(text, now = Date.now()) {
  const action = COMMANDS[String(text).trim().split(/\s+/)[0].replace(/@\w+$/, "").toLowerCase()];
  if (action === "status") {
    await screener.brief(now, { force: true });
    return null;
  }
  if (action === "stop") {
    const { was } = await setLiveTrading(false);
    if (was) await announceLive(false, ["텔레그램 /멈춤으로 멈췄습니다. 포지션 정리는 /정리 · 다시 켜려면 /시작"]);
    return was ? null : "실계좌 자동매매는 이미 꺼져 있습니다. 다시 켜려면 /시작";
  }
  if (action === "on") {
    const { was, on, config } = await setLiveTrading(true);
    if (!on) return "실계좌 거래 키가 없어(또는 풀지 못해) 켤 수 없습니다. 앱 설정에서 OKX 거래 키(읽기+거래)를 먼저 넣어 주세요.";
    if (!was) await announceLive(true);
    return [
      was ? "실계좌 자동매매는 이미 켜져 있습니다." : "실계좌 자동매매를 켰습니다.",
      await previewLine(config),
      ...(config.enabled ? [] : ["⚠️ 스크리너가 꺼져 있어 신호를 확인하지 않습니다. 앱 설정에서 스크리너를 켜야 주문이 나갑니다."]),
      "멈추려면 /멈춤",
    ].join("\n");
  }
  if (action === "close") {
    const state = await loadScreenerState();
    const count = [...(state.positions ?? []), ...(state.coin?.positions ?? []), ...(state.coin?.pending ?? [])].filter((p) => p.demo?.acct === "live" || [p.added, ...(p.adds ?? [])].some((a) => a?.demo?.acct === "live")).length + (state.hedge?.open?.demo?.acct === "live" ? 1 : 0);
    if (!count) return "앱이 연 실계좌 포지션이 없습니다.";
    closeAsked = now;
    return `앱이 연 실계좌 포지션·대기 주문 ${count}개를 시장가로 정리하고 자동매매를 멈춥니다. 맞으면 2분 안에 /정리확인 을 보내세요.`;
  }
  if (action === "confirm") {
    if (!closeAsked || now - closeAsked > 2 * 60_000) return "확인할 정리 요청이 없습니다. 먼저 /정리 를 보내세요.";
    closeAsked = 0;
    await setLiveTrading(false);
    const lines = await screener.stopLive({ closeAll: true });
    await announceLive(false, ["텔레그램 /정리확인으로 정리했습니다.", ...lines]);
    return null;
  }
  if (action === "weekly") {
    await screener.weekly(now, { force: true });
    return null;
  }
  if (action === "resume") {
    await screener.resetBreaker(); // 결과 알림은 따로 간다. 실패하면 던져서 이유를 답장한다
    return `낙폭 차단기만 풀었습니다 · 자동매매는 지금 ${screenerOf(await readKeys()).liveTrading ? "켜짐" : "꺼짐(켜려면 /시작)"}`;
  }
  return TELEGRAM_HELP;
}

const telegramCall = async (token, method, init = {}) => {
  const upstream = await fetch(`${TELEGRAM_BASE}/bot${token}/${method}`, { signal: AbortSignal.timeout(10_000), ...init });
  const body = await upstream.json().catch(() => ({}));
  if (!upstream.ok || body.ok === false) throw refused(upstream.status, body.description ?? `HTTP ${upstream.status}`);
  return body.result;
};

/**
 * 앱을 켤 때 쌓여 있던 업데이트를 버리고 다음에 받을 offset을 돌려준다(offset=-1은 마지막 하나만 주고 그 앞은 지운다).
 * 끄기 직전에 처리한 명령은 텔레그램에 확인이 안 가 있어서, 그냥 0부터 받으면 5분 안의 /재개·/멈춤·/시작이 한 번 더 실행된다.
 */
export async function telegramStartOffset(token) {
  const last = (await telegramCall(token, "getUpdates?offset=-1&timeout=0") ?? []).at(-1);
  return last ? last.update_id + 1 : 0;
}

/** 입력창의 "/" 목록에 영문 별칭을 한글 설명과 함께 올린다. */
export function registerTelegramCommands(token) {
  return telegramCall(token, "setMyCommands", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commands: TELEGRAM_MENU.map(([command, description]) => ({ command, description })) }),
  });
}

async function pollTelegram() {
  let offset = 0, ready = "";
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  for (;;) {
    try {
      const notify = notifyOf(await readKeys()), tg = notify.telegram;
      if (!tg?.token || !tg?.chatId) {
        await wait(60_000);
        continue;
      }
      // 켠 직후(또는 봇을 바꾼 직후) 한 번: 밀린 업데이트를 버리고 명령 목록을 올린다.
      if (ready !== tg.token) {
        offset = await telegramStartOffset(tg.token);
        ready = tg.token;
        registerTelegramCommands(tg.token).catch((error) => console.error("텔레그램 명령 목록:", error?.message ?? error));
      }
      const upstream = await fetch(`${TELEGRAM_BASE}/bot${tg.token}/getUpdates?timeout=50&offset=${offset}&allowed_updates=${encodeURIComponent('["message"]')}`, { signal: AbortSignal.timeout(65_000) });
      const body = await upstream.json().catch(() => ({}));
      if (!upstream.ok || body.ok === false) throw refused(upstream.status, body.description ?? `HTTP ${upstream.status}`);
      for (const update of body.result ?? []) {
        offset = update.update_id + 1;
        const message = update.message;
        if (!message || message.chat?.type !== "private" || String(message.chat.id) !== String(tg.chatId) || typeof message.text !== "string") continue;
        if (!message.text.startsWith("/") || Date.now() - message.date * 1000 > 5 * 60_000) continue;
        const reply = await telegramCommand(message.text).catch((error) => `명령을 처리하지 못했습니다: ${error.message}`);
        if (reply) await deliver("telegram", notify, reply, TELEGRAM_KEYBOARD).catch((error) => console.error("텔레그램 답장:", error?.message ?? error));
      }
    } catch (error) {
      console.error("텔레그램 명령 확인:", error?.message ?? error);
      await wait(30_000);
    }
  }
}

async function screenerStatus(config) {
  const state = await loadScreenerState();
  const telegram = notifyOf(await readKeys()).telegram;
  return {
    // lastTick·nextStock·nextCoinBar(ms), holdings, perf, weeklyText: screener.status() 참고.
    ...(await screener.status(config, state)),
    // 처음 설정 체크리스트용.
    checks: { telegram: Boolean(telegram?.token && telegram?.chatId), tradeKey: Boolean(config.okxTrade?.key), screener: Boolean(config.enabled), live: Boolean(config.liveTrading) },
    enabled: Boolean(config.enabled),
    preset: PRESETS[config.preset] ? config.preset : "balanced",
    // maxExposure: VIX 확대일 주식·하락장 숏까지 넣은 최대 명목 노출(자산 배수). 화면 카드가 이 값을 쓴다.
    presets: Object.fromEntries(Object.entries(PRESETS).map(([id, p]) => [id, { ...p, maxExposure: exposureOf(p) }])),
    strategies: STRATEGIES,
    sectors: SECTORS,
    demoTrading: Boolean(config.demoTrading),
    okx: { connected: Boolean(config.okx?.key && config.okx?.secret && config.okx?.passphrase), hint: hint(config.okx?.key) },
    okxRead: { connected: Boolean(config.okxRead?.key) },
    liveTrading: Boolean(config.liveTrading),
    okxTrade: { connected: Boolean(config.okxTrade?.key), hint: hint(config.okxTrade?.key) },
    liveLimits: LIVE_LIMITS,
    // 실계좌로 주문해 둔 장부 항목 수(주식·코인 보유와 대기 지정가). 자동매매를 꺼도 0보다 크면 정리할 것이 남아 있다.
    livePositions: [...(state.positions ?? []), ...(state.coin?.positions ?? []), ...(state.coin?.pending ?? [])].filter((p) => p.demo?.acct === "live" || [p.added, ...(p.adds ?? [])].some((a) => a?.demo?.acct === "live")).length + (state.hedge?.open?.demo?.acct === "live" ? 1 : 0),
    exposure: typeof config.exposure === "number" ? config.exposure : "full",
    exposures: EXPOSURES,
    healthcheckUrl: typeof config.healthcheckUrl === "string" ? config.healthcheckUrl : "",
    lastDay: state.lastDay ?? null,
    lastRun: state.lastRun ?? null,
    positions: state.positions ?? [],
    history: (state.history ?? []).slice(-50),
    lastReport: state.lastReport ?? "",
    journal: (state.journal ?? []).slice(-50).reverse(),
    breaker: breakerView(config, state),
    coin: { lastBar: state.coin?.lastBar ?? null, positions: state.coin?.positions ?? [], pending: state.coin?.pending ?? [], lastReport: state.coin?.lastReport ?? "" },
  };
}

async function handleScreener(req, res, url) {
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
    sendJson(res, 403, { error: "허용되지 않은 출처입니다" });
    return;
  }
  const keys = await readKeys();
  const config = screenerOf(keys);
  const route = `${req.method} ${url.pathname}`;

  if (route === "GET /api/screener/status") {
    sendJson(res, 200, await screenerStatus(config));
    return;
  }

  // 보내지 않은 칸은 그대로 둔다. okx: null이면 모의투자 키를 지운다.
  // 확인(거래소에 키를 물어보는 것 포함)을 먼저 끝내고, 저장할 때 최신 파일을 다시 읽어 보낸 칸만 고친다.
  // 키 확인을 기다리는 사이에 온 /멈춤을 옛 값으로 되돌리지 않는다.
  if (route === "POST /api/screener/config") {
    const body = await readBody(req, 10_000);
    const fail = (message) => sendJson(res, 400, { error: message });
    const credsOf = (given) => Object.fromEntries(["key", "secret", "passphrase"].map((name) => [name, typeof given[name] === "string" ? given[name].trim() : ""]));
    const whole = (creds) => creds.key && creds.secret && creds.passphrase && !Object.values(creds).some((v) => v.length > 200);
    if (typeof body.preset === "string" && !PRESETS[body.preset]) return fail("없는 자동매매 스타일입니다");
    if ("exposure" in body && !EXPOSURES.some((e) => e.value === body.exposure)) return fail("없는 노출 배수입니다");
    // 생존 신호 주소(선택): 빈 글이면 지운다. 비밀이 아니라 상태에 그대로 보여 준다.
    let health;
    if ("healthcheckUrl" in body) {
      health = typeof body.healthcheckUrl === "string" ? body.healthcheckUrl.trim() : null;
      if (health === null || health.length > 200 || (health && !(URL.canParse(health) && new URL(health).protocol === "https:"))) return fail("생존 신호 주소는 https://로 시작하는 200자 이하 주소여야 합니다");
    }
    let okx, okxTrade;
    if (body.okx && typeof body.okx === "object") {
      okx = credsOf(body.okx);
      if (!whole(okx)) return fail("API 키, 시크릿, 암호를 모두 넣으세요");
      // 저장 전에 모의투자 계좌에서 실제로 되는지 확인한다(실계좌 키는 모의투자에서 거절된다).
      try {
        await demoAccount(okx);
      } catch (error) {
        return fail(`OKX 모의투자 키 확인 실패: ${error.message}`);
      }
    }
    // 실계좌 거래 키: 읽기+거래 권한만 받는다(출금 권한이 있으면 거절). okxTrade: null이면 지우고 실계좌 자동매매도 끈다.
    if (body.okxTrade && typeof body.okxTrade === "object") {
      okxTrade = credsOf(body.okxTrade);
      if (!whole(okxTrade)) return fail("API 키, 시크릿, 암호를 모두 넣으세요");
      try {
        await checkTradeKey(okxTrade);
      } catch (error) {
        return fail(`OKX 거래 키 확인 실패: ${error.message}`);
      }
    }
    let wasEnabled, wasLive;
    const saved = await updateKeys((fresh) => {
      const config = screenerOf(fresh);
      wasEnabled = Boolean(config.enabled), wasLive = Boolean(config.liveTrading);
      if (typeof body.enabled === "boolean") config.enabled = body.enabled;
      if (typeof body.preset === "string") config.preset = body.preset;
      if (typeof body.demoTrading === "boolean") config.demoTrading = body.demoTrading;
      if ("exposure" in body) {
        if (body.exposure === "full") delete config.exposure;
        else config.exposure = body.exposure;
      }
      if (health) config.healthcheckUrl = health;
      else if (health === "") delete config.healthcheckUrl;
      if (body.okx === null) {
        delete config.okx, forget(fresh, "screener.okx");
        config.demoTrading = false;
      } else if (okx) config.okx = okx;
      if (config.demoTrading && !config.okx) config.demoTrading = false;
      if (body.okxTrade === null) {
        delete config.okxTrade, forget(fresh, "screener.okxTrade");
        config.liveTrading = false;
      } else if (okxTrade) config.okxTrade = okxTrade;
      if (typeof body.liveTrading === "boolean") config.liveTrading = body.liveTrading;
      if (config.liveTrading && !config.okxTrade) config.liveTrading = false;
      fresh.screener = config;
      return config;
    });
    if (Boolean(saved.enabled) !== wasEnabled) screener.announce(Boolean(saved.enabled), saved.enabled ? "설정에서 켬" : "설정에서 끔").catch(() => {});
    if (Boolean(saved.liveTrading) !== wasLive) announceLive(Boolean(saved.liveTrading)).catch(() => {});
    if (health) pingHealth();
    sendJson(res, 200, await screenerStatus(saved));
    return;
  }

  // 실계좌 자동매매 멈춤. closeAll이면 실계좌로 연 우리 포지션을 시장가로 정리하고 대기 지정가를 지운다(손으로 연 포지션은 건드리지 않는다).
  if (route === "POST /api/screener/live/stop") {
    const body = await readBody(req, 1_000).catch(() => ({}));
    const { was: wasLive, config: saved } = await setLiveTrading(false);
    const lines = await screener.stopLive({ closeAll: body?.closeAll === true });
    if (wasLive || lines.length) await announceLive(false, lines).catch(() => {});
    sendJson(res, 200, { ...(await screenerStatus(saved)), lines });
    return;
  }

  // 낙폭 차단기 다시 시작: 고점을 지금 자산으로 다시 잡고 새 진입을 다시 허용한다.
  if (route === "POST /api/screener/breaker/reset") {
    try {
      await screener.resetBreaker();
    } catch (error) {
      sendJson(res, 400, { error: String(error?.message ?? error) });
      return;
    }
    sendJson(res, 200, await screenerStatus(config));
    return;
  }

  // 실계좌 금액 미리보기: 지금(또는 고른) 설정으로 진입 1회에 얼마를 넣는지. 주문은 내지 않고 키는 돌려주지 않는다.
  if (route === "GET /api/screener/live/preview") {
    const exposure = url.searchParams.get("exposure"), preset = url.searchParams.get("preset");
    const picked = exposure === null ? undefined : EXPOSURES.find((e) => String(e.value) === exposure)?.value;
    if ((exposure !== null && picked === undefined) || (preset !== null && !PRESETS[preset])) {
      sendJson(res, 400, { error: exposure !== null && picked === undefined ? "없는 노출 배수입니다" : "없는 자동매매 스타일입니다" });
      return;
    }
    sendJson(res, 200, await livePreview(config, { exposure: picked, preset: preset ?? undefined }));
    return;
  }

  // 지금 확인. 새로 끝난 장이 있으면 평소처럼 처리(알림·모의 주문)하고, 아니면 미리보기만 돌려준다.
  if (route === "POST /api/screener/run") {
    sendJson(res, 200, await screener.run({ manual: true }));
    return;
  }

  if (route === "GET /api/screener/demo") {
    if (!config.okx) {
      sendJson(res, 400, { error: "모의투자 키가 없습니다" });
      return;
    }
    sendJson(res, 200, await demoAccount(config.okx));
    return;
  }

  // 실계좌 읽기 전용 키: 알림에 진입 금액을 적는 데만 쓴다. 권한이 정확히 read_only가 아니면 저장하지 않고, 키는 돌려주지 않는다.
  if (route === "GET /api/screener/account") {
    sendJson(res, 200, await readAccountStatus(config.okxRead));
    return;
  }
  if (route === "POST /api/screener/account") {
    const body = await readBody(req, 10_000);
    const creds = Object.fromEntries(["key", "secret", "passphrase"].map((name) => [name, typeof body[name] === "string" ? body[name].trim() : ""]));
    if (!creds.key || !creds.secret || !creds.passphrase || Object.values(creds).some((v) => v.length > 200)) {
      sendJson(res, 400, { error: "API 키, 시크릿, 암호를 모두 넣으세요" });
      return;
    }
    try {
      await checkReadKey(creds);
    } catch (error) {
      sendJson(res, 400, { error: `OKX 키 확인 실패: ${error.message}` });
      return;
    }
    await updateKeys((fresh) => {
      fresh.screener = { ...screenerOf(fresh), okxRead: creds };
    });
    sendJson(res, 200, await readAccountStatus(creds));
    return;
  }
  if (route === "DELETE /api/screener/account") {
    await updateKeys((fresh) => {
      const latest = screenerOf(fresh);
      delete latest.okxRead, forget(fresh, "screener.okxRead");
      fresh.screener = latest;
    });
    sendJson(res, 200, { connected: false });
    return;
  }

  sendJson(res, 404, { error: "없는 주소입니다" });
}

// ---------- 읽기 전용 거래소 계좌 (양 판 공통) ----------
// 기존 키 파일의 평문 호환, 백업, 스크리너 설정과 분리한다. 계좌 응답은 저장하지 않는다.
const exchangePath = "/api/exchange";
// 경로와 모드, 권한 확인 가능 여부는 서버에서 정한다. 메타 조회에는 리더가 필요 없다.
const exchanges = new Map([
  ["okx", { demo: true }],
  ["binance", { demo: true, verified: ["live"], load: () => import("./desktop/exchanges/binance.mjs") }],
  ["bybit", { demo: true, verified: ["demo", "live"], load: () => import("./desktop/exchanges/bybit.mjs") }],
  ["bitget", { demo: true, verified: ["demo", "live"], load: () => import("./desktop/exchanges/bitget.mjs") }],
  ["gate", { demo: true, verified: [], load: () => import("./desktop/exchanges/gate.mjs") }],
  ["coinbase", { demo: false, verified: ["live"], load: () => import("./desktop/exchanges/coinbase.mjs") }],
  ["upbit", { demo: false, verified: [], load: () => import("./desktop/exchanges/upbit.mjs") }],
  ["bithumb", { demo: false, verified: [], load: () => import("./desktop/exchanges/bithumb.mjs") }],
]);
const credentialFields = ["key", "secret", "passphrase"];
function validCredentials(value) {
  return value && Object.keys(value).length === credentialFields.length && credentialFields.every(name =>
    typeof value[name] === "string" && value[name].trim() && !/[\x00-\x1f\x7f]/.test(value[name]));
}

function exactFields(value, fields) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(name => Object.hasOwn(value, name));
}

const printableKey = value => typeof value === "string" && /^[!-~]{1,256}$/.test(value);
const coinbasePem = value => typeof value === "string" && value.length <= 4096
  && /^-----BEGIN (EC PRIVATE KEY|PRIVATE KEY)-----\r?\n(?:[A-Za-z0-9+/]+\r?\n)*[A-Za-z0-9+/]+={0,2}\r?\n-----END \1-----(?:\r?\n)?$/.test(value);

function validExchangeKeys(id, mode, value) {
  if (id === "okx") return validCredentials(value);
  const futures = id === "binance" || id === "gate";
  const fields = ["key", "secret"];
  if (id === "bitget") fields.push("passphrase");
  if (futures) fields.push("includeFutures");
  return exactFields(value, fields) && printableKey(value.key)
    && (id === "coinbase" ? coinbasePem(value.secret) : printableKey(value.secret))
    && (id !== "bitget" || printableKey(value.passphrase))
    && (!futures || typeof value.includeFutures === "boolean")
    && (id !== "gate" || mode !== "demo" || value.includeFutures === true);
}

// 리더가 돌려준 정밀 문자열을 그대로 사용한다. 누락된 필드나 원문 부가 데이터가 있으면 저장하지 않는다.
function validAccount(account, id, mode, credentials) {
  const secrets = Object.values(credentials).filter(value => typeof value === "string");
  const clean = value => typeof value === "string" && value.trim() && !/[\x00-\x1f\x7f]/.test(value)
    && !secrets.some(secret => value === secret || (secret.length >= 8 && value.includes(secret)));
  const decimal = value => clean(value) && value.length <= 128
    && /^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(value) && Number.isFinite(Number(value));
  const optional = value => value === "" || decimal(value);
  const balanceFields = ["ccy", "eq", "availBal"];
  const wallets = [];
  if (id === "binance" || id === "gate") {
    balanceFields.push("wallet");
    if (id !== "gate" || mode !== "demo") wallets.push("spot");
    if (credentials.includeFutures === true) wallets.push("futures");
  }
  const positionFields = ["instId", "posSide", "pos", "avgPx", "markPx", "upl", "ccy"];
  return exactFields(account, ["exchange", "mode", "connected", "totalEq", "balances", "positions", "updatedAt", "scope", "permissionVerified"])
    && account.exchange === id && account.mode === mode && account.connected === true
    && Number.isSafeInteger(account.updatedAt) && account.updatedAt > 0
    && clean(account.scope) && /[가-힣]/.test(account.scope) && optional(account.totalEq)
    && Array.isArray(account.balances) && account.balances.every(row =>
      exactFields(row, balanceFields) && (!wallets.length || wallets.includes(row.wallet))
      && clean(row.ccy) && decimal(row.eq) && optional(row.availBal))
    && Array.isArray(account.positions)
    && (!account.positions.length || credentials.includeFutures === true || id === "bybit" || id === "bitget")
    && account.positions.every(row =>
      (exactFields(row, positionFields) || (exactFields(row, [...positionFields, "unit"]) && (row.unit === "" || clean(row.unit))))
      && clean(row.instId) && ["long", "short", "net"].includes(row.posSide) && decimal(row.pos)
      && optional(row.avgPx) && optional(row.markPx) && optional(row.upl) && (row.ccy === "" || clean(row.ccy)));
}

async function readExchange(id, mode, credentials) {
  if (id === "okx") return readOkxAccount(mode, credentials);
  const exchange = exchanges.get(id);
  const { readAccount } = await exchange.load();
  const { AccountError } = await import("./desktop/exchanges/transport.mjs");
  let account;
  try {
    account = await readAccount(mode, { ...credentials });
  } catch (error) {
    // 예외 본문에는 키·서명이나 원격 응답이 포함될 수 있다.
    const status = error instanceof AccountError && Number.isInteger(error.status)
      && error.status >= 400 && error.status <= 599 ? error.status : 502;
    throw new AccountReadError(status, status === 403 ? "읽기 전용 권한만 있는 키를 사용하세요" : "거래소 계좌를 조회하지 못했습니다");
  }
  if (account?.permissionVerified !== exchange.verified.includes(mode)) {
    throw new AccountReadError(403, "계좌 키의 읽기 전용 권한 확인 결과가 올바르지 않습니다");
  }
  if (!validAccount(account, id, mode, credentials)) throw new AccountReadError(502, "거래소 계좌 응답을 확인할 수 없습니다");
  if (!account.permissionVerified && !/추가 권한.*자동.*(없|불가)/.test(account.scope)) {
    return { ...account, scope: account.scope + " · 추가 권한을 자동으로 확인할 수 없습니다." };
  }
  return account;
}

function createExchangeStore(keyFile, protect, id) {
  const memory = new Map();
  const device = protect != null || Boolean(process.versions.electron);
  const file = mode => `${keyFile}.exchange-${id}-${mode}.enc`;
  const isCiphertext = value => typeof value === "string" && value.length > 0
    && Buffer.from(value, "base64").toString("base64") === value;
  function load(mode) {
    if (!device) return memory.get(mode);
    try {
      return readFileSync(file(mode), "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  function open(mode, stored) {
    if (!device) return stored;
    if (!isCiphertext(stored)) throw new Error();
    const record = JSON.parse(protect.decrypt(stored));
    if (id === "okx" ? Object.hasOwn(record, "exchange") : record.exchange !== id) throw new Error();
    if (record.mode !== mode || !validExchangeKeys(id, mode, record.credentials)) throw new Error();
    return record.credentials;
  }
  function save(mode, credentials, previous) {
    if (!device) return memory.set(mode, credentials);
    // 기존 OKX 형식은 그대로 두고, 신규 계좌는 거래소까지 묶어서 봉인한다.
    const plain = JSON.stringify(id === "okx" ? { mode, credentials } : { exchange: id, mode, credentials });
    const sealed = protect.encrypt(plain);
    if (!isCiphertext(sealed) || protect.decrypt(sealed) !== plain) throw new Error();
    const target = file(mode);
    const temp = `${target}.${randomBytes(12).toString("hex")}.tmp`;
    try {
      writeFileSync(temp, sealed, { flag: "wx", mode: 0o600 });
      if (load(mode) !== previous) throw new Error();
      renameSync(temp, target);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  function remove(mode) {
    if (device) rmSync(file(mode), { force: true });
    else memory.delete(mode);
  }
  return { device, load, open, save, remove, busy: new Set() };
}
function createExchangeStores() {
  return new Map(Array.from(exchanges.keys(), id => [id, createExchangeStore(keyFile, protect, id)]));
}
let exchangeStores = createExchangeStores();

async function handleExchange(req, res, url) {
  const fail = (status, error) => sendJson(res, status, { error });
  const { method, headers } = req;
  if (headers["x-chartdesk-account"] !== "1") return fail(403, "계좌 요청 헤더를 확인하세요");
  if ((method !== "GET" || headers.origin !== undefined) && headers.origin !== `http://${headers.host}`) {
    return fail(403, "허용되지 않은 출처입니다");
  }
  const [, id, mode = null] = /^\/api\/exchange\/([a-z]+)(?:\/(demo|live))?$/.exec(url.pathname) ?? [];
  const exchange = exchanges.get(id);
  if (req.url !== url.pathname || !exchange || (mode === "demo" && !exchange.demo)) {
    return fail(404, "없는 계좌 주소입니다");
  }
  const store = exchangeStores.get(id);
  try {
    if (mode === null) {
      if (method !== "GET") return fail(405, "조회만 지원합니다");
      const status = name => ({ connected: (name === "live" || exchange.demo) && store.load(name) !== undefined });
      return sendJson(res, 200, { storage: store.device ? "device" : "session", demo: status("demo"), live: status("live") });
    }
    if (!["GET", "POST", "DELETE"].includes(method)) return fail(405, "지원하지 않는 계좌 요청입니다");
    if (method === "POST" && !/^application\/json\s*(?:;|$)/i.test(headers["content-type"] ?? "")) {
      return fail(415, "JSON만 지원합니다");
    }
    if (method === "POST" && store.device && !protect) return fail(500, "기기에서 계좌 키를 보호할 수 없습니다");
    // 같은 모드의 느린 조회·교체가 뒤의 해제나 교체 결과를 되돌리지 않게 한다.
    if (store.busy.has(mode)) return fail(409, "이 계좌의 이전 요청이 끝난 뒤 다시 시도하세요");
    store.busy.add(mode);
    try {
      const disconnected = id === "okx" ? { mode, connected: false } : { exchange: id, mode, connected: false };
      if (method === "DELETE") {
        store.remove(mode);
        return sendJson(res, 200, disconnected);
      }
      const previous = store.load(mode);
      // 기존 암호문을 열 수 없다면 명시적인 해제 전에는 교체하지 않는다.
      let credentials = previous === undefined ? null : store.open(mode, previous);
      if (method === "POST") {
        credentials = await readBody(req, 10_000).catch(() => null);
        if (id !== "okx") {
          if (credentials?.readOnlyConfirmed !== true) return fail(400, "읽기 전용 키인지 확인하세요");
          delete credentials.readOnlyConfirmed;
        }
        if (!validExchangeKeys(id, mode, credentials)) {
          return fail(400, id === "okx" ? "계좌 키와 시크릿, 암호를 확인하세요" : "계좌 키와 연결 설정을 확인하세요");
        }
      } else if (!credentials) {
        return sendJson(res, 200, disconnected);
      }
      if (store !== exchangeStores.get(id)) return fail(409, "계좌 설정이 변경되었습니다");
      let account;
      try {
        account = await readExchange(id, mode, credentials);
      } catch (error) {
        if (error instanceof AccountReadError) return fail(error.status, error.message);
        return fail(502, "거래소 계좌를 조회하지 못했습니다");
      }
      if (store !== exchangeStores.get(id)) return fail(409, "계좌 설정이 변경되었습니다");
      if (method === "POST") store.save(mode, credentials, previous);
      return sendJson(res, 200, account);
    } finally {
      store.busy.delete(mode);
    }
  } catch {
    return fail(500, "기기에서 계좌 키를 안전하게 처리하지 못했습니다");
  }
}

// ---------- 접근 확인 ----------
// 1) 주소(Host)가 이 서버(127.0.0.1·localhost의 이 포트)가 아니면 거절한다. 다른 사이트가 자기 도메인을 127.0.0.1로
//    돌려 이 서버를 부르는 방법(DNS 리바인딩)을 막는다.
// 2) /api/는 첫 페이지를 받을 때 심어 둔 쿠키가 있어야 받는다. 쿠키는 서버를 켤 때마다 새로 만든다.
//    같은 컴퓨터의 다른 프로그램이나 웹페이지가 키 상태를 보거나 대리 호출을 쓰지 못하게 한다(안드로이드 앱과 같은 방식).
const TOKEN_COOKIE = "chartdesk_token";
const token = randomBytes(24).toString("base64url");

const allowedHost = (host) => host === `127.0.0.1:${port}` || host === `localhost:${port}`;

function hasToken(req) {
  return (req.headers.cookie ?? "").split(";").some((part) => part.trim() === `${TOKEN_COOKIE}=${token}`);
}

const practicePath = "/api/practice-quote";

async function handlePracticeQuote(req, res) {
  const { headers, method } = req;
  const fail = (status, error) => sendJson(res, status, { error });
  if (method !== "GET") return fail(405, "시세 조회만 지원합니다");
  if (headers["x-chartdesk-practice"] !== "1") return fail(403, "연습 요청 헤더를 확인하세요");
  if (headers.origin !== undefined && headers.origin !== `http://${headers.host}`) {
    return fail(403, "허용되지 않은 출처입니다");
  }
  if (headers.authorization !== undefined || headers["transfer-encoding"] !== undefined ||
      (headers["content-length"] !== undefined && headers["content-length"] !== "0")) {
    return fail(400, "연습 시세 요청에는 인증 정보나 본문을 보낼 수 없습니다");
  }
  // 원본 경로를 검사해 쿼리, 인코딩, 상대 경로를 허용하지 않는다.
  const match = /^\/api\/practice-quote\/([a-z]+)\/(spot|futures)$/.exec(req.url);
  if (!match) return fail(400, "연습 시세 요청 주소를 확인하세요");
  try {
    const { readPracticeQuote } = await import("./desktop/practice-quote.mjs");
    const quote = await readPracticeQuote(match[1], match[2]);
    if (!quote) return fail(404, "지원하지 않는 거래소 또는 시장입니다");
    return sendJson(res, 200, quote);
  } catch (error) {
    if (error?.name === "TimeoutError") return fail(504, "시세 조회 시간이 초과되었습니다");
    return fail(502, "거래소 시세를 확인하지 못했습니다. 잠시 후 다시 시도하세요");
  }
}

export async function handleRequest(req, res) {
  if (!allowedHost(req.headers.host)) {
    return sendJson(res, 403, { error: "허용되지 않은 호스트입니다" });
  }
  const requestUrl = new URL(req.url, "http://localhost");
  if (requestUrl.pathname.startsWith("/api/") && !hasToken(req)) {
    sendJson(res, 403, { error: "페이지를 새로 고친 뒤 다시 시도하세요" });
    return;
  }
  if (requestUrl.pathname === practicePath || requestUrl.pathname.startsWith(practicePath + "/") || req.url.startsWith(practicePath + "/")) {
    return handlePracticeQuote(req, res);
  }
  if (requestUrl.pathname === exchangePath || requestUrl.pathname.startsWith(exchangePath + "/") || req.url.startsWith(exchangePath + "/")) {
    return handleExchange(req, res, requestUrl);
  }
  if (requestUrl.pathname === "/api/tv/bars") {
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    if (extendedFeed) await extendedFeed.handleExtendedBars(res, requestUrl);
    else sendJson(res, 404, { error: "장외 거래량 모듈이 없습니다" });
    return;
  }
  if (requestUrl.pathname === "/api/proxy") {
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    await proxy(requestUrl.searchParams.get("url") ?? "", res);
    return;
  }
  if (requestUrl.pathname === "/api/alerts/sync") {
    if (req.method !== "POST") return sendJson(res, 405, { error: "POST만 지원합니다" });
    if (req.headers.origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) {
      return sendJson(res, 403, { error: "허용되지 않은 출처입니다" });
    }
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return sendJson(res, 415, { error: "JSON만 지원합니다" });
    try {
      sendJson(res, 200, alertMonitor.sync(await readBody(req, 1_000_000)));
    } catch {
      sendJson(res, 400, { error: "알림 동기화 요청을 확인하세요" });
    }
    return;
  }
  if (requestUrl.pathname.startsWith("/api/notify/")) {
    try {
      await handleNotify(req, res, requestUrl);
    } catch (error) {
      if (res.headersSent) res.end();
      else sendJson(res, 502, { error: String(error?.message ?? error) });
    }
    return;
  }
  if (requestUrl.pathname.startsWith("/api/screener/")) {
    if (!screener) return sendJson(res, 404, { error: "이 판에는 전략 스크리너가 없습니다" });
    try {
      await handleScreener(req, res, requestUrl);
    } catch (error) {
      if (res.headersSent) res.end();
      else sendJson(res, 502, { error: String(error?.message ?? error) });
    }
    return;
  }
  if (requestUrl.pathname.startsWith("/api/ai/")) {
    try {
      await handleAi(req, res, requestUrl);
    } catch (error) {
      if (res.headersSent) res.end();
      else sendJson(res, 502, { error: String(error?.message ?? error) });
    }
    return;
  }
  const pathname = decodeURIComponent(requestUrl.pathname);
  const file = normalize(join(root, pathname === "/" ? "index.html" : pathname));
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  // 판매판 모드로 띄우면 개인 지표 파일도 없는 것처럼 답한다(판매판 설치 파일에는 이 폴더가 아예 없다).
  if (!personal && file.startsWith(join(root, "personal") + sep)) {
    res.writeHead(404).end();
    return;
  }
  try {
    let body = await readFile(file);
    const headers = {
      "content-type": types[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    };
    // 화면을 받을 때 /api/용 쿠키를 심는다. 화면의 스크립트는 읽을 수 없게(HttpOnly) 하고, 이 사이트 안에서만 보낸다.
    if (file === join(root, "index.html")) {
      headers["set-cookie"] = `${TOKEN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict`;
      // 판매판에서는 개인 플러그인과 신호 창 진입점만 뺀다. 공통 조건 검색은 그대로 둔다.
      if (!personal) body = body.toString("utf8")
        .replace(/<script src="personal\/[^"]+"><\/script>/g, "")
        .replace(/<button\b[^>]*\bid="signals-btn"[^>]*>[^<]*<\/button>/g, "");
    }
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
  }
}
const server = createServer(handleRequest);

/** 키 파일 위치와 암호화 도구 등을 정한다. protect: { encrypt(글) → base64, decrypt(base64) → 글 }가 있으면 비밀 값을 암호화해 저장한다. */
export function configure(options = {}) {
  keyFile = options.keyFile ?? keyFile;
  protect = options.protect ?? null;
  exchangeStores = createExchangeStores();
  notifyLocal = options.notifyLocal ?? null;
  renderImage = options.renderImage ?? null;
  retryWaits = options.retryWaits ?? [10_000, 60_000];
  sealBroken = keyAlarm = bakAlarm = false;
}

/** 서버를 띄운다. 127.0.0.1에서만 듣는다. */
export function startServer(options = {}) {
  port = options.port ?? 5173;
  configure(options);
  setInterval(flushNotifyQueue, 60_000).unref();
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", fail);
      // 서버만 남았을 때 처음 조회하는 시점까지 지표 모듈 로딩을 미룬다.
      let evaluate = options.evaluateAlerts;
      alertMonitor = createAlertMonitor({
        evaluate: (...args) => (evaluate ??= createAlertEvaluator({ personal: Boolean(personal) }))(...args),
        deliver: deliverChartEvent,
      });
      alertTimer = setInterval(() => alertMonitor.tick().catch(() => console.error("차트 알림 확인 실패")), 15000);
      alertTimer.unref();
      // 켜 둔 동안 5분마다 새로 끝난 미국장이 있는지 보고 신호를 보낸다(설정에서 켰을 때만).
      if (screener && options.screener !== false) screener.start();
      // 텔레그램 명령은 한 곳에서만 받아야 한다(두 곳이 받으면 명령을 서로 가로챈다). 데스크톱 앱이 켤 때만.
      if (screener && options.telegramCommands) pollTelegram(); // 텔레그램 명령은 전부 스크리너 명령이다
      // 생존 신호도 늘 켜 두는 데스크톱 앱에서만 보낸다(개발용 실행이 대신 보내면 앱이 꺼진 것을 가린다).
      if (options.healthcheck) pingHealth(), setInterval(pingHealth, 5 * 60_000).unref();
      done({ port, url: `http://127.0.0.1:${port}/` });
    });
  });
}

/** 서버를 닫는다(테스트용). */
export const stopServer = () => {
  exchangeStores = createExchangeStores();
  clearInterval(alertTimer);
  alertMonitor?.stop();
  return new Promise((done) => (server.close(done), server.closeAllConnections()));
};

/** 앱을 끌 때 스크리닝이 켜져 있었으면 종료를 알린다. */
export async function announceScreenerStop(why) {
  if (screener && screenerOf(await readKeys()).enabled) await screener.announce(false, why);
}

// node server.mjs로 직접 실행했을 때.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await startServer({
    port: Number(process.env.PORT ?? 5173),
    keyFile: process.env.CHARTDESK_KEY_FILE,
  });
  console.log(`ChartDesk: ${url}`);
}
