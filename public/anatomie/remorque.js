const AZIMUTH = 45;
const ELEVATION = 30;
const SHADES = 4;
const RADIANS = Math.PI / 180;
const UNIT = Math.sqrt(1.6);
function cameraOf({ scale, azimuth = AZIMUTH, elevation = ELEVATION }) {
    const a = azimuth * RADIANS;
    const e = elevation * RADIANS;
    return { sinA: Math.sin(a), cosA: Math.cos(a), sinE: Math.sin(e), cosE: Math.cos(e), k: scale * UNIT };
}
function iso([x, y, z], projection) {
    const { origin } = projection;
    const { sinA, cosA, sinE, cosE, k } = cameraOf(projection);
    return [origin[0] + (x * sinA - y * cosA) * k, origin[1] + ((x * cosA + y * sinA) * sinE - z * cosE) * k];
}
function towardViewer(projection) {
    const { sinA, cosA } = cameraOf(projection);
    return [cosA, sinA];
}
function depthOf([x, y, z], projection) {
    const { sinA, cosA, sinE, cosE } = cameraOf(projection);
    return (x * cosA + y * sinA) * cosE + z * sinE;
}
const tenth = (value) => {
    const text = (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, "");
    return text === "-0" ? "0" : text;
};
function pathOf(points, closed = false) {
    if (!points.length)
        return "";
    return points.map(([x, y], at) => `${at ? "L" : "M"}${tenth(x)} ${tenth(y)}`).join("") + (closed ? "Z" : "");
}
const joinPaths = (paths) => paths.filter(Boolean).join("");
function roundedPlan({ x, y, w, d, r }, steps = 8) {
    const radius = Math.max(0, Math.min(r, w / 2, d / 2));
    const corners = [
        [x + w - radius, y + radius, -90],
        [x + w - radius, y + d - radius, 0],
        [x + radius, y + d - radius, 90],
        [x + radius, y + radius, 180],
    ];
    const out = [];
    for (const [cx, cy, start] of corners) {
        const count = radius > 0 ? steps : 0;
        for (let step = 0; step <= count; step++) {
            const angle = (start + (count ? (90 * step) / count : 45)) * RADIANS;
            out.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
        }
    }
    return out;
}
function signedArea(points) {
    let area = 0;
    for (let index = 0; index < points.length; index++) {
        const [ax, ay] = points[index];
        const [bx, by] = points[(index + 1) % points.length];
        area += ax * by - bx * ay;
    }
    return area / 2;
}
const oriented = (points) => (signedArea(points) < 0 ? [...points].reverse() : points);
function convexHull(points) {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (sorted.length < 3)
        return sorted;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const point of sorted) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0)
            lower.pop();
        lower.push(point);
    }
    const upper = [];
    for (let index = sorted.length - 1; index >= 0; index--) {
        const point = sorted[index];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0)
            upper.pop();
        upper.push(point);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
