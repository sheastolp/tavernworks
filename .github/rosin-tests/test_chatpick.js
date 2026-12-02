// Rosin's Twitch line picking and conversation memory (rosin/rosin-chatpick.js), no browser needed: node test_chatpick.js
const P = require("../../rosin/rosin-chatpick.js");
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };

let T = 1_000_000;
const clock = () => T;
const bots = new Set(["rosinbot"]);
const p = P.create({ rosinLogins: bots, now: clock });
const L = (user, text, extra = {}) => ({ id: Math.random().toString(36).slice(2), login: user.toLowerCase(), user, text, t: T, at: T, badges: [], ...extra });
const judge = (line, mode = "pick") => { p.heard(line); const j = p.score(line, mode); return { ...line, ...j }; };

// Reactions and someone else's thread are let go; questions, hellos and lines for Rosin aren't.
for (const t of ["lol", "LMAOOO", "gg", "W", "hahaha", "kekw", "true true", "nice"]) ok(judge(L("Amy", t)).skip, `skips "${t}"`);
ok(!judge(L("Amy", "what game is this?")).skip, "answers a question");
ok(!judge(L("Bo", "hey everyone")).skip, "answers a hello");
ok(!judge(L("Cy", "hello", { firstMsg: true })).skip, "answers a first-time hello");
ok(judge(L("Dee", "@Bo yeah I saw that clip last night")).skip, "skips a line aimed at another viewer");
ok(judge(L("Dee", "that was so cool", { replyTo: "bo" })).skip, "skips a Twitch reply to another viewer");
ok(judge(L("Dee", "@rosin what's your favourite ale")).score >= 100, "@rosin is for Rosin");
ok(judge(L("Dee", "rosin, how are you")).score >= 100, "\"rosin, ...\" is for Rosin");
ok(judge(L("Dee", "lol", { replyTo: "rosinbot" })).score >= 100, "a reply to Rosin's own chat account counts even if short");
const bare = judge(L("Eve", "I pressed some rosin today, smells great"));
ok(bare.score < 100 && bare.score >= 40 && !bare.skip, "the word rosin mid-sentence counts less", bare.score);
ok(judge(L("Fay", "hi")).skip === false, "a short hello still counts");
ok(judge(L("Gus", "ok")).skip, "skips 'ok'");
ok(judge(L("Hal", "hello there friend how are you doing", { badges: ["broadcaster"] })).score > 50, "Sheamus counts more");

// Mention mode: only lines for Rosin, or a viewer it's talking with.
ok(judge(L("Ivy", "what game is this?"), "mention").skip, "mention mode skips a question that doesn't name Rosin");
ok(!judge(L("Ivy", "rosin what game is this?"), "mention").skip, "mention mode answers one that does");

// Picking: the best line wins; the 90 s per-viewer wait holds for strangers but not a conversation.
T += 10000;
const lastUser = new Map();
let pending = [judge(L("Amy", "this stream is chill")), judge(L("Bo", "rosin do you like dragons?")), judge(L("Cy", "lol"))].filter((x) => !x.skip);
T += 3000;
let best = p.choose(pending, { lastUser });
ok(best && best.user === "Bo", "picks the line that talks to Rosin", best && best.user);
let g = p.gather(pending, best);
pending = pending.filter((x) => !g.drop.includes(x));
lastUser.set("bo", T);
p.answered(g.line, "[happy] Aye, dragons are grand, long as they stay out of the cellar.", g.earlier, T);
ok(p.talking().includes("Bo"), "Bo is now in a conversation");

// Bo follows up without naming Rosin, 20 s later: answered despite the 90 s wait, with the earlier lines as context.
T += 20000;
const follow = judge(L("Bo", "even the red ones?"));
ok(!follow.skip && follow.convo, "a follow-up without the name still counts", JSON.stringify(follow.reasons));
pending.push(follow);
T += 3000;
best = p.choose(pending, { lastUser });
ok(best && best.user === "Bo", "the follow-up beats a stranger's line", best && best.user);
g = p.gather(pending, best);
let ctx = p.context(g.line, g.earlier, { seen: false });
ok(/Earlier with Bo/.test(ctx) && /dragons/.test(ctx) && /cellar/.test(ctx), "context holds Bo's earlier line and Rosin's answer", ctx);
ok(!/even the red ones/.test(ctx), "context doesn't repeat the line being answered", ctx);
ok(p.context(g.line, g.earlier, { seen: true }) === "", "nothing extra when the model can already see the exchange");
pending = pending.filter((x) => !g.drop.includes(x));
p.answered(g.line, "[laugh] Red ones most of all, friend.", g.earlier, T);

