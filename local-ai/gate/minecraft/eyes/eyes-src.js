// Rosin's eyes: the browser half of bedrock-eyes.mjs. Draws Rosin's Bedrock world in 3D from where Rosin stands, made
// to look close to the real game: Minecraft's textures (from prismarine-viewer), the sky and light through the day and
// night, the sun, moon, stars and clouds, rain, fog, Rosin's hand and the item it holds, the hotbar, hearts and food,
// mobs and players, and bits flying when a block breaks. Built into ../eyes.js by build-eyes.mjs.
//
// Sheamus, Dec 7: "I want close to a real game view", then "Build it".
/* global THREE, io */
global.THREE = require("three");
const TWEEN = require("@tweenjs/tween.js");
const { Viewer } = require("prismarine-viewer/viewer/lib/viewer");
const Entity = require("prismarine-viewer/viewer/lib/entity/Entity");
const ENTS = require("prismarine-viewer/viewer/lib/entity/entities.json");
const { dispose3 } = require("prismarine-viewer/viewer/lib/dispose");
const sio = require("socket.io-client");
const { Vec3 } = require("vec3");

// The world renderer starts four helpers, each loading worker.js (63 MB; the laptop sends it gzipped, about 3 MB).
// Fetch it once and start every helper from that one copy, so the page downloads it once, not four times.
const RealWorker = window.Worker;
const workerUrl = fetch("worker.js").then((r) => { if (!r.ok) throw new Error("worker.js " + r.status); return r.blob(); }).then((b) => URL.createObjectURL(b));
window.Worker = class {
  constructor(src) {
    this.q = []; this.onmessage = null; this.onerror = null;
    const start = (url) => {
      if (this.dead) return;
      this.w = new RealWorker(url);
      this.w.onmessage = (e) => this.onmessage && this.onmessage(e);
      this.w.onerror = (e) => this.onerror && this.onerror(e);
      for (const [m, t] of this.q) this.w.postMessage(m, t);
      this.q = null;
    };
    if (src === "worker.js") workerUrl.then(start, () => start(src)); else start(src);
  }
  postMessage(m, t) { if (this.w) this.w.postMessage(m, t); else this.q.push([m, t]); }
  terminate() { this.dead = true; if (this.w) this.w.terminate(); }
};

const MODE = document.body.dataset.mode === "third" ? "third" : "first";
const T = (p) => "textures/1.21.4/" + p;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// ---------- renderer and world ----------
let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" }); }
catch (e) { document.body.innerHTML = '<p style="color:#fff;font:600 3vh system-ui;text-align:center;margin-top:40vh">This browser can\'t draw Rosin\'s 3D view. Pick the map in Rosin\'s Minecraft panel.</p>'; throw e; }
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.autoClear = false;
document.body.appendChild(renderer.domElement);

const viewer = new Viewer(renderer);
const scene = viewer.scene, cam = viewer.camera;
// The world arrives lifted 64 blocks (bedrock-eyes.mjs), from y 0 to 383; the renderer only asks for 0 to 255 by itself.
{
  const W = viewer.world, H = 384;
  W.addColumn = function (x, z, chunk) {
    this.loadedChunks[`${x},${z}`] = true;
    for (const w of this.workers) w.postMessage({ type: "chunk", x, z, chunk });
    for (let y = 0; y < H; y += 16) {
      const at = new Vec3(x, y, z);
      this.setSectionDirty(at); this.setSectionDirty(at.offset(-16, 0, 0)); this.setSectionDirty(at.offset(16, 0, 0));
      this.setSectionDirty(at.offset(0, 0, -16)); this.setSectionDirty(at.offset(0, 0, 16));
    }
  };
  W.removeColumn = function (x, z) {
    delete this.loadedChunks[`${x},${z}`];
    for (const w of this.workers) w.postMessage({ type: "unloadChunk", x, z });
    for (let y = 0; y < H; y += 16) {
      this.setSectionDirty(new Vec3(x, y, z), false);
      const key = `${x},${y},${z}`, m = this.sectionMeshs[key];
      if (m) { this.scene.remove(m); dispose3(m); }
      delete this.sectionMeshs[key];
    }
  };
}
cam.fov = 70; cam.near = 0.05; cam.far = 1000; cam.updateProjectionMatrix();
scene.background = null;
scene.fog = new THREE.Fog(0xc0d8ff, 34, 62);

