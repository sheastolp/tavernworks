// Rosin plays Minecraft, signing in for a friend's world or a Realm (local-ai/gate/server.mjs), with a stand-in player
// (no real Microsoft or Xbox here). checks that:
//  - the sign-in code shows, then goes away the moment the player says it's signed in ("Signed in. Joining ...")
//  - a code from a player that's gone is dropped (entering it would do nothing)
//  - a sign-in that ran out tries again in about 5 s with a fresh code, not minutes later
//  - a friend's world that won't connect waits at most a minute between tries
//  - switching on again ("Try now") goes right away
// Run: node test_mcplay_signin_gate.js
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18987, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 400))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcsign-"));
const state = path.join(dir, "state"), mc = path.join(dir, "mc");
fs.mkdirSync(state); fs.mkdirSync(path.join(mc, "node_modules", "bedrock-protocol"), { recursive: true });
// the stand-in player: what it does comes from a file the test writes, read once at start
const plan = path.join(dir, "plan.json");
fs.writeFileSync(path.join(mc, "bedrock.mjs"), `
import { readFileSync } from "node:fs";
const p = JSON.parse(readFileSync(${JSON.stringify(plan)}, "utf8"));
const send = (m) => process.send?.(m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
send({ t: "code", code: p.code, url: "https://www.microsoft.com/link", expires: Date.now() + 900000 });
await wait(p.signAfter);
if (p.signin === "timeout") { send({ t: "error", why: "The sign-in code ran out.", signin: true }); await wait(100); process.exit(1); }
send({ t: "signedin" });
await wait(p.failAfter);
send({ t: "error", why: "found the world but connecting timed out" });
await wait(100);
process.exit(1);
`);
let gate = null, log = "";
process.on("exit", () => { try { gate && gate.kill("SIGKILL"); } catch {} });
const call = async (m, u, b) => { const r = await fetch(G + u, { method: m, headers: { "Content-Type": "application/json", Origin: "https://tavernworks.dev", "X-Gate-Key": KEY }, body: b ? JSON.stringify(b) : undefined }); return r.json(); };
const now = async () => (await call("GET", "/api/mcplay")).now || {};
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(200); } return false; };

(async () => {
  gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env,
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    GATE_MC_DIR: mc, GATE_MC_VIEW_PORT: "18988" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(G + "/health")).ok) break; } catch {} await wait(250); }

  // signs in after 1.5 s, then can't connect
  fs.writeFileSync(plan, JSON.stringify({ code: "AAAA1111", signAfter: 1500, failAfter: 1500 }));
  await call("POST", "/api/mcplay/settings", { edition: "bedrock", join: "friend", friend: "StonedSheamus", on: true });
  ok(await until(async () => (await now()).code?.code === "AAAA1111", 4000), "the sign-in code shows");
  ok(await until(async () => { const n = await now(); return !n.code && /^Signed in\. Joining StonedSheamus's world/.test(n.why); }, 4000), "it goes away once signed in", await now());
  ok(await until(async () => /connecting timed out.*Trying again in/.test((await now()).why), 4000), "a failed join says why", await now());
  const n1 = await now();
  ok(!n1.code, "and no old code is left on the page", n1);
  const secs = Number((/Trying again in (\d+) s/.exec(n1.why) || [])[1]);
  ok(secs > 0 && secs <= 60, "a friend's world tries again within a minute", n1.why);

  // Try now: switching on again goes right away
  fs.writeFileSync(plan, JSON.stringify({ code: "BBBB2222", signAfter: 60000, failAfter: 1000 }));
  await call("POST", "/api/mcplay/settings", { on: true });
  ok(await until(async () => (await now()).code?.code === "BBBB2222", 3000), "switching on again starts right away (Try now)", await now());

  // the code runs out: a fresh one in about 5 s
  await call("POST", "/api/mcplay/settings", { on: false });
  fs.writeFileSync(plan, JSON.stringify({ code: "CCCC3333", signin: "timeout", signAfter: 800 }));
  await call("POST", "/api/mcplay/settings", { on: true });
  ok(await until(async () => /Trying again in 5 s/.test((await now()).why), 4000), "a sign-in that ran out tries again in 5 s", await now());
  fs.writeFileSync(plan, JSON.stringify({ code: "DDDD4444", signAfter: 60000, failAfter: 1000 }));
  ok(await until(async () => (await now()).code?.code === "DDDD4444", 9000), "with a fresh code", await now());

  await call("POST", "/api/mcplay/settings", { on: false });
  ok(!(await now()).code, "switching off drops the code");
  gate.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) console.log(log.slice(-2000));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e, log.slice(-2000)); process.exit(1); });
