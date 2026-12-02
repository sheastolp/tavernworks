/* rosin-minecraft-eyes.js: spotting Minecraft's death screen ("You died!") in a picture of the shared window, Bedrock
 * and Java Edition alike (load before rosin-minecraft.js; the tests load it on its own).
 *
 * Only pixels of the window Sheamus shares in ⋯ → Watch, on this device: nothing reads or touches the game.
 * Both editions draw the death screen the same way: the world stays visible under a red tint, and "You died!" stands
 * in big white letters, centred, in the upper part of the screen, with the Respawn button below. So a frame counts when:
 *   - it's red: much of it red-tinted (red well above green and blue), or a lot redder than a few seconds ago
 *   - a short line of pure white text sits centred in the upper half (the title), which wasn't there a moment ago
 * And it has to be new: not there a few seconds ago, and the picture not greyer than before (a menu's shade greys it;
 * the death tint reddens it). The caller only believes it after two looks in a row about a second apart, then waits a while.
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
  function look(img) {
    const all = tint(img), top = tint(img, 0, 0.5), low = tint(img, 0.5, 1);
    return { at: Date.now(), ...all, topWarm: top.warm, lowWarm: low.warm, topRed: top.red, lowRed: low.red, title: title(img) };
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
  window.RosinMinecraftEyes = { look, deathScreen, tint, title };
})();
