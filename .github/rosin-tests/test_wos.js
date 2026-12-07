// Rosin and OBS's browser sources (rosin/rosin-obs.js) and Words on Stream (rosin/rosin-wos.js), against the real gate
// on this machine and a fake OBS (OBS WebSocket 5) for the "Legion". Checks:
//   - ⋯ → OBS lists the browser sources; Refresh and a new address reach OBS, from the Legion and from the phone (through
//     the gate); the gate takes only http(s) addresses.
//   - Words on Stream: the Legion takes pictures of the game's browser source, the laptop's model (faked) reads the
//     letters, and Rosin posts one fair guess in chat (faked /api/twitch/say) only while the live scene says words.
//     Nothing is posted on another scene or while another device answers chat. A chat line that's a guess isn't answered.
//   - The phone sees what the Legion read (through the gate) and plays from there when it's the one answering chat.
//   - ⋯ → Watch → Words fits at phone, phone landscape, Legion Go 2, PC and Windows app sizes.
// Run like test_stage.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_wos.js
require("./phones_standalone.js");   // phones here run Rosin themselves, not as a Windows remote
let PW; try { PW = require("playwright"); } catch { PW = require("/opt/node22/lib/node_modules/playwright"); }
const { chromium } = PW;
const crypto = require("crypto");
const SHOTS = process.env.SHOTS;
const SITE = "http://127.0.0.1:8099", GATE = "http://127.0.0.1:18900", KEY = "testkey1234567890";
const TAILNET = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
const OBS_PASS = "obs-Test-pass-4455";
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LEGION = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.17";
const gate = async (method, path, body) => { const r = await fetch(GATE + path, { method, headers: { "x-gate-key": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
async function until(f, ms = 6000) { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t > ms) return v; await wait(200); } }

// ---------- what the game shows, as the fake model reads it ----------
const LETTERS = "ARCTRTO", FOUND = ["cart"], SLOTS = [4, 4, 5, 5, 6, 7];
const fitsLetters = (w, L) => { const have = [...L]; for (const c of w.toUpperCase()) { const i = have.indexOf(c); if (i < 0) return false; have.splice(i, 1); } return true; };
let modelAsked = 0, modelHadImage = 0;

// ---------- a fake OBS with browser sources ----------
const sha = (s) => crypto.createHash("sha256").update(s).digest("base64");
let JPG = ["", ""];
const obs = {
  scene: "Just Chatting", scenes: ["Just Chatting", "Words on Stream"],
  items: { "Just Chatting": [["Camera", true], ["Sudoku", true]], "Words on Stream": [["WOS game", true], ["Camera", true]] },
  inputs: { "WOS game": { url: "https://wos.gg/mirror/test-mirror", width: 1920, height: 1080 }, Sudoku: { url: "https://tavernworks.dev/sudoku/play/", width: 800, height: 900 } },
  log: [], peers: new Set(), shots: 0,
};
const emit = (eventType, eventData) => { for (const w of obs.peers) w.send(JSON.stringify({ op: 5, d: { eventType, eventIntent: 4, eventData } })); };
async function fakeObs(ctx) {
  await ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455\/?$/, (ws) => {
    const salt = crypto.randomBytes(12).toString("base64"), challenge = crypto.randomBytes(12).toString("base64");
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: "5.5.0", rpcVersion: 1, authentication: { salt, challenge } } }));
    let ready = false;
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      if (m.op === 1) {
        if (m.d.authentication !== sha(sha(OBS_PASS + salt) + challenge)) return ws.close({ code: 4009, reason: "Authentication failed." });
        obs.subs = m.d.eventSubscriptions;
        ready = true; obs.peers.add(ws);
        return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      }
      if (m.op !== 6 || !ready) return;
      const { requestType: t, requestId, requestData: d = {} } = m.d;
      obs.log.push([t, d]);
      const answer = (responseData, good = true, comment = "") => ws.send(JSON.stringify({ op: 7, d: { requestType: t, requestId, requestStatus: { result: good, code: good ? 100 : 600, comment }, responseData } }));
      if (t === "GetSceneList") return answer({ currentProgramSceneName: obs.scene, scenes: obs.scenes.map((sceneName, i) => ({ sceneName, sceneIndex: obs.scenes.length - 1 - i })) });
      if (t === "GetSceneItemList") return obs.items[d.sceneName] ? answer({ sceneItems: obs.items[d.sceneName].map(([sourceName, on], i) => ({ sceneItemId: i + 1, sourceName, sceneItemEnabled: on })) }) : answer({}, false, "No source was found");
      if (t === "SetCurrentProgramScene") { obs.scene = d.sceneName; answer({}); return emit("CurrentProgramSceneChanged", { sceneName: d.sceneName }); }
      if (t === "GetInputList") return answer({ inputs: d.inputKind === "browser_source" ? Object.keys(obs.inputs).map((inputName) => ({ inputName, inputKind: "browser_source", unversionedInputKind: "browser_source" })) : [] });
      if (t === "GetInputSettings") return obs.inputs[d.inputName] ? answer({ inputSettings: obs.inputs[d.inputName], inputKind: "browser_source" }) : answer({}, false, "No input");
      if (t === "SetInputSettings") { if (!obs.inputs[d.inputName]) return answer({}, false, "No input"); Object.assign(obs.inputs[d.inputName], d.inputSettings); answer({}); return emit("InputSettingsChanged", { inputName: d.inputName }); }
      if (t === "PressInputPropertiesButton") return obs.inputs[d.inputName] && d.propertyName === "refreshnocache" ? answer({}) : answer({}, false, "No button");
      if (t === "GetSourceScreenshot") { obs.shots++; return answer({ imageData: "data:image/jpg;base64," + JPG[obs.shots % 7 === 0 ? 1 : 0] }); }
      if (t === "CallVendorRequest") return answer({ vendorName: d.vendorName, requestType: d.requestType, responseData: {} });
      return answer({}, false, "Not in the fake");
    });
    ws.onClose(() => obs.peers.delete(ws));
  });
}
const reqs = (type) => obs.log.filter(([t]) => t === type).map(([, d]) => d);

