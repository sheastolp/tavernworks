#!/usr/bin/env node
// Rosin's Minecraft player: Rosin's own body in a Minecraft Java world, run by the gate (../server.mjs, "Rosin plays
// Minecraft") as a child process while Sheamus has it switched on.
//
// Sheamus, Dec 6: "I want rosin to be able to play minecraft on stream. With its own commentary". Rosin joins a server
// as its own player, the way any other player does, over the network. Nothing on Sheamus's own PC or in his game is
// opened, read or changed (no mods, no game files, no game memory): Rosin is just another player on the server.
//
// What it does here:
//   - plays: chops wood, crafts its tools, mines, hunts, explores, follows or comes to a player, sleeps, fights back
//     when something attacks it, eats when hungry. When nothing's asked of it, it picks the next thing itself
//     (autopilot), so it keeps playing between Rosin's choices.
//   - reports to the gate (IPC): what it's doing and how it's doing (health, food, what's near) every 2 seconds, and
//     what happens (it died, got hit, killed a mob, found diamonds, night fell, someone typed in game chat). The Rosin
//     page turns those into Rosin's spoken commentary; the gate never speaks for it.
//   - shows the world from Rosin's eyes for OBS: a 3D view (prismarine-viewer) on 127.0.0.1 only, which the gate
//     passes on behind the stage pass (/mc/watch/<pass>/).
// It takes orders only from the gate: { t: "do", what, target, text } and { t: "quit" }.
//
// Settings come in MC_PLAYER (JSON): host, port, name, auth ("offline" or "microsoft"), version ("" = the server's),
// viewPort, view ("first" | "third"), auto (pick its own next thing), profiles (where a Microsoft sign-in is kept).
// It runs at a lower CPU priority than the AI model on the same laptop, and keeps its view of the world small.
import { createRequire } from "node:module";
import { setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), "package.json"));
const mineflayer = require("mineflayer");
const { pathfinder, Movements, goals } = require("mineflayer-pathfinder");
const pvp = require("mineflayer-pvp").plugin;
const { Vec3 } = require("vec3");

try { setPriority(10); } catch {}   // the AI model on this laptop comes first

