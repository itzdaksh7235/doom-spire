// Spinning gold coins placed by the tower generator. Each can be picked up once per tower.
import * as THREE from 'three';

function coinFaceTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = '#c98a12'; g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#ffd23f'; g.fillRect(1, 1, 14, 14);
  g.fillStyle = '#ffe98a'; g.fillRect(2, 2, 12, 2);
  g.fillStyle = '#e0a81f'; g.fillRect(6, 4, 4, 8); g.fillRect(4, 6, 8, 4); // a chunky plus
  g.fillStyle = '#fff6c8'; g.fillRect(7, 5, 2, 6); g.fillRect(5, 7, 6, 2);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const geometry = new THREE.BoxGeometry(0.5, 0.5, 0.08);
const faceMat = new THREE.MeshBasicMaterial({ map: coinFaceTexture(), color: new THREE.Color(1.5, 1.5, 1.5) });
const rimMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.85, 0.15) });
// Box faces: +x, -x, +y, -y, +z, -z
const materials = [rimMat, rimMat, rimMat, rimMat, faceMat, faceMat];

export class CoinField {
  constructor(scene, list) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.time = 0;
    this.items = list.map((c) => {
      const m = new THREE.Mesh(geometry, materials);
      m.position.set(c.x, c.y, c.z);
      this.group.add(m);
      return { m, x: c.x, y: c.y, z: c.z, taken: false };
    });
    scene.add(this.group);
  }

  update(dt) {
    this.time += dt;
    for (const it of this.items) {
      if (it.taken) continue;
      it.m.rotation.y = this.time * 2.4 + it.x;
      it.m.position.y = it.y + Math.sin(this.time * 2 + it.z) * 0.08;
    }
  }

  // Returns the indexes of the coins the player touched this frame.
  collect(pos) {
    const got = [];
    this.items.forEach((it, i) => {
      if (it.taken) return;
      const dx = it.x - pos.x, dz = it.z - pos.z, dy = it.y - pos.y;
      if (dx * dx + dz * dz < 0.5 && dy > -0.3 && dy < 1.9) {
        it.taken = true;
        it.m.visible = false;
        got.push(i);
      }
    });
    return got;
  }

  remaining() { return this.items.filter((i) => !i.taken).length; }

  dispose() { this.scene.remove(this.group); }
}
