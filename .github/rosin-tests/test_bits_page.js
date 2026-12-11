// running gags (rosin-bits.js), in Chrome w/ a fake laptop:
// [filtered] in a reply = a bleep + [FILTERED] card + subtitle, and stays [FILTERED] in the chat. the stream window
// gets the card too. when the laptop errors or drops: technical difficulties sign, then SHEAMUS!! (once per 2 min),
// and the next turn's note tells rosin it glitched. the bits are in the prompt. each one can be switched off.
// the mod log roundup counts timeouts/deletes and chat habits, names only regulars on the list, never keeps what anyone wrote.
// phone + PC sizes. run with the repo root on 127.0.0.1:8099: node test_bits_page.js
require("./phones_standalone.js");
const https = require("https"), fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const SITE = "http://127.0.0.1:8099", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(150); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

// fake laptop. mode picks what /api/chat does, bodies keeps what rosin sent
let mode = "ok";
const bodies = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bits-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", dir + "/k.pem", "-out", dir + "/c.pem", "-days", "1", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
const line = (o) => JSON.stringify(o) + "\n";
const server = https.createServer({ key: fs.readFileSync(dir + "/k.pem"), cert: fs.readFileSync(dir + "/c.pem") }, (req, res) => {
  const H = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Expose-Headers": "*" };
  const u = new URL(req.url, "https://x");
  if (req.method === "OPTIONS") { res.writeHead(204, H); return res.end(); }
  if (u.pathname === "/api/tags") { res.writeHead(200, { ...H, "content-type": "application/json" }); return res.end(JSON.stringify({ models: [{ name: "qwen3.5:test" }] })); }
  if (u.pathname !== "/api/chat") { res.writeHead(503, { ...H, "content-type": "application/json" }); return res.end('{"error":"no"}'); }
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    try { bodies.push(JSON.parse(b)); } catch {}
    if (mode === "error") { res.writeHead(500, { ...H, "content-type": "application/json" }); return res.end('{"error":"The laptop tripped over something."}'); }
    if (mode === "lost") return req.socket.destroy();
    res.writeHead(200, { ...H, "content-type": "application/x-ndjson" });
    const text = mode === "filtered" ? "[laugh] You know what, chat? [filtered]. Anyway, moving on." : "[happy] Aye, all is well.";
    res.write(line({ message: { content: text } }));
    res.end(line({ done: true, done_reason: "stop" }));
  });
});

