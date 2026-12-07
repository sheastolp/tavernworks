// Solo host (rosin-solo.js) in Chrome with a fake Twitch chat, a fake model, a fake mic and a fake OBS:
//  - "I'm stepping away" in ⋯ → Host shows the I'm back chip, Rosin tells chat it has the stream, every message carries the solo note while the
//    system prompt stays the same (the laptop's cache), and a line that doesn't name Rosin gets answered in "mention" mode.
//  - "Rosin, I'm back" typed in the box hands back: the chip goes, Rosin welcomes him back, and the card says what he missed.
//  - With a silent mic it takes over by itself after the quiet minutes; with a voice on the mic it doesn't.
//  - With OBS connected, muting the mic there makes it take over, and unmuting hands back.
//  - "Who's hosting" in ⋯ → Host (no Solo host tray of its own any more) fits and is easy to tap at phone, Legion Go 2,
//    PC and Windows app sizes, and the I'm back chip on the main screen hands back in one tap.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_solo_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.17";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";

// Mono 16-bit WAVs for Chrome's fake mic: silence, and something voice-like (a wobbling tone that comes and goes).
function writeWav(file, fn, secs = 6, rate = 16000) {
  const n = secs * rate, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(fn(i / rate) * 32767))), 44 + i * 2);
  fs.writeFileSync(file, buf);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "solo-"));
const SILENT = path.join(tmp, "silent.wav"), VOICE = path.join(tmp, "voice.wav");
writeWav(SILENT, () => 0);
writeWav(VOICE, (t) => {
  const word = (t % 2) < 1.6 ? 1 : 0;                              // about 1.6 s of talking, then a short pause
  const syll = word * (0.55 + 0.45 * Math.sin(2 * Math.PI * 3.3 * t)); // syllables (not in step with the 250 ms meter)
  const f = 180 + 60 * Math.sin(2 * Math.PI * 1.3 * t);            // the pitch moves like speech
  let s = 0; for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * f * h * t + h) / h;
  return 0.35 * syll * s / 2 + 0.03 * (Math.random() * 2 - 1);
});

