// Sheamus's kills in any game (rosin/rosin-kill-eyes.js), on drawn stand-ins of a game in motion, looked at about every
// 600 ms like rosin-game.js does. These are stand-ins, not real Dying Light or Chained Beasts frames:
//  - a moving world (blocks of colour sliding as the camera turns), a HUD that's always there (health bar, compass,
//    crosshair, a weapon box) and a sign that pops up for about two seconds on a kill, in one colour
//  - Dying Light 2 like: "+125" with a red mark at the top right on a kill; parkour XP pops up in the same spot in blue
//  - another layout: a skull and a number above the middle (an arena game), and one at the bottom right
//  - 1920x1080 (all three), the Legion Go 2's 2560x1600 and 1280x720
// Checks: three taught kills find the sign; later kills are seen once each; two kills close together are seen twice;
// parkour XP in another colour isn't a kill; standing still, a menu, the HUD and a passing bright light aren't kills;
// teaching with nothing on screen learns nothing.
// Run: node test_kill_eyes.js
const path = require("path");
global.window = {}; require(path.join(__dirname, "../../rosin/rosin-kill-eyes.js"));   // a plain require: it's quick
const E = window.RosinKillEyes;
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
// The sign on a kill (a = how far it has faded in, 0 to 1).
function sign(c, layout, kind, a) {
  if (a <= 0) return;
  const { width: w, height: h } = c, s = Math.max(1, Math.round(h / 270));
  const col = kind === "kill" ? [235, 70, 40] : kind === "parkour" ? [60, 170, 255] : [250, 250, 250];
  const mix = (v) => v.map((x) => x);
  if (layout === "dl2") {
    rect(c, w * 0.78, h * 0.12, 8 * s, 8 * s, mix(col), a);
    text(c, kind === "kill" ? "+125" : "+30", w * 0.78 + 11 * s, h * 0.12, s, mix(col));
    text(c, kind === "kill" ? "XP" : "PK", w * 0.78 + 11 * s, h * 0.12 + 9 * s, s, mix(col));
  } else if (layout === "arena") {
    rect(c, w * 0.47, h * 0.3, 7 * s, 7 * s, [240, 240, 240], a); rect(c, w * 0.47 + 2 * s, h * 0.3 + 2 * s, s, s, [10, 10, 10]); rect(c, w * 0.47 + 4 * s, h * 0.3 + 2 * s, s, s, [10, 10, 10]);
    text(c, kind === "kill" ? "KN" : "  ", w * 0.47 + 9 * s, h * 0.3, s, kind === "kill" ? [255, 215, 60] : col);
  } else if (layout === "fortnite") {
    // Fortnite-like stand-in: his elimination notice below the crosshair on his kill, and a line in the feed of everyone's
    // eliminations on the left, for his kills and for every other player's ("feed").
    if (kind === "kill") { text(c, "ELN", w * 0.44, h * 0.64, s * 2, [250, 250, 250]); rect(c, w * 0.43, h * 0.64 + 15 * s, w * 0.14, 2 * s, [250, 200, 60], a); }
    text(c, "K 5 N", w * 0.03, h * 0.55, s, [245, 245, 245]);
  } else {
    text(c, kind === "kill" ? "+50 XP" : "+10 XP", w * 0.8, h * 0.8, s, kind === "kill" ? [255, 190, 40] : [90, 230, 120]);
  }
}
const PAL = { fortnite: [[90, 130, 170], [70, 120, 60], [150, 130, 90], [100, 100, 110]], dl2: [[110, 100, 90], [80, 95, 70], [140, 120, 100], [60, 70, 80]], arena: [[150, 120, 80], [120, 95, 60], [90, 80, 70], [170, 140, 100]], other: [[60, 90, 50], [40, 70, 40], [90, 110, 70], [70, 60, 50]] };

