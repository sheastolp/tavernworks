// Rosin's Discord bot, in the gate (local-ai/gate/server.mjs, "Discord"), against a stand-in Discord, AI Pool and
// Grand Orrery (fake_discord.js): linking the token, who Rosin answers and how, the hangout channels, DMs, staying
// connected (resume, and Message Content Intent turned off in the portal), switching off and unlinking.
// Run: node test_discord_gate.js   (it starts its own gate on 127.0.0.1:18920; nothing leaves this machine)
const { spawn } = require("child_process");
const { mkdtempSync, readFileSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");
const F = require("./fake_discord.js");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
const { TOKEN, BOT, OWNER } = F;
const ANN = { id: "100000000000000002", username: "ann", global_name: "Ann" };
const BEN = { id: "100000000000000003", username: "ben", global_name: "Ben" };
const GEN = "600000000000000001", CORNER = "600000000000000002", DMCH = "700000000000000001";
let fails = 0, n = 0;
const ok = (c, msg) => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
let answer = "[laugh] Hey Ann, I'm floating fine. @everyone look at this <@123456789012345678>";
const D = F.start({ restPort: 18921, gwPort: 18922, poolPort: 18923, orreryPort: 18924, answer: () => answer });
const posted = D.posted, typing = D.typing, asked = D.asked;
const gw = { get idents() { return D.idents; }, get resumes() { return D.resumes; }, get sock() { return D.sock; }, set closeNext(v) { D.closeNext = v; } };
const say = (...a) => D.say(...a);
Object.defineProperty(globalThis, "mid", { get: () => D.mid });

(async () => {
// ---- the gate ----
const state = mkdtempSync(join(tmpdir(), "gate-"));
const gate = spawn(process.execPath, [GATE], { env: { ...process.env, GATE_PORT: "18920", GATE_KEY: "testkey", STATE_DIRECTORY: state, GATE_POOL_URL: "http://127.0.0.1:18923",
  OLLAMA_URL: "http://127.0.0.1:18929", GATE_DISCORD_API: "http://127.0.0.1:18921/api/v10", GATE_ORRERY_URL: "http://127.0.0.1:18924" }, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c));
const G = "http://127.0.0.1:18920";
const api = (path, body) => fetch(G + path, { method: body ? "POST" : "GET", headers: { "x-gate-key": "testkey", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
const snap = async () => (await api("/api/sync")).j;
async function until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; }

try {
  await sleep(800);
  console.log("Linking");
  let r = await api("/api/discord/link", { token: "nope" });
  ok(r.status === 400, "a token that isn't one is turned away");
  r = await api("/api/discord/link", { token: ["MTIzNDU2Nzg5MDEyMzQ1Njc5", "GabcDE", "abcdefghijklmnopqrstuvwxyz0123"].join(".") });
  ok(r.status === 400 && /turned that token down/.test(r.j.error), "a wrong token: Discord's no is passed on plainly");
  r = await api("/api/discord/link", { token: TOKEN });
  ok(r.status === 200 && r.j.bot?.name === "Rosin" && r.j.owner === "Stoned Sheamus", "the right token links, and the owner is found");
  ok(/client_id=900000000000000001&scope=bot&permissions=\d+/.test(r.j.invite || ""), "an invite link comes back");
  ok(await until(async () => (await snap()).discord?.state === "online"), "the gate connects and says online");
  let s = await snap();
  ok(s.discord.servers.length === 1 && s.discord.servers[0].channels.map((c) => c.name).join() === "general,rosins-corner", "the server and its text channels show (not voice)");
  ok(!JSON.stringify(s).includes(TOKEN) && !JSON.stringify(s).includes("abcdefghijklmnopqrstuvwxyz0123"), "the token is never in what devices see");
  ok(gw.idents[0].intents === ((1 << 0) | (1 << 7) | (1 << 9) | (1 << 12) | (1 << 15)), "it asks for guilds, voice states, messages, DMs and message content");
  const links = JSON.parse(readFileSync(join(state, "links.json"), "utf8"));
  ok(links.discord?.token === TOKEN, "the token is kept in the gate's state folder");

  console.log("Hearing");
  say(ANN, "anyone seen the new patch?");
  await sleep(3500);
  ok(posted.length === 0, "a line in an ordinary channel that isn't for Rosin gets no answer");
  say(ANN, "<@900000000000000001> how are you?", { mentions: [BOT] });
  ok(await until(() => posted.length === 1), "an @mention gets an answer");
  let p = posted[0], q = asked[asked.length - 1];
  ok(p.channel === GEN && p.message_reference?.message_id === String(mid), "it answers as a reply to that message");
  ok(JSON.stringify(p.allowed_mentions) === JSON.stringify({ parse: [], replied_user: false }), "the answer pings nobody");
  ok(!/\[laugh\]/.test(p.content) && !/<@\d+>/.test(p.content) && /@​everyone/.test(p.content), "face tag gone, no raw mentions, @everyone defused: " + JSON.stringify(p.content));
  ok(/the Wellhouse's hearth-orb/.test(q.messages[0].content) && /terrible plant puns/.test(q.messages[0].content), "the personality comes from the Orrery");
  ok(/StonedSheamus, an Affiliate/.test(q.messages[0].content), "on Discord too, Rosin knows the channel is a Twitch Affiliate");
  ok(/Discord, #general in Tavern; earlier here: Ann: anyone seen the new patch\?/.test(q.messages.at(-1).content), "the note says where, and what was said before: " + q.messages.at(-1).content.split("\n")[0]);
  ok(/Ann: @Rosin how are you\?$/.test(q.messages.at(-1).content), "the mention reads as @Rosin");
  ok(typing.includes(GEN), "it shows as typing while it thinks");
  ok(await until(async () => (await snap()).discord.recent.length === 1), "the exchange shows on his devices");
  s = await snap();
  ok(s.discord.recent[0].face === "laugh" && s.discord.recent[0].who === "Ann", "with Rosin's face and who it answered");

  answer = "[happy] Sure thing.";
  say(BEN, "rosin, you awake?");
  ok(await until(() => posted.length === 2), "\"rosin, …\" counts as talking to Rosin");
  say(ANN, "nice", { ref: { id: "x", author: BOT } });
  ok(await until(() => posted.length === 3), "a reply to Rosin's message gets an answer");
  q = asked.at(-1);
  ok(q.messages.length >= 5 && q.messages[1].role === "user" && q.messages[2].role === "assistant", "it remembers the conversation in that channel");

  console.log("The hangout channel");
  say(ANN, "what's everyone playing", { channel: CORNER });
  await sleep(3500);
  ok(posted.length === 3, "before it's a hangout, plain lines there get nothing");
  r = await api("/api/discord/settings", { home: [CORNER] });
  ok(r.status === 200, "a channel is marked as Rosin's hangout");
  say(ANN, "what's everyone playing", { channel: CORNER });
  say(BEN, "baldur's gate again", { channel: CORNER });
  say(OWNER, "rosin what do you think", { channel: CORNER });
  ok(await until(() => posted.length === 4), "lines in the hangout get an answer");
  await sleep(3000);
  ok(posted.length === 4, "three people at once get one reply");
  q = asked.at(-1).messages.at(-1).content;
  ok(/Ann: what's everyone playing\nBen: baldur's gate again\nStoned Sheamus \(Sheamus\): rosin what do you think/.test(q), "all three lines go together, and Sheamus is marked as himself");
  say(ANN, "!roll d20", { channel: CORNER });
  await sleep(3500);
  ok(posted.length === 4, "another bot's command is left alone");
  say({ ...BEN, bot: true }, "GuildScribe rolled 14", { channel: CORNER });
  await sleep(3500);
  ok(posted.length === 4, "other bots are never answered");

  console.log("DMs");
  say(ANN, "psst", { channel: DMCH, guild: false });
  ok(await until(() => posted.length === 5) && posted[4].channel === DMCH, "a DM gets an answer");
  ok(/Discord, a DM\)\)/.test(asked.at(-1).messages.at(-1).content), "and Rosin knows it's a DM");
  await api("/api/discord/settings", { dms: "owner" });
  say(ANN, "psst again", { channel: DMCH, guild: false });
  await sleep(3500);
  ok(posted.length === 5, "DMs set to only Sheamus: someone else's DM gets nothing");
  say(OWNER, "hey", { channel: DMCH, guild: false });
  ok(await until(() => posted.length === 6), "and Sheamus's DM still does");
  await api("/api/discord/settings", { dms: "all" });

  console.log("Viewers Rosin leaves alone");
  r = await api("/api/sync", { set: { "chat.quiet": ["ben"] }, from: "test" });
  ok(r.status === 200 && r.j.changed === 1, "the leave-alone list syncs through the laptop");
  say(BEN, "rosin, you there?", { channel: CORNER });
  await sleep(3500);
  ok(posted.length === 6, "someone on the list isn't answered in Discord, even naming Rosin");
  say(BEN, "psst", { channel: DMCH, guild: false });
  await sleep(3500);
  ok(posted.length === 6, "nor in a DM");
  say(ANN, "rosin, who's around?", { channel: CORNER });
  ok(await until(() => posted.length === 7), "everyone else still is");
  ok(!/you there\?|psst"/.test(JSON.stringify(asked.at(-1).messages)), "and what they said isn't kept for Rosin to bring up");
  await api("/api/sync", { set: { "chat.quiet": [] }, from: "test" });
  say(BEN, "rosin, back again", { channel: CORNER });
  ok(await until(() => posted.length === 8), "off the list, they're answered again");

  console.log("Staying connected");
  const before = gw.idents.length;
  gw.sock.send({ op: 7, d: null });
  ok(await until(() => gw.resumes === 1), "asked to reconnect, it resumes the same session");
  ok(gw.idents.length === before, "without starting a new one");
  ok(await until(async () => (await snap()).discord.state === "online"), "and is online again");
  // Message content not turned on in the portal: Discord closes with 4014. Rosin connects without it and says so.
  gw.closeNext = 4014;
  // A fresh identify: drop the session the gentle way (invalid session, not resumable).
  gw.sock.send({ op: 9, d: false });
  ok(await until(() => gw.idents.length >= before + 2, 10000), "turned down for message content, it tries again without it");
  ok(gw.idents.at(-1).intents === ((1 << 0) | (1 << 7) | (1 << 9) | (1 << 12)), "this time without the message content intent");
  ok(await until(async () => { const d = (await snap()).discord; return d.state === "online" && d.content === false; }, 8000), "online, and devices hear message content is off");

  console.log("Off and unlinking");
  await api("/api/discord/settings", { on: false });
  ok(await until(async () => (await snap()).discord.state === "off"), "switching it off disconnects");
  await api("/api/discord/settings", { on: true });
  ok(await until(async () => (await snap()).discord.state === "online"), "switching it on connects again");
  r = await api("/api/discord/unlink", {});
  ok(r.status === 200 && (await snap()).discord.linked === false, "unlinking forgets the bot");
  ok(!JSON.parse(readFileSync(join(state, "links.json"), "utf8")).discord, "and the token is gone from the laptop");
  r = await fetch(G + "/api/discord/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
  ok(r.status === 401, "nobody without the laptop key can link a bot");
} catch (e) { fails++; console.log("  FAIL threw: " + e.stack); }
finally {
  console.log(`\n${n - fails}/${n} passed`);
  if (fails) console.log("--- gate log ---\n" + log);
  gate.kill(); D.stop(); process.exit(fails ? 1 : 0);
}
})();
