// Just Rosin on the desktop (buddy.html). Only Rosin itself takes the mouse: everywhere else, clicks reach the
// desktop. Click Rosin to open the app, drag Rosin to move it. The bubble shows what Rosin says while it talks.
// A "..." thought bubble shows while Rosin thinks or loads.
// Minimized, Rosin is a small orb: click it to talk (again to send), drag it to move it, right-click for the menu.
"use strict";
const api = window.rosinBuddy;
const img = document.getElementById("rosin");
const bubble = document.getElementById("bubble");
const FACES = ["normal", "happy", "laugh", "surprise", "anger", "confused", "stoned"];
const gaze = document.getElementById("gaze"), gazeImg = gaze.querySelector("img"), turn = document.getElementById("turn");
const OPEN_EYES = ["normal", "surprise", "anger", "confused"];

// ---------- Rosin looks toward the middle of the screen, from wherever it sits ----------
// Rosin faces straight ahead; only its eye and a slight tilt follow the middle of the screen.
api.onGaze((g) => {
  const x = Math.max(-1, Math.min(1, Number(g && g.x) || 0)), y = Math.max(-1, Math.min(1, Number(g && g.y) || 0));
  gazeImg.style.transform = `translate(${(x * 3.7).toFixed(2)}px, ${(y * 2.7).toFixed(2)}px)`;
  turn.style.transform = `perspective(600px) rotateY(${(x * 14).toFixed(1)}deg) rotateX(${(-y * 10).toFixed(1)}deg)`;
});

// ---------- the song from Spotify: the crystals' glow and the music bar ----------
const music = document.getElementById("music"), song = document.getElementById("song");
const bPlay = document.getElementById("b-play"), bLike = document.getElementById("b-like");
const PAUSED_SHOW_MS = 5 * 60 * 1000;
// barOff: hidden from the right-click menu, kept by the app until shown again there. barForced: shown again by hand,
// so it stays up even when paused, until the music stops.
let tune = null, pausedAt = 0, barOff = false, barForced = false, barTimer = null;
function showMusic(m) {
  tune = m && m.title ? m : null;
  const root = document.documentElement.style;
  if (!tune) {
    barForced = false;
    root.setProperty("--song-on", "0"); document.documentElement.classList.remove("song-playing");
    music.classList.remove("on"); return;
  }
  const color = tune.color || "#c9a0ff";
  root.setProperty("--song", tune.liked ? "#ffbf3f" : color);
  root.setProperty("--bar-edge", tune.liked ? "#ffbf3f" : color);
  root.setProperty("--song-on", tune.playing ? "1" : "0.45");
  document.documentElement.classList.toggle("song-playing", !!tune.playing);
  if (tune.playing) pausedAt = 0; else if (!pausedAt) pausedAt = Date.now();
  song.textContent = tune.by ? `${tune.title} · ${tune.by}` : tune.title;
  bPlay.textContent = tune.playing ? "⏸" : "▶";
  bPlay.title = bPlay.ariaLabel = tune.playing ? "Pause" : "Play";
  bLike.textContent = tune.liked ? "♥" : "♡";
  bLike.classList.toggle("liked", !!tune.liked);
  bLike.title = bLike.ariaLabel = tune.liked ? "In your Liked Songs" : "Save to Liked Songs";
  bLike.disabled = !tune.canLike && !tune.liked;
  placeBar();
}
function placeBar() {
  clearTimeout(barTimer); barTimer = null;
  const fresh = tune && (tune.playing || Date.now() - pausedAt < PAUSED_SHOW_MS);
  music.classList.toggle("on", !!(tune && !barOff && (barForced || fresh)));
  if (tune && !tune.playing && fresh && !barOff && !barForced) barTimer = setTimeout(placeBar, PAUSED_SHOW_MS - (Date.now() - pausedAt) + 50);
}
api.onMusicBar((off) => { barOff = off; barForced = !off; placeBar(); });
music.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-cmd]");
  if (!b || b.disabled || !tune) return;
  const cmd = b.dataset.cmd;
  // Show the change at once; the app's next update sets the truth.
  if (cmd === "toggle") showMusic({ ...tune, playing: !tune.playing });
  else if (cmd === "like" && !tune.liked) showMusic({ ...tune, liked: true });
  api.music(cmd);
});