// A stranger still waits out the 90 s.
T += 2000;
pending.push(judge(L("Amy", "what's everyone drinking tonight?")));
lastUser.set("amy", T - 30000);
T += 3000;
ok(p.choose(pending, { lastUser }) === null, "a stranger answered 35 s ago still waits");

// A burst: three quick lines get one answer, with the first two as context.
T += 60000;
pending = [];
pending.push(judge(L("Bo", "ok so")));
T += 800; pending.push(judge(L("Bo", "rosin i have a question")));
T += 900; pending.push(judge(L("Bo", "what's the best tavern snack?")));
T += 500;
ok(p.choose(pending, { lastUser })?.wait === true, "waits while the viewer is still typing");
T += 3000;
best = p.choose(pending, { lastUser });
g = p.gather(pending, best);
ok(g.line.text === "what's the best tavern snack?" && g.earlier.length >= 1, "answers the newest of the burst", g.line.text);
ctx = p.context(g.line, g.earlier, { seen: true });
ok(/also just said/.test(ctx) && /i have a question/.test(ctx), "the earlier lines of the burst ride along", ctx);
ok(g.drop.length === pending.length, "the whole burst leaves the queue");

// Another viewer replying to Bo shows up as context for Bo.
pending = [];
T += 1000;
p.heard(L("Amy", "@Bo pretzels obviously"));
T += 2000;
const q = judge(L("Bo", "rosin settle it, pretzels or nuts?"));
ctx = p.context(q, [], { seen: true });
ok(/Amy/.test(ctx) && /pretzels obviously/.test(ctx), "another viewer's line to Bo goes along", ctx);

// A Twitch reply carries the line it replies to.
const r = L("Cy", "agreed", { replyTo: "amy", replyUser: "Amy", replyBody: "pretzels obviously" });
ctx = p.context(r, [], { seen: true });
ok(/replying to Amy/.test(ctx), "a reply names what it replies to", ctx);

// Conversations end after a few quiet minutes.
T += P.CONVO_MS + 1000;
ok(!p.talking().includes("Bo"), "the conversation ends after a few quiet minutes");
const late = judge(L("Bo", "and another thing"));
ok(!late.convo, "a line after that is a fresh start");

// After many answers in a row, a viewer needs to name Rosin again to jump the queue.
const q2 = P.create({ now: clock });
let line = L("Zed", "rosin hi");
for (let i = 0; i < 7; i++) { q2.answered(line, "[happy] Hi.", [], T); T += 5000; }
const long = q2.score(L("Zed", "and then what happened next"), "pick");
ok(!long.reasons.includes("still talking with Rosin"), "a long turn loses the head start", JSON.stringify(long.reasons));
ok(q2.score(L("Zed", "rosin and then?"), "pick").score >= 170, "naming Rosin keeps it going");

// Answer everyone: nothing is skipped, and a busy chat comes out a few viewers at a time, longest-waiting first.
const a = P.create({ now: clock });
T += 1000;
const many = [];
for (const [u, t] of [["Amy", "lol"], ["Bo", "gg"], ["Cy", "@Amy same"], ["Dee", "hi"], ["Eve", "chill stream"], ["Fin", "W"], ["Bo", "what game?"]]) {
  const l = L(u, t); a.heard(l); const j = a.score(l, "all"); ok(!j.skip, `answer-everyone keeps "${t}"`); many.push({ ...l, ...j }); T += 200;
}
ok(a.batch(many, { max: 4 })?.wait === true, "waits a moment while chat is still typing");
T += 3000;
const b1 = a.batch(many, { max: 4 });
ok(Array.isArray(b1) && b1.length === 4 && b1[0].line.user === "Amy", "four viewers in the first reply, longest-waiting first", JSON.stringify(b1?.map?.((g) => g.line.user)));
const boG = b1.find((g) => g.line.user === "Bo");
ok(boG && boG.line.text === "what game?" && boG.earlier.length === 1, "Bo's two lines go together");
const rest = many.filter((x) => !b1.flatMap((g) => g.drop).includes(x));
const b2 = a.batch(rest, { max: 4 });
ok(Array.isArray(b2) && b2.map((g) => g.line.user).join() === "Eve,Fin", "the rest come next, none dropped", JSON.stringify(b2?.map?.((g) => g.line.user)));

