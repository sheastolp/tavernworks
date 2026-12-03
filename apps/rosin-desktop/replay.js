// Off-stream clips: a short rolling recording of this PC's screen and sound, kept only while a game runs and
// Sheamus isn't live on Twitch, so Rosin's auto clips (a kill, a death, Ctrl+Alt+K, "Rosin, clip that") still work
// when he's gaming off stream. Live, Twitch keeps the stream and clips come from there as before.
//
// How:
//   - The Rosin page (rosin/rosin-replay.js) asks the laptop every 10 seconds whether to record (the laptop knows
//     whether he's live, and has the "Record my games when I'm not live" switch) and passes the answer on here.
//   - Recording runs only while that answer is yes, a game is running (main.js and games.js, the same list of running
//     programs as before: the game itself is never opened, read or touched), and the tray's "Record games for clips
//     (off stream)" is ticked.
//   - A hidden window (recorder.html) records the main screen with Windows' own capture, and the PC's sound, in
//     10 second pieces kept in %TEMP%\Rosin Replay. Only the last four minutes or so are kept; older pieces are
//     deleted as new ones come, and all of them when recording stops or the app quits.
//   - When a moment is clipped, the page asks for just the pieces that cover it and sends those to the laptop, which
//     joins and cuts them like any clip. Nothing else ever leaves this PC.
const { app, BrowserWindow, session, desktopCapturer, screen, ipcMain, powerMonitor } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");

const KEEP_MS = 4 * 60000;    // pieces kept
const SEG_MS = 10000;         // one piece
const PART_RX = /^seg-(\d{13})-(\d{13})\.(webm|mp4)$/;
const dir = () => path.join(app.getPath("temp"), "Rosin Replay");

let hooks = null;   // from main.js: { settings, saveSettings, win(), game(), refreshTray() }
let rec = null;     // the hidden recorder window
let want = false;   // the laptop says to record (off stream, switch on)
let wantAt = 0;
let asleep = false;
const st = { recording: false, sound: false, err: "", since: 0, segStart: 0, type: "" };
let rollWaiters = [];

function settingOn() { return hooks.settings.replay !== false; }
const CAN = process.platform === "win32" || !!process.env.ROSIN_REPLAY_TEST;   // the check on GitHub records on Linux too
function shouldRecord() {
  return CAN && settingOn() && want && Date.now() - wantAt < 45000 && !!hooks.game() && !asleep;
}

// This PC's name for the clip list ("Recorded off stream on LEGION-GO"), and an id that stays the same.
function recId() {
  if (!/^[\w-]{8,40}$/.test(hooks.settings.replayId || "")) { hooks.settings.replayId = "pc-" + crypto.randomBytes(6).toString("hex"); hooks.saveSettings(); }
  return hooks.settings.replayId;
}
const label = () => String(os.hostname() || "this PC").replace(/[^\w .-]/g, "").slice(0, 40) || "this PC";

function pieces() {
  let names = [];
  try { names = fs.readdirSync(dir()); } catch {}
  return names.map((n) => { const m = n.match(PART_RX); return m ? { name: n, start: Number(m[1]), end: Number(m[2]), type: m[3] === "mp4" ? "video/mp4" : "video/webm" } : null; })
    .filter(Boolean).sort((a, b) => a.start - b.start);
}
function prune(all) {
  const cut = Date.now() - KEEP_MS;
  for (const p of pieces()) if (all || p.end < cut) try { fs.unlinkSync(path.join(dir(), p.name)); } catch {}
}
const kept = () => { const p = pieces(); return p.length ? Math.round((p[p.length - 1].end - p[0].start) / 1000) : 0; };

