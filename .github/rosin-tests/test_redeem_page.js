// The Talk to Rosin and Give Rosin a job channel points redeems on Rosin's page (rosin-redeem.js, rosin-host.js), with
// a gate of its own on 127.0.0.1:18960, a stand-in Twitch (fake_twitch_host.js), a fake Twitch chat, a fake model for
// the page and another for the laptop's background jobs (Sheamus, Dec 6: "Make a twitch redeem that allows the viewer
// to talk to rosin" and "Make a redeem that allows 1 job to be created in rosin"):
//  - ⋯ → Host shows a box for each redeem, filled with the defaults, and makes each one on his channel;
//  - a Talk to Rosin line (chat tagged with the reward's id) is answered by name, ahead of ordinary chat, and marked done;
//    one from a viewer on the leave-alone list is refunded and never reaches the model;
//  - a Give Rosin a job line stays out of ordinary chat; the laptop runs the job, and once it's done the device answering
//    chat tells that viewer what Rosin found, once, and doesn't tell Sheamus as if it were his own job;
//  - both boxes fit, with tap-sized controls, at phone, Legion Go 2 (both ways), PC and phone-sideways sizes.
// Run with the repo root served on 127.0.0.1:8099: node test_redeem_page.js
require("./phones_standalone.js");
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const http = require("http");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const F = require("./fake_twitch_host.js");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18960", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";

const tw = F.start(18961);
// The laptop's own model, for background jobs: one search, then the answer.
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const out = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url === "/api/tags") return out({ models: [{ name: "testmodel" }] });
    if (req.url !== "/api/chat") return out({});
    const b = JSON.parse(body || "{}"), steps = b.messages.filter((m) => m.role === "assistant").length;
    out({ message: { content: JSON.stringify(steps ? { done: "The first Pokemon games came out in Japan in 1996, says the Example Wiki." } : { search: "first pokemon game year" }) } });
  });
}).listen(18962, "127.0.0.1");
http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ results: [{ title: "Pokemon", url: "https://example.org/p", snippet: "1996" }] })); }).listen(18963, "127.0.0.1");

