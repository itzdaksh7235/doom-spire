// Everyone who is connected, and which room they're in.
// Handles hello/welcome (guest profiles by token), matchmaking, private room codes and rate limits.
import { randomBytes } from 'node:crypto';
import { Room } from './room.js';
import { blankProfile, profileView, claimMission } from '../src/rules.js';
import { cleanSkin } from '../src/skins.js';
import { Friends, newPid, cleanPid } from './friends.js';
import { cleanUsername, checkPassword, hashPassword, verifyPassword, LoginLimiter } from './accounts.js';

const MAX_PER_IP = 12; // open connections from one network address (a family or school can share one)

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I mix-ups
const PUBLIC_MAX = 12, PRIVATE_MAX = 12;
const TICK_MS = 66;          // ~15 snapshots a second
const MSG_PER_SEC = 60;      // positions are 15/s, so this leaves lots of room

export function cleanName(raw) {
  const name = String(raw || '').replace(/[^\w \-.]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return name.length >= 3 ? name : null;
}

class Client {
  constructor(lobby, ws, id) {
    this.lobby = lobby;
    this.ws = ws;
    this.id = id;
    this.token = null;
    this.profile = null;
    this.room = null;
    this.play = null;
    this.msgCount = 0;
    this.msgWindow = Date.now();
  }

  get name() { return this.profile ? this.profile.name : 'Player'; }

  sendRaw(data) { if (this.ws.readyState === 1) this.ws.send(data); }
  send(msg) { this.sendRaw(JSON.stringify(msg)); }
  close() { try { this.ws.close(); } catch { /* already closed */ } }
  saveProfile() { if (this.token) this.lobby.store.save(this.token, this.profile); }

  // Returns false when the client is sending too much.
  rateOk() {
    const now = Date.now();
    if (now - this.msgWindow >= 1000) { this.msgWindow = now; this.msgCount = 0; }
    return ++this.msgCount <= MSG_PER_SEC;
  }
}

export class Lobby {
  constructor(store) {
    this.store = store;
    this.clients = new Map();
    this.rooms = new Set();
    this.byCode = new Map();
    this.nextId = 1;
    this.lastCount = 0;
    this.tickNo = 0;
    this.friends = new Friends(this);
    this.live = new Map();     // token -> { profile, n }: one shared profile object when an account is open in several places
    this.perIp = new Map();    // ip -> open connections
    this.claiming = new Set(); // usernames being registered right now
    this.logins = new LoginLimiter();
    setInterval(() => this.tick(), TICK_MS);
  }

  connect(ws, ip = '?') {
    const open = (this.perIp.get(ip) || 0) + 1;
    if (open > MAX_PER_IP) { ws.close(1008, 'Too many connections'); return; }
    this.perIp.set(ip, open);
    const c = new Client(this, ws, this.nextId++);
    c.ip = ip;
    ws.on('message', (data) => {
      if (!c.rateOk()) { if (c.msgCount > MSG_PER_SEC * 3) c.close(); return; }
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      this.handle(c, m).catch((e) => {
        console.error('message error', e);
        c.send({ t: 'error', text: 'Something went wrong. Please try again.' });
      });
    });
    ws.on('close', () => {
      const n = (this.perIp.get(ip) || 1) - 1;
      if (n > 0) this.perIp.set(ip, n); else this.perIp.delete(ip);
      this.friends.offline(c);
      if (c.room) this.leaveRoom(c);
      if (c.profile) {
        c.saveProfile();
        const live = this.live.get(c.token);
        if (live && --live.n <= 0) this.live.delete(c.token);
      }
      this.clients.delete(c.id);
    });
    ws.on('error', () => {});
    // Kick anyone who never says hello.
    setTimeout(() => { if (!c.profile) c.close(); }, 5000);
  }

  async handle(c, m) {
    if (!c.profile) {
      if (m.t !== 'hello') return;
      return this.hello(c, m);
    }
    switch (m.t) {
      case 'join': return this.join(c, m);
      case 'leave': if (c.room) this.leaveRoom(c); return;
      case 'claim': {
        const paid = claimMission(c.profile, String(m.id));
        if (paid) { c.send({ t: 'note', text: `+${paid} coins` }); }
        c.send({ t: 'profile', profile: profileView(c.profile) });
        c.saveProfile();
        return;
      }
      case 'name': {
        const name = cleanName(m.name);
        if (!name) return c.send({ t: 'error', text: 'Names need 3-16 letters or numbers' });
        c.profile.name = name;
        c.saveProfile();
        c.send({ t: 'profile', profile: profileView(c.profile) });
        if (c.room) c.room.sendRoster();
        return;
      }
      case 'skin': {
        const now = Date.now();
        if (now - (c.lastSkin || 0) < 300) return; // the game already waits a moment before sending
        c.lastSkin = now;
        c.profile.skin = cleanSkin(m.skin);
        c.saveProfile();
        if (c.room) c.room.sendRoster();
        return;
      }
      case 'social': {
        const now = Date.now();
        if (now - (c.lastSocial || 0) < 900) return;
        c.lastSocial = now;
        return this.friends.send(c);
      }
      case 'friend': return this.friends.action(c, m);
      case 'register': return this.register(c, m);
      case 'login': return this.login(c, m);
      default:
        if (c.room) c.room.handle(c, m);
    }
  }

  async hello(c, m) {
    let token = typeof m.token === 'string' && /^[a-f0-9]{32}$/.test(m.token) ? m.token : null;
    // If this profile is already open somewhere (another tab or device), share the same object so nothing is lost.
    let profile = token ? (this.live.get(token)?.profile || await this.store.get(token)) : null;
    if (!profile) {
      // New guest: start from the name and skin chosen on this device.
      token = randomBytes(16).toString('hex');
      profile = blankProfile(cleanName(m.name) || `Guest${Math.floor(1000 + Math.random() * 9000)}`);
      if (m.skin) profile.skin = cleanSkin(m.skin);
    }
    // For an existing profile the server's copy wins, so logging in on a new device brings your own look and name.
    profile.skin = cleanSkin(profile.skin);
    // A public friend code, so people can add each other without seeing the secret token.
    if (!profile.pid) {
      let pid;
      do pid = newPid(); while (await this.store.getByPid(pid));
      profile.pid = pid;
    }
    if (c.ws.readyState !== 1) return; // left while we were loading
    c.token = token;
    c.profile = profile;
    const live = this.live.get(token);
    if (live) live.n++; else this.live.set(token, { profile, n: 1 });
    this.clients.set(c.id, c);
    this.friends.online(c);
    c.saveProfile();
    c.send({ t: 'welcome', id: c.id, token, profile: profileView(profile), online: this.clients.size });
  }

  // ---------- Accounts ----------
  async register(c, m) {
    const err = (text) => c.send({ t: 'error', text });
    if (c.profile.account) return err('This profile already has an account');
    if (!this.logins.allow(c.ip)) return err('Too many tries. Wait a minute.');
    const username = cleanUsername(m.username);
    if (!username) return err('Usernames need 3-16 letters, numbers or _');
    const bad = checkPassword(m.password);
    if (bad) return err(bad);
    if (this.claiming.has(username)) return err('That username is taken');
    this.claiming.add(username);
    try {
      if (await this.store.getByUsername(username)) return err('That username is taken');
      c.profile.account = { username, ...(await hashPassword(String(m.password))), created: Date.now() };
      c.saveProfile();
      c.send({ t: 'profile', profile: profileView(c.profile) });
      c.send({ t: 'account', ok: true, text: `Account created. Log in as ${username} on any device.` });
    } finally {
      this.claiming.delete(username);
    }
  }

  async login(c, m) {
    const err = (text) => c.send({ t: 'error', text });
    if (!this.logins.allow(c.ip)) return err('Too many tries. Wait a minute.');
    const username = cleanUsername(m.username);
    const found = username ? await this.store.getByUsername(username) : null;
    if (!found || !(await verifyPassword(m.password, found.profile.account))) return err('Wrong username or password');
    // The client keeps this token and reconnects as that profile.
    c.send({ t: 'login', token: found.token });
  }

  join(c, m) {
    let room = null;
    if (m.mode === 'public') {
      room = [...this.rooms].find((r) => r.kind === 'public' && !r.full && r !== c.room) || this.makeRoom('public');
    } else if (m.mode === 'create') {
      room = this.makeRoom('private');
    } else if (m.mode === 'code') {
      room = this.byCode.get(String(m.code || '').toUpperCase().trim());
      if (room && room === c.room) return;
      if (!room) return c.send({ t: 'error', text: 'No room with that code', join: true });
      if (room.full) return c.send({ t: 'error', text: 'That room is full', join: true });
    } else if (m.mode === 'friend') {
      room = this.friends.joinFriend(c, cleanPid(m.code));
      if (!room) return;
    } else if (m.mode === 'solo') {
      room = this.makeRoom('solo');
    } else return;
    if (c.room === room) return;
    if (c.room) this.leaveRoom(c); // only leave once the new room is sure
    room.add(c);
  }

  makeRoom(kind) {
    let code = null;
    if (kind === 'private') {
      do {
        code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
      } while (this.byCode.has(code));
    }
    const room = new Room(this, kind, code, kind === 'solo' ? 1 : kind === 'public' ? PUBLIC_MAX : PRIVATE_MAX);
    this.rooms.add(room);
    if (code) this.byCode.set(code, room);
    return room;
  }

  leaveRoom(c) {
    const room = c.room;
    room.remove(c);
    c.saveProfile();
    if (room.size === 0) {
      this.rooms.delete(room);
      if (room.code) this.byCode.delete(room.code);
    }
  }

  tick() {
    this.tickNo++;
    for (const r of this.rooms) r.tick(true);
    // Tell everyone how many people are online, now and then.
    if (this.tickNo % 75 === 0 && this.clients.size !== this.lastCount) {
      this.lastCount = this.clients.size;
      const data = JSON.stringify({ t: 'online', count: this.clients.size });
      for (const c of this.clients.values()) c.sendRaw(data);
    }
  }

  stats() { return { players: this.clients.size, rooms: this.rooms.size }; }
}
