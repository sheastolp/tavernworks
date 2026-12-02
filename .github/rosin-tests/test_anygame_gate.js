// Any game in auto clips on the laptop (local-ai/gate/server.mjs, "Auto clips"): Dying Light and any other game.
//  - the health check says the gate knows any game; nothing is playing at first
//  - the Windows app naming a game (Dying Light on Steam) puts it in /api/clips/list and /api/sync, from that device
//  - a clip marked then is labelled Dying Light; a game moment (reason "game") makes one too, his Ctrl+Alt+K tap says so
//  - Minecraft's own report still wins and still works; the Minecraft report and the any-game report don't undo each other
//  - the app saying none (null), or going quiet for over a minute, lets the game go
//  - with nothing from the PC, the Twitch category names the clip when it's a game ("Hollow Knight"), not "Just Chatting"
//  - "games" off: clips aren't named; game moments off: a moment does nothing, his tap still clips
//  - the settings survive a restart
// The gate's clock runs 20 times fast, so a minute passes in 3 seconds. Run: node test_anygame_gate.js
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18977, HELIX_PORT = 18978, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 700))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(150); } return false; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anygame-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
fs.writeFileSync(path.join(dir, "fastclock.mjs"), "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
fs.writeFileSync(path.join(state, "links.json"), JSON.stringify({ twitch: { clientId: "tcid", access: "tacc", refresh: "tref", exp: Date.now() + 1e12, userId: "555", login: "rosinhost" } }));

// A stand-in Twitch: the channel's category is whatever the test says.
let category = "Just Chatting", helixHits = 0;
const helixSrv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  if (u.pathname === "/helix/users") return res.end(JSON.stringify({ data: [{ id: "4242", login: "stonedsheamus" }] }));
  if (u.pathname === "/helix/channels") { helixHits++; return res.end(JSON.stringify({ data: [{ broadcaster_id: "4242", game_name: category, title: "Test" }] })); }
  if (u.pathname === "/helix/videos") return res.end(JSON.stringify({ data: [] }));
  res.statusCode = 404; res.end("{}");
}).listen(HELIX_PORT, "127.0.0.1");

