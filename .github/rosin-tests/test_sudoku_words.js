// Rosin calls the stream sudoku a numbers puzzle, never a jigsaw (Sheamus, Nov 30): the prompts say so, and a "jigsaw"
// that still slips into a reply about the sudoku, or while it is on stream, is shown and spoken as "sudoku". Run: node test_sudoku_words.js
const fs = require("fs");
const site = fs.readFileSync(`${__dirname}/../../rosin/rosin-web.js`, "utf8");
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error("cut " + a); return s.slice(i, j); };
global.window = { RosinBrain: {} };
let T = {};
(function () { eval(cut(site, "  const LENS = {", "  function deviceNote()") + cut(site, "  const TAG_RE", "  const say = {") + "; T = { tidy, forSpeech };"); })();
let bad = 0, n = 0;
const eq = (got, want, why) => { n++; if (got !== want) { bad++; console.log("FAIL", why, JSON.stringify(got), "wanted", JSON.stringify(want)); } };
// Off stream, no sudoku named: left alone (a jigsaw tool, the Saw films).
eq(T.tidy("[happy] Grab a jigsaw for that plank."), "[happy] Grab a jigsaw for that plank.", "everyday jigsaw kept");
// Reply names the sudoku.
eq(T.tidy("[laugh] This sudoku is one tough jigsaw puzzle, chat."), "[laugh] This sudoku is one tough sudoku puzzle, chat.", "jigsaw in a sudoku reply");
eq(T.forSpeech(T.tidy("[happy] Jigsaw time! The sudoku awaits.")), "Sudoku time! The sudoku awaits.", "spoken too");
// On stream: the sudoku scene is live, so it's fixed with no sudoku named.
window.RosinBrain.watch = { state: () => ({ sudokuScene: true }) };
eq(T.tidy("[happy] Nice work on the jigsaw, chat. Jigsaws are hard. JIGSAW!"), "[happy] Nice work on the sudoku, chat. Sudokus are hard. SUDOKU!", "live sudoku scene");
window.RosinBrain.watch = { state: () => ({ sudokuScene: false }) };
window.RosinBrain.stage = { state: () => ({ pages: { sudoku: { live: true } } }) };
eq(T.tidy("[happy] Who's finishing this jigsaw?"), "[happy] Who's finishing this sudoku?", "sudoku open in OBS");
// Streaming: words already spoken stay lined up (same length).
const raw = "[happy] That jigsaw is nearly done, the sudoku I mean.";
window.RosinBrain = {};
eq(T.tidy(raw).length, T.tidy(raw.replace("jigsaw", "abcdef")).length, "same length");
// Laptop side (Discord replies).
const gate = fs.readFileSync(`${__dirname}/../../local-ai/gate/server.mjs`, "utf8");
const G = new Function("DC_SAY_MAX", cut(gate, "const EMOJI_RE", "async function speak(req") + ";" + cut(gate, "function dcClean(raw)", "async function dcPics") + "; return { dcClean };")(1800);
eq(G.dcClean("[happy] That sudoku is a cracking jigsaw.").text, "That sudoku is a cracking sudoku.", "Discord fix");
eq(G.dcClean("[happy] Buy a jigsaw at the hardware store.").text, "Buy a jigsaw at the hardware store.", "Discord everyday kept");
// The prompts say it.
eq(/numbers puzzle, never a jigsaw/.test(site), true, "app prompt line");
eq((gate.match(/never a jigsaw/g) || []).length >= 2, true, "Discord and YouTube prompt lines");
console.log(bad ? bad + " of " + n + " failed" : "all " + n + " pass");
process.exit(bad ? 1 : 0);
