const ALL = __DATA__;
const qs = new URLSearchParams(location.search);
const SZ = qs.get("size") === "20" ? 20 : 10;
const SIZE_LABEL = SZ === 20 ? "7' × 20'" : "7' × 10'";
const EMBED = qs.get("embed") === "1";
const BOX = document.body.dataset.kind === "box";
const D = { ...(BOX ? ALL.box : ALL.sizes)[SZ], text: ALL.text };
document.body.classList.toggle("rm-embed", EMBED);
document.querySelectorAll("[data-fig]").forEach((f) => { if (Number(f.dataset.fig) !== SZ) f.remove(); });
const P = D.P;
const doorKit = makeDoors({ extrude, solidSvg, lineSvg, pathOf, iso, towardViewer, depthOf, segment }, P, D.geom.L);
const stage = document.querySelector(".rm-stage");
const svg = stage.querySelector("svg");
const readout = document.querySelector("[data-readout]");
const status = document.querySelector("[data-status]");
const $ = (sel) => svg.querySelector(sel);
const $$ = (sel) => [...svg.querySelectorAll(sel)];
const doorsG = $('[data-part="doors"]');
const evFans = $$('[data-fan="evap"]');
const coFans = $$('[data-fan="cond"]');
const ledGen = $('[data-led="gen"]');
const tints = { wall: $('[data-tint="wall"]'), front: $('[data-tint="front"]'), floor: $('[data-tint="floor"]') };
const frost = $('[data-part="frost"]');
const airs = $$("[data-air]");
const pulse = $('[data-pulse="up"]');
const tempText = $('[data-part="temp"]');
const pointer = $('[data-part="pointer"]');
const dialG = $('[data-dial="set"]');
const genItems = $$('.it[data-name^="gen."]');
const genSrc = $$('.it[data-name^="gen."], .it[data-name^="cord:"], .it[data-name^="cord.shell"], .it[data-name^="cord.end"]');
const bldSrc = $$('.it[data-name^="bld."], .it[data-name^="cord.bld"]');
bldSrc.forEach((g) => g.setAttribute("data-src", "bld"));
const btn = (name) => document.querySelector(`[data-act="${name}"]`);
const still = matchMedia("(prefers-reduced-motion: reduce)");

