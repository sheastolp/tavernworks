// Rosin plays Slay the Spire: where on the game's screen its avatar goes for each move (main.js flies just-Rosin there).
//
// Sheamus, Dec 15: "Make your avatar float around the screen and play the game". The laptop's gate plays the game
// through CommunicationMod (local-ai/gate/server.mjs, "Rosin plays Slay the Spire") and says each move as it makes it
// (GET /api/spire/move: the screen, the command, the card, which monsters are up, how many options). This turns a move
// into a short flight over the game window: to the card in the hand, then onto the monster it hits; to End Turn; to
// the card, path, option or button it picks. The places are where Slay the Spire draws those things, as parts of its
// window (it scales the same at any size), so Rosin lands on or near them; it doesn't click anything. The game is
// played by the gate either way: this is only Rosin acting it out where viewers can see.
"use strict";

// Places as parts of the game window (0 to 1 across, 0 to 1 down).
const P = {
  player: [0.27, 0.52], endTurn: [0.88, 0.79], proceed: [0.86, 0.73], back: [0.13, 0.73], skipCard: [0.5, 0.79],
  center: [0.5, 0.45], merchant: [0.62, 0.5], chest: [0.5, 0.55], boss: [0.5, 0.2], menu: [0.18, 0.62],
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// i of n things in a row, centered on cx, gap apart
const row = (i, n, cx, gap) => cx + (i - (Math.max(1, n) - 1) / 2) * gap;
function handSpot(i, n) { return [clamp(row(i, n, 0.5, Math.min(0.085, 0.62 / Math.max(1, n))), 0.15, 0.85), 0.86]; }
function foeSpot(j, foes) {
  const up = foes.map((u, k) => (u ? k : -1)).filter((k) => k >= 0);
  const k = Math.max(0, up.indexOf(j)), n = Math.max(1, up.length);
  return [clamp(row(k, n, 0.72, 0.13), 0.5, 0.92), 0.52];
}
const mapSpot = (col) => [clamp(0.285 + Number(col) * 0.072, 0.25, 0.75), 0.7];
// Where option i of n sits on this screen.
function optionSpot(screen, i, n, mv) {
  switch (screen) {
    case "CARD_REWARD": return [row(i, n, 0.5, 0.2), 0.45];
    case "COMBAT_REWARD": return [0.5, 0.28 + i * 0.085];
    case "MAP": return mv.cols && mv.cols[i] != null ? mapSpot(mv.cols[i]) : P.boss;
    case "EVENT": return [0.7, 0.6 + i * 0.075];
    case "REST": return [row(i, n, 0.5, 0.16), 0.42];
    case "BOSS_REWARD": return [row(i, n, 0.5, 0.1), 0.6];
    case "CHEST": return P.chest;
    case "SHOP_ROOM": return P.merchant;
    default: return P.center;
  }
}

/**
 * A move -> the points to fly through, in screen pixels: [{ x, y, ms, tap }]. Rosin's middle goes to each point in
 * turn, taking ms to get there; tap is a little press when it arrives (playing the card, hitting the monster, picking).
 * area is the game window on the screen { x, y, width, height }.
 */
function path(mv, area) {
  const at = ([fx, fy], ms, tap = false) => ({ x: Math.round(area.x + fx * area.width), y: Math.round(area.y + fy * area.height), ms, tap });
  const cmd = String(mv?.cmd || ""), screen = String(mv?.screen || ""), parts = cmd.split(" ");
  const n = Number(mv?.options || mv?.count) || 1;
  if (mv?.think) {
    // Rosin is choosing: it looks over every option, then hovers by the one it's leaning to
    const out = [];
    for (let i = 0; i < Math.min(n, 5); i++) out.push(at(optionSpot(screen, i, n, mv), 420));
    out.push(at(optionSpot(screen, clamp(Number(mv.pick) || 0, 0, n - 1), n, mv), 500));
    return out;
  }
  switch (parts[0]) {
    case "play": {
      const i = Number(parts[1]) - 1, foes = Array.isArray(mv.foes) ? mv.foes : [];
      const out = [at(handSpot(i, Number(mv.hand) || i + 1), 300, true)];
      if (parts[2] != null) out.push(at(foeSpot(Number(parts[2]), foes), 280, true));
      else if (mv.card?.type === "ATTACK") out.push(at([0.72, 0.5], 280, true));   // hits them all
      else out.push(at(P.player, 280, true));
      return out;
    }
    case "end": return [at(P.endTurn, 380, true)];
    case "potion": {
      const slot = Number(parts[2]) || 0, out = [at([0.335 + slot * 0.03, 0.04], 320, true)];
      if (parts[3] != null) out.push(at(foeSpot(Number(parts[3]), Array.isArray(mv.foes) ? mv.foes : []), 300, true));
      return out;
    }
    case "choose": {
      const i = Number(parts[1]);
      return [at(optionSpot(screen, Number.isFinite(i) ? i : 0, Number(mv.count) || n, mv), 380, true)];
    }
    case "proceed": case "confirm": return [at(P.proceed, 380, true)];
    case "skip": case "cancel": case "return": case "leave": return [at(screen === "CARD_REWARD" ? P.skipCard : P.back, 380, true)];
    case "start": return [at(P.menu, 500, true)];
    default: return [];
  }
}

/** A gentle drift between moves: somewhere over the upper middle of the game, away from the hand and the buttons. */
function idleSpot(area, r1 = Math.random(), r2 = Math.random()) {
  return { x: Math.round(area.x + (0.3 + r1 * 0.4) * area.width), y: Math.round(area.y + (0.22 + r2 * 0.2) * area.height), ms: 2200, tap: false };
}

/** A move from the page, kept to the few plain fields this needs (it comes from the web page, so nothing else). */
function clean(m) {
  if (!m || typeof m !== "object") return null;
  const out = { cmd: String(m.cmd || "").slice(0, 40), screen: String(m.screen || "").replace(/[^A-Z_]/g, "").slice(0, 20), think: m.think === true };
  for (const k of ["hand", "count", "options", "pick"]) if (Number.isFinite(Number(m[k]))) out[k] = clamp(Math.floor(Number(m[k])), 0, 20);
  if (Array.isArray(m.foes)) out.foes = m.foes.slice(0, 8).map((x) => x === true);
  if (Array.isArray(m.cols)) out.cols = m.cols.slice(0, 7).map((x) => clamp(Math.floor(Number(x)) || 0, 0, 6));
  if (m.card && typeof m.card === "object") out.card = { type: String(m.card.type || "").replace(/[^A-Z]/g, "").slice(0, 10) };
  return out;
}

module.exports = { path, idleSpot, clean, P };
