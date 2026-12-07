// Rosin plays Minecraft Bedrock (local-ai/gate/server.mjs, "Rosin plays Minecraft", and local-ai/gate/minecraft/bedrock.mjs).
// It runs the real player in a small practice Bedrock world (bedrock-world/, a Dragonfly server: a few trees, a stone
// patch with coal and iron, and stand-in zombies and cows that the test calls up) and checks that:
//  - Bedrock is the default, on Bedrock's port; a Realm or a friend's world can be picked; bad settings are refused
//  - switched on, the gate starts the Bedrock player, which joins as its own player (trying again when a join is refused)
//  - it talks in game chat and hears it; it chops wood, crafts its tools and mines; it fights off a zombie and hunts a cow
//  - it dies and comes back; every happening reaches the devices in /api/sync
//  - Rosin is ArchScarf by default (its own Microsoft account); here it joins the practice world without signing in
//  - the stream view is the game through Rosin's eyes in 3D, behind the stage pass: the viewer's page, then its socket
//    sends the blocks around Rosin as Java blocks (grass, the trees it chops) and where its eyes are; the map is at map/
//  - the player gets none of the gate's keys, and switching off makes Rosin leave
// Needs: npm ci in local-ai/gate/minecraft, and the practice world built (go build in bedrock-world; BEDROCK_WORLD = its
// path). Run: BEDROCK_WORLD=/tmp/bwsrv node test_mcplay_bedrock_gate.js
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18983, MC = 19141, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
const WORLD = process.env.BEDROCK_WORLD || "/tmp/bwsrv";
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcbed-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
let world = null, gate = null, log = "";
const seen = [];   // what the practice world reports, one JSON line each
process.on("exit", () => { for (const p of [gate, world]) try { p && p.kill("SIGKILL"); } catch {} });