// ---------------------------------------------------------------- model (SI-ish, seconds and degrees C)
const AMBIENT = 22;
const COIL = -10; // coil target is min(COIL, set - 8)
// Three modes only (no degrees are ever shown): the numbers below only drive the animation.
const MODES = { frozen: { set: -18, lcd: "lcdFrozen", name: "mFrozen" }, chilled: { set: 3, lcd: "lcdChilled", name: "mChilled" }, heat: { set: 21, lcd: "lcdHeat", name: "mHeat" } };
const MODE_ORDER = ["frozen", "chilled", "heat"];
const WINTER = -6; // outside air assumed in heating mode
const KH = 0.12; // heater, degrees per second at full fan
const KC = 0.07; // cooling per second per degree between air and coil, at full fan
const KW = 0.004; // leak through the sandwich walls
const KD = 0.08; // extra exchange with the outside when the doors are open
const S = {
  gen: false, rpm: 0, doors: false, near: 0, far: 0, T: 20, coil: 20, comp: false, cp: 0, fan: 0,
  mode: "chilled", set: 3, bld: BOX, bm: BOX ? 1 : 0, angE: 0, angC: 0, flow: 0, clock: 0, ledTick: 0,
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

function step(dt) {
  const calm = still.matches;
  S.rpm = calm ? (S.gen ? 1 : 0) : ease(S.rpm, S.gen ? 1 : 0, dt, 1.1);
  if (Math.abs(S.rpm - (S.gen ? 1 : 0)) < 0.002) S.rpm = S.gen ? 1 : 0;
  const powered = S.rpm > 0.85;
  S.hp = S.hp ?? 0;
  S.fan = calm ? (powered ? 1 : 0) : ease(S.fan, powered ? 1 : 0, dt, 0.9);
  const heat = S.mode === "heat";
  const amb = heat ? WINTER : AMBIENT;
  // thermostat with hysteresis (cooling modes: compressor, heating mode: heater)
  if (powered && !heat) {
    if (S.T > S.set + 0.9) S.comp = true;
    else if (S.T < S.set + 0.25) S.comp = false;
  } else S.comp = false;
  if (powered && heat) {
    if (S.T < S.set - 0.9) S.heater = true;
    else if (S.T > S.set - 0.25) S.heater = false;
  } else S.heater = false;
  S.hp = calm ? (S.heater ? 1 : 0) : ease(S.hp, S.heater ? 1 : 0, dt, 0.8);
  S.cp = calm ? (S.comp ? 1 : 0) : ease(S.cp, S.comp ? 1 : 0, dt, 0.8);
  const coilTarget = S.cp > 0.05 ? Math.min(COIL, S.set - 8) : powered ? S.T - 1.5 : S.T;
  S.coil = ease(S.coil, coilTarget, dt, S.cp > 0.05 ? 2.4 : 0.7);
  const door = Math.max(S.near, S.far) / 100;
  const cooling = KC * S.fan * Math.max(0, S.T - S.coil);
  const gain = (KW + KD * door) * (amb - S.T);
  S.T += (gain - cooling + KH * S.fan * S.hp) * dt;
  S.T = clamp(S.T, -20, 26);
  // doors
  const goal = S.doors ? 100 : 0;
  S.near = calm ? goal : ease(S.near, goal, dt, 0.34);
  S.far = calm ? goal : ease(S.far, goal, dt, 0.46);
  if (Math.abs(S.near - goal) < 0.05) S.near = goal;
  if (Math.abs(S.far - goal) < 0.05) S.far = goal;
  if (!calm) {
    S.angE += S.fan * 620 * dt;
    S.angC += Math.max(S.cp, S.hp) * S.fan * 480 * dt;
    S.flow += S.fan * 46 * dt;
  }
  S.bm = calm ? (S.bld ? 1 : 0) : ease(S.bm, S.bld ? 1 : 0, dt, 0.9);
  if (Math.abs(S.bm - (S.bld ? 1 : 0)) < 0.002) S.bm = S.bld ? 1 : 0;
  S.clock += dt;
}

function setMode(m) {
  S.mode = m;
  S.set = MODES[m].set;
}

// ---------------------------------------------------------------- drawing
const fmt = (v, digits = 1) => v.toLocaleString(lang === "fr" ? "fr-CA" : "en-CA", { minimumFractionDigits: digits, maximumFractionDigits: digits });
let lastDoors = "";
let lastText = "";
function draw() {
  const key = S.near.toFixed(1) + "/" + S.far.toFixed(1);
  if (key !== lastDoors) {
    lastDoors = key;
    doorsG.innerHTML = doorKit.svg(S.near, S.far);
  }
  evFans.forEach((g) => g.setAttribute("transform", `rotate(${S.angE.toFixed(1)})`));
  coFans.forEach((g) => g.setAttribute("transform", `rotate(${(-S.angC).toFixed(1)})`));
  const heatMode = S.mode === "heat";
  stage.dataset.mode = S.mode;
  const cold = heatMode ? clamp((S.T - WINTER) / 30, 0, 1) : clamp((AMBIENT - S.T) / 30, 0, 1);
  tints.wall.style.opacity = (0.5 * cold).toFixed(3);
  tints.front.style.opacity = (0.42 * cold).toFixed(3);
  tints.floor.style.opacity = (0.38 * cold).toFixed(3);
  frost.style.opacity = clamp((-S.coil - 0.5) / 10, 0, 1).toFixed(3);
  const lit = S.fan * (0.35 + 0.65 * cold);
  airs.forEach((p, i) => {
    p.style.opacity = (lit * 0.95).toFixed(3);
    p.style.strokeDashoffset = (-S.flow * (1 + i * 0.08)).toFixed(2);
  });
  const powered = S.rpm > 0.85;
  pulse.style.opacity = powered ? "0.95" : "0";
  pulse.style.strokeDashoffset = (-S.clock * 18).toFixed(2);
  if (ledGen) { if (powered) ledGen.setAttribute("data-on", ""); else ledGen.removeAttribute("data-on"); }
  const shake = S.rpm > 0.1 && !still.matches ? `translate(${(Math.sin(S.clock * 61) * 0.22 * S.rpm).toFixed(2)} ${(Math.sin(S.clock * 83) * 0.2 * S.rpm).toFixed(2)})` : "";
  genItems.forEach((g) => g.setAttribute("transform", shake));
  genSrc.forEach((g) => { g.style.opacity = (1 - S.bm).toFixed(3); g.style.display = S.bm > 0.995 ? "none" : ""; g.style.pointerEvents = S.bm > 0.5 ? "none" : ""; });
  bldSrc.forEach((g) => { g.style.opacity = S.bm.toFixed(3); g.style.display = S.bm < 0.005 ? "none" : ""; });
  btn("srcgen").setAttribute("aria-pressed", String(!S.bld));
  btn("srcbld").setAttribute("aria-pressed", String(S.bld));
  const tx = TX[lang];
  tempText.textContent = tx[MODES[S.mode].lcd];
  pointer.setAttribute("transform", `rotate(${(MODE_ORDER.indexOf(S.mode) - 1) * 135})`);
  MODE_ORDER.forEach((m) => btn("m" + m).setAttribute("aria-pressed", String(S.mode === m)));
  const gen = S.bld ? (!S.gen ? tx.offB : powered ? tx.onB : tx.startingB) : (!S.gen ? tx.off : powered ? tx.on : tx.starting);
  const doorsText = S.doors ? tx.open : tx.closed;
  const modeName = tx[MODES[S.mode].name];
  const text = stage.clientWidth < 560 ? `${SIZE_LABEL} · ${gen} · ${modeName}` : `${SIZE_LABEL} · ${gen} · ${modeName} · ${doorsText}`;
  if (text !== lastText) {
    lastText = text;
    readout.textContent = text;
  }
  btn("power").setAttribute("aria-pressed", String(S.gen));
  btn("doors").setAttribute("aria-pressed", String(S.doors));
}

// ---------------------------------------------------------------- loop
let frame = 0;
let last = 0;
let visible = false;
function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 20) : 1 / 60;
  last = now;
  if (touring) tour(dt);
  // sub-step so the thermal model stays smooth under big frames
  step(dt);
  draw();
  const settled = !S.gen && S.rpm === 0 && S.fan < 0.002 && S.near === (S.doors ? 100 : 0) && S.far === (S.doors ? 100 : 0) && S.cp < 0.002 && S.hp < 0.002 && Math.abs(S.T - (S.mode === "heat" ? WINTER : AMBIENT)) < 0.02 && S.bm === (S.bld ? 1 : 0) && !touring;
  frame = visible && !document.hidden && !settled ? requestAnimationFrame(tick) : 0;
}
const run = () => {
  if (!frame && visible) {
    last = 0;
    frame = requestAnimationFrame(tick);
  }
};
new IntersectionObserver((entries) => {
  visible = entries[entries.length - 1].isIntersecting;
  if (visible) run();
}, { rootMargin: "120px 0px" }).observe(stage);

