#!/usr/bin/env node
// Rosin's Minecraft player for Bedrock (the edition Sheamus plays): Rosin's own body in a Bedrock world, run by the
// gate (../server.mjs, "Rosin plays Minecraft") as a child process while Sheamus has it switched on.
//
// Sheamus, Dec 6: "I want rosin to be able to play minecraft on stream. With its own commentary", then "I want it to
// play bedrock" and "Rebuild for Bedrock". Rosin joins as its own player, over the network, the way a phone or an Xbox
// joins: a Bedrock server (Bedrock Dedicated Server or any other), a Realm, or a friend's world. Nothing on Sheamus's
// own PC or console or in his game is opened, read or changed (no add-ons, no game files, no game memory).
//
// It talks to the gate the same way the Java player (player.mjs) does, so the gate and the Rosin page don't care which
// edition it is:
//   - it plays: chops wood, crafts its tools, mines, hunts, explores, follows or comes to a player, sleeps, fights back
//     when something attacks it, eats when hungry, and picks its own next thing when nothing's asked of it (autopilot).
//   - it reports what it's doing and how it's doing every 2 seconds ({t:"state"}), and what happens ({t:"event"}).
//     The Rosin page turns those into Rosin's spoken commentary; this file never speaks for Rosin.
//   - it shows a map of where Rosin is for OBS (Bedrock has no 3D viewer like Java's): a top-down map page on
//     127.0.0.1 only, which the gate passes on behind the stage pass (/mc/watch/<pass>/), the same as the Java view.
// Orders come only from the gate: { t: "do", what, target, text, by, on } and { t: "quit" }.
//
// Settings come in MC_PLAYER (JSON): join ("server" | "realm" | "friend"), host, port (19132), realm (a Realm's name or
// invite code), friend (whose world to join), name, auth ("offline" | "microsoft"), viewPort, viewPrefix, auto, profiles.
// A Realm or a friend's world needs Rosin's own Microsoft account (auth "microsoft"); its sign-in code goes to the gate.
// It runs at a lower CPU priority than the AI model on the same laptop and only keeps a small part of the world.
import { createRequire, Module } from "node:module";
import { setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createServer } from "node:http";