const loader = new THREE.TextureLoader();
const texCache = new Map();
function tex(path, cb) {
  let t = texCache.get(path);
  if (!t) {
    t = loader.load(path, () => { t.ok = true; }, undefined, () => { t.bad = true; });
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
    texCache.set(path, t);
  }
  if (cb) cb(t);
  return t;
}

// ---------- sky ----------
const skyGeo = new THREE.SphereGeometry(500, 32, 16);
skyGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(skyGeo.attributes.position.count * 3), 3));
const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
sky.renderOrder = -10;
scene.add(sky);
function paintSky(top, horizon, below) {
  const p = skyGeo.attributes.position, c = skyGeo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 500;
    const col = y >= 0 ? mix(horizon, top, clamp(Math.pow(y, 0.6) * 1.4, 0, 1)) : mix(horizon, below, clamp(-y * 4, 0, 1));
    c.setXYZ(i, col[0], col[1], col[2]);
  }
  c.needsUpdate = true;
}

const heavens = new THREE.Group();   // turns with the time of day
scene.add(heavens);
function disc(path, size, at) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex(path), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  m.position.copy(at); m.lookAt(0, 0, 0); m.renderOrder = -9;
  heavens.add(m);
  return m;
}
const sun = disc(T("environment/sun.png"), 90, new THREE.Vector3(0, 400, 0));
const moonTex = tex(T("environment/moon_phases.png")).clone();
moonTex.repeat.set(0.25, 0.5); moonTex.needsUpdate = true;
const moon = disc(T("environment/moon_phases.png"), 70, new THREE.Vector3(0, -400, 0));
moon.material.map = moonTex;
const starGeo = new THREE.BufferGeometry();
{
  const a = [];
  for (let i = 0; i < 1500; i++) {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    a.push(r * Math.cos(th) * 450, u * 450, r * Math.sin(th) * 450);
  }
  starGeo.setAttribute("position", new THREE.Float32BufferAttribute(a, 3));
}
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
stars.renderOrder = -9;
heavens.add(stars);

const cloudTex = tex(T("environment/clouds.png"));
cloudTex.wrapS = cloudTex.wrapT = THREE.RepeatWrapping;
const clouds = new THREE.Mesh(new THREE.PlaneGeometry(3072, 3072), new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, opacity: 0.8, alphaTest: 0.05, depthWrite: false, fog: false, side: THREE.DoubleSide }));
clouds.rotation.x = -Math.PI / 2;
clouds.renderOrder = -8;
scene.add(clouds);

// rain: falling streaks around Rosin
const RAIN = 700;
const rainGeo = new THREE.BufferGeometry();
const rainPos = new Float32Array(RAIN * 6);
rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
const rainDrops = Array.from({ length: RAIN }, () => ({ x: (Math.random() - 0.5) * 24, y: Math.random() * 14, z: (Math.random() - 0.5) * 24, v: 11 + Math.random() * 4 }));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0x9fb4e0, transparent: true, opacity: 0.55, fog: false, depthWrite: false }));
rain.frustumCulled = false; rain.visible = false;
scene.add(rain);

// ---------- what Rosin sees: place, sky and HUD from the laptop ----------
const S = { pos: null, yaw: 0, pitch: 0, eye: new THREE.Vector3(), tYaw: 0, tPitch: 0, env: { time: 6000, day: 0, rain: false, dim: "overworld" },
  hud: null, moving: 0, bob: 0, swing: 0, last: performance.now(), ready: false, light: 1 };
