#!/usr/bin/env node
// Rosin's Slay the Spire bridge (for any PC with Node 18 or newer; on Windows without Node, use rosin-spire.ps1).
// CommunicationMod (a Slay the Spire mod on the Steam Workshop) starts this and talks to it over stdin and stdout: it
// writes the game's state as one line of JSON each time the game is ready, and reads back one command a line. This
// passes each state to the laptop's gate (with the spire pass, not the laptop key) and writes back the command the gate
// answers. It opens, reads and changes nothing else. The gate decides; this only carries the messages.
//
// In CommunicationMod's config.properties (it shows the folder in the game's Mods menu):
//   command=node C:/Rosin/rosin-spire.mjs --gate https://<the gate> --pass <spire pass>
// ⋯ → Stream → Rosin's Slay the Spire → "Copy the bridge line" gives this line ready to paste.
// The gate and pass can also come from ROSIN_GATE and ROSIN_SPIRE_PASS.
import { createInterface } from "node:readline";

const arg = (name) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : ""; };
const GATE = String(arg("gate") || process.env.ROSIN_GATE || "").replace(/\/+$/, "");
const PASS = String(arg("pass") || process.env.ROSIN_SPIRE_PASS || "");
const say = (t) => process.stderr.write(`[rosin-spire] ${t}\n`);   // CommunicationMod keeps stderr in its log
if (!/^https?:\/\/[^\s/]+/.test(GATE) || !PASS) { say("needs --gate <url> and --pass <spire pass>"); process.exit(2); }

process.stdout.write("ready\n");
let latest = null, gen = 0, busy = false, timer = null, quiet = 0;
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  line = line.trim();
  if (!line) return;
  try { JSON.parse(line); } catch { say("not JSON from the game: " + line.slice(0, 80)); return; }
  latest = line; gen++;
  kick(0);
});
rl.on("close", () => process.exit(0));
function kick(ms) { clearTimeout(timer); timer = setTimeout(send, ms); }
async function send() {
  if (busy || latest == null) return;
  busy = true;
  const line = latest, g = gen;
  let r;
  try {
    const res = await fetch(GATE + "/api/spire/step", { method: "POST", headers: { "Content-Type": "application/json", "X-Spire-Pass": PASS },
      body: '{"msg":' + line + "}", signal: AbortSignal.timeout(90000) });
    r = await res.json().catch(() => ({}));
    if (!res.ok) r = { again: res.status === 401 ? 30000 : 5000, error: r.error || "the gate said " + res.status };
  } catch (e) { r = { again: 5000, error: "can't reach the gate: " + e.message }; }
  busy = false;
  if (r.error) { if (quiet++ % 12 === 0) say(r.error); } else quiet = 0;
  if (g !== gen) return kick(0);                       // a newer state came in meanwhile: that one counts
  const cmd = typeof r.cmd === "string" ? r.cmd.trim() : "";
  if (cmd && /^[a-z]+( [A-Za-z0-9_-]+){0,3}$/.test(cmd)) { latest = null; process.stdout.write(cmd + "\n"); return; }
  if (r.again) kick(Math.max(500, Math.min(60000, Number(r.again) || 3000)));
}
