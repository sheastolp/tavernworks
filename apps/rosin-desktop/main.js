// Rosin for Windows: Rosin alone on the desktop, with no box, talking in speech bubbles (buddy.html). Clicks
// pass through everywhere except on Rosin: click Rosin to open the app, drag Rosin to move it. The app is a
// normal, solid, resizable window with the full tavernworks.dev/rosin/ page and its controls; closing or
// minimising it, Esc, or the ▾ button goes back to just Rosin. The page in the app window is Rosin's brain and
// keeps running while hidden: Rosin speaks up on its own now and then. Tray icon and hotkeys too.
//
// The stream window ("Rosin – Stream", tray → Stream window for OBS, or ⋯ → Stream window): Rosin alone, with no
// buttons, menus or cards, for OBS Window Capture. It copies the app window as it goes (rosin/rosin-mirror.js), so
// the app can stay open with its menus while the stream shows only Rosin. Background: the dark grove, or green for
// OBS's Chroma Key. It opens tall, 9:16, and stays that shape when resized. It keeps drawing while other windows cover it; minimising it would stop OBS seeing it.
//
// Rosin for an OBS browser source (see-through): OBS's Window Capture can't see through a window, so for a
// see-through Rosin, OBS loads https://tavernworks.dev/rosin/?view=stream&from=app&bg=clear as a Browser Source on this
// PC. This app passes what Rosin is doing (the same messages the stream window copies) to that page from
// http://127.0.0.1:8796, which only this PC can reach, and only tavernworks.dev pages may read. Nothing else is served.
//
// Minimized (tray, right-click Rosin, Ctrl+Alt+M, or ⋯ → Settings → General): just-Rosin shrinks to a small orb with a
// mic mark, out of the way of a game, in its own spot. Click the orb to talk (click again to send), as does
// Ctrl+Alt+T, and Rosin answers out loud from the app window as always; the orb's ring shows it listening, thinking
// and talking, and it stays small. Its words show beside it only while Rosin's voice is off. Right-click the orb, or
// Ctrl+Alt+M, for full size.
//
// Hotkeys (anywhere in Windows):
//   Ctrl+Alt+R   show or hide Rosin
//   Ctrl+Alt+M   minimize Rosin to the small orb, or back to full size
//   Ctrl+Alt+T   talk to Rosin (starts listening; press again to send)
//   Ctrl+Alt+Y   type to Rosin (opens the app and puts the cursor in the text box)
//   While Fortnite runs (the treasure chest counter, rosin/rosin-fortnite.js):
//   Ctrl+Alt+C   one more chest      Ctrl+Alt+X   take one back      Ctrl+Alt+N   a new match
//   The count shows in a small badge beside Rosin (and the small orb), over the game, while Fortnite mode is on and for
//   two hours after the last chest.
//   While any game runs (Dying Light, Minecraft, Fortnite or any other, rosin/rosin-game.js):
//   Ctrl+Alt+K   clip that (the last half minute or so goes to ⋯ → Clips)
//
// Fortnite: every few seconds the app reads Windows' list of running programs (tasklist, the same list Task Manager
// shows) and tells the Rosin page whether Fortnite and the Epic Games launcher are running. That's all: it never
// opens, reads or touches the game, its files or its memory, so the game's anti-cheat has nothing to see.
// Minecraft the same way: Bedrock Edition is Minecraft.Windows.exe (from the Microsoft Store or the Xbox app, Preview
// too); Java Edition is javaw.exe, and only a javaw.exe whose window title says Minecraft counts (the same list, with
// window titles, asked for javaw.exe alone).
// Any other game (games.js): every 8 seconds a hidden PowerShell lists the programs that have a window open, with
// where each was started from (Task Manager's "Open file location"). One started from a game library (Steam, Epic,
// GOG, the Xbox app, itch.io and the like) is a game, named by its library folder, so Dying Light on Steam and any
// small game are known by name. Again only the list: the game, its files and its memory are never opened or read.
//
// Off-stream clips (replay.js): while a game runs and Sheamus isn't live on Twitch, the app keeps a short rolling
// recording of the main screen and the PC's sound (the last four minutes or so, in %TEMP%\Rosin Replay), so a kill, a
// death, Ctrl+Alt+K or "Rosin, clip that" still makes a clip. Only the part a clip needs is sent to the laptop, which
// cuts it like any other clip. Live, Twitch keeps the stream and the app records nothing. Tray → "Record games for
// clips (off stream)" turns it off on this PC; ⋯ → Clips → Settings turns it off everywhere.
//
// Clips saved in the app (⋯ → Clips → Save) go straight to Videos\Rosin Clips on this PC, and "Open clips
// folder" opens that folder in File Explorer.
//
// The laptop key is entered once under ⋯ → Settings → More options → Laptop key, the same as in a browser, and stays in this app's
// own storage on this PC.

const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, session, shell, screen, desktopCapturer } = require("electron");
const path = require("path");
const fs = require("fs");

const HOST = "tavernworks.dev";
const START_URL = `https://${HOST}/rosin/?app=desktop&device=windows-app`;   // device: so Rosin fits its replies to the Windows app
const SIZES = { Small: [460, 700], Medium: [540, 820], Large: [680, 940] };
const MIN = [440, 620];        // room for the whole page: Rosin, the status line, the text box and every button
const BUDDY = [250, 414];      // just Rosin, with room above it for the speech bubble and below it for the music bar
const MINI = 96;               // the small orb's window: the 64 px orb with room for its ring
const MINI_GROW = [300, 96 + 176];   // while the orb shows Rosin's words (voice off): room for the bubble

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
// Windows: Chromium stops drawing a window it thinks is covered, which freezes it in OBS's Window Capture.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// ---------- settings, kept in %APPDATA%\Rosin\desktop.json ----------
const settingsFile = () => path.join(app.getPath("userData"), "desktop.json");
let settings = { onTop: false, buddy: true, mini: false, miniPos: null, size: "Medium", appBounds: null, buddyPos: null,
  stream: false, streamBg: "grove", streamSubs: true, streamBounds: null, streamHeight: 0 };
function loadSettings() {
  try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) }; } catch {}
  delete settings.bounds; delete settings.buddyBounds;   // from 1.0.2's single see-through window
}
let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch {} }, 400);
}

let win = null;      // the app: the Rosin page, Rosin's brain
let buddy = null;    // just Rosin on the desktop
let streamWin = null; // Rosin alone for OBS (rosin-mirror.js)
let tray = null;
let quitting = false;
let hidden = false;  // "Hide Rosin": both windows away, still in the tray

const isRosinUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname === HOST; } catch { return false; } };
// Spotify's sign-in (rosin/rosin-spotify.js) opens in Rosin's window, so it comes back to Rosin and not to a browser.
const isSpotifySignIn = (u) => { try { const x = new URL(u); return x.protocol === "https:" && (x.hostname === "spotify.com" || x.hostname.endsWith(".spotify.com")); } catch { return false; } };

const isRosinSpotifyAuthorize = (u) => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname === "accounts.spotify.com" && /\/authorize\/?$/.test(x.pathname) && (x.searchParams.get("state") || "").startsWith("rosinw-"); } catch { return false; } };

// A Spotify sign-in that ended in a web browser (Spotify's "Continue with Google", say) comes back as
// rosin://spotify-callback?code=…&state=… (rosin/rosin-spotify.js handBack), and Rosin's page, which holds the
// sign-in's key, finishes it. Only code, state and error are passed on.
function registerLink() {
  try {
    const exe = process.env.PORTABLE_EXECUTABLE_FILE;   // the portable .exe, not the copy it runs from
    if (exe) app.setAsDefaultProtocolClient("rosin", exe, []);
    else if (!process.defaultApp) app.setAsDefaultProtocolClient("rosin");
  } catch {}
}
function spotifyCallbackUrl(argv) {
  const raw = (argv || []).find((a) => typeof a === "string" && a.toLowerCase().startsWith("rosin://spotify-callback"));
  if (!raw) return "";
  try {
    const q = new URL(raw).searchParams, state = q.get("state") || "";
    if (!/^rosin[aw]-[A-Za-z0-9_-]{8,64}$/.test(state)) return "";
    const out = new URL(START_URL);
    out.searchParams.set("state", state);
    for (const k of ["code", "error"]) if (q.get(k)) out.searchParams.set(k, q.get(k));
    return out.href;
  } catch { return ""; }
}
function finishSpotify(argv) {
  const url = spotifyCallbackUrl(argv);
  if (!url || !win || win.isDestroyed()) return false;
  win.loadURL(url);
  openApp();
  return true;
}

function onScreen(b) {
  if (!b) return false;
  return screen.getAllDisplays().some(({ workArea: a }) =>
    b.x + 60 > a.x && b.y + 30 > a.y && b.x + 60 < a.x + a.width && b.y + 30 < a.y + a.height);
}

function buddyBounds() {
  const p = settings.buddyPos;
  const b = p && { x: p.x, y: p.y, width: BUDDY[0], height: BUDDY[1] };
  if (onScreen(b)) return b;
  const a = screen.getPrimaryDisplay().workArea;
  return { width: BUDDY[0], height: BUDDY[1], x: a.x + a.width - BUDDY[0] - 16, y: a.y + a.height - BUDDY[1] - 8 };
}
/** The small orb's middle: where it was last, else where full-size Rosin's middle is. */
function miniCenter() {
  const p = settings.miniPos;
  if (p && onScreen({ x: p.x - MINI / 2, y: p.y - MINI / 2, width: MINI, height: MINI })) return p;
  const b = buddyBounds();
  return { x: b.x + BUDDY[0] / 2, y: b.y + BUDDY[1] - 80 - 75 };   // Rosin is 150 px, 80 px up from the bottom
}
let miniGrown = false, miniOrb = { x: 0, y: 0 };
/** The orb's window, and where the orb sits in it: just the orb, or with room for words above it (below it near the top). */
function miniLayout() {
  const c = miniCenter();
  if (!miniGrown) return { bounds: { x: Math.round(c.x - MINI / 2), y: Math.round(c.y - MINI / 2), width: MINI, height: MINI }, orb: { x: 0, y: 0 }, below: false };
  const a = screen.getDisplayNearestPoint({ x: Math.round(c.x), y: Math.round(c.y) }).workArea;
  const [w, h] = MINI_GROW;
  const x = Math.round(Math.min(Math.max(c.x - w / 2, a.x), a.x + a.width - w));
  const below = c.y + MINI / 2 - h < a.y;
  const y = Math.round(below ? c.y - MINI / 2 : c.y + MINI / 2 - h);
  return { bounds: { x, y, width: w, height: h }, orb: { x: Math.round(c.x - MINI / 2 - x), y: Math.round(c.y - MINI / 2 - y) }, below };
}
function placeBuddy() {
  if (!buddy || buddy.isDestroyed() || puppet.on) return;
  if (settings.mini) {
    const L = miniLayout();
    miniOrb = L.orb;
    buddy.setBounds(L.bounds);
    buddy.webContents.send("rosin-mini-layout", { mini: true, orb: L.orb, below: L.below, grown: miniGrown });
  } else {
    buddy.setBounds(buddyBounds());
    buddy.webContents.send("rosin-mini-layout", { mini: false });
  }
  aimEye();
}