// A run of play: events at times (s) -> looks every 600 ms. Returns the looks (with scores), like rosin-game.js keeps.
function play({ w = 1920, h = 1080, layout = "dl2", secs = 30, events = [], still = [], menu = [], flash = [] }) {
  const out = [], hist = [];
  let prev = null, cam = { x: 0, y: 0 }, turn = 9 + rnd() * 5;
  for (let t = 0; t <= secs; t += 0.6) {
    const c = canvas(w, h);
    const stillNow = still.some(([a, b]) => t >= a && t < b);
    if (!stillNow) { cam.x += turn * w / 640 * (0.7 + rnd() * 0.6); cam.y += 3; if (rnd() < 0.05) turn = -turn; }
    world(c, cam, PAL[layout] || PAL.other);
    if (flash.some(([a, b]) => t >= a && t < b)) rect(c, 0, 0, w, h, [255, 240, 200], 0.55);
    hud(c, layout);
    for (const ev of events) { const age = t - ev.at; if (age >= 0 && age < (ev.dur || 2)) sign(c, layout, ev.kind, Math.min(1, age / 0.2 + 0.4)); }
    if (menu.some(([a, b]) => t >= a && t < b)) { rect(c, 0, 0, w, h, [15, 15, 20], 0.8); text(c, "PS", w * 0.45, h * 0.4, Math.round(h / 120), [240, 240, 240]); }
    const L = { ...E.look(c, prev), at: t };
    prev = L;
    const sc = E.scores(L, hist); L.sc = sc.ok ? sc.sc : null;
    hist.push(L); while (hist.length > 30) hist.shift();
    out.push(L);
  }
  return out;
}
// The looks taught for one kill: the 4 seconds before he pressed (he presses a second or two after the kill) and the
// 1.5 seconds after (a sign needs two looks to hold still), as rosin-game.js hands them over.
const taught = (looks, at, late = 1) => E.teachMap(looks.filter((L) => L.at >= at + late - 4 && L.at <= at + late + 1.5), at + late);
// Kills seen in a run with a learned sign: the times.
function kills(looks, sg) { const seen = []; for (let i = 0; i < looks.length; i++) if (E.killSeen(looks[i], looks.slice(0, i), sg)) seen.push(looks[i].at); return seen; }
const near = (seen, at) => seen.filter((t) => t >= at - 0.1 && t <= at + 2.1).length;   // two looks to hold still

for (const [w, h, layouts] of [[1920, 1080, ["dl2", "arena", "corner"]], [2560, 1600, ["dl2"]], [1280, 720, ["dl2", "arena"]]]) {
  for (const layout of layouts) {
    const tag = `${layout} ${w}x${h}`;
    // Teaching: three kills, with other things going on (parkour XP between them).
    const tk = [4, 12, 21], run = play({ w, h, layout, secs: 26, events: [...tk.map((at) => ({ at, kind: "kill" })), { at: 8, kind: "parkour" }, { at: 16.5, kind: "parkour" }] });
    const maps = tk.map((at, i) => taught(run, at, [0.8, 1.6, 2.4][i]));   // he is quicker some times than others
    const sg = E.learn(maps);
    ok(!!sg, `${tag}: three taught kills find the kill sign`, sg ? "" : "nothing learned");
    if (!sg) continue;
    const [x0, y0, x1, y1] = sg.box;
    const want = { dl2: [0.78, 0.12], arena: [0.47, 0.3], corner: [0.8, 0.8] }[layout];
    const cx = Math.floor(want[0] * E.GW), cy = Math.floor(want[1] * E.GH);
    ok(cx >= x0 - 1 && cx <= x1 + 1 && cy >= y0 - 1 && cy <= y1 + 1, `${tag}: the sign is where the game draws it`, { box: sg.box, want: [cx, cy] });
    ok(x1 - x0 <= 5 && y1 - y0 <= 4, `${tag}: the sign is small, not the whole screen`, sg.box);

    // Playing on: kills, parkour XP, a double kill, standing still, a menu, a bright flash.
    const ev = [{ at: 3, kind: "kill" }, { at: 7, kind: "parkour" }, { at: 11, kind: "kill" }, { at: 15, kind: "parkour" }, { at: 19, kind: "kill" }, { at: 23, kind: "kill" }, { at: 33, kind: "kill" }];
    const look2 = play({ w, h, layout, secs: 40, events: ev, still: [[26, 31]], menu: [[35.5, 38]], flash: [[29, 29.7]] });
    const seen = kills(look2, sg);
    for (const k of ev.filter((e) => e.kind === "kill")) ok(near(seen, k.at) === 1, `${tag}: kill at ${k.at}s seen once`, seen);
    if (layout !== "arena") for (const p of ev.filter((e) => e.kind === "parkour")) ok(near(seen, p.at) === 0, `${tag}: parkour XP at ${p.at}s isn't a kill`, seen);
    ok(seen.length === ev.filter((e) => e.kind === "kill").length, `${tag}: nothing else counted (still, menu, flash, HUD)`, seen);

    // Two kills a second and a half apart (the sign goes and comes back): two kills.
    const dbl = play({ w, h, layout, secs: 14, events: [{ at: 6, kind: "kill", dur: 1.2 }, { at: 8.4, kind: "kill", dur: 1.8 }] });
    const sd = kills(dbl, sg);
    ok(sd.length === 2, `${tag}: two kills close together are two kills`, sd);

    // A plain stretch of play: no kills.
    const calm = kills(play({ w, h, layout, secs: 40, still: [[10, 14]], menu: [[20, 24]] }), sg);
    ok(calm.length === 0, `${tag}: 40 s of play with no kills sees none`, calm);
  }
}

