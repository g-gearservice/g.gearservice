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
//   GET  /api/live             Companior: WebSocket into the team room (worker/room.js): chat, who's online,
//                              each member's compare result. The team key goes in the first message.
//
// Every other /api call needs the team key (wrangler secret put BOARD_KEY) in x-board-key; unset = API off.
// ponytail: KV values are read-modify-written per request, so two saves in the same instant can drop one, and KV
// takes up to ~60s to reach other regions. Move to a Durable Object if the team outgrows that.

import { Room, sameKey, str } from './room.js';
export { Room };

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const room = (env) => env.ROOM.get(env.ROOM.idFromName('vanguard'));
// tell every open Companior that the folder list or a baseline changed (gone = a folder that was removed)
const notify = (env, body = {}) => room(env).fetch('https://room/notify', { method: 'POST', body: JSON.stringify(body) }).catch(() => {});

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/api/live') return room(env).fetch(req);
    if (url.pathname.startsWith('/api/')) return api(req, env, url, ctx);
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
  if (!env.BOARD_KEY) return json({ error: 'api is off' }, 503);
  if (!(await sameKey(req.headers.get('x-board-key') || '', env.BOARD_KEY))) return json({ error: 'bad key' }, 401);
  if (Number(req.headers.get('content-length')) > (file && file[1] ? FILE_MAX : 8_000_000)) return json({ error: 'too large' }, 413);
  return file ? files(req, env, file[1]) : folder ? folders(req, env, folder[1], ctx) : board(req, env);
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

async function folders(req, env, id, ctx) {
  const list = async () => (await env.BOARD.get('folders', 'json')) || [];
  if (!id) return req.method === 'GET' ? json({ folders: await list() }) : json({ error: 'method not allowed' }, 405);

  if (req.method === 'GET') {
    const rec = await env.BOARD.get('folder:' + id, 'json');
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
    await env.BOARD.put('folder:' + id, JSON.stringify({ ...meta, files: c.files }));
    await env.BOARD.put('folders', JSON.stringify([...all, meta]));
    ctx.waitUntil(notify(env));
    return json(meta);
  }
  if (req.method === 'PATCH') { // live sharing: { by, set: { path: [size, mtime, hash] }, del: [path] } onto the current baseline
    // ponytail: read-modify-write on KV, so two members' changes in the same instant can drop one (that member's app
    // sees it missing and sends it again), and a region whose KV lags can merge onto an older baseline. A Durable Object holds this if it bites.
    const body = await req.json().catch(() => null);
    const set = body && cleanFiles(body.set), del = body && Array.isArray(body.del) && body.del.length <= MAX_FILES ? body.del : null;
    if (!set || !del) return json({ error: 'bad body' }, 400);
    const rec = await env.BOARD.get('folder:' + id, 'json');
    if (!rec) return json({ error: 'not found' }, 404);
    const merged = { ...rec.files, ...set.files };
    for (const p of del) if (typeof p === 'string') delete merged[p];
    const c = cleanFiles(merged);
    if (!c) return json({ error: 'too many files' }, 413);
    const meta = { id, name: rec.name, by: str(body.by, 60), at: Date.now(), count: c.count, bytes: c.bytes };
    await env.BOARD.put('folder:' + id, JSON.stringify({ ...meta, files: c.files }));
    await env.BOARD.put('folders', JSON.stringify([...(await list()).filter((f) => f.id !== id), meta]));
    ctx.waitUntil(notify(env));
    return json({ ...meta, files: c.files });
  }
  if (req.method === 'DELETE') {
    await env.BOARD.put('folders', JSON.stringify((await list()).filter((f) => f.id !== id)));
    await env.BOARD.delete('folder:' + id);
    ctx.waitUntil(notify(env, { gone: id }));
    return json({ ok: true });
  }
  return json({ error: 'method not allowed' }, 405);
}

// ---- Companior file store ----
// R2 holds each file once, under its fingerprint; the room (a Durable Object) keeps the index of what is stored.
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
