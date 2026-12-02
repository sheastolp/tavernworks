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
  async function mark(reason, by, text) {
    const C = B.clips;
    if (!C?.call) return { ok: false, error: "Clips aren't loaded." };
    try {
      const j = await C.call("mark", { reason, by, note: text }, 15 * SEC);
      try { C.refresh(); } catch {}
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  }
  async function clipNow(how) {
    const j = await mark("tap", "Sheamus", `Minecraft, ${how}`);
    note = j.ok ? (j.merged ? "Added to the clip Rosin was already making." : "Clipped. Rosin cuts it once Twitch has saved this part of the stream.") : j.error || "Couldn't clip just now.";
    R.status(note, !j.ok);
    draw();
    return j;
  }
  const momentsOn = () => !!(mc?.on && mc.moments !== false && B.clips?.state?.().settings?.on !== false);

  // His death screen, in the shared window (⋯ → Watch), looked at about once a second while Minecraft mode is on.
  const looks = [];
  let streak = 0, lastFrameAt = 0;
  H.tick(1100, () => {
    if (!EYES || !momentsOn() || !isSheamus()) { looks.length = 0; streak = 0; return; }
    const f = B.watch?.frame?.();
    if (!f || !f.img || f.at === lastFrameAt || Date.now() - f.at > 4 * SEC) return;
    lastFrameAt = f.at;
    let L;
    try { L = { ...EYES.look(f.img), at: f.at }; } catch { return; }
    const dead = EYES.deathScreen(L, looks);
    looks.push(L); while (looks.length > 14) looks.shift();
    streak = dead ? streak + 1 : 0;
    // Twice in a row, and not again for 45 s (the screen stays up until he respawns).
    if (streak >= 2 && Date.now() - lastDeath > 45 * SEC) {
      lastDeath = Date.now(); streak = 0;
      mark("game", "", `${mc.name || "Minecraft"}: Sheamus died`).then((j) => { if (j.ok) { note = `Clipped your death at ${clock(lastDeath)}.`; draw(); } });
    }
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
    `Sheamus is playing ${mc.name || "Minecraft"} right now. Rosin clips his Minecraft moments by itself (his deaths, chat's RIPs, his Ctrl+Alt+K); ` +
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
    const sharing = !!B.watch?.state?.().sharing;
    const moments = mc.moments === false ? "Minecraft moments are off; clips still say it's Minecraft."
      : `Rosin clips your deaths${sharing ? " it sees in Watch" : " once you share the game in ⋯ → Watch"}, a wave of RIPs in chat, and Ctrl+Alt+K.`;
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
  B.minecraft = { state: () => mc, line, note: () => note, clip: clipNow, report, lastDeath: () => lastDeath };
})();
