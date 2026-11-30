// Stream schedule (rosin/rosin-schedule.js) in Rosin's page, against a gate of its own on 127.0.0.1:18960, a fake OBS
// (OBS WebSocket 5) on the "Legion" Windows app, a fake Twitch chat and a fake model. The clock is moved by a shift on
// Date.now in both pages, so the test doesn't wait for Wednesday.
//  - ⋯ → Host shows the schedule with his three times (Wed 6 PM to midnight, Sat noon to 6 PM, Sun 10 AM to 4 PM, Central)
//  - at the slot start the Legion switches scene, starts streaming, Rosin takes over and opens the show (not "stepped away")
//  - before the end Rosin wraps up (with the next stream), at the end it stops the stream with no "welcome back"
//  - already live: nothing is started and Rosin doesn't take over; I'm back + "Keep going if I'm back": not stopped
//  - schedule off mid-stream: left running; Skip the next one; an edit on the phone reaches the Legion
//  - fits and is easy to tap at phone, phone sideways, Legion Go 2, PC and Windows app sizes; the OBS overlay has none of it
// Run with the repo root served on 127.0.0.1:8099: node test_schedule_page.js
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const { spawn } = require("child_process");
const crypto = require("crypto"), fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18960", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
const OBS_PASS = "obs-Test-pass-4455";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.17";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";

const state = fs.mkdtempSync(path.join(os.tmpdir(), "schedpage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18960", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18969" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const gapi = (p, body) => fetch(GATE + p, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

// ---------- a fake OBS ----------
const sha = (s) => crypto.createHash("sha256").update(s).digest("base64");
const obs = { scene: "Just Chatting", scenes: ["Just Chatting", "Starting Soon", "Gaming"], live: false, log: [] };
async function fakeObs(ctx) {
  await ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455\/?$/, (ws) => {
    const salt = crypto.randomBytes(12).toString("base64"), challenge = crypto.randomBytes(12).toString("base64");
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: "5.5.0", rpcVersion: 1, authentication: { salt, challenge } } }));
    let ready = false;
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      if (m.op === 1) {
        if (m.d.authentication !== sha(sha(OBS_PASS + salt) + challenge)) return ws.close({ code: 4009, reason: "Authentication failed." });
        ready = true; return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      }
      if (m.op !== 6 || !ready) return;
      const { requestType: t, requestId, requestData: d = {} } = m.d;
      obs.log.push([t, d]);
      const answer = (responseData, good = true, comment = "") => ws.send(JSON.stringify({ op: 7, d: { requestType: t, requestId, requestStatus: { result: good, code: good ? 100 : 600, comment }, responseData } }));
      if (t === "GetSceneList") return answer({ currentProgramSceneName: obs.scene, scenes: obs.scenes.map((sceneName, i) => ({ sceneName, sceneIndex: obs.scenes.length - 1 - i })) });
      if (t === "GetSceneItemList") return answer({ sceneItems: [{ sceneItemId: 1, sourceName: "Camera", sceneItemEnabled: true }] });
      if (t === "GetInputList") return answer({ inputs: [] });
      if (t === "SetCurrentProgramScene") { if (!obs.scenes.includes(d.sceneName)) return answer({}, false, "No scene"); obs.scene = d.sceneName; return answer({}); }
      if (t === "GetStreamStatus") return answer({ outputActive: obs.live, outputReconnecting: false });
      if (t === "StartStream") { if (obs.live) return answer({}, false, "Streaming is already active."); obs.live = true; return answer({}); }
      if (t === "StopStream") { if (!obs.live) return answer({}, false, "Streaming is not active."); obs.live = false; return answer({}); }
      return answer({}, false, "Not in the fake");
    });
  });
}
const did = (type) => obs.log.filter(([t]) => t === type).length;

function fakeChat() {
  const T = { sockets: [] };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}

