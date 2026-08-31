#!/usr/bin/env node
/**
 * Generate the application icon.
 *
 * Rendered pixel by pixel and encoded as PNG here rather than pulling in an
 * image library or committing a binary blob nobody can diff. The icon is
 * simple by design — a ranked queue with the top item highlighted, which is
 * what the app actually does — and simple shapes are cheap to draw exactly.
 *
 *   node scripts/make-icon.mjs
 *
 * Produces build/icon.png and, on macOS, build/icon.icns.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const SIZE = 1024;
const root = resolve(import.meta.dirname, '..');
const buildDir = resolve(root, 'build');

/** sRGB colours, matching the app's dark palette. */
const BG_TOP = [31, 41, 55];
const BG_BOTTOM = [11, 18, 32];
const ACCENT_A = [56, 189, 248];
const ACCENT_B = [37, 99, 235];
const BAR_MID = [71, 85, 105];
const BAR_LOW = [51, 65, 85];

function main() {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);

  const lerp = (a, b, t) => a + (b - a) * t;
  const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

  /** Signed distance to a rounded rectangle; negative inside. */
  function roundedRectDistance(px, py, x, y, w, h, r) {
    const cx = Math.abs(px - (x + w / 2)) - (w / 2 - r);
    const cy = Math.abs(py - (y + h / 2)) - (h / 2 - r);
    const dx = Math.max(cx, 0);
    const dy = Math.max(cy, 0);
    return Math.min(Math.max(cx, cy), 0) + Math.sqrt(dx * dx + dy * dy) - r;
  }

  function circleDistance(px, py, cx, cy, r) {
    return Math.hypot(px - cx, py - cy) - r;
  }

  /** Coverage from a signed distance, giving a 1px antialiased edge. */
  const coverage = (d) => Math.min(1, Math.max(0, 0.5 - d));

  function blend(index, colour, alpha) {
    if (alpha <= 0) return;
    for (let c = 0; c < 3; c++) {
      const existing = pixels[index + c];
      pixels[index + c] = Math.round(lerp(existing, colour[c], alpha));
    }
  }

  const shapes = [
    // Top bar plus its dot: the highlighted match at the head of the queue.
    { kind: 'rect', x: 232, y: 336, w: 440, h: 64, r: 32, gradient: true },
    { kind: 'circle', cx: 748, cy: 368, r: 44, gradient: true },
    { kind: 'rect', x: 232, y: 480, w: 330, h: 64, r: 32, colour: BAR_MID },
    { kind: 'rect', x: 232, y: 624, w: 236, h: 64, r: 32, colour: BAR_LOW },
  ];

  for (let y = 0; y < SIZE; y++) {
    const background = mix(BG_TOP, BG_BOTTOM, y / (SIZE - 1));
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const px = x + 0.5;
      const py = y + 0.5;

      // The macOS mask is applied by the system, but a rounded body keeps the
      // PNG usable on its own (Linux, docs, the README).
      const outer = roundedRectDistance(px, py, 0, 0, SIZE, SIZE, 228);
      const alpha = coverage(outer);
      if (alpha <= 0) {
        pixels[i + 3] = 0;
        continue;
      }

      pixels[i] = Math.round(background[0]);
      pixels[i + 1] = Math.round(background[1]);
      pixels[i + 2] = Math.round(background[2]);
      pixels[i + 3] = Math.round(alpha * 255);

      for (const shape of shapes) {
        const d =
          shape.kind === 'rect'
            ? roundedRectDistance(px, py, shape.x, shape.y, shape.w, shape.h, shape.r)
            : circleDistance(px, py, shape.cx, shape.cy, shape.r);
        const a = coverage(d);
        if (a <= 0) continue;
        const colour = shape.gradient
          ? mix(ACCENT_A, ACCENT_B, Math.min(1, Math.max(0, (px + py - 400) / 900)))
          : shape.colour;
        blend(i, colour, a);
      }
    }
  }

  writeFileSync(resolve(buildDir, 'icon.png'), encodePng(pixels, SIZE, SIZE));
  console.warn(`wrote build/icon.png (${SIZE}x${SIZE})`);

  // macOS needs an .icns, which iconutil builds from a folder of scaled PNGs.
  if (process.platform === 'darwin') {
    const iconset = resolve(buildDir, 'icon.iconset');
    rmSync(iconset, { recursive: true, force: true });
    mkdirSync(iconset, { recursive: true });

    const variants = [
      [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'],
      [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
      [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'],
      [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
      [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
    ];

    for (const [size, name] of variants) {
      execFileSync('sips', [
        '-z', String(size), String(size),
        resolve(buildDir, 'icon.png'),
        '--out', resolve(iconset, name),
      ], { stdio: 'ignore' });
    }

    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', resolve(buildDir, 'icon.icns')]);
    rmSync(iconset, { recursive: true, force: true });
    console.warn('wrote build/icon.icns');
  }
}

// --- PNG encoding ----------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();


function encodePng(rgba, width, height) {
  // Each scanline is prefixed with a filter byte; 0 means "no filter", which
  // costs a little size and removes an entire class of encoding bug.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

main();