const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), "package.json"));
const SEC = 1000;
const CFG = (() => { try { return JSON.parse(process.env.MC_PLAYER || "{}"); } catch { return {}; } })();
const send = (m) => { try { process.send?.(m); } catch {} };
const say = (...a) => console.log(new Date().toISOString(), "minecraft:", ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try { setPriority(10); } catch {}   // the AI model on this laptop comes first

// raknet-native ships ready-built for Linux, Windows and Mac, but only looks for the build matching the exact system
// version. Fall back to the build it ships for this kind of system, so nothing has to be compiled on the laptop.
(function fixRaknet() {
  try { require("raknet-native"); return; } catch {}
  try {
    const dir = dirname(require.resolve("raknet-native/package.json"));
    const fb = require(join(dir, "helpers/buildPath.js")).getFallbackPath?.();
    if (!fb) return;
    const id = require.resolve("raknet-native/binding.js");
    const m = new Module(id); m.filename = id; m.loaded = true; m.exports = require(fb);
    require.cache[id] = m;
    delete require.cache[require.resolve("raknet-native")];
    require("raknet-native");
  } catch (e) { say("raknet:", e.message); }
})();

const bp = require("bedrock-protocol");
const { XboxClient } = require("prismarine-xbox-services");

// what went wrong, in words for the page (the raw message stays in the log)
function plainWhy(e) {
  const m = String(e?.message || e || "");
  const whose = mode === "friend" ? (CFG.friend ? `${CFG.friend}'s world` : "your world") : mode === "realm" ? "the Realm" : "the server";
  if (/Authentication failed, timed out/i.test(m)) return "The sign-in code ran out before Rosin got the go-ahead. A fresh code shows in a moment: enter that one, with Rosin's account.";
  if (/device token|device code/i.test(m)) return "Microsoft didn't accept the sign-in. A fresh code shows in a moment: enter that one, with Rosin's account.";
  if (/^NOMATCH/.test(m)) return `Rosin can't find a world for "${CFG.friend}". Open worlds it can see: ${m.slice(8) || "none"}. Put your gamertag or the world's name in the box.`;
  if (/any sessions|session to connect/i.test(m)) return `Rosin's signed in, but it can't see ${whose} open. Open the world (multiplayer on, friends can join) and check Rosin's account is on your friends list.`;
  if (/Nethernet ID/i.test(m)) return `Rosin found ${whose}, but it isn't taking friends right now. Check the world's multiplayer settings.`;
  if (/Signalling/i.test(m)) return "Couldn't reach Minecraft's connection service in time. Rosin tries again shortly.";
  if (/Connect timed out/i.test(m)) return `Rosin found ${whose} but connecting timed out. Keep the world open; Rosin tries again shortly.`;
  return m.slice(0, 200) || "Something went wrong joining.";
}
const { Vec3 } = require("vec3");

// ---------- joining ----------
const mode = ["realm", "friend"].includes(CFG.join) ? CFG.join : "server";
const auth = mode !== "server" || CFG.auth === "microsoft" ? "microsoft" : "offline";
const opts = {
  host: String(CFG.host || "127.0.0.1"), port: Number(CFG.port) || 19132,
  username: String(CFG.name || "RosinHost").slice(0, 16), offline: auth === "offline",
  // Some servers (Dragonfly-based ones, for example) turn away about half of all joins from bots like this one, by the
  // random id RakNet picks, and block the address for 10 s. So give up on a join that hasn't even started after 7 s:
  // the gate tries again 10 s later with a fresh id. A friend's world goes over NetherNet and needs longer.
  // a friend's world: finding it through Xbox + the WebRTC handshake can take a while, so 60 s, and 30 s for the
  // signalling socket (its default is 15)
  viewDistance: 4, connectTimeout: (mode === "friend" ? 60 : 7) * SEC, conLog: null,
};
// webrtc: "auto" uses @roamhq/wrtc (libwebrtc, better at getting through NAT/TURN) when it's installed, else werift
// Dec 11 log: every message Rosin sent his world came back "Player not found." from the signalling service, then
// connecterror:14 (no answer). bedrock-protocol talks to the old signalling service for friends' worlds and only moves
// to the new JSON-RPC one if the old one won't connect at all. his world (Minecraft 1.26, NetherNetId) is only on the
// new one, so go straight there, same as it already does for Realms
if (mode === "friend") opts.nethernet = { signallingConnectTimeout: 30 * SEC, webrtcBackend: "auto", _signallingProtocol: "jsonrpc" };
// Sheamus, Dec 10: it finds the world, then "left" ~20 s later with no error. so while joining a friend's world,
// log the connection steps (signalling, ICE, WebRTC state) to the gate's journal. switched off once Rosin's in
const dbg = require("debug");
let joinLog = false, lastConnErr = "";
const host = { nid: "", pmsg: "" };
const spoof = { proto: 0, version: "" };   // set when the world is newer than bedrock-protocol knows (see pickSession)   // the world Rosin is joining: its NetherNet number and its messaging GUID
if (mode === "friend") {
  try { require("@roamhq/wrtc"); say("webrtc: wrtc"); } catch { say("webrtc: werift (wrtc not installed)"); }
  // Dec 11: String() throws on objects with no prototype ("Cannot convert object to primitive value"), and the
  // signalling messages are those. the throw came out of the join itself, so the log was what kept Rosin out. inspect
  // copes with anything, and the log never gets to stop a join again
  const { inspect } = require("node:util");
  const asText = (x) => (typeof x === "string" ? x : inspect(x, { depth: 3, breakLength: Infinity }));
  dbg.log = (...a) => { try { say("[join]", ...a.map((x) => asText(x).replace(/\u001b\[[0-9;]*m/g, "").slice(0, 300))); } catch {} };
  dbg.enable("nethernet*,bedrock-protocol:nethernet*,minecraft-protocol");   // minecraft-protocol: the signalling messages
  joinLog = true;
  // Dec 11: on the JSON-RPC service his world still never answers, and the service's replies to what Rosin sends only
  // show up as "Unhandled JSON-RPC message <id>". log what they say (an error, or ok), and the first thing Rosin sends
  try {
    const { NethernetSignal } = require("bedrock-protocol/src/nethernet/signalling");
    const onRpc = NethernetSignal.prototype._onJsonRpcMessage;
    NethernetSignal.prototype._onJsonRpcMessage = function (m) {
      try { if (m && m.id !== undefined && !this._pendingRequests?.has(m.id) && !m.method) say("[join] reply", JSON.stringify(m.error || (m.result ?? null)).slice(0, 300)); } catch {}
      return onRpc.call(this, m);
    };
    // Dec 11 log: the JSON-RPC service turned down everything Rosin sent ("toPlayerId ... could not be converted to
    // System.Guid"). bedrock-protocol addresses the world by its NetherNet number, but this service wants the GUID the
    // world advertises beside it (PmsgId). so send to that GUID, and treat what comes back from it as from the world
    const write = NethernetSignal.prototype.write;
    let shown = 0;
    NethernetSignal.prototype.write = function (sig) {
      const swap = this._protocol === "jsonrpc" && host.pmsg && sig && String(sig.networkId) === host.nid;
      try { if (shown++ < 2) say("[join] sending", String(sig?.type), "to", swap ? `${host.nid} (as ${host.pmsg})` : String(sig?.networkId), "as", String(this.networkId)); } catch {}
      if (!swap) return write.call(this, sig);
      const was = sig.networkId;
      sig.networkId = host.pmsg;
      try { return write.call(this, sig); } finally { sig.networkId = was; }
    };
    const emit = NethernetSignal.prototype.emit;
    NethernetSignal.prototype.emit = function (name, sig, ...rest) {
      if (name === "signal" && host.pmsg && sig && String(sig.networkId).toLowerCase() === host.pmsg.toLowerCase()) sig.networkId = host.nid;
      return emit.call(this, name, sig, ...rest);
    };
  } catch (e) { say("[join] couldn't hook the signalling log:", e.message); }
  opts.conLog = (...a) => { try { if (/connecterror:\d+/.test(String(a[0]))) lastConnErr = String(a[0]); say("[join]", ...a); } catch {} };
}
if (/^1\.\d+\.\d+$/.test(String(CFG.version || ""))) opts.version = String(CFG.version);   // otherwise it asks the server which it runs
if (auth === "microsoft") {
  opts.profilesFolder = CFG.profiles || undefined;
  opts.onMsaCode = (d) => send({ t: "code", code: d.user_code, url: d.verification_uri, expires: Date.now() + (d.expires_in || 900) * SEC });
}
// Sign in first, on its own, so the gate knows the moment the code's been used (and drops it from the page) instead
// of the page showing the old code until Rosin's actually in the world. Same settings bedrock-protocol would use
// (the Switch title, which is why microsoft.com/link says "Minecraft for Nintendo Switch"), so it reuses this sign-in.
if (auth === "microsoft" && opts.profilesFolder) {
  const { Authflow, Titles } = require("prismarine-auth");
  Object.assign(opts, { authTitle: Titles.MinecraftNintendoSwitch, deviceType: "Nintendo", flow: "live" });
  opts.authflow = new Authflow(opts.username, opts.profilesFolder, opts, opts.onMsaCode);
  try {
    await opts.authflow.getXboxToken();
    say("signed in");
    send({ t: "signedin" });
  } catch (e) {
    say("sign-in failed:", e.message);
    send({ t: "error", why: plainWhy(e), signin: true });
    await wait(300);
    process.exit(1);
  }
}
if (mode === "realm") {
  const r = String(CFG.realm || "").trim();
  const code = r.replace(/^https?:\/\/realms\.gg\//i, "");
  if (/^[A-Za-z0-9_-]{8,}$/.test(code) && !/\s/.test(r) && /\d/.test(code)) opts.realms = { realmInvite: code };
  else opts.realms = { pickRealm: (list) => list.find((x) => String(x.name || "").toLowerCase() === r.toLowerCase()) || list.find((x) => r && String(x.name || "").toLowerCase().includes(r.toLowerCase())) || list[0] };
}
if (mode === "friend") {
  // Sheamus, Dec 10: it was matching on the player name but the friends list goes by world names. so the box takes
  // either: his gamertag (matched to the world's owner by xuid, or the host name) or the world's name. never grabs
  // some other friend's world just because it's first in the list
  const norm = (t) => String(t || "").toLowerCase().replace(/#\d+$/, "").replace(/[^\p{L}\p{N}]/gu, "");
  const want = norm(CFG.friend);
  opts.world = {
    pickSession: async (list) => {
      for (const s of list.slice(0, 3)) { try { say("[join] world's connections:", JSON.stringify(s.customProperties?.SupportedConnections ?? null).slice(0, 400)); } catch {} }
      const rows = list.map((s) => ({ s, host: String(s.customProperties?.hostName || ""), world: String(s.customProperties?.worldName || ""),
        owner: String(s.ownerXuid || s.customProperties?.ownerId || "") }));
      say("open worlds:", rows.map((r) => `"${r.world}" hosted by ${r.host || "?"} (${r.owner})`).join("; ") || "none");
      send({ t: "worlds", list: rows.slice(0, 8).map((r) => ({ world: r.world.slice(0, 60), host: r.host.slice(0, 40) })) });
      let xuid = "";
      try { xuid = (await new XboxClient(opts.authflow, {}).getProfile({ gamertag: String(CFG.friend).replace(/#\d+$/, "") })).xuid; } catch {}
      const hit = rows.find((r) => xuid && r.owner === xuid) || rows.find((r) => norm(r.host) === want) || rows.find((r) => norm(r.world) === want)
        || rows.find((r) => want && (norm(r.host).includes(want) || norm(r.world).includes(want)));
      if (!hit) {
        const seen = rows.map((r) => `${r.world || "a world"}${r.host ? " (" + r.host + ")" : ""}`).slice(0, 5).join(", ");
        throw new Error(`NOMATCH ${seen}`);
      }
      const conn = (hit.s.customProperties?.SupportedConnections || []).find((c) => c?.NetherNetId) || {};
      host.nid = String(conn.NetherNetId || ""); host.pmsg = /^[0-9a-f-]{36}$/i.test(String(conn.PmsgId || "")) ? String(conn.PmsgId) : "";
      // Dec 11 log: Rosin got all the way through (connected), then the world dropped it straight away with no reason.
      // bedrock-protocol asks a server which version it runs, but never a friend's world: it just uses the newest it
      // knows. so take the version from the world's listing (unless one's set on the Rosin page)
      if (!opts.version) {
        const cp = hit.s.customProperties || {};
        const { Versions } = require("bedrock-protocol/src/options");
        const proto = Number(cp.protocol);
        const v = Object.keys(Versions).find((k) => proto && Versions[k] === proto) || (Versions[String(cp.version || "")] ? String(cp.version) : "");
        // Dec 11: his world went to 1.26.70 before bedrock-protocol had it. a world newer than the newest it knows: join
        // with the newest it knows but tell the world it's the world's version. works as long as the update didn't
        // change the packets Rosin uses. Dec 16: bedrock-protocol 3.62.0 knows 1.26.70 (his game's 26.71 is the same
        // protocol, 2259), so this only kicks in again when Minecraft gets ahead of it next time
        const newest = Object.keys(Versions).sort((a, b) => Versions[b] - Versions[a])[0];
        if (!v && proto > Versions[newest]) { spoof.proto = proto; spoof.version = String(cp.version || ""); opts.version = newest; }
        say("[join] world runs", String(cp.version || "?"), "protocol", String(cp.protocol || "?"),
          v ? `-> joining as ${v}` : spoof.proto ? `-> newer than Rosin knows: joining as ${newest}, saying it's ${spoof.version || proto}` : "-> no match, using the newest");
        if (v) opts.version = v;
      }
      say(`joining "${hit.world}" hosted by ${hit.host}`);
      send({ t: "picked", world: hit.world.slice(0, 60), host: hit.host.slice(0, 40) });
      return hit.s;
    },
  };
}
const client = bp.createClient(opts);
if (mode === "friend") {
  // the world checks the version number Rosin sends before anything else: say the world's own (see spoof above)
  const withVersion = (fn) => function (name, params, ...rest) {
    if (spoof.proto && params && name === "request_network_settings") params = { ...params, client_protocol: spoof.proto };
    if (spoof.proto && params && name === "login") params = { ...params, protocol_version: spoof.proto };
    return fn.call(this, name, params, ...rest);
  };
  client.queue = withVersion(client.queue);
  client.write = withVersion(client.write);
  // and the version written into the login itself
  let makeChain;
  Object.defineProperty(client, "createClientUserChain", {
    configurable: true,
    get: () => makeChain,
    set: (fn) => {
      makeChain = (...a) => {
        if (!spoof.version) return fn(...a);
        const was = client.options.version;
        client.options.version = spoof.version;
        try { return fn(...a); } finally { client.options.version = was; }
      };
    },
  });
}

let md = null, reg = null, Chunk = null, up = false, closing = false;
const L = { job: null, saved: null, defending: null, lastAttack: null, lastHurtEv: 0, wasDay: null, rain: false, idleSince: Date.now(),
  seenOres: new Map(), picked: new Map(), avoid: new Map(), auto: CFG.auto !== false, deaths: 0, kills: 0, lastAte: 0, lastEat: 0, stuck: 0, lastHurtBy: "" };
let evId = 0;
function event(kind, text, big = false, more = {}) {
  send({ t: "event", e: { id: ++evId, at: Date.now(), kind, text: String(text).slice(0, 200), big: !!big, ...more } });
}

// ---------- the world as Rosin knows it ----------
const ME = { rid: 0n, uid: 0n, pos: null, vel: new Vec3(0, 0, 0), yaw: 0, pitch: 0, onGround: false, health: 20, food: 20, dim: "overworld",
  time: 6000, gamemode: "survival", tick: 0n, spawned: false, dead: false, teleported: false, sleeping: false };
const W = { cols: new Map(), ents: new Map(), byUid: new Map(), players: new Map(), queued: [] };
const INV = { slots: new Array(36).fill(null), held: 0, empty: null, window: null };
let ITEM = new Map(), ITEMID = new Map(), RECIPES = [], BLOCKRID = new Map();
const ck = (x, z) => `${x},${z}`;
const blockInfo = new Map();
function info(st) {
  let b = blockInfo.get(st);
  if (b) return b;
  const d = reg?.blocksByStateId?.[st];
  const name = d?.name || "air";
  const liquid = /water|lava/.test(name);
  b = { st, name, solid: d ? d.boundingBox === "block" && !liquid : false, liquid, lava: /lava/.test(name), hardness: d?.hardness ?? 0,
    material: d?.material || "", harvest: null };
  const st0 = md?.blocksByName?.[name];
  if (st0?.harvestTools) b.harvest = new Set(Object.keys(st0.harvestTools).map((id) => md.items[id]?.name).filter(Boolean));
  blockInfo.set(st, b);
  return b;
}
const AIR = { name: "air", solid: false, liquid: false, hardness: 0 };
function blockAt(x, y, z) {
  const col = W.cols.get(ck(x >> 4, z >> 4));
  if (!col?.ready) return null;   // not loaded
  if (y < -64 || y > 319) return AIR;
  const st = col.getBlockStateId({ x: x & 15, y, z: z & 15, l: 0 });
  return st === undefined ? AIR : info(st);
}
const solid = (x, y, z) => { const b = blockAt(x, y, z); return b ? b.solid : true; };
const isLog = (n) => /(_log|_stem)$/.test(n) && !n.startsWith("stripped_");
const ORE_RANK = { ancient_debris: 9, diamond_ore: 8, deepslate_diamond_ore: 8, emerald_ore: 7, deepslate_emerald_ore: 7, gold_ore: 5, deepslate_gold_ore: 5,
  nether_gold_ore: 3, iron_ore: 5, deepslate_iron_ore: 5, redstone_ore: 4, deepslate_redstone_ore: 4, lit_redstone_ore: 4, lit_deepslate_redstone_ore: 4,
  lapis_ore: 4, deepslate_lapis_ore: 4, copper_ore: 3, deepslate_copper_ore: 3, coal_ore: 3, deepslate_coal_ore: 3, quartz_ore: 2 };
const STONE = new Set(["stone", "deepslate", "cobblestone", "andesite", "diorite", "granite", "tuff", "cobbled_deepslate"]);
// Never break anybody's build.
const KEEP = /bed|chest|furnace|barrel|torch|door|sign|fence|glass|wool|planks|bricks|stairs|slab|crafting_table|lantern|carpet|bookshelf|rail|shulker|bell|anvil|portal|spawner|bedrock|obsidian|frame|beacon/;
const nice = (n) => String(n || "").replace(/^minecraft:/, "").replace(/^deepslate_/, "").replace(/^lit_/, "").replace(/_/g, " ");
const HOSTILE = new Set(["zombie", "skeleton", "creeper", "spider", "cave_spider", "witch", "enderman", "drowned", "husk", "stray", "slime", "phantom",
  "pillager", "vindicator", "zombie_villager", "zombie_villager_v2", "silverfish", "blaze", "ghast", "magma_cube", "hoglin", "piglin_brute", "wither_skeleton", "bogged",
  "breeze", "warden", "creaking", "guardian", "elder_guardian", "evocation_illager", "ravager", "vex", "zoglin", "endermite", "shulker"]);
const FOOD_ANIMALS = new Set(["cow", "pig", "sheep", "chicken", "rabbit", "mooshroom"]);
const FOOD = { cooked_beef: 8, cooked_porkchop: 8, golden_carrot: 6, cooked_mutton: 6, cooked_salmon: 6, cooked_chicken: 6, rabbit_stew: 10, mushroom_stew: 6,
  beetroot_soup: 6, pumpkin_pie: 8, bread: 5, baked_potato: 5, cooked_rabbit: 5, cooked_cod: 5, apple: 4, golden_apple: 4, carrot: 3, beef: 3, porkchop: 3,
  mutton: 2, chicken: 2, rabbit: 3, potato: 1, cookie: 2, melon_slice: 2, sweet_berries: 2, glow_berries: 2, beetroot: 1, cod: 2, salmon: 2, dried_kelp: 1 };

// ---------- packets in ----------
client.on("start_game", (p) => {
  md = require("minecraft-data")("bedrock_" + client.options.version);
  reg = require("prismarine-registry")("bedrock_" + client.options.version);
  ME.rid = BigInt(p.runtime_entity_id); ME.uid = BigInt(p.entity_id);
  ME.pos = feet(p.player_position); ME.yaw = p.rotation?.z ?? 0; ME.pitch = p.rotation?.x ?? 0;
  ME.dim = p.dimension || "overworld"; ME.gamemode = p.player_gamemode || "survival";
  ME.time = Number(p.current_tick ?? 0) % 24000; ME.tick = BigInt(p.current_tick ?? 0);
  W.startGame = p;
});
client.on("item_registry", (p) => {
  if (!W.startGame || !p.itemstates?.length) return;
  try { reg.handleStartGame({ ...W.startGame, itemstates: p.itemstates }); } catch (e) { say("registry:", e.message); }
  ITEM = new Map(); ITEMID = new Map();
  for (const it of p.itemstates) { const n = String(it.name).replace(/^minecraft:/, ""); ITEM.set(Number(it.runtime_id), n); ITEMID.set(n, Number(it.runtime_id)); }
  for (const [rid, v] of Object.entries(reg.blocksByRuntimeId || {})) BLOCKRID.set(v.stateId, Number(rid));
  Chunk = require("prismarine-chunk/src/bedrock/1.18/chunk")(reg);
  for (const q of W.queued.splice(0)) chunkIn(q);
});
const feet = (v) => new Vec3(v.x, v.y - 1.62, v.z);
client.on("level_chunk", (p) => { if (!Chunk) { W.queued.push(p); if (W.queued.length > 200) W.queued.shift(); } else chunkIn(p); });
function chunkIn(p) {
  try {
    const col = new Chunk({ x: p.x, z: p.z });
    if (p.highest_subchunk_count == null && p.sub_chunk_count < 1000) { col.networkDecodeNoCache(p.payload, p.sub_chunk_count); col.ready = true; }
    else {
      // The server sends the chunk's blocks on request, one 16-block slice at a time, bottom up.
      const n = Math.max(0, Math.min(40, p.highest_subchunk_count ?? 24)), lo = dimId() === 0 ? -4 : 0;
      const requests = [];
      for (let i = 0; i < n; i++) requests.push({ x: 0, y: lo + i, z: 0 });
      if (n) client.queue("subchunk_request", { dimension: dimId(), origin: { x: p.x, y: 0, z: p.z }, requests });
      else col.ready = true;
    }
    W.cols.set(ck(p.x, p.z), col);
    trimChunks();
  } catch (e) { say("chunk:", e.message); }
}
client.on("subchunk", (p) => {
  for (const e of p.entries || []) {
    if (e.result !== "success" && e.result !== "success_all_air") continue;
    const cx = p.origin.x + e.dx, cz = p.origin.z + e.dz, cy = p.origin.y + e.dy;
    const col = W.cols.get(ck(cx, cz));
    if (!col) continue;
    col.ready = true;
    if (e.result === "success_all_air") continue;
    try { col.networkDecodeSubChunkNoCache(cy, e.payload); } catch (err) { say("subchunk:", err.message); }
  }
});
const dimId = () => ({ overworld: 0, nether: 1, the_end: 2, end: 2 })[ME.dim] ?? 0;
function trimChunks() {
  if (!ME.pos || W.cols.size < 200) return;
  const cx = Math.floor(ME.pos.x) >> 4, cz = Math.floor(ME.pos.z) >> 4;
  for (const k of W.cols.keys()) { const [x, z] = k.split(",").map(Number); if (Math.abs(x - cx) > 6 || Math.abs(z - cz) > 6) W.cols.delete(k); }
}
function setBlock(pos, rid) {
  const col = W.cols.get(ck(pos.x >> 4, pos.z >> 4));
  if (!col) return;
  const st = reg?.blocksByRuntimeId?.[rid]?.stateId ?? rid;
  try { col.setBlockStateId({ x: pos.x & 15, y: pos.y, z: pos.z & 15, l: 0 }, st); } catch {}
  W.changed = Date.now();
}
client.on("update_block", (p) => { if (!p.layer) setBlock(p.position, p.block_runtime_id); });
client.on("update_subchunk_blocks", (p) => { for (const b of p.blocks || []) setBlock(b.position, b.runtime_id); });
client.on("network_chunk_publisher_update", () => trimChunks());
client.on("change_dimension", (p) => { ME.dim = p.dimension || "overworld"; W.cols.clear(); W.ents.clear(); });

// entities
function addEnt(rid, uid, type, pos, more = {}) {
  const e = { rid: BigInt(rid), uid: BigInt(uid ?? rid), type: String(type || ""), name: String(type || "").replace(/^minecraft:/, ""), pos: new Vec3(pos.x, pos.y, pos.z), ...more };
  W.ents.set(e.rid, e); W.byUid.set(e.uid, e.rid);
  return e;
}
client.on("add_entity", (p) => addEnt(p.runtime_id, p.unique_id, p.entity_type, p.position));
client.on("add_player", (p) => { addEnt(p.runtime_id, p.unique_id, "minecraft:player", feet(p.position), { player: true, username: p.username }); W.players.set(String(p.uuid), p.username); });
client.on("add_item_entity", (p) => addEnt(p.runtime_entity_id, p.entity_id_self, "minecraft:item", p.position, { item: ITEM.get(p.item?.network_id) || "", count: p.item?.count || 1 }));
client.on("move_entity", (p) => {
  const e = W.ents.get(BigInt(p.runtime_entity_id));
  if (e) e.pos = e.player ? feet(p.position) : new Vec3(p.position.x, p.position.y, p.position.z);
});
client.on("move_entity_delta", (p) => {
  const e = W.ents.get(BigInt(p.runtime_entity_id));
  if (!e) return;
  if (p.x != null) e.pos.x = p.x;
  if (p.y != null) e.pos.y = e.player ? p.y - 1.62 : p.y;
  if (p.z != null) e.pos.z = p.z;
});
client.on("move_player", (p) => {
  const rid = BigInt(p.runtime_id);
  if (rid === ME.rid) {
    ME.pos = feet(p.position); ME.vel = new Vec3(0, 0, 0);
    if (p.mode === "teleport" || p.mode === "reset") ME.teleported = true;
    return;
  }
  const e = W.ents.get(rid);
  if (e) e.pos = feet(p.position);
});
client.on("correct_player_move_prediction", (p) => { ME.pos = feet(p.position); ME.vel = new Vec3(p.delta.x, p.delta.y, p.delta.z); ME.onGround = !!p.on_ground; });
client.on("remove_entity", (p) => {
  const uid = BigInt(p.entity_id_self), rid = W.byUid.get(uid);
  if (rid == null) return;
  const e = W.ents.get(rid);
  W.byUid.delete(uid); W.ents.delete(rid);
  if (e) entityGone(e);
});
client.on("take_item_entity", (p) => {
  const e = W.ents.get(BigInt(p.runtime_entity_id));
  if (e && BigInt(p.target) === ME.rid) gotItem(e.item, e.count);
});
client.on("entity_event", (p) => {
  const rid = BigInt(p.runtime_entity_id);
  if (p.event_id === "death_animation") { const e = W.ents.get(rid); if (e) { e.dead = true; entityGone(e); } }
  if (p.event_id === "hurt_animation" && rid === ME.rid) hurt();
});
client.on("player_list", (p) => {
  const r = p.records;
  for (const x of r?.records || []) {
    if (r.type === "add") { if (x.username && !W.players.has(String(x.uuid))) { W.players.set(String(x.uuid), x.username); if (up && x.username !== client.username) event("player", `${x.username} joined the world`, false, { who: x.username }); } }
    else { const n = W.players.get(String(x.uuid)); W.players.delete(String(x.uuid)); if (n && up && n !== client.username) event("player", `${n} left the world`, false, { who: n }); }
  }
});

// Rosin itself
client.on("update_attributes", (p) => {
  if (BigInt(p.runtime_entity_id) !== ME.rid) return;
  for (const a of p.attributes || []) {
    if (a.name === "minecraft:health") {
      const h = a.current;
      if (h < ME.health - 0.01 && h > 0) hurt();
      if (h <= 0 && !ME.dead) died();
      ME.health = h;
    }
    if (a.name === "minecraft:player.hunger") ME.food = a.current;
  }
});
client.on("set_health", (p) => { if (p.health <= 0 && !ME.dead) died(); ME.health = p.health; });
// Respawning: the real server offers it (respawn, state 1) and waits for the player to say it's ready (state 2). Some
// servers wait for the player to ask first, so Rosin asks by itself two seconds after dying either way.
function askRespawn(pos) {
  if (ME.askedRespawn) return;
  ME.askedRespawn = true;
  client.queue("respawn", { position: pos || { x: 0, y: 0, z: 0 }, state: 2, runtime_entity_id: ME.rid });
  client.queue("player_action", { runtime_entity_id: ME.rid, action: "respawn", position: { x: 0, y: 0, z: 0 }, result_position: { x: 0, y: 0, z: 0 }, face: -1 });
}
client.on("respawn", (p) => {
  if (p.state !== 1 || !ME.dead) return;
  ME.pos = feet(p.position); ME.vel = new Vec3(0, 0, 0);
  askRespawn(p.position);
  ME.dead = false; ME.askedRespawn = false; ME.health = 20; ME.food = 20; ME.teleported = true;
  event("respawned", "back on its feet at the spawn point");
  setTimeout(() => { if (up && !ME.dead && !L.job && !L.defending) pickNext("respawned"); }, 3 * SEC);
});
client.on("set_time", (p) => {
  ME.time = ((p.time % 24000) + 24000) % 24000;
  const day = isDay();
  if (up && L.wasDay !== null && day !== L.wasDay) event("time", day ? "the sun came up" : "night fell, mobs come out now", !day);
  L.wasDay = day;
});
client.on("level_event", (p) => {
  const ev = String(p.event || "");
  if (ev === "start_rain" || ev === "stop_rain") {
    const r = ev === "start_rain";
    if (up && r !== L.rain) event("weather", r ? "it started raining" : "the rain stopped");
    L.rain = r;
  }
});
client.on("set_player_game_type", (p) => { ME.gamemode = p.gamemode; });
const isDay = () => ME.time < 12500 || ME.time > 23500;
const timeWord = () => { const t = ME.time; return t < 1000 ? "sunrise" : t < 11500 ? "day" : t < 13000 ? "sunset" : t < 23000 ? "night" : "sunrise"; };

// inventory
client.on("inventory_content", (p) => {
  if (p.window_id !== "inventory" && p.window_id !== 0) return;
  INV.slots = (p.input || []).slice(0, 36).map((it) => (it && it.network_id ? it : null));
  if (!INV.empty) INV.empty = (p.input || []).find((it) => !it?.network_id) || null;
  while (INV.slots.length < 36) INV.slots.push(null);
});
client.on("inventory_slot", (p) => {
  if (p.window_id !== "inventory" && p.window_id !== 0) return;
  if (p.slot >= 0 && p.slot < 36) INV.slots[p.slot] = p.item?.network_id ? p.item : null;
});
client.on("player_hotbar", (p) => { if (p.select_slot) INV.held = p.selected_slot; });
client.on("container_open", (p) => { INV.window = p; });
client.on("container_close", () => { INV.window = null; });
client.on("crafting_data", (p) => {
  RECIPES = [];
  for (const r of p.shaped_recipes || []) RECIPES.push({ ...r, shaped: true });
  for (const r of p.shapeless_recipes || []) RECIPES.push({ ...r, shaped: false });
});
const itemName = (it) => (it?.network_id ? ITEM.get(it.network_id) || "" : "");
const items = () => INV.slots.map((it, slot) => ({ it, slot, name: itemName(it), count: it?.count || 0 })).filter((x) => x.it);
const count = (pred) => items().filter((i) => pred(i.name)).reduce((s, i) => s + i.count, 0);
const has = (name) => count((n) => n === name);
const held = () => INV.slots[INV.held] || null;
const best = (kind) => { for (const m of ["netherite", "diamond", "iron", "stone", "golden", "wooden"]) if (has(`${m}_${kind}`)) return `${m}_${kind}`; return ""; };
const foods = () => items().filter((i) => FOOD[i.name]);
function gotItem(name, n) {
  const rank = ORE_RANK[name] || ({ diamond: 8, emerald: 7, raw_gold: 5, raw_iron: 5, ancient_debris: 9, lapis_lazuli: 4, redstone: 4, raw_copper: 3, coal: 3 })[name] || 0;
  if (rank < 4) return;
  const last = L.picked.get(name) || 0;
  L.picked.set(name, Date.now());
  if (Date.now() - last > 90 * SEC) event("found", `picked up ${n || 1} ${nice(name)}`, rank >= 7);
}

// chat and server lines
client.on("text", (p) => {
  let who = p.source_name || "", msg = String(p.message || "");
  if (p.type === "raw" || p.type === "system" || p.type === "announcement") {
    const m = msg.match(/^<([^>]{1,32})>\s*(.*)$/);
    if (m) { who = m[1]; msg = m[2]; }
    else {
      if (msg.includes(client.username) && /advancement|achievement|challenge|goal/i.test(msg)) event("advancement", msg.replace(client.username, "you").slice(0, 160), true);
      return;
    }
  } else if (p.type !== "chat" && p.type !== "whisper") return;
  if (!who || who === client.username || !msg) return;
  const toMe = /\brosin\b/i.test(msg) || new RegExp("\\b" + client.username.replace(/\W/g, "") + "\\b", "i").test(msg);
  event("chat", msg.replace(/§./g, "").slice(0, 160), toMe, { who: who.replace(/§./g, "").slice(0, 32) });
});

client.on("spawn", () => {
  if (joinLog) { joinLog = false; dbg.disable(); say("in the world"); }
  up = true; ME.spawned = true;
  say(`joined ${mode === "server" ? `${opts.host}:${opts.port}` : mode} as ${client.username} (Minecraft Bedrock ${client.options.version})`);
  send({ t: "up", name: client.username, version: "Bedrock " + client.options.version });
  event("joined", `joined the world as ${client.username}`, true);
  startView();
  setTimeout(() => { if (!L.job) pickNext("just joined"); }, 4 * SEC);
});
client.on("kick", (p) => { const why = String(p.message || "kicked").replace(/§./g, "").slice(0, 200); say("kicked:", why);
  try { say("[join] kick packet:", require("node:util").inspect(p, { depth: 3, breakLength: Infinity }).slice(0, 400)); } catch {}
  send({ t: "kicked", why }); });
client.on("error", (e) => { say("error:", e.message); send({ t: "error", why: plainWhy(e) }); });
client.on("close", (why) => {
  if (closing) return; closing = true;
  const r = (why ? String(why?.reason || why) : lastConnErr).slice(0, 200);
  say("left", r);
  // connecterror:14: it sent its offer and the world never answered
  send({ t: "end", why: !up && /connecterror:14/.test(r) ? "Rosin found the world but it never answered the join. Keep it open; Rosin tries again shortly." : "" });
  setTimeout(() => process.exit(0), 200);
});

function hurt() {
  const by = near(isHostile, 6)[0] || near((x) => x.player, 5)[0];
  L.lastHurtBy = by ? (by.player ? by.username : nice(by.name)) : "";
  if (by && isHostile(by)) defend(by);
  if (Date.now() - L.lastHurtEv > 8 * SEC) {
    L.lastHurtEv = Date.now();
    setTimeout(() => !ME.dead && event("hurt", `got hit${L.lastHurtBy ? " by a " + L.lastHurtBy : ""}, ${Math.round(ME.health)} of 20 health left`, ME.health <= 8), 120);
  }
}
function died() {
  ME.dead = true; ME.askedRespawn = false; L.deaths++;
  setTimeout(() => { if (ME.dead && up) askRespawn(); }, 2 * SEC);
  stopJob(); L.saved = null; L.defending = null;
  event("died", "died" + (L.lastHurtBy ? `, last hit by ${L.lastHurtBy}` : ""), true);
}
function entityGone(e) {
  if (!L.lastAttack || e.rid !== L.lastAttack.rid || Date.now() - L.lastAttack.at > 6 * SEC) return;
  L.kills++; L.lastAttack = null;
  event("kill", `killed a ${nice(e.name)}`, isHostile(e) && e.name !== "slime");
}

// ---------- what Rosin can see ----------
const isHostile = (e) => !!e && !e.player && HOSTILE.has(e.name) && !e.dead;
const dist = (e) => (e?.pos && ME.pos ? e.pos.distanceTo(ME.pos) : Infinity);
const near = (pred, r = 16) => [...W.ents.values()].filter((e) => !e.dead && pred(e) && dist(e) <= r).sort((a, b) => dist(a) - dist(b));
const playerByName = (n) => [...W.ents.values()].find((e) => e.player && e.username === n);
function findBlocks(pred, r = 24, max = 16) {
  if (!ME.pos) return [];
  const out = [];
  const px = Math.floor(ME.pos.x), py = Math.floor(ME.pos.y), pz = Math.floor(ME.pos.z);
  for (let d = 0; d <= r && out.length < max; d++) {   // nearest shells first
    for (let x = px - d; x <= px + d; x++) for (let z = pz - d; z <= pz + d; z++) {
      if (Math.max(Math.abs(x - px), Math.abs(z - pz)) !== d) continue;
      for (let y = py - Math.min(r, 24); y <= py + Math.min(r, 16); y++) {
        const b = blockAt(x, y, z);
        if (b && b.name !== "air" && pred(b, x, y, z)) out.push({ ...b, pos: new Vec3(x, y, z) });
      }
    }
  }
  return out.sort((a, b) => a.pos.offset(0.5, 0.5, 0.5).distanceTo(ME.pos) - b.pos.offset(0.5, 0.5, 0.5).distanceTo(ME.pos)).slice(0, max);
}

function state() {
  if (!up || !ME.pos) return { up: false };
  const inv = {};
  for (const i of items()) {
    const k = isLog(i.name) ? "logs" : /_planks$/.test(i.name) ? "planks" : i.name;
    inv[k] = (inv[k] || 0) + i.count;
  }
  const keep = ["logs", "planks", "stick", "cobblestone", "coal", "raw_iron", "iron_ingot", "raw_gold", "gold_ingot", "diamond", "emerald", "redstone", "lapis_lazuli", "raw_copper"];
  const list = Object.entries(inv).filter(([k]) => keep.includes(k) || FOOD[k]).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${n} ${nice(k)}`);
  const around = near((e) => e.name !== "item" && e.type !== "minecraft:xp_orb" && (e.player || HOSTILE.has(e.name) || FOOD_ANIMALS.has(e.name) || /villager|wolf|cat|horse|fox|bee|goat|llama|parrot|turtle|panda|axolotl|frog|camel|armadillo|sniffer|allay|iron_golem/.test(e.name)), 20)
    .slice(0, 5).map((e) => ({ name: e.player ? e.username : nice(e.name), hostile: isHostile(e), player: !!e.player, d: Math.round(dist(e)) }));
  const p = ME.pos;
  return { up: true, name: client.username, version: "Bedrock " + client.options.version, health: Math.round(ME.health), food: Math.round(ME.food), level: 0,
    pos: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }, dim: String(ME.dim).replace(/^the_/, ""), biome: "",
    time: timeWord(), rain: L.rain, doing: L.defending ? { what: "fight", label: `fighting a ${nice(L.defending.name)}` } : L.job ? { what: L.job.what, label: L.job.label } : { what: "idle", label: "looking around" },
    auto: L.auto, held: nice(itemName(held())), pickaxe: nice(best("pickaxe")), sword: nice(best("sword") || best("axe")), items: list,
    near: around, players: [...new Set(W.players.values())].filter((n) => n !== client.username).slice(0, 12), deaths: L.deaths, kills: L.kills };
}
let lastSig = "";
setInterval(() => {
  const s = state();
  const sig = JSON.stringify(s);
  if (sig !== lastSig) { lastSig = sig; send({ t: "state", s }); }
}, 2 * SEC).unref?.();

// ---------- moving: Rosin's own legs ----------
// Bedrock servers move players by what the player says each tick (player_auth_input), so Rosin walks with plain
// Minecraft physics: walk speed, gravity, jumping, and bumping into blocks.
const HW = 0.3, HEIGHT = 1.8, WALK = 0.2158, SPRINT = 0.28;
const IN = { target: null, sprint: false, jump: false, actions: [], tx: null, stackReq: null, look: null };
function hits(p) {
  const x0 = Math.floor(p.x - HW + 1e-4), x1 = Math.floor(p.x + HW - 1e-4), y0 = Math.floor(p.y + 1e-4), y1 = Math.floor(p.y + HEIGHT - 1e-4);
  const z0 = Math.floor(p.z - HW + 1e-4), z1 = Math.floor(p.z + HW - 1e-4);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) if (solid(x, y, z)) return true;
  return false;
}
function moveAxis(axis, d) {
  if (!d) return false;
  const np = ME.pos.clone(); np[axis] += d;
  if (!hits(np)) { ME.pos = np; return false; }
  let lo = 0, hi = 1;
  for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; const t = ME.pos.clone(); t[axis] += d * mid; if (hits(t)) hi = mid; else lo = mid; }
  ME.pos[axis] += d * lo;
  return true;
}
let lastTick = 0;
function physics() {
  if (!ME.pos || ME.dead || !up) return { moving: false };
  const col = W.cols.get(ck(Math.floor(ME.pos.x) >> 4, Math.floor(ME.pos.z) >> 4));
  if (!col?.ready) return { moving: false };   // the ground here hasn't arrived yet: stand still
  let moving = false, jumped = false;
  if (IN.target) {
    const dx = IN.target.x - ME.pos.x, dz = IN.target.z - ME.pos.z, d = Math.hypot(dx, dz);
    if (d > 0.05) {
      const sp = Math.min(d, IN.sprint ? SPRINT : WALK);
      ME.vel.x = (dx / d) * sp; ME.vel.z = (dz / d) * sp;
      ME.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
      moving = true;
    } else { ME.vel.x = 0; ME.vel.z = 0; }
  } else { ME.vel.x = 0; ME.vel.z = 0; }
  if (IN.jump && ME.onGround) { ME.vel.y = 0.42; jumped = true; IN.jump = false; }
  const startY = ME.pos.y;
  const vy = ME.vel.y;
  const hitY = moveAxis("y", ME.vel.y);
  ME.onGround = hitY && vy < 0;
  if (hitY) ME.vel.y = 0;
  const bx = moveAxis("x", ME.vel.x), bz = moveAxis("z", ME.vel.z);
  if ((bx || bz) && moving && ME.onGround) IN.jump = true;   // walked into a step: hop up it
  ME.vel.y = (ME.vel.y - 0.08) * 0.98;
  if (ME.onGround && ME.vel.y < 0) ME.vel.y = 0;
  if (!ME.onGround && hits(ME.pos.offset(0, -0.001, 0))) ME.onGround = true;
  ME.lastDelta = new Vec3(ME.pos.x - (ME.lastPos?.x ?? ME.pos.x), ME.pos.y - startY, ME.pos.z - (ME.lastPos?.z ?? ME.pos.z));
  ME.lastPos = ME.pos.clone();
  return { moving, jumped };
}
setInterval(() => {
  if (!up || !ME.pos) return;
  const { moving, jumped } = physics();
  if (IN.look) { ME.yaw = IN.look.yaw; ME.pitch = IN.look.pitch; }
  ME.tick++;
  const flags = [];
  if (moving) flags.push("up");
  if (jumped) flags.push("jumping", "start_jumping", "jump_pressed_raw", "jump_current_raw");
  if (ME.teleported) { flags.push("handled_teleport"); ME.teleported = false; }
  const actions = IN.actions.splice(0);
  if (actions.length) flags.push("block_action");
  const pk = {
    pitch: ME.pitch, yaw: ME.yaw, position: { x: ME.pos.x, y: ME.pos.y + 1.62, z: ME.pos.z },
    move_vector: { x: 0, z: moving ? 1 : 0 }, head_yaw: ME.yaw, input_data: flags, input_mode: "mouse", play_mode: "normal",
    interaction_model: "crosshair", interact_rotation: { x: ME.pitch, z: ME.yaw }, tick: ME.tick,
    delta: { x: ME.lastDelta?.x || 0, y: ME.lastDelta?.y || 0, z: ME.lastDelta?.z || 0 },
    transaction: undefined, item_stack_request: undefined, block_action: actions.length ? actions : undefined,
    vehicle_rotation: undefined, predicted_vehicle: undefined,
    analogue_move_vector: { x: 0, z: moving ? 1 : 0 }, camera_orientation: camDir(), raw_move_vector: { x: 0, z: moving ? 1 : 0 },
  };
  try { client.write("player_auth_input", pk); } catch (e) { if (!closing) say("move:", e.message); }
}, 50).unref?.();
function camDir() { const y = ME.yaw * Math.PI / 180, p = ME.pitch * Math.PI / 180; return { x: -Math.sin(y) * Math.cos(p), y: -Math.sin(p), z: Math.cos(y) * Math.cos(p) }; }
function lookAt(v) {
  const eye = ME.pos.offset(0, 1.62, 0), d = v.minus(eye);
  IN.look = { yaw: Math.atan2(-d.x, d.z) * 180 / Math.PI, pitch: -Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180 / Math.PI };
}

// Finding the way: A* over the blocks Rosin knows, walking, stepping up one, dropping up to three, and (when asked)
// digging through stone and dirt that is nobody's build. Never next to lava or water it would let in.
function breakable(x, y, z) {
  const b = blockAt(x, y, z);
  if (!b || !b.solid) return b ? 0 : Infinity;
  if (KEEP.test(b.name) || b.hardness < 0 || b.hardness > 20) return Infinity;
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]]) { const n = blockAt(x + dx, y + dy, z + dz); if (n?.liquid) return Infinity; }
  return 2 + breakTime(b) * 2;
}
function free(x, y, z, dig) {   // the cost of making this one block walkable, or Infinity
  const b = blockAt(x, y, z);
  if (!b) return Infinity;
  if (b.liquid) return Infinity;
  if (!b.solid) return 0;
  return dig ? breakable(x, y, z) : Infinity;
}
function findPath(goal, { dig = false, maxNodes = 4000, near: within = 0.8 } = {}) {
  if (!ME.pos) return null;
  const sx = Math.floor(ME.pos.x), sy = Math.floor(ME.pos.y + 0.01), sz = Math.floor(ME.pos.z);
  const key = (x, y, z) => `${x},${y},${z}`;
  const H = (x, y, z) => goal.h(x, y, z);
  const open = [{ x: sx, y: sy, z: sz, g: 0, f: H(sx, sy, sz), parent: null, dig: [] }];
  const seen = new Map([[key(sx, sy, sz), 0]]);
  let n = 0, bestNode = open[0];
  while (open.length && n++ < maxNodes) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const c = open.splice(bi, 1)[0];
    if (goal.done(c.x, c.y, c.z)) return walkBack(c);
    if (H(c.x, c.y, c.z) < H(bestNode.x, bestNode.y, bestNode.z)) bestNode = c;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, z = c.z + dz;
      for (const dy of [0, 1, -1, -2, -3]) {
        const y = c.y + dy;
        let cost = 1, digs = [];
        const need = (bx, by, bz) => { const k = free(bx, by, bz, dig && dy >= -1); if (k > 0 && k < Infinity) digs.push(new Vec3(bx, by, bz)); cost += k; };
        if (dy === 1) { need(c.x, c.y + 2, c.z); need(x, y, z); need(x, y + 1, z); cost += 0.5; }
        else if (dy === 0) { need(x, y, z); need(x, y + 1, z); }
        else { need(x, c.y + 1, z); for (let k = c.y; k >= y; k--) need(x, k, z); cost += -dy * 0.5; }
        if (cost === Infinity) continue;
        const below = blockAt(x, y - 1, z);
        if (!below || !below.solid) { if (dy === 0 || dy === 1) continue; if (dy > -3) continue; }
        if (below?.lava || blockAt(x, y, z)?.lava) continue;
        if (!below?.solid) continue;
        const k = key(x, y, z), g = c.g + cost;
        if ((seen.get(k) ?? Infinity) <= g) continue;
        seen.set(k, g);
        open.push({ x, y, z, g, f: g + H(x, y, z) * 1.2, parent: c, dig: digs });
        if (dy === 0 || dy === 1) break;   // a straight or up step works: don't also try dropping here
      }
    }
  }
  return goal.partial ? walkBack(bestNode) : null;
}
function walkBack(c) { const out = []; for (let n = c; n; n = n.parent) out.unshift(n); return out; }
const goalNear = (v, r) => ({ h: (x, y, z) => Math.hypot(x + 0.5 - v.x, y - v.y, z + 0.5 - v.z), done: (x, y, z) => Math.hypot(x + 0.5 - v.x, y - v.y, z + 0.5 - v.z) <= r });
const goalReach = (b, r = 4) => ({ h: (x, y, z) => Math.hypot(x + 0.5 - (b.x + 0.5), y + 1.62 - (b.y + 0.5), z + 0.5 - (b.z + 0.5)),
  done: (x, y, z) => Math.hypot(x + 0.5 - (b.x + 0.5), y + 1.62 - (b.y + 0.5), z + 0.5 - (b.z + 0.5)) <= r && !(x === b.x && z === b.z && (y === b.y || y + 1 === b.y)) });

class Stop extends Error {}
function check(job) { if (job && (job.stop || L.job !== job) && job !== DEFEND) throw new Stop(); if (ME.dead) throw new Error("died"); }
const DEFEND = { what: "defend" };
async function walkTo(job, goal, ms = 30 * SEC, { dig = false, partial = false } = {}) {
  const until = Date.now() + ms;
  for (let tries = 0; tries < 6; tries++) {
    check(job);
    const path = findPath({ ...goal, partial }, { dig });
    if (!path) throw new Error("can't find a way there");
    if (path.length <= 1) { IN.target = null; return; }
    let ok = true;
    for (let i = 1; i < path.length; i++) {
      const n = path[i];
      for (const b of n.dig || []) await dig1(job, b);
      IN.look = null;
      const center = new Vec3(n.x + 0.5, n.y, n.z + 0.5);
      if (n.y > Math.floor(ME.pos.y + 0.01) && ME.onGround) IN.jump = true;
      const t0 = Date.now();
      IN.target = center;
      while (Math.hypot(ME.pos.x - center.x, ME.pos.z - center.z) > 0.25 || Math.abs(ME.pos.y - n.y) > 0.6) {
        await wait(50); check(job);
        if (n.y > Math.floor(ME.pos.y + 0.01) && ME.onGround && Date.now() - t0 > 150) IN.jump = true;
        if (Date.now() - t0 > 2500 || Date.now() > until) { ok = false; break; }
      }
      if (!ok) break;
      if (goal.done(Math.floor(ME.pos.x), Math.floor(ME.pos.y + 0.01), Math.floor(ME.pos.z))) { IN.target = null; return; }
    }
    IN.target = null;
    if (Date.now() > until) throw new Error("took too long to get there");
    if (ok && (partial || goal.done(Math.floor(ME.pos.x), Math.floor(ME.pos.y + 0.01), Math.floor(ME.pos.z)))) return;
    await wait(200);
  }
  throw new Error("got stuck on the way");
}

// ---------- hands: holding, breaking, using ----------
let reqId = -1;
function nextReq() { reqId -= 2; if (reqId < -30000) reqId = -1; return reqId; }
const emptyItem = () => INV.empty || { network_id: 0 };
const slotRef = (slot) => ({ slot_type: { container_id: "hotbar_and_inventory" }, slot, stack_id: INV.slots[slot]?.stack_id || 0 });
const pending = new Map();
client.on("item_stack_response", (p) => {
  for (const r of p.responses || []) {
    const job = pending.get(r.request_id);
    if (r.status === "ok") {
      for (const c of r.containers || []) {
        const id = c.slot_type?.container_id;
        if (!["hotbar_and_inventory", "hotbar", "inventory"].includes(id)) continue;
        for (const s of c.slots || []) {
          if (s.slot < 0 || s.slot > 35) continue;
          if (!s.count) { INV.slots[s.slot] = null; continue; }
          const cur = INV.slots[s.slot] || job?.made?.[s.slot] || null;
          if (cur) INV.slots[s.slot] = { ...cur, count: s.count, has_stack_id: true, stack_id: s.item_stack_id ?? cur.stack_id };
        }
      }
    }
    if (job) { pending.delete(r.request_id); job.done(r.status === "ok"); }
  }
});
function stackRequest(actions, made = null) {
  return new Promise((resolve) => {
    const request_id = nextReq();
    const t = setTimeout(() => { pending.delete(request_id); resolve(false); }, 3 * SEC);
    pending.set(request_id, { made, done: (ok) => { clearTimeout(t); resolve(ok); } });
    for (const a of actions) if (typeof a.source === "object" && a.source?.stack_id === "REQ") a.source.stack_id = request_id;
    client.write("item_stack_request", { requests: [{ request_id, actions, custom_names: [], cause: "chat_public" }] });
  });
}
function select(slot) {
  INV.held = slot;
  client.write("mob_equipment", { runtime_entity_id: ME.rid, item: INV.slots[slot] || emptyItem(), slot, selected_slot: slot, window_id: "inventory" });
}
async function hold(pred) {   // put the first matching item in Rosin's hand; false if it has none
  const cur = items().find((i) => i.slot === INV.held && pred(i.name));
  if (cur) return true;
  const it = items().filter((i) => pred(i.name)).sort((a, b) => a.slot - b.slot)[0];
  if (!it) return false;
  if (it.slot < 9) { select(it.slot); await wait(100); return true; }
  let h = [...Array(9).keys()].find((s) => !INV.slots[s]);
  if (h == null) h = INV.held;
  const ok = await stackRequest([{ type_id: "swap", source: slotRef(it.slot), destination: slotRef(h) }]);
  if (ok) { const a = INV.slots[it.slot], b = INV.slots[h]; INV.slots[h] = a; INV.slots[it.slot] = b; }
  select(h); await wait(100);
  return ok;
}
async function holdNothingEdible() { const h = itemName(held()); if (FOOD[h]) { const e = [...Array(9).keys()].find((s) => !INV.slots[s]); if (e != null) select(e); } }
const TIER = { wooden: 2, stone: 4, iron: 6, diamond: 8, netherite: 9, golden: 12 };
function toolFor(b) {
  const kind = /pickaxe/.test(b.material) ? "pickaxe" : /axe/.test(b.material) ? "axe" : /shovel/.test(b.material) ? "shovel" : /hoe/.test(b.material) ? "hoe" : "";
  if (b.harvest?.size) { const ok = [...b.harvest].filter((n) => has(n)).sort((a, c) => (TIER[c.split("_")[0]] || 0) - (TIER[a.split("_")[0]] || 0)); return ok[0] || ""; }
  return kind ? best(kind) : "";
}
const canHarvest = (b) => !b.harvest?.size || [...b.harvest].some((n) => has(n));
function breakTime(b, tool = toolFor(b)) {
  const kind = /pickaxe/.test(b.material) ? "pickaxe" : /axe/.test(b.material) ? "axe" : /shovel/.test(b.material) ? "shovel" : "";
  const speed = tool && kind && tool.endsWith(kind) ? TIER[tool.split("_")[0]] || 1 : 1;
  return (b.hardness || 0) * (canHarvest(b) ? 1.5 : 5) / speed;
}
async function dig1(job, v) {
  check(job);
  const b = blockAt(v.x, v.y, v.z);
  if (!b || !b.solid) return;
  if (KEEP.test(b.name)) throw new Error(`won't break the ${nice(b.name)}`);
  const tool = toolFor(b);
  if (tool) await hold((n) => n === tool); else await holdNothingEdible();
  lookAt(v.offset(0.5, 0.5, 0.5));
  const face = faceToward(v);
  await wait(60);
  IN.actions.push({ action: "start_break", position: { x: v.x, y: v.y, z: v.z }, face });
  client.queue("animate", { action_id: "swing_arm", runtime_entity_id: ME.rid, data: 0, has_swing_source: false, hand: "main_hand" });
  const ms = Math.ceil(breakTime(b, tool) * 1000 * 1.1) + 150;
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await wait(Math.min(250, until - Date.now()));
    if (job && (job.stop || L.job !== job) && job !== DEFEND) { IN.actions.push({ action: "abort_break", position: { x: v.x, y: v.y, z: v.z }, face }); IN.look = null; throw new Stop(); }
    client.queue("animate", { action_id: "swing_arm", runtime_entity_id: ME.rid, data: 0, has_swing_source: false, hand: "main_hand" });
  }
  IN.actions.push({ action: "predict_break", position: { x: v.x, y: v.y, z: v.z }, face });
  for (let i = 0; i < 20; i++) { await wait(60); const n = blockAt(v.x, v.y, v.z); if (!n || !n.solid) break; }
  IN.look = null;
  const n = blockAt(v.x, v.y, v.z);
  if (n?.solid) { setBlock(v, BLOCKRID.get(n.st) ?? n.st); throw new Error(`couldn't break the ${nice(b.name)}`); }
}
function faceToward(v) {
  const e = ME.pos.offset(0, 1.62, 0), d = e.minus(v.offset(0.5, 0.5, 0.5));
  const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
  if (ay >= ax && ay >= az) return d.y > 0 ? 1 : 0;
  if (ax >= az) return d.x > 0 ? 5 : 4;
  return d.z > 0 ? 3 : 2;
}
function useOnBlock(v, face = 1, click = { x: 0.5, y: 1, z: 0.5 }) {
  const b = blockAt(v.x, v.y, v.z);
  lookAt(v.offset(0.5, 0.5, 0.5));
  client.write("inventory_transaction", { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: "item_use", actions: [], transaction_data: {
    action_type: "click_block", trigger_type: "player_input", block_position: { x: v.x, y: v.y, z: v.z }, face, hotbar_slot: INV.held, hand: "main_hand",
    held_item: held() || emptyItem(), player_pos: { x: ME.pos.x, y: ME.pos.y + 1.62, z: ME.pos.z }, click_pos: click,
    block_runtime_id: b ? BLOCKRID.get(b.st) ?? 0 : 0, client_prediction: "success", client_cooldown_state: "off" } } });
}
function useInAir() {
  client.write("inventory_transaction", { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: "item_use", actions: [], transaction_data: {
    action_type: "click_air", trigger_type: "player_input", block_position: { x: 0, y: 0, z: 0 }, face: -1 & 0xff, hotbar_slot: INV.held, hand: "main_hand",
    held_item: held() || emptyItem(), player_pos: { x: ME.pos.x, y: ME.pos.y + 1.62, z: ME.pos.z }, click_pos: { x: 0, y: 0, z: 0 },
    block_runtime_id: 0, client_prediction: "success", client_cooldown_state: "off" } } });
}
function hit(e) {
  lookAt(e.pos.offset(0, e.player ? 1.6 : 1, 0));
  client.queue("animate", { action_id: "swing_arm", runtime_entity_id: ME.rid, data: 0, has_swing_source: false, hand: "main_hand" });
  client.write("inventory_transaction", { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: "item_use_on_entity", actions: [], transaction_data: {
    entity_runtime_id: e.rid, action_type: "attack", hotbar_slot: INV.held, hand: "main_hand", held_item: held() || emptyItem(),
    player_pos: { x: ME.pos.x, y: ME.pos.y + 1.62, z: ME.pos.z }, click_pos: { x: 0, y: 0, z: 0 } } } });
  L.lastAttack = { rid: e.rid, name: e.name, at: Date.now() };
}
async function pickUp(job, ms = 3 * SEC) {
  const until = Date.now() + ms;
  for (;;) {
    const it = near((e) => e.name === "item" && Math.abs(e.pos.y - ME.pos.y) < 3, 7)[0];
    if (!it || Date.now() > until) return;
    try { await walkTo(job, goalNear(it.pos, 0.9), 3 * SEC, { partial: true }); } catch (e) { if (e instanceof Stop) throw e; return; }
    await wait(250);
    if (W.ents.has(it.rid) && dist(it) < 1.5) { W.ents.delete(it.rid); }   // the server keeps it: stop chasing it
  }
}
async function eatIfHungry(force = false) {
  if (!up || L.defending || L.eating || ME.gamemode === "creative" || Date.now() - L.lastEat < 4 * SEC) return false;
  const need = force || ME.food <= 14 || (ME.health < 12 && ME.food < 20);
  if (!need) return false;
  const f = foods().sort((a, b) => FOOD[b.name] - FOOD[a.name])[0];
  if (!f) { if (ME.food <= 6 && Date.now() - L.lastAte > 120 * SEC) { L.lastAte = Date.now(); event("hungry", "is starving and has no food", true); } return false; }
  L.lastEat = Date.now(); L.eating = true;
  try {
    if (!(await hold((n) => n === f.name))) return false;
    const before = ME.food;
    useInAir();
    await wait(1700);
    useInAir();
    await wait(400);
    for (let i = 0; i < 10 && ME.food <= before; i++) await wait(100);
    if (ME.food <= before) return false;
    L.lastAte = Date.now(); event("ate", `ate ${nice(f.name)}`);
    return true;
  } catch { return false; } finally { L.eating = false; }
}
async function safe(job) { await eatIfHungry(); check(job); }

// ---------- crafting ----------
const TAGS = { "minecraft:planks": (n) => /_planks$/.test(n), "minecraft:logs": (n) => /(_log|_wood|_stem|_hyphae)$/.test(n), "minecraft:stone_tool_materials": (n) => ["cobblestone", "blackstone", "cobbled_deepslate"].includes(n),
  "minecraft:stone_crafting_materials": (n) => ["cobblestone", "blackstone", "cobbled_deepslate"].includes(n), "minecraft:coals": (n) => n === "coal" || n === "charcoal",
  "minecraft:iron_tier": (n) => n === "iron_ingot", "minecraft:wooden_slabs": (n) => /_slab$/.test(n) && !/stone|brick/.test(n) };
function ingredientMatch(ing) {
  if (!ing || ing.type === "invalid" || ing.descriptor_type === "empty" || !ing.count) return null;
  if (ing.descriptor_type === "name") { const n = String(ing.name).replace(/^minecraft:/, ""); return (x) => x === n; }
  if (ing.descriptor_type === "item_tag") { const f = TAGS[ing.tag]; return f || ((x) => x.includes(String(ing.tag).replace(/^minecraft:/, "").replace(/s$/, ""))); }
  return () => false;
}
function plan(name) {   // a recipe for this item that Rosin can make from what it has, and which slots it uses
  const id = ITEMID.get(name);
  if (id == null) return null;
  for (const r of RECIPES) {
    if (r.block !== "crafting_table" || r.output?.[0]?.network_id !== id) continue;
    const need = (r.input || []).map(ingredientMatch).filter(Boolean);
    const have = items().map((i) => ({ ...i }));
    const use = [];
    let ok = true;
    for (const m of need) {
      const s = have.find((i) => i.count > 0 && m(i.name));
      if (!s) { ok = false; break; }
      s.count--; use.push(s.slot);
    }
    if (!ok) continue;
    const big = r.shaped ? r.width > 2 || r.height > 2 : need.length > 4;
    return { r, use, big };
  }
  return null;
}
async function craft(job, name, times = 1) {
  for (let t = 0; t < times; t++) {
    check(job);
    const p = plan(name);
    if (!p) throw new Error(`doesn't have what it takes to make ${nice(name)}`);
    const out = p.r.output[0];
    const per = new Map(); for (const s of p.use) per.set(s, (per.get(s) || 0) + 1);
    let dest = INV.slots.findIndex((it, i) => it && it.network_id === out.network_id && it.metadata === out.metadata && it.count + out.count <= 64 && !/_(pickaxe|axe|sword|shovel|hoe)$/.test(name) && i >= 0);
    if (dest < 0) { for (let i = 0; i < 36; i++) if (!INV.slots[i] && (!per.has(i) || per.get(i) >= INV.slots[i]?.count)) { dest = i; break; } }
    if (dest < 0) dest = [...per.keys()].find((s) => per.get(s) >= (INV.slots[s]?.count || 0));
    if (dest == null || dest < 0) throw new Error("its pockets are full");
    const desc = { type: "name", legacy_type: 1, name: "minecraft:" + name, metadata: out.metadata || 0, count: out.count, block_runtime_id: out.block_runtime_id || 0,
      extra: out.extra || { has_nbt: "false", can_place_on: [], can_destroy: [] } };
    const ings = (p.r.input || []).filter((i) => ingredientMatch(i)).map((i) => i.descriptor_type === "item_tag"
      ? { type: "item_tag", legacy_type: 3, tag: i.tag, count: i.count }
      : { type: "name", legacy_type: 1, name: i.name, metadata: i.metadata ?? 32767, count: i.count });
    const actions = [
      { type_id: "craft_recipe_auto", recipe_network_id: p.r.network_id, times_crafted: 1, ingredients: ings },
      { type_id: "results_deprecated", result_items: [desc], times_crafted: 1 },
    ];
    for (const [slot, n] of per) actions.push({ type_id: "consume", count: n, source: slotRef(slot) });
    const destRef = per.has(dest) && per.get(dest) >= (INV.slots[dest]?.count || 0) ? { ...slotRef(dest), stack_id: 0 } : slotRef(dest);
    actions.push({ type_id: "place", count: out.count, source: { slot_type: { container_id: "creative_output" }, slot: 50, stack_id: "REQ" }, destination: destRef });
    const made = { [dest]: { network_id: out.network_id, count: out.count, metadata: out.metadata || 0, has_stack_id: true, stack_id: 0, block_runtime_id: out.block_runtime_id || 0,
      extra: out.extra || { has_nbt: "false", can_place_on: [], can_destroy: [] } } };
    // Take the used items off locally first, so the server's answer (new counts) lands on the right things.
    const before = INV.slots.map((x) => x && { ...x });
    for (const [slot, n] of per) { const it = INV.slots[slot]; if (it) INV.slots[slot] = it.count - n > 0 ? { ...it, count: it.count - n } : null; }
    if (INV.slots[dest] && INV.slots[dest].network_id === out.network_id) INV.slots[dest] = { ...INV.slots[dest], count: INV.slots[dest].count + out.count };
    else INV.slots[dest] = made[dest];
    const ok = await stackRequest(actions, made);
    if (!ok) { INV.slots = before; throw new Error(`couldn't make ${nice(name)}`); }
    await wait(150);
  }
}
async function ensureTable(job) {
  let t = findBlocks((b) => b.name === "crafting_table", 24, 1)[0];
  if (t) return t;
  if (!has("crafting_table")) { await planks(job, 4); await craft(job, "crafting_table"); L.made?.push("a crafting table"); }
  await placeNear(job, "crafting_table");
  t = findBlocks((b) => b.name === "crafting_table", 6, 1)[0];
  if (!t) throw new Error("couldn't put the crafting table down");
  return t;
}
async function openTable(job) {
  const t = await ensureTable(job);
  if (t.pos.offset(0.5, 0.5, 0.5).distanceTo(ME.pos.offset(0, 1.62, 0)) > 4) await walkTo(job, goalReach(t.pos, 3.5), 20 * SEC);
  await holdNothingEdible();
  INV.window = null;
  useOnBlock(t.pos, faceToward(t.pos), { x: 0.5, y: 0.5, z: 0.5 });
  for (let i = 0; i < 20 && !INV.window; i++) await wait(50);
  return t;
}
function closeTable() {
  if (!INV.window) return;
  try { client.write("container_close", { window_id: INV.window.window_id, window_type: INV.window.window_type, server: false }); } catch {}
  INV.window = null;
}
async function planks(job, n) {
  if (count((x) => /_planks$/.test(x)) >= n) return;
  const logs = items().filter((i) => isLog(i.name));
  if (!logs.length) throw new Error("needs logs first");
  for (const l of logs) {
    while (count((x) => /_planks$/.test(x)) < n && has(l.name) > 0) {
      const p = l.name.replace(/_(log|stem)$/, "_planks");
      if (!ITEMID.has(p)) break;
      await craft(job, p, 1);
    }
  }
  if (count((x) => /_planks$/.test(x)) < n) throw new Error("needs more logs");
}
async function placeNear(job, name) {
  if (!(await hold((n) => n === name))) throw new Error(`has no ${nice(name)}`);
  const bx = Math.floor(ME.pos.x), by = Math.floor(ME.pos.y + 0.01), bz = Math.floor(ME.pos.z);
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 1], [1, 2]]) {
    const x = bx + dx, z = bz + dz, at = blockAt(x, by, z), below = blockAt(x, by - 1, z);
    if (!at || !below || at.solid || at.liquid || !below.solid) continue;
    check(job);
    useOnBlock(new Vec3(x, by - 1, z), 1, { x: 0.5, y: 1, z: 0.5 });
    for (let i = 0; i < 15; i++) { await wait(60); if (blockAt(x, by, z)?.name === name) return; }
  }
  throw new Error(`no room to put the ${nice(name)} down`);
}

// ---------- one thing at a time ----------
const ACT = {
  async wood(job) {
    const want = Number(job.target) > 0 ? Math.min(64, Number(job.target)) : 12;
    const start = count(isLog);
    for (let misses = 0; count(isLog) - start < want;) {
      await safe(job);
      const b = findBlocks((bl) => isLog(bl.name), 40, 6).filter((x) => !L.avoid.has(x.pos.toString()))[0];
      if (!b) { if (count(isLog) > start) break; throw new Error("can't see any trees around here"); }
      try { await walkTo(job, goalReach(b.pos, 4), 25 * SEC); await dig1(job, b.pos); await wait(300); await pickUp(job, 2500); misses = 0; }
      catch (e) { if (e instanceof Stop) throw e; L.avoid.set(b.pos.toString(), Date.now() + 120 * SEC); if (++misses >= 4) throw new Error("couldn't reach the trees"); }
    }
    return `now has ${count(isLog)} logs`;
  },
  async tools(job) {
    const made = []; L.made = made;
    const sticks = async (n) => { if (has("stick") >= n) return; await planks(job, 2); await craft(job, "stick"); };
    const atTable = async (name) => { await openTable(job); try { await craft(job, name); } finally { closeTable(); } made.push(`a ${nice(name)}`); };
    try {
      if (!best("pickaxe") || !best("sword") || has("cobblestone") >= 3 || has("iron_ingot") >= 3) await ensureTable(job);   // the table first, so its planks aren't spent on the tools
      if (!best("pickaxe")) { await planks(job, 5); await sticks(2); await atTable("wooden_pickaxe"); }
      if (has("cobblestone") >= 3 && !["stone", "iron", "diamond", "netherite"].some((m) => has(`${m}_pickaxe`))) { await sticks(2); await atTable("stone_pickaxe"); }
      if (!best("sword")) {
        const m = has("cobblestone") >= 2 ? "stone" : "wooden";
        if (m === "wooden") await planks(job, 2 + (has("stick") ? 0 : 2));
        await sticks(1); await atTable(`${m}_sword`);
      }
      if (has("iron_ingot") >= 3 && !["iron", "diamond", "netherite"].some((m) => has(`${m}_pickaxe`))) { await sticks(2); await atTable("iron_pickaxe"); }
    } finally { L.made = null; }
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
      const ores = findBlocks((bl) => ORE_RANK[bl.name] && (!want || bl.name.includes(want)), 24, 12).filter((x) => !L.avoid.has(x.pos.toString()) && canHarvest(x));
      let pick = ores.sort((a, b) => ORE_RANK[b.name] - ORE_RANK[a.name] || a.pos.distanceTo(ME.pos) - b.pos.distanceTo(ME.pos))[0];
      if (pick) {
        const key = pick.pos.toString();
        if (!L.seenOres.has(key) && ORE_RANK[pick.name] >= 7) { L.seenOres.set(key, Date.now()); event("spotted", `spotted ${nice(pick.name)}`, true); }
        job.label = `mining ${nice(pick.name)}`;
      } else {
        if (want) throw new Error(`can't find any ${nice(want)} nearby`);
        pick = findBlocks((bl) => STONE.has(bl.name), 16, 8).filter((x) => !L.avoid.has(x.pos.toString()))[0];
        if (!pick) throw new Error("no stone or ore in reach");
        job.label = "mining stone";
      }
      try { await walkTo(job, goalReach(pick.pos, 4), 40 * SEC, { dig: true }); await dig1(job, pick.pos); await wait(300); await pickUp(job, 2000); dug++; L.stuck = 0; }
      catch (e) { if (e instanceof Stop) throw e; L.avoid.set(pick.pos.toString(), Date.now() + 120 * SEC); if (++L.stuck >= 4) { L.stuck = 0; throw new Error("got stuck digging"); } }
      if (has("cobblestone") >= 3 && best("pickaxe") === "wooden_pickaxe") { job.label = "making a stone pickaxe"; await ACT.tools(job).catch((e) => { if (e instanceof Stop) throw e; }); }
    }
    return `dug ${dug} blocks`;
  },
  async hunt(job) {
    const want = String(job.target || "").toLowerCase().replace(/\s+/g, "_");
    for (let got = 0, looked = 0; got < 3;) {
      await safe(job);
      const a = near((e) => (want ? e.name === want : FOOD_ANIMALS.has(e.name)), 40)[0];
      if (!a) {
        if (got) break;
        // None in sight: wander off to look (up to three times) before giving up.
        if (looked++ >= 3) throw new Error(`no ${want ? nice(want) : "animals"} around`);
        job.label = `looking for ${want ? nice(want) + "s" : "animals"}`;
        if (looked > 1) await ACT.explore(job); else await wait(1500);
        check(job);
        continue;
      }
      job.label = `hunting a ${nice(a.name)}`;
      await weapon();
      if (await fightOnce(job, a, 25 * SEC)) { got++; await pickUp(job, 3000); }
    }
    return "hunted for food";
  },
  async fight(job) {
    for (let n = 0; n < 6; n++) {
      const m = near(isHostile, 20)[0];
      if (!m) return n ? "cleared the area" : "nothing to fight";
      job.label = `fighting a ${nice(m.name)}`;
      await weapon();
      await fightOnce(job, m, 30 * SEC);
    }
    return "fought off the mobs";
  },
  async explore(job) {
    const a = Math.random() * Math.PI * 2, r = 24 + Math.random() * 24;
    const to = ME.pos.offset(Math.cos(a) * r, 0, Math.sin(a) * r);
    try { await walkTo(job, { ...goalNear(to, 4), h: (x, y, z) => Math.hypot(x + 0.5 - to.x, z + 0.5 - to.z), done: (x, y, z) => Math.hypot(x + 0.5 - to.x, z + 0.5 - to.z) <= 4 }, 50 * SEC, { partial: true }); }
    catch (e) { if (e instanceof Stop) throw e; }
    return "had a look around";
  },
  async follow(job) {
    for (;;) {
      await safe(job);
      const p = playerByName(job.target);
      if (!p) { await wait(2 * SEC); check(job); if (![...W.players.values()].includes(job.target)) throw new Error(`${job.target} isn't in the world`); continue; }
      if (dist(p) > 3.5) { try { await walkTo(job, goalNear(p.pos, 2.5), 6 * SEC, { partial: true }); } catch (e) { if (e instanceof Stop) throw e; await wait(SEC); } }
      else { lookAt(p.pos.offset(0, 1.6, 0)); await wait(500); IN.look = null; }
      check(job);
    }
  },
  async come(job) {
    const p = playerByName(job.target);
    if (!p) throw new Error(job.target ? `can't see ${job.target}` : "can't see anyone to come to");
    await walkTo(job, goalNear(p.pos, 2.5), 60 * SEC, { partial: true });
    return `came over to ${job.target}`;
  },
  async sleep(job) {
    if (isDay() && !L.rain) return "it's daytime, no need to sleep";
    const bed = findBlocks((bl) => /(^|_)bed$/.test(bl.name), 32, 1)[0];
    if (!bed) throw new Error("no bed nearby");
    await walkTo(job, goalReach(bed.pos, 2.5), 30 * SEC);
    await holdNothingEdible();
    useOnBlock(bed.pos, 1, { x: 0.5, y: 0.5625, z: 0.5 });
    event("sleep", "went to bed", false);
    const until = Date.now() + 15 * SEC;
    while (!isDay() && Date.now() < until) { await wait(SEC); if (job.stop) { wake(); throw new Stop(); } }
    wake();
    return isDay() ? "slept through the night" : "couldn't fall asleep";
  },
  async stay(job) {
    for (;;) { await safe(job); const t = near((e) => e.player, 12)[0] || near(isHostile, 12)[0]; if (t) lookAt(t.pos.offset(0, 1.6, 0)); await wait(2 * SEC); IN.look = null; check(job); }
  },
};
const LABEL = { wood: "chopping wood", tools: "crafting tools", mine: "mining", hunt: "hunting for food", fight: "fighting mobs", explore: "exploring",
  follow: "following", come: "heading over to", sleep: "going to bed", stay: "staying put" };
function wake() { try { client.queue("player_action", { runtime_entity_id: ME.rid, action: "stop_sleeping", position: { x: 0, y: 0, z: 0 }, result_position: { x: 0, y: 0, z: 0 }, face: 0 }); } catch {} }
async function weapon() { const w = best("sword") || best("axe"); if (w) await hold((n) => n === w); else await holdNothingEdible(); }

async function fightOnce(job, target, ms) {
  check(job);
  L.lastAttack = { rid: target.rid, name: target.name, at: Date.now() };
  const until = Date.now() + ms;
  let lastHit = 0;
  while (W.ents.has(target.rid) && !target.dead && Date.now() < until) {
    check(job);
    if (dist(target) > 2.6) {
      IN.look = null;
      IN.target = target.pos.clone(); IN.sprint = dist(target) > 6;
      if (target.pos.y > ME.pos.y + 0.6 && ME.onGround) IN.jump = true;
      if (dist(target) > 24) break;
    } else {
      IN.target = null; IN.sprint = false;
      if (Date.now() - lastHit > 550) { hit(target); lastHit = Date.now(); }
    }
    if (L.lastAttack) L.lastAttack.at = Date.now();
    await wait(100);
  }
  IN.target = null; IN.sprint = false; IN.look = null;
  return !W.ents.has(target.rid) || !!target.dead;
}

function stopJob() {
  const j = L.job;
  if (j) { j.stop = true; L.job = null; }
  IN.target = null; IN.sprint = false; IN.look = null;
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
    if (!(e instanceof Stop) && L.job === job) {
      L.avoid.set(what, Date.now() + (by === "auto" ? 2 : 1) * 60 * SEC);   // the autopilot tries something else for a while
      event("failed", `${job.label}: ${String(e.message || e).slice(0, 120)}`, false, { what });
      say("failed:", job.label, e.message);
    }
  } finally {
    closeTable();
    if (L.job === job) { L.job = null; L.idleSince = Date.now(); IN.target = null; }
  }
}
// Something attacking Rosin: it drops what it's doing, fights back, then picks the old thing up again.
async function defend(mob) {
  if (L.defending || !up || ME.dead || (L.job && (L.job.what === "fight" || L.job.what === "hunt"))) return;
  if (mob.name === "creeper" && ME.health <= 6) return;
  L.saved = L.job ? { what: L.job.what, target: L.job.target } : null;
  stopJob();
  L.defending = mob;
  try { await weapon(); await fightOnce(DEFEND, mob, 40 * SEC); } catch {}
  L.defending = null;
  const s = L.saved; L.saved = null;
  if (s && up && !ME.dead) setTimeout(() => { if (!L.job && !L.defending) run(s.what, s.target, "resume"); }, 1500);
  else L.idleSince = Date.now();
}
// The autopilot: when Rosin isn't doing anything, it picks the next thing itself, like a player would.
function pickNext() {
  if (!up || L.job || L.defending || !L.auto || ME.dead) return;
  const logs = count(isLog), pl = count((n) => /_planks$/.test(n)), pick = best("pickaxe");
  let what = "explore";
  const night = !isDay();
  if (night && findBlocks((bl) => /(^|_)bed$/.test(bl.name), 24, 1).length) what = "sleep";
  else if (night && near(isHostile, 12).length && (best("sword") || best("axe"))) what = "fight";
  else if (ME.food <= 12 && !foods().length) what = "hunt";
  else if (!pick && logs + pl / 4 < 4) what = "wood";
  else if (!pick || (pick === "wooden_pickaxe" && has("cobblestone") >= 3) || (!best("sword") && (logs || pl >= 2))) what = "tools";
  else { const r = Math.random(); what = r < 0.5 ? "mine" : r < 0.65 ? "wood" : r < 0.75 && !foods().length ? "hunt" : "explore"; }
  if ((L.avoid.get(what) || 0) > Date.now()) what = (L.avoid.get("explore") || 0) > Date.now() ? "stay" : "explore";
  run(what, "", "auto");
  if (what === "stay") setTimeout(() => { if (L.job?.what === "stay" && L.job.by === "auto") { stopJob(); L.idleSince = Date.now() - 9 * SEC; } }, 30 * SEC);
}
setInterval(() => {
  if (!up || ME.dead) return;
  for (const [k, t] of L.avoid) if (typeof t === "number" && t < Date.now() && k.includes(",")) L.avoid.delete(k);
  eatIfHungry().catch(() => {});
  if (!L.job && !L.defending && L.auto && L.idleSince && Date.now() - L.idleSince > 8 * SEC) pickNext();
  const m = !L.defending && near(isHostile, 4)[0];
  if (m && (m.name !== "creeper" || ME.health > 6)) defend(m);
}, SEC).unref?.();

