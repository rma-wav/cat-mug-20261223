// The Cat Clearly Did Not Knock Over That Mug
// A deterministic, code-only 1024x1024 illustration. No image assets,
// no dependencies: a small signed-distance rasterizer paints every shape,
// then a hand-written PNG encoder (node:zlib for DEFLATE) writes the file.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- canvas
type RGB = [number, number, number];
const px = new Float32Array(W * H * 3);

function setPx(x: number, y: number, c: RGB): void {
  const i = (y * W + x) * 3;
  px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2];
}
function blendPx(x: number, y: number, c: RGB, a: number): void {
  if (a <= 0) return;
  const i = (y * W + x) * 3;
  const t = Math.min(1, a);
  px[i] += (c[0] - px[i]) * t;
  px[i + 1] += (c[1] - px[i + 1]) * t;
  px[i + 2] += (c[2] - px[i + 2]) * t;
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (a: RGB, b: RGB, t: number): RGB =>
  [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];

// Paint a signed-distance shape. sdf(x,y) < 0 means inside; the edge is
// antialiased over ~1.6px. `color` may be a function for local shading.
type ColorFn = (x: number, y: number, d: number) => RGB;
function paint(
  box: [number, number, number, number],
  sdf: (x: number, y: number) => number,
  color: RGB | ColorFn,
  alpha = 1,
): void {
  const x0 = Math.max(0, Math.floor(box[0]));
  const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(W - 1, Math.ceil(box[2]));
  const y1 = Math.min(H - 1, Math.ceil(box[3]));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      const cover = clamp01(0.8 - d / 1.6);
      if (cover <= 0) continue;
      const c = typeof color === "function" ? color(x, y, d) : color;
      blendPx(x, y, c, cover * alpha);
    }
  }
}

// ------------------------------------------------------------------- SDFs
const circle = (cx: number, cy: number, r: number) =>
  (x: number, y: number) => Math.hypot(x - cx, y - cy) - r;

function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0) {
  const cs = Math.cos(-rot), sn = Math.sin(-rot);
  return (x: number, y: number) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cs - dy * sn) / rx;
    const v = (dx * sn + dy * cs) / ry;
    return (Math.hypot(u, v) - 1) * Math.min(rx, ry);
  };
}

// Ring following an ellipse outline (halo, mug handle, eye rims).
function ellipseRing(
  cx: number, cy: number, rx: number, ry: number, thick: number, rot = 0,
) {
  const base = ellipse(cx, cy, rx, ry, rot);
  return (x: number, y: number) => Math.abs(base(x, y)) - thick / 2;
}

function segment(x1: number, y1: number, x2: number, y2: number, r: number) {
  const vx = x2 - x1, vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  return (x: number, y: number) => {
    const t = clamp01(((x - x1) * vx + (y - y1) * vy) / len2);
    return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t)) - r;
  };
}

// A chain of thick segments: tails, whiskers, drip trails, outlines.
function polyline(pts: Array<[number, number]>, r: number) {
  const segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    segs.push(segment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r));
  }
  return (x: number, y: number) => Math.min(...segs.map((s) => s(x, y)));
}

// Smooth curve through points (quadratic Beziers sampled to a polyline).
function curve(
  p0: [number, number], p1: [number, number], p2: [number, number], r: number,
) {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24, s = 1 - t;
    pts.push([
      s * s * p0[0] + 2 * s * t * p1[0] + t * t * p2[0],
      s * s * p0[1] + 2 * s * t * p1[1] + t * t * p2[1],
    ]);
  }
  return polyline(pts, r);
}

function polygon(pts: Array<[number, number]>) {
  return (x: number, y: number) => {
    let inside = false;
    let best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
      const d = segment(xj, yj, xi, yi, 0)(x, y);
      if (d < best) best = d;
    }
    return inside ? -best : best;
  };
}

