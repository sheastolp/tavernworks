/* rosin-chatpick.js: how Rosin decides which Twitch chat lines are worth answering, and what it remembers of a
 * conversation with a viewer. No model call: plain rules, so picking costs nothing and the laptop's cached
 * conversation stays warm for the answer itself. Loaded before rosin-web.js, which feeds it every chat line.
 *
 * Worth answering: lines that name Rosin or reply to it, a viewer who is already talking with Rosin, questions,
 * greetings, and real sentences. Not worth it: "lol", "gg", emote-only reactions, and lines aimed at someone else.
 * A conversation: once Rosin answers a viewer, it keeps the last few lines of that exchange (theirs and its own) for
 * a few minutes, lets their follow-ups past the per-viewer wait, and sends the recent lines with the next answer as
 * context. A viewer who sends a few lines in a row gets one answer to all of them.
 *
 * Answer everyone (mode "all", the default): nothing but bots, commands and spam is skipped. batch() hands a busy
 * chat over a few viewers at a time, longest-waiting first, so every viewer gets an answer and nobody is dropped.
 *
 * Game answers: lines that are only game moves (sudoku "B7 4" or "A1A3?67", chess "Nf3", a grid cell "B7") or votes
 * (a lone number, A to D, or a Twitch-plays input, once two viewers answer that way) aren't read out one by one. They're
 * tallied, and every half a minute or so Rosin gets one short summary to cheer (how many played, who played most).
 * Dice rolls are GuildScribe's: Rosin leaves them alone (isDice).
 */
