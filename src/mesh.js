// Turns the voxel grid into meshes:
//   - lit:   normal blocks, lit by the sun/sky, with ambient occlusion and warm "block light"
//   - glow:  lava, gold and lanterns, drawn self-lit and bright so the bloom effect picks them up
//   - glass: see-through windows
// Block light works like Minecraft: light spreads from lanterns and lava through air,
// losing one level per block, and is baked into the vertices.
import * as THREE from 'three';
import { B, tileFor, GLOW_BLOCKS, SEE_THROUGH } from './tower.js';
import { tileUV } from './textures.js';

const FACES = [
  { dir: [-1, 0, 0], kind: 'side', corners: [[0, 1, 0, 0, 1], [0, 0, 0, 0, 0], [0, 1, 1, 1, 1], [0, 0, 1, 1, 0]] },
  { dir: [1, 0, 0], kind: 'side', corners: [[1, 1, 1, 0, 1], [1, 0, 1, 0, 0], [1, 1, 0, 1, 1], [1, 0, 0, 1, 0]] },
  { dir: [0, -1, 0], kind: 'bottom', corners: [[1, 0, 1, 1, 0], [0, 0, 1, 0, 0], [1, 0, 0, 1, 1], [0, 0, 0, 0, 1]] },
  { dir: [0, 1, 0], kind: 'top', corners: [[0, 1, 1, 1, 1], [1, 1, 1, 0, 1], [0, 1, 0, 1, 0], [1, 1, 0, 0, 0]] },
  { dir: [0, 0, -1], kind: 'side', corners: [[1, 0, 0, 0, 0], [0, 0, 0, 1, 0], [1, 1, 0, 0, 1], [0, 1, 0, 1, 1]] },
  { dir: [0, 0, 1], kind: 'side', corners: [[0, 0, 1, 0, 0], [1, 0, 1, 1, 0], [0, 1, 1, 0, 1], [1, 1, 1, 1, 1]] },
];
const AO_LEVEL = [0.45, 0.65, 0.83, 1.0];
const EMIT = { [B.LANTERN]: 15, [B.KILL]: 11, [B.FINISH]: 12 };
const WARM = [1.0, 0.62, 0.3];  // colour of block light
const BLOCK_LIGHT_STRENGTH = 1.5;

// Flood-fill block light from emitters (like Minecraft's light levels 0-15).
function computeBlockLight(world) {
  const { sx, sy, sz } = world;
  const light = new Uint8Array(sx * sy * sz);
  const idx = (x, y, z) => (y * sz + z) * sx + x;
  const queue = [];
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const e = EMIT[world.get(x, y, z)];
    if (e) { light[idx(x, y, z)] = e; queue.push(x, y, z); }
  }
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let q = 0; q < queue.length; q += 3) {
    const x = queue[q], y = queue[q + 1], z = queue[q + 2];
    const l = light[idx(x, y, z)];
    if (l <= 1) continue;
    for (const [dx, dy, dz] of dirs) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (!world.inside(nx, ny, nz)) continue;
      const id = world.get(nx, ny, nz);
      if (!SEE_THROUGH.has(id)) continue;
      const ni = idx(nx, ny, nz);
      if (light[ni] >= l - 1) continue;
      light[ni] = l - 1;
      queue.push(nx, ny, nz);
    }
  }
  return (x, y, z) => (world.inside(x, y, z) ? light[idx(x, y, z)] : 0);
}

// Adds the per-vertex block light to Lambert's emissive term.
function addBlockLight(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 blockLight;\nvarying vec3 vBlockLight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlockLight = blockLight;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBlockLight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vBlockLight * diffuseColor.rgb;');
  };
  return material;
}

