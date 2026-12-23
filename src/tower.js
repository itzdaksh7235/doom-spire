// Voxel world storage + the random tower generator.
//
// A tower is a stack of floors. Each floor gets a random *style* (its "design"), and every
// floor is a guaranteed-possible path of jumps that ends on a checkpoint pad set into the
// floor above. That's the same idea as Evil Tower's random stack of pre-made floors.
import { TILES, mulberry32 } from './textures.js';

// Block ids. Most equal their atlas tile number.
export const B = {
  AIR: 0, BRICK: 1, GLASS: 2, GRASS: 3, DIRT: 4,
  KILL: 5, FINISH: 6, ISLAND: 7, STONE: 8, ICE: 9, LANTERN: 10,
  BOUNCE: 11, CRUMBLE: 12, PLANKS: 13, QUARTZ: 14, MOSSY: 15, WOOL: 16,
  LOG: 24, LEAVES: 26,
};

// Blocks you can see through (they don't hide the faces of blocks next to them).
export const SEE_THROUGH = new Set([B.AIR, B.GLASS, B.LEAVES, B.CRUMBLE]);

// Blocks drawn as self-lit (they glow and feed the bloom effect).
export const GLOW_BLOCKS = new Set([B.KILL, B.FINISH, B.LANTERN]);

export const STYLE_NAMES = {
  hop: 'Scatter Hops',
  wide: 'Big Pads',
  pillars: 'Pillar Forest',
  beams: 'Tightrope',
  ice: 'Ice Rink',
  traps: 'Magma Maze',
  bounce: 'Launch Pads',
  spiral: 'Wall Run',
  crumble: 'Crumbling Path',
};
const STYLE_POOL = ['hop', 'pillars', 'beams', 'ice', 'traps', 'wide', 'bounce', 'spiral', 'crumble'];
const FLOOR_MATERIALS = [B.STONE, B.PLANKS, B.QUARTZ];

export function tileFor(id, face /* 'top' | 'bottom' | 'side' */) {
  switch (id) {
    case B.GRASS: return face === 'top' ? TILES.GRASS_TOP : face === 'bottom' ? TILES.DIRT : TILES.GRASS_SIDE;
    case B.LOG: return face === 'side' ? TILES.LOG_SIDE : TILES.LOG_TOP;
    case B.BRICK: return TILES.BRICK;
    case B.GLASS: return TILES.GLASS;
    default: return id; // the remaining ids match their atlas slot
  }
}

export class World {
  constructor(sx, sy, sz) {
    this.sx = sx; this.sy = sy; this.sz = sz;
    this.data = new Uint8Array(sx * sy * sz);
  }
  inside(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz; }
  get(x, y, z) { return this.inside(x, y, z) ? this.data[(y * this.sz + z) * this.sx + x] : B.AIR; }
  set(x, y, z, id) { if (this.inside(x, y, z)) this.data[(y * this.sz + z) * this.sx + x] = id; }
  isSolid(x, y, z) { return y < 0 ? true : this.get(x, y, z) !== B.AIR; }

  // Which floor (1-based) a given feet height is on. floors+1 means the roof.
  floorAt(y) {
    let f = 0;
    for (let k = 0; k <= this.floors; k++) if (y - 0.5 >= this.bases[k]) f = k;
    return f + 1;
  }
}

// Jump offsets (dx, dz) a player can make without boosts.
const RISE = [[2, 0], [3, 0], [2, 1], [3, 1], [2, 2]];      // up one block
const FLAT = [[2, 0], [3, 0], [2, 1], [3, 1], [2, 2], [3, 2]];
const BEAM = [[3, 0], [4, 0], [5, 0]];                     // walked, not jumped (gap filled in)
const PAD = [[2, 0], [2, 1], [3, 0]];                      // launched from a pad, 2-3 blocks up

function variants(list) {
  const out = [];
  for (const [a, b] of list) {
    for (const [dx, dz] of [[a, b], [b, a]]) {
      for (const sx of [1, -1]) for (const sz of [1, -1]) out.push([dx * sx, dz * sz]);
    }
  }
  return out;
}
const RISE_ALL = variants(RISE);
const FLAT_ALL = variants(FLAT);
const BEAM_ALL = variants(BEAM);
const PAD_ALL = variants(PAD);
export const PAD_LAUNCH_V = 14.2; // launch speed of a pad: about 3.6 blocks high