/** Where the app opens: where it was last, else next to just-Rosin's spot, always fully on the screen. */
function appBounds() {
  const saved = settings.appBounds;
  if (saved && onScreen(saved) && saved.width >= MIN[0] && saved.height >= MIN[1]) return saved;
  const [w0, h0] = SIZES[settings.size] || SIZES.Medium;
  const b = buddyBounds();
  const a = screen.getDisplayMatching(b).workArea;
  const w = Math.min(w0, a.width), h = Math.min(h0, a.height);
  const x = Math.min(Math.max(b.x + b.width - w, a.x), a.x + a.width - w);
  const y = Math.min(Math.max(b.y + b.height - h, a.y), a.y + a.height - h);
  return { x, y, width: w, height: h };
}

const icon = () => path.join(__dirname, "assets", "tray@2x.png");

function createWindows() {
  const b = appBounds();
  win = new BrowserWindow({
    ...b,
    minWidth: MIN[0], minHeight: MIN[1],
    show: false,
    backgroundColor: "#0d130b",
    autoHideMenuBar: true,
    alwaysOnTop: settings.onTop,
    title: "Rosin",
    icon: icon(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      partition: "persist:rosin",
      backgroundThrottling: false,          // keep answering and chatting while hidden or behind other windows
      autoplayPolicy: "no-user-gesture-required",
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);

  const wc = win.webContents;
  wc.setUserAgent(`${wc.getUserAgent()} RosinApp/Windows Rosin/${app.getVersion()}`);   // the version, shown at the bottom of ⋯
  wc.setWindowOpenHandler(({ url }) => { if (!isRosinUrl(url)) shell.openExternal(url); return { action: "deny" }; });
  // Rosin's Spotify sign-in runs in the PC's own browser, so "Continue with Google" works; Spotify's answer comes back
  // through rosin://spotify-callback (finishSpotify below).
  wc.on("will-navigate", (e, url) => {
    if (isRosinSpotifyAuthorize(url)) { e.preventDefault(); shell.openExternal(url); return; }
    if (!isRosinUrl(url) && !isSpotifySignIn(url)) { e.preventDefault(); shell.openExternal(url); }
  });
  wc.on("dom-ready", () => wc.insertCSS(fs.readFileSync(path.join(__dirname, "desktop.css"), "utf8")));
  wc.on("did-fail-load", (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;   // -3 is an aborted load, not a failure
    const html = `<body style="margin:0;background:#0d130b;color:#f3dcc0;font:15px/1.5 system-ui,sans-serif;display:flex;height:100vh;align-items:center;justify-content:center;text-align:center">
      <div style="padding:20px"><p style="font-size:18px;margin:0 0 6px">Rosin can't load right now.</p>
      <p style="opacity:.75;margin:0 0 16px">Check this PC's internet. It tries again by itself.<br><small>${String(desc).replace(/</g, "&lt;")}</small></p></div></body>`;
    wc.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(START_URL); }, 15000);
  });

  const remember = () => {
    if (win.isMinimized() || win.isMaximized() || !win.isVisible()) return;
    settings.appBounds = win.getBounds(); saveSettings();
  };
  win.on("moved", remember);
  win.on("resized", remember);
  // Closing or minimising the app goes back to just Rosin; Rosin keeps running (Quit is in the tray).
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); setBuddy(true); } });
  win.on("minimize", () => { if (!quitting) setTimeout(() => setBuddy(true), 0); });
  win.on("show", refreshTray);
  win.on("hide", refreshTray);
  win.loadURL(START_URL);

  // ---------- just Rosin ----------
  buddy = new BrowserWindow({
    ...buddyBounds(),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    focusable: false,          // clicking Rosin never takes the focus from what you're doing
    alwaysOnTop: true,
    show: false,
    title: "Rosin",
    icon: icon(),
    webPreferences: {
      preload: path.join(__dirname, "buddy-preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  buddy.setAlwaysOnTop(true, "floating");
  buddy.setIgnoreMouseEvents(true, { forward: true });   // clicks go through, except on Rosin (see "over")
  buddy.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  buddy.webContents.on("will-navigate", (e) => e.preventDefault());
  buddy.on("close", (e) => { if (!quitting) { e.preventDefault(); buddy.hide(); } });
  buddy.loadFile(path.join(__dirname, "buddy.html"));
  buddy.once("ready-to-show", () => applyMode(false));
  buddy.on("move", aimEye);
  buddy.on("show", aimEye);
  for (const ev of ["display-metrics-changed", "display-added", "display-removed"]) screen.on(ev, aimEye);
}

/** Just Rosin's eye looks toward the middle of the screen it's on (buddy.js turns it). */
function aimEye() {
  if (!buddy || buddy.isDestroyed() || puppet.on) return;   // playing Slay the Spire, Rosin looks where it's going
  const b = buddy.getBounds(), a = screen.getDisplayMatching(b).workArea;
  // Rosin is 150 px square at the bottom middle of its window; the eye is a little right of and below its centre.
  // The small orb: its middle.
  const ex = settings.mini ? b.x + miniOrb.x + MINI / 2 : b.x + b.width / 2 + 0.0748 * 150;
  const ey = settings.mini ? b.y + miniOrb.y + MINI / 2 : b.y + b.height - 6 - 150 + 0.5736 * 150;
  let x = (a.x + a.width / 2 - ex) / (a.width / 2), y = (a.y + a.height / 2 - ey) / (a.height / 2);
  const len = Math.hypot(x, y);
  if (len > 1) { x /= len; y /= len; }
  buddy.webContents.send("rosin-gaze", { x, y });
}

function page(js) {
  if (!win || win.isDestroyed()) return Promise.resolve();
  return win.webContents.executeJavaScript(js, true).catch(() => {});
}

// ---------- the stream window, for OBS ----------
// Tall, 9:16, like Rosin's spots on stream (the sudoku scene's is 225x400). Sheamus, Dec 6: "Make it open tall". The
// sizes are the inside of the window, the part OBS captures, and it stays 9:16 when dragged bigger or smaller.
const STREAM = [405, 720], STREAM_RATIO = 9 / 16, STREAM_MIN_H = 400;
function streamUrl() {
  const u = new URL(START_URL);
  u.searchParams.set("view", "stream");
  if (settings.streamBg === "green") u.searchParams.set("bg", "green");
  if (!settings.streamSubs) u.searchParams.set("subs", "0");
  return u.href;
}
// Where it was last (its spot) and how tall its inside was. A window saved by 1.5.0 or older (540x720 by default) keeps
// its spot and height and becomes 9:16.
function streamBounds() {
  const s = settings.streamBounds, a = screen.getPrimaryDisplay().workArea;
  const spot = s && onScreen(s) ? { x: s.x, y: s.y } : { x: a.x + 40, y: a.y + 40 };
  let h = Math.round(settings.streamHeight || (s && s.height >= 300 ? s.height : STREAM[1]));
  h = Math.max(STREAM_MIN_H, Math.min(h, a.height - 60));
  return { ...spot, width: Math.round(h * STREAM_RATIO), height: h };
}
function openStream(show = true) {
  if (streamWin && !streamWin.isDestroyed()) {
    if (show) { if (streamWin.isMinimized()) streamWin.restore(); streamWin.showInactive(); }
    return;
  }
  streamWin = new BrowserWindow({
    ...streamBounds(), useContentSize: true, minWidth: Math.round(STREAM_MIN_H * STREAM_RATIO), minHeight: STREAM_MIN_H, show: false,
    title: "Rosin – Stream", icon: icon(), autoHideMenuBar: true,
    backgroundColor: settings.streamBg === "green" ? "#00b140" : "#0d130b",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, partition: "persist:rosin",
      backgroundThrottling: false, spellcheck: false },
  });
  streamWin.setMenuBarVisibility(false);
  streamWin.setAspectRatio(STREAM_RATIO);   // the inside stays 9:16 while it's resized
  const wc = streamWin.webContents;
  wc.setUserAgent(`${wc.getUserAgent()} RosinApp/Windows Rosin/${app.getVersion()}`);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e, url) => { if (!isRosinUrl(url)) e.preventDefault(); });
  wc.on("page-title-updated", (e) => e.preventDefault());   // OBS finds it by this title
  wc.on("did-fail-load", (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) setTimeout(() => { if (streamWin && !streamWin.isDestroyed()) streamWin.loadURL(streamUrl()); }, 15000); });
  const remember = () => { if (!streamWin.isMinimized() && streamWin.isVisible()) { settings.streamBounds = streamWin.getBounds(); settings.streamHeight = streamWin.getContentSize()[1]; saveSettings(); } };
  streamWin.on("moved", remember); streamWin.on("resized", remember);
  streamWin.on("close", (e) => { if (!quitting) { e.preventDefault(); streamWin.hide(); settings.stream = false; saveSettings(); refreshTray(); } });
  streamWin.once("ready-to-show", () => { if (settings.stream) streamWin.showInactive(); });
  streamWin.loadURL(streamUrl());
}
function setStream(on) {
  settings.stream = !!on; saveSettings();
  if (on) openStream(true); else if (streamWin && !streamWin.isDestroyed()) streamWin.hide();
  refreshTray();
}
function restyleStream() {
  saveSettings();
  if (streamWin && !streamWin.isDestroyed()) { streamWin.setBackgroundColor(settings.streamBg === "green" ? "#00b140" : "#0d130b"); streamWin.loadURL(streamUrl()); }
  refreshTray();
}

