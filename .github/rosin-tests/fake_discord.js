// A stand-in Discord for the tests: the REST API Rosin's gate calls, and a gateway (a tiny WebSocket server, so the
// tests need nothing but Node), plus a stand-in AI Pool and a stand-in Grand Orrery. Nothing leaves this machine.
const http = require("http");
const https = require("https");
const dgram = require("dgram");
const path = require("path");
const crypto = require("crypto");

// A made-up bot token in the right shape, put together here so secret scanners don't take it for a real one.
const TOKEN = ["MTIzNDU2Nzg5MDEyMzQ1Njc4", "GabcDE", "abcdefghijklmnopqrstuvwxyz0123"].join(".");
const BOT = { id: "900000000000000001", username: "Rosin", bot: true };
const OWNER = { id: "100000000000000001", username: "sheastolp", global_name: "Stoned Sheamus" };
const GUILD = { id: "500000000000000001", name: "Tavern", channels: [
  { id: "600000000000000001", name: "general", type: 0, position: 0 },
  { id: "600000000000000002", name: "rosins-corner", type: 0, position: 1 },
  { id: "600000000000000003", name: "Voice", type: 2, position: 2 }], members: [], voice_states: [] };
const ANN = { id: "100000000000000002", username: "ann", global_name: "Ann" };
const USERS = { [OWNER.id]: OWNER, [ANN.id]: ANN };

// ---- a WebSocket server, just enough for JSON text frames and close codes ----
function wsServer(port, onConnect, tls) {
  const srv = tls ? https.createServer(tls, (q, s) => { s.writeHead(426); s.end(); }) : http.createServer((q, s) => { s.writeHead(426); s.end(); });
  srv.on("upgrade", (req, sock) => {
    const accept = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
    const ws = { handlers: [], open: true };
    const frame = (op, payload) => {
      const len = payload.length;
      const head = len < 126 ? Buffer.from([0x80 | op, len]) : len < 65536 ? Buffer.from([0x80 | op, 126, len >> 8, len & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(len), 2); return b; })();
      if (ws.open) sock.write(Buffer.concat([head, payload]));
    };
    ws.send = (obj) => frame(1, Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj)));
    ws.close = (code = 1000) => { const b = Buffer.alloc(2); b.writeUInt16BE(code); frame(8, b); ws.open = false; setTimeout(() => sock.destroy(), 50); };
    ws.onMessage = (fn) => ws.handlers.push(fn);
    let buf = Buffer.alloc(0);
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const op = buf[0] & 15, masked = buf[1] & 128; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let data = buf.subarray(off + (masked ? 4 : 0), need);
        if (masked) { const m = buf.subarray(off, off + 4); data = Buffer.from(data.map((x, i) => x ^ m[i % 4])); }
        buf = buf.subarray(need);
        if (op === 8) { ws.open = false; sock.end(); return; }
        if (op === 9) { frame(10, data); continue; }
        if (op === 1) for (const fn of ws.handlers) fn(JSON.parse(data.toString()));
        if (op === 2) ws.binary = (ws.binary || 0) + 1;
      }
    });
    sock.on("error", () => {}); sock.on("close", () => { ws.open = false; });
    onConnect(ws);
  });
  return srv.listen(port, "127.0.0.1");
}

// A WAV of a tone, standing in for Rosin's voice from the laptop's voice server.
function toneWav(ms = 1200, rate = 24000) {
  const n = Math.floor(rate * ms / 1000), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 220 / rate) * 12000), 44 + i * 2);
  return b;
}
const opusLib = () => require(path.join(__dirname, "../../local-ai/gate/discord-voice/node_modules/opusscript"));

