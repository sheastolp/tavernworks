/* rosin-wos.js: Rosin plays Words on Stream (Onrizon's word game, wos.gg) in Twitch chat like a viewer
 * (load after rosin-obs.js).
 *
 * Words on Stream isn't Sheamus's: it runs as an OBS browser source (its "Mirror link"), and Rosin can't add anything
 * to its page or read its insides. So Rosin looks at it the way a viewer does, as a picture:
 *   - On the PC that runs OBS (⋯ → OBS connected there), while the live scene's name says "words" or "WOS", Rosin takes
 *     a small picture of the game's browser source every few seconds. When it changes and holds still, a full picture
 *     goes to the laptop's model (it needs its vision file), which reads the letter tiles, the empty word slots and the
 *     words already found. Two reads must agree on new letters before they count.
 *   - That PC tells the laptop what it read (a few short words in OBS's status), so whichever device answers Twitch chat
 *     plays: it finds words in a list of common English words (words-en.txt, rude ones taken out) and types one at a
 *     time in chat from Rosin's own bot account.
 * Fair play: Onrizon's FAQ says the game is meant to be won by effort and they don't want people leaning on word lists.
 * So Rosin plays like one more viewer, not a solver: a guess every so often, only a few per level, common words, the
 * longest words left for chat, and the game's own padlock (one find per player per section) still holds it back.
 * Sheamus's rule: answers only go in chat while the live OBS scene's name says words or WOS. Off the scene, or with OBS
 * not connected (so Rosin can't check), nothing is typed, and Rosin never gives words away when people ask in chat.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR || !B.obs) return;
  if (!!R.OBS || H.device() === "obs") return;   // the OBS overlay itself has no menu
  const store = H.store, SEC = 1000, GATE = H.GATE;
  const SCENE_RX = /\bwords?\b|\bwos\b/i;
  const PACES = [20, 40, 60, 120], MOSTS = [1, 2, 3, 5, 10];
  const S = {
    play: !!store.get("wos.play", false),
    pace: PACES.includes(store.get("wos.pace", 40)) ? store.get("wos.pace", 40) : 40,   // seconds between guesses, roughly
    most: MOSTS.includes(store.get("wos.most", 3)) ? store.get("wos.most", 3) : 3,      // guesses per level at most
    long: store.get("wos.long", true) !== false,                                        // leave the longest words to chat
    source: String(store.get("wos.source", "") || ""),                                  // "" finds the game by itself
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const onlyAZ = (s) => String(s || "").toUpperCase().replace(/[^A-Z?]/g, "");

  // ---------- where the game is ----------
  const sceneNow = () => { const v = B.obs.view(); return v.live ? String(v.scene || "") : null; };   // null: OBS isn't connected
  const onScene = () => SCENE_RX.test(sceneNow() || "");
  function gameSource() {
    const list = B.obs.view().browsers || [];
    if (S.source && list.some((b) => b.name === S.source)) return S.source;
    const hit = list.find((b) => /(^|\.)wos\.gg$/i.test(b.host || "")) || list.find((b) => /words ?on ?stream|\bwos\b/i.test(b.name));
    return hit ? hit.name : "";
  }

  // ---------- reading the game (the PC that runs OBS) ----------
  // G: what the game shows, as read here or as that PC told the laptop. at: when it was read (0: nothing yet).
  const G = { letters: "", slots: [], found: [], level: 0, game: false, at: 0, err: "" };
  const RD = { busy: false, thumb: null, lastThumb: null, still: 0, lastFull: 0, wasOn: false, pending: "", want: false, wantT: null };
  const cv = document.createElement("canvas"), cx = cv.getContext("2d", { willReadFrequently: true });
  async function thumbOf(b64) {
    const blob = await (await fetch("data:image/jpeg;base64," + b64)).blob();
    const bmp = await createImageBitmap(blob);
    cv.width = 48; cv.height = Math.max(1, Math.round(48 * bmp.height / bmp.width));
    cx.drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close?.();
    const d = cx.getImageData(0, 0, cv.width, cv.height).data, g = new Uint8Array(d.length / 4);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    return g;
  }
  const differ = (a, b) => { if (!a || !b || a.length !== b.length) return 255; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  const ASK = "This is the Words on Stream game from a live stream. Read it and answer with JSON only, no other words:\n"
    + '{"game": true if it shows a level being played with letter tiles, false for a menu, a countdown, a results or level-up screen, '
    + '"letters": "the letters on the scrambled letter tiles, left to right, A to Z, with ? for a hidden tile (leave out the small point numbers)", '
    + '"slots": [the number of boxes in each word slot that is still empty], '
    + '"found": ["each word already filled in on the board"], '
    + '"level": the level number shown, or 0}';
  function parseRead(text) {
    const m = /\{[\s\S]*\}/.exec(String(text || ""));
    if (!m) return null;
    let j; try { j = JSON.parse(m[0]); } catch { return null; }
    const letters = onlyAZ(j.letters).slice(0, 16);
    const slots = (Array.isArray(j.slots) ? j.slots : []).map(Number).filter((n) => n >= 3 && n <= 16).slice(0, 60);
    const found = [...new Set((Array.isArray(j.found) ? j.found : []).map((w) => String(w || "").toLowerCase().replace(/[^a-z]/g, "")).filter((w) => w.length >= 3))].slice(0, 60);
    const game = j.game === true && letters.length >= 4 && letters.length <= 16;
    return { game, letters: game ? letters : "", slots, found: found.filter((w) => fits(w, letters)), level: Math.max(0, Math.min(999, Math.round(Number(j.level) || 0))) };
  }
  // Can this word be made from these letters (each tile once, a ? stands for any letter)?
  function fits(word, letters) {
    const have = {}; let wild = 0;
    for (const c of String(letters || "")) { if (c === "?") wild++; else have[c] = (have[c] || 0) + 1; }
    for (const c of String(word || "").toUpperCase()) { if (have[c]) have[c]--; else if (wild) wild--; else return false; }
    return true;
  }
  const sameLetters = (a, b) => [...a].sort().join("") === [...b].sort().join("");
  // Who reads: this PC, when OBS is here, the scene is the game's and someone wants it (play along is on somewhere,
  // ⋯ → Watch → Words is open, or Sheamus just asked about the game).
  const readsHere = () => B.obs.connected() && onScene() && !!gameSource() && H.eyes() && (S.play || !panel.hidden || RD.want);
  async function readTick() {
    if (RD.busy) return;
    if (!readsHere()) { if (B.obs.connected() && !onScene() && G.game) { G.game = false; tell(); } RD.wasOn = false; return; }
    if (!RD.wasOn) { RD.wasOn = true; RD.lastFull = 0; }   // the game's scene just came on: read it straight away
    RD.busy = true;
    try {
      const src = gameSource();
      const small = await B.obs.shot(src, 160, 50);
      const t = await thumbOf(small);
      const moved = differ(t, RD.thumb);
      RD.thumb = t;
      RD.still = moved < 3 ? RD.still + 1 : 0;
      const changedSinceRead = differ(t, RD.lastThumb) >= 3;
      const age = Date.now() - RD.lastFull;
      // A full read once the picture has changed and held still a moment (at most every 12 s), and every 45 s anyway.
      if (!((changedSinceRead && RD.still >= 1 && age > 12 * SEC) || age > 45 * SEC || RD.pending && age > 3 * SEC)) return;
      RD.lastFull = Date.now(); RD.lastThumb = t;
      const pic = await B.obs.shot(src, 1280, 80);
      const r = parseRead(await B.obs.see(pic, ASK, { max: 300 }));
      if (!r) { G.err = "Rosin couldn't make out the game just now."; return; }
      G.err = "";
      if (!r.game) { RD.pending = ""; Object.assign(G, { game: false, at: Date.now() }); tell(); return; }
      // New letters count once two reads agree, so one misread tile never starts a "new level".
      if (!G.letters || !sameLetters(r.letters, G.letters)) {
        if (!RD.pending || !sameLetters(RD.pending, r.letters)) { RD.pending = r.letters; return; }
      }
      RD.pending = "";
      Object.assign(G, { game: true, letters: r.letters, slots: r.slots, found: r.found, level: r.level || G.level, at: Date.now() });
      tell();
    } catch (e) { G.err = e.message || "Couldn't read the game."; }
    finally { RD.busy = false; drawState(); }
  }
  H.tick(3 * SEC, () => { readTick().catch(() => {}); });
  // This PC tells the laptop what it read (short keys in OBS's status), so the device that answers chat can play.
  B.obs.addStatus(() => G.at && B.obs.connected() ? { wg: !!G.game && onScene(), wl: G.letters, wz: G.slots.join(","), wf: G.found, wv: G.level, wt: G.at } : {});
  const tell = () => { B.obs.report(); newLevelCheck(); drawState(); };

  // What the game shows now: read here, or as the PC with OBS told the laptop.
  function shown() {
    if (B.obs.connected()) return G;
    const s = B.obs.view().status || {};
    if (!s.wt) return { letters: "", slots: [], found: [], level: 0, game: false, at: 0 };
    return { letters: onlyAZ(s.wl), slots: String(s.wz || "").split(",").map(Number).filter(Boolean), found: Array.isArray(s.wf) ? s.wf.map(String) : [],
      level: Number(s.wv) || 0, game: !!s.wg, at: Number(s.wt) || 0 };
  }

  // ---------- the words ----------
  let words = null, wordsP = null;
  const loadWords = () => wordsP ||= fetch(new URL("words-en.txt", document.baseURI || location.href)).then((r) => r.ok ? r.text() : Promise.reject(new Error("words " + r.status)))
    .then((t) => { words = t.split("\n").map((w) => w.trim()).filter((w) => w && !w.startsWith("#")); return words; })
    .catch((e) => { wordsP = null; throw e; });
  // The words Rosin could guess now: common words from the tiles, the right lengths, not found yet, not tried by Rosin.
  function candidates(g, tried) {
    if (!words || !g.letters) return [];
    const empty = new Set(g.slots), most = Math.max(0, ...g.slots), found = new Set(g.found);
    const top = g.slots.length ? most : g.letters.length;
    const out = [];
    for (const w of words) {
      if (w.length < 4 || w.length > g.letters.length) continue;
      if (g.slots.length && !empty.has(w.length)) continue;
      if (S.long && w.length >= top) continue;   // the longest words are chat's
      if (found.has(w) || tried.has(w) || !fits(w, g.letters)) continue;
      out.push(w);
      if (out.length >= 40) break;   // most common first: plenty to pick from
    }
    return out;
  }

  // ---------- playing along ----------
  const P = { level: "", tried: new Set(), thisLevel: 0, log: [], lastAt: 0, nextGap: 0, err: "", hitAt: 0 };
  function newLevelCheck() {
    const g = shown();
    if (!g.game || !g.letters) return;
    const key = [...g.letters].sort().join("") + "/" + g.level;
    if (key === P.level) {
      // One of Rosin's words is on the board now: the game's padlock holds Rosin a while, like any player.
      for (const l of P.log) if (!l.kind && !l.ok && g.found.includes(l.word)) { l.ok = true; P.hitAt = Date.now(); }
      return;
    }
    const had = !!P.level;
    P.level = key; P.tried.clear(); P.thisLevel = 0;
    if (had) { P.log.push({ at: Date.now(), kind: "new", text: "New level" }); trimLog(); }
  }
  const trimLog = () => { while (P.log.length > 12) P.log.shift(); };
  const tw = () => H.twitchStatus();
  const poster = () => B.sync?.state?.().poster || { linked: false };
  const answersChat = () => !H.answerHere || H.answerHere();
  function canPlay() {
    if (!S.play) return "Play along is off.";
    const sc = sceneNow();
    if (sc === null) return "Connect OBS under ⋯ → Stream → OBS, so Rosin can check the Words on Stream scene is live before it plays.";
    if (!SCENE_RX.test(sc)) return `OBS is on ${sc || "a scene with no name"}. Rosin only plays while the scene's name says words or WOS.`;
    if (!gameSource()) return "Rosin can't find Words on Stream in OBS. Pick its browser source below.";
    if (!tw().on) return "Turn on Twitch chat under ⋯ → Stream → Twitch first.";
    if (!poster().linked) return "Link Rosin's own chat account under ⋯ → Stream → Twitch first.";
    if (!answersChat()) return "Another of your devices answers Twitch chat, so Rosin plays from that one. Tick Play along there.";
    const g = shown();
    if (B.obs.connected() && !H.eyes()) return "The laptop's model needs its vision file to read the letters (tavernworks.dev/local-ai/#eyes).";
    if (!g.at || Date.now() - g.at > 90 * SEC) return B.obs.connected() ? "Reading the game…" : "Waiting for the PC with OBS to read the game.";
    if (!g.game) return "Waiting for the next level to start.";
    if (P.thisLevel >= S.most) return `Rosin has had its ${S.most} guess${S.most === 1 ? "" : "es"} this level. The rest are chat's.`;
    return "";
  }
  let posting = false;
  async function maybePlay() {
    if (posting || canPlay()) return;
    const now = Date.now();
    if (now - P.lastAt < P.nextGap) return;
    if (P.hitAt && now - P.hitAt < Math.max(60, S.pace) * SEC) return;   // just found one: the padlock is shut a while anyway
    await loadWords().catch(() => {});
    const g = shown();
    const list = candidates(g, P.tried);
    if (!list.length) return;
    // Like a viewer: one of the more common words, not always the very first.
    const word = list[Math.floor(Math.random() * Math.min(6, list.length))];
    posting = true;
    try {
      const r = await fetch(GATE + "/api/twitch/say", H.gopts({ method: "POST", headers: { "Content-Type": "application/json" }, signal: H.timeout(20 * SEC),
        body: JSON.stringify({ channel: tw().channel, text: word }) }));
      const j = await r.json().catch(() => ({}));
      if (r.ok) { P.tried.add(word); P.thisLevel++; P.log.push({ at: Date.now(), word, text: word }); trimLog(); P.err = ""; }
      else P.err = j.error || "Twitch didn't take the guess.";
    } catch { P.err = "Couldn't reach the laptop to post the guess."; }
    finally {
      posting = false;
      P.lastAt = Date.now();
      P.nextGap = S.pace * SEC * (0.7 + Math.random() * 0.6) + (P.err ? 20 * SEC : 0);
      drawState();
    }
  }
  let remoteAt = 0;
  H.tick(2 * SEC, () => {
    if (!B.obs.connected() && S.play && answersChat() && onScene() && Date.now() - remoteAt > 5 * SEC) { remoteAt = Date.now(); B.obs.refresh().then(newLevelCheck).catch(() => {}); }
    maybePlay().catch(() => {});
    if (!panel.hidden) drawState();
  });

  // While the game is live, a chat line that's one word from the tiles is a guess for the game, not talk for Rosin.
  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind !== "chat" || !onScene()) return;
    const g = shown(), t = String(d.text || "").trim();
    if (g.game && g.letters && /^[a-z]{3,16}$/i.test(t) && fits(t, g.letters)) d.flagged = true;
  });

  // ---------- what Rosin knows ----------
  const ABOUT = /\b(words? ?on ?stream|wos|letters?|anagram|level|words?|guess(?:es|ing)?|game|playing|play)\b/i;
  H.extraPrompt.push(() => onScene() && gameSource()
    ? "Words on Stream is on stream right now. Never give out its words, answers or hints in Twitch chat or out loud: the viewers find the words. You play it yourself only by guessing in chat as a viewer, never by listing words."
    : "");
  H.extraContext.push((text) => {
    if (!onScene() || !ABOUT.test(String(text || ""))) return "";
    if (B.obs.connected()) { RD.want = true; clearTimeout(RD.wantT); RD.wantT = setTimeout(() => { RD.want = false; }, 60 * SEC); }
    const g = shown();
    if (!g.game || !g.at || Date.now() - g.at > 120 * SEC) return "[App: Words on Stream is on stream. You can't make out a level being played right now. Only mention this if it fits what he said.]";
    return `[App: Words on Stream is on stream: level ${g.level || "?"}, ${g.found.length} word${g.found.length === 1 ? "" : "s"} found so far${g.slots.length ? ", " + g.slots.length + " still to find" : ""}.`
      + (S.play && P.thisLevel ? ` You've guessed ${P.thisLevel} this level (${P.log.filter((l) => !l.kind).slice(-3).map((l) => l.word).join(", ")}).` : "")
      + " Don't name any words that haven't been found. Only mention this if it fits what he said.]";
  });

  // ---------- quick words (his own) ----------
  H.instant?.push(async (text) => {
    const t = String(text || "").toLowerCase().replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?/, "").replace(/[.!?\s]+$/, "").trim();
    if (/^(?:stop|quit|don'?t) play(?:ing)? (?:words on stream|wos|the word game)$/.test(t)) { setPlay(false); return { reply: "", status: "Rosin stopped playing Words on Stream." }; }
    if (/^(?:play|start playing) (?:words on stream|wos|the word game)(?: in chat)?$/.test(t)) {
      setPlay(true);
      const why = canPlay();
      return { reply: "", status: why && !/Reading|Waiting/.test(why) ? why : "Rosin plays Words on Stream along with chat." };
    }
    return null;
  });
  H.instantTest?.push((text) => /\b(?:play(?:ing)?|stop|quit) (?:playing )?(?:words on stream|wos|the word game)\b/i.test(String(text || "")));

  // ---------- ⋯ → Watch → Words ----------
  const controls = document.getElementById("controls");
  const panel = el("div", "tray"); panel.id = "wos"; panel.hidden = true; panel.setAttribute("aria-label", "Words on Stream");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Words"); openBtn.type = "button"; openBtn.id = "btn-wos";
  openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "wos");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
    if (open) for (const n of controls.querySelectorAll(".tray")) {   // one tray at a time keeps a phone screen usable
      if (n === panel || n.id === "more" || n.hidden) continue;
      n.hidden = true; document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
    }
    if (open && !B.obs.connected()) B.obs.refresh().catch(() => {});
    draw(); H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[aria-controls]");
    if (b && b !== openBtn && !panel.hidden && !["more", "wos"].includes(b.getAttribute("aria-controls"))) openPanel(false);
  }, true);

  const head = el("p", "wo-h", "Rosin plays Words on Stream in Twitch chat like a viewer, only while the live OBS scene's name says words or WOS.");
  const nowP = el("p", "wo-now"); nowP.setAttribute("aria-live", "polite");
  const tiles = el("div", "wo-tiles"); tiles.setAttribute("aria-label", "The letters Rosin sees");
  const [playBox, playChk] = H.check("Play along in chat");
  const paceSel = el("select"); for (const p of PACES) paceSel.append(new Option(p < 60 ? `About every ${p} seconds` : `About every ${p / 60} minute${p === 60 ? "" : "s"}`, String(p)));
  paceSel.value = String(S.pace);
  const mostSel = el("select"); for (const m of MOSTS) mostSel.append(new Option(`${m} guess${m === 1 ? "" : "es"} per level at most`, String(m)));
  mostSel.value = String(S.most);
  const [longBox, longChk] = H.check("Leave the longest words for chat");
  const srcSel = el("select");
  const fairP = el("p", "wo-dim", "Onrizon's terms don't mention bots, but their FAQ says the game should be won by effort, not word lists. So Rosin plays like one more viewer and leaves most words for chat.");
  const logH = el("p", "wo-h", "Rosin's guesses"), logList = el("div", "wo-log");
  const closeBtn = el("button", "", "Close"); closeBtn.type = "button";
  panel.append(head, nowP, tiles, playBox, H.field("How often", paceSel), H.field("How many", mostSel), longBox, H.field("The game in OBS", srcSel), fairP, logH, logList, closeBtn);
  playChk.checked = S.play; longChk.checked = S.long;
  function setPlay(on) { S.play = !!on; store.set("wos.play", S.play); playChk.checked = S.play; P.nextGap = 0; draw(); }
  playChk.addEventListener("change", () => setPlay(playChk.checked));
  paceSel.addEventListener("change", () => { S.pace = Number(paceSel.value) || 40; store.set("wos.pace", S.pace); });
  mostSel.addEventListener("change", () => { S.most = Number(mostSel.value) || 3; store.set("wos.most", S.most); drawState(); });
  longChk.addEventListener("change", () => { S.long = longChk.checked; store.set("wos.long", S.long); });
  srcSel.addEventListener("change", () => { S.source = srcSel.value; store.set("wos.source", S.source); G.at = 0; RD.lastFull = 0; drawState(); });
  closeBtn.addEventListener("click", () => { openPanel(false); openBtn.focus(); });
  window.addEventListener("rosin-synced", (e) => {   // changed on another of Sheamus's devices
    const { k, v } = e.detail || {};
    if (k === "wos.play") S.play = !!v;
    else if (k === "wos.pace" && PACES.includes(v)) S.pace = v;
    else if (k === "wos.most" && MOSTS.includes(v)) S.most = v;
    else if (k === "wos.long") S.long = v !== false;
    else return;
    playChk.checked = S.play; paceSel.value = String(S.pace); mostSel.value = String(S.most); longChk.checked = S.long;
    drawState();
  });

  function stateLine() {
    const why = canPlay(), g = shown();
    if (!why) return `Playing along: ${P.thisLevel} of ${S.most} guess${S.most === 1 ? "" : "es"} this level.`;
    if (why === "Play along is off.") {
      if (onScene() && g.game && g.letters) return "Play along is off. Rosin can see the game.";
      if (sceneNow() === null) return "Play along is off. Connect OBS under ⋯ → Stream → OBS so Rosin can see the game.";
      if (!onScene()) return `Play along is off. OBS is on ${sceneNow() || "a scene with no name"}.`;
      return "Play along is off.";
    }
    return why;
  }
  function drawState() {
    if (panel.hidden) return;
    const g = shown();
    nowP.textContent = (G.err && B.obs.connected() ? G.err + " " : "") + stateLine() + (P.err ? " " + P.err : "");
    const show = onScene() && g.game && g.letters && Date.now() - g.at < 120 * SEC;
    tiles.hidden = !show;
    if (show) tiles.replaceChildren(...[...g.letters].map((c) => el("span", "wo-tile", c)),
      el("span", "wo-dim", ` · ${g.found.length} found${g.level ? " · level " + g.level : ""}`));
    const mine = P.log.slice().reverse();
    logH.hidden = logList.hidden = !mine.length;
    logList.replaceChildren(...mine.map((l) => el("p", l.kind ? "wo-dim" : l.ok ? "wo-ok" : "", `${clock(l.at)}  ${l.kind ? l.text : l.word + (l.ok ? " (found)" : "")}`)));
  }
  function draw() {
    if (panel.hidden) return;
    const list = B.obs.view().browsers || [], auto = gameSource();
    const want = [""].concat(list.map((b) => b.name));
    if (srcSel.options.length !== want.length || [...srcSel.options].some((o, i) => o.value !== want[i])) {
      srcSel.replaceChildren(new Option(auto && !S.source ? `Find it myself (${auto})` : "Find it myself", ""), ...list.map((b) => new Option(b.name + (b.host ? " · " + b.host : ""), b.name)));
    }
    srcSel.value = list.some((b) => b.name === S.source) ? S.source : "";
    srcSel.closest(".field").hidden = !list.length;
    drawState(); H.fit();
  }
  B.wos = { state: () => ({ shown: shown(), canPlay: canPlay(), source: gameSource(), scene: sceneNow(), onScene: onScene(), log: P.log.slice(), thisLevel: P.thisLevel, tried: [...P.tried] }),
    _parse: parseRead, _fits: fits, _candidates: (g, tried = new Set()) => candidates(g, tried), _load: loadWords, draw, setPlay, _read: readTick };
})();
