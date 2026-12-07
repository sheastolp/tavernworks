// Rosin's eyes for the Bedrock player (bedrock.mjs): a 3D, first-person view of what Rosin sees, made to look close to
// the real game, for OBS.
//
// Sheamus, Dec 7: "Look into a Rosin POV", then "I want close to a real game view", then "Build it". Rosin plays without
// a game screen, so this draws the world from what Rosin already knows (the blocks and mobs the server sends it) in the
// viewer's browser page, with Minecraft's own textures as prismarine-viewer ships them: the sky and light through the
// day and night, sun, moon, stars, clouds and rain, fog, Rosin's hand and the item it holds, the hotbar, hearts and food,
// mobs and players, and bits flying when Rosin breaks a block. Nothing in Sheamus's game is opened, read or changed.
//
// The browser's 3D code is a Java-edition renderer, so each Bedrock block is turned into the matching Java block with
// minecraft-data's Bedrock-to-Java table before it goes out. A block the renderer doesn't know yet shows as the closest
// thing it does (or nothing, for small plants).
//
// Everything here runs on 127.0.0.1 only, on the view server bedrock.mjs already starts; the gate passes it on behind
// the stage pass (/mc/watch/<pass>/), page and websocket, the same as the map and the Java view.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFile } from "node:fs/promises";
import { readdirSync, statSync } from "node:fs";
import { gzip } from "node:zlib";

const JAVA = "1.21.4";         // the newest version the viewer has textures and block shapes for
  // prismarine-viewer only draws y 0 to 255 and leaves out faces next to anything below 0, so the page's world sits 64
  // blocks higher than the game's: y -64 (the bottom of the world) is drawn at 0. Everything sent to the page is lifted.
  const LIFT = 64;
const RADIUS = 4;              // chunks around Rosin to send (Rosin's own view distance on the server is 4)
const SEC = 1000;

// Bedrock names for mobs that the viewer knows by their Java names.
const MOB_NAME = { evocation_illager: "evoker", zombie_villager_v2: "zombie_villager", villager_v2: "villager", xp_orb: "experience_orb",
  ender_crystal: "end_crystal", zombie_pigman: "zombified_piglin", tropicalfish: "tropical_fish", snow_golem: "snow_golem",
  wandering_trader: "wandering_trader", ender_dragon: "ender_dragon", wither_skull_dangerous: "wither_skull", splash_potion: "potion",
  lingering_potion: "potion", thrown_trident: "trident", xp_bottle: "experience_bottle", fireworks_rocket: "firework_rocket",
  minecart: "minecart", chest_minecart: "chest_minecart", tnt_minecart: "tnt_minecart", hopper_minecart: "hopper_minecart",
  command_block_minecart: "command_block_minecart", boat: "boat", chest_boat: "boat", leash_knot: "leash_knot", armor_stand: "armor_stand" };
// Bedrock biome names that differ from Java's, for grass and leaf colours.
const BIOME_NAME = { extreme_hills: "windswept_hills", extreme_hills_plus_trees: "windswept_forest", roofed_forest: "dark_forest",
  mega_taiga: "old_growth_pine_taiga", redwood_taiga_mutated: "old_growth_spruce_taiga", ice_plains: "snowy_plains", ice_plains_spikes: "ice_spikes",
  cold_taiga: "snowy_taiga", cold_beach: "snowy_beach", stone_beach: "stony_shore", mesa: "badlands", mesa_plateau_stone: "wooded_badlands",
  mesa_bryce: "eroded_badlands", savanna_plateau: "savanna_plateau", sunflower_plains: "sunflower_plains", birch_forest_mutated: "old_growth_birch_forest",
  flower_forest: "flower_forest", jungle_edge: "sparse_jungle", swampland: "swamp", mushroom_island: "mushroom_fields", hell: "nether_wastes",
  the_end: "the_end", deep_cold_ocean: "deep_cold_ocean", legacy_frozen_ocean: "frozen_ocean", frozen_river: "frozen_river", grove: "grove",
  savanna_mutated: "windswept_savanna", extreme_hills_mutated: "windswept_gravelly_hills" };

