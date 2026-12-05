// Sheamus's Minecraft kills in a shared window (rosin/rosin-minecraft-eyes.js killSeen), on drawn stand-ins for Java and
// Bedrock frames, looked at about every 600 ms like rosin-minecraft.js does:
//  - a mob kill: the mob flashes red (Java tints it a third of the way to red, Bedrock more), stays red as it dies,
//    vanishes, then the XP bar grows; seen once, in plains, at night, in a cave, the Nether, a desert, snow and a
//    forest, at 1600x900, the Legion Go 2's 1600x1000 and 1280x720, GUI scales 2 to 4
//  - a kill that levels him up (the bar empties and the number changes)
//  - a player kill with keepInventory on (no XP): the death message in chat, bottom left in Java, top left in Bedrock
//  - zombie, skeleton and spider
//  - not a kill: hitting a mob that lives, mining coal or redstone ore (XP without a hit), turning to a red wall then
//    mining ore, a hit he takes himself (Bedrock's red edges) while picking up XP, a menu opening and closing, a chat
//    line without a hit, the death screen, walking through a forest while mining, creative mode (no XP bar), the sudoku
// Run: node test_minecraft_kills.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const win = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../rosin/rosin-minecraft-eyes.js"), "utf8"), { window: win, Date });
const E = win.RosinMinecraftEyes;
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };

// ---- drawing ----
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
function canvas(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
function px(c, x, y, r, g, b, a = 1) {
  if (x < 0 || y < 0 || x >= c.width || y >= c.height) return;
  const o = (y * c.width + x) * 4, d = c.data;
  d[o] = d[o] * (1 - a) + r * a; d[o + 1] = d[o + 1] * (1 - a) + g * a; d[o + 2] = d[o + 2] * (1 - a) + b * a; d[o + 3] = 255;
}
function rect(c, x, y, w, h, col, a = 1) {
  const x0 = Math.max(0, x | 0), x1 = Math.min(c.width, (x + w) | 0), d = c.data, [r, g, b] = col;
  for (let j = Math.max(0, y | 0); j < Math.min(c.height, (y + h) | 0); j++) {
    if (a >= 1) { for (let o = (j * c.width + x0) * 4, e = (j * c.width + x1) * 4; o < e; o += 4) { d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255; } }
    else for (let i = x0; i < x1; i++) px(c, i, j, r, g, b, a);
  }
}
function blocks(c, y0, y1, base, spread, tile, dx = 0) {
  for (let ty = y0; ty < y1; ty += tile) for (let tx = -tile + (dx % tile); tx < c.width; tx += tile) {
    const k = 1 + (rnd() - 0.5) * spread;
    rect(c, tx, ty, tile, Math.min(tile, y1 - ty), base.map((v) => Math.max(0, Math.min(255, v * k))));
  }
}
function sky(c, y1, topCol, lowCol) { for (let y = 0; y < y1; y++) { const t = y / y1; rect(c, 0, y, c.width, 1, topCol.map((v, i) => v + (lowCol[i] - v) * t)); } }
const F = { Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"], o: ["00000", "00000", "01110", "10001", "10001", "10001", "01110"], u: ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
  d: ["00001", "00001", "01101", "10011", "10001", "10001", "01111"], i: ["00100", "00000", "01100", "00100", "00100", "00100", "01110"], e: ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"], " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"], R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  s: ["00000", "00000", "01111", "10000", "01110", "00001", "11110"], a: ["00000", "00000", "01110", "00001", "01111", "10001", "01111"], b: ["10000", "10000", "10110", "11001", "10001", "10001", "11110"],
  y: ["00000", "00000", "10001", "10001", "01111", "00001", "01110"], n: ["00000", "00000", "10110", "11001", "10001", "10001", "10001"], m: ["00000", "00000", "11010", "10101", "10101", "10001", "10001"],
  l: ["01100", "00100", "00100", "00100", "00100", "00100", "01110"], h: ["10000", "10000", "10110", "11001", "10001", "10001", "10001"], S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"], x: ["00000", "00000", "10001", "01010", "00100", "01010", "10001"], w: ["00000", "00000", "10001", "10001", "10101", "10101", "01010"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"], G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"], g: ["00000", "00000", "01111", "10001", "01111", "00001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"], 2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"], 3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"], 5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"], 7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"] };
