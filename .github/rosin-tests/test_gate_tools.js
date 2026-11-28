// The gate passes Rosin's Spotify tools on to the model (Ollama and the AI Pool's llama-server), still drops tools
// it doesn't know, says so in /health, and turns a pool's tool call back into one the page can run.
// Run: node test_gate_tools.js   (it starts its own gate on 127.0.0.1:18930; nothing leaves this machine)
const { spawn } = require("child_process");
const { mkdtempSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");
const http = require("http");

const GATE = join(__dirname, "../../local-ai/gate/server.mjs");
let fails = 0, n = 0;
const ok = (c, msg, x = "") => { n++; if (c) console.log("PASS " + msg); else { fails++; console.log("FAIL " + msg + (x ? " " + x : "")); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const got = { ollama: [], pool: [] };
const readBody = (req) => new Promise((done) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => done(b)); });

// A stand-in Ollama.
http.createServer(async (req, res) => {
  if (req.url === "/api/version") return res.end(JSON.stringify({ version: "0.0.0" }));
  if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "qwen3.5:test", details: {} }] }));
  if (req.url === "/api/chat") {
    got.ollama.push(JSON.parse(await readBody(req)));
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.write(JSON.stringify({ message: { role: "assistant", content: "", tool_calls: [{ function: { name: "spotify_control", arguments: { action: "next" } } }] }, done: false }) + "\n");
    return res.end(JSON.stringify({ message: { role: "assistant", content: "" }, done: true }) + "\n");
  }
  res.writeHead(404); res.end("{}");
}).listen(18939, "127.0.0.1");
// A stand-in llama-server (the AI Pool).
http.createServer(async (req, res) => {
  if (req.url === "/health") return res.end("{}");
  if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "Qwen3.5-35B-A3B.IQ4_XS.gguf" }] }));
  if (req.url === "/props") return res.end("{}");
  if (req.url === "/v1/chat/completions") {
    got.pool.push(JSON.parse(await readBody(req)));
    res.writeHead(200, { "content-type": "text/event-stream" });
    const d = (x) => res.write("data: " + JSON.stringify({ choices: [{ delta: x }] }) + "\n\n");
    d({ tool_calls: [{ index: 0, function: { name: "spotify_play", arguments: "{\"query\":\"Blinding" } }] });
    d({ tool_calls: [{ index: 0, function: { arguments: " Lights\",\"kind\":\"track\"}" } }] });
    return res.end("data: [DONE]\n\n");
  }
  res.writeHead(404); res.end("{}");
}).listen(18938, "127.0.0.1");

(async () => {
  const state = mkdtempSync(join(tmpdir(), "gate-"));
  const gate = spawn(process.execPath, [GATE], { env: { ...process.env, GATE_PORT: "18930", GATE_KEY: "testkey", STATE_DIRECTORY: state,
    GATE_POOL_URL: "http://127.0.0.1:18938", OLLAMA_URL: "http://127.0.0.1:18939" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; gate.stdout.on("data", (c) => (log += c)); gate.stderr.on("data", (c) => (log += c));
  const G = "http://127.0.0.1:18930";
  const chat = (model, tools) => fetch(G + "/api/chat", { method: "POST", headers: { "x-gate-key": "testkey", "content-type": "application/json" },
    body: JSON.stringify({ model, stream: true, messages: [{ role: "user", content: "next song" }], tools }) }).then(async (r) => ({ status: r.status, lines: (await r.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) }));
  const fn = (name) => ({ type: "function", function: { name, description: name + " tool", parameters: { type: "object", properties: { action: { type: "string" } } } } });
  const TOOLS = [fn("web_search"), fn("spotify_play"), fn("spotify_queue"), fn("spotify_control"), fn("spotify_search"), fn("spotify_status"), fn("spotify_my_call"), fn("spotify_device"), fn("run_shell"), fn("gmail_search")];
  try {
    for (let i = 0; i < 40; i++) { if (await fetch(G + "/health").then((r) => r.ok, () => false)) break; await sleep(250); }
    const h = await fetch(G + "/health").then((r) => r.json());
    ok(Array.isArray(h.pageTools) && h.pageTools.includes("spotify"), "/health says the Spotify tools reach the model", JSON.stringify(h.pageTools));

    let r = await chat("qwen3.5:test", TOOLS);
    const names = (got.ollama[0]?.tools || []).map((t) => t.function.name);
    ok(r.status === 200, "Ollama: the chat goes through", String(r.status));
    ok(["spotify_play", "spotify_queue", "spotify_control", "spotify_search", "spotify_status", "spotify_my_call", "spotify_device"].every((x) => names.includes(x)), "Ollama: every Spotify tool is passed on", names.join());
    ok(names.includes("web_search") && !names.includes("run_shell"), "Ollama: the web tool too, and a tool the gate doesn't know is still dropped", names.join());
    ok(!names.includes("gmail_search"), "Ollama: Google tools still only once Google is set up", names.join());
    ok(r.lines.some((l) => l.message?.tool_calls?.[0]?.function?.name === "spotify_control"), "Ollama: the model's Spotify call comes back to the page");

    r = await chat("pool", TOOLS);
    const pnames = (got.pool[0]?.tools || []).map((t) => t.function.name);
    ok(r.status === 200 && pnames.includes("spotify_play") && pnames.includes("spotify_control") && !pnames.includes("run_shell"), "AI Pool: the Spotify tools are passed on, unknown ones dropped", pnames.join());
    const call = r.lines.find((l) => l.message?.tool_calls)?.message.tool_calls[0];
    ok(call?.function?.name === "spotify_play" && call.function.arguments?.query === "Blinding Lights", "AI Pool: its streamed tool call comes back whole, as one the page runs", JSON.stringify(call));

    r = await chat("qwen3.5:test", [fn("run_shell")]);
    const old = (got.ollama[1]?.tools || []).map((t) => t.function.name);
    ok(old.join() === "web_search,fetch_page", "a page asking only for unknown tools gets the web tools, as before", old.join());
  } finally {
    gate.kill();
    if (fails) console.log(log.slice(-3000));
    console.log(`${n - fails} passed, ${fails} failed`);
    process.exit(fails ? 1 : 0);
  }
})();
