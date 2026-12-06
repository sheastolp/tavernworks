// The Rosin plays DJ redeem in the gate (local-ai/gate/server.mjs, "Talk to Rosin, Give Rosin a job and Rosin plays
// DJ"), against a stand-in Twitch: the laptop makes the third reward next to the other two, shares it as
// twitch.redeem.music, marks a music redemption done (with what Rosin did) or refunds it, refunds what waited too long,
// and pauses it while no device answers chat (Sheamus, Dec 6: "Make a redeem for rosin to skip/play/pause/search songs").
// Run: node test_redeem_music_gate.js   (it starts its own gate on 127.0.0.1:18935; nothing leaves this machine)
const { spawn } = require("child_process");
const { mkdtempSync, readFileSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg, x); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };

const F = require("./fake_twitch_host.js");
const tw = F.start(18936);

(async () => {
  const state = mkdtempSync(join(tmpdir(), "gate-"));
  const env = { ...process.env, GATE_PORT: "18935", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18999",
    OLLAMA_URL: "http://127.0.0.1:18998", GATE_TWITCH_ID_URL: "http://127.0.0.1:18936/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18936/helix",
    GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000",
    GATE_REDEEM_EVERY_MS: "500", GATE_REDEEM_LOOK_MS: "1000", GATE_REDEEM_STALE_MS: "4000", GATE_REDEEM_AWAY_MS: "2000", GATE_HOLD_MS: "3000" };
  let gate = null, log = "";
  const startGate = () => { gate = spawn(process.execPath, [GATE], { env, stdio: ["ignore", "pipe", "pipe"] }); gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c)); };
  startGate();
  const G = "http://127.0.0.1:18935";
  const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
  const rd = async () => (await api("/api/sync")).j.twitch?.redeem;
  const mu = async () => (await rd())?.music;
  const here = (id = "pc") => api("/api/twitch/here", { id, label: "PC", want: true, status: { state: "watching" } });
  try {
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    await api("/api/sync", { set: { channel: "stonedsheamus" }, from: "test" });
    let r = await mu();
    ok(r && !r.made && r.defaults.title === "Rosin plays DJ" && r.defaults.cost === 300 && r.defaults.cooldown === 60 && r.defaults.perStream === 0, "devices see the DJ redeem's defaults: Rosin plays DJ, 300 points, 1 minute cooldown", JSON.stringify(r));
    let m = await api("/api/twitch/redeem/make", { which: "music" });
    ok(m.status === 409 && /Link your channel/.test(m.j.error), "making it without a link says to link first", JSON.stringify(m));
    await api("/api/twitch/host/link", { clientId: F.CLIENT });
    await api("/api/twitch/host/check", {});
    ok(await until(async () => (await rd())?.need === ""), "linked: ready to make it", JSON.stringify(await rd()));

    // The talk redeem first, then the DJ one: two separate rewards.
    m = await api("/api/twitch/redeem/make", {});
    const talkId = (await rd()).id;
    m = await api("/api/twitch/redeem/make", { which: "music" });
    ok(m.status === 200 && /"Rosin plays DJ" is on your channel for 300 points/.test(m.j.said), "it makes the DJ redeem", JSON.stringify(m));
    const made = tw.calls.filter((x) => x.p === "/helix/channel_points/custom_rewards" && x.m === "POST").slice(-1)[0];
    ok(made && made.b.is_user_input_required === true && made.b.background_color === "#4A7AB8" && /skip, pause, play/.test(made.b.prompt), "with a message box, its own color and a prompt that says what to write", JSON.stringify(made && made.b));
    r = await rd();
    const musicId = r.music.id;
    ok(r.music.made && musicId && musicId !== talkId && r.music.reward.title === "Rosin plays DJ" && r.id === talkId, "devices see both, each with its own id", JSON.stringify(r));
    ok(tw.rewards.length === 2, "two rewards on his channel", JSON.stringify(tw.rewards.map((x) => x.title)));
    ok(JSON.parse(readFileSync(join(state, "redeem.json"), "utf8")).music?.id === musicId, "the laptop keeps the DJ reward's id");
    m = await api("/api/twitch/redeem/make", { which: "music" });
    ok(m.status === 200 && tw.rewards.length === 2, "making it again doesn't make another", JSON.stringify(m));

    // Settings change only the DJ reward.
    m = await api("/api/twitch/redeem/set", { which: "music", title: "Pick the music", cost: 150, cooldown: 120, perStream: 2 });
    const dj = tw.rewards.find((x) => x.id === musicId), talk = tw.rewards.find((x) => x.id === talkId);
    ok(m.status === 200 && dj.title === "Pick the music" && dj.cost === 150 && dj.global_cooldown_seconds === 120 && dj.max_per_user_per_stream === 2, "renamed, repriced, 2 minute cooldown, 2 per viewer", JSON.stringify(dj));
    ok(talk.title === "Talk to Rosin" && talk.cost === 500, "the talk redeem is left alone", JSON.stringify(talk));
    await here();

    // A viewer skips: the device did it and says what happened; the laptop marks it done.
    const x1 = F.redeem(tw, musicId, "lurker42", "skip");
    m = await api("/api/twitch/redeem/done", { which: "music", login: "lurker42", user: "Lurker42", text: "skip", status: "done", what: "Skipped. Now it's Mr. Brightside by The Killers." });
    ok(m.status === 200 && m.j.found && x1.status === "FULFILLED", "skipped: marked done on Twitch", JSON.stringify(m) + x1.status);
    r = await mu();
    ok(r.recent.some((e) => e.kind === "done" && e.user === "Lurker42" && e.text === "skip" && /Mr\. Brightside/.test(e.what)), "the last DJ redeems show it, with what Rosin did", JSON.stringify(r.recent));
    ok(!(await rd()).recent.some((e) => e.text === "skip"), "and it isn't in the talk redeem's list");

    // The same words on the talk redeem don't touch the DJ one, and the other way round.
    const t1 = F.redeem(tw, talkId, "bo", "pause"), m1 = F.redeem(tw, musicId, "bo", "pause");
    m = await api("/api/twitch/redeem/done", { which: "music", login: "bo", user: "bo", text: "pause", status: "refund", why: "the music was already paused" });
    ok(m1.status === "CANCELED" && t1.status === "UNFULFILLED", "a DJ refund only refunds the DJ redemption", m1.status + " " + t1.status);
    r = await mu();
    ok(r.recent.some((e) => e.kind === "refund" && e.why === "the music was already paused" && !e.what), "the refund shows with why", JSON.stringify(r.recent));
    await api("/api/twitch/redeem/done", { login: "bo", text: "pause", status: "done" });
    ok(t1.status === "FULFILLED", "and the talk one is still the talk redeem's", t1.status);

    // A song nobody's device got to: the laptop gives the points back.
    const x2 = F.redeem(tw, musicId, "late", "Blinding Lights by The Weeknd");
    ok(await until(() => x2.status === "CANCELED", 12000), "one left waiting gets its points back", x2.status);
    ok(/refunded 1 Rosin plays DJ redeem Rosin didn't get to/.test(log), "the laptop's log says so");

    // No device answering chat: paused after a while; a device back: unpaused.
    ok(await until(() => tw.rewards.find((x) => x.id === musicId).is_paused === true, 15000), "with no device answering chat, it pauses", JSON.stringify(tw.rewards));
    ok(await until(async () => (await mu())?.reward?.paused === true), "devices see it paused");
    await here();
    ok(await until(() => tw.rewards.find((x) => x.id === musicId).is_paused === false, 8000), "a device answers chat again: it unpauses");

    // After a restart the laptop still knows it.
    gate.kill(); await sleep(400); startGate();
    await until(() => fetch(G + "/health").then((x) => x.ok, () => false));
    ok(await until(async () => (await mu())?.reward?.title === "Pick the music"), "after a restart, the laptop still knows the DJ redeem", JSON.stringify(await mu()));

    // Removing it leaves the talk redeem.
    m = await api("/api/twitch/redeem/remove", { which: "music" });
    ok(m.status === 200 && tw.rewards.length === 1 && tw.rewards[0].id === talkId && (await mu()).made === false && (await rd()).made === true, "removing the DJ redeem leaves the talk one", JSON.stringify(m));
    m = await api("/api/twitch/redeem/done", { which: "music", login: "lurker42", text: "skip", status: "done" });
    ok(m.status === 409 && /no Rosin plays DJ redeem/.test(m.j.error), "with no DJ redeem, done says so", JSON.stringify(m));
    const s = JSON.stringify((await api("/api/sync")).j);
    ok(!/acc1|acc2|ref1|ref2/.test(s), "no Twitch tokens in what devices see");
  } catch (e) { fails++; console.log("FAIL crashed", e); }
  finally {
    gate.kill(); tw.server.close();
    if (fails) console.log(log.split("\n").slice(-25).join("\n"));
    console.log(`${n - fails}/${n} passed`);
    process.exit(fails ? 1 : 0);
  }
})();