function text(c, s, cx, y, size, col = [255, 255, 255], shadow = true, left = false, outline = false) {
  const cw = 6 * size, width = s.length * cw, x0 = left ? cx : Math.round(cx - width / 2);
  const draw = (ox, oy, colr) => [...s].forEach((ch, k) => (F[ch] || F[" "]).forEach((row, j) => [...row].forEach((bit, i) => {
    if (bit === "1") rect(c, x0 + k * cw + i * size + ox, y + j * size + oy, size, size, colr);
  })));
  if (outline) for (const [ox, oy] of [[-size, 0], [size, 0], [0, -size], [0, size]]) draw(ox, oy, [0, 0, 0]);
  else if (shadow) draw(size, size, col.map((v) => v * 0.25));
  draw(0, 0, col);
}
// The HUD as Java lays it out (Bedrock's is the same where it matters): hotbar at the bottom, the XP bar just above it
// (182 x 5 GUI pixels, lime fill from the left), the level number centred above that, hearts and food above.
function hud(c, o) {
  const w = c.width, h = c.height, s = o.scale || Math.round(h / 270);
  const hb = 182 * s, hx = Math.round(w / 2 - hb / 2), hy = h - 22 * s;
  rect(c, hx, hy, hb, 22 * s, [40, 40, 40], 0.75);
  for (let i = 0; i < 9; i++) rect(c, hx + 2 * s + i * 20 * s, hy + 2 * s, 16 * s, 16 * s, [90 + (i * 37) % 120, 70 + (i * 53) % 90, 50 + (i * 29) % 60]);
  if (o.xp != null) {
    const by = h - 29 * s;
    rect(c, hx, by, hb, 5 * s, [20, 25, 20]);
    const fill = Math.round(hb * o.xp);
    rect(c, hx, by, fill, 2 * s, [128, 255, 32]); rect(c, hx, by + 2 * s, fill, 3 * s, [96, 200, 26]);
    if (o.lvl) text(c, String(o.lvl), w / 2, h - 37 * s, s, [128, 255, 32], false, false, true);
  }
  for (let i = 0; i < 10; i++) rect(c, hx + i * 8 * s, h - 39 * s, 7 * s, 7 * s, [200, 20, 20]);
  for (let i = 0; i < 10; i++) rect(c, hx + hb - (i + 1) * 8 * s, h - 39 * s, 7 * s, 7 * s, [150, 90, 40]);
  rect(c, w / 2 - 5 * s, h / 2 - s / 2, 10 * s, s, [230, 230, 230]); rect(c, w / 2 - s / 2, h / 2 - 5 * s, s, 10 * s, [230, 230, 230]);
  // Chat: Java at the bottom left, Bedrock at the top left, white text on a see-through dark strip.
  (o.chat || []).forEach((line, k) => {
    const y = o.bedrock ? 8 * s + k * 10 * s : h - 48 * s - ((o.chat.length - 1 - k) * 9 * s);
    rect(c, 2 * s, y - s, 200 * s, 9 * s, [0, 0, 0], 0.5);
    text(c, line, 4 * s, y, s, [255, 255, 255], true, true);
  });
}
const WORLDS = {
  plains: (c, k) => { const hz = c.height * 0.45; sky(c, hz, [110, 160, 255], [170, 205, 255]); blocks(c, hz, c.height, [95, 150, 60], 0.35, 24, k * 7); rect(c, c.width * 0.75 - k * 9, hz - 160, 40, 160, [100, 75, 45]); rect(c, c.width * 0.75 - 70 - k * 9, hz - 260, 180, 120, [60, 120, 40]); },
  night: (c, k) => { const hz = c.height * 0.45; sky(c, hz, [8, 10, 30], [20, 25, 55]); blocks(c, hz, c.height, [25, 40, 20], 0.4, 24, k * 7); },
  cave: (c, k) => { blocks(c, 0, c.height, [70, 70, 72], 0.45, 24, k * 7); for (let j = 0; j < 6; j++) rect(c, (j * 397 + k * 11) % c.width, (j * 211) % c.height, 14, 14, [255, 200, 80]); },
  nether: (c, k) => { blocks(c, 0, c.height, [105, 38, 38], 0.45, 24, k * 7); rect(c, 0, c.height * 0.8, c.width, c.height * 0.2, [230, 110, 20]); },
  desert: (c, k) => { const hz = c.height * 0.45; sky(c, hz, [120, 170, 255], [180, 210, 255]); blocks(c, hz, c.height, [220, 205, 150], 0.15, 24, k * 7); },
  snow: (c, k) => { const hz = c.height * 0.4; sky(c, hz, [150, 185, 235], [200, 220, 245]); blocks(c, hz, c.height, [245, 248, 252], 0.05, 24, k * 7); },
  // Dirt paths, oak trunks and leaves: warm browns all over, moving as he walks.
  forest: (c, k) => { const hz = c.height * 0.4; sky(c, hz, [110, 160, 255], [170, 205, 255]); blocks(c, hz, c.height, [95, 150, 60], 0.35, 24, k * 13);
    for (let j = 0; j < 7; j++) { const x = ((j * 263 + k * 37) % (c.width + 200)) - 100; rect(c, x, hz - 300, 50, 300 + (j % 3) * 40, [110, 82, 50]); rect(c, x - 90, hz - 380, 230, 140, [55, 110, 35]); }
    for (let j = 0; j < 5; j++) rect(c, ((j * 331 + k * 29) % c.width), c.height * 0.55 + j * 30, 160, 60, [134, 96, 67]); },
};
// A mob or player near the crosshair, `size` of the screen's height tall. tint: how far toward red (0 none).
const MOBS = {
  zombie: [[90, 140, 70], [40, 160, 170], [60, 60, 140]],
  skeleton: [[200, 200, 200], [180, 180, 180], [190, 190, 190]],
  spider: [[40, 32, 30], [50, 40, 36], [30, 25, 25]],
  player: [[200, 150, 110], [0, 170, 170], [60, 60, 150]],
};
function mob(kind, size, tint, light = 1, dx = 0) {
  return (c) => {
    const u = Math.max(1, Math.round(c.height * size / 32)), x = Math.round(c.width / 2 - 4 * u + dx), y = Math.round(c.height * 0.5 - 14 * u);
    const parts = MOBS[kind];
    [[0, 8], [8, 12], [20, 12]].forEach(([y0, hh], p) => {
      for (let j = 0; j < hh; j++) for (let i = 0; i < 8; i++) {
        const k = 0.85 + ((i * 7 + j * 13 + p) % 5) * 0.06;
        const col = parts[p].map((v) => Math.min(255, v * k)).map((v, ch) => (v * (1 - tint) + (ch === 0 ? 255 : 0) * tint) * light);
        rect(c, x + i * u, y + (y0 + j) * u, u, u, col);
      }
    });
  };
}
// The puff a dying mob leaves: light grey smoke.
const puff = (c) => { const u = Math.round(c.height / 60); for (let k = 0; k < 14; k++) rect(c, c.width / 2 + ((k * 53) % 9 - 4) * u, c.height / 2 + ((k * 31) % 7 - 3) * u, u, u, [215, 215, 215], 0.8); };

