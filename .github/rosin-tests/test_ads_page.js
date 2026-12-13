// Rosin knows about the music and Twitch ad breaks (rosin-ads.js, rosin-spotify.js; Sheamus, Dec 6: "Make sure rosin is
// aware of the music playing and if there are twitch ads"), against a gate of its own on 127.0.0.1:18970, a stand-in
// Twitch (fake_twitch_host.js), a fake Spotify and a fake model:
//  - an older host link: ⋯ → Host says Rosin can't see ads yet and "Link again" fixes it (same Client ID);
//  - the ad schedule shows under ⋯ → Host → Ad breaks, at phone, Legion Go 2 and PC sizes, with nothing off screen;
//  - as main host, Rosin gives viewers a heads-up about a minute before the ad and welcomes them back after;
//  - what Rosin is sent: the note says when an ad is coming, running (and small talk holds) or just over, and which song
//    is on his Spotify, for his own lines and for Twitch chat; his "when's the next ad?" gets the whole schedule.
// Run with the repo root served on 127.0.0.1:8099: node test_ads_page.js
require("./phones_standalone.js");
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const F = require("./fake_twitch_host.js");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18970", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const sec = () => Math.floor(Date.now() / 1000);

const tw = F.start(18971);
const OLD = F.SCOPES.filter((s) => s !== "channel:read:ads");
const state = fs.mkdtempSync(path.join(os.tmpdir(), "adspage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18970", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979",
  GATE_TWITCH_ID_URL: "http://127.0.0.1:18971/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18971/helix",
  GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const gapi = (p, body) => fetch(GATE + p, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

const SONG = { uri: "spotify:track:abc", name: "Tavern Song", artists: [{ name: "The Bards" }], duration_ms: 200000, album: { images: [] } };
function model() { return { content: "[happy] Aye, welcome in." }; }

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
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: model(b) }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  const SH = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
  await ctx.route("https://sdk.scdn.co/**", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  await ctx.route("https://api.spotify.com/**", (r) => {
    const req = r.request(), p = new URL(req.url()).pathname.replace("/v1", "");
    if (req.method() === "OPTIONS") return r.fulfill({ status: 204, headers: SH });
    if (p === "/me/player" && req.method() === "GET") return r.fulfill({ contentType: "application/json", headers: SH, body: JSON.stringify({ is_playing: true, progress_ms: 50000, device: { id: "d", name: "SHEAMUS-PC", is_active: true }, item: SONG }) });
    if (p === "/me/library/contains" || p === "/me/tracks/contains") return r.fulfill({ contentType: "application/json", headers: SH, body: "[true]" });
    if (p === "/me") return r.fulfill({ contentType: "application/json", headers: SH, body: JSON.stringify({ id: "sheamus" }) });
    return r.fulfill({ contentType: "application/json", headers: SH, body: JSON.stringify({ items: [], queue: [], devices: [] }) });
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)(?!api\.spotify\.com)(?!sdk\.scdn\.co)/, (r) => r.abort());
  if (chat) await chat.attach(ctx);
  await ctx.addInitScript(require("./live_init.js"));
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0,
      "spotify.clientId": "0123456789abcdef0123456789abcdef", "spotify.token": { access: "AT0", refresh: "RT", exp: Date.now() + 3e6 }, "spotify.inApp": false, ...extra };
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
  T.say = (login, text, badges = "") => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=${badges};display-name=${login};id=m-${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${login}!${login}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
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
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.evaluate(() => document.querySelector("#host .h-ads")?.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: path.join(SHOTS, `ads-${name}.png`) });
};
const say = (page, text) => page.evaluate((t) => window.RosinBrain.say(t), text);

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ["--no-sandbox", "--no-zygote", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] } : { args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await gapi("/api/sync", { set: { channel: "stonedsheamus", twitchOn: true }, from: "test" });
    // His channel, linked before ad reading existed.
    tw.scopes = OLD; tw.live = true;
    tw.ads = { next_ad_at: sec() + 600, last_ad_at: sec() - 1800, duration: 90, preroll_free_time: 0, snooze_count: 3, snooze_refresh_at: "" };
    await gapi("/api/twitch/host/link", { clientId: F.CLIENT }); await gapi("/api/twitch/host/check", {});
    ok(await until(async () => (await gapi("/api/sync")).twitch?.ads?.need === "relink"), "the laptop says the old link can't read ads");

    // ---------- phone: link again, then the schedule ----------
    const asks = [], chat = fakeChat();
    const { ctx, page: p } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, asks, chat, seed: { "host.main": true, "init.level": 2 } });
    await openHost(p);
    ok(await until(async () => /can't see your ad schedule yet/.test(await hostText(p))), "phone: ⋯ → Host says Rosin can't see ads yet", await hostText(p));
    ok(await p.locator("#host button", { hasText: "Link again so Rosin sees ad breaks" }).isVisible(), "phone: with a Link again button");
    await shot(p, "phone-relink");
    tw.scopes = F.SCOPES;
    await p.locator("#host button", { hasText: "Link again so Rosin sees ad breaks" }).click();
    ok(await until(async () => /ROSN1234/.test(await hostText(p))), "phone: the twitch.tv/activate code shows", await hostText(p));
    ok(await until(async () => /Next ad in 10 minutes, 90 seconds/.test(await hostText(p)), 25000), "phone: once linked again, the next ad shows", await hostText(p));
    ok(/3 snoozes left/.test(await hostText(p)) && !(await p.locator("#host button", { hasText: "Link again" }).isVisible()), "phone: with snoozes, and Link again is gone", await hostText(p));
    let f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: everything in Host fits and is big enough to tap", JSON.stringify(f));
    await shot(p, "phone-schedule");

    // ---------- what Rosin is told ----------
    await say(p, "how's it going?");
    ok(await until(() => asks.some((a) => /how's it going/.test(lastUser(a)))), "phone: his line reaches the model");
    let u = lastUser(asks.filter((a) => /how's it going/.test(lastUser(a))).pop());
    ok(/music on Sheamus's Spotify: "Tavern Song by The Bards", one of his liked songs/.test(u), "the note says the song on his Spotify (and that it's liked)", u);
    ok(/the next Twitch ad break \(90 seconds\) starts in about 10 minutes/.test(u), "the note says an ad is about 10 minutes off", u);
    const sys = asks[asks.length - 1].messages[0].content;
    ok(/note tells you when a Twitch ad break/.test(sys) && /note says what music is on/.test(sys), "Rosin's instructions explain the ad and music notes", sys.slice(-900));
    await say(p, "when's the next ad?");
    ok(await until(() => asks.some((a) => /next ad\?/.test(lastUser(a)))), "his ad question reaches the model");
    u = lastUser(asks.filter((a) => /next ad\?/.test(lastUser(a))).pop());
    ok(/\[App: Twitch ads, from the laptop just now\]/.test(u) && /Next ad break in about 10 minutes, 90 seconds long/.test(u) && /Snoozes left: 3/.test(u), "his ad question gets the whole schedule", u);

    // Twitch chat asking what's playing: the note goes with it.
    for (let i = 0; i < 40 && !chat.sockets.some((w) => w.chans.length); i++) await wait(250);
    chat.say("lurker42", "rosin what song is this");
    ok(await until(() => asks.some((a) => /what song is this/.test(lastUser(a))), 20000), "a viewer's question reaches the model");
    u = lastUser(asks.filter((a) => /what song is this/.test(lastUser(a))).pop());
    ok(/Tavern Song by The Bards/.test(u), "and Rosin knows the song for chat too", u);
    ok(!/Tavern Song by The Bards,? on /.test(u) && /only the song and the artist/.test(sys), "and the answer is just the song and artist, never the device", u);

    // ---------- the ad coming up: a heads-up from the host ----------
    tw.ads = { ...tw.ads, next_ad_at: sec() + 50, duration: 30 };
    ok(await until(() => asks.some((a) => /ad break of 30 seconds starts in about a minute/.test(lastUser(a))), 25000), "as main host, Rosin gives viewers a heads-up about a minute before", asks.map(lastUser).slice(-3).join(" || "));
    await say(p, "ready for the ad?");
    ok(await until(() => asks.some((a) => /ready for the ad\?/.test(lastUser(a)))), "his next line goes");
    u = lastUser(asks.filter((a) => /ready for the ad\?/.test(lastUser(a))).pop());
    ok(/the next Twitch ad break \(30 seconds\) starts in (about \d+ seconds|a few seconds)/.test(u), "and the note says it's under a minute away", u);

    // ---------- the ad runs ----------
    tw.ads = { ...tw.ads, last_ad_at: sec(), next_ad_at: sec() + 1800, duration: 90 };
    ok(await until(() => p.evaluate(() => !!window.RosinBrain.ads.now()?.running), 10000), "phone: Rosin sees the ad running");
    ok(await p.evaluate(() => window.RosinBrain._hooks.chatterHolds.some((h) => { try { return h(); } catch { return false; } })), "no small talk of its own while the ad runs");
    ok(/An ad break is running: \d+ seconds left/.test(await hostText(p)), "⋯ → Host shows the ad running", await hostText(p));
    await shot(p, "phone-running");
    await say(p, "brb");
    ok(await until(() => asks.some((a) => /\bbrb$/.test(lastUser(a)))), "his line during the ad goes");
    u = lastUser(asks.filter((a) => /\bbrb$/.test(lastUser(a))).pop());
    ok(/a Twitch ad break is running right now, (about \d+ seconds|a few seconds) left/.test(u), "and the note says the ad is running, with the seconds left", u);

    // ---------- the ad ends: welcome back ----------
    ok(await until(() => asks.some((a) => /ad break just ended and the viewers are back/.test(lastUser(a))), 45000), "after the ad, Rosin welcomes the viewers back", asks.map(lastUser).slice(-3).join(" || "));
    ok(await p.evaluate(() => !window.RosinBrain.ads.now()?.running), "the ad no longer holds small talk");
    ok(asks.filter((a) => /starts in about a minute/.test(lastUser(a))).length === 1, "the heads-up was said once", asks.map(lastUser).filter((x) => /about a minute/.test(x)).length);
    ok(/Next ad in (30|29) minutes, 90 seconds/.test(await hostText(p)), "⋯ → Host shows the next one", await hostText(p));

    // Heads-up switched off: nothing said for the next one.
    await p.locator("#host label", { hasText: "Heads-up before ads" }).click();
    const n0 = asks.length;
    tw.ads = { ...tw.ads, next_ad_at: sec() + 45, duration: 60 };
    await wait(6000);
    ok(!asks.slice(n0).some((a) => /starts in about a minute/.test(lastUser(a))), "with the switch off, no heads-up");

    // Off stream: no ad talk at all.
    tw.live = false;
    ok(await until(async () => /You're not live, so there are no ads/.test(await hostText(p)), 15000), "off stream, ⋯ → Host says there are no ads", await hostText(p));
    await ctx.close();

    // ---------- Legion Go 2 and PC sizes: the section fits ----------
    tw.live = true;
    ok(await until(async () => (await gapi("/api/sync")).twitch?.ads?.known, 20000), "live again, the laptop reads the schedule again");
    for (const [name, w, h, mob, ua] of [["legion-go-2", 1280, 800, false, LEGION], ["legion-go-2-tall", 800, 1280, true, LEGION], ["pc", 1920, 1080, false, undefined], ["phone-sideways", 915, 412, true, PHONE]]) {
      const d = await device(browser, { w, h, mob, ua, asks: [] });
      await openHost(d.page);
      ok(await until(async () => /Next ad in|An ad break is running/.test(await hostText(d.page)), 15000), name + ": the ad schedule shows", (await hostText(d.page)).replace(/\n+/g, " / ") + JSON.stringify((await gapi("/api/sync")).twitch?.ads));
      f = await fits(d.page);
      ok(!f.bad.length && !f.hscroll, name + ": Host fits", JSON.stringify(f));
      await shot(d.page, name);
      await d.ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL crashed", e); }
  finally {
    await browser.close().catch(() => {});
    gate.kill(); tw.server.close();
    if (fail) console.log(glog.split("\n").slice(-20).join("\n"));
    console.log(`${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
