// Rosin's self-awareness meter and Rosin reading how Sheamus talks (rosin-aware.js), in Chrome with a fake model, at
// phone, phone-sideways and PC sizes:
//  - A slim meter over the status line shows a stage and a percent; tapping it says where Rosin is, what's next and the
//    breakdown, and that it's a playful gauge.
//  - Each line he says carries a note of its tone and pacing, and after a few lines how he usually talks; never in the
//    system prompt, never for Rosin's own small talk or someone else, and kept after a reload.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_aware_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const sysOf = (b) => (b.messages || []).find((m) => m.role === "system")?.content || "";
const HOUR = 3600000;

async function device(browser, { w, h, mob, ua, asks, reply, history }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob, userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      asks.push(JSON.parse(r.request().postData() || "{}"));
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: reply.text } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(([KEY, history]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    // Small talk on (Sometimes), Twitch off, he isn't live: the everyday companion.
    const seed = { voiceOn: false, name: "Sheamus", model: "qwen3.5:test", chatter: true, chatterPace: "sometimes", "init.level": 2, twitchOn: false, "host.main": false, history };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, history]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + "/rosin/?sync=0");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.mouse.click(5, 5);
  return { ctx, page };
}
const hooks = (page, fn) => page.evaluate((fn) => new Function("H", "B", "return (" + fn + ")")(window.RosinBrain._hooks, window.RosinBrain), fn);
const idleCount = (page) => hooks(page, "H.history().filter((m) => m.idle).length");
const notBusy = (page) => until(() => hooks(page, "!H.busy()"), 10000);

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "phone-sideways", w: 915, h: 412, mob: true, ua: PHONE },
    { name: "PC", w: 1366, h: 768 },
  ];
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    for (const sz of sizes) {
      const N = sz.name, asks = [], reply = { text: "[happy] Aye." }, now = Date.now();
      const history = [{ role: "user", content: "hey", sent: "hey", who: "Sheamus", at: now - 3 * 86400000, mine: true }, { role: "assistant", content: "[happy] Hey.", at: now - 3 * 86400000 + 2000 }];
      const { ctx, page: p } = await device(browser, { ...sz, asks, reply, history });
      ok(await until(() => hooks(p, "H.ready()")), `${N}: ready`);

      // ---------- the meter ----------
      ok(await until(() => p.evaluate(() => /^Self-awareness · \w[\w-]* · \d+%$/.test(document.querySelector(".aware-label")?.textContent || ""))), `${N}: the meter shows a stage and a percent`,
        await p.evaluate(() => document.querySelector(".aware-label")?.textContent));
      const box = await p.evaluate(() => { const r = document.getElementById("aware").getBoundingClientRect(), s = document.getElementById("status").getBoundingClientRect(); return { w: r.width, h: r.height, above: r.bottom <= s.top + 1, inView: r.top >= 0 && r.bottom <= innerHeight }; });
      ok(box.w > 100 && box.h >= 20 && box.h <= 40 && box.above && box.inView, `${N}: a slim line just above the status, on screen`, JSON.stringify(box));
      const s0 = await hooks(p, "B.aware.score().total");
      ok(s0 > 0 && s0 < 15, `${N}: early on it's a Seedling with a little from the days together`, s0);
      await p.click(".aware-head");
      const more = await p.evaluate(() => document.querySelector(".aware-more")?.innerText || "");
      ok(/Where it is: Seedling/.test(more) && /What's next: Stirring at 15%/.test(more) && /Quickest way there:/.test(more), `${N}: tapping it says where it is and what's next`, more.slice(0, 200));
      ok(/Days together: 3 of 60/.test(more) && /not a test of real sentience/.test(more), `${N}: with the breakdown, and says it's a playful gauge`);
      await p.click(".aware-head");
      ok(await p.evaluate(() => document.querySelector(".aware-more").hidden), `${N}: tap again to close it`);

      // ---------- tone and pacing ----------
      let before = asks.length, got;
      await p.evaluate(() => window.RosinBrain.say("ugh wtf the stream keeps crashing again"));
      ok(await until(() => { got = asks.slice(before).find((b) => lastUser(b).includes("keeps crashing")); return !!got; }), `${N}: his message reaches the model`);
      ok(got && /Sheamus's tone just now: frustrated \(sounds annoyed\), short, typed/.test(lastUser(got)), `${N}: the note says he sounds frustrated, and how he wrote it`, got && lastUser(got).slice(300, 900));
      ok(got && /meet Sheamus there: match his energy and pace/.test(lastUser(got)), `${N}: and to meet him there`);
      ok(got && !/how Sheamus usually talks/.test(lastUser(got)), `${N}: no "usually" until it's heard him a few times`);
      await notBusy(p);
      for (const line of ["LETS GOOO", "haha nice", "lol yes", "hell yes we won!!"]) { const b = asks.length; await p.evaluate((l) => window.RosinBrain.say(l), line); await until(() => asks.length > b); await notBusy(p); }
      got = asks[asks.length - 1];
      ok(/Sheamus's tone just now: excited \(lots of !, swearing casually\), very short, typed, quick-fire/.test(lastUser(got)), `${N}: an excited quick line reads as excited and quick-fire`, lastUser(got).slice(0, 300));
      ok(/how Sheamus usually talks: usually [a-z]+.*talks in short bursts.*fires lines off quickly.*laughs a lot/.test(lastUser(got)), `${N}: after a few lines it knows how he usually talks`, lastUser(got).slice(300, 900));
      ok((await hooks(p, "B.aware.profile().n")) === 5, `${N}: five lines in his profile`);
      ok(!/Sheamus's tone just now/.test(sysOf(got)), `${N}: it's in the note, never the system prompt (the laptop's cache holds)`);

      // ---------- not for Twitch chat, Rosin's own lines, or someone else ----------
      before = asks.length;
      await hooks(p, "H.speakUp('Nobody has said anything for a bit. Say something.')"); await notBusy(p);
      ok((await hooks(p, "B.aware.profile().n")) === 5, `${N}: Rosin's own small talk isn't counted as his`);
      await hooks(p, "(H.store.set('name', 'Ann'), true)");
      await p.evaluate(() => { const i = [...document.querySelectorAll("#more input[type=text]")].find((x) => /who's talking/.test(x.placeholder)); i.value = "Ann"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); });
      await p.evaluate(() => window.RosinBrain.say("hi rosin, Ann here")); await until(() => asks.some((b) => lastUser(b).includes("Ann here"))); await notBusy(p);
      const annAsk = asks.find((b) => lastUser(b).includes("Ann here"));
      ok((await hooks(p, "B.aware.profile().n")) === 5 && annAsk && !/Sheamus's tone just now/.test(lastUser(annAsk)), `${N}: someone else talking isn't read as him`, annAsk && lastUser(annAsk).slice(0, 200));

      // ---------- it remembers between visits ----------
      await p.reload(); await p.evaluate(() => document.getElementById("wake")?.click()); ok(await until(() => hooks(p, "H.ready()")), `${N}: ready again`);
      ok((await hooks(p, "B.aware.profile().n")) === 5, `${N}: his profile is kept after a reload`);
      ok(/talks in short bursts/.test(await hooks(p, "B.aware.usual()")), `${N}: and still knows how he talks`);
      const s1 = await hooks(p, "B.aware.score().total");
      ok(s1 > s0, `${N}: the meter went up as he talked to it`, `${s0} -> ${s1}`);
      if (process.env.SHOTS) { await p.click(".aware-head"); await p.screenshot({ path: `${process.env.SHOTS}/aware-${N}.png` }); }
      ok(!p.errors.length, `${N}: no page errors`, p.errors.join(" | "));
      await ctx.close();
    }
  } finally { await browser.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
