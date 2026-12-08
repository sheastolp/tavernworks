// Off stream, Rosin is Sheamus's everyday companion (Sheamus, Dec 2: "When im not actively streaming, dont talk like there
// is a chat or stream"), in Chrome with a fake Twitch chat and a fake model, at phone, Legion Go 2, PC, Windows app and
// Android app sizes, with Twitch chat switched on and Rosin picked to lead:
//  - Not live: his message carries the everyday note (no co-host or host note), 150 tries of small talk never turn to
//    chat, viewers, the stream or hosting, and a look at the screen is a comment to Sheamus with no viewers in it.
//  - Rosin doesn't lead or take over while he isn't live, and ⋯ → Host says so, fits and is easy to tap.
//  - A viewer who writes anyway still gets an answer, just to them. With nothing else to go on, a viewer's line counts
//    as live (the laptop or OBS can say otherwise).
//  - Live again: the host seat and its note come back. When the stream ends, a "take over" ends with it.
//  - The laptop's gate shares twitch.live with every device.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_offline_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.1.0";
const ANDROID = PHONE.replace("Mobile Safari/537.36", "Mobile Safari/537.36 RosinApp/Android Rosin/1.1.0");
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const sysOf = (b) => (b.messages || []).find((m) => m.role === "system")?.content || "";
const CO = /you're the co-host right now, not the host, so talk to Sheamus, not to Twitch chat or the viewers/;
const OFF = /Sheamus isn't streaming right now, so there's no stream, chat or viewers around: talk just to the person you're with, like an everyday companion/;
const LEAD = /main host of the stream/;
const STREAMY = /viewer|twitch|hosting|\braid/i;
const TO_CHAT = /viewers in #|ask Twitch chat|viewers watching the stream|ask the stream|the viewers can jump in|ask chat /i;

