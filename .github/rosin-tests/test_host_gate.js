// Rosin as main host, in the gate (local-ai/gate/server.mjs, "Rosin as main host"), against a stand-in Twitch (sign-in and
// Helix): linking Sheamus's own channel account, the wrong account, missing scopes, each power, Off / When I ask / On its
// own, the waits and caps, who Rosin never moderates, a prediction's winner only on his word, and the log devices see.
// Run: node test_host_gate.js   (it starts its own gate on 127.0.0.1:18930; nothing leaves this machine)
const { spawn } = require("child_process");
const { mkdtempSync, readFileSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
let fails = 0, n = 0;
const ok = (c, msg) => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));

const F = require("./fake_twitch_host.js");
const { CLIENT, SCOPES } = F;
const tw = F.start(18931);

(async () => {
const state = mkdtempSync(join(tmpdir(), "gate-"));
const gate = spawn(process.execPath, [GATE], { env: { ...process.env, GATE_PORT: "18930", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18939",
  OLLAMA_URL: "http://127.0.0.1:18938", GATE_TWITCH_ID_URL: "http://127.0.0.1:18931/id", GATE_TWITCH_HELIX_URL: "http://127.0.0.1:18931/helix" }, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c));
const G = "http://127.0.0.1:18930";
const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
const host = (kind, body = {}) => api("/api/twitch/host/" + kind, body);
const doIt = (body) => host("do", body);
const snap = async () => (await api("/api/sync")).j;
const setSync = (set) => api("/api/sync", { set, from: "test" });
const powers = (p) => setSync({ "host.powers": p });
const called = (p, m) => tw.calls.filter((c) => c.p === "/helix" + p && (!m || c.m === m));

try {
  await sleep(800);
  await setSync({ channel: "stonedsheamus", "chat.bots": ["guildscribe"] });

  console.log("Before linking");
  let r = await doIt({ power: "channel", do: "set", title: "x", by: "sheamus" });
  ok(r.status === 409 && /aren't linked/.test(r.j.error), "with nothing linked, every power says so");
  r = await host("link", { clientId: "short" });
  ok(r.status === 400, "a Client ID that isn't one is turned away");

  console.log("Linking");
  tw.who = { user_id: "222", login: "rosinbot" };
  r = await host("link", { clientId: CLIENT });
  ok(r.status === 200 && r.j.code === "ROSN1234" && /twitch\.tv\/activate/.test(r.j.uri), "linking gives the twitch.tv/activate code");
  const asked = tw.calls.find((c) => c.p === "/id/device");
  ok(asked && asked.b.scopes.split(" ").sort().join() === [...SCOPES].sort().join(), "it asks Twitch for exactly the host scopes");
  r = await host("check");
  ok(r.status === 409 && /signed in as @rosinbot/.test(r.j.error), "signing in as Rosin's chat account (not the channel) is refused");
  tw.who = { user_id: "111", login: "stonedsheamus" }; tw.scopes = SCOPES.slice(0, 3);
  await host("link", { clientId: CLIENT });
  r = await host("check");
  ok(r.status === 409 && /didn't grant everything/.test(r.j.error), "missing scopes are refused");
  tw.scopes = SCOPES; tw.pending = 1;
  await host("link", { clientId: CLIENT });
  r = await host("check");
  ok(r.status === 200 && r.j.waiting, "while he hasn't entered the code, it waits");
  ok((await snap()).twitch.host.pending === true, "devices see it waiting");
  r = await host("check");
  ok(r.status === 200 && r.j.linked && r.j.login === "stonedsheamus", "the channel's own account links");
  let s = await snap();
  ok(s.twitch.host.linked && s.twitch.host.login === "stonedsheamus" && s.twitch.host.on === true, "devices see it linked and on");
  ok(!JSON.stringify(s).includes("acc1") && !JSON.stringify(s).includes("ref1"), "the tokens are never in what devices see");
  const links = JSON.parse(readFileSync(join(state, "links.json"), "utf8"));
  ok(links.host?.refresh === "ref1" && links.host.userId === "111", "the sign-in is kept in the gate's state folder");
  ok(s.twitch.host.powers.raid === "ask" && s.twitch.host.powers.ad === "ask" && s.twitch.host.powers.poll === "own", "defaults: raids and ads when he asks, the rest on its own");

  console.log("Title and category");
  r = await doIt({ power: "channel", do: "status", live: true, by: "rosin" });
  ok(r.status === 200 && r.j.title === "Old title" && r.j.live === true && r.j.startedAt > 0, "status gives the title and whether the stream is live");
  r = await doIt({ power: "channel", do: "set", title: "Rosin hosts tonight", category: "elden ring", by: "rosin", why: "new game" });
  ok(r.status === 200 && tw.channel.title === "Rosin hosts tonight" && tw.channel.game_name === "Elden Ring", "Rosin sets the title and finds the category");
  r = await doIt({ power: "channel", do: "set", title: "again", by: "rosin" });
  ok(r.status === 429 && tw.channel.title === "Rosin hosts tonight", "Rosin waits between title changes");
  r = await doIt({ power: "channel", do: "set", title: "x".repeat(200), by: "sheamus" });
  ok(r.status === 429, "even his own change waits a minute after the last");

  console.log("Polls");
  r = await doIt({ power: "poll", do: "start", title: "Best snack?", choices: ["Chips", "Pretzels"], seconds: 90, by: "rosin" });
  ok(r.status === 200 && tw.polls.length === 1 && tw.polls[0].status === "ACTIVE", "Rosin starts a poll");
  r = await doIt({ power: "poll", do: "start", title: "Another", choices: ["a", "b"], by: "sheamus" });
  ok(r.status === 429 || r.status === 409, "a second poll while one runs is refused");
  r = await doIt({ power: "poll", do: "start", title: "Only one", choices: ["a"], by: "sheamus" });
  ok(r.status >= 400, "a poll with one choice is refused");
  r = await doIt({ power: "poll", do: "end", by: "sheamus" });
  ok(r.status === 200 && tw.polls[0].status === "TERMINATED" && /Chips 2/.test(r.j.said), "ending a poll gives the votes");

  console.log("Predictions");
  r = await doIt({ power: "predict", do: "start", title: "Will he win?", outcomes: ["Yes", "No"], by: "rosin" });
  ok(r.status === 200 && tw.preds[0].status === "ACTIVE", "Rosin starts a prediction");
  r = await doIt({ power: "predict", do: "lock", by: "rosin" });
  ok(r.status === 200 && tw.preds[0].status === "LOCKED", "Rosin locks it");
  r = await doIt({ power: "predict", do: "resolve", winner: "yes", by: "rosin" });
  ok(r.status === 403 && tw.preds[0].status === "LOCKED", "Rosin can't pick the winner");
  r = await doIt({ power: "predict", do: "cancel", by: "rosin" });
  ok(r.status === 403, "Rosin can't cancel it either");
  r = await doIt({ power: "predict", do: "resolve", winner: "Yes", by: "sheamus" });
  ok(r.status === 200 && tw.preds[0].status === "RESOLVED" && tw.preds[0].win === "o0", "on his word, the winner is paid out");

  console.log("Raids and ads (When I ask by default)");
  r = await doIt({ power: "raid", do: "start", to: "otherstreamer", by: "rosin" });
  ok(r.status === 403 && !called("/raids", "POST").length, "Rosin doesn't raid on its own by default");
  r = await doIt({ power: "ad", do: "start", seconds: 90, by: "rosin" });
  ok(r.status === 403 && !called("/channels/commercial").length, "Rosin doesn't run ads on its own by default");
  r = await doIt({ power: "raid", do: "start", to: "stonedsheamus", by: "sheamus" });
  ok(r.status === 400, "raiding his own channel is refused");
  r = await doIt({ power: "raid", do: "start", to: "otherstreamer", by: "sheamus" });
  ok(r.status === 200 && called("/raids", "POST")[0]?.q.to_broadcaster_id === "666", "when he asks, the raid starts");
  r = await doIt({ power: "raid", do: "cancel", by: "sheamus" });
  ok(r.status === 200 && called("/raids", "DELETE").length === 1, "and can be called off");
  r = await doIt({ power: "ad", do: "start", seconds: 100, by: "sheamus" });
  ok(r.status === 200 && called("/channels/commercial")[0]?.b.length === 90, "his ad break runs, snapped to a length Twitch takes");
  r = await doIt({ power: "ad", do: "start", seconds: 30, by: "sheamus" });
  ok(r.status === 429, "ads are spaced out");

  console.log("Moderation");
  r = await doIt({ power: "mod", do: "timeout", user: "troll", seconds: 600, reason: "spam links", by: "rosin" });
  ok(r.status === 200 && r.j.undo && called("/moderation/bans", "POST")[0]?.b.data?.user_id === "333", "Rosin times out a troll");
  r = await doIt({ power: "mod", do: "timeout", user: "troll", seconds: 9999999, reason: "x", by: "rosin" });
  ok(r.status === 200 && called("/moderation/bans", "POST")[1]?.b.data?.duration <= 86400, "Rosin's timeouts are a day at most");
  for (const [who, why] of [["stonedsheamus", "the channel"], ["nightbot", "a known bot"], ["guildscribe", "a bot on his list"], ["rosinbot", "Rosin's own chat account"]]) {
    if (who === "rosinbot") { const l = JSON.parse(readFileSync(join(state, "links.json"), "utf8")); if (!l.twitch) { ok(true, "(no chat account linked: skipping " + why + ")"); continue; } }
    r = await doIt({ power: "mod", do: "ban", user: who, reason: "x", by: "rosin" });
    ok(r.status === 403, `Rosin never moderates ${why}`);
  }
  r = await doIt({ power: "mod", do: "timeout", user: "friendly", reason: "x", badges: "moderator,subscriber", by: "rosin" });
  ok(r.status === 403, "Rosin never moderates a mod or VIP");
  r = await doIt({ power: "mod", do: "unban", user: "troll", by: "rosin" });
  ok(r.status === 403, "only he lifts a ban");
  r = await doIt({ power: "mod", do: "unban", user: "troll", by: "sheamus" });
  ok(r.status === 200 && called("/moderation/bans", "DELETE").length === 1, "he lifts it");
  r = await doIt({ power: "mod", do: "delete", user: "troll", message_id: "", by: "rosin" });
  ok(r.status === 400, "a delete needs the message");
  r = await doIt({ power: "mod", do: "delete", user: "troll", message_id: "abc-123-def-456", by: "rosin" });
  ok(r.status === 200 && called("/moderation/chat", "DELETE")[0]?.q.message_id === "abc-123-def-456", "Rosin deletes one message");

  console.log("Switches");
  await powers({ channel: "own", poll: "off", predict: "own", raid: "ask", ad: "ask", mod: "ask" });
  r = await doIt({ power: "poll", do: "start", title: "Off?", choices: ["a", "b"], by: "sheamus" });
  ok(r.status === 403 && /switched off/.test(r.j.error), "a power set to Off is off for him too");
  r = await doIt({ power: "mod", do: "timeout", user: "troll", by: "rosin" });
  ok(r.status === 403, "moderation set to When I ask stops Rosin's own timeouts");
  await setSync({ "host.on": false });
  r = await doIt({ power: "predict", do: "start", title: "x", outcomes: ["a", "b"], by: "sheamus" });
  ok(r.status === 403 && /switched off/.test(r.j.error), "the master switch stops everything");
  r = await doIt({ power: "channel", do: "status", by: "rosin" });
  ok(r.status === 200, "reading the title still works with it off");
  await setSync({ "host.on": true });

  console.log("The log");
  s = await snap();
  const L = s.twitch.host.log;
  ok(L.length >= 20 && L.length <= 25, "devices see the last 25 actions");
  ok(L.some((e) => e.ok && e.by === "rosin" && e.power === "mod" && e.user === "troll"), "Rosin's timeouts are logged with who it was");
  ok(L.some((e) => !e.ok && /pick the winner|say who won/i.test(e.what)), "refusals are logged too");
  const saved0 = JSON.parse(readFileSync(join(state, "host-log.json"), "utf8"));
  ok(saved0.some((e) => e.ok && e.by === "rosin" && e.why === "new game" && /Rosin hosts tonight/.test(e.what)), "Rosin's reason is kept with what it did");
  ok(!L.some((e) => e.do === "status"), "reading isn't logged");
  const saved = JSON.parse(readFileSync(join(state, "host-log.json"), "utf8"));
  ok(saved.length === s.twitch.host.log.length || saved.length > 25, "the log is kept on the laptop");

  console.log("Unlinking");
  r = await host("unlink");
  ok(r.status === 200 && !(await snap()).twitch.host.linked, "unlinking forgets the sign-in");
  r = await doIt({ power: "channel", do: "status", by: "rosin" });
  ok(r.status === 409, "and nothing works after");
} catch (e) { fails++; console.log("FAIL threw: " + (e.stack || e)); }
finally {
  gate.kill(); tw.server.close();
  if (fails) console.log("\n--- gate log ---\n" + log.slice(-3000));
  console.log(`\n${n - fails}/${n} passed`);
  process.exit(fails ? 1 : 0);
}
})();
