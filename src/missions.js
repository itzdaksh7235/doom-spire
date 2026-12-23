// Missions: goals that pay coins. Claiming one raises its level (bigger goal, bigger reward).
export const MISSIONS = [
  { id: 'climber', stat: 'floors', base: 8, reward: 30, text: (n) => `Reach ${n} new floors` },
  { id: 'jumper', stat: 'jumps', base: 150, reward: 20, text: (n) => `Jump ${n} times` },
  { id: 'collector', stat: 'coins', base: 20, reward: 30, text: (n) => `Collect ${n} coins` },
  { id: 'conqueror', stat: 'clears', base: 1, reward: 60, text: (n) => (n === 1 ? 'Clear a tower' : `Clear ${n} towers`) },
  { id: 'flawless', stat: 'flawless', base: 1, reward: 100, once: true, text: () => 'Clear a tower with no resets' },
  { id: 'speedy', stat: 'speedy', base: 1, reward: 80, once: true, text: () => 'Clear a tower with 1:00 or more left' },
  { id: 'deep', stat: 'deep', base: 1, reward: 50, once: true, text: () => 'Reach floor 4 without a reset' },
  { id: 'magma', stat: 'magmaClear', base: 1, reward: 40, once: true, text: () => 'Cross a Magma Maze floor' },
  { id: 'shopper', stat: 'boosts', base: 2, reward: 25, text: (n) => `Buy ${n} boosts` },
];

export class Missions {
  constructor(save, onComplete) {
    this.save = save;
    this.onComplete = onComplete;
    for (const m of MISSIONS) save.missions[m.id] ??= { level: 0, progress: 0 };
  }

  state(m) { return this.save.missions[m.id]; }
  goal(m) { return m.once ? 1 : Math.round(m.base * (1 + this.state(m).level)); }
  reward(m) { return Math.round(m.reward * (1 + 0.5 * this.state(m).level)); }

  // Add progress to every mission that watches `stat`.
  track(stat, amount = 1) {
    for (const m of MISSIONS) {
      if (m.stat !== stat) continue;
      const s = this.state(m), goal = this.goal(m);
      if (s.progress >= goal) continue;
      s.progress = Math.min(goal, s.progress + amount);
      if (s.progress >= goal) this.onComplete(m, this.text(m));
    }
  }

  text(m) { return m.text(this.goal(m)); }

  list() {
    return MISSIONS.map((m) => {
      const s = this.state(m), goal = this.goal(m);
      return { id: m.id, text: this.text(m), progress: s.progress, goal, reward: this.reward(m), level: s.level, done: s.progress >= goal };
    });
  }

  claimable() { return this.list().filter((m) => m.done).length; }

  // Returns the coins paid out, or 0 if the mission is not finished.
  claim(id) {
    const m = MISSIONS.find((x) => x.id === id);
    if (!m) return 0;
    const s = this.state(m);
    if (s.progress < this.goal(m)) return 0;
    const paid = this.reward(m);
    s.level += 1;
    s.progress = 0;
    return paid;
  }
}
