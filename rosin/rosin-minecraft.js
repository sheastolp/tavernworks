/* rosin-minecraft.js: auto clips know Minecraft, Bedrock Edition and Java Edition (load after rosin-fortnite.js, with
 * rosin-minecraft-eyes.js before it).
 *
 * Minecraft mode comes on by itself when:
 *   - the Rosin Windows app sees Minecraft running on that PC: Bedrock is Minecraft.Windows.exe (Store or Xbox app, Preview
 *     too), Java is a javaw.exe whose window says Minecraft. It only reads Windows' list of running programs, the same
 *     list Task Manager shows: nothing of the game is opened, read or changed.
 *   - or OBS is on a scene with "Minecraft" in its name
 * or when Sheamus sets it On in ⋯ → Video → Clips → Settings. The laptop keeps the mode (/api/clips, "Auto clips" in
 * local-ai/gate/server.mjs), so every device knows, and every clip made while it's on is labelled with the game and
 * gets a Minecraft title and caption.
 *
 * Minecraft moments (each one makes a clip, the same as busy chat or !clip; switch them off in the Clips settings):
 *   - his death screen ("You died!"), seen in the window he shares in ⋯ → Watch, on the device sharing it. Only pixels
 *     of that window on that device; no picture leaves it.
 *   - his kills, mobs and players, seen the same way: something near the crosshair flashes red and goes, then his XP
 *     bar grows or a death message shows in chat (rosin-minecraft-eyes.js says what it can't see). Kills close together
 *     make one clip; a steady run of them (a mob farm) rests kill clips for a while. "My Minecraft kills" in the Clips
 *     settings switches just these off.
 *   - a wave of F, RIP or o7 in Twitch chat (three viewers or more within 20 seconds), on the device answering chat
 *   - Ctrl+Alt+K on the Rosin Windows app (even inside the game), or the Clip button on the Minecraft chip
 * Hidden in OBS, and only for Sheamus.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin, EYES = window.RosinMinecraftEyes;
  if (!H || !R || R.OBS) return;
  const SEC = 1000;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const here = () => { try { return H.answerHere ? !!H.answerHere() : true; } catch { return true; } };
  const onAir = () => { try { return H.twitch().on; } catch { return false; } };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  let mc = null;               // the laptop's view: { on, mode, edition, running, from, scene, name, moments }
  let lastDeath = 0, lastWave = 0, note = "";
  let lastKill = 0, killRun = [], killRest = 0;   // kill marks: when, and the recent ones (a mob farm rests them)

  async function call(kind, body = {}) {
    const r = await fetch(H.GATE + "/api/clips/" + kind, H.gopts({ method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: H.timeout(15 * SEC), cache: "no-store" }));
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error("The laptop's gate needs its update for Minecraft clips. Steps: tavernworks.dev/local-ai/#clips");
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }
  function got(m) {
    if (!m || typeof m.on !== "boolean") return;
    const sig = JSON.stringify(m);
    if (sig === got.sig) return;
    got.sig = sig; mc = m;
    draw();
  }
  window.addEventListener("rosin-sync-state", (e) => got(e.detail?.minecraft));
  window.addEventListener("rosin-game-state", (e) => got(e.detail?.minecraft));   // a Clips settings change, right away
  async function load() { try { got((await call("list")).minecraft); } catch {} }

  // ---------- the Windows app: Minecraft running, and Ctrl+Alt+K ----------
  const gameLabel = () => (H.device() === "handheld" ? "the Windows handheld" : "the Windows PC");
  let game = null, gameSent = 0, gameSig = "";
  async function report(g) {
    game = g;
    const sig = `${g.minecraft}|${g.mcLauncher}`;
    if (sig === gameSig && Date.now() - gameSent < 15 * SEC) return;
    gameSig = sig; gameSent = Date.now();
    try { got((await call("game", { minecraft: g.minecraft, launcher: g.mcLauncher, label: gameLabel() })).minecraft); } catch {}
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data || {};
    if (d.__rosinGame && d.game) report({ minecraft: d.game.minecraft === "bedrock" || d.game.minecraft === "java" ? d.game.minecraft : "", mcLauncher: d.game.mcLauncher === true });
    else if (d.__rosinClip === "minecraft") clipNow("Ctrl+Alt+K");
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
  async function clipNow(how) {
    const j = await mark("tap", "Sheamus", `Minecraft, ${how}`);
    note = j.ok ? (j.merged ? "Added to the clip Rosin was already making."
      : j.item?.local ? `Clipped from ${j.item.recLabel || "your PC"}'s recording. It'll be in Clips in a minute or so.`
      : "Clipped. Rosin cuts it once Twitch has saved this part of the stream.") : j.error || "Couldn't clip just now.";
    R.status(note, !j.ok);
    draw();
    return j;
  }
  const momentsOn = () => !!(mc?.on && mc.moments !== false && B.clips?.state?.().settings?.on !== false);
  const killsOn = () => momentsOn() && mc.kills !== false;
  // Watch looks about every 600 ms instead of every 1.2 s while Rosin looks for his deaths and kills (a hit's red lasts
  // half a second).
  if (B.watch) B.watch.fast = () => momentsOn() && isSheamus();

  // His death screen and his kills, in the shared window (⋯ → Watch), looked at with every new frame while Minecraft
  // mode is on.
  const looks = [];
  let streak = 0, deathFrom = 0, lastFrameAt = 0, bar = null;
  H.tick(300, () => {
    if (!EYES || !momentsOn() || !isSheamus()) { looks.length = 0; streak = 0; bar = null; return; }
    const f = B.watch?.frame?.();
    if (!f || !f.img || f.at === lastFrameAt || Date.now() - f.at > 4 * SEC) return;
    if (lastFrameAt && f.at - lastFrameAt > 5 * SEC) { looks.length = 0; streak = 0; }   // a gap: start the history over
    lastFrameAt = f.at;
    let L;
    try { L = { ...EYES.look(f.img, bar), at: f.at }; } catch { return; }
    if (L.hud?.xp && !L.hud.xp.empty) bar = L.hud.xp;
    const dead = EYES.deathScreen(L, looks);
    const seen = {};   // killSeen says when the hit was: the kill itself, a few seconds before its XP shows
    const kill = !dead && killsOn() && Date.now() - lastDeath > 10 * SEC ? EYES.killSeen(L, looks, seen) : "";
    looks.push(L); while (looks.length > 30) looks.shift();
    streak = dead ? streak + 1 : 0;
    if (streak === 1) deathFrom = L.at;
    // Twice in a row, and not again for 45 s (the screen stays up until he respawns).
    if (streak >= 2 && Date.now() - lastDeath > 45 * SEC) {
      lastDeath = Date.now(); streak = 0;
      mark("game", "", `${mc.name || "Minecraft"}: Sheamus died`, (deathFrom || L.at) - SEC).then((j) => { if (j.ok) { note = `Clipped your death at ${clock(lastDeath)}.`; draw(); } });
    }
    if (kill) gotKill(kill, seen.hitAt || L.at);
  });
  // A kill: one mark each (8 s apart, so one kill's XP and message aren't two). Marks within 45 s of each other join
  // the same clip on the laptop. Twelve or more kill marks in five minutes looks like a mob farm: kill clips rest for
  // 15 minutes (deaths and the rest carry on).
  function gotKill(how, when) {
    const now = Date.now();
    if (now - lastKill < 8 * SEC) return;
    lastKill = now;
    killRun = killRun.filter((t) => now - t < 5 * 60 * SEC);
    if (now < killRest) return;
    killRun.push(now);
    if (killRun.length >= 12) {
      killRest = now + 15 * 60 * SEC; killRun = [];
      note = `Lots of kills in a row (a mob farm?): kill clips rest until ${clock(killRest)}.`; draw();
      return;
    }
    const near = killRun.filter((t) => now - t < 45 * SEC).length;
    const what = how === "chat" ? "Sheamus got a kill (the death message showed in chat)" : "Sheamus got a kill";
    mark("game", "", `${mc.name || "Minecraft"}: ${near > 1 ? `Sheamus got another kill (${near} in a row)` : what}`, when)
      .then((j) => { if (j.ok) { note = `Clipped your kill at ${clock(when || now)}.`; draw(); } });
  }

  // ---------- the Windows app: Watch takes Minecraft's window by itself ----------
  // Deaths and kills are only seen in a shared window, so while the app sees Minecraft running (and Minecraft moments are
  // on) Rosin shares Minecraft's own window with Watch, without the picker. If he stops that share, Rosin leaves it until
  // Minecraft closes and opens again. A window he shared himself is left alone; the auto share ends with Minecraft.
  const RDESK = window.RosinDesk;
  let autoTried = 0, autoHad = false, autoOff = false;
  H.tick(5 * SEC, async () => {
    const W = B.watch, st = W?.state?.();
    if (!W || !st || typeof RDESK?.autoShare !== "function") return;
    const running = !!game?.minecraft;
    if (!running) {
      autoOff = false; autoTried = 0;
      if (autoHad && st.auto) W.stop();
      autoHad = false;
      return;
    }
    if (autoHad && !st.sharing) { autoHad = false; autoOff = true; draw(); }   // he stopped it: leave it until Minecraft opens again
    if (st.sharing || autoOff || !momentsOn() || !isSheamus() || Date.now() - autoTried < 60 * SEC) return;
    autoTried = Date.now();
    try {
      if (!(await RDESK.autoShare("minecraft"))) return;
      if (await W.share({ auto: true })) { autoHad = true; draw(); }
    } catch {}
  });

  // A wave of F / RIP / o7 in chat, on the device answering chat.
  const RIP = /^(?:f+|ff+|rip+(?:\s+\w+){0,2}|r\.i\.p\.?|o7|press f|f in (?:the )?chat|rest in (?:peace|pieces)|he died|you died|dead)[\s!.]*$/i;
  const waves = new Map();   // login -> time
  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind !== "chat" || d.bot || !momentsOn() || !onAir() || !here()) return;
    if (!RIP.test(String(d.text || "").trim())) return;
    const now = Date.now();
    waves.set(String(d.login || d.user || "").toLowerCase(), now);
    for (const [k, t] of waves) if (now - t > 20 * SEC) waves.delete(k);
    if (waves.size >= 3 && now - lastWave > 90 * SEC) {
      lastWave = now; const n = waves.size; waves.clear();
      mark("game", "", `${mc.name || "Minecraft"}: chat said RIP (${n} viewers)`);
    }
  });

  // ---------- what Rosin knows ----------
  H.extraPrompt.push(() => !mc?.on ? "" :
    `Sheamus is playing ${mc.name || "Minecraft"} right now. Rosin clips his Minecraft moments by itself (his deaths and kills, chat's RIPs, his Ctrl+Alt+K); ` +
    "when he asks you to clip something, use clip_that as always. Keep Minecraft talk short and in your own fantasy voice.");

  // ---------- the chip on the main screen (only while Minecraft mode is on) ----------
  const chip = el("div", "mc-chip"); chip.hidden = true;
  const chipName = el("button", "mc-name", "Minecraft"); chipName.type = "button";
  chipName.setAttribute("aria-label", "Minecraft clips: open Clips");
  chipName.addEventListener("click", () => { try { B.clips?.open(true); } catch {} });
  const chipClip = el("button", "mc-clip", "Clip"); chipClip.type = "button";
  chipClip.setAttribute("aria-label", "Clip this Minecraft moment");
  chipClip.addEventListener("click", () => clipNow("the Clip button"));
  chip.append(chipName, chipClip);
  const status = document.getElementById("status");
  status.parentNode.insertBefore(chip, status.nextSibling);

  function line() {
    if (!mc) return "";
    if (!mc.on) return mc.mode === "off" ? "Minecraft mode is off." : mc.launcher ? "The Minecraft Launcher is open; Minecraft mode starts with the game."
      : "Minecraft mode starts by itself when the Rosin Windows app sees Minecraft (Bedrock or Java) running, or OBS is on a Minecraft scene.";
    const where = mc.running ? ` on ${mc.from || "the Windows app"}` : mc.scene ? ` (OBS's Minecraft scene)` : "";
    const ws = B.watch?.state?.() || {}, sharing = !!ws.sharing;
    const kills = mc.kills !== false && Date.now() >= killRest;
    const seen = ws.auto ? " it sees in Minecraft's window (Watch shares it by itself while Minecraft runs on this PC)"
      : sharing ? " it sees in Watch"
      : autoOff ? " once you share the game in ⋯ → Watch (you stopped the automatic share; it comes back when Minecraft restarts)"
      : game?.minecraft && typeof RDESK?.autoShare === "function" ? " it sees in Minecraft's window (Watch shares it by itself in a moment)"
      : " once you share the game in ⋯ → Watch";
    const moments = mc.moments === false ? "Minecraft moments are off; clips still say it's Minecraft."
      : `Rosin clips your deaths${kills ? " and kills" : ""}${seen}, a wave of RIPs in chat, and Ctrl+Alt+K.`
        + (mc.kills !== false && !kills ? ` Kill clips rest until ${clock(killRest)} (lots of kills in a row).` : "");
    return `${mc.name || "Minecraft"} is on${where}. ${moments}`;
  }
  function draw() {
    const on = !!mc?.on && isSheamus();
    chip.hidden = !on;
    chipName.textContent = mc?.edition === "bedrock" ? "Minecraft Bedrock" : mc?.edition === "java" ? "Minecraft Java" : "Minecraft";
    try { B.clips?.redraw?.(); } catch {}
    H.fit();
  }

  load();
  // Sync brings every change; this is the slow fallback, and turns Minecraft mode off when the app stops reporting.
  H.tick(30 * SEC, load);
  H.tick(20 * SEC, () => { if (game && game.minecraft) { gameSent = 0; report(game); } });
  B.minecraft = { state: () => mc, line, note: () => note, clip: clipNow, report, lastDeath: () => lastDeath, lastKill: () => lastKill };
})();
