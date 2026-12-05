// Minecraft in auto clips on the laptop (local-ai/gate/server.mjs, "Auto clips"), Bedrock and Java Edition. The gate's
// clock runs 20 times fast, so a minute passes in 3 seconds.
//  - Minecraft mode starts off on auto; the Windows app saying Bedrock (or Java) is running turns it on, named for the
//    edition; "" turns it off; anything else counts as not running
//  - every device hears it in /api/sync; the health check says the gate knows Minecraft
//  - a Minecraft moment (reason "game") makes a clip labelled with the game; his Ctrl+Alt+K tap says so in its reason
//  - Minecraft moments off: a moment does nothing, his own tap still clips
//  - his kills and deaths aren't held back by the one-a-minute rule: a new clip that starts where the last one ends
//  - mode Off wins over a running game; mode On works with nothing running; the settings survive a restart
//  - the app going quiet for over a minute turns auto mode off; OBS on a "Minecraft" scene turns it on
// Run: node test_minecraft_gate.js
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18976, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 700))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
fs.writeFileSync(path.join(dir, "fastclock.mjs"), "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
let gate = null, log = "";
process.on("exit", () => { try { gate && gate.kill(); } catch {} });
async function start() {
  try { await fetch(G + "/health"); throw new Error("port " + PORT + " is already in use"); } catch (e) { if (/in use/.test(e.message)) throw e; }
  gate = spawn(process.execPath, ["--import", path.join(dir, "fastclock.mjs"), path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "20",
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    OLLAMA_URL: "http://127.0.0.1:9", GATE_YTDLP: "/nonexistent-ytdlp" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(G + "/health"); if (r.ok) return; } catch {} await wait(250); }
  throw new Error("gate didn't start\n" + log);
}
async function stop() { if (!gate) return; const g = gate; gate = null; g.kill("SIGTERM"); await new Promise((r) => g.on("exit", r)); }
const H = { "Content-Type": "application/json", "X-Gate-Key": KEY };
async function post(p, body) { const r = await fetch(G + p, { method: "POST", headers: H, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function get(p) { const r = await fetch(G + p, { headers: { "X-Gate-Key": KEY } }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
const clips = (k, b = {}) => post("/api/clips/" + k, b);
const mc = async () => (await clips("list")).j.minecraft;

(async () => {
  try {
    await start();
    let r = await get("/health");
    ok(r.j.minecraft === true && r.j.clips === true, "the health check says the gate knows Minecraft", r.j);
    let m = await mc();
    ok(m && m.on === false && m.mode === "auto" && m.running === null && m.moments === true, "starts off, mode auto, Minecraft moments on", m);

    r = await post("/api/clips/game", {});
    ok(r.status === 401 || r.status === 403 || r.status === 200, "game answers", r.status);
    r = await fetch(G + "/api/clips/game", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    ok(r.status === 401 || r.status === 403, "no laptop key, no say", r.status);

    r = await clips("game", { minecraft: "bedrock", launcher: false, label: "the Windows handheld" });
    ok(r.j.ok && r.j.minecraft.on && r.j.minecraft.edition === "bedrock" && r.j.minecraft.name === "Minecraft Bedrock Edition" && r.j.minecraft.from === "the Windows handheld",
      "the Windows app says Bedrock is running: Minecraft mode on, named Bedrock Edition", r.j);
    r = await get("/api/sync");
    ok(r.j.minecraft?.on === true && r.j.minecraft.edition === "bedrock", "every device hears it in /api/sync", r.j.minecraft);

    r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: Sheamus died" });
    ok(r.j.ok && !r.j.merged && r.j.item.game === "Minecraft Bedrock Edition" && r.j.item.reasons[0] === "Minecraft Bedrock Edition: Sheamus died", "a death makes a clip labelled Bedrock", r.j);
    const first = r.j.item?.id;
    r = await clips("mark", { reason: "tap", by: "Sheamus", note: "Minecraft, Ctrl+Alt+K" });
    ok(r.j.ok && r.j.merged && r.j.item.id === first && r.j.item.reasons.includes("Sheamus asked (Minecraft, Ctrl+Alt+K)"), "his Ctrl+Alt+K right then joins it and says so", r.j);
    r = await clips("list");
    ok(r.j.items.length === 1 && r.j.items[0].game === "Minecraft Bedrock Edition", "the list shows the game on the clip", r.j.items);

    await wait(3500);   // a minute later in the gate's time, so the next automatic clip isn't held back
    m = await mc();
    ok(m.on === false && m.running === null, "a minute with no word from the app: off again", m);
    await clips("game", { minecraft: "bedrock", label: "the Windows handheld" });   // the app says so every 20 s
    r = await clips("settings", { game: false });
    ok(r.j.settings?.game === false && r.j.minecraft?.moments === false, "Minecraft moments switched off", r.j);
    r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: chat said RIP (3 viewers)" });
    ok(r.j.ok === false && r.j.why === "off", "a moment does nothing while they're off", r.j);
    r = await clips("mark", { reason: "tap", by: "Sheamus", note: "Minecraft, the Clip button" });
    ok(r.j.ok && !r.j.merged && r.j.item.game === "Minecraft Bedrock Edition", "his own tap still clips, labelled", r.j);
    await clips("settings", { game: true });

    // His kills and deaths aren't held back by the one-automatic-clip-a-minute rule (other moments still are).
    const tapClip = r.j.item;
    await wait(2500);   // 50 s later in the gate's time: too late to join, inside the minute
    r = await clips("mark", { reason: "busy", note: "8 messages in 10 s" });
    ok(r.j.ok === false && r.j.why === "busy", "chat getting busy inside the minute is still held back", r.j);
    r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: Sheamus got a kill" });
    ok(r.j.ok && !r.j.merged && r.j.item.id !== tapClip?.id && r.j.item.reasons[0] === "Minecraft Bedrock Edition: Sheamus got a kill",
      "a kill inside the minute still makes its own clip", r.j);
    const killClip = r.j.item;
    const startOf = (c) => c.at - (c.secs - 15) * 1000, endOf = (c) => c.at + 15000;   // 15 s after the moment, the rest before
    ok(killClip && tapClip && startOf(killClip) >= endOf(tapClip) - 1000 && killClip.secs >= 5 && killClip.secs <= 45, "it starts no earlier than the last clip ends", [tapClip, killClip]);
    r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: Sheamus got another kill (2 in a row)" });
    ok(r.j.ok && r.j.merged && r.j.item.id === killClip?.id && r.j.item.reasons.length === 2, "the next kill right after joins that clip", r.j);

    // A kill clip always shows the fight before the kill: the page says how long ago the kill itself was (it's seen a few
    // seconds late, when its XP shows), and the clip starts at least 12 s before that moment, even right after another
    // clip. A kill late in a clip still waiting for Twitch makes the clip run on past it.
    {
      let gnow = (await clips("list")).j.now;
      await wait(Math.max(0, (killClip.at + 40000 - gnow) / 20));   // 40 s after the first kill, in the gate's time
      r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: Sheamus got a kill" });
      const K2 = r.j.item;
      ok(r.j.ok && r.j.merged && K2?.id === killClip?.id && K2.secs * 1000 >= (killClip.at + 40000) - (killClip.at - 30000) + 15000 - 1000,
        "a kill late in a waiting clip makes it run on 15 s past the kill", { K2, killClip });
      await wait(4000);   // 80 s later in the gate's time: its own clip
      await clips("game", { minecraft: "bedrock", label: "the Windows handheld" });   // the app says so every 20 s
      gnow = (await clips("list")).j.now;
      r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: Sheamus got a kill", ago: 8000 });
      const K3 = r.j.item;
      ok(r.j.ok && !r.j.merged && K3 && Math.abs(K3.at - (gnow - 8000)) < 2500, "the clip is placed at the kill itself (8 s before the page told the laptop)", { K3, gnow });
      ok(K3 && (K3.secs - 15) >= 12, "and starts at least 12 s before the kill", K3);
      r = await clips("mark", { reason: "game", note: "Minecraft Bedrock Edition: Sheamus got a kill", ago: 90000 });
      ok(r.j.ok && r.j.merged && r.j.item?.id === K3?.id, "a moment said to be from long ago counts as now (no stray clip from minutes back)", r.j);
    }
    r = await clips("list");
    const itemsNow = r.j.items.length;

    r = await clips("settings", { mc: "off" });
    ok(r.j.settings?.mc === "off" && r.j.minecraft?.on === false, "mode Off wins over a running game", r.j.minecraft);
    r = await clips("settings", { mc: "sideways" });
    ok(r.j.settings?.mc === "off", "a mode that isn't one is ignored", r.j.settings);
    r = await clips("game", { minecraft: "java", label: "the Windows PC" });
    ok(r.j.minecraft.on === false && r.j.minecraft.edition === "java", "Java running, still off while Off", r.j.minecraft);
    r = await clips("settings", { mc: "auto" });
    ok(r.j.minecraft.on && r.j.minecraft.name === "Minecraft Java Edition", "back to auto: Java Edition on", r.j.minecraft);
    r = await clips("game", { minecraft: "pocket", label: "the Windows PC" });
    ok(r.j.minecraft.on === false && r.j.minecraft.edition === "" && r.j.minecraft.running === false, "an edition that isn't one counts as not running", r.j.minecraft);
    r = await clips("game", { minecraft: "", launcher: true, label: "the Windows PC" });
    ok(r.j.minecraft.on === false && r.j.minecraft.launcher === true, "the launcher alone isn't the game", r.j.minecraft);
    r = await clips("settings", { mc: "on" });
    ok(r.j.minecraft.on && r.j.minecraft.name === "Minecraft", "mode On with nothing running: plain Minecraft", r.j.minecraft);
    await clips("settings", { mc: "auto" });

    await clips("game", { minecraft: "bedrock", label: "the Windows handheld" });
    ok((await mc()).on === true, "Bedrock again: on");
    await wait(3600);   // over a minute in the gate's time with no word from the app
    m = await mc();
    ok(m.on === false && m.running === null, "the app going quiet for a minute turns auto mode off", m);

    r = await post("/api/stage/pull", { page: "obs", wait: 0, first: true, status: { scene: "Minecraft Bedrock" } });
    m = await mc();
    ok(m.on === true && m.scene === true && m.name === "Minecraft", "OBS on a Minecraft scene turns it on", [r.status, r.j, m]);

    await clips("settings", { mc: "off", game: false });
    await stop(); await start();
    r = await clips("list");
    ok(r.j.settings.mc === "off" && r.j.settings.game === false && r.j.items.length === itemsNow && r.j.items.every((x) => x.game), "settings and labelled clips survive a restart", r.j.settings);
  } catch (e) { fail++; console.log("FAIL crashed", e.stack, log.slice(-2000)); }
  await stop();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