function runsOf(flags, want) {
    const count = flags.length;
    const runs = [];
    const start = flags.findIndex((flag, index) => flag !== flags[(index + count - 1) % count]);
    if (start < 0)
        return flags[0] === want ? [Array.from({ length: count + 1 }, (_, index) => index % count)] : [];
    let run = null;
    for (let step = 0; step < count; step++) {
        const index = (start + step) % count;
        if (flags[index] === want) {
            if (!run)
                run = [index];
            run.push((index + 1) % count);
        }
        else if (run) {
            runs.push(run);
            run = null;
        }
    }
    if (run)
        runs.push(run);
    return runs;
}
function extrude(ring, z, height, projection, options = {}) {
    const convex = options.convex ?? true;
    const count = ring.length;
    const counter = signedArea(ring) > 0;
    const [vx, vy] = towardViewer(projection);
    const { sinA, cosA } = cameraOf(projection);
    const normals = ring.map(([ax, ay], index) => {
        const [bx, by] = ring[(index + 1) % count];
        const dx = bx - ax;
        const dy = by - ay;
        const length = Math.hypot(dx, dy) || 1;
        return (counter ? [dy / length, -dx / length] : [-dy / length, dx / length]);
    });
    const facing = normals.map(([nx, ny]) => nx * vx + ny * vy > 1e-9);
    const top = ring.map(([x, y]) => iso([x, y, z + height], projection));
    const bottom = ring.map(([x, y]) => iso([x, y, z], projection));
    const outline = [];
    const crease = [];
    for (const run of runsOf(facing, false))
        outline.push(pathOf(run.map((index) => top[index])));
    for (const run of runsOf(facing, true)) {
        crease.push(pathOf(run.map((index) => top[index])));
        if (height > 0)
            outline.push(pathOf(run.map((index) => bottom[index])));
    }
    if (height > 0) {
        for (let index = 0; index < count; index++) {
            if (facing[(index + count - 1) % count] !== facing[index])
                outline.push(pathOf([top[index], bottom[index]]));
        }
    }
    let fill;
    if (convex) {
        fill = pathOf(convexHull([...top, ...bottom]), true);
    }
    else {
        const parts = [pathOf(oriented(top), true), pathOf(oriented(bottom), true)];
        for (let index = 0; index < count; index++) {
            if (!facing[index])
                continue;
            const next = (index + 1) % count;
            parts.push(pathOf(oriented([top[index], top[next], bottom[next], bottom[index]]), true));
        }
        fill = parts.join("");
    }
    const buckets = Array.from({ length: SHADES }, () => []);
    if (height > 0) {
        const [lx, ly] = [-sinA, cosA];
        for (let index = 0; index < count; index++) {
            if (!facing[index])
                continue;
            const [nx, ny] = normals[index];
            const lit = (nx * lx + ny * ly + 1) / 2;
            const shade = Math.min(SHADES - 1, Math.max(0, Math.floor(lit * SHADES)));
            const next = (index + 1) % count;
            buckets[shade].push(pathOf(oriented([top[index], top[next], bottom[next], bottom[index]]), true));
        }
    }
    let bevel;
    if (options.bevel && options.bevel > 0) {
        const by = options.bevel;
        const inset = ring.map(([x, y], index) => {
            const [ax, ay] = normals[(index + count - 1) % count];
            const [bx, by2] = normals[index];
            const mx = ax + bx;
            const my = ay + by2;
            const length = Math.hypot(mx, my) || 1;
            return [x - (mx / length) * by, y - (my / length) * by];
        });
        const insetTop = inset.map(([x, y]) => iso([x, y, z + height], projection));
        bevel = runsOf(facing, true)
            .map((run) => pathOf([top[run[0]], ...run.slice(1, -1).map((index) => insetTop[index]), top[run[run.length - 1]]]))
            .join("");
    }
    return {
        fill,
        outline: outline.join(""),
        crease: crease.join(""),
        top: pathOf(oriented(top), true),
        shades: buckets.map((paths) => paths.join("")),
        bevel,
    };
}
const ringOf = (plan, steps = 8) => roundedPlan(plan, steps);
function slabOf(plan, z, height, projection, steps = 8, bevel = 0) {
    return extrude(ringOf(plan, steps), z, height, projection, { convex: true, bevel });
}
function circleRing(cx, cy, radius, steps = 40) {
    return Array.from({ length: steps }, (_, step) => {
        const angle = (step / steps) * Math.PI * 2;
        return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
    });
}
function cylinder(cx, cy, radius, z, height, projection, steps = 32, bevel = 0) {
    return extrude(circleRing(cx, cy, radius, steps), z, height, projection, { convex: true, bevel });
}
const insetPlan = ({ x, y, w, d, r }, by) => ({ x: x + by, y: y + by, w: w - by * 2, d: d - by * 2, r: Math.max(0, r - by) });
function onTop(points, z, projection, closed = false) {
    return pathOf(points.map(([x, y]) => iso([x, y, z], projection)), closed);
}
const planOutline = (plan, z, projection, steps = 8) => onTop(ringOf(plan, steps), z, projection, true);
const lineOnTop = (from, to, z, projection) => onTop([from, to], z, projection);
const segment = (from, to, projection) => pathOf([iso(from, projection), iso(to, projection)]);
const rise = (at, from, to, projection) => segment([at[0], at[1], from], [at[0], at[1], to], projection);
const ring = (cx, cy, radius, z, projection, steps = 40) => onTop(circleRing(cx, cy, radius, steps), z, projection, true);
const pointsAt = (points, projection) => points.map((point) => iso(point, projection));
function dotGrid(x, y, columns, rows, gap, z, projection) {
    const dots = [];
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++)
            dots.push(iso([x + column * gap, y + row * gap, z], projection));
    }
    return dots;
}
function corners({ x, y, w, d }, inset = 0) {
    return [
        [x + inset, y + inset],
        [x + w - inset, y + inset],
        [x + inset, y + d - inset],
        [x + w - inset, y + d - inset],
    ];
}
function boxCorners({ x, y, w, d }, z0, z1) {
    const out = [];
    for (const px of [x, x + w])
        for (const py of [y, y + d])
            for (const z of [z0, z1])
                out.push([px, py, z]);
    return out;
}
function knurl(cx, cy, radius, z0, z1, count, projection, inset = 0.4) {
    const [vx, vy] = towardViewer(projection);
    const lines = [];
    for (let index = 0; index < count; index++) {
        const angle = (index / count) * Math.PI * 2;
        const nx = Math.cos(angle);
        const ny = Math.sin(angle);
        if (nx * vx + ny * vy < 0.15)
            continue;
        lines.push(segment([cx + radius * nx, cy + radius * ny, z0 + inset], [cx + radius * nx, cy + radius * ny, z1 - inset], projection));
    }
    return lines.join("");
}
function sideArc(cx, cy, radius, z, projection, steps = 24) {
    const [vx, vy] = towardViewer(projection);
    const facing = Math.atan2(vy, vx);
    const points = [];
    for (let step = 0; step <= steps; step++) {
        const angle = facing - Math.PI / 2 + (step / steps) * Math.PI;
        points.push(iso([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), z], projection));
    }
    return pathOf(points);
}
function ringSeam(ring, z, projection) {
    const count = ring.length;
    const counter = signedArea(ring) > 0;
    const [vx, vy] = towardViewer(projection);
    const facing = ring.map(([ax, ay], index) => {
        const [bx, by] = ring[(index + 1) % count];
        const dx = bx - ax;
        const dy = by - ay;
        const [nx, ny] = counter ? [dy, -dx] : [-dy, dx];
        return nx * vx + ny * vy > 1e-9;
    });
    return runsOf(facing, true).map((run) => pathOf(run.map((index) => iso([ring[index][0], ring[index][1], z], projection)))).join("");
}
const sideSeam = (plan, z, projection, steps = 8) => ringSeam(ringOf(plan, steps), z, projection);
function sideRing(center, radius, axis, projection, steps = 20) {
    const [px, py, pz] = center;
    const points = [];
    for (let step = 0; step < steps; step++) {
        const angle = (step / steps) * Math.PI * 2;
        const u = radius * Math.cos(angle);
        const v = radius * Math.sin(angle);
        points.push(iso(axis === "x" ? [px, py + u, pz + v] : [px + u, py, pz + v], projection));
    }
    return pathOf(points, true);
}
function coil(from, to, center, radius, turns, axis, projection, perTurn = 16) {
    const count = Math.max(1, Math.round(turns * perTurn));
    const back = [];
    const front = [];
    let run = [];
    let near = null;
    for (let index = 0; index <= count; index++) {
        const share = index / count;
        const angle = share * turns * Math.PI * 2;
        const u = radius * Math.cos(angle);
        const v = radius * Math.sin(angle);
        const along = from + (to - from) * share;
        const point = axis === "x" ? [along, center[0] + u, center[1] + v] : [center[0] + u, along, center[1] + v];
        const normal = axis === "x" ? [0, Math.cos(angle), Math.sin(angle)] : [Math.cos(angle), 0, Math.sin(angle)];
        const facing = depthOf(normal, projection) > 0;
        const flat = iso(point, projection);
        if (near === null)
            near = facing;
        if (facing !== near) {
            run.push(flat);
            (near ? front : back).push(pathOf(run));
            run = [flat];
            near = facing;
            continue;
        }
        run.push(flat);
    }
    if (run.length > 1)
        (near ? front : back).push(pathOf(run));
    return { back: back.join(""), front: front.join("") };
}
function topTicks(from, to, step, every, edge, z, lengths, projection, axis = "x") {
    const minor = [];
    const major = [];
    const first = Math.ceil(from / step) * step;
    for (let at = first, index = Math.round(first / step); at <= to + 1e-9; at += step, index++) {
        const big = index % every === 0;
        const length = big ? lengths[1] : lengths[0];
        const a = axis === "x" ? [at, edge] : [edge, at];
        const b = axis === "x" ? [at, edge + length] : [edge + length, at];
        (big ? major : minor).push(lineOnTop(a, b, z, projection));
    }
    return { minor: minor.join(""), major: major.join("") };
}
function sideTicks(from, to, step, every, face, top, lengths, projection, axis = "x") {
    const minor = [];
    const major = [];
    const first = Math.ceil(from / step) * step;
    for (let at = first, index = Math.round(first / step); at <= to + 1e-9; at += step, index++) {
        const big = index % every === 0;
        const length = big ? lengths[1] : lengths[0];
        const a = axis === "x" ? [at, face, top] : [face, at, top];
        const b = axis === "x" ? [at, face, top - length] : [face, at, top - length];
        (big ? major : minor).push(segment(a, b, projection));
    }
    return { minor: minor.join(""), major: major.join("") };
}
function radialTicks(cx, cy, radius, count, every, z, lengths, projection, from = 0, span = Math.PI * 2) {
    const minor = [];
    const major = [];
    const closed = Math.abs(span - Math.PI * 2) < 1e-9;
    const steps = closed ? count : count + 1;
    for (let index = 0; index < steps; index++) {
        const angle = from + (index / count) * span;
        const big = index % every === 0;
        const inner = radius - (big ? lengths[1] : lengths[0]);
        const sx = Math.sin(angle);
        const sy = -Math.cos(angle);
        (big ? major : minor).push(lineOnTop([cx + sx * inner, cy + sy * inner], [cx + sx * radius, cy + sy * radius], z, projection));
    }
    return { minor: minor.join(""), major: major.join("") };
}
const haloOf = (plan, z, height, projection) => slabOf(plan, z, height, projection).fill;
function axisVector(projection, [dx, dy, dz]) {
    const origin = iso([0, 0, 0], projection);
    const moved = iso([dx, dy, dz], projection);
    return [moved[0] - origin[0], moved[1] - origin[1]];
}
const fine = (value) => Math.round(value * 100) / 100;
function translateAlong(projection, by) {
    const [x, y] = axisVector(projection, by);
    return `translate(${fine(x)} ${fine(y)})`;
}
const thousandth = (value) => Math.round(value * 1000) / 1000;
function axesAt(at, z, projection) {
    const origin = iso([at[0], at[1], z], projection);
    const along = (point) => {
        const [px, py] = iso(point, projection);
        return [px - origin[0], py - origin[1]];
    };
    return { origin, x: along([at[0] + 1, at[1], z]), y: along([at[0], at[1] + 1, z]), z: along([at[0], at[1], z + 1]) };
}
const matrixOf = (u, v, origin) => `matrix(${thousandth(u[0])} ${thousandth(u[1])} ${thousandth(v[0])} ${thousandth(v[1])} ${thousandth(origin[0])} ${thousandth(origin[1])})`;
function holdStill(element, [dx, dy]) {
    const text = dx || dy ? `translate(${-dx} ${-dy})` : "";
    element.querySelectorAll("[data-hold]").forEach((node) => (text ? node.setAttribute("transform", text) : node.removeAttribute("transform")));
}
function topMatrix(at, z, projection, along = "x") {
    const { origin, x, y } = axesAt(at, z, projection);
    return along === "x" ? matrixOf(x, y, origin) : matrixOf([-y[0], -y[1]], x, origin);
}
function sideMatrix(at, z, projection, face) {
    const { origin, x, y, z: up } = axesAt(at, z, projection);
    const down = [-up[0], -up[1]];
    return face === "left" ? matrixOf(x, down, origin) : matrixOf([-y[0], -y[1]], down, origin);
}
function screenRise(height, projection) {
    const { cosE, k } = cameraOf(projection);
    return height * cosE * k;
}
function fitProjection(points, width, height, { pad = 24, headroom = 0, azimuth = AZIMUTH, elevation = ELEVATION } = {}) {
    const unit = { origin: [0, 0], scale: 1, azimuth, elevation };
    const flat = points.map((point) => iso(point, unit));
    const xs = flat.map(([x]) => x);
    const ys = flat.map(([, y]) => y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const up = Math.min(...ys);
    const down = Math.max(...ys);
    const scale = Math.min((width - pad * 2) / (right - left), (height - pad * 2 - headroom) / (down - up));
    return {
        origin: [width / 2 - ((left + right) / 2) * scale, headroom + (height - headroom) / 2 - ((up + down) / 2) * scale],
        scale,
        azimuth,
        elevation,
    };
}
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const attrs = (pairs) => Object.entries(pairs)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([key, value]) => ` ${key}="${escape(String(value))}"`)
    .join("");
