// A stand-in for Slay the Spire with CommunicationMod, for the Spire tests: it writes the game's state as JSON the way the
// mod does, and checks each command like the game would (a command the game wouldn't take comes back as an error and is
// counted in T.bad). A short run: Neow, the map, a fight with a Jaw Worm, the rewards and a card pick, a campfire, then an
// elite (Gremlin Nob) that is far too strong, the game over screen and back to the menu.
// startGame(gate, pass) starts Rosin's real bridge (local-ai/gate/spire/rosin-spire.mjs, or rosin-spire.ps1 with
// SPIRE_BRIDGE=ps1) the way the mod does, and plays.
const { spawn } = require("child_process");
const path = require("path");
const card = (name, type, cost, extra = {}) => ({ name, id: name.replace(/ /g, "_"), type, cost, upgrades: 0, rarity: "BASIC", has_target: false, is_playable: true, exhausts: false, uuid: Math.random().toString(36).slice(2), ...extra });
const STRIKE = () => card("Strike", "ATTACK", 1, { has_target: true }), DEFEND = () => card("Defend", "SKILL", 1), BASH = () => card("Bash", "ATTACK", 2, { has_target: true });
const DMG = { Strike: 6, Bash: 8, "Pommel Strike": 9 }, BLK = { Defend: 5, "Shrug It Off": 8 };
const G0 = {
  inGame: false, cls: "", asc: 0, floor: 0, act: 1, hp: 80, maxHp: 80, gold: 99, screen: "NONE", phase: "", room: "", deck: [], relics: [{ name: "Burning Blood", id: "Burning Blood" }],
  potions: [{ name: "Fire Potion", id: "Fire Potion", can_use: true, can_discard: true, requires_target: true }, { name: "Potion Slot", id: "Potion Slot", can_use: false, can_discard: false, requires_target: false }, { name: "Potion Slot", id: "Potion Slot", can_use: false, can_discard: false, requires_target: false }],
  ss: {}, choices: [], combat: null,
};
const T = { cmds: [], bad: [], played: [], ends: 0, starts: 0, died: false, potionUsed: false };   // what the game saw, across runs
const g = JSON.parse(JSON.stringify(G0));
const MAP = [
  { x: 0, y: 0, symbol: "M", children: [{ x: 0, y: 1 }] }, { x: 3, y: 0, symbol: "?", children: [{ x: 0, y: 1 }] },
  { x: 0, y: 1, symbol: "R", children: [{ x: 0, y: 2 }] }, { x: 0, y: 2, symbol: "E", children: [] },
];
function avail() {
  if (!g.inGame) return ["start", "state"];
  if (g.screen === "NONE" && g.phase === "COMBAT") return ["play", "end", "potion", "key", "click", "wait", "state"];
  const a = [];
  if (g.choices.length) a.push("choose");
  if (["COMBAT_REWARD", "GAME_OVER", "REST"].includes(g.screen) && (g.screen !== "REST" || g.ss.has_rested)) a.push("proceed");
  if (g.screen === "GRID" && g.ss.confirm_up) a.push("confirm");
  if (g.screen === "CARD_REWARD") a.push("skip");
  return a.concat(["key", "click", "wait", "state"]);
}
function msg(error) {
  const out = { available_commands: avail(), ready_for_command: true, in_game: g.inGame };
  if (error) out.error = error;
  if (g.inGame) out.game_state = { screen_type: g.screen, screen_state: g.ss, screen_name: g.screen, room_phase: g.phase, room_type: g.room, action_phase: "WAITING_ON_USER",
    current_hp: g.hp, max_hp: g.maxHp, floor: g.floor, act: g.act, gold: g.gold, seed: 1, class: g.cls, ascension_level: g.asc, act_boss: "Hexaghost",
    deck: g.deck, relics: g.relics, potions: g.potions, map: MAP, choice_list: g.choices, combat_state: g.combat || undefined };
  return out;
}
function toMap(next) { g.screen = "MAP"; g.phase = "COMPLETE"; g.ss = { current_node: null, next_nodes: next.map((n) => ({ x: n.x, y: n.y, symbol: n.symbol })), boss_available: false, first_node_chosen: g.floor > 0 }; g.choices = next.map((n) => "x=" + n.x); g.next = next; }
function draw() { const d = g.deck.slice(0, 5).map((c) => ({ ...c, uuid: Math.random().toString(36).slice(2) })); g.combat.hand = d; g.combat.player.energy = 3; for (const c of d) c.is_playable = c.cost <= 3; }
function fight(monsters, room) {
  g.screen = "NONE"; g.phase = "COMBAT"; g.room = room; g.ss = {}; g.choices = [];
  g.combat = { turn: 1, hand: [], draw_pile: [], discard_pile: [], exhaust_pile: [], cards_discarded_this_turn: 0, player: { current_hp: g.hp, max_hp: g.maxHp, block: 0, energy: 3, powers: [], orbs: [] }, monsters };
  draw();
}
const monster = (name, hp, dmg) => ({ name, id: name, current_hp: hp, max_hp: hp, block: 0, intent: "ATTACK", is_gone: false, half_dead: false, move_id: 1, move_base_damage: dmg, move_adjusted_damage: dmg, move_hits: 1, powers: [] });
function enter(node) {
  g.floor++;
  if (node.symbol === "M") fight([monster("Jaw Worm", 14, 11)], "MonsterRoom");
  else if (node.symbol === "E") fight([monster("Gremlin Nob", 300, 99)], "MonsterRoomElite");
  else if (node.symbol === "R") { g.screen = "REST"; g.phase = "INCOMPLETE"; g.room = "RestRoom"; g.ss = { has_rested: false, rest_options: ["rest", "smith"] }; g.choices = ["rest", "smith"]; }
  else { g.screen = "EVENT"; g.phase = "EVENT"; g.room = "EventRoom"; g.ss = { event_name: "Golden Shrine", event_id: "Golden Shrine", body_text: "", options: [{ text: "[Pray] Gain 100 Gold.", label: "Pray", disabled: false, choice_index: 0 }, { text: "[Leave]", label: "Leave", disabled: false, choice_index: 1 }] }; g.choices = ["pray", "leave"]; }
}
function apply(cmd) {
  T.cmds.push(cmd);
  const [verb, ...a] = cmd.split(" ");
  const av = avail();
  if (!av.includes(verb)) return `Invalid command: ${verb}. Possible commands: ${av.join(", ")}`;
  const n = a.length ? Number(a[0]) : NaN;
  if (verb === "state" || verb === "wait") return null;
  if (verb === "start") {
    if (!["IRONCLAD", "THE_SILENT", "DEFECT", "WATCHER"].includes(a[0])) return "Invalid class";
    Object.assign(g, JSON.parse(JSON.stringify(G0)), { inGame: true, cls: a[0], asc: Number(a[1] || 0) }); T.starts++;
    g.deck = [STRIKE(), STRIKE(), STRIKE(), DEFEND(), BASH(), STRIKE(), DEFEND(), DEFEND(), STRIKE(), DEFEND()];
    g.screen = "EVENT"; g.phase = "EVENT"; g.room = "NeowRoom";
    g.ss = { event_name: "Neow", event_id: "Neow Event", body_text: "", options: [{ text: "[Talk]", label: "Talk", disabled: false, choice_index: 0 }] }; g.choices = ["talk"];
    return null;
  }
  if (verb === "choose") {
    if (!(n >= 0 && n < g.choices.length)) return "Invalid choice index";
    if (g.screen === "EVENT") { if (g.room === "EventRoom" && n === 0) g.gold += 100; toMap(g.floor === 0 ? [MAP[0], MAP[1]] : [MAP[2]]); return null; }
    if (g.screen === "MAP") { enter(MAP.find((m) => m.x === g.next[n].x && m.y === g.next[n].y)); return null; }
    if (g.screen === "COMBAT_REWARD") {
      const r = g.ss.rewards[n];
      if (r.type === "GOLD") { g.gold += r.gold; g.ss.rewards.splice(n, 1); g.choices.splice(n, 1); return null; }
      g.screen = "CARD_REWARD"; g.ss = { cards: [card("Pommel Strike", "ATTACK", 1, { has_target: true, rarity: "COMMON" }), card("Clash", "ATTACK", 0, { rarity: "COMMON" }), card("Shrug It Off", "SKILL", 1, { rarity: "COMMON" })], bowl_available: false, skip_available: true };
      g.choices = g.ss.cards.map((c) => c.name.toLowerCase()); return null;
    }
    if (g.screen === "CARD_REWARD") { g.deck.push({ ...g.ss.cards[n] }); g.screen = "COMBAT_REWARD"; g.ss = { rewards: [] }; g.choices = []; return null; }
    if (g.screen === "REST") {
      if (g.choices[n] === "rest") { g.hp = Math.min(g.maxHp, g.hp + Math.floor(g.maxHp * 0.3)); g.ss.has_rested = true; g.choices = []; return null; }
      g.screen = "GRID"; g.ss = { cards: g.deck, selected_cards: [], num_cards: 1, any_number: false, for_upgrade: true, for_transform: false, for_purge: false, confirm_up: false }; g.choices = g.deck.map((c) => c.name.toLowerCase()); return null;
    }
    if (g.screen === "GRID") { g.ss.selected_cards = [g.ss.cards[n]]; g.ss.confirm_up = true; g.picked = n; return null; }
    return "can't choose here";
  }
  if (verb === "skip") { if (g.screen !== "CARD_REWARD") return "can't skip"; g.screen = "COMBAT_REWARD"; g.ss = { rewards: [{ type: "CARD" }] }; g.choices = ["card"]; return null; }
  if (verb === "confirm") { const c = g.deck[g.picked]; c.upgrades = 1; c.name += "+"; g.screen = "REST"; g.ss = { has_rested: true, rest_options: [] }; g.choices = []; return null; }
  if (verb === "proceed") {
    if (g.screen === "GAME_OVER") { Object.assign(g, JSON.parse(JSON.stringify(G0))); return null; }
    toMap([MAP[g.floor === 1 ? 2 : 3]]); return null;
  }
  const cs = g.combat;
  if (verb === "potion") {
    if (a[0] !== "use" || !(Number(a[1]) >= 0) || !g.potions[Number(a[1])]?.can_use) return "Invalid potion";
    const p = g.potions[Number(a[1])]; if (p.requires_target && !(Number(a[2]) >= 0 && Number(a[2]) < cs.monsters.length)) return "potion needs a target";
    cs.monsters[Number(a[2])].current_hp -= 20; g.potions[Number(a[1])] = { ...G0.potions[1] }; T.potionUsed = true; return null;
  }
  if (verb === "play") {
    const c = cs.hand[n - 1];
    if (!c) return "Invalid card index";
    if (c.cost > cs.player.energy) return "Card is not playable";
    let t = null;
    if (c.has_target) { t = cs.monsters[Number(a[1])]; if (!t || t.is_gone || t.current_hp <= 0) return "Invalid target"; }
    else if (a.length > 1) return "That card takes no target";
    cs.player.energy -= c.cost; cs.hand.splice(n - 1, 1);
    for (const h of cs.hand) h.is_playable = h.cost <= cs.player.energy;
    if (t) { t.current_hp -= DMG[c.name.replace("+", "")] || 6; if (t.current_hp <= 0) { t.current_hp = 0; t.is_gone = true; } }
    cs.player.block += BLK[c.name.replace("+", "")] || 0;
    T.played.push(c.name);
    if (cs.monsters.every((m) => m.is_gone)) {
      g.hp = cs.player.current_hp; g.combat = null; g.phase = "COMPLETE"; g.screen = "COMBAT_REWARD";
      g.ss = { rewards: [{ type: "GOLD", gold: 12 }, { type: "CARD" }] }; g.choices = ["gold", "card"];
    }
    return null;
  }
  if (verb === "end") {
    T.ends++;
    for (const m of cs.monsters) if (!m.is_gone) { const d = Math.max(0, m.move_adjusted_damage - cs.player.block); cs.player.block = Math.max(0, cs.player.block - m.move_adjusted_damage); cs.player.current_hp -= d; }
    g.hp = cs.player.current_hp; cs.player.block = 0; cs.turn++;
    if (g.hp <= 0) { g.hp = 0; g.combat = null; g.phase = "COMPLETE"; g.screen = "GAME_OVER"; g.ss = { score: 42, victory: false }; g.choices = []; T.died = true; return null; }
    draw(); return null;
  }
  return "Unknown command";
}


function startGame(G, pass) {
  // SPIRE_BRIDGE=ps1: the Windows bridge instead, in PowerShell (pwsh), the way the line from Rosin's panel starts it
  const ps = process.env.SPIRE_BRIDGE === "ps1";
  const bridge = ps
    ? spawn("pwsh", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "../../local-ai/gate/spire/rosin-spire.ps1"), "-Gate", G, "-Pass", pass], { stdio: ["pipe", "pipe", "pipe"] })
    : spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/spire/rosin-spire.mjs"), "--gate", G, "--pass", pass], { stdio: ["pipe", "pipe", "pipe"] });
  const out = { bridge, log: "", ready: false };
  let buf = "";
  bridge.stderr.on("data", (d) => { out.log += d; });
  bridge.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line === "ready") { out.ready = true; bridge.stdin.write(JSON.stringify(msg()) + "\n"); continue; }
      const err = apply(line);
      if (err) T.bad.push(line + " -> " + err);
      bridge.stdin.write(JSON.stringify(msg(err)) + "\n");
    }
  });
  bridge.stdin.on("error", () => {});
  return out;
}
module.exports = { T, g, msg, apply, card, STRIKE, DEFEND, BASH, startGame };
