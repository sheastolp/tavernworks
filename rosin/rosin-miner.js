/* rosin-miner.js: Rosin and Sheamus's Bitaxe (load after rosin-web.js, before rosin-mirror.js).
 *
 * The Bitaxe Gamma runs AxeOS, which only answers its own home network, so everything goes through the laptop's gate
 * (/api/miner…), which checks the miner every 5 seconds and keeps the safety limits (see "The Bitaxe" in server.mjs).
 *   - ⛏ Mining under ⋯: the miner's address, its numbers, pause/resume, restart, say hi, fan, clock and voltage (only
 *     the miner's own options, within the caps), and the link for the stream overlay (tavernworks.dev/rosin/mining/).
 *   - Rosin can read it and run it with the miner_ tools, for Sheamus only: never for Twitch chat or a quiet moment.
 *   - Alerts (block found, new best share, offline, running hot, rejected shares, hashrate falling, faults) flash the
 *     screen here and in the stream window, and Rosin says a line about the big ones.
 * In the stream window (?view=stream) it only shows the flash, copied from the normal window. ?miner=0 turns it off here.
 */
(() => {
  const R = window.Rosin;
  if (!R || R.params?.get("miner") === "0") return;
  const root = document.documentElement;
  const COLORS = { win: "#ffc94a", nice: "#7fe0ff", bad: "#ff4a3a", warn: "#ff9a2e", info: "#9fe07a" };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const ch = typeof BroadcastChannel === "function" ? new BroadcastChannel("rosin-miner") : null;

  // ---------- the flash: three slow pulses (never more than one a second) and a banner ----------
  let flashEl = null, flashT = 0;
  function flash(a) {
    if (!a) return;
    if (!flashEl) {
      flashEl = document.createElement("div"); flashEl.id = "miner-flash"; flashEl.setAttribute("aria-hidden", "true");
      const b = document.createElement("div"); b.className = "mf-banner"; b.setAttribute("role", "alert");
      flashEl.append(b); document.body.append(flashEl);
    }
    const col = COLORS[a.level] || COLORS.info;
    flashEl.style.setProperty("--mf", col);
    flashEl.querySelector(".mf-banner").textContent = (a.level === "win" ? "⛏ " : a.level === "bad" ? "⚠ " : "⛏ ") + a.text;
    flashEl.classList.remove("on", "calm"); void flashEl.offsetWidth;
    flashEl.classList.add("on"); if (reduced.matches) flashEl.classList.add("calm");
    clearTimeout(flashT); flashT = setTimeout(() => flashEl.classList.remove("on", "calm"), a.level === "win" ? 6000 : 4200);
  }
  if (window.ROSIN_MIRROR) {   // the stream window copies the flash from the normal window
    if (ch) ch.onmessage = (e) => { if (e.data?.m === "flash" && new URLSearchParams(location.search).get("flash") !== "0") flash(e.data.a); };
    return;
  }

  const B = window.RosinBrain, H = B && B._hooks;
  if (!H || !H.GATE) return;
  const store = H.store;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (text, label, cls) => { const b = el("button", cls, text); b.type = "button"; if (label) { b.setAttribute("aria-label", label); b.title = label; } return b; };

  // ---------- talking to the gate ----------
  let snap = null, lastId = store.get("miner.lastAlert", 0), first = true, gateOld = false;
  async function call(path, body) {
    const r = await fetch(H.GATE + path, H.gopts(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: H.timeout(20000) } : { cache: "no-store", signal: H.timeout(12000) }));
    const j = await r.json().catch(() => ({}));
    if (r.status === 404 && !body) { gateOld = true; throw new Error("The laptop's gate needs its update for the miner (see the gate update steps)."); }
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    gateOld = false;
    return j;
  }
  const connected = () => !!snap?.setup?.host;
  const rosinMay = () => connected() && snap.setup.rosin !== false;
  async function refresh(hist) {
    try {
      snap = await call(`/api/miner?since=${first ? 0 : lastId}${hist ? "&hist=1" : ""}`);
      const fresh = (snap.alerts || []).filter((a) => a.id > lastId);
      // A restarted gate counts from 1 again.
      if (snap.lastAlert < lastId) lastId = 0;
      if (!first) for (const a of fresh) onAlert(a);
      if (snap.lastAlert !== lastId) { lastId = snap.lastAlert; store.set("miner.lastAlert", lastId); }
      first = false;
    } catch (e) { if (snap) snap.error = e.message; else snap = { error: e.message }; }
    draw();
    return snap;
  }
  // Every 5 seconds while the panel is open, every 10 otherwise (the gate does the watching; this only picks up alerts).
  let pollT = 0;
  const loop = async () => {
    clearTimeout(pollT);
    if (window.GateKey?.get()) await refresh(!panel.hidden);
    pollT = setTimeout(loop, !panel.hidden ? 5000 : connected() || first ? 10000 : 60000);
  };

  // ---------- alerts ----------
  const flashOn = () => store.get("miner.flash", true);
  const talkOn = () => store.get("miner.talk", true);
  function onAlert(a) {
    if (a.kind === "tune" && a.level === "info") { draw(); return; }   // its own change, already on screen
    if (flashOn() && (a.level !== "info" || a.kind === "online")) { flash(a); try { ch?.postMessage({ m: "flash", a }); } catch {} }
    // The big ones get a line from Rosin (said in character, without inventing numbers).
    if (talkOn() && ["block", "best", "hot", "offline", "fault"].includes(a.kind) && H.speakUp)
      setTimeout(() => H.speakUp(`[Miner alert] ${a.text} Say one short line about it, in character. Use only the numbers in this note.`), 400);
  }
  window.addEventListener("rosin-miner-test", (e) => flash(e.detail || { level: "win", text: "Test flash: this is what an alert looks like." }));

  // ---------- Rosin's tools ----------
  const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  const str = (description, extra = {}) => ({ type: "string", description, ...extra });
  const int = (description) => ({ type: "integer", description });
  const fmt = (v, d = 0) => (v == null ? "?" : Number(v).toFixed(d));
  const diff = (d) => { if (!d) return "0"; const u = ["", "K", "M", "G", "T", "P", "E"]; let k = 0; while (d >= 1000 && k < 6) { d /= 1000; k++; } return (d >= 100 ? d.toFixed(0) : d >= 10 ? d.toFixed(1) : d.toFixed(2)) + u[k]; };
  const ago = (s) => s == null ? "?" : s < 3600 ? `${Math.floor(s / 60)} min` : s < 172800 ? `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min` : `${Math.floor(s / 86400)} days`;
  function describe(sn = snap) {
    if (!sn?.setup?.host) return "No miner is set up yet. He types the Bitaxe's address under ⋯ → ⛏ Mining.";
    const s = sn.stats;
    if (!sn.online) return `The Bitaxe isn't answering right now${sn.error ? " (" + sn.error + ")" : ""}.${s ? " Last seen hashing " + fmt(s.hashRate) + " GH/s." : ""}`;
    return [`Bitaxe ${s.model || ""} ${s.paused ? "PAUSED" : "mining"}: ${fmt(s.hashRate)} GH/s (expected ${fmt(s.expected)}), chip ${fmt(s.temp, 1)}°C, power stage ${fmt(s.vrTemp)}°C, ${fmt(s.power, 1)} W.`,
      `Clock ${fmt(s.frequency)} MHz at ${fmt(s.coreVoltage)} mV; fan ${s.autoFan ? "auto" : "manual"} ${fmt(s.fanPct)}% (${fmt(s.fanRpm)} rpm).`,
      `Shares ${fmt(s.accepted)} accepted, ${fmt(s.rejected)} rejected. Best share ever ${diff(s.bestDiff)}, this session ${diff(s.bestSessionDiff)}. Blocks found: ${s.blocks}. Up ${ago(s.uptime)}.`,
      `Its own options: clock ${sn.options.freq.join(", ")} MHz; core voltage ${sn.options.mv.join(", ")} mV.`,
      sn.lastTune ? `Last tune: ${sn.lastTune.from.frequency} → ${sn.lastTune.to.frequency} MHz, ${sn.lastTune.from.coreVoltage} → ${sn.lastTune.to.coreVoltage} mV.` : ""].filter(Boolean).join("\n");
  }
  async function act(body) {
    const j = await call("/api/miner/do", { ...body, by: "rosin" });
    setTimeout(() => refresh(), 2500);
    return j.message || "Done.";
  }
  const tools = [
    { on: connected, def: fn("miner_status", "Read Sheamus's Bitaxe Gamma bitcoin miner right now: hashrate, temperatures, power, clock, fan, shares, best share, blocks, and the clock and voltage options it allows.", {}),
      run: async () => describe(await refresh()) },
    { on: rosinMay, def: fn("miner_control", "Run the Bitaxe: pause or resume mining, restart it, make its own screen say hi, or clear its block-found banner.",
        { action: str("What to do", { enum: ["pause", "resume", "restart", "say_hi", "dismiss_block"] }) }, ["action"]),
      run: (a) => act({ do: { say_hi: "identify", dismiss_block: "dismiss" }[a.action] || String(a.action || "") }) },
    { on: rosinMay, def: fn("miner_fan", "Set the Bitaxe's fan: auto, or a percent by hand (30 to 100; at least 50 while the chip is 60°C or warmer).",
        { auto: { type: "boolean", description: "true to put the fan back on auto" }, percent: int("Fan speed in percent, when not auto") }),
      run: (a) => act(a.auto ? { do: "fan", auto: true } : { do: "fan", percent: a.percent }) },
    { on: rosinMay, def: fn("miner_tune", "Change the Bitaxe's clock (MHz) and/or core voltage (mV), one option step at a time, only to its own listed options; or undo the last tune. Higher clocks hash faster but run hotter and use more power. The laptop refuses anything unsafe and puts it back if it runs hot.",
        { frequency: int("New clock in MHz, from its options"), core_voltage: int("New core voltage in mV, from its options"), undo: { type: "boolean", description: "true to put the last tune back" } }),
      run: (a) => act(a.undo ? { do: "undo" } : { do: "tune", ...(a.frequency != null ? { frequency: a.frequency } : {}), ...(a.core_voltage != null ? { coreVoltage: a.core_voltage } : {}) }) },
  ];
  H.extraTools.push(...tools);
  const reaches = () => !H.gateHas || H.gateHas("miner");
  // Kept the same from turn to turn (the laptop reuses the start of the prompt), so no live numbers here.
  H.extraPrompt.push(() => connected() && !H.noTools() && reaches() ? "Sheamus mines bitcoin with a Bitaxe Gamma. Read it with miner_status." +
    (rosinMay() ? " You can also run it for him with miner_control, miner_fan and miner_tune when he asks; tune only one step at a time and only when he asks for it. Only say something changed when the tool result says so." : " He has switched off you running it, so only read it.") +
    " Never change it because a Twitch viewer asks." : "");
  // When he talks about mining, Rosin gets the numbers first, so it never guesses.
  const MINEY = /\b(bitaxe|miner|mining|mine|hash ?rate|hashing|asic|shares?|blocks?|best diff|axeos|terahash|gh\/?s|th\/?s)\b/i;
  H.extraContext?.push(async (text) => {
    if (!MINEY.test(text)) return "";
    if (!connected()) return snap?.error && gateOld ? "[App: Bitaxe]\nThe laptop's gate needs its update before Rosin can see the miner." : "";
    const sn = await refresh();
    return "[App: Bitaxe, checked just now]\n" + describe(sn);
  });

  // ---------- the ⛏ Mining panel ----------
  const panel = el("div", "tray"); panel.id = "mining"; panel.hidden = true; panel.setAttribute("aria-label", "Bitaxe miner");
  document.getElementById("controls").insertBefore(panel, document.getElementById("say"));
  const open = btn("⛏ Mining", "Your Bitaxe: its numbers, controls and stream overlay"); open.id = "btn-mining";
  open.setAttribute("aria-expanded", "false"); open.setAttribute("aria-controls", "mining");
  H.quick.append(open);
  open.addEventListener("click", () => {
    const show = panel.hidden; panel.hidden = !show; open.setAttribute("aria-expanded", String(show));
    if (show) {
      for (const id of ["more", "compass", "changes", "log", "music"]) {
        const t = document.getElementById(id);
        if (t && !t.hidden) { t.hidden = true; document.querySelector(`[aria-controls="${id}"]`)?.setAttribute("aria-expanded", "false"); }
      }
      loop();
    }
    H.fit();
  });

  const head = el("p", "mn-head", "⛏ Bitaxe");
  const statusLine = el("p", "mn-state");
  const hostIn = Object.assign(el("input"), { type: "text", placeholder: "192.168.1.50 or bitaxe.local", autocomplete: "off", spellcheck: false, autocapitalize: "off", inputMode: "url" });
  hostIn.setAttribute("aria-label", "The Bitaxe's address on your home network");
  const hostBtn = btn("Save", "Save the miner's address");
  const hostRow = el("form", "mn-row"); hostRow.append(hostIn, hostBtn);
  const hostNote = el("p", "mn-small", "The address AxeOS shows on the Bitaxe's screen. The laptop has to be on the same home network.");
  const grid = el("div", "mn-grid");
  const cells = {};
  for (const [k, label] of [["hash", "Hashrate"], ["temp", "Chip"], ["vr", "Power stage"], ["power", "Power"], ["fan", "Fan"], ["clock", "Clock"], ["shares", "Shares"], ["best", "Best share"], ["blocks", "Blocks"], ["up", "Up"]]) {
    const c = el("div", "mn-cell"); const v = el("b", "", "–"); c.append(el("span", "", label), v); grid.append(c); cells[k] = v;
  }
  const ctl = el("div", "mn-row mn-ctl");
  const bPause = btn("⏸ Pause", "Pause or resume mining"), bRestart = btn("↻ Restart", "Restart the Bitaxe"), bHi = btn("👋 Say hi", "Make the Bitaxe's own screen say hi"), bDismiss = btn("Clear block banner", "Clear the block-found banner on the Bitaxe");
  ctl.append(bPause, bRestart, bHi, bDismiss);
  const fanRow = el("div", "mn-row mn-grow");
  const [fanAutoChk, fanAuto] = H.check("Fan on auto");
  const fanIn = Object.assign(el("input"), { type: "range", min: 30, max: 100, step: 5, value: 60 }); fanIn.setAttribute("aria-label", "Fan speed");
  const fanWrap = H.field("Fan by hand", fanIn);
  fanRow.append(fanAutoChk, fanWrap);
  const tuneRow = el("div", "mn-row mn-grow");
  const fSel = el("select"), vSel = el("select"); fSel.setAttribute("aria-label", "Clock"); vSel.setAttribute("aria-label", "Core voltage");
  const tuneBtn = btn("Apply", "Set the clock and core voltage"), undoBtn = btn("Undo tune", "Put the last clock and voltage back");
  tuneRow.append(H.field("Clock (MHz)", fSel), H.field("Core voltage (mV)", vSel), tuneBtn, undoBtn);
  const tuneNote = el("p", "mn-small", "Only the miner's own options, up to your caps. One change every 2 minutes; if it runs hot in the 10 minutes after, it goes back by itself.");
  const noteEl = el("p", "mn-note"); noteEl.setAttribute("role", "status");
  const foot = el("div", "mn-foot");
  const [flashChk, flashBox] = H.check("Flash the screen on alerts (this device)"); flashBox.checked = flashOn();
  const [talkChk, talkBox] = H.check("Rosin speaks up on big alerts (this device)"); talkBox.checked = talkOn();
  const [rosinChk, rosinBox] = H.check("Rosin may run the miner (every device)");
  const [devChk, devBox] = H.check("The Bitaxe's own screen says hi on big alerts");
  const capRow = el("div", "mn-row mn-grow");
  const hotIn = Object.assign(el("input"), { type: "number", min: 50, max: 80, step: 1, inputMode: "numeric" });
  const mhzIn = Object.assign(el("input"), { type: "number", min: 300, max: 650, step: 5, inputMode: "numeric" });
  const mvIn = Object.assign(el("input"), { type: "number", min: 1000, max: 1300, step: 10, inputMode: "numeric" });
  capRow.append(H.field("Hot alert at (°C)", hotIn), H.field("Clock cap (MHz)", mhzIn), H.field("Voltage cap (mV)", mvIn));
  const testBtn = btn("Test the flash", "Show what an alert looks like here and in the stream window");
  const ovHead = el("p", "mn-head", "📺 Stream overlay");
  const ovNote = el("p", "mn-small", "In OBS: + → Browser, paste the link, width 440, height 260 (or 1920 × 1080 for full-screen flashes). The link holds your laptop key, so never show it on stream.");
  const ovRow = el("div", "mn-row");
  const ovSel = el("select"); ovSel.setAttribute("aria-label", "What the overlay shows");
  for (const [v, t] of [["", "Card and flashes"], ["card=0", "Flashes only"], ["flash=0", "Card only"], ["bg=green", "Card on green (chroma key)"]]) ovSel.append(new Option(t, v));
  const ovCopy = btn("Copy OBS link", "Copy the overlay link for an OBS browser source");
  ovRow.append(ovSel, ovCopy);
  foot.append(flashChk, talkChk, rosinChk, devChk, capRow, testBtn, ovHead, ovNote, ovRow);
  const closeBtn = btn("Close", "Close the mining panel", "mn-close");
  panel.append(head, statusLine, hostRow, hostNote, grid, ctl, fanRow, tuneRow, tuneNote, noteEl, foot, closeBtn);
  closeBtn.addEventListener("click", () => { panel.hidden = true; open.setAttribute("aria-expanded", "false"); H.fit(); open.focus(); });

  function setNote(t, bad) { noteEl.textContent = t || ""; noteEl.classList.toggle("bad", !!bad); if (t && !panel.hidden) H.fit(); }
  const run = (f) => async () => { try { const line = await f(); if (line) setNote(line); } catch (e) { setNote(e.message, true); } };
  const tap = async (body) => { const j = await call("/api/miner/do", { ...body, by: "tap" }); setTimeout(() => refresh(true), 2000); return j.message; };
  hostRow.addEventListener("submit", (e) => { e.preventDefault(); run(async () => {
    const j = await call("/api/miner/setup", { host: hostIn.value.trim() }); await refresh(true);
    return !hostIn.value.trim() ? "Miner address cleared." : j.online ? "Found it. The laptop can see your Bitaxe." : "Saved, but the laptop can't reach it yet: " + (j.error || "no answer");
  })(); });
  bPause.addEventListener("click", run(() => tap({ do: snap?.stats?.paused ? "resume" : "pause" })));
  bRestart.addEventListener("click", run(() => confirm("Restart the Bitaxe? It stops mining for about a minute.") ? tap({ do: "restart" }) : ""));
  bHi.addEventListener("click", run(() => tap({ do: "identify" })));
  bDismiss.addEventListener("click", run(() => tap({ do: "dismiss" })));
  fanAuto.addEventListener("change", run(() => fanAuto.checked ? tap({ do: "fan", auto: true }) : tap({ do: "fan", percent: Number(fanIn.value) })));
  let fanT = 0;
  fanIn.addEventListener("input", () => { clearTimeout(fanT); fanT = setTimeout(run(() => tap({ do: "fan", percent: Number(fanIn.value) })), 600); });
  tuneBtn.addEventListener("click", run(() => tap({ do: "tune", frequency: Number(fSel.value), coreVoltage: Number(vSel.value) })));
  undoBtn.addEventListener("click", run(() => tap({ do: "undo" })));
  flashBox.addEventListener("change", () => store.set("miner.flash", flashBox.checked));
  talkBox.addEventListener("change", () => store.set("miner.talk", talkBox.checked));
  const setup = (body) => run(async () => { await call("/api/miner/setup", body); await refresh(); return "Saved."; })();
  rosinBox.addEventListener("change", () => setup({ rosin: rosinBox.checked }));
  devBox.addEventListener("change", () => setup({ flashDevice: devBox.checked }));
  for (const [inp, k] of [[hotIn, "hotC"], [mhzIn, "maxMhz"], [mvIn, "maxMv"]]) inp.addEventListener("change", () => { if (inp.value !== "") setup({ [k]: Number(inp.value) }); });
  testBtn.addEventListener("click", () => { const a = { level: "win", text: "Test flash: this is what an alert looks like." }; flash(a); try { ch?.postMessage({ m: "flash", a }); } catch {} });
  ovCopy.addEventListener("click", run(async () => {
    const key = window.GateKey?.get() || "";
    if (!key) throw new Error("Enter the laptop key under ⋯ first.");
    const link = location.origin + "/rosin/mining/" + (ovSel.value ? "?" + ovSel.value : "") + "#key=" + encodeURIComponent(key);
    try { await navigator.clipboard.writeText(link); return "Copied. Paste it into an OBS Browser source."; }
    catch { prompt("Copy this link into an OBS Browser source:", link); return ""; }
  }));

  const pick = (sel, list, cur) => {
    const want = String(cur ?? "");
    const vals = [...new Set([...list, ...(cur != null ? [cur] : [])])].sort((a, b) => a - b);
    if (sel.options.length !== vals.length || [...sel.options].some((o, i) => o.value !== String(vals[i]))) sel.replaceChildren(...vals.map((v) => new Option(String(v) + (list.includes(v) ? "" : " (now, over cap)"), String(v))));
    if (document.activeElement !== sel && !sel.dataset.touched) sel.value = want;
  };
  fSel.addEventListener("change", () => { fSel.dataset.touched = "1"; }); vSel.addEventListener("change", () => { vSel.dataset.touched = "1"; });
  tuneBtn.addEventListener("click", () => { delete fSel.dataset.touched; delete vSel.dataset.touched; });
  function draw() {
    const sn = snap || {}, s = sn.stats, set = sn.setup || {};
    if (document.activeElement !== hostIn) hostIn.value = set.host || "";
    const ok = connected() && sn.online && s;
    statusLine.textContent = gateOld ? "The laptop's gate needs its update before Rosin can see the miner."
      : !set.host ? (sn.error && !sn.setup ? "Can't reach the laptop: " + sn.error : "No miner yet. Type the Bitaxe's address below.")
      : !sn.online ? "Can't reach the Bitaxe: " + (sn.error || "waiting for it to answer")
      : s.paused ? "Paused" : s.overheat ? "Overheat protection is on" : s.fault ? "Fault: " + s.fault : "Mining";
    statusLine.className = "mn-state " + (!ok ? "off" : s.paused || s.overheat || s.fault ? "warn" : "on");
    for (const e of [grid, ctl, fanRow, tuneRow, tuneNote]) e.hidden = !set.host;
    if (s) {
      cells.hash.textContent = `${fmt(s.hashRate)} GH/s`; cells.temp.textContent = `${fmt(s.temp, 1)}°C`; cells.vr.textContent = `${fmt(s.vrTemp)}°C`;
      cells.power.textContent = `${fmt(s.power, 1)} W`; cells.fan.textContent = `${fmt(s.fanPct)}%${s.autoFan ? " auto" : ""}`;
      cells.clock.textContent = `${fmt(s.frequency)} MHz · ${fmt(s.coreVoltage)} mV`; cells.shares.textContent = `${fmt(s.accepted)} ✓ · ${fmt(s.rejected)} ✗`;
      cells.best.textContent = diff(s.bestDiff); cells.blocks.textContent = String(s.blocks); cells.up.textContent = ago(s.uptime);
      grid.classList.toggle("stale", !sn.online);
      bPause.textContent = s.paused ? "▶ Resume" : "⏸ Pause";
      if (document.activeElement !== fanAuto) fanAuto.checked = !!s.autoFan;
      fanWrap.hidden = !!s.autoFan;
      if (document.activeElement !== fanIn && s.fanPct != null) fanIn.value = String(Math.max(30, s.fanPct));
      pick(fSel, sn.options.freq, s.frequency); pick(vSel, sn.options.mv, s.coreVoltage);
      bDismiss.hidden = !s.blocks;
    }
    for (const b of [bPause, bRestart, bHi, bDismiss, tuneBtn, fanAuto, fanIn]) b.disabled = !ok;
    undoBtn.hidden = !sn.lastTune;
    rosinBox.checked = set.rosin !== false; devBox.checked = set.flashDevice !== false;
    for (const [inp, k] of [[hotIn, "hotC"], [mhzIn, "maxMhz"], [mvIn, "maxMv"]]) if (document.activeElement !== inp && set[k] != null) inp.value = String(set[k]);
    for (const e of [rosinChk, devChk, capRow]) e.hidden = !set.host;
  }
  draw();
  // Start once the laptop is reachable (the gate key is in), then keep going.
  setTimeout(loop, 3000);
  window.addEventListener("gatekeychange", () => { first = true; setTimeout(loop, 500); });
  window.RosinMiner = { refresh, describe: () => describe(), flash, get snap() { return snap; } };
})();
