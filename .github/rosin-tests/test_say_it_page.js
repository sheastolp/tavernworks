// Rosin never sits on "..." forever (Sheamus, Dec 6: "Rosin needs to say what it is thinking instead of getting stuck
// thinking"), in Chrome with a fake laptop that streams slowly: a laptop that sends no words is let go after the time
// limit with a plain message and the "..." gone; a reply that stalls partway is said and shown up to where it got, and
// kept in the chat; a model stuck thinking is let go too; a quiet-moment line ("Rosin's got something to say") that
// never comes clears quietly; a normal reply is untouched, and a reply that keeps streaming slowly is never cut.
// At phone, Legion Go 2, PC and Windows app sizes.
// Run with the repo root on 127.0.0.1:8099: node test_say_it_page.js
require("./phones_standalone.js");
const https = require("https"), fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const SITE = "http://127.0.0.1:8099", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(200); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.17";

// The fake laptop: what /api/chat does next comes from `mode`.
let mode = "ok", stops = 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sayit-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", dir + "/k.pem", "-out", dir + "/c.pem", "-days", "1", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
const line = (o) => JSON.stringify(o) + "\n";
const server = https.createServer({ key: fs.readFileSync(dir + "/k.pem"), cert: fs.readFileSync(dir + "/c.pem") }, (req, res) => {
  const H = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Expose-Headers": "*" };
  const u = new URL(req.url, "https://x");
  if (req.method === "OPTIONS") { res.writeHead(204, H); return res.end(); }
  if (u.pathname === "/api/stop") { stops++; res.writeHead(200, { ...H, "content-type": "application/json" }); return res.end("{}"); }
  if (u.pathname === "/api/tags") { res.writeHead(200, { ...H, "content-type": "application/json" }); return res.end(JSON.stringify({ models: [{ name: "qwen3.5:test" }] })); }
  if (u.pathname !== "/api/chat") { res.writeHead(503, { ...H, "content-type": "application/json" }); return res.end('{"error":"no"}'); }
  req.resume();
  res.writeHead(200, { ...H, "content-type": "application/x-ndjson" });
  const m = mode;
  if (m === "ok") { res.write(line({ message: { content: "[happy] Aye, friend. " } })); res.write(line({ message: { content: "All is well." } })); return res.end(line({ done: true, done_reason: "stop" })); }
  if (m === "hang") return;   // headers, then nothing ever
  if (m === "stall") { res.write(line({ message: { content: "[happy] The torches are lit and the ale is cold. " } })); res.write(line({ message: { content: "And the bard is about to" } })); return; }
  if (m === "think") { const t = setInterval(() => { if (res.destroyed) return clearInterval(t); res.write(line({ message: { thinking: "Hmm, let me think about that some more. " } })); }, 300); res.on("close", () => clearInterval(t)); return; }
  if (m === "slow") {   // a word every 1.2 s for about 7 s: slow but alive, never cut
    const words = "Slow and steady wins the race, my friend, so here I am.".split(" "); let i = 0;
    const t = setInterval(() => { if (i < words.length) res.write(line({ message: { content: words[i++] + " " } })); else { clearInterval(t); res.end(line({ done: true, done_reason: "stop" })); } }, 600);
    res.on("close", () => clearInterval(t)); return;
  }
});

