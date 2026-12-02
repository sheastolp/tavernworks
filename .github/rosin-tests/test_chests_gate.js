// The Fortnite treasure chest counter on the laptop (local-ai/gate/server.mjs, "Fortnite").
//  - add, take back, a new match, a new stream, the best match, fixing a count by hand, and the limits
//  - the Windows app's report turns Fortnite mode on, and it goes off again a minute after the app stops reporting
//  - Fortnite starting on the PC begins a new match; "new match" twice in a row counts once
//  - the chest counter page in OBS reads the count with the stage pass (and waits for the next change), nothing more
//  - every device hears the count in /api/sync; the counts survive a restart; a chest hours later starts a new stream
// Run: node test_chests_gate.js
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18975, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chests-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
// The gate's clock runs 20 times fast, so a minute passes in 3 seconds.
fs.writeFileSync(path.join(dir, "fastclock.mjs"), "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");

let gate = null, log = "";
process.on("exit", () => { try { gate && gate.kill(); } catch {} });
async function start() {
  // Another test's gate left on this port would answer for ours (with a normal clock), so make sure the port is free.
  try { await fetch(G + "/health"); throw new Error("port " + PORT + " is already in use"); } catch (e) { if (/in use/.test(e.message)) throw e; }
  gate = spawn(process.execPath, ["--import", path.join(dir, "fastclock.mjs"), path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "20",
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off", GATE_CHEST_NEW_STREAM_MS: "30000" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(G + "/health"); if (r.ok) return; } catch {} await wait(250); }
  throw new Error("gate didn't start\n" + log);
}
async function stop() { if (!gate) return; const g = gate; gate = null; g.kill("SIGTERM"); await new Promise((r) => g.on("exit", r)); }
const H = (extra = {}) => ({ "Content-Type": "application/json", "X-Gate-Key": KEY, ...extra });
async function post(p, body, headers = H()) { const r = await fetch(G + p, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function get(p, headers = { "X-Gate-Key": KEY }) { const r = await fetch(G + p, { headers }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
const op = (b) => post("/api/chests", b);

(async () => {
  try {
    await start();
    let r = await get("/api/chests");
    ok(r.status === 200 && r.j.match === 0 && r.j.on === false && r.j.mode === "auto" && r.j.say === true && r.j.running === null, "starts at 0, Fortnite off, mode auto", r.j);

    r = await op({ op: "add", by: "Sheamus", kind: "tap" });
    ok(r.j.ok && r.j.match === 1 && r.j.stream === 1 && r.j.best === 1 && r.j.matches === 1, "add one: 1 this match, 1 this stream, match 1", r.j);
    r = await op({ op: "add", n: 2, kind: "voice" });
    ok(r.j.match === 3 && r.j.stream === 3 && r.j.best === 3 && r.j.total === 3, "add two more: 3", r.j);
    r = await op({ op: "add", n: -1, kind: "tap" });
    ok(r.j.match === 2 && r.j.stream === 2 && r.j.best === 2, "take one back: 2, and the best goes back with it", r.j);
    r = await op({ op: "add", n: 9 });
    ok(r.status === 400, "more than 5 at once is refused", r);
    r = await op({ op: "add", n: 0 });
    ok(r.status === 400, "adding 0 is refused", r);

    r = await op({ op: "match", kind: "hotkey" });
    ok(r.j.ok && r.j.match === 0 && r.j.stream === 2 && r.j.best === 2 && r.j.matches === 2, "new match: match 0, stream keeps 2, best 2, match 2", r.j);
    r = await op({ op: "match", kind: "tap" });
    ok(r.j.same === true && r.j.matches === 2, "a second new match right away counts once", r.j);
    r = await op({ op: "add" });
    ok(r.j.match === 1 && r.j.best === 2 && !r.j.newBest, "1 chest in match 2: best stays 2", r.j);
    await op({ op: "add", n: 2 });
    r = await op({ op: "add" });
    ok(r.j.match === 4 && r.j.best === 4 && r.j.newBest === true && r.j.stream === 6, "4 in match 2: a new best match", r.j);
    r = await op({ op: "add", n: -1 });
    ok(r.j.match === 3 && r.j.best === 3, "taking one back after a new best puts the best back to 3", r.j);
    r = await op({ op: "add", n: -3 });
    r = await op({ op: "add", n: -1 });
    ok(r.j.match === 0 && r.j.best === 2, "never below 0, and the best falls back to the earlier match's 2", r.j);
    await op({ op: "add", n: 3 });

    r = await op({ op: "set", match: 7, best: 9 });
    ok(r.j.match === 7 && r.j.best === 9 && r.j.stream >= 7, "fix by hand: match 7, best 9", r.j);
    r = await op({ op: "set", match: -2 });
    ok(r.j.match === 0 || r.status === 400, "a count below 0 can't be set", r);
    r = await op({ op: "set", match: 3 });
    r = await op({ op: "wat" });
    ok(r.status === 400, "an unknown step is refused", r);

    // The Windows app reports Fortnite.
    r = await post("/api/chests/game", { fortnite: false, epic: true, label: "Legion Go 2" });
    ok(r.j.on === false && r.j.running === false && r.j.epic === true, "Epic open, Fortnite not running: mode stays off", r.j);
    const matchesBefore = r.j.matches;
    r = await post("/api/chests/game", { fortnite: true, epic: true, label: "Legion Go 2" });
    ok(r.j.on === true && r.j.running === true && r.j.from === "Legion Go 2", "Fortnite running on the Legion: Fortnite mode on", r.j);
    ok(r.j.match === 0 && r.j.matches === matchesBefore + 1, "Fortnite starting begins a new match", r.j);
    r = await post("/api/chests/game", { fortnite: true, epic: true, label: "Legion Go 2" });
    ok(r.j.matches === matchesBefore + 1, "still running: no second new match", r.j);

    // The OBS page reads it with the stage pass, never anything else.
    const passJ = (await post("/api/stage/pass", {})).j;
    ok(!!passJ.pass, "a stage pass exists", passJ);
    r = await get("/api/chests", { "X-Stage-Pass": passJ.pass });
    ok(r.status === 200 && r.j.on === true && typeof r.j.match === "number", "the OBS page reads the count with the stage pass", r.j);
    r = await get("/api/chests", { "X-Stage-Pass": "wrongwrongwrongwrong" });
    ok(r.status === 401, "a wrong pass is turned away", r.status);
    r = await post("/api/chests", { op: "add" }, { "Content-Type": "application/json", "X-Stage-Pass": passJ.pass });
    ok(r.status === 401, "the stage pass can't change the count", r.status);
    // It waits for the next change.
    const rev = (await get("/api/chests")).j.rev;
    const t0 = Date.now();
    const waiting = get(`/api/chests?since=${rev}&wait=20`, { "X-Stage-Pass": passJ.pass });
    await wait(400);
    await op({ op: "add", kind: "hotkey" });
    r = await waiting;
    ok(r.j.rev > rev && Date.now() - t0 < 5000 && r.j.match === 1, "the OBS page hears a chest at once", { took: Date.now() - t0, j: r.j });

    // Sync carries it to every device.
    r = await get("/api/sync");
    ok(r.j.chests && r.j.chests.match === 1 && r.j.chests.on === true, "every device hears the count in /api/sync", r.j.chests);
    r = await get("/api/stage");
    ok(r.j.pages && r.j.pages.chests && r.j.pages.chests.label === "Chest counter", "the chest counter is one of the pages in OBS", r.j.pages);

    // Mode switch.
    r = await op({ op: "mode", mode: "off" });
    ok(r.j.on === false && r.j.mode === "off", "switched off: off even while Fortnite runs", r.j);
    r = await op({ op: "mode", mode: "sideways" });
    ok(r.status === 400, "a mode other than auto, on or off is refused", r);
    await op({ op: "mode", mode: "auto" });
    r = await op({ op: "say", on: false });
    ok(r.j.say === false, "Rosin's chest callouts can be switched off", r.j);

    // A minute and a bit (3+ s here) without the app's report: Fortnite mode goes off by itself.
    await wait(3600);
    r = await get("/api/chests");
    ok(r.j.on === false && r.j.running === null, "no word from the Windows app for a minute: Fortnite mode off", r.j);
    // The app's game list (any game) says Fortnite though its own Fortnite report never came: the counter still shows.
    r = await post("/api/clips/game", { any: { name: "Fortnite", store: "Epic Games", exe: "FortniteClient-Win64-Shipping.exe" }, label: "Legion Go 2" });
    r = await get("/api/chests");
    ok(r.j.on === true && r.j.playing === "app", "the app's game list saying Fortnite turns Fortnite mode on too", r.j);
    r = await post("/api/clips/game", { any: { name: "Dying Light", store: "Steam" }, label: "Legion Go 2" });
    r = await get("/api/chests");
    ok(r.j.on === false && !r.j.playing, "another game: Fortnite mode off", r.j);
    await post("/api/clips/game", { any: null, label: "Legion Go 2" });
    r = await op({ op: "mode", mode: "on" });
    ok(r.j.on === true, "switched on by hand: on with no app", r.j);

    // A new stream.
    r = await op({ op: "stream", kind: "tap" });
    ok(r.j.stream === 0 && r.j.match === 0 && r.j.matches === 0 && r.j.best >= 4, "new stream: 0 and 0, best match kept", r.j);
    r = await op({ op: "stream", auto: true });
    ok(r.j.same === true, "OBS going live right after doesn't start another", r.j);
    await op({ op: "add", n: 2 });
    // Hours later (30 seconds of the gate's time in this test, under 2 s here): the next chest starts a new stream's count.
    await wait(1800);
    r = await op({ op: "add" });
    ok(r.j.stream === 1 && r.j.match === 1 && r.j.matches === 1 && r.j.log.some((l) => l.what === "stream" && l.kind === "auto"), "a chest hours after the last one starts a new stream", r.j);
    await op({ op: "add" });

    // Restart: the counts stay, Fortnite's running state doesn't.
    await wait(600);
    await stop(); await start();
    r = await get("/api/chests");
    ok(r.j.match === 2 && r.j.stream === 2 && r.j.mode === "on" && r.j.say === false && r.j.running === null && r.j.log.length > 0, "after a restart the counts and the mode are kept", r.j);
    r = await get("/api/chests", {});
    ok(r.status === 401, "without a key or pass the count isn't shown", r.status);
  } catch (e) { fail++; console.log("FAIL crashed", e.stack); console.log(log.slice(-3000)); }
  await stop();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
