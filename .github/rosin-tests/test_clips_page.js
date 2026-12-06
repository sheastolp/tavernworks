// ⋯ → ✂️ Clips (rosin-clips.js) in Rosin's page, against a gate of its own on 127.0.0.1:18970 holding three clips (one
// ready, with real tall and wide files; one waiting for Twitch; one that failed), a fake Twitch chat and a fake model:
//  - the panel lists them; the ready one shows its picture, plays tall or wide, and has Save, Share, Copy caption,
//    To YouTube, Edit, Keep and Delete; the waiting one says it's waiting; the failed one has Try again
//  - Save downloads the clip; in the Android app it goes to the app's own saver instead, and Share to its share sheet
//  - Edit changes the title on the laptop; Keep; settings switch on the laptop; Clip that marks a moment
//  - "!clip" from a mod in Twitch chat marks a clip, a viewer's doesn't; a raid marks one; "Rosin, clip that" too
//  - it fits and is easy to tap at phone, Legion Go 2, PC and Windows app sizes, and OBS never shows it
// Run with the repo root served on 127.0.0.1:8099: node test_clips_page.js   (needs ffmpeg)
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18970", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 600) : JSON.stringify(x).slice(0, 600))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

// ---- the laptop's state: three clips, with real files for the ready one ----
const state = fs.mkdtempSync(path.join(os.tmpdir(), "clipspage-"));
const cdir = path.join(state, "clips"); fs.mkdirSync(cdir);
const ff = (...a) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...a]);
ff("-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30", "-t", "2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", path.join(cdir, "aaaa1111-1-tall.mp4"));
ff("-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30", "-t", "2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", path.join(cdir, "aaaa1111-1-wide.mp4"));
ff("-f", "lavfi", "-i", "testsrc=size=480x270", "-frames:v", "1", path.join(cdir, "aaaa1111-1-thumb.jpg"));
const now = Date.now(), PEEK = "abcdef0123456789abcdef01";
const base = { ch: "stonedsheamus", vod: "777", made: now, next: now + 1e10, tries: 0, youtube: {} };
const CLIPS = { settings: { on: true, busy: true, command: true, events: true, rosin: false, before: 30, after: 15, say: false, keepDays: 14 }, items: [
  { ...base, id: "cccc3333-3", at: now - 3 * 3600e3, start: now - 3 * 3600e3 - 30e3, end: now - 3 * 3600e3 + 15e3, secs: 45, state: "failed", error: "Twitch didn't save that part of the stream. Turn on Store past broadcasts.", reasons: ["!clip by ModMan"], files: {} },
  { ...base, id: "aaaa1111-1", at: now - 3600e3, start: now - 3600e3 - 30e3, end: now - 3600e3 + 15e3, secs: 45, state: "ready", reasons: ["chat got busy (40 messages a minute)"], files: { tall: true, wide: true, thumb: true },
    peek: PEEK, title: "The Orb Saw It All", caption: "Chat lost it here.\n\nLive on Twitch: twitch.tv/stonedsheamus", source: "“Sudoku night” at 1:02:03", sizes: {} },
  { ...base, id: "bbbb2222-2", at: now - 60e3, start: now - 90e3, end: now - 45e3, secs: 45, state: "waiting", step: "Waiting for Twitch to save this part of the stream", reasons: ["you asked"], files: {} },
] };
fs.writeFileSync(path.join(state, "clips.json"), JSON.stringify(CLIPS));
fs.writeFileSync(path.join(state, "links.json"), JSON.stringify({ twitch: { clientId: "tcid", access: "tacc", refresh: "tref", exp: Date.now() + 1e12, userId: "555", login: "rosinhost" } }));
const gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18970", GATE_HOST: "127.0.0.1",
  GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: "http://127.0.0.1:18979",
  GATE_TWITCH_ID_URL: "http://127.0.0.1:18979/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18979/helix", GATE_YTDLP: path.join(__dirname, "fake_ytdlp.sh"),
  GATE_CLIPS_TICK_MS: "3600000" }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => { try { gate.kill(); } catch {} });   // a crash must not leave this gate on its port for the next test