// Game answers: sudoku moves are tallied, not answered one by one; a lone guess counts once a second viewer guesses.
for (const [t, k] of [["B7 4", "sudoku"], ["b74", "sudoku"], ["B7=4", "sudoku"], ["c3 1, d4 2", "sudoku"], ["A1A3?67", "sudoku"], ["!b7 4", "sudoku"],
  ["e4", "move"], ["Nf3", "move"], ["exd5", "move"], ["O-O", "move"], ["e2e4", "move"], ["Qxe7+", "move"], ["B7", "move"], ["J10", "move"],
  ["7", "vote"], ["b", "vote"], ["up up left", "vote"], ["a b start", "vote"], ["left 3", "vote"]])
  ok(P.gameKind(t)?.kind === k, `"${t}" is a game answer (${k})`, JSON.stringify(P.gameKind(t)));
for (const t of ["B7 4 lol nice", "hello", "what about B7?", "gg", "be", "bro", "dad", "good game", "up for it?", "lol"]) ok(!P.gameKind(t), `"${t}" is normal chat`, JSON.stringify(P.gameKind(t)));
// Dice are GuildScribe's.
for (const t of ["!roll 2d6", "roll", "roll for initiative", "rolled a 17", "rolled a nat 20", "nat 20 lets go", "2d6+3", "d20", "crit fail lmao"]) ok(P.isDice(t), `"${t}" is a dice roll`);
ok(P.gameKind("d4 2, e5 6")?.kind === "sudoku" && P.gameKind("d4 2, e5 6").moves.length === 2, "a sudoku move on D4 stays a move, not a die");
for (const t of ["I rolled my eyes", "rolling down the hill", "r u ok", "dad", "B7 4", "random thought"]) ok(!P.isDice(t), `"${t}" isn't a dice roll`);
const gp = P.create({ now: clock });
T += 1000;
const G = (u, t) => gp.gameLine(L(u, t));
ok(G("Amy", "B7 4") && G("Bo", "b7 5") && G("Amy", "c3 1, d4 2") && G("Cy", "A1A3?67"), "sudoku moves are game lines");
ok(G("Dee", "hello") === null, "a normal line isn't");
ok(gp.gameSummary()?.wait === true, "the summary waits a little first");
T += 26000;
let sum = gp.gameSummary();
ok(sum && !sum.wait && /3 viewers played 4 sudoku moves and 1 pencil note: Amy 3, Bo 1\b/.test(sum.text) && !/Cy 0/.test(sum.text), "one summary: how many played, who played most", sum && sum.text);
ok(/2 went for B7 with different numbers/.test(sum.text), "a cell several went for is mentioned", sum.text);
ok(gp.gameSummary() === null, "nothing left after the summary");
ok(G("Eve", "7") === null, "one lone number is normal chat");
const pulledRes = G("Fin", "9");
ok(pulledRes && pulledRes.pulled.length === 1, "a second viewer answering makes both game answers", JSON.stringify(pulledRes));
ok(G("Gus", "9") && G("Eve", "9"), "more guesses count while the game is on");
T += 61000;
sum = gp.gameSummary();
ok(sum && /3 viewers answered 4 times, most often “9” \(3 times\)/.test(sum.text), "votes are summed up too", sum && sum.text);
const chess = P.create({ now: clock });
for (const [u, t] of [["Amy", "e4"], ["Bo", "Nf3"], ["Amy", "exd5"]]) chess.gameLine(L(u, t));
T += 61000;
const cs = chess.gameSummary();
ok(cs && /2 viewers called 3 moves: Amy 2, Bo 1/.test(cs.text), "board moves are summed up", cs && cs.text);
const busyG = P.create({ now: clock });
for (let i = 0; i < 30; i++) { busyG.gameLine(L("V" + (i % 7), "a" + ((i % 9) + 1) + " 3")); T += 2000; }
const busyS = busyG.gameSummary();
ok(busyS && !busyS.wait && /7 viewers played 30 sudoku moves/.test(busyS.text), "a nonstop game still gets summed up within a minute", JSON.stringify(busyS));

