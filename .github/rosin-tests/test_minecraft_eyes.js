// Minecraft's death screen in a shared window (rosin/rosin-minecraft-eyes.js), on drawn stand-ins for Bedrock and Java
// frames: plains by day, night, a cave, the Nether, a desert, snow and underwater, each with the game's HUD.
//  - the death screen (a red tint over the world and a white "You died!" in the upper middle) is seen in both editions,
//    at 1600x900, the Legion Go 2's 1600x1000 and 1280x720, over every kind of world, the Nether and underwater included
//  - one already up when Rosin starts watching isn't a new moment
//  - nothing else is: plain play in every world, walking into the Nether, a boss bar's name, chat lines, the pause
//    menu, a sunset, a snowy field, a white sign or banner that was already there, the sudoku
// Run: node test_minecraft_eyes.js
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
function rect(c, x, y, w, h, col, a = 1) { for (let j = Math.max(0, y | 0); j < Math.min(c.height, (y + h) | 0); j++) for (let i = Math.max(0, x | 0); i < Math.min(c.width, (x + w) | 0); i++) px(c, i, j, ...col, a); }
// Blocky ground: tiles of a base colour with noise, like Minecraft's 16x16 textures seen from afar.
function blocks(c, y0, y1, base, spread, tile) {
  for (let ty = y0; ty < y1; ty += tile) for (let tx = 0; tx < c.width; tx += tile) {
    const k = 1 + (rnd() - 0.5) * spread;
    rect(c, tx, ty, tile, Math.min(tile, y1 - ty), base.map((v) => Math.max(0, Math.min(255, v * k))));
  }
}
function sky(c, y1, topCol, lowCol) { for (let y = 0; y < y1; y++) { const t = y / y1; rect(c, 0, y, c.width, 1, topCol.map((v, i) => v + (lowCol[i] - v) * t)); } }
// A 5x7 block font for the few words the screens use.
const F = { Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"], o: ["00000", "00000", "01110", "10001", "10001", "10001", "01110"], u: ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
  d: ["00001", "00001", "01101", "10011", "10001", "10001", "01111"], i: ["00100", "00000", "01100", "00100", "00100", "00100", "01110"], e: ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"], " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"], R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  s: ["00000", "00000", "01111", "10000", "01110", "00001", "11110"], p: ["00000", "00000", "11110", "10001", "11110", "10000", "10000"], a: ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
  w: ["00000", "00000", "10001", "10001", "10101", "10101", "01010"], n: ["00000", "00000", "10110", "11001", "10001", "10001", "10001"], G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  m: ["00000", "00000", "11010", "10101", "10101", "10001", "10001"], M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"], W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  t: ["01000", "01000", "11100", "01000", "01000", "01001", "00110"], h: ["10000", "10000", "10110", "11001", "10001", "10001", "10001"], r: ["00000", "00000", "10110", "11001", "10000", "10000", "10000"],
  l: ["01100", "00100", "00100", "00100", "00100", "00100", "01110"], c: ["00000", "00000", "01110", "10000", "10000", "10001", "01110"], S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"], D: ["11100", "10010", "10001", "10001", "10001", "10010", "11100"], g: ["00000", "00000", "01111", "10001", "01111", "00001", "01110"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"], 0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"], 1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"], 2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"] };
