// Rosin in Chrome with a fake Twitch chat and a fake model: it lets "lol" go by, answers the question, follows a viewer's
// follow-up without the name inside the 90 s wait, gives a quick burst one answer with the earlier lines as context,
// and ⋯ → Twitch says who it's talking with, at phone, Legion Go 2 and PC sizes. Viewers' game answers (sudoku moves)
// are summed up in one line instead of each read out.
// Run like test_sync.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_chatpick_page.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
require("./folds_open.js");   // the options it reads start open (they sit in folds in ⋯)
const { chromium } = require("playwright");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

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

async function device(browser, { w, h, mob, ua, twitch, asks, seed = { "chat.mode": "pick", "chat.modev": 2 } }) {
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
      const reply = "[happy] Aye, friend, that's a good one.";
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: H, body: JSON.stringify({ message: { content: reply } }) + "\n" + JSON.stringify({ done: true, done_reason: "stop" }) + "\n" });
    }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: H, body: '{"error":"no"}' });
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort());
  await twitch.attach(ctx);
  await ctx.addInitScript(([KEY, extra]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY);
    const seed = { voiceOn: false, name: "Sheamus", channel: "stonedsheamus", twitchOn: true, model: "qwen3.5:test", "chat.gap": 5, chatter: false, ...extra };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem("rosin.web." + k, JSON.stringify(v));
  }, [KEY, seed]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", w + "x" + h, e.message));
  await page.goto(SITE + "/rosin/?sync=0");
  await page.evaluate(() => document.getElementById("wake")?.click());
  return { ctx, page };
}
const lastUser = (b) => [...(b.messages || [])].reverse().find((m) => m.role === "user")?.content || "";
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  const sizes = [
    { name: "phone", w: 412, h: 915, mob: true, ua: PHONE },
    { name: "Legion Go 2", w: 1920, h: 1200, ua: LEGION },
    { name: "PC", w: 1366, h: 768 },
    { name: "Windows app", w: 1280, h: 800, ua: LEGION + " RosinApp/Windows Rosin/1.0.17" },
  ];
  let first = true;
  for (const s of sizes) {
    const tw = fakeTwitch(), asks = [];
    const d = await device(browser, { ...s, twitch: tw, asks });
    const watching = await until(() => d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching"));
    ok(watching, `${s.name}: watching the fake chat`);
    if (first) {
      // 1. "lol" and "gg" go by; the question gets the answer.
      tw.say("Amy", "lol"); tw.say("Cy", "gg");
      tw.say("Bo", "what game is this?");
      ok(await until(() => asks.length >= 1), `${s.name}: answers within a few seconds`);
      await wait(1500);
      ok(asks.length === 1 && /\[Twitch chat\] Bo: what game is this\?/.test(lastUser(asks[0])), `${s.name}: answers Bo's question, not "lol" or "gg"`, asks.map(lastUser).join(" | "));
      ok(/A note in parentheses before the line is recent chat/.test(asks[0].messages[0].content), "the system prompt explains the context note");
      // 2. Bo follows up without naming Rosin, inside the 90 s wait: still answered, and the first exchange is in view.
      await wait(5500);
      tw.say("Bo", "even the red ones?");
      ok(await until(() => asks.length >= 2), `${s.name}: answers Bo's follow-up without the name`, String(asks.length));
      const b2 = asks[1] || { messages: [] };
      ok(/Bo: even the red ones\?/.test(lastUser(b2)), "the follow-up is the line answered", lastUser(b2));
      ok(b2.messages.some((m) => m.role === "user" && /what game is this/.test(m.content)) && b2.messages.some((m) => m.role === "assistant" && /good one/.test(m.content)),
        "the earlier exchange with Bo is sent along");
      // 3. A burst from Cy gets one answer, newest line first, the others as a note.
      await wait(5500);
      tw.say("Cy", "ok so"); await wait(500);
      tw.say("Cy", "rosin i have a question"); await wait(600);
      tw.say("Cy", "what's the best tavern snack?");
      ok(await until(() => asks.length >= 3), `${s.name}: answers Cy's burst`);
      await wait(6500);
      const b3 = asks[2] || { messages: [] };
      ok(asks.length === 3, "one answer for the three quick lines", String(asks.length));
      ok(/Cy also just said: .*i have a question/.test(lastUser(b3)) && /Cy: what's the best tavern snack\?$/.test(lastUser(b3)), "the earlier lines ride along as context", lastUser(b3));
      const shown = await d.page.evaluate(() => window.RosinBrain._hooks.history().slice(-2)[0]?.content || "");
      ok(!/Chat context/.test(shown), "the context note isn't shown in the chat history", shown);
      // 4. Someone else's thread is let go.
      tw.say("Dee", "@Amy yeah that clip was wild last night");
      await wait(7000);
      ok(asks.length === 3, "a line aimed at another viewer isn't answered", String(asks.length));
      first = false;
    } else {
      tw.say("Bo", "rosin what's on tap tonight?");
      ok(await until(() => asks.length >= 1), `${s.name}: answers a line for Rosin`);
      await wait(1500);
    }
    // ⋯ → Twitch says who Rosin is talking with, and fits the screen.
    await d.page.evaluate(() => { if (document.getElementById("twitch").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-twitch").click(); } });
    await wait(500);
    const text = await d.page.evaluate(() => document.getElementById("twitch").innerText);
    ok(/Talking with [^.]*\bBo\b/.test(text), `${s.name}: ⋯ → Twitch says it's talking with Bo`, text.slice(0, 300));
    ok(/Answer everyone: every viewer gets an answer/.test(text) && /keeps their last few lines in mind/.test(text), `${s.name}: ⋯ → Twitch explains how it picks`);
    const fit = await d.page.evaluate(() => {
      const m = document.getElementById("twitch"), bad = [];
      for (const b of m.querySelectorAll("button, select, input")) {
        if (!b.offsetParent) continue;
        const x = b.getBoundingClientRect();
        if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
        if ((b.tagName === "BUTTON" || b.tagName === "SELECT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
      }
      return { bad, hscroll: document.documentElement.scrollWidth > innerWidth };
    });
    ok(!fit.bad.length && !fit.hscroll, `${s.name}: ⋯ → Twitch fits and its controls are easy to tap`, JSON.stringify(fit));
    if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/chatpick-${s.name.replace(/\W+/g, "-")}.png` });
    await d.ctx.close();
  }
  // Answer everyone (the default, and what an old saved "pick" becomes): every viewer gets an answer, a busy chat is
  // answered several at a time, and nobody is dropped.
  for (const s of sizes) {
    const tw = fakeTwitch(), asks = [];
    const d = await device(browser, { ...s, twitch: tw, asks, seed: s.name === "PC" ? { "chat.mode": "pick" } : {} });
    await until(() => d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching"));
    ok(await d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().mode) === "all", `${s.name}: answers everyone by default (an old “pick” moves over too)`);
    const lines = [["Amy", "lol"], ["Cy", "gg"], ["Bo", "what game is this?"], ["Dee", "@Amy yeah that clip was wild"], ["Eve", "this stream is so chill"],
      ["StonedSheamus", "chat be nice to each other", "badges=broadcaster/1"], ["Fin", "first time here"], ["Gus", "nice"], ["Hal", "W"], ["Ivy", "gg"]];
    for (const [u, t, tags] of lines) tw.say(u, t, tags);
    const everyone = () => { const all = asks.map(lastUser).join("\n"); return lines.every(([u, t]) => all.includes(`[Twitch chat] ${u}: ${t}`)); };
    ok(await until(everyone, 40000), `${s.name}: every one of the ${lines.length} viewers is answered`, asks.map(lastUser).join(" || "));
    ok(asks.length <= 3, `${s.name}: a busy chat is answered a few viewers at a time (${asks.length} replies)`, String(asks.length));
    ok(/viewers at once: answer each of them by name/.test(lastUser(asks[0])), `${s.name}: the model is told to answer each by name`);
    const shown = await d.page.evaluate(() => window.RosinBrain._hooks.history().filter((m) => m.role === "user").map((m) => m.content).join(" "));
    ok(!/Chat context|viewers at once/.test(shown), `${s.name}: notes for the model aren't shown in the chat history`);
    if (s.name === "phone") {
      // Conversation memory still works: Bo comes back, and the earlier exchange is in what the model sees.
      await wait(6000);
      tw.say("Bo", "even the red ones?");
      const n = asks.length;
      ok(await until(() => asks.length > n), "a follow-up is answered");
      const b = asks[asks.length - 1];
      ok(b.messages.some((m) => m.role === "user" && /Bo: what game is this/.test(m.content)), "Bo's earlier line is still in view", lastUser(b));
    }
    await d.ctx.close();
  }
  // A game in chat: sudoku moves from several viewers are summed up in one short line, never read out one by one,
  // while normal chat still gets answered. A bot's moves don't count.
  for (const s of sizes) {
    const tw = fakeTwitch(), asks = [];
    // A cut-down nickname saved by the old version ("Chris") is dropped, not reused.
    const d = await device(browser, { ...s, twitch: tw, asks, seed: { "chat.nicks": { christopherplays_tv: "Chris" } } });
    await until(() => d.page.evaluate(() => window.RosinBrain._hooks.twitchStatus().state === "watching"));
    // A bot of his own, added in ⋯ → Twitch, is ignored like the common ones.
    await d.page.evaluate(() => { if (document.getElementById("twitch").hidden) { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); document.getElementById("btn-twitch").click(); } });
    await wait(400);
    const botsIn = d.page.locator('#twitch input[placeholder^="e.g. mybot"]');
    ok(await botsIn.isVisible(), `${s.name}: ⋯ → Twitch has a field for other bots`);
    await botsIn.fill("@MyHelperBot, , x"); await botsIn.dispatchEvent("change");
    const savedBots = await d.page.evaluate(() => JSON.parse(localStorage.getItem("rosin.web.chat.bots") || "null"));
    ok(savedBots === "myhelperbot", `${s.name}: the bot names are cleaned up and saved`, String(savedBots));
    const fit = await d.page.evaluate(() => [...document.querySelectorAll("#twitch input, #twitch select, #twitch button")].filter((b) => b.offsetParent).every((b) => { const x = b.getBoundingClientRect(); return x.left >= -1 && x.right <= innerWidth + 1; }) && document.documentElement.scrollWidth <= innerWidth);
    ok(fit, `${s.name}: the Twitch panel still fits the screen`);
    await d.page.evaluate(() => document.getElementById("btn-twitch").click());
    await wait(300);
    const moves = [["Amy", "B7 4"], ["Bo", "b7 5"], ["Cy", "c3 1"], ["Amy", "d4 2, e5 6"], ["Dee", "A1A3?67"], ["Eve", "f6=3"],
      ["Bo", "g2 8"], ["Amy", "h1 9"], ["Nightbot", "i9 1"], ["Cy", "a2 7"]];
    for (const [u, t] of moves) { tw.say(u, t); await wait(150); }
    // Dice and GuildScribe are left alone: GuildScribe answers those.
    tw.say("Gus", "rolled a nat 20!"); tw.say("Hal", "!roll 2d6"); tw.say("GuildScribe", "Hal rolls 2d6: 3 + 5 = 8");
    tw.say("Ivy", "nice one guildscribe", "reply-parent-user-login=guildscribe;reply-parent-display-name=GuildScribe;reply-parent-msg-body=Hal\\srolls");
    // PokemonCommunityGame and his own bot are ignored entirely: no answer, no nickname, not in a summary.
    tw.say("PokemonCommunityGame", "A wild Pidgey appears! Type !pokecatch to catch it"); tw.say("PokemonCommunityGame", "c5 4");
    tw.say("MyHelperBot", "Remember to follow the stream for more adventures!");
    tw.say("Fin", "how long have you been streaming today?");
    ok(await until(() => asks.some((b) => /Fin: how long have you been streaming/.test(lastUser(b))), 15000), `${s.name}: normal chat is still answered during a game`);
    ok(await until(() => asks.some((b) => /\[Twitch chat game\]/.test(lastUser(b))), 45000), `${s.name}: the game gets one summary`, asks.map(lastUser).join(" || "));
    await wait(1500);
    const all = asks.map(lastUser).join("\n");
    ok(!moves.some(([u, t]) => all.includes(`${u}: ${t}`)), `${s.name}: no move is read out by itself`, all);
    ok(!/nat 20|!roll|GuildScribe|Hal rolls|nice one guildscribe/i.test(all), `${s.name}: dice rolls and GuildScribe's lines are left to GuildScribe`, all);
    ok(!/Pidgey|pokecatch|PokemonCommunityGame|Pokem|MyHelperBot|follow the stream/i.test(all), `${s.name}: PokemonCommunityGame and his own bot are ignored`, all);
    const g = asks.find((b) => /\[Twitch chat game\]/.test(lastUser(b)));
    ok(g && /5 viewers played 9 sudoku moves and 1 pencil note: Amy 4, Bo 2, Cy 2, Eve 1[;.]/.test(lastUser(g)) && !/i9|Nightbot/.test(lastUser(g)), `${s.name}: the summary counts players and moves (not the bot's)`, g && lastUser(g));
    ok(g && /sum it up in one short, cheerful line/.test(lastUser(g)), `${s.name}: the model is told to sum it up, not read it out`);
    ok(asks.filter((b) => /\[Twitch chat game\]/.test(lastUser(b))).length === 1, `${s.name}: just one summary for the round`);
    const shown = await d.page.evaluate(() => window.RosinBrain._hooks.history().filter((m) => m.role === "user").map((m) => m.content).join(" "));
    ok(!/sum it up/.test(shown), `${s.name}: the note for the model isn't shown in the chat history`);
    // Names: a clean cut only ("ChristopherPlays_TV" → "Christopher"), the exact name in the note, kept for next time.
    await wait(6000);
    let n0 = asks.length;
    tw.say("ChristopherPlays_TV", "what are you drinking tonight?");
    ok(await until(() => asks.length > n0, 20000), `${s.name}: a long handle's line is answered`);
    const r1 = lastUser(asks[asks.length - 1]);
    ok(/Call ChristopherPlays_TV “Christopher”: exactly that, letter for letter/.test(r1) && /never shorten it, cut it up, change its spelling or make up a nickname/.test(asks[asks.length - 1].messages[0].content), `${s.name}: Rosin is told the exact name to use`, r1);
    await wait(6500);
    n0 = asks.length;
    tw.say("ChristopherPlays_TV", "and what snacks go with it?");
    ok(await until(() => asks.length > n0, 20000), `${s.name}: their next line is answered`);
    ok(/ChristopherPlays_TV “Christopher”/.test(lastUser(asks[asks.length - 1])), `${s.name}: the name stays the same`, lastUser(asks[asks.length - 1]));
    const kept = await d.page.evaluate(() => JSON.parse(localStorage.getItem("rosin.web.chat.names") || "{}").christopherplays_tv);
    ok(kept === "Christopher", `${s.name}: the name is saved for next time`, String(kept));
    ok(await d.page.evaluate(() => localStorage.getItem("rosin.web.chat.nicks") === null), `${s.name}: the old cut-down nicknames are gone`);
    // A handle with no clean cut is named in full, as written, and Rosin is still told so.
    await wait(6500);
    n0 = asks.length;
    tw.say("radrabbit", "evening rosin");
    ok(await until(() => asks.length > n0, 20000), `${s.name}: a run-together handle's line is answered`);
    ok(/Call radrabbit “radrabbit”/.test(lastUser(asks[asks.length - 1])), `${s.name}: a name with no clean cut is used in full`, lastUser(asks[asks.length - 1]));
    const hist = await d.page.evaluate(() => window.RosinBrain._hooks.history().filter((m) => m.role === "user").map((m) => m.content).join(" "));
    ok(!/Call ChristopherPlays_TV/.test(hist), `${s.name}: the nickname note isn't shown in the chat history`);
    if (SHOTS) await d.page.screenshot({ path: `${SHOTS}/chatgame-${s.name.replace(/\W+/g, "-")}.png` });
    await d.ctx.close();
  }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
