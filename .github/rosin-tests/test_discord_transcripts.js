// Rosin joining Discord voice by itself and writing transcripts, in the gate (local-ai/gate/server.mjs, "Discord voice"),
// against the stand-in Discord with a real voice handshake (fake_discord.js). Covers: going in when someone's in a voice
// channel (Sheamus's channel first, never the AFK channel, never for a bot alone), leaving soon after the last person,
// not coming back to a channel it was sent away from until that channel empties, the notice in the channel's chat, the
// transcript (people and Rosin, in order), its link posted in the voice channel's chat once everyone's gone, opening it
// with its code (and not without), "Only my devices", picking a transcript back up after a restart, deleting one, and
// switching joining and transcripts off. Needs local-ai/gate/discord-voice/node_modules (npm ci there) and openssl.
// Run: node test_discord_transcripts.js   (its own gate on 127.0.0.1:18950; nothing leaves this machine)
const { spawn, execFileSync } = require("child_process");
const { mkdtempSync, readFileSync, readdirSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");
const F = require("./fake_discord.js");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
const { TOKEN, OWNER, ANN, GUILD } = F;
const VOICE = "600000000000000003", LOUNGE = "600000000000000004", AFK = "600000000000000005";
// This test's server also has a second voice channel and an AFK channel.
GUILD.channels.push({ id: LOUNGE, name: "Lounge", type: 2, position: 3 }, { id: AFK, name: "AFK", type: 2, position: 4 });
GUILD.afk_channel_id = AFK;
const BEN = { id: "100000000000000003", username: "ben", global_name: "Ben" };
const MUSIC = { id: "100000000000000009", username: "tunes", bot: true };
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg, x); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; }

const tmp = mkdtempSync(join(tmpdir(), "dctx-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
  "-keyout", join(tmp, "key.pem"), "-out", join(tmp, "cert.pem")], { stdio: "ignore" });
const tls = { key: readFileSync(join(tmp, "key.pem")), cert: readFileSync(join(tmp, "cert.pem")) };

let heard = "Hey Rosin, how's it going?";
const D = F.start({ restPort: 18951, gwPort: 18952, poolPort: 18953, orreryPort: 18954, voicePort: 18955, udpPort: 18956, tls,
  heard: () => heard, answer: () => "[happy] Doing great. The smoke's mellow tonight." });
const V = D.voice;

