// Whether Sheamus is live on Twitch, in the gate (local-ai/gate/server.mjs, "Is Sheamus live on Twitch?"), against a
// stand-in Twitch: the laptop asks Twitch now and then and every device sees the answer in /api/sync (twitch.live), so
// Rosin talks to him as an everyday companion off stream (Sheamus, Dec 2: "When im not actively streaming, dont talk
// like there is a chat or stream"). Nothing linked: it can't tell (null). Linked: live, then offline when the stream ends.
// Run: node test_live_gate.js   (it starts its own gate on 127.0.0.1:18950; nothing leaves this machine)
const { spawn } = require("child_process");
const { mkdtempSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg, x); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(250); } return false; };

const F = require("./fake_twitch_host.js");
const tw = F.start(18951);

(async () => {
  const state = mkdtempSync(join(tmpdir(), "gate-"));
  const gate = spawn(process.execPath, [GATE], { env: { ...process.env, GATE_PORT: "18950", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18959",
    OLLAMA_URL: "http://127.0.0.1:18958", GATE_TWITCH_ID_URL: "http://127.0.0.1:18951/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18951/helix", GATE_LIVE_EVERY_MS: "1500" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c));
  const G = "http://127.0.0.1:18950";
  const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
  const live = async () => (await api("/api/sync")).j.twitch?.live;
  try {
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    await api("/api/sync", { set: { channel: "stonedsheamus" }, from: "test" });
    await sleep(3500);
    let l = await live();
    ok(l && "on" in l && l.on === null && l.age === null, "with nothing linked, devices see that the laptop can't tell", JSON.stringify(l));
    ok(!tw.calls.some((c) => c.p === "/helix/streams"), "and it doesn't ask Twitch");

    // His channel linked (as for host powers): the stream is live.
    tw.who = { user_id: "111", login: "stonedsheamus" }; tw.pending = 0; tw.live = true;
    await api("/api/twitch/host/link", { clientId: F.CLIENT });
    const linked = await api("/api/twitch/host/check", {});
    ok(linked.status === 200 && linked.j.linked, "his channel links", JSON.stringify(linked));
    ok(await until(async () => (await live())?.on === true), "devices see he's live", JSON.stringify(await live()));
    l = await live();
    ok(l.startedAt > 0 && l.age !== null && l.age < 10000, "with when it started, and a fresh answer", JSON.stringify(l));
    ok(tw.calls.some((c) => c.p === "/helix/streams" && c.q.user_id === "111"), "it asked Twitch about his own channel");
    ok(/twitch: stream is live/.test(log), "the laptop's log says it went live");

    // The stream ends.
    tw.live = false;
    ok(await until(async () => (await live())?.on === false), "devices see he's offline once the stream ends", JSON.stringify(await live()));
    ok(/twitch: stream is offline/.test(log), "the log says so");
    l = await live();
    ok(l.startedAt === 0, "and no start time while offline", JSON.stringify(l));

    // Live again.
    tw.live = true;
    ok(await until(async () => (await live())?.on === true), "and live again when the next stream starts");
    const s = JSON.stringify((await api("/api/sync")).j);
    ok(!s.includes("acc1") && !s.includes("acc2") && !s.includes("ref1"), "no Twitch tokens in what devices see");
  } catch (e) { fails++; console.log("FAIL crashed", e); }
  finally {
    gate.kill(); tw.server.close();
    if (fails) console.log(log.slice(-3000));
    console.log(`${n - fails}/${n} passed`);
    process.exit(fails ? 1 : 0);
  }
})();