export function makeEyes({ require, say, api }) {
  let pv = null;
  try { pv = dirname(require.resolve("prismarine-viewer/package.json")); } catch { return null; }   // not installed: the map is used instead
  const pvReq = createRequire(join(pv, "package.json"));
  const mdJ = require("minecraft-data")(JAVA);
  const JChunk = require("prismarine-chunk")(JAVA);
  const JBlock = require("prismarine-block")(JAVA);
  const AIRJ = mdJ.blocksByName.air.defaultState;
  const PLAINS = mdJ.biomesByName.plains.id;
  const PUBLIC = join(pv, "public");

  // ---------- Bedrock blocks to Java blocks ----------
  let B2J = null, B2Jnames = null, reg = null;
  const toJ = new Map();          // Bedrock state id -> { id, name }
  const biomeJ = new Map();
  function tables() {
    const r = api.reg();
    if (r !== reg) { reg = r; toJ.clear(); biomeJ.clear(); B2J = null; }
    if (B2J || !reg) return !!B2J;
    try {
      const v = api.version();
      const dp = require("minecraft-data/minecraft-data/data/dataPaths.json").bedrock;
      const at = dp[v]?.blocksB2J || Object.values(dp).map((x) => x.blocksB2J).filter(Boolean).pop();
      B2J = require(`minecraft-data/minecraft-data/data/${at}/blocksB2J.json`);
      B2Jnames = new Map();
      for (const k of Object.keys(B2J)) { const n = k.slice(0, k.indexOf("[")); if (!B2Jnames.has(n)) B2Jnames.set(n, k); }
    } catch (e) { say("eyes: no block table:", e.message); B2J = {}; B2Jnames = new Map(); }
    return true;
  }
  function javaFromString(s) {
    try { const b = JBlock.fromString(s, PLAINS); if (b && b.stateId != null) return { id: b.stateId, name: b.name }; } catch {}
    const name = s.replace(/^minecraft:/, "").replace(/\[.*$/, "");
    const d = mdJ.blocksByName[name];
    return d ? { id: d.defaultState, name } : null;
  }
  function jblock(st) {
    let j = toJ.get(st);
    if (j) return j;
    const s = reg?.blockStates?.[st];
    if (!s) j = { id: AIRJ, name: "air" };
    else {
      const props = Object.keys(s.states || {}).sort().map((k) => `${k}=${s.states[k].value}`).join(",");
      const key = `minecraft:${s.name}[${props}]`;
      const js = B2J[key] || B2J[B2Jnames.get(`minecraft:${s.name}`)];
      j = (js && javaFromString(js)) || javaFromString(`minecraft:${s.name}`) || guess(s.name);
    }
    toJ.set(st, j);
    return j;
  }
  // A block newer than the viewer: plants and small things become air, the rest the nearest thing it knows.
  function guess(n) {
    if (/air|light_block|structure_void|barrier/.test(n)) return { id: AIRJ, name: "air" };
    if (/bush|flower|grass|fern|litter|sapling|vine|petal|sprout|roots|ghast/.test(n)) return { id: AIRJ, name: "air" };
    const like = [[/copper/, "copper_block"], [/log|wood|stem/, "oak_log"], [/leaves/, "oak_leaves"], [/plank|shelf/, "oak_planks"], [/glass/, "glass"],
      [/sand/, "sand"], [/dirt|mud/, "dirt"], [/deepslate/, "deepslate"], [/./, "stone"]].find(([re]) => re.test(n))[1];
    return { id: mdJ.blocksByName[like].defaultState, name: like };
  }
  function jbiome(id) {
    let b = biomeJ.get(id);
    if (b != null) return b;
    const n = reg?.biomes?.[id]?.name || "";
    b = mdJ.biomesByName[BIOME_NAME[n] || n]?.id ?? PLAINS;
    biomeJ.set(id, b);
    return b;
  }

  // One Bedrock chunk column as the viewer's Java column, kept until the column changes.
  const built = new WeakMap();
  function javaColumn(col) {
    const ver = (col.eyesV || 0) + "." + (col.eyesB || 0);   // eyesB: single block changes, which reach the page on their own
    const had = built.get(col);
    if (had && had.v === ver) return had.json;
    const jc = new JChunk({ minY: 0, worldHeight: 384 });   // lifted by LIFT: the renderer draws nothing below y 0
    const co = col.co ?? 4;
    const biomes = !!col.biomes?.length;
    for (let i = 0; i < (col.sections?.length || 0); i++) {
      const sec = col.sections[i];
      if (!sec) continue;
      const Y = i - co, y0 = Y * 16;
      if (y0 < -64 || y0 >= 320) continue;
      const pal = sec.palette?.[0];
      if (pal && pal.length === 1 && reg?.blockStates?.[pal[0].stateId]?.name === "air") continue;
      const water = sec.palette?.[1]?.some((p) => reg?.blockStates?.[p.stateId]?.name === "water");
      for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        let st = sec.getBlockStateId(0, x, y, z);
        let j = jblock(st);
        if (water && (j.name === "air" || /seagrass|kelp/.test(j.name) === false)) {
          const st1 = sec.getBlockStateId(1, x, y, z);
          if (st1 != null && reg?.blockStates?.[st1]?.name === "water") {
            if (j.name === "air") j = jblock(st1);
            else { const w = waterlogged(j); if (w) j = w; }
          }
        }
        if (j.id !== AIRJ) jc.setBlockStateId({ x, y: y0 + y + LIFT, z }, j.id);
      }
    }
    for (let y = -64; y < 320; y += 4) for (let z = 0; z < 16; z += 4) for (let x = 0; x < 16; x += 4) {
      let b = PLAINS;
      if (biomes) { try { b = jbiome(col.getBiomeId({ x, y, z })); } catch {} }
      if (b !== 0) jc.setBiome({ x, y: y + LIFT, z }, b);
    }
    const json = jc.toJson();
    built.set(col, { v: ver, json });
    return json;
  }
  const wlCache = new Map();
  function waterlogged(j) {
    if (wlCache.has(j.id)) return wlCache.get(j.id);
    let out = null;
    try {
      const b = JBlock.fromStateId(j.id, PLAINS);
      const p = b.getProperties?.();
      if (p && "waterlogged" in p) out = { id: JBlock.fromProperties(b.name, { ...p, waterlogged: true }, PLAINS).stateId, name: b.name };
    } catch {}
    wlCache.set(j.id, out);
    return out;
  }

  // ---------- the page and its files ----------
  const PAGE = (mode) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rosin's eyes</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#000}canvas{display:block}</style></head>
<body data-mode="${mode}"><script>if(location.pathname.slice(-1)!=="/")location.replace(location.pathname+"/"+location.search)</script><script src="eyes.js"></script></body></html>`;
  const STATIC = /^(worker\.js|textures\/[A-Za-z0-9_./-]+\.png|blocksStates\/[0-9.]+\.json)$/;
  const TYPES = { js: "text/javascript; charset=utf-8", png: "image/png", json: "application/json", html: "text/html; charset=utf-8" };
  // The two big files (worker.js is 63 MB, the block list 12 MB) shrink to a twentieth gzipped: squeeze each once and
  // keep it, so OBS and a phone load the view in seconds.
  const squeezed = new Map();
  function squeeze(path) {
    let st; try { st = statSync(path); } catch { return null; }
    const k = path + ":" + st.mtimeMs;
    if (!squeezed.has(k)) squeezed.set(k, readFile(path).then((b) => new Promise((ok, no) => gzip(b, { level: 6 }, (e, z) => (e ? no(e) : ok(z))))));
    return squeezed.get(k);
  }
  async function file(req, res, path, type, cache) {
    try {
      const big = /worker\.js$|\.json$/.test(path) && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
      const body = big ? await squeeze(path) : await readFile(path);
      if (!body) throw new Error("missing");
      res.writeHead(200, { "content-type": type, "cache-control": cache || "no-cache", ...(big ? { "content-encoding": "gzip", vary: "accept-encoding" } : {}) });
      res.end(body);
    } catch { if (!res.headersSent) { res.writeHead(404); res.end(); } }
  }
  // Answers what it can; false means "not mine".
  function http(req, res, rest, mode) {
    if (rest === "" || rest === "index.html") { res.writeHead(200, { "content-type": TYPES.html, "cache-control": "no-store" }); res.end(PAGE(mode)); return true; }
    if (rest === "eyes.js") { file(req, res, join(api.dir, "eyes.js"), TYPES.js); return true; }
    if (STATIC.test(rest) && !rest.includes("..")) { file(req, res, join(PUBLIC, rest), TYPES[rest.split(".").pop()], "max-age=86400"); return true; }
    return false;
  }

  // ---------- the live feed ----------
  const socks = new Set();
  function attach(server, prefix) {
    let IO;
    try { IO = pvReq("socket.io"); } catch (e) { say("eyes:", e.message); return false; }
    const io = IO(server, { path: prefix + "/socket.io", serveClient: false, cors: { origin: false } });
    io.on("connection", (s) => {
      const me = { s, sent: new Map(), ents: new Map(), hud: "", env: "", last: "" };
      socks.add(me);
      s.emit("version", JAVA);
      s.on("disconnect", () => socks.delete(me));
    });
    return true;
  }

  // Each tick: Rosin's place and look, nearby mobs, the sky and the HUD; every second, which chunks to send or drop.
  let tick = 0;
  setInterval(() => {
    if (!socks.size) return;
    tick++;
    const me = api.me();
    if (!me?.pos) return;
    const pos = { x: me.pos.x, y: me.pos.y + LIFT, z: me.pos.z };
    const yaw = Math.PI - (me.yaw * Math.PI) / 180, pitch = -(me.pitch * Math.PI) / 180;
    const pmsg = JSON.stringify([pos, yaw, pitch]);
    const ents = tick % 2 ? null : api.ents(RADIUS * 16);
    for (const c of socks) {
      // every change as it happens (dropped if the page is behind), and once a second for sure, so a page that has
      // just opened gets Rosin's place even while Rosin stands still
      if (tick % 20 === 0 || !c.last) { c.s.emit("position", { pos, yaw, pitch }); c.last = pmsg; }
      else if (c.last !== pmsg) { c.s.volatile.emit("position", { pos, yaw, pitch }); c.last = pmsg; }
      if (ents) sendEnts(c, ents);
      if (tick % 10 === 0) {
        const env = JSON.stringify(api.env());
        if (env !== c.env) { c.s.emit("env", JSON.parse(env)); c.env = env; }
        const hud = JSON.stringify(hudOut(api.hud()));
        if (hud !== c.hud) { c.s.emit("hud", JSON.parse(hud)); c.hud = hud; }
      }
      if (tick % 20 === 1) sendChunks(c, me.pos);
    }
  }, 50).unref();

  function sendEnts(c, ents) {
    const seen = new Set();
    for (const e of ents) {
      const id = String(e.rid);
      seen.add(id);
      const name = e.player ? "player" : e.name === "item" ? "item" : MOB_NAME[e.name] || e.name;
      const k = `${e.pos.x.toFixed(2)},${e.pos.y.toFixed(2)},${e.pos.z.toFixed(2)},${(e.yaw || 0).toFixed(0)}`;
      const had = c.ents.get(id);
      if (had === k) continue;
      const msg = { id, pos: { x: e.pos.x, y: e.pos.y + LIFT, z: e.pos.z }, yaw: Math.PI - ((e.yaw || 0) * Math.PI) / 180 };
      if (!had) Object.assign(msg, { name, username: e.player ? e.username : undefined, item: e.item || undefined }, name === "item" && e.item ? { icon: pic(e.item)?.icon, tint: pic(e.item)?.tint } : {});
      c.s.emit("entity", msg);
      c.ents.set(id, k);
    }
    for (const id of c.ents.keys()) if (!seen.has(id)) { c.s.emit("entity", { id, delete: true }); c.ents.delete(id); }
  }
  function sendChunks(c, p) {
    if (!tables()) return;
    const cx = Math.floor(p.x) >> 4, cz = Math.floor(p.z) >> 4;
    let sent = 0;
    const want = [];
    for (let dx = -RADIUS; dx <= RADIUS; dx++) for (let dz = -RADIUS; dz <= RADIUS; dz++) want.push([cx + dx, cz + dz, dx * dx + dz * dz]);
    want.sort((a, b) => a[2] - b[2]);
    for (const [x, z] of want) {
      const col = api.col(x, z);
      if (!col?.ready) continue;
      const key = x + "," + z, v = col.eyesV || 0;
      if (c.sent.get(key) === v) continue;
      if (sent >= 8) break;   // a few at a time, so the laptop's AI model keeps its share of the CPU
      try { c.s.emit("loadChunk", { x: x * 16, z: z * 16, chunk: javaColumn(col) }); c.sent.set(key, v); sent++; } catch (e) { say("eyes chunk:", e.message); c.sent.set(key, v); }
    }
    for (const key of c.sent.keys()) {
      const [x, z] = key.split(",").map(Number);
      if (Math.abs(x - cx) > RADIUS + 1 || Math.abs(z - cz) > RADIUS + 1 || !api.col(x, z)) { c.s.emit("unloadChunk", { x: x * 16, z: z * 16 }); c.sent.delete(key); }
    }
  }

  // From bedrock.mjs: one block changed (Rosin broke it, or anyone did), and Rosin swung its arm.
  function block(pos, st, before) {
    if (!socks.size || !tables()) return;
    const j = jblock(st);
    const key = (pos.x >> 4) + "," + (pos.z >> 4);
    let broke = null;
    if (before != null && j.name === "air") { const b = jblock(before); if (b.name !== "air" && !/water|lava/.test(b.name)) broke = b.name; }
    for (const c of socks) {
      if (!c.sent.has(key)) continue;
      c.s.emit("blockUpdate", { pos: { x: pos.x, y: pos.y + LIFT, z: pos.z }, stateId: j.id });
      if (broke) { const p = pic(broke); if (p) c.s.emit("broke", { pos: { x: pos.x, y: pos.y + LIFT, z: pos.z }, name: broke, tex: p.block ? p.icon : pic(broke + "_side")?.icon || p.icon, tint: p.tint }); }
    }
  }
  function swing() { for (const c of socks) c.s.emit("swing"); }

  // Which picture to draw for an item or a block: the game's own item picture when there is one (a flat icon), else the
  // block's face (a little cube). Leaves, grass and vines are grey in the files and the game tints them green.
  let PICS = null;
  const TINT = /(^|_)(leaves|grass|fern|vine|lily_pad|sugar_cane)$|^grass_block$/;
  function pics() {
    if (PICS) return PICS;
    PICS = { items: new Set(), blocks: new Set() };
    for (const k of ["items", "blocks"]) {
      try { for (const f of readdirSync(join(PUBLIC, "textures", JAVA, k))) if (f.endsWith(".png")) PICS[k].add(f.slice(0, -4)); } catch {}
    }
    return PICS;
  }
  const picCache = new Map();
  function pic(name) {
    name = itemJ(name);
    if (!name) return null;
    if (picCache.has(name)) return picCache.get(name);
    const P = pics(), T = `textures/${JAVA}/`;
    const tint = TINT.test(name) && !/^(spruce|birch|cherry|azalea|flowering_azalea|mangrove)_leaves$/.test(name) ? "#5fa83a" : undefined;
    let r = null;
    if (P.items.has(name)) r = { icon: T + "items/" + name + ".png", tint: P.blocks.has(name) ? tint : undefined };
    else {
      const b = name === "grass_block" ? "grass_block_top" : [name, name + "_side", name + "_front", name + "_top", name.replace(/s$/, ""), name.replace(/_(slab|stairs|wall|fence|fence_gate|pressure_plate|button)$/, "")]
        .concat(name.endsWith("_slab") || name.endsWith("_stairs") ? [name.replace(/_(slab|stairs)$/, "s"), name.replace(/_(slab|stairs)$/, "_planks")] : [])
        .find((n) => P.blocks.has(n));
      if (b) r = { icon: T + "blocks/" + b + ".png", block: true, tint: name === "grass_block" ? "#7cbd4f" : tint };
    }
    picCache.set(name, r);
    return r;
  }
  function hudOut(h) {
    if (!h) return h;
    return { ...h, bar: (h.bar || []).map((s) => (s ? { name: itemJ(s[0]), count: s[1], ...(pic(s[0]) || {}) } : null)) };
  }
  // Java item names for the HUD and the hand: Bedrock's are the same for nearly everything.
  function itemJ(n) { return String(n || "").replace(/^minecraft:/, ""); }

  return { http, attach, block, swing, itemJ, javaBlock: (st) => (tables() ? jblock(st) : null) };
}
