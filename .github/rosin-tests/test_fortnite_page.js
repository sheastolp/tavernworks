// Fortnite and the treasure chest counter (rosin-fortnite.js, overlays/chests.html) against a gate of its own on
// 127.0.0.1:18972, with a fake Twitch chat and a fake model:
//  - Fortnite mode stays off until the Windows app says Fortnite is running; then the chest chip shows
//  - +1 chest on the chip, the Windows app's hotkeys (count, take back, new match), and ⋯ → Watch's buttons count on the laptop
//  - "chest", "take back a chest", "new match" and "how many chests" said to Rosin; Rosin's turn note has the count, and
//    it knows he plays Zero Build
//  - "!chest" from a mod counts and isn't answered; a viewer's does nothing
//  - Rosin says a short line (no emojis) when a chest is counted elsewhere, and not when that's switched off
//  - mode Off hides it all; it fits and is easy to tap at phone, Legion Go 2, PC and Windows app sizes; OBS never shows it
//  - the chest counter page for OBS shows the count with the stage pass, bumps on a chest, and hides when Fortnite is off
// Run with the repo root served on 127.0.0.1:8099: node test_fortnite_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18972", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const EMOJI = /\p{Extended_Pictographic}/u;

const state = fs.mkdtempSync(path.join(os.tmpdir(), "fnpage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18972", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979" }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => { try { gate.kill(); } catch {} });   // a crash must not leave this gate on its port for the next test
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const api = (p, b) => fetch(GATE + p, b ? { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) } : { headers: { "x-gate-key": KEY } }).then((r) => r.json());
const count = () => api("/api/chests");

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
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  return ctx;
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
const chipShown = (p) => p.evaluate(() => { const c = document.querySelector(".fn-chip"); return !!c && !c.hidden && c.offsetParent !== null; });
async function openWatch(p) {
  await p.evaluate(() => { const w = document.getElementById("watch"); if (w.hidden) document.getElementById("btn-watch").click(); });
  await wait(400);
}
async function fits(p) {
  return p.evaluate(() => {
    const m = document.getElementById("watch"), sec = document.getElementById("fn-sec"), bad = [];
    if (!sec || sec.parentNode !== m) bad.push("no Fortnite section in Watch");
    for (const b of [...(sec?.querySelectorAll("button, select, input") || []), ...document.querySelectorAll(".fn-chip button")]) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect(), y = b.closest(".fn-chip") ? { left: 0, right: innerWidth } : m.getBoundingClientRect();
      if (x.right > Math.min(innerWidth, y.right) + 1 || x.left < Math.max(0, y.left) - 1) bad.push((b.textContent || b.tagName).slice(0, 30) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (b.closest(".fn-chip") ? 38 : innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    const s = m.getBoundingClientRect();
    if (s.bottom > innerHeight + 1 || s.top < -1) bad.push("Watch off screen " + Math.round(s.top) + "-" + Math.round(s.bottom));
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `fortnite-${name}.png`) }); };
const say = async (p, text) => { await p.fill("#say-text", text); await p.press("#say-text", "Enter"); };
const status = (p) => p.evaluate(() => document.getElementById("status")?.textContent || "");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    ok((await fetch(GATE + "/health").then((r) => r.json())).chests === true, "the laptop says it has the chest counter");
    const sizes = [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
      { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
      { name: "PC", w: 1366, h: 768 },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.0.19" },
    ];
    let first = true;
    for (const s of sizes) {
      await api("/api/chests", { op: "mode", mode: "auto" });
      await api("/api/chests", { op: "say", on: true });
      await api("/api/chests/game", { fortnite: false, epic: false });
      await api("/api/chests", { op: "stream", kind: "tap" });   // a fresh stream: no chest lately, so nothing to keep in sight
      const chat = first ? fakeChat() : null;
      const { ctx, page: p } = await device(browser, s, { chat });
      ok(await until(() => p.evaluate(() => !!window.RosinBrain?.fortnite?.state())), `${s.name}: Rosin has the chest count`);
      ok(!(await chipShown(p)), `${s.name}: no chest chip while Fortnite isn't running`);
      // The Windows app sees Fortnite.
      await fromApp(p, { __rosinGame: true, game: { fortnite: true, epic: true } });
      ok(await until(() => chipShown(p)), `${s.name}: Fortnite running: the chest chip shows`, await count());
      let c = await count();
      ok(c.on && c.running === true && c.match === 0, `${s.name}: the laptop has Fortnite mode on, a fresh match`, c);
      const m0 = c.match, s0 = c.stream;
      await p.locator(".fn-chip .fn-add").click();
      ok(await until(async () => (await count()).match === m0 + 1), `${s.name}: +1 chest on the chip counts one`, await count());
      ok(await until(async () => /Chests 1/.test(await p.locator(".fn-chip .fn-count").textContent())), `${s.name}: the chip says 1`);
      ok(/1 this stream/.test(await p.locator(".fn-chip .fn-count").textContent()), `${s.name}: and this stream's count under it`, await p.locator(".fn-chip .fn-count").textContent());
      ok(await p.locator("#btn-chests").evaluate((b) => !b.hidden && /Chests 1/.test(b.textContent)), `${s.name}: ⋯ has a Chests button with the count`);
      ok(await p.locator(".fn-chip .fn-clip").isVisible(), `${s.name}: the chip has a Clip button`);
      await p.evaluate(() => { window.__clipped = []; window.RosinBrain.game.clip = (w) => window.__clipped.push(w); });
      await p.locator(".fn-chip .fn-clip").click();
      ok(await until(() => p.evaluate(() => window.__clipped.length === 1)), `${s.name}: the Clip button asks for a clip`);
      const shown = await p.evaluate(() => window.RosinBrain.fortnite.shown());
      ok(shown && shown.on === true && shown.match === 1 && shown.stream === 1, `${s.name}: the Windows app gets the count to show beside Rosin`, shown);
      await fromApp(p, { __rosinChest: "add" });
      ok(await until(async () => (await count()).match === 2), `${s.name}: the Windows app's Ctrl+Alt+C counts one`, await count());
      await fromApp(p, { __rosinChest: "undo" });
      ok(await until(async () => (await count()).match === 1), `${s.name}: Ctrl+Alt+X takes one back`, await count());
      ok((await count()).stream === s0 + 1, `${s.name}: this stream has it too`, await count());
      // ⋯ → Watch.
      await p.locator(".fn-chip .fn-count").click();
      ok(await until(() => p.evaluate(() => !document.getElementById("watch").hidden && !!document.getElementById("fn-sec")?.offsetParent)), `${s.name}: the chip opens the chests in Watch`);
      await p.evaluate(() => { const d = document.getElementById("fold-fortnite"); if (d) d.open = true; });   // Chest counting options and tips
      const t = await p.evaluate(() => document.getElementById("fn-sec").innerText);
      ok(/Fortnite mode on: Fortnite is running/.test(t) && /this match/.test(t) && /this stream/.test(t) && /best match/.test(t) && /Ctrl\+Alt\+C/.test(t) && /!chest/.test(t) && /Copy chest counter link/.test(t), `${s.name}: Watch shows the counts, how to count and the OBS page`, t);
      const f = await fits(p);
      ok(!f.bad.length && !f.hscroll, `${s.name}: the chip and Watch's chests fit and are easy to tap`, JSON.stringify(f));
      await shot(p, s.name.replace(/\s+/g, "-"));
      await p.locator("#fn-sec .fn-big").click();
      ok(await until(async () => (await count()).match === 2), `${s.name}: +1 chest in Watch`, await count());
      await p.locator("#fn-sec button", { hasText: "Take one back" }).click();
      ok(await until(async () => (await count()).match === 1), `${s.name}: Take one back in Watch`, await count());

      if (first) {
        const H = "window.RosinBrain._hooks";
        // What Rosin knows.
        // (The page hears the laptop's answer a moment after the laptop has it.)
        const turnNote = () => p.evaluate(() => window.RosinBrain._hooks.turnBits.map((f) => f()).join(" "));
        await until(async () => /Fortnite Zero Build: 1 chest this match/.test(await turnNote()), 5000);
        const note = await turnNote();
        ok(/Fortnite Zero Build: 1 chest this match/.test(note) && /this stream/.test(note), "phone: Rosin's turn note has the count", note);
        const prompt = await p.evaluate(() => window.RosinBrain._hooks.extraPrompt.map((f) => { try { return f(); } catch { return ""; } }).join(" "));
        ok(/Fortnite/.test(prompt) && /Zero Build/.test(prompt) && /never talk about building/.test(prompt), "phone: Rosin knows he plays Zero Build", prompt);
        // Voice and typed words.
        await say(p, "Rosin, chest");
        ok(await until(async () => (await count()).match === 2), "phone: \"chest\" counts one", await count());
        await say(p, "another chest");
        ok(await until(async () => (await count()).match === 3), "phone: \"another chest\" counts one", await count());
        await say(p, "take back a chest");
        ok(await until(async () => (await count()).match === 2), "phone: \"take back a chest\" takes one back", await count());
        const asked0 = ctx.asked.length;
        await say(p, "how many chests");
        ok(await until(async () => /2 chests this match/.test(await p.evaluate(() => JSON.stringify(window.RosinBrain._hooks.history().slice(-3))))), "phone: \"how many chests\" gives the real count",
          await p.evaluate(() => JSON.stringify(window.RosinBrain._hooks.history().slice(-3))));
        ok(ctx.asked.length === asked0, "phone: without asking the model", ctx.asked.length - asked0);
        await say(p, "new match");
        ok(await until(async () => { const c = await count(); return c.match === 0 && c.stream >= 2; }), "phone: \"new match\" starts one, the stream keeps its count", await count());
        // Twitch chat.
        ok(await until(() => p.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), "phone: watching the fake chat");
        const before = (await count()).match;
        chat.say("ViewerJoe", "!chest");
        await wait(1500);
        ok((await count()).match === before, "phone: a viewer's !chest does nothing", await count());
        const asked1 = ctx.asked.length;
        chat.say("ModMan", "!chest", "moderator/1");
        ok(await until(async () => (await count()).match === before + 1), "phone: a mod's !chest counts one", await count());
        await wait(2500);
        ok(!ctx.asked.slice(asked1).some((a) => JSON.stringify(a.messages || []).includes("!chest")), "phone: and Rosin doesn't answer it");
        chat.say("stonedsheamus", "!chest -1", "broadcaster/1");
        ok(await until(async () => (await count()).match === before), "phone: his !chest -1 takes one back", await count());
        // Rosin's line when a chest is counted somewhere else.
        await p.evaluate(() => { window.__said = []; window.RosinBrain._hooks.speak = (t) => window.__said.push(t); });
        await wait(6500);
        await api("/api/chests", { op: "add", kind: "tap", by: "Sheamus" });
        ok(await until(() => p.evaluate(() => window.__said.length > 0), 10000), "phone: Rosin says a word when a chest is counted", await p.evaluate(() => window.__said));
        const line = await p.evaluate(() => window.__said[0] || "");
        ok(/chest/i.test(line) && !EMOJI_TEST(line) && line.replace(/\[\w+\]\s*/, "").length <= 60, "phone: a short line, no emojis", line);
        await p.locator("#fn-sec .chk", { hasText: "Rosin says a word" }).locator("input").uncheck();
        ok(await until(async () => (await count()).say === false), "phone: switching the callouts off reaches the laptop");
        await wait(6500);
        const n = await p.evaluate(() => window.__said.length);
        await api("/api/chests", { op: "add", kind: "tap", by: "Sheamus" });
        await wait(3000);
        ok((await p.evaluate(() => window.__said.length)) === n, "phone: and then Rosin stays quiet", await p.evaluate(() => window.__said));
        // Mode off.
        await p.selectOption("#fn-sec select", "off");
        ok(await until(async () => (await count()).mode === "off"), "phone: mode Off reaches the laptop");
        ok(await until(async () => !(await chipShown(p))), "phone: and the chip goes");
        await say(p, "chest");
        await wait(1500);
        ok((await count()).mode === "off" && ctx.asked.length > 0, "phone: \"chest\" with Fortnite off goes to Rosin as words, not a count");
        await p.selectOption("#fn-sec select", "auto");
        ok(await until(async () => (await count()).mode === "auto"), "phone: back to Auto");
        void H;
      }
      // Fortnite closes: the count stays in sight (no +1 or Clip) so he can still see the total.
      await fromApp(p, { __rosinGame: true, game: { fortnite: false, epic: false } });
      ok(await until(async () => !(await count()).on), `${s.name}: Fortnite closed: Fortnite mode goes off`, await count());
      ok(await until(() => p.evaluate(() => !window.RosinBrain.fortnite.state()?.on)), `${s.name}: the page hears it`);
      ok(await chipShown(p), `${s.name}: the chest count stays on screen after the game`);
      ok(await p.evaluate(() => document.querySelector(".fn-chip .fn-add").hidden && document.querySelector(".fn-chip .fn-clip").hidden), `${s.name}: without +1 or Clip`);
      ok(await p.evaluate(() => !document.getElementById("btn-chests").hidden), `${s.name}: ⋯ still has Chests`);
      ok((await p.evaluate(() => window.RosinBrain.fortnite.shown()))?.on === false, `${s.name}: the Windows app still gets the count`);
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors.join(" | "));
      await ctx.close();
      first = false;
    }

    // ⋯ → OBS → Pages has the chest counter link.
    {
      const { ctx, page: p } = await device(browser, sizes[0]);
      await p.evaluate(() => { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-stage")?.click(); });
      ok(await until(() => p.evaluate(() => [...document.querySelectorAll("#obs-pages button")].some((b) => b.textContent === "Copy chest counter link"))), "⋯ → OBS → Pages: Copy chest counter link");
      await ctx.close();
    }

    // The chest counter page in OBS.
    const pass_ = (await api("/api/stage/pass", {})).pass;
    {
      await api("/api/chests", { op: "mode", mode: "on" });
      const ctx = await context(browser, { w: 1920, h: 1080 });
      const o = await ctx.newPage();
      o.errors = []; o.on("pageerror", (e) => o.errors.push(e.message));
      await o.goto(`${SITE}/overlays/chests.html#stage=${pass_}`);
      ok(await until(() => o.evaluate(() => !document.getElementById("card").classList.contains("off"))), "OBS page: shows while Fortnite mode is on");
      const m = (await count()).match;
      ok(await until(async () => (await o.textContent("#num")) === String(m)), "OBS page: the match count", await o.textContent("#num"));
      ok(!/[?&#]stage=/.test(await o.evaluate(() => location.href)), "OBS page: the pass comes off the address");
      await api("/api/chests", { op: "add", kind: "hotkey" });
      ok(await until(async () => (await o.textContent("#num")) === String(m + 1), 5000), "OBS page: a chest shows at once", await o.textContent("#num"));
      ok(await o.evaluate(() => document.getElementById("card").classList.contains("bump")), "OBS page: the chest bumps");
      ok(/this stream/.test(await o.textContent("#sub")), "OBS page: this stream's count under it", await o.textContent("#sub"));
      await shot(o, "obs-page");
      await api("/api/chests", { op: "mode", mode: "off" });
      ok(await until(() => o.evaluate(() => document.getElementById("card").classList.contains("off")), 35000), "OBS page: hides when Fortnite mode goes off");
      ok(!o.errors.length, "OBS page: no page errors", o.errors.join(" | "));
      await ctx.close();
    }
    // Rosin in OBS never shows it.
    {
      const { ctx, page: o } = await device(browser, { w: 1920, h: 1080 }, { start: "/rosin/?obs=1" });
      ok(await o.evaluate(() => !document.querySelector(".fn-chip") && !document.getElementById("fn-sec")), "OBS: no chest chip or section");
      await ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL threw", e.stack); }
  if (fail) console.log(glog.slice(-2000));
  await browser.close();
  gate.kill();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
function EMOJI_TEST(s) { return EMOJI.test(s); }
