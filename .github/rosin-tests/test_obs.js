// Rosin switches OBS scenes and shows or hides sources through OBS WebSocket (rosin/rosin-obs.js + page "obs" on the gate).
// A fake OBS (OBS WebSocket 5, with a password) answers on ws://127.0.0.1:4455 for the "Legion" browser, which connects
// from ⋯ → OBS. The phone has no OBS of its own: its buttons, Rosin's tools and quick words go through the laptop's gate
// to the Legion. Checks the password never leaves the Legion, and every size: phone, phone landscape, Legion Go 2, PC,
// Windows app. Run like test_stage.js (gate on 127.0.0.1:18900, repo root on 127.0.0.1:8099): node test_obs.js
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
const WINAPP = LEGION + " RosinApp/Windows Rosin/1.0.16";
const gate = async (method, path, body, headers = { "x-gate-key": KEY }) => { const r = await fetch(GATE + path, { method, headers: { ...headers, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
async function until(f, ms = 6000) { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t > ms) return v; await wait(200); } }

// ---------- a fake OBS ----------
const sha = (s) => crypto.createHash("sha256").update(s).digest("base64");
const obs = {
  scene: "Just Chatting", scenes: ["Just Chatting", "Gaming", "Be Right Back"],
  items: { "Just Chatting": [["Camera", true], ["Chat box", true], ["Alerts", false]], Gaming: [["Game capture", true], ["Camera", true]], "Be Right Back": [["BRB card", true]] },
  log: [], auths: [], peers: new Set(),
};
const emit = (eventType, eventData) => { for (const w of obs.peers) w.send(JSON.stringify({ op: 5, d: { eventType, eventIntent: 4, eventData } })); };
async function fakeObs(ctx, password = OBS_PASS) {
  await ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455\/?$/, (ws) => {
    const salt = crypto.randomBytes(12).toString("base64"), challenge = crypto.randomBytes(12).toString("base64");
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: "5.5.0", rpcVersion: 1, authentication: { salt, challenge } } }));
    let ready = false;
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      if (m.op === 1) {
        obs.auths.push(m.d.authentication || "");
        if (m.d.authentication !== sha(sha(password + salt) + challenge)) return ws.close({ code: 4009, reason: "Authentication failed." });
        ready = true; obs.peers.add(ws);
        return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      }
      if (m.op !== 6 || !ready) return;
      const { requestType: t, requestId, requestData: d = {} } = m.d;
      obs.log.push([t, d]);
      const answer = (responseData, good = true, comment = "") => ws.send(JSON.stringify({ op: 7, d: { requestType: t, requestId, requestStatus: { result: good, code: good ? 100 : 600, comment }, responseData } }));
      if (t === "GetSceneList") return answer({ currentProgramSceneName: obs.scene, scenes: obs.scenes.map((sceneName, i) => ({ sceneName, sceneIndex: obs.scenes.length - 1 - i })) });
      if (t === "GetSceneItemList") return obs.items[d.sceneName] ? answer({ sceneItems: obs.items[d.sceneName].map(([sourceName, on], i) => ({ sceneItemId: i + 1, sourceName, sceneItemEnabled: on })) }) : answer({}, false, "No source was found");
      if (t === "SetCurrentProgramScene") { if (!obs.items[d.sceneName]) return answer({}, false, "No scene"); obs.scene = d.sceneName; answer({}); return emit("CurrentProgramSceneChanged", { sceneName: d.sceneName }); }
      if (t === "SetSceneItemEnabled") { const it = obs.items[d.sceneName]?.[d.sceneItemId - 1]; if (!it) return answer({}, false, "No item"); it[1] = d.sceneItemEnabled; answer({}); return emit("SceneItemEnableStateChanged", d); }
      return answer({}, false, "Not in the fake");
    });
    ws.onClose(() => obs.peers.delete(ws));
  });
}
const lastReq = (type) => [...obs.log].reverse().find(([t]) => t === type)?.[1];

