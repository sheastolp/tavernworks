// ⋯ menu (rosin-menu.js) in the real Rosin page at phone, phone sideways, Legion Go 2, PC, Windows app and Android app:
//   - a short top row (Host, Watch, Music, Clips), then Stream, Rosin and Settings
//   - Settings has two tabs (General, Voice & mic), each with a closed "More options" fold
//   - smaller buttons sit in a strip above the panel they belong with, shown only while that panel is open
//   - rarely used options in each panel start in closed folds, and every option is still reachable
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const OUT = process.env.SHOTS || process.env.OUT;
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const sizes = [
  { name: "phone", w: 360, h: 740, mobile: true, ua: PHONE },
  { name: "phone-landscape", w: 740, h: 360, mobile: true, ua: PHONE },
  { name: "legion-go-2", w: 1280, h: 800, touch: true },
  { name: "pc", w: 1920, h: 1080 },
  { name: "windows-app", w: 1280, h: 800, ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) RosinApp/Windows Rosin/1.0.17 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36", q: "?app=desktop&device=windows-app" },
  { name: "android-app", w: 412, h: 915, mobile: true, ua: PHONE + " RosinApp/Android Rosin/1.0.15", q: "?app=android&device=android-app&remote=0" },
];
const ALL = ["btn-host", "btn-watch", "btn-music", "btn-twitch", "btn-obsws", "btn-stage", "btn-wos", "btn-marbles", "btn-discord", "btn-clip", "btn-clips", "btn-yt", "btn-faces", "btn-compass", "btn-initiative", "btn-changes", "btn-mind", "btn-lore"];
const STRIP = { "btn-stage": "obsws", "btn-wos": "watch", "btn-marbles": "watch", "btn-clip": "clips", "btn-yt": "clips", "btn-initiative": "mind", "btn-compass": "mind" };
const PANEL = { "btn-host": "host", "btn-watch": "watch", "btn-music": "music", "btn-twitch": "twitch", "btn-obsws": "obsws", "btn-stage": "obs-pages", "btn-wos": "wos", "btn-marbles": "marbles", "btn-discord": "discord", "btn-clips": "clips", "btn-yt": "yt", "btn-faces": "faces", "btn-compass": "compass", "btn-initiative": "initiative", "btn-changes": "changes", "btn-mind": "mind", "btn-lore": "lore" };
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--disable-gpu"] });
  for (const s of sizes) {
    const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mobile, hasTouch: !!(s.mobile || s.touch), ...(s.ua ? { userAgent: s.ua } : {}) });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    await ctx.addInitScript(() => { localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus")); localStorage.setItem("rosin.web.voiceOn", "false"); });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    const go = async () => { await page.goto("http://127.0.0.1:8099/rosin/" + (s.q || "")); await page.evaluate(() => document.getElementById("wake")?.click()); await page.waitForTimeout(1800); };
    const openMore = () => page.evaluate(() => { const m = document.getElementById("more"); if (m.hidden) document.getElementById("btn-more").click(); });
    await go(); await openMore(); await page.waitForTimeout(300);
    const top = await page.evaluate(() => [...document.querySelectorAll("#more button")].filter((b) => b.offsetParent).map((b) => b.textContent.trim()));
    ok(top.length <= 8, `${s.name}: ⋯ opens with ${top.length} buttons (${top.join(", ")})`, top);
    ok(top.includes("Host") && top.includes("Watch"), `${s.name}: Host and Watch are one tap away`);
    const fit = () => page.evaluate(() => {
      const m = document.getElementById("more"), mr = m.getBoundingClientRect(), bad = [], short = innerHeight <= 500;
      for (const b of m.querySelectorAll("button, select, input[type=text], input[type=password], label.chk")) {
        if (!b.offsetParent) continue;
        const r = b.getBoundingClientRect();
        if (r.right > mr.right + 1 || r.left < mr.left - 1) bad.push((b.textContent || b.placeholder || b.tagName).trim().slice(0, 30) + " sticks out");
        if ((b.tagName === "BUTTON" || b.tagName === "LABEL") && r.height < (short ? 36 : 40)) bad.push((b.textContent || "").trim().slice(0, 30) + " is " + Math.round(r.height) + "px");
        if (b.tagName === "BUTTON" && b.scrollWidth > b.clientWidth + 1) bad.push(b.textContent.trim() + " text cut");
      }
      if (mr.top < 0) bad.push("menu above the screen");
      return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
    });
    let f = await fit(); ok(!f.bad.length && !f.hscroll, `${s.name}: top of ⋯ fits`, f);
    if (OUT) await page.screenshot({ path: `${OUT}/menu-${s.name}-top.png` });
    // Each group opens, fits, and one at a time.
    for (const g of ["stream", "rosin", "settings"]) {
      const vis = await page.evaluate((g) => !document.getElementById("menu-btn-" + g).hidden, g);
      if (!vis) { console.log("  (no", g, "group here)"); continue; }
      await page.locator("#menu-btn-" + g).click(); await page.waitForTimeout(200);
      const st = await page.evaluate((g) => ({ open: !document.getElementById("menu-" + g).hidden, others: [...document.querySelectorAll(".menu-sub")].filter((n) => !n.hidden).length,
        items: [...document.querySelectorAll(`#menu-${g} > button, #menu-${g} .menu-tab`)].filter((b) => b.offsetParent).map((b) => b.textContent.trim()) }), g);
      ok(st.open && st.others === 1 && st.items.length, `${s.name}: ${g} opens alone: ${st.items.join(", ")}`, st);
      await page.evaluate((g) => document.getElementById("menu-" + g).scrollIntoView({ block: "nearest" }), g);
      f = await fit(); ok(!f.bad.length && !f.hscroll, `${s.name}: ${g} fits`, f);
      if (OUT && (g === "stream" || g === "settings")) await page.screenshot({ path: `${OUT}/menu-${s.name}-${g}.png` });
    }
    // Settings tabs
    const tabs = await page.evaluate(() => { RosinBrain.menu.open("settings"); return [...document.querySelectorAll("#menu-settings .menu-tab")].filter((b) => b.offsetParent).map((b) => b.textContent.trim()); });
    ok(tabs.length <= 3 && tabs.includes("General") && tabs.includes("Voice & mic"), `${s.name}: Settings has ${tabs.length} tabs (${tabs.join(", ")})`, tabs);
    for (const t of ["you", "voice"]) {
      const r = await page.evaluate((t) => { RosinBrain.menu.open("settings"); RosinBrain.menu.tab(t); const p = document.querySelector(`.menu-pane[data-tab=${t}]`), fd = p.querySelector(":scope > .menu-fold");
        return { shown: !p.hidden, rows: [...p.children].filter((n) => n.offsetParent && !n.classList.contains("menu-fold")).length,
          fold: !!fd && !!fd.offsetParent && (!fd.open || t === "you" && !localStorage.getItem("tavernworks.gateKey")), inFold: fd ? fd.querySelector(".menu-fold-body").children.length : 0 }; }, t);
      ok(r.shown && r.rows > 0 && r.rows <= 8 && r.fold && r.inFold > 0, `${s.name}: Settings → ${t} shows ${r.rows} rows, ${r.inFold} more in "More options"`, r);
      f = await fit(); ok(!f.bad.length && !f.hscroll, `${s.name}: Settings → ${t} fits`, f);
      await page.evaluate((t) => document.querySelector(`.menu-pane[data-tab=${t}] > .menu-fold`).open = true, t); await page.waitForTimeout(80);
      f = await fit(); ok(!f.bad.length && !f.hscroll, `${s.name}: Settings → ${t} → More options fits`, f);
      if (OUT) await page.screenshot({ path: `${OUT}/menu-${s.name}-settings-${t}-more.png` });
      await page.evaluate((t) => document.querySelector(`.menu-pane[data-tab=${t}] > .menu-fold`).open = false, t);
    }
    // Old tab names still land somewhere sensible.
    ok(await page.evaluate(() => { RosinBrain.menu.tab("listen"); const a = !document.querySelector('.menu-pane[data-tab=voice]').hidden; RosinBrain.menu.tab("screen"); return a && !document.querySelector('.menu-pane[data-tab=you]').hidden; }), `${s.name}: old Listening and Screen tabs open Voice & mic and General`);
    // Every button that was in ⋯ is still reachable, and opens its panel.
    const missing = await page.evaluate((ids) => ids.filter((id) => { const b = document.getElementById(id); return !b || !(b.closest("#more") || b.closest(".menu-links")) || b.hidden && id !== "btn-mail"; }), ALL);
    ok(!(await page.evaluate(() => document.querySelector("#more #btn-make-video"))), `${s.name}: no AI video button in ⋯`);
    const buddyless = missing.filter((id) => !(s.mobile && id === "btn-stream"));
    ok(!buddyless.length, `${s.name}: every ⋯ button is still there`, missing);
    // Strips show only while their panel is open.
    const strips = await page.evaluate(() => { document.querySelectorAll(".tray").forEach((t) => { if (t.id !== "more") t.hidden = true; }); return [...document.querySelectorAll(".menu-links")].filter((n) => n.offsetParent).map((n) => n.id); });
    ok(!strips.length, `${s.name}: no strip shows while its panel is closed`, strips);
    for (const id of ALL) {
      if (!PANEL[id]) continue;
      const sub = await page.evaluate((id) => { const b = document.getElementById(id); const sub = b.closest(".menu-sub"), st = b.closest(".menu-links"); return st ? st.id : sub ? sub.id.slice(5) : ""; }, id);
      await page.evaluate(() => document.querySelectorAll(".tray").forEach((t) => { if (t.id !== "more") t.hidden = true; }));
      await openMore(); await page.waitForTimeout(60);
      if (sub.startsWith("links-")) {
        // Open the panel it sits above with a real tap, then the strip shows.
        const host = sub.slice(6), opener = await page.evaluate((h) => [...document.querySelectorAll(`#more [aria-controls="${h}"]`)].find((b) => b.tagName === "BUTTON" && !b.classList.contains("menu-group"))?.id, host);
        ok(host === STRIP[id], `${s.name}: ${id} sits above ${STRIP[id]}`, host);
        if (opener) { await page.evaluate((o) => RosinBrain.menu.reveal(o), opener); await page.waitForTimeout(60); await page.locator("#" + opener).click(); await page.waitForTimeout(150); }
        ok(await page.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.top >= 0 && !!t && !!t.closest("#" + id); }, id), `${s.name}: ${id} shows above ${host} and nothing covers it`);
      } else if (sub) await page.evaluate((g) => RosinBrain.menu.open(g), sub);
      await page.waitForTimeout(80);
      const vis = await page.locator("#" + id).isVisible();
      if (!vis) { ok(false, `${s.name}: ${id} visible in its group`); continue; }
      await page.locator("#" + id).click(); await page.waitForTimeout(150);
      const opened = await page.evaluate((p) => { const n = document.getElementById(p); return !!n && !n.hidden; }, PANEL[id]);
      ok(opened, `${s.name}: ${id} (in ${sub || "top"}) opens ${PANEL[id]}`);
      if (sub.startsWith("links-")) ok(await page.evaluate((h) => document.getElementById(h).hidden, sub.slice(6)), `${s.name}: ${id} closes ${sub.slice(6)} behind it`);
      await page.evaluate((p) => { const n = document.getElementById(p); if (n && !n.hidden) document.querySelector(`[aria-controls="${p}"]`)?.click(); document.querySelectorAll(".tray").forEach((t) => { if (t.id !== "more") t.hidden = true; }); }, PANEL[id]);
    }
    // Folds: every panel's fold starts closed, has rows, and opening it fits.
    const folds = await page.evaluate(() => [...document.querySelectorAll("#controls .tray .menu-fold")].map((d) => ({ id: d.dataset.fold || d.id, panel: d.closest(".tray").id, open: d.open, rows: d.querySelector(".menu-fold-body").children.length })));
    ok(folds.length >= 12, `${s.name}: ${folds.length} folds are built`, folds.map((x) => x.id));
    ok(folds.every((x) => x.rows > 0), `${s.name}: no fold is empty`, folds.filter((x) => !x.rows));
    ok(folds.filter((x) => x.panel !== "more").every((x) => !x.open), `${s.name}: panel folds start closed`, folds.filter((x) => x.open));
    for (const pid of [...new Set(folds.map((x) => x.panel))].filter((x) => x !== "more")) {
      const r = await page.evaluate((pid) => { document.querySelectorAll(".tray").forEach((t) => { if (t.id !== "more") t.hidden = true; }); const p = document.getElementById(pid); p.hidden = false;
        p.querySelectorAll(".menu-fold").forEach((d) => d.open = true);
        const pr = p.getBoundingClientRect(), bad = [];
        for (const n of p.querySelectorAll(".menu-fold-body button, .menu-fold-body input, .menu-fold-body select, .menu-fold-body label")) { if (!n.offsetParent) continue; const r = n.getBoundingClientRect(); if (r.right > pr.right + 1 || r.left < pr.left - 1) bad.push((n.textContent || n.placeholder || n.tagName).trim().slice(0, 30)); }
        const out = { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
        p.querySelectorAll(".menu-fold").forEach((d) => d.open = false); p.hidden = true; return out; }, pid);
      ok(!r.bad.length && !r.hscroll, `${s.name}: ${pid} with its folds open fits`, r);
    }
    // Blink sits in Faces now.
    const bl = await page.evaluate(() => { document.getElementById("faces").hidden = false; const b = document.getElementById("btn-blink"); const v = !!b.offsetParent && !!b.closest("#faces"); b.click(); document.getElementById("faces").hidden = true; return v; });
    ok(bl, `${s.name}: Blink is in the Faces tray and works`);
    // Twitch's own settings in ⋯ → Twitch.
    const tw = await page.evaluate(() => { const t = document.getElementById("twitch"); const ch = t.querySelector('input[placeholder="channel name"]'); const on = [...t.querySelectorAll("label.chk")].find((l) => /Answer this Twitch chat/.test(l.textContent)); return { ch: !!ch, on: !!on, notInMore: !document.querySelector('#more input[placeholder="channel name"]') }; });
    ok(tw.ch && tw.on && tw.notInMore, `${s.name}: channel and "Answer this Twitch chat" are in ⋯ → Twitch`, tw);
    await page.evaluate(() => { document.querySelectorAll(".tray").forEach((t) => t.hidden = true); document.getElementById("btn-twitch").click(); });
    await page.waitForTimeout(150);
    await page.fill('#twitch input[placeholder="channel name"]', "stonedsheamus"); await page.press('#twitch input[placeholder="channel name"]', "Tab");
    ok(await page.evaluate(() => RosinBrain.settings?.channel || JSON.parse(localStorage.getItem("rosin.web.channel") || '""')) === "stonedsheamus", `${s.name}: channel typed in ⋯ → Twitch saves`);
    if (OUT) { await page.evaluate(() => document.getElementById("twitch").scrollTop = 0); await page.screenshot({ path: `${OUT}/menu-${s.name}-twitch.png` }); }
    await page.evaluate(() => document.querySelectorAll(".tray").forEach((t) => t.hidden = true));
    // I'm back in the top row while Rosin hosts alone.
    await page.evaluate(() => RosinBrain.solo.takeOver("test")); await page.waitForTimeout(1600); await openMore(); await page.waitForTimeout(150);
    ok(await page.locator("#btn-imback").isVisible(), `${s.name}: I'm back shows in ⋯ while Rosin hosts alone`);
    if (OUT) await page.screenshot({ path: `${OUT}/menu-${s.name}-imback.png` });
    await page.locator("#btn-imback").click(); await page.waitForTimeout(100);
    ok(await page.evaluate(() => document.getElementById("btn-imback").hidden), `${s.name}: I'm back hides at once`);
    await page.waitForTimeout(1600);
    ok(await page.evaluate(() => !RosinBrain.solo.hosting() && document.getElementById("btn-imback").hidden), `${s.name}: I'm back hands the show back and hides`);
    // A button added later lands in a group.
    await page.evaluate(() => { const b = document.createElement("button"); b.type = "button"; b.id = "btn-sched"; b.textContent = "Schedule"; RosinBrain._hooks.quick.append(b); });
    await page.waitForTimeout(100);
    ok(await page.evaluate(() => document.getElementById("btn-sched").parentNode.id === "menu-stream"), `${s.name}: a new feature's button lands in Stream`);
    // The open group is remembered on this device.
    await page.evaluate(() => RosinBrain.menu.open("rosin")); await go(); await openMore(); await page.waitForTimeout(150);
    ok(await page.evaluate(() => !document.getElementById("menu-rosin").hidden), `${s.name}: the last group opened stays open`);
    await page.evaluate(() => RosinBrain.menu.open(""));
    ok(!errs.length, `${s.name}: no page errors`, errs);
    await ctx.close();
  }
  // Buddy (the Windows app's small desktop Rosin): stream groups empty out and hide.
  const ctx = await browser.newContext({ viewport: { width: 420, height: 600 } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const p = await ctx.newPage(); await p.goto("http://127.0.0.1:8099/rosin/"); await p.evaluate(() => document.getElementById("wake")?.click()); await p.waitForTimeout(1500);
  await p.evaluate(() => { document.documentElement.classList.add("buddy"); document.getElementById("btn-more").click(); }); await p.waitForTimeout(200);
  const vis = await p.evaluate(() => [...document.querySelectorAll("#more .menu-group")].filter((b) => b.offsetParent).map((b) => ({ g: b.textContent, n: [...document.getElementById(b.getAttribute("aria-controls")).children].filter((c) => !c.hidden).length })));
  ok(vis.some((x) => x.g === "Settings") && vis.every((x) => x.n > 0), "buddy: empty groups hide", vis);
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