function solidSvg(paths, { tone = "hi", crease = "faint", halo = false, lit = false, flat = false, className, inner = "" } = {}) {
    const parts = [];
    if (halo)
        parts.push(`<path class="iso-halo" d="${paths.fill}"/>`);
    parts.push(`<path class="iso-fill" d="${paths.fill}"/>`);
    if (!flat) {
        paths.shades.forEach((d, shade) => {
            if (d)
                parts.push(`<path class="iso-shade" data-shade="${shade}" d="${d}"/>`);
        });
        parts.push(`<path class="iso-top" d="${paths.top}"/>`);
    }
    if (crease !== "none" && paths.crease)
        parts.push(`<path class="iso-line iso-crease" data-tone="${crease}" d="${paths.crease}"/>`);
    if (crease !== "none" && paths.bevel)
        parts.push(`<path class="iso-line iso-bevel" data-tone="${crease}" d="${paths.bevel}"/>`);
    if (inner)
        parts.push(inner);
    parts.push(`<path class="iso-line iso-edge" data-tone="${tone}" d="${paths.outline}"/>`);
    return `<g${attrs({ class: className ? `iso-solid ${className}` : "iso-solid", "data-lit": lit ? "" : undefined, "data-seamless": paths.seamless ? "" : undefined })}>${parts.join("")}</g>`;
}
function lineSvg(d, { tone = "lo", dotted = false, dashed = false, flow = false, className, free } = {}) {
    if (!d)
        return "";
    return `<path${attrs({
        class: className ? `iso-line ${className}` : "iso-line",
        "data-tone": tone,
        "data-free": free === true ? "" : free || undefined,
        "data-dotted": dotted ? "" : undefined,
        "data-dashed": dashed ? "" : undefined,
        "data-flow": flow ? "" : undefined,
        d,
    })}/>`;
}
function dotsSvg(points, { size = 0.5, tone = "mid", pulse = false } = {}) {
    const dots = points
        .map(([x, y, alpha], index) => `<circle cx="${tenth(x)}" cy="${tenth(y)}" r="${size}"${alpha !== undefined && alpha < 1 ? ` fill-opacity="${Math.max(0, alpha).toFixed(2)}"` : ""}${pulse ? ` data-pulse="" style="--pulse-at:${(index * 137) % 1600}ms"` : ""}/>`)
        .join("");
    return `<g class="iso-dots" data-tone="${tone}">${dots}</g>`;
}
function fadedSvg(list, style = {}) {
    const groups = new Map();
    for (const entry of list) {
        const [d, alpha] = Array.isArray(entry) ? entry : [entry.d, entry.alpha];
        if (!d || !(alpha > 0.02))
            continue;
        const level = Math.min(1, Math.round(alpha * 20) / 20);
        groups.set(level, (groups.get(level) ?? "") + d);
    }
    return [...groups].map(([alpha, d]) => (alpha >= 1 ? lineSvg(d, style) : `<g opacity="${alpha.toFixed(2)}">${lineSvg(d, style)}</g>`)).join("");
}
function fadeLineSvg(points, { fade = [0, 0], tone = "lo", className, stops = 6 } = {}) {
    if (points.length < 2)
        return "";
    const ease = (t) => t * t * (3 - 2 * t);
    const hashOf = (text) => {
        let hash = 2166136261;
        for (let index = 0; index < text.length; index++)
            hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
        return (hash >>> 0).toString(36);
    };
    const lengths = [0];
    for (let index = 1; index < points.length; index++)
        lengths.push(lengths[index - 1] + Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
    const at = (length) => {
        let index = 1;
        while (index < points.length - 1 && lengths[index] < length)
            index++;
        const span = lengths[index] - lengths[index - 1] || 1;
        const t = Math.max(0, Math.min(1, (length - lengths[index - 1]) / span));
        return [points[index - 1][0] + (points[index][0] - points[index - 1][0]) * t, points[index - 1][1] + (points[index][1] - points[index - 1][1]) * t];
    };
    const pieceOf = (from, to) => [at(from), ...points.filter((_, index) => lengths[index] > from + 1e-6 && lengths[index] < to - 1e-6), at(to)];
    const total = lengths[lengths.length - 1];
    if (total < 1e-6)
        return "";
    let [start, end] = Array.isArray(fade) ? fade : [fade, fade];
    if (start + end > total) {
        const share = total / (start + end);
        start *= share;
        end *= share;
    }
    const paint = `var(--anatomy-${tone})`;
    const ramp = (piece, rising) => {
        const d = pathOf(piece);
        const [x1, y1] = piece[0];
        const [x2, y2] = piece[piece.length - 1];
        const id = `iso-fade-${hashOf(`${d}|${tone}|${rising}`)}`;
        const marks = Array.from({ length: stops + 1 }, (_, index) => {
            const t = index / stops;
            const alpha = ease(rising ? t : 1 - t);
            return `<stop offset="${t.toFixed(3)}" stop-opacity="${alpha.toFixed(3)}" style="stop-color:${paint}"/>`;
        }).join("");
        const gradient = `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${tenth(x1)}" y1="${tenth(y1)}" x2="${tenth(x2)}" y2="${tenth(y2)}">${marks}</linearGradient>`;
        return `<defs>${gradient}</defs><path${attrs({ class: className ? `iso-line ${className}` : "iso-line", "data-tone": tone, "data-free": rising ? "start" : "end", d, style: `stroke:url(#${id})` })}/>`;
    };
    const parts = [];
    if (start > 0.05)
        parts.push(ramp(pieceOf(0, start), true));
    if (total - end - start > 0.05)
        parts.push(lineSvg(pathOf(pieceOf(start, total - end)), { tone, className }));
    if (end > 0.05)
        parts.push(ramp(pieceOf(total - end, total), false));
    return `<g class="iso-fade">${parts.join("")}</g>`;
}
function wireSvg(from, to, { via = [], tone = "lo", dotted = false, dashed = false, flow = false, ends = "both", size = 1.2 } = {}) {
    const d = pathOf([from, ...via, to]);
    const end = ([x, y]) => `<circle class="iso-wire-end" cx="${tenth(x)}" cy="${tenth(y)}" r="${size}"/>`;
    return `<g class="iso-wire" data-tone="${tone}">${lineSvg(d, { tone, dotted, dashed, flow })}${ends === "both" || ends === "from" ? end(from) : ""}${ends === "both" || ends === "to" ? end(to) : ""}</g>`;
}
function faceTextSvg(transform, text, { size = 3, tone = "mid", anchor = "start" } = {}) {
    return `<text class="iso-face-text" data-tone="${tone}" transform="${transform}" font-size="${size}" text-anchor="${anchor}">${escape(text)}</text>`;
}
function groupSvg(children, extra = {}) {
    return `<g${attrs(extra)}>${Array.isArray(children) ? children.join("") : children}</g>`;
}
function figureSvg({ width, height, label, body, standalone = false, className }) {
    const style = standalone ? `<style>${ISO_CSS}</style>` : "";
    return `<svg${attrs({
        xmlns: "http://www.w3.org/2000/svg",
        class: `iso-svg${standalone ? " iso" : ""}${className ? ` ${className}` : ""}`,
        "data-theme": standalone || undefined,
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": label,
    })}>${style}${Array.isArray(body) ? body.join("") : body}</svg>`;
}
function swatchSvg(mark) {
    if (mark === "raised" || mark === "flat" || mark === "lit") {
        const body = mark === "flat" ? "M2 6.5 8 3.5 14 6.5 8 9.5Z" : "M2 4.5 8 1.5 14 4.5 14 6 8 9 2 6Z";
        const crease = mark === "flat" ? "" : `<path class="iso-swatch-crease" d="M2 4.5 8 7.5 14 4.5"/>`;
        return `<svg class="iso-swatch" data-mark="${mark}" viewBox="0 0 16 10" aria-hidden="true"><path d="${body}"/>${crease}</svg>`;
    }
    return `<svg class="iso-swatch" data-mark="${mark}" viewBox="0 0 16 10" aria-hidden="true"><path d="M1.5 5h13"/></svg>`;
}
function plateHtml({ fig, title, hint, readout = "", keys = [], caption, body }) {
    const corner = (name, text, extra = "") => `<span class="iso-plate-corner" data-corner="${name}"${extra}>${escape(text)}</span>`;
    const legend = keys.length || caption
        ? `<figcaption class="iso-legend">${keys.length ? `<span class="iso-keys">${keys.map((key) => `<span class="iso-key">${swatchSvg(key.mark)}${escape(key.label)}</span>`).join("")}</span>` : ""}${caption ? `<span class="iso-caption">${escape(caption)}</span>` : ""}</figcaption>`
        : "";
    return `<figure class="iso-figure"><div class="iso-plate"><div class="iso-plate-corners" aria-hidden="true">${corner("fig", fig)}${title ? corner("title", title) : ""}${hint ? corner("hint", hint) : ""}${corner("readout", readout, " data-readout")}</div>${body}</div>${legend}</figure>`;
}
function pageHtml({ title, theme = "dark", body, script = "", width = 650 }) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>${ISO_CSS}${PAGE_CSS.replace("__WIDTH__", String(width))}</style></head><body class="iso" data-theme="${theme}"><main class="iso-page">${body}</main>${script ? `<script type="module">${script.replace(/<\/(script)/gi, "<\\/$1")}</script>` : ""}</body></html>`;
}
const PAGE_CSS = `
*{box-sizing:border-box}
html{color-scheme:dark}
body[data-theme="light"]{color-scheme:light}
body{margin:0;background:var(--anatomy-page);color:var(--anatomy-text);font:14px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.iso-page{width:min(__WIDTH__px,100% - 32px);margin:64px auto 96px}
`;
const ISO_CSS = `
.iso{
  --anatomy-page:#0b0b0b;--anatomy-card:#131313;--anatomy-text:#a3a3a3;--anatomy-strong:#e6e6e6;--anatomy-muted:#6e6e6e;
  --anatomy-paper:#131313;--anatomy-face:#1b1b1b;--anatomy-top:#1c1c1c;
  --anatomy-shade-0:#0f0f0f;--anatomy-shade-1:#121212;--anatomy-shade-2:#151515;--anatomy-shade-3:#181818;
  --anatomy-lit-top:#262626;--anatomy-lit-shade:#1d1d1d;
  --anatomy-hi:#d4d4d4;--anatomy-mid:#6a6a6a;--anatomy-lo:#3e3e3e;--anatomy-faint:#2a2a2a;--anatomy-lit:#ffffff;
  --anatomy-halo:#050505;--anatomy-halo-opacity:.9;--anatomy-dot:#e6e6e6;
  --anatomy-red:#ff6b6b;--anatomy-green:#6be0a0;--anatomy-blue:#6b9bff;
  --anatomy-weight:.6px;--anatomy-ease:cubic-bezier(.32,.72,0,1);
  --anatomy-mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --anatomy-lift:inset 0 1px 0 0 #ffffff0a,inset 0 0 0 1px #ffffff06,0 0 0 1px #00000026,0 1px 1px -.5px #00000014,0 3px 3px -1.5px #00000014,0 6px 6px -3px #00000014,0 12px 12px -6px #00000014;
}
.iso[data-theme="light"]{
  --anatomy-page:#f2f2ef;--anatomy-card:#fbfbfa;--anatomy-text:#57575a;--anatomy-strong:#18181a;--anatomy-muted:#8c8c90;
  --anatomy-paper:#fbfbfa;--anatomy-face:#ffffff;--anatomy-top:#ffffff;
  --anatomy-shade-0:#dcdcd9;--anatomy-shade-1:#e5e5e2;--anatomy-shade-2:#ededea;--anatomy-shade-3:#f4f4f1;
  --anatomy-lit-top:#ffffff;--anatomy-lit-shade:#eeeeeb;
  --anatomy-hi:#26262a;--anatomy-mid:#8a8a8f;--anatomy-lo:#b4b4b8;--anatomy-faint:#d4d4d6;--anatomy-lit:#000000;
  --anatomy-halo:#8a8a80;--anatomy-halo-opacity:.32;--anatomy-dot:#3a3a3e;
  --anatomy-red:#e5484d;--anatomy-green:#30a46c;--anatomy-blue:#3e63dd;
  --anatomy-lift:inset 0 1px 0 0 #ffffff,0 0 0 1px #0000000f,0 1px 1px -.5px #0000000a,0 3px 3px -1.5px #0000000a,0 6px 6px -3px #0000000a,0 12px 12px -6px #0000000a;
}
.iso-svg{display:block;width:100%;height:auto;overflow:visible}
.iso-svg path,.iso-svg circle{vector-effect:non-scaling-stroke}
.iso-fill{fill:var(--anatomy-paper);stroke:none}
.iso-solid[data-lit]>.iso-fill{fill:var(--anatomy-face)}
.iso-shade,.iso-top{stroke:none}
.iso-shade[data-shade="0"]{fill:var(--anatomy-shade-0)}
.iso-shade[data-shade="1"]{fill:var(--anatomy-shade-1)}
.iso-shade[data-shade="2"]{fill:var(--anatomy-shade-2)}
.iso-shade[data-shade="3"]{fill:var(--anatomy-shade-3)}
.iso-top{fill:var(--anatomy-top)}
.iso-solid[data-lit]>.iso-top{fill:var(--anatomy-lit-top)}
.iso-solid[data-lit]>.iso-shade{fill:var(--anatomy-lit-shade)}
.iso-solid[data-seamless]>.iso-shade,.iso-solid[data-seamless]>.iso-top{stroke-width:.4;stroke-linejoin:round}
.iso-solid[data-seamless]>.iso-shade[data-shade="0"]{stroke:var(--anatomy-shade-0)}
.iso-solid[data-seamless]>.iso-shade[data-shade="1"]{stroke:var(--anatomy-shade-1)}
.iso-solid[data-seamless]>.iso-shade[data-shade="2"]{stroke:var(--anatomy-shade-2)}
.iso-solid[data-seamless]>.iso-shade[data-shade="3"]{stroke:var(--anatomy-shade-3)}
.iso-solid[data-seamless]>.iso-top{stroke:var(--anatomy-top)}
.iso-solid[data-seamless][data-lit]>.iso-top{stroke:var(--anatomy-lit-top)}
.iso-solid[data-seamless][data-lit]>.iso-shade{stroke:var(--anatomy-lit-shade)}
.iso-solid[data-lit]>.iso-edge{stroke:var(--anatomy-lit)}
.iso-halo{fill:var(--anatomy-halo);stroke:none;filter:blur(9px);opacity:var(--anatomy-halo-opacity);transform:translateY(3px)}
.iso-line{fill:none;stroke:var(--anatomy-lo);stroke-width:var(--anatomy-weight);stroke-linecap:round;stroke-linejoin:round}
.iso-line[data-tone="hi"]{stroke:var(--anatomy-hi)}
.iso-line[data-tone="mid"]{stroke:var(--anatomy-mid)}
.iso-line[data-tone="lo"]{stroke:var(--anatomy-lo)}
.iso-line[data-tone="faint"]{stroke:var(--anatomy-faint)}
.iso-line[data-tone="lit"]{stroke:var(--anatomy-lit)}
.iso-line[data-tone="red"]{stroke:var(--anatomy-red)}
.iso-line[data-tone="green"]{stroke:var(--anatomy-green)}
.iso-line[data-tone="blue"]{stroke:var(--anatomy-blue)}
.iso-line[data-dotted]{stroke-dasharray:.01 3.5;stroke-width:1}
.iso-line[data-dashed]{stroke-dasharray:3 3}
.iso-line[data-flow]{stroke-dasharray:2 6}
.iso-wire-end{fill:var(--anatomy-paper);stroke:var(--anatomy-lo);stroke-width:var(--anatomy-weight)}
.iso-wire[data-tone="hi"] .iso-wire-end{stroke:var(--anatomy-hi)}
.iso-wire[data-tone="mid"] .iso-wire-end{stroke:var(--anatomy-mid)}
.iso-wire[data-tone="faint"] .iso-wire-end{stroke:var(--anatomy-faint)}
.iso-wire[data-tone="lit"] .iso-wire-end{stroke:var(--anatomy-lit)}
.iso-dots circle{fill:var(--anatomy-dot);stroke:none;opacity:.32}
.iso-dots[data-tone="hi"] circle{opacity:.85}
.iso-dots[data-tone="mid"] circle{opacity:.45}
.iso-dots[data-tone="lo"] circle{opacity:.22}
.iso-dots[data-tone="faint"] circle{opacity:.12}
.iso-face-text{fill:var(--anatomy-mid);font-family:var(--anatomy-mono);letter-spacing:.04em}
.iso-face-text[data-tone="hi"]{fill:var(--anatomy-hi)}
.iso-face-text[data-tone="lo"]{fill:var(--anatomy-lo)}
.iso-face-text[data-tone="faint"]{fill:var(--anatomy-faint)}
.tb-body{fill:var(--anatomy-shade-2);stroke:none}
.tb-shine{fill:var(--anatomy-top);stroke:none}
.tb-shade{fill:var(--anatomy-shade-0);stroke:none}
.tb-ring{fill:none;stroke:var(--anatomy-lo);stroke-width:.45;stroke-linecap:butt;stroke-linejoin:round}
.tb-ring[data-tone="mid"]{stroke:var(--anatomy-mid)}
.tb-ring[data-tone="faint"]{stroke:var(--anatomy-faint)}
.tb-ring[data-tone="hi"]{stroke:var(--anatomy-hi)}
@keyframes iso-flow{to{stroke-dashoffset:-32}}
@keyframes iso-pulse{0%,100%{opacity:.18}12%{opacity:1}40%{opacity:.18}}
.iso-line[data-flow]{animation:iso-flow 1600ms linear infinite}
.iso-dots circle[data-pulse]{animation:iso-pulse 1600ms steps(1,end) infinite;animation-delay:var(--pulse-at,0ms)}
.iso-figure{margin:32px 0 36px}
.iso-plate{position:relative;padding:52px 24px;border-radius:0;background:var(--anatomy-card);box-shadow:0 0 0 1px var(--anatomy-mid);--anatomy-paper:var(--anatomy-card)}
.iso-plate-corners{position:absolute;inset:18px 20px;pointer-events:none}
.iso-plate-corner{position:absolute;color:var(--anatomy-muted);font-family:var(--anatomy-mono);font-size:10.5px;line-height:1;letter-spacing:.04em;white-space:nowrap}
.iso-plate-corner[data-corner="fig"]{top:0;left:0;color:var(--anatomy-text)}
.iso-plate-corner[data-corner="title"]{top:0;right:0;text-transform:uppercase;letter-spacing:.1em}
.iso-plate-corner[data-corner="hint"]{bottom:0;left:0;text-transform:uppercase;letter-spacing:.1em}
.iso-plate-corner[data-corner="readout"]{right:0;bottom:0;color:var(--anatomy-text);font-variant-numeric:tabular-nums}
.iso-plate .iso-svg{margin:0 auto}
.iso-legend{display:grid;gap:8px;margin-top:12px;color:var(--anatomy-muted);font-size:13px;line-height:1.55}
.iso-keys{display:flex;flex-wrap:wrap;gap:6px 18px}
.iso-key{display:inline-flex;align-items:center;gap:7px}
.iso-swatch{width:16px;height:10px;flex:none;overflow:visible}
.iso-swatch path{fill:none;stroke:var(--anatomy-hi);stroke-width:1;vector-effect:non-scaling-stroke;stroke-linejoin:round;stroke-linecap:round}
.iso-swatch[data-mark="raised"] path,.iso-swatch[data-mark="flat"] path{stroke:var(--anatomy-mid)}
.iso-swatch[data-mark="lit"] path{stroke:var(--anatomy-lit)}
.iso-swatch[data-mark="dim"] path{stroke:var(--anatomy-lo)}
.iso-swatch[data-mark="dotted"] path{stroke-dasharray:.01 3;stroke-width:1.4}
.iso-swatch[data-mark="dashed"] path{stroke-dasharray:3 2.5}
.iso-swatch[data-mark="red"] path{stroke:var(--anatomy-red)}
.iso-swatch[data-mark="green"] path{stroke:var(--anatomy-green)}
.iso-swatch[data-mark="blue"] path{stroke:var(--anatomy-blue)}
.iso-swatch-crease{stroke:var(--anatomy-lo)!important}
@media (max-width:560px){.iso-plate{padding:48px 12px 70px}.iso-plate-corner[data-corner="hint"]{bottom:18px}}
@media (prefers-reduced-motion:reduce){.iso-line[data-flow],.iso-dots circle[data-pulse]{animation:none}}
`;

// Rear door leaves of the Arctic Cargo trailer. Rebuilt in the page for every frame
// (a rotation about z cannot be done with a screen transform), and once at build time
// for the closed pose, from this one module.
function makeDoors(k, P, HX0 = 300) {
  const HX = HX0; // hinge pin x: the outer face of the jamb
  const HY = 42.5; // hinge pin y: door right of centre seen from behind, hinges on the right (as on the real trailer)
  const Z0 = 52;
  const Z1 = 247; // 78 in tall at 2.5 px per in
  const A0 = 3; // leaf starts this far from the pin (knuckle barrel)
  const A1 = 84; // leaf free edge: a single 34 in personnel door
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
      const barA = A1 - 10;
      // lever handle with its back plate and a lock cylinder, on the free-edge side
      out.push(S(k.extrude(ring(barA - 3, barA + 3, 0, 3), 128, 22, P, { bevel: 0.3 }), { tone: "mid", crease: "lo" }));
      out.push(S(k.extrude(ring(barA - 1.2, barA + 1.2, 3, 7.4), 137, 3, P), { tone: "hi", crease: "lo" }));
      out.push(S(k.extrude(ring(barA - 17, barA + 1.6, 6.2, 9), 135.5, 4.4, P, { bevel: 0.3 }), { tone: "hi", crease: "lo" }));
      out.push(S(k.extrude(ring(barA - 1.2, barA + 1.2, 3, 4.4), 143, 3, P), { tone: "lo", crease: "none" }));
      // stainless kick plate over the lower part of the door, with its top edge and screws
      out.push(S(k.extrude(ring(A0 + 2, A1 - 2, 0, 0.9), Z0 + 1, 70, P), { tone: "lo", crease: "none", className: "rm-steel" }));
      out.push(k.lineSvg(`M${at(pt(A0 + 2, 0.9, Z0 + 71)).join(" ")}L${at(pt(A1 - 2, 0.9, Z0 + 71)).join(" ")}`, { tone: "faint" }));
      // printed ice-shard wrap
      for (const s of SHARDS) out.push(`<path class="rm-shard" d="M${s.map(([a, z]) => at(pt(a, 0.15, z)).map(f1).join(" ")).join("L")}Z"/>`);
    } else {
      // inner face: the gasket loop, a second step and the keeper plates
      const b = -TH;
      out.push(L([pt(A0 + 3, b, Z0 + 3), pt(A1 - 3, b, Z0 + 3), pt(A1 - 3, b, Z1 - 3), pt(A0 + 3, b, Z1 - 3)], true));
      out.push(L([pt(A0 + 5.2, b, Z0 + 5.2), pt(A1 - 5.2, b, Z0 + 5.2), pt(A1 - 5.2, b, Z1 - 5.2), pt(A0 + 5.2, b, Z1 - 5.2)], true));
      for (const z of [Z0 + 12, Z1 - 12]) out.push(S(k.extrude(ring(A1 - 12, A1 - 4, b - 1.4, b), z, 4, P), { tone: "mid" }));
    }
    // hinge barrels
    for (const z of [76, 147, 214]) out.push(S(k.extrude(ring(-2.2, A0 + 1, -TH + 1.5, 1.2), z, 10, P, { bevel: 0.2 }), { tone: "mid", crease: "lo" }));
    return { svg: out.join(""), mid: [...plan((A0 + A1) / 2, -TH / 2), (Z0 + Z1) / 2] };
  }

  const SHARDS = [
    [[6, 247], [34, 247], [18, 219]],
    [[52, 247], [80, 247], [78, 231], [62, 237]],
    [[4, 192], [22, 200], [14, 168], [5, 174]],
    [[58, 202], [78, 208], [77, 172], [64, 184]],
    [[30, 172], [46, 186], [52, 158], [38, 152]],
  ];
  function svg(near, far) {
    return leaf(1, near).svg;
  }
  return { svg, leaf, HX, HY };
}

const ALL = {"text":{"fr":{"title":"Chambre froide mobile","hint":"Source · groupe · porte · mode (← →)","readoutOff":"groupe arrêté · réfrigéré","aria":"Remorque réfrigérée Arctic Cargo à deux essieux, avec une porte d'accès étroite à l'arrière, paroi latérale coupée. Touche G : groupe électrogène. Touche P : porte d'accès pour une personne. Flèches gauche et droite : mode congelé, réfrigéré ou chauffage. Touche S : source d'alimentation.","keys":[["lit","Air froid, voyants et conduit sous tension : ce qui bouge quand le groupe tourne"],["raised","Paroi sandwich : tôle, mousse isolante, revêtement intérieur"],["edge","Cordon, conduit, lignes frigorifiques : du groupe à l'évaporateur"]],"caption":"Remorque Arctic Cargo {size}, paroi latérale coupée : hauteur intérieure de 8 pi, essieux tandem, boîte blanche à motif de glace. {weight}Trois modes : congelé (24 h de prérefroidissement), réfrigéré (2 h) et chauffage. Alimentation par la génératrice ou par une prise standard 120 V de bâtiment (câble fourni, une rallonge incluse). Une seule porte d'accès à l'arrière, pour une personne (34 po × 78 po) : on ne charge pas de palette par la porte. Plaque de protection ; escalier inclus. Le comportement affiché vient d'un modèle simple : le même calcul pilote les ventilateurs et l'air.","power":"Marche","doors":"Porte","off":"groupe arrêté","starting":"démarrage…","on":"groupe en marche","compressor":"compresseur","idle":"au repos","open":"porte ouverte","closed":"porte fermée","set":"mode","inside":"intérieur","srcgen":"Génératrice","srcbld":"Bâtiment","powerB":"Branché","offB":"bâtiment : hors tension","startingB":"mise sous tension…","onB":"bâtiment : sous tension","weight10":"Poids à vide 1 200 lb, charge utile 3 500 lb. ","doorNote":"Porte d'accès pour une personne — pas de chargement de palette par la porte","dim1":"Porte d'accès : 1 personne","dim2":"34 po × 78 po","mFrozen":"Congelé","mChilled":"Réfrigéré","mHeat":"Chauffage","lcdFrozen":"CONG","lcdChilled":"RÉFR","lcdHeat":"CHAU","titleBox":"Boîte réfrigérée","hintBox":"Branchement · porte · mode (← →)","readoutOffBox":"boîte hors tension · réfrigéré","ariaBox":"Boîte réfrigérée Arctic Cargo posée au sol, avec une porte d'accès étroite à l'arrière, paroi latérale coupée. Touche P : porte d'accès pour une personne. Flèches gauche et droite : mode congelé, réfrigéré ou chauffage.","captionBox":"Boîte Arctic Cargo {size}, paroi latérale coupée : la même chambre froide qu'une remorque, livrée directement au sol sur des patins, sans roues ni attelage. Hauteur intérieure de 8 pi, boîte blanche à motif de glace. Trois modes : congelé (24 h de prérefroidissement), réfrigéré (2 h) et chauffage. Alimentation par une prise standard 120 V de bâtiment (câble fourni, une rallonge incluse). Une seule porte d'accès à l'arrière, pour une personne (34 po × 78 po) : on ne charge pas de palette par la porte. Plaque de protection ; escalier inclus."},"en":{"title":"Mobile cold room","hint":"Source · power · door · mode (← →)","readoutOff":"generator off · refrigerated","aria":"Arctic Cargo refrigerated tandem-axle trailer, side wall cut away. Key G: generator. Key P: one-person access door. Left and right arrows: frozen, refrigerated or heating mode. Key S: power source.","keys":[["lit","Cold air, indicator lamps and the live conduit: what moves when the generator runs"],["raised","Sandwich wall: steel skin, insulating foam, inner liner"],["edge","Cord, conduit, refrigerant lines: from the generator to the evaporator"]],"caption":"Arctic Cargo trailer {size}, side wall cut away: 8 ft interior height, tandem axles, white box with an ice-shard wrap. {weight}Three modes: frozen (24 h of pre-cooling), refrigerated (2 h) and heating. Power comes from the generator or from a standard 120 V building outlet (cable supplied, one extension cord included). A single rear access door for one person (34 in × 78 in): pallets are not loaded through the door. Kick plate; stair included. What is shown comes from a simple model: the same calculation drives the fans and the air.","power":"Run","doors":"Door","off":"generator off","starting":"starting…","on":"generator running","compressor":"compressor","idle":"idle","open":"door open","closed":"door closed","set":"mode","inside":"inside","srcgen":"Generator","srcbld":"Building","powerB":"Connected","offB":"building: power off","startingB":"powering up…","onB":"building: power on","weight10":"1,200 lb empty, 3,500 lb capacity. ","doorNote":"Access door for one person — no pallet loading through the door","dim1":"Access door: one person","dim2":"34 in × 78 in","mFrozen":"Frozen","mChilled":"Refrigerated","mHeat":"Heating","lcdFrozen":"FRZ","lcdChilled":"COOL","lcdHeat":"HEAT","titleBox":"Refrigerated box","hintBox":"Power · door · mode (← →)","readoutOffBox":"box powered off · refrigerated","ariaBox":"Arctic Cargo refrigerated box set on the ground, side wall cut away. Key P: one-person access door. Left and right arrows: frozen, refrigerated or heating mode.","captionBox":"Arctic Cargo box {size}, side wall cut away: the same cold room as a trailer, delivered straight to the ground on skids, with no wheels or hitch. 8 ft interior height, white box with an ice-shard wrap. Three modes: frozen (24 h of pre-cooling), refrigerated (2 h) and heating. Power comes from a standard 120 V building outlet (cable supplied, one extension cord included). A single rear access door for one person (34 in × 78 in): pallets are not loaded through the door. Kick plate; stair included."}},"sizes":{"10":{"size":10,"P":{"origin":[266.5595708230246,361.82476157015316],"scale":0.865541903273884,"azimuth":57,"elevation":31},"geom":{"FAR":-97,"L":300,"HW":105,"ZF":44,"ZT":292},"ev":{"fans":[{"y":-28,"z":209},{"y":28,"z":209}],"x":52},"dial":{"x":151,"z":143}},"20":{"size":20,"P":{"origin":[205.8840048232051,316.8433411985648],"scale":0.6440915713206385,"azimuth":57,"elevation":31},"geom":{"FAR":-97,"L":600,"HW":105,"ZF":44,"ZT":292},"ev":{"fans":[{"y":-28,"z":209},{"y":28,"z":209}],"x":52},"dial":{"x":151,"z":143}}},"box":{"10":{"size":10,"P":{"origin":[266.4763929401183,374.052177258712],"scale":0.8659823936925861,"azimuth":57,"elevation":31},"geom":{"FAR":-97,"L":300,"HW":105,"ZF":44,"ZT":292},"ev":{"fans":[{"y":-28,"z":209},{"y":28,"z":209}],"x":52},"dial":{"x":151,"z":143}},"20":{"size":20,"P":{"origin":[205.8840048232051,325.92189255681393],"scale":0.6440915713206385,"azimuth":57,"elevation":31},"geom":{"FAR":-97,"L":600,"HW":105,"ZF":44,"ZT":292},"ev":{"fans":[{"y":-28,"z":209},{"y":28,"z":209}],"x":52},"dial":{"x":151,"z":143}}}};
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