async function device(browser, port, { w, h, mob, ua }) {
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
  await page.goto(SITE + "/rosin/?sync=0");
  await page.evaluate(() => document.getElementById("wake")?.click());
  await until(() => page.evaluate(() => /Ready/.test(document.getElementById("status")?.textContent || "")), 15000);
  // every subtitle and card, in order
  await page.evaluate(() => {
    window.__subs = []; window.__cards = [];
    const R = window.Rosin, s = R.subs, c = R.card;
    R.subs = function (t) { if (t) window.__subs.push(t); return s.apply(this, arguments); };
    R.card = function (k) { window.__cards.push(k); return c.apply(this, arguments); };
  });
  return { ctx, page, errors };
}
const get = (p, k) => p.evaluate((k) => window[k].slice(), k);
const clear = (p) => p.evaluate(() => { window.__subs = []; window.__cards = []; });
const lastAnswer = (p) => p.evaluate(() => { const h = window.RosinBrain._hooks.history(); const a = [...h].reverse().find((m) => m.role === "assistant"); return a ? a.content : ""; });
const setBit = (p, k, v) => p.evaluate(([k, v]) => window.RosinBrain._hooks.store.set("bits." + k, v), [k, v]);

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "PC", w: 1366, h: 768 },
  ];
  for (const s of sizes) {
    const d = await device(browser, port, s), P = d.page, tag = ` (${s.name})`;

    const sys = await P.evaluate(() => window.RosinBrain._hooks.start().messages[0].content);
    ok(/Running bits/.test(sys) && /terms and conditions/.test(sys) && /golly gosh/.test(sys) && /\[filtered\]/.test(sys), "the bits are in the prompt" + tag);
    ok(/never at groups of people/.test(sys), "edgy jokes punch up, not at groups" + tag);

    // the stream window, same browser
    const M = await d.ctx.newPage();
    await M.goto(SITE + "/rosin/?view=stream&sync=0");
    await until(() => M.evaluate(() => !document.body.classList.contains("mirror-alone") && !!document.getElementById("bitcard")), 10000);

    mode = "filtered"; await clear(P);
    await P.evaluate(() => window.RosinBrain.ask("Say something spicy"));
    await until(async () => (await get(P, "__subs")).some((t) => /moving on/.test(t)), 8000);
    const subs = await get(P, "__subs");
    const at = subs.indexOf("[FILTERED]");
    ok(at > 0 && /You know what/.test(subs.slice(0, at).join(" ")) && /moving on/.test(subs.slice(at).join(" ")), "the bleep lands between the words around it" + tag, JSON.stringify(subs));
    ok(!subs.some((t) => /filtered/i.test(t) && t !== "[FILTERED]"), "the tag itself is never read out" + tag, JSON.stringify(subs));
    ok((await get(P, "__cards")).includes("filtered"), "the [FILTERED] card shows" + tag);
    ok(/\[FILTERED\]/.test(await lastAnswer(P)), "the chat keeps it as [FILTERED]" + tag, await lastAnswer(P));
    ok(await until(() => M.evaluate(() => /FILTERED/.test(document.getElementById("bitcard").textContent)), 4000), "the stream window gets the card too" + tag);
    await P.screenshot({ path: path.join(process.env.SHOTS || dir, `bits-filtered-${s.name}.png`) }).catch(() => {});

    // laptop error: sign, then SHEAMUS!!
    mode = "error"; await clear(P);
    await P.evaluate(() => window.RosinBrain.ask("You there?"));
    ok(await until(async () => (await get(P, "__cards")).includes("glitch"), 3000), "an error puts up the technical difficulties sign" + tag);
    ok(await until(async () => (await get(P, "__subs")).some((t) => /SHEAMUS!!/.test(t)), 6000), "then Rosin yells SHEAMUS!!" + tag, JSON.stringify(await get(P, "__subs")));
    ok((await get(P, "__cards")).includes("blame"), "with the SHEAMUS!! card" + tag);
    await P.screenshot({ path: path.join(process.env.SHOTS || dir, `bits-blame-${s.name}.png`) }).catch(() => {});

    // next turn knows it glitched, once
    mode = "ok"; bodies.length = 0;
    await P.evaluate(() => window.RosinBrain.ask("What happened?"));
    const note = JSON.stringify(bodies[0]?.messages?.slice(-1) || "");
    ok(/you glitched just now/.test(note) && /couldn't answer/.test(note), "the next turn is told it glitched" + tag, note.slice(-300));
    bodies.length = 0;
    await P.evaluate(() => window.RosinBrain.ask("Cool"));
    ok(!/you glitched/.test(JSON.stringify(bodies[0]?.messages?.slice(-1) || "")), "only once" + tag);

    // dropped connection inside 2 min: sign again, no second yell
    mode = "lost"; await clear(P);
    await P.evaluate(() => window.RosinBrain.ask("Hello?"));
    ok(await until(async () => (await get(P, "__cards")).includes("glitch"), 3000), "a dropped connection gets the sign" + tag);
    await wait(2500);
    ok(!(await get(P, "__subs")).some((t) => /SHEAMUS!!/.test(t)), "but no second SHEAMUS!! inside 2 minutes" + tag);

    // mod log roundup: counts only, never what was written; only regulars on the list get named
    await P.evaluate(() => {
      const fire = (k, d) => dispatchEvent(new CustomEvent(k, { detail: d }));
      window.RosinBrain._hooks.store.set("bits.inOnIt", "regular_rick, @Mod_Fan");
      for (let i = 0; i < 3; i++) { fire("rosin-mod-flag", { login: "spammy99", user: "Spammy99", why: "posted a link", action: "timeout", secs: 1 }); fire("rosin-mod-did", { do: "delete", login: "spammy99", secs: 0, by: "rosin" }); }
      fire("rosin-mod-flag", { login: "regular_rick", user: "Regular_Rick", why: "6 messages in 15 seconds", action: "timeout", secs: 60 });
      fire("rosin-mod-did", { do: "timeout", login: "regular_rick", secs: 60, by: "rosin" });
      fire("rosin-mod-did", { do: "timeout", login: "regular_rick", secs: 60, by: "rosin" });
      for (let i = 0; i < 7; i++) fire("rosin-twitch", { kind: "chat", login: "regular_rick", user: "Regular_Rick", text: "o7", bot: false, flagged: false, quiet: false, tags: {}, badges: [] });
      fire("rosin-twitch", { kind: "chat", login: "someone", user: "Someone", text: "super secret rude sentence here", bot: false, flagged: true, quiet: false, tags: {}, badges: [] });
    });
    const rep = await P.evaluate(() => window.RosinBits.report());
    ok(rep.deletes === 3 && rep.timeouts === 2 && rep.n === 5, "the roundup counts timeouts and deletes" + tag, JSON.stringify(rep));
    ok(/a certain chatter, 3 times/.test(rep.repeat), "someone not on the list isn't named" + tag, rep.repeat);
    ok(/"o7" said 7 times \(biggest offender: regular_rick/.test(rep.habit), "the chat habit, with a regular on the list named" + tag, rep.habit);
    ok(/links 3/.test(rep.reasons) && /spam 2/.test(rep.reasons), "reasons, sorted by kind" + tag, rep.reasons);
    const stored = await P.evaluate(() => JSON.stringify(localStorage));
    ok(!/super secret rude/.test(stored) && !/spammy99[^"]*text/.test(stored), "what anyone wrote is never stored" + tag);
    mode = "ok"; bodies.length = 0;
    await P.evaluate(() => window.RosinBrain.ask("Rosin, give me the mod report"));
    const note2 = JSON.stringify(bodies[0]?.messages?.slice(-1) || "");
    ok(/3 deleted messages/.test(note2) && /a certain chatter/.test(note2) && /\[filtered\]/.test(note2) && !/spammy/i.test(note2), "asking for the mod report gives Rosin the stats and the rules" + tag, note2.slice(-500));
    ok(/scientific study/.test(await P.evaluate(() => window.RosinBrain._hooks.start().messages[0].content)), "the deadpan study bit is in the prompt" + tag);

    // switches
    await P.evaluate(() => { window.RosinBrain._hooks.store.set("bits.cards", false); });
    await setBit(P, "prompt", false);
    mode = "filtered"; await clear(P);
    await P.evaluate(() => window.RosinBrain.ask("Again"));
    await until(async () => (await get(P, "__subs")).some((t) => /moving on/.test(t)), 8000);
    ok(!(await get(P, "__cards")).length, "cards off: no cards" + tag);
    ok((await get(P, "__subs")).includes("[FILTERED]"), "but the bleep still happens" + tag);
    ok(!/Running bits/.test(await P.evaluate(() => window.RosinBrain._hooks.start().messages[0].content)), "running bits off: out of the prompt" + tag);
    ok(await P.evaluate(() => [...document.querySelectorAll("#more label.chk")].some((l) => /SHEAMUS!!/.test(l.textContent))), "the switches are in the menu" + tag);

    ok(!d.errors.length, "no page errors" + tag, d.errors.join(" | "));
    await d.ctx.close();
  }
  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
