// Rosin in a Discord voice channel, in the gate (local-ai/gate/server.mjs, "Discord voice"), against a stand-in Discord
// with a real voice handshake: the voice gateway over wss, UDP IP discovery, and audio as Opus in encrypted RTP
// (fake_discord.js). Covers joining ("Rosin, join voice" and the panel), hearing someone and answering out loud,
// "only when called Rosin", "Rosin, leave", leaving when alone, coming back after a restart, and the panel's word when
// the voice packages aren't installed. Needs local-ai/gate/discord-voice/node_modules (npm ci there) and openssl.
// Run: node test_discord_voice.js   (its own gate on 127.0.0.1:18940; nothing leaves this machine)
const { spawn, execFileSync } = require("child_process");
const { mkdtempSync, writeFileSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");
const F = require("./fake_discord.js");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
const { TOKEN, OWNER, ANN, GUILD } = F;
const GEN = "600000000000000001", VOICE = "600000000000000003";
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg, x); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; }

// A certificate for the stand-in voice server (Discord's voice gateway is wss).
const tmp = mkdtempSync(join(tmpdir(), "dcvoice-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
  "-keyout", join(tmp, "key.pem"), "-out", join(tmp, "cert.pem")], { stdio: "ignore" });
const tls = { key: require("fs").readFileSync(join(tmp, "key.pem")), cert: require("fs").readFileSync(join(tmp, "cert.pem")) };

let heard = "Hey Rosin, how's it going?";
const D = F.start({ restPort: 18941, gwPort: 18942, poolPort: 18943, orreryPort: 18944, voicePort: 18945, udpPort: 18946, tls,
  heard: () => heard, answer: () => "[happy] Doing great, Ann. The smoke's mellow tonight." });
const V = D.voice;

