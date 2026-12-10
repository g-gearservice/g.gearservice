// Device gate: the Companior app, the Mac download and Untitledboard open only on devices the owner has approved.
// Everyone else gets the "team only" page in their place, with a button that mails the owner an approval link.
//
// A browser can't read a machine's serial number or MAC address, so "the device" is a random id this Worker issues
// in an HttpOnly cookie (`dev`, shared by gdotgear.services and its subdomains). Each browser on a machine, and the
// Mac app's own window, is a device of its own.
//
//   GET  /api/device           { ok, pending } for this device (the blocked page polls it until it is approved).
//   POST /api/device           { name, admin? }: ask for access. Mails OWNER the approval link. With the WS_ADMIN_KEY
//                              secret in `admin` it approves on the spot: the owner's own machines, or mail being down.
//   GET|POST /api/device/approve?id=&t=   the link in the mail. GET shows the request, POST approves it. Not approved
//                              on GET because mail scanners open every link they see.
//
// KV: dev:<id> = { ok, t, name, ua, where, at, mailed }; an unanswered request expires after a week.
// To revoke a device, delete its key: wrangler kv key delete --binding BOARD "dev:<id>".
// ponytail: only the pages and the download are gated. /api/* still stands on the team key alone, because the Mac
// app's native transfers (URLSession) don't carry the window's cookie. Send the cookie from Companior.swift and call
// approved() in index.js api() to close that. KV also takes up to ~60s to show an approval in other regions.

import { sameKey, str } from './room.js';

const OWNER = 'g@gearservicevanguard.com';
const FROM = { email: 'noreply@gdotgear.services', name: 'Companior' }; // the domain has to be set up for Email Sending
const GATED = /^(\/companior)?\/(app|companior-mac\.zip|untitledboard)(\/|$)/;
const MAIL_GAP = 10 * 60_000; // one mail per device per 10 minutes
const MAILS_A_DAY = 40; // ponytail: counted in KV, so a burst can slip a few past it; enough to keep an inbox from flooding
const PENDING_TTL = 7 * 86400;

const json = (body, status = 200, headers = []) => Response.json(body, { status, headers: [['cache-control', 'no-store'], ...headers] });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const idOf = (req) => (/(?:^|;\s*)dev=([0-9a-f]{32})(?:;|$)/.exec(req.headers.get('cookie') || '') || [])[1];
const load = async (env, id) => (id ? env.BOARD.get('dev:' + id, 'json') : null);
// Set twice: for the whole domain, so the app (companior.gdotgear.services) and Untitledboard (gdotgear.services) share
// it, and for this host alone, which is the one a browser keeps under wrangler dev (localhost refuses the domain one).
const cookie = (id) => ['; Domain=gdotgear.services', ''].map((d) => ['set-cookie', `dev=${id}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax${d}`]);
const when = (at) => new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short' });
// "Mac · Chrome" from a user agent, for the owner to recognise the machine by
function what(ua) {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone·iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '알 수 없는 기기';
  const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /AppleWebKit/.test(ua) ? 'Companior 앱' : '';
  return app ? `${os} · ${app}` : os;
}

export const approved = async (req, env) => !!(await load(env, idOf(req)))?.ok;

