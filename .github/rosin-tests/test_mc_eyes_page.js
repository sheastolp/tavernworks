// Rosin's eyes: the 3D view of Rosin's Bedrock world from where Rosin stands (local-ai/gate/minecraft/bedrock-eyes.mjs,
// the page script eyes.js built from minecraft/eyes/eyes-src.js). Sheamus, Dec 7: "I want close to a real game view",
// then "Build it". It runs the real player in the practice Bedrock world and opens the view behind the stage pass, and
// checks that:
//  - the world is drawn with the game's own textures around Rosin, with the sky, the hotbar, hearts and food, a crosshair
//    and Rosin's hand, at phone (both ways), Legion Go 2 and PC sizes, with no page errors
//  - Rosin's hotbar fills as it chops wood, and the hand swings while it does
//  - a cow that turns up nearby is drawn; night turns the sky dark and brings out the stars
//  - the behind-Rosin camera (third) shows Rosin's own body and no crosshair; the map is still at map/
//  - the feed is refused without the right pass
// Screenshots go to $SHOTS. Needs what test_mcplay_bedrock_gate.js needs, plus playwright.
// Run: BEDROCK_WORLD=/tmp/bwsrv SHOTS=/tmp/shots node test_mc_eyes_page.js
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18987, MC = 19143, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
const WORLD = process.env.BEDROCK_WORLD || "/tmp/bwsrv", SHOTS = process.env.SHOTS;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mceyes-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
let world = null, gate = null, log = "", browser = null;
const seen = [];
process.on("exit", () => { for (const p of [gate, world]) try { p && p.kill("SIGKILL"); } catch {} });

function startWorld() {
  world = spawn(WORLD, ["127.0.0.1:" + MC], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  world.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { seen.push(JSON.parse(l)); } catch {} } });
  world.stderr.on("data", (d) => { log += "[world] " + d; });
}
const tell = (cmd) => world.stdin.write(cmd + "\n");
const H = { "Content-Type": "application/json", "X-Gate-Key": KEY };
const post = async (p, body) => (await fetch(G + p, { method: "POST", headers: H, body: JSON.stringify(body) })).json().catch(() => ({}));
const get = async (p) => (await fetch(G + p, { headers: H })).json().catch(() => ({}));
async function until(fn, ms = 30000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(400); } return null; }
const inWorld = (pred, ms) => until(async () => seen.find(pred), ms);

async function startGate(view, name = "RosinEyes") {
  gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env,
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    GATE_MC_VIEW_PORT: "18988" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(G + "/health")).ok) break; } catch {} await wait(250); }
  await post("/api/mcplay/settings", { host: "127.0.0.1:" + MC, name, auto: false, view, on: true });
  return until(async () => { const s = await get("/api/sync"); return s.mcplay?.up && s.mcplay?.view && s.mcplay; }, 240000);
}
async function stopGate() {
  await post("/api/mcplay/settings", { on: false });
  await wait(1500);
  try { gate.kill("SIGKILL"); } catch {}
  await wait(1000);
}

// The view as OBS, a phone and the Legion Go 2 would open it. WebGL runs in software here.
async function open(url, w, h, mobile) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: !!mobile, hasTouch: !!mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|404/.test(m.text())) errors.push(m.text()); if (process.env.EYES_DEBUG) console.log("[page]", m.text()); });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return { ctx, page, errors };
}
const drawn = (page) => page.evaluate(() => { const v = window.rosinEyes?.viewer; return v ? Object.values(v.world.sectionMeshs || {}).filter((m) => m.geometry?.attributes?.position?.count > 0).length : 0; });
async function shot(page, name) {
  if (!SHOTS) return null;
  fs.mkdirSync(SHOTS, { recursive: true });
  const f = path.join(SHOTS, `mc-eyes-${name}.png`);
  await page.screenshot({ path: f });
  // a small copy in the log too, for reading the run without its artifacts (EYES_DEBUG)
  if (process.env.EYES_DEBUG) {
    const vp = page.viewportSize(), k = Math.min(1, 640 / vp.width);
    const small = await page.screenshot({ type: "jpeg", quality: 45, scale: "css", clip: { x: 0, y: 0, width: vp.width, height: vp.height } });
    console.log(`SHOT ${name} ${small.toString("base64")} END`);
    void k;
  }
  return fs.statSync(f).size;
}

