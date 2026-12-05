// Off-stream clips on the laptop (local-ai/gate/server.mjs, "Auto clips" → "off stream"), against a stand-in Twitch and
// model, with the real ffmpeg. The Windows app's recording is stood in for by small webm pieces made here with ffmpeg,
// the same kind the app's recorder (MediaRecorder) makes. The gate's clock runs 30 times fast.
//  - off stream with no recorder, a clip says why at once
//  - the Windows app checks in: Rosin asks it to record while he isn't live, and not while he is or with the switch off
//  - a moment marked off stream waits for the rest of the moment, then asks the app for just that part
//  - pieces come in (any order, sizes that differ, with or without sound) and are joined, trimmed and cut tall and wide
//  - the app can say it has nothing; a recording that never comes fails after a while; a gone recording can't be retried
//  - wrong pieces are turned away (no key, wrong type, wrong clip, too many)
//  - his game moments while a recording comes in: inside it they join it, just after it they still show 12 s before
// Run: node test_offstream_gate.js   (needs ffmpeg and ffprobe with libvpx and libopus)
const http = require("http");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18970, MP = 18971, KEY = "testkey1234567890";
const G = `http://127.0.0.1:${PORT}`, M = `http://127.0.0.1:${MP}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 900))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(250); } return null; };
const FAST = 30;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "offstream-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
fs.writeFileSync(path.join(dir, "fastclock.mjs"), "const real = Date.now.bind(Date), base = real(), k = Number(process.env.FAST || 1);\nDate.now = () => Math.round(base + (real() - base) * k);\n");
const LINKS = { twitch: { clientId: "tcid", access: "tacc", refresh: "tref", exp: Date.now() + 1e12, userId: "555", login: "rosinhost" } };
fs.writeFileSync(path.join(state, "links.json"), JSON.stringify(LINKS));
fs.writeFileSync(path.join(state, "sync.json"), JSON.stringify({ rev: 1, values: { channel: { v: "stonedsheamus", at: Date.now() } } }));

// A piece of "the app's recording": a webm (VP8 + Opus, like the app's), secs long, size w x h, with or without sound.
function piece(name, secs, w, h, sound = true, color = "testsrc") {
  const f = path.join(dir, name);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", `${color}=size=${w}x${h}:rate=30`, ...(sound ? ["-f", "lavfi", "-i", "sine=frequency=330"] : []),
    "-t", String(secs), "-c:v", "libvpx", "-b:v", "300k", "-deadline", "realtime", ...(sound ? ["-c:a", "libopus"] : []), "-shortest", f]);
  return f;
}

const mock = { offline: true };
const srv = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const p = new URL(req.url, "http://x").pathname;
  const send = (code, j) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
  if (p === "/tid/token") return send(200, { access_token: "tacc2", refresh_token: "tref", expires_in: 3600 });
  if (p === "/api/chat") return send(200, { message: { content: '{"title": "Dying Light, Dying Fast", "caption": "One more kill for the tally. 🧟"}' } });
  if (p === "/api/tags") return send(200, { models: [{ name: "fake" }] });
  if (p === "/helix/users") return send(200, { data: [{ id: "999", login: "stonedsheamus" }] });
  if (p === "/helix/streams") return send(200, { data: mock.offline ? [] : [{ id: "1", user_login: "stonedsheamus", type: "live" }] });
  if (p === "/helix/videos") return send(200, { data: [] });
  if (p === "/helix/chat/messages") return send(200, { data: [{ message_id: "x", is_sent: true }] });
  send(404, { error: { message: "mock: no route " + p } });
});

let gate, glog = "";
function startGate() {
  gate = spawn(process.execPath, ["--import", path.join(dir, "fastclock.mjs"), path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env, FAST: String(FAST),
    GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
    OLLAMA_URL: M, SELF_UPDATE_MODEL: "fake", GATE_TWITCH_ID_URL: M + "/tid", GATE_TWITCH_HELIX_URL: M + "/helix", GATE_YTDLP: path.join(__dirname, "fake_ytdlp.sh"),
    GATE_CLIPS_TICK_MS: "300", GATE_CLIPS_NICE: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  gate.stdout.on("data", (c) => (glog += c)); gate.stderr.on("data", (c) => (glog += c));
}
const H = { "x-gate-key": KEY, "content-type": "application/json", origin: "https://tavernworks.dev" };
const api = async (k, b = {}) => { const r = await fetch(`${G}/api/clips/${k}`, { method: "POST", headers: H, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const list = async () => (await api("list")).j;
const find = async (id) => (await list()).items?.find((x) => x.id === id);
const probe = (f, what = "v:0", e = "stream=width,height") => { try { return execFileSync("ffprobe", ["-v", "error", "-select_streams", what, "-show_entries", e, "-of", "csv=p=0", f]).toString().trim(); } catch { return ""; } };
const dur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
const REC = { id: "legion-go-2", label: "Legion Go 2" };
const checkIn = (st = {}) => api("recorder", { ...REC, now: Date.now(), state: { recording: true, game: "Dying Light", sound: true, secs: 240, ...st } });
const send = async (id, i, n, file, start, end, type = "video/webm", key = KEY) => {
  const r = await fetch(`${G}/api/clips/part?id=${id}&i=${i}&n=${n}&start=${start}&end=${end}`, { method: "POST", headers: { "x-gate-key": key, "content-type": type, origin: "https://tavernworks.dev" }, body: fs.readFileSync(file) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};

(async () => {
  await new Promise((r) => srv.listen(MP, "127.0.0.1", r));
  startGate();
  await until(async () => { try { return (await fetch(G + "/health")).ok; } catch { return false; } }, 15000);
  try {
    const h = await (await fetch(G + "/health")).json();
    ok(h.offstream === true, "the laptop says it can clip off stream", h);
    let L = await list();
    ok(L.settings?.offline === true, "recording games off stream is on by default", L.settings);
    ok(L.recorder === null, "no recorder yet", L.recorder);
    await api("settings", { before: 15, after: 10 });

    // Off stream with nothing recording: say so at once.
    let r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok === false && r.j.why === "offline" && /Windows app/.test(r.j.error || ""), "off stream with no recorder, a clip says why (and what would do it)", r.j);

    // The Windows app checks in while Dying Light runs.
    r = await checkIn();
    ok(r.j.ok && r.j.record === true && r.j.live === false && Array.isArray(r.j.want) && !r.j.want.length && r.j.now > 0, "off stream, Rosin asks the app to record", r.j);
    L = await list();
    ok(L.recorder?.fresh && L.recorder.recording && L.recorder.label === "Legion Go 2" && L.recorder.game === "Dying Light", "the clip list shows the PC recording and the game", L.recorder);
    r = await api("recorder", { now: Date.now(), state: {} });
    ok(r.s === 400, "a check-in has to say which recorder it is", r);
    r = await fetch(`${G}/api/clips/recorder`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...REC }) });
    ok(r.status === 401, "checking in needs the laptop key", r.status);

    // The stand-in pieces, made now so nothing waits on ffmpeg once the clip's recording starts coming in.
    const p0 = piece("p0.webm", 10, 320, 180), p1 = piece("p1.webm", 10, 320, 240), p2 = piece("p2.webm", 10, 320, 180);

    // A kill seen in Watch: an off-stream clip.
    await checkIn();    // the app checks in every 10 s; the test's clock runs 30x
    r = await api("mark", { reason: "game", note: "Dying Light: Sheamus got a kill" });
    const A = r.j.item;
    ok(r.j.ok && A?.local === true && A.state === "waiting" && A.secs === 25 && A.game === "Dying Light", "off stream, a moment marks a clip from the PC's recording, named for the game", r.j);
    ok(/Recording the rest of the moment on Legion Go 2/.test(A?.step || ""), "it says it's waiting for the rest of the moment", A?.step);
    r = await api("mark", { reason: "tap", by: "Sheamus", note: "Ctrl+Alt+K" });
    ok(r.j.ok && r.j.merged && r.j.item?.id === A?.id, "Ctrl+Alt+K right after joins the same clip", r.j);
    let full = await find(A.id);
    r = await checkIn();
    ok(!r.j.want.some((x) => x.id === A.id), "the app isn't asked for it before the moment is over", r.j.want);

    // The moment is over: the app is asked for that part, with the gate's own times.
    const w = await until(async () => { const x = (await checkIn()).j.want?.find((y) => y.id === A.id); return x || null; }, 30000);
    ok(w && w.start === full.start - 0 || (w && w.end > w.start), "once it's over, the app is asked for that part of its recording", w);
    const it0 = (await list()).items.find((x) => x.id === A.id);
    const S = w.start, E = w.end, span = E - S;
    // Three pieces as the app makes them: 10 s each in the app's time (here real seconds), starting a bit before.
    // Gate time runs 30x, so a piece that's 10 real seconds stands for 10 gate seconds: times are what the app says.
    const t0 = S - 4000;
    const parts = [[p0, t0, t0 + 10000], [p1, t0 + 10000, t0 + 20000], [p2, t0 + 20000, t0 + 30000]];
    ok(t0 + 30000 >= E, "the stand-in pieces cover the whole moment", { span, t0, E });

    // Wrong pieces are turned away.
    r = await send(A.id, 0, 3, p0, t0, t0 + 10000, "video/webm", "wrongkey9999999999");
    ok(r.s === 401, "a piece needs the laptop key", r);
    r = await send(A.id, 0, 3, p0, t0, t0 + 10000, "text/plain");
    ok(r.s === 415, "only a video piece is taken", r);
    r = await send(A.id, 5, 3, p0, t0, t0 + 10000);
    ok(r.s === 400, "a piece number past the count is turned away", r);
    r = await send(A.id, 0, 99, p0, t0, t0 + 10000);
    ok(r.s === 400, "too many pieces is turned away", r);
    r = await send("nope", 0, 3, p0, t0, t0 + 10000);
    ok(r.s === 404, "a piece for a clip that isn't here is turned away", r);

    // In they come, out of order.
    r = await send(A.id, 2, 3, ...parts[2]);
    ok(r.s === 200 && r.j.have === 1 && r.j.of === 3, "a piece comes in", r);
    const mid = await find(A.id);
    ok(mid.state === "waiting" && /1 of 3/.test(mid.step), "the list shows how much of the recording is in", mid.step);
    // His game moments while that recording comes in: one just after it is a clip of its own (not turned away as too
    // soon) that still starts 12 s before the kill, so the fight is in it (a few seconds of the first one show again);
    // one inside it is added to it.
    {
      const gnow = (await checkIn()).j.now;
      r = await api("mark", { reason: "game", note: "Dying Light: Sheamus got another kill", at: Math.min(gnow, E + 5000) });
      const K = r.j.item;
      ok(r.j.ok && !r.j.merged && K?.local && K.id !== A.id, "a kill just after it, while its recording comes in, is its own clip", r.j);
      ok(K && Math.abs(K.secs - 22) <= 1 && K.at - (K.secs - 10) * 1000 < E,   // after: 10 here
        "that clip starts 12 s before the kill, not where the first one ends", { K, E });
      r = await api("mark", { reason: "game", note: "Dying Light: Sheamus died", at: E - 3000 });
      ok(r.j.ok && r.j.merged && r.j.item?.id === A.id && r.j.item.reasons.includes("Dying Light: Sheamus died"), "a moment inside it is added to it", r.j);
    }
    r = await send(A.id, 0, 3, ...parts[0]);
    r = await send(A.id, 1, 3, ...parts[1]);
    ok(r.s === 200 && r.j.have === 3, "all three pieces are in", r);
    r = await checkIn();
    ok(!r.j.want.some((x) => x.id === A.id), "once it has the pieces, the app isn't asked again", r.j.want);
    r = await send(A.id, 1, 3, ...parts[1]);
    ok(r.s === 409, "no more pieces once it has them all", r);

    const done = await until(async () => { const x = await find(A.id); return x && x.state !== "waiting" && x.state !== "making" ? x : null; }, 120000);
    ok(done?.state === "ready", "the off-stream clip was joined and cut", done || glog.slice(-2000));
    ok(done?.files?.tall && done.files.wide && done.files.thumb && done.peek && done.local === true, "tall, wide and a picture", done?.files);
    ok(/Recorded off stream on Legion Go 2/.test(done?.source || ""), "it says where it was recorded", done?.source);
    ok(done?.title === "Dying Light, Dying Fast" && /twitch\.tv\/stonedsheamus/.test(done.caption) && /Catch me on Twitch/.test(done.caption) && !/\p{Extended_Pictographic}/u.test(done.caption),
      "Rosin's title, a caption with the Twitch link and no emojis", done && { title: done.title, caption: done.caption });
    const tall = path.join(state, "clips", `${A.id}-tall.mp4`), wide = path.join(state, "clips", `${A.id}-wide.mp4`);
    ok(fs.existsSync(tall) && probe(tall) === "1080,1920", "the tall clip is 1080x1920", probe(tall));
    ok(fs.existsSync(wide) && probe(wide) === "320,180", "the wide clip keeps the recording's own shape (the first piece's)", probe(wide));
    const d = fs.existsSync(wide) ? dur(wide) : 0;
    ok(Math.abs(d - done.secs) <= 1.5 && done.secs >= 24 && done.secs <= 30, "it's trimmed to just the moment", { d, secs: done.secs });
    ok(probe(wide, "a:0", "stream=codec_name") === "aac", "with the PC's sound", probe(wide, "a:0", "stream=codec_name"));
    const left = fs.readdirSync(path.join(state, "clips")).filter((f) => /-part-/.test(f) || /-raw/.test(f));
    ok(!left.length, "the pieces are gone once it's cut", left);
    const file = await fetch(`${G}/api/clips/file?id=${A.id}&shape=tall&peek=${done.peek}`);
    ok(file.ok && file.headers.get("content-type") === "video/mp4", "the clip plays with its own peek code, like any clip", file.status);

    // A second clip, two silent pieces: still a clip, with no sound.
    await wait(2500);   // more than a gate minute: a new clip, not a merge
    await checkIn();    // the app checks in every 10 s; the test's clock runs 30x, so check in before each mark
    r = await api("mark", { reason: "tap", by: "Sheamus", note: "Clip that" });
    const B2 = r.j.item;
    ok(r.j.ok && B2?.local && !r.j.merged && B2.id !== A.id, "a later tap is its own off-stream clip", r.j);
    const w2 = await until(async () => (await checkIn()).j.want?.find((y) => y.id === B2.id) || null, 30000);
    const q0 = piece("q0.webm", 15, 400, 300, false, "smptebars"), q1 = piece("q1.webm", 15, 400, 300, false, "smptebars");
    const u0 = w2.start - 2000;
    await send(B2.id, 0, 2, q0, u0, u0 + 15000);
    await send(B2.id, 1, 2, q1, u0 + 15000, u0 + 30000);
    const done2 = await until(async () => { const x = await find(B2.id); return x && x.state !== "waiting" && x.state !== "making" ? x : null; }, 120000);
    ok(done2?.state === "ready", "silent pieces make a clip too", done2 || glog.slice(-1500));
    ok(done2 && !probe(path.join(state, "clips", `${B2.id}-wide.mp4`), "a", "stream=index"), "with no sound track", done2 && probe(path.join(state, "clips", `${B2.id}-wide.mp4`), "a", "stream=index"));

    // The app has nothing for a moment (it had only just started): it says so, and the clip says why.
    await wait(2500);
    await checkIn();
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    const C = r.j.item;
    r = await api("missing", { id: C.id, why: "Your PC had only just started recording, so that moment isn't in it." });
    let c = await find(C.id);
    ok(r.j.ok && c.state === "failed" && /only just started/.test(c.error), "the app can say it has nothing for that moment", c);
    r = await api("retry", { id: C.id });
    ok(r.s === 409 && /isn't kept/.test(r.j.error || ""), "a clip with no recording can't be tried again", r);

    // The recording never comes (the app closed): after five gate minutes it fails with a reason.
    await wait(2500);
    await checkIn();
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    const D = r.j.item;
    const dd = await until(async () => { const x = await find(D.id); return x && x.state === "failed" ? x : null; }, 30000);
    ok(dd && /never came/.test(dd.error) && /Windows app/.test(dd.error), "a recording that never comes fails, saying why", dd || await find(D.id));

    // He goes live: no recording (Twitch keeps the stream), and clips go back to Twitch.
    mock.offline = false; await wait(2300);
    r = await checkIn();
    ok(r.j.record === false && r.j.live === true, "while he's live, the app is told not to record", r.j);
    L = await list();
    ok(L.recorder && L.recorder.recording === false && L.recorder.why === "live", "the list says the PC isn't recording because he's live", L.recorder);
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok && r.j.item && !r.j.item.local, "live, a clip comes from Twitch as before", r.j);

    // The switch off: no recording off stream either, and off-stream clips say he isn't live.
    mock.offline = true; await wait(2300);
    r = await api("settings", { offline: false });
    ok(r.j.settings?.offline === false, "recording off stream can be switched off", r.j.settings);
    r = await checkIn();
    ok(r.j.record === false && r.j.live === false, "with it off, the app is told not to record", r.j);
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok === false && r.j.why === "offline", "with it off, a clip off stream says he isn't live", r.j);
    await api("settings", { offline: true });
    r = await checkIn({ recording: false, game: "" });
    L = await list();
    ok(r.j.record === true && L.recorder.recording === false && L.recorder.why === "no-game", "no game running: the app may record but isn't", L.recorder);
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok === false && r.j.why === "offline", "and a clip then says why", r.j);

    // A recorder that stops checking in is no longer counted (45 s of gate time).
    await checkIn();
    await wait(2000);
    L = await list();
    ok(L.recorder && L.recorder.fresh === false, "a recorder that stops checking in goes stale", L.recorder);
    r = await api("mark", { reason: "tap", by: "Sheamus" });
    ok(r.j.ok === false && r.j.why === "offline", "and isn't used for clips", r.j);

    // A restart keeps the setting and the clips.
    await api("settings", { offline: false });
    gate.kill("SIGTERM"); await wait(800);
    startGate();
    await until(async () => { try { return (await fetch(G + "/health")).ok; } catch { return false; } }, 15000);
    L = await list();
    ok(L.settings?.offline === false && L.items.some((x) => x.id === A.id && x.state === "ready" && x.local), "a restart keeps the switch and the off-stream clips", { s: L.settings, n: L.items.length });
  } catch (e) { fail++; console.log("FAIL crashed", e.stack, glog.slice(-2000)); }
  finally {
    try { gate.kill(); } catch {}
    srv.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
