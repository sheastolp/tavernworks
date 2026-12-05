// Fortnite chests counted by themselves in Rosin's page (rosin-fortnite.js, rosin-game.js, rosin-kill-eyes.js) against
// a gate of its own on 127.0.0.1:18986, with frames drawn in the page standing in for the Fortnite window shared in
// ⋯ → Watch (a moving world, a HUD, loot labels below the crosshair when a chest opens, his elimination notice and the
// feed now and then). Stand-ins, not real Fortnite frames.
//  - Fortnite from the Windows app, the game shared: the chip says it's learning; three chests counted by hand, three
//    ways (Ctrl+Alt+C, the chip's +1 chest, saying "chest"), teach Rosin; hand counts still count, once each
//  - after that a chest that opens with nothing pressed is counted by itself ("auto" in the log); a hand count right
//    after Rosin's own isn't doubled; one right before isn't doubled either; kills, the feed and plain play aren't chests
//  - ⋯ → Watch's Fortnite section says so, with Pause auto count (a chest then counts nothing) and Learn chests again
//  - the Windows app shares Fortnite's own window with Watch by itself while it runs, and stops with it
//  - chip and Watch fit at phone, small phone, PC and Windows app sizes; no emojis; no page errors
// Run with the repo root served on 127.0.0.1:8099: node test_fortnite_chests_auto_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18986", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const EMOJI = /\p{Extended_Pictographic}/u;