// The blocked page in place of a gated one, or null to let the request through.
export async function gate(req, env, url) {
  let p = url.pathname;
  try { p = decodeURIComponent(p); } catch {}
  p = p.replace(/\/+/g, '/').toLowerCase();
  if (!GATED.test(p)) return null;
  // ponytail: the running Mac app replaces itself over URLSession, which has no cookie, so its download is let
  // through by user agent. Anyone can send that header, and what they get is a window onto this same gate.
  if (p.endsWith('.zip') && /^Companior\/\d+ CFNetwork\//.test(req.headers.get('user-agent') || '')) return null;
  return (await approved(req, env)) ? null : page(403, BLOCKED);
}

export async function device(req, env, url) {
  if (url.pathname === '/api/device/approve') return approve(req, env, url);
  if (url.pathname !== '/api/device') return json({ error: 'not found' }, 404);
  const had = idOf(req), rec = await load(env, had);
  if (req.method === 'GET') return json({ ok: !!rec?.ok, pending: !!rec && !rec.ok });
  // JSON only: another site can't send that without a CORS preflight, which nothing here answers
  if (req.method !== 'POST' || !(req.headers.get('content-type') || '').startsWith('application/json')) return json({ error: 'method not allowed' }, 405);
  if (rec?.ok) return json({ ok: true });
  const body = (await req.json().catch(() => null)) || {};
  const name = str(body.name, 40).trim();
  if (!name) return json({ error: 'bad body' }, 400);

  const id = rec ? had : hex(16), now = Date.now(), ua = str(req.headers.get('user-agent'), 300);
  const next = { ok: false, t: rec?.t || hex(16), name, ua, where: [req.cf?.city, req.cf?.country].filter(Boolean).join(', '), at: now, mailed: rec?.mailed || 0 };
  const set = cookie(id);

  if (body.admin) {
    if (!env.WS_ADMIN_KEY || !(await sameKey(str(body.admin, 200), env.WS_ADMIN_KEY))) return json({ error: 'bad admin key' }, 403);
    await env.BOARD.put('dev:' + id, JSON.stringify({ ...next, ok: true, t: '' }));
    return json({ ok: true }, 200, set);
  }
  if (now - next.mailed < MAIL_GAP) return json({ pending: true }, 200, set); // the owner already has this one
  const day = 'devmail:' + new Date(now).toISOString().slice(0, 10);
  const sent = Number(await env.BOARD.get(day)) || 0;
  if (sent >= MAILS_A_DAY) return json({ error: 'too many requests' }, 429);

  const link = `${url.origin}/api/device/approve?id=${id}&t=${next.t}`;
  const rows = [['이름', name], ['기기', what(ua)], ['위치', next.where || '알 수 없음'], ['요청 시각', when(now)]];
  try {
    await env.EMAIL.send({
      to: OWNER, from: FROM,
      subject: `[Companior] ${name} 님의 기기 권한 요청`,
      text: `${name} 님이 이 기기에서 Companior와 Untitledboard를 쓸 수 있게 해 달라고 요청했어요.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n기기 권한 승인: ${link}\n\n모르는 요청이면 이 메일을 무시하세요. 승인하지 않은 요청은 7일 뒤에 사라져요.`,
      html: `<div style="max-width:520px;font:16px/1.6 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Segoe UI',sans-serif;color:#0f0f0f">
<h2 style="margin:0 0 8px;font-size:22px;line-height:1.3">${esc(name)} 님이 기기 권한을 요청했어요</h2>
<p style="margin:0 0 20px;color:#5f5e5b">승인하면 이 기기에서 Companior(Mac 앱 설치, 웹 앱)와 Untitledboard 워크스페이스를 열 수 있어요.</p>
<table style="margin:0 0 24px;border-collapse:collapse;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:4px 20px 4px 0;color:#5f5e5b">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join('')}</table>
<p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;padding:14px 28px;border-radius:999px;background:#0f0f0f;color:#ffffff;font-weight:600;text-decoration:none">기기 권한 승인</a></p>
<p style="margin:0;font-size:13px;color:#9b9a97">모르는 요청이면 이 메일을 무시하세요. 승인하지 않은 요청은 7일 뒤에 사라져요.</p>
</div>`,
    });
  } catch (e) {
    console.log('device mail failed:', e?.code, e?.message);
    return json({ error: 'mail failed' }, 502);
  }
  await Promise.all([
    env.BOARD.put('dev:' + id, JSON.stringify({ ...next, mailed: now }), { expirationTtl: PENDING_TTL }),
    env.BOARD.put(day, String(sent + 1), { expirationTtl: 2 * 86400 }),
  ]);
  return json({ pending: true }, 200, set);
}

async function approve(req, env, url) {
  const id = url.searchParams.get('id') || '';
  const rec = /^[0-9a-f]{32}$/.test(id) ? await load(env, id) : null;
  if (!rec?.t || !(await sameKey(str(url.searchParams.get('t'), 64), rec.t)))
    return page(404, `${MARK}<h1>이미 처리됐거나<br>만료된 요청이에요.</h1><p class="lede">승인이 더 필요하면 그 기기에서 권한을 다시 요청해 주세요.</p>`);
  if (req.method === 'POST') {
    await env.BOARD.put('dev:' + id, JSON.stringify({ ...rec, ok: true, t: '' })); // no ttl: stays until revoked
    return page(200, `${MARK}<h1>${esc(rec.name)} 님의 기기를<br>승인했어요.</h1><p class="lede">그 기기에서 1분 안에 Companior와 Untitledboard가 열려요.</p>`);
  }
  const rows = [['이름', rec.name], ['기기', what(rec.ua)], ['위치', rec.where || '알 수 없음'], ['요청 시각', when(rec.at)]];
  return page(200, `${MARK}<h1>이 기기를 승인할까요?</h1>
<p class="lede">승인하면 이 기기에서 Companior와 Untitledboard 워크스페이스를 열 수 있어요.</p>
<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
<form method="post"><button class="pill dark">기기 권한 승인</button></form>`);
}

// ---- the pages: the landing's look (src/pages/companior/index.astro), self-contained because they answer at any gated URL ----
const MARK = `<svg class="mark" viewBox="90 90 900 900" fill="none" stroke="currentColor" stroke-width="54" aria-hidden="true"><path d="M960.5 668.2H792.7M273.1 668.5H119.5M687.8 668.5H363.8M812.5 595.5V471.6M241.1 595.5V471.6M960.5 402.7H792.7M273.1 402.7H119.5M696.4 402.7H354.3"/><path d="M241.2 745.7C241.2 903.5 369.1 568.5 526.8 568.5S812.5 903.5 812.5 745.7M241.1 334.1C241.1 176.4 369.1 513.3 526.8 513.3S812.5 176.4 812.5 334.1"/></svg>`;

const CSS = `
:root { --ink: #0f0f0f; --soft: #5f5e5b; --faint: #9b9a97; --paper: #f6f5f4; --ease: cubic-bezier(0.32, 0.72, 0, 1);
  --font: 'Pretendard Variable', Pretendard, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, sans-serif; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 40px 20px; background: #fff; color: var(--ink); font: 400 16px/1.5 var(--font); -webkit-font-smoothing: antialiased; word-break: keep-all; text-align: center; }
main { display: grid; justify-items: center; width: 100%; max-width: 620px; animation: rise 700ms var(--ease) both; }
@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
h1, p, dl, dd { margin: 0; }
.mark { width: 56px; height: 56px; }
h1 { margin-top: 28px; font-size: clamp(28px, 5.2vw, 46px); font-weight: 700; line-height: 1.18; letter-spacing: -0.035em; text-wrap: balance; }
.lede { margin-top: 16px; font-size: clamp(16px, 2vw, 19px); color: var(--soft); text-wrap: balance; }
form { display: grid; gap: 10px; width: 100%; max-width: 440px; margin-top: 36px; }
input { width: 100%; height: 54px; padding: 0 22px; border: 0; border-radius: 999px; background: var(--paper); color: inherit; font: inherit; font-size: 17px; text-align: center; }
input::placeholder { color: var(--faint); }
button { font: inherit; cursor: pointer; }
:focus-visible { outline: 2px solid #2383e2; outline-offset: 3px; }
.pill { display: inline-flex; align-items: center; justify-content: center; min-height: 58px; padding: 12px 28px; border: 0; border-radius: 999px; font-size: 18px; font-weight: 600; line-height: 1.3; letter-spacing: -0.01em; text-wrap: balance;
  transition: background-color 160ms ease, transform 160ms var(--ease); }
.pill.dark { background: var(--ink); color: #fff; }
.pill.dark:hover { background: #33322f; transform: translateY(-1px); }
.pill.soft { min-height: 54px; background: var(--paper); color: var(--ink); font-size: 16px; }
.pill.soft:hover { background: #ebeae7; }
.pill:active { transform: scale(0.97); transition-duration: 80ms; }
.pill:disabled { opacity: 0.5; pointer-events: none; }
#note { min-height: 1.5em; margin-top: 18px; font-size: 15px; color: var(--soft); text-wrap: balance; }
details { width: 100%; max-width: 440px; margin-top: 10px; font-size: 14px; color: var(--soft); }
summary { display: inline-block; padding: 8px 12px; border-radius: 8px; cursor: pointer; list-style: none; text-decoration: underline; text-underline-offset: 3px; }
summary::-webkit-details-marker { display: none; }
details > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; margin-top: 8px; }
details p { grid-column: 1 / -1; }
dl { display: grid; gap: 6px; margin-top: 28px; padding: 20px 28px; border-radius: 16px; background: var(--paper); text-align: left; }
dl div { display: grid; grid-template-columns: 5.5em minmax(0, 1fr); gap: 12px; }
dt { color: var(--soft); }
@media (max-width: 520px) { h1 br { display: none; } }
@media (prefers-reduced-motion: reduce) { main { animation: none; } .pill { transition: none; } }
`;

const page = (status, body) => new Response(
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="light"><title>Companior · 팀 전용</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"><style>${CSS}</style></head><body><main>${body}</main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

const BLOCKED = `${MARK}
<h1>현재는 G.gearservice 팀 소속만<br>쓸 수 있는 앱입니다.</h1>
<p class="lede">접근 권한이 있는 기기에서 다시 시도해 주세요.</p>
<form id="ask">
  <input name="name" placeholder="이름" aria-label="이름" required maxlength="40" autocomplete="name">
  <button class="pill dark">대표님께 현재 기기에 대한 설치 권한 받기</button>
  <details>
    <summary>관리자 키가 있어요</summary>
    <div>
      <input name="admin" type="password" placeholder="관리자 키" aria-label="관리자 키" autocomplete="off">
      <button class="pill soft">바로 승인</button>
      <p>이름과 관리자 키를 넣으면 메일 없이 이 기기를 바로 승인해요.</p>
    </div>
  </details>
</form>
<p id="note" role="status"></p>
<script>
(function () {
  var form = document.getElementById('ask'), note = document.getElementById('note'), wait = 4000, timer;
  function say(t) { note.textContent = t; }
  function open() { clearTimeout(timer); say('승인됐어요. 여는 중이에요…'); location.reload(); }
  // waiting for the owner: ask again every few seconds, slowing down to once a minute
  function waiting() {
    form.hidden = true;
    say('대표님께 요청 메일을 보냈어요. 승인되면 이 화면이 자동으로 열려요.');
    clearTimeout(timer);
    timer = setTimeout(poll, wait);
    wait = Math.min(wait * 1.3, 60000);
  }
  function poll() {
    fetch('/api/device', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.ok) open(); else if (j.pending) waiting();
    }).catch(function () { if (form.hidden) waiting(); });
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var body = { name: form.elements.name.value.trim() }, admin = form.elements.admin.value, status = 0;
    if (admin) body.admin = admin;
    var buttons = form.querySelectorAll('button');
    buttons.forEach(function (b) { b.disabled = true; });
    say('요청을 보내는 중이에요…');
    fetch('/api/device', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { status = r.status; return r.json(); })
      .then(function (j) { if (j.ok) return open(); if (j.pending) return waiting(); throw 0; })
      .catch(function () {
        buttons.forEach(function (b) { b.disabled = false; });
        say(status === 403 ? '관리자 키가 맞지 않아요.' : status === 429 ? '오늘은 요청이 너무 많았어요. 내일 다시 시도해 주세요.' : '요청 메일을 보내지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
      });
  });
  addEventListener('visibilitychange', function () { if (!document.hidden && form.hidden) { wait = 4000; poll(); } });
  poll();
})();
</script>`;
