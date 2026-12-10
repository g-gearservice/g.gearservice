// Worker in front of the static build in ./dist. It runs for every request (assets.run_worker_first) because
// companior.gdotgear.services is the same build served from its /companior/ folder.
//
//   POST /api/board            Untitledboard team sync. Body { entries } = the caller's changes since its last sync
//                              (an entry, or { id, del: true, up }); the newer `up` wins. Replies with the workspace.
//   GET  /api/folders          Companior: the folders the team keeps compared (name, who set the baseline, when).
//   GET|PUT|DELETE /api/folders/:id   One folder's baseline: { name, by, files: { path: [size, mtime, hash] } }.
//                              Paths, sizes, times and hashes; the contents go to /api/files.
//   PATCH /api/folders/:id     Live sharing: { by, set, del } = one member's changed and removed files, merged into
//                              the baseline (not replacing it). Replies with the whole merged baseline.
//   POST /api/files            Companior: { hashes } -> { missing }: which fingerprints the file store doesn't hold yet.
//   GET|PUT /api/files/:hash   One file's contents in R2, stored under its fingerprint (the first 32 hex of its SHA-256).
//                              Sent when a member publishes a baseline, fetched when a member receives the team's files.
//   GET  /api/live?ws=<id>     Companior: WebSocket into a workspace's room (worker/room.js): chat, who's online,
//                              each member's compare result. The key goes in the first message.
//   GET  /api/workspaces       Companior: the workspaces (id, name) anyone can pick when connecting. Vanguard ('') isn't listed.
//   POST /api/workspaces       { name, password, admin }: a new workspace. admin = the WS_ADMIN_KEY secret.
//   /api/device…               Which devices may open the app, the Mac download and Untitledboard at all: worker/device.js.
//
// Every other /api call needs a workspace key in x-board-key: Vanguard's is the BOARD_KEY secret (unset = API off),
// another workspace's is '<id>:<password>' (worker/room.js workspaceOf). Its folders live under KV w:<id>:…
// and its chat in its own room; the file store (R2) is shared, by fingerprint. Untitledboard is Vanguard's only.
// ponytail: KV values are read-modify-written per request, so two saves in the same instant can drop one, and KV
// takes up to ~60s to reach other regions. Move to a Durable Object if the team outgrows that.

import { Room, sameKey, str, WS, pwHash, workspaceOf } from './room.js';
import { device, gate } from './device.js';
export { Room };

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const room = (env, ws) => env.ROOM.get(env.ROOM.idFromName(ws ? 'w:' + ws : 'vanguard'));
const kv = (ws, k) => (ws ? `w:${ws}:${k}` : k); // a workspace's KV keys; Vanguard's keep their old names
// tell every open Companior in the workspace that the folder list or a baseline changed (gone = a folder that was removed)
const notify = (env, ws, body = {}) => room(env, ws).fetch('https://room/notify', { method: 'POST', body: JSON.stringify(body) }).catch(() => {});

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/api/live') {
      const ws = url.searchParams.get('ws') || '';
      return ws && !WS.test(ws) ? json({ error: 'not found' }, 404) : room(env, ws).fetch(req);
    }
    if (url.pathname === '/api/workspaces') return workspaces(req, env);
    if (url.pathname.startsWith('/api/device')) return device(req, env, url);
    if (url.pathname.startsWith('/api/')) return api(req, env, url, ctx);
    const blocked = await gate(req, env, url); // team devices only: the app, the Mac download, Untitledboard
    if (blocked) return blocked;
    if (url.hostname.startsWith('companior.')) return companior(req, env, url);
    return env.ASSETS.fetch(req);
  },
};

// companior.gdotgear.services/x -> /companior/x; anything not found there (the shared /_astro files) -> /x
async function companior(req, env, url) {
  const inner = new URL(url);
  inner.pathname = '/companior' + url.pathname;
  const res = await env.ASSETS.fetch(new Request(inner, req));
  if (res.status === 404) return env.ASSETS.fetch(req);
  const loc = res.headers.get('location');
  if (!loc) return res;
  const to = new URL(loc, inner); // trailing-slash redirects come back with the inner path
  if (!to.pathname.startsWith('/companior')) return res;
  const out = new Response(res.body, res);
  out.headers.set('location', (to.pathname.slice('/companior'.length) || '/') + to.search);
  return out;
}

async function api(req, env, url, ctx) {
  const folder = url.pathname.match(/^\/api\/folders(?:\/([a-z0-9]{6,16}))?$/);
  const file = url.pathname.match(/^\/api\/files(?:\/([0-9a-f]{32}))?$/);
  if (url.pathname !== '/api/board' && !folder && !file) return json({ error: 'not found' }, 404);
  const ws = await workspaceOf(env, str(req.headers.get('x-board-key'), 300));
  if (ws === null || (ws && !folder && !file)) return env.BOARD_KEY ? json({ error: 'bad key' }, 401) : json({ error: 'api is off' }, 503);
  if (Number(req.headers.get('content-length')) > (file && file[1] ? FILE_MAX : 8_000_000)) return json({ error: 'too large' }, 413);
  return file ? files(req, env, file[1]) : folder ? folders(req, env, folder[1], ctx, ws) : board(req, env);
}

