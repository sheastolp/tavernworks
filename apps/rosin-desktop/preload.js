// preload for the main app window (tavernworks.dev/rosin)
const { ipcRenderer, webFrame, contextBridge } = require("electron");

// electron has no speech-to-text service behind the browser's recogniser
webFrame.executeJavaScript(`try {
  window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;
  Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => false });
  Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => "visible" });
  window.RosinDevice = "windows-app";   // so Rosin fits its replies to the Windows app (also ?device=windows-app)
} catch (e) {}`);

window.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && !document.querySelector(".tray:not([hidden])"))
      ipcRenderer.send("rosin-desktop", "buddy");
  },
  true,
);

// ⋯ -> Stream window (rosin-mirror.js): open the app's own stream window for OBS
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__rosinDesk !== "stream") return;
  ipcRenderer.send("rosin-desktop", "stream");
});

// Fortnite and Minecraft
ipcRenderer.on("rosin-game", (_e, g) => {
  const minecraft = g?.minecraft === "bedrock" || g?.minecraft === "java" ? g.minecraft : "";
  const a =
    g?.any && typeof g.any.name === "string"
      ? {
          name: g.any.name.slice(0, 60),
          store: String(g.any.store || "").slice(0, 20),
          exe: String(g.any.exe || "").slice(0, 60),
        }
      : null;
  window.postMessage(
    {
      __rosinGame: true,
      game: { fortnite: !!g?.fortnite, epic: !!g?.epic, minecraft, mcLauncher: !!g?.mcLauncher, any: a },
    },
    location.origin,
  );
});
ipcRenderer.on("rosin-clip", (_e, what) => {
  if (what === "minecraft" || what === "game") window.postMessage({ __rosinClip: what }, location.origin);
});
// A clip saved from ⋯ -> Clips landed in Videos\Rosin Clips
ipcRenderer.on("rosin-clip-saved", (_e, d) => {
  window.postMessage(
    { __rosinClipSaved: true, ok: !!d?.ok, file: String(d?.file || ""), dir: String(d?.dir || "") },
    location.origin,
  );
});
ipcRenderer.on("rosin-chest", (_e, what) => {
  if (["add", "undo", "match"].includes(what)) window.postMessage({ __rosinChest: what }, location.origin);
});

// ⋯ -> Settings -> General -> Minimize Rosin (rosin-web.js)
let mini = false;
const miniChanged = () => webFrame.executeJavaScript(`window.dispatchEvent(new Event("rosin-mini"))`).catch(() => {});
contextBridge.exposeInMainWorld("RosinDesk", {
  // ⋯ -> Clips -> Open clips folder: Videos\Rosin Clips in File Explorer
  openClips: () => ipcRenderer.invoke("rosin-open-clips"),
  clipsDir: () => ipcRenderer.invoke("rosin-clips-dir"),
  minimized: () => mini,
  // while Minecraft or Fortnite runs (rosin/rosin-minecraft.js, rosin/rosin-fortnite.js)
  autoShare: (what) => ipcRenderer.invoke("rosin-auto-share", String(what || "")),
  // off-stream clips (apps/rosin-desktop/replay.js, rosin/rosin-replay.js)
  replay: {
    state: () => ipcRenderer.invoke("rosin-replay-state"),
    want: (on) => ipcRenderer.invoke("rosin-replay-want", !!on),
    parts: (from, to) => ipcRenderer.invoke("rosin-replay-parts", Number(from), Number(to)),
    part: (name) => ipcRenderer.invoke("rosin-replay-part", String(name || "")),
  },
  setMinimized: (on) => {
    mini = !!on;
    ipcRenderer.send("rosin-desktop", mini ? "mini-on" : "mini-off");
  },
});
ipcRenderer
  .invoke("rosin-desktop-state")
  .then((s) => {
    if (s && !!s.mini !== mini) {
      mini = !!s.mini;
      miniChanged();
    }
  })
  .catch(() => {});
ipcRenderer.on("rosin-mini", (_e, on) => {
  mini = !!on;
  miniChanged();
});

// OBS's see-through Rosin (main.js, "Rosin for an OBS browser source")
webFrame.executeJavaScript(`try { (() => {
  if (typeof BroadcastChannel !== "function") return;
  const ch = new BroadcastChannel("rosin-mirror");
  ch.onmessage = (e) => { const d = e.data; if (d && typeof d.m === "string" && d.m !== "hello") window.postMessage({ __rosinMirror: true, d }, location.origin); };
  window.addEventListener("message", (e) => { if (e.source === window && e.data && e.data.__rosinMirrorHello === true) ch.postMessage({ m: "hello" }); });
})(); } catch (e) {}`);
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__rosinMirror !== true) return;
  const d = e.data.d;
  if (d && typeof d.m === "string" && Array.isArray(d.a)) ipcRenderer.send("rosin-mirror", d);
});
ipcRenderer.on("rosin-mirror-hello", () => window.postMessage({ __rosinMirrorHello: true }, location.origin));

