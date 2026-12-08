// Arctic Cargo: refrigerated trailer, side wall cut away. Builds remorque.html (standalone).
// node build.mjs [--audit] [--dark]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const KIT_ROOT = "C:/Users/AlexandreBrienAKABIn/.claude/skills/anatomy";
const kit = (p) => import(pathToFileURL(join(KIT_ROOT, p)).href);
const k = await kit("kit/iso-kit.mjs");
const G = await kit("kit/lathe.mjs");
const { tubePieces, tubeSvg } = await kit("kit/tube.mjs");
const A = await kit("kit/audit.mjs");
const { kitScript } = await kit("scripts/inline-kit.mjs");
const { makeDoors } = await import("./doors.mjs");

const HERE = dirname(fileURLToPath(import.meta.url));
const THEME = process.argv.includes("--dark") ? "dark" : "light";

// ---------------------------------------------------------------- world
const W = 860;
const H = 640;
const AZIMUTH = 57;
const ELEVATION = 31;

const SIZE = process.argv.includes("--size=20") ? 20 : 10;
const L = SIZE === 20 ? 600 : 300; // box length (x), front wall at x = 0, doors at x = L
const DX = L - 300;
const AXS = SIZE === 20 ? 120 : 0;
const HW = 105; // half width
const Z0 = 34; // underside of the box
const ZF = 44; // top of the floor
const ZR = 284; // underside of the roof
const ZT = 292; // top of the roof
const PLATE = { x: -160, y: -150, w: 676 + (process.argv.includes("--size=20") ? 300 : 0), d: 300, r: 12 };
const PLATE_H = 6;
const AXLES = [136 + (process.argv.includes("--size=20") ? 120 : 0), 204 + (process.argv.includes("--size=20") ? 120 : 0)];
const AXC = (AXLES[0] + AXLES[1]) / 2;
const WHEEL_X = 170;
const EVD = 63;
const WHEEL_R = 29;
const GZ = -14; // the ground sits below the box so the axle clears the frame
const WHEEL_Z = GZ + WHEEL_R;
const WHEEL_Y = 112; // inner face of the tyre
const TYRE_W = 18;

const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, GZ - PLATE_H, GZ),
    [8, -52, 330],
    [62, 52, 330],
    [500 + DX, 100, 220],
    [500 + DX, -100, 220],
  ],
  W,
  H,
  { pad: 30, azimuth: AZIMUTH, elevation: ELEVATION },
);
const V = G.viewOf(P);
const KS = G.scaleOf(P);
const at = (p) => k.iso(p, P);
const S = (paths, style) => k.solidSvg(paths, style);
const Ln = (d, style) => k.lineSvg(d, style);
const Dots = (points, style) => k.dotsSvg(points, style);
const Faded = (list, style) => k.fadedSvg(list, style);
const f2 = (v) => Math.round(v * 100) / 100;
const path3 = (points, closed = false) => k.pathOf(points.map(at), closed);
const seg3 = (...pairs) => pairs.map(([a, b]) => k.segment(a, b, P)).join("");

const R = A.recorder(P);
const record = R.solid;
function put(name, ref, svg, shapes = [], { bias = 0, ...rest } = {}) {
  return R.put({ name, at: ref, bias, svg, shapes, piece: "", ...rest });
}

