// On-screen controls for phones and tablets.
// Left side: a joystick that appears under your thumb (push it to the edge to sprint).
// Right side: drag to look around. Buttons for jump, crouch, checkpoint and the menus.
const STICK_RADIUS = 56;   // px the knob can travel from the centre
const SPRINT_AT = 0.92;    // push this far (0-1) to sprint
const DEAD_ZONE = 0.12;

export class TouchControls {
  // input: the shared input object the player reads
  // actions: { look(dx, dy), pause(), checkpoint(), open(name), chat() }
  constructor(input, actions) {
    this.input = input;
    this.actions = actions;
    this.stickId = null;
    this.lookId = null;
    this.crouchOn = false;

    const el = document.createElement('div');
    el.id = 'touch';
    el.hidden = true;
    el.innerHTML = `
      <div class="t-stick" hidden><i></i></div>
      <button class="t-btn t-pause" data-t="pause" aria-label="Pause">❚❚</button>
      <div class="t-side">
        <button class="t-btn" data-t="shop" aria-label="Shop">🛒</button>
        <button class="t-btn" data-t="missions" aria-label="Missions">★</button>
        <button class="t-btn" data-t="players" aria-label="Players">👥</button>
        <button class="t-btn t-chat" data-t="chat" aria-label="Chat" hidden>💬</button>
      </div>
      <button class="t-btn t-check" data-t="checkpoint" aria-label="Back to checkpoint">⟲</button>
      <button class="t-btn t-crouch" data-t="crouch" aria-label="Crouch">⇩</button>
      <button class="t-btn t-jump" data-t="jump" aria-label="Jump">⇧</button>`;
    document.body.appendChild(el);
    this.el = el;
    this.stick = el.querySelector('.t-stick');
    this.knob = this.stick.querySelector('i');
    this.crouchBtn = el.querySelector('.t-crouch');
    this.chatBtn = el.querySelector('.t-chat');

    const opts = { passive: false };
    el.addEventListener('touchstart', (e) => this.start(e), opts);
    el.addEventListener('touchmove', (e) => this.move(e), opts);
    el.addEventListener('touchend', (e) => this.end(e), opts);
    el.addEventListener('touchcancel', (e) => this.end(e), opts);
  }

  show(on) {
    this.el.hidden = !on;
    if (!on) this.release();
  }

  setChat(on) { this.chatBtn.hidden = !on; }

  start(e) {
    e.preventDefault(); // no scrolling, zooming or fake mouse clicks
    for (const t of e.changedTouches) {
      const btn = t.target.closest && t.target.closest('[data-t]');
      if (btn) { this.press(btn, t); continue; }
      if (t.clientX < window.innerWidth * 0.45) {
        if (this.stickId !== null) continue;
        this.stickId = t.identifier;
        this.ox = t.clientX; this.oy = t.clientY;
        this.stick.style.left = `${this.ox}px`;
        this.stick.style.top = `${this.oy}px`;
        this.stick.hidden = false;
        this.setStick(0, 0);
      } else if (this.lookId === null) {
        this.lookId = t.identifier;
        this.lx = t.clientX; this.ly = t.clientY;
      }
    }
  }

  move(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === this.stickId) {
        let dx = t.clientX - this.ox, dy = t.clientY - this.oy;
        const d = Math.hypot(dx, dy);
        if (d > STICK_RADIUS) { dx *= STICK_RADIUS / d; dy *= STICK_RADIUS / d; }
        this.setStick(dx, dy);
      } else if (t.identifier === this.lookId) {
        this.actions.look(t.clientX - this.lx, t.clientY - this.ly);
        this.lx = t.clientX; this.ly = t.clientY;
      } else if (t.identifier === this.jumpId) {
        // Sliding off the jump button onto the screen turns into looking, like most mobile games.
        this.actions.look(t.clientX - this.jx, t.clientY - this.jy);
        this.jx = t.clientX; this.jy = t.clientY;
      }
    }
  }

  end(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === this.stickId) {
        this.stickId = null;
        this.stick.hidden = true;
        this.setStick(0, 0);
      } else if (t.identifier === this.lookId) {
        this.lookId = null;
      } else if (t.identifier === this.jumpId) {
        this.jumpId = null;
        this.input.jump = false;
        this.el.querySelector('.t-jump').classList.remove('down');
      }
    }
  }

  setStick(dx, dy) {
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    let x = dx / STICK_RADIUS, y = -dy / STICK_RADIUS; // up on screen = forward
    const mag = Math.hypot(x, y);
    if (mag < DEAD_ZONE) { x = 0; y = 0; }
    const inp = this.input;
    inp.stick = mag >= DEAD_ZONE;
    inp.ax = x;
    inp.ay = y;
    inp.sprint = mag >= SPRINT_AT && y > 0.4;
  }

  press(btn, t) {
    const what = btn.dataset.t;
    if (what === 'jump') {
      this.jumpId = t.identifier;
      this.jx = t.clientX; this.jy = t.clientY;
      this.input.jumpPressed = true;
      this.input.jump = true;
      btn.classList.add('down');
      return;
    }
    if (what === 'crouch') {
      this.crouchOn = !this.crouchOn;
      this.input.crouch = this.crouchOn;
      this.crouchBtn.classList.toggle('on', this.crouchOn);
      return;
    }
    this.release();
    if (what === 'pause') this.actions.pause();
    else if (what === 'checkpoint') this.actions.checkpoint();
    else if (what === 'chat') this.actions.chat();
    else this.actions.open(what);
  }

  // Let go of everything (opening a menu, pausing, losing focus).
  release() {
    this.stickId = this.lookId = this.jumpId = null;
    this.stick.hidden = true;
    this.setStick(0, 0);
    this.input.jump = false;
    this.input.sprint = false;
    this.crouchOn = false;
    this.input.crouch = false;
    this.crouchBtn.classList.remove('on');
    this.el.querySelector('.t-jump').classList.remove('down');
  }
}
