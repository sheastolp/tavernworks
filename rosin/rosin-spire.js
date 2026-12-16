/* rosin-spire.js: Rosin plays Slay the Spire, its own run, with its own commentary (load after rosin-sync.js).
 *
 * Sheamus, Dec 14: "Give rosin the ability to play slay the spire". The game itself runs on a PC with the free
 * CommunicationMod (Steam Workshop), which starts Rosin's small bridge (local-ai/gate/spire/rosin-spire.ps1, or .mjs);
 * the bridge passes the game's state to the laptop's gate and types back the gate's moves ("Rosin plays Slay the Spire"
 * in the gate's README). The gate plays the fights by itself and keeps the big choices open for a few seconds.
 *
 * This page is Rosin's voice and judgement for it:
 *   - what happens in the run (a fight starts, it's won, a card or relic is taken, Rosin is low, it dies) arrives in
 *     /api/sync. One of Sheamus's devices claims each batch through the gate, and that one says a short line of
 *     commentary about it, in Rosin's own voice and persona. How often: ⋯ → Stream → Rosin's Slay the Spire.
 *   - the big choices (which card to add, which way on the map, events, campfires, boss relics) come as a question:
 *     Rosin answers with the spire_play tool and says why. If it doesn't in time, the gate's own pick stands.
 *   - every reply knows how the run is going, and talk about the Spire gets the whole picture.
 *   - "Rosin, play Slay the Spire" / "Rosin, stop playing Slay the Spire" switch it on and off.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  if (R.OBS || H.device?.() === "obs") return;
  const store = H.store, SEC = 1000, MIN = 60 * SEC, GATE = H.GATE;
  const SITE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin) ? location.origin : "https://tavernworks.dev";
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const me = (() => { let id = sessionStorage.getItem("rosin.spId"); if (!id) { id = Math.random().toString(36).slice(2, 10); sessionStorage.setItem("rosin.spId", id); } return `${H.device?.() || "device"}-${id}`; })();
  const CHARS = { IRONCLAD: "the Ironclad", THE_SILENT: "the Silent", DEFECT: "the Defect", WATCHER: "the Watcher", random: "a random hero" };

  // ---------- talking to the laptop ----------
  async function call(method, path, body) {
    const r = await fetch(GATE + path, H.gopts({ method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: H.timeout(15 * SEC), cache: "no-store" }));
    if (r.status === 404) throw new Error("The laptop's gate needs its update for this (see the steps in ⋯ → Stream → Rosin's Slay the Spire).");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "The laptop said no (" + r.status + ").");
    return j;
  }
  let filled = false;
  const S = { now: null, state: null, stateAt: 0, seen: -1, pending: [], lastSpokeAt: 0, trying: false, answered: new Set() };
  const on = () => !!S.now?.on;
  const up = () => !!(S.now?.on && S.now?.linked);
  async function look() {
    try { const j = await call("GET", "/api/spire"); S.now = j.now; S.state = j.state; S.stateAt = Date.now(); if (!filled) fill(j.settings); draw(); return j; }
    catch { return null; }
  }
  const fresh = () => (S.state && Date.now() - S.stateAt < 20 * SEC ? S.state : null);
  window.addEventListener("rosin-sync-state", (e) => {
    const m = e.detail?.spire;
    if (!m) return;
    const was = S.now;
    S.now = m;
    if (S.seen < 0) S.seen = m.last;                                 // what happened before this page opened is old news
    if (m.last < S.seen) S.seen = m.last;                            // the laptop restarted
    for (const ev of m.events || []) if (ev.n > S.seen && !S.pending.some((p) => p.n === ev.n)) S.pending.push(ev);
    S.seen = Math.max(S.seen, m.last);
    if (S.pending.length > 30) S.pending.splice(0, S.pending.length - 30);
    if (!was || was.linked !== m.linked || was.now?.floor !== m.now?.floor || !!was.ask !== !!m.ask) look();
    draw();
  });
  // In Rosin's Windows app: each move, as it's made, goes to the app, which flies just-Rosin over the game to act it out
  // (apps/rosin-desktop/spire-moves.js). Sheamus, Dec 15: "Make your avatar float around the screen and play the game".
  const desk = window.RosinDesk && typeof window.RosinDesk.spireMove === "function" ? window.RosinDesk : null;
  // Whether the avatar can play along here, for the panel to say: "" (not the Windows app), "app" (the app is too old),
  // "gate" (the laptop's gate is too old), "wait" (no move yet), "ok".
  const inApp = window.RosinDevice === "windows-app" || !!window.RosinDesk || /[?&]app=desktop\b/.test(location.search);
  let avatar = inApp ? (desk ? "wait" : "app") : "";
  if (desk) (async () => {
    let since = -1;
    while (true) {
      if (!up() || desk.minimized?.()) { since = -1; await new Promise((r) => setTimeout(r, 3 * SEC)); continue; }
      try {
        const r = await fetch(GATE + `/api/spire/move?since=${Math.max(0, since)}&wait=20`, H.gopts({ signal: H.timeout(30 * SEC), cache: "no-store" }));
        if (r.status === 404) { avatar = "gate"; draw(); await new Promise((res) => setTimeout(res, 30 * SEC)); continue; }
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        if (since < 0) since = j.seq || 0;                                 // start from now, not from an old move
        else if (j.move) { since = j.move.n; if (j.age != null && j.age < 10 * SEC) { desk.spireMove(j.move); if (avatar !== "ok") { avatar = "ok"; draw(); } } }
        else since = Math.min(since, j.seq || 0);
      } catch { await new Promise((r) => setTimeout(r, 5 * SEC)); }
    }
  })();
  // While Rosin plays, the gate needs to know a page is here to make the big choices.
  H.tick(10 * SEC, () => { if (on()) look(); });

  // ---------- commentary, and the big choices ----------
  const PACE = { quiet: { gap: 60 * SEC, wait: 2 * MIN }, normal: { gap: 25 * SEC, wait: 40 * SEC }, chatty: { gap: 10 * SEC, wait: 12 * SEC } };
  const pace = () => PACE[S.now?.chatty] || PACE.normal;
  const worth = (e) => e.kind !== "chose" && (e.big || S.now?.chatty === "chatty" || !["turn", "card", "upgrade", "room", "hurt", "menu"].includes(e.kind));
  function cueFor(list) {
    const s = fresh(), n = S.now?.now;
    const ask = list.find((e) => e.kind === "choice" && S.now?.ask?.id === e.ask);
    const lines = list.filter((e) => e.kind !== "choice").map((e) => e.text);
    const where = n ? `Right now: ${CHARS[n.char] || "your hero"}, Act ${n.act}, floor ${n.floor}, ${n.hp}/${n.maxHp} HP, ${n.gold} gold, ${n.deck} cards in the deck${n.foes?.length ? ", fighting " + n.foes.join(", ") : ""}.` : "";
    const head = "This isn't from anyone in chat: the app is telling you what's happening in the Slay the Spire run you're playing yourself" +
      (lines.length ? `: ${lines.join("; ")}.` : ".") + ` ${where}${s?.relics ? " Relics: " + s.relics + "." : ""}`;
    if (ask) return head + ` Your choice now: ${ask.text} ` +
      "Make it yourself: call spire_play with action choose, the option's number, and a few words of why. Then say one or two short sentences, starting with a face tag, in your voice, about the pick, like a streamer thinking out loud.";
    return head + " Give your own live commentary as the one playing: one or two short sentences, starting with a face tag, in your voice, with a reaction or a joke that fits. Don't list your stats.";
  }
  // One device speaks each batch: the claim says how far the last one went, so nothing is said twice.
  async function claim(upto) {
    try { const j = await call("POST", "/api/spire/claim", { upto, from: me }); return j.ok === true ? { after: Number(j.after) || 0 } : null; } catch { return null; }
  }
  H.tick(2 * SEC, async () => {
    if (!up()) { S.pending = []; return; }
    // a choice that's already been made, or timed out, is no longer a question
    S.pending = S.pending.filter((e) => e.kind !== "choice" || S.now?.ask?.id === e.ask);
    const list = S.pending.filter(worth);
    if (!list.length) { if (S.pending.length && Date.now() - S.pending[S.pending.length - 1].at > 2 * MIN) S.pending = []; return; }
    if (S.trying || !H.ready() || H.busy()) return;
    const p = pace(), big = list.some((e) => e.big), choice = list.some((e) => e.kind === "choice"), oldest = Date.now() - list[0].at;
    const since = Date.now() - S.lastSpokeAt;
    if (!choice && (big ? since < Math.min(p.gap, 6 * SEC) : (since < p.gap || oldest < 4 * SEC))) return;
    if (!big && oldest < p.wait && list.length < 3) return;   // small things wait a while, so a few make one line
    // The device that answers Twitch chat goes first; another one steps in after a few seconds if nobody did.
    if (H.answerHere && !H.answerHere() && oldest < (choice ? 3 * SEC : 8 * SEC)) return;
    const upto = list[list.length - 1].n;
    S.trying = true;
    try {
      const got = await claim(upto);
      if (!got) { S.pending = S.pending.filter((e) => e.n > (S.now?.claim?.upto || upto)); return; }
      const batch = list.filter((e) => e.n > got.after).slice(-4);
      S.pending = S.pending.filter((e) => e.n > upto);
      if (!batch.length) return;
      if (await H.speakUp(cueFor(batch))) S.lastSpokeAt = Date.now();
    } catch {} finally { S.trying = false; }
  });

  // ---------- Rosin's tool ----------
  const ACTIONS = ["choose", "careful", "bold", "status"];
  const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  const reaches = () => !H.gateHas || H.gateHas("spire");
  async function play(a) {
    if (!up()) return "Error: your Slay the Spire game isn't running right now. Don't say you did anything in it.";
    const x = String(a.action || "").toLowerCase();
    if (!ACTIONS.includes(x)) return "Error: unknown action " + x;
    try {
      if (x === "status") { const j = await look(); return j?.state ? "Your run: " + JSON.stringify(j.state).slice(0, 1500) : "Not in a run right now."; }
      if (x === "careful" || x === "bold") { await call("POST", "/api/spire/do", { what: "style", style: x }); return x === "bold" ? "You'll take on elites when your HP allows." : "You'll play it safe: elites only at high HP, rest when hurt."; }
      const j = await call("POST", "/api/spire/do", { what: "choose", option: a.option, why: String(a.why || "").slice(0, 120), by: "rosin" });
      setTimeout(look, 1500);
      return `Picked: ${j.picked}. The app will tell you how it goes.`;
    } catch (e) { return "Error: " + e.message; }
  }
  H.extraTools.push({ on: () => up() && reaches(), idleOk: true,
    def: fn("spire_play", "Your own Slay the Spire run: make the choice the app asked you (choose, with the option's number), play careful or bold (whether to fight elites), or check how the run is going (status). The fights play themselves.",
      { action: { type: "string", description: "What to do", enum: ACTIONS }, option: { type: "string", description: "For choose: the option's number (1, 2, 3…) or its name" },
        why: { type: "string", description: "For choose: a few words on why" } }, ["action"]),
    run: (a) => play(a) });
  H.extraPrompt.push(() => !up() ? "" : [
    "You're playing your own run of Slay the Spire right now, on stream. The fights play themselves; you make the big choices (cards, path, events, campfires, boss relics) when the app asks, with spire_play.",
    reaches() ? "Only say you picked something when a tool result says so." : "You can't make choices in the game right now (the laptop's gate needs its update), so don't say you will.",
    "Viewers can suggest picks; you decide.",
  ].join(" "));
  H.turnBits?.push(() => {
    if (!up()) return "";
    const n = S.now?.now;
    return n ? `playing your own Slay the Spire run as ${CHARS[n.char] || "your hero"}: Act ${n.act}, floor ${n.floor}, ${n.hp}/${n.maxHp} HP` : "about to start a Slay the Spire run";
  });
  const SPY = /\b(spire|slay the spire|sts|run|deck|relic|relics|card|cards|elite|boss|floor|act|ironclad|silent|defect|watcher|neow|potion|campfire)\b/i;
  H.extraContext?.push(async (text) => {
    if (!on() || !SPY.test(String(text || ""))) return "";
    if (!up()) return `[App: Slay the Spire]\nYour game isn't connected right now${S.now?.why ? " (" + S.now.why + ")" : ""}. Don't say you're doing anything in it.`;
    await look();
    const s = fresh(), st = S.now?.stats;
    if (!s) return "[App: Slay the Spire]\nYou're between runs, about to start the next one." + (st ? ` So far: ${st.runs} runs, ${st.wins} won, best floor ${st.best}.` : "");
    const bits = [
      `${CHARS[s.char] || "Your hero"}${s.asc ? ", Ascension " + s.asc : ""}: Act ${s.act}, floor ${s.floor}, ${s.hp}/${s.maxHp} HP, ${s.gold} gold. The act boss is ${s.boss || "unknown"}.`,
      s.fight ? `In a fight (turn ${s.fight.turn}) against ${s.fight.foes.map((f) => `${f.name} ${f.hp}/${f.max}${f.dmg ? " (about to hit for " + f.dmg + ")" : ""}`).join(", ")}; in hand: ${s.fight.hand.join(", ")}.` : "",
      `Deck: ${s.deck}.`, s.relics ? `Relics: ${s.relics}.` : "", s.potions ? `Potions: ${s.potions}.` : "No potions.",
      s.lastMove ? `Last move: ${s.lastMove}.` : "",
      st ? `This far: ${st.runs} runs, ${st.wins} won, best floor ${st.best}.` : "",
    ].filter(Boolean);
    return "[App: Rosin's own Slay the Spire run, checked just now]\n" + bits.join(" ");
  });

  // ---------- quick words (his own) ----------
  const clean = (text) => String(text || "").toLowerCase().replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?/, "").replace(/[.!?\s]+$/, "").trim();
  const GAME = "(?:slay the spire|the spire|spire|sts)";
  const START = new RegExp(`^(?:(?:go |can you |could you |let'?s |start |you )?(?:play|playing|climb|do a run (?:of|in)|start a run (?:of|in)) (?:some )?${GAME}(?: now)?(?: please)?)$`);
  const STOP = new RegExp(`^(?:stop|quit|done) (?:playing )?${GAME}$`);
  H.instant?.push(async (text) => {
    const t = clean(text);
    if (!START.test(t) && !STOP.test(t)) return null;
    const goOn = START.test(t);
    try {
      const j = await call("POST", "/api/spire/settings", { on: goOn });
      S.now = j.now; draw();
      if (goOn && !j.now.linked) return { reply: "[excited] Ready to climb. Start the game with the mod and I'm in.", status: "Rosin will play once Slay the Spire is open with CommunicationMod and Rosin's bridge (⋯ → Stream → Rosin's Slay the Spire)." };
      return { reply: goOn ? "[excited] Into the Spire we go." : "[calm] Leaving the Spire for now.", status: goOn ? "Rosin is playing Slay the Spire." : "Rosin stopped playing Slay the Spire." };
    } catch (e) { return { reply: "", status: e.message, bad: true }; }
  });
  H.instantTest?.push((text) => { const t = clean(text); return START.test(t) || STOP.test(t); });

  // ---------- ⋯ → Stream → Rosin's Slay the Spire ----------
  const controls = document.getElementById("controls");
  if (!controls || !H.quick) return;
  const panel = el("div", "tray"); panel.id = "spire"; panel.hidden = true; panel.setAttribute("aria-label", "Rosin plays Slay the Spire");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Rosin's Slay the Spire"); openBtn.type = "button"; openBtn.id = "btn-spire";
  openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "spire");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
    if (open) for (const n of controls.querySelectorAll(".tray")) {
      if (n === panel || n.id === "more" || n.hidden) continue;
      n.hidden = true; document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
    }
    if (open) look();
    draw(); H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[aria-controls]");
    if (b && b !== openBtn && !panel.hidden && !["more", "spire"].includes(b.getAttribute("aria-controls"))) openPanel(false);
  }, true);

  const head = el("p", "mp-h", "Rosin plays its own run of Slay the Spire, makes the big choices itself, and talks about what happens.");
  const nowP = el("p", "mp-now"); nowP.setAttribute("aria-live", "polite");
  const askP = el("p", "mp-dim"); askP.hidden = true;
  const [onBox, onChk] = H.check("Rosin plays");
  const [thinkBox, thinkChk] = H.check("Rosin makes the big choices itself (cards, path, events)");
  const charSel = el("select"); for (const [v, t] of [["IRONCLAD", "Ironclad"], ["THE_SILENT", "Silent"], ["DEFECT", "Defect"], ["WATCHER", "Watcher"], ["random", "Random"]]) charSel.append(new Option(t, v));
  const ascIn = el("select"); for (let i = 0; i <= 20; i++) ascIn.append(new Option(i ? "Ascension " + i : "None", String(i)));
  const styleSel = el("select"); for (const [v, t] of [["careful", "Careful (elites only at high HP)"], ["bold", "Bold (takes on elites)"]]) styleSel.append(new Option(t, v));
  const speedSel = el("select"); for (const [v, t] of [["slow", "Slow (easy to follow)"], ["normal", "Normal"], ["fast", "Fast"]]) speedSel.append(new Option(t, v));
  const paceSel = el("select"); for (const [v, t] of [["quiet", "Only big moments"], ["normal", "Now and then"], ["chatty", "Most things"]]) paceSel.append(new Option(t, v));
  const statsP = el("p", "mp-dim");
  const setH = el("p", "mp-h", "Set up the game");
  const setP = el("p", "mp-dim", "Once, on the PC with Slay the Spire: subscribe to ModTheSpire, BaseMod and CommunicationMod on the Steam Workshop, and start the game with mods (Play With Mods). Save Rosin's bridge as C:/Rosin/rosin-spire.ps1 (the link below), then paste the bridge line into CommunicationMod's config.properties, in %LOCALAPPDATA%\\ModTheSpire\\CommunicationMod (the game makes it the first time it runs with the mod), and change runAtGameStart=false to runAtGameStart=true there. Restart the game with mods: Rosin takes over from the main menu while Rosin plays is ticked. With Rosin's Windows app on the same PC, Rosin's avatar flies over the game and acts out each move (set the game to Borderless or Windowed: nothing shows over Fullscreen). (Or, in the game: Mods → CommunicationMod → Config → Start external process.) If it still waits, communication_mod_errors.log in the game's install folder says why.");
  const dlA = Object.assign(el("a", "", "Download Rosin's bridge (rosin-spire.ps1)"), { href: SITE + "/local-ai/gate/spire/rosin-spire.ps1", download: "rosin-spire.ps1", target: "_blank", rel: "noopener" });
  const copyBtn = el("button", "", "Copy the bridge line"); copyBtn.type = "button";
  const renewBtn = el("button", "", "New pass (the old line stops working)"); renewBtn.type = "button";
  const linkBox = Object.assign(el("textarea"), { readOnly: true, rows: 3, spellcheck: false }); linkBox.hidden = true; linkBox.setAttribute("aria-label", "Bridge line for CommunicationMod");
  const noteP = el("p", "mp-dim"); noteP.setAttribute("aria-live", "polite");
  // On stream: OBS's Game or Window Capture never shows Rosin's own window, so a see-through browser source laid over the
  // game shows Rosin flying there instead (rosin-mirror.js &spire=1, fed by the Windows app on the same PC).
  const OBS_URL = SITE + "/rosin/?view=stream&from=app&bg=clear&spire=1";
  const obsH = el("p", "mp-h", "On stream (OBS)");
  const obsP = el("p", "mp-dim", "OBS's Game Capture or Window Capture of Slay the Spire can't see Rosin's window. Add a Browser Source with the link below, set it to 1920 by 1080 (or the game's own size), and lay it exactly over the game in OBS (right-click → Transform → Fit to screen, the same as the game). Rosin flies over the game there while it plays, from Rosin's Windows app on the same PC. In Slay the Spire, use Borderless or Windowed, not Fullscreen, or Rosin can't show over the game on your own screen either.");
  const obsBtn = el("button", "", "Copy the OBS overlay link"); obsBtn.type = "button";
  const obsBox = Object.assign(el("textarea"), { readOnly: true, rows: 2, spellcheck: false, value: OBS_URL }); obsBox.hidden = true; obsBox.setAttribute("aria-label", "OBS overlay link");
  const obsNote = el("p", "mp-dim"); obsNote.setAttribute("aria-live", "polite");
  obsBtn.addEventListener("click", async () => {
    if (await H.copy(OBS_URL)) { obsNote.textContent = "Copied. Paste it as the URL of a Browser Source in OBS."; obsBox.hidden = true; }
    else { obsBox.hidden = false; obsBox.focus(); obsBox.select(); obsNote.textContent = "This app wouldn't copy it. Select it in the box."; }
  });
  const closeBtn = el("button", "", "Close"); closeBtn.type = "button";
  panel.append(head, nowP, askP, onBox, thinkBox, H.field("Hero", charSel), H.field("Ascension", ascIn), H.field("Style", styleSel), H.field("Speed", speedSel),
    H.field("Commentary", paceSel), statsP, setH, setP, dlA, copyBtn, renewBtn, linkBox, noteP, obsH, obsP, obsBtn, obsBox, obsNote, closeBtn);
  async function set(body) {
    try { const j = await call("POST", "/api/spire/settings", body); S.now = j.now; fill(j.settings); noteP.textContent = ""; }
    catch (e) { noteP.textContent = e.message; R.status?.(e.message, true); }
    draw();
  }
  onChk.addEventListener("change", () => set({ on: onChk.checked }));
  thinkChk.addEventListener("change", () => set({ think: thinkChk.checked }));
  charSel.addEventListener("change", () => set({ character: charSel.value }));
  ascIn.addEventListener("change", () => set({ ascension: Math.max(0, Math.min(20, Math.floor(Number(ascIn.value) || 0))) }));
  styleSel.addEventListener("change", () => set({ style: styleSel.value }));
  speedSel.addEventListener("change", () => set({ speed: speedSel.value }));
  paceSel.addEventListener("change", () => set({ chatty: paceSel.value }));
  function fill(s) {
    if (!s) return;
    filled = true;
    charSel.value = s.character || "IRONCLAD"; ascIn.value = String(s.ascension || 0);
    styleSel.value = s.style || "careful"; speedSel.value = s.speed || "normal"; paceSel.value = s.chatty || "normal";
  }
  const bridgeLine = (pass) => `command=powershell -NoProfile -ExecutionPolicy Bypass -File C:/Rosin/rosin-spire.ps1 -Gate ${GATE} -Pass ${pass}`;
  async function copyLine(renew) {
    let pass = "";
    try { pass = (await call("POST", "/api/spire/pass", renew ? { renew: true } : {})).pass || ""; } catch (e) { noteP.textContent = e.message; return; }
    if (!pass) { noteP.textContent = "Couldn't get the bridge's pass from the laptop."; return; }
    const line = bridgeLine(pass);
    if (await H.copy(line)) { noteP.textContent = renew ? "New pass made, and the new line copied. Paste it into config.properties." : "Copied. Paste it into config.properties, replacing any command= line."; linkBox.hidden = true; }
    else { linkBox.hidden = false; linkBox.value = line; linkBox.focus(); linkBox.select(); noteP.textContent = "This app wouldn't copy it. Select it in the box."; }
  }
  copyBtn.addEventListener("click", () => copyLine(false));
  renewBtn.addEventListener("click", () => copyLine(true));
  closeBtn.addEventListener("click", () => { openPanel(false); openBtn.focus(); });
  function stateLine() {
    const n = S.now;
    if (!n) return "Checking with the laptop…";
    if (!n.on) return "Rosin isn't playing. Tick Rosin plays, then start Slay the Spire with mods.";
    if (!n.linked) return n.why || "Waiting for the game: start Slay the Spire with CommunicationMod and Rosin's bridge.";
    const r = n.now;
    if (!r) return "Connected. Starting a run…";
    return `${CHARS[r.char] || "Rosin"}, Act ${r.act}, floor ${r.floor}: ${r.hp}/${r.maxHp} HP, ${r.gold} gold, ${r.deck} cards` + (r.foes?.length ? `. Fighting ${r.foes.join(", ")}.` : ".");
  }
  function avatarLine() {
    if (avatar === "app") return " Rosin's avatar can't play along yet: install the newest Rosin Windows app.";
    if (avatar === "gate") return " Rosin's avatar can't play along yet: the laptop's gate needs its update.";
    if (avatar === "ok") return " Rosin's avatar is playing along over the game.";
    return "";
  }
  function draw() {
    if (panel.hidden) return;
    const n = S.now;
    nowP.textContent = stateLine() + (up() ? avatarLine() : "");
    const a = n?.ask;
    askP.hidden = !a;
    if (a) askP.textContent = `Rosin is choosing: ${a.q}. ${a.options.map((o, i) => `${i + 1}) ${o}`).join("; ")}.`;
    onChk.checked = !!n?.on;
    thinkChk.checked = n ? n.think !== false : true;
    if (n?.stats) statsP.textContent = n.stats.runs ? `So far: ${n.stats.runs} run${n.stats.runs === 1 ? "" : "s"}, ${n.stats.wins} won, best floor ${n.stats.best}.` : "No runs yet.";
    H.fit();
  }
  B.spire = { state: () => ({ now: S.now, state: fresh(), pending: S.pending.slice(), seen: S.seen, lastSpokeAt: S.lastSpokeAt }), play, look, _cue: cueFor };
})();