// ---------- just Rosin, or the app ----------
function applyMode(focus) {
  if (!win || !buddy || win.isDestroyed() || buddy.isDestroyed()) return;
  if (hidden) { win.hide(); buddy.hide(); refreshTray(); return; }
  if (settings.buddy) {
    win.hide();
    placeBuddy();
    buddy.showInactive();
  } else {
    if (!puppet.on) buddy.hide();                    // playing Slay the Spire, Rosin stays out over the game
    if (win.isMinimized()) win.restore();
    if (focus) { win.show(); win.focus(); } else win.showInactive();
  }
  refreshTray();
}
function setBuddy(on, focus = true) {
  hidden = false;
  settings.buddy = !!on; saveSettings(); applyMode(focus);
}
function openApp() {
  setBuddy(false);
  page(`(() => { const b = document.getElementById("say-text"); if (b) b.focus(); return true; })()`);
}

/** Minimizes just-Rosin to the small orb, or back to full size. now: also leave the app for it (tray, hotkey, orb menu). */
function setMini(on, now = true) {
  settings.mini = !!on; miniGrown = false; saveSettings();
  if (now && on && (!settings.buddy || hidden)) { setBuddy(true, false); }
  else applyMode(false);
  if (win && !win.isDestroyed()) win.webContents.send("rosin-mini", settings.mini);   // the page's ⋯ switch follows
  refreshTray();
}
const toggleMini = () => setMini(!settings.mini);

const rosinShowing = () => !hidden && ((settings.buddy ? buddy : win)?.isVisible() || false);
function showRosin(focus = true) { hidden = false; applyMode(focus); }
function toggleRosin() { if (rosinShowing()) { hidden = true; applyMode(false); } else showRosin(); }

function talk() {
  if (!rosinShowing()) showRosin(false);
  page(`window.RosinBrain && window.RosinBrain.micStart(); true`);
}
function typeToRosin() { openApp(); }

function setSize(name) {
  settings.size = name;
  settings.appBounds = null;   // the app opens at this size
  const b = appBounds();
  win.setBounds(b);
  settings.appBounds = b;
  saveSettings(); refreshTray();
}

function refreshTray() {
  if (!tray) return;
  const startup = app.getLoginItemSettings().openAtLogin;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: rosinShowing() ? "Hide Rosin\tCtrl+Alt+R" : "Show Rosin\tCtrl+Alt+R", click: toggleRosin },
    { label: "Talk to Rosin\tCtrl+Alt+T", click: talk },
    { label: "Type to Rosin\tCtrl+Alt+Y", click: typeToRosin },
    { label: "Minimize Rosin (small orb, still talks)\tCtrl+Alt+M", type: "checkbox", checked: !!settings.mini, click: (m) => setMini(m.checked) },
    { type: "separator" },
    { label: "Keep the app on top", type: "checkbox", checked: settings.onTop, click: (m) => {
        settings.onTop = m.checked; win.setAlwaysOnTop(m.checked, "floating"); saveSettings(); } },
    { label: "Open the app\tCtrl+Alt+Y", click: openApp },
    { label: "Just Rosin on the desktop", type: "checkbox", checked: !!settings.buddy, click: (m) => setBuddy(m.checked) },
    { type: "separator" },
    { label: "Stream window for OBS", type: "checkbox", checked: !!settings.stream, click: (m) => setStream(m.checked) },
    { label: "Stream background", submenu: [
        { label: "Dark grove", type: "radio", checked: settings.streamBg !== "green", click: () => { settings.streamBg = "grove"; restyleStream(); } },
        { label: "Green (for Chroma Key)", type: "radio", checked: settings.streamBg === "green", click: () => { settings.streamBg = "green"; restyleStream(); } },
      ] },
    { label: "Subtitles in the stream window", type: "checkbox", checked: settings.streamSubs !== false, click: (m) => { settings.streamSubs = m.checked; restyleStream(); } },
    { type: "separator" },
    { label: "Record games for clips (off stream)", type: "checkbox", checked: settings.replay !== false, click: (m) => REPLAY.setOn(m.checked) },
    { type: "separator" },
    { label: "App size", submenu: Object.keys(SIZES).map((n) => ({ label: n, type: "radio", checked: settings.size === n, click: () => setSize(n) })) },
    { label: "Start with Windows", type: "checkbox", checked: startup, click: (m) => {
        app.setLoginItemSettings({ openAtLogin: m.checked }); refreshTray(); } },
    { type: "separator" },
    { label: "Reload Rosin", click: () => { win.loadURL(START_URL); if (streamWin && !streamWin.isDestroyed()) streamWin.loadURL(streamUrl()); } },
    { label: "Open in browser", click: () => shell.openExternal(`https://${HOST}/rosin/`) },
    { type: "separator" },
    { label: "Quit Rosin", click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------- what the app window's little bar asks for (preload.js) ----------
ipcMain.on("rosin-desktop", (e, what) => {
  if (!win || e.sender !== win.webContents) return;
  if (what === "pin") { settings.onTop = !settings.onTop; win.setAlwaysOnTop(settings.onTop, "floating"); saveSettings(); refreshTray(); }
  else if (what === "buddy") setBuddy(true);
  else if (what === "menu") buddyMenu();
  else if (what === "ready") greetSoon();
  else if (what === "stream") setStream(true);
  else if (what === "mini-on") setMini(true, false);    // ⋯ → Settings → General: takes effect when the app closes
  else if (what === "mini-off") setMini(false, false);
});
ipcMain.handle("rosin-desktop-state", (e) => (win && e.sender === win.webContents ? { onTop: settings.onTop, buddy: settings.buddy, mini: !!settings.mini } : null));

// What Rosin is doing (face, words, talking), from the page to just-Rosin on the desktop.
let lastState = {};
ipcMain.on("rosin-state", (e, s) => {
  if (!win || e.sender !== win.webContents || !s || typeof s !== "object") return;
  lastState = {
    face: String(s.face || "normal").slice(0, 20), subs: String(s.subs || "").slice(-600),
    talking: !!s.talking, thinking: !!s.thinking, loading: !!s.loading, busy: !!s.busy, listening: !!s.listening, heard: !!s.heard,
    music: cleanMusic(s.music), musicBarOff: !!settings.musicBarOff, quiet: !!s.quiet, chests: cleanChests(s.chests),
  };
  if (buddy && !buddy.isDestroyed()) buddy.webContents.send("rosin-state", lastState);
});

// ---------- Rosin for an OBS browser source (rosin/rosin-mirror.js ?from=app) ----------
// Server-sent events on 127.0.0.1 only: each message is one of the page's stream-window messages ({ m, a }). A browser
// source that connects (or asks with POST /hello) gets a fresh picture of Rosin straight away.
const OBS_PORT = 8796;
const OBS_ORIGINS = new Set([`https://${HOST}`, ...(process.env.ROSIN_OBS_ORIGIN ? [process.env.ROSIN_OBS_ORIGIN] : [])]);
const obsClients = new Set();
const askSnap = () => { if (win && !win.isDestroyed()) win.webContents.send("rosin-mirror-hello"); };
function obsSend(m, a) {
  if (!obsClients.size) return;
  let line; try { line = JSON.stringify({ m: String(m).slice(0, 30), a: a.slice(0, 4) }); } catch { return; }
  if (line.length > 20000) return;
  for (const res of obsClients) { try { res.write(`data: ${line}\n\n`); } catch {} }
}
ipcMain.on("rosin-mirror", (e, d) => {
  if (!win || e.sender !== win.webContents || !d || typeof d.m !== "string" || !Array.isArray(d.a)) return;
  obsSend(d.m, d.a);
});
function startObsServer() {
  const http = require("http");
  const srv = http.createServer((req, res) => {
    const origin = req.headers.origin || "";
    // Only this PC's own address (a web page that renames itself to 127.0.0.1 still sends its own name as Host).
    const host = String(req.headers.host || "");
    const ok = (host === `127.0.0.1:${OBS_PORT}` || host === `localhost:${OBS_PORT}`) && (!origin || OBS_ORIGINS.has(origin));
    if (ok && origin) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST"); res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const url = (req.url || "").split("?")[0];
    if (!ok) { res.writeHead(403); return res.end(); }
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    if (req.method === "GET" && url === "/mirror") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 3000\n\n");
      obsClients.add(res);
      const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 15000);
      req.on("close", () => { clearInterval(ping); obsClients.delete(res); });
      askSnap();
      try { res.write(`data: ${JSON.stringify({ m: "spire", a: [{ ...obsSpire, ms: 0, tap: false }] })}\n\n`); } catch {}
      return;
    }
    if (req.method === "POST" && url === "/hello") { req.resume(); askSnap(); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  });
  srv.on("error", (err) => console.log("Rosin OBS source: can't use port", OBS_PORT, String(err && err.code || err)));
  srv.listen(OBS_PORT, "127.0.0.1");
}

