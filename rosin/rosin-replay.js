/* rosin-replay.js: off-stream clips from the Rosin Windows app's own recording (load after rosin-clips.js).
 *
 * Live, auto clips come from Twitch's saved stream. Off stream there's nothing on Twitch to cut, so the Windows app
 * (apps/rosin-desktop/replay.js) keeps a short rolling recording of the screen and the PC's sound while a game runs.
 * This page is the go-between, only in the Windows app:
 *   - every 10 seconds it tells the laptop how the PC's recording is doing, and the laptop answers whether to record
 *     (not while he's live, and not with "Record my games when I'm not live" off in ⋯ → Video → Clips → Settings)
 *   - when a moment is clipped off stream (a kill, a death, Ctrl+Alt+K, "Rosin, clip that"), the laptop waits for the
 *     rest of the moment and then asks for it here: this page sends just those few pieces of the recording, and the
 *     laptop joins and cuts them like any clip, into ⋯ → Video → Clips
 *   - if the PC wasn't recording then, it says so and the clip shows why
 * Nothing else of the recording ever leaves the PC. Times go by the laptop's clock (the PC's may differ).
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin, RD = window.RosinDesk;
  const RP = RD && RD.replay;
  if (!H || !R || R.OBS || !RP || typeof RP.state !== "function") return;
  const SEC = 1000;
  let offset = 0;            // the laptop's clock minus this PC's
  const doing = new Set();   // clips being sent
  let last = null;

  async function gate(kind, body, opts = {}) {
    const r = await fetch(H.GATE + "/api/clips/" + kind + (opts.q || ""), H.gopts({ method: "POST", cache: "no-store",
      headers: { "Content-Type": opts.type || "application/json" }, body: opts.raw || JSON.stringify(body), signal: H.timeout(opts.ms || 20 * SEC) }));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "The laptop answered " + r.status); e.status = r.status; throw e; }
    return j;
  }

  async function send(w) {
    if (doing.has(w.id)) return;
    doing.add(w.id);
    try {
      const parts = (await RP.parts(w.start - offset, w.end - offset)) || [];
      if (!parts.length) {
        const s = last || {};
        await gate("missing", { id: w.id, why: s.recording ? "Your PC had only just started recording, so that moment isn't in it."
          : "Your PC wasn't recording then, so there's nothing to cut." });
        return;
      }
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const data = await RP.part(p.name);
        if (!data) { await gate("missing", { id: w.id, why: "That part of the recording was already gone from your PC." }); return; }
        const q = `?id=${encodeURIComponent(w.id)}&i=${i}&n=${parts.length}&start=${Math.round(p.start + offset)}&end=${Math.round(p.end + offset)}`;
        await gate("part", null, { q, raw: new Blob([data], { type: p.type }), type: p.type, ms: 120 * SEC });
      }
    } catch (e) {
      if (e.status !== 409 && e.status !== 404) console.warn("Rosin replay:", e.message);   // 409/404: already done, or gone
    } finally { doing.delete(w.id); }
  }

  async function tick() {
    try {
      const s = await RP.state();
      if (!s || !s.can) return;
      last = s;
      const sent = Date.now();
      const j = await gate("recorder", { id: s.id, label: s.label, now: sent,
        state: { recording: !!s.recording, game: s.game || "", sound: !!s.sound, secs: s.secs || 0, err: s.err || "" } }, { ms: 15 * SEC });
      const back = Date.now();
      if (j.now) offset = j.now - (sent + back) / 2;
      await RP.want(!!j.record && s.on !== false);
      for (const w of j.want || []) send(w);
    } catch {}   // laptop out of reach: the PC keeps recording for up to 45 seconds, then stops by itself (replay.js)
  }
  // Each check-in has its own timer, so the PC keeps up while the app is hidden behind a game.
  if (window.KeepAwake && window.KeepAwake.ticker) window.KeepAwake.ticker(10 * SEC, tick); else setInterval(tick, 10 * SEC);
  setTimeout(tick, 1500);
  B.replay = { tick, offset: () => offset };
})();
