// The "..." thought bubble (Sheamus, Dec 2: "Add a ... in a thought bubble for rosin when it is loading or thinking"),
// in the real Rosin page at phone, phone sideways, Android app, Legion Go 2, PC and Windows app sizes, in the OBS view
// (?obs=1) and in the stream window (?view=stream), which copies it from the normal window:
//  - hidden at rest; shown while Rosin thinks (Rosin.thinking) and while it loads (Rosin.loading, and on its own while
//    it first wakes up and asks the laptop what it has); gone once Rosin talks
//  - all of it on screen, at least 100 px wide, clear of the controls and the badge
// Pictures go to SHOTS, and small copies are printed into the log between ROSIN-SHOT lines (base64 JPEG).
// Run like test_sync.js (repo root on 127.0.0.1:8099): node test_think_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.1.0";
const sizes = [
  { name: "phone", w: 360, h: 740, mob: true, ua: PHONE },
  { name: "phone-sideways", w: 740, h: 360, mob: true, ua: PHONE },
  { name: "android-app", w: 412, h: 915, mob: true, ua: PHONE + " RosinApp/Android Rosin/1.1.0", q: "?app=android&device=android-app&remote=0" },
  { name: "android-app-sideways", w: 915, h: 412, mob: true, ua: PHONE + " RosinApp/Android Rosin/1.1.0", q: "?app=android&device=android-app&remote=0" },
  { name: "legion-go-2", w: 1280, h: 800, touch: true, ua: LEGION },
  { name: "legion-go-2-windows-app", w: 1280, h: 800, touch: true, ua: WINAPP, q: "?app=desktop&device=windows-app" },
  { name: "pc", w: 1920, h: 1080 },
  { name: "obs", w: 1920, h: 1080, q: "?obs=1" },
  { name: "obs-sudoku-spot", w: 225, h: 400, q: "?obs=1" },
];

function logShot(name, buf) {
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, `think-${name}.jpg`), buf);
  console.log(`ROSIN-SHOT-BEGIN ${name}`); console.log(buf.toString("base64")); console.log(`ROSIN-SHOT-END ${name}`);
}