// Fortnite's chest count (rosin/rosin-fortnite.js), shown in a small badge beside just-Rosin and the small orb.
function cleanChests(c) {
  if (!c || typeof c !== "object") return null;
  const n = (v) => Math.max(0, Math.min(9999, Math.floor(Number(v) || 0)));
  return { on: !!c.on, match: n(c.match), stream: n(c.stream), best: n(c.best) };
}
// The song Spotify has on in the app (rosin-spotify.js, window.RosinMusic.now()), for the glow and the music bar.
function cleanMusic(m) {
  if (!m || typeof m !== "object" || !m.title) return null;
  const color = /^#[0-9a-f]{6}$/i.test(String(m.color || "")) ? String(m.color) : "";
  return { title: String(m.title).slice(0, 200), by: String(m.by || "").slice(0, 200), playing: !!m.playing,
           liked: !!m.liked, canLike: !!m.canLike, color };
}
// Hiding the music bar sticks, across songs and restarts, until it's shown again from the same menu.
function toggleMusicBar() {
  settings.musicBarOff = !settings.musicBarOff; saveSettings();
  lastState = { ...lastState, musicBarOff: settings.musicBarOff };
  if (buddy && !buddy.isDestroyed()) buddy.webContents.send("rosin-buddy-music-bar", settings.musicBarOff);
}
// The music bar's buttons, run in the app window, where Spotify plays.
const MUSIC_CMDS = new Set(["prev", "toggle", "next", "like"]);
ipcMain.on("rosin-buddy-music", (e, cmd) => {
  if (!buddy || e.sender !== buddy.webContents || !MUSIC_CMDS.has(cmd)) return;
  page(`window.RosinMusic && window.RosinMusic.cmd(${JSON.stringify(cmd)}); true`);
});

// ---------- just Rosin: right-click ----------
function buddyMenu() {
  Menu.buildFromTemplate([
    ...(settings.mini ? [{ label: "Full size Rosin\tCtrl+Alt+M", click: () => setMini(false) }] : []),
    { label: "Open the app", click: openApp },
    { label: "Talk to Rosin\tCtrl+Alt+T", click: talk },
    ...(settings.mini ? [] : [{ label: "Minimize Rosin (small orb, still talks)\tCtrl+Alt+M", click: () => setMini(true) }]),
    ...(lastState.music ? [{ label: settings.musicBarOff ? "Show the music controls" : "Hide the music controls", click: toggleMusicBar }] : []),
    { type: "separator" },
    { label: "Close Rosin (bring it back from the tray icon or Ctrl+Alt+R)", click: () => { hidden = true; applyMode(false); } },
    { label: "Quit Rosin", click: () => { quitting = true; app.quit(); } },
  ]).popup({ window: buddy });
}

// ---------- just Rosin: the mouse ----------
let dragFrom = null;
ipcMain.on("rosin-buddy", (e, what) => {
  if (!buddy || e.sender !== buddy.webContents) return;
  if (what === "ready") { buddy.webContents.send("rosin-state", { ...lastState, musicBarOff: !!settings.musicBarOff }); placeBuddy(); }
  // take the mouse only while it's over Rosin, so clicks everywhere else reach the desktop
  else if (what === "over") buddy.setIgnoreMouseEvents(false);
  else if (what === "out") buddy.setIgnoreMouseEvents(true, { forward: true });
  else if (what === "drag-start") { dragFrom = buddy.getPosition(); puppetHold(); }
  else if (what === "drag-end") {
    dragFrom = null; const [x, y] = buddy.getPosition();
    if (settings.mini) settings.miniPos = { x: x + miniOrb.x + MINI / 2, y: y + miniOrb.y + MINI / 2 };
    else settings.buddyPos = { x, y };
    saveSettings();
  }
  else if (what === "open") openApp();
  else if (what === "menu") buddyMenu();
  else if (what === "talk") talk();                 // a click on the small orb
  else if (what === "full") setMini(false);
  // The small orb shows Rosin's words (voice off): its window grows to fit them, the orb staying put.
  else if ((what === "grow" || what === "shrink") && settings.mini && !dragFrom) {
    const g = what === "grow";
    if (g !== miniGrown) { miniGrown = g; placeBuddy(); }
  }
});
ipcMain.on("rosin-buddy-drag", (e, dx, dy) => {
  if (!buddy || e.sender !== buddy.webContents || !dragFrom) return;
  buddy.setPosition(Math.round(dragFrom[0] + dx), Math.round(dragFrom[1] + dy));
});