const G = "http://127.0.0.1:18940";
let gate = null, log = "";
const state = mkdtempSync(join(tmpdir(), "gate-"));
function startGate(env = {}) {
  gate = spawn(process.execPath, [GATE], { env: { ...process.env, GATE_PORT: "18940", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18943",
    OLLAMA_URL: "http://127.0.0.1:18949", WHISPER_URL: "http://127.0.0.1:18943", TTS_URL: "http://127.0.0.1:18943", GATE_DISCORD_API: "http://127.0.0.1:18941/api/v10",
    GATE_ORRERY_URL: "http://127.0.0.1:18944", NODE_EXTRA_CA_CERTS: join(tmp, "cert.pem"), GATE_VOICE_ALONE_MS: "4000", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c));
  return until(() => fetch(G + "/health").then((r) => r.ok, () => false));
}
const stopGate = () => new Promise((done) => { gate.once("exit", done); gate.kill(); });
const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
const snap = async () => (await api("/api/sync")).j.discord;
const voice = async () => (await snap()).voice || {};

(async () => {
try {
  await startGate();
  let r = await api("/api/discord/link", { token: TOKEN });
  ok(r.status === 200, "the bot links");
  ok(await until(async () => (await snap()).state === "online"), "and comes online");
  let s = await snap();
  ok(s.voice?.ready === true && s.voice.state === "off", "voice is ready, and Rosin isn't in a voice channel yet", JSON.stringify(s.voice));
  ok(JSON.stringify(s.servers[0].voice) === JSON.stringify([{ id: VOICE, name: "Voice" }]), "the server's voice channel shows, apart from the text channels");
  ok(!s.servers[0].channels.some((c) => c.id === VOICE), "and isn't offered as a hangout text channel");

  console.log("\"Rosin, join voice\" in text");
  D.say(ANN, "rosin join voice");
  await sleep(3500);
  ok(D.op4.length === 0, "someone other than Sheamus can't pull Rosin into voice");
  D.say(OWNER, "Rosin, join voice");
  ok(await until(() => D.posted.some((p) => /voice channel first/.test(p.content))), "Sheamus not in voice yet: Rosin says to hop in first");
  ok(D.op4.length === 0, "and doesn't join anything");
  D.voiceState(OWNER, VOICE); D.voiceState(ANN, VOICE);
  await sleep(200);
  D.say(OWNER, "rosin, come join the call");
  ok(await until(() => D.op4.some((o) => o.channel_id === VOICE)), "Sheamus in voice: Rosin asks Discord to join his channel");
  ok(D.op4.at(-1)?.guild_id === GUILD.id && D.op4.at(-1)?.self_deaf === false && D.op4.at(-1)?.self_mute === false, "not deafened or muted, so it can hear and talk");
  ok(await until(async () => (await voice()).state === "in", 20000), "the voice handshake finishes and Rosin is in", log.slice(-800));
  ok(V.idents[0]?.server_id === GUILD.id && V.idents[0]?.token === "vtoken1" && V.idents[0]?.session_id === "vsess1", "it identifies to the voice server with what Discord gave it");
  ok(V.select?.data?.mode === "aead_aes256_gcm_rtpsize" && V.select.data.address === "127.0.0.1", "it finds its address and picks the encryption Discord wants");
  ok(await until(() => D.posted.some((p) => p.content === "On my way in.")), "and says so in text");
  s = await snap();
  ok(s.voice.where === "Voice in Tavern" && s.voice.people === 2, "the panel shows where it is and that 2 people are there", JSON.stringify(s.voice));

  console.log("Hearing Ann and answering out loud");
  const asked0 = D.asked.length;
  await D.talk(ANN, 1500);
  ok(await until(() => D.wavs.length >= 1), "what Ann said goes to the Whisper server");
  ok(await until(() => D.asked.length > asked0, 15000), "the model is asked");
  const q = D.asked.at(-1)?.messages || [];
  const last = q.at(-1)?.content || "";
  ok(/Discord voice chat, Voice in Tavern, 2 people here/.test(last) && /\nAnn: Hey Rosin, how's it going\?$/.test(last), "with where it is and who said what", last);
  ok(/talking out loud/.test(q[0]?.content || "") && !/read, not spoken/.test(q[0]?.content || ""), "and told it's talking out loud");
  ok(await until(() => D.spoke.length >= 1), "the answer goes to the voice server");
  ok(D.spoke[0]?.input === "Doing great, Ann. The smoke's mellow tonight." && D.spoke[0]?.response_format === "wav", "without the face tag", JSON.stringify(D.spoke[0]));
  ok(await until(() => V.loud >= 40, 15000), "and Rosin's voice reaches the channel as real, encrypted audio", `frames ${V.frames}, loud ${V.loud}, bad ${V.bad || 0}`);
  ok(await until(async () => (await snap()).recent.some((x) => x.voice && x.where === "voice, Voice in Tavern" && /Ann: Hey Rosin/.test(x.text))), "it shows under Lately in Discord");

  console.log("Only when called Rosin");
  r = await api("/api/discord/voice", { mode: "named" });
  ok(r.status === 200 && r.j.voice.mode === "named", "the panel switches voice to only when called Rosin");
  heard = "what a game that was tonight";
  const asked1 = D.asked.length, wav1 = D.wavs.length;
  await D.talk(ANN, 1200);
  ok(await until(() => D.wavs.length > wav1), "it still hears");
  await sleep(2500);
  ok(D.asked.length === asked1, "but doesn't answer a line that isn't to it");
  heard = "Rosin what do you think";
  await D.talk(ANN, 1200);
  ok(await until(() => D.asked.length > asked1, 15000), "and answers once it's called");
  ok(/earlier here: Ann: what a game that was tonight/.test(D.asked.at(-1).messages.at(-1).content), "with the line it overheard as context");
  await until(() => D.spoke.length >= 2, 10000);
  await api("/api/discord/voice", { mode: "all" });
  heard = "thank you.";
  const asked2 = D.asked.length;
  await D.talk(ANN, 800);
  await sleep(2000);
  ok(D.asked.length === asked2, "Whisper's made-up \"thank you\" on a quiet bit gets no answer");

  console.log("\"Rosin, leave\"");
  heard = "Rosin, you can leave now";
  const spoke3 = D.spoke.length;
  await D.talk(OWNER, 1200);
  ok(await until(() => D.spoke.length > spoke3), "Rosin says goodbye out loud");
  ok(/heading out/.test(D.spoke.at(-1).input), "a short goodbye");
  ok(await until(() => D.op4.at(-1)?.channel_id === null, 15000), "and leaves the channel");
  ok(await until(async () => (await voice()).state === "off"), "the panel shows it out of voice");

  console.log("The panel, and leaving when alone");
  r = await api("/api/discord/voice", { join: { guild: GUILD.id, channel: GEN } });
  ok(r.status === 404, "a text channel isn't a voice channel");
  r = await api("/api/discord/voice", { join: { guild: GUILD.id, channel: VOICE } });
  ok(r.status === 200 && r.j.voice.state === "in", "the panel's Join puts Rosin in voice", JSON.stringify(r.j));
  D.voiceState(OWNER, null); D.voiceState(ANN, null);
  ok(await until(async () => (await voice()).state === "off", 12000), "with everyone gone, it leaves by itself");
  ok(D.op4.at(-1)?.channel_id === null, "and tells Discord");

  console.log("Coming back after a restart");
  D.voiceState(OWNER, VOICE);
  r = await api("/api/discord/voice", { join: { guild: GUILD.id, channel: VOICE } });
  ok(r.status === 200, "in voice again");
  const sessions = V.sessions;
  await stopGate();
  await startGate();
  ok(await until(async () => (await snap())?.voice?.state === "in", 20000), "after the laptop's gate restarts, Rosin is back in the voice channel");
  ok(V.sessions > sessions, "with a fresh voice connection");
  r = await api("/api/discord/voice", { leave: true });
  ok(r.status === 200 && r.j.voice.state === "off", "the panel's Leave takes it out");
  await stopGate();
  await startGate();
  await until(async () => (await snap())?.state === "online");
  await sleep(2500);
  ok((await voice()).state === "off", "and after Leave, a restart doesn't put it back");

  console.log("Without the voice packages");
  await stopGate();
  await startGate({ GATE_VOICE_DIR: join(tmp, "nothing-here") });
  await until(async () => (await snap())?.state === "online");
  s = await snap();
  ok(s.voice.ready === false && /one-time install/.test(s.voice.why), "the panel says voice needs its install", JSON.stringify(s.voice));
  r = await api("/api/discord/voice", { join: { guild: GUILD.id, channel: VOICE } });
  ok(r.status === 503 && /one-time install/.test(r.j.error), "and Join says the same");
  const p0 = D.posted.length;
  D.say(ANN, "hey <@900000000000000001> you there?", { mentions: [F.BOT] });
  ok(await until(() => D.posted.length > p0), "text chat works without them");
} catch (e) { fails++; console.log("FAIL threw", e.stack); }
console.log(`\n${n - fails}/${n} passed`);
if (fails) console.log("--- gate log ---\n" + log.slice(-4000));
gate?.kill(); D.stop();
process.exit(fails ? 1 : 0);
})();
