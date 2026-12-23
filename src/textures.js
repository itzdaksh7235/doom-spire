// Builds one texture atlas (a grid of 16x16 pixel tiles) entirely in code.
import * as THREE from 'three';

export const TILE = 16;
export const COLS = 8;
export const ROWS = 4;

// Tile slots in the atlas. Block ids reuse these numbers (see tower.js).
export const TILES = {
  BRICK: 0, GLASS: 1, GRASS_TOP: 2, GRASS_SIDE: 3, DIRT: 4,
  KILL: 5, FINISH: 6, ISLAND: 7, STONE: 8, ICE: 9, LANTERN: 10,
  BOUNCE: 11, CRUMBLE: 12, PLANKS: 13, QUARTZ: 14, MOSSY: 15,
  WOOL: 16, // 16..23, one colour per floor
  LOG_SIDE: 24, LOG_TOP: 25, LEAVES: 26,
};

export const WOOL_COLORS = ['#3b82f6', '#f97316', '#a855f7', '#84cc16', '#06b6d4', '#ec4899', '#eab308', '#14b8a6'];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

export function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = TILE * COLS;
  canvas.height = TILE * ROWS;
  const ctx = canvas.getContext('2d');
  const rnd = mulberry32(1337);

  const origin = (i) => [(i % COLS) * TILE, Math.floor(i / COLS) * TILE];
  const px = (ox, oy, x, y, [r, g, b], f = 1, a = 1) => {
    ctx.fillStyle = `rgba(${clamp(r * f)},${clamp(g * f)},${clamp(b * f)},${a})`;
    ctx.fillRect(ox + x, oy + y, 1, 1);
  };
  const eachPixel = (i, fn) => {
    const [ox, oy] = origin(i);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) fn(ox, oy, x, y);
  };
  const edge = (x, y) => x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1;

  // Stone brick walls
  const brick = hex('#8b8d95'), mortar = hex('#5b5d64');
  eachPixel(TILES.BRICK, (ox, oy, x, y) => {
    const off = Math.floor(y / 4) % 2 ? 4 : 0;
    const isMortar = y % 4 === 3 || (x + off) % 8 === 7;
    px(ox, oy, x, y, isMortar ? mortar : brick, isMortar ? 1 : 1 + (rnd() - 0.5) * 0.18);
  });

  // Glass: mostly clear with a frame and a highlight streak
  eachPixel(TILES.GLASS, (ox, oy, x, y) => {
    if (edge(x, y)) px(ox, oy, x, y, [225, 240, 255], 1, 0.85);
    else if (x - y === 3 || x - y === 4 || x - y === -6) px(ox, oy, x, y, [255, 255, 255], 1, 0.45);
    else px(ox, oy, x, y, [170, 215, 255], 1, 0.12);
  });

  // Grass, dirt
  const grass = hex('#5fae3c'), dirt = hex('#8a5a35');
  eachPixel(TILES.GRASS_TOP, (ox, oy, x, y) => px(ox, oy, x, y, grass, 1 + (rnd() - 0.5) * 0.28));
  eachPixel(TILES.DIRT, (ox, oy, x, y) => px(ox, oy, x, y, dirt, 1 + (rnd() - 0.5) * 0.28));
  {
    const [ox, oy] = origin(TILES.GRASS_SIDE);
    for (let x = 0; x < TILE; x++) {
      const depth = 3 + Math.floor(rnd() * 2);
      for (let y = 0; y < TILE; y++) px(ox, oy, x, y, y < depth ? grass : dirt, 1 + (rnd() - 0.5) * 0.28);
    }
  }

  // Kill block: bubbling magma
  eachPixel(TILES.KILL, (ox, oy, x, y) => {
    const r = rnd();
    const col = r < 0.12 ? [255, 220, 90] : r < 0.42 ? [255, 110, 30] : [225, 32, 20];
    px(ox, oy, x, y, col, edge(x, y) ? 0.6 : 1);
  });

  // Finish block: gold with sparkles
  const gold = hex('#facc15');
  eachPixel(TILES.FINISH, (ox, oy, x, y) => {
    if (edge(x, y)) px(ox, oy, x, y, hex('#a16207'));
    else if (rnd() < 0.05) px(ox, oy, x, y, [255, 255, 240]);
    else px(ox, oy, x, y, gold, 1 + (rnd() - 0.5) * 0.2);
  });

  // Exit pad: pale tile with an inner square, marks the way to the next floor
  eachPixel(TILES.ISLAND, (ox, oy, x, y) => {
    const ring = (x === 4 || x === 11) && y >= 4 && y <= 11 || (y === 4 || y === 11) && x >= 4 && x <= 11;
    const col = edge(x, y) ? hex('#a8a292') : ring ? hex('#38bdf8') : hex('#ece8dc');
    px(ox, oy, x, y, col, 1 + (rnd() - 0.5) * 0.08);
  });

  // Plain stone floor between floors
  const stone = hex('#9a9ca3');
  eachPixel(TILES.STONE, (ox, oy, x, y) => {
    const crack = rnd() < 0.05;
    px(ox, oy, x, y, stone, crack ? 0.75 : 1 + (rnd() - 0.5) * 0.2);
  });

  // Ice: pale blue with bright streaks (slippery floors)
  eachPixel(TILES.ICE, (ox, oy, x, y) => {
    if (edge(x, y)) px(ox, oy, x, y, hex('#7cc4e4'));
    else if ((x + 2 * y) % 11 === 0 || (x + 2 * y) % 11 === 1) px(ox, oy, x, y, [245, 252, 255]);
    else px(ox, oy, x, y, hex('#b6e6fb'), 1 + (rnd() - 0.5) * 0.06);
  });

  // Lantern: warm glowing panes in a dark iron frame
  eachPixel(TILES.LANTERN, (ox, oy, x, y) => {
    const frame = edge(x, y) || x === 7 || x === 8 || y === 7 || y === 8;
    if (frame) px(ox, oy, x, y, hex('#3a2d22'), 1 + (rnd() - 0.5) * 0.2);
    else {
      const d = Math.hypot((x % 8) - 3.5, (y % 8) - 3.5) / 5;
      px(ox, oy, x, y, [255, 214 - d * 70, 120 - d * 80], 1 + (rnd() - 0.5) * 0.1);
    }
  });

  // Launch pad: springy green with a darker core
  eachPixel(TILES.BOUNCE, (ox, oy, x, y) => {
    const inner = x >= 4 && x <= 11 && y >= 4 && y <= 11;
    const col = edge(x, y) ? hex('#2f7a2a') : inner ? hex('#58c23f') : hex('#8fe36b');
    px(ox, oy, x, y, col, 1 + (rnd() - 0.5) * 0.1);
  });

  // Crumbling sandstone: warm with dark cracks
  {
    const sand = hex('#d9b77a');
    const cracks = new Set();
    let cx = 3, cy = 0;
    for (let i = 0; i < 18; i++) { cracks.add(`${cx},${cy}`); cy++; cx += rnd() < 0.5 ? -1 : 1; cx = Math.max(1, Math.min(14, cx)); }
    cx = 12; cy = 15;
    for (let i = 0; i < 12; i++) { cracks.add(`${cx},${cy}`); cy--; cx += rnd() < 0.5 ? -1 : 1; cx = Math.max(1, Math.min(14, cx)); }
    eachPixel(TILES.CRUMBLE, (ox, oy, x, y) => {
      if (cracks.has(`${x},${y}`)) px(ox, oy, x, y, hex('#6e4f25'));
      else px(ox, oy, x, y, sand, (edge(x, y) ? 0.82 : 1) + (rnd() - 0.5) * 0.14);
    });
  }

  // Oak planks
  {
    const wood = hex('#a87b4a');
    eachPixel(TILES.PLANKS, (ox, oy, x, y) => {
      const seam = y % 4 === 3;
      const nail = (y % 4 === 1) && (x === ((Math.floor(y / 4) % 2) ? 2 : 13));
      const grain = Math.sin(x * 0.9 + Math.floor(y / 4) * 7) * 0.05;
      px(ox, oy, x, y, seam ? hex('#6f4d2b') : nail ? hex('#5a3e22') : wood, seam || nail ? 1 : 1 + grain + (rnd() - 0.5) * 0.08);
    });
  }

  // Quartz tiles
  eachPixel(TILES.QUARTZ, (ox, oy, x, y) => {
    const line = x === 0 || y === 0 || x === 8 || y === 8;
    px(ox, oy, x, y, line ? hex('#cfc8bd') : hex('#efebe4'), 1 + (rnd() - 0.5) * 0.05);
  });

  // Mossy brick: the brick pattern with green patches
  {
    const moss = hex('#5e8c3a');
    eachPixel(TILES.MOSSY, (ox, oy, x, y) => {
      const off = Math.floor(y / 4) % 2 ? 4 : 0;
      const isMortar = y % 4 === 3 || (x + off) % 8 === 7;
      const mossy = Math.sin(x * 0.7) + Math.cos(y * 0.9 + x * 0.3) + rnd() * 0.8 > 1.1;
      const col = mossy ? moss : isMortar ? mortar : brick;
      px(ox, oy, x, y, col, 1 + (rnd() - 0.5) * 0.18);
    });
  }

  // Oak log (bark side, rings on top) and leaves (with see-through gaps)
  eachPixel(TILES.LOG_SIDE, (ox, oy, x, y) => {
    const stripe = (x + Math.floor(rnd() * 2)) % 4 === 0;
    px(ox, oy, x, y, stripe ? hex('#4a3520') : hex('#6b4e2e'), 1 + (rnd() - 0.5) * 0.12);
  });
  eachPixel(TILES.LOG_TOP, (ox, oy, x, y) => {
    const r = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
    const col = r > 6.5 ? hex('#6b4e2e') : Math.floor(r) % 2 ? hex('#b8915a') : hex('#a37d48');
    px(ox, oy, x, y, col, 1 + (rnd() - 0.5) * 0.08);
  });
  eachPixel(TILES.LEAVES, (ox, oy, x, y) => {
    if (rnd() < 0.18) { ctx.clearRect(ox + x, oy + y, 1, 1); return; }
    px(ox, oy, x, y, hex('#3f8a2e'), 0.75 + rnd() * 0.45);
  });

  // Wool, one colour per floor: soft weave, lit top-left edge and shaded bottom-right edge
  WOOL_COLORS.forEach((h, i) => {
    const col = hex(h);
    eachPixel(TILES.WOOL + i, (ox, oy, x, y) => {
      let f = 1 + (rnd() - 0.5) * 0.12;
      if ((x + y) % 4 === 0) f += 0.06;
      if ((x - y + 16) % 4 === 0) f -= 0.05;
      if (x === 0 || y === 0) f *= 1.12;
      if (x === TILE - 1 || y === TILE - 1) f *= 0.78;
      px(ox, oy, x, y, col, f);
    });
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// UV rectangle of a tile, slightly inset so neighbouring tiles never bleed in.
export function tileUV(tile) {
  const col = tile % COLS, row = Math.floor(tile / COLS);
  const e = 0.001;
  return {
    u0: col / COLS + e, u1: (col + 1) / COLS - e,
    v0: 1 - (row + 1) / ROWS + e, v1: 1 - row / ROWS - e,
  };
}