// ---------- Rosin plays Slay the Spire: just-Rosin flies over the game and acts out each move ----------
// Sheamus, Dec 15: "Make your avatar float around the screen and play the game". The page (rosin/rosin-spire.js) hears
// each move the laptop's gate makes in Rosin's run and passes it here; spire-moves.js says where on the game's window
// that is (the card in the hand, the monster it hits, End Turn, the card or path it picks). Just-Rosin flies there,
// looks where it's going, and gives a little tap. Between moves it drifts over the game; a while after the last move
// it flies back to its own spot. Drag it, and it stays where it's put for a little while. It never clicks anything:
// the gate plays the game; this is Rosin acting it out where viewers can see.
const SPIRE = require("./spire-moves.js");
let spireRect = null, spireRectAt = 0;
const puppet = { on: false, shown: false, lastAt: 0, holdUntil: 0, timer: null, queue: [], flying: false, idleTimer: null };
/** The game's picture on the screen, in the app's units: from the hidden PowerShell, else the whole main screen. */
function spireArea() {
  if (spireRect && Date.now() - spireRectAt < 30000) {
    let r = spireRect;
    try { if (process.platform === "win32") r = screen.screenToDipRect(null, spireRect); } catch {}
    // Only a spot that's mostly on a screen: else the whole screen nearest it (never somewhere Rosin can't be seen)
    const d = screen.getDisplayMatching(r).bounds;
    const w = Math.min(r.x + r.width, d.x + d.width) - Math.max(r.x, d.x), h = Math.min(r.y + r.height, d.y + d.height) - Math.max(r.y, d.y);
    if (w > 0 && h > 0 && w * h >= 0.5 * r.width * r.height) return r;
    return d;
  }
  return screen.getPrimaryDisplay().bounds;
}
/** A point for Rosin's middle, kept on the screen it's over with all of Rosin showing. */
function onScreenPoint(x, y) {
  const a = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).bounds;
  const half = 80;   // Rosin is 150 px: its middle stays this far from every edge
  return { x: Math.min(Math.max(x, a.x + half), a.x + a.width - half), y: Math.min(Math.max(y, a.y + half + 40), a.y + a.height - half) };
}
// The OBS overlay (rosin-mirror.js ?view=stream&from=app&bg=clear&spire=1): a see-through page the size of the game,
// over the game in OBS, where Rosin flies the same way. OBS's Game or Window Capture never shows just-Rosin's own
// window, so this is what viewers see. Spots go as parts of the game's picture (0 to 1), whatever its size.
let obsSpire = { on: false, x: 0.5, y: 0.35, ms: 0, tap: false };
function obsSpireSend(p) {
  obsSpire = { ...obsSpire, ...p };
  obsSend("spire", [obsSpire]);
}
// Rosin plays along whether the app window is open or Rosin is the small orb: it comes out at full size over the game
// while it plays, and goes back to how it was a while after the last move. Only "Hide Rosin" keeps it away.
const puppetCan = () => buddy && !buddy.isDestroyed() && !hidden && !dragFrom && Date.now() >= puppet.holdUntil;
function puppetShow() {
  if (puppet.on) return;
  puppet.shown = settings.mini || !buddy.isVisible();   // brought out for the game: put back after
  if (settings.mini) {
    const b = buddy.getBounds();
    buddy.setBounds({ x: b.x, y: b.y, width: BUDDY[0], height: BUDDY[1] });
    buddy.webContents.send("rosin-mini-layout", { mini: false });
  }
  if (!buddy.isVisible()) buddy.showInactive();
}
function puppetDone() {
  puppet.on = false;
  obsSpireSend({ on: false, tap: false, ms: 0 });
  const was = puppet.shown; puppet.shown = false;
  if (!buddy || buddy.isDestroyed()) return;
  if (settings.buddy && !settings.mini && !was) {   // its own spot, flown back to
    if (puppetCan()) { const h = buddyBounds(); puppet.queue = [{ x: h.x + BUDDY[0] / 2, y: h.y + BUDDY[1] - RIG_UP + 40, ms: 900 }]; puppetNext(); setTimeout(aimEye, 1000); }
    return;
  }
  applyMode(false);                                  // the app window or the small orb, as before
}
function puppetHold() {
  puppet.holdUntil = Date.now() + 20000; puppet.queue = [];
  clearInterval(puppet.timer); puppet.timer = null; puppet.flying = false;
}
// Rosin's middle is 150 px square, 80 px up from the bottom of its window, in the middle across.
const RIG_UP = 80 + 75;
/** Fly Rosin's middle to (x, y) in ms, then call done. It looks the way it's going. */
function flyTo(x, y, ms, done) {
  ({ x, y } = onScreenPoint(x, y));
  const b = buddy.getBounds();
  const from = { x: b.x, y: b.y }, to = { x: Math.round(x - BUDDY[0] / 2), y: Math.round(y - (BUDDY[1] - RIG_UP) - 40) };   // a little above the spot, not on it
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1;
  buddy.webContents.send("rosin-gaze", { x: dx / len, y: Math.max(-1, Math.min(1, dy / len + 0.35)) });
  const t0 = Date.now();
  clearInterval(puppet.timer);
  puppet.timer = setInterval(() => {
    if (!buddy || buddy.isDestroyed()) { clearInterval(puppet.timer); return; }
    const k = Math.min(1, (Date.now() - t0) / Math.max(1, ms)), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    buddy.setPosition(Math.round(from.x + dx * e), Math.round(from.y + dy * e));
    if (k >= 1) { clearInterval(puppet.timer); puppet.timer = null; done(); }
  }, 16);
}
function puppetNext() {
  const p = puppet.queue.shift();
  if (!p || !puppetCan()) { puppet.flying = false; return; }
  puppet.flying = true;
  if (puppet.on) {
    const a = spireArea();
    obsSpireSend({ on: true, x: Math.min(1, Math.max(0, (p.x - a.x) / a.width)), y: Math.min(1, Math.max(0, (p.y - a.y) / a.height)), ms: p.ms, tap: false });
  }
  flyTo(p.x, p.y, p.ms, () => {
    if (p.tap && puppet.on) obsSpireSend({ tap: true, ms: 0 });
    if (p.tap && buddy && !buddy.isDestroyed()) buddy.webContents.send("rosin-spire-tap");
    puppetNext();
  });
}
function puppetIdle() {
  clearTimeout(puppet.idleTimer);
  puppet.idleTimer = setTimeout(() => {
    if (!puppet.on) return;
    if (Date.now() - puppet.lastAt > 30000) { puppetDone(); return; }   // no moves for a while: back to how it was
    if (!puppet.flying && puppetCan() && Date.now() - puppet.lastAt > 1500) { puppet.queue = [SPIRE.idleSpot(spireArea())]; puppetNext(); }
    puppetIdle();
  }, 2600);
}
ipcMain.on("rosin-spire-move", (e, raw) => { if (win && e.sender === win.webContents) spireMove(raw); });
function spireMove(raw) {
  const mv = SPIRE.clean(raw);
  if (!mv || !puppetCan()) return;
  const pts = SPIRE.path(mv, spireArea());
  if (!pts.length) return;
  puppetShow();
  puppet.on = true; puppet.lastAt = Date.now();
  puppet.queue = pts;                 // a new move takes over from whatever was still going
  clearInterval(puppet.timer); puppet.timer = null;
  puppetNext(); puppetIdle();
}
// The self-check (ROSIN_SPIRE_TEST=1, run on Linux and Windows in .github/workflows/rosin-apps.yml): a pretend game
// window, a few moves as the page would pass them, and where just-Rosin ends up after each. Nothing real is played.
if (process.env.ROSIN_SPIRE_TEST) app.whenReady().then(() => setTimeout(async () => {
  let ok = 0, bad = 0;
  const check = (c, name, x = "") => { c ? ok++ : bad++; console.log(`ROSIN-SPIRE ${c ? "PASS" : "FAIL"} ${name} ${c ? "" : JSON.stringify(x)}`); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    settings.buddy = true; settings.mini = false; hidden = false; applyMode(false); await wait(1500);
    const d = screen.getPrimaryDisplay().bounds;
    // a pretend game window that fits the screen (Windows CI's screen is small), away from the edges
    const gw = Math.min(1200, d.width - 200), gh = Math.round(gw * 9 / 16);
    const game0 = { x: d.x + 100, y: d.y + 50, width: gw, height: Math.min(gh, d.height - 150) };
    spireRect = { ...game0 }; spireRectAt = Date.now();
    const area = spireArea();
    const mid = () => { const b = buddy.getBounds(); return { x: b.x + BUDDY[0] / 2, y: b.y + BUDDY[1] - RIG_UP }; };
    const home = mid();
    let taps = 0;
    buddy.webContents.on("ipc-message", () => {});
    const sent = buddy.webContents.send.bind(buddy.webContents);
    buddy.webContents.send = (ch, ...a) => { if (ch === "rosin-spire-tap") taps++; return sent(ch, ...a); };
    // a card from a hand of five, onto the second of two monsters
    spireMove({ screen: "NONE", cmd: "play 1 1", hand: 5, foes: [true, true], card: { type: "ATTACK" } });
    await wait(900);
    let m = mid();
    check(m.x > area.x + area.width * 0.7 && m.y < area.y + area.height * 0.6 && m.y > area.y, "a card played on the right-hand monster ends over that monster", { m, area });
    check(taps === 2, "it taps on the card and on the monster", taps);
    spireMove({ screen: "NONE", cmd: "end", hand: 0, foes: [true, true] });
    await wait(700);
    m = mid();
    check(m.x > area.x + area.width * 0.75 && m.y > area.y + area.height * 0.55, "End Turn: bottom right of the game", { m, area });
    spireMove({ screen: "MAP", cmd: "choose 0", count: 2, cols: [0, 5] });
    await wait(700);
    m = mid();
    check(m.x < area.x + area.width * 0.45, "the first path on the map is on the left", { m, area });
    spireMove({ screen: "NONE", cmd: "play 99", hand: "x", foes: "nope", junk: { a: 1 } });
    await wait(700);
    m = mid();
    check(m.x >= area.x && m.x <= area.x + area.width && m.y >= area.y && m.y <= area.y + area.height, "an odd move from the page still keeps Rosin over the game", { m, area });
    buddy.webContents.send = sent;
    puppetHold(); puppet.holdUntil = 0;
    spireMove({ screen: "NONE", cmd: "end" });
    await wait(100);
    check(puppet.on === true, "dragging Rosin away pauses it only for a while");
    puppet.lastAt = Date.now() - 31000; puppetIdle();
    await wait(4200);
    const back = mid();
    check(Math.abs(back.x - home.x) < 40 && Math.abs(back.y - home.y) < 60 && !puppet.on, "a while after the last move it goes back to its own spot", { back, home });
    // With the app window open, Rosin still comes out and plays, then goes away again
    setBuddy(false, false); await wait(800);
    check(!buddy.isVisible() && win.isVisible(), "the app window open: just-Rosin is away", buddy.isVisible());
    spireMove({ screen: "NONE", cmd: "end", hand: 0, foes: [true] }); await wait(700);
    m = mid();
    check(buddy.isVisible() && m.x > area.x + area.width * 0.75, "the app window open: Rosin still comes out and plays over the game", { vis: buddy.isVisible(), m });
    puppet.lastAt = Date.now() - 31000; puppetIdle(); await wait(3200);
    check(!buddy.isVisible() && win.isVisible() && !puppet.on, "then goes away again, leaving the app window as it was", { vis: buddy.isVisible() });
    // As the small orb: full size while it plays, the orb again after
    setBuddy(true, false); settings.mini = true; placeBuddy(); await wait(800);
    const orb = buddy.getBounds();
    spireMove({ screen: "NONE", cmd: "end", hand: 0, foes: [true] }); await wait(700);
    check(buddy.getBounds().width === BUDDY[0] && buddy.isVisible(), "the small orb: Rosin plays at full size", buddy.getBounds());
    puppet.lastAt = Date.now() - 31000; puppetIdle(); await wait(3200);
    check(buddy.getBounds().width === orb.width && !puppet.on, "then it's the small orb again", { now: buddy.getBounds(), orb });
    settings.mini = false; placeBuddy(); await wait(500);
    // Never off the screen: a potion at the very top of a game that fills the screen, and a game window mostly off it
    const whole = (mm) => mm.x - 75 >= d.x && mm.x + 75 <= d.x + d.width && mm.y - 75 >= d.y && mm.y + 75 <= d.y + d.height;
    spireRect = { x: d.x, y: d.y, width: d.width, height: d.height }; spireRectAt = Date.now();
    spireMove({ screen: "NONE", cmd: "potion use 0", foes: [true] }); await wait(900);
    check(whole(mid()), "a potion at the top of the screen: all of Rosin stays on the screen", { m: mid(), d });
    spireRect = { x: d.x + d.width - 120, y: d.y + d.height - 90, width: 1200, height: 675 }; spireRectAt = Date.now();
    check(spireArea().width === d.width, "a game spot mostly off the screen: Rosin uses the whole screen instead", spireArea());
    spireMove({ screen: "NONE", cmd: "end", hand: 0, foes: [true] }); await wait(900);
    check(whole(mid()), "and stays on the screen", { m: mid(), d });
    // The OBS overlay hears where Rosin goes, as parts of the game's picture
    spireRect = { ...game0 }; spireRectAt = Date.now();
    const heard = [];
    await new Promise((res) => {
      const rq = require("http").get({ host: "127.0.0.1", port: OBS_PORT, path: "/mirror" }, (r) => {
        r.setEncoding("utf8");
        r.on("data", (c) => { for (const l of c.split("\n")) if (l.startsWith("data: ")) { try { const j = JSON.parse(l.slice(6)); if (j.m === "spire") heard.push(j.a[0]); } catch {} } });
        setTimeout(() => { spireMove({ screen: "NONE", cmd: "end", hand: 0, foes: [true] }); }, 300);
        setTimeout(() => { rq.destroy(); res(); }, 1500);
      });
      rq.on("error", res);
    });
    const end = heard.find((h) => h && h.on && h.x > 0.8 && h.y > 0.7 && h.y < 0.9);
    check(!!end && heard.some((h) => h.tap), "the OBS overlay hears End Turn, bottom right of the game, and the tap", heard);
    puppet.lastAt = Date.now() - 31000; puppetIdle(); await wait(3200);
  } catch (e) { bad++; console.log("ROSIN-SPIRE FAIL", e.stack); }
  console.log(`ROSIN-SPIRE RESULT ${ok} passed, ${bad} failed`);
  quitting = true; app.quit();
}, 3000));

// ---------- Rosin speaks up by itself soon after starting, instead of waiting minutes ----------
let greeted = false;
function greetSoon() {
  if (greeted) return;
  let tries = 0;
  const check = () => {
    if (greeted || !win || win.isDestroyed()) return;
    page(`(document.getElementById("status")?.textContent || "").startsWith("Ready")`).then((ready) => {
      if (ready) {
        greeted = true;
        setTimeout(() => page(`window.RosinBrain && window.RosinBrain.settings.chatter && window.RosinBrain.chatterNow(); true`), 12000);
      } else if (++tries < 120) setTimeout(check, 5000);
    });
  };
  setTimeout(check, 3000);
}