export function buildTowerMesh(world, atlas) {
  const makeBuf = () => ({ pos: [], nrm: [], uv: [], col: [], bl: [], idx: [] });
  const lit = makeBuf(), glow = makeBuf(), glass = makeBuf(), leaves = makeBuf();
  const lightAt = computeBlockLight(world);

  const isOpaque = (x, y, z) => (y < 0 ? true : !SEE_THROUGH.has(world.get(x, y, z)));

  for (let y = 0; y < world.sy; y++) {
    for (let z = 0; z < world.sz; z++) {
      for (let x = 0; x < world.sx; x++) {
        const id = world.get(x, y, z);
        if (id === B.AIR || id === B.CRUMBLE) continue; // crumbling blocks are drawn by crumble.js
        const isGlass = id === B.GLASS;
        const isLeaves = id === B.LEAVES;
        const glowing = GLOW_BLOCKS.has(id);
        const out = isGlass ? glass : isLeaves ? leaves : glowing ? glow : lit;

        for (const face of FACES) {
          const [dx, dy, dz] = face.dir;
          const nx = x + dx, ny = y + dy, nz = z + dz;
          const n = ny < 0 ? B.STONE : world.get(nx, ny, nz);
          const visible = isGlass ? n === B.AIR : SEE_THROUGH.has(n) && !(isLeaves && n === B.LEAVES && (dx + dy + dz) < 0);
          if (!visible) continue;

          const uv = tileUV(tileFor(id, face.kind));
          const base = out.pos.length / 3;
          const ao = [];
          const axes = [0, 1, 2].filter((a) => face.dir[a] === 0);

          for (const [cx, cy, cz, u, v] of face.corners) {
            out.pos.push(x + cx, y + cy, z + cz);
            out.nrm.push(dx, dy, dz);
            out.uv.push(u ? uv.u1 : uv.u0, v ? uv.v1 : uv.v0);

            // The two side neighbours and the corner neighbour around this vertex.
            const c = [cx, cy, cz];
            const p = [nx, ny, nz];
            const step = (a) => (c[a] ? 1 : -1);
            const s1p = p.slice(); s1p[axes[0]] += step(axes[0]);
            const s2p = p.slice(); s2p[axes[1]] += step(axes[1]);
            const cp = p.slice(); cp[axes[0]] += step(axes[0]); cp[axes[1]] += step(axes[1]);
            const s1 = isOpaque(...s1p) ? 1 : 0, s2 = isOpaque(...s2p) ? 1 : 0, cr = isOpaque(...cp) ? 1 : 0;

            let level = 3;
            if (!isGlass && !glowing) level = s1 && s2 ? 0 : 3 - (s1 + s2 + cr);
            ao.push(level);
            const a = glowing ? 1 : AO_LEVEL[level];
            out.col.push(a, a, a);

            // Smooth block light: average the open cells around this vertex.
            let sum = lightAt(...p), cnt = 1;
            if (!s1) { sum += lightAt(...s1p); cnt++; }
            if (!s2) { sum += lightAt(...s2p); cnt++; }
            if (!cr && !(s1 && s2)) { sum += lightAt(...cp); cnt++; }
            const l = Math.pow(sum / cnt / 15, 2.2) * BLOCK_LIGHT_STRENGTH * a;
            out.bl.push(WARM[0] * l, WARM[1] * l, WARM[2] * l);
          }

          if (ao[0] + ao[3] > ao[1] + ao[2]) out.idx.push(base, base + 1, base + 3, base, base + 3, base + 2);
          else out.idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
        }
      }
    }
  }

  const group = new THREE.Group();
  const make = (d, mat) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3));
    g.setAttribute('blockLight', new THREE.Float32BufferAttribute(d.bl, 3));
    g.setIndex(d.idx);
    g.computeBoundingSphere();
    return new THREE.Mesh(g, mat);
  };

  const litMesh = make(lit, addBlockLight(new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true })));
  litMesh.castShadow = true;
  litMesh.receiveShadow = true;

  // Colour above 1.0 = brighter than white, so bloom makes these glow.
  const glowMesh = make(glow, new THREE.MeshBasicMaterial({ map: atlas, vertexColors: true, color: new THREE.Color(1.8, 1.8, 1.8) }));
  glowMesh.castShadow = true;

  const glassMesh = make(glass, addBlockLight(new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, transparent: true, depthWrite: false })));
  glassMesh.renderOrder = 1;

  const leavesMesh = make(leaves, addBlockLight(new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide })));
  leavesMesh.castShadow = true;
  leavesMesh.receiveShadow = true;

  group.add(litMesh, glowMesh, glassMesh, leavesMesh);
  return group;
}