(function (root) {
  "use strict";
  const MIN_SCORE = 8;             // "pick" mode answers nothing below this
  const CONVO_MS = 4 * 60000;      // a conversation lasts this long after Rosin's last answer to that viewer
  const CONVO_TURNS = 6;           // lines kept per conversation (theirs and Rosin's)
  const CONVO_MAX = 6;             // after this many answers in a row, a viewer needs to name Rosin again to jump the queue
  const LOG_MAX = 40, LOG_MS = 3 * 60000;
  const BURST_MS = 2500;           // wait this long after a viewer's newest line, in case they're still typing

  // "Rosin" said to Rosin (@rosin, !rosin, "hey rosin", "rosin, ..." or "... rosin?") versus the word somewhere in a line.
  const DIRECT = /(^|\s)[@!]rosin\b|^(?:(?:hey|hi|yo|oi|ok|okay|so|and|well|hello|thanks|thank you|ty)\s+)?rosin\b(?:[\s,!?.:]|$)|\brosin\s*[?!]+\s*$/i;
  const ANY = /\brosin\b/i;
  const REACT = new Set(("lol lul lmao lmfao rofl kek kekw omegalul lulw gg ggs ggwp w l ok okay k kk true real same this yes yeah ya yep yup no nah nope " +
    "nice cool wow omg oof bruh f o7 pog poggers pogchamp haha hahaha hehe xd xdd ty thx thanks lmaoo based facts mood rip yikes damn dang sheesh " +
    "hype hypers clap ez gz wp wtf wth huh what ayy ayo sus noice yay woo woot").split(" "));
  const QUESTION = /\?\s*$|^(?:what|what's|whats|how|how's|why|who|who's|when|where|which|can|could|would|will|do|does|did|is|are|should|have|has|any|anyone)\b/i;
  const GREET = /^(?:hi|hey|hello|heya|hiya|yo|sup|howdy|greetings|hola|evening|morning|good (?:morning|evening|afternoon|day))\b/i;
  const BYE = /^(?:bye|byee+|gn|good ?night|night all|cya|see (?:ya|you)|later|peace|i'?m out|heading out|gotta go)\b/i;

  const words = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, " ").split(/\s+/).filter(Boolean);
  const reactWord = (x) => REACT.has(x) || REACT.has(x.replace(/(.)\1+$/, "$1")) || REACT.has(x.replace(/(.)\1+/g, "$1")) || /^(?:ha|ah){2,}h?$|^(?:he){2,}h?$/.test(x);
  const isReaction = (t) => { const w = words(t); return !w.length || (w.length <= 3 && w.every(reactWord)); };
  // "@name ..." at the start, or a Twitch reply to someone else: this line is for them, not for Rosin.
  function aimedAt(line) {
    const at = /^@([\w]{2,25})\b/.exec(String(line.text || "").trim());
    if (at) return at[1].toLowerCase();
    return line.replyTo || "";
  }

  // ---------- game answers ----------
  // Sudoku moves and pencil notes, as the stream's sudoku takes them (spaces, "=", ":" or "-" allowed, a few a line).
  const MOVE_RX = /^(?:[a-i][1-9])+(?:[=:\-]?[1-9]|\?-?[1-9x]*)(?:[,;]?(?:[a-i][1-9])+(?:[=:\-]?[1-9]|\?-?[1-9x]*))*[,;.!]?$/;
  const ONE_MOVE = /([a-i])([1-9])[=:\-]?([1-9])(?![0-9])/g;
  // Other board moves: chess ("e4", "Nf3", "exd5", "O-O", "e2e4") and a lone grid cell ("B7", "J10", as in battleship).
  const CHESS_RX = /^(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?|[a-h][1-8][a-h][1-8][qrbn]?|O-O(?:-O)?|0-0(?:-0)?)[+#]?[!?]{0,2}$/;
  const CELL_RX = /^[a-j](?:10|[1-9])[.!]?$/i;
  // Votes: a lone number, a letter A to D, or a Twitch-plays input ("up", "left 3", "a b start"). These count only once a
  // second viewer is answering the same way, since one "4" or "a" on its own may just be chat.
  const VOTE_RX = /^(?:#?\d{1,4}|[a-d])[.!]?$/i;
  const PLAYS_RX = /^(?:(?:up|down|left|right|start|select|a|b|x|y)(?:\s?\d{1,2})?[\s,+]*){1,8}$/i;
  // Dice belong to GuildScribe, which answers them: "2d6", "d20+3", "roll a d20", "rolled a 17", "nat 20", "!roll".
  const DICE_RX = /(?:^|[^a-z0-9])\d{0,3}d(?:4|6|8|10|12|20|100|%)(?:\s*[+\-]\s*\d+)?(?![a-z0-9])|^[!\/]?roll\b(?=\s*(?:$|a\b|an\b|for\b|\d|d\d))|\brolled\s+(?:an?\s+)?(?:\d|nat\b|a\s+nat\b)|\bnat(?:ural)?\s*(?:20|1)\b|\bcrit(?:ical)?\s+(?:hit|fail|success)\b/i;
  const isDice = (text) => DICE_RX.test(String(text || ""));
  const GAME_WAIT = 25000, GAME_QUIET = 5000, GAME_MAX_WAIT = 60000, VOTE_MS = 30000, GAME_ON_MS = 2 * 60000;
  function gameKind(text) {
    const raw = String(text || "").trim().replace(/^!(?=\w)/, "");
    if (!raw || raw.length > 120) return null;
    const t = raw.toLowerCase().replace(/\s+/g, "");
    if (MOVE_RX.test(t)) {
      const moves = [...t.matchAll(ONE_MOVE)].map((m) => ({ cell: m[1].toUpperCase() + m[2], n: +m[3] }));
      return { kind: "sudoku", moves, notes: /\?/.test(t) };
    }
    if (CHESS_RX.test(raw) || CELL_RX.test(raw)) return { kind: "move", move: raw.replace(/[.!]$/, "") };
    if (raw.length <= 6 && VOTE_RX.test(raw)) return { kind: "vote", answer: raw.replace(/[#.!]/g, "").toUpperCase() };
    if (raw.length <= 40 && PLAYS_RX.test(raw)) return { kind: "vote", answer: raw.toLowerCase().replace(/[\s,+]+/g, " ").trim() };
    return null;
  }

  // ---------- nicknames ----------
  // The name Rosin calls a viewer. It only gets shorter where the handle itself shows where to cut: tags and filler
  // words come off ("TTV_", "_TV", "Plays", "Its", "the_real_"), and so do numbers and decorations ("Mike_420" → "Mike",
  // "xXDarkSlayerXx" → "Dark Slayer"). A name joined by "the" or "of" keeps its first part ("Sam_the_Brave" → "Sam").
  // Nothing is ever cut inside a word or made up: a run-together handle ("christopherplays"), one with numbers inside a
  // word ("k1ng_Arthur") or one that's already short is said in full, as written.
  const TAG = new Set("ttv tv yt twitch official live irl hd vods clips".split(" "));
  const LEAD = new Set("its im iam i real not just official me".split(" "));
  const TRAIL = new Set("ttv tv yt twitch official live irl hd vods clips plays play playz gaming games gamer gamerz gamez streams stream streamer streaming ii iii iv jr sr".split(" "));
  const JOIN = new Set("the of da de del von van".split(" "));
  // Split a handle at the places it shows: _ - . and spaces, lower-to-upper case changes, and numbers at a word's edge.
  // A word with a number inside it ("k1ng") or one or two stray letters after a number ("summit1g") isn't clear.
  function nameParts(name) {
    let n = String(name || "").trim();
    n = n.replace(/^(?:[xX]{2,}|[xX](?=[A-Z_\-.]))|(?:[xX]{2,}|(?<=[a-z_\-.])[xX])$/g, "");   // xX…Xx decorations
    const chunks = n.split(/[_\-.\s]+/).filter(Boolean);
    const parts = [];
    let unclear = false;
    for (const c of chunks) {
      if (/[A-Za-z][0-9]+[A-Za-z]/.test(c)) { unclear = true; parts.push(c); continue; }
      const m = c.match(/^([0-9]*)([A-Za-z]*)([0-9]*)([A-Za-z]*)$/);
      if (!m) { unclear = true; parts.push(c); continue; }
      if (m[4]) { unclear = true; parts.push(c); continue; }   // "summit1g": the "g" belongs to something
      const letters = m[2];
      if (!letters) continue;                                    // a bare number
      parts.push(...letters.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(" ").filter(Boolean));
    }
    return { parts, unclear };
  }
  const cap = (w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w);
  function nickname(display, login = "") {
    const base = String(display || login || "").trim();
    if (!base) return "";
    // Letters outside plain English (accents, other scripts) and anything already short: as written.
    if (/[^\x00-\x7F]/.test(base) || base.replace(/[^A-Za-z]/g, "").length <= 4 && !/[0-9_]/.test(base)) return base;
    let { parts: ws, unclear } = nameParts(base);
    if (unclear || !ws.length) return base;
    // Run together but tagged: "ttvdragon", "dragonttv". Only "ttv" comes off joined words: it never starts or ends a real one.
    if (ws.length === 1) { const one = ws[0].replace(/^ttv(?=[a-z]{3})|(?<=[a-z]{3})ttv$/i, ""); if (one !== ws[0]) ws = [one]; }
    const lc = (w) => w.toLowerCase();
    // "The" only comes off before another tag ("the_real_jenny"); "the_dude" stays "The Dude".
    while (ws.length > 1 && (LEAD.has(lc(ws[0])) || TAG.has(lc(ws[0])) || (lc(ws[0]) === "the" && LEAD.has(lc(ws[1]))))) ws.shift();
    while (ws.length > 1 && TRAIL.has(lc(ws[ws.length - 1]))) ws.pop();
    // What's left has to start and end with a real part of the name, not a tag ("TwitchPlaysPokemon", "ThePlays").
    if (TRAIL.has(lc(ws[0])) || LEAD.has(lc(ws[0])) || (JOIN.has(lc(ws[0])) && lc(ws[0]) !== "the") || JOIN.has(lc(ws[ws.length - 1]))) return base;
    const j = ws.findIndex((w, i) => i > 0 && i < ws.length - 1 && JOIN.has(lc(w)));
    if (j > 0 && ws.slice(0, j).join("").length >= 2) ws = ws.slice(0, j);
    // One or two lone letters left over ("Mike_x", "A_Bob") don't read as a name.
    if (!ws.length || ws.some((w) => w.length === 1 && ws.length > 1)) return base;
    const out = ws.map(cap).join(" ");
    if (out.replace(/[^A-Za-z]/g, "").length < 2 || !/[aeiouy]/i.test(out)) return base;
    // Nothing came off but the spacing: say the handle as written.
    if (out.replace(/\s+/g, "").toLowerCase() === base.replace(/[^A-Za-z]/g, "").toLowerCase() && !/[0-9_\-.]/.test(base) && ws.length === 1) return base;
    return out;
  }

  function create(opts = {}) {
    const rosinLogins = opts.rosinLogins || new Set();   // the account Rosin posts as, if any
    const now = opts.now || (() => Date.now());
    const convos = new Map();   // login → { user, turns: [{ who, text, at }], until, answers }
    const log = [];             // recent chat lines that weren't spam: { login, user, text, at, replyTo }

    const inConvo = (login, t = now()) => { const c = convos.get(login); return c && c.until > t ? c : null; };
    function prune(t = now()) {
      for (const [k, c] of convos) if (c.until <= t) convos.delete(k);
      while (log.length && (log.length > LOG_MAX || t - log[0].at > LOG_MS)) log.shift();
    }

    // Every chat line that got past the spam filter comes through here first.
    function heard(line) {
      const t = line.at || now();
      log.push({ login: line.login, user: line.user, text: String(line.text || "").slice(0, 200), at: t, replyTo: line.replyTo || "" });
      prune(t);
      const c = inConvo(line.login, t);
      if (c) remember(c, line.user, line.text, t);
    }
    function remember(c, who, text, at) { c.turns.push({ who, text: String(text || "").slice(0, 200), at }); if (c.turns.length > CONVO_TURNS) c.turns.splice(0, c.turns.length - CONVO_TURNS); }

    // How much a line is worth answering, and why (shown in ⋯ → Twitch). skip: never answer it.
    function score(line, mode = "pick") {
      const t = line.at || now(), text = String(line.text || "").trim(), w = words(text), badges = line.badges || [];
      const reasons = [];
      let s = 0;
      const direct = DIRECT.test(text), named = direct || ANY.test(text);
      const toRosin = !!line.replyTo && rosinLogins.has(line.replyTo);
      const target = aimedAt(line), elsewhere = !!target && target !== "rosin" && !rosinLogins.has(target);
      const c = inConvo(line.login, t);
      if (direct || toRosin) { s += 100; reasons.push(toRosin ? "replied to Rosin" : "talking to Rosin"); }
      else if (named) { s += 40; reasons.push("mentions Rosin"); }
      if (c && !elsewhere) {
        if (c.answers < CONVO_MAX || direct || toRosin) { s += 70; reasons.push("still talking with Rosin"); }
        else { s += 10; reasons.push("has had a long turn"); }
      }
      if (elsewhere && !direct && !toRosin) { s -= 80; reasons.push("talking to someone else"); }
      const reaction = isReaction(text);
      if (reaction && !named && !toRosin && !c) { s -= 60; reasons.push("just a reaction"); }
      if (QUESTION.test(text)) { s += 25; reasons.push("a question"); }
      if (GREET.test(text)) { s += line.firstMsg ? 22 : 12; reasons.push(line.firstMsg ? "first hello" : "a hello"); }
      else if (BYE.test(text) && c) { s += 10; reasons.push("saying bye"); }
      else if (w.length < 3 && !reaction && !named && !toRosin && !c) s -= 15;
      else if (w.length >= 4 && w.length <= 40) s += 10;
      if (badges.includes("broadcaster")) { s += 50; reasons.push("Sheamus"); }
      if (line.bits && line.bits !== "0") { s += 30; reasons.push("cheered"); }
      if (badges.includes("moderator")) s += 20;
      if (badges.includes("vip")) s += 15;
      if (badges.includes("subscriber") || badges.includes("founder")) s += 10;
      if (line.firstMsg) s += 8;
      const fresh = !!(direct || toRosin || c);
      let skip = false;
      if (mode === "mention" && !named && !toRosin && !c) skip = true;           // only lines for Rosin, or a conversation it's in
      if (mode === "pick" && s < MIN_SCORE) skip = true;
      if (mode === "every" && s < -30) skip = true;                              // still never "lol" or someone else's thread
      if (mode === "all") skip = false;                                          // every viewer gets an answer
      return { score: s, reasons, skip, convo: !!c, direct: direct || toRosin, fresh };
    }

    // The line to answer now from what's waiting, or null. pending: [{ login, user, text, score, t, convo, direct }].
    // lastUser: login → time Rosin last answered them; cooldown: the usual wait per viewer, which a conversation skips.
    function choose(pending, { lastUser, cooldown = 90000, t = now() } = {}) {
      prune(t);
      const ok = pending.filter((p) => !p.skip && (p.convo || p.direct || t - (lastUser?.get(p.login) || 0) >= cooldown));
      if (!ok.length) return null;
      // Fresher lines win ties, and a line loses a little for each few seconds it waits.
      const val = (p) => p.score - Math.floor((t - p.t) / 3000);
      const best = ok.reduce((a, b) => (val(b) > val(a) || (val(b) === val(a) && b.t > a.t) ? b : a));
      // Still typing? Wait a moment so a viewer's two or three quick lines get one answer.
      const newest = Math.max(...pending.filter((p) => p.login === best.login).map((p) => p.t));
      if (t - newest < BURST_MS && t - best.t < 12000) return { wait: true };
      return best;
    }

    // "Answer everyone": every viewer waiting gets answered, the longest-waiting first, up to max viewers in one reply
    // when chat is busy (the rest go in the next one). Returns [{ line, earlier, drop }] (one per viewer), { wait }, or null.
    function batch(pending, { max = 6, t = now() } = {}) {
      prune(t);
      if (!pending.length) return null;
      const by = new Map();
      for (const p of pending) { if (!by.has(p.login)) by.set(p.login, []); by.get(p.login).push(p); }
      const people = [...by.values()].map((list) => list.sort((a, b) => a.t - b.t))
        .sort((a, b) => a[0].t - b[0].t).slice(0, Math.max(1, max));
      // Still typing? Wait a moment so a quick burst is answered as one, unless someone has waited a while already.
      const newest = Math.max(...people.map((l) => l[l.length - 1].t)), oldest = Math.min(...people.map((l) => l[0].t));
      if (t - newest < BURST_MS && t - oldest < 12000) return { wait: true };
      return people.map((list) => ({ line: list[list.length - 1], earlier: list.slice(0, -1), drop: list }));
    }

    // Everything else this viewer said that's still waiting goes with the answer, oldest first, and leaves the queue.
    function gather(pending, best) {
      const theirs = pending.filter((p) => p.login === best.login && p !== best).sort((a, b) => a.t - b.t);
      const lines = [...theirs, best].sort((a, b) => a.t - b.t);
      const main = lines[lines.length - 1];
      return { line: main, earlier: lines.slice(0, -1), drop: lines };
    }

    // A short note of recent chat for the model, sent only with this one answer (never shown or spoken).
    // seen: whether Rosin's last answer to this viewer is still in what the model can see (so it isn't repeated).
    function context(line, earlier = [], { seen = false, t = now() } = {}) {
      prune(t);
      const name = line.user, login = line.login, low = String(name || "").toLowerCase();
      const parts = [];
      const c = convos.get(login);
      if (c && !seen) {
        const fresh = (x) => x.who !== "Rosin" && x.at >= Math.max((line.t || t) - 20000, c.lastAnswerAt || 0);
        const turns = c.turns.filter((x) => !fresh(x) && !earlier.some((e) => e.text === x.text) && x.text !== line.text).slice(-4);
        if (turns.length) parts.push("Earlier with " + name + ": " + turns.map((x) => (x.who === "Rosin" ? "you said" : x.who + " said") + " “" + clip(x.text, 140) + "”").join("; "));
      }
      // What this viewer said in the last few seconds (a burst, even lines too small to answer on their own).
      const since0 = Math.max((line.t || t) - 20000, c?.lastAnswerAt || 0);
      const said = earlier.map((e) => ({ text: e.text, t: e.t }));
      for (const x of log) if (x.login === login && x.at >= since0 && x.at < (line.t || t) && x.text !== line.text && !said.some((e) => e.text === x.text)) said.push({ text: x.text, t: x.at });
      said.sort((a, b) => a.t - b.t);
      if (said.length) parts.push(name + " also just said: " + said.slice(-4).map((e) => "“" + clip(e.text, 140) + "”").join(", "));
      // The line this one replies to, and other viewers talking with or about this viewer in the last two minutes.
      const since = Math.max(t - 120000, c?.lastAnswerAt || 0);
      const near = log.filter((x) => x.at >= since && x.login !== login && x.at <= line.t &&
        (x.replyTo === login || new RegExp("(^|\\W)@?" + esc(low) + "\\b", "i").test(x.text) || line.replyTo === x.login)).slice(-3);
      if (line.replyBody) parts.push(name + " is replying to " + (line.replyUser || "someone") + ": “" + clip(line.replyBody, 140) + "”");
      else if (near.length) parts.push("Others in chat: " + near.map((x) => x.user + ": “" + clip(x.text, 120) + "”").join("; "));
      return parts.length ? "(Chat context, for you only: " + parts.join(". ") + ".)" : "";
    }

    // Rosin answered this viewer: start or carry on the conversation.
    function answered(line, answer, earlier = [], t = now()) {
      if (!line?.login) return;
      let c = convos.get(line.login);
      if (!c || c.until <= t) { c = { user: line.user, turns: [], until: 0, answers: 0, lastAnswerAt: 0 }; convos.set(line.login, c); }
      for (const e of earlier) if (!c.turns.some((x) => x.at === e.t && x.text === e.text)) remember(c, line.user, e.text, e.t);
      if (!c.turns.some((x) => x.text === line.text && x.who === line.user)) remember(c, line.user, line.text, line.t || t);
      remember(c, "Rosin", String(answer || "").replace(/\[[a-z]+\]\s*/gi, "").trim(), t);
      c.until = t + CONVO_MS; c.answers++; c.lastAnswerAt = t; c.user = line.user;
      if (convos.size > 20) convos.delete(convos.keys().next().value);
    }

    // Who Rosin is talking with right now, newest first (for ⋯ → Twitch).
    function talking(t = now()) { prune(t); return [...convos.values()].filter((c) => c.until > t).sort((a, b) => b.lastAnswerAt - a.lastAnswerAt).map((c) => c.user); }
    function reset() { convos.clear(); log.length = 0; game.lines.length = 0; game.votes.length = 0; game.voteOn = 0; }
    // A viewer who asked to be left alone: their conversation, their lines in recent chat and their game answers go.
    function forget(login) {
      login = String(login || "").toLowerCase(); if (!login) return;
      convos.delete(login);
      for (const arr of [log, game.lines, game.votes]) for (let i = arr.length - 1; i >= 0; i--) if (arr[i].login === login) arr.splice(i, 1);
    }

    // ---------- game answers: tally them, then one summary ----------
    const game = { lines: [], votes: [], voteOn: 0 };
    // A chat line that's a game answer: kept for the summary, and it isn't answered by itself. Returns null for normal
    // chat, or { pulled } with the ids of earlier votes (still waiting to be answered) that now count as game too.
    function gameLine(line, t = now()) {
      const g = gameKind(line?.text);
      if (!g || !line?.login) return null;
      const keep = (x) => { game.lines.push(x); if (game.lines.length > 300) game.lines.shift(); };
      if (g.kind !== "vote") { keep({ login: line.login, user: line.user, t, ...g, notes: g.kind === "sudoku" && g.notes && !g.moves.length }); return { pulled: [] }; }
      game.votes = game.votes.filter((x) => t - x.t < VOTE_MS);
      const entry = { login: line.login, user: line.user, t, kind: "vote", answer: g.answer, id: line.id };
      const others = game.votes.filter((x) => x.login !== line.login);
      game.votes.push(entry);
      if (t >= game.voteOn && !others.length) return null;
      game.voteOn = t + GAME_ON_MS;
      const pulled = [];
      for (const x of game.votes) if (!game.lines.includes(x)) { keep(x); if (x !== entry && x.id) pulled.push(x.id); }
      return { pulled };
    }
    // Ready to sum up: the first answer has waited a while and chat has paused (or it's waited long enough anyway).
    function gameSummary(t = now()) {
      while (game.lines.length && t - game.lines[0].t > 3 * GAME_MAX_WAIT) game.lines.shift();   // too old to cheer about
      if (!game.lines.length) return null;
      const first = game.lines[0].t, last = game.lines[game.lines.length - 1].t;
      if (!((t - first >= GAME_WAIT && t - last >= GAME_QUIET) || t - first >= GAME_MAX_WAIT)) return { wait: true };
      const lines = game.lines.splice(0);
      const people = new Map();
      for (const l of lines) {
        const p = people.get(l.login) || { user: l.user, moves: 0, notes: 0, board: 0, votes: [] }; people.set(l.login, p); p.user = l.user;
        if (l.kind === "sudoku") { p.moves += l.moves.length; if (l.notes) p.notes++; } else if (l.kind === "move") p.board++; else p.votes.push(l.answer);
      }
      const list = [...people.values()];
      const s = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
      const names = (ps, n) => ps.slice(0, 5).map((p) => `${p.user} ${n(p)}`).join(", ") + (ps.length > 5 ? `, and ${ps.length - 5} more` : "");
      const parts = [];
      const sud = list.filter((p) => p.moves || p.notes).sort((a, b) => b.moves - a.moves);
      if (sud.length) {
        const moves = sud.reduce((a, p) => a + p.moves, 0), notes = sud.reduce((a, p) => a + p.notes, 0);
        const movers = sud.filter((p) => p.moves);
        parts.push(`${s(sud.length, "viewer")} played ${s(moves, "sudoku move")}${notes ? ` and ${s(notes, "pencil note")}` : ""}`
          + (movers.length ? `: ${names(movers, (p) => p.moves)}` : ""));
        const cells = new Map();
        for (const l of lines) if (l.kind === "sudoku") for (const m of l.moves) { const c = cells.get(m.cell) || new Map(); c.set(l.user, m.n); cells.set(m.cell, c); }
        const busy = [...cells].filter(([, c]) => c.size >= 2).sort((a, b) => b[1].size - a[1].size)[0];
        if (busy) { const nums = new Set(busy[1].values()); parts.push(`${busy[1].size} went for ${busy[0]}${nums.size > 1 ? " with different numbers" : ` and all said ${[...nums][0]}`}`); }
      }
      const brd = list.filter((p) => p.board).sort((a, b) => b.board - a.board);
      if (brd.length) parts.push(`${s(brd.length, "viewer")} called ${s(brd.reduce((a, p) => a + p.board, 0), "move")}: ${names(brd, (p) => p.board)}`);
      const votes = list.flatMap((p) => p.votes);
      if (votes.length) {
        const count = new Map(); for (const v of votes) count.set(v, (count.get(v) || 0) + 1);
        const top = [...count].sort((a, b) => b[1] - a[1]);
        const voters = list.filter((p) => p.votes.length).length;
        parts.push(`${s(voters, "viewer")} answered ${s(votes.length, "time")}`
          + (top[0][1] >= 2 ? `, most often “${top[0][0]}” (${top[0][1]} times)` : `: ${top.slice(0, 5).map(([v]) => `“${v}”`).join(", ")}`));
      }
      return { text: parts.join("; ") + ".", users: list.map((p) => p.user), players: [...people].map(([login, p]) => ({ login, user: p.user })), lines: lines.length, t };
    }
    const gameWaiting = () => game.lines.length;

    return { heard, score, choose, batch, gather, context, answered, talking, reset, forget, inConvo, gameLine, gameSummary, gameWaiting };
  }

  const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const api = { create, isReaction, gameKind, isDice, nickname, MIN_SCORE, CONVO_MS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RosinChatPick = api;
})(typeof window !== "undefined" ? window : globalThis);
