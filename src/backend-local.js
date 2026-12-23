// Offline play: rounds, coins and missions handled in the browser, saved in localStorage.
// It has the same methods and events as NetBackend (net.js), so the game code doesn't care which one it talks to.
import { RoundProgress, profileView, claimMission, randomFloors, randomSeed, roundSeconds } from './rules.js';

export class LocalBackend {
  constructor(save, markDirty) {
    this.save = save;           // the localStorage save (coins, missions, best, settings)
    this.markDirty = markDirty;
    this.online = false;
    this.kind = 'solo';
    this.progress = null;
    this.onEvent = () => {};
  }

  get profile() { return profileView({ ...this.save, name: this.save.settings.name || 'You' }); }
  get boosts() { return this.progress ? this.progress.boostView() : { levels: {}, shield: 0 }; }
  get inRound() { return !!this.progress; }

  emit(type, data) { this.onEvent(type, data); }
  changed() { this.markDirty(); this.emit('profile'); }

  start() {
    this.emit('joined', { kind: 'solo' });
    this.newRound();
  }

  newRound() {
    const floors = randomFloors();
    this.progress = null;
    this.emit('round', { seed: randomSeed(), floors, timeLeft: roundSeconds(floors) });
  }

  // Called by the game once it has built the tower for the current round.
  attachWorld(world) {
    this.progress = new RoundProgress(this.save, world, { allowTime: true, notify: (t) => this.emit('note', t) });
    this.emit('boosts');
  }

  leave() { this.progress = null; }

  floor(f) { if (this.progress?.reachFloor(f)) this.changed(); }
  coin(i) { if (this.progress?.coin(i)) this.changed(); }
  jumps(n) { if (this.progress) { this.progress.jumps(n); this.markDirty(); } }
  reset(count = true) { if (count) this.progress?.reset(); }
  pos() {}
  posNow() {}
  shieldUsed() { if (this.progress?.useShield()) this.emit('boosts'); }
  timeUp() { this.emit('toast', "Time's up! New tower"); this.newRound(); }

  finish({ elapsed, timeLeft }) {
    const r = this.progress?.finish(elapsed, timeLeft);
    if (!r) return;
    this.changed();
    this.emit('finished', { time: elapsed, earned: this.progress.earned, best: r.best, resets: this.progress.resets });
  }

  buy(id) {
    if (!this.progress) return this.emit('error', 'Start a game to buy boosts');
    const err = this.progress.buy(id);
    if (err) return this.emit('error', err);
    if (id === 'time') this.emit('addTime', 60);
    this.emit('boosts');
    this.changed();
  }

  claim(id) {
    const paid = claimMission(this.save, id);
    if (paid) { this.emit('note', `+${paid} coins`); this.changed(); }
  }

  chat() {}
  setSkin() {}
  social() {}
  friend() {}
  setName(name) { this.save.settings.name = name; this.markDirty(); }
}