function frame(world, w, h, o = {}, k = 0) {
  seed = (w * 31 + h + Object.keys(WORLDS).indexOf(world) * 97 + k * 7919) & 0x7fffffff;
  const c = canvas(w, h); WORLDS[world](c, o.still ? 0 : k);
  for (const f of o.draw || []) f(c);
  hud(c, o);
  for (const f of o.over || []) f(c);
  return c;
}
// A run of looks ~600 ms apart, as rosin-minecraft.js does them; returns [index, how] of each kill seen (8 s apart).
function watch(frames) {
  const hist = [], seen = []; let t = 1e6, bar = null, last = -1e9;
  frames.forEach((img, i) => {
    const L = { ...E.look(img, bar), at: (t += 600) };
    if (L.hud.xp && !L.hud.xp.empty) bar = L.hud.xp;
    const out = {}, how = E.killSeen(L, hist, out);
    if (how && L.at - last >= 8000) { seen.push([i, how, out.hitAt ? Math.round((out.hitAt - 1e6) / 600) - 1 : -1]); last = L.at; }
    hist.push(L); while (hist.length > 25) hist.shift();
  });
  return seen;
}

// ---- a mob kill, then the XP ----
function killRun(world, w, h, { kind = "zombie", tint = 0.3, size = 0.42, light = 1, scale, xp0 = 0.3, xp1 = 0.45, lvl0 = 4, lvl1 = 4, chat, bedrock } = {}) {
  const base = { xp: xp0, lvl: lvl0, scale, bedrock };
  const m = (t, dx = 0) => mob(kind, size, t, light, dx);
  const f = [];
  let k = 0;
  for (let i = 0; i < 6; i++) f.push(frame(world, w, h, { ...base, draw: [m(0, (i % 3 - 1) * 8)] }, k++));   // fighting
  f.push(frame(world, w, h, { ...base, draw: [m(tint)] }, k++));       // a hit
  f.push(frame(world, w, h, { ...base, draw: [m(0)] }, k++));
  f.push(frame(world, w, h, { ...base, draw: [m(tint, 6)] }, k++));    // the killing hit: red while it dies
  f.push(frame(world, w, h, { ...base, draw: [m(tint, 6)] }, k++));
  f.push(frame(world, w, h, { ...base, draw: [puff] }, k++));          // gone in a puff
  f.push(frame(world, w, h, { ...base }, k++));
  const after = { xp: xp1, lvl: lvl1, scale, bedrock, chat };
  for (let i = 0; i < 4; i++) f.push(frame(world, w, h, after, k++)); // the XP lands (or the message shows)
  return f;
}
const SIZES = [[1600, 900], [1600, 1000], [1280, 720]];
for (const [w, h] of SIZES) for (const world of Object.keys(WORLDS)) {
  const light = world === "night" || world === "cave" ? 0.7 : 1;
  for (const [ed, tint] of [["Java", 0.3], ["Bedrock", 0.45]]) {
    const run = killRun(world, w, h, { tint, light });
    const s = watch(run);
    ok(s.length === 1 && s[0][0] >= 10 && s[0][1] === "xp", `${ed} zombie kill seen once by its XP in ${world} at ${w}x${h}`, s);
    // The clip goes by the hit that did it (frames 6 to 9 in killRun), not the later look that saw the XP.
    ok(s.length === 1 && s[0][2] >= 6 && s[0][2] <= 9 && s[0][2] < s[0][0], `${ed} kill in ${world} at ${w}x${h}: the hit's time comes back with it`, s);
  }
}
// GUI scales 2 and 4, other mobs, a level up.
for (const scale of [2, 4]) ok(watch(killRun("plains", 1600, 900, { scale })).length === 1, `kill seen at GUI scale ${scale}`);
for (const kind of ["skeleton", "spider"]) for (const [ed, tint] of [["Java", 0.3], ["Bedrock", 0.45]]) ok(watch(killRun("plains", 1600, 900, { kind, tint })).length === 1, `${ed} ${kind} kill seen`, watch(killRun("plains", 1600, 900, { kind, tint })));
ok(watch(killRun("cave", 1600, 1000, { kind: "skeleton", size: 0.3, light: 0.7 })).length === 1, "a skeleton a few blocks off in a cave");
{ const s = watch(killRun("plains", 1600, 900, { xp0: 0.92, xp1: 0.05, lvl0: 4, lvl1: 5 })); ok(s.length === 1 && s[0][1] === "xp", "a kill that levels him up (the bar starts over, 4 becomes 5)", s); }
{ const s = watch(killRun("plains", 1600, 900, { xp0: 0.92, xp1: 0, lvl0: 4, lvl1: 5 })); ok(s.length === 1 && s[0][1] === "xp", "a kill that levels him up to an empty bar", s); }
{ const s = watch(killRun("plains", 1600, 900, { xp0: 0, xp1: 0.12, lvl0: 0, lvl1: 0 })); ok(s.length === 1, "his first XP of a new world (from an empty bar)", s); }
// Player kills with keepInventory: no XP, the death message in chat.
for (const [ed, bedrock, tint] of [["Java", false, 0.3], ["Bedrock", true, 0.45]]) for (const [w, h] of SIZES) {
  const s = watch(killRun("plains", w, h, { kind: "player", tint, bedrock, xp1: 0.3, chat: ["Alex was slain by Sheamus"] }));
  ok(s.length === 1 && s[0][1] === "chat", `${ed} player kill seen by its death message at ${w}x${h}`, s);
}
// Two kills twenty seconds apart are two kills.
{ const a = killRun("plains", 1600, 900, { xp0: 0.3, xp1: 0.4 }), b = killRun("plains", 1600, 900, { xp0: 0.4, xp1: 0.5 });
  const gap = Array.from({ length: 20 }, (_, i) => frame("plains", 1600, 900, { xp: 0.4, lvl: 4 }, 100 + i));
  ok(watch([...a, ...gap, ...b]).length === 2, "two kills twenty seconds apart are two"); }