const DAY_SKY = [0.47, 0.65, 1.0], NIGHT_SKY = [0.0, 0.0, 0.02], DAY_FOG = [0.75, 0.85, 1.0], NIGHT_FOG = [0.02, 0.03, 0.06], SUNSET = [1.0, 0.5, 0.25];
function applyEnv() {
  const e = S.env, dim = e.dim || "overworld";
  const th = ((e.time - 6000) / 24000) * Math.PI * 2;
  let b = clamp(Math.cos(th) * 2 + 0.5, 0, 1);
  if (e.rain) b *= 0.75;
  let top, fog, below, near = 34, far = 62;
  if (dim === "nether") { top = fog = [0.2, 0.03, 0.03]; below = fog; b = 0.55; near = 6; far = 48; }
  else if (dim === "the_end" || dim === "end") { top = fog = [0.08, 0.05, 0.11]; below = fog; b = 0.45; }
  else {
    top = mix(NIGHT_SKY, DAY_SKY, b); fog = mix(NIGHT_FOG, DAY_FOG, b);
    const k = clamp(1 - Math.abs(Math.cos(th)) / 0.4, 0, 1);   // sunrise and sunset glow
    if (k > 0 && !e.rain) fog = mix(fog, SUNSET, k * 0.55);
    if (e.rain) { const g = (top[0] + top[1] + top[2]) / 3 * 0.6; top = mix(top, [g, g, g], 0.75); fog = mix(fog, [g, g, g], 0.7); }
    below = mix(fog, [0, 0, 0.05], 0.6);
  }
  if (e.water) { fog = [0.05, 0.16, 0.42]; near = 0; far = 14; }
  if (e.lava) { fog = [0.6, 0.1, 0]; near = 0; far = 2; }
  paintSky(top, fog, below);
  scene.fog.color.setRGB(fog[0], fog[1], fog[2]); scene.fog.near = near; scene.fog.far = far;
  S.light = b;
  viewer.ambientLight.intensity = 0.3 + 0.6 * b;
  viewer.directionalLight.intensity = 0.12 + 0.45 * b;
  handAmb.intensity = viewer.ambientLight.intensity; handDir.intensity = viewer.directionalLight.intensity;
  const over = dim === "overworld";
  heavens.visible = over; clouds.visible = over;
  heavens.rotation.z = th;
  sun.material.opacity = e.rain ? 0 : 1; moon.material.opacity = e.rain ? 0 : 1;
  const ph = ((e.day || 0) % 8 + 8) % 8;
  moonTex.offset.set((ph % 4) * 0.25, ph < 4 ? 0.5 : 0);
  stars.material.opacity = e.rain ? 0 : Math.pow(1 - b, 2) * 0.9;
  clouds.material.color.setScalar(0.15 + 0.85 * b);
  rain.visible = !!e.rain && over && !e.water;
}