function start({ restPort, gwPort, poolPort, orreryPort, voicePort, udpPort, tls, heard = () => "Hey Rosin, how's it going?", answer = () => "[laugh] Not much, just floating. You?" }) {
  const D = { posted: [], typing: [], idents: [], asked: [], sock: null, seq: 0, mid: 1000, closeNext: null, resumes: 0, answer, heard,
    op4: [], wavs: [], spoke: [], voice: { idents: [], select: null, key: null, client: null, frames: 0, loud: 0, ws: null, sessions: 0 } };
  D.servers = [
    http.createServer((req, res) => {
      let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
        const out = (s, j) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
        if (req.headers.authorization !== "Bot " + TOKEN) return out(401, { message: "401: Unauthorized", code: 0 });
        const p = req.url.replace(/^\/api\/v10/, ""); let m;
        if (p === "/gateway/bot") return out(200, { url: `ws://127.0.0.1:${gwPort}` });
        if (p === "/users/@me") return out(200, BOT);
        if (p === "/oauth2/applications/@me") return out(200, { id: BOT.id, name: "Rosin", owner: OWNER });
        if ((m = /^\/guilds\/\d+\/members\/(\d+)$/.exec(p))) return USERS[m[1]] ? out(200, { user: USERS[m[1]], nick: null }) : out(404, { message: "Unknown Member", code: 10007 });
        if ((m = /^\/channels\/(\d+)\/typing$/.exec(p))) { D.typing.push(m[1]); res.writeHead(204); return res.end(); }
        if ((m = /^\/channels\/(\d+)\/messages$/.exec(p))) { const j = JSON.parse(body); D.posted.push({ channel: m[1], ...j }); return out(200, { id: String(Date.now()), ...j }); }
        out(404, { message: "nope" });
      });
    }).listen(restPort, "127.0.0.1"),
    wsServer(gwPort, (ws) => {
      D.sock = ws;
      ws.send({ op: 10, d: { heartbeat_interval: 30000 } });
      ws.onMessage((p) => {
        if (p.op === 1) ws.send({ op: 11 });
        if (p.op === 2) {
          D.idents.push(p.d);
          if (D.closeNext) { const c = D.closeNext; D.closeNext = null; return ws.close(c); }
          ws.send({ op: 0, t: "READY", s: ++D.seq, d: { session_id: "sess1", resume_gateway_url: `ws://127.0.0.1:${gwPort}`, user: BOT, guilds: [{ id: GUILD.id, unavailable: true }] } });
          // Like Discord, who's in voice right now comes with the server.
          ws.send({ op: 0, t: "GUILD_CREATE", s: ++D.seq, d: { ...GUILD, voice_states: [...D.inVoice].map(([user_id, channel_id]) => ({ user_id, channel_id, session_id: "s-" + user_id })) } });
        }
        if (p.op === 6) { D.resumes++; ws.send({ op: 0, t: "RESUMED", s: ++D.seq, d: {} }); }
        if (p.op === 4) {   // Rosin asks to join or leave a voice channel
          D.op4.push(p.d);
          const st = { guild_id: p.d.guild_id, channel_id: p.d.channel_id, user_id: BOT.id, session_id: "vsess1", self_mute: !!p.d.self_mute, self_deaf: !!p.d.self_deaf, member: { user: BOT } };
          ws.send({ op: 0, t: "VOICE_STATE_UPDATE", s: ++D.seq, d: st });
          if (p.d.channel_id) ws.send({ op: 0, t: "VOICE_SERVER_UPDATE", s: ++D.seq, d: { token: "vtoken1", guild_id: p.d.guild_id, endpoint: "127.0.0.1:" + voicePort } });
        }
      });
    }),
    http.createServer((req, res) => {
      let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
        const json = (j) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
        if (req.url === "/health") return json({});
        if (req.url === "/v1/models") return json({ data: [{ id: "Qwen3.5-35B-A3B.IQ4_XS.gguf" }] });
        if (req.url === "/props") return json({ modalities: { vision: false } });
        if (req.url === "/v1/audio/transcriptions") {
          D.wavs.push(body.length);
          res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ text: D.heard(body) }));
        }
        if (req.url === "/v1/audio/speech") {
          const b = JSON.parse(body); D.spoke.push(b);
          const w = toneWav(); res.writeHead(200, { "content-type": "audio/wav", "content-length": w.length }); return res.end(w);
        }
        if (req.url === "/v1/chat/completions") {
          const b = JSON.parse(body); D.asked.push(b);
          res.writeHead(200, { "content-type": "text/event-stream" });
          for (const part of String(D.answer(b)).match(/.{1,12}/gs)) res.write("data: " + JSON.stringify({ choices: [{ delta: { content: part } }] }) + "\n\n");
          res.write("data: [DONE]\n\n"); return res.end();
        }
        res.writeHead(404); res.end();
      });
    }).listen(poolPort, "127.0.0.1"),
    http.createServer((req, res) => {
      if (req.url !== "/db/main/entities.public.json") { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ entities: [
        { id: "rosin", type: "person", status: "decided", name: "Rosin", role: "The Wellhouse's hearth-orb", place: "the-wellhouse", notes: ["universe-rosin-the-wellhouses-hearth-orb"] },
        { id: "the-wellhouse", type: "place", name: "the Wellhouse" },
        { id: "universe-rosin-the-wellhouses-hearth-orb", type: "note", doc: "universe", status: "decided", name: "Rosin, the Wellhouse's hearth-orb",
          fields: { its_look: "A floating orb of vines.", its_manner: "Laid-back and cheeky, terrible plant puns.", the_smoke: "It sees another tavern in its smoke." } },
      ] }));
    }).listen(orreryPort, "127.0.0.1"),
  ];
  // ---- a stand-in Discord voice server: the voice gateway (wss, v8) and the UDP audio socket ----
  if (voicePort) {
    const V = D.voice, BOT_SSRC = 1111;
    const udp = dgram.createSocket("udp4");
    const nonce = (b) => { const n = Buffer.alloc(12); b.copy(n, 0, b.length - 4); return n; };
    udp.on("message", (msg, rinfo) => {
      if (msg.length === 74 && msg.readUInt16BE(0) === 1) {   // IP discovery
        const r = Buffer.alloc(74); r.writeUInt16BE(2, 0); r.writeUInt16BE(70, 2); r.writeUInt32BE(msg.readUInt32BE(4), 4);
        r.write(rinfo.address, 8); r.writeUInt16BE(rinfo.port, 72); V.client = rinfo; return udp.send(r, rinfo.port, rinfo.address);
      }
      if (msg.length < 12 + 16 + 4 || !V.key || (msg[1] & 127) !== 120) return;   // keep-alives and the like
      try {   // Rosin speaking: decrypt and decode, so the test knows it really said something
        const head = msg.subarray(0, 12), d = crypto.createDecipheriv("aes-256-gcm", V.key, nonce(msg));
        d.setAAD(head); d.setAuthTag(msg.subarray(msg.length - 20, msg.length - 4));
        const opus = Buffer.concat([d.update(msg.subarray(12, msg.length - 20)), d.final()]);
        if (opus.length <= 3) return;   // silence frames
        V.dec ||= new (opusLib())(48000, 2, opusLib().Application.AUDIO);
        const pcm = Buffer.from(V.dec.decode(opus));
        let s = 0; for (let i = 0; i < pcm.length; i += 2) s += Math.abs(pcm.readInt16LE(i));
        V.frames++; if (s / (pcm.length / 2) > 500) V.loud++;
      } catch (e) { V.bad = (V.bad || 0) + 1; }
    });
    udp.bind(udpPort, "127.0.0.1");
    D.servers.push({ close: () => udp.close() });
    D.servers.push(wsServer(voicePort, (ws) => {
      V.ws = ws; V.sessions++;
      ws.send({ op: 8, d: { heartbeat_interval: 13750 } });
      ws.onMessage((p) => {
        if (p.op === 3) ws.send({ op: 6, d: { t: p.d?.t ?? p.d } });
        if (p.op === 0) { V.idents.push(p.d); ws.send({ op: 2, d: { ssrc: BOT_SSRC, ip: "127.0.0.1", port: udpPort, modes: ["aead_aes256_gcm_rtpsize", "aead_xchacha20_poly1305_rtpsize"] } }); }
        if (p.op === 1) { V.select = p.d; V.key = crypto.randomBytes(32); ws.send({ op: 4, d: { mode: p.d.data.mode, secret_key: [...V.key], dave_protocol_version: 0 } }); }
      });
    }, tls));
    // Someone talks in the voice channel: ms of a voice-like tone, as Opus over encrypted RTP, 20 ms at a time.
    D.talk = (user, ms = 1500, ssrc = 2222) => new Promise((done) => {
      V.ws.send({ op: 5, d: { user_id: user.id, ssrc, speaking: 1 } });
      const Opus = opusLib(), enc = new Opus(48000, 2, Opus.Application.VOIP);
      let seq = 1, ts = 0, n = 0, count = 0;
      const frames = Math.ceil(ms / 20);
      const t = setInterval(() => {
        if (count++ >= frames) { clearInterval(t); enc.delete(); return setTimeout(done, 1500); }
        const pcm = Buffer.alloc(960 * 4);
        for (let i = 0; i < 960; i++) { const v = Math.round(Math.sin((ts + i) * 2 * Math.PI * 180 / 48000) * 9000 * (0.6 + 0.4 * Math.sin((ts + i) / 3000))); pcm.writeInt16LE(v, i * 4); pcm.writeInt16LE(v, i * 4 + 2); }
        const opus = Buffer.from(enc.encode(pcm, 960));
        const head = Buffer.alloc(12); head[0] = 0x80; head[1] = 120; head.writeUInt16BE(seq++ & 0xffff, 2); head.writeUInt32BE(ts >>> 0, 4); head.writeUInt32BE(ssrc, 8);
        ts += 960; n++;
        const nb = Buffer.alloc(12); nb.writeUInt32BE(n, 0);
        const c = crypto.createCipheriv("aes-256-gcm", V.key, nb); c.setAAD(head);
        const pkt = Buffer.concat([head, c.update(opus), c.final(), c.getAuthTag(), nb.subarray(0, 4)]);
        udp.send(pkt, V.client.port, V.client.address);
      }, 20);
    });
  }
  // Someone joins or leaves a voice channel (channel null).
  D.inVoice = new Map();
  D.voiceState = (user, channel) => (channel ? D.inVoice.set(user.id, channel) : D.inVoice.delete(user.id), D.sock.send({ op: 0, t: "VOICE_STATE_UPDATE", s: ++D.seq, d: { guild_id: GUILD.id, channel_id: channel, user_id: user.id, session_id: "s-" + user.id, member: { user, nick: null } } }));
  // Someone says something in Discord.
  D.say = (author, content, { channel = GUILD.channels[0].id, guild = true, mentions = [], ref = null } = {}) => {
    const d = { id: String(++D.mid), channel_id: channel, author, content, mentions, type: ref ? 19 : 0, attachments: [],
      ...(guild ? { guild_id: GUILD.id, member: {} } : {}), ...(ref ? { referenced_message: ref } : {}) };
    D.sock.send({ op: 0, t: "MESSAGE_CREATE", s: ++D.seq, d });
    return d;
  };
  D.stop = () => { for (const s of D.servers) { try { s.close(); } catch {} } };
  return D;
}

module.exports = { start, TOKEN, BOT, OWNER, ANN, GUILD };
