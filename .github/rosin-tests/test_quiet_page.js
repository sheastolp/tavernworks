// Viewers Rosin leaves alone (chat.quiet), in Chrome with a fake Twitch chat and a fake model: someone on the list is
// never answered, named or counted in a game summary; a viewer saying "Rosin, leave me alone" goes on by themselves and
// "you can talk to me again" takes them off; !rosinignore works for Sheamus, his mods and RosinHost but not for other
// viewers on anyone but themselves; ⋯ → Twitch adds and removes names and fits at phone, Legion Go 2, PC and Windows
// app sizes.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_quiet_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
const { chromium } = require("playwright");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.17";

function fakeTwitch() {
  const T = { sockets: [] };
  T.say = (user, text, tags = "") => {
    const l = user.toLowerCase();
    for (const ws of T.sockets) for (const ch of ws.chans)
      ws.send(`@badge-info=;badges=;display-name=${user};id=${Math.random().toString(36).slice(2)};mod=0;subscriber=0${tags ? ";" + tags : ""} :${l}!${l}@x.tmi.twitch.tv PRIVMSG #${ch} :${text}\r\n`);
  };
  T.attach = (ctx) => ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.chans = []; T.sockets.push(ws);
    ws.onMessage((m) => { for (const line of String(m).split("\r\n")) { const j = /^JOIN #(\w+)/.exec(line); if (j) { ws.chans.push(j[1]); ws.send(`@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #${j[1]}\r\n`); } } });
  });
  return T;
}

async function device(browser, { w, h, mob, ua, start = "/rosin/?sync=0", twitch, asks, seed = {} }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob || /Edg/.test(ua || ""), userAgent: ua });
  await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
  const H = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*" };
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS" && (u.pathname === "/api/tags" || u.pathname === "/api/chat"))
      return r.fulfill({ status: 204, headers: { ...H, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": r.request().headers()["access-control-request-headers"] || "*" } });
    if (u.pathname === "/api/tags") return r.fulfill({ status: 200, contentType: "application/json", headers: H, body: JSON.stringify({ models: [{ name: "qwen3.5:test" }] }) });
    if (u.pathname === "/api/chat") {
      const body = JSON.parse(r.request().postData() || "{}");
      asks.push(body);
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: H, body: JSON.stringify({ message: { content: "[happy] Aye, friend." } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: H, body: '{"error":"no"}' });
    try { return r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort(); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await twitch.attach(ctx);
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, chatter: false, "chat.modev": 2, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + start);
  await page.evaluate(() => document.getElementById("wake")?.click());
  return { ctx, page };
}
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const gameMsg = (b) => (b.messages || []).filter((m) => m.role === "user").map((m) => String(m.content)).find((t) => /\[Twitch chat game\]/.test(t)) || "";
const allText = (b) => (b.messages || []).filter((m) => m.role !== "system").map((m) => m.content).join("\n");
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const list = (d) => d.page.evaluate(() => window.RosinBrain._hooks.quiet.list());

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
    { name: "PC", w: 1366, h: 768 },
    { name: "Windows app", w: 1280, h: 800, ua: WINAPP, start: "/rosin/?app=desktop&device=windows-app&sync=0" },
  ];
  let first = true;
  for (const s of sizes) {
    const tw = fakeTwitch(), asks = [];
    const d = await device(browser, { ...s, twitch: tw, asks, seed: { "chat.quiet": ["zed"] } });
    ok(await until(() => d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching")), `${s.name}: watching the fake chat`);
    if (first) {
      // 1. Zed is on the list: never answered, even naming Rosin. Bo is.
      tw.say("Zed", "rosin what's up?");
      tw.say("Bo", "rosin what game is this?");
      ok(await until(() => asks.length >= 1), "Bo gets an answer");
      await wait(7000);
      ok(asks.length === 1 && /Bo: rosin what game is this/.test(lastUser(asks[0])) && !/Zed/.test(allText(asks[0])), "Zed, on the list, isn't answered or mentioned", asks.map(lastUser).join(" | "));
      // 2. Someone replying to Zed: Zed's words stay out, and Rosin is told to leave Zed out.
      tw.say("Ola", "rosin isn't that right?", "reply-parent-user-login=zed;reply-parent-display-name=Zed;reply-parent-msg-body=my\\ssecret\\sline");
      ok(await until(() => asks.length >= 2), "a reply to Zed from someone else is still answered");
      const b2 = asks[1] || { messages: [] };
      ok(!/my secret line/.test(allText(b2)) && /Zed asked not to be talked to/.test(allText(b2)), "without Zed's words, and with a note to leave Zed out", lastUser(b2));
      // 3. A viewer asks Rosin to leave them alone: on the list, and not answered from then on.
      await wait(5500);
      tw.say("Amy", "rosin please leave me alone");
      ok(await until(async () => (await list(d)).includes("amy")), "\"Rosin, please leave me alone\" puts Amy on the list");
      await wait(6000);
      ok(asks.length === 2, "and that line isn't answered", String(asks.length));
      tw.say("Amy", "rosin what's on tap tonight?");
      await wait(7000);
      ok(asks.length === 2, "nor anything Amy says after", String(asks.length));
      tw.say("Amy", "ok rosin you can talk to me again");
      ok(await until(async () => !(await list(d)).includes("amy")), "\"you can talk to me again\" takes Amy off");
      await wait(5500);
      tw.say("Amy", "rosin what's on tap tonight?");
      ok(await until(() => asks.length >= 3), "and Amy is answered again");
      // 4. !rosinignore: a mod and RosinHost can put others on; a plain viewer only themselves.
      tw.say("Cy", "!rosinignore bo");
      await wait(1500);
      ok(!(await list(d)).includes("bo"), "a plain viewer can't put someone else on the list");
      tw.say("Mo", "!rosinignore @Bo", "badges=moderator/1");
      ok(await until(async () => (await list(d)).includes("bo")), "a mod's !rosinignore @Bo puts Bo on");
      tw.say("RosinHost", "!rosinignore dee");
      ok(await until(async () => (await list(d)).includes("dee")), "RosinHost's !rosinignore dee puts Dee on");
      tw.say("Stonedsheamus", "!rosinunignore bo", "badges=broadcaster/1");
      ok(await until(async () => !(await list(d)).includes("bo")), "Sheamus's !rosinunignore bo takes Bo off");
      tw.say("Cy", "!rosinignore me");
      ok(await until(async () => (await list(d)).includes("cy")), "a viewer's !rosinignore me puts themselves on");
      tw.say("Mo", "!rosinignore stonedsheamus", "badges=moderator/1");
      await wait(1500);
      ok(!(await list(d)).includes("stonedsheamus"), "Sheamus himself can't go on the list");
      // 5. A game: Zed's moves aren't counted or named in the summary.
      const n0 = asks.length;
      tw.say("Zed", "a1 5"); tw.say("Ola", "b2 3"); tw.say("Bo", "c3 4");
      ok(await until(() => asks.slice(n0).some((b) => gameMsg(b)), 70000), "the game gets its summary");
      const g = asks.slice(n0).find((b) => gameMsg(b)) || { messages: [] };
      ok(/2 viewers played 2 sudoku moves/.test(gameMsg(g)) && !/Zed/.test(gameMsg(g)) && !/a1 5/i.test(allText(g)), "Zed isn't counted or named in it", gameMsg(g) || allText(g).slice(-600));
      first = false;
    }
    // ⋯ → Twitch: the list, Add and Remove, and it fits.
    await d.page.evaluate(() => { if (document.getElementById("twitch").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-twitch").click(); } document.getElementById("fold-twitch-quiet").open = true; });
    await wait(400);
    const shown = await d.page.evaluate(() => document.getElementById("twitch").innerText);
    ok(/Viewers Rosin leaves alone/.test(shown) && /\bzed\b/i.test(shown) && /!rosinignore name/.test(shown), `${s.name}: ⋯ → Twitch shows the list and how to use it`, shown.slice(0, 400));
    const input = d.page.locator("#twitch .tw-qrow input");
    await input.scrollIntoViewIfNeeded(); await input.fill("@Yan_Plays");
    await d.page.locator("#twitch .tw-qrow button").click();
    ok(await until(async () => (await list(d)).includes("yan_plays")), `${s.name}: Add puts a name on (the @ comes off)`);
    await input.fill("not a name!"); await d.page.locator("#twitch .tw-qrow button").click(); await wait(200);
    ok(/Couldn't add it/.test(await d.page.evaluate(() => document.getElementById("twitch").innerText)), `${s.name}: a bad name says why it wasn't added`);
    const fit = await d.page.evaluate(() => {
      const m = document.getElementById("twitch"), bad = [];
      for (const b of m.querySelectorAll("button, select, input")) {
        if (!b.offsetParent) continue;
        const x = b.getBoundingClientRect();
        if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
        if (b.matches(".tw-qrow *, .tw-qlist button") && x.height < 44) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
      }
      return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
    });
    ok(!fit.bad.length && !fit.hscroll, `${s.name}: ⋯ → Twitch fits and its controls are easy to tap`, JSON.stringify(fit));
    await d.page.locator("#twitch .tw-qlist li", { hasText: "Yan_Plays" }).locator("button").scrollIntoViewIfNeeded();
    if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/quiet-${s.name.replace(/\W+/g, "-")}.png` });
    await d.page.locator("#twitch .tw-qlist li", { hasText: "Yan_Plays" }).locator("button").click();
    ok(await until(async () => !(await list(d)).includes("yan_plays")), `${s.name}: Remove takes a name off`);
    await d.ctx.close();
  }
  // Rosin's own tool: Sheamus says "leave Kit alone" and the model's call puts Kit on.
  {
    const tw = fakeTwitch(), asks = [];
    const d = await device(browser, { ...sizes[2], twitch: tw, asks });
    await until(() => d.page.evaluate(() => window.RosinBrain._hooks.ready()));
    const out = await d.page.evaluate(async () => {
      const t = window.RosinBrain._hooks.extraTools.find((x) => x.def.function.name === "twitch_leave_alone");
      return t ? [await t.run({ action: "add", viewer: "Kit" }), await t.run({ action: "list" }), await t.run({ action: "remove", viewer: "kit" })] : null;
    });
    ok(out && /on the list now/.test(out[0]) && /kit/.test(out[1]) && /off the list/.test(out[2]), "Rosin's leave-alone tool adds, lists and removes", JSON.stringify(out));
    await d.ctx.close();
  }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
