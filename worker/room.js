// A workspace's live room: one Durable Object per workspace ("vanguard", "w:<id>") that every open Companior holds a WebSocket to.
// It keeps the chat log, the roster, and each member's last compare result per folder (SQLite), and pushes changes
// to everyone the moment they happen. Sockets hibernate, so an idle room costs nothing.
//
// Chat channels: 'team' (everyone), 'p:<folder id>' (a project chat per compared folder, everyone) and 'g:<id>'
// (a group chat: only its members get its messages and history).
//
// Client -> room   { t: 'hello', key, id, name, read }      first message; anything else before it is ignored.
//                                                           read = { channel: last message id I've seen }
//                  { t: 'say', text, ch }                   chat (no ch = 'team')
//                  { t: 'history', ch }                     the last messages of a channel
//                  { t: 'group', id?, name, members }       make a group (no id) or rename it / add members
//                  { t: 'leave', ch }                       leave a group; the last one out deletes it
//                  { t: 'status', folder, diff, same, base, rows }   my folder vs the baseline published at `base`;
//                                                           rows = the first differing files, [[path, 'diff'|'local'|'team']]
// Room -> client   { t: 'ready', msgs, unread, groups, members, status, online }   after a good hello; msgs = 'team'
//                  history, unread = { channel: messages since `read` }, groups = the groups I'm in
//                  { t: 'msg', m } | { t: 'history', ch, msgs } | { t: 'groups', groups, made? }
//                  { t: 'status', s } | { t: 'who', members, online } | { t: 'folders' }
// A browser can't set headers on a WebSocket, so the team key travels in the hello, not in the URL.
// It is also the index of the file store (R2): which fingerprints are stored and how many bytes, so the Worker can
// answer "which of these 20,000 files are missing" in one call instead of one R2 request per file.
// ponytail: one room, no rate limit, last 5000 messages kept across all channels. Membership trusts the client id a
// member's app sends (everyone holds the same team key), so a group chat is private from teammates' apps, not from a
// teammate who forges another's id. Per-member keys if that ever matters.
// ponytail: stored files are never collected, so the store only grows (the Worker stops uploads at its cap).
// Add a sweep against the baselines in KV when it fills.
import { DurableObject } from 'cloudflare:workers';

export const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
export async function sameKey(given, want) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, want].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}
// Workspaces: '' = Vanguard, whose key is the BOARD_KEY secret; any other is one made in the app (KV ws:<id>), whose
// members send '<id>:<password>' as the key, so the Mac app and every header carry it unchanged.
// ponytail: the password is kept as SHA-256(salt + password), not a slow hash, because every API call checks it
// (Workers CPU limits). KV is private to the Worker; move to PBKDF2 plus a per-session token if that ever isn't enough.
export const WS = /^[a-z0-9]{8}$/;
export const pwHash = async (pw, salt) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + pw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function workspaceOf(env, key) {
  const m = /^([a-z0-9]{8}):([\s\S]+)$/.exec(key);
  const w = m && (await env.BOARD.get('ws:' + m[1], 'json'));
  if (w && (await sameKey(await pwHash(m[2], w.salt), w.hash))) return m[1];
  return env.BOARD_KEY && (await sameKey(key, env.BOARD_KEY)) ? '' : null;
}

