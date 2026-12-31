/* rosin-menu.js: the ⋯ menu, condensed (load last, after rosin-mirror.js).
 *
 * Every other rosin-*.js file still makes its own button (H.quick.append), panel and settings rows (H.more.append),
 * exactly as before. This file only moves them, once they exist, so fewer choices show at once:
 *
 *   top row (one tap):  Host, I'm back (only while Rosin hosts alone), Watch, Chests (only around Fortnite), Music, Clips
 *   groups (tap to open one at a time, the last one opened stays open on this device):
 *     Stream ›    Twitch, OBS, Discord
 *     Rosin ›     Faces (Blink sits inside Faces), Mind, Lore, Changes, Mail
 *     Settings ›  two tabs: General · Voice & mic (and Other, for anything new)
 *   bottom: which Rosin and whether it syncs (unchanged)
 *
 * Buttons that belong with another feature sit in a small row above that feature's panel, shown while it's open:
 *     OBS:   Pages, Stream window          Watch: Words, Races
 *     Clips: Clip (Rosin talking), YouTube Mind:  Initiative, Compass
 * If that panel can't open on this device, its buttons fall back into a group, so nothing is ever out of reach.
 *
 * Inside the panels and the settings tabs, the everyday choices stay in sight and the set-once or rarely changed ones
 * fold under one line (a <details>), closed by default; each fold remembers open or closed per device.
 *
 * The Twitch channel box and "Answer this Twitch chat" move into ⋯ → Twitch, next to the rest of the Twitch settings.
 * A button another file adds later (a new feature) lands in its group from GROUP_OF, or in Stream, so nothing is ever
 * lost. Other files can also file one themselves: RosinBrain.menu.file(button, "stream" | "rosin" | "top").
 * Nothing about what a button or setting does changes here, and every one is still reachable.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR || R.OBS) return;
  const more = document.getElementById("more"), quick = H.quick;
  if (!more || !quick) return;
  const store = H.store;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  const GROUPS = [
    { key: "stream", label: "Stream", ids: ["btn-twitch", "btn-obsws", "btn-mcplay", "btn-spire", "btn-discord"] },
    { key: "rosin", label: "Rosin", ids: ["btn-faces", "btn-mind", "btn-lore", "btn-changes", "btn-mail", "btn-miner"] },
  ];
  const TOP = ["btn-host", "btn-imback", "btn-watch", "btn-chests", "btn-music", "btn-clips"];
  const GROUP_OF = {};
  for (const g of GROUPS) for (const id of g.ids) GROUP_OF[id] = g.key;
  // Buttons that sit with another feature's panel. back: where they go if that panel can't open here.
  const LINKS = [
    { panel: "obsws", ids: ["btn-stage", "btn-stream"], back: "stream" },
    { panel: "watch", ids: ["btn-wos", "btn-marbles"], back: "stream" },
    { panel: "clips", ids: ["btn-clip", "btn-yt"], back: "top" },
    { panel: "mind", ids: ["btn-initiative", "btn-compass"], back: "rosin" },
  ];
  const LINK_OF = {};
  for (const l of LINKS) for (const id of l.ids) LINK_OF[id] = l;

  let tidyQueued = false;   // see tidy(), further down
  let watchHidden = null;   // set further down; re-checks when a row shows or hides

  // ---------- the layout ----------
  quick.classList.add("menu-top");
  const groupRow = el("div", "menu-groups");
  const subs = {}, toggles = {};
  const all = [...GROUPS, { key: "settings", label: "Settings" }];
  for (const g of all) {
    const t = el("button", "menu-group", g.label); t.type = "button"; t.id = "menu-btn-" + g.key;
    t.setAttribute("aria-expanded", "false"); t.setAttribute("aria-controls", "menu-" + g.key);
    const s = el("div", "menu-sub"); s.id = "menu-" + g.key; s.hidden = true; s.setAttribute("role", "group"); s.setAttribute("aria-label", g.label);
    groupRow.append(t); subs[g.key] = s; toggles[g.key] = t;
    t.addEventListener("click", () => openGroup(s.hidden ? g.key : ""));
  }
  quick.after(groupRow, ...all.map((g) => subs[g.key]));

  let openKey = "";
  function openGroup(key, remember = true) {
    openKey = subs[key] ? key : "";
    for (const g of all) { subs[g.key].hidden = g.key !== openKey; toggles[g.key].setAttribute("aria-expanded", String(g.key === openKey)); }
    if (remember) store.set("menu.group", openKey);
    if (openKey === "settings") showTab(curTab);
    H.fit();
    if (openKey) requestAnimationFrame(() => { const s = subs[openKey]; if (s.getBoundingClientRect().bottom > more.getBoundingClientRect().bottom) s.scrollIntoView({ block: "nearest" }); });
  }

  // ---------- the small rows of buttons above a feature's panel ----------
  const strips = {};
  const panelOpener = (id) => [...more.querySelectorAll(`[aria-controls="${id}"]`)].find((b) => b.tagName === "BUTTON" && !b.classList.contains("menu-group"));
  function strip(l) {
    if (strips[l.panel]) return strips[l.panel];
    const s = el("div", "menu-links"); s.id = "links-" + l.panel; s.hidden = true; s.setAttribute("role", "group");
    s.setAttribute("aria-label", "Also here");
    // A button here that opens its own panel closes the one it sits above, the way that panel's own Close button does.
    s.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b || !b.getAttribute("aria-controls")) return;
      setTimeout(() => {
        const host = document.getElementById(l.panel), to = document.getElementById(b.getAttribute("aria-controls"));
        if (!host || host.hidden || !to || to.hidden) return;
        const close = [...host.querySelectorAll(":scope > button")].reverse().find((x) => /^close$/i.test(x.textContent.trim()));
        if (close) close.click();
        else { host.hidden = true; document.querySelectorAll(`[aria-controls="${l.panel}"]`).forEach((x) => x.setAttribute("aria-expanded", "false")); }
        drawStrips(); H.fit();
      }, 0);
    });
    strips[l.panel] = s;
    return s;
  }
  // Is the feature's panel there, with its button in ⋯ (or the top row), on this device?
  function linkHome(l) {
    const p = document.getElementById(l.panel), b = panelOpener(l.panel);
    return !!(p && b && !b.hidden && getComputedStyle(b).display !== "none");
  }
  function placeLink(btn, l) {
    if (linkHome(l)) {
      const p = document.getElementById(l.panel), s = strip(l);
      if (s.nextElementSibling !== p) p.before(s);
      const order = l.ids.indexOf(btn.id), next = [...s.children].find((n) => l.ids.indexOf(n.id) > order);
      if (btn.parentNode !== s) { if (next) s.insertBefore(btn, next); else s.append(btn); }
      if (!s.dataset.watching) {
        s.dataset.watching = "1";
        new MutationObserver(() => drawStrips()).observe(p, { attributes: true, attributeFilter: ["hidden"] });
      }
    } else if (!btn.closest(".menu-sub, .menu-top") || btn.closest(".menu-links")) {
      file(btn, l.back);
    }
  }
  function drawStrips() {
    for (const l of LINKS) {
      const s = strips[l.panel]; if (!s) continue;
      const p = document.getElementById(l.panel);
      s.hidden = !p || p.hidden || ![...s.children].some((n) => !n.hidden && getComputedStyle(n).display !== "none");
    }
    // The open panel gives up the strip's height, so the strip never slides under Rosin's name card on a short screen.
    const shown = Object.values(strips).find((x) => !x.hidden);
    document.documentElement.style.setProperty("--strip-h", shown ? (shown.offsetHeight + 8) + "px" : "0px");
  }
  // Re-checks where each linked button belongs (a panel's button can show or hide after a moment).
  function relink() {
    for (const l of LINKS) for (const id of l.ids) {
      const b = document.getElementById(id);
      if (!b) continue;
      const inStrip = !!b.closest(".menu-links");
      if (inStrip !== linkHome(l)) placeLink(b, l);
    }
    drawStrips();
  }

  // ---------- buttons into their places ----------
  function file(btn, key) {
    if (!btn) return;
    if (!key && LINK_OF[btn.id]) { placeLink(btn, LINK_OF[btn.id]); return; }
    if (btn.closest(".menu-sub") && !key) return;
    const g = key || GROUP_OF[btn.id] || (TOP.includes(btn.id) ? "top" : "stream");
    if (g === "top") {
      const order = TOP.indexOf(btn.id);
      const next = [...quick.children].find((n) => TOP.indexOf(n.id) > order);
      if (order >= 0 && next) quick.insertBefore(btn, next); else quick.append(btn);
    } else {
      const s = subs[g] || subs.stream, ids = GROUPS.find((x) => x.key === g)?.ids || [];
      const order = ids.indexOf(btn.id);
      const next = order >= 0 ? [...s.children].find((n) => ids.indexOf(n.id) > order) : null;
      if (next) s.insertBefore(btn, next); else s.append(btn);
    }
    tidy();
  }

  // Blink lives in the Faces tray (B still blinks from the keyboard).
  const blink = document.getElementById("btn-blink"), faces = document.getElementById("faces");
  if (blink && faces) { blink.classList.add("faces-blink"); faces.append(blink); }

  // I'm back, one tap from ⋯ while Rosin hosts alone (the chip on the main screen does the same).
  const back = el("button", "menu-back", "I'm back"); back.type = "button"; back.id = "btn-imback"; back.hidden = true;
  back.setAttribute("aria-label", "I'm back: Rosin hands the show back to you");
  // Hidden at once; Rosin's host check (once a second) shows it again if it still hosts, e.g. his mic is still muted in OBS.
  back.addEventListener("click", () => { try { B.solo?.back(); B.solo?.draw(); } catch {} back.hidden = true; tidy(); });
  const soloChip = document.querySelector(".solo-chip");
  function drawBack() { back.hidden = !(B.solo?.hosting?.()); }
  if (soloChip) new MutationObserver(drawBack).observe(soloChip, { attributes: true, attributeFilter: ["hidden"] });
  drawBack();

  const firstPass = [...quick.children].filter((b) => b.tagName === "BUTTON" && b.id !== "btn-blink");
  for (const b of firstPass) if (!LINK_OF[b.id]) file(b);
  file(back, "top");
  for (const b of firstPass) if (LINK_OF[b.id]) file(b);   // after the rest, so the panels' own buttons are in place
  // Buttons added later (a feature that sets itself up after a moment, or a new one) are filed as they come.
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && n.tagName === "BUTTON" && !TOP.includes(n.id)) file(n);
  }).observe(quick, { childList: true });

  // ---------- folds: rarely changed choices under one line, closed by default ----------
  const textOf = (n) => {
    if (n.classList?.contains("field")) return (n.firstChild?.textContent || "").trim();
    return (n.textContent || "").trim();
  };
  const matches = (n, m) => typeof m === "function" ? m(n) : typeof m === "string" ? n.matches(m) : m.test(textOf(n));
  function makeFold(id, label, like) {
    const d = el("details", "menu-fold"); d.id = "fold-" + id;
    d.append(el("summary", "", label));
    const body = el("div", "menu-fold-body"); d.append(body);
    if (like) {   // the fold's rows lay out like the rows around them (a column in most panels, wrapping rows in ⋯)
      const col = getComputedStyle(like).flexDirection === "column";
      body.style.flexDirection = col ? "column" : "row";
      body.style.flexWrap = col ? "nowrap" : "wrap";
      if (col) body.style.alignItems = "stretch";
    }
    d.open = !!store.get("menu.fold." + id, false);
    d.addEventListener("toggle", () => { store.set("menu.fold." + id, d.open); H.fit(); });
    return d;
  }
  // Each: the panel, the box inside it whose rows fold (default the panel itself), and which rows: matchers, or a
  // range [first, until] of rows (until not included; null runs up to the panel's Close button).
  const FOLDS = [
    { id: "host-solo", panel: "host", within: ".h-who", label: "More hosting options",
      rows: [/^Count me away after/, /^Tell chat when I leave/, "p.h-dim"] },
    { id: "host-powers", panel: "host", label: "Choose each power",
      rows: [/^Twitch app Client ID/, ".h-powers", (n) => n.matches("p.h-dim") && /^Always:/.test(textOf(n))] },
    { id: "host-extras", panel: "host", label: "Ad breaks and redeems", rows: [".h-ads"] },
    { id: "music", panel: "music", within: ".sp-player", label: "Music options", rows: [".sp-foot"] },
    { id: "twitch-answer", panel: "twitch", label: "More answer options",
      rows: [/^Answer one line in every/, /^At most one answer every/, /^Rosin always skips/, /^Other bots to ignore/, /^Rosin already ignores/] },
    { id: "twitch-quiet", panel: "twitch", label: "Viewers Rosin leaves alone", range: [/^Viewers Rosin leaves alone$/, /^In chat$/] },
    { id: "twitch-account", panel: "twitch", label: "Chat account and devices", range: [/^In chat$/, null] },
    { id: "discord-voice", panel: "discord", within: ".dc-voice", label: "More voice options", range: [/^In voice, Rosin answers/, null] },
    { id: "initiative", panel: "initiative", label: "On stream, on screen and everyday", range: [/^On stream$/, null] },
    { id: "watch", panel: "watch", label: "Sudoku options",
      rows: [/^Rosin's moves/, /^A move is typed like/, /^Rosin can talk about what's on the shared screen/] },
    { id: "fortnite", panel: "watch", within: "#fn-sec", label: "Chest counting options and tips",
      rows: [/^Fortnite mode/, /^Rosin says a word when a chest/,
        /^Start a new stream's count/, /^Count chests with the buttons/, /^On the Rosin Windows app/, /^Clips: /, /^For viewers:/] },
    { id: "lore", panel: "lore", label: "Canon changes and owner token",
      rows: [/^Change to make in the canon/, /^Make it a change/, /^Orrery owner token/, /^Save token/] },
    { id: "pages", panel: "obs-pages", label: "Set up in OBS", range: [/^Set up in OBS$/, null] },
    { id: "compass", panel: "compass", label: "Compass settings", range: [/^Track my mood over time/, null] },
    { id: "mcplay-more", panel: "mcplay", label: "More Minecraft options", rows: [/^Sign-in/, /^Stream view/, /^Version/] },
    { id: "mcplay-obs", panel: "mcplay", label: "Set up in OBS", range: [/^On stream$/, null] },
    { id: "spire-setup", panel: "spire", label: "Set up the game", range: [/^Set up the game$/, /^On stream \(OBS\)$/] },
    { id: "spire-obs", panel: "spire", label: "On stream (OBS)", range: [/^On stream \(OBS\)$/, null] },
    { id: "miner-setup", panel: "miner", label: "Miner address and password", range: [/^Your miner$/, null] },
    { id: "wos", panel: "wos", label: "Words options",
      rows: [/^How often/, /^How many/, /^Leave the longest words/, /^The game in OBS/, /^Onrizon/] },
  ];
  const isClose = (n) => n.tagName === "BUTTON" && /^close$/i.test(n.textContent.trim());
  const folds = [];
  function buildFold(f) {
    if (f.done) return;
    const panel = document.getElementById(f.panel); if (!panel) return;
    const box = f.within ? panel.querySelector(f.within) : panel; if (!box) return;
    const kids = [...box.children].filter((n) => !n.classList.contains("menu-fold"));
    let pick;
    if (f.range) {
      const a = kids.findIndex((n) => matches(n, f.range[0])); if (a < 0) return;
      let z = f.range[1] ? kids.findIndex((n, i) => i > a && matches(n, f.range[1])) : -1;
      if (z < 0) z = kids.findIndex((n, i) => i > a && isClose(n));
      pick = kids.slice(a, z < 0 ? kids.length : z);
    } else pick = kids.filter((n) => f.rows.some((m) => matches(n, m)));
    if (!pick.length) return;
    const d = makeFold(f.id, f.label, box);
    pick[0].before(d); d.lastChild.append(...pick);
    f.done = true; f.el = d; folds.push(d);
    watchHidden?.observe(d, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  }
  const buildFolds = () => { for (const f of FOLDS) buildFold(f); };
  buildFolds();
  // Panels that set themselves up a little later get their folds then.
  if (FOLDS.some((f) => !f.done)) {
    const controls = document.getElementById("controls") || document.body;
    const mo = new MutationObserver(() => { buildFolds(); if (FOLDS.every((f) => f.done)) mo.disconnect(); tidy(); });
    mo.observe(controls, { childList: true, subtree: true });
    setTimeout(() => mo.disconnect(), 120000);
  }

  // ---------- settings: everything else that was in ⋯, in two tabs ----------
  const TABS = [
    { key: "you", label: "General" },
    { key: "voice", label: "Voice & mic" },
    { key: "other", label: "Other" },
  ];
  // Which tab a row goes in, and whether it sits under "More options", by what it says (most rows have no ids).
  const RULES = [
    ["you", /^(Your name|Web search|New chat|Keep screen on|Float over other apps|Minimize Rosin|Full screen|Hide controls)\b/, false],
    ["you", /^(Laptop key|Save key|This device|Model|How often|Rosin can use my Google|Demo mode)\b/, true],
    ["voice", /^(Voice$|Subtitles|Mood)/, false],
    ["voice", /^(Rosin's voice|Speed|Pitch|Test voice|Want a better voice|The laptop's natural voices|Speech to text|Pause before sending|On a call|Microphone|Listen for)/, true],
  ];
  const tabRow = el("div", "menu-tabs"); tabRow.setAttribute("role", "tablist");
  const panes = {}, tabBtns = {}, paneFolds = {};
  for (const t of TABS) {
    const b = el("button", "menu-tab", t.label); b.type = "button"; b.setAttribute("role", "tab"); b.dataset.tab = t.key;
    const p = el("div", "menu-pane"); p.dataset.tab = t.key; p.setAttribute("role", "tabpanel"); p.setAttribute("aria-label", t.label);
    b.addEventListener("click", () => showTab(t.key));
    tabRow.append(b); panes[t.key] = p; tabBtns[t.key] = b;
    if (t.key !== "other") { paneFolds[t.key] = makeFold("settings-" + t.key, "More options"); p.append(paneFolds[t.key]); }
  }
  subs.settings.append(tabRow, ...TABS.map((t) => panes[t.key]));
  const OLD_TAB = { listen: "voice", screen: "you" };   // the four tabs before were You & laptop, Voice, Listening, Screen
  let curTab = store.get("menu.tab", "you"); curTab = OLD_TAB[curTab] || curTab;
  if (!TABS.some((t) => t.key === curTab)) curTab = "you";
  function showTab(key) {
    key = OLD_TAB[key] || key;
    if (!panes[key] || !hasRows(key)) key = TABS.find((t) => hasRows(t.key))?.key || "you";
    curTab = key; store.set("menu.tab", key);
    for (const t of TABS) { panes[t.key].hidden = t.key !== key; tabBtns[t.key].setAttribute("aria-selected", String(t.key === key)); tabBtns[t.key].setAttribute("aria-pressed", String(t.key === key)); }
    H.fit();
  }
  function placeFor(n) {
    if (n.classList.contains("key-row")) return ["you", true];
    if (n.classList.contains("g-setting")) return ["you", true];
    if (n.classList.contains("voice-note")) return ["voice", true];
    if (n.classList.contains("ear-box")) return ["voice", true];
    const t = textOf(n);
    for (const [k, re, folded] of RULES) if (re.test(t)) return [k, folded];
    return ["other", false];
  }
  // Twitch's two settings join the rest of Twitch in ⋯ → Twitch, at the top.
  const twitch = document.getElementById("twitch");
  const KEEP = new Set([quick, groupRow, ...Object.values(subs)]);
  function sortRows() {
    for (const n of [...more.children]) {
      if (KEEP.has(n) || n.id === "ver" || n.classList.contains("ver") || n.classList.contains("sync-ver")) continue;
      const t = textOf(n);
      if (twitch && (/^Twitch channel/.test(t) && n.classList.contains("field") || /^Answer this Twitch chat/.test(t))) {
        n.classList.add("tw-moved");
        const firstH = twitch.querySelector(".tw-h");
        const moved = twitch.querySelectorAll(".tw-moved");
        if (moved.length) moved[moved.length - 1].after(n); else if (firstH) twitch.insertBefore(n, firstH); else twitch.prepend(n);
        continue;
      }
      const [k, folded] = placeFor(n);
      if (folded && paneFolds[k]) paneFolds[k].lastChild.append(n);
      else if (paneFolds[k]) panes[k].insertBefore(n, paneFolds[k]);
      else panes[k].append(n);
    }
    openKeyFold();
    tidy();
  }
  // With no laptop key yet on this device, General's "More options" opens, since the key is where to start.
  let keyFoldChecked = false;
  function openKeyFold() {
    if (keyFoldChecked || !paneFolds.you) return;
    keyFoldChecked = true;
    let has = true;
    try { has = !!localStorage.getItem("tavernworks.gateKey"); } catch {}
    if (!has && store.get("menu.fold.settings-you", null) == null) paneFolds.you.open = true;
  }
  sortRows();
  // Rows added later (the Android app's float switch, a new setting) are sorted as they come.
  new MutationObserver(() => sortRows()).observe(more, { childList: true });

  // ---------- empty groups, tabs and folds hide ----------
  const shows = (n) => !n.hidden && getComputedStyle(n).display !== "none";
  function hasRows(key) { return [...panes[key].children].some((n) => n.classList.contains("menu-fold") ? !n.hidden : shows(n)); }
  function tidy() {
    if (tidyQueued) return; tidyQueued = true;
    requestAnimationFrame(() => {
      tidyQueued = false;
      for (const d of [...folds, ...Object.values(paneFolds)]) d.hidden = ![...d.lastChild.children].some(shows);
      relink();
      for (const g of GROUPS) toggles[g.key].hidden = ![...subs[g.key].children].some(shows);
      for (const t of TABS) tabBtns[t.key].hidden = !hasRows(t.key);
      if (openKey && toggles[openKey].hidden) openGroup("", false);
    });
  }
  watchHidden = new MutationObserver(tidy);
  watchHidden.observe(more, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  for (const d of folds) watchHidden.observe(d, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("resize", tidy);
  // Opening ⋯ re-checks (a setting may have shown or hidden a button while it was closed).
  document.getElementById("btn-more")?.addEventListener("click", () => { if (!more.hidden) { tidy(); if (openKey === "settings") showTab(curTab); } });
  // Any tap re-checks after it lands (a panel opening, a row inside one showing or hiding).
  document.addEventListener("click", () => setTimeout(tidy, 0), true);

  openGroup(store.get("menu.group", ""), false);
  tidy();

  // Shows a button wherever it now lives: opens ⋯ and its group, or the panel it sits above.
  function reveal(id) {
    const b = document.getElementById(id); if (!b) return false;
    const s = b.closest(".menu-links");
    if (s) {
      const pid = s.id.slice(6), p = document.getElementById(pid), opener = panelOpener(pid);
      if (p && p.hidden && opener) { if (more.hidden) document.getElementById("btn-more")?.click(); reveal(opener.id); opener.click(); }
      drawStrips(); return true;
    }
    if (more.hidden) document.getElementById("btn-more")?.click();
    const sub = b.closest(".menu-sub"); if (sub) openGroup(sub.id.slice(5), false);
    return true;
  }
  B.menu = { file, open: openGroup, tab: showTab, reveal,
    groups: () => GROUPS.map((g) => ({ key: g.key, ids: [...subs[g.key].children].map((n) => n.id) })),
    links: () => LINKS.map((l) => ({ panel: l.panel, ids: [...(strips[l.panel]?.children || [])].map((n) => n.id) })) };
})();
