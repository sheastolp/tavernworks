#!/usr/bin/env node
// AI Pool priority door: Rosin first, always.
//
// Sits where the pool's brain used to be (this laptop's tailnet address, port 8090) and passes
// everything on to llama-server, which moves behind it to 127.0.0.1:8190. Every caller keeps the
// address it already has: the gate, the Verrowen narrator, the burn bot, SwarmBench.
//
// What it does (Sheamus, Dec 9: "Ensure that Rosin has always top priority for the AI server"):
//  - Rosin goes first. A request with the header X-Pool-Lane: rosin (the gate adds it for Rosin's
//    page) or rosin-discord (Rosin in Discord) starts the moment it arrives. Everyone else waits while
//    Rosin is talking, and for POOL_ROSIN_HOLD_MS after (Rosin often asks again right away: a tool
//    round, the next chat line), one at a time. Nobody waits forever: past POOL_LOW_MAX_WAIT_MS a
//    waiting request goes in anyway, beside Rosin.
//  - Rosin cuts in. Another caller's request that hasn't sent back its first byte yet (still reading
//    its prompt) is stopped when Rosin arrives and quietly started again after: its caller never sees it.
//    At most twice per request, and only in its first 30 seconds, so long jobs still finish.
//  - Rosin keeps its own seat. llama-server keeps what it last read in each slot; Rosin is pinned to
//    slot 0, Rosin in Discord to slot 1, Rosin's side jobs (looking at OBS, lore write-ups: lane
//    rosin-job) to slot 2 and everyone else to the slots after, so Rosin's long start (its instructions
//    and the conversation so far) stays read and only the newest lines are new each turn.
//    Needs llama-server started with 2 or more slots (the drop-in sets POOL_SLOTS=4).
//  - The brain stays loaded and awake. A one-word nudge on the last slot after 2 idle minutes keeps it
//    warm (never on Rosin's slot). If llama-server stops answering for 3 minutes while its service says
//    it's running and past loading, the service is restarted; if no pool service is running at all for
//    5 minutes, the last one is started again. `touch /root/ai-pool/pool-off` keeps the pool off.
//  - GET /pool-priority shows what's happening: lanes, queue, Rosin's recent waits and first words.
//
// No dependencies; Node 18+. Settings (environment):
//   POOL_PRIORITY_HOST      address to listen on (default: `tailscale ip -4`)
//   POOL_PRIORITY_PORT      default 8090
//   POOL_PRIORITY_UPSTREAM  llama-server (default http://127.0.0.1:8190)
//   POOL_LOW_AT_ONCE        other callers' requests running at once (default 1)
//   POOL_ROSIN_HOLD_MS      the others wait this long after Rosin's last reply (default 4000)
//   POOL_LOW_MAX_WAIT_MS    the longest anyone else waits (default 60000)
//   POOL_PREEMPT            "off" to never stop another caller's request for Rosin
//   POOL_WARM_MS            idle time before the warm nudge (default 120000, 0 = off)
//   POOL_WATCHDOG           "off" to never restart or start the pool services
//   POOL_SERVICES           which units are the pool (default ai-pool-solo,ai-pool-host,ai-pool-chain)