// ---------- orders from the gate ----------
function chat(text) {
  client.queue("text", { needs_translation: false, category: "authored", type: "chat", source_name: client.username, message: text, xuid: String(client.profile?.xuid || "0"), platform_chat_id: "", has_filtered_message: false });
}
process.on("message", (m) => {
  if (!m || typeof m !== "object") return;
  if (m.t === "quit") { stopJob(); closing = true; try { client.disconnect("Rosin is heading out"); } catch {} setTimeout(() => process.exit(0), 1500); return; }
  if (m.t !== "do" || !up) return;
  const what = String(m.what || "");
  if (what === "auto") { L.auto = m.on !== false; if (L.auto && !L.job) L.idleSince = Date.now() - 9 * SEC; return; }
  if (what === "chat") { const t = String(m.text || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200); if (t) { chat(t); event("said", t, false); } return; }
  if (what === "stop") { stopJob(); L.saved = null; L.idleSince = Date.now(); event("doing", "stopped what it was doing", false, { what: "stop", by: m.by || "rosin" }); return; }
  if (!ACT[what]) return;
  let target = String(m.target || "").slice(0, 40);
  const names = [...W.players.values()];
  if ((what === "follow" || what === "come") && target && !names.includes(target)) {
    const hit2 = names.find((n) => n.toLowerCase() === target.toLowerCase() || n.toLowerCase().includes(target.toLowerCase()));
    if (hit2) target = hit2;
  }
  run(what, target, m.by || "rosin");
});

