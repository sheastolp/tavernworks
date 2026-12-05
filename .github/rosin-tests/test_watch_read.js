// Reads the real Sudoku on Stream board from screenshots with rosin-watch-read.js, the way Rosin plays:
// two reads ~1.3 s apart must agree before the board counts, then every cell and every move Rosin would make is
// checked against the game's own state. Run like test_sync.js (repo root on 127.0.0.1:8099): node test_watch_read.js [samples] [case]
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const LAUNCH = { args: ["--no-sandbox", "--no-zygote", "--disable-gpu"], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) };
const fs = require("fs");
const BASE = "http://127.0.0.1:8099";
const OUT = process.env.SHOTS || require("os").tmpdir();
const SAMPLES = Number(process.argv[2] || 4);
const only = process.argv[3];
const cases = [
  { name: "pc-1080", w: 1920, h: 1080, q: "demo=1&pace=2" },
  { name: "busy-chat", w: 1920, h: 1080, q: "demo=1&pace=0.3" },
  { name: "tavernworks-theme", w: 1920, h: 1080, q: "demo=1&pace=2", theme: "tavernworks" },
  { name: "legion-800", w: 1280, h: 800, q: "demo=1&pace=2" },
  { name: "720p", w: 1280, h: 720, q: "demo=1&pace=2" },
  { name: "no-window", w: 1920, h: 1080, q: "demo=1&pace=2&window=0" },
  { name: "diagonal", w: 1920, h: 1080, q: "demo=1&pace=2&variant=diagonal" },
  { name: "windoku", w: 1920, h: 1080, q: "demo=1&pace=2&variant=windoku" },
  { name: "centerdot", w: 1920, h: 1080, q: "demo=1&pace=2&variant=centerdot" },
  { name: "asterisk", w: 1920, h: 1080, q: "demo=1&pace=2&variant=asterisk" },
  { name: "guildscribe-frame", w: 1920, h: 1080, q: "demo=1&pace=2&frame=1" },
  { name: "small-in-stream-layout", w: 1920, h: 1080, q: "demo=1&pace=2", frame: true },
].filter((c) => !only || c.name === only);

(async () => {
const browser = await chromium.launch(LAUNCH);
let allOk = true;
const tally = { reads: 0, settled: 0, misread: 0, moves: 0, bad: 0 };
for (const c of cases) {
  const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await ctx.newPage();
  if (c.theme) await page.addInitScript((t) => localStorage.setItem("numbersonstream.theme", t), c.theme);
  await page.goto(`${BASE}/sudoku/play/index.html?${c.q}`);
  await page.waitForTimeout(2500);
  const stateOf = () => page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith(".current")) { try { const s = JSON.parse(localStorage[k]); if (s && s.grid) return { grid: s.grid, solution: s.solution }; } catch {} } return null; });
  const shoot = async () => { for (let t = 0; t < 10; t++) { const a = await stateOf(); const shot = await page.screenshot(); const b = await stateOf(); if (a && JSON.stringify(a) === JSON.stringify(b)) return { shot, truth: a }; } return null; };
  // The reader runs in its own page, like Rosin's (the game's scripts can't help it).
  const rp = await ctx.newPage();
  await rp.goto(`${BASE}/rosin/blank-test.html`).catch(() => {});
  await rp.addScriptTag({ url: `${BASE}/rosin/rosin-watch-read.js` });
  await rp.evaluate(() => window.RosinSudokuReader.loadFonts("/sudoku/play/css/fonts/"));
  const read = (shot) => rp.evaluate(async ({ b64, frame }) => {
    const bmp = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
    const W = bmp.width, H = bmp.height, cv = new OffscreenCanvas(W, H), x = cv.getContext("2d");
    if (frame) { // a stream layout: the game shrunk into a corner, a chat column beside it
      x.fillStyle = "#1b1030"; x.fillRect(0, 0, W, H);
      x.drawImage(bmp, 60, 120, W * 0.55, H * 0.55);
      x.fillStyle = "#3a2a55"; x.fillRect(W * 0.66, 80, W * 0.3, H * 0.8);
      x.fillStyle = "#ddd"; x.font = "22px sans-serif"; for (let i = 0; i < 20; i++) x.fillText("viewer" + i + ": A" + (i % 9 + 1) + " " + (i % 9 + 1), W * 0.67, 120 + i * 36);
    } else x.drawImage(bmp, 0, 0);
    const img = x.getImageData(0, 0, W, H), R = window.RosinSudokuReader;
    const t0 = performance.now(); const rect = window.__rect || (window.__rect = R.findBoard(img)); const t1 = performance.now();
    if (!rect) return null;
    const rd = R.readBoard(img, rect); window.__last = rd;
    return { rect, grid: rd.grid, sure: rd.sure, ms: Math.round(performance.now() - t0), findMs: Math.round(t1 - t0) };
  }, { b64: shot.toString("base64"), frame: !!c.frame });
  for (let s = 0; s < SAMPLES; s++) {
    if (s) await page.waitForTimeout(2000);
    const A = await shoot(); const ra = await read(A.shot);
    await page.waitForTimeout(1300);
    const B = await shoot(); const rb = await read(B.shot);
    tally.reads++;
    if (!ra || !rb) { allOk = false; console.log(`FAIL ${c.name}#${s}: board not found`); fs.writeFileSync(`${OUT}/fail-${c.name}-${s}.png`, B.shot); continue; }
    const out = await rp.evaluate(({ a, b, truth }) => {
      const R = window.RosinSudokuReader, st = R.settled(a, b);
      if (!st) return { settled: false };
      const g = st.grid, un = new Set(st.unsure);
      // A number read wrong fails; one not seen yet (still fading in) is only missed: Rosin then just plays less.
      const wrong = [], missed = [];
      for (let i = 0; i < 81; i++) if (!un.has(i) && g[i] !== (truth.grid[i] || 0)) (g[i] ? wrong : missed).push(`${R.label(i)} read ${g[i]} is ${truth.grid[i] || 0}`);
      const ok = !wrong.length && !R.clashes(g).length && g.filter(Boolean).length >= 17;
      if (ok) R.learn(window.__last);
      const moves = ok ? R.sureMoves(g, st.unsure) : [];
      const bad = moves.filter((m) => truth.solution[m.cell] !== m.value).map((m) => R.label(m.cell) + " " + m.value);
      return { settled: true, wrong, missed, moves: moves.length, bad, filled: g.filter(Boolean).length, unsure: st.unsure.length };
    }, { a: ra, b: rb, truth: B.truth });
    if (out.settled) { tally.settled++; tally.misread += out.wrong.length ? 1 : 0; tally.moves += out.moves; tally.bad += out.bad.length; }
    const ok = !out.settled || (!out.wrong.length && !out.bad.length);
    allOk = allOk && ok;
    console.log(`${ok ? "OK  " : "FAIL"} ${c.name}#${s}: ${out.settled ? `settled, ${out.filled} filled, ${out.unsure} not sure yet, ${out.moves} sure moves${out.wrong.length ? ", misread " + out.wrong.join("; ") : ""}${out.missed.length ? ", not seen yet " + out.missed.join("; ") : ""}${out.bad.length ? ", BAD " + out.bad.join(", ") : ""}` : "still changing, waits"} (board ${Math.round(rb.rect.w)}px, read ${rb.ms} ms)`);
    if (!ok) fs.writeFileSync(`${OUT}/fail-${c.name}-${s}.png`, B.shot);
  }
  await ctx.close();
}
await browser.close();
console.log("TOTAL", JSON.stringify(tally));
process.exit(allOk ? 0 : 1);
})();