// A viewer who asks to be left alone: forget() drops their conversation, their lines in recent chat and their game answers.
{
  const q = P.create({ rosinLogins: bots, now: clock });
  T += 600000;
  const a = L("Quinn", "rosin how are you"); q.heard(a); q.answered(a, "[happy] Grand, friend.");
  q.heard(L("Ola", "@quinn nice one"));
  q.gameLine(L("Quinn", "a1 5")); q.gameLine(L("Ola", "b2 3"));
  ok(q.inConvo("quinn"), "before: Rosin is talking with Quinn");
  q.forget("Quinn");
  ok(!q.inConvo("quinn") && !q.talking().includes("Quinn"), "after forget(): the conversation is gone");
  const ctx = q.context(L("Ola", "rosin what do you think"), []);
  ok(!/Quinn: /.test(ctx), "Quinn's lines aren't in the chat context any more", ctx);
  T += 60000;
  const g = q.gameSummary();
  ok(g && !g.wait && !/Quinn/.test(g.text) && g.players.every((x) => x.login !== "quinn") && /Ola/.test(g.text), "and Quinn isn't in the game summary", JSON.stringify(g));
}

// Names: shorter only where the handle shows a clean cut (tags, filler, numbers, decorations, "the"/"of"),
// never cut inside a word or made up; anything else is the full name as written.
for (const [h, n] of [
  // clean cuts
  ["ChristopherPlays_TV", "Christopher"], ["christopher_92", "Christopher"], ["Mike_420", "Mike"], ["Bob123", "Bob"], ["KaitoTV", "Kaito"],
  ["TTV_Ryu", "Ryu"], ["ttvdragon", "Dragon"], ["TTV_Bluefire", "Bluefire"], ["ItsMeMario", "Mario"], ["the_real_jenny", "Jenny"],
  ["Sam_the_Brave", "Sam"], ["TimTheTatman", "Tim"], ["AngelOfDarkness_x", "Angel"], ["xX_Sniper_Xx", "Sniper"], ["Xx_Ghost", "Ghost"],
  ["Nova__", "Nova"], ["Max_x", "Max"], ["sir_reginald_iii", "Sir Reginald"], ["BigBossGamingTV", "Big Boss"], ["MrBeast6000", "Mr Beast"],
  // the whole name, just spaced so it's said right
  ["DragonFire_99", "Dragon Fire"], ["MaxPower", "Max Power"], ["ShadowHunter", "Shadow Hunter"], ["xXDarkSlayerXx", "Dark Slayer"],
  ["LuckyCharms777", "Lucky Charms"], ["DrDisrespect", "Dr Disrespect"], ["Rad_Dad", "Rad Dad"], ["the_dude", "The Dude"], ["Dex-Terra", "Dex Terra"],
  ["DNA_Hunter", "DNA Hunter"], ["NoobMaster69", "Noob Master"],
  // no clean cut: as written
  ["christopherplays", "christopherplays"], ["Alexander", "Alexander"], ["theodore", "theodore"], ["radrabbit", "radrabbit"], ["strac", "strac"],
  ["pokimane", "pokimane"], ["summit1g", "summit1g"], ["k1ng_Arthur", "k1ng_Arthur"], ["l33tH4x0r", "l33tH4x0r"], ["xQc", "xQc"], ["Jo", "Jo"],
  ["Ryu", "Ryu"], ["Ninja", "Ninja"], ["Kaito", "Kaito"], ["Xavier", "Xavier"], ["Xander", "Xander"], ["Maxx", "Maxx"], ["MILKWAY", "MILKWAY"],
  ["itsjustme", "itsjustme"], ["ThePlays", "ThePlays"], ["OfTheNight", "OfTheNight"], ["TwitchPlaysPokemon", "TwitchPlaysPokemon"],
  ["x_x", "x_x"], ["42069", "42069"], ["GG", "GG"], ["JoséRivera", "JoséRivera"], ["はるか", "はるか"]])
  ok(P.nickname(h) === n, `"${h}" is called "${n}"`, P.nickname(h));
// Whatever comes out, every letter of it is in the handle, in order: nothing invented.
for (const h of ["ChristopherPlays_TV", "xXDarkSlayerXx", "Sam_the_Brave", "BigBossGamingTV", "MrBeast6000", "LuckyCharms777", "the_real_jenny"]) {
  const n = P.nickname(h).replace(/\s+/g, "").toLowerCase(), src = h.toLowerCase();
  let i = 0; for (const c of src) if (c === n[i]) i++;
  ok(i === n.length && src.includes(n.slice(0, 3)), `"${h}" → "${P.nickname(h)}" uses only the handle's own letters`);
}
ok(P.nickname("ChristopherPlays_TV") === P.nickname("ChristopherPlays_TV"), "the same handle always gets the same nickname");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
