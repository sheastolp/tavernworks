// ⋯ → Watch with the sudoku in OBS: the sudoku runs as an OBS browser source with the stage pass (stage.js), tells the
// real gate on this machine how its board stands, and Rosin plays along from that with nothing shared. Checks the board
// reaches the laptop whole and quickly after a move, Rosin posts one right move through /api/twitch/say (faked), only
// the device that answers chat plays, and the panel fits at phone, Legion Go 2, PC and Windows app sizes.
// Run like test_stage.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_watch_obs.js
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
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.17";
const OBSUA = LEGION + " OBS/31.0.0";
const ROWS = "ABCDEFGHI";
const gate = async (method, path, body) => (await fetch(GATE + path, { method, headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
async function until(f, ms = 6000) { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t > ms) return v; await wait(200); } }
async function toGate(ctx, seen) {
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    seen?.push(u.pathname);
    if (u.pathname === "/api/chat" || u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no model here"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
}
const boardOf = (st) => { const s = String(st?.b1 || "") + String(st?.b2 || ""); return /^[1-9.]{81}$/.test(s) ? s : ""; };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const { pass: P } = await gate("POST", "/api/stage/pass", {});

  // 1. OBS: the sudoku with the pass in its link.
  const obs = await browser.newContext({ viewport: { width: 1920, height: 1080 }, userAgent: OBSUA });
  await toGate(obs);
  const sud = await obs.newPage();
  sud.on("pageerror", (e) => console.log("OBS PAGE ERROR", e.message));
  await sud.goto(SITE + "/sudoku/play/?channel=stonedsheamus#stage=" + P);
  const truth = () => sud.evaluate(() => { const s = JSON.parse(localStorage.getItem("numbersonstream.current")); return { grid: s.grid, solution: s.solution, round: s.round }; });
  const st0 = await until(async () => { const j = await gate("GET", "/api/stage"); return boardOf(j.pages?.sudoku?.status) ? j.pages.sudoku.status : null; }, 15000);
  let t = await truth();
  ok(!!st0 && boardOf(st0) === t.grid.map((v) => v || ".").join(""), "the sudoku in OBS tells the laptop its whole board", st0);
  ok(!!st0 && !JSON.stringify(st0).includes(t.solution.join("")), "the answers stay in the page");
  ok(st0?.round === t.round, "and which puzzle it is", { st: st0?.round, t: t.round });

  // A viewer's right move reaches the laptop within a few seconds, not at the end of the page's 25 s wait.
  await wait(4000);   // past the page's first checks, into its long wait
  const empty = t.grid.findIndex((v) => !v);
  const mv = ROWS[(empty / 9) | 0] + ((empty % 9) + 1) + " " + t.solution[empty];
  const t0 = Date.now();
  await sud.evaluate((text) => new BroadcastChannel("numbersonstream").postMessage({ id: "t" + Date.now(), cmd: "chat", arg: text, name: "viewer", t: Date.now() }), mv);
  ok(await until(async () => (await truth()).grid[empty] === t.solution[empty] || null, 4000), "the sudoku took the viewer's move", mv);
  const fast = await until(async () => { const j = await gate("GET", "/api/stage"); return boardOf(j.pages.sudoku.status)[empty] === String(t.solution[empty]) || null; }, 12000);
  const took = Date.now() - t0;
  ok(fast && took < 8000, `the laptop sees the move in ${Math.round(took / 100) / 10} s`, { took });

  // 2. Rosin at every size: ⋯ → Watch shows the OBS sudoku, and Play along plays a right move.
  const sizes = [
    { name: "phone", w: 360, h: 740, mob: true, ua: PHONE },
    { name: "phone-landscape", w: 740, h: 360, mob: true, ua: PHONE },
    { name: "legion", w: 1280, h: 800, ua: LEGION },
    { name: "pc", w: 1920, h: 1080 },
    { name: "windows-app", w: 1280, h: 800, ua: WINAPP },
  ];
  for (const s of sizes) {
    const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
    await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
    await toGate(ctx);
    const said = [];
    await ctx.route(TAILNET + "/api/twitch/say", async (r) => { said.push(JSON.parse(r.request().postData() || "{}")); await r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": SITE }, body: JSON.stringify({ ok: true, as: "rosin_bot" }) }); });
    await ctx.addInitScript(({ KEY, mob }) => {
      if (mob) { try { Object.defineProperty(MediaDevices.prototype, "getDisplayMedia", { value: undefined, configurable: true }); } catch {} }
      if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
      localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false");
      localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus"));
      localStorage.setItem("rosin.web.channel", JSON.stringify("stonedsheamus")); localStorage.setItem("rosin.web.twitchOn", "true");
    }, { KEY, mob: !!s.mob });
    const pg = await ctx.newPage();
    const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
    await pg.goto(SITE + "/rosin/");
    await pg.evaluate(() => document.getElementById("wake")?.click());
    await pg.waitForTimeout(800);
    await pg.evaluate(() => { const st = RosinBrain.sync.state; RosinBrain.sync.state = () => ({ ...st(), poster: { linked: true, login: "rosin_bot" } }); });
    // Twitch chat is on (the real gate's synced settings start with it off).
    await pg.evaluate(() => { const H = RosinBrain._hooks, ts = H.twitchStatus; H.twitchStatus = () => ({ ...ts(), on: true, channel: "stonedsheamus" }); });
    // OBS's live scene, as the OBS connection reports it. Starts on a scene that isn't the sudoku.
    await pg.evaluate(() => { window.__scene = "Just Chatting"; RosinBrain.obs.view = () => window.__scene === null ? { here: false, live: false, scene: "", scenes: [], sources: [] } : { here: true, live: true, scene: window.__scene, scenes: ["Just Chatting", "Sudoku Time"], sources: [] }; });
    // Another device answers chat: Rosin doesn't play from this one.
    await pg.evaluate(() => { RosinBrain._hooks.answerHere = () => false; });
    await pg.evaluate(() => { const m = document.getElementById("more"); if (m.hidden) document.querySelector('[aria-controls="more"]').click(); });
    await pg.waitForTimeout(200);
    await pg.locator("#btn-watch").click();
    const line = await until(() => pg.evaluate(() => { const t = document.querySelector("#watch .w-obs")?.textContent || ""; return /Sudoku in OBS/.test(t) ? t : null; }), 8000);
    ok(!!line && /Nothing to share/.test(line), `${s.name}: ⋯ → Watch sees the sudoku in OBS`, line || await pg.evaluate(() => document.querySelector("#watch .w-obs")?.textContent));
    const fits = () => pg.evaluate(() => {
      const p = document.getElementById("watch"), pr = p.getBoundingClientRect(), bad = [];
      if (pr.right > innerWidth + 1 || pr.left < -1) bad.push("panel off screen");
      for (const b of p.querySelectorAll("button, select, input[type=text], input[type=checkbox]")) {
        if (!b.offsetParent) continue;
        const r = b.getBoundingClientRect();
        if (r.right > pr.right + 1) bad.push((b.textContent || b.type) + " sticks out");
        if (b.tagName === "BUTTON" && r.height < 44) bad.push(b.textContent + " under 44px");
        if (b.scrollWidth > b.clientWidth + 1 && b.tagName === "BUTTON") bad.push(b.textContent + " text cut");
      }
      return { bad, hscroll: document.documentElement.scrollWidth > innerWidth, open: !p.hidden };
    });
    let f = await fits();
    ok(f.open && !f.bad.length && !f.hscroll, `${s.name}: Watch panel fits`, f);
    if (await pg.evaluate(() => !RosinBrain.watch.settings.play)) await pg.locator("#watch label", { hasText: "Play along in chat" }).click();
    await pg.waitForTimeout(13000);
    const why = await pg.evaluate(() => RosinBrain.watch.state().canPlay);
    ok(said.length === 0 && /Another of your devices/.test(why || ""), `${s.name}: no moves while another device answers chat`, { said, why });
    // This device answers chat, but OBS is on Just Chatting: no answers in chat.
    await pg.evaluate(() => { RosinBrain._hooks.answerHere = () => true; RosinBrain.watch.settings.play = false; RosinBrain.watch.draw(); });
    await pg.locator("#watch label", { hasText: "Play along in chat" }).click();
    ok(await pg.evaluate(() => RosinBrain.watch.settings.play), `${s.name}: Play along is on`);
    await pg.waitForTimeout(12000);
    const off = await pg.evaluate(() => ({ why: RosinBrain.watch.state().canPlay, panel: document.getElementById("watch").textContent, chip: document.querySelector(".watch-chip")?.textContent || "" }));
    ok(said.length === 0 && /Just Chatting/.test(off.why) && /says sudoku/.test(off.panel), `${s.name}: no answers in chat while OBS is on Just Chatting`, { said, off });
    ok(!/Playing along/.test(off.chip), `${s.name}: the chip doesn't say Playing along then`, off.chip);
    await pg.evaluate(() => { window.__scene = null; RosinBrain.watch.draw(); });
    const noObs = await pg.evaluate(() => RosinBrain.watch.state().canPlay);
    ok(/Connect OBS/.test(noObs), `${s.name}: with OBS not connected it can't check the scene, so it waits`, noObs);
    // The sudoku scene goes live: the first move comes soon after.
    await pg.evaluate(() => { window.__scene = "Sudoku Time"; RosinBrain.watch.draw(); });
    await until(async () => said.length || null, 16000);
    t = await truth();
    const moves = said.map((b) => { const m = /^([A-I])([1-9]) ([1-9])$/.exec(b.text || ""); return m ? { i: ROWS.indexOf(m[1]) * 9 + Number(m[2]) - 1, n: Number(m[3]), ch: b.channel } : { bad: b.text }; });
    ok(moves.length === 1, `${s.name}: one move posted from the OBS board`, said);
    ok(moves.length && moves.every((m) => !m.bad && m.ch === "stonedsheamus" && t.solution[m.i] === m.n), `${s.name}: the move is a right one, in the right channel`, { said, sol: moves.map((m) => t.solution[m.i]) });
    ok(await pg.locator(".watch-chip").isVisible() && /Playing along/.test(await pg.locator(".watch-chip").textContent()), `${s.name}: the Playing along chip shows`);
    await pg.waitForTimeout(400);
    f = await fits();
    ok(!f.bad.length && !f.hscroll, `${s.name}: panel still fits while playing`, f);
    if (SHOTS) await pg.locator("#watch").screenshot({ path: `${SHOTS}/watch-obs-${s.name}.png` });
    await pg.evaluate(() => RosinBrain.ask("Rosin, stop playing"));
    await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => !RosinBrain.watch.settings.play), `${s.name}: "Rosin, stop playing" stops it`);
    ok(!errs.length, `${s.name}: no page errors`, errs.join(" | "));
    await ctx.close();
  }

  // 3. The share button never seems to do nothing: while the window list is open it says so.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: WINAPP });
    await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
    await toGate(ctx);
    await ctx.addInitScript((KEY) => {
      localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false");
      MediaDevices.prototype.getDisplayMedia = () => new Promise(() => {});   // a window list that never comes back
    }, KEY);
    const pg = await ctx.newPage();
    await pg.goto(SITE + "/rosin/");
    await pg.evaluate(() => document.getElementById("wake")?.click());
    await pg.waitForTimeout(800);
    await pg.evaluate(() => { const m = document.getElementById("more"); if (m.hidden) document.querySelector('[aria-controls="more"]').click(); });
    await pg.locator("#btn-watch").click();
    await pg.waitForTimeout(500);
    await pg.locator("#watch .w-primary").click();
    await pg.waitForTimeout(500);
    const a = await pg.evaluate(() => ({ btn: document.querySelector("#watch .w-primary").textContent, now: document.querySelector("#watch .w-now").textContent }));
    ok(/Opening the window list/.test(a.btn) && /Opening the window list/.test(a.now), "windows-app: tapping Share says the window list is opening", a);
    await pg.waitForTimeout(13000);
    const b = await pg.evaluate(() => ({ dis: document.querySelector("#watch .w-primary").disabled, now: document.querySelector("#watch .w-now").textContent }));
    ok(!b.dis && /didn't open/.test(b.now) && /OBS/.test(b.now), "windows-app: if it never opens, it says so and points to the OBS sudoku", b);
    if (SHOTS) await pg.locator("#watch").screenshot({ path: `${SHOTS}/watch-obs-share-stuck.png` });
    await ctx.close();
  }

  await obs.close(); await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed", e.stack); process.exit(1); });
