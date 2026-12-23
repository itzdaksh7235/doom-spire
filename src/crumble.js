// Crumbling blocks: stand on one and it shakes, then falls away, then comes back a few seconds later.
// They live in the world grid (so collision just works) but are drawn here as instances,
// so the big static tower mesh never has to be rebuilt.
import * as THREE from 'three';
import { B } from './tower.js';
import { TILES, tileUV } from './textures.js';

const SHAKE_TIME = 0.55;  // seconds standing on it before it drops
const RETURN_TIME = 3.0;  // seconds until it comes back

export class Crumbles {
  constructor(scene, world, atlas) {
    this.scene = scene;
    this.world = world;
    this.items = world.crumbles.map((c) => ({ ...c, timer: -1, gone: false, back: 0 }));

    const geo = new THREE.BoxGeometry(1, 1, 1);
    const uv = tileUV(TILES.CRUMBLE);
    const uvs = geo.attributes.uv;
    for (let i = 0; i < uvs.count; i++) {
      uvs.setXY(i, uv.u0 + uvs.getX(i) * (uv.u1 - uv.u0), uv.v0 + uvs.getY(i) * (uv.v1 - uv.v0));
    }
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ map: atlas, emissive: '#3a2a10', emissiveIntensity: 1 }), Math.max(1, this.items.length));
    this.mesh.count = this.items.length;
    this.mesh.receiveShadow = true;
    this.m = new THREE.Matrix4();
    this.items.forEach((it, i) => this.place(i, 0, 0, 1));
    scene.add(this.mesh);
  }

  place(i, ox, oz, scale) {
    const it = this.items[i];
    this.m.makeScale(scale, scale, scale).setPosition(it.x + 0.5 + ox, it.y + 0.5, it.z + 0.5 + oz);
    this.mesh.setMatrixAt(i, this.m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt, player) {
    if (!this.items.length) return;
    const p = player.pos;
    // Which crumble blocks is the player standing on?
    if (player.onGround) {
      const y = Math.floor(p.y - 0.05);
      for (let x = Math.floor(p.x - 0.3); x <= Math.floor(p.x + 0.3); x++)
        for (let z = Math.floor(p.z - 0.3); z <= Math.floor(p.z + 0.3); z++) {
          if (this.world.get(x, y, z) !== B.CRUMBLE) continue;
          const it = this.items.find((c) => c.x === x && c.y === y && c.z === z);
          if (it && it.timer < 0 && !it.gone) it.timer = SHAKE_TIME;
        }
    }

    this.items.forEach((it, i) => {
      if (it.timer >= 0 && !it.gone) {
        it.timer -= dt;
        const s = 0.04 * (1 - it.timer / SHAKE_TIME);
        this.place(i, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s, 1);
        if (it.timer <= 0) {
          it.gone = true;
          it.back = RETURN_TIME;
          this.world.set(it.x, it.y, it.z, B.AIR);
          this.place(i, 0, 0, 0.0001);
        }
      } else if (it.gone) {
        it.back -= dt;
        // Only come back once the player isn't standing inside it.
        const inside = Math.abs(p.x - (it.x + 0.5)) < 0.8 && Math.abs(p.z - (it.z + 0.5)) < 0.8 && p.y > it.y - 1.8 && p.y < it.y + 1;
        if (it.back <= 0 && !inside) {
          it.gone = false;
          it.timer = -1;
          this.world.set(it.x, it.y, it.z, B.CRUMBLE);
          this.place(i, 0, 0, 1);
        }
      }
    });
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
