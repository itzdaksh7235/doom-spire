// Builds a blocky character from a skin (see skins.js). Used for other players and the skin preview.
// The character stands with its feet at y=0 and faces -z, like the camera.
import * as THREE from 'three';
import { resolveSkin } from './skins.js';

const darker = (hex, k = 0.7) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();

export function buildCharacter(skinData) {
  const s = resolveSkin(skinData);
  const mats = new Map();
  const mat = (color) => {
    let m = mats.get(color);
    if (!m) { m = new THREE.MeshLambertMaterial({ color }); mats.set(color, m); }
    return m;
  };
  const box = (parent, w, h, d, color, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };

  const group = new THREE.Group();
  const slim = s.girl;
  const bodyW = slim ? 0.46 : 0.5;
  const armW = slim ? 0.16 : 0.2;
  const armX = bodyW / 2 + armW / 2 + 0.01;
  const legX = slim ? 0.115 : 0.125;

  // ---------- Legs (swing from the hips) ----------
  const leg = (x) => {
    const p = new THREE.Group();
    p.position.set(x, 0.75, 0);
    box(p, 0.25, 0.12, 0.27, s.shoes, 0, -0.69, -0.01);
    if (s.bottom === 'Trousers') box(p, 0.24, 0.63, 0.24, s.bottomColor, 0, -0.315, 0);
    else if (s.bottom === 'Shorts') {
      box(p, 0.24, 0.3, 0.24, s.bottomColor, 0, -0.15, 0);
      box(p, 0.22, 0.33, 0.22, s.tone, 0, -0.465, 0);
    } else box(p, 0.22, 0.63, 0.22, s.tone, 0, -0.315, 0); // skirt: bare legs
    group.add(p);
    return p;
  };
  const legL = leg(-legX), legR = leg(legX);
  if (s.bottom === 'Skirt') box(group, bodyW + 0.08, 0.3, 0.36, s.bottomColor, 0, 0.78, 0);

  // ---------- Body ----------
  const top = s.topColor;
  box(group, bodyW, 0.72, 0.28, top, 0, 1.11, 0);
  if (s.top === 'Hoodie') {
    box(group, 0.3, 0.14, 0.02, darker(top), 0, 0.9, -0.15);              // front pocket
    box(group, 0.4, 0.14, 0.12, darker(top, 0.85), 0, 1.5, 0.17);          // hood resting on the back
    for (const x of [-0.07, 0.07]) box(group, 0.03, 0.16, 0.02, '#f4f1ea', x, 1.34, -0.15); // strings
  } else if (s.top === 'Jacket') {
    box(group, 0.12, 0.72, 0.02, '#f4f1ea', 0, 1.11, -0.142);              // shirt under the open jacket
    box(group, bodyW + 0.02, 0.06, 0.3, darker(top), 0, 1.44, 0);          // collar
  } else if (s.top === 'Striped') {
    for (const y of [0.92, 1.08, 1.24]) box(group, bodyW + 0.006, 0.06, 0.286, '#f4f1ea', 0, y, 0);
  }

  // ---------- Arms (swing from the shoulders) ----------
  const sleeves = s.top === 'Hoodie' || s.top === 'Jacket' ? 'long' : s.top === 'Tank top' ? 'none' : 'short';
  const arm = (x) => {
    const p = new THREE.Group();
    p.position.set(x, 1.45, 0);
    if (sleeves === 'long') {
      box(p, armW, 0.58, 0.2, top, 0, -0.24, 0);
      box(p, armW - 0.01, 0.12, 0.19, s.tone, 0, -0.59, 0);
    } else if (sleeves === 'short') {
      box(p, armW + 0.01, 0.25, 0.21, top, 0, -0.075, 0);
      box(p, armW, 0.45, 0.2, s.tone, 0, -0.425, 0);
    } else box(p, armW, 0.7, 0.2, s.tone, 0, -0.3, 0);
    group.add(p);
    return p;
  };
  const armL = arm(-armX), armR = arm(armX);

  // ---------- Head (turns to look up and down) ----------
  const head = new THREE.Group();
  head.position.y = 1.47;
  group.add(head);
  box(head, 0.44, 0.44, 0.44, s.tone, 0, 0.22, 0);
  for (const sx of [-1, 1]) {
    box(head, 0.1, 0.07, 0.02, '#f4f1ea', sx * 0.1, 0.22, -0.222);
    box(head, 0.05, 0.07, 0.02, s.eyes, sx * 0.075, 0.22, -0.226);
    if (slim) box(head, 0.11, 0.025, 0.02, '#1d1a1a', sx * 0.1, 0.27, -0.224); // lashes
  }
  box(head, 0.12, 0.03, 0.02, slim ? '#c2566b' : darker(s.tone, 0.6), 0, 0.1, -0.222);

  // Hair
  const hc = s.hairColor;
  const capHair = () => {
    box(head, 0.48, 0.1, 0.48, hc, 0, 0.47, 0);
    box(head, 0.48, 0.3, 0.06, hc, 0, 0.32, 0.23);
    for (const sx of [-1, 1]) box(head, 0.04, 0.16, 0.48, hc, sx * 0.23, 0.36, 0);
    box(head, 0.48, 0.06, 0.04, hc, 0, 0.4, -0.23);
  };
  switch (s.hair) {
    case 'Short': capHair(); break;
    case 'Spiky':
      capHair();
      for (const [x, z] of [[-0.14, -0.1], [0.12, -0.12], [0, 0.02], [-0.12, 0.14], [0.14, 0.12]]) box(head, 0.11, 0.12, 0.11, hc, x, 0.56, z);
      break;
    case 'Long':
      capHair();
      box(head, 0.48, 0.62, 0.06, hc, 0, 0.16, 0.23);
      for (const sx of [-1, 1]) box(head, 0.04, 0.36, 0.3, hc, sx * 0.23, 0.26, 0.08);
      break;
    case 'Ponytail':
      capHair();
      box(head, 0.06, 0.06, 0.06, s.topColor, 0, 0.36, 0.28);
      box(head, 0.12, 0.38, 0.12, hc, 0, 0.12, 0.3);
      break;
    case 'Bun':
      capHair();
      box(head, 0.2, 0.18, 0.2, hc, 0, 0.56, 0.12);
      break;
    case 'Mohawk':
      box(head, 0.1, 0.16, 0.46, hc, 0, 0.5, 0);
      break;
    default: break; // bald
  }

  // Hat
  const hat = s.hatColor;
  switch (s.hat) {
    case 'Cap':
      box(head, 0.5, 0.14, 0.5, hat, 0, 0.5, 0);
      box(head, 0.46, 0.03, 0.2, darker(hat), 0, 0.445, -0.32);
      break;
    case 'Beanie':
      box(head, 0.5, 0.2, 0.5, hat, 0, 0.5, 0);
      box(head, 0.52, 0.08, 0.52, darker(hat), 0, 0.4, 0);
      box(head, 0.11, 0.11, 0.11, '#f4f1ea', 0, 0.65, 0);
      break;
    case 'Headband':
      box(head, 0.49, 0.07, 0.49, hat, 0, 0.37, 0);
      break;
    case 'Crown':
      box(head, 0.5, 0.1, 0.5, hat, 0, 0.5, 0);
      for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2], [0, -0.2]]) box(head, 0.08, 0.1, 0.08, hat, x, 0.6, z);
      box(head, 0.07, 0.07, 0.02, '#d63a2f', 0, 0.5, -0.255); // gem
      break;
    case 'Horns':
      for (const sx of [-1, 1]) {
        const h = box(head, 0.08, 0.18, 0.08, hat, sx * 0.17, 0.5, -0.04);
        h.rotation.z = -sx * 0.35;
        box(head, 0.05, 0.08, 0.05, '#f4f1ea', sx * 0.21, 0.6, -0.04).rotation.z = -sx * 0.35;
      }
      break;
    default: break;
  }

  const dispose = () => {
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const m of mats.values()) m.dispose();
  };
  return { group, head, legL, legR, armL, armR, dispose };
}
