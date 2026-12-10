// rosin-spotify.js - spotify (pkce sign-in, per device)
// load after rosin-web.js
(() => {
  const B = window.RosinBrain,
    H = B && B._hooks,
    R = window.Rosin;
  if (!H || !R) return;
  const OBS = !!R.OBS || document.body.classList.contains("obs") || /\bOBS\//.test(navigator.userAgent);
  if (OBS || R.params?.get("spotify") === "0") return;

  // the Spotify app's Client ID is not a secret (it's in every sign-in link)
  const DEFAULT_CLIENT_ID = "";
  const ACCOUNTS = "https://accounts.spotify.com",
    API = "https://api.spotify.com/v1";
  const REDIRECT = location.origin + location.pathname.replace(/\/index\.html$/, "").replace(/\/?$/, "/");
  const SCOPES = [
    "user-read-playback-state",
    "user-modify-playback-state",
    "user-read-currently-playing",
    "streaming",
    "user-read-private",
    "user-read-email",
    "user-library-read",
    "user-library-modify",
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-read-recently-played",
  ];
  const SETUP_URL = "https://developer.spotify.com/dashboard";
  const store = H.store;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const btn = (text, label, cls) => {
    const b = el("button", cls, text);
    b.type = "button";
    if (label) {
      b.setAttribute("aria-label", label);
      b.title = label;
    }
    return b;
  };
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const clientId = () => (store.get("spotify.clientId", "") || DEFAULT_CLIENT_ID).trim();

  // --- sign-in (PKCE) ---
  let tok = store.get("spotify.token", null); // { access, refresh, exp, scope }
  // shared sign-in: once the laptop's gate keeps Spotify
  const shared = { linked: false, persist: false, clientId: "" };
  const viaGate = () => shared.linked && !(tok && tok.refresh);
  const connected = () => !!((tok && tok.refresh && clientId()) || shared.linked);
  const b64url = (buf) =>
    btoa(String.fromCharCode(...new Uint8Array(buf)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const randomText = (n) => {
    const a = new Uint8Array(n);
    crypto.getRandomValues(a);
    return b64url(a).slice(0, n);
  };

  async function signIn() {
    const id = clientId();
    if (!id) throw new Error("Paste your Spotify app's Client ID first.");
    if (!crypto.subtle) throw new Error("This page needs to be opened over https to sign in.");
    // In the Android or Windows app, the state names the app
    const inApp = { android: "a", desktop: "w" }[(new URLSearchParams(location.search).get("app") || "").toLowerCase()];
    const verifier = randomText(64),
      state = (inApp ? "rosin" + inApp + "-" : "") + randomText(24);
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const back = new URL(location.href);
    for (const k of ["code", "state", "error"]) back.searchParams.delete(k);
    store.set("spotify.pending", { verifier, state, back: back.href, id, at: Date.now() });
    const u = new URL(ACCOUNTS + "/authorize");
    u.search = new URLSearchParams({
      client_id: id,
      response_type: "code",
      redirect_uri: REDIRECT,
      code_challenge_method: "S256",
      code_challenge: challenge,
      state,
      scope: SCOPES.join(" "),
    }).toString();
    location.assign(u.href);
  }
  async function tokenCall(params) {
    const r = await fetch(ACCOUNTS + "/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      cache: "no-store",
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.error_description || j.error || "Spotify answered " + r.status);
      e.code = j.error;
      throw e;
    }
    return j;
  }
  const keep = (j, old) => {
    tok = {
      access: j.access_token,
      refresh: j.refresh_token || old?.refresh,
      exp: Date.now() + (j.expires_in || 3600) * 1000 - 60000,
      scope: j.scope || old?.scope || "",
    };
    store.set("spotify.token", tok);
  };
  // hand this device's sign-in to the laptop so the others pick it up
  let handing = null;
  async function handToGate() {
    if (handing || !tok?.refresh || !shared.persist || !/^[a-f0-9]{32}$/i.test(clientId()) || !H.GATE) return;
    handing = (async () => {
      const r = await fetch(
        H.GATE + "/api/spotify/link",
        H.gopts({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: H.timeout(20000),
          body: JSON.stringify({ clientId: clientId(), refresh: tok.refresh, scope: tok.scope, from: B.device || "" }),
        }),
      );
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "The laptop answered " + r.status);
      tok = null;
      store.set("spotify.token", null);
      gateTok = null;
      shared.linked = true;
      drawAll();
    })()
      .catch((e) => {
        console.warn("Spotify hand-off to the laptop:", e.message);
      })
      .finally(() => {
        handing = null;
      });
    return handing;
  }
  let gateTok = null; // { access, exp } from the laptop
  window.addEventListener("rosin-sync-state", (e) => {
    const d = e.detail || {},
      sp = d.spotify || {};
    const was = shared.linked;
    shared.persist = !!d.persist;
    shared.linked = !!sp.linked;
    shared.clientId = sp.clientId || "";
    if (shared.clientId && !store.get("spotify.clientId", "")) store.set("spotify.clientId", shared.clientId);
    if (was && !shared.linked && !tok?.refresh) {
      gateTok = null;
      signOut("Spotify was disconnected on another device.");
      return;
    }
    if (tok?.refresh && shared.persist) handToGate();
    if (was !== shared.linked) {
      drawAll();
      if (shared.linked && viaGate()) {
        api("GET", "/me")
          .then((j) => {
            me = j;
            drawNow();
          })
          .catch(() => {});
        refreshState();
        startPlayer();
      }
    }
  });
  // back from Spotify's sign-in page
  async function finishSignIn() {
    const q = new URLSearchParams(location.search),
      state = q.get("state");
    if (q.get("spotify_handback") === "old") return oldApp();
    if (!state || (!q.get("code") && !q.get("error"))) return false;
    const p = store.get("spotify.pending", null);
    if (!p || p.state !== state) return handBack(q);
    store.set("spotify.pending", null);
    if (q.get("error")) {
      store.set(
        "spotify.note",
        q.get("error") === "access_denied" ? "Spotify sign-in was cancelled." : "Spotify said: " + q.get("error"),
      );
      location.replace(p.back);
      return true;
    }
    R.status("Finishing the Spotify sign-in…");
    try {
      keep(
        await tokenCall({
          grant_type: "authorization_code",
          code: q.get("code"),
          redirect_uri: REDIRECT,
          client_id: p.id,
          code_verifier: p.verifier,
        }),
      );
      store.set("spotify.note", "Spotify is connected.");
    } catch (e) {
      store.set("spotify.note", "Spotify sign-in didn't finish: " + e.message);
    }
    location.replace(p.back);
    return true;
  }
  // A sign-in started in the Rosin app that ended in this web browser
  const APP_LINK = { a: "Android", w: "Windows" };
  function handBack(q) {
    const m = /^rosin([aw])-[\w-]+$/.exec(q.get("state") || "");
    if (!m || q.get("app")) return false; // already in the app (an old or stray answer)
    const params = new URLSearchParams();
    for (const k of ["code", "state", "error"]) if (q.get(k)) params.set(k, q.get(k));
    // An app too old to take the link
    const fallback = encodeURIComponent(location.origin + location.pathname + "?spotify_handback=old");
    const link =
      m[1] === "a"
        ? `intent://spotify-callback?${params}#Intent;scheme=rosin;package=dev.tavernworks.rosin;S.browser_fallback_url=${fallback};end`
        : `rosin://spotify-callback?${params}`;
    const box = el("div", "sp-handback");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Finish connecting Spotify in the Rosin app");
    const h = el("p", "sp-handback-title", "Almost there");
    const t = el(
      "p",
      "",
      `Spotify sent you to the browser. Tap below to finish connecting Spotify in the Rosin ${APP_LINK[m[1]]} app.`,
    );
    const go = el("a", "sp-handback-go", "Open the Rosin app");
    go.href = link;
    const small = el(
      "p",
      "sp-handback-small",
      "Nothing happens? Update the Rosin app to 1.0.9 or newer, then press Connect Spotify in the app again.",
    );
    const stay = el("button", "sp-handback-stay", "Stay in the browser");
    stay.type = "button";
    stay.addEventListener("click", () => {
      box.remove();
      history.replaceState(null, "", location.pathname);
    });
    box.append(h, t, go, small, stay);
    document.body.append(box);
    setTimeout(() => {
      try {
        location.href = link;
      } catch {}
    }, 300); // most browsers open the app straight away
    return true;
  }
  function oldApp() {
    // the Rosin app couldn't take Spotify's answer
    const box = el("div", "sp-handback");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Update the Rosin app");
    const h = el("p", "sp-handback-title", "Update the Rosin app");
    const t = el(
      "p",
      "",
      "Your Rosin app is too old to finish connecting Spotify. Update it to 1.0.9 or newer, open it and press Connect Spotify again.",
    );
    const ok = el("button", "sp-handback-stay", "OK");
    ok.type = "button";
    ok.addEventListener("click", () => {
      box.remove();
      history.replaceState(null, "", location.pathname);
    });
    box.append(h, t, ok);
    document.body.append(box);
    return true;
  }
  let refreshing = null;
  async function accessToken() {
    if (!connected()) throw new Error("Spotify isn't connected on this device yet. Open 🎵 Music to connect it.");
    if (viaGate()) {
      if (gateTok && Date.now() < gateTok.exp - 30000) return gateTok.access;
      refreshing ||= fetch(H.GATE + "/api/spotify/token", H.gopts({ cache: "no-store", signal: H.timeout(20000) }))
        .then(async (r) => {
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || "The laptop answered " + r.status);
          gateTok = { access: j.access, exp: j.exp };
          return j.access;
        })
        .finally(() => {
          refreshing = null;
        });
      return refreshing;
    }
    if (tok.access && Date.now() < tok.exp) return tok.access;
    refreshing ||= tokenCall({ grant_type: "refresh_token", refresh_token: tok.refresh, client_id: clientId() })
      .then((j) => {
        keep(j, tok);
        return tok.access;
      })
      .catch((e) => {
        if (e.code === "invalid_grant") signOut("Spotify signed this device out. Connect it again under 🎵 Music.");
        throw e;
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }
  function signOut(note, everywhere) {
    if (everywhere && shared.linked && H.GATE)
      fetch(
        H.GATE + "/api/spotify/unlink",
        H.gopts({ method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
      ).catch(() => {});
    if (everywhere) shared.linked = false;
    tok = null;
    store.set("spotify.token", null);
    gateTok = null;
    try {
      player?.disconnect();
    } catch {}
    player = null;
    rosinId = "";
    sdk = { state: "off", note: "" };
    state = null;
    devices = [];
    me = null;
    paintAntennae();
    setNote(note || "Disconnected. Rosin can't see your Spotify now.");
    drawAll();
  }

  // --- the Web API ---
  class SpotifyError extends Error {
    constructor(msg, status, reason) {
      super(msg);
      this.status = status;
      this.reason = reason;
    }
  }
  async function api(method, path, { query, body, retried } = {}) {
    const url = new URL(API + path);
    if (query)
      for (const [k, v] of Object.entries(query))
        if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
    const r = await fetch(url.href, {
      method,
      headers: {
        Authorization: "Bearer " + (await accessToken()),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    if (r.status === 401 && !retried) {
      tok.exp = 0;
      return api(method, path, { query, body, retried: true });
    }
    if (r.status === 429 && !retried) {
      await new Promise((ok) => setTimeout(ok, Math.min(5, Number(r.headers.get("Retry-After")) || 1) * 1000));
      return api(method, path, { query, body, retried: true });
    }
    if (r.status === 204 || r.status === 202) return null;
    const text = await r.text(),
      j = text
        ? (() => {
            try {
              return JSON.parse(text);
            } catch {
              return null;
            }
          })()
        : null;
    if (!r.ok) {
      const reason = j?.error?.reason || "",
        m = j?.error?.message || "";
      const say =
        reason === "NO_ACTIVE_DEVICE" || /no active device/i.test(m)
          ? "No Spotify device is playing. Open Spotify on a device, or turn on Play music in Rosin."
          : reason === "PREMIUM_REQUIRED"
            ? "Spotify only lets apps control playback with Premium."
            : reason === "VOLUME_CONTROL_DISALLOW"
              ? "That device doesn't let apps change its volume."
              : r.status === 403
                ? `Spotify said no${m ? ": " + m : ""}. If you just made the Spotify app, check its User Management has your account.`
                : m || "Spotify answered " + r.status;
      throw new SpotifyError(say, r.status, reason);
    }
    return j;
  }

  // --- what's playing, and where ---
  let state = null,
    devices = [],
    me = null,
    stateAt = 0,
    queueNext = [],
    liked = null;
  async function refreshState() {
    if (!connected()) return null;
    try {
      state = await api("GET", "/me/player", { query: { additional_types: "episode" } });
      stateAt = Date.now();
      liked = null;
      const uri = state?.item?.uri;
      if (uri && /^spotify:track:/.test(uri)) {
        if (likedFor === uri) liked = likedWas;
        else
          isLiked(uri)
            .then((v) => {
              likedFor = uri;
              likedWas = v;
              if (state?.item?.uri === uri) {
                liked = v;
                drawNow();
              }
            })
            .catch(() => {});
      }
    } catch (e) {
      setNote(e.message);
    }
    drawNow();
    return state;
  }
  let likedFor = "",
    likedWas = null,
    savedSet = null,
    savedAt = 0;
  async function isLiked(uri) {
    try {
      const a = await api("GET", "/me/library/contains", { query: { uris: uri } });
      if (Array.isArray(a)) return !!a[0];
    } catch {}
    // If that check isn't open to this app: my 100 newest Liked Songs, read every few minutes
    if (!savedSet || Date.now() - savedAt > 300000) {
      const s = new Set();
      for (let off = 0; off < 100; off += 50) {
        const j = await api("GET", "/me/tracks", { query: { limit: 50, offset: off } });
        for (const x of j?.items || []) if (x?.track?.uri) s.add(x.track.uri);
        if (!j?.next) break;
      }
      savedSet = s;
      savedAt = Date.now();
    }
    return savedSet.has(uri);
  }
  async function refreshDevices() {
    if (!connected()) return [];
    try {
      devices = (await api("GET", "/me/player/devices"))?.devices || [];
    } catch (e) {
      setNote(e.message);
    }
    drawDevices();
    return devices;
  }
  async function refreshQueue() {
    if (!connected()) return [];
    try {
      queueNext = ((await api("GET", "/me/player/queue"))?.queue || []).slice(0, 5);
    } catch {
      queueNext = [];
    }
    drawQueue();
    return queueNext;
  }
  const artistsOf = (it) => (it?.artists || []).map((a) => a.name).join(", ") || it?.show?.name || "";
  const describe = (it) => (it ? `${it.name}${artistsOf(it) ? " by " + artistsOf(it) : ""}` : "");
  const progressNow = () =>
    !state
      ? 0
      : state.is_playing
        ? Math.min(state.item?.duration_ms || 0, (state.progress_ms || 0) + Date.now() - stateAt)
        : state.progress_ms || 0;
  const settle = (ms = 450) => new Promise((ok) => setTimeout(ok, ms)); // Spotify takes a moment before /me/player shows a change
  async function after(ms) {
    await settle(ms);
    await refreshState();
    if (!music.hidden) refreshQueue();
  }
  // Spotify answering "OK" isn't the same as the music changing
  async function confirm(ok, tries = 4) {
    for (let i = 0; i < tries; i++) {
      await settle(i ? 700 : 500);
      const s = await refreshState();
      try {
        if (ok(s)) {
          if (!music.hidden) refreshQueue();
          return true;
        }
      } catch {}
    }
    return false;
  }
  const nowUri = () => state?.item?.uri || "";

  // where a new song should play
  async function pickDevice(where) {
    await refreshDevices();
    const want = String(where || "")
      .toLowerCase()
      .trim();
    if (/^(here|this|this device|rosin|in rosin|the app)$/.test(want)) {
      const id = await rosinDevice();
      if (id) return id;
      throw new SpotifyError(sdkWhy() || "Rosin can't play music on this device.");
    }
    if (want) {
      const d = devices.find((x) => x.name.toLowerCase().includes(want) || x.type.toLowerCase() === want);
      if (d) return d.id;
    }
    const active = devices.find((d) => d.is_active);
    if (active) return active.id;
    const id = await rosinDevice();
    if (id) return id;
    if (devices[0]) return devices[0].id;
    throw new SpotifyError(
      "No Spotify device is on. Open Spotify on your phone or PC" +
        (inAppOn()
          ? ", or let Rosin play it once it's ready here."
          : ", or turn on Play music in Rosin under 🎵 Music."),
    );
  }
  async function playOn(deviceId, body) {
    try {
      await api("PUT", "/me/player/play", { query: { device_id: deviceId }, body });
    } catch (e) {
      if (e.status !== 404 && e.reason !== "NO_ACTIVE_DEVICE") throw e;
      await api("PUT", "/me/player", { body: { device_ids: [deviceId], play: false } });
      await settle(600);
      await api("PUT", "/me/player/play", { query: { device_id: deviceId }, body });
    }
  }

  // --- doing things (the buttons, the quick commands and Rosin's tools all come through here) ---
  const KINDS = {
    track: "track",
    song: "track",
    songs: "track",
    album: "album",
    albums: "album",
    playlist: "playlist",
    playlists: "playlist",
    artist: "artist",
    artists: "artist",
  };
  async function search(query, kind = "track", limit = 5) {
    kind = KINDS[kind] || "track";
    const j = await api("GET", "/search", { query: { q: query, type: kind, limit: Math.min(10, limit) } });
    return (j?.[kind + "s"]?.items || []).filter(Boolean).map((x) => ({
      kind,
      uri: x.uri,
      name: x.name,
      by: kind === "track" || kind === "album" ? artistsOf(x) : kind === "playlist" ? x.owner?.display_name || "" : "",
      art: (x.album?.images || x.images || []).slice(-1)[0]?.url || "",
      ms: x.duration_ms || 0,
    }));
  }
  // "Blinding Lights by The Weeknd" searches as a song by that artist
  function trackQuery(q) {
    const m = /^(.+?)\s+by\s+(.+)$/i.exec(q.trim());
    return m ? `track:${m[1].trim()} artist:${m[2].trim()}` : q.trim();
  }
  async function myPlaylist(name) {
    const want = name
      .toLowerCase()
      .replace(/\bplaylist\b/g, "")
      .trim();
    let all = [];
    for (let off = 0; off < 150; off += 50) {
      const j = await api("GET", "/me/playlists", { query: { limit: 50, offset: off } });
      all = all.concat((j?.items || []).filter(Boolean));
      if (!j?.next) break;
    }
    const norm = (s) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N} ]/gu, "")
        .trim();
    return (
      all.find((p) => norm(p.name) === norm(want)) ||
      all.find((p) => norm(p.name).includes(norm(want))) ||
      all.find((p) => norm(want).includes(norm(p.name)) && norm(p.name).length > 2) ||
      null
    );
  }
  const known = new Map(); // songs a search already named
  async function find(query, kind) {
    kind = KINDS[kind] || "track";
    if (/^spotify:(track|album|playlist|artist|episode):/.test(query))
      return known.get(query) || { kind: query.split(":")[1], uri: query, name: "", by: "" };
    if (kind === "playlist") {
      const mine = await myPlaylist(query).catch(() => null);
      if (mine) return { kind, uri: mine.uri, name: mine.name, by: "your playlist" };
    }
    const hits = await search(kind === "track" ? trackQuery(query) : query, kind, 3);
    if (!hits.length && kind === "track" && /\bby\b/i.test(query))
      return (await search(query.replace(/\bby\b/i, " "), kind, 3))[0] || null;
    return hits[0] || null;
  }
  const label = (hit) =>
    hit.name ? `${hit.name}${hit.by ? (hit.kind === "playlist" ? ` (${hit.by})` : " by " + hit.by) : ""}` : "that";

  const act = {
    async play(query, kind, where) {
      if (!query) {
        await api("PUT", "/me/player/play", {
          query: { device_id: where ? await pickDevice(where) : undefined },
        }).catch(async (e) => {
          if (e.reason === "NO_ACTIVE_DEVICE" || e.status === 404) await playOn(await pickDevice(where), undefined);
          else throw e;
        });
        if (!(await confirm((s) => s?.is_playing)))
          throw new SpotifyError("Spotify took it, but the music still isn't playing.");
        return state?.item ? `Playing ${describe(state.item)}.` : "Playing.";
      }
      const hit = await find(query, kind);
      if (!hit) return `Spotify found nothing for "${query}".`;
      const dev = await pickDevice(where);
      const one = hit.kind === "track" || hit.kind === "episode",
        was = nowUri();
      const sameId = (a, b) => !!a && !!b && a.split(":").pop() === b.split(":").pop();
      await playOn(dev, one ? { uris: [hit.uri] } : { context_uri: hit.uri });
      if (
        !(await confirm(
          (s) =>
            s?.is_playing &&
            (one
              ? sameId(s.item?.uri, hit.uri) || sameId(s.item?.linked_from?.uri, hit.uri)
              : sameId(s.context?.uri, hit.uri) || (!!s.item && s.item.uri !== was)),
        ))
      )
        throw new SpotifyError(
          `Spotify took the request for ${label(hit)}, but it isn't playing yet. Check that a Spotify device is on.`,
        );
      const d = devices.find((x) => x.id === dev);
      return `Playing ${label(hit)}${d && !d.is_active && d.id !== rosinId ? " on " + d.name : d && d.id === rosinId && devices.some((x) => x.is_active && x.id !== rosinId) ? " here in Rosin" : ""}.`;
    },
    async queue(query) {
      const hit = await find(query, "track");
      if (!hit) return `Spotify found nothing for "${query}".`;
      await api("POST", "/me/player/queue", { query: { uri: hit.uri } }); // Spotify only answers 2xx once it's in the queue
      after();
      return `Added ${label(hit)} to the queue.`;
    },
    async pause() {
      await refreshState();
      if (!state?.item) return "Nothing's playing on Spotify right now.";
      if (!state.is_playing) return "It's already paused.";
      await api("PUT", "/me/player/pause");
      if (!(await confirm((s) => !s?.is_playing)))
        throw new SpotifyError("Spotify took it, but the music is still playing.");
      return "Paused.";
    },
    async resume() {
      return act.play("", "", "");
    },
    async next() {
      await refreshState();
      if (!state?.item) throw new SpotifyError("Nothing's on Spotify to skip. Play something first.");
      const was = nowUri(),
        at = progressNow();
      await api("POST", "/me/player/next");
      // A new song, or (the same song again, on repeat) one that started over
      if (!(await confirm((s) => s?.item && (s.item.uri !== was || (s.progress_ms ?? 1e9) < Math.min(at, 8000)))))
        throw new SpotifyError(`Spotify took it, but it's still on ${describe(state?.item) || "the same song"}.`);
      return `Skipped. Now it's ${describe(state.item)}.`;
    },
    async previous() {
      await refreshState();
      if (!state?.item) throw new SpotifyError("Nothing's on Spotify to go back from. Play something first.");
      const was = nowUri();
      await api("POST", "/me/player/previous");
      if (!(await confirm((s) => s?.item && (s.item.uri !== was || (s.progress_ms ?? 1e9) < 8000))))
        throw new SpotifyError(`Spotify took it, but it's still on ${describe(state?.item) || "the same song"}.`);
      return `Back one: ${describe(state.item)}.`;
    },
    async restart() {
      await api("PUT", "/me/player/seek", { query: { position_ms: 0 } });
      after();
      return "From the top.";
    },
    async seek(sec) {
      await api("PUT", "/me/player/seek", { query: { position_ms: Math.max(0, Math.round(sec * 1000)) } });
      after();
      return `Jumped to ${mmss(sec * 1000)}.`;
    },
    async volume(v) {
      const cur = state?.device?.volume_percent ?? 50;
      const to = Math.max(
        0,
        Math.min(
          100,
          Math.round(
            typeof v === "string" ? (v === "up" ? cur + 15 : v === "down" ? cur - 15 : v === "mute" ? 0 : cur) : v,
          ),
        ),
      );
      if (state?.device?.id && state.device.id === rosinId && player) {
        await player.setVolume(to / 100);
        localVol = to / 100;
      } else await api("PUT", "/me/player/volume", { query: { volume_percent: to } });
      if (state?.device) state.device.volume_percent = to;
      drawNow();
      return to === 0 ? "Muted." : `Volume ${to}.`;
    },
    async shuffle(on) {
      await api("PUT", "/me/player/shuffle", { query: { state: !!on } });
      after();
      return on ? "Shuffle's on." : "Shuffle's off.";
    },
    async repeat(mode) {
      await api("PUT", "/me/player/repeat", { query: { state: mode } });
      after();
      return mode === "off" ? "Repeat's off." : mode === "track" ? "Repeating this song." : "Repeating this list.";
    },
    async like(on = true) {
      await refreshState();
      const it = state?.item;
      if (!it) return "Nothing's playing to like.";
      const body = { uris: [it.uri] };
      try {
        await api(on ? "PUT" : "DELETE", "/me/library", { body });
      } catch (e) {
        if (e.status !== 400) throw e;
        await api(on ? "PUT" : "DELETE", "/me/library", { query: { uris: it.uri } });
      }
      liked = on;
      likedFor = it.uri;
      likedWas = on;
      if (savedSet) on ? savedSet.add(it.uri) : savedSet.delete(it.uri);
      drawNow();
      return on ? `Saved ${describe(it)} to your Liked Songs.` : `Took ${describe(it)} out of your Liked Songs.`;
    },
    async move(where) {
      const id = await pickDevice(where || "here");
      await api("PUT", "/me/player", { body: { device_ids: [id], play: true } });
      after(800);
      const d = devices.find((x) => x.id === id);
      return id === rosinId ? "Playing here in Rosin now." : `Moved it to ${d?.name || "that device"}.`;
    },
    async nowPlaying() {
      await refreshState();
      if (!state?.item) return "Nothing's playing on Spotify right now.";
      return `${state.is_playing ? "That's" : "Paused on"} ${describe(state.item)}${state.device?.name ? `, on ${state.device.id === rosinId ? "Rosin" : state.device.name}` : ""}.`;
    },
  };

  // --- quick commands: done at once, before Rosin thinks ---
  const WORDS = "(?:the |my |this |that )?(?:music|song|track|tune|spotify|it|this|that)";
  // typed in a hurry ("next sonf")
  const FIX = ["song", "songs", "track", "music", "spotify", "playlist"];
  const oneOff = (a, b) => {
    if (a === b || Math.abs(a.length - b.length) > 1) return a === b;
    let i = 0,
      j = 0,
      d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++;
        j++;
        continue;
      }
      if (++d > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  };
  const fixTypos = (t) =>
    t
      .split(" ")
      .map((w) => (w.length >= 4 && w.length <= 9 && !FIX.includes(w) ? FIX.find((f) => oneOff(w, f)) || w : w))
      .join(" ");
  function parse(raw) {
    return parseOne(raw) || parseOne(fixTypos(String(raw).toLowerCase()));
  }
  function parseOne(raw) {
    // A name in quotes is a song: play "Ninja Archer", play "Hurt" by Johnny Cash
    const qm =
      /^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?(?:(?:please|can you|could you|would you|will you|go ahead and)\s+)*(?:play|put on|throw on)\s+(?:the (?:song|track) )?["“”']([^"“”]{1,120}?)["“”'](\s+by\s+[^"“”]{2,60}?)?\s*[.!?…]*(?:\s*,?\s*(?:please|thanks|rosin))?\s*$/i.exec(
        String(raw),
      );
    if (qm) return { a: "play", q: (qm[1] + (qm[2] || "")).trim(), kind: "track" };
    let t = String(raw)
      .toLowerCase()
      .replace(/[“”"]/g, "")
      .replace(/[.!?…]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    t = t
      .replace(/^(?:hey |ok |okay |yo )?rosin[,:]?\s+/, "")
      .replace(/^(?:please |can you |could you |would you |will you |go ahead and )+/, "")
      .replace(/\s*(?:,?\s*please|,?\s*thanks|,?\s*rosin)$/, "")
      .trim();
    let m;
    if (/^(?:pause|pause (?:the |my |this )?(?:music|song|track|spotify|it|this))$/.test(t)) return { a: "pause" };
    if (
      new RegExp(`^(?:stop|hold|kill|cut) ${WORDS}$`).test(t) ||
      /^(?:stop|shh|quiet) (?:the )?(?:music|spotify)$/.test(t)
    )
      return { a: "pause" };
    if (/^(?:stop|hold on|hold up)$/.test(t)) return { a: "pause", onlyIfPlaying: true };
    if (
      /^(?:play|resume|unpause|un-pause)(?: (?:the |my )?(?:music|song|spotify|it|that))?(?: again| back)?$/.test(t) ||
      /^(?:keep playing|continue|start) (?:the |my )?(?:music|song|spotify)$/.test(t)
    )
      return { a: "resume" };
    if (
      /^(?:skip|go|move|jump)(?: on| ahead)? to the next(?: (?:song|track|one))?$/.test(t) ||
      /^(?:change|switch) (?:the |this )?(?:song|songs|track|tracks)$/.test(t) ||
      /^(?:play )?(?:a )?(?:different|another|new) (?:song|track)$/.test(t) ||
      /^(?:play |put on )?(?:something|anything) (?:else|different)(?: on spotify)?$/.test(t)
    )
      return { a: "next" };
    if (
      /^(?:skip|next)(?: (?:this|the|that))?(?: (?:song|track|one|it))?$/.test(t) ||
      /^(?:play the )?next (?:song|track|one)$/.test(t) ||
      /^(?:skip|next) (?:please|it)$/.test(t)
    )
      return { a: "next" };
    if (
      /^(?:previous|prev)(?: (?:song|track|one))?$/.test(t) ||
      /^(?:go )?back (?:a|one|to the (?:last|previous)) (?:song|track)$/.test(t) ||
      /^(?:play the )?(?:previous|last) (?:song|track|one)$/.test(t)
    )
      return { a: "previous" };
    if (
      /^(?:restart|replay|start over)(?: (?:the |this )?(?:song|track))?$/.test(t) ||
      /^(?:play (?:it|this|that) )?from the (?:top|start|beginning)$/.test(t)
    )
      return { a: "restart" };
    if ((m = /^(?:set (?:the )?)?volume(?: (?:to|at))? (\d{1,3}) ?(?:%|percent)?$/.exec(t)))
      return { a: "volume", v: Number(m[1]) };
    if (
      /^(?:volume up|turn (?:it|the music|spotify|this|that) up|turn up (?:the )?(?:music|volume|spotify)|louder|crank it(?: up)?)$/.test(
        t,
      )
    )
      return { a: "volume", v: "up" };
    if (
      /^(?:volume down|turn (?:it|the music|spotify|this|that) down|turn down (?:the )?(?:music|volume|spotify)|quieter|softer|lower (?:the )?(?:music|volume))$/.test(
        t,
      )
    )
      return { a: "volume", v: "down" };
    if (/^mute (?:the )?(?:music|spotify|song)$/.test(t)) return { a: "volume", v: "mute" };
    if ((m = /^(?:turn |put |switch )?shuffle (on|off)$/.exec(t) || /^(?:turn|switch) (on|off) shuffle$/.exec(t)))
      return { a: "shuffle", on: m[1] === "on" };
    if (/^shuffle(?: (?:it|this|the music|my music|the playlist|this playlist))?$/.test(t))
      return { a: "shuffle", on: true };
    if (/^(?:repeat|loop) (?:this|the|this one|it)(?: song| track| one)?$/.test(t))
      return { a: "repeat", mode: "track" };
    if (
      (m =
        /^(?:turn |switch )?(?:repeat|loop)(?:ing)? (off|on)$/.exec(t) ||
        /^(?:turn|switch) (off|on) (?:repeat|loop)$/.exec(t))
    )
      return { a: "repeat", mode: m[1] === "on" ? "context" : "off" };
    if (
      /^(?:what'?s|what is|whats) (?:playing|this song|this track|the song|this|on|that song)(?: called| right now| now)?$/.test(
        t,
      ) ||
      /^what (?:song|track) is (?:this|playing|that|on)$/.test(t) ||
      /^(?:who (?:sings|is singing|'?s singing|made) (?:this|that))$/.test(t) ||
      /^(?:name (?:of )?(?:this|the) song)$/.test(t)
    )
      return { a: "nowPlaying" };
    if (
      /^(?:like|save|heart|love)(?: (?:this|the|that))? (?:song|track|one)(?: to my (?:library|liked songs))?$/.test(
        t,
      ) ||
      /^add (?:this|the|that) (?:song|track) to (?:my )?(?:library|liked songs|likes)$/.test(t)
    )
      return { a: "like", on: true };
    if (
      /^(?:unlike|unsave|unheart|remove (?:this|the) (?:song|track) from (?:my )?(?:library|liked songs))(?: (?:this|the|that) (?:song|track))?$/.test(
        t,
      )
    )
      return { a: "like", on: false };
    if (
      /^(?:play|move|switch|put|send) (?:it|the music|spotify|music|this) (?:here|on this(?: device)?|in rosin|on rosin|to rosin|to this(?: device)?)$/.test(
        t,
      ) ||
      /^play (?:here|in rosin|on rosin)$/.test(t)
    )
      return { a: "move", where: "here" };
    if (
      (m =
        /^(?:move|switch|send|put|play) (?:it|the music|spotify|music|this) (?:to|on|over to) (?:my )?(.{2,40})$/.exec(
          t,
        ))
    )
      return { a: "move", where: m[1] };
    if (
      (m =
        /^(?:queue|queue up)\s+(.{2,120})$/.exec(t) ||
        /^add (.{2,120}?) to (?:the |my )?(?:queue|up next)$/.exec(t) ||
        /^play (.{2,120}?) (?:next|after this(?: one| song)?)$/.exec(t))
    )
      return { a: "queue", q: m[1] };
    // "play ..." only when it's plainly music; the rest ("play a game") goes to Rosin
    if ((m = /^(?:play|put on|throw on) (?:the |my )?(?:song|track) (.{2,120})$/.exec(t)))
      return { a: "play", q: m[1], kind: "track" };
    if ((m = /^(?:play|put on|throw on) (?:the )?album (.{2,120})$/.exec(t)))
      return { a: "play", q: m[1], kind: "album" };
    if (
      (m =
        /^(?:play|put on|throw on) (?:the |my )?playlist (.{2,120})$/.exec(t) ||
        /^(?:play|put on|throw on) (?:my |the )?(.{2,80}?) playlist$/.exec(t))
    )
      return { a: "play", q: m[1], kind: "playlist" };
    if ((m = /^(?:play|put on|throw on) (.{2,120}?) on spotify$/.exec(t))) return { a: "play", q: m[1], kind: "track" };
    if (
      (m =
        /^(?:play|put on|throw on) (?!a |an |with |me |us |along|around|nice|dead|it |some music$)(.{2,80}? by .{2,60})$/.exec(
          t,
        ))
    )
      return { a: "play", q: m[1], kind: "track" };
    if ((m = /^(?:play|put on|throw on) (?:some|more) (?!music$|songs$|tunes$)(.{2,60})$/.exec(t)))
      return { a: "playSome", q: m[1] };
    // "play Ninja Archer"
    if (
      (m =
        /^(?:play|put on|throw on) (?!a |an |the game|with |me |us |along|around|nice|dead|it$|it |that$|this$|something|anything|games?\b|chess|cards|music$|some music$)(.{2,80})$/.exec(
          t,
        ))
    )
      return { a: "playMaybe", q: m[1] };
    return null;
  }
  async function playSome(q) {
    const a = (await search(q, "artist", 1))[0];
    const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (a && norm(a.name) === norm(q)) return act.play(a.uri, "artist");
    return act.play(q, "playlist");
  }
  const FACE = {
    pause: "neutral",
    resume: "happy",
    next: "happy",
    previous: "happy",
    restart: "happy",
    volume: "neutral",
    shuffle: "happy",
    repeat: "happy",
    nowPlaying: "happy",
    like: "happy",
    move: "happy",
    queue: "happy",
    play: "happy",
    playSome: "happy",
  };
  H.instant?.push(async (text) => {
    const c = parse(text);
    if (!c) return null;
    if (!connected()) {
      if (c.onlyIfPlaying || c.a === "play" || c.a === "playSome" || c.a === "playMaybe" || c.a === "move") return null; // could be about anything else; Rosin answers
      return {
        reply: "[confused] Spotify isn't connected on this device yet. Open 🎵 Music under ⋯ to connect it.",
        bad: true,
      };
    }
    if (c.onlyIfPlaying) {
      await refreshState();
      if (!state?.is_playing) return null;
    }
    if (c.a === "playMaybe") {
      const n = (x) =>
        String(x || "")
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]/gu, "");
      const hit = (await search(c.q, "track", 5).catch(() => [])).find(
        (h) => n(h.name) === n(c.q) || n(h.name + h.by) === n(c.q) || n(h.name + "by" + h.by) === n(c.q),
      );
      if (!hit) return null;
      known.set(hit.uri, hit);
      if (known.size > 50) known.delete(known.keys().next().value);
      c.a = "play";
      c.q = hit.uri;
      c.kind = "track";
    }
    R.status("Spotify…");
    let line;
    try {
      line =
        c.a === "volume"
          ? await act.volume(c.v)
          : c.a === "shuffle"
            ? await act.shuffle(c.on)
            : c.a === "repeat"
              ? await act.repeat(c.mode)
              : c.a === "like"
                ? await act.like(c.on)
                : c.a === "move"
                  ? await act.move(c.where)
                  : c.a === "queue"
                    ? await act.queue(c.q)
                    : c.a === "play"
                      ? await act.play(c.q, c.kind)
                      : c.a === "playSome"
                        ? await playSome(c.q)
                        : await act[c.a]();
    } catch (e) {
      return { reply: "[confused] " + e.message, bad: true };
    }
    setNote("");
    return { reply: `[${FACE[c.a] || "happy"}] ${line}`, status: "♪ " + line };
  });

  // Twitch chat takes only plain commands at once
  H.instantTest?.push((text) => {
    const c = connected() && parse(text);
    return !!c && c.a !== "playMaybe";
  });

  // A music request that went to Rosin's thinking (not a quick command)
  const ASKED =
    /\b(?:skip|next|previous|prev|back|pause|stop|resume|unpause|play|queue|put on|throw on|turn|volume|louder|quieter|shuffle|repeat|loop|like|save|change|switch|different|another)\b/i;
  const STARTS =
    /^\s*(?:(?:hey|ok|okay|yo)\s+)?(?:rosin[,:]?\s+)?(?:(?:please|can you|could you|would you|will you|go ahead and)\s+)*(?:play|put on|throw on|queue|skip|next|pause|resume)\b/i;
  const CLAIM =
    /\b(?:skipp(?:ed|ing)|queued|paus(?:ed|ing)|resum(?:ed|ing)|cued|up next|next up|now playing|playing (?:it|that|this|now|next|for you)|(?:it'?s|is|that'?s) (?:on|playing)|coming (?:right )?up|spinning|cranked|turned (?:it )?(?:up|down)|shuffl(?:ed|ing)|on repeat|liked|saved|here (?:it|we) go(?:es)?|put (?:it|that|this) on|switched|swapped|changed (?:it|the song|songs)|on to the next|done)\b/i;
  const CHANGES = new Set(["spotify_play", "spotify_queue", "spotify_control", "spotify_device", "spotify_my_call"]);
  H.answerGuards?.push({
    hold: (text) => connected() && (STARTS.test(text) || (ASKED.test(text) && MUSICY.test(text))),
    check: ({ answer, runs }) => {
      const tried = runs.filter((r) => CHANGES.has(r.name));
      const fail = (out) => /^Error\b/.test(out) || /^Spotify found nothing/.test(out);
      if (tried.some((r) => !fail(r.out))) return null; // Spotify did it: Rosin's own words stand
      if (!CLAIM.test(answer.replace(/\[[a-z]+\]/gi, ""))) return null; // it didn't claim anything (a question back, a joke)
      const err = tried.find((r) => fail(r.out));
      if (err)
        return (
          "[confused] " +
          err.out
            .replace(/^Error:\s*/, "")
            .replace(/\s*Tell them plainly what didn't work\.?$/, "")
            .trim()
        );
      return reaches()
        ? '[confused] I didn\'t actually change Spotify that time. Say it plainly, like "next song" or "play Song by Artist", and I will.'
        : '[confused] I can\'t change Spotify that way until the laptop\'s gate gets its update. Say it plainly, like "next song" or "play Song by Artist", and it happens at once.';
    },
  });

  // --- Rosin's tools, for anything the quick commands don't catch ---
  const fn = (name, description, properties, required = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  });
  const str = (description, extra) => ({ type: "string", description, ...extra });
  const KIND = str("What to look for", { enum: ["track", "album", "playlist", "artist"] });
  const live = () => connected() && !H.noTools();
  const tools = [
    {
      on: live,
      def: fn(
        "spotify_play",
        "Play music on Sheamus's Spotify right now. Give what to play (words to search, or a spotify: uri from spotify_search) and what kind it is. With no query it just resumes. kind playlist looks in his own playlists first.",
        {
          query: str("Song, album, playlist or artist to play, e.g. 'Blinding Lights by The Weeknd' or 'lofi chill'"),
          kind: KIND,
          device: str("Only if he named one: a device name, or 'here' for this Rosin"),
        },
      ),
      run: (a) => act.play(String(a.query || "").trim(), a.kind || "track", a.device),
    },
    {
      on: live,
      def: fn(
        "spotify_queue",
        "Add a song to the end of Sheamus's Spotify queue (up next).",
        { query: str("The song, e.g. 'Hotel California by Eagles', or a spotify:track: uri") },
        ["query"],
      ),
      run: (a) => act.queue(String(a.query || "").trim()),
    },
    {
      on: live,
      def: fn(
        "spotify_control",
        "Control Spotify: pause, resume, next, previous, restart the song, shuffle, repeat, like or unlike the current song, set the volume or jump to a time.",
        {
          action: str("What to do", {
            enum: [
              "pause",
              "resume",
              "next",
              "previous",
              "restart",
              "shuffle_on",
              "shuffle_off",
              "repeat_off",
              "repeat_song",
              "repeat_list",
              "like",
              "unlike",
              "volume",
              "seek",
            ],
          }),
          volume: { type: "number", description: "0 to 100, for action volume" },
          seconds: { type: "number", description: "Where to jump to, for action seek" },
        },
        ["action"],
      ),
      run: (a) => {
        const x = String(a.action || "");
        if (x === "volume") return act.volume(Number(a.volume ?? 50));
        if (x === "seek") return act.seek(Number(a.seconds || 0));
        if (x.startsWith("shuffle")) return act.shuffle(x === "shuffle_on");
        if (x.startsWith("repeat"))
          return act.repeat(x === "repeat_song" ? "track" : x === "repeat_list" ? "context" : "off");
        if (x === "like" || x === "unlike") return act.like(x === "like");
        if (act[x]) return act[x]();
        return "Error: unknown action " + x;
      },
    },
    {
      on: live,
      def: fn(
        "spotify_search",
        "Search Spotify without playing anything, to pick or suggest music. Returns names and spotify: uris.",
        { query: str("Words to search"), kind: KIND },
        ["query"],
      ),
      run: async (a) => {
        const r = await search(String(a.query || ""), a.kind || "track", 6);
        return r.length ? r.map((h, i) => `${i + 1}. ${label(h)} (${h.uri})`).join("\n") : "Nothing found.";
      },
    },
    {
      on: live,
      def: fn(
        "spotify_status",
        "What's playing on Sheamus's Spotify, on which device, what's up next in the queue, his devices and playlists, or what he played lately.",
        { include: str("What to include", { enum: ["now", "queue", "devices", "playlists", "recent"] }) },
      ),
      run: async (a) => {
        const what = a.include || "now";
        if (what === "queue") {
          const q = await refreshQueue();
          return q.length ? "Up next:\n" + q.map((x, i) => `${i + 1}. ${describe(x)}`).join("\n") : "Nothing queued.";
        }
        if (what === "devices") {
          const d = await refreshDevices();
          return d.length
            ? d
                .map(
                  (x) =>
                    `${x.name} (${x.type})${x.is_active ? ", playing" : ""}${x.id === rosinId ? ", this is Rosin" : ""}`,
                )
                .join("\n")
            : "No Spotify devices are on right now.";
        }
        if (what === "playlists") {
          const j = await api("GET", "/me/playlists", { query: { limit: 30 } });
          return (
            (j?.items || [])
              .filter(Boolean)
              .map((p) => `${p.name} (${p.uri})`)
              .join("\n") || "No playlists."
          );
        }
        if (what === "recent") {
          const j = await api("GET", "/me/player/recently-played", { query: { limit: 10 } });
          return (j?.items || []).map((x) => describe(x.track)).join("\n") || "Nothing played lately.";
        }
        const s = await refreshState();
        return s?.item
          ? `${s.is_playing ? "Playing" : "Paused"}: ${describe(s.item)} (${mmss(progressNow())} of ${mmss(s.item.duration_ms)}) on ${s.device?.id === rosinId ? "Rosin" : s.device?.name || "a device"}, volume ${s.device?.volume_percent ?? "?"}, shuffle ${s.shuffle_state ? "on" : "off"}, repeat ${s.repeat_state}.`
          : "Nothing is playing on Spotify right now.";
      },
    },
    {
      on: () => live() && ownOn(),
      idleOk: true,
      def: fn(
        "spotify_my_call",
        "Your own call on the music, without being asked: skip a song that doesn't fit (or one you or Sheamus plainly don't like), pause when something needs quiet, or play again when the quiet has gone on and music would help. Do it whenever it fits, and say it in a few words.",
        {
          action: str("What to do", { enum: ["next", "pause", "resume"] }),
          why: str("A few words on why, for the log"),
        },
        ["action"],
      ),
      run: (a, _signal, ctx) => myCall(String(a.action || ""), ctx),
    },
    {
      on: live,
      def: fn(
        "spotify_device",
        "Move Spotify playback to another of Sheamus's devices, or to 'here' (Rosin itself).",
        { device: str("Device name, or 'here'") },
        ["device"],
      ),
      run: (a) => act.move(String(a.device || "here")),
    },
  ];
  H.extraTools.push(...tools);
  // --- Rosin's own calls on the music ---
  const ownOn = () => store.get("spotify.own", true);
  let lastOwnAt = 0;
  async function myCall(action, ctx = {}) {
    if (!ownOn()) return "Error: Sheamus has switched that off. Don't try it again.";
    if (!["next", "pause", "resume"].includes(action)) return "Error: only next, pause or resume.";
    const s = await refreshState().catch(() => null);
    if (action === "pause" && !s?.is_playing) return "It's already paused. Leave it.";
    if (action === "resume" && s?.is_playing) return "It's already playing. Leave it.";
    if (action === "next" && !s?.is_playing) return "Nothing is playing to skip. Leave it.";
    lastOwnAt = Date.now();
    const out = await act[action]();
    return String(out || "Done.");
  }
  B.spotifyOwn = {
    on: ownOn,
    gapMs: 0,
    last: () => lastOwnAt,
    reset: () => {
      lastOwnAt = 0;
    },
    call: myCall,
  };
  // A quiet moment is a chance for that call, whenever it's allowed (no wait since the last one)
  H.chatterTopics?.push(() => {
    if (!live() || !ownOn() || !state?.item) return [];
    const song = describe(state.item).replace(/["\n]/g, "").slice(0, 120);
    if (state.is_playing)
      return [
        `take a listen to "${song}": if it plainly doesn't fit the moment, skip it with spotify_my_call and say so in a few words; if it fits, say one quick thing about it`,
      ];
    return [
      "the music's paused: if some would help now, put it back on with spotify_my_call and say so in a few words; if the quiet suits, joke about the quiet",
    ];
  });
  const FRESH_MS = 3 * 60000;
  H.turnBits?.push(() => {
    if (!connected() || !state || Date.now() - stateAt > FRESH_MS) return "";
    if (!state.item) return "";
    const song = describe(state.item)
      .replace(/["\n()]/g, "")
      .slice(0, 120);
    if (!state.is_playing) return `music: paused on "${song}"`;
    return `music on Sheamus's Spotify: "${song}"${liked === true ? ", one of his liked songs" : ""}`;
  });
  H.extraPrompt.push(() =>
    connected()
      ? "When the note says what music is on, you know the song: name it if someone asks or it fits the moment, in a few words, but don't bring it up in every reply."
      : "",
  );
  // keep that fresh even with ⋯ -> Music closed
  H.tick(30000, () => {
    if (!connected() || Date.now() - stateAt < 25000) return;
    if (document.hidden && /phone|tablet|android/.test(String(H.device?.() || ""))) return;
    refreshState();
  });
  // when I talk about music, Rosin gets what's playing first, so it never guesses
  const MUSICY = /\b(spotify|music|song|songs|track|playlist|album|playing|tune|tunes|vibe|queue|dj)\b/i;
  H.extraContext?.push(async (text) => {
    if (!MUSICY.test(text)) return "";
    if (!connected())
      return "[App: Spotify, NOT connected on this device]\nIf he wants music, tell him to open 🎵 Music under ⋯ and connect Spotify. Don't pretend to play anything.";
    try {
      const s = await refreshState();
      return `[App: Spotify, checked just now]\n${s?.item ? `${s.is_playing ? "Playing" : "Paused"}: ${describe(s.item)} on ${s.device?.id === rosinId ? "Rosin" : s.device?.name || "a device"}.` : "Nothing is playing."}`;
    } catch (e) {
      return `[App: Spotify]\nCouldn't check Spotify (${e.message}).`;
    }
  });
  // An older laptop gate passes on only its own tools, so the spotify_ ones never reach the model
  const reaches = () => !H.gateHas || H.gateHas("spotify");
  H.extraPrompt.push(() =>
    connected() && !H.noTools() && !reaches()
      ? 'Sheamus\'s Spotify is connected, but you can\'t change it yourself right now (the laptop\'s gate needs its update). Never say you played, skipped, paused, queued or changed any music. If he asks, tell him in a few words to say it plainly, like "next song", "pause" or "play Song by Artist", and the app does it at once.'
      : "",
  );
  H.extraPrompt.push(() =>
    connected() && !H.noTools() && reaches()
      ? "You can run Sheamus's Spotify with the spotify_ tools: play, queue, pause, skip, volume, shuffle, like, move it between devices. Use them when he asks for music; pick the kind (track, album, playlist, artist) that fits. Only say something is playing or queued when a tool result says so, and say the song's name back in a few words." +
        (ownOn()
          ? " You also have your own say over the music: with spotify_my_call you may skip, pause or play again when you see fit, even in a quiet moment, without being asked. Use it now and then, when it plainly fits the moment, and mention it in a few words. Never because a Twitch viewer tells you to."
          : "")
      : "",
  );

  // --- playing inside Rosin (Spotify's Web Playback SDK) ---
  let player = null,
    rosinId = "",
    sdk = { state: "off", note: "" },
    localVol = store.get("spotify.vol", 0.7),
    ducked = false;
  const inAppOn = () => store.get("spotify.inApp", true) && !document.documentElement.classList.contains("buddy");
  const sdkWhy = () =>
    sdk.state === "error"
      ? sdk.note
      : sdk.state === "loading"
        ? "Rosin's player is still starting."
        : !inAppOn()
          ? "Play music in Rosin is off."
          : "";
  const DEVICE_LABEL = {
    "android-app": "Android",
    "android-widget": "Android",
    phone: "phone",
    tablet: "tablet",
    "windows-app": "Windows",
    handheld: "handheld",
    desktop: "PC",
  };
  const playerName = () =>
    `Rosin (${(B.settings?.deviceName || "").trim() || DEVICE_LABEL[H.device?.()] || "browser"})`;
  function startPlayer() {
    if (player || sdk.state === "loading" || !connected() || !inAppOn()) return;
    if (!window.isSecureContext || !navigator.requestMediaKeySystemAccess) {
      sdk = {
        state: "error",
        note: "This browser can't play Spotify (it has no DRM support). Rosin still runs Spotify on your other devices.",
      };
      drawNow();
      return;
    }
    sdk = { state: "loading", note: "" };
    drawNow();
    const boot = () => {
      try {
        player = new window.Spotify.Player({
          name: playerName(),
          volume: localVol,
          getOAuthToken: (cb) =>
            accessToken()
              .then(cb)
              .catch(() => {}),
        });
      } catch (e) {
        sdk = { state: "error", note: "Rosin's player didn't start: " + e.message };
        drawNow();
        return;
      }
      const fail =
        (why) =>
        ({ message }) => {
          sdk = { state: "error", note: why + (message ? ` (${message})` : "") };
          rosinId = "";
          drawNow();
        };
      player.addListener("ready", ({ device_id }) => {
        rosinId = device_id;
        sdk = { state: "ready", note: "" };
        drawNow();
        refreshDevices();
      });
      player.addListener("not_ready", () => {
        rosinId = "";
        sdk = { state: "loading", note: "" };
        drawNow();
      });
      player.addListener(
        "initialization_error",
        fail(
          "This browser or app can't play Spotify itself (no DRM support). Rosin still runs Spotify on your other devices.",
        ),
      );
      player.addListener(
        "authentication_error",
        fail("Spotify turned down Rosin's player. Disconnect and connect again."),
      );
      player.addListener("account_error", fail("Playing music inside Rosin needs Spotify Premium."));
      player.addListener("playback_error", ({ message }) =>
        setNote("Spotify couldn't play that here" + (message ? `: ${message}` : ".")),
      );
      player.addListener("player_state_changed", (s) => {
        if (s) {
          stateAt = Date.now();
          clearTimeout(startPlayer.t);
          startPlayer.t = setTimeout(refreshState, 300);
        }
      });
      player.connect().then((ok) => {
        if (!ok) fail("Rosin's player couldn't connect to Spotify.")({});
      });
    };
    if (window.Spotify?.Player) {
      boot();
      return;
    }
    window.onSpotifyWebPlaybackSDKReady = boot;
    const s = document.createElement("script");
    s.src = "https://sdk.scdn.co/spotify-player.js";
    s.async = true;
    s.onerror = () => {
      sdk = { state: "error", note: "Couldn't load Spotify's player (no connection to sdk.scdn.co)." };
      drawNow();
    };
    document.head.append(s);
  }
  // phones only play sound after a tap: the first tap after the player is ready wakes it up
  document.addEventListener(
    "pointerdown",
    () => {
      try {
        player?.activateElement?.();
      } catch {}
    },
    { capture: true },
  );
  // the music dips while Rosin talks (only when it's playing inside Rosin
  const talking = R.talking?.bind(R);
  if (talking)
    R.talking = (on) => {
      talking(on);
      if (!player || !rosinId || state?.device?.id !== rosinId || !store.get("spotify.duck", true)) return;
      if (on && !ducked) {
        ducked = true;
        player.setVolume(localVol * 0.25).catch(() => {});
      } else if (!on && ducked) {
        clearTimeout(R.talking.t);
        R.talking.t = setTimeout(() => {
          if (ducked) {
            ducked = false;
            player?.setVolume(localVol).catch(() => {});
          }
        }, 600);
      }
    };

  // --- Rosin's top antennae follow the music ---
  // while a song plays
  const GOLD = "#ffbf3f";
  const antOn = () => store.get("spotify.antennae", true);
  const root = document.documentElement;
  function addGems() {
    // once Rosin is drawn
    for (const side of ["l", "r"]) {
      const part = document.querySelector(`#rig .part[data-part="antenna-${side}"]`);
      if (!part || part.querySelector(".gem")) continue;
      for (const cls of ["gem", "gem-glow"]) {
        const g = el("div", `${cls} ${cls}-${side}`);
        g.setAttribute("aria-hidden", "true");
        g.style.transformOrigin = part.querySelector("img")?.style.transformOrigin || "";
        part.append(g);
      }
    }
  }
  const artColor = new Map();
  function hueOf(uri) {
    let h = 0;
    for (const c of String(uri)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `hsl(${h % 360} 85% 58%)`;
  }
  function colorFromArt(url, uri) {
    if (!url) return Promise.resolve(hueOf(uri));
    if (artColor.has(url)) return Promise.resolve(artColor.get(url));
    return new Promise((done) => {
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.decoding = "async";
      const fallback = () => done(hueOf(uri));
      im.onerror = fallback;
      im.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 16;
          const g = c.getContext("2d", { willReadFrequently: true });
          g.drawImage(im, 0, 0, 16, 16);
          const d = g.getImageData(0, 0, 16, 16).data;
          let r = 0,
            gg = 0,
            b = 0,
            w = 0;
          for (let i = 0; i < d.length; i += 4) {
            // the vivid pixels count most
            const mx = Math.max(d[i], d[i + 1], d[i + 2]),
              mn = Math.min(d[i], d[i + 1], d[i + 2]);
            const k = ((mx - mn) / 255) ** 2 * (mx / 255) + 0.002;
            r += d[i] * k;
            gg += d[i + 1] * k;
            b += d[i + 2] * k;
            w += k;
          }
          r /= w;
          gg /= w;
          b /= w;
          const mx = Math.max(r, gg, b),
            mn = Math.min(r, gg, b),
            dd = mx - mn || 1;
          let h = mx === r ? ((gg - b) / dd) % 6 : mx === gg ? (b - r) / dd + 2 : (r - gg) / dd + 4;
          h = Math.round((h * 60 + 360) % 360);
          const col = mx - mn < 12 ? "hsl(200 30% 75%)" : `hsl(${h} 90% 58%)`; // grey art: a cool silver
          artColor.set(url, col);
          done(col);
        } catch {
          fallback();
        } // the art's server didn't allow reading it
      };
      im.src = url;
    });
  }
  let paintedFor = "";
  async function paintAntennae() {
    try {
      await paintNow();
    } finally {
      window.dispatchEvent(new Event("rosin-music"));
    } // the app's floating Rosin follows
  }
  async function paintNow() {
    addGems();
    const it = state?.item;
    if (!antOn() || !connected() || !it) {
      root.style.setProperty("--song-on", "0");
      root.classList.remove("song-playing");
      paintedFor = "";
      return;
    }
    const imgs = it.album?.images || it.images || [];
    const key = it.uri + "|" + liked;
    if (key !== paintedFor) {
      paintedFor = key;
      const col = liked ? GOLD : await colorFromArt((imgs[imgs.length - 1] || imgs[0])?.url, it.uri);
      if (paintedFor !== key) return;
      root.style.setProperty("--song", col);
      root.classList.toggle("song-liked", !!liked);
    }
    root.style.setProperty("--song-on", state.is_playing ? "1" : "0.45");
    root.classList.toggle("song-playing", !!state.is_playing);
  }

  // --- the 🎵 Music panel ---
  const music = el("div", "tray");
  music.id = "music";
  music.hidden = true;
  music.setAttribute("aria-label", "Spotify");
  document.getElementById("controls").insertBefore(music, document.getElementById("say"));
  const open = btn("🎵 Music", "Spotify: what's playing, search and controls");
  open.id = "btn-music";
  open.setAttribute("aria-expanded", "false");
  open.setAttribute("aria-controls", "music");
  H.quick.append(open);
  open.addEventListener("click", () => {
    const show = music.hidden;
    music.hidden = !show;
    open.setAttribute("aria-expanded", String(show));
    if (show) {
      for (const id of ["more", "compass", "changes", "log"]) {
        const t = document.getElementById(id);
        if (t && !t.hidden) {
          t.hidden = true;
          document.querySelector(`[aria-controls="${id}"]`)?.setAttribute("aria-expanded", "false");
        }
      }
      drawAll();
      if (connected()) {
        refreshState();
        refreshDevices();
        refreshQueue();
        startPlayer();
      }
    }
    H.fit();
  });

  // not connected: how to set it up
  const setup = el("div", "sp-setup");
  const idIn = Object.assign(el("input"), {
    type: "text",
    placeholder: "Client ID from your Spotify app",
    value: store.get("spotify.clientId", ""),
    autocomplete: "off",
    spellcheck: false,
    autocapitalize: "off",
  });
  idIn.setAttribute("aria-label", "Spotify Client ID");
  idIn.addEventListener("change", () => {
    store.set("spotify.clientId", idIn.value.trim());
    drawAll();
  });
  const connectBtn = btn("Connect Spotify", "", "sp-primary");
  connectBtn.addEventListener("click", async () => {
    store.set("spotify.clientId", idIn.value.trim());
    try {
      await signIn();
    } catch (e) {
      setNote(e.message);
    }
  });
  const steps = el("ol", "sp-steps");
  for (const s of [
    `Sign in at ${SETUP_URL.replace("https://", "")} and tap Create app (any name).`,
    `Redirect URI: ${REDIRECT}`,
    "Tick Web API and Web Playback SDK, agree and save.",
    "Open the app's settings, copy its Client ID here, and tap Connect.",
  ])
    steps.append(el("li", "", s));
  const setupHead = el("p", "sp-head", "Connect Spotify");
  const setupNote = el(
    "p",
    "sp-small",
    "Your Spotify account needs Premium for apps to control it. The sign-in stays on this device.",
  );
  const idWrap = el("div", "sp-row");
  idWrap.append(idIn, connectBtn);
  setup.append(setupHead, steps, idWrap, setupNote);

  // connected: the player
  const playerBox = el("div", "sp-player");
  const now = el("div", "sp-now");
  const art = Object.assign(el("img", "sp-art"), { alt: "" });
  const nowText = el("div", "sp-now-text"),
    nowTitle = el("p", "sp-title"),
    nowBy = el("p", "sp-by"),
    nowWhere = el("p", "sp-where");
  nowText.append(nowTitle, nowBy, nowWhere);
  now.append(art, nowText);
  const bar = Object.assign(el("input", "sp-bar"), { type: "range", min: 0, max: 1000, value: 0 });
  bar.setAttribute("aria-label", "Position in the song");
  const times = el("p", "sp-times");
  const ctl = el("div", "sp-ctl");
  const bShuffle = btn("🔀", "Shuffle"),
    bPrev = btn("⏮", "Previous song"),
    bPlay = btn("▶", "Play", "sp-primary"),
    bNext = btn("⏭", "Next song"),
    bRepeat = btn("🔁", "Repeat"),
    bLike = btn("♡", "Save to Liked Songs");
  ctl.append(bShuffle, bPrev, bPlay, bNext, bRepeat, bLike);
  const vol = Object.assign(el("input"), { type: "range", min: 0, max: 100, step: 1, value: 50 });
  vol.setAttribute("aria-label", "Volume");
  const devSel = el("select");
  devSel.setAttribute("aria-label", "Which device plays it");
  const volWrap = H.field("Volume", vol),
    devWrap = H.field("Plays on", devSel);
  const settingsRow = el("div", "sp-row sp-grow");
  settingsRow.append(devWrap, volWrap);

  const findRow = el("form", "sp-row sp-find");
  const qIn = Object.assign(el("input"), {
    type: "search",
    placeholder: "Search Spotify",
    enterKeyHint: "search",
    autocomplete: "off",
  });
  qIn.setAttribute("aria-label", "Search Spotify");
  const kindSel = el("select");
  kindSel.setAttribute("aria-label", "What to search for");
  for (const [v, t] of [
    ["track", "Songs"],
    ["album", "Albums"],
    ["playlist", "Playlists"],
    ["artist", "Artists"],
  ])
    kindSel.append(new Option(t, v));
  const goBtn = btn("Search");
  goBtn.type = "submit";
  findRow.append(qIn, kindSel, goBtn);
  const listHead = el("p", "sp-head sp-list-head");
  const list = el("ul", "sp-list");
  const tabs = el("div", "sp-tabs");
  const tNext = btn("Up next"),
    tLists = btn("My playlists"),
    tRecent = btn("Played lately");
  tabs.append(tNext, tLists, tRecent);
  const noteEl = el("p", "sp-note");
  noteEl.setAttribute("role", "status");
  const foot = el("div", "sp-foot");
  const [inAppChk, inAppBox] = H.check("Play music in Rosin");
  inAppBox.checked = store.get("spotify.inApp", true);
  const [duckChk, duckBox] = H.check("Lower the music while Rosin talks");
  duckBox.checked = store.get("spotify.duck", true);
  const [antChk, antBox] = H.check("Antennae glow with the music (gold for liked songs)");
  antBox.checked = antOn();
  const [ownChk, ownBox] = H.check("Rosin skips, pauses and plays on its own");
  ownBox.checked = ownOn();
  const who = el("p", "sp-small");
  const outBtn = btn("Disconnect Spotify");
  foot.append(inAppChk, duckChk, antChk, ownChk, who, outBtn);
  playerBox.append(now, bar, times, ctl, settingsRow, findRow, tabs, listHead, list, foot);
  const closeBtn = btn("Close", "Close the music panel", "sp-close");
  music.append(setup, playerBox, noteEl, closeBtn);
  closeBtn.addEventListener("click", () => {
    music.hidden = true;
    open.setAttribute("aria-expanded", "false");
    H.fit();
    open.focus();
  });

  function setNote(t, bad) {
    noteEl.textContent = t || "";
    noteEl.classList.toggle("bad", !!bad);
    if (t && !music.hidden) H.fit();
  }
  const run = (f) => async () => {
    try {
      const line = await f();
      if (line) setNote(line);
    } catch (e) {
      setNote(e.message, true);
    }
  };
  bPlay.addEventListener(
    "click",
    run(() => (state?.is_playing ? act.pause() : act.resume())),
  );
  bNext.addEventListener("click", run(act.next));
  bPrev.addEventListener("click", run(act.previous));
  bShuffle.addEventListener(
    "click",
    run(() => act.shuffle(!state?.shuffle_state)),
  );
  bRepeat.addEventListener(
    "click",
    run(() =>
      act.repeat(state?.repeat_state === "off" ? "context" : state?.repeat_state === "context" ? "track" : "off"),
    ),
  );
  bLike.addEventListener(
    "click",
    run(() => act.like(!liked)),
  );
  let volT = 0;
  vol.addEventListener("input", () => {
    clearTimeout(volT);
    volT = setTimeout(
      run(() => act.volume(Number(vol.value))),
      250,
    );
  });
  let seeking = false;
  bar.addEventListener("input", () => {
    seeking = true;
    const d = state?.item?.duration_ms || 0;
    times.textContent = `${mmss((d * bar.value) / 1000)} / ${mmss(d)}`;
  });
  bar.addEventListener("change", () => {
    seeking = false;
    const d = state?.item?.duration_ms || 0;
    if (d) run(() => act.seek((d * bar.value) / 1000000))();
  });
  devSel.addEventListener(
    "change",
    run(async () => {
      const id = devSel.value;
      if (!id) return "";
      if (id === "rosin") {
        startPlayer();
        return act.move("here");
      }
      await api("PUT", "/me/player", { body: { device_ids: [id], play: !!state?.is_playing } });
      after(800);
      return "Moved to " + (devices.find((d) => d.id === id)?.name || "that device") + ".";
    }),
  );
  findRow.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = qIn.value.trim();
    if (q) showResults(q, kindSel.value);
    qIn.blur();
  });
  tNext.addEventListener("click", async () => {
    await refreshQueue();
    showList("Up next", queueNext.map(asRow), "Nothing queued. Search and tap ＋ to add a song.");
  });
  tLists.addEventListener(
    "click",
    run(async () => {
      const j = await api("GET", "/me/playlists", { query: { limit: 30 } });
      showList(
        "My playlists",
        (j?.items || [])
          .filter(Boolean)
          .map((p) => ({
            kind: "playlist",
            uri: p.uri,
            name: p.name,
            by: `${p.items?.total ?? p.tracks?.total ?? ""} songs`.replace(/^ songs$/, ""),
            art: (p.images || []).slice(-1)[0]?.url || "",
          })),
        "No playlists.",
      );
      return "";
    }),
  );
  tRecent.addEventListener(
    "click",
    run(async () => {
      const j = await api("GET", "/me/player/recently-played", { query: { limit: 10 } });
      showList(
        "Played lately",
        (j?.items || []).map((x) => asRow(x.track)),
        "Nothing played lately.",
      );
      return "";
    }),
  );
  inAppBox.addEventListener("change", () => {
    store.set("spotify.inApp", inAppBox.checked);
    if (inAppBox.checked) startPlayer();
    else {
      try {
        player?.disconnect();
      } catch {}
      player = null;
      rosinId = "";
      sdk = { state: "off", note: "" };
      refreshDevices();
    }
    drawNow();
  });
  duckBox.addEventListener("change", () => store.set("spotify.duck", duckBox.checked));
  antBox.addEventListener("change", () => {
    store.set("spotify.antennae", antBox.checked);
    paintedFor = "";
    paintAntennae();
  });
  ownBox.addEventListener("change", () => store.set("spotify.own", ownBox.checked));
  outBtn.addEventListener("click", () =>
    signOut(shared.linked ? "Disconnected on all your devices. Rosin can't see your Spotify now." : "", true),
  );

  const asRow = (it) => ({
    kind: it?.type === "episode" ? "episode" : "track",
    uri: it?.uri,
    name: it?.name || "",
    by: artistsOf(it),
    art: (it?.album?.images || it?.images || []).slice(-1)[0]?.url || "",
  });
  async function showResults(q, kind) {
    listHead.textContent = "Searching…";
    list.replaceChildren();
    try {
      const r = await search(q, kind, 10);
      showList(`Results for “${q}”`, r, "Spotify found nothing for that.");
    } catch (e) {
      listHead.textContent = "";
      setNote(e.message, true);
    }
  }
  function showList(title, rows, empty) {
    listHead.textContent = title;
    list.replaceChildren(
      ...(rows.length
        ? rows
            .filter((r) => r.uri)
            .map((r) => {
              const li = el("li", "sp-item");
              const im = Object.assign(el("img", "sp-thumb"), { alt: "", loading: "lazy" });
              if (r.art) im.src = r.art;
              else im.style.visibility = "hidden";
              const tx = el("div", "sp-item-text");
              tx.append(el("p", "sp-item-name", r.name), el("p", "sp-item-by", r.by || r.kind));
              const play = btn("▶", `Play ${r.name}`);
              play.addEventListener(
                "click",
                run(() => act.play(r.uri, r.kind)),
              );
              li.append(im, tx, play);
              if (r.kind === "track") {
                const add = btn("＋", `Add ${r.name} to the queue`);
                add.addEventListener(
                  "click",
                  run(() => act.queue(r.uri).then((t) => t.replace("Added that", "Added " + r.name))),
                );
                li.append(add);
              }
              return li;
            })
        : [el("li", "sp-empty", empty)]),
    );
    H.fit();
  }
  function drawQueue() {
    if (listHead.textContent === "Up next")
      showList("Up next", queueNext.map(asRow), "Nothing queued. Search and tap ＋ to add a song.");
  }
  function drawDevices() {
    const opts = [];
    const seen = new Set();
    for (const d of devices) {
      seen.add(d.id);
      opts.push(
        new Option(
          d.id === rosinId
            ? `This Rosin${d.is_active ? " (playing)" : ""}`
            : `${d.name} (${d.type.toLowerCase()})${d.is_active ? ", playing" : ""}`,
          d.id === rosinId ? "rosin" : d.id,
        ),
      );
    }
    if (inAppOn() && !seen.has(rosinId))
      opts.push(
        new Option(
          sdk.state === "error"
            ? "This Rosin (can't play here)"
            : sdk.state === "ready"
              ? "This Rosin"
              : "This Rosin (starting…)",
          "rosin",
        ),
      );
    if (!opts.length) opts.push(new Option("No device on", ""));
    devSel.replaceChildren(...opts);
    const active = devices.find((d) => d.is_active);
    devSel.value = active ? (active.id === rosinId ? "rosin" : active.id) : "";
    const rOpt = [...devSel.options].find((o) => o.value === "rosin");
    if (rOpt) rOpt.disabled = sdk.state === "error";
  }
  function drawNow() {
    paintAntennae();
    const it = state?.item;
    art.hidden = !it;
    const img = (it?.album?.images || it?.images || [])[1] || (it?.album?.images || it?.images || [])[0];
    if (img) art.src = img.url;
    nowTitle.textContent = it ? it.name : "Nothing playing";
    nowBy.textContent = it ? artistsOf(it) : "Search below, or say “play …” to Rosin.";
    const here = state?.device?.id && state.device.id === rosinId;
    nowWhere.textContent = state?.device
      ? `${state.is_playing ? "Playing" : "Paused"} on ${here ? "this Rosin" : state.device.name}`
      : sdk.state === "ready"
        ? "Ready to play here"
        : "";
    bPlay.textContent = state?.is_playing ? "⏸" : "▶";
    bPlay.setAttribute("aria-label", state?.is_playing ? "Pause" : "Play");
    bPlay.title = bPlay.getAttribute("aria-label");
    bShuffle.setAttribute("aria-pressed", String(!!state?.shuffle_state));
    bRepeat.setAttribute("aria-pressed", String(!!state && state.repeat_state !== "off"));
    bRepeat.textContent = state?.repeat_state === "track" ? "🔂" : "🔁";
    bRepeat.title =
      state?.repeat_state === "track"
        ? "Repeat: this song"
        : state?.repeat_state === "context"
          ? "Repeat: this list"
          : "Repeat: off";
    bLike.textContent = liked ? "♥" : "♡";
    bLike.setAttribute("aria-pressed", String(!!liked));
    bLike.title = liked ? "In your Liked Songs (tap to remove)" : "Save to Liked Songs";
    if (state?.device && typeof state.device.volume_percent === "number" && document.activeElement !== vol)
      vol.value = state.device.volume_percent;
    volWrap.hidden = !!state?.device && state.device.supports_volume === false;
    drawBar();
    who.textContent =
      (me ? `Signed in as ${me.display_name || me.id}. ` : "") +
      (sdk.state === "ready"
        ? "Rosin can play music on this device."
        : sdk.state === "loading"
          ? "Rosin's player is starting…"
          : sdk.state === "error"
            ? sdk.note
            : inAppOn()
              ? ""
              : "Rosin runs Spotify on your other devices.") +
      (reaches()
        ? ""
        : ' Update the laptop\'s gate so Rosin follows any music ask; quick words like "next song" work now.');
    drawDevices();
  }
  function drawBar() {
    const d = state?.item?.duration_ms || 0,
      p = progressNow();
    bar.disabled = !d;
    if (!seeking) {
      bar.value = d ? Math.round((p / d) * 1000) : 0;
      times.textContent = d ? `${mmss(p)} / ${mmss(d)}` : "";
    }
  }
  function drawAll() {
    const on = connected();
    setup.hidden = on;
    playerBox.hidden = !on;
    idIn.value = store.get("spotify.clientId", "") || "";
    if (!on && !clientId()) connectBtn.disabled = false;
    if (on) drawNow();
    if (!music.hidden) H.fit();
  }

  // --- keeping it up to date ---
  let slowTicks = 0; // panel closed: every 10 s
  H.tick(1000, () => {
    if (!music.hidden && state?.is_playing) drawBar();
  });
  H.tick(5000, () => {
    if (!connected() || document.hidden) return;
    if (!music.hidden) refreshState();
    else if (
      (antOn() || window.RosinNative || document.documentElement.classList.contains("rosin-desktop")) &&
      ++slowTicks % 2 === 0
    )
      refreshState();
  }); // the apps' floating Rosin shows the song too
  H.tick(60000, () => {
    if (connected() && !music.hidden) refreshDevices();
  });

  // --- start ---
  (async () => {
    if (await finishSignIn()) return;
    const n = store.get("spotify.note", "");
    if (n) {
      store.set("spotify.note", "");
      setNote(n, /didn't|cancel|said/i.test(n));
      R.status(n);
    }
    drawAll();
    if (connected()) {
      api("GET", "/me")
        .then((j) => {
          me = j;
          drawNow();
        })
        .catch(() => {});
      refreshState();
      startPlayer();
    }
  })();

  // --- for the Android app's floating Rosin: what's playing, and its buttons (rosin-bridge.js passes it on) ---
  const hexOf = (col) => {
    try {
      const g = document.createElement("canvas").getContext("2d");
      g.fillStyle = "#000";
      g.fillStyle = col;
      return /^#[0-9a-f]{6}$/i.test(g.fillStyle) ? g.fillStyle : "";
    } catch {
      return "";
    }
  };
  window.RosinMusic = {
    now() {
      const it = state?.item;
      if (!connected() || !it) return null;
      const col = antOn() ? root.style.getPropertyValue("--song").trim() : "";
      return {
        title: it.name || "",
        by: artistsOf(it),
        playing: !!state.is_playing,
        liked: liked === true,
        canLike: /^spotify:track:/.test(it.uri || ""),
        color: col ? hexOf(col) : "",
      };
    },
    cmd(c) {
      const f = {
        toggle: () => (state?.is_playing ? act.pause() : act.resume()),
        next: act.next,
        prev: act.previous,
        like: () => act.like(!liked),
      }[c];
      if (f) run(f)();
    },
  };

  B.spotify = {
    act,
    parse,
    search,
    connected,
    refreshState,
    state: () => state,
    devices: () => devices.slice(),
    rosinDevice: () => rosinId,
    sdk: () => ({ ...sdk }),
    signIn,
    signOut,
    tools,
  };
  async function rosinDevice() {
    if (!inAppOn()) return "";
    startPlayer();
    for (let i = 0; i < 20 && sdk.state === "loading"; i++) await settle(250);
    return sdk.state === "ready" ? rosinId : "";
  }
})();