// ---------- minimized: the small orb ----------
const orb = document.getElementById("orb"), rig = document.getElementById("rig");
let mini = false, miniOrb = { x: 0, y: 0 }, grown = false, wantWords = false;
api.onMiniLayout((l) => {
  mini = !!l.mini;
  document.documentElement.classList.toggle("mini", mini);
  if (!mini) { grown = false; bubble.classList.remove("below"); return; }
  miniOrb = { x: Number(l.orb?.x) || 0, y: Number(l.orb?.y) || 0 };
  grown = !!l.grown;
  orb.style.left = miniOrb.x + "px"; orb.style.top = miniOrb.y + "px";
  rig.style.setProperty("--ox", miniOrb.x + 48 - 75 + "px");
  rig.style.setProperty("--oy", miniOrb.y + 48 - 75 + "px");
  // The words go above the orb, or below it near the top of the screen, with the tail pointing at it.
  bubble.classList.toggle("below", !!l.below);
  bubble.style.setProperty("--bb", innerHeight - miniOrb.y - 8 + "px");
  bubble.style.setProperty("--bt", miniOrb.y + 96 - 8 + "px");
  bubble.style.setProperty("--tail", Math.max(16, Math.min(innerWidth - 32, miniOrb.x + 48 - 8)) + "px");
  if (wantWords && grown) bubble.classList.add("on");
  chestBox.style.setProperty("--cx", miniOrb.x + 4 + "px");
  chestBox.style.setProperty("--cy", miniOrb.y + 4 + "px");
});

// ---------- Fortnite's chest count, beside Rosin ----------
const chestBox = document.getElementById("chests"), chestN = document.getElementById("chests-n"), chestS = document.getElementById("chests-s");
let chestKey = "";
function showChests(c) {
  const on = !!(c && typeof c === "object");
  chestBox.classList.toggle("on", on);
  if (!on) { chestKey = ""; return; }
  const m = Math.max(0, Number(c.match) || 0), st = Math.max(0, Number(c.stream) || 0);
  const key = `${m}|${st}`;
  if (key === chestKey) return;
  const grew = chestKey && m > Number(chestKey.split("|")[0]);
  chestKey = key;
  chestN.textContent = String(m);
  chestS.textContent = `${st} this stream`;
  chestBox.title = `Fortnite chests: ${m} this match, ${st} this stream`;
  if (grew) { chestBox.classList.remove("bump"); void chestBox.offsetWidth; chestBox.classList.add("bump"); }
}
window.__miniTalk = () => api.send("talk");   // the app's self-test checks a click on the orb would talk