// Rounded rectangle, optionally rotated (mug body, floor boards, rug).
function roundRect(
  cx: number, cy: number, hw: number, hh: number, r: number, rot = 0,
) {
  const cs = Math.cos(-rot), sn = Math.sin(-rot);
  return (x: number, y: number) => {
    const dx = x - cx, dy = y - cy;
    const u = Math.abs(dx * cs - dy * sn) - (hw - r);
    const v = Math.abs(dx * sn + dy * cs) - (hh - r);
    const ax = Math.max(u, 0), ay = Math.max(v, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(u, v), 0) - r;
  };
}

const union = (...fs: Array<(x: number, y: number) => number>) =>
  (x: number, y: number) => Math.min(...fs.map((f) => f(x, y)));
const subtract = (
  a: (x: number, y: number) => number,
  b: (x: number, y: number) => number,
) => (x: number, y: number) => Math.max(a(x, y), -b(x, y));
const intersect = (
  a: (x: number, y: number) => number,
  b: (x: number, y: number) => number,
) => (x: number, y: number) => Math.max(a(x, y), b(x, y));

// Bounding box helper with padding.
const box = (
  cx: number, cy: number, rx: number, ry: number, pad = 6,
): [number, number, number, number] =>
  [cx - rx - pad, cy - ry - pad, cx + rx + pad, cy + ry + pad];

// ------------------------------------------------------------- PNG encoder
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const row = y * (1 + W * 3);
    raw[row] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      const src = (y * W + x) * 3;
      const dst = row + 1 + x * 3;
      raw[dst] = Math.max(0, Math.min(255, Math.round(px[src])));
      raw[dst + 1] = Math.max(0, Math.min(255, Math.round(px[src + 1])));
      raw[dst + 2] = Math.max(0, Math.min(255, Math.round(px[src + 2])));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- palette
const INK = hex("#2b2118");
const WALL_TOP = hex("#f7e8cf");
const WALL_BOT = hex("#eecfa3");
const FLOOR_A = hex("#b07a4a");
const FLOOR_B = hex("#9a6538");
const FUR = hex("#f2a65a");
const FUR_DARK = hex("#d97f36");
const FUR_DEEP = hex("#b85f22");
const CREAM = hex("#fff3e0");
const PINK = hex("#f49ac1");
const COFFEE = hex("#4a2a16");
const COFFEE_HI = hex("#7a4a26");
const MUG = hex("#2e8f86");
const MUG_DARK = hex("#1f6a63");
const GOLD = hex("#f6c945");

