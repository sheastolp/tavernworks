/* rosin-watch-read.js: reads a 9×9 sudoku off a picture of the screen, the way a viewer's eyes would (used by rosin-watch.js).
 *
 * Nothing here knows which sudoku it is: it finds the board by its lines, then looks at each cell on its own.
 *   findBoard(img)        -> { x, y, w, h, score } of the 9×9 cells (not the A–I / 1–9 labels), or null
 *   readBoard(img, rect)  -> { grid: [81 numbers, 0 = empty], sure: [81 0..1], ink: [81 glyphs or null] }
 *   learn(read)           -> after a read that checks out, remembers how this screen draws each digit (better next time)
 * img is { width, height, data } (RGBA, like ImageData). It all runs on the device in a few milliseconds; no picture
 * leaves it. Digits are told apart by comparing them with digits drawn in the fonts sudoku boards tend to use
 * (the Tavernworks board's Alegreya, Segoe UI, Arial, Georgia and others), then with this screen's own.
 */
(() => {
  const GW = 20, GH = 28;   // a digit is compared at this size (its height fills GH, its width keeps its shape)

  // ---------- grey levels ----------
  function greyOf(img, scale) {
    // Shrinking averages each block of pixels, so a one-pixel grid line fades but never vanishes.
    const W = img.width, H = img.height, d = img.data;
    const w = Math.max(1, Math.round(W * scale)), h = Math.max(1, Math.round(H * scale));
    const g = new Float32Array(w * h), n = new Float32Array(w * h);
    for (let y = 0; y < H; y++) {
      const ty = Math.min(h - 1, Math.floor(y * h / H)) * w;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, t = ty + Math.min(w - 1, Math.floor(x * w / W));
        g[t] += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n[t]++;
      }
    }
    for (let i = 0; i < g.length; i++) g[i] /= n[i] || 1;
    return { g, w, h };
  }

  // ---------- finding the board ----------
  // A board is ten evenly spaced lines across and ten down, as far apart one way as the other. Every row (and column)
  // of the picture gets a "line" score: how many of its pixels stand out from the pixels just above and below it.
  // The best set of ten evenly spaced, equally strong peaks, the same spacing both ways, is the board.
  function lineScores(G, x0, x1, y0, y1) {
    const { g, w } = G;
    const rows = new Float32Array(G.h), cols = new Float32Array(G.w);
    for (let y = Math.max(2, y0); y < Math.min(G.h - 2, y1); y++) {
      let n = 0;
      for (let x = x0; x < x1; x++) {
        const v = g[y * w + x], a = g[(y - 2) * w + x], b = g[(y + 2) * w + x];
        if (Math.abs(v - a) > 12 || Math.abs(v - b) > 12) n++;   // a line, or the edge of the board against its frame
      }
      rows[y] = n;
    }
    for (let x = Math.max(2, x0); x < Math.min(G.w - 2, x1); x++) {
      let n = 0;
      for (let y = y0; y < y1; y++) {
        const v = g[y * w + x], a = g[y * w + x - 2], b = g[y * w + x + 2];
        if (Math.abs(v - a) > 12 || Math.abs(v - b) > 12) n++;
      }
      cols[x] = n;
    }
    // A thick line is a few pixels wide: let each line count once, at its strongest.
    const peak = (p) => { const o = new Float32Array(p.length); for (let i = 0; i < p.length; i++) o[i] = Math.max(p[i - 1] || 0, p[i], p[i + 1] || 0); return o; };
    return { rows: peak(rows), cols: peak(cols) };
  }
  // The best ten evenly spaced lines in a profile, for each spacing d: { score, at } (score: the weakest of the ten,
  // so a board needs all ten, plus a little for their total; a picture's border or one long line can't fake it).
  function bestTen(p, d) {
    let best = { score: 0, at: -1 };
    const n = p.length, last = n - 1 - 9 * d;
    for (let o = 0; o <= last; o++) {
      let min = Infinity, sum = 0;
      for (let k = 0; k < 10; k++) {
        const pos = o + k * d, i = Math.round(pos);
        const v = Math.max(p[i], p[i - 1] || 0, p[i + 1] || 0);
        if (v < min) min = v;
        sum += v;
        if (min <= best.score * 0.5 && k > 2) break;
      }
      // The lines between the ten: a board has no strong lines halfway between its own (a ruled table might).
      let mid = 0;
      for (let k = 0; k < 9; k++) mid += p[Math.round(o + (k + 0.5) * d)];
      const score = min + sum * 0.02 - (mid / 9) * 0.5;
      if (score > best.score) best = { score, at: o };
    }
    return best;
  }
  function findBoard(img) {
    const scale = Math.min(1, 900 / Math.max(img.width, img.height));
    const G = greyOf(img, scale);
    const { rows, cols } = lineScores(G, 0, G.w, 0, G.h);
    const cands = [];
    const minD = 12, maxD = Math.floor((Math.min(G.w, G.h) - 2) / 9);
    for (let d = minD; d <= maxD; d += 0.5) {
      const r = bestTen(rows, d), c = bestTen(cols, d);
      if (r.at < 0 || c.at < 0) continue;
      // Lines across must run about as long as the board is wide, and the other way: weigh by spacing.
      const score = Math.min(r.score, c.score) / (9 * d);
      if (score >= 0.35) cands.push({ score, d, y: r.at, x: c.at });
    }
    // Those lines were counted across the whole picture, so a small box in a busy patch (the leaderboard's evenly
    // spaced rows beside the board, a column of chat) can outscore the board: what crosses the box counts, and so does
    // everything else on its rows. So count again, only inside each of the strongest boxes, and keep the best of those.
    // The strongest few of each size (a busy screen can fill the top of the list with small boxes alone).
    cands.sort((a, b) => b.score - a.score);
    const per = {}, pick = cands.filter((k) => { const band = Math.floor(Math.log2(k.d / minD)); per[band] = (per[band] || 0) + 1; return per[band] <= 4; });
    let best = null;
    for (const k of pick) {
      const pad = k.d * 0.6;
      const x0 = Math.max(0, Math.floor(k.x - pad)), x1 = Math.min(G.w, Math.ceil(k.x + 9 * k.d + pad));
      const y0 = Math.max(0, Math.floor(k.y - pad)), y1 = Math.min(G.h, Math.ceil(k.y + 9 * k.d + pad));
      const L = lineScores(G, x0, x1, y0, y1);
      const r = bestTen(L.rows, k.d), c = bestTen(L.cols, k.d);
      if (r.at < 0 || c.at < 0) continue;
      const score = Math.min(r.score, c.score) / (9 * k.d);
      if (!best || score > best.score) best = { score, d: k.d, y: r.at, x: c.at };
    }
    if (!best || best.score < 0.35) return null;
    // Sharpen: look again around the board only, at full size.
    const s = 1 / scale, pad = best.d * 0.6;
    const X0 = Math.max(0, Math.floor((best.x - pad) * s)), Y0 = Math.max(0, Math.floor((best.y - pad) * s));
    const X1 = Math.min(img.width, Math.ceil((best.x + 9 * best.d + pad) * s)), Y1 = Math.min(img.height, Math.ceil((best.y + 9 * best.d + pad) * s));
    const F = greyOf(img, 1);
    const L = lineScores(F, X0, X1, Y0, Y1);
    let fine = null;
    for (let d = best.d * s * 0.97; d <= best.d * s * 1.03; d += 0.25) {
      const r = bestTen(L.rows.subarray(0, Y1), d), c = bestTen(L.cols.subarray(0, X1), d);
      if (r.at < Y0 - 2 || c.at < X0 - 2) continue;
      const score = Math.min(r.score, c.score) / (9 * d);
      if (!fine || score > fine.score) fine = { score, d, y: r.at, x: c.at };
    }
    const f = fine || { score: best.score, d: best.d * s, x: best.x * s, y: best.y * s };
    return { x: f.x, y: f.y, w: 9 * f.d, h: 9 * f.d, score: Math.round(Math.min(1, f.score) * 100) / 100 };
  }

  // ---------- one cell ----------
  // Its background is the colour around the cell's edge; ink is whatever is far from that. The digit is the big ink near
  // the middle; the small things (pencil notes, the cell's name, who placed it) are left out by their size.
  function cellGlyph(img, cx, cy, cw, ch) {
    const W = img.width, d = img.data;
    const x0 = Math.round(cx + cw * 0.07), y0 = Math.round(cy + ch * 0.07);
    const w = Math.max(6, Math.round(cw * 0.86)), h = Math.max(6, Math.round(ch * 0.86));
    const px = (x, y) => (Math.min(img.height - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4;
    // background: the median colour along the inner edge
    const edge = [];
    for (let x = 0; x < w; x += 2) { edge.push(px(x0 + x, y0)); edge.push(px(x0 + x, y0 + h - 1)); }
    for (let y = 0; y < h; y += 2) { edge.push(px(x0, y0 + y)); edge.push(px(x0 + w - 1, y0 + y)); }
    const med = (c) => { const v = edge.map((i) => d[i + c]).sort((a, b) => a - b); return v[v.length >> 1]; };
    const bg = [med(0), med(1), med(2)];
    // A cell flushed red is a wrong guess being shown for a moment: not a number to trust.
    if (bg[0] > 170 && bg[0] - bg[1] > 32 && bg[0] - bg[2] > 40) return { alert: true };
    const dist = new Float32Array(w * h);
    let maxD = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = px(x0 + x, y0 + y);
      const v = Math.abs(d[i] - bg[0]) * 0.3 + Math.abs(d[i + 1] - bg[1]) * 0.59 + Math.abs(d[i + 2] - bg[2]) * 0.11
        + Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2])) * 0.35;
      dist[y * w + x] = v; if (v > maxD) maxD = v;
    }
    if (maxD < 45) return null;   // nothing on it
    const T = Math.max(38, maxD * 0.42);
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = dist[i] > T ? 1 : 0;
    // connected pieces of ink
    const lab = new Int32Array(w * h), comps = [];
    const stack = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || lab[i]) continue;
      const c = { x0: w, y0: h, x1: -1, y1: -1, n: 0, id: comps.length + 1 };
      lab[i] = c.id; stack.push(i);
      while (stack.length) {
        const j = stack.pop(), x = j % w, y = (j / w) | 0;
        c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        for (const k of [j - 1, j + 1, j - w, j + w]) {
          if (k < 0 || k >= mask.length || !mask[k] || lab[k]) continue;
          if ((k === j - 1 && x === 0) || (k === j + 1 && x === w - 1)) continue;
          lab[k] = c.id; stack.push(k);
        }
      }
      comps.push(c);
    }
    // Big pieces near the middle (a digit is at least a third of the cell tall); a line along the edge isn't one.
    const big = comps.filter((c) => {
      const ch2 = c.y1 - c.y0 + 1, cw2 = c.x1 - c.x0 + 1, mx = (c.x0 + c.x1) / 2 / w, my = (c.y0 + c.y1) / 2 / h;
      return ch2 >= h * 0.34 && ch2 <= h * 0.98 && cw2 <= w * 0.8 && mx > 0.2 && mx < 0.8 && my > 0.18 && my < 0.82 && c.n >= ch2 * 1.2;
    });
    if (!big.length) return null;
    let bx0 = Math.min(...big.map((c) => c.x0)), by0 = Math.min(...big.map((c) => c.y0));
    let bx1 = Math.max(...big.map((c) => c.x1)), by1 = Math.max(...big.map((c) => c.y1));
    // small pieces inside the digit's box belong to it (a broken stroke)
    const keep = new Set(comps.filter((c) => c.x0 >= bx0 - 1 && c.x1 <= bx1 + 1 && c.y0 >= by0 - 1 && c.y1 <= by1 + 1).map((c) => c.id));
    for (const c of big) keep.add(c.id);
    const gw = bx1 - bx0 + 1, gh = by1 - by0 + 1;
    const src = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = (by0 + y) * w + bx0 + x;
      src[y * gw + x] = keep.has(lab[i]) ? Math.min(1, dist[i] / (T * 1.6)) : lab[i] ? 0 : Math.min(1, dist[i] / (T * 1.6)) * 0.5;
    }
    return normalise(src, gw, gh);
  }

  // Fit a glyph into GW×GH: height fills it, width keeps the glyph's shape (a "1" stays thin), centred.
  function normalise(src, sw, sh) {
    const out = new Float32Array(GW * GH);
    const s = GH / sh, tw = Math.min(GW, Math.max(1, sw * s)), ox = (GW - tw) / 2;
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      if (x + 1 <= ox || x >= ox + tw) continue;
      // area sample
      const fx0 = Math.max(0, (x - ox) / tw * sw), fx1 = Math.min(sw, (x + 1 - ox) / tw * sw);
      const fy0 = y / GH * sh, fy1 = (y + 1) / GH * sh;
      let sum = 0, n = 0;
      for (let yy = Math.floor(fy0); yy < Math.ceil(fy1); yy++) for (let xx = Math.floor(fx0); xx < Math.ceil(fx1); xx++) {
        if (yy >= sh || xx >= sw) continue; sum += src[yy * sw + xx]; n++;
      }
      out[y * GW + x] = n ? sum / n : 0;
    }
    return { v: out, aspect: sw / sh };
  }

  // ---------- digits to compare with ----------
  const FONTS = [
    ["Alegreya", "700"], ["Alegreya", "800"], ["Alegreya", "italic 400"], ["Alegreya Sans", "700"],
    ["Segoe UI", "700"], ["Segoe UI", "600"], ["system-ui", "700"], ["Arial", "700"], ["Helvetica", "700"], ["Roboto", "700"],
    ["Inter", "700"], ["Verdana", "700"], ["Trebuchet MS", "700"], ["Georgia", "700"], ["Times New Roman", "700"],
    ["Cinzel", "700"], ["sans-serif", "700"], ["serif", "700"], ["monospace", "700"], ["sans-serif", "400"], ["serif", "400"],
  ];
  let stock = null;          // [{ digit, v, aspect, font }]
  // The Tavernworks board's own font ships with the site: load it so its digits are among the ones compared with.
  async function loadFonts(base = "/sudoku/play/css/fonts/") {
    if (typeof FontFace !== "function" || typeof document === "undefined") return;
    const want = [["Alegreya", "alegreya-latin-700-normal", "700", "normal"], ["Alegreya", "alegreya-latin-800-normal", "800", "normal"],
      ["Alegreya", "alegreya-latin-400-italic", "400", "italic"], ["Alegreya Sans", "alegreya-sans-latin-700-normal", "700", "normal"]];
    await Promise.all(want.map(async ([fam, file, weight, style]) => {
      try { const f = new FontFace(fam, `url(${base}${file}.woff2)`, { weight, style }); await f.load(); document.fonts.add(f); } catch {}
    }));
    stock = null;   // draw the digits again with the fonts now in
  }
  const mine = [];           // learned from this screen: [{ digit, v, aspect }]
  function makeTemplates() {
    if (stock) return stock;
    stock = [];
    const c = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(160, 200) : Object.assign(document.createElement("canvas"), { width: 160, height: 200 });
    const x = c.getContext("2d", { willReadFrequently: true });
    const seen = new Set();
    for (const [fam, style] of FONTS) {
      for (let dgt = 1; dgt <= 9; dgt++) {
        x.fillStyle = "#fff"; x.fillRect(0, 0, 160, 200);
        x.fillStyle = "#000"; x.font = `${style} 140px "${fam}"`; x.textBaseline = "middle"; x.textAlign = "center";
        x.fillText(String(dgt), 80, 104);
        const im = x.getImageData(0, 0, 160, 200), d = im.data;
        let bx0 = 160, by0 = 200, bx1 = -1, by1 = -1;
        for (let y = 0; y < 200; y++) for (let xx = 0; xx < 160; xx++) if (d[(y * 160 + xx) * 4] < 128) { if (xx < bx0) bx0 = xx; if (xx > bx1) bx1 = xx; if (y < by0) by0 = y; if (y > by1) by1 = y; }
        if (bx1 < 0) continue;
        const sw = bx1 - bx0 + 1, sh = by1 - by0 + 1, src = new Float32Array(sw * sh);
        for (let y = 0; y < sh; y++) for (let xx = 0; xx < sw; xx++) src[y * sw + xx] = (255 - d[((by0 + y) * 160 + bx0 + xx) * 4]) / 255;
        const t = normalise(src, sw, sh);
        const key = dgt + ":" + Array.from(t.v, (v) => (v > 0.5 ? 1 : 0)).join("");
        if (seen.has(key)) continue;   // a font the device doesn't have draws the same as its stand-in
        seen.add(key);
        stock.push({ digit: dgt, v: t.v, aspect: t.aspect, font: fam + " " + style });
      }
    }
    return stock;
  }
  function likeness(a, b) {   // correlation of two glyphs, with a nudge for matching width
    let sa = 0, sb = 0;
    for (let i = 0; i < a.v.length; i++) { sa += a.v[i]; sb += b.v[i]; }
    const ma = sa / a.v.length, mb = sb / b.v.length;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < a.v.length; i++) { const x = a.v[i] - ma, y = b.v[i] - mb; num += x * y; da += x * x; db += y * y; }
    const r = da && db ? num / Math.sqrt(da * db) : 0;
    return r - Math.min(0.3, Math.abs(Math.log((a.aspect + 0.05) / (b.aspect + 0.05)))) * 0.25;
  }
  function classify(gl) {
    const best = new Array(10).fill(-2);
    for (const t of makeTemplates()) { const s = likeness(gl, t); if (s > best[t.digit]) best[t.digit] = s; }
    for (const t of mine) { const s = likeness(gl, t) + 0.05; if (s > best[t.digit]) best[t.digit] = s; }   // this screen's own digits count a bit more
    let a = 1;
    for (let k = 2; k <= 9; k++) if (best[k] > best[a]) a = k;
    let b = a === 1 ? 2 : 1;
    for (let k = 1; k <= 9; k++) if (k !== a && best[k] > best[b]) b = k;
    return { digit: a, score: best[a], sure: Math.max(0, Math.min(1, (best[a] - best[b]) * 4 + (best[a] - 0.55))) };
  }

  function readBoard(img, rect) {
    const grid = new Array(81).fill(0), sure = new Array(81).fill(1), ink = new Array(81).fill(null);
    const cw = rect.w / 9, ch = rect.h / 9;
    for (let i = 0; i < 81; i++) {
      const r = (i / 9) | 0, c = i % 9;
      const gl = cellGlyph(img, rect.x + c * cw, rect.y + r * ch, cw, ch);
      if (!gl) continue;
      if (gl.alert) { sure[i] = -1; continue; }
      const k = classify(gl);
      if (k.score < 0.35) { sure[i] = 0.2; continue; }   // ink that isn't a digit (a wrong-guess flash, a pencil mark)
      grid[i] = k.digit; sure[i] = k.sure; ink[i] = gl;
    }
    return { grid, sure, ink };
  }
  // A read that checked out: keep a few of this screen's own digits for next time.
  function learn(read) {
    for (let i = 0; i < 81; i++) {
      const gl = read.ink[i], dgt = read.grid[i];
      if (!gl || !dgt || read.sure[i] < 0.5) continue;
      const same = mine.filter((t) => t.digit === dgt);
      if (same.length >= 4) continue;
      if (same.some((t) => likeness(t, gl) > 0.97)) continue;
      mine.push({ digit: dgt, v: gl.v, aspect: gl.aspect });
    }
  }
  function forget() { mine.length = 0; }
  // Two reads a moment apart (more than a second: longer than a wrong guess's flash or a number fading in). A cell
  // counts only when both reads show it the same and clearly; a cell that changed or flashed red is "not sure yet":
  // it reads as empty and Rosin never plays it. With more than a few of those, the board is too busy: look again.
  function settled(a, b, most = 3) {
    if (!a || !b) return null;
    const grid = new Array(81).fill(0), unsure = [];
    for (let i = 0; i < 81; i++) {
      if (a.grid[i] !== b.grid[i] || a.sure[i] < 0 || b.sure[i] < 0) unsure.push(i);
      else grid[i] = b.grid[i];
    }
    return unsure.length > most ? null : { grid, unsure };
  }

  // ---------- the rules (classic ones only: on a variant board their answers are still right) ----------
  const ROWS = "ABCDEFGHI";
  const peersOf = [];
  for (let i = 0; i < 81; i++) {
    const r = (i / 9) | 0, c = i % 9, b = ((r / 3) | 0) * 3 + ((c / 3) | 0), p = [];
    for (let j = 0; j < 81; j++) {
      if (j === i) continue;
      const r2 = (j / 9) | 0, c2 = j % 9, b2 = ((r2 / 3) | 0) * 3 + ((c2 / 3) | 0);
      if (r2 === r || c2 === c || b2 === b) p.push(j);
    }
    peersOf.push(p);
  }
  const UNITS = [];
  for (let u = 0; u < 9; u++) {
    UNITS.push([...Array(9).keys()].map((k) => u * 9 + k));
    UNITS.push([...Array(9).keys()].map((k) => k * 9 + u));
    UNITS.push([...Array(9).keys()].map((k) => (((u / 3) | 0) * 3 + ((k / 3) | 0)) * 9 + (u % 3) * 3 + (k % 3)));
  }
  function clashes(grid) {
    const bad = [];
    for (let i = 0; i < 81; i++) if (grid[i] && peersOf[i].some((j) => grid[j] === grid[i])) bad.push(i);
    return bad;
  }
  // Cells the classic rules settle right now: only one number fits (naked single), or a number fits only there in a row,
  // column or box (hidden single). Those are right whatever the board's extra rules, so Rosin only ever plays these.
  // The stream sudoku's variants add "1 to 9 once" regions (sudoku/play/js/sudoku.js). Rosin plays by them only when it
  // knows which one is on screen (the sudoku in OBS says); otherwise it plays by the plain rows, columns and boxes.
  const rc = (r, c) => r * 9 + c;
  const windowAt = (r0, c0) => [...Array(9).keys()].map((k) => rc(r0 + ((k / 3) | 0), c0 + (k % 3)));
  const EXTRA = {
    diagonal: [[...Array(9).keys()].map((k) => rc(k, k)), [...Array(9).keys()].map((k) => rc(k, 8 - k))],
    windoku: [[1, 1], [1, 5], [5, 1], [5, 5]].map(([r, c]) => windowAt(r, c)),
    centerdot: [[1, 4, 7].flatMap((r) => [1, 4, 7].map((c) => rc(r, c)))],
    asterisk: [[[1, 4], [2, 2], [2, 6], [4, 1], [4, 4], [4, 7], [6, 2], [6, 6], [7, 4]].map(([r, c]) => rc(r, c))],
  };
  const geoCache = {};
  function geometry(variant) {
    const key = EXTRA[String(variant || "").toLowerCase()] ? String(variant).toLowerCase() : "classic";
    if (geoCache[key]) return geoCache[key];
    const units = [...UNITS, ...(EXTRA[key] || [])];
    const peers = peersOf.map((p, i) => { const set = new Set(p); for (const u of units) if (u.includes(i)) for (const j of u) if (j !== i) set.add(j); return [...set]; });
    return (geoCache[key] = { units, peers });
  }
  // The board's one solution by the variant's rules, or null when it has none or more than one (a misread, or the
  // variant isn't known) or takes too long. Only then is a cell's answer certain without a simple rule finding it.
  const solveCache = new Map();
  let lastSolved = null;   // { variant, grid, sol }: the last board the search settled
  function solve(grid, variant) {
    const key = (variant || "classic") + "|" + grid.join("");
    if (solveCache.has(key)) return solveCache.get(key);
    // The same board with more of its cells filled in has the same one solution: no need to search again.
    if (lastSolved && lastSolved.variant === (variant || "classic") && lastSolved.grid.every((x, i) => !x || grid[i] === x) && grid.every((x, i) => !x || lastSolved.sol[i] === x)) return lastSolved.sol;
    const { units, peers } = geometry(variant);
    const val = grid.slice();
    let found = null, count = 0, steps = 0;
    const candOf = (i) => { let m = 0x3fe; for (const j of peers[i]) if (val[j]) m &= ~(1 << val[j]); return m; };
    const bits = (m) => { let n = 0; while (m) { m &= m - 1; n++; } return n; };
    (function go() {
      if (count > 1 || ++steps > 1500000) return;
      let best = -1, bestM = 0, bestN = 10;
      for (let i = 0; i < 81; i++) if (!val[i]) { const m = candOf(i), n = bits(m); if (n < bestN) { best = i; bestM = m; bestN = n; if (n <= 1) break; } }
      if (best < 0) { count++; if (!found) found = val.slice(); return; }
      if (!bestN) return;
      for (let v = 1; v <= 9; v++) if (bestM & (1 << v)) { val[best] = v; go(); val[best] = 0; if (count > 1) return; }
    })();
    const out = count === 1 && steps <= 1500000 && units.every((u) => new Set(u.map((i) => found[i])).size === 9) ? found : null;
    if (out) lastSolved = { variant: variant || "classic", grid: grid.slice(), sol: out };
    if (solveCache.size > 50) solveCache.clear();
    solveCache.set(key, out);
    return out;
  }
  // The cells Rosin can be sure of. First the ones a simple rule settles (one number left in a cell, or one place left
  // for a number). On harder boards those run out, so then any empty cell of the board's one solution.
  function sureMoves(grid, unsure = [], variant = "") {
    const skip = new Set(unsure);
    const { units, peers } = geometry(variant);
    const cand = grid.map((v, i) => {
      if (v) return 0;
      let m = 0x3fe;
      for (const j of peers[i]) if (grid[j]) m &= ~(1 << grid[j]);
      return m;
    });
    // A cell with no number left at all means the board was misread: play nothing.
    if (cand.some((m, i) => !grid[i] && !m)) return [];
    const out = new Map();
    for (let i = 0; i < 81; i++) {
      const m = cand[i];
      if (!grid[i] && !skip.has(i) && m && !(m & (m - 1))) out.set(i, { cell: i, value: 31 - Math.clz32(m), why: "only" });
    }
    for (const u of units) for (let v = 1; v <= 9; v++) {
      if (u.some((i) => grid[i] === v)) continue;
      const spots = u.filter((i) => !grid[i] && cand[i] & (1 << v));
      if (spots.length === 1 && !out.has(spots[0]) && !skip.has(spots[0])) out.set(spots[0], { cell: spots[0], value: v, why: "hidden" });
    }
    if (out.size) return [...out.values()];
    // Unsure digits on a shared screen may be misread: the solver only runs on a board read with nothing in doubt.
    if (skip.size) return [];
    const sol = solve(grid, variant);
    if (!sol) return [];
    const res = [];
    for (let i = 0; i < 81; i++) if (!grid[i]) res.push({ cell: i, value: sol[i], why: "solved" });
    return res;
  }
  const label = (i) => ROWS[(i / 9) | 0] + ((i % 9) + 1);

  const api = { loadFonts, findBoard, readBoard, learn, forget, settled, clashes, sureMoves, solve, label, makeTemplates, _cellGlyph: cellGlyph, _classify: classify };
  if (typeof window !== "undefined") window.RosinSudokuReader = api;
  if (typeof module !== "undefined") module.exports = api;
})();
