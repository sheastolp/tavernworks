// Rosin keeps playing the stream sudoku on hard boards (Sheamus, Nov 30: "Rosin is not making any guesses for sudoku
// anymore"). From level 10 up the simple rules (one number left, one place left) run out, so Rosin then plays from
// the board's one solution, by the variant's own rules. Every move must match the generator's solution.
// Run: node test_watch_solve.js
global.window = {};
require("../../sudoku/play/js/sudoku.js");
const S = window.Sudoku;
const RD = require("../../rosin/rosin-watch-read.js");
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, x)); };
let stalledBefore = 0;
for (const variant of ["classic", "diagonal", "windoku", "centerdot", "asterisk"]) for (const lv of [3, 12, 20]) {
  const g = S.generate(lv, variant, 1500);
  const grid = g.puzzle.slice(), sol = g.solution;
  let wrong = null, stuck = false;
  while (grid.some((v) => !v)) {
    if (!RD.sureMoves(grid, [], "").some((m) => m.why !== "solved")) stalledBefore++;
    const moves = RD.sureMoves(grid, [], variant);
    if (!moves.length) { stuck = true; break; }
    const m = moves[Math.floor(Math.random() * moves.length)];
    if (m.value !== sol[m.cell]) { wrong = m; break; }
    grid[m.cell] = m.value;
  }
  ok(!stuck && !wrong && !grid.some((v) => !v), `${variant} level ${lv}: Rosin plays it to the end, every move right`, { stuck, wrong });
}
// A sparse diagonal board (18 clues) that once ran past the search's budget, so Rosin stopped guessing (Dec 1 CI).
{
  const grid = "000800000000000009040203010810000000050000030000000068070301080500000000000006000".split("").map(Number), sol = "162859374735614829948273516816937452257468931493125768679341285581792643324586197".split("").map(Number);
  let wrong = null, stuck = false;
  while (grid.some((v) => !v)) {
    const moves = RD.sureMoves(grid, [], "diagonal");
    if (!moves.length) { stuck = true; break; }
    const m = moves[Math.floor(Math.random() * moves.length)];
    if (m.value !== sol[m.cell]) { wrong = m; break; }
    grid[m.cell] = m.value;
  }
  ok(!stuck && !wrong, "a very sparse diagonal board: Rosin still plays it to the end", { stuck, wrong });
}
ok(stalledBefore > 0, "hard boards do stall the simple rules (what stopped Rosin before)");
// A board with many answers: nothing to play.
const thin = Array(81).fill(0); thin[0] = 1; thin[10] = 2;
ok(RD.sureMoves(thin, [], "classic").length === 0, "a board with many answers: Rosin plays nothing");
// A board read off a shared screen with a digit in doubt: no solving from it.
const hard = S.generate(20, "classic", 1500).puzzle;
const doubt = hard.findIndex(Boolean);
ok(RD.sureMoves(hard, [doubt], "").every((m) => m.why !== "solved"), "a digit in doubt: only the simple rules, no solving");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
