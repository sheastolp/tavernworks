// Rosin and the Bitaxe miner on Rosin's page (rosin-miner.js), with a gate of its own on 127.0.0.1:18998 and a stand-in
// miner. Run with the repo root served on 127.0.0.1:8099: node test_miner_page.js
require("./phones_standalone.js");
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const { startMiner } = require("./fake_bitaxe.js");
const SHOTS = process.env.SHOTS, SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18998", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, (typeof x === "string" ? x : JSON.stringify(x) || "").slice(0, 900))); };
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const state = fs.mkdtempSync(path.join(os.tmpdir(), "minerpage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18998", GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: SITE,
  STATE_DIRECTORY: state, GATE_POOL_URL: "off", GATE_MINER_PORT: "18999", GATE_MINER_LOOPBACK: "1" }, stdio: "ignore" });
process.on("exit", () => { try { gate.kill("SIGKILL"); } catch {} });
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
async function device(browser, { w, h, mob, name = "Sheamus", asks }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob, userAgent: mob ? PHONE : undefined });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      const b = JSON.parse(r.request().postData() || "{}"); asks.push(b);
      const ran = b.messages.some((m) => m.role === "tool"), tool = (a) => ({ content: "", tool_calls: [{ function: { name: "miner_control", arguments: a } }] });
      const u1 = lastUser(b);
      const message = !ran && /quieter/.test(u1) ? tool({ action: "tune", mhz: 490, mv: 1100 }) : !ran && /overclock/.test(u1) ? tool({ action: "tune", mhz: 690, mv: 1250 }) : { content: "[happy] Aye." };
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 60000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.addInitScript(require("./live_init.js"));
  await ctx.addInitScript(([KEY, name]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    for (const [k, v] of Object.entries({ voiceOn: false, name, model: "qwen3.5:test", chatter: false, "init.level": 0 })) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, name]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { fail++; console.log("FAIL page error", e.message); });
  page.on("dialog", (d) => { page.lastDialog = d.message(); return page.sayNo ? d.dismiss() : d.accept(); });
  await page.goto(SITE + "/rosin/");
  await page.evaluate(() => document.getElementById("wake")?.click());
  return { ctx, page };
}
const openPanel = (p) => p.evaluate(() => { if (document.getElementById("miner").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-miner").click(); } });
const text = (p) => p.evaluate(() => document.getElementById("miner").innerText);
const said = (p) => p.evaluate(() => window.RosinBrain._hooks.history().filter((m) => m.role === "assistant").at(-1)?.content || "");
const fits = (p) => p.evaluate(() => { const bad = []; for (const b of document.querySelectorAll("#miner button, #miner select, #miner input")) { if (!b.offsetParent) continue; const x = b.getBoundingClientRect(); if (x.right > innerWidth + 1 || x.left < -1 || x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.type).slice(0, 25) + " " + Math.round(x.height)); } return document.documentElement.scrollWidth > innerWidth ? [...bad, "page scrolls sideways"] : bad; });
const shot = (p, n) => SHOTS && p.screenshot({ path: path.join(SHOTS, `miner-${n}.png`) });
(async () => {
  const M = await startMiner(18999);
  const browser = await PW.chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    const asks = [], { page: p } = await device(browser, { w: 412, h: 915, mob: true, asks });
    await until(() => p.evaluate(() => window.RosinBrain._hooks.ready() && window.RosinBrain._hooks.gateHas("miner")));
    await openPanel(p);
    ok(await until(async () => /isn't set up yet/.test(await text(p))), "the panel says it isn't set up", await text(p));
    ok(await p.locator("#miner button", { hasText: "Find my Bitaxe" }).isVisible(), "and the setup is open");
    ok(!(await fits(p)).length, "phone: setup fits", await fits(p)); await shot(p, "phone-setup");
    await p.locator("#miner input[type=text]").fill("127.0.0.1");
    await p.locator("#miner button", { hasText: /^Save$/ }).click();
    ok(await until(async () => /mining at 1\.07 TH\/s, chip at 58\.5 °C, using 17\.6 watts/.test(await text(p))), "linked, the numbers show", await text(p));
    ok(!(await fits(p)).length, "phone: the panel fits", await fits(p)); await shot(p, "phone");

    await p.evaluate(() => window.RosinBrain.say("Rosin, pause the miner"));
    ok(await until(() => M.info.miningPaused) && await until(async () => /paused/.test(await said(p))), "\"Rosin, pause the miner\" pauses it at once", await said(p));
    await p.evaluate(() => window.RosinBrain.say("hey Rosin, how's my bitaxe doing?"));
    ok(await until(async () => /The Bitaxe is paused/.test(await said(p))), "\"how's my bitaxe doing\" gives the real state", await said(p));
    await p.evaluate(() => window.RosinBrain.say("resume the miner please"));
    ok(await until(() => !M.info.miningPaused), "\"resume the miner please\"");
    ok(asks.length === 0, "none of those needed the model", asks.length);
    const parsed = await p.evaluate(() => ["pause", "pause the music", "stop mining", "how's the weather", "start the game", "go mining", "what's a miner", "pause bitcoin mining"].map((t) => window.RosinBrain.miner._parse(t)));
    ok(JSON.stringify(parsed) === JSON.stringify([null, null, null, null, null, null, null, "pause"]), "music and Minecraft words aren't taken for the miner", parsed);

    await until(() => p.evaluate(() => !window.RosinBrain._hooks.busy()));
    await p.evaluate(() => window.RosinBrain.say("make my bitaxe run quieter and cooler"));
    ok(await until(() => M.info.frequency === 490 && M.info.coreVoltage === 1100), "Rosin's tool turns the clock down", M.info);
    ok(asks[0].tools.some((t) => t.function.name === "miner_control") && /1\.07 TH\/s/.test(JSON.stringify(asks[0].messages)), "the model had the tool and the live numbers");
    await until(() => p.evaluate(() => !window.RosinBrain._hooks.busy()));
    await p.evaluate(() => window.RosinBrain.say("overclock my bitaxe as far as it goes"));
    ok(await until(() => asks.some((b) => b.messages.some((m) => m.role === "tool" && /past stock/.test(m.content)))) && M.info.frequency === 490, "Rosin can't overclock it", M.info);
    await until(() => p.evaluate(() => !window.RosinBrain._hooks.busy()));
    const n = M.calls.length, k = asks.length;
    await p.evaluate(() => window.RosinBrain.ask("pause the miner", { fromChat: true, who: "viewer" }));
    await until(() => asks.length > k, 5000);
    ok(M.calls.length === n && asks.length > k && !(asks.at(-1).tools || []).some((t) => t.function.name === "miner_control"), "a Twitch viewer can't touch it, and the model gets no tool for them");

    const sel = (l) => p.locator("#miner label.field", { hasText: l }).locator("select");
    await until(async () => (await sel("Clock").inputValue()) === "490");
    await sel("Clock").selectOption("600"); p.sayNo = true;
    await p.locator("#miner button", { hasText: "Set clock and voltage" }).click();
    ok(/past stock/.test(p.lastDialog || "") && M.info.frequency === 490, "past stock asks first, and No changes nothing", p.lastDialog);
    p.sayNo = false; await p.locator("#miner button", { hasText: "Set clock and voltage" }).click();
    ok(await until(() => M.info.frequency === 600), "Yes sets it");
    await sel("Fan").selectOption("70"); ok(await until(() => M.info.manualFanSpeed === 70 && M.info.autofanspeed === 0), "the fan by hand");

    for (const [name, w, h, mob] of [["phone-sideways", 915, 412, true], ["legion", 1280, 800], ["pc", 1920, 1080]]) {
      const d = await device(browser, { w, h, mob, asks: [] }); await openPanel(d.page);
      ok(await until(async () => /mining at/.test(await text(d.page))) && !(await fits(d.page)).length, `${name}: linked there too, and it fits`, await fits(d.page));
      await shot(d.page, name); await d.ctx.close();
    }
    await fetch(GATE + "/api/sync", { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ from: "test", set: { name: "Bob" } }) });   // the name syncs between devices
    const g = await device(browser, { w: 412, h: 915, mob: true, name: "Bob", asks: [] });
    await until(() => g.page.evaluate(() => window.RosinBrain._hooks.gateHas("miner")));
    ok(await until(() => g.page.evaluate(() => document.getElementById("btn-miner").hidden)), "someone else's name: no miner button");
  } catch (e) { fail++; console.log("FAIL", e.stack); }
  await browser.close(); console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
