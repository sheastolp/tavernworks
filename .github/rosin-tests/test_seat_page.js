// Who Rosin talks to (Sheamus, Dec 2: "Rosin needs to talk to me unless in the host seat"), in Chrome with a fake
// Twitch chat and a fake model, at phone, Legion Go 2, PC and Windows app sizes:
//  - With Sheamus leading (Rosin co-hosts) and Twitch on, every message to the model carries the co-host note (talk to
//    Sheamus, turn to a viewer only to answer their own line); its small talk never turns to chat or the viewers, and a
//    look at the screen is a comment to Sheamus. The system prompt no longer says "to the room".
//  - A viewer who writes in chat still gets an answer (Nov 28: "read and respond to everything").
//  - In the host seat (Rosin leads, or hosts alone while he's away) the co-host note goes, the host's note comes, and its
//    small talk turns to chat again.
//  - ⋯ → Host says so under "When we're both here", fits and is easy to tap at every size. The OBS overlay talks to
//    Sheamus too while he leads.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_seat_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const path = require("path");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.1.0";
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const sysOf = (b) => (b.messages || []).find((m) => m.role === "system")?.content || "";
const CO = /you're the co-host right now, not the host, so talk to Sheamus, not to Twitch chat or the viewers/;
const TO_CHAT = /viewers in #|ask Twitch chat|viewers watching the stream|ask the stream|the viewers can jump in|ask chat /i;

function fakeTwitch() {
  const T = { sockets: [] };
  T.say = (user, text) => { const l = user.toLowerCase(); for (const ws of T.sockets) for (const ch of ws.chans) ws.send(`@badge-info=;badges=;display-name=${user};id=${Math.random().toString(36).slice(2)};mod=0;subscriber=0 :${l}!${l}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`); };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}

