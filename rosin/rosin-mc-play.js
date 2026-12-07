/* rosin-mc-play.js: Rosin plays Minecraft as its own player, with its own commentary (load after rosin-sync.js).
 *
 * Sheamus, Dec 6: "I want rosin to be able to play minecraft on stream. With its own commentary", then "I want it to play
 * bedrock". Rosin's body is a player that the laptop's gate runs (local-ai/gate/minecraft/bedrock.mjs for Bedrock, the
 * default, or player.mjs for Java; "Rosin plays Minecraft" in the gate's README): it joins the Bedrock server, Realm or
 * friend's world Sheamus picks like any other player, over the network. Nothing on his PC or in his game is opened,
 * read or changed. It keeps playing by itself (chops, crafts, mines, hunts, explores, fights back, sleeps).
 *
 * This page is Rosin's voice for it:
 *   - what happens in Rosin's game (it got hit, killed a zombie, found diamonds, died, night fell, a player typed in
 *     game chat) arrives in /api/sync. One of Sheamus's devices claims each batch through the gate, and that one says a
 *     short line of commentary about it, in Rosin's own voice and persona. How often: ⋯ → Stream → Minecraft.
 *   - Rosin picks what to do next itself (the minecraft_play tool, also in quiet moments), or when Sheamus asks
 *     ("Rosin, go mine some diamonds"). Viewers can suggest; only Sheamus's own words from chat run it.
 *   - every reply knows what Rosin is doing in the game, and talk about Minecraft gets the whole picture.
 *   - "Rosin, play Minecraft" / "Rosin, stop playing Minecraft" switch it on and off.
 * Rosin's player is ArchScarf, its own Microsoft account (Sheamus, Dec 7: "Rosin should be planned to use ArchScarf for
 * minecraft. I want to be able to stream the minecraft gameplay from archscarf").
 * The stream view is overlays/minecraft.html (the game through ArchScarf's eyes in 3D, Bedrock or Java, or from just
 * behind it, plus its hearts and what it's doing), copied from the panel with the stage pass, like the other OBS pages.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const OBSVIEW = !!R.OBS || H.device?.() === "obs";
  if (OBSVIEW) return;
  const store = H.store, SEC = 1000, MIN = 60 * SEC, GATE = H.GATE;
  const SITE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin) ? location.origin : "https://tavernworks.dev";
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const me = (() => { let id = sessionStorage.getItem("rosin.mcId"); if (!id) { id = Math.random().toString(36).slice(2, 10); sessionStorage.setItem("rosin.mcId", id); } return `${H.device?.() || "device"}-${id}`; })();

  // ---------- talking to the laptop ----------
  async function call(method, path, body) {
    const r = await fetch(GATE + path, H.gopts({ method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: H.timeout(15 * SEC), cache: "no-store" }));
    if (r.status === 404) throw new Error("The laptop's gate needs its update for this (see the steps in ⋯ → Stream → Minecraft).");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "The laptop said no (" + r.status + ").");
    return j;
  }
  let filled = false;
  const M = { now: null, state: null, stateAt: 0, seen: -1, pending: [], lastSpokeAt: 0, trying: false, firstAt: 0 };
  const on = () => !!M.now?.on;
  const up = () => !!(M.now?.on && M.now?.up);
  async function look() {
    try { const j = await call("GET", "/api/mcplay"); M.now = j.now; M.state = j.state; M.stateAt = Date.now(); if (!filled) fill(j.settings); draw(); return j; }
    catch (e) { return null; }
  }
  const fresh = () => M.state && Date.now() - M.stateAt < 20 * SEC ? M.state : null;
  window.addEventListener("rosin-sync-state", (e) => {
    const m = e.detail?.mcplay;
    if (!m) return;
    const was = M.now;
    M.now = m;
    if (M.seen < 0) M.seen = m.last;                                 // what happened before this page opened is old news
    if (m.last < M.seen) M.seen = m.last;                            // the laptop restarted
    for (const ev of m.events || []) if (ev.n > M.seen && !M.pending.some((p) => p.n === ev.n)) M.pending.push(ev);
    M.seen = Math.max(M.seen, m.last);
    if (M.pending.length > 30) M.pending.splice(0, M.pending.length - 30);
    if (!was || was.up !== m.up || was.doing?.what !== m.doing?.what) look();
    draw();
  });

  // ---------- commentary ----------
  // How chatty: quiet speaks up only for big moments; chatty about most things.
  // Each line is one reply from the AI on the laptop, so even "Most things" leaves it room to breathe.
  const PACE = { quiet: { gap: 60 * SEC, wait: 2 * MIN }, normal: { gap: 30 * SEC, wait: 45 * SEC }, chatty: { gap: 10 * SEC, wait: 12 * SEC } };
  const pace = () => PACE[M.now?.chatty] || PACE.normal;
  const SKIP = new Set(["said", "doing", "player"]);
  const worth = (e) => !SKIP.has(e.kind) && (e.big || !["hurt", "time", "weather", "ate", "hungry"].includes(e.kind) || M.now?.chatty === "chatty");
  function cueFor(list) {
    const s = fresh(), n = M.now || {};
    const lines = list.map((e) => e.kind === "chat" && e.who ? `${e.who} typed in the game's chat: "${String(e.text).replace(/^.*?:\s*/, "").slice(0, 160)}"` : e.text);
    const now = s ? `Right now you're ${s.doing?.label || "looking around"}, health ${s.health}/20, food ${s.food}/20, it's ${s.time}${s.dim && s.dim !== "overworld" ? " in the " + s.dim : ""}${s.items?.length ? ", carrying " + s.items.slice(0, 4).join(", ") : ""}.` : n.doing ? `Right now you're ${n.doing.label}.` : "";
    return "This isn't from anyone in chat: the app is telling you what just happened in the Minecraft game you're playing yourself, as your own player " +
      `(${n.name || "Rosin"}): ${lines.join("; ")}. ${now} ` +
      "Give your own live commentary on it as the one playing: one or two short sentences, starting with a face tag, in your voice, with a reaction or a joke that fits. " +
      "Don't list your stats. If someone typed to you in the game's chat, you can answer them with minecraft_play (action say). If it fits, pick what to do next with minecraft_play.";
  }
  async function claim(upto) {
    try { return (await call("POST", "/api/mcplay/claim", { upto, from: me })).ok === true; } catch { return false; }
  }
  H.tick(2 * SEC, async () => {
    if (!up()) { M.pending = []; return; }
    const list = M.pending.filter(worth);
    if (!list.length) { if (M.pending.length && Date.now() - M.pending[M.pending.length - 1].at > 2 * MIN) M.pending = []; return; }
    if (M.trying || !H.ready() || H.busy()) return;
    const p = pace(), big = list.some((e) => e.big), oldest = Date.now() - list[0].at;
    const since = Date.now() - M.lastSpokeAt;
    if (big ? since < Math.min(p.gap, 6 * SEC) : (since < p.gap || oldest < 4 * SEC)) return;
    if (!big && oldest < p.wait && list.length < 3) return;   // small things wait a while, so a few make one line
    // The device that answers Twitch chat goes first; another one steps in after a few seconds if nobody did.
    if (H.answerHere && !H.answerHere() && oldest < 8 * SEC) return;
    const upto = list[list.length - 1].n;
    M.trying = true;
    try {
      if (!(await claim(upto))) { M.pending = M.pending.filter((e) => e.n > (M.now?.claim?.upto || upto)); return; }
      const batch = list.slice(-4);
      M.pending = M.pending.filter((e) => e.n > upto);
      if (await H.speakUp(cueFor(batch))) M.lastSpokeAt = Date.now();
    } catch {} finally { M.trying = false; }
  });

  // ---------- Rosin choosing what to do ----------
  const ACTIONS = ["wood", "tools", "mine", "hunt", "fight", "explore", "follow", "come", "sleep", "stay", "stop", "autopilot_on", "autopilot_off", "say"];
  const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  const reaches = () => !H.gateHas || H.gateHas("minecraft");
  async function play(a) {
    if (!up()) return "Error: you're not in the Minecraft world right now. Don't say you did anything in it.";
    const x = String(a.action || "").toLowerCase();
    if (!ACTIONS.includes(x)) return "Error: unknown action " + x;
    const body = { by: "rosin" };
    if (x === "say") { body.what = "chat"; body.text = String(a.text || "").slice(0, 200); }
    else if (x.startsWith("autopilot")) { body.what = "auto"; body.on = x === "autopilot_on"; }
    else { body.what = x; if (a.target) body.target = String(a.target).slice(0, 40); }
    try { await call("POST", "/api/mcplay/do", body); }
    catch (e) { return "Error: " + e.message; }
    setTimeout(look, 1500);
    if (x === "say") return "Typed it in the game's chat.";
    if (x.startsWith("autopilot")) return x === "autopilot_on" ? "You'll keep picking things to do by yourself." : "You'll only do what you or Sheamus pick now.";
    return `Started: ${x}${body.target ? " " + body.target : ""}. The app will tell you how it goes.`;
  }
  H.extraTools.push({ on: () => up() && reaches(), idleOk: true,
    def: fn("minecraft_play", "Pick what you do next in the Minecraft game you're playing as your own player: chop wood, make tools, mine (ores if you can), hunt for food, fight mobs, explore, follow or come to a player (target: their name), sleep in a bed, stay put, stop, keep playing by yourself or not (autopilot), or say something in the game's chat.",
      { action: { type: "string", description: "What to do", enum: ACTIONS }, target: { type: "string", description: "A player's name (follow, come), an animal (hunt) or how many logs (wood)" },
        text: { type: "string", description: "For say: the words to type in the game's chat, no commands, no emoji" } }, ["action"]),
    run: (a) => play(a) });
  H.extraPrompt.push(() => !up() ? "" : [
    `You're playing Minecraft right now as your own player, gamertag ${M.now?.name || "ArchScarf"}, on Sheamus's server: your own body in the game, not his. Players see you as ${M.now?.name || "ArchScarf"}; that's you. You keep playing by yourself between lines, and the stream shows the game through your eyes.`,
    reaches() ? "With minecraft_play you pick what to do next when you want to or when Sheamus asks. Only say you did something in the game when a tool result or the app's note says so; you can't type commands." : "You can't pick what to do in the game right now (the laptop's gate needs its update), so don't say you will.",
    "Viewers can suggest what you do; you decide. Sheamus plays too, on his own.",
  ].join(" "));
  H.turnBits?.push(() => {
    if (!up()) return "";
    const s = fresh(), d = s?.doing?.label || M.now?.doing?.label;
    return `playing Minecraft as your own player${d ? ": " + d : ""}${s ? `, health ${s.health}/20, food ${s.food}/20` : ""}`;
  });
  const MCY = /\b(minecraft|mine|mining|diamonds?|creeper|zombie|skeleton|craft\w*|pickaxe|sword|build\w*|world|chop\w*|hunt\w*|mob|mobs|nether|bed|block|blocks)\b/i;
  H.extraContext?.push(async (text) => {
    if (!on() || !MCY.test(String(text || ""))) return "";
    if (!up()) return `[App: Minecraft]\nYou're not in the game right now${M.now?.why ? " (" + M.now.why + ")" : ""}. Don't say you're doing anything in it.`;
    await look();
    const s = fresh();
    if (!s) return "";
    const bits = [
      `You're ${s.doing?.label || "looking around"}${s.auto ? " (picking your own next thing)" : ""}.`,
      `Health ${s.health}/20, food ${s.food}/20, level ${s.level}, ${s.time}${s.rain ? ", raining" : ""}, ${s.dim}${s.biome ? ", " + s.biome : ""}.`,
      s.held ? `Holding ${s.held}.` : "", s.items?.length ? `Carrying ${s.items.join(", ")}.` : "Carrying nothing worth mentioning.",
      s.pickaxe ? `Best pickaxe: ${s.pickaxe}.` : "No pickaxe yet.",
      s.near?.length ? `Near you: ${s.near.map((x) => `${x.name}${x.hostile ? " (hostile)" : ""} ${x.d} blocks away`).join(", ")}.` : "",
      s.players?.length ? `Other players in the world: ${s.players.join(", ")}.` : "No other players in the world.",
      `This session: ${s.kills} kills, ${s.deaths} deaths.`,
    ].filter(Boolean);
    return "[App: Rosin's own Minecraft game, checked just now]\n" + bits.join(" ");
  });

  // ---------- quick words (his own) ----------
  const clean = (text) => String(text || "").toLowerCase().replace(/^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?/, "").replace(/[.!?\s]+$/, "").trim();
  const START = /^(?:(?:go |can you |could you |let'?s |start |come )?(?:play|playing|join|hop (?:on|in)(?:to)?|get on) (?:some )?minecraft(?: with me| now)?(?: please)?)$/;
  const STOP = /^(?:stop|quit|leave|done) (?:playing )?minecraft$|^(?:log off|leave|quit) (?:the )?(?:minecraft )?(?:server|world)$/;
  H.instant?.push(async (text) => {
    const t = clean(text);
    if (!START.test(t) && !STOP.test(t)) return null;
    const goOn = START.test(t);
    try {
      const j = await call("POST", "/api/mcplay/settings", { on: goOn });
      M.now = j.now; draw();
      const needsHost = j.settings.edition === "java" || (j.settings.join || "server") === "server";
      if (goOn && needsHost && !j.settings.host) return { reply: "", status: "Add the Minecraft server under ⋯ → Stream → Minecraft first.", bad: true };
      return { reply: goOn ? "[excited] Joining the world now." : "[calm] Logging off.", status: goOn ? "Rosin is joining the Minecraft world." : "Rosin left the Minecraft world." };
    } catch (e) { return { reply: "", status: e.message, bad: true }; }
  });
  H.instantTest?.push((text) => { const t = clean(text); return START.test(t) || STOP.test(t); });

  // ---------- ⋯ → Stream → Minecraft ----------
  const controls = document.getElementById("controls");
  const panel = el("div", "tray"); panel.id = "mcplay"; panel.hidden = true; panel.setAttribute("aria-label", "Rosin plays Minecraft");
  controls.insertBefore(panel, document.getElementById("say"));
  const openBtn = el("button", "", "Rosin's Minecraft"); openBtn.type = "button"; openBtn.id = "btn-mcplay";
  openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "mcplay");
  H.quick.append(openBtn);
  function openPanel(open) {
    panel.hidden = !open; openBtn.setAttribute("aria-expanded", String(open));
    if (open) for (const n of controls.querySelectorAll(".tray")) {
      if (n === panel || n.id === "more" || n.hidden) continue;
      n.hidden = true; document.querySelectorAll(`[aria-controls="${n.id}"]`).forEach((b) => b.setAttribute("aria-expanded", "false"));
    }
    if (open) { look(); loadPass(); }
    draw(); H.fit();
  }
  openBtn.addEventListener("click", () => openPanel(panel.hidden));
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[aria-controls]");
    if (b && b !== openBtn && !panel.hidden && !["more", "mcplay"].includes(b.getAttribute("aria-controls"))) openPanel(false);
  }, true);

  const head = el("p", "mp-h", "Rosin plays Minecraft as its own player in your world, and talks about what happens.");
  const nowP = el("p", "mp-now"); nowP.setAttribute("aria-live", "polite");
  const codeP = el("p", "mp-code"); codeP.hidden = true;
  const [onBox, onChk] = H.check("Rosin plays");
  const acts = el("div", "mp-acts");
  const ACT_BTNS = [["Wood", "wood"], ["Tools", "tools"], ["Mine", "mine"], ["Hunt", "hunt"], ["Explore", "explore"], ["Come to me", "come"], ["Stay", "stay"]].map(([label, what]) => {
    const b = el("button", "", label); b.type = "button";
    b.addEventListener("click", async () => {
      b.disabled = true;
      const body = { what, by: "Sheamus" };
      if (what === "come") body.target = store.get("mcplay.me", "");
      try { await call("POST", "/api/mcplay/do", body); R.status("Rosin: " + label.toLowerCase() + "."); } catch (e) { R.status(e.message, true); }
      b.disabled = false; setTimeout(look, 1500);
    });
    acts.append(b); return b;
  });
  const [autoBox, autoChk] = H.check("Rosin picks what to do by itself");
  const paceSel = el("select"); for (const [v, t] of [["quiet", "Only big moments"], ["normal", "Now and then"], ["chatty", "Most things"]]) paceSel.append(new Option(t, v));
  const paceF = H.field("Commentary", paceSel);
  const setH = el("p", "mp-h", "Where Rosin plays");
  const edSel = el("select"); for (const [v, t] of [["bedrock", "Bedrock"], ["java", "Java"]]) edSel.append(new Option(t, v));
  const joinSel = el("select"); for (const [v, t] of [["server", "A Bedrock server"], ["realm", "Your Realm"], ["friend", "Your world, as your friend"]]) joinSel.append(new Option(t, v));
  const realmIn = Object.assign(el("input"), { type: "text", placeholder: "The Realm's name, or its invite link", autocomplete: "off", spellcheck: false, autocapitalize: "off", enterKeyHint: "next", maxLength: 80 });
  const friendIn = Object.assign(el("input"), { type: "text", placeholder: "Your gamertag", autocomplete: "off", spellcheck: false, autocapitalize: "off", enterKeyHint: "next", maxLength: 32 });
  const acctP = el("p", "mp-dim", "Rosin plays as ArchScarf, its own Microsoft account, which needs Minecraft. The first time, a code shows here to enter at microsoft.com/link: sign in there as ArchScarf.");
  const whoP = el("p", "mp-dim"); whoP.hidden = true; whoP.setAttribute("role", "status");
  const hostIn = Object.assign(el("input"), { type: "text", placeholder: "Server address, like 100.64.0.5 or mc.example.com", autocomplete: "off", spellcheck: false, autocapitalize: "off", enterKeyHint: "next" });
  const nameIn = Object.assign(el("input"), { type: "text", placeholder: "ArchScarf", autocomplete: "off", spellcheck: false, autocapitalize: "off", enterKeyHint: "next", maxLength: 16 });
  const meIn = Object.assign(el("input"), { type: "text", placeholder: "Your gamertag (for Come to me)", autocomplete: "off", spellcheck: false, autocapitalize: "off", enterKeyHint: "done", maxLength: 32 });
  const authSel = el("select"); for (const [v, t] of [["microsoft", "ArchScarf, Rosin's Microsoft account"], ["offline", "No sign-in (your own private server)"]]) authSel.append(new Option(t, v));
  const viewSel = el("select"); for (const [v, t] of [["first", "Through Rosin's eyes"], ["third", "From behind Rosin"]]) viewSel.append(new Option(t, v));
  const verIn = Object.assign(el("input"), { type: "text", placeholder: "Version (empty: picks it by itself)", autocomplete: "off", spellcheck: false, autocapitalize: "off", inputMode: "decimal" });
  const saveBtn = el("button", "mp-primary", "Save"); saveBtn.type = "button";
  const noteP = el("p", "mp-dim"); noteP.setAttribute("aria-live", "polite");
  const obsH = el("p", "mp-h", "On stream");
  const obsP = el("p", "mp-dim");
  const copyBtn = el("button", "", "Copy the Minecraft link"); copyBtn.type = "button";
  const linkBox = Object.assign(el("textarea"), { readOnly: true, rows: 2, spellcheck: false }); linkBox.hidden = true; linkBox.setAttribute("aria-label", "Minecraft link for OBS");
  const closeBtn = el("button", "", "Close"); closeBtn.type = "button";
  const F = { ed: H.field("Game", edSel), join: H.field("Join", joinSel), host: H.field("Server", hostIn), realm: H.field("Realm", realmIn),
    friend: H.field("Your gamertag", friendIn), name: H.field("Rosin's name in the game", nameIn), auth: H.field("Sign-in", authSel),
    view: H.field("Stream view", viewSel), ver: H.field("Version", verIn), me: H.field("You in the game", meIn) };
  panel.append(head, nowP, codeP, whoP, onBox, acts, autoBox, paceF, setH, F.ed, F.join, F.host, F.realm, F.friend, acctP, F.name, F.auth,
    F.view, F.ver, F.me, saveBtn, noteP, obsH, obsP, copyBtn, linkBox, closeBtn);
  // Only the fields that matter for what's picked: a Realm or a friend's world signs in with Rosin's own account.
  function shape() {
    const bed = edSel.value !== "java", how = bed ? joinSel.value : "server";
    F.join.hidden = !bed; F.host.hidden = how !== "server"; F.realm.hidden = how !== "realm"; F.friend.hidden = how !== "friend";
    acctP.hidden = how === "server" && authSel.value !== "microsoft"; F.auth.hidden = how !== "server"; F.name.hidden = how !== "server" || authSel.value === "microsoft";
    hostIn.placeholder = bed ? "Server address, like 100.64.0.5 or play.example.com" : "Server address, like 100.64.0.5 or mc.example.com";
    obsP.textContent = "Add the Minecraft link to OBS as a Browser Source (1280 x 720): the game as " + (authSel.value === "microsoft" || how !== "server" ? "ArchScarf" : "Rosin") + " sees it, in 3D, with its hearts and what it's doing.";
    H.fit();
  }
  edSel.addEventListener("change", shape); joinSel.addEventListener("change", shape); authSel.addEventListener("change", shape);
  shape();
  for (const i of [hostIn, nameIn, meIn, verIn, realmIn, friendIn]) i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
  meIn.value = store.get("mcplay.me", "");
  async function save(extra = {}) {
    store.set("mcplay.me", meIn.value.trim());
    saveBtn.disabled = true; noteP.textContent = "Saving…";
    try {
      const body = { edition: edSel.value, join: joinSel.value, realm: realmIn.value.trim(), friend: friendIn.value.trim(), host: hostIn.value.trim(),
        name: nameIn.value.trim() || "ArchScarf", auth: authSel.value, view: viewSel.value, version: verIn.value.trim(), ...extra };
      if (edSel.value !== "java" && joinSel.value === "friend" && !body.friend && meIn.value.trim()) body.friend = meIn.value.trim();
      const j = await call("POST", "/api/mcplay/settings", body);
      M.now = j.now; noteP.textContent = "Saved."; fill(j.settings);
    } catch (e) { noteP.textContent = e.message; }
    saveBtn.disabled = false; draw();
  }
  saveBtn.addEventListener("click", () => save());
  onChk.addEventListener("change", async () => {
    try { const j = await call("POST", "/api/mcplay/settings", { on: onChk.checked }); M.now = j.now; } catch (e) { R.status(e.message, true); onChk.checked = !onChk.checked; }
    draw();
  });
  autoChk.addEventListener("change", async () => { try { await call("POST", "/api/mcplay/settings", { auto: autoChk.checked }); look(); } catch (e) { R.status(e.message, true); } });
  paceSel.addEventListener("change", async () => { try { await call("POST", "/api/mcplay/settings", { chatty: paceSel.value }); look(); } catch (e) { R.status(e.message, true); } });
  function fill(s) {
    if (!s) return;
    filled = true;
    const usual = s.edition === "java" ? 25565 : 19132;
    edSel.value = s.edition === "java" ? "java" : "bedrock"; joinSel.value = s.join || "server";
    if (document.activeElement !== hostIn) hostIn.value = s.host ? s.host + (s.port && s.port !== usual ? ":" + s.port : "") : "";
    if (document.activeElement !== realmIn) realmIn.value = s.realm || "";
    if (document.activeElement !== friendIn) friendIn.value = s.friend || "";
    if (document.activeElement !== nameIn) nameIn.value = s.name || "ArchScarf";
    if (document.activeElement !== verIn) verIn.value = s.version || "";
    authSel.value = s.auth === "offline" ? "offline" : "microsoft"; viewSel.value = s.view || "first";
    shape();
  }
  let pass = "";
  async function loadPass() { if (pass) return; try { pass = (await call("POST", "/api/stage/pass", {})).pass || ""; } catch {} }
  const link = () => pass ? `${SITE}/overlays/minecraft.html#stage=${pass}` : "";
  copyBtn.addEventListener("click", async () => {
    await loadPass();
    if (!pass) { noteP.textContent = "Couldn't get the stage pass from the laptop."; return; }
    if (await H.copy(link())) { copyBtn.textContent = "Copied"; setTimeout(() => { copyBtn.textContent = "Copy the Minecraft link"; }, 1800); }
    else { linkBox.hidden = false; linkBox.value = link(); linkBox.focus(); linkBox.select(); noteP.textContent = "This app wouldn't copy it. Select it in the box."; }
  });
  closeBtn.addEventListener("click", () => { openPanel(false); openBtn.focus(); });
  function stateLine() {
    const n = M.now;
    if (!n) return "Checking with the laptop…";
    if (!n.installed && n.on) return "The Minecraft player isn't installed on the laptop yet. The steps are on the Local AI page, under Rosin plays Minecraft.";
    if (!n.on) return "Rosin isn't playing. Tick Rosin plays to have it join your world.";
    if (!n.up) return n.why || "Joining…";
    const s = fresh();
    return `In ${n.server} as ${n.name}: ${n.doing?.label || "looking around"}.` + (s ? ` Health ${s.health}/20, food ${s.food}/20.` : "");
  }
  function draw() {
    if (panel.hidden) return;
    const n = M.now;
    nowP.textContent = stateLine();
    const c = n?.code && n.code.until > Date.now() ? n.code : null;
    codeP.hidden = !c;
    if (c) codeP.textContent = `Sign Rosin's Microsoft account in: on any device, open microsoft.com/link and enter ${c.code}. Sign in as ArchScarf, Rosin's own account, not yours.`;
    const other = n?.signedInAs && n.gamertag && n.signedInAs.toLowerCase() !== n.gamertag.toLowerCase() ? n.signedInAs : "";
    whoP.hidden = !other;
    if (other) whoP.textContent = `Rosin is signed in as ${other}, not ${n.gamertag}. To switch, delete minecraft-signin in the gate's state folder on the laptop, then untick and tick Rosin plays to sign in again as ${n.gamertag}.`;
    onChk.checked = !!n?.on;
    autoChk.checked = n ? n.auto !== false : true;
    paceSel.value = n?.chatty || "normal";
    for (const b of ACT_BTNS) b.disabled = !up();
    acts.hidden = autoBox.hidden = !up();
    H.fit();
  }
  H.tick(3 * SEC, () => { if (!panel.hidden) { if (up() && Date.now() - M.stateAt > 3 * SEC) look(); else draw(); } });
  B.mcPlay = { state: () => ({ now: M.now, state: fresh(), pending: M.pending.slice(), seen: M.seen, lastSpokeAt: M.lastSpokeAt }), play, look, _cue: cueFor };
})();