const KEEP_MSGS = 5000, HISTORY = 200, MAX_SOCKETS = 200, MEMBER_TTL = 30 * 864e5, ROWS = 40;
const STATES = new Set(['diff', 'local', 'team']);
const CH = /^(team|p:[a-z0-9]{6,16}|g:[a-z0-9]{8})$/, CLIENT = /^[a-z0-9]{6,40}$/;
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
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
      CREATE TABLE IF NOT EXISTS grp (id TEXT PRIMARY KEY, name TEXT, by TEXT, at INTEGER, members TEXT);
    `);
    try { this.sql.exec("ALTER TABLE status ADD COLUMN paths TEXT DEFAULT '[]'"); } catch {} // rooms made before rows existed
    try { this.sql.exec("ALTER TABLE msg ADD COLUMN ch TEXT DEFAULT 'team'"); } catch {} // rooms made before channels
    this.sql.exec('CREATE INDEX IF NOT EXISTS msg_ch ON msg (ch, id)');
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
      if (gone) { this.sql.exec('DELETE FROM status WHERE folder = ?', gone); this.sql.exec('DELETE FROM msg WHERE ch = ?', 'p:' + gone); }
      this.send({ t: 'folders' });
      return new Response('ok');
    }
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('room is full', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [new URL(req.url).searchParams.get('ws') || '']); // the Worker picked this room by the same ?ws=
    return new Response(null, { status: 101, webSocket: client });
  }

  // to every socket that has said hello (and may read channel `ch`, when given)
  send(obj, except, ch) {
    const s = JSON.stringify(obj), who = ch && ch.startsWith('g:') ? this.group(ch.slice(2))?.members || [] : null;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws !== except && ws.deserializeAttachment();
      if (a && (!who || who.includes(a.id))) try { ws.send(s); } catch {}
    }
  }
  group(id) { const g = this.sql.exec('SELECT id, name, by, at, members FROM grp WHERE id = ?', id).toArray()[0]; return g && { ...g, members: JSON.parse(g.members) }; }
  groups(client) { return this.sql.exec('SELECT id, name, by, at, members FROM grp').toArray().map((g) => ({ ...g, members: JSON.parse(g.members) })).filter((g) => g.members.includes(client)); }
  can(client, ch) { return CH.test(ch) && (!ch.startsWith('g:') || !!this.group(ch.slice(2))?.members.includes(client)); }
  history(ch) { return this.sql.exec('SELECT id, at, client, by, text, ch FROM msg WHERE ch = ? ORDER BY id DESC LIMIT ?', ch, HISTORY).toArray().reverse(); }
  // every socket gets the groups it is in
  regroup(made, by) {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (a) try { ws.send(JSON.stringify({ t: 'groups', groups: this.groups(a.id), ...(ws === by ? { made } : {}) })); } catch {}
    }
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
      if (!m || m.t !== 'hello' || (await workspaceOf(this.env, str(m.key, 300))) !== this.ctx.getTags(ws)[0]) return ws.close(4001, 'bad key');
      const id = str(m.id, 40), name = str(m.name, 60).trim() || '팀원';
      if (!/^[a-z0-9]{6,40}$/.test(id)) return ws.close(4002, 'bad id');
      ws.serializeAttachment({ id, name });
      this.sql.exec('INSERT INTO member (client, name, seen) VALUES (?, ?, ?) ON CONFLICT(client) DO UPDATE SET name = excluded.name, seen = excluded.seen', id, name, now);
      this.sql.exec('DELETE FROM member WHERE seen < ?', now - MEMBER_TTL);
      this.sql.exec('DELETE FROM status WHERE client NOT IN (SELECT client FROM member)');
      const status = this.sql.exec('SELECT client, folder, diff, same, base, at, paths FROM status').toArray().map(({ paths, ...s }) => ({ ...s, rows: JSON.parse(paths) }));
      // unread: messages from others since the last one this member saw, in channels it can read (none counted for a channel it never opened)
      const unread = {}, read = m.read && typeof m.read === 'object' ? m.read : {};
      for (const ch of Object.keys(read).slice(0, 500)) {
        if (!this.can(id, ch)) continue;
        const n = this.sql.exec('SELECT count(*) AS n FROM msg WHERE ch = ? AND id > ? AND client != ?', ch, int(read[ch]), id).one().n;
        if (n) unread[ch] = n;
      }
      const who = this.who();
      ws.send(JSON.stringify({ t: 'ready', msgs: this.history('team'), unread, groups: this.groups(id), status, ...who }));
      this.send({ t: 'who', ...who }, ws);
      return;
    }

    if (m.t === 'say') {
      const text = str(m.text, 2000).trim(), ch = str(m.ch, 30) || 'team';
      if (!text || !this.can(me.id, ch)) return;
      const { id } = this.sql.exec('INSERT INTO msg (at, client, by, text, ch) VALUES (?, ?, ?, ?, ?) RETURNING id', now, me.id, me.name, text, ch).one();
      if (id % 200 === 0) this.sql.exec('DELETE FROM msg WHERE id <= ?', id - KEEP_MSGS);
      this.send({ t: 'msg', m: { id, at: now, client: me.id, by: me.name, text, ch } }, null, ch);
    } else if (m.t === 'history') {
      const ch = str(m.ch, 30);
      if (this.can(me.id, ch)) ws.send(JSON.stringify({ t: 'history', ch, msgs: this.history(ch) }));
    } else if (m.t === 'group') {
      const name = str(m.name, 60).trim(), known = new Set(this.sql.exec('SELECT client FROM member').toArray().map((x) => x.client));
      const add = (Array.isArray(m.members) ? m.members : []).slice(0, 100).filter((c) => typeof c === 'string' && CLIENT.test(c) && known.has(c));
      if (m.id) { // rename / add members: only someone already in it
        const g = this.group(str(m.id, 8));
        if (!g || !g.members.includes(me.id)) return;
        this.sql.exec('UPDATE grp SET name = ?, members = ? WHERE id = ?', name || g.name, JSON.stringify([...new Set([...g.members, ...add])]), g.id);
        return this.regroup();
      }
      if (!name || !add.length) return;
      const id = newId();
      this.sql.exec('INSERT INTO grp (id, name, by, at, members) VALUES (?, ?, ?, ?, ?)', id, name, me.id, now, JSON.stringify([...new Set([me.id, ...add])]));
      this.regroup(id, ws);
    } else if (m.t === 'leave') {
      const g = this.group(str(m.ch, 30).slice(2));
      if (!g || !g.members.includes(me.id)) return;
      const rest = g.members.filter((c) => c !== me.id);
      if (rest.length) this.sql.exec('UPDATE grp SET members = ? WHERE id = ?', JSON.stringify(rest), g.id);
      else { this.sql.exec('DELETE FROM grp WHERE id = ?', g.id); this.sql.exec('DELETE FROM msg WHERE ch = ?', 'g:' + g.id); }
      this.regroup();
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
