// On Windows (the rosin-apps "windows" job): the PowerShell that the Rosin Windows app keeps running to see which game
// is open (apps/rosin-desktop/games.js PS_SCRIPT, started the same way main.js starts it) writes a line games.js reads,
// with Notepad (a program with a window) in its list. Elsewhere it says so and passes. Run: node test_games_ps.js
const { spawn } = require("child_process");
const G = require("../../apps/rosin-desktop/games.js");
if (process.platform !== "win32") { console.log("SKIP not Windows"); process.exit(0); }
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, String(x).slice(0, 800))); };
const pad = spawn("notepad.exe", [], { detached: false, stdio: "ignore" });
const enc = Buffer.from(G.PS_SCRIPT, "utf16le").toString("base64");
setTimeout(() => {
  const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", enc], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "", lines = 0;
  ps.stderr.on("data", (d) => { err += d; });
  ps.stdout.on("data", (d) => {
    out += d;
    for (const line of out.split(/\r?\n/).slice(0, -1)) {
      const r = G.parseLine(line);
      if (!r) continue;
      lines++;
      if (lines === 1) {
        ok(Array.isArray(r.list), "PowerShell writes a line games.js reads", line);
        ok(r.list.some((x) => /notepad\.exe$/i.test(String(x.p || ""))), "with Notepad's path in it", line);
        ok(r.list.every((x) => typeof x.p === "string" && typeof x.i === "number"), "each with its path and id", line);
        ok(G.pickGame(r.list, r.fg) === null, "Notepad isn't a game");
      } else { ok(true, "and another line 8 seconds later"); finish(); }
    }
    out = out.split(/\r?\n/).pop();
  });
  const finish = () => { try { ps.kill(); } catch {} try { pad.kill(); } catch {} console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail || !lines ? 1 : 0); };
  setTimeout(() => { if (!lines) console.log("FAIL no line from PowerShell", err.slice(0, 1500)); finish(); }, 40000);
}, 3000);
