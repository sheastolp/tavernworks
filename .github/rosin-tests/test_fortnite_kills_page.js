// Fortnite kill clips in Rosin's page (rosin-fortnite.js, rosin-game.js, rosin-kill-eyes.js) against a gate of its own
// on 127.0.0.1:18984, with frames drawn in the page standing in for the Fortnite window shared in ⋯ → Watch (a moving
// world, a HUD, his elimination notice below the crosshair on his kill, and a line in the feed of everyone's
// eliminations on the left, for his kills and other players'). Stand-ins, not real Fortnite frames.
//  - Fortnite from the Windows app: the Fortnite chip has a Teach kills button (the other games' chip stays hidden);
//    without Watch sharing it says to share first
//  - teaching with all three ways: Ctrl+Alt+K, the chip's Clip button, and saying "that was a kill"; then Kills on, and
//    the sign isn't the feed on the left
//  - a later kill (nothing pressed) makes a clip "Fortnite: Sheamus got a kill"; another player's kill in the feed doesn't
//  - ⋯ → Watch's Fortnite section says so and has Pause / Forget; Pause from the chip stops kill clips; Rosin knows
//  - Fortnite mode On with no game named by the laptop (an OBS scene, say) still offers Teach kills
//  - chip and Watch fit at phone, small phone, PC and Windows app sizes; no emojis; no page errors
// Run with the repo root served on 127.0.0.1:8099: node test_fortnite_kills_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18984", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const EMOJI = /\p{Extended_Pictographic}/u;

