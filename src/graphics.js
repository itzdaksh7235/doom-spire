// Rendering in the style of Minecraft shader packs:
// a sun with real-time shadows, a gradient sky with a glowing sun, blocky clouds, floating dust,
// and post effects (bloom, ACES tone mapping, colour grading, vignette, SMAA anti-aliasing).
// "Fast" quality turns off shadows, bloom, dust and anti-aliasing.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { mulberry32 } from './textures.js';

const SUN_DIR = new THREE.Vector3(0.55, 0.72, 0.42).normalize();
const HORIZON = new THREE.Color('#cfe0f2');
const ZENITH = new THREE.Color('#3f7fd6');

export class Graphics {
  constructor(canvas) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }));
    this.renderScale = 1;
    r.setPixelRatio(this.pixelRatio());
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    // The tower never moves, so the sun's shadow map is drawn once per tower, not every frame.
    r.shadowMap.autoUpdate = false;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(HORIZON.clone(), 70, 230);
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 1000);
    this.camera.rotation.order = 'YXZ';

    // Lights: warm sun + cool sky fill (the classic shader-pack palette).
    this.hemi = new THREE.HemisphereLight('#b4cfff', '#8a7660', 1.35);
    this.sun = new THREE.DirectionalLight('#ffe9c7', 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const sc = this.sun.shadow.camera;
    sc.left = -42; sc.right = 42; sc.top = 42; sc.bottom = -42; sc.near = 1; sc.far = 260;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.scene.add(this.makeSky());
    this.clouds = this.makeClouds();
    this.scene.add(this.clouds);
    this.dust = this.makeDust();
    this.scene.add(this.dust);

    // Distant grass so the world doesn't end at the edge of the map.
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshLambertMaterial({ color: '#5fae3c' }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = 0.9;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.makeComposer();
    this.quality = 'fancy';
    this.time = 0;
  }

  // Aim the sun and its shadow box at a newly built tower.
  setWorld(world) {
    const c = new THREE.Vector3(world.center.x, world.top / 2, world.center.z);
    this.sun.position.copy(c).addScaledVector(SUN_DIR, 120);
    this.sun.target.position.copy(c);
    const half = Math.max(30, world.top * 0.62 + 12);
    const sc = this.sun.shadow.camera;
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half;
    sc.updateProjectionMatrix();
    this.ground.position.x = world.center.x;
    this.ground.position.z = world.center.z;
    this.clouds.position.set(world.center.x, world.top + 30, world.center.z);
    this.dustBox = { x: world.center.x, z: world.center.z, w: 15, h: world.top };
    this.resetDust();
    this.renderer.shadowMap.needsUpdate = true;
  }

  setQuality(q) {
    this.quality = q;
    const fancy = q === 'fancy';
    this.sun.castShadow = fancy;
    this.dust.visible = fancy;
    this.renderer.shadowMap.needsUpdate = true;
    this.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
  }

  // Screen pixels are capped (a 4K or retina screen would otherwise render 4x the pixels),
  // then scaled by renderScale, which the game lowers automatically when frames get slow.
  pixelRatio() { return Math.min(window.devicePixelRatio, 1.25) * this.renderScale; }

  setRenderScale(s) {
    this.renderScale = Math.max(0.5, Math.min(1, s));
    this.renderer.setPixelRatio(this.pixelRatio());
    this.composer.setPixelRatio(this.pixelRatio());
    this.resize(window.innerWidth, window.innerHeight);
  }

  resize(w, h) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.composer.setSize(w, h);
    const pr = this.renderer.getPixelRatio();
    this.fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
  }

  render(dt) {
    this.time += dt;
    this.clouds.material.map.offset.x = (this.time * 0.0016) % 1;
    if (this.dust.visible) this.updateDust(dt);
    if (this.quality === 'fancy') this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  // ---------- Sky: vertical gradient, sun disc and halo, warm horizon glow ----------
  makeSky() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sunDir: { value: SUN_DIR },
        horizon: { value: HORIZON },
        zenith: { value: ZENITH },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sunDir, horizon, zenith;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          vec3 col = mix(horizon, zenith, pow(h, 0.55));
          float s = max(dot(d, sunDir), 0.0);
          col += vec3(1.0, 0.75, 0.45) * pow(s, 6.0) * 0.35;  // warm haze around the sun
          col += vec3(1.0, 0.9, 0.7) * pow(s, 64.0) * 1.2;    // halo
          col += vec3(4.0, 3.6, 3.0) * smoothstep(0.9993, 0.9997, s); // sun disc (bright: blooms)
          col = mix(col, horizon * 0.92, smoothstep(0.0, -0.25, d.y)); // below horizon
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), mat);
    sky.frustumCulled = false;
    sky.renderOrder = -1;
    return sky;
  }

  // ---------- Blocky clouds: a pixelated noise texture on a high plane ----------
  makeClouds() {
    const N = 64;
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const ctx = c.getContext('2d');
    const rnd = mulberry32(42);
    // Random blobs, then threshold into hard-edged "Minecraft" cloud cells.
    const grid = new Float32Array(N * N);
    for (let b = 0; b < 70; b++) {
      const bx = rnd() * N, by = rnd() * N, br = 2 + rnd() * 5;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        let dx = Math.abs(x - bx), dy = Math.abs(y - by);
        dx = Math.min(dx, N - dx); dy = Math.min(dy, N - dy); // wrap so it tiles
        grid[y * N + x] += Math.max(0, 1 - Math.hypot(dx, dy * 1.6) / br);
      }
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (grid[y * N + x] > 0.55) { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, 1, 1); }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, color: new THREE.Color(1.15, 1.15, 1.15), transparent: true, opacity: 0.85,
      side: THREE.DoubleSide, depthWrite: false, alphaTest: 0.5,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), mat);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }

  // ---------- Dust motes floating in the sun ----------
  makeDust() {
    const COUNT = 260;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(COUNT * 3), 3));
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d').createRadialGradient(8, 8, 0, 8, 8, 8);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    const ctx = c.getContext('2d');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 16, 16);
    const mat = new THREE.PointsMaterial({
      size: 0.07, map: new THREE.CanvasTexture(c), color: new THREE.Color(1.6, 1.35, 1.0),
      transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.dustSeeds = new Float32Array(COUNT * 3).map(() => Math.random());
    return pts;
  }

  resetDust() {
    const pos = this.dust.geometry.attributes.position.array;
    const { x, z, w, h } = this.dustBox;
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = x + (Math.random() - 0.5) * w;
      pos[i + 1] = 1 + Math.random() * h;
      pos[i + 2] = z + (Math.random() - 0.5) * w;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
  }

  updateDust(dt) {
    const pos = this.dust.geometry.attributes.position.array, s = this.dustSeeds, t = this.time;
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] += Math.sin(t * 0.3 + s[i] * 40) * 0.08 * dt;
      pos[i + 1] += (Math.sin(t * 0.2 + s[i + 1] * 30) * 0.05 + 0.02) * dt;
      pos[i + 2] += Math.cos(t * 0.25 + s[i + 2] * 50) * 0.08 * dt;
      if (pos[i + 1] > 1 + this.dustBox.h) pos[i + 1] = 1;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
  }

  // ---------- Post-processing chain ----------
  makeComposer() {
    const r = this.renderer;
    const size = r.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(r);
    this.composer.setPixelRatio(r.getPixelRatio());
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.45, 0.55, 0.9);
    // Glow is soft anyway, so blur it at half resolution (about 4x cheaper).
    const bloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSetSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // Colour grade: a bit more saturation and contrast, warm highlights, soft vignette.
    this.composer.addPass(new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(vec3(l), c, 1.18);                       // saturation
          c = (c - 0.5) * 1.06 + 0.5;                      // contrast
          c *= mix(vec3(0.96, 0.98, 1.04), vec3(1.04, 1.0, 0.94), l); // cool shadows, warm highlights
          float v = smoothstep(1.25, 0.35, length(vUv - 0.5) * 1.6);
          c *= mix(0.72, 1.0, v);                          // vignette
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }`,
    }));

    // FXAA: a single cheap pass that smooths jagged block edges.
    this.fxaa = new ShaderPass(FXAAShader);
    this.composer.addPass(this.fxaa);
  }
}
