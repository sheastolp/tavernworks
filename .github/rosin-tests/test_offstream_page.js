// Off-stream clips in Rosin's page (rosin-replay.js, rosin-clips.js) with the Windows app's real recorder
// (apps/rosin-desktop/recorder.js), against the real gate, Sheamus not live on Twitch:
//  - in the Windows app, the page checks in with the laptop, which asks it to record; the recorder starts (here its
//    screen is a moving picture with a tone, made in the page: the real MediaRecorder, the real pieces)
//  - "Clip that" off stream marks a clip from the PC's recording; once the moment is over the page sends just the pieces
//    that cover it (with the PC's clock two minutes off, so the laptop's times are used), and the laptop cuts it
//  - the clip is ready in ⋯ → Video → Clips, about 25 seconds long, with sound, saying where it was recorded
//  - on a phone, the Legion Go 2 and a PC: the panel says the PC is recording, the "Record my games when I'm not live"
//    switch works, and everything fits and is easy to tap
// Run with the repo root served on 127.0.0.1:8099: node test_offstream_page.js   (needs ffmpeg)
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const http = require("http");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18970", KEY = "testkey1234567890", MOCK = 18979;
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x.slice(0, 900) : JSON.stringify(x).slice(0, 900))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(300); } return null; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const RECORDER = fs.readFileSync(path.join(__dirname, "../../apps/rosin-desktop/recorder.js"), "utf8");

// ---- stand-ins: Twitch (he's offline) and the model ----
const mock = http.createServer(async (req, res) => {
  for await (const _ of req);
  const p = new URL(req.url, "http://x").pathname;
  const send = (code, j) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
  if (p === "/id/token") return send(200, { access_token: "tacc2", refresh_token: "tref", expires_in: 3600 });
  if (p === "/api/chat") return send(200, { message: { content: '{"title": "Off the Record", "caption": "Caught it off stream."}' } });
  if (p === "/api/tags") return send(200, { models: [{ name: "fake" }] });
  if (p === "/helix/users") return send(200, { data: [{ id: "999", login: "stonedsheamus" }] });
  if (p === "/helix/streams") return send(200, { data: [] });
  if (p === "/helix/videos") return send(200, { data: [] });
  send(404, { error: { message: "mock: no route " + p } });
});