// The laptop's gate, for pages on this machine. Keeps what each context sends it.
async function toGate(ctx, sent) {
  await ctx.route(TAILNET + "/**", async (r) => {
    const u = new URL(r.request().url());
    sent?.push(u.pathname + " " + (r.request().postData() || ""));
    if (u.pathname === "/api/chat" || u.pathname.startsWith("/api/models") || u.pathname === "/api/voices") return await r.fulfill({ status: 503, contentType: "application/json", headers: { "Access-Control-Allow-Origin": SITE }, body: '{"error":"no model here"}' }).catch(() => {});
    try { return await r.fulfill({ response: await r.fetch({ url: GATE + u.pathname + u.search, timeout: 40000 }) }); } catch { return r.abort().catch(() => {}); }
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)(?!sheamus-tuf)/, (r) => r.abort().catch(() => {}));
}
const fits = (page, id) => page.evaluate((id) => {
  const m = document.getElementById(id), r = m.getBoundingClientRect(), bad = [];
  for (const b of m.querySelectorAll("button, select, input")) {
    if (!b.offsetParent) continue;
    const x = b.getBoundingClientRect();
    if (x.right > innerWidth + 1 || x.left < -1) bad.push((b.textContent || b.tagName) + " off screen");
    if ((b.tagName === "BUTTON" || b.tagName === "INPUT") && x.height < (innerHeight <= 500 ? 40 : 44)) bad.push((b.textContent || b.tagName).slice(0, 30) + " short " + x.height);
  }
  return { bad, hscroll: document.documentElement.scrollWidth > innerWidth, fixed: getComputedStyle(m).position === "fixed", h: Math.round(r.height) };
}, id);
async function rosin(browser, s, seed = {}) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: !!s.mob, hasTouch: !!s.mob || /Edg/.test(s.ua || ""), userAgent: s.ua });
  const sent = [];
  await toGate(ctx, sent);
  await fakeObs(ctx, seed.obsPass);
  await ctx.addInitScript(([KEY, key]) => { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); if (key) localStorage.setItem("tavernworks.gateKey", KEY); localStorage.setItem("rosin.web.voiceOn", "false"); }, [KEY, seed.key !== false]);
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => console.log("PAGE ERROR", s.name, e.message));
  await pg.goto(SITE + "/rosin/" + (seed.query || ""));
  await pg.evaluate(() => document.getElementById("wake")?.click());
  await pg.waitForTimeout(800);
  return { ctx, pg, sent };
}
const openTray = (pg) => pg.evaluate(() => { if (document.getElementById("more").hidden) document.querySelector('[aria-controls="more"]').click(); if (document.getElementById("obsws").hidden) document.getElementById("btn-obsws").click(); });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });

  // 1. The gate: OBS's page only with the laptop key, never with the stage pass that OBS's browser sources hold.
  const { pass: P } = await gate("POST", "/api/stage/pass", {});
  const byPass = await gate("POST", "/api/stage/pull", { page: "obs", first: true }, { "x-stage-pass": P });
  ok(byPass.status === 401, "the stage pass can't act as OBS", byPass);
  const all = await gate("POST", "/api/stage/do", { page: "all", action: "flash" });
  ok(!(all.live || []).includes("obs"), "\"all\" never reaches OBS", all);
  const notYet = await gate("POST", "/api/stage/do", { page: "obs", action: "scene", value: "Gaming" });
  ok(notYet.ok === false, "with no OBS connected, a command says so", notYet);
  const badAct = await gate("POST", "/api/stage/do", { page: "obs", action: "start_stream" });
  ok(badAct.status === 400, "OBS takes only scene and source commands", badAct);

  // 2. The Legion: connect from ⋯ → OBS with the password.
  const leg = await rosin(browser, { name: "legion", w: 1280, h: 800, ua: LEGION });
  ok(await leg.pg.evaluate(() => !!window.RosinBrain?.obs && !!document.getElementById("btn-obsws")), "Rosin has ⋯ → OBS");
  await openTray(leg.pg);
  ok(await leg.pg.evaluate(() => /isn't connected yet/.test(document.querySelector("#obsws .ob-dim").textContent)), "before connecting it says how");
  await leg.pg.fill("#obsws input[type=password]", OBS_PASS);
  await leg.pg.click("#obsws .ob-primary");
  const connected = await until(() => leg.pg.evaluate(() => window.RosinBrain.obs.connected() || null), 8000);
  ok(!!connected, "it connects with the right password", obs.auths);
  ok(await until(() => leg.pg.evaluate(() => document.querySelectorAll("#obsws .ob-scenes button").length === 3 || null)), "the three scenes show as buttons");
  ok(await leg.pg.evaluate(() => document.querySelector("#obsws .ob-live")?.dataset.scene === "Just Chatting"), "the live scene is marked");
  ok(await leg.pg.evaluate(() => [...document.querySelectorAll("#obsws .ob-src")].map((r) => r.dataset.source + ":" + r.dataset.on).join(",")) === "Camera:1,Chat box:1,Alerts:0", "the live scene's sources show, on and off");
  ok(await leg.pg.evaluate(() => document.querySelector("#obsws input[type=password]").value === ""), "the password box empties once saved");
  ok(await leg.pg.evaluate(() => !document.getElementById("obsws").textContent.includes("obs-Test")), "the password never shows in the tray");
  const viaGate = await until(async () => { const j = await gate("GET", "/api/stage"); return j.pages?.obs?.live && j.pages.obs.status.scenes?.length === 3 ? j.pages.obs : null; }, 10000);
  ok(!!viaGate && viaGate.status.scene === "Just Chatting" && viaGate.status.off.join() === "Alerts", "the laptop knows OBS's scenes and sources", viaGate);
  const f1 = await fits(leg.pg, "obsws");
  ok(!f1.bad.length && !f1.hscroll && !f1.fixed, "legion: ⋯ → OBS fits, buttons big enough", f1);
  if (SHOTS) await leg.pg.screenshot({ path: `${SHOTS}/obs-legion.png` });

  // Tapping a scene and a source.
  await leg.pg.click('#obsws .ob-scenes button[data-scene="Gaming"]');
  ok(await until(async () => obs.scene === "Gaming" || null), "tapping Gaming switches OBS", obs.log.slice(-3));
  ok(await until(() => leg.pg.evaluate(() => document.querySelector("#obsws .ob-live")?.dataset.scene === "Gaming" || null)), "the tray follows the new scene");
  await leg.pg.click('#obsws .ob-src[data-source="Camera"] button');
  ok(await until(async () => obs.items.Gaming[1][1] === false || null), "tapping Hide hides the camera in Gaming", lastReq("SetSceneItemEnabled"));
  // Changed in OBS itself: the tray and the laptop follow.
  obs.scene = "Just Chatting"; emit("CurrentProgramSceneChanged", { sceneName: "Just Chatting" });
  ok(await until(() => leg.pg.evaluate(() => document.querySelector("#obsws .ob-live")?.dataset.scene === "Just Chatting" || null)), "switching in OBS shows in the tray");
  ok(await until(async () => (await gate("GET", "/api/stage")).pages.obs.status.scene === "Just Chatting" || null, 5000), "and reaches the laptop within seconds");

  // 3. The phone: no OBS of its own, everything through the Legion.
  const sizes = [
    { name: "phone", w: 360, h: 740, mob: true, ua: PHONE },
    { name: "phone-landscape", w: 740, h: 360, mob: true, ua: PHONE },
    { name: "pc", w: 1920, h: 1080 },
    { name: "windows-app", w: 1280, h: 800, ua: WINAPP },
  ];
  for (const s of sizes) {
    const ph = await rosin(browser, s);
    await openTray(ph.pg);
    ok(await until(() => ph.pg.evaluate(() => document.querySelectorAll("#obsws .ob-scenes button").length === 3 || null), 8000), `${s.name}: sees OBS's scenes from the Legion`);
    ok(await ph.pg.evaluate(() => !window.RosinBrain.obs.connected() && /other device/.test(document.querySelector("#obsws .ob-dim").textContent)), `${s.name}: says OBS is on the other device`);
    await ph.pg.evaluate(() => document.getElementById("obsws").scrollIntoView({ block: "start" }));
    await ph.pg.waitForTimeout(300);
    const f = await fits(ph.pg, "obsws");
    ok(!f.bad.length && !f.hscroll && !f.fixed, `${s.name}: ⋯ → OBS fits, buttons big enough`, f);
    if (SHOTS) await ph.pg.screenshot({ path: `${SHOTS}/obs-${s.name}.png` });
    if (s.name === "phone") {
      await ph.pg.click('#obsws .ob-scenes button[data-scene="Be Right Back"]');
      ok(await until(async () => obs.scene === "Be Right Back" || null, 8000), "phone: tapping Be Right Back switches OBS through the Legion");
      ok(await until(() => ph.pg.evaluate(() => document.querySelector("#obsws .ob-live")?.dataset.scene === "Be Right Back" || null), 8000), "phone: its tray follows");
      const tool = await ph.pg.evaluate(() => window.RosinBrain.obs.act("scene", "just chatting"));
      ok(tool === "Switched OBS to Just Chatting." && await until(async () => obs.scene === "Just Chatting" || null, 8000), "phone: Rosin's tool switches back by a loose name", tool);
      ok(await until(() => ph.pg.evaluate(async () => { await window.RosinBrain.obs.refresh(); return window.RosinBrain.obs.view().scene === "Just Chatting" || null; }), 8000), "phone: sees Just Chatting again");
      const words = await ph.pg.evaluate(() => ["switch to gaming", "Rosin, go to the BRB", "scene be right back", "hide the camera", "show alerts", "show the link", "what scene is this", "switch to the moon"].map((t) => window.RosinBrain.obs.parse(t)));
      ok(JSON.stringify(words) === JSON.stringify([["scene", "Gaming"], null, ["scene", "Be Right Back"], ["source_off", "Camera"], ["source_on", "Alerts"], null, null, null]), "phone: quick words only match what OBS has", words);
      const shown = await ph.pg.evaluate(() => window.RosinBrain.obs.act("source_on", "alerts").catch((e) => "Error: " + e.message));
      ok(shown === "Alerts is showing.", "phone: the tool shows Alerts", shown);
      ok(await until(async () => obs.items["Just Chatting"][2][1] === true || null, 8000), "phone: showing Alerts reaches OBS");
      const bad = await ph.pg.evaluate(() => window.RosinBrain.obs.act("scene", "the moon").catch((e) => "Error: " + e.message));
      ok(/^Error: OBS has no scene called the moon\. Scenes: Just Chatting, Gaming, Be Right Back/.test(bad), "phone: a wrong scene says what there is", bad);
    }
    ok(!ph.sent.some((x) => x.includes(OBS_PASS)), `${s.name}: never sends the password`);
    await ph.ctx.close();
  }

  // 4. The password stays on the Legion: not in anything sent to the laptop, not in synced settings.
  ok(!leg.sent.some((x) => x.includes(OBS_PASS)), "legion: the password never goes to the laptop", leg.sent.filter((x) => x.includes("obs")).slice(0, 3));
  const sync = await gate("GET", "/api/sync");
  ok(!JSON.stringify(sync).includes(OBS_PASS), "the password isn't in the shared settings");

  // 5. A wrong password: a plain message, no connection.
  {
    const w = await rosin(browser, { name: "legion-wrong", w: 1280, h: 800, ua: LEGION });
    await openTray(w.pg);
    await w.pg.fill("#obsws input[type=password]", "not-it");
    await w.pg.click("#obsws .ob-primary");
    ok(await until(() => w.pg.evaluate(() => /password is wrong/.test(document.querySelector("#obsws .ob-dim").textContent) || null), 6000), "a wrong password says so",
      await w.pg.evaluate(() => document.querySelector("#obsws .ob-dim").textContent));
    ok(await w.pg.evaluate(() => !window.RosinBrain.obs.connected()), "and doesn't connect");
    await w.ctx.close();
  }

  // 6. The OBS overlay itself has no OBS tray (no menu in the capture, never the password).
  {
    const o = await rosin(browser, { name: "obs", w: 1280, h: 720 }, { query: "?obs=1" });
    ok(await o.pg.evaluate(() => !window.RosinBrain?.obs && !document.getElementById("obsws")), "the OBS overlay has no OBS tray");
    await o.ctx.close();
  }

  // 7. Disconnect and forget.
  await leg.pg.evaluate(() => { const b = [...document.querySelectorAll("#obsws button")].find((x) => /forget/.test(x.textContent)); b.click(); });
  ok(await leg.pg.evaluate(() => !window.RosinBrain.obs.connected() && !JSON.parse(localStorage.getItem("rosin.web.obs.pass") || '""')), "forget disconnects and clears the password");
  ok(await until(async () => !(await gate("GET", "/api/stage")).pages.obs.live || null, 8000), "the laptop sees OBS gone at once");
  await leg.ctx.close();

  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed", e.stack); process.exit(1); });