function start() {
  if (rec && !rec.isDestroyed()) return;
  st.err = ""; st.sound = false;
  fs.mkdirSync(dir(), { recursive: true });
  rec = new BrowserWindow({ show: false, width: 320, height: 200, skipTaskbar: true, focusable: false,
    webPreferences: { partition: "rosin-replay", preload: path.join(__dirname, "recorder-preload.js"), contextIsolation: true,
      sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  rec.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  rec.webContents.on("will-navigate", (e) => e.preventDefault());
  rec.on("closed", () => { rec = null; st.recording = false; st.segStart = 0; });
  if (process.env.ROSIN_REPLAY_TEST) rec.webContents.on("console-message", (...a) => console.log("ROSIN-REPLAY info recorder:", String(a[2] ?? a[0]?.message ?? "")));
  rec.loadFile(path.join(__dirname, "recorder.html"));
}
function stop(why) {
  if (rec && !rec.isDestroyed()) rec.destroy();
  rec = null; st.recording = false; st.segStart = 0;
  if (why) st.err = why;
  prune(true);
  for (const w of rollWaiters.splice(0)) w();
}
function check() {
  const on = shouldRecord();
  if (on && !rec) start();
  else if (!on && rec) stop();
}

const fromRecorder = (e) => !!rec && !rec.isDestroyed() && e.sender === rec.webContents;
const fromPage = (e) => { const w = hooks.win(); return !!w && !w.isDestroyed() && e.sender === w.webContents; };

function init(h) {
  hooks = h;
  prune(true);   // nothing left from last time

  // The recorder window may record the main screen and this PC's sound, and nothing else asks this session.
  const ses = session.fromPartition("rosin-replay");
  const isRec = (u) => /^file:/i.test(String(u || "")) && /recorder\.html/i.test(String(u || ""));
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb(permission === "display-capture" && isRec(details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((wc, permission, origin) => permission === "display-capture" && !!wc && isRec(wc.getURL()));
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!rec || rec.isDestroyed() || !isRec(request.frame?.url || "")) return callback(null);
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
      const main = String(screen.getPrimaryDisplay().id);
      const src = sources.find((s) => s.display_id === main) || sources[0];
      if (!src) return callback(null);
      // The PC's sound: Windows' own loopback (everything the PC plays). Elsewhere, picture only.
      callback(request.audioRequested && process.platform === "win32" ? { video: src, audio: "loopback" } : { video: src });
    } catch { callback(null); }
  }, { useSystemPicker: false });

  ipcMain.on("rosin-rec-state", (e, s) => {
    if (!fromRecorder(e)) return;
    st.recording = !!s?.recording; st.sound = !!s?.sound; st.type = String(s?.type || "").slice(0, 60);
    if (s?.err) st.err = String(s.err).slice(0, 200);
    if (st.recording && !st.since) st.since = Date.now();
    if (!st.recording) st.since = 0;
    st.segStart = Number(s?.segStart) || 0;
  });
  ipcMain.on("rosin-rec-piece", (e, p) => {
    if (!fromRecorder(e) || !p) return;
    const startT = Math.round(Number(p.start)), endT = Math.round(Number(p.end));
    const buf = p.data instanceof Uint8Array ? p.data : p.data ? new Uint8Array(p.data) : null;
    if (buf && buf.length > 2000 && startT > 0 && endT > startT) {
      const ext = /mp4/i.test(String(p.type)) ? "mp4" : "webm";
      try { fs.writeFileSync(path.join(dir(), `seg-${startT}-${endT}.${ext}`), buf); } catch (err) { st.err = "Couldn't save the recording: " + err.message; }
    }
    prune(false);
    for (const w of rollWaiters.splice(0)) w();
  });
  ipcMain.on("rosin-rec-failed", (e, why) => {
    if (!fromRecorder(e)) return;
    stop(String(why || "Recording stopped.").slice(0, 200));
    // Try again on the next check, unless it fails straight away again.
    hooks.settings.replayFailAt = Date.now(); hooks.saveSettings();
  });

  // ---------- the page's side (preload.js → window.RosinDesk.replay, used by rosin/rosin-replay.js) ----------
  ipcMain.handle("rosin-replay-state", (e) => (fromPage(e) ? state() : null));
  // The self-check (main.js, ROSIN_REPLAY_TEST) says when to record itself, without the page or a laptop.
  ipcMain.handle("rosin-replay-want", (e, on) => (!fromPage(e) ? null : process.env.ROSIN_REPLAY_TEST ? state() : setWant(on)));
  ipcMain.handle("rosin-replay-parts", (e, from, to) => (fromPage(e) ? partsFor(from, to) : null));
  ipcMain.handle("rosin-replay-part", (e, name) => {
    if (!fromPage(e) || !PART_RX.test(String(name || ""))) return null;
    try { return new Uint8Array(fs.readFileSync(path.join(dir(), name))); } catch { return null; }
  });

  powerMonitor.on("suspend", () => { asleep = true; stop(); });
  powerMonitor.on("resume", () => { asleep = false; });
  setInterval(check, 5000);
}

function setWant(on) {
  want = !!on; wantAt = Date.now();
  if (Date.now() - (hooks.settings.replayFailAt || 0) > 60000 || !want) check();
  return state();
}
// The pieces that cover from..to (this PC's own clock), the one being recorded finished first if it's needed.
async function partsFor(from, to) {
  from = Number(from); to = Number(to);
  if (!(from > 0 && to > from)) return [];
  if (rec && st.recording && st.segStart && st.segStart < to) {
    await new Promise((ok) => { rollWaiters.push(ok); try { rec.webContents.send("rosin-rec-roll"); } catch { ok(); } setTimeout(ok, 4000); });
  }
  return pieces().filter((p) => p.end > from && p.start < to);
}

function state() {
  return { can: CAN, on: settingOn(), id: recId(), label: label(), game: hooks.game() || "",
    recording: st.recording, sound: st.sound, secs: kept(), err: st.err, type: st.type };
}
function setOn(on) { hooks.settings.replay = !!on; hooks.saveSettings(); check(); }
function quit() { stop(); }

module.exports = { init, check, setOn, quit, state, setWant, partsFor, dir, pieces };
