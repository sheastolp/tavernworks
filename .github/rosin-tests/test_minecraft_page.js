// Minecraft clips in Rosin's page (rosin-minecraft.js, rosin-minecraft-eyes.js, rosin-clips.js) against a gate of its
// own on 127.0.0.1:18973, with a fake Twitch chat and a fake model:
//  - no Minecraft chip until the Windows app says Bedrock (or Java) is running; then "Minecraft Bedrock" shows
//  - the chip's Clip button and the Windows app's Ctrl+Alt+K each make a clip on the laptop, labelled Bedrock
//  - the chip opens ⋯ → Video → Clips, which says Minecraft is on and what Rosin clips; its settings switch Minecraft
//    moments and Minecraft mode on the laptop
//  - three viewers saying F, RIP or o7 makes a clip; two don't; a bot doesn't count
//  - the death screen in the shared window (drawn frames handed to Watch) makes a clip; plain play doesn't
//  - Rosin knows he's playing Bedrock; nothing it says about it has emojis
//  - in the Windows app, Watch shares Minecraft's window by itself while it runs; stopped by hand it stays stopped
//  - it fits and is easy to tap at phone, Legion Go 2, PC and Windows app sizes; OBS never shows it
// Run with the repo root served on 127.0.0.1:8099: node test_minecraft_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18973", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const EMOJI = /\p{Extended_Pictographic}/u;

