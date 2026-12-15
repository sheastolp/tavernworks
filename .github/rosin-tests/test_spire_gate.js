// Rosin plays Slay the Spire (local-ai/gate/server.mjs, "Rosin plays Slay the Spire", and local-ai/gate/spire/rosin-spire.mjs).
// A stand-in for the game here speaks CommunicationMod's protocol (JSON states in, commands out) to Rosin's real bridge,
// which passes them to a real gate. The stand-in checks every command like the game would.
//  - the bridge needs the spire pass (a wrong one is refused); the settings need the laptop key and refuse bad values
//  - switched off, the gate makes no moves; switched on, it starts a run as the character picked
//  - a whole short run: Neow, the map, a fight (cards played on real targets, the turn ended), the rewards, a card pick,
//    a campfire, an elite that kills Rosin, the game over screen, and back to the menu, with no command the game refuses
//  - a big choice (the card reward) waits for Rosin's page: spire_play's pick, by name, is the card that's taken
//  - what happens reaches every device in /api/sync (start, fight, won, card, died), with one device claiming each batch
// Run: node test_spire_gate.js
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 18991, KEY = "testkey1234567890", G = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 800))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spire-"));
const state = path.join(dir, "state"); fs.mkdirSync(state);
let gate = null, bridge = null, log = "";
process.on("exit", () => { for (const p of [gate, bridge]) try { p && p.kill("SIGKILL"); } catch {} });
const H = (extra = {}) => ({ "Content-Type": "application/json", "X-Gate-Key": KEY, ...extra });
async function post(p, body, headers = H()) { const r = await fetch(G + p, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function get(p, headers = { "X-Gate-Key": KEY }) { const r = await fetch(G + p, { headers }); return { status: r.status, j: await r.json().catch(() => ({})) }; }
async function until(fn, ms = 30000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(200); } return null; }

const { T, g, msg, card, STRIKE, DEFEND, BASH, startGame } = require("./spire_fake_game.js");

(async () => {
  try {
    gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...process.env,
      GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off",
      GATE_SPIRE_THINK_MS: "2500", GATE_SPIRE_OVER_MS: "0" }, stdio: ["ignore", "pipe", "pipe"] });
    gate.stdout.on("data", (d) => { log += d; }); gate.stderr.on("data", (d) => { log += d; });
    await until(async () => { try { return (await fetch(G + "/health")).ok; } catch { return false; } }, 15000);
    let r = await get("/health");
    ok(r.j.spire === true && r.j.pageTools.includes("spire"), "the gate says it can play Slay the Spire, and spire_play reaches the model", r.j);
    ok((await get("/api/spire", {})).status === 401, "the settings need the laptop key");
    r = await get("/api/spire");
    ok(r.status === 200 && r.j.settings.on === false && r.j.now.linked === false && r.j.settings.character === "IRONCLAD", "off at first, as the Ironclad, no game linked", r.j);
    ok((await post("/api/spire/settings", { ascension: 25 })).status === 400, "a bad ascension is refused");
    ok((await post("/api/spire/settings", { character: "bob" })).status === 400, "an unknown character is refused");
    ok((await post("/api/spire/do", { what: "choose", option: 1 })).status === 409, "nothing to pick before a run");
    const sp = (await post("/api/spire/pass", {})).j.pass;
    ok(/^[\w-]{20,}$/.test(sp || ""), "the laptop gives the bridge its own pass", sp);
    ok((await post("/api/spire/step", { msg: msg() }, { "Content-Type": "application/json", "X-Spire-Pass": "wrong" })).status === 401, "a wrong spire pass is refused");
    r = await post("/api/spire/step", { msg: msg() }, { "Content-Type": "application/json", "X-Spire-Pass": sp });
    ok(r.status === 200 && !r.j.cmd && r.j.again > 0, "switched off: the gate makes no move, the bridge asks again later", r.j);

    // The bridge, as CommunicationMod starts it.
    const game = startGame(G, sp); bridge = game.bridge;
    await until(() => game.ready, 15000);
    ok(game.ready, "the bridge tells the game it's ready", game.log);
    r = await post("/api/spire/settings", { on: true, speed: "fast", think: true, character: "ironclad" });
    ok(r.j.settings.on === true && r.j.settings.character === "IRONCLAD", "switched on", r.j);
    // Rosin's page: it keeps looking (so the gate knows it's there to choose), and picks the card itself.
    let picked = null, asked = [];
    const seen = new Map();   // every happening the page saw
    // the Windows app's side: each move as it's made (for Rosin's avatar to act out over the game)
    const moves = []; let mvSince = 0, watching = true;
    (async () => { while (watching) { try { const j = (await get(`/api/spire/move?since=${mvSince}&wait=5`)).j; if (j.move) { moves.push(j.move); mvSince = j.move.n; } } catch { await wait(200); } } })();
    const page = setInterval(async () => {
      const s = (await get("/api/spire").catch(() => ({ j: {} }))).j;
      for (const e of s.now?.events || []) seen.set(e.n, e);
      const a = s.now?.ask;
      if (a && !asked.includes(a.id)) { asked.push(a.id); if (a.kind === "card" && !picked) picked = await post("/api/spire/do", { what: "choose", option: "shrug it off", why: "block is life", by: "rosin" }); }
    }, 300);
    const over = await until(() => T.died, 90000);
    const again = await until(() => T.starts >= 2, 15000);
    watching = false;
    clearInterval(page);
    ok(T.cmds[0] === "start IRONCLAD 0", "the run starts as the Ironclad on Ascension 0", T.cmds.slice(0, 3));
    ok(over, "a whole run: Neow, map, fight, rewards, campfire, elite, game over", { screen: g.screen, floor: g.floor, cmds: T.cmds.slice(-15), log: log.slice(-800) });
    ok(again, "after the game over screen, Rosin starts the next run by itself", T.cmds.slice(-6));
    ok(T.cmds.some((c) => /^choose \d$/.test(c)) && T.cmds.includes("confirm"), "the campfire: smith, then a card picked and confirmed", T.cmds);
    ok(T.bad.length === 0, "the game never turned a command away", T.bad);
    ok(T.played.some((c) => /Strike|Bash/.test(c)) && T.played.includes("Defend") && T.ends >= 1, "cards were played on the monsters, block when hit, and turns ended", T);
    ok(T.potionUsed === true, "the Fire Potion went on the elite", T.cmds.filter((c) => c.startsWith("potion")));
    const play = moves.find((m) => /^play \d+ \d+$/.test(m.cmd));
    ok(play && play.screen === "NONE" && play.hand >= 1 && Array.isArray(play.foes) && play.foes[0] === true && play.card && play.card.type, "each card played is told as it's made: which card, from how big a hand, at which monster", play || moves.slice(0, 5));
    ok(moves.some((m) => m.cmd === "end") && moves.some((m) => m.cmd.startsWith("potion use")), "so are End Turn and the potion", moves.map((m) => m.cmd).slice(0, 40));
    ok(moves.some((m) => m.think && m.kind === "card" && m.options === 4 && m.screen === "CARD_REWARD"), "while Rosin thinks over a choice, the app hears that too, with how many options", moves.filter((m) => m.think));
    ok(moves.some((m) => m.screen === "MAP" && /^choose \d$/.test(m.cmd) && Array.isArray(m.cols) && m.cols.length >= 1), "a path on the map comes with the columns it can go to", moves.filter((m) => m.screen === "MAP"));
    ok(moves.length > 10 && moves.every((m, i) => !i || m.n > moves[i - 1].n), "the moves come in order, none twice", moves.map((m) => m.n));
    ok(picked && picked.j.ok === true && /Shrug It Off/.test(picked.j.picked), "Rosin's own pick of card goes through", picked);
    const s = (await get("/api/sync")).j.spire;
    for (const e of s.events) seen.set(e.n, e);
    const evs = [...seen.values()], kinds = new Set(evs.map((e) => e.kind));
    const all = (await get("/api/spire")).j;
    ok(["start", "fight", "won", "card", "chose", "room", "upgrade", "elite", "turn", "died"].every((k) => kinds.has(k)), "what happened reaches every device in /api/sync", evs.map((e) => e.kind + ": " + e.text));
    ok(evs.filter((e) => e.kind === "room").length === 1, "the campfire is told once, not again after the upgrade", evs.filter((e) => e.kind === "room"));
    ok(evs.some((e) => e.kind === "turn" && /^Turn 1: played (Defend|Bash)/.test(e.text)), "a turn is told as the cards played in it", evs.filter((e) => e.kind === "turn").map((e) => e.text));
    ok(evs.some((e) => e.kind === "card" && /Shrug It Off/.test(e.text)) && evs.some((e) => e.kind === "chose" && /You picked Shrug It Off/.test(e.text)), "the card Rosin picked is the one added", s.events.map((e) => e.text));
    ok(evs.some((e) => e.kind === "died" && /Gremlin Nob/.test(e.text) && e.big), "dying to the elite is a big moment, with who did it", evs.filter((e) => e.big).map((e) => e.text));
    ok(all.settings && s.stats.runs === 1 && s.stats.wins === 0 && s.stats.best >= 3, "the run is counted", s.stats);
    r = await post("/api/spire/claim", { upto: s.last, from: "phone-1" });
    const r2 = await post("/api/spire/claim", { upto: s.last, from: "pc-1" });
    ok(r.j.ok === true && r2.j.ok === false && r2.j.by === "phone-1", "only one device claims each batch", [r.j, r2.j]);
    await post("/api/spire/settings", { on: false });
    const before = T.cmds.length;
    await wait(2500);
    ok(T.cmds.length <= before + 1, "switched off: no more moves", T.cmds.slice(before));
    ok((await post("/api/spire/pass", { renew: true })).j.pass !== sp, "a new pass can replace the old one");

    // Single screens, straight to the gate (the laptop key works for the bridge's route too).
    bridge.kill(); await post("/api/spire/settings", { on: true, think: false, speed: "fast" });
    const gs = (screen, ss, choices, extra = {}) => ({ available_commands: ["choose", "proceed", "return", "leave", "state"], ready_for_command: true, in_game: true,
      game_state: { screen_type: screen, screen_state: ss, choice_list: choices, room_phase: "COMPLETE", room_type: "ShopRoom", current_hp: 60, max_hp: 80, floor: 9, act: 1, gold: 200, class: "IRONCLAD",
        ascension_level: 0, deck: [STRIKE(), STRIKE(), DEFEND(), BASH()], relics: [], potions: [{ name: "Block Potion", id: "Block Potion" }, { name: "Fire Potion", id: "Fire Potion" }, { name: "Swift Potion", id: "Swift Potion" }], ...extra } });
    const step = async (m) => (await post("/api/spire/step", { msg: m })).j.cmd;
    ok(await step(gs("SHOP_SCREEN", { cards: [], relics: [{ name: "Anchor", price: 150 }], potions: [], purge_available: true, purge_cost: 75 }, ["anchor", "purge"])) === "choose 1", "in a shop, a Strike goes first");
    ok(await step(gs("SHOP_SCREEN", { cards: [], relics: [{ name: "Anchor", price: 150 }], potions: [], purge_available: false, purge_cost: 75 }, ["anchor"])) === "choose 0", "then a relic it can afford");
    ok(await step(gs("COMBAT_REWARD", { rewards: [{ type: "POTION", potion: { name: "Fear Potion" } }, { type: "GOLD", gold: 20 }] }, ["potion", "gold"])) === "choose 1", "with every potion slot full, it leaves the potion and takes the gold");
    ok(await step(gs("EVENT", { event_name: "Cursed Tome", options: [{ label: "Read", text: "[Read] Obtain a Book. Become Cursed - Regret.", disabled: false, choice_index: 0 }, { label: "Leave", text: "[Leave]", disabled: false, choice_index: 1 }] }, ["read", "leave"])) === "choose 1", "an event: it steers clear of a curse");
    ok(await step(gs("MAP", { next_nodes: [], boss_available: true }, ["boss"])) === "choose 0", "the boss, when the map offers it");
    ok(await step(gs("HAND_SELECT", { hand: [BASH(), STRIKE(), card("Wound", "STATUS", -2)], max_cards: 1, selected: [] }, ["bash", "strike", "wound"])) === "choose 2", "picking a card from the hand: the Wound before anything good");
    const err = gs("CHEST", {}, []); err.available_commands = ["proceed", "state"]; err.error = "Invalid command: choose";
    ok(/^(proceed|state)$/.test(await step(err)), "when the game refuses a command, it tries another way");
    ok((await post("/api/spire/step", { msg: [] })).status === 400, "no state, no move");
  } catch (e) { fail++; console.log("FAIL", e.stack, log.slice(-2000)); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
