// Fortnite chests counted by themselves (rosin/rosin-fortnite.js with rosin/rosin-kill-eyes.js), on drawn stand-ins
// of Fortnite in motion, looked at about every 600 ms like rosin-game.js does, scored the way the chest counter asks
// (B.fortnite.chestEyes.opts: less movement needed, since he slows down to open a chest). Stand-ins, not real frames:
//  - a moving world and Fortnite's HUD; walking up to a chest he slows down; it opens and loot labels (gold and blue
//    text) show below the crosshair for a few seconds, then he runs on
//  - his elimination notice below the crosshair and other players' kills in the feed on the left, now and then
//  - 1920x1080, the Legion Go 2's 2560x1600 and 1280x720
// Checks: three hand counts (pressed half a second to two and a half seconds after the chest opened) learn the chest's
// sign; later chests are seen once each; kills, the feed, plain play and standing still aren't chests; counts with
// nothing on screen learn nothing; a saved sign still works.
// Run: node test_chest_eyes.js
const path = require("path");
global.window = {}; require(path.join(__dirname, "../../rosin/rosin-kill-eyes.js"));
const E = window.RosinKillEyes;
const OPTS = { move: 0.08, backMove: 0.05 };   // must match rosin/rosin-fortnite.js chestEyes.opts
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, typeof x === "string" ? x : JSON.stringify(x))); };

let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
function canvas(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
function rect(c, x, y, w, h, col, a = 1) {
  const x0 = Math.max(0, x | 0), x1 = Math.min(c.width, (x + w) | 0), d = c.data;
  for (let j = Math.max(0, y | 0); j < Math.min(c.height, (y + h) | 0); j++) for (let o = (j * c.width + x0) * 4, e = (j * c.width + x1) * 4; o < e; o += 4) {
    d[o] = d[o] * (1 - a) + col[0] * a; d[o + 1] = d[o + 1] * (1 - a) + col[1] * a; d[o + 2] = d[o + 2] * (1 - a) + col[2] * a; d[o + 3] = 255;
  }
}
const FONT = { "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"], 0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"], 2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"], 3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"], P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"], K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"], W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"], " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"] };
function text(c, s, x, y, size, col, outline = true) {
  const draw = (ox, oy, colr) => [...s].forEach((ch, k) => (FONT[ch] || FONT[" "]).forEach((row, j) => [...row].forEach((bit, i) => {
    if (bit === "1") rect(c, x + k * 6 * size + i * size + ox, y + j * size + oy, size, size, colr);
  })));
  if (outline) for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) draw(ox * Math.max(1, size >> 1), oy * Math.max(1, size >> 1), [10, 10, 10]);
  draw(0, 0, col);
}