async function device(browser, port, { w, h, mob, ua, start = "/rosin/?sync=0" }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob, userAgent: ua, ignoreHTTPSErrors: true });
  await ctx.route(TAILNET + "/**", (r) => { const u = new URL(r.request().url()); return r.continue({ url: `https://127.0.0.1:${port}${u.pathname}${u.search}` }); });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await ctx.addInitScript(([KEY]) => {
    window.ROSIN_TEST_LIMITS = { first: 4000, idle: 3000, stall: 3000 };
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", model: "qwen3.5:test", chatter: false, twitchOn: false };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => { errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await until(() => page.evaluate(() => /Ready/.test(document.getElementById("status")?.textContent || "")), 15000);
  return { ctx, page, errors };
}
const thinking = (p) => p.evaluate(() => document.getElementById("rosin")?.classList.contains("thinking"));
const status = (p) => p.evaluate(() => document.getElementById("status")?.textContent || "");
const subs = (p) => p.evaluate(() => document.getElementById("subs")?.textContent || "");
const said = (p) => p.evaluate(() => (window.__said || []).join(" "));
const lastAnswer = (p) => p.evaluate(() => { const h = window.RosinBrain._hooks.history(); const a = [...h].reverse().find((m) => m.role === "assistant"); return a ? a.content : ""; });

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "Legion Go 2", w: 1280, h: 800, ua: LEGION },
    { name: "PC", w: 1366, h: 768 },
    { name: "Windows app", w: 1280, h: 800, ua: WINAPP, start: "/rosin/?app=desktop&device=windows-app&sync=0" },
  ];
  for (const s of sizes) {
    const d = await device(browser, port, s), P = d.page, tag = ` (${s.name})`;
    // What Rosin says out loud: every line that goes to the voice (the voice itself is off here).
    await P.evaluate(() => { window.__said = []; const R = window.Rosin, f = R.subs; R.subs = function (t) { if (t) window.__said.push(t); return f.apply(this, arguments); }; });

    mode = "ok";
    await P.evaluate(() => window.RosinBrain.ask("Hello there"));
    ok(/All is well/.test(await lastAnswer(P)), "a normal reply is untouched" + tag, await lastAnswer(P));
    ok(!(await thinking(P)), "no ... after a normal reply" + tag);

    mode = "hang"; stops = 0;
    const t0 = Date.now();
    const asking = P.evaluate(() => window.RosinBrain.ask("Are you there?"));
    ok(await until(() => thinking(P), 3000), "the ... shows while it waits" + tag);
    await asking;
    const took = Date.now() - t0;
    ok(took >= 3500 && took < 9000, "a laptop that sends no words is let go at the time limit" + tag, took + " ms");
    ok(!(await thinking(P)), "the ... is gone after the time limit" + tag);
    ok(/took too long/i.test(await status(P)), "it says plainly the laptop took too long" + tag, await status(P));
    ok(await until(async () => stops > 0, 3000), "the laptop is told to stop that reply" + tag);
    ok(!(await P.evaluate(() => window.RosinBrain._hooks.busy?.() ?? false)), "Rosin is free for the next thing" + tag);

    mode = "stall";
    await P.evaluate(() => { window.__said = []; });
    await P.evaluate(() => window.RosinBrain.ask("Tell me about the tavern"));
    ok(!(await thinking(P)), "no ... after a reply that stalled" + tag);
    // The first line is still on screen for about 3.6 s (voice off: 600 ms + 75 ms a letter) when the 3 s stall limit
    // lets the reply go, so the rest comes out once that line is done: wait for it rather than read it the same moment.
    // (the chat and the status are read first, as soon as the reply is let go)
    const kept = await lastAnswer(P), st = await status(P);
    await until(async () => /bard is about to/.test(await said(P)), 8000);
    const sa = await said(P);
    ok(/torches are lit/.test(sa) && /bard is about to/.test(sa), "what it had written is said, up to where it stopped" + tag, sa);
    ok(/bard is about to/.test(kept), "and kept in the chat" + tag, kept);
    ok(/said what it had/i.test(st), "the status says it went quiet partway" + tag, st);

    mode = "think";
    const t1 = Date.now();
    await P.evaluate(() => window.RosinBrain.ask("What's the meaning of it all?"));
    ok(Date.now() - t1 < 9000 && !(await thinking(P)), "a model stuck thinking is let go too" + tag, (Date.now() - t1) + " ms");
    ok(/took too long/i.test(await status(P)), "with the same plain message" + tag, await status(P));

    mode = "hang";
    const t2 = Date.now();
    await P.evaluate(() => window.RosinBrain._hooks.speakUpTest?.() ?? window.RosinBrain.ask("[cue] say something", { idle: true }));
    ok(Date.now() - t2 < 8000 && !(await thinking(P)), "a quiet-moment line that never comes clears by itself" + tag, (Date.now() - t2) + " ms");
    ok(!/took too long/i.test(await status(P)), "and quietly, with no error" + tag, await status(P));

    mode = "slow";
    await P.evaluate(() => window.RosinBrain.ask("Take your time"));
    ok(/here I am/.test(await lastAnswer(P)), "a slow reply that keeps coming is never cut" + tag, await lastAnswer(P));

    ok(!d.errors.length, "no page errors" + tag, d.errors.join(" | "));
    await d.ctx.close();
  }
  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