async function open(browser, s, gateDelay = 0) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!(s.mob || s.touch), ...(s.ua ? { userAgent: s.ua } : {}) });
  await ctx.addInitScript(() => { localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus")); localStorage.setItem("rosin.web.voiceOn", "false"); });
  // Nothing leaves the runner. The laptop's gate answers late (or never), to see the waking-up bubble.
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (r) => { if (gateDelay && /:10000\//.test(r.request().url())) await wait(gateDelay); r.abort().catch(() => {}); });
  const page = await ctx.newPage();
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message));
  return { ctx, page };
}

const look = (page) => page.evaluate(() => {
  const t = document.getElementById("think"), r = t?.getBoundingClientRect(), c = t?.querySelector("svg")?.getBBox && (() => {
    const b = [...t.querySelectorAll(".cloud, .puff")].map((e) => e.getBoundingClientRect());
    return { left: Math.min(...b.map((x) => x.left)), top: Math.min(...b.map((x) => x.top)), right: Math.max(...b.map((x) => x.right)), bottom: Math.max(...b.map((x) => x.bottom)) }; })();
  const rect = (el) => { if (!el) return null; const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) return null; const b = el.getBoundingClientRect(); return b.width && b.height ? b : null; };
  const hit = (a, b) => !!(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
  const ctrl = rect(document.getElementById("controls")), badge = rect(document.getElementById("badge"));
  return t && {
    opacity: +getComputedStyle(t).opacity, w: Math.round(r.width), h: Math.round(r.height),
    inside: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    // The drawn cloud and puffs, not the empty corners of the bubble's box.
    clearOfControls: !hit(c, ctrl), clearOfBadge: !hit(c, badge),
    loading: document.getElementById("rosin").classList.contains("loading"),
  };
});
const settle = () => wait(450);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--disable-gpu"] });

  for (const s of sizes) {
    const { ctx, page } = await open(browser, s);
    await page.goto(`${SITE}/rosin/${s.q || ""}`);
    await page.evaluate(() => document.getElementById("wake")?.click());
    await page.waitForTimeout(1500);
    let st = await look(page);
    ok(st && st.opacity === 0, `${s.name}: no thought bubble at rest`, st);
    // Before (today): the same thinking moment with no bubble, for the side-by-side picture.
    await page.evaluate(() => { window.Rosin.thinking(true); document.getElementById("think").style.display = "none"; });
    await settle();
    logShot(`${s.name}-before`, await page.screenshot({ type: "jpeg", quality: 50 }));
    await page.evaluate(() => { document.getElementById("think").style.display = ""; });
    await settle();
    st = await look(page);
    ok(st && st.opacity === 1, `${s.name}: shown while Rosin thinks`, st);
    ok(st && st.inside, `${s.name}: all of it on screen`, st);
    ok(st && st.w >= 100, `${s.name}: big enough to read (${st && st.w} px wide)`, st);
    ok(st && st.clearOfControls && st.clearOfBadge, `${s.name}: clear of the controls and the badge`, st);
    logShot(`${s.name}-thinking`, await page.screenshot({ type: "jpeg", quality: 50 }));
    await page.evaluate(() => window.Rosin.talking(true)); await settle();
    st = await look(page);
    ok(st && st.opacity === 0, `${s.name}: gone once Rosin talks`, st);
    await page.evaluate(() => { window.Rosin.talking(false); window.Rosin.thinking(false); }); await settle();
    ok((await look(page)).opacity === 0, `${s.name}: still gone after the reply`);
    await page.evaluate(() => window.Rosin.loading(true)); await settle();
    st = await look(page);
    ok(st && st.opacity === 1, `${s.name}: shown while Rosin loads`, st);
    await page.evaluate(() => window.Rosin.loading(false)); await settle();
    ok((await look(page)).opacity === 0, `${s.name}: gone once loaded`);
    ok(!page.errs.length, `${s.name}: no page errors`, page.errs);
    await ctx.close();
  }

  // Waking up: the bubble shows while the page waits on the laptop, and goes once it has an answer (here: no laptop).
  {
    const { ctx, page } = await open(browser, sizes[0], 2500);
    await page.goto(`${SITE}/rosin/`);
    await page.waitForTimeout(700);
    const early = await look(page);
    ok(early && early.loading && early.opacity === 1, "waking up: the bubble shows while Rosin asks the laptop", early);
    logShot("phone-waking-up", await page.screenshot({ type: "jpeg", quality: 50 }));
    await page.waitForTimeout(13000);
    const later = await look(page);
    ok(later && !later.loading && later.opacity === 0, "waking up: gone once the laptop answers (or can't be reached)", later);
    await ctx.close();
  }

  // The stream window copies it from the normal window, including when it opens while Rosin is already thinking.
  {
    const ctx = await browser.newContext({ viewport: { width: 540, height: 960 } });
    await ctx.addInitScript(() => { localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus")); localStorage.setItem("rosin.web.voiceOn", "false"); });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort().catch(() => {}));
    const main = await ctx.newPage();
    await main.goto(`${SITE}/rosin/`); await main.evaluate(() => document.getElementById("wake")?.click());
    await main.waitForTimeout(1500);
    await main.evaluate(() => window.Rosin.thinking(true));
    const stream = await ctx.newPage();
    await stream.goto(`${SITE}/rosin/?view=stream`); await stream.waitForTimeout(2500);
    let st = await look(stream);
    ok(st && st.opacity === 1, "stream window: shows the bubble when it opens mid-thought", st);
    ok(st && st.inside, "stream window: all of it on screen", st);
    logShot("stream-window-thinking", await stream.screenshot({ type: "jpeg", quality: 50 }));
    await main.evaluate(() => { window.Rosin.thinking(false); window.Rosin.loading(true); }); await stream.waitForTimeout(700);
    st = await look(stream);
    ok(st && st.opacity === 1, "stream window: follows loading too", st);
    await main.evaluate(() => window.Rosin.loading(false)); await stream.waitForTimeout(700);
    ok((await look(stream)).opacity === 0, "stream window: gone when the normal window's bubble goes");
    await ctx.close();
  }

  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
