import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

/**
 * A60 (EX-6, D7): draws the ribbon mark (`src/renderer/src/mark.svg`) as the
 * app's icons, in plain pixels with no browser: the Mac app's
 * `build/icon.icns` (through `build/icon.iconset/` and `iconutil`) and the
 * phone's home-screen icons in `src/web/public/icons/` (PH-24). It reads the
 * mark's shapes from the SVG file itself (a rounded rect and a polygon), so
 * the title bar and the icons are one drawing. The page and ribbon sit on a
 * tile of the Family saga light accent (jade), the colour the phone's icon
 * wore before. Run by hand with `node scripts/app-icon.ts`; the outputs are
 * committed, so a build needs neither this script nor `iconutil`.
 */
const ROOT = join(import.meta.dirname, '..');
const MARK = join(ROOT, 'src/renderer/src/mark.svg');
const ICONSET = join(ROOT, 'build/icon.iconset');
const ICNS = join(ROOT, 'build/icon.icns');
const WEB = join(ROOT, 'src/web/public/icons');
/** The tile behind the mark: Family saga light `accent`. */
const TILE: Rgb = [0x1b, 0x6b, 0x5a];

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface Rect {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  fill: Rgb | null;
  stroke: Rgb | null;
  strokeWidth: number;
}
interface Polygon {
  kind: 'polygon';
  points: [number, number][];
  fill: Rgb;
}
type Shape = Rect | Polygon;

const hex = (v: string | undefined): Rgb | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(v ?? '');
  if (!m) return null;
  const n = parseInt(m[1] ?? '', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function attrs(tag: string): Record<string, string> {
  return Object.fromEntries(
    [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1] ?? '', m[2] ?? '']),
  );
}

/** The mark's view box size and shapes, read from the SVG. */
export function readMark(svg: string): { size: number; shapes: Shape[] } {
  const box = /viewBox="0 0 (\d+(?:\.\d+)?) \1"/.exec(svg);
  if (!box) throw new Error('mark.svg needs a square viewBox from 0 0.');
  const body = svg.replace(/<!--[\s\S]*?-->/g, '');
  const shapes: Shape[] = [];
  for (const m of body.matchAll(/<(rect|polygon)\b([^>]*)\/?>/g)) {
    const a = attrs(m[2] ?? '');
    if (m[1] === 'rect') {
      shapes.push({
        kind: 'rect',
        x: Number(a.x ?? 0),
        y: Number(a.y ?? 0),
        w: Number(a.width),
        h: Number(a.height),
        r: Number(a.rx ?? 0),
        fill: hex(a.fill),
        stroke: hex(a.stroke),
        strokeWidth: Number(a['stroke-width'] ?? 1),
      });
    } else {
      const nums = (a.points ?? '')
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number);
      const points: [number, number][] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) points.push([nums[i] ?? 0, nums[i + 1] ?? 0]);
      const fill = hex(a.fill);
      if (!fill) throw new Error('A polygon in mark.svg needs a hex fill.');
      shapes.push({ kind: 'polygon', points, fill });
    }
  }
  return { size: Number(box[1]), shapes };
}