const CFG = (() => { try { return JSON.parse(process.env.MC_PLAYER || "{}"); } catch { return {}; } })();
const SEC = 1000;
const send = (m) => { try { process.send?.(m); } catch {} };
const say = (...a) => console.log(new Date().toISOString(), "minecraft:", ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- joining ----------
const opts = {
  host: String(CFG.host || "127.0.0.1"), port: Number(CFG.port) || 25565,
  username: String(CFG.name || "RosinHost").slice(0, 16), auth: CFG.auth === "microsoft" ? "microsoft" : "offline",
  version: CFG.version ? String(CFG.version) : false, hideErrors: true, viewDistance: 6, checkTimeoutInterval: 60 * SEC,
  respawn: true,
};
if (opts.auth === "microsoft") {
  opts.profilesFolder = CFG.profiles || undefined;
  opts.onMsaCode = (d) => send({ t: "code", code: d.user_code, url: d.verification_uri, expires: Date.now() + (d.expires_in || 900) * SEC });
}
const bot = mineflayer.createBot(opts);
bot.loadPlugin(pathfinder);
bot.loadPlugin(pvp);

let reg = null, moves = null, up = false;
const L = { job: null, saved: null, defending: null, lastAttack: null, lastHurtEv: 0, wasDay: null, wasRain: null, idleSince: Date.now(),
  seenOres: new Map(), picked: new Map(), avoid: new Map(), auto: CFG.auto !== false, deaths: 0, kills: 0, lastAte: 0, lastEat: 0, stuck: 0 };
let evId = 0;
function event(kind, text, big = false, more = {}) {
  send({ t: "event", e: { id: ++evId, at: Date.now(), kind, text: String(text).slice(0, 200), big: !!big, ...more } });
}

bot.once("spawn", () => {
  reg = bot.registry;
  moves = new Movements(bot);
  moves.allowParkour = true; moves.allowSprinting = true; moves.canDig = true;
  moves.blocksCantBreak.add(reg.blocksByName.chest?.id); moves.blocksCantBreak.add(reg.blocksByName.crafting_table?.id);
  for (const n of ["bed", "furnace", "barrel", "torch", "door", "sign", "fence", "glass", "wool", "planks", "bricks", "stairs", "slab"]) {
    for (const b of Object.values(reg.blocksByName)) if (b.name.includes(n)) moves.blocksCantBreak.add(b.id);   // never break up anybody's build
  }
  bot.pathfinder.setMovements(moves);
  bot.pathfinder.thinkTimeout = 4000;
  bot.pathfinder.tickTimeout = 15;
  bot.pvp.movements = moves;
  up = true;
  say(`joined ${opts.host}:${opts.port} as ${bot.username} (Minecraft ${bot.version})`);
  send({ t: "up", name: bot.username, version: bot.version });
  event("joined", `joined the world as ${bot.username}`, true);
  startView();
  setTimeout(() => { if (!L.job) pickNext("just joined"); }, 4 * SEC);
});
bot.on("respawn", () => { if (up) setTimeout(() => { if (!L.job && !L.defending) pickNext("respawned"); }, 3 * SEC); });
bot.on("death", () => {
  L.deaths++;
  stopJob(); L.saved = null; L.defending = null;
  event("died", "died" + (L.lastHurtBy ? `, last hit by ${L.lastHurtBy}` : ""), true);
});
bot.on("kicked", (reason) => { const why = plainReason(reason); say("kicked:", why); send({ t: "kicked", why }); });
bot.on("error", (e) => { say("error:", e.message); send({ t: "error", why: String(e.message || e).slice(0, 200) }); });
bot.on("end", (why) => { say("left:", why); send({ t: "end", why: String(why || "") }); setTimeout(() => process.exit(0), 200); });
function plainReason(r) {
  try { if (typeof r === "string") { try { r = JSON.parse(r); } catch { return r.slice(0, 200); } }
    const walk = (x) => typeof x === "string" ? x : x?.text != null || x?.extra ? (x.text || "") + (x.extra || []).map(walk).join("") : x?.translate || x?.value?.text?.value || JSON.stringify(x);
    return walk(r).slice(0, 200);
  } catch { return "kicked"; }
}

// ---------- what Rosin can see ----------
const isLog = (n) => /(_log|_stem)$/.test(n) && !n.startsWith("stripped_");
const ORE_RANK = { ancient_debris: 9, diamond_ore: 8, deepslate_diamond_ore: 8, emerald_ore: 7, deepslate_emerald_ore: 7, gold_ore: 5, deepslate_gold_ore: 5,
  nether_gold_ore: 3, iron_ore: 5, deepslate_iron_ore: 5, redstone_ore: 4, deepslate_redstone_ore: 4, lapis_ore: 4, deepslate_lapis_ore: 4,
  copper_ore: 3, deepslate_copper_ore: 3, coal_ore: 3, deepslate_coal_ore: 3, nether_quartz_ore: 2 };
const nice = (n) => String(n || "").replace(/^deepslate_/, "").replace(/_/g, " ");
const HOSTILE = new Set(["zombie", "skeleton", "creeper", "spider", "cave_spider", "witch", "enderman", "drowned", "husk", "stray", "slime", "phantom",
  "pillager", "vindicator", "zombie_villager", "silverfish", "blaze", "ghast", "magma_cube", "hoglin", "piglin_brute", "wither_skeleton", "bogged", "breeze", "warden", "creaking", "guardian", "evoker", "ravager", "vex", "zoglin", "endermite", "shulker"]);
const FOOD_ANIMALS = new Set(["cow", "pig", "sheep", "chicken", "rabbit", "mooshroom"]);
const isHostile = (e) => !!e && e !== bot.entity && (HOSTILE.has(e.name) || e.type === "hostile") && e.isValid !== false;
const dist = (e) => e?.position ? e.position.distanceTo(bot.entity.position) : Infinity;
const near = (pred, r = 16) => Object.values(bot.entities).filter((e) => e !== bot.entity && pred(e) && dist(e) <= r).sort((a, b) => dist(a) - dist(b));
const count = (pred) => bot.inventory.items().filter((i) => pred(i.name)).reduce((s, i) => s + i.count, 0);
const has = (name) => count((n) => n === name);
const best = (kind) => { const order = ["netherite", "diamond", "iron", "stone", "golden", "wooden"]; for (const m of order) if (has(`${m}_${kind}`)) return `${m}_${kind}`; return ""; };
const canHarvest = (bl) => !bl.harvestTools || Object.keys(bl.harvestTools).some((id) => bot.inventory.items().some((i) => String(i.type) === id));
const foods = () => bot.inventory.items().filter((i) => reg.foodsByName[i.name] && !["rotten_flesh", "spider_eye", "poisonous_potato", "pufferfish", "suspicious_stew"].includes(i.name));
const timeWord = () => { const t = bot.time?.timeOfDay ?? 6000; return t < 1000 ? "sunrise" : t < 11500 ? "day" : t < 13000 ? "sunset" : t < 23000 ? "night" : "sunrise"; };

function state() {
  if (!up || !bot.entity) return { up: false };
  const p = bot.entity.position;
  let biome = "";
  try { biome = bot.blockAt(p)?.biome?.name || ""; } catch {}
  const inv = {};
  for (const i of bot.inventory.items()) {
    const k = isLog(i.name) ? "logs" : /_planks$/.test(i.name) ? "planks" : i.name;
    inv[k] = (inv[k] || 0) + i.count;
  }
  const keep = ["logs", "planks", "stick", "cobblestone", "coal", "raw_iron", "iron_ingot", "raw_gold", "gold_ingot", "diamond", "emerald", "redstone", "lapis_lazuli", "raw_copper"];
  const items = Object.entries(inv).filter(([k]) => keep.includes(k) || reg.foodsByName[k]).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${n} ${nice(k)}`);
  const around = near((e) => (e.type === "mob" || e.type === "hostile" || e.type === "animal" || e.type === "passive" || e.type === "player") && e.name !== "item", 20)
    .slice(0, 5).map((e) => ({ name: e.type === "player" ? e.username : nice(e.name), hostile: isHostile(e), player: e.type === "player", d: Math.round(dist(e)) }));
  return { up: true, name: bot.username, version: bot.version, health: Math.round(bot.health ?? 20), food: Math.round(bot.food ?? 20), level: bot.experience?.level || 0,
    pos: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }, dim: String(bot.game?.dimension || "").replace(/^minecraft:/, "").replace(/^the_/, ""),
    biome: nice(biome), time: timeWord(), rain: !!bot.isRaining, doing: L.defending ? { what: "fight", label: `fighting a ${nice(L.defending.name)}` } : L.job ? { what: L.job.what, label: L.job.label } : { what: "idle", label: "looking around" },
    auto: L.auto, held: nice(bot.heldItem?.name || ""), pickaxe: nice(best("pickaxe")), sword: nice(best("sword") || best("axe")), items,
    near: around, players: Object.keys(bot.players).filter((n) => n !== bot.username).slice(0, 12), deaths: L.deaths, kills: L.kills };
}
let lastSig = "";
setInterval(() => {
  const s = state();
  const sig = JSON.stringify(s);
  if (sig !== lastSig) { lastSig = sig; send({ t: "state", s }); }
}, 2 * SEC).unref?.();

// ---------- what happens ----------
bot.on("entityHurt", (e) => {
  if (e !== bot.entity) return;
  const by = near(isHostile, 6)[0] || near((x) => x.type === "player", 5)[0];
  L.lastHurtBy = by ? (by.type === "player" ? by.username : nice(by.name)) : "";
  if (by && isHostile(by)) defend(by);
  if (Date.now() - L.lastHurtEv > 8 * SEC) {
    L.lastHurtEv = Date.now();
    event("hurt", `got hit${L.lastHurtBy ? " by a " + L.lastHurtBy : ""}, ${Math.round(bot.health)} of 20 health left`, (bot.health ?? 20) <= 8);
  }
});
bot.on("attackedTarget", () => { const t = bot.pvp.target; if (t) L.lastAttack = { id: t.id, name: t.name, at: Date.now() }; });
bot.on("entityDead", (e) => {
  if (!L.lastAttack || e.id !== L.lastAttack.id || Date.now() - L.lastAttack.at > 6 * SEC) return;
  L.kills++; L.lastAttack = null;
  event("kill", `killed a ${nice(e.name)}`, isHostile(e) && e.name !== "slime");
});
bot.on("playerCollect", (who, item) => {
  if (who !== bot.entity) return;
  let got; try { got = item.getDroppedItem?.(); } catch {}
  if (!got) return;
  const rank = ORE_RANK[got.name] || ({ diamond: 8, emerald: 7, raw_gold: 5, raw_iron: 5, ancient_debris: 9, lapis_lazuli: 4, redstone: 4, raw_copper: 3, coal: 3 })[got.name] || 0;
  if (rank >= 4) {
    const k = got.name, last = L.picked.get(k) || 0;
    L.picked.set(k, Date.now());
    if (Date.now() - last > 90 * SEC) event("found", `picked up ${got.count} ${nice(got.name)}`, rank >= 7);
  }
});
bot.on("chat", (user, message) => {
  if (!user || user === bot.username) return;
  const toMe = /\brosin\b/i.test(message) || new RegExp("\\b" + bot.username + "\\b", "i").test(message);
  event("chat", String(message).slice(0, 160), toMe, { who: String(user).slice(0, 32) });
});
bot.on("messagestr", (m, pos) => {   // advancements and other server lines about Rosin
  if (pos === "chat" || !m || !bot.username) return;
  if (m.includes(bot.username) && /advancement|challenge|goal/i.test(m)) event("advancement", m.replace(bot.username, "you").slice(0, 160), true);
});
bot.on("playerJoined", (p) => { if (up && p.username !== bot.username) event("player", `${p.username} joined the world`, false, { who: p.username }); });
bot.on("playerLeft", (p) => { if (up && p.username !== bot.username) event("player", `${p.username} left the world`, false, { who: p.username }); });
bot.on("time", () => {
  if (!up) return;
  const day = bot.time.isDay;
  if (L.wasDay !== null && day !== L.wasDay) event("time", day ? "the sun came up" : "night fell, mobs come out now", !day);
  L.wasDay = day;
});
bot.on("rain", () => { if (!up) return; if (L.wasRain !== null && bot.isRaining !== L.wasRain) event("weather", bot.isRaining ? "it started raining" : "the rain stopped"); L.wasRain = bot.isRaining; });

// ---------- doing things ----------
class Stop extends Error {}
function check(job) { if (job.stop || L.job !== job) throw new Stop(); }
async function go(job, goal, ms = 30 * SEC) {
  check(job);
  let t;
  try {
    await Promise.race([bot.pathfinder.goto(goal), new Promise((_, no) => { t = setTimeout(() => no(new Error("took too long to get there")), ms); })]);
  } finally { clearTimeout(t); if (bot.pathfinder.isMoving()) bot.pathfinder.stop(); }
  check(job);
}
async function digBlock(job, block) {
  check(job);
  const tool = bot.pathfinder.bestHarvestTool(block);
  if (tool) await bot.equip(tool, "hand"); else if (bot.heldItem && reg.foodsByName[bot.heldItem.name]) await bot.unequip("hand").catch(() => {});
  if (!bot.canDigBlock(block)) await go(job, new goals.GoalLookAtBlock(block.position, bot.world), 15 * SEC);
  await bot.dig(block, true);
}
async function pickUp(job, ms = 4 * SEC) {
  const until = Date.now() + ms;
  for (;;) {
    const item = near((e) => e.name === "item", 7)[0];
    if (!item || Date.now() > until) return;
    try { await go(job, new goals.GoalNear(item.position.x, item.position.y, item.position.z, 0.6), 3 * SEC); } catch (e) { if (e instanceof Stop) throw e; return; }
    await wait(250);
  }
}
async function eatIfHungry(force = false) {
  if (!up || L.defending || Date.now() - L.lastEat < 4 * SEC) return false;
  const need = force || (bot.food ?? 20) <= 14 || ((bot.health ?? 20) < 12 && (bot.food ?? 20) < 20);
  if (!need) return false;
  const f = foods().sort((a, b) => (reg.foodsByName[b.name]?.foodPoints || 0) - (reg.foodsByName[a.name]?.foodPoints || 0))[0];
  if (!f) { if ((bot.food ?? 20) <= 6 && Date.now() - L.lastAte > 120 * SEC) { L.lastAte = Date.now(); event("hungry", "is starving and has no food", true); } return false; }
  L.lastEat = Date.now();
  try { await bot.equip(f, "hand"); await bot.consume(); L.lastAte = Date.now(); event("ate", `ate ${nice(f.name)}`); return true; } catch { return false; }
}
async function safe(job) { await eatIfHungry(); check(job); }

// One thing at a time. Each returns a few words on how it went.
const ACT = {
  async wood(job) {
    const want = Number(job.target) > 0 ? Math.min(64, Number(job.target)) : 12;
    const start = count(isLog);
    for (let misses = 0; count(isLog) - start < want;) {
      await safe(job);
      const b = bot.findBlock({ matching: (bl) => isLog(bl.name), maxDistance: 48, useExtraInfo: false });
      if (!b) { if (count(isLog) > start) break; throw new Error("can't see any trees around here"); }
      try { await go(job, new goals.GoalLookAtBlock(b.position, bot.world), 25 * SEC); await digBlock(job, b); await pickUp(job, 2500); misses = 0; }
      catch (e) { if (e instanceof Stop) throw e; if (++misses >= 4) throw new Error("couldn't reach the trees"); }
    }
    return `now has ${count(isLog)} logs`;
  },
  async tools(job) {
    const made = [];
    const table = async () => {
      let t = bot.findBlock({ matching: reg.blocksByName.crafting_table.id, maxDistance: 24 });
      if (!t) {
        if (!has("crafting_table")) { await need("oak_planks", 4); await craft(job, "crafting_table", 1, null); made.push("a crafting table"); }
        await placeNear(job, "crafting_table");
        t = bot.findBlock({ matching: reg.blocksByName.crafting_table.id, maxDistance: 6 });
        if (!t) throw new Error("couldn't put the crafting table down");
      }
      if (t.position.distanceTo(bot.entity.position) > 4) await go(job, new goals.GoalNear(t.position.x, t.position.y, t.position.z, 2), 20 * SEC);
      return t;
    };
    const need = async (planks, n) => {
      if (count((x) => /_planks$/.test(x)) >= n) return;
      const logs = bot.inventory.items().filter((i) => isLog(i.name));
      if (!logs.length) throw new Error("needs logs first");
      for (const l of logs) {
        if (count((x) => /_planks$/.test(x)) >= n) break;
        const p = l.name.replace(/_(log|stem)$/, "_planks");
        if (!reg.itemsByName[p]) continue;
        await craft(job, p, Math.min(l.count, Math.ceil((n - count((x) => /_planks$/.test(x))) / 4)), null);
      }
    };
    const sticks = async (n) => { if (has("stick") >= n) return; await need("", 2); await craft(job, "stick", 1, null); };
    if (!best("pickaxe")) {
      await need("", 9); await sticks(2);
      await craft(job, "wooden_pickaxe", 1, await table()); made.push("a wooden pickaxe");
    }
    if (has("cobblestone") >= 3 && !["stone", "iron", "diamond", "netherite"].some((m) => has(`${m}_pickaxe`))) {
      await sticks(2); await craft(job, "stone_pickaxe", 1, await table()); made.push("a stone pickaxe");
    }
    if (!best("sword")) {
      const m = has("cobblestone") >= 2 ? "stone" : "wooden";
      if (m === "wooden") await need("", 2);
      await sticks(1); await craft(job, `${m}_sword`, 1, await table()); made.push(`a ${m} sword`);
    }
    if (has("iron_ingot") >= 3 && !["iron", "diamond", "netherite"].some((m) => has(`${m}_pickaxe`))) {
      await sticks(2); await craft(job, "iron_pickaxe", 1, await table()); made.push("an iron pickaxe");
    }
    if (!made.length) return "already has the tools it can make";
    event("crafted", "crafted " + made.join(", "), made.some((x) => /iron|stone pickaxe/.test(x)));
    return "crafted " + made.join(", ");
  },
  async mine(job) {
    if (!best("pickaxe")) { await ACT.tools(job).catch((e) => { if (e instanceof Stop) throw e; throw new Error("needs a pickaxe first, and " + e.message); }); }
    const want = String(job.target || "").toLowerCase().replace(/\s+/g, "_");
    const start = Date.now();
    let dug = 0;
    while (Date.now() - start < 4 * 60 * SEC && dug < 24) {
      await safe(job);
      const ores = bot.findBlocks({ matching: (bl) => ORE_RANK[bl.name] && (!want || bl.name.includes(want)), maxDistance: 24, count: 12 });
      let pick = null;
      for (const p of ores) {
        const bl = bot.blockAt(p);
        if (!bl || !canHarvest(bl)) continue;   // iron needs a stone pickaxe, diamonds an iron one: no point digging them yet
        if (!pick || ORE_RANK[bl.name] > ORE_RANK[pick.name] || (ORE_RANK[bl.name] === ORE_RANK[pick.name] && p.distanceTo(bot.entity.position) < pick.position.distanceTo(bot.entity.position))) pick = bl;
      }
      if (pick) {
        const key = pick.position.toString();
        if (!L.seenOres.has(key) && ORE_RANK[pick.name] >= 7) { L.seenOres.set(key, Date.now()); event("spotted", `spotted ${nice(pick.name)}`, true); }
        job.label = `mining ${nice(pick.name)}`;
      } else {
        if (want) throw new Error(`can't find any ${nice(want)} nearby`);
        pick = bot.findBlock({ matching: (bl) => ["stone", "deepslate", "cobblestone", "andesite", "diorite", "granite", "tuff"].includes(bl.name), maxDistance: 16 });
        if (!pick) throw new Error("no stone or ore in reach");
        job.label = "mining stone";
      }
      try { await go(job, new goals.GoalLookAtBlock(pick.position, bot.world), 25 * SEC); await digBlock(job, pick); await pickUp(job, 2000); dug++; L.stuck = 0; }
      catch (e) { if (e instanceof Stop) throw e; if (++L.stuck >= 4) { L.stuck = 0; throw new Error("got stuck digging"); } }
      if (has("cobblestone") >= 3 && best("pickaxe") === "wooden_pickaxe") { job.label = "making a stone pickaxe"; await ACT.tools(job).catch((e) => { if (e instanceof Stop) throw e; }); }
    }
    return `dug ${dug} blocks`;
  },
  async hunt(job) {
    const want = String(job.target || "").toLowerCase();
    for (let got = 0; got < 3;) {
      await safe(job);
      const a = near((e) => (want ? e.name === want : FOOD_ANIMALS.has(e.name)), 40)[0];
      if (!a) { if (got) break; throw new Error(`no ${want ? nice(want) : "animals"} around`); }
      job.label = `hunting a ${nice(a.name)}`;
      if (!bot.heldItem || !/sword|axe/.test(bot.heldItem.name)) { const w = best("sword") || best("axe"); if (w) await bot.equip(reg.itemsByName[w].id, "hand").catch(() => {}); }
      const dead = await fightOnce(job, a, 25 * SEC);
      if (dead) { got++; await pickUp(job, 3000); }
    }
    return "hunted for food";
  },
  async fight(job) {
    for (let n = 0; n < 6; n++) {
      const m = near(isHostile, 20)[0];
      if (!m) return n ? "cleared the area" : "nothing to fight";
      job.label = `fighting a ${nice(m.name)}`;
      await fightOnce(job, m, 30 * SEC);
    }
    return "fought off the mobs";
  },
  async explore(job) {
    const p = bot.entity.position, a = Math.random() * Math.PI * 2, r = 40 + Math.random() * 40;
    const goal = new goals.GoalNearXZ ? new goals.GoalNearXZ(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, 4) : new goals.GoalXZ(Math.round(p.x + Math.cos(a) * r), Math.round(p.z + Math.sin(a) * r));
    try { await go(job, goal, 50 * SEC); } catch (e) { if (e instanceof Stop) throw e; }
    let biome = ""; try { biome = nice(bot.blockAt(bot.entity.position)?.biome?.name || ""); } catch {}
    return biome ? `wandered into a ${biome}` : "had a look around";
  },
  async follow(job) {
    for (;;) {
      await safe(job);
      const p = bot.players[job.target]?.entity;
      if (!p) { await wait(2 * SEC); check(job); if (!bot.players[job.target]) throw new Error(`${job.target} isn't in the world`); continue; }
      bot.pathfinder.setGoal(new goals.GoalFollow(p, 3), true);
      await wait(SEC); check(job);
    }
  },
  async come(job) {
    const p = bot.players[job.target]?.entity;
    if (!p) throw new Error(job.target ? `can't see ${job.target}` : "can't see anyone to come to");
    await go(job, new goals.GoalNear(p.position.x, p.position.y, p.position.z, 2), 60 * SEC);
    return `came over to ${job.target}`;
  },
  async sleep(job) {
    if (bot.time.isDay && !bot.isRaining) return "it's daytime, no need to sleep";
    const bed = bot.findBlock({ matching: (bl) => bot.isABed(bl), maxDistance: 32 });
    if (!bed) throw new Error("no bed nearby");
    await go(job, new goals.GoalLookAtBlock(bed.position, bot.world), 30 * SEC);
    await bot.sleep(bed);
    event("sleep", "went to bed", false);
    while (bot.isSleeping) { await wait(SEC); if (job.stop) { await bot.wake().catch(() => {}); throw new Stop(); } }
    return "slept through the night";
  },
  async stay(job) {
    for (;;) { await safe(job); const t = near((e) => e.type === "player", 12)[0] || near(isHostile, 12)[0]; if (t) await bot.lookAt(t.position.offset(0, t.height || 1.6, 0)).catch(() => {}); await wait(2 * SEC); check(job); }
  },
};
const LABEL = { wood: "chopping wood", tools: "crafting tools", mine: "mining", hunt: "hunting for food", fight: "fighting mobs", explore: "exploring",
  follow: "following", come: "heading over", sleep: "going to bed", stay: "staying put" };

