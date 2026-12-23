import { makeAtlas } from './textures.js';
import { generateTower, STYLE_NAMES } from './tower.js';
import { buildTowerMesh } from './mesh.js';
import { Player } from './player.js';
import { CoinField } from './coins.js';
import { Crumbles } from './crumble.js';
import { Graphics } from './graphics.js';
import { loadSave, writeSave, clearSave } from './storage.js';
import { BOOSTS, boostById, SPEED_MULT, JUMP_MULT } from './shop.js';
import { randomSeed } from './rules.js';
import { LocalBackend } from './backend-local.js';
import { NetBackend } from './net.js';
import { RemotePlayers } from './players.js';
import { SKIN_PARTS, cleanSkin, randomSkin, resolveSkin } from './skins.js';
import { SkinPreview } from './skin-preview.js';
import { TouchControls } from './touch.js';

// ---------- Tuning ----------
const BASE_SENS = 0.0022;
const STEP = 1 / 120; // physics runs at a fixed 120 steps per second; rendering blends between steps

// ---------- Save data (settings, plus coins/missions for offline play) ----------
const save = loadSave();
const firstVisit = !!save.isNew;
delete save.isNew;

// ---------- Touch or mouse? ----------
// Phones and tablets get on-screen controls. It switches by itself if a touch screen laptop uses both.
const TOUCH_SENS = 0.0055; // radians per pixel dragged, times the sensitivity setting
let touchMode = matchMedia('(pointer: coarse)').matches;
if (firstVisit && touchMode) save.settings.quality = 'fast'; // phones: start with the lighter graphics
let dirty = false;
const markDirty = () => { dirty = true; };
setInterval(() => { if (dirty) { writeSave(save); dirty = false; } }, 2000);
window.addEventListener('beforeunload', () => writeSave(save));
if (!save.skin) { save.skin = randomSkin(); markDirty(); } // everyone starts with their own random look
save.skin = cleanSkin(save.skin);

// ---------- Backends: online server, or offline in the browser ----------
// Both have the same methods and send the same events, so the rest of the game doesn't care which.
const local = new LocalBackend(save, markDirty);
const net = new NetBackend();
let backend = local;
let mode = 'public'; // what we asked to join: public | create | code | solo

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ui = {
  hud: $('hud'), menu: $('menu'), pause: $('pause'), win: $('win'), modal: $('modal'),
  floor: $('hud-floor'), time: $('hud-time'), timeChip: $('chip-time'), resets: $('hud-resets'),
  roomChip: $('chip-room'), room: $('hud-room'), board: $('board'),
  chat: $('chat'), chatLog: $('chat-log'), chatInput: $('chat-input'),
  boosts: $('hud-boosts'), keys: $('hud-keys'), fps: $('fps'),
  toast: $('toast'), notes: $('notes'), flash: $('flash'),
  winTime: $('win-time'), winResets: $('win-resets'), winCoins: $('win-coins'), winBest: $('win-best'), winNext: $('win-next'),
  menuBest: $('menu-best'), modalTitle: $('modal-title'), modalBody: $('modal-body'),
  name: $('name-input'), code: $('code-input'), netStatus: $('net-status'), start: $('btn-start'),
  pauseRoom: $('pause-room'), newTower: $('btn-newtower'),
};
// Only touch the page when a value actually changes (cheaper than rewriting every frame).
const setText = (el, v) => { if (el._v !== v) { el._v = v; el.textContent = v; } };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Rendering ----------
const gfx = new Graphics(canvas);
const atlas = makeAtlas();
gfx.renderer.initTexture(atlas);
const remotes = new RemotePlayers(gfx.scene);

function resize() { gfx.resize(window.innerWidth, window.innerHeight); }
window.addEventListener('resize', resize);
resize();

// ---------- Tower + round state ----------
let world, towerMesh, coinField, crumbles, player;
let state = 'menu'; // menu | playing | paused | won
let roomKind = null; // public | private | solo while in a room
let roomCode = null;
const round = { active: false, id: 0, floors: 0, timeLeft: 0, elapsed: 0, resets: 0, topFloor: 1, finishSent: false, won: false };

const multiplayer = () => backend.online && (roomKind === 'public' || roomKind === 'private');

function buildTower(seed, floors) {
  if (towerMesh) {
    gfx.scene.remove(towerMesh);
    towerMesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }
  if (coinField) coinField.dispose();
  if (crumbles) crumbles.dispose();

  world = generateTower(seed, floors);
  towerMesh = buildTowerMesh(world, atlas);
  gfx.scene.add(towerMesh);
  gfx.setWorld(world);
  coinField = new CoinField(gfx.scene, world.coins);
  crumbles = new Crumbles(gfx.scene, world, atlas);
  player = new Player(world);
  player.autoJump = save.settings.autoJump;
  snapCamera();
}

// A round started (offline right away; online when the server says so). Everyone in a room gets the same seed.
function startRound({ id = 0, seed, floors, timeLeft }) {
  buildTower(seed, floors);
  Object.assign(round, { active: true, id, floors, timeLeft, elapsed: 0, resets: 0, topFloor: 1, finishSent: false, won: false });
  backend.attachWorld(world);
  applyBoosts();
  if (state === 'won') {
    if (multiplayer()) setState('playing');
    else ui.winNext.textContent = '';
  }
  if (state === 'playing') toast(`Floor 1 · ${STYLE_NAMES[world.styles[0]]}`);
}

function applyBoosts() {
  const { levels, shield } = backend.boosts;
  const lv = (id) => levels[id] || 0;
  if (player) player.mods = { speed: SPEED_MULT[lv('speed')], jump: JUMP_MULT[lv('jump')], airJumps: lv('multi') };
  const pills = [];
  for (const [id, l] of Object.entries(levels)) {
    const b = boostById(id);
    if (!b || id === 'time') continue;
    if (id === 'shield') { if (shield > 0) pills.push(`${b.icon} Shield ×${shield}`); continue; }
    pills.push(`${b.icon} ${b.levels[l - 1].label}`);
  }
  ui.boosts.innerHTML = pills.map((p) => `<span class="boost-pill">${p}</span>`).join('');
}

