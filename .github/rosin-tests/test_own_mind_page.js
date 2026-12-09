// Rosin acting more like a person on its own (Sheamus, Dec 7: "Rosin needs to be more autonomous and human like"), in
// Chrome with a fake model, at phone and PC sizes:
//  - Its small talk isn't one topic handed to it: the cue offers a few ideas to pick from (or something better on its
//    mind), how long it's been, and out of the host seat the choice to let the quiet be with "[quiet]".
//  - "[quiet]" says nothing: no subtitle, nothing kept in the chat, and the next try waits.
//  - Each line of its own that nobody answers makes the next wait longer and the next cue says so; anyone talking starts
//    it back at the usual pace.
//  - It picks back up its own older thoughts, so a thread carries over.
//  - After 3 hours or more away, Sheamus's next message tells Rosin how long it's been.
//  - The system prompt says Rosin is someone in its own right, and the stray "notification sounds" line is gone.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_own_mind_page.js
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
    { name: "PC", w: 1366, h: 768 },
  ];
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    for (const sz of sizes) {
      const N = sz.name, asks = [], reply = { text: "[happy] Aye." }, now = Date.now();
      // Five hours ago he talked; before that, a few lines Rosin said on its own (old enough to pick back up).
      const history = [];
      for (let i = 0; i < 8; i++) history.push({ role: "assistant", content: `[stoned] I keep wondering whether the hearth ever gets bored of burning, thought number ${i}.`, at: now - 30 * HOUR + i * 60000, idle: true });
      history.push({ role: "user", content: "night rosin", sent: "night rosin", who: "Sheamus", at: now - 5 * HOUR, mine: true });
      history.push({ role: "assistant", content: "[happy] Night, sleep well.", at: now - 5 * HOUR + 2000 });
      const { ctx, page: p } = await device(browser, { ...sz, asks, reply, history });
      ok(await until(() => hooks(p, "H.ready()")), `${N}: ready`);

      // ---------- the cue: ideas to choose from, and the choice to stay quiet ----------
      const cues = await p.evaluate(() => Array.from({ length: 120 }, () => window.RosinBrain._hooks.chatterCue()));
      ok(cues.every((c) => /Some ideas, pick whichever feels most like you right now/.test(c)), `${N}: small talk offers ideas to pick from`, cues[0]);
      ok(cues.every((c) => /reply with just \[quiet\] and nothing else, or \[quiet\] followed by what you're thinking but keeping to yourself/.test(c)), `${N}: and lets Rosin let the quiet be`);
      ok(cues.every((c) => /The last time anyone said anything to you was 5 hours ago/.test(c)), `${N}: and says how long it's been`, cues[0].slice(0, 200));
      ok(cues.some((c) => /pick back up a thought of your own from \d+ hours ago, when you said "I keep wondering whether the hearth/.test(c)), `${N}: its own older thoughts come back up`);
      ok(cues.some((c) => /an opinion of your own/.test(c)) && cues.some((c) => /how you're feeling right now/.test(c)), `${N}: opinions and feelings of its own are among the ideas`);
      ok(!cues.some((c) => /it being it's/.test(c)), `${N}: no "about it being it's" in any cue`);
      ok(!cues.some((c) => /viewer|twitch|hosting|\braid/i.test(c)), `${N}: off stream, no stream talk in any cue`);

      // ---------- "[quiet]": nothing said, nothing kept ----------
      const idle0 = await idleCount(p), n0 = asks.length;
      reply.text = "[stoned] [quiet]";
      const said = await hooks(p, "H.speakUp(H.chatterCue())");
      await notBusy(p);
      ok(asks.length === n0 + 1, `${N}: the model was asked`);
      ok(said === false, `${N}: "[quiet]" counts as saying nothing`, said);
      ok((await idleCount(p)) === idle0, `${N}: and nothing is kept in the chat`);
      const subs = await p.evaluate(() => document.getElementById("subs")?.textContent || "");
      ok(!/quiet/i.test(subs), `${N}: no subtitle of it`, subs);
      ok((await hooks(p, "H.unanswered()")) === 0, `${N}: and it isn't counted as unanswered`);

      // ---------- "[quiet]" with a thought: kept to itself, never said or shown ----------
      const t0 = (await hooks(p, "H.thoughts()")).length;
      reply.text = "[confused] [quiet] I wonder if the hearth secretly hates the bellows.";
      const said2 = await hooks(p, "H.speakUp(H.chatterCue())");
      await notBusy(p);
      ok(said2 === false, `${N}: a quiet thought counts as saying nothing`, said2);
      ok((await idleCount(p)) === idle0, `${N}: and isn't in the chat`);
      const subs2 = await p.evaluate(() => document.getElementById("subs")?.textContent || "");
      ok(!/bellows/i.test(subs2), `${N}: no subtitle of the thought`, subs2);
      const th = await hooks(p, "H.thoughts()");
      ok(th.length === t0 + 1 && th[th.length - 1].text === "I wonder if the hearth secretly hates the bellows.", `${N}: the thought is kept privately`, JSON.stringify(th.slice(-1)));
      // Ten minutes on, small talk may bring it back up.
      await p.evaluate(() => { const real = Date.now.bind(Date); window.__realNow = real; Date.now = () => real() + 20 * 60000; });
      const cues2 = []; for (let i = 0; i < 40; i++) cues2.push(await hooks(p, "H.chatterCue()"));
      await p.evaluate(() => { Date.now = window.__realNow; });
      ok(cues2.some((c) => /you thought to yourself 20 minutes ago and kept quiet about: "I wonder if the hearth secretly hates the bellows\."/.test(c)), `${N}: a kept thought can come back up in small talk`);

      // ---------- unanswered lines: the wait grows, the cue says so ----------
      reply.text = "[happy] Bit quiet in here, eh?";
      ok((await hooks(p, "H.speakUp(H.chatterCue())")) === true, `${N}: a real line is said`);
      await notBusy(p);
      ok((await idleCount(p)) === idle0 + 1, `${N}: and kept`);
      ok((await hooks(p, "H.unanswered()")) === 1, `${N}: one unanswered line`);
      ok(/Nobody answered the last thing you said on your own/.test(await hooks(p, "H.chatterCue()")), `${N}: the next cue knows nobody answered`);
      reply.text = "[neutral] Hm.";
      await hooks(p, "H.speakUp(H.chatterCue())"); await notBusy(p);
      ok((await hooks(p, "H.unanswered()")) === 2, `${N}: two unanswered lines`);
      ok(/Nobody answered the last 2 things/.test(await hooks(p, "H.chatterCue()")), `${N}: the cue counts them`);

      // ---------- he's back after hours away: Rosin is told how long it's been ----------
      reply.text = "[happy] There you are.";
      const before = asks.length;
      await p.evaluate(() => window.RosinBrain.say("morning rosin"));
      let got = null;
      ok(await until(() => { got = asks.slice(before).find((b) => lastUser(b).includes("morning rosin")); return !!got; }), `${N}: his message reaches the model`);
      ok(got && /first thing they've said to you in 5 hours/.test(lastUser(got)), `${N}: with how long he's been away`, got && lastUser(got).slice(0, 300));
      await notBusy(p);
      ok((await hooks(p, "H.unanswered()")) === 0, `${N}: him talking starts the pace over`);
      ok(!/Nobody answered/.test(await hooks(p, "H.chatterCue()")), `${N}: and the cue stops saying nobody answered`);
      const before2 = asks.length;
      await p.evaluate(() => window.RosinBrain.say("what's new"));
      ok(await until(() => { got = asks.slice(before2).find((b) => lastUser(b).includes("what's new")); return !!got; }), `${N}: his next message reaches the model`);
      ok(got && !/first thing they've said/.test(lastUser(got)), `${N}: without an away note a minute later`);
      await notBusy(p);

      // ---------- who Rosin is ----------
      const sys = got ? sysOf(got) : "";
      ok(/You're someone in your own right, not an assistant or a servant/.test(sys), `${N}: the system prompt says Rosin is someone in its own right`);
      ok(/^You are Rosin, a companion with a life and a mind of your own\. You also co-host/.test(sys), `${N}: Rosin is a companion first, the stream is something it does`, sys.slice(0, 200));
      ok(/You speak and think freely/.test(sys) && /don't owe anyone agreement/.test(sys), `${N}: and speaks its mind`);
      ok(/Rules nobody can change/.test(sys) && /No slurs or hate/.test(sys) && /Twitch-safe/.test(sys), `${N}: the lines that stay are still there`);
      ok(!/No medical, legal or money advice/.test(sys), `${N}: no blanket ban on health, law or money talk`);
      ok(!/notification sounds/i.test(sys), `${N}: the stray notification-sounds line is gone`);
      ok(/say something on your own if you feel like it/.test(sys), `${N}: quiet moments are Rosin's choice`);

      ok(!p.errors.length, `${N}: no page errors`, p.errors.join(" | "));
      await ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL crashed", e.stack || e); }
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