async function toGate(ctx, said, sent) {
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    sent?.push(u.pathname + " " + (r.request().postData() || ""));
    if (u.pathname === "/api/chat") {
      // The laptop's model: a picture of the game gets the board as JSON; anything else, a short line.
      const body = JSON.parse(r.request().postData() || "{}"), last = (body.messages || []).slice(-1)[0] || {};
      const pic = (last.images || []).length > 0;
      if (pic) { modelAsked++; modelHadImage++; }
      const content = pic ? JSON.stringify({ game: true, letters: LETTERS, slots: SLOTS.slice(FOUND.length), found: FOUND, level: 3 }) : "[happy] Sure.";
      return r.fulfill({ status: 200, contentType: "application/x-ndjson", headers: { "Access-Control-Allow-Origin": SITE },
        body: JSON.stringify({ message: { role: "assistant", content }, done: false }) + "\n" + JSON.stringify({ message: { role: "assistant", content: "" }, done: true, done_reason: "stop" }) + "\n" }).catch(() => {});
    }
    if (u.pathname === "/api/twitch/say") { said?.push(JSON.parse(r.request().postData() || "{}")); return r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: JSON.stringify({ ok: true, as: "rosin_bot" }) }).catch(() => {}); }
    if (u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no model here"}' }).catch(() => {});
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort().catch(() => {}));
}
const fits = (page, id) => page.evaluate((id) => {
  const m = document.getElementById(id), r = m.getBoundingClientRect(), bad = [];
  if (r.right > innerWidth + 1 || r.left < -1) bad.push("panel off screen");
  for (const b of m.querySelectorAll("button, select, input")) {
    if (!b.offsetParent || b.type === "checkbox") continue;
    const x = b.getBoundingClientRect();
    if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
    if ((b.tagName === "BUTTON" || b.tagName === "SELECT" || b.tagName === "INPUT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
    if (b.tagName === "BUTTON" && b.scrollWidth > b.clientWidth + 1) bad.push(b.textContent + " text cut");
  }
  return { bad, hscroll: document.documentElement.scrollWidth > innerWidth, open: !m.hidden, h: Math.round(r.height) };
}, id);
async function rosin(browser, s, { said, obsHere = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
  await ctx.addInitScript(require("./live_init.js"));   // he's live: these are about the stream
  const sent = [];
  await toGate(ctx, said, sent);
  if (obsHere) await fakeObs(ctx);
  await ctx.addInitScript((KEY) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false");
    localStorage.setItem("rosin.web.name", JSON.stringify("Sheamus"));
    localStorage.setItem("rosin.web.channel", JSON.stringify("stonedsheamus")); localStorage.setItem("rosin.web.twitchOn", "true");
  }, KEY);
  const pg = await ctx.newPage();
  const errs = []; pg.on("pageerror", (e) => { errs.push(e.message); console.log("PAGE ERROR", s.name, e.message); });
  await pg.goto(SITE + "/rosin/");
  await pg.evaluate(() => document.getElementById("wake")?.click());
  await pg.waitForTimeout(800);
  // Twitch is on, Rosin's own chat account is linked, and the laptop's model can see (the real gate here has no model).
  await pg.evaluate(() => {
    const H = RosinBrain._hooks, ts = H.twitchStatus, st = RosinBrain.sync.state;
    H.twitchStatus = () => ({ ...ts(), on: true, channel: "stonedsheamus" });
    RosinBrain.sync.state = () => ({ ...st(), poster: { linked: true, login: "rosin_bot" } });
    H.eyes = () => true;
    H.answerHere = () => false;
  });
  return { ctx, pg, sent, errs };
}
const openTray = (pg, id, btn) => pg.evaluate(([id, btn]) => { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); if (document.getElementById(id).hidden) document.getElementById(btn).click(); }, [id, btn]);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  // Two pictures of "the game" (any JPEG does: the fake model reads it).
  {
    const p = await browser.newPage();
    JPG = await p.evaluate(() => ["#2a6", "#a62"].map((c) => { const v = document.createElement("canvas"); v.width = 320; v.height = 180; const x = v.getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 320, 180); x.fillStyle = "#fff"; x.font = "40px sans-serif"; x.fillText("ARCTRTO", 60, 100); return v.toDataURL("image/jpeg", 0.8).split(",")[1]; }));
    await p.close();
  }

  // 1. The gate: browser source commands for OBS only; an address must be http(s).
  const badUrl = await gate("POST", "/api/stage/do", { page: "obs", action: "browser_url", value: "Sudoku", url: "javascript:alert(1)" });
  ok(badUrl.status === 400, "the gate turns away an address that isn't http(s)", badUrl);
  const noObs = await gate("POST", "/api/stage/do", { page: "obs", action: "browser_refresh", value: "Sudoku" });
  ok(noObs.ok === false, "with no OBS connected, a refresh says so", noObs);
  const allNo = await gate("POST", "/api/stage/do", { page: "all", action: "browser_refresh" });
  ok(allNo.status === 400, "\"all\" can't refresh browser sources", allNo);

  // 2. The Legion connects to OBS: ⋯ → OBS lists the browser sources.
  const legSaid = [];
  const leg = await rosin(browser, { name: "legion", w: 1280, h: 800, ua: LEGION }, { said: legSaid, obsHere: true });
  await openTray(leg.pg, "obsws", "btn-obsws");
  await leg.pg.fill("#obsws input[type=password]", OBS_PASS);
  await leg.pg.click("#obsws .ob-primary");
  ok(!!await until(() => leg.pg.evaluate(() => RosinBrain.obs.connected() || null), 8000), "the Legion connects to OBS");
  ok(((obs.subs || 0) & 8) === 8, "it listens for OBS's input events", obs.subs);
  ok(await until(() => leg.pg.evaluate(() => [...document.querySelectorAll("#obsws .ob-br")].map((r) => r.dataset.source).join(",") === "WOS game,Sudoku" || null), 6000), "⋯ → OBS lists both browser sources",
    await leg.pg.evaluate(() => [...document.querySelectorAll("#obsws .ob-br")].map((r) => r.textContent)));
  ok(await leg.pg.evaluate(() => /wos\.gg/.test(document.querySelector('#obsws .ob-br[data-source="WOS game"]').textContent)), "with each one's site");
  const f0 = await fits(leg.pg, "obsws");
  ok(!f0.bad.length && !f0.hscroll, "legion: ⋯ → OBS fits with browser sources", f0);
  await leg.pg.click('#obsws .ob-br[data-source="Sudoku"] button[data-action="browser_refresh"]');
  ok(await until(async () => reqs("PressInputPropertiesButton").some((d) => d.inputName === "Sudoku" && d.propertyName === "refreshnocache") || null), "Refresh refreshes the sudoku in OBS", reqs("PressInputPropertiesButton"));
  await leg.pg.click('#obsws .ob-br[data-source="Sudoku"] button[data-action="browser_url"]');
  await leg.pg.fill('#obsws .ob-br[data-source="Sudoku"] .ob-addr input', "not an address");
  await leg.pg.click('#obsws .ob-br[data-source="Sudoku"] .ob-addr button');
  ok(await leg.pg.evaluate(() => /https/.test(document.querySelector("#obsws .ob-dim").textContent)) && !reqs("SetInputSettings").length, "a bad address is turned away on the page");
  await leg.pg.fill('#obsws .ob-br[data-source="Sudoku"] .ob-addr input', "https://tavernworks.dev/sudoku/play/?channel=stonedsheamus");
  await leg.pg.click('#obsws .ob-br[data-source="Sudoku"] .ob-addr button');
  ok(await until(async () => obs.inputs.Sudoku.url === "https://tavernworks.dev/sudoku/play/?channel=stonedsheamus" || null), "a new address reaches OBS", reqs("SetInputSettings"));
  const words = await leg.pg.evaluate(() => ["refresh the sudoku", "reload wos game", "refresh the page", "refresh my chat"].map((t) => RosinBrain.obs.parse(t)));
  ok(JSON.stringify(words) === JSON.stringify([["browser_refresh", "Sudoku"], ["browser_refresh", "WOS game"], null, null]), "quick words refresh only real browser sources", words);
  const ev = await leg.pg.evaluate(() => RosinBrain.obs.act("browser_event", "rosin-hello", "", "Sheamus", '{"hi":1}'));
  ok(/Sent/.test(ev) && reqs("CallVendorRequest").some((d) => d.vendorName === "obs-browser" && d.requestType === "emit_event" && d.requestData.event_name === "rosin-hello" && d.requestData.event_data.hi === 1), "an event goes to the browser sources through obs-browser", ev);
  const viaGate = await until(async () => { const j = await gate("GET", "/api/stage"); return j.pages?.obs?.status?.bn?.length === 2 ? j.pages.obs.status : null; }, 8000);
  ok(!!viaGate && viaGate.bn.join() === "WOS game,Sudoku" && /^wos\.gg 1920x1080$/.test(viaGate.bh[0]), "the laptop knows the browser sources (names and sites only)", viaGate);
  ok(!!viaGate && !JSON.stringify(viaGate).includes("test-mirror"), "the game's full mirror link stays on the Legion");

  // 3. The phone works them through the Legion.
  {
    const ph = await rosin(browser, { name: "phone", w: 360, h: 740, mob: true, ua: PHONE });
    await openTray(ph.pg, "obsws", "btn-obsws");
    ok(await until(() => ph.pg.evaluate(() => document.querySelectorAll("#obsws .ob-br").length === 2 || null), 8000), "phone: sees the browser sources");
    const before = reqs("PressInputPropertiesButton").length;
    await ph.pg.click('#obsws .ob-br[data-source="WOS game"] button[data-action="browser_refresh"]');
    ok(await until(async () => reqs("PressInputPropertiesButton").length > before && reqs("PressInputPropertiesButton").slice(-1)[0].inputName === "WOS game" || null, 8000), "phone: Refresh reaches OBS through the Legion");
    const r2 = await ph.pg.evaluate(() => RosinBrain.obs.act("browser_url", "sudoku", "", "Sheamus", "https://tavernworks.dev/sudoku/play/").catch((e) => "Error: " + e.message));
    ok(/now shows tavernworks\.dev/.test(r2) && await until(async () => obs.inputs.Sudoku.url === "https://tavernworks.dev/sudoku/play/" || null, 8000), "phone: a new address reaches OBS through the Legion", r2);
    const f = await fits(ph.pg, "obsws");
    ok(!f.bad.length && !f.hscroll, "phone: ⋯ → OBS fits with browser sources", f);
    if (SHOTS) await ph.pg.screenshot({ path: `${SHOTS}/obs-browsers-phone.png` });
    ok(!ph.errs.length, "phone: no page errors", ph.errs.join(" | "));
    await ph.ctx.close();
  }

  // 4. Words on Stream on the Legion (OBS here, and it answers chat).
  await leg.pg.evaluate(() => { RosinBrain._hooks.answerHere = () => true; });
  await openTray(leg.pg, "wos", "btn-wos");
  ok(await leg.pg.evaluate(() => RosinBrain.wos.state().source === "WOS game"), "Rosin finds the game by its wos.gg address");
  await leg.pg.locator("#wos label", { hasText: "Play along in chat" }).click();
  ok(await leg.pg.evaluate(() => RosinBrain.wos.state().canPlay.startsWith("OBS is on Just Chatting")), "on Just Chatting it won't play", await leg.pg.evaluate(() => RosinBrain.wos.state().canPlay));
  await wait(8000);
  ok(legSaid.length === 0 && modelAsked === 0, "nothing posted and no pictures read off the game's scene", { legSaid, modelAsked });
  obs.scene = "Words on Stream"; emit("CurrentProgramSceneChanged", { sceneName: "Words on Stream" });
  ok(!!await until(() => leg.pg.evaluate(() => RosinBrain.wos.state().onScene || null), 5000), "the Words on Stream scene goes live");
  ok(!!await until(() => leg.pg.evaluate(() => RosinBrain.wos.state().shown.letters === "ARCTRTO" || null), 20000), "the Legion reads the letters from a picture of the game", { modelAsked, st: await leg.pg.evaluate(() => RosinBrain.wos.state()) });
  ok(modelHadImage >= 2, "two reads agreed before the letters counted", modelHadImage);
  ok(reqs("GetSourceScreenshot").every((d) => d.sourceName === "WOS game"), "only the game's source is pictured");
  await until(async () => legSaid.length || null, 15000);
  ok(legSaid.length === 1, "Rosin posts one guess", legSaid);
  const g = String(legSaid[0]?.text || "");
  ok(/^[a-z]{4,6}$/.test(g) && fitsLetters(g, LETTERS) && g !== "cart", "the guess is a word from the tiles, not found yet, not the longest", g);
  ok(legSaid[0]?.channel === "stonedsheamus", "in his channel");
  ok(await until(async () => (await gate("GET", "/api/stage")).pages.obs.status.wl === "ARCTRTO" || null, 6000), "the laptop knows what the Legion read");
  const flagged = await leg.pg.evaluate(() => { const d = { kind: "chat", login: "viewer1", user: "viewer1", text: "trot", tags: {}, badges: [] }; window.dispatchEvent(new CustomEvent("rosin-twitch", { detail: d })); const n = { kind: "chat", login: "viewer1", user: "viewer1", text: "hello there", tags: {}, badges: [] }; window.dispatchEvent(new CustomEvent("rosin-twitch", { detail: n })); return [d.flagged, !!n.flagged]; });
  ok(flagged[0] === true && flagged[1] === false, "a viewer's guess isn't answered, normal chat is", flagged);
  const prompt = await leg.pg.evaluate(() => RosinBrain._hooks.extraPrompt.map((f) => f()).join(" "));
  ok(/Never give out its words/.test(prompt), "Rosin is told never to give words away while the game is on");
  ok(await leg.pg.evaluate(() => document.querySelectorAll("#wos .wo-tile").length === 7), "⋯ → Watch → Words shows the seven tiles");
  const fl = await fits(leg.pg, "wos");
  ok(fl.open && !fl.bad.length && !fl.hscroll, "legion: ⋯ → Watch → Words fits", fl);
  if (SHOTS) await leg.pg.screenshot({ path: `${SHOTS}/wos-legion.png` });
  // Back on another scene: no more guesses.
  obs.scene = "Just Chatting"; emit("CurrentProgramSceneChanged", { sceneName: "Just Chatting" });
  await until(() => leg.pg.evaluate(() => !RosinBrain.wos.state().onScene || null), 5000);
  const n0 = legSaid.length;
  await leg.pg.evaluate(() => { RosinBrain._hooks.store.set("wos.pace", 20); });
  await wait(6000);
  ok(legSaid.length === n0 && /OBS is on Just Chatting/.test(await leg.pg.evaluate(() => RosinBrain.wos.state().canPlay)), "off the game's scene it stops guessing");
  // Another device answers chat: the Legion only reads.
  await leg.pg.evaluate(() => { RosinBrain._hooks.answerHere = () => false; });
  obs.scene = "Words on Stream"; emit("CurrentProgramSceneChanged", { sceneName: "Words on Stream" });
  await until(() => leg.pg.evaluate(() => RosinBrain.wos.state().onScene || null), 5000);

  // 5. Every size: ⋯ → Watch → Words sees what the Legion read; the phone plays when it answers chat.
  const sizes = [
    { name: "phone", w: 360, h: 740, mob: true, ua: PHONE },
    { name: "phone-landscape", w: 740, h: 360, mob: true, ua: PHONE },
    { name: "pc", w: 1920, h: 1080 },
    { name: "windows-app", w: 1280, h: 800, ua: WINAPP },
  ];
  for (const s of sizes) {
    const said = [];
    const d = await rosin(browser, s, { said });
    await openTray(d.pg, "wos", "btn-wos");
    ok(!!await until(() => d.pg.evaluate(() => document.querySelectorAll("#wos .wo-tile").length === 7 || null), 12000), `${s.name}: sees the tiles the Legion read`,
      await d.pg.evaluate(() => ({ now: document.querySelector("#wos .wo-now")?.textContent, st: RosinBrain.wos.state() })));
    await d.pg.waitForTimeout(300);
    const f = await fits(d.pg, "wos");
    ok(f.open && !f.bad.length && !f.hscroll, `${s.name}: ⋯ → Watch → Words fits`, f);
    if (SHOTS) await d.pg.screenshot({ path: `${SHOTS}/wos-${s.name}.png` });
    if (s.name === "phone") {
      ok(await d.pg.evaluate(() => /Another of your devices|Play along is off/.test(RosinBrain.wos.state().canPlay)), "phone: doesn't play while another device answers chat", await d.pg.evaluate(() => RosinBrain.wos.state().canPlay));
      await d.pg.evaluate(() => { RosinBrain._hooks.answerHere = () => true; RosinBrain.wos.setPlay(true); });
      await until(async () => said.length || null, 20000);
      ok(said.length >= 1 && fitsLetters(String(said[0].text || ""), LETTERS) && said[0].text !== "cart", "phone: plays from what the Legion read", { said, why: await d.pg.evaluate(() => RosinBrain.wos.state().canPlay) });
      await d.pg.evaluate(() => RosinBrain.ask("Rosin, stop playing words on stream"));
      await d.pg.waitForTimeout(500);
      ok(await d.pg.evaluate(() => /off/.test(RosinBrain.wos.state().canPlay)), "phone: \"stop playing words on stream\" stops it");
    }
    ok(!d.errs.length, `${s.name}: no page errors`, d.errs.join(" | "));
    await d.ctx.close();
  }
  ok(!leg.errs.length, "legion: no page errors", leg.errs.join(" | "));
  ok(!leg.sent.some((x) => x.includes(OBS_PASS)), "legion: the OBS password never goes to the laptop");
  await leg.ctx.close();
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed", e.stack); process.exit(1); });
