// One room = one shared tower, one shared clock, and everyone climbing it.
// The server builds the same tower as the players (same seed), so it can check
// coin pickups, floors and finishes, and pays out coins and missions itself.
import { generateTower, B } from '../src/tower.js';
import { RoundProgress, roundSeconds, randomFloors, randomSeed, profileView } from '../src/rules.js';
import { SPEED_MULT } from '../src/shop.js';

const NEXT_ROUND_DELAY = 5;   // seconds from everyone finishing to the next tower
const MIN_SECONDS_PER_FLOOR = 4;
const MAX_STRIKES = 60;

export class Room {
  constructor(lobby, kind, code = null, max = 12) {
    this.lobby = lobby;
    this.kind = kind;     // 'public' | 'private' | 'solo'
    this.code = code;
    this.max = max;
    this.members = new Map(); // client id -> client
    this.roundId = 0;
    this.newRound();
  }

  get size() { return this.members.size; }
  get full() { return this.size >= this.max; }

  // ---------- Rounds ----------
  newRound() {
    this.roundId++;
    this.seed = randomSeed();
    this.floors = randomFloors();
    this.world = generateTower(this.seed, this.floors);
    this.finishBlock = this.world.path.find((p) => this.world.get(p.x, p.y, p.z) === B.FINISH);
    this.startedAt = Date.now();
    this.endsAt = this.startedAt + roundSeconds(this.floors) * 1000;
    this.nextAt = 0;
    for (const c of this.members.values()) this.startPlayer(c);
  }

  timeLeft() { return Math.max(0, (this.endsAt - Date.now()) / 1000); }

  startPlayer(c) {
    const s = this.world.spawn;
    c.play = {
      progress: new RoundProgress(c.profile, this.world, {
        allowTime: this.kind === 'solo',
        notify: (text) => c.send({ t: 'note', text }),
      }),
      pos: { x: s.x, y: s.y, z: s.z, yaw: this.world.spawnYaw, pitch: 0 },
      lastAt: Date.now(),
      budgetH: 4, budgetUp: 5,
      resetAllowed: false,
      strikes: 0,
      finishTime: null,
    };
    c.send({ t: 'round', id: this.roundId, seed: this.seed, floors: this.floors, timeLeft: this.timeLeft() });
    this.sendBoosts(c);
  }

  // ---------- Members ----------
  add(c) {
    this.members.set(c.id, c);
    c.room = this;
    c.send({ t: 'joined', kind: this.kind, code: this.code });
    this.startPlayer(c);
    this.sendRoster();
    this.sendBoard();
    if (this.kind !== 'solo') this.system(`${c.name} joined`, c);
  }

  remove(c) {
    if (!this.members.delete(c.id)) return;
    c.room = null;
    c.play = null;
    this.broadcast({ t: 'leave', id: c.id });
    this.sendRoster();
    this.sendBoard();
    if (this.kind !== 'solo') this.system(`${c.name} left`);
    this.checkAllFinished(); // the last climber leaving shouldn't keep the finishers waiting
  }

  // Once everyone in the room has reached the top, the round ends by itself after a short countdown.
  checkAllFinished() {
    if (this.nextAt || this.size === 0) return;
    const all = [...this.members.values()].every((m) => m.play && m.play.finishTime != null);
    if (!all || this.kind === 'solo') return; // solo players get the win screen and pick "Next tower" themselves
    this.nextAt = Date.now() + NEXT_ROUND_DELAY * 1000;
    this.broadcast({ t: 'roundEnding', seconds: NEXT_ROUND_DELAY });
    this.system(`Everyone made it! New tower in ${NEXT_ROUND_DELAY} seconds`);
  }

  broadcast(msg, except = null) {
    const data = JSON.stringify(msg);
    for (const m of this.members.values()) if (m !== except) m.sendRaw(data);
  }

  system(text, except = null) { this.broadcast({ t: 'chat', from: null, text }, except); }

  sendRoster() {
    this.broadcast({ t: 'roster', players: [...this.members.values()].map((m) => ({ id: m.id, name: m.name, skin: m.profile.skin })) });
  }

  sendBoosts(c) {
    c.send({ t: 'boosts', ...c.play.progress.boostView() });
  }

  sendProfile(c) {
    c.send({ t: 'profile', profile: profileView(c.profile) });
    c.saveProfile();
  }

  // Leaderboard: finishers by time first, then everyone else by highest floor.
  sendBoard() {
    const rows = [...this.members.values()].map((m) => ({
      id: m.id, name: m.name,
      floor: m.play ? m.play.progress.topFloor : 1,
      time: m.play ? m.play.finishTime : null,
    }));
    rows.sort((a, b) => {
      if (a.time != null || b.time != null) return (a.time ?? Infinity) - (b.time ?? Infinity);
      return b.floor - a.floor;
    });
    this.broadcast({ t: 'board', floors: this.floors, rows });
  }

  // ---------- Messages from players ----------
  handle(c, m) {
    const p = c.play;
    if (!p) return;
    switch (m.t) {
      case 'pos': return this.onPos(c, m);
      case 'coin': {
        const coin = this.world.coins[m.i];
        if (!coin) return;
        const d = Math.hypot(coin.x - p.pos.x, coin.y - 0.9 - p.pos.y, coin.z - p.pos.z);
        if (d > 2.5) return this.strike(c, 1);
        if (p.progress.coin(m.i)) this.sendProfile(c);
        return;
      }
      case 'jumps': {
        const n = Math.min(Number(m.n) | 0, 60); // 2 seconds' worth at most
        if (n > 0) { p.progress.jumps(n); this.sendProfile(c); }
        return;
      }
      case 'reset': // a death counts as a reset; pressing R to go back on purpose doesn't
        if (m.count !== false) p.progress.reset();
        p.resetAllowed = true;
        return;
      case 'shield':
        if (p.progress.useShield()) this.sendBoosts(c);
        return;
      case 'buy': {
        const err = p.progress.buy(String(m.id));
        if (err) return c.send({ t: 'error', text: err });
        if (m.id === 'time') { this.endsAt += 60_000; c.send({ t: 'addTime', seconds: 60 }); }
        this.sendBoosts(c);
        this.sendProfile(c);
        return;
      }
      case 'finish': return this.onFinish(c);
      case 'chat': return this.onChat(c, m);
      default: return;
    }
  }