// --------------------------------------------------------------- backdrop
function backdrop(): void {
  // Warm kitchen wall, gently vignetted toward the corners.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = y / H;
      let c = mix(WALL_TOP, WALL_BOT, Math.min(1, t * 1.25));
      const dx = (x - 470) / 760, dy = (y - 430) / 760;
      const vig = clamp01(1 - 0.22 * Math.max(0, dx * dx + dy * dy - 0.35));
      c = [c[0] * vig, c[1] * vig, c[2] * vig];
      setPx(x, y, c);
    }
  }
  // Soft spotlight pool behind the suspect.
  paint(box(455, 470, 430, 430), circle(455, 470, 430),
    hex("#fff6df"), 0.35);
  // Window light bars on the wall, upper left.
  for (let i = 0; i < 3; i++) {
    paint(box(150 + i * 86, 190, 60, 210),
      roundRect(150 + i * 86, 190, 30, 185, 26, 0.32),
      hex("#ffffff"), 0.16);
  }
  // A small framed picture, knocked slightly crooked. Nobody knows how.
  const frame = roundRect(838, 168, 92, 72, 10, -0.09);
  paint(box(838, 168, 120, 100), frame, hex("#8a5a33"));
  paint(box(838, 168, 110, 92),
    roundRect(838, 168, 78, 58, 6, -0.09), hex("#fdf6e3"));
  paint(box(838, 150, 70, 60),
    intersect(circle(838, 150, 30), roundRect(838, 168, 78, 58, 6, -0.09)),
    hex("#f6c945"));
  paint(box(838, 205, 90, 40),
    intersect(ellipse(800, 228, 86, 34), roundRect(838, 168, 78, 58, 6, -0.09)),
    hex("#7fb069"));
  paint(box(872, 212, 70, 36),
    intersect(ellipse(878, 232, 70, 30), roundRect(838, 168, 78, 58, 6, -0.09)),
    hex("#5d9248"));

  // Floor: warm boards below the horizon line.
  paint([0, 726, W, H], (x, y) => 726 - y, (x, y) => {
    const row = Math.floor((y - 726) / 58);
    const base = row % 2 === 0 ? FLOOR_A : FLOOR_B;
    const seam = (y - 726) % 58 < 3 ? 0.78 : 1;
    const grain = 1 + 0.035 * Math.sin(x * 0.045 + row * 7.3);
    const shade = lerp(1.04, 0.82, (y - 726) / 298);
    return [base[0] * seam * grain * shade,
            base[1] * seam * grain * shade,
            base[2] * seam * grain * shade];
  });
  // Baseboard.
  paint([0, 700, W, 732], (x, y) => Math.max(700 - y, y - 730),
    hex("#fff8ec"));
  paint([0, 724, W, 734], (x, y) => Math.max(726 - y, y - 732),
    hex("#d9c39a"));
  // Vertical board joints, staggered per row.
  for (let row = 0; row < 6; row++) {
    const y = 726 + row * 58;
    for (let i = 0; i < 3; i++) {
      const x = ((i * 397 + row * 211) % 1024);
      paint(box(x, y + 29, 4, 32), segment(x, y + 2, x, y + 56, 2),
        hex("#7c4f28"), 0.55);
    }
  }
  // Round rug under the scene of the crime.
  paint(box(500, 905, 470, 130), ellipse(500, 905, 462, 122), hex("#c65d4e"));
  paint(box(500, 905, 440, 112), ellipse(500, 905, 424, 104), hex("#d97762"));
  paint(box(500, 905, 400, 96), ellipseRing(500, 905, 386, 88, 10),
    hex("#f2d5a0"), 0.8);
  paint(box(500, 905, 350, 80), ellipse(500, 905, 330, 70), hex("#e08a72"));
}

// ------------------------------------------------------------ coffee spill
function spill(): void {
  // Grounding shadows first.
  paint(box(455, 918, 300, 60), ellipse(455, 918, 288, 52), INK, 0.18);
  paint(box(800, 905, 190, 46), ellipse(800, 905, 178, 40), INK, 0.16);

  // Main puddle: overlapping blobs read as one irregular pool.
  const pool = union(
    ellipse(742, 916, 196, 52),
    ellipse(618, 934, 128, 40),
    ellipse(862, 938, 118, 38),
    ellipse(700, 892, 120, 34),
    circle(540, 922, 30),
    circle(936, 908, 26),
  );
  paint(box(740, 918, 300, 86), pool, (x, y) => {
    const sheen = clamp01(1 - Math.abs(y - 900) / 46);
    return mix(COFFEE, COFFEE_HI, sheen * 0.55);
  });
  // Glossy highlights skating on the surface.
  paint(box(690, 902, 130, 20), ellipse(690, 902, 118, 13, -0.04),
    hex("#c98d54"), 0.5);
  paint(box(848, 928, 80, 14), ellipse(848, 928, 68, 8, 0.05),
    hex("#c98d54"), 0.4);
  paint(box(596, 930, 56, 12), ellipse(596, 930, 46, 7), hex("#c98d54"), 0.35);

  // Drip trail wandering away from the mug, plus stray splashes.
  const trail: Array<[number, number, number]> = [
    [668, 862, 13], [626, 876, 10], [584, 866, 8], [548, 880, 6],
    [905, 866, 11], [946, 880, 8], [788, 976, 12], [712, 982, 8],
    [500, 940, 7], [962, 940, 9], [650, 972, 7],
  ];
  for (const [x, y, r] of trail) {
    paint(box(x, y, r + 8, r * 0.6 + 8), ellipse(x, y, r, r * 0.55), COFFEE);
    paint(box(x - r * 0.3, y - r * 0.2, r * 0.5, 6),
      ellipse(x - r * 0.3, y - r * 0.2, r * 0.42, r * 0.2),
      hex("#c98d54"), 0.55);
  }
  // One brave splash droplet mid-air, still falling.
  paint(box(640, 806, 16, 26), ellipse(640, 806, 10, 17), COFFEE);
  paint(box(636, 798, 6, 8), circle(636, 798, 4), hex("#e8b478"), 0.8);
}

