// Kill clips for any game in Rosin's page (rosin-kill-eyes.js, rosin-game.js, rosin-clips.js) against a gate of its own
// on 127.0.0.1:18982, with frames drawn in the page standing in for the window shared in ⋯ → Watch (a moving world, a
// HUD, and "+125 XP" popping up at the top right on a kill, Dying Light 2 style; parkour XP pops up in blue in the
// same spot). Stand-ins, not real Dying Light frames.
//  - the Windows app names Dying Light: the chip offers Teach kills; without Watch sharing it says to share first
//  - Teach kills, then Ctrl+Alt+K right after three kills: the chip says Kills on and Clips says where the sign is
//  - a later kill (no key pressed) makes a clip labelled Dying Light, "Sheamus got a kill"; parkour XP doesn't
//  - Pause kill clips: a kill makes nothing; Resume: it does again; it's remembered after a reload
//  - a second game (Chained Beasts from the Xbox app) starts untaught; Forget kills forgets Dying Light's
//  - phone: Teach kills says to share the game on the device he plays on; chip and Clips fit at phone, Legion Go 2 and
//    Windows app sizes; no emojis in what Rosin knows; no page errors
// Run with the repo root served on 127.0.0.1:8099: node test_kill_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18982", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const EMOJI = /\p{Extended_Pictographic}/u;

