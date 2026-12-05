// Preloaded (NODE_OPTIONS=--require) for the page tests that were written before the phone remote: when a Windows Rosin
// is open, a phone turns itself into its remote (rosin-remote.js). Those tests drive the phone's own Rosin, so every page
// here starts as "this phone runs Rosin itself", except in test_remote_page.js. It does nothing in other node processes.
const path = require("path");
const script = path.basename(process.argv[1] || "");
const here = path.dirname(process.argv[1] || "") === __dirname;
let pw = null;
if (here && /^test_.*\.js$/.test(script) && script !== "test_remote_page.js") { try { pw = require("playwright"); } catch {} }
if (pw) for (const type of [pw.chromium, pw.firefox, pw.webkit]) {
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
