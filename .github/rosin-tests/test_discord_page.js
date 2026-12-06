// ⋯ → Discord in Rosin's page, against a gate of its own on 127.0.0.1:18930 and a stand-in Discord (fake_discord.js):
//  - before linking: the steps and the token box; pasting the token connects, and the token never stays on the device
//  - linked: the server's channels show; ticking one makes it Rosin's hangout on the laptop; who-can-DM changes there too
//  - an @mention in Discord gets answered by the laptop, and the exchange shows under "Lately in Discord"
//  - the panel fits and is easy to tap at phone, Legion Go 2 and PC sizes, and OBS never shows it
// Run with the repo root served on 127.0.0.1:8099: node test_discord_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const F = require("./fake_discord.js");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18930", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

const D = F.start({ restPort: 18931, gwPort: 18932, poolPort: 18933, orreryPort: 18934, answer: () => "[happy] Pull up a stool, Ann. The smoke's mellow tonight." });
const state = fs.mkdtempSync(path.join(os.tmpdir(), "dcpage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18930", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18933", OLLAMA_URL: "http://127.0.0.1:18939",
  GATE_DISCORD_API: "http://127.0.0.1:18931/api/v10", GATE_ORRERY_URL: "http://127.0.0.1:18934" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const snap = () => fetch(GATE + "/api/sync", { headers: { "x-gate-key": KEY } }).then((r) => r.json());

async function device(browser, { w, h, mob, ua, start = "/rosin/" }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/api/chat" || u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript((KEY) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false");
    localStorage.setItem("rosin.web.init.level", "0"); localStorage.setItem("rosin.web.chatter", "false");
  }, KEY);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
