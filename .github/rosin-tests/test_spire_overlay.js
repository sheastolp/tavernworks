// Rosin's Slay the Spire overlay for OBS (rosin/rosin-mirror.js &spire=1): a see-through browser source the size of the
// game, where Rosin flies to the spots the Windows app sends (apps/rosin-desktop/main.js obsSpireSend). A stand-in for
// the app's 127.0.0.1:8796/mirror feed sends spots; this checks Rosin shows only while it plays, lands where it's sent,
// and taps. Sheamus, Dec 15: "Rosin does not show on obs".
// Run with the repo root served on 127.0.0.1:8099: node test_spire_overlay.js
const http = require("http");
const { chromium } = require("playwright");
let ok = 0, bad = 0;
const check = (c, name, x = "") => { c ? ok++ : bad++; console.log(`${c ? "PASS" : "FAIL"} ${name} ${c ? "" : JSON.stringify(x)}`); };
const feeds = [];
const send = (o) => feeds.forEach((r) => r.write(`data: ${JSON.stringify({ m: "spire", a: [o] })}\n\n`));
const srv = http.createServer((q, r) => {
  r.setHeader("Access-Control-Allow-Origin", "*");
  if (q.url.startsWith("/mirror")) { r.writeHead(200, { "Content-Type": "text/event-stream" }); r.write("retry: 1000\n\n"); feeds.push(r); return; }
  r.writeHead(204); r.end();
}).listen(8796, "127.0.0.1");
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("http://127.0.0.1:8099/rosin/?view=stream&from=app&bg=clear&spire=1");
    await p.waitForFunction(() => document.body.classList.contains("mirror-spire"), null, { timeout: 15000 });
    for (let i = 0; i < 50 && !feeds.length; i++) await p.waitForTimeout(100);
    await p.waitForTimeout(800);   // its first fade out
    const box = () => p.evaluate(() => { const el = document.getElementById("rosin"), r = el.getBoundingClientRect();
      return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, h: r.height, op: Number(getComputedStyle(el).opacity), tap: el.classList.contains("sp-tap"),
               bg: getComputedStyle(document.body).backgroundColor, subs: document.body.classList.contains("subs") }; });
    let x = await box();
    check(feeds.length > 0, "the overlay listens to the Windows app");
    check(x.op === 0 && !x.subs && /rgba\(0, 0, 0, 0\)|transparent/.test(x.bg), "before Rosin plays: nothing shows, see-through, no subtitles", x);
    send({ on: true, x: 0.88, y: 0.79, ms: 300, tap: false }); await p.waitForTimeout(1200);
    x = await box();
    check(x.op === 1 && Math.abs(x.cx - 0.88 * 1600) < 20 && Math.abs(x.cy - 0.79 * 900) < 60, "End Turn: Rosin shows over the bottom right of the game", x);
    check(x.h > 100 && x.h < 220, "Rosin is small next to the game", x.h);
    send({ on: true, tap: true, ms: 0, x: 0.88, y: 0.79 }); await p.waitForTimeout(60);
    check((await box()).tap, "it taps when it plays something");
    send({ on: false }); await p.waitForTimeout(900);
    check((await box()).op === 0, "after the run: Rosin goes away from the overlay");
    check(!errs.length, "no page errors", errs);
  } catch (e) { bad++; console.log("FAIL", e.stack); }
  await b.close(); srv.close();
  console.log(`${ok} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