const state = fs.mkdtempSync(path.join(os.tmpdir(), "mcpage-"));
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18973", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979", GATE_YTDLP: "/nonexistent-ytdlp" }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => { try { gate.kill(); } catch {} });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const api = (p, b) => fetch(GATE + p, b ? { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-gate-key": KEY } }).then((r) => r.json());
const clips = async () => (await api("/api/clips/list", {})).items || [];
const mcState = async () => (await api("/api/clips/list", {})).minecraft;

function fakeChat() {
  const T = { sockets: [] };
  T.say = (login, text, badges = "") => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=${badges};display-name=${login};id=m-${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${login.toLowerCase()}!${login.toLowerCase()}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}
async function context(browser, { w, h, mob, ua }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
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
  return ctx;
}
// What the page sent to /api/clips/settings, and what came back, for a failure's details.
function watchSettings(p) {
  p.net = [];
  const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(2);
  p.on("request", (r) => { if (/\/api\/clips\/settings/.test(r.url())) p.net.push(`${at()} ${r.method()} ${r.postData() || ""}`); });
  p.on("requestfailed", (r) => { if (/\/api\/clips\/settings/.test(r.url())) p.net.push(`${at()} failed ${r.failure()?.errorText}`); });
  p.on("response", (r) => { if (/\/api\/clips\/settings/.test(r.url())) p.net.push(`${at()} ${r.status()}`); });
  p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") p.net.push(`${at()} console ${m.text().slice(0, 200)}`); });
  return p;
}
async function device(browser, s, { chat, start = "/rosin/" } = {}) {
  const ctx = await context(browser, s);
  if (chat) await chat.attach(ctx);
  await ctx.addInitScript((KEY) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0 };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, KEY);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", s.w + "x" + s.h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
const fromApp = (p, msg) => p.evaluate((m) => window.postMessage(m, location.origin), msg);
const chipShown = (p) => p.evaluate(() => { const c = document.querySelector(".mc-chip"); return !!c && !c.hidden && c.offsetParent !== null; });
async function chipFits(p) {
  return p.evaluate(() => {
    const bad = [];
    for (const b of document.querySelectorAll(".mc-chip button")) {
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push(b.textContent + " off screen");
      if (x.height < 38) bad.push(b.textContent + " short " + x.height);
      if (x.width < 44) bad.push(b.textContent + " narrow " + x.width);
      if (b.scrollWidth > b.clientWidth + 1) bad.push(b.textContent + " cut off");
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `minecraft-${name}.png`) }); };

// Drawn stand-ins for the shared Minecraft window, handed to the page as Watch's latest look. "play" is a blocky world
// under a blue sky with a hotbar; "dead" is the same world under the red death tint with a white "You died!" and a
// Respawn button, the way both editions draw it.
async function shareFrames(p) {
  await p.evaluate(() => {
    const W = 1600, H = 900;
    const draw = (dead) => {
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const g = c.getContext("2d");
      const sky = g.createLinearGradient(0, 0, 0, H * 0.5); sky.addColorStop(0, "rgb(110,160,255)"); sky.addColorStop(1, "rgb(170,205,255)");
      g.fillStyle = sky; g.fillRect(0, 0, W, H * 0.5);
      let seed = 3; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      for (let y = H * 0.5; y < H; y += 32) for (let x = 0; x < W; x += 32) { const k = 0.85 + rnd() * 0.3; g.fillStyle = `rgb(${90 * k | 0},${150 * k | 0},${60 * k | 0})`; g.fillRect(x, y, 32, 32); }
      g.fillStyle = "rgba(20,20,20,0.7)"; g.fillRect(W / 2 - 364, H - 88, 728, 80);   // the hotbar
      if (dead) {
        g.fillStyle = "rgba(200,0,0,0.45)"; g.fillRect(0, 0, W, H);
        g.fillStyle = "#fff"; g.font = "bold 72px sans-serif"; g.textAlign = "center"; g.textBaseline = "top";
        g.fillText("You died!", W / 2, H * 0.2);
        g.fillStyle = "rgb(110,110,110)"; g.fillRect(W / 2 - 200, H * 0.5, 400, 40);
      }
      return g.getImageData(0, 0, W, H);
    };
    const frames = { play: draw(false), dead: draw(true) };
    window.__mcShow = "play";
    const real = window.RosinBrain.watch;
    window.RosinBrain.watch = { ...real, frame: () => ({ img: frames[window.__mcShow], at: Date.now() }), state: () => ({ ...real.state(), sharing: true }) };
  });
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    ok((await fetch(GATE + "/health").then((r) => r.json())).minecraft === true, "the laptop says it knows Minecraft");
    const sizes = [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
      { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
      { name: "PC", w: 1366, h: 768 },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.0.19" },
    ];
    let first = true;
    for (const s of sizes) {
      await api("/api/clips/settings", { mc: "auto", game: true });
      await api("/api/clips/game", { minecraft: "", label: "the Windows PC" });
      const chat = first ? fakeChat() : null;
      const { ctx, page: p } = await device(browser, s, { chat });
      watchSettings(p);
      ok(await until(() => p.evaluate(() => !!window.RosinBrain?.minecraft?.state())), `${s.name}: Rosin has the laptop's Minecraft state`);
      ok(!(await chipShown(p)), `${s.name}: no Minecraft chip while Minecraft isn't running`);

      // The Windows app sees Bedrock.
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "bedrock", mcLauncher: false } });
      ok(await until(() => chipShown(p)), `${s.name}: Bedrock running: the Minecraft chip shows`, await mcState());
      ok(/Minecraft Bedrock/.test(await p.locator(".mc-chip .mc-name").textContent()), `${s.name}: it says Bedrock`, await p.locator(".mc-chip .mc-name").textContent());
      let m = await mcState();
      ok(m.on && m.edition === "bedrock" && /Windows/.test(m.from), `${s.name}: the laptop has Minecraft mode on for Bedrock`, m);
      const f = await chipFits(p);
      ok(!f.bad.length && !f.hscroll, `${s.name}: the chip fits and is easy to tap`, f);
      await shot(p, s.name.replace(/\s+/g, "-"));

      // Clip button, then Ctrl+Alt+K from the Windows app.
      // (A tap within 45 s of the last size's joins that clip, so count the reasons, not the clips.)
      const taps = async () => (await clips()).flatMap((x) => x.reasons.filter((r) => /Minecraft, the Clip button/.test(r)).map(() => x));
      const n0 = (await taps()).length;
      await p.locator(".mc-chip .mc-clip").click();
      ok(await until(async () => (await taps()).length === n0 + 1), `${s.name}: the chip's Clip button makes a clip`, await clips());
      let c = (await taps())[0];
      ok(c && c.game === "Minecraft Bedrock Edition", `${s.name}: labelled Bedrock`, c);
      const keys0 = (await clips()).flatMap((x) => x.reasons).filter((r) => /Ctrl\+Alt\+K/.test(r)).length;
      await fromApp(p, { __rosinClip: "minecraft" });
      ok(await until(async () => (await clips()).flatMap((x) => x.reasons).filter((r) => /Ctrl\+Alt\+K/.test(r)).length === keys0 + 1), `${s.name}: Ctrl+Alt+K joins it`, await clips());
      ok(await until(async () => /Clip|clip/.test(await p.evaluate(() => document.getElementById("status")?.textContent || ""))), `${s.name}: and says so`);

      // The chip opens Clips, which says what's going on.
      await p.locator(".mc-chip .mc-name").click();
      ok(await until(() => p.evaluate(() => !document.getElementById("clips")?.hidden && !!document.querySelector("#clips .cl-mc")?.offsetParent)), `${s.name}: the chip opens Clips`);
      const line = await p.evaluate(() => document.querySelector("#clips .cl-mc")?.textContent || "");
      ok(/Minecraft Bedrock Edition is on/.test(line) && /deaths/.test(line) && /RIP/.test(line) && /Ctrl\+Alt\+K/.test(line), `${s.name}: Clips says Bedrock is on and what Rosin clips`, line);
      const card = await p.evaluate(() => document.getElementById("clips").innerText);
      ok(/Minecraft Bedrock/.test(card), `${s.name}: the clip's card says Minecraft Bedrock`, card.slice(0, 400));
      ok(await p.evaluate(() => { const r = document.getElementById("clips").getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }) && !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${s.name}: Clips fits the screen`);

      if (first) {
        // Settings: Minecraft moments and Minecraft mode reach the laptop.
        await p.locator("#clips button", { hasText: "Settings" }).click();
        const mom = p.locator("#clips label", { hasText: "Game moments" }).locator("input");
        ok(await mom.isChecked(), "phone: Game moments (Minecraft deaths) start on");
        await mom.uncheck();
        ok(await until(async () => (await mcState()).moments === false), "phone: switching Minecraft moments off reaches the laptop");
        await mom.check();
        ok(await until(async () => (await mcState()).moments === true), "phone: and back on");
        const kills = p.locator("#clips label", { hasText: "My Minecraft kills" }).locator("input");
        ok(await kills.isChecked() && (await mcState()).kills === true, "phone: My Minecraft kills starts on");
        await kills.uncheck();
        ok(await until(async () => (await mcState()).kills === false), "phone: switching kill clips off reaches the laptop");
        await kills.check();
        ok(await until(async () => (await mcState()).kills === true), "phone: and back on");
        const sel = p.locator('#clips select[aria-label="Minecraft mode"]');
        // (Picked again if the settings were drawn afresh just as it was picked, when the last setting came back.)
        ok(await until(async () => { if ((await mcState()).mode === "off") return true; await sel.selectOption("off").catch(() => {}); await wait(500); return false; }), "phone: Minecraft mode Off reaches the laptop", await p.evaluate(() => JSON.stringify([document.querySelector('#clips select[aria-label="Minecraft mode"]')?.value, window.RosinBrain.clips.state().settings, document.getElementById("status")?.textContent])) + " " + JSON.stringify(p.net));
        ok(await until(async () => !(await chipShown(p))), "phone: and the chip goes");
        await sel.selectOption("auto");
        ok(await until(async () => (await mcState()).on === true), "phone: back to Auto, Bedrock still running: on");
        ok(await until(() => chipShown(p)), "phone: the chip is back");
        await shot(p, "clips-panel");
        await p.evaluate(() => window.RosinBrain.clips.open(false));

        // What Rosin knows.
        const prompt = await p.evaluate(() => window.RosinBrain._hooks.extraPrompt.map((f) => { try { return f(); } catch { return ""; } }).filter((t) => /Minecraft/.test(t)).join(" "));
        ok(/Sheamus is playing Minecraft Bedrock Edition/.test(prompt) && !EMOJI.test(prompt), "phone: Rosin knows he's playing Bedrock (no emojis)", prompt);

        // A RIP wave in chat. The first automatic clip waits a minute after the last, so let the earlier clips age.
        ok(await until(() => p.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), "phone: watching the fake chat");
        const waitMinute = async () => { const last = Math.max(...(await clips()).map((x) => x.at)); const left = last + 61000 - Date.now(); if (left > 0) await wait(left); };
        await waitMinute();
        let before = (await clips()).length;
        chat.say("ViewerA", "F"); chat.say("ViewerB", "rip");
        chat.say("Nightbot", "o7");   // a bot
        await wait(3000);
        ok((await clips()).length === before, "phone: two viewers and a bot aren't a wave", await clips());
        chat.say("ViewerC", "o7");
        ok(await until(async () => (await clips()).length === before + 1), "phone: a third viewer makes it a wave: a clip", await clips());
        c = (await clips()).find((x) => x.reasons.some((r) => /chat said RIP/.test(r)));
        ok(c && /chat said RIP \(3 viewers\)/.test(c.reasons.join(" ")) && c.game === "Minecraft Bedrock Edition", "phone: labelled as chat's RIPs in Bedrock", c);

        // The death screen in the shared window.
        await shareFrames(p);
        await waitMinute();
        before = (await clips()).length;
        await wait(5000);   // a few seconds of plain play first
        ok((await clips()).length === before, "phone: plain play makes no clip");
        await p.evaluate(() => { window.__mcShow = "dead"; });
        ok(await until(async () => (await clips()).length === before + 1, 12000), "phone: the death screen makes a clip", await clips());
        c = (await clips()).find((x) => x.reasons.some((r) => /Sheamus died/.test(r)));
        ok(c && /Minecraft Bedrock Edition: Sheamus died/.test(c.reasons.join(" ")), "phone: labelled as his death in Bedrock", c);
        ok(await until(async () => /Clipped your death/.test(await p.evaluate(() => window.RosinBrain.minecraft.note()))), "phone: and Rosin notes it");
        await wait(6000);   // the screen stays up until he respawns: still one clip
        ok((await clips()).length === before + 1, "phone: one death, one clip", await clips());
        await p.evaluate(() => { window.__mcShow = "play"; });
      }

      // The game closes: the chip goes.
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "", mcLauncher: false } });
      ok(await until(async () => !(await chipShown(p))), `${s.name}: Minecraft closed: the chip goes`);
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors.join(" | "));
      await ctx.close();
      first = false;
    }
    // The Windows app: while Minecraft runs, Watch takes Minecraft's own window by itself (no picker), so his deaths
    // and kills are seen without opening ⋯ → Watch. Stopped by hand, it stays off until Minecraft opens again; it ends
    // with Minecraft. (A stand-in for the app's bridge, and a drawn stream for the shared window.)
    {
      await api("/api/clips/settings", { mc: "auto", game: true });
      const { ctx, page: p } = await device(browser, { w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.4.1" });
      // The app's bridge is there before the page loads (preload.js), so it goes in before a reload.
      await ctx.addInitScript(() => {
        window.__asks = []; window.__shares = 0;
        window.RosinDesk = { autoShare: async (what) => { window.__asks.push(what); return what === "minecraft"; } };
        if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = async () => {
          window.__shares++;
          const c = document.createElement("canvas"); c.width = 640; c.height = 360;
          const g = c.getContext("2d"); g.fillStyle = "#6cf"; g.fillRect(0, 0, 640, 360);
          const st = c.captureStream(2);
          setInterval(() => { g.fillStyle = window.__shares % 2 ? "#6cf" : "#5be"; g.fillRect(0, 0, 640, 360); }, 400);
          return st;
        };
      });
      await p.reload(); await p.evaluate(() => document.getElementById("wake")?.click()); await p.waitForTimeout(800);
      const ws = () => p.evaluate(() => { const s = window.RosinBrain.watch.state(); return { sharing: s.sharing, auto: s.auto, asks: window.__asks.length, shares: window.__shares }; });
      let w = await ws();
      ok(!w.sharing && !w.asks, "Windows app: nothing shared while Minecraft isn't running", w);
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "bedrock", mcLauncher: false } });
      ok(await until(async () => (await ws()).auto === true, 12000), "Windows app: Minecraft running: Watch shares its window by itself", await ws());
      w = await ws();
      ok(w.asks === 1 && w.shares === 1, "Windows app: asked the app once for Minecraft's window, one share", w);
      ok(/Minecraft's window/.test(await p.evaluate(() => window.RosinBrain.minecraft.line())), "Windows app: Clips says Rosin watches Minecraft's window", await p.evaluate(() => window.RosinBrain.minecraft.line()));
      ok(await until(async () => !!(await p.evaluate(() => window.RosinBrain.watch.frame())), 8000), "Windows app: Rosin gets pictures of it to look for deaths and kills");
      // He stops it: not shared again while Minecraft keeps running.
      await p.evaluate(() => window.RosinBrain.watch.stop());
      await wait(7000);
      w = await ws();
      ok(!w.sharing && w.shares === 1, "Windows app: stopped by hand, it stays stopped", w);
      ok(/stopped the automatic share/.test(await p.evaluate(() => window.RosinBrain.minecraft.line())), "Windows app: Clips says it comes back when Minecraft restarts", await p.evaluate(() => window.RosinBrain.minecraft.line()));
      // Minecraft closes and opens again: shared again; then it closes: the share ends.
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "", mcLauncher: false } });
      await wait(6000);
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "bedrock", mcLauncher: false } });
      ok(await until(async () => (await ws()).auto === true, 12000), "Windows app: Minecraft again: shared again", await ws());
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "", mcLauncher: false } });
      ok(await until(async () => !(await ws()).sharing, 12000), "Windows app: Minecraft closed: the automatic share ends", await ws());
      // A window he shared himself stays when Minecraft closes.
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "bedrock", mcLauncher: false } });
      await until(async () => (await ws()).auto === true, 12000);
      await p.evaluate(() => window.RosinBrain.watch.stop());
      await p.evaluate(() => window.RosinBrain.watch.share());
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false, minecraft: "", mcLauncher: false } });
      await wait(6000);
      w = await ws();
      ok(w.sharing && !w.auto, "Windows app: a window he shared himself stays shared", w);
      ok(!p.errors.length, "Windows app: no page errors", p.errors.join(" | "));
      await ctx.close();
    }
    // Java Edition names itself.
    {
      const { ctx, page: p } = await device(browser, sizes[2]);
      await fromApp(p, { __rosinGame: true, game: { minecraft: "java", mcLauncher: false } });
      ok(await until(async () => /Minecraft Java/.test(await p.locator(".mc-chip .mc-name").textContent())), "Java Edition: the chip says Minecraft Java", await mcState());
      await ctx.close();
    }
    // Rosin in OBS never shows it.
    {
      await api("/api/clips/settings", { mc: "on" });
      const { ctx, page: o } = await device(browser, { w: 1920, h: 1080 }, { start: "/rosin/?obs=1" });
      await wait(1500);
      ok(await o.evaluate(() => { const c = document.querySelector(".mc-chip"); return !c || c.offsetParent === null; }), "OBS: no Minecraft chip");
      await ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL threw", e.stack); }
  if (fail) console.log(glog.slice(-2000));
  await browser.close();
  gate.kill();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
