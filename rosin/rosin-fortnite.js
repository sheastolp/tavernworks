/* rosin-fortnite.js: Fortnite (launched through the Epic Games launcher) and a treasure chest counter (load after rosin-wos.js).
 *
 * Fortnite mode comes on by itself when:
 *   - the Rosin Windows app sees Fortnite running on that PC (it only reads Windows' list of running programs, the
 *     same list Task Manager shows: it never opens, reads or changes anything of Fortnite's, so anti-cheat has nothing to see)
 *   - or OBS is on a scene with "Fortnite" in its name
 *   - or the game auto clips know he's playing is Fortnite (the Windows app's game list, or his Twitch category)
 * or when Sheamus switches it on in ⋯ → Watch. It goes off a minute after Fortnite closes.
 *
 * Where the count shows: a chip on the main screen (this match, this stream, +1 chest, Clip) while Fortnite mode is on
 * and for two hours after the last chest counted, the Chests button in ⋯ (same times), the Fortnite section in ⋯ → Watch
 * (always), the chest counter page in OBS, and a small badge beside Rosin on the Windows desktop (the Rosin Windows app,
 * apps/rosin-desktop/buddy.js), so he sees it over the game.
 *
 * The count lives on the laptop (/api/chests, "Fortnite" in local-ai/gate/server.mjs), so every device, Rosin and the
 * chest counter page in OBS (overlays/chests.html) see the same numbers: this match, this stream, and the best match.
 * Fortnite has no way to tell anyone a chest was opened, so Sheamus counts them, whichever way is handiest mid-fight:
 *   - Ctrl+Alt+C on the Windows app (Ctrl+Alt+X takes one back, Ctrl+Alt+N starts a new match), even inside the game
 *   - the chest chip on Rosin's main screen, or ⋯ → Watch
 *   - saying "chest" (or "another chest", "take back a chest", "new match", "how many chests")
 *   - "!chest" in Twitch chat, from him or a mod ("!chest -1", "!chest new")
 * Rosin also counts them by itself once it has seen a few (below). Fortnite starting begins a new match by itself. Rosin hears the count with every turn (the turn note), knows he plays
 * Zero Build, and says a few words when a chest is counted (the device answering chat does, one at a time).
 *
 * Kills: Rosin clips his Fortnite eliminations by itself once he has shown it three (rosin-kill-eyes.js, rosin-game.js):
 * "Teach kills" on the chip (or in ⋯ → Watch), then right after each of his next three kills, Ctrl+Alt+K on the Windows
 * app, the chip's Clip button, or saying "that was a kill". Rosin finds what pops up on the screen when he gets one (his
 * elimination notice, his eliminations count) in the game window shared in ⋯ → Watch, never the feed of everyone's
 * eliminations on the left, and from then on clips each kill it sees, on stream from Twitch and off stream from the
 * Windows app's recording. Only pixels of the shared window on that device: nothing reads or touches Fortnite.
 *
 * Chests by themselves (rosin-kill-eyes.js does the looking, the same as kills): Fortnite tells nobody a chest was
 * opened, but something shows on his screen every time (the open prompt, the loot labels), at the same spot. While the
 * game is shared in ⋯ → Watch (the Rosin Windows app 1.5.0 shares Fortnite's own window by itself while it runs), the
 * first three chests he counts by hand, any way at all, show Rosin what opening a chest looks like. From then on it counts
 * each one it sees ("auto" in the log), off stream too. A hand count within a few seconds of Rosin's own isn't doubled
 * (the device that counted takes one back), so counting by hand always stays safe. Learned on the device that shares the
 * game; Pause and Learn again in the Watch section. Only pixels of the shared window: nothing reads or touches Fortnite.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || R.OBS) return;
  const SEC = 1000;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (label, fn, cls) => { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", fn); return b; };
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const here = () => { try { return H.answerHere ? !!H.answerHere() : true; } catch { return true; } };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  let c = null, why = "", lastLogAt = 0, game = null;

  // ---------- the laptop ----------
  async function call(path, body) {
    const r = await fetch(H.GATE + path, H.gopts({ method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined, signal: H.timeout(15 * SEC), cache: "no-store" }));
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error("The laptop's gate needs its update for the chest counter. Steps: tavernworks.dev/local-ai/#fortnite");
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }
  function got(j) {
    if (!j || typeof j.rev !== "number") return;
    if (c && j.rev < c.rev) return;   // an older answer that arrived late
    const first = !c, prevBest = c?.best || 0;
    c = j; why = "";
    if (!first && (j.matches || 0) > 1 && (j.best || 0) > prevBest && j.match === j.best) bestUp = true;
    const fresh = (j.log || []).filter((l) => l.at > lastLogAt);
    if (j.log?.length) lastLogAt = Math.max(lastLogAt, ...j.log.map((l) => l.at));
    if (!first) for (const l of fresh) { heard(l); handSeen(l); }
    draw();
  }
  async function load() { try { got(await call("/api/chests")); } catch (e) { why = e.message; draw(); } }
  async function op(body) {
    try { const j = await call("/api/chests", body); got(j); return j; }
    catch (e) { why = e.message; draw(); R.status(e.message, true); return { ok: false, error: e.message }; }
  }
  const add = (n, kind, by = "Sheamus") => op({ op: "add", n, kind, by });
  const newMatch = (kind, by = "Sheamus") => op({ op: "match", kind, by });
  window.addEventListener("rosin-sync-state", (e) => { if (e.detail?.chests) got(e.detail.chests); });

  // ---------- the Windows app: Fortnite running, and the hotkeys ----------
  const gameLabel = () => (H.device() === "handheld" ? "the Windows handheld" : "the Windows PC");
  let gameSent = 0, gameSig = "";
  async function report(g) {
    game = g;
    const sig = `${g.fortnite}|${g.epic}`;
    if (sig === gameSig && Date.now() - gameSent < 15 * SEC) return;
    gameSig = sig; gameSent = Date.now();
    try { got(await call("/api/chests/game", { fortnite: !!g.fortnite, epic: !!g.epic, label: gameLabel() })); } catch {}
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data || {};
    if (d.__rosinGame && d.game) report({ fortnite: d.game.fortnite === true, epic: d.game.epic === true });
    else if (d.__rosinChest === "add") add(1, "hotkey");
    else if (d.__rosinChest === "undo") add(-1, "hotkey");
    else if (d.__rosinChest === "match") newMatch("hotkey");
  });

  // ---------- Rosin saying a word when a chest is counted ----------
  // Only the device answering chat says it, and never for a chest counted by voice (that device already answered).
  let sayTimer = null, lastSaid = 0, sayIdx = 0, bestUp = false;
  function heard(l) {
    if (l.what !== "add" || !(l.n > 0) || l.kind === "voice") return;
    if (!c?.on || !c.say || !here()) return;
    clearTimeout(sayTimer);
    sayTimer = setTimeout(callout, 1500);   // a few chests in a row get one line
  }
  function callout() {
    if (!c?.on || !c.say || Date.now() - lastSaid < 6 * SEC) { bestUp = false; return; }
    try { if (H.busy()) { bestUp = false; return; } } catch {}
    const n = c.match || 0, newBest = bestUp && n > 0 && n === c.best;
    bestUp = false;
    const lines = n === 1 ? ["[happy] First chest of the match.", "[happy] First chest. The hoard begins."]
      : newBest ? [`[surprise] ${n} chests! Your best match this stream.`, `[happy] ${n} chests. A new best!`]
      : [`[happy] Chest ${n}. The hoard grows.`, `[happy] That's ${n} chests this match.`, `[happy] ${n} chests. Keep looting.`, `[happy] Chest ${n}. More gold for the tavern.`];
    lastSaid = Date.now();
    H.speak(lines[sayIdx++ % lines.length]);
  }

  // ---------- what Rosin knows ----------
  H.extraPrompt.push(() => !c?.on ? "" :
    "Sheamus is playing Fortnite right now, launched through the Epic Games launcher. He plays Zero Build: there's no building, so never talk about building, walls, ramps, edits or materials. " +
    "He counts the treasure chests he opens, and the turn note says the count: when chests come up, use those numbers and never guess one. " +
    "When he says he opened a chest, it's already counted. " +
    (B.game?.kills?.on?.() ? "Rosin clips his Fortnite eliminations by itself when it sees them on his screen. " : "") +
    "Keep Fortnite talk short and in your own fantasy voice.");
  H.turnBits?.push(() => {
    if (!c?.on) return "";
    const best = (c.matches || 0) > 1 && c.best ? `, best match ${c.best}` : "";
    return `Fortnite Zero Build: ${plural(c.match || 0, "chest")} this match (match ${Math.max(1, c.matches || 0)} this stream), ${c.stream || 0} this stream${best}`;
  });

  // ---------- his own words (voice or typed), only while Fortnite mode is on ----------
  function parse(t) {
    t = String(t || "").toLowerCase().replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:!]?\s+)?/, "").replace(/[.!?\s]+$/, "").trim();
    let m;
    if (/^(?:(?:another|one more|a|one) )?chest(?: (?:found|opened|looted|plus one))?$|^(?:got|found|opened|looted|open) (?:a|another|one more|one) chest$|^plus one chest$|^count (?:a |another |that )?chest$/.test(t)) return ["add", 1];
    if ((m = /^(two|three|2|3) (?:more )?chests$/.exec(t))) return ["add", { two: 2, three: 3 }[m[1]] || Number(m[1])];
    if (/^(?:take back|undo|minus one|remove|uncount)(?: a| one| the| that)? chest$|^that wasn'?t a chest$|^chest minus one$/.test(t)) return ["add", -1];
    if (/^(?:new|next) (?:fortnite )?(?:match|game|round)$|^start a new (?:fortnite )?(?:match|game)$/.test(t)) return ["match"];
    if (/^(?:that was a kill|that'?s a kill|(?:i )?got (?:a|one|another) kill|kill confirmed|(?:clip|count) (?:my|that) kill)$/.test(t)) return ["kill"];
    if (/^how many chests(?: (?:this|in this) (?:match|game|stream))?(?: (?:do i have|have i (?:got|opened|found|looted)|did i (?:get|open|find)))?$/.test(t)) return ["count"];
    return null;
  }
  H.instantTest.push((t) => !!(c?.on && parse(t)));
  H.instant.push(async (text) => {
    if (!c?.on || !isSheamus()) return null;
    const p = parse(text);
    if (!p) return null;
    if (p[0] === "kill") {
      // While teaching, this kill shows Rosin what Fortnite kills look like (said a couple of seconds after the kill);
      // either way it clips the moment.
      const K = B.game?.kills, teaching = !!K?.teaching?.();
      if (teaching) K.press(2000);
      const j = B.game?.clip ? await B.game.clip('saying "that was a kill"') : { ok: false, error: "Clips aren't loaded." };
      if (teaching) return { reply: "[happy] Got it.", status: "" };
      return j.ok ? { reply: "[happy] Clipped your kill.", status: "" }
        : { reply: j.why === "offline" ? "[neutral] You're not live and your PC isn't recording, so there's nothing to clip." : "[confused] I couldn't clip that just now.", status: j.error || "", bad: true };
    }
    if (p[0] === "count") {
      const best = (c.matches || 0) > 1 && c.best ? ` Your best match is ${c.best}.` : "";
      return { reply: `[happy] ${plural(c.match || 0, "chest")} this match, ${c.stream || 0} this stream.${best}`, status: "" };
    }
    if (p[0] === "match") {
      const j = await newMatch("voice");
      return j.ok ? { reply: "[happy] New match. Chests back to zero.", status: "Chest counter: new match." } : { reply: "[confused] I couldn't reach the chest counter.", status: j.error, bad: true };
    }
    const j = await add(p[1], "voice");
    if (!j.ok) return { reply: "[confused] I couldn't reach the chest counter.", status: j.error, bad: true };
    const n = j.match || 0;
    return { reply: p[1] < 0 ? `[neutral] Taken back. ${plural(n, "chest")} this match.` : j.newBest ? `[surprise] ${plural(n, "chest")}! A new best match.` : `[happy] ${n === 1 ? "First chest" : "Chest " + n}.`,
      status: `Chests: ${n} this match, ${j.stream || 0} this stream.` };
  });

  // ---------- Twitch: "!chest" from Sheamus or a mod ----------
  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind !== "chat" || d.bot || !c?.on || !here()) return;
    const m = /^!chest\s*(\S*)\s*$/i.exec(String(d.text || "").trim());
    if (!m) return;
    const chan = String(H.twitch().channel || "").toLowerCase();
    if (!((d.badges || []).some((b) => b === "broadcaster" || b === "moderator") || d.login === chan)) return;
    const a = m[1].toLowerCase();
    d.flagged = true;   // a count, not a line for Rosin to answer
    if (!a || a === "+" || a === "+1") add(1, "chat", d.user);
    else if (a === "-1" || a === "-" || a === "undo") add(-1, "chat", d.user);
    else if (a === "new" || a === "match") newMatch("chat", d.user);
    else if (/^[+-]?[1-5]$/.test(a)) add(Number(a), "chat", d.user);
    else d.flagged = false;
  });

  // ---------- chests by themselves: learned from his hand counts, spotted in the shared game window ----------
  // rosin-kill-eyes.js loads after this file, so it is looked up when needed.
  const ke = () => window.RosinKillEyes, CKEY = "rosin.web.chestsign", NEED = 3;
  const AUTO_GAP = 6 * SEC, SAME = 8 * SEC;   // one chest, one count; a hand count this close to Rosin's is the same chest
  // { maps: [what each hand-counted chest showed], sign, aspect (the shared window's shape), paused, at }
  const cs = (() => { try { const v = JSON.parse(localStorage.getItem(CKEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } })();
  if (!Array.isArray(cs.maps)) cs.maps = [];
  const saveCs = () => { try { localStorage.setItem(CKEY, JSON.stringify(cs)); } catch {} };
  const sharing = () => !!B.watch?.state?.().sharing;
  const eyesOk = () => !!(ke() && c?.on && c.mode !== "off" && isSheamus());
  const autoOn = () => !!(cs.sign && !cs.paused);
  const chestSeeing = () => eyesOk() && sharing() && (autoOn() || !cs.sign);
  let lastAuto = 0, lastHand = 0, autoUndone = true, chestNote = "", shapeWarned = false;
  const cDbg = { taught: 0, miss: null, seen: 0, skipped: 0, undone: 0 };
  const chestSpot = (b) => {
    const cx = (b[0] + b[2] + 1) / 2 / ke().GW, cy = (b[1] + b[3] + 1) / 2 / ke().GH;
    const v = cy < 0.34 ? "top" : cy > 0.66 ? "bottom" : "middle", h = cx < 0.34 ? "left" : cx > 0.66 ? "right" : "";
    return h ? `${v} ${h}` : v === "middle" ? "middle" : `${v} middle`;
  };
  // Each look of the shared window (rosin-game.js hands it over with its own scores for chests, sc2).
  function chestLook(L, looks, shape) {
    if (!autoOn() || !L.sc2) return;
    if (cs.aspect && Math.abs(cs.aspect - shape) / cs.aspect > 0.06) {
      if (!shapeWarned) { shapeWarned = true; chestNote = "The shared window isn't the shape it was when Rosin learned your chests. Share Fortnite's own window, or tap Learn chests again."; draw(); }
      return;
    }
    shapeWarned = false;
    const as = (x) => ({ sc: x.sc2, col: x.col });
    const before = looks.slice(0, -1), prev = before.length ? [as(before[before.length - 1])] : [];
    if (ke().killSeen(as(L), prev, cs.sign)) sawChest();
  }
  function sawChest() {
    const now = Date.now();
    if (now - lastAuto < AUTO_GAP) return;
    if (now - lastHand < SAME) { cDbg.skipped++; return; }   // he just counted this one himself
    lastAuto = now; autoUndone = false; cDbg.seen++;
    add(1, "auto", "Rosin saw it").then((j) => { if (j.ok) { chestNote = `Rosin counted a chest at ${new Date(now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`; draw(); } });
  }
  // A chest he counted himself (any device, any way): it teaches Rosin while it's learning, and if Rosin counted the
  // same chest a moment ago, Rosin takes its own back (only the device that counted it does).
  const BACK = { voice: 2 * SEC, chat: 3 * SEC };
  function handSeen(l) {
    if (l.what !== "add" || !(l.n > 0) || l.kind === "auto" || !["tap", "hotkey", "voice", "chat"].includes(l.kind)) return;
    const now = Date.now();
    lastHand = now;
    if (!autoUndone && now - lastAuto < SAME) {
      autoUndone = true; cDbg.undone++;
      add(-1, "auto", "Rosin, same chest");
      chestNote = "Rosin had already counted that chest, so it isn't counted twice.";
      draw(); return;
    }
    if (!cs.sign && eyesOk() && sharing()) chestTeach(BACK[l.kind] || 700);
  }
  function chestTeach(back) {
    const at = Date.now() - back;
    setTimeout(() => {
      if (cs.sign) return;
      const looks = (B.game?.eyes?.looks?.() || []).filter((L) => L.at >= at - 4 * SEC && L.at <= at + 1.5 * SEC)
        .map((L) => ({ sc: L.sc2, col: L.col, at: L.at / SEC }));
      if (looks.filter((L) => L.sc).length < 3) {
        cDbg.miss = { inWindow: looks.length, scored: looks.filter((L) => L.sc).length };
        chestNote = "Rosin couldn't see the game just then, so that chest didn't teach it. Keep Fortnite shared in ⋯ → Watch.";
        draw(); return;
      }
      cs.maps.push(ke().teachMap(looks, at / SEC)); while (cs.maps.length > 6) cs.maps.shift();
      cDbg.taught++;
      const sign = cs.maps.length >= NEED ? ke().learn(cs.maps) : null;
      if (sign) {
        Object.assign(cs, { sign, aspect: B.game?.eyes?.shape?.() || 0, paused: false, at: Date.now() });
        shapeWarned = false;
        chestNote = `Got it: Rosin counts your chests by itself now, by what shows at the ${chestSpot(sign.box)} of the screen when you open one.`;
        R.status(chestNote);
        try { if (!H.busy() && c?.say) H.speak("[happy] I know what a chest looks like now. I'll count them for you."); } catch {}
      } else chestNote = cs.maps.length < NEED ? `Learning your chests: ${cs.maps.length} of ${NEED} seen. Count the next ${NEED - cs.maps.length === 1 ? "one" : "ones"} by hand as usual.`
        : `Rosin can't find one thing that shows for every chest yet (${cs.maps.length} seen). Keep counting by hand and it keeps trying.`;
      saveCs(); draw();
    }, 1600);
  }
  function chestsPause(p) { cs.paused = !!p; saveCs(); chestNote = p ? "Rosin stopped counting chests by itself. Count them by hand." : "Rosin counts your chests by itself again."; draw(); }
  function chestsRelearn() { delete cs.sign; delete cs.aspect; cs.maps = []; cs.paused = false; saveCs(); chestNote = `Rosin forgot how chests look. It learns again from the next ${NEED} you count by hand.`; draw(); }
  function chestLine() {
    if (!ke() || !isSheamus()) return "";
    const shareHow = typeof window.RosinDesk?.autoShare === "function" && game?.fortnite
      ? "Rosin shares Fortnite's window in ⋯ → Watch by itself while it runs on this PC." : "Share Fortnite in ⋯ → Watch on the device you play on.";
    if (cs.sign) {
      if (cs.paused) return "Rosin isn't counting chests by itself (paused). Count them by hand.";
      return `Rosin counts your chests by itself when it sees one open (what shows at the ${chestSpot(cs.sign.box)} of the screen). ` +
        "Counting by hand still works and isn't doubled." + (sharing() ? "" : " " + shareHow);
    }
    const n = cs.maps.length;
    return `Rosin learns what opening a chest looks like from the first ${NEED} you count by hand${n ? ` (${n} of ${NEED} seen)` : ""}, then counts them by itself. ` +
      (sharing() ? "Keep counting as usual." : shareHow);
  }
  const chestHead = el("p", "w-h", "Counting by itself");
  const chestP = el("p", "w-dim fn-chest-line"); chestP.setAttribute("aria-live", "polite");
  const chestRow = el("div", "w-row fn-chest-row");
  const pauseBtn = button("Pause auto count", () => chestsPause(!cs.paused));
  let relearnArmed = null;
  const relearnBtn = button("Learn chests again", () => {
    if (!relearnArmed) { relearnBtn.textContent = "Tap again to forget"; relearnArmed = setTimeout(() => { relearnArmed = null; relearnBtn.textContent = "Learn chests again"; }, 4000); return; }
    clearTimeout(relearnArmed); relearnArmed = null; relearnBtn.textContent = "Learn chests again"; chestsRelearn();
  });
  chestRow.append(pauseBtn, relearnBtn);
  function drawChestEyes() {
    const text = c?.mode === "off" ? "" : chestLine();
    chestHead.hidden = chestP.hidden = !text;
    chestP.textContent = text + (chestNote ? " " + chestNote : "");
    chestRow.hidden = !text || !(cs.sign || cs.maps.length);
    pauseBtn.hidden = !cs.sign;
    pauseBtn.textContent = cs.paused ? "Count by itself again" : "Pause auto count";
  }

  // The Windows app shares Fortnite's own window with Watch while Fortnite runs on this PC (app 1.5.0 and later), so
  // Rosin sees chests (and kills) without him opening Watch. If he stops that share, Rosin leaves it until Fortnite
  // closes and opens again; a window he shared himself is left alone; the automatic share ends with Fortnite.
  const RDESK = window.RosinDesk;
  let autoTried = 0, autoHad = false, autoOff = false;
  H.tick(5 * SEC, async () => {
    const W = B.watch, st = W?.state?.();
    if (!W || !st || typeof RDESK?.autoShare !== "function") return;
    if (!game?.fortnite) {
      autoOff = false; autoTried = 0;
      if (autoHad && st.auto) W.stop();
      autoHad = false;
      return;
    }
    if (autoHad && !st.sharing) { autoHad = false; autoOff = true; draw(); }
    if (st.sharing || autoOff || !isSheamus() || c?.mode === "off" || cs.paused || Date.now() - autoTried < 60 * SEC) return;
    autoTried = Date.now();
    try {
      if (!(await RDESK.autoShare("fortnite"))) return;
      if (await W.share({ auto: true })) { autoHad = true; draw(); }
    } catch {}
  });

  // ---------- the chip on the main screen (only while Fortnite mode is on) ----------
  const chipWrap = el("div", "fn-chip"); chipWrap.hidden = true;
  const chipCount = button("", () => openSection(), "fn-count");
  const chipMatch = el("b"), chipStream = el("small");
  chipCount.append(chipMatch, chipStream);
  const chipAdd = button("+1 chest", () => tap(1), "fn-add");
  // Fortnite has its own chip, so the clip button the other games' chip has (rosin-game.js) lives here too.
  // Clip right after a kill while teaching shows Rosin that kill too (rosin-game.js), like Ctrl+Alt+K.
  const chipClip = button("Clip", () => { try { if (B.game?.kills?.teaching?.()) B.game.kills.press(); B.game?.clip?.("the Clip button"); } catch {} }, "fn-clip");
  chipClip.setAttribute("aria-label", "Clip this Fortnite moment");
  // Kill clips: Teach kills, Teaching n/3, Kills on, Kills off.
  const chipKills = button("Teach kills", () => {
    const K = B.game?.kills; if (!K) return;
    if (K.teaching()) K.stop(); else if (K.sign()?.sign) K.pause(!K.sign().paused); else K.start();
  }, "fn-kills");
  chipKills.hidden = true;
  chipWrap.append(chipCount, chipAdd, chipKills, chipClip);

  // ⋯ → Chests: the count's own button, next to Watch, while Fortnite is on or a chest was counted lately (rosin-menu.js TOP).
  const menuBtn = button("Chests", () => openSection());
  menuBtn.id = "btn-chests"; menuBtn.hidden = true;
  menuBtn.setAttribute("aria-label", "Fortnite chest counter");
  H.quick.append(menuBtn);
  const status = document.getElementById("status");
  status.parentNode.insertBefore(chipWrap, status.nextSibling);

  // ---------- ⋯ → Watch: a Fortnite section ----------
  const sec = el("div", "fn-sec"); sec.id = "fn-sec";
  const head = el("p", "w-h", "Fortnite chests");
  const nowP = el("p", "fn-now"); nowP.setAttribute("aria-live", "polite");
  const nums = el("div", "fn-nums");
  const numMatch = el("div", "fn-num"), numStream = el("div", "fn-num"), numBest = el("div", "fn-num"), numTotal = el("div", "fn-num");
  nums.append(numMatch, numStream, numBest, numTotal);
  const big = button("+1 chest", () => tap(1), "fn-big");
  const row = el("div", "w-row");
  const undoBtn = button("Take one back", () => tap(-1));
  const matchBtn = button("New match", async () => { await newMatch("tap"); R.status("Chest counter: new match."); });
  row.append(undoBtn, matchBtn);
  const modeSel = document.createElement("select");
  for (const [v, t] of [["auto", "Auto: when Fortnite or a Fortnite scene is on"], ["on", "On"], ["off", "Off"]]) modeSel.append(new Option(t, v));
  const modeField = H.field("Fortnite mode", modeSel);
  modeSel.addEventListener("change", () => op({ op: "mode", mode: modeSel.value }));
  const [sayChk, sayBox] = H.check("Rosin says a word when a chest is counted");
  sayBox.addEventListener("change", () => op({ op: "say", on: sayBox.checked }));
  let streamArmed = null;
  const streamBtn = button("Start a new stream's count", () => {
    if (!streamArmed) { streamBtn.textContent = "Tap again: this stream's count goes to 0"; streamArmed = setTimeout(() => { streamArmed = null; streamBtn.textContent = "Start a new stream's count"; }, 4000); return; }
    clearTimeout(streamArmed); streamArmed = null; streamBtn.textContent = "Start a new stream's count";
    op({ op: "stream", kind: "tap", by: "Sheamus" });
  });
  const help = el("p", "w-dim", "Count chests with the buttons here or on the main screen, by saying \"chest\" (\"take back a chest\", \"new match\", \"how many chests\"), " +
    "or with !chest in Twitch chat (you or a mod; !chest -1, !chest new). A new stream's count starts by itself when you come back hours later.");
  const keysP = el("p", "w-dim", "On the Rosin Windows app: Ctrl+Alt+C counts a chest, even in the game. Ctrl+Alt+X takes one back, Ctrl+Alt+N starts a new match. " +
    "On the Legion Go 2 you can set a back button to Ctrl+Alt+C in Legion Space.");
  const obsP = el("p", "w-dim", "For viewers: ⋯ → OBS → Pages → Set up in OBS → Copy chest counter link, then add it in OBS as a browser source. It shows only while Fortnite mode is on.");
  const clipP = el("p", "w-dim", "Clips: Ctrl+Alt+K on the Windows app (even in the game), the Clip button on the chest chip, \"Rosin, clip that\", \"that was a kill\", or a wave of RIPs or \"clip it\" in chat. " +
    "Live, they're cut from your saved Twitch stream; off stream, from the Rosin Windows app's recording of your PC. They land in ⋯ → Clips.");
  // Kill clips in this section: what Rosin does with his kills, and Teach, Pause, Forget.
  const killHead = el("p", "w-h", "Fortnite kills");
  const killP = el("p", "w-dim fn-kill-line"); killP.setAttribute("aria-live", "polite");
  const killRow = el("div", "fn-kill-row");
  const noteP = el("p", "w-log"); noteP.setAttribute("aria-live", "polite");
  sec.append(head, nowP, nums, big, row, chestHead, chestP, chestRow, modeField, sayChk, streamBtn, help, keysP, killHead, killP, killRow, clipP, obsP, noteP);
  function mount() {
    const watch = document.getElementById("watch");
    if (!watch || sec.parentNode === watch) return !!watch;
    const close = [...watch.children].reverse().find((b) => b.tagName === "BUTTON" && b.textContent === "Close");
    watch.insertBefore(sec, close || null);
    return true;
  }
  mount();
  function openSection() {
    mount();
    const watch = document.getElementById("watch");
    if (watch && watch.hidden) document.getElementById("btn-watch")?.click();
    H.later(80, () => { draw(); sec.scrollIntoView({ block: "nearest", behavior: "smooth" }); });
  }
  async function tap(n) {
    const j = await add(n, "tap");
    if (j.ok) R.status(`Chests: ${j.match} this match, ${j.stream} this stream.`);
  }

  // A chest counted in the last two hours keeps the count in sight after the game closes.
  const RECENT = 2 * 3600 * SEC;
  const recent = () => { const last = c?.log?.length ? c.log[c.log.length - 1].at : 0; return !!last && (c.stream || 0) > 0 && Date.now() - last < RECENT; };
  let shownSig = "";
  function draw() {
    const on = !!c?.on, show = on || (c?.mode !== "off" && recent());   // switched Off: it all goes
    chipWrap.hidden = !show;
    chipAdd.hidden = chipClip.hidden = !on;
    menuBtn.hidden = !show || !isSheamus();
    if (c) {
      chipMatch.textContent = `Chests ${c.match || 0}`;
      const seeing = on && chestSeeing(), learning = seeing && !cs.sign;
      chipStream.textContent = seeing && autoOn() ? `${c.stream || 0} stream, auto` : learning ? `learning ${cs.maps.length}/${NEED}` : `${c.stream || 0} this stream`;
      chipCount.setAttribute("aria-label", `Chests: ${c.match || 0} this match, ${c.stream || 0} this stream${seeing && autoOn() ? ", Rosin counts them by itself" : learning ? `, Rosin is learning them, ${cs.maps.length} of ${NEED}` : ""}. Open the chest counter`);
      menuBtn.textContent = `Chests ${c.match || 0}`;
      numMatch.replaceChildren(el("b", "", String(c.match || 0)), el("span", "", "this match"));
      numStream.replaceChildren(el("b", "", String(c.stream || 0)), el("span", "", "this stream"));
      numBest.replaceChildren(el("b", "", String(c.best || 0)), el("span", "", "best match"));
      numTotal.replaceChildren(el("b", "", String(c.total || 0)), el("span", "", "all time"));
      if (document.activeElement !== modeSel) modeSel.value = c.mode || "auto";
      sayBox.checked = c.say !== false;
      undoBtn.disabled = !(c.match > 0);
    }
    nowP.textContent = why ? why : !c ? "Asking the laptop for the count…"
      : on ? (c.running ? `Fortnite mode on: Fortnite is running on ${c.from || "the Windows app"}${c.matches ? `, match ${c.matches} this stream` : ""}.`
        : c.scene ? `Fortnite mode on: OBS is on the "${c.scene}" scene.`
        : c.playing === "twitch" ? "Fortnite mode on: your Twitch category is Fortnite."
        : c.playing ? "Fortnite mode on: the Windows app sees Fortnite open." : "Fortnite mode on.")
      : c.mode === "off" ? "Fortnite mode is off." : c.running === false && c.epic ? "The Epic Games launcher is open; Fortnite mode starts with the game."
      : "Fortnite mode starts by itself when the Rosin Windows app sees Fortnite running, or OBS is on a Fortnite scene.";
    nowP.classList.toggle("on", on);
    const last = c?.log?.[c.log.length - 1];
    noteP.textContent = last ? `Last: ${describeLog(last)}` : "";
    // The other games' chip steps aside while this one shows, and the Windows desktop's badge hears the count.
    const sig = `${show}|${on}|${c?.match}|${c?.stream}`;
    if (sig !== shownSig) {
      shownSig = sig;
      try { B.game?.draw?.(); } catch {}
      window.dispatchEvent(new CustomEvent("rosin-chests", { detail: chestsNow() }));
    }
    drawKills();
    drawChestEyes();
    H.fit();
  }
  // The kills button on the chip and the kills part of the Watch section (rosin-game.js calls this when they change).
  let killSig = "";
  function drawKills() {
    const K = B.game?.kills, on = !!c?.on && !!K && K.wanted() && isSheamus();
    const m = on ? K.sign() : null, teaching = on && K.teaching(), shown = m?.maps?.length || 0;
    chipKills.hidden = !on;
    chipKills.textContent = teaching ? `Teaching ${shown}/3` : m?.sign ? (m.paused ? "Kills off" : "Kills on") : "Teach kills";
    chipKills.setAttribute("aria-label", teaching ? `Teaching Fortnite kills, ${shown} of 3 shown: tap to stop`
      : m?.sign ? `Fortnite kill clips ${m.paused ? "paused: tap to resume" : "on: tap to pause"}` : "Teach Rosin your Fortnite kills");
    chipKills.classList.toggle("on", !!m?.sign && !m.paused);
    const text = on ? K.line() : !c?.on ? "Once Fortnite mode is on, Rosin can learn your kills and clip them by itself." : "";
    killHead.hidden = killP.hidden = killRow.hidden = !text;
    killP.textContent = text;
    const sig = `${on}|${teaching}|${!!m?.sign}|${!!m?.paused}`;
    if (sig !== killSig) { killSig = sig; let box = null; try { box = on ? B.game.killBox() : null; } catch {} killRow.replaceChildren(...(box ? [box] : [])); }
  }
  // What the Windows app shows beside Rosin on the desktop (apps/rosin-desktop/preload.js reads it).
  function chestsNow() {
    if (!c || !(c.on || (c.mode !== "off" && recent()))) return null;
    return { on: !!c.on, match: c.match || 0, stream: c.stream || 0, best: c.best || 0 };
  }
  const HOW = { tap: "a tap", voice: "voice", hotkey: "the hotkey", chat: "Twitch chat" };
  function describeLog(l) {
    const what = l.what === "add" ? (l.n > 0 ? `+${l.n} chest${l.n === 1 ? "" : "s"}` : `${l.n} chest`) : l.what === "match" ? "new match"
      : l.what === "stream" ? "new stream" : l.what === "set" ? "fixed by hand" : String(l.what || "");
    const how = l.kind === "auto" ? `, ${l.by || "on its own"}` : HOW[l.kind] ? ` by ${HOW[l.kind]}${l.kind === "chat" && l.by ? ` (${l.by})` : ""}` : "";
    return `${what}${how}, ${new Date(l.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`;
  }

  load();
  // Sync brings every change; this is the slow fallback, and turns Fortnite mode off when the app stops reporting.
  H.tick(30 * SEC, () => { mount(); load(); draw(); });
  // While Fortnite runs, the Windows app's report keeps coming; this keeps it going if a message was missed.
  H.tick(20 * SEC, () => { if (game && game.fortnite) { gameSent = 0; report(game); } });
  // Watch starting or stopping changes what the chest lines say.
  H.tick(5 * SEC, () => { const sh = sharing(); if (sh !== draw.sharing) { draw.sharing = sh; shownSig = ""; draw(); } });
  B.fortnite = { chestEyes: { wanted: chestSeeing, look: chestLook, opts: { move: 0.08, backMove: 0.05 }, sign: () => cs, auto: autoOn, line: chestLine,
    pause: chestsPause, relearn: chestsRelearn, note: () => chestNote, debug: () => ({ ...cDbg, maps: cs.maps.length, sign: !!cs.sign }) },
    state: () => c, shown: chestsNow, add: (n = 1) => add(n, "tap"), newMatch: () => newMatch("tap"), parse, open: openSection, draw, drawKills };
})();
