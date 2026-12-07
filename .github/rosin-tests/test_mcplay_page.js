// Rosin plays Minecraft, on Rosin's page (rosin-mc-play.js) and the OBS overlay (overlays/minecraft.html), with a gate
// of its own on 127.0.0.1:18985, Rosin's real player (local-ai/gate/minecraft) and a stand-in Minecraft server
// (flying-squid). Sheamus, Dec 6: "I want rosin to be able to play minecraft on stream. With its own commentary".
//  - ⋯ → Stream → Rosin's Minecraft: add the server, tick Rosin plays, and Rosin joins the world as its own player;
//  - what happens in the game becomes one line of Rosin's own commentary, said by one device only (two are open);
//  - Rosin can pick what to do with its minecraft_play tool (here: say something in the game's chat), and every reply
//    knows it's playing; "Rosin, stop playing Minecraft" makes it leave;
//  - the panel fits, with tap-sized controls, at phone, Legion Go 2 (both ways), PC and phone-sideways sizes;
//  - the overlay shows Rosin's view, its hearts and what it's doing, with the stage pass from the copied link.
// Run with the repo root served on 127.0.0.1:8099: node test_mcplay_page.js
require("./phones_standalone.js");
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18985", KEY = "testkey1234567890", MC = 25612;
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const isCommentary = (b) => /what just happened in the Minecraft game you're playing yourself/.test(lastUser(b));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcplaypage-"));
fs.writeFileSync(path.join(dir, "server.js"), `
const mc = require(${JSON.stringify(require.resolve("flying-squid"))});
mc.createMCServer({ motd: "test", port: ${MC}, "max-players": 10, "online-mode": false, logging: false, gameMode: 0, difficulty: 1,
  generation: { name: "diamond_square", options: { worldHeight: 80 } }, kickTimeout: 10000, plugins: {}, modpe: false,
  "view-distance": 4, "player-list-text": { header: "x", footer: "y" }, "everybody-op": true, "max-entities": 50, version: "1.16.5" });
`);
const mcs = spawn(process.execPath, [path.join(dir, "server.js")], { stdio: "ignore" });
const state = path.join(dir, "state"); fs.mkdirSync(state);
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18985", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", GATE_MC_VIEW_PORT: "18986" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
process.on("exit", () => { for (const p of [gate, mcs]) try { p.kill("SIGKILL"); } catch {} try { execFileSync("pkill", ["-f", "minecraft/player.mjs"]); } catch {} });
const gapi = (p, body) => fetch(GATE + p, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

// The page's model: commentary gets a line; "say hi in minecraft" gets the minecraft_play tool, then a line.
function reply(b) {
  const u = lastUser(b), toolsDone = (b.messages || []).some((m) => m.role === "tool");
  if (/say hi in minecraft/i.test(u) && !toolsDone)
    return { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "minecraft_play", arguments: { action: "say", text: "hello from the test" } } }] } };
  if (isCommentary(b)) return { message: { content: "[excited] Fresh world, fresh trees. Let's see what's out there." } };
  return { message: { content: "[happy] Aye." } };
}
async function device(browser, { w, h, mob, ua, asks, seed = {} }) {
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
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", model: "qwen3.5:test", chatter: false, "init.level": 0, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + "/rosin/");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
const openPanel = (pg) => pg.evaluate(() => { if (document.getElementById("mcplay").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-mcplay").click(); } });
const panelText = (pg) => pg.evaluate(() => document.getElementById("mcplay").innerText);
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("mcplay"), bad = [];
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
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `mcplay-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ["--no-sandbox", "--no-zygote", "--disable-gpu"] } : { args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await until(async () => { try { execFileSync("bash", ["-c", `exec 3<>/dev/tcp/127.0.0.1/${MC}`], { stdio: "ignore" }); return true; } catch { return false; } }, 60000);

    // ---------- phone: add the server, tick Rosin plays ----------
    const asks = [], asks2 = [];
    const { ctx, page: p } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, asks });
    await openPanel(p);
    ok(await until(async () => /Rosin plays Minecraft as its own player/.test(await panelText(p)) && /isn't playing/.test(await panelText(p))), "phone: ⋯ → Rosin's Minecraft says Rosin isn't playing yet", await panelText(p));
    ok(await p.evaluate(() => document.querySelector('[data-group="stream"] #btn-mcplay, #btn-mcplay')?.textContent) === "Rosin's Minecraft", "phone: the button is Rosin's Minecraft");
    let f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: the panel fits and is big enough to tap", JSON.stringify(f));
    await shot(p, "phone-off");
    // Bedrock comes first (Sheamus: "I want it to play bedrock"): a server, his Realm or his world as a friend.
    const fieldOf = (name) => p.locator("#mcplay label.field", { has: p.locator("span", { hasText: new RegExp("^" + name + "$") }) });
    ok(await fieldOf("Game").locator("select").inputValue() === "bedrock" && await fieldOf("Join").isVisible() && await fieldOf("Server").isVisible() && !(await fieldOf("Realm").isVisible()) && await fieldOf("Stream view").evaluate((n) => !n.hidden),
      "phone: Bedrock by default, joining a server, with the 3D view choice");
    ok(await fieldOf("Sign-in").locator("select").inputValue() === "microsoft" && /ArchScarf/.test(await fieldOf("Sign-in").locator("select").evaluate((n) => n.selectedOptions[0].text)) && await fieldOf("Rosin's name in the game").evaluate((n) => n.hidden) && /plays as ArchScarf/.test(await panelText(p)),
      "phone: Rosin signs in as ArchScarf by default, so there's no name to type");
    await fieldOf("Join").locator("select").selectOption("realm");
    ok(await fieldOf("Realm").isVisible() && !(await fieldOf("Server").isVisible()) && /its own Microsoft account/.test(await panelText(p)), "phone: a Realm asks for the Realm, and says Rosin needs its own account");
    f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: the Realm choices fit and are big enough to tap", JSON.stringify(f));
    await shot(p, "phone-realm");
    await fieldOf("Join").locator("select").selectOption("server");
    // This test's stand-in server is a Java one.
    await fieldOf("Game").locator("select").selectOption("java");
    ok(!(await fieldOf("Join").isVisible()) && await fieldOf("Stream view").evaluate((n) => !n.hidden), "phone: Java has no Join, and has the 3D view choice (under More Minecraft options)");
    await fieldOf("Server").locator("input").fill("127.0.0.1:" + MC);
    await p.evaluate(() => document.querySelectorAll("#mcplay details.menu-fold").forEach((d) => { d.open = true; }));   // Sign-in is under More Minecraft options
    await fieldOf("Sign-in").locator("select").selectOption("offline");   // the stand-in server has no sign-in
    await fieldOf("Rosin's name in the game").locator("input").fill("RosinPlays");
    await p.locator("#mcplay button", { hasText: "Save" }).click();
    ok(await until(async () => /Saved\./.test(await panelText(p))), "phone: Save keeps the server on the laptop", await panelText(p));
    let s = await gapi("/api/mcplay");
    ok(s.settings.edition === "java" && s.settings.host === "127.0.0.1" && s.settings.port === MC && s.settings.name === "RosinPlays", "the laptop has the server and Rosin's name", s.settings);

    // A second device (the Legion Go 2) is open too: only one of them may comment on each moment.
    const { ctx: ctx2, page: l } = await device(browser, { w: 1280, h: 800, ua: LEGION, asks: asks2 });
    await wait(1500);
    await p.locator("#mcplay label.chk", { hasText: "Rosin plays" }).locator("input").check();
    ok(await until(async () => /In 127\.0\.0\.1:25612 as RosinPlays/.test(await panelText(p)), 60000), "phone: Rosin joins the world as its own player", await panelText(p) + "\n" + glog.slice(-1500));
    ok(await until(() => [...asks, ...asks2].some(isCommentary), 30000), "Rosin comments on joining the world", JSON.stringify([...asks, ...asks2].map(lastUser)).slice(0, 800));
    await wait(6000);
    const lines = [...asks, ...asks2].filter((b) => isCommentary(b) && /joined the world/.test(lastUser(b)));
    ok(lines.length === 1, "only one device says that line", lines.length);
    const said = (pg) => pg.evaluate(() => window.RosinBrain._hooks.history().some((m) => m.role === "assistant" && /Fresh world/.test(String(m.content || ""))));
    ok((await said(asks.includes(lines[0]) ? p : l)) && !(await said(asks.includes(lines[0]) ? l : p)), "the line is in the chat of the device that said it, and only there");
    const c = lines[0] ? lastUser(lines[0]) : "";
    ok(/RosinPlays/.test(c) && /health \d+\/20/.test(c) && /minecraft_play/.test(c), "the cue gives Rosin its name in the game, how it's doing and its tool", c.slice(0, 600));
    ok((lines[0]?.tools || []).some((t) => t.function?.name === "minecraft_play"), "minecraft_play goes with the request", JSON.stringify((lines[0]?.tools || []).map((t) => t.function?.name)));

    // ---------- Rosin uses its tool; replies know it's playing ----------
    await p.evaluate(() => window.RosinBrain.say("Rosin, say hi in minecraft"));
    ok(await until(async () => (await gapi("/api/sync")).mcplay.events.some((e) => e.kind === "said" && /hello from the test/.test(e.text)), 20000), "Rosin's minecraft_play tool types in the game's chat");
    const mine = asks.filter((b) => /say hi in minecraft/i.test(lastUser(b)));
    ok(mine.length && /playing Minecraft as your own player/.test(JSON.stringify(mine[0].messages)), "a reply's note says Rosin is playing Minecraft", JSON.stringify(mine[0]?.messages || []).slice(-600));
    ok(mine.length && /You're playing Minecraft right now as your own player, gamertag RosinPlays,/.test(mine[0].messages[0].content), "the system prompt tells Rosin it's playing, under its name in the game, and how to use the tool");
    await p.locator("#mcplay button", { hasText: "Stay" }).click();
    ok(await until(async () => /staying put/.test(await panelText(p)), 15000), "phone: Stay tells Rosin to stay put", await panelText(p));
    f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: the panel still fits while Rosin plays", JSON.stringify(f));
    await shot(p, "phone-playing");

    // ---------- sizes ----------
    for (const [name, w, h, mob, ua] of [["legion-landscape", 1280, 800, false, LEGION], ["legion-portrait", 800, 1280, false, LEGION], ["pc", 1600, 900, false, undefined], ["phone-sideways", 915, 412, true, PHONE]]) {
      const { ctx: c3, page: q } = await device(browser, { w, h, mob, ua, asks: [] });
      await openPanel(q);
      await until(async () => /In 127\.0\.0\.1/.test(await panelText(q)), 15000);
      const ff = await fits(q);
      ok(!ff.bad.length && !ff.hscroll, `${name}: the panel fits and is big enough to tap`, JSON.stringify(ff));
      await shot(q, name);
      await c3.close();
    }

    // ---------- the overlay ----------
    const stage = (await gapi("/api/stage/pass", {})).pass;
    await p.evaluate(() => { window.__copied = ""; const B = window.RosinBrain._hooks; const was = B.copy; B.copy = async (t) => { window.__copied = t; return true; }; });
    await p.evaluate(() => document.querySelectorAll("#mcplay details.menu-fold").forEach((d) => { d.open = true; }));
    await p.locator("#mcplay button", { hasText: "Copy the Minecraft link" }).click();
    const copied = await p.evaluate(async () => { for (let i = 0; i < 40 && !window.__copied; i++) await new Promise((r) => setTimeout(r, 100)); return window.__copied; });
    ok(copied === `${SITE}/overlays/minecraft.html#stage=${stage}`, "phone: Copy the Minecraft link gives the overlay with the stage pass", copied);
    const octx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await octx.route(TAILNET + "/**", async (r) => {
      const u = new URL(r.request().url());
      try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, headers: { ...r.request().headers(), origin: SITE }, timeout: 20000 }) }); } catch { return r.abort().catch(() => {}); }
    });
    const o = await octx.newPage();
    o.on("pageerror", (e) => console.log("OVERLAY ERROR", e.message));
    await o.goto(`${SITE}/overlays/minecraft.html#stage=${stage}`);
    ok(await until(() => o.evaluate(() => !document.getElementById("hud").classList.contains("off") && document.querySelectorAll("#hearts svg").length === 10), 15000), "overlay: Rosin's hearts show while it plays");
    ok(await o.evaluate(() => document.getElementById("who").textContent) === "RosinPlays", "overlay: with Rosin's name in the game");
    ok(await until(() => o.evaluate(() => /\/mc\/view\//.test(document.getElementById("view").src || "")), 10000), "overlay: Rosin's view is loading behind the pass");
    ok(!/#stage=/.test(o.url()), "overlay: the pass is taken out of the address");
    await wait(2500);
    if (SHOTS) await o.screenshot({ path: path.join(SHOTS, "mcplay-overlay.png") });

    // ---------- "Rosin, stop playing Minecraft" ----------
    await p.evaluate(() => window.RosinBrain.say("Rosin, stop playing Minecraft"));
    ok(await until(async () => (await gapi("/api/mcplay")).settings.on === false, 10000), "\"Rosin, stop playing Minecraft\" switches it off");
    ok(await until(() => o.evaluate(() => document.getElementById("hud").classList.contains("off") && document.getElementById("view").classList.contains("off")), 15000), "overlay: everything fades out once Rosin leaves");
    ok(await until(async () => /isn't playing/.test(await panelText(p)), 15000), "phone: the panel says Rosin isn't playing", await panelText(p));
    await Promise.all([ctx.close(), ctx2.close(), octx.close()]);
  } catch (e) { fail++; console.log("FAIL", e.stack || e.message); console.log(glog.slice(-3000)); }
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