// ---------- what Rosin is doing, from the app window ----------
let lastWords = "", hideTimer = null, face = "normal";
const thinkEls = [...document.querySelectorAll(".think")];
function tailOf(t, max) {
  if (t.length <= max) return t;
  const cut = t.slice(t.length - max), sp = cut.indexOf(" ");
  return "…" + (sp > 0 && sp < 25 ? cut.slice(sp + 1) : cut);
}
api.onState((s) => {
  s = s || {};
  if ("musicBarOff" in s) barOff = !!s.musicBarOff;
  if ("music" in s) showMusic(s.music);
  if ("chests" in s) showChests(s.chests);
  const f = s.thinking ? "stoned" : (FACES.includes(s.face) ? s.face : "normal");
  if (f !== face) { face = f; img.src = gazeImg.src = `assets/faces/${f}.webp`; gaze.classList.toggle("on", OPEN_EYES.includes(f)); }
  const words = String(s.subs || "").replace(/\s+/g, " ").trim();
  const talking = (s.talking || s.busy) && !s.thinking && !s.listening && !s.heard && words;
  orb.classList.toggle("listen", !!(s.listening || s.heard));
  orb.classList.toggle("think", !!s.thinking && !(s.listening || s.heard));
  orb.classList.toggle("talk", !!talking);
  // The "..." thought bubble while Rosin thinks or loads (waking up, or the AI Pool loading its model), not while it talks.
  const pondering = (s.thinking || s.loading) && !s.talking;
  for (const t of thinkEls) t.classList.toggle("on", !!pondering);
  // Minimized, the words show only while Rosin's voice is off; Rosin says them out loud otherwise.
  const show = talking && (!mini || s.quiet);
  if (show) {
    clearTimeout(hideTimer); hideTimer = null;
    if (words !== lastWords) { lastWords = words; bubble.textContent = tailOf(words, mini ? 160 : 220); }
    wantWords = true;
    if (mini && !grown) api.send("grow");   // shown once the window has room (onMiniLayout)
    else bubble.classList.add("on");
  } else if (wantWords && !hideTimer) {
    // Linger a moment after the last word, then go.
    hideTimer = setTimeout(() => {
      hideTimer = null; lastWords = ""; wantWords = false; bubble.classList.remove("on");
      if (mini) api.send("shrink");
    }, 1500);
  }
});

// ---------- the mouse: only on Rosin and the music bar ----------
let over = false, press = null;
function onRosin(x, y) {
  if (mini) { const cx = miniOrb.x + 48, cy = miniOrb.y + 48; return (x - cx) ** 2 + (y - cy) ** 2 <= 36 * 36; }
  const r = img.getBoundingClientRect();   // the bob moves it a little; close enough
  const cx = r.left + r.width / 2, cy = r.top + r.height * 0.5, rx = r.width * 0.44, ry = r.height * 0.46;
  return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}
function setOver(o) {
  if (o === over) return;
  over = o;
  document.documentElement.classList.toggle("hover", o);
  document.body.style.cursor = o ? "pointer" : "";
  api.send(o ? "over" : "out");
}
const onBar = (x, y) => music.classList.contains("on") && !!document.elementFromPoint(x, y)?.closest("#music");
window.addEventListener("mousemove", (e) => { if (!press) setOver(onRosin(e.clientX, e.clientY) || onBar(e.clientX, e.clientY)); });
document.addEventListener("mouseleave", () => { if (!press) setOver(false); });
window.addEventListener("pointerdown", (e) => {
  if (e.target.closest && e.target.closest("#music")) return;   // the bar's buttons work as buttons
  e.preventDefault();
  if (e.button !== 0 || !onRosin(e.clientX, e.clientY)) return;
  press = { x: e.screenX, y: e.screenY, moved: false };
  try { document.documentElement.setPointerCapture(e.pointerId); } catch {}
  api.send("drag-start");
});
window.addEventListener("pointermove", (e) => {
  if (!press) return;
  const dx = e.screenX - press.x, dy = e.screenY - press.y;
  if (!press.moved && Math.abs(dx) + Math.abs(dy) > 5) press.moved = true;
  if (press.moved) api.drag(dx, dy);
});
window.addEventListener("pointerup", (e) => {
  if (!press) return;
  const p = press; press = null;
  api.send(p.moved ? "drag-end" : mini ? "talk" : "open");
  setOver(onRosin(e.clientX, e.clientY) || onBar(e.clientX, e.clientY));
});
window.addEventListener("contextmenu", (e) => { e.preventDefault(); if (onRosin(e.clientX, e.clientY)) api.send("menu"); });

// ---------- Rosin plays Slay the Spire: a little tap as it plays a card, hits a monster or picks (main.js flies it) ----------
if (api.onSpireTap) api.onSpireTap(() => {
  img.classList.remove("tap"); void img.offsetWidth; img.classList.add("tap");
});
img.addEventListener("animationend", (e) => { if (e.animationName === "tap") img.classList.remove("tap"); });