function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function generateTower(seed, floors = 6) {
  // A random walk can occasionally paint itself into a corner; just try the next seed.
  for (let i = 0; i < 50; i++) {
    const w = tryGenerate(seed + i * 101, floors);
    if (w) return w;
  }
  throw new Error('Tower generation failed');
}

function tryGenerate(seed, floors) {
  const rnd = mulberry32(seed);

  // ---- Floor plan: heights, styles, which floors are covered in kill blocks ----
  const heights = [], styles = [], lavaFloor = [], floorMat = [];
  const used = new Set();
  for (let k = 0; k < floors; k++) {
    let style;
    if (k === 0) style = rnd() < 0.5 ? 'wide' : 'hop';
    else {
      // Avoid repeating a style in the same tower when possible.
      let pool = STYLE_POOL.filter((s) => !used.has(s));
      if (!pool.length) pool = STYLE_POOL.filter((s) => s !== styles[k - 1]);
      style = pool[Math.floor(rnd() * pool.length)];
    }
    used.add(style);
    styles.push(style);
    heights.push(style === 'bounce' ? 9 : 6 + Math.floor(rnd() * 3)); // 6-8 blocks, pads need more room
    lavaFloor.push(k === 0 ? false : rnd() < (k === 1 ? 0.25 : 0.45));
    floorMat.push(FLOOR_MATERIALS[Math.floor(rnd() * FLOOR_MATERIALS.length)]);
  }
  const bases = [0];
  for (let k = 0; k < floors; k++) bases.push(bases[k] + heights[k]);
  const top = bases[floors];

  // ---- World box ----
  const INNER = 15, MARGIN = 12;
  const sx = INNER + 2 + MARGIN * 2, sz = sx;
  const w = new World(sx, top + 8, sz);
  const wall0 = MARGIN, wall1 = MARGIN + INNER + 1;
  const in0 = wall0 + 1, in1 = wall1 - 1;
  const inside = (x, z) => x >= in0 && x <= in1 && z >= in0 && z <= in1;

  for (let x = 0; x < sx; x++) for (let z = 0; z < sz; z++) w.set(x, 0, z, B.GRASS);
  for (let x = in0; x <= in1; x++) for (let z = in0; z <= in1; z++) w.set(x, 0, z, B.STONE);

  // Walls: brick, rows of windows, and lanterns set into the inside face.
  for (let y = 1; y <= top + 3; y++) {
    for (let x = wall0; x <= wall1; x++) {
      for (let z = wall0; z <= wall1; z++) {
        const perimeter = x === wall0 || x === wall1 || z === wall0 || z === wall1;
        if (!perimeter) continue;
        const corner = (x === wall0 || x === wall1) && (z === wall0 || z === wall1);
        const glass = !corner && y % 5 === 3 && (x + z) % 3 !== 0;
        const lantern = !corner && y % 5 === 1 && (x + z) % 6 === 2;
        const mossy = y < top * 0.5 ? rnd() < 0.22 - y * 0.004 : rnd() < 0.04;
        w.set(x, y, z, glass ? B.GLASS : lantern ? B.LANTERN : mossy ? B.MOSSY : B.BRICK);
      }
    }
  }
  // Battlements on top.
  for (let x = wall0; x <= wall1; x++) for (let z = wall0; z <= wall1; z++) {
    const perimeter = x === wall0 || x === wall1 || z === wall0 || z === wall1;
    if (perimeter && (x + z) % 2 === 0) w.set(x, top + 4, z, B.BRICK);
  }

  // Trees around the base of the tower.
  for (let n = 0, tries = 0; n < 14 && tries < 400; tries++) {
    const tx = 2 + Math.floor(rnd() * (sx - 4)), tz = 2 + Math.floor(rnd() * (sz - 4));
    if (tx > wall0 - 4 && tx < wall1 + 4 && tz > wall0 - 4 && tz < wall1 + 4) continue; // keep clear of the walls
    if (w.get(tx, 1, tz) !== B.AIR || w.get(tx + 1, 1, tz) !== B.AIR || w.get(tx - 1, 1, tz) !== B.AIR) continue;
    const trunk = 4 + Math.floor(rnd() * 2);
    for (let y = 1; y <= trunk; y++) w.set(tx, y, tz, B.LOG);
    for (let y = trunk - 1; y <= trunk + 2; y++) {
      const r = y >= trunk + 1 ? 1 : 2;
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) === r && Math.abs(dz) === r && (r === 1 || rnd() < 0.6)) continue; // rounded corners
        if (w.get(tx + dx, y, tz + dz) === B.AIR) w.set(tx + dx, y, tz + dz, B.LEAVES);
      }
    }
    n++;
  }

  // ---- Bookkeeping for the path ----
  const key = (x, y, z) => `${x},${y},${z}`;
  const occ = new Set();      // every path-related solid block
  const stand = new Set();    // blocks you stand on along the path
  const arcCount = new Map(); // cells a player's body passes through during jumps

  const mid = (in0 + in1) >> 1;
  let cur = { x: mid, y: 0, z: mid };
  occ.add(key(cur.x, cur.y, cur.z));
  stand.add(key(cur.x, cur.y, cur.z));

  const path = [{ ...cur }];
  const floorStarts = [{ x: mid + 0.5, y: 1.0001, z: mid + 0.5 }];
  const coins = [];
  const crumbles = [];
  let firstJump = null;

  // Cells the player's body passes through when jumping from a to b.
  function jumpCells(a, b) {
    const s = new Set();
    const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y) + 4;
    for (let t = 0; t <= 1.0001; t += 0.1) {
      const cx = a.x + 0.5 + (b.x - a.x) * t, cz = a.z + 0.5 + (b.z - a.z) * t;
      for (const ox of [-0.45, 0.45]) for (const oz of [-0.45, 0.45])
        for (let yy = y0; yy <= y1; yy++) s.add(key(Math.floor(cx + ox), yy, Math.floor(cz + oz)));
    }
    return s;
  }

  for (let k = 0; k < floors; k++) {
    const style = styles[k];
    const bNext = bases[k + 1];
    const isLast = k === floors - 1;

    let res = null;
    for (let attempt = 0; attempt < 300 && !res; attempt++) res = walkSection(cur, bNext, style);
    if (!res) return null;
    const { plats, beams } = res;
    const seq = [cur, ...plats];
    const island = plats[plats.length - 1];

    // Jump arcs (jumpSets[i] is the jump into plats[i]).
    const jumpSets = [];
    for (let i = 1; i < seq.length; i++) {
      const s = jumpCells(seq[i - 1], seq[i]);
      jumpSets.push(s);
      for (const c of s) arcCount.set(c, (arcCount.get(c) || 0) + 1);
    }

    // ---- The floor above (also the floor of the next section) ----
    const lava = !isLast && lavaFloor[k + 1];
    const mat = isLast ? B.QUARTZ : floorMat[k + 1];
    for (let x = in0; x <= in1; x++) for (let z = in0; z <= in1; z++) w.set(x, bNext, z, lava ? B.KILL : mat);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      if (inside(island.x + dx, island.z + dz)) w.set(island.x + dx, bNext, island.z + dz, mat);
    }
    // Carve head room above the last few jumps.
    const carve = (x, z) => { if (inside(x, z)) w.set(x, bNext, z, B.AIR); };
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1], b = seq[i];
      if (b !== island && b.y >= bNext - 4) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) carve(b.x + dx, b.z + dz);
      if (a.y >= bNext - 4) {
        for (let t = 0; t <= 1.0001; t += 0.25) {
          const lx = Math.round(a.x + (b.x - a.x) * t), lz = Math.round(a.z + (b.z - a.z) * t);
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) carve(lx + dx, lz + dz);
        }
      }
    }

    // ---- Path blocks ----
    const color = style === 'ice' ? B.ICE : B.WOOL + (k % 8);
    const put = (x, y, z, id) => { w.set(x, y, z, id); occ.add(key(x, y, z)); };
    for (const p of plats) {
      if (p === island) continue;
      let id = color;
      if (p.pad) id = B.BOUNCE;
      else if (style === 'crumble' && rnd() < 0.7) { id = B.CRUMBLE; crumbles.push({ x: p.x, y: p.y, z: p.z }); }
      put(p.x, p.y, p.z, id);
      stand.add(key(p.x, p.y, p.z));
    }
    for (const bm of beams) for (const c of bm.cells) put(c.x, c.y, c.z, color);
    put(island.x, island.y, island.z, isLast ? B.FINISH : B.ISLAND);
    stand.add(key(island.x, island.y, island.z));

    // Can a decoration/hazard block go here without blocking any jump or anyone's head room?
    const canAdd = (x, y, z, own) => {
      if (!inside(x, z) || w.get(x, y, z) !== B.AIR) return false;
      const kk = key(x, y, z);
      let c = arcCount.get(kk) || 0;
      for (const s of own) if (s && s.has(kk)) c--;
      if (c > 0) return false;
      for (let yy = y - 4; yy < y; yy++) if (stand.has(key(x, yy, z))) return false;
      return true;
    };
    const ownOf = (i) => [jumpSets[i], jumpSets[i + 1]];
    const body = plats.slice(0, -1); // all platforms except the checkpoint pad

    // ---- Style decorations ----
    if (style === 'pillars') {
      body.forEach((p, i) => {
        for (let y = p.y - 1; y > bases[k]; y--) {
          if (!canAdd(p.x, y, p.z, ownOf(i))) break;
          put(p.x, y, p.z, color);
        }
      });
    }
    if (style === 'wide' || style === 'ice') {
      body.forEach((p, i) => {
        for (const [dx, dz] of shuffle([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]], rnd)) {
          if (rnd() < (style === 'ice' ? 0.7 : 0.5) && canAdd(p.x + dx, p.y, p.z + dz, ownOf(i))) put(p.x + dx, p.y, p.z + dz, color);
        }
      });
    }
    if (style === 'beams') {
      for (const bm of beams) {
        for (const c of bm.cells) {
          if (rnd() > 0.3) continue;
          const side = rnd() < 0.5 ? 1 : -1;
          const along = bm.cells.length > 1 ? (bm.cells[1].x !== bm.cells[0].x ? 'x' : 'z') : bm.axis;
          const tx = along === 'x' ? c.x : c.x + side, tz = along === 'x' ? c.z + side : c.z;
          if (canAdd(tx, c.y, tz, [jumpSets[bm.jump]])) put(tx, c.y, tz, B.KILL);
        }
      }
    }

    // Kill blocks beside platforms, never on the side you jump from or to.
    const trapChance = style === 'traps' ? 0.55 : k >= 1 ? 0.12 : 0;
    body.forEach((p, i) => {
      if (rnd() > trapChance) return;
      const prev = seq[i], next = plats[i + 1];
      for (const [dx, dz] of shuffle([[1, 0], [-1, 0], [0, 1], [0, -1]], rnd)) {
        if (dx * (prev.x - p.x) + dz * (prev.z - p.z) > 0) continue;
        if (dx * (next.x - p.x) + dz * (next.z - p.z) > 0) continue;
        if (canAdd(p.x + dx, p.y, p.z + dz, ownOf(i))) { put(p.x + dx, p.y, p.z + dz, B.KILL); break; }
      }
    });
    // Magma Maze also gets floating kill blocks scattered through the room.
    if (style === 'traps') {
      for (let n = 0, tries = 0; n < 10 && tries < 200; tries++) {
        const x = in0 + Math.floor(rnd() * (in1 - in0 + 1));
        const z = in0 + Math.floor(rnd() * (in1 - in0 + 1));
        const y = bases[k] + 2 + Math.floor(rnd() * (heights[k] - 2));
        if (canAdd(x, y, z, [])) { put(x, y, z, B.KILL); n++; }
      }
    }

    // ---- Coins: some floating over jumps (grab them mid-air), some on platforms ----
    for (let i = 0; i < jumpSets.length - 1; i++) {
      const a = seq[i], b = seq[i + 1];
      if (rnd() < 0.3) coins.push({ x: (a.x + b.x) / 2 + 0.5, y: Math.max(a.y, b.y) + 2.0, z: (a.z + b.z) / 2 + 0.5 });
      else if (rnd() < 0.12) coins.push({ x: b.x + 0.5, y: b.y + 1.7, z: b.z + 0.5 });
    }

    if (!isLast) floorStarts.push({ x: island.x + 0.5, y: island.y + 1.0001, z: island.z + 0.5 });
    path.push(...plats);
    if (k === 0) firstJump = plats[0];
    cur = island;
  }

  Object.assign(w, {
    floors, bases, styles, top, path, coins, floorStarts, crumbles,
    center: { x: mid + 0.5, z: mid + 0.5 },
    spawn: floorStarts[0],
    spawnYaw: Math.atan2(-(firstJump.x - mid), -(firstJump.z - mid)),
  });
  return w;

  // Random walk from `start` up to a checkpoint pad at height bNext. Returns platforms or null.
  function walkSection(start, bNext, style) {
    const plats = [], beams = [];
    const temp = new Set();
    const has = (x, y, z) => occ.has(key(x, y, z)) || temp.has(key(x, y, z));
    const riseChance = style === 'beams' ? 0.45 : 0.62;
    const wallDist = (x, z) => Math.min(x - in0, in1 - x, z - in0, in1 - z);
    let p = start;

    for (let step = 0; step < 70; step++) {
      const final = p.y === bNext - 1;
      // Launch pad: only well below the ceiling so the launch never hits the floor above.
      const usePad = style === 'bounce' && !final && step > 0 && p.y + 8 <= bNext && rnd() < 0.55;
      // The first jump of a floor always goes up, so no platform sits inside the floor.
      const dy = usePad ? (rnd() < 0.5 ? 2 : 3) : final || step === 0 ? 1 : rnd() < riseChance ? 1 : 0;
      const useBeam = !dy && style === 'beams' && rnd() < 0.75;
      let options = shuffle((usePad ? PAD_ALL : dy ? RISE_ALL : useBeam ? BEAM_ALL : FLAT_ALL).slice(), rnd);
      // Ice: it's hard to build up speed, so keep jumps short and straight.
      if (style === 'ice') options = options.filter(([dx, dz]) => dx * dx + dz * dz <= (dy ? 5 : 9));
      // Wall Run: try spots hugging the walls first.
      if (style === 'spiral') options.sort((a, b) => (wallDist(p.x + a[0], p.z + a[1]) <= 1 ? 0 : 1) - (wallDist(p.x + b[0], p.z + b[1]) <= 1 ? 0 : 1));
      const arcTop = usePad ? 7 : 4;
      let found = null, foundBeam = null;

      if (usePad) {
        // The pad's own column must be clear for the launch.
        let clear = true;
        for (let yy = p.y + 1; yy <= p.y + 7 && clear; yy++) if (has(p.x, yy, p.z)) clear = false;
        if (!clear) options = [];
      }

      for (const [dx, dz] of options) {
        const nx = p.x + dx, nz = p.z + dz, ny = p.y + dy;
        if (!inside(nx, nz)) continue;

        // Beam: fill the straight gap so it becomes a walkway.
        const cells = [];
        if (useBeam) {
          const n = Math.max(Math.abs(dx), Math.abs(dz));
          for (let s = 1; s < n; s++) cells.push({ x: p.x + Math.sign(dx) * s, y: ny, z: p.z + Math.sign(dz) * s });
        }
        const line = new Set([key(p.x, p.y, p.z), key(nx, ny, nz), ...cells.map((c) => key(c.x, c.y, c.z))]);

        // Nothing within one block sideways and four blocks up or down (head room).
        let ok = true;
        for (const c of [{ x: nx, y: ny, z: nz }, ...cells]) {
          for (let ox = -1; ox <= 1 && ok; ox++)
            for (let oz = -1; oz <= 1 && ok; oz++)
              for (let yy = c.y - 4; yy <= c.y + 4 && ok; yy++) {
                const kk = key(c.x + ox, yy, c.z + oz);
                if ((occ.has(kk) || temp.has(kk)) && !(yy === c.y && line.has(kk))) ok = false;
              }
          if (!ok) break;
        }
        // Jump arc clear.
        if (!useBeam) {
          for (const t of [0.33, 0.5, 0.66]) {
            if (!ok) break;
            const lx = Math.round(p.x + dx * t), lz = Math.round(p.z + dz * t);
            for (let yy = p.y + 1; yy <= p.y + arcTop && ok; yy++) if (has(lx, yy, lz)) ok = false;
          }
        }
        if (ok) { found = { x: nx, y: ny, z: nz }; foundBeam = useBeam ? cells : null; break; }
      }

      if (!found && usePad) { step--; continue; } // no room for a pad here: try a normal jump instead
      if (!found) return null;
      if (usePad) {
        p.pad = true;
        // Keep the launch column free of later platforms.
        for (let yy = p.y + 1; yy <= p.y + 7; yy++) temp.add(key(p.x, yy, p.z));
      }
      if (foundBeam) {
        for (const c of foundBeam) temp.add(key(c.x, c.y, c.z));
        beams.push({ jump: plats.length, cells: foundBeam, axis: found.x !== p.x ? 'x' : 'z' });
      }
      plats.push(found);
      temp.add(key(found.x, found.y, found.z));
      p = found;
      if (final) return { plats, beams };
    }
    return null;
  }
}
