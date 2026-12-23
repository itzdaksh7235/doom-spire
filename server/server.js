// Doom Spire server: serves the game's files and runs multiplayer on /ws.
// Settings come from environment variables, so going online needs no code changes:
//   PORT          port to listen on (hosts like Render set this for you). Default 5173.
//   DATABASE_URL  Postgres connection string for saving profiles. Default: a JSON file.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createStore } from './store.js';
import { Lobby } from './lobby.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 5173;

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
// Only these files are served: never the server code, saves or node_modules.
const ALLOWED = [/^\/index\.html$/, /^\/style\.css$/, /^\/src\/[\w-]+\.js$/];

const store = await createStore(ROOT);
const lobby = new Lobby(store);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  if (p === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, ...lobby.stats() }));
  }
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  if (!ALLOWED.some((r) => r.test(p))) { res.writeHead(404); return res.end('Not found'); }
  try {
    const body = await readFile(path.join(ROOT, p));
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)], 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', (ws) => lobby.connect(ws));

server.listen(PORT, () => {
  console.log(`Doom Spire running: http://localhost:${PORT}`);
});

async function shutdown() {
  try { await store.flush(); } catch (e) { console.error(e); }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
