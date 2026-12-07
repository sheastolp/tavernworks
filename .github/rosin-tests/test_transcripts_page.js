// The voice chat transcript page (rosin/transcript/) and the transcript switches in ⋯ → Discord, in Chrome, against a gate of
// its own on 127.0.0.1:18960 and a stand-in Discord (fake_discord.js). A transcript is put in the gate's state folder
// before it starts, the way one is left after a voice chat:
//  - the link opens it at phone, Legion Go 2, PC and Windows app sizes: who talked, when, every line in order, Rosin's
//    lines marked; it fits with no sideways scrolling; Find narrows it; Copy and Save as text are there
//  - a wrong code, a cut-short link, and "Only my devices" (locked without the laptop key, open with it)
//  - ⋯ → Discord: the new switches reach the laptop, the transcript list opens the same link, and Delete removes it
// Run with the repo root served on 127.0.0.1:8099: node test_transcripts_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const F = require("./fake_discord.js");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18960", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

// ---------- a finished voice chat, as the laptop keeps it ----------
const state = fs.mkdtempSync(path.join(os.tmpdir(), "txpage-"));
fs.mkdirSync(path.join(state, "discord-transcripts"), { recursive: true });
const ID = "0123456789abcdef", PEEK = "fedcba9876543210fedcba9876543210";
const start = Date.now() - 50 * 60000;
const people = ["Ann", "Bartholomew the Exceedingly Long-Named Bard", "Ben"];
const lines = [];
for (let i = 0; i < 36; i++) {
  const t = start + i * 70000;
  if (i % 4 === 3) lines.push({ at: t, name: "Rosin", text: "Aye, and the tavern fire burns low. Pull up a stool, friend.", rosin: true });
  else lines.push({ at: t, name: people[i % 3], text: i === 5 ? "Supercalifragilisticexpialidociousandthensomemorewordswithnospacesatalltoseeifitwraps." : `Line ${i}: the sudoku tonight was rough, nine by nine and no mercy.` });
}
lines.push({ at: start + 36 * 70000 + 5000, name: "Ann", text: "Anyone seen the dragon emote? That one's my favourite." });
const tx = { id: ID, peek: PEEK, guild: F.GUILD.id, channel: "600000000000000003", serverName: "Tavern", channelName: "Voice",
  start, last: lines.at(-1).at, end: lines.at(-1).at + 10000, people: [...people, "Rosin"], lines, posted: Date.now() - 60000, tries: 1 };
fs.writeFileSync(path.join(state, "discord-transcripts", ID + ".json"), JSON.stringify(tx));
const LINK = `${SITE}/rosin/transcript/#${ID}.${PEEK}`;