async function fightOnce(job, target, ms) {
  check(job);
  bot.pvp.attack(target);
  L.lastAttack = { id: target.id, name: target.name, at: Date.now() };
  const until = Date.now() + ms;
  while (target.isValid !== false && bot.entities[target.id] && Date.now() < until) {
    await wait(300);
    if (job.stop || L.job !== job) { bot.pvp.stop(); throw new Stop(); }
    if (L.lastAttack) L.lastAttack.at = Date.now();
  }
  bot.pvp.stop();
  return !bot.entities[target.id];
}
async function craft(job, name, times, table) {
  check(job);
  const it = reg.itemsByName[name];
  if (!it) throw new Error(`doesn't know how to make ${nice(name)}`);
  const r = bot.recipesFor(it.id, null, 1, table)[0];
  if (!r) throw new Error(`doesn't have what it takes to make ${nice(name)}`);
  await bot.craft(r, Math.max(1, times), table || undefined);
}
async function placeNear(job, name) {
  const it = bot.inventory.items().find((i) => i.name === name);
  if (!it) throw new Error(`has no ${nice(name)}`);
  const base = bot.entity.position.floored();
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [2, 0], [0, 2]]) {
    const spot = base.offset(dx, 0, dz), below = bot.blockAt(spot.offset(0, -1, 0)), at = bot.blockAt(spot);
    if (!below || !at || at.name !== "air" && at.name !== "cave_air" && at.name !== "short_grass" && at.name !== "grass" || below.boundingBox !== "block") continue;
    check(job);
    await bot.equip(it, "hand");
    try { await bot.placeBlock(below, new Vec3(0, 1, 0)); return; } catch {}
  }
  throw new Error(`no room to put the ${nice(name)} down`);
}

