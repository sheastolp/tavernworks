// Rosin joins Marbles on Stream races (rosin/rosin-marbles.js), against the real gate on this machine. Twitch chat is
// faked by sending the page's own "rosin-twitch" events; /api/twitch/say is faked so nothing reaches Twitch. Checks:
//   - The gate: /health says it knows races; a "marbles" join only ever types !play.
//   - With Marbles up (the game he's playing), a viewer's !play makes Rosin type !play once, from its account, with the
//     join flag. More !play in the same race does nothing; Rosin's own !play is never a sign; a bot's "type !play" is.
//   - Nothing is typed with Marbles not up, with joining off, or while another device answers chat.
//   - "Rosin, join the race" joins at once (once), "stop joining races" and "join races" switch it.
//   - An older gate (no races in /health) never gets !play: the page says the gate needs its update.
//   - ⋯ → Watch → Races fits at phone, phone landscape, Legion Go 2, PC and Windows app sizes.
// Run like test_stage.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_marbles.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.4.0";
const gate = async (method, path, body) => { const r = await fetch(GATE + path, { method, headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
async function until(f, ms = 6000) { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t > ms) return v; await wait(200); } }

async function toGate(ctx, said, opts) {
  const cors = { "Access-Control-Allow-Origin": SITE };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/api/twitch/say") { said.push(JSON.parse(r.request().postData() || "{}")); return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ ok: true, as: "rosin_bot" }) }).catch(() => {}); }
    if (u.pathname === "/api/chat") return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: cors,
      body: JSON.stringify({ message: { role: "assistant", content: "[happy] Sure." }, done: false }) + "\n" + JSON.stringify({ message: { role: "assistant", content: "" }, done: true, done_reason: "stop" }) + "\n" }).catch(() => {});
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: cors, body: '{"error":"no model here"}' }).catch(() => {});
    if (u.pathname === "/health" && opts.oldGate) {
      const j = await (await fetch(GATE + "/health", { headers: { "x-gate-key": KEY } })).json();
      delete j.races;
      return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(j) }).catch(() => {});
    }
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort().catch(() => {}));
}
const fits = (page, id) => page.evaluate((id) => {
  const m = document.getElementById(id), r = m.getBoundingClientRect(), bad = [];
  if (r.right > innerWidth + 1 || r.left < -1) bad.push("panel off screen");
  for (const b of m.querySelectorAll("button, select, input")) {
    if (!b.offsetParent || b.type === "checkbox") continue;
    const x = b.getBoundingClientRect();
    if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
    if (x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    if (b.tagName === "BUTTON" && b.scrollWidth > b.clientWidth + 1) bad.push(b.textContent + " text cut");
  }
  return { bad, hscroll: document.documentElement.scrollWidth > innerWidth, open: !m.hidden, h: Math.round(r.height) };
}, id);
async function rosin(browser, s, { said, oldGate = false, marbles = true, here = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
  await ctx.addInitScript(require("./live_init.js"));
  await toGate(ctx, said, { oldGate });
  await ctx.addInitScript((KEY) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false");
    localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus"));
    localStorage.setItem("rosin.web.channel", JSON.stringify("stonedsheamus")); localStorage.setItem("rosin.web.twitchOn", "true");
  }, KEY);
  const pg = await ctx.newPage();
  const errs = []; pg.on("pageerror", (e) => { errs.push(e.message); console.log("PAGE ERROR", s.name, e.message); });
  await pg.goto(SITE + "/rosin/");
  await pg.evaluate(() => document.getElementById("wake")?.click());
  await pg.waitForTimeout(800);
  await pg.evaluate(([marbles, here]) => {
    const H = RosinBrain._hooks, ts = H.twitchStatus, st = RosinBrain.sync.state;
    H.twitchStatus = () => ({ ...ts(), on: true, channel: "stonedsheamus" });
    RosinBrain.sync.state = () => ({ ...st(), poster: { linked: true, login: "rosin_bot" } });
    H.extraBots.add("rosin_bot");
    H.answerHere = () => window.__here;
    window.__here = here;
    window.__marbles = marbles;
    RosinBrain.game.state = () => (window.__marbles ? { on: true, name: "Marbles on Stream", source: "app" } : { on: true, name: "Dying Light", source: "app" });
    // Time can be moved on for the page (a quiet spell between races) without waiting.
    const real = Date.now; window.__shift = 0; Date.now = () => real() + window.__shift;
    RosinBrain.marbles._delay(() => 300);   // a viewer's few seconds, cut short for the test
    window.__chat = (login, text, bot = false) => window.dispatchEvent(new CustomEvent("rosin-twitch", { detail: { kind: "chat", id: "m" + Math.random(), login, user: login, text, tags: {}, badges: [], bot, flagged: false, quiet: false } }));
  }, [marbles, here]);
  return { ctx, pg, errs };
}
const openTray = (pg, id, btn) => pg.evaluate(([id, btn]) => { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); if (document.getElementById(id).hidden) document.getElementById(btn).click(); }, [id, btn]);
const st = (pg) => pg.evaluate(() => RosinBrain.marbles.state());
const later = (pg, secs) => pg.evaluate((s) => { window.__shift += s * 1000; }, secs);