import http from "node:http";
import { execFileSync, execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

const env = process.env;
const num = (v, d) => (v !== undefined && v !== "" && Number.isFinite(+v) ? +v : d);
const UP = String(env.POOL_PRIORITY_UPSTREAM || "http://127.0.0.1:8190").replace(/\/+$/, "");
const PORT = num(env.POOL_PRIORITY_PORT, 8090);
const LOW_AT_ONCE = Math.max(1, num(env.POOL_LOW_AT_ONCE, 1));
const HOLD_MS = Math.max(0, num(env.POOL_ROSIN_HOLD_MS, 4000));
const LOW_MAX_WAIT_MS = Math.max(5000, num(env.POOL_LOW_MAX_WAIT_MS, 60000));
const PREEMPT = !/^(off|no|false|0)$/i.test(String(env.POOL_PREEMPT || ""));
const PREEMPT_WINDOW_MS = 30000, PREEMPT_MAX = 2;
const WARM_MS = Math.max(0, num(env.POOL_WARM_MS, 120000));
const WATCHDOG = !/^(off|no|false|0)$/i.test(String(env.POOL_WATCHDOG || ""));
const SERVICES = String(env.POOL_SERVICES || "ai-pool-solo,ai-pool-host,ai-pool-chain").split(",").map((s) => s.trim()).filter(Boolean);
const POOL_DIR = env.POOL_DIR || "/root/ai-pool";
const OFF_FILE = POOL_DIR + "/pool-off";
const STATE_DIR = env.STATE_DIRECTORY || "/var/lib/ai-pool-priority";
const MAX_BODY = 48 * 1024 * 1024;
const HIGH = new Set(["rosin", "rosin-discord", "rosin-job"]);
// The calls that make the model write (and so take its time). Everything else passes straight through.
const GENERATES = /^\/(?:v1\/)?(?:chat\/completions|completions|completion|infill|messages)$/;

let HOST = String(env.POOL_PRIORITY_HOST || "").trim();
if (!HOST) {
  try { HOST = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8", timeout: 8000 }).split("\n")[0].trim(); } catch {}
}
if (!HOST) { console.error("!! No address to listen on: tailscale ip -4 gave nothing. Set POOL_PRIORITY_HOST."); process.exit(1); }

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ── slots ──
let slots = 0, slotsAt = 0, lowTurn = 0;
async function refreshSlots(force = false) {
  if (!force && Date.now() - slotsAt < 30000) return slots;
  slotsAt = Date.now();
  const j = await fetch(UP + "/props", { signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const n = Number(j?.total_slots || 0);
  if (n && n !== slots) log(`llama-server has ${n} slot${n === 1 ? "" : "s"}${n < 2 ? ": Rosin can't keep a seat of its own (start it with POOL_SLOTS=4)" : ""}`);
  if (n) slots = n;
  return slots;
}
function slotFor(lane) {
  const n = slots;
  if (n < 2) return undefined;
  if (lane === "rosin") return 0;
  if (lane === "rosin-discord") return 1;
  if (lane === "rosin-job") return Math.min(2, n - 1);
  if (lane === "warm") return n - 1;
  if (n <= 3) return n - 1;
  return 3 + (lowTurn++ % (n - 3));
}
// The body with Rosin's seat (and cache_prompt) put in. A body that isn't JSON goes as it came.
function withSlot(buf, lane) {
  if (!buf.length) return buf;
  let j; try { j = JSON.parse(buf.toString("utf8")); } catch { return buf; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return buf;
  const s = slotFor(lane);
  if (s !== undefined && (j.id_slot === undefined || j.id_slot === null || j.id_slot === -1)) j.id_slot = s;
  if (HIGH.has(lane) && j.cache_prompt === undefined) j.cache_prompt = true;
  return Buffer.from(JSON.stringify(j));
}

// ── the line ──
const running = new Set();   // jobs talking to llama-server
const waiting = [];          // other callers' jobs, oldest first
let holdUntil = 0, lastActivity = Date.now(), pumpTimer = null, seq = 0;
const stats = { since: new Date().toISOString(), served: { rosin: 0, "rosin-discord": 0, "rosin-job": 0, other: 0 }, preempted: 0, waitedOut: 0, rosin: [] };

const highRunning = () => [...running].some((j) => j.high);
const lowRunning = () => [...running].filter((j) => !j.high).length;

function pump() {
  clearTimeout(pumpTimer); pumpTimer = null;
  const now = Date.now();
  // Past the longest wait, the oldest goes in beside Rosin.
  while (waiting.length && now - waiting[0].at >= LOW_MAX_WAIT_MS && lowRunning() < LOW_AT_ONCE + 1) {
    const j = waiting.shift(); stats.waitedOut++; start(j);
  }
  if (highRunning()) return;
  if (now < holdUntil) { if (waiting.length) pumpTimer = setTimeout(pump, holdUntil - now + 5); return; }
  while (waiting.length && lowRunning() < LOW_AT_ONCE) start(waiting.shift());
  if (waiting.length) pumpTimer = setTimeout(pump, Math.max(1000, LOW_MAX_WAIT_MS - (now - waiting[0].at)));
}

function arrive(job) {
  lastActivity = Date.now();
  if (job.high) {
    // Rosin cuts in: another caller's request still reading its prompt steps back and starts again later.
    if (PREEMPT) for (const j of running) {
      if (!j.high && !j.gotBytes && j.preempted < PREEMPT_MAX && Date.now() - j.startedAt < PREEMPT_WINDOW_MS) {
        j.preempting = true; j.ac.abort();
      }
    }
    start(job);
    return;
  }
  waiting.push(job);
  pump();
}

async function start(job) {
  job.startedAt = Date.now();
  job.ac = new AbortController();
  job.preempting = false;
  running.add(job);
  const waited = job.startedAt - job.at;
  const headers = {};
  for (const [k, v] of Object.entries(job.req.headers)) {
    if (!/^(host|connection|content-length|transfer-encoding|keep-alive|x-pool-lane|expect)$/i.test(k)) headers[k] = v;
  }
  await refreshSlots();
  const body = withSlot(job.body, job.lane);
  let res = null, reader = null, done = false;
  const finish = (why) => {
    if (done) return; done = true;
    running.delete(job);
    lastActivity = Date.now();
    if (job.high) holdUntil = Math.max(holdUntil, Date.now() + HOLD_MS);
    if (why) log(`${job.id} ${job.lane}: ${why}`);
    pump();
  };
  try {
    res = await fetch(UP + job.path, { method: job.req.method, headers: { ...headers, "content-type": headers["content-type"] || "application/json" }, body, signal: job.ac.signal });
    reader = res.body?.getReader() || null;
    const first = reader ? await reader.read() : { done: true };
    // Rosin cut in before a word came back: back in line, at the front, as if nothing happened.
    if (job.ac.signal.aborted && job.preempting && !job.gone) throw Object.assign(new Error("preempted"), { preempted: true });
    job.gotBytes = true;
    const out = {};
    res.headers.forEach((v, k) => { if (!/^(connection|content-length|transfer-encoding|keep-alive|content-encoding)$/i.test(k)) out[k] = v; });
    job.res.writeHead(res.status, out);
    if (job.high && res.ok) {
      const ttfb = Date.now() - job.at;
      stats.rosin.push({ at: new Date().toISOString(), lane: job.lane, waitedMs: waited, firstByteMs: ttfb });
      if (stats.rosin.length > 30) stats.rosin.shift();
    }
    if (!first.done) job.res.write(Buffer.from(first.value));
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      if (job.gone) throw Object.assign(new Error("caller hung up"), { gone: true });
      if (!job.res.write(Buffer.from(value))) await new Promise((r) => { job.res.once("drain", r); job.res.once("close", r); });
    }
    job.res.end();
    stats.served[HIGH.has(job.lane) ? job.lane : "other"]++;
    finish(job.high ? `answered (waited ${waited} ms, ${Date.now() - job.at} ms in all)` : "");
  } catch (e) {
    // cancel() answers with a promise that fails on an aborted stream: left uncaught, that took the whole door down.
    try { reader?.cancel()?.catch(() => {}); } catch {}
    if (e.preempted || (job.preempting && !job.gotBytes && !job.gone)) {
      job.preempted++; stats.preempted++;
      running.delete(job); done = true;
      log(`${job.id} ${job.lane}: stepped back for Rosin (${job.preempted}/${PREEMPT_MAX})`);
      job.at = Math.min(job.at, Date.now());
      waiting.unshift(job);
      pump();
      return;
    }
    if (job.gone) return finish("caller hung up");
    if (!job.res.headersSent) {
      const msg = res ? `llama-server answered ${res.status}` : "the AI Pool's brain isn't answering";
      job.res.writeHead(502, { "content-type": "application/json" });
      job.res.end(JSON.stringify({ error: { code: 502, message: msg, type: "unavailable_error" } }));
    } else job.res.destroy();
    finish(`failed: ${String(e.message || e).slice(0, 120)}`);
  }
}

// One stray failed promise must never take the door down: log it and keep serving.
process.on("unhandledRejection", (e) => log(`kept going after: ${String(e?.message || e).slice(0, 160)}`));

// ── passing other requests straight through ──
async function passThrough(req, res, buf) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!/^(host|connection|content-length|transfer-encoding|keep-alive|x-pool-lane|expect)$/i.test(k)) headers[k] = v;
  try {
    const r = await fetch(UP + req.url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : buf, signal: AbortSignal.timeout(10 * 60000) });
    const out = {};
    r.headers.forEach((v, k) => { if (!/^(connection|content-length|transfer-encoding|keep-alive|content-encoding)$/i.test(k)) out[k] = v; });
    res.writeHead(r.status, out);
    if (r.body) for await (const c of r.body) res.write(Buffer.from(c));
    res.end();
  } catch {
    if (!res.headersSent) { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { code: 502, message: "the AI Pool's brain isn't answering", type: "unavailable_error" } })); }
    else res.destroy();
  }
}