// ---------------------------------------------------------------- the mug
// Tipped on its side, mouth facing the cat, handle up. The evidence.
function mug(): void {
  // Lying on its side: long axis horizontal, mouth open toward the cat,
  // base to the right, handle arcing up off the top side.
  const rot = -0.27;
  const cx = 852, cy = 856;
  // Handle behind/above the body.
  paint(box(862, 772, 96, 76),
    subtract(ellipseRing(862, 778, 56, 40, 25, rot),
             roundRect(cx, cy, 118, 74, 26, rot)),
    MUG_DARK);
  paint(box(862, 772, 96, 76),
    subtract(ellipseRing(862, 773, 56, 40, 25, rot),
             roundRect(cx, cy, 118, 74, 26, rot)),
    MUG);
  // Body with a soft cylindrical shade (light from above).
  paint(box(cx, cy, 150, 120), roundRect(cx, cy, 118, 74, 26, rot),
    (x, y) => {
      const t = clamp01((y - (cy - 74)) / 148);
      return mix(hex("#45b3a7"), MUG_DARK, t * 0.9);
    });
  paint(box(cx, cy, 150, 120),
    subtract(roundRect(cx, cy, 118, 74, 26, rot),
             roundRect(cx, cy + 9, 118, 74, 26, rot)),
    hex("#8fe0d4"), 0.5);
  // Cream band near the base and a paw print on the flank. Ironic.
  const band = intersect(
    roundRect(cx, cy, 118, 74, 26, rot),
    roundRect(cx + 74, cy - 12, 17, 84, 7, rot),
  );
  paint(box(cx + 74, cy - 12, 90, 110), band, CREAM, 0.92);
  const printAt = (x: number, y: number, s: number, c: RGB, a: number) => {
    paint(box(x, y, 34 * s, 28 * s), ellipse(x, y, 19 * s, 14 * s), c, a);
    for (const [dx, dy] of [[-23, -17], [-8, -24], [8, -24], [23, -17]]) {
      paint(box(x + dx * s, y + dy * s, 11 * s, 13 * s),
        ellipse(x + dx * s, y + dy * s, 8 * s, 10 * s), c, a);
    }
  };
  printAt(838, 862, 1.0, CREAM, 0.92);
  // Base rim at the right end.
  paint(box(962, 826, 40, 90), ellipse(962, 826, 20, 66, rot), MUG_DARK);
  paint(box(958, 826, 34, 84), ellipse(958, 826, 13, 56, rot), hex("#45b3a7"));
  // Open mouth at the left end: rim, cream interior, coffee inside.
  paint(box(742, 888, 62, 96), ellipse(742, 888, 44, 76, rot), MUG_DARK);
  paint(box(742, 888, 56, 90), ellipse(742, 888, 36, 67, rot), CREAM);
  paint(box(746, 892, 48, 80), ellipse(746, 892, 28, 57, rot), COFFEE);
  paint(box(738, 864, 30, 34), ellipse(738, 864, 15, 24, rot), COFFEE_HI, 0.85);
  // A last dribble escaping the lower lip toward the puddle.
  paint(box(700, 920, 34, 52),
    curve([732, 928], [718, 946], [730, 960], 9), COFFEE);
}