// ---------- the hand and the held item ----------
const handScene = new THREE.Scene();
const handCam = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 10);
const handAmb = new THREE.AmbientLight(0xffffff, 0.8), handDir = new THREE.DirectionalLight(0xffffff, 0.5);
handDir.position.set(-1, 2, 1);
handScene.add(handAmb, handDir);
const hand = new THREE.Group();
handScene.add(hand);
function skinUV(geo, face, x0, y0, x1, y1) {
  const uv = geo.attributes.uv;
  const d = [[0, 1], [1, 1], [0, 0], [1, 0]];
  for (let k = 0; k < 4; k++) {
    const [u, v] = d[k];
    uv.setXY(face * 4 + k, (x0 + u * (x1 - x0)) / 64, 1 - (y1 - v * (y1 - y0)) / 64);
  }
  uv.needsUpdate = true;
}
const armGeo = new THREE.BoxGeometry(0.25, 0.75, 0.25);
armGeo.translate(0, -0.3, 0);
skinUV(armGeo, 0, 40, 20, 44, 32); skinUV(armGeo, 1, 48, 20, 52, 32); skinUV(armGeo, 2, 44, 16, 48, 20);
skinUV(armGeo, 3, 48, 16, 52, 20); skinUV(armGeo, 4, 44, 20, 48, 32); skinUV(armGeo, 5, 52, 20, 56, 32);
const arm = new THREE.Mesh(armGeo, new THREE.MeshLambertMaterial({ map: tex("textures/1.16.4/entity/steve.png"), transparent: true, alphaTest: 0.1 }));
arm.rotation.set(1.2, 0.3, 0);       // shoulder near the bottom-right corner, fist reaching in toward the middle
arm.position.set(0.5, -0.32, -0.3);
hand.add(arm);
let heldMesh = null, heldName = "";
function setHeld(slot) {
  const name = slot ? slot.name : "";
  if (name === heldName) return;
  heldName = name;
  if (heldMesh) { hand.remove(heldMesh); dispose3(heldMesh); heldMesh = null; }
  arm.visible = !slot || !slot.icon;
  if (!slot || !slot.icon) return;
  const t = tex(slot.icon);
  if (slot.block) {
    heldMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), new THREE.MeshLambertMaterial({ map: t, transparent: true, alphaTest: 0.1 }));
    if (slot.tint) heldMesh.material.color.set(slot.tint);
    heldMesh.position.set(0.4, -0.3, -0.62); heldMesh.rotation.set(0.25, 0.75, 0);
  } else {
    heldMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.52), new THREE.MeshLambertMaterial({ map: t, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide }));
    if (slot.tint) heldMesh.material.color.set(slot.tint);
    heldMesh.position.set(0.38, -0.3, -0.62); heldMesh.rotation.set(0, -1.35, 0.35);
  }
  hand.add(heldMesh);
}

// ---------- mobs, players, dropped items ----------
const ents = new Map();
function nameTag(text) {
  const c = document.createElement("canvas"), g = c.getContext("2d");
  g.font = "48px monospace";
  const w = Math.ceil(g.measureText(text).width) + 24;
  c.width = w; c.height = 64;
  g.fillStyle = "rgba(0,0,0,0.35)"; g.fillRect(0, 0, w, 64);
  g.font = "48px monospace"; g.fillStyle = "#fff"; g.textBaseline = "middle"; g.fillText(text, 12, 34);
  const t = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: true }));
  s.scale.set(w / 64 * 0.3, 0.3, 1); s.position.y = 2.2;
  return s;
}
function entMesh(e) {
  if (e.name === "item") {
    if (!e.icon) return null;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex(e.icon), alphaTest: 0.1 }));
    if (e.tint) s.material.color.set(e.tint);
    s.scale.set(0.35, 0.35, 1); s.position.y = 0.25;
    const g = new THREE.Group(); g.add(s); g.userData.item = s;
    return g;
  }
  if (!ENTS[e.name]) return null;
  try {
    const m = new Entity("1.16.4", e.name, scene).mesh;
    if (e.username) m.add(nameTag(e.username));
    return m;
  } catch { return null; }
}
function entity(e) {
  let m = ents.get(e.id);
  if (e.delete) { if (m) { scene.remove(m); dispose3(m); ents.delete(e.id); } return; }
  if (!m) {
    if (!e.name) return;
    m = entMesh(e);
    if (!m) { ents.set(e.id, null); return; }
    ents.set(e.id, m); scene.add(m);
    if (e.pos) m.position.set(e.pos.x, e.pos.y, e.pos.z);
  }
  if (!m) return;
  if (e.pos) new TWEEN.Tween(m.position).to({ x: e.pos.x, y: e.pos.y, z: e.pos.z }, 110).start();
  if (e.yaw != null && !m.userData.item) {
    const da = (e.yaw - m.rotation.y) % (Math.PI * 2), dy = (2 * da) % (Math.PI * 2) - da;
    new TWEEN.Tween(m.rotation).to({ y: m.rotation.y + dy }, 110).start();
  }
}
// Rosin's own body, seen from behind
let body = null;
if (MODE === "third") { try { body = new Entity("1.16.4", "player", scene).mesh; scene.add(body); } catch {} }