// ---------- picking the window Rosin watches (picker.html) ----------
let picking = null;
async function pickWindow() {
  if (picking) { if (picking.win && !picking.win.isDestroyed()) { picking.win.show(); picking.win.focus(); } return null; }   // one picker at a time; a second ask is turned down
  picking = { win: null };   // taken at once, so a second tap while the list loads doesn't open a second picker
  let sources = [];
  try {
    sources = await Promise.race([
      desktopCapturer.getSources({ types: ["window", "screen"], thumbnailSize: { width: 400, height: 250 }, fetchWindowIcons: false }),
      new Promise((_, no) => setTimeout(() => no(new Error("the window list took too long")), 15000)),
    ]);
  } catch { picking = null; return null; }
  const own = new Set([win, buddy, streamWin].filter((w) => w && !w.isDestroyed()).map((w) => w.getMediaSourceId()));
  const list = sources.filter((s) => !own.has(s.id) && (s.id.startsWith("screen:") || s.name))
    .sort((a, b) => (/sudoku/i.test(b.name) - /sudoku/i.test(a.name)) || (a.id.startsWith("screen:") - b.id.startsWith("screen:")));
  if (!list.length) { picking = null; return null; }
  const parent = win && !win.isDestroyed() && win.isVisible() ? win : null;
  const pw = new BrowserWindow({
    width: 900, height: 640, minWidth: 420, minHeight: 420, parent: parent || undefined, modal: false, show: false, alwaysOnTop: true,
    title: "Share a window with Rosin", icon: icon(), backgroundColor: "#0d130b", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "picker-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  pw.setMenuBarVisibility(false);
  pw.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  pw.webContents.on("will-navigate", (e) => e.preventDefault());
  return new Promise((resolve) => {
    let done = false;
    const finish = (src) => {
      if (done) return; done = true; picking = null;
      ipcMain.removeHandler("rosin-picker-list"); ipcMain.removeAllListeners("rosin-picker-pick");
      if (!pw.isDestroyed()) pw.destroy();
      resolve(src || null);
    };
    picking.win = pw;
    ipcMain.handle("rosin-picker-list", (e) => e.sender === pw.webContents
      ? list.map((s) => ({ id: s.id, name: s.id.startsWith("screen:") ? (sources.filter((x) => x.id.startsWith("screen:")).length > 1 ? s.name : "Whole screen") : s.name, screen: s.id.startsWith("screen:"), thumb: s.thumbnail.isEmpty() ? "" : s.thumbnail.toDataURL() }))
      : []);
    ipcMain.on("rosin-picker-pick", (e, id) => { if (e.sender === pw.webContents) finish(list.find((s) => s.id === id)); });
    pw.on("closed", () => finish(null));
    pw.loadFile(path.join(__dirname, "picker.html"));
    // On top of Rosin's window (which may be pinned on top), so the list never hides behind it.
    pw.once("ready-to-show", () => { pw.setAlwaysOnTop(true, "pop-up-menu"); pw.show(); pw.moveTop(); pw.focus(); });
  });
}

// ---------- sharing Minecraft's or Fortnite's own window with Watch, without the picker ----------
// While Minecraft runs, rosin/rosin-minecraft.js asks once (rosin-auto-share), then asks the browser to share: that one
// ask gets Minecraft's window (its title starts "Minecraft", never the Launcher), or the main screen when the window
// can't be found, so Rosin sees his deaths and kills without him opening ⋯ → Watch. While Fortnite runs,
// rosin/rosin-fortnite.js does the same for Fortnite's window (titled "Fortnite"), so Rosin counts his chests and sees
// his kills. Only pixels, on this PC.
let autoShare = null;   // { what, until }: the next share ask within 15 s takes the game's window
// Bedrock: "Minecraft" or "Minecraft Preview". Java: "Minecraft 1.21.4", "Minecraft* 1.21.4 - Multiplayer (3rd-party Server)".
// Not a browser tab about Minecraft, and never the Launcher.
const MC_WINDOW_RX = /^minecraft(?:\s+preview)?\*?(?:\s+\d[^\s]*(?:\s+-\s+.*)?)?$/i;
const FN_WINDOW_RX = /^fortnite$/i;   // Fortnite's game window, not the Epic Games launcher or a browser tab
const BROWSER_TITLE_RX = /(?:google chrome|microsoft.? edge|firefox|opera|brave|vivaldi)$/i;
async function gameSource(what) {
  let sources = [];
  try {
    sources = await Promise.race([
      desktopCapturer.getSources({ types: ["window", "screen"], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false }),
      new Promise((_, no) => setTimeout(() => no(new Error("the window list took too long")), 15000)),
    ]);
  } catch { return null; }
  const own = new Set([win, buddy, streamWin].filter((w) => w && !w.isDestroyed()).map((w) => w.getMediaSourceId()));
  const wins = sources.filter((s) => !own.has(s.id) && !s.id.startsWith("screen:") && s.name);
  const pick = what === "minecraft" ? wins.find((s) => MC_WINDOW_RX.test(s.name.trim())) || wins.find((s) => game.minecraft === "java" && JAVA_TITLE_RX.test(s.name) && !/launcher/i.test(s.name) && !BROWSER_TITLE_RX.test(s.name.trim()))
    : what === "fortnite" ? wins.find((s) => FN_WINDOW_RX.test(s.name.trim())) : null;
  return pick || sources.find((s) => s.id.startsWith("screen:")) || null;
}
ipcMain.handle("rosin-auto-share", (e, what) => {
  if (!win || e.sender !== win.webContents) return false;
  if (!(what === "minecraft" && game.minecraft) && !(what === "fortnite" && game.fortnite)) return false;
  autoShare = { what, until: Date.now() + 15000 };
  return true;
});

// ---------- Fortnite and Minecraft: is either running? (rosin/rosin-fortnite.js keeps the chest count, ----------
// ---------- rosin/rosin-minecraft.js tells auto clips) ----------
const { execFile } = require("child_process");
const FORTNITE_RX = /^fortniteclient-win64-shipping(?:_eac_eos|_eac|_be)?\.exe$/i;
const EPIC_RX = /^epicgameslauncher\.exe$/i;
const BEDROCK_RX = /^minecraft\.windows\.exe$/i;                 // Bedrock Edition (Store / Xbox app, Preview too)
const MC_LAUNCHER_RX = /^minecraft(?:launcher)?\.exe$/i;          // the Minecraft Launcher on its own
const JAVA_RX = /^javaw?\.exe$/i;
const JAVA_TITLE_RX = /minecraft|lunar client|badlion|feather client/i;
const game = { fortnite: false, epic: false, minecraft: "", mcLauncher: false, any: null, at: 0, keys: false, clipKey: false, javaAt: 0, java: false };
const GAMES = require("./games.js");
const REPLAY = require("./replay.js");
const gameName = () => (game.any && game.any.name) || (game.minecraft ? "Minecraft" : "") || (game.fortnite ? "Fortnite" : "");
const csvNames = (out) => String(out).split(/\r?\n/).map((l) => (l.match(/^"([^"]+)"/) || [])[1] || "").filter(Boolean);
// Java Edition runs as javaw.exe like any Java program, so the window title decides. Asked for at most every 10 s,
// and only for javaw.exe / java.exe (the full list with titles is slow).
function checkJava(done) {
  if (Date.now() - game.javaAt < 10000) return done(game.java);
  game.javaAt = Date.now();
  execFile("tasklist", ["/V", "/FO", "CSV", "/NH", "/FI", "IMAGENAME eq javaw.exe"], { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 }, (err, out) => {
    const titles = err ? [] : String(out).split(/\r?\n/).map((l) => (l.match(/"([^"]*)"\s*$/) || [])[1] || "");
    const seen = titles.some((t) => JAVA_TITLE_RX.test(t));
    if (seen) { game.java = true; return done(true); }
    execFile("tasklist", ["/V", "/FO", "CSV", "/NH", "/FI", "IMAGENAME eq java.exe"], { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 }, (err2, out2) => {
      const t2 = err2 ? [] : String(out2).split(/\r?\n/).map((l) => (l.match(/"([^"]*)"\s*$/) || [])[1] || "");
      game.java = t2.some((t) => JAVA_TITLE_RX.test(t));
      done(game.java);
    });
  });
}
function checkGame() {
  if (process.platform !== "win32") return;
  execFile("tasklist", ["/FO", "CSV", "/NH"], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
    if (err) return;
    const names = csvNames(out);
    const fortnite = names.some((n) => FORTNITE_RX.test(n)), epic = names.some((n) => EPIC_RX.test(n));
    const bedrock = names.some((n) => BEDROCK_RX.test(n)), mcLauncher = names.some((n) => MC_LAUNCHER_RX.test(n));
    const javaUp = names.some((n) => JAVA_RX.test(n));
    const finish = (java) => {
      const minecraft = bedrock ? "bedrock" : java ? "java" : "";
      const changed = fortnite !== game.fortnite || epic !== game.epic || minecraft !== game.minecraft || mcLauncher !== game.mcLauncher;
      game.fortnite = fortnite; game.epic = epic; game.minecraft = minecraft; game.mcLauncher = mcLauncher;
      chestKeys(fortnite);
      clipKey(!!minecraft || fortnite || !!game.any);
      // The page hears it when it changes and every 20 seconds anyway, so the laptop knows the app is still there.
      if (changed || Date.now() - game.at > 20000) { game.at = Date.now(); sendGame(); }
    };
    if (!bedrock && javaUp) checkJava(finish);
    else { if (!javaUp) game.java = false; finish(false); }
  });
}
function sendGame() {
  if (win && !win.isDestroyed()) win.webContents.send("rosin-game", { fortnite: game.fortnite, epic: game.epic, minecraft: game.minecraft, mcLauncher: game.mcLauncher,
    any: game.any ? { name: game.any.name, store: game.any.store, exe: game.any.exe } : null });
}
// Any game: the hidden PowerShell (games.js) writes one line every 8 seconds; it's started again if it ever stops.
let gamePs = null, gamePsTries = 0, gameAnyAt = 0;
function watchGames() {
  if (process.platform !== "win32" || gamePs || quitting || process.env.ROSIN_REPLAY_TEST) return;   // the self-check pretends a game runs
  const { spawn } = require("child_process");
  const enc = Buffer.from(GAMES.PS_SCRIPT, "utf16le").toString("base64");
  let ps;
  try { ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", enc], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return; }
  gamePs = ps;
  let buf = "";
  ps.stdout.on("data", (c) => {
    buf += c.toString("utf8");
    let n;
    while ((n = buf.indexOf("\n")) >= 0) {
      const got = GAMES.parseLine(buf.slice(0, n).trim()); buf = buf.slice(n + 1);
      if (!got) continue;
      gamePsTries = 0; gameAnyAt = Date.now();
      spireRect = GAMES.spireRect(got.list); spireRectAt = Date.now();
      const g = GAMES.pickGame(got.list, got.fg);
      const was = game.any ? game.any.name : "";
      game.any = g;
      clipKey(!!game.minecraft || game.fortnite || !!g);
      if ((g ? g.name : "") !== was) { game.at = Date.now(); sendGame(); }
    }
    if (buf.length > 1e6) buf = "";
  });
  ps.on("exit", () => {
    if (gamePs === ps) gamePs = null;
    if (quitting) return;
    gamePsTries++;
    setTimeout(watchGames, Math.min(5 * 60000, 10000 * gamePsTries));
  });
  ps.on("error", () => {});
}
// No word from PowerShell for a while (stopped, or the PC slept): forget the game rather than keep the old one.
setInterval(() => { if (game.any && Date.now() - gameAnyAt > 45000) { game.any = null; clipKey(!!game.minecraft || game.fortnite); sendGame(); } }, 15000);
// The chest hotkeys are only taken while Fortnite runs, so Ctrl+Alt+C, X and N work as usual in other apps.
function chestKeys(on) {
  if (on === game.keys) return;
  game.keys = on;
  const keys = { "CommandOrControl+Alt+C": "add", "CommandOrControl+Alt+X": "undo", "CommandOrControl+Alt+N": "match" };
  for (const [k, what] of Object.entries(keys)) {
    if (on) { try { globalShortcut.register(k, () => { if (win && !win.isDestroyed()) win.webContents.send("rosin-chest", what); }); } catch {} }
    else { try { globalShortcut.unregister(k); } catch {} }
  }
}
// Ctrl+Alt+K clips the moment, only while a game runs (it's free in every other app). Minecraft's own clip says so.
function clipKey(on) {
  if (on === game.clipKey) return;
  game.clipKey = on;
  const k = "CommandOrControl+Alt+K";
  if (on) { try { globalShortcut.register(k, () => { if (win && !win.isDestroyed()) win.webContents.send("rosin-clip", game.minecraft ? "minecraft" : "game"); }); } catch {} }
  else { try { globalShortcut.unregister(k); } catch {} }
}

// ---------- the clips folder: Videos\Rosin Clips ----------
const clipsDir = () => path.join(app.getPath("videos"), "Rosin Clips");
const CLIP_FILE_RX = /^rosin-clip-[\w.-]+\.mp4$/i;
ipcMain.handle("rosin-open-clips", async (e) => {
  if (!win || e.sender !== win.webContents) return { ok: false, msg: "" };
  try {
    fs.mkdirSync(clipsDir(), { recursive: true });
    const err = await shell.openPath(clipsDir());
    return err ? { ok: false, msg: err } : { ok: true, msg: clipsDir() };
  } catch (x) { return { ok: false, msg: x.message }; }
});
ipcMain.handle("rosin-clips-dir", (e) => (win && e.sender === win.webContents ? clipsDir() : ""));

app.on("second-instance", (_e, argv) => { if (!finishSpotify(argv)) openApp(); });   // opening Rosin again opens the app

app.whenReady().then(() => {
  startObsServer();
  app.setAppUserModelId("dev.tavernworks.rosin");
  loadSettings();

  // Only tavernworks.dev gets the microphone (for talking to Rosin) and this PC's own network, for OBS WebSocket at
  // ws://127.0.0.1:4455 (⋯ → OBS), and writing (not reading) the clipboard for copy buttons. Nothing else is granted.
  const ses = session.fromPartition("persist:rosin");
  const LOCAL_NET = new Set(["local-network-access", "local-network", "loopback-network"]);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const rosin = isRosinUrl(details.requestingUrl || wc.getURL());
    if (LOCAL_NET.has(permission) || permission === "clipboard-sanitized-write") return cb(rosin);   // copy buttons (write only, never read)
    // ⋯ → Watch: the app asks "display-capture" before it hands over to setDisplayMediaRequestHandler below, which
    // shows the picker. Turning it down here meant the window list never opened ("Sharing was cancelled").
    if (permission === "display-capture") return cb(rosin && details.isMainFrame !== false && (!details.mediaTypes || details.mediaTypes.every((t) => t === "video")));
    const ok = rosin && (permission === "media" || permission === "speaker-selection");
    cb(ok && (!details.mediaTypes || details.mediaTypes.every((t) => t === "audio")));
  });
  ses.setPermissionCheckHandler((wc, permission, origin) =>
    (permission === "media" || permission === "speaker-selection" || permission === "display-capture" || permission === "clipboard-sanitized-write" || LOCAL_NET.has(permission)) && isRosinUrl(origin));
  // ⋯ → Watch → "Share the game window": Rosin's page asks to see one window, and Sheamus picks which in a big,
  // touch-friendly list (picker.html). Nothing is shared until he taps one; only tavernworks.dev can ask.
  // A clip saved from ⋯ → Clips goes straight to Videos\Rosin Clips (no Save As box); anything else downloads as usual.
  ses.on("will-download", (_e, item, wc) => {
    const name = item.getFilename();
    if (!CLIP_FILE_RX.test(name) || !isRosinUrl(wc?.getURL?.() || "")) return;
    try {
      fs.mkdirSync(clipsDir(), { recursive: true });
      let to = path.join(clipsDir(), name), n = 1;
      while (fs.existsSync(to)) to = path.join(clipsDir(), name.replace(/\.mp4$/i, ` (${++n}).mp4`));
      item.setSavePath(to);
      item.once("done", (_x, state) => { try { wc.send("rosin-clip-saved", { ok: state === "completed", file: path.basename(to), dir: clipsDir() }); } catch {} });
    } catch {}
  });
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const from = request.frame?.url || request.securityOrigin || "";
    let answered = false;
    const answer = (src) => { if (answered) return; answered = true; try { callback(src ? { video: src } : null); } catch {} };   // null: nothing picked
    if (!isRosinUrl(from) || !request.videoRequested) { answer(null); return; }
    const auto = autoShare && autoShare.until > Date.now() ? autoShare : null;
    autoShare = null;
    if (auto) { gameSource(auto.what).then(answer, () => answer(null)); return; }
    pickWindow().then(answer, () => { picking = null; answer(null); });
  });

  registerLink();
  createWindows();
  REPLAY.init({ settings, saveSettings, win: () => win, game: gameName });
  if (settings.stream) openStream(true);
  finishSpotify(process.argv);   // started by the link itself

  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", "tray.png"));
  icon.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(path.join(__dirname, "assets", "tray@2x.png")) });
  tray = new Tray(icon);
  tray.setToolTip("Rosin");
  tray.on("click", toggleRosin);
  refreshTray();

  globalShortcut.register("CommandOrControl+Alt+R", toggleRosin);
  globalShortcut.register("CommandOrControl+Alt+T", talk);
  try { globalShortcut.register("CommandOrControl+Alt+M", toggleMini); } catch {}
  globalShortcut.register("CommandOrControl+Alt+Y", typeToRosin);

  checkGame();
  setInterval(checkGame, 5000);
  watchGames();
  // A reloaded page hears at once instead of waiting for the next change.
  win.webContents.on("did-finish-load", () => setTimeout(sendGame, 1500));
});

