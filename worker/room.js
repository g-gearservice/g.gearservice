// The team's live room: one Durable Object ("vanguard") that every open Companior holds a WebSocket to.
// It keeps the chat log, the roster, and each member's last compare result per folder (SQLite), and pushes changes
// to everyone the moment they happen. Sockets hibernate, so an idle room costs nothing.
//
// Client -> room   { t: 'hello', key, id, name }            first message; anything else before it is ignored
//                  { t: 'say', text }                       chat
//                  { t: 'status', folder, diff, same, base, rows }   my folder vs the baseline published at `base`;
//                                                           rows = the first differing files, [[path, 'diff'|'local'|'team']]
// Room -> client   { t: 'ready', msgs, members, status, online }   after a good hello
//                  { t: 'msg', m } | { t: 'status', s } | { t: 'who', members, online } | { t: 'folders' }
// A browser can't set headers on a WebSocket, so the team key travels in the hello, not in the URL.
// It is also the index of the file store (R2): which fingerprints are stored and how many bytes, so the Worker can
// answer "which of these 20,000 files are missing" in one call instead of one R2 request per file.
// ponytail: one room, one channel, no rate limit, last 5000 messages kept. Split per channel when the team asks.
// ponytail: stored files are never collected, so the store only grows (the Worker stops uploads at its cap).
// Add a sweep against the baselines in KV when it fills.
import { DurableObject } from 'cloudflare:workers';

export const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
export async function sameKey(given, want) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, want].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

const KEEP_MSGS = 5000, HISTORY = 200, MAX_SOCKETS = 200, MEMBER_TTL = 30 * 864e5, ROWS = 40;
const STATES = new Set(['diff', 'local', 'team']);
const int = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS msg (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, client TEXT, by TEXT, text TEXT);
      CREATE TABLE IF NOT EXISTS member (client TEXT PRIMARY KEY, name TEXT, seen INTEGER);
      CREATE TABLE IF NOT EXISTS status (client TEXT, folder TEXT, diff INTEGER, same INTEGER, base INTEGER, at INTEGER, PRIMARY KEY (client, folder));
      CREATE TABLE IF NOT EXISTS blob (hash TEXT PRIMARY KEY, size INTEGER);
    `);
    try { this.sql.exec("ALTER TABLE status ADD COLUMN paths TEXT DEFAULT '[]'"); } catch {} // rooms made before rows existed
  }

  async fetch(req) {
    // /notify and /blobs are only ever called by the Worker itself (the public route forwards /api/live and nothing else)
    const path = new URL(req.url).pathname;
    if (path === '/blobs') {
      const { has, add } = await req.json();
      if (add) this.sql.exec('INSERT OR IGNORE INTO blob (hash, size) VALUES (?, ?)', add[0], add[1]);
      const missing = (has || []).filter((h) => !this.sql.exec('SELECT 1 FROM blob WHERE hash = ?', h).toArray().length);
      return Response.json({ missing, used: this.sql.exec('SELECT coalesce(sum(size), 0) AS n FROM blob').one().n });
    }
    if (path === '/notify') {
      const { gone } = await req.json();
      if (gone) this.sql.exec('DELETE FROM status WHERE folder = ?', gone);
      this.send({ t: 'folders' });
      return new Response('ok');
    }
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('room is full', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // to every socket that has said hello
  send(obj, except) {
    const s = JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except && ws.deserializeAttachment()) try { ws.send(s); } catch {}
  }
  who(except) {
    const online = new Set();
    for (const ws of this.ctx.getWebSockets()) { const a = ws !== except && ws.deserializeAttachment(); if (a) online.add(a.id); }
    return { members: this.sql.exec('SELECT client, name, seen FROM member').toArray(), online: [...online] };
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 16000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment();
    const now = Date.now();

    if (!me) {
      if (!m || m.t !== 'hello' || !this.env.BOARD_KEY || !(await sameKey(str(m.key, 200), this.env.BOARD_KEY))) return ws.close(4001, 'bad key');
      const id = str(m.id, 40), name = str(m.name, 60).trim() || '팀원';
      if (!/^[a-z0-9]{6,40}$/.test(id)) return ws.close(4002, 'bad id');
      ws.serializeAttachment({ id, name });
      this.sql.exec('INSERT INTO member (client, name, seen) VALUES (?, ?, ?) ON CONFLICT(client) DO UPDATE SET name = excluded.name, seen = excluded.seen', id, name, now);
      this.sql.exec('DELETE FROM member WHERE seen < ?', now - MEMBER_TTL);
      this.sql.exec('DELETE FROM status WHERE client NOT IN (SELECT client FROM member)');
      const msgs = this.sql.exec('SELECT id, at, client, by, text FROM msg ORDER BY id DESC LIMIT ?', HISTORY).toArray().reverse();
      const status = this.sql.exec('SELECT client, folder, diff, same, base, at, paths FROM status').toArray().map(({ paths, ...s }) => ({ ...s, rows: JSON.parse(paths) }));
      const who = this.who();
      ws.send(JSON.stringify({ t: 'ready', msgs, status, ...who }));
      this.send({ t: 'who', ...who }, ws);
      return;
    }

    if (m.t === 'say') {
      const text = str(m.text, 2000).trim();
      if (!text) return;
      const { id } = this.sql.exec('INSERT INTO msg (at, client, by, text) VALUES (?, ?, ?, ?) RETURNING id', now, me.id, me.name, text).one();
      if (id % 200 === 0) this.sql.exec('DELETE FROM msg WHERE id <= ?', id - KEEP_MSGS);
      this.send({ t: 'msg', m: { id, at: now, client: me.id, by: me.name, text } });
    } else if (m.t === 'status') {
      const folder = str(m.folder, 16);
      if (!/^[a-z0-9]{6,16}$/.test(folder)) return;
      const rows = (Array.isArray(m.rows) ? m.rows : []).slice(0, ROWS).filter((r) => Array.isArray(r) && str(r[0], 200) && STATES.has(r[1])).map((r) => [str(r[0], 200), r[1]]);
      const s = { client: me.id, folder, diff: int(m.diff), same: int(m.same), base: int(m.base), at: now, rows };
      this.sql.exec('INSERT OR REPLACE INTO status (client, folder, diff, same, base, at, paths) VALUES (?, ?, ?, ?, ?, ?, ?)', s.client, s.folder, s.diff, s.same, s.base, s.at, JSON.stringify(rows));
      this.send({ t: 'status', s });
    }
  }

  webSocketClose(ws) {
    const me = ws.deserializeAttachment();
    try { ws.close(); } catch {}
    if (!me) return;
    this.sql.exec('UPDATE member SET seen = ? WHERE client = ?', Date.now(), me.id);
    this.send({ t: 'who', ...this.who(ws) }, ws);
  }
  webSocketError(ws) { this.webSocketClose(ws); }
}
