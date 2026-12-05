// ⋯ → Watch in the real Rosin page: share a (pretend) game window showing the real Sudoku on Stream board, check
// Rosin reads it, plays a right move through the laptop's /api/twitch/say, and that the panel fits on phone, Legion Go 2
// and PC. The "window" is a screenshot of the game played into a canvas stream; the laptop is faked by the test.
// Run like test_sync.js (repo root on 127.0.0.1:8099): node test_watch_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const LAUNCH = { args: ["--no-sandbox", "--no-zygote", "--disable-gpu"], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) };

const fs = require("fs");
const OUT = process.env.SHOTS || require("os").tmpdir();
const BASE = "http://127.0.0.1:8099";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
(async () => {
  const browser = await chromium.launch(LAUNCH);
  // 1. The game, as it would be on the shared screen.
  const g = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await g.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const gp = await g.newPage();
  await gp.goto(`${BASE}/sudoku/play/index.html?demo=1&pace=3`);
  await gp.waitForTimeout(6000);
  const stateOf = () => gp.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith(".current")) { const s = JSON.parse(localStorage[k]); if (s && s.grid) return { grid: s.grid, solution: s.solution }; } });
  let truth, board;
  for (let t = 0; t < 10 && !truth; t++) { const a = await stateOf(); const shot = await gp.screenshot(); const b = await stateOf(); if (JSON.stringify(a) === JSON.stringify(b)) { truth = a; board = shot; } }
  ok(!!truth, "game held still for the screenshot");
  fs.writeFileSync(`${OUT}/watch-shared-window.png`, board);
  await g.close();

  const sizes = [
    { name: "phone", w: 360, h: 740, mobile: true },
    { name: "phone-landscape", w: 740, h: 360, mobile: true },
    { name: "legion", w: 1280, h: 800, touch: true },
    { name: "pc", w: 1920, h: 1080 },
  ];
  for (const s of sizes) {
    const ctx = await browser.newContext(s.mobile ? { viewport: { width: s.w, height: s.h }, isMobile: true, hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" }
      : { viewport: { width: s.w, height: s.h }, hasTouch: !!s.touch });
    await ctx.addInitScript(require("./live_init.js"));   // he's live: this is about the stream
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const said = [];
    await ctx.route(/\/api\/twitch\/say$/, async (r) => { said.push(JSON.parse(r.request().postData() || "{}")); await r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, as: "rosin_bot" }) }); });
    await ctx.route(`${BASE}/__test/window.png`, (r) => r.fulfill({ status: 200, contentType: "image/png", body: board }));
    await ctx.addInitScript(({ mobile }) => {
      localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus")); localStorage.setItem("rosin.web.voiceOn", "false");
      localStorage.setItem("rosin.web.channel", JSON.stringify("stonedsheamus")); localStorage.setItem("rosin.web.twitchOn", "true");
      if (mobile) { try { Object.defineProperty(MediaDevices.prototype, "getDisplayMedia", { value: undefined, configurable: true }); } catch {} return; }
      // The window Sheamus picks: the game, drawn into a stream.
      MediaDevices.prototype.getDisplayMedia = async () => {
        const im = new Image(); im.src = "/__test/window.png"; await im.decode();
        const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight;
        const x = c.getContext("2d"); x.drawImage(im, 0, 0);
        setInterval(() => x.drawImage(im, 0, 0), 250);
        const st = c.captureStream(4);
        Object.defineProperty(st.getVideoTracks()[0], "label", { value: "Sudoku on Stream - Tavernworks" });
        return st;
      };
    }, { mobile: !!s.mobile });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.goto(`${BASE}/rosin/`);
    await page.evaluate(() => document.getElementById("wake")?.click());
    await page.waitForTimeout(500);
    // Rosin's chat account is linked (the laptop would say so).
    await page.evaluate(() => { const st = RosinBrain.sync.state; RosinBrain.sync.state = () => ({ ...st(), poster: { linked: true, login: "rosin_bot" } }); });
    // OBS is on the sudoku scene (Rosin only plays then).
    await page.evaluate(() => { RosinBrain.obs.view = () => ({ here: true, live: true, scene: "Sudoku", scenes: ["Sudoku"], sources: [] }); });
    await page.evaluate(() => { const m = document.getElementById("more"); if (m.hidden) document.querySelector('[aria-controls="more"]').click(); });
    await page.waitForTimeout(200);
    ok(await page.locator("#btn-watch").isVisible(), `${s.name}: ⋯ has a Watch button`);
    await page.locator("#btn-watch").click();
    await page.waitForTimeout(300);
    const fits = () => page.evaluate(() => {
      const p = document.getElementById("watch"), pr = p.getBoundingClientRect(), bad = [];
      if (pr.right > innerWidth + 1 || pr.left < -1) bad.push("panel off screen");
      if (pr.bottom > innerHeight + 1) bad.push("panel below the screen");
      for (const b of p.querySelectorAll("button, select, input[type=text], input[type=checkbox]")) {
        if (!b.offsetParent) continue;
        const r = b.getBoundingClientRect();
        if (r.right > pr.right + 1) bad.push((b.textContent || b.type) + " sticks out");
        if (b.tagName === "BUTTON" && r.height < 44) bad.push(b.textContent + " under 44px");
        if (b.scrollWidth > b.clientWidth + 1 && b.tagName === "BUTTON") bad.push(b.textContent + " text cut");
      }
      const c = p.querySelector("canvas"); if (c && c.offsetParent && c.getBoundingClientRect().right > pr.right + 1) bad.push("preview sticks out");
      return { bad, hscroll: document.documentElement.scrollWidth > innerWidth, open: !p.hidden };
    });
    let f = await fits();
    ok(f.open && !f.bad.length && !f.hscroll, `${s.name}: Watch panel fits`, JSON.stringify(f));
    await page.locator("#watch").screenshot({ path: `${OUT}/watch-${s.name}-closed.png` });
    if (s.mobile) {
      const t = await page.evaluate(() => ({ dis: document.querySelector("#watch .w-primary").disabled, now: document.querySelector("#watch .w-now").textContent }));
      ok(t.dis && /can't share a window/.test(t.now), `${s.name}: says sharing needs the Windows app or a PC browser`, JSON.stringify(t));
      ok(!errs.length, `${s.name}: no page errors`, errs.join(" | "));
      await ctx.close(); continue;
    }
    await page.locator("#watch .w-primary").click();
    await page.waitForFunction(() => RosinBrain.watch.state().board, null, { timeout: 15000 }).catch(() => {});
    const st = await page.evaluate(() => RosinBrain.watch.state());
    const wrong = st.board ? st.board.filter((v, i) => !st.unsure.includes(i) && v !== (truth.grid[i] || 0)).length : -1;
    ok(st.sharing && st.board && wrong === 0, `${s.name}: Rosin reads the shared board right (${st.board ? st.board.filter(Boolean).length : 0} numbers)`, JSON.stringify({ wrong, rect: st.rect }));
    ok(await page.locator(".watch-chip").isVisible(), `${s.name}: the Watching chip shows`);
    await page.waitForTimeout(400);
    f = await fits();
    ok(!f.bad.length && !f.hscroll, `${s.name}: panel still fits while sharing`, JSON.stringify(f));
    await page.locator("#watch").screenshot({ path: `${OUT}/watch-${s.name}-sharing.png` });
    // Play along: the first move comes about 8 s after ticking the box.
    await page.locator("#watch label", { hasText: "Play along in chat" }).click();
    await page.waitForTimeout(12000);
    const ROWS = "ABCDEFGHI";
    const moves = said.map((b) => { const m = /^([A-I])([1-9]) ([1-9])$/.exec(b.text || ""); return m ? { i: ROWS.indexOf(m[1]) * 9 + Number(m[2]) - 1, n: Number(m[3]), ch: b.channel } : { bad: b.text }; });
    ok(moves.length === 1, `${s.name}: one move posted after ticking Play along`, JSON.stringify(said));
    ok(moves.every((m) => !m.bad && m.ch === "stonedsheamus" && !truth.grid[m.i] && truth.solution[m.i] === m.n), `${s.name}: the move is a right one, in the right channel`, JSON.stringify({ said, sol: moves.map((m) => truth.solution[m.i]) }));
    await page.waitForTimeout(500);
    await page.locator("#watch").screenshot({ path: `${OUT}/watch-${s.name}-playing.png` });
    // "Rosin, stop playing" stops it.
    await page.evaluate(() => RosinBrain.ask("Rosin, stop playing"));
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => !RosinBrain.watch.settings.play), `${s.name}: "Rosin, stop playing" stops it`);
    if (s.name === "pc") {
      // Drag over the board in the preview: the box snaps to the board.
      const c = await page.locator("#watch canvas").boundingBox();
      const r0 = st.rect;
      const kk = c.width / 1600;   // preview px per frame px (frames are 1600 wide)
      await page.mouse.move(c.x + (r0.x - 15) * kk, c.y + (r0.y - 15) * kk); await page.mouse.down();
      await page.mouse.move(c.x + (r0.x + r0.w + 10) * kk, c.y + (r0.y + r0.h + 10) * kk, { steps: 5 }); await page.mouse.up();
      await page.waitForTimeout(3500);
      const st2 = await page.evaluate(() => RosinBrain.watch.state());
      ok(st2.rect && Math.abs(st2.rect.x - r0.x) < 6 && Math.abs(st2.rect.w - r0.w) < 8 && st2.board, "pc: dragging over the board snaps the box to it", JSON.stringify({ r0, r: st2.rect }));
    }
    await page.locator("#watch .w-primary").click();
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => !RosinBrain.watch.state().sharing) && !(await page.locator(".watch-chip").isVisible()), `${s.name}: Stop sharing ends it`);
    ok(!errs.length, `${s.name}: no page errors`, errs.join(" | "));
    await ctx.close();
  }
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
