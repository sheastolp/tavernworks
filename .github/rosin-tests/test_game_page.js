// Any game in Rosin's page (rosin-game.js, rosin-clips.js) against a gate of its own on 127.0.0.1:18981, with a fake
// Twitch chat and a fake model:
//  - no game chip until the Windows app names a game; then "Dying Light" shows, and the laptop has it
//  - the chip's Clip button and the Windows app's Ctrl+Alt+K each make a clip on the laptop, labelled Dying Light
//  - the chip opens ⋯ → Video → Clips, which says what he's playing and what Rosin clips
//  - Open clips folder: the Android app opens Movies/Rosin, the Windows app opens Videos\Rosin Clips, a browser says
//    where its Downloads are; the Windows app's word that a save landed shows
//  - three viewers saying RIP makes a clip labelled Dying Light; two don't; two viewers saying "clip it" makes one
//  - "Notice what game I'm playing" off takes the chip away; the app saying no game does too
//  - Minecraft and Fortnite keep their own chips, so the game chip stays out of their way
//  - Rosin knows he's playing Dying Light; nothing it says about it has emojis
//  - it fits and is easy to tap at phone, Legion Go 2, PC and Windows app sizes; OBS never shows it
// Run with the repo root served on 127.0.0.1:8099: node test_game_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18981", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const EMOJI = /\p{Extended_Pictographic}/u;