function checkpoint() {
  return world.floorStarts[Math.min(round.topFloor, world.floorStarts.length) - 1];
}

// ---------- Screens ----------
function setState(next) {
  state = next;
  ui.menu.hidden = next !== 'menu';
  ui.pause.hidden = next !== 'paused';
  ui.win.hidden = next !== 'won';
  ui.hud.hidden = next !== 'playing';
  if (next !== 'playing') closeChat(false);
  document.body.classList.toggle('playing', next === 'playing');
  if (touch) touch.show(next === 'playing' && touchMode);
  if (next === 'menu') refreshMenu();
  if (next === 'paused') refreshPause();
  if (next === 'playing') { acc = 0; snapCamera(); }
}

function refreshMenu() {
  const p = backend.profile;
  ui.menuBest.textContent = p.best != null ? `Best clear: ${fmt(p.best)}` : '';
  ui.start.textContent = backend.online ? 'Play Online' : 'Play';
  document.body.classList.toggle('offline', !backend.online);
  if (document.activeElement !== ui.name) ui.name.value = p.name === 'You' ? '' : p.name;
  const acc = document.getElementById('btn-account');
  acc.classList.toggle('in', !!p.username);
  acc.querySelector('.acct-text').textContent = p.username || 'Log in / Sign up';
  acc.title = p.username ? 'Your account' : 'Save your progress and play on any device';
  refreshMenuHead();
  refreshNetStatus();
}

// The little face in the menu's profile bar, drawn from your skin.
function refreshMenuHead() {
  const el = document.getElementById('menu-head');
  const s = resolveSkin(save.skin);
  el.style.setProperty('--t', s.tone);
  el.style.setProperty('--h', s.hat !== 'None' ? s.hatColor : s.hair === 'Bald' ? s.tone : s.hairColor);
  el.style.setProperty('--e', s.eyes);
  if (!el.firstChild) el.innerHTML = '<i class="hair"></i><i class="eye l"></i><i class="eye r"></i>';
}

function refreshNetStatus() {
  ui.netStatus.classList.toggle('off', !backend.online);
  ui.netStatus.innerHTML = backend.online
    ? `<span class="dot"></span>${net.playersOnline} online`
    : `<span class="dot"></span>Offline: solo play, progress saved on this computer`;
}

function refreshPause() {
  ui.newTower.hidden = multiplayer(); // the tower is shared, so only solo players can skip it
  ui.pauseRoom.textContent = roomKind === 'private' ? `Room code: ${roomCode} (share it with friends)` : roomKind === 'public' ? 'Public room' : '';
}

function refreshRoomHud() {
  const multi = multiplayer();
  ui.roomChip.hidden = !multi;
  ui.board.hidden = !multi;
  ui.chat.hidden = !multi;
  ui.keys.querySelector('.js-online').hidden = !multi;
  if (touch) touch.setChat(multi);
  if (multi) setText(ui.room, roomKind === 'private' ? roomCode : 'Public');
}

// Fullscreen + mouse capture. Both must come from a click or key press.
async function enterGame() {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
  } catch { /* fullscreen not allowed: play windowed */ }
  if (touchMode) {
    try { await screen.orientation.lock('landscape'); } catch { /* not supported (iPhone) or not fullscreen */ }
  } else {
    try { await canvas.requestPointerLock(); } catch { /* blocked right after Esc: click to retry */ }
  }
  setState('playing');
}

// Join a room (online) or start a solo tower (offline), then go into the game.
function play(how, code) {
  saveName();
  mode = how;
  // The current tower (if any) keeps running until the server confirms the new room,
  // so a failed join (wrong code, full room) just leaves you where you were.
  if (backend.online) backend.start(how, code);
  else backend.start();
  enterGame();
}

function leaveToMenu() {
  backend.leave();
  if (net.online) backend = net;
  roomKind = null; roomCode = null;
  round.active = false;
  remotes.clear();
  refreshRoomHud();
  setState('menu');
}

function nextTower() {
  if (backend.online) play('solo');
  else { local.newRound(); enterGame(); }
}

ui.start.addEventListener('click', () => play(backend.online ? 'public' : 'solo'));
$('btn-solo').addEventListener('click', () => play('solo'));
$('btn-create').addEventListener('click', () => play('create'));
$('btn-join').addEventListener('click', () => {
  const code = ui.code.value.trim().toUpperCase();
  if (code.length !== 5) return toast('Room codes have 5 letters');
  play('code', code);
});
// Room codes: capitals only, no look-alike characters, and Join lights up once all 5 are in.
ui.code.addEventListener('input', () => {
  ui.code.value = ui.code.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  $('btn-join').disabled = ui.code.value.length !== 5;
});
ui.code.addEventListener('keydown', (e) => { if (e.key === 'Enter' && ui.code.value.length === 5) $('btn-join').click(); });
$('btn-resume').addEventListener('click', enterGame);
ui.newTower.addEventListener('click', nextTower);
$('btn-quit').addEventListener('click', leaveToMenu);
$('btn-again').addEventListener('click', nextTower);
canvas.addEventListener('click', () => { if (state === 'playing' && !touchMode && !document.pointerLockElement) canvas.requestPointerLock(); });

document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && state === 'playing') setState('paused');
});

function saveName() {
  const name = ui.name.value.replace(/[^\w \-.]/g, '').trim().slice(0, 16);
  if (!name || name === save.settings.name) return;
  if (name.length < 3) return toast('Names need at least 3 letters');
  save.settings.name = name;
  markDirty();
  backend.setName(name);
}
ui.name.addEventListener('change', saveName);

// ---------- Chat ----------
let chatOpen = false;

