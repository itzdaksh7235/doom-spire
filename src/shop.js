// Boosts you can buy with coins. Each has 3 levels; buy level 1, then upgrade.
// Everything you buy lasts until the current tower ends.
export const BOOSTS = [
  {
    id: 'multi', name: 'Multi Jump', icon: '⇈',
    levels: [
      { price: 120, label: 'Double Jump', desc: 'Jump once more in mid-air.' },
      { price: 200, label: 'Triple Jump', desc: 'Jump twice more in mid-air.' },
      { price: 320, label: 'Quad Jump', desc: 'Jump three more times in mid-air.' },
    ],
  },
  {
    id: 'speed', name: 'Speed', icon: '»',
    levels: [
      { price: 50, label: 'Speed I', desc: 'Run 15% faster.' },
      { price: 90, label: 'Speed II', desc: 'Run 30% faster.' },
      { price: 140, label: 'Speed III', desc: 'Run 45% faster.' },
    ],
  },
  {
    id: 'jump', name: 'Jump Boost', icon: '⇡',
    levels: [
      { price: 60, label: 'Jump Boost I', desc: 'Jump a quarter block higher.' },
      { price: 100, label: 'Jump Boost II', desc: 'Jump half a block higher.' },
      { price: 150, label: 'Jump Boost III', desc: 'Jump almost a whole block higher: two-block steps become possible.' },
    ],
  },
  {
    id: 'shield', name: 'Shield', icon: '◈',
    levels: [
      { price: 80, label: 'Shield ×1', desc: 'Survive one touch of a red block.' },
      { price: 120, label: 'Shield ×2', desc: 'One more save (two in total).' },
      { price: 170, label: 'Shield ×3', desc: 'One more save (three in total).' },
    ],
  },
  {
    id: 'time', name: 'Extra Time', icon: '+',
    levels: [
      { price: 40, label: '+60 Seconds', desc: 'Add a minute to the clock.' },
      { price: 60, label: '+120 Seconds', desc: 'Add another minute.' },
      { price: 90, label: '+180 Seconds', desc: 'Add a third minute.' },
    ],
  },
];

export const boostById = (id) => BOOSTS.find((b) => b.id === id);

// What each level actually does to the player.
export const SPEED_MULT = [1, 1.15, 1.3, 1.45];
export const JUMP_MULT = [1, 1.09, 1.17, 1.26]; // jump height ~1.35 -> 1.6 / 1.85 / 2.15 blocks
