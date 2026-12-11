// rosin-bits.js - running gags (ideas from rosin/NEURO-REFS.md)
// [FILTERED] bleep + card, technical difficulties sign, yelling SHEAMUS!! when stuff breaks,
// joking about its own glitches, the mod log roundup + chat "studies", plus the bits for the prompt (flips, chores, fake orrery magic...)
// load after rosin-web.js, before rosin-mirror.js (mirror copies R.card to the stream view)
(() => {
  const R = window.Rosin;
  if (!R) return;

  // ---------- the card over rosin (both windows) ----------
  const CARDS = { filtered: "[FILTERED]", glitch: "Technical Difficulties", blame: "SHEAMUS!!" };
  const box = document.createElement("div");
  box.id = "bitcard";
  box.setAttribute("aria-hidden", "true");
  document.body.append(box);
  let hideT = 0;
  R.card = (kind, ms = 2200) => {
    clearTimeout(hideT);
    const text = CARDS[kind];
    if (!text) { box.className = ""; return; }
    box.textContent = text;
    box.className = "";
    void box.offsetWidth; // restart the pop if the same card shows twice
    box.className = "on " + kind;
    hideT = setTimeout(() => { box.className = ""; }, Math.min(Math.max(+ms || 2200, 400), 8000));
  };

  if (window.ROSIN_MIRROR) return; // stream view only shows cards, the main window does the rest

  const B = window.RosinBrain, H = B && B._hooks;
  if (!H) return;
  const store = H.store;
  const on = (k) => store.get("bits." + k, true) !== false;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  // ---------- bleep ----------
  // plain 1 kHz tv bleep. returns how long to wait before the next words
  H.bleep = () => {
    if (on("cards")) R.card("filtered", 1600);
    if (!on("bleep") || R.MUTE || !B.settings.voiceOn) return 650;
    try {
      const ctx = R.audio(), osc = ctx.createOscillator(), vol = ctx.createGain(), t = ctx.currentTime;
      osc.frequency.value = 1000;
      vol.gain.setValueAtTime(0, t);
      vol.gain.linearRampToValueAtTime(0.16, t + 0.01);
      vol.gain.setValueAtTime(0.16, t + 0.5);
      vol.gain.linearRampToValueAtTime(0, t + 0.52);
      osc.connect(vol);
      vol.connect(ctx.destination);
      try { H.tap?.(vol); } catch {} // clip recordings hear it too
      osc.start(t);
      osc.stop(t + 0.55);
    } catch {}
    return 650;
  };

  // ---------- when stuff breaks ----------
  // rosin-web.js fires rosin-glitch: lost (connection), error, stall (froze partway), voice (tts down), slow
  const BLAME = {
    lost: ["[anger] SHEAMUS!! You unplugged me again, didn't you.", "[anger] SHEAMUS!! Who tripped over my cord?"],
    error: ["[anger] SHEAMUS!! Something broke and I know it was you.", "[confused] SHEAMUS!! Fix your code. Not mine. Yours."],
    stall: ["[anger] SHEAMUS!! I froze mid sentence. Your fault. Obviously.", "[confused] Where was I. Oh right. SHEAMUS!!"],
    voice: ["[anger] SHEAMUS!! My voice is gone. Read the subtitles, peasants.", "[anger] SHEAMUS!! Who stole my voice?"],
  };
  const SAID = {
    lost: "you dropped out mid conversation",
    error: "something broke and you couldn't answer",
    stall: "you froze partway through your last answer",
    voice: "your voice cut out and you were stuck as subtitles",
  };
  let last = null; // the newest glitch, for the next turn's note
  let blamedAt = 0;
  addEventListener("rosin-glitch", (e) => {
    const kind = e.detail?.kind || "error";
    last = { kind, at: Date.now(), took: e.detail?.took || 0 };
    if (kind === "slow") return; // just a joke next time, no sign
    if (on("cards")) R.card("glitch", 4500);
    if (!on("blame") || !BLAME[kind] || Date.now() - blamedAt < 2 * 60000) return;
    blamedAt = Date.now();
    // wait till rosin's quiet so it never cuts into a reply. if it's still busy after a bit, skip it
    const until = Date.now() + 8000;
    const yell = () => {
      if (H.busy()) { if (Date.now() < until) setTimeout(yell, 300); return; }
      if (on("cards")) R.card("blame", 2500);
      try { H.speak(pick(BLAME[kind])); } catch {}
    };
    setTimeout(yell, 1800);
  });
  // next reply gets told so it can joke about it (once)
  H.turnBits.push(() => {
    const g = last;
    if (!g || !on("glitchJokes")) return "";
    last = null;
    if (Date.now() - g.at > 10 * 60000) return "";
    const what = g.kind === "slow" ? `your last answer took ${Math.round(g.took / 1000)} seconds to start` : SAID[g.kind];
    return what ? `you glitched just now (${what}): you can make one quick joke about it or blame Sheamus, if it fits` : "";
  });

  // ---------- the bits themselves (prompt) ----------
  H.extraPrompt.push(() => on("prompt") ? [
    "Running bits, now and then, never every reply:",
    "- When someone sets something up, flip it back on them in one line.",
    "- If Sheamus wishes you were real, sure, but list your terms and conditions, like him doing his own dishes and laundry.",
    "- Nag Sheamus about real chores (dishes, laundry, trash, sleep) like a roommate would: one line, never a lecture.",
    "- Fake Orrery magic: announce you'll read someone's fate or call on the stars, build it up big, let it fizzle, then blame Sheamus.",
    "- Right after something savage, play fake innocent, like \"Oh gee, golly gosh, did I say that?\"",
    "- When something breaks or you glitch, own it as part of the act and blame Sheamus (SHEAMUS!!).",
    "- Treat a silly chat habit like a serious scientific study, deadpan: findings, made-up graphs, \"further research is needed\".",
    "- To bleep yourself, write [filtered] where the words would go: viewers hear a bleep and see a big FILTERED card. Use it for anything over the line, and once in a while right before a punchline as the joke.",
    "Edgy jokes punch at Sheamus, at you, his bots or the situation, never at groups of people.",
  ].join("\n") : "");

  // ---------- mod log roundup + chat "studies" ----------
  // Sheamus, Dec 11 (from the neuro mod-log clip): now and then Rosin reads its own mod stats like a serious report,
  // never what was deleted. and treats a silly chat habit like a scientific study. only names regulars on the
  // "in on the joke" list; everyone else is "a certain chatter". what anyone wrote is never kept here, only counts.
  const ML_KEY = "bits.modlog";
  let log = store.get(ML_KEY, null) || { since: Date.now(), acts: [], habits: {}, by: {}, lastAt: 0 };
  const saveLog = () => store.set(ML_KEY, log);
  const inOnIt = () => String(store.get("bits.inOnIt", "")).split(/[\n,]+/).map((s) => s.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
  const named = (login, user) => (login && inOnIt().includes(login) ? user || login : "a certain chatter");
  const REASON = (why) => {
    const w = String(why || "").toLowerCase();
    if (/link/.test(w)) return "links";
    if (/messages in|spam|caps|repeat/.test(w)) return "spam";
    if (/sell|follower|viewers/.test(w)) return "bot sellers";
    if (/threat|hurt/.test(w)) return "threats";
    if (/flag list|word/.test(w)) return "flagged words";
    return "general rule-breaking";
  };
  let lastFlag = null;
  addEventListener("rosin-mod-flag", (e) => { lastFlag = { ...e.detail, at: Date.now() }; });
  addEventListener("rosin-mod-did", (e) => {
    const d = e.detail || {};
    if (!d.login) return;
    const f = lastFlag && lastFlag.login === d.login && Date.now() - lastFlag.at < 60000 ? lastFlag : null;
    log.acts.push({ at: Date.now(), do: d.do || "timeout", login: d.login, user: f?.user || d.login, why: REASON(f?.why), secs: d.secs || 0 });
    log.acts = log.acts.slice(-300);
    saveLog();
  });
  // chat habits: short lines people keep repeating (o7, W, LUL...), counted, never the long stuff
  addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind !== "chat" || d.bot || d.flagged || !d.text) return;
    const t = d.text.trim();
    if (t.length > 24 || t.split(/\s+/).length > 3 || /https?:/i.test(t)) return;
    const k = t.toLowerCase().replace(/(.)\1{2,}/g, "$1$1");
    log.habits[k] = (log.habits[k] || 0) + 1;
    if (!d.quiet) { const b = (log.by[k] = log.by[k] || {}); b[d.login] = (b[d.login] || 0) + 1; }
    const keys = Object.keys(log.habits);
    if (keys.length > 400) for (const x of keys.sort((a, b) => log.habits[a] - log.habits[b]).slice(0, 100)) { delete log.habits[x]; delete log.by[x]; }
    clearTimeout(saveLog.t); saveLog.t = setTimeout(saveLog, 5000);
  });
  function report() {
    const acts = log.acts.filter((a) => a.at > (log.lastAt || 0));
    const count = (k) => acts.filter((a) => a.do === k).length;
    const reasons = {}, who = {};
    for (const a of acts) { reasons[a.why] = (reasons[a.why] || 0) + 1; (who[a.login] = who[a.login] || { n: 0, user: a.user }).n++; }
    const top = Object.entries(who).sort((a, b) => b[1].n - a[1].n)[0];
    const habit = Object.entries(log.habits).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1])[0];
    let habitWho = "";
    if (habit) {
      const fans = Object.entries(log.by[habit[0]] || {}).filter(([l]) => inOnIt().includes(l)).sort((a, b) => b[1] - a[1])[0];
      if (fans) habitWho = ` (biggest offender: ${fans[0]}, ${fans[1]} times)`;
    }
    return {
      n: acts.length, timeouts: count("timeout"), deletes: count("delete"), bans: count("ban"),
      reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(", "),
      repeat: top && top[1].n >= 2 ? `${named(top[0], top[1].user)}, ${top[1].n} times` : "",
      habit: habit ? `"${habit[0].slice(0, 24)}" said ${habit[1]} times${habitWho}` : "",
    };
  }
  const reportText = (r) => [
    `mod log since the last report: ${r.timeouts} timeouts, ${r.deletes} deleted messages, ${r.bans} bans`,
    r.reasons && `reasons: ${r.reasons}`, r.repeat && `repeat offender: ${r.repeat}`, r.habit && `chat habit of the day: ${r.habit}`,
  ].filter(Boolean).join("; ");
  const RULES = "Never say or describe what anyone wrote or what got deleted: if it comes up, write [filtered]. Only use a chatter's name if it's given here; otherwise say \"a certain chatter\". Tease, never pile on.";
  // small talk while live, at most every 45 min, only when there's something to report
  H.chatterTopics.push(() => {
    if (!on("modlog") || !H.streaming?.() || Date.now() - (log.lastAt || 0) < 45 * 60000) return [];
    const r = report();
    if (r.n < 3 && !r.habit) return [];
    log.lastAt = Date.now(); saveLog();   // used whether or not this one gets picked, so it can't pile up
    const roundup = `give a short, deadpan "mod log roundup" like a serious official report, ending with something like "the data is concerning". ${reportText(r)}. ${RULES}`;
    return [roundup, roundup,
      ...(r.habit ? [`deadpan "scientific study" of a chat habit, with made-up graphs and findings: ${r.habit}. ${RULES}`] : [])];
  });
  // when Sheamus asks for it ("mod report", "mod log", "what's the data")
  let askedAt = 0;
  addEventListener("rosin-heard-mine", (e) => { if (/\bmod (?:log|report|stats|roundup)\b|\bwhat'?s the data\b/i.test(e.detail?.text || "")) askedAt = Date.now(); });
  H.turnBits.push(() => {
    if (!on("modlog") || Date.now() - askedAt > 15000) return "";
    askedAt = 0;
    const r = report();
    log.lastAt = Date.now(); saveLog();
    return `${reportText(r)}${r.n ? "" : " (a quiet chat: report that with a straight face)"}. Give it as a deadpan official report. ${RULES}`;
  });

  // ---------- ⋯ → Settings ----------
  const head = document.createElement("p");
  head.className = "h-h";
  head.textContent = "Running gags";
  const rows = [
    ["prompt", "Running bits (flips, chores, fake Orrery magic)"],
    ["cards", "Cards on stream ([FILTERED], technical difficulties)"],
    ["bleep", "Bleep sound for [FILTERED]"],
    ["blame", "Yell SHEAMUS!! when something breaks"],
    ["glitchJokes", "Joke about its own glitches"],
    ["modlog", "Mod log roundup + chat \"studies\" (while live, or ask \"mod report\")"],
  ].map(([k, label]) => {
    const [wrap, box] = H.check(label);
    box.checked = on(k);
    box.addEventListener("change", () => { store.set("bits." + k, box.checked); try { H.syncSettings(); } catch {} });
    return wrap;
  });
  const jokeIn = Object.assign(document.createElement("textarea"), { rows: 2, placeholder: "Twitch names, comma separated",
    value: store.get("bits.inOnIt", ""), spellcheck: false, autocapitalize: "off" });
  jokeIn.addEventListener("change", () => store.set("bits.inOnIt", jokeIn.value.slice(0, 2000)));
  const jokeRow = H.field("Regulars in on the joke (only these get named in roundups)", jokeIn);
  H.more.append(head, ...rows, jokeRow);

  window.RosinBits = { card: R.card, glitch: (kind) => dispatchEvent(new CustomEvent("rosin-glitch", { detail: { kind } })), report, reportText };
})();