// Wednesday Dec 2 2026, 6:00 PM Central = Dec 3 00:00 UTC.
const WED = Date.parse("2026-12-03T00:00:00Z");
async function device(browser, { w, h, mob, ua, chat, asks, start = "/rosin/", seed = {}, obsPass = false }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      const b = JSON.parse(r.request().postData() || "{}"); asks?.push(b);
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Welcome in, friends." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort().catch(() => {}));
  if (chat) await chat.attach(ctx);
  await fakeObs(ctx);
  await ctx.addInitScript(([KEY, extra, obsPass, PASS]) => {
    const real = Date.now.bind(Date); Date.now = () => real() + (Number(localStorage.getItem("test.shift")) || 0);
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0, ...extra };
    if (obsPass) Object.assign(seed, { "obs.on": true, "obs.pass": PASS, "obs.url": "ws://127.0.0.1:4455" });
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed, obsPass, OBS_PASS]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
// Move both pages' clocks to the same moment.
const setNow = (pages, t) => Promise.all(pages.map((p) => p.evaluate((t) => localStorage.setItem("test.shift", String(t - (Date.now() - (Number(localStorage.getItem("test.shift")) || 0)))), t)));
async function openHost(page) {
  await page.evaluate(() => { if (document.getElementById("host").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-host").click(); } });
  await wait(400);
  await page.evaluate(() => document.getElementById("host-sched")?.scrollIntoView({ block: "start" }));
}
const schedText = (page) => page.evaluate(() => document.getElementById("host-sched")?.innerText || "");
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("host-sched"), bad = [];
    if (!m || !m.offsetParent) return { bad: ["no schedule"], hscroll: false };
    for (const b of m.querySelectorAll("button, select, input")) {
      if (!b.offsetParent || b.type === "checkbox") continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.getAttribute("aria-label") || b.tagName) + " off screen");
      if (x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.getAttribute("aria-label") || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `schedule-${name}.png`) }); };
