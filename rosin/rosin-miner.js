/* rosin-miner.js: Rosin and Sheamus's Bitaxe, the little Bitcoin miner at home (load after rosin-spire.js).
 *
 * Sheamus, Dec 31: "I want rosin to control a bitax gamma 601 that I have". The miner only answers on the home network,
 * so the laptop's gate talks to it ("Bitaxe" in local-ai/gate/server.mjs, which also holds the limits). This page has:
 *   - Rosin's tool, miner_control: how it's doing, pause, resume, restart, say hi, fan, a slower or stock clock;
 *   - "Rosin, how's the miner?", "pause the miner", "resume the miner", done at once, with the miner's real numbers;
 *   - ⋯ → Rosin → Bitaxe miner: the numbers, the buttons, and the setup. Going past stock is only here, by hand.
 * Only for Sheamus: viewers never get tools, and it's off when the name under Settings is someone else's.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR || R.OBS || H.device?.() === "obs") return;
  const SEC = 1000, GATE = H.GATE;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const isSheamus = () => !H.name() || /^(stoned\s*)?sheamus$/i.test(H.name());
  const reaches = () => !!H.gateHas?.("miner");

  // ---------- talking to the laptop ----------
  let m = null, at = 0, looking = null;
  async function call(method, path, body, secs = 25) {
    const r = await fetch(GATE + path, H.gopts({ method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: H.timeout(secs * SEC), cache: "no-store" }));
    if (r.status === 404) throw new Error("The laptop's gate needs its update before Rosin can reach the miner.");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "The laptop said no (" + r.status + ").");
    return j;
  }
  const look = () => looking || (looking = call("GET", "/api/miner").then((j) => { m = j; at = Date.now(); draw(); return j; }).finally(() => { looking = null; }));
  const linked = () => !!m?.linked;
  const order = (what, extra = {}) => call("POST", "/api/miner/do", { what, by: "rosin", ...extra });

  // ---------- the numbers, in words ----------
  const rate = (g) => g == null ? "an unknown speed" : g >= 1000 ? (g / 1000).toFixed(2) + " TH/s" : Math.round(g) + " GH/s";
  const big = (n) => { if (typeof n !== "number") return n || ""; const u = ["", "K", "M", "G", "T", "P"]; let i = 0; while (n >= 1000 && i < 5) { n /= 1000; i++; } return (i ? n.toFixed(2) : Math.round(n)) + u[i]; };
  const span = (s) => s == null ? "" : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : `${Math.floor(s / 60)}m`;
  const has = (v, t) => v == null || v === "" ? "" : t;
  const stateWord = (s) => s.overheated ? "shut down from heat" : s.fault ? "stopped by a power fault" : s.paused ? "paused" : "mining";
  function headline(j) {
    if (!j?.linked) return "The Bitaxe isn't set up yet.";
    if (!j.online) return j.error;
    const s = j.status, running = !s.overheated && !s.fault && !s.paused;
    return `The Bitaxe is ${stateWord(s)}${running ? ` at ${rate(s.ghs)}` : ""}` + has(s.temp, `, chip at ${s.temp} °C`) + has(s.watts, `, using ${s.watts} watts`) + ".";
  }
  function details(j) {
    const s = j?.status; if (!s) return "";
    return [has(s.vrTemp, `Regulator ${s.vrTemp} °C`), has(s.fan, `fan ${s.fan}%${s.autoFan ? " (auto)" : ""}`), has(s.mhz, `${s.mhz} MHz`), has(s.mv, `${s.mv} mV`), has(s.jth, `${s.jth} J/TH`),
      has(s.accepted, `shares ${s.accepted} accepted, ${s.rejected ?? 0} rejected`), has(s.best, `best difficulty ${big(s.best)}`), has(s.uptime, `up ${span(s.uptime)}`), s.blocks ? `BLOCKS FOUND: ${s.blocks}` : ""].filter(Boolean).join(" · ");
  }

  // ---------- Rosin's tool ----------
  const ACTIONS = ["status", "pause", "resume", "restart", "identify", "fan", "tune"];
  async function control(a) {
    const what = String(a.action || "").toLowerCase();
    if (!ACTIONS.includes(what)) return "Error: unknown action " + what;
    if (what === "status") { const j = await look(); return headline(j) + " " + details(j) + (j.options ? ` · stock is ${j.options.stockMhz} MHz at ${j.options.stockMv} mV; clocks: ${j.options.mhz.join(", ")}; voltages: ${j.options.mv.join(", ")}` : ""); }
    const extra = {};
    if (what === "fan") { const f = String(a.fan ?? "").trim().toLowerCase().replace(/\s*(%|percent)$/, ""); extra.fan = f === "auto" ? "auto" : f ? Number(f) : null; }
    if (what === "tune") { if (a.mhz != null && a.mhz !== "") extra.mhz = Number(a.mhz); if (a.mv != null && a.mv !== "") extra.mv = Number(a.mv); }
    const j = await order(what, extra);
    setTimeout(() => look().catch(() => {}), 2500);
    return j.did;
  }
  const live = () => isSheamus() && linked() && reaches();
  H.extraTools.push({ on: () => live() && !H.noTools(),
    def: { type: "function", function: { name: "miner_control", description: "Sheamus's Bitaxe Bitcoin miner at home: check it (status), pause or resume mining, restart it, make it say hi (identify), set its fan, or tune its clock and core voltage up to stock. Only change something when Sheamus asks.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ACTIONS, description: "What to do" }, fan: { type: "string", description: "For fan: auto, or a percent from 30 to 100" },
        mhz: { type: "integer", description: "For tune: clock in MHz, one the status lists" }, mv: { type: "integer", description: "For tune: core voltage in mV, one the status lists" } }, required: ["action"] } } },
    run: control });
  H.extraPrompt.push(() => live() ? "Sheamus has a Bitaxe, a small Bitcoin miner at home, and you can check and control it with miner_control. Only say something about it changed when the tool says so, and never make up its numbers. You can't overclock it past stock; he does that himself in ⋯ → Rosin → Bitaxe miner." : "");
  const ABOUT = /\b(?:bit ?axe?|(?:bitcoin|btc) min(?:er|ing)|(?:my|the|our) miner|hash ?rate)\b/i;
  H.extraContext?.push(async (text) => {
    if (!live() || !ABOUT.test(String(text || ""))) return "";
    let j; try { j = await look(); } catch (e) { return `[App: Bitaxe]\nCouldn't check the miner: ${e.message}`; }
    return `[App: Sheamus's Bitaxe, checked just now]\n${headline(j)} ${details(j)}`;
  });

  // ---------- quick words (his own) ----------
  const clean = (t) => String(t || "").toLowerCase().replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?(?:(?:please|can you|could you)\s+)*/, "").replace(/(?:\s+(?:please|now|right now))*[.!?\s]*$/, "").replace(/[’]/g, "'").trim();
  const IT = "(?:(?:the|my|our) )?(?:(?:bitcoin |btc )?miner|bit ?axe?(?: miner| gamma)?|(?:bitcoin|btc) mining)";
  const WORDS = [["pause", new RegExp(`^(?:pause|stop) ${IT}$`)], ["resume", new RegExp(`^(?:resume|unpause|start) ${IT}$`)],
    ["status", new RegExp(`^(?:how(?:'s| is)|check(?: on)?|what(?:'s| is)) ${IT}(?: (?:doing|going|running|up to|status))?$|^${IT} status$`)]];
  const parse = (text) => { const t = clean(text); return WORDS.find(([, re]) => re.test(t))?.[0] || null; };
  // First in line, so "pause the miner" is never taken as a word about the music.
  H.instant?.unshift(async (text) => {
    const what = parse(text);
    if (!what || !live()) return null;
    try {
      if (what === "status") { const j = await look(); return { reply: `[${j.online ? "happy" : "confused"}] ${headline(j)}`, status: headline(j), bad: !j.online }; }
      const j = await order(what); setTimeout(() => look().catch(() => {}), 2500);
      return { reply: `[${what === "resume" ? "happy" : "neutral"}] ${j.did}`, status: j.did };
    } catch (e) { return { reply: "[confused] " + e.message, status: e.message, bad: true }; }
  });
  H.instantTest?.push((text) => live() && !!parse(text));

  // ---------- ⋯ → Rosin → Bitaxe miner ----------
  const controls = document.getElementById("controls");
  let draw = () => {};
  if (controls && H.quick) {
    const panel = el("div", "tray"); panel.id = "miner"; panel.hidden = true; panel.setAttribute("aria-label", "Bitaxe miner");
    controls.insertBefore(panel, document.getElementById("say"));
    const btn = (text, run) => { const b = el("button", "", text); b.type = "button"; b.addEventListener("click", run); return b; };
    const openBtn = btn("Bitaxe miner", () => openPanel(panel.hidden)); openBtn.id = "btn-miner";
    openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "miner");
    H.quick.append(openBtn);
    function openPanel(open) {
      panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
      if (open) for (const n of controls.querySelectorAll(".tray")) {
        if (n === panel || n.id === "more" || n.hidden) continue;
        n.hidden = true; document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
      }
      if (open) look().catch((e) => say(e.message));
      draw(); H.fit();
    }
    document.addEventListener("click", (e) => {
      const b = e.target.closest?.("[aria-controls]");
      if (b && b !== openBtn && !panel.hidden && !["more", "miner"].includes(b.getAttribute("aria-controls"))) openPanel(false);
    }, true);

    const nowP = el("p", "mp-now mp-h"); nowP.setAttribute("aria-live", "polite");
    const moreP = el("p", "mp-dim"), noteP = el("p", "mp-dim"); noteP.setAttribute("aria-live", "polite");
    const say = (t) => { noteP.textContent = t || ""; H.fit(); };
    let working = false;
    async function run(fn) {
      if (working) return; working = true; draw();
      try { await fn(); } catch (e) { say(e.message); } finally { working = false; draw(); }
    }
    const doIt = (what, extra) => run(async () => { const j = await order(what, { by: "panel", ...extra }); say(j.did); setTimeout(() => look().catch(() => {}), 2500); });
    const pauseBtn = btn("Pause mining", () => doIt(m?.status?.paused ? "resume" : "pause"));
    const restartBtn = btn("Restart", () => { if (confirm("Restart the Bitaxe? It stops mining for a minute or so.")) doIt("restart"); });
    const hiBtn = btn("Say hi", () => doIt("identify"));
    const acts = el("div", "mp-acts"); acts.append(pauseBtn, restartBtn, hiBtn);
    const fanSel = el("select"); fanSel.append(new Option("Auto (best)", "auto")); for (let i = 30; i <= 100; i += 10) fanSel.append(new Option(i + "%", String(i)));
    fanSel.addEventListener("change", () => doIt("fan", { fan: fanSel.value === "auto" ? "auto" : Number(fanSel.value) }));
    const mhzSel = el("select"), mvSel = el("select");
    let picked = false; for (const s of [mhzSel, mvSel]) s.addEventListener("change", () => { picked = true; });
    const tuneBtn = btn("Set clock and voltage", () => {
      const o = m?.options; if (!o) return;
      const mhz = Number(mhzSel.value), mv = Number(mvSel.value);
      if ((mhz > o.stockMhz || mv > o.stockMv) && !confirm(`${mhz} MHz at ${mv} mV is past stock (${o.stockMhz} MHz, ${o.stockMv} mV). It runs hotter and pulls more from the power supply, and can wear out or damage the miner. Set it anyway?`)) return;
      picked = false; doIt("tune", { mhz, mv });
    });
    const live1 = el("div"); live1.style.cssText = "display:flex;flex-direction:column;gap:8px";
    live1.append(acts, H.field("Fan", fanSel), H.field("Clock", mhzSel), H.field("Core voltage", mvSel), tuneBtn);
    const setH = el("p", "mp-h", "Your miner");
    const setP = el("p", "mp-dim", "The Bitaxe and the AI laptop have to be on the same home network. The miner's address shows on its own little screen.");
    const hostIn = Object.assign(el("input"), { type: "text", inputMode: "decimal", placeholder: "192.168.1.50", autocomplete: "off", spellcheck: false });
    const passIn = Object.assign(el("input"), { type: "password", autocomplete: "off" });
    const findBtn = btn("Find my Bitaxe", () => run(async () => {
      say("Looking around your home network…");
      const { found } = await call("POST", "/api/miner/find", {}, 90);
      if (!found.length) return say("No Bitaxe found. Check it's on and on the same network as the laptop, or type its address (and its password, if AxeOS has one).");
      if (found.length > 1) { hostIn.value = found[0].host; return say(`Found ${found.length}: ${found.map((f) => `${f.name || f.chip} at ${f.host}`).join(", ")}. Type the one you want, then Save.`); }
      hostIn.value = found[0].host; await save();
    }));
    async function save() {
      m = await call("POST", "/api/miner/link", { host: hostIn.value, ...(passIn.value ? { pass: passIn.value } : {}) }); at = Date.now(); picked = false;
      passIn.value = ""; say("Got it. Rosin can reach your Bitaxe.");
    }
    const saveBtn = btn("Save", () => run(save));
    const forgetBtn = btn("Forget this miner", () => { if (confirm("Forget the Bitaxe? It keeps mining; Rosin just can't reach it.")) run(async () => { m = await call("POST", "/api/miner/unlink", {}); hostIn.value = ""; say("Forgotten."); }); });
    const closeBtn = btn("Close", () => { openPanel(false); openBtn.focus(); });
    panel.append(nowP, moreP, live1, noteP, setH, setP, findBtn, H.field("Address", hostIn), H.field("AxeOS password (only if you set one)", passIn), saveBtn, forgetBtn, closeBtn);

    const fill = (sel, list, stock, now, unit) => {
      const key = [list, stock, now].join(); if (sel.dataset.key === key) return; sel.dataset.key = key;
      sel.replaceChildren(...[...new Set([...list, ...(now ? [now] : [])])].sort((a, b) => a - b).map((v) => new Option(`${v} ${unit}${v === stock ? " (stock)" : v > stock ? " (past stock)" : ""}`, String(v))));
      if (now) sel.value = String(now);
    };
    draw = () => {
      openBtn.hidden = !isSheamus();
      if (panel.hidden) return;
      const s = m?.online ? m.status : null, o = m?.options;
      nowP.textContent = m ? headline(m) : "Checking on the miner…";
      moreP.textContent = details(m); moreP.hidden = !s;
      live1.hidden = !s; forgetBtn.hidden = !linked();
      for (const b of panel.querySelectorAll("button")) if (b !== closeBtn) b.disabled = working;
      if (s) {
        pauseBtn.textContent = s.paused ? "Resume mining" : "Pause mining";
        const hot = document.activeElement;
        if (hot !== fanSel) {
          const v = s.autoFan || s.fan == null ? "auto" : String(s.fan);
          if (![...fanSel.options].some((x) => x.value === v)) { fanSel.querySelector("[data-odd]")?.remove(); const x = new Option(v + "%", v); x.dataset.odd = "1"; x.disabled = Number(v) < 30; fanSel.append(x); }
          fanSel.value = v;
        }
        if (o && !picked) { fill(mhzSel, o.mhz, o.stockMhz, s.mhz, "MHz"); fill(mvSel, o.mv, o.stockMv, s.mv, "mV"); }
        tuneBtn.disabled = working || !o || s.overheated;
      }
      if (m?.host && !hostIn.value && document.activeElement !== hostIn) hostIn.value = m.host;
      const fold = setH.closest("details"); if (fold && m && !linked() && !draw.opened) { draw.opened = true; fold.open = true; }
      H.fit();
    };
    window.addEventListener("rosin-synced", (e) => { if (e.detail?.k === "name") draw(); });
    H.tick(5 * SEC, () => { if (!panel.hidden && !document.hidden && !working && Date.now() - at > 9 * SEC) look().catch(() => {}); });
    draw();
  }
  // Whether a miner is set up, once the laptop is there: that's what switches Rosin's tool on. Looked at again now and
  // then, for one that was set up on another device.
  let tried = 0;
  H.tick(3 * SEC, () => { if (reaches() && isSheamus() && Date.now() - tried > (m ? 120 : 15) * SEC && (!m || !linked())) { tried = Date.now(); look().catch(() => {}); } });
  B.miner = { state: () => m, look, control, _parse: parse };
})();