// The gate's clock runs twice as fast, so its one-auto-clip-a-minute limit passes in 30 s.
const state = fs.mkdtempSync(path.join(os.tmpdir(), "gamepage-"));
const clock = path.join(state, "..", path.basename(state) + "-fastclock.mjs");
fs.writeFileSync(clock, "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
const gate = spawn(process.execPath, ["--import", clock, path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "2", GATE_PORT: "18981", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979", GATE_YTDLP: "/nonexistent-ytdlp",
  GATE_TWITCH_HELIX_URL: "http://127.0.0.1:9/helix" }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => { try { gate.kill(); } catch {} });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const api = (p, b) => fetch(GATE + p, b ? { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-gate-key": KEY } }).then((r) => r.json());
const clips = async () => (await api("/api/clips/list", {})).items || [];
const playing = async () => (await api("/api/clips/list", {})).playing;
const reasons = async (rx) => (await clips()).flatMap((x) => x.reasons.filter((r) => rx.test(r)).map(() => x));

function fakeChat() {
  const T = { sockets: [] };
  T.say = (login, text, badges = "") => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=${badges};display-name=${login};id=m-${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${login.toLowerCase()}!${login.toLowerCase()}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}
async function device(browser, s, { chat, start = "/rosin/" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
  await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  ctx.asked = [];
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      try { ctx.asked.push(JSON.parse(r.request().postData() || "{}")); } catch {}
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort(); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  if (chat) await chat.attach(ctx);
  await ctx.addInitScript(([KEY, kind]) => {
    // The apps' own parts that Open clips folder uses: they record the ask and answer the way the apps do.
    window.__opened = [];
    if (kind === "android") window.RosinNative = {
      canSaveVideo: () => true, saveVideo: () => {}, shareVideo: () => {},
      openClipsFolder: (id) => { window.__opened.push("android"); setTimeout(() => window.__rosinClips(id, true, "Opened Movies/Rosin."), 50); },
    };
    if (kind === "windows") window.RosinDesk = {
      openClips: async () => { window.__opened.push("windows"); return { ok: true, msg: "Opened Videos\\Rosin Clips." }; },
      clipsDir: async () => "C:\\Users\\S\\Videos\\Rosin Clips", minimized: () => false, setMinimized: () => {},
    };
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0 };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, s.kind || ""]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", s.w + "x" + s.h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
const fromApp = (p, msg) => p.evaluate((m) => window.postMessage(m, location.origin), msg);
const DL = { name: "Dying Light", store: "Steam", exe: "DyingLightGame.exe" };
const appGame = (any, minecraft = "", fortnite = false) => ({ __rosinGame: true, game: { fortnite, epic: fortnite, minecraft, mcLauncher: false, any } });
const shown = (p, sel) => p.evaluate((q) => { const c = document.querySelector(q); return !!c && !c.hidden && c.offsetParent !== null; }, sel);
const chipShown = (p) => shown(p, ".gm-chip");
async function fits(p, sel) {
  return p.evaluate((q) => {
    const bad = [];
    for (const b of document.querySelectorAll(q)) {
      if (b.offsetParent === null) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push(b.textContent + " off screen");
      if (x.height < 40) bad.push(b.textContent + " short " + x.height);
      if (x.width < 44) bad.push(b.textContent + " narrow " + x.width);
      if (b.scrollWidth > b.clientWidth + 1) bad.push(b.textContent + " cut off");
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  }, sel);
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `game-${name}.png`) }); };
const folderNote = (p) => p.evaluate(() => document.querySelector("#clips .cl-folder-note")?.textContent || "");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    ok((await fetch(GATE + "/health").then((r) => r.json())).anygame === true, "the laptop says it knows any game");
    const sizes = [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE, kind: "android", chat: true },
      { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
      { name: "PC", w: 1366, h: 768, chat: true },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.1.0", kind: "windows" },
    ];
    let first = true, lastMoment = 0;
    for (const s of sizes) {
      await api("/api/clips/settings", { on: true, game: true, games: true, mc: "auto" });
      await api("/api/clips/game", { minecraft: "", any: null, label: "the Windows PC" });
      const chat = s.chat ? fakeChat() : null;
      const { ctx, page: p } = await device(browser, s, { chat });
      ok(await until(() => p.evaluate(() => !!window.RosinBrain?.game?.state())), `${s.name}: Rosin has the laptop's game`);
      ok(!(await chipShown(p)), `${s.name}: no game chip while no game is running`);

      // The Windows app names Dying Light.
      await fromApp(p, appGame(DL));
      ok(await until(() => chipShown(p)), `${s.name}: Dying Light running: the game chip shows`, await playing());
      ok((await p.locator(".gm-chip .gm-name").textContent()) === "Dying Light", `${s.name}: it says Dying Light`, await p.locator(".gm-chip .gm-name").textContent());
      const g = await playing();
      ok(g.on && g.name === "Dying Light" && g.source === "app" && g.store === "Steam" && /Windows/.test(g.from), `${s.name}: the laptop has Dying Light from the Windows app`, g);
      const f = await fits(p, ".gm-chip button");
      ok(!f.bad.length && !f.hscroll, `${s.name}: the chip fits and is easy to tap`, f);
      ok(!(await shown(p, ".mc-chip")), `${s.name}: no Minecraft chip for Dying Light`);
      await shot(p, s.name.replace(/\s+/g, "-"));

      // Clip button, then Ctrl+Alt+K.
      const n0 = (await reasons(/Dying Light, the Clip button/)).length;
      await p.locator(".gm-chip .gm-clip").click();
      ok(await until(async () => (await reasons(/Dying Light, the Clip button/)).length === n0 + 1), `${s.name}: the chip's Clip button makes a clip`, await clips());
      const c = (await reasons(/Dying Light, the Clip button/))[0];
      ok(c && c.game === "Dying Light", `${s.name}: labelled Dying Light`, c);
      const k0 = (await reasons(/Ctrl\+Alt\+K/)).length;
      await fromApp(p, { __rosinClip: "game" });
      const tapAt = Date.now();
      ok(await until(async () => (await reasons(/Ctrl\+Alt\+K/)).length === k0 + 1), `${s.name}: Ctrl+Alt+K clips it`, await clips());
      ok(await until(async () => /lip/.test(await p.evaluate(() => document.getElementById("status")?.textContent || ""))), `${s.name}: and says so`);

      // The chip opens Clips, which says what's going on.
      await p.locator(".gm-chip .gm-name").click();
      ok(await until(() => p.evaluate(() => !document.getElementById("clips")?.hidden && !!document.querySelector("#clips .cl-gm")?.offsetParent)), `${s.name}: the chip opens Clips`);
      const line = await p.evaluate(() => document.querySelector("#clips .cl-gm")?.textContent || "");
      ok(/Playing Dying Light/.test(line) && /Steam/.test(line) && /RIP/.test(line) && /Ctrl\+Alt\+K/.test(line) && !EMOJI.test(line), `${s.name}: Clips says Dying Light and what Rosin clips`, line);
      ok(/Dying Light/.test(await p.evaluate(() => document.getElementById("clips").innerText)), `${s.name}: the clip's card says Dying Light`);

      // Open clips folder.
      const btn = p.locator("#clips .cl-btns button", { hasText: "Open clips folder" });
      ok(await btn.isVisible(), `${s.name}: Clips has Open clips folder`);
      const bf = await fits(p, "#clips .cl-btns button");
      ok(!bf.bad.length && !bf.hscroll, `${s.name}: Clips' buttons fit and are easy to tap`, bf);
      await btn.click();
      if (s.kind === "android") {
        ok(await until(async () => /Opened Movies\/Rosin/.test(await folderNote(p))), `${s.name}: the Android app opens Movies/Rosin`, await folderNote(p));
        ok((await p.evaluate(() => window.__opened))[0] === "android", `${s.name}: through the app`);
      } else if (s.kind === "windows") {
        ok(await until(async () => /Opened Videos\\Rosin Clips/.test(await folderNote(p))), `${s.name}: the Windows app opens Videos\\Rosin Clips`, await folderNote(p));
        ok((await p.evaluate(() => window.__opened))[0] === "windows", `${s.name}: through the app`);
        await fromApp(p, { __rosinClipSaved: true, ok: true, file: "rosin-clip-x-wide.mp4", dir: "C:\\Users\\S\\Videos\\Rosin Clips" });
        ok(await until(async () => /Saved to C:\\Users\\S\\Videos\\Rosin Clips/.test(await folderNote(p))), `${s.name}: says where a saved clip landed`, await folderNote(p));
      } else {
        ok(await until(async () => /Downloads/.test(await folderNote(p)) && /Ctrl\+J/.test(await folderNote(p))), `${s.name}: a browser says its Downloads (Ctrl+J)`, await folderNote(p));
      }
      ok(await p.evaluate(() => { const r = document.getElementById("clips").getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }) && !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${s.name}: Clips fits the screen`);
      await shot(p, s.name.replace(/\s+/g, "-") + "-clips");

      if (first) {
        // Settings: noticing the game, off and on.
        await p.locator("#clips button", { hasText: /^Settings$/ }).click();
        const notice = p.locator("#clips label", { hasText: "Notice what game I'm playing" }).locator("input");
        ok(await notice.isChecked(), "phone: Notice what game I'm playing starts on");
        ok(await p.locator("#clips label", { hasText: "Game moments" }).isVisible(), "phone: Game moments is there");
        await notice.uncheck();
        ok(await until(async () => (await playing()).naming === false), "phone: switching it off reaches the laptop");
        ok(await until(async () => !(await chipShown(p))), "phone: and the chip goes");
        await notice.check();
        ok(await until(async () => (await playing()).on === true), "phone: and back on");
        ok(await until(() => chipShown(p)), "phone: the chip is back");
        await p.evaluate(() => window.RosinBrain.clips.open(false));

        // What Rosin knows.
        const prompt = await p.evaluate(() => window.RosinBrain._hooks.extraPrompt.map((f) => { try { return f(); } catch { return ""; } }).filter((t) => /Dying Light/.test(t)).join(" "));
        ok(/Sheamus is playing Dying Light/.test(prompt) && !EMOJI.test(prompt), "phone: Rosin knows he's playing Dying Light (no emojis)", prompt);
      }

      if (chat) {
        ok(await until(() => p.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), `${s.name}: watching the fake chat`);
        // The laptop makes one automatic clip a minute, and joins moments within 45 s into one clip: wait past both.
        await wait(Math.max(0, Math.max(lastMoment, tapAt) + 31000 - Date.now()));
        if (first) {
          const r0 = (await reasons(/chat said RIP/)).length;
          chat.say("viewerann", "RIP"); chat.say("viewerbo", "F");
          await wait(1500);
          ok((await reasons(/chat said RIP/)).length === r0, "phone: two viewers saying RIP don't make a clip");
          chat.say("PokemonCommunityGame", "RIP", "bot-badge/1");
          chat.say("viewercat", "o7");
          ok(await until(async () => (await reasons(/chat said RIP/)).length === r0 + 1), "phone: a third viewer does", await clips());
          const rc = (await reasons(/chat said RIP/))[0];
          ok(rc && rc.game === "Dying Light" && /Dying Light: chat said RIP \(3 viewers\)/.test(rc.reasons.join(" ")), "phone: labelled Dying Light", rc);
        } else {
          const a0 = (await reasons(/chat said clip it/)).length;
          chat.say("viewerdan", "clip it"); chat.say("viewereve", "CLIP THAT!");
          ok(await until(async () => (await reasons(/chat said clip it/)).length === a0 + 1), `${s.name}: two viewers saying "clip it" make a clip`, await clips());
        }
        lastMoment = Date.now();
      }

      if (s.name === "PC") {
        // Fortnite has its own chip (the chest counter), so the game chip steps aside.
        await fromApp(p, appGame({ name: "Fortnite", store: "Epic Games", exe: "FortniteClient-Win64-Shipping.exe" }, "", true));
        ok(await until(async () => (await playing()).name === "Fortnite"), "PC: the laptop has Fortnite");
        ok(await until(async () => !(await chipShown(p))), "PC: no game chip for Fortnite");
      }
      if (s.kind === "windows") {
        // Minecraft keeps its own chip and mode.
        await fromApp(p, appGame({ name: "Minecraft Bedrock Edition", store: "", exe: "Minecraft.Windows.exe" }, "bedrock"));
        ok(await until(() => shown(p, ".mc-chip")), "Windows app: Minecraft running: the Minecraft chip shows");
        ok(await until(async () => !(await chipShown(p))), "Windows app: and the game chip doesn't");
        ok(await until(async () => (await playing()).source === "minecraft"), "Windows app: the laptop says it's Minecraft");
        await fromApp(p, appGame(DL));
      }

      // The game closes.
      await fromApp(p, appGame(null));
      ok(await until(async () => !(await chipShown(p))), `${s.name}: the game closes: the chip goes`);
      ok(await until(async () => (await playing()).on === false), `${s.name}: and the laptop says nothing's playing`, await playing());
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors);
      await ctx.close();
      first = false;
    }

    // OBS never shows it.
    await api("/api/clips/game", { any: DL, label: "the Windows PC" });
    const { ctx, page: o } = await device(browser, { w: 1920, h: 1080 }, { start: "/rosin/?obs=1" });
    await wait(1500);
    ok(!(await o.evaluate(() => [...document.querySelectorAll(".gm-chip")].some((c) => c.offsetParent !== null))), "OBS: no game chip");
    ok(!o.errors.length, "OBS: no page errors", o.errors);
    await ctx.close();
  } catch (e) { fail++; console.log("FAIL crashed", e.stack); }
  await browser.close();
  if (fail) console.log(glog.slice(-3000));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