// ---- workspaces ----
// KV: `workspaces` = the list ([{ id, name, at }]), `ws:<id>` = { name, salt, hash, at }.
// ponytail: no rate limit on the admin password; it is long, and Cloudflare's WAF can rate-limit POSTs here if needed.
async function workspaces(req, env) {
  const list = async () => (await env.BOARD.get('workspaces', 'json')) || [];
  if (req.method === 'GET') return json({ workspaces: await list() });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const body = await req.json().catch(() => null);
  const name = body && str(body.name, 60).trim(), password = body && str(body.password, 200);
  if (!env.WS_ADMIN_KEY || !(await sameKey(str(body && body.admin, 200), env.WS_ADMIN_KEY))) return json({ error: 'bad admin password' }, 403);
  if (!name || password.length < 4) return json({ error: 'bad body' }, 400);
  const all = await list();
  if (all.length >= 50) return json({ error: 'too many workspaces' }, 413);
  if (name.toLowerCase() === 'vanguard' || all.some((w) => w.name.toLowerCase() === name.toLowerCase())) return json({ error: 'name taken' }, 409);
  const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))];
  const id = rand(8).map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const salt = rand(16).map((b) => b.toString(16).padStart(2, '0')).join(''), at = Date.now();
  await env.BOARD.put('ws:' + id, JSON.stringify({ name, salt, hash: await pwHash(password, salt), at }));
  await env.BOARD.put('workspaces', JSON.stringify([...all, { id, name, at }]));
  return json({ id, name });
}

// ---- Untitledboard ----
const KINDS = new Set(['link', 'board', 'package']);
const CATS = new Set(['compare', 'folder', 'project', 'etc']);
const MAX_ENTRIES = 5000;
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };

function clean(r) {
  if (!KINDS.has(r.kind) || !str(r.id, 40)) return null;
  const e = {
    id: str(r.id, 40), kind: r.kind, parent: r.parent ? str(r.parent, 40) : null,
    title: str(r.title, 200), url: safeUrl(r.url), cat: CATS.has(r.cat) ? r.cat : 'etc',
    note: str(r.note, 4000), by: str(r.by, 60), icon: str(r.icon, 8), ver: str(r.ver, 40), files: str(r.files, 4000),
    at: Number.isFinite(r.at) ? r.at : Date.now(), up: Number.isFinite(r.up) ? r.up : 0,
  };
  if (r.origin) e.origin = str(r.origin, 60);
  return e;
}

async function board(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.entries) || body.entries.length > MAX_ENTRIES) return json({ error: 'bad body' }, 400);

  const doc = (await env.BOARD.get('workspace', 'json')) || { entries: {} };
  let changed = false;
  for (const raw of body.entries) {
    if (!raw || typeof raw.id !== 'string') continue;
    const had = doc.entries[raw.id];
    if (had && had.up > (Number(raw.up) || 0)) continue; // a newer edit is already stored
    if (raw.del) { if (had) { delete doc.entries[raw.id]; changed = true; } continue; }
    const e = clean(raw);
    if (e) { doc.entries[e.id] = e; changed = true; }
  }
  if (Object.keys(doc.entries).length > MAX_ENTRIES) return json({ error: 'workspace full' }, 413);
  if (changed) await env.BOARD.put('workspace', JSON.stringify(doc));
  return json({ entries: Object.values(doc.entries) });
}

// ---- Companior ----
// KV: `folders` = the list ([{ id, name, by, at, count, bytes }], one read per poll), `folder:<id>` = its baseline.
const MAX_FOLDERS = 200;
const MAX_FILES = 20000;

function cleanFiles(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const paths = Object.keys(raw);
  if (paths.length > MAX_FILES) return null;
  const files = {};
  let bytes = 0;
  for (const p of paths) {
    const v = raw[p];
    if (!p || p.length > 512 || !Array.isArray(v)) return null;
    const [size, mtime, hash] = v;
    if (!Number.isFinite(size) || size < 0 || !Number.isFinite(mtime) || typeof hash !== 'string' || !/^[0-9a-f]{16,64}$/.test(hash)) return null;
    files[p] = [size, mtime, hash];
    bytes += size;
  }
  return { files, count: paths.length, bytes };
}