// ---------------------------------------------------------------- prism / box / turned helpers
const signed = (poly) => poly.reduce((a, [x, y], i) => {
  const [x2, y2] = poly[(i + 1) % poly.length];
  return a + x * y2 - x2 * y;
}, 0);
const screenOriented = (pts) => (signed(pts) < 0 ? [...pts].reverse() : pts);
function runsOf(flags, want) {
  const count = flags.length;
  const runs = [];
  const start = flags.findIndex((flag, index) => flag !== flags[(index + count - 1) % count]);
  if (start < 0) return flags[0] === want ? [Array.from({ length: count + 1 }, (_, index) => index % count)] : [];
  let run = null;
  for (let step = 0; step < count; step++) {
    const index = (start + step) % count;
    if (flags[index] === want) {
      if (!run) run = [index];
      run.push((index + 1) % count);
    } else if (run) {
      runs.push(run);
      run = null;
    }
  }
  if (run) runs.push(run);
  return runs;
}
function prismPaths(F, poly, s0, s1) {
  const ring = signed(poly) > 0 ? poly : [...poly].reverse();
  const n = ring.length;
  const W3 = (s, [x, y]) => [F.o[0] + F.a[0] * s + F.u[0] * x + F.v[0] * y, F.o[1] + F.a[1] * s + F.u[1] * x + F.v[1] * y, F.o[2] + F.a[2] * s + F.u[2] * x + F.v[2] * y];
  const capNear = G.dot3(F.a, V) > 0;
  const [nearS, farS] = capNear ? [s1, s0] : [s0, s1];
  const near = ring.map((p) => at(W3(nearS, p)));
  const far = ring.map((p) => at(W3(farS, p)));
  const normals = ring.map(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % n];
    return G.unit3(G.add3(G.mul3(F.u, y1 - y0), G.mul3(F.v, -(x1 - x0))));
  });
  const facing = normals.map((m) => G.dot3(m, V) > 1e-9);
  const outline = [];
  const crease = [];
  for (const run of runsOf(facing, false)) outline.push(k.pathOf(run.map((i) => near[i])));
  for (const run of runsOf(facing, true)) {
    crease.push(k.pathOf(run.map((i) => near[i])));
    outline.push(k.pathOf(run.map((i) => far[i])));
  }
  for (let i = 0; i < n; i++) if (facing[(i + n - 1) % n] !== facing[i]) outline.push(k.pathOf([near[i], far[i]]));
  const parts = [k.pathOf(screenOriented(near), true), k.pathOf(screenOriented(far), true)];
  const buckets = [[], [], [], [], []];
  for (let i = 0; i < n; i++) {
    if (!facing[i]) continue;
    const quad = screenOriented([near[i], near[(i + 1) % n], far[(i + 1) % n], far[i]]);
    parts.push(k.pathOf(quad, true));
    buckets[G.toneOf(normals[i], P)].push(k.pathOf(quad, true));
  }
  const capTone = G.toneOf(capNear ? F.a : G.mul3(F.a, -1), P);
  buckets[capTone].push(k.pathOf(screenOriented(near), true));
  return { fill: parts.join(""), outline: outline.join(""), crease: crease.join(""), top: buckets[4].join(""), shades: buckets.slice(0, 4).map((b) => b.join("")) };
}
const FZ = G.frameOf([0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
function prism(name, F, poly, s0, s1, style = {}, { extra = "", inner = "", bias = 0, ref, owner } = {}) {
  const shape = record(A.prism(F, poly, s0, s1, { name, owner }));
  const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length;
  const cy = poly.reduce((a, p) => a + p[1], 0) / poly.length;
  const centre = G.add3(G.add3(G.add3(F.o, G.mul3(F.a, (s0 + s1) / 2)), G.mul3(F.u, cx)), G.mul3(F.v, cy));
  put(name, ref ?? centre, S(prismPaths(F, poly, s0, s1), { tone: "mid", ...style, inner }) + extra, [shape], { bias });
  return shape;
}
const rect = (u0, u1, v0, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
function box(name, [x0, y0, z0], [x1, y1, z1], style = {}, { r = 0.4, steps = 2, bevel = 0, extra = "", inner = "", bias = 0, owner } = {}) {
  const plan = { x: x0, y: y0, w: x1 - x0, d: y1 - y0, r };
  const shape = record(A.slab(plan, z0, z1 - z0, { name, owner }, steps));
  put(name, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], S(k.slabOf(plan, z0, z1 - z0, P, steps, bevel), { tone: "mid", ...style, inner }) + extra, [shape], { bias });
  return shape;
}
function turned(name, F, profile, style = {}, { extra = "", inner = "", bias = 0, smooth, steps, rims, bevel = 0, owner } = {}) {
  const opts = { bevel, ...(smooth !== undefined ? { smooth } : {}), ...(steps ? { steps } : {}), ...(rims ? { rims } : {}) };
  const paths = G.solidOf(profile, F, P, opts);
  const mid = (profile[0][0] + profile[profile.length - 1][0]) / 2;
  const shape = record(A.solid(F, profile, { name, owner }));
  put(name, G.add3(F.o, G.mul3(F.a, mid)), S(paths, { tone: "mid", ...style, inner }) + extra, [shape], { bias });
  return shape;
}
const disc = (name, F, s0, s1, r, style = {}, options = {}) => turned(name, F, [[s0, r], [s1, r]], style, options);
function ball(name, c, r, style = {}, { bias = 0, extra = "" } = {}) {
  const shape = record(A.ball(c, r, { name }));
  put(name, c, S(G.sphereOf(c, r, P, { steps: 28 }), { tone: "mid", ...style }) + extra, [shape], { bias });
  return shape;
}
function planeMatrix(o, ex, ey) {
  const p0 = at(o);
  const px = at(G.add3(o, ex));
  const py = at(G.add3(o, ey));
  const v = (x) => x.toFixed(4);
  return `matrix(${v(px[0] - p0[0])} ${v(px[1] - p0[1])} ${v(py[0] - p0[0])} ${v(py[1] - p0[1])} ${p0[0].toFixed(2)} ${p0[1].toFixed(2)})`;
}
const CABLES = [];
function cable(name, points, r = 0.5, { tone = "mid", bend = 3, ends = [true, true], shells = [false, false], rings, maxLength = 16, bias = 0.05, limp = true } = {}) {
  const route = G.fillet(points, Math.max(bend, r * 2.6), 10, { P, tube: r });
  const total = G.pathLength(route);
  const SHELL = Math.max(1.6, r * 2.4);
  const gaps = [...(shells[0] ? [[0, SHELL]] : []), ...(shells[1] ? [[total - SHELL, total]] : [])];
  R.route(name, route, r, { gaps, limp, rims: shells.map((on) => (on ? r * 1.9 : r)) });
  CABLES.push(name);
  tubePieces(route, r, P, { maxLength, spacing: Math.max(0.6, Math.min(1.6, r)), gaps, ...(rings ? { rings } : {}) }).forEach((piece, index) =>
    put(`${name}:${index}`, piece.mid, tubeSvg(piece, { tone }), [A.tube(piece.points, piece.radii)], { bias, route: name, chunk: index, attrs: ` data-route="${name}" data-chunk="${index}"` }),
  );
  [0, 1].forEach((index) => {
    const end = index ? route[route.length - 1] : route[0];
    if (shells[index]) {
      const tangent = G.tangentAlong(route, index ? total : 0);
      const F = G.frameAlong(end, tangent);
      const [s0, s1] = index ? [-SHELL, 0] : [0, SHELL];
      const shape = record(A.disc(F, s0, s1, r * 1.9, { name: `${name}.shell${index}`, owner: name }));
      put(`${name}.shell${index}`, G.add3(end, G.mul3(tangent, (s0 + s1) / 2)), S(G.disc(s0, s1, r * 1.9, F, P, { steps: 20, bevel: 0.2 }), { tone: "mid" }), [shape], { bias: bias + 0.1 });
    } else if (ends[index]) {
      put(`${name}.end${index}`, end, Dots([at(end)], { size: Math.max(0.5, r * KS * 0.9), tone: "hi" }), [A.ball(end, Math.max(0.5, r * KS * 0.9) / KS, { name: `${name}.end${index}`, owner: name })], { bias: bias + 0.15 });
    }
  });
  return route;
}

// section of a sandwich panel on a face: skin | foam | liner. Lines on faces end on the face's edges.
function sectionDots(face, [a0, a1], [b0, b1], gap, fn) {
  const pts = [];
  for (let a = a0; a <= a1 + 1e-6; a += gap) for (let b = b0; b <= b1 + 1e-6; b += gap) pts.push(at(fn(a, b)));
  return pts;
}

// ---------------------------------------------------------------- back: ground plate
const back = [];
back.push(`<path class="iso-halo" d="${k.haloOf(PLATE, GZ - PLATE_H, PLATE_H, P)}"/>`);
back.push(S(k.slabOf(PLATE, GZ - PLATE_H, PLATE_H, P, 10, 1.2), { tone: "lo", inner: Ln(k.sideSeam(PLATE, GZ - 2.5, P, 10), { tone: "faint" }) }));
record(A.slab(PLATE, GZ - PLATE_H, PLATE_H, { name: "stand.plate", ground: true }, 10));
back.push(Ln(k.planOutline(k.insetPlan(PLATE, 6), GZ, P, 10), { tone: "lo" }));
const screws = k.corners(PLATE, 12);
back.push(Ln(screws.map(([x, y]) => k.ring(x, y, 2.4, GZ, P, 16)).join(""), { tone: "lo" }));
back.push(Dots(screws.map(([x, y]) => at([x, y, GZ])), { size: 0.55 }));
// parking bay: two paint lines, a ruler strip along the near edge
back.push(Ln(seg3([[-140, -144, GZ], [-140, 144, GZ]], [[498 + DX, -144, GZ], [498 + DX, 144, GZ]]), { tone: "faint" }));
const STRIP = { x: -140, y: PLATE.y + PLATE.d - 18, w: 628 + DX, d: 7, r: 1 };
back.push(S(k.slabOf(STRIP, GZ, 0.6, P, 3), { tone: "lo", crease: "none" }));
const ticks = k.topTicks(STRIP.x + 6, STRIP.x + STRIP.w - 6, 10, 5, STRIP.y + 0.8, GZ + 0.6, [2, 3.8], P);
back.push(Ln(ticks.minor, { tone: "lo" }), Ln(ticks.major, { tone: "mid" }));
back.push(Dots([at([STRIP.x + 2.6, STRIP.y + 3.5, GZ + 0.6]), at([STRIP.x + STRIP.w - 2.6, STRIP.y + 3.5, GZ + 0.6])], { size: 0.45 }));

// ---------------------------------------------------------------- chassis
// frame rails and cross members under the floor
for (const sy of [-1, 1]) {
  const y0 = sy * 70 - 3;
  box(`chassis.rail.${sy}`, [-2, y0, 24], [292 + DX, y0 + 6, 34], { tone: "lo" }, {
    extra: Dots(Array.from({ length: 5 + DX / 60 }, (_, i) => 30 + i * 60).map((x) => at([x, y0 + (sy > 0 ? 6 : 0), 29])), { size: 0.4, tone: "lo" }),
  });
}
(SIZE === 20 ? [22, 82, 130, 200, 262, 322, 382, 442, 502, 562] : [22, 82, 130, 200, 262]).forEach((x, i) => {
  box(`chassis.cross.${i}`, [x - 3, -64, 26], [x + 3, 64, 34], { tone: "lo" }, { r: 0.3 });
});
// A-frame tongue: two beams converging on the tongue bar, which carries the coupler
for (const sy of [-1, 1]) {
  const poly = [[-2, sy * 67], [-2, sy * 73], [-108, sy * 11.5], [-108, sy * 5.5]];
  prism(`tongue.beam.${sy}`, G.frameOf([0, 0, 22], [0, 0, 1], [1, 0, 0], [0, 1, 0]), poly, 2, 12, { tone: "lo" }, {});
}
box("tongue.bar", [-112, -11.5, 24], [-108, 11.5, 34], { tone: "lo" }, { r: 0.3 });
box("tongue.neck", [-118, -6, 24], [-112, 6, 34], { tone: "mid" }, { r: 0.3 });
box("tongue.deck", [-102, -34, 34], [-30, 34, 38], { tone: "mid" }, {
  r: 1,
  extra: Ln(k.planOutline(k.insetPlan({ x: -102, y: -34, w: 72, d: 68, r: 1 }, 3), 38, P, 2), { tone: "faint" }) + Dots([[-98, -30], [-34, -30], [-98, 30], [-34, 30]].map(([x, y]) => at([x, y, 38])), { size: 0.5 }),
});
// coupler: housing, collar, latch
box("coupler.body", [-136, -9, 24], [-118, 9, 36], { tone: "mid" }, {
  r: 1.2,
  steps: 3,
  bevel: 0.5,
  extra: Ln(seg3([[-118, 4, 36], [-118, 4, 24]], [[-118, -4, 36], [-118, -4, 24]]), { tone: "faint" }) + Dots([[-132, -5], [-132, 5], [-122, -5], [-122, 5]].map(([x, y]) => at([x, y, 36])), { size: 0.5 }),
});
disc("coupler.collar", G.frameAlong([-127, 0, 36], [0, 0, 1]), 0, 3.4, 6.2, { tone: "hi" }, { steps: 28 });
box("coupler.latch", [-134, -2, 39.4], [-120, 2, 43], { tone: "mid" }, { r: 0.6, steps: 3 });
// tongue jack: square tube on a clamp plate against the coupler housing, inner leg, foot, gear head and crank
{
  const jx0 = -134;
  const jx1 = -126.4;
  const jc = (jx0 + jx1) / 2;
  box("jack.clamp", [jx0 - 0.5, 9, 26], [jx1 + 0.5, 11, 52], { tone: "mid" }, { r: 0.4, extra: Dots([30, 48].map((z) => at([jc, 11, z])), { size: 0.45 }) });
  box("jack.tube", [jx0, 11, 22], [jx1, 18.6, 62], { tone: "mid" }, { r: 0.8, steps: 3 });
  box("jack.leg", [jc - 2.4, 12.4, GZ + 3], [jc + 2.4, 17.2, 22], { tone: "lo" }, { r: 0.4, steps: 2, extra: Ln(seg3([[jc - 2.4, 17.2, 8], [jc + 2.4, 17.2, 8]], [[jc - 2.4, 17.2, 0], [jc + 2.4, 17.2, 0]]), { tone: "faint" }) });
  disc("jack.foot", G.frameAlong([jc, 14.8, GZ], [0, 0, 1]), 0, 3, 7, { tone: "lo" }, { steps: 24 });
  box("jack.head", [jx0, 11, 62], [jx1, 18.6, 68], { tone: "mid" }, { r: 1, steps: 3, bevel: 0.4 });
  disc("jack.crank", G.frameAlong([jc, 18.6, 65], [0, 1, 0]), 0, 18, 0.9, { tone: "mid", crease: "none" }, {});
  disc("jack.knob", G.frameAlong([jc, 36.6, 65], [0, 1, 0]), 0, 5, 2.4, { tone: "hi" }, { steps: 16 });
}
// safety chains: from the tongue bar to the coupler housing
for (const sy of [-1, 1]) {
  cable(
    `chain.${sy}`,
    [[-110, sy * 11.5, 29], [-110, sy * 17, 29], [-107, sy * 23, 20], [-113, sy * 27, 12], [-121, sy * 23, 15], [-123, sy * 19, 22], [-123, sy * 15, 29], [-123, sy * 9, 29]],
    0.55,
    { tone: "mid", bend: 3, maxLength: 12 },
  );
}

// axles (tandem), springs with an equalizer between them, clamp plates
{
  for (const [ai, AX] of AXLES.entries()) {
    const FA = G.frameOf([AX, -106, WHEEL_Z], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
    turned(`axle.tube.${ai}`, FA, [[0, 3.2], [212, 3.2]], { tone: "lo", crease: "none" }, {});
    for (const sy of [-1, 1]) {
      const face = sy > 0 ? 3 : -3;
      box(`axle.clamp.${ai}.${sy}`, [AX - 6, sy * 70 - 4, WHEEL_Z - 3.2 - 3.4], [AX + 6, sy * 70 + 4, WHEEL_Z - 3.2], { tone: "lo" }, { r: 0.4, extra: Dots([[-4, -2], [4, -2], [-4, 2], [4, 2]].map(([dx, dy]) => at([AX + dx, sy * 70 + dy, WHEEL_Z - 3.2 - 3.4])), { size: 0.4 }) });
    }
  }
  for (const sy of [-1, 1]) {
    const face = sy > 0 ? 3 : -3;
    box(`spring.leaf.${sy}.0`, [AXLES[0] - 30, sy * 70 - 3, WHEEL_Z + 3.2], [AXC - 5, sy * 70 + 3, 24], { tone: "mid" }, {
      r: 0.5,
      extra: Ln(seg3([[AXLES[0] - 24, sy * 70 + face, 21.6], [AXC - 8, sy * 70 + face, 21.6]]), { tone: "faint" }),
    });
    box(`spring.leaf.${sy}.1`, [AXC + 5, sy * 70 - 3, WHEEL_Z + 3.2], [AXLES[1] + 30, sy * 70 + 3, 24], { tone: "mid" }, {
      r: 0.5,
      extra: Ln(seg3([[AXC + 7, sy * 70 + face, 21.6], [AXLES[1] + 24, sy * 70 + face, 21.6]]), { tone: "faint" }),
    });
    box(`spring.equalizer.${sy}`, [AXC - 5, sy * 70 - 4, 18.5], [AXC + 5, sy * 70 + 4, 24], { tone: "lo" }, { r: 0.4, extra: Dots([at([AXC, sy * 70 + (sy > 0 ? 4 : -4), 21])], { size: 0.45 }) });
    box(`spring.hanger.${sy}.0`, [AXLES[0] - 36, sy * 70 - 3, WHEEL_Z + 3.2], [AXLES[0] - 30, sy * 70 + 3, 24], { tone: "lo" }, { r: 0.3 });
    box(`spring.hanger.${sy}.1`, [AXLES[1] + 30, sy * 70 - 3, WHEEL_Z + 3.2], [AXLES[1] + 36, sy * 70 + 3, 24], { tone: "lo" }, { r: 0.3 });
  }
}

// ---------------------------------------------------------------- wheels, fenders
// each wheel is a stack along y that only touches its neighbours: axle, hub, tyre, wheel face, cap
for (const [ai, AX] of AXLES.entries()) for (const sy of [-1, 1]) {
  const stackF = (y0) => G.frameOf([AX, sy * y0, WHEEL_Z], [0, sy, 0], [1, 0, 0], [0, 0, 1]);
  const stack = (name, y0, y1, r, tone, extra = "") => disc(name, stackF(y0), 0, y1 - y0, r, { tone }, { steps: 40, extra });
  stack(`wheel.hub.${ai}.${sy}`, 106, 112, 7, "mid");
  const F = stackF(WHEEL_Y);
  turned(`wheel.tyre.${ai}.${sy}`, F, [[0, 22], [1.4, 27.4], [3, 29], [15, 29], [16.6, 27.4], [18, 22]], { tone: "lo", className: "rm-rubber" }, {
    steps: 56,
    extra: Faded(G.ribsOf(F, 3.2, 14.8, 29, 40, P, { fade: [0.05, 0.5], seams: true }), { tone: "faint" }),
  });
  const FD = stackF(131.6);
  stack(`wheel.rim.${ai}.${sy}`, 130, 131.6, 19.8, "mid", Ln(G.circleOf(stackF(130), 1.6, 17.2, P, 56), { tone: "faint" }));
  stack(`wheel.dish.${ai}.${sy}`, 131.6, 132.8, 16, "mid", Ln(G.circleOf(FD, 1.2, 13, P, 48), { tone: "faint" }) + Dots(G.dotsOf(FD, 1.2, 10.4, 5, P, { all: true }), { size: 0.85, tone: "hi" }));
  stack(`wheel.cap.${ai}.${sy}`, 132.8, 135.2, 5.4, "hi", Ln(G.circleOf(stackF(132.8), 2.4, 3.2, P, 24), { tone: "faint" }));
}
// tandem fender: an arch over each wheel and a flat top between them, bracketed to the floor edge
const archPolys = (r0, r1, a0, a1, n) => Array.from({ length: n }, (_, i) => {
  const p = a0 + ((a1 - a0) * i) / n;
  const q = a0 + ((a1 - a0) * (i + 1)) / n;
  const pt = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  return [pt(r1, p), pt(r1, q), pt(r0, q), pt(r0, p)];
});
for (const sy of [-1, 1]) {
  const y0 = sy * 108;
  const Fof = (AX) => (sy > 0 ? G.frameOf([AX, y0, WHEEL_Z], [0, 1, 0], [0, 0, 1], [1, 0, 0]) : G.frameOf([AX, y0, WHEEL_Z], [0, -1, 0], [1, 0, 0], [0, 0, 1]));
  const deg = (d) => (d * Math.PI) / 180;
  const arches = [
    [0, deg(90), deg(166)],
    [1, deg(14), deg(90)],
  ];
  for (const [ai, a0, a1] of arches) {
    archPolys(33.5, 36.5, a0, a1, 4).forEach((poly, i) => {
      const q = sy > 0 ? poly.map(([x, z]) => [z, x]) : poly;
      prism(`fender.${sy}.${ai}.${i}`, Fof(AXLES[ai]), q, 0, 30, { tone: "lo" }, { owner: `fender.${sy}` });
    });
  }
  box(`fender.top.${sy}`, [AXLES[0], sy > 0 ? 108 : -138, WHEEL_Z + 33.5], [AXLES[1], sy > 0 ? 138 : -108, WHEEL_Z + 36.5], { tone: "lo" }, { r: 0.4, steps: 1, owner: `fender.${sy}` });
  for (const x of [AXLES[0] - 27, AXLES[1] + 27, AXC]) box(`fender.bracket.${sy}.${x}`, [x - 2, sy > 0 ? 105 : -108, 36], [x + 2, sy > 0 ? 108 : -105, 41], { tone: "lo" }, { r: 0.3, steps: 1, owner: `fender.${sy}` });
}

// ---------------------------------------------------------------- the box
const PANEL_W = 75;
// floor
box("floor", [0, -HW, Z0], [L, HW, ZF], { tone: "mid" }, {
  r: 0.5,
  extra:
    // sandwich section on the cut near edge (face y = HW): outer skin | foam | plywood
    Ln(path3([[0.6, HW, Z0 + 0.8], [L - 0.6, HW, Z0 + 0.8], [L - 0.6, HW, ZF - 1.6], [0.6, HW, ZF - 1.6]], true), { tone: "lo" }) +
    Dots(sectionDots("y", [4, L - 4], [Z0 + 3, ZF - 4], 8, (a, b) => [a, HW, b]), { size: 0.35, tone: "lo" }) +
    // tread plate marks on the floor top
    Ln(
      Array.from({ length: 22 }, (_, i) => {
        const x = 10 + i * 13;
        return seg3([[x, -HW + 18, ZF], [x + 4, -HW + 18, ZF]], [[x + 6.5, -HW + 52, ZF], [x + 10.5, -HW + 52, ZF]], [[x, -HW + 86, ZF], [x + 4, -HW + 86, ZF]], [[x + 6.5, -HW + 120, ZF], [x + 10.5, -HW + 120, ZF]], [[x, -HW + 154, ZF], [x + 4, -HW + 154, ZF]], [[x + 6.5, -HW + 188, ZF], [x + 10.5, -HW + 188, ZF]]);
      }).join(""),
      { tone: "faint", free: true },
    ),
});
// far side wall (full height, inner liner towards us)
const FAR = -HW + 8; // inner face y
{
  const seams = Array.from({ length: L / PANEL_W - 1 }, (_, i) => (i + 1) * PANEL_W).map((x) => seg3([[x, FAR, ZF], [x, FAR, ZT]])).join("");
  box("wall.far", [0, -HW, ZF], [L, FAR, ZT], { tone: "hi" }, {
    r: 0.5,
    extra:
      Ln(seams, { tone: "faint" }) +
      // sandwich on the cut top: skin | foam | liner
      Ln(seg3([[-0.4, -HW + 0.9, ZT], [L + 0.4, -HW + 0.9, ZT]], [[-0.4, FAR - 0.9, ZT], [L + 0.4, FAR - 0.9, ZT]]), { tone: "lo" }) +
      Dots(sectionDots("z", [4, L - 4], [-HW + 2.4, FAR - 2.4], 7, (a, b) => [a, b, ZT]), { size: 0.35, tone: "lo" }),
    bias: 0,
  });
}
// front wall (inner face x = 8)
const FRONT = 8;
box("wall.front", [0, FAR, ZF], [FRONT, HW, ZR], { tone: "hi" }, {
  r: 0.5,
  extra: Ln(seg3([[FRONT, -40, ZF], [FRONT, -40, ZR]], [[FRONT, 40, ZF], [FRONT, 40, ZR]]), { tone: "faint" }),
});
// near stubs: the cut near wall leaves a return at both ends (section faces show the sandwich)
{
  const secX = (x) => Ln(seg3([[x, HW - 0.9, ZF], [x, HW - 0.9, ZR]], [[x, HW - 7.1, ZF], [x, HW - 7.1, ZR]], [[x, HW - 8, ZF + 0.01], [x, HW, ZF + 0.01]], [[x, HW - 8, ZR - 0.01], [x, HW, ZR - 0.01]]), { tone: "lo" }) + Dots(sectionDots("x", [HW - 6, HW - 2], [ZF + 5, ZR - 5], 7, (a, b) => [x, a, b]), { size: 0.35, tone: "lo" });
  const shard = (pts) => `<path class="rm-shard" d="${path3(pts.map(([x, z]) => [x, HW, z]), true)}"/>`;
  box("stub.rear", [270 + DX, HW - 8, ZF], [L, HW, ZR], { tone: "hi" }, {
    r: 0.5,
    extra:
      secX(270 + DX) +
      shard([[276 + DX, 60], [300 + DX, 78], [300 + DX, 100], [284 + DX, 90]]) +
      shard([[270 + DX, 120], [292 + DX, 138], [281 + DX, 160], [270 + DX, 150]]) +
      shard([[289 + DX, 170], [300 + DX, 176], [300 + DX, 205], [292 + DX, 196]]) +
      shard([[270 + DX, 62], [280 + DX, 60], [274 + DX, 80]]),
  });
}
// roof, front and rear pieces (the middle is cut away)
const secRoof = (x) => Ln(seg3([[x, FAR - 0.4, ZR + 0.9], [x, HW + 0.4, ZR + 0.9]], [[x, FAR - 0.4, ZT - 0.9], [x, HW + 0.4, ZT - 0.9]]), { tone: "lo" });
box("roof.front", [0, FAR, ZR], [70, HW, ZT], { tone: "hi" }, {
  r: 0.5,
  extra: Ln(seg3(...[-60, -30, 30, 60, 90].map((y) => [[0, y, ZT], [70, y, ZT]])), { tone: "faint" }) + secRoof(70) + Dots(sectionDots("x", [FAR + 3, HW - 3], [ZR + 2.2, ZT - 2.2], 6, (a, b) => [70, a, b]), { size: 0.35, tone: "lo" }),
});
box("roof.rear", [250 + DX, FAR, ZR], [L, HW, ZT], { tone: "hi" }, { r: 0.5, extra: Ln(seg3(...[-60, -30, 0, 30, 60, 90].map((y) => [[250 + DX, y, ZT], [L, y, ZT]])), { tone: "faint" }) });
// drip rails (gutters) along the near edge of both roof pieces
box("gutter.front", [10, HW, ZR + 2], [70, HW + 3, ZR + 6], { tone: "mid" }, { r: 0.5, steps: 3 });
box("gutter.rear", [250 + DX, HW, ZR + 2], [L, HW + 3, ZR + 6], { tone: "mid" }, { r: 0.5, steps: 3 });
// rear wall: solid insulated panel around ONE narrow personnel door (opening y -10..70 = 32 in, z 52..242 = 76 in)
const DOOR_Y0 = -40;
const DOOR_Y1 = 40;
const DOOR_Z0 = 52;
const DOOR_Z1 = 242;
const rearShard = (pts) => `<path class="rm-shard" d="${path3(pts.map(([y, z]) => [L, y, z]), true)}"/>`;
box("rear.post.near", [L - 12, DOOR_Y1, ZF], [L, HW - 8, ZR], { tone: "mid" }, { r: 0.4, extra: Dots([60, 110, 160, 210, 260].map((z) => at([L, 93.5, z])), { size: 0.4 }) + Ln(seg3([[L, 68, ZF + 1], [L, 68, ZR - 1]]), { tone: "faint" }) });
box("rear.post.far", [L - 12, FAR, ZF], [L, DOOR_Y0, ZR], { tone: "mid" }, {
  r: 0.4,
  extra:
    Ln(seg3([[L, -68, ZF + 1], [L, -68, ZR - 1]]), { tone: "faint" }) +
    Dots([60, 110, 160, 210, 260].map((z) => at([L, -93.5, z])), { size: 0.4 }) +
    rearShard([[-96, 270], [-76, 270], [-88, 240]]) + rearShard([[-64, 120], [-46, 134], [-42, 96], [-58, 90]]) + rearShard([[-94, 196], [-78, 208], [-86, 160]]),
});
box("rear.header", [L - 12, DOOR_Y0, DOOR_Z1], [L, DOOR_Y1, ZR], { tone: "mid" }, { r: 0.4, extra: Dots([-34, -12, 12, 34].map((y) => at([L, y, ZR - 4])), { size: 0.4 }) });
box("rear.sill", [L - 12, DOOR_Y0, ZF], [L, DOOR_Y1, DOOR_Z0], { tone: "mid" }, { r: 0.4, extra: Ln(seg3([[L, DOOR_Y0, 48], [L, DOOR_Y1, 48]]), { tone: "faint" }) });
// rear bumper, licence plate, tail lights, running lamps
box("rear.bumper", [296 + DX, -96, 24], [307 + DX, 96, 34], { tone: "lo" }, { r: 0.8, steps: 3 });
for (const sy of [-1, 1]) box(`rear.arm.${sy}`, [292 + DX, sy * 70 - 3, 24], [296 + DX, sy * 70 + 3, 34], { tone: "lo" }, { r: 0.3, steps: 1 });
box("plate.bracket", [L, -16, 34], [L + 2, 16, 50], { tone: "mid" }, { r: 0.4 });
box("plate", [L + 2, -14, 35], [L + 3, 14, 48.4], { tone: "hi" }, {
  r: 0.4,
  extra: Ln(seg3([[L + 3, -10, 44.4], [L + 3, 10, 44.4]], [[L + 3, -10, 40], [L + 3, 6, 40]], [[L + 3, -10, 37.2], [L + 3, 2, 37.2]]), { tone: "faint", free: true }),
});
for (const sy of [-1, 1]) {
  box(`tail.${sy}`, [L, sy * 99 - 3, 62], [L + 2.4, sy * 99 + 3, 96], { tone: "mid" }, { r: 0.8, steps: 3 });
  box(`tail.lamp.${sy}`, [L + 2.4, sy * 99 - 2, 66], [L + 3, sy * 99 + 2, 92], { tone: "lo" }, { r: 0.6, steps: 3, extra: Ln(seg3([[L + 3, sy * 99 - 2, 76], [L + 3, sy * 99 + 2, 76]], [[L + 3, sy * 99 - 2, 82], [L + 3, sy * 99 + 2, 82]]), { tone: "faint" }) });
}

// ---------------------------------------------------------------- interior: E-track, shelving, crates, pallet
const ROW_Z = [88, 128, 168, 200, 240];
for (const z of ROW_Z) {
  box(`etrack.${z}`, [30, FAR, z], [280 + DX, FAR + 1.4, z + 4], { tone: "mid" }, {
    r: 0.2,
    steps: 1,
    extra: Dots(Array.from({ length: 30 + DX / 8 }, (_, i) => at([36 + i * 8, FAR + 1.4, z + 2])), { size: 0.32, tone: "lo" }),
  });
}
const BAYS = [
  { x0: 64, x1: 132, name: "a" },
  ...(SIZE === 20 ? [{ x0: 200, x1: 268, name: "c" }, { x0: 330, x1: 398, name: "d" }] : []),
  { x0: 196 + DX, x1: 276 + DX, name: "b" },
];
const LEVELS = [{ z: 88, label: 0 }, { z: 128, label: 1 }, { z: 168, label: 2 }];
const SHELF_D = 38;
const SHELF_Y0 = FAR + 1.4;
const SHELF_Y1 = SHELF_Y0 + SHELF_D;
for (const bay of BAYS) {
  for (const upX of [bay.x0, bay.x1 - 3]) {
    box(`upright.${bay.name}.${upX}`, [upX, SHELF_Y1, ZF], [upX + 3, SHELF_Y1 + 3, 176], { tone: "mid" }, {
      r: 0.3,
      extra: Dots([ZF + 8, 100, 140, 172].map((z) => at([upX + 1.5, SHELF_Y1 + 3, z])), { size: 0.4 }),
    });
  }
  for (const lv of LEVELS) {
    box(`shelf.${bay.name}.${lv.label}`, [bay.x0, SHELF_Y0, lv.z + 4], [bay.x1, SHELF_Y1, lv.z + 6], { tone: "mid" }, {
      r: 0.3,
      extra: Ln(Array.from({ length: Math.floor((bay.x1 - bay.x0) / 6) }, (_, i) => seg3([[bay.x0 + 3 + i * 6, SHELF_Y0 + 1, lv.z + 6], [bay.x0 + 3 + i * 6, SHELF_Y1 - 1, lv.z + 6]])).join(""), { tone: "faint" }),
    });
    // bracket on the E-track
    for (const bx of [bay.x0 + 6, bay.x1 - 9]) box(`bracket.${bay.name}.${lv.label}.${bx}`, [bx, SHELF_Y0, lv.z], [bx + 3, SHELF_Y0 + 14, lv.z + 4], { tone: "lo" }, { r: 0.2, steps: 1 });
  }
}
// crates and cartons on the shelves
const CRATE = (name, x0, y0, z0, w, d, h, tone = "mid") =>
  box(name, [x0, y0, z0], [x0 + w, y0 + d, z0 + h], { tone }, {
    r: 0.8,
    steps: 2,
    extra:
      Ln(seg3([[x0, y0 + d, z0 + h - 4], [x0 + w, y0 + d, z0 + h - 4]], [[x0, y0 + d, z0 + 3], [x0 + w, y0 + d, z0 + 3]]), { tone: "faint" }) +
      Ln(seg3([[x0 + w, y0, z0 + h - 4], [x0 + w, y0 + d, z0 + h - 4]], [[x0 + w, y0, z0 + 3], [x0 + w, y0 + d, z0 + 3]]), { tone: "faint" }),
  });
for (const bay of BAYS) {
  const n = Math.floor((bay.x1 - bay.x0 - 2) / 34);
  for (const lv of LEVELS) {
    if (bay.name === "b" && lv.label === 2) continue;
    for (let i = 0; i < n; i++) {
      if ((i + lv.label) % 3 === 2) continue;
      CRATE(`crate.${bay.name}.${lv.label}.${i}`, bay.x0 + 2 + i * 34, SHELF_Y0 + 3, lv.z + 6, 31, 33, 22 + ((i + lv.label) % 2) * 6);
    }
  }
}
// floor-standing: a pallet with cartons under the evaporator, kegs against the rear
{
  const px = 20;
  for (const sx of [0, 1, 2]) box(`pallet.runner.${sx}`, [px + sx * 22, -34, ZF], [px + sx * 22 + 6, 34, ZF + 7], { tone: "lo" }, { r: 0.3, steps: 1 });
  box("pallet.deck", [px - 2, -36, ZF + 7], [px + 52, 36, ZF + 10], { tone: "mid" }, { r: 0.3, extra: Ln(seg3(...[-18, 0, 18].map((y) => [[px - 2, y, ZF + 10], [px + 52, y, ZF + 10]])), { tone: "faint" }) });
  CRATE("carton.0", px + 1, -33, ZF + 10, 24, 32, 26, "hi");
  CRATE("carton.1", px + 27, -33, ZF + 10, 24, 32, 26, "hi");
  CRATE("carton.2", px + 1, 1, ZF + 10, 24, 32, 26, "hi");
  CRATE("carton.3", px + 27, 1, ZF + 10, 24, 32, 26, "hi");
  CRATE("carton.4", px + 1, -33, ZF + 36, 24, 32, 22, "hi");
  CRATE("carton.5", px + 27, 1, ZF + 36, 24, 32, 22, "hi");
}
for (const [kx, ky] of [[250 + DX, 30], [250 + DX, 62], [226 + DX, 46]]) {
  const F = G.frameAlong([kx, ky, ZF], [0, 0, 1]);
  turned(`keg.${kx}.${ky}`, F, [[0, 13], [3, 14], [4, 14], [4, 12.6], [20, 12.6], [20, 14], [21, 14], [24, 11.4]], { tone: "mid" }, {});
}
// floor tie-down tracks and a light switch on the front wall
for (const y of [-80, 79]) {
  box(`floor.track.${y}`, [20, y, ZF], [284 + DX, y + 2.4, ZF + 1.2], { tone: "lo" }, {
    r: 0.3, steps: 1,
    extra: Dots(Array.from({ length: 22 + DX / 12 }, (_, i) => at([30 + i * 12, y + 1.2, ZF + 1.2])), { size: 0.38, tone: "lo" }),
  });
}
box("switch.plate", [FRONT, 76, 106], [FRONT + 1.6, 86, 120], { tone: "mid" }, { r: 0.6, steps: 2 });
box("switch.rocker", [FRONT + 1.6, 79, 109], [FRONT + 3, 83, 117], { tone: "hi" }, { r: 0.6, steps: 2 });
// corner trim and kick plates, rear corner post trim
box("trim.corner.front", [FRONT, FAR, ZF], [FRONT + 3, FAR + 3, ZR], { tone: "mid" }, { r: 0.3, steps: 1 });
box("trim.corner.rear", [283 + DX, FAR, ZF], [286 + DX, FAR + 3, ZR], { tone: "mid" }, { r: 0.3, steps: 1 });
box("kick.far", [FRONT + 3, FAR, ZF], [283 + DX, FAR + 1.2, ZF + 16], { tone: "lo" }, {
  r: 0.2, steps: 1,
  extra: Dots(Array.from({ length: 24 }, (_, i) => at([FRONT + 8 + i * 11.5, FAR + 1.2, ZF + 8])), { size: 0.4, tone: "lo" }),
});
box("kick.front", [FRONT, FAR + 3, ZF], [FRONT + 1.2, HW, ZF + 16], { tone: "lo" }, { r: 0.2, steps: 1 });
// clearance and side marker lights
for (const y of [-18, 0, 18]) box(`marker.top.${y}`, [L, y - 3, ZR + 2], [L + 2, y + 3, ZR + 6], { tone: "mid" }, { r: 0.8, steps: 3 });
for (const x of [276 + DX, 286 + DX]) box(`marker.side.${x}`, [x, HW, 150], [x + 5, HW + 1.6, 156], { tone: "mid" }, { r: 0.6, steps: 3 });

// ---------------------------------------------------------------- the cold unit: evaporator on the front wall
const EV = { x0: FRONT, x1: 52, y0: -58, y1: 58, z0: 181, z1: 251 };
box("evap.case", [EV.x0, EV.y0, EV.z0], [EV.x1, EV.y1, EV.z1], { tone: "hi" }, {
  r: 0.8,
  steps: 3,
  bevel: 0.6,
  extra: Dots([[-54, 187], [54, 187], [-54, 247], [54, 247], [0, 249]].map(([y, z]) => at([EV.x1, y, z])), { size: 0.5 }),
});
// fins window lines are drawn separately so the live page can frost them
const WIN = { y0: -48, y1: 48, z0: 231, z1: 245 };
put("evap.window", [EV.x1, 0, 267], `<g data-part="coil-window"><path class="rm-window" d="${path3([[EV.x1 + 0.02, WIN.y0, WIN.z0], [EV.x1 + 0.02, WIN.y1, WIN.z0], [EV.x1 + 0.02, WIN.y1, WIN.z1], [EV.x1 + 0.02, WIN.y0, WIN.z1]], true)}"/>${Ln(
  Array.from({ length: 33 }, (_, i) => seg3([[EV.x1 + 0.03, WIN.y0 + 1.5 + i * 2.9, WIN.z0 + 0.8], [EV.x1 + 0.03, WIN.y0 + 1.5 + i * 2.9, WIN.z1 - 0.8]])).join(""),
  { tone: "lo" },
)}<g class="rm-frost" data-part="frost">${Ln(seg3(...Array.from({ length: 33 }, (_, i) => [[EV.x1 + 0.04, WIN.y0 + 1.5 + i * 2.9, WIN.z0 + 0.8], [EV.x1 + 0.04, WIN.y0 + 1.5 + i * 2.9, WIN.z1 - 0.8]])), { tone: "lit" })}</g></g>`, [record(A.box([EV.x1, WIN.y0, WIN.z0], [EV.x1 + 0.5, WIN.y1, WIN.z1], { name: "evap.window" }))], { bias: 0.5 });
const EVF = G.frameOf([EV.x1, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
const EV_FANS = [-28, 28].map((y, i) => ({ y, z: 209, r: 17.5, i }));
for (const f of EV_FANS) {
  const FF = G.frameOf([EV.x1, f.y, f.z], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
  const m = planeMatrix([EV.x1 + 0.2, f.y, f.z], [0, -1, 0], [0, 0, -1]);
  const blades = Array.from({ length: 7 }, (_, i) => {
    const a = (i / 7) * Math.PI * 2;
    const pt = (r, da) => [r * Math.cos(a + da), r * Math.sin(a + da)].map(f2).join(" ");
    return `M${pt(3.6, 0)}Q${pt(8, 0.25)} ${pt(15.4, 0.12)}L${pt(15.4, 0.62)}Q${pt(8, 0.72)} ${pt(3.6, 0.7)}Z`;
  }).join("");
  const guard = [16.6, 12, 7.6].map((r) => `M${r} 0A${r} ${r} 0 1 1 ${-r} 0A${r} ${r} 0 1 1 ${r} 0Z`).join("");
  const spokes = [0, 1, 2, 3, 4, 5].map((i) => `M${f2(3.4 * Math.cos(i * Math.PI / 3 + 0.3))} ${f2(3.4 * Math.sin(i * Math.PI / 3 + 0.3))}L${f2(16.6 * Math.cos(i * Math.PI / 3 + 0.3))} ${f2(16.6 * Math.sin(i * Math.PI / 3 + 0.3))}`).join("");
  put(`evap.fan.${f.i}`, [EV.x1 + 0.3, f.y, f.z], `<g transform="${m}"><circle class="rm-fan-hole" r="17.4"/><g data-fan="evap" data-i="${f.i}"><path class="rm-blade" d="${blades}"/></g><circle class="rm-fan-hub" r="3.6"/><path class="rm-guard" d="${guard}${spokes}"/></g>`, [record(A.disc(FF, 0, 0.5, 17.5, { name: `evap.fan.${f.i}` }))], { bias: 0.2 });
}
// intake louvre strip, label, defrost lamp
box("evap.louvre", [EV.x1, -50, 184], [EV.x1 + 1.2, 50, 190], { tone: "lo" }, { r: 0.3, steps: 1, extra: Ln(Array.from({ length: 24 }, (_, i) => seg3([[EV.x1 + 1.2, -47 + i * 4.1, 185], [EV.x1 + 1.2, -47 + i * 4.1, 189]])).join(""), { tone: "faint" }) });
box("evap.drainpan", [EV.x0, EV.y0 - 2, 175], [EV.x1 + 6, EV.y1 + 2, EV.z0], { tone: "mid" }, { r: 0.8, steps: 3 });
// drain pipe stub and hose to a floor drain
{
  const FN = G.frameAlong([54, 52, 175], [0, 0, -1]);
  turned("evap.nozzle", FN, [[0, 2.4], [4, 2.4]], { tone: "mid" }, {});
}
box("floor.drain", [48, 50, ZF], [60, 62, ZF + 0.8], { tone: "lo" }, { r: 0.6, steps: 3, extra: Ln([0, 1, 2, 3].map((i) => path3([[49.8 + i * 2.6, 51.4, ZF + 0.8], [50.6 + i * 2.6, 51.4, ZF + 0.8], [50.6 + i * 2.6, 60.6, ZF + 0.8], [49.8 + i * 2.6, 60.6, ZF + 0.8]], true)).join(""), { tone: "faint" }) });
cable("drain.hose", [[54, 52, 171], [54, 52, 70], [54, 56, 52], [54, 56, ZF + 0.8]], 1.2, { tone: "lo", bend: 8, ends: [false, true], maxLength: 24 });
// LED light bar under the front roof
box("light.bar", [56, -30, ZR - 3.2], [62, 30, ZR], { tone: "mid" }, { r: 0.6, steps: 2 });
box("light.lens", [56.4, -28, ZR - 3.8], [61.6, 28, ZR - 3.2], { tone: "hi", lit: true }, { r: 0.5, steps: 2 });

// ---------------------------------------------------------------- the condenser unit on the roof
const CO = { x0: 8, x1: 62, y0: -52, y1: 52, z0: ZT, z1: ZT + 33 };
box("cond.base", [CO.x0 - 3, CO.y0 - 3, ZT], [CO.x1 + 3, CO.y1 + 3, ZT + 3], { tone: "lo" }, { r: 1, steps: 3 });
box("cond.case", [CO.x0, CO.y0, ZT + 3], [CO.x1, CO.y1, CO.z1], { tone: "hi" }, {
  r: 1.2,
  steps: 3,
  bevel: 0.7,
  extra:
    // louvres on the near (y) face
    Ln(Array.from({ length: 11 }, (_, i) => path3([[CO.x0 + 6, CO.y1, ZT + 9.6 + i * 2.8], [CO.x1 - 6, CO.y1, ZT + 9.6 + i * 2.8], [CO.x1 - 6, CO.y1, ZT + 10.9 + i * 2.8], [CO.x0 + 6, CO.y1, ZT + 10.9 + i * 2.8]], true)).join(""), { tone: "lo" }) +
    // service panel on the x face
    Ln(k.sideSeam({ x: CO.x0, y: CO.y0, w: CO.x1 - CO.x0, d: CO.y1 - CO.y0, r: 1.2 }, ZT + 6, P, 3), { tone: "faint" }),
});
const COF = [-26, 26].map((y, i) => ({ y, i }));
for (const f of COF) {
  const cx = 35;
  const FF = G.frameOf([cx, f.y, CO.z1], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
  const m = planeMatrix([cx, f.y, CO.z1 + 0.25], [1, 0, 0], [0, 1, 0]);
  const blades = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    const pt = (r, da) => [r * Math.cos(a + da), r * Math.sin(a + da)].map(f2).join(" ");
    return `M${pt(3.4, 0)}Q${pt(8, 0.28)} ${pt(17, 0.14)}L${pt(17, 0.66)}Q${pt(8, 0.76)} ${pt(3.4, 0.74)}Z`;
  }).join("");
  const guard = [19.4, 15.4, 11.4, 7.4].map((r) => `M${r} 0A${r} ${r} 0 1 1 ${-r} 0A${r} ${r} 0 1 1 ${r} 0Z`).join("");
  const spokes = Array.from({ length: 8 }, (_, i) => `M${f2(3.4 * Math.cos(i * Math.PI / 4))} ${f2(3.4 * Math.sin(i * Math.PI / 4))}L${f2(19.4 * Math.cos(i * Math.PI / 4))} ${f2(19.4 * Math.sin(i * Math.PI / 4))}`).join("");
  put(`cond.fan.${f.i}`, [cx, f.y, CO.z1 + 0.3], `<g transform="${m}"><circle class="rm-fan-hole" r="20.6"/><g data-fan="cond" data-i="${f.i}"><path class="rm-blade" d="${blades}"/></g><circle class="rm-fan-hub" r="3.6"/><path class="rm-guard" d="${guard}${spokes}"/></g>`, [record(A.disc(FF, 0, 0.5, 20.6, { name: `cond.fan.${f.i}` }))], { bias: 0.2 });
}
// inlet on the near face and the refrigerant lines that come down beside the roof cut
box("cond.inlet", [8, CO.y1, ZT + 3], [14, CO.y1 + 4, ZT + 9], { tone: "mid" }, { r: 0.6, steps: 3 });
const LINES = [
  { name: "line.liquid", y: -12, r: 1.3, z: 309, zEnd: 251 },
  { name: "line.suction", y: 12, r: 1.9, z: 303, zEnd: 251 },
];
for (const line of LINES) {
  box(`${line.name}.port`, [CO.x1, line.y - 3, line.z - 3], [CO.x1 + 2, line.y + 3, line.z + 3], { tone: "lo" }, { r: 0.4, steps: 2 });
  box(`${line.name}.evport`, [28, line.y - 3, EV.z1], [34, line.y + 3, EV.z1 + 2], { tone: "lo" }, { r: 0.4, steps: 2 });
  cable(line.name, [[CO.x1 + 2, line.y, line.z], [76, line.y, line.z], [76, line.y, 265], [31, line.y, 265], [31, line.y, EV.z1 + 2]], line.r, { tone: line.name.endsWith("suction") ? "mid" : "lo", bend: 6, ends: [false, false], maxLength: 18, limp: true });
}

// ---------------------------------------------------------------- power: generator on the tongue, cord, conduit, inlet
const GEN = { x0: -100, x1: -48, y0: -17, y1: 17, z0: 40, z1: 70 };
for (const [fx, fy] of [[-97, -14], [-51, -14], [-97, 14], [-51, 14]]) box(`gen.foot.${fx}.${fy}`, [fx - 2, fy - 2, 38], [fx + 2, fy + 2, 40], { tone: "lo" }, { r: 0.3, steps: 1 });
box("gen.body", [GEN.x0, GEN.y0, GEN.z0], [GEN.x1, GEN.y1, GEN.z1], { tone: "mid", className: "rm-navy" }, {
  r: 2,
  steps: 4,
  bevel: 0.6,
  extra: Ln(Array.from({ length: 6 }, (_, i) => seg3([[GEN.x0 + 4, GEN.y1, 46 + i * 3.4], [GEN.x0 + 20, GEN.y1, 46 + i * 3.4]])).join(""), { tone: "faint" }),
});
box("gen.cover", [GEN.x0 + 1, GEN.y0 + 1, GEN.z1], [GEN.x1 - 1, GEN.y1 - 1, GEN.z1 + 10], { tone: "hi", className: "rm-navy" }, {
  r: 2,
  steps: 4,
  bevel: 0.6,
  extra: Ln(seg3(...[0, 1, 2, 3, 4].map((i) => [[GEN.x0 + 8 + i * 3, GEN.y1 - 1, GEN.z1 + 2], [GEN.x0 + 8 + i * 3, GEN.y1 - 1, GEN.z1 + 8]])), { tone: "faint" }),
});
// roll cage
for (const [cx, cy] of [[GEN.x0 - 1.4, GEN.y0 - 1.4], [GEN.x1 + 0.2, GEN.y0 - 1.4], [GEN.x0 - 1.4, GEN.y1 + 0.2], [GEN.x1 + 0.2, GEN.y1 + 0.2]]) {
  box(`gen.cage.${cx.toFixed(0)}.${cy.toFixed(0)}`, [cx, cy, 38], [cx + 1.2, cy + 1.2, GEN.z1 + 10], { tone: "lo" }, { r: 0.2, steps: 1 });
}
box("gen.cage.top.x", [GEN.x0 - 1.4, GEN.y1 + 0.2, GEN.z1 + 10], [GEN.x1 + 1.4, GEN.y1 + 1.4, GEN.z1 + 11.2], { tone: "lo" }, { r: 0.2, steps: 1 });
box("gen.cage.top.far", [GEN.x0 - 1.4, GEN.y0 - 1.4, GEN.z1 + 10], [GEN.x1 + 1.4, GEN.y0 - 0.2, GEN.z1 + 11.2], { tone: "lo" }, { r: 0.2, steps: 1 });
box("gen.handle", [-85, -2, GEN.z1 + 10], [-63, 2, GEN.z1 + 13], { tone: "mid" }, { r: 0.8, steps: 3 });
disc("gen.cap", G.frameAlong([-90, -7, GEN.z1 + 10], [0, 0, 1]), 0, 2.4, 3.6, { tone: "hi" }, { steps: 24 });
// control panel on the near (y) face
const GP = GEN.y1; // panel plane
box("gen.panel", [GEN.x0 + 4, GP, 44], [GEN.x1 - 4, GP + 1.4, 66], { tone: "lo" }, { r: 0.8, steps: 3 });
const SOCKET = [-62, GP + 1.4, 52];
box("gen.socket", [-66, GP + 1.4, 48], [-58, GP + 3.4, 56], { tone: "mid" }, { r: 0.8, steps: 3 });
disc("gen.dial", G.frameOf([-90, GP + 1.4, 56], [0, 1, 0], [1, 0, 0], [0, 0, 1]), 0, 2, 4.2, { tone: "mid" }, { steps: 24 });
box("gen.switch", [-82, GP + 1.4, 46], [-76, GP + 3, 52], { tone: "mid" }, { r: 0.6, steps: 2 });
put("gen.led", [-72, GP + 2.3, 61], `<g class="rm-led" data-led="gen">${Dots([at([-72, GP + 2.3, 61])], { size: 1.1, tone: "hi" })}</g>`, [record(A.ball([-72, GP + 2.3, 61], 0.9, { name: "gen.led" }))], { bias: 0.4 });
put("gen.label", [-60, GP + 1.5, 64], Ln(seg3([[-72, GP + 1.5, 64.4], [-54, GP + 1.5, 64.4]], [[-72, GP + 1.5, 62.6], [-60, GP + 1.5, 62.6]]), { tone: "faint", free: true }), [record(A.box([-72, GP + 1.4, 62], [-54, GP + 1.5, 65], { name: "gen.label" }))], { bias: 0.1 });
// the cord
cable("cord", [[SOCKET[0], SOCKET[1] + 2, SOCKET[2]], [SOCKET[0], 44, SOCKET[2]], [SOCKET[0], 44, GZ + 2.4], [SOCKET[0], 107, GZ + 2.4], [2.6, 107, GZ + 2.4], [2.6, 107, 36]], 1.3, { tone: "hi", bend: 8, shells: [true, false], maxLength: 22, limp: true });
// conduit: up the near corner post, then across the roof to the condenser inlet
box("conduit.up", [0, HW, 36], [10, HW + 4, ZT + 4], { tone: "mid" }, {
  r: 0.6,
  extra: `<path class="rm-slot" d="${seg3([[5, HW + 4, 40], [5, HW + 4, ZT + 4]])}"/><path class="rm-pulse" data-pulse="up" d="${seg3([[5, HW + 4, 40], [5, HW + 4, ZT + 4]])}"/>` + Dots([60, 100, 140, 180, 214, 260].map((z) => at([8, HW + 4, z])), { size: 0.45 }),
});
// inlet panel on the near front corner: weatherproof box with the round L14-30R inlet and the square 14-50R
box("inlet.panel", [10, HW, 70], [46, HW + 5.5, 110], { tone: "hi" }, { r: 1.2, steps: 3, bevel: 0.4, extra: Dots([[14, 74], [42, 74], [14, 106], [42, 106]].map(([x, z]) => at([x, HW + 5.5, z])), { size: 0.45 }) });
disc("inlet.round", G.frameAlong([24, HW + 5.5, 92], [0, 1, 0]), 0, 1.6, 7, { tone: "mid" }, { steps: 28, extra: Ln(G.circleOf(G.frameAlong([24, HW + 5.5, 92], [0, 1, 0]), 1.6, 4.4, P, 32), { tone: "faint" }) });
box("inlet.square", [33, HW + 5.5, 86], [41, HW + 7.1, 98], { tone: "lo" }, { r: 1, steps: 2 });
box("conduit.roof", [0, CO.y1 + 4, ZT], [14, HW, ZT + 4], { tone: "mid" }, { r: 0.6, extra: Dots([64, 80, 96].map((y) => at([8, y, ZT + 4])), { size: 0.45 }) });

// building mode: a wall section with a weatherproof outlet box, and an orange extension cord to the trailer inlet
{
  const WX = -156;
  const WX1 = -146;
  box("bld.wall", [WX, -70, GZ], [WX1, 70, GZ + 150], { tone: "hi", crease: "lo" }, {
    r: 0.4,
    extra: Ln(seg3(...Array.from({ length: 14 }, (_, i) => [[WX1, -70, GZ + 10 + i * 10], [WX1, 70, GZ + 10 + i * 10]])), { tone: "faint" }) + Ln(seg3([[WX1, 70, GZ], [WX1, 70, GZ + 150]], [[WX1, -70, GZ], [WX1, -70, GZ + 150]]), { tone: "lo" }),
  });
  box("bld.cap", [WX - 2, -72, GZ + 150], [WX1 + 1, 72, GZ + 156], { tone: "mid" }, { r: 0.4, steps: 1 });
  box("bld.outlet.box", [WX1, 38, GZ + 38], [WX1 + 5, 62, GZ + 64], { tone: "mid" }, { r: 1, steps: 3, bevel: 0.4 });
  disc("bld.outlet.a", G.frameAlong([WX1 + 5, 46, GZ + 51], [1, 0, 0]), 0, 1, 4.6, { tone: "lo" }, { steps: 24 });
  disc("bld.outlet.b", G.frameAlong([WX1 + 5, 56, GZ + 51], [1, 0, 0]), 0, 1, 3.4, { tone: "lo" }, { steps: 20 });
  cable("cord.bld", [[WX1 + 6, 56, GZ + 51], [-135, 56, GZ + 51], [-135, 64, GZ + 2.4], [-135, 114, GZ + 2.4], [10, 114, GZ + 2.4], [7.4, 107, GZ + 2.4], [7.4, 107, 36]], 1.3, { tone: "mid", bend: 8, shells: [true, false], maxLength: 22, limp: true });
}
box("stair.upper", [308 + DX, -26, GZ], [334 + DX, 26, 36], { tone: "lo", className: "rm-rubber" }, { r: 1.2, steps: 3, bevel: 0.5, extra: Ln(seg3(...[-18, -9, 0, 9, 18].map((y) => [[309 + DX, y, 36], [333 + DX, y, 36]])), { tone: "faint" }) });
box("stair.lower", [334 + DX, -26, GZ], [362 + DX, 26, 11], { tone: "lo", className: "rm-rubber" }, { r: 1.2, steps: 3, bevel: 0.5, extra: Ln(seg3(...[-18, -9, 0, 9, 18].map((y) => [[335 + DX, y, 11], [361 + DX, y, 11]])), { tone: "faint" }) });
// ---------------------------------------------------------------- thermostat with its set-point dial, on the far wall
const TS = { x: 168, w: 34, z0: 133, z1: 164 };
const TX = TS.x - TS.w;
box("thermo.body", [TS.x - TS.w, FAR, TS.z0], [TS.x, FAR + 3.2, TS.z1], { tone: "mid" }, { r: 1.2, steps: 3, bevel: 0.5 });
const TP = FAR + 3.2;
const TMAT = (u, v) => planeMatrix([TX + u, TP + 0.05, TS.z1 - v], [1, 0, 0], [0, 0, -1]);
box("thermo.bezel", [TX + 3, TP, 151], [TX + 31, TP + 0.5, 162.5], { tone: "lo" }, { r: 0.8, steps: 2 });
put("thermo.display", [TX + 17, TP + 0.6, 157], `<g transform="${TMAT(5, 2.5)}"><rect class="rm-lcd" x="0" y="0" width="24" height="11" rx="1"/><text class="rm-lcd-text" data-part="temp" x="1.6" y="8.4" font-size="8.4" textLength="14.4" lengthAdjust="spacingAndGlyphs">20.0</text><text class="rm-lcd-unit" x="17.4" y="8.4" font-size="5">°C</text><text class="rm-lcd-unit" data-part="tempf" x="16.4" y="4.4" font-size="3.4">68 °F</text></g>`, [record(A.box([TX + 5, TP + 0.5, 152], [TX + 29, TP + 0.65, 161.5], { name: "thermo.display" }))], { bias: 0.3 });
const DIAL = { x: TX + 17, z: 143, r: 5 };
{
  const FD = G.frameOf([DIAL.x, TP + 0.3, DIAL.z], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
  const m = planeMatrix([DIAL.x, TP + 2.55, DIAL.z], [1, 0, 0], [0, 0, -1]);
  // set-point scale 2..8 degrees over 270 degrees, printed on the body round the knob
  const ticks = Array.from({ length: 7 }, (_, i) => {
    const a = (-135 + (270 * i) / 6) * (Math.PI / 180);
    return `M${f2(Math.sin(a) * 7)} ${f2(-Math.cos(a) * 7)}L${f2(Math.sin(a) * 8.8)} ${f2(-Math.cos(a) * 8.8)}`;
  }).join("");
  const knurl = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    return `M${f2(Math.sin(a) * 4.3)} ${f2(-Math.cos(a) * 4.3)}L${f2(Math.sin(a) * 4.9)} ${f2(-Math.cos(a) * 4.9)}`;
  }).join("");
  put("thermo.scale", [DIAL.x, TP + 0.1, DIAL.z], `<g transform="${planeMatrix([DIAL.x, TP + 0.06, DIAL.z], [1, 0, 0], [0, 0, -1])}"><path class="rm-ticks" d="${ticks}"/></g>`, [record(A.box([DIAL.x - 9, TP, DIAL.z - 9], [DIAL.x + 9, TP + 0.3, DIAL.z + 9], { name: "thermo.scale" }))], { bias: 0.5 });
  disc("thermo.knob", FD, 0, 2.2, DIAL.r, { tone: "hi" }, {
    steps: 36,
    extra: `<g data-dial="set" transform="${m}"><circle r="5.2" fill="transparent" class="rm-hit"/><path class="rm-knurl" d="${knurl}"/><g data-part="pointer"><path class="rm-pointer" d="M0 0L0 -4.2"/></g><circle class="rm-pivot" r="0.8"/></g>`,
  });
}
// cold-air sensor on the far wall, with its lead
box("thermo.sensor", [TS.x + 6, FAR, 143], [TS.x + 10, FAR + 4, 151], { tone: "lo" }, { r: 0.6, steps: 2 });

// ---------------------------------------------------------------- order
A.settle(R, P);
R.items.sort((a, b) => a.key - b.key);
const indexOf = (name) => R.items.findIndex((item) => item.name === name);
const lastOf = (...names) => Math.max(...names.map((name) => indexOf(name)).filter((i) => i >= 0));
// flush check: every item that sits on another must be painted after it
const SITS = [["evap.window","evap.case"],["evap.fan.0","evap.case"],["evap.fan.1","evap.case"],["evap.louvre","evap.case"],["thermo.display","thermo.bezel"],["thermo.bezel","thermo.body"],["thermo.scale","thermo.body"],["thermo.knob","thermo.body"],["gen.panel","gen.body"],["gen.socket","gen.panel"],["gen.dial","gen.panel"],["gen.switch","gen.panel"],["gen.led","gen.panel"],["gen.label","gen.panel"],["kick.far","wall.far"],["kick.front","wall.front"],["etrack.88","wall.far"],["etrack.200","wall.far"],["thermo.body","wall.far"],["floor.track.79","floor"],["floor.track.-80","floor"],["switch.plate","wall.front"],["switch.rocker","switch.plate"],["plate","plate.bracket"],["tail.lamp.1","tail.1"],["tail.1","stub.rear"],["cond.fan.0","cond.case"],["cond.fan.1","cond.case"],["cond.case","cond.base"],["cond.base","roof.front"],["conduit.roof","roof.front"],["marker.top.0","roof.rear"],["marker.side.276","stub.rear"],["trim.corner.front","wall.front"],["gen.cover","gen.body"],["jack.clamp","coupler.body"],["wheel.cap.1","wheel.dish.1"],["wheel.dish.1","wheel.rim.1"],["wheel.rim.1","wheel.tyre.1"]];
{
  const at = (n) => R.items.findIndex((it) => it.name === n);
  const bad = SITS.filter(([a, b]) => at(a) >= 0 && at(b) >= 0 && at(a) < at(b));
  console.log(bad.length ? "flush order wrong: " + bad.map((p) => p.join(" before ")).join("; ") : "flush order: ok");
}
const slots = new Map();
const addSlot = (index, markup) => slots.set(index, (slots.get(index) ?? "") + markup);

// tint on the far wall and the floor, under everything that stands on them
const wallFace = path3([[0, FAR, ZF], [L, FAR, ZF], [L, FAR, ZT], [0, FAR, ZT]], true);
const frontFace = path3([[FRONT, FAR, ZF], [FRONT, HW, ZF], [FRONT, HW, ZR], [FRONT, FAR, ZR]], true);
const floorFace = path3([[0, FAR, ZF], [L, FAR, ZF], [L, HW, ZF], [0, HW, ZF]], true);
addSlot(indexOf("wall.far"), `<path class="rm-tint" data-tint="wall" d="${wallFace}"/>`);
addSlot(indexOf("wall.front"), `<path class="rm-tint" data-tint="front" d="${frontFace}"/>`);
addSlot(indexOf("floor"), `<path class="rm-tint" data-tint="floor" d="${floorFace}"/>`);

// cold-air loop: supply along the ceiling, down over the load at the rear, return along the floor
const ax = (x) => (x <= 60 ? x : x + DX * Math.min(1, (x - 60) / 226));
const airLoops = [-52, -4, 40].map((y, i) => {
  const pts = [
    [EV.x1 + 4, y * 0.55 - 12 * 0, 249], [ax(100), y, 259], [ax(190), y, 261], [ax(262), y, 253], [ax(286), y, 200], [ax(280), y * 0.5, 90], [ax(250), y * 0.5, 54], [ax(170), y * 0.4, 52], [ax(90), y * 0.3, 60], [EV.x1 + 4, y * 0.3, 221],
  ];
  return pts;
});
const smoothPath = (pts) => {
  const s = pts.map(at);
  let d = `M${f2(s[0][0])} ${f2(s[0][1])}`;
  for (let i = 0; i < s.length - 1; i++) {
    const p0 = s[Math.max(0, i - 1)];
    const p1 = s[i];
    const p2 = s[i + 1];
    const p3 = s[Math.min(s.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f2(c1[0])} ${f2(c1[1])} ${f2(c2[0])} ${f2(c2[1])} ${f2(p2[0])} ${f2(p2[1])}`;
  }
  return d;
};
const flow = airLoops.map((pts, i) => `<path class="rm-air" data-air="${i}" d="${smoothPath(pts)}"/>`).join("");
addSlot(Math.max(lastOf("etrack.168"), ...R.items.map((it, i) => (/^(crate|carton|keg|shelf|upright|pallet|bracket)/.test(it.name) ? i : -1))), `<g data-part="air">${flow}</g>`);

const groups = R.items.map((item, index) => `<g class="it" data-name="${item.name}"${item.attrs ?? ""}>${item.svg}</g>${slots.get(index) ?? ""}`);

const doors = makeDoors(k, P, L);
// dimension callout on the door: a thin dimension line along the free edge, ticks at both ends, a leader to the label
const DIM_Y = -54;
const DIM_X = L + 0.4;
const dimTick = (y, z) => seg3([[DIM_X, y - 3.2, z], [DIM_X, y + 3.2, z]]);
const dimPath =
  seg3([[DIM_X, DIM_Y, DOOR_Z0], [DIM_X, DIM_Y, DOOR_Z1]]) + dimTick(DIM_Y, DOOR_Z0) + dimTick(DIM_Y, DOOR_Z1) +
  seg3([[DIM_X, DOOR_Y0, DOOR_Z1 + 14], [DIM_X, DOOR_Y1, DOOR_Z1 + 14]]) +
  seg3([[DIM_X, DOOR_Y0, DOOR_Z1 + 10.8], [DIM_X, DOOR_Y0, DOOR_Z1 + 17.2]]) + seg3([[DIM_X, DOOR_Y1, DOOR_Z1 + 10.8], [DIM_X, DOOR_Y1, DOOR_Z1 + 17.2]]);
const dimMid = at([DIM_X, DIM_Y, (DOOR_Z0 + DOOR_Z1) / 2]);
const dimTxt = [dimMid[0] + 42, dimMid[1] - 40];
const dimLeader = `M${f2(dimMid[0])} ${f2(dimMid[1])}L${f2(dimTxt[0])} ${f2(dimTxt[1])}L${f2(dimTxt[0] + 190)} ${f2(dimTxt[1])}`;
const dimG =
  `<g data-part="dim" class="rm-dim">${Ln(dimPath, { tone: "hi", free: true })}${Ln(dimLeader, { tone: "hi", free: true })}` +
  `<circle class="rm-dim-dot" cx="${f2(dimMid[0])}" cy="${f2(dimMid[1])}" r="1.6"/>` +
  `<text class="rm-dim-text" data-dim="1" x="${f2(dimTxt[0] + 2)}" y="${f2(dimTxt[1] - 20)}"></text>` +
  `<text class="rm-dim-text" data-dim="2" x="${f2(dimTxt[0] + 2)}" y="${f2(dimTxt[1] - 4)}"></text></g>`;
const label = `Refrigerated Arctic Cargo trailer, ${SIZE === 20 ? "7 ft by 20 ft" : "7 ft by 10 ft"}, near side wall cut away: ice-shard wrap, one narrow personnel door (one person, not for pallets) with kick plate, optional step stair, tandem axles, evaporator and condenser, generator or building power, shelving with crates, thermostat with a set-point dial.`;
const svg = k.figureSvg({
  width: W,
  height: H,
  label,
  body: [...back, `<g class="rm-body">${groups.join("")}</g>`, `<g data-part="doors">${doors.svg(0, 0)}</g>`, dimG],
});
const DATA = {
  size: SIZE,
  P,
  geom: { FAR, L, HW, ZF, ZT },
  ev: { fans: EV_FANS.map((f) => ({ y: f.y, z: f.z })), x: EV.x1 },
  dial: { x: DIAL.x, z: DIAL.z },
};
writeFileSync(join(HERE, `.frag-${SIZE}.json`), JSON.stringify({ svg, data: DATA }));
console.log(`wrote fragment ${SIZE}`, `${R.items.length} items`, `${R.solids.length} solids`, `scale ${KS.toFixed(3)}`, `${CABLES.length} cables`);

A.auditOrExit(R, P, {});
