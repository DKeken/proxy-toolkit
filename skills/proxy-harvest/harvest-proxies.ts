#!/usr/bin/env bun
// Fast proxy harvester/checker for Bun.
// Fetch GitHub/CDN proxy lists, dedupe, rank, optional import to 9router.

import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import net from "node:net";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

const WORK = path.join(os.homedir(), "proxy-work", "harvest");
const RICH = new Set("US CA GB DE FR IT JP NL CH SE NO DK FI IE BE AT AU SG LU".split(" "));

const SOURCES = [
  // Highest signal first: ProxyGenerator rich-country MostStable paths
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Germany/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/The%20Netherlands/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/United%20States/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Canada/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Finland/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Sweden/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Singapore/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/United%20Kingdom/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Japan/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Australia/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Norway/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/France/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/country/Italy/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/socks5.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/MostStable/https.txt",
  "https://raw.githubusercontent.com/proxygenerator1/ProxyGenerator/main/Stable/socks5.txt",
  "https://raw.githubusercontent.com/nguywnben/daily-proxy-updates/main/proxies/socks5.txt",
  "https://raw.githubusercontent.com/nguywnben/daily-proxy-updates/main/proxies/https.txt",
  "https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/socks5/data.txt",
  "https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.txt",
  "https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/socks5.txt",
  "https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/http.txt",
  "https://raw.githubusercontent.com/ErcinDedeoglu/proxies/main/proxies/socks5.txt",
  "https://raw.githubusercontent.com/ErcinDedeoglu/proxies/main/proxies/https.txt",
  "https://raw.githubusercontent.com/Ian-Lusule/Proxies/main/proxies/socks5.txt",
  "https://raw.githubusercontent.com/Ian-Lusule/Proxies/main/proxies/http.txt",
  "https://raw.githubusercontent.com/Mohammedcha/ProxRipper/main/socks5.txt",
  "https://raw.githubusercontent.com/Mohammedcha/ProxRipper/main/https.txt",
  "https://raw.githubusercontent.com/hookzof/socks5_list/master/proxy.txt",
  "https://raw.githubusercontent.com/noarche/proxylist-socks5-sock4-exported-updates/main/socks5-online.txt",
  "https://raw.githubusercontent.com/VolkanSah/Auto-Proxy-Fetcher/refs/heads/main/proxies.txt",
];

type Args = {
  top: number;
  rounds: number;
  timeoutMs: number;
  concurrency: number;
  maxCandidates: number;
  import9: boolean;
  replace9: boolean;
  ninerouterUrl: string;
};

type ProxyItem = {
  url: string;
  scheme: string;
  host: string;
  port: number;
  sourceRank: number;
};

type Result = ProxyItem & {
  ok: number;
  rounds: number;
  avgMs: number;
  minMs: number;
  maxMs: number;
  cc: string;
  org: string;
};

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const out: Args = {
    top: 10,
    rounds: 5,
    timeoutMs: 4000,
    concurrency: 250,
    maxCandidates: 6000,
    import9: false,
    replace9: false,
    ninerouterUrl: process.env.NINEROUTER_URL || "http://localhost:20128",
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "-n" || a === "--top") && args[i + 1]) out.top = Number(args[++i]);
    else if ((a === "-r" || a === "--rounds") && args[i + 1]) out.rounds = Number(args[++i]);
    else if ((a === "-t" || a === "--timeout") && args[i + 1]) out.timeoutMs = Number(args[++i]) * 1000;
    else if ((a === "-c" || a === "--concurrency") && args[i + 1]) out.concurrency = Number(args[++i]);
    else if ((a === "-m" || a === "--max-candidates") && args[i + 1]) out.maxCandidates = Number(args[++i]);
    else if (a === "--import-9router") out.import9 = true;
    else if (a === "--replace-9router") { out.import9 = true; out.replace9 = true; }
    else if (a === "--url" && args[i + 1]) out.ninerouterUrl = args[++i];
    else throw new Error(`unknown arg: ${a}`);
  }
  return out;
}

async function fetchText(url: string, ms = 20000): Promise<string> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { signal: ac.signal, headers: { "user-agent": "proxy-harvest-bun/1" } });
    if (!res.ok) return "";
    return await res.text();
  } catch {
    return "";
  } finally {
    clearTimeout(t);
  }
}

