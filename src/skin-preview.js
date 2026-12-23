// The turning 3D model of your own character in the Skin tab. Drag to spin it.
import * as THREE from 'three';
import { buildCharacter } from './character.js';

export class SkinPreview {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'skin-canvas';
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight('#dfe9ff', '#4a3b2a', 1.6));
    const sun = new THREE.DirectionalLight('#fff3dc', 2.2);
    sun.position.set(-2, 4, -3);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight('#9cc7ff', 0.8);
    rim.position.set(3, 2, 3);
    this.scene.add(rim);

    // A grass block to stand on.
    const block = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 1.2), [
      new THREE.MeshLambertMaterial({ color: '#7a5a3a' }), new THREE.MeshLambertMaterial({ color: '#7a5a3a' }),
      new THREE.MeshLambertMaterial({ color: '#5fae3c' }), new THREE.MeshLambertMaterial({ color: '#6b4c30' }),
      new THREE.MeshLambertMaterial({ color: '#7a5a3a' }), new THREE.MeshLambertMaterial({ color: '#7a5a3a' }),
    ]);
    block.position.y = -0.15;
    this.scene.add(block);

    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    this.camera.position.set(0, 1.3, -5.4);
    this.camera.lookAt(0, 1.02, 0);

    this.spin = new THREE.Group();
    this.scene.add(this.spin);
    this.angle = -0.5;
    this.dragging = false;
    this.lastDrag = 0;
    this.running = false;

    this.canvas.addEventListener('pointerdown', (e) => { this.dragging = true; this.dragX = e.clientX; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.angle += (e.clientX - this.dragX) * 0.012;
      this.dragX = e.clientX;
      this.lastDrag = performance.now();
    });
    const stop = () => { this.dragging = false; };
    this.canvas.addEventListener('pointerup', stop);
    this.canvas.addEventListener('pointercancel', stop);
  }

  setSkin(skin) {
    if (this.char) { this.spin.remove(this.char.group); this.char.dispose(); }
    this.char = buildCharacter(skin);
    this.spin.add(this.char.group);
  }

  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now(), t = 0;
    const tick = (now) => {
      if (!this.running) return;
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      t += dt;
      // Spin slowly by itself unless the player has just been dragging it.
      if (!this.dragging && now - this.lastDrag > 1500) this.angle += dt * 0.6;
      this.spin.rotation.y = this.angle;
      if (this.char) {
        const s = Math.sin(t * 2) * 0.12; // a gentle idle sway
        this.char.armL.rotation.x = s; this.char.armR.rotation.x = -s;
        this.char.head.rotation.x = Math.sin(t * 0.7) * 0.08;
      }
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      if (w && h && (this.canvas.width !== Math.floor(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.floor(h * this.renderer.getPixelRatio()))) {
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
      }
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  stop() { this.running = false; }
}