// ---------- bits flying off a broken block ----------
const bits = [];
function broke(b) {
  if (!b.tex || !S.pos) return;
  const dx = b.pos.x - S.pos.x, dz = b.pos.z - S.pos.z;
  if (dx * dx + dz * dz > 100) return;
  const t = tex(b.tex);
  for (let i = 0; i < 16; i++) {
    const tt = t.clone(); tt.needsUpdate = true;
    tt.repeat.set(0.25, 0.25); tt.offset.set(Math.floor(Math.random() * 4) / 4, Math.floor(Math.random() * 4) / 4);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tt, alphaTest: 0.1 }));
    if (b.tint) s.material.color.set(b.tint);
    s.material.color.multiplyScalar(0.6 + 0.4 * S.light);
    const sz = 0.08 + Math.random() * 0.06;
    s.scale.set(sz, sz, 1);
    s.position.set(b.pos.x + 0.2 + Math.random() * 0.6, b.pos.y + 0.2 + Math.random() * 0.6, b.pos.z + 0.2 + Math.random() * 0.6);
    scene.add(s);
    bits.push({ s, v: new THREE.Vector3((Math.random() - 0.5) * 3, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 3), life: 0.5 + Math.random() * 0.5, floor: b.pos.y });
  }
}

// ---------- the HUD: hotbar, hearts, food, crosshair ----------
const css = document.createElement("style");
css.textContent = `#hud{position:fixed;left:50%;bottom:0;transform-origin:bottom center;pointer-events:none}
#hud img,#cross,.slot img{image-rendering:pixelated;position:absolute;display:block}
.cnt{position:absolute;font:bold 8px/8px monospace;color:#fff;text-shadow:1px 1px 0 #3f3f3f}
#cross{left:50%;top:50%;mix-blend-mode:difference;pointer-events:none}
#dead{position:fixed;inset:0;background:rgba(160,0,0,.45);display:none;align-items:center;justify-content:center;font:bold 7vh monospace;color:#fff;text-shadow:3px 3px 0 #3f3f3f}
#wait{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font:600 3.2vh system-ui,sans-serif;color:#fff;text-shadow:0 2px 4px #000}`;
document.head.appendChild(css);
const hud = document.createElement("div"); hud.id = "hud"; document.body.appendChild(hud);
const cross = Object.assign(document.createElement("img"), { id: "cross", src: T("gui/sprites/hud/crosshair.png"), alt: "" }); document.body.appendChild(cross);
const dead = document.createElement("div"); dead.id = "dead"; dead.textContent = "Rosin died!"; document.body.appendChild(dead);
const wait = document.createElement("div"); wait.id = "wait"; wait.textContent = "Rosin is looking around..."; document.body.appendChild(wait);
if (MODE === "third") cross.style.display = "none";
function img(src, x, y, w, h) { const i = document.createElement("img"); i.src = src; i.alt = ""; Object.assign(i.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" }); return i; }
let hudKey = "";
function drawHud() {
  const h = S.hud;
  const g = clamp(Math.floor(Math.min(window.innerWidth / 320, window.innerHeight / 240)), 1, 4);
  hud.style.width = "182px"; hud.style.height = "40px";
  hud.style.transform = `translateX(-50%) scale(${g})`;
  cross.style.width = cross.style.height = 15 * g + "px";
  cross.style.marginLeft = cross.style.marginTop = -7.5 * g + "px";
  dead.style.display = h && h.dead ? "flex" : "none";
  const key = JSON.stringify(h) + g;
  if (key === hudKey) return;
  hudKey = key;
  hud.replaceChildren();
  if (!h) return;
  const top = 18;
  hud.append(img(T("gui/sprites/hud/hotbar.png"), 0, top, 182, 22));
  hud.append(img(T("gui/sprites/hud/hotbar_selection.png"), -1 + (h.held || 0) * 20, top - 1, 24, 23));
  (h.bar || []).forEach((s, i) => {
    if (!s || !s.icon) return;
    const im = img(s.icon, 3 + i * 20, top + 3, 16, 16);
    if (s.tint) im.style.filter = "sepia(1) saturate(4) hue-rotate(50deg) brightness(.8)";
    hud.append(im);
    if (s.count > 1) { const c = document.createElement("div"); c.className = "cnt"; c.textContent = s.count; Object.assign(c.style, { left: 3 + i * 20 + 17 - String(s.count).length * 5 + "px", top: top + 3 + 9 + "px" }); hud.append(c); }
  });
  if (h.mode === "creative" || h.mode === "spectator") return;
  for (let i = 0; i < 10; i++) {
    const x = i * 8, y = top - 10;
    hud.append(img(T("gui/sprites/hud/heart/container.png"), x, y, 9, 9));
    const v = clamp(h.health - i * 2, 0, 2);
    if (v === 2) hud.append(img(T("gui/sprites/hud/heart/full.png"), x, y, 9, 9));
    else if (v === 1) hud.append(img(T("gui/sprites/hud/heart/half.png"), x, y, 9, 9));
    const fx = 182 - 9 - i * 8;
    hud.append(img(T("gui/sprites/hud/food_empty.png"), fx, y, 9, 9));
    const f = clamp(h.food - i * 2, 0, 2);
    if (f === 2) hud.append(img(T("gui/sprites/hud/food_full.png"), fx, y, 9, 9));
    else if (f === 1) hud.append(img(T("gui/sprites/hud/food_half.png"), fx, y, 9, 9));
  }
}

// ---------- the feed ----------
const base = window.location.pathname.replace(/(index\.html)?$/, "").replace(/\/?$/, "/");
const socket = sio({ path: base + "socket.io" });
socket.on("version", (v) => {
  if (!viewer.setVersion(v)) return;
  socket.on("loadChunk", ({ x, z, chunk }) => { viewer.addColumn(x, z, chunk); if (!S.ready) { S.ready = true; wait.style.display = "none"; } });
  socket.on("unloadChunk", ({ x, z }) => viewer.removeColumn(x, z));
  socket.on("blockUpdate", ({ pos, stateId }) => viewer.setBlockStateId(new Vec3(pos.x, pos.y, pos.z), stateId));
});
socket.on("position", ({ pos, yaw, pitch }) => {
  if (S.pos) S.moving = Math.hypot(pos.x - S.pos.x, pos.z - S.pos.z);
  S.pos = pos; S.tYaw = yaw; S.tPitch = pitch;
  if (!S.placed) { S.placed = true; S.eye.set(pos.x, pos.y + 1.62, pos.z); S.yaw = yaw; S.pitch = pitch; }
});
socket.on("entity", entity);
socket.on("env", (e) => { S.env = e; applyEnv(); });
socket.on("hud", (h) => { S.hud = h; setHeld(h.bar ? h.bar[h.held || 0] : null); drawHud(); });
socket.on("swing", () => { S.swing = 1; });
socket.on("broke", broke);
socket.on("disconnect", () => { wait.textContent = "Rosin isn't in the world right now"; wait.style.display = "flex"; S.ready = false; });
socket.on("connect", () => { wait.textContent = "Rosin is looking around..."; });
applyEnv();

// ---------- every frame ----------
const fwd = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
function angleTo(a, b) { const d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d; }
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - S.last) / 1000); S.last = now;
  TWEEN.update();
  if (S.pos) {
    const k = 1 - Math.pow(0.0005, dt);   // smooth catch-up to the 20-a-second updates
    S.eye.lerp(new THREE.Vector3(S.pos.x, S.pos.y + 1.62, S.pos.z), k);
    S.yaw = lerp(S.yaw, angleTo(S.yaw, S.tYaw), k); S.pitch = lerp(S.pitch, S.tPitch, k);
  }
  S.bob += dt * clamp(S.moving * 20, 0, 6) * 2.2;
  const bobY = S.moving > 0.02 ? Math.abs(Math.sin(S.bob)) * 0.04 : 0, bobX = S.moving > 0.02 ? Math.cos(S.bob) * 0.025 : 0;
  if (MODE === "first") {
    cam.position.set(S.eye.x, S.eye.y + bobY * 0.6, S.eye.z);
    cam.rotation.set(S.pitch, S.yaw, 0, "ZYX");
  } else {
    fwd.set(0, 0, -1).applyEuler(new THREE.Euler(S.pitch * 0.4, S.yaw, 0, "ZYX"));
    cam.position.copy(S.eye).addScaledVector(fwd, -4).addScaledVector(up, 0.6);
    cam.lookAt(S.eye);
    if (body && S.pos) { body.position.set(S.eye.x, S.eye.y - 1.62, S.eye.z); body.rotation.y = S.yaw; }
  }
  // the sky, sun, moon, stars and clouds stay around the camera
  sky.position.copy(cam.position); heavens.position.copy(cam.position);
  const drift = (now / 1000) * 0.6;
  clouds.position.set(cam.position.x, 192.33 + 64, cam.position.z);
  cloudTex.offset.set((cam.position.x + drift) / 3072, -cam.position.z / 3072);
  if (rain.visible) {
    for (let i = 0; i < RAIN; i++) {
      const d = rainDrops[i];
      d.y -= d.v * dt;
      if (d.y < -4) { d.y = 10 + Math.random() * 4; d.x = (Math.random() - 0.5) * 24; d.z = (Math.random() - 0.5) * 24; }
      const x = cam.position.x + d.x, y = cam.position.y + d.y, z = cam.position.z + d.z;
      rainPos.set([x, y, z, x, y + 0.7, z], i * 6);
    }
    rainGeo.attributes.position.needsUpdate = true;
  }
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bits[i];
    b.life -= dt;
    b.v.y -= 14 * dt;
    b.s.position.addScaledVector(b.v, dt);
    if (b.s.position.y < b.floor) { b.s.position.y = b.floor; b.v.set(b.v.x * 0.5, 0, b.v.z * 0.5); }
    if (b.life <= 0) { scene.remove(b.s); b.s.material.map.dispose(); b.s.material.dispose(); bits.splice(i, 1); }
  }
  for (const m of ents.values()) if (m && m.userData.item) { m.userData.item.position.y = 0.25 + Math.sin(now / 400 + m.id) * 0.06; }
  // the hand: swings when Rosin digs or hits, bobs when it walks
  if (S.swing > 0) S.swing = Math.max(0, S.swing - dt / 0.3);
  const sw = Math.sin((1 - S.swing) * Math.PI) * (S.swing > 0 ? 1 : 0);
  hand.position.set(bobX - sw * 0.12, -bobY - sw * 0.08, -sw * 0.1);
  hand.rotation.set(-sw * 0.9, sw * 0.4, sw * 0.2);
  hand.visible = MODE === "first" && !(S.hud && S.hud.dead) && S.ready;
  renderer.clear();
  renderer.render(scene, cam);
  if (hand.visible) { renderer.clearDepth(); renderer.render(handScene, handCam); }
}
requestAnimationFrame(frame);

// The hand keeps to the bottom-right on a phone stood up: below a wide screen's shape, its camera widens to match.
function fitHand() {
  const a = window.innerWidth / window.innerHeight;
  handCam.aspect = a;
  handCam.fov = a >= 1.6 ? 70 : Math.min(120, (2 * Math.atan((Math.tan((35 * Math.PI) / 180) * 1.6) / a) * 180) / Math.PI);
  handCam.updateProjectionMatrix();
}
fitHand();
window.addEventListener("resize", () => {
  cam.aspect = window.innerWidth / window.innerHeight;
  cam.updateProjectionMatrix(); fitHand();
  renderer.setSize(window.innerWidth, window.innerHeight);
  hudKey = ""; drawHud();
});
drawHud();
window.rosinEyes = { S, ents, viewer };   // for the page tests
