// Optional accounts: a guest can add a username + password to their profile,
// then log in with them on any other device to get the same coins, missions, skin and friends.
// Passwords are never stored: only a salted scrypt hash.
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

const KEY_LEN = 32;

export function cleanUsername(raw) {
  const u = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9_]{3,16}$/.test(u) ? u : null;
}

export function checkPassword(raw) {
  const p = String(raw || '');
  if (p.length < 6) return 'Passwords need at least 6 characters';
  if (p.length > 72) return 'That password is too long';
  return null;
}

const derive = (password, salt) => new Promise((resolve, reject) => {
  scrypt(password, salt, KEY_LEN, (err, key) => (err ? reject(err) : resolve(key)));
});

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await derive(password, salt)).toString('hex');
  return { salt, hash };
}

export async function verifyPassword(password, account) {
  if (!account || !account.salt || !account.hash) return false;
  const key = await derive(String(password || ''), account.salt);
  const want = Buffer.from(account.hash, 'hex');
  return want.length === key.length && timingSafeEqual(key, want);
}

// Slows down password guessing: a few tries per minute for each network address.
export class LoginLimiter {
  constructor(perMinute = 8) {
    this.perMinute = perMinute;
    this.hits = new Map(); // ip -> [timestamps]
  }

  allow(ip) {
    const now = Date.now();
    const list = (this.hits.get(ip) || []).filter((t) => now - t < 60_000);
    if (list.length >= this.perMinute) { this.hits.set(ip, list); return false; }
    list.push(now);
    this.hits.set(ip, list);
    if (this.hits.size > 5000) this.hits.clear(); // don't grow forever
    return true;
  }
}
