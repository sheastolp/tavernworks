// rosin-discord.js - discord panel. the bot itself runs on the gate
// load after rosin-sync.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin;
  if (!H || !R || R.OBS || window.ROSIN_MIRROR) return;
  const GATE = H.GATE,
    SEC = 1000;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const ago = (t) => {
    const s = Math.max(0, Math.round((Date.now() - t) / SEC));
    return s < 60
      ? "just now"
      : s < 3600
        ? `${Math.round(s / 60)} min ago`
        : s < 86400
          ? `${Math.round(s / 3600)} h ago`
          : `${Math.round(s / 86400)} d ago`;
  };

  let d = null,
    synced = false,
    note = "";
  window.addEventListener("rosin-sync-state", (e) => {
    synced = true;
    d = e.detail?.discord || null;
    draw();
  });

  async function call(kind, body = {}) {
    const r = await fetch(
      GATE + "/api/discord/" + kind,
      H.gopts({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: H.timeout(30 * SEC),
      }),
    );
    const j = await r.json().catch(() => ({}));
    if (r.status === 404)
      throw new Error("The laptop's gate needs its update for Discord. Steps: tavernworks.dev/local-ai/");
    if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
    return j;
  }

  // --- the panel ---
  const panel = el("div", "tray");
  panel.id = "discord";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Discord");
  document.getElementById("controls").insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Discord");
  openBtn.type = "button";
  openBtn.id = "btn-discord";
  openBtn.setAttribute("aria-expanded", "false");
  openBtn.setAttribute("aria-controls", "discord");
  H.quick.append(openBtn);
  const TRAYS = ["more", "changes", "compass", "faces", "log", "initiative", "music", "twitch", "solo", "host"];
  function openPanel(open) {
    panel.hidden = !open;
    openBtn.setAttribute("aria-expanded", String(open));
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
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener(
    "click",
    (e) => {
      // opening another tray closes this one
      const b = e.target.closest?.("[aria-controls]");
      if (b && b !== openBtn && !panel.hidden && TRAYS.includes(b.getAttribute("aria-controls"))) openPanel(false);
    },
    true,
  );

  const nowP = el("p", "dc-now"),
    errP = el("p", "dc-err"),
    noteP = el("p", "dc-dim");
  // not linked yet: the steps, and the token box
  const setup = el("div", "dc-setup");
  const steps = el("ol", "dc-steps");
  const portal = el("a", "", "discord.com/developers/applications");
  portal.href = "https://discord.com/developers/applications";
  portal.target = "_blank";
  portal.rel = "noopener";
  const s1 = el("li");
  s1.append("Open ", portal, ", tap New Application and name it Rosin.");
  steps.append(
    s1,
    el("li", "", "Under Bot, turn on Message Content Intent and save."),
    el("li", "", "Still under Bot, tap Reset Token and copy the token."),
    el("li", "", "Paste it below. It goes straight to your AI laptop and never shows again."),
  );
  const tokIn = Object.assign(document.createElement("input"), {
    type: "password",
    placeholder: "Bot token",
    autocomplete: "off",
    spellcheck: false,
    autocapitalize: "off",
  });
  const linkBtn = el("button", "dc-primary", "Connect Rosin's bot");
  linkBtn.type = "button";
  setup.append(el("p", "dc-h", "Bring Rosin into Discord"), steps, H.field("Bot token", tokIn), linkBtn);
  // linked: add it to servers, where it hangs out, DMs, what it said
  const live = el("div", "dc-live");
  const invite = el("a", "dc-button", "Add Rosin to a server");
  invite.target = "_blank";
  invite.rel = "noopener";
  const contentP = el("p", "dc-warn");
  const reBtn = el("button", "", "I turned it on, connect again");
  reBtn.type = "button";
  const contentBox = el("div", "dc-box");
  contentBox.append(contentP, reBtn);
  const [onChk, onBox] = H.check("Rosin is in Discord");
  const dmSel = document.createElement("select");
  dmSel.append(
    new Option("Anyone in your servers", "all"),
    new Option("Only you", "owner"),
    new Option("Nobody", "off"),
  );
  const homeBox = el("div", "dc-homes");
  const recentBox = el("div", "dc-recent");
  // voice: one channel at a time, where Rosin listens and answers out loud
  const vNow = el("p", "dc-vnow"),
    vWhy = el("p", "dc-warn");
  const vSel = document.createElement("select");
  const vJoin = el("button", "dc-primary", "Join voice");
  vJoin.type = "button";
  const vLeave = el("button", "", "Leave voice");
  vLeave.type = "button";
  const vMode = document.createElement("select");
  vMode.append(new Option("Everything said", "all"), new Option("Only when someone says Rosin", "named"));
  const vPick = el("div", "dc-voice");
  vPick.append(H.field("Voice channel", vSel), vJoin);
  const vModeF = H.field("In voice, Rosin answers", vMode);
  const vHint = el(
    "p",
    "dc-dim",
    'In any channel you can also say "Rosin, join voice" while you\'re in one. Out loud, "Rosin, stop" cuts it off and "Rosin, leave" sends it off.',
  );
  // joining on its own, and writing down what's said (local-ai/gate/server.mjs, "Transcripts")
  const [vAutoL, vAuto] = H.check("Join voice on its own when people are in a channel, and leave when they've gone");
  const [vTxL, vTx] = H.check("Write down what's said, and leave a link in that channel's chat when everyone's gone");
  const [vNoticeL, vNotice] = H.check("Tell the channel when it starts writing");
  const vOpen = document.createElement("select");
  vOpen.append(new Option("Anyone with the link", "link"), new Option("Only my devices", "key"));
  const vKeep = document.createElement("select");
  for (const n of [7, 30, 90, 365]) vKeep.append(new Option(n === 365 ? "1 year" : n + " days", String(n)));
  const vTxOpts = el("div", "dc-txopts");
  vTxOpts.append(vNoticeL, H.field("Who can open the links", vOpen), H.field("Keep transcripts for", vKeep));
  const vTxNow = el("p", "dc-dim");
  const txBox = el("div", "dc-tx"); // its own class: "Lately in Discord" is .dc-recent
  const txMore = el("button", "", "Show transcripts");
  txMore.type = "button";
  txMore.setAttribute("aria-expanded", "false");
  const vBox = el("div", "dc-voice");
  vBox.append(
    el("p", "dc-h", "Voice"),
    vNow,
    vWhy,
    vPick,
    vLeave,
    vModeF,
    vAutoL,
    vTxL,
    vTxOpts,
    vTxNow,
    txMore,
    txBox,
    vHint,
  );
  const unlinkBtn = el("button", "", "Disconnect the bot");
  unlinkBtn.type = "button";
  live.append(
    invite,
    contentBox,
    onChk,
    el("p", "dc-h", "Where Rosin answers everything"),
    el("p", "dc-dim", 'Everywhere else it answers when someone @s it, replies to it or says "Rosin, …".'),
    homeBox,
    H.field("Who can DM Rosin", dmSel),
    vBox,
    el("p", "dc-h", "Lately in Discord"),
    recentBox,
    unlinkBtn,
  );
  const closeBtn = el("button", "", "Close");
  closeBtn.type = "button";
  panel.append(nowP, errP, setup, live, noteP, closeBtn);
  closeBtn.addEventListener("click", () => {
    openPanel(false);
    openBtn.focus();
  });

  async function act(btn, fn) {
    if (btn) btn.disabled = true;
    note = "";
    try {
      await fn();
    } catch (e) {
      note = e.message;
    }
    if (btn) btn.disabled = false;
    draw();
  }
  linkBtn.addEventListener("click", () =>
    act(linkBtn, async () => {
      const token = tokIn.value.trim();
      if (!token) throw new Error("Paste the bot token first.");
      const j = await call("link", { token });
      tokIn.value = ""; // never kept on this device
      d = j;
      note = "Connected. Now add Rosin to a server.";
    }),
  );
  reBtn.addEventListener("click", () => act(reBtn, () => call("reconnect")));
  onBox.addEventListener("change", () => act(null, () => call("settings", { on: onBox.checked })));
  dmSel.addEventListener("change", () => act(null, () => call("settings", { dms: dmSel.value })));
  unlinkBtn.addEventListener("click", () =>
    act(unlinkBtn, async () => {
      if (!confirm("Disconnect Rosin's Discord bot? Rosin leaves Discord until you paste a token again.")) return;
      await call("unlink");
      d = { linked: false };
    }),
  );
  vJoin.addEventListener("click", () =>
    act(vJoin, async () => {
      const [guild, channel] = vSel.value.split("|");
      if (!channel) throw new Error("Pick a voice channel first.");
      const j = await call("voice", { join: { guild, channel } });
      if (d) d.voice = j.voice;
    }),
  );
  vLeave.addEventListener("click", () =>
    act(vLeave, async () => {
      const j = await call("voice", { leave: true });
      if (d) d.voice = j.voice;
    }),
  );
  vMode.addEventListener("change", () => act(null, () => call("voice", { mode: vMode.value })));
  const setVoice = (body) =>
    act(null, async () => {
      const j = await call("voice", body);
      if (d) d.voice = j.voice;
    });
  vAuto.addEventListener("change", () => setVoice({ auto: vAuto.checked }));
  vTx.addEventListener("change", () => setVoice({ tx: vTx.checked }));
  vNotice.addEventListener("change", () => setVoice({ notice: vNotice.checked }));
  vOpen.addEventListener("change", () => setVoice({ txOpen: vOpen.value }));
  vKeep.addEventListener("change", () => setVoice({ keepDays: Number(vKeep.value) }));
  // the transcript list is only fetched when asked for, so the panel stays light
  let txList = null,
    txOpen = false;
  async function loadTx(body = {}) {
    const j = await call("transcripts", body);
    txList = j.list || [];
  }
  txMore.addEventListener("click", () =>
    act(txMore, async () => {
      txOpen = !txOpen;
      if (txOpen) await loadTx();
    }),
  );
  function drawTx() {
    txMore.textContent = txOpen ? "Hide transcripts" : "Show transcripts";
    txMore.setAttribute("aria-expanded", String(txOpen));
    txBox.hidden = !txOpen;
    txBox.replaceChildren();
    if (!txOpen || !txList) return;
    if (!txList.length) {
      txBox.append(el("p", "dc-dim", "No transcripts yet. One is made each time Rosin is in voice and someone talks."));
      return;
    }
    for (const t of txList) {
      const item = el("div", "dc-item");
      const when = new Date(t.start).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      item.append(
        el("p", "dc-where", `#${t.channel} in ${t.server} · ${when}${t.live ? " · still going" : ""}`),
        el(
          "p",
          "dc-said",
          `${t.lines} ${t.lines === 1 ? "line" : "lines"}${t.people.length ? ", " + t.people.join(", ") : ""}${t.postError ? ". The link couldn't be posted: " + t.postError : ""}`,
        ),
      );
      const row = el("div", "dc-row");
      if (/^(?:https:\/\/|http:\/\/127\.0\.0\.1[:/])\S+#[a-f0-9]{16}\.[a-f0-9]{32}$/.test(t.link || "")) {
        // http only for a test gate on this machine
        const a = el("a", "dc-button", "Open");
        a.href = t.link;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        row.append(a);
      }
      const del = el("button", "", "Delete");
      del.type = "button";
      del.addEventListener("click", () =>
        act(del, async () => {
          if (!confirm("Delete this transcript? Its link stops working.")) return;
          await loadTx({ drop: t.id });
        }),
      );
      row.append(del);
      item.append(row);
      txBox.append(item);
    }
  }
  let vList = "";
  function drawVoice(servers) {
    const v = d.voice;
    vBox.hidden = !v; // a gate from before voice
    if (!v) return;
    const ready = v.ready !== false,
      on = v.state === "in" || v.state === "joining";
    vNow.textContent =
      v.state === "in"
        ? `Rosin is in ${v.where}, with ${v.people} ${v.people === 1 ? "person" : "people"}.`
        : v.state === "joining"
          ? `Joining ${v.where}…`
          : "Rosin isn't in a voice channel.";
    vNow.dataset.state = v.state;
    vWhy.textContent = !ready ? v.why : v.error || "";
    vPick.hidden = !ready || on;
    vLeave.hidden = !on;
    vModeF.hidden = vHint.hidden = !ready;
    vMode.value = v.mode || "all";
    const hasTx = "tx" in v; // a gate from before transcripts
    vAutoL.hidden = vTxL.hidden = !ready || !hasTx;
    vAuto.checked = v.auto !== false;
    vTx.checked = v.tx !== false;
    vNotice.checked = v.notice !== false;
    vOpen.value = v.txOpen === "key" ? "key" : "link";
    vKeep.value = String([7, 30, 90, 365].includes(v.keepDays) ? v.keepDays : 30);
    vTxOpts.hidden = !ready || !hasTx || !vTx.checked;
    vTxNow.hidden = txMore.hidden = !ready || !hasTx;
    vTxNow.textContent = v.writing
      ? `Writing it down: ${v.writing.lines} ${v.writing.lines === 1 ? "line" : "lines"} so far.`
      : v.transcripts
        ? `${v.transcripts} ${v.transcripts === 1 ? "transcript" : "transcripts"} kept.`
        : "";
    if (!hasTx) txOpen = false;
    drawTx();
    const list = JSON.stringify(servers.map((g) => [g.id, g.name, g.voice || []]));
    if (list !== vList) {
      // keep the pick while nothing changed
      vList = list;
      const keep = vSel.value;
      vSel.replaceChildren();
      for (const g of servers) {
        if (!(g.voice || []).length) continue;
        const grp = document.createElement("optgroup");
        grp.label = g.name;
        for (const c of g.voice) grp.append(new Option(c.name, g.id + "|" + c.id));
        vSel.append(grp);
      }
      if (!vSel.options.length) {
        const o = new Option("No voice channels yet", "");
        o.disabled = true;
        vSel.append(o);
      }
      if ([...vSel.options].some((o) => o.value === keep)) vSel.value = keep;
    }
    vJoin.disabled = !vSel.value;
  }
  function setHome(id, on) {
    const home = new Set(d?.settings?.home || []);
    if (on) home.add(id);
    else home.delete(id);
    return act(null, () => call("settings", { home: [...home] }));
  }

  const WORDS = {
    online: "",
    connecting: "Connecting to Discord…",
    error: "Rosin can't get into Discord.",
    off: "Rosin is out of Discord (switched off).",
  };
  function draw() {
    if (panel.hidden) return;
    errP.textContent = "";
    noteP.textContent = note;
    if (!synced) {
      nowP.textContent = "Waiting for the AI laptop…";
      setup.hidden = live.hidden = true;
      return;
    }
    if (!d) {
      nowP.textContent = "The laptop's gate needs its update for Discord. Steps: tavernworks.dev/local-ai/";
      setup.hidden = live.hidden = true;
      return;
    }
    setup.hidden = !!d.linked;
    live.hidden = !d.linked;
    if (!d.linked) {
      nowP.textContent = "Rosin isn't in Discord yet.";
      nowP.dataset.state = "off";
      H.fit();
      return;
    }
    const servers = d.servers || [];
    nowP.dataset.state = d.state;
    nowP.textContent =
      d.state === "online"
        ? `Rosin is in Discord as ${d.bot?.name || "Rosin"}, in ${servers.length ? servers.length + " server" + (servers.length === 1 ? "" : "s") : "no servers yet"}.`
        : WORDS[d.state] || d.state;
    errP.textContent = d.error || "";
    if (/^https:\/\/discord\.com\/oauth2\/authorize\?/.test(d.invite || "")) invite.href = d.invite;
    contentBox.hidden = d.content !== false || d.state !== "online";
    contentP.textContent =
      "Message Content Intent is off, so Rosin only hears @mentions and DMs. Turn it on under Bot in the Developer Portal, then tap below.";
    onBox.checked = d.settings?.on !== false;
    dmSel.value = d.settings?.dms || "all";
    // the channels, by server
    const home = new Set(d.settings?.home || []);
    homeBox.replaceChildren();
    if (!servers.length) homeBox.append(el("p", "dc-dim", "Add Rosin to a server and its channels show up here."));
    for (const g of servers) {
      homeBox.append(el("p", "dc-server", g.name));
      for (const c of g.channels || []) {
        const [lab, box] = H.check("#" + c.name);
        box.checked = home.has(c.id);
        box.addEventListener("change", () => setHome(c.id, box.checked));
        homeBox.append(lab);
      }
    }
    drawVoice(servers);
    recentBox.replaceChildren();
    const recent = (d.recent || []).slice().reverse();
    if (!recent.length) recentBox.append(el("p", "dc-dim", "Nothing yet. Say hi to Rosin in Discord."));
    for (const x of recent) {
      const item = el("div", "dc-item");
      item.append(
        el("p", "dc-where", `${x.dm ? "DM" : x.where} · ${ago(x.at)}`),
        el("p", "dc-said", x.text),
        el("p", "dc-answer", (x.voice ? "Rosin said: " : "Rosin: ") + x.answer),
      );
      recentBox.append(item);
    }
    H.fit();
  }
  setInterval(() => {
    if (!panel.hidden) draw();
  }, 30 * SEC);
})();