function text(c, s, cx, y, size, col = [255, 255, 255], shadow = true, left = false) {
  const cw = 6 * size, width = s.length * cw, x0 = left ? cx : Math.round(cx - width / 2);
  for (const pass of shadow ? [1, 0] : [0]) {
    [...s].forEach((ch, k) => (F[ch] || F[" "]).forEach((row, j) => [...row].forEach((bit, i) => {
      if (bit === "1") rect(c, x0 + k * cw + i * size + pass * size, y + j * size + pass * size, size, size, pass ? col.map((v) => v * 0.25) : col);
    })));
  }
}
function hud(c, opts = {}) {
  const w = c.width, h = c.height, s = Math.round(h / 270);
  const hb = 182 * s, hx = Math.round(w / 2 - hb / 2), hy = h - 24 * s;
  rect(c, hx, hy, hb, 22 * s, [40, 40, 40], 0.75);
  for (let i = 0; i < 9; i++) rect(c, hx + 2 * s + i * 20 * s, hy + 2 * s, 16 * s, 16 * s, [80 + rnd() * 120, 60 + rnd() * 90, 40 + rnd() * 60]);
  for (let i = 0; i < 10; i++) rect(c, hx + i * 8 * s, hy - 10 * s, 7 * s, 7 * s, [200, 20, 20]);   // hearts
  for (let i = 0; i < 10; i++) rect(c, hx + hb - (i + 1) * 8 * s, hy - 10 * s, 7 * s, 7 * s, [150, 90, 40]);   // food
  rect(c, w / 2 - 5 * s, h / 2 - s / 2, 10 * s, s, [230, 230, 230]); rect(c, w / 2 - s / 2, h / 2 - 5 * s, s, 10 * s, [230, 230, 230]);   // crosshair
  if (opts.chat) { text(c, "Sheamus: Gg", 4 * s, h - 60 * s, s, [255, 255, 255], true, true); text(c, "Rosin: Gg", 4 * s, h - 50 * s, s, [255, 255, 255], true, true); }
}
const WORLDS = {
  plains: (c) => { const hz = c.height * 0.45; sky(c, hz, [110, 160, 255], [170, 205, 255]); for (let k = 0; k < 5; k++) rect(c, rnd() * c.width, rnd() * hz * 0.5, 120 + rnd() * 160, 30, [250, 250, 250]); blocks(c, hz, c.height, [95, 150, 60], 0.35, 24); rect(c, c.width * 0.7, hz - 160, 40, 160, [100, 75, 45]); rect(c, c.width * 0.7 - 70, hz - 260, 180, 120, [60, 120, 40]); },
  night: (c) => { const hz = c.height * 0.45; sky(c, hz, [8, 10, 30], [20, 25, 55]); blocks(c, hz, c.height, [25, 40, 20], 0.4, 24); },
  cave: (c) => { blocks(c, 0, c.height, [70, 70, 72], 0.45, 24); for (let k = 0; k < 6; k++) rect(c, rnd() * c.width, rnd() * c.height, 14, 14, [255, 200, 80]); },
  nether: (c) => { blocks(c, 0, c.height, [105, 38, 38], 0.45, 24); rect(c, 0, c.height * 0.8, c.width, c.height * 0.2, [230, 110, 20]); for (let k = 0; k < 4; k++) rect(c, rnd() * c.width, rnd() * c.height * 0.6, 60, 60, [220, 190, 90]); },
  desert: (c) => { const hz = c.height * 0.45; sky(c, hz, [120, 170, 255], [180, 210, 255]); blocks(c, hz, c.height, [220, 205, 150], 0.15, 24); },
  snow: (c) => { const hz = c.height * 0.4; sky(c, hz, [150, 185, 235], [200, 220, 245]); blocks(c, hz, c.height, [245, 248, 252], 0.05, 24); },
  water: (c) => { blocks(c, 0, c.height, [40, 70, 160], 0.25, 24); },
};
// The death screens. Java: a gradient from #50000060 at the top to #803030A0 at the bottom over the whole screen, the
// title scaled up near the top, the score, two buttons. Bedrock: a flat red tint, the title lower down, two buttons.
function deathJava(c) {
  for (let y = 0; y < c.height; y++) { const t = y / c.height, a = (0x60 + (0xa0 - 0x60) * t) / 255; rect(c, 0, y, c.width, 1, [0x50 + (0x80 - 0x50) * t, 0x30 * t, 0x30 * t], a); }
  const s = Math.round(c.height / 270);
  text(c, "You died!", c.width / 2, 30 * s, 2 * s);
  text(c, "Score: 0", c.width / 2, 55 * s, s, [255, 255, 160]);
  for (const [k, label] of [[0, "Respawn"], [1, "Title"]]) { rect(c, c.width / 2 - 100 * s, c.height / 4 + (72 + 24 * k) * s, 200 * s, 20 * s, [110, 110, 110]); text(c, label, c.width / 2, c.height / 4 + (78 + 24 * k) * s, s); }
}
function deathBedrock(c) {
  rect(c, 0, 0, c.width, c.height, [170, 10, 10], 0.45);
  const s = Math.round(c.height / 270);
  text(c, "You died!", c.width / 2, c.height * 0.3, 2 * s);
  for (const [k, label] of [[0, "Respawn"], [1, "Main menu"]]) { rect(c, c.width / 2 - 90 * s, c.height * 0.5 + k * 26 * s, 180 * s, 22 * s, [60, 60, 60], 0.9); text(c, label, c.width / 2, c.height * 0.5 + k * 26 * s + 7 * s, s); }
}
function frame(world, w, h, extra = []) { seed = (w * 31 + h + Object.keys(WORLDS).indexOf(world) * 97) & 0x7fffffff; const c = canvas(w, h); WORLDS[world](c); hud(c, { chat: extra.includes("chat") }); for (const f of extra) if (typeof f === "function") f(c); return c; }