// A long fight: a kill every 4 seconds for half a minute (the sign is up half the time): most of them still seen.
{
  const run = play({ secs: 26, events: [4, 12, 21].map((at) => ({ at, kind: "kill" })) });
  const sg = E.learn([4, 12, 21].map((at) => taught(run, at)));
  const ev = []; for (let t = 4; t < 36; t += 4) ev.push({ at: t, kind: "kill" });
  const seen = kills(play({ secs: 40, events: ev }), sg);
  const hit = ev.filter((k) => near(seen, k.at) === 1).length;
  ok(hit >= ev.length - 2 && seen.length <= ev.length, `a long fight: ${hit} of ${ev.length} kills seen, no extras`, seen);
}
// Teaching with nothing on screen (he pressed after kills that showed nothing): nothing learned.
{
  const run = play({ secs: 26 });
  const sg = E.learn([4, 12, 21].map((at) => taught(run, at)));
  ok(!sg, "taught kills that showed nothing teach nothing", sg && sg.box);
}
// Two taught kills aren't enough yet.
{
  const run = play({ secs: 16, events: [{ at: 4, kind: "kill" }, { at: 11, kind: "kill" }] });
  ok(E.learn([4, 11].map((at) => taught(run, at))) === null, "two taught kills aren't enough");
}
// One of four taught kills was a miss (he pressed when nothing popped up): still learned.
{
  const tk = [4, 12, 20, 28], run = play({ secs: 32, events: [4, 12, 28].map((at) => ({ at, kind: "kill" })) });
  const sg = E.learn(tk.map((at) => taught(run, at)));
  ok(!!sg && sg.shown === 3, "one missed press out of four still learns the sign", sg && { shown: sg.shown, box: sg.box });
}
// A learned sign survives being saved and loaded (stored as JSON on the device).
{
  const run = play({ secs: 26, events: [4, 12, 21].map((at) => ({ at, kind: "kill" })) });
  const sg = JSON.parse(JSON.stringify(E.learn([4, 12, 21].map((at) => taught(run, at)))));
  const later = play({ secs: 12, events: [{ at: 5, kind: "kill" }] });
  ok(kills(later, sg).length === 1, "a saved sign still spots kills", kills(later, sg));
}

// Fortnite: learning skips the left third, where the feed lists everyone's eliminations, so other players' kills in the
// feed aren't his; his own notice is the sign.
{
  const skip = { skip: (x) => x < Math.floor(E.GW / 3) };
  for (const [w, h] of [[1920, 1080], [2560, 1600], [1280, 720]]) {
    const tag = `fortnite ${w}x${h}`;
    const tk = [4, 12, 21], run = play({ w, h, layout: "fortnite", secs: 26, events: [...tk.map((at) => ({ at, kind: "kill" })), { at: 8, kind: "feed" }, { at: 16.5, kind: "feed" }] });
    const sg = E.learn(tk.map((at, i) => taught(run, at, [0.8, 1.6, 2.4][i])), skip);
    ok(!!sg && sg.box[0] >= Math.floor(E.GW / 3), `${tag}: learns his elimination notice, not the feed on the left`, sg && sg.box);
    if (!sg) continue;
    const ev = [{ at: 3, kind: "kill" }, { at: 7, kind: "feed" }, { at: 11, kind: "kill" }, { at: 15, kind: "feed" }, { at: 19, kind: "kill" }, { at: 25, kind: "feed" }];
    const seen = kills(play({ w, h, layout: "fortnite", secs: 30, events: ev }), sg);
    for (const k of ev) ok(near(seen, k.at) === (k.kind === "kill" ? 1 : 0), `${tag}: ${k.kind === "kill" ? "his kill" : "another player's kill in the feed"} at ${k.at}s ${k.kind === "kill" ? "seen once" : "isn't his"}`, seen);
  }
  // With every taught kill's only sign in the feed (the feed alone), nothing is learned rather than the feed.
  const run = play({ layout: "fortnite", secs: 26, events: [4, 12, 21].map((at) => ({ at, kind: "feed" })) });
  ok(!E.learn([4, 12, 21].map((at) => taught(run, at)), skip), "fortnite: a sign only in the feed isn't learned");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