function openChat() {
  if (!multiplayer()) return;
  chatOpen = true;
  clearInput();
  ui.chat.classList.add('open');
  ui.chatInput.hidden = false;
  ui.chatInput.value = '';
  ui.chatInput.focus();
}

function closeChat(send) {
  if (!chatOpen) return;
  if (send && ui.chatInput.value.trim()) backend.chat(ui.chatInput.value);
  chatOpen = false;
  ui.chat.classList.remove('open');
  ui.chatInput.hidden = true;
  ui.chatInput.blur();
}

ui.chatInput.addEventListener('blur', () => closeChat(false)); // phone keyboard closed
ui.chatInput.addEventListener('keydown', (e) => {
  e.stopPropagation(); // typing must not move the player
  if (e.key === 'Enter') { e.preventDefault(); closeChat(true); }
  if (e.key === 'Escape') { e.preventDefault(); closeChat(false); }
});

function addChat({ from, text }) {
  const el = document.createElement('div');
  el.innerHTML = from ? `<b>${esc(from)}</b> ${esc(text)}` : `<span class="sys">${esc(text)}</span>`;
  ui.chatLog.appendChild(el);
  while (ui.chatLog.children.length > 8) ui.chatLog.firstChild.remove();
  setTimeout(() => el.classList.add('old'), 9000);
}

// ---------- Leaderboard ----------
function renderBoard({ floors, rows }) {
  ui.board.innerHTML = rows.map((r, i) => {
    const v = r.time != null ? fmt(r.time) : r.floor > floors ? 'Top' : `F${r.floor}`;
    return `<li class="${r.id === net.id ? 'me' : ''} ${r.time != null ? 'done' : ''}"><span class="r">${i + 1}</span><span class="n">${esc(r.name)}</span><span class="v">${v}</span></li>`;
  }).join('');
}

// ---------- Events from the backend ----------
function onBackend(from, type, data) {
  if (from !== backend) return; // a late message from the backend we're no longer using
  switch (type) {
    case 'joined':
      roomKind = data.kind; roomCode = data.code || null;
      remotes.clear();
      ui.chatLog.innerHTML = '';
      refreshRoomHud();
      if (roomKind === 'private') note(`Room code: ${roomCode}`);
      break;
    case 'round': startRound(data); break;
    case 'boosts': applyBoosts(); if (modal === 'shop') renderModal(); break;
    case 'profile':
      refreshCoinsAndBadges();
      if (modal === 'shop' || modal === 'missions' || (modal === 'account' && backend.profile.username)) renderModal();
      if (state === 'menu') refreshMenu();
      break;
    case 'roster': remotes.roster(data, net.id); break;
    case 'snap': remotes.push(data, net.id); break;
    case 'leave': remotes.remove(data); break;
    case 'board': renderBoard(data); break;
    case 'chat': addChat(data); break;
    case 'note': note(data); refreshCoinsAndBadges(); break;
    case 'toast': toast(data); flash('#ffb347'); break;
    case 'error': toast(data); break;
    case 'joinFailed':
      if (!round.active) { // started from the menu, so there's no game to go back to
        if (document.pointerLockElement) document.exitPointerLock();
        if (!modal) setState('menu');
      }
      break;
    case 'social': if (modal === 'players') renderSocial(data); break;
    case 'account': note(data); if (modal === 'account') renderModal(); break;
    case 'addTime': round.timeLeft += data; break;
    case 'roundEnding': // everyone reached the top: the clock now counts down to the next tower
      round.timeLeft = Math.min(round.timeLeft, data);
      toast(`Everyone made it! New tower in ${data}s`);
      flash('#7ee36a');
      break;
    case 'finished': onFinished(data); break;
    case 'online': if (state === 'menu') refreshNetStatus(); break;
    case 'correct':
      // The server didn't accept a move: put us back where it last saw us.
      if (!player) break;
      player.pos.x = data.x; player.pos.y = data.y; player.pos.z = data.z;
      player.vel.x = player.vel.y = player.vel.z = 0;
      snapCamera();
      break;
    case 'disconnected':
      backend = local;
      roomKind = null;
      round.active = false;
      remotes.clear();
      refreshRoomHud();
      if (document.pointerLockElement) document.exitPointerLock();
      if (modal) closeModal();
      setState('menu');
      toast('Lost connection to the server');
      setTimeout(connect, 3000);
      break;
    default: break;
  }
}
local.onEvent = (t, d) => onBackend(local, t, d);
net.onEvent = (t, d) => onBackend(net, t, d);

let wasOnline = false;
async function connect() {
  if (backend.online) return;
  ui.netStatus.textContent = 'Connecting…';
  const ok = await net.connect(save.settings.name || '', save.skin);
  if (ok) {
    wasOnline = true;
    // The server's copy of your profile wins: logging in on a new device brings your own name and look.
    const p = net.profile;
    if (p.skin) save.skin = cleanSkin(p.skin);
    if (p.name) { save.settings.name = p.name; ui.name.value = p.name; }
    markDirty();
    if (!round.active) backend = net; // mid-way through an offline tower: switch when it's back at the menu
    if (state === 'menu') refreshMenu();
    refreshCoinsAndBadges();
  } else {
    refreshNetStatus();
    if (state === 'menu') refreshMenu();
    if (wasOnline) setTimeout(connect, 5000); // the server was there before: keep trying until it's back
  }
}

// ---------- Shop / Missions / Settings sheet ----------
let modal = null, modalFrom = null;

function openModal(name) {
  modalFrom = state;
  if (state === 'playing') {
    state = 'paused'; // set first so losing the mouse doesn't show the pause screen
    if (document.pointerLockElement) document.exitPointerLock();
  }
  ui.menu.hidden = ui.pause.hidden = ui.win.hidden = ui.hud.hidden = true;
  ui.modal.hidden = false;
  modal = name;
  renderModal();
}

