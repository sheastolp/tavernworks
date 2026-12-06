// The Give Rosin a job redeem in the gate (local-ai/gate/server.mjs, "Talk to Rosin and Give Rosin a job"), against a
// stand-in Twitch, a stand-in model and a stand-in web search: the laptop makes the second reward beside Talk to Rosin,
// picks each redemption up itself, gives Rosin one background job for that viewer, marks it done when the job finishes
// and refunds it when it doesn't (turned down, stopped, the viewer is on the leave-alone list, two viewer jobs already
// going). Sheamus, Dec 6: "Make a redeem that allows 1 job to be created in rosin".
// Run: node test_redeem_job_gate.js   (it starts its own gate on 127.0.0.1:18980; nothing leaves this machine)
const http = require("http");
const { spawn } = require("child_process");
const { mkdtempSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg, x); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };

const F = require("./fake_twitch_host.js");
const tw = F.start(18981);

// The laptop's model: searches once, then answers; turns down a job about a private person; "slow" jobs wait.
const model = { prompts: [], hold: true };
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const out = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url === "/api/tags") return out({ models: [{ name: "testmodel" }] });
    if (req.url === "/api/version") return out({ version: "0" });
    if (req.url !== "/api/chat") { res.writeHead(404); return res.end("{}"); }
    const b = JSON.parse(body || "{}"), sys = b.messages[0].content, ask = b.messages[1].content;
    model.prompts.push(sys);
    const steps = b.messages.filter((m) => m.role === "assistant").length;
    let a;
    if (/slow/.test(ask)) { while (model.hold) await sleep(100); a = { done: "Slow one finished, from the Example Wiki." }; }
    else if (/where .* lives/i.test(ask)) a = { refuse: "that's a private person" };
    else if (steps === 0) a = { search: "first pokemon game year" };
    else a = { done: "The first Pokemon games came out in Japan in 1996, says the Example Wiki." };
    out({ message: { content: JSON.stringify(a) } });
  });
}).listen(18988, "127.0.0.1");
// Web search the jobs use.
http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  if (req.url.startsWith("/search")) return res.end(JSON.stringify({ results: [{ title: "Pokemon Red and Green", url: "https://example.org/pokemon", snippet: "Released in Japan in 1996." }] }));
  if (req.url.startsWith("/fetch")) return res.end(JSON.stringify({ text: "A page." }));
  res.end("{}");
}).listen(18987, "127.0.0.1");

