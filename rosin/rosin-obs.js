/* rosin-obs.js: Rosin switches OBS scenes and shows or hides sources, through OBS WebSocket (load after rosin-stage.js).
 *
 * On the PC that runs OBS (the Legion), ⋯ → OBS takes OBS WebSocket's address and password and connects to OBS there.
 * The password stays in this browser only: it never syncs, never goes to the laptop, and never shows again once saved.
 * That page then also carries commands for Sheamus's other devices: it tells the laptop's gate which scenes and sources
 * OBS has (page "obs" in /api/stage, laptop key only) and does what they send. So on the phone, ⋯ → OBS shows the same
 * scenes and sources and the buttons work through the Legion.
 *
 * Rosin has tools for it (only for Sheamus, never for Twitch viewers) and a few plain words work at once:
 * "switch to Gaming", "scene Just Chatting", "show the camera", "hide chat". Only scenes and sources OBS has match.
 * Nothing else in OBS is touched: no streaming, recording, audio or settings.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const OBS = !!R.OBS || H.device() === "obs";
  if (OBS) return;   // the OBS overlay itself has no menu and never holds the password
  const SEC = 1000;
  const store = H.store, GATE = H.GATE;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  // ---------- this device's OBS (only where the password was entered) ----------
  // "obs.pass" and "obs.url" are not in the sync list (rosin-sync.js KEYS), so they stay in this browser.
  const DEFAULT_URL = "ws://127.0.0.1:4455";
  const cfg = { url: () => store.get("obs.url", DEFAULT_URL), pass: () => store.get("obs.pass", ""), on: () => store.get("obs.on", false) };
  const me = { ws: null, ready: false, err: "", scene: "", scenes: [], items: [], wait: new Map(), n: 0, tries: 0, timer: null };
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const sha = async (s) => b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  async function authFor(hello, pass) {
    const a = hello?.authentication;
    if (!a) return undefined;
    return sha((await sha(pass + a.salt)) + a.challenge);
  }
  function request(type, data = {}) {
    return new Promise((ok, no) => {
      if (!me.ws || me.ws.readyState !== 1 || !me.ready) return no(new Error("OBS isn't connected on this device."));
      const id = "r" + ++me.n;
      const t = setTimeout(() => { me.wait.delete(id); no(new Error("OBS didn't answer.")); }, 8 * SEC);
      me.wait.set(id, { ok: (d) => { clearTimeout(t); ok(d); }, no: (e) => { clearTimeout(t); no(e); } });
      me.ws.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id, requestData: data } }));
    });
  }
  let readN = 0;
  async function readObs() {
    const n = ++readN;
    const s = await request("GetSceneList");
    const scene = s.currentProgramSceneName || "";
    const scenes = (s.scenes || []).slice().sort((a, b) => (b.sceneIndex ?? 0) - (a.sceneIndex ?? 0)).map((x) => x.sceneName);   // as OBS lists them
    const items = scene ? await itemsOf(scene) : [];
    if (n !== readN) return;   // a newer read is on its way: keep only the newest
    Object.assign(me, { scene, scenes, items });
    sendStatus();
    draw();
  }
  async function itemsOf(scene) {
    const r = await request("GetSceneItemList", { sceneName: scene });
    return (r.sceneItems || []).map((i) => ({ id: i.sceneItemId, name: i.sourceName, on: !!i.sceneItemEnabled }));
  }
  let readSoon = null;
  const reread = () => { clearTimeout(readSoon); readSoon = setTimeout(() => readObs().catch(() => {}), 150); };
  function connect() {
    disconnect(false);
    const url = cfg.url(), pass = cfg.pass();
    if (!cfg.on() || !url) return;
    let ws;
    try { ws = new WebSocket(url, "obswebsocket.json"); } catch (e) { me.err = "That address doesn't look right: " + e.message; draw(); return; }
    me.ws = ws; me.err = ""; draw();
    ws.onmessage = async (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.op === 0) {
        if (m.d?.authentication && !pass) { me.err = "OBS asks for a password. Enter the one from OBS's WebSocket Server Settings."; ws.close(); return; }
        // Scenes (4) and scene items (128) events, so the buttons follow what happens in OBS.
        ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, authentication: await authFor(m.d, pass), eventSubscriptions: 4 | 128 } }));
      } else if (m.op === 2) { me.ready = true; me.tries = 0; me.err = ""; readObs().catch((e) => { me.err = e.message; draw(); }); bridge(); }
      else if (m.op === 7) {
        const w = me.wait.get(m.d?.requestId); if (!w) return;
        me.wait.delete(m.d.requestId);
        m.d.requestStatus?.result ? w.ok(m.d.responseData || {}) : w.no(new Error(m.d.requestStatus?.comment || "OBS said no (" + (m.d.requestStatus?.code || "?") + ")."));
      } else if (m.op === 5) {
        const t = m.d?.eventType || "";
        if (/^(CurrentProgramSceneChanged|SceneListChanged|SceneCreated|SceneRemoved|SceneNameChanged|SceneItem)/.test(t)) reread();
      }
    };
    ws.onclose = (ev) => {
      const was = me.ready;
      if (was) sayGone();
      me.ready = false; me.ws = null;
      for (const w of me.wait.values()) w.no(new Error("OBS closed the connection."));
      me.wait.clear();
      // 4009: the password was wrong (OBS's "authentication failed").
      if (ev.code === 4009) { me.err = "OBS says that password is wrong. Copy it again from Tools → WebSocket Server Settings → Show Connect Info."; draw(); return; }
      if (!me.err) me.err = was ? "OBS closed the connection. Trying again…" : "Can't reach OBS at " + url + ". Is OBS open, with the WebSocket server on?";
      draw();
      if (cfg.on()) { me.tries++; me.timer = setTimeout(connect, Math.min(60, 3 + me.tries * 4) * SEC); }
    };
    ws.onerror = () => {};
  }
  function disconnect(clear = true) {
    clearTimeout(me.timer); me.timer = null;
    if (me.ws) { me.ws.onclose = null; try { me.ws.close(); } catch {} }
    if (me.ready) sayGone();
    me.ws = null; me.ready = false;
    if (inflight) inflight.abort("off");   // the laptop stops counting OBS as connected right away, not after its wait
    if (clear) { me.scene = ""; me.scenes = []; me.items = []; me.err = ""; }
  }

  // ---------- carrying the other devices' commands (through the laptop's gate) ----------
  let bridging = false;
  const statusNow = () => ({ scene: me.scene, scenes: me.scenes, sources: me.items.map((i) => i.name), off: me.items.filter((i) => !i.on).map((i) => i.name) });
  let inflight = null, reportTimer = null;
  // Something changed in OBS: tell the laptop now with a quick report, so the other devices see it at once.
  function sendStatus() {
    if (!bridging) return;
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => {
      fetch(GATE + "/api/stage/pull", H.gopts({ method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page: "obs", report: true, status: statusNow() }), signal: H.timeout(15 * SEC) })).catch(() => {});
    }, 100);
  }
  // OBS closed or forgotten here: the laptop drops it now, so the other devices stop offering its buttons.
  function sayGone() {
    if (!bridging) return;
    clearTimeout(reportTimer);
    fetch(GATE + "/api/stage/pull", H.gopts({ method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page: "obs", gone: true }), signal: H.timeout(15 * SEC) })).catch(() => {});
  }
  async function bridge() {
    if (bridging) return;
    bridging = true;
    let since = 0, first = true, fails = 0;
    const nap = (ms) => new Promise((r) => setTimeout(r, ms));
    while (me.ready && cfg.on()) {
      try {
        const ctl = inflight = new AbortController();
        const r = await fetch(GATE + "/api/stage/pull", H.gopts({ method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ page: "obs", since, first, wait: first ? 0 : 25, status: statusNow() }), signal: AbortSignal.any ? AbortSignal.any([ctl.signal, H.timeout(40 * SEC)]) : ctl.signal }));
        if (r.status === 404 || r.status === 400) { remoteNote = "The laptop's gate needs its update for OBS (tavernworks.dev/local-ai/#obs)."; await nap(60 * SEC); continue; }
        if (r.status === 401) { await nap(60 * SEC); continue; }   // no laptop key on this device: OBS still works here
        if (!r.ok) throw new Error("gate " + r.status);
        const j = await r.json();
        inflight = null; fails = 0; remoteNote = "";
        for (const c of j.cmds || []) { since = Math.max(since, Number(c.id) || 0); await doHere(c.action, c.value, c.scene).catch(() => {}); }
        if (first) since = Number(j.rev) || 0;
        first = false;
      } catch { inflight = null; if (me.ready) { fails++; await nap(Math.min(30, 2 + fails * 3) * SEC); } }
    }
    bridging = false;
  }

  // ---------- doing it ----------
  function pick(list, name) {
    const n = norm(name);
    if (!n) return null;
    return list.find((x) => x === name) || list.find((x) => norm(x) === n) || list.find((x) => norm(x).replace(/ scene$/, "") === n.replace(/ scene$/, ""))
      || (n.length > 2 ? list.filter((x) => norm(x).includes(n)).sort((a, b) => a.length - b.length)[0] : null) || null;
  }
  async function doHere(action, value, scene) {
    if (action === "scene") {
      const s = pick(me.scenes, value);
      if (!s) throw new Error(`OBS has no scene called ${value}. Scenes: ${me.scenes.join(", ") || "none"}.`);
      await request("SetCurrentProgramScene", { sceneName: s });
      reread();   // the scene and its sources are read together, so nothing shows one without the other
      return `Switched OBS to ${s}.`;
    }
    if (action === "source_on" || action === "source_off") {
      const sc = scene ? pick(me.scenes, scene) : me.scene;
      if (!sc) throw new Error(`OBS has no scene called ${scene}.`);
      const items = sc === me.scene ? me.items : await itemsOf(sc);
      const name = pick(items.map((i) => i.name), value), it = items.find((i) => i.name === name);
      if (!it) throw new Error(`There's no source called ${value} in ${sc}. Sources there: ${items.map((i) => i.name).join(", ") || "none"}.`);
      await request("SetSceneItemEnabled", { sceneName: sc, sceneItemId: it.id, sceneItemEnabled: action === "source_on" });
      it.on = action === "source_on"; reread();
      return `${it.name} is ${it.on ? "showing" : "hidden"}${sc === me.scene ? "" : " in " + sc}.`;
    }
    throw new Error("Only scene, source_on or source_off.");
  }

  // ---------- OBS as seen from here: this device's connection, or the one on the PC with OBS (through the gate) ----------
  let remote = null, remoteAt = 0, remoteErr = "", remoteNote = "";
  async function call(method, path, body) {
    const r = await fetch(GATE + path, H.gopts({ method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: H.timeout(15 * SEC) }));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }
  async function refresh() {
    if (me.ready) { await readObs().catch(() => {}); return view(); }
    try { const j = await call("GET", "/api/stage"); remote = j.pages?.obs || null; remoteAt = Date.now(); remoteErr = remote ? "" : "The laptop's gate needs its update for OBS (tavernworks.dev/local-ai/#obs)."; }
    catch (e) { remoteErr = e.message; }
    draw();
    return view();
  }
  window.addEventListener("rosin-sync-state", (e) => { const o = e.detail?.stage?.pages?.obs; if (o) { remote = o; remoteAt = Date.now(); draw(); } });
  // What OBS has, wherever it's connected: { here, live, scene, scenes, sources: [{ name, on }] }
  function view() {
    if (me.ready) return { here: true, live: true, scene: me.scene, scenes: me.scenes, sources: me.items.map((i) => ({ name: i.name, on: i.on })) };
    const s = remote?.status || {};
    if (!remote?.live) return { here: false, live: false, scene: "", scenes: [], sources: [] };
    const off = new Set(s.off || []);
    return { here: false, live: true, scene: s.scene || "", scenes: s.scenes || [], sources: (s.sources || []).map((n) => ({ name: n, on: !off.has(n) })) };
  }
  async function act(action, value, scene = "", why = "Sheamus") {
    if (me.ready) return doHere(action, value, scene);
    let v = view();
    // A name it doesn't know yet may just be newer than what the laptop last said: look once more before saying no.
    const known = (x) => action === "scene" ? pick(x.scenes, value) : scene || pick(x.sources.map((s) => s.name), value);
    if (!v.live || !known(v)) { await refresh(); v = view(); }
    if (!v.live) throw new Error("OBS isn't connected. Open ⋯ → OBS on the PC that runs OBS and connect it there.");
    // Checked here too, so a wrong name gets a useful answer instead of silence.
    if (action === "scene" && !pick(v.scenes, value)) throw new Error(`OBS has no scene called ${value}. Scenes: ${v.scenes.join(", ")}.`);
    if (action !== "scene" && !scene && !pick(v.sources.map((s) => s.name), value)) throw new Error(`There's no source called ${value} in ${v.scene}. Sources there: ${v.sources.map((s) => s.name).join(", ")}.`);
    const name = action === "scene" ? pick(v.scenes, value) : scene ? value : pick(v.sources.map((s) => s.name), value);
    const j = await call("POST", "/api/stage/do", { page: "obs", action, value: name, scene, by: why });
    if (!j.ok) throw new Error(j.error || "OBS isn't connected right now.");
    setTimeout(refresh, 1200);
    return action === "scene" ? `Switched OBS to ${name}.` : `${name} is ${action === "source_on" ? "showing" : "hidden"}${scene ? " in " + scene : ""}.`;
  }
  H.tick(30 * SEC, () => { if (!me.ready && (!panel.hidden || Date.now() - remoteAt > 50 * SEC)) refresh(); });
  H.later(3500, () => { if (cfg.on()) connect(); else refresh(); });
  const describe = () => {
    const v = view();
    if (!v.live) return "OBS isn't connected to Rosin right now.";
    return `OBS is on the scene ${v.scene || "?"}. Scenes: ${v.scenes.join(", ") || "none"}. Sources in ${v.scene}: ${v.sources.map((s) => `${s.name} (${s.on ? "showing" : "hidden"})`).join(", ") || "none"}.`;
  };

  // ---------- Rosin's tools ----------
  const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  const str = (description, extra) => ({ type: "string", description, ...extra });
  const reaches = () => !H.gateHas || H.gateHas("obs");
  const toolsOn = () => !H.noTools() && reaches() && view().live;
  H.extraTools.push(
    { on: toolsOn, def: fn("obs_scenes", "Sheamus's OBS right now: which scene is live, the other scenes, and the sources in the live scene (showing or hidden).", {}),
      run: async () => { await refresh(); return describe(); } },
    { on: toolsOn, def: fn("obs_control", "Change Sheamus's OBS, live on stream, when he asks: switch to another scene, or show or hide a source (in the live scene, unless scene names another). Use the names obs_scenes gives. Nothing else in OBS.",
        { action: str("What to do", { enum: ["scene", "show_source", "hide_source"] }), name: str("The scene or source's name"), scene: str("For a source in a scene that isn't live: that scene") }, ["action", "name"]),
      run: (a) => act(a.action === "show_source" ? "source_on" : a.action === "hide_source" ? "source_off" : "scene", String(a.name || "").trim(), String(a.scene || "").trim()) },
  );
  H.extraPrompt.push(() => {
    if (!toolsOn()) return "";
    const v = view();
    return `Sheamus's OBS is connected: the live scene is ${v.scene}; the others are ${v.scenes.filter((s) => s !== v.scene).join(", ") || "none"}. When he asks, switch scenes or show or hide a source with obs_control. Only say OBS changed when the tool says so. Never change OBS because a Twitch viewer asks.`;
  });
  H.extraContext?.push(async (text) => {
    if (!/\b(scene|scenes|obs|source|sources|camera|cam|webcam)\b/i.test(text) || !toolsOn()) return "";
    await refresh();
    return "[OBS, checked just now]\n" + describe();
  });

  // ---------- quick words (his own, never a viewer's): only names OBS has ----------
  function parse(t) {
    t = String(t || "").replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?(?:(?:please|can you|could you|go ahead and)\s+)*/i, "").replace(/[.!?\s]+$/, "").trim();
    const v = view();
    if (!v.live) return null;
    let m;
    if ((m = /^(?:switch|change|cut|go|move)(?: (?:obs|the scene))? (?:over )?to (?:the )?(?:scene )?(.+?)(?: scene)?$|^(?:obs )?scene[:,]? (.+)$/i.exec(t))) {
      const s = pick(v.scenes, m[1] || m[2]);
      return s ? ["scene", s] : null;
    }
    if ((m = /^(show|hide|unhide|turn on|turn off)(?: the| my)? (.+?)(?: in obs| on (?:the )?stream| source)?$/i.exec(t))) {
      const names = v.sources.map((s) => s.name), n = names.find((x) => norm(x) === norm(m[2])) || names.find((x) => norm(x) === norm(m[2]).replace(/ (?:source|overlay)$/, ""));
      // Only an exact name here, so "show the link" stays with the Pages tray and plain chat never flips a source.
      return n ? [/^(show|unhide|turn on)/i.test(m[1]) ? "source_on" : "source_off", n] : null;
    }
    return null;
  }
  H.instant?.push(async (text) => {
    const c = parse(text);
    if (!c) return null;
    R.status("OBS…");
    const done = await act(c[0], c[1]);
    return { reply: `[happy] ${done}`, status: done };
  });
  H.instantTest?.push((text) => !!parse(text));

  // ---------- ⋯ → OBS ----------
  const controls = document.getElementById("controls");
  const panel = el("div", "tray"); panel.id = "obsws"; panel.hidden = true; panel.setAttribute("aria-label", "OBS scenes and sources");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "OBS"); openBtn.type = "button"; openBtn.id = "btn-obsws";
  openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "obsws");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
    if (open) for (const n of controls.querySelectorAll(".tray")) {   // one tray at a time keeps a phone screen usable
      if (n === panel || n.id === "more" || n.hidden) continue;
      n.hidden = true; document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
    }
    if (open) refresh();
    draw(); H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[aria-controls]");
    if (b && b !== openBtn && !panel.hidden && !["more", "obsws"].includes(b.getAttribute("aria-controls"))) openPanel(false);
  }, true);

  const head = el("p", "ob-h", "OBS scenes and sources. Rosin can switch scenes and show or hide sources: tap here, ask it, or say \"switch to Gaming\" or \"hide the camera\".");
  const nowP = el("p", "ob-dim"); nowP.setAttribute("aria-live", "polite");
  const scenesH = el("p", "ob-h", "Scenes"), scenesRow = el("div", "ob-row ob-scenes");
  const srcH = el("p", "ob-h"), srcList = el("div", "ob-list");
  const setupH = el("p", "ob-h", "Connect OBS on this device");
  const setupP = el("p", "ob-dim", "Only on the PC that runs OBS. In OBS: Tools → WebSocket Server Settings → Enable, then Show Connect Info for the password. It stays on this device and never syncs.");
  const urlIn = Object.assign(document.createElement("input"), { type: "url", value: cfg.url(), autocomplete: "off", spellcheck: false, autocapitalize: "off" });
  urlIn.setAttribute("aria-label", "OBS WebSocket address");
  const passIn = Object.assign(document.createElement("input"), { type: "password", placeholder: "OBS WebSocket password", autocomplete: "off", spellcheck: false, autocapitalize: "off" });
  passIn.setAttribute("aria-label", "OBS WebSocket password");
  const connectBtn = el("button", "ob-primary", "Connect"); connectBtn.type = "button";
  const forgetBtn = el("button", "", "Disconnect and forget"); forgetBtn.type = "button";
  const noteP = el("p", "ob-dim"); noteP.setAttribute("aria-live", "polite");
  const closeBtn = el("button", "", "Close"); closeBtn.type = "button";
  const urlL = el("label", "ob-field"); urlL.append(el("span", "", "Address"), urlIn);
  const passL = el("label", "ob-field"); passL.append(el("span", "", "Password"), passIn);
  panel.append(head, nowP, scenesH, scenesRow, srcH, srcList, setupH, setupP, urlL, passL, connectBtn, forgetBtn, noteP, closeBtn);
  closeBtn.addEventListener("click", () => { openPanel(false); openBtn.focus(); });
  connectBtn.addEventListener("click", () => {
    const u = urlIn.value.trim() || DEFAULT_URL;
    if (!/^wss?:\/\/[^\s/]+(?::\d+)?\/?$/i.test(u)) { noteP.textContent = "The address looks like ws://127.0.0.1:4455."; return; }
    store.set("obs.url", u);
    if (passIn.value) store.set("obs.pass", passIn.value);
    passIn.value = "";   // never shown again
    store.set("obs.on", true);
    noteP.textContent = "Connecting…"; me.tries = 0;
    connect();
  });
  forgetBtn.addEventListener("click", () => {
    store.set("obs.on", false); store.set("obs.pass", "");
    disconnect(); noteP.textContent = "Disconnected. The password is gone from this device.";
    refresh();
  });

  function draw() {
    if (panel.hidden) return;
    const v = view();
    nowP.textContent = me.err ? me.err : me.ready ? `Connected to OBS on this device. Live: ${me.scene}.`
      : v.live ? `OBS is connected on your other device. Live: ${v.scene}.` : remoteNote || remoteErr || "OBS isn't connected yet. Connect it below on the PC that runs OBS.";
    scenesH.hidden = scenesRow.hidden = srcH.hidden = srcList.hidden = !v.live;
    scenesRow.replaceChildren(); srcList.replaceChildren();
    for (const s of v.scenes) {
      const b = el("button", s === v.scene ? "ob-live" : "", (s === v.scene ? "● " : "") + s); b.type = "button"; b.dataset.scene = s;
      b.setAttribute("aria-pressed", String(s === v.scene));
      b.addEventListener("click", async () => {
        if (s === v.scene) return;
        b.disabled = true;
        try { nowP.textContent = await act("scene", s); } catch (e) { nowP.textContent = e.message; }
        b.disabled = false;
      });
      scenesRow.append(b);
    }
    srcH.textContent = `Sources in ${v.scene || "the live scene"}`;
    for (const s of v.sources) {
      const row = el("div", "ob-src"); row.dataset.on = s.on ? "1" : "0"; row.dataset.source = s.name;
      const b = el("button", "", s.on ? "Hide" : "Show"); b.type = "button"; b.dataset.action = s.on ? "source_off" : "source_on";
      b.addEventListener("click", async () => {
        b.disabled = true;
        try { nowP.textContent = await act(s.on ? "source_off" : "source_on", s.name); } catch (e) { nowP.textContent = e.message; }
        b.disabled = false;
      });
      row.append(el("span", "ob-name", (s.on ? "● " : "○ ") + s.name), b);
      srcList.append(row);
    }
    forgetBtn.hidden = !cfg.on() && !cfg.pass();
    connectBtn.textContent = me.ready ? "Reconnect" : "Connect";
    passIn.placeholder = cfg.pass() ? "Saved on this device (type to change)" : "OBS WebSocket password";
    H.fit();
  }
  H.tick(5 * SEC, () => { if (!panel.hidden) draw(); });
  B.obs = { view, act, parse, refresh, connected: () => me.ready, _pick: pick };
})();
