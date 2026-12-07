// The Rosin plays DJ channel points redeem on Rosin's page (rosin-redeem.js with rosin-spotify.js), with a gate of its
// own on 127.0.0.1:18901, a stand-in Twitch (fake_twitch_host.js), a fake Twitch chat, a fake Spotify and a fake model
// (Sheamus, Dec 6: "Make a redeem for rosin to skip/play/pause/search songs"):
//  - ⋯ → Host shows a third box for it, filled with its defaults, and makes it on his channel;
//  - a DJ line (chat tagged with the reward's id) skips, pauses, plays, or looks a song up and adds it to the queue on
//    Spotify, then Rosin tells the viewer by name and the redemption is marked done;
//  - when it can't (nothing matched, already paused, the volume or a playlist, the leave-alone list), the viewer gets
//    the points back and nothing changes on Spotify;
//  - the same words in ordinary chat change nothing;
//  - all three boxes fit, with tap-sized controls, at phone, Legion Go 2 (both ways), PC and phone-sideways sizes.
// Run with the repo root served on 127.0.0.1:8099: node test_redeem_music_page.js
require("./phones_standalone.js");
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const F = require("./fake_twitch_host.js");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18901", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";

const tw = F.start(18902);
const state = fs.mkdtempSync(path.join(os.tmpdir(), "djpage-"));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18901", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18903",
  GATE_TWITCH_ID_URL: "http://127.0.0.1:18902/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18902/helix",
  GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000", GATE_REDEEM_EVERY_MS: "500", GATE_REDEEM_LOOK_MS: "1000" }, stdio: ["ignore", "pipe", "pipe"] });
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const gapi = (p, body) => fetch(GATE + p, { method: body ? "POST" : "GET", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

// The fake Spotify: one PC playing, a song after this one, search that knows one song.
const song = (id, name, by) => ({ uri: "spotify:track:" + id, name, artists: [{ name: by }], duration_ms: 200000, album: { images: [] } });
const SP = { playing: true, item: song("a", "Tavern Song", "The Bards"), after: [song("b", "Mr. Brightside", "The Killers")], queued: [], searches: [], calls: [] };
async function spotify(ctx) {
  const SH = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
  await ctx.route("https://sdk.scdn.co/**", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  await ctx.route("https://api.spotify.com/**", (r) => {
    const req = r.request(), u = new URL(req.url()), p = u.pathname.replace("/v1", ""), m = req.method();
    const json = (o) => r.fulfill({ contentType: "application/json", headers: SH, body: JSON.stringify(o) });
    const none = () => r.fulfill({ status: 204, headers: SH, body: "" });
    if (m === "OPTIONS") return none();
    if (m !== "GET") SP.calls.push(m + " " + p);
    if (p === "/me/player" && m === "GET") return json({ is_playing: SP.playing, progress_ms: 50000, device: { id: "d", name: "SHEAMUS-PC", is_active: true, type: "Computer", volume_percent: 60 }, item: SP.item });
    if (p === "/me/player/devices") return json({ devices: [{ id: "d", name: "SHEAMUS-PC", is_active: true, type: "Computer" }] });
    if (p === "/me/player/next" && m === "POST") { SP.item = SP.after.shift() || song("c", "Another One", "Somebody"); SP.playing = true; return none(); }
    if (p === "/me/player/pause" && m === "PUT") { SP.playing = false; return none(); }
    if (p === "/me/player/play" && m === "PUT") { SP.playing = true; return none(); }
    if (p === "/me/player/queue" && m === "POST") { SP.queued.push(u.searchParams.get("uri")); return none(); }
    if (p === "/me/player/queue") return json({ queue: [] });
    if (p === "/search") {
      const q = u.searchParams.get("q") || ""; SP.searches.push(q);
      return json({ tracks: { items: /blinding/i.test(q) ? [song("bl", "Blinding Lights", "The Weeknd")] : [] } });
    }
    if (p === "/me/library/contains" || p === "/me/tracks/contains") return json([false]);
    if (p === "/me") return json({ id: "sheamus" });
    return json({ items: [] });
  });
}

async function device(browser, { w, h, mob, ua, asks, chat }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      const b = JSON.parse(r.request().postData() || "{}"); asks.push(b);
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Done, friend." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await spotify(ctx);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)(?!api\.spotify\.com)(?!sdk\.scdn\.co)/, (r) => r.abort());
  if (chat) await chat.attach(ctx);
  await ctx.addInitScript(require("./live_init.js"));
  await ctx.addInitScript(([KEY]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0,
      "spotify.clientId": "0123456789abcdef0123456789abcdef", "spotify.token": { access: "AT0", refresh: "RT", exp: Date.now() + 3e6 }, "spotify.inApp": false };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY]);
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
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.evaluate(() => document.querySelectorAll("#host .h-redeem-one")[2]?.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: path.join(SHOTS, `dj-${name}.png`) });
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

    // ---------- phone: ⋯ → Host, the third box, make it ----------
    const asks = [], chat = fakeChat();
    const { ctx, page: p } = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, asks, chat });
    await openHost(p);
    ok(await until(async () => /Rosin plays DJ redeem/.test(await hostText(p)) && /Talk to Rosin redeem/.test(await hostText(p)) && /Give Rosin a job redeem/.test(await hostText(p))), "phone: ⋯ → Host has a box for each of the three redeems", await hostText(p));
    const dj = box(p, 2);
    ok(await dj.locator("input").first().inputValue() === "Rosin plays DJ" && await dj.locator('input[type="number"]').inputValue() === "300" && await dj.locator("select").first().inputValue() === "60" && await dj.locator("select").nth(1).inputValue() === "0",
      "phone: the DJ box has Rosin plays DJ, 300 points, a 1 minute cooldown and no per-viewer limit");
    ok(/skip, pause, play, or a song/.test(await dj.locator("input").nth(2).inputValue()), "phone: with a prompt that tells viewers what to write", await dj.locator("input").nth(2).inputValue());
    ok(/skip the song, pause or play the music, or add a song to the queue/.test(await dj.innerText()) && /points back/.test(await dj.innerText()), "phone: the DJ box says what it does", await dj.innerText());
    let f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: all three boxes fit and are big enough to tap", JSON.stringify(f));
    await shot(p, "phone-new");
    await dj.locator("button", { hasText: "Make the DJ redeem" }).click();
    ok(await until(() => tw.rewards.some((r) => r.title === "Rosin plays DJ" && r.cost === 300)), "phone: Make the DJ redeem puts Rosin plays DJ on his channel", JSON.stringify(tw.rewards));
    const music = tw.rewards.find((r) => r.title === "Rosin plays DJ");
    ok(await until(async () => /"Rosin plays DJ" is on for 300 points/.test(await dj.innerText())), "phone: the DJ box says it's on", await dj.innerText());
    ok(await until(async () => await p.evaluate(() => window.RosinBrain.redeem.state()?.music?.id) === music.id), "the page knows the DJ reward's id");
    ok(!/Spotify isn't connected/.test(await dj.innerText()), "with Spotify connected, no warning");
    ok(tw.rewards.length === 1, "only the DJ redeem was made", JSON.stringify(tw.rewards.map((r) => r.title)));
    f = await fits(p);
    ok(!f.bad.length && !f.hscroll, "phone: with it made, everything still fits", JSON.stringify(f));
    await shot(p, "phone-made");

    for (let i = 0; i < 40 && !chat.sockets.some((w) => w.chans.length); i++) await wait(250);
    const redeemLine = (login, text) => { const x = F.redeem(tw, music.id, login, text); chat.say(login, text, music.id); return x; };
    const said = (re) => asks.some((a) => re.test(lastUser(a)));

    // Skip.
    const x1 = redeemLine("viewerone", "skip");
    ok(await until(() => SP.item.name === "Mr. Brightside", 15000), "skip: Spotify moves to the next song", SP.item.name);
    ok(await until(() => x1.status === "FULFILLED"), "skip: marked done on Twitch", x1.status);
    ok(await until(() => said(/viewerone: skip/), 15000), "Rosin tells the viewer", asks.map(lastUser).join(" || "));
    let u = lastUser(asks.find((a) => /viewerone: skip/.test(lastUser(a))));
    ok(/"Rosin plays DJ" redeem/.test(u) && /Skipped\. Now it's Mr\. Brightside by The Killers/.test(u) && /Tell viewerone by name/.test(u), "by name, with what changed", u);
    ok(await until(async () => /viewerone/.test(await dj.innerText()) && /Skipped/.test(await dj.innerText())), "phone: the DJ box lists it under Last redeems", await dj.innerText());

    // Pause, then pause again (refunded), then play.
    const x2 = redeemLine("viewertwo", "pause the music please");
    ok(await until(() => x2.status === "FULFILLED", 15000) && SP.playing === false, "pause: the music stops and it's marked done", x2.status + " " + SP.playing);
    const x3 = redeemLine("viewerthree", "pause");
    ok(await until(() => x3.status === "CANCELED", 15000), "pause while already paused: the points go back", x3.status);
    ok(await until(async () => /already paused/.test(await dj.innerText())), "phone: the box says why", await dj.innerText());
    const x4 = redeemLine("viewerfour", "play");
    ok(await until(() => x4.status === "FULFILLED", 15000) && SP.playing === true, "play: the music plays again and it's marked done", x4.status + " " + SP.playing);

    // A song: looked up and added to the queue.
    const x5 = redeemLine("viewerfive", "play Blinding Lights by The Weeknd");
    ok(await until(() => SP.queued.includes("spotify:track:bl"), 15000), "a song: looked up and added to the queue", JSON.stringify(SP));
    ok(SP.searches.some((q) => /track:Blinding Lights artist:The Weeknd/.test(q)), "searched as that song by that artist", JSON.stringify(SP.searches));
    ok(await until(() => x5.status === "FULFILLED"), "and marked done", x5.status);
    ok(SP.item.name === "Mr. Brightside", "it didn't cut the song that was playing", SP.item.name);
    ok(await until(() => said(/their song is in the queue/), 15000), "Rosin says their song is in the queue", asks.map(lastUser).join(" || "));

    // Nothing matched, the volume, the leave-alone list: refunded, Spotify untouched.
    let before = SP.calls.length;
    const x6 = redeemLine("viewersix", "zzzz nonsense song");
    ok(await until(() => x6.status === "CANCELED", 15000), "no song matched: the points go back", x6.status);
    const x7 = redeemLine("viewerseven", "turn the volume up");
    ok(await until(() => x7.status === "CANCELED", 15000), "the volume: the points go back", x7.status);
    const x8 = redeemLine("quietguy", "skip");
    ok(await until(() => x8.status === "CANCELED", 15000), "someone on the leave-alone list: the points go back", x8.status);
    await wait(1500);
    ok(SP.calls.length === before && SP.item.name === "Mr. Brightside", "and none of those changed the music", JSON.stringify(SP.calls.slice(before)));
    ok(!said(/quietguy/) && !said(/viewersix/) && !said(/viewerseven/), "and Rosin says nothing to them about it");
    const recent = (await gapi("/api/sync")).twitch.redeem.music.recent;
    ok(recent.some((e) => e.user === "viewersix" && /found no song/.test(e.why)) && recent.some((e) => e.user === "viewerseven" && /only skips, pauses, plays or adds a song/.test(e.why)) && recent.some((e) => e.user === "quietguy" && /leave-alone/.test(e.why)), "each refund says why", JSON.stringify(recent));

    // The same words in ordinary chat change nothing.
    before = SP.calls.length;
    chat.say("lurker42", "skip");
    await wait(5000);
    ok(SP.calls.length === before, "skip in ordinary chat doesn't touch Spotify", JSON.stringify(SP.calls.slice(before)));
    ok(await p.evaluate(() => /redeem "Rosin plays DJ"/.test(window.RosinBrain._hooks.extraPrompt.map((f) => { try { return f(); } catch { return ""; } }).join(" "))), "Rosin knows viewers can use the DJ redeem");
    await ctx.close();

    // ---------- Legion Go 2, PC and phone sideways: all three boxes fit ----------
    for (const [name, w, h, mob, ua] of [["legion-go-2", 1280, 800, false, LEGION], ["legion-go-2-tall", 800, 1280, true, LEGION], ["pc", 1920, 1080, false, undefined], ["phone-sideways", 915, 412, true, PHONE]]) {
      const d = await device(browser, { w, h, mob, ua, asks: [] });
      await openHost(d.page);
      ok(await until(async () => /"Rosin plays DJ" is on/.test(await hostText(d.page)), 15000), name + ": the DJ redeem shows", (await hostText(d.page)).replace(/\n+/g, " / "));
      f = await fits(d.page);
      ok(!f.bad.length && !f.hscroll, name + ": Host fits", JSON.stringify(f));
      await shot(d.page, name);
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