const D = F.start({ restPort: 18961, gwPort: 18962, poolPort: 18963, orreryPort: 18964, answer: () => "[happy] Pull up a stool." });
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18960", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18963", OLLAMA_URL: "http://127.0.0.1:18969",
  GATE_DISCORD_API: "http://127.0.0.1:18961/api/v10", GATE_ORRERY_URL: "http://127.0.0.1:18964", GATE_TRANSCRIPT_PAGE: SITE + "/rosin/transcript/" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const api = (kind, body) => fetch(GATE + "/api/" + kind, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const voice = async () => (await api("sync")).discord?.voice || {};

async function device(browser, { w, h, mob, ua, key = true }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/api/chat" || u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no"}' });
    try { return r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort(); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(([KEY, key]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    if (key) localStorage.setItem("tavernworks.gateKey", KEY);
    localStorage.setItem("rosin.web.voiceOn", "false"); localStorage.setItem("rosin.web.init.level", "0"); localStorage.setItem("rosin.web.chatter", "false");
  }, [KEY, key]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  return { ctx, page };
}
const shot = async (page, name, full) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `transcript-${name}.png`), fullPage: !!full }); };
const pageText = (page) => page.evaluate(() => document.body.innerText);
async function viewerFits(page) {
  return page.evaluate(() => {
    const bad = [];
    for (const b of document.querySelectorAll("button, input")) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if (x.height < 44) bad.push((b.textContent || b.tagName) + " short " + x.height);
    }
    for (const p of document.querySelectorAll(".turn p, h1, .meta")) if (p.getBoundingClientRect().right > innerWidth + 1) bad.push("text runs off: " + p.textContent.slice(0, 30));
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
async function panelFits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("discord"), bad = [];
    for (const b of m.querySelectorAll("button, select, input, a.dc-button")) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT" || b.tagName === "A") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    // ---------- the transcript page at every size ----------
    const SIZES = [{ name: "phone", w: 412, h: 915, mob: true, ua: PHONE }, { name: "phone-landscape", w: 915, h: 412, mob: true, ua: PHONE },
      { name: "Legion-Go-2", w: 1920, h: 1200, ua: LEGION }, { name: "Legion-Go-2-portrait", w: 1200, h: 1920, ua: LEGION },
      { name: "PC", w: 1366, h: 768 }, { name: "Windows-app", w: 1024, h: 700, ua: LEGION }];
    for (const s of SIZES) {
      const { ctx, page } = await device(browser, { ...s, key: false });
      await page.goto(LINK);
      ok(await until(() => page.evaluate(() => document.querySelectorAll("#lines .turn").length > 0)), `${s.name}: the transcript opens from its link`);
      const t = await pageText(page);
      ok(/#Voice in Tavern/.test(t), `${s.name}: says which channel and server`, t.slice(0, 200));
      ok(/Talking: Ann, Bartholomew the Exceedingly Long-Named Bard, Ben, Rosin/.test(t), `${s.name}: says who talked`);
      ok(/to .* \(\d+ min\)/.test(t), `${s.name}: says when it ran and for how long`);
      ok(/Line 0: the sudoku/.test(t) && /dragon emote/.test(t), `${s.name}: first and last lines are there`);
      ok(await page.evaluate(() => document.querySelectorAll("#lines .turn.rosin").length === 9), `${s.name}: Rosin's lines are marked as Rosin's`);
      ok(/deleted on/.test(t), `${s.name}: says when it'll be deleted`);
      const f = await viewerFits(page); ok(!f.bad.length && !f.hscroll, `${s.name}: fits with no sideways scrolling, buttons easy to tap`, JSON.stringify(f));
      await shot(page, s.name);
      if (s.name === "phone") {
        await shot(page, "phone-full", true);
        await page.fill("#find", "dragon");
        ok(await until(() => page.evaluate(() => document.querySelectorAll("#lines .turn").length === 1 && !!document.querySelector("#lines mark"))), "phone: Find narrows it to the matching line and marks the word");
        await shot(page, "phone-find");
        await page.fill("#find", "nothing like this");
        ok(await until(() => page.evaluate(() => /Nothing matches that/.test(document.getElementById("lines").innerText))), "phone: Find says when nothing matches");
        await page.fill("#find", "");
        const dl = page.waitForEvent("download", { timeout: 5000 }).catch(() => null);
        await page.click("#save");
        const file = await dl;
        const body = file ? fs.readFileSync(await file.path(), "utf8") : "";
        ok(/^#Voice in Tavern/.test(body) && /\] Rosin: Aye, and the tavern fire/.test(body) && body.split("\n").length === lines.length + 2, "phone: Save as text gives every line with times and names", body.slice(0, 120));
        ok(await page.evaluate(() => /Copy/.test(document.getElementById("copy").textContent)), "phone: Copy is there");
        ok(await page.evaluate(() => document.querySelector('meta[name="robots"]')?.content.includes("noindex") && document.querySelector('meta[name="referrer"]')?.content === "no-referrer"), "the page keeps out of search engines and sends no referrer");
      }
      ok(!page.errors.length, `${s.name}: no page errors`, page.errors.join(" | "));
      await ctx.close();
    }
    // ---------- links that don't work ----------
    {
      const { ctx, page } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, key: false });
      await page.goto(`${SITE}/rosin/transcript/#${ID}.${"0".repeat(32)}`);
      ok(await until(async () => /This transcript isn't here/.test(await pageText(page))), "a wrong code: says the transcript isn't here");
      ok(!(await pageText(page)).includes("sudoku"), "and shows none of it");
      await shot(page, "wrong-code");
      ok(!page.errors.length, "no page errors on a wrong code", page.errors.join(" | "));
      const cut = await ctx.newPage(); cut.errors = []; cut.on("pageerror", (e) => cut.errors.push(e.message));
      await cut.goto(`${SITE}/rosin/transcript/#${ID}`);
      ok(await until(async () => /This link isn't complete/.test(await pageText(cut))), "a cut-short link: says to copy the whole link");
      ok(!cut.errors.length, "no page errors on a cut-short link", cut.errors.join(" | "));
      await ctx.close();
    }

    // ---------- ⋯ → Discord: the switches and the list ----------
    const linked = await api("discord/link", { token: F.TOKEN });
    ok(linked.linked, "the stand-in bot is linked", JSON.stringify(linked).slice(0, 200));
    ok(await until(async () => (await voice()).tx === true), "the laptop reports the transcript settings");
    const v0 = await voice();
    ok(v0.auto === true && v0.notice === true && v0.txOpen === "link" && v0.keepDays === 30 && v0.transcripts === 1, "defaults: joins on its own, writes, says so, anyone with the link, 30 days", JSON.stringify(v0));
    const { ctx, page } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE });
    await page.goto(SITE + "/rosin/");
    await page.evaluate(() => document.getElementById("wake")?.click());
    await page.waitForTimeout(800);
    await page.evaluate(() => { if (document.getElementById("discord").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-discord").click(); } });
    ok(await until(() => page.evaluate(() => /Join voice on its own/.test(document.getElementById("discord").innerText))), "panel: shows Join voice on its own");
    const box = (re) => page.evaluate((src) => { const l = [...document.querySelectorAll("#discord label")].find((x) => new RegExp(src).test(x.textContent)); return l?.querySelector("input")?.checked; }, re);
    const tick = (re) => page.evaluate((src) => [...document.querySelectorAll("#discord label")].find((x) => new RegExp(src).test(x.textContent)).querySelector("input").click(), re);
    ok(await box("Join voice on its own") === true && await box("Write down what's said") === true && await box("Tell the channel") === true, "panel: the three ticks match the laptop");
    ok(/1 transcript kept/.test(await page.evaluate(() => document.getElementById("discord").innerText)), "panel: says how many transcripts are kept");
    let f = await panelFits(page); ok(!f.bad.length && !f.hscroll, "panel: fits and is easy to tap on a phone", JSON.stringify(f));
    await page.evaluate(() => [...document.querySelectorAll("#discord label")].find((x) => /Join voice on its own/.test(x.textContent)).scrollIntoView({ block: "start" }));
    await shot(page, "panel-phone");
    await tick("Join voice on its own");
    ok(await until(async () => (await voice()).auto === false), "panel: untick Join voice on its own, and the laptop stops joining by itself");
    await tick("Join voice on its own");
    ok(await until(async () => (await voice()).auto === true), "panel: and back on");
    await tick("Tell the channel");
    ok(await until(async () => (await voice()).notice === false), "panel: the channel notice can be switched off");
    await tick("Tell the channel");
    await page.locator("#discord select").filter({ has: page.locator('option[value="key"]') }).selectOption("key");
    ok(await until(async () => (await voice()).txOpen === "key"), "panel: Only my devices reaches the laptop");
    await page.locator("#discord select").filter({ has: page.locator('option[value="90"]') }).selectOption("90");
    ok(await until(async () => (await voice()).keepDays === 90), "panel: keep for 90 days reaches the laptop");
    await tick("Write down what's said");
    ok(await until(async () => (await voice()).tx === false), "panel: transcripts can be switched off");
    ok(await page.evaluate(() => [...document.querySelectorAll("#discord .dc-txopts")].every((x) => !x.offsetParent)), "panel: and their options tuck away");
    await tick("Write down what's said");
    ok(await until(async () => (await voice()).tx === true), "panel: and back on");

    // "Only my devices": locked without the key, open on Sheamus's own device.
    {
      const other = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, key: false });
      await other.page.goto(LINK);
      ok(await until(async () => /This one is private/.test(await pageText(other.page))), "Only my devices: someone else's phone is told it's private");
      ok(!(await pageText(other.page)).includes("sudoku"), "and sees none of it");
      await shot(other.page, "private");
      await other.ctx.close();
      const mine = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE });
      await mine.page.goto(LINK);
      ok(await until(() => mine.page.evaluate(() => document.querySelectorAll("#lines .turn").length > 0)), "Only my devices: Sheamus's own device (with the laptop key) still opens it");
      ok(!mine.page.errors.length, "no page errors with the key", mine.page.errors.join(" | "));
      await mine.ctx.close();
    }

    // The list, its link, and Delete.
    await page.evaluate(() => [...document.querySelectorAll("#discord button")].find((b) => b.textContent === "Show transcripts").click());
    ok(await until(() => page.evaluate(() => /#Voice in Tavern/.test(document.querySelector("#discord .dc-tx")?.innerText || ""))), "panel: Show transcripts lists it");
    const t = await page.evaluate(() => document.querySelector("#discord .dc-tx").innerText);
    ok(/37 lines, Ann, Bartholomew/.test(t), "panel: with its length and who talked", t);
    ok(await page.evaluate((LINK) => [...document.querySelectorAll("#discord .dc-tx a")].some((a) => a.href === LINK && a.target === "_blank"), LINK), "panel: Open goes to the same link Rosin posted");
    f = await panelFits(page); ok(!f.bad.length && !f.hscroll, "panel: the list fits and is easy to tap", JSON.stringify(f));
    await page.evaluate(() => document.querySelector("#discord .dc-tx").scrollIntoView({ block: "center" }));
    await shot(page, "panel-list-phone");
    page.once("dialog", (dlg) => dlg.accept());
    await page.evaluate(() => [...document.querySelectorAll("#discord .dc-tx button")].find((b) => b.textContent === "Delete").click());
    ok(await until(() => page.evaluate(() => /No transcripts yet/.test(document.querySelector("#discord .dc-tx").innerText))), "panel: Delete removes it from the list");
    ok(!fs.existsSync(path.join(state, "discord-transcripts", ID + ".json")), "and from the laptop");
    const gone = await fetch(`${GATE}/api/discord/transcript?id=${ID}&peek=${PEEK}`).then((r) => r.status);
    ok(gone === 404, "and its link stops working", gone);
    ok(!page.errors.length, "panel: no page errors", page.errors.join(" | "));
    // The panel at the bigger sizes.
    for (const s of [{ name: "Legion-Go-2", w: 1920, h: 1200, ua: LEGION }, { name: "PC", w: 1366, h: 768 }, { name: "Windows-app", w: 1024, h: 700, ua: LEGION }]) {
      const d = await device(browser, s);
      await d.page.goto(SITE + "/rosin/");
      await d.page.evaluate(() => document.getElementById("wake")?.click());
      await d.page.waitForTimeout(800);
      await d.page.evaluate(() => { if (document.getElementById("discord").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-discord").click(); } });
      ok(await until(() => d.page.evaluate(() => /Join voice on its own/.test(document.getElementById("discord").innerText))), `${s.name}: the panel shows the voice switches`);
      f = await panelFits(d.page); ok(!f.bad.length && !f.hscroll, `${s.name}: the panel fits and is easy to tap`, JSON.stringify(f));
      await d.page.evaluate(() => [...document.querySelectorAll("#discord label")].find((x) => /Join voice on its own/.test(x.textContent)).scrollIntoView({ block: "center" }));
      await shot(d.page, "panel-" + s.name);
      ok(!d.page.errors.length, `${s.name}: no page errors`, d.page.errors.join(" | "));
      await d.ctx.close();
    }
    await ctx.close();
  } catch (e) { fail++; console.log("FAIL threw", e.stack); }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) console.log("--- gate log ---\n" + glog.slice(-3000));
  await browser.close(); gate.kill(); D.stop();
  process.exit(fail ? 1 : 0);
})();