// ---------------------------------------------------------------- controls
let touring = !still.matches;
let tourT = 0;
let idleTimer = 0;
const SCRIPT = [
  [1.2, () => (S.gen = true)],
  [26, () => (S.doors = true)],
  [31, () => (S.doors = false)],
  [40, () => setMode("frozen")],
  [54, () => setMode("chilled")],
  [62, () => setMode("heat")],
  [72, () => setMode("chilled")],
  [76, () => (S.gen = false)],
  [94, () => 0],
];
let tourIndex = 0;
function tour(dt) {
  tourT += dt;
  while (tourIndex < SCRIPT.length && tourT >= SCRIPT[tourIndex][0]) SCRIPT[tourIndex++][1]();
  if (tourIndex >= SCRIPT.length) {
    tourIndex = 0;
    tourT = 0;
  }
}
const say = () => {
  const tx = TX[lang];
  status.textContent = `${S.gen ? tx.on : tx.off}, ${S.doors ? tx.open : tx.closed}, ${tx.set} ${tx[MODES[S.mode].name]}`;
};
function touch() {
  touring = false;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (still.matches) return;
    touring = true;
    tourT = 0;
    tourIndex = 0;
    run();
  }, 30000);
  run();
}
const act = {
  power: () => { S.gen = !S.gen; },
  srcgen: () => { S.bld = BOX; applyLang(); },
  srcbld: () => { S.bld = true; applyLang(); },
  doors: () => { S.doors = !S.doors; },
  mfrozen: () => setMode("frozen"),
  mchilled: () => setMode("chilled"),
  mheat: () => setMode("heat"),
  up: () => setMode(MODE_ORDER[Math.min(2, MODE_ORDER.indexOf(S.mode) + 1)]),
  down: () => setMode(MODE_ORDER[Math.max(0, MODE_ORDER.indexOf(S.mode) - 1)]),
};
document.querySelectorAll("[data-act]").forEach((b) => {
  const name = b.dataset.act;
  if (name === "lang") return;
  b.addEventListener("click", () => { act[name](); touch(); say(); draw(); });
});
$$('.it[data-name^="gen."]').forEach((g) => g.addEventListener("click", () => { act.power(); touch(); say(); }));
doorsG.addEventListener("click", () => { act.doors(); touch(); say(); });
doorsG.style.cursor = "pointer";
stage.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (key === "g") act.power();
  else if (key === "s") { if (BOX) return; S.bld ? act.srcgen() : act.srcbld(); }
  else if (key === "p" || key === "d") act.doors();
  else if (e.key === "ArrowRight" || e.key === "ArrowUp") act.up();
  else if (e.key === "ArrowLeft" || e.key === "ArrowDown") act.down();
  else return;
  e.preventDefault();
  touch();
  say();
  draw();
});
// drag the set-point knob (angle in the knob's own face plane)
const hit = dialG;
dialG.style.cursor = "grab";
let dragging = false;
function dialTo(e) {
  const m = dialG.getScreenCTM();
  if (!m) return;
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const l = pt.matrixTransform(m.inverse());
  const a = clamp((Math.atan2(l.x, -l.y) * 180) / Math.PI, -135, 135);
  setMode(a < -67 ? "frozen" : a > 67 ? "heat" : "chilled");
  touch();
  draw();
}
hit.addEventListener("pointerdown", (e) => { dragging = true; hit.setPointerCapture(e.pointerId); e.stopPropagation(); dialTo(e); });
hit.addEventListener("pointermove", (e) => { if (dragging) dialTo(e); });
hit.addEventListener("pointerup", () => { dragging = false; say(); });
hit.addEventListener("click", (e) => e.stopPropagation());