function fakeTwitch() {
  const T = { sockets: [] };
  T.say = (user, text) => { const l = user.toLowerCase(); for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=;display-name=${user};id=${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${l}!${l}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}

async function device(browser, { w, h, mob, ua, twitch, asks, start = "/rosin/?sync=0", seed = {} , live = true }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      asks.push(JSON.parse(r.request().postData() || "{}"));
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye, sounds good." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  if (twitch) await twitch.attach(ctx);
  if (live) await ctx.addInitScript(require("./live_init.js"));   // he's live unless a check says otherwise
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0, "host.main": false, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.mouse.click(5, 5);
  return { ctx, page };
}
async function openHost(page) {
  await page.evaluate(() => { if (document.getElementById("host").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-host").click(); } });
  await wait(400);
}
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("host"), bad = [];
    for (const b of m.querySelectorAll("button, select, input")) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const hooks = (page, fn, arg) => page.evaluate(([fn, arg]) => { const H = window.RosinBrain._hooks; return new Function("H", "B", "arg", "return (" + fn + ")")(H, window.RosinBrain, arg); }, [fn, arg]);
const cues = (page, n) => page.evaluate((n) => { const out = []; for (let i = 0; i < n; i++) out.push(window.RosinBrain._hooks.chatterCue()); return out; }, n);
// Rosin answers something Sheamus said; the newest request whose last user turn holds the words is the one.
async function sayAndGet(page, asks, text) {
  const before = asks.length;
  await page.evaluate((t) => window.RosinBrain.say(t), text);
  let got = null;
  await until(() => { got = asks.slice(before).find((b) => lastUser(b).includes(text)); return !!got; });
  await until(() => page.evaluate(() => !window.RosinBrain._hooks.busy()), 8000);
  return got;
}

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
    { name: "PC", w: 1366, h: 768 },
    { name: "Windows app", w: 1280, h: 800, ua: WINAPP },
    { name: "Android app", w: 412, h: 915, mob: true, ua: ANDROID },
  ];
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    const snap = await fetch(GATE + "/api/sync", { headers: { "x-gate-key": KEY } }).then((r) => r.json(), () => ({}));
    ok(snap.twitch && snap.twitch.live && "on" in snap.twitch.live, "the laptop shares whether he's live with every device", JSON.stringify(snap.twitch || {}).slice(0, 200));
    for (const sz of sizes) {
      const tw = fakeTwitch(), asks = [];
      const d = await device(browser, { ...sz, twitch: tw, asks, live: false, seed: { "host.main": true } });
      const p = d.page, N = sz.name;
      ok(await until(() => hooks(p, "H.ready()")), `${N}: ready`);

      // ---------- not live: everyday companion ----------
      ok(!(await hooks(p, "H.streaming()")), `${N}: not live with Twitch chat on but nothing streaming`);
      ok(!(await hooks(p, "H.inSeat()")), `${N}: not in the host seat while he isn't live, though Rosin is picked to lead`);
      ok((await hooks(p, "H.seatNote()")) === "", `${N}: no co-host note off stream`);
      const mine = await sayAndGet(p, asks, "what should I make for dinner");
      const u = mine ? lastUser(mine) : "";
      ok(OFF.test(u), `${N}: his message carries the everyday note`, u.slice(0, 300));
      ok(!CO.test(u) && !LEAD.test(u), `${N}: and no co-host or host note`, u.slice(0, 300));
      const sys = mine ? sysOf(mine) : "";
      ok(/Never offer or suggest tea\. You're a kid, so never offer or suggest coffee, alcohol, smoking, vaping or weed/.test(sys) && !/\btea\b/i.test(sys.replace("Never offer or suggest tea.", "")), `${N}: a kid: no tea, coffee or smokes`);
      const offCues = await cues(p, 150);
      const streamy = offCues.filter((c) => TO_CHAT.test(c) || STREAMY.test(c));
      ok(!streamy.length, `${N}: small talk never turns to chat, viewers, the stream or hosting (150 tries)`, streamy[0]);
      const screen = await hooks(p, "B.initiative.screenCue()");
      ok(/to Sheamus, like a co-host watching along with him/.test(screen) && !/viewers can see/.test(screen), `${N}: a look at the screen is a comment to Sheamus alone`, screen.slice(0, 220));

      // ⋯ → Host says Rosin waits for the stream, and fits.
      await openHost(p);
      const help = await p.evaluate(() => document.getElementById("host").innerText);
      ok(/You're not live right now, so Rosin talks to you\. It leads once you start streaming\./.test(help), `${N}: ⋯ → Host says Rosin leads once he's streaming`, help.slice(0, 400));
      ok(/You're not live right now, so Rosin stays with you\./.test(help), `${N}: and that it only takes over by itself while he's streaming`);
      const f = await fits(p);
      ok(!f.bad.length && !f.hscroll, `${N}: ⋯ → Host fits and is easy to tap`, JSON.stringify(f));
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `offline-${N.replace(/\s+/g, "-").toLowerCase()}.png`) });

      // ---------- a viewer writes anyway ----------
      ok(await until(() => hooks(p, "H.twitchStatus().state === 'watching'")), `${N}: watching the fake chat`);
      await hooks(p, 'H.setLive("obs", false)');   // OBS says it isn't streaming
      let before = asks.length;
      tw.say("TavernFan", "hey rosin are you around");
      let got = null;
      ok(await until(() => { got = asks.slice(before).find((b) => /\[Twitch chat\] TavernFan/.test(lastUser(b))); return !!got; }), `${N}: a viewer's line still gets an answer`);
      ok(got && OFF.test(lastUser(got)) && /If a \[Twitch chat\] line comes in anyway, answer just that person, briefly\./.test(lastUser(got)), `${N}: just to them, off stream`, got && lastUser(got).slice(0, 400));
      ok(!(await hooks(p, "H.streaming()")), `${N}: still not live when OBS says it isn't streaming`);
      await until(() => p.evaluate(() => !window.RosinBrain._hooks.busy()), 8000);

      // With nothing to go on, a viewer chatting counts as live.
      await hooks(p, 'H.setLive("obs", null)');
      ok(await hooks(p, 'H.streaming() && H.liveWhy() === "guess"'), `${N}: with no other word, a viewer's line in the last minutes counts as live`);

      // ---------- live: the seat comes back ----------
      await hooks(p, 'H.setLive("obs", true)');
      ok(await until(() => hooks(p, "H.inSeat()")), `${N}: live, Rosin leads again`);
      const led = await sayAndGet(p, asks, "how is the show going");
      ok(led && LEAD.test(lastUser(led)) && !OFF.test(lastUser(led)), `${N}: live, his message carries the host's note`, led && lastUser(led).slice(0, 300));

      // ---------- the stream ends: a take over ends with it ----------
      await p.selectOption("#host .h-slot select", "me");
      await p.evaluate(() => window.RosinBrain.solo.takeOver());
      ok(await until(() => hooks(p, "B.solo.hosting()")), `${N}: taking over while live`);
      await hooks(p, 'H.setLive("obs", false)');
      ok(await until(async () => !(await hooks(p, "B.solo.hosting()"))), `${N}: the stream ending hands the show back`);
      ok(!(await hooks(p, "H.inSeat()")) && (await hooks(p, "H.seatNote()")) === "", `${N}: and Rosin is back to everyday talk`);

      ok(!p.errors.length, `${N}: no page errors`, p.errors.join(" | "));
      await d.ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL threw:", e.stack || e); }
  finally {
    await browser.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
