/* rosin-kill-eyes.js: spotting Sheamus's kills in any game (Dying Light, Chained Beasts, anything) in a picture of the
 * window he shares in ⋯ → Watch, after he has shown Rosin a few kills (load before rosin-game.js; the tests load it alone).
 *
 * Games don't agree on how a kill looks, and Rosin can't know every game's screen, so it learns it from him:
 *   - most games pop something up on a kill and take it away again a second or two later: Dying Light's XP gain, a
 *     "+100", a skull, a kill counter ticking. It's drawn on top of the game, so it holds still while the world behind it
 *     moves, at the same spot every time, in the same colours.
 *   - while he teaches, each Ctrl+Alt+K (or "That was a kill") right after a kill says "a kill just happened". Rosin looks
 *     back over the last few seconds of the shared window for parts of the screen where sharp, still marks appeared that
 *     weren't there before (and that the rest of the moving picture doesn't explain).
 *   - the spot that lit up in most of his taught kills, with its colour, is the game's kill sign. From then on that sign
 *     lighting up again, in that colour, is a kill.
 * What it can't do: kills that show nothing on screen; a sign that shows for every hit or for other things in the same
 * colour at the same spot (Dying Light 2 shows parkour XP where it shows combat XP, so the colour has to tell them
 * apart); a moment when he stands still (nothing moves, so nothing stands out; looks then are skipped).
 * Only pixels of that window on this device: no picture leaves it, and nothing reads or touches the game.
 */
