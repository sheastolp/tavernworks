// Rosin and the Bitaxe miner in the gate (local-ai/gate/server.mjs, "Bitaxe"), against a stand-in miner.
// Run: node test_miner_gate.js
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const { startMiner } = require("./fake_bitaxe.js");
const KEY = "testkey1234567890", PORT = 18996, MP = 18997, G = `http://127.0.0.1:${PORT}`;
let pass = 0, bad = 0;
const ok = (c, n, x) => { c ? (pass++, console.log("PASS", n)) : (bad++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 800))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const state = fs.mkdtempSync(path.join(os.tmpdir(), "miner-"));
const env = { ...process.env, GATE_PORT: String(PORT), GATE_HOST: "127.0.0.1", GATE_KEY: KEY, GATE_ORIGINS: "https://tavernworks.dev", STATE_DIRECTORY: state, GATE_POOL_URL: "off", GATE_MINER_PORT: String(MP), GATE_MINER_LOOPBACK: "1" };
let gate = null;
process.on("exit", () => { try { gate?.kill("SIGKILL"); } catch {} });
async function start(extra = {}) {
  if (gate) { gate.kill("SIGKILL"); await wait(300); }
  gate = spawn(process.execPath, [path.join(__dirname, "../../local-ai/gate/server.mjs")], { env: { ...env, ...extra }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(G + "/health")).ok) return; } catch {} await wait(200); }
}
async function api(p, body, key = KEY) {
  const r = await fetch(G + "/api/miner" + p, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(key ? { "x-gate-key": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const act = (b) => api("/do", b);
(async () => {
  const M = await startMiner(MP);
  try {
    await start();
    const h = await (await fetch(G + "/health")).json();
    ok(h.miner === true && h.pageTools.includes("miner"), "the gate says it can reach a miner");
    for (const [p, b] of [["", null], ["/link", { host: "127.0.0.1" }], ["/find", {}], ["/do", { what: "pause" }], ["/unlink", {}]]) ok((await api(p, b, "")).status === 401, `the laptop key is needed: ${p || "/"}`);
    let r = await api("");
    ok(r.status === 200 && r.j.linked === false, "nothing linked at first", r.j);
    ok((await act({ what: "pause" })).status === 409, "no miner, no pause");
    for (const host of ["8.8.8.8", "169.254.169.254", "0.0.0.0", "example.com", "192.168.1.300", "100.100.1.1", "192.168.1.5:22", "user@192.168.1.5", ""]) ok((await api("/link", { host })).status === 400, `address refused: ${host || "(empty)"}`);
    M.notMiner = true;
    ok((await api("/link", { host: "127.0.0.1" })).status === 400, "something that isn't a Bitaxe is refused");
    M.notMiner = false;
    r = await api("/find", {});
    ok(r.j.found?.some((f) => f.host === "127.0.0.1" && f.chip === "BM1370" && f.board === "601"), "Find my Bitaxe finds it", r.j);
    r = await api("/link", { host: "http://127.0.0.1/" });
    ok(r.j.linked && r.j.online && r.j.status.ghs === 1072.4 && r.j.status.jth === 16.4 && r.j.options.stockMhz === 525, "linked, with its numbers", r.j);
    ok(!/secretwallet|HomeWifi|pool\.example|AA:BB/.test(JSON.stringify(r.j)), "no wallet, pool or Wi-Fi in what a page gets");

    M.calls.length = 0;
    ok((await act({ what: "pause" })).j.ok && M.info.miningPaused && (await api("")).j.status.paused, "pause pauses it");
    ok((await act({ what: "resume" })).j.ok && !M.info.miningPaused, "resume resumes it");
    ok((await act({ what: "restart" })).j.ok && M.calls.at(-1).p === "POST /api/system/restart", "restart");
    ok((await act({ what: "identify" })).j.ok && M.calls.at(-1).p === "POST /api/system/identify", "identify");
    ok((await act({ what: "fan", fan: 70 })).j.ok && M.info.autofanspeed === 0 && M.info.manualFanSpeed === 70, "the fan by hand");
    ok((await act({ what: "fan", fan: "auto" })).j.ok && M.info.autofanspeed === 1, "the fan on auto");
    let n = M.calls.length;
    for (const fan of [0, 29, 101, null, "off", true]) ok((await act({ what: "fan", fan })).status === 400, `fan refused: ${fan}`);
    for (const b of [{ mhz: 526 }, { mv: 1151 }, { mhz: 5000, by: "panel" }, { mv: 1400, by: "panel" }, { mhz: 490, mv: 9999 }, {}]) ok((await act({ what: "tune", ...b })).status === 400, `tuning refused: ${JSON.stringify(b)}`);
    for (const b of [{ mhz: 600 }, { mv: 1200 }, { mhz: 490, mv: 1250, by: "rosin" }]) ok((await act({ what: "tune", ...b })).status === 403, `Rosin can't go past stock: ${JSON.stringify(b)}`);
    ok((await act({ what: "wallet" })).status === 400, "anything else is refused");
    ok(M.calls.length === n, "none of those reached the miner", M.calls.slice(n));
    ok((await act({ what: "tune", mhz: 490, mv: 1100 })).j.ok && M.info.frequency === 490 && M.info.coreVoltage === 1100, "Rosin can turn it down");
    ok(JSON.stringify(M.calls.at(-1).body) === '{"frequency":490,"coreVoltage":1100}', "and only those two settings are sent", M.calls.at(-1));
    ok((await act({ what: "tune", mhz: 600, by: "panel" })).j.ok && M.info.frequency === 600, "past stock works by hand");
    M.info.overheat_mode = 1;
    ok((await act({ what: "tune", mhz: 400 })).status === 409, "no tuning after it shut down from heat");
    M.info.overheat_mode = 0; M.old = true;
    r = await act({ what: "pause" }); ok(r.status === 409 && /firmware is too old/.test(r.j.error), "old firmware is said plainly", r.j);
    M.old = false; M.notMiner = true; n = M.calls.length;
    ok((await act({ what: "restart" })).status === 502 && M.calls.length === n, "if the address is something else now, nothing is sent to it");
    M.notMiner = false;

    M.pass = "hunter22";
    r = await act({ what: "pause" }); ok(r.status === 409 && /password/.test(r.j.error), "a miner with a password says so", r.j);
    r = await api("/link", { host: "127.0.0.1", pass: "hunter22" });
    ok(r.j.hasPass && !JSON.stringify(r.j).includes("hunter22"), "the password is kept, never handed back", r.j);
    ok((await act({ what: "pause" })).j.ok, "and it works");
    await start();
    ok((await api("")).j.online && (await act({ what: "resume" })).j.ok, "still linked after the gate restarts");
    M.close(); await wait(100);
    r = await api(""); ok(r.status === 200 && r.j.linked && !r.j.online && /isn't answering/.test(r.j.error), "an unplugged miner is said plainly", r.j);
    ok((await api("/unlink", {})).j.linked === false && !fs.readFileSync(path.join(state, "links.json"), "utf8").includes("hunter22"), "forgotten, password too");
    await start({ GATE_MINER_LOOPBACK: "" });
    ok((await api("/link", { host: "127.0.0.1" })).status === 400, "the laptop itself is never a miner address");
  } catch (e) { bad++; console.log("FAIL", e.stack); }
  console.log(`${pass} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
