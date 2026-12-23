// Where player profiles (name, coins, missions, best time) are kept.
//   - No DATABASE_URL set: a JSON file in server/data/ (fine for playing on your own PC).
//   - DATABASE_URL set (e.g. a free Neon or Supabase Postgres): a "profiles" table.
// Both batch their writes so a busy game doesn't hammer the disk or database.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

const SAVE_DELAY = 1500;

class FileStore {
  constructor(file) {
    this.file = file;
    this.data = {};
    this.timer = null;
  }

  async init() {
    try { this.data = JSON.parse(await readFile(this.file, 'utf8')); } catch { this.data = {}; }
    console.log(`Profiles: file ${this.file} (${Object.keys(this.data).length} players)`);
  }

  async get(token) { return this.data[token] || null; }

  // Finds a profile by its public friend code. Returns { token, profile } or null.
  async getByPid(pid) {
    for (const [token, profile] of Object.entries(this.data)) if (profile.pid === pid) return { token, profile };
    return null;
  }

  async getByUsername(username) {
    for (const [token, profile] of Object.entries(this.data)) if (profile.account?.username === username) return { token, profile };
    return null;
  }

  save(token, profile) {
    this.data[token] = profile;
    if (!this.timer) this.timer = setTimeout(() => this.flush().catch((e) => console.error('save failed:', e.message)), SAVE_DELAY);
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.data));
    await rename(tmp, this.file); // write-then-rename, so a crash never leaves half a file
  }
}

class PgStore {
  constructor(url) {
    this.url = url;
    this.pending = new Map();
    this.timer = null;
  }

  async init() {
    const { default: pg } = await import('pg');
    const local = /localhost|127\.0\.0\.1/.test(this.url);
    this.pool = new pg.Pool({ connectionString: this.url, ssl: local ? false : { rejectUnauthorized: false }, max: 5 });
    // Hosted databases (like Neon) close idle connections. Without this handler that would crash the server.
    this.pool.on('error', (e) => console.error('database connection dropped:', e.message));
    await this.pool.query(`create table if not exists profiles (
      token text primary key,
      data jsonb not null,
      updated_at timestamptz not null default now()
    )`);
    await this.pool.query(`create index if not exists profiles_pid on profiles ((data->>'pid'))`);
    await this.pool.query(`create unique index if not exists profiles_username on profiles ((data->'account'->>'username'))`);
    console.log('Profiles: Postgres');
  }

  async get(token) {
    if (this.pending.has(token)) return this.pending.get(token); // saved a moment ago, not written yet
    const r = await this.pool.query('select data from profiles where token = $1', [token]);
    return r.rows[0] ? r.rows[0].data : null;
  }

  async getByPid(pid) {
    for (const [token, profile] of this.pending) if (profile.pid === pid) return { token, profile };
    const r = await this.pool.query(`select token, data from profiles where data->>'pid' = $1 limit 1`, [pid]);
    return r.rows[0] ? { token: r.rows[0].token, profile: r.rows[0].data } : null;
  }

  async getByUsername(username) {
    for (const [token, profile] of this.pending) if (profile.account?.username === username) return { token, profile };
    const r = await this.pool.query(`select token, data from profiles where data->'account'->>'username' = $1 limit 1`, [username]);
    return r.rows[0] ? { token: r.rows[0].token, profile: r.rows[0].data } : null;
  }

  save(token, profile) {
    this.pending.set(token, profile);
    if (!this.timer) this.timer = setTimeout(() => this.flush().catch((e) => console.error('save failed:', e.message)), SAVE_DELAY);
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const items = [...this.pending];
    this.pending.clear();
    for (const [token, data] of items) {
      try {
        await this.pool.query(
          `insert into profiles (token, data, updated_at) values ($1, $2, now())
         on conflict (token) do update set data = excluded.data, updated_at = now()`,
          [token, data],
        );
      } catch (e) {
        // Couldn't save (database briefly unreachable): keep it and try again shortly.
        console.error('save failed, retrying:', e.message);
        if (!this.pending.has(token)) this.pending.set(token, data);
        if (!this.timer) this.timer = setTimeout(() => this.flush().catch((e) => console.error('save failed:', e.message)), 5000);
      }
    }
  }
}

export async function createStore(rootDir) {
  const store = process.env.DATABASE_URL
    ? new PgStore(process.env.DATABASE_URL)
    : new FileStore(path.join(rootDir, 'server', 'data', 'profiles.json'));
  await store.init();
  return store;
}