(() => {
  const GW = 24, GH = 14;          // cells across and down
  const SW = 480;                  // the frame is looked at in this many points across (height keeps the shape)

  // Shrink a frame to SW points across by taking one pixel from each block (not an average: a thin line of text over
  // a moving world would average away into the world behind it).
  function shrink(img) {
    const { width: w, height: h, data: d } = img;
    const sw = Math.min(SW, w), sh = Math.max(8, Math.round(sw * h / w));
    const r = new Float32Array(sw * sh), g = new Float32Array(sw * sh), b = new Float32Array(sw * sh);
    const bx = w / sw, by = h / sh;
    for (let j = 0; j < sh; j++) {
      const y = Math.min(h - 1, Math.floor((j + 0.5) * by));
      for (let i = 0; i < sw; i++) {
        const x = Math.min(w - 1, Math.floor((i + 0.5) * bx)), o = (y * w + x) * 4, k = j * sw + i;
        r[k] = d[o]; g[k] = d[o + 1]; b[k] = d[o + 2];
      }
    }
    return { w: sw, h: sh, r, g, b };
  }
  const luma = (s, k) => 0.3 * s.r[k] + 0.59 * s.g[k] + 0.11 * s.b[k];

  // One look: a shrunk frame against the one before it. For each cell, how much of it is sharp (an edge: a point much
  // lighter or darker than its neighbour) and still (the same as a moment ago), and the colour of those points.
  // moving: how much of the whole picture changed (the camera or the world moving).
  function look(img, prev) {
    const s = shrink(img), out = { s, still: new Float32Array(GW * GH), col: new Float32Array(GW * GH * 3), moving: 0 };
    if (!prev || prev.s.w !== s.w || prev.s.h !== s.h) return out;
    const p = prev.s, { w, h } = s;
    const cnt = new Float32Array(GW * GH), tot = new Float32Array(GW * GH);
    let moved = 0, all = 0;
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
      const k = y * w + x, c = Math.min(GW - 1, Math.floor(x * GW / w)) + GW * Math.min(GH - 1, Math.floor(y * GH / h));
      const diff = Math.abs(s.r[k] - p.r[k]) + Math.abs(s.g[k] - p.g[k]) + Math.abs(s.b[k] - p.b[k]);
      all++; tot[c]++;
      if (diff > 30) { moved++; continue; }
      const l = luma(s, k), edge = Math.max(Math.abs(l - luma(s, k + 1)), Math.abs(l - luma(s, k + w)));
      if (edge < 38) continue;
      // The still edge has to be still in the frame before too (the same edge, not the same flat colour).
      const pl = luma(p, k), pedge = Math.max(Math.abs(pl - luma(p, k + 1)), Math.abs(pl - luma(p, k + w)));
      if (pedge < 28) continue;
      cnt[c]++;
      // The brighter side of the edge is the mark (text and icons over the game); its colour is the sign's colour.
      const kk = l >= luma(s, k + 1) ? (l >= luma(s, k + w) ? k : k + w) : (luma(s, k + 1) >= luma(s, k + w) ? k + 1 : k + w);
      out.col[c * 3] += s.r[kk]; out.col[c * 3 + 1] += s.g[kk]; out.col[c * 3 + 2] += s.b[kk];
    }
    for (let c = 0; c < GW * GH; c++) {
      out.still[c] = tot[c] ? cnt[c] / tot[c] : 0;
      if (cnt[c]) { out.col[c * 3] /= cnt[c]; out.col[c * 3 + 1] /= cnt[c]; out.col[c * 3 + 2] /= cnt[c]; }
    }
    out.moving = all ? moved / all : 0;
    return out;
  }

  const median = (a) => { if (!a.length) return 0; const s = Array.from(a).sort((x, y) => x - y); return s[s.length >> 1]; };
  // How much each cell stands out in a look: its still marks over what it usually has (the HUD that's always there
  // doesn't count), less what the whole picture gained at once (everything holding still when he stops moving).
  // hist: the looks before (oldest first). Needs the picture to be moving and a few looks of history.
  // opts.move / opts.backMove: how much of the picture has to be moving (chests are opened standing nearly still, so
  // rosin-fortnite.js asks for less than kills do; what the whole picture gained at once is still taken off).
  function scores(L, hist, opts = {}) {
    const sc = new Float32Array(GW * GH);
    const move = Number.isFinite(opts.move) ? opts.move : 0.18, backMove = Number.isFinite(opts.backMove) ? opts.backMove : 0.12;
    if (L.moving < move || hist.length < 4) return { sc, ok: false };
    const back = hist.slice(-21, -1).filter((x) => x.moving >= backMove);   // the usual, leaving out the look just before
    if (back.length < 3) return { sc, ok: false };
    const raw = new Float32Array(GW * GH);
    for (let c = 0; c < GW * GH; c++) raw[c] = L.still[c] - median(back.map((x) => x.still[c]));
    const all = median(raw);
    for (let c = 0; c < GW * GH; c++) sc[c] = Math.max(0, raw[c] - Math.max(0, all));
    return { sc, ok: true };
  }

  // ---------- learning from his taught kills ----------
  // One taught kill: the looks of the few seconds before he pressed (each with its scores). Gives, for every cell, the
  // most it stood out, and its colour then.
  // A sign that showed more than once in those seconds (Dying Light's parkour XP just before the kill's XP) counts by
  // the latest showing: he pressed for the kill, which came last.
  function teachMap(looks, pressedAt) {
    const top = new Float32Array(GW * GH), col = new Float32Array(GW * GH * 3), best = new Float32Array(GW * GH);
    const end = pressedAt != null ? pressedAt : Math.max(0, ...looks.map((L) => L.at || 0));   // looks after the press count fully
    for (const L of looks) {
      if (!L.sc) continue;
      const fresh = 1 - Math.min(0.6, Math.max(0, (end - (L.at || end)) / 6));   // the latest looks count most
      for (let c = 0; c < GW * GH; c++) {
        const v = L.sc[c];
        if (v * fresh > best[c]) { best[c] = v * fresh; top[c] = v; col[c * 3] = L.col[c * 3]; col[c * 3 + 1] = L.col[c * 3 + 1]; col[c * 3 + 2] = L.col[c * 3 + 2]; }
      }
    }
    return { top: Array.from(top), col: Array.from(col) };
  }
  const HIT = 0.08;   // a cell "lit up" in a taught kill when it stood out at least this much
  // The kill sign from several taught kills: the group of cells that lit up in most of them. null when nothing agrees.
  // opts.skip(x, y): cells (in GW x GH) that can't be the sign, like Fortnite's feed of everyone's eliminations, which
  // shows his kills too but also every other player's.
  function learn(maps, opts = {}) {
    const n = maps.length, skip = typeof opts.skip === "function" ? opts.skip : null;
    if (n < 3) return null;
    const need = Math.max(2, Math.ceil(n * 0.6)), lit = new Array(GW * GH).fill(0), sum = new Array(GW * GH).fill(0);
    for (const m of maps) for (let c = 0; c < GW * GH; c++) if (m.top[c] >= HIT) { lit[c]++; sum[c] += m.top[c]; }
    // The cells lit in enough of them, grouped with their neighbours; the strongest group wins.
    const good = (c) => lit[c] >= need && !(skip && skip(c % GW, (c / GW) | 0)), seen = new Set(), groups = [];
    for (let c = 0; c < GW * GH; c++) {
      if (!good(c) || seen.has(c)) continue;
      const g = [], stack = [c]; seen.add(c);
      while (stack.length) {
        const k = stack.pop(); g.push(k);
        const x = k % GW, y = (k / GW) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy, kk = yy * GW + xx;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH || seen.has(kk) || !good(kk)) continue;
          seen.add(kk); stack.push(kk);
        }
      }
      groups.push({ cells: g, power: g.reduce((a, k) => a + sum[k], 0) });
    }
    if (!groups.length) return null;
    groups.sort((a, b) => b.power - a.power);
    const best = groups[0];
    // A sign is small: if most of the screen lit up, it wasn't one thing (he stopped moving each time, say).
    if (best.cells.length > GW * GH * 0.12) return null;
    let x0 = GW, y0 = GH, x1 = 0, y1 = 0;
    for (const k of best.cells) { const x = k % GW, y = (k / GW) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    // Its colour and strength in each taught kill that showed it.
    const cols = [], peaks = [];
    for (const m of maps) {
      let p = 0, cr = 0, cg = 0, cb = 0, wsum = 0;
      for (const k of best.cells) { const v = m.top[k]; p = Math.max(p, v); if (v >= HIT) { cr += m.col[k * 3] * v; cg += m.col[k * 3 + 1] * v; cb += m.col[k * 3 + 2] * v; wsum += v; } }
      if (p >= HIT && wsum) { peaks.push(p); cols.push([cr / wsum, cg / wsum, cb / wsum]); }
    }
    const color = [0, 1, 2].map((i) => median(cols.map((c) => c[i])));
    const spread = Math.max(0.05, ...cols.map((c) => hueGap(c, color)));
    return { box: [x0, y0, x1, y1], cells: best.cells.slice().sort((a, b) => a - b), color, spread: Math.min(0.14, spread * 1.5),
      need: Math.max(0.05, median(peaks) * 0.45), taught: n, shown: peaks.length };
  }
  // How far apart two colours are in hue and brightness, ignoring how bright the whole thing is (0 = the same, about
  // 0.1 = a clearly different colour).
  function hueGap(a, b) {
    const na = a[0] + a[1] + a[2] + 1, nb = b[0] + b[1] + b[2] + 1;
    const d = Math.hypot(a[0] / na - b[0] / nb, a[1] / na - b[1] / nb, a[2] / na - b[2] / nb);
    const la = na / 765, lb = nb / 765;
    return d + Math.max(0, Math.abs(la - lb) - 0.25) * 0.3;
  }

  // ---------- spotting ----------
  // A look against the learned sign: how much the sign's cells stand out now, and whether in its colour.
  function signNow(L, sign) {
    if (!L.sc || !sign) return { power: 0, hit: false };
    let power = 0, cr = 0, cg = 0, cb = 0, wsum = 0, lit = 0;
    for (const k of sign.cells) {
      const v = L.sc[k];
      if (v > power) power = v;
      if (v >= HIT * 0.7) { lit++; cr += L.col[k * 3] * v; cg += L.col[k * 3 + 1] * v; cb += L.col[k * 3 + 2] * v; wsum += v; }
    }
    const color = wsum ? [cr / wsum, cg / wsum, cb / wsum] : null;
    const gap = color ? hueGap(color, sign.color) : 1;
    // Most of the sign has to show (a third of its cells at least), not just one corner of it.
    const enough = lit >= Math.max(1, Math.ceil(sign.cells.length / 3));
    return { power, gap, hit: power >= sign.need && enough && gap <= sign.spread + 0.03 };
  }
  // A kill: the sign shows now, in its colour, and didn't in the look before (one kill, one sign).
  function killSeen(L, before, sign) {
    const now = signNow(L, sign);
    if (!now.hit) return false;
    const prev = before.length ? signNow(before[before.length - 1], sign) : { hit: false };
    return !prev.hit;
  }

  window.RosinKillEyes = { look, scores, teachMap, learn, signNow, killSeen, hueGap, GW, GH };
})();
