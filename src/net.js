// Online play: talks to the game server over a WebSocket.
// The server owns rounds, coins, missions and boosts; this class sends what the player does
// and turns the server's messages into events for the game.
const TOKEN_KEY = 'doomspire.token';
const POS_INTERVAL = 1000 / 15; // send our position 15 times a second

export class NetBackend {
  constructor() {
    this.online = false;
    this.ws = null;
    this.id = null;
    this.kind = null;       // 'public' | 'private' | 'solo' once in a room
    this.code = null;       // private room code
    this.profileData = null;
    this.boostData = { levels: {}, shield: 0 };
    this.onEvent = () => {};
    this.lastPos = 0;
    this.jumpBatch = 0;
    this.playersOnline = 0;
    setInterval(() => this.flushJumps(), 2000);
  }

  get profile() { return this.profileData; }
  get boosts() { return this.boostData; }
  get inRound() { return !!this.kind; }

  emit(type, data) { this.onEvent(type, data); }

  // Resolves true once the server has said hello back, false if there's no server.
  connect(name, skin) {
    return new Promise((resolve) => {
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      let ws, done = false;
      const finish = (ok) => { if (!done) { done = true; clearTimeout(timer); resolve(ok); } };
      const timer = setTimeout(() => { finish(false); try { ws.close(); } catch { /* ignore */ } }, 3000);
      try { ws = new WebSocket(url); } catch { finish(false); return; }
      this.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', token: localStorage.getItem(TOKEN_KEY), name, skin }));
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === 'welcome') {
          this.online = true;
          this.id = m.id;
          this.profileData = m.profile;
          this.playersOnline = m.online;
          localStorage.setItem(TOKEN_KEY, m.token);
          finish(true);
        }
        this.handle(m);
      };
      ws.onclose = () => {
        const was = this.online;
        this.online = false;
        this.kind = null;
        finish(false);
        if (was) this.emit('disconnected');
      };
      ws.onerror = () => {};
    });
  }

  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }

  handle(m) {
    switch (m.t) {
      case 'profile': this.profileData = m.profile; this.emit('profile'); break;
      case 'boosts': this.boostData = { levels: m.levels, shield: m.shield }; this.emit('boosts'); break;
      case 'joined': this.kind = m.kind; this.code = m.code; this.emit('joined', m); break;
      case 'round': this.emit('round', m); break;
      case 'snap': this.emit('snap', m.p); break;
      case 'roster': this.emit('roster', m.players); break;
      case 'leave': this.emit('leave', m.id); break;
      case 'board': this.emit('board', m); break;
      case 'chat': this.emit('chat', m); break;
      case 'social': this.emit('social', m); break;
      case 'account': this.emit('account', m.text); break;
      case 'login':
        // Logged in: become that profile. Reloading is the simplest clean switch.
        localStorage.setItem(TOKEN_KEY, m.token);
        location.reload();
        break;
      case 'note': this.emit('note', m.text); break;
      case 'toast': this.emit('toast', m.text); break;
      case 'error': this.emit('error', m.text); if (m.join) this.emit('joinFailed'); break;
      case 'finished': this.emit('finished', m); break;
      case 'addTime': this.emit('addTime', m.seconds); break;
      case 'roundEnding': this.emit('roundEnding', m.seconds); break;
      case 'correct': this.emit('correct', m); break;
      case 'online': this.playersOnline = m.count; this.emit('online', m.count); break;
      default: break;
    }
  }

  // mode: 'public' | 'create' | 'code' | 'solo'
  start(mode, code) { this.send({ t: 'join', mode, code }); }
  leave() { this.flushJumps(); this.send({ t: 'leave' }); this.kind = null; this.code = null; }
  attachWorld() {}

  pos(p) {
    const now = performance.now();
    if (now - this.lastPos < POS_INTERVAL) return;
    this.lastPos = now;
    const r = (v) => Math.round(v * 100) / 100;
    this.send({ t: 'pos', x: r(p.x), y: r(p.y), z: r(p.z), yaw: r(p.yaw), pitch: r(p.pitch) });
  }
  // Positions go out on a timer, so force one out right away after a teleport.
  posNow(p) { this.lastPos = 0; this.pos(p); }

  floor() {} // the server works out floors from our position
  coin(i) { this.send({ t: 'coin', i }); }
  jumps(n) { this.jumpBatch += n; }
  flushJumps() { if (this.jumpBatch > 0) { this.send({ t: 'jumps', n: this.jumpBatch }); this.jumpBatch = 0; } }
  reset(count = true) { this.send({ t: 'reset', count }); }
  shieldUsed() { this.boostData.shield = Math.max(0, this.boostData.shield - 1); this.send({ t: 'shield' }); this.emit('boosts'); }
  timeUp() {} // the server starts the next round for everyone
  finish() { this.flushJumps(); this.send({ t: 'finish' }); }
  buy(id) { this.send({ t: 'buy', id }); }
  claim(id) { this.send({ t: 'claim', id }); }
  chat(text) { this.send({ t: 'chat', text }); }
  social() { this.send({ t: 'social' }); }
  register(username, password) { this.send({ t: 'register', username, password }); }
  login(username, password) { this.send({ t: 'login', username, password }); }
  // Forget this device's login; next visit starts as a fresh guest.
  logout() { localStorage.removeItem(TOKEN_KEY); location.reload(); }
  friend(action, pid) { this.send({ t: 'friend', action, pid }); }
  setName(name) { this.send({ t: 'name', name }); }
  // Skin clicks come quickly while choosing, so only send the last one.
  setSkin(skin) {
    clearTimeout(this.skinTimer);
    this.skinTimer = setTimeout(() => this.send({ t: 'skin', skin }), 400);
  }
}