function closeModal() {
  ui.modal.hidden = true;
  ui.modal.querySelector('.sheet').classList.remove('wide');
  if (skinPreview) skinPreview.stop();
  clearInterval(socialTimer);
  modal = null;
  if (modalFrom === 'playing') enterGame();
  else setState(modalFrom);
}

document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openModal(b.dataset.open)));
$('modal-close').addEventListener('click', closeModal);

function renderModal() {
  ui.modalTitle.textContent = { shop: 'Boost Shop', missions: 'Missions', settings: 'Settings', skin: 'Your Skin', players: 'Players & Friends', account: 'Account' }[modal];
  ui.modal.querySelector('.sheet').classList.toggle('wide', modal === 'skin');
  if (modal === 'skin') return renderSkin(); // has its own refresh, so the 3D preview isn't rebuilt on every coin update
  if (modal === 'players') return renderPlayers(); // refreshed by the server's 'social' messages instead
  if (modal === 'account') return renderAccount();
  if (modal === 'shop') renderShop();
  if (modal === 'missions') renderMissions();
  if (modal === 'settings') renderSettings();
  refreshCoinsAndBadges();
}

const pips = (lv, max) => `<span class="pips">${Array.from({ length: max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span>`;

function renderShop() {
  const inRound = backend.inRound && round.active;
  const coins = backend.profile.coins;
  const { levels } = backend.boosts;
  const solo = roomKind === 'solo' || !backend.online;
  ui.modalBody.innerHTML =
    `<p class="hint">${inRound
      ? 'Every boost has 3 levels: buy it, then upgrade it. Boosts last until this tower ends.'
      : 'Start a game to buy boosts. They last until that tower ends.'}</p>` +
    BOOSTS.map((b) => {
      const lv = levels[b.id] || 0, max = b.levels.length;
      const cur = lv ? b.levels[lv - 1] : null, next = b.levels[lv];
      const soloOnly = b.id === 'time' && !solo;
      let desc = next ? (cur ? `<b>${cur.label}</b> now. Next: ${next.desc}` : next.desc) : `<b>${cur.label}</b>: fully upgraded.`;
      if (soloOnly) desc += ' <i>Solo games only: the clock is shared online.</i>';
      const btn = next
        ? `<button class="btn" data-buy="${b.id}" ${!inRound || soloOnly || coins < next.price ? 'disabled' : ''}>${lv ? 'Up' : 'Buy'} <span class="coin-icon"></span> ${next.price}</button>`
        : `<button class="btn" disabled>Max</button>`;
      return `<div class="card ${lv ? 'owned' : ''}">
        <div class="icon">${b.icon}</div>
        <div><h4>${next ? next.label : cur.label}${pips(lv, max)}</h4><p>${desc}</p></div>
        ${btn}
      </div>`;
    }).join('');
}

// ---------- Account tab ----------
function renderAccount() {
  if (!backend.online) {
    ui.modalBody.innerHTML = `<p class="hint">Accounts need the game server. You're playing offline right now.</p>`;
    return;
  }
  const p = backend.profile;
  if (p.username) {
    ui.modalBody.innerHTML = `
      <div class="card"><div class="icon">✓</div>
        <div><h4>Logged in as ${esc(p.username)}</h4>
        <p>Your coins, missions, skin and friends are saved to this account. Log in with the same username and password on any other computer to carry on.</p></div>
      </div>
      <button class="btn btn-small btn-ghost" data-logout>Log out on this device</button>`;
    return;
  }
  ui.modalBody.innerHTML = `
    <p class="hint">You're playing as a guest, so your progress only lives in this browser. Make an account to keep it and play on other devices.</p>
    <div class="account-forms">
      <form class="card account-form" data-form="register">
        <h4>Create account</h4>
        <p>Keeps everything you have now: ${p.coins} coins, missions, skin and friends.</p>
        <input name="username" maxlength="16" placeholder="Username" autocomplete="username" spellcheck="false" />
        <input name="password" type="password" maxlength="72" placeholder="Password (6+ characters)" autocomplete="new-password" />
        <button class="btn btn-small" type="submit">Create account</button>
      </form>
      <form class="card account-form" data-form="login">
        <h4>Log in</h4>
        <p>Already have an account? This switches to it. The guest progress on this browser stays behind.</p>
        <input name="username" maxlength="16" placeholder="Username" autocomplete="username" spellcheck="false" />
        <input name="password" type="password" maxlength="72" placeholder="Password" autocomplete="current-password" />
        <button class="btn btn-small btn-ghost" type="submit">Log in</button>
      </form>
    </div>
    <p class="hint">Usernames: 3-16 letters, numbers or _. There's no email, so remember your password: it can't be reset yet.</p>`;
}

ui.modalBody.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const username = form.username.value.trim(), password = form.password.value;
  if (form.dataset.form === 'register') backend.register(username, password);
  else backend.login(username, password);
  form.password.value = '';
});

// ---------- Players & Friends tab ----------
let socialTimer = 0, socialData = null;

function renderPlayers() {
  if (!backend.online) {
    ui.modalBody.innerHTML = `<p class="hint">Friends and the online players list need the game server. You're playing offline right now.</p>`;
    return;
  }
  const pid = backend.profile.pid || '…';
  ui.modalBody.innerHTML = `
    <div class="social-top">
      <div class="my-code">
        <span class="label">Your friend code</span>
        <b>${esc(pid)}</b>
        <button class="chipbtn" data-copy="${esc(pid)}">Copy</button>
      </div>
      <div class="join-box">
        <input id="friend-code" maxlength="8" placeholder="FRIEND CODE" autocomplete="off" spellcheck="false" />
        <button class="btn btn-small btn-ghost" data-addcode>Add friend</button>
      </div>
    </div>
    <div id="social-lists"><p class="hint">Loading…</p></div>`;
  if (socialData) renderSocial(socialData);
  clearInterval(socialTimer);
  backend.social();
  socialTimer = setInterval(() => backend.social(), 3000); // keep online status fresh while the tab is open
}