// ---- not kills ----
const W = 1600, H = 900;
const nk = (label, frames) => { const s = watch(frames); ok(!s.length, label, s); };
const seq = (n, world, o, k0 = 0) => Array.from({ length: n }, (_, i) => frame(world, W, H, typeof o === "function" ? o(i) : o, k0 + i));
// Hitting a mob that lives: red flashes, the mob stays, no XP.
nk("hitting a zombie that doesn't die", seq(16, "plains", (i) => ({ xp: 0.3, lvl: 4, draw: [mob("zombie", 0.42, [6, 9, 12].includes(i) ? 0.3 : 0)] })));
nk("hitting a skeleton that doesn't die, Bedrock", seq(16, "cave", (i) => ({ xp: 0.3, lvl: 4, draw: [mob("skeleton", 0.42, [6, 9].includes(i) ? 0.45 : 0, 0.7)] })));
// XP without a hit: mining ores, smelting.
const ore = (col) => (c) => { const u = Math.round(c.height / 9); rect(c, c.width / 2 - u, c.height / 2 - u, 2 * u, 2 * u, [70, 70, 72]); for (let k = 0; k < 6; k++) rect(c, c.width / 2 - u + ((k * 37) % 30) / 30 * 1.6 * u, c.height / 2 - u + ((k * 53) % 30) / 30 * 1.6 * u, u / 4, u / 4, col); };
nk("mining coal ore (XP with no hit)", seq(14, "cave", (i) => ({ xp: i < 8 ? 0.3 : 0.34, lvl: 4, draw: i < 7 ? [ore([20, 20, 20])] : [] }), 0));
nk("mining redstone ore (red all along, then XP)", seq(14, "cave", (i) => ({ xp: i < 8 ? 0.3 : 0.4, lvl: 4, draw: i < 7 ? [ore([230, 20, 10])] : [] }), 0));
nk("turning to a red wool wall, then mining ore", seq(16, "cave", (i) => ({ xp: i < 12 ? 0.3 : 0.36, lvl: 4, draw: i >= 5 ? [(c) => rect(c, c.width * 0.3, c.height * 0.2, c.width * 0.4, c.height * 0.6, [160, 39, 34])] : [] })));
// Taking a hit himself (Bedrock flashes the edges red) while picking up XP.
const vignette = (c) => { const bw = c.width * 0.18; rect(c, 0, 0, bw, c.height, [200, 0, 0], 0.5); rect(c, c.width - bw, 0, bw, c.height, [200, 0, 0], 0.5); rect(c, 0, 0, c.width, c.height, [200, 0, 0], 0.15); };
nk("taking a hit himself while XP lands", seq(14, "plains", (i) => ({ xp: i < 9 ? 0.3 : 0.38, lvl: 4, over: i === 7 || i === 8 ? [vignette] : [] })));
// The inventory opening and closing (a dark shade over everything) after a hit.
const shade = (c) => rect(c, 0, 0, c.width, c.height, [16, 16, 16], 0.6);
nk("a hit, then the inventory opening and closing", seq(16, "plains", (i) => ({ xp: 0.3, lvl: 4, draw: [mob("zombie", 0.42, i === 6 ? 0.3 : 0)], over: i >= 8 && i <= 10 ? [shade] : [] })));
// A friend's chat line with no hit.
nk("a chat line with no hit", seq(14, "plains", (i) => ({ xp: 0.3, lvl: 4, chat: i >= 8 ? ["Alex says hi"] : [] })));
// The death screen (his death, clipped on its own) isn't a kill.
const deathJava = (c) => { for (let y = 0; y < c.height; y++) { const t = y / c.height, a = (0x60 + (0xa0 - 0x60) * t) / 255; rect(c, 0, y, c.width, 1, [0x50 + (0x80 - 0x50) * t, 0x30 * t, 0x30 * t], a); } text(c, "You died!", c.width / 2, c.height * 0.12, 2 * Math.round(c.height / 270)); };
nk("the death screen", seq(14, "plains", (i) => ({ xp: i < 8 ? 0.3 : 0, lvl: i < 8 ? 4 : 0, draw: i < 8 ? [mob("zombie", 0.42, 0)] : [], over: i >= 8 ? [deathJava] : [] })));
// Walking through a forest (browns moving around the middle) while mining a bit of ore.
nk("walking through a forest, then XP from ore", seq(24, "forest", (i) => ({ xp: i < 18 ? 0.3 : 0.33, lvl: 4 })));
nk("walking through the Nether, then XP from ore", seq(24, "nether", (i) => ({ xp: i < 18 ? 0.3 : 0.33, lvl: 4 })));
nk("a desert, a sunset coming on, then XP", seq(20, "desert", (i) => ({ xp: i < 15 ? 0.3 : 0.33, lvl: 4, over: i >= 8 ? [(c) => sky(c, c.height * 0.45, [255, 120, 60], [255, 170, 90])] : [] })));
// Creative mode: no XP bar at all, hits and all.
nk("creative mode (no XP bar), hitting a zombie", seq(14, "plains", (i) => ({ draw: [mob("zombie", 0.42, i === 6 || i === 8 ? 0.3 : 0)] })));
const sudoku = canvas(W, H); rect(sudoku, 0, 0, W, H, [245, 240, 225]); for (let k = 0; k <= 9; k++) { rect(sudoku, 500 + k * 60, 100, 3, 540, [40, 30, 20]); rect(sudoku, 500, 100 + k * 60, 540, 3, [40, 30, 20]); }
nk("the sudoku", Array.from({ length: 10 }, () => sudoku));
// The death screen check still works with the new look (the same looks feed both).
{ const hist = []; let t = 1e6, dead = false, streak = 0;
  for (const img of seq(12, "plains", (i) => ({ xp: 0.3, lvl: 4, over: i >= 8 ? [deathJava] : [] }))) {
    const L = { ...E.look(img), at: (t += 600) };
    if (E.deathScreen(L, hist)) { if (++streak >= 2) dead = true; } else streak = 0;
    hist.push(L);
  }
  ok(dead, "the death screen is still seen with looks every 600 ms"); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
