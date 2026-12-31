// A stand-in Bitaxe Gamma 601: the parts of AxeOS's web API (ESP-Miner, main/http_server/openapi.yaml) Rosin uses.
const http = require("http");
function startMiner(port, host = "127.0.0.1") {
  const M = { calls: [], pass: "", notMiner: false, old: false, info: {
    ASICModel: "BM1370", boardVersion: "601", version: "v2.14.2", hostname: "bitaxe", hashRate: 1072.4, hashRate_1h: 1068.2, expectedHashrate: 1071, power: 17.6, temp: 58.5, vrTemp: 61,
    fanspeed: 46, fanrpm: 4100, autofanspeed: 1, manualFanSpeed: 100, frequency: 525, coreVoltage: 1150, sharesAccepted: 812, sharesRejected: 2, bestDiff: 1234567890, bestSessionDiff: 5000000,
    miningPaused: false, overheat_mode: 0, uptimeSeconds: 93784, blockFound: 0, ssid: "HomeWifiName", stratumUser: "bc1qsecretwallet.worker", stratumURL: "pool.example", macAddr: "AA:BB:CC:DD:EE:FF" } };
  const server = http.createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    const out = (s, j) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
    const p = `${req.method} ${req.url}`;
    if (req.method !== "GET") M.calls.push({ p, body: body ? JSON.parse(body) : null });
    if (M.notMiner) return out(200, { hello: "printer" });
    if (M.pass && req.method !== "GET" && Buffer.from((req.headers.authorization || "").replace("Basic ", ""), "base64").toString().split(":")[1] !== M.pass) return out(401, {});
    if (p === "GET /api/system/info") return out(200, M.info);
    if (p === "GET /api/system/asic") return out(200, { ASICModel: "BM1370", deviceModel: "Gamma", asicCount: 1, defaultFrequency: 525, frequencyOptions: [400, 490, 525, 550, 600, 625, 690], defaultVoltage: 1150, voltageOptions: [1000, 1060, 1100, 1150, 1200, 1250] });
    if (M.old && /pause|resume/.test(p)) return out(404, {});
    if (p === "POST /api/system/pause" || p === "POST /api/system/resume") { M.info.miningPaused = /pause/.test(p); return out(200, { message: "ok" }); }
    if (p === "POST /api/system/restart" || p === "POST /api/system/identify") return out(200, { message: "ok" });
    if (p === "PATCH /api/system") { const b = JSON.parse(body); Object.assign(M.info, b); if ("manualFanSpeed" in b) M.info.fanspeed = b.manualFanSpeed; return out(200, { status: "ok" }); }
    return out(404, {});
  });
  return new Promise((r) => server.listen(port, host, () => { M.close = () => { server.closeAllConnections(); server.close(); }; r(M); }));
}
module.exports = { startMiner };