function readBody(req) {
  return new Promise((ok, bad) => {
    const parts = []; let n = 0;
    req.on("data", (c) => { n += c.length; if (n > MAX_BODY) { bad(Object.assign(new Error("too big"), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts)));
    req.on("error", bad);
  });
}

const server = http.createServer(async (req, res) => {
  const path = (req.url || "/").split("?")[0];
  if (req.method === "GET" && path === "/pool-priority") {
    const upNow = await health();
    if (upNow === "up") await refreshSlots(true);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({
      brain: upNow, slots, rosinSeat: slots >= 2,
      running: [...running].map((j) => ({ id: j.id, lane: j.lane, forMs: Date.now() - j.startedAt, writing: j.gotBytes })),
      waiting: waiting.map((j) => ({ id: j.id, lane: j.lane, forMs: Date.now() - j.at })),
      holdingForRosinMs: Math.max(0, holdUntil - Date.now()),
      ...stats,
    }, null, 2));
  }
  let buf;
  try { buf = await readBody(req); } catch (e) { res.writeHead(e.status || 400); return res.end(); }
  if (req.method !== "POST" || !GENERATES.test(path)) return passThrough(req, res, buf);
  const lane = String(req.headers["x-pool-lane"] || "").trim().toLowerCase().slice(0, 30) || "other";
  const job = { id: "#" + (++seq), lane, high: HIGH.has(lane), path: req.url, req, res, body: buf, at: Date.now(), preempted: 0, gotBytes: false, gone: false };
  res.on("close", () => {
    if (res.writableFinished) return;
    job.gone = true;
    const i = waiting.indexOf(job); if (i !== -1) { waiting.splice(i, 1); pump(); }
    job.ac?.abort();
  });
  arrive(job);
});
server.requestTimeout = 0; server.headersTimeout = 60000; server.keepAliveTimeout = 65000;
server.listen(PORT, HOST, () => log(`priority door on http://${HOST}:${PORT} -> ${UP} (others ${LOW_AT_ONCE} at once, hold ${HOLD_MS} ms, cut-in ${PREEMPT ? "on" : "off"})`));
server.on("error", (e) => { console.error("!! Can't listen:", e.message, e.code === "EADDRINUSE" ? "(is llama-server still on this port? Its service needs the priority drop-in.)" : ""); process.exit(1); });

// ── staying loaded and awake ──
// "up", "loading" or "down".
async function health() {
  const r = await fetch(UP + "/health", { signal: AbortSignal.timeout(10000) }).catch(() => null);
  return !r ? "down" : r.ok ? "up" : r.status === 503 ? "loading" : "down";
}
async function warm() {
  if (!WARM_MS || running.size || waiting.length || Date.now() - lastActivity < WARM_MS) return;
  if ((await refreshSlots(true)) < 2) return;   // the only slot is Rosin's: leave its cache alone
  if ((await health()) !== "up") return;
  lastActivity = Date.now();
  await fetch(UP + "/completion", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ prompt: "Hello", n_predict: 1, cache_prompt: false, id_slot: slotFor("warm") }) }).catch(() => null);
}
setInterval(() => { warm().catch(() => {}); }, 15000).unref();
// Asked again every 30 seconds: right after a start the brain is still loading and can't say yet.
setInterval(() => { refreshSlots(true).catch(() => {}); }, 30000).unref();
setTimeout(() => refreshSlots(true).catch(() => {}), 3000);

