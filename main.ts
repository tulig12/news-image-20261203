// THE WORLD TODAY — Thursday 3 December 2026.
// One 1024x1024 PNG of the day's world news, drawn entirely in code.
// Pure Node stdlib (fs, path, zlib). No network, no packages, no clock,
// no randomness: two runs write byte-identical output.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const W = 1024;
const H = 1024;
const buf = Buffer.alloc(W * H * 3); // RGB framebuffer

// ---- palette ------------------------------------------------------------
const PAPER = [246, 239, 221];   // warm newspaper cream
const INK = [25, 23, 19];
const RED = [178, 38, 30];
const BLUE = [29, 78, 137];
const MUTED = [107, 98, 87];
const CARD = [252, 249, 240];    // panel card
const LINE = [190, 178, 152];    // hairline
const SKY = [205, 224, 238];
const SEA = [178, 205, 228];
const LAND = [232, 224, 200];
const DARK = [38, 42, 48];

// ---- framebuffer primitives --------------------------------------------
let CLIP = null; // {x0,y0,x1,y1} or null: scene drawing stays inside its box
function setClip(x, y, w, h) { CLIP = { x0: x, y0: y, x1: x + w, y1: y + h }; }
function clearClip() { CLIP = null; }
function setPx(x, y, c) {
  x = x | 0; y = y | 0;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  if (CLIP && (x < CLIP.x0 || x >= CLIP.x1 || y < CLIP.y0 || y >= CLIP.y1)) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
}
function fillRect(x, y, w, h, c) {
  let x0 = Math.max(0, x | 0), y0 = Math.max(0, y | 0);
  let x1 = Math.min(W, Math.ceil(x + w)), y1 = Math.min(H, Math.ceil(y + h));
  if (CLIP) {
    x0 = Math.max(x0, CLIP.x0); y0 = Math.max(y0, CLIP.y0);
    x1 = Math.min(x1, CLIP.x1); y1 = Math.min(y1, CLIP.y1);
  }
  if (x1 <= x0 || y1 <= y0) return;
  for (let yy = y0; yy < y1; yy++) {
    let i = (yy * W + x0) * 3;
    for (let xx = x0; xx < x1; xx++) {
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; i += 3;
    }
  }
}
function disc(cx, cy, r, c) {
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) setPx(x, y, c);
    }
  }
}
function ring(cx, cy, r, w, c) {
  const steps = Math.max(24, Math.floor(2 * Math.PI * r));
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    disc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, w / 2, c);
  }
}
// Thick line: sample discs along the segment.
function thickLine(x1, y1, x2, y2, w, c) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) { disc(x1, y1, w / 2, c); return; }
  const step = Math.max(0.4, w * 0.35);
  const n = Math.max(1, Math.ceil(len / step));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    disc(x1 + dx * t, y1 + dy * t, w / 2, c);
  }
}
function ellipse(cx, cy, rx, ry, c) {
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    const t = (y + 0.5 - cy) / ry;
    if (t < -1 || t > 1) continue;
    const hw = rx * Math.sqrt(1 - t * t);
    fillRect(cx - hw, y, hw * 2, 1, c);
  }
}
// Filled polygon (scanline).
function poly(pts, c) {
  let ymin = H, ymax = 0;
  for (let i = 0; i < pts.length; i += 2) {
    ymin = Math.min(ymin, pts[i + 1]); ymax = Math.max(ymax, pts[i + 1]);
  }
  ymin = Math.max(0, Math.floor(ymin)); ymax = Math.min(H - 1, Math.ceil(ymax));
  const n = pts.length / 2;
  for (let y = ymin; y <= ymax; y++) {
    const xs = [];
    for (let i = 0; i < n; i++) {
      const x1 = pts[i * 2], y1 = pts[i * 2 + 1];
      const x2 = pts[((i + 1) % n) * 2], y2 = pts[((i + 1) % n) * 2 + 1];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + (y + 0.5 - y1) * (x2 - x1) / (y2 - y1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      fillRect(xs[k], y, xs[k + 1] - xs[k], 1, c);
    }
  }
}

// ---- PNG encoder (deterministic: fixed filter choice, level 9) ----------
const CRC_T = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(b) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out;
}
function encodePNG() {
  const stride = W * 3;
  // Filter 0 (None) and filter 2 (Up); keep whichever deflates smaller.
  const raw0 = Buffer.alloc(H * (1 + stride));
  const raw2 = Buffer.alloc(H * (1 + stride));
  for (let y = 0; y < H; y++) {
    raw0[y * (1 + stride)] = 0;
    raw2[y * (1 + stride)] = 2;
    buf.copy(raw0, y * (1 + stride) + 1, y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const v = buf[y * stride + x];
      const up = y === 0 ? 0 : buf[(y - 1) * stride + x];
      raw2[y * (1 + stride) + 1 + x] = (v - up + 256) & 255;
    }
  }
  const d0 = zlib.deflateSync(raw0, { level: 9 });
  const d2 = zlib.deflateSync(raw2, { level: 9 });
  const idat = d0.length <= d2.length ? d0 : d2;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- stroke font ---------------------------------------------------------
// Grid: x 0..6, y 0..9, baseline y=7, cap height 7. Each glyph:
// [advance, [stroke, stroke, ...]] where a stroke is a flat [x1,y1,x2,y2,...].
// A zero-length stroke draws a dot.
const FONT = {
  A: [6, [[0, 7, 3, 0, 6, 7], [1.5, 4.5, 4.5, 4.5]]],
  B: [6, [[0, 0, 0, 7], [0, 0, 4, 0, 5.5, 1, 5.5, 2.5, 4, 3.5, 0, 3.5], [4, 3.5, 5.5, 4.5, 5.5, 6, 4, 7, 0, 7]]],
  C: [6, [[5.5, 1.5, 4, 0, 2, 0, 0, 2, 0, 5, 2, 7, 4, 7, 5.5, 5.5]]],
  D: [6, [[0, 0, 0, 7], [0, 0, 4, 0, 6, 2, 6, 5, 4, 7, 0, 7]]],
  E: [6, [[0, 0, 0, 7], [0, 0, 5, 0], [0, 3.5, 4, 3.5], [0, 7, 5, 7]]],
  F: [6, [[0, 0, 0, 7], [0, 0, 5, 0], [0, 3.5, 4, 3.5]]],
  G: [6, [[5.5, 1.5, 4, 0, 2, 0, 0, 2, 0, 5, 2, 7, 4, 7, 6, 5.5, 6, 3.5, 3.5, 3.5]]],
  H: [6, [[0, 0, 0, 7], [6, 0, 6, 7], [0, 3.5, 6, 3.5]]],
  I: [3, [[1.5, 0, 1.5, 7]]],
  J: [5, [[4, 0, 4, 6, 3, 7, 1.5, 7, 0.5, 6]]],
  K: [6, [[0, 0, 0, 7], [5.5, 0, 0.5, 3.5], [1.5, 3.5, 6, 7]]],
  L: [5.5, [[0, 0, 0, 7], [0, 7, 5.5, 7]]],
  M: [7, [[0, 7, 0, 0, 3.5, 4.5, 7, 0, 7, 7]]],
  N: [6.5, [[0, 7, 0, 0, 6.5, 7, 6.5, 0]]],
  O: [6.5, [[1, 0.5, 3.25, 0, 5.5, 0.5, 6.5, 2, 6.5, 5, 5.5, 6.5, 3.25, 7, 1, 6.5, 0, 5, 0, 2, 1, 0.5]]],
  P: [6, [[0, 0, 0, 7], [0, 0, 4, 0, 5.5, 1, 5.5, 2.5, 4, 3.5, 0, 3.5]]],
  Q: [6.5, [[1, 0.5, 3.25, 0, 5.5, 0.5, 6.5, 2, 6.5, 5, 5.5, 6.5, 3.25, 7, 1, 6.5, 0, 5, 0, 2, 1, 0.5], [3.5, 5, 6.5, 7.5]]],
  R: [6, [[0, 0, 0, 7], [0, 0, 4, 0, 5.5, 1, 5.5, 2.5, 4, 3.5, 0, 3.5], [3.5, 3.5, 6, 7]]],
  S: [6, [[5, 1, 4, 0, 2, 0, 1, 1, 1, 2.5, 2, 3.5, 4, 3.5, 5, 4.5, 5, 6, 4, 7, 2, 7, 1, 6]]],
  T: [6, [[0, 0, 6, 0], [3, 0, 3, 7]]],
  U: [6.5, [[0, 0, 0, 5, 1, 6.5, 3.25, 7, 5.5, 6.5, 6.5, 5, 6.5, 0]]],
  V: [6.5, [[0, 0, 3.25, 7, 6.5, 0]]],
  W: [9, [[0, 0, 2.25, 7, 4.5, 2, 6.75, 7, 9, 0]]],
  X: [6, [[0, 0, 6, 7], [6, 0, 0, 7]]],
  Y: [6, [[0, 0, 3, 3.5, 6, 0], [3, 3.5, 3, 7]]],
  Z: [6, [[0, 0, 6, 0, 0, 7, 6, 7]]],
  a: [6, [[5, 2, 5, 7, 4, 7, 2, 7, 1, 6, 1, 4, 2, 3, 4, 3, 5, 4]]],
  b: [6, [[0, 0, 0, 7], [0, 4.5, 1, 3.5, 3.5, 3.5, 5, 4.5, 5, 6, 4, 7, 2, 7, 0, 5.5]]],
  c: [5.5, [[5, 4, 4, 3, 2, 3, 1, 4, 1, 6, 2, 7, 4, 7, 5, 6]]],
  d: [6, [[6, 0, 6, 7], [6, 5, 5, 3.5, 3, 3.5, 1.5, 4.5, 1.5, 6, 3, 7, 5, 7, 6, 5]]],
  e: [6, [[1, 5, 5, 5], [5, 4, 4, 3, 2, 3, 1, 4, 1, 5.5, 2, 7, 4, 7, 5, 6]]],
  f: [4.5, [[3.5, 0, 2, 0.5, 2, 2, 2, 7], [1, 2.5, 3.5, 2.5]]],
  g: [6, [[5, 4, 5, 6, 4, 7, 2, 7, 1, 6, 1, 4, 2, 3, 4, 3, 5, 4], [5, 4, 5, 8, 4, 9.5, 2, 9.5, 1, 8.5]]],
  h: [6, [[0, 0, 0, 7], [0, 4, 1, 3, 3, 3, 4.5, 4, 4.5, 7]]],
  i: [3, [[1.5, 3, 1.5, 7], [1.5, 1, 1.5, 1]]],
  j: [3.5, [[2.5, 3, 2.5, 8, 2, 9.5, 1, 9.5], [2.5, 1, 2.5, 1]]],
  k: [5.5, [[0, 0, 0, 7], [5, 3, 1, 4.5], [2, 4.5, 5, 7]]],
  l: [3, [[1.5, 0, 1.5, 7]]],
  m: [8, [[0, 7, 0, 3.5, 1, 3, 2.5, 3, 3.5, 4, 3.5, 7], [3.5, 3.5, 4.5, 3, 6, 3, 7, 3.5, 7, 4, 7, 7]]],
  n: [6, [[0, 7, 0, 3.5, 1, 3, 3, 3, 4.5, 4, 4.5, 7]]],
  o: [6, [[1, 4, 2, 3, 4, 3, 5, 4, 5, 6, 4, 7, 2, 7, 1, 6, 1, 4]]],
  p: [6, [[0, 3, 0, 9.5], [0, 5, 1, 3.5, 3, 3.5, 4.5, 4.5, 4.5, 6, 3, 7, 1, 7, 0, 5]]],
  q: [6, [[6, 3, 6, 9.5], [6, 5, 5, 3.5, 3, 3.5, 1.5, 4.5, 1.5, 6, 3, 7, 5, 7, 6, 5]]],
  r: [4.5, [[0, 7, 0, 3.5, 1, 3, 2.5, 3, 3.5, 3.5]]],
  s: [5.5, [[4.5, 4, 3.5, 3, 2, 3, 1, 4, 1, 5, 2, 6, 4, 6, 5, 7]]],
  t: [4.5, [[2.5, 0, 2.5, 7], [1, 2.5, 4, 2.5], [1.5, 7, 2.5, 7.5, 4, 7]]],
  u: [6, [[0, 3, 0, 6, 1, 7, 3, 7, 4.5, 6], [4.5, 3, 4.5, 7]]],
  v: [6, [[0, 3, 2.5, 7, 5, 3]]],
  w: [8, [[0, 3, 1.75, 7, 3.5, 4.5, 5.25, 7, 7, 3]]],
  x: [5.5, [[0, 3, 5, 7], [5, 3, 0, 7]]],
  y: [6, [[0, 3, 2.5, 7, 5, 3], [4, 5, 3, 9.5, 2, 9.5]]],
  z: [5.5, [[0, 3, 5, 3, 0, 7, 5, 7]]],
  '0': [6.5, [[1, 0.5, 3.25, 0, 5.5, 0.5, 6.5, 2, 6.5, 5, 5.5, 6.5, 3.25, 7, 1, 6.5, 0, 5, 0, 2, 1, 0.5]]],
  '1': [4.5, [[1, 1.5, 2.5, 0, 2.5, 7], [1, 7, 4, 7]]],
  '2': [6, [[1, 1, 2, 0, 4, 0, 5.5, 1.5, 5, 3, 3.5, 4.5, 1, 7, 6, 7]]],
  '3': [6, [[1, 1, 2, 0, 4, 0, 5.5, 1.5, 5.5, 3, 4, 3.5], [4, 3.5, 5.5, 4.5, 5.5, 6, 4, 7, 2, 7, 1, 6]]],
  '4': [6, [[0.5, 0, 4.5, 4.5], [4.5, 0, 4.5, 7], [0, 4.5, 5.5, 4.5]]],
  '5': [6, [[5.5, 0, 0, 0, 0, 3.5], [1, 3.5, 4, 3.5, 5.5, 5, 5.5, 6, 4, 7, 2, 7, 1, 6]]],
  '6': [6.5, [[5, 1, 4, 0, 2, 0, 1, 1.5, 0, 3, 0, 5, 1, 6.5, 3.25, 7, 5.5, 6.5, 6.5, 5, 6.5, 4, 5, 3.5, 3, 3.5, 1.5, 4.5]]],
  '7': [6, [[0, 0, 6, 0, 3, 7]]],
  '8': [6.5, [[1.5, 0.8, 3.25, 0, 5, 0.8, 6, 2, 5, 3.2, 3.25, 3.5, 1.5, 3.2, 0.5, 2, 1.5, 0.8], [1, 4.2, 3.25, 3.5, 5.5, 4.2, 6, 5.5, 5, 6.5, 3.25, 7, 1.5, 6.5, 0.5, 5.5, 1, 4.2]]],
  '9': [6.5, [[5, 6, 3.25, 7, 1, 6.5, 0, 5, 0, 3, 1, 1.5, 3.25, 0, 5.5, 0.5, 6.5, 2, 6.5, 4, 5, 5, 3.5, 5.5], [6.5, 0, 6.5, 7]]],
  '.': [3, [[1.5, 7, 1.5, 7]]],
  ',': [3, [[1.5, 7, 1.5, 7], [1.5, 7.5, 0.5, 9]]],
  ':': [3, [[1.5, 2.5, 1.5, 2.5], [1.5, 6, 1.5, 6]]],
  ';': [3, [[1.5, 2.5, 1.5, 2.5], [1.5, 6, 1.5, 6], [1.5, 6.5, 0.5, 9]]],
  '!': [3, [[1.5, 0, 1.5, 5], [1.5, 6.5, 1.5, 6.5]]],
  '?': [6, [[1, 1.5, 2, 0, 4, 0, 5, 1.5, 5, 3, 4, 4, 3, 4.5], [3, 6, 3, 6]]],
  "'": [3, [[1.5, 0, 1.5, 2]]],
  '"': [5, [[1, 0, 1, 2], [4, 0, 4, 2]]],
  '-': [6, [[0, 3.5, 6, 3.5]]],
  '(': [4, [[3.5, 0, 1.5, 1.5, 1.5, 5.5, 3.5, 7]]],
  ')': [4, [[0.5, 0, 2.5, 1.5, 2.5, 5.5, 0.5, 7]]],
  '/': [5, [[4.5, 0, 0.5, 7]]],
  '%': [7, [[1.5, 1, 1.5, 1], [5.5, 6, 5.5, 6], [6, 0, 1, 7]]],
  '$': [6, [[5, 1, 4, 0, 2, 0, 1, 1, 1, 2.5, 2, 3.5, 4, 3.5, 5, 4.5, 5, 6, 4, 7, 2, 7, 1, 6], [3, -0.5, 3, 7.5]]],
  '·': [3, [[1.5, 3.5, 1.5, 3.5]]],
  '✓': [6, [[0.5, 4, 2, 6.5, 5.5, 1]]],
  '°': [4, [[1, 0, 3, 0, 3, 2, 1, 2, 1, 0]]],
  '+': [6, [[3, 1, 3, 6], [0.5, 3.5, 5.5, 3.5]]],
  '=': [6, [[0, 2.5, 6, 2.5], [0, 4.5, 6, 4.5]]],
  '#': [6, [[2, 0, 2, 7], [4, 0, 4, 7], [0, 2.5, 6, 2.5], [0, 4.5, 6, 4.5]]],
  '→': [6, [[0, 3.5, 5, 3.5], [3.5, 1.5, 5, 3.5, 3.5, 5.5]]],
  '…': [9, [[1, 7, 1, 7], [4.5, 7, 4.5, 7], [8, 7, 8, 7]]],
  '*': [5, [[2.5, 0, 2.5, 7], [0.5, 2, 4.5, 5], [4.5, 2, 0.5, 5]]],
  '<': [5, [[4, 1, 1, 3.5, 4, 6]]],
  '>': [5, [[1, 1, 4, 3.5, 1, 6]]],
};

// ---- text rendering ------------------------------------------------------
function normChar(ch) {
  if (ch === '–' || ch === '—') return '-';
  if (ch === '’' || ch === '‘') return "'";
  if (ch === '“' || ch === '”') return '"';
  return ch;
}
function glyphAdvance(ch, size, ls) {
  if (ch === ' ') return 3 * size / 7 + ls;
  const g = FONT[ch];
  if (!g) return 6 * size / 7 + ls; // unknown glyph: tofu width
  return g[0] * size / 7 + ls;
}
function textWidth(str, size, ls) {
  ls = ls || 0;
  let w = 0;
  for (const raw of str) {
    const ch = normChar(raw);
    w += glyphAdvance(ch, size, ls);
  }
  return w - (str.length ? ls : 0);
}
function drawGlyph(x, yBase, ch, size, w, c) {
  // (x, yBase): pen position, baseline y. size = cap height in px.
  const g = FONT[ch];
  const s = size / 7;
  if (!g) { // tofu box for a missing glyph
    const bx = x + 0.5 * s, by = yBase - 7 * s;
    fillRect(bx, by, 5 * s, 7 * s, c);
    return;
  }
  for (const stroke of g[1]) {
    for (let i = 0; i + 3 < stroke.length; i += 2) {
      const x1 = x + stroke[i] * s, y1 = yBase - (7 - stroke[i + 1]) * s;
      const x2 = x + stroke[i + 2] * s, y2 = yBase - (7 - stroke[i + 3]) * s;
      thickLine(x1, y1, x2, y2, w, c);
    }
    if (stroke.length === 2) { // dot
      disc(x + stroke[0] * s, yBase - (7 - stroke[1]) * s, w / 2, c);
    }
  }
}
function drawText(x, yBase, str, size, color, opts) {
  opts = opts || {};
  const ls = opts.ls || 0;
  const bold = !!opts.bold;
  const w = bold ? Math.max(1.4, size * 0.22) : Math.max(1.1, size * 0.15);
  let cx = x;
  if (opts.align === 'center') cx = x - textWidth(str, size, ls) / 2;
  else if (opts.align === 'right') cx = x - textWidth(str, size, ls);
  for (const raw of str) {
    const ch = normChar(raw);
    if (ch !== ' ') drawGlyph(cx, yBase, ch, size, w, color);
    cx += glyphAdvance(ch, size, ls);
  }
  return cx - x;
}
// Greedy word wrap; returns lines that fit maxW. Hard-splits a lone long word.
function wrap(str, size, maxW, ls) {
  ls = ls || 0;
  const words = str.split(' ');
  const lines = [];
  let cur = '';
  for (const word of words) {
    const trial = cur ? cur + ' ' + word : word;
    if (textWidth(trial, size, ls) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  // Hard-split any line still too wide (a single long word).
  const out = [];
  for (const line of lines) {
    if (textWidth(line, size, ls) <= maxW) { out.push(line); continue; }
    let part = '';
    for (const ch of line) {
      if (textWidth(part + ch, size, ls) > maxW && part) { out.push(part); part = ch; }
      else part += ch;
    }
    if (part) out.push(part);
  }
  return out;
}
function drawPara(x, yBase, str, size, maxW, lh, color, opts) {
  const lines = wrap(str, size, maxW, (opts && opts.ls) || 0);
  const n = (opts && opts.maxLines) ? Math.min(lines.length, opts.maxLines) : lines.length;
  for (let i = 0; i < n; i++) {
    drawText(x, yBase + i * lh, lines[i], size, color, opts);
  }
  return n;
}

// ---- drawn scenes --------------------------------------------------------
// Scene colors
const SC = {
  grey: [90, 96, 104], dark: [52, 56, 62], win: [240, 220, 120],
  flame: [230, 110, 30], flame2: [245, 180, 40], smoke: [150, 150, 150],
  water: [70, 130, 180], water2: [110, 170, 210], green: [90, 150, 80],
  green2: [120, 180, 100], ele: [140, 135, 125], ele2: [120, 115, 105],
  sand: [222, 205, 170], navy: [24, 32, 48], gold: [212, 175, 55],
  silver: [190, 195, 200], tawny: [176, 138, 82], yellow: [240, 200, 40],
  skin: [232, 196, 164], suit: [30, 32, 38], cream: [238, 228, 205],
};
function drawFlagPole(x, y, h, c1, c2) {
  thickLine(x, y, x, y - h, 1.5, INK);
  fillRect(x + 1, y - h, 16, 10, c1);
  if (c2) fillRect(x + 1, y - h + 5, 16, 5, c2);
}
function drawFigure(x, y, h, skin, hair, suitC) {
  // Stylised standing figure, feet at (x, y), height h.
  const hw = h * 0.16; // half body width
  // legs
  fillRect(x - hw, y - h * 0.34, hw * 0.8, h * 0.34, suitC);
  fillRect(x + hw * 0.2, y - h * 0.34, hw * 0.8, h * 0.34, suitC);
  // torso (tapered)
  poly([x - hw, y - h * 0.34, x - hw * 0.9, y - h * 0.72, x + hw * 0.9, y - h * 0.72, x + hw, y - h * 0.34], suitC);
  // head
  disc(x, y - h * 0.82, h * 0.11, skin);
  // hair cap
  poly([x - h * 0.11, y - h * 0.84, x - h * 0.10, y - h * 0.95, x + h * 0.10, y - h * 0.95, x + h * 0.11, y - h * 0.84], hair);
}
function sceneHero(x, y, w, h) {
  fillRect(x, y, w, h, SKY);
  disc(x + w * 0.86, y + h * 0.18, 22, [250, 240, 200]); // pale sun
  // distant Beijing skyline
  const skyline = [[0, 0.62], [0.06, 0.62], [0.06, 0.48], [0.10, 0.48], [0.10, 0.62], [0.14, 0.62], [0.14, 0.42], [0.17, 0.42], [0.17, 0.62], [0.78, 0.62], [0.78, 0.44], [0.82, 0.44], [0.82, 0.62], [0.86, 0.62], [0.86, 0.52], [0.90, 0.52], [0.90, 0.62], [1, 0.62], [1, 1], [0, 1]];
  const sp = [];
  for (const p of skyline) sp.push(x + p[0] * w, y + p[1] * h);
  poly(sp, [168, 185, 200]);
  // Great Hall of the People
  fillRect(x + w * 0.16, y + h * 0.60, w * 0.68, h * 0.30, [236, 230, 214]);
  poly([x + w * 0.16, y + h * 0.60, x + w * 0.50, y + h * 0.44, x + w * 0.84, y + h * 0.60], [224, 210, 186]);
  disc(x + w * 0.50, y + h * 0.50, 7, [178, 38, 30]); // hall emblem
  for (let i = 0; i < 9; i++) {
    const cx = x + w * (0.20 + i * 0.075);
    fillRect(cx, y + h * 0.62, w * 0.016, h * 0.26, [210, 196, 172]);
  }
  // steps + red carpet (thin band, not a block)
  fillRect(x + w * 0.28, y + h * 0.90, w * 0.44, h * 0.03, [190, 182, 168]);
  fillRect(x + w * 0.34, y + h * 0.93, w * 0.32, h * 0.03, [178, 178, 164]);
  fillRect(x + w * 0.42, y + h * 0.865, w * 0.16, h * 0.035, RED);
  // armored train, bottom left
  fillRect(x + w * 0.02, y + h * 0.82, w * 0.20, h * 0.13, [38, 80, 52]);
  for (let i = 0; i < 4; i++) fillRect(x + w * (0.035 + i * 0.045), y + h * 0.845, w * 0.028, h * 0.05, [200, 220, 200]);
  disc(x + w * 0.05, y + h * 0.965, 5, DARK); disc(x + w * 0.12, y + h * 0.965, 5, DARK); disc(x + w * 0.19, y + h * 0.965, 5, DARK);
  // flags
  drawFlagPole(x + w * 0.06, y + h * 0.62, 52, RED, null);
  disc(x + w * 0.06 + 5, y + h * 0.62 - 47, 2, [255, 220, 60]);
  drawFlagPole(x + w * 0.90, y + h * 0.62, 52, [30, 60, 160], [200, 40, 30]);
  // Kim (left, shorter) and Xi (right, taller), shaking hands
  drawFigure(x + w * 0.455, y + h * 0.865, h * 0.42, SC.skin, [20, 20, 22], SC.suit);
  drawFigure(x + w * 0.575, y + h * 0.865, h * 0.46, SC.skin, [120, 120, 118], SC.suit);
  thickLine(x + w * 0.49, y + h * 0.66, x + w * 0.54, y + h * 0.675, 5, SC.suit);
}
function scenePanel(kind, x, y, w, h) {
  if (kind === 'kyiv') {
    fillRect(x, y, w, h, [214, 222, 230]);
    fillRect(x, y + h - 8, w, 8, [70, 76, 84]);
    fillRect(x + w * 0.58, y + h * 0.20, w * 0.30, h * 0.62, SC.grey); // building
    for (let r = 0; r < 3; r++) for (let cI = 0; cI < 3; cI++)
      fillRect(x + w * (0.61 + cI * 0.09), y + h * (0.26 + r * 0.18), 7, 5, SC.win);
    poly([x + w * 0.55, y + h * 0.82, x + w * 0.60, y + h * 0.45, x + w * 0.66, y + h * 0.82], SC.flame);
    poly([x + w * 0.64, y + h * 0.82, x + w * 0.70, y + h * 0.55, x + w * 0.76, y + h * 0.82], SC.flame2);
    disc(x + w * 0.62, y + h * 0.30, 7, SC.smoke); disc(x + w * 0.70, y + h * 0.18, 9, SC.smoke);
    // drone
    thickLine(x + w * 0.12, y + h * 0.16, x + w * 0.22, y + h * 0.30, 2, DARK);
    thickLine(x + w * 0.22, y + h * 0.16, x + w * 0.12, y + h * 0.30, 2, DARK);
    disc(x + w * 0.17, y + h * 0.23, 3, DARK);
  } else if (kind === 'trump') {
    fillRect(x, y, w, h, [216, 228, 238]);
    ellipse(x + w * 0.50, y + h * 0.62, w * 0.24, h * 0.42, [240, 240, 236]); // dome
    fillRect(x + w * 0.47, y + h * 0.30, w * 0.06, h * 0.12, [240, 240, 236]);
    fillRect(x + w * 0.26, y + h * 0.62, w * 0.48, h * 0.20, [240, 240, 236]);
    for (let i = 0; i < 5; i++) fillRect(x + w * (0.29 + i * 0.09), y + h * 0.64, 4, h * 0.16, [200, 200, 196]);
    drawFlagPole(x + w * 0.08, y + h * 0.55, 26, RED, [255, 255, 255]);
    drawFlagPole(x + w * 0.88, y + h * 0.55, 26, BLUE, [255, 255, 255]);
    fillRect(x + w * 0.44, y + h * 0.78, w * 0.12, h * 0.14, DARK); // podium
    disc(x + w * 0.50, y + h * 0.72, 4, SC.skin);
  } else if (kind === 'india') {
    fillRect(x, y, w, h, [245, 232, 200]);
    fillRect(x, y + h - 12, w, 4, [255, 153, 51]);
    fillRect(x, y + h - 8, w, 4, [255, 255, 255]);
    fillRect(x, y + h - 4, w, 4, [19, 136, 8]);
    poly([x + w * 0.34, y + h * 0.28, x + w * 0.62, y + h * 0.28, x + w * 0.48, y + h * 0.12], [196, 168, 122]);
    fillRect(x + w * 0.32, y + h * 0.28, w * 0.32, h * 0.48, [214, 188, 148]);
    fillRect(x + w * 0.32, y + h * 0.28, w * 0.32, 2, [150, 120, 80]);
    fillRect(x + w * 0.32, y + h * 0.72, w * 0.32, 2, [150, 120, 80]);
    for (let i = 0; i < 5; i++) fillRect(x + w * (0.345 + i * 0.06), y + h * 0.32, 3, h * 0.40, [170, 142, 100]);
    fillRect(x + w * 0.10, y + h * 0.52, w * 0.14, h * 0.28, [70, 70, 76]); // ballot box
    fillRect(x + w * 0.13, y + h * 0.52, w * 0.08, 3, [40, 40, 44]);
    poly([x + w * 0.155, y + h * 0.42, x + w * 0.185, y + h * 0.42, x + w * 0.175, y + h * 0.52, x + w * 0.15, y + h * 0.52], [250, 248, 240]);
  } else if (kind === 'la') {
    fillRect(x, y, w, h, [200, 215, 225]);
    for (let i = 0; i < 8; i++) thickLine(x + w * (0.05 + i * 0.11), y + 2, x + w * (0.03 + i * 0.11), y + h * 0.28, 1, [140, 165, 185]);
    fillRect(x, y + h * 0.55, w, h * 0.45, SC.water);
    thickLine(x, y + h * 0.62, x + w, y + h * 0.58, 1.5, SC.water2);
    thickLine(x, y + h * 0.72, x + w, y + h * 0.68, 1.5, SC.water2);
    fillRect(x + w * 0.08, y + h * 0.30, w * 0.22, h * 0.34, [200, 190, 170]); // house
    poly([x + w * 0.06, y + h * 0.32, x + w * 0.19, y + h * 0.16, x + w * 0.32, y + h * 0.32], [150, 60, 50]);
    fillRect(x + w * 0.13, y + h * 0.40, 8, 6, SC.win);
    // rescue boat
    poly([x + w * 0.62, y + h * 0.52, x + w * 0.86, y + h * 0.52, x + w * 0.82, y + h * 0.68, x + w * 0.66, y + h * 0.68], [230, 110, 30]);
    disc(x + w * 0.72, y + h * 0.44, 4, SC.skin);
    fillRect(x + w * 0.70, y + h * 0.46, 5, 8, DARK);
    // palm
    thickLine(x + w * 0.94, y + h * 0.55, x + w * 0.94, y + h * 0.20, 2, [120, 90, 60]);
    thickLine(x + w * 0.94, y + h * 0.20, x + w * 0.86, y + h * 0.10, 2, SC.green);
    thickLine(x + w * 0.94, y + h * 0.20, x + w * 1.0, y + h * 0.10, 2, SC.green);
  } else if (kind === 'elephants') {
    fillRect(x, y, w, h, [240, 228, 196]);
    fillRect(x, y + h - 10, w, 10, SC.sand);
    thickLine(x + w * 0.10, y + h - 10, x + w * 0.16, y + h - 2, 1, [150, 125, 95]);
    thickLine(x + w * 0.55, y + h - 10, x + w * 0.50, y + h - 2, 1, [150, 125, 95]);
    // acacia
    thickLine(x + w * 0.92, y + h - 10, x + w * 0.92, y + h * 0.30, 2, [120, 90, 60]);
    ellipse(x + w * 0.92, y + h * 0.28, w * 0.07, 5, SC.green);
    // elephant 1 (large, left)
    ellipse(x + w * 0.28, y + h * 0.55, w * 0.13, h * 0.24, SC.ele);
    disc(x + w * 0.15, y + h * 0.48, 9, SC.ele);
    ellipse(x + w * 0.17, y + h * 0.46, 6, 8, SC.ele2);
    thickLine(x + w * 0.10, y + h * 0.52, x + w * 0.08, y + h * 0.78, 4, SC.ele2);
    fillRect(x + w * 0.20, y + h * 0.72, 5, h * 0.20, SC.ele2);
    fillRect(x + w * 0.34, y + h * 0.72, 5, h * 0.20, SC.ele2);
    // elephant 2 (small, right)
    ellipse(x + w * 0.66, y + h * 0.62, w * 0.09, h * 0.18, SC.ele);
    disc(x + w * 0.56, y + h * 0.56, 7, SC.ele);
    thickLine(x + w * 0.52, y + h * 0.60, x + w * 0.50, y + h * 0.80, 3, SC.ele2);
    fillRect(x + w * 0.60, y + h * 0.74, 4, h * 0.18, SC.ele2);
    fillRect(x + w * 0.71, y + h * 0.74, 4, h * 0.18, SC.ele2);
  } else if (kind === 'un') {
    fillRect(x, y, w, h, [205, 222, 238]);
    fillRect(x, y + h - 8, w, 8, SC.water);
    for (let i = 0; i < 4; i++) fillRect(x + w * (0.55 + i * 0.10), y + h * (0.30 + (i % 2) * 0.14), w * 0.07, h * 0.52, SC.grey);
    disc(x + w * 0.28, y + h * 0.42, 15, BLUE); // UN emblem
    ellipse(x + w * 0.28, y + h * 0.40, 8, 6, [255, 255, 255]);
    thickLine(x + w * 0.22, y + h * 0.52, x + w * 0.28, y + h * 0.56, 1.5, [255, 255, 255]);
    thickLine(x + w * 0.34, y + h * 0.52, x + w * 0.28, y + h * 0.56, 1.5, [255, 255, 255]);
    fillRect(x + w * 0.06, y + h * 0.62, w * 0.16, h * 0.26, [250, 248, 240]); // document
    for (let i = 0; i < 3; i++) fillRect(x + w * 0.085, y + h * (0.67 + i * 0.07), w * 0.11, 1.5, INK);
  } else if (kind === 'shadow') {
    fillRect(x, y, w, h, [185, 210, 228]);
    thickLine(x, y + h * 0.70, x + w, y + h * 0.66, 1.5, [255, 255, 255]);
    thickLine(x, y + h * 0.84, x + w, y + h * 0.80, 1.5, [255, 255, 255]);
    // frigate (left)
    poly([x + w * 0.04, y + h * 0.62, x + w * 0.30, y + h * 0.62, x + w * 0.27, y + h * 0.78, x + w * 0.07, y + h * 0.78], [120, 125, 130]);
    fillRect(x + w * 0.12, y + h * 0.44, w * 0.08, h * 0.18, [120, 125, 130]);
    thickLine(x + w * 0.16, y + h * 0.44, x + w * 0.16, y + h * 0.28, 2, DARK);
    fillRect(x + w * 0.17, y + h * 0.28, 12, 8, BLUE);
    disc(x + w * 0.21, y + h * 0.32, 1.5, SC.gold); disc(x + w * 0.24, y + h * 0.32, 1.5, SC.gold);
    // tanker (right)
    poly([x + w * 0.40, y + h * 0.58, x + w * 0.94, y + h * 0.58, x + w * 0.90, y + h * 0.76, x + w * 0.44, y + h * 0.76], [60, 62, 68]);
    fillRect(x + w * 0.46, y + h * 0.40, w * 0.10, h * 0.18, [200, 60, 50]);
    fillRect(x + w * 0.58, y + h * 0.40, w * 0.10, h * 0.18, [50, 100, 160]);
    fillRect(x + w * 0.70, y + h * 0.40, w * 0.10, h * 0.18, [60, 140, 80]);
  } else if (kind === 'ecoduct') {
    fillRect(x, y, w, h, [215, 232, 205]);
    ellipse(x + w * 0.20, y + h * 0.30, w * 0.22, h * 0.28, SC.green2);
    ellipse(x + w * 0.80, y + h * 0.26, w * 0.24, h * 0.30, SC.green2);
    fillRect(x, y + h - 12, w, 12, [90, 90, 92]); // freeway
    for (let i = 0; i < 8; i++) fillRect(x + i * 32, y + h - 7, 16, 2, [255, 255, 255]);
    // bridge arch
    poly([x + w * 0.05, y + h * 0.72, x + w * 0.05, y + h * 0.52, x + w * 0.30, y + h * 0.34, x + w * 0.70, y + h * 0.34, x + w * 0.95, y + h * 0.52, x + w * 0.95, y + h * 0.72, x + w * 0.88, y + h * 0.72, x + w * 0.88, y + h * 0.56, x + w * 0.68, y + h * 0.44, x + w * 0.32, y + h * 0.44, x + w * 0.12, y + h * 0.56, x + w * 0.12, y + h * 0.72], SC.green);
    // mountain lion on the bridge
    ellipse(x + w * 0.50, y + h * 0.30, w * 0.07, 5, SC.tawny);
    disc(x + w * 0.585, y + h * 0.27, 4, SC.tawny);
    thickLine(x + w * 0.42, y + h * 0.30, x + w * 0.36, y + h * 0.22, 2, SC.tawny);
    fillRect(x + w * 0.455, y + h * 0.32, 3, 6, SC.tawny);
    fillRect(x + w * 0.53, y + h * 0.32, 3, 6, SC.tawny);
  } else if (kind === 'germany') {
    fillRect(x, y, w, h, SC.navy);
    const stars = [[0.08, 0.15], [0.16, 0.35], [0.24, 0.10], [0.33, 0.30], [0.42, 0.12], [0.52, 0.28], [0.60, 0.10], [0.70, 0.32], [0.80, 0.12], [0.90, 0.30], [0.95, 0.08], [0.05, 0.55]];
    for (const s of stars) disc(x + s[0] * w, y + s[1] * h, 1.2, [255, 255, 255]);
    ellipse(x + w * 0.50, y + h * 1.25, w * 0.55, h * 0.70, SC.water); // Earth arc
    ellipse(x + w * 0.35, y + h * 0.98, w * 0.12, h * 0.18, SC.green2);
    ellipse(x + w * 0.68, y + h * 1.02, w * 0.14, h * 0.16, SC.green2);
    // satellite
    fillRect(x + w * 0.62, y + h * 0.18, w * 0.10, h * 0.16, SC.silver);
    fillRect(x + w * 0.50, y + h * 0.20, w * 0.11, h * 0.12, SC.gold);
    fillRect(x + w * 0.73, y + h * 0.20, w * 0.11, h * 0.12, SC.gold);
    // German flag
    fillRect(x + w * 0.06, y + h * 0.62, w * 0.12, h * 0.07, [0, 0, 0]);
    fillRect(x + w * 0.06, y + h * 0.69, w * 0.12, h * 0.07, [200, 0, 0]);
    fillRect(x + w * 0.06, y + h * 0.76, w * 0.12, h * 0.07, [255, 206, 0]);
  } else if (kind === 'nvidia') {
    fillRect(x, y, w, h, [225, 228, 232]);
    thickLine(x + w * 0.05, y + h * 0.20, x + w * 0.30, y + h * 0.20, 1, [180, 185, 190]);
    thickLine(x + w * 0.05, y + h * 0.20, x + w * 0.05, y + h * 0.50, 1, [180, 185, 190]);
    ellipse(x + w * 0.20, y + h * 0.55, w * 0.12, h * 0.30, [240, 240, 236]); // dome
    fillRect(x + w * 0.08, y + h * 0.55, w * 0.24, h * 0.22, [240, 240, 236]);
    for (let i = 0; i < 3; i++) fillRect(x + w * (0.11 + i * 0.08), y + h * 0.57, 3, h * 0.18, [200, 200, 196]);
    // chip
    fillRect(x + w * 0.52, y + h * 0.22, w * 0.26, h * 0.56, [30, 32, 36]);
    fillRect(x + w * 0.58, y + h * 0.34, w * 0.14, h * 0.32, [70, 75, 82]);
    for (let i = 0; i < 4; i++) {
      fillRect(x + w * (0.55 + i * 0.06), y + h * 0.14, 3, h * 0.08, SC.gold);
      fillRect(x + w * (0.55 + i * 0.06), y + h * 0.78, 3, h * 0.08, SC.gold);
    }
    for (let i = 0; i < 3; i++) {
      fillRect(x + w * 0.47, y + h * (0.30 + i * 0.16), w * 0.05, 3, SC.gold);
      fillRect(x + w * 0.78, y + h * (0.30 + i * 0.16), w * 0.05, 3, SC.gold);
    }
  } else if (kind === 'settlers') {
    fillRect(x, y, w, h, [238, 226, 198]);
    ellipse(x + w * 0.25, y + h * 0.55, w * 0.30, h * 0.40, [205, 185, 150]);
    ellipse(x + w * 0.80, y + h * 0.50, w * 0.32, h * 0.42, [205, 185, 150]);
    // olive trees
    thickLine(x + w * 0.10, y + h * 0.60, x + w * 0.10, y + h * 0.35, 2, [120, 90, 60]);
    disc(x + w * 0.10, y + h * 0.32, 7, SC.green);
    thickLine(x + w * 0.18, y + h * 0.62, x + w * 0.18, y + h * 0.42, 2, [120, 90, 60]);
    disc(x + w * 0.18, y + h * 0.39, 5, SC.green);
    // bulldozer
    fillRect(x + w * 0.36, y + h * 0.48, w * 0.24, h * 0.22, SC.yellow);
    fillRect(x + w * 0.40, y + h * 0.30, w * 0.12, h * 0.18, [250, 230, 120]);
    fillRect(x + w * 0.42, y + h * 0.33, w * 0.08, h * 0.12, [150, 200, 220]);
    poly([x + w * 0.60, y + h * 0.44, x + w * 0.68, y + h * 0.44, x + w * 0.66, y + h * 0.74, x + w * 0.60, y + h * 0.74], [220, 180, 30]);
    fillRect(x + w * 0.38, y + h * 0.70, w * 0.20, h * 0.12, DARK);
    disc(x + w * 0.42, y + h * 0.76, 3, [100, 100, 100]); disc(x + w * 0.54, y + h * 0.76, 3, [100, 100, 100]);
    // huts
    fillRect(x + w * 0.76, y + h * 0.55, w * 0.10, h * 0.20, [180, 160, 130]);
    poly([x + w * 0.74, y + h * 0.56, x + w * 0.81, y + h * 0.44, x + w * 0.88, y + h * 0.56], [150, 90, 60]);
    fillRect(x + w * 0.88, y + h * 0.60, w * 0.08, h * 0.15, [180, 160, 130]);
  } else if (kind === 'plant') {
    fillRect(x, y, w, h, [220, 224, 228]);
    fillRect(x + w * 0.06, y + h * 0.30, w * 0.08, h * 0.50, SC.grey); // chimney 1
    fillRect(x + w * 0.16, y + h * 0.40, w * 0.08, h * 0.40, SC.grey); // chimney 2
    disc(x + w * 0.10, y + h * 0.28, 4, SC.smoke); disc(x + w * 0.20, y + h * 0.38, 4, SC.smoke);
    ellipse(x + w * 0.32, y + h * 0.62, w * 0.07, h * 0.18, [150, 155, 160]); // tank
    fillRect(x + w * 0.25, y + h * 0.62, w * 0.14, h * 0.18, [150, 155, 160]);
    // explosion starburst
    const cx = x + w * 0.60, cy = y + h * 0.55, R = h * 0.42, r = h * 0.20;
    const pts = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const rr = i % 2 === 0 ? R : r;
      pts.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    poly(pts, SC.flame2);
    poly([cx - 8, cy - 6, cx + 8, cy - 6, cx + 4, cy + 8, cx - 4, cy + 8], SC.flame);
    // jet
    poly([x + w * 0.82, y + h * 0.14, x + w * 0.94, y + h * 0.22, x + w * 0.84, y + h * 0.26], DARK);
    thickLine(x + w * 0.78, y + h * 0.20, x + w * 0.66, y + h * 0.26, 1.5, [255, 255, 255]);
  }
}

// ---- world map -----------------------------------------------------------
// Rough equirectangular continents (lon, lat). Stylised, not survey-grade.
const CONTINENTS = [
  [[-168, 66], [-140, 70], [-120, 72], [-95, 80], [-80, 73], [-75, 62], [-65, 60], [-55, 52], [-60, 45], [-70, 42], [-75, 35], [-80, 32], [-85, 30], [-90, 21], [-95, 18], [-100, 16], [-105, 20], [-110, 23], [-115, 30], [-125, 40], [-125, 48], [-135, 58], [-155, 60], [-168, 66]],
  [[-55, 60], [-45, 60], [-40, 65], [-30, 68], [-20, 70], [-25, 76], [-40, 80], [-55, 76], [-60, 70], [-55, 60]],
  [[-80, 10], [-75, 5], [-70, 0], [-60, -5], [-50, 0], [-40, -5], [-35, -10], [-40, -20], [-50, -30], [-60, -35], [-65, -45], [-70, -55], [-75, -50], [-75, -40], [-80, -30], [-80, -20], [-80, -10], [-80, 10]],
  [[-10, 35], [0, 36], [10, 37], [20, 32], [30, 31], [35, 28], [40, 20], [45, 12], [50, 10], [45, 0], [40, -10], [35, -20], [30, -30], [20, -35], [15, -30], [12, -18], [10, -5], [5, 5], [0, 5], [-10, 10], [-15, 15], [-10, 35]],
  [[-10, 36], [-5, 36], [0, 38], [5, 40], [10, 44], [15, 45], [20, 40], [25, 40], [30, 36], [35, 36], [30, 42], [28, 45], [25, 45], [20, 45], [15, 44], [10, 45], [5, 43], [0, 43], [-5, 43], [-10, 43], [-10, 36]],
  [[-5, 50], [-2, 52], [0, 53], [-3, 55], [-5, 55], [-5, 50]],
  [[35, 36], [40, 35], [45, 38], [50, 40], [55, 45], [60, 50], [65, 55], [70, 60], [75, 65], [80, 70], [90, 72], [100, 75], [110, 76], [120, 72], [130, 70], [140, 72], [150, 70], [160, 65], [170, 60], [160, 55], [150, 50], [140, 45], [135, 40], [130, 35], [125, 30], [120, 25], [115, 20], [110, 10], [105, 5], [100, 8], [95, 15], [90, 20], [85, 20], [80, 15], [75, 10], [70, 20], [65, 25], [60, 25], [55, 25], [50, 28], [45, 28], [40, 30], [35, 36]],
  [[113, -22], [114, -30], [115, -35], [120, -35], [125, -32], [130, -32], [135, -35], [140, -38], [145, -38], [150, -35], [153, -30], [150, -25], [145, -20], [140, -15], [135, -12], [130, -12], [125, -15], [120, -18], [113, -22]],
];
const PINS = [
  { lon: 116.4, lat: 39.9, label: 'BEIJING', dy: -10 },
  { lon: 30.5, lat: 50.4, label: 'KYIV', dy: 9 },
  { lon: -77.0, lat: 38.9, label: 'WASHINGTON', dy: -10 },
  { lon: 77.2, lat: 28.6, label: 'NEW DELHI', dy: 9 },
  { lon: -118.2, lat: 34.0, label: 'LOS ANGELES', dy: 9 },
  { lon: 23.0, lat: -22.0, label: 'BOTSWANA', dy: 9 },
  { lon: 35.5, lat: 33.9, label: 'BEIRUT', dy: 9 },
  { lon: 60, lat: 15, label: '', dy: -10 },
  { lon: 13.4, lat: 52.5, label: 'BERLIN', dy: -10, side: 'left' },
  { lon: 30.3, lat: 59.9, label: 'ST PETERSBURG', dy: -10 },
  { lon: 35.2, lat: 31.9, label: '', dy: 9 },
  { lon: -17.4, lat: 14.7, label: 'DAKAR', dy: 9 },
];
function drawMap(x, y, w, h) {
  fillRect(x, y, w, h, SEA);
  const lon0 = -170, lon1 = 190, lat0 = -58, lat1 = 84;
  const px = (lon) => x + (lon - lon0) / (lon1 - lon0) * w;
  const py = (lat) => y + (lat1 - lat) / (lat1 - lat0) * h;
  for (const cont of CONTINENTS) {
    const pts = [];
    for (const p of cont) pts.push(px(p[0]), py(p[1]));
    poly(pts, LAND);
  }
  for (const p of PINS) {
    const cx = px(p.lon), cy = py(p.lat);
    disc(cx, cy, 4.5, RED);
    ring(cx, cy, 4.5, 1.5, [255, 255, 255]);
    if (p.label) {
      if (p.side === 'left') {
        const lx = cx - 8, ly = cy;
        drawText(lx + 1, ly, p.label, 8, PAPER, { bold: true, align: 'right' });
        drawText(lx - 1, ly, p.label, 8, PAPER, { bold: true, align: 'right' });
        drawText(lx, ly + 1, p.label, 8, PAPER, { bold: true, align: 'right' });
        drawText(lx, ly - 1, p.label, 8, PAPER, { bold: true, align: 'right' });
        drawText(lx, ly, p.label, 8, INK, { bold: true, align: 'right' });
      } else {
        const ly = cy + p.dy + (p.dy < 0 ? 0 : 8);
        drawText(cx + 1, ly, p.label, 8, PAPER, { bold: true, align: 'center' });
        drawText(cx - 1, ly, p.label, 8, PAPER, { bold: true, align: 'center' });
        drawText(cx, ly + 1, p.label, 8, PAPER, { bold: true, align: 'center' });
        drawText(cx, ly - 1, p.label, 8, PAPER, { bold: true, align: 'center' });
        drawText(cx, ly, p.label, 8, INK, { bold: true, align: 'center' });
      }
    }
  }
}

// ---- content: verified 2-3 December 2026 news cycle ----------------------
const PANELS = [
  { scene: 'kyiv', head: 'KYIV STRIKES DAMAGE GERMAN EMBASSY', deck: 'At least 10 killed in Kyiv; strikes resume Thursday' },
  { scene: 'trump', head: 'TRUMP DEMANDS $1.5 TRILLION FOR DEFENCE', deck: 'Urges Congress to approve it, citing China' },
  { scene: 'india', head: '850-SEAT REDRAW MOVES TO RAJYA SABHA', deck: 'Lok Sabha passes bill 363-166; 33% seats for women' },
  { scene: 'la', head: 'LA FLOODS EASE AFTER DAYS OF DELUGE', deck: 'Emergency in force; one person missing' },
  { scene: 'elephants', head: '41 ELEPHANTS DEAD IN BOTSWANA RESERVE', deck: 'Thirst suspected after pumps failed, officials say' },
  { scene: 'un', head: 'UN: ISRAEL LIKELY COMMITTED WAR CRIMES', deck: 'Report on Lebanon attacks; Israel rejects it' },
  { scene: 'shadow', head: 'EU BOARDS SHADOW-FLEET TANKER, LETS IT GO', deck: 'First flag check in the Arabian Sea; vessel released' },
  { scene: 'ecoduct', head: "WORLD'S LARGEST WILDLIFE BRIDGE OPENS", deck: 'Ecoduct over LA freeway links mountain-lion habitat' },
  { scene: 'germany', head: 'GERMANY PLANS $7 BILLION SPACE DEFENCE', deck: 'Berlin to boost space defences, media report' },
  { scene: 'nvidia', head: 'NVIDIA CHIEF GRILLED ON CAPITOL HILL', deck: 'Lawmakers ask how its AI chips ended up in China' },
  { scene: 'settlers', head: 'ISRAEL RAZES SIX SETTLER OUTPOSTS', deck: 'Rare West Bank crackdown after settler attacks' },
  { scene: 'plant', head: 'UKRAINE HITS MISSILE PLANT IN RUSSIA', deck: 'Iskander propellant plant hit; MiG-31 jet destroyed' },
];
const MARKETS = ['BRENT ABOVE $96', 'SENSEX -852 TO 83,630', 'NIFTY 25,670', 'TATA RS 11,500 CR', 'AIR INDIA LOSS RS 22,238 CR'];
const INBRIEF = [
  'SCHUMER KEEPS SENATE LEADERSHIP, BEATS VAN HOLLEN',
  'TRIBUTES CONTINUE FOR BUFFETT, 96, WHO DIED TUESDAY',
  'TRIBUTES CONTINUE FOR MICHAEL CAINE, 93',
  'SENEGAL ASKS TIKTOK TO REMOVE MIGRANT-BOAT VIDEOS',
  'CONGO HALTS COBALT EXPORTS TO SHORE UP PRICES',
  'TUSK SAYS PREDECESSORS WIRETAPPED HIM',
  'CANADA PROBES SUSPECTED AI-ENABLED CYBERATTACK',
  'TRUMP CLEARS SYRIA TO RECEIVE U.S. MILITARY AID',
  'UAE PULLS OUT OF SUDAN PEACE GROUP',
  'LEBANON EXTRADITES EX-ASSAD ADVISER TO FRANCE',
  "EPSTEIN FILES BILL HEADS TO TRUMP'S DESK",
  'U.S. JUDGE APPROVES $35M EPSTEIN ESTATE SETTLEMENT',
  'NOBEL PEACE PRIZE BODY CHIEF WILL NOT GET NEW TERM',
  'HEZBOLLAH SUPPORTERS PROTEST IN BEIRUT AGAIN',
  'INDIA-NEW ZEALAND TEST ENDS IN DRAW; SERIES 0-0',
  'GUKESH HALTS LOSING STREAK IN WORLD CHESS',
  "'SLOPAGANDA' IS OXFORD'S WORD OF THE YEAR 2026",
  "GAIA TELESCOPE'S FINAL DATA RELEASE UNVEILED",
];
const ALSOTODAY = [
  'U.S. Supreme Court weighs assault-weapon bans',
  'UK Parliament bans smart glasses',
  'SpaceX targets Dec 4 for 15th booster flight',
  'Scientists find traces of an ancient mountain range',
];
const TIMELINE = [
  { part: 'OVERNIGHT', text: 'Kim heads to Tianjin after summit with Xi' },
  { part: 'MORNING', text: 'Rajya Sabha adjourned; Modi urges a vote' },
  { part: 'AFTERNOON', text: 'Trump urges Congress to approve $1.5tn budget' },
  { part: 'EVENING', text: 'Kyiv toll rises after strikes on the capital' },
  { part: 'NIGHT', text: 'Air defences firing as Russia resumes attacks' },
];

// ---- composition ---------------------------------------------------------
function compose() {
  fillRect(0, 0, W, H, PAPER);
  // Masthead
  fillRect(14, 8, 996, 2, INK);
  drawText(512, 54, 'THE WORLD TODAY', 40, INK, { bold: true, align: 'center', ls: 1 });
  drawText(512, 80, 'THURSDAY 3 DECEMBER 2026', 19, RED, { bold: true, align: 'center', ls: 1 });
  fillRect(14, 88, 996, 1, INK);
  fillRect(14, 91, 996, 1, INK);
  drawText(14, 102, 'ONE DAY · ONE WORLD · ONE IMAGE', 9, MUTED, { bold: true });
  drawText(1010, 102, 'INTERNATIONAL DAY OF PERSONS WITH DISABILITIES', 9, MUTED, { bold: true, align: 'right' });
  // Hero
  sceneHero(14, 106, 622, 240);
  fillRect(14, 106, 622, 2, INK);
  fillRect(14, 344, 622, 2, INK);
  const tx = 652;
  drawText(tx, 132, 'BEIJING · DAY THREE', 11, RED, { bold: true });
  drawText(tx, 164, 'KIM IN BEIJING', 27, INK, { bold: true });
  fillRect(tx, 174, 110, 3, RED);
  drawText(tx, 198, 'FIRST STATE VISIT IN 15 YEARS', 13.5, INK, { bold: true });
  drawPara(tx, 222, 'Day three: Kim heads to Tianjin after summit with Xi — leaders pledge closer ties.', 11, 358, 14, INK);
  drawPara(tx, 268, 'Kim arrived Tuesday by armored train; 21-gun salute, talks and a state banquet followed.', 11, 358, 14, INK);
  drawPara(tx, 314, "KCNA reports the leaders reached 'new important understandings'.", 11, 358, 14, MUTED);
  // Market strip
  fillRect(14, 352, 996, 26, [233, 223, 198]);
  fillRect(14, 352, 996, 1, LINE);
  fillRect(14, 377, 996, 1, LINE);
  let mSize = 10;
  const mJoin = MARKETS.join('  ·  ');
  while (mSize > 7 && textWidth('MARKETS  ' + mJoin, mSize) > 980) mSize -= 0.5;
  drawText(22, 370, 'MARKETS', mSize, RED, { bold: true });
  drawText(22 + textWidth('MARKETS  ', mSize), 370, mJoin, mSize, INK);
  // Panels: 4 columns x 3 rows
  const pw = 242, ph = 97, gx = 14, gy = 384, gap = 8;
  for (let i = 0; i < 12; i++) {
    const col = i % 4, row = Math.floor(i / 4);
    const px = gx + col * (pw + gap), py = gy + row * (ph + gap);
    const p = PANELS[i];
    fillRect(px, py, pw, ph, CARD);
    fillRect(px, py, pw, 1, LINE); fillRect(px, py + ph - 1, pw, 1, LINE);
    fillRect(px, py, 1, ph, LINE); fillRect(px + pw - 1, py, 1, ph, LINE);
    setClip(px + 1, py + 1, pw - 2, 42);
    scenePanel(p.scene, px + 1, py + 1, pw - 2, 42);
    clearClip();
    drawPara(px + 7, py + 56, p.head, 11, pw - 14, 12.5, INK, { bold: true });
    const headLines = wrap(p.head, 11, pw - 14, 0).length;
    drawPara(px + 7, py + 56 + headLines * 12.5 + 1, p.deck, 8.5, pw - 14, 10, MUTED, { maxLines: 2 });
  }
  // Map + Also today
  drawText(14, 712, 'AROUND THE WORLD — 12 REGIONS', 11, INK, { bold: true });
  drawMap(14, 718, 626, 102);
  fillRect(14, 718, 626, 1, LINE); fillRect(14, 819, 626, 1, LINE);
  fillRect(14, 718, 1, 102, LINE); fillRect(639, 718, 1, 102, LINE);
  drawText(652, 712, 'ALSO TODAY', 11, RED, { bold: true });
  fillRect(652, 716, 358, 2, RED);
  let ay = 734;
  for (const item of ALSOTODAY) {
    fillRect(652, ay - 7, 6, 6, RED);
    const n = drawPara(664, ay, item, 9.5, 346, 11.5, INK);
    ay += n * 11.5 + 5;
  }
  // In Brief
  drawText(14, 840, 'IN BRIEF — MORE OF THURSDAY 3 DECEMBER', 12, INK, { bold: true });
  fillRect(14, 846, 996, 2, RED);
  const colW = 490;
  for (let i = 0; i < INBRIEF.length; i++) {
    const col = i < 9 ? 0 : 1;
    const row = i % 9;
    const bx = 14 + col * (colW + 16), by = 860 + row * 10.5;
    fillRect(bx, by - 7, 6, 6, RED);
    drawText(bx + 11, by, INBRIEF[i], 9, INK);
  }
  // Timeline
  drawText(14, 962, 'THE DAY', 11, RED, { bold: true });
  fillRect(14, 966, 996, 1, LINE);
  const tw = (996 - 4 * 12) / 5;
  for (let i = 0; i < TIMELINE.length; i++) {
    const tx2 = 14 + i * (tw + 12);
    drawText(tx2, 976, TIMELINE[i].part, 9, RED, { bold: true });
    drawPara(tx2, 988, TIMELINE[i].text, 9, tw, 10.5, INK);
  }
  // Footer
  fillRect(14, 1002, 996, 1, INK);
  drawText(512, 1017, 'THE WORLD TODAY · THURSDAY 3 DECEMBER 2026 · 45 STORIES · 12 REGIONS · 13 SCENES · STORIES FROM THE 2-3 DECEMBER NEWS CYCLE', 9, MUTED, { align: 'center', bold: true });
}

function main() {
  compose();
  const png = encodePNG();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || 'out';
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'entry.png'), png);
}

main();