// The gate's clock runs four times as fast, so its one-auto-clip-a-minute limit and 45 s joining pass in 15 s and 11 s.
const state = fs.mkdtempSync(path.join(os.tmpdir(), "fnkillpage-"));
const clock = path.join(state, "..", path.basename(state) + "-fastclock.mjs");
fs.writeFileSync(clock, "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
const gate = spawn(process.execPath, ["--import", clock, path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "4", GATE_PORT: "18984", GATE_HOST: "127.0.0.1",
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
// A stand-in for the shared Fortnite window: a new drawn frame every 600 ms (Watch's fast looks), the world sliding along.
// window.__sign = { kind: "kill" | "feed", at } shows his elimination notice (and a feed line), or only a feed line
// (another player's kill), for two seconds.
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
        g.fillStyle = `rgb(${v * 0.7},${v * 0.95},${v})`; g.fillRect(x, ty, tile, tile);
        if (sh > 0.6) { g.fillStyle = `rgb(${255 - v},${255 - v},${250 - v})`; g.fillRect(x + 12, ty + 12, 11, 11); }
      }
      // HUD: the map top right, health bottom left, the item bar bottom right, the crosshair.
      g.fillStyle = "#1a2a3a"; g.fillRect(820, 20, 120, 120); g.fillStyle = "#fff"; g.font = "bold 14px sans-serif"; g.fillText("44  2", 840, 160);
      g.fillStyle = "#141414"; g.fillRect(28, 490, 200, 14); g.fillStyle = "#3cc85a"; g.fillRect(30, 492, 170, 10);
      g.fillStyle = "#222"; for (let i = 0; i < 5; i++) g.fillRect(640 + i * 58, 470, 50, 50);
      g.fillStyle = "#fff"; g.fillRect(W / 2 - 2, H / 2 - 8, 4, 16); g.fillRect(W / 2 - 8, H / 2 - 2, 16, 4);
      const s = window.__sign;
      if (s && Date.now() - s.at >= 0 && Date.now() - s.at < 2000) {
        g.lineWidth = 4; g.strokeStyle = "#000"; g.fillStyle = "#fafafa";
        if (s.kind === "kill") { g.font = "bold 28px sans-serif"; g.strokeText("ELIMINATED Rival", 360, 365); g.fillText("ELIMINATED Rival", 360, 365); }
        g.font = "bold 15px sans-serif";
        const t = s.kind === "kill" ? "StonedSheamus eliminated Rival" : "Someone eliminated Another";
        g.strokeText(t, 24, 300); g.fillText(t, 24, 300);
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
const FN = { name: "Fortnite", store: "Epic", exe: "FortniteClient-Win64-Shipping.exe" };
const appGame = (any) => ({ __rosinGame: true, game: { fortnite: !!any, epic: !!any, minecraft: "", mcLauncher: false, any } });
const chipText = (p) => p.evaluate(() => document.querySelector(".fn-chip .fn-kills")?.textContent || "");
const chipKillsShown = (p) => p.evaluate(() => { const b = document.querySelector(".fn-chip .fn-kills"); return !!b && !b.hidden && b.offsetParent !== null; });
const status = (p) => p.evaluate(() => document.getElementById("status")?.textContent || "");
const sign = (p, kind) => p.evaluate((k) => { window.__sign = { kind: k, at: Date.now() }; }, kind);
const say = async (p, text) => { await p.fill("#say-text", text); await p.press("#say-text", "Enter"); };
async function fits(p, sel) {
  return p.evaluate((q) => {
    const bad = [];
    for (const b of document.querySelectorAll(q)) {
      if (b.offsetParent === null) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push(b.textContent + " off screen");
      if (x.height < 38) bad.push(b.textContent + " short " + x.height);
      if (x.width < 44) bad.push(b.textContent + " narrow " + x.width);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  }, sel);
}
async function openWatch(p) {
  await p.evaluate(() => window.RosinBrain.fortnite.open());
  return until(() => p.evaluate(() => { const w = document.getElementById("watch"); return !!w && !w.hidden; }));
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `fnkills-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await api("/api/clips/settings", { on: true, game: true, games: true, mc: "auto" });

    // ---------- Legion Go 2 (Windows app): teach three ways, spot, ignore the feed, pause ----------
    {
      const s = { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION + " RosinApp/Windows Rosin/1.4.0" };
      const { ctx, page: p } = await device(browser, s);
      await fakeWatch(p);
      await fromApp(p, appGame(FN));
      ok(await until(() => chipKillsShown(p)), "Legion: Fortnite running: the Fortnite chip has a kills button");
      ok(await chipText(p) === "Teach kills", "Legion: it offers Teach kills", await chipText(p));
      ok(await p.evaluate(() => document.querySelector(".gm-chip")?.hidden !== false), "Legion: the other games' chip stays hidden");
      let f = await fits(p, ".fn-chip button");
      ok(!f.bad.length && !f.hscroll, "Legion: the chip fits and is easy to tap", f);

      await p.locator(".fn-chip .fn-kills").click();
      ok(await until(async () => /Share the game in ⋯ → Watch/.test(await status(p))), "Legion: not sharing: says to share the game in Watch first", await status(p));
      ok(await chipText(p) === "Teach kills", "Legion: and doesn't start teaching");

      await p.evaluate(() => { window.__share = true; });
      await wait(9000);
      await p.locator(".fn-chip .fn-kills").click();
      ok(await until(async () => /^Teaching 0\/3$/.test(await chipText(p))), "Legion: Teach kills: the chip says Teaching 0/3", await chipText(p));
      ok(/that was a kill/.test(await status(p)), "Legion: and says the ways to show a kill, saying it too", await status(p));
      const k0 = await killMarks();
      const ways = ["Ctrl+Alt+K", "the chip's Clip", "saying that was a kill"];
      for (let i = 0; i < 3; i++) {
        await wait(i === 1 ? 2500 : 4500);
        await sign(p, "kill");
        if (i === 0) { await wait(1000); await fromApp(p, { __rosinClip: "game" }); }
        else if (i === 1) { await wait(1300); await p.locator(".fn-chip .fn-clip").click(); }
        else { await wait(2000); await say(p, "that was a kill"); }
        await wait(2400);
        console.log("  teach", i + 1, JSON.stringify(await p.evaluate(() => window.RosinBrain.game.kills.debug())));
        if (i < 2) ok(await until(async () => (await chipText(p)) === `Teaching ${i + 1}/3`), `Legion: kill ${i + 1} shown by ${ways[i]}`, [await chipText(p), await status(p)]);
        if (i === 0) { await wait(3000); await sign(p, "feed"); await wait(2500); }   // another player's kill between his
      }
      ok(await until(async () => (await chipText(p)) === "Kills on"), "Legion: after three: the chip says Kills on", [await chipText(p), await status(p)]);
      const st = await p.evaluate(() => window.RosinBrain.game.note());
      ok(/Rosin spots your Fortnite kills now/.test(st) && !/left/.test(st), "Legion: and says where, not the feed on the left", st);
      const sg = await p.evaluate(() => window.RosinBrain.game.kills.sign()?.sign?.box);
      ok(sg && sg[0] >= 8, "Legion: the learned sign isn't in the left third", sg);
      ok(await killMarks() === k0, "Legion: teaching presses made clips, not kill marks");

      // A kill, nothing pressed: a clip. Another player's kill in the feed: nothing.
      await wait(12000);
      await sign(p, "kill");
      ok(await until(async () => (await killMarks()) === k0 + 1, 8000), "Legion: a later kill makes a kill clip by itself", await clips());
      const kc = (await clips()).find((x) => x.reasons.some((r) => /Fortnite: Sheamus got a kill/.test(r)));
      ok(!!kc, "Legion: labelled Fortnite: Sheamus got a kill", await clips());
      await wait(6000);
      const k1 = await killMarks();
      await sign(p, "feed");
      await wait(4000);
      ok(await killMarks() === k1, "Legion: another player's kill in the feed isn't his");
      await wait(8000);
      ok(await killMarks() === k1, "Legion: plain play: no kill clips");

      // ⋯ → Watch's Fortnite section.
      ok(await openWatch(p), "Legion: Watch opens at the Fortnite section");
      const line = await p.evaluate(() => document.querySelector("#fn-sec .fn-kill-line")?.textContent || "");
      ok(/Rosin clips your Fortnite kills/.test(line) && !EMOJI.test(line), "Legion: Watch says Rosin clips your Fortnite kills", line);
      ok(await p.locator("#fn-sec .fn-kill-row button", { hasText: "Pause kill clips" }).isVisible(), "Legion: Watch has Pause kill clips");
      f = await fits(p, "#fn-sec .fn-kill-row button");
      ok(!f.bad.length && !f.hscroll, "Legion: Watch's kill buttons fit", f);
      await shot(p, "legion-watch");
      const prompt = await p.evaluate(() => window.RosinBrain._hooks.extraPrompt.map((fn) => { try { return fn(); } catch { return ""; } }).filter((t) => /Fortnite/.test(t)).join(" "));
      ok(/clips his Fortnite eliminations/.test(prompt) && !EMOJI.test(prompt), "Legion: Rosin knows it clips his Fortnite kills (no emojis)", prompt);

      // Pause from the chip: a kill makes nothing.
      await p.locator(".fn-chip .fn-kills").click();
      ok(await until(async () => (await chipText(p)) === "Kills off"), "Legion: paused: the chip says Kills off", await chipText(p));
      await wait(6000);
      const k2 = await killMarks();
      await sign(p, "kill");
      await wait(4000);
      ok(await killMarks() === k2, "Legion: paused: a kill makes nothing");
      await p.locator(".fn-chip .fn-kills").click();
      ok(await until(async () => (await chipText(p)) === "Kills on"), "Legion: the chip turns it back on");
      ok(!p.errors.length, "Legion: no page errors", p.errors);
      await fromApp(p, appGame(null));
      await api("/api/clips/game", { any: null, label: "the Windows handheld" });
      await api("/api/chests/game", { fortnite: false, epic: false, label: "the Windows handheld" });
      await ctx.close();
    }

    // ---------- Fortnite mode On with no game named (an OBS scene, say), at every size ----------
    await api("/api/chests", { op: "mode", mode: "on" });
    for (const s of [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
      { name: "small phone", w: 360, h: 740, mob: true, ua: PHONE },
      { name: "PC", w: 1366, h: 768 },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.4.0" },
    ]) {
      const { ctx, page: p } = await device(browser, s);
      ok(await until(() => chipKillsShown(p)), `${s.name}: Fortnite mode On: the chip offers kills`);
      ok(await chipText(p) === "Teach kills", `${s.name}: Teach kills`, await chipText(p));
      const f = await fits(p, ".fn-chip button");
      ok(!f.bad.length && !f.hscroll, `${s.name}: the chip fits and is easy to tap`, f);
      await p.locator(".fn-chip .fn-kills").click();
      ok(await until(async () => /on the device you play on/.test(await status(p))), `${s.name}: says to share the game in Watch on the device he plays on`, await status(p));
      ok(await openWatch(p), `${s.name}: Watch opens`);
      const line = await p.evaluate(() => document.querySelector("#fn-sec .fn-kill-line")?.textContent || "");
      ok(/Teach kills/.test(line) && !EMOJI.test(line), `${s.name}: Watch says how to teach kills`, line);
      const fb = await fits(p, "#fn-sec .fn-kill-row button");
      ok(!fb.bad.length && !fb.hscroll, `${s.name}: the Teach kills button in Watch fits`, fb);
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
