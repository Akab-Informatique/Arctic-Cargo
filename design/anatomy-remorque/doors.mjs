// Rear door leaves of the Arctic Cargo trailer. Rebuilt in the page for every frame
// (a rotation about z cannot be done with a screen transform), and once at build time
// for the closed pose, from this one module.
export function makeDoors(k, P) {
  const HX = 300; // hinge pin x: the outer face of the jamb
  const HY = 94; // hinge pin |y|
  const Z0 = 52;
  const Z1 = 276;
  const A0 = 4; // leaf starts this far from the pin (knuckle barrel)
  const A1 = 94; // leaf free edge
  const TH = 8; // leaf thickness
  const at = (p) => k.iso(p, P);
  const tv = k.towardViewer(P);
  const f1 = (v) => Math.round(v * 100) / 100;
  const matrix = (o, ex, ey) => {
    const p0 = at(o);
    const px = at([o[0] + ex[0], o[1] + ex[1], o[2] + ex[2]]);
    const py = at([o[0] + ey[0], o[1] + ey[1], o[2] + ey[2]]);
    return `matrix(${f1(px[0] - p0[0])} ${f1(px[1] - p0[1])} ${f1(py[0] - p0[0])} ${f1(py[1] - p0[1])} ${f1(p0[0])} ${f1(p0[1])})`;
  };

  function leaf(sign, deg) {
    const th = (deg * Math.PI) / 180;
    const s = Math.sin(th);
    const c = Math.cos(th);
    const e1 = sign > 0 ? [s, -c] : [s, c];
    const e2 = sign > 0 ? [c, s] : [c, -s];
    const H = [HX, sign * HY];
    const plan = (a, b) => [H[0] + a * e1[0] + b * e2[0], H[1] + a * e1[1] + b * e2[1]];
    const pt = (a, b, z) => [...plan(a, b), z];
    const ring = (a0, a1, b0, b1) => [plan(a0, b0), plan(a1, b0), plan(a1, b1), plan(a0, b1)];
    const S = (paths, style) => k.solidSvg(paths, style);
    const L = (pts, closed = false) => k.lineSvg(k.pathOf(pts.map(at), closed), { tone: "lo" });
    const outerSeen = e2[0] * tv[0] + e2[1] * tv[1] > 0;
    const out = [];
    // slab
    out.push(S(k.extrude(ring(A0, A1, -TH, 0), Z0, Z1 - Z0, P, { bevel: 0.5 }), { tone: "hi", crease: "lo" }));
    if (outerSeen) {
      // outer skin: panel rib lines, the label plate, the locking bars and cams
      const b = 0;
      const rib = [];
      for (const a of [A0 + 6, A1 - 6]) rib.push(`M${at(pt(a, b, Z0 + 6)).join(" ")}L${at(pt(a, b, Z1 - 6)).join(" ")}`);
      out.push(k.lineSvg(rib.join(""), { tone: "faint" }));
      out.push(L([pt(A0 + 6, b, Z0 + 6), pt(A1 - 6, b, Z0 + 6), pt(A1 - 6, b, Z1 - 6), pt(A0 + 6, b, Z1 - 6)], true));
      const barA = A1 - 12;
      // two locking rods with cams, a handle
      for (const [bz0, bz1] of [[Z0 + 9, Z1 - 9]]) out.push(S(k.extrude(ring(barA - 1, barA + 1, 0, 1.6), bz0, bz1 - bz0, P), { tone: "mid", crease: "none" }));
      for (const z of [Z0 + 9, Z1 - 11]) out.push(S(k.extrude(ring(barA - 4, barA + 4, 0, 2.4), z, 2.4, P), { tone: "mid" }));
      out.push(S(k.extrude(ring(barA - 3, barA + 3, 0, 3.4), 150, 14, P, { bevel: 0.3 }), { tone: "mid", crease: "lo" }));
      out.push(S(k.extrude(ring(barA - 1.2, barA + 1.2, 3.4, 8.6), 158, 3, P), { tone: "hi", crease: "lo" }));
      out.push(S(k.extrude(ring(A0 + 2, A1 - 2, 0, 0.9), Z0 + 1, 15, P), { tone: "lo", crease: "none" }));
      out.push(k.lineSvg(`M${at(pt(A0 + 2, 0.9, Z0 + 8)).join(" ")}L${at(pt(A1 - 2, 0.9, Z0 + 8)).join(" ")}`, { tone: "faint" }));
      if (sign < 0) {
        // label plate with the one engraved name
        out.push(S(k.extrude(ring(A0 + 14, A0 + 62, 0, 0.8), 190, 24, P), { tone: "lo", crease: "none" }));
        out.push(`<text class="iso-face-text" data-tone="hi" transform="${matrix(pt(A0 + 59, 0.9, 204), [-e1[0], -e1[1], 0], [0, 0, -1])}" font-size="6.4" textLength="42" lengthAdjust="spacingAndGlyphs">ARCTIC CARGO</text>`);
      }
    } else {
      // inner face: the gasket loop, a second step and the keeper plates
      const b = -TH;
      out.push(L([pt(A0 + 3, b, Z0 + 3), pt(A1 - 3, b, Z0 + 3), pt(A1 - 3, b, Z1 - 3), pt(A0 + 3, b, Z1 - 3)], true));
      out.push(L([pt(A0 + 5.2, b, Z0 + 5.2), pt(A1 - 5.2, b, Z0 + 5.2), pt(A1 - 5.2, b, Z1 - 5.2), pt(A0 + 5.2, b, Z1 - 5.2)], true));
      for (const z of [Z0 + 12, Z1 - 12]) out.push(S(k.extrude(ring(A1 - 12, A1 - 4, b - 1.4, b), z, 4, P), { tone: "mid" }));
    }
    // hinge barrels
    for (const z of [70, 150, 230]) out.push(S(k.extrude(ring(-2.2, A0 + 1, -TH + 1.5, 1.2), z, 10, P, { bevel: 0.2 }), { tone: "mid", crease: "lo" }));
    return { svg: out.join(""), mid: [...plan((A0 + A1) / 2, -TH / 2), (Z0 + Z1) / 2] };
  }

  function svg(near, far) {
    const list = [leaf(1, near), leaf(-1, far)];
    list.sort((a, b) => k.depthOf(a.mid, P) - k.depthOf(b.mid, P));
    return list.map((item) => item.svg).join("");
  }
  return { svg, leaf, HX, HY };
}
