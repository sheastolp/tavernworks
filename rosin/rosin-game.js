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
 *   - his kills, once he has shown Rosin a few (rosin-kill-eyes.js): "Teach kills" on the game's chip, then Ctrl+Alt+K
 *     (or the Clip button) right after each of his next three kills. Rosin finds what pops up on the screen when he gets
 *     a kill in that game (Dying Light's XP, a skull, a counter) and from then on clips every kill it sees in the window
 *     he shares in ⋯ → Watch. Learned per game, kept on the device that shares the window. Kills close together make one
 *     clip; a long run of them rests kill clips for a while.
 * The chat waves run on the device answering chat, the kills on the device sharing the game in Watch. Minecraft keeps
 * its own (rosin-minecraft.js). Hidden in OBS, only for Sheamus.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || R.OBS) return;
  const SEC = 1000;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const here = () => { try { return H.answerHere ? !!H.answerHere() : true; } catch { return true; } };
  const onAir = () => { try { return H.twitch().on; } catch { return false; } };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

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
    } else if (d.__rosinClip === "game") { if (teaching()) teachPress(); clipNow("Ctrl+Alt+K"); }
  });

  // ---------- marking ----------
  // when: this device's time of the moment itself (a kill is seen a few seconds after it happens). The laptop gets how
  // long ago that was, so this device's clock doesn't have to match the laptop's.
  async function mark(reason, by, text, when) {
    const C = B.clips;
    if (!C?.call) return { ok: false, error: "Clips aren't loaded." };
    const ago = when ? Math.max(0, Math.min(30 * SEC, Date.now() - when)) : 0;
    try {
      const j = await C.call("mark", { reason, by, note: text, ...(ago ? { ago } : {}) }, 15 * SEC);
      try { C.refresh(); } catch {}
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  }
  // Fortnite mode (rosin-fortnite.js) on counts as playing Fortnite, even when the laptop hasn't named a game (an OBS
  // scene called Fortnite, or Fortnite mode switched On).
  const fnOn = () => { try { return !!B.fortnite?.state?.()?.on; } catch { return false; } };
  const playing = () => (pl?.on ? pl.source !== "minecraft" : fnOn());
  const gameName = () => (pl?.on && pl.name) || (fnOn() ? "Fortnite" : "");
  async function clipNow(how) {
    const j = await mark("tap", "Sheamus", gameName() ? `${gameName()}, ${how}` : how);
    note = j.ok ? (j.merged ? "Added to the clip Rosin was already making. It'll be in ⋯ → Video → Clips."
      : j.item?.local ? `Clipped from ${j.item.recLabel || "your PC"}'s recording. It'll be in ⋯ → Video → Clips in a minute or so.`
      : "Clipped. Rosin cuts it once Twitch has saved this part of the stream, then it's in ⋯ → Video → Clips.")
      : j.error || "Couldn't clip just now.";
    R.status(note, !j.ok);
    // The hotkey works inside a game, where he can't see the screen's words: Rosin says how it went.
    if (/Ctrl\+Alt\+K/.test(how)) {
      try {
        if (!H.busy()) H.speak(j.ok ? (j.item?.local ? "[happy] Clipped. It'll be in your Clips in a minute." : "[happy] Clipped. It'll be in your Clips once Twitch saves it.")
          : j.why === "offline" ? "[neutral] You're not live and your PC isn't recording, so there's nothing to clip." : "[confused] I couldn't clip that just now.");
      } catch {}
    }
    draw();
    return j;
  }
  // Moments for any game but Minecraft (rosin-minecraft.js has its own, deaths included).
  const momentsOn = () => !!(playing() && pl?.moments !== false && B.clips?.state?.().settings?.on !== false);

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


  // ---------- his kills, learned per game (rosin-kill-eyes.js), on the device sharing the game in ⋯ → Watch ----------
  const KE = window.RosinKillEyes, KKEY = "rosin.web.killsigns";
  // Per game: { maps: [what each taught kill showed], sign, aspect (the shared window's shape), paused, at }
  const signs = (() => { try { const v = JSON.parse(localStorage.getItem(KKEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } })();
  const saveSigns = () => { try { localStorage.setItem(KKEY, JSON.stringify(signs)); } catch {} };
  const keyOf = (n) => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 60);
  const gameKey = () => keyOf(gameName());
  const mine = () => (gameKey() && signs[gameKey()]) || null;
  // Fortnite's feed of eliminations (the left side of the screen) lists his kills but every other player's too, so a
  // Fortnite kill sign is never learned there: it's his own elimination notice or his eliminations count.
  const isFortnite = () => gameKey() === "fortnite";
  const learnOpts = () => (isFortnite() ? { skip: (x) => x < Math.floor(KE.GW / 3) } : {});
  let teach = "";   // the game being taught here
  const teaching = () => !!teach && teach === gameKey();
  const sharing = () => !!B.watch?.state?.().sharing;
  const killsOn = () => !!(mine()?.sign && !mine().paused);
  const killWanted = () => !!(KE && momentsOn() && isSheamus() && sharing() && (teaching() || killsOn()));
  // Fortnite's chest counter (rosin-fortnite.js) learns and spots chests in the same looks, clips or no clips.
  const chestWanted = () => { try { return !!(KE && sharing() && B.fortnite?.chestEyes?.wanted?.()); } catch { return false; } };
  const looksWanted = () => killWanted() || chestWanted();
  // Watch looks about every 600 ms while Rosin looks for kills or chests (a sign shows for a second or two).
  if (B.watch) { const was = B.watch.fast; B.watch.fast = () => (typeof was === "function" && !!was()) || looksWanted(); }

  let kLooks = [], kPrev = null, kLastAt = 0, kShape = 0, lastKill = 0, killRun = [], killRest = 0, shapeWarned = "";
  const kDbg = { resets: 0, why: "", miss: null };   // for the page tests: why the looks started over, and a teach that didn't count
  const restart = (why) => { if (kLooks.length) { kDbg.resets++; kDbg.why = why; } kLooks = []; kPrev = null; };
  H.tick(300, () => {
    // A moment off (the laptop's word on the game coming and going, Watch blinking) keeps what Rosin has seen; more than
    // five seconds without a look starts it over (the gap check below).
    if (!looksWanted()) {
      if (kLooks.length && !momentsOn()) kDbg.why = "moments off a moment: " + JSON.stringify({ on: pl?.on, source: pl?.source, moments: pl?.moments, clips: B.clips?.state?.().settings?.on });
      return;
    }
    const f = B.watch?.frame?.();
    if (!f || !f.img || f.at === kLastAt || Date.now() - f.at > 4 * SEC) return;
    if (kLastAt && f.at - kLastAt > 5 * SEC) restart("gap");   // a gap: start the history over
    kLastAt = f.at;
    let L;
    try { L = KE.look(f.img, kPrev); } catch { return; }
    L.at = f.at; kShape = f.img.width / f.img.height;
    const sc = KE.scores(L, kLooks); L.sc = sc.ok ? sc.sc : null;
    const chests = chestWanted();
    if (chests) { const s2 = KE.scores(L, kLooks, B.fortnite.chestEyes.opts); L.sc2 = s2.ok ? s2.sc : null; }
    if (kPrev) kPrev.s = null;   // only the latest picture is needed for the next look
    kPrev = L; kLooks.push(L); while (kLooks.length > 40) kLooks.shift();
    if (chests) { try { B.fortnite.chestEyes.look(L, kLooks, kShape); } catch {} }
    const m = mine();
    if (!killWanted() || teaching() || !killsOn()) return;
    // A different window shape (another window shared, or the game in a window) moves the sign: teach again.
    if (m.aspect && Math.abs(m.aspect - kShape) / m.aspect > 0.06) {
      if (shapeWarned !== gameKey()) { shapeWarned = gameKey(); note = `The shared window isn't the shape it was when you taught ${gameName()} kills. Share the same window, or teach again.`; draw(); }
      return;
    }
    if (KE.killSeen(L, kLooks.slice(0, -1), m.sign)) gotKill(L.at - 600);   // the sign pops up with the kill: a look ago at most
  });
  // One kill: one mark (5 s apart). Marks within 45 s of each other join the same clip on the laptop. Twelve kill marks
  // in five minutes is a long fight: kill clips rest for 15 minutes (chat's RIPs and Ctrl+Alt+K carry on).
  function gotKill(when) {
    const now = Date.now();
    if (now - lastKill < 5 * SEC) return;
    lastKill = now;
    killRun = killRun.filter((t) => now - t < 5 * 60 * SEC);
    if (now < killRest) return;
    killRun.push(now);
    if (killRun.length >= 12) {
      killRest = now + 15 * 60 * SEC; killRun = [];
      note = `Lots of kills in a row: kill clips rest until ${clock(killRest)}.`; draw();
      return;
    }
    const near = killRun.filter((t) => now - t < 45 * SEC).length;
    mark("game", "", `${gameName()}: ${near > 1 ? `Sheamus got another kill (${near} in a row)` : "Sheamus got a kill"}`, when)
      .then((j) => { if (j.ok) { note = `Clipped your kill at ${clock(when || now)}.`; draw(); } });
  }
  const spot = (b) => {
    const cx = (b[0] + b[2] + 1) / 2 / KE.GW, cy = (b[1] + b[3] + 1) / 2 / KE.GH;
    const v = cy < 0.34 ? "top" : cy > 0.66 ? "bottom" : "middle", h = cx < 0.34 ? "left" : cx > 0.66 ? "right" : "";
    return h ? `${v} ${h}` : v === "middle" ? "middle" : `${v} middle`;
  };
  // He just pressed Ctrl+Alt+K (or Clip) for a kill while teaching: once the next looks are in (a sign needs two looks
  // to hold still), hand Rosin the few seconds around the press.
  // back: how long ago the kill really was beyond a key press ("that was a kill" said aloud comes a couple of seconds late).
  function teachPress(back = 0) {
    const k = gameKey(), name = gameName(), at = Date.now() - Math.max(0, Math.min(4 * SEC, Number(back) || 0));
    if (!k) return;
    setTimeout(() => {
      if (teach !== k) return;
      const looks = kLooks.filter((L) => L.at >= at - 4 * SEC && L.at <= at + 1.5 * SEC).map((L) => ({ sc: L.sc, col: L.col, at: L.at / SEC }));
      if (looks.filter((L) => L.sc).length < 3) {
        kDbg.miss = { inWindow: looks.length, scored: looks.filter((L) => L.sc).length, all: kLooks.length, at, last: kLastAt };
        note = "Rosin couldn't see the game moving just then, so that one didn't count. Keep the game shared in ⋯ → Watch, and press right after a kill.";
        R.status(note, true); draw(); return;
      }
      const rec = signs[k] || (signs[k] = { maps: [] });
      rec.maps = Array.isArray(rec.maps) ? rec.maps : [];
      rec.maps.push(KE.teachMap(looks, at / SEC)); while (rec.maps.length > 6) rec.maps.shift();
      const sign = KE.learn(rec.maps, learnOpts());
      if (sign) {
        Object.assign(rec, { sign, aspect: kShape, paused: false, at: Date.now() });
        teach = ""; shapeWarned = "";
        note = `Got it: Rosin spots your ${name} kills now, by what pops up at the ${spot(sign.box)} of the screen.`;
      } else note = rec.maps.length < 3 ? `Kill ${rec.maps.length} of 3 shown. Press Ctrl+Alt+K right after your next kill.`
        : `Rosin can't find one thing that shows on every kill yet (${rec.maps.length} shown). Show it another kill, or tap Stop teaching.`;
      saveSigns(); R.status(note); draw();
    }, 1600);
  }
  function teachStart() {
    if (!gameKey()) return;
    if (!sharing()) { note = "Share the game in ⋯ → Watch first, on the device you play on, then tap Teach kills."; R.status(note, true); draw(); return; }
    if (!momentsOn()) { note = "Game moments are off in the Clips settings: turn them on to clip your kills."; R.status(note, true); draw(); return; }
    const rec = signs[gameKey()];
    if (rec && !rec.sign) rec.maps = [];   // a teach that never finished starts over
    teach = gameKey();
    note = `Teaching ${gameName()} kills: press Ctrl+Alt+K (or Clip${isFortnite() ? ', or say "that was a kill"' : ""}) right after each of your next 3 kills.`;
    R.status(note); draw();
  }
  function teachStop() { teach = ""; note = "Stopped teaching."; draw(); }
  function killsPause(p) { const m = mine(); if (!m) return; m.paused = !!p; saveSigns(); note = p ? `Kill clips for ${gameName()} are paused.` : `Kill clips for ${gameName()} are back on.`; draw(); }
  function killsForget() { const k = gameKey(); if (!k) return; delete signs[k]; if (teach === k) teach = ""; saveSigns(); note = `Rosin forgot how your ${gameName()} kills look.`; draw(); }
  function killLine() {
    if (!playing() || pl?.moments === false || !KE) return "";
    const m = mine();
    if (teaching()) return `Teaching ${gameName()} kills: ${m?.maps?.length || 0} of 3 shown. Press Ctrl+Alt+K right after a kill.`;
    if (m?.sign) {
      if (m.paused) return `Kill clips for ${gameName()} are paused.`;
      const rest = Date.now() < killRest ? ` Resting until ${clock(killRest)} (lots of kills in a row).` : "";
      return `Rosin clips your ${gameName()} kills it sees in ⋯ → Watch (what pops up at the ${spot(m.sign.box)}).${rest}` + (sharing() ? "" : " Share the game in Watch on this device for it to see them.");
    }
    return `Rosin can clip your ${gameName()} kills once you show it a few: tap Teach kills on the device sharing the game in ⋯ → Watch.`;
  }
  // The buttons in ⋯ → Video → Clips.
  function killBox() {
    if (!playing() || pl?.moments === false || !KE || !isSheamus()) return null;
    const box = el("div", "cl-btns gm-kills-row"), m = mine();
    const btn = (label, fn) => { const b = el("button", "", label); b.type = "button"; b.addEventListener("click", fn); return b; };
    if (teaching()) box.append(btn("Stop teaching", teachStop));
    else box.append(btn(m?.sign ? "Teach kills again" : "Teach kills", () => { if (m?.sign) { delete m.sign; m.maps = []; saveSigns(); } teachStart(); }));
    if (m?.sign) box.append(btn(m.paused ? "Resume kill clips" : "Pause kill clips", () => killsPause(!m.paused)), btn("Forget kills", killsForget));
    return box;
  }

  // ---------- what Rosin knows ----------
  H.extraPrompt.push(() => !pl?.on || pl.source === "minecraft" || !isSheamus() ? "" :
    `Sheamus is playing ${pl.name} right now. Rosin clips his game moments by itself (a wave of RIPs or "clip it" in chat, his Ctrl+Alt+K${killsOn() ? ", his kills" : ""}); ` +
    `when he asks you to clip something, use clip_that as always. Keep ${pl.name} talk short and in your own fantasy voice.`);

  // ---------- the chip on the main screen (while he plays, but not for Minecraft or Fortnite, which have their own) ----------
  const chip = el("div", "gm-chip"); chip.hidden = true;
  const chipName = el("button", "gm-name", "Game"); chipName.type = "button";
  chipName.addEventListener("click", () => { try { B.clips?.open(true); } catch {} });
  const chipClip = el("button", "gm-clip", "Clip"); chipClip.type = "button";
  chipClip.addEventListener("click", () => { if (teaching()) teachPress(); clipNow("the Clip button"); });
  const chipKills = el("button", "gm-kills", "Teach kills"); chipKills.type = "button";
  chipKills.addEventListener("click", () => { if (teaching()) teachStop(); else if (killsOn() || mine()?.sign) killsPause(!mine().paused); else teachStart(); });
  chip.append(chipName, chipKills, chipClip);
  const status = document.getElementById("status");
  status.parentNode.insertBefore(chip, status.nextSibling);

  const where = () => pl.source === "twitch" ? "your Twitch category" : `${pl.store ? pl.store + " on " : ""}${pl.from || "the Windows app"}`;
  function line() {
    if (!playing()) return "";
    const moments = pl?.moments === false ? "Game moments are off; clips still say what you played."
      : "Rosin clips a wave of RIPs or \"clip it\" in chat, and Ctrl+Alt+K on the Windows app.";
    const kl = killLine();
    return `Playing ${gameName()} (from ${pl?.on ? where() : "Fortnite mode"}). ${moments}${kl ? " " + kl : ""}`;
  }
  function draw() {
    // Fortnite has its own chip with a Clip button (rosin-fortnite.js); this one shows only if that one doesn't.
    const fortnite = !!document.querySelector(".fn-chip:not([hidden])");
    const on = !!pl?.on && pl.source !== "minecraft" && !fortnite && isSheamus();
    chip.hidden = !on;
    if (on) {
      chipName.textContent = pl.name;
      chipName.setAttribute("aria-label", `${pl.name} clips: open Clips`);
      chipClip.setAttribute("aria-label", `Clip this ${pl.name} moment`);
      const m = mine();
      chipKills.hidden = !KE || pl.moments === false;
      chipKills.textContent = teaching() ? `Teaching ${m?.maps?.length || 0}/3` : m?.sign ? (m.paused ? "Kills off" : "Kills on") : "Teach kills";
      chipKills.setAttribute("aria-label", teaching() ? `Teaching ${pl.name} kills, ${m?.maps?.length || 0} of 3 shown: tap to stop`
        : m?.sign ? `${pl.name} kill clips ${m.paused ? "paused: tap to resume" : "on: tap to pause"}` : `Teach Rosin your ${pl.name} kills`);
      chipKills.classList.toggle("on", !!m?.sign && !m.paused);
    }
    try { B.clips?.redraw?.(); } catch {}
    try { B.fortnite?.drawKills?.(); } catch {}   // the Fortnite chip's kills button and Watch section
    H.fit();
  }

  load();
  // Sync brings every change; this is the slow fallback, and lets the game go when the app stops saying it.
  H.tick(60 * SEC, load);
  // The laptop forgets the app's game after a minute without word, so say it again while it runs.
  H.tick(20 * SEC, () => { if (any) { sent = 0; report(any); } });
  // Watch starting or stopping changes what the kill lines say.
  H.tick(5 * SEC, () => { const sh = sharing(); if (sh !== draw.sharing) { draw.sharing = sh; draw(); } });
  B.game = { eyes: { looks: () => kLooks, shape: () => kShape }, state: () => pl, line, note: () => note, clip: clipNow, report, draw, killBox, kills: { teaching, start: teachStart, stop: teachStop, press: teachPress,
    on: killsOn, line: killLine, wanted: () => !!(KE && momentsOn() && isSheamus()),
    pause: killsPause, forget: killsForget, sign: () => mine(), lastKill: () => lastKill, looks: () => kLooks.length, debug: () => ({ ...kDbg, looks: kLooks.length,
    scored: kLooks.filter((L) => L.sc).length, moving: kLooks.slice(-5).map((L) => Math.round(L.moving * 100) / 100) }) } };
})();
