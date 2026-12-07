// The few bits of Node's `process` that the bundled packages look at in the browser.
export const process = { env: { NODE_ENV: "production" }, browser: true, argv: [], version: "", versions: {}, platform: "browser", nextTick: (f, ...a) => Promise.resolve().then(() => f(...a)) };
