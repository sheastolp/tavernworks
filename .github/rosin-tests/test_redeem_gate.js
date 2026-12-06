// The Talk to Rosin redeem in the gate (local-ai/gate/server.mjs, "Talk to Rosin"), against a stand-in Twitch: the laptop
// makes the channel points reward with the host link, shares it in /api/sync (twitch.redeem), marks a redemption done
// once Rosin answered it or refunds it, refunds what waited too long, and pauses the reward while no device answers chat
// (Sheamus, Dec 6: "Make a twitch redeem that allows the viewer to talk to rosin").
// Run: node test_redeem_gate.js   (it starts its own gate on 127.0.0.1:18990; nothing leaves this machine)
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
const tw = F.start(18991);
const OLD_SCOPES = F.SCOPES.filter((s) => s !== "channel:manage:redemptions");

(async () => {
  const state = mkdtempSync(join(tmpdir(), "gate-"));
  const env = { ...process.env, GATE_PORT: "18990", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18999",
    OLLAMA_URL: "http://127.0.0.1:18998", GATE_TWITCH_ID_URL: "http://127.0.0.1:18991/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18991/helix",
    GATE_LIVE_EVERY_MS: "1000", GATE_ADS_EVERY_MS: "500", GATE_ADS_SLOW_MS: "1000",
    GATE_REDEEM_EVERY_MS: "500", GATE_REDEEM_LOOK_MS: "1000", GATE_REDEEM_STALE_MS: "4000", GATE_REDEEM_AWAY_MS: "2000", GATE_HOLD_MS: "3000" };
  let gate = null, log = "";
  const startGate = () => { gate = spawn(process.execPath, [GATE], { env, stdio: ["ignore", "pipe", "pipe"] }); gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c)); };
  startGate();
  const G = "http://127.0.0.1:18990";
  const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
  const rd = async () => (await api("/api/sync")).j.twitch?.redeem;
  const here = (id = "pc") => api("/api/twitch/here", { id, label: "PC", want: true, status: { state: "watching" } });
  try {
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    const h = await fetch(G + "/health").then((r) => r.json());
    ok(h.redeem === true && h.ads === true, "health says the gate knows the redeem", JSON.stringify(h));
    await api("/api/sync", { set: { channel: "stonedsheamus" }, from: "test" });
    let r = await rd();
    ok(r && r.need === "link" && !r.made, "nothing linked: devices see it needs the host link", JSON.stringify(r));
    let m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 409 && /Link your channel/.test(m.j.error), "making it without a link says to link first", JSON.stringify(m));

    // A link from before redeems: everything else works, and it asks to be linked again.
    tw.scopes = OLD_SCOPES;
    await api("/api/twitch/host/link", { clientId: F.CLIENT });
    let c = await api("/api/twitch/host/check", {});
    ok(c.j.linked, "a link without channel:manage:redemptions still links", JSON.stringify(c));
    m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 409 && /Link again/.test(m.j.error), "making it says to tap Link again", JSON.stringify(m));
    ok(await until(async () => (await rd())?.need === "relink"), "devices see it needs linking again", JSON.stringify(await rd()));
    ok(!tw.calls.some((x) => x.p.startsWith("/helix/channel_points")), "and it didn't ask Twitch about rewards");

    // Linked again: the scope is asked for, and the redeem can be made.
    tw.scopes = F.SCOPES;
    await api("/api/twitch/host/link", {});
    ok(String(tw.calls.filter((x) => x.p === "/id/device").slice(-1)[0]?.b?.scopes || "").includes("channel:manage:redemptions"), "linking asks Twitch for managing redeems");
    c = await api("/api/twitch/host/check", {});
    ok(await until(async () => (await rd())?.need === ""), "linked again: ready to make it", JSON.stringify(await rd()));
    r = await rd();
    ok(r.defaults.title === "Talk to Rosin" && r.defaults.cost === 500 && r.defaults.cooldown === 60, "defaults: Talk to Rosin, 500 points, 1 minute cooldown", JSON.stringify(r.defaults));

    // Duplicate name, and a channel without channel points.
    tw.rewards.push({ id: "theirs", title: "Talk to Rosin", cost: 100, is_enabled: true });
    m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 409 && /already have a reward with that name/.test(m.j.error), "a reward of his with the same name: says to pick another name", JSON.stringify(m));
    tw.rewards = [];
    tw.affiliate = false;
    m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 409 && /Affiliate or Partner/.test(m.j.error), "no channel points: says it needs Affiliate", JSON.stringify(m));
    tw.affiliate = true;
    m = await api("/api/twitch/redeem/make", { cost: 0 });
    ok(m.status === 400 && /between 1 and/.test(m.j.error), "a cost of 0 is refused", JSON.stringify(m));

    await here();
    m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 200 && /"Talk to Rosin" is on your channel for 500 points/.test(m.j.said), "it makes the redeem", JSON.stringify(m));
    const made = tw.calls.filter((x) => x.p === "/helix/channel_points/custom_rewards" && x.m === "POST").pop();
    ok(made.q.broadcaster_id === "111" && made.b.is_user_input_required === true && made.b.should_redemptions_skip_request_queue === false, "on his channel, with a message box, kept in the queue", JSON.stringify(made));
    ok(made.b.is_global_cooldown_enabled === true && made.b.global_cooldown_seconds === 60 && !made.b.is_max_per_user_per_stream_enabled, "1 minute cooldown, no per-viewer limit", JSON.stringify(made.b));
    r = await rd();
    ok(r.made && r.id === "rw1" && r.reward.title === "Talk to Rosin" && r.reward.cost === 500 && r.reward.on && !r.reward.paused, "devices see it, on", JSON.stringify(r));
    ok(JSON.parse(readFileSync(join(state, "redeem.json"), "utf8")).id === "rw1", "the laptop keeps the reward's id");
    m = await api("/api/twitch/redeem/make", {});
    ok(m.status === 200 && tw.rewards.length === 1, "making it again doesn't make a second one", JSON.stringify(m));

    // Changing it.
    m = await api("/api/twitch/redeem/set", { title: "Chat with Rosin", cost: 250, cooldown: 0, perStream: 3 });
    ok(m.status === 200 && tw.rewards[0].title === "Chat with Rosin" && tw.rewards[0].cost === 250, "renamed and repriced", JSON.stringify(tw.rewards[0]));
    ok(tw.rewards[0].is_global_cooldown_enabled === false && tw.rewards[0].is_max_per_user_per_stream_enabled === true && tw.rewards[0].max_per_user_per_stream === 3, "cooldown off, 3 per viewer", JSON.stringify(tw.rewards[0]));
    r = await rd();
    ok(r.reward.title === "Chat with Rosin" && r.reward.cost === 250 && r.reward.cooldown === 0 && r.reward.perStream === 3, "devices see the change", JSON.stringify(r.reward));
    m = await api("/api/twitch/redeem/set", { title: "   " });
    ok(m.status === 400, "an empty name is refused", JSON.stringify(m));

    // A viewer redeems it; Rosin answered: marked done.
    const x1 = F.redeem(tw, "rw1", "lurker42", "hi rosin  what's your favourite potion?");
    m = await api("/api/twitch/redeem/done", { login: "lurker42", user: "Lurker42", text: "hi rosin what's your favourite potion?", status: "done" });
    ok(m.status === 200 && m.j.found && x1.status === "FULFILLED", "answered: marked done on Twitch", JSON.stringify(m) + x1.status);
    r = await rd();
    ok(r.recent.some((e) => e.kind === "done" && e.user === "Lurker42" && /favourite potion/.test(e.text)), "and the last redeems show it", JSON.stringify(r.recent));
    // Two from the same viewer: the matching words pick the right one.
    const x2 = F.redeem(tw, "rw1", "bo", "first thing"), x3 = F.redeem(tw, "rw1", "bo", "second thing");
    m = await api("/api/twitch/redeem/done", { login: "bo", text: "second thing", status: "refund", why: "they're on the leave-alone list" });
    ok(x3.status === "CANCELED" && x2.status === "UNFULFILLED", "refunds the one with those words, not the other", x2.status + " " + x3.status);
    r = await rd();
    ok(r.recent.some((e) => e.kind === "refund" && e.why === "they're on the leave-alone list"), "the refund shows with why", JSON.stringify(r.recent));
    m = await api("/api/twitch/redeem/done", { login: "nobody", text: "x", status: "done" });
    ok(m.status === 200 && m.j.found === false, "one Twitch doesn't have: nothing happens", JSON.stringify(m));
    m = await api("/api/twitch/redeem/done", { login: "../x", text: "x", status: "done" });
    ok(m.status === 400, "a bad name is refused", JSON.stringify(m));

    // Left waiting too long (Rosin never got to it): refunded by the laptop.
    ok(await until(() => x2.status === "CANCELED", 12000), "one left waiting gets its points back", x2.status);
    ok(/refunded 1 Talk to Rosin redeem Rosin didn't get to/.test(log), "the laptop's log says so");

    // No device answering chat: paused after a while; a device back: unpaused.
    await sleep(500);
    ok(await until(() => tw.rewards[0].is_paused === true, 15000), "with no device answering chat, it pauses", JSON.stringify(tw.rewards[0]));
    ok(await until(async () => (await rd())?.reward?.paused === true), "devices see it paused");
    await here();
    ok(await until(() => tw.rewards[0].is_paused === false, 8000), "a device answers chat again: it unpauses", JSON.stringify(tw.rewards[0]));
    // A pause he set on Twitch himself stays.
    tw.rewards[0].is_paused = true;
    const keepHere = setInterval(() => here().catch(() => {}), 1000);
    await sleep(4000);
    ok(tw.rewards[0].is_paused === true, "a pause he set himself isn't lifted");
    tw.rewards[0].is_paused = false;
    // Auto-pause off: stays on with no device.
    clearInterval(keepHere);
    m = await api("/api/twitch/redeem/set", { autoPause: false });
    ok(m.status === 200 && (await rd()).autoPause === false, "pausing while Rosin's away can be switched off");
    await sleep(5000);
    ok(tw.rewards[0].is_paused === false, "and then it stays on", JSON.stringify(tw.rewards[0]));
    m = await api("/api/twitch/redeem/set", { on: false });
    ok(tw.rewards[0].is_enabled === false && (await rd()).reward.on === false, "turned off", JSON.stringify(tw.rewards[0]));
    await api("/api/twitch/redeem/set", { on: true, autoPause: true });

    // Survives a restart.
    gate.kill(); await sleep(500); startGate();
    await until(() => fetch(G + "/health").then((r) => r.ok, () => false));
    ok(await until(async () => (await rd())?.reward?.title === "Chat with Rosin"), "after a restart, the laptop still knows the redeem", JSON.stringify(await rd()));

    // Deleted on Twitch: forgotten, so it can be made again.
    tw.rewards = [];
    ok(await until(async () => (await rd())?.made === false, 8000), "deleted on Twitch: devices see there's none", JSON.stringify(await rd()));
    m = await api("/api/twitch/redeem/make", { title: "Talk to Rosin", cost: 300 });
    ok(m.status === 200 && tw.rewards.length === 1 && tw.rewards[0].cost === 300, "and it can be made again", JSON.stringify(m));
    m = await api("/api/twitch/redeem/remove", {});
    ok(m.status === 200 && !tw.rewards.length && (await rd()).made === false, "removed from his channel", JSON.stringify(m));

    // Unlinking the host: back to needing the link.
    await api("/api/twitch/host/unlink", {});
    ok(await until(async () => (await rd())?.need === "link"), "unlinked: needs the link again", JSON.stringify(await rd()));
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
