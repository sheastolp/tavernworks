// Required first by the page tests that were written before the phone remote: when a Windows Rosin is open, a phone turns
// itself into its remote (rosin-remote.js). Those tests drive the phone's own Rosin, so every page they open starts as
// "this phone runs Rosin itself". test_remote_page.js doesn't require this.
const pw = require("playwright");
for (const type of [pw.chromium, pw.firefox, pw.webkit]) {
  const launch = type.launch;
  type.launch = async function (...a) {
    const browser = await launch.apply(this, a);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...o) => {
      const ctx = await newContext(...o);
      await ctx.addInitScript(() => { try { if (!sessionStorage.getItem("rosin.remote.mode")) sessionStorage.setItem("rosin.remote.mode", "alone"); } catch {} });
      return ctx;
    };
    return browser;
  };
}
