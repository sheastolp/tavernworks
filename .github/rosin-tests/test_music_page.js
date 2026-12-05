// Song changes have no time holds. Through a fake Twitch chat: Sheamus's "rosin next song" skips at once and a viewer's
// changes nothing; his music ask that isn't a quick command ("rosin put on something chill") goes to Rosin straight away,
// skipping chat's usual waits; Rosin's own skip/pause/play calls can come back to back. At phone and Legion Go 2 sizes.
// Run like test_sync.js (repo root on 127.0.0.1:8099; no laptop needed): node test_music_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
let pass = 0, fail = 0; const okAll = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ["--no-sandbox", "--no-zygote", "--disable-gpu"] } : {});
  for (const [size, viewport, mob] of [["phone", { width: 360, height: 740 }, true], ["Legion Go 2", { width: 1280, height: 800 }, false]]) {
  const ok = (c, n, x = "") => okAll(c, size + ": " + n, x);
  const ctx = await browser.newContext({ viewport, isMobile: mob, hasTouch: true });
  await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
  const calls = []; let item = "t0", playing = true;
  await ctx.route("https://sdk.scdn.co/**", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  await ctx.route("https://api.spotify.com/**", (r) => {
    const req = r.request(), p = new URL(req.url()).pathname.replace("/v1", "");
    const H = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (req.method() === "OPTIONS") return r.fulfill({ status: 204, headers: H });
    calls.push(req.method() + " " + p);
    if (p === "/me/player/pause") { playing = false; return r.fulfill({ status: 204, headers: H, body: "" }); }
    if (p === "/me/player/play") { playing = true; return r.fulfill({ status: 204, headers: H, body: "" }); }
    if (p === "/me/player/next") { item = item === "n1" ? "n2" : "n1"; return r.fulfill({ status: 204, headers: H, body: "" }); }
    if (p === "/me/player" && req.method() === "GET") return r.fulfill({ contentType: "application/json", headers: H, body: JSON.stringify({ is_playing: playing, progress_ms: 50000, device: { id: "d", name: "Pixel", is_active: true }, item: { uri: "spotify:track:" + item, name: item === "n1" ? "Next One" : "Old One", artists: [{ name: "Band" }], duration_ms: 200000, album: { images: [] } } }) });
    if (p === "/me/player/devices") return r.fulfill({ contentType: "application/json", headers: H, body: JSON.stringify({ devices: [{ id: "d", name: "Pixel", type: "Smartphone", is_active: true }] }) });
    if (p === "/me") return r.fulfill({ contentType: "application/json", headers: H, body: JSON.stringify({ id: "sheamus" }) });
    return r.fulfill({ contentType: "application/json", headers: H, body: JSON.stringify({ items: [], queue: [] }) });
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!api\.spotify\.com)/, (r) => r.abort());
  const socks = [];
  await ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => { ws.chans = []; socks.push(ws); ws.onMessage((m) => { for (const l of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(l); if (j) ws.chans.push(j[1]); } }); });
  const say = (login, badges, text) => { for (const ws of socks) for (const ch of ws.chans) ws.send(`@badge-info=;badges=${badges};display-name=${login};id=${Math.random().toString(36).slice(2)};mod=0 :${login}!${login}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  await ctx.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, "spotify.clientId": "CID", "spotify.token": { access: "AT0", refresh: "RT", exp: Date.now() + 3e6 } };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  });
  const page = await ctx.newPage(); page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
  await page.goto("http://127.0.0.1:8099/rosin/"); await page.evaluate(() => document.getElementById("wake")?.click());
  for (let i = 0; i < 40 && !socks.some((w) => w.chans.length); i++) await page.waitForTimeout(250);
  ok(socks.some((w) => w.chans.includes("stonedsheamus")), "joined the Twitch chat");
  const nexts = () => calls.filter((c) => c === "POST /me/player/next").length;
  say("randomviewer", "", "rosin next song"); await page.waitForTimeout(2500);
  ok(nexts() === 0, "a viewer's \"rosin next song\" changes nothing");
  say("stonedsheamus", "broadcaster/1", "rosin next song"); await page.waitForTimeout(3500);
  ok(nexts() === 1, "Sheamus's own \"rosin next song\" in Twitch chat skips", calls.join());
  const h = await page.evaluate(() => JSON.parse(localStorage.getItem("rosin.web.history") || "[]").filter((m) => m.role === "assistant").pop()?.content || "");
  ok(/Next One/.test(h), "and Rosin says the new song", h);
  say("stonedsheamus", "broadcaster/1", "pause"); await page.waitForTimeout(2000);
  ok(!calls.includes("PUT /me/player/pause"), "his bare \"pause\" in chat (could be about anything) doesn't touch the music");
  // No laptop in this test, so a line that reaches Rosin's thinking shows "Can't reach the AI laptop" straight away.
  await page.evaluate(() => { window.__st = []; const el = [...document.querySelectorAll("*")].find((e) => e.__isStatus) ; new MutationObserver(() => {}).observe(document.body, { subtree: true, childList: true, characterData: true });
    const R = window.Rosin || window.RosinFace; const orig = R && R.status; if (orig) R.status = (t, e) => { window.__st.push([Date.now(), String(t)]); return orig.call(R, t, e); }; window.__hasR = !!orig; });
  ok(await page.evaluate(() => window.__hasR), "test can watch Rosin's status");
  const t0 = await page.evaluate(() => Date.now());
  say("stonedsheamus", "broadcaster/1", "rosin put on something chill");
  let got = null; for (let i = 0; i < 30 && !got; i++) { await page.waitForTimeout(100); got = await page.evaluate((t) => window.__st.find(([at, s]) => at >= t && /reach the AI laptop/.test(s)), t0); }
  ok(got && got[0] - t0 < 1500, "his music ask that isn't a quick command goes to Rosin at once, with no chat wait", JSON.stringify(got) + JSON.stringify(await page.evaluate((t) => window.__st.filter(([at]) => at >= t), t0)));
  const t1 = await page.evaluate(() => Date.now());
  say("randomviewer", "", "rosin put on something chill"); await page.waitForTimeout(1500);
  ok(!(await page.evaluate((t) => window.__st.some(([at, s]) => at >= t && /reach the AI laptop/.test(s)), t1)), "a viewer's same line doesn't get that shortcut");
  // Rosin's own calls on the music: one straight after another goes through, with no wait in between.
  const own = await page.evaluate(async () => { const c = window.RosinBrain.spotifyOwn.call; return [await c("pause"), await c("resume"), await c("next"), window.RosinBrain.spotifyOwn.gapMs]; });
  ok(!own.slice(0, 3).some((x) => /moment ago|Error/.test(x)) && own[3] === 0, "Rosin's own pause, play and skip work back to back", JSON.stringify(own));
  const topic = await page.evaluate(() => window.RosinBrain._hooks.chatterTopics.flatMap((f) => f() || []).join(" | "));
  ok(/spotify_my_call/.test(topic), "and the very next quiet moment may make another call", topic);
  await ctx.close();
  }
  await browser.close(); console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
