// rosin-watch.js - watches a shared window and plays the sudoku in chat
// load after rosin-watch-read.js, before rosin-sync.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin,
    RD = window.RosinSudokuReader;
  if (!H || !R || !RD || window.ROSIN_MIRROR) return;
  const OBSVIEW = !!R.OBS || H.device() === "obs";
  if (OBSVIEW) return;
  const store = H.store,
    SEC = 1000,
    MIN = 60 * SEC,
    GATE = H.GATE;
  const PACES = [20, 40, 60, 120];
  const S = {
    play: store.get("watch.play", false),
    pace: PACES.includes(store.get("watch.pace", 40)) ? store.get("watch.pace", 40) : 40, // seconds between Rosin's moves, roughly
    fmt: String(store.get("watch.fmt", "{cell} {n}") || "{cell} {n}").slice(0, 40), // how a move is typed in chat
    look: store.get("watch.look", true),
  };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const canShare = !!navigator.mediaDevices?.getDisplayMedia;

  // --- the shared window ---
  const W = {
    stream: null,
    video: null,
    grab: null,
    rect: null,
    manual: false,
    prev: null,
    board: null,
    unsure: [],
    readAt: 0,
    found: 0,
    fails: 0,
    lastFind: 0,
    err: "",
    frame: null,
    frameAt: 0,
  };
  const P = { posted: new Map(), log: [], lastAt: 0, nextGap: 0, puzzle: "", err: "", playedThis: 0 }; // posted: cell -> { n, at }
  let opening = 0,
    openTimer = null;
  // auto: the Windows app shares a game's own window without its picker
  async function share(opts) {
    const auto = !!opts?.auto;
    if (auto && (W.stream || opening)) return false;
    W.err = "";
    if (!canShare) {
      W.err = "This device can't share a window with Rosin.";
      draw();
      return;
    }
    if (opening) return;
    // the window list can take a moment, and it may open behind Rosin's window
    opening = Date.now();
    draw();
    clearTimeout(openTimer);
    openTimer = setTimeout(() => {
      if (opening) draw();
    }, 12 * SEC);
    try {
      const st = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 2, max: 5 }, width: { max: 2560 }, height: { max: 1440 } },
        audio: false,
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        preferCurrentTab: false,
      });
      stopShare(true);
      W.stream = st;
      const track = st.getVideoTracks()[0];
      track.addEventListener("ended", () => {
        if (W.stream === st) stopShare();
      });
      const v = el("video");
      v.muted = true;
      v.playsInline = true;
      v.srcObject = st;
      v.play().catch(() => {});
      W.video = v;
      W.grab = typeof ImageCapture === "function" ? new ImageCapture(track) : null; // keeps reading while this tab is in the background
      W.rect = null;
      W.manual = false;
      W.prev = null;
      W.board = null;
      W.found = 0;
      W.fails = 0;
      W.fast = false;
      W.label = track.label || "the shared window";
      W.auto = auto;
    } catch (e) {
      if (auto) {
        opening = 0;
        clearTimeout(openTimer);
        draw();
        return false;
      }
      const app = /RosinApp\/Windows/.test(navigator.userAgent);
      W.err =
        e.name === "NotAllowedError"
          ? app
            ? "Sharing was cancelled."
            : "Sharing was cancelled, or the browser blocked it."
          : app && (e.name === "AbortError" || e.name === "NotReadableError")
            ? "Nothing was shared. Pick a window in the list to share it."
            : app && e.name === "NotSupportedError"
              ? "This version of the Windows app can't share a window yet. Update the app, or use Chrome or Edge on this PC."
              : "The window couldn't be shared: " + (e.message || e.name);
    } finally {
      opening = 0;
      clearTimeout(openTimer);
    }
    draw();
    H.fit();
    return !!W.stream;
  }
  function stopShare(quiet) {
    const st = W.stream;
    W.stream = null;
    W.auto = false;
    W.video = null;
    W.grab = null;
    W.prev = null;
    W.board = null;
    W.frame = null;
    if (st) st.getTracks().forEach((t) => t.stop());
    if (!quiet) {
      draw();
      H.fit();
    }
  }

  // one frame of the shared window, at most 1600 px wide (plenty for a board; reading stays quick)
  const cv = document.createElement("canvas"),
    cx = cv.getContext("2d", { willReadFrequently: true });
  async function grabFrame() {
    let src = null,
      w = 0,
      h = 0;
    if (W.grab) {
      try {
        src = await W.grab.grabFrame();
        w = src.width;
        h = src.height;
      } catch {
        src = null;
      }
    }
    if (!src && W.video && W.video.videoWidth) {
      src = W.video;
      w = W.video.videoWidth;
      h = W.video.videoHeight;
    }
    if (!src || !w) return null;
    const k = Math.min(1, 1600 / w);
    cv.width = Math.round(w * k);
    cv.height = Math.round(h * k);
    cx.drawImage(src, 0, 0, cv.width, cv.height);
    if (src.close) src.close();
    W.frameAt = Date.now();
    return cx.getImageData(0, 0, cv.width, cv.height);
  }

  // --- the sudoku in OBS (stage.js on the sudoku page tells the laptop the board) ---
  const O = { board: null, sig: "", round: 0, paused: false, live: false, old: false, seenAt: 0 };
  function readObs() {
    const p = B.stage?.state?.().pages?.sudoku;
    O.live = !!p?.live;
    if (!O.live) {
      O.board = null;
      O.sig = "";
      return;
    }
    const s = p.status || {},
      str = String(s.b1 || "") + String(s.b2 || "");
    O.paused = !!s.paused;
    O.hidden = !!s.hidden;
    O.variant = String(s.variant || "");
    O.old = !/^[1-9.]{81}$/.test(str); // a sudoku page from before it told the board
    if (O.old) {
      O.board = null;
      O.sig = "";
      return;
    }
    const g = [...str].map((c) => (c === "." ? 0 : Number(c)));
    if (RD.clashes(g).length || g.filter(Boolean).length < 17) {
      O.board = null;
      O.sig = "";
      return;
    }
    O.board = g;
    O.sig = str;
    O.round = Number(s.round) || 0;
    O.seenAt = Date.now();
  }
  const obsOn = () => !W.stream && !!O.board;
  const answersChat = () => !H.answerHere || H.answerHere();
  let obsBusy = false,
    obsRound = 0;
  async function lookObs() {
    if (W.stream || obsBusy || !B.stage?.refresh) return;
    obsBusy = true;
    try {
      await B.stage.refresh();
    } catch {
    } finally {
      obsBusy = false;
    }
    readObs();
    if (!O.board) return;
    if (O.round && obsRound && O.round !== obsRound) {
      P.puzzle = "";
      P.posted.clear();
      P.playedThis = 0;
      P.log.push({ at: Date.now(), text: "New puzzle", kind: "new" });
      trimLog();
    }
    obsRound = O.round;
    newPuzzle(O.board);
    checkPosted(O.board);
  }
  // every 3 seconds while Rosin plays from this device, or while ⋯ -> Watch is open
  let obsLast = 0;
  H.tick(3 * SEC, () => {
    if (W.stream) return;
    const busy = (S.play && answersChat()) || !panel.hidden;
    if (!busy && Date.now() - obsLast < 30 * SEC) {
      readObs();
      return;
    }
    obsLast = Date.now();
    lookObs()
      .then(() => {
        if (obsOn()) return maybePlay();
      })
      .then(() => drawState())
      .catch(() => {});
  });

  // --- reading the board ---
  let reading = false;
  async function look() {
    if (!W.stream || reading) return;
    reading = true;
    try {
      const img = await grabFrame();
      if (!img) return;
      W.frame = img;
      if (!W.rect || (!W.manual && W.fails >= 4 && Date.now() - W.lastFind > 5 * SEC)) {
        W.lastFind = Date.now();
        const r = RD.findBoard(img);
        if (r) {
          if (!W.rect || Math.abs(r.x - W.rect.x) + Math.abs(r.w - W.rect.w) > 4) RD.forget();
          W.rect = r;
          W.found++;
          W.fails = 0;
        } else if (!W.manual) {
          W.rect = null;
          W.prev = null;
          W.board = null;
          drawPreview();
          drawState();
          return;
        }
      }
      const rd = RD.readBoard(img, W.rect);
      const st = RD.settled(W.prev, rd);
      W.prev = rd;
      if (!st) {
        drawPreview();
        drawState();
        return;
      }
      const filled = st.grid.filter(Boolean).length;
      if (RD.clashes(st.grid).length || filled < 17) {
        W.fails++;
        W.board = null;
        drawPreview();
        drawState();
        return;
      }
      W.fails = 0;
      W.board = st.grid;
      W.unsure = st.unsure;
      W.readAt = Date.now();
      RD.learn(rd);
      newPuzzle(st.grid);
      checkPosted(st.grid);
      drawPreview();
      drawState();
    } finally {
      reading = false;
    }
  }
  // A new puzzle: most numbers are gone, or the board's numbers don't match the last one's anymore
  function newPuzzle(g) {
    const sig = g.map((v) => v || ".").join("");
    const before = P.puzzle;
    P.puzzle = sig;
    if (!before) return;
    let lost = 0;
    for (let i = 0; i < 81; i++) if (before[i] !== "." && before[i] !== sig[i]) lost++;
    if (lost >= 3) {
      P.posted.clear();
      P.playedThis = 0;
      P.log.push({ at: Date.now(), text: "New puzzle", kind: "new" });
      trimLog();
    }
  }
  // Rosin's posted moves: did the board take them?
  function checkPosted(g) {
    for (const [i, m] of P.posted) {
      if (m.done) continue;
      if (g[i] === m.n) {
        m.done = "on the board";
        const l = P.log.find((x) => x.cell === i && !x.kind);
        if (l) l.ok = true;
      } else if (g[i] && g[i] !== m.n) m.done = "someone else got it";
      else if (Date.now() - m.at > 30 * SEC) m.done = "not taken";
    }
  }
  const trimLog = () => {
    while (P.log.length > 12) P.log.shift();
  };

  // --- playing along ---
  const tw = () => H.twitchStatus();
  const poster = () => B.sync?.state?.().poster || { linked: false };
  // what Rosin plays from: the shared window, else the sudoku in OBS
  const cur = () =>
    W.stream
      ? { board: W.board && Date.now() - W.readAt <= 5 * SEC ? W.board : null, unsure: W.unsure, from: "share" }
      : {
          board: O.board && !O.paused && Date.now() - O.seenAt <= 10 * SEC ? O.board : null,
          unsure: [],
          variant: O.variant,
          from: "obs",
        };
  const sceneNow = () => {
    const v = B.obs?.view?.();
    return v && v.live ? String(v.scene || "") : null;
  };
  const onSudokuScene = () => /sudoku/i.test(sceneNow() || "");
  function canPlay() {
    if (!S.play) return "Play along is off.";
    if (!W.stream && !O.live) return "Open the sudoku in OBS with the ⋯ → OBS → Pages link, or share a game window.";
    if (!W.stream && O.old) return "Refresh the sudoku's browser source in OBS once, so it can tell Rosin the board.";
    if (!tw().on) return "Turn on Twitch chat under ⋯ → Stream → Twitch first.";
    if (!poster().linked) return "Link Rosin's own chat account under ⋯ → Stream → Twitch first.";
    if (!W.stream && !answersChat())
      return "Another of your devices answers Twitch chat, so Rosin plays from that one. Tick Play along there.";
    const sc = sceneNow();
    if (sc === null)
      return "Connect OBS under ⋯ → Stream → OBS, so Rosin can check the sudoku scene is live before it plays.";
    if (!/sudoku/i.test(sc))
      return `OBS is on ${sc || "a scene with no name"}. Rosin only plays while the scene's name says sudoku.`;
    if (!W.stream && O.paused) return "The sudoku is paused.";
    if (!cur().board) return "Waiting for a clear look at the board.";
    return "";
  }
  const typed = (i, n) =>
    S.fmt
      .replace(/\{cell\}/g, RD.label(i))
      .replace(/\{row\}/g, RD.label(i)[0])
      .replace(/\{col\}/g, RD.label(i).slice(1))
      .replace(/\{n\}/g, String(n));
  let posting = false;
  async function maybePlay() {
    if (posting || canPlay()) return;
    const now = Date.now();
    if (now - P.lastAt < P.nextGap) return;
    const c = cur();
    const moves = RD.sureMoves(c.board, c.unsure, c.variant).filter((m) => !P.posted.has(m.cell));
    if (!moves.length) return;
    // like a viewer: easy finds first now and then, otherwise anywhere on the board
    const pick = moves[Math.floor(Math.random() * moves.length)];
    posting = true;
    const text = typed(pick.cell, pick.value);
    try {
      const r = await fetch(
        GATE + "/api/twitch/say",
        H.gopts({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: H.timeout(20 * SEC),
          body: JSON.stringify({ channel: tw().channel, text }),
        }),
      );
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        P.posted.set(pick.cell, { n: pick.value, at: Date.now() });
        P.playedThis++;
        P.log.push({ at: Date.now(), text, cell: pick.cell });
        trimLog();
        P.err = "";
      } else P.err = j.error || "Twitch didn't take the move.";
    } catch {
      P.err = "Couldn't reach the laptop to post the move.";
    } finally {
      posting = false;
      P.lastAt = Date.now();
      P.nextGap = S.pace * SEC * (0.7 + Math.random() * 0.6) + (P.err ? 20 * SEC : 0);
      drawState();
    }
  }
  H.tick(1200, () => {
    if (W.stream && !W.fast)
      look()
        .then(maybePlay)
        .catch(() => {});
  });
  // while rosin-minecraft.js looks for my Minecraft deaths and kills
  H.tick(600, () => {
    const fast = !!W.stream && typeof B.watch?.fast === "function" && !!B.watch.fast();
    if (W.stream && fast !== !!W.fast) {
      W.fast = fast;
      try {
        W.stream
          .getVideoTracks()[0]
          ?.applyConstraints({
            frameRate: { ideal: fast ? 5 : 2, max: 5 },
            width: { max: 2560 },
            height: { max: 1440 },
          })
          ?.catch?.(() => {});
      } catch {}
    }
    if (W.stream && W.fast)
      look()
        .then(maybePlay)
        .catch(() => {});
  });

  // while a board is on the shared screen, chat lines that are only moves or pencil notes
  const MOVE_RX = /^(?:[a-i][1-9])+(?:=?[1-9]|\?-?[1-9x]*)(?:[,;]?(?:[a-i][1-9])+(?:=?[1-9]|\?-?[1-9x]*))*[,;]?$/; // spaces taken out first
  const isMove = (t) => {
    t = String(t || "")
      .toLowerCase()
      .replace(/\s+/g, "");
    return t.length <= 120 && MOVE_RX.test(t);
  };
  window.addEventListener("rosin-twitch", (e) => {
    const d = e.detail || {};
    if (d.kind === "chat" && ((W.stream && W.rect) || obsOn()) && isMove(d.text)) d.flagged = true;
  });

  // --- when I ask what's on screen ---
  const ABOUT = /\b(screen|window|board|sudoku|puzzle|game|see|seeing|look(?:ing)?|watch(?:ing)?|this|that|stream)\b/i;
  H.extraContext.push((text) => {
    if ((!W.stream && !obsOn()) || !S.look) return "";
    const g = W.stream ? W.board : O.board,
      fresh = g && (W.stream ? Date.now() - W.readAt < 15 * SEC : true);
    const moves = fresh ? RD.sureMoves(g, W.stream ? W.unsure : [], W.stream ? "" : O.variant) : [];
    const mine = P.log
      .filter((l) => !l.kind)
      .slice(-3)
      .map((l) => l.text);
    return (
      (W.stream
        ? "[App: Sheamus is sharing a window with you (" +
          String(W.label || "a window")
            .slice(0, 60)
            .replace(/[\[\]]/g, "") +
          "). "
        : "[App: You can see the sudoku on Sheamus's stream (in OBS). ") +
      (fresh
        ? `It shows a 9x9 sudoku, a numbers puzzle (never a jigsaw), with ${g.filter(Boolean).length} of 81 cells filled; ${moves.length} cell${moves.length === 1 ? " is" : "s are"} settled by the rules right now.`
        : "You can't make out a sudoku board on it right now.") +
      (S.play && P.playedThis
        ? ` You've played ${P.playedThis} move${P.playedThis === 1 ? "" : "s"} in chat this puzzle${mine.length ? ", last " + mine.join(", ") : ""}.`
        : "") +
      (onSudokuScene() ? "" : " The sudoku scene isn't live on stream, so never give sudoku answers in Twitch chat.") +
      " Only mention this if it fits what he said.]"
    );
  });
  // A still of the shared window goes along when I ask about it and the laptop's model can see
  const prevPics = H.takePics;
  H.takePics = async (text) => {
    const got = prevPics ? (await prevPics(text)) || [] : [];
    if (!W.stream || !S.look || !H.eyes() || !ABOUT.test(String(text || "")) || got.length >= 3) return got;
    const img = W.frame;
    if (!img) return got;
    const k = Math.min(1, 896 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const t = document.createElement("canvas");
    t.width = img.width;
    t.height = img.height;
    t.getContext("2d").putImageData(img, 0, 0);
    c.getContext("2d").drawImage(t, 0, 0, c.width, c.height);
    const b64 = c.toDataURL("image/jpeg", 0.8).split(",")[1];
    return Object.assign([...got, b64], { extra: got.extra || "", media: got.media || "", note: got.note || "" });
  };

  // --- ⋯ -> Watch ---
  const controls = document.getElementById("controls");
  const panel = el("div", "tray");
  panel.id = "watch";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Watch");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Watch");
  openBtn.type = "button";
  openBtn.id = "btn-watch";
  openBtn.setAttribute("aria-expanded", "false");
  openBtn.setAttribute("aria-controls", "watch");
  H.quick.append(openBtn);
  const chip = el("button", "watch-chip", "Watching");
  chip.type = "button";
  chip.hidden = true;
  chip.setAttribute("aria-controls", "watch");
  const status = document.getElementById("status");
  status.parentNode.insertBefore(chip, status.nextSibling);
  const TRAYS = ["more", "changes", "compass", "faces", "log", "initiative", "music", "twitch", "solo", "host"];
  function openPanel(open) {
    panel.hidden = !open;
    openBtn.setAttribute("aria-expanded", String(open));
    chip.setAttribute("aria-expanded", String(open));
    if (open)
      for (const t of TRAYS) {
        // one tray at a time keeps a phone screen usable
        const n = document.getElementById(t);
        if (n && !n.hidden) {
          n.hidden = true;
          document.querySelectorAll(`[aria-controls="${t}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
        }
      }
    draw();
    H.fit();
    if (open && !W.stream)
      lookObs()
        .then(() => drawState())
        .catch(() => {});
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  chip.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener(
    "click",
    (e) => {
      // opening another tray closes this one
      const b = e.target.closest?.("[aria-controls]");
      if (b && b !== openBtn && b !== chip && !panel.hidden && TRAYS.includes(b.getAttribute("aria-controls")))
        openPanel(false);
    },
    true,
  );

  const head = el(
    "p",
    "w-h",
    "Rosin watches your sudoku in OBS, or a window you share, and can play it in Twitch chat like a viewer.",
  );
  const obsP = el("p", "w-obs");
  obsP.setAttribute("aria-live", "polite");
  const shareBtn = el("button", "w-primary");
  shareBtn.type = "button";
  const nowP = el("p", "w-now");
  nowP.setAttribute("aria-live", "polite");
  const prevWrap = el("div", "w-prev");
  const prevCv = el("canvas");
  prevCv.setAttribute("aria-label", "What Rosin sees. Drag over the board if the box is in the wrong place.");
  prevCv.setAttribute("role", "img");
  prevWrap.append(prevCv);
  const boxRow = el("div", "w-row");
  const findBtn = el("button", "", "Find the board again");
  findBtn.type = "button";
  const dragP = el("p", "w-dim", "If the box isn't on the board, drag over the board in the picture.");
  boxRow.append(findBtn);
  const [playChk, playBox] = H.check("Play along in chat");
  const paceSel = document.createElement("select");
  for (const s of PACES)
    paceSel.append(
      new Option(s < 60 ? `About every ${s} seconds` : `About every ${s / 60} minute${s === 60 ? "" : "s"}`, String(s)),
    );
  const paceField = H.field("Rosin's moves", paceSel);
  const fmtIn = Object.assign(document.createElement("input"), {
    type: "text",
    value: S.fmt,
    spellcheck: false,
    autocapitalize: "off",
    autocomplete: "off",
  });
  const fmtField = H.field("A move is typed like (B7 4 is {cell} {n})", fmtIn);
  const asP = el("p", "w-dim");
  const logP = el("p", "w-log");
  logP.setAttribute("aria-live", "polite");
  const [lookChk, lookBox] = H.check("Rosin can talk about what's on the shared screen");
  const noteP = el("p", "w-dim");
  const closeBtn = el("button", "", "Close");
  closeBtn.type = "button";
  panel.append(
    head,
    obsP,
    shareBtn,
    nowP,
    prevWrap,
    dragP,
    boxRow,
    playChk,
    paceField,
    fmtField,
    asP,
    logP,
    lookChk,
    noteP,
    closeBtn,
  );

  // the preview: the shared window, with the board Rosin found boxed and what it read on top
  function drawPreview() {
    if (panel.hidden || !W.frame) return;
    const img = W.frame,
      wrapW = Math.max(160, prevWrap.clientWidth || 300);
    const k = Math.min(wrapW / img.width, 260 / img.height);
    const w = Math.round(img.width * k),
      h = Math.round(img.height * k),
      dpr = Math.min(2, window.devicePixelRatio || 1);
    if (prevCv.width !== Math.round(w * dpr) || prevCv.height !== Math.round(h * dpr)) {
      prevCv.width = Math.round(w * dpr);
      prevCv.height = Math.round(h * dpr);
      prevCv.style.width = w + "px";
      prevCv.style.height = h + "px";
    }
    const t = drawPreview.t || (drawPreview.t = document.createElement("canvas"));
    t.width = img.width;
    t.height = img.height;
    t.getContext("2d").putImageData(img, 0, 0);
    const x = prevCv.getContext("2d");
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.drawImage(t, 0, 0, w, h);
    drawPreview.k = k;
    const r = drag.box || W.rect;
    if (!r) return;
    x.lineWidth = 2;
    x.strokeStyle = W.board ? "#7be08a" : "#ffb36b";
    x.strokeRect(r.x * k, r.y * k, r.w * k, r.h * k);
    if (W.board && !drag.box && r.w * k > 120) {
      const cw = (r.w * k) / 9;
      x.font = `700 ${Math.round(cw * 0.45)}px system-ui, sans-serif`;
      x.textAlign = "center";
      x.textBaseline = "middle";
      const mine = new Set([...P.posted].filter(([, m]) => !m.done || m.done === "on the board").map(([i]) => i));
      for (let i = 0; i < 81; i++) {
        if (!W.board[i] && !mine.has(i)) continue;
        x.fillStyle = mine.has(i) ? "rgba(255,179,107,0.95)" : "rgba(123,224,138,0.9)";
        x.fillText(
          String(W.board[i] || P.posted.get(i).n),
          r.x * k + ((i % 9) + 0.5) * cw,
          r.y * k + (((i / 9) | 0) + 0.5) * cw,
        );
      }
    }
  }
  // drag over the board in the preview (finger or mouse) to say where it is
  const drag = { at: null, box: null };
  prevCv.style.touchAction = "none";
  prevCv.addEventListener("pointerdown", (e) => {
    if (!W.frame) return;
    prevCv.setPointerCapture(e.pointerId);
    const b = prevCv.getBoundingClientRect();
    drag.at = [e.clientX - b.left, e.clientY - b.top];
    drag.box = null;
  });
  prevCv.addEventListener("pointermove", (e) => {
    if (!drag.at) return;
    const b = prevCv.getBoundingClientRect(),
      k = drawPreview.k || 1;
    const x1 = e.clientX - b.left,
      y1 = e.clientY - b.top,
      s = Math.max(Math.abs(x1 - drag.at[0]), Math.abs(y1 - drag.at[1]));
    drag.box = {
      x: (x1 < drag.at[0] ? drag.at[0] - s : drag.at[0]) / k,
      y: (y1 < drag.at[1] ? drag.at[1] - s : drag.at[1]) / k,
      w: s / k,
      h: s / k,
    };
    drawPreview();
  });
  const endDrag = () => {
    if (!drag.at) return;
    const box = drag.box;
    drag.at = null;
    drag.box = null;
    if (box && box.w * (drawPreview.k || 1) > 40) {
      // snap to the lines near where I dragged, if there are some
      const pad = box.w * 0.08,
        sub = cropFind(box, pad);
      W.rect = sub || box;
      W.manual = true;
      W.prev = null;
      W.board = null;
      RD.forget();
    }
    drawPreview();
    drawState();
  };
  prevCv.addEventListener("pointerup", endDrag);
  prevCv.addEventListener("pointercancel", endDrag);
  function cropFind(box, pad) {
    const img = W.frame;
    if (!img) return null;
    const x0 = Math.max(0, Math.floor(box.x - pad)),
      y0 = Math.max(0, Math.floor(box.y - pad));
    const w = Math.min(img.width - x0, Math.ceil(box.w + 2 * pad)),
      h = Math.min(img.height - y0, Math.ceil(box.h + 2 * pad));
    if (w < 20 || h < 20) return null;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      d.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + w) * 4), y * w * 4);
    const r = RD.findBoard({ width: w, height: h, data: d });
    return r && r.w > box.w * 0.7 ? { x: r.x + x0, y: r.y + y0, w: r.w, h: r.h } : null;
  }
  findBtn.addEventListener("click", () => {
    W.manual = false;
    W.rect = null;
    W.prev = null;
    W.board = null;
    RD.forget();
    drawState();
  });

  function obsLine() {
    const g = B.stage?.state?.() || {};
    if (W.stream) return "";
    if (g.gate === false)
      return "The sudoku in OBS: the laptop's gate needs its update first (tavernworks.dev/local-ai/#stage).";
    if (!O.live)
      return "The sudoku in OBS isn't connected yet. Copy the ending from ⋯ → OBS → Pages and add it to the end of the sudoku's URL in OBS. Nothing to share then.";
    if (O.old)
      return "The sudoku is open in OBS but can't tell Rosin the board yet. In OBS, right-click the sudoku source and pick Refresh.";
    if (!O.board) return "The sudoku is open in OBS. Waiting for its board…";
    return `Sudoku in OBS${O.paused ? " (paused)" : ""}: Rosin sees the board, ${O.board.filter(Boolean).length} of 81 filled, ${RD.sureMoves(O.board, [], O.variant).length} it's sure of. Nothing to share.`;
  }
  function drawState() {
    const chipOn = !!W.stream || (obsOn() && S.play && answersChat());
    if (panel.hidden && chip.hidden === !chipOn) return;
    chip.hidden = !chipOn;
    chip.textContent = S.play && (W.stream || obsOn()) && onSudokuScene() ? "Playing along" : "Watching";
    const waited = opening && Date.now() - opening > 11 * SEC;
    shareBtn.textContent = W.stream
      ? "Stop sharing"
      : opening
        ? "Opening the window list…"
        : obsOn()
          ? "Share a window instead"
          : "Share the game window";
    shareBtn.disabled = !canShare || (!!opening && !waited);
    obsP.textContent = obsLine();
    obsP.hidden = !obsP.textContent;
    obsP.classList.toggle("on", obsOn());
    const fresh = W.board && Date.now() - W.readAt < 5 * SEC;
    nowP.textContent = !canShare
      ? "This device can't share a window. Use the Windows app, or Chrome or Edge on the Legion Go 2 or a PC."
      : waited
        ? "The window list didn't open. If it's behind Rosin's window, switch to it. Your sudoku in OBS doesn't need it: Rosin reads that straight from the page."
        : opening
          ? "Opening the window list. Pick the game's window in it."
          : W.err && !W.stream
            ? W.err
            : !W.stream
              ? obsOn()
                ? ""
                : "Nothing shared. Rosin sees only the one window you pick, and only on this device."
              : fresh
                ? `Watching ${W.label}. Rosin reads the board: ${W.board.filter(Boolean).length} of 81 filled, ${RD.sureMoves(W.board, W.unsure).length} it's sure of.`
                : W.rect
                  ? `Watching ${W.label}. Waiting for the board to hold still…`
                  : `Watching ${W.label}. Looking for a sudoku board…`;
    nowP.hidden = !nowP.textContent;
    nowP.classList.toggle("on", !!fresh);
    prevWrap.hidden = !W.stream;
    dragP.hidden = !W.stream;
    boxRow.hidden = !W.stream || !W.manual;
    const canWatch = canShare || O.live;
    playChk.hidden = !canWatch;
    lookChk.hidden = !canWatch;
    playBox.checked = S.play;
    paceSel.value = String(S.pace);
    paceField.hidden = !S.play || !canWatch;
    fmtField.hidden = !S.play || !canWatch;
    lookBox.checked = S.look;
    const p = poster();
    const why = S.play ? canPlay() : "";
    asP.textContent =
      !S.play || !canWatch
        ? ""
        : P.err
          ? P.err
          : !p.linked
            ? "Rosin plays from its own chat account. Link one under ⋯ → Stream → Twitch (a separate account, so its moves aren't yours)."
            : why && why !== "Waiting for a clear look at the board."
              ? why
              : `Plays as @${p.login}. It only plays cells the rules settle, never the same cell twice in a puzzle.`;
    asP.hidden = !asP.textContent;
    const mine = P.log.slice(-4).map((l) => (l.kind ? l.text : `${l.text}${l.ok ? " ✓" : ""} (${clock(l.at)})`));
    logP.textContent = S.play && canWatch && mine.length ? "Rosin's moves: " + mine.join(" · ") : "";
    logP.hidden = !logP.textContent;
    noteP.textContent = !canWatch
      ? ""
      : !W.stream && S.look
        ? "Rosin knows what's on the sudoku when you ask about it."
        : S.look
          ? H.eyes()
            ? "When you ask Rosin about the screen, a still of the window goes along to the laptop."
            : "Rosin knows what's on the board. To also show it a picture when you ask, the laptop needs its vision file (tavernworks.dev/local-ai/#eyes)."
          : "";
    noteP.hidden = !noteP.textContent;
  }
  function draw() {
    drawState();
    drawPreview();
  }
  shareBtn.addEventListener("click", () => {
    if (W.stream) stopShare();
    else {
      if (opening && Date.now() - opening > 11 * SEC) opening = 0;
      share();
    }
  });
  playBox.addEventListener("change", () => {
    S.play = playBox.checked;
    store.set("watch.play", S.play);
    P.lastAt = Date.now();
    P.nextGap = 8 * SEC;
    draw();
    H.fit();
  });
  paceSel.addEventListener("change", () => {
    S.pace = Number(paceSel.value) || 40;
    store.set("watch.pace", S.pace);
    P.nextGap = Math.min(P.nextGap, S.pace * SEC);
  });
  fmtIn.addEventListener("change", () => {
    const v = fmtIn.value.trim().slice(0, 40);
    S.fmt = /\{cell\}|\{row\}/.test(v) && /\{n\}/.test(v) ? v : "{cell} {n}";
    fmtIn.value = S.fmt;
    store.set("watch.fmt", S.fmt);
  });
  lookBox.addEventListener("change", () => {
    S.look = lookBox.checked;
    store.set("watch.look", S.look);
    drawState();
  });
  closeBtn.addEventListener("click", () => {
    openPanel(false);
    openBtn.focus();
  });
  window.addEventListener("resize", () => drawPreview());
  window.addEventListener("rosin-twitch-state", () => {
    if (!panel.hidden) drawState();
  });
  H.tick(2 * SEC, () => {
    if (!panel.hidden || W.stream) drawState();
  });
  // voice or text: "Rosin, stop playing" / "Rosin, play along"
  H.instant.push((text) => {
    const t = String(text || "")
      .toLowerCase()
      .replace(/^(?:hey |ok |okay )?rosin[,:!]?\s+/, "")
      .replace(/[.!?]+$/, "")
      .trim();
    if (/^(?:stop|quit|don'?t) play(?:ing)?(?: along| the sudoku| sudoku)?(?: in chat)?$/.test(t)) {
      S.play = false;
      store.set("watch.play", false);
      draw();
      return { reply: "", status: "Rosin stopped playing along." };
    }
    if (/^(?:play along|play the sudoku|play sudoku|start playing)(?: in chat)?$/.test(t)) {
      S.play = true;
      store.set("watch.play", true);
      P.lastAt = Date.now();
      P.nextGap = 8 * SEC;
      draw();
      return { reply: "", status: canPlay() || "Rosin's playing along in chat." };
    }
    return null;
  });
  RD.loadFonts().catch(() => {});
  draw();

  B.watch = {
    share,
    stop: () => stopShare(),
    state: () => ({
      sharing: !!W.stream,
      auto: !!(W.stream && W.auto),
      label: W.stream ? W.label || "" : "",
      rect: W.rect,
      board: W.board,
      unsure: W.unsure,
      posted: [...P.posted],
      log: P.log.slice(),
      err: P.err,
      canPlay: canPlay(),
      scene: sceneNow(),
      sudokuScene: onSudokuScene(),
      obs: { live: O.live, old: O.old, board: O.board, paused: O.paused },
    }),
    settings: S,
    look,
    lookObs,
    maybePlay,
    draw,
    // the latest picture of the shared window, for rosin-minecraft.js (it stays on this device)
    frame: () => (W.stream && W.frame ? { img: W.frame, at: W.frameAt } : null),
  };
})();
