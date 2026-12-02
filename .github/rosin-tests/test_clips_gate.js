// Automatic stream clips on the laptop (local-ai/gate/server.mjs, "Auto clips"), against a stand-in Twitch, model and
// YouTube, with a fake yt-dlp and the real ffmpeg. The gate's clock runs 30 times fast, so minutes pass in seconds.
//  - a sudden burst of chat marks a moment; a tap close to it joins the same clip; Rosin's reactions are off by default
//  - the clip waits while Twitch hasn't saved that part of the stream, and is cut once it has
//  - each clip comes out tall (1080x1920) and wide, with a picture, a title and a caption with no emojis
//  - the files play and save with their own peek code only; "!clip" from a mod says "Clipped!" in chat
//  - edit, keep, To YouTube (onto the YouTube list as a draft, never uploaded), drop, settings off, and a restart
// Run: node test_clips_gate.js   (needs ffmpeg and ffprobe)
const http = require("http");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18960, MP = 18961, KEY = "testkey1234567890";
const G = `http://127.0.0.1:${PORT}`, M = `http://127.0.0.1:${MP}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 700))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(300); } return null; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clips-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
const SHORT = path.join(dir, "short-vod"), YLOG = path.join(dir, "ytdlp.log");
fs.writeFileSync(path.join(dir, "fastclock.mjs"), "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
fs.writeFileSync(path.join(dir, "google.json"), JSON.stringify({ client_id: "cid", client_secret: "sec", refresh_token: "rt", email: "me@example.com",
  scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl" }));
const LINKS = { twitch: { clientId: "tcid", access: "tacc", refresh: "tref", exp: Date.now() + 1e12, userId: "555", login: "rosinhost" } };
fs.writeFileSync(path.join(state, "links.json"), JSON.stringify(LINKS));
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));

// ---- the stand-in Twitch, model and Google ----
const mock = { vodSecs: 60, said: [], chats: 0 };
const iso = (ms) => new Date(ms).toISOString();
const VOD_START = Date.now() - 2 * 3600000;
const srv = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const u = new URL(req.url, "http://x"), p = u.pathname;
  const send = (code, j, h = {}) => { res.writeHead(code, { "content-type": "application/json", ...h }); res.end(JSON.stringify(j)); };
  if (p === "/token") return send(200, { access_token: "ya29.fake", expires_in: 3600 });
  if (p === "/tid/token") return send(200, { access_token: "tacc2", refresh_token: "tref", expires_in: 3600 });
  if (p === "/api/chat") {
    mock.chats++;
    return send(200, { message: { content: '```json\n{"title": "The Orb Saw It All", "caption": "Chat lost it here, and so did the tavern. 🔥🎉"}\n```' } });
  }
  if (p === "/api/tags") return send(200, { models: [{ name: "fake" }] });
  if (p === "/helix/users") return send(200, { data: [{ id: "999", login: "stonedsheamus" }] });
  if (p === "/helix/videos") {
    // The stream's saved copy grows as the stream goes: the test sets how long it is, in the gate's own (fast) time.
    const h = Math.floor(mock.vodSecs / 3600), m = Math.floor(mock.vodSecs / 60) % 60, s = mock.vodSecs % 60;
    return send(200, { data: [{ id: "777", title: "Sudoku and pokey mon night", created_at: iso(mock.vodAt || VOD_START), duration: `${h}h${m}m${s}s`, url: "https://www.twitch.tv/videos/777" }] });
  }
  if (p === "/helix/streams" && mock.offline != null) return send(200, { data: mock.offline ? [] : [{ id: "1", user_login: "stonedsheamus", type: "live" }] });
  if (p === "/helix/chat/messages") { mock.said.push(JSON.parse(body)); return send(200, { data: [{ message_id: "x", is_sent: true }] }); }
  if (p.startsWith("/yt/channels")) return send(200, { items: [{ id: "UCtest", snippet: { title: "Stoned Sheamus" }, statistics: { subscriberCount: "1" }, contentDetails: { relatedPlaylists: { uploads: "UU" } } }] });
  send(404, { error: { message: "mock: no route " + p } });
});

let gate, glog = "";
function startGate() {
  gate = spawn(process.execPath, ["--import", path.join(dir, "fastclock.mjs"), path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: "30",
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    OLLAMA_URL: M, SELF_UPDATE_MODEL: "fake", GATE_TWITCH_ID_URL: M + "/tid", GATE_TWITCH_HELIX_URL: M + "/helix", GATE_YTDLP: path.join(__dirname, "fake_ytdlp.sh"),
    GOOGLE_FILE: path.join(dir, "google.json"), GATE_GOOGLE_TOKEN_URL: M + "/token", GATE_YOUTUBE_API: M + "/yt", GATE_YOUTUBE_UPLOAD: M + "/up",
    GATE_CLIPS_TICK_MS: "300", YTDLP_LOG: YLOG, SHORT_FLAG: SHORT }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
}
const H = { "x-gate-key": KEY, "content-type": "application/json", origin: "https://tavernworks.dev" };
const api = async (k, b = {}) => { const r = await fetch(`${G}/api/clips/${k}`, { method: "POST", headers: H, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const list = async () => (await api("list")).j;
const find = async (id) => (await list()).items?.find((x) => x.id === id);
const probe = (f) => execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f]).toString().trim();
const gateNow = async () => { const r = await fetch(G + "/health"); return Date.parse(r.headers.get("date")) || Date.now(); };

(async () => {
  await new Promise((r) => srv.listen(MP, "127.0.0.1", r));
  startGate();
  await until(async () => { try { return (await fetch(G + "/health")).ok; } catch { return false; } }, 15000);
  try {
    const h = await (await fetch(G + "/health")).json();
    ok(h.clips === true, "the laptop says it can clip", h);
    let r = await fetch(`${G}/api/clips/list`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    ok(r.status === 401, "the clip list needs the laptop key", r.status);
    let L = await list();
    ok(L.settings?.on === true && L.settings.busy && L.settings.command && L.settings.events && L.settings.rosin === false && L.settings.before === 30 && L.settings.after === 15,
      "auto clipping is on by default, Rosin's reactions off, 30 s before and 15 s after", L.settings);
    ok(L.tools?.ffmpeg && L.tools?.ytdlp && L.twitch?.linked && L.twitch.channel === "stonedsheamus", "the laptop has ffmpeg, yt-dlp and Twitch", { tools: L.tools, twitch: L.twitch });
    r = await api("settings", { before: 15, after: 10, keepDays: 99 });
    ok(r.j.settings?.before === 15 && r.j.settings.after === 10 && r.j.settings.keepDays === 14, "length changes; a made-up keep time is ignored", r.j);

    // The stream's saved copy is too short at first: Twitch hasn't caught up.
    fs.writeFileSync(SHORT, "1");
    mock.vodSecs = 60;
    // A burst of chat: steady for about five minutes, then a spike.
    const here = (seen) => fetch(G + "/api/twitch/here", { method: "POST", headers: H, body: JSON.stringify({ id: "pc1", label: "PC", kind: "browser", want: true, status: { channel: "stonedsheamus", state: "watching", seen } }) });
    let seen = 0;
    for (let i = 0; i < 40; i++) { seen += 1; await here(seen); await wait(300); }
    for (let i = 0; i < 6; i++) { seen += 15; await here(seen); await wait(300); }
    L = await list();
    const A = L.items.find((x) => /chat got busy/.test(x.reasons.join()));
    ok(A && A.state === "waiting" && A.secs === 25, "a burst of chat marked a 25 s clip, waiting for Twitch", L.items);
    r = await api("mark", { reason: "rosin", note: "Rosin burst out laughing" });
    ok(r.j.ok === false && r.j.why === "off", "Rosin's reactions don't clip while that's off", r.j);
    r = await api("mark", { reason: "tap", by: "Sheamus", at: A ? A.at + 5000 : 0 });
    ok(r.j.ok && r.j.merged && r.j.item?.id === A?.id && r.j.item.reasons.length === 2 && r.j.item.secs > 25, "a tap close to it joins the same clip and makes it longer", r.j);
    // Rosin waits, then tries; the saved copy is still short, so it waits again.
    await until(async () => fs.existsSync(YLOG), 60000);
    const a1 = await until(async () => { const x = await find(A?.id); return x && x.state === "waiting" && /Twitch/.test(x.step) ? x : null; }, 30000);
    ok(a1, "while Twitch hasn't saved it all, the clip goes back to waiting", await find(A?.id));
    ok(/videos\/777 \*\d+-\d+/.test(fs.existsSync(YLOG) ? fs.readFileSync(YLOG, "utf8") : ""), "it asked yt-dlp for just that part of the saved stream", fs.existsSync(YLOG) && fs.readFileSync(YLOG, "utf8"));
    // Twitch catches up.
    fs.unlinkSync(SHORT);
    mock.vodSecs = 6 * 3600 + Math.round((await gateNow() - VOD_START) / 1000);
    const done = await until(async () => { const x = await find(A?.id); return x && x.state !== "waiting" && x.state !== "making" ? x : null; }, 240000);
    ok(done?.state === "ready", "the clip was cut once Twitch had it", done || glog.slice(-1500));
    ok(done?.files?.tall && done.files.wide && done.files.thumb && done.peek, "tall, wide and a picture", done?.files);
    ok(done?.title === "The Orb Saw It All" && /Chat lost it here/.test(done.caption) && /twitch\.tv\/stonedsheamus/.test(done.caption) && !/\p{Extended_Pictographic}/u.test(done.caption),
      "Rosin's title, a caption with the Twitch link and no emojis", done && { title: done.title, caption: done.caption });
    ok(/Sudoku and pokey mon night/.test(done?.source || ""), "it says which stream it's from", done?.source);
    const tall = path.join(state, "clips", `${A?.id}-tall.mp4`), wide = path.join(state, "clips", `${A?.id}-wide.mp4`);
    ok(fs.existsSync(tall) && probe(tall) === "1080,1920", "the tall clip is 1080x1920", fs.existsSync(tall) && probe(tall));
    ok(fs.existsSync(wide) && probe(wide) === "640,360", "the wide clip keeps the stream's own shape", fs.existsSync(wide) && probe(wide));

    // Playing and saving it.
    r = await fetch(`${G}/api/clips/file?id=${A.id}&shape=tall&peek=${done.peek}`, { headers: { range: "bytes=0-99", origin: "https://tavernworks.dev" } });
    ok(r.status === 206 && (await r.arrayBuffer()).byteLength === 100 && r.headers.get("access-control-allow-origin") === "https://tavernworks.dev", "it plays from the page with its peek code", r.status);
    r = await fetch(`${G}/api/clips/file?id=${A.id}&shape=wide&peek=${done.peek}&dl=1`);
    ok(r.status === 200 && /attachment; filename="rosin-clip-\d{4}-\d\d-\d\d-[\w-]+-wide\.mp4"/.test(r.headers.get("content-disposition") || ""), "Save gets a file named for the day", r.headers.get("content-disposition"));
    await r.arrayBuffer();
    r = await fetch(`${G}/api/clips/file?id=${A.id}&shape=thumb&peek=${done.peek}`);
    ok(r.status === 200 && r.headers.get("content-type") === "image/jpeg", "the picture shows", r.status);
    await r.arrayBuffer();
    r = await fetch(`${G}/api/clips/file?id=${A.id}&shape=tall&peek=${"0".repeat(24)}`);
    ok(r.status === 404, "a wrong peek code gets nothing", r.status);

    // !clip from a mod: a new clip, and "Clipped!" in chat.
    await wait(2500);   // more than a minute of the gate's time since the last automatic clip
    r = await api("mark", { reason: "command", by: "ModMan", note: "" });
    ok(r.j.ok && !r.j.merged && /!clip by ModMan/.test(r.j.item?.reasons?.[0] || ""), "!clip from a mod marks a clip", r.j);
    const B = r.j.item;
    await until(async () => mock.said.length > 0, 5000);
    ok(mock.said.length === 1 && /^Clipped!/.test(mock.said[0].message) && mock.said[0].sender_id === "555", "Rosin says Clipped! in chat as its own account", mock.said);
    r = await api("mark", { reason: "command", by: "ModMan" });
    ok(r.j.merged, "a second !clip right away joins the first", r.j);
    r = await api("mark", { reason: "event", note: "Raid from Bard with 20" });
    ok(r.j.ok && r.j.merged && r.j.item.reasons.includes("Raid from Bard with 20"), "a raid right then joins it too", r.j);
    ok(mock.said.length === 1, "and isn't said twice", mock.said);

    // Edit, keep, To YouTube, drop.
    r = await api("edit", { id: A.id, title: "Best <moment> 🔥 ever", caption: "New words" });
    ok(r.j.item?.title === "Best moment  ever".replace("  ", " ") || r.j.item?.title === "Best moment ever", "editing the title drops emojis and < >", r.j.item?.title);
    r = await api("keep", { id: A.id, keep: true });
    ok(r.j.item?.kept === true, "keep", r.j);
    r = await api("youtube", { id: A.id, shape: "tall" });
    ok(r.s === 200 && r.j.youtube?.state === "draft" && r.j.youtube.vertical && r.j.youtube.hasFile && /#Shorts/.test(r.j.youtube.description), "To YouTube puts the tall cut on the YouTube list as a draft", r.j);
    const q = await (await fetch(G + "/api/youtube/queue", { method: "POST", headers: H, body: "{}" })).json();
    ok(q.items?.some((x) => x.id === r.j.youtube?.id && x.state === "draft" && !x.videoId), "it waits there; nothing went to YouTube", q.items);
    r = await api("youtube", { id: A.id, shape: "tall" });
    ok(r.s === 409, "the same cut can't go on the list twice", r.j);
    r = await api("drop", { id: B.id });
    ok(r.j.ok && !(await find(B.id)), "drop takes it off", r.j);

    // Settings off: chat bursts don't clip, his own tap still does.
    r = await api("settings", { on: false });
    ok(r.j.settings?.on === false, "auto clipping off", r.j);
    r = await api("mark", { reason: "event", note: "Raid from Bard with 20" });
    ok(r.j.ok === false && r.j.why === "off", "a raid doesn't clip while it's off", r.j);
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok, "his own Clip that still works", r.j);
    const C = r.j.item;
    r = await api("mark", { reason: "nonsense" });
    ok(r.j.ok, "an unknown reason counts as a tap", r.j);

    // Not streaming: Twitch says offline, so a clip says so at once instead of waiting hours for nothing.
    mock.offline = true; await wait(2300);
    const nBefore = (await list()).items.length;
    r = await api("mark", { reason: "tap", by: "Sheamus", note: "Fortnite, Ctrl+Alt+K" });
    ok(r.j.ok === false && r.j.why === "offline" && /not live on Twitch/.test(r.j.error || ""), "off stream, a clip says he isn't live", r.j);
    ok((await list()).items.length === nBefore, "and nothing waits on the list", nBefore);
    mock.offline = false; await wait(2300);
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok, "live again, clips work", r.j);
    mock.offline = null;

    // A restart keeps the clips; one being cut goes back to waiting.
    const before = (await list()).items.length;
    gate.kill(); await wait(600); startGate();
    await until(async () => { try { return (await fetch(G + "/health")).ok; } catch { return false; } }, 15000);
    L = await list();
    ok(L.items.length === before && L.items.find((x) => x.id === A.id)?.kept && L.settings.on === false && L.settings.before === 15, "clips and settings last a restart", { n: L.items.length, before, s: L.settings });
    ok(fs.existsSync(tall), "the kept clip's file is still there", tall);
    ok(C && L.items.some((x) => x.id === C.id), "the tapped one is still there", L.items.map((x) => x.id));
  } catch (e) { fail++; console.log("FAIL threw", e.stack); }
  if (fail) console.log(glog.slice(-3000));
  try { gate.kill(); } catch {}
  srv.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
