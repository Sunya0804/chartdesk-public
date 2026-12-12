import dns from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";

// IANA 특수 용도 대역과 멀티캐스트, 클라우드 내부 서비스 주소를 제외한다.
const blocked = new BlockList();
for (const cidr of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "168.63.129.16/32",
  "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24",
  "192.52.193.0/24", "192.88.99.0/24", "192.168.0.0/16", "192.175.48.0/24",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3",
  "2001::/23", "2001:db8::/32", "2002::/16", "2620:4f:8000::/48", "3fff::/20",
]) {
  const [address, prefix] = cidr.split("/");
  blocked.addSubnet(address, Number(prefix), isIP(address) === 6 ? "ipv6" : "ipv4");
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function publicAddress(address, local) {
  const version = isIP(address);
  if (!version || address.includes("%")) return false;
  const family = version === 6 ? "ipv6" : "ipv4";
  if (version === 6 && !globalV6.check(address, family)) return false;
  return !blocked.check(address, family) && !local.check(address, family);
}

// 저장할 때와 보낼 때 모두 검사한다. 한 주소라도 공인이 아니면 전체를 거절한다.
async function destination(raw) {
  if (typeof raw !== "string" || !/^https:\/\//i.test(raw) || /[\\\s#]/.test(raw)) throw new Error();
  const url = new URL(raw);
  if (url.username || url.password || url.port === "0") throw new Error();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  if (!literal && (!host.includes(".") || /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|home\.arpa|onion)\.?$/i.test(host)
      || !host.split(".").every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)))) throw new Error();
  const records = literal ? [{ address: host }] : await dns.lookup(host, { all: true });
  const local = new BlockList();
  for (const item of Object.values(networkInterfaces()).flat()) {
    if (item) local.addAddress(item.address, item.family.toLowerCase());
  }
  if (!records.length || !records.every(({ address }) => publicAddress(address, local))) throw new Error();
  return { url, address: records[0].address };
}

// 시스템 DNS가 늦게 돌아와도 제한 시간이 지난 뒤 전송을 시작하지 않는다.
async function timedDestination(raw, signal) {
  let abort;
  const timeout = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([destination(raw), timeout]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export async function validChartWebhook(raw) {
  try {
    await timedDestination(raw, AbortSignal.timeout(5000));
    return true;
  } catch {
    return false;
  }
}

export async function sendChartWebhook(raw, title, body) {
  if (!raw) return "off";
  const signal = AbortSignal.timeout(10_000);
  try {
    const { url, address } = await timedDestination(raw, signal);
    signal.throwIfAborted();
    return await new Promise((resolve, reject) => {
      // Host와 TLS 인증서 검증에는 원래 이름을 쓰고 소켓은 검사한 IP에만 연결한다.
      // https.request는 리디렉션을 따라가지 않는다. 응답 본문과 오류 원문은 공개하지 않는다.
      const request = https.request(url, {
        method: "POST", agent: false, signal, rejectUnauthorized: true,
        headers: { "content-type": "application/json" },
        autoSelectFamily: false,
        lookup: (_host, _options, done) => done(null, address, isIP(address)),
      }, (response) => {
        const status = response.statusCode;
        response.destroy();
        resolve(status >= 200 && status < 300 ? "ok" : `HTTP ${status}`);
      });
      request.on("error", reject);
      request.end(JSON.stringify({ title, body }));
    });
  } catch {
    return signal.aborted ? "웹훅 전송 시간 초과" : "웹훅 전송 실패";
  }
}