// ---------- for the automatic check on GitHub only: the off-stream recorder (replay.js) records, then quits ----------
// A pretend game runs and the laptop's "record" is pretended too; then it checks that 10 second pieces of the screen are
// kept, that asking for a moment finishes the piece being recorded, and that stopping deletes them all.
if (process.env.ROSIN_REPLAY_TEST) app.whenReady().then(() => setTimeout(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
  let pass = 0, fail = 0;
  const ok = (c, n, x) => { c ? pass++ : fail++; console.log(c ? "ROSIN-REPLAY PASS" : "ROSIN-REPLAY FAIL", n, c ? "" : JSON.stringify(x ?? "").slice(0, 400)); };
  const pretend = () => { game.any = { name: "Test Game", store: "steam", exe: "testgame.exe" }; gameAnyAt = Date.now(); };
  pretend(); const keep = setInterval(pretend, 5000);
  try {
    ok(!!REPLAY.state().id && REPLAY.state().game === "Test Game", "it knows the game and its own id", REPLAY.state());
    REPLAY.setWant(true);
    ok(await until(() => REPLAY.state().recording, 20000), "it starts recording when asked, while a game runs", REPLAY.state());
    console.log("ROSIN-REPLAY info", JSON.stringify({ type: REPLAY.state().type, sound: REPLAY.state().sound }));
    await wait(23000); console.log("ROSIN-REPLAY info state", JSON.stringify(REPLAY.state())); REPLAY.setWant(true);
    const p = REPLAY.pieces();
    ok(p.length >= 2, "10 second pieces are kept", p);
    ok(p.every((x) => fs.statSync(path.join(REPLAY.dir(), x.name)).size > 2000 && x.end - x.start > 8000 && x.end - x.start < 12500), "each piece is a real recording, about 10 seconds", p.map((x) => [x.end - x.start, fs.statSync(path.join(REPLAY.dir(), x.name)).size]));
    ok(p.slice(1).every((x, i) => x.start - p[i].end < 600), "no gaps between pieces", p.map((x) => [x.start, x.end]));
    const now = Date.now(), got = await REPLAY.partsFor(now - 15000, now);
    ok(got.length >= 2 && got[got.length - 1].end >= now - 600, "asking for a moment finishes the piece being recorded", { now, got });
    try {
      const d = require("child_process").execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height", "-of", "compact", path.join(REPLAY.dir(), got[0].name)]).toString();
      ok(/codec_type=video/.test(d), "ffmpeg can read a piece", d);
      console.log("ROSIN-REPLAY info", d.trim().replace(/\n/g, " | "));
      // Joined the way the laptop joins them (local-ai/gate/server.mjs, clipCutLocal).
      const out = path.join(REPLAY.dir(), "..", "rosin-replay-join-test.mp4");
      const ins = got.flatMap((x) => ["-i", path.join(REPLAY.dir(), x.name)]);
      const graph = got.map((_, i) => `[${i}:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}]`).join(";")
        + ";" + got.map((_, i) => `[v${i}]`).join("") + `concat=n=${got.length}:v=1:a=0[v]`;
      require("child_process").execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...ins, "-filter_complex", graph, "-map", "[v]", "-c:v", "libx264", "-preset", "ultrafast", out]);
      const secs = Number(require("child_process").execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString());
      const want = got.reduce((t, x) => t + (x.end - x.start) / 1000, 0);
      ok(Math.abs(secs - want) < 2.5, "the pieces join into one video of the right length", { secs, want });
      try { fs.unlinkSync(out); } catch {}
    } catch (e) { console.log("ROSIN-REPLAY info no ffprobe here:", e.message); }
    REPLAY.setWant(false);
    ok(await until(() => !REPLAY.state().recording && !REPLAY.pieces().length, 15000), "told to stop, it stops and deletes the recording", REPLAY.pieces());
    REPLAY.setWant(true); await until(() => REPLAY.state().recording, 20000);
    game.any = null; clearInterval(keep);
    ok(await until(() => !REPLAY.state().recording && !REPLAY.pieces().length, 15000), "the game closing stops it too", REPLAY.state());
  } catch (e) { fail++; console.log("ROSIN-REPLAY FAIL crashed", e.stack); }
  console.log(`ROSIN-REPLAY RESULT ${pass} passed, ${fail} failed`);
  quitting = true; app.exit(fail ? 1 : 0);
}, 3000));

