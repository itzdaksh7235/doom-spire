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

  save(token, profile) {
    this.data[token] = profile;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), SAVE_DELAY);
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
    this.pool = new pg.Pool({ connectionString: this.url, ssl: local ? false : { rejectUnauthorized: false } });
    await this.pool.query(`create table if not exists profiles (
      token text primary key,
      data jsonb not null,
      updated_at timestamptz not null default now()
    )`);
    console.log('Profiles: Postgres');
  }

  async get(token) {
    const r = await this.pool.query('select data from profiles where token = $1', [token]);
    return r.rows[0] ? r.rows[0].data : null;
  }

  save(token, profile) {
    this.pending.set(token, profile);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), SAVE_DELAY);
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const items = [...this.pending];
    this.pending.clear();
    for (const [token, data] of items) {
      await this.pool.query(
        `insert into profiles (token, data, updated_at) values ($1, $2, now())
         on conflict (token) do update set data = excluded.data, updated_at = now()`,
        [token, data],
      );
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
