// Pins "Sheamus is live on Twitch" for page tests that are about stream behavior (Rosin is his everyday companion when
// he isn't live, see test_offline_page.js). Use: await ctx.addInitScript(require("./live_init.js"));
// It reports OBS as streaming, and keeps doing so, so a stand-in OBS that says "not streaming" doesn't end the stream.
module.exports = () => {
  const pin = () => { try { const H = window.RosinBrain?._hooks; if (H?.setLive && !(H.streaming && H.streaming() && H.liveWhy() === "obs")) H.setLive("obs", true); } catch {} };
  setInterval(pin, 200);
};
