/* rosin-solo.js: solo host. While Sheamus is muted or away, Rosin carries the stream on its own (load after
 * rosin-initiative.js and before rosin-ear.js).
 *
 * Rosin takes over:
 *   - when he taps "I'm stepping away" (⋯ → Host, on any of his devices), or says "Rosin, take over". That stays on
 *     until he taps "I'm back" (in ⋯ → Host, or the chip on the main screen) or says "Rosin, I'm back".
 *   - by itself (on by default), on the device that answers Twitch chat, when OBS says his mic is muted (only if Rosin is
 *     connected to OBS under ⋯ → Mind → Initiative), or when his mic has heard no voice for a few minutes (3 by default).
 *     It hands back by itself once his voice is heard again (or OBS unmutes), or he talks or types to Rosin.
 *     Rosin only measures how loud the mic is for this: nothing is recorded, written down or sent anywhere.
 * While it hosts alone: every message carries a short note that it's on its own (in the turn note, not the system prompt,
 * so the laptop's cache stays warm); it fills a quiet chat after about a minute; it answers the chat lines worth
 * answering whatever the Twitch mode, with at most 10 s between answers; quiet times don't silence it (hush still does).
 * It tells chat in a line when it takes over and welcomes him back, and when he's back a card shows what he missed.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || !H.solo || window.ROSIN_MIRROR) return;
  const store = H.store, SEC = 1000, MIN = 60 * SEC;
  const OBSVIEW = !!R.OBS || H.device() === "obs";
  const AFTERS = [1, 2, 3, 5, 10];
  const S = {
    auto: store.get("solo.auto", true),          // take over by itself when he's muted or quiet
    now: store.get("solo.now", false),           // he asked Rosin to take over (shared between his devices)
    after: AFTERS.includes(store.get("solo.after", 3)) ? store.get("solo.after", 3) : 3,   // minutes of quiet on the mic
    announce: store.get("solo.announce", true),  // a line to chat when Rosin takes over and when he's back
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const nameOf = (x) => String(x || "").replace(/[^\p{L}\p{N}_ ]/gu, "").trim().slice(0, 25);
  const clean = (x, n = 120) => String(x || "").replace(/[\r\n]+/g, " ").replace(/[\[\]{}<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
  const list = (a) => a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];

  // ---------- is Sheamus here? ----------
  const tw = () => H.twitch();
  // The device that answers chat is the one that decides by itself (the others follow "Take over now" only).
  const answering = () => tw().on && (!H.answerHere || H.answerHere()) && !H.holdChat?.();
  // Only while he's actually live (rosin-web.js asks Twitch and OBS): off stream there's no stream to carry.
  const live = () => { try { return H.streaming ? !!H.streaming() : true; } catch { return true; } };
  const watching = () => S.auto && !OBSVIEW && answering() && live();
  // The mic level also runs while Rosin is the main host (rosin-host.js), so it waits while he talks.
  const metering = () => watching() || (!OBSVIEW && answering() && !!B.host?.lead?.());
  const det = { lastVoice: Date.now(), loud: [], mic: null, micStarting: false, micErr: "", micId: null, obsMuted: null, obsMutedAt: 0, obsIgnore: false, obsInputs: null, obsTried: 0, dbg: { ticks: 0, suspended: 0, busy: 0, ignored: 0, loud: 0, hits: 0, rms: 0, rmsMax: 0, floor: 0, ctx: "" } };
  let hosting = false, since = 0, why = "";

  // The mic: only how loud it is, a few times a second. Rosin's own voice doesn't count (it waits while Rosin talks).
  const md = navigator.mediaDevices;
  let ignoreUntil = 0;
  async function startMic() {
    if (det.mic || det.micStarting || !md?.getUserMedia) return;
    det.micStarting = true;
    const id = store.get("mic.device", "");
    const audio = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };   // noise suppression would squash a soft voice; the room's own hum is handled by the floor below
    let stream = null;
    try {
      try { stream = await md.getUserMedia({ audio: id ? { ...audio, deviceId: { exact: id } } : audio }); }
      catch (e) { if (id && (e.name === "OverconstrainedError" || e.name === "NotFoundError")) stream = await md.getUserMedia({ audio }); else throw e; }
    } catch (e) {
      det.micStarting = false;
      det.micErr = e.name === "NotAllowedError" ? "The microphone is blocked, so Rosin can't tell when you go quiet. Allow it for tavernworks.dev." : "The microphone couldn't start, so Rosin can't tell when you go quiet.";
      draw(); return;
    }
    det.micStarting = false;
    if (!metering()) { stream.getTracks().forEach((t) => t.stop()); return; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 2048;
    const mute = ctx.createGain(); mute.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(an); an.connect(mute); mute.connect(ctx.destination);
    det.mic = { stream, ctx, an, buf: new Float32Array(an.fftSize), floor: 0.01 };
    det.micId = id; det.micErr = ""; det.lastVoice = Date.now(); det.loud = [];
    draw();
  }
  function stopMic() {
    const m = det.mic; det.mic = null; det.micId = null;
    if (!m) return;
    m.stream.getTracks().forEach((t) => t.stop()); m.ctx.close().catch(() => {});
  }
  // "Voice": loud for about 1.5 s out of 3 (a cough or a door doesn't count), above the room's own noise.
  function listen() {
    const m = det.mic; if (!m) return;
    const g = det.dbg; g.ticks++; g.ctx = m.ctx.state;
    if (m.ctx.state === "suspended") { g.suspended++; m.ctx.resume().catch(() => {}); return; }
    const now = Date.now();
    if (H.busy()) { g.busy++; ignoreUntil = now + 1500; det.loud = []; return; }
    if (now < ignoreUntil) { g.ignored++; return; }
    m.an.getFloatTimeDomainData(m.buf);
    let sum = 0; for (let i = 0; i < m.buf.length; i++) sum += m.buf[i] * m.buf[i];
    const rms = Math.sqrt(sum / m.buf.length);
    g.rms = Math.round(rms * 1000) / 1000; g.rmsMax = Math.max(g.rmsMax, g.rms); g.floor = Math.round(m.floor * 1000) / 1000;
    // The room's own level: drops quickly to the quietest moments (the gaps between words), creeps up slowly,
    // so a fan or hum becomes "quiet" but someone talking without a break doesn't.
    m.floor = rms < m.floor ? m.floor * 0.7 + rms * 0.3 : m.floor * 0.995 + rms * 0.005;
    const loud = rms > Math.max(0.012, Math.min(0.08, m.floor * 2.5));
    if (!loud) return;
    g.loud++;
    det.loud = det.loud.filter((t) => now - t < 3 * SEC); det.loud.push(now);
    if (det.loud.length >= 6) { g.hits++; det.lastVoice = now; det.loud = []; }
  }
  // Browsers only open the mic after a tap; the apps can open it at once.
  const inApp = /RosinApp|Electron/.test(navigator.userAgent) || /[?&]app=/.test(location.search);
  let tapped = inApp;
  if (!tapped) window.addEventListener("pointerdown", () => { tapped = true; }, { once: true, capture: true });

  // OBS: if Rosin is connected to OBS (⋯ → Mind → Initiative → Rosin looks at: OBS), it asks whether the mic is muted there.
  async function checkObs() {
    const ini = B.initiative;
    if (!watching() || !ini?.obsReq || !ini.obs().ok) { det.obsMuted = null; det.obsInputs = null; return; }
    try {
      if (!det.obsInputs || Date.now() - det.obsTried > 5 * MIN) {
        det.obsTried = Date.now();
        const sp = await ini.obsReq("GetSpecialInputs");
        let names = ["mic1", "mic2", "mic3", "mic4"].map((k) => sp[k]).filter(Boolean);
        if (!names.length) {
          const all = await ini.obsReq("GetInputList");
          names = (all.inputs || []).filter((x) => /input_capture/.test(x.inputKind || x.unversionedInputKind || "")).map((x) => x.inputName);
        }
        det.obsInputs = names.slice(0, 4);
      }
      if (!det.obsInputs.length) { det.obsMuted = null; return; }
      const states = await Promise.all(det.obsInputs.map((n) => ini.obsReq("GetInputMute", { inputName: n }).then((r) => !!r.inputMuted)));
      const muted = states.every(Boolean);
      if (muted && det.obsMuted !== true) det.obsMutedAt = Date.now();
      if (!muted && det.obsMuted === true) det.lastVoice = Date.now();   // just unmuted: count him as here
      if (!muted) det.obsIgnore = false;
      det.obsMuted = muted;
    } catch { det.obsMuted = null; det.obsInputs = null; }
  }

  function decide() {
    const now = Date.now();
    if (S.now) return [true, "you asked"];
    if (!watching()) return [false, ""];
    if (det.obsMuted === true && !det.obsIgnore && now - det.obsMutedAt > 8 * SEC) return [true, "your mic is muted in OBS"];
    if (det.mic && now - det.lastVoice > S.after * MIN) return [true, `your mic has been quiet for ${S.after} minute${S.after === 1 ? "" : "s"}`];
    return [false, ""];
  }
  H.tick(250, listen);
  H.tick(5 * SEC, checkObs);
  H.tick(SEC, () => {
    if (metering() && tapped) { if (!det.mic && !det.micErr) startMic(); else if (det.mic && det.micId !== store.get("mic.device", "")) { stopMic(); startMic(); } }
    else if (det.mic) stopMic();
    const [on, w] = decide();
    if (on !== hosting) switchTo(on, w); else if (on && w !== why) { why = w; draw(); }
  });
  // The stream ended while he'd asked Rosin to take over: that ends with it, so off stream Rosin talks to him again and
  // the next stream doesn't start with Rosin hosting alone.
  window.addEventListener("rosin-live", (e) => { if (e.detail && e.detail.on === false && e.detail.before === true && S.now) back(); });
  // Talking or typing to Rosin means he's here (unless he asked Rosin to take over, or he's muted in OBS).
  window.addEventListener("rosin-turn", () => { det.lastVoice = Date.now(); });

  // ---------- what he missed ----------
  let recap = null;
  const freshRecap = () => ({ at: Date.now(), lines: 0, talked: [], events: [], asks: [] });
  window.addEventListener("rosin-twitch", (e) => {
    if (!hosting || !recap) return;
    const d = e.detail || {};
    if (d.kind === "chat") { if (!d.bot) recap.lines++; return; }
    if (d.kind !== "notice") return;
    const t = d.tags || {}, id = t["msg-id"], who = nameOf(t["display-name"] || t.login);
    if (H.quiet?.has(id === "raid" ? t["msg-param-login"] || t.login : t.login)) return;   // left alone: not in what Rosin may mention
    const ev = id === "raid" ? `${nameOf(t["msg-param-displayName"]) || who} raided${Number(t["msg-param-viewerCount"]) ? " with " + Number(t["msg-param-viewerCount"]) : ""}`
      : id === "submysterygift" ? `${who} gifted ${Number(t["msg-param-mass-gift-count"]) || 1} subs`
      : id === "subgift" && !t["msg-param-community-gift-id"] ? `${who} gifted a sub`
      : id === "sub" ? `${who} subscribed` : id === "resub" ? `${who} resubscribed` : "";
    if (ev && who) recap.events.push(ev);
    if (recap.events.length > 20) recap.events.shift();
  });
  window.addEventListener("rosin-chat-answered", (e) => {
    const u = nameOf(e.detail?.chat?.user);
    if (hosting && recap && u && !recap.talked.includes(u)) recap.talked.push(u);
  });
  window.addEventListener("rosin-chat-ask", (e) => {
    const c = e.detail?.chat;
    if (hosting && recap && c) { recap.asks.push({ user: nameOf(c.user), text: clean(c.text, 160) }); if (recap.asks.length > 5) recap.asks.shift(); }
  });

  // ---------- taking over and handing back ----------
  let line = null;   // { cue, until }: one line waiting to be said, tried until Rosin's free
  H.tick(2 * SEC, async () => {
    if (!line || line.trying) return;
    if (Date.now() > line.until) { line = null; return; }
    if (!H.ready() || H.busy()) return;
    const l = line; l.trying = true;
    try { if (await H.speakUp(l.cue)) { if (line === l) line = null; } } catch {} finally { l.trying = false; }
  });
  const onAir = () => H.onAir() && live();
  function switchTo(on, w) {
    const was = since;
    hosting = on; why = w;
    if (on) {
      since = Date.now(); recap = freshRecap();
      if (S.announce && onAir()) line = { until: Date.now() + 90 * SEC,
        cue: "This isn't from anyone in chat: Sheamus just stepped away from the mic, so you're keeping the stream going on your own for a bit. Let chat know in one short, easygoing sentence, starting with a face tag. Don't say why or for how long." };
    } else {
      const r = recap; recap = null;
      const mins = Math.max(1, Math.round((Date.now() - was) / MIN));
      const shortStay = Date.now() - was < MIN;
      line = null;
      if (r && !shortStay) showRecap(r, mins);
      if (S.announce && onAir() && !shortStay) {
        const facts = r && r.events.length ? r.events.slice(-3).join("; ") : "";
        line = { until: Date.now() + 60 * SEC,
          cue: `This isn't from anyone in chat: Sheamus is back on the mic after about ${mins} minute${mins === 1 ? "" : "s"}. Welcome him back in one short sentence, starting with a face tag.` +
            (facts ? ` If it fits, mention one thing that happened while he was away: ${facts}.` : "") + " Don't make up anything that isn't here." };
      }
    }
    H.heardFrom();   // small talk times from now
    window.dispatchEvent(new CustomEvent("rosin-solo", { detail: { on, why: w } }));
    draw(); H.fit();
  }
  function takeOver() { S.now = true; store.set("solo.now", true); }
  function back() {
    S.now = false; store.set("solo.now", false);
    det.lastVoice = Date.now();
    if (det.obsMuted === true) det.obsIgnore = true;   // he says he's back while still muted in OBS: believe him until it unmutes
  }
  // Typed or said ("Rosin, take over" comes here from rosin-ear.js too): done at once, with no wait for the laptop.
  // Rosin's own line to chat says the rest, so there's no reply here.
  const TAKE = /^(?:take over|take the stream|you take (?:it|over)|you(?:'re| are) (?:hosting|on|up)|host(?: the stream)?(?: for me| for a bit)?|cover for me|go solo|solo(?: host)?(?: mode)?(?: on)?|(?:i'?m|i am) (?:stepping away|stepping out|going afk|afk|going to be afk|heading out for a (?:bit|minute|sec|second)))(?: for (?:a bit|a minute|a sec|a second|me|now|a while))?$/;
  const BACK = /^(?:(?:ok(?:ay)?|alright|hey)[\s,]+)?(?:i'?m back|i am back|back now|stop hosting|end solo(?: host)?|solo(?: host)? off|you can stop hosting|i(?:'ve)? got it from here)$/;
  function heard(raw) {
    const t = String(raw || "").toLowerCase().replace(/[“”"]/g, "").replace(/^(?:hey |ok |okay |yo )?rosin[,:!]?\s+/, "").replace(/^please\s+|,?\s*please$|,?\s*rosin$/g, "").replace(/[.!?…]+$/g, "").replace(/\s+/g, " ").trim();
    if (TAKE.test(t)) { takeOver(); return "take"; }
    if (BACK.test(t) && (S.now || hosting)) { back(); return "back"; }
    return "";
  }
  H.instant.push((text) => {
    const did = heard(text);
    if (!did) return null;
    return { reply: "", status: did === "take" ? "Rosin's hosting on its own until you're back." : "Welcome back. Rosin's co-hosting again." };
  });

  // What rosin-web.js asks.
  H.solo.on = () => hosting;
  H.solo.pace = () => [0.75, 1.75];   // minutes of quiet before small talk, while hosting alone
  // Chat already heard he stepped away (the one line when Rosin takes over), so the note says to leave it there:
  // host as usual, and talk about him being away only when someone asks for him.
  H.solo.note = () => "you're hosting the stream on your own right now: keep it flowing and talk with chat yourself, as usual. Chat already knows Sheamus stepped away, so don't bring that up; only if someone asks for him, say he'll be back soon";
  let lastAway = 0;
  H.chatterTopics.push(() => {
    if (!hosting) return [];
    const t = [
      "ask Twitch chat a playful either-or question to get them talking",
      "ask chat what they're up to tonight",
      "ask chat what game or show they've been into lately",
      "give the lurkers a friendly hello and invite them to say hi",
      "come back to something someone in chat said earlier",
    ];
    const song = (() => { try { return window.RosinMusic?.now?.(); } catch { return null; } })();
    if (song && song.playing && song.title) t.push(`say one quick thing about the song that's on, "${clean(song.title, 80)}"${song.by ? " by " + clean(song.by, 60) : ""}, and ask chat what they think of it`);
    // A light "he'll be back" only on a long stretch: not before 20 minutes, then at most once every half hour.
    if (Date.now() - since > 20 * MIN && Date.now() - Math.max(lastAway, since) > 30 * MIN) { lastAway = Date.now(); t.push("let chat know in a light way that Sheamus will be back soon"); }
    return [...t, ...t];   // weighed over the everyday topics
  });

  // ---------- the I'm back chip, the card, and its part of ⋯ → Host ----------
  // There's no Solo host tray of its own: "Who's hosting" sits at the top of ⋯ → Host (rosin-host.js mounts it there).
  // While Rosin hosts alone, the chip on the main screen is the I'm back button itself, one tap away on any device.
  const status = document.getElementById("status"), controls = document.getElementById("controls");
  const chip = el("button", "solo-chip", "Hosting alone · I'm back"); chip.type = "button"; chip.hidden = true;
  status.parentNode.insertBefore(chip, status.nextSibling);
  const card = el("div"); card.id = "solo-card"; card.hidden = true; card.setAttribute("role", "region"); card.setAttribute("aria-label", "While you were away");
  card.setAttribute("aria-live", "polite");
  controls.insertBefore(card, document.getElementById("say"));
  function showRecap(r, mins) {
    if (OBSVIEW) return;
    const parts = [el("p", "s-head", `While you were away · ${mins} min`)];
    const more = r.talked.length > 4 ? ` and ${r.talked.length - 4} more` : "";
    parts.push(el("p", "", r.lines ? `Chat: ${r.lines} line${r.lines === 1 ? "" : "s"}.${r.talked.length ? ` Rosin talked with ${list(r.talked.slice(0, 4))}${more}.` : ""}` : "Chat stayed quiet."));
    if (r.events.length) parts.push(el("p", "", "On stream: " + r.events.slice(-6).join(", ") + "."));
    for (const a of r.asks.slice(-3)) { const p = el("p", "s-ask"); p.append(el("b", "", "Asked for you, " + a.user + ": "), document.createTextNode(a.text)); parts.push(p); }
    const ok = el("button", "s-primary", "Got it"); ok.type = "button"; ok.addEventListener("click", () => { card.hidden = true; H.fit(); });
    const btns = el("div", "s-btns"); btns.append(ok);
    card.replaceChildren(...parts, btns); card.hidden = false;
  }

  // The "Who's hosting" part of ⋯ → Host. slot is where rosin-host.js puts its "When we're both here" choice.
  const section = el("div", "h-who"); section.id = "host-who";
  const nowP = el("p", "h-now"); nowP.setAttribute("role", "status");
  const bigBtn = el("button", "h-primary h-back"); bigBtn.type = "button";
  const slot = el("div", "h-slot");
  const [autoChk, autoBox] = H.check("Take over by itself when I'm muted or quiet");
  const afterSel = document.createElement("select");
  for (const m of AFTERS) afterSel.append(new Option(`${m} minute${m === 1 ? "" : "s"} of quiet on my mic`, String(m)));
  const afterField = H.field("Count me away after", afterSel);
  const [annChk, annBox] = H.check("Tell chat when I leave and when I'm back");
  const watchP = el("p", "h-dim"), helpP = el("p", "h-dim");
  section.append(nowP, bigBtn, slot, autoChk, afterField, annChk, watchP, helpP);

  const mainHost = () => { try { return !!B.host?.settings?.main; } catch { return false; } };
  function draw() {
    chip.hidden = !hosting || OBSVIEW;
    chip.title = hosting ? `Rosin is hosting on its own since ${clock(since)} (${why}). Tap when you're back.` : "";
    nowP.textContent = hosting ? `You're away. Rosin is hosting on its own since ${clock(since)} (${why}).`
      : mainHost() ? "You're here. Rosin leads the show and you're the co-host."
      : "You're here. You lead the show and Rosin co-hosts.";
    nowP.classList.toggle("on", hosting);
    bigBtn.textContent = hosting ? "I'm back" : "I'm stepping away";
    bigBtn.setAttribute("aria-label", hosting ? "I'm back: Rosin hands the show back to you" : "I'm stepping away: Rosin hosts on its own until you're back");
    autoBox.checked = S.auto; afterSel.value = String(S.after); afterField.hidden = !S.auto; annBox.checked = S.announce;
    const ini = B.initiative, obsOk = !!ini?.obs?.().ok;
    watchP.textContent = !S.auto ? "Rosin hosts alone only when you tap I'm stepping away or say so."
      : !tw().on ? "It takes over by itself once Twitch chat is on (⋯ → Stream → Twitch)."
      : !live() ? "You're not live right now, so Rosin stays with you. It takes over by itself only while you're streaming."
      : !watching() ? "The device that answers Twitch chat watches for you to go quiet."
      : (det.mic ? "Listening to how loud your mic is (the one picked under ⋯ → Settings → Voice & mic). Nothing is recorded or sent."
        : det.micErr || (tapped ? "Starting the mic…" : "Tap anywhere on the page so Rosin can open the mic."))
        + (obsOk ? (det.obsMuted === null ? " OBS is connected." : ` OBS says your mic is ${det.obsMuted ? "muted" : "on"}.`)
          : " To also notice when you mute in OBS, connect OBS under Initiative (Rosin looks at: OBS on this PC).");
    helpP.textContent = "With Listen for “Rosin” on, say “Rosin, take over” or “Rosin, I'm back”. Hush still hushes it.";
  }
  const onTap = () => { if (hosting) back(); else takeOver(); draw(); };
  bigBtn.addEventListener("click", onTap);
  chip.addEventListener("click", () => { back(); draw(); });
  autoBox.addEventListener("change", () => { S.auto = autoBox.checked; store.set("solo.auto", S.auto); det.lastVoice = Date.now(); draw(); H.fit(); });
  afterSel.addEventListener("change", () => { S.after = Number(afterSel.value) || 3; store.set("solo.after", S.after); draw(); });
  annBox.addEventListener("change", () => { S.announce = annBox.checked; store.set("solo.announce", S.announce); });
  const shown = () => !!section.offsetParent;
  H.tick(5 * SEC, () => { if (shown()) draw(); });
  window.addEventListener("rosin-twitch-state", () => { if (shown()) draw(); });
  window.addEventListener("rosin-live", () => { if (shown()) draw(); });
  // A setting changed on another of his devices (rosin-sync.js already saved it here).
  window.addEventListener("rosin-synced", (e) => {
    const { k, v } = e.detail || {};
    if (!k || !k.startsWith("solo.")) return;
    const f = k.slice(5);
    if (!(f in S)) return;
    S[f] = f === "after" ? (AFTERS.includes(v) ? v : 3) : !!v;
    if (f === "now" && !v) { det.lastVoice = Date.now(); if (det.obsMuted === true) det.obsIgnore = true; }
    draw();
  });
  draw();

  B.solo = { takeOver, back, hosting: () => hosting, why: () => why, since: () => since, settings: S, state: () => ({ ...det, mic: !!det.mic }), draw, decide, heard, section, slot };
})();
