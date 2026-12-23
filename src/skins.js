// Character skins: every choice is a pick from a fixed list, so a skin is just a few numbers.
// Shared by the game and the server (the server only accepts skins made from these lists).

const TONES = ['#f6d7c3', '#eac09a', '#d9a066', '#b87a4b', '#8d5524', '#5c3a21'];
const HAIR_COLORS = ['#1d1a1a', '#4a2c17', '#7b4a24', '#e2c26b', '#b9471f', '#e8e4dc', '#e86fb1', '#3d7de0', '#3fb56b', '#8a4fd6'];
const EYE_COLORS = ['#3b2414', '#2f6fd1', '#2f9a4a', '#6d7680', '#8a4fd6', '#d1462f'];
const CLOTH = [
  '#d63a2f', '#e9822b', '#f2c53d', '#62b64a', '#2a9d8f', '#3d7de0', '#2b3f9e', '#8a4fd6',
  '#e86fb1', '#f4f1ea', '#8b8f99', '#2a2d35', '#6b4428', '#c9a67a',
];
const SHOES = ['#2a2d35', '#f4f1ea', '#6b4428', '#d63a2f', '#3d7de0', '#62b64a'];
const HAT_COLORS = ['#d63a2f', '#3d7de0', '#62b64a', '#f2c53d', '#2a2d35', '#f4f1ea', '#e86fb1', '#8a4fd6'];

// type 'pick' = named options, type 'color' = swatches
export const SKIN_PARTS = [
  { id: 'style', label: 'Style', type: 'pick', options: ['Boy', 'Girl'] },
  { id: 'tone', label: 'Skin', type: 'color', options: TONES },
  { id: 'hair', label: 'Hair', type: 'pick', options: ['Short', 'Spiky', 'Long', 'Ponytail', 'Bun', 'Mohawk', 'Bald'] },
  { id: 'hairColor', label: 'Hair colour', type: 'color', options: HAIR_COLORS },
  { id: 'eyes', label: 'Eyes', type: 'color', options: EYE_COLORS },
  { id: 'top', label: 'Top', type: 'pick', options: ['T-shirt', 'Hoodie', 'Tank top', 'Jacket', 'Striped'] },
  { id: 'topColor', label: 'Top colour', type: 'color', options: CLOTH },
  { id: 'bottom', label: 'Bottoms', type: 'pick', options: ['Trousers', 'Shorts', 'Skirt'] },
  { id: 'bottomColor', label: 'Bottoms colour', type: 'color', options: CLOTH },
  { id: 'shoes', label: 'Shoes', type: 'color', options: SHOES },
  { id: 'hat', label: 'Hat', type: 'pick', options: ['None', 'Cap', 'Beanie', 'Headband', 'Crown', 'Horns'] },
  { id: 'hatColor', label: 'Hat colour', type: 'color', options: HAT_COLORS },
];

export const DEFAULT_SKIN = {
  style: 0, tone: 1, hair: 0, hairColor: 1, eyes: 0, top: 0, topColor: 5, bottom: 0, bottomColor: 6, shoes: 0, hat: 0, hatColor: 0,
};

// Turns anything (old saves, messages from players) into a valid skin.
export function cleanSkin(raw) {
  const skin = { ...DEFAULT_SKIN };
  if (!raw || typeof raw !== 'object') return skin;
  for (const p of SKIN_PARTS) {
    const v = raw[p.id];
    if (Number.isInteger(v) && v >= 0 && v < p.options.length) skin[p.id] = v;
  }
  return skin;
}

export function randomSkin() {
  const skin = {};
  for (const p of SKIN_PARTS) skin[p.id] = Math.floor(Math.random() * p.options.length);
  if (Math.random() < 0.6) skin.hat = 0; // most people don't wear a hat
  return skin;
}

// The colours and choices a skin stands for, ready for drawing.
export function resolveSkin(skin) {
  const s = cleanSkin(skin);
  const pick = (id) => SKIN_PARTS.find((p) => p.id === id).options[s[id]];
  return {
    girl: s.style === 1,
    tone: pick('tone'),
    hair: pick('hair'),
    hairColor: pick('hairColor'),
    eyes: pick('eyes'),
    top: pick('top'),
    topColor: pick('topColor'),
    bottom: pick('bottom'),
    bottomColor: pick('bottomColor'),
    shoes: pick('shoes'),
    hat: pick('hat'),
    hatColor: pick('hatColor'),
  };
}