/** Signed distance from (px, py) to a rounded rectangle; negative inside. */
function roundedBox(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): number {
  const qx = Math.abs(px - (x + w / 2)) - w / 2 + r;
  const qy = Math.abs(py - (y + h / 2)) - h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function inPolygon(px: number, py: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i] ?? [0, 0];
    const [xj, yj] = pts[j] ?? [0, 0];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The mark's colour at (x, y) in its view box, or null where it is clear. */
function markAt(shapes: Shape[], x: number, y: number): Rgb | null {
  let out: Rgb | null = null;
  for (const s of shapes) {
    if (s.kind === 'rect') {
      const d = roundedBox(x, y, s.x, s.y, s.w, s.h, s.r);
      if (s.fill && d <= 0) out = s.fill;
      if (s.stroke && Math.abs(d) <= s.strokeWidth / 2) out = s.stroke;
    } else if (inPolygon(x, y, s.points)) {
      out = s.fill;
    }
  }
  return out;
}

interface Layout {
  /** The tile in the unit square: inset from each edge and its corner radius, or a full bleed. */
  tile: { inset: number; radius: number } | 'full';
  /** Where the mark's view box sits in the unit square: its left and top, and its size. */
  mark: { at: number; size: number };
}

/** The Mac's icon grid: a rounded tile 824 of 1024 wide, with clear space around it. */
const MAC: Layout = {
  tile: { inset: 100 / 1024, radius: 185 / 1024 },
  mark: { at: 0.19, size: 0.62 },
};
/** The phone masks the icon itself, so the tile fills the square. */
const PHONE: Layout = { tile: 'full', mark: { at: 0.14, size: 0.72 } };

function colourAt(mark: { size: number; shapes: Shape[] }, layout: Layout, u: number, v: number) {
  const onTile =
    layout.tile === 'full' ||
    roundedBox(
      u,
      v,
      layout.tile.inset,
      layout.tile.inset,
      1 - 2 * layout.tile.inset,
      1 - 2 * layout.tile.inset,
      layout.tile.radius,
    ) <= 0;
  if (!onTile) return null;
  const mx = ((u - layout.mark.at) / layout.mark.size) * mark.size;
  const my = ((v - layout.mark.at) / layout.mark.size) * mark.size;
  return markAt(mark.shapes, mx, my) ?? TILE;
}

/** One PNG, RGBA when the layout leaves clear corners, else RGB. */
function png(mark: { size: number; shapes: Shape[] }, layout: Layout, size: number): Buffer {
  const alpha = layout.tile !== 'full';
  const channels = alpha ? 4 : 3;
  const ss = 4;
  const row = size * channels + 1;
  const raw = Buffer.alloc(size * row);
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < size; x++) {
      const sum: Rgba = [0, 0, 0, 0];
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          const c = colourAt(
            mark,
            layout,
            (x + (i + 0.5) / ss) / size,
            (y + (j + 0.5) / ss) / size,
          );
          if (!c) continue;
          sum[0] += c[0];
          sum[1] += c[1];
          sum[2] += c[2];
          sum[3] += 1;
        }
      }
      const at = y * row + 1 + x * channels;
      const n = sum[3] || 1;
      raw[at] = Math.round(sum[0] / n);
      raw[at + 1] = Math.round(sum[1] / n);
      raw[at + 2] = Math.round(sum[2] / n);
      if (alpha) raw[at + 3] = Math.round((sum[3] / (ss * ss)) * 255);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = alpha ? 6 : 2; // RGBA or RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function main(): void {
  const mark = readMark(readFileSync(MARK, 'utf8'));
  // The Mac: every size iconutil wants, each at 1x and 2x.
  rmSync(ICONSET, { recursive: true, force: true });
  mkdirSync(ICONSET, { recursive: true });
  const drawn = new Map<number, Buffer>();
  const at = (size: number) => {
    const done = drawn.get(size) ?? png(mark, MAC, size);
    drawn.set(size, done);
    return done;
  };
  for (const size of [16, 32, 128, 256, 512]) {
    writeFileSync(join(ICONSET, `icon_${size}x${size}.png`), at(size));
    writeFileSync(join(ICONSET, `icon_${size}x${size}@2x.png`), at(size * 2));
  }
  console.log(`icon.iconset ${[...drawn.keys()].sort((a, b) => a - b).join(', ')}`);
  execFileSync('iconutil', ['-c', 'icns', ICONSET, '-o', ICNS]);
  rmSync(ICONSET, { recursive: true, force: true });
  console.log('build/icon.icns');
  // The phone (PH-24): the same paths as before.
  mkdirSync(WEB, { recursive: true });
  for (const [name, size] of [
    ['apple-touch-icon.png', 180],
    ['icon-192.png', 192],
    ['icon-512.png', 512],
  ] as const) {
    writeFileSync(join(WEB, name), png(mark, PHONE, size));
    console.log(`${name} ${size}x${size}`);
  }
}

if (process.argv[1] && import.meta.filename === process.argv[1]) main();