function headIcon(skin) {
  if (!skin) return '<span class="head off"></span>';
  const s = resolveSkin(skin);
  const hair = s.hat !== 'None' ? s.hatColor : s.hair === 'Bald' ? s.tone : s.hairColor;
  return `<span class="head" style="--t:${s.tone};--h:${hair};--e:${s.eyes}"><i class="hair"></i><i class="eye l"></i><i class="eye r"></i></span>`;
}

function renderSocial(d) {
  socialData = d;
  const box = document.getElementById('social-lists');
  if (!box) return;
  const friendPids = new Set(d.friends.map((f) => f.pid));
  const inPids = new Set(d.incoming.map((f) => f.pid));
  const outPids = new Set(d.outgoing.map((f) => f.pid));
  const row = (icon, name, sub, buttons, cls = '') =>
    `<div class="person ${cls}">${icon}<div class="who"><b>${esc(name)}</b><small>${sub}</small></div><div class="acts">${buttons}</div></div>`;
  const btn = (label, act, pid, extra = '') => `<button class="chipbtn ${extra}" data-act="${act}" data-pid="${esc(pid)}">${label}</button>`;

  let html = '';
  if (d.incoming.length || d.outgoing.length) {
    html += `<h4 class="sec">Friend requests</h4>`;
    html += d.incoming.map((r) => row(headIcon(null), r.name, 'wants to be your friend', btn('Accept', 'accept', r.pid, 'go') + btn('Decline', 'decline', r.pid))).join('');
    html += d.outgoing.map((r) => row(headIcon(null), r.name, 'request sent, waiting', btn('Cancel', 'cancel', r.pid))).join('');
  }

  html += `<h4 class="sec">Friends <span class="count">${d.friends.filter((f) => f.online).length} / ${d.friends.length} online</span></h4>`;
  html += d.friends.length
    ? d.friends.map((f) => row(
      headIcon(f.skin), f.name,
      `<span class="dot ${f.online ? 'on' : ''}"></span>${esc(f.where)}`,
      (f.canJoin ? btn('Join', 'join', f.pid, 'go') : '') + btn('Remove', 'remove', f.pid),
      f.online ? '' : 'offline')).join('')
    : `<p class="hint">No friends yet. Add people from the list below, or swap friend codes.</p>`;

  html += `<h4 class="sec">Players online <span class="count">${d.onlineTotal}</span></h4>`;
  html += d.online.length
    ? d.online.map((p) => {
      let action;
      if (friendPids.has(p.pid)) action = '<span class="ptag">Friend ✓</span>';
      else if (inPids.has(p.pid)) action = btn('Accept', 'accept', p.pid, 'go');
      else if (outPids.has(p.pid)) action = '<span class="ptag">Requested</span>';
      else action = btn('Add friend', 'add', p.pid);
      return row(headIcon(p.skin), p.name, p.sameRoom ? '<span class="dot on"></span>In your room' : esc(p.where), action, p.sameRoom ? 'mate' : '');
    }).join('')
    : `<p class="hint">Nobody else is online right now.</p>`;
  box.innerHTML = html;
}

function addByCode() {
  const input = document.getElementById('friend-code');
  const code = input.value.trim().toUpperCase();
  if (code.length !== 8) return toast('Friend codes have 8 letters');
  backend.friend('add', code);
  input.value = '';
}

// ---------- Skin tab ----------
let skinPreview = null;

function renderSkin() {
  if (!skinPreview) skinPreview = new SkinPreview();
  ui.modalBody.innerHTML = `
    <div class="skin-editor">
      <div class="skin-stage">
        <div class="skin-view"></div>
        <p class="hint">Drag to turn. Everyone in your room sees this look.</p>
        <button class="btn btn-small btn-ghost" data-skin-random>Randomise</button>
      </div>
      <div class="skin-options">
        ${SKIN_PARTS.map((p) => `
          <div class="skin-row">
            <span class="label">${p.label}</span>
            <div class="skin-choices ${p.type}">
              ${p.options.map((o, i) => p.type === 'color'
                ? `<button class="swatch" data-part="${p.id}" data-i="${i}" style="background:${o}" aria-label="${p.label} ${i + 1}"></button>`
                : `<button class="chipbtn" data-part="${p.id}" data-i="${i}">${o}</button>`).join('')}
            </div>
          </div>`).join('')}
      </div>
    </div>`;
  ui.modalBody.querySelector('.skin-view').appendChild(skinPreview.canvas);
  skinPreview.setSkin(save.skin);
  skinPreview.start();
  markSkinChoices();
}

function markSkinChoices() {
  ui.modalBody.querySelectorAll('[data-part]').forEach((b) => b.classList.toggle('on', save.skin[b.dataset.part] === Number(b.dataset.i)));
}

function changeSkin(skin) {
  save.skin = cleanSkin(skin);
  markDirty();
  skinPreview.setSkin(save.skin);
  markSkinChoices();
  backend.setSkin(save.skin);
  refreshMenuHead();
}

function renderMissions() {
  ui.modalBody.innerHTML =
    `<p class="hint">Finish a mission, claim the coins, and it comes back harder with a bigger reward.${backend.online ? ' Your online coins and missions are saved on the server.' : ''}</p>` +
    backend.profile.missions.map((m) => `
      <div class="card">
        <div class="icon">${m.done ? '★' : '☆'}</div>
        <div>
          <h4>${m.text}<span class="lvl">Lv ${m.level + 1}</span></h4>
          <div class="bar"><i style="width:${Math.min(100, Math.round((m.progress / m.goal) * 100))}%"></i></div>
          <p>${Math.min(m.progress, m.goal)} / ${m.goal}</p>
        </div>
        <button class="btn" data-claim="${m.id}" ${m.done ? '' : 'disabled'}><span class="coin-icon"></span> ${m.reward}</button>
      </div>`).join('');
}

