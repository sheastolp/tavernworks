// the self-awareness meter adds up every device (Sheamus, Dec 10: "needs to be a cumulation of the devices not just 1"):
// a phone and a PC, both synced through the real gate, each talked to separately, both show the same totals; a reload
// keeps them; the breakdown says how many devices it's adding up. (setup below copied from test_aware_page.js)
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
  await page.goto(SITE + "/rosin/");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.mouse.click(5, 5);
  return { ctx, page };
}
const hooks = (page, fn) => page.evaluate((fn) => new Function("H", "B", "return (" + fn + ")")(window.RosinBrain._hooks, window.RosinBrain), fn);
const idleCount = (page) => hooks(page, "H.history().filter((m) => m.idle).length");
const notBusy = (page) => until(() => hooks(page, "!H.busy()"), 10000);

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    const now = Date.now();
    const hist = (daysAgo) => [{ role: "user", content: "hey", sent: "hey", who: "Sheamus", at: now - daysAgo * 86400000, mine: true }, { role: "assistant", content: "[happy] Hey.", at: now - daysAgo * 86400000 + 2000 }];
    const A = await device(browser, { name: "phone", w: 412, h: 915, mob: true, ua: PHONE, asks: [], reply: { text: "[happy] Aye." }, history: hist(10) });
    const Bd = await device(browser, { name: "PC", w: 1366, h: 768, asks: [], reply: { text: "[happy] Aye." }, history: hist(3) });
    for (const d of [A, Bd]) ok(await until(() => hooks(d.page, "H.ready()")), "ready");
    const talk = async (d, n) => { for (let i = 0; i < n; i++) { await d.page.evaluate((i) => window.RosinBrain.ask("line number " + i + " lol"), i); await notBusy(d.page); } };
    await talk(A, 3); await talk(Bd, 2);
    for (const d of [A, Bd]) await hooks(d.page, "B.aware.share()");
    const tot = (d) => hooks(d.page, "B.aware.totals()");
    ok(await until(async () => (await tot(A)).devices === 2 && (await tot(Bd)).devices === 2, 15000), "each device sees the other", JSON.stringify([await tot(A), await tot(Bd)]));
    const ta = await tot(A), tb = await tot(Bd);
    ok(ta.said === 7 && tb.said === 7, "times talked to it: both devices add up to 7 (1+3 and 1+2)", JSON.stringify([ta, tb]));
    ok(ta.talk === 5 && tb.talk === 5, "how it knows his way of talking: 3 + 2 lines on both", JSON.stringify([ta.talk, tb.talk]));
    const days = (t) => Math.floor((Date.now() - t.since) / 86400000);
    ok(days(ta) === 10 && days(tb) === 10, "days together: from the earliest device (10 days), on both", JSON.stringify([days(ta), days(tb)]));
    const pct = (d) => d.page.evaluate(() => document.querySelector(".aware-label").textContent);
    await hooks(A.page, "B.aware.draw()"); await hooks(Bd.page, "B.aware.draw()");
    ok((await pct(A)) === (await pct(Bd)), "the same meter on both", JSON.stringify([await pct(A), await pct(Bd)]));
    await A.page.click(".aware-head");
    ok(/across your 2 Rosin devices/.test(await A.page.evaluate(() => document.querySelector(".aware-fine")?.textContent || "")), "the breakdown says it's 2 devices");
    // more talk on the PC reaches the phone
    await talk(Bd, 1); await hooks(Bd.page, "B.aware.share()");
    ok(await until(async () => (await tot(A)).said === 8, 15000), "new talk on one device reaches the other", JSON.stringify(await tot(A)));
    await A.page.reload(); await A.page.evaluate(() => document.getElementById("wake")?.click());
    ok(await until(async () => (await tot(A).catch(() => ({}))).said === 8, 15000), "kept after a reload", JSON.stringify(await tot(A).catch(() => ({}))));
    ok(!A.page.errors.length && !Bd.page.errors.length, "no page errors", [...A.page.errors, ...Bd.page.errors].join(" | "));
  } finally { await browser.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