const sh = (cmd, args) => new Promise((ok) => execFile(cmd, args, { timeout: 30000 }, (err, out) => ok(err ? "" : String(out).trim())));
let downSince = 0, noneSince = 0;
function lastUnit() { try { return readFileSync(STATE_DIR + "/last-unit", "utf8").trim(); } catch { return ""; } }
function rememberUnit(u) { try { mkdirSync(STATE_DIR, { recursive: true }); if (lastUnit() !== u) writeFileSync(STATE_DIR + "/last-unit", u + "\n"); } catch {} }
async function activeUnit() {
  for (const u of SERVICES) if ((await sh("systemctl", ["is-active", u + ".service"])) === "active") return u;
  return "";
}
async function upForSec(unit) {
  const mono = Number(await sh("systemctl", ["show", "-p", "ActiveEnterTimestampMonotonic", "--value", unit + ".service"]));
  const up = Number(String(readFileSync("/proc/uptime", "utf8")).split(" ")[0]);
  return mono > 0 && up > 0 ? up - mono / 1e6 : 0;
}
async function watchdog() {
  if (!WATCHDOG) return;
  const unit = await activeUnit();
  if (!unit) {
    downSince = 0;
    if (existsSync(OFF_FILE)) { noneSince = 0; return; }
    noneSince ||= Date.now();
    const last = lastUnit();
    if (last && Date.now() - noneSince > 5 * 60000) {
      log(`no pool service running for 5 minutes: starting ${last} again (touch ${OFF_FILE} to keep it off)`);
      noneSince = Date.now();
      await sh("systemctl", ["start", last + ".service"]);
    }
    return;
  }
  noneSince = 0; rememberUnit(unit);
  const h = await health();
  if (h !== "down") { downSince = 0; return; }
  if ((await upForSec(unit)) < 12 * 60) return;   // still loading its model (a big one takes minutes)
  downSince ||= Date.now();
  if (Date.now() - downSince > 3 * 60000) {
    log(`${unit} says it's running but llama-server hasn't answered for 3 minutes: restarting it`);
    downSince = 0;
    await sh("systemctl", ["restart", unit + ".service"]);
  }
}
setInterval(() => { watchdog().catch(() => {}); }, 60000).unref();
setTimeout(() => watchdog().catch(() => {}), 10000).unref();

for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { server.close(); process.exit(0); });