const G = "http://127.0.0.1:18950";
let gate = null, log = "";
const state = mkdtempSync(join(tmpdir(), "gate-"));
function startGate(env = {}) {
  gate = spawn(process.execPath, [GATE], { env: { ...process.env, GATE_PORT: "18950", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18953",
    OLLAMA_URL: "http://127.0.0.1:18959", WHISPER_URL: "http://127.0.0.1:18953", TTS_URL: "http://127.0.0.1:18953", GATE_DISCORD_API: "http://127.0.0.1:18951/api/v10",
    GATE_ORRERY_URL: "http://127.0.0.1:18954", NODE_EXTRA_CA_CERTS: join(tmp, "cert.pem"), GATE_VOICE_EMPTY_MS: "1500", GATE_VOICE_AUTO_MS: "1000", GATE_TX_SWEEP_MS: "1000",
    GATE_ORIGINS: "https://tavernworks.dev", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c));
  return until(() => fetch(G + "/health").then((r) => r.ok, () => false));
}
const stopGate = () => new Promise((done) => { gate.once("exit", done); gate.kill(); });
const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
const open = (id, peek, key) => fetch(`${G}/api/discord/transcript?id=${id}&peek=${peek}`, { headers: { origin: "https://tavernworks.dev", ...(key ? { "x-gate-key": key } : {}) } })
  .then(async (r) => ({ status: r.status, cors: r.headers.get("access-control-allow-origin"), j: await r.json() }));
const snap = async () => (await api("/api/sync")).j.discord;
const voice = async () => (await snap())?.voice || {};
const joinedTo = () => D.op4.at(-1)?.channel_id ?? null;
const linkIn = (cid) => D.posted.filter((p) => p.channel === cid && /tavernworks\.dev\/rosin\/transcript\/#/.test(p.content));
const parse = (content) => { const m = /#([a-f0-9]{16})\.([a-f0-9]{32})/.exec(content || ""); return m ? { id: m[1], peek: m[2] } : null; };

(async () => {
try {
  await startGate();
  let r = await api("/api/discord/link", { token: TOKEN });
  ok(r.status === 200, "the bot links");
  ok(await until(async () => (await snap())?.state === "online"), "and comes online");
  let v = await voice();
  ok(v.auto === true && v.tx === true && v.notice === true && v.txOpen === "link" && v.keepDays === 30, "joining on its own and transcripts are on by default, links open to anyone who has them, kept 30 days", JSON.stringify(v));

  console.log("Not for a bot alone, nor the AFK channel");
  D.voiceState(MUSIC, LOUNGE);
  D.voiceState(BEN, AFK);
  await sleep(3500);
  ok(D.op4.length === 0, "a music bot alone in Lounge and someone idling in AFK don't bring Rosin in");

  console.log("Someone comes into voice");
  D.voiceState(ANN, VOICE);
  ok(await until(() => joinedTo() === VOICE), "Ann joins Voice and Rosin goes in by itself");
  ok(await until(async () => (await voice()).state === "in", 20000), "the voice handshake finishes", log.slice(-600));
  ok(await until(() => D.posted.some((p) => p.channel === VOICE && /writing down what's said/.test(p.content))), "it says in the voice channel's chat that it's writing things down");
  const notice = D.posted.find((p) => p.channel === VOICE && /writing down/.test(p.content));
  ok(notice && !/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(notice.content) && notice.allowed_mentions?.parse?.length === 0, "with no emojis and no pings", JSON.stringify(notice));
  v = await voice();
  ok(v.writing && v.writing.lines === 0, "the panel shows a transcript being written", JSON.stringify(v.writing));

  console.log("Talking");
  const asked0 = D.asked.length;
  await D.talk(ANN, 1500);
  ok(await until(() => D.asked.length > asked0, 15000), "Ann is heard and answered");
  ok(await until(() => D.spoke.length >= 1), "out loud");
  heard = "that boss fight was wild";
  await D.talk(ANN, 1200);
  ok(await until(async () => (await voice()).writing?.lines >= 3, 15000), "the transcript has Ann's two lines and Rosin's answer", JSON.stringify((await voice()).writing));
  D.voiceState(OWNER, VOICE);
  await sleep(300);
  heard = "Rosin, you can leave now";
  const spoke1 = D.spoke.length;
  await D.talk(OWNER, 1200, 3333);
  ok(await until(() => D.spoke.length > spoke1), "Sheamus sends it off and it says goodbye");
  ok(await until(() => joinedTo() === null, 15000), "and leaves");
  ok(await until(() => linkIn(VOICE).length === 1), "the transcript link goes in the voice channel's chat when it leaves", JSON.stringify(D.posted.slice(-2)));
  const post = linkIn(VOICE)[0];
  ok(post.allowed_mentions?.parse?.length === 0 && post.flags === 4, "without pinging anyone, and without a big preview card");
  ok(/works for 30 days/.test(post.content), "it says how long the link works", post.content);
  const L = parse(post.content);
  ok(!!L, "the link carries its id and code in the part after #, which never reaches a web server's logs", post.content);

  console.log("Opening the transcript");
  r = await open(L.id, L.peek);
  ok(r.status === 200 && r.cors === "https://tavernworks.dev", "its own code is enough to open it, from the tavernworks.dev page", JSON.stringify(r));
  const lines = r.j.lines || [];
  ok(lines.length === 6, "six lines: Ann, Rosin, Ann, Rosin, Sheamus, Rosin's goodbye", JSON.stringify(lines));
  ok(lines[0]?.name === "Ann" && lines[0].text === "Hey Rosin, how's it going?" && !lines[0].rosin, "Ann first, by name", JSON.stringify(lines[0]));
  ok(lines.some((l) => l.rosin && l.name === "Rosin" && l.text === "Doing great. The smoke's mellow tonight."), "Rosin's answer, marked as Rosin, without its face tag");
  ok(lines.every((l, i) => !i || l.at >= lines[i - 1].at), "in the order it was said");
  ok(r.j.server === "Tavern" && r.j.channel === "Voice" && r.j.live === false && r.j.end >= r.j.start, "with where and when", JSON.stringify({ ...r.j, lines: undefined }));
  ok(JSON.stringify(r.j.people) === JSON.stringify(["Ann", "Stoned Sheamus"]), "and who talked", JSON.stringify(r.j.people));
  ok(!JSON.stringify(r.j).includes(ANN.id) && !JSON.stringify(r.j).includes(VOICE), "no Discord ids in it");
  r = await open(L.id, L.peek.replace(/.$/, (c) => (c === "0" ? "1" : "0")));
  ok(r.status === 404, "a wrong code opens nothing");
  r = await open("0123456789abcdef", L.peek);
  ok(r.status === 404, "nor a made-up id");

  console.log("Sent away, it stays away until the channel empties");
  await sleep(3500);
  ok(joinedTo() === null, "Ann and Sheamus are still there, but Rosin doesn't come back by itself");
  D.voiceState(ANN, null); D.voiceState(OWNER, null);
  await sleep(1500);
  D.voiceState(BEN, VOICE);
  ok(await until(() => joinedTo() === VOICE, 8000), "once Voice emptied, the next person brings it back in");
  ok(await until(async () => (await voice()).state === "in", 20000), "in");
  D.voiceState(BEN, null);
  ok(await until(() => joinedTo() === null, 8000), "and it leaves a moment after the last person");
  await sleep(1500);
  ok(linkIn(VOICE).length === 1, "nobody said anything that time, so no link and no empty transcript");
  r = await api("/api/discord/transcripts", {});
  ok(r.status === 200 && r.j.list.length === 1 && r.j.list[0].id === L.id && r.j.list[0].lines === 6 && r.j.list[0].posted === true, "the list behind the key has just the one transcript", JSON.stringify(r.j.list));
  ok(r.j.list[0].link.endsWith("#" + L.id + "." + L.peek), "with its link");
  r = await fetch(G + "/api/discord/transcripts", { method: "POST", body: "{}" });
  ok(r.status === 401, "and the list needs the key");

  console.log("Sheamus's channel first");
  D.voiceState(BEN, LOUNGE); D.voiceState(ANN, LOUNGE); D.voiceState(OWNER, VOICE);
  ok(await until(() => joinedTo() !== null, 8000) && joinedTo() === VOICE, "two in Lounge, Sheamus alone in Voice: it goes to Sheamus", String(joinedTo()));
  ok(await until(async () => (await voice()).state === "in", 20000), "in");

  console.log("Picking the transcript back up after a restart");
  heard = "testing one two";
  await D.talk(OWNER, 1200, 3333);
  ok(await until(async () => (await voice()).writing?.lines >= 1, 15000), "a line in the new transcript");
  await sleep(2500);   // saved
  const before = (await api("/api/discord/transcripts", {})).j.list.find((x) => x.live);
  await stopGate();
  await startGate();
  ok(await until(async () => (await voice()).state === "in", 20000), "after a restart Rosin is back in Voice");
  heard = "and we're back";
  await D.talk(OWNER, 1200, 3333);
  ok(await until(async () => (await voice()).writing?.lines >= 3, 15000), "and keeps writing the same transcript", JSON.stringify((await voice()).writing));
  const after = (await api("/api/discord/transcripts", {})).j.list.find((x) => x.live);
  ok(before && after && before.id === after.id, "same transcript, not a new one", JSON.stringify([before, after]));
  ok(D.posted.filter((p) => /writing down/.test(p.content)).length === 3, "and no second notice for it", D.posted.filter((p) => /writing down/.test(p.content)).length);

  console.log("Only my devices");
  r = await api("/api/discord/voice", { txOpen: "key" });
  ok(r.status === 200 && r.j.voice.txOpen === "key", "the panel switches links to only Sheamus's devices");
  r = await open(L.id, L.peek);
  ok(r.status === 401 && r.j.locked, "now the code alone doesn't open it");
  r = await open(L.id, L.peek, "testkey");
  ok(r.status === 200 && r.j.lines.length === 6, "the code with the laptop key does");
  r = await api("/api/discord/voice", { leave: true });
  ok(r.status === 200 && r.j.voice.state === "off", "the panel's Leave takes it out");
  ok(await until(() => linkIn(VOICE).length === 2), "and the link goes up");
  ok(/Only Sheamus can open it/.test(linkIn(VOICE)[1].content), "saying only Sheamus can open it", linkIn(VOICE)[1].content);
  const L2 = parse(linkIn(VOICE)[1].content);
  ok(L2 && L2.id === after.id, "for the transcript that went on across the restart");
  r = await open(L2.id, L2.peek, "testkey");
  ok(r.status === 200 && r.j.lines[0]?.text === "testing one two" && r.j.lines.some((l) => l.text === "and we're back"), "it has both sides of the restart", JSON.stringify(r.j.lines));
  await api("/api/discord/voice", { txOpen: "link" });

  console.log("Deleting one");
  r = await api("/api/discord/transcripts", { drop: L.id });
  ok(r.status === 200 && !r.j.list.some((x) => x.id === L.id), "deleted from the list");
  r = await open(L.id, L.peek);
  ok(r.status === 404, "and its link opens nothing");
  ok(!readdirSync(join(state, "discord-transcripts")).includes(L.id + ".json"), "and its file is gone from the laptop");

  console.log("Switched off");
  D.voiceState(OWNER, null); D.voiceState(ANN, null); D.voiceState(BEN, null);
  await sleep(2000);
  r = await api("/api/discord/voice", { tx: false, auto: false });
  ok(r.status === 200 && r.j.voice.tx === false && r.j.voice.auto === false, "the panel turns both off");
  const op = D.op4.length;
  D.voiceState(ANN, VOICE);
  await sleep(3500);
  ok(D.op4.length === op, "with joining on its own off, people in voice don't bring it in");
  const posted = D.posted.length;
  r = await api("/api/discord/voice", { join: { guild: GUILD.id, channel: VOICE } });
  ok(r.status === 200 && r.j.voice.state === "in" && !r.j.voice.writing, "Join still works, without a transcript");
  heard = "nobody's writing this down";
  await D.talk(ANN, 1200);
  await sleep(1500);
  r = await api("/api/discord/voice", { leave: true });
  await sleep(1500);
  ok(D.posted.slice(posted).every((p) => !/writing down|transcript/.test(p.content)), "and with transcripts off, no notice and no link", JSON.stringify(D.posted.slice(posted)));
} catch (e) { fails++; console.log("FAIL threw", e.stack); }
console.log(`\n${n - fails}/${n} passed`);
if (fails) console.log("--- gate log ---\n" + log.slice(-4000));
gate?.kill(); D.stop();
process.exit(fails ? 1 : 0);
})();
