/* stage.js: lets Rosin change Sheamus's own tavernworks pages while they run as OBS browser sources.
 *
 * A page loads this (the sudoku, the link badge, the project card, the Fortnite chest counter). It waits on his laptop's gate for Rosin's commands
 * and does them: flash the page, show or hide it, reload it, and the page's own things (a new sudoku, a hint, another
 * project on the card). Rosin sends them from any of his devices (⋯ → OBS → Pages, its tools, or a few plain words).
 * No OBS WebSocket: each page listens for itself. Nothing shows on screen but what the command asks for.
 *
 * It only runs with a stage pass, which comes from Rosin's ⋯ → OBS → Pages: the OBS link ends in #stage=…, and the page keeps
 * the pass in this browser (OBS shares it between its browser sources). Without one (anyone else opening the page),
 * this does nothing at all. A laptop key saved in this browser works too.
 *
 *   <script src="/stage.js" data-page="link"></script>
 *   window.TavernStage.on(action, (cmd) => …)       a page's own actions (cmd: { action, value, seconds })
 *   window.TavernStage.status = () => ({ … })       a few words and numbers about what it shows, for Rosin
 *   ?hide=1   the page starts hidden, so Rosin can bring it up now and then
 */
(() => {
  if (window.TavernStage) return;
  const GATE = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net:10000";
  const PASS = "tavernworks.stagePass", KEY = "tavernworks.gateKey";
  const me = document.currentScript;
  const path = location.pathname;
  const page = me?.dataset.page || (/\/sudoku\/play\//.test(path) ? "sudoku" : /\/overlays\/link/.test(path) ? "link" : /\/overlays\/project/.test(path) ? "project" : /\/overlays\/chests/.test(path) ? "chests" : "");
  const q = new URLSearchParams(location.search);
  const ls = { get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

  // The pass from the OBS link (#stage=…): kept here, and dropped from the address.
  const m = /(?:^#|&)stage=([A-Za-z0-9_-]{16,64})/.exec(location.hash);
  if (m) {
    ls.set(PASS, m[1]);
    const rest = location.hash.replace(/(^#|&)stage=[^&]*/, "$1").replace(/^#&/, "#").replace(/^#$/, "");
    try { history.replaceState(null, "", location.pathname + location.search + rest); } catch {}
  }
  const handlers = {};
  const S = window.TavernStage = { page, on: (a, f) => { handlers[a] = f; }, status: null, did: [] };
  if (!page) return;

  // ---------- what every page can do ----------
  const css = document.createElement("style");
  css.textContent = `
    html.ts-hidden body{opacity:0!important;transition:opacity .45s ease}
    html.ts-shown body{transition:opacity .45s ease}
    .ts-flash{position:fixed;inset:0;pointer-events:none;z-index:2147483647;border-radius:0;
      box-shadow:inset 0 0 0 6px rgba(245,200,115,.95),inset 0 0 70px 18px rgba(224,168,74,.75);
      background:radial-gradient(ellipse at center,rgba(245,200,115,.0) 55%,rgba(245,200,115,.22));
      animation:ts-pulse var(--ts-beat,.7s) ease-in-out var(--ts-times,3) both}
    @keyframes ts-pulse{0%,100%{opacity:0}45%{opacity:1}}`;
  (document.head || document.documentElement).append(css);
  const root = document.documentElement;
  let hideTimer = null;
  function setShown(on, seconds) {
    clearTimeout(hideTimer);
    root.classList.toggle("ts-hidden", !on); root.classList.toggle("ts-shown", on);
    if (seconds > 0) hideTimer = setTimeout(() => setShown(!on, 0), seconds * 1000);
  }
  if (q.get("hide") === "1") root.classList.add("ts-hidden");
  function flash(seconds) {
    const beat = 0.7, times = Math.max(1, Math.min(8, Math.round((seconds || 2.1) / beat)));
    const f = document.createElement("div");
    f.className = "ts-flash"; f.style.setProperty("--ts-beat", beat + "s"); f.style.setProperty("--ts-times", String(times));
    (document.body || root).append(f);
    setTimeout(() => f.remove(), times * beat * 1000 + 200);
  }
  const common = {
    flash: (c) => flash(c.seconds),
    show: (c) => setShown(true, c.seconds),
    hide: (c) => setShown(false, c.seconds),
    reload: () => setTimeout(() => location.reload(), 300),
  };

  // ---------- the sudoku: through its own control channel (the same one its control page uses) ----------
  if (page === "sudoku") {
    const NS = "numbersonstream.";
    const read = (k) => { try { return JSON.parse(localStorage.getItem(NS + k)); } catch { return null; } };
    let bc = null; try { bc = new BroadcastChannel("numbersonstream"); } catch {}
    const send = (cmd, arg = "") => {
      const c = { id: Math.random().toString(36).slice(2) + Date.now(), cmd, arg: String(arg), t: Date.now() };
      ls.set(NS + "cmd", JSON.stringify(c));   // the other sudoku sources in OBS
      if (bc) bc.postMessage(c);               // this page (and they) hear it here
    };
    const LEVEL = /^(?:auto|adaptive|rotate|cycle|easy|medium|hard|expert|(?:fixed |auto )?(?:[1-9]|1\d|20))$/i;
    const VARIANTS = ["classic", "diagonal", "windoku", "centerdot", "asterisk", "mix"];
    Object.assign(handlers, {
      new: () => send("new"), pause: () => send("pause"), resume: () => send("resume"), hint: () => send("hint"), clearnotes: () => send("clearnotes"),
      level: (c) => { const v = String(c.value || "").trim().toLowerCase(); if (LEVEL.test(v)) send("level", /^\d+$/.test(v) ? "fixed " + v : v); },
      variant: (c) => { const v = String(c.value || "").trim().toLowerCase().replace(/[\s-]/g, ""); if (VARIANTS.includes(v)) send("variant", v); },
    });
    // The board as it stands (the numbers given and the ones chat got right; a wrong guess never stays), as 81 characters
    // with "." for an empty cell, in two halves because the laptop keeps status words short. Rosin's ⋯ → Watch plays
    // along from this, like a viewer. The answers never leave the page.
    const board = () => {
      const g = read("current")?.grid;
      return Array.isArray(g) && g.length === 81 ? g.map((v) => (v >= 1 && v <= 9 ? String(v) : ".")).join("") : "";
    };
    S.status = () => {
      const cur = read("current"), set = read("settings") || {}, st = read("status") || {};
      const filled = cur && Array.isArray(cur.grid) ? cur.grid.filter(Boolean).length : 0;
      const b = board();
      return { level: cur?.level || 0, variant: cur?.variant || "", filled, paused: !!read("paused")?.paused, chat: st.text || "",
        nextLevel: set.level || 0, mode: set.mode || "", players: cur?.scores ? Object.keys(cur.scores).length : 0,
        round: cur?.round || 0, b1: b.slice(0, 45), b2: b.slice(45) };
    };
    S.changed = board;   // when this changes, the laptop hears at once (see below)
  }

  // ---------- waiting for Rosin ----------
  const auth = () => { const p = ls.get(PASS); if (p) return { "X-Stage-Pass": p }; const k = ls.get(KEY); return k ? { "X-Gate-Key": k } : null; };
  if (!auth()) return;   // not Sheamus's OBS: nothing to do
  let since = 0, first = true, fails = 0;
  const seen = new Set();
  // A page whose look changes (a cell filled on the sudoku) tells the laptop right away instead of at the end of its
  // wait: the wait is cut short and the next check carries the new status. At most once every 3 seconds.
  let cut = null, sentSig = "", lastCut = 0;
  if (S.changed) setInterval(() => {
    let sig = ""; try { sig = S.changed(); } catch {}
    if (!cut || sig === sentSig || Date.now() - lastCut < 3000) return;
    lastCut = Date.now(); cut.abort();
  }, 1000);
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const statusNow = () => { try { return { ...(S.status ? S.status() : {}), hidden: root.classList.contains("ts-hidden") }; } catch { return { hidden: root.classList.contains("ts-hidden") }; } };
  function run(c) {
    if (!c || seen.has(c.id)) return;
    seen.add(c.id); if (seen.size > 200) seen.delete(seen.values().next().value);
    const f = handlers[c.action] || common[c.action];
    try { f?.(c); } catch (e) { console.warn("stage", c.action, e); }
    S.did.push({ action: c.action, value: c.value || "", at: Date.now() }); if (S.did.length > 20) S.did.shift();
    window.dispatchEvent(new CustomEvent("tavern-stage", { detail: c }));
  }
  async function loop() {
    // The page sets up its own actions and status as it finishes loading, so the first check waits for that.
    if (document.readyState !== "complete") await new Promise((r) => window.addEventListener("load", r, { once: true }));
    for (;;) {
      const h = auth();
      if (!h) return;
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 40000);
      try {
        try { sentSig = S.changed ? S.changed() : ""; } catch {}
        cut = first ? null : ac;
        const r = await fetch(GATE + "/api/stage/pull", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", ...h },
          body: JSON.stringify({ page, since, first, wait: first ? 0 : 25, status: statusNow() }), signal: ac.signal });
        if (r.status === 401 || r.status === 403) { fails = 0; await nap(5 * 60000); continue; }   // an old pass: look again now and then
        if (r.status === 404) { await nap(60000); continue; }   // the laptop's gate is older than this
        if (!r.ok) throw new Error("gate " + r.status);
        const j = await r.json();
        fails = 0;
        for (const c of j.cmds || []) { run(c); since = Math.max(since, Number(c.id) || 0); }
        if (first) since = Number(j.rev) || 0;
        first = false;
        if (j.cmds?.length) await nap(400);   // let the page settle, so the next check tells Rosin how it looks now
      } catch {
        if (ac.signal.aborted && Date.now() - lastCut < 1500) continue;   // cut short for a new look: ask again now
        fails++; await nap(Math.min(30, 2 + fails * 3) * 1000);
      } finally { clearTimeout(tm); cut = null; }
    }
  }
  loop();
})();
