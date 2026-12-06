/* rosin-ads.js: Rosin knows about Twitch ad breaks (load after rosin-host.js and rosin-initiative.js).
 *
 * Sheamus, Dec 6: "Make sure rosin is aware of the music playing and if there are twitch ads". While he's live, the
 * laptop reads his channel's ad schedule (local-ai/gate/server.mjs, "Twitch ad breaks") and shares it as twitch.ads.
 * From that:
 *   - Every reply's note says when an ad break is close (10 minutes or less), running (with the seconds left) or just
 *     over, so Rosin can mention it, keeps it short while viewers are watching an ad, and saves polls, predictions and
 *     raids for after. When Sheamus asks about ads, Rosin gets the whole schedule (snoozes and pre-roll free time too).
 *   - While an ad runs, Rosin doesn't start small talk on its own: the viewers are watching the ad.
 *   - In the host seat (main host or solo host, ⋯ → Host), it gives viewers a quick heads-up about a minute before a
 *     scheduled ad and welcomes them back after (switch under ⋯ → Host → Ad breaks; Initiative Off or hush quiets it).
 * Read only: Rosin never snoozes an ad here (that's GuildScribe's !snooze), and only runs one with the twitch_ad tool.
 * Off stream there are no ads, so none of this says anything.
 */
(() => {
  const B = window.RosinBrain, H = B && B._hooks, R = window.Rosin;
  if (!H || !R || window.ROSIN_MIRROR) return;
  const store = H.store, SEC = 1000, MIN = 60 * SEC;
  const OBSVIEW = !!R.OBS || H.device?.() === "obs";
  const A = { say: store.get("ads.say", true) };
  let ads = null, gotAt = 0;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const streaming = () => { try { return H.streaming ? !!H.streaming() : false; } catch { return false; } };
  const tw = () => H.twitch();
  const answering = () => tw().on && (!H.answerHere || H.answerHere());
  const seat = () => { try { return !!H.inSeat?.(); } catch { return false; } };
  const initiativeOn = () => { const l = B.initiative?.settings?.level; return l == null ? !!B.settings?.chatter : l > 0; };

  // ---------- what the laptop says, counted on from when it arrived (so this device's clock doesn't matter) ----------
  function now() {
    if (!ads || ads.need || !ads.known || !streaming()) return null;
    const gone = Date.now() - gotAt;
    const left = ads.running ? Math.max(0, ads.left - gone) : 0;
    const endedAgo = ads.running ? (left > 0 ? null : gone - ads.left) : ads.endedAgo == null ? null : ads.endedAgo + gone;
    const nextIn = ads.nextIn == null ? null : ads.nextIn - gone;
    return { running: left > 0, left, endedAgo, nextIn, nextLength: ads.nextLength || 0, length: ads.length || 0,
      snoozes: ads.snoozes || 0, snoozeRefreshIn: ads.snoozeRefreshIn == null ? null : Math.max(0, ads.snoozeRefreshIn - gone),
      prerollFree: Math.max(0, (ads.prerollFree || 0) - Math.floor(gone / SEC)), lastAgo: ads.lastAgo == null ? null : ads.lastAgo + gone };
  }
  const secs = (ms) => Math.max(1, Math.round(ms / SEC));
  const inWords = (ms) => {
    const s = Math.round(ms / SEC);
    if (s < 90) return s <= 10 ? "a few seconds" : `about ${Math.round(s / 5) * 5} seconds`;
    const m = Math.round(s / 60);
    return m < 60 ? `about ${m} minute${m === 1 ? "" : "s"}` : `about ${Math.floor(m / 60)} hour${m >= 120 ? "s" : ""}${m % 60 >= 10 ? " " + (m % 60) + " minutes" : ""}`;
  };
  const lenWords = (s) => s ? (s % 60 === 0 && s >= 60 ? `${s / 60} minute${s === 60 ? "" : "s"}` : `${s} seconds`) : "";

  // ---------- what Rosin is told ----------
  // The per-reply note: only what's close enough to matter, so it doesn't talk about ads all the time.
  H.turnBits?.push(() => {
    const a = now();
    if (!a) return "";
    if (a.running) return `a Twitch ad break is running right now, ${inWords(a.left)} left: viewers are watching the ad, not you, so keep it short and save anything new for after`;
    if (a.endedAgo != null && a.endedAgo < 90 * SEC) return "a Twitch ad break just ended and viewers are back";
    if (a.nextIn != null && a.nextIn > -60 * SEC && a.nextIn <= 10 * MIN) return a.nextIn <= 5 * SEC ? `a Twitch ad break${a.nextLength ? ` (${lenWords(a.nextLength)})` : ""} is starting now`
      : `the next Twitch ad break${a.nextLength ? ` (${lenWords(a.nextLength)})` : ""} starts in ${inWords(a.nextIn)}`;
    return "";
  });
  H.extraPrompt.push(() => ads && !ads.need && streaming()
    ? "The app's note tells you when a Twitch ad break is coming up, running or just over. Ads are normal for Sheamus's stream, so never complain about them or apologise for them. While one runs, viewers see the ad instead of the stream: keep it short, and don't start polls, predictions or raids until it's over. Bring ads up only when the note says one is close, running or just ended, or someone asks."
    : "");
  // Sheamus asking about ads gets the whole schedule, checked by the laptop.
  const ADSY = /\b(ads?|advert\w*|commercials?|ad ?breaks?|mid-?rolls?|pre-?rolls?|snooze\w*)\b/i;
  H.extraContext?.push((text) => {
    if (!ADSY.test(text)) return "";
    if (!ads) return "";
    if (ads.need === "link") return "[App: Twitch ads]\nRosin can't see the ad schedule: his channel isn't linked under ⋯ → Host. Don't make up ad times.";
    if (ads.need === "relink") return "[App: Twitch ads]\nRosin can't see the ad schedule yet: he needs to tap Link again under ⋯ → Host so Twitch lets it read ads. Don't make up ad times.";
    if (ads.need === "offline" || !streaming()) return "[App: Twitch ads]\nHe isn't live on Twitch right now, so there are no ad breaks.";
    const a = now();
    if (!a) return "[App: Twitch ads]\nThe laptop hasn't read the ad schedule yet. Don't make up ad times.";
    const bits = [
      a.running ? `An ad break is running now, ${secs(a.left)} seconds left.` : "",
      a.nextIn != null && a.nextIn > 0 ? `Next ad break in ${inWords(a.nextIn)}${a.nextLength ? `, ${lenWords(a.nextLength)} long` : ""}.` : !a.running ? "No ad break is scheduled right now." : "",
      a.lastAgo != null && !a.running ? `The last one was ${inWords(a.lastAgo)} ago.` : "",
      `Snoozes left: ${a.snoozes}${a.snoozeRefreshIn ? `, another in ${inWords(a.snoozeRefreshIn)}` : ""} (he snoozes with GuildScribe's !snooze; you can't).`,
      a.prerollFree ? `Pre-roll free for ${inWords(a.prerollFree * SEC)} more.` : "",
    ].filter(Boolean);
    return "[App: Twitch ads, from the laptop just now]\n" + bits.join(" ");
  });
  // No small talk on its own while an ad runs: nobody's watching the stream.
  H.chatterHolds.push(() => !!now()?.running);

  // ---------- heads-up before, welcome back after (host seat only) ----------
  let line = null, warnedFor = store.get("ads.warned", 0), welcomedFor = store.get("ads.welcomed", 0);
  const canSay = () => A.say && !OBSVIEW && answering() && seat() && initiativeOn();
  function check() {
    const a = now();
    if (!a || !canSay()) return;
    const nextAt = a.nextIn == null ? 0 : Math.round((Date.now() + a.nextIn) / 10000);   // which ad, to 10 seconds
    if (nextAt && a.nextIn <= 75 * SEC && a.nextIn > 15 * SEC && warnedFor !== nextAt) {
      warnedFor = nextAt; store.set("ads.warned", nextAt);
      line = { until: Date.now() + Math.max(5 * SEC, a.nextIn - 5 * SEC),
        cue: `This isn't from anyone in chat: the app is telling you a Twitch ad break${a.nextLength ? ` of ${lenWords(a.nextLength)}` : ""} starts in about a minute. Give the viewers a quick, playful heads-up that ads are coming and you'll be right here after, in one short sentence starting with a face tag. Don't apologise for the ads or complain about them.` };
    }
    const endedFor = a.endedAgo != null && a.lastAgo != null ? Math.round((Date.now() - a.lastAgo) / 10000) : 0;
    if (endedFor && a.endedAgo < 45 * SEC && welcomedFor !== endedFor) {
      welcomedFor = endedFor; store.set("ads.welcomed", endedFor);
      line = { until: Date.now() + 60 * SEC,
        cue: "This isn't from anyone in chat: the app is telling you the Twitch ad break just ended and the viewers are back. Welcome them back in one short sentence starting with a face tag, and pick up where things were. Don't talk about the ads themselves." };
    }
  }
  H.tick(2 * SEC, async () => {
    check();
    if (!line || line.trying) return;
    if (Date.now() > line.until || !canSay() || now()?.running) { if (Date.now() > line.until || !canSay()) line = null; return; }
    if (!H.ready() || H.busy()) return;
    const l = line; l.trying = true;
    try { if (await H.speakUp(l.cue)) { if (line === l) line = null; } } catch {} finally { l.trying = false; }
  });

  // ---------- ⋯ → Host → Ad breaks ----------
  const slot = B.host?.adsSlot;
  const head = el("p", "h-h", "Ad breaks"), stat = el("p", "h-dim");
  stat.setAttribute("aria-live", "polite");
  const [sayChk, sayBox] = H.check("Heads-up before ads and welcome back after (when Rosin's hosting)");
  if (slot) slot.append(head, stat, sayChk);
  sayBox.checked = A.say;
  sayBox.addEventListener("change", () => { A.say = sayBox.checked; store.set("ads.say", A.say); draw(); });
  function draw() {
    if (!slot) return;
    const a = now(), need = ads?.need;
    slot.hidden = !ads || need === "link";
    sayChk.hidden = need === "relink";
    stat.textContent = !ads ? ""
      : need === "relink" ? "Rosin can't see your ad schedule yet. Tap Link again above (same steps as before) so Twitch lets it read ads."
      : need === "offline" || !streaming() ? "You're not live, so there are no ads. While you're live, Rosin knows when one is coming, running or over."
      : !a ? "Reading your ad schedule…"
      : a.running ? `An ad break is running: ${secs(a.left)} seconds left.`
      : [a.nextIn != null && a.nextIn > 0 ? `Next ad in ${inWords(a.nextIn).replace(/^about /, "")}${a.nextLength ? `, ${lenWords(a.nextLength)}` : ""}.` : "No ad scheduled right now.",
        `${a.snoozes} snooze${a.snoozes === 1 ? "" : "s"} left.`, a.prerollFree ? "Pre-roll free right now." : ""].filter(Boolean).join(" ");
  }
  window.addEventListener("rosin-sync-state", (e) => {
    const a = e.detail?.twitch?.ads;
    if (!a || typeof a !== "object") return;
    ads = a; gotAt = Date.now();
    check(); draw();
  });
  window.addEventListener("rosin-synced", (e) => { if (e.detail?.k === "ads.say") { A.say = e.detail.v !== false; sayBox.checked = A.say; draw(); } });
  H.tick(5 * SEC, () => { if (slot && !slot.closest("[hidden]")) draw(); });
  draw();

  B.ads = { now, settings: A, draw, _set: (a) => { ads = a; gotAt = Date.now(); check(); draw(); } };
})();
