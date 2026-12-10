// rosin-mind.js - memory, moods, tools etc
// load after rosin-initiative.js + rosin-compass.js, before rosin-sync.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const store = H.store,
    SEC = 1000,
    MIN = 60 * SEC,
    HOUR = 60 * MIN,
    DAY = 24 * HOUR;
  const OBSVIEW = !!R.OBS || H.device() === "obs";
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const M = {
    on: store.get("mind.on", true), // memory, reminders, to-dos and jobs at all
    learn: store.get("mind.learn", true), // note things from finished chats by itself
    follow: store.get("mind.follow", true), // ask how things went
  };
  const save = (k) => store.set("mind." + k, M[k]);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const btnOf = (text, cls) => {
    const b = el("button", cls, text);
    b.type = "button";
    return b;
  };
  const act = (fnc) => async (e) => {
    const b = e?.currentTarget;
    if (b) b.disabled = true;
    try {
      await fnc();
    } catch (err) {
      R.status(err.message, true);
    } finally {
      if (b) b.disabled = false;
    }
    draw(true);
  }; // a tap that saves something
  const today = (t = Date.now()) => new Date(t).toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  const timeOf = (t) => {
    const d = new Date(t),
      now = new Date(),
      tm = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (today(t) === today()) return "today " + tm;
    if (today(t) === today(Date.now() + DAY)) return "tomorrow " + tm;
    return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + " " + tm;
  };
  const clean = (x, n = 300) =>
    String(x || "")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, n);
  const STOP = new Set([
    "the",
    "and",
    "that",
    "this",
    "with",
    "for",
    "you",
    "your",
    "his",
    "her",
    "are",
    "was",
    "has",
    "have",
    "had",
    "from",
    "about",
    "into",
    "they",
    "them",
    "their",
    "sheamus",
    "rosin",
    "just",
    "will",
    "would",
    "what",
    "when",
    "who",
    "how",
    "some",
    "very",
    "really",
    "its",
    "him",
    "she",
    "not",
    "but",
    "out",
    "all",
    "can",
    "get",
    "got",
    "one",
    "like",
    "likes",
    "there",
    "here",
    "then",
    "than",
    "been",
    "being",
    "does",
    "did",
    "doing",
  ]);
  const words = (t) =>
    (
      String(t || "")
        .toLowerCase()
        .match(/[a-z0-9']{3,}/g) || []
    )
      .filter((w) => !STOP.has(w))
      .map((w) => w.replace(/'s$/, ""));

  // --- the notebook: on the laptop, or on this device until the gate has its update ---
  let D = {
    rev: -1,
    notes: [],
    follow: [],
    reminders: [],
    todos: [],
    jobs: [],
    fixes: store.get("mind.fixCache", []),
    busy: {},
  };
  let gateOld = false,
    fixOld = false,
    lastErr = "",
    loaded = false;
  const local = store.get("mind.local", null) || { notes: [], follow: [], reminders: [], todos: [] };
  if (!Array.isArray(local.fixes)) local.fixes = [];
  const saveLocal = () => store.set("mind.local", local);
  const lid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function localOp(kind, b) {
    const same = (a, c) => {
      const A = new Set(words(a)),
        C = new Set(words(c));
      if (!A.size || !C.size) return a.toLowerCase() === c.toLowerCase();
      let n = 0;
      for (const w of A) if (C.has(w)) n++;
      return n / Math.min(A.size, C.size) >= 0.8;
    };
    const t = clean(b.text || b.ask, 240);
    switch (kind) {
      case "get": {
        const stale = Date.now() - 12 * HOUR;
        for (const r of local.reminders) if (r.open && r.open < stale) r.open = 0;
        local.reminders = local.reminders.filter((r) => !(r.said && r.said < stale));
        return { rev: -1, ...local, jobs: [], busy: {} };
      }
      case "note": {
        if (t.length < 3) throw new Error("Nothing to remember.");
        if (/\b(password|passcode|api key|pin code|card number|cvv|social security)\b/i.test(t))
          throw new Error("Rosin doesn't keep passwords, keys, PINs or card numbers.");
        const d = local.notes.find((n) => same(n.text, t));
        if (d) {
          d.text = t;
          d.at = Date.now();
        } else
          local.notes.push({
            id: lid("n"),
            about: "sheamus",
            text: t,
            kind: b.kind || "fact",
            private: !!b.private,
            from: b.from || "said",
            at: Date.now(),
          });
        local.notes = local.notes.slice(-300);
        saveLocal();
        return { ok: true };
      }
      case "forget": {
        const n0 = local.notes.length,
          want = words(b.words);
        local.notes = local.notes.filter((n) =>
          b.id ? n.id !== b.id : !(want.length && want.every((w) => words(n.text).includes(w))),
        );
        saveLocal();
        return { ok: true, gone: n0 - local.notes.length };
      }
      case "edit": {
        const n = local.notes.find((x) => x.id === b.id);
        if (n) {
          n.text = t || n.text;
          if (typeof b.private === "boolean") n.private = b.private;
          n.from = "said";
        }
        saveLocal();
        return { ok: true };
      }
      case "remind": {
        if (b.id) {
          const r = local.reminders.find((x) => x.id === b.id);
          if (r && b.drop) local.reminders = local.reminders.filter((x) => x !== r);
          else if (r && b.done) {
            if (r.repeat) r.open = 0;
            else local.reminders = local.reminders.filter((x) => x !== r);
          } else if (r && b.snooze) {
            if (r.repeat) {
              r.open = 0;
              local.reminders.push({
                id: lid("r"),
                text: r.text,
                at: Date.now() + b.snooze * MIN,
                repeat: "",
                private: r.private,
                fired: 0,
              });
              local.reminders.sort((a, c) => a.at - c.at);
            } else {
              r.at = Date.now() + b.snooze * MIN;
              r.fired = 0;
              r.said = 0;
            }
          }
          saveLocal();
          return { ok: true };
        }
        if (t.length < 2 || !Number.isFinite(b.at)) throw new Error("A reminder needs what and when.");
        local.reminders.push({
          id: lid("r"),
          text: t,
          at: b.at,
          repeat: b.repeat || "",
          private: !!b.private,
          fired: 0,
        });
        local.reminders.sort((a, c) => a.at - c.at);
        saveLocal();
        return { ok: true };
      }
      case "fire": {
        const r = local.reminders.find((x) => x.id === b.id);
        if (!r) return { ok: false };
        if (b.said) {
          if (r.repeat) {
            const step = r.repeat === "week" ? 7 * DAY : DAY;
            r.open = r.at;
            while (r.at <= Date.now()) r.at += step;
            r.fired = 0;
          } else r.said = Date.now();
          saveLocal();
          return { ok: true };
        }
        if (r.said) return { ok: false };
        if (r.fired && Date.now() - r.fired < 2 * MIN) return { ok: false };
        r.fired = Date.now();
        saveLocal();
        return { ok: true };
      }
      case "todo": {
        if (b.id || b.words) {
          const want = words(b.words);
          const x = b.id
            ? local.todos.find((y) => y.id === b.id)
            : local.todos.find((y) => !y.done && want.length && want.every((w) => words(y.text).includes(w)));
          if (!x) throw new Error("No to-do like that on the list.");
          if (b.drop) local.todos = local.todos.filter((y) => y !== x);
          else {
            x.done = b.done !== false;
            x.doneAt = Date.now();
          }
          saveLocal();
          return { ok: true, todo: x };
        }
        if (t.length < 2) throw new Error("Nothing to add.");
        if (!local.todos.some((y) => !y.done && same(y.text, t)))
          local.todos.push({ id: lid("t"), text: t, done: false, at: Date.now() });
        saveLocal();
        return { ok: true };
      }
      case "fix": {
        const SAY = window.RosinSay,
          bad = "Write how it sounds in plain letters, like: pokey mon. It can't hold the word itself.";
        if (b.id) {
          const f = local.fixes.find((x) => x.id === b.id);
          if (!f) throw new Error("That correction is gone.");
          if (b.drop) local.fixes = local.fixes.filter((x) => x !== f);
          else if (f.kind === "say") {
            const v = SAY?.valid(b.word ?? f.word, b.say ?? f.say);
            if (!v) throw new Error(bad);
            Object.assign(f, v, { at: Date.now() });
          } else {
            if (b.text != null) f.text = clean(b.text, 240) || f.text;
            if (typeof b.private === "boolean") f.private = b.private;
            f.at = Date.now();
          }
          saveLocal();
          return { ok: true, fix: f };
        }
        if (b.word != null || b.say != null) {
          const v = SAY?.valid(b.word, b.say);
          if (!v) throw new Error(bad);
          const k = (w) => w.toLowerCase().replace(/\s+/g, " ").trim();
          const same = local.fixes.find((x) => x.kind === "say" && k(x.word) === k(v.word));
          if (same) Object.assign(same, v, { at: Date.now() });
          else local.fixes.push({ id: lid("x"), kind: "say", ...v, at: Date.now() });
          local.fixes = local.fixes.slice(-200);
          saveLocal();
          return { ok: true };
        }
        if (t.length < 3) throw new Error("Say what Rosin got wrong and what's right.");
        if (/\b(password|passcode|api key|pin code|card number|cvv|social security)\b/i.test(t))
          throw new Error("Rosin doesn't keep passwords, keys, PINs or card numbers.");
        const dup = local.fixes.find((x) => x.kind === "rule" && same(x.text, t));
        if (dup) dup.text = t;
        else local.fixes.push({ id: lid("x"), kind: "rule", text: t, private: !!b.private, at: Date.now() });
        local.fixes = local.fixes.slice(-200);
        saveLocal();
        return { ok: true };
      }
      case "follow": {
        const f = local.follow.find((x) => x.id === b.id);
        if (b.id && !f) return { ok: false };
        if (f && b.drop) local.follow = local.follow.filter((x) => x !== f);
        else if (f && b.done) {
          if (f.done) return { ok: false };
          f.done = true;
        } else if (f && b.undo) f.done = false;
        else if (!b.id)
          local.follow.push({ id: lid("f"), ask: t, after: b.after, about: "sheamus", done: false, at: Date.now() });
        saveLocal();
        return { ok: true };
      }
    }
    throw new Error("That needs the laptop's gate update.");
  }
  async function call(kind, body = {}) {
    if (!gateOld && !(kind === "fix" && fixOld) && H.ready()) {
      try {
        const r = await fetch(
          H.GATE + "/api/mind/" + kind,
          H.gopts({
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: H.timeout(20 * SEC),
            cache: "no-store",
          }),
        );
        const j = await r.json().catch(() => ({}));
        if (r.status === 404 && /not here/i.test(j.error || "")) {
          if (kind === "fix") fixOld = true;
          else gateOld = true;
        } else {
          if (!r.ok) throw new Error(j.error || `The laptop answered ${r.status}.`);
          lastErr = "";
          return j;
        }
      } catch (e) {
        if (e.name === "AbortError" || /fetch|network/i.test(e.message)) {
          lastErr = "Can't reach the laptop right now.";
          throw new Error(lastErr);
        }
        throw e;
      }
    }
    if (!gateOld && !(kind === "fix" && fixOld)) throw new Error("Rosin can't reach the laptop right now.");
    const out = localOp(kind, body);
    if (kind !== "get") queueMicrotask(refresh);
    return out;
  }
  let refreshing = null;
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const j = await call("get", { rev: D.rev });
        if (!j.same) {
          D = { notes: [], follow: [], reminders: [], todos: [], jobs: [], busy: {}, ...j };
          if (!Array.isArray(j.fixes))
            D.fixes = local.fixes.slice(); // a gate without corrections
          else fixOld = false;
          useFixes();
        } else if (fixOld) {
          D.fixes = local.fixes.slice();
          useFixes();
        }
        loaded = true;
        if (!gateOld && local.fixes.length && Array.isArray(j.fixes)) {
          const moving = local.fixes.splice(0);
          saveLocal();
          for (const f of moving) {
            try {
              await call(
                "fix",
                f.kind === "say" ? { word: f.word, say: f.say } : { text: f.text, private: !!f.private },
              );
            } catch {}
          }
          const k = await call("get", {});
          D = { notes: [], follow: [], reminders: [], todos: [], jobs: [], fixes: [], busy: {}, ...k };
          useFixes();
        }
      } catch (e) {
        lastErr = e.message;
      }
      draw();
      due();
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  const change = async (kind, body) => {
    const j = await call(kind, body);
    if (!gateOld && !(kind === "fix" && fixOld)) await refresh();
    return j;
  };

  // --- corrections ---
  // the voice's list goes to rosin-say.js
  function useFixes() {
    const list = Array.isArray(D.fixes) ? D.fixes : [];
    window.RosinSay?.set(list.filter((f) => f.kind === "say"));
    store.set("mind.fixCache", list);
  }
  useFixes();
  const sayFixes = () => (D.fixes || []).filter((f) => f.kind === "say");
  const ruleFixes = () => (D.fixes || []).filter((f) => f.kind === "rule" && !(f.private && H.onAir()));
  const canCorrect = () => isSheamus() && !OBSVIEW;
  // A plain "X is pronounced Y" from me is saved before the model even answers
  const fastFix = async (text) => {
    if (!canCorrect() || !window.RosinSay) return "";
    const v = window.RosinSay.parse(String(text || "").replace(/^\s*\[Twitch chat\][^:]{0,40}:\s*/i, ""));
    if (!v) return "";
    try {
      await change("fix", { word: v.word, say: v.say });
    } catch (e) {
      R.status("Couldn't save that correction: " + e.message, true);
      return "";
    }
    R.status(`Got it: "${v.word}" is said "${v.say}" now. See ⋯ → Mind → Corrections.`);
    return `[App: Sheamus just corrected you, and it's saved: from now on your voice says "${v.word}" as "${v.say}", on every device. Acknowledge it in a few words, in character, without a long apology, then carry on. Don't call correct for this one.]`;
  };
  fastFix.ownerToo = true;
  H.extraContext.push(fastFix);

  // --- memory in each of my questions ---
  // the notes that share words with what I said, then the newest, at most 10 lines
  function relevantNotes(text, max = 10) {
    const air = H.onAir();
    const list = D.notes.filter((n) => n.about === "sheamus" && !(air && n.private));
    if (!list.length) return [];
    const q = new Set(words(text));
    const scored = list.map((n, i) => {
      let s = 0;
      for (const w of words(n.text)) if (q.has(w)) s += 1;
      return { n, s, i };
    });
    const hits = scored
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || b.i - a.i)
      .slice(0, 6)
      .map((x) => x.n);
    const rest = list
      .filter((n) => !hits.includes(n))
      .sort((a, b) => (b.from === "said") - (a.from === "said") || b.at - a.at)
      .slice(0, max - hits.length);
    return [...hits, ...rest];
  }
  H.extraContext.push((text) => {
    if (!M.on || !isSheamus() || OBSVIEW) return "";
    const lines = relevantNotes(text).map((n) => "- " + n.text);
    const t = String(text || "");
    const listy =
      /\b(to-?dos?|list|remind(er)?s?|plans?|what (do|should) i|busy|job|research|look(ed)? into|find(ings)?)\b/i.test(
        t,
      );
    const open = D.todos.filter((x) => !x.done);
    const extra = [];
    if (listy && open.length)
      extra.push(
        "His to-do list: " +
          open
            .slice(0, 10)
            .map((x) => x.text)
            .join("; ") +
          ".",
      );
    if (listy) {
      const soon = D.reminders
        .slice(0, 4)
        .map((r) => `${r.text} (${timeOf(r.at)}${r.repeat ? ", every " + r.repeat : ""})`);
      if (soon.length) extra.push("Reminders set: " + soon.join("; ") + ".");
    }
    const jobs = D.jobs
      .filter((j) => !j.viewer)
      .filter((j) => j.state === "working" || j.state === "queued" || (j.end && Date.now() - j.end < 2 * DAY));
    if (listy && jobs.length)
      extra.push(
        "Background jobs: " +
          jobs
            .slice(-3)
            .map((j) => `"${clean(j.goal, 80)}" ${j.state}${j.result ? ": " + clean(j.result, 300) : ""}`)
            .join("; ") +
          ".",
      );
    if (!lines.length && !extra.length) return "";
    const date = new Date().toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    return (
      `[Memory: what you already know about Sheamus from before. Use it only where it fits, like a friend who remembers; never list it or read it out. Today is ${date}.]\n` +
      [...lines, ...extra].join("\n")
    );
  });

  // --- Rosin's tools ---
  const fn = (name, description, properties, required = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  });
  const str = (description) => ({ type: "string", description });
  const usable = () => M.on && isSheamus() && !H.noTools() && !OBSVIEW;
  // "2026-12-06T21:30" or "21:30" in my local time, or minutes from now
  function whenFrom(a) {
    const mins = Number(a.in_minutes);
    if (Number.isFinite(mins) && mins > 0) return Date.now() + Math.min(mins, 400 * 24 * 60) * MIN;
    const s = String(a.at || "").trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0).getTime();
    m = /^(\d{1,2}):(\d{2})\s*(am|pm)?$/i.exec(s);
    if (m) {
      let h = +m[1];
      if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
      const d = new Date();
      d.setHours(h, +m[2], 0, 0);
      if (d.getTime() < Date.now() - MIN) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    return NaN;
  }
  H.extraTools.push(
    {
      on: () => canCorrect() && !H.noTools(),
      def: fn(
        "correct",
        "Sheamus is correcting you. Call this whenever he says you said, pronounced, got or did something wrong, or tells you the right way, so it's used from now on on every device: how a word is said out loud (pronounce), or a fact, a name, a spelling or how to act (fact). Only for Sheamus himself, never anyone else.",
        {
          kind: {
            type: "string",
            enum: ["pronounce", "fact"],
            description: "pronounce: how a word sounds out loud. fact: anything else he corrected",
          },
          word: str("pronounce only: the word as it's written, the way you wrote it, like 'Pokemon'"),
          say_as: str("pronounce only: how it sounds, in plain letters and spaces, like 'pokey mon'"),
          text: str(
            "fact only: the correction as one short sentence saying what's right, like 'Sheamus's cat is Biscuit, not Muffin.'",
          ),
        },
        ["kind"],
      ),
      run: async (a) => {
        if (a.kind === "pronounce" || (a.word && a.say_as)) {
          try {
            await change("fix", { word: a.word, say: a.say_as });
          } catch (e) {
            return `Error: ${e.message} Ask him how it sounds, spelled out plainly, like "pokey mon".`;
          }
          R.status(`Got it: "${clean(a.word, 40)}" is said "${clean(a.say_as, 60)}" now. See ⋯ → Mind → Corrections.`);
          return `Saved: from now on your voice says "${a.word}" as "${a.say_as}" on every device. Say you've got it in a few words, in character, with no long apology; you can say the word once, the new way.`;
        }
        try {
          await change("fix", { text: a.text });
        } catch (e) {
          return `Error: ${e.message}`;
        }
        R.status("Correction saved. See ⋯ → Mind → Corrections.");
        return "Saved: you'll follow this from now on, on every device. Say you've got it in a few words, in character, with no long apology.";
      },
    },
    {
      on: usable,
      def: fn(
        "remember",
        "Save something about Sheamus to your notebook so you remember it on every device and in later chats, or forget something. Use it when he tells you something worth keeping (a plan, a like, a person, a running joke) or says remember, and forget when he says forget.",
        {
          text: str(
            "The note as one short sentence in the third person, like 'Sheamus plays Fortnite zero build.' For forget, the words of the note to drop.",
          ),
          forget: { type: "boolean", description: "true to forget notes holding these words instead of saving" },
          private: {
            type: "boolean",
            description: "true for family, health, money, home or anything he wouldn't want said on stream",
          },
          ask_later: str(
            "Only for an upcoming event: a short question to ask him afterwards, like 'How did the dentist go?'",
          ),
          ask_on: str("The day to ask it, YYYY-MM-DD (the day after the event)"),
        },
        ["text"],
      ),
      run: async (a) => {
        if (a.forget) {
          const j = await change("forget", { words: a.text });
          return j.gone
            ? `Forgot ${j.gone} note${j.gone > 1 ? "s" : ""}. Tell him it's forgotten.`
            : "No note held those words, so nothing was forgotten. Tell him you couldn't find it, and that he can see every note in ⋯ → Mind.";
        }
        await change("note", { text: a.text, private: !!a.private, kind: a.ask_later ? "plan" : "fact" });
        if (a.ask_later && /^\d{4}-\d{2}-\d{2}$/.test(String(a.ask_on || ""))) {
          try {
            await change("follow", { ask: a.ask_later, after: a.ask_on, private: !!a.private });
          } catch {}
        }
        return "Saved to your notebook. Say you'll remember, in a few words, without repeating the note.";
      },
    },
    {
      on: usable,
      def: fn(
        "remind_me",
        "Set a reminder for Sheamus. You'll say it out loud at that time on one of his devices, and a card shows on all of them. Give in_minutes for 'in 20 minutes', or at for a clock time.",
        {
          what: str("What to remind him of, a few words"),
          in_minutes: { type: "number", description: "Minutes from now" },
          at: str("His local time: YYYY-MM-DDTHH:MM, or HH:MM for the next time it comes round"),
          repeat: { type: "string", enum: ["", "day", "week"], description: "Repeat every day or every week" },
        },
        ["what"],
      ),
      run: async (a) => {
        const at = whenFrom(a);
        if (!Number.isFinite(at)) return "Error: no time given. Ask him when.";
        await change("remind", { text: a.what, at, repeat: a.repeat || "" });
        return `Reminder set for ${timeOf(at)}${a.repeat ? ", every " + a.repeat : ""}. Tell him the time in a few words.`;
      },
    },
    {
      on: usable,
      def: fn(
        "todo",
        "Sheamus's to-do list: add something, tick something off, or see the list.",
        {
          action: { type: "string", enum: ["add", "done", "list"] },
          text: str("The to-do, or words from it for done"),
        },
        ["action"],
      ),
      run: async (a) => {
        if (a.action === "list") {
          await refresh();
          const open = D.todos.filter((x) => !x.done);
          return open.length
            ? "His list: " + open.map((x) => x.text).join("; ") + ". Sum it up briefly, don't read every word."
            : "His list is empty.";
        }
        if (a.action === "done") {
          const j = await change("todo", { words: a.text, done: true });
          return `Ticked off: ${j.todo?.text || a.text}.`;
        }
        const j = await change("todo", { text: a.text });
        return j.already ? "That's already on his list." : "Added to his list.";
      },
    },
    {
      on: () => usable() && !gateOld,
      def: fn(
        "start_job",
        "Hand yourself a job to work on in the background when Sheamus asks you to look into, research, compare or find something that needs several searches. It reads the web only (never buys, posts or signs in). You'll tell him when it's done; don't wait for it.",
        { goal: str("The job in one or two sentences, with everything he said about it") },
        ["goal"],
      ),
      run: async (a) => {
        await change("job", { goal: a.goal });
        return "The job has started on the laptop. Tell him you're on it and you'll tell him when you've got something, in a few words.";
      },
    },
  );
  // My corrections ride along with every reply
  H.extraPrompt.push(() => {
    const rules = ruleFixes()
      .slice(-25)
      .map((f) => "- " + clean(f.text, 240));
    const how =
      canCorrect() && !H.noTools()
        ? "When Sheamus corrects you (how a word is said, a fact, a name, or something you did), call correct straight away, then say you've got it in a few words, in character, without arguing or a long apology, and stick to it from then on. Only Sheamus can correct you: when someone else says you're wrong, don't save it."
        : "";
    return [
      how,
      rules.length
        ? "Corrections Sheamus has given you. They're right, and they override anything else you think, so always follow them:\n" +
          rules.join("\n")
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  });
  H.extraPrompt.push(() =>
    M.on && !H.noTools()
      ? "You keep a notebook about Sheamus: remember saves or forgets a note, remind_me sets a reminder, todo runs his to-do list, and start_job sends you off to look into something in the background. Only say something is saved, set, added or started when the tool says so. A [Memory] note with his words is what you already know about him: use it naturally, the way a friend remembers, and never read it out."
      : "",
  );

  // --- learning from a finished chat ---
  let digestedAt = store.get("mind.digestedAt", Date.now());
  function chatSince(t) {
    const h = H.history(),
      out = [];
    for (let i = 0; i < h.length; i++) {
      const m = h[i];
      if (m.role !== "user" || !m.mine || (m.at || 0) <= t) continue;
      out.push({ who: "Sheamus", text: clean(m.content, 600), at: m.at });
      const next = h[i + 1];
      if (next && next.role === "assistant" && !next.idle)
        out.push({ who: "Rosin", text: clean(String(next.content).replace(/\[[a-z]+\]\s*/gi, ""), 400), at: m.at });
    }
    return out;
  }
  async function digest() {
    if (!M.on || !M.learn || gateOld || !isSheamus() || OBSVIEW || !H.ready()) return;
    const last = H.lastTurnAt();
    if (!last || last <= digestedAt || Date.now() - last < 3 * MIN || H.busy()) return;
    const turns = chatSince(digestedAt);
    digestedAt = last;
    store.set("mind.digestedAt", digestedAt);
    if (!turns.length || turns.filter((x) => x.who === "Sheamus").reduce((n, x) => n + x.text.split(" ").length, 0) < 6)
      return;
    try {
      await call("digest", { turns: turns.slice(-30).map(({ who, text }) => ({ who, text })), today: today() });
    } catch {}
  }

  // --- follow-ups and curiosity ---
  let followBusy = false;
  async function followUp() {
    if (!M.on || !M.follow || followBusy || OBSVIEW || !isSheamus()) return;
    if (Date.now() - store.get("mind.followAt", 0) < 30 * MIN) return;
    const around = Date.now() - (H.lastTurnAt() || 0) < 20 * MIN,
      quiet = H.quietFor() > 45 * SEC;
    if (!around || !quiet || H.busy() || (H.inSeat() && H.streaming())) return;
    const f = D.follow.find((x) => !x.done && x.after <= today() && !(x.private && H.onAir()));
    if (!f) return;
    followBusy = true;
    try {
      const j = await call("follow", { id: f.id, done: true });
      if (!j.ok) return;
      store.set("mind.followAt", Date.now());
      const said = await H.speakUp(
        `Bring this up with Sheamus on your own, like a friend who remembered: ask him "${clean(f.ask, 200)}". One or two short sentences, starting with a face tag.`,
      );
      if (!said) await call("follow", { id: f.id, undo: true }).catch(() => {});
      refresh();
    } catch {
    } finally {
      followBusy = false;
    }
  }
  // small talk can turn to something Rosin knows about me
  H.chatterTopics.push(() => {
    if (!M.on || !M.follow || !isSheamus() || (H.inSeat() && H.streaming())) return [];
    const air = H.onAir();
    const pool = D.notes.filter((n) => n.about === "sheamus" && !(air && n.private) && n.kind !== "joke");
    const jokes = D.notes.filter((n) => n.about === "sheamus" && n.kind === "joke" && !(air && n.private));
    const out = [];
    if (pool.length)
      out.push(
        `ask Sheamus a curious, friendly question about something you know about him: "${clean(pool[Math.floor(Math.random() * pool.length)].text, 200)}" (don't say how you know)`,
      );
    if (jokes.length)
      out.push(
        `bring back your running joke with Sheamus: "${clean(jokes[Math.floor(Math.random() * jokes.length)].text, 200)}"`,
      );
    return out;
  });

  // --- reminders, said out loud on one device and shown on all ---
  // A due reminder: the first device to claim it says it
  const ping = el("div", "mind-ping");
  ping.hidden = true;
  ping.setAttribute("role", "alert");
  const pingText = el("span", "mind-ping-text"),
    pingDone = btnOf("Done", "mind-ping-btn"),
    pingLater = btnOf("10 more minutes", "mind-ping-btn");
  ping.append(pingText, pingDone, pingLater);
  let pingKey = "",
    pingId = "";
  const buzzed = new Set(); // cards this device has buzzed for
  const claimed = new Map(); // reminders this device claimed
  const cardKey = (r) => r.id + ":" + (r.open || r.at);
  const openCards = () =>
    D.reminders.filter((r) => r.open || r.at <= Date.now()).sort((a, b) => (a.open || a.at) - (b.open || b.at));
  function drawPing() {
    const list = openCards(),
      r = list.find((x) => cardKey(x) === pingKey) || list[0];
    if (!r || !M.on || OBSVIEW) {
      if (!ping.hidden) {
        ping.hidden = true;
        H.fit();
      }
      pingKey = pingId = "";
      return;
    }
    const was = ping.hidden;
    pingKey = cardKey(r);
    pingId = r.id;
    pingText.textContent = "Reminder: " + r.text + (list.length > 1 ? ` (+${list.length - 1} more)` : "");
    ping.hidden = false;
    if (was) H.fit();
    if (!buzzed.has(pingKey)) {
      buzzed.add(pingKey);
      try {
        navigator.vibrate?.([120, 80, 120]);
      } catch {}
    }
  }
  pingDone.addEventListener(
    "click",
    act(async () => {
      const id = pingId,
        r = D.reminders.find((x) => x.id === id);
      if (!r) return drawPing();
      if (!r.open && !r.said) {
        claimed.delete(id);
        await call("fire", { id, said: true }).catch(() => {});
      } // tapped before it was said
      await change("remind", { id, done: true });
      drawPing();
    }),
  );
  pingLater.addEventListener(
    "click",
    act(async () => {
      const id = pingId;
      claimed.delete(id);
      await change("remind", { id, snooze: 10 });
      drawPing();
    }),
  );
  async function remind() {
    if (!M.on || OBSVIEW) return;
    const now = Date.now();
    for (const r of D.reminders.slice()) {
      if (r.at > now) break;
      if (r.said) continue;
      if (claimed.has(r.id)) {
        // claimed here but not said yet (Rosin was busy)
        if (now - claimed.get(r.id) > 2 * MIN) {
          claimed.delete(r.id);
          await call("fire", { id: r.id, said: true }).catch(() => {});
          refresh();
        } else await sayReminder(r);
        continue;
      }
      if (r.fired && now - r.fired < 2 * MIN) continue;
      const j = await call("fire", { id: r.id }).catch(() => ({}));
      if (j.ok) {
        claimed.set(r.id, now);
        await sayReminder(r);
      }
    }
    drawPing();
  }
  async function sayReminder(r) {
    if (!claimed.has(r.id) || H.busy()) return;
    const quietly = r.private && H.onAir();
    const cue = quietly
      ? "Tell Sheamus in one short sentence that his reminder is on his screen, without saying what it is. Start with a face tag."
      : `It's time for Sheamus's reminder: "${clean(r.text, 200)}". Remind him in one short sentence, starting with a face tag.`;
    const ok = await H.speakUp(cue).catch(() => false);
    if (ok) {
      claimed.delete(r.id);
      await call("fire", { id: r.id, said: true }).catch(() => {});
      await refresh();
    }
  }

  // --- telling me a job is done ---
  let jobBusy = false;
  async function jobsDone() {
    if (!M.on || jobBusy || OBSVIEW || !isSheamus() || H.busy()) return;
    const jb = D.jobs.find((j) => !j.viewer && (j.state === "done" || j.state === "failed") && !j.seen); // a viewer's job is told to that viewer on stream
    if (!jb) return;
    if (H.onAir() && H.inSeat()) return; // it waits until I'm off the host seat
    jobBusy = true;
    try {
      const j = await call("job", { id: jb.id, seen: true });
      if (!j.ok) return;
      const cue =
        jb.state === "done"
          ? `You finished a job for Sheamus in the background: "${clean(jb.goal, 200)}". What you found: ${clean(jb.result, 900)}. Tell him the gist in one or two short sentences, and that the whole answer is in Mind in the menu.`
          : `A job you were doing for Sheamus in the background didn't work out: "${clean(jb.goal, 200)}". Tell him in one short sentence, and that he can try it again from Mind in the menu.`;
      const said = await H.speakUp(cue);
      if (!said)
        R.status(
          jb.state === "done"
            ? `Rosin finished: ${clean(jb.goal, 60)}. See ⋯ → Mind.`
            : `Rosin couldn't finish: ${clean(jb.goal, 60)}.`,
        );
      refresh();
    } catch {
    } finally {
      jobBusy = false;
    }
  }

  function due() {
    remind().catch(() => {});
    drawPing();
    jobsDone();
    followUp();
  }

  // --- ⋯ -> Mind ---
  const panel = el("div", "tray");
  panel.id = "mind";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Rosin's mind");
  const controls = document.getElementById("controls"),
    sayEl = document.getElementById("say");
  if (controls) {
    controls.insertBefore(panel, sayEl);
    controls.insertBefore(ping, sayEl);
  }
  const btn = btnOf("Mind");
  btn.id = "btn-mind";
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "mind");
  H.quick.append(btn);
  btn.addEventListener("click", () => {
    const open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) {
      for (const id of ["more", "changes", "compass"]) {
        // one tray at a time keeps a phone screen usable
        const t = document.getElementById(id);
        if (t && !t.hidden) {
          t.hidden = true;
          document.querySelector(`[aria-controls="${id}"]`)?.setAttribute("aria-expanded", "false");
        }
      }
      refresh();
    }
    draw();
    H.fit();
  });

  const tabs = [
    ["memory", "Memory"],
    ["fixes", "Corrections"],
    ["remind", "Reminders"],
    ["todo", "To-do"],
    ["jobs", "Jobs"],
    ["settings", "Settings"],
  ];
  let tab = store.get("mind.tab", "memory");
  if (!tabs.some(([k]) => k === tab)) tab = "memory";
  const tabRow = el("div", "mind-tabs");
  tabRow.setAttribute("role", "tablist");
  const tabBtns = {};
  for (const [k, label] of tabs) {
    const b = btnOf(label, "mind-tab");
    b.setAttribute("role", "tab");
    tabBtns[k] = b;
    b.addEventListener("click", () => {
      tab = k;
      store.set("mind.tab", k);
      draw(true);
      panel.scrollTop = 0;
    });
    tabRow.append(b);
  }
  const note = el("p", "mind-note"),
    body = el("div", "mind-body");
  const closeBtn = btnOf("Close", "mind-close");
  closeBtn.addEventListener("click", () => {
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    H.fit();
    btn.focus();
  });
  panel.append(tabRow, note, body, closeBtn);

  const row = (main, ...btns) => {
    const r = el("div", "mind-row");
    r.append(main, ...btns);
    return r;
  };
  const addForm = (placeholder, label, onAdd, extra = []) => {
    const f = el("form", "mind-add");
    const inp = Object.assign(document.createElement("input"), {
      type: "text",
      placeholder,
      maxLength: 240,
      enterKeyHint: "done",
    });
    inp.setAttribute("aria-label", placeholder);
    const go = btnOf(label, "mind-go");
    go.type = "submit";
    f.append(inp, ...extra, go);
    const add = act(async () => {
      const v = inp.value.trim();
      if (!v) return;
      await onAdd(v);
      inp.value = "";
    });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      add({ currentTarget: go });
    });
    return f;
  };
  const x = (label, onTap) => {
    const b = btnOf("✕", "mind-x");
    b.setAttribute("aria-label", label);
    b.addEventListener("click", act(onTap));
    return b;
  };
  const empty = (t) => el("p", "mind-dim", t);

  function drawMemory() {
    const notes = D.notes
      .filter((n) => n.about === "sheamus")
      .slice()
      .reverse();
    const out = [addForm("Something Rosin should remember", "Remember", (v) => change("note", { text: v }))];
    if (!notes.length)
      out.push(
        empty(
          'Nothing yet. Tell Rosin about yourself, or say "remember that…". It also notes things from your chats once they go quiet.',
        ),
      );
    for (const n of notes) {
      const main = el("div", "mind-main");
      const t = el("span", "mind-text", n.text);
      const tags = el(
        "span",
        "mind-tags",
        [n.from === "noticed" ? "noticed" : "you said", n.private ? "private" : ""].filter(Boolean).join(" · "),
      );
      main.append(t, tags);
      const edit = btnOf("Edit", "mind-small");
      edit.setAttribute("aria-label", "Edit: " + n.text);
      edit.addEventListener(
        "click",
        act(async () => {
          const v = prompt("Fix this note", n.text);
          if (v && v.trim() && v.trim() !== n.text) await change("edit", { id: n.id, text: v.trim() });
        }),
      );
      const priv = btnOf(n.private ? "Public" : "Private", "mind-small");
      priv.setAttribute("aria-label", (n.private ? "Allow on stream: " : "Keep off stream: ") + n.text);
      priv.addEventListener(
        "click",
        act(() => change("edit", { id: n.id, text: n.text, private: !n.private })),
      );
      out.push(
        row(
          main,
          edit,
          priv,
          x("Forget: " + n.text, () => change("forget", { id: n.id })),
        ),
      );
    }
    const fol = D.follow.filter((f) => !f.done);
    if (fol.length) {
      out.push(el("b", "mind-head", "Rosin will ask you"));
      for (const f of fol)
        out.push(
          row(
            el(
              "span",
              "mind-text",
              `${f.ask} (from ${new Date(f.after + "T12:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })})`,
            ),
            x("Don't ask: " + f.ask, () => change("follow", { id: f.id, drop: true })),
          ),
        );
    }
    return out;
  }
  function drawFixes() {
    const out = [];
    if (gateOld || fixOld)
      out.push(
        empty(
          "Corrections stay on this device until the laptop's gate has its update. Then they move to the laptop and every device uses them.",
        ),
      );
    // how a word is said
    const sayForm = el("form", "mind-add");
    const w = Object.assign(document.createElement("input"), {
      type: "text",
      placeholder: "Word, like Pokemon",
      maxLength: 40,
      enterKeyHint: "next",
    });
    const sd = Object.assign(document.createElement("input"), {
      type: "text",
      placeholder: "Sounds like, like pokey mon",
      maxLength: 60,
      enterKeyHint: "done",
    });
    w.setAttribute("aria-label", "Word");
    sd.setAttribute("aria-label", "How it sounds");
    const hearNew = btnOf("Hear", "mind-small");
    hearNew.setAttribute("aria-label", "Hear how it would sound");
    hearNew.addEventListener("click", () => {
      const v = sd.value.trim();
      if (v) H.speak(v);
    });
    const go = btnOf("Save", "mind-go");
    go.type = "submit";
    sayForm.append(w, sd, hearNew, go);
    const addSay = act(async () => {
      if (!w.value.trim() || !sd.value.trim()) throw new Error("Fill in the word and how it sounds.");
      await change("fix", { word: w.value.trim(), say: sd.value.trim() });
      w.value = "";
      sd.value = "";
    });
    sayForm.addEventListener("submit", (e) => {
      e.preventDefault();
      addSay({ currentTarget: go });
    });
    out.push(el("b", "mind-head", "How Rosin says words"), sayForm);
    const hear = (word) => {
      const b = btnOf("Hear", "mind-small");
      b.setAttribute("aria-label", "Hear Rosin say " + word);
      b.addEventListener("click", () => H.speak(word));
      return b;
    };
    const says = sayFixes().slice().reverse();
    const hasPoke = says.some((f) => /^pok[eé]mon$/i.test(f.word));
    for (const f of says) {
      const main = el("div", "mind-main");
      main.append(el("span", "mind-text", `${f.word} → “${f.say}”`), el("span", "mind-tags", "you said"));
      const edit = btnOf("Edit", "mind-small");
      edit.setAttribute("aria-label", "Edit how Rosin says " + f.word);
      edit.addEventListener(
        "click",
        act(async () => {
          const v = prompt(`How should Rosin say "${f.word}"?`, f.say);
          if (v && v.trim() && v.trim() !== f.say) await change("fix", { id: f.id, say: v.trim() });
        }),
      );
      out.push(
        row(
          main,
          hear(f.word),
          edit,
          x("Remove: " + f.word, () => change("fix", { id: f.id, drop: true })),
        ),
      );
    }
    if (!hasPoke) {
      const main = el("div", "mind-main");
      main.append(
        el("span", "mind-text", "Pokemon → “pokey mon”"),
        el("span", "mind-tags", "built in · add your own for Pokemon to change it"),
      );
      out.push(row(main, hear("Pokemon")));
    }
    if (!says.length)
      out.push(
        empty(
          'Tell Rosin "X is pronounced Y" any time, by voice or typing, and it\'s saved here. Only the voice changes: subtitles and chat keep the normal spelling.',
        ),
      );
    // everything else I've corrected
    out.push(
      el("b", "mind-head", "Other corrections"),
      addForm("What Rosin got wrong, and what's right", "Save", (v) => change("fix", { text: v })),
    );
    const rules = (D.fixes || [])
      .filter((f) => f.kind === "rule")
      .slice()
      .reverse();
    if (!rules.length)
      out.push(
        empty(
          "Nothing yet. When you tell Rosin it got a fact, a name or how it acts wrong, it says it's got it and the fix shows here. Rosin follows these in every reply, on every device.",
        ),
      );
    for (const f of rules) {
      const main = el("div", "mind-main");
      main.append(
        el("span", "mind-text", f.text),
        el("span", "mind-tags", f.private ? "you said · private" : "you said"),
      );
      const edit = btnOf("Edit", "mind-small");
      edit.setAttribute("aria-label", "Edit: " + f.text);
      edit.addEventListener(
        "click",
        act(async () => {
          const v = prompt("Fix this correction", f.text);
          if (v && v.trim() && v.trim() !== f.text) await change("fix", { id: f.id, text: v.trim() });
        }),
      );
      const priv = btnOf(f.private ? "Public" : "Private", "mind-small");
      priv.setAttribute("aria-label", (f.private ? "Allow on stream: " : "Keep off stream: ") + f.text);
      priv.addEventListener(
        "click",
        act(() => change("fix", { id: f.id, private: !f.private })),
      );
      out.push(
        row(
          main,
          edit,
          priv,
          x("Remove: " + f.text, () => change("fix", { id: f.id, drop: true })),
        ),
      );
    }
    return out;
  }
  function drawRemind() {
    const when = Object.assign(document.createElement("input"), { type: "datetime-local" });
    when.setAttribute("aria-label", "When");
    const d = new Date(Date.now() + HOUR);
    d.setSeconds(0, 0);
    when.value = new Date(d.getTime() - d.getTimezoneOffset() * MIN).toISOString().slice(0, 16);
    const rep = document.createElement("select");
    rep.setAttribute("aria-label", "Repeat");
    rep.append(new Option("Once", ""), new Option("Every day", "day"), new Option("Every week", "week"));
    const out = [
      addForm(
        "Remind me to…",
        "Set",
        async (v) => {
          const at = new Date(when.value).getTime();
          if (!Number.isFinite(at)) throw new Error("Pick a time first.");
          await change("remind", { text: v, at, repeat: rep.value });
        },
        [when, rep],
      ),
    ];
    if (!D.reminders.length) out.push(empty('No reminders. Say "remind me in 20 minutes to…" or set one here.'));
    for (const r of D.reminders)
      out.push(
        row(
          el(
            "span",
            "mind-text",
            `${r.text} · ${r.said ? "waiting for Done" : timeOf(r.at)}${r.repeat ? " · every " + r.repeat : ""}`,
          ),
          x("Delete reminder: " + r.text, () => change("remind", { id: r.id, drop: true })),
        ),
      );
    return out;
  }
  function drawTodo() {
    const out = [addForm("Add to my list", "Add", (v) => change("todo", { text: v }))];
    const list = D.todos.slice().sort((a, b) => a.done - b.done || a.at - b.at);
    if (!list.length) out.push(empty('Your list is empty. Say "add … to my list" or type it here.'));
    for (const t of list) {
      const lab = el("label", "mind-check" + (t.done ? " done" : ""));
      const c = Object.assign(document.createElement("input"), { type: "checkbox", checked: !!t.done });
      c.addEventListener(
        "change",
        act(() => change("todo", { id: t.id, done: c.checked })),
      );
      lab.append(c, " " + t.text);
      out.push(
        row(
          lab,
          x("Remove: " + t.text, () => change("todo", { id: t.id, drop: true })),
        ),
      );
    }
    return out;
  }
  function drawJobs() {
    if (gateOld) return [empty("Jobs run on the laptop, so they need its gate update first.")];
    const out = [
      addForm("Give Rosin a job, like: find three capture cards under $150", "Start", (v) =>
        change("job", { goal: v }),
      ),
    ];
    const list = D.jobs.slice().reverse();
    if (!list.length)
      out.push(
        empty(
          "No jobs yet. Ask Rosin to look into something, or start one here. It searches and reads the web on its own (never buys, posts or signs in) and tells you when it's done.",
        ),
      );
    for (const j of list) {
      const box = el("div", "mind-job " + j.state);
      const head = el("div", "mind-job-head");
      head.append(
        el("b", "", clean(j.goal, 200)),
        el(
          "span",
          "mind-tags",
          {
            queued: "waiting its turn",
            working: "working…",
            done: "done",
            failed: "didn't finish",
            stopped: "stopped",
            refused: "turned down",
          }[j.state] || j.state,
        ),
      );
      box.append(head);
      if (j.viewer)
        box.append(
          el(
            "p",
            "mind-dim",
            `For ${clean(j.viewer.user || j.viewer.login, 40)}, from the Give Rosin a job redeem. Stopping or removing it gives them the points back.`,
          ),
        );
      if (j.state === "working" || j.state === "queued") box.append(el("p", "mind-dim", j.step || ""));
      if (j.result) box.append(el("p", "mind-result", j.result));
      else if (j.state === "failed" || j.state === "refused") box.append(el("p", "mind-dim", j.step || ""));
      if (j.steps?.length && j.state !== "queued") {
        const d = el("details");
        d.append(el("summary", "", "What it did"), ...j.steps.map((s) => el("div", "mind-dim", s)));
        box.append(d);
      }
      const btns = el("div", "mind-job-btns");
      if (j.state === "working" || j.state === "queued") {
        const s = btnOf("Stop", "mind-small");
        s.addEventListener(
          "click",
          act(() => change("job", { id: j.id, stop: true })),
        );
        btns.append(s);
      }
      if (!j.viewer && (j.state === "failed" || j.state === "stopped")) {
        const t = btnOf("Try again", "mind-small");
        t.addEventListener(
          "click",
          act(() => change("job", { goal: j.goal })),
        );
        btns.append(t);
      }
      if (j.result) {
        const c = btnOf("Copy", "mind-small");
        c.addEventListener(
          "click",
          act(() => H.copy(j.result)),
        );
        btns.append(c);
      }
      const rm = btnOf("Remove", "mind-small");
      rm.addEventListener(
        "click",
        act(() => change("job", { id: j.id, drop: true })),
      );
      btns.append(rm);
      box.append(btns);
      out.push(box);
    }
    return out;
  }
  function drawSettings() {
    const mk = (label, k, hint) => {
      const [w, c] = H.check(label);
      c.checked = !!M[k];
      c.addEventListener("change", () => {
        M[k] = c.checked;
        save(k);
        H.syncSettings?.();
        draw();
      });
      const box = el("div", "mind-set");
      box.append(w, el("p", "mind-dim", hint));
      return box;
    };
    return [
      mk(
        "Remember me",
        "on",
        "Rosin keeps a notebook about you, shared by your devices on your laptop, and uses it when you talk. Off: it forgets nothing it already has, it just stops using it, and reminders, to-dos and jobs pause.",
      ),
      mk(
        "Learn from our chats",
        "learn",
        'When a chat with you goes quiet, the laptop reads it and notes what\'s worth keeping, marked "noticed". Only your own chats with Rosin, never Twitch chat.',
      ),
      mk(
        "Ask how things went, and be curious",
        "follow",
        "Rosin asks about something you mentioned once it's happened, when you're around and it's quiet, at most every half hour, and its small talk can turn to what it knows about you.",
      ),
      el(
        "p",
        "mind-dim",
        "Private notes (family, health, money, home) never come up while Rosin can be heard on stream. Rosin doesn't keep passwords, keys or card numbers.",
      ),
    ];
  }
  function draw(force) {
    if (panel.hidden) return;
    for (const [k] of tabs) {
      tabBtns[k].setAttribute("aria-selected", String(k === tab));
      tabBtns[k].classList.toggle("on", k === tab);
    }
    const n = D.notes.filter((x) => x.about === "sheamus").length,
      busy = D.busy || {};
    note.textContent = gateOld
      ? "The laptop's gate needs its update for the shared notebook. Until then notes, reminders and to-dos stay on this device, and jobs and learning wait."
      : lastErr && !loaded
        ? lastErr
        : !M.on
          ? "Rosin's memory is off (Settings)."
          : `${n} note${n === 1 ? "" : "s"}${busy.digest ? " · learning from your last chat…" : ""}${busy.job ? " · working on a job…" : ""}`;
    const keep =
      panel.contains(document.activeElement) &&
      document.activeElement.matches("input[type=text], input[type=datetime-local], select")
        ? document.activeElement
        : null;
    if (keep && !force) return; // a refresh doesn't redraw under my typing
    body.replaceChildren(
      ...{
        memory: drawMemory,
        fixes: drawFixes,
        remind: drawRemind,
        todo: drawTodo,
        jobs: drawJobs,
        settings: drawSettings,
      }[tab](),
    );
  }

  // --- keeping it fresh ---
  H.tick(10 * SEC, () => {
    if (loaded && M.on) due();
  });
  H.tick(30 * SEC, () => {
    if (H.ready() || gateOld) refresh();
    digest();
  });
  H.tick(5 * SEC, () => {
    if (!panel.hidden && D.jobs.some((j) => j.state === "working" || j.state === "queued")) refresh();
  });
  window.addEventListener("rosin-synced", (e) => {
    const k = e.detail?.k || "";
    if (k.startsWith("mind.")) {
      const s = k.slice(5);
      if (s in M) M[s] = store.get(k, M[s]);
      draw();
    }
  });
  H.later(2000, refresh);
  B.mind = {
    refresh,
    state: () => ({ ...D, gateOld, settings: { ...M } }),
    open: () => {
      if (panel.hidden) btn.click();
    },
    relevantNotes,
    whenFrom,
    _run: { digest, followUp, due, jobsDone, fastFix },
  };
})();