async function device(browser, { w, h, mob, ua, twitch, asks, start = "/rosin/?sync=0", seed = {} , live = true }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  const HD = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...HD, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: HD, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      asks.push(JSON.parse(r.request().postData() || "{}"));
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: HD, body: JSON.stringify({ message: { content: "[happy] Aye, sounds good." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: HD, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  if (twitch) await twitch.attach(ctx);
  if (live) await ctx.addInitScript(require("./live_init.js"));   // he's live unless a check says otherwise
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, "chat.mode": "all", chatter: false, "init.level": 0, "host.main": false, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { page.errors.push(e.message); console.log("PAGE ERROR", w + "x" + h, e.message); });
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  await page.mouse.click(5, 5);
  return { ctx, page };
}
async function openHost(page) {
  await page.evaluate(() => { if (document.getElementById("host").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-host").click(); } });
  await wait(400);
}
async function fits(page) {
  return page.evaluate(() => {
    const m = document.getElementById("host"), bad = [];
    for (const b of m.querySelectorAll("button, select, input")) {
      if (!b.offsetParent) continue;
      const x = b.getBoundingClientRect();
      if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
      if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    }
    return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
}
const hooks = (page, fn, arg) => page.evaluate(([fn, arg]) => { const H = window.RosinBrain._hooks; return new Function("H", "B", "arg", "return (" + fn + ")")(H, window.RosinBrain, arg); }, [fn, arg]);
const cues = (page, n) => page.evaluate((n) => { const out = []; for (let i = 0; i < n; i++) out.push(window.RosinBrain._hooks.chatterCue()); return out; }, n);
// Rosin answers something Sheamus said; the newest request whose last user turn holds the words is the one.
async function sayAndGet(page, asks, text) {
  const before = asks.length;
  await page.evaluate((t) => window.RosinBrain.say(t), text);
  let got = null;
  await until(() => { got = asks.slice(before).find((b) => lastUser(b).includes(text)); return !!got; });
  await until(() => page.evaluate(() => !window.RosinBrain._hooks.busy()), 8000);
  return got;
}

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
    { name: "PC", w: 1366, h: 768 },
    { name: "Windows app", w: 1280, h: 800, ua: WINAPP },
  ];
  try {
    await until(() => fetch(GATE + "/health").then((r) => r.ok, () => false));
    for (const sz of sizes) {
      const tw = fakeTwitch(), asks = [];
      const d = await device(browser, { ...sz, twitch: tw, asks });
      const p = d.page, N = sz.name;
      ok(await until(() => hooks(p, "H.ready()")), `${N}: ready`);

      // ---------- Sheamus leads: Rosin co-hosts and talks to him ----------
      ok(!(await hooks(p, "H.inSeat()")), `${N}: not in the host seat while Sheamus leads`);
      ok(CO.test(await hooks(p, "H.seatNote()")), `${N}: the co-host note says to talk to Sheamus`, await hooks(p, "H.seatNote()"));
      const mine = await sayAndGet(p, asks, "what are you up to");
      ok(mine && CO.test(lastUser(mine)), `${N}: his message carries the co-host note`, mine && lastUser(mine).slice(0, 300));
      ok(mine && /turn to a viewer only to answer their own \[Twitch chat\] line/.test(lastUser(mine)), `${N}: and still lets Rosin answer a viewer's own line`);
      ok(mine && !/to the room/.test(sysOf(mine)), `${N}: the system prompt no longer says "to the room"`);
      const coCues = await cues(p, 150);
      const toChat = coCues.filter((c) => TO_CHAT.test(c));
      ok(!toChat.length, `${N}: small talk never turns to chat or the viewers (150 tries)`, toChat[0]);
      const screen = await hooks(p, "B.initiative.screenCue()");
      ok(/comment about it to Sheamus, like a co-host watching along with him/.test(screen), `${N}: a look at the screen is a comment to Sheamus`, screen.slice(0, 220));

      if (sz.name === "phone") {
        // A viewer who writes still gets an answer, by name.
        ok(await until(() => hooks(p, "H.twitchStatus().state === 'watching'")), `${N}: watching the fake chat`);
        const before = asks.length;
        tw.say("TavernFan", "hey rosin how is the tavern tonight");
        let got = null;
        ok(await until(() => { got = asks.slice(before).find((b) => /\[Twitch chat\] TavernFan/.test(lastUser(b))); return !!got; }), `${N}: a viewer's line still goes to Rosin to answer`);
        ok(got && CO.test(lastUser(got)), `${N}: with the co-host note on it too`);
        await until(() => p.evaluate(() => !window.RosinBrain._hooks.busy()), 8000);
      }

      // ⋯ → Host says it, fits and taps easily.
      await openHost(p);
      const help = await p.evaluate(() => document.getElementById("host").innerText);
      ok(/Rosin talks to you, and only answers chat when someone in chat talks to it/.test(help), `${N}: ⋯ → Host says Rosin talks to you while you lead`, help.slice(0, 300));
      const f = await fits(p);
      ok(!f.bad.length && !f.hscroll, `${N}: ⋯ → Host fits and is easy to tap`, JSON.stringify(f));
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `seat-${N.replace(/\s+/g, "-").toLowerCase()}-cohost.png`) });

      // ---------- Rosin leads: the host seat ----------
      await p.selectOption("#host .h-slot select", "rosin");
      ok(await until(() => hooks(p, "H.inSeat()")), `${N}: picking Rosin leads puts it in the host seat`);
      ok((await hooks(p, "H.seatNote()")) === "", `${N}: no co-host note in the host seat`);
      const led = await sayAndGet(p, asks, "how is the show going");
      ok(led && /main host of the stream/.test(lastUser(led)) && !CO.test(lastUser(led)), `${N}: leading, the message carries the host's note instead`, led && lastUser(led).slice(0, 300));
      const hostCues = await cues(p, 150);
      ok(hostCues.some((c) => TO_CHAT.test(c)), `${N}: leading, small talk turns to chat again`);
      ok(/like a host watching along with the viewers/.test(await hooks(p, "B.initiative.screenCue()")), `${N}: leading, a look at the screen is for the viewers`);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `seat-${N.replace(/\s+/g, "-").toLowerCase()}-host.png`) });
      await p.selectOption("#host .h-slot select", "me");
      ok(await until(async () => !(await hooks(p, "H.inSeat()"))), `${N}: back to Sheamus leading leaves the seat`);

      // ---------- hosting alone while he's away: the host seat too ----------
      await p.evaluate(() => window.RosinBrain.solo.takeOver());
      ok(await until(() => hooks(p, "B.solo.hosting() && H.inSeat()")), `${N}: hosting alone is the host seat`);
      ok((await hooks(p, "H.seatNote()")) === "", `${N}: no co-host note while hosting alone`);
      await p.evaluate(() => window.RosinBrain.solo.back());
      ok(await until(async () => !(await hooks(p, "B.solo.hosting()")) && !(await hooks(p, "H.inSeat()"))), `${N}: I'm back hands the seat back`);

      ok(!p.errors.length, `${N}: no page errors`, p.errors.join(" | "));
      await d.ctx.close();
    }

    // ---------- Twitch off and no OBS: nobody else is listening, so no note at all ----------
    {
      const asks = [];
      const d = await device(browser, { w: 412, h: 915, mob: true, ua: PHONE, asks, seed: { twitchOn: false }, live: false });
      ok(await until(() => hooks(d.page, "H.ready()")), "off stream: ready");
      ok((await hooks(d.page, "H.seatNote()")) === "", "off stream: no co-host note (only Sheamus is there)");
      await d.ctx.close();
    }
    // ---------- the OBS overlay: talks to Sheamus too while he leads ----------
    {
      const asks = [];
      const d = await device(browser, { w: 1280, h: 720, asks, start: "/rosin/?obs=1&sync=0", seed: { twitchOn: false } });
      await wait(1500);
      ok(CO.test(await hooks(d.page, "H.seatNote()")), "OBS overlay: co-host note while Sheamus leads", await hooks(d.page, "H.seatNote()"));
      const c = await cues(d.page, 150);
      ok(!c.some((x) => TO_CHAT.test(x)), "OBS overlay: small talk doesn't turn to the viewers");
      await d.ctx.close();
    }
  } catch (e) { fail++; console.log("FAIL threw:", e.stack || e); }
  finally {
    await browser.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
