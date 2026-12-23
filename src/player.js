// First-person player: box collider against the voxel grid, Minecraft-style movement.
import { B, PAD_LAUNCH_V } from './tower.js';

const HALF_W = 0.3;      // player is 0.6 wide
const HEIGHT = 1.8;
const EYE = 1.62, EYE_CROUCH = 1.32;
const GRAVITY = 28;
const APEX_GRAVITY = 0.7; // gravity is softer near the top of a jump: a smoother, floatier arc
const JUMP_V = 8.6;      // about 1.37 blocks high
const WALK = 4.3, SPRINT = 5.6, SNEAK = 1.3; // blocks per second, close to Minecraft
const EPS = 1e-4;

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = { x: 0, y: 0, z: 0 };   // feet, centre of the box
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;
    this.onIce = false;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.crouching = false;
    this.sprinting = false;
    this.eye = EYE;
    this.autoJump = true;
    this.mods = { speed: 1, jump: 1, airJumps: 0 }; // set by boosts
    this.airJumps = 0;
    this.invuln = 0;         // seconds of immunity to kill blocks (shield)
    this.walkDist = 0;       // for view bobbing
    this.respawn();
  }

  // Back to the bottom, or to a checkpoint position if given.
  respawn(at) {
    const s = at || this.world.spawn;
    this.pos.x = s.x; this.pos.y = s.y; this.pos.z = s.z;
    this.vel.x = this.vel.y = this.vel.z = 0;
    if (!at) { this.yaw = this.world.spawnYaw; this.pitch = 0; }
  }

  // Does any block in this box pass `test(id)`? (Below the world counts as stone.)
  boxAny(x0, y0, z0, x1, y1, z1, test) {
    const w = this.world;
    for (let y = Math.floor(y0); y <= Math.floor(y1 - 1e-7); y++)
      for (let z = Math.floor(z0); z <= Math.floor(z1 - 1e-7); z++)
        for (let x = Math.floor(x0); x <= Math.floor(x1 - 1e-7); x++)
          if (test(y < 0 ? B.STONE : w.get(x, y, z))) return true;
    return false;
  }

  hitsSolid() {
    const p = this.pos;
    return this.boxAny(p.x - HALF_W, p.y, p.z - HALF_W, p.x + HALF_W, p.y + HEIGHT, p.z + HALF_W, (id) => id !== B.AIR);
  }

  under(test) {
    const p = this.pos;
    return this.boxAny(p.x - HALF_W, p.y - 0.08, p.z - HALF_W, p.x + HALF_W, p.y - 0.01, p.z + HALF_W, test);
  }

  hasSupport() { return this.under((id) => id !== B.AIR); }

  // Move along one axis; on collision snap flush against the block. Returns true if blocked.
  moveAxis(axis, d) {
    if (d === 0) return false;
    const p = this.pos;
    p[axis] += d;

    if (!this.hitsSolid()) {
      // Sneaking: refuse to walk off an edge.
      if (axis !== 'y' && this.crouching && this.onGround && !this.hasSupport()) {
        p[axis] -= d;
        this.vel[axis] = 0;
        return true;
      }
      return false;
    }

    if (axis === 'y') {
      p.y = d > 0 ? Math.floor(p.y + HEIGHT) - HEIGHT - EPS : Math.floor(p.y) + 1 + EPS;
    } else {
      p[axis] = d > 0 ? Math.floor(p[axis] + HALF_W) - HALF_W - EPS : Math.floor(p[axis] - HALF_W) + 1 + HALF_W + EPS;
    }
    return true;
  }

  // Auto-jump check: is the thing in front a single block we could stand on top of?
  canStepUp(wx, wz) {
    const p = this.pos, sx = p.x, sy = p.y, sz = p.z;
    p.y += 1.05;
    let ok = !this.hitsSolid();            // room above us
    if (ok) {
      p.x += wx * 0.3; p.z += wz * 0.3;
      ok = !this.hitsSolid();              // room on top of the step
    }
    p.x = sx; p.y = sy; p.z = sz;
    return ok;
  }

  update(dt, input) {
    const ev = { died: false, finished: false, jumped: false, landed: 0, bounced: false };

    this.crouching = input.crouch;
    // Touch joystick (analog) or keys (on/off).
    const stick = input.stick;
    this.sprinting = input.sprint && (stick ? input.ay > 0.4 : input.f) && !this.crouching;

    // Wish direction from the keys or joystick + where we're looking.
    const fwd = stick ? input.ay : (input.f ? 1 : 0) - (input.b ? 1 : 0);
    const str = stick ? input.ax : (input.r ? 1 : 0) - (input.l ? 1 : 0);
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let wx = -s * fwd + c * str, wz = -c * fwd - s * str;
    const len = Math.hypot(wx, wz);
    if (len > 0) { wx /= len; wz /= len; }
    // A small push on the joystick walks slowly (handy on beams); keys are always full speed.
    const push = stick ? Math.min(1, 0.35 + len * 0.75) : 1;

    const speed = (this.crouching ? SNEAK : (this.sprinting ? SPRINT : WALK) * this.mods.speed) * push;
    // Strong grip on ground (slippery on ice), some control in the air.
    const k = this.onGround ? (this.onIce ? 4.5 : 20) : len > 0 ? 7 : 1.2;
    const a = 1 - Math.exp(-k * dt);
    this.vel.x += (wx * speed - this.vel.x) * a;
    this.vel.z += (wz * speed - this.vel.z) * a;

    // Jumping: coyote time + input buffer, hold to keep jumping, optional air jumps.
    const pressed = input.jumpPressed;
    input.jumpPressed = false;
    if (pressed) this.jumpBuffer = 0.15;
    this.jumpBuffer -= dt;
    this.coyote = this.onGround ? 0.1 : this.coyote - dt;
    if (this.onGround) this.airJumps = this.mods.airJumps;
    const jumpV = JUMP_V * this.mods.jump;

    if ((this.jumpBuffer > 0 || input.jump) && this.coyote > 0) {
      this.vel.y = jumpV;
      this.jumpBuffer = 0;
      this.coyote = 0;
      this.onGround = false;
      ev.jumped = true;
    } else if (pressed && !this.onGround && this.airJumps > 0) {
      this.vel.y = jumpV * 0.92;
      this.airJumps--;
      this.jumpBuffer = 0;
      ev.jumped = true;
    }

    // Integrate in small steps so fast falls never tunnel through blocks.
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    let grounded = false, bumped = false, impact = 0;
    const wasGround = this.onGround;
    for (let i = 0; i < steps; i++) {
      const g = Math.abs(this.vel.y) < 2.2 && !wasGround ? GRAVITY * APEX_GRAVITY : GRAVITY;
      this.vel.y = Math.max(this.vel.y - g * h, -48);
      if (this.moveAxis('x', this.vel.x * h)) { this.vel.x = 0; bumped = true; }
      if (this.moveAxis('z', this.vel.z * h)) { this.vel.z = 0; bumped = true; }
      if (this.moveAxis('y', this.vel.y * h)) {
        if (this.vel.y < 0) { grounded = true; impact = Math.max(impact, -this.vel.y); }
        this.vel.y = 0;
      }
    }
    this.onGround = grounded;
    this.onIce = grounded && this.under((id) => id === B.ICE);
    if (grounded && !wasGround) ev.landed = impact;

    // Launch pad: landing on one throws you high into the air.
    if (grounded && this.under((id) => id === B.BOUNCE)) {
      this.vel.y = PAD_LAUNCH_V;
      this.onGround = false;
      this.coyote = 0;
      ev.bounced = true;
    }

    // Auto-jump: walked into a 1-block step while on the ground.
    if (this.autoJump && bumped && wasGround && this.onGround && len > 0 && !this.crouching && this.canStepUp(wx, wz)) {
      this.vel.y = JUMP_V;
      this.onGround = false;
      this.coyote = 0;
    }

    // View bobbing distance.
    if (this.onGround) this.walkDist += Math.hypot(this.vel.x, this.vel.z) * dt;

    // Eye height eases down while sneaking.
    const targetEye = this.crouching ? EYE_CROUCH : EYE;
    this.eye += (targetEye - this.eye) * (1 - Math.exp(-14 * dt));

    // Hazards. Standing on red, or bumping into red with your body, sends you back.
    this.invuln = Math.max(0, this.invuln - dt);
    const p = this.pos, m = 0.04;
    const isKill = (id) => id === B.KILL;
    const touched =
      this.under(isKill) ||
      this.boxAny(p.x - HALF_W - m, p.y + 0.02, p.z - HALF_W - m, p.x + HALF_W + m, p.y + HEIGHT + m, p.z + HALF_W + m, isKill);
    if (touched && this.invuln <= 0) ev.died = true;
    else if (this.onGround && this.under((id) => id === B.FINISH)) ev.finished = true;
    if (p.y < -10) ev.died = true;

    return ev;
  }
}
