// rosin-remote.js - phone works as a remote when rosin's open on windows
// load right after rosin-web.js
(() => {
  const R = window.Rosin;
  if (!R) return;
  const SEC = 1000;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const KEY = "rosin.web.";
  const local = {
    get(k, d) {
      try {
        const v = localStorage.getItem(KEY + k);
        return v === null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        if (v === undefined) localStorage.removeItem(KEY + k);
        else localStorage.setItem(KEY + k, JSON.stringify(v));
      } catch {}
    },
  };
  const LAPTOP = "https://sheamus-tuf-gaming-fx705dt-fx705dt.tail2c8da4.ts.net";
  const GATE = LAPTOP + ":10000";
  const gopts = (o = {}) => (window.GateKey ? window.GateKey.opts(o) : o);
  const timeout = (ms) => {
    if (AbortSignal.timeout) return AbortSignal.timeout(ms);
    const c = new AbortController();
    setTimeout(() => c.abort(), ms);
    return c.signal;
  };
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  // words only: no [face] tags, no markdown, no emoji
  const plain = (t) =>
    String(t || "")
      .replace(/\[[a-z]+\]/gi, " ")
      .replace(/[*_`#]+/g, "")
      .replace(/\p{Extended_Pictographic}|️/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  let hearGen = 0,
    hearSrc = null;
  function hushHere() {
    hearGen++;
    try {
      hearSrc?.stop();
    } catch {}
    hearSrc = null;
  }
  async function sayHere(text) {
    hushHere();
    const gen = hearGen;
    let t = window.RosinSay ? window.RosinSay.apply(text) : text;
    const v = String(local.get("voice", "") || ""),
      voice = /^laptop:[ab][fm]_[a-z]+$/.test(v) ? v.slice(7) : "";
    const lines = (t.match(/[^.!?…]+[.!?…]*\s*/g) || [t]).map((x) => x.trim()).filter(Boolean);
    const clips = lines.map((line) =>
      fetch(
        GATE + "/api/speak",
        gopts({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: line.slice(0, 900), voice, speed: Number(local.get("rate", 1)) || 1 }),
          signal: timeout(30 * SEC),
        }),
      )
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => (b && R.audio ? R.audio().decodeAudioData(b) : null))
        .catch(() => null),
    );
    for (const clip of clips) {
      const buf = await clip;
      if (gen !== hearGen) return;
      if (!buf) continue;
      await new Promise((done) => {
        const src = R.audio().createBufferSource();
        src.buffer = buf;
        src.connect(R.audio().destination);
        hearSrc = src;
        const guard = setTimeout(done, buf.duration * 1000 + 3000);
        src.onended = () => {
          clearTimeout(guard);
          done();
        };
        try {
          src.start();
        } catch {
          clearTimeout(guard);
          done();
        }
      });
      if (gen !== hearGen) return;
    }
  }
  const myId = () => {
    let v = local.get("sync.id", "");
    if (!/^[\w-]{8,40}$/.test(v)) {
      v = "d" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      local.set("sync.id", v);
    }
    return v;
  };
  // the phone remembers the last Windows Rosin it saw
  const seen = (desk) =>
    local.set("remote.desk", desk ? { session: desk.session, label: desk.label, seen: Date.now() } : undefined);
  const reloadAs = (mode) => {
    try {
      sessionStorage.setItem("rosin.remote.mode", mode);
    } catch {}
    const u = new URL(location.href);
    u.searchParams.delete("remote");
    location.replace(u.toString());
  };

  if (window.ROSIN_REMOTE) return remoteMode();
  const B = window.RosinBrain,
    H = B && B._hooks;
  if (!H || window.ROSIN_MIRROR) return;
  const q = new URLSearchParams(location.search);
  if (R.OBS || H.device() === "obs" || q.get("sync") === "0") return;
  const kind = H.device();
  if (window.ROSIN_PHONE) return phoneMode();
  if (kind === "windows-app" || (/Windows/.test(navigator.userAgent) && (kind === "desktop" || kind === "handheld")))
    deskMode();
  return;

  // ================================ Windows: the desk ================================
  function deskMode() {
    const phoneName = (l) => (!l || l === "phone" || l === "phone app" ? "your phone" : l);
    const S = B.settings,
      store = H.store;
    const session = "w" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const label = () => (S.deviceName || "").trim() || (kind === "windows-app" ? "Windows app" : "Windows browser");
    const root = document.documentElement;
    let talking = false,
      lastSent = "",
      lastAt = 0,
      queued = null,
      you = false,
      phones = [],
      greeted = false;
    // A phone that starts driving this Rosin gets a word on the Windows screen, once
    function seePhones(list) {
      const was = phones.length;
      phones = Array.isArray(list) ? list : [];
      if (you && phones.length && !was) {
        const n = phoneName(phones[0].label);
        R.status(`${n[0].toUpperCase() + n.slice(1)} is now a remote for this Rosin`);
      }
      drawLine();
    }
    const song = () => ({
      song: root.style.getPropertyValue("--song"),
      on: root.style.getPropertyValue("--song-on"),
      playing: root.classList.contains("song-playing"),
      liked: root.classList.contains("song-liked"),
    });
    function state() {
      const rosin = $("rosin"),
        subs = $("subs");
      let music = null;
      try {
        music = window.RosinMusic?.now?.() || null;
      } catch {}
      let solo = false;
      try {
        solo = !!H.solo.on();
      } catch {}
      const log = (H.history?.() || [])
        .filter((m) => m.role === "user" || m.role === "assistant")
        .slice(-8)
        .map((m) => ({
          r: m.role === "user" ? "u" : "a",
          who: String(m.who || "").slice(0, 30),
          t: plain(m.content).slice(0, 280),
          at: m.at || 0,
        }))
        .filter((m) => m.t);
      return {
        face: R.expression || "neutral",
        mood: Math.round((R.mood || 0) * 100) / 100,
        thinking: !!rosin?.classList.contains("thinking"),
        loading: !!rosin?.classList.contains("loading"),
        talking,
        subs: plain(subs?.textContent || "").slice(0, 400),
        heard: !!subs?.classList.contains("listening"),
        status: String($("status")?.textContent || "")
          .trim()
          .slice(0, 200),
        err: !!$("status")?.classList.contains("err"),
        busy: $("send")?.dataset.stop === "true",
        listening: !!$("mic")?.classList.contains("live"),
        song: song(),
        music,
        clip: !!B.clips,
        log,
        set: {
          twitchOn: !!S.twitchOn,
          channel: S.channel || "",
          chatter: !!S.chatter,
          hostMain: !!store.get("host.main", false),
          soloNow: !!store.get("solo.now", false),
          solo,
          voiceOn: !!S.voiceOn && !R.MUTE,
        },
      };
    }
    async function post(bye) {
      const st = bye ? {} : state(),
        s = JSON.stringify(st);
      lastSent = s;
      lastAt = Date.now();
      try {
        const r = await fetch(
          GATE + "/api/remote/desk",
          gopts({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            keepalive: !!bye,
            body: JSON.stringify({ session, label: label(), kind, state: st, bye: !!bye, hello: !greeted }),
            signal: bye ? undefined : timeout(10 * SEC),
          }),
        );
        if (r.status === 404) return 404; // an older gate: no remotes yet
        const j = await r.json().catch(() => ({}));
        greeted = true;
        you = !!j.you;
        seePhones(j.phones);
      } catch {}
      return 0;
    }
    // send what changed, at most a few times a second, and say "still here" every 10 seconds
    function soon() {
      if (queued) return;
      const wait = Math.max(0, 300 - (Date.now() - lastAt));
      queued = setTimeout(() => {
        queued = null;
        if (JSON.stringify(state()) !== lastSent) post();
      }, wait);
    }
    for (const m of ["setExpression", "talking", "setMood", "thinking", "loading", "subs", "status", "micLive"]) {
      const f = R[m];
      if (typeof f !== "function") continue;
      R[m] = function (...a) {
        if (m === "talking") talking = !!a[0];
        const r = f.apply(this, a);
        soon();
        return r;
      };
    }
    const mo = new MutationObserver(soon);
    for (const id of ["subs", "status", "rosin", "send", "mic"]) {
      const n = $(id);
      if (n)
        mo.observe(n, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: id === "subs" || id === "status",
        });
    }
    window.addEventListener("rosin-music", soon);
    window.addEventListener("rosin-synced", soon);
    let old = false;
    H.tick(1 * SEC, () => {
      if (old) return;
      if (Date.now() - lastAt > 10 * SEC)
        post().then((x) => {
          if (x === 404) old = true;
        });
      else soon();
    });
    H.tick(5 * 60 * SEC, () => {
      old = false;
    }); // the gate may have been updated meanwhile
    addEventListener("pagehide", () => {
      if (you) post(true);
    });

    // the phone's commands: a long wait on the laptop that answers the moment one comes
    let since = 0;
    const run = (c) => {
      const from = phoneName(c.label);
      try {
        if (c.cmd === "say") {
          B.say(String(c.text || ""));
        } else if (c.cmd === "stop") {
          B.stop?.();
          H.hush?.();
          R.status(`Stopped from ${from}`);
        } else if (c.cmd === "chatter") {
          B.chatterNow?.();
        } else if (c.cmd === "music") {
          window.RosinMusic?.cmd?.(String(c.value || "toggle"));
        } else if (c.cmd === "clip") {
          if (B.clips?.clipThat) B.clips.clipThat();
          else R.status("Clipping isn't set up on this Rosin.");
        } else if (c.cmd === "face") {
          R.setExpression(String(c.value || "happy"), 4000);
        } else if (c.cmd === "blink") {
          R.blink?.();
        }
      } catch (e) {
        console.warn("remote", c.cmd, e);
      }
      setTimeout(soon, 50);
    };
    (async () => {
      await sleep(1500);
      for (;;) {
        if (old || !you) {
          await sleep(5 * SEC);
          if (!old && !you) await post();
          continue;
        }
        try {
          const r = await fetch(
            GATE + "/api/remote/pull",
            gopts({
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ session, since, wait: 25 }),
              signal: timeout(40 * SEC),
            }),
          );
          if (r.status === 404) {
            old = true;
            continue;
          }
          if (!r.ok) throw new Error("gate " + r.status);
          const j = await r.json();
          you = !!j.you;
          if (you) seePhones(j.phones);
          if (!since && !j.cmds?.length) since = j.last || 0;
          for (const c of j.cmds || []) {
            if (c.id > since) {
              since = c.id;
              run(c);
            }
          }
        } catch {
          await sleep(4 * SEC);
        }
      }
    })();

    // bottom of ⋯: whether a phone is driving this Rosin
    const line = el("p", "ver remote-ver");
    line.id = "remotever";
    ($("syncver") || $("ver"))?.after(line);
    setTimeout(() => ($("syncver") || $("ver"))?.after(line), 1500);
    function drawLine() {
      const names = phones.map((p) => phoneName(p.label));
      line.textContent = !you
        ? ""
        : names.length
          ? `Remote: ${names.join(", ")} can drive this Rosin`
          : "Your phone becomes a remote for this Rosin when you open it there";
      line.hidden = !line.textContent;
    }
    drawLine();
    B.remote = { session, state, phones: () => phones.slice(), you: () => you };
    post();
  }

  // ================================ the phone
  function phoneMode() {
    let desk = null;
    const mode = (() => {
      try {
        return sessionStorage.getItem("rosin.remote.mode");
      } catch {
        return null;
      }
    })();
    try {
      sessionStorage.removeItem("rosin.remote.mode");
    } catch {}
    const forcedAlone = q.get("remote") === "0";
    // ⋯ -> "Be the Windows remote": back to being the remote, when a Windows Rosin is open
    const btn = el("button", "", "Be the Windows remote");
    btn.type = "button";
    btn.id = "btn-remote";
    btn.hidden = true;
    btn.title = "Rosin is open on Windows: drive that one from this phone";
    btn.addEventListener("click", () => {
      local.set("remote.alone", undefined);
      if (desk) seen(desk);
      reloadAs("remote");
    });
    H.quick.append(btn);
    setTimeout(() => {
      try {
        B.menu?.file?.(btn, "top");
      } catch {}
    }, 0);
    const idle = () =>
      !H.busy() &&
      !H.onCall() &&
      Date.now() - H.lastTurnAt() > 15 * SEC &&
      !(document.activeElement?.matches?.("input, textarea") && document.activeElement.value);
    function check() {
      const alone = local.get("remote.alone", null);
      btn.hidden = !desk;
      // "alone": this load couldn't reach the laptop or has no key, so it stays put
      if (!desk || forcedAlone || mode === "alone" || desk.session === alone) return;
      if (!idle()) return;
      R.status(
        `Rosin is open on ${desk.label === "Windows app" ? "Windows" : desk.label}. This phone is now its remote.`,
      );
      setTimeout(() => reloadAs("remote"), 1200);
      desk = null;
    }
    window.addEventListener("rosin-sync-state", (e) => {
      const d = e.detail?.remote?.desk || null;
      desk = d;
      if (d) seen(d);
      check();
    });
    H.tick(5 * SEC, check);
  }

  // ================================ the phone as the remote ================================
  function remoteMode() {
    const root = document.documentElement,
      body = document.body;
    body.classList.add("remote");
    document.getElementById("wake")?.remove();
    const id = myId();
    const myLabel = () =>
      String(local.get("deviceName", "") || "").trim() ||
      (/[?&]app=android/.test(location.search) ? "phone app" : "phone");
    let desk = null,
      rev = 0,
      hear = !!local.get("remote.hear", false),
      lastFace = "",
      lastSaid = local.get("remote.heardAt", 0) || 0;
    let started = Date.now(),
      everSaw = false,
      leaving = false;

    // --- the thin "brain": rosin.js's Send and Talk, Escape, and the Android app's floating Rosin call these ---
    const ear = { on: false, rec: null, media: null };
    window.RosinBrain = {
      remote: true,
      settings: {
        get voiceOn() {
          return hear;
        },
        chatter: false,
        twitchOn: false,
      },
      say: (t) => send("say", { text: String(t || "").trim() }),
      ask: (t) => send("say", { text: String(t || "").trim() }),
      stop: () => {
        stopEar(true);
        send("stop");
      },
      chatterNow: () => send("chatter"),
      micStart,
      micStop,
      setDevice: () => "android-app",
      get device() {
        return /[?&]app=android/.test(location.search) ? "android-app" : "phone";
      },
    };
    // the floating Rosin's music buttons (Android app)
    window.RosinMusic = {
      now: () => desk?.state?.music || null,
      cmd: (c) => {
        if (["toggle", "next", "prev", "like"].includes(c)) send("music", { value: c });
      },
    };

    async function send(cmd, extra = {}) {
      if (cmd === "say" && !extra.text) return false;
      if (!desk) {
        R.status("Rosin isn't open on Windows right now.", true);
        return false;
      }
      try {
        const r = await fetch(
          GATE + "/api/remote/do",
          gopts({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cmd, from: id, label: myLabel(), ...extra }),
            signal: timeout(10 * SEC),
          }),
        );
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          R.status(j.error || "The Windows Rosin didn't get that.", true);
          return false;
        }
        if (cmd === "say") {
          R.thinking(true);
          R.status(`Sent to ${deskName()}…`);
        }
        return true;
      } catch {
        R.status("Couldn't reach the laptop to pass that on.", true);
        return false;
      }
    }
    const deskName = () =>
      !desk
        ? "Windows"
        : desk.label === "Windows app" || desk.label === "Windows browser"
          ? "Rosin on Windows"
          : desk.label;

    // --- talking: the phone writes down what I say, then sends the words ---
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    function micStart() {
      if (ear.on) {
        finishEar();
        return;
      }
      ear.on = true;
      ear.pressedAt = Date.now();
      R.micLive(true);
      if (SR) {
        const rec = new SR();
        ear.rec = rec;
        let heard = "";
        rec.lang = navigator.language || "en-US";
        rec.interimResults = true;
        rec.continuous = false;
        rec.onresult = (e) => {
          let t = "";
          for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
          heard = t;
          showHeard(t, true);
        };
        rec.onerror = (e) => {
          if (e.error && e.error !== "aborted" && e.error !== "no-speech")
            R.status("The phone couldn't hear that. Try again, or type.", true);
        };
        rec.onend = () => {
          ear.rec = null;
          doneEar(heard);
        };
        try {
          rec.start();
          R.status("Listening… it goes to " + deskName() + " when you stop");
        } catch {
          ear.on = false;
          R.micLive(false);
          R.status("The phone's speech to text didn't start. Type instead.", true);
        }
      } else recordForLaptop();
    }
    function micStop() {
      if (ear.on && Date.now() - ear.pressedAt > 700) finishEar();
    } // a hold: done when you let go
    function finishEar() {
      if (ear.rec) {
        try {
          ear.rec.stop();
        } catch {
          doneEar("");
        }
      } else if (ear.media && ear.media.state !== "inactive") ear.media.stop();
    }
    function stopEar(drop) {
      if (!ear.on) return;
      ear.drop = !!drop;
      try {
        ear.rec?.abort();
      } catch {}
      if (ear.media && ear.media.state !== "inactive") ear.media.stop();
    }
    function showHeard(t, listening) {
      body.classList.add("subs");
      R.subs(t);
      $("subs")?.classList.toggle("listening", !!listening);
    }
    function doneEar(text) {
      ear.on = false;
      R.micLive(false);
      $("subs")?.classList.remove("listening");
      const drop = ear.drop;
      ear.drop = false;
      text = String(text || "").trim();
      if (drop) return;
      if (!text) {
        R.status("Didn't hear anything. Tap Talk and speak a little closer.");
        return;
      }
      showHeard(text, false);
      send("say", { text });
    }
    async function recordForLaptop() {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== "function") {
        ear.on = false;
        R.micLive(false);
        R.status("This browser can't record. Type instead.", true);
        return;
      }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
      } catch {
        ear.on = false;
        R.micLive(false);
        R.status("Allow the microphone for this page, or type instead.", true);
        return;
      }
      const type =
        ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) =>
          MediaRecorder.isTypeSupported?.(t),
        ) || "";
      const media = new MediaRecorder(stream, type ? { mimeType: type } : {}),
        parts = [];
      ear.media = media;
      let ctx = null,
        meter = null,
        spoke = false,
        lastLoud = Date.now(),
        floor = 0;
      const t0 = Date.now();
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);
        meter = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let s = 0;
          for (const v of buf) s += v * v;
          const rms = Math.sqrt(s / buf.length),
            now = Date.now();
          if (now - t0 < 400) {
            floor = Math.max(floor, rms);
            return;
          }
          if (rms > Math.max(0.015, Math.min(0.06, floor * 2.2))) {
            spoke = true;
            lastLoud = now;
          }
          if ((spoke && now - lastLoud > 1600) || now - t0 > 45000) finishEar();
        }, 100);
      } catch {}
      media.ondataavailable = (e) => {
        if (e.data?.size) parts.push(e.data);
      };
      media.onstop = async () => {
        clearInterval(meter);
        stream.getTracks().forEach((t) => t.stop());
        ctx?.close().catch(() => {});
        ear.media = null;
        if (ear.drop) return doneEar("");
        if (!spoke && ctx) return doneEar("");
        const blob = new Blob(parts, { type: media.mimeType || type || "audio/webm" });
        R.status("Writing down what you said…");
        showHeard("…", true);
        try {
          const r = await fetch(
            GATE + "/api/transcribe",
            gopts({ method: "POST", headers: { "Content-Type": blob.type }, body: blob, signal: timeout(60 * SEC) }),
          );
          const j = await r.json().catch(() => ({}));
          if (!r.ok) {
            doneEar("");
            R.status(j.error || "The laptop couldn't write down what you said.", true);
            return;
          }
          doneEar(j.text || "");
        } catch {
          doneEar("");
          R.status("Couldn't reach the laptop to write down what you said.", true);
        }
      };
      media.start(250);
      R.status("Listening… tap Talk again when you're done, or just stop talking");
    }

    // --- the screen: a bar at the top, the remote's buttons, and its tray ---
    const bar = el("div");
    bar.id = "remote-bar";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Phone remote");
    const dot = el("span", "rb-dot");
    dot.setAttribute("aria-hidden", "true");
    const title = el("span", "rb-title", "Remote for Rosin on Windows");
    const aloneTop = el("button", "rb-alone", "Use on this phone");
    aloneTop.type = "button";
    aloneTop.title = "Run Rosin on this phone by itself instead";
    aloneTop.setAttribute("aria-label", aloneTop.title);
    bar.append(dot, title, aloneTop);
    document.body.append(bar);

    const row = document.querySelector("#controls .row");
    const mkBtn = (text, id, label) => {
      const b = el("button", "", text);
      b.type = "button";
      b.id = id;
      if (label) {
        b.title = label;
        b.setAttribute("aria-label", label);
      }
      return b;
    };
    const stopBtn = mkBtn("Stop", "rb-stop", "Stop Rosin talking on Windows");
    const upBtn = mkBtn("Speak up", "rb-up", "Have Rosin say something on its own");
    const moreBtn = mkBtn("Remote", "rb-more", "Music, clips, switches and recent lines");
    moreBtn.setAttribute("aria-expanded", "false");
    moreBtn.setAttribute("aria-controls", "remote-tray");
    row?.append(stopBtn, upBtn, moreBtn);

    const tray = el("div", "tray");
    tray.id = "remote-tray";
    tray.hidden = true;
    tray.setAttribute("aria-label", "Remote");
    $("controls").insertBefore(tray, $("say"));
    const recentH = el("p", "rt-h", "Recent"),
      recentUl = el("ul", "rt-log");
    recentUl.setAttribute("aria-live", "polite");
    const musicH = el("p", "rt-h", "Music"),
      musicNow = el("p", "rt-dim");
    const musicRow = el("div", "rt-row");
    const mPrev = mkBtn("Back", "rt-prev", "Previous song"),
      mPlay = mkBtn("Play", "rt-play", "Play or pause"),
      mNext = mkBtn("Skip", "rt-next", "Next song"),
      mLike = mkBtn("Like", "rt-like", "Like this song");
    musicRow.append(mPrev, mPlay, mNext, mLike);
    const clipBtn = mkBtn("Clip that", "rt-clip", "Clip the last moments");
    const swH = el("p", "rt-h", "On Windows");
    const sw = {};
    const SWITCHES = [
      ["twitchOn", "Answer Twitch chat", "twitchOn"],
      ["chatter", "Talk on its own", "chatter"],
      ["hostMain", "Rosin is the main host", "host.main"],
      ["soloNow", "Host alone now (I'm away)", "solo.now"],
    ];
    const swBox = el("div", "rt-switches");
    for (const [k, text, key] of SWITCHES) {
      const w = el("label", "chk"),
        i = document.createElement("input");
      i.type = "checkbox";
      w.append(i, " " + text);
      i.addEventListener("change", () => setOnDesk(key, i.checked, k, i));
      sw[k] = { w, i };
      swBox.append(w);
    }
    const phoneH = el("p", "rt-h", "This phone");
    const hearW = el("label", "chk"),
      hearI = document.createElement("input");
    hearI.type = "checkbox";
    hearI.checked = hear;
    hearW.append(hearI, " Hear replies on this phone too");
    hearI.addEventListener("change", () => {
      hear = hearI.checked;
      local.set("remote.hear", hear);
      if (hear) R.audio?.();
      else hushHere();
    });
    const aloneBtn = mkBtn(
      "Use Rosin on this phone",
      "rt-alone",
      "Run Rosin on this phone by itself, until Rosin on Windows is started again",
    );
    const aloneNote = el(
      "p",
      "rt-dim",
      "Rosin then runs on this phone by itself, until Rosin on Windows is started again. You can switch back under ⋯.",
    );
    const note = el("p", "rt-dim");
    note.setAttribute("aria-live", "polite");
    const closeBtn = mkBtn("Close", "rt-close");
    tray.append(
      recentH,
      recentUl,
      musicH,
      musicNow,
      musicRow,
      clipBtn,
      swH,
      swBox,
      phoneH,
      hearW,
      aloneBtn,
      aloneNote,
      note,
      closeBtn,
    );

    const openTray = (open) => {
      tray.hidden = !open;
      moreBtn.setAttribute("aria-expanded", String(open));
      if (open) draw();
      R.fit?.();
      fitTray();
    };
    moreBtn.addEventListener("click", () => openTray(tray.hidden));
    closeBtn.addEventListener("click", () => {
      openTray(false);
      moreBtn.focus();
    });
    stopBtn.addEventListener("click", () => window.RosinBrain.stop());
    upBtn.addEventListener("click", () => send("chatter"));
    clipBtn.addEventListener("click", () => send("clip"));
    mPrev.addEventListener("click", () => send("music", { value: "prev" }));
    mPlay.addEventListener("click", () => send("music", { value: "toggle" }));
    mNext.addEventListener("click", () => send("music", { value: "next" }));
    mLike.addEventListener("click", () => send("music", { value: "like" }));
    const goAlone = () => {
      if (desk) local.set("remote.alone", desk.session);
      local.set("remote.desk", undefined);
      hushHere();
      reloadAs("chosen");
    };
    aloneBtn.addEventListener("click", goAlone);
    aloneTop.addEventListener("click", goAlone);
    // the tray scrolls inside itself, so it never pushes the Send box off a short screen
    function fitTray() {
      if (tray.hidden) return;
      const ctl = $("controls"),
        others = ctl.offsetHeight - tray.offsetHeight;
      tray.style.maxHeight = Math.max(140, innerHeight - others - (bar.offsetHeight || 0) - 40) + "px";
    }
    addEventListener("resize", fitTray);

    // A switch on the Windows Rosin
    async function setOnDesk(key, on, k, input) {
      input.disabled = true;
      try {
        const r = await fetch(
          GATE + "/api/sync",
          gopts({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ set: { [key]: on }, from: id }),
            signal: timeout(10 * SEC),
          }),
        );
        if (!r.ok) throw new Error();
        note.textContent = "";
        if (desk?.state?.set) desk.state.set[k] = on;
      } catch {
        input.checked = !on;
        note.textContent = "Couldn't change that on Windows just now.";
      }
      input.disabled = false;
    }

    // --- what the Windows Rosin is doing, shown here ---
    const lit = (s) => {
      if (!s) return;
      if (s.song) root.style.setProperty("--song", s.song);
      else root.style.removeProperty("--song");
      root.style.setProperty("--song-on", s.on || "0");
      root.classList.toggle("song-playing", !!s.playing);
      root.classList.toggle("song-liked", !!s.liked);
    };
    let talkTimer = null;
    function apply(st) {
      if (!st) return;
      if (st.face && st.face !== lastFace) {
        lastFace = st.face;
        R.setExpression(st.face, 0);
      }
      if (typeof st.mood === "number") R.setMood?.(st.mood, true);
      if (!ear.on) {
        R.thinking(!!st.thinking);
        R.loading?.(!!st.loading);
        if (st.subs || st.talking) {
          body.classList.add("subs");
          R.subs(st.subs || "");
          $("subs")?.classList.toggle("listening", !!st.heard);
        } else R.subs("");
        R.status(st.status ? st.status : `Connected to ${deskName()}`, !!st.err);
      }
      R.talking(!!st.talking);
      // the mouth moves while the Windows Rosin talks
      clearInterval(talkTimer);
      if (st.talking) talkTimer = setInterval(() => R.pulse(0.35 + Math.random() * 0.65), 90);
      lit(st.song);
      const lastA = [...(st.log || [])].reverse().find((m) => m.r === "a");
      if (lastA && lastA.at > lastSaid) {
        const first = !lastSaid;
        lastSaid = lastA.at;
        local.set("remote.heardAt", lastSaid);
        if (hear && !first) sayHere(plain(lastA.t));
      }
      draw();
    }
    function draw() {
      const st = desk?.state || {};
      title.textContent = desk ? `Remote for ${deskName()}` : "Remote for Rosin on Windows";
      dot.dataset.on = desk ? "1" : "0";
      stopBtn.disabled = !desk;
      upBtn.disabled = !desk;
      if (tray.hidden) return;
      const log = (st.log || []).slice(-5);
      recentUl.replaceChildren(
        ...(log.length
          ? log.map((m) => {
              const li = el("li", m.r === "a" ? "rt-a" : "rt-u");
              li.append(el("b", "", (m.r === "a" ? "Rosin" : m.who || "You") + ": "), m.t);
              return li;
            })
          : [el("li", "rt-dim", "Nothing said yet.")]),
      );
      const mu = st.music;
      musicH.hidden = musicNow.hidden = musicRow.hidden = !mu;
      if (mu) {
        musicNow.textContent = `${mu.playing ? "Playing" : "Paused"}: ${mu.title}${mu.by ? " by " + mu.by : ""}${mu.liked ? " (liked)" : ""}`;
        mPlay.textContent = mu.playing ? "Pause" : "Play";
        mLike.hidden = !mu.canLike;
        mLike.textContent = mu.liked ? "Unlike" : "Like";
      }
      clipBtn.hidden = !st.clip;
      for (const [k] of SWITCHES) {
        const s = sw[k];
        if (document.activeElement !== s.i && !s.i.disabled) s.i.checked = !!st.set?.[k];
      }
      sw.twitchOn.w.hidden = !st.set?.channel && !st.set?.twitchOn;
      fitTray();
    }

    // --- keep up with the Windows Rosin (a long wait on the laptop that answers the moment anything changes) ---
    (async () => {
      let fails = 0;
      for (;;) {
        try {
          const r = await fetch(
            `${GATE}/api/remote?since=${rev}&wait=${rev ? 25 : 0}&id=${encodeURIComponent(id)}&label=${encodeURIComponent(myLabel())}`,
            gopts({ cache: "no-store", signal: timeout(40 * SEC) }),
          );
          // No key on this phone, or an older gate that has no remotes yet: run Rosin here instead
          if (r.status === 401 || r.status === 404) {
            leave(r.status === 401 ? "This phone needs the laptop key. Running Rosin here." : "", 0, "alone");
            return;
          }
          if (!r.ok) throw new Error("gate " + r.status);
          const j = await r.json();
          fails = 0;
          rev = j.rev || 0;
          const d = j.desk;
          if (!d) {
            desk = null;
            draw();
            leave(everSaw ? "Rosin closed on Windows. Running Rosin on this phone." : "", everSaw ? 2500 : 0);
            return;
          }
          if (desk && d.session !== desk.session && local.get("remote.alone", null) === d.session) {
            leave("", 0);
            return;
          }
          everSaw = true;
          desk = d;
          seen(d);
          apply(d.state);
        } catch {
          fails++;
          if (!everSaw && Date.now() - started > 10 * SEC) {
            leave("", 0, "alone");
            return;
          } // can't tell at all: run Rosin here
          R.status("Can't reach the laptop right now. Trying again…", true);
          await sleep(Math.min(20, 2 + fails * 2) * SEC);
        }
      }
    })();
    function leave(why, ms, as = "alone-auto") {
      if (leaving) return;
      leaving = true;
      local.set("remote.desk", undefined);
      clearInterval(talkTimer);
      if (why) R.status(why);
      setTimeout(() => {
        // don't throw away something half typed: wait until the box is empty or I've sent it
        const box = $("say-text");
        const go = () => {
          if (box && box.value.trim()) return setTimeout(go, 2000);
          reloadAs(as);
        };
        go();
      }, ms);
    }
    // hide what only the phone's own Rosin uses
    for (const id of ["btn-faces", "btn-blink", "btn-more"]) {
      const b = $(id);
      if (b) b.hidden = true;
    }
    const box = $("say-text");
    if (box) box.placeholder = "Say something to Rosin on Windows";
    R.status("Looking for Rosin on Windows…");
    draw();
  }
})();