// ---------- running one thing at a time ----------
function stopJob() {
  const j = L.job;
  if (j) { j.stop = true; L.job = null; }
  try { bot.pathfinder.stop(); bot.pathfinder.setGoal(null); } catch {}
  try { bot.pvp.stop(); } catch {}
  try { bot.stopDigging(); } catch {}
  try { bot.clearControlStates(); } catch {}
}
async function run(what, target = "", by = "rosin") {
  if (!up || !ACT[what]) return;
  stopJob();
  const job = { what, target: String(target || ""), stop: false, by, at: Date.now() };
  job.label = LABEL[what] + (job.target && (what === "follow" || what === "come") ? " " + job.target : job.target && what !== "wood" ? " for " + nice(job.target) : "");
  L.job = job; L.idleSince = 0;
  event("doing", job.label, false, { what, by });
  try {
    const out = await ACT[what](job);
    if (L.job === job) event("done", out || `finished ${job.label}`, false, { what });
  } catch (e) {
    if (!(e instanceof Stop) && L.job === job) L.avoid.set(what, Date.now() + (by === "auto" ? 2 : 1) * 60 * SEC);   // the autopilot tries something else for a while
    if (!(e instanceof Stop) && L.job === job) event("failed", `${job.label}: ${String(e.message || e).slice(0, 120)}`, false, { what });
  } finally {
    if (L.job === job) { L.job = null; L.idleSince = Date.now(); }
  }
}
// Something attacking Rosin: it drops what it's doing, fights back, then picks the old thing up again.
function defend(mob) {
  if (L.defending || !up || (L.job && (L.job.what === "fight" || L.job.what === "hunt"))) return;
  if (mob.name === "creeper" && (bot.health ?? 20) <= 6) return;
  L.saved = L.job ? { what: L.job.what, target: L.job.target } : null;
  stopJob();
  L.defending = mob;
  if (!bot.heldItem || !/sword|axe/.test(bot.heldItem.name)) { const w = best("sword") || best("axe"); if (w) bot.equip(reg.itemsByName[w].id, "hand").catch(() => {}); }
  bot.pvp.attack(mob);
  L.lastAttack = { id: mob.id, name: mob.name, at: Date.now() };
  const t0 = Date.now();
  const iv = setInterval(() => {
    const gone = mob.isValid === false || !bot.entities[mob.id] || dist(mob) > 16 || Date.now() - t0 > 40 * SEC || !up;
    if (L.lastAttack) L.lastAttack.at = Date.now();
    if (!gone) return;
    clearInterval(iv);
    bot.pvp.stop(); L.defending = null;
    const s = L.saved; L.saved = null;
    if (s && up) setTimeout(() => { if (!L.job && !L.defending) run(s.what, s.target, "resume"); }, 1500);
    else L.idleSince = Date.now();
  }, 500);
}
// The autopilot: when Rosin isn't doing anything, it picks the next thing itself, like a player would.
function pickNext(why = "") {
  if (!up || L.job || L.defending || !L.auto) return;
  const logs = count(isLog), planks = count((n) => /_planks$/.test(n)), pick = best("pickaxe");
  let what = "explore", target = "";
  const night = bot.time && !bot.time.isDay;
  if (night && bot.findBlock({ matching: (bl) => bot.isABed(bl), maxDistance: 24 })) what = "sleep";
  else if (night && near(isHostile, 12).length && (best("sword") || best("axe"))) what = "fight";
  else if ((bot.food ?? 20) <= 12 && !foods().length) what = "hunt";
  else if (!pick && logs + planks / 4 < 4) what = "wood";
  else if (!pick || (pick === "wooden_pickaxe" && has("cobblestone") >= 3) || (!best("sword") && (logs || planks >= 2))) what = "tools";
  else {
    const r = Math.random();
    what = r < 0.5 ? "mine" : r < 0.65 ? "wood" : r < 0.75 && !foods().length ? "hunt" : "explore";
  }
  if ((L.avoid.get(what) || 0) > Date.now()) what = (L.avoid.get("explore") || 0) > Date.now() ? "stay" : "explore";   // didn't work just now: go somewhere else
  run(what, target, "auto");
  if (what === "stay") setTimeout(() => { if (L.job?.what === "stay" && L.job.by === "auto") { stopJob(); L.idleSince = Date.now() - 9 * SEC; } }, 30 * SEC);
}
setInterval(() => {
  if (!up) return;
  eatIfHungry().catch(() => {});
  if (!L.job && !L.defending && L.auto && L.idleSince && Date.now() - L.idleSince > 8 * SEC) pickNext("idle");
  const m = !L.defending && near(isHostile, 4)[0];
  if (m && (m.name !== "creeper" || (bot.health ?? 20) > 6)) defend(m);
}, SEC).unref?.();

