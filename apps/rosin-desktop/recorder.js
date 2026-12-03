// The hidden recorder (replay.js): the main screen and this PC's sound, in 10 second pieces, each a whole video file
// of its own so the laptop can join any of them. A new piece starts just before the last one stops, so nothing is
// lost between them.
(() => {
  const SEG_MS = 10000;
  const Rec = window.RosinRec;
  // Hardware H.264 where the PC has it (lighter while gaming), else VP8.
  const TYPES = ["video/webm;codecs=h264,opus", "video/webm;codecs=avc1,opus", "video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"];
  const VTYPES = ["video/webm;codecs=h264", "video/webm;codecs=avc1", "video/webm;codecs=vp8", "video/webm"];
  let stream = null, cur = null, timer = null, type = "", sound = false, stopping = false;

  function next() {
    if (stopping || !stream) return;
    clearTimeout(timer);
    let r;
    try { r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6000000, audioBitsPerSecond: 128000 }); }
    catch (e) { console.log("ctor failed", e.name, e.message); Rec.failed("The recorder couldn't start: " + e.message); return; }
    const piece = { r, start: 0, chunks: [] };
    r.ondataavailable = (e) => { if (e.data && e.data.size) piece.chunks.push(e.data); };
    r.onstart = () => { piece.start = Date.now(); Rec.state({ recording: true, sound, type, segStart: piece.start }); };
    r.onstop = async () => {
      const end = piece.end || Date.now();
      console.log("stop", !!piece.start, piece.chunks.length, piece.chunks.reduce((t, c) => t + c.size, 0));
      if (!piece.start || !piece.chunks.length) return;
      const data = new Uint8Array(await new Blob(piece.chunks, { type }).arrayBuffer());
      Rec.piece({ start: piece.start, end, type, data });
    };
    r.onerror = (e) => console.log("onerror", e.error?.name, e.error?.message) || Rec.failed("Recording stopped: " + (e.error?.message || "the recorder failed"));
    const old = cur;
    cur = piece;
    console.log("next", !!old, old && old.r.state);
    try { r.start(); } catch (e) { console.log("start threw", e.name, e.message); }
    if (old && old.r.state !== "inactive") { old.end = Date.now(); old.r.stop(); }
    timer = setTimeout(next, SEG_MS);
  }

  async function begin() {
    const want = { video: { frameRate: { ideal: 30, max: 30 }, width: { max: 1920 }, height: { max: 1080 } } };
    try { stream = await navigator.mediaDevices.getDisplayMedia({ ...want, audio: true }); }
    catch { try { stream = await navigator.mediaDevices.getDisplayMedia(want); } catch (e) { Rec.failed("Windows didn't let Rosin record the screen: " + e.message); return; } }
    sound = stream.getAudioTracks().length > 0;
    { const v = stream.getVideoTracks()[0]; console.log("track", v && v.readyState, JSON.stringify(v && v.getSettings())); }
    type = (sound ? TYPES : VTYPES).find((t) => MediaRecorder.isTypeSupported(t)) || "";
    if (!type) { Rec.failed("This PC can't record video here."); return; }
    stream.getVideoTracks()[0].addEventListener("ended", () => Rec.failed("The screen recording ended."));
    next();
  }
  Rec.onRoll(() => { if (cur && cur.r.state === "recording") next(); });
  window.addEventListener("beforeunload", () => { stopping = true; clearTimeout(timer); try { cur?.r.stop(); } catch {} stream?.getTracks().forEach((t) => t.stop()); });
  begin();
})();