// ---------------------------------------------------------------- language
const TX = { fr: D.text.fr, en: D.text.en };
let lang = qs.get("lang") === "en" ? "en" : "fr";
function applyLang() {
  const t = TX[lang];
  document.documentElement.lang = lang;
  document.querySelector('[data-corner="title"]').textContent = BOX ? t.titleBox : t.title;
  document.querySelector('[data-corner="hint"]').textContent = BOX ? t.hintBox : t.hint;
  document.querySelectorAll("[data-dim]").forEach((el) => { el.textContent = t["dim" + el.dataset.dim]; });
  document.querySelector(".rm-note").textContent = t.doorNote;
  document.querySelector(".iso-caption").textContent = (BOX ? t.captionBox : t.caption).replace("{size}", SIZE_LABEL).replace("{weight}", SZ === 20 || BOX ? "" : t.weight10);
  document.querySelectorAll(".iso-key").forEach((el, i) => { el.lastChild.textContent = t.keys[i][1]; });
  document.querySelector('[data-t="power"]').textContent = S.bld ? t.powerB : t.power;
  document.querySelector('[data-t="srcgen"]').textContent = t.srcgen;
  document.querySelector('[data-t="srcbld"]').textContent = t.srcbld;
  document.querySelector('[data-t="doors"]').textContent = t.doors;
  for (const m of MODE_ORDER) document.querySelector(`[data-t="${MODES[m].name}"]`).textContent = t[MODES[m].name];
  stage.setAttribute("aria-label", BOX ? t.ariaBox : t.aria);
  const b = btn("lang");
  b.textContent = lang === "fr" ? "EN" : "FR";
  b.lang = lang === "fr" ? "en" : "fr";
  lastText = "";
  draw();
}
btn("lang").addEventListener("click", () => { lang = lang === "fr" ? "en" : "fr"; applyLang(); });

draw();
if (still.matches) {
  S.gen = false;
}

document.addEventListener("visibilitychange", () => { if (!document.hidden && visible) run(); });
window.__rm = { S, SZ, act, draw, step, applyLang };
applyLang();
