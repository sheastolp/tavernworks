/* rosin-marbles.js: Rosin joins Marbles on Stream races from its own Twitch chat account, like any viewer
 * (load after rosin-game.js).
 *
 * Marbles on Stream (Pixel by Pixel Studios, on Steam) isn't Sheamus's and nothing of it is opened, read or changed:
 * viewers join a race by typing !play in Twitch chat once the streamer opens one, and each racer's marble wears their
 * Twitch picture. So Rosin does the same from RosinHost: when a race opens, it types !play once and races as itself.
 *
 *   - Is Marbles up? The game he's playing says so (the Rosin Windows app sees it running, or the Twitch category, from
 *     rosin-game.js), the live OBS scene's name says marbles, or his Twitch category does (asked through Rosin's host
 *     link, at most every two minutes). Or he tells Rosin ("Rosin, join the race"), which counts for three hours.
 *   - Is a race open? Someone in chat (a viewer or Sheamus) types !play, or a chat bot says to type !play for a race.
 *     The first sign after a quiet spell (or a few minutes on) is a new race.
 *   - Then, a few seconds later like a viewer, the device that answers Twitch chat types !play once from Rosin's account
 *     (through the laptop's gate, which only lets that exact word through for this). One join per race.
 * Off with "Join Marbles races" in ⋯ → Stream → Races, or "Rosin, stop joining races". Rosin can't steer its marble
 * (no viewer can), and it never types !play in its own answers.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR || R.OBS || H.device() === "obs") return;
  const store = H.store, SEC = 1000, MIN = 60 * SEC, GATE = H.GATE, WORD = "!play";
  const RX = /marbles?/i;
  const NEW_RACE_GAP = 75 * SEC;   // no !play for this long, and the next one is a new race
  const RACE_MAX = 4 * MIN;        // or a race this old: whatever opens now is the next one
  const S = { on: store.get("marbles.on", true) !== false };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  // ---------- is Marbles on Stream up? ----------
  const M = { forceUntil: 0, cat: "", catAt: 0, gate: null, gateAt: 0 };
  const gameName = () => { try { const p = B.game?.state?.(); return p && p.on ? String(p.name || "") : ""; } catch { return ""; } };
  const sceneName = () => { try { const v = B.obs?.view?.(); return v && v.live ? String(v.scene || "") : ""; } catch { return ""; } };
  function why() {
    if (Date.now() < M.forceUntil) return "you said so";
    if (RX.test(gameName())) return gameName();
    if (RX.test(sceneName())) return "OBS scene " + sceneName();
    if (RX.test(M.cat) && Date.now() - M.catAt < 15 * MIN) return "Twitch category " + M.cat;
    return "";
  }
  const up = () => !!why();
  async function lookCategory() {
    if (Date.now() - M.catAt < 2 * MIN) return;
    const host = B.host;
    if (!host?.link?.().linked || !host.act) return;
    M.catAt = Date.now();
    try { const j = await host.act("channel", { do: "status", by: "rosin" }); M.cat = String(j.category || ""); } catch {}
  }
  // The laptop's gate has to know this game's join word (an older gate would post "play" without the !).
  async function gateReady() {
    if (M.gate !== null && Date.now() - M.gateAt < (M.gate ? 30 : 2) * MIN) return M.gate;
    M.gateAt = Date.now();
    try {
      const r = await fetch(GATE + "/health", H.gopts({ signal: H.timeout(10 * SEC), cache: "no-store" }));
      const j = await r.json().catch(() => ({}));
      M.gate = !!j.races;
    } catch { M.gate = M.gate || null; }
    return M.gate;
  }

  // ---------- the race ----------
  const P = { raceAt: 0, lastSign: 0, joined: false, joinedAt: 0, timer: 0, err: "", log: [], delay: () => (2 + Math.random() * 5) * SEC };
  const tw = () => H.twitchStatus();
  const poster = () => B.sync?.state?.().poster || { linked: false };
  const answersChat = () => !H.answerHere || H.answerHere();
  function canJoin() {
    if (!S.on) return "Joining races is off.";
    if (!tw().on) return "Turn on Twitch chat under ⋯ → Stream → Twitch first.";
    if (!poster().linked) return "Link Rosin's own chat account under ⋯ → Stream → Twitch first.";
    if (!answersChat()) return "Another of your devices answers Twitch chat, so Rosin joins from that one.";
    if (M.gate === false) return "The laptop's gate needs its update before Rosin can type !play (the two gate update commands).";
    if (!up()) return "Rosin joins once it knows Marbles on Stream is up: the Rosin Windows app sees it running, your Twitch category says Marbles, or the live OBS scene's name says marbles. Or tell Rosin to join the race.";
    return "";
  }
  const own = (login) => { const p = poster(); return !!(p.login && String(p.login).toLowerCase() === login) || H.extraBots?.has?.(login); };
  // Someone typed !play, or a bot said to: a race is open.
  function sign(src) {
    const now = Date.now();
    const fresh = !P.raceAt || now - P.lastSign > NEW_RACE_GAP || now - P.raceAt > RACE_MAX;
    P.lastSign = now;
    if (fresh) { P.raceAt = now; P.joined = false; P.err = ""; if (up()) { P.log.push({ at: now, kind: "race", text: "A race opened (" + src + ")" }); trim(); } }
    if (!up()) lookCategory().then(() => { if (up()) soon(); }).catch(() => {});
    soon();
    draw();
  }
  function soon(ms) {
    if (P.joined || P.timer || canJoin()) return;
    // Like a viewer: a few seconds after the race opens, not the same instant.
    P.timer = setTimeout(() => { P.timer = 0; join("race").catch(() => {}); }, ms ?? P.delay());
  }
  let posting = false;
  async function join(how) {
    if (posting || P.joined) return { ok: P.joined };
    if (how === "race" && canJoin()) return { ok: false, why: canJoin() };
    if (!tw().on || !poster().linked) return { ok: false, why: canJoin() || "Twitch isn't set up for Rosin's account." };
    if (!(await gateReady())) return { ok: false, why: M.gate === false ? "The laptop's gate needs its update before Rosin can type !play (the two gate update commands)." : "Couldn't reach the laptop." };
    posting = true;
    try {
      const r = await fetch(GATE + "/api/twitch/say", H.gopts({ method: "POST", headers: { "Content-Type": "application/json" }, signal: H.timeout(20 * SEC),
        body: JSON.stringify({ channel: tw().channel, text: WORD, join: "marbles" }) }));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { P.err = j.error || "Twitch didn't take it."; return { ok: false, why: P.err }; }
      const now = Date.now();
      if (!P.raceAt || now - P.raceAt > RACE_MAX) { P.raceAt = now; P.lastSign = now; }
      P.joined = true; P.joinedAt = now; P.err = "";
      P.log.push({ at: now, kind: "join", text: how === "asked" ? "Rosin joined (you asked)" : "Rosin joined the race" }); trim();
      return { ok: true };
    } catch { P.err = "Couldn't reach the laptop to type !play."; return { ok: false, why: P.err }; }
    finally { posting = false; draw(); }
  }
  const trim = () => { while (P.log.length > 10) P.log.shift(); };

  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind !== "chat" || !S.on) return;
    const login = String(d.login || "").toLowerCase(), text = String(d.text || "").trim();
    if (!login || own(login)) return;
    if (d.bot || /pokemon/i.test(login)) {
      // A bot (Streamer.bot, StreamElements…) announcing the race: "Marbles race open, type !play".
      if (/(^|\s)!play\b/i.test(text) && /\b(race|marbles?|join|enter)\b/i.test(text)) sign("a bot said so");
      return;
    }
    if (/^!play\b/i.test(text)) sign(d.user || login);
  });
  // Checks again now and then: the game coming up (or the gate updated) while a race is open.
  H.tick(5 * SEC, () => {
    if (S.on && P.raceAt && !P.joined && Date.now() - P.lastSign < 60 * SEC) { gateReady().catch(() => {}); soon(); }
    if (!panel.hidden) draw();
  });

  // ---------- what Rosin knows ----------
  H.extraPrompt.push(() => S.on && up()
    ? `Marbles on Stream is on stream. You race in it yourself: your own chat account types ${WORD} when a race opens, so you have a marble with your picture. Nobody steers their marble. Never write ${WORD} in your answers.`
    : "");
  H.extraContext.push((text) => {
    if (!/\b(marbles?|race|racing|raced|play)\b/i.test(String(text || "")) || !up()) return "";
    if (P.joined && Date.now() - P.joinedAt < 10 * MIN) return `[App: You joined the Marbles race that opened at ${clock(P.raceAt)}. Only mention it if it fits.]`;
    if (P.raceAt && Date.now() - P.raceAt < 10 * MIN) return "[App: A Marbles race opened but you're not in it" + (P.err ? ` (${P.err})` : "") + ". Only mention it if it fits.]";
    return "";
  });

  // ---------- quick words (his own) ----------
  const clean = (text) => String(text || "").toLowerCase().replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?/, "").replace(/[.!?\s]+$/, "").trim();
  const JOIN_NOW = /^(?:(?:go |you should |can you |could you )?(?:join|hop in(?:to)?|get in(?:to)?|enter|jump in(?:to)?)) (?:the |this |that |a )?(?:marbles? )?(?:race|marbles)(?: now| too| with us)?(?: please)?$/;
  const STOP = /^(?:stop|quit|don'?t (?:keep )?|no more) ?(?:joining|join) (?:the )?(?:marbles? )?(?:races|race)$|^(?:stop|quit) (?:the )?marbles?$/;
  const START = /^(?:join|start joining|keep joining) (?:the )?(?:marbles? )?races$|^join (?:every|each|all the) (?:marbles? )?races?$/;
  H.instant?.push(async (text) => {
    const t = clean(text);
    if (STOP.test(t)) { setOn(false); return { reply: "", status: "Rosin stopped joining Marbles races." }; }
    if (START.test(t)) {
      setOn(true); M.forceUntil = Date.now() + 3 * 60 * MIN;
      return { reply: "", status: "Rosin joins every Marbles race from its chat account." };
    }
    if (JOIN_NOW.test(t)) {
      if (!S.on) setOn(true);
      M.forceUntil = Date.now() + 3 * 60 * MIN;
      if (P.joined && Date.now() - P.joinedAt < 3 * MIN) return { reply: "[happy] I'm already in.", status: "Rosin is already in this race." };
      P.joined = false; clearTimeout(P.timer); P.timer = 0;
      const r = await join("asked");
      return r.ok ? { reply: "[happy] I'm in.", status: "Rosin typed !play from its chat account." } : { reply: "", status: r.why || "Rosin couldn't join.", bad: true };
    }
    return null;
  });
  H.instantTest?.push((text) => { const t = clean(text); return JOIN_NOW.test(t) || STOP.test(t) || START.test(t); });

  // ---------- ⋯ → Stream → Races ----------
  const controls = document.getElementById("controls");
  const panel = el("div", "tray"); panel.id = "marbles"; panel.hidden = true; panel.setAttribute("aria-label", "Marbles races");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Races"); openBtn.type = "button"; openBtn.id = "btn-marbles";
  openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "marbles");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
    if (open) for (const n of controls.querySelectorAll(".tray")) {   // one tray at a time keeps a phone screen usable
      if (n === panel || n.id === "more" || n.hidden) continue;
      n.hidden = true; document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
    }
    if (open) gateReady().then(draw).catch(() => {});
    draw(); H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[aria-controls]");
    if (b && b !== openBtn && !panel.hidden && !["more", "marbles"].includes(b.getAttribute("aria-controls"))) openPanel(false);
  }, true);

  const head = el("p", "mb-h", "Rosin joins Marbles on Stream races from its own chat account: it types !play once when a race opens, and its marble wears its Twitch picture.");
  const nowP = el("p", "mb-now"); nowP.setAttribute("aria-live", "polite");
  const [onBox, onChk] = H.check("Join Marbles races");
  const joinBtn = el("button", "mb-primary", "Join this race now"); joinBtn.type = "button";
  const tipP = el("p", "mb-dim", "A race counts as open when someone types !play in chat. Saying \"Rosin, join the race\" works too.");
  const logH = el("p", "mb-h", "Races"), logList = el("div", "mb-log");
  const closeBtn = el("button", "", "Close"); closeBtn.type = "button";
  panel.append(head, nowP, onBox, joinBtn, tipP, logH, logList, closeBtn);
  onChk.checked = S.on;
  function setOn(on) { S.on = !!on; store.set("marbles.on", S.on); onChk.checked = S.on; if (!S.on) { clearTimeout(P.timer); P.timer = 0; } draw(); }
  onChk.addEventListener("change", () => setOn(onChk.checked));
  joinBtn.addEventListener("click", async () => {
    joinBtn.disabled = true;
    M.forceUntil = Math.max(M.forceUntil, Date.now() + 3 * 60 * MIN);
    P.joined = false; clearTimeout(P.timer); P.timer = 0;
    const r = await join("asked");
    R.status(r.ok ? "Rosin typed !play from its chat account." : r.why || "Rosin couldn't join.", !r.ok);
    joinBtn.disabled = false; draw();
  });
  closeBtn.addEventListener("click", () => { openPanel(false); openBtn.focus(); });
  window.addEventListener("rosin-synced", (e) => {   // changed on another of Sheamus's devices
    const { k, v } = e.detail || {};
    if (k !== "marbles.on") return;
    S.on = v !== false; onChk.checked = S.on; draw();
  });

  function stateLine() {
    const w = canJoin();
    if (w) return w;
    const live = P.raceAt && Date.now() - P.lastSign < 90 * SEC;
    if (P.joined && live) return `Rosin is in the race that opened at ${clock(P.raceAt)}.`;
    if (posting || P.timer) return "A race is open. Rosin is joining…";
    return `Marbles on Stream is up (${why()}). Rosin joins the next race when someone types !play.`;
  }
  function draw() {
    if (panel.hidden) return;
    nowP.textContent = stateLine() + (P.err && !canJoin() ? " " + P.err : "");
    joinBtn.disabled = posting || !tw().on || !poster().linked;
    const items = P.log.slice().reverse();
    logH.hidden = logList.hidden = !items.length;
    logList.replaceChildren(...items.map((l) => el("p", l.kind === "join" ? "mb-ok" : "mb-dim", `${clock(l.at)}  ${l.text}`)));
    H.fit();
  }
  B.marbles = { state: () => ({ on: S.on, up: up(), why: why(), canJoin: canJoin(), raceAt: P.raceAt, joined: P.joined, joinedAt: P.joinedAt, err: P.err, log: P.log.slice(), gate: M.gate }),
    join, setOn, draw, _sign: sign, _delay: (f) => { P.delay = f; } };
})();
