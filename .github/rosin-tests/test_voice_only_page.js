// Rosin speaks only in the voice server's voice (Sheamus, Dec 6): never the device's own voice, even when the voice server
// is slow or down. Stand-in gate; the real page from the repo root served on 127.0.0.1:8099. Run: node test_voice_only_page.js
const { chromium } = require("playwright");
const path = require("path");
const SHOTS = process.env.SHOTS || ".";
const GATE = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("PASS", n); } else { fail++; console.log("FAIL", n, String(x).slice(0, 500)); } };
function wav(sec = 0.25) {   // a short tone, standing in for the voice server's audio
  const rate = 22050, n = Math.floor(rate * sec), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  return b;
}
const WAV = wav();
async function setup(browser, { vp, mobile, touch, voice = "laptop:bm_george", speak = "ok", voices = "ok", ua }) {
  const ctx = await browser.newContext({ viewport: vp, isMobile: !!mobile, hasTouch: !!mobile || !!touch, userAgent: ua });
  await ctx.addInitScript((voice) => {
    window.__sys = [];   // anything that reaches the device's own voice
    const spy = function (u) { window.__sys.push(u && u.text); };
    try { if (window.speechSynthesis) speechSynthesis.speak = spy; } catch {}
    try { Object.defineProperty(window, "speechSynthesis", { value: { speak: spy, cancel() {}, getVoices: () => [{ name: "Microsoft David", lang: "en-US", localService: true }], addEventListener() {}, speaking: false }, configurable: true }); } catch {}
    const set = (k, v) => localStorage.setItem("rosin.web." + k, JSON.stringify(v));
    if (!localStorage.getItem("rosin.web.name")) { set("name", "Sheamus"); set("voiceOn", true); set("history", []); set("model", "pool"); set("modelv", 2); set("voice", voice); set("mind.digestedAt", 1); }
  }, voice);
  const M = { speak: [], mode: { speak, voices } };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname;
    if (!req.url().startsWith(GATE)) return route.abort();
    const json = (o, s = 200) => route.fulfill({ status: s, contentType: "application/json", headers: cors, body: JSON.stringify(o) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    let body = {}; try { body = JSON.parse(req.postData() || "{}"); } catch {}
    if (p === "/health") return json({ ok: true, locked: false, keySet: true });
    if (p === "/api/tags") return json({ models: [{ name: "pool", details: {}, pool: { label: "Qwen3.5-35B-A3B", state: "up" } }] });
    if (p === "/api/voices") return M.mode.voices === "ok" ? json({ ready: true, voices: ["am_michael", "bm_george", "af_heart"] }) : json({ ready: false, voices: ["am_michael", "bm_george", "af_heart"] });
    if (p === "/api/speak") {
      M.speak.push(body); M.open = (M.open || 0) + 1; M.maxOpen = Math.max(M.maxOpen || 0, M.open);
      await sleep(150); M.open--;
      const m = M.mode.speak;
      if (m === "ok" || (typeof m === "number" && M.speak.length > m)) return route.fulfill({ status: 200, contentType: "audio/wav", headers: cors, body: WAV });
      if (m === "hang") { await sleep(35000); return route.abort().catch(() => {}); }
      return json({ error: "The laptop's voice server isn't answering." }, 502);
    }
    if (p === "/api/chat") {
      const out = "[happy] Hey there. This is me talking. One more line for you.";
      const lines = out.split(/(?<=\s)/).map((w) => JSON.stringify({ message: { role: "assistant", content: w }, done: false }));
      lines.push(JSON.stringify({ message: { role: "assistant", content: "" }, done: true, done_reason: "stop" }));
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", headers: cors, body: lines.join("\n") + "\n" });
    }
    return json({ error: "Not here" }, 404);
  });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("http://127.0.0.1:8099/rosin/?lite=0", { waitUntil: "load" });
  await sleep(1200);
  if (await page.locator("#wake").isVisible().catch(() => false)) await page.locator("#wake").click();
  await page.waitForFunction(() => /Ready/.test(document.getElementById("status")?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  await sleep(1200);
  const idle = () => page.waitForFunction(() => !window.RosinBrain._hooks.busy(), null, { timeout: 60000 }).catch(() => {});
  const quiet = () => page.waitForFunction(() => !document.getElementById("rosin")?.classList?.contains("talking") && !window.RosinBrain._hooks.busy(), null, { timeout: 60000 }).catch(() => {});
  return { ctx, page, M, errors, idle, quiet };
}
const subsLog = (page) => page.evaluate(() => { window.__subs = []; const el = document.getElementById("subs"); new MutationObserver(() => { const t = el.textContent.trim(); if (t && window.__subs[window.__subs.length - 1] !== t) window.__subs.push(t); }).observe(el, { childList: true, characterData: true, subtree: true }); });
async function openSettings(page) {
  if (await page.isHidden("#btn-more").catch(() => true)) return false;
  await page.click("#btn-more"); await sleep(300);
  const set = page.locator("#menu-btn-settings, button:has-text('Settings')").first();
  if (await set.isVisible().catch(() => false)) { await set.click(); await sleep(300); }
  return true;
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--no-zygote", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });
  try {
    // 1. Voice server answers: every line goes to it with his voice, nothing to the device voice
    {
      const t = await setup(browser, { vp: { width: 1440, height: 900 } });
      ok(!t.errors.length, "PC: page loads with no errors", t.errors.join("\n"));
      await t.page.evaluate(() => window.RosinBrain.ask("hi Rosin")); await sleep(500); await t.idle(); await sleep(2500);
      ok(t.M.speak.length >= 3, "every line goes to the voice server", JSON.stringify(t.M.speak));
      ok(t.M.speak.every((b) => b.voice === "bm_george"), "with his chosen voice", JSON.stringify(t.M.speak.map((b) => b.voice)));
      ok(!(await t.page.evaluate(() => window.__sys.length)), "the device's own voice is never used");
      // one line at a time: the laptop never gets a pile of voice requests at once
      ok(t.M.maxOpen === 1, "the voice server is asked for one line at a time", t.M.maxOpen);
      await t.ctx.close();
    }
    // 2. Voice server down: lines show as text, reply still finishes, device voice never used
    for (const [name, vp, o] of [["phone", { width: 390, height: 844 }, { mobile: true }], ["Legion Go 2", { width: 1280, height: 800 }, { touch: true }], ["PC", { width: 1440, height: 900 }, {}]]) {
      const t = await setup(browser, { vp, ...o, speak: "fail", voices: "down" });
      await subsLog(t.page);
      const t0 = Date.now();
      await t.page.evaluate(() => window.RosinBrain.ask("hi Rosin")); await sleep(500); await t.idle(); await t.quiet();
      const took = Date.now() - t0;
      ok(!(await t.page.evaluate(() => window.__sys.length)), `${name}, server down: never the device voice`, await t.page.evaluate(() => JSON.stringify(window.__sys)));
      const subs = await t.page.evaluate(() => window.__subs.join(" | "));
      ok(/talking/.test(subs) && /One more line/.test(subs), `${name}, server down: the words still show`, subs);
      ok(took < 40000, `${name}, server down: the reply doesn't hang (${Math.round(took / 1000)} s)`);
      ok(t.M.speak.length <= 9, `${name}, server down: at most 3 tries a line (${t.M.speak.length} tries)`);
      const st = await t.page.textContent("#status");
      ok(/voice server isn't answering/i.test(st), `${name}: the status says why`, st);
      if (await openSettings(t.page)) {
        const opts = await t.page.evaluate(() => [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => /server default/.test(o.text)))?.innerText || "");
        ok(/George/.test(opts) && !/David/.test(opts), `${name}: the voice list has only the server's voices`, opts);
        const note = await t.page.evaluate(() => document.querySelector(".voice-note")?.textContent || "");
        ok(/never switches to this device's voice/.test(note), `${name}: the menu says so`, note);
        await t.page.locator("button", { hasText: /^Voice$/ }).first().click().catch(() => {}); await sleep(300);
        await t.page.screenshot({ path: path.join(SHOTS, `voice-down-${name.replace(/ /g, "-").toLowerCase()}.png`) });
      }
      ok(!t.errors.length, `${name}: no page errors`, t.errors.join("\n"));
      await t.ctx.close();
    }
    // 3. Server busy for two tries, then answers: the line waits and is said in the server's voice
    {
      const t = await setup(browser, { vp: { width: 1440, height: 900 }, speak: 1 });
      await t.page.evaluate(() => window.RosinBrain._hooks.speak("[happy] Just one line.")); await sleep(7000);
      ok(t.M.speak.length === 2, "a busy server gets one more try", t.M.speak.length);
      const st = await t.page.textContent("#status");
      ok(!/isn't answering/.test(st) && !(await t.page.evaluate(() => window.__sys.length)), "and the line is said in its voice, no device voice", st);
      await t.ctx.close();
    }
    // 4. An old device-voice pick (or Automatic) uses the server's default voice
    {
      const t = await setup(browser, { vp: { width: 390, height: 844 }, mobile: true, voice: "Microsoft David" });
      await t.page.evaluate(() => window.RosinBrain._hooks.speak("[happy] Hello.")); await sleep(1500);
      ok(t.M.speak.length === 1 && t.M.speak[0].voice === "", "an old device-voice pick goes to the server's default voice", JSON.stringify(t.M.speak));
      ok(!(await t.page.evaluate(() => window.__sys.length)), "and never the device voice");
      // long lines are split under the server's cap
      t.M.speak.length = 0;
      await t.page.evaluate(() => window.RosinBrain._hooks.speak("[happy] " + "word, ".repeat(160) + "end.")); await sleep(2500);
      ok(t.M.speak.length >= 3 && t.M.speak.every((b) => b.text.length <= 400), "a very long line goes in pieces under the cap", t.M.speak.map((b) => b.text.length).join(","));
      await t.ctx.close();
    }
  } finally { await browser.close(); }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