// The gate's clock runs four times as fast, so its one-auto-clip-a-minute limit and 45 s joining pass in 15 s and 11 s.
const state = fs.mkdtempSync(path.join(os.tmpdir(), "killpage-"));
const clock = path.join(state, "..", path.basename(state) + "-fastclock.mjs");
fs.writeFileSync(clock, "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
const gate = spawn(process.execPath, ["--import", clock, path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "4", GATE_PORT: "18982", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979", GATE_YTDLP: "/nonexistent-ytdlp",
  GATE_TWITCH_HELIX_URL: "http://127.0.0.1:9/helix" }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => { try { gate.kill(); } catch {} });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const api = (p, b) => fetch(GATE + p, b ? { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-gate-key": KEY } }).then((r) => r.json());
const clips = async () => (await api("/api/clips/list", {})).items || [];
const killMarks = async (rx = /got (?:a|another) kill/) => (await clips()).reduce((n, x) => n + x.reasons.filter((r) => rx.test(r)).length, 0);

async function device(browser, s, { start = "/rosin/" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
  await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  ctx.asked = [];
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort(); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(([KEY]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: false, model: "qwen3.5:test", chatter: false, "init.level": 0 };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", s.w + "x" + s.h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
// A stand-in for the shared game window: a new drawn frame every 600 ms (Watch's fast looks), the world sliding along.
// window.__sign = { kind: "kill" | "parkour", at } shows that popup for two seconds.
async function fakeWatch(p) {
  await p.evaluate(() => {
    const W = 960, H = 540, c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    let last = { n: -1 }, cam = 0;
    const draw = (n) => {
      cam += 14 + (n % 5);
      const tile = 44;
      for (let ty = 0; ty < H; ty += tile) for (let tx = -tile; tx < W + tile; tx += tile) {
        const col = Math.floor((tx + cam) / tile), row = ty / tile, sh = ((Math.sin(col * 12.9898 + row * 78.233) * 43758.5453) % 1 + 1) % 1;
        const x = tx - (cam % tile), v = 70 + sh * 110;
        g.fillStyle = `rgb(${v},${v * 0.92},${v * 0.8})`; g.fillRect(x, ty, tile, tile);
        if (sh > 0.6) { g.fillStyle = `rgb(${255 - v},${255 - v},${250 - v})`; g.fillRect(x + 12, ty + 12, 11, 11); }
      }
      g.fillStyle = "#141414"; g.fillRect(28, 22, 180, 12); g.fillStyle = "#c83030"; g.fillRect(30, 24, 150, 8);
      g.fillStyle = "#fff"; g.fillRect(W / 2 - 2, H / 2 - 8, 4, 16); g.fillRect(W / 2 - 8, H / 2 - 2, 16, 4);
      const s = window.__sign;
      if (s && Date.now() - s.at >= 0 && Date.now() - s.at < 2000) {
        g.font = "bold 26px sans-serif"; g.lineWidth = 4; g.strokeStyle = "#000";
        g.fillStyle = s.kind === "kill" ? "#eb4628" : "#3caaff";
        g.fillRect(748, 64, 18, 18);
        const t = s.kind === "kill" ? "+125 XP" : "+30 PK";
        g.strokeText(t, 772, 82); g.fillText(t, 772, 82);
      }
      return g.getImageData(0, 0, W, H);
    };
    const real = window.RosinBrain.watch;
    window.__share = false;
    window.RosinBrain.watch = { ...real, frame: () => {
      if (!window.__share) return null;
      const n = Math.floor(Date.now() / 600);
      if (n !== last.n) last = { n, img: draw(n), at: Date.now() };
      return { img: last.img, at: last.at };
    }, state: () => ({ ...real.state(), sharing: !!window.__share }) };
  });
}
const fromApp = (p, msg) => p.evaluate((m) => window.postMessage(m, location.origin), msg);
const DL = { name: "Dying Light 2", store: "Steam", exe: "DyingLightGame_x64_rwdi.exe" };
const CB = { name: "Chained Beasts", store: "Xbox", exe: "ChainedBeasts-WinGDK-Shipping.exe" };
const appGame = (any) => ({ __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "", mcLauncher: false, any } });
const chipText = (p) => p.evaluate(() => document.querySelector(".gm-chip .gm-kills")?.textContent || "");
const status = (p) => p.evaluate(() => document.getElementById("status")?.textContent || "");
const sign = (p, kind) => p.evaluate((k) => { window.__sign = { kind: k, at: Date.now() }; }, kind);
async function fits(p, sel) {
  return p.evaluate((q) => {
    const bad = [];
    for (const b of document.querySelectorAll(q)) {
      if (b.offsetParent === null) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push(b.textContent + " off screen");
      if (x.height < 40) bad.push(b.textContent + " short " + x.height);
      if (x.width < 44) bad.push(b.textContent + " narrow " + x.width);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  }, sel);
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `kills-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await api("/api/clips/settings", { on: true, game: true, games: true, mc: "auto" });

    // ---------- Legion Go 2: teach, spot, pause, remember ----------
    {
      const s = { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION + " RosinApp/Windows Rosin/1.1.0" };
      const { ctx, page: p } = await device(browser, s);
      await fakeWatch(p);
      await fromApp(p, appGame(DL));
      ok(await until(() => p.evaluate(() => !!document.querySelector(".gm-chip:not([hidden])"))), "Legion: Dying Light 2 running: the game chip shows");
      ok(await chipText(p) === "Teach kills", "Legion: the chip offers Teach kills", await chipText(p));
      let f = await fits(p, ".gm-chip button");
      ok(!f.bad.length && !f.hscroll, "Legion: the chip fits and is easy to tap", f);

      // Not sharing yet.
      await p.locator(".gm-chip .gm-kills").click();
      ok(await until(async () => /Share the game in ⋯ → Watch/.test(await status(p))), "Legion: not sharing: says to share the game in Watch first", await status(p));
      ok(await chipText(p) === "Teach kills", "Legion: and doesn't start teaching");

      // Sharing: some play first, then teach.
      await p.evaluate(() => { window.__share = true; });
      await wait(9000);
      await p.locator(".gm-chip .gm-kills").click();
      ok(await until(async () => /^Teaching 0\/3$/.test(await chipText(p))), "Legion: Teach kills: the chip says Teaching 0/3", await chipText(p));
      ok(/right after each of your next 3 kills/.test(await status(p)), "Legion: and says what to do", await status(p));
      const k0 = await killMarks();
      for (let i = 0; i < 3; i++) {
        await wait(i === 1 ? 2500 : 4500);
        await sign(p, "kill");
        await wait(900 + i * 400);   // he presses a second or so after the kill
        await fromApp(p, { __rosinClip: "game" });
        await wait(2400);
        console.log("  teach", i + 1, JSON.stringify(await p.evaluate(() => window.RosinBrain.game.kills.debug())));
        if (i < 2) ok(await until(async () => (await chipText(p)) === `Teaching ${i + 1}/3`), `Legion: kill ${i + 1} shown`, [await chipText(p), await status(p)]);
        if (i === 0) { await wait(3000); await sign(p, "parkour"); await wait(2500); }   // parkour XP between kills
      }
      ok(await until(async () => (await chipText(p)) === "Kills on"), "Legion: after three: the chip says Kills on", [await chipText(p), await status(p)]);
      ok(/Rosin spots your Dying Light 2 kills now/.test(await status(p)) && /top right/.test(await status(p)), "Legion: and says where the kill sign is", await status(p));
      ok(await killMarks() === k0, "Legion: teaching presses made Ctrl+Alt+K clips, not kill marks");
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("rosin.web.killsigns") || "{}"));
      ok(!!saved["dying light 2"]?.sign, "Legion: the sign is kept on this device", Object.keys(saved));

      // A kill, no key: a clip.
      await wait(12000);   // past the 45 s joining (gate's fast clock) so the kill clip stands on its own
      await sign(p, "kill");
      ok(await until(async () => (await killMarks()) === k0 + 1, 8000), "Legion: a later kill makes a kill clip by itself", await clips());
      const kc = (await clips()).find((x) => x.reasons.some((r) => /Dying Light 2: Sheamus got a kill/.test(r)));
      ok(kc && kc.game === "Dying Light 2", "Legion: labelled Dying Light 2, Sheamus got a kill", kc);
      ok(await until(async () => /Clipped your kill/.test(await p.evaluate(() => window.RosinBrain.game.note()))), "Legion: says it clipped the kill");
      // Parkour XP in the same spot: nothing.
      await wait(6000);
      const k1 = await killMarks();
      await sign(p, "parkour");
      await wait(4000);
      ok(await killMarks() === k1, "Legion: parkour XP (blue, same spot) isn't a kill");
      // Plain play: nothing.
      await wait(10000);
      ok(await killMarks() === k1, "Legion: 10 s of plain play: no kill clips");

      // Clips says so, with the buttons.
      await p.locator(".gm-chip .gm-name").click();
      ok(await until(() => p.evaluate(() => !document.getElementById("clips")?.hidden)), "Legion: the chip opens Clips");
      const line = await p.evaluate(() => document.querySelector("#clips .cl-gm")?.textContent || "");
      ok(/Rosin clips your Dying Light 2 kills it sees in ⋯ → Watch/.test(line) && /top right/.test(line) && !EMOJI.test(line), "Legion: Clips says Rosin clips your kills", line);
      ok(await p.locator("#clips .gm-kills-row button", { hasText: "Pause kill clips" }).isVisible(), "Legion: Clips has Pause kill clips");
      f = await fits(p, "#clips .gm-kills-row button");
      ok(!f.bad.length && !f.hscroll, "Legion: Clips' kill buttons fit", f);
      await shot(p, "legion-clips");
      const prompt = await p.evaluate(() => window.RosinBrain._hooks.extraPrompt.map((fn) => { try { return fn(); } catch { return ""; } }).filter((t) => /Dying Light/.test(t)).join(" "));
      ok(/his kills/.test(prompt) && !EMOJI.test(prompt), "Legion: Rosin knows it clips his kills (no emojis)", prompt);

      // Pause, then a kill: nothing. Resume: a kill clips again.
      await p.locator("#clips .gm-kills-row button", { hasText: "Pause kill clips" }).click();
      ok(await until(async () => (await chipText(p)) === "Kills off"), "Legion: paused: the chip says Kills off", await chipText(p));
      await wait(6000);
      const k2 = await killMarks();
      await sign(p, "kill");
      await wait(4000);
      ok(await killMarks() === k2, "Legion: paused: a kill makes nothing");
      await p.locator(".gm-chip .gm-kills").click();
      ok(await until(async () => (await chipText(p)) === "Kills on"), "Legion: the chip turns it back on", await chipText(p));
      await wait(12000);
      await sign(p, "kill");
      ok(await until(async () => (await killMarks()) > k2, 8000), "Legion: back on: a kill clips again", await clips());

      // Remembered after a reload.
      await p.reload(); await p.evaluate(() => document.getElementById("wake")?.click());
      await fakeWatch(p);
      await fromApp(p, appGame(DL));
      ok(await until(async () => (await chipText(p)) === "Kills on"), "Legion: after a reload: still Kills on", await chipText(p));

      // Another game (an Xbox app game) starts untaught; Forget kills forgets Dying Light 2's.
      await fromApp(p, appGame(CB));
      ok(await until(async () => (await p.locator(".gm-chip .gm-name").textContent()) === "Chained Beasts"), "Legion: Chained Beasts from the Xbox app: the chip says so");
      ok(await until(async () => (await chipText(p)) === "Teach kills"), "Legion: Chained Beasts starts untaught", await chipText(p));
      await fromApp(p, appGame(DL));
      ok(await until(async () => (await chipText(p)) === "Kills on"), "Legion: back to Dying Light 2: Kills on");
      await p.locator(".gm-chip .gm-name").click();
      await p.locator("#clips .gm-kills-row button", { hasText: "Forget kills" }).click();
      ok(await until(async () => (await chipText(p)) === "Teach kills"), "Legion: Forget kills: back to Teach kills", await chipText(p));
      ok(!(await p.evaluate(() => JSON.parse(localStorage.getItem("rosin.web.killsigns") || "{}")["dying light 2"])), "Legion: and it's gone from the device");
      ok(!p.errors.length, "Legion: no page errors", p.errors);
      await fromApp(p, appGame(null));
      await ctx.close();
    }

    // ---------- phone, PC and Windows app sizes: it fits; the phone says where teaching happens ----------
    for (const s of [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
      { name: "small phone", w: 360, h: 740, mob: true, ua: PHONE },
      { name: "PC", w: 1366, h: 768 },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.1.0" },
    ]) {
      await api("/api/clips/game", { any: DL, label: "the Windows handheld" });
      const { ctx, page: p } = await device(browser, s);
      ok(await until(() => p.evaluate(() => !!document.querySelector(".gm-chip:not([hidden])"))), `${s.name}: the game chip shows`);
      ok(await chipText(p) === "Teach kills", `${s.name}: it offers Teach kills`, await chipText(p));
      const f = await fits(p, ".gm-chip button");
      ok(!f.bad.length && !f.hscroll, `${s.name}: the chip fits and is easy to tap`, f);
      await p.locator(".gm-chip .gm-kills").click();
      ok(await until(async () => /on the device you play on/.test(await status(p))), `${s.name}: says to share the game in Watch on the device he plays on`, await status(p));
      await p.locator(".gm-chip .gm-name").click();
      ok(await until(() => p.evaluate(() => !document.getElementById("clips")?.hidden)), `${s.name}: Clips opens`);
      const line = await p.evaluate(() => document.querySelector("#clips .cl-gm")?.textContent || "");
      ok(/Teach kills/.test(line) && !EMOJI.test(line), `${s.name}: Clips says how to teach kills`, line);
      const fb = await fits(p, "#clips .gm-kills-row button");
      ok(!fb.bad.length && !fb.hscroll, `${s.name}: the Teach kills button in Clips fits`, fb);
      await shot(p, s.name.replace(/\s+/g, "-"));
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors);
      await ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL crashed", e.stack); }
  await browser.close();
  if (fail) console.log(glog.slice(-3000));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