// The world: rows of blocks (a city, a forest, an arena floor), shifted by the camera's turn.
function world(c, cam, palette) {
  const { width: w, height: h } = c, tile = Math.round(w / 22);
  for (let ty = 0; ty < h; ty += tile) {
    const row = Math.floor(ty / tile);
    for (let tx = -tile; tx < w + tile; tx += tile) {
      const col = Math.floor((tx + cam.x) / tile), sh = ((Math.sin(col * 12.9898 + row * 78.233 + cam.y * 0.01) * 43758.5453) % 1 + 1) % 1;
      const base = palette[(col + row * 3) & 3].map((v) => Math.max(0, Math.min(255, v * (0.65 + 0.7 * sh))));
      rect(c, tx - (((cam.x % tile) + tile) % tile), ty, tile, tile, base);
      if (sh > 0.6) rect(c, tx - (((cam.x % tile) + tile) % tile) + tile * 0.3, ty + tile * 0.3, tile * 0.25, tile * 0.25, base.map((v) => 255 - v));
    }
  }
}
// The HUD that never goes away.
function hud(c, layout) {
  const { width: w, height: h } = c, s = Math.max(1, Math.round(h / 360));
  rect(c, w * 0.03, h * 0.04, w * 0.18, h * 0.018, [20, 20, 20]); rect(c, w * 0.032, h * 0.043, w * 0.15, h * 0.012, [200, 40, 40]);
  rect(c, w * 0.4, h * 0.03, w * 0.2, h * 0.012, [230, 230, 230]); text(c, "N", w * 0.497, h * 0.05, s, [240, 240, 240]);
  rect(c, w / 2 - 2 * s, h / 2 - 8 * s, 4 * s, 16 * s, [255, 255, 255]); rect(c, w / 2 - 8 * s, h / 2 - 2 * s, 16 * s, 4 * s, [255, 255, 255]);
  rect(c, w * 0.03, h * 0.86, w * 0.1, h * 0.1, [30, 30, 30]); text(c, "135", w * 0.045, h * 0.89, s * 2, [235, 235, 235]);
  if (layout === "arena") text(c, "WN 3", w * 0.86, h * 0.05, s * 2, [250, 250, 250]);
}
const PAL = { fortnite: [[90, 130, 170], [70, 120, 60], [150, 130, 90], [100, 100, 110]], dl2: [[110, 100, 90], [80, 95, 70], [140, 120, 100], [60, 70, 80]], arena: [[150, 120, 80], [120, 95, 60], [90, 80, 70], [170, 140, 100]], other: [[60, 90, 50], [40, 70, 40], [90, 110, 70], [70, 60, 50]] };

// What shows: a chest's loot (gold and blue item labels below the crosshair), his kill notice, a feed line on the left.
function sign(c, kind, a) {
  if (a <= 0) return;
  const { width: w, height: h } = c, s = Math.max(1, Math.round(h / 270));
  if (kind === "chest") {
    text(c, "+3", w * 0.42, h * 0.6, s, [255, 196, 60]); rect(c, w * 0.42, h * 0.6 + 9 * s, w * 0.05, s, [255, 196, 60], a);
    text(c, "S 5", w * 0.52, h * 0.62, s, [80, 160, 255]); rect(c, w * 0.52, h * 0.62 + 9 * s, w * 0.05, s, [80, 160, 255], a);
  } else if (kind === "kill") {
    text(c, "ELN", w * 0.44, h * 0.7, s * 2, [250, 250, 250]); text(c, "K 5 N", w * 0.03, h * 0.55, s, [245, 245, 245]);
  } else text(c, "K 5 N", w * 0.03, h * 0.55, s, [245, 245, 245]);   // the feed: another player's kill
}
// A run of play: events at times (s) -> looks every 600 ms. A chest: he slows down for the 2 s before it opens and the
// first second after (looking at it), then runs on.
function play({ w = 1920, h = 1080, secs = 30, events = [], still = [], opts = OPTS }) {
  const out = [], hist = [];
  let prev = null, cam = { x: 0, y: 0 }, turn = 9 + rnd() * 5;
  for (let t = 0; t <= secs; t += 0.6) {
    const c = canvas(w, h);
    const slow = events.some((e) => e.kind === "chest" && t >= e.at - 2 && t < e.at + 1);
    if (!still.some(([a, b]) => t >= a && t < b)) { cam.x += turn * w / 640 * (slow ? 0.1 : 0.7 + rnd() * 0.6); cam.y += slow ? 1 : 3; if (rnd() < 0.05) turn = -turn; }
    world(c, cam, PAL.fortnite);
    hud(c, "fortnite");
    for (const ev of events) { const age = t - ev.at; if (age >= 0 && age < (ev.dur || (ev.kind === "chest" ? 3 : 2))) sign(c, ev.kind, Math.min(1, age / 0.2 + 0.4)); }
    const L = { ...E.look(c, prev), at: t };
    prev = L;
    const sc = E.scores(L, hist, opts); L.sc = sc.ok ? sc.sc : null;
    hist.push(L); while (hist.length > 30) hist.shift();
    out.push(L);
  }
  return out;
}
// One hand count: the 4 s before he counted and 1.5 s after, as rosin-fortnite.js hands them over.
const taught = (looks, at, late = 1) => E.teachMap(looks.filter((L) => L.at >= at + late - 4 && L.at <= at + late + 1.5), at + late);
function seenAt(looks, sg) { const seen = []; for (let i = 0; i < looks.length; i++) if (E.killSeen(looks[i], looks.slice(0, i), sg)) seen.push(looks[i].at); return seen; }
// rosin-fortnite.js counts one chest at most every 6 s.
const counted = (seen) => seen.reduce((a, t) => (a.length && t - a[a.length - 1] < 6 ? a : [...a, t]), []);
const near = (seen, at) => seen.filter((t) => t >= at - 0.1 && t <= at + 2.1).length;

