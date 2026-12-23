// Saves coins, best time, mission progress and settings in the browser (localStorage).
const KEY = 'doomspire.save.v1';

const DEFAULTS = () => ({
  coins: 50,          // a little starting money so the shop can be tried
  best: null,         // fastest clear in seconds
  missions: {},       // id -> { level, progress }
  skin: null,         // character look (see skins.js); null until first chosen
  settings: {
    sens: 1,          // mouse sensitivity multiplier
    fov: 75,
    invertY: false,
    sprintFov: true,  // widen the view while sprinting
    hints: true,      // show the key hints bar
    autoJump: true,   // hop up 1-block steps automatically
    quality: 'fancy', // 'fancy' (shadows, bloom, clouds) or 'fast'
    resolution: 'auto', // 'auto' (drops resolution when frames get slow), or 1, 0.75, 0.5
    showFps: false,
  },
});

export function loadSave() {
  const save = DEFAULTS();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === 'object') {
      Object.assign(save, raw);
      save.settings = { ...DEFAULTS().settings, ...(raw.settings || {}) };
      save.missions = raw.missions || {};
    } else save.isNew = true; // first visit on this browser (not saved)
  } catch { /* corrupt save: start fresh */ }
  return save;
}

export function writeSave(save) {
  try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* storage full or blocked */ }
}

export function clearSave() {
  localStorage.removeItem(KEY);
}
