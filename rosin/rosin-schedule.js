/* rosin-schedule.js: Sheamus's stream schedule. At each time slot Rosin starts the stream in OBS and hosts it alone,
 * then wraps up on air and stops the stream when the slot ends (load after rosin-obs.js).
 *
 * The schedule sits in ⋯ → Host under "Stream schedule", shared between his devices: an on/off switch, the slots
 * (a day, a start and an end time; an end at or before the start means just after midnight), which time zone the times
 * are in (Central by default), which OBS scene to start on, how long before the end Rosin wraps up, and what happens at
 * the end if he's back on the mic.
 *
 * Only the device that's connected to OBS (⋯ → OBS on the PC that runs OBS, the Windows app on the Legion) starts and
 * stops the stream, since only it holds OBS's password. It checks every 15 seconds, also in the background or the tray.
 *   - Slot start (up to 30 minutes late, in case the PC was busy): if OBS is already streaming, Rosin leaves it alone
 *     (he's live already, so it doesn't take over either). Otherwise it switches to the chosen scene, starts streaming,
 *     turns Twitch chat on if it was off, and takes over as solo host (the same "you're away" state as I'm stepping
 *     away), opening the show itself instead of saying he stepped away.
 *   - He can tap I'm back at any time, as always: he hosts, and Rosin co-hosts.
 *   - A few minutes before the end, the device that answers chat has Rosin wrap up in a line or two (thanks, the next
 *     stream, goodbye). At the end it waits for Rosin to finish talking (up to a minute and a half), then stops the
 *     stream. With "Keep going if I'm back", a stream he came back to keeps going and Rosin says nothing.
 *   - Only a stream Rosin started is stopped. One he started himself, or stopped himself, is his: Rosin never restarts
 *     or stops it, and switching the schedule off leaves a running stream to him.
 * "Skip the next one" leaves out one slot. Rosin also knows the schedule, so it can tell chat when the next stream is.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const OBSVIEW = !!R.OBS || H.device() === "obs";
  if (OBSVIEW) return;   // the OBS overlay has no menu and never runs the schedule
  const store = H.store, SEC = 1000, MIN = 60 * SEC;
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  // His times, as he gave them (Nov 30): Wednesday 6 PM to midnight, Saturday noon to 6 PM, Sunday 10 AM to 4 PM, Central.
  const DEFAULT_SLOTS = [{ day: 3, start: "18:00", end: "00:00" }, { day: 6, start: "12:00", end: "18:00" }, { day: 0, start: "10:00", end: "16:00" }];
  const ZONES = [["America/Chicago", "Central (Chicago)"], ["America/New_York", "Eastern (New York)"], ["America/Denver", "Mountain (Denver)"],
    ["America/Phoenix", "Arizona (Phoenix)"], ["America/Los_Angeles", "Pacific (Los Angeles)"]];
  const WRAPS = [1, 2, 3, 5, 10];
  const LATE = 30 * MIN;   // how late a slot may still start

  const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const goodSlot = (s) => s && Number.isInteger(s.day) && s.day >= 0 && s.day <= 6 && HHMM.test(s.start) && HHMM.test(s.end);
  const slotsFrom = (v) => Array.isArray(v) ? v.filter(goodSlot).slice(0, 14).map((s) => ({ day: s.day, start: s.start, end: s.end })) : DEFAULT_SLOTS.map((s) => ({ ...s }));
  const zoneOk = (z) => { try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return true; } catch { return false; } };
  const S = {
    on: store.get("sched.on", false),
    slots: slotsFrom(store.get("sched.slots", null)),
    tz: zoneOk(store.get("sched.tz", "")) ? store.get("sched.tz", "") : "America/Chicago",
    wrap: WRAPS.includes(store.get("sched.wrap", 3)) ? store.get("sched.wrap", 3) : 3,
    end: store.get("sched.end", "stop") === "keep" ? "keep" : "stop",   // at the end with him back: stop anyway, or keep going
    scene: String(store.get("sched.scene", "") || ""),                  // "" stays on whatever scene is up
    skip: String(store.get("sched.skip", "") || ""),                    // one slot's key to leave out
  };
  // The scheduled stream that's running (shared, so the device that answers chat knows to wrap up):
  // { key, mine (Rosin started it), start, end, at (when it went live), stopped (when Rosin stopped it), by }
  const runNow = () => { const r = store.get("sched.run", null); return r && typeof r === "object" && r.key ? r : null; };
  const setRun = (r) => store.set("sched.run", r);

  // ---------- times in his zone ----------
  function wall(t, tz) {
    const p = {};
    for (const x of new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" }).formatToParts(new Date(t))) p[x.type] = x.value;
    return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd: SHORT.indexOf(p.weekday) };
  }
  // A wall-clock time in tz → the moment it is (DST-safe: checked against the zone's offset at that moment).
  function at(y, m, d, h, mi, tz) {
    const guess = Date.UTC(y, m - 1, d, h, mi);
    let t = guess;
    for (let i = 0; i < 2; i++) { const w = wall(t, tz); t = guess - (Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi) - t); }
    return t;
  }
  const hm = (x) => x.split(":").map(Number);
  // Every slot's runs from yesterday to a week ahead: { key, start, end, slot }, soonest first.
  function runs(now = Date.now(), slots = S.slots, tz = S.tz) {
    const w = wall(now, tz), out = [];
    for (let k = -1; k <= 7; k++) {
      const day = new Date(Date.UTC(w.y, w.m - 1, w.d + k)), y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate(), wd = day.getUTCDay();
      for (const s of slots) {
        if (s.day !== wd) continue;
        const [sh, sm] = hm(s.start), [eh, em] = hm(s.end);
        const next = eh * 60 + em <= sh * 60 + sm;   // ends at or after midnight
        const e = new Date(Date.UTC(y, m - 1, d + (next ? 1 : 0)));
        const start = at(y, m, d, sh, sm, tz), end = at(e.getUTCFullYear(), e.getUTCMonth() + 1, e.getUTCDate(), eh, em, tz);
        out.push({ key: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")} ${s.start}`, start, end, slot: s });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
  const current = (now = Date.now()) => runs(now).find((r) => r.start <= now && now < r.end) || null;
  const upcoming = (now = Date.now()) => runs(now).filter((r) => r.start > now);
  const nextRun = (now = Date.now()) => upcoming(now).find((r) => r.key !== S.skip) || null;

  // Words for times, in his zone.
  const time12 = (x) => { const [h, m] = hm(x); return h === 0 && m === 0 ? "midnight" : h === 12 && m === 0 ? "noon" : `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`; };
  const zoneName = () => (ZONES.find((z) => z[0] === S.tz) || [S.tz, S.tz.replace(/^.*\//, "").replace(/_/g, " ")])[1].replace(/ \(.*\)$/, "");
  const slotWords = (s) => `${DAYS[s.day]} ${time12(s.start)} to ${time12(s.end)}`;
  const runWords = (r, now = Date.now()) => {
    const w = wall(r.start, S.tz), today = wall(now, S.tz), tomorrow = wall(now + 24 * 60 * MIN, S.tz);
    const day = w.d === today.d && w.m === today.m ? "today" : w.d === tomorrow.d && w.m === tomorrow.m ? "tomorrow" : DAYS[r.slot.day];
    return `${day} ${time12(r.slot.start)} to ${time12(r.slot.end)}`;
  };
  const inWords = (ms) => { const m = Math.max(1, Math.round(ms / MIN)); return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + (m % 60) + " min" : ""}` : `${Math.round(m / 60 / 24)} days`; };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: S.tz });

  // ---------- the PC with OBS: starting and stopping ----------
  const obs = () => B.obs;
  const obsHere = () => !!obs()?.connected?.();
  const tw = () => H.twitch();
  const soloOn = () => { try { return !!B.solo?.hosting(); } catch { return false; } };
  const soloAsked = () => { try { return !!B.solo?.settings?.now; } catch { return false; } };
  let streaming = null, busyRun = false, note = "";
  async function streamState() {
    const was = streaming;
    try { const r = await obs().req("GetStreamStatus"); streaming = !!r.outputActive; } catch { streaming = null; }
    if (streaming !== was) obs()?.report?.();   // tell the laptop now, so the other devices see it at once
    return streaming;
  }
  obs()?.addStatus?.(() => streaming === null ? {} : { live: streaming ? 1 : 0 });   // the other devices see whether OBS is streaming
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  async function startRun(r) {
    busyRun = true;
    try {
      const live = await streamState();
      if (live === null) { note = "Couldn't ask OBS whether it's streaming, so Rosin didn't start the stream."; return; }
      if (live) {
        setRun({ key: r.key, mine: false, start: r.start, end: r.end, at: Date.now(), stopped: 0, by: "you" });
        note = `You were already live at ${clock(r.start)}, so Rosin left the stream to you.`;
        return;
      }
      if (S.scene) { try { await obs().act("scene", S.scene, "", "schedule"); } catch (e) { note = e.message; } }
      // Twitch chat on, so Rosin can host (only if a channel is set: that's where it would talk).
      if (!tw().on && B.settings.channel) { H.applySynced?.("twitchOn", true); store.set("twitchOn", true); }
      try { await obs().req("StartStream"); }
      catch (e) { if (!/already|active/i.test(e.message)) { note = "OBS didn't start the stream: " + e.message; setRun({ key: r.key, mine: false, start: r.start, end: r.end, at: 0, stopped: 0, failed: 1, by: "rosin" }); return; } }
      let ok = false;
      for (let i = 0; i < 30 && !ok; i++) { await nap(SEC); ok = await streamState() === true; }
      if (!ok) { note = "OBS was asked to start streaming but hasn't gone live. Check OBS's stream settings."; setRun({ key: r.key, mine: false, start: r.start, end: r.end, at: 0, stopped: 0, failed: 1, by: "rosin" }); return; }
      setRun({ key: r.key, mine: true, start: r.start, end: r.end, at: Date.now(), stopped: 0, by: "rosin" });
      note = `Rosin started the stream at ${clock(Date.now())} and is hosting.`;
      B.solo?.takeOver?.();
    } finally { busyRun = false; draw(); }
  }
  async function stopRun(run) {
    busyRun = true;
    try {
      // He's back and wants a stream he came back to to keep going: leave it running.
      if (S.end === "keep" && !soloAsked()) { setRun({ ...run, stopped: -1 }); note = "The schedule's end time passed. You're back, so the stream keeps going."; return; }
      const live = await streamState();
      if (live === false) { setRun({ ...run, stopped: Date.now() }); note = "The stream had already stopped."; endSolo(); return; }
      // Let Rosin finish its goodbye first (up to a minute and a half).
      for (let i = 0; i < 90 && (H.busy() || wrapping()); i++) await nap(SEC);
      try { await obs().req("StopStream"); } catch (e) { if (!/not active|inactive/i.test(e.message)) { note = "OBS didn't stop the stream: " + e.message; return; } }
      for (let i = 0; i < 15; i++) { if (await streamState() === false) break; await nap(SEC); }
      setRun({ ...run, stopped: Date.now() });
      note = `Rosin wrapped up and stopped the stream at ${clock(Date.now())}.`;
      endSolo();
    } finally { busyRun = false; draw(); }
  }
  let closingAt = 0;
  function endSolo() { closingAt = Date.now(); if (soloAsked()) B.solo?.back?.(); }
  // One check at a time: a check while one is under way waits for that one.
  let checking = null;
  const check = () => checking || (checking = checkNow().finally(() => { checking = null; }));
  async function checkNow() {
    if (!obsHere() || busyRun) { if (!obsHere()) streaming = null; return; }
    await streamState();
    const now = Date.now(), run = runNow();
    // The end of a stream Rosin started. With the schedule switched off meanwhile, the stream is his: Rosin leaves it running.
    if (run && run.mine && !run.stopped && now >= run.end) { if (S.on) await stopRun(run); else setRun({ ...run, stopped: -1 }); return; }
    if (!S.on) return;
    const r = current(now);
    if (!r || r.key === S.skip || (run && run.key === r.key)) return;
    if (now - r.start > LATE || r.end - now < 5 * MIN) return;
    await startRun(r);
  }
  H.tick(15 * SEC, check);
  // A skipped slot that has passed stops being "the next one".
  H.tick(60 * SEC, () => { if (S.skip && !runs().some((r) => r.key === S.skip && r.end > Date.now())) { S.skip = ""; store.set("sched.skip", ""); draw(); } });

  // ---------- the device that answers chat: the opening and the goodbye ----------
  const answering = () => tw().on && (!H.answerHere || H.answerHere()) && !H.holdChat?.();
  // Rosin just started a scheduled stream (rosin-solo.js opens the show with this instead of "he stepped away").
  function opening() {
    const run = runNow();
    return !!(run && run.mine && !run.stopped && run.at && Date.now() - run.at < 3 * MIN);
  }
  const endWords = (t) => { const w = wall(t, S.tz); return time12(`${String(w.h).padStart(2, "0")}:${String(w.mi).padStart(2, "0")}`); };
  function openCue() {
    if (!opening()) return "";
    return `This isn't from anyone in chat: the scheduled stream just went live and Sheamus isn't on the mic yet, so you're hosting on your own. Open the show in one or two short sentences, starting with a face tag: welcome everyone in and say the stream runs until ${endWords(runNow().end)}. Don't say why he isn't here or make up plans.`;
  }
  // Rosin just stopped it: no "welcome back" (rosin-solo.js asks).
  const closing = () => Date.now() - closingAt < 2 * MIN || (() => { const r = runNow(); return !!(r && r.stopped > 0 && Date.now() - r.stopped < 2 * MIN); })();
  let wrappedKey = store.get("sched.wrapped", ""), line = null;
  const wrapping = () => !!line;
  // Is OBS streaming? This device's own answer, or what the PC with OBS last told the laptop (null: can't tell).
  const liveNow = () => { if (obsHere()) return streaming; const st = obs()?.view?.()?.status || {}; return st.live === undefined ? null : !!st.live; };
  function wrapCheck() {
    const run = runNow(), now = Date.now();
    if (!S.on || !run || !run.mine || run.stopped || wrappedKey === run.key || !answering()) return;
    if (now < run.end - S.wrap * MIN || now > run.end + 2 * MIN) return;
    if (S.end === "keep" && !soloAsked()) return;   // he's back and the stream keeps going
    if (liveNow() === false) return;                // he already stopped it
    wrappedKey = run.key; store.set("sched.wrapped", wrappedKey);
    const nx = upcoming(run.end + MIN).find((r) => r.key !== S.skip);
    const next = nx ? `The next stream is ${DAYS[nx.slot.day]} at ${time12(nx.slot.start)}.` : "";
    const who = soloAsked() ? "you're hosting on your own" : "Sheamus is here with you";
    line = { until: now + 3 * MIN,
      cue: `This isn't from anyone in chat: the stream ends in about ${S.wrap} minute${S.wrap === 1 ? "" : "s"} and ${who}. Wrap up the show in two short sentences, starting with a face tag: thank chat for hanging out${next ? ", say when the next stream is" : ""} and say goodbye. ${next} Don't start anything new.` };
  }
  H.tick(5 * SEC, wrapCheck);
  H.tick(2 * SEC, async () => {
    if (!line || line.trying) return;
    if (Date.now() > line.until) { line = null; return; }
    if (!H.ready() || H.busy()) return;
    const l = line; l.trying = true;
    try { if (await H.speakUp(l.cue)) { if (line === l) line = null; } } catch {} finally { l.trying = false; }
  });

  // Rosin knows the schedule (in the system prompt: it only changes when the schedule does).
  H.extraPrompt.push(() => {
    if (!S.on || !S.slots.length) return "";
    return `Sheamus's stream schedule (${zoneName()} time): ${S.slots.map(slotWords).join("; ")}. Only mention it when someone asks when he streams.`;
  });

  // ---------- ⋯ → Host → Stream schedule ----------
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const section = el("div", "h-sched"); section.id = "host-sched";
  const head = el("p", "h-h", "Stream schedule");
  const [onChk, onBox] = H.check("Start and host streams at these times");
  const nowP = el("p", "h-now"); nowP.setAttribute("role", "status");
  const list = el("div", "sc-list");
  const addBtn = el("button", "", "Add a time"); addBtn.type = "button";
  const tzSel = document.createElement("select");
  for (const [v, t] of ZONES) tzSel.append(new Option(t, v));
  const tzField = H.field("Times are in", tzSel);
  const sceneSel = document.createElement("select");
  const sceneField = H.field("Start on this OBS scene", sceneSel);
  const wrapSel = document.createElement("select");
  for (const m of WRAPS) wrapSel.append(new Option(`${m} minute${m === 1 ? "" : "s"} before the end`, String(m)));
  const wrapField = H.field("Rosin wraps up", wrapSel);
  const endSel = document.createElement("select");
  endSel.append(new Option("Wrap up and stop the stream", "stop"), new Option("Keep going if I'm back", "keep"));
  const endField = H.field("At the end time", endSel);
  const skipBtn = el("button", "", "Skip the next one"); skipBtn.type = "button";
  const needP = el("p", "h-dim");
  section.append(head, onChk, nowP, list, addBtn, tzField, sceneField, wrapField, endField, skipBtn, needP);

  function save(k) { store.set("sched." + k, S[k]); draw(); }
  function drawList() {
    const rows = S.slots.map((s, i) => {
      const row = el("div", "sc-row"); row.dataset.i = String(i);
      const day = document.createElement("select");
      DAYS.forEach((d, n) => day.append(new Option(d, String(n))));
      day.value = String(s.day); day.setAttribute("aria-label", "Day");
      const from = Object.assign(document.createElement("input"), { type: "time", value: s.start, step: 300 }); from.setAttribute("aria-label", "Start time");
      const to = Object.assign(document.createElement("input"), { type: "time", value: s.end, step: 300 }); to.setAttribute("aria-label", "End time");
      const del = el("button", "sc-del", "Remove"); del.type = "button"; del.setAttribute("aria-label", `Remove ${slotWords(s)}`);
      const times = el("div", "sc-times"); times.append(from, el("span", "sc-to", "to"), to);
      const change = () => {
        const next = { day: Number(day.value), start: from.value, end: to.value };
        if (!goodSlot(next)) return;
        S.slots = S.slots.map((x, j) => j === i ? next : x); save("slots");
      };
      day.addEventListener("change", change); from.addEventListener("change", change); to.addEventListener("change", change);
      del.addEventListener("click", () => { S.slots = S.slots.filter((_, j) => j !== i); lastList = JSON.stringify(S.slots); drawList(); save("slots"); H.fit(); });
      row.append(day, times, del);
      return row;
    });
    list.replaceChildren(...(rows.length ? rows : [el("p", "h-dim", "No times yet.")]));
  }
  function drawScenes() {
    const v = obs()?.view?.() || { scenes: [] }, want = S.scene;
    const opts = [["", "Whatever scene is up"], ...(v.scenes || []).map((s) => [s, s])];
    if (want && !opts.some((o) => o[0] === want)) opts.push([want, want + " (not in OBS right now)"]);
    if (sceneSel.options.length !== opts.length || [...sceneSel.options].some((o, i) => o.value !== opts[i][0])) sceneSel.replaceChildren(...opts.map(([v2, t]) => new Option(t, v2)));
    sceneSel.value = want;
  }
  let lastList = "";
  function draw() {
    onBox.checked = S.on;
    const key = JSON.stringify(S.slots);
    // Not while he's in the middle of changing a day or a time (it redraws once he leaves the row).
    if (key !== lastList && !list.contains(document.activeElement)) { lastList = key; drawList(); }
    tzSel.value = S.tz; wrapSel.value = String(S.wrap); endSel.value = S.end;
    drawScenes();
    const now = Date.now(), run = runNow(), cur = current(now), nx = nextRun(now);
    const live = run && run.mine && !run.stopped && now < run.end + 5 * MIN;
    nowP.classList.toggle("on", !!live);
    nowP.textContent = !S.on ? "Off. Rosin won't start any streams."
      : live ? `On air now: Rosin started this stream and it ends at ${clock(run.end)}.`
      : cur && cur.key === S.skip ? "Skipping this one."
      : nx ? `Next: ${runWords(nx, now)} (in ${inWords(nx.start - now)}).` : "No times set.";
    const sk = upcoming(now)[0];
    skipBtn.hidden = !S.on || !sk;
    skipBtn.textContent = S.skip ? "Don't skip it" : "Skip the next one";
    if (S.skip) { const r = runs(now).find((x) => x.key === S.skip); skipBtn.setAttribute("aria-label", r ? `Don't skip ${runWords(r, now)}` : "Don't skip it"); }
    else skipBtn.setAttribute("aria-label", sk ? `Skip ${runWords(sk, now)}` : "Skip the next one");
    // What has to be running for it to work, as seen from here.
    const v = obs()?.view?.() || {};
    needP.textContent = (note ? note + " " : "")
      + (obsHere() ? "This device is connected to OBS, so it starts and stops the stream. Keep it on and awake, with OBS open, at those times."
        : v.live ? "Your PC with OBS starts and stops the stream. Keep it on and awake, with OBS and Rosin open, at those times."
        : "To start streams, Rosin needs OBS connected on the PC that runs it (⋯ → OBS there), with that PC on and awake and OBS and Rosin open at those times.")
      + (tw().on ? "" : " Twitch chat is off; Rosin turns it on when a stream starts.");
  }
  onBox.addEventListener("change", () => { S.on = onBox.checked; save("on"); if (S.on) store.set("sched.slots", S.slots); H.fit(); });
  addBtn.addEventListener("click", () => { S.slots = [...S.slots, { day: 5, start: "18:00", end: "22:00" }]; lastList = JSON.stringify(S.slots); drawList(); save("slots"); H.fit(); });
  tzSel.addEventListener("change", () => { if (zoneOk(tzSel.value)) { S.tz = tzSel.value; save("tz"); } });
  sceneSel.addEventListener("change", () => { S.scene = sceneSel.value; save("scene"); });
  wrapSel.addEventListener("change", () => { S.wrap = Number(wrapSel.value) || 3; save("wrap"); });
  endSel.addEventListener("change", () => { S.end = endSel.value === "keep" ? "keep" : "stop"; save("end"); });
  skipBtn.addEventListener("click", () => {
    if (S.skip) S.skip = "";
    else { const r = upcoming()[0]; S.skip = r ? r.key : ""; }
    save("skip");
  });
  list.addEventListener("focusout", () => setTimeout(() => { if (!list.contains(document.activeElement)) draw(); }, 0));
  window.addEventListener("rosin-synced", (e) => {
    const { k, v } = e.detail || {};
    if (!k || !k.startsWith("sched.")) return;
    const f = k.slice(6);
    if (f === "on") S.on = !!v;
    else if (f === "slots") S.slots = slotsFrom(v);
    else if (f === "tz") S.tz = zoneOk(v) ? v : "America/Chicago";
    else if (f === "wrap") S.wrap = WRAPS.includes(v) ? v : 3;
    else if (f === "end") S.end = v === "keep" ? "keep" : "stop";
    else if (f === "scene") S.scene = String(v || "");
    else if (f === "skip") S.skip = String(v || "");
    draw();
  });
  // Mounted in ⋯ → Host, under "Who's hosting" (rosin-host.js leaves a place for it).
  const spot = B.host?.schedSlot || document.getElementById("host");
  if (spot) spot.append(section);
  const shown = () => !!section.offsetParent;
  H.tick(5 * SEC, () => { if (shown()) draw(); });
  document.getElementById("btn-host")?.addEventListener("click", () => setTimeout(draw, 0));
  draw();

  B.sched = { settings: S, runs, current, nextRun, upcoming, run: runNow, opening, openCue, closing, wall, at, draw, section,
    streaming: () => streaming, check, wrapCheck, wrapping };
})();