let gate = null, log = "";
process.on("exit", () => { try { gate && gate.kill(); } catch {} try { helixSrv.close(); } catch {} });
async function start() {
  try { await fetch(G + "/health"); throw new Error("port " + PORT + " is already in use"); } catch (e) { if (/in use/.test(e.message)) throw e; }
  gate = spawn(process.execPath, ["--import", path.join(dir, "fastclock.mjs"), path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "20",
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    OLLAMA_URL: "http://127.0.0.1:9", GATE_YTDLP: "/nonexistent-ytdlp", GATE_TWITCH_ID_URL: `http://127.0.0.1:${HELIX_PORT}/id`,
    GATE_TWITCH_HELIX_URL: `http://127.0.0.1:${HELIX_PORT}/helix` }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(G + "/health"); if (r.ok) return; } catch {} await wait(250); }
  throw new Error("gate didn't start\n" + log);
}
async function stop() { if (!gate) return; const g = gate; gate = null; g.kill("SIGTERM"); await new Promise((r) => g.on("exit", r)); }
const H = { "Content-Type": "application/json", "X-Gate-Key": KEY };
async function post(p, body) { const r = await fetch(G + p, { method: "POST", headers: H, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function get(p) { const r = await fetch(G + p, { headers: { "X-Gate-Key": KEY } }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
const clips = (k, b = {}) => post("/api/clips/" + k, b);
const playing = async () => (await clips("list")).j.playing;
const item = async (id) => (await clips("list")).j.items.find((x) => x.id === id);

(async () => {
  try {
    await start();
    let r = await get("/health");
    ok(r.j.anygame === true && r.j.minecraft === true, "the health check says the gate knows any game", r.j);
    let g = await playing();
    ok(g && g.on === false && g.name === "" && g.moments === true && g.naming === true, "nothing playing at first; game moments and naming on", g);

    r = await clips("game", { any: { name: "Dying Light", store: "Steam", exe: "DyingLightGame.exe" }, label: "the Windows handheld" });
    ok(r.j.ok && r.j.playing?.on && r.j.playing.name === "Dying Light" && r.j.playing.source === "app" && r.j.playing.from === "the Windows handheld" && r.j.playing.store === "Steam",
      "the Windows app names Dying Light on Steam", r.j);
    ok(r.j.minecraft?.on === false, "and that isn't Minecraft", r.j.minecraft);
    r = await get("/api/sync");
    ok(r.j.playing?.name === "Dying Light", "every device hears it in /api/sync", r.j.playing);

    r = await clips("mark", { reason: "tap", by: "Sheamus", note: "Ctrl+Alt+K" });
    ok(r.j.ok && r.j.item.game === "Dying Light" && /Ctrl\+Alt\+K/.test(r.j.item.reasons[0]), "his Ctrl+Alt+K clips, labelled Dying Light", r.j);
    const first = r.j.item?.id;
    await wait(3300);   // over a minute on the gate's clock: past the one-a-minute limit and the 45 s merge window
    await clips("game", { any: { name: "Dying Light", store: "Steam", exe: "DyingLightGame.exe" }, label: "the Windows handheld" });   // the app says it again
    r = await clips("mark", { reason: "game", note: "Dying Light: chat said RIP (3 viewers)" });
    ok(r.j.ok && !r.j.merged && r.j.item.game === "Dying Light" && r.j.item.reasons[0] === "Dying Light: chat said RIP (3 viewers)", "a game moment makes its own clip, labelled Dying Light", r.j);
    await wait(3300);

    // Minecraft's report and the any-game report don't undo each other; Minecraft wins while it runs.
    // (The app says what's running every few seconds; a minute without word lets it go, so say it again here.)
    await clips("game", { any: { name: "Dying Light", store: "Steam" }, label: "the Windows PC" });
    r = await clips("game", { minecraft: "java", launcher: false, label: "the Windows PC" });
    ok(r.j.minecraft?.on && r.j.playing?.name === "Minecraft Java Edition" && r.j.playing.source === "minecraft", "Minecraft running wins", r.j);
    r = await clips("game", { minecraft: "", launcher: false, label: "the Windows PC" });
    ok(r.j.playing?.name === "Dying Light", "Minecraft closed: back to Dying Light (the any-game report stands)", r.j.playing);
    r = await clips("game", { any: { name: "Hollow\u0000 Knight <b>", store: "Steam" }, label: "the Windows PC" });
    ok(r.j.playing?.name === "Hollow Knight b" || r.j.playing?.name === "Hollow Knight  b".replace(/\s+/g, " "), "names are cleaned", r.j.playing);
    r = await clips("game", { any: null, label: "the Windows PC" });
    ok(r.j.playing?.on === false && r.j.playing.app === true, "the app says no game: none", r.j.playing);

    r = await clips("game", { any: { name: "Celeste", store: "Steam" }, label: "the Windows PC" });
    ok(r.j.playing?.name === "Celeste", "a small game by name", r.j.playing);
    ok(await until(async () => (await playing()).on === false, 6000), "the app going quiet for over a minute lets the game go");

    // Nothing from the PC: the Twitch category names the clip, when it's a game.
    category = "Just Chatting";
    r = await clips("mark", { reason: "tap", by: "Sheamus" });
    const chat = r.j.item?.id;
    ok(r.j.ok && r.j.item.game === "", "no game known when it's marked", r.j);
    await wait(800);
    ok((await item(chat))?.game === "", "Just Chatting isn't a game, so the clip isn't named", await item(chat));
    await wait(6100);   // past the two-minute category cache and the merge window
    category = "Hollow Knight";
    r = await clips("mark", { reason: "tap", by: "Sheamus" });
    const cat = r.j.item?.id;
    ok(await until(async () => (await item(cat))?.game === "Hollow Knight"), "the Twitch category names it when it's a game", await item(cat));
    g = await playing();
    ok(g.on && g.name === "Hollow Knight" && g.source === "twitch", "and Clips says he's playing it, from Twitch", g);
    const hits = helixHits;
    await wait(300);
    r = await clips("mark", { reason: "tap", by: "Sheamus" });   // merges; the category is still fresh
    ok(helixHits === hits, "Twitch isn't asked again within two minutes", helixHits - hits);

    // Switches.
    r = await clips("settings", { games: false });
    ok(r.j.ok && r.j.settings.games === false && r.j.playing.on === false && r.j.playing.naming === false, "naming games off", r.j);
    await wait(3300);
    await clips("game", { any: { name: "Dying Light", store: "Steam" }, label: "the Windows PC" });
    r = await clips("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok && r.j.item.game === "", "naming off: clips aren't named", r.j);
    await wait(800);
    ok((await item(r.j.item.id))?.game === "", "not even from Twitch", await item(r.j.item.id));
    await clips("settings", { games: true, game: false });
    await wait(3300);
    await clips("game", { any: { name: "Dying Light", store: "Steam" }, label: "the Windows PC" });
    r = await clips("mark", { reason: "game", note: "Dying Light: chat said RIP" });
    ok(!r.j.ok && r.j.why === "off", "game moments off: a moment does nothing", r.j);
    r = await clips("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok && r.j.item.game === "Dying Light", "his own tap still clips, named", r.j);
    ok((await item(first))?.game === "Dying Light", "the first clip still says Dying Light");

    await stop(); await start();
    const l = (await clips("list")).j;
    ok(l.settings.games === true && l.settings.game === false, "the settings survive a restart", l.settings);
    ok(l.items.some((x) => x.game === "Dying Light"), "and so do the clips' games");
  } catch (e) { fail++; console.log("FAIL crashed", e.stack, log.slice(-2000)); }
  await stop();
  helixSrv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