// ---------------------------------------------------------------- the cat
// Big, centred, sitting bolt upright. Eyes locked on the viewer.
// One paw is still suspiciously close to the mug. It means nothing.
function cat(): void {
  const furShade = (cx: number, cy: number, r: number): ColorFn =>
    (x, y) => {
      const t = clamp01(Math.hypot(x - cx, y - cy) / r);
      return mix(hex("#ffb877"), FUR, Math.min(1, t * 1.15));
    };

  // Tail curling around the base, tip flicking up on the left.
  const tailPts: Array<[number, number]> = [
    [640, 880], [470, 940], [300, 936], [196, 884], [168, 792], [196, 716],
  ];
  paint(box(420, 850, 330, 170), polyline(tailPts, 46), INK);
  paint(box(420, 850, 330, 170), polyline(tailPts, 38), FUR);
  // Tail stripes.
  for (const [x, y, a] of [
    [560, 922, 0.2], [420, 940, 0], [292, 922, -0.3], [206, 856, -0.8],
    [182, 768, -1.2],
  ] as Array<[number, number, number]>) {
    paint(box(x, y, 46, 46), segment(
      x - Math.sin(a) * 34, y - Math.cos(a) * 34,
      x + Math.sin(a) * 34, y + Math.cos(a) * 34, 11), FUR_DEEP, 0.85);
  }
  paint(box(196, 716, 52, 52), circle(196, 716, 40), FUR_DARK);
  paint(box(196, 716, 52, 52),
    subtract(circle(196, 716, 40), circle(210, 730, 40)), INK, 0.0);

  // Body: a plump seated pear, ink outline first.
  paint(box(445, 725, 250, 250), ellipse(445, 725, 238, 238), INK);
  paint(box(445, 725, 250, 250), ellipse(445, 725, 229, 229),
    furShade(400, 620, 330));
  // Haunches bulging at the sides.
  paint(box(262, 838, 120, 110), ellipse(262, 838, 108, 96), INK);
  paint(box(262, 838, 120, 110), ellipse(262, 838, 99, 87), FUR);
  paint(box(628, 838, 120, 110), ellipse(628, 838, 108, 96), INK);
  paint(box(628, 838, 120, 110), ellipse(628, 838, 99, 87), FUR);
  // Cream chest and belly.
  paint(box(445, 770, 150, 190), ellipse(445, 772, 136, 178), CREAM);
  paint(box(445, 700, 110, 120), ellipse(445, 692, 92, 108), hex("#fff9ef"));
  // Shoulder stripes.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const x = 445 + s * (168 + i * 8);
      const y = 640 + i * 52;
      paint(box(x, y, 60, 30),
        curve([x - s * 44, y - 14], [x, y + 8], [x + s * 40, y - 18], 10),
        FUR_DEEP, 0.7);
    }
  }

  // Front legs planted neatly together. Very well behaved legs.
  for (const x of [372, 518]) {
    paint(box(x, 845, 62, 130), segment(x, 742, x, 916, 47), INK);
    paint(box(x, 845, 62, 130), segment(x, 742, x, 916, 39), FUR);
    paint(box(x, 845, 40, 120), segment(x - 14, 760, x - 14, 900, 13),
      hex("#ffb877"), 0.7);
  }
  // Front paws side by side, toe beans implied by two neat lines each.
  for (const x of [372, 518]) {
    paint(box(x, 928, 72, 44), ellipse(x, 928, 62, 35), INK);
    paint(box(x, 928, 72, 44), ellipse(x, 928, 54, 28), CREAM);
    for (const dx of [-20, 0, 20]) {
      paint(box(x + dx, 918, 8, 20), segment(x + dx, 906, x + dx, 926, 3.4),
        FUR_DEEP, 0.75);
    }
  }
  for (const x of [372, 518]) {
    paint(box(x, 852, 48, 20), segment(x - 34, 848, x + 34, 856, 8), FUR_DEEP, 0.55);
  }
  // Chest fur overlaps the tops of the front legs so they grow out of
  // the body instead of reading as two separate pillars.
  paint(box(445, 704, 112, 110), ellipse(445, 704, 98, 98), CREAM);
  paint(box(445, 682, 92, 92), ellipse(445, 682, 78, 80), hex("#fff9ef"));

  // Hind paws peeking out at the base.
  for (const [x, s] of [[238, -1], [652, 1]] as Array<[number, number]>) {
    paint(box(x, 938, 84, 42), ellipse(x, 938, 74, 33, s * 0.12), INK);
    paint(box(x, 938, 84, 42), ellipse(x, 938, 66, 26, s * 0.12), FUR);
    for (const dx of [-26, 0, 26]) {
      paint(box(x + dx, 930, 8, 18), segment(x + dx, 920, x + dx, 938, 3.4),
        FUR_DEEP, 0.75);
    }
  }

  // THE paw. Extended toward the mug, just now being withdrawn.
  // (It was merely pointing at the mess. Helpfully.)
  paint(box(628, 716, 130, 110),
    curve([566, 664], [640, 690], [688, 742], 45), INK);
  paint(box(628, 716, 130, 110),
    curve([566, 664], [640, 690], [688, 742], 37), FUR);
  paint(box(614, 692, 110, 80),
    curve([580, 654], [640, 676], [682, 724], 13), hex("#ffb877"), 0.8);
  // Paw itself, toes spread, hovering by the mug's mouth.
  paint(box(700, 752, 64, 58), ellipse(700, 752, 54, 47, 0.5), INK);
  paint(box(700, 752, 64, 58), ellipse(700, 752, 46, 39, 0.5), CREAM);
  for (const [x, y] of [[668, 722], [694, 712], [720, 720], [736, 742]]) {
    paint(box(x, y, 22, 22), circle(x, y, 15), INK);
    paint(box(x, y, 22, 22), circle(x, y, 11), CREAM);
  }
  // Pink toe beans on the incriminating paw.
  paint(box(702, 758, 30, 24), ellipse(702, 758, 20, 15, 0.5), PINK);
  for (const [x, y] of [[672, 736], [696, 728], [720, 736]]) {
    paint(box(x, y, 14, 14), circle(x, y, 8), PINK);
  }
  // Motion ticks: the paw was definitely just leaving. Just now.
  for (const [x1, y1, x2, y2] of [
    [618, 640, 652, 618], [640, 676, 680, 660], [606, 700, 640, 692],
  ]) {
    paint(box((x1 + x2) / 2, (y1 + y2) / 2, 40, 30),
      segment(x1, y1, x2, y2, 5), INK, 0.45);
  }

  // Ears, tall and alert. Nothing to hide, ears up.
  const earL: Array<[number, number]> = [[292, 330], [268, 128], [452, 238]];
  const earR: Array<[number, number]> = [[598, 330], [622, 128], [438, 238]];
  for (const ear of [earL, earR]) {
    const grown = ear.map(([x, y]): [number, number] => [
      445 + (x - 445) * 1.07, 330 + (y - 330) * 1.07,
    ]);
    paint(box(445, 240, 230, 160), polygon(grown), INK);
    paint(box(445, 240, 230, 160), polygon(ear), FUR);
  }
  // Inner ears.
  paint(box(340, 238, 80, 110),
    polygon([[318, 300], [306, 176], [408, 246]]), PINK);
  paint(box(550, 238, 80, 110),
    polygon([[572, 300], [584, 176], [482, 246]]), PINK);
  paint(box(340, 248, 60, 90),
    polygon([[330, 292], [322, 200], [392, 250]]), hex("#f8c3d9"));
  paint(box(550, 248, 60, 90),
    polygon([[560, 292], [568, 200], [498, 250]]), hex("#f8c3d9"));

  // Head: big round moon of innocence.
  paint(box(445, 415, 222, 206), ellipse(445, 415, 212, 196), INK);
  paint(box(445, 415, 222, 206), ellipse(445, 415, 203, 187),
    furShade(400, 340, 320));
  // Cheek fluff points.
  for (const s of [-1, 1]) {
    paint(box(445 + s * 196, 486, 56, 70),
      polygon([
        [445 + s * 168, 438], [445 + s * 238, 500], [445 + s * 160, 528],
      ]), FUR);
    paint(box(445 + s * 188, 540, 48, 56),
      polygon([
        [445 + s * 156, 512], [445 + s * 220, 566], [445 + s * 140, 578],
      ]), FUR);
  }
  // Cream muzzle patch.
  paint(box(445, 522, 140, 92), ellipse(445, 524, 128, 82), CREAM);
  paint(box(445, 500, 100, 70), ellipse(445, 496, 86, 58), hex("#fff9ef"));

  // Forehead tabby stripes, like a tiny barcode of virtue.
  for (const [dx, len] of [[-72, 52], [-36, 66], [0, 74], [36, 66], [72, 52]]) {
    paint(box(445 + dx, 262, 24, 60),
      curve([445 + dx, 232], [445 + dx * 1.06, 262], [445 + dx * 1.12, 232 + len], 9),
      FUR_DEEP, 0.8);
  }
  // Cheek stripes.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const y = 452 + i * 40;
      paint(box(445 + s * 172, y, 62, 26),
        curve([445 + s * 128, y], [445 + s * 172, y + 8], [445 + s * 206, y - 6], 8),
        FUR_DEEP, 0.65);
    }
  }

  // Raised brows: the universal sign of "who, me?"
  for (const s of [-1, 1]) {
    const cx = 445 + s * 82;
    paint(box(cx, 318, 76, 34),
      curve([cx - 52, 330], [cx, 300], [cx + 52, 330], 8), FUR_DEEP);
  }

  // Enormous wide eyes, straight at the viewer. Pupils fully dilated.
  for (const s of [-1, 1]) {
    const cx = 445 + s * 82;
    const cy = 414;
    paint(box(cx, cy, 72, 88), ellipse(cx, cy, 63, 79), INK);
    paint(box(cx, cy, 72, 88), ellipse(cx, cy, 56, 72), hex("#ffffff"));
    // Iris: spring green, shaded top to bottom.
    paint(box(cx, cy, 52, 66), ellipse(cx, cy + 4, 44, 58), (x, y) => {
      const t = clamp01((y - (cy - 54)) / 116);
      return mix(hex("#3f7d4e"), hex("#8fd07a"), t);
    });
    // Dilated pupil.
    paint(box(cx, cy, 36, 56), ellipse(cx, cy + 4, 27, 47), hex("#171310"));
    // Highlights: one big, one small. Maximum pleading.
    paint(box(cx - 16, cy - 26, 24, 24), circle(cx - 16, cy - 26, 15),
      hex("#ffffff"));
    paint(box(cx + 15, cy + 22, 14, 14), circle(cx + 15, cy + 22, 7),
      hex("#ffffff"), 0.95);
    paint(box(cx + 20, cy - 40, 10, 10), circle(cx + 20, cy - 40, 4.5),
      hex("#ffffff"), 0.9);
    // Upper lash line, thick and earnest.
    paint(box(cx, cy - 58, 72, 40),
      curve([cx - 56, cy - 34], [cx, cy - 84], [cx + 56, cy - 34], 9), INK);
    // Tiny lower lid line.
    paint(box(cx, cy + 66, 56, 22),
      curve([cx - 38, cy + 58], [cx, cy + 76], [cx + 38, cy + 58], 4.5),
      FUR_DEEP, 0.8);
  }

  // Blush: caught, but make it cute.
  for (const s of [-1, 1]) {
    paint(box(445 + s * 148, 516, 54, 30),
      ellipse(445 + s * 148, 516, 44, 21, s * 0.15), PINK, 0.5);
  }

  // Small pink nose.
  paint(box(445, 502, 36, 26),
    polygon([[421, 492], [469, 492], [445, 518]]), hex("#e56b9a"));
  paint(box(437, 497, 16, 10), ellipse(437, 497, 10, 5, -0.3),
    hex("#ffc2d9"), 0.9);
  // Mouth: a tiny shocked "o" of disbelief at the accusation.
  paint(box(445, 546, 30, 34), ellipse(445, 546, 19, 24), INK);
  paint(box(445, 550, 22, 26), ellipse(445, 550, 12, 16), hex("#8a3b4d"));
  paint(box(445, 558, 16, 12), ellipse(445, 558, 9, 6), PINK);
  // Philtrum line from nose to mouth.
  paint(box(445, 526, 8, 16), segment(445, 518, 445, 528, 3.5), FUR_DEEP);

  // Whiskers, fanned wide and trembling with sincerity.
  for (const s of [-1, 1]) {
    const rows: Array<[number, number, number, number]> = [
      [508, 500, 668, 452], [514, 526, 682, 524], [508, 550, 660, 592],
    ];
    for (const [x1, y1, x2, y2] of rows) {
      const sx = 445 + s * (x1 - 445);
      const ex = 445 + s * (x2 - 445);
      paint(box((sx + ex) / 2, (y1 + y2) / 2, 110, 60),
        curve([sx, y1], [(sx + ex) / 2, (y1 + y2) / 2 - 6], [ex, y2], 2.9),
        hex("#ffffff"), 0.92);
    }
    // Whisker dots.
    for (const [dx, dy] of [[52, 512], [70, 528], [54, 540]]) {
      paint(box(445 + s * dx, dy, 8, 8), circle(445 + s * dx, dy, 3.2),
        FUR_DEEP, 0.7);
    }
  }

  // A halo, tilted. It slipped. That happens to angels all the time.
  paint(box(452, 104, 140, 56), ellipseRing(452, 104, 118, 31, 17, -0.16),
    hex("#c9930a"));
  paint(box(452, 99, 140, 56), ellipseRing(452, 99, 118, 31, 15, -0.16),
    (x, y) => mix(GOLD, hex("#ffe89a"), clamp01(1 - Math.abs(y - 96) / 70)));
  paint(box(376, 82, 60, 18), ellipse(376, 82, 44, 8, -0.16),
    hex("#fff6c9"), 0.85);
}


