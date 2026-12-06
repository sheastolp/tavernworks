// Rosin changes Sheamus's own pages in OBS (stage.js + /api/stage on the gate), against the real gate on this machine.
// An "OBS" browser holds the sudoku, the link badge and the project card with the stage pass in their links; Rosin's
// page sends them commands from ⋯ → OBS → Pages, its tools and quick words, at phone, Legion Go 2, PC and Windows app sizes.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_stage.js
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
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.16";
const OBSUA = LEGION + " OBS/31.0.0";
const gate = async (method, path, body) => (await fetch(GATE + path, { method, headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
async function until(f, ms = 6000) { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t > ms) return v; await wait(200); } }

// The laptop's gate, for pages on this machine. Counts what each context sends it.
async function toGate(ctx, seen) {
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    seen?.push(u.pathname);
    if (u.pathname === "/api/chat" || u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no model here"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
}
const fits = (page, id) => page.evaluate((id) => {
  const m = document.getElementById(id), r = m.getBoundingClientRect(), bad = [];
  for (const b of m.querySelectorAll("button, select, input")) {
    if (!b.offsetParent) continue;
    const x = b.getBoundingClientRect();
    if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
    if (b.tagName === "BUTTON" && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
  }
  return { bad, hscroll: document.documentElement.scrollWidth > innerWidth, inView: r.top >= -1 && r.bottom <= innerHeight + 1, h: Math.round(r.height) };
}, id);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const { pass: P } = await gate("POST", "/api/stage/pass", {});
  ok(/^[\w-]{20,}$/.test(P || ""), "the laptop makes a stage pass");

  // 1. Someone else opening the pages: no pass, no key, nothing reaches the laptop.
  {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } }); const seen = [];
    await toGate(ctx, seen);
    const pg = await ctx.newPage();
    await pg.goto(SITE + "/overlays/link.html?hide=1");
    await pg.waitForTimeout(2500);
    ok(seen.length === 0, "without a pass the page never calls the laptop", seen);
    ok(await pg.evaluate(() => document.documentElement.classList.contains("ts-hidden")), "?hide=1 starts the page hidden");
    await ctx.close();
  }

  // 2. OBS: the three pages with the pass in their links (OBS shares storage between its browser sources).
  const obs = await browser.newContext({ viewport: { width: 1920, height: 1080 }, userAgent: OBSUA }); const obsSeen = [];
  await toGate(obs, obsSeen);
  const sud = await obs.newPage(); const link = await obs.newPage(); const proj = await obs.newPage();
  for (const p of [sud, link, proj]) p.on("pageerror", (e) => console.log("OBS PAGE ERROR", e.message));
  await sud.goto(SITE + "/sudoku/play/?channel=stonedsheamus#stage=" + P);
  await link.goto(SITE + "/overlays/link.html?hide=1#stage=" + P);
  await proj.goto(SITE + "/overlays/project.html?project=guildscribe#stage=" + P);
  ok(!/stage=/.test(link.url()) && !/stage=/.test(sud.url()), "the pass leaves the address once it's kept", link.url());
  ok(await link.evaluate(() => localStorage.getItem("tavernworks.stagePass")) === P, "the pass is kept in OBS's browser");
  const st = await until(async () => { const j = await gate("GET", "/api/stage"); return j.pages?.sudoku?.live && j.pages?.link?.live && j.pages?.project?.live && j.pages.sudoku.status?.level ? j : null; }, 15000);
  ok(!!st, "the laptop sees all three pages open", st);
  ok(st?.pages.link.status.hidden === true && st?.pages.project.status.project === "guildscribe", "they tell the laptop how they look", st?.pages);
  ok(st?.pages.sudoku.status.paused === false, "the sudoku says it's playing", st?.pages.sudoku.status);

  const cls = (p) => p.evaluate(() => ({ hidden: document.documentElement.classList.contains("ts-hidden"), flash: !!document.querySelector(".ts-flash") }));
  await gate("POST", "/api/stage/do", { page: "link", action: "show" });
  ok(await until(async () => !(await cls(link)).hidden || null), "show brings the link badge up");
  await gate("POST", "/api/stage/do", { page: "link", action: "hide", seconds: 2 });
  ok(await until(async () => (await cls(link)).hidden || null), "hide for 2 s hides it");
  ok(await until(async () => !(await cls(link)).hidden || null, 5000), "and it comes back by itself");
  await gate("POST", "/api/stage/do", { page: "all", action: "flash" });
  ok(await until(async () => ((await cls(sud)).flash && (await cls(link)).flash && (await cls(proj)).flash) || null), "flash glows on every open page");
  if (SHOTS) await sud.screenshot({ path: SHOTS + "/stage-obs-sudoku-flash.png" });
  ok(await until(async () => !(await cls(sud)).flash || null, 5000), "the glow goes away");
  await gate("POST", "/api/stage/do", { page: "project", action: "project", value: "hush" });
  ok(await until(() => proj.evaluate(() => /hush/i.test(document.getElementById("name").textContent) || null)), "the project card switches project", await proj.evaluate(() => document.getElementById("name").textContent));
  const round0 = await sud.evaluate(() => JSON.parse(localStorage.getItem("numbersonstream.current")).round);
  await gate("POST", "/api/stage/do", { page: "sudoku", action: "new" });
  ok(await until(() => sud.evaluate((r) => JSON.parse(localStorage.getItem("numbersonstream.current")).round > r || null, round0)), "new starts the next sudoku");
  await gate("POST", "/api/stage/do", { page: "sudoku", action: "pause" });
  ok(await until(() => sud.evaluate(() => document.body.classList.contains("paused") || null)), "pause pauses the sudoku");
  await gate("POST", "/api/stage/do", { page: "sudoku", action: "resume" });
  ok(await until(() => sud.evaluate(() => !document.body.classList.contains("paused") || null)), "resume starts it again");
  await gate("POST", "/api/stage/do", { page: "sudoku", action: "level", value: "7" });
  ok(await until(() => sud.evaluate(() => { const s = JSON.parse(localStorage.getItem("numbersonstream.settings") || "{}"); return (s.level === 7 && s.mode === "fixed") || null; })), "level 7 sets the next sudokus");
  ok(!obsSeen.some((p) => p !== "/api/stage/pull"), "OBS pages only ever pull commands", [...new Set(obsSeen)]);

  // 3. Rosin's ⋯ → OBS → Pages at every size, and its tools and quick words.
  const sizes = [
    { name: "phone", w: 360, h: 740, mob: true, ua: PHONE },
    { name: "phone-landscape", w: 740, h: 360, mob: true, ua: PHONE },
    { name: "legion", w: 1280, h: 800, ua: LEGION },
    { name: "pc", w: 1920, h: 1080 },
    { name: "windows-app", w: 1280, h: 800, ua: WINAPP },
  ];
  for (const s of sizes) {
    const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
    await toGate(ctx);
    await ctx.addInitScript((KEY) => { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false"); }, KEY);
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => console.log("PAGE ERROR", s.name, e.message));
    await pg.goto(SITE + "/rosin/");
    await pg.evaluate(() => document.getElementById("wake")?.click());
    await pg.waitForTimeout(800);
    ok(await pg.evaluate(() => !!window.RosinBrain?.stage && !!document.getElementById("btn-stage")), `${s.name}: Rosin has Pages`);
    // The Pages panel must never restyle Rosin's own #stage (the avatar): full screen, no box, nothing else with that id.
    const av = await pg.evaluate(() => { const e = document.getElementById("stage"), r = e.getBoundingClientRect(), c = getComputedStyle(e);
      return { n: document.querySelectorAll("#stage").length, w: Math.round(r.width), h: Math.round(r.height), bg: c.backgroundColor, bd: c.borderTopWidth, avatar: !!e.querySelector("#rosin") }; });
    ok(av.n === 1 && av.avatar && av.w === s.w && av.h === s.h && av.bd === "0px" && /rgba\(0, 0, 0, 0\)|transparent/.test(av.bg), `${s.name}: Rosin's avatar fills the screen with no box`, av);
    await pg.evaluate(() => { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-stage").click(); });
    await until(() => pg.evaluate(() => document.querySelectorAll('#obs-pages .st-page[data-live="1"]').length === 3 || null), 8000);
    ok(await pg.evaluate(() => document.querySelectorAll('#obs-pages .st-page[data-live="1"]').length) === 3, `${s.name}: ⋯ → OBS → Pages shows the three open pages`);
    await pg.evaluate(() => document.getElementById("obs-pages").scrollIntoView({ block: "start" }));
    await pg.waitForTimeout(300);
    const f = await fits(pg, "obs-pages");
    ok(!f.bad.length && !f.hscroll, `${s.name}: Pages fits, buttons big enough`, f);
    const passLine = await until(() => pg.evaluate(() => { const t = document.querySelector("#obs-pages .st-pass")?.textContent || ""; return /#stage=•/.test(t) ? t : null; }));
    const txt = await pg.evaluate(() => document.getElementById("obs-pages").textContent);
    ok(!!passLine && !txt.includes(P), `${s.name}: the pass shows only masked`, { passLine, leaks: txt.includes(P), note: await pg.evaluate(() => [...document.querySelectorAll("#obs-pages .st-dim")].map((n) => n.textContent).join(" | ")) });
    ok(await pg.evaluate(() => !document.querySelector("#obs-pages .st-primary").disabled), `${s.name}: the copy button is ready`);
    if (SHOTS) await pg.screenshot({ path: `${SHOTS}/stage-${s.name}.png` });

    // Copy where the newer clipboard call is turned down (as in the Windows app 1.0.17): the old way still copies.
    await pg.evaluate(() => {
      window.__copied = [];
      navigator.clipboard.writeText = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
      const ex = document.execCommand.bind(document);
      document.execCommand = (c, ...a) => { const r = ex(c, ...a); if (c === "copy") window.__copied.push({ text: document.activeElement?.value, r }); return r; };
    });
    await pg.evaluate(() => document.querySelectorAll("#obs-pages .menu-fold").forEach((d) => d.open = true));   // Set up in OBS
    await pg.click("#obs-pages .st-primary");
    const cp = await until(() => pg.evaluate(() => window.__copied.length ? { r: window.__copied[0].r, text: window.__copied[0].text, btn: document.querySelector("#obs-pages .st-primary").textContent } : null));
    ok(cp && cp.text === "#stage=" + P && cp.r === true && cp.btn === "Copied", `${s.name}: Copy the ending copies even when the newer clipboard call is refused`, cp && { r: cp.r, btn: cp.btn, right: cp.text === "#stage=" + P });
    ok(await pg.evaluate(() => document.querySelectorAll("body > textarea").length === 0), `${s.name}: the copy box is gone afterwards`);

    // The same links as plain text: hidden (and empty) until asked for, then selectable and fitting the screen.
    const before = await pg.evaluate(() => ({ shown: !document.querySelector("#obs-pages .st-text").hidden, filled: [...document.querySelectorAll("#obs-pages .st-text textarea")].some((t) => t.value) }));
    ok(!before.shown && !before.filled, `${s.name}: the links as text stay hidden and empty until asked for`, before);
    await pg.click("#obs-pages .st-show");
    const shown = await until(() => pg.evaluate(() => { const b = document.querySelector("#obs-pages .st-text"); return b.hidden ? null : [...b.querySelectorAll("textarea")].map((t) => t.value); }));
    ok(shown && shown.length === 4 && shown[0] === "#stage=" + P && shown[1] === "https://tavernworks.dev/overlays/link.html?hide=1#stage=" + P && shown[2] === "https://tavernworks.dev/overlays/project.html?hide=1#stage=" + P
      && shown[3] === "https://tavernworks.dev/overlays/chests.html#stage=" + P,
      `${s.name}: Show them as text gives the ending and the links in full`, shown && shown.map((v) => v.replace(P, "<pass>")));
    await pg.evaluate(() => document.querySelector("#obs-pages .st-text").scrollIntoView({ block: "center" }));
    const tf = await pg.evaluate(() => { const bad = []; for (const t of document.querySelectorAll("#obs-pages .st-text textarea")) { const r = t.getBoundingClientRect();
      if (r.right > innerWidth + 1 || r.left < -1) bad.push("off screen"); if (r.height < 44) bad.push("short " + r.height); if (t.scrollWidth > t.clientWidth + 1) bad.push("scrolls sideways"); if (!t.readOnly) bad.push("editable"); }
      return { bad, hscroll: document.documentElement.scrollWidth > innerWidth }; });
    ok(!tf.bad.length && !tf.hscroll, `${s.name}: the text fields fit and are big enough to tap`, tf);
    await pg.tap?.("#obs-pages .st-text textarea >> nth=1").catch(() => pg.click("#obs-pages .st-text textarea >> nth=1"));
    const sel = await pg.evaluate(() => { const t = document.querySelectorAll("#obs-pages .st-text textarea")[1]; return t.selectionStart === 0 && t.selectionEnd === t.value.length && t.value.length > 0; });
    ok(sel, `${s.name}: tapping a link selects all of it`);
    const f2 = await fits(pg, "obs-pages");
    ok(!f2.bad.length && !f2.hscroll, `${s.name}: Pages still fits with the text open`, f2);
    if (SHOTS) await pg.screenshot({ path: `${SHOTS}/stage-text-${s.name}.png` });
    await pg.evaluate(() => [...document.querySelectorAll("#obs-pages > button")].find((b) => b.textContent === "Close").click());
    await pg.evaluate(() => document.getElementById("btn-stage").click());
    const reopened = await pg.evaluate(() => ({ shown: !document.querySelector("#obs-pages .st-text").hidden, filled: [...document.querySelectorAll("#obs-pages .st-text textarea")].some((t) => t.value) }));
    ok(!reopened.shown && !reopened.filled, `${s.name}: closing Pages hides the links again`, reopened);
    await pg.evaluate(() => { if (!document.getElementById("obs-pages").hidden) document.getElementById("btn-stage").click(); });

    // The Auto-Mod card's command, as plain text beside its copy button.
    await pg.evaluate(() => window.RosinBrain.initiative._flag({ kind: "mod", user: "SpamBot99", login: "spambot99", text: "buy followers here", why: "selling followers", action: "timeout", secs: 600 }));
    const mc = await until(() => pg.evaluate(() => { const c = document.getElementById("mod-card"), l = c?.querySelector(".m-cmd"); if (!l || c.hidden) return null; l.scrollIntoView({ block: "center" });
      const r = l.getBoundingClientRect(); return { text: l.textContent, sel: getComputedStyle(l).userSelect, fits: r.right <= innerWidth + 1 && r.left >= -1, hscroll: document.documentElement.scrollWidth > innerWidth }; }));
    ok(mc && mc.text === "/timeout spambot99 600 selling followers" && mc.fits && !mc.hscroll && /all/.test(mc.sel), `${s.name}: the Auto-Mod card shows its command as text too`, mc);
    await pg.evaluate(() => [...document.querySelectorAll("#mod-card button")].find((b) => b.textContent === "Copy command").click());
    const mcopy = await until(() => pg.evaluate(() => { const b = [...document.querySelectorAll("#mod-card button")].find((b) => /Copied|Couldn't/.test(b.textContent)); return b ? b.textContent : null; }));
    ok(mcopy === "Copied: paste in chat" && (await pg.evaluate(() => window.__copied.at(-1)?.text)) === "/timeout spambot99 600 selling followers", `${s.name}: Copy command copies when the newer call is refused`, mcopy);
    await pg.evaluate(() => [...document.querySelectorAll("#mod-card button")].find((b) => b.textContent === "Ignore")?.click());

    // ⋯ → Settings → More options → Laptop key: the box starts empty, and Save checks a new key with the laptop before keeping it.
    await pg.evaluate(() => { const m = document.getElementById("more"); if (m.hidden) document.querySelector('[aria-controls="more"]').click(); window.RosinBrain.menu?.open("settings"); window.RosinBrain.menu?.tab("you"); const fd = document.getElementById("fold-settings-you"); if (fd) fd.open = true; m.scrollTop = 0; });
    const keyBox = await pg.evaluate(() => { const i = document.querySelector("#more .field input[type=password]"), b = document.querySelector("#more .key-save");
      b.scrollIntoView({ block: "nearest" }); const r = b.getBoundingClientRect(), ir = i.getBoundingClientRect();
      return { empty: i.value === "", hint: i.placeholder, btn: b.textContent, h: Math.round(r.height), fits: r.right <= innerWidth + 1 && ir.right <= innerWidth + 1, hscroll: document.documentElement.scrollWidth > innerWidth }; });
    ok(keyBox.empty && /^Saved \(ends …/.test(keyBox.hint) && keyBox.btn === "Save key" && keyBox.h >= (s.h <= 500 ? 40 : 44) && keyBox.fits && !keyBox.hscroll, `${s.name}: Laptop key has an empty box and a Save key button that fits`, keyBox);
    const keyNote = () => pg.evaluate(() => document.querySelector("#more .key-note").textContent);
    const saved = () => pg.evaluate(() => localStorage.getItem("tavernworks.gateKey"));
    await pg.fill("#more .field input[type=password]", "not a key!");
    await pg.click("#more .key-save");
    ok(/doesn't look like a laptop key/.test(await keyNote()) && (await saved()) === KEY, `${s.name}: a key with stray bits is turned down and the saved one stays`);
    if (s.name === "windows-app" || s.name === "phone") {
      await pg.fill("#more .field input[type=password]", "wrongkey000000000000");
      await pg.click("#more .key-save");
      const n = await until(async () => { const t = await keyNote(); return /wrong|Saved/.test(t) ? t : null; }, 10000);
      ok(/says that key is wrong/.test(n || "") && (await saved()) === KEY, `${s.name}: a key the laptop turns down isn't saved`, n);
    }
    await pg.fill("#more .field input[type=password]", "  " + KEY + "\n");
    await pg.press("#more .field input[type=password]", "Enter");
    const n2 = await until(async () => { const t = await keyNote(); return /Saved|wrong/.test(t) ? t : null; }, 10000);
    ok(/^Saved\. The laptop took (it|the key)/.test(n2 || "") && (await saved()) === KEY && (await pg.evaluate(() => document.querySelector("#more .field input[type=password]").value)) === "", `${s.name}: Enter with the right key saves it, checks it and clears the box`, n2);
    if (SHOTS) await pg.screenshot({ path: `${SHOTS}/key-${s.name}.png` });
    await pg.evaluate(() => { document.getElementById("btn-stage").click(); document.getElementById("obs-pages").scrollIntoView({ block: "start" }); });   // back to Pages for the checks below
    await pg.waitForTimeout(300);
    if (s.name === "pc" || s.name === "phone") {
      // Tap Flash on the link badge card; the OBS page glows.
      await link.evaluate(() => document.querySelectorAll(".ts-flash").forEach((n) => n.remove()));
      await pg.click('#obs-pages .st-page[data-page="link"] button[data-action="flash"]');
      ok(await until(async () => (await cls(link)).flash || null), `${s.name}: tapping Flash makes the link badge glow in OBS`);
    }
    if (s.name === "pc") {
      const r = await pg.evaluate(() => window.RosinBrain.stage.control({ page: "project", action: "project", value: "GuildScribe" }, "test"));
      ok(/^The project card shows GuildScribe/.test(r), "the tool puts GuildScribe on the card", r);
      ok(await until(() => proj.evaluate(() => /GuildScribe/.test(document.getElementById("name").textContent) || null)), "the card shows GuildScribe");
      const bad = await pg.evaluate(() => window.RosinBrain.stage.control({ page: "sudoku", action: "level", value: "99" }, "test"));
      ok(/^Error/.test(bad), "a wrong level is refused before it reaches OBS", bad);
      const words = await pg.evaluate(() => ["Rosin, new sudoku", "flash the screen", "show the link badge", "pause the sudoku", "hide the project card", "what's a sudoku", "new song"].map((t) => window.RosinBrain.stage.parse(t)));
      ok(JSON.stringify(words) === JSON.stringify([["sudoku", "new"], ["all", "flash"], ["link", "show"], ["sudoku", "pause"], ["project", "hide"], null, null]), "quick words map to the right page", words);
      const own = await pg.evaluate(async () => { window.RosinBrain.stageOwn.reset(); await window.RosinBrain.stage.refresh(); return window.RosinBrain.stageOwn.call({ action: "flash", page: "sudoku" }); });
      ok(/Flashed/.test(own), "Rosin's own call can flash a page", own);
      const again = await pg.evaluate(() => window.RosinBrain.stageOwn.call({ action: "flash", page: "sudoku" }));
      ok(/^Error/.test(again), "but not twice in a row", again);
    }
    await ctx.close();
  }

  // 4. A new pass: the old links stop hearing Rosin.
  const { pass: P2 } = await gate("POST", "/api/stage/pass", { renew: true });
  ok(P2 && P2 !== P, "a new pass replaces the old one");
  await wait(1500);
  const after = await gate("GET", "/api/stage");
  ok(!after.pages.link.live, "pages with the old pass drop off", after.pages.link);

  await obs.close(); await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed", e.stack); process.exit(1); });
