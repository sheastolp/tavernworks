// Rosin plays Minecraft (local-ai/gate/server.mjs, "Rosin plays Minecraft", and local-ai/gate/minecraft/player.mjs).
//  - the gate's settings: a bad server address, port or name is refused; nothing starts without a server
//  - switched on, the gate starts Rosin's player, which joins a stand-in Minecraft server (flying-squid) as its own player
//  - what happens in the world reaches every device in /api/sync (joined, what it said), with one device claiming each batch
//  - orders: game chat goes through, server commands and unknown orders are refused
//  - the OBS overlay reads Rosin's health and what it's doing with the stage pass, nothing more; a wrong pass is refused
//  - the 3D view is passed through behind the stage pass, both the page and its websocket
//  - the player gets none of the gate's own keys, and switching off makes Rosin leave
// Needs: npm ci in local-ai/gate/minecraft, and flying-squid installed here (the workflow does both).
// Run: node test_mcplay_gate.js
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18981, MC = 25611, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcplay-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);

fs.writeFileSync(path.join(dir, "server.js"), `
const mc = require(${JSON.stringify(require.resolve("flying-squid"))});
mc.createMCServer({ motd: "test", port: ${MC}, "max-players": 10, "online-mode": false, logging: false, gameMode: 0, difficulty: 1,
  generation: { name: "diamond_square", options: { worldHeight: 80 } }, kickTimeout: 10000, plugins: {}, modpe: false,
  "view-distance": 4, "player-list-text": { header: "x", footer: "y" }, "everybody-op": true, "max-entities": 50, version: "1.16.5" });
`);
let mcs = null, gate = null, log = "";
process.on("exit", () => { for (const p of [gate, mcs]) try { p && p.kill("SIGKILL"); } catch {} });
async function start() {
  try { await fetch(G + "/health"); throw new Error("port " + PORT + " is already in use"); } catch (e) { if (/in use/.test(e.message)) throw e; }
  gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env,
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    GATE_MC_VIEW_PORT: "18982", GH_TOKEN: "secret-token-for-the-test" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(G + "/health"); if (r.ok) return; } catch {} await wait(250); }
  throw new Error("gate didn't start\n" + log);
}
const H = (extra = {}) => ({ "Content-Type": "application/json", "X-Gate-Key": KEY, ...extra });
async function post(p, body, headers = H()) { const r = await fetch(G + p, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function get(p, headers = { "X-Gate-Key": KEY }) { const r = await fetch(G + p, { headers }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function until(fn, ms = 30000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(500); } return null; }

(async () => {
  try {
    mcs = spawn(process.execPath, [path.join(dir, "server.js")], { stdio: ["ignore", "pipe", "pipe"] });
    mcs.stderr.on("data", (d) => { log += "[mc] " + d; });
    await start();
    let r = await get("/health");
    ok(r.j.mcplay === true && r.j.mcplayInstalled === true, "the gate says it can play Minecraft and the player is installed", r.j);
    r = await get("/api/mcplay");
    ok(r.status === 200 && r.j.settings.on === false && r.j.now.up === false && r.j.settings.auth === "microsoft" && r.j.settings.name === "ArchScarf" && r.j.now.gamertag === "ArchScarf", "off at first, as ArchScarf with its Microsoft sign-in", r.j);
    ok((await get("/api/mcplay", {})).status === 401, "the settings need the laptop key");

    ok((await post("/api/mcplay/settings", { host: "evil host;rm" })).status === 400, "a bad server address is refused");
    ok((await post("/api/mcplay/settings", { port: 70000 })).status === 400, "a bad port is refused");
    ok((await post("/api/mcplay/settings", { name: "a b" })).status === 400, "a bad player name is refused");
    r = await post("/api/mcplay/settings", { on: true });
    ok(r.j.now && r.j.now.up === false && /server/i.test(r.j.now.why), "switched on with no server: it says to add one", r.j);
    r = await post("/api/mcplay/do", { what: "wood" });
    ok(r.status === 409, "orders wait until Rosin is in the world", r);

    // The stand-in server takes a few seconds to make its world.
    await until(async () => { try { execFileSync("bash", ["-c", `exec 3<>/dev/tcp/127.0.0.1/${MC}`]); return true; } catch { return false; } }, 60000);
    r = await post("/api/mcplay/settings", { edition: "java", host: "127.0.0.1:" + MC, name: "RosinTest", auth: "offline", auto: false });
    ok(r.j.settings.host === "127.0.0.1" && r.j.settings.port === MC && r.j.settings.name === "RosinTest", "host:port is split into server and port", r.j.settings);
    const up = await until(async () => { const s = await get("/api/sync"); return s.j.mcplay?.up && s.j.mcplay; }, 60000);
    ok(up && up.server === "127.0.0.1:" + MC && up.name === "RosinTest", "Rosin joins the world, and every device sees it in /api/sync", up || log.slice(-2000));
    const joined = await until(async () => (await get("/api/sync")).j.mcplay.events.find((e) => e.kind === "joined"));
    ok(joined && joined.n >= 1 && joined.big === true, "the join is a happening for Rosin to talk about", joined);

    // Only the player itself: none of the gate's keys.
    const kid = execFileSync("bash", ["-c", `pgrep -f 'minecraft/player.mjs' | head -1`]).toString().trim();
    const env = kid ? fs.readFileSync(`/proc/${kid}/environ`, "utf8") : "";
    ok(kid && /MC_PLAYER=/.test(env) && !/GATE_KEY|GH_TOKEN|secret-token/.test(env), "the player gets none of the gate's keys or tokens", kid);

    r = await post("/api/mcplay/do", { what: "chat", text: "hello from Rosin" });
    ok(r.j.ok === true, "game chat goes through", r);
    const said = await until(async () => (await get("/api/sync")).j.mcplay.events.find((e) => e.kind === "said"));
    ok(said && /hello from Rosin/.test(said.text), "what Rosin said comes back as a happening", said);
    ok((await post("/api/mcplay/do", { what: "chat", text: "/op someone" })).status === 400, "a server command is refused");
    ok((await post("/api/mcplay/do", { what: "dance" })).status === 400, "an unknown order is refused");
    r = await post("/api/mcplay/do", { what: "stay" });
    ok(r.j.ok === true, "a known order goes through");

    const last = (await get("/api/sync")).j.mcplay.last;
    r = await post("/api/mcplay/claim", { upto: last, from: "phone" });
    ok(r.j.ok === true, "the first device claims the batch", r.j);
    r = await post("/api/mcplay/claim", { upto: last, from: "pc" });
    ok(r.j.ok === false && r.j.by === "phone", "a second device can't claim it again", r.j);
    ok((await post("/api/mcplay/claim", { upto: last + 50, from: "pc" })).j.ok === false, "nobody claims what hasn't happened");

    const stage = (await post("/api/stage/pass", {})).j.pass;
    ok((await get("/api/mcplay/hud", {})).status === 401, "the overlay needs a pass");
    ok((await get("/api/mcplay/hud", { "X-Stage-Pass": "wrong-pass-123" })).status === 401, "a wrong pass is refused");
    await until(async () => typeof (await get("/api/mcplay/hud", { "X-Stage-Pass": stage })).j.health === "number", 15000);
    r = await get("/api/mcplay/hud", { "X-Stage-Pass": stage, Origin: "https://tavernworks.dev" });
    ok(r.status === 200 && r.j.up === true && r.j.name === "RosinTest" && typeof r.j.health === "number" && !("settings" in r.j) && !("events" in r.j), "the overlay reads Rosin's health with the stage pass, nothing more", r.j);
    ok((await post("/api/mcplay/settings", { on: false }, { "Content-Type": "application/json", "X-Stage-Pass": stage })).status === 401, "the stage pass can't change the settings");

    await until(async () => (await get("/api/sync")).j.mcplay.view, 20000);
    let v = await fetch(`${G}/mc/view/${stage}/`);
    const html = await v.text();
    ok(v.status === 200 && /<html|<script/i.test(html), "the 3D view's page comes through behind the pass", v.status);
    v = await fetch(`${G}/mc/view/wrong-pass-1234567/`);
    ok(v.status === 401, "the view with a wrong pass is refused", v.status);
    v = await fetch(`${G}/mc/view/${stage}/socket.io/?EIO=4&transport=polling`);
    const hs = await v.text();
    ok(v.status === 200 && /^0\{"sid"/.test(hs), "the view's socket handshake comes through", hs.slice(0, 80));
    const got = await new Promise((done) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/mc/view/${stage}/socket.io/?EIO=4&transport=websocket`);
      const t = setTimeout(() => { try { ws.close(); } catch {} done("timeout"); }, 8000);
      ws.onmessage = (m) => { clearTimeout(t); ws.close(); done(String(m.data)); };
      ws.onerror = () => { clearTimeout(t); done("error"); };
    });
    ok(/^0\{"sid"/.test(got), "the view's websocket comes through", got);
    const bad = await new Promise((done) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/mc/view/wrong-pass-1234567/socket.io/?EIO=4&transport=websocket`);
      ws.onopen = () => { ws.close(); done("open"); }; ws.onerror = () => done("refused");
    });
    ok(bad === "refused", "the websocket with a wrong pass is refused", bad);

    r = await post("/api/mcplay/settings", { on: false });
    ok(r.j.now.on === false, "switched off");
    const gone = await until(async () => { try { execFileSync("pgrep", ["-f", "minecraft/player.mjs"]); return false; } catch { return true; } }, 15000);
    ok(gone && (await get("/api/sync")).j.mcplay.up === false, "Rosin leaves the world and the player stops");
    ok(JSON.parse(fs.readFileSync(path.join(state, "mcplay.json"), "utf8")).host === "127.0.0.1", "the settings are kept on the laptop");
  } catch (e) { fail++; console.log("FAIL", e.stack || e.message); console.log(log.slice(-3000)); }
  console.log(`${pass} passed, ${fail} failed`);
  for (const p of [gate, mcs]) try { p && p.kill("SIGKILL"); } catch {}
  process.exit(fail ? 1 : 0);
})();
