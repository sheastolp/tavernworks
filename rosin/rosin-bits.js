// rosin-bits.js - running gags (ideas from rosin/NEURO-REFS.md)
// [FILTERED] bleep + card, technical difficulties sign, yelling SHEAMUS!! when stuff breaks,
// joking about its own glitches, plus the bits for the prompt (flips, chores, fake orrery magic...)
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
    "- To bleep yourself, write [filtered] where the words would go: viewers hear a bleep and see a big FILTERED card. Use it for anything over the line, and once in a while right before a punchline as the joke.",
    "Edgy jokes punch at Sheamus, at you, his bots or the situation, never at groups of people.",
  ].join("\n") : "");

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
  ].map(([k, label]) => {
    const [wrap, box] = H.check(label);
    box.checked = on(k);
    box.addEventListener("change", () => { store.set("bits." + k, box.checked); try { H.syncSettings(); } catch {} });
    return wrap;
  });
  H.more.append(head, ...rows);

  window.RosinBits = { card: R.card, glitch: (kind) => dispatchEvent(new CustomEvent("rosin-glitch", { detail: { kind } })) };
})();