// ---------- Rosin's map for OBS ----------
// Bedrock has no ready-made 3D viewer, so this draws a top-down map around Rosin: the ground, trees, water, ores it
// can see, mobs and players, and Rosin in the middle with the way it's facing. 127.0.0.1 only; the gate passes it on.
const COLOR = [[/water/, "#3a6fd8"], [/lava/, "#ff6a00"], [/leaves|azalea/, "#3f8f2f"], [/(_log|_stem|_wood)$/, "#6b4f2a"], [/grass_block|moss/, "#5ca13b"],
  [/sand/, "#e1d39a"], [/snow|ice/, "#eef4ff"], [/dirt|mud|farmland|path/, "#7a5a3a"], [/diamond/, "#5ee0e0"], [/gold/, "#f0c93a"], [/iron_ore/, "#c9a27e"],
  [/coal_ore/, "#333"], [/redstone/, "#c33"], [/lapis/, "#2a4fbf"], [/emerald/, "#2bd36b"], [/stone|deepslate|andesite|diorite|granite|tuff|gravel|ore/, "#888"],
  [/planks|crafting|chest|bed|door|fence|stairs|slab/, "#b0874f"], [/flower|tulip|poppy|dandelion|orchid/, "#e070b0"], [/short_grass|tall_grass|fern/, "#6fb04a"], [/./, "#9a9a9a"]];