const state = fs.mkdtempSync(path.join(os.tmpdir(), "fnchestauto-"));
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18986", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979", GATE_YTDLP: "/nonexistent-ytdlp",
  GATE_TWITCH_HELIX_URL: "http://127.0.0.1:9/helix" }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => { try { gate.kill(); } catch {} });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const api = (p, b) => fetch(GATE + p, b ? { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-gate-key": KEY } }).then((r) => r.json());
const count = async () => (await api("/api/chests")).match;
const lastLog = async () => { const l = (await api("/api/chests")).log || []; return l[l.length - 1] || {}; };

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
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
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
// A stand-in for the shared Fortnite window: a new drawn frame every 600 ms, the world sliding along.
// window.__sign = { kind: "chest" | "kill" | "feed", at } shows loot labels below the crosshair (a chest just opened),
// his elimination notice and a feed line (his kill), or only a feed line (another player's), for a few seconds.
async function fakeWatch(p) {
  await p.evaluate(() => {
    const W = 960, H = 540, c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    let last = { n: -1 }, cam = 0;
    const draw = (n) => {
      const s = window.__sign, age = s ? Date.now() - s.at : 1e9;
      cam += s && s.kind === "chest" && age > -2000 && age < 1000 ? 4 : 14 + (n % 5);   // he slows down at a chest
      const tile = 44;
      for (let ty = 0; ty < H; ty += tile) for (let tx = -tile; tx < W + tile; tx += tile) {
        const col = Math.floor((tx + cam) / tile), row = ty / tile, sh = ((Math.sin(col * 12.9898 + row * 78.233) * 43758.5453) % 1 + 1) % 1;
        const x = tx - (cam % tile), v = 70 + sh * 110;
        g.fillStyle = `rgb(${v * 0.7},${v * 0.95},${v})`; g.fillRect(x, ty, tile, tile);
        if (sh > 0.6) { g.fillStyle = `rgb(${255 - v},${255 - v},${250 - v})`; g.fillRect(x + 12, ty + 12, 11, 11); }
      }
      g.fillStyle = "#1a2a3a"; g.fillRect(820, 20, 120, 120); g.fillStyle = "#fff"; g.font = "bold 14px sans-serif"; g.fillText("44  2", 840, 160);
      g.fillStyle = "#141414"; g.fillRect(28, 490, 200, 14); g.fillStyle = "#3cc85a"; g.fillRect(30, 492, 170, 10);
      g.fillStyle = "#222"; for (let i = 0; i < 5; i++) g.fillRect(640 + i * 58, 470, 50, 50);
      g.fillStyle = "#fff"; g.fillRect(W / 2 - 2, H / 2 - 8, 4, 16); g.fillRect(W / 2 - 8, H / 2 - 2, 16, 4);
      if (s && age >= 0 && age < (s.kind === "chest" ? 3000 : 2000)) {
        g.lineWidth = 4; g.strokeStyle = "#000";
        if (s.kind === "chest") {
          g.font = "bold 17px sans-serif";
          g.fillStyle = "#ffc43c"; g.strokeText("Shield Potion", 560, 293); g.fillText("Shield Potion", 560, 293);
          g.fillStyle = "#50a0ff"; g.strokeText("Light Ammo", 690, 296); g.fillText("Light Ammo", 690, 296);
        } else {
          g.fillStyle = "#fafafa";
          if (s.kind === "kill") { g.font = "bold 28px sans-serif"; g.strokeText("ELIMINATED Rival", 360, 365); g.fillText("ELIMINATED Rival", 360, 365); }
          g.font = "bold 15px sans-serif";
          const t = s.kind === "kill" ? "StonedSheamus eliminated Rival" : "Someone eliminated Another";
          g.strokeText(t, 24, 300); g.fillText(t, 24, 300);
        }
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
const appGame = (on) => ({ __rosinGame: true, game: { fortnite: on, epic: on, minecraft: "", mcLauncher: false, any: on ? { name: "Fortnite", store: "Epic", exe: "FortniteClient-Win64-Shipping.exe" } : null } });
const chipSmall = (p) => p.evaluate(() => document.querySelector(".fn-chip .fn-count small")?.textContent || "");
const status = (p) => p.evaluate(() => document.getElementById("status")?.textContent || "");
const sign = (p, kind) => p.evaluate((k) => { window.__sign = { kind: k, at: Date.now() }; }, kind);
const dbg = (p) => p.evaluate(() => window.RosinBrain.fortnite.chestEyes.debug());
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
const chestLine = (p) => p.evaluate(() => document.querySelector("#fn-sec .fn-chest-line")?.textContent || "");
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `fnchests-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));

    // ---------- Legion Go 2 (Windows app): learn from three hand counts, then count by itself ----------
    {
      const s = { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION + " RosinApp/Windows Rosin/1.5.0" };
      const { ctx, page: p } = await device(browser, s);
      await fakeWatch(p);
      await fromApp(p, appGame(true));
      ok(await until(() => p.evaluate(() => !!window.RosinBrain.fortnite.state()?.on)), "Legion: Fortnite running: Fortnite mode on");
      let line = await chestLine(p);
      ok(/first 3 you count by hand/.test(line) && /Share Fortnite in ⋯ → Watch/.test(line) && !EMOJI.test(line), "Legion: not shared yet: Watch says how Rosin learns and to share Fortnite", line);

      await p.evaluate(() => { window.__share = true; });
      ok(await until(async () => /^learning 0\/3$/.test(await chipSmall(p)), 12000), "Legion: shared: the chip says learning 0/3", await chipSmall(p));
      await wait(8000);
      const c0 = await count();
      const ways = ["Ctrl+Alt+C", "the chip's +1 chest", 'saying "chest"'];
      for (let i = 0; i < 3; i++) {
        await sign(p, "chest");
        if (i === 0) { await wait(900); await fromApp(p, { __rosinChest: "add" }); }
        else if (i === 1) { await wait(1300); await p.locator(".fn-chip .fn-add").click(); }
        else { await wait(1800); await say(p, "chest"); }
        ok(await until(async () => (await dbg(p)).taught === i + 1, 8000), `Legion: chest ${i + 1} counted by ${ways[i]} teaches Rosin`, await dbg(p));
        ok(await count() === c0 + i + 1, `Legion: and counts once`, await count());
        if (i < 2) ok(await until(async () => (await chipSmall(p)) === `learning ${i + 1}/3`), `Legion: the chip says learning ${i + 1}/3`, await chipSmall(p));
        if (i === 0) { await wait(2500); await sign(p, "kill"); }   // a kill between his chests
        await wait(6000);
      }
      ok((await dbg(p)).sign === true, "Legion: after three: Rosin knows a chest", await dbg(p));
      ok(/counts your chests by itself now/.test(await p.evaluate(() => window.RosinBrain.fortnite.chestEyes.note())), "Legion: and says so", await p.evaluate(() => window.RosinBrain.fortnite.chestEyes.note()));
      ok(await until(async () => / stream, auto$/.test(await chipSmall(p))), "Legion: the chip says auto", await chipSmall(p));
      const box = await p.evaluate(() => window.RosinBrain.fortnite.chestEyes.sign().sign.box);
      ok(box[1] >= 6 && box[3] <= 8 && box[0] >= 12, "Legion: the sign is the loot below the crosshair", box);

      // A chest with nothing pressed: counted by itself.
      await wait(3000);
      let n = await count();
      await sign(p, "chest");
      ok(await until(async () => (await count()) === n + 1, 6000), "Legion: a chest opens: Rosin counts it by itself", await count());
      ok((await lastLog()).kind === "auto", "Legion: the log says Rosin counted it", await lastLog());
      await wait(5000);
      ok(await count() === n + 1, "Legion: once", await count());

      // He counts it too, right after: not doubled.
      await wait(5000);
      n = await count();
      await sign(p, "chest");
      ok(await until(async () => (await count()) === n + 1, 6000), "Legion: another chest counted by itself", await count());
      await wait(1500);
      await fromApp(p, { __rosinChest: "add" });
      await wait(4000);
      ok(await count() === n + 1, "Legion: Ctrl+Alt+C right after Rosin's count isn't doubled", [await count(), await dbg(p)]);
      ok(/already counted that chest/.test(await p.evaluate(() => window.RosinBrain.fortnite.chestEyes.note())), "Legion: and says so");

      // He counts first, then it shows: not doubled.
      await wait(9000);
      n = await count();
      await fromApp(p, { __rosinChest: "add" });
      await wait(700);
      await sign(p, "chest");
      await wait(5000);
      ok(await count() === n + 1, "Legion: a hand count just before the chest shows isn't doubled", [await count(), await dbg(p)]);

      // Kills, the feed and plain play aren't chests.
      await wait(9000);
      n = await count();
      await sign(p, "kill"); await wait(4000);
      await sign(p, "feed"); await wait(4000);
      await wait(6000);
      ok(await count() === n, "Legion: a kill, the feed and plain play count nothing", await count());

      // ⋯ → Watch: the line, Pause, Learn chests again.
      ok(await openWatch(p), "Legion: Watch opens");
      line = await chestLine(p);
      ok(/counts your chests by itself/.test(line) && !EMOJI.test(line), "Legion: Watch says Rosin counts chests by itself", line);
      let f = await fits(p, "#fn-sec .fn-chest-row button");
      ok(!f.bad.length && !f.hscroll, "Legion: Watch's chest buttons fit and are easy to tap", f);
      await shot(p, "legion-watch");
      await p.locator("#fn-sec .fn-chest-row button", { hasText: "Pause auto count" }).click();
      ok(await until(async () => /paused/.test(await chestLine(p))), "Legion: paused: Watch says so", await chestLine(p));
      await wait(2000);
      n = await count();
      await sign(p, "chest"); await wait(5000);
      ok(await count() === n, "Legion: paused: a chest counts nothing by itself", await count());
      await p.locator("#fn-sec .fn-chest-row button", { hasText: "Count by itself again" }).click();
      await wait(9000);
      n = await count();
      await sign(p, "chest");
      ok(await until(async () => (await count()) === n + 1, 6000), "Legion: back on: counts again", await count());
      const relearn = p.locator("#fn-sec .fn-chest-row button", { hasText: "Learn chests again" });
      await relearn.click(); await p.locator("#fn-sec .fn-chest-row button", { hasText: "Tap again to forget" }).click();
      ok(await until(async () => (await dbg(p)).sign === false && (await dbg(p)).maps === 0), "Legion: Learn chests again forgets the chest", await dbg(p));
      ok(await until(async () => /^learning 0\/3$/.test(await chipSmall(p))), "Legion: the chip says learning again", await chipSmall(p));
      ok(!p.errors.length, "Legion: no page errors", p.errors);
      await fromApp(p, appGame(false));
      await api("/api/chests/game", { fortnite: false, epic: false, label: "the Windows handheld" });
      await ctx.close();
    }

    // ---------- the Windows app shares Fortnite's own window by itself, and stops with it ----------
    {
      const { ctx, page: p } = await device(browser, { w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.5.0" });
      await ctx.addInitScript(() => {
        window.__asks = []; window.__shares = 0;
        window.RosinDesk = { autoShare: async (what) => { window.__asks.push(what); return what === "fortnite"; } };
        if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = async () => {
          window.__shares++;
          const c = document.createElement("canvas"); c.width = 640; c.height = 360;
          const g = c.getContext("2d"); g.fillStyle = "#6cf"; g.fillRect(0, 0, 640, 360);
          return c.captureStream(2);
        };
      });
      await p.reload(); await p.evaluate(() => document.getElementById("wake")?.click()); await p.waitForTimeout(800);
      const ws = () => p.evaluate(() => { const s = window.RosinBrain.watch.state(); return { sharing: s.sharing, auto: s.auto, asks: window.__asks.slice(), shares: window.__shares }; });
      ok(!(await ws()).sharing, "Windows app: nothing shared before Fortnite runs", await ws());
      await fromApp(p, appGame(true));
      ok(await until(async () => (await ws()).auto === true, 15000), "Windows app: Fortnite running: Watch shares its window by itself", await ws());
      const w = await ws();
      ok(w.asks.length === 1 && w.asks[0] === "fortnite" && w.shares === 1, "Windows app: asked the app once for Fortnite's window", w);
      ok(await openWatch(p), "Windows app: Watch opens");
      ok(/learns what opening a chest looks like/.test(await chestLine(p)), "Windows app: Watch says Rosin is learning chests", await chestLine(p));
      await fromApp(p, appGame(false));
      await api("/api/chests/game", { fortnite: false, epic: false, label: "the Windows PC" });
      ok(await until(async () => !(await ws()).sharing, 15000), "Windows app: Fortnite closed: the automatic share ends", await ws());
      ok(!p.errors.length, "Windows app: no page errors", p.errors);
      await ctx.close();
    }

    // ---------- Fortnite mode On, at every size: the chip and Watch's chest part fit ----------
    await api("/api/chests", { op: "mode", mode: "on" });
    for (const s of [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
      { name: "small phone", w: 360, h: 740, mob: true, ua: PHONE },
      { name: "PC", w: 1366, h: 768 },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.5.0" },
    ]) {
      const { ctx, page: p } = await device(browser, s);
      await fakeWatch(p);
      await p.evaluate(() => { window.__share = true; });
      ok(await until(async () => /^learning 0\/3$/.test(await chipSmall(p)), 12000), `${s.name}: sharing: the chip says learning 0/3`, await chipSmall(p));
      let f = await fits(p, ".fn-chip button");
      ok(!f.bad.length && !f.hscroll, `${s.name}: the chip fits and is easy to tap`, f);
      ok(await openWatch(p), `${s.name}: Watch opens`);
      const line = await chestLine(p);
      ok(/first 3 you count by hand/.test(line) && !EMOJI.test(line), `${s.name}: Watch says how Rosin learns chests`, line);
      f = await fits(p, "#fn-sec button");
      ok(!f.hscroll, `${s.name}: Watch doesn't scroll sideways`, f);
      await shot(p, s.name.replace(/\s+/g, "-"));
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors);
      await ctx.close();
    }
    await api("/api/chests", { op: "mode", mode: "auto" });
  } catch (e) { fail++; console.log("FAIL crashed", e.stack); }
  await browser.close();
  if (fail) console.log(glog.slice(-3000));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
