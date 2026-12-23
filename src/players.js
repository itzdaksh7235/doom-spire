// Other players: blocky characters with name tags. Positions arrive ~15 times a second;
// we draw each player slightly in the past and blend between updates so they move smoothly.
import * as THREE from 'three';
import { buildCharacter } from './character.js';

const RENDER_DELAY = 130; // ms behind real time, so there are always two updates to blend between

function nameTag(name) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 30px Silkscreen, monospace';
  const w = Math.min(248, g.measureText(name).width + 28);
  g.fillStyle = 'rgba(10,12,18,0.7)';
  g.fillRect((256 - w) / 2, 8, w, 48);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(name, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // Drawn on top of everything, so you can find your friends through walls (like most multiplayer games).
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
  s.renderOrder = 999;
  s.scale.set(1.6, 0.4, 1);
  s.position.y = 2.15;
  return s;
}

class Avatar {
  constructor(name, skin) {
    this.group = new THREE.Group();
    this.buf = [];
    this.phase = 0;
    this.name = name;
    this.tag = nameTag(name);
    this.group.add(this.tag);
    this.setSkin(skin, true);
  }

  // Rebuilds the body when the player changes their skin.
  setSkin(skin, force = false) {
    const key = JSON.stringify(skin || {});
    if (!force && key === this.skinKey) return;
    this.skinKey = key;
    if (this.body) { this.group.remove(this.body.group); this.body.dispose(); }
    this.body = buildCharacter(skin);
    this.group.add(this.body.group);
    Object.assign(this, { head: this.body.head, legL: this.body.legL, legR: this.body.legR, armL: this.body.armL, armR: this.body.armR });
  }

  setName(name) {
    if (name === this.name) return;
    this.group.remove(this.tag);
    this.tag.material.map.dispose();
    this.tag.material.dispose();
    this.tag = nameTag(name);
    this.group.add(this.tag);
    this.name = name;
  }

  dispose() {
    this.body.dispose();
    this.tag.material.map.dispose();
    this.tag.material.dispose();
  }
}

const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export class RemotePlayers {
  constructor(scene) {
    this.scene = scene;
    this.avatars = new Map();
    this.info = new Map(); // id -> { name, skin }
  }

  get(id) {
    let a = this.avatars.get(id);
    if (!a) {
      const info = this.info.get(id) || { name: '...', skin: null };
      a = new Avatar(info.name, info.skin);
      this.avatars.set(id, a);
      this.scene.add(a.group);
    }
    return a;
  }

  roster(players, myId) {
    this.info = new Map(players.map((p) => [p.id, { name: p.name, skin: p.skin }]));
    for (const [id, a] of this.avatars) {
      const info = this.info.get(id);
      if (!info) { this.remove(id); continue; }
      a.setName(info.name);
      a.setSkin(info.skin);
    }
    this.myId = myId;
  }

  push(list, myId) {
    const t = performance.now();
    for (const [id, x, y, z, yaw, pitch] of list) {
      if (id === myId) continue;
      const a = this.get(id);
      a.buf.push({ t, x, y, z, yaw, pitch });
      if (a.buf.length > 30) a.buf.shift();
    }
  }

  remove(id) {
    const a = this.avatars.get(id);
    if (!a) return;
    this.scene.remove(a.group);
    a.dispose();
    this.avatars.delete(id);
  }

  clear() { for (const id of [...this.avatars.keys()]) this.remove(id); }

  update(dt) {
    const rt = performance.now() - RENDER_DELAY;
    for (const a of this.avatars.values()) {
      const b = a.buf;
      if (!b.length) continue;
      // Find the two updates either side of the render time and blend.
      let s0 = b[0], s1 = b[b.length - 1];
      for (let i = 0; i < b.length - 1; i++) {
        if (b[i].t <= rt && b[i + 1].t >= rt) { s0 = b[i]; s1 = b[i + 1]; break; }
      }
      const span = s1.t - s0.t;
      const k = span > 0 ? Math.min(1, Math.max(0, (rt - s0.t) / span)) : 1;
      const x = s0.x + (s1.x - s0.x) * k, y = s0.y + (s1.y - s0.y) * k, z = s0.z + (s1.z - s0.z) * k;

      // Big jumps (respawn, new tower) snap instead of sliding across the map.
      const g = a.group;
      if (Math.hypot(x - g.position.x, y - g.position.y, z - g.position.z) > 4) g.position.set(x, y, z);
      const speed = Math.hypot(x - g.position.x, z - g.position.z) / Math.max(dt, 1e-3);
      g.position.set(x, y, z);
      g.rotation.y = lerpAngle(s0.yaw, s1.yaw, k);
      a.head.rotation.x = s0.pitch + (s1.pitch - s0.pitch) * k;

      // Walk cycle: swing arms and legs with speed.
      const swing = Math.min(speed / 5, 1);
      a.phase += dt * (4 + speed * 1.6) * (swing > 0.05 ? 1 : 0);
      const s = Math.sin(a.phase) * 0.8 * swing;
      a.legL.rotation.x = s; a.legR.rotation.x = -s;
      a.armL.rotation.x = -s; a.armR.rotation.x = s;
    }
  }
}
