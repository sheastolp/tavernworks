// Twitch ad breaks in the gate (local-ai/gate/server.mjs, "Twitch ad breaks"), against a stand-in Twitch: while he's
// live, the laptop reads his channel's ad schedule and every device sees it in /api/sync (twitch.ads), so Rosin knows
// when an ad is coming, running or just over (Sheamus, Dec 6: "Make sure rosin is aware of the music playing and if
// there are twitch ads"). A host link from before ad reading asks to be linked again; off stream there's no schedule.
// Run: node test_ads_gate.js   (it starts its own gate on 127.0.0.1:18960; nothing leaves this machine)
const { spawn } = require("child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg, x); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };

const F = require("./fake_twitch_host.js");
const tw = F.start(18961);
const OLD_SCOPES = F.SCOPES.filter((s) => s !== "channel:read:ads");

(async () => {
  const state = mkdtempSync(join(tmpdir(), "gate-"));
  const env = { ...process.env, GATE_PORT: "18960", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18969",
    OLLAMA_URL: "http://127.0.0.1:18968", GATE_TWITCH_ID_URL: "http://127.0.0.1:18961/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18961/helix",
    GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000" };
  let gate = null, log = "";
  const startGate = () => { gate = spawn(process.execPath, [GATE], { env, stdio: ["ignore", "pipe", "pipe"] }); gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c)); };
  startGate();
  const G = "http://127.0.0.1:18960";
  const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
  const ads = async () => (await api("/api/sync")).j.twitch?.ads;
  const adsCalls = () => tw.calls.filter((c) => c.p === "/helix/channels/ads");
  try {
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    const h = (await fetch(G + "/health").then((r) => r.json()));
    ok(h.ads === true, "health says the gate knows about ad breaks", JSON.stringify(h));
    await api("/api/sync", { set: { channel: "stonedsheamus" }, from: "test" });
    await sleep(1500);
    let a = await ads();
    ok(a && a.need === "link" && !a.known, "nothing linked: devices see it needs the host link", JSON.stringify(a));
    ok(!adsCalls().length, "and it doesn't ask Twitch");

    // An old link, without ad reading: it still links (everything else works), and asks to be linked again.
    tw.scopes = OLD_SCOPES; tw.live = true;
    await api("/api/twitch/host/link", { clientId: F.CLIENT });
    let c = await api("/api/twitch/host/check", {});
    ok(c.status === 200 && c.j.linked, "a link without channel:read:ads still links", JSON.stringify(c));
    ok(await until(async () => (await ads())?.need === "relink"), "devices see it needs linking again for ads", JSON.stringify(await ads()));
    ok(!adsCalls().length, "without the scope it doesn't ask Twitch for the schedule");

    // Linked again with ad reading. Twitch gives times as Unix seconds here.
    tw.scopes = F.SCOPES;
    const now = Math.floor(Date.now() / 1000);
    tw.ads = { next_ad_at: now + 600, last_ad_at: now - 1800, duration: 90, preroll_free_time: 1200, snooze_count: 2, snooze_refresh_at: now + 3000 };
    await api("/api/twitch/host/link", {});   // no Client ID: it reuses the host link's own
    ok(tw.calls.filter((x) => x.p === "/id/device").slice(-1)[0]?.b?.client_id === F.CLIENT, "linking again reuses the host link's Client ID");
    ok(String(tw.calls.filter((x) => x.p === "/id/device").slice(-1)[0]?.b?.scopes || "").includes("channel:read:ads"), "and asks Twitch for ad reading");
    c = await api("/api/twitch/host/check", {});
    ok(c.j.linked, "linked again", JSON.stringify(c));
    ok(await until(async () => (await ads())?.known === true), "devices see the ad schedule", JSON.stringify(await ads()));
    a = await ads();
    ok(a.need === "" && !a.running, "nothing running", JSON.stringify(a));
    ok(Math.abs(a.nextIn - 600000) < 5000 && a.nextLength === 90, "next ad in 10 minutes, 90 seconds long", JSON.stringify(a));
    ok(a.snoozes === 2 && a.prerollFree === 1200 && a.snoozeRefreshIn > 2900000, "snoozes and pre-roll free time", JSON.stringify(a));
    ok(Math.abs(a.lastAgo - 1800000) < 5000, "and when the last one was (half an hour ago), not counted as running", JSON.stringify(a));
    ok(!/ad break started/.test(log), "an old ad isn't logged as starting");
    ok(adsCalls().every((x) => x.q.broadcaster_id === "111"), "it asked about his own channel");

    // The scheduled ad starts: Twitch moves last_ad_at, and devices see it running for its length, then over.
    const t0 = Math.floor(Date.now() / 1000);
    tw.ads = { ...tw.ads, last_ad_at: new Date(t0 * 1000).toISOString(), next_ad_at: "", duration: 0, snooze_count: 2 };   // RFC 3339 this time
    ok(await until(async () => (await ads())?.running === true), "devices see the ad break running", JSON.stringify(await ads()));
    a = await ads();
    ok(a.length === 90 && a.left > 80000 && a.left <= 90000, "for the 90 seconds it was scheduled for", JSON.stringify(a));
    ok(a.nextIn === null, "and nothing else scheduled yet", JSON.stringify(a));
    ok(/a 90 second ad break started/.test(log), "the laptop's log says it started");

    // Rosin runs a 30 second ad itself: devices see it at once, and when it's over.
    tw.ads = { ...tw.ads, last_ad_at: "" };
    const run = await api("/api/twitch/host/do", { power: "ad", do: "start", seconds: 30, by: "sheamus" });
    ok(run.status === 200 && /30 second/.test(run.j.said || ""), "Rosin runs a 30 second ad on his word", JSON.stringify(run));
    a = await ads();
    ok(a.running && a.length === 30 && a.left > 25000, "devices see that ad running straight away", JSON.stringify(a));

    // A short one to watch end (the gate's own timer): patch the state by running a "5 second" ad is not allowed by
    // Twitch, so check the end path with a last_ad_at a few seconds back and a 10 second schedule.
    await api("/api/twitch/host/unlink", {});
    ok(await until(async () => (await ads())?.need === "link"), "unlinked: back to needing the link", JSON.stringify(await ads()));
    tw.scopes = F.SCOPES;
    await api("/api/twitch/host/link", { clientId: F.CLIENT }); await api("/api/twitch/host/check", {});
    const t1 = Math.floor(Date.now() / 1000);
    tw.ads = { next_ad_at: t1 + 3, last_ad_at: t1 - 4000, duration: 10, preroll_free_time: 0, snooze_count: 3, snooze_refresh_at: "" };
    ok(await until(async () => (await ads())?.nextLength === 10), "a 10 second ad due in 3 seconds", JSON.stringify(await ads()));
    await sleep(2500);
    tw.ads = { ...tw.ads, last_ad_at: Math.floor(Date.now() / 1000), next_ad_at: Math.floor(Date.now() / 1000) + 1200, duration: 60 };
    ok(await until(async () => (await ads())?.running === true, 5000), "it starts", JSON.stringify(await ads()));
    a = await ads();
    ok(a.length === 10 && Math.abs(a.nextIn - 1200000) < 5000 && a.nextLength === 60, "10 seconds long, and the next one is in 20 minutes", JSON.stringify(a));
    ok(await until(async () => { const x = await ads(); return x && !x.running && x.endedAgo !== null && x.endedAgo >= 0; }, 14000), "and devices see it end", JSON.stringify(await ads()));
    ok(await until(async () => /the ad break ended/.test(log), 3000), "the log says it ended");
    // A device waiting on /api/sync wakes when it ends (the gate bumps then).
    // Off stream: no schedule.
    tw.live = false;
    ok(await until(async () => (await ads())?.need === "offline"), "offline: devices see there's no ad schedule", JSON.stringify(await ads()));
    a = await ads();
    ok(!a.known && a.nextIn === null && !a.running, "and nothing left over from the stream", JSON.stringify(a));
    const before = adsCalls().length; await sleep(2000);
    ok(adsCalls().length === before, "and it stops asking Twitch about ads off stream");

    // A link saved before Dec 6 (no scopes recorded): the gate asks Twitch which scopes it has, once.
    gate.kill(); await sleep(500);
    const f = join(state, "links.json"), L = JSON.parse(readFileSync(f, "utf8"));
    delete L.host.scopes; writeFileSync(f, JSON.stringify(L));
    tw.live = true; tw.scopes = OLD_SCOPES;
    startGate();
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    ok(await until(async () => (await ads())?.need === "relink"), "an older saved link learns it can't read ads and asks to be linked again", JSON.stringify(await ads()));
    ok(tw.calls.some((x) => x.p === "/id/validate"), "by asking Twitch which scopes the link has");
    const s = JSON.stringify((await api("/api/sync")).j);
    ok(!/acc1|acc2|ref1|ref2/.test(s), "no Twitch tokens in what devices see");
  } catch (e) { fails++; console.log("FAIL crashed", e); }
  finally {
    try { gate.kill(); } catch {}
    tw.server.close();
    if (fails) console.log(log.split("\n").slice(-30).join("\n"));
    console.log(`${n - fails}/${n} passed`);
    process.exit(fails ? 1 : 0);
  }
})();