// A run of looks a second apart; returns whether the death screen was seen (twice in a row) and when.
function watch(frames) {
  const hist = []; let streak = 0, seen = -1, t = 1e6;
  frames.forEach((img, i) => {
    const L = { ...E.look(img), at: (t += 1200) };
    if (E.deathScreen(L, hist)) { streak++; if (streak >= 2 && seen < 0) seen = i; } else streak = 0;
    hist.push(L); while (hist.length > 14) hist.shift();
  });
  return seen;
}
const SIZES = [[1600, 900], [1600, 1000], [1280, 720]];
for (const [w, h] of SIZES) {
  for (const world of Object.keys(WORLDS)) {
    for (const [ed, die] of [["Java", deathJava], ["Bedrock", deathBedrock]]) {
      const play = Array.from({ length: 8 }, () => frame(world, w, h, ["chat"]));
      const dead = Array.from({ length: 3 }, () => frame(world, w, h, [die]));
      const seen = watch([...play, ...dead]);
      ok(seen >= 8, `${ed} death screen seen in ${world} at ${w}x${h}`, { seen, look: E.look(dead[0]) });
      ok(watch(play) < 0, `plain ${world} play isn't a death at ${w}x${h} (${ed} run)`, E.look(play[0]));
      // A death screen that was already up when Rosin started watching isn't a new moment.
      ok(watch([...dead, ...dead]) < 0, `${ed} death screen already up when watching starts isn't counted (${world}, ${w}x${h})`, E.look(dead[0]));
    }
  }
}
// Things that must not count.
const W = 1600, H = 900;
const nm = (label, frames) => ok(watch(frames) < 0, label, E.look(frames[frames.length - 1]));
nm("walking into the Nether", [...Array.from({ length: 6 }, () => frame("plains", W, H)), ...Array.from({ length: 6 }, () => frame("nether", W, H))]);
const boss = (c) => { const s = Math.round(c.height / 270); rect(c, c.width / 2 - 91 * s, 12 * s, 182 * s, 5 * s, [200, 40, 200]); text(c, "Wither", c.width / 2, 2 * s, s); };
nm("a boss bar's name in the Nether", [...Array.from({ length: 4 }, () => frame("nether", W, H)), ...Array.from({ length: 6 }, () => frame("nether", W, H, [boss]))]);
const pause = (c) => { rect(c, 0, 0, c.width, c.height, [16, 16, 16], 0.55); const s = Math.round(c.height / 270); text(c, "Game Menu", c.width / 2, 40 * s, s); for (let k = 0; k < 4; k++) { rect(c, c.width / 2 - 100 * s, 70 * s + k * 24 * s, 200 * s, 20 * s, [110, 110, 110]); text(c, "Resume", c.width / 2, 76 * s + k * 24 * s, s); } };
nm("the pause menu", [...Array.from({ length: 4 }, () => frame("plains", W, H)), ...Array.from({ length: 6 }, () => frame("plains", W, H, [pause]))]);
nm("the pause menu in the Nether", [...Array.from({ length: 4 }, () => frame("nether", W, H)), ...Array.from({ length: 6 }, () => frame("nether", W, H, [pause]))]);
const sunset = (c) => sky(c, c.height * 0.45, [255, 120, 60], [255, 170, 90]);
nm("a sunset", Array.from({ length: 8 }, () => frame("plains", W, H, [sunset])));
const banner = (c) => { const s = Math.round(c.height / 270); rect(c, c.width / 2 - 60 * s, 40 * s, 120 * s, 30 * s, [120, 80, 40]); text(c, "Welcome", c.width / 2, 50 * s, s); };
nm("white text that was there all along, in the Nether", Array.from({ length: 10 }, () => frame("nether", W, H, [banner])));
nm("snow with chat", Array.from({ length: 8 }, () => frame("snow", W, H, ["chat"])));
const hurt = (c) => rect(c, 0, 0, c.width, c.height, [200, 0, 0], 0.3);   // a flash of red from taking a hit, no title
nm("taking a hit (a red flash, no title)", [...Array.from({ length: 4 }, () => frame("plains", W, H)), frame("plains", W, H, [hurt]), frame("plains", W, H, [hurt]), frame("plains", W, H)]);
const sudoku = canvas(W, H); rect(sudoku, 0, 0, W, H, [245, 240, 225]); for (let k = 0; k <= 9; k++) { rect(sudoku, 500 + k * 60, 100, 3, 540, [40, 30, 20]); rect(sudoku, 500, 100 + k * 60, 540, 3, [40, 30, 20]); }
nm("the sudoku", Array.from({ length: 6 }, () => sudoku));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