const colorOf = (n) => { for (const [re, c] of COLOR) if (re.test(n)) return c; return "#999"; };
let mapCache = { at: 0, body: "" };
function mapJson() {
  if (Date.now() - mapCache.at < 900 && mapCache.body) return mapCache.body;
  const R = 24, out = { up, r: R, cells: [], ents: [], me: null };
  if (ME.pos) {
    const px = Math.floor(ME.pos.x), py = Math.floor(ME.pos.y), pz = Math.floor(ME.pos.z);
    const pal = new Map(); out.pal = [];
    for (let dz = -R; dz <= R; dz++) {
      let row = "";
      for (let dx = -R; dx <= R; dx++) {
        let c = null;
        for (let y = py + 6; y >= py - 12; y--) { const b = blockAt(px + dx, y, pz + dz); if (!b) break; if (b.name !== "air" && b.name !== "light_block") { c = colorOf(b.name); break; } }
        if (!c) { row += "."; continue; }
        if (!pal.has(c)) { pal.set(c, String.fromCharCode(65 + pal.size)); out.pal.push(c); }
        row += pal.get(c);
      }
      out.cells.push(row);
    }
    out.me = { yaw: ME.yaw, health: Math.round(ME.health), food: Math.round(ME.food), doing: L.defending ? "fighting" : L.job?.label || "looking around", name: client.username };
    for (const e of near((x) => x.name !== "item" && !/xp_orb|arrow|fireball/.test(x.name), R)) out.ents.push({ x: +(e.pos.x - ME.pos.x).toFixed(1), z: +(e.pos.z - ME.pos.z).toFixed(1), kind: e.player ? "player" : isHostile(e) ? "hostile" : "mob", name: e.player ? e.username : nice(e.name) });
  }
  mapCache = { at: Date.now(), body: JSON.stringify(out) };
  return mapCache.body;
}
const MAP_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rosin's map</title>
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:600 14px system-ui,sans-serif;color:#fff}
#w{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}canvas{max-width:100%;max-height:100%;aspect-ratio:1;border-radius:14px;box-shadow:0 0 0 3px #0008}
#t{position:absolute;left:8px;bottom:8px;right:8px;text-shadow:0 1px 3px #000;font-size:clamp(11px,3.4vmin,18px)}</style></head>
<body><div id="w"><canvas id="c" width="490" height="490"></canvas></div><div id="t"></div><script>
const c=document.getElementById("c"),g=c.getContext("2d"),t=document.getElementById("t");
async function tick(){try{const r=await fetch("map.json",{cache:"no-store"});const m=await r.json();draw(m)}catch{}setTimeout(tick,1000)}
function draw(m){const n=m.r*2+1,s=c.width/n;g.clearRect(0,0,c.width,c.height);g.fillStyle="#0009";g.fillRect(0,0,c.width,c.height);
if(!m.me){t.textContent="Rosin isn't in a world right now";return}
m.cells.forEach((row,z)=>{for(let x=0;x<row.length;x++){const ch=row[x];if(ch===".")continue;g.fillStyle=m.pal[ch.charCodeAt(0)-65];g.fillRect(x*s,z*s,s+.5,s+.5)}});
const mid=m.r*s+s/2;for(const e of m.ents){g.beginPath();g.arc(mid+e.x*s,mid+e.z*s,s*.7,0,7);g.fillStyle=e.kind==="hostile"?"#ff3b3b":e.kind==="player"?"#4cc3ff":"#ffe14c";g.fill();g.lineWidth=2;g.strokeStyle="#000";g.stroke()}
g.save();g.translate(mid,mid);g.rotate((m.me.yaw)*Math.PI/180);g.beginPath();g.moveTo(0,s*1.6);g.lineTo(s*1.1,-s);g.lineTo(-s*1.1,-s);g.closePath();g.fillStyle="#ff9d2e";g.fill();g.lineWidth=3;g.strokeStyle="#000";g.stroke();g.restore();
t.textContent=m.me.name+": "+m.me.doing+"  |  health "+m.me.health+"/20  food "+m.me.food+"/20"}
tick();</script></body></html>`;
function startView() {
  const port = Number(CFG.viewPort) || 0;
  if (!port) return;
  const prefix = String(CFG.viewPrefix || "/mc/view").replace(/\/+$/, "");
  const srv = createServer((req, res) => {
    const u = String(req.url || "").split("?")[0];
    if (u === prefix || u === prefix + "/" || u === prefix + "/index.html") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(MAP_PAGE); return; }
    if (u === prefix + "/map.json") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(mapJson()); return; }
    res.writeHead(404); res.end();
  });
  srv.listen(port, "127.0.0.1", () => { say(`Rosin's map on 127.0.0.1:${port}${prefix}/`); send({ t: "view", on: true }); });
  srv.on("error", (e) => { say("view:", e.message); send({ t: "view", on: false, why: e.message }); });
}

process.on("disconnect", () => { closing = true; try { client.disconnect("Rosin is heading out"); } catch {} setTimeout(() => process.exit(0), 500); });   // the gate went away
process.on("uncaughtException", (e) => { say("oops:", e.stack || e.message); });
process.on("unhandledRejection", (e) => { say("oops:", e?.message || e); });