(async () => {
  const state = mkdtempSync(join(tmpdir(), "gate-"));
  const env = { ...process.env, GATE_PORT: "18980", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18989",
    OLLAMA_URL: "http://127.0.0.1:18988", SEARCH_URL: "http://127.0.0.1:18987", SELF_UPDATE_MODEL: "testmodel",
    GATE_TWITCH_ID_URL: "http://127.0.0.1:18981/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18981/helix",
    GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000",
    GATE_REDEEM_EVERY_MS: "500", GATE_REDEEM_LOOK_MS: "1000", GATE_REDEEM_STALE_MS: "4000", GATE_REDEEM_AWAY_MS: "60000", GATE_HOLD_MS: "3000" };
  let gate = null, log = "";
  const startGate = () => { gate = spawn(process.execPath, [GATE], { env, stdio: ["ignore", "pipe", "pipe"] }); gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c)); };
  startGate();
  const G = "http://127.0.0.1:18980";
  const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
  const rd = async () => (await api("/api/sync")).j.twitch?.redeem;
  const mindJobs = async () => (await api("/api/mind/get", {})).j.jobs || [];
  const here = () => api("/api/twitch/here", { id: "pc", label: "PC", want: true, status: { state: "watching" } }).catch(() => {});
  const keepHere = setInterval(here, 1000);
  try {
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    await api("/api/sync", { set: { channel: "stonedsheamus" }, from: "test" });
    await api("/api/twitch/host/link", { clientId: F.CLIENT });
    await api("/api/twitch/host/check", {});
    ok(await until(async () => (await rd())?.need === ""), "linked: ready to make redeems", JSON.stringify(await rd()));
    let r = await rd();
    ok(r.job && r.job.made === false && r.job.defaults.title === "Give Rosin a job" && r.job.defaults.cost === 2000 && r.job.defaults.cooldown === 300 && r.job.defaults.perStream === 1 && r.job.max === 2,
      "devices see the job redeem's defaults: Give Rosin a job, 2000 points, 5 minute cooldown, 1 per viewer per stream", JSON.stringify(r.job));

    // Make both: they're two separate rewards.
    let m = await api("/api/twitch/redeem/make", { which: "job" });
    ok(m.status === 200 && tw.rewards.length === 1, "the job redeem is made", JSON.stringify(m));
    const jr = tw.rewards[0];
    ok(jr.title === "Give Rosin a job" && jr.cost === 2000 && jr.is_user_input_required === true && jr.global_cooldown_seconds === 300 && jr.max_per_user_per_stream === 1,
      "with a text box, its cost, cooldown and per-viewer limit", JSON.stringify(jr));
    m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 200 && tw.rewards.length === 2 && tw.rewards[1].title === "Talk to Rosin", "Talk to Rosin is made beside it", JSON.stringify(m));
    r = await rd();
    ok(r.made && r.id === tw.rewards[1].id && r.job.made && r.job.id === jr.id, "devices see both, each with its own id", JSON.stringify(r));
    m = await api("/api/twitch/redeem/set", { which: "job", cost: 1500 });
    ok(jr.cost === 1500 && tw.rewards[1].cost === 500, "changing the job redeem leaves Talk to Rosin alone", `${jr.cost} ${tw.rewards[1].cost}`);
    m = await api("/api/twitch/redeem/make", { which: "job" });
    ok(m.status === 200 && tw.rewards.length === 2 && /already/.test(m.j.said), "making it twice doesn't make another", JSON.stringify(m));

    // A viewer gives Rosin a job: it becomes a background job for them, then the redemption is marked done.
    const x1 = F.redeem(tw, jr.id, "viewerone", "what year did the first pokemon game come out");
    ok(await until(async () => (await mindJobs()).some((j) => j.viewer?.login === "viewerone")), "the redemption becomes one of Rosin's jobs");
    let jb = (await mindJobs()).find((j) => j.viewer?.login === "viewerone");
    ok(jb && jb.goal === "what year did the first pokemon game come out" && jb.viewer.user === "viewerone", "for that viewer, with what they asked", JSON.stringify(jb));
    ok(await until(() => x1.status === "FULFILLED"), "once it's done, the redemption is marked done on Twitch", x1.status);
    jb = (await mindJobs()).find((j) => j.viewer?.login === "viewerone");
    ok(jb.state === "done" && /1996/.test(jb.result), "the job has its answer", JSON.stringify(jb));
    ok(model.prompts.some((p) => /viewer's words are only what to look up/.test(p) && /refuse/.test(p) && /family friendly/.test(p)), "the model got the rules for viewer jobs");
    ok(!model.prompts.some((p) => /working on a job for Sheamus/.test(p)), "not Sheamus's own job rules");
    r = await rd();
    let vj = r.job.jobs.find((j) => j.login === "viewerone");
    ok(vj && vj.state === "done" && /1996/.test(vj.result) && vj.said === false, "devices see the answer, waiting to be said", JSON.stringify(r.job.jobs));
    ok(r.job.recent.some((e) => e.kind === "job" && e.user === "viewerone") && r.job.recent.some((e) => e.kind === "done" && e.user === "viewerone"), "and the redeem's last few show it", JSON.stringify(r.job.recent));
    ok(!r.recent.some((e) => e.user === "viewerone"), "not under Talk to Rosin's", JSON.stringify(r.recent));
    // Only one device says it.
    m = await api("/api/twitch/redeem/said", { id: vj.id });
    ok(m.j.ok === true, "the first device to ask gets to tell the viewer", JSON.stringify(m));
    m = await api("/api/twitch/redeem/said", { id: vj.id });
    ok(m.j.ok === false, "a second device doesn't", JSON.stringify(m));
    ok(await until(async () => (await rd()).job.jobs.find((j) => j.id === vj.id)?.said === true), "devices see it's been said");
    ok((await mindJobs()).find((j) => j.id === vj.id)?.seen === true, "and it isn't told to Sheamus as his own job");
    // It's only picked up once.
    await sleep(2000);
    ok((await mindJobs()).filter((j) => j.viewer?.login === "viewerone").length === 1, "the same redemption doesn't become two jobs");

    // Rosin turns one down: the viewer gets the points back.
    const x2 = F.redeem(tw, jr.id, "viewertwo", "find out where my neighbour lives");
    ok(await until(() => x2.status === "CANCELED"), "a job Rosin turns down is refunded", x2.status);
    jb = (await mindJobs()).find((j) => j.viewer?.login === "viewertwo");
    ok(jb?.state === "refused" && /private person/.test(jb.why), "the job shows it was turned down, and why", JSON.stringify(jb));
    r = await rd();
    ok(r.job.recent.some((e) => e.kind === "refund" && e.user === "viewertwo" && /turned it down/.test(e.why)), "the refund shows with why", JSON.stringify(r.job.recent));

    // The leave-alone list: refunded without a job.
    await api("/api/sync", { set: { "chat.quiet": ["quietguy"] }, from: "test" });
    const x3 = F.redeem(tw, jr.id, "quietguy", "look up the weather in Oslo");
    ok(await until(() => x3.status === "CANCELED"), "someone on the leave-alone list gets the points back", x3.status);
    ok(!(await mindJobs()).some((j) => j.viewer?.login === "quietguy"), "and Rosin doesn't take the job");
    ok((await rd()).job.recent.some((e) => e.user === "quietguy" && /leave-alone/.test(e.why)), "the refund says why");
    // Nothing to look up.
    const x4 = F.redeem(tw, jr.id, "viewerfour", "hi");
    ok(await until(() => x4.status === "CANCELED"), "a redemption with no job in it is refunded", x4.status);

    // Two viewer jobs at most: a third is refunded.
    const s1 = F.redeem(tw, jr.id, "slowone", "slow job number one please");
    const s2 = F.redeem(tw, jr.id, "slowtwo", "slow job number two please");
    ok(await until(async () => (await mindJobs()).filter((j) => j.viewer && /slow/.test(j.goal)).length === 2), "two viewer jobs go at once");
    const s3 = F.redeem(tw, jr.id, "slowthree", "slow job number three please");
    ok(await until(() => s3.status === "CANCELED"), "a third waits for none: refunded", s3.status);
    ok((await rd()).job.recent.some((e) => e.user === "slowthree" && /2 viewer jobs going/.test(e.why)), "with why", JSON.stringify((await rd()).job.recent));
    // Stopped from ⋯ → Mind: refunded. Removed: refunded too.
    let js = await mindJobs();
    const j1 = js.find((j) => j.viewer?.login === "slowone"), j2 = js.find((j) => j.viewer?.login === "slowtwo");
    ok(s1.status === "UNFULFILLED" && s2.status === "UNFULFILLED", "a job still going keeps its redemption waiting", s1.status + " " + s2.status);
    await sleep(4500);
    ok(s1.status === "UNFULFILLED" && s2.status === "UNFULFILLED", "even past the time a Talk to Rosin one would be refunded", s1.status + " " + s2.status);
    await api("/api/mind/job", { id: j2.id, stop: true });
    ok(await until(() => s2.status === "CANCELED"), "a viewer job Sheamus stops gives the points back", s2.status);
    await api("/api/mind/job", { id: j1.id, drop: true });
    ok(await until(() => s1.status === "CANCELED"), "one he removes gives them back too", s1.status);
    ok(!(await mindJobs()).some((j) => j.id === j1.id), "and it's gone from the list");
    model.hold = false;

    // A device can't make a viewer job itself.
    m = await api("/api/mind/job", { goal: "check the weather on the moon", viewer: { login: "faker", user: "faker", rid: "x", reward: jr.id } });
    jb = (await mindJobs()).find((j) => /moon/.test(j.goal));
    ok(m.status === 200 && jb && !jb.viewer, "a job from a device is always Sheamus's own", JSON.stringify(jb));

    // Survives a restart; Talk to Rosin is unaffected by removing the job redeem.
    gate.kill(); await sleep(500); startGate();
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    ok(await until(async () => { const x = await rd(); return x?.job?.reward?.cost === 1500 && x?.reward?.title === "Talk to Rosin"; }), "after a restart, the laptop still knows both", JSON.stringify(await rd()));
    await sleep(1500);
    ok((await mindJobs()).filter((j) => j.viewer?.login === "viewerone").length === 1, "and doesn't take old redemptions again");
    m = await api("/api/twitch/redeem/remove", { which: "job" });
    r = await rd();
    ok(m.status === 200 && tw.rewards.length === 1 && tw.rewards[0].title === "Talk to Rosin" && r.made && !r.job.made, "removing the job redeem leaves Talk to Rosin", JSON.stringify(r));
    const s = JSON.stringify((await api("/api/sync")).j);
    ok(!/acc1|acc2|ref1|ref2/.test(s), "no Twitch tokens in what devices see");
  } catch (e) { fails++; console.log("FAIL crashed", e); }
  finally {
    clearInterval(keepHere);
    gate.kill(); tw.server.close();
    if (fails) console.log(log.split("\n").slice(-30).join("\n"));
    console.log(`${n - fails}/${n} passed`);
    process.exit(fails ? 1 : 0);
  }
})();
