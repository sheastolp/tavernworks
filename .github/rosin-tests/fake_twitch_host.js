// A stand-in Twitch for Rosin's host powers (sign-in at /id, Helix at /helix), used by test_host_gate.js and test_host_page.js.
const http = require("http");
const CLIENT = "abcdefghij0123456789abcd";
const SCOPES = "channel:manage:broadcast channel:manage:polls channel:manage:predictions channel:manage:raids channel:edit:commercial moderator:manage:banned_users moderator:manage:chat_messages channel:read:ads channel:manage:redemptions".split(" ");
function start(port) {
  const tw = { who: { user_id: "111", login: "stonedsheamus" }, scopes: SCOPES, pending: 0, calls: [], polls: [], preds: [], live: true, ads: { next_ad_at: "", last_ad_at: "", duration: 0, preroll_free_time: 0, snooze_count: 3, snooze_refresh_at: "" }, channel: { title: "Old title", game_name: "Just Chatting" }, rewards: [], redemptions: [], affiliate: true };
  const USERS = { stonedsheamus: "111", rosinbot: "222", troll: "333", friendly: "444", nightbot: "555", otherstreamer: "666" };
  tw.server = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      const u = new URL(req.url, "http://x"), out = (s, j) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      const b = req.headers["content-type"]?.includes("json") ? JSON.parse(body || "{}") : Object.fromEntries(new URLSearchParams(body));
      tw.calls.push({ m: req.method, p: u.pathname, q: Object.fromEntries(u.searchParams), b });
      if (u.pathname === "/id/device") return out(200, { device_code: "dev1", user_code: "ROSN1234", verification_uri: "https://www.twitch.tv/activate?device-code=ROSN1234", expires_in: 1800 });
      if (u.pathname === "/id/token") {
        if (b.grant_type === "refresh_token") return out(200, { access_token: "acc2", refresh_token: "ref2", expires_in: 3600 });
        if (tw.pending > 0) { tw.pending--; return out(400, { message: "authorization_pending" }); }
        return out(200, { access_token: "acc1", refresh_token: "ref1", expires_in: 3600 });
      }
      if (u.pathname === "/id/validate") return out(200, { ...tw.who, scopes: tw.scopes });
      if (req.headers.authorization?.indexOf("Bearer acc") !== 0) return out(401, { message: "bad token" });
      const p = u.pathname.replace(/^\/helix/, "");
      if (p === "/channels" && req.method === "GET") return out(200, { data: [tw.channel] });
      if (p === "/channels" && req.method === "PATCH") { if (b.title) tw.channel.title = b.title; if (b.game_id) tw.channel.game_name = b.game_id === "509658" ? "Just Chatting" : "Elden Ring"; return res.writeHead(204).end(); }
      if (p === "/search/categories") return out(200, { data: [{ id: "512953", name: "Elden Ring" }, { id: "509658", name: "Just Chatting" }] });
      if (p === "/streams") return out(200, { data: tw.live ? [{ started_at: new Date(Date.now() - 60000).toISOString(), viewer_count: 12 }] : [] });
      if (p === "/users") { const id = USERS[u.searchParams.get("login")]; return out(200, { data: id ? [{ id, login: u.searchParams.get("login"), display_name: u.searchParams.get("login") }] : [] }); }
      if (p === "/polls" && req.method === "GET") return out(200, { data: tw.polls.slice(-1) });
      if (p === "/polls" && req.method === "POST") { tw.polls.push({ id: "p" + tw.polls.length, title: b.title, status: "ACTIVE", choices: b.choices.map((c) => ({ ...c, votes: 2 })) }); return out(200, { data: tw.polls.slice(-1) }); }
      if (p === "/polls" && req.method === "PATCH") { const x = tw.polls.find((q) => q.id === b.id); x.status = b.status; return out(200, { data: [x] }); }
      if (p === "/predictions" && req.method === "GET") return out(200, { data: tw.preds.slice(-1) });
      if (p === "/predictions" && req.method === "POST") { tw.preds.push({ id: "r" + tw.preds.length, title: b.title, status: "ACTIVE", outcomes: b.outcomes.map((o, i) => ({ ...o, id: "o" + i, users: 1, channel_points: 100 })) }); return out(200, { data: tw.preds.slice(-1) }); }
      if (p === "/predictions" && req.method === "PATCH") { const x = tw.preds.find((q) => q.id === b.id); x.status = b.status; x.win = b.winning_outcome_id; return out(200, { data: [x] }); }
      if (p === "/raids") return out(200, { data: [{}] });
      if (p === "/channels/commercial") return out(200, { data: [{ length: b.length }] });
      if (p === "/channels/ads") { if (!tw.scopes.includes("channel:read:ads")) return out(401, { message: "Missing scope: channel:read:ads" }); return out(200, { data: [tw.ads] }); }
      // Channel points: rewards this Client ID made, and their redemptions.
      if (p.startsWith("/channel_points/")) {
        if (!tw.scopes.includes("channel:manage:redemptions")) return out(401, { message: "Missing scope: channel:manage:redemptions" });
        const ids = u.searchParams.getAll("id");
        if (p === "/channel_points/custom_rewards") {
          const shape = (r) => ({ ...r, global_cooldown_setting: { is_enabled: !!r.is_global_cooldown_enabled, global_cooldown_seconds: r.global_cooldown_seconds || 0 },
            max_per_user_per_stream_setting: { is_enabled: !!r.is_max_per_user_per_stream_enabled, max_per_user_per_stream: r.max_per_user_per_stream || 0 } });
          if (req.method === "GET") return out(200, { data: tw.rewards.filter((r) => !ids.length || ids.includes(r.id)).map(shape) });
          if (req.method === "POST") {
            if (!tw.affiliate) return out(403, { message: "The broadcaster doesn't have partner or affiliate status." });
            if (tw.rewards.some((r) => r.title.toLowerCase() === String(b.title).toLowerCase())) return out(400, { message: "CREATE_CUSTOM_REWARD_DUPLICATE_REWARD" });
            const r = { id: "rw" + (tw.rid = (tw.rid || 0) + 1), is_enabled: true, is_paused: false, ...b }; tw.rewards.push(r); return out(200, { data: [shape(r)] });
          }
          const r = tw.rewards.find((x) => x.id === ids[0]);
          if (!r) return out(404, { message: "not found" });
          if (req.method === "PATCH") { Object.assign(r, b); return out(200, { data: [shape(r)] }); }
          if (req.method === "DELETE") { tw.rewards = tw.rewards.filter((x) => x !== r); return res.writeHead(204).end(); }
        }
        if (p === "/channel_points/custom_rewards/redemptions") {
          const rid = u.searchParams.get("reward_id");
          if (req.method === "GET") return out(200, { data: tw.redemptions.filter((x) => x.reward.id === rid && x.status === (u.searchParams.get("status") || x.status)) });
          if (req.method === "PATCH") { const hit = tw.redemptions.filter((x) => x.reward.id === rid && ids.includes(x.id) && x.status === "UNFULFILLED"); for (const x of hit) x.status = b.status; return out(200, { data: hit }); }
        }
      }
      if (p === "/moderation/bans") return out(200, { data: [{}] });
      if (p === "/moderation/chat") return res.writeHead(204).end();
      out(404, { message: "no " + p });
    });
  }).listen(port, "127.0.0.1");
  return tw;
}
// A viewer redeeming a reward: what Twitch keeps (the IRC line is the test's to send).
function redeem(tw, rewardId, login, text, agoMs = 0) {
  const x = { id: "rd" + Math.random().toString(36).slice(2, 8), user_login: login, user_name: login, user_input: text, status: "UNFULFILLED",
    redeemed_at: new Date(Date.now() - agoMs).toISOString(), reward: { id: rewardId } };
  tw.redemptions.push(x); return x;
}
module.exports = { start, redeem, CLIENT, SCOPES };