function normalize(text: string, sourceRank: number): ProxyItem[] {
  const out: ProxyItem[] = [];
  const re = /(?:(https?|socks4|socks5):\/\/)?(?:[^\s/@:]+:[^\s/@]+@)?([A-Za-z0-9.-]+):(\d{2,5})/g;
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    re.lastIndex = 0;
    const m = re.exec(line);
    if (!m) continue;
    const scheme = m[1] || guessScheme(line, sourceRank);
    const host = m[2];
    const port = Number(m[3]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.") || host === "localhost") continue;
    out.push({ url: `${scheme}://${host}:${port}`, scheme, host, port, sourceRank });
  }
  return out;
}

function guessScheme(line: string, sourceRank: number): string {
  const lower = SOURCES[sourceRank]?.toLowerCase() || "";
  if (lower.includes("socks5")) return "socks5";
  if (lower.includes("socks4")) return "socks4";
  if (lower.includes("https")) return "http";
  if (/:(1080|10808|7890|9050|9051)\b/.test(line)) return "socks5";
  return "http";
}

async function pool<T, R>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = next++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
      if ((idx + 1) % 500 === 0) process.stderr.write(`# checked ${idx + 1}/${items.length}\n`);
    }
  });
  await Promise.all(workers);
  return results;
}

function tcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    const done = (ok: boolean) => { sock.destroy(); resolve(ok); };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

function curlProxyUrl(p: ProxyItem): string {
  if (p.scheme === "socks5") return `socks5h://${p.host}:${p.port}`;
  if (p.scheme === "socks4") return `socks4a://${p.host}:${p.port}`;
  return `http://${p.host}:${p.port}`;
}

function curlOnce(p: ProxyItem, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn("/usr/bin/curl", [
      "-x", curlProxyUrl(p),
      "-sS", "-o", "/dev/null",
      "-w", "%{http_code}",
      "--connect-timeout", "2",
      "--max-time", String(Math.ceil(timeoutMs / 1000)),
      "https://api.ipify.org",
    ], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    const kill = setTimeout(() => child.kill("SIGKILL"), timeoutMs + 1000);
    child.stdout.on("data", (d) => out += d.toString());
    child.on("close", () => {
      clearTimeout(kill);
      resolve(out.trim() === "200" ? Date.now() - start : null);
    });
    child.on("error", () => { clearTimeout(kill); resolve(null); });
  });
}

function stratifiedSample(items: ProxyItem[], limit: number): ProxyItem[] {
  if (items.length <= limit) return items;
  const bySource = new Map<number, ProxyItem[]>();
  for (const item of items) {
    const arr = bySource.get(item.sourceRank) || [];
    arr.push(item);
    bySource.set(item.sourceRank, arr);
  }
  const sources = [...bySource.keys()].sort((a, b) => a - b);
  const picked: ProxyItem[] = [];
  let cursor = 0;
  while (picked.length < limit) {
    let added = false;
    for (const s of sources) {
      const arr = bySource.get(s)!;
      if (cursor < arr.length) {
        picked.push(arr[cursor]);
        added = true;
        if (picked.length >= limit) break;
      }
    }
    if (!added) break;
    cursor++;
  }
  return picked;
}

async function checkProxy(p: ProxyItem, rounds: number, timeoutMs: number): Promise<Result | null> {
  const tcp = await tcpConnect(p.host, p.port, Math.min(2000, timeoutMs));
  if (!tcp) return null;
  const times: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const ms = await curlOnce(p, timeoutMs);
    if (ms != null) times.push(ms);
    // early fail if cannot reach 80%
    if (times.length + (rounds - i - 1) < Math.ceil(rounds * 0.8)) return null;
  }
  if (times.length === 0) return null;
  const avgMs = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  return { ...p, ok: times.length, rounds, avgMs, minMs: Math.min(...times), maxMs: Math.max(...times), cc: "?", org: "" };
}

async function geoLookup(results: Result[]): Promise<void> {
  const ips = [...new Set(results.map(r => r.host))];
  for (let i = 0; i < ips.length; i += 100) {
    const chunk = ips.slice(i, i + 100);
    try {
      const res = await fetch("http://ip-api.com/batch?fields=query,countryCode,org", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(chunk.map(query => ({ query }))),
      });
      const data = await res.json() as Array<{ query: string; countryCode?: string; org?: string }>;
      const map = new Map(data.map(x => [x.query, x]));
      for (const r of results) {
        const g = map.get(r.host);
        if (g) { r.cc = g.countryCode || "?"; r.org = g.org || ""; }
      }
    } catch {}
  }
}