async function folders(req, env, id, ctx, ws) {
  const list = async () => (await env.BOARD.get(kv(ws, 'folders'), 'json')) || [];
  if (!id) return req.method === 'GET' ? json({ folders: await list() }) : json({ error: 'method not allowed' }, 405);

  if (req.method === 'GET') {
    const rec = await env.BOARD.get(kv(ws, 'folder:' + id), 'json');
    return rec ? json(rec) : json({ error: 'not found' }, 404);
  }
  if (req.method === 'PUT') {
    const body = await req.json().catch(() => null);
    const c = body && cleanFiles(body.files);
    const name = body && str(body.name, 80).trim();
    if (!c || !name) return json({ error: 'bad body' }, 400);
    const all = (await list()).filter((f) => f.id !== id);
    if (all.length >= MAX_FOLDERS) return json({ error: 'too many folders' }, 413);
    const meta = { id, name, by: str(body.by, 60), at: Date.now(), count: c.count, bytes: c.bytes };
    await env.BOARD.put(kv(ws, 'folder:' + id), JSON.stringify({ ...meta, files: c.files }));
    await env.BOARD.put(kv(ws, 'folders'), JSON.stringify([...all, meta]));
    ctx.waitUntil(notify(env, ws));
    return json(meta);
  }
  if (req.method === 'PATCH') { // live sharing: { by, set: { path: [size, mtime, hash] }, del: [path] } onto the current baseline
    // ponytail: read-modify-write on KV, so two members' changes in the same instant can drop one (that member's app
    // sees it missing and sends it again), and a region whose KV lags can merge onto an older baseline. A Durable Object holds this if it bites.
    const body = await req.json().catch(() => null);
    const set = body && cleanFiles(body.set), del = body && Array.isArray(body.del) && body.del.length <= MAX_FILES ? body.del : null;
    if (!set || !del) return json({ error: 'bad body' }, 400);
    const rec = await env.BOARD.get(kv(ws, 'folder:' + id), 'json');
    if (!rec) return json({ error: 'not found' }, 404);
    const merged = { ...rec.files, ...set.files };
    for (const p of del) if (typeof p === 'string') delete merged[p];
    const c = cleanFiles(merged);
    if (!c) return json({ error: 'too many files' }, 413);
    const meta = { id, name: rec.name, by: str(body.by, 60), at: Date.now(), count: c.count, bytes: c.bytes };
    await env.BOARD.put(kv(ws, 'folder:' + id), JSON.stringify({ ...meta, files: c.files }));
    await env.BOARD.put(kv(ws, 'folders'), JSON.stringify([...(await list()).filter((f) => f.id !== id), meta]));
    ctx.waitUntil(notify(env, ws));
    return json({ ...meta, files: c.files });
  }
  if (req.method === 'DELETE') {
    await env.BOARD.put(kv(ws, 'folders'), JSON.stringify((await list()).filter((f) => f.id !== id)));
    await env.BOARD.delete(kv(ws, 'folder:' + id));
    ctx.waitUntil(notify(env, ws, { gone: id }));
    return json({ ok: true });
  }
  return json({ error: 'method not allowed' }, 405);
}

// ---- Companior file store ----
// R2 holds each file once, under its fingerprint, for every workspace; Vanguard's room keeps the index of what is stored.
// The Worker never checks that the bytes match the fingerprint (hashing 64MB would blow the CPU limit): the app
// re-hashes what it downloads and refuses anything that doesn't match, so a bad upload can't reach a folder.
const FILE_MAX = 64 * 2 ** 20; // one file; the app fingerprints only parts of anything bigger, so it can't be stored by hash
const STORE_MAX = 9 * 2 ** 30; // all files: stop before R2's free 10GB

async function files(req, env, hash) {
  const index = (body) => room(env).fetch('https://room/blobs', { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
  if (!hash) {
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    const body = await req.json().catch(() => null);
    const ok = body && Array.isArray(body.hashes) && body.hashes.length <= MAX_FILES && body.hashes.every((h) => typeof h === 'string' && /^[0-9a-f]{32}$/.test(h));
    return ok ? json(await index({ has: body.hashes })) : json({ error: 'bad body' }, 400);
  }
  if (req.method === 'GET') {
    const o = await env.FILES.get(hash);
    return o ? new Response(o.body, { headers: { 'content-type': 'application/octet-stream', 'content-length': o.size, 'cache-control': 'private, max-age=31536000, immutable' } }) : json({ error: 'not found' }, 404);
  }
  if (req.method === 'PUT') {
    const { missing, used } = await index({ has: [hash] });
    if (!missing.length) return json({ ok: true });
    if (used + Number(req.headers.get('content-length')) > STORE_MAX) return json({ error: 'store full' }, 507);
    const o = await env.FILES.put(hash, req.body ?? ''); // null body = an empty file
    await index({ add: [hash, o.size] });
    return json({ ok: true });
  }
  return json({ error: 'method not allowed' }, 405);
}