function startWorld() {
  world = spawn(WORLD, ["127.0.0.1:" + MC], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  world.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { seen.push(JSON.parse(l)); } catch {} } });
  world.stderr.on("data", (d) => { log += "[world] " + d; });
}
const tell = (cmd) => world.stdin.write(cmd + "\n");
async function start() {
  try { await fetch(G + "/health"); throw new Error("port " + PORT + " is already in use"); } catch (e) { if (/in use/.test(e.message)) throw e; }
  gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env,
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    GATE_MC_VIEW_PORT: "18984", GH_TOKEN: "secret-token-for-the-test" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(G + "/health"); if (r.ok) return; } catch {} await wait(250); }
  throw new Error("gate didn't start\n" + log);
}
const H = (extra = {}) => ({ "Content-Type": "application/json", "X-Gate-Key": KEY, ...extra });
async function post(p, body, headers = H()) { const r = await fetch(G + p, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function get(p, headers = { "X-Gate-Key": KEY }) { const r = await fetch(G + p, { headers }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function until(fn, ms = 30000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(500); } return null; }
const events = async () => (await get("/api/sync")).j.mcplay?.events || [];
const happened = (kind, re, ms = 60000) => until(async () => (await events()).find((e) => e.kind === kind && (!re || re.test(e.text))), ms);
const inWorld = (pred, ms = 60000) => until(async () => seen.find(pred), ms);
// The 3D view's socket, through the gate like OBS gets it: what it sends in a few seconds.
async function watchEyes(stage) {
  const io = require(require.resolve("socket.io-client", { paths: [path.join(__dirname, "../../local-ai/gate/minecraft")] }));
  const Chunk = require(require.resolve("prismarine-chunk", { paths: [path.join(__dirname, "../../local-ai/gate/minecraft")] }))("1.21.4");
  const md = require(require.resolve("minecraft-data", { paths: [path.join(__dirname, "../../local-ai/gate/minecraft")] }))("1.21.4");
  const out = { version: null, first: null, chunks: 0, blocks: new Set(), feet: seen.find((e) => e.ev === "ready")?.y ?? 0 };   // the practice world's ground
  const s = io(G, { path: `/mc/view/${stage}/socket.io`, transports: ["websocket"], forceNew: true });
  s.on("version", (v) => { out.version = v; });
  s.on("position", (p) => { out.first ||= p; });
  s.on("loadChunk", ({ chunk }) => {
    out.chunks++;
    const c = Chunk.fromJson(chunk);
    for (let y = 0; y < 256; y++) for (let z = 0; z < 16; z += 1) for (let x = 0; x < 16; x += 1) { const id = c.getBlockStateId({ x, y, z }); if (id) out.blocks.add(md.blocksByStateId[id]?.name); }
  });
  await wait(6000);
  s.close();
  return out;
}
const doing = async (what, extra = {}) => (await post("/api/mcplay/do", { what, ...extra })).j.ok === true;

(async () => {
  try {
    startWorld();
    ok(await inWorld((e) => e.ev === "ready", 30000), "the practice world is up");
    await start();
    let r = await get("/health");
    ok(r.j.mcplay === true && r.j.mcplayInstalled === true, "the gate says it can play Minecraft and the Bedrock player is installed", r.j);
    r = await get("/api/mcplay");
    ok(r.j.settings.edition === "bedrock" && r.j.settings.join === "server" && r.j.settings.port === 19132 && r.j.settings.on === false, "Bedrock by default, on Bedrock's port, off at first", r.j.settings);
    ok(r.j.settings.name === "ArchScarf" && r.j.settings.auth === "microsoft" && r.j.now.gamertag === "ArchScarf", "Rosin plays as ArchScarf, signed in with its Microsoft account, by default", r.j);

    ok((await post("/api/mcplay/settings", { realm: "Bad <realm>" })).status === 400, "a bad Realm name is refused");
    ok((await post("/api/mcplay/settings", { friend: "x".repeat(40) })).status === 400, "a bad gamertag is refused");
    r = await post("/api/mcplay/settings", { join: "friend", on: true });
    ok(r.j.now && r.j.now.up === false && /gamertag/i.test(r.j.now.why), "a friend's world with no gamertag: it says to add one", r.j.now);
    r = await post("/api/mcplay/settings", { join: "realm", realm: "Tavern Realm", on: false });
    ok(r.j.settings.join === "realm" && r.j.now.server === "the Realm Tavern Realm", "a Realm can be picked, by its name", r.j.now);
    r = await post("/api/mcplay/settings", { edition: "java" });
    ok(r.j.settings.edition === "java" && r.j.settings.port === 25565, "switching to Java moves to Java's port", r.j.settings);
    r = await post("/api/mcplay/settings", { edition: "bedrock", join: "server" });
    ok(r.j.settings.edition === "bedrock" && r.j.settings.port === 19132, "and back to Bedrock's", r.j.settings);

    r = await post("/api/mcplay/settings", { host: "127.0.0.1:" + MC, name: "RosinTest", auth: "offline", auto: false, on: true });   // the practice world has no sign-in
    ok(r.j.settings.host === "127.0.0.1" && r.j.settings.port === MC, "host:port is split into server and port", r.j.settings);
    // A Dragonfly server turns away about half of all joins from players like this one; the gate tries again.
    const up = await until(async () => { const s = await get("/api/sync"); return s.j.mcplay?.up && s.j.mcplay; }, 150000);
    ok(up && up.edition === "bedrock" && up.server === "127.0.0.1:" + MC && /Bedrock/.test(up.version), "Rosin joins the Bedrock world, and every device sees it in /api/sync", up || log.slice(-2500));
    ok(await inWorld((e) => e.ev === "join" && e.name === "RosinTest", 5000), "the world sees Rosin join as its own player");
    ok(await happened("joined"), "the join is a happening for Rosin to talk about");

    const kid = execFileSync("bash", ["-c", `pgrep -f 'minecraft/bedrock.mjs' | head -1`]).toString().trim();
    const env = kid ? fs.readFileSync(`/proc/${kid}/environ`, "utf8") : "";
    ok(kid && /MC_PLAYER=/.test(env) && !/GATE_KEY|GH_TOKEN|secret-token/.test(env), "the player gets none of the gate's keys or tokens", kid);

    ok(await doing("chat", { text: "hello from Rosin" }), "game chat goes through");
    ok(await inWorld((e) => e.ev === "chat" && e.from === "RosinTest" && e.msg === "hello from Rosin", 10000), "the world gets Rosin's chat line");
    ok((await post("/api/mcplay/do", { what: "chat", text: "/op someone" })).status === 400, "a server command is refused");
    tell("say hi Rosin");
    ok(await happened("chat", /hi Rosin/, 10000), "Rosin hears game chat");

    ok(await doing("wood"), "told to chop wood");
    ok(await inWorld((e) => e.ev === "break" && /log/.test(e.block), 60000), "it chops a log in the world");
    ok(await happened("done", /logs/, 90000), "and says how many logs it has");
    ok(await doing("tools"), "told to make tools");
    ok(await happened("crafted", /pickaxe/, 60000), "it crafts a pickaxe at its own crafting table");
    ok(await inWorld((e) => e.ev === "place" && /crafting_table/.test(e.block), 5000), "the crafting table is really placed in the world");
    ok(await doing("mine"), "told to mine");
    ok(await inWorld((e) => e.ev === "break" && /stone|ore/.test(e.block), 90000), "it digs stone");

    ok(await doing("stay"), "told to stay put");
    tell("mob zombie 2 0");
    ok(await inWorld((e) => e.ev === "killed" && /zombie/.test(e.mob), 40000), "it fights off a zombie by itself");
    ok(await happened("kill", /zombie/, 10000), "and the kill is a happening");
    tell("mob cow 3 0");
    ok(await doing("hunt"), "told to hunt");
    ok(await inWorld((e) => e.ev === "killed" && /cow/.test(e.mob), 40000), "it hunts the cow");

    tell("hurt 25");
    ok(await happened("died", null, 15000), "it dies");
    ok(await happened("respawned", null, 20000), "and comes back");
    ok(!(await events()).some((e) => e.kind === "hurt" && /\b0 of 20/.test(e.text)), "no 'hit, 0 health left' line after dying");

    const last = (await get("/api/sync")).j.mcplay.last;
    ok((await post("/api/mcplay/claim", { upto: last, from: "phone" })).j.ok === true, "one device claims each batch to speak");

    const stage = (await post("/api/stage/pass", {})).j.pass;
    await until(async () => (await get("/api/sync")).j.mcplay.view, 20000);
    let v = await fetch(`${G}/mc/view/${stage}/`);
    const html = await v.text();
    ok(v.status === 200 && /index\.js/.test(html), "the 3D view's page comes through behind the pass", v.status);
    const eyes = await watchEyes(stage);
    ok(eyes.version === "1.21.4" && eyes.first && typeof eyes.first.yaw === "number" && typeof eyes.first.pitch === "number", "the view looks through Rosin's eyes", eyes.first);
    ok(eyes.chunks >= 9 && eyes.blocks.has("grass_block") && (eyes.blocks.has("oak_log") || eyes.blocks.has("oak_leaves")), "the view gets the world around Rosin as Java blocks, the trees too", { chunks: eyes.chunks, blocks: [...eyes.blocks].slice(0, 20) });
    ok(eyes.first.pos.y >= 0 && Math.abs(eyes.first.pos.y - (eyes.feet + 64)) < 8, "lifted into the heights the viewer draws (the practice world is below 0)", { cam: eyes.first.pos, feet: eyes.feet });
    v = await fetch(`${G}/mc/view/${stage}/map/`);
    ok(v.status === 200 && /map\.json/.test(await v.text()), "the map from above is still there, at map/", v.status);
    v = await fetch(`${G}/mc/view/${stage}/map/map.json`);
    const map = await v.json().catch(() => null);
    ok(v.status === 200 && map && map.up === true && Array.isArray(map.cells) && map.cells.length === 2 * map.r + 1, "its data is Rosin's surroundings", map && { up: map.up, r: map.r, rows: map.cells?.length });
    ok((await fetch(`${G}/mc/view/wrong-pass-1234567/map.json`)).status === 401, "the map with a wrong pass is refused");
    r = await get("/api/mcplay/hud", { "X-Stage-Pass": stage });
    ok(r.status === 200 && r.j.up === true && typeof r.j.health === "number" && !("events" in r.j), "the overlay reads Rosin's health with the stage pass, nothing more", r.j);

    r = await post("/api/mcplay/settings", { on: false });
    ok(r.j.now.on === false, "switched off");
    const gone = await until(async () => { try { execFileSync("pgrep", ["-f", "minecraft/bedrock.mjs"]); return false; } catch { return true; } }, 15000);
    ok(gone && (await inWorld((e) => e.ev === "quit", 10000)), "Rosin leaves the world and the player stops");
  } catch (e) { fail++; console.log("FAIL", e.stack || e.message); }
  if (fail) console.log(log.slice(-4000));
  console.log(`${pass} passed, ${fail} failed`);
  for (const p of [gate, world]) try { p && p.kill("SIGKILL"); } catch {}
  process.exit(fail ? 1 : 0);
})();
