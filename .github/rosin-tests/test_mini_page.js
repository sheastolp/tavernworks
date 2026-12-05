// ⋯ → Settings → Screen → "Minimize Rosin" in the real Rosin page: it shows in the Android and Windows apps (not in a
// plain browser, which has no overlay), fits at phone, Legion Go 2, PC and Windows app sizes, switches the app's
// small orb on and off, and follows when the app changes it (the orb's hold, the notification, the tray, Ctrl+Alt+M).
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const OUT = process.env.SHOTS || process.env.OUT;
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) RosinApp/Windows Rosin/1.0.18 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36";
const sizes = [
  { name: "android-phone", w: 412, h: 915, mobile: true, ua: PHONE + " RosinApp/Android Rosin/1.0.18", q: "?app=android&device=android-app&remote=0", app: "android" },
  { name: "android-phone-landscape", w: 915, h: 412, mobile: true, ua: PHONE + " RosinApp/Android Rosin/1.0.18", q: "?app=android&device=android-app&remote=0", app: "android" },
  { name: "legion-go-2-windows-app", w: 1280, h: 800, touch: true, ua: WIN, q: "?app=desktop&device=windows-app", app: "windows" },
  { name: "pc-windows-app", w: 1920, h: 1080, ua: WIN, q: "?app=desktop&device=windows-app", app: "windows" },
  { name: "phone-browser", w: 360, h: 740, mobile: true, ua: PHONE },
  { name: "pc-browser", w: 1920, h: 1080 },
];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--disable-gpu"] });
  for (const s of sizes) {
    const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mobile, hasTouch: !!(s.mobile || s.touch), ...(s.ua ? { userAgent: s.ua } : {}) });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    await ctx.addInitScript((app) => {
      localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus")); localStorage.setItem("rosin.web.voiceOn", "false");
      window.__calls = [];
      let mini = false;
      const api = { minimized: () => mini, setMinimized: (on) => { mini = !!on; window.__calls.push("mini:" + mini); } };
      window.__appMini = (on) => { mini = on; window.dispatchEvent(new Event("rosin-mini")); };   // the app changed it
      if (app === "android") window.RosinNative = { ...api, floating: () => true, setFloating: (on) => window.__calls.push("float:" + on) };
      if (app === "windows") window.RosinDesk = api;
    }, s.app || "");
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.goto("http://127.0.0.1:8099/rosin/" + (s.q || ""));
    await page.evaluate(() => document.getElementById("wake")?.click());
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const m = document.getElementById("more"); if (m.hidden) document.getElementById("btn-more").click(); RosinBrain.menu.open("settings"); RosinBrain.menu.tab("screen"); });
    await page.waitForTimeout(250);
    const row = await page.evaluate(() => {
      const pane = document.querySelector(".menu-pane[data-tab=screen]");
      const l = [...document.querySelectorAll("#more label.chk")].find((n) => /^Minimize Rosin/.test(n.textContent.trim()));
      if (!l) return null;
      l.scrollIntoView({ block: "nearest" });
      const r = l.getBoundingClientRect(), m = document.getElementById("more").getBoundingClientRect(), box = l.querySelector("input");
      return { inScreen: !!pane && pane.contains(l), shown: !!l.offsetParent, h: Math.round(r.height), fits: r.left >= m.left - 1 && r.right <= m.right + 1,
        hscroll: document.documentElement.scrollWidth > innerWidth, checked: box.checked, text: l.textContent.trim() };
    });
    if (!s.app) { ok(!row, `${s.name}: no Minimize Rosin switch in a plain browser`, row); await ctx.close(); continue; }
    ok(row && row.inScreen && row.shown, `${s.name}: Minimize Rosin is in Settings → Screen`, row);
    ok(row && row.fits && !row.hscroll && row.h >= (s.h <= 500 ? 36 : 40), `${s.name}: the switch fits and is big enough to tap (${row && row.h}px)`, row);
    ok(row && !row.checked, `${s.name}: off to start`, row);
    if (OUT) await page.screenshot({ path: `${OUT}/mini-${s.name}-settings.png` });
    const lab = page.locator("#more label.chk", { hasText: "Minimize Rosin" });
    await lab.click(); await page.waitForTimeout(200);
    let st = await page.evaluate(() => ({ calls: window.__calls.slice(), checked: [...document.querySelectorAll("#more label.chk")].find((n) => /^Minimize Rosin/.test(n.textContent.trim())).querySelector("input").checked, status: document.getElementById("status")?.textContent || "" }));
    ok(st.calls.includes("mini:true") && st.checked, `${s.name}: tapping it minimizes Rosin`, st);
    if (OUT) await page.screenshot({ path: `${OUT}/mini-${s.name}-on.png` });
    await page.evaluate(() => window.__appMini(false)); await page.waitForTimeout(100);
    st = await page.evaluate(() => [...document.querySelectorAll("#more label.chk")].find((n) => /^Minimize Rosin/.test(n.textContent.trim())).querySelector("input").checked);
    ok(!st, `${s.name}: the switch follows when the app brings Rosin back to full size`);
    await page.evaluate(() => window.__appMini(true)); await page.waitForTimeout(100);
    st = await page.evaluate(() => [...document.querySelectorAll("#more label.chk")].find((n) => /^Minimize Rosin/.test(n.textContent.trim())).querySelector("input").checked);
    ok(st, `${s.name}: and when the app minimizes it`);
    await lab.click(); await page.waitForTimeout(150);
    st = await page.evaluate(() => window.__calls.slice());
    ok(st[st.length - 1] === "mini:false", `${s.name}: tapping again brings Rosin back to full size`, st);
    ok(!errs.length, `${s.name}: no page errors`, errs);
    await ctx.close();
  }
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
