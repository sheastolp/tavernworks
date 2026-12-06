/* rosin-menu.js: the ⋯ menu, sorted into a few groups (load last, after rosin-mirror.js).
 *
 * Every other rosin-*.js file still makes its own button (H.quick.append) and settings rows (H.more.append), exactly as
 * before. This file only moves them, once they exist, into:
 *
 *   top row (one tap):  Host, I'm back (only while Rosin hosts alone), Watch, Chests (only around Fortnite), Music
 *   groups (tap to open one at a time, the last one opened stays open on this device):
 *     Stream ›    Twitch, OBS, Pages, Words, Races, Stream window, Discord
 *     Video ›     Clip, Clips, YouTube (AI video waits for the AI Pool split and isn't in the menu)
 *     Rosin ›     Faces (Blink now sits inside Faces), Compass, Initiative, Changes, Mail
 *     Settings ›  tabs: You & laptop · Voice · Listening · Screen (and Other, for anything new)
 *   bottom: which Rosin and whether it syncs (unchanged)
 *
 * The Twitch channel box and "Answer this Twitch chat" move into ⋯ → Twitch, next to the rest of the Twitch settings.
 * A button another file adds later (a new feature) lands in its group from GROUP_OF, or in Stream, so nothing is ever
 * lost. Other files can also file one themselves: RosinBrain.menu.file(button, "stream" | "video" | "rosin" | "top").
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
    { key: "stream", label: "Stream", ids: ["btn-twitch", "btn-obsws", "btn-stage", "btn-wos", "btn-marbles", "btn-mcplay", "btn-stream", "btn-discord"] },
    { key: "video", label: "Video", ids: ["btn-clip", "btn-clips", "btn-yt"] },
    { key: "rosin", label: "Rosin", ids: ["btn-faces", "btn-compass", "btn-mind", "btn-initiative", "btn-changes", "btn-lore", "btn-mail"] },
  ];
  const TOP = ["btn-host", "btn-imback", "btn-watch", "btn-chests", "btn-music"];
  const GROUP_OF = {};
  for (const g of GROUPS) for (const id of g.ids) GROUP_OF[id] = g.key;

  let tidyQueued = false;   // see tidy(), further down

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

  // ---------- buttons into their places ----------
  function file(btn, key) {
    if (!btn || btn.closest(".menu-sub") && !key) return;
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

  // Blink lives in the Faces tray now (B still blinks from the keyboard).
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

  for (const b of [...quick.children]) if (b.tagName === "BUTTON" && b.id !== "btn-blink") file(b);
  file(back, "top");
  // Buttons added later (a feature that sets itself up after a moment, or a new one) are filed as they come.
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && n.tagName === "BUTTON" && !TOP.includes(n.id)) file(n);
  }).observe(quick, { childList: true });

  // ---------- settings: everything else that was in ⋯, in tabs ----------
  const TABS = [
    { key: "you", label: "You & laptop" },
    { key: "voice", label: "Voice" },
    { key: "listen", label: "Listening" },
    { key: "screen", label: "Screen" },
    { key: "other", label: "Other" },
  ];
  // Which tab a row goes in, by what it says (rows are made by several files, most without ids).
  const RULES = [
    ["you", /^(Laptop key|Your name|This device|Model|Web search|Rosin can use my Google|New chat|How often)\b/],
    ["you", /^Save key/],
    ["voice", /^(Mood|Voice$|Rosin's voice|Speed|Pitch|Test voice|Subtitles|Want a better voice|The laptop's natural voices)/],
    ["listen", /^(Speech to text|Pause before sending|On a call|Microphone|Listen for)/],
    ["screen", /^(Keep screen on|Float over other apps|Minimize Rosin|Full screen|Hide controls|Demo mode)/],
  ];
  const tabRow = el("div", "menu-tabs"); tabRow.setAttribute("role", "tablist");
  const panes = {}, tabBtns = {};
  for (const t of TABS) {
    const b = el("button", "menu-tab", t.label); b.type = "button"; b.setAttribute("role", "tab"); b.dataset.tab = t.key;
    const p = el("div", "menu-pane"); p.dataset.tab = t.key; p.setAttribute("role", "tabpanel"); p.setAttribute("aria-label", t.label);
    b.addEventListener("click", () => showTab(t.key));
    tabRow.append(b); panes[t.key] = p; tabBtns[t.key] = b;
  }
  subs.settings.append(tabRow, ...TABS.map((t) => panes[t.key]));
  let curTab = TABS.some((t) => t.key === store.get("menu.tab", "you")) ? store.get("menu.tab", "you") : "you";
  function showTab(key) {
    if (!panes[key] || !hasRows(key)) key = TABS.find((t) => hasRows(t.key))?.key || "you";
    curTab = key; store.set("menu.tab", key);
    for (const t of TABS) { panes[t.key].hidden = t.key !== key; tabBtns[t.key].setAttribute("aria-selected", String(t.key === key)); tabBtns[t.key].setAttribute("aria-pressed", String(t.key === key)); }
    H.fit();
  }
  const textOf = (n) => {
    if (n.classList?.contains("field")) return (n.firstChild?.textContent || "").trim();
    return (n.textContent || "").trim();
  };
  function tabFor(n) {
    if (n.classList.contains("key-row")) return "you";
    if (n.classList.contains("voice-note")) return "voice";
    if (n.classList.contains("g-setting")) return "you";
    if (n.classList.contains("ear-box")) return "listen";
    const t = textOf(n);
    for (const [k, re] of RULES) if (re.test(t)) return k;
    return "other";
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
      panes[tabFor(n)].append(n);
    }
    tidy();
  }
  sortRows();
  // Rows added later (the Android app's float switch, a new setting) are sorted as they come.
  new MutationObserver(() => sortRows()).observe(more, { childList: true });

  // ---------- empty groups and tabs hide ----------
  const shows = (n) => !n.hidden && getComputedStyle(n).display !== "none";
  function hasRows(key) { return [...panes[key].children].some((n) => !n.hidden && (n.offsetParent || getComputedStyle(n).display !== "none")); }
  function tidy() {
    if (tidyQueued) return; tidyQueued = true;
    requestAnimationFrame(() => {
      tidyQueued = false;
      for (const g of GROUPS) toggles[g.key].hidden = ![...subs[g.key].children].some(shows);
      for (const t of TABS) tabBtns[t.key].hidden = !hasRows(t.key);
      if (openKey && toggles[openKey].hidden) openGroup("", false);
    });
  }
  const watchHidden = new MutationObserver(tidy);
  watchHidden.observe(more, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("resize", tidy);
  // Opening ⋯ re-checks (a setting may have shown or hidden a button while it was closed).
  document.getElementById("btn-more")?.addEventListener("click", () => { if (!more.hidden) { tidy(); if (openKey === "settings") showTab(curTab); } });

  openGroup(store.get("menu.group", ""), false);
  tidy();

  B.menu = { file, open: openGroup, tab: showTab, groups: () => GROUPS.map((g) => ({ key: g.key, ids: [...subs[g.key].children].map((n) => n.id) })) };
})();