const run = (p) => p.evaluate(() => window.RosinBrain.sched.run());
const soloNow = (p) => p.evaluate(() => window.RosinBrain.solo.settings.now);
const asked = (asks, re) => asks.some((b) => re.test(lastUser(b)));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await gapi("/api/sync", { set: { channel: "stonedsheamus", twitchOn: true }, from: "test" });

    // ---------- the Legion (Windows app, connected to OBS) and the phone ----------
    const chat = fakeChat(), asks = [];
    const leg = await device(browser, { w: 1280, h: 800, ua: WINAPP, chat, asks, obsPass: true });
    const L = leg.page;
    const phone = await device(browser, { w: 360, h: 740, mob: true, ua: PHONE, chat: fakeChat(), asks: [] });
    const P = phone.page;
    ok(await until(() => L.evaluate(() => window.RosinBrain.obs.connected())), "Legion: connected to the fake OBS");
    await setNow([L, P], WED - 3 * 60 * 60 * 1000);   // Wednesday 3 PM

    await openHost(P);
    let t = await schedText(P);
    ok(/Stream schedule/.test(t) && /Off\. Rosin won't start any streams/.test(t), "phone: schedule shows in Host, off to start", t);
    ok(await P.evaluate(() => document.querySelectorAll("#host-sched .sc-row").length === 3), "phone: three times prefilled");
    ok(await P.evaluate(() => [...document.querySelectorAll("#host-sched .sc-row")].map((r) => [r.querySelector("select").value, ...[...r.querySelectorAll("input")].map((i) => i.value)].join(" ")).join("|"))
      === "3 18:00 00:00|6 12:00 18:00|0 10:00 16:00", "phone: Wed 6 PM to midnight, Sat noon to 6 PM, Sun 10 AM to 4 PM");
    ok(await P.evaluate(() => document.querySelector("#host-sched select[aria-label]") !== null && document.querySelectorAll("#host-sched .field select")[0].value === "America/Chicago"), "phone: times are Central");
    await P.click("#host-sched .chk input");
    ok(await until(async () => /Next: today 6 PM to midnight \(in 3 h\)/.test(await schedText(P))), "phone: switched on, says the next one is today 6 PM", await schedText(P));
    ok(await until(() => gapi("/api/sync").then((s) => s.values["sched.on"]?.v === true && Array.isArray(s.values["sched.slots"]?.v))), "the switch and the times go to the laptop");
    ok(await until(() => L.evaluate(() => window.RosinBrain.sched.settings.on)), "the Legion gets the switch");
    await shot(P, "phone");
    // A scene to start on, picked on the Legion (it has OBS's scenes).
    await openHost(L);
    ok(await until(() => L.evaluate(() => [...document.querySelectorAll("#host-sched .field select")[1].options].some((o) => o.value === "Starting Soon"))), "Legion: OBS's scenes are offered to start on");
    await L.evaluate(() => { const s = document.querySelectorAll("#host-sched .field select")[1]; s.value = "Starting Soon"; s.dispatchEvent(new Event("change")); });
    ok(await L.evaluate(() => window.RosinBrain.sched.settings.scene === "Starting Soon"), "Legion: start scene saved");
    await L.evaluate(() => window.RosinBrain.say("hello"));
    ok(await until(() => Promise.resolve(asks.some((b) => /stream schedule \(Central time\): Wednesday 6 PM to midnight; Saturday noon to 6 PM; Sunday 10 AM to 4 PM/.test(b.messages?.[0]?.content || "")))), "Rosin knows the schedule", asks.map((b) => (b.messages?.[0]?.content || "").slice(-300)));

    // ---------- 6:00 PM: start ----------
    await setNow([L, P], WED + 20 * 1000);
    const n0 = asks.length;
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(obs.live && did("StartStream") === 1, "6 PM: OBS started streaming", obs.log.map((x) => x[0]));
    ok(obs.scene === "Starting Soon", "6 PM: switched to the start scene first", obs.scene);
    const r1 = await run(L);
    ok(r1 && r1.mine && r1.key === "2026-12-02 18:00", "6 PM: Rosin marks the stream as its own", r1);
    ok(await soloNow(L), "6 PM: Rosin takes over (you're away)");
    ok(await until(() => L.evaluate(() => window.RosinBrain.solo.hosting())), "6 PM: solo host is on");
    ok(await until(() => Promise.resolve(asked(asks.slice(n0), /scheduled stream just went live/))), "6 PM: Rosin opens the show", asks.slice(n0).map(lastUser));
    ok(!asked(asks.slice(n0), /just stepped away/), "6 PM: no \"he stepped away\" line");
    ok(await until(async () => /On air now: Rosin started this stream/.test(await schedText(P)), 20000), "phone: says it's on air", await schedText(P));
    ok(await until(() => P.evaluate(() => window.RosinBrain.obs.view().status.live === 1), 20000), "phone: sees OBS streaming through the laptop");
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(did("StartStream") === 1, "a second check doesn't start it twice");

    // ---------- 11:57 PM: wrap up; midnight: stop ----------
    const END = WED + 6 * 60 * 60 * 1000;
    await setNow([L, P], END - 2 * 60 * 1000);
    const n1 = asks.length;
    await L.evaluate(() => window.RosinBrain.sched.wrapCheck());
    ok(await until(() => Promise.resolve(asked(asks.slice(n1), /Wrap up the show/))), "11:58 PM: Rosin wraps up on air", asks.slice(n1).map(lastUser));
    ok(asked(asks.slice(n1), /next stream is Saturday at noon/), "the goodbye names the next stream (Saturday at noon)", asks.slice(n1).map(lastUser));
    await until(() => L.evaluate(() => !window.RosinBrain.sched.wrapping()));
    await setNow([L, P], END + 5 * 1000);
    const n2 = asks.length;
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(!obs.live && did("StopStream") === 1, "midnight: OBS stopped streaming");
    ok((await run(L)).stopped > 0, "midnight: marked stopped");
    ok(!(await soloNow(L)), "midnight: solo host ends");
    await wait(3000);
    ok(!asked(asks.slice(n2), /back on the mic/), "midnight: no \"welcome back\" line", asks.slice(n2).map(lastUser));
    await L.evaluate(() => { document.getElementById("solo-card").hidden = true; });

    // ---------- Saturday noon, already live: left alone ----------
    const SAT = Date.parse("2026-12-05T18:00:00Z");
    obs.live = true;
    await setNow([L, P], SAT + 60 * 1000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(did("StartStream") === 1, "already live: nothing started");
    ok((await run(L)).mine === false, "already live: the stream is his", await run(L));
    ok(!(await soloNow(L)), "already live: Rosin doesn't take over");
    await setNow([L, P], SAT + 6 * 60 * 60 * 1000 + 5000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(obs.live && did("StopStream") === 1, "already live: not stopped at the end");
    obs.live = false;

    // ---------- Sunday 10 AM: I'm back, with "Keep going if I'm back" ----------
    const SUN = Date.parse("2026-12-06T16:00:00Z");
    await L.evaluate(() => { const s = document.querySelectorAll("#host-sched .field select")[3]; s.value = "keep"; s.dispatchEvent(new Event("change")); });
    await setNow([L, P], SUN + 10 * 1000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(obs.live && did("StartStream") === 2, "Sunday 10 AM: started");
    ok(await until(() => L.evaluate(() => window.RosinBrain.solo.hosting())), "Sunday: Rosin hosting");
    await L.evaluate(() => document.querySelector(".solo-chip").click());   // I'm back
    ok(await until(async () => !(await soloNow(L))), "I'm back hands the show back");
    await setNow([L, P], SUN + 6 * 60 * 60 * 1000 - 60 * 1000);
    const n3 = asks.length;
    await L.evaluate(() => window.RosinBrain.sched.wrapCheck());
    await wait(1500);
    ok(!asked(asks.slice(n3), /Wrap up the show/), "back + keep going: no goodbye");
    await setNow([L, P], SUN + 6 * 60 * 60 * 1000 + 5000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(obs.live && did("StopStream") === 1, "back + keep going: the stream keeps going");
    obs.live = false;
    await L.evaluate(() => { const s = document.querySelectorAll("#host-sched .field select")[3]; s.value = "stop"; s.dispatchEvent(new Event("change")); });

    // ---------- the next Wednesday: schedule switched off mid-stream leaves it running ----------
    const WED2 = WED + 7 * 24 * 60 * 60 * 1000;
    await setNow([L, P], WED2 + 10 * 1000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(obs.live && did("StartStream") === 3, "next Wednesday: started");
    await L.evaluate(() => document.querySelector("#host-sched .chk input").click());
    ok(await L.evaluate(() => !window.RosinBrain.sched.settings.on), "switched off");
    await setNow([L, P], WED2 + 6 * 60 * 60 * 1000 + 5000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(obs.live && did("StopStream") === 1, "switched off mid-stream: left running");
    obs.live = false;
    await L.evaluate(() => { window.RosinBrain.solo.back(); document.querySelector("#host-sched .chk input").click(); });

    // ---------- Skip the next one ----------
    const SAT2 = SAT + 7 * 24 * 60 * 60 * 1000;
    await setNow([L, P], SAT2 - 60 * 60 * 1000);
    await openHost(P);
    ok(await until(async () => /Skip the next one/.test(await schedText(P))), "phone: Skip the next one shows");
    await P.click("#host-sched >> text=Skip the next one");
    ok(await until(() => L.evaluate(() => window.RosinBrain.sched.settings.skip === "2026-12-12 12:00")), "the skip reaches the Legion");
    ok(await until(async () => /Next: tomorrow 10 AM to 4 PM/.test(await schedText(P))), "phone: the next one is now Sunday", await schedText(P));
    await setNow([L, P], SAT2 + 60 * 1000);
    await L.evaluate(() => window.RosinBrain.sched.check());
    ok(!obs.live && did("StartStream") === 3, "skipped Saturday: nothing started");

    // ---------- an edit on the phone reaches the Legion ----------
    await P.click("#host-sched >> text=Add a time");
    ok(await until(() => L.evaluate(() => window.RosinBrain.sched.settings.slots.length === 4)), "phone: Add a time reaches the Legion");
    await P.evaluate(() => { const r = document.querySelectorAll("#host-sched .sc-row")[3]; const i = r.querySelectorAll("input")[0]; i.value = "19:30"; i.dispatchEvent(new Event("change")); });
    ok(await until(() => L.evaluate(() => window.RosinBrain.sched.settings.slots[3]?.start === "19:30")), "phone: a changed start time reaches the Legion");
    await P.evaluate(() => document.querySelectorAll("#host-sched .sc-del")[3].click());
    ok(await until(() => L.evaluate(() => window.RosinBrain.sched.settings.slots.length === 3)), "phone: Remove reaches the Legion");
    await shot(L, "legion");
    await leg.ctx.close(); await phone.ctx.close();

    // ---------- sizes ----------
    for (const s of [{ name: "phone", w: 360, h: 740, mob: true, ua: PHONE }, { name: "phone 320", w: 320, h: 640, mob: true, ua: PHONE },
      { name: "phone sideways", w: 740, h: 360, mob: true, ua: PHONE }, { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
      { name: "Legion Go 2 short", w: 1280, h: 800, ua: LEGION }, { name: "PC", w: 1366, h: 768 }, { name: "Windows app", w: 1280, h: 800, ua: WINAPP }]) {
      const d = await device(browser, { w: s.w, h: s.h, mob: s.mob, ua: s.ua, seed: { "sched.on": true } });
      await openHost(d.page);
      const f = await fits(d.page);
      ok(!f.bad.length && !f.hscroll, `${s.name}: the schedule fits and is easy to tap`, f);
      await shot(d.page, s.name.replace(/\s+/g, "-"));
      await d.ctx.close();
    }
    // The OBS overlay: no schedule, no menu.
    const o = await device(browser, { w: 1280, h: 720, start: "/rosin/?obs=1" });
    ok(await o.page.evaluate(() => !document.getElementById("host-sched") && !window.RosinBrain?.sched), "OBS overlay: no schedule");
    await o.ctx.close();
  } catch (e) { fail++; console.log("FAIL crashed", e.stack); }
  finally {
    await browser.close();
    gate.kill();
    if (fail) console.log(glog.slice(-3000));
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