let glog = ""; gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
const clipsApi = (k, b = {}) => fetch(`${GATE}/api/clips/${k}`, { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());

function fakeChat() {
  const T = { sockets: [] };
  T.say = (login, text, badges = "") => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=${badges};display-name=${login};id=m-${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${login}!${login}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  T.raid = (from, n) => { for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@display-name=${from};login=${from.toLowerCase()};msg-id=raid;msg-param-displayName=${from};msg-param-viewerCount=${n} :tmi.twitch.tv USERNOTICE #${ch}\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}

async function device(browser, { w, h, mob, ua, chat, start = "/rosin/", android = false }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua, acceptDownloads: true });
  await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  if (chat) await chat.attach(ctx);
  await ctx.addInitScript(([KEY, android]) => {
    if (android) {   // the Android app's bridge, just the clip parts: it records what it was asked and answers like the app
      window.__nativeCalls = [];
      window.RosinNative = {
        canSaveVideo: () => true,
        saveVideo: (id, url, name) => { window.__nativeCalls.push(["save", url, name]); setTimeout(() => window.__rosinClips(id, true, "Saved to Movies/Rosin on this phone."), 50); },
        shareVideo: (id, url, name, text) => { window.__nativeCalls.push(["share", url, name, text]); setTimeout(() => window.__rosinClips(id, true, ""), 50); },
      };
    }
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0 };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, android]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
// What the page sent to /api/clips/settings, and what came back, for a failure's details.
function watchSettings(p) {
  p.net = [];
  const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(2);
  p.on("request", (r) => { if (/\/api\/clips\/settings/.test(r.url())) p.net.push(`${at()} ${r.method()} ${r.postData() || ""}`); });
  p.on("requestfailed", (r) => { if (/\/api\/clips\/settings/.test(r.url())) p.net.push(`${at()} failed ${r.failure()?.errorText}`); });
  p.on("response", (r) => { if (/\/api\/clips\/settings/.test(r.url())) p.net.push(`${at()} ${r.status()}`); });
  p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") p.net.push(`${at()} console ${m.text().slice(0, 200)}`); });
  return p;
}
async function openClips(page) {
  await page.evaluate(() => { if (document.getElementById("clips").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-clips").click(); } });
  await wait(400);
}
const text = (page) => page.evaluate(() => document.getElementById("clips").innerText);
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("clips"), bad = [];
    for (const b of m.querySelectorAll("button, select, input, video")) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect(), y = m.getBoundingClientRect();
      if (x.right > Math.min(innerWidth, y.right) + 1 || x.left < Math.max(0, y.left) - 1) bad.push((b.textContent || b.tagName).slice(0, 30) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    const s = m.getBoundingClientRect();
    if (s.bottom > innerHeight + 1 || s.top < -1) bad.push("panel off screen " + Math.round(s.top) + "-" + Math.round(s.bottom));
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `clips-${name}.png`) }); };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    const sizes = [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE, android: true },
      { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
      { name: "PC", w: 1366, h: 768 },
      { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.0.17" },
    ];
    let first = true;
    for (const s of sizes) {
      const chat = first ? fakeChat() : null;
      const { ctx, page: p } = await device(browser, { ...s, chat });
      watchSettings(p);
      ok(await until(() => p.evaluate(() => !!document.getElementById("btn-clips") && !document.getElementById("btn-clips").hidden)), `${s.name}: ⋯ has ✂️ Clips`);
      ok(await p.evaluate(() => document.getElementById("btn-clips").parentNode.classList.contains("menu-top")), `${s.name}: ✂️ Clips sits in ⋯ → Clips`);
      await openClips(p);
      ok(await until(async () => (first ? /The Orb Saw It All/ : /Rosin Called It/).test(await text(p))), `${s.name}: the ready clip shows with Rosin's title`, await text(p));
      const t = await text(p);
      ok(/Waiting for Twitch/.test(t) && (!first || (/Store past broadcasts/.test(t) && /Try again/.test(t))), `${s.name}: the waiting and failed ones say so`, t);
      ok(/Save/.test(t) && /Share/.test(t) && /Copy caption/.test(t) && /To YouTube as a Short/.test(t) && /Keep|Don't keep/i.test(t) && /Delete/.test(t) && /Clip that/.test(t), `${s.name}: the buttons are there`, t);
      ok(await p.evaluate(() => { const i = document.querySelector("#clips .cl-peek img"); return !!i && i.complete && i.naturalWidth > 0; }), `${s.name}: its picture loads from the laptop`);
      const f1 = await fits(p);
      ok(!f1.bad.length && !f1.hscroll, `${s.name}: ⋯ → Clips fits and is easy to tap`, JSON.stringify(f1));
      await shot(p, s.name.replace(/\s+/g, "-") + "-list");
      // Play it, tall then wide.
      await p.locator("#clips .cl-peek").first().click();
      // Playwright's own Chromium has no H.264 (real Chrome, Edge, Electron and Android do), so there it checks the clip
      // is wired to the right file and the laptop serves it, instead of decoding it.
      const h264 = await p.evaluate(() => !!document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"'));
      const plays = (shape, w, hgt) => until(() => p.evaluate(async ([shape, w, hgt, h264]) => {
        const v = document.querySelector("#clips video");
        if (!v || !new RegExp(`shape=${shape}&`).test(v.src)) return false;
        if (h264) return v.readyState >= 1 && v.videoWidth === w && v.videoHeight === hgt;
        const r = await fetch(v.src, { headers: { range: "bytes=0-1023" } });
        return r.status === 206 && (await r.arrayBuffer()).byteLength === 1024;
      }, [shape, w, hgt, h264]));
      ok(await plays("tall", 1080, 1920), `${s.name}: the tall clip plays (1080x1920)${h264 ? "" : " (file checked; no H.264 in this browser)"}`);
      await p.locator("#clips .cl-shape", { hasText: "Wide" }).click();
      ok(await plays("wide", 1280, 720), `${s.name}: the wide one plays`);
      const f2 = await fits(p);
      ok(!f2.bad.length && !f2.hscroll, `${s.name}: still fits while playing`, JSON.stringify(f2));
      await shot(p, s.name.replace(/\s+/g, "-") + "-wide");
      if (s.android) {
        await p.locator("#clips .cl-btns button", { hasText: /^Save$/ }).first().click();
        ok(await until(async () => /Saved to Movies\/Rosin/.test(await text(p))), "phone app: Save goes to the app's saver", await text(p));
        const calls = await p.evaluate(() => window.__nativeCalls);
        ok(calls[0]?.[0] === "save" && /\/api\/clips\/file\?id=aaaa1111-1&shape=wide&peek=.*&dl=1$/.test(calls[0][1]) && /^rosin-clip-\d{4}-\d\d-\d\d-aaaa1111-1-wide\.mp4$/.test(calls[0][2]), "phone app: with the wide clip's address and name", calls);
        await p.locator("#clips .cl-btns button", { hasText: /^Share$/ }).first().click();
        ok(await until(async () => /Pick Instagram, YouTube/.test(await text(p))), "phone app: Share opens the share sheet", await text(p));
        const c2 = (await p.evaluate(() => window.__nativeCalls))[1];
        ok(c2?.[0] === "share" && /Live on Twitch: twitch\.tv\/stonedsheamus/.test(c2[3]), "phone app: the caption goes along", c2);
      } else if (s.name === "PC") {
        const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), p.locator("#clips .cl-btns button", { hasText: /^Save$/ }).first().click()]);
        ok(/^rosin-clip-\d{4}-\d\d-\d\d-aaaa1111-1-wide\.mp4$/.test(dl.suggestedFilename()), "PC: Save downloads the wide clip", dl.suggestedFilename());
        const f = await dl.path();
        ok(f && fs.statSync(f).size === fs.statSync(path.join(cdir, "aaaa1111-1-wide.mp4")).size, "PC: the whole file");
        ok(await until(async () => /Saved\./.test(await text(p))), "PC: says it's saved", await text(p));
      }
      if (first) {
        // Edit, keep, settings, Clip that, and Twitch chat.
        await p.locator("#clips button", { hasText: /^Edit$/ }).first().click();
        await p.fill("#clips .cl-edit input[type=text]", "Rosin Called It");
        await p.locator("#clips .cl-edit button", { hasText: "Save changes" }).click();
        ok(await until(async () => (await clipsApi("list")).items.find((x) => x.id === "aaaa1111-1")?.title === "Rosin Called It"), "phone: Edit changes the title on the laptop");
        await p.locator("#clips button", { hasText: /^Keep$/ }).first().click();
        ok(await until(async () => (await clipsApi("list")).items.find((x) => x.id === "aaaa1111-1")?.kept === true), "phone: Keep");
        await p.locator("#clips button", { hasText: /^Settings$/ }).click();
        const box = p.locator("#clips .chk", { hasText: "When Rosin laughs" });
        ok(await box.isVisible(), "phone: the settings show");
        await box.locator("input").check();
        ok(await until(async () => (await clipsApi("list")).settings.rosin === true), "phone: a setting goes to the laptop");
        // (Picked again if the settings were drawn afresh just as it was picked, when the last setting came back.)
        ok(await until(async () => { if ((await clipsApi("list")).settings.before === 45) return true; await p.selectOption("#clips .cl-picks select >> nth=0", "45").catch(() => {}); await wait(500); return false; }), "phone: clip length goes to the laptop", await p.evaluate(() => JSON.stringify([[...document.querySelectorAll("#clips .cl-picks select")].map((x) => x.value), window.RosinBrain.clips.state().settings, document.getElementById("status")?.textContent])) + " " + JSON.stringify(p.net));
        const f3 = await fits(p);
        ok(!f3.bad.length && !f3.hscroll, "phone: the settings fit", JSON.stringify(f3));
        await shot(p, "phone-settings");
        await p.locator("#clips button", { hasText: /^Clip that$/ }).click();
        ok(await until(async () => /Clipped\. Rosin cuts it|Added to the clip/.test(await text(p))), "phone: Clip that says it's clipped", await text(p));
        let L = await clipsApi("list");
        ok(L.items.some((x) => x.state === "waiting" && x.reasons.some((r) => /Sheamus asked/.test(r))), "phone: and the laptop has it", L.items.map((x) => x.reasons));
        ok(await until(() => p.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), "phone: watching the fake chat");
        const n0 = L.items.length;
        chat.say("viewerjoe", "!clip");
        await wait(1500);
        L = await clipsApi("list");
        ok(!L.items.some((x) => x.reasons.some((r) => /viewerjoe/i.test(r))), "phone: a viewer's !clip does nothing", L.items.map((x) => x.reasons));
        chat.say("ModMan", "!clip that save", "moderator/1");
        ok(await until(async () => (await clipsApi("list")).items.some((x) => x.reasons.some((r) => /!clip by ModMan/.test(r)))), "phone: a mod's !clip marks a clip", (await clipsApi("list")).items.map((x) => x.reasons));
        await p.evaluate(() => { window.__tw = []; window.addEventListener("rosin-twitch", (e) => window.__tw.push(e.detail.kind + ":" + (e.detail.tags?.["msg-id"] || e.detail.text))); });
        chat.raid("BardOfOak", 23);
        ok(await until(async () => (await clipsApi("list")).items.some((x) => x.reasons.some((r) => /Raid from BardOfOak with 23/.test(r)))), "phone: a raid marks one", [(await clipsApi("list")).items.map((x) => x.reasons), await p.evaluate(() => window.__tw)]);
        ok((await clipsApi("list")).items.length <= n0 + 2, "phone: nothing else got clipped");
        await p.fill("#say-text", "Rosin, clip that");
        await p.press("#say-text", "Enter");
        ok(await until(async () => /Clipped|Added to the clip/.test(await p.evaluate(() => document.getElementById("status")?.textContent || ""))), "phone: \"Rosin, clip that\" clips (or joins the clip just made)", await p.evaluate(() => document.getElementById("status")?.textContent));
        // Delete the failed one.
        p.once("dialog", (d) => d.accept());
        await p.locator("#clips .cl-item.failed button", { hasText: "Delete" }).click();
        ok(await until(async () => !(await clipsApi("list")).items.some((x) => x.id === "cccc3333-3")), "phone: Delete takes it off the laptop");
      }
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors.join(" | "));
      await ctx.close();
      first = false;
    }
    // OBS never shows it.
    const { ctx, page: o } = await device(browser, { w: 1920, h: 1080, start: "/rosin/?obs=1" });
    ok(await o.evaluate(() => !document.getElementById("clips") && !document.getElementById("btn-clips")), "OBS: no clips panel or button");
    await ctx.close();
  } catch (e) { fail++; console.log("FAIL threw", e.stack); }
  if (fail) console.log(glog.slice(-2000));
  await browser.close();
  gate.kill();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
