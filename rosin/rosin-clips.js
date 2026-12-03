/* rosin-clips.js: automatic clips from Sheamus's Twitch streams, ready for Instagram Reels, YouTube Shorts and the rest
 * (load after rosin-youtube.js).
 *
 * The laptop's gate (/api/clips, "Auto clips" in local-ai/gate/server.mjs) keeps the list and does the cutting. This page
 * tells it when something happened, and shows what it made:
 *   - when chat suddenly gets busy (the laptop notices that by itself from the Twitch chip's counts)
 *   - "!clip" in Twitch chat from Sheamus, a mod or a VIP (Rosin says "Clipped!" in chat)
 *   - a raid, five or more gifted subs, or a cheer of 100 bits or more
 *   - Rosin laughing or gasping at chat (off unless he turns it on)
 *   - his own "Clip that" tap here, or "Rosin, clip that"
 *   - Minecraft moments while he plays Minecraft, Bedrock or Java (rosin-minecraft.js: his death screen, chat's RIPs,
 *     Ctrl+Alt+K); clips made then are labelled with the game
 *   - game moments in any other game, Dying Light or any little game (rosin-game.js: chat's RIPs or "clip it",
 *     Ctrl+Alt+K); clips made then are labelled with the game too
 * Once Twitch has saved that part of the stream, the laptop cuts it two ways: tall 1080x1920 (Reels, Shorts, TikTok)
 * and wide (YouTube, X). Rosin writes a title and a caption with the Twitch link.
 * Off stream (not live on Twitch), the same moments clip from the Rosin Windows app's own short recording of the game
 * instead (apps/rosin-desktop/replay.js, rosin-replay.js): a line here says whether that PC is recording, and
 * Settings has "Record my games when I'm not live" to turn it off.
 *
 * ⋯ → ✂️ Clips: watch each one, Save it (the phone's Movies/Rosin in the Android app, a download elsewhere), Share it
 * (the share sheet, straight to Instagram or YouTube), copy the caption, edit, keep, delete, or put it on the 📺 YouTube
 * Waiting list. Open clips folder shows where saved clips went: Videos\Rosin Clips in File Explorer on the Windows app,
 * Movies/Rosin on the Android app, the browser's Downloads elsewhere.
 * Nothing is posted anywhere by Rosin: every upload is his own tap. Only one device marks chat's moments
 * (the one answering chat). Hidden in OBS, and only for Sheamus.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || R.OBS) return;
  const SETUP = "tavernworks.dev/local-ai/#clips";
  const SEC = 1000;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (label, fn, cls) => { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", fn); return b; };
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const dayOf = (t) => new Date(t).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const RN = window.RosinNative;
  const nativeSave = !!(RN && typeof RN.saveVideo === "function");
  const nativeShare = !!(RN && typeof RN.shareVideo === "function");
  const RD = window.RosinDesk;   // the Rosin Windows app (apps/rosin-desktop/preload.js)
  const deskSave = !!(RD && typeof RD.openClips === "function");   // 1.1.0 on: saved clips go to Videos\Rosin Clips

  let st = { loaded: false, why: "", items: [], settings: null, tools: {}, twitch: {}, youtube: false };
  const videos = new Map();
  let busyIds = new Set(), errs = new Map(), notes = new Map(), editing = null, shapeOf = new Map(), playing = new Set(), setOpen = false, tapNote = "";
  let seen = Number(H.store.get("clipsSeen", 0)) || 0;

  async function call(kind, body = {}, ms = 30 * SEC) {
    const r = await fetch(H.GATE + "/api/clips/" + kind, H.gopts({ method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: H.timeout(ms), cache: "no-store" }));
    const j = await r.json().catch(() => ({}));
    if (r.status === 404 && kind === "list") throw new Error("The laptop's gate is older than this page. Update it: " + SETUP);
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }
  async function refresh() {
    refresh.at = Date.now();
    try { const j = await call("list", {}, 15 * SEC); st = { ...j, loaded: true, why: "" }; }
    catch (e) { st = { ...st, loaded: true, why: e.message }; }
    tellReady();
    drawBadge();
    // Redraw only when something changed, and never under his finger (an open list, a half-typed caption).
    const sig = JSON.stringify([st.items, st.settings, st.why, st.tools, st.twitch, st.youtube, st.recorder && { ...st.recorder, at: 0 }]);
    if (!panel.hidden && sig !== refresh.sig && !panel.contains(document.activeElement?.matches?.("select, input, textarea") ? document.activeElement : null)) { refresh.sig = sig; draw(); }
  }
  const fileUrl = (it, shape, dl) => `${H.GATE}/api/clips/file?id=${encodeURIComponent(it.id)}&shape=${shape}&peek=${encodeURIComponent(it.peek)}${dl ? "&dl=1" : ""}`;
  // rosin-clip-2026-12-02-minecraft-java-kill-ab12cd34ef-tall.mp4: the day, the game, the moment (a kill or a death), and the clip.
  const slug = (t) => String(t || "").toLowerCase().replace(/\bedition\b/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/, "");
  const momentOf = (it) => { const r = (it.reasons || []).join(" "); return /\bgot (?:a|another) kill\b/i.test(r) ? "kill" : /\bSheamus died\b/i.test(r) ? "death" : ""; };
  const fileName = (it, shape) => ["rosin-clip", new Date(it.at).toISOString().slice(0, 10), slug(it.game), momentOf(it), it.id, shape].filter(Boolean).join("-").replace(/[^\w.-]/g, "") + ".mp4";

  // ---------- marking a moment ----------
  async function mark(reason, by, note) {
    try {
      const j = await call("mark", { reason, by, note }, 15 * SEC);
      if (j.ok) { if (!panel.hidden) refresh(); else H.later(800, refresh); }
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  }
  async function clipThat() {
    const j = await mark("tap", "Sheamus", "");
    tapNote = j.ok ? (j.merged ? "Added to the clip Rosin was already making of this moment."
      : j.item?.local ? `Clipped from ${j.item.recLabel || "your PC"}'s recording. It'll be in Clips in a minute or so.`
      : "Clipped. Rosin cuts it once Twitch has saved this part of the stream, usually a few minutes.")
      : j.error || "Couldn't clip just now.";
    R.status(tapNote, !j.ok);
    if (!panel.hidden) draw();
    return j;
  }

  // Twitch chat. Only the device that answers chat marks moments, so a phone and a PC both watching don't clip twice.
  const here = () => { try { return H.answerHere ? !!H.answerHere() : true; } catch { return true; } };
  const onAir = () => { try { return H.twitch().on; } catch { return false; } };
  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (!onAir() || !here() || !st.settings) return;
    if (d.kind === "chat") {
      if (d.bot || d.flagged) return;
      const m = String(d.text || "").match(/^!clip\b\s*(.*)$/i);
      const chan = String(H.twitch().channel || "").toLowerCase();
      const trusted = (d.badges || []).some((b) => b === "broadcaster" || b === "moderator" || b === "vip") || d.login === chan;
      if (m && trusted) { mark("command", d.user, m[1].slice(0, 100)); return; }
      const bits = Number(d.tags?.bits) || 0;
      if (bits >= 100) mark("event", "", `${d.user} cheered ${bits} bits`);
    } else if (d.kind === "notice") {
      const t = d.tags || {}, id = t["msg-id"], who = t["msg-param-displayName"] || t["display-name"] || t.login || "someone";
      if (id === "raid") { const n = Number(t["msg-param-viewerCount"]) || 0; mark("event", "", `Raid from ${who}${n ? ` with ${n}` : ""}`); }
      else if (id === "submysterygift") { const n = Number(t["msg-param-mass-gift-count"]) || 1; if (n >= 5) mark("event", "", `${who} gifted ${n} subs`); }
    }
  });
  // Rosin laughing or gasping at chat: a reaction worth a look, when he's switched that on.
  window.addEventListener("rosin-chat-answered", (e) => {
    const a = String(e.detail?.answer || "");
    if (!st.settings?.on || !st.settings.rosin || !onAir() || !here()) return;
    const f = a.match(/^\s*\[(laugh|surprise)\]/i);
    if (f) mark("rosin", "", f[1].toLowerCase() === "laugh" ? "Rosin burst out laughing" : "Rosin was surprised");
  });
  // "Rosin, clip that" (here, or as his own line in Twitch chat).
  const CLIP_SAID = /^(?:(?:hey |ok |okay |yo )?rosin[,:!]?\s+)?(?:please\s+)?(?:clip (?:that|this|it)|make (?:a|that a) clip|clip that moment)(?:\s+please)?[.!]*$/i;
  H.instantTest.push((t) => CLIP_SAID.test(String(t).trim()));
  H.instant.push(async (text) => {
    if (!CLIP_SAID.test(String(text).trim()) || !isSheamus()) return null;
    const j = await clipThat();
    return j.ok ? { reply: "[happy] Clipped.", status: tapNote } : { reply: "[confused] I couldn't clip that just now.", status: tapNote, bad: true };
  });

  // ---------- the panel (⋯ → ✂️ Clips) ----------
  const panel = el("div", "tray"); panel.id = "clips"; panel.hidden = true;
  panel.setAttribute("aria-label", "Rosin's clips from your stream, tall and wide, to save or share");
  document.getElementById("controls").insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "✂️ Clips"); openBtn.type = "button"; openBtn.id = "btn-clips";
  openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "clips");
  H.quick.append(openBtn);
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  const TRAYS = ["more", "changes", "compass", "faces", "log", "initiative", "music", "twitch", "solo", "discord", "watch", "obsws", "host", "yt"];
  document.addEventListener("click", (e) => {   // another tray opening closes this one
    const b = e.target.closest?.("[aria-controls]");
    if (b && b !== openBtn && !panel.hidden && b.getAttribute("aria-controls") !== "more" && !panel.contains(b)) openPanel(false);
  }, true);
  function openPanel(open) {
    panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      for (const id of TRAYS) {   // one tray at a time keeps a phone screen usable
        const e = document.getElementById(id);
        if (e && !e.hidden) { e.hidden = true; document.querySelectorAll(`[aria-controls="${id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false")); }
      }
      seen = Date.now(); H.store.set("clipsSeen", seen);
      draw(); refresh();
    } else { playing.clear(); for (const v of videos.values()) { try { v.pause(); } catch {} } }
    H.fit();
  }
  // A clip that's just finished: the status line says where it is (once, on every device he's using).
  let readyIds = null;
  function tellReady() {
    if (!isSheamus() || !Array.isArray(st.items)) return;
    const ids = new Set(st.items.filter((x) => x.state === "ready").map((x) => x.id));
    if (readyIds) {
      const fresh = st.items.filter((x) => x.state === "ready" && !readyIds.has(x.id));
      if (fresh.length) {
        const it = fresh[0], what = it.title ? `“${it.title}”` : it.game ? `your ${it.game} clip` : "your clip";
        R.status(`Clip ready: ${what}${fresh.length > 1 ? ` and ${fresh.length - 1} more` : ""}. It's in ⋯ → Video → Clips${deskSave ? "; Save puts it in Videos\\Rosin Clips" : ""}.`);
      }
    }
    readyIds = ids;
  }
  function drawBadge() {
    const n = (st.items || []).filter((x) => x.state === "ready" && x.at > seen).length;
    openBtn.textContent = n ? `✂️ Clips (${n})` : "✂️ Clips";
    openBtn.hidden = !isSheamus();
  }

  function head() {
    const out = [el("p", "cl-title", "✂️ Clips from your stream")];
    const t = st.tools || {}, s = st.settings;
    let line;
    if (!st.loaded) line = "Checking the laptop…";
    else if (st.why) line = st.why;
    else if (!t.ffmpeg) line = `The laptop needs ffmpeg to cut clips. Steps: ${SETUP}`;
    else if (!t.ytdlp && !st.recorder) line = `The laptop needs ${[!t.ffmpeg && "ffmpeg", !t.ytdlp && "yt-dlp"].filter(Boolean).join(" and ")} to cut clips. Steps: ${SETUP}`;
    else if (!st.twitch?.linked) line = `Link Rosin's Twitch account first (⋯ → Host or ⋯ → Twitch). Steps: ${SETUP}`;
    else line = `${s?.on ? "Auto clipping is on" : "Auto clipping is off"}${st.twitch.channel ? " for #" + st.twitch.channel : ""}. Tall clips fit Instagram Reels, YouTube Shorts and TikTok; wide ones fit YouTube.`;
    out.push(el("p", st.why ? "cl-note cl-bad" : "cl-dim", line));
    const row = el("div", "cl-btns");
    row.append(button("Clip that", clipThat, "cl-primary"), button("Open clips folder", openFolder, "cl-folder"),
      button(setOpen ? "Hide settings" : "Settings", () => { setOpen = !setOpen; draw(); }));
    out.push(row);
    if (folderNote) out.push(el("p", "cl-note cl-folder-note", folderNote));
    const recLine = recNote();
    if (recLine) out.push(el("p", "cl-note cl-rec", recLine));
    const mcLine = B.minecraft?.state?.()?.on ? B.minecraft.line() : "";
    if (mcLine) out.push(el("p", "cl-note cl-mc", mcLine));
    const gmLine = !mcLine && B.game?.line ? B.game.line() : "";
    if (gmLine) out.push(el("p", "cl-note cl-gm", gmLine));
    const kb = !mcLine && B.game?.killBox ? B.game.killBox() : null;   // Teach kills, pause, forget (rosin-game.js)
    if (kb) out.push(kb);
    if (tapNote) out.push(el("p", "cl-note", tapNote));
    if (setOpen && s) out.push(settingsBox(s));
    return out;
  }
  // Off stream: how the Rosin Windows app's recording is doing (the laptop hears from it every 10 seconds).
  function recNote() {
    const r = st.recorder, s = st.settings;
    if (!st.loaded || st.why || !s) return "";
    if (!r) return s.offline === false ? "" : RD?.replay ? "" : "Off stream, clips come from the Rosin Windows app's own recording while you game. Open the Windows app (1.4.0 or newer) on your gaming PC for that.";
    const pc = r.label || "your PC";
    if (!r.fresh) return Date.now() - (r.at || 0) < 24 * 3600 * SEC ? `Off-stream clips are paused: the Rosin Windows app on ${pc} isn't checking in. Is it open?` : "";
    if (r.why === "live") return `You're live, so clips come from Twitch and ${pc} isn't recording.`;
    if (r.why === "off") return `Recording games for off-stream clips is off. Turn it on in Settings.`;
    if (r.recording) return `Off stream, ${pc} is recording ${r.game || "your game"} for clips${r.sound ? "" : " (no sound)"}${r.secs ? `, the last ${Math.max(1, Math.round(r.secs / 60))} min kept` : ""}.${r.err ? " " + r.err : ""}`;
    if (r.err) return `${pc} couldn't record for off-stream clips: ${r.err}`;
    if (r.why === "starting") return `${pc} is starting its recording of ${r.game || "your game"}…`;
    return `Off stream, ${pc} records for clips once a game is running.`;
  }
  // A settings change can turn Minecraft mode or the game on or off: tell the chips now, not at the next check.
  const shareGame = (j) => { if (j && (j.minecraft || j.playing)) window.dispatchEvent(new CustomEvent("rosin-game-state", { detail: { minecraft: j.minecraft || undefined, playing: j.playing || undefined } })); };
  function settingsBox(s) {
    const box = el("div", "cl-set");
    const put = async (patch) => {
      try { const j = await call("settings", patch); st.settings = j.settings; shareGame(j); } catch (e) { R.status(e.message, true); }
      // Not under his finger: a list he has open, or one he just picked from, would lose its choice.
      const f = document.activeElement;
      if (!(f && panel.contains(f) && f.matches?.("select, input:not([type=checkbox]), textarea"))) draw();
    };
    const tick = (label, k) => { const [w, i] = H.check(label); i.checked = !!s[k]; i.addEventListener("change", () => put({ [k]: i.checked })); return w; };
    box.append(tick("Clip on my stream by itself", "on"));
    const sub = el("div", "cl-sub");
    sub.append(tick("When chat suddenly gets busy", "busy"), tick("When I, a mod or a VIP types !clip", "command"),
      tick("Raids, 5+ gifted subs, 100+ bit cheers", "events"), tick("When Rosin laughs or gasps at chat", "rosin"),
      tick("Game moments: chat's RIPs, my deaths and kills", "game"));
    // Just the kills (a mob farm makes lots), once the laptop knows the switch (its gate update).
    if ("kills" in s) sub.append(tick("My Minecraft kills", "kills"));
    sub.hidden = !s.on;
    box.append(sub, tick("Notice what game I'm playing", "games"), tick('Rosin says "Clipped!" in chat after !clip', "say"));
    // Off stream: the Rosin Windows app's own recording, once the laptop knows the switch (its gate update).
    if ("offline" in s) box.append(tick("Record my games when I'm not live (Rosin Windows app)", "offline"),
      el("p", "cl-dim", "While a game runs and you're off stream, the Windows app keeps the last few minutes of your screen and sound on the PC. Only the part a clip needs goes to the laptop."));
    const pick = (label, k, vals, fmt) => {
      const sel = el("select"); sel.setAttribute("aria-label", label);
      for (const v of vals) { const o = el("option", "", fmt(v)); o.value = v; o.selected = s[k] === v; sel.append(o); }
      sel.addEventListener("change", () => put({ [k]: Number(sel.value) }));
      return H.field(label, sel);
    };
    const row = el("div", "cl-picks");
    row.append(pick("Before the moment", "before", [15, 20, 30, 45, 60], (v) => `${v} s`), pick("After it", "after", [10, 15, 20, 30], (v) => `${v} s`),
      pick("Keep clips for", "keepDays", [3, 7, 14, 30], (v) => `${v} days`));
    // Minecraft mode: auto (the Windows app sees Minecraft, Bedrock or Java, or OBS is on a Minecraft scene), on or off.
    const mcSel = el("select"); mcSel.setAttribute("aria-label", "Minecraft mode");
    for (const [v, t] of [["auto", "Auto: when Minecraft or a Minecraft scene is on"], ["on", "On"], ["off", "Off"]]) { const o = el("option", "", t); o.value = v; o.selected = (s.mc || "auto") === v; mcSel.append(o); }
    mcSel.addEventListener("change", async () => {
      try { const j = await call("settings", { mc: mcSel.value }); st.settings = j.settings; shareGame(j); }
      catch (e) { R.status(e.message, true); }
      draw();
    });
    row.append(H.field("Minecraft mode", mcSel));
    box.append(row, el("p", "cl-dim", "Clips you Keep stay until you delete them. Rosin needs Twitch to save your streams: Twitch → Settings → Stream → Store past broadcasts."));
    return box;
  }

  const STATE = { waiting: "Waiting for the recording", making: "Being cut", ready: "Ready", failed: "Didn't work" };
  function card(it) {
    const c = el("div", "cl-item " + it.state);
    const shape = shapeOf.get(it.id) || "tall";
    c.append(el("p", "cl-tag", `${dayOf(it.at)} · ${it.secs} s${it.game ? " · " + it.game.replace(/ Edition$/, "") : ""} · ${it.reasons.join(", ")}${it.kept ? " · kept" : ""}`));
    if (it.state !== "ready") {
      c.append(el("p", "cl-step", it.state === "failed" ? it.error || STATE.failed : it.step || STATE[it.state] || it.state));
      const row = el("div", "cl-btns");
      if (it.state === "failed") row.append(button("Try again", () => act(it, "retry")));
      if (it.state !== "making") row.append(button("Delete", () => act(it, "drop", {}, "Delete this clip?"), "cl-danger"));
      c.append(row);
      return withNotes(c, it);
    }
    // Shape: tall or wide, and the clip itself (a picture until tapped, so a list of clips doesn't load them all).
    const shapes = el("div", "cl-shapes"); shapes.setAttribute("role", "group"); shapes.setAttribute("aria-label", "Which cut");
    for (const [k, label] of [["tall", "Tall 9:16"], ["wide", "Wide 16:9"]]) {
      if (!it.files[k]) continue;
      const b = button(label, () => { const o = videos.get(it.id + ":" + shape); try { o?.pause(); } catch {} shapeOf.set(it.id, k); draw(); }, shape === k ? "cl-shape on" : "cl-shape");
      b.setAttribute("aria-pressed", String(shape === k)); shapes.append(b);
    }
    c.append(shapes);
    if (playing.has(it.id)) {
      // The same video element across redraws, so a clip that's playing keeps playing.
      const key = it.id + ":" + shape;
      let v = videos.get(key);
      if (!v) {
        v = el("video", "cl-video " + shape);
        Object.assign(v, { controls: true, playsInline: true, preload: "metadata", src: fileUrl(it, shape) });
        if (it.files.thumb) v.poster = fileUrl(it, "thumb");
        v.setAttribute("aria-label", "The clip, " + shape);
        videos.set(key, v);
      }
      c.append(v);
    } else {
      const p = button("", () => { playing.add(it.id); draw(); }, "cl-peek " + shape);
      p.setAttribute("aria-label", "Play the clip");
      if (it.files.thumb) { const img = el("img"); img.src = fileUrl(it, "thumb"); img.alt = ""; img.loading = "lazy"; p.append(img); }
      p.append(el("span", "cl-play", "▶"));
      c.append(p);
    }
    if (editing === it.id) { c.append(editor(it)); return withNotes(c, it); }
    c.append(el("p", "cl-name", it.title || "A clip from your stream"));
    if (it.caption) c.append(el("pre", "cl-cap", it.caption));
    if (it.source) c.append(el("p", "cl-dim", it.source));
    const busy = busyIds.has(it.id);
    const row = el("div", "cl-btns");
    const save = button(busy ? "Working…" : "Save", () => saveClip(it, shape), "cl-primary");
    const share = button("Share", () => shareClip(it, shape));
    const copy = button("Copy caption", async () => { const ok = await H.copy(it.caption || it.title); notes.set(it.id, ok === false ? "Couldn't copy it." : "Caption copied."); draw(); });
    save.disabled = share.disabled = busy;
    row.append(save, share, copy);
    c.append(row);
    const row2 = el("div", "cl-btns");
    const yt = it.youtube?.[shape];
    const toYt = button(yt ? "On the YouTube list" : shape === "tall" ? "To YouTube as a Short" : "To YouTube", () => toYouTube(it, shape));
    toYt.disabled = busy || !!yt || !st.youtube;
    row2.append(toYt, button("Edit", () => { editing = it.id; draw(); }), button(it.kept ? "Don't keep" : "Keep", () => act(it, "keep", { keep: !it.kept })),
      button("Delete", () => act(it, "drop", {}, "Delete this clip? This can't be undone."), "cl-danger"));
    c.append(row2);
    if (!st.youtube) c.append(el("p", "cl-dim", "To put clips on YouTube from here, set up ⋯ → 📺 YouTube first."));
    return withNotes(c, it);
  }
  function withNotes(c, it) {
    if (errs.has(it.id)) c.append(el("p", "cl-note cl-bad", errs.get(it.id)));
    else if (notes.has(it.id)) c.append(el("p", "cl-note", notes.get(it.id)));
    return c;
  }
  function editor(it) {
    const box = el("div", "cl-edit");
    const t = Object.assign(el("input"), { type: "text", value: it.title, maxLength: 100 }); t.setAttribute("aria-label", "Title");
    const d = Object.assign(el("textarea"), { rows: 4, value: it.caption, maxLength: 2000 }); d.setAttribute("aria-label", "Caption");
    const row = el("div", "cl-btns");
    row.append(button("Save changes", async () => { editing = null; await act(it, "edit", { title: t.value, caption: d.value }); }, "cl-primary"),
      button("Cancel", () => { editing = null; draw(); }));
    box.append(H.field("Title", t), H.field("Caption", d), row);
    return box;
  }
  function draw() {
    const top = panel.scrollTop;
    const items = st.items || [];
    const list = el("div", "cl-list");
    if (st.loaded && !items.length && !st.why) list.append(el("p", "cl-dim", "No clips yet. They show up here while you stream (busy chat, !clip, raids, or your Clip that) and, with the Windows app, while you game off stream."));
    for (const it of items) list.append(card(it));
    const close = button("Close", () => { openPanel(false); openBtn.focus(); }, "cl-close");
    for (const [k, v] of videos) if (!playing.has(k.split(":")[0]) || !(st.items || []).some((x) => x.id === k.split(":")[0])) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} videos.delete(k); }
    panel.replaceChildren(...head(), list, close);
    panel.scrollTop = top;
    drawBadge(); H.fit();
  }

  // ---------- doing things ----------
  async function act(it, kind, body = {}, ask) {
    if (ask && !window.confirm(ask)) return;
    busyIds.add(it.id); errs.delete(it.id); notes.delete(it.id); draw();
    try { await call(kind, { id: it.id, ...body }, 30 * SEC); } catch (e) { errs.set(it.id, e.message); }
    busyIds.delete(it.id);
    await refresh();
  }
  async function toYouTube(it, shape) {
    busyIds.add(it.id); errs.delete(it.id); draw();
    try {
      await call("youtube", { id: it.id, shape }, 60 * SEC);
      notes.set(it.id, "It's on the Waiting list in ⋯ → 📺 YouTube. Nothing goes up until you tap it there.");
      try { B.youtube?.refresh(); } catch {}
    } catch (e) { errs.set(it.id, e.message); }
    busyIds.delete(it.id);
    await refresh();
  }
  // The Android app does saving and sharing itself (its web view can't download or share files) and answers here.
  const waits = new Map(); let waitId = 0;
  window.__rosinClips = (id, ok, msg) => { const w = waits.get(id); if (w) { waits.delete(id); w({ ok: !!ok, msg: String(msg || "") }); } };
  const native = (fn) => new Promise((res) => { const id = ++waitId; waits.set(id, res); try { fn(id); } catch (e) { waits.delete(id); res({ ok: false, msg: e.message }); } });
  async function getFile(it, shape) {
    const r = await fetch(fileUrl(it, shape), { cache: "no-store", signal: H.timeout(3 * 60 * SEC) });
    if (!r.ok) throw new Error(r.status === 404 ? "That clip isn't on the laptop any more." : "The laptop answered " + r.status);
    return new File([await r.blob()], fileName(it, shape), { type: "video/mp4" });
  }
  async function saveClip(it, shape) {
    busyIds.add(it.id); errs.delete(it.id); notes.delete(it.id); draw();
    try {
      if (nativeSave && (typeof RN.canSaveVideo !== "function" || RN.canSaveVideo())) {
        const r = await native((id) => RN.saveVideo(id, fileUrl(it, shape, true), fileName(it, shape)));
        if (!r.ok) throw new Error(r.msg); notes.set(it.id, r.msg);
      } else {
        const f = await getFile(it, shape);
        const a = el("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.rel = "noopener";
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60 * SEC);
        notes.set(it.id, deskSave ? "Saving to Videos\\Rosin Clips… Open clips folder shows it."
          : "Saved. Post it from your Downloads in Instagram, YouTube or anywhere.");
        if (deskSave) savingIds.push(it.id);
      }
    } catch (e) { errs.set(it.id, e.message || "Couldn't save it."); }
    busyIds.delete(it.id); draw();
  }
  // The Windows app says when a saved clip has landed in Videos\Rosin Clips (main.js), oldest save first.
  const savingIds = [];
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin || !e.data?.__rosinClipSaved) return;
    const id = savingIds.shift(), d = e.data;
    const msg = d.ok ? `Saved to ${d.dir || "Videos\\Rosin Clips"}. Open clips folder shows it.` : "That save didn't finish. Try Save again.";
    if (id) { notes.set(id, msg); errs.delete(id); } else folderNote = msg;
    if (!panel.hidden) draw();
  });

  // Open clips folder: where saved clips are, on this device.
  let folderNote = "";
  async function openFolder() {
    if (deskSave) {
      try { const r = await RD.openClips(); folderNote = r?.ok ? r.msg || "Opened Videos\\Rosin Clips." : r?.msg || "Couldn't open the folder."; }
      catch (e) { folderNote = "Couldn't open the folder: " + (e.message || e); }
    } else if (RN && typeof RN.openClipsFolder === "function") {
      const r = await native((id) => RN.openClipsFolder(id));
      folderNote = r.msg || (r.ok ? "Opened Movies/Rosin." : "Couldn't open it. Saved clips are in Movies/Rosin: open it in Files or Gallery.");
    } else if (nativeSave) {
      folderNote = "Saved clips are in Movies/Rosin: open it in Files or Gallery. The newest Rosin app opens it from here.";
    } else if (RD) {
      folderNote = "Clips you Save go to Downloads for now. Rosin Windows app 1.1.0 opens a Rosin Clips folder from here.";
    } else {
      folderNote = ["phone", "tablet"].includes(H.device())
        ? "Clips you Save go to this browser's Downloads: open Files, then Downloads. A browser page can't open a folder itself."
        : "Clips you Save go to this browser's Downloads: Ctrl+J shows them. A browser page can't open a folder itself.";
    }
    draw();
  }
  async function shareClip(it, shape) {
    busyIds.add(it.id); errs.delete(it.id); notes.delete(it.id); draw();
    const text = it.caption || it.title || "";
    try {
      if (nativeShare) {
        const r = await native((id) => RN.shareVideo(id, fileUrl(it, shape, true), fileName(it, shape), text));
        if (!r.ok) throw new Error(r.msg);
        notes.set(it.id, "Pick Instagram, YouTube or any app. The caption went along; if an app drops it, use Copy caption.");
      } else {
        const f = await getFile(it, shape);
        if (navigator.canShare?.({ files: [f] })) {
          try { await H.copy(text); } catch {}   // Instagram ignores shared text, so the caption is on the clipboard too
          await navigator.share({ files: [f], text, title: it.title || "Clip" });
          notes.set(it.id, "Shared. The caption is copied too, ready to paste.");
        } else {
          const a = el("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.rel = "noopener";
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 60 * SEC);
          let copied = false; try { copied = (await H.copy(text)) !== false; } catch {}
          notes.set(it.id, `This browser can't hand a video to other apps, so it's saved instead${copied ? " and the caption is copied" : ""}. Upload it from your Downloads.`);
        }
      }
    } catch (e) { if (e?.name !== "AbortError") errs.set(it.id, e.message || "Couldn't share it."); }
    busyIds.delete(it.id); draw();
  }

  // ---------- keeping it fresh ----------
  H.tick(4 * SEC, () => {
    const moving = (st.items || []).some((x) => x.state === "waiting" || x.state === "making");
    if (!panel.hidden && (moving || Date.now() - (refresh.at || 0) > 20 * SEC)) refresh();
  });
  H.tick(60 * SEC, () => { if (panel.hidden && !document.hidden) refresh(); });
  H.later(3000, refresh);

  // ---------- Rosin's tool: marking a moment when he asks in his own words ----------
  const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  H.extraTools.push({ on: () => isSheamus() && !H.noTools() && !!st.settings,
    def: fn("clip_that", "Clip the last half minute or so of Sheamus's Twitch stream (or, off stream, of his game from his PC's own recording), when he asks you to clip something. The laptop cuts a tall and a wide version for him to save or share from ⋯ → ✂️ Clips.",
      { note: { type: "string", description: "A few words on what just happened, for the title" } }),
    run: async (a) => {
      const j = await mark("tap", "Sheamus", a.note || "");
      return j.ok ? (j.item?.local ? "Marked from his PC's own recording, since he isn't live. The clip shows up in ⋯ → ✂️ Clips in a minute or so; nothing gets posted anywhere. Tell him it's clipped."
        : "Marked. The clip shows up in ⋯ → ✂️ Clips once Twitch has saved that part of the stream; nothing gets posted anywhere. Tell him it's clipped.")
        : `Couldn't clip it: ${j.error || "auto clipping isn't set up"}.`;
    } });
  H.extraPrompt.push(() => isSheamus() && st.settings ? "When Sheamus asks you to clip something on stream, use clip_that. Clips land in ⋯ → ✂️ Clips for him to save or share; you never post them anywhere." : "");
  window.addEventListener("rosin-synced", (e) => { if (e.detail?.k === "name") drawBadge(); });
  B.clips = { refresh, open: openPanel, clipThat, openFolder, state: () => ({ ...st }), call, redraw: () => { if (!panel.hidden && !panel.contains(document.activeElement?.matches?.("select, input, textarea") ? document.activeElement : null)) draw(); } };
})();