// ---------- orders from the gate ----------
process.on("message", (m) => {
  if (!m || typeof m !== "object") return;
  if (m.t === "quit") { stopJob(); try { bot.quit("Rosin is heading out"); } catch {} setTimeout(() => process.exit(0), 1500); return; }
  if (m.t !== "do" || !up) return;
  const what = String(m.what || "");
  if (what === "auto") { L.auto = m.on !== false; if (L.auto && !L.job) L.idleSince = Date.now() - 9 * SEC; return; }
  if (what === "chat") { const t = String(m.text || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200); if (t) { bot.chat(t); event("said", t, false); } return; }
  if (what === "stop") { stopJob(); L.saved = null; L.idleSince = Date.now(); event("doing", "stopped what it was doing", false, { what: "stop", by: m.by || "rosin" }); return; }
  if (!ACT[what]) return;
  let target = String(m.target || "").slice(0, 40);
  if ((what === "follow" || what === "come") && target && !bot.players[target]) {
    const hit = Object.keys(bot.players).find((n) => n.toLowerCase() === target.toLowerCase() || n.toLowerCase().includes(target.toLowerCase()));
    if (hit) target = hit;
  }
  run(what, target, m.by || "rosin");
});

// ---------- Rosin's eyes for OBS ----------
// The same viewer as prismarine-viewer's own, but only on 127.0.0.1 (prismarine-viewer listens on every address), with
// the path the gate gives it, so only the gate (behind the stage pass) reaches it.
function startView() {
  const port = Number(CFG.viewPort) || 0;
  if (!port) return;
  try {
    const pvReq = createRequire(require.resolve("prismarine-viewer/package.json"));
    const express = pvReq("express"), { WorldView } = pvReq("./viewer/lib/worldView"), { setupRoutes } = pvReq("./lib/common");   // not ./viewer: that needs canvas, for drawing on the laptop
    const prefix = String(CFG.viewPrefix || "/mc/view");
    const first = CFG.view !== "third";
    const app = express();
    const http = require("node:http").createServer(app);
    const io = pvReq("socket.io")(http, { path: prefix + "/socket.io" });
    setupRoutes(app, prefix);
    io.on("connection", (socket) => {
      socket.emit("version", bot.version);
      const wv = new WorldView(bot.world, 4, bot.entity.position, socket);   // 4 chunks: enough to see, light on the laptop
      wv.init(bot.entity.position);
      const at = () => { const p = { pos: bot.entity.position, yaw: bot.entity.yaw, addMesh: true }; if (first) p.pitch = bot.entity.pitch; socket.emit("position", p); wv.updatePosition(bot.entity.position); };
      bot.on("move", at);
      wv.listenToBot(bot);
      socket.on("disconnect", () => { bot.removeListener("move", at); wv.removeListenersFromBot(bot); });
    });
    http.listen(port, "127.0.0.1", () => { say(`Rosin's view on 127.0.0.1:${port}${prefix}/`); send({ t: "view", on: true }); });
    http.on("error", (e) => { say("view:", e.message); send({ t: "view", on: false, why: e.message }); });
  } catch (e) { say("view:", e.message); send({ t: "view", on: false, why: e.message }); }
}

process.on("disconnect", () => { try { bot.quit(); } catch {} setTimeout(() => process.exit(0), 500); });   // the gate went away
process.on("uncaughtException", (e) => { say("oops:", e.stack || e.message); });
process.on("unhandledRejection", (e) => { say("oops:", e?.message || e); });
