// Friends: requests, accepting, removing, and the "Players" tab's list of who's online.
// Each profile has a public friend code (pid). The secret login token is never shown to anyone.
// A friend entry keeps the last name we saw, so offline friends still show up with a name.
import { profileView } from '../src/rules.js';

const MAX_FRIENDS = 100, MAX_REQUESTS = 50, MAX_ONLINE_LIST = 60;
const PID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const newPid = () => Array.from({ length: 8 }, () => PID_CHARS[Math.floor(Math.random() * PID_CHARS.length)]).join('');
export const cleanPid = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

// Old profiles from before friends existed get the new fields.
export function ensureSocial(profile) {
  profile.friends ??= [];
  profile.requestsIn ??= [];
  profile.requestsOut ??= [];
}

const has = (list, pid) => list.some((e) => e.pid === pid);
const drop = (list, pid) => { const i = list.findIndex((e) => e.pid === pid); if (i >= 0) list.splice(i, 1); };
const add = (list, pid, name) => { if (!has(list, pid)) list.push({ pid, name }); };

export class Friends {
  constructor(lobby) {
    this.lobby = lobby;
    this.byPid = new Map(); // pid -> online client
  }

  online(c) { ensureSocial(c.profile); this.byPid.set(c.profile.pid, c); }
  offline(c) {
    if (!c.profile || this.byPid.get(c.profile.pid) !== c) return;
    this.byPid.delete(c.profile.pid);
    // Still open in another tab or device? Then they're still online.
    for (const other of this.lobby.clients.values()) {
      if (other !== c && other.profile?.pid === c.profile.pid) { this.byPid.set(c.profile.pid, other); break; }
    }
  }

  // Loads another player's profile, online or not. Returns { profile, save, client } or null.
  async load(pid) {
    const client = this.byPid.get(pid);
    if (client) {
      return {
        profile: client.profile, client,
        save: () => { client.saveProfile(); client.send({ t: 'profile', profile: profileView(client.profile) }); },
      };
    }
    const r = await this.lobby.store.getByPid(pid);
    if (!r) return null;
    ensureSocial(r.profile);
    return { profile: r.profile, client: null, save: () => this.lobby.store.save(r.token, r.profile) };
  }

  where(client) {
    if (!client) return { where: 'Offline', canJoin: false };
    const room = client.room;
    if (!room) return { where: 'In the menu', canJoin: false };
    if (room.kind === 'solo') return { where: 'Playing solo', canJoin: false };
    return { where: room.kind === 'private' ? 'Private room' : 'Public room', canJoin: !room.full, room };
  }

  async action(c, m) {
    const me = c.profile;
    const pid = cleanPid(m.pid);
    const err = (text) => c.send({ t: 'error', text });
    if (!pid) return err('Enter a friend code');
    if (pid === me.pid) return err("That's your own code");
    const other = await this.load(pid);
    if (!other) return err('No player with that friend code');
    const them = other.profile;

    switch (m.action) {
      case 'add': {
        if (has(me.friends, pid)) return err(`${them.name} is already your friend`);
        if (has(me.requestsIn, pid)) return this.accept(c, other); // they asked first: just accept
        if (has(me.requestsOut, pid)) return err('Request already sent');
        if (me.friends.length >= MAX_FRIENDS) return err('Your friends list is full');
        if (them.requestsIn.length >= MAX_REQUESTS) return err(`${them.name} has too many requests waiting`);
        add(me.requestsOut, pid, them.name);
        add(them.requestsIn, me.pid, me.name);
        other.save();
        if (other.client) other.client.send({ t: 'note', text: `${me.name} sent you a friend request (P)` });
        c.send({ t: 'note', text: `Friend request sent to ${them.name}` });
        break;
      }
      case 'accept':
        if (!has(me.requestsIn, pid)) return err('No request from that player');
        return this.accept(c, other);
      case 'decline':
        drop(me.requestsIn, pid);
        drop(them.requestsOut, me.pid);
        other.save();
        break;
      case 'cancel':
        drop(me.requestsOut, pid);
        drop(them.requestsIn, me.pid);
        other.save();
        break;
      case 'remove':
        drop(me.friends, pid);
        drop(them.friends, me.pid);
        other.save();
        break;
      default: return;
    }
    this.saveMe(c);
  }

  accept(c, other) {
    const me = c.profile, them = other.profile;
    if (me.friends.length >= MAX_FRIENDS) return c.send({ t: 'error', text: 'Your friends list is full' });
    drop(me.requestsIn, them.pid);
    drop(them.requestsOut, me.pid);
    add(me.friends, them.pid, them.name);
    add(them.friends, me.pid, me.name);
    other.save();
    if (other.client) other.client.send({ t: 'note', text: `${me.name} accepted your friend request` });
    c.send({ t: 'note', text: `You and ${them.name} are now friends` });
    this.saveMe(c);
  }

  saveMe(c) {
    c.saveProfile();
    c.send({ t: 'profile', profile: profileView(c.profile) });
    this.send(c);
  }

  // Everything the Players tab shows.
  send(c) {
    const me = c.profile;
    const entry = (cl) => ({ pid: cl.profile.pid, name: cl.profile.name, skin: cl.profile.skin });
    const fresh = (e) => { const cl = this.byPid.get(e.pid); if (cl) e.name = cl.profile.name; return e; }; // keep names up to date

    const friends = me.friends.map(fresh).map((f) => {
      const cl = this.byPid.get(f.pid);
      const w = this.where(cl);
      return { pid: f.pid, name: f.name, skin: cl ? cl.profile.skin : null, online: !!cl, where: w.where, canJoin: w.canJoin && w.room !== c.room };
    }).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));

    // Room-mates first, then everyone else who is online.
    const others = [...this.byPid.values()].filter((cl) => cl !== c && cl.ws.readyState === 1);
    others.sort((a, b) => ((b.room && b.room === c.room) - (a.room && a.room === c.room)) || a.profile.name.localeCompare(b.profile.name));
    const online = others.slice(0, MAX_ONLINE_LIST).map((cl) => ({
      ...entry(cl),
      where: this.where(cl).where,
      sameRoom: !!c.room && cl.room === c.room,
    }));

    c.send({
      t: 'social',
      me: { pid: me.pid, name: me.name },
      friends,
      incoming: me.requestsIn.map(fresh),
      outgoing: me.requestsOut.map(fresh),
      online,
      onlineTotal: others.length,
    });
  }

  // Join the room a friend is playing in (public or private).
  joinFriend(c, pid) {
    const err = (text) => c.send({ t: 'error', text, join: true });
    if (!has(c.profile.friends, pid)) return err('You can only join friends');
    const w = this.where(this.byPid.get(pid));
    if (!w.room) return err(w.where === 'Offline' ? 'Your friend is offline' : "Your friend isn't in a room you can join");
    if (!w.canJoin) return err("Your friend's room is full");
    return w.room;
  }
}
