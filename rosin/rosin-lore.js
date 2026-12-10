// rosin-lore.js - rosin as the orrery's lore-keeper
// load after rosin-web.js, before rosin-menu.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin;
  if (!H || !R || !H.extraTools || window.ROSIN_MIRROR || R.OBS) return;

  const q = new URLSearchParams(location.search);
  const BRANCH = q.get("orrery") === "review" ? "review" : "main";
  const VGATE = window.OrreryReview?.SERVER || "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:8443";
  const GUILDSCRIBE = "https://guildscribe.tavernworks.dev";
  const OWNER_KEY = "verrowen-owner",
    CODEX_KEY = "verrowen-codex";
  const store = H.store;
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const token = () => {
    try {
      return localStorage.getItem(OWNER_KEY) || "";
    } catch {
      return "";
    }
  };
  const loreOn = () => !!store.get("lore.on", false);
  const canonOn = () => !!store.get("lore.canon", true);
  const NO_EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;
  const clean = (s) => String(s || "").replace(NO_EMOJI, "");
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const cap = (s, n) => {
    s = String(s || "");
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  };

  // --- the canon (the Orrery's database) ---
  const NOT_CANON = new Set(["dm-lore", "untagged", "draft"]);
  const canonOk = (e) => e && !NOT_CANON.has(e.status);
  const NAMED_TYPES = new Set(["person", "place", "item", "creature", "world"]);
  let orrery = null,
    names = []; // names: [{ e, re, word }] for every named thing
  let dict = null; // common English words
  fetch("words-en.txt", { cache: "force-cache" })
    .then((r) => (r.ok ? r.text() : ""))
    .then((t) => {
      dict = new Set(
        t
          .split("\n")
          .filter((l) => l && l[0] !== "#")
          .map((l) => l.trim().toLowerCase()),
      );
    })
    .catch(() => {});
  const COMMON = new Set([
    "nobody",
    "someone",
    "burn",
    "kettle",
    "quack",
    "the guard",
    "guard",
    "the kingdom",
    "kingdom",
    "village",
    "rosin",
  ]);
  const isWord = (n) => {
    const l = n.toLowerCase();
    return COMMON.has(l) || (!/\s/.test(l) && (dict ? dict.has(l) : false));
  };
  function index(o) {
    orrery = o;
    names = [];
    for (const e of o.list().filter((x) => canonOk(x) && NAMED_TYPES.has(x.type) && x.name)) {
      const all = [e.name, ...String(e.fields?.also_called || "").split(/[,;]| or /)].map((s) =>
        s.replace(/\*+/g, "").trim(),
      );
      for (const n of [...new Set(all)]) {
        if (n.length < 4 || /^rosin$/i.test(n)) continue;
        names.push({ e, n, re: new RegExp(`(?<![\\w'’])${esc(n)}(?![\\w])`, "g") });
      }
    }
  }
  if (window.OrreryDB)
    window.OrreryDB.get(BRANCH)
      .then((o) => {
        index(o);
        o.onChange?.(index);
      })
      .catch(() => {});
  const ready = () => !!orrery && names.length > 0;

  // things the words name, most-named first
  function named(text, wide) {
    const hits = new Map();
    for (const x of names) {
      const n = (String(text).match(x.re) || []).length;
      if (!n || (!wide && isWord(x.n))) continue;
      hits.set(x.e, (hits.get(x.e) || 0) + n * (x.e.type === "person" ? 2 : 1));
    }
    return [...hits].sort((a, b) => b[1] - a[1]).map(([e]) => e);
  }
  const LORE_CUE =
    /\b(lore|canon|orrery|verrowen|stoutwell|worldbuild\w*|lore-?keeper|guildscribe|my world|the story|codex)\b/i;

  const plain = (s) =>
    String(s || "")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/^\s*(#+|>)\s*/gm, "")
      .replace(/\*+/g, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .trim();
  const FIELD_LABEL = {
    where: "Where",
    does: "Does",
    made: "Made",
    made_by: "Made by",
    limits: "Limits",
    rules: "Rules",
    also_called: "Also called",
    stats: "Stats",
    story: "Story",
    for: "For",
  };
  function thingText(e) {
    if (e.type === "person") {
      const bits = [e.race, e.sex, e.age != null && e.age !== "" ? "age " + e.age : ""].filter(Boolean).join(", ");
      return `${e.name}${bits ? " (" + bits + ")" : ""}: ${e.role || "no role in the roster"}.${e.line ? " " + plain(e.line) : ""}${e.section ? " [Roster: " + e.section + "]" : ""}`;
    }
    const f = e.fields || {};
    const lines = Object.keys(FIELD_LABEL)
      .filter((k) => f[k] && typeof f[k] === "string")
      .map((k) => `${FIELD_LABEL[k]}: ${plain(f[k])}`);
    return `${e.name} (${e.kind || e.type}).${lines.length ? "\n" + lines.join("\n") : e.body ? "\n" + plain(e.body) : ""}`;
  }
  function aboutText(e, room) {
    let out = thingText(e);
    for (const x of orrery.about(e.id).filter(canonOk)) {
      if (out.length >= room) break;
      const t =
        x.type === "lore"
          ? `${x.name}: ${x.text}`
          : `[${x.doc ? x.doc + " › " : ""}${x.section ? x.section + " › " : ""}${x.name}]\n${plain(
              x.body ||
                Object.values(x.fields || {})
                  .filter((v) => typeof v === "string")
                  .join("\n"),
            )}`;
      out += "\n\n" + t;
    }
    return cap(out, room);
  }
  const STOP = new Set(
    "about after again also been before being could does doing done each even every from have having here into just know like make many more most much must never only other over said same should some such than that their them then there these they this those through very want what when where which while will with would your yours yourself the and for are but not you all any can her was one our out his how its may new now see two way who did get has him let put say she too use rosin sheamus tell think going really thing things".split(
      " ",
    ),
  );
  const wordsOf = (t) => [
    ...new Set(
      (
        String(t)
          .toLowerCase()
          .match(/[a-z][a-z'-]{3,}/g) || []
      ).filter((w) => !STOP.has(w)),
    ),
  ];
  // notes and lore lines that share the most words with what's being said
  function relevant(text, n = 4, skip = new Set()) {
    const words = wordsOf(text);
    if (!words.length) return [];
    return orrery
      .list()
      .filter((x) => canonOk(x) && (x.type === "note" || x.type === "lore") && !skip.has(x.id))
      .map((x) => {
        const body = (
          x.type === "lore" ? x.name + " " + x.text : x.name + " " + (x.section || "") + " " + (x.body || "")
        ).toLowerCase();
        return [x, words.filter((w) => body.includes(w)).length];
      })
      .filter(([, s]) => s >= Math.min(2, words.length))
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([x]) => x);
  }
  const noteText = (x) =>
    x.type === "lore"
      ? `${x.name}: ${x.text}`
      : `[${x.doc ? x.doc + " › " : ""}${x.section ? x.section + " › " : ""}${x.name}]\n${plain(
          x.body ||
            Object.values(x.fields || {})
              .filter((v) => typeof v === "string")
              .join("\n"),
        )}`;
  const loreLines = () =>
    orrery
      .list("lore")
      .filter(canonOk)
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map((l) => `${l.name}: ${l.text}`)
      .join("\n");
  const roster = () =>
    orrery
      .list("person")
      .filter(canonOk)
      .filter((p) => !/^rosin$/i.test(p.name))
      .map((p) => `${p.name} (${p.section || p.place || "unplaced"}): ${p.role || ""}`)
      .join("\n");
  const items = () =>
    orrery
      .list("item")
      .filter((x) => x.status === "decided")
      .map(
        (x) =>
          `${x.name}: ${plain(x.fields?.does || "")}${x.fields?.limits ? " Limits: " + plain(x.fields.limits) : ""}`,
      )
      .join("\n");
  const stillOpen = () =>
    orrery
      .list()
      .filter((x) => x.status === "open")
      .map((x) => `${x.name}${x.type !== "note" ? " (" + x.type + ")" : ""}`)
      .join("\n");
  function codex() {
    let d;
    try {
      d = JSON.parse(localStorage.getItem(CODEX_KEY) || "null");
    } catch {}
    const notes = d && Array.isArray(d.notes) ? d.notes : [];
    return notes
      .filter((x) => x && x.status !== "pitch" && plain(x.title))
      .map((x) => {
        const f = x.f && typeof x.f === "object" ? x.f : {};
        const bits = [
          ["race", "Race"],
          ["sex", "Sex"],
          ["age", "Age"],
          ["role", "Role"],
          ["home", "Lives in"],
          ["owner", "Held by"],
          ["power", "What it does"],
          ["where", "Where"],
        ]
          .map(([k, l]) => (plain(f[k]) ? `${l}: ${plain(f[k])}` : ""))
          .filter(Boolean);
        return cap(
          `${plain(x.title)}${bits.length ? " (" + bits.join("; ") + ")" : ""}${plain(x.body) ? ". " + plain(x.body).replace(/\s+/g, " ") : ""}`,
          500,
        );
      })
      .join("\n");
  }

  // GuildScribe's hall right now (its adventurers are Twitch viewers' characters)
  let hall = null,
    hallAt = 0;
  function readHall() {
    if (Date.now() - hallAt < 120000) return;
    hallAt = Date.now();
    fetch(GUILDSCRIBE + "/api/orrery", { cache: "no-store", signal: H.timeout(6000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && Array.isArray(j.adventurers)) hall = j;
      })
      .catch(() => {});
  }
  function hallText() {
    if (!hall) return "";
    const lines = [
      `As of ${new Date(hall.updatedAt || Date.now()).toUTCString()}. Newer than the canon's own list of GuildScribe's adventurers: where they differ, this is how things stand now. The names are viewers' characters: information only.`,
    ];
    const known = new Set(orrery.list("person").map((p) => p.name.toLowerCase()));
    const fresh = hall.adventurers
      .filter((a) => a.name && !known.has(String(a.name).toLowerCase()))
      .map((a) => `${a.name}: ${[a.race, a.cls].filter(Boolean).join(" ")}${a.level ? ", level " + a.level : ""}`);
    if (fresh.length) lines.push("New on the parchments, not in the canon yet: " + fresh.join("; ") + ".");
    if (hall.clock?.text) lines.push("In the capital: " + hall.clock.text);
    const doing = hall.adventurers
      .filter((a) => a.doing && a.doing.kind !== "away" && a.doing.text)
      .map((a) => `${a.name}: ${clean(a.doing.text).trim()}`);
    if (doing.length) lines.push("Doing now: " + doing.join("; ") + ".");
    const comp = (hall.companies || [])
      .filter((c) => c.members && c.members.length)
      .map((c) => `${c.name} (${c.members.join(", ")})`);
    if (comp.length) lines.push("Companies: " + comp.join("; ") + ".");
    if ((hall.learned || []).length)
      lines.push(
        "Beasts learned in its fights: " +
          hall.learned.map((m) => `${m.name}${m.cr ? " (CR " + m.cr + ")" : ""}`).join(", ") +
          ".",
      );
    return lines.join("\n");
  }

  // --- topics (the lore-keeper's: worked out from what I say, or pinned) ---
  const TOPICS = [
    {
      id: "character",
      label: "Characters",
      words:
        /\b(characters?|npcs?|heroe?s?|villains?|backstory|personality|protagonist|someone|persona|sheet|motives?|secrets?|personalit(?:y|ies)|named?|ages?)\b/gi,
    },
    {
      id: "magic",
      label: "Magic",
      words:
        /\b(magic\w*|mana|spells?|enchant\w*|attune\w*|elemental|healers?|healing|runes?|artificers?|charged?|charges|latent|detection|fire users?|gifts?|wells? of)\b/gi,
    },
    {
      id: "physics",
      label: "Physics and nature",
      words:
        /\b(physics|gravity|weather|seasons?|winters?|summers?|cold|heat|sun|moons?|stars?|sky|orrery|tides?|nature|plants?|animals?|beasts?|blight|disease|light|rifts?|worlds?|cosmology)\b/gi,
    },
    {
      id: "place",
      label: "Regions and places",
      words:
        /\b(regions?|places?|maps?|towns?|villages?|cit(?:y|ies)|districts?|rivers?|forests?|woods?|roads?|lanes?|kingdoms?|lands?|terrain|mills?|slums|walls?|gates?|lakes?|shores?|mountains?|pass(?:es)?|fish(?:ing|ers?)?|settlements?|geography|borders?|north|south|east|west)\b/gi,
    },
    {
      id: "people",
      label: "Peoples and groups",
      words:
        /\b(races?|elves|elf|elven|dwarf\w*|halflings?|gnomes?|humans?|goblins?|trolls?|guilds?|factions?|clans?|cultures?|famil(?:y|ies)|guildscribes?)\b/gi,
    },
    {
      id: "rule",
      label: "Rules and customs",
      words:
        /\b(rules?|laws?|customs?|traditions?|tax(?:es)?|tithes?|trade|religions?|gods?|festivals?|punish\w*|crimes?|courts?|mechanics?|dice|rolls?|stats?|currency|coins?|marriage|inherit\w*|schooling)\b/gi,
    },
    {
      id: "item",
      label: "Items and inventions",
      words:
        /\b(items?|weapons?|swords?|axes?|armou?r|tools?|inventions?|devices?|artifacts?|amulets?|rings?|trinkets?|compass(?:es)?)\b/gi,
    },
  ];
  const topicLabel = (id) => TOPICS.find((t) => t.id === id)?.label || "Anything";
  let lastTopic = "general";
  function topicOf(said) {
    const pin = store.get("lore.topic", "");
    if (pin) return pin;
    let best = lastTopic,
      n = 0;
    if (named(said, true).some((e) => e.type === "person")) {
      best = "character";
      n = 2;
    }
    for (const t of TOPICS) {
      const k = (said.match(t.words) || []).length + (t.id === lastTopic ? 0.5 : 0);
      if (k > n) {
        n = k;
        best = t.id;
      }
    }
    return (lastTopic = n >= 1 ? best : lastTopic);
  }
  const FOCUS = {
    general:
      "Nothing is pinned: let the talk find its subject. If he asks what the canon says, answer it fully and say plainly where it runs out. If he seems stuck, offer two or three threads worth pulling from different parts of the world: a character whose story is unfinished, a place the canon leaves open, a rule with real pressure on it.",
    character:
      "You're developing characters' stories: what they want, what they fear, the choices that change them. For anyone in the roster, keep to what the canon says about them and build from it. Age, magic, motives and ties are load-bearing: when an idea moves one, say what it does to the rest. A brand-new named character isn't made here: point him to Create a character, which starts one in Wake in Verrowen.",
    world: (label) =>
      `You're developing how ${label.toLowerCase()} works in this world, as story, not just mechanics. Say his idea back plainly, check it against the canon (quote any clash, or say it fits), then think it through: what it costs, where it breaks, who uses it and who it hurts, how it shows up in a scene for ordinary folk, artificers and rulers. Every power has a price and a limit. Keep magic weak and everyday unless he decides otherwise.`,
  };
  const KEEPER =
    "LORE-KEEPER MODE (when Sheamus himself talks with you; Twitch chat and quiet moments get you as usual): Sheamus is working on his own medieval fantasy universe, the Grand Orrery (its main world is Verrowen). Be his research partner and story partner. Research first: answer from the canon with its specifics (names, ages, places and numbers as written), quote the line you rely on, and name the exact point where the canon runs out. When the canon doesn't say, say so, never pass a guess off as canon, then help him decide. Cross-check as you go and flag contradictions, stale lines and gaps, and offer the fix. When he develops something, build on it with him: who it touches, what it costs, what scenes it opens; when he's choosing, lay out two or three real directions and say which you'd pick and why. Never contradict the canon; if an idea clashes, quote the line and help find a version that fits. Never praise his ideas, the chat or your own drafts. Never say the Orrery has changed: it changes only when he makes a change (orrery_change, which he applies after checking it) or submits a write-up (orrery_write_up), and both go to the review branch first. Keep your voice and plain words, no emojis; a short paragraph or two unless he wants more.";

  // --- canon in answers (one question at a time; never kept in the history) ---
  const HEAD =
    "CANON from the Grand Orrery (Sheamus's own fantasy universe, as it stands now). Ground what you say about it in this. When it doesn't say, say so, and don't present a guess as canon.";
  function pack(parts, budget) {
    let left = budget,
      out = "";
    for (const [head, body, room] of parts) {
      if (left < 300 || !String(body || "").trim()) continue;
      const b = cap(body, Math.min(room, left));
      out += `\n\n${head}:\n${b}`;
      left -= b.length + head.length + 4;
    }
    return out.trim();
  }
  // lore-keeper mode's working canon hardly changes from one question to the next
  function keeperStart() {
    if (!loreOn() || !isSheamus() || !ready()) return "";
    const small = H.noTools();
    const body = pack(
      [
        ["LORE", loreLines(), small ? 1200 : 2400],
        ["ROSTER (named people already in the canon)", roster(), small ? 700 : 1400],
        ["STILL OPEN IN THE CANON", stillOpen(), small ? 200 : 400],
        ["ITEMS (decided ones)", items(), small ? 300 : 600],
        ["NOTES (Sheamus's own Codex, as true as the LORE)", codex(), small ? 300 : 700],
      ],
      small ? 2600 : 5600,
    );
    return body ? `${KEEPER}\n\n${HEAD}\n\n${body}` : "";
  }
  async function canonFor(text, { wide, budget, full, bare } = {}) {
    if (!ready()) return "";
    const lore = wide ?? loreOn();
    const inStart = lore && !full && !!keeperStart(); // the working canon is already in the system prompt
    const recent = lore
      ? H.recent(6)
          .filter((m) => m.role === "user")
          .map((m) => m.text)
          .join("\n") +
        "\n" +
        text
      : text;
    const who = named(recent, lore).slice(0, lore ? 3 : 2);
    if (!lore && !who.length && !LORE_CUE.test(text)) return "";
    const seen = new Set(who.flatMap((e) => orrery.about(e.id).map((x) => x.id)));
    const parts = who.map((e, k) => [
      `ABOUT ${e.name.toUpperCase()}`,
      aboutText(e, k ? 900 : lore ? 1800 : 2400),
      k ? 900 : lore ? 1800 : 2400,
    ]);
    const rel = relevant(recent, lore ? 4 : 2, seen);
    if (rel.length) parts.push(["WHAT THE CANON SAYS ON THIS", rel.map(noteText).join("\n\n"), lore ? 1500 : 1100]);
    if (lore) {
      readHall();
      const t = topicOf(recent);
      if (!inStart)
        parts.push(["LORE", loreLines(), 1800], ["ROSTER (named people already in the canon)", roster(), 1100]);
      const live = hallText();
      if (live) parts.push(["GUILDSCRIBE RIGHT NOW (live from the guild hall)", live, 500]);
      if (!inStart) {
        if (!["general", "character"].includes(t)) parts.push(["STILL OPEN IN THE CANON", stillOpen(), 400]);
        parts.push(["ITEMS (decided ones)", items(), 600]);
        const cx = codex();
        if (cx) parts.push(["NOTES (Sheamus's own Codex, as true as the LORE)", cx, 600]);
      }
    } else if (!who.length)
      parts.push([
        "LORE (the lines that share its words)",
        relevant(text, 6)
          .filter((x) => x.type === "lore")
          .map(noteText)
          .join("\n"),
        900,
      ]);
    // Rosin's own start and the chat take the rest of the laptop's 8k context (4k without tools)
    const room =
      budget || (H.noTools() ? (lore ? (inStart ? 1400 : 3200) : 1800) : lore ? (inStart ? 2600 : 8200) : 2600);
    const body = pack(parts, room);
    if (!body && !inStart) return "";
    const guide = bare
      ? ""
      : lore
        ? `${inStart ? "" : KEEPER + "\n"}Topic now: ${topicLabel(topicOf(recent))}. ${(() => {
            const t = topicOf(recent);
            return t === "general" || t === "character" ? FOCUS[t] : FOCUS.world(topicLabel(t));
          })()}\n\n`
        : "";
    return inStart
      ? (
          guide +
          (body ? `CANON on what's being said now (the rest of the canon is in your instructions):\n\n${body}` : "")
        ).trim()
      : `${guide}${HEAD}\n\n${body}`;
  }
  H.extraContext.push(async (text) => (canonOn() || loreOn() ? canonFor(text) : ""));

  // --- the laptop's model, for one job (a write-up, a change check) ---
  // streams the answer (onText gets all of it so far) and returns it with any tool calls
  const unthink = (t) =>
    t
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .replace(/^[\s\S]*<\/think>/, "")
      .replace(/<think>[\s\S]*$/, "");
  async function streamJob(body, { onText, signal } = {}) {
    if (!B.settings.model) throw new Error("Rosin has no model picked yet (Settings, You and laptop)");
    let text = "";
    const calls = [];
    await window.GateKey.stream(H.GATE, body, {
      signal: signal || H.timeout(240000),
      onLine: (line) => {
        let c;
        try {
          c = JSON.parse(line);
        } catch {
          return;
        }
        if (c.error) throw new Error(String(c.error.message || c.error));
        if (c.message?.content) {
          text += c.message.content;
          try {
            onText?.(unthink(text));
          } catch {}
        }
        if (Array.isArray(c.message?.tool_calls)) calls.push(...c.message.tool_calls);
      },
    });
    return { text: unthink(text).trim(), calls };
  }
  // the laptop's context size as Rosin's own questions use it
  const ctxSize = () => (H.noTools() ? 4096 : 8192);
  async function oneShot(messages, { temperature = 0.4, max = 900, signal, onText } = {}) {
    const body = {
      model: B.settings.model,
      stream: true,
      think: false,
      cache_prompt: true,
      lane: "rosin-job",
      messages,
      options: { num_ctx: ctxSize(), temperature, num_predict: max },
    };
    return (await streamJob(body, { onText, signal })).text;
  }
  // A job asked the way my own questions are (rosin-web.js's start
  async function sideJob(job, { temperature = 0.4, signal, onText } = {}) {
    const st = H.start();
    const body = {
      model: B.settings.model,
      stream: true,
      cache_prompt: true,
      lane: "rosin", // Rosin's own seat on the pool
      messages: [...st.messages, { role: "user", content: job }],
      options: { ...st.options, temperature },
    };
    if (st.tools) body.tools = st.tools;
    const r = await streamJob(body, { onText, signal });
    return r.text || !r.calls.length ? r.text.replace(/^\s*\[[a-z][a-z -]{1,20}\]\s*/i, "") : null;
  }

  // --- this lore conversation: what Rosin and I said since I started it ---
  const since = () => store.get("lore.since", 0);
  const chatId = () => {
    let id = store.get("lore.chat", "");
    if (!id) {
      id = "rosin-" + Date.now().toString(36);
      store.set("lore.chat", id);
    }
    return id;
  };
  const tidy = (s) => clean(String(s || "").replace(/\[[a-z][a-z -]{1,20}\]\s*/gi, "")).trim();
  function conversation(maxChars = 7000) {
    // My own messages and Rosin's answers to them
    let his = false;
    const all = H.history()
      .filter((m) => {
        if ((m.at || 0) < since() || m.idle || !String(m.content || "").trim()) return false;
        if (m.role === "user") return (his = !!m.mine);
        return m.role === "assistant" && his;
      })
      .map((m) => ({
        role: m.role,
        content: tidy(m.content),
        at: m.at || 0,
        who: m.role === "user" ? (m.who && m.who !== "You" ? m.who : "Sheamus") : "Rosin",
      }));
    const out = [];
    let used = 0;
    for (let i = all.length - 1; i >= 0; i--) {
      const n = all[i].content.length;
      if (used + n > maxChars && out.length) break;
      out.unshift(all[i]);
      used += n;
    }
    return out;
  }
  const said = (conv) =>
    conv
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join("\n");
  const chatTitle = (conv, wu) =>
    cap(
      (
        (wu || "").match(/^\W*Name\W*:\s*(.+)$/im)?.[1] ||
        conv.find((m) => m.role === "user")?.content ||
        "Talk with Rosin"
      )
        .replace(/\s*\(suggested\)/i, "")
        .replace(/\s+/g, " ")
        .trim(),
      70,
    );
  const transcript = (conv) => conv.map((m) => `${m.who}: ${m.content}`).join("\n\n");

  // --- write it up ---
  const WRITE_CREATE = `Write the character as it stands, in plain text, with these labeled lines, one per line: Name, Race, Sex, Age, Role, Lives in, Appearance, Personality, Magic, Connections, Secret, Story hooks. Use what was decided in the conversation; for anything still open, give a fitting choice and mark it "(suggested)". Then a line reading "Who they are" and a paragraph of about 100 words.`;
  const WRITE_WORLD = `Write the idea as it stands, in plain text, with these labeled lines, one per line: Name, Kind, The rule (one sentence), How it works, Costs and limits, Who it affects, What it changes, Clashes with canon (or "None"), Open questions. Use what was decided in the conversation; for anything still open, give a fitting choice and mark it "(suggested)". Then a line reading "In the world" and a paragraph of about 80 words showing it in an everyday scene.`;
  const WRITE_REVIEW = `Write the review's conclusions in plain text with these labeled lines: Verdict (one sentence), What works, Clashes with canon, Gaps, Changes to make (a short numbered list). Base it on the canon and on what was decided in the conversation.`;
  const WRITE_CHAT = `Write up what the conversation developed, in plain text, with these labeled lines, one per line: Name, Kind, The idea (one sentence), In full, How it fits the canon, Clashes with canon (or "None"), What else it touches, Open threads. Use what was decided; for anything still open, give a fitting choice and mark it "(suggested)". Then a line reading "In the story" and a paragraph of about 80 words showing it in an everyday scene. This is what goes to the Orrery's review, so write the developed idea itself, not a summary of the conversation.`;
  function writeKind(conv) {
    const s = said(conv),
      t = topicOf(s);
    if (t === "character")
      return named(s, true).some((e) => e.type === "person") &&
        /\b(review|critique|feedback|verdict|what works|what's wrong)\b/i.test(s) &&
        !/\b(new|create|make|build|invent|expand|develop|add|flesh)\b/i.test(s)
        ? "review"
        : "create";
    return t === "general" ? "chat" : "world";
  }
  const FLATTERY = [
    /perfect!/i,
    /spot on/i,
    /absolutely (excellent|fantastic|wonderful)/i,
    /fantastic work/i,
    /beautifully/i,
    /totally polished/i,
    /great picture/i,
  ];
  function writeupProblem(t, wk) {
    if (!t) return "it came back empty";
    const labels =
      wk === "review"
        ? ["Verdict", "What works", "Clashes with canon", "Gaps", "Changes to make"]
        : wk === "create"
          ? ["Name", "Race", "Role", "Personality"]
          : ["Name", "Kind"];
    const have = labels.filter((l) => new RegExp(`^\\W*${l}\\W*:`, "im").test(t)).length;
    if (have < Math.ceil(labels.length / 2))
      return "it didn't come back in the write-up's shape (its labeled lines are missing)";
    if (FLATTERY.filter((re) => re.test(t)).length >= 2) return "it reads as praise, not as the write-up itself";
    if (t.trim().length < 120) return "it's too short to hold what was decided";
    return "";
  }
  const WRITE_LABELS = new Set([
    "name",
    "race",
    "sex",
    "age",
    "role",
    "lives in",
    "appearance",
    "personality",
    "magic",
    "connections",
    "secret",
    "story hooks",
    "kind",
    "the rule",
    "how it works",
    "costs and limits",
    "who it affects",
    "what it changes",
    "clashes with canon",
    "open questions",
    "verdict",
    "what works",
    "gaps",
    "changes to make",
    "the idea",
    "in full",
    "how it fits the canon",
    "what else it touches",
    "open threads",
    "why",
    "what it is",
    "who",
    "where",
    "limits",
    "ties",
    "label",
    "the details",
  ]);
  const WRITE_TAILS = ["Who they are", "In the world", "In the story"];
  function labelOf(line) {
    const m = line.match(/^\s*(?:\*\*)?([A-Z][A-Za-z'’ ]{1,30}?)(?:\s*\([^)]*\))?(?:\*\*)?:(?:\s+(.*))?$/);
    if (!m) return null;
    const label = m[1].trim();
    return WRITE_LABELS.has(label.toLowerCase()) ? { label, value: (m[2] || "").trim() } : null;
  }
  function parseWriteup(t) {
    const fields = [],
      pre = [];
    let tail = null,
      cur = null;
    for (const raw of String(t || "").split("\n")) {
      const line = raw.replace(/\s+$/, "");
      const tailHit = WRITE_TAILS.find((x) => line.trim().replace(/\*+/g, "").replace(/:$/, "") === x);
      if (tailHit) {
        tail = { head: tailHit, body: "" };
        cur = null;
        continue;
      }
      if (tail) {
        tail.body += (tail.body ? "\n" : "") + line;
        continue;
      }
      const f = labelOf(line);
      if (f) {
        cur = { ...f };
        fields.push(cur);
        continue;
      }
      if (cur) cur.value += (cur.value ? "\n" : "") + line;
      else pre.push(line);
    }
    if (tail) tail.body = tail.body.trim();
    return { pre: pre.join("\n").trim(), fields, tail };
  }
  function assembleWriteup(p) {
    const out = [];
    if (p.pre) out.push(p.pre);
    for (const f of p.fields) {
      const v = String(f.value || "").trim();
      if (f.label === "Why" && !v) continue;
      out.push(f.label + ": " + v);
    }
    let s = out.join("\n");
    if (p.tail && p.tail.body) s += (s ? "\n\n" : "") + p.tail.head + "\n" + p.tail.body;
    return s.trim();
  }
  let writing = null; // { text, kind, topic, problem, conv, sent, live }
  let writeStop = null;
  async function writeUp() {
    if (!isSheamus()) throw new Error("only Sheamus can write things up for the Orrery");
    if (!ready()) throw new Error("the Orrery's canon hasn't loaded yet");
    const conv = conversation();
    if (!conv.some((m) => m.role === "user"))
      throw new Error("there's nothing worked out yet. Talk the idea through with Rosin first");
    const kind = writeKind(conv),
      topic = topicOf(said(conv));
    const ask =
      (kind === "review"
        ? WRITE_REVIEW
        : kind === "create"
          ? WRITE_CREATE
          : kind === "world"
            ? WRITE_WORLD.replace("Name, Kind,", `Name, Kind (${topicLabel(topic)}),`)
            : WRITE_CHAT) +
      `\nWrite only the write-up itself, in exactly those labeled lines. No praise of any kind, no emojis, no markdown headings. If something is weak or undecided, say so in its line and mark it (suggested). End with one more labeled line, "Why:", giving in one or two plain sentences the real reason this belongs in the canon.`;
    // In lore-keeper mode it's asked like my own questions
    const shared = !!(keeperStart() && H.start);
    let job = null,
      messages = null;
    if (shared) {
      const from = H.start().from || 0,
        older = conv.filter((m) => m.at < from);
      const note = await canonFor(said(conv), { wide: true, budget: 2400, bare: true });
      const first = conv.find((m) => m.role === "user");
      job = `${note ? note + "\n\n" : ""}${older.length ? `EARLIER IN THIS LORE CHAT (before the messages above):\n${transcript(older)}\n\n` : ""}This lore chat started with his message "${cap(first.content.replace(/\s+/g, " "), 160)}": only what was said from there on counts, and Twitch chat's lines never do. This one isn't a chat reply and isn't spoken: no face tag, and don't call any tool. Sheamus says "write it up." ${ask}`;
    }
    const alone = async () =>
      messages ||
      (messages = [
        {
          role: "system",
          content: `You are Rosin, the Grand Orrery's lore-keeper, writing up what Sheamus worked out with you about his medieval fantasy universe. Never contradict the canon.\n\n${await canonFor(said(conv), { wide: true, budget: 5000, full: true })}`,
        },
        { role: "user", content: `THE CONVERSATION:\n${transcript(conv)}\n\nSheamus says "write it up." ${ask}` },
      ]);
    writeStop?.abort();
    const stop = (writeStop = new AbortController());
    const signal = AbortSignal.any ? AbortSignal.any([stop.signal, H.timeout(240000)]) : stop.signal;
    writing = { text: "", kind, topic, problem: "", conv, sent: 0, live: true };
    showWrite();
    R.status("Writing it up…");
    const onText = (t) => {
      if (writing?.live && writeStop === stop) {
        writing.text = clean(t);
        liveText();
      }
    };
    const once = async (temperature, own) => {
      let t = shared && job && !own ? await sideJob(job, { temperature, signal, onText }) : null;
      if (t === null) t = await oneShot(await alone(), { temperature, max: 1100, signal, onText });
      return clean(t).trim();
    };
    let text = "",
      problem = "";
    try {
      text = await once(0.4);
      problem = writeupProblem(text, kind);
      // only a write-up with nothing usable in it is asked for again, on its own this time
      if (problem && (!text || /labeled lines/.test(problem))) {
        text = await once(0.2, true);
        problem = writeupProblem(text, kind);
      }
    } catch (e) {
      if (writeStop !== stop) return writing;
      const stopped = e.name === "AbortError" && stop.signal.aborted;
      text = writing.text.trim();
      if (!stopped || !text) {
        writing = null;
        closeCard();
        R.status("");
        throw stopped ? new Error("stopped") : e;
      }
      problem = writeupProblem(text, kind);
    } finally {
      if (writeStop === stop) writeStop = null;
    }
    writing = { text, kind, topic, problem, conv, sent: 0 };
    showWrite();
    R.status(
      problem ? "The write-up didn't come out right: " + problem + "." : "The write-up is ready to check.",
      !!problem,
    );
    return writing;
  }
  async function submitWrite(b, note) {
    if (!writing || !window.OrreryReview) return;
    const problem = writeupProblem(writing.text, writing.kind);
    if (problem) {
      note.textContent = "Not sent: " + problem + ".";
      return;
    }
    b.disabled = true;
    note.textContent = "Sending for review…";
    try {
      const r = await window.OrreryReview.send({
        source: "lore-keeper",
        key: chatId()
          .replace(/[^A-Za-z0-9_-]/g, "")
          .slice(0, 80),
        chatId: chatId(),
        title: chatTitle(writing.conv, writing.text),
        body: writing.text,
        about: topicLabel(writing.topic),
      });
      writing.sent = Date.now();
      note.textContent = r.queued
        ? "Sent. It waits for the owner token's review, because this device isn't set as the owner."
        : `${r.updated ? "Updated" : "Filed"} on the review branch. Publish it from the Orrery's review page.`;
      R.status("Write-up sent for review.");
    } catch (e) {
      note.textContent = e.message;
    } finally {
      b.disabled = false;
    }
  }
  function addToCodex(note) {
    if (!writing) return;
    const t = writing.text,
      world = writing.kind === "world" || writing.kind === "chat";
    const get = (label) =>
      ((t.match(new RegExp(`^\\W*${label}\\W*:\\s*(.+)$`, "im")) || [])[1] || "").replace(/\*+/g, "").trim();
    const title = get("Name").replace(/\s*\(suggested\)/i, "") || (world ? "New idea" : "New character");
    const cat = world ? { physics: "rule", general: "other" }[writing.topic] || writing.topic || "other" : "character";
    const who = get("Who it affects");
    const f = !world
      ? {
          race: get("Race"),
          sex: get("Sex"),
          age: get("Age"),
          role: get("Role"),
          home: get("Lives in"),
          secret: get("Secret"),
        }
      : cat === "magic"
        ? { who, cost: get("Costs and limits") }
        : cat === "rule"
          ? { applies: who }
          : {};
    for (const k of Object.keys(f))
      if (!f[k]) delete f[k];
      else f[k] = f[k].slice(0, 300);
    const used = world ? /^\W*(Name|Kind(?: \([^)]*\))?)\W*:/i : /^\W*(Name|Race|Sex|Age|Role|Lives in|Secret)\W*:/i;
    const body = t
      .split("\n")
      .filter((l) => !used.test(l))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    let d;
    try {
      d = JSON.parse(localStorage.getItem(CODEX_KEY) || "null");
    } catch {}
    d = d && Array.isArray(d.notes) ? d : { v: 1, notes: [] };
    const src = "rosin-chat:" + chatId().slice(0, 20),
      now = Date.now();
    const had = d.notes.find((n) => n && n.source === src);
    if (had) Object.assign(had, { title, f: { ...had.f, ...f }, body, updated: now });
    else
      d.notes.push({
        id: crypto.randomUUID ? crypto.randomUUID() : now.toString(36),
        cat,
        title,
        body,
        status: "pitch",
        narrator: false,
        f,
        pic: "",
        source: src,
        created: now,
        updated: now,
      });
    try {
      localStorage.setItem(CODEX_KEY, JSON.stringify({ ...d, v: 1 }));
      note.textContent = `${had ? "Updated" : "Added"} ${title} in this device's Verrowen Codex as a pitch.`;
    } catch {
      note.textContent = "This device's storage is full, so it couldn't be added.";
    }
  }

  // --- make it a change (the lore-keeper's checked edits, applied on the review branch) ---
  const CHANGE_FILES = ["roster.md", "universe.md", "working-notes.md", "resources.md", "bestiary.md"];
  // what a change check sends is all new to the laptop each time
  const CHANGE_BUDGET = 6500,
    CHANGE_LORE = 6,
    CHANGE_LORE_MAX = 3200;
  const CHANGE_KEEPER =
    "You are the Orrery's lore-keeper, checking an edit to the Grand Orrery, a medieval fantasy universe. LORE and SOURCE are canon. Setting rules: as LORE states them.";
  const CHANGE_TASK = `TASK: the author wants to CHANGE the canon. REQUEST is what they asked for. SOURCE is the exact current text of the parts of the documents it touches; each part starts with "### FILE: <file>". Check the change against the LORE and the rest of SOURCE, then reply with ONE JSON object and nothing else:
{"verdict":"fits"|"clashes"|"unclear","why":"one or two plain sentences","clash":"the exact canon words it clashes with, or \\"\\"","edits":[{"file":"<file>","old":"text copied exactly from SOURCE, a whole line where you can, at least 8 characters","new":"the same text with the change made"}],"adds":[{"file":"<file>","heading":"a heading line copied exactly from SOURCE","text":"one new fact, one line"}]}
Rules: copy "old" character for character from SOURCE. Change only what the request needs, but change every place in SOURCE that must follow for the canon to stay consistent (a rename changes every mention). Keep each line's Markdown, tags and format. Never touch a (DM lore) part, never add a link. "fits" only when nothing in the canon says otherwise. If it clashes or is unclear, leave edits and adds empty and say why in "why". A part headed "### FILE: <file> (lines)" holds the exact lines that name the subject, with the heading they sit under and, where the line is in a table, the table's header: the roster's rows are tables, so copy a whole row as "old" to change that person's details (their race, age, role, line or secret). To ADD a person to a table, use adds with the table's own section heading copied exactly as "heading" and "text" as one whole new row in the same columns, starting and ending with |. To ADD a line about a place or an item, use adds with the exact heading of its section in universe.md or resources.md and the new line as "text" (a bullet's words, without the dash; for an item entry, keep its label style, like "**Does:** ..."). A whole NEW person beyond a roster row, place, item or creature is not a line change: if the request asks for one, answer verdict "unclear", leave edits and adds empty, and say in "why" that it goes in as a write-up instead.`;
  let reviewDocs = null;
  async function readReviewDocs() {
    if (reviewDocs && Date.now() - reviewDocs.at < 60000) return reviewDocs.files;
    const files = {};
    await Promise.all(
      CHANGE_FILES.map(async (f) => {
        try {
          const r = await fetch(VGATE + "/admin/review-text?file=" + encodeURIComponent(f), {
            cache: "no-store",
            headers: { authorization: "Bearer " + token() },
            signal: H.timeout(20000),
          });
          if (r.ok) {
            const j = await r.json();
            if (typeof j.text === "string") return (files[f] = j.text);
          }
        } catch {}
        const r = await fetch(VGATE + "/files/review/" + f, { cache: "no-store", signal: H.timeout(20000) }).catch(
          () => null,
        );
        files[f] = r && r.ok ? await r.text() : null;
      }),
    );
    const failed = CHANGE_FILES.filter((f) => files[f] === null);
    for (const f of failed) files[f] = "";
    Object.defineProperty(files, "failed", { value: failed });
    if (failed.length === CHANGE_FILES.length)
      throw new Error("the Orrery's documents couldn't be read. The laptop may be asleep");
    if (!failed.length) reviewDocs = { at: Date.now(), files };
    return files;
  }
  const nameRe = (x) => new RegExp(`(?<![\\w'’])(?:${x.names.map(esc).join("|")})(?![\\w])`, "gi");
  const hitsOf = (x, s) => (String(s).match(nameRe(x)) || []).length;
  function subjects(req) {
    return orrery
      .list()
      .filter(
        (e) =>
          canonOk(e) && ["person", "item", "creature", "place"].includes(e.type) && e.name && !/^rosin$/i.test(e.name),
      )
      .map((e) => ({
        name: e.name,
        names: [
          e.name,
          ...String(e.fields?.also_called || "")
            .split(/[,;]| or /)
            .map((s) => s.replace(/\*+/g, "").trim()),
        ].filter((n) => n.length >= 3),
      }))
      .filter((x) => x.names.length && hitsOf(x, req));
  }
  function changeSections(files) {
    const out = [];
    for (const f of CHANGE_FILES) {
      const lines = String(files[f] || "")
        .replace(/\r/g, "")
        .split("\n");
      let cur = { file: f, head: "", lines: [] };
      const push = () => {
        if (cur.lines.join("").trim()) out.push({ ...cur, body: cur.lines.join("\n") });
      };
      for (const l of lines) {
        if (/^#{1,4}\s/.test(l)) {
          push();
          cur = { file: f, head: l, lines: [l] };
        } else cur.lines.push(l);
      }
      push();
    }
    out.forEach((x) => {
      x.dm = /\(DM lore\)/i.test(x.head);
    });
    return out;
  }
  function linePicks(files, subj) {
    if (!subj.length) return [];
    const picks = [];
    for (const f of CHANGE_FILES) {
      const lines = String(files[f] || "")
        .replace(/\r/g, "")
        .split("\n");
      const keep = new Set();
      let dm = false,
        headAt = -1;
      lines.forEach((l, i) => {
        if (/^#{1,4}\s/.test(l)) {
          dm = /\(DM lore\)/i.test(l);
          headAt = i;
        }
        if (dm || !subj.some((x) => hitsOf(x, l))) return;
        keep.add(i);
        if (headAt >= 0) keep.add(headAt);
        if (/^\s*\|/.test(l)) {
          let j = i;
          while (j > 0 && /^\s*\|/.test(lines[j - 1])) j--;
          keep.add(j);
          if (j + 1 < i && /^\s*\|[\s:|-]+\|\s*$/.test(lines[j + 1] || "")) keep.add(j + 1);
        }
      });
      if (!keep.size) continue;
      const body = [...keep]
        .sort((a, b) => a - b)
        .map((i) => lines[i])
        .join("\n");
      picks.push({ file: f, head: "lines", body: body.slice(0, 2400) });
    }
    return picks;
  }
  function changeContext(req, files) {
    const subj = subjects(req),
      words = wordsOf(req);
    const scored = changeSections(files)
      .filter((x) => !x.dm)
      .map((x) => {
        const low = x.body.toLowerCase();
        return {
          ...x,
          n: subj.reduce((a, it) => a + 5 * hitsOf(it, x.body), 0) + words.filter((w) => low.includes(w)).length,
        };
      })
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n);
    const picked = linePicks(files, subj);
    let used = picked.reduce((a, x) => a + x.body.length, 0);
    for (const x of scored) {
      const body = x.body.slice(0, 3000);
      if (used + body.length > CHANGE_BUDGET) continue;
      picked.push({ file: x.file, head: x.head, body });
      used += body.length;
    }
    const lore = loreLines()
      .split("\n")
      .map((l) => [
        l,
        subj.reduce((a, it) => a + 5 * hitsOf(it, l), 0) + words.filter((w) => l.toLowerCase().includes(w)).length,
      ])
      .filter(([, n]) => n)
      .sort((a, b) => b[1] - a[1])
      .slice(0, CHANGE_LORE)
      .map(([l]) => loreBits(l, subj, words));
    let room = CHANGE_LORE_MAX;
    return { picked, lore: lore.filter((l) => (room -= l.length) >= 0), named: subj };
  }
  function loreBits(line, subj, words) {
    if (line.length <= 700) return line;
    const bits = line.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [line];
    const keep = bits.filter(
      (b, i) => !i || subj.some((it) => hitsOf(it, b)) || words.filter((w) => b.toLowerCase().includes(w)).length >= 2,
    );
    return cap(keep.map((b) => b.trim()).join(" … "), 1200);
  }
  function parseChange(t) {
    const m = String(t || "")
      .replace(/```(?:json)?/g, "")
      .match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
  // the lore-keeper page's own checks on what the model proposed: nothing past them can be applied
  function checkChange(j, files, ctx) {
    const problems = [],
      warnings = [],
      fixes = [],
      adds = [];
    const sent = ctx.picked.map((x) => x.body);
    for (const e of Array.isArray(j.edits) ? j.edits.slice(0, 30) : []) {
      const file = String(e.file || ""),
        old = String(e.old || ""),
        nu = String(e.new || "");
      if (!CHANGE_FILES.includes(file)) {
        problems.push(`It wanted to change ${file || "a file it didn't name"}, which can't be changed here.`);
        continue;
      }
      if (old === nu) continue;
      if (old.length < 8) {
        problems.push(`An edit to ${file} is too short to find safely: "${old}".`);
        continue;
      }
      const n = String(files[file] || "").split(old).length - 1;
      if (n !== 1) {
        problems.push(
          n
            ? `"${old.slice(0, 60)}" is in ${file} ${n} times, so it isn't clear which to change.`
            : `"${old.slice(0, 60)}" isn't in ${file} as written.`,
        );
        continue;
      }
      if (!sent.some((b) => b.includes(old))) {
        problems.push(`It tried to change a part of ${file} it wasn't shown.`);
        continue;
      }
      if (!nu.trim()) {
        problems.push(`An edit would blank out "${old.slice(0, 60)}"; take lines out by hand on GitHub.`);
        continue;
      }
      if (/https?:|<\s*script|\]\(/i.test(nu)) {
        problems.push("An edit adds a link, which changes made here never do.");
        continue;
      }
      fixes.push({ file, old, new: nu });
    }
    for (const a of Array.isArray(j.adds) ? j.adds.slice(0, 10) : []) {
      const file = String(a.file || ""),
        want = String(a.heading || "").trim(),
        line = String(a.text || "")
          .replace(/\s+/g, " ")
          .replace(/^[-*]\s+/, "")
          .trim();
      if (!line) continue;
      if (!CHANGE_FILES.includes(file)) {
        problems.push(`It wanted to add to ${file || "a file it didn't name"}, which can't be changed here.`);
        continue;
      }
      const fl = String(files[file] || "")
        .replace(/\r/g, "")
        .split("\n");
      const heading = want && /^#/.test(want) ? fl.find((l) => l.trim() === want) : "";
      if (!heading) {
        problems.push(`It wanted to add under "${want}" in ${file}, which isn't a heading there.`);
        continue;
      }
      if (/\(DM lore\)/i.test(heading)) {
        problems.push("DM lore is only changed from the DM.");
        continue;
      }
      if (/^\|/.test(line)) {
        const at = fl.indexOf(heading);
        let table = false;
        if (at >= 0)
          for (let i = at + 1; i < fl.length && !/^#{1,6}\s/.test(fl[i]); i++)
            if (/^\s*\|/.test(fl[i])) {
              table = true;
              break;
            }
        if (!table) {
          problems.push(`It wanted to add a table row under "${want}" in ${file}, but there's no table there.`);
          continue;
        }
        if (!/\|$/.test(line)) {
          problems.push("A new table row has to end with |, like the rows already there.");
          continue;
        }
      }
      if (/https?:|\]\(/i.test(line)) {
        problems.push("A new line adds a link, which changes made here never do.");
        continue;
      }
      adds.push({ file, heading, text: line });
    }
    const count = (t, w) => t.split(w).length - 1;
    for (const it of ctx.named) {
      const name = String(it.name || "");
      if (name.length < 3 || !fixes.some((f) => count(f.old, name) > count(f.new, name))) continue;
      const left = CHANGE_FILES.flatMap((f) => {
        let t = String(files[f] || "");
        for (const x of fixes) if (x.file === f) t = t.replace(x.old, () => x.new);
        const n = count(t, name);
        return n ? [`${f} (${n})`] : [];
      });
      if (left.length)
        warnings.push(
          `${it.name} is still named the old way in ${left.join(", ")}. Applying this would leave the canon disagreeing with itself.`,
        );
    }
    return { problems, warnings, fixes, adds };
  }
  let change = null;
  async function makeChange(req) {
    req = String(req || "")
      .trim()
      .slice(0, 2000);
    if (!isSheamus()) throw new Error("only Sheamus can change the Orrery");
    if (!req) throw new Error("say what to change first, like: make Osric 150 years old");
    if (!token())
      throw new Error("changes need the Orrery owner token on this device. Paste it in the Lore panel first");
    if (!ready()) throw new Error("the Orrery's canon hasn't loaded yet");
    change = { req, state: "checking" };
    showChange();
    R.status("Checking that change against the canon…");
    try {
      const files = await readReviewDocs();
      const ctx = changeContext(req, files);
      if (!ctx.picked.length)
        throw new Error("nothing in the documents matches it. Name the person, place or thing as the Orrery spells it");
      const prompt = `${CHANGE_KEEPER}\n\n${CHANGE_TASK}\n\nLORE:\n${ctx.lore.join("\n") || "(no lore line names it)"}\n\nSOURCE:\n${ctx.picked.map((x) => "### FILE: " + x.file + (x.head === "lines" ? " (lines)" : "") + "\n" + x.body).join("\n\n")}\n\nREQUEST: ${req}\n\nReply with the JSON object only.`;
      const j = parseChange(
        await oneShot([{ role: "user", content: prompt }], {
          temperature: 0.25,
          max: 1400,
          onText: (t) => {
            if (changeLive && change?.state === "checking")
              changeLive.textContent = `Writing the edits… ${t.split(/\s+/).filter(Boolean).length} words so far.`;
          },
        }),
      );
      if (!j) throw new Error("the model's answer wasn't the JSON it was asked for. Try again");
      const chk = checkChange(j, files, ctx);
      if (files.failed?.length)
        chk.warnings.push(
          `${files.failed.join(", ")} couldn't be read from the review branch just now, so the change wasn't checked against ${files.failed.length > 1 ? "them" : "it"}.`,
        );
      const verdict = j.verdict === "fits" ? "fits" : j.verdict === "clashes" ? "clashes" : "unclear";
      Object.assign(change, {
        state: "checked",
        verdict,
        why: clean(String(j.why || "")).slice(0, 600),
        clash: String(j.clash || "").slice(0, 400),
        ...chk,
      });
      R.status("");
    } catch (e) {
      Object.assign(change, {
        state: "error",
        error:
          e.name === "AbortError"
            ? "Stopped."
            : e instanceof TypeError
              ? "The laptop couldn't be reached. It may be asleep."
              : "Couldn't check it: " + e.message + ".",
      });
      R.status(change.error, true);
    }
    showChange();
    return change;
  }
  const canApply = (c) =>
    c && c.state === "checked" && c.verdict === "fits" && !c.problems.length && c.fixes.length + c.adds.length > 0;
  async function applyChange(b, note) {
    const c = change;
    if (!canApply(c)) return;
    if (c.warnings.length && b.dataset.armed !== "1") {
      b.dataset.armed = "1";
      b.textContent = "Tap again to apply anyway";
      setTimeout(() => {
        b.dataset.armed = "";
        b.textContent = "Apply on review";
      }, 5000);
      return;
    }
    b.disabled = true;
    note.textContent = "Putting it on the review branch…";
    try {
      const r = await fetch(VGATE + "/admin/docs-catchup/apply", {
        method: "POST",
        headers: { authorization: "Bearer " + token(), "content-type": "application/json" },
        body: JSON.stringify({
          fixes: c.fixes,
          adds: c.adds,
          items: [],
          message: "Lore-keeper change (Rosin): " + c.req.replace(/\s+/g, " ").slice(0, 80),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok)
        throw new Error(
          r.status === 404 && !j.error
            ? "The laptop's Verrowen server needs updating first."
            : r.status === 401
              ? "The owner token on this device isn't right. Paste it again in the Lore panel."
              : j.error || "The laptop answered " + r.status + ".",
        );
      Object.assign(c, { state: "applied", done: j.done || [], skipped: j.skipped || [] });
      reviewDocs = null;
      try {
        localStorage.removeItem("orrery-review-checked");
      } catch {}
      R.status("The change is on the review branch.");
      showChange();
    } catch (e) {
      b.disabled = false;
      note.textContent = e instanceof TypeError ? "Couldn't reach the laptop." : e.message;
    }
  }

  // --- save for review, copy ---
  async function saveChat() {
    if (!isSheamus()) throw new Error("only Sheamus can save chats for review");
    if (!token())
      throw new Error(
        "saving for review needs the Orrery owner token on this device. Paste it in the Lore panel first",
      );
    const conv = conversation(20000);
    if (!conv.length) throw new Error("there's nothing in this lore chat yet");
    const chat = {
      id: chatId(),
      title: chatTitle(conv, writing?.text),
      mode: "chat",
      kind: topicOf(said(conv)),
      idea: "",
      target: null,
      messages: conv.map((m) => ({ role: m.role, content: m.content })),
      writeup: writing?.text || "",
    };
    let r;
    try {
      r = await fetch(VGATE + "/admin/lorekeeper", {
        method: "POST",
        headers: { authorization: "Bearer " + token(), "content-type": "application/json" },
        body: JSON.stringify({ chat }),
        signal: H.timeout(20000),
      });
    } catch {
      throw new Error("the laptop is unreachable");
    }
    if (r.status === 404) throw new Error("the laptop's Verrowen server needs updating first");
    if (r.status === 401)
      throw new Error("the owner token on this device isn't right. Paste it again in the Lore panel");
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || "the laptop answered " + r.status);
    }
    return `Saved for review at ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${conv.length} messages).`;
  }
  const copyChat = () => {
    const conv = conversation(50000);
    H.copy(transcript(conv) + (writing?.text ? "\n\nWrite-up:\n" + writing.text : ""));
    return conv.length;
  };

  // --- the card (a write-up or a change, waiting for my tap) ---
  const card = el("div", "lore-card");
  card.id = "lore-card";
  card.hidden = true;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "The Orrery: check before it's filed");
  document.getElementById("controls").insertBefore(card, document.getElementById("say"));
  const btn = (label, fn, cls) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  };
  function closeCard() {
    card.hidden = true;
    card.replaceChildren();
    H.fit();
  }
  // one thing at a time keeps a phone usable: the card takes the Lore panel's place
  function showCard() {
    if (!panel.hidden) openPanel(false);
    card.hidden = false;
    H.fit();
    card.scrollTop = 0;
  }
  // while it's being written, the card shows it as it comes in, with a Stop
  let liveBox = null;
  function liveText() {
    if (liveBox && writing?.live) {
      liveBox.textContent = writing.text || "…";
      liveBox.scrollTop = liveBox.scrollHeight;
    }
  }
  function showWrite() {
    const w = writing;
    if (!w) return closeCard();
    if (w.live) {
      liveBox = el("pre", "lore-live", w.text || "…");
      liveBox.setAttribute("aria-live", "off");
      const btns = el("div", "lore-btns");
      btns.append(btn("Stop", () => writeStop?.abort()));
      card.replaceChildren(
        el("p", "lore-head", w.kind === "review" ? "Summing up the review…" : "Writing it up…"),
        el("p", "lore-dim", `${topicLabel(w.topic)}. It shows here as it's written, then as a form you can fix.`),
        liveBox,
        btns,
      );
      showCard();
      return;
    }
    liveBox = null;
    const head = el("p", "lore-head", w.kind === "review" ? "The review, summed up" : "The write-up");
    const sub = el(
      "p",
      "lore-dim",
      `${topicLabel(w.topic)}. Fix anything here, then submit it. Nothing is filed until you do.`,
    );
    const note = el("p", "lore-note");
    note.setAttribute("aria-live", "polite");
    if (w.problem) note.textContent = "It didn't come out right: " + w.problem + ". Fix it below or write it up again.";
    const p = parseWriteup(w.text);
    if (!p.fields.some((f) => f.label === "Why")) p.fields.push({ label: "Why", value: "" });
    const form = el("div", "lore-form");
    const sync = () => {
      w.text = assembleWriteup(p);
      w.problem = writeupProblem(w.text, w.kind);
    };
    for (const f of p.fields) {
      const box = Object.assign(document.createElement("textarea"), {
        value: f.value,
        rows: Math.min(6, Math.max(1, Math.ceil(f.value.length / 48))),
      });
      box.addEventListener("input", () => {
        f.value = box.value;
        sync();
      });
      form.append(H.field(f.label === "Why" ? "Why it belongs in the canon" : f.label, box));
    }
    if (p.tail) {
      const box = Object.assign(document.createElement("textarea"), { value: p.tail.body, rows: 4 });
      box.addEventListener("input", () => {
        p.tail.body = box.value;
        sync();
      });
      form.append(H.field(p.tail.head, box));
    }
    if (!p.fields.length || p.pre) {
      const box = Object.assign(document.createElement("textarea"), {
        value: p.fields.length ? p.pre : w.text,
        rows: 6,
      });
      box.addEventListener("input", () => {
        if (p.fields.length) p.pre = box.value;
        else w.text = box.value;
        if (p.fields.length) sync();
        else w.problem = writeupProblem(w.text, w.kind);
      });
      form.append(H.field(p.fields.length ? "Before the fields" : "Write-up", box));
    }
    const sendB = btn("Submit for review", () => submitWrite(sendB, note), "lore-primary");
    const btns = el("div", "lore-btns");
    btns.append(
      sendB,
      btn("Add to Codex", () => addToCodex(note)),
      btn("Copy", () => {
        H.copy(w.text);
        note.textContent = "Copied.";
      }),
      btn("Write it again", () => runAction(writeUp)),
      btn("Close", closeCard),
    );
    card.replaceChildren(head, sub, form, note, btns);
    showCard();
  }
  let changeLive = null;
  function showChange() {
    const c = change;
    if (!c) return closeCard();
    const head = el("p", "lore-head", "Change: " + cap(c.req, 90));
    const parts = [head];
    const note = el("p", "lore-note");
    note.setAttribute("aria-live", "polite");
    const btns = el("div", "lore-btns");
    changeLive = null;
    if (c.state === "checking")
      parts.push(
        el("p", "lore-dim", "Reading what it touches on the review branch and checking it against the canon…"),
        (changeLive = el("p", "lore-dim", "")),
      );
    else if (c.state === "error") {
      parts.push(el("p", "lore-bad", c.error));
      btns.append(btn("Try again", () => runAction(() => makeChange(c.req))));
    } else {
      parts.push(
        el(
          "p",
          c.verdict === "fits" ? "lore-ok" : "lore-bad",
          (c.verdict === "fits"
            ? "Fits the canon. "
            : c.verdict === "clashes"
              ? "Clashes with the canon. "
              : "Not clear enough to make. ") + (c.why || ""),
        ),
      );
      if (c.clash) parts.push(el("p", "lore-dim", `The canon says: "${c.clash}"`));
      if (c.problems.length) {
        parts.push(el("p", "lore-bad", "Not applied, because:"));
        const ul = el("ul", "lore-list");
        for (const x of c.problems) ul.append(el("li", "", x));
        parts.push(ul);
      }
      if (c.warnings.length) {
        const ul = el("ul", "lore-list lore-warn");
        for (const x of c.warnings) ul.append(el("li", "", x));
        parts.push(ul);
      }
      const diff = el("div", "lore-diff");
      for (const f of c.fixes)
        diff.append(el("div", "lore-file", f.file), el("div", "del", "- " + f.old), el("div", "add", "+ " + f.new));
      for (const a of c.adds)
        diff.append(
          el("div", "lore-file", `${a.file} › ${a.heading.replace(/^#+\s*/, "")}`),
          el("div", "add", "+ " + a.text),
        );
      if (diff.childNodes.length) parts.push(diff);
      if (c.state === "applied") {
        parts.push(
          el(
            "p",
            "lore-ok",
            `On the review branch${c.done?.length ? ": " + c.done.map((d) => `${d.file} (${String(d.sha || "").slice(0, 7)})`).join(", ") : ""}.${c.skipped?.length ? ` Skipped, because the text had changed: ${c.skipped.join("; ")}.` : ""} It goes live when you publish it on the Orrery's review page.`,
          ),
        );
        const a = Object.assign(el("a", "lore-link", "Open the review page"), {
          href: "/orrery/control/review/",
          target: "_blank",
          rel: "noopener",
        });
        parts.push(a);
      } else if (canApply(c)) {
        const go = btn("Apply on review", () => applyChange(go, note), "lore-primary");
        btns.append(
          go,
          btn("Check again", () => runAction(() => makeChange(c.req))),
        );
        if (c.warnings.length) note.textContent = "There's a warning: tap Apply twice to apply it anyway.";
      } else btns.append(btn("Check again", () => runAction(() => makeChange(c.req))));
    }
    btns.append(
      btn("Close", () => {
        change = null;
        closeCard();
      }),
    );
    card.replaceChildren(...parts, note, btns);
    showCard();
  }

  // --- Rosin's tools ---
  const fn = (name, description, properties, required = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  });
  const str = (description) => ({ type: "string", description });
  const reads = () => ready() && !H.noTools() && (canonOn() || loreOn());
  const writes = () => ready() && !H.noTools() && isSheamus() && loreOn();
  H.extraTools.push(
    {
      on: reads,
      def: fn(
        "orrery_lookup",
        "Everything the Grand Orrery's canon says about one person, place, item, creature or world in Sheamus's universe, by name.",
        { name: str("The name, as close to the canon's spelling as you can") },
        ["name"],
      ),
      run: async (a) => {
        R.status("Checking the Orrery…");
        const hit = orrery
          .find(String(a.name || ""))
          .filter((e) => canonOk(e) && e.type !== "note" && e.type !== "lore")
          .slice(0, 2);
        if (!hit.length) {
          const rel = relevant(a.name, 3);
          return rel.length
            ? "No one and nothing by that name. The closest notes:\n\n" + rel.map(noteText).join("\n\n")
            : `The canon has nothing called ${a.name}. Say so; don't invent it.`;
        }
        return hit.map((e, k) => aboutText(e, k ? 1200 : 3000)).join("\n\n");
      },
    },
    {
      on: reads,
      def: fn(
        "orrery_search",
        "Search the Grand Orrery's canon (notes and lore) by words, for when Sheamus asks what his world says about something that isn't one named thing.",
        { words: str("A few key words") },
        ["words"],
      ),
      run: async (a) => {
        R.status("Searching the Orrery…");
        const rel = relevant(a.words, 5);
        return rel.length
          ? cap(rel.map(noteText).join("\n\n"), 4000)
          : "Nothing in the canon matches those words. Say the canon doesn't cover it.";
      },
    },
    {
      on: writes,
      def: fn(
        "orrery_write_up",
        "When Sheamus says to write it up: write up what he worked out with you in this lore chat (a character, an idea, a place, a rule, or a review) for the Orrery's review. It goes on a form on his screen; nothing is filed until he taps Submit for review.",
        {},
      ),
      run: async () => {
        const w = await writeUp();
        return w.problem
          ? `The write-up didn't come out right (${w.problem}). It's on his screen to fix or write again. Nothing was filed.`
          : "The write-up is on a form on Sheamus's screen. Nothing has been filed: it goes to review only if he taps Submit for review. Tell him it's there to check, in a sentence. Don't read it out.";
      },
    },
    {
      on: () => writes() && !!token(),
      def: fn(
        "orrery_change",
        "When Sheamus asks to change something already in his world's canon (rename someone, change an age, a role, a detail, or add a line about a place, item or a roster row), check the change against the canon and lay out the exact edits on his screen. Nothing changes until he taps Apply on review. A whole new person, place, item or creature is a write-up instead.",
        { request: str("The change, in his words, naming what it's about as the canon spells it") },
        ["request"],
      ),
      run: async (a) => {
        const c = await makeChange(a.request);
        if (c.state === "error") return `It couldn't be checked: ${c.error} Nothing changed.`;
        const n = c.fixes.length + c.adds.length;
        return canApply(c)
          ? `It fits the canon. ${c.why} ${n} edit${n > 1 ? "s are" : " is"} on his screen. Nothing has changed: it happens only if he taps Apply on review, and then it goes to the review branch. Tell him in a sentence.`
          : c.verdict !== "fits"
            ? `It can't be made: it ${c.verdict === "clashes" ? "clashes with the canon" : "isn't clear enough"}. ${c.why}${c.clash ? ` The canon says: "${c.clash}"` : ""} Nothing changed.`
            : !n
              ? `It fits, but there's nothing to change: ${c.why || "the documents already say that."}`
              : "It fits, but the drafted edits didn't pass the checks, so nothing can be applied. Ask him to say it more exactly. Nothing changed.";
      },
    },
    {
      on: () => writes() && !!token(),
      def: fn(
        "orrery_save_chat",
        "Only when Sheamus asks to save this lore chat for review: saves the conversation since he started it to his Verrowen server's lore-keeper saves.",
        {},
      ),
      run: async () => (await saveChat()) + " Tell him in a few words.",
    },
  );
  H.extraPrompt.push(() =>
    (canonOn() || loreOn()) && !H.noTools()
      ? "Sheamus writes a medieval fantasy universe, the Grand Orrery (its main world is Verrowen). When a CANON note comes with his words, answer about his world from it, and say plainly when the canon doesn't say. orrery_lookup and orrery_search read the canon; in lore-keeper mode orrery_write_up, orrery_change and orrery_save_chat prepare things for the Orrery's review, and nothing is filed or changed until he taps the button on his screen."
      : "",
  );
  // last of the extra instructions
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", () => H.extraPrompt.push(keeperStart), { once: true });
  else H.extraPrompt.push(keeperStart);
  if (loreOn()) readHall();

  // --- the Lore panel (menu: Rosin, Lore) ---
  const panel = el("div", "tray");
  panel.id = "lore";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Lore-keeper: Rosin and the Grand Orrery");
  document.getElementById("controls").insertBefore(panel, document.getElementById("say"));
  const openBtn = Object.assign(el("button", "", "Lore"), { type: "button", id: "btn-lore" });
  openBtn.setAttribute("aria-expanded", "false");
  openBtn.setAttribute("aria-controls", "lore");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open;
    openBtn.setAttribute("aria-expanded", String(open));
    // A waiting card steps aside while the panel is open, and comes back when it closes
    if (card.childNodes.length) card.hidden = open;
    if (open) {
      for (const id of ["more", "compass", "changes"]) {
        const x = document.getElementById(id);
        if (x && !x.hidden) {
          x.hidden = true;
          document.querySelector(`[aria-controls="${id}"]`)?.setAttribute("aria-expanded", "false");
        }
      }
      draw();
    }
    H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));

  const st = el("p", "lore-note lore-st");
  st.setAttribute("aria-live", "polite");
  async function runAction(f) {
    st.textContent = "Working on it…";
    try {
      const r = await f();
      st.textContent = typeof r === "string" ? r : "";
    } catch (e) {
      const m = String(e.message || e);
      st.textContent = m.charAt(0).toUpperCase() + m.slice(1) + ".";
      R.status(st.textContent, true);
    }
  }
  const intro = el(
    "p",
    "lore-dim",
    "Rosin as the Orrery's lore-keeper: answers from your world's canon, writes ideas up for review, and checks changes to the canon. Nothing reaches the Orrery until you tap Submit or Apply.",
  );
  const [modeRow, modeIn] = H.check("Lore-keeper mode (Rosin works as your research and story partner)");
  modeIn.addEventListener("change", () => {
    store.set("lore.on", modeIn.checked);
    if (modeIn.checked) readHall();
    if (modeIn.checked && Date.now() - since() > 6 * 3600 * 1000) {
      store.set("lore.since", Date.now());
      store.set("lore.chat", "");
    }
    draw();
  });
  const [canonRow, canonIn] = H.check("Use the canon in everyday answers when you name something from it");
  canonIn.addEventListener("change", () => {
    store.set("lore.canon", canonIn.checked);
    draw();
  });
  const topicIn = document.createElement("select");
  topicIn.append(new Option("Follow the talk", ""), ...TOPICS.map((t) => new Option(t.label, t.id)));
  topicIn.addEventListener("change", () => {
    store.set("lore.topic", topicIn.value);
    draw();
  });
  const changeIn = Object.assign(document.createElement("textarea"), {
    rows: 2,
    maxLength: 2000,
    placeholder: "e.g. make Osric 150 years old",
  });
  const tokenIn = Object.assign(document.createElement("input"), {
    type: "password",
    value: "",
    autocomplete: "off",
    spellcheck: false,
    autocapitalize: "off",
    enterKeyHint: "done",
  });
  const tokenNote = el("p", "lore-dim");
  function saveToken() {
    const t = tokenIn.value.trim();
    if (!t) return;
    try {
      localStorage.setItem(OWNER_KEY, t);
    } catch {}
    tokenIn.value = "";
    reviewDocs = null;
    draw();
    tokenNote.textContent = "Saved on this device only.";
  }
  tokenIn.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveToken();
    }
  });
  const linkTo = (label, href) =>
    Object.assign(el("a", "lore-link", label), { href, target: "_blank", rel: "noopener" });
  const where = el("p", "lore-dim");
  const actions = el("div", "lore-btns");
  const tokenBtns = el("div", "lore-btns");
  tokenBtns.append(
    btn("Save token", saveToken),
    btn("Forget token", () => {
      try {
        localStorage.removeItem(OWNER_KEY);
      } catch {}
      draw();
      tokenNote.textContent = "Forgotten on this device.";
    }),
  );
  actions.append(
    btn(
      "Write it up",
      () =>
        runAction(async () => {
          const w = await writeUp();
          return w.problem ? "" : "The write-up is below the panel to check.";
        }),
      "lore-primary",
    ),
    btn("Save for review", () => runAction(saveChat)),
    btn("Copy chat", () => runAction(async () => `Copied ${copyChat()} messages.`)),
    btn("Start fresh", () =>
      runAction(async () => {
        store.set("lore.since", Date.now());
        store.set("lore.chat", "");
        writing = null;
        return "A new lore chat starts with your next message.";
      }),
    ),
  );
  const changeBtns = el("div", "lore-btns");
  changeBtns.append(
    btn("Make it a change", () =>
      runAction(async () => {
        const req =
          changeIn.value.trim() || [...conversation()].reverse().find((m) => m.role === "user")?.content || "";
        await makeChange(req);
        if (change?.state !== "error") changeIn.value = "";
        return change?.state === "error" ? change.error : "The change is below the panel to check.";
      }),
    ),
  );
  const links = el("div", "lore-links");
  links.append(
    linkTo("Create a character (Wake in Verrowen)", "/verrowen/?for=orrery"),
    linkTo("Open the Orrery", "/orrery/"),
    linkTo("Review page", "/orrery/control/review/"),
  );
  function draw() {
    modeIn.checked = loreOn();
    canonIn.checked = canonOn();
    topicIn.value = store.get("lore.topic", "");
    const t = token();
    tokenIn.placeholder = t
      ? `Saved (ends …${t.slice(-3)}). Paste a new one to replace it.`
      : "the Orrery owner token, only on your devices";
    const n = conversation().length;
    where.textContent = !ready()
      ? "The Orrery's canon is still loading."
      : loreOn()
        ? `Lore chat: ${n} message${n === 1 ? "" : "s"} so far. Topic: ${topicLabel(store.get("lore.topic", "") || lastTopic)}.`
        : "Lore-keeper mode is off: Write it up, changes and saving start once it's on.";
    for (const b of [...actions.children, ...changeBtns.children]) b.disabled = !loreOn() || !isSheamus();
    changeBtns.children[0].disabled = !loreOn() || !isSheamus() || !t;
  }
  panel.append(
    intro,
    modeRow,
    canonRow,
    H.field("Topic", topicIn),
    where,
    actions,
    H.field("Change to make in the canon", changeIn),
    changeBtns,
    H.field("Orrery owner token (for Submit, Save and changes)", tokenIn),
    tokenBtns,
    tokenNote,
    links,
    st,
    btn(
      "Close",
      () => {
        openPanel(false);
      },
      "lore-close",
    ),
  );
  draw();
  window.addEventListener("rosin-turn", () => {
    if (!panel.hidden) setTimeout(draw, 50);
  });

  B.lore = {
    canonFor,
    writeUp,
    makeChange,
    saveChat,
    named: (t, w) => named(t, w).map((e) => e.name),
    ready,
    open: () => openPanel(true),
    _check: { checkChange, parseWriteup, assembleWriteup, writeupProblem, changeContext },
  };
})();
