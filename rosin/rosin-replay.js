// rosin-replay.js - off stream clips from the windows app's recording
// load after rosin-clips.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin,
    RD = window.RosinDesk;
  const RP = RD && RD.replay;
  if (!H || !R || R.OBS || !RP || typeof RP.state !== "function") return;
  const SEC = 1000;
  let offset = 0; // the laptop's clock minus this PC's
  const doing = new Set(); // clips being sent
  let last = null;

  async function gate(kind, body, opts = {}) {
    const r = await fetch(
      H.GATE + "/api/clips/" + kind + (opts.q || ""),
      H.gopts({
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": opts.type || "application/json" },
        body: opts.raw || JSON.stringify(body),
        signal: H.timeout(opts.ms || 20 * SEC),
      }),
    );
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.error || "The laptop answered " + r.status);
      e.status = r.status;
      throw e;
    }
    return j;
  }

  async function send(w) {
    if (doing.has(w.id)) return;
    doing.add(w.id);
    try {
      const parts = (await RP.parts(w.start - offset, w.end - offset)) || [];
      if (!parts.length) {
        const s = last || {};
        await gate("missing", {
          id: w.id,
          why: s.recording
            ? "Your PC had only just started recording, so that moment isn't in it."
            : "Your PC wasn't recording then, so there's nothing to cut.",
        });
        return;
      }
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const data = await RP.part(p.name);
        if (!data) {
          await gate("missing", { id: w.id, why: "That part of the recording was already gone from your PC." });
          return;
        }
        const q = `?id=${encodeURIComponent(w.id)}&i=${i}&n=${parts.length}&start=${Math.round(p.start + offset)}&end=${Math.round(p.end + offset)}`;
        await gate("part", null, { q, raw: new Blob([data], { type: p.type }), type: p.type, ms: 120 * SEC });
      }
    } catch (e) {
      if (e.status !== 409 && e.status !== 404) console.warn("Rosin replay:", e.message); // 409/404: already done, or gone
    } finally {
      doing.delete(w.id);
    }
  }

  async function tick() {
    try {
      const s = await RP.state();
      if (!s || !s.can) return;
      last = s;
      const sent = Date.now();
      const j = await gate(
        "recorder",
        {
          id: s.id,
          label: s.label,
          now: sent,
          state: {
            recording: !!s.recording,
            game: s.game || "",
            sound: !!s.sound,
            secs: s.secs || 0,
            err: s.err || "",
          },
        },
        { ms: 15 * SEC },
      );
      const back = Date.now();
      if (j.now) offset = j.now - (sent + back) / 2;
      await RP.want(!!j.record && s.on !== false);
      for (const w of j.want || []) send(w);
    } catch {} // laptop out of reach
  }
  // each check-in has its own timer, so the PC keeps up while the app is hidden behind a game
  if (window.KeepAwake && window.KeepAwake.ticker) window.KeepAwake.ticker(10 * SEC, tick);
  else setInterval(tick, 10 * SEC);
  setTimeout(tick, 1500);
  B.replay = { tick, offset: () => offset };
})();