// ---------- for the automatic check on GitHub only: pictures of both windows, then quit ----------
if (process.env.ROSIN_SHOTS) app.whenReady().then(() => setTimeout(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const save = async (w, name) => fs.writeFileSync(path.join(process.env.ROSIN_SHOTS, name + ".png"), (await w.webContents.capturePage()).toPNG());
  try {
    buddy.webContents.send("rosin-state", { face: "happy", talking: true,
      subs: "Hey, it is me, Rosin. I sit on your desktop now, and this is my speech bubble." });
    await wait(1000); await save(buddy, "1-buddy");
    // Thinking: the "..." thought bubble over the right antenna; gone again once Rosin talks.
    const thinkShown = (id) => buddy.webContents.executeJavaScript(`document.getElementById("${id}").classList.contains("on")`);
    buddy.webContents.send("rosin-state", { face: "normal", thinking: true });
    await wait(800); await save(buddy, "1a-buddy-thinking");
    const thinkOn = await thinkShown("think");
    // Clear of the last reply's speech bubble, which may still be up, and inside the window.
    const thinkClear = await buddy.webContents.executeJavaScript(`(() => {
      const parts = [...document.querySelectorAll("#think .cloud, #think .puff")].map((e) => e.getBoundingClientRect());
      const t = { left: Math.min(...parts.map((x) => x.left)), top: Math.min(...parts.map((x) => x.top)),
                  right: Math.max(...parts.map((x) => x.right)), bottom: Math.max(...parts.map((x) => x.bottom)) };
      const b = document.getElementById("bubble").getBoundingClientRect();
      const hit = b.width && t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top;
      return !hit && t.left >= 0 && t.top >= 0 && t.right <= innerWidth && t.bottom <= innerHeight; })()`);
    buddy.webContents.send("rosin-state", { face: "happy", talking: true, subs: "Got it." });
    await wait(500);
    const thinkOff = !(await thinkShown("think"));
    // Rosin facing the middle of the screen: up and to the left, then down and to the right.
    buddy.webContents.send("rosin-state", { face: "normal" });
    buddy.webContents.send("rosin-gaze", { x: -0.9, y: -0.4 }); await wait(1200); await save(buddy, "1b-buddy-up-left");
    buddy.webContents.send("rosin-gaze", { x: 0.9, y: 0.4 }); await wait(1200); await save(buddy, "1c-buddy-down-right");
    // A liked song playing: the top crystals glow gold and the music bar shows under Rosin.
    buddy.webContents.send("rosin-gaze", { x: 0, y: 0 });
    buddy.webContents.send("rosin-state", { face: "happy", music: { title: "Tavern Song", by: "Rosin's Test Band", playing: true, liked: true, canLike: true, color: "#ffbf3f" } });
    await wait(1500); await save(buddy, "1d-buddy-music");
    buddy.webContents.send("rosin-state", { face: "normal", music: { title: "Moonlit Road", by: "Rosin's Test Band", playing: false, liked: false, canLike: true, color: "#3fa9ff" } });
    await wait(1500); await save(buddy, "1e-buddy-music-paused");
    // Hidden from the right-click menu, the bar stays hidden when the next song comes on; shown again, it's back.
    const barOn = () => buddy.webContents.executeJavaScript(`document.getElementById("music").classList.contains("on")`);
    toggleMusicBar(); await wait(500);
    buddy.webContents.send("rosin-state", { ...lastState, face: "happy", music: { title: "Next Song", by: "Rosin's Test Band", playing: true, liked: false, canLike: true, color: "#3fa9ff" } });
    await wait(1500); await save(buddy, "1f-buddy-music-hidden");
    const hiddenStays = !(await barOn());
    toggleMusicBar(); await wait(500);
    const shownAgain = await barOn();
    console.log("ROSIN-BAR-CHECK", JSON.stringify({ hiddenStays, shownAgain }));
    if (!hiddenStays || !shownAgain) throw new Error("the music bar didn't stay hidden, or didn't come back");
    // Minimized: the small orb, its ring while listening and talking, its words only with the voice off, then full size.
    buddy.webContents.send("rosin-state", { face: "normal", music: null });
    setMini(true); await wait(1500); await save(buddy, "1g-mini");
    // Loading while small: the thought bubble on the orb's top corner, without making the window grow.
    buddy.webContents.send("rosin-state", { face: "normal", loading: true });
    await wait(800); await save(buddy, "1g2-mini-loading");
    const miniThink = await thinkShown("think-mini"), miniStill = buddy.getBounds().height === MINI;
    console.log("ROSIN-THINK-CHECK", JSON.stringify({ thinkOn, thinkClear, thinkOff, miniThink, miniStill }));
    if (!thinkOn || !thinkClear || !thinkOff || !miniThink || !miniStill) throw new Error("the thought bubble didn't show or go as it should");
    const miniBox = buddy.getBounds();
    buddy.webContents.send("rosin-state", { face: "normal", listening: true, heard: true, subs: "what's in my inventory" });
    await wait(1200); await save(buddy, "1h-mini-listening");
    buddy.webContents.send("rosin-state", { face: "happy", talking: true, subs: "Three potions and a very sad sandwich." });
    await wait(1200); await save(buddy, "1i-mini-talking-voice-on");
    const noWords = buddy.getBounds().height === MINI;
    buddy.webContents.send("rosin-state", { face: "happy", talking: true, quiet: true, subs: "Three potions and a very sad sandwich. With my voice off, my words show here." });
    await wait(1500); await save(buddy, "1j-mini-words-voice-off");
    const grown = buddy.getBounds();
    buddy.webContents.send("rosin-state", { face: "normal", quiet: true }); await wait(2500);
    const shrunk = buddy.getBounds();
    const clickTalks = await buddy.webContents.executeJavaScript(`typeof window.__miniTalk === "function"`);
    setMini(false); await wait(1200);
    const full = buddy.getBounds();
    console.log("ROSIN-MINI-CHECK", JSON.stringify({ miniBox, noWords, grown, shrunk, full, clickTalks }));
    if (miniBox.width !== MINI || !noWords || grown.height <= MINI || shrunk.height !== MINI || full.width !== BUDDY[0]) throw new Error("the small orb didn't size right");
    openApp(); await wait(3000); await save(win, "2-app");
    win.setBounds({ ...win.getBounds(), width: MIN[0], height: MIN[1] }); await wait(1500); await save(win, "3-app-smallest");
    await page(`document.getElementById("btn-more") && document.getElementById("btn-more").click(); true`);
    await wait(1000); await save(win, "4-app-more");
    // ⋯ → Watch → Share the game window: the window list opens, and a tap shares that window.
    await page(`document.getElementById("btn-watch") && (document.getElementById("watch").hidden && document.getElementById("btn-watch").click(), true)`);
    await wait(800);
    await page(`(() => { const b = [...document.querySelectorAll("#watch button")].find((x) => /^Share/.test(x.textContent)); b && b.click(); return !!b; })()`);
    let pw = null;
    for (let i = 0; i < 20 && !pw; i++) { await wait(500); pw = picking && picking.win && !picking.win.isDestroyed() && picking.win.isVisible() ? picking.win : null; }
    const pickerOpened = !!pw;
    if (pw) {
      await wait(800); await save(pw, "4b-watch-picker");
      await pw.webContents.executeJavaScript(`document.querySelector(".pick") && document.querySelector(".pick").click(); true`);
      await wait(2500);
    }
    const sharing = await page(`!!(window.RosinBrain && window.RosinBrain.watch && window.RosinBrain.watch.state().sharing)`);
    await save(win, "4c-watch-sharing");
    await page(`window.RosinBrain && window.RosinBrain.watch && window.RosinBrain.watch.stop(); true`);
    console.log("ROSIN-WATCH-CHECK", JSON.stringify({ pickerOpened, sharing }));
    if (!pickerOpened || !sharing) throw new Error("⋯ → Watch couldn't open the window list or share a window");
    setStream(true); await wait(6000);
    await page(`window.Rosin && (window.Rosin.setExpression("happy", 8000), window.Rosin.subs("This is the stream window. Only Rosin shows here."), window.Rosin.talking(true)); true`);
    await wait(1500); await save(streamWin, "5-stream");
    console.log("ROSIN-SHOTS-DONE", JSON.stringify({ app: win.getBounds(), buddy: buddy.getBounds(), buddyMode: settings.buddy, stream: streamWin && streamWin.getBounds(), streamInside: streamWin && streamWin.getContentSize() }));
  } catch (err) { console.log("ROSIN-SHOTS-FAILED", String(err)); }
  quitting = true; app.quit();
}, 25000));

app.on("before-quit", () => { quitting = true; try { gamePs?.kill(); } catch {} try { REPLAY.quit(); } catch {} });
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => {});   // lives in the tray until Quit