const state = fs.mkdtempSync(path.join(os.tmpdir(), "offstreampage-"));
fs.writeFileSync(path.join(state, "links.json"), JSON.stringify({ twitch: { clientId: "tcid", access: "tacc", refresh: "tref", exp: Date.now() + 1e12, userId: "555", login: "rosinhost" } }));
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));
let gate, glog = "";
const clipsApi = (k, b = {}) => fetch(`${GATE}/api/clips/${k}`, { method: "POST", headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());

async function device(browser, { w, h, mob, ua, desk = false }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 60000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(([KEY]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0 };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY]);
  if (desk) {
    // The Windows app: window.RosinDesk.replay as preload.js and replay.js give it, with recorder.js itself recording.
    // Windows' screen capture is stood in for by a moving picture with a tone; this PC's clock runs two minutes slow.
    await ctx.addInitScript(([SRC]) => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() - 120000;
      const pieces = [], wants = [];
      let recording = false, segStart = 0, sound = false, err = "", started = false, onRoll = null;
      const waiting = [];
      function startRec() {
        if (started) return; started = true;
        const c = document.createElement("canvas"); c.width = 640; c.height = 360;
        const g = c.getContext("2d"); let n = 0;
        setInterval(() => { g.fillStyle = `hsl(${(n++ * 7) % 360},70%,45%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = "#fff"; g.font = "48px sans-serif"; g.fillText(String(n), 24, 72); }, 33);
        const ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination();
        o.connect(d); o.start(); ac.resume();
        const st = c.captureStream(30);
        for (const t of d.stream.getAudioTracks()) st.addTrack(t);
        navigator.mediaDevices.getDisplayMedia = async () => st;
        window.RosinRec = {
          state: (s) => { recording = !!s.recording; sound = !!s.sound; segStart = s.segStart || 0; },
          piece: (p) => { pieces.push({ ...p, name: `seg-${p.start}-${p.end}.webm` }); waiting.splice(0).forEach((f) => f()); },
          failed: (w) => { err = String(w); recording = false; },
          onRoll: (fn) => { onRoll = fn; },
        };
        (0, eval)(SRC);
      }
      const secs = () => (pieces.length ? Math.round((pieces[pieces.length - 1].end - pieces[0].start) / 1000) : 0);
      window.__rec = { pieces, wants, err: () => err };
      window.RosinDesk = {
        openClips: async () => ({ ok: true, msg: "C:\\Users\\Sheamus\\Videos\\Rosin Clips" }),
        clipsDir: async () => "C:\\Users\\Sheamus\\Videos\\Rosin Clips",
        minimized: () => false, setMinimized: () => {},
        replay: {
          state: async () => ({ can: true, on: true, id: "pc-test12345678", label: "LEGION-GO", game: "Dying Light", recording, sound, secs: secs(), err, type: "video/webm" }),
          want: async (on) => { wants.push(!!on); if (on) startRec(); return true; },
          parts: async (from, to) => {
            if (recording && segStart && segStart < to && onRoll) { await new Promise((r) => { waiting.push(r); onRoll(); setTimeout(r, 4000); }); }
            return pieces.filter((p) => p.end > from && p.start < to).map(({ name, start, end }) => ({ name, start, end, type: "video/webm" }));
          },
          part: async (name) => pieces.find((p) => p.name === name)?.data || null,
        },
      };
    }, [RECORDER]);
  }
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + "/rosin/");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.waitForTimeout(800);
  return { ctx, page };
}
async function openClips(page) {
  await page.evaluate(() => { if (document.getElementById("clips").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-clips").click(); } });
  await wait(500);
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
    for (const l of m.querySelectorAll(".chk")) { if (l.offsetParent && l.getBoundingClientRect().height < 40) bad.push(l.textContent.slice(0, 30) + " short tick"); }
    const s = m.getBoundingClientRect();
    if (s.bottom > innerHeight + 1 || s.top < -1) bad.push("panel off screen " + Math.round(s.top) + "-" + Math.round(s.bottom));
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `offstream-${name}.png`) }); };

(async () => {
  await new Promise((r) => mock.listen(MOCK, "127.0.0.1", r));
  gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, GATE_PORT: "18970", GATE_HOST: "127.0.0.1",
    GATE_KEY: KEY, GATE_ORIGINS: SITE, STATE_DIRECTORY: state, GATE_POOL_URL: "off", OLLAMA_URL: `http://127.0.0.1:${MOCK}`, SELF_UPDATE_MODEL: "fake",
    GATE_TWITCH_ID_URL: `http://127.0.0.1:${MOCK}/id`, GATE_TWITCH_HELIX_URL: `http://127.0.0.1:${MOCK}/helix`, GATE_YTDLP: path.join(__dirname, "fake_ytdlp.sh"),
    GATE_CLIPS_TICK_MS: "500", GATE_CLIPS_NICE: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  process.on("exit", () => { try { gate.kill(); } catch {} });
  gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    await clipsApi("settings", { before: 15, after: 10 });

    // ---- the Windows app ----
    const { page: d } = await device(browser, { w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.4.0", desk: true });
    ok(await until(() => d.evaluate(() => !!window.RosinBrain?.replay)), "Windows app: the off-stream recorder link is there");
    const tick = () => d.evaluate(() => window.RosinBrain.replay.tick());
    ok(await until(async () => { await tick(); return d.evaluate(() => window.__rec.wants.includes(true)); }), "Windows app: the laptop asks it to record (not live)");
    ok(await until(async () => { await tick(); const L = await clipsApi("list"); return L.recorder?.fresh && L.recorder.recording && L.recorder.label === "LEGION-GO"; }, 20000),
      "Windows app: the recorder runs and the laptop knows", (await clipsApi("list")).recorder);
    const off = await d.evaluate(() => window.RosinBrain.replay.offset());
    ok(Math.abs(off - 120000) < 3000, "Windows app: it allows for the PC's clock being off", off);
    await openClips(d);
    ok(await until(async () => /LEGION-GO is recording Dying Light for clips/.test(await text(d))), "Windows app: the panel says the PC is recording", await text(d));
    await wait(16000);   // more than the 15 s before the moment
    ok(await d.evaluate(() => window.__rec.pieces.length >= 1 && window.__rec.pieces.every((p) => p.data && p.data.length > 2000)), "Windows app: the recorder makes pieces", await d.evaluate(() => window.__rec.pieces.length));
    await d.locator("#clips .cl-btns button", { hasText: /^Clip that$/ }).click();
    ok(await until(async () => /Clipped from LEGION-GO's recording/.test(await text(d))), "Windows app: Clip that, off stream, clips from the PC's recording", await text(d));
    let L = await clipsApi("list");
    const id = L.items.find((x) => x.local)?.id;
    ok(!!id && L.items.find((x) => x.id === id).game === "Dying Light", "the clip is named for the game", L.items);
    ok(await until(async () => /Recording the rest of the moment on LEGION-GO/.test(await text(d)), 8000), "Windows app: it says it's recording the rest of the moment", await text(d));
    const ready = await until(async () => { await tick(); const it = (await clipsApi("list")).items.find((x) => x.id === id); return it && (it.state === "ready" || it.state === "failed") ? it : null; }, 90000);
    ok(ready?.state === "ready", "Windows app: the PC's pieces went to the laptop and it cut the clip", ready || glog.slice(-2500));
    ok(/Recorded off stream on LEGION-GO/.test(ready?.source || "") && /Catch me on Twitch/.test(ready?.caption || ""), "it says where it was recorded, with the Twitch link", ready);
    const wide = path.join(state, "clips", `${id}-wide.mp4`), tall = path.join(state, "clips", `${id}-tall.mp4`);
    const dur = fs.existsSync(wide) ? Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wide]).toString()) : 0;
    ok(dur >= 22 && dur <= 28, "the clip is just the moment (about 25 seconds)", dur);
    const aud = fs.existsSync(wide) ? execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0", wide]).toString().trim() : "";
    ok(aud === "aac", "with the PC's sound", aud);
    const vol = fs.existsSync(wide) ? execFileSync("ffmpeg", ["-hide_banner", "-i", wide, "-af", "volumedetect", "-f", "null", "-"], { stdio: ["ignore", "pipe", "pipe"] }).toString() : "";
    ok(fs.existsSync(tall) && execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", tall]).toString().trim() === "1080,1920", "tall 1080x1920 too");
    ok(!fs.readdirSync(path.join(state, "clips")).some((f) => /-part-/.test(f)), "the pieces are gone from the laptop once it's cut");
    ok(await until(async () => /Off the Record/.test(await text(d)), 10000), "Windows app: the clip is in ⋯ → Video → Clips", await text(d));
    await shot(d, "Windows-app");
    const f0 = await fits(d);
    ok(!f0.bad.length && !f0.hscroll, "Windows app: it fits and is easy to tap", JSON.stringify(f0));
    ok(!d.errors.length, "Windows app: no page errors", d.errors);
    void vol;

    // ---- other devices: they see the PC's recording, and the switch ----
    const sizes = [
      { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
      { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
      { name: "PC", w: 1366, h: 768 },
    ];
    for (const s of sizes) {
      await tick();
      const { ctx, page: p } = await device(browser, s);
      await openClips(p);
      ok(await until(async () => /LEGION-GO is recording Dying Light for clips/.test(await text(p))), `${s.name}: the panel says the PC is recording for off-stream clips`, await text(p));
      ok(/Off the Record/.test(await text(p)) && /Recorded off stream on LEGION-GO/.test(await text(p)), `${s.name}: the off-stream clip shows`, await text(p));
      await p.locator("#clips button", { hasText: /^Settings$/ }).click();
      const box = p.locator("#clips .chk", { hasText: "Record my games when I'm not live" });
      ok(await box.isVisible(), `${s.name}: Settings has "Record my games when I'm not live"`);
      ok(await box.locator("input").isChecked(), `${s.name}: it's on`);
      const f = await fits(p);
      ok(!f.bad.length && !f.hscroll, `${s.name}: it fits and is easy to tap`, JSON.stringify(f));
      await shot(p, s.name.replace(/\s+/g, "-"));
      if (s.name === "phone") {
        await box.locator("input").uncheck();
        ok(await until(async () => (await clipsApi("list")).settings.offline === false), "phone: switching it off reaches the laptop");
        ok(await until(async () => { await tick(); return d.evaluate(() => window.__rec.wants[window.__rec.wants.length - 1] === false); }), "the Windows app is then told to stop recording");
        await p.evaluate(() => window.RosinBrain.clips.refresh());
        ok(await until(async () => /Recording games for off-stream clips is off/.test(await text(p))), "phone: the panel says it's off", await text(p));
        await p.locator("#clips .chk", { hasText: "Record my games when I'm not live" }).locator("input").check();
        ok(await until(async () => (await clipsApi("list")).settings.offline === true), "phone: and back on");
        ok(await until(async () => { await tick(); return d.evaluate(() => window.__rec.wants[window.__rec.wants.length - 1] === true); }), "the Windows app records again");
      }
      ok(!p.errors.length, `${s.name}: no page errors`, p.errors);
      await ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL crashed", e.stack, glog.slice(-2000)); }
  finally {
    await browser.close().catch(() => {});
    try { gate.kill(); } catch {}
    mock.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
