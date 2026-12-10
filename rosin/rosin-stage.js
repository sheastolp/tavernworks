// rosin-stage.js - lets rosin change my obs browser source pages (they load /stage.js)
// load after rosin-sync.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const OBS = !!R.OBS || H.device() === "obs";
  const SEC = 1000,
    MIN = 60 * SEC;
  const store = H.store,
    GATE = H.GATE;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const ago = (t) => {
    const s = Math.max(0, Math.round((Date.now() - t) / SEC));
    return s < 5 ? "just now" : s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
  };
  const SITE = "https://tavernworks.dev";
  const LINKS = {
    sudoku: "/sudoku/play/",
    link: "/overlays/link.html",
    project: "/overlays/project.html",
    chests: "/overlays/chests.html",
  };
  const LABEL = { sudoku: "Sudoku", link: "Link badge", project: "Project card", chests: "Chest counter" };
  const VARIANT = {
    classic: "Classic",
    diagonal: "Diagonal",
    windoku: "Windoku",
    centerdot: "Center Dot",
    asterisk: "Asterisk",
    mix: "Mix",
  };

  // --- what the laptop knows ---
  const st = { pages: null, gate: true, err: "", at: 0, pass: "" };
  const live = (n) => !!LABEL[n] && !!st.pages?.[n]?.live; // OBS itself (rosin-obs.js) has a tray of its own
  const anyLive = () => !!st.pages && Object.keys(st.pages).some(live);
  async function call(method, path, body) {
    const r = await fetch(
      GATE + path,
      H.gopts({
        method,
        cache: "no-store",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: H.timeout(15 * SEC),
      }),
    );
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) {
      st.gate = false;
      throw new Error("The laptop's gate needs its update first (tavernworks.dev/local-ai/#stage).");
    }
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    st.gate = true;
    return j;
  }
  async function refresh() {
    try {
      const j = await call("GET", "/api/stage");
      st.pages = j.pages || {};
      st.err = "";
      st.at = Date.now();
    } catch (e) {
      st.err = e.message;
    }
    draw();
    return st.pages;
  }
  // pages opening or closing in OBS show up in the shared sync too
  window.addEventListener("rosin-sync-state", (e) => {
    const s = e.detail?.stage;
    if (s?.pages) {
      st.pages = s.pages;
      st.at = Date.now();
      st.gate = true;
      draw();
    }
  });
  H.tick(30 * SEC, () => {
    if (!OBS && (!panel.hidden || Date.now() - st.at > 50 * SEC)) refresh();
  });
  H.later(3 * SEC, refresh);

  // --- sending a command ---
  async function act(page, action, extra = {}, why = "") {
    if (!st.pages) await refresh();
    const j = await call("POST", "/api/stage/do", { page, action, ...extra, by: why || "Rosin" });
    if (!j.ok) throw new Error(j.error || "That page isn't open in OBS right now.");
    setTimeout(refresh, 1500);
    return j;
  }
  const say = (page, action, extra = {}) => {
    const l = LABEL[page] || "your pages",
      v = extra.value,
      s = extra.seconds;
    return action === "flash"
      ? `Flashed the ${page === "all" ? "pages" : l}.`
      : action === "show"
        ? `${l} is on screen${s ? ` for ${s} seconds` : ""}.`
        : action === "hide"
          ? `${l} is hidden${s ? ` for ${s} seconds` : ""}.`
          : action === "reload"
            ? `Reloaded the ${l}.`
            : action === "new"
              ? "Started a new sudoku."
              : action === "pause"
                ? "Paused the sudoku."
                : action === "resume"
                  ? "The sudoku's running again."
                  : action === "hint"
                    ? "Gave the sudoku a hint."
                    : action === "clearnotes"
                      ? "Cleared the sudoku notes."
                      : action === "level"
                        ? `The next sudokus are level ${v}.`
                        : action === "variant"
                          ? `The next sudokus are ${VARIANT[v] || v}.`
                          : action === "project"
                            ? `The project card shows ${v} now.`
                            : "Done.";
  };

  // --- the projects the card can show (from the site's own list) ---
  let projects = null;
  async function projectList() {
    if (projects) return projects;
    try {
      const t = await (await fetch("/projects.js", { cache: "no-store" })).text();
      const at = t.search(/^window\.TAVERN_PROJECTS\s*=/m); // the line itself, not the comment that names it
      const j = JSON.parse(
        t
          .slice(t.indexOf("=", at) + 1)
          .trim()
          .replace(/;\s*$/, ""),
      );
      projects = (j.projects || []).map((p) => ({ key: p.key, name: p.name }));
    } catch {
      projects = [];
    }
    return projects;
  }
  function describe(name, p) {
    const s = p.status || {};
    if (!p.live) return `${LABEL[name]}: not open in OBS.`;
    const hid = s.hidden ? " Hidden right now." : "";
    if (name === "sudoku")
      return `Sudoku: open in OBS, ${s.paused ? "paused" : "playing"}, level ${s.level || "?"} ${VARIANT[s.variant] || s.variant || ""}, ${s.filled || 0} of 81 filled, ${s.players || 0} players this puzzle.${hid}`;
    if (name === "project") return `Project card: open in OBS, showing ${s.name || s.project || "a project"}.${hid}`;
    return `${LABEL[name]}: open in OBS.${hid}`;
  }
  const summary = () =>
    st.pages
      ? Object.entries(st.pages)
          .filter(([n]) => LABEL[n])
          .map(([n, p]) => describe(n, p))
          .join("\n")
      : "Couldn't ask the laptop which pages are open.";

  // --- Rosin's tools ---
  const fn = (name, description, properties, required = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  });
  const str = (description, extra) => ({ type: "string", description, ...extra });
  const reaches = () => !H.gateHas || H.gateHas("stage");
  const toolsOn = () => !OBS && !H.noTools() && reaches() && st.gate;
  const ACTIONS = [
    "flash",
    "show",
    "hide",
    "reload",
    "new_puzzle",
    "pause",
    "resume",
    "hint",
    "clear_notes",
    "level",
    "variant",
    "project",
  ];
  const MAP = { new_puzzle: "new", clear_notes: "clearnotes" };
  const ownOn = () => store.get("stage.own", true);
  const OWN_GAP_MS = 5 * MIN;
  let lastOwnAt = 0;
  async function control(a, why) {
    const page = String(a.page || ""),
      action = MAP[a.action] || String(a.action || "");
    const seconds = Math.min(600, Math.max(0, Number(a.seconds) || 0)),
      value = a.value == null ? "" : String(a.value).trim();
    if (action === "project") {
      const list = await projectList(),
        v = value.toLowerCase();
      const p =
        list.find((x) => x.key === v) ||
        list.find((x) => x.name.toLowerCase() === v) ||
        list.find((x) => x.name.toLowerCase().includes(v) && v.length > 2);
      if (!p)
        return (
          "Error: there's no project called " + value + ". Ones the card knows: " + list.map((x) => x.name).join(", ")
        );
      await act("project", "project", { value: p.key }, why);
      return say("project", "project", { value: p.name });
    }
    if (action === "level" && !/^(?:auto|rotate|easy|medium|hard|expert|[1-9]|1\d|20)$/i.test(value))
      return "Error: a level is 1 to 20, easy, medium, hard, expert, auto or rotate.";
    if (action === "variant" && !VARIANT[value.toLowerCase().replace(/[\s-]/g, "")])
      return "Error: a variant is classic, diagonal, windoku, centerdot, asterisk or mix.";
    const v = action === "variant" ? value.toLowerCase().replace(/[\s-]/g, "") : value.toLowerCase();
    await act(page, action, { value: v, seconds }, why);
    return say(page, action, { value: v, seconds });
  }
  const tools = [
    {
      on: toolsOn,
      def: fn(
        "stage_pages",
        "Which of Sheamus's own stream pages are open in OBS right now (the sudoku, the link badge, the project card, the Fortnite chest counter) and what they show.",
        {},
      ),
      run: async () => {
        await refresh();
        return summary();
      },
    },
    {
      on: toolsOn,
      def: fn(
        "stage_control",
        "Change one of Sheamus's own pages in OBS, live on stream. Any page: flash (a gold glow to draw eyes), show, hide (seconds: for how long, then back), reload. sudoku: new_puzzle, pause, resume, hint, clear_notes, level (value 1-20, easy, medium, hard, expert, auto or rotate, for the next puzzles), variant (value classic, diagonal, windoku, centerdot, asterisk or mix). project: project (value: a Tavernworks project's name, e.g. GuildScribe or Hushwave).",
        {
          page: str("Which page", { enum: ["sudoku", "link", "project", "chests", "all"] }),
          action: str("What to do", { enum: ACTIONS }),
          value: str("For level, variant or project"),
          seconds: { type: "number", description: "For flash, show or hide: how long" },
        },
        ["page", "action"],
      ),
      run: (a) => control(a, "Sheamus"),
    },
    // Rosin's own say over the pages (⋯ -> OBS -> Pages
    {
      on: () => toolsOn() && ownOn() && anyLive(),
      idleOk: true,
      def: fn(
        "stage_my_call",
        "Your own call on Sheamus's stream pages, without being asked: flash a page to draw the viewers' eyes to it, or bring up the link badge or the project card for a little while. Now and then, not often.",
        {
          action: str("What to do", { enum: ["flash", "show_link", "show_project"] }),
          page: str("For flash: which page", { enum: ["sudoku", "link", "project", "chests"] }),
          why: str("A few words on why, for the log"),
        },
        ["action"],
      ),
      run: (a) => myCall(a),
    },
  ];
  H.extraTools.push(...tools);
  async function myCall(a) {
    if (!ownOn()) return "Error: Sheamus has switched that off. Don't try it again.";
    if (Date.now() - lastOwnAt < OWN_GAP_MS)
      return "Error: you changed a page a moment ago. Leave them be for now and don't mention it.";
    const x = String(a.action || "");
    const page =
      x === "show_link"
        ? "link"
        : x === "show_project"
          ? "project"
          : String(a.page || "") || ["sudoku", "project", "link"].find(live);
    if (!["flash", "show_link", "show_project"].includes(x)) return "Error: only flash, show_link or show_project.";
    if (!live(page)) return `Error: the ${LABEL[page] || "page"} isn't open in OBS. Leave it.`;
    if (x !== "flash" && !st.pages[page].status?.hidden) return `The ${LABEL[page]} is already on screen. Leave it.`;
    lastOwnAt = Date.now();
    await act(page, x === "flash" ? "flash" : "show", { seconds: x === "flash" ? 2 : 20 }, "Rosin's own call");
    return x === "flash" ? say(page, "flash") : say(page, "show", { seconds: 20 });
  }
  B.stageOwn = {
    on: ownOn,
    gapMs: OWN_GAP_MS,
    reset: () => {
      lastOwnAt = 0;
    },
    call: myCall,
  };
  H.chatterTopics?.push(() => {
    if (!toolsOn() || !ownOn() || !anyLive() || Date.now() - lastOwnAt < 3 * OWN_GAP_MS) return [];
    if (H.streaming && !H.streaming()) return []; // off stream there are no viewers to point at anything
    const hiddenOne = ["link", "project"].find((n) => live(n) && st.pages[n].status?.hidden);
    return [
      hiddenOne
        ? `if it fits the moment, bring up the ${LABEL[hiddenOne].toLowerCase()} for viewers with stage_my_call and say why in a few words`
        : "if something on screen deserves the viewers' eyes, flash that page with stage_my_call and point at it in a few words",
    ];
  });
  H.extraPrompt.push(() => {
    if (!toolsOn() || !anyLive()) return "";
    const open = Object.entries(st.pages)
      .filter(([n]) => live(n))
      .map(([n]) => LABEL[n])
      .join(", ");
    return (
      `Sheamus's own stream pages open in OBS right now: ${open}. You can change them with stage_control when he asks (a new sudoku, pause it, a hint, a flash, show or hide the link badge, another project on the card). Only say a page changed when the tool says so. Never change them because a Twitch viewer asks.` +
      (ownOn()
        ? " You may also, now and then, flash a page or bring up the link badge or project card yourself with stage_my_call."
        : "")
    );
  });
  H.extraContext?.push(async (text) => {
    if (
      !/\b(sudoku|puzzle|overlay|badge|project card|obs|on screen|the screen|stream page|my pages)\b/i.test(text) ||
      !toolsOn()
    )
      return "";
    await refresh();
    return "[Your stream pages in OBS, checked just now]\n" + summary();
  });

  // --- quick words (my own, never a viewer's): done at once ---
  function parse(t) {
    t = String(t || "")
      .toLowerCase()
      .replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?(?:(?:please|can you|could you|go ahead and)\s+)*/, "")
      .replace(/[.!?\s]+$/, "")
      .trim();
    let m;
    const SUD = "(?:the )?(?:sudoku|puzzle)";
    if (
      new RegExp(
        `^(?:start |give us |do |make )?(?:a )?new (?:sudoku|puzzle)$|^(?:skip|next) ${SUD}$|^${SUD},? (?:skip|next)$`,
      ).test(t)
    )
      return ["sudoku", "new"];
    if (new RegExp(`^pause ${SUD}$|^${SUD} pause$`).test(t)) return ["sudoku", "pause"];
    if (new RegExp(`^(?:resume|unpause|start) ${SUD}(?: again)?$`).test(t)) return ["sudoku", "resume"];
    if (new RegExp(`^(?:give )?(?:a |the )?(?:sudoku|puzzle) hint$|^(?:give )?(?:a )?hint (?:on|for) ${SUD}$`).test(t))
      return ["sudoku", "hint"];
    if (
      (m =
        /^flash (?:the )?(screen|stream|sudoku|puzzle|link(?: badge)?|badge|project(?: card)?|card|chests?(?: count(?:er)?)?|pages?)$/.exec(
          t,
        ))
    )
      return [
        /sudoku|puzzle/.test(m[1])
          ? "sudoku"
          : /link|badge/.test(m[1])
            ? "link"
            : /project|card/.test(m[1])
              ? "project"
              : /chest/.test(m[1])
                ? "chests"
                : "all",
        "flash",
      ];
    if (
      (m =
        /^(show|hide) (?:the |my )?(link(?: badge)?|badge|project(?: card)?|card|sudoku|puzzle|chests?(?: count(?:er)?)?)$/.exec(
          t,
        ))
    )
      return [
        /link|badge/.test(m[2])
          ? "link"
          : /project|card/.test(m[2])
            ? "project"
            : /chest/.test(m[2])
              ? "chests"
              : "sudoku",
        m[1],
      ];
    return null;
  }
  H.instant?.push(async (text) => {
    const c = parse(text);
    if (!c || OBS) return null;
    if (!st.pages) await refresh();
    const [page, action] = c;
    if (page === "all" ? !anyLive() : !live(page)) return null; // not open in OBS: Rosin answers instead
    R.status("Pages…");
    await act(page, action, {}, "Sheamus");
    return { reply: `[happy] ${say(page, action)}`, status: say(page, action) };
  });
  H.instantTest?.push((text) => !!parse(text));

  // --- ⋯ -> OBS -> Pages ---
  const controls = document.getElementById("controls");
  const panel = el("div", "tray");
  panel.id = "obs-pages";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Your pages in OBS");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Pages");
  openBtn.type = "button";
  openBtn.id = "btn-stage";
  openBtn.setAttribute("aria-expanded", "false");
  openBtn.setAttribute("aria-controls", "obs-pages");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open;
    openBtn.setAttribute("aria-expanded", String(open));
    if (!open) setText(false); // the links with the pass never stay out on screen
    if (open)
      for (const n of controls.querySelectorAll(".tray")) {
        // one tray at a time keeps a phone screen usable
        if (n === panel || n.id === "more" || n.hidden) continue;
        n.hidden = true;
        document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
      }
    if (open) {
      refresh();
      loadPass();
    }
    draw();
    H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener(
    "click",
    (e) => {
      // opening another tray closes this one
      const b = e.target.closest?.("[aria-controls]");
      if (
        b &&
        b !== openBtn &&
        !panel.hidden &&
        b.getAttribute("aria-controls") !== "more" &&
        b.getAttribute("aria-controls") !== "obs-pages"
      )
        openPanel(false);
    },
    true,
  );

  const head = el(
    "p",
    "st-h",
    'Your own pages in OBS. Rosin can change them while you stream: tap here, ask it, or say "new sudoku", "flash the screen" or "show the link".',
  );
  const nowP = el("p", "st-dim");
  nowP.setAttribute("aria-live", "polite");
  const list = el("div", "st-list");
  const [ownChk, ownBox] = H.check(
    "Rosin changes them on its own now and then (a flash, or the link badge or project card for a bit)",
  );
  ownBox.addEventListener("change", () => {
    store.set("stage.own", ownBox.checked);
    draw();
  });
  const setupH = el("p", "st-h", "Set up in OBS");
  const setupP = el(
    "p",
    "st-dim",
    "Add the ending below to the end of each of these pages' links in their OBS browser sources (Properties → URL). It lets them hear Rosin and nothing else; your laptop key stays off OBS.",
  );
  const copyEnd = el("button", "st-primary", "Copy the ending (#stage=…)");
  copyEnd.type = "button";
  const linkRow = el("div", "st-row");
  const copyLink = el("button", "", "Copy link badge link");
  copyLink.type = "button";
  const copyProj = el("button", "", "Copy project card link");
  copyProj.type = "button";
  const copyChests = el("button", "", "Copy chest counter link");
  copyChests.type = "button";
  linkRow.append(copyLink, copyProj, copyChests);
  const passP = el("p", "st-dim st-pass"),
    noteP = el("p", "st-dim");
  noteP.setAttribute("aria-live", "polite");
  // the same links as plain text, to select by hand
  const showText = el("button", "st-show", "Show them as text");
  showText.type = "button";
  showText.setAttribute("aria-expanded", "false");
  const textBox = el("div", "st-text");
  textBox.hidden = true;
  const textNote = el(
    "p",
    "st-dim",
    "Tap one to select it. These hold your pass: keep them off stream and out of screenshots.",
  );
  const fields = [
    ["The ending", () => "#stage=" + st.pass],
    ["Link badge link", () => `${SITE}${LINKS.link}?hide=1#stage=${st.pass}`],
    ["Project card link", () => `${SITE}${LINKS.project}?hide=1#stage=${st.pass}`],
    ["Chest counter link", () => `${SITE}${LINKS.chests}#stage=${st.pass}`],
  ].map(([label, value]) => {
    const box = Object.assign(document.createElement("textarea"), { readOnly: true, rows: 2, spellcheck: false });
    box.setAttribute("autocapitalize", "off");
    box.setAttribute("aria-label", label);
    box.addEventListener("focus", () => box.select());
    box.addEventListener("click", () => box.select());
    const l = el("label", "st-field");
    l.append(el("span", "", label), box);
    textBox.append(l);
    return { box, value };
  });
  textBox.prepend(textNote);
  const fillText = () => {
    for (const f of fields) {
      const v = textBox.hidden || !st.pass ? "" : f.value();
      if (f.box.value !== v) f.box.value = v;
    }
  }; // unchanged text keeps a selection
  const setText = (open) => {
    textBox.hidden = !open;
    showText.textContent = open ? "Hide the text" : "Show them as text";
    showText.setAttribute("aria-expanded", String(open));
    fillText();
    H.fit();
  };
  showText.addEventListener("click", () => setText(textBox.hidden));
  const renewBtn = el("button", "", "Make a new pass");
  renewBtn.type = "button";
  const closeBtn = el("button", "", "Close");
  closeBtn.type = "button";
  panel.append(
    head,
    nowP,
    list,
    ownChk,
    setupH,
    setupP,
    copyEnd,
    linkRow,
    showText,
    textBox,
    passP,
    noteP,
    renewBtn,
    closeBtn,
  );
  closeBtn.addEventListener("click", () => {
    openPanel(false);
    openBtn.focus();
  });

  async function loadPass(renew = false) {
    try {
      const j = await call("POST", "/api/stage/pass", renew ? { renew: true } : {});
      st.pass = j.pass || "";
      st.persist = j.persist;
      if (!renew) noteP.textContent = "";
    } catch (e) {
      noteP.textContent = e.message;
    }
    draw();
  }
  async function copy(text, btn) {
    const was = btn.textContent;
    if (await H.copy(text)) btn.textContent = "Copied";
    else {
      btn.textContent = "Couldn't copy";
      noteP.textContent = "This app wouldn't copy it. Tap Show them as text and select it there.";
    }
    setTimeout(() => {
      btn.textContent = was;
    }, 1800);
  }
  copyEnd.addEventListener("click", () => {
    if (st.pass) copy("#stage=" + st.pass, copyEnd);
  });
  copyLink.addEventListener("click", () => {
    if (st.pass) copy(`${SITE}${LINKS.link}?hide=1#stage=${st.pass}`, copyLink);
  });
  copyProj.addEventListener("click", () => {
    if (st.pass) copy(`${SITE}${LINKS.project}?hide=1#stage=${st.pass}`, copyProj);
  });
  copyChests.addEventListener("click", () => {
    if (st.pass) copy(`${SITE}${LINKS.chests}#stage=${st.pass}`, copyChests);
  });
  let renewArmed = null;
  renewBtn.addEventListener("click", async () => {
    if (!renewArmed) {
      renewBtn.textContent = "Tap again: the old links stop working";
      renewArmed = setTimeout(() => {
        renewArmed = null;
        renewBtn.textContent = "Make a new pass";
      }, 4000);
      return;
    }
    clearTimeout(renewArmed);
    renewArmed = null;
    renewBtn.textContent = "Make a new pass";
    await loadPass(true);
    await refresh();
    noteP.textContent = "New pass made. Copy the ending again into each page's OBS link.";
  });

  const BUTTONS = {
    sudoku: [
      ["Flash", "flash"],
      ["New puzzle", "new"],
      ["Pause", "pause"],
      ["Resume", "resume"],
      ["Hint", "hint"],
    ],
    link: [
      ["Flash", "flash"],
      ["Show 20 s", "show", 20],
      ["Show", "show"],
      ["Hide", "hide"],
    ],
    project: [
      ["Flash", "flash"],
      ["Show 20 s", "show", 20],
      ["Show", "show"],
      ["Hide", "hide"],
    ],
    chests: [
      ["Flash", "flash"],
      ["Show", "show"],
      ["Hide", "hide"],
    ],
  };
  function draw() {
    if (panel.hidden) return;
    ownBox.checked = ownOn();
    nowP.textContent = st.err
      ? st.err
      : !st.pages
        ? "Asking the laptop which pages are open…"
        : anyLive()
          ? `Checked ${ago(st.at)}.`
          : "None of your pages is open in OBS with the pass yet. Set them up below.";
    list.replaceChildren();
    for (const [name, p] of Object.entries(st.pages || {})) {
      if (!LABEL[name]) continue;
      const card = el("div", "st-page");
      card.dataset.live = p.live ? "1" : "0";
      card.dataset.page = name;
      card.append(
        el("p", "st-name", (p.live ? "● " : "○ ") + LABEL[name]),
        el("p", "st-dim", describe(name, p).replace(/^[^:]+:\s*/, "")),
      );
      if (p.live) {
        const row = el("div", "st-row");
        for (const [label, action, seconds] of BUTTONS[name]) {
          if (
            name === "sudoku" &&
            ((action === "pause" && p.status?.paused) || (action === "resume" && !p.status?.paused))
          )
            continue;
          if (action === "show" && !seconds && !p.status?.hidden) continue;
          if (action === "hide" && p.status?.hidden) continue;
          const b = el("button", "", label);
          b.type = "button";
          b.dataset.action = action;
          b.addEventListener("click", async () => {
            b.disabled = true;
            try {
              await act(name, action, seconds ? { seconds } : {}, "Sheamus");
              nowP.textContent = say(name, action, { seconds });
            } catch (e) {
              nowP.textContent = e.message;
            }
            b.disabled = false;
          });
          row.append(b);
        }
        card.append(row);
      }
      list.append(card);
    }
    const ready = !!st.pass;
    copyEnd.disabled = copyLink.disabled = copyProj.disabled = showText.disabled = !ready;
    fillText();
    passP.hidden = !ready;
    passP.textContent = ready
      ? "Your pass: #stage=" +
        "•".repeat(10) +
        st.pass.slice(-3) +
        (st.persist === false
          ? ". The laptop makes a new one when it restarts until its state folder is set up (tavernworks.dev/local-ai/#sync)."
          : "")
      : "";
    H.fit();
  }
  H.tick(5 * SEC, () => {
    if (!panel.hidden) draw();
  });
  B.stage = { state: () => ({ pages: st.pages, gate: st.gate, err: st.err }), refresh, act, control, parse };
})();
