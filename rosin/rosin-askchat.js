// rosin-askchat.js - rosin asks chat what they think, reminds viewers they can talk to it straight,
// and follows up on the answers to whatever it just asked (Sheamus, Dec 12: "have rosin ask for viewer
// input and encourage communicating directly with rosin").
// only while he's live with twitch chat on and rosin hosting (main host or solo). load after rosin-host.js.
(() => {
  const B = window.RosinBrain, H = B && B._hooks;
  if (!H || !H.chatterTopics || window.ROSIN_MIRROR) return;
  const store = H.store, MIN = 60000;
  const on = (k) => store.get("askchat." + k, true) !== false;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  const ASK_GAP = 4 * MIN;      // at most one question to chat every few minutes
  const INVITE_GAP = 12 * MIN;  // "talk to me" reminders even less often
  const OPEN_MS = 2.5 * MIN;    // how long answers to a question still count as answers

  const hosting = () => {
    try { return !!(H.host?.lead?.() || B.solo?.hosting?.()); } catch { return false; }
  };
  const live = () => {
    try { const t = H.twitch(); return t.on && t.connected && !!H.streaming?.() && hosting(); } catch { return false; }
  };

  // ideas for the quiet moments. rosin picks one, or something better
  const ASKS = [
    "ask chat to pick between two things for Sheamus to do next (which path, which weapon, which build) and say you'll go with what they pick",
    "ask chat to rate what's on screen right now from 1 to 10, and say you'll judge their ratings",
    "ask chat an either-or question about the game or the stream, short enough to answer in one word",
    "ask chat what they'd do in Sheamus's spot right now",
    "ask chat for a name for something on screen (a pet, a base, a weapon, a rival)",
    "ask chat to settle a small, silly argument you're having with Sheamus",
    "ask chat what they've been up to today, and say you actually want to know",
    "ask chat for their hottest take about the game being played",
  ];
  const INVITES = [
    "remind chat, in your own way, that they can talk to you directly: say \"Rosin\" or @ you and you'll answer them yourself",
    "tell the lurkers they don't have to wait for Sheamus: they can ask you anything, just say your name",
    "invite chat to ask you a question, any question, and say you'll answer whoever asks first",
  ];
  // what counts as an invite once rosin's said it
  const INVITED = /\b(?:@\s?rosin|say (?:my name|rosin)|ask me|talk to me|just say rosin|say ["“]?rosin)/i;

  let askedAt = store.get("askchat.askedAt", 0), invitedAt = store.get("askchat.invitedAt", 0);
  let open = null;   // the last question rosin asked chat: { q, at, answers }

  H.chatterTopics.push(() => {
    if (!live()) return [];
    const now = Date.now(), out = [];
    if (on("ask") && now - askedAt > ASK_GAP) out.push(pick(ASKS), pick(ASKS));
    if (on("invite") && now - invitedAt > INVITE_GAP) out.push(pick(INVITES));
    return out;
  });

  // rosin said something on its own: if it asked chat a question, keep it for the answers
  addEventListener("rosin-spoke-up", (e) => {
    if (!live()) return;
    const said = String(e.detail?.answer || "").replace(/\[[a-z ]+\]\s*/gi, "").trim();
    if (!said) return;
    const now = Date.now();
    if (/\?/.test(said)) {
      open = { q: said.slice(0, 220), at: now, answers: 0 };
      askedAt = now; store.set("askchat.askedAt", now);
    }
    if (INVITED.test(said)) { invitedAt = now; store.set("askchat.invitedAt", now); }
  });
  addEventListener("rosin-chat-answered", () => { if (open) open.answers++; });

  // goes along with chat answers while the question is fresh
  H.chatNotes?.push(() => {
    if (!on("ask") || !open) return "";
    const ago = Date.now() - open.at;
    if (ago > OPEN_MS) { open = null; return ""; }
    const secs = Math.max(5, Math.round(ago / 1000));
    const more = open.answers ? ` You've reacted to ${open.answers} answer${open.answers > 1 ? "s" : ""} already: don't repeat yourself, and if a few agree, say where chat is leaning.` : "";
    return `(You asked chat about ${secs} seconds ago: “${open.q}”. If this line answers it, react to their answer by name, like it matters to you.${more} If it's about something else, just answer it.)`;
  });

  H.extraPrompt.push(() => live() && on("invite")
    ? "When a viewer talks to you directly (says your name or @s you), that's the best part of your day: answer them yourself, by name, and make them glad they did."
    : "");

  // ---------- ⋯ → Settings ----------
  if (!H.check || !H.more) return;
  const head = document.createElement("p");
  head.className = "h-h";
  head.textContent = "Talking with chat";
  const rows = [
    ["ask", "Ask chat for their input (votes, picks, ratings) and react to their answers"],
    ["invite", "Remind viewers they can talk to Rosin directly"],
  ].map(([k, label]) => {
    const [wrap, box] = H.check(label);
    box.checked = on(k);
    box.addEventListener("change", () => { store.set("askchat." + k, box.checked); try { H.syncSettings(); } catch {} });
    return wrap;
  });
  H.more.append(head, ...rows);

  window.RosinAskChat = { open: () => open, reset: () => { open = null; askedAt = 0; invitedAt = 0; } };
})();
