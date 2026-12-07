// Required by page tests that read or tap options which the ⋯ menu now keeps in closed folds (rosin-menu.js): every
// page they open starts with those folds open, the same as after someone taps each one once on that device.
// test_menu_page.js checks the folds themselves, closed, and doesn't require this.
const pw = require("playwright");
const FOLDS = ["host-solo", "host-powers", "host-extras", "music", "twitch-answer", "twitch-quiet", "twitch-account", "discord-voice",
  "initiative", "watch", "fortnite", "lore", "pages", "compass", "wos", "settings-you", "settings-voice"];
for (const type of [pw.chromium, pw.firefox, pw.webkit]) {
  const launch = type.launch;
  type.launch = async function (...a) {
    const browser = await launch.apply(this, a);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...o) => {
      const ctx = await newContext(...o);
      await ctx.addInitScript((ids) => { try { for (const id of ids) if (localStorage.getItem("rosin.web.menu.fold." + id) === null) localStorage.setItem("rosin.web.menu.fold." + id, "true"); } catch {} }, FOLDS);
      return ctx;
    };
    return browser;
  };
}