function renderSettings() {
  const s = save.settings;
  const seg = (name, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button data-${name}="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  ui.modalBody.innerHTML = `
    <div class="setting">
      <label for="set-sens">Mouse sensitivity</label>
      <div class="slider-row"><input id="set-sens" type="range" min="0.1" max="3" step="0.05" value="${s.sens}" /><output id="out-sens">${s.sens.toFixed(2)}</output></div>
    </div>
    <div class="setting">
      <label for="set-fov">Field of view</label>
      <div class="slider-row"><input id="set-fov" type="range" min="60" max="110" step="1" value="${s.fov}" /><output id="out-fov">${s.fov}</output></div>
    </div>
    <div class="setting">
      <label>Graphics</label>
      ${seg('q', [['fancy', 'Fancy'], ['fast', 'Fast']], s.quality)}
      <small>Fancy adds sun shadows, glow, floating dust and smoother edges. Fast is best for older computers.</small>
    </div>
    <div class="setting">
      <label>Resolution</label>
      ${seg('res', [['auto', 'Auto'], [1, '100%'], [0.75, '75%'], [0.5, '50%']], s.resolution)}
      <small>Auto lowers the resolution a little whenever the game drops below about 50 FPS, and raises it again when there's room.</small>
    </div>
    <div class="setting"><label for="set-fps">Show FPS</label><input id="set-fps" type="checkbox" ${s.showFps ? 'checked' : ''} /></div>
    <div class="setting"><label for="set-auto">Auto-jump up 1-block steps</label><input id="set-auto" type="checkbox" ${s.autoJump ? 'checked' : ''} /></div>
    <div class="setting"><label for="set-invert">Invert mouse Y</label><input id="set-invert" type="checkbox" ${s.invertY ? 'checked' : ''} /></div>
    <div class="setting"><label for="set-sprintfov">Zoom out while sprinting</label><input id="set-sprintfov" type="checkbox" ${s.sprintFov ? 'checked' : ''} /></div>
    <div class="setting"><label for="set-hints">Show key hints</label><input id="set-hints" type="checkbox" ${s.hints ? 'checked' : ''} /></div>
    <div class="setting">
      <label>Reset progress</label>
      <button class="btn btn-small danger" id="set-reset">Reset</button>
      <small>Clears settings and offline progress on this computer, and starts a fresh online guest profile.</small>
    </div>`;
}

ui.modalBody.addEventListener('click', (e) => {
  const buy = e.target.closest('[data-buy]');
  const claim = e.target.closest('[data-claim]');
  const q = e.target.closest('[data-q]');
  const res = e.target.closest('[data-res]');
  const act = e.target.closest('[data-act]');
  if (act) {
    const { act: a, pid } = act.dataset;
    if (a === 'join') { closeModal(); play('friend', pid); return; }
    if (a === 'remove' && !confirm('Remove this friend?')) return;
    backend.friend(a, pid);
  }
  if (e.target.closest('[data-addcode]')) addByCode();
  if (e.target.closest('[data-logout]') && confirm('Log out on this device? You can log back in any time.')) backend.logout();
  const copy = e.target.closest('[data-copy]');
  if (copy) navigator.clipboard?.writeText(copy.dataset.copy).then(() => toast('Friend code copied'), () => {});
  const part = e.target.closest('[data-part]');
  if (part) changeSkin({ ...save.skin, [part.dataset.part]: Number(part.dataset.i) });
  if (e.target.closest('[data-skin-random]')) changeSkin(randomSkin());
  if (buy) backend.buy(buy.dataset.buy);
  if (claim) backend.claim(claim.dataset.claim);
  if (q) { save.settings.quality = q.dataset.q; applySettings(); markDirty(); renderModal(); }
  if (res) {
    save.settings.resolution = res.dataset.res === 'auto' ? 'auto' : parseFloat(res.dataset.res);
    applySettings(); markDirty(); renderModal();
  }
  if (e.target.id === 'set-reset' && confirm('Reset all coins, missions, best time and settings?')) {
    clearSave();
    localStorage.removeItem('doomspire.token');
    location.reload();
  }
});

ui.modalBody.addEventListener('keydown', (e) => { if (e.target.id === 'friend-code' && e.key === 'Enter') addByCode(); });

ui.modalBody.addEventListener('input', (e) => {
  const s = save.settings;
  switch (e.target.id) {
    case 'set-sens': s.sens = parseFloat(e.target.value); $('out-sens').textContent = s.sens.toFixed(2); break;
    case 'set-fov': s.fov = parseInt(e.target.value, 10); $('out-fov').textContent = s.fov; break;
    case 'set-auto': s.autoJump = e.target.checked; break;
    case 'set-invert': s.invertY = e.target.checked; break;
    case 'set-sprintfov': s.sprintFov = e.target.checked; break;
    case 'set-hints': s.hints = e.target.checked; break;
    case 'set-fps': s.showFps = e.target.checked; break;
    default: return;
  }
  applySettings();
  markDirty();
});

function applySettings() {
  const s = save.settings;
  if (player) player.autoJump = s.autoJump;
  ui.keys.hidden = !s.hints;
  ui.fps.hidden = !s.showFps;
  if (gfx.quality !== s.quality) gfx.setQuality(s.quality);
  if (s.resolution !== 'auto') gfx.setRenderScale(s.resolution);
  gfx.camera.fov = s.fov;
  gfx.camera.updateProjectionMatrix();
}

function refreshCoinsAndBadges() {
  const p = backend.profile;
  document.querySelectorAll('.js-coins').forEach((el) => (el.textContent = p.coins));
  const n = p.missions.filter((m) => m.done).length;
  document.querySelectorAll('.js-badge').forEach((el) => { el.hidden = n === 0; el.textContent = n; });
  const r = p.requests || 0;
  document.querySelectorAll('.js-req').forEach((el) => { el.hidden = r === 0; el.textContent = r; });
}

// ---------- Input ----------
const input = { f: false, b: false, l: false, r: false, jump: false, jumpPressed: false, sprint: false, crouch: false };
const KEYMAP = {
  KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
  Space: 'jump', ShiftLeft: 'sprint', ShiftRight: 'sprint', ControlLeft: 'sprint', KeyC: 'crouch', KeyZ: 'crouch',
};

window.addEventListener('keydown', (e) => {
  if (chatOpen) return;
  if (modal) {
    if (e.target.tagName === 'INPUT' && e.code !== 'Escape') return; // typing a friend code
    // Esc, or the same key that opened the tab, closes it.
    const same = { KeyB: 'shop', KeyM: 'missions', KeyN: 'skin', KeyP: 'players' }[e.code] === modal;
    if (e.code === 'Escape' || same) { e.preventDefault(); closeModal(); }
    return;
  }
  if (state !== 'playing') return;
  const k = KEYMAP[e.code];
  if (k) {
    if (k === 'jump' && !e.repeat) input.jumpPressed = true;
    input[k] = true;
    e.preventDefault();
  }
  if (!round.active) return;
  if (e.code === 'KeyR') goCheckpoint();
  if (e.code === 'KeyB') { clearInput(); openModal('shop'); }
  if (e.code === 'KeyM') { clearInput(); openModal('missions'); }
  if (e.code === 'KeyN') { clearInput(); openModal('skin'); }
  if (e.code === 'KeyP') { clearInput(); openModal('players'); }
  if ((e.code === 'KeyT' || e.code === 'Enter') && multiplayer()) { e.preventDefault(); openChat(); }
});
function goCheckpoint() {
  if (!round.active) return;
  backend.reset(false); // going back on purpose doesn't count as a reset
  player.respawn(checkpoint());
  backend.posNow(posOf(player));
  snapCamera();
  toast('Back to checkpoint');
}

// On-screen controls (only shown in touch mode while playing).
const touch = new TouchControls(input, {
  look(dx, dy) {
    if (state !== 'playing' || !player) return;
    const k = TOUCH_SENS * save.settings.sens;
    player.yaw -= dx * k;
    player.pitch -= dy * k * (save.settings.invertY ? -1 : 1);
    player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, player.pitch));
  },
  pause() { clearInput(); setState('paused'); },
  checkpoint: goCheckpoint,
  open(name) { clearInput(); openModal(name); },
  chat() { openChat(); },
});

function setTouchMode(on) {
  if (on === touchMode) return;
  touchMode = on;
  document.body.classList.toggle('touch', on);
  touch.show(state === 'playing' && on);
}
document.body.classList.toggle('touch', touchMode);
window.addEventListener('pointerdown', (e) => setTouchMode(e.pointerType !== 'mouse'), true);

window.addEventListener('keyup', (e) => { const k = KEYMAP[e.code]; if (k) input[k] = false; });
window.addEventListener('blur', clearInput);
function clearInput() { for (const k in input) input[k] = false; }

document.addEventListener('mousemove', (e) => {
  if (state !== 'playing' || !player || document.pointerLockElement !== canvas) return;
  const sens = BASE_SENS * save.settings.sens;
  player.yaw -= e.movementX * sens;
  player.pitch -= e.movementY * sens * (save.settings.invertY ? -1 : 1);
  player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, player.pitch));
});

// ---------- HUD helpers ----------
let toastTimer = 0;
function toast(text) {
  ui.toast.textContent = text;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 1600);
}

function note(text) {
  const el = document.createElement('div');
  el.className = 'note';
  el.textContent = text;
  ui.notes.appendChild(el);
  setTimeout(() => el.remove(), 3100);
}

function flash(color = '#d21f12') {
  ui.flash.style.background = color;
  ui.flash.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => ui.flash.classList.remove('on')));
}

const fmt = (t) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};
const fmtClock = (t) => {
  const c = Math.max(0, Math.ceil(t));
  return `${Math.floor(c / 60)}:${String(c % 60).padStart(2, '0')}`;
};
const posOf = (p) => ({ x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: p.yaw, pitch: p.pitch });

// ---------- Game events ----------
function onDeath() {
  if (backend.boosts.shield > 0 && player.pos.y > -5) {
    backend.shieldUsed();
    const left = backend.boosts.shield;
    player.invuln = 1.5;
    player.vel.y = 9;
    flash('#4aa3ff');
    toast(left ? `Shield saved you! (${left} left)` : 'Shield saved you!');
    return;
  }
  round.resets++;
  backend.reset(true);
  player.respawn(checkpoint());
  backend.posNow(posOf(player));
  snapCamera();
  flash();
  toast(round.topFloor > 1 ? 'Back to checkpoint!' : 'Back to the bottom!');
}

function onNewFloor(floor) {
  round.topFloor = floor;
  backend.floor(floor); // offline this pays out; online the server works it out from our position
  if (floor <= round.floors) {
    toast(`Floor ${floor} · ${STYLE_NAMES[world.styles[floor - 1]]}`);
    note('Checkpoint saved');
  }
}

function onFinished({ time, earned, best, resets }) {
  round.won = true;
  refreshCoinsAndBadges();
  if (multiplayer()) {
    // Shared tower: stay in the world and watch the others until the next round starts.
    toast(`Spire cleared! ${fmt(time)}`);
    note(`+${earned} coins this tower`);
    flash('#7ee36a');
    return;
  }
  ui.winTime.textContent = fmt(time);
  ui.winResets.textContent = String(resets);
  ui.winCoins.textContent = `+${earned}`;
  ui.winBest.textContent = fmt(best);
  ui.winNext.textContent = '';
  setState('won');
  if (document.pointerLockElement) document.exitPointerLock();
}

// ---------- Fixed-step simulation with smooth camera ----------
let acc = 0;
const prevPos = { x: 0, y: 0, z: 0 };
let landT = 1, landAmp = 0; // landing camera dip

function snapCamera() {
  if (!player) return;
  prevPos.x = player.pos.x; prevPos.y = player.pos.y; prevPos.z = player.pos.z;
}

function update(dt) {
  if (!round.active) { menuCamera(dt); return; } // waiting for the server to send the tower
  round.timeLeft -= dt;
  if (!round.won) round.elapsed += dt;

  acc += dt;
  let steps = 0, jumps = 0;
  while (acc >= STEP && steps < 15) {
    acc -= STEP;
    steps++;
    prevPos.x = player.pos.x; prevPos.y = player.pos.y; prevPos.z = player.pos.z;
    const ev = player.update(STEP, input);
    if (ev.jumped) jumps++;
    if (ev.landed > 6) { landT = 0; landAmp = Math.min(0.14, ev.landed * 0.008); }
    if (ev.died) { onDeath(); continue; }
    if (ev.finished && !round.finishSent) {
      round.finishSent = true;
      backend.posNow(posOf(player)); // make sure the server sees us on the finish pad first
      backend.finish({ elapsed: round.elapsed, timeLeft: round.timeLeft });
      if (state !== 'playing') return; // offline win screen is up
    }
  }
  if (steps === 15) acc = 0; // very slow frame: don't try to catch up forever
  if (jumps) backend.jumps(jumps);

  crumbles.update(dt, player);
  coinField.update(dt);
  for (const i of coinField.collect(player.pos)) backend.coin(i);

  const floor = world.floorAt(player.pos.y);
  if (floor > round.topFloor) onNewFloor(floor);
  backend.pos(posOf(player));

  if (round.timeLeft <= 0) {
    round.timeLeft = 0;
    if (!backend.online) { flash('#ffb347'); backend.timeUp(); return; } // online the server starts the next round
  }

  // HUD
  setText(ui.floor, floor > round.floors ? 'Top' : `${floor} / ${round.floors}`);
  setText(ui.time, fmtClock(round.timeLeft));
  ui.timeChip.classList.toggle('low', round.timeLeft <= 30);
  setText(ui.resets, String(round.resets));

  // Camera: blend between the last two physics steps, plus bobbing and the landing dip.
  const a = acc / STEP;
  const px = prevPos.x + (player.pos.x - prevPos.x) * a;
  const py = prevPos.y + (player.pos.y - prevPos.y) * a;
  const pz = prevPos.z + (player.pos.z - prevPos.z) * a;
  landT += dt;
  const dip = landT < 0.22 ? -Math.sin((landT / 0.22) * Math.PI) * landAmp : 0;

  const cam = gfx.camera;
  const speed = Math.hypot(player.vel.x, player.vel.z);
  const bob = player.onGround ? Math.min(speed / 5, 1) : 0;
  const ph = player.walkDist * 1.9;
  cam.position.set(
    px + Math.cos(player.yaw) * Math.sin(ph) * 0.03 * bob,
    py + player.eye + Math.abs(Math.cos(ph)) * 0.04 * bob + dip,
    pz - Math.sin(player.yaw) * Math.sin(ph) * 0.03 * bob,
  );
  cam.rotation.set(player.pitch, player.yaw, 0);
  const targetFov = save.settings.fov + (player.sprinting && save.settings.sprintFov ? 9 : 0);
  if (Math.abs(cam.fov - targetFov) > 0.05) {
    cam.fov += (targetFov - cam.fov) * (1 - Math.exp(-10 * dt));
    cam.updateProjectionMatrix();
  }
}

// While the pause screen is up in a shared tower the round keeps going, so keep the clock and other players moving.
function backgroundTick(dt) {
  if (!round.active || !multiplayer()) return;
  round.timeLeft = Math.max(0, round.timeLeft - dt);
  if (!round.won) round.elapsed += dt;
}

// ---------- FPS counter + automatic resolution ----------
let fpsFrames = 0, fpsTime = 0, goodSeconds = 0;
function trackFps(dt) {
  fpsFrames++;
  fpsTime += dt;
  if (fpsTime < 1) return;
  const fps = fpsFrames / fpsTime;
  fpsFrames = 0; fpsTime = 0;
  if (save.settings.showFps) setText(ui.fps, `${Math.round(fps)} FPS · ${Math.round(gfx.renderScale * 100)}%`);
  if (save.settings.resolution !== 'auto' || state !== 'playing') return;
  if (fps < 50 && gfx.renderScale > 0.5) { gfx.setRenderScale(gfx.renderScale - 0.1); goodSeconds = 0; }
  else if (fps > 58) { if (++goodSeconds >= 3 && gfx.renderScale < 1) { gfx.setRenderScale(gfx.renderScale + 0.05); goodSeconds = 0; } }
  else goodSeconds = 0;
}

// ---------- Loop ----------
let last = performance.now();
let orbit = 0;

// Slow orbit around the tower behind the menus.
function menuCamera(dt) {
  orbit += dt * 0.1;
  const r = 40, cx = world.center.x, cz = world.center.z;
  gfx.camera.position.set(cx + Math.cos(orbit) * r, world.top * 0.5 + 6, cz + Math.sin(orbit) * r);
  gfx.camera.lookAt(cx, world.top * 0.45, cz);
  coinField.update(dt);
}

function frame(now) {
  const raw = (now - last) / 1000;
  const dt = Math.min(raw, 0.1);
  last = now;
  trackFps(raw);

  if (state === 'playing') update(dt);
  else {
    backgroundTick(dt);
    if (state === 'menu' || state === 'won' || (modal && modalFrom !== 'playing' && modalFrom !== 'paused')) menuCamera(dt);
  }
  remotes.update(dt);

  gfx.render(dt);
  requestAnimationFrame(frame);
}

// Handy for debugging in the browser console: __spire.player.pos
window.__spire = { get player() { return player; }, get world() { return world; }, get backend() { return backend; }, get skinPreview() { return skinPreview; }, input, round, save, gfx, remotes };

buildTower(randomSeed(), 5); // a tower to look at behind the menu
applySettings();
refreshCoinsAndBadges();
setState('menu');
connect();
requestAnimationFrame(frame);
