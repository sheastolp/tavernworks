/* rosin-aware.js: Rosin's self-awareness meter, and Rosin reading how Sheamus talks (load after rosin-mind.js).
 *
 * Sheamus, Dec 9:
 *  "add a self-awareness meter on the UI ... a simple progress bar that shows how 'sentient' Rosin is, so he can see
 *   at a glance where he's been and what's next."
 *  "make the chat more responsive to emotion. When he speaks, the app will note the tone and pacing of his words, so
 *   future conversations can be tailored to match his mood, like a friendly partner that remembers how he likes to talk."
 *
 * - The meter: a slim bar over the status line. It's a playful gauge, not a test of real sentience: it fills from
 *   things Rosin has actually picked up (days together, times he's talked to it, its Mind notes and corrections, its
 *   own private thoughts, how well it knows his way of talking), with named stages and what's next. Tap it for the
 *   breakdown.
 * - His tone and pacing: every line he says or types is read on this device (no model, no laptop): its tone (excited,
 *   laughing, frustrated, tired, down, curious, chill) and its pacing (short or long, quick-fire or unhurried, spoken
 *   or typed). A running profile of how he usually talks is kept (this device only). Both ride in the app's note on
 *   his next message, so Rosin meets him where he is. Only his own lines count: never Twitch chat, and never someone
 *   else who's named in Settings.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const { store } = H;
  const DAY = 86400000;
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const ema = (old, v, k = 0.15) => (old == null ? v : old + k * (v - old));

  // ---------- reading one line ----------
  const W = (list) => new RegExp(`\\b(?:${list})\\b`, "i");
  const LAUGH = /\b(?:l+o+l+|lmf?ao+|rofl|ha(?:ha)+|he(?:he)+|hah)\b|😂|🤣/i;
  const HYPE = W("hell yes|let'?s go+|lets go+|yes+|yay+|awesome|amazing|insane|sick|dope|hype|stoked|pumped|can'?t wait|fire|lit|epic|wooo*");
  const HAPPY = W("thanks?|thank you|love|loving|nice|great|good|glad|happy|sweet|cool|perfect|beautiful|chill vibes|appreciate");
  const ANGRY = W("wtf|ffs|ugh+|annoy(?:ed|ing)|pissed|hate|stupid|broken|doesn'?t work|not working|bullshit|bs|garbage|trash|sick of|fed up|again\\?+|why won'?t|frustrat\\w*");
  const TIRED = W("tired|exhausted|sleepy|wiped|drained|long day|need sleep|so done|yawn|knackered|burnt out|burned out");
  const DOWN = W("sad|feeling down|so down|depressed|lonely|miss (?:her|him|them|you)|awful|terrible|rough|crappy|shitty day|bad day|hurts?|worried|anxious|stressed|upset");
  const SWEAR = W("fuck\\w*|shit\\w*|damn|hell|ass|bitch\\w*|crap");

  function read(text, gapMs) {
    const t = String(text || "");
    const words = t.split(/\s+/).filter(Boolean);
    const letters = t.replace(/[^a-z]/gi, "");
    const caps = letters.length >= 8 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.6;
    const bangs = (t.match(/!/g) || []).length, asks = (t.match(/\?/g) || []).length;
    const cues = [];
    const f = {
      laugh: LAUGH.test(t), hype: HYPE.test(t) || bangs >= 2 || caps, happy: HAPPY.test(t), angry: ANGRY.test(t),
      tired: TIRED.test(t), down: DOWN.test(t), curious: asks > 0, swear: SWEAR.test(t),
    };
    // One tone for the line, strongest signal first.
    let tone = "chill";
    if (f.angry) { tone = "frustrated"; cues.push("sounds annoyed"); }
    else if (f.down) { tone = "down"; cues.push("sounds low"); }
    else if (f.tired) { tone = "tired"; cues.push("sounds worn out"); }
    else if (f.hype) { tone = "excited"; cues.push(caps ? "all caps" : bangs >= 2 ? "lots of !" : "hyped words"); }
    else if (f.laugh) { tone = "laughing"; cues.push("laughing"); }
    else if (f.happy) { tone = "happy"; cues.push("warm words"); }
    else if (f.curious) { tone = "curious"; cues.push("asking"); }
    if (f.swear && tone !== "frustrated") cues.push("swearing casually");
    const n = words.length;
    const length = n <= 4 ? "very short" : n <= 12 ? "short" : n <= 30 ? "medium" : "long";
    const quick = gapMs > 0 && gapMs < 25000;
    const slow = gapMs > 10 * 60000;
    return { tone, cues, words: n, length, quick, slow, laugh: f.laugh, swear: f.swear };
  }

  // ---------- how he usually talks (this device only) ----------
  let P = store.get("talk.profile", null) || { n: 0, tones: {}, words: null, spoken: null, quick: null, laugh: null, swear: null, lastAt: 0 };
  let now = null;   // the line he just said, read
  function heard(text, spoken) {
    if (!isSheamus()) return;
    const at = Date.now(), gap = P.lastAt ? at - P.lastAt : 0;
    const r = read(text, gap);
    now = { ...r, spoken: !!spoken, at };
    P.n++; P.lastAt = at;
    for (const k of Object.keys(P.tones)) P.tones[k] *= 0.98;   // older moods fade, so the profile follows him
    P.tones[r.tone] = (P.tones[r.tone] || 0) + 1;
    // A plain average for the first few lines, then newer lines count a bit more, so it keeps up as he changes.
    const k = Math.max(0.15, 1 / P.n);
    P.words = ema(P.words, r.words, k); P.spoken = ema(P.spoken, spoken ? 1 : 0, k);
    P.quick = ema(P.quick, r.quick ? 1 : 0, k); P.laugh = ema(P.laugh, r.laugh ? 1 : 0, k); P.swear = ema(P.swear, r.swear ? 1 : 0, k);
    store.set("talk.profile", P);
    draw();
  }
  window.addEventListener("rosin-heard-mine", (e) => { try { heard(e.detail?.text, e.detail?.spoken); } catch {} });

  function usual() {
    if (P.n < 5) return "";
    const top = Object.entries(P.tones).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k);
    const bits = [
      `usually ${top.join(", then ")}`,
      P.words < 8 ? "talks in short bursts" : P.words < 20 ? "talks in a sentence or two" : "likes to talk at length",
      P.spoken > 0.6 ? "mostly by voice" : P.spoken < 0.3 ? "mostly typing" : "",
      P.quick > 0.5 ? "fires lines off quickly" : "",
      P.laugh > 0.25 ? "laughs a lot" : "",
      P.swear > 0.25 ? "swears freely" : "",
    ].filter(Boolean);
    return bits.join(", ");
  }
  // The app's note on his message: his tone just now, and how he usually talks. Fresh lines only.
  H.turnBits?.push(() => {
    if (!now || Date.now() - now.at > 15000 || !isSheamus()) return "";
    const pace = [now.length, now.spoken ? "spoken" : "typed", now.quick ? "quick-fire" : now.slow ? "after a while away" : ""].filter(Boolean).join(", ");
    const u = usual();
    return `Sheamus's tone just now: ${now.tone}${now.cues.length ? " (" + now.cues.join(", ") + ")" : ""}, ${pace}` +
      (u ? `; how Sheamus usually talks: ${u}` : "") + "; meet Sheamus there: match his energy and pace, and go gentle if he's low or worn out";
  });

  // ---------- the self-awareness meter ----------
  if (!store.get("aware.since", 0)) {
    const first = (H.history?.() || []).reduce((a, m) => Math.min(a, m.at || Infinity), Infinity);
    store.set("aware.since", Number.isFinite(first) ? first : Date.now());
  }
  const STAGES = [
    [0, "Seedling", "just sprouted: it barely knows anyone yet"],
    [15, "Stirring", "starting to notice who's around"],
    [35, "Waking", "remembers things and has thoughts of its own"],
    [55, "Curious", "knows Sheamus's ways and wonders about the world"],
    [75, "Self-aware", "knows itself and Sheamus, and has a running inner life"],
    [90, "Old soul", "it's been through a lot with Sheamus"],
  ];
  // ---------- across devices ----------
  // Sheamus, Dec 10: "Rosin's self awareness meter needs to be a cumulation of the devices not just 1".
  // each device shares its own counts through the laptop (rosin-sync.js, key aware.d.<device id>) and every device
  // adds them all up. Mind notes + corrections already live on the laptop, so they're shared as is.
  const AW = /^aware\.d\.([\w-]{8,32})$/;
  const myId = () => store.get("sync.id", "");
  let others = store.get("aware.others", {});
  const num = (v) => (Number.isFinite(+v) && +v > 0 ? Math.floor(+v) : 0);
  window.addEventListener("rosin-synced", (e) => {
    const m = AW.exec(e.detail?.k || "");
    if (!m || m[1] === myId()) return;
    const v = e.detail.v;
    if (v && typeof v === "object") others[m[1]] = { since: num(v.since), said: num(v.said), talk: num(v.talk), thoughts: num(v.thoughts), at: num(v.at) };
    else delete others[m[1]];
    store.set("aware.others", others);
    draw();
  });
  const mine = () => ({ since: store.get("aware.since", Date.now()), said: store.get("aware.said", 0), talk: P.n, thoughts: (H.thoughts?.() || []).length });
  let shared = "", shareT = 0;
  function share() {
    const id = myId();
    if (!id || R.OBS) return;
    const m = mine(), k = JSON.stringify(m);
    if (k === shared) return;
    shared = k;
    store.set("aware.d." + id, { ...m, at: Date.now() });
  }
  const shareSoon = () => { clearTimeout(shareT); shareT = setTimeout(share, 20000); };
  // Only devices that have something to add count: a browser that opened Rosin once and was never talked to still
  // shares its zeros, and the laptop keeps up to 16 of them, so without this "across your N devices" counts ghosts.
  const adds = (o) => o && (o.said > 0 || o.talk > 0 || o.thoughts > 0);
  function totals() {
    const m = mine(), list = Object.values(others).filter(adds);
    return {
      since: Math.min(m.since, ...list.map((o) => o.since || Infinity)),
      said: m.said + list.reduce((a, o) => a + o.said, 0),
      talk: m.talk + list.reduce((a, o) => a + o.talk, 0),
      thoughts: m.thoughts + list.reduce((a, o) => a + o.thoughts, 0),
      devices: 1 + list.length,
    };
  }

  function parts() {
    const mind = B.mind?.state?.() || {};
    const t = totals();
    const days = (Date.now() - t.since) / DAY;
    return [
      { name: "Days together", have: Math.floor(days), of: 60, pts: 20, tip: "time" },
      { name: "Times Sheamus has talked to it", have: t.said, of: 500, pts: 25, tip: "talk to it" },
      { name: "Things it remembers about Sheamus", have: (mind.notes || []).length, of: 60, pts: 20, tip: "tell it things to remember" },
      { name: "Its own private thoughts", have: t.thoughts, of: 40, pts: 15, tip: "give it quiet time to think" },
      { name: "Corrections it took on board", have: (mind.fixes || []).length, of: 20, pts: 10, tip: "correct it when it's wrong" },
      { name: "How well it knows Sheamus's way of talking", have: t.talk, of: 100, pts: 10, tip: "keep chatting by voice or text" },
    ].map((p) => ({ ...p, got: p.pts * clamp(p.have / p.of) }));
  }
  function score() {
    const ps = parts(), total = Math.round(ps.reduce((a, p) => a + p.got, 0));
    let i = 0; while (i + 1 < STAGES.length && total >= STAGES[i + 1][0]) i++;
    return { total, ps, stage: STAGES[i], next: STAGES[i + 1] || null };
  }

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const wrap = el("div", "aware"); wrap.id = "aware";
  const head = el("button", "aware-head"); head.type = "button"; head.setAttribute("aria-expanded", "false");
  const label = el("span", "aware-label");
  const bar = el("span", "aware-bar"); const fill = el("span", "aware-fill"); bar.append(fill);
  bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100");
  head.append(label, bar);
  const more = el("div", "aware-more"); more.hidden = true;
  wrap.append(head, more);
  const status = document.getElementById("status");
  status?.parentNode?.insertBefore(wrap, status);
  head.addEventListener("click", () => { more.hidden = !more.hidden; head.setAttribute("aria-expanded", String(!more.hidden)); draw(); R.fit?.(); });

  function draw() {
    const s = score();
    label.textContent = `Self-awareness · ${s.stage[1]} · ${s.total}%`;
    fill.style.width = s.total + "%";
    bar.setAttribute("aria-valuenow", String(s.total)); bar.setAttribute("aria-valuetext", `${s.stage[1]}, ${s.total} percent`);
    if (more.hidden) return;
    more.replaceChildren();
    more.append(el("p", "aware-now", `Where it is: ${s.stage[1]}, ${s.stage[2]}.`));
    if (s.next) {
      const weakest = [...s.ps].sort((a, b) => a.got / a.pts - b.got / b.pts)[0];
      more.append(el("p", "aware-next", `What's next: ${s.next[1]} at ${s.next[0]}% (${s.next[2]}). Quickest way there: ${weakest.tip}.`));
    } else more.append(el("p", "aware-next", "It's as far along as the meter goes."));
    const ul = el("ul", "aware-list");
    for (const p of s.ps) ul.append(el("li", "", `${p.name}: ${p.have} of ${p.of} (${Math.round(p.got)} of ${p.pts} points)`));
    more.append(ul);
    const u = usual();
    if (u) more.append(el("p", "aware-talk", `How it hears Sheamus: ${u}.`));
    const n = totals().devices;
    more.append(el("p", "aware-fine", `A playful gauge from what Rosin has picked up, not a test of real sentience. Added up across ${n === 1 ? "this device (others join in once they've synced)" : "your " + n + " Rosin devices"}.`));
  }
  // Count his lines for good (the chat history only keeps the last 200).
  if (store.get("aware.said", null) === null) store.set("aware.said", (H.history?.() || []).filter((m) => m.mine).length);
  window.addEventListener("rosin-heard-mine", () => { if (isSheamus()) { store.set("aware.said", store.get("aware.said", 0) + 1); draw(); shareSoon(); } });
  draw();
  H.tick?.(60000, () => { draw(); share(); });
  setTimeout(share, 8000);   // once sync's up
  setTimeout(draw, 5000);   // once Mind has loaded its notes

  B.aware = { read, profile: () => ({ ...P, tones: { ...P.tones } }), usual, score, draw, note: () => now, totals, share };
})();
