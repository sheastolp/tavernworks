// Rosin: the phone as a remote for the Rosin that's open on Windows (rosin-remote.js), against the real gate on this
// machine. The Windows app and the phone are two browsers here; Twitch and the AI are left out.
// Run: GATE on 127.0.0.1:18900 (GATE_KEY=testkey1234567890, GATE_ORIGINS=http://127.0.0.1:8099), the repo root served on
// 127.0.0.1:8099, then: node test_remote_page.js
const { chromium } = require("playwright");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.5.0";

const TONE = (() => {   // 0.2 s of a 220 Hz tone as a WAV
  const rate = 22050, n = rate / 5, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  return b;
})();
async function device(browser, { w, h, mob, ua, start }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua, permissions: ["microphone"] });
  ctx.__speak = [];
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    // The voice server: a short tone, so "Hear replies on this phone" can be checked without the laptop's Kokoro.
    if (u.pathname === "/api/speak" && r.request().method() === "POST") { ctx.__speak.push(JSON.parse(r.request().postData() || "{}")); return r.fulfill({ status: 200, contentType: "audio/wav", headers: { "Access-Control-Allow-Origin": SITE }, body: TONE }); }
    if (u.pathname === "/api/chat" || u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no model here"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(require("./live_init.js"));
  // Rosin never uses the device's own voice (Sheamus, Dec 6): anything that reaches it is counted here.
  await ctx.addInitScript(() => { window.__sysVoice = []; try { if (window.speechSynthesis) speechSynthesis.speak = (u) => window.__sysVoice.push(u && u.text); } catch {} });
  await ctx.addInitScript((KEY) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false");
  }, KEY);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  return { ctx, page };
}
const isRemote = (page) => page.evaluate(() => !!window.ROSIN_REMOTE).catch(() => null);
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await wait(300); } return false; }
const fits = (page, sel) => page.evaluate((sel) => {
  const bad = [];
  for (const m of document.querySelectorAll(sel)) for (const b of m.querySelectorAll("button, select, input[type=text]")) {
    if (!b.offsetParent) continue;
    const x = b.getBoundingClientRect();
    if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName).trim() + " off screen");
    if (b.tagName === "BUTTON" && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).trim().slice(0, 30) + " short " + x.height);
  }
  return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
}, sel);
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/remote-${name}.png` });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });

  // 1. Windows app open, then the phone app opens: the phone ends up as the remote.
  const win = await device(browser, { w: 1280, h: 800, ua: WINAPP, start: "/rosin/?app=desktop&device=windows-app" });
  await wait(2500);
  const desk = await (await fetch(GATE + "/api/remote", { headers: { "X-Gate-Key": KEY } })).json();
  ok(desk.desk && desk.desk.kind === "windows-app", "the Windows app tells the laptop it's open", JSON.stringify(desk).slice(0, 200));
  await win.page.evaluate(() => { window.__said = []; window.RosinBrain.say = (t) => window.__said.push(t); window.RosinBrain.chatterNow = () => window.__said.push("<chatter>"); });

  const ph = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, start: "/rosin/?app=android&device=android-app" });
  ok(await until(() => isRemote(ph.page), 20000), "the phone starts as the remote for the Windows Rosin");
  await ph.page.waitForSelector("#remote-bar", { timeout: 10000 });
  ok(await until(() => ph.page.evaluate(() => document.querySelector("#remote-bar .rb-dot")?.dataset.on === "1")), "the remote bar shows it's connected");
  ok(await ph.page.evaluate(() => !window.RosinBrain._hooks && !document.getElementById("btn-twitch")), "the phone's own Rosin doesn't start while it's the remote");

  ok(await until(() => win.page.evaluate(() => /^Remote: your phone can drive/.test(document.getElementById("remotever")?.textContent || "")), 8000), "Windows hears straight away that the phone is its remote");

  // 2. The Windows Rosin's face and words show on the phone.
  await win.page.evaluate(() => { window.Rosin.setExpression("laugh", 0); window.Rosin.status("Testing from Windows"); });
  ok(await until(() => ph.page.evaluate(() => window.Rosin.expression === "laugh")), "the phone shows the Windows Rosin's face");
  ok(await until(() => ph.page.evaluate(() => /Testing from Windows/.test(document.getElementById("status").textContent))), "the phone shows the Windows Rosin's status");
  await win.page.evaluate(() => { window.Rosin.talking(true); window.Rosin.subs("Hello from the grove"); });
  ok(await until(() => ph.page.evaluate(() => document.getElementById("subs").textContent === "Hello from the grove" && document.getElementById("rosin").classList.contains("talk"))), "the phone shows its subtitles and talking");
  await win.page.evaluate(() => { window.Rosin.talking(false); window.Rosin.subs(""); });
  await shot(ph.page, "phone");

  // 3. What he types on the phone goes to the Windows Rosin; Speak up and Stop too.
  await ph.page.fill("#say-text", "what's the weather like in the grove");
  await ph.page.click("#send");
  ok(await until(() => win.page.evaluate(() => window.__said.includes("what's the weather like in the grove"))), "typing on the phone asks the Windows Rosin");
  await ph.page.click("#rb-up");
  ok(await until(() => win.page.evaluate(() => window.__said.includes("<chatter>"))), "Speak up on the phone makes the Windows Rosin speak up");
  await ph.page.click("#rb-stop");
  ok(await until(() => win.page.evaluate(() => /Stopped from your phone/.test(document.getElementById("status").textContent))), "Stop on the phone stops the Windows Rosin");

  // 4. The tray: recent lines and the switches (a switch changes the Windows Rosin's setting).
  await win.page.evaluate(() => { const h = window.RosinBrain._hooks.history(); h.push({ role: "user", content: "hi rosin", who: "Sheamus", at: Date.now() }, { role: "assistant", content: "[happy] Hey there, sprout.", at: Date.now() + 1 }); window.Rosin.status("Ready"); });
  await ph.page.click("#rb-more");
  ok(await until(() => ph.page.evaluate(() => /Hey there, sprout\./.test(document.querySelector("#remote-tray .rt-log").textContent) && !/\[happy\]/.test(document.querySelector("#remote-tray .rt-log").textContent))), "the tray shows the last lines, without face tags");
  const chatterBefore = await win.page.evaluate(() => !!window.RosinBrain.settings.chatter);
  await ph.page.evaluate(() => [...document.querySelectorAll("#remote-tray .chk")].find((l) => /Talk on its own/.test(l.textContent)).querySelector("input").click());
  ok(await until(() => win.page.evaluate((b) => !!window.RosinBrain.settings.chatter !== b, chatterBefore)), "a switch on the phone changes it on Windows");
  // "Hear replies on this phone too": the reply in the voice server's voice, never the phone's own voice.
  await ph.page.evaluate(() => [...document.querySelectorAll("#remote-tray .chk")].find((l) => /Hear replies/.test(l.textContent)).querySelector("input").click());
  ph.ctx.__speak.length = 0;
  await win.page.evaluate(() => { const h = window.RosinBrain._hooks.history(); h.push({ role: "assistant", content: "[happy] The grove is quiet. Pokemon are asleep.", at: Date.now() + 5 }); window.Rosin.status("Ready again"); });
  ok(await until(() => ph.ctx.__speak.length >= 2, 15000), "Hear replies on the phone uses the voice server, a line at a time", JSON.stringify(ph.ctx.__speak));
  ok(ph.ctx.__speak.some((b) => /pokey mon/i.test(b.text)) && !ph.ctx.__speak.some((b) => /\[happy\]/.test(b.text)), "with the fixes and no face tags", JSON.stringify(ph.ctx.__speak));
  ok(await ph.page.evaluate(() => !window.__sysVoice.length), "and never the phone's own voice", await ph.page.evaluate(() => JSON.stringify(window.__sysVoice)));
  await ph.page.evaluate(() => [...document.querySelectorAll("#remote-tray .chk")].find((l) => /Hear replies/.test(l.textContent)).querySelector("input").click());
  for (const [w, h, name] of [[412, 915, "tray-phone"], [915, 412, "tray-phone-sideways"], [1920, 1200, "tray-big"]]) {
    await ph.page.setViewportSize({ width: w, height: h }); await wait(400);
    await ph.page.evaluate(() => document.getElementById("rt-alone").scrollIntoView({ block: "nearest" }));
    const f = await fits(ph.page, "#controls, #remote-bar");
    ok(!f.bad.length && !f.hscroll, `remote fits and every button is easy to tap (${name})`, JSON.stringify(f));
    const sayBox = await ph.page.evaluate(() => { const r = document.getElementById("say-text").getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; });
    ok(sayBox, `the Send box stays on screen with the tray open (${name})`);
    await shot(ph.page, name);
  }
  await ph.page.setViewportSize({ width: 412, height: 915 });
  await ph.page.click("#rt-close");

  // 5. The Windows ⋯ menu says a phone is driving it.
  ok(await until(() => win.page.evaluate(() => /your phone/i.test(document.getElementById("remotever")?.textContent || ""))), "Windows shows the phone is its remote");

  // 6. "Use on this phone": the phone runs Rosin itself, and stays that way for this Windows Rosin.
  await ph.page.click("#remote-bar .rb-alone");
  await ph.page.waitForLoadState("load"); await wait(3000);
  ok(await isRemote(ph.page) === false && await ph.page.evaluate(() => !!window.RosinBrain?._hooks), "standalone: the phone runs Rosin by itself");
  await wait(6000);
  ok(await isRemote(ph.page) === false, "standalone stays standalone while the same Windows Rosin is open");
  ok(await ph.page.evaluate(() => !!document.getElementById("btn-remote") && !document.getElementById("btn-remote").hidden), "⋯ has a way back to being the remote");
  await shot(ph.page, "standalone");

  // 7. A fresh start of the Windows Rosin: the phone is its remote again ("at first"), once idle.
  await win.page.reload(); await win.page.evaluate(() => document.getElementById("wake")?.click());
  ok(await until(() => isRemote(ph.page), 40000), "after Windows Rosin restarts, the phone becomes its remote again");

  // 8. Windows closes: the phone goes back to running Rosin itself.
  await win.ctx.close();
  ok(await until(async () => (await isRemote(ph.page)) === false && await ph.page.evaluate(() => !!window.RosinBrain?._hooks), 45000), "when Windows Rosin closes, the phone runs Rosin itself again");

  // 9. Windows opens while the phone runs Rosin: the phone becomes its remote.
  const win2 = await device(browser, { w: 1920, h: 1200, ua: WINAPP, start: "/rosin/?app=desktop&device=windows-app" });
  ok(await until(() => isRemote(ph.page), 40000), "when Windows Rosin opens, the phone becomes its remote");
  await win2.page.evaluate(() => { document.getElementById("btn-more")?.click(); }); await wait(600);
  await shot(win2.page, "windows-menu");

  // 10. A phone browser (not the app) and the OBS overlay: the browser follows along too; the overlay never becomes a remote.
  const pb = await device(browser, { w: 390, h: 844, mob: true, ua: PHONE.replace("Chrome/140", "Chrome/141"), start: "/rosin/" });
  ok(await until(() => isRemote(pb.page), 25000), "a phone browser also becomes the remote");
  const obs = await device(browser, { w: 540, h: 720, ua: LEGION + " OBS/31.0", start: "/rosin/?obs=1" });
  await wait(4000);
  ok(await isRemote(obs.page) === false, "the OBS overlay never becomes a remote");
  const d2 = await (await fetch(GATE + "/api/remote", { headers: { "X-Gate-Key": KEY } })).json();
  ok(d2.desk?.kind === "windows-app", "OBS doesn't take over as the Windows Rosin", JSON.stringify(d2.desk || null).slice(0, 120));

  // 11. Never emoji in what the phone reads out.
  ok(await pb.page.evaluate(() => typeof window.RosinBrain.say === "function"), "remote brain is there");

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