  onPos(c, m) {
    const p = c.play;
    const x = Number(m.x), y = Number(m.y), z = Number(m.z);
    if (![x, y, z].every(Number.isFinite)) return;
    const now = Date.now();
    const dt = Math.min((now - p.lastAt) / 1000, 1);
    p.lastAt = now;

    // Movement budgets refill over time; a step bigger than the budget is a cheat or a lag spike.
    const speed = SPEED_MULT[p.progress.boosts.speed || 0];
    p.budgetH = Math.min(4, p.budgetH + (7.5 * speed + 2) * dt);
    p.budgetUp = Math.min(5, p.budgetUp + 16 * dt);

    const w = this.world;
    const inBounds = x > -20 && z > -20 && x < w.sx + 20 && z < w.sz + 20 && y > -20 && y < w.top + 30;
    const dh = Math.hypot(x - p.pos.x, z - p.pos.z);
    const du = Math.max(0, y - p.pos.y);

    let ok = inBounds && dh <= p.budgetH && du <= p.budgetUp;
    if (!ok && inBounds && p.resetAllowed && this.isCheckpoint(p, x, y, z)) ok = true; // teleport back to a checkpoint
    if (!ok) {
      this.strike(c, 1);
      c.send({ t: 'correct', ...p.pos });
      return;
    }
    if (p.resetAllowed && this.isCheckpoint(p, x, y, z)) p.resetAllowed = false;
    p.budgetH -= dh;
    p.budgetUp -= du;
    p.pos = { x, y, z, yaw: Number(m.yaw) || 0, pitch: Number(m.pitch) || 0 };

    // The server works out floors itself, from where the player is.
    const floor = Math.min(w.floorAt(y), w.floors + 1);
    if (p.progress.reachFloor(floor)) {
      this.sendProfile(c);
      this.sendBoard();
    }
  }

  isCheckpoint(p, x, y, z) {
    const top = Math.min(p.progress.topFloor, this.world.floorStarts.length);
    for (let i = 0; i < top; i++) {
      const s = this.world.floorStarts[i];
      if (Math.abs(s.x - x) < 0.6 && Math.abs(s.z - z) < 0.6 && Math.abs(s.y - y) < 0.6) return true;
    }
    return false;
  }

  onFinish(c) {
    const p = c.play;
    const f = this.finishBlock;
    if (!f || p.finishTime != null) return;
    const near = Math.abs(p.pos.x - (f.x + 0.5)) < 1.3 && Math.abs(p.pos.z - (f.z + 0.5)) < 1.3 && Math.abs(p.pos.y - (f.y + 1)) < 1.2;
    const elapsed = (Date.now() - this.startedAt) / 1000;
    if (!near || p.progress.topFloor < this.floors || elapsed < this.floors * MIN_SECONDS_PER_FLOOR) {
      this.strike(c, 10);
      return c.send({ t: 'error', text: "That finish didn't count" });
    }
    const r = p.progress.finish(elapsed, this.timeLeft());
    if (!r) return;
    p.finishTime = elapsed;
    c.send({ t: 'finished', time: elapsed, earned: p.progress.earned, best: r.best, resets: p.progress.resets });
    this.sendProfile(c);
    this.sendBoard();
    if (this.kind !== 'solo') this.system(`${c.name} reached the top in ${elapsed.toFixed(1)}s!`);
    this.checkAllFinished();
  }

  onChat(c, m) {
    if (this.kind === 'solo') return;
    const now = Date.now();
    if (now - (c.lastChat || 0) < 700) return c.send({ t: 'error', text: 'Slow down a little' });
    const text = String(m.text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 140);
    if (!text) return;
    c.lastChat = now;
    this.broadcast({ t: 'chat', from: c.name, id: c.id, text });
  }

  strike(c, n) {
    c.play.strikes += n;
    if (c.play.strikes > MAX_STRIKES) {
      c.send({ t: 'error', text: 'Removed from the room: too many invalid moves' });
      c.close();
    }
  }

  // ---------- Every server tick ----------
  tick(snapshot) {
    const now = Date.now();
    if (now >= this.endsAt || (this.nextAt && now >= this.nextAt)) {
      if (now >= this.endsAt && this.kind !== 'solo') this.system("Time's up! New tower");
      if (now >= this.endsAt) for (const m of this.members.values()) m.send({ t: 'toast', text: "Time's up! New tower" });
      this.newRound();
      this.sendBoard();
      return;
    }
    // Strikes slowly wear off, so one lag spike doesn't add up to a kick.
    for (const m of this.members.values()) if (m.play && m.play.strikes > 0) m.play.strikes -= 0.02;
    if (snapshot && this.size > 1) {
      const r = (v) => Math.round(v * 100) / 100;
      const p = [...this.members.values()].map((m) => [m.id, r(m.play.pos.x), r(m.play.pos.y), r(m.play.pos.z), r(m.play.pos.yaw), r(m.play.pos.pitch)]);
      this.broadcast({ t: 'snap', p });
    }
  }
}
