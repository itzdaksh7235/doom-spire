// Game rules shared by the offline game and the multiplayer server, so both always agree:
// how many coins things are worth, how missions progress, and how boosts are bought.
// No DOM and no three.js in here, so Node can run it too.
import { Missions } from './missions.js';
import { boostById } from './shop.js';

export const RULES = {
  SECONDS_PER_FLOOR: 35,
  BASE_SECONDS: 60,
  COIN_VALUE: 2,
  FLOOR_REWARD: 5,
  CLEAR_REWARD: 50,
  START_COINS: 50,
};

export const roundSeconds = (floors) => floors * RULES.SECONDS_PER_FLOOR + RULES.BASE_SECONDS;
export const randomFloors = () => 4 + Math.floor(Math.random() * 4); // 4-7
export const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

export function blankProfile(name = 'Player') {
  return { name, coins: RULES.START_COINS, best: null, missions: {} };
}

// What the menus need to show about a profile.
export function profileView(profile) {
  return {
    name: profile.name,
    coins: profile.coins,
    best: profile.best,
    pid: profile.pid || null,
    username: profile.account?.username || null, // set once the guest has made an account
    skin: profile.skin || null,
    requests: (profile.requestsIn || []).length, // friend requests waiting
    missions: new Missions(profile, () => {}).list(),
  };
}

// Pays out a finished mission. Returns the coins paid (0 if it wasn't finished).
export function claimMission(profile, id) {
  const paid = new Missions(profile, () => {}).claim(id);
  profile.coins += paid;
  return paid;
}

// One player's progress through one tower.
export class RoundProgress {
  constructor(profile, world, { allowTime = true, notify = () => {} } = {}) {
    this.profile = profile;
    this.world = world;
    this.allowTime = allowTime;
    this.missions = new Missions(profile, (m, text) => notify(`Mission done: ${text}`));
    this.topFloor = 1;
    this.resets = 0;
    this.earned = 0;
    this.taken = new Set(); // coin indexes already picked up
    this.boosts = {};       // boost id -> level bought this tower
    this.shield = 0;        // shield charges left
    this.finished = false;
  }

  addCoins(n) {
    this.profile.coins += n;
    this.earned += n;
  }

  // Returns true if this is a new highest floor.
  reachFloor(floor) {
    if (floor <= this.topFloor) return false;
    const floors = this.world.floors;
    for (let f = this.topFloor + 1; f <= floor; f++) {
      if (this.world.styles[f - 2] === 'traps') this.missions.track('magmaClear');
      if (f <= floors) this.addCoins(RULES.FLOOR_REWARD);
    }
    this.missions.track('floors', Math.min(floor, floors + 1) - this.topFloor);
    this.topFloor = floor;
    if (floor >= 4 && this.resets === 0) this.missions.track('deep');
    return true;
  }

  coin(i) {
    if (!Number.isInteger(i) || i < 0 || i >= this.world.coins.length || this.taken.has(i)) return false;
    this.taken.add(i);
    this.addCoins(RULES.COIN_VALUE);
    this.missions.track('coins');
    return true;
  }

  jumps(n) { if (n > 0) this.missions.track('jumps', n); }

  reset() { this.resets++; }

  useShield() {
    if (this.shield <= 0) return false;
    this.shield--;
    return true;
  }

  // Returns an error message, or null when the purchase worked.
  buy(id) {
    const b = boostById(id);
    if (!b) return 'Unknown boost';
    if (id === 'time' && !this.allowTime) return 'Extra Time only works in solo games (the clock is shared online)';
    const lv = this.boosts[id] || 0;
    const next = b.levels[lv];
    if (!next) return 'Already fully upgraded';
    if (this.profile.coins < next.price) return 'Not enough coins';
    this.profile.coins -= next.price;
    this.boosts[id] = lv + 1;
    if (id === 'shield') this.shield++;
    this.missions.track('boosts');
    return null;
  }

  boostView() { return { levels: { ...this.boosts }, shield: this.shield }; }

  // Returns { bonus, best } the first time, null after that.
  finish(elapsed, timeLeft) {
    if (this.finished) return null;
    this.finished = true;
    const bonus = RULES.CLEAR_REWARD + Math.floor(Math.max(0, timeLeft) / 2);
    this.addCoins(bonus);
    this.missions.track('clears');
    if (this.resets === 0) this.missions.track('flawless');
    if (timeLeft >= 60) this.missions.track('speedy');
    this.profile.best = this.profile.best == null ? elapsed : Math.min(this.profile.best, elapsed);
    return { bonus, best: this.profile.best };
  }
}