(async () => {
  try {
    startWorld();
    ok(await inWorld((e) => e.ev === "ready", 30000), "the practice world is up");
    const up = await startGate("first");
    ok(up, "Rosin joins the practice world with its eyes on", up || log.slice(-2500));
    const pass_ = (await post("/api/stage/pass", {})).pass;
    const url = `${G}/mc/view/${pass_}/`;

    let r = await fetch(url);
    const html = await r.text();
    ok(r.status === 200 && /eyes\.js/.test(html) && /data-mode="first"/.test(html), "the 3D view's page comes through behind the pass", html.slice(0, 200));
    r = await fetch(url + "map/");
    ok(r.status === 200 && /map\.json/.test(await r.text()), "the map is still there, at map/");
    ok((await fetch(`${G}/mc/view/wrong-pass-1234567/`)).status === 401, "the view with a wrong pass is refused");
    ok((await fetch(`${G}/mc/view/wrong-pass-1234567/socket.io/?EIO=4&transport=polling`)).status === 401, "its live feed with a wrong pass is refused");
    r = await fetch(url + "textures/1.21.4/gui/sprites/hud/hotbar.png");
    ok(r.status === 200 && /png/.test(r.headers.get("content-type")), "the game's own pictures come through");
    ok((await fetch(url + "eyes.js/../../server.mjs")).status !== 200, "nothing outside the view's files is served");
    r = await fetch(url + "worker.js", { headers: { "accept-encoding": "gzip" } });
    const wbytes = (await r.arrayBuffer()).byteLength;
    ok(r.status === 200 && wbytes > 10e6, "the renderer's helper comes through (sent gzipped, about 3 MB instead of 63)", { status: r.status, enc: r.headers.get("content-encoding"), wbytes });

    const hud = await get("/api/mcplay/hud");
    ok(hud.gameHud === true, "the OBS overlay knows the view draws its own hearts and food, so it doesn't show them twice", hud);

    browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
    // OBS's Browser Source and the PC first, where most of the checks happen
    const pc = await open(url, 1920, 1080);
    const ready = await until(() => pc.page.evaluate(() => window.rosinEyes?.S.ready), 60000);
    ok(ready, "the view gets Rosin's world", { errors: pc.errors.slice(0, 5), body: await pc.page.evaluate(() => document.body.innerText.slice(0, 200)) });
    if (!ready) { await shot(pc.page, "pc-not-ready"); throw new Error("the view never got going"); }
    ok(await until(async () => (await drawn(pc.page)) > 20, 60000), "the blocks around Rosin are drawn (not just empty sections)", await drawn(pc.page));
    const st = await pc.page.evaluate(() => {
      const q = (s) => document.querySelectorAll(s).length;
      const cross = document.getElementById("cross").getBoundingClientRect();
      const hud = document.getElementById("hud").getBoundingClientRect();
      return { hotbar: q('#hud img[src$="hotbar.png"]'), hearts: q('#hud img[src*="heart/container"]'), food: q('#hud img[src*="food_empty"]'),
        cross: [cross.width, cross.left + cross.width / 2, cross.top + cross.height / 2], hud: [hud.left, hud.right, hud.bottom], w: innerWidth, h: innerHeight,
        wait: getComputedStyle(document.getElementById("wait")).display, hand: window.rosinEyes.S.ready };
    });
    ok(st.hotbar === 1 && st.hearts === 10 && st.food === 10, "the hotbar, ten hearts and ten food are on screen", st);
    ok(Math.abs(st.cross[1] - st.w / 2) < 2 && Math.abs(st.cross[2] - st.h / 2) < 2 && st.cross[0] >= 30, "the crosshair sits in the middle, at the game's size", st.cross);
    ok(st.hud[0] > 0 && st.hud[1] < st.w && Math.abs(st.hud[2] - st.h) < 2 && st.wait === "none", "the hotbar is centred along the bottom and the waiting line is gone", st);
    await wait(2500);
    const s1 = await shot(pc.page, "pc-day");
    ok(!SHOTS || s1 > 40000, "the PC picture is a real scene, not one flat colour", s1);

    // Rosin chops wood: the hotbar fills and the hand swings
    await post("/api/mcplay/do", { what: "wood" });
    const swung = await until(() => pc.page.evaluate(() => window.rosinEyes.S.swing > 0), 60000);
    ok(swung, "Rosin's hand swings as it chops");
    const filled = await until(() => pc.page.evaluate(() => [...document.querySelectorAll("#hud img")].some((i) => /oak_log|_log\.png/.test(i.src))), 60000);
    ok(filled, "the log Rosin chopped shows in its hotbar");
    await shot(pc.page, "pc-chopping");

    tell("mob cow 3 0");
    const cow = await until(() => pc.page.evaluate(() => [...window.rosinEyes.ents.values()].some((m) => m && !m.userData.item && !m.isSprite)), 20000);
    ok(cow, "a cow that turns up nearby is drawn");
    await post("/api/mcplay/do", { what: "stay" });
    await wait(1500);
    await shot(pc.page, "pc-cow");

    tell("night");
    const dark = await until(() => pc.page.evaluate(() => window.rosinEyes.S.env.time >= 13000 && window.rosinEyes.S.light < 0.3), 20000);
    ok(dark, "night turns the sky dark");
    await wait(1200);
    await shot(pc.page, "pc-night");
    tell("day");
    await until(() => pc.page.evaluate(() => window.rosinEyes.S.light > 0.9), 20000);
    ok(pc.errors.length === 0, "no errors in the page", pc.errors.slice(0, 5));

    // the other sizes: phone both ways, Legion Go 2 (1920x1200 and stood up), the stream's Browser Source at 720p
    for (const [name, w, h, mobile] of [["phone", 390, 844, true], ["phone-sideways", 844, 390, true], ["legion-go-2", 1920, 1200, true], ["legion-go-2-tall", 1200, 1920, true], ["obs-720p", 1280, 720, false]]) {
      const v = await open(url, w, h, mobile);
      const got = await until(async () => (await drawn(v.page)) > 10, 60000);
      const placed = await until(() => v.page.evaluate(() => !!window.rosinEyes.S.placed), 10000);
      const fit = await v.page.evaluate(() => {
        const b = document.getElementById("hud").getBoundingClientRect(), c = document.querySelector("canvas").getBoundingClientRect();
        return { left: b.left, right: b.right, bottom: b.bottom, cw: c.width, ch: c.height, scroll: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight };
      });
      await wait(1500);
      await shot(v.page, name);
      ok(got && placed && fit.left >= 0 && fit.right <= w + 0.5 && Math.abs(fit.bottom - h) < 2 && fit.cw === w && fit.ch === h && !fit.scroll && v.errors.length === 0,
        `${name}: the world fills the screen and the hotbar fits, with nothing to scroll`, { got, placed, fit, errors: v.errors.slice(0, 3) });
      await v.ctx.close();
    }
    await pc.ctx.close();

    // behind Rosin
    await stopGate();
    const up3 = await startGate("third", "RosinEyes3");   // a new name: the world can hold on to the last one for a while
    ok(up3, "Rosin joins again with the behind-Rosin camera");
    const p3 = (await post("/api/stage/pass", {})).pass;
    const third = await open(`${G}/mc/view/${p3}/`, 1280, 720);
    ok(await until(async () => (await drawn(third.page)) > 10, 60000), "the behind-Rosin view draws the world");
    const t = await third.page.evaluate(() => ({ cross: getComputedStyle(document.getElementById("cross")).display, mode: document.body.dataset.mode }));
    ok(t.mode === "third" && t.cross === "none", "it shows Rosin's own body and no crosshair", t);
    await wait(1500);
    await shot(third.page, "third-person");
    ok(third.errors.length === 0, "no errors in the behind-Rosin page", third.errors.slice(0, 5));
    await third.ctx.close();

    // and the map setting still gives the map
    await stopGate();
    const upm = await startGate("map", "RosinEyesMap");
    const pm = (await post("/api/stage/pass", {})).pass;
    r = await fetch(`${G}/mc/view/${pm}/`);
    ok(upm && /map\.json/.test(await r.text()), "picking the map gives the map");
    ok((await get("/api/mcplay/hud")).gameHud === false, "and the overlay shows its own hearts and food again");
  } catch (e) { fail++; console.log("FAIL", e.stack || e.message); }
  if (fail) console.log(log.slice(-4000));
  console.log(`${pass} passed, ${fail} failed`);
  try { browser && (await browser.close()); } catch {}
  for (const p of [gate, world]) try { p && p.kill("SIGKILL"); } catch {}
  process.exit(fail ? 1 : 0);
})();