function fakeTwitch() {
  const T = { sockets: [] };
  const send = (line) => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(line.replace("#CH", "#" + ch)); };
  T.say = (user, text) => { const l = user.toLowerCase(); send(`@badge-info=;badges=;display-name=${user};id=${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${l}!${l}@x.tmi.twitch.tv PRIVMSG #CH :${text}\r\n`); };
  T.sub = (user) => { const l = user.toLowerCase(); send(`@badges=;display-name=${user};login=${l};msg-id=sub;msg-param-cumulative-months=1;id=${Math.random().toString(36).slice(2)} :tmi.twitch.tv USERNOTICE #CH :\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}
// OBS WebSocket v5, just enough: no password, and the answers Rosin asks for.
function fakeObs() {
  const O = { muted: false, asked: [] };
  O.attach = (ctx) => ctx.routeWebSocket(/127\.0\.0\.1:4455/, (ws) => {
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: "5.5.0", rpcVersion: 1 } }));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      if (m.op === 1) return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      if (m.op !== 6) return;
      const { requestType, requestId, requestData } = m.d; O.asked.push(requestType);
      const data = requestType === "GetSpecialInputs" ? { desktop1: "Desktop Audio", mic1: "Mic/Aux" }
        : requestType === "GetInputMute" ? { inputMuted: requestData?.inputName === "Mic/Aux" ? O.muted : false }
        : requestType === "GetCurrentProgramScene" ? { currentProgramSceneName: "Main" } : {};
      ws.send(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus: { result: true, code: 100 }, responseData: data } }));
    });
  });
  return O;
}

async function device(browser, { w, h, mob, ua, twitch, asks, obs, seed = {} , live = true }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua, permissions: ["microphone"] });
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
  if (obs) await obs.attach(ctx);
  if (live) await ctx.addInitScript(require("./live_init.js"));   // he's live unless a check says otherwise
  await ctx.addInitScript(([KEY, extra]) => {
    // A clock the test can move forward: Rosin's minutes of quiet go by in a moment.
    const real = Date.now.bind(Date); window.__skip = 0; Date.now = () => real() + window.__skip;
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "mention", chatter: false, "init.level": 0, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + "/rosin/?sync=0");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.mouse.click(5, 5);
  return { ctx, page };
}
const skip = (page, ms) => page.evaluate((ms) => { window.__skip += ms; }, ms);
const solo = (page) => page.evaluate(() => ({ on: window.RosinBrain.solo.hosting(), why: window.RosinBrain.solo.why(), mic: window.RosinBrain.solo.state().mic }));
async function openSolo(page) {
  await page.evaluate(() => { if (document.getElementById("host").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-host").click(); } });
  await wait(400);
}
async function fits(page, id) {
  return page.evaluate((id) => {
    const m = document.getElementById(id), bad = [];
    for (const b of m.querySelectorAll("button, select, input")) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  }, id);
}

(async () => {
  const base = ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
  // ---------- 1. by hand, at three sizes (a voice on the mic, so it never takes over by itself here) ----------
  const browser = await chromium.launch({ args: [...base, `--use-file-for-fake-audio-capture=${VOICE}`] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
    { name: "PC", w: 1366, h: 768 },
    { name: "Windows app", w: 1280, h: 800, ua: WINAPP },
  ];
  let first = true;
  for (const s of sizes) {
    const tw = fakeTwitch(), asks = [];
    const d = await device(browser, { ...s, twitch: tw, asks });
    ok(await until(() => d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), `${s.name}: watching the fake chat`);
    await openSolo(d.page);
    const text = await d.page.evaluate(() => document.getElementById("host").innerText);
    ok(/Who's hosting/.test(text) && /I'm stepping away/.test(text) && /Take over by itself/.test(text) && /When we're both here/.test(text) && /Twitch powers/.test(text),
      `${s.name}: ⋯ → Host has who's hosting, the solo switches and the Twitch powers in one place`, text.slice(0, 400));
    ok(await d.page.evaluate(() => !document.getElementById("solo") && !document.getElementById("btn-solo")), `${s.name}: no separate Solo host tray or button`);
    const fit = await fits(d.page, "host");
    ok(!fit.bad.length && !fit.hscroll, `${s.name}: ⋯ → Host fits and its controls are easy to tap`, JSON.stringify(fit));
    if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/solo-panel-${s.name.replace(/\W+/g, "-")}.png` });
    if (first) {
      // Not hosting, "mention" mode: a line that doesn't name Rosin is left alone.
      tw.say("Bo", "what is everyone playing tonight?");
      await wait(7000);
      ok(asks.length === 0, "co-hosting in mention mode: a line without Rosin's name isn't answered", String(asks.length));
    }
    await d.page.click("#host .h-back");
    ok(await until(async () => (await solo(d.page)).on, 4000), `${s.name}: I'm stepping away starts hosting`);
    ok(await until(() => d.page.evaluate(() => document.querySelector("#host .h-back").textContent === "I'm back" && /hosting on its own/.test(document.querySelector("#host .h-now").textContent))),
      `${s.name}: the Host button turns into I'm back`);
    const chip = await d.page.evaluate(() => { const c = document.querySelector(".solo-chip"); if (!c || c.hidden || !c.offsetParent) return null; const r = c.getBoundingClientRect(); return { t: c.textContent, h: r.height, in: r.left >= -1 && r.right <= innerWidth + 1 }; });
    ok(chip && /I'm back/.test(chip.t) && /alone/.test(chip.t) && chip.h >= (s.h <= 500 ? 40 : 44) && chip.in, `${s.name}: the chip on the main screen is an I'm back button, easy to tap`, JSON.stringify(chip));
    if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/solo-away-${s.name.replace(/\W+/g, "-")}.png` });
    ok(await until(() => asks.some((a) => /stepped away from the mic/.test(lastUser(a))), 15000), `${s.name}: Rosin tells chat it has the stream`);
    const hand = asks.find((a) => /stepped away from the mic/.test(lastUser(a))) || { messages: [] };
    ok(/hosting the stream on your own/.test(lastUser(hand)), "the solo note rides in the turn note", lastUser(hand).slice(0, 300));
    ok(/don't bring that up; only if someone asks for him/.test(lastUser(hand)) && !/muted or away/.test(lastUser(hand)), "the solo note tells Rosin not to keep mentioning he's away");
    ok(!/hosting the stream on your own/.test(hand.messages[0]?.content || ""), "the system prompt doesn't change (the laptop's cache stays warm)");
    ok(/StonedSheamus, an Affiliate/.test(hand.messages[0]?.content || "") && /don't bring it up on your own in every reply/.test(hand.messages[0]?.content || ""), `${s.name}: Rosin knows the channel is a Twitch Affiliate, without bragging every reply`);
    if (first) {
      await wait(6000);
      const n = asks.length;
      tw.say("Cy", "anyone else getting snow tonight?");
      ok(await until(() => asks.length > n && asks.some((a) => /\[Twitch chat\] Cy: anyone else getting snow/.test(lastUser(a))), 15000), "hosting alone: a line without Rosin's name gets answered", asks.slice(n).map(lastUser).join(" | ").slice(0, 300));
      const cy = asks.find((a) => /\[Twitch chat\] Cy:/.test(lastUser(a))) || { messages: [] };
      ok(/hosting the stream on your own/.test(lastUser(cy)), "the chat answer carries the solo note too");
      tw.sub("Dee");
      await wait(1500);
      await skip(d.page, 6 * 60000);
      // Typed in the box: done at once, no reply from the model for it.
      const before = asks.length;
      await d.page.fill("#say-text", "Rosin, I'm back");
      await d.page.click("#send");
      ok(await until(async () => !(await solo(d.page)).on, 4000), "typing “Rosin, I'm back” hands back");
      await wait(500);
      ok(!asks.slice(before).some((a) => /I'm back/.test(lastUser(a)) && !/back on the mic/.test(lastUser(a))), "“I'm back” itself doesn't go to the model");
      const card = await d.page.evaluate(() => { const c = document.getElementById("solo-card"); return c && !c.hidden ? c.innerText : ""; });
      ok(/While you were away/.test(card) && /Dee subscribed/.test(card) && /Cy/.test(card), "the card says what he missed", card);
      ok(await until(() => asks.slice(before).some((a) => /back on the mic/.test(lastUser(a))), 15000), "Rosin welcomes him back");
      const wb = asks.slice(before).find((a) => /back on the mic/.test(lastUser(a)));
      ok(wb && /Dee subscribed/.test(lastUser(wb)), "the welcome back can mention the sub", wb ? lastUser(wb).slice(0, 300) : "");
      ok(wb && !/hosting the stream on your own/.test(lastUser(wb)), "once he's back, the solo note is gone");
      const chipGone = await d.page.evaluate(() => document.querySelector(".solo-chip").hidden);
      ok(chipGone, "the chip goes away");
      if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/solo-recap-${s.name.replace(/\W+/g, "-")}.png` });
      await d.page.click("#solo-card .s-primary");
      // A voice on the mic: minutes later, still not hosting.
      ok(await until(async () => (await solo(d.page)).mic, 8000), "the mic level meter starts");
      const dbg = () => d.page.evaluate(() => window.RosinBrain.solo.state().dbg);
      const hits0 = (await dbg()).hits;
      await until(async () => (await dbg()).hits > hits0, 12000);
      const heard = await d.page.evaluate(() => Date.now() - window.RosinBrain.solo.state().lastVoice);
      ok(heard < 4000, "the meter hears the voice on the mic", String(heard) + " " + JSON.stringify(await d.page.evaluate(() => window.RosinBrain.solo.state().dbg)));
      for (let i = 0; i < 15; i++) { await skip(d.page, 20000); await wait(4000); }   // five minutes, in 20 s steps (each with a few real seconds of talking)
      ok(!(await solo(d.page)).on, "with a voice on the mic, five minutes on, Rosin doesn't take over", JSON.stringify(await solo(d.page)) + " " + JSON.stringify(await dbg()));
      first = false;
    } else {
      await d.page.evaluate(() => { const h = document.getElementById("host"); if (!h.hidden) document.getElementById("btn-host").click(); });
      await wait(300);
      await d.page.click(".solo-chip");
      ok(await until(async () => !(await solo(d.page)).on, 4000), `${s.name}: tapping the I'm back chip hands back`);
      ok(await until(() => d.page.evaluate(() => document.querySelector(".solo-chip").hidden)), `${s.name}: the I'm back chip goes away`);
      await openSolo(d.page);
      ok(await d.page.evaluate(() => document.querySelector("#host .h-back").textContent === "I'm stepping away"), `${s.name}: the Host button is back to I'm stepping away`);
    }
    ok(!d.page.errors.length, `${s.name}: no page errors`, d.page.errors.join(" | "));
    await d.ctx.close();
  }
  await browser.close();

  // ---------- 2. a silent mic: it takes over by itself ----------
  {
    const b = await chromium.launch({ args: [...base, `--use-file-for-fake-audio-capture=${SILENT}`] });
    const tw = fakeTwitch(), asks = [];
    const d = await device(b, { w: 1366, h: 768, twitch: tw, asks, seed: { "solo.after": 1 } });
    ok(await until(() => d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), "silent mic: watching the fake chat");
    ok(await until(async () => (await solo(d.page)).mic, 8000), "silent mic: the level meter starts");
    await wait(1500);
    ok(!(await solo(d.page)).on, "silent mic: not hosting straight away");
    await skip(d.page, 70 * 1000);
    ok(await until(async () => (await solo(d.page)).on, 4000), "silent mic: takes over after a minute of quiet");
    ok(/quiet/.test((await solo(d.page)).why), "silent mic: says why", (await solo(d.page)).why);
    ok(await until(() => asks.some((a) => /stepped away from the mic/.test(lastUser(a))), 15000), "silent mic: tells chat it has the stream");
    // Typing to Rosin counts as being back.
    await skip(d.page, 2 * 60000);
    await d.page.fill("#say-text", "what's a good snack?");
    await d.page.click("#send");
    ok(await until(async () => !(await solo(d.page)).on, 4000), "silent mic: typing to Rosin hands back");
    ok(!d.page.errors.length, "silent mic: no page errors", d.page.errors.join(" | "));
    await b.close();
  }

  // ---------- 3. OBS: muting the mic there ----------
  {
    const b = await chromium.launch({ args: [...base, `--use-file-for-fake-audio-capture=${VOICE}`] });
    const tw = fakeTwitch(), asks = [], obs = fakeObs();
    const d = await device(b, { w: 1920, h: 1200, ua: LEGION, twitch: tw, asks, obs, seed: { "init.level": 2, "init.screen": "obs" } });
    ok(await until(() => d.page.evaluate(() => window.RosinBrain.initiative.obs().ok), 15000), "OBS: connected to the fake OBS");
    ok(await until(() => obs.asked.includes("GetInputMute"), 12000), "OBS: asks whether the mic is muted");
    obs.muted = true;
    ok(await until(() => d.page.evaluate(() => window.RosinBrain.solo.state().obsMuted === true), 12000), "OBS: sees the mute");
    await skip(d.page, 10 * 1000);
    ok(await until(async () => (await solo(d.page)).on, 4000), "OBS: muted in OBS, Rosin takes over");
    ok(/muted in OBS/.test((await solo(d.page)).why), "OBS: says why", (await solo(d.page)).why);
    await openSolo(d.page);
    const t = await d.page.evaluate(() => document.getElementById("host").innerText);
    ok(/OBS says your mic is muted/.test(t), "OBS: ⋯ → Host says OBS has the mic muted", t.slice(0, 400));
    if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/solo-obs-muted.png` });
    obs.muted = false;
    ok(await until(async () => !(await solo(d.page)).on, 12000), "OBS: unmuting hands back");
    ok(!d.page.errors.length, "OBS: no page errors", d.page.errors.join(" | "));
    await b.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
