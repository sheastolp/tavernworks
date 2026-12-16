// Rosin plays Slay the Spire, on Rosin's page (rosin-spire.js), with a gate of its own on 127.0.0.1:18995, Rosin's real
// bridge (local-ai/gate/spire/rosin-spire.mjs) and a stand-in for the game with CommunicationMod (spire_fake_game.js).
// Sheamus, Dec 14: "Give rosin the ability to play slay the spire".
//  - ⋯ → Stream → Rosin's Slay the Spire: tick Rosin plays; it waits for the game, then shows the run as it goes;
//  - what happens becomes Rosin's own commentary, said by one device only (two are open);
//  - a big choice (the card reward) is Rosin's: the model's spire_play pick is the card that's taken, and every reply
//    knows it's playing;
//  - "Copy the bridge line" gives the line for CommunicationMod's config.properties, with the gate and the spire pass;
//  - "Rosin, stop playing Slay the Spire" switches it off; the panel fits at phone, Legion Go 2 and PC sizes.
// Run with the repo root served on 127.0.0.1:8099: node test_spire_page.js
require("./phones_standalone.js");
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const { T, startGame } = require("./spire_fake_game.js");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18995", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 800) : JSON.stringify(x).slice(0, 800))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const isCommentary = (b) => /Slay the Spire run you're playing yourself/.test(lastUser(b));
const isChoice = (b) => isCommentary(b) && /Your choice now/.test(lastUser(b));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spirepage-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18995", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", GATE_SPIRE_THINK_MS: "30000", GATE_SPIRE_OVER_MS: "0" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
let game = null;
process.on("exit", () => { for (const p of [gate, game?.bridge]) try { p && p.kill("SIGKILL"); } catch {} });
const gapi = (p, body) => fetch(GATE + p, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

// The page's model: a choice gets spire_play (the card reward: Shrug It Off; anything else: option 1), then a line;
// commentary gets a line.
function reply(b) {
  const u = lastUser(b), toolsDone = (b.messages || []).some((m) => m.role === "tool");
  if (isChoice(b) && !toolsDone) {
    const shrug = /(\d+)\) Shrug It Off/.exec(u);
    return { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "spire_play", arguments: { action: "choose", option: shrug ? shrug[1] : "1", why: "block wins runs" } } }] } };
  }
  if (isCommentary(b)) return { message: { content: "[excited] Up the Spire we go, one bad decision at a time." } };
  return { message: { content: "[happy] Aye." } };
}
async function device(browser, { w, h, mob, ua, asks, desk }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      const b = JSON.parse(r.request().postData() || "{}"); asks.push(b);
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify(reply(b)) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(require("./live_init.js"));
  // the Windows app's preload: the page passes each Slay the Spire move to the app, here kept for the test to read
  if (desk) await ctx.addInitScript(() => { window.__moves = []; window.RosinDesk = { spireMove: (m) => window.__moves.push(m), minimized: () => false }; });
  await ctx.addInitScript((KEY) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", model: "qwen3.5:test", chatter: false, "init.level": 0 };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, KEY);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + "/rosin/");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
const openPanel = (pg) => pg.evaluate(() => { if (document.getElementById("spire").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-spire").click(); } });
const panelText = (pg) => pg.evaluate(() => document.getElementById("spire").innerText);
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("spire"), bad = [];
    for (const b of m.querySelectorAll("button, select, input")) {
      if (!b.offsetParent || b.type === "checkbox") continue;
      b.scrollIntoView({ block: "nearest" });
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.placeholder || b.tagName).slice(0, 30) + " off screen");
      if (x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.placeholder || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `spire-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ["--no-sandbox", "--no-zygote", "--disable-gpu"] } : { args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    const asks = [], asks2 = [];
    const { ctx, page: p } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, asks });
    await openPanel(p);
    ok(await until(async () => /Rosin plays its own run of Slay the Spire/.test(await panelText(p)) && /isn't playing/.test(await panelText(p))), "phone: ⋯ → Rosin's Slay the Spire says Rosin isn't playing yet", await panelText(p));
    ok(await p.evaluate(() => !!document.querySelector('[data-group="stream"] #btn-spire') || !!document.getElementById("btn-spire")), "phone: the button is there, with the stream things");
    let f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: the panel fits and is big enough to tap", JSON.stringify(f));
    await shot(p, "phone-off");

    // the bridge line for CommunicationMod
    await p.evaluate(() => { window.__copied = ""; window.RosinBrain._hooks.copy = async (t) => { window.__copied = t; return true; }; });
    await p.evaluate(() => document.querySelectorAll("#spire details.menu-fold").forEach((d) => { d.open = true; }));
    await p.locator("#spire button", { hasText: "Copy the bridge line" }).click();
    const copied = await p.evaluate(async () => { for (let i = 0; i < 40 && !window.__copied; i++) await new Promise((r) => setTimeout(r, 100)); return window.__copied; });
    const sp = (await gapi("/api/spire/pass", {})).pass;
    ok(copied === `command=powershell -NoProfile -ExecutionPolicy Bypass -File C:/Rosin/rosin-spire.ps1 -Gate ${TAILNET} -Pass ${sp}`, "phone: Copy the bridge line gives CommunicationMod's command, with the gate and the spire pass", copied);
    ok(await p.locator("#spire a", { hasText: "rosin-spire.ps1" }).getAttribute("href") === SITE + "/local-ai/gate/spire/rosin-spire.ps1", "phone: the bridge is there to download");

    // the Legion Go 2 is open too: only one of them may speak each moment
    const { ctx: ctx2, page: l } = await device(browser, { w: 1280, h: 800, ua: LEGION, asks: asks2, desk: true });
    await p.locator("#spire label.chk", { hasText: "Rosin plays" }).locator("input").check();
    ok(await until(async () => /Waiting for the game/.test(await panelText(p))), "phone: ticked, it waits for the game", await panelText(p));
    await p.locator("#spire label.field", { has: p.locator("span", { hasText: /^Speed$/ }) }).locator("select").selectOption("fast");
    ok(await until(async () => (await gapi("/api/spire")).settings.speed === "fast"), "phone: the speed is kept on the laptop");

    game = startGame(GATE, sp);
    ok(await until(async () => /Ironclad, Act 1, floor \d/.test(await panelText(p)), 30000), "phone: the run shows once the game is up", await panelText(p) + "\n" + game.log + glog.slice(-1500));
    ok(await until(() => T.cmds.some((c) => c.startsWith("play")), 60000), "the fight is played", T.cmds.slice(-10));
    ok(await until(() => [...asks, ...asks2].some((b) => isChoice(b) && /\d\) Shrug It Off/.test(lastUser(b))), 60000), "Rosin is asked which card to take", [...asks, ...asks2].map(lastUser).join("\n").slice(-1500));
    ok(await until(async () => (await gapi("/api/sync")).spire.events.some((e) => e.kind === "card" && /Shrug It Off/.test(e.text)), 30000), "Rosin's own spire_play pick is the card added to the deck", (await gapi("/api/sync")).spire.events.map((e) => e.text));
    if (process.env.DEBUG_SPIRE) for (const [nm, arr] of [["phone", asks], ["legion", asks2]]) for (const b of arr) console.log("ASK", nm, (lastUser(b).split("[Quiet moment]")[1] || lastUser(b)).replace(/\n/g, " "), (b.messages || []).some((m) => m.role === "tool") ? "(after tool)" : "");
    const cardAsks = [...asks, ...asks2].filter((b) => isChoice(b) && /\d\) Shrug It Off/.test(lastUser(b)) && !(b.messages || []).some((m) => m.role === "tool"));
    ok(cardAsks.length === 1, "only one device makes the choice", cardAsks.length);
    const c = cardAsks[0] ? lastUser(cardAsks[0]) : "";
    ok(/floor \d+, \d+\/80 HP/.test(c) && /spire_play/.test(c), "the cue gives Rosin how the run is going and its tool", c.slice(0, 800));
    ok((cardAsks[0]?.tools || []).some((t) => t.function?.name === "spire_play"), "spire_play goes with the request", JSON.stringify((cardAsks[0]?.tools || []).map((t) => t.function?.name)));
    ok(cardAsks[0] && /playing your own run of Slay the Spire right now/.test(cardAsks[0].messages[0].content), "the system prompt tells Rosin it's playing");
    ok(await until(() => T.died, 90000), "the run goes on to its end", T.cmds.slice(-10));
    ok(T.bad.length === 0, "the game never turned a command away", T.bad);
    const passed = await l.evaluate(() => window.__moves);
    ok(passed.some((m) => /^play \d+/.test(m.cmd) && Array.isArray(m.foes)) && passed.some((m) => m.cmd === "end"), "in the Windows app, the page passes each move on for Rosin's avatar to act out", passed.slice(0, 6));
    ok(passed.length > 8 && passed.every((m, i) => !i || m.n > passed[i - 1].n), "in order, none twice", passed.map((m) => m.n));
    ok(!(await p.evaluate(() => "__moves" in window)), "the phone (not the Windows app) passes nothing on");
    await openPanel(l);
    ok(await until(async () => /Rosin's avatar is playing along/.test(await panelText(l)), 10000), "the Windows app's panel says the avatar is playing along", await panelText(l));
    ok(!/Rosin's avatar (is|can't)/.test(await panelText(p)), "the phone's panel says nothing about an avatar", await panelText(p));
    const deaths = () => [...asks, ...asks2].filter((b) => isCommentary(b) && /Died on floor 3, to Gremlin Nob/.test(lastUser(b)) && !(b.messages || []).some((m) => m.role === "tool"));
    ok(await until(() => deaths().length, 30000), "Rosin comments on dying to the elite", [...asks, ...asks2].map(lastUser).join("\n").slice(-1500));
    await wait(5000);
    ok(deaths().length === 1, "only one device says that line", [...asks, ...asks2].map(lastUser).join("\n").slice(-1500));
    f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: the panel still fits while Rosin plays", JSON.stringify(f));
    await shot(p, "phone-playing");

    for (const [name, w, h, mob, ua] of [["legion-landscape", 1280, 800, false, LEGION], ["legion-portrait", 800, 1280, false, LEGION], ["pc", 1600, 900, false, undefined], ["phone-sideways", 915, 412, true, PHONE]]) {
      const { ctx: c3, page: q } = await device(browser, { w, h, mob, ua, asks: [] });
      await openPanel(q);
      await until(async () => /floor|Connected/.test(await panelText(q)), 15000);
      const ff = await fits(q);
      ok(!ff.bad.length && !ff.hscroll, `${name}: the panel fits and is big enough to tap`, JSON.stringify(ff));
      await shot(q, name);
      await c3.close();
    }

    await p.evaluate(() => window.RosinBrain.say("Rosin, stop playing Slay the Spire"));
    ok(await until(async () => (await gapi("/api/spire")).settings.on === false, 10000), "\"Rosin, stop playing Slay the Spire\" switches it off");
    ok(await until(async () => /isn't playing/.test(await panelText(p)), 15000), "phone: the panel says Rosin isn't playing", await panelText(p));
    await Promise.all([ctx.close(), ctx2.close()]);
  } catch (e) { fail++; console.log("FAIL", e.stack || e.message); console.log(glog.slice(-3000)); }
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
