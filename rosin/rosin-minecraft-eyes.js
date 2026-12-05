/* rosin-minecraft-eyes.js: spotting Minecraft's death screen ("You died!") and Sheamus's kills in a picture of the shared
 * window, Bedrock and Java Edition alike (load before rosin-minecraft.js; the tests load it on its own).
 *
 * Only pixels of the window Sheamus shares in ⋯ → Watch, on this device: nothing reads or touches the game.
 * Both editions draw the death screen the same way: the world stays visible under a red tint, and "You died!" stands
 * in big white letters, centred, in the upper part of the screen, with the Respawn button below. So a frame counts when:
 *   - it's red: much of it red-tinted (red well above green and blue), or a lot redder than a few seconds ago
 *   - a short line of pure white text sits centred in the upper half (the title), which wasn't there a moment ago
 * And it has to be new: not there a few seconds ago, and the picture not greyer than before (a menu's shade greys it;
 * the death tint reddens it). The caller only believes it after two looks in a row about a second apart, then waits a while.
 *
 * A kill (a mob or a player he takes down) shows as two things in a row:
 *   - a hit: something near the crosshair flashes red (both editions tint a hurt mob or player red for half a second,
 *     and a dying one stays red for a second before it vanishes in a puff), while the edges of the screen don't get
 *     redder (that's him taking a hit) and the red goes away again (a red block he looks at stays)
 *   - then, within a few seconds, either his XP bar grows or its level number changes (the XP the kill drops flies to
 *     him), or a new line of chat appears (the death message: "Zombie was slain by Sheamus"), at the bottom left in
 *     Java and the top left in Bedrock
 * A kill that drops no XP and prints no message (a baby animal, a golem, a far-off bow shot whose XP he never picks up)
 * isn't seen.
 * No picture leaves the device.
 */