(async () => {
  // 1. The gate.
  const h = await gate("GET", "/health");
  ok(h.races === true, "the gate's health says it knows races", h);
  const bad = await gate("POST", "/api/twitch/say", { channel: "stonedsheamus", text: "hello there", join: "marbles" });
  ok(bad.status === 400 && /only types !play/.test(bad.error || ""), "a marbles join only ever types !play", bad);
  const good = await gate("POST", "/api/twitch/say", { channel: "stonedsheamus", text: "!play", join: "marbles" });
  ok(good.status !== 400 || !/only types/.test(good.error || ""), "!play gets past the join check (then needs Rosin's Twitch link)", good);

  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });

  // 2. The Legion answers chat, with Marbles not up yet.
  const said = [];
  const leg = await rosin(browser, { name: "legion-go-2", w: 1280, h: 800, ua: LEGION }, { said, marbles: false });
  ok(await leg.pg.evaluate(() => !!document.getElementById("btn-marbles") && !!document.getElementById("btn-marbles").closest("#links-watch")), "Races sits above ⋯ → Watch");
  ok((await st(leg.pg)).on === true, "joining races is on to start with");
  await leg.pg.evaluate(() => window.__chat("viewer_one", "!play"));
  await wait(2500);
  ok(said.length === 0, "Marbles not up: a !play in chat doesn't make Rosin join", said);
  ok(/Rosin joins once it knows Marbles/.test((await st(leg.pg)).canJoin), "and the panel says why", await st(leg.pg));

  // 3. Marbles up: a viewer's !play opens a race and Rosin joins once.
  await leg.pg.evaluate(() => { window.__marbles = true; });
  await later(leg.pg, 120);
  await leg.pg.evaluate(() => window.__chat("viewer_one", "!play"));
  await until(async () => said.length || null, 6000);
  ok(said.length === 1 && said[0].text === "!play" && said[0].join === "marbles" && said[0].channel === "stonedsheamus", "a viewer's !play: Rosin types !play once from its account", said);
  ok((await st(leg.pg)).joined === true, "Rosin knows it's in this race");
  await leg.pg.evaluate(() => { window.__chat("viewer_two", "!play"); window.__chat("viewer_three", "!PLAY"); window.__chat("stonedsheamus", "!play"); });
  await wait(2500);
  ok(said.length === 1, "more !play in the same race: no second join", said);

  // 4. Rosin's own !play is never a sign; a bot saying "type !play" for a race is.
  await later(leg.pg, 120);
  await leg.pg.evaluate(() => window.__chat("rosin_bot", "!play"));
  await wait(2500);
  ok(said.length === 1, "Rosin's own !play doesn't open a race", said);
  await leg.pg.evaluate(() => window.__chat("streamelements", "The marble race is open! Type !play to join", true));
  await until(async () => said.length > 1 || null, 6000);
  ok(said.length === 2 && said[1].text === "!play", "a bot's \"type !play\" for the next race: Rosin joins that one", said);
  await leg.pg.evaluate(() => window.__chat("pokemoncommunitygame", "!play pokeball", true));

  // 5. Another device answers chat, or joining is off: nothing.
  await later(leg.pg, 120);
  await leg.pg.evaluate(() => { window.__here = false; window.__chat("viewer_one", "!play"); });
  await wait(2500);
  ok(said.length === 2 && /Another of your devices/.test((await st(leg.pg)).canJoin), "another device answers chat: this one doesn't join", { said, s: await st(leg.pg) });
  await later(leg.pg, 120);
  await leg.pg.evaluate(() => { window.__here = true; RosinBrain.marbles.setOn(false); window.__chat("viewer_one", "!play"); });
  await wait(2500);
  ok(said.length === 2, "joining off: no join", said);

  // 6. His own words.
  await leg.pg.evaluate(() => RosinBrain.ask("Rosin, join races"));
  await leg.pg.waitForTimeout(400);
  ok((await st(leg.pg)).on === true, "\"join races\" turns joining on");
  await later(leg.pg, 120);
  await leg.pg.evaluate(() => RosinBrain.ask("Rosin, join the race"));
  await until(async () => said.length > 2 || null, 8000);
  ok(said.length === 3 && said[2].text === "!play", "\"join the race\" joins at once", said);
  await leg.pg.evaluate(() => RosinBrain.ask("hop in the marbles race"));
  await leg.pg.waitForTimeout(1500);
  ok(said.length === 3, "asked again in the same race: already in, no second !play", said);
  await leg.pg.evaluate(() => RosinBrain.ask("Rosin, stop joining races"));
  await leg.pg.waitForTimeout(400);
  ok((await st(leg.pg)).on === false, "\"stop joining races\" turns it off");
  await leg.pg.evaluate(() => RosinBrain.marbles.setOn(true));

  // 7. The panel, at the Legion's size.
  await openTray(leg.pg, "marbles", "btn-marbles");
  await leg.pg.waitForTimeout(400);
  const fl = await fits(leg.pg, "marbles");
  ok(fl.open && !fl.bad.length && !fl.hscroll, "legion-go-2: ⋯ → Watch → Races fits", fl);
  ok(await leg.pg.evaluate(() => document.querySelectorAll("#marbles .mb-log p").length >= 3), "the panel lists the races and joins");
  if (SHOTS) await leg.pg.screenshot({ path: `${SHOTS}/marbles-legion-go-2.png` });
  ok(!leg.errs.length, "legion: no page errors", leg.errs.join(" | "));
  await leg.ctx.close();

  // 8. An older gate never gets !play.
  {
    const s2 = [];
    const d = await rosin(browser, { name: "old-gate", w: 1280, h: 800, ua: LEGION }, { said: s2, oldGate: true });
    await d.pg.evaluate(() => window.__chat("viewer_one", "!play"));
    await wait(3000);
    ok(s2.length === 0 && /gate needs its update/.test((await st(d.pg)).canJoin), "an older gate: nothing typed, and the page says to update the gate", { s2, s: await st(d.pg) });
    await d.ctx.close();
  }

  // 9. Every other size: the panel fits; the phone joins when it's the one answering chat.
  const sizes = [
    { name: "phone", w: 360, h: 740, mob: true, ua: PHONE },
    { name: "phone-landscape", w: 740, h: 360, mob: true, ua: PHONE },
    { name: "pc", w: 1920, h: 1080 },
    { name: "windows-app", w: 1280, h: 800, ua: WINAPP },
  ];
  for (const s of sizes) {
    const sd = [];
    const d = await rosin(browser, s, { said: sd });
    if (s.name === "phone") {
      await d.pg.evaluate(() => window.__chat("viewer_one", "!play"));
      await until(async () => sd.length || null, 6000);
      ok(sd.length === 1 && sd[0].text === "!play", "phone: joins the race when it answers chat", sd);
    }
    await openTray(d.pg, "marbles", "btn-marbles");
    await d.pg.waitForTimeout(400);
    const f = await fits(d.pg, "marbles");
    ok(f.open && !f.bad.length && !f.hscroll, `${s.name}: ⋯ → Watch → Races fits`, f);
    if (SHOTS) await d.pg.screenshot({ path: `${SHOTS}/marbles-${s.name}.png` });
    ok(!d.errs.length, `${s.name}: no page errors`, d.errs.join(" | "));
    await d.ctx.close();
  }
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed", e.stack); process.exit(1); });