// what Rosin is doing, posted by the page (below) and passed on to just-Rosin on the desktop
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__rosinState !== true) return;
  ipcRenderer.send("rosin-state", e.data.state);
});

window.addEventListener("DOMContentLoaded", () => {
  document.documentElement.classList.add("rosin-desktop", "in-app", "desk-stream"); // desk-stream: this app has the stream window
  // No "Click to wake" screen: the app may play sound without a click
  const wake = document.getElementById("wake");
  if (wake) {
    wake.remove();
    webFrame.executeJavaScript(`window.Rosin && window.Rosin.audio && window.Rosin.audio()`);
  }

  webFrame.executeJavaScript(`(() => {
    const R = window.Rosin; if (!R || R.__desk) return; R.__desk = true;
    const plain = (t) => String(t || "").replace(/\\[[^\\]]*\\]/g, " ").replace(/[*_\`#]+/g, "").replace(/\\s+/g, " ").trim();
    let talking = false, last = "";
    function post() {
      const subs = document.getElementById("subs");
      const state = {
        face: R.expression || "normal",
        subs: plain(subs && subs.textContent),
        heard: !!(subs && subs.classList.contains("listening")),
        talking: talking || !!(window.speechSynthesis && window.speechSynthesis.speaking),
        thinking: !!document.getElementById("rosin")?.classList.contains("thinking"),
        loading: !!document.getElementById("rosin")?.classList.contains("loading"),   // waking up, or the AI Pool loading its model
        busy: document.getElementById("send")?.dataset.stop === "true",
        listening: !!document.getElementById("mic")?.classList.contains("live"),
        music: (() => { try { return (window.RosinMusic && window.RosinMusic.now && window.RosinMusic.now()) || null; } catch { return null; } })(),
        quiet: (() => { try { const B = window.RosinBrain; return !!B && (!B.settings.voiceOn || !!window.Rosin.MUTE); } catch (e) { return false; } })(),   // voice off: the small orb shows Rosin's words
        chests: (() => { try { const F = window.RosinBrain && window.RosinBrain.fortnite; return (F && F.shown && F.shown()) || null; } catch (e) { return null; } })(),   // Fortnite's chest count, beside Rosin
      };
      const s = JSON.stringify(state);
      if (s !== last) { last = s; window.postMessage({ __rosinState: true, state }, location.origin); }
    }
    let queued = false;
    const soon = () => { if (!queued) { queued = true; Promise.resolve().then(() => { queued = false; post(); }); } };
    window.addEventListener("rosin-music", soon);   // the song changed, paused or was liked (rosin-spotify.js)
    window.addEventListener("rosin-chests", soon);  // a chest counted, or Fortnite mode on or off (rosin-fortnite.js)
    for (const k of ["talking", "subs", "thinking", "loading", "setExpression", "status", "micLive"]) {
      const f = R[k];
      if (typeof f !== "function") continue;
      R[k] = function (...a) { if (k === "talking") talking = !!a[0]; const r = f.apply(this, a); soon(); return r; };
    }
    const mo = new MutationObserver(soon);
    for (const id of ["subs", "rosin", "send", "mic"]) {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { attributes: true, childList: true, characterData: true, subtree: id === "subs" });
    }
    if (window.KeepAwake && window.KeepAwake.ticker) window.KeepAwake.ticker(1000, post); else setInterval(post, 1000);
    post();
  })()`);

  // A small bar in the top corner of the app: menu, pin on top, back to just Rosin
  const bar = document.createElement("div");
  bar.id = "desk-bar";
  const btn = (label, title, what) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", () => {
      ipcRenderer.send("rosin-desktop", what);
      setTimeout(sync, 150);
    });
    bar.append(b);
    return b;
  };
  btn("☰", "Rosin menu", "menu");
  const pin = btn("📌", "Keep the app on top", "pin");
  btn("▾", "Just Rosin on the desktop (Esc)", "buddy");
  document.body.append(bar);
  async function sync() {
    const s = await ipcRenderer.invoke("rosin-desktop-state");
    if (s) pin.setAttribute("aria-pressed", String(s.onTop));
  }
  sync();
  ipcRenderer.send("rosin-desktop", "ready");
});