for (const [w, h] of [[1920, 1080], [2560, 1600], [1280, 720]]) {
  const tag = `${w}x${h}`;
  const tc = [5, 14, 23];
  const run = play({ w, h, secs: 28, events: [...tc.map((at) => ({ at, kind: "chest" })), { at: 9, kind: "kill" }, { at: 18.5, kind: "feed" }] });
  const sg = E.learn(tc.map((at, i) => taught(run, at, [0.6, 1.5, 2.4][i])));
  ok(!!sg, `${tag}: three hand-counted chests find the chest's sign`, sg ? "" : "nothing learned");
  if (!sg) continue;
  const [x0, y0, x1, y1] = sg.box;
  ok(y0 >= Math.floor(E.GH * 0.5) && y1 <= Math.ceil(E.GH * 0.72) && x0 >= Math.floor(E.GW * 0.38) && x1 <= Math.ceil(E.GW * 0.6), `${tag}: the sign is the loot below the crosshair`, sg.box);
  ok(x1 - x0 <= 6 && y1 - y0 <= 4, `${tag}: the sign is small`, sg.box);

  const ev = [{ at: 4, kind: "chest" }, { at: 9, kind: "kill" }, { at: 13, kind: "chest" }, { at: 17, kind: "feed" }, { at: 21, kind: "chest" }, { at: 31, kind: "chest" }, { at: 36, kind: "kill" }];
  const looks = play({ w, h, secs: 40, events: ev, still: [[25, 29]] });
  const seen = counted(seenAt(looks, sg));
  for (const e of ev) ok(near(seen, e.at) === (e.kind === "chest" ? 1 : 0), `${tag}: ${e.kind} at ${e.at}s ${e.kind === "chest" ? "counted once" : "isn't a chest"}`, seen);
  ok(seen.length === 4, `${tag}: four chests, four counts`, seen);
  const calm = counted(seenAt(play({ w, h, secs: 40, still: [[10, 15]], events: [{ at: 20, kind: "kill" }, { at: 30, kind: "feed" }] }), sg));
  ok(calm.length === 0, `${tag}: 40 s with no chests counts none`, calm);
}
// Hand counts when nothing showed (counted from memory, say): nothing learned.
{
  const run = play({ secs: 28 });
  ok(!E.learn([5, 14, 23].map((at) => taught(run, at))), "hand counts with nothing on screen teach nothing");
}
// Four hand counts, one of them late (nothing on screen near it): still learned.
{
  const run = play({ secs: 36, events: [5, 14, 32].map((at) => ({ at, kind: "chest" })) });
  const sg = E.learn([5, 14, 23, 32].map((at) => taught(run, at)));
  ok(!!sg && sg.shown === 3, "one stray hand count out of four still learns", sg && { shown: sg.shown, box: sg.box });
}
// Saved and loaded on the device: still counts.
{
  const run = play({ secs: 28, events: [5, 14, 23].map((at) => ({ at, kind: "chest" })) });
  const sg = JSON.parse(JSON.stringify(E.learn([5, 14, 23].map((at) => taught(run, at)))));
  const n = counted(seenAt(play({ secs: 14, events: [{ at: 6, kind: "chest" }] }), sg)).length;
  ok(n === 1, "a saved chest sign still counts a chest", n);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