const state = fs.mkdtempSync(path.join(os.tmpdir(), "redeempage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18960", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18962", SEARCH_URL: "http://127.0.0.1:18963", SELF_UPDATE_MODEL: "testmodel",
  GATE_TWITCH_ID_URL: "http://127.0.0.1:18961/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18961/helix",
  GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000", GATE_REDEEM_EVERY_MS: "500", GATE_REDEEM_LOOK_MS: "1000" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const gapi = (p, body) => fetch(GATE + p, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

async function device(browser, { w, h, mob, ua, asks, seed = {}, chat }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      const b = JSON.parse(r.request().postData() || "{}"); asks.push(b);
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye, glad you asked." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  if (chat) await chat.attach(ctx);
  await ctx.addInitScript(require("./live_init.js"));
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + "/rosin/");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
function fakeChat() {
  const T = { sockets: [] };
  T.say = (login, text, reward = "") => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=;${reward ? "custom-reward-id=" + reward + ";" : ""}display-name=${login};id=m-${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${login}!${login}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}
async function openHost(page) {
  await page.evaluate(() => { if (document.getElementById("host").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-host").click(); } });
  await wait(400);
}
const hostText = (page) => page.evaluate(() => document.getElementById("host").innerText);
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("host"), bad = [];
    for (const b of m.querySelectorAll("button, select, input")) {
      if (!b.offsetParent || b.type === "checkbox") continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if (x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (page, name, which = 0) => {
  if (!SHOTS) return;
  await page.evaluate((i) => document.querySelectorAll("#host .h-redeem-one")[i]?.scrollIntoView({ block: "start" }), which);
  await page.screenshot({ path: path.join(SHOTS, `redeem-${name}.png`) });
};
const box = (page, i) => page.locator("#host .h-redeem-one").nth(i);

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ["--no-sandbox", "--no-zygote", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] } : { args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await gapi("/api/sync", { set: { channel: "stonedsheamus", twitchOn: true, "chat.quiet": ["quietguy"] }, from: "test" });
    tw.live = true;
    await gapi("/api/twitch/host/link", { clientId: F.CLIENT }); await gapi("/api/twitch/host/check", {});
    ok(await until(async () => (await gapi("/api/sync")).twitch?.redeem?.need === ""), "the laptop is linked and ready to make redeems");

    // ---------- phone: ⋯ → Host, both boxes, make both ----------
    const asks = [], chat = fakeChat();
    const { ctx, page: p } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, asks, chat });
    await openHost(p);
    ok(await until(async () => /Talk to Rosin redeem/.test(await hostText(p)) && /Give Rosin a job redeem/.test(await hostText(p))), "phone: ⋯ → Host has a box for each redeem", await hostText(p));
    ok(await box(p, 0).locator("input").first().inputValue() === "Talk to Rosin" && await box(p, 1).locator("input").first().inputValue() === "Give Rosin a job", "phone: each filled with its own name");
    ok(await box(p, 1).locator('input[type="number"]').inputValue() === "2000" && await box(p, 1).locator("select").first().inputValue() === "300" && await box(p, 1).locator("select").nth(1).inputValue() === "1",
      "phone: the job box has 2000 points, a 5 minute cooldown and 1 per viewer per stream");
    ok(/look up on the web/.test(await box(p, 1).innerText()) && /at most two viewer jobs/.test(await box(p, 1).innerText()), "phone: the job box says what it does", await box(p, 1).innerText());
    let f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: both boxes fit and are big enough to tap", JSON.stringify(f));
    await shot(p, "phone-new", 1);
    await box(p, 0).locator("button", { hasText: "Make the redeem" }).click();
    ok(await until(() => tw.rewards.some((r) => r.title === "Talk to Rosin")), "phone: Make the redeem puts Talk to Rosin on his channel", JSON.stringify(tw.rewards));
    await box(p, 1).locator("button", { hasText: "Make the job redeem" }).click();
    ok(await until(() => tw.rewards.some((r) => r.title === "Give Rosin a job" && r.cost === 2000)), "phone: Make the job redeem puts Give Rosin a job on his channel", JSON.stringify(tw.rewards));
    const talk = tw.rewards.find((r) => r.title === "Talk to Rosin"), job = tw.rewards.find((r) => r.title === "Give Rosin a job");
    ok(await until(async () => /"Talk to Rosin" is on for 500 points/.test(await box(p, 0).innerText()) && /"Give Rosin a job" is on for 2000 points/.test(await box(p, 1).innerText())), "phone: each box says it's on", await hostText(p));
    ok(await until(async () => await p.evaluate(() => window.RosinBrain.redeem.state()?.job?.id) === job.id), "the page knows both rewards' ids");
    f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: with both made, everything still fits", JSON.stringify(f));
    await shot(p, "phone-made", 1);
    // Changing one leaves the other.
    await box(p, 1).locator('input[type="number"]').fill("1500");
    await box(p, 1).locator("button", { hasText: "Save changes" }).click();
    ok(await until(() => job.cost === 1500) && talk.cost === 500, "phone: saving the job box changes only that redeem", `${job.cost} ${talk.cost}`);

    // ---------- Talk to Rosin: answered by name, ahead of ordinary chat ----------
    for (let i = 0; i < 40 && !chat.sockets.some((w) => w.chans.length); i++) await wait(250);
    const n0 = asks.length;
    chat.say("lurker42", "anyone know what game this is");
    const x1 = F.redeem(tw, talk.id, "viewerone", "hey rosin, what's your favourite colour?");
    chat.say("viewerone", "hey rosin, what's your favourite colour?", talk.id);
    ok(await until(() => asks.slice(n0).some((a) => /viewerone: hey rosin, what's your favourite colour/.test(lastUser(a))), 20000), "a Talk to Rosin line reaches the model", asks.slice(n0).map(lastUser).join(" || "));
    const i1 = asks.slice(n0).findIndex((a) => /viewerone: hey rosin/.test(lastUser(a))), i0 = asks.slice(n0).findIndex((a) => /anyone know what game/.test(lastUser(a)));
    ok(i0 < 0 || i1 < i0, "ahead of the ordinary chat line before it", `${i1} ${i0}`);
    let u = lastUser(asks.slice(n0)[i1]);
    ok(/spent channel points on the "Talk to Rosin" redeem/.test(u) && /Answer them by name/.test(u), "with the note that they paid for Rosin's attention", u);
    ok(await until(() => x1.status === "FULFILLED"), "once answered, it's marked done on Twitch", x1.status);
    ok(asks.slice(n0).filter((a) => /viewerone: hey rosin/.test(lastUser(a))).length === 1, "answered once, not again as ordinary chat");

    // On the leave-alone list: refunded, never sent to the model.
    const x2 = F.redeem(tw, talk.id, "quietguy", "rosin say hi to me");
    chat.say("quietguy", "rosin say hi to me", talk.id);
    ok(await until(() => x2.status === "CANCELED", 20000), "a Talk to Rosin line from someone on the leave-alone list is refunded", x2.status);
    ok(!asks.some((a) => /say hi to me/.test(lastUser(a))), "and never reaches the model");

    // ---------- Give Rosin a job: the laptop runs it, then Rosin tells the viewer ----------
    const n1 = asks.length;
    const x3 = F.redeem(tw, job.id, "viewertwo", "what year did the first pokemon game come out");
    chat.say("viewertwo", "what year did the first pokemon game come out", job.id);
    ok(await until(() => x3.status === "FULFILLED", 25000), "the job runs on the laptop and the redemption is marked done", x3.status);
    ok(await until(() => asks.slice(n1).some((a) => /viewertwo asked you to look up/.test(lastUser(a))), 25000), "the device answering chat tells the viewer what Rosin found", asks.slice(n1).map(lastUser).join(" || "));
    u = lastUser(asks.slice(n1).find((a) => /viewertwo asked you to look up/.test(lastUser(a))));
    ok(/Tell viewertwo by name what you found/.test(u) && /1996/.test(u), "with the answer, to say by name", u);
    ok(!asks.slice(n1).some((a) => /viewertwo: what year/.test(lastUser(a))), "the job line itself isn't answered as ordinary chat");
    await wait(6000);
    ok(asks.slice(n1).filter((a) => /viewertwo asked you to look up/.test(lastUser(a))).length === 1, "told once");
    ok(!asks.slice(n1).some((a) => /You finished a job for Sheamus/.test(lastUser(a))), "and not told to Sheamus as his own job");
    ok(await until(async () => (await gapi("/api/sync")).twitch.redeem.job.jobs.find((j) => j.login === "viewertwo")?.said === true), "the laptop knows it's been said");
    ok(await until(async () => /viewertwo/.test(await box(p, 1).innerText()) && /Rosin looked it up/.test(await box(p, 1).innerText())), "phone: the job box lists it under Last redeems", await box(p, 1).innerText());
    ok(/Talk to Rosin/.test(await p.evaluate(() => document.getElementById("host").innerText)) && !/viewertwo/.test(await box(p, 0).innerText()), "and the Talk to Rosin box doesn't");
    // From the leave-alone list: refunded with no job.
    const x4 = F.redeem(tw, job.id, "quietguy", "look up the weather in Oslo");
    chat.say("quietguy", "look up the weather in Oslo", job.id);
    ok(await until(() => x4.status === "CANCELED", 15000), "a job from someone on the leave-alone list is refunded", x4.status);
    ok(!(await gapi("/api/mind/get", {})).jobs.some((j) => /Oslo/.test(j.goal)), "and no job is made");
    // ⋯ → Mind labels viewer jobs.
    await p.evaluate(() => window.RosinBrain.mind.open());
    await wait(600);
    await p.evaluate(() => { for (const b of document.querySelectorAll("button")) if (/^Jobs/.test(b.textContent.trim()) && b.offsetParent) { b.click(); break; } });
    ok(await until(() => p.evaluate(() => /For viewertwo, from the Give Rosin a job redeem/.test(document.body.innerText))), "⋯ → Mind shows the job is a viewer's", "");
    await ctx.close();

    // ---------- Legion Go 2, PC and phone sideways: both boxes fit ----------
    for (const [name, w, h, mob, ua] of [["legion-go-2", 1280, 800, false, LEGION], ["legion-go-2-tall", 800, 1280, true, LEGION], ["pc", 1920, 1080, false, undefined], ["phone-sideways", 915, 412, true, PHONE]]) {
      const d = await device(browser, { w, h, mob, ua, asks: [] });
      await openHost(d.page);
      ok(await until(async () => /"Give Rosin a job" is on/.test(await hostText(d.page)) && /"Talk to Rosin" is on/.test(await hostText(d.page)), 15000), name + ": both redeems show", (await hostText(d.page)).replace(/\n+/g, " / "));
      f = await fits(d.page);
      ok(!f.bad.length && !f.hscroll, name + ": Host fits", JSON.stringify(f));
      await shot(d.page, name, 1);
      await d.ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL crashed", e); }
  finally {
    await browser.close().catch(() => {});
    gate.kill(); tw.server.close();
    if (fail) console.log(glog.split("\n").slice(-25).join("\n"));
    console.log(`${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