async function importTo9router(args: Args, top: Result[]) {
  const base = args.ninerouterUrl.replace(/\/$/, "");
  if (args.replace9) {
    try {
      const d = await (await fetch(`${base}/api/proxy-pools`)).json() as any;
      const ids = (d.proxyPools || [])
        .filter((p: any) => String(p.name || "").startsWith("best-proxies") || String(p.name || "").startsWith("harvest"))
        .map((p: any) => p.id);
      await Promise.all(ids.map((id: string) => fetch(`${base}/api/proxy-pools/${id}`, { method: "DELETE" }).catch(() => null)));
    } catch {}
  }

  const ids: string[] = [];
  for (const p of top) {
    try {
      const body = { name: `harvest ${p.host}:${p.port}`, proxyUrl: p.url, isActive: true };
      const res = await fetch(`${base}/api/proxy-pools`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json() as any;
      if (j.proxyPool?.id) ids.push(j.proxyPool.id);
    } catch {}
  }
  const tested: string[] = [];
  await pool(ids, 30, async (id) => {
    try {
      const res = await fetch(`${base}/api/proxy-pools/${id}/test`, { method: "POST" });
      const j = await res.json() as any;
      tested.push(`${j.ok ? "OK" : "BAD"} ${id}`);
      if (!j.ok) await fetch(`${base}/api/proxy-pools/${id}`, { method: "DELETE" }).catch(() => null);
    } catch { tested.push(`BAD ${id}`); }
  });
  await writeFile(path.join(WORK, "9router_test.txt"), tested.join("\n") + "\n");
}

function printTable(rows: Result[]) {
  console.log("AVG_MS  OK/N   CC  PROXY");
  console.log("------  -----  --  ------------------------------");
  for (const r of rows) console.log(`${String(r.avgMs).padEnd(6)}  ${`${r.ok}/${r.rounds}`.padEnd(5)}  ${r.cc.padEnd(2)}  ${r.url}`);
  console.log(`\nfiles: ${WORK}/top.txt ${WORK}/top.tsv ${WORK}/checked.tsv`);
}

async function main() {
  const args = parseArgs();
  await mkdir(WORK, { recursive: true });

  process.stderr.write(`# fetching ${SOURCES.length} sources with Bun...\n`);
  const texts = await Promise.all(SOURCES.map((s) => fetchText(s)));
  await writeFile(path.join(WORK, "raw.txt"), texts.join("\n"));

  const map = new Map<string, ProxyItem>();
  texts.forEach((t, i) => {
    for (const p of normalize(t, i)) {
      const prev = map.get(p.url);
      if (!prev || p.sourceRank < prev.sourceRank) map.set(p.url, p);
    }
  });
  let candidates = stratifiedSample([...map.values()], args.maxCandidates);
  await writeFile(path.join(WORK, "all.txt"), candidates.map(p => p.url).join("\n") + "\n");
  process.stderr.write(`# candidates=${candidates.length}, concurrency=${args.concurrency}, rounds=${args.rounds}\n`);

  const checked = (await pool(candidates, args.concurrency, (p) => checkProxy(p, args.rounds, args.timeoutMs))).filter(Boolean) as Result[];
  await geoLookup(checked);

  await writeFile(path.join(WORK, "checked.tsv"), checked.map(r => `${r.avgMs}\t${r.ok}/${r.rounds}\t${r.cc}\t${r.url}\t${r.org}`).join("\n") + "\n");

  const top = checked
    .filter(r => RICH.has(r.cc))
    .filter(r => r.ok / r.rounds >= 0.8)
    .filter(r => r.avgMs <= 1600)
    .sort((a, b) => (b.ok / b.rounds - a.ok / a.rounds) || a.avgMs - b.avgMs)
    .slice(0, args.top);

  await writeFile(path.join(WORK, "top.txt"), top.map(r => r.url).join("\n") + "\n");
  await writeFile(path.join(WORK, "top.tsv"), top.map(r => `${r.avgMs}\t${r.ok}/${r.rounds}\t${r.cc}\t${r.url}\t${r.org}`).join("\n") + "\n");

  if (args.import9) await importTo9router(args, top);
  printTable(top);
}

main().catch((e) => { console.error(e); process.exit(1); });
