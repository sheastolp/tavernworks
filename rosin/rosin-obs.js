// rosin-obs.js - scenes/sources/browser sources over obs websocket
// load after rosin-stage.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const OBS = !!R.OBS || H.device() === "obs";
  if (OBS) return;
  const SEC = 1000;
  const store = H.store,
    GATE = H.GATE;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  // --- this device's OBS (only where the password was entered) ---
  // "obs.pass" and "obs.url" are not in the sync list
  const DEFAULT_URL = "ws://127.0.0.1:4455";
  const cfg = {
    url: () => store.get("obs.url", DEFAULT_URL),
    pass: () => store.get("obs.pass", ""),
    on: () => store.get("obs.on", false),
  };
  const me = {
    ws: null,
    ready: false,
    err: "",
    scene: "",
    scenes: [],
    items: [],
    browsers: [],
    wait: new Map(),
    n: 0,
    tries: 0,
    timer: null,
  };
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
      const t = setTimeout(() => {
        me.wait.delete(id);
        no(new Error("OBS didn't answer."));
      }, 8 * SEC);
      me.wait.set(id, {
        ok: (d) => {
          clearTimeout(t);
          ok(d);
        },
        no: (e) => {
          clearTimeout(t);
          no(e);
        },
      });
      me.ws.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id, requestData: data } }));
    });
  }
  let readN = 0;
  async function readObs() {
    const n = ++readN;
    const s = await request("GetSceneList");
    const scene = s.currentProgramSceneName || "";
    const scenes = (s.scenes || [])
      .slice()
      .sort((a, b) => (b.sceneIndex ?? 0) - (a.sceneIndex ?? 0))
      .map((x) => x.sceneName); // as OBS lists them
    const items = scene ? await itemsOf(scene) : [];
    const browsers = await browsersNow().catch(() => me.browsers);
    if (n !== readN) return; // a newer read is on its way: keep only the newest
    Object.assign(me, { scene, scenes, items, browsers });
    sendStatus();
    draw();
  }
  async function itemsOf(scene) {
    const r = await request("GetSceneItemList", { sceneName: scene });
    return (r.sceneItems || []).map((i) => ({ id: i.sceneItemId, name: i.sourceName, on: !!i.sceneItemEnabled }));
  }
  // OBS's browser sources: { name, url, w, h } (the address and size from each one's settings)
  async function browsersNow() {
    const r = await request("GetInputList", { inputKind: "browser_source" });
    const out = [];
    for (const i of (r.inputs || []).slice(0, 30)) {
      const s = await request("GetInputSettings", { inputName: i.inputName }).catch(() => ({}));
      const st = s.inputSettings || {};
      out.push({
        name: i.inputName,
        url: String(st.is_local_file ? "" : st.url || ""),
        w: Number(st.width) || 800,
        h: Number(st.height) || 600,
      });
    }
    return out;
  }
  // Is OBS sending the stream?
  async function readStreaming() {
    try {
      const r = await request("GetStreamStatus");
      if (typeof r.outputActive === "boolean") liveFromObs(r.outputActive);
    } catch {}
  }
  // only what this OBS said is taken back when it goes (never what another part of Rosin knows)
  let toldLive = false;
  function liveFromObs(on) {
    if (on === null && !toldLive) return;
    toldLive = on !== null;
    try {
      H.setLive?.("obs", on);
    } catch {}
  }
  let readSoon = null;
  const reread = () => {
    clearTimeout(readSoon);
    readSoon = setTimeout(() => readObs().catch(() => {}), 150);
  };
  function connect() {
    disconnect(false);
    const url = cfg.url(),
      pass = cfg.pass();
    if (!cfg.on() || !url) return;
    let ws;
    try {
      ws = new WebSocket(url, "obswebsocket.json");
    } catch (e) {
      me.err = "That address doesn't look right: " + e.message;
      draw();
      return;
    }
    me.ws = ws;
    me.err = "";
    draw();
    ws.onmessage = async (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.op === 0) {
        if (m.d?.authentication && !pass) {
          me.err = "OBS asks for a password. Enter the one from OBS's WebSocket Server Settings.";
          ws.close();
          return;
        }
        // scenes (4) and scene items (128) events, so the buttons follow what happens in OBS
        ws.send(
          JSON.stringify({
            op: 1,
            d: { rpcVersion: 1, authentication: await authFor(m.d, pass), eventSubscriptions: 4 | 8 | 64 | 128 },
          }),
        );
      } else if (m.op === 2) {
        me.ready = true;
        me.tries = 0;
        me.err = "";
        readObs().catch((e) => {
          me.err = e.message;
          draw();
        });
        bridge();
        readStreaming();
      } else if (m.op === 7) {
        const w = me.wait.get(m.d?.requestId);
        if (!w) return;
        me.wait.delete(m.d.requestId);
        m.d.requestStatus?.result
          ? w.ok(m.d.responseData || {})
          : w.no(new Error(m.d.requestStatus?.comment || "OBS said no (" + (m.d.requestStatus?.code || "?") + ")."));
      } else if (m.op === 5) {
        const t = m.d?.eventType || "";
        if (t === "StreamStateChanged" && typeof m.d?.eventData?.outputActive === "boolean")
          liveFromObs(m.d.eventData.outputActive);
        if (
          /^(CurrentProgramSceneChanged|SceneListChanged|SceneCreated|SceneRemoved|SceneNameChanged|SceneItem|InputCreated|InputRemoved|InputNameChanged|InputSettingsChanged)/.test(
            t,
          )
        )
          reread();
      }
    };
    ws.onclose = (ev) => {
      const was = me.ready;
      liveFromObs(null); // OBS can't tell any more
      if (was) sayGone();
      me.ready = false;
      me.ws = null;
      for (const w of me.wait.values()) w.no(new Error("OBS closed the connection."));
      me.wait.clear();
      // 4009: the password was wrong (OBS's "authentication failed")
      if (ev.code === 4009) {
        me.err =
          "OBS says that password is wrong. Copy it again from Tools → WebSocket Server Settings → Show Connect Info.";
        draw();
        return;
      }
      if (!me.err)
        me.err = was
          ? "OBS closed the connection. Trying again…"
          : "Can't reach OBS at " + url + ". Is OBS open, with the WebSocket server on?";
      draw();
      if (cfg.on()) {
        me.tries++;
        me.timer = setTimeout(connect, Math.min(60, 3 + me.tries * 4) * SEC);
      }
    };
    ws.onerror = () => {};
  }
  function disconnect(clear = true) {
    clearTimeout(me.timer);
    me.timer = null;
    if (me.ws) {
      me.ws.onclose = null;
      try {
        me.ws.close();
      } catch {}
    }
    if (me.ready) sayGone();
    liveFromObs(null);
    me.ws = null;
    me.ready = false;
    if (inflight) inflight.abort("off"); // the laptop stops counting OBS as connected right away
    if (clear) {
      me.scene = "";
      me.scenes = [];
      me.items = [];
      me.browsers = [];
      me.err = "";
    }
  }

  // --- carrying the other devices' commands (through the laptop's gate) ---
  let bridging = false;
  // the browser sources go as two lists
  const hostOf = (u) => {
    try {
      return new URL(u).host;
    } catch {
      return "";
    }
  };
  const extraStatus = []; // other parts of Rosin on this PC add a few short keys
  const statusNow = () => {
    const out = {
      scene: me.scene,
      scenes: me.scenes,
      sources: me.items.map((i) => i.name),
      off: me.items.filter((i) => !i.on).map((i) => i.name),
      bn: me.browsers.map((b) => b.name),
      bh: me.browsers.map((b) => `${hostOf(b.url)} ${b.w}x${b.h}`),
    };
    for (const f of extraStatus) {
      try {
        Object.assign(out, f() || {});
      } catch {}
    }
    return out;
  };
  let inflight = null,
    reportTimer = null;
  // something changed in OBS
  function sendStatus() {
    if (!bridging) return;
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => {
      fetch(
        GATE + "/api/stage/pull",
        H.gopts({
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ page: "obs", report: true, status: statusNow() }),
          signal: H.timeout(15 * SEC),
        }),
      ).catch(() => {});
    }, 100);
  }
  // OBS closed or forgotten here
  function sayGone() {
    if (!bridging) return;
    clearTimeout(reportTimer);
    fetch(
      GATE + "/api/stage/pull",
      H.gopts({
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page: "obs", gone: true }),
        signal: H.timeout(15 * SEC),
      }),
    ).catch(() => {});
  }
  async function bridge() {
    if (bridging) return;
    bridging = true;
    let since = 0,
      first = true,
      fails = 0;
    const nap = (ms) => new Promise((r) => setTimeout(r, ms));
    while (me.ready && cfg.on()) {
      try {
        const ctl = (inflight = new AbortController());
        const r = await fetch(
          GATE + "/api/stage/pull",
          H.gopts({
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ page: "obs", since, first, wait: first ? 0 : 25, status: statusNow() }),
            signal: AbortSignal.any ? AbortSignal.any([ctl.signal, H.timeout(40 * SEC)]) : ctl.signal,
          }),
        );
        if (r.status === 404 || r.status === 400) {
          remoteNote = "The laptop's gate needs its update for OBS (tavernworks.dev/local-ai/#obs).";
          await nap(60 * SEC);
          continue;
        }
        if (r.status === 401) {
          await nap(60 * SEC);
          continue;
        } // no laptop key on this device: OBS still works here
        if (!r.ok) throw new Error("gate " + r.status);
        const j = await r.json();
        inflight = null;
        fails = 0;
        remoteNote = "";
        for (const c of j.cmds || []) {
          since = Math.max(since, Number(c.id) || 0);
          await doHere(c.action, c.value, c.scene, c.url || "").catch(() => {});
        }
        if (first) since = Number(j.rev) || 0;
        first = false;
      } catch {
        inflight = null;
        if (me.ready) {
          fails++;
          await nap(Math.min(30, 2 + fails * 3) * SEC);
        }
      }
    }
    bridging = false;
  }

  // --- doing it ---
  function pick(list, name) {
    const n = norm(name);
    if (!n) return null;
    return (
      list.find((x) => x === name) ||
      list.find((x) => norm(x) === n) ||
      list.find((x) => norm(x).replace(/ scene$/, "") === n.replace(/ scene$/, "")) ||
      (n.length > 2 ? list.filter((x) => norm(x).includes(n)).sort((a, b) => a.length - b.length)[0] : null) ||
      null
    );
  }
  async function doHere(action, value, scene, url = "") {
    if (action === "scene") {
      const s = pick(me.scenes, value);
      if (!s) throw new Error(`OBS has no scene called ${value}. Scenes: ${me.scenes.join(", ") || "none"}.`);
      await request("SetCurrentProgramScene", { sceneName: s });
      reread(); // the scene and its sources are read together
      return `Switched OBS to ${s}.`;
    }
    if (action === "source_on" || action === "source_off") {
      const sc = scene ? pick(me.scenes, scene) : me.scene;
      if (!sc) throw new Error(`OBS has no scene called ${scene}.`);
      const items = sc === me.scene ? me.items : await itemsOf(sc);
      const name = pick(
          items.map((i) => i.name),
          value,
        ),
        it = items.find((i) => i.name === name);
      if (!it)
        throw new Error(
          `There's no source called ${value} in ${sc}. Sources there: ${items.map((i) => i.name).join(", ") || "none"}.`,
        );
      await request("SetSceneItemEnabled", {
        sceneName: sc,
        sceneItemId: it.id,
        sceneItemEnabled: action === "source_on",
      });
      it.on = action === "source_on";
      reread();
      return `${it.name} is ${it.on ? "showing" : "hidden"}${sc === me.scene ? "" : " in " + sc}.`;
    }
    if (action === "browser_refresh" || action === "browser_url" || action === "browser_event") {
      if (action === "browser_event") {
        // obs-browser hands the event to every browser source as a window event
        let data = {};
        if (url) {
          try {
            data = JSON.parse(url);
          } catch {
            data = { text: url };
          }
        }
        await request("CallVendorRequest", {
          vendorName: "obs-browser",
          requestType: "emit_event",
          requestData: { event_name: String(value).slice(0, 60), event_data: data },
        });
        return `Sent "${String(value).slice(0, 60)}" to the browser sources. Only a page that listens for it does anything.`;
      }
      if (!me.browsers.length) me.browsers = await browsersNow().catch(() => []);
      const b = me.browsers.find(
        (x) =>
          x.name ===
          pick(
            me.browsers.map((y) => y.name),
            value,
          ),
      );
      if (!b)
        throw new Error(
          `OBS has no browser source called ${value}. Browser sources: ${me.browsers.map((x) => x.name).join(", ") || "none"}.`,
        );
      if (action === "browser_refresh") {
        await request("PressInputPropertiesButton", { inputName: b.name, propertyName: "refreshnocache" });
        return `Refreshed ${b.name}.`;
      }
      if (action === "browser_url") {
        if (!/^https?:\/\/\S+$/i.test(url)) throw new Error("A browser source's address starts with https://.");
        await request("SetInputSettings", {
          inputName: b.name,
          inputSettings: { url, is_local_file: false },
          overlay: true,
        });
        b.url = url;
        reread();
        return `${b.name} now shows ${hostOf(url) || url}.`;
      }
    }
    throw new Error("Only scene, source_on, source_off or a browser source action.");
  }
  // A picture of one source as OBS draws it (this PC only): base64 JPEG, at most width px wide
  async function shot(name, width = 1280, quality = 75) {
    const r = await request("GetSourceScreenshot", {
      sourceName: name,
      imageFormat: "jpg",
      imageWidth: Math.round(width),
      imageCompressionQuality: quality,
    });
    return String(r.imageData || "").replace(/^data:image\/[a-z]+;base64,/, "");
  }

  // --- OBS as seen from here: this device's connection, or the one on the PC with OBS (through the gate) ---
  let remote = null,
    remoteAt = 0,
    remoteErr = "",
    remoteNote = "";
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
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }
  async function refresh() {
    if (me.ready) {
      await readObs().catch(() => {});
      return view();
    }
    try {
      const j = await call("GET", "/api/stage");
      remote = j.pages?.obs || null;
      remoteAt = Date.now();
      remoteErr = remote ? "" : "The laptop's gate needs its update for OBS (tavernworks.dev/local-ai/#obs).";
    } catch (e) {
      remoteErr = e.message;
    }
    draw();
    return view();
  }
  window.addEventListener("rosin-sync-state", (e) => {
    const o = e.detail?.stage?.pages?.obs;
    if (o) {
      remote = o;
      remoteAt = Date.now();
      draw();
    }
  });
  // what OBS has, wherever it's connected: { here, live, scene, scenes, sources: [{ name, on }] }
  function view() {
    if (me.ready)
      return {
        here: true,
        live: true,
        scene: me.scene,
        scenes: me.scenes,
        sources: me.items.map((i) => ({ name: i.name, on: i.on })),
        browsers: me.browsers.map((b) => ({ name: b.name, host: hostOf(b.url), size: `${b.w}x${b.h}`, url: b.url })),
        status: statusNow(),
      };
    const s = remote?.status || {};
    if (!remote?.live)
      return { here: false, live: false, scene: "", scenes: [], sources: [], browsers: [], status: {} };
    const off = new Set(s.off || []),
      bh = s.bh || [];
    return {
      here: false,
      live: true,
      scene: s.scene || "",
      scenes: s.scenes || [],
      sources: (s.sources || []).map((n) => ({ name: n, on: !off.has(n) })),
      browsers: (s.bn || []).map((n, i) => {
        const [host = "", size = ""] = String(bh[i] || "").split(" ");
        return { name: n, host, size, url: "" };
      }),
      status: s,
    };
  }
  async function act(action, value, scene = "", why = "Sheamus", url = "") {
    if (me.ready) return doHere(action, value, scene, url);
    let v = view();
    if (/^browser_/.test(action)) {
      if (action !== "browser_event") {
        if (
          !v.live ||
          !pick(
            v.browsers.map((b) => b.name),
            value,
          )
        ) {
          await refresh();
          v = view();
        }
        if (!v.live) throw new Error("OBS isn't connected. Open ⋯ → OBS on the PC that runs OBS and connect it there.");
        const bn = pick(
          v.browsers.map((b) => b.name),
          value,
        );
        if (!bn)
          throw new Error(
            `OBS has no browser source called ${value}. Browser sources: ${v.browsers.map((b) => b.name).join(", ") || "none"}.`,
          );
        value = bn;
      }
      if (action === "browser_url" && !/^https?:\/\/\S+$/i.test(url))
        throw new Error("A browser source's address starts with https://.");
      const j = await call("POST", "/api/stage/do", { page: "obs", action, value, url, by: why });
      if (!j.ok) throw new Error(j.error || "OBS isn't connected right now.");
      setTimeout(refresh, 1500);
      return action === "browser_refresh"
        ? `Refreshed ${value}.`
        : action === "browser_url"
          ? `${value} now shows ${hostOf(url) || url}.`
          : `Sent "${value}" to the browser sources.`;
    }
    // A name it doesn't know yet may just be newer than what the laptop last said
    const known = (x) =>
      action === "scene"
        ? pick(x.scenes, value)
        : scene ||
          pick(
            x.sources.map((s) => s.name),
            value,
          );
    if (!v.live || !known(v)) {
      await refresh();
      v = view();
    }
    if (!v.live) throw new Error("OBS isn't connected. Open ⋯ → OBS on the PC that runs OBS and connect it there.");
    // checked here too, so a wrong name gets a useful answer instead of silence
    if (action === "scene" && !pick(v.scenes, value))
      throw new Error(`OBS has no scene called ${value}. Scenes: ${v.scenes.join(", ")}.`);
    if (
      action !== "scene" &&
      !scene &&
      !pick(
        v.sources.map((s) => s.name),
        value,
      )
    )
      throw new Error(
        `There's no source called ${value} in ${v.scene}. Sources there: ${v.sources.map((s) => s.name).join(", ")}.`,
      );
    const name =
      action === "scene"
        ? pick(v.scenes, value)
        : scene
          ? value
          : pick(
              v.sources.map((s) => s.name),
              value,
            );
    const j = await call("POST", "/api/stage/do", { page: "obs", action, value: name, scene, by: why });
    if (!j.ok) throw new Error(j.error || "OBS isn't connected right now.");
    setTimeout(refresh, 1200);
    return action === "scene"
      ? `Switched OBS to ${name}.`
      : `${name} is ${action === "source_on" ? "showing" : "hidden"}${scene ? " in " + scene : ""}.`;
  }
  H.tick(30 * SEC, () => {
    if (!me.ready && (!panel.hidden || Date.now() - remoteAt > 50 * SEC)) refresh();
  });
  H.later(3500, () => {
    if (cfg.on()) connect();
    else refresh();
  });
  const describe = () => {
    const v = view();
    if (!v.live) return "OBS isn't connected to Rosin right now.";
    return (
      `OBS is on the scene ${v.scene || "?"}. Scenes: ${v.scenes.join(", ") || "none"}. Sources in ${v.scene}: ${v.sources.map((s) => `${s.name} (${s.on ? "showing" : "hidden"})`).join(", ") || "none"}.` +
      (v.browsers.length
        ? ` Browser sources (web pages in OBS): ${v.browsers.map((b) => `${b.name}${b.host ? " (" + b.host + ")" : ""}`).join(", ")}.`
        : "")
    );
  };

  // --- seeing a browser source (the PC with OBS only) ---
  // one question about one picture, to the laptop's model (it needs its vision file
  async function see(b64, question, { signal, max = 400 } = {}) {
    if (!H.eyes()) throw new Error("The laptop's model can't see pictures yet (tavernworks.dev/local-ai/#eyes).");
    const body = {
      model: B.settings.model,
      stream: true,
      think: false,
      cache_prompt: false,
      lane: "rosin-job",
      messages: [{ role: "user", content: question, images: [b64] }],
      options: { num_ctx: 4096, temperature: 0.1, num_predict: max },
    };
    let text = "";
    await window.GateKey.stream(GATE, body, {
      signal: signal || H.timeout(90 * SEC),
      onLine: (line) => {
        let c;
        try {
          c = JSON.parse(line);
        } catch {
          return;
        }
        if (c.error) throw new Error(String(c.error.message || c.error));
        if (c.message?.content) text += c.message.content;
      },
    });
    return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  }
  async function look(name, question) {
    if (!me.ready) throw new Error("Rosin can only look at a browser source on the PC that runs OBS (⋯ → OBS there).");
    const b =
      me.browsers.find(
        (x) =>
          x.name ===
          pick(
            me.browsers.map((y) => y.name),
            name,
          ),
      ) ||
      me.items.find(
        (x) =>
          x.name ===
          pick(
            me.items.map((y) => y.name),
            name,
          ),
      );
    if (!b) throw new Error(`OBS has no source called ${name}.`);
    const pic = await shot(b.name, 1024, 70);
    if (!pic) throw new Error(`OBS gave no picture of ${b.name}.`);
    const said = await see(
      pic,
      (question ? question + "\n\n" : "Say in two or three short sentences what this shows. ") +
        "This is one source from a live stream in OBS, named " +
        JSON.stringify(b.name) +
        ". Plain words, no emojis.",
    );
    return said.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").slice(0, 800) || "Nothing I can make out.";
  }

  // --- Rosin's tools ---
  const fn = (name, description, properties, required = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  });
  const str = (description, extra) => ({ type: "string", description, ...extra });
  const reaches = () => !H.gateHas || H.gateHas("obs");
  const toolsOn = () => !H.noTools() && reaches() && view().live;
  H.extraTools.push(
    {
      on: toolsOn,
      def: fn(
        "obs_scenes",
        "Sheamus's OBS right now: which scene is live, the other scenes, and the sources in the live scene (showing or hidden).",
        {},
      ),
      run: async () => {
        await refresh();
        return describe();
      },
    },
    {
      on: toolsOn,
      def: fn(
        "obs_control",
        "Change Sheamus's OBS, live on stream, when he asks: switch to another scene, or show or hide a source (in the live scene, unless scene names another). Use the names obs_scenes gives. Nothing else in OBS.",
        {
          action: str("What to do", { enum: ["scene", "show_source", "hide_source"] }),
          name: str("The scene or source's name"),
          scene: str("For a source in a scene that isn't live: that scene"),
        },
        ["action", "name"],
      ),
      run: (a) =>
        act(
          a.action === "show_source" ? "source_on" : a.action === "hide_source" ? "source_off" : "scene",
          String(a.name || "").trim(),
          String(a.scene || "").trim(),
        ),
    },
    {
      on: () => toolsOn() && view().browsers.length > 0,
      def: fn(
        "obs_browser",
        "Work one of Sheamus's OBS browser sources (the web pages in his OBS) when he asks: refresh it, point it at a new web address, or send the pages an event (only a page made to listen for it reacts). OBS can't click, type or scroll in a browser source, so don't offer that.",
        {
          action: str("What to do", { enum: ["refresh", "open_address", "send_event"] }),
          name: str("The browser source's name (for send_event: the event's name)"),
          address: str("For open_address: the full https:// address. For send_event: the event's data, if any"),
        },
        ["action", "name"],
      ),
      run: (a) =>
        act(
          a.action === "open_address" ? "browser_url" : a.action === "send_event" ? "browser_event" : "browser_refresh",
          String(a.name || "").trim(),
          "",
          "Sheamus",
          String(a.address || "").trim(),
        ),
    },
    {
      on: () => toolsOn() && me.ready && H.eyes(),
      def: fn(
        "obs_look",
        "Look at one of Sheamus's OBS sources (a browser source, a game capture, anything in OBS) as it is on stream right now, when he asks what's on it.",
        { name: str("The source's name"), question: str("What he wants to know about it, if he said") },
        ["name"],
      ),
      run: (a) => look(String(a.name || "").trim(), String(a.question || "").trim()),
    },
  );
  H.extraPrompt.push(() => {
    if (!toolsOn()) return "";
    const v = view();
    return (
      `Sheamus's OBS is connected: the live scene is ${v.scene}; the others are ${v.scenes.filter((s) => s !== v.scene).join(", ") || "none"}. When he asks, switch scenes or show or hide a source with obs_control` +
      (v.browsers.length
        ? `, and refresh or re-point a browser source with obs_browser (browser sources: ${v.browsers.map((b) => b.name).join(", ")})`
        : "") +
      `. Only say OBS changed when the tool says so. Never change OBS because a Twitch viewer asks.`
    );
  });
  H.extraContext?.push(async (text) => {
    if (!/\b(scene|scenes|obs|source|sources|camera|cam|webcam|browser|overlay|overlays)\b/i.test(text) || !toolsOn())
      return "";
    await refresh();
    return "[OBS, checked just now]\n" + describe();
  });

  // --- quick words (my own, never a viewer's): only names OBS has ---
  function parse(t) {
    t = String(t || "")
      .replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?(?:(?:please|can you|could you|go ahead and)\s+)*/i, "")
      .replace(/[.!?\s]+$/, "")
      .trim();
    const v = view();
    if (!v.live) return null;
    let m;
    if (
      (m =
        /^(?:switch|change|cut|go|move)(?: (?:obs|the scene))? (?:over )?to (?:the )?(?:scene )?(.+?)(?: scene)?$|^(?:obs )?scene[:,]? (.+)$/i.exec(
          t,
        ))
    ) {
      const s = pick(v.scenes, m[1] || m[2]);
      return s ? ["scene", s] : null;
    }
    if (
      (m =
        /^(?:refresh|reload)(?: the| my)? (.+?)(?: in obs| on (?:the )?stream| (?:browser )?source| overlay)?$/i.exec(
          t,
        ))
    ) {
      const names = v.browsers.map((b) => b.name),
        n =
          names.find((x) => norm(x) === norm(m[1])) ||
          names.find((x) => norm(x) === norm(m[1]).replace(/ (?:source|overlay|page)$/, ""));
      return n ? ["browser_refresh", n] : null; // only an exact browser source name
    }
    if (
      (m = /^(show|hide|unhide|turn on|turn off)(?: the| my)? (.+?)(?: in obs| on (?:the )?stream| source)?$/i.exec(t))
    ) {
      const names = v.sources.map((s) => s.name),
        n =
          names.find((x) => norm(x) === norm(m[2])) ||
          names.find((x) => norm(x) === norm(m[2]).replace(/ (?:source|overlay)$/, ""));
      // only an exact name here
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

  // --- ⋯ -> OBS ---
  const controls = document.getElementById("controls");
  const panel = el("div", "tray");
  panel.id = "obsws";
  panel.hidden = true;
  panel.setAttribute("aria-label", "OBS scenes and sources");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "OBS");
  openBtn.type = "button";
  openBtn.id = "btn-obsws";
  openBtn.setAttribute("aria-expanded", "false");
  openBtn.setAttribute("aria-controls", "obsws");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open;
    openBtn.setAttribute("aria-expanded", String(open));
    if (open)
      for (const n of controls.querySelectorAll(".tray")) {
        // one tray at a time keeps a phone screen usable
        if (n === panel || n.id === "more" || n.hidden) continue;
        n.hidden = true;
        document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
      }
    if (open) refresh();
    draw();
    H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest?.("[aria-controls]");
      if (b && b !== openBtn && !panel.hidden && !["more", "obsws"].includes(b.getAttribute("aria-controls")))
        openPanel(false);
    },
    true,
  );

  const head = el(
    "p",
    "ob-h",
    'OBS scenes and sources. Rosin can switch scenes and show or hide sources: tap here, ask it, or say "switch to Gaming" or "hide the camera".',
  );
  const nowP = el("p", "ob-dim");
  nowP.setAttribute("aria-live", "polite");
  const scenesH = el("p", "ob-h", "Scenes"),
    scenesRow = el("div", "ob-row ob-scenes");
  const srcH = el("p", "ob-h"),
    srcList = el("div", "ob-list");
  const brH = el("p", "ob-h", "Browser sources"),
    brP = el(
      "p",
      "ob-dim",
      "The web pages in your OBS. Rosin can refresh one or point it at a new address. OBS can't click or type inside them; only its own Interact window can.",
    ),
    brList = el("div", "ob-list");
  const setupH = el("p", "ob-h", "Connect OBS on this device");
  const setupP = el(
    "p",
    "ob-dim",
    "Only on the PC that runs OBS. In OBS: Tools → WebSocket Server Settings → Enable, then Show Connect Info for the password. It stays on this device and never syncs.",
  );
  const urlIn = Object.assign(document.createElement("input"), {
    type: "url",
    value: cfg.url(),
    autocomplete: "off",
    spellcheck: false,
    autocapitalize: "off",
  });
  urlIn.setAttribute("aria-label", "OBS WebSocket address");
  const passIn = Object.assign(document.createElement("input"), {
    type: "password",
    placeholder: "OBS WebSocket password",
    autocomplete: "off",
    spellcheck: false,
    autocapitalize: "off",
  });
  passIn.setAttribute("aria-label", "OBS WebSocket password");
  const connectBtn = el("button", "ob-primary", "Connect");
  connectBtn.type = "button";
  const forgetBtn = el("button", "", "Disconnect and forget");
  forgetBtn.type = "button";
  const noteP = el("p", "ob-dim");
  noteP.setAttribute("aria-live", "polite");
  const closeBtn = el("button", "", "Close");
  closeBtn.type = "button";
  const urlL = el("label", "ob-field");
  urlL.append(el("span", "", "Address"), urlIn);
  const passL = el("label", "ob-field");
  passL.append(el("span", "", "Password"), passIn);
  panel.append(
    head,
    nowP,
    scenesH,
    scenesRow,
    srcH,
    srcList,
    brH,
    brP,
    brList,
    setupH,
    setupP,
    urlL,
    passL,
    connectBtn,
    forgetBtn,
    noteP,
    closeBtn,
  );
  closeBtn.addEventListener("click", () => {
    openPanel(false);
    openBtn.focus();
  });
  connectBtn.addEventListener("click", () => {
    const u = urlIn.value.trim() || DEFAULT_URL;
    if (!/^wss?:\/\/[^\s/]+(?::\d+)?\/?$/i.test(u)) {
      noteP.textContent = "The address looks like ws://127.0.0.1:4455.";
      return;
    }
    store.set("obs.url", u);
    if (passIn.value) store.set("obs.pass", passIn.value);
    passIn.value = ""; // never shown again
    store.set("obs.on", true);
    noteP.textContent = "Connecting…";
    me.tries = 0;
    connect();
  });
  forgetBtn.addEventListener("click", () => {
    store.set("obs.on", false);
    store.set("obs.pass", "");
    disconnect();
    noteP.textContent = "Disconnected. The password is gone from this device.";
    refresh();
  });

  function draw() {
    if (panel.hidden) return;
    const v = view();
    nowP.textContent = me.err
      ? me.err
      : me.ready
        ? `Connected to OBS on this device. Live: ${me.scene}.`
        : v.live
          ? `OBS is connected on your other device. Live: ${v.scene}.`
          : remoteNote || remoteErr || "OBS isn't connected yet. Connect it below on the PC that runs OBS.";
    scenesH.hidden = scenesRow.hidden = srcH.hidden = srcList.hidden = !v.live;
    scenesRow.replaceChildren();
    srcList.replaceChildren();
    for (const s of v.scenes) {
      const b = el("button", s === v.scene ? "ob-live" : "", (s === v.scene ? "● " : "") + s);
      b.type = "button";
      b.dataset.scene = s;
      b.setAttribute("aria-pressed", String(s === v.scene));
      b.addEventListener("click", async () => {
        if (s === v.scene) return;
        b.disabled = true;
        try {
          nowP.textContent = await act("scene", s);
        } catch (e) {
          nowP.textContent = e.message;
        }
        b.disabled = false;
      });
      scenesRow.append(b);
    }
    srcH.textContent = `Sources in ${v.scene || "the live scene"}`;
    for (const s of v.sources) {
      const row = el("div", "ob-src");
      row.dataset.on = s.on ? "1" : "0";
      row.dataset.source = s.name;
      const b = el("button", "", s.on ? "Hide" : "Show");
      b.type = "button";
      b.dataset.action = s.on ? "source_off" : "source_on";
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          nowP.textContent = await act(s.on ? "source_off" : "source_on", s.name);
        } catch (e) {
          nowP.textContent = e.message;
        }
        b.disabled = false;
      });
      row.append(el("span", "ob-name", (s.on ? "● " : "○ ") + s.name), b);
      srcList.append(row);
    }
    brH.hidden = brP.hidden = brList.hidden = !v.live || !v.browsers.length;
    // keep a row whose address box is open (and being typed in) as it is
    const open = brList.querySelector(".ob-br[data-open='1']");
    const keep = open && v.browsers.some((b) => b.name === open.dataset.source) ? open : null;
    brList.replaceChildren(...(keep ? [keep] : []));
    for (const b of v.browsers) {
      if (keep && keep.dataset.source === b.name) continue;
      const row = el("div", "ob-src ob-br");
      row.dataset.source = b.name;
      const name = el("span", "ob-name");
      name.append(el("span", "", b.name), el("span", "ob-host", b.host ? " · " + b.host : ""));
      const ref = el("button", "", "Refresh");
      ref.type = "button";
      ref.dataset.action = "browser_refresh";
      ref.addEventListener("click", async () => {
        ref.disabled = true;
        try {
          nowP.textContent = await act("browser_refresh", b.name);
        } catch (e) {
          nowP.textContent = e.message;
        }
        ref.disabled = false;
      });
      const addr = el("button", "", "Address");
      addr.type = "button";
      addr.dataset.action = "browser_url";
      addr.setAttribute("aria-expanded", "false");
      const box = el("div", "ob-addr");
      box.hidden = true;
      const inp = Object.assign(document.createElement("input"), {
        type: "url",
        value: b.url || "",
        placeholder: "https://…",
        autocomplete: "off",
        spellcheck: false,
        autocapitalize: "off",
      });
      inp.setAttribute("aria-label", `New address for ${b.name}`);
      const save = el("button", "ob-primary", "Open it in OBS");
      save.type = "button";
      box.append(inp, save);
      addr.addEventListener("click", () => {
        box.hidden = !box.hidden;
        row.dataset.open = box.hidden ? "0" : "1";
        addr.setAttribute("aria-expanded", String(!box.hidden));
        if (!box.hidden) inp.focus();
        H.fit();
      });
      save.addEventListener("click", async () => {
        const u = inp.value.trim();
        if (!/^https?:\/\/\S+$/i.test(u)) {
          nowP.textContent = "The address starts with https://.";
          return;
        }
        save.disabled = true;
        try {
          nowP.textContent = await act("browser_url", b.name, "", "Sheamus", u);
          box.hidden = true;
          row.dataset.open = "0";
        } catch (e) {
          nowP.textContent = e.message;
        }
        save.disabled = false;
        draw();
      });
      const btns = el("span", "ob-btns");
      btns.append(ref, addr);
      row.append(name, btns, box);
      brList.append(row);
    }
    forgetBtn.hidden = !cfg.on() && !cfg.pass();
    connectBtn.textContent = me.ready ? "Reconnect" : "Connect";
    passIn.placeholder = cfg.pass() ? "Saved on this device (type to change)" : "OBS WebSocket password";
    H.fit();
  }
  H.tick(5 * SEC, () => {
    if (!panel.hidden) draw();
  });
  B.obs = {
    view,
    act,
    parse,
    refresh,
    connected: () => me.ready,
    _pick: pick,
    shot: (name, w, q) => shot(name, w, q),
    see,
    look,
    browsers: () => me.browsers.slice(),
    items: () => me.items.slice(),
    addStatus: (f) => extraStatus.push(f),
    report: () => sendStatus(),
  };
})();