// Foreground spill drawn over the rug (and the hind paw's edge) so the
// coffee reads instantly at thumbnail size: stream + glossy pool.
function spillForeground(): void {
  paint(box(742, 918, 90, 70),
    curve([736, 916], [758, 938], [796, 952], 14), COFFEE);
  const pool = union(
    ellipse(838, 964, 148, 34),
    ellipse(716, 972, 88, 26),
    ellipse(938, 952, 70, 24),
    circle(640, 960, 20),
  );
  paint(box(820, 962, 260, 64), pool, (x, y) => {
    const sheen = clamp01(1 - Math.abs(y - 952) / 34);
    return mix(COFFEE, hex("#96602f"), sheen * 0.65);
  });
  paint(box(806, 954, 130, 16), ellipse(806, 954, 114, 9, -0.03),
    hex("#d9a05e"), 0.55);
  paint(box(922, 966, 64, 12), ellipse(922, 966, 52, 6, 0.04),
    hex("#d9a05e"), 0.45);
  for (const [x, y, r] of [[560, 972, 11], [972, 976, 12], [660, 992, 8]] as Array<[number,number,number]>) {
    paint(box(x, y, r + 8, r * 0.6 + 8), ellipse(x, y, r, r * 0.55), COFFEE);
  }
}

// ------------------------------------------------------------- sparkles
function sparkles(): void {
  const star = (cx: number, cy: number, r: number, c: RGB, a: number) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 - Math.PI / 2;
      const rad = i % 2 === 0 ? r : r * 0.24;
      pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
    }
    paint(box(cx, cy, r + 6, r + 6), polygon(pts), c, a);
  };
  star(196, 300, 30, GOLD, 0.95);
  star(712, 250, 24, GOLD, 0.9);
  star(788, 420, 18, hex("#ffffff"), 0.9);
  star(150, 520, 20, hex("#ffffff"), 0.85);
  star(640, 140, 16, GOLD, 0.85);
  star(268, 150, 15, hex("#ffffff"), 0.8);
  // A single sweat drop of pure innocence by the ear.
  paint(box(668, 330, 26, 44),
    union(circle(668, 344, 17),
          polygon([[652, 338], [684, 338], [668, 292]])),
    hex("#7ec8e3"));
  paint(box(661, 338, 10, 16), ellipse(661, 338, 5, 9, 0.3),
    hex("#ffffff"), 0.85);
}

// ------------------------------------------------------------------- main
function main(): void {
  backdrop();
  spill();
  mug();
  cat();
  spillForeground();
  sparkles();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "entry.png");
  writeFileSync(outPath, encodePng());
  console.log(`wrote ${outPath} (${W}x${H})`);
}

main();