(() => {
  // Average colour over a grid of points, and how much of the frame is red-tinted.
  function tint(img, y0 = 0, y1 = 1) {
    const { width: w, height: h, data: d } = img;
    const nx = 48, ny = Math.max(6, Math.round(27 * (y1 - y0)));
    let n = 0, red = 0, warm = 0, sr = 0, sg = 0, sb = 0;
    for (let j = 0; j < ny; j++) {
      const y = Math.min(h - 1, Math.floor(h * (y0 + (y1 - y0) * (j + 0.5) / ny)));
      for (let i = 0; i < nx; i++) {
        const x = Math.min(w - 1, Math.floor(w * (i + 0.5) / nx)), o = (y * w + x) * 4;
        const r = d[o], g = d[o + 1], b = d[o + 2];
        n++; sr += r; sg += g; sb += b;
        warm += (r - (g + b) / 2) / 255;
        if (r > 35 && r > 1.12 * Math.max(g, b)) red++;
      }
    }
    return { red: red / n, warm: warm / n, r: sr / n, g: sg / n, b: sb / n };
  }
  // A line of big, pure white text, centred, between 6 % and 46 % of the way down (where both editions put "You died!").
  function title(img) {
    const { width: w, height: h, data: d } = img;
    const top = Math.floor(h * 0.06), bot = Math.floor(h * 0.46), x0 = Math.floor(w * 0.15), x1 = Math.ceil(w * 0.85);
    const step = Math.max(1, Math.round(w / 800));
    const rows = [];
    for (let y = top; y < bot; y++) {
      let cnt = 0, minX = w, maxX = -1, sumX = 0;
      for (let x = x0; x < x1; x += step) {
        const o = (y * w + x) * 4, r = d[o], g = d[o + 1], b = d[o + 2];
        if (r > 200 && g > 190 && b > 190 && Math.max(r, g, b) - Math.min(r, g, b) < 45) { cnt++; sumX += x; if (x < minX) minX = x; if (x > maxX) maxX = x; }
      }
      rows.push(cnt ? { cnt, minX, maxX, mid: sumX / cnt } : null);
    }
    // The longest run of rows that each hold a text-like stretch of white: centred, not too wide, not a wall of white.
    const minW = w * 0.05, maxW = w * 0.5, need = Math.max(5, Math.round(h * 0.012));
    let best = 0, run = 0, sumMid = 0;
    const textRow = (r) => !!r && r.cnt * step >= Math.max(4, w * 0.006) && r.maxX - r.minX >= minW * 0.4 && r.maxX - r.minX <= maxW
      && Math.abs(r.mid - w / 2) < w * 0.12 && r.cnt * step < (r.maxX - r.minX + 1) * 0.85;
    let bestMid = 0, spanMax = 0, curSpan = 0;
    for (const r of rows) {
      if (textRow(r)) { run++; sumMid += r.mid; curSpan = Math.max(curSpan, r.maxX - r.minX); if (run > best) { best = run; bestMid = sumMid / run; spanMax = curSpan; } }
      else { run = 0; sumMid = 0; curSpan = 0; }
    }
    // A title is a few dozen rows tall at most; a tall white block (snow, a wall, a sign) isn't one.
    const tall = best >= need && best <= h * 0.12 && spanMax >= minW;
    return { found: tall, rows: best, mid: bestMid / w, span: spanMax / w };
  }

  // ---------- kills ----------
  // Warm, reddish pixels. Java tints a hurt or dying mob about a third of the way to pure red, Bedrock more: a green
  // zombie turns brownish red, a grey skeleton pink. Dirt and wood count too, so it's the change that matters.
  const isRed = (r, g, b) => r >= 50 && r - (g + b) / 2 >= 30 && r >= g + 15;
  function redShare(img, x0, x1, y0, y1) {
    const { width: w, height: h, data: d } = img, step = Math.max(2, Math.round(w / 500));
    let n = 0, red = 0;
    for (let y = Math.floor(h * y0); y < Math.floor(h * y1); y += step) for (let x = Math.floor(w * x0); x < Math.floor(w * x1); x += step) {
      const o = (y * w + x) * 4; n++;
      if (isRed(d[o], d[o + 1], d[o + 2])) red++;
    }
    return n ? red / n : 0;
  }
  // The XP bar: a bar of bright lime green just above the hotbar, filled from its left end, which sits left of the
  // middle (the hotbar is 182 GUI pixels wide); the level number, in the same green, sits centred just above it.
  // The bar's lime (Java 128,255,32 over 96,200,26): far greener than grass, leaves or slime, which stay under ~110 of green over blue.
  const isXp = (r, g, b) => g >= 165 && r >= 45 && g - r >= 55 && g - b >= 130;
  // `hint`: where the bar was last seen, so an empty bar (just after a level up) still has its number read.
  function xpBar(img, hint) {
    const { width: w, height: h, data: d } = img;
    const yTop = Math.floor(h * 0.66), xa = Math.floor(w * 0.2), xb = Math.ceil(w * 0.8), minLen = Math.max(4, w * 0.004);
    const rows = [];
    for (let y = yTop; y < h; y++) {
      let best = null, start = -1, gap = 0;
      for (let x = xa; x <= xb; x++) {
        const o = (y * w + x) * 4, on = x < xb && isXp(d[o], d[o + 1], d[o + 2]);
        if (on) { if (start < 0) start = x; gap = 0; }
        else if (start >= 0 && ++gap > 2) {
          const end = x - gap;
          if (end - start + 1 >= minLen && (!best || end - start > best.x1 - best.x0)) best = { x0: start, x1: end };
          start = -1; gap = 0;
        }
      }
      // The bar's left end sits 6 to 26 % of the width left of the middle, whatever the GUI scale.
      if (best && best.x0 >= w * 0.24 && best.x0 <= w * 0.44) rows.push({ y, ...best });
    }
    // The level number: the same green, centred, in the few rows above the bar. Its shape on a small grid over the
    // digits' own box tells 4 from 5 (and 9 from 10, the box gets wider) at any GUI scale.
    const digits = (top) => {
      const dx0 = Math.floor(w * 0.44), dx1 = Math.ceil(w * 0.56), dy0 = Math.max(0, Math.floor(top - h * 0.045)), pts = [];
      for (let y = dy0; y < top - 1; y++) for (let x = dx0; x < dx1; x++) {
        const o = (y * w + x) * 4;
        if (isXp(d[o], d[o + 1], d[o + 2])) pts.push(x, y);
      }
      const lvl = pts.length / 2, cols = new Array(48).fill(0);
      if (!lvl) return { lvl, cols, lw: 0 };
      let bx0 = 1e9, bx1 = -1, by0 = 1e9, by1 = -1;
      for (let i = 0; i < pts.length; i += 2) { bx0 = Math.min(bx0, pts[i]); bx1 = Math.max(bx1, pts[i]); by0 = Math.min(by0, pts[i + 1]); by1 = Math.max(by1, pts[i + 1]); }
      for (let i = 0; i < pts.length; i += 2) cols[Math.min(7, Math.floor((pts[i + 1] - by0) / (by1 - by0 + 1) * 8)) * 6 + Math.min(5, Math.floor((pts[i] - bx0) / (bx1 - bx0 + 1) * 6))]++;
      return { lvl, cols, lw: (bx1 - bx0 + 1) / Math.max(1, by1 - by0 + 1) };
    };
    const empty = () => (hint && hint.w === w && !hint.empty ? { x0: hint.x0, x1: hint.x0, y: hint.y, thick: 0, w, empty: true, ...digits(hint.y) } : null);
    if (!rows.length) return empty();
    // Rows of the same bar share its left end; take the thickest such block (the bar is a few rows tall).
    let pick = null;
    for (const r of rows) {
      const same = rows.filter((q) => Math.abs(q.x0 - r.x0) <= Math.max(2, w * 0.002) && Math.abs(q.y - r.y) <= h * 0.02);
      if (!pick || same.length > pick.same.length) pick = { r, same };
    }
    const same = pick.same, thick = same.length;
    if (thick < 2 || thick > h * 0.03) return empty();
    const x0 = Math.min(...same.map((q) => q.x0)), x1 = Math.max(...same.map((q) => q.x1)), top = Math.min(...same.map((q) => q.y));
    // The level number: the same green, centred, in the few rows above the bar. A column profile tells digits apart.
    return { x0, x1, y: top, thick, w, ...digits(top) };
  }
  // Chat lines: white text on the game's see-through dark strip. Counts the rows that hold such text.
  function chatRows(img, y0, y1) {
    const { width: w, height: h, data: d } = img, step = Math.max(1, Math.round(w / 900));
    let rows = 0;
    for (let y = Math.floor(h * y0); y < Math.floor(h * y1); y++) {
      let white = 0, n = 0, dark = 0, other = 0;
      for (let x = Math.floor(w * 0.005); x < Math.floor(w * 0.42); x += step) {
        const o = (y * w + x) * 4, r = d[o], g = d[o + 1], b = d[o + 2];
        if (r >= 205 && g >= 205 && b >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 35) white++;
        else { n++; dark += (r + g + b) / 3; }
        other++;
      }
      if (white >= 4 && white <= other * 0.6 && n && dark / n <= 125) rows++;
    }
    return rows;
  }
  // Everything a kill needs from one picture. Fills in look()'s answer.
  function hud(img, hint) {
    const L = (y0, y1) => chatRows(img, y0, y1);
    let lum = 0, n = 0;
    { const { width: w, height: h, data: d } = img;
      for (let j = 0; j < 12; j++) for (let i = 0; i < 20; i++) { const o = (Math.floor(h * (j + 0.5) / 12) * w + Math.floor(w * (i + 0.5) / 20)) * 4; lum += (d[o] + d[o + 1] + d[o + 2]) / 3; n++; } }
    return { mid: redShare(img, 0.3, 0.7, 0.2, 0.8), edge: (redShare(img, 0, 0.14, 0.2, 0.8) + redShare(img, 0.86, 1, 0.2, 0.8)) / 2,
      xp: xpBar(img, hint), chatJava: L(0.45, 0.86), chatBedrock: L(0.03, 0.45), lum: lum / n, w: img.width, h: img.height };
  }
  // A hit at look L: the middle got redder than it usually was in the few seconds before (and more than it wobbles as
  // he walks; not the screen's edges), and the red goes away again in a look after it (up to 3 s later, maybe in `after`).
  function hitAt(L, before, after) {
    const base = before.filter((b) => L.at - b.at >= 300 && L.at - b.at <= 6000 && b.hud);
    if (base.length < 2 || !L.hud) return 0;
    const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const mids = base.map((b) => b.hud.mid), mid = med(mids), edge = med(base.map((b) => b.hud.edge));
    const wobble = med(mids.map((v) => Math.abs(v - mid)));   // warm blocks going past as he walks (a forest, sand)
    if (L.title?.found) return 0;
    const need = Math.max(0.04, 3 * wobble), later = after.filter((a) => a.at > L.at && a.at - L.at <= 3000 && a.hud);
    const low = later.length ? Math.min(...later.map((a) => a.hud.mid)) : Infinity;
    const rise = L.hud.mid - mid - Math.max(0, L.hud.edge - edge);
    if (rise >= need && low <= L.hud.mid - rise * 0.5) return rise;
    // Or a flash against the looks either side of it, while the scenery drifts warmer or cooler as he walks.
    const prev = base[base.length - 1], spike = L.hud.mid - Math.max(prev.hud.mid, low) - Math.max(0, L.hud.edge - prev.hud.edge);
    return spike >= need ? spike : 0;
  }
  // XP gained between two looks: the same bar, longer; or the level number changed (a level up empties the bar).
  function xpGain(a, b) {
    const p = a?.hud?.xp, q = b?.hud?.xp, w = b?.hud?.w || 1600, h = b?.hud?.h || 900;
    if (!q) return false;
    if (a && Math.abs(a.hud.lum - b.hud.lum) > Math.max(18, a.hud.lum * 0.25)) return false;   // a menu opened or closed
    // His first XP since the bar was empty with no number (a new world, or after a death): a short bar where none was.
    if (!p) return !q.empty && a?.hud && q.x1 - q.x0 <= w * 0.12;
    if (Math.abs(p.x0 - q.x0) > Math.max(3, w * 0.003) || Math.abs(p.y - q.y) > Math.max(3, h * 0.008)) return false;
    if (q.x1 - p.x1 >= Math.max(2, w * 0.0015)) return true;
    if (Math.min(p.lvl, q.lvl) < 6) return false;
    const diff = p.cols.reduce((s, v, i) => s + Math.abs(v / p.lvl - q.cols[i] / q.lvl), 0);
    const wider = Math.abs(q.lw - p.lw) > Math.max(p.lw, q.lw) * 0.25;
    return (diff > 0.35 || wider) && q.x1 - p.x1 < w * 0.002;   // the number changed: a level up (XP spent drops it with no hit)
  }
  // Is `cur` the moment a kill shows? `before`: the looks of the last several seconds, oldest first.
  // Returns "" or how it showed: "xp" or "chat". `out`, if given, gets hitAt: the time of the hit that did it.
  function killSeen(cur, before = [], out = null) {
    if (!cur?.hud || cur.title?.found) return "";
    const all = [...before, cur];
    const prev = before.filter((b) => b.hud && cur.at - b.at >= 200 && cur.at - b.at <= 3500).pop();
    // A hit in the 7 s before (at least a moment before, so the kill's XP or message comes after it).
    let hitT = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      const L = before[i];
      if (cur.at - L.at > 7000) break;
      if (cur.at - L.at < 250) continue;
      if (hitAt(L, before.slice(0, i), all.slice(i + 1))) { hitT = L.at; break; }
    }
    if (!hitT) return "";
    if (out) out.hitAt = hitT;
    if (prev && prev.at >= hitT - 1500 && xpGain(prev, cur)) return "xp";
    // A new chat line since just before the hit.
    const pre = before.filter((b) => b.hud && b.at >= hitT - 1500 && b.at <= cur.at - 200);
    if (pre.length) {
      const need = Math.max(3, Math.round(cur.hud.h * 0.005));
      for (const k of ["chatJava", "chatBedrock"]) if (cur.hud[k] - Math.min(...pre.map((b) => b.hud[k])) >= need) return "chat";
    }
    return "";
  }
  // `hint`: the XP bar from an earlier look (see xpBar).
  function look(img, hint) {
    const all = tint(img), top = tint(img, 0, 0.5), low = tint(img, 0.5, 1);
    return { at: Date.now(), ...all, topWarm: top.warm, lowWarm: low.warm, topRed: top.red, lowRed: low.red, title: title(img), hud: hud(img, hint) };
  }
  // Is this look the death screen, given the looks from the last few seconds (most recent last)? It needs at least one
  // look from 2.5 s or more before, so a screen that was already up when Rosin started watching never counts.
  function deathScreen(cur, before = []) {
    if (!cur || !cur.title.found) return false;
    const old = before.filter((b) => cur.at - b.at >= 2500 && cur.at - b.at <= 15000);
    if (!old.length) return false;
    const base = old.slice().sort((a, b) => a.warm - b.warm)[Math.floor(old.length / 2)];
    // White text that's been there all along (a sign, a banner, a menu left open) isn't a death.
    if (old.filter((b) => b.title.found).length > old.length / 3) return false;
    // The tint pushes the picture toward red; a menu's grey shade pulls it toward grey (the pause menu over the Nether).
    const gr = (l) => (l.g + l.b) / 2 / Math.max(1, l.r);
    if (gr(cur) > gr(base) + 0.04) return false;
    const rose = cur.warm - base.warm > 0.06 && cur.topWarm - base.topWarm > 0.03 && cur.lowWarm - base.lowWarm > 0.03;
    if (rose) return true;   // a lot redder all over, top and bottom (underwater, the world goes purple-red)
    // Already red (the Nether), or red over most of the lower half with a bright sky above.
    return (cur.red >= 0.55 && cur.lowRed >= 0.45) || (cur.red >= 0.42 && cur.lowRed >= 0.7);
  }
  window.RosinMinecraftEyes = { look, deathScreen, killSeen, tint, title, hud, xpBar, xpGain, hitAt };
})();
