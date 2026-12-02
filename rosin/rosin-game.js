/* rosin-game.js: auto clips know any game Sheamus plays, Dying Light and any little game, not only Minecraft and Fortnite
 * (load after rosin-minecraft.js).
 *
 * What he's playing comes from, in order:
 *   - Minecraft mode (rosin-minecraft.js), which keeps its own deaths and chip
 *   - the Rosin Windows app (1.1.0 and later): a program with a window that was started from a game library (Steam,
 *     Epic, GOG, the Xbox app, itch.io, EA, Ubisoft, Riot, Amazon), named by its library folder ("Dying Light"). It
 *     only reads Windows' list of running programs, the same list Task Manager shows: nothing of the game is opened,
 *     read or changed (apps/rosin-desktop/games.js).
 *   - else his Twitch category, when it's a game and not Just Chatting or the like (the laptop looks it up)
 * The laptop keeps it (/api/clips/game, "Auto clips" in local-ai/gate/server.mjs), so every device knows, and every clip
 * made while he plays is labelled with the game. "Notice what game I'm playing" in the Clips settings turns it off.
 *
 * Game moments (each makes a clip, the same as busy chat or !clip; "Game moments" in the Clips settings turns them off):
 *   - a wave of F, RIP or o7 in Twitch chat (three viewers or more within 20 seconds)
 *   - a wave of "clip it" in chat (two viewers or more within 20 seconds)
 *   - Ctrl+Alt+K on the Rosin Windows app, even inside the game, or the Clip button on the game's chip
 * These run on the device answering chat. Minecraft keeps its own (rosin-minecraft.js). Hidden in OBS, only for Sheamus.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || R.OBS) return;
  const SEC = 1000;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const here = () => { try { return H.answerHere ? !!H.answerHere() : true; } catch { return true; } };
  const onAir = () => { try { return H.twitch().on; } catch { return false; } };

  let pl = null;               // the laptop's view: { on, name, source: "minecraft" | "app" | "twitch", from, store, moments, naming }
  let note = "", lastRip = 0, lastAsk = 0;

  async function call(kind, body = {}) {
    const r = await fetch(H.GATE + "/api/clips/" + kind, H.gopts({ method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: H.timeout(15 * SEC), cache: "no-store" }));
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error("The laptop's gate needs its update for game clips. Steps: tavernworks.dev/local-ai/#clips");
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }
  function got(p) {
    if (!p || typeof p.on !== "boolean") return;
    const sig = JSON.stringify(p);
    if (sig === got.sig) return;
    got.sig = sig; pl = p;
    draw();
  }
  window.addEventListener("rosin-sync-state", (e) => got(e.detail?.playing));
  window.addEventListener("rosin-game-state", (e) => got(e.detail?.playing));   // a Clips settings change, right away
  async function load() { try { got((await call("list")).playing); } catch {} }

  // ---------- the Windows app: the game running, and Ctrl+Alt+K ----------
  const appLabel = () => (H.device() === "handheld" ? "the Windows handheld" : "the Windows PC");
  let any, sent = 0, sentSig = null;   // undefined until the app says something (an old app never does)
  async function report(a) {
    any = a;
    const sig = a ? a.name : "";
    if (sig === sentSig && Date.now() - sent < 15 * SEC) return;
    sentSig = sig; sent = Date.now();
    try { got((await call("game", { any: a, label: appLabel() })).playing); } catch {}
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data || {};
    if (d.__rosinGame && d.game && "any" in d.game) {
      const a = d.game.any && typeof d.game.any.name === "string" && d.game.any.name.trim()
        ? { name: d.game.any.name.slice(0, 60), store: String(d.game.any.store || "").slice(0, 20), exe: String(d.game.any.exe || "").slice(0, 60) } : null;
      report(a);
    } else if (d.__rosinClip === "game") clipNow("Ctrl+Alt+K");
  });

  // ---------- marking ----------
  async function mark(reason, by, text) {
    const C = B.clips;
    if (!C?.call) return { ok: false, error: "Clips aren't loaded." };
    try {
      const j = await C.call("mark", { reason, by, note: text }, 15 * SEC);
      try { C.refresh(); } catch {}
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  }
  const gameName = () => (pl?.on && pl.name) || "";
  async function clipNow(how) {
    const j = await mark("tap", "Sheamus", gameName() ? `${gameName()}, ${how}` : how);
    note = j.ok ? (j.merged ? "Added to the clip Rosin was already making." : "Clipped. Rosin cuts it once Twitch has saved this part of the stream.") : j.error || "Couldn't clip just now.";
    R.status(note, !j.ok);
    draw();
    return j;
  }
  // Moments for any game but Minecraft (rosin-minecraft.js has its own, deaths included).
  const momentsOn = () => !!(pl?.on && pl.source !== "minecraft" && pl.moments !== false && B.clips?.state?.().settings?.on !== false);

  // Waves in chat, on the device answering chat.
  const RIP = /^(?:f+|ff+|rip+(?:\s+\w+){0,2}|r\.i\.p\.?|o7|press f|f in (?:the )?chat|rest in (?:peace|pieces)|he died|you died|dead|ded)[\s!.]*$/i;
  const ASK = /^(?:clip (?:it|that|this)|clip+ (?:it|that) ?(?:pls|please)?|clip+|that'?s a clip|clip worthy|someone clip (?:it|that))[\s!.]*$/i;
  const rips = new Map(), asks = new Map();   // login -> time
  const wave = (m, who, now) => { m.set(who, now); for (const [k, t] of m) if (now - t > 20 * SEC) m.delete(k); return m.size; };
  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind !== "chat" || d.bot || !momentsOn() || !onAir() || !here()) return;
    const text = String(d.text || "").trim(), who = String(d.login || d.user || "").toLowerCase(), now = Date.now();
    if (RIP.test(text) && wave(rips, who, now) >= 3 && now - lastRip > 90 * SEC) {
      lastRip = now; const n = rips.size; rips.clear();
      mark("game", "", `${gameName()}: chat said RIP (${n} viewers)`);
    } else if (ASK.test(text) && wave(asks, who, now) >= 2 && now - lastAsk > 90 * SEC) {
      lastAsk = now; const n = asks.size; asks.clear();
      mark("game", "", `${gameName()}: chat said clip it (${n} viewers)`);
    }
  });

  // ---------- what Rosin knows ----------
  H.extraPrompt.push(() => !pl?.on || pl.source === "minecraft" || !isSheamus() ? "" :
    `Sheamus is playing ${pl.name} right now. Rosin clips his game moments by itself (a wave of RIPs or "clip it" in chat, his Ctrl+Alt+K); ` +
    `when he asks you to clip something, use clip_that as always. Keep ${pl.name} talk short and in your own fantasy voice.`);

  // ---------- the chip on the main screen (while he plays, but not for Minecraft or Fortnite, which have their own) ----------
  const chip = el("div", "gm-chip"); chip.hidden = true;
  const chipName = el("button", "gm-name", "Game"); chipName.type = "button";
  chipName.addEventListener("click", () => { try { B.clips?.open(true); } catch {} });
  const chipClip = el("button", "gm-clip", "Clip"); chipClip.type = "button";
  chipClip.addEventListener("click", () => clipNow("the Clip button"));
  chip.append(chipName, chipClip);
  const status = document.getElementById("status");
  status.parentNode.insertBefore(chip, status.nextSibling);

  const where = () => pl.source === "twitch" ? "your Twitch category" : `${pl.store ? pl.store + " on " : ""}${pl.from || "the Windows app"}`;
  function line() {
    if (!pl?.on || pl.source === "minecraft") return "";
    const moments = pl.moments === false ? "Game moments are off; clips still say what you played."
      : "Rosin clips a wave of RIPs or \"clip it\" in chat, and Ctrl+Alt+K on the Windows app.";
    return `Playing ${pl.name} (from ${where()}). ${moments}`;
  }
  function draw() {
    const fortnite = !!document.querySelector(".fn-chip:not([hidden])") || /^fortnite$/i.test(pl?.name || "");
    const on = !!pl?.on && pl.source !== "minecraft" && !fortnite && isSheamus();
    chip.hidden = !on;
    if (on) {
      chipName.textContent = pl.name;
      chipName.setAttribute("aria-label", `${pl.name} clips: open Clips`);
      chipClip.setAttribute("aria-label", `Clip this ${pl.name} moment`);
    }
    try { B.clips?.redraw?.(); } catch {}
    H.fit();
  }

  load();
  // Sync brings every change; this is the slow fallback, and lets the game go when the app stops saying it.
  H.tick(60 * SEC, load);
  // The laptop forgets the app's game after a minute without word, so say it again while it runs.
  H.tick(20 * SEC, () => { if (any) { sent = 0; report(any); } });
  B.game = { state: () => pl, line, note: () => note, clip: clipNow, report };
})();