async function openDiscord(page) {
  await page.evaluate(() => { if (document.getElementById("discord").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-discord").click(); } });
  await wait(400);
}
async function fits(page) {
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
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `discord-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    // ---------- before linking, at the phone size ----------
    const phone = await device(browser, { name: "phone", w: 412, h: 915, mob: true, ua: PHONE });
    await openDiscord(phone.page);
    ok(await until(() => phone.page.evaluate(() => /Rosin isn't in Discord yet/.test(document.getElementById("discord").innerText))), "phone: says Rosin isn't in Discord yet");
    let text = await phone.page.evaluate(() => document.getElementById("discord").innerText);
    ok(/New Application/.test(text) && /Message Content Intent/.test(text) && /Reset Token/.test(text), "phone: the setup steps show");
    ok(await phone.page.evaluate(() => document.querySelector("#discord input").type === "password"), "phone: the token box hides what's typed");
    let f = await fits(phone.page); ok(!f.bad.length && !f.hscroll, "phone: setup fits and is easy to tap", JSON.stringify(f));
    await shot(phone.page, "setup-phone");
    await phone.page.click("#discord .dc-primary");
    ok(await until(() => phone.page.evaluate(() => /Paste the bot token first/.test(document.getElementById("discord").innerText))), "phone: Connect with no token says what to do");
    await phone.page.fill("#discord input[type=password]", "not-a-token");
    await phone.page.click("#discord .dc-primary");
    ok(await until(() => phone.page.evaluate(() => /doesn't look like a bot token/.test(document.getElementById("discord").innerText))), "phone: a wrong token gets the laptop's plain answer");
    await phone.page.fill("#discord input[type=password]", F.TOKEN);
    await phone.page.click("#discord .dc-primary");
    ok(await until(() => phone.page.evaluate(() => /Rosin is in Discord as Rosin, in 1 server/.test(document.getElementById("discord").innerText))), "phone: connects, and says Rosin is in 1 server");
    ok(await phone.page.evaluate((t) => !JSON.stringify(localStorage).includes(t) && !document.body.innerHTML.includes(t) && document.querySelector("#discord input[type=password]").value === "", F.TOKEN), "phone: the token isn't kept on the device");
    ok(await phone.page.evaluate(() => /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=900000000000000001&scope=bot&permissions=\d+$/.test(document.querySelector("#discord .dc-button").href)), "phone: Add Rosin to a server opens Discord's invite");
    text = await phone.page.evaluate(() => document.getElementById("discord").innerText);
    ok(/Tavern/.test(text) && /#general/.test(text) && /#rosins-corner/.test(text) && !/#Voice/.test(text), "phone: the server's text channels show");
    // Tick #rosins-corner: Rosin's hangout, on the laptop.
    await phone.page.evaluate(() => { const l = [...document.querySelectorAll("#discord .dc-homes label")].find((x) => /rosins-corner/.test(x.textContent)); l.querySelector("input").click(); });
    ok(await until(async () => JSON.stringify((await snap()).discord.settings.home) === JSON.stringify(["600000000000000002"])), "phone: ticking a channel makes it Rosin's hangout on the laptop");
    const dmPick = phone.page.locator("#discord select").first();
    await dmPick.selectOption("owner");
    ok(await until(async () => (await snap()).discord.settings.dms === "owner"), "phone: who can DM Rosin changes on the laptop");
    await dmPick.selectOption("all");
    // Voice: the server's voice channel to pick, Join, and how Rosin answers there.
    ok(await until(() => phone.page.evaluate(() => /Rosin isn't in a voice channel/.test(document.getElementById("discord").innerText))), "phone: the Voice section says Rosin isn't in voice");
    ok(await phone.page.evaluate(() => { const o = [...document.querySelectorAll("#discord optgroup")].find((g) => g.label === "Tavern")?.querySelector("option"); return o?.textContent === "Voice" && o.value === "500000000000000001|600000000000000003"; }), "phone: the voice channel is there to pick, under its server");
    ok(await phone.page.evaluate(() => { const b = [...document.querySelectorAll("#discord button")].find((x) => x.textContent === "Join voice"); return !!b && !!b.offsetParent && !b.disabled; }), "phone: Join voice is ready to tap");
    const modePick = phone.page.locator("#discord select").filter({ has: phone.page.locator('option[value="named"]') });
    await modePick.selectOption("named");
    ok(await until(async () => (await snap()).discord.voice.mode === "named"), "phone: \"only when someone says Rosin\" reaches the laptop");
    await modePick.selectOption("all");
    // Someone @s Rosin in Discord: the laptop answers, and the panel shows it.
    D.say({ id: "100000000000000002", username: "ann", global_name: "Ann" }, "<@900000000000000001> evening!", { mentions: [F.BOT] });
    ok(await until(() => D.posted.length === 1), "Discord: the laptop answers an @mention");
    ok(await until(() => phone.page.evaluate(() => /Rosin: Pull up a stool, Ann/.test(document.getElementById("discord").innerText))), "phone: the answer shows under Lately in Discord");
    text = await phone.page.evaluate(() => document.querySelector("#discord .dc-recent").innerText);
    ok(/#general in Tavern/.test(text) && /Ann: @Rosin evening!/.test(text), "phone: with where it was and what was said");
    f = await fits(phone.page); ok(!f.bad.length && !f.hscroll, "phone: the linked panel fits and is easy to tap", JSON.stringify(f));
    await phone.page.evaluate(() => document.getElementById("discord").scrollTo(0, 0)); await shot(phone.page, "linked-phone");
    await phone.page.evaluate(() => { const r = document.querySelector("#discord .dc-recent"); r.scrollIntoView({ block: "center" }); });
    await shot(phone.page, "recent-phone");
    ok(!phone.page.errors.length, "phone: no page errors", phone.page.errors.join(" | "));

    // ---------- the other sizes see the same thing ----------
    for (const s of [{ name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION }, { name: "PC", w: 1366, h: 768 }]) {
      const d = await device(browser, s);
      await openDiscord(d.page);
      ok(await until(() => d.page.evaluate(() => /Rosin is in Discord as Rosin/.test(document.getElementById("discord").innerText))), `${s.name}: shows Rosin in Discord, from the laptop`);
      ok(await d.page.evaluate(() => [...document.querySelectorAll("#discord .dc-homes label")].find((x) => /rosins-corner/.test(x.textContent))?.querySelector("input").checked), `${s.name}: the hangout tick came from the laptop`);
      f = await fits(d.page); ok(!f.bad.length && !f.hscroll, `${s.name}: fits and is easy to tap`, JSON.stringify(f));
      await shot(d.page, s.name.replace(/\s+/g, "-"));
      ok(!d.page.errors.length, `${s.name}: no page errors`, d.page.errors.join(" | "));
      await d.ctx.close();
    }
    // ---------- OBS never shows it ----------
    const obs = await device(browser, { w: 1280, h: 720, start: "/rosin/?obs=1" });
    ok(await obs.page.evaluate(() => !document.getElementById("discord") && !document.getElementById("btn-discord")), "OBS: no Discord panel or button");
    await obs.ctx.close();
    // Disconnect from the panel.
    phone.page.once("dialog", (dlg) => dlg.accept());
    await phone.page.evaluate(() => [...document.querySelectorAll("#discord button")].find((b) => /Disconnect the bot/.test(b.textContent)).click());
    ok(await until(() => phone.page.evaluate(() => /Rosin isn't in Discord yet/.test(document.getElementById("discord").innerText))), "phone: Disconnect the bot takes Rosin out of Discord");
    ok((await snap()).discord.linked === false, "and the laptop forgot the bot");
  } catch (e) { fail++; console.log("FAIL threw", e.stack); }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) console.log("--- gate log ---\n" + glog.slice(-3000));
  await browser.close(); gate.kill(); D.stop();
  process.exit(fail ? 1 : 0);
})();
