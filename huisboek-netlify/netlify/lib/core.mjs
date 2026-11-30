/* Huisboek: API-logica, los van de opslag. De Netlify Function (api.mjs) koppelt
   dit aan Netlify Blobs; de tests koppelen het aan een opslag in het geheugen.

   Alle gegevens staan in één JSON-document. Voor een huishouden is dat klein
   (enkele honderden kB na jaren gebruik). Elke wijziging wordt alleen opgeslagen
   als niemand anders het document intussen heeft gewijzigd (ETag); anders wordt
   het verzoek opnieuw uitgevoerd op de nieuwste versie. */

import crypto from 'node:crypto';

const CATEGORIES = ['huis', 'klus', 'tuin', 'auto', 'overig'];
const STATUSES = ['open', 'bezig', 'wacht', 'klaar', 'gepauzeerd'];
const UNITS = ['day', 'week', 'month', 'year'];
const MIN_PASSWORD = 8;
const SESSION_DAYS = 30;
const COOKIE = 'huisboek_session';

/* ---------------------------------------------------------------- datums (Europe/Amsterdam) */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function stamp() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}`;
}
/* Datums als UTC-middernacht, zodat zomertijd nooit een dag scheelt. */
function parse(s) {
  if (s === null || s === undefined || s === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  if (!m) throw new ApiError('Ongeldige datum.');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (iso(d) !== m[0]) throw new ApiError('Ongeldige datum.');
  return d;
}
const today = () => parse(todayISO());
const days = (a, b) => Math.round((b - a) / 86400000);

function addInterval(d, n, unit) {
  if (unit === 'day') return new Date(d.getTime() + n * 86400000);
  if (unit === 'week') return new Date(d.getTime() + n * 7 * 86400000);
  const total = d.getUTCMonth() + (unit === 'month' ? n : n * 12);
  const y = d.getUTCFullYear() + Math.floor(total / 12), m = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}
function fitSeason(d, months) {
  if (!months || !months.length) return d;
  for (let i = 0; i < 13; i++) {
    if (months.includes(d.getUTCMonth() + 1)) return d;
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  }
  return d;
}
function nextDue(t, doneOn) {
  let d;
  if (t.schedule_mode === 'fixed' && t.due_date) {
    d = addInterval(parse(t.due_date), t.interval_value, t.interval_unit);
    while (d <= doneOn) d = addInterval(d, t.interval_value, t.interval_unit);
  } else d = addInterval(doneOn, t.interval_value, t.interval_unit);
  return fitSeason(d, t.season_months);
}

/* ---------------------------------------------------------------- wachtwoorden en sessies */
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(actual, expected);
}
const b64u = b => Buffer.from(b).toString('base64url');
function signSession(secret, payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function readSession(secret, token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const good = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
function cookieOf(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/* ---------------------------------------------------------------- hulpfuncties */
class ApiError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const str = (v, max) => String(v ?? '').trim().slice(0, max);
function toInt(v, lo, hi, field) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : (/^-?\d+$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN);
  if (!Number.isInteger(n)) throw new ApiError(`${field} moet een heel getal zijn.`);
  if ((lo != null && n < lo) || (hi != null && n > hi)) throw new ApiError(`${field} valt buiten het toegestane bereik.`);
  return n;
}
const userOut = u => ({ id: u.id, username: u.username, display_name: u.display_name, can_login: u.can_login ? 1 : 0 });

export function emptyState() {
  return { version: 1, seq: 0, secret: crypto.randomBytes(32).toString('hex'), users: [], spaces: [], tasks: [], completions: [], activity: [], attempts: {} };
}

/* Alleen zolang er nog geen accounts zijn: neem ze over uit HUISBOEK_USERS. */
function addInitialUsers(s, initialUsers) {
  for (const u of initialUsers) {
    s.users.push({ id: ++s.seq, username: u.username.toLowerCase(), display_name: u.name || u.username,
      password_hash: u.password ? hashPassword(u.password) : '', pw_version: 1, can_login: u.password ? 1 : 0, created_at: stamp() });
  }
}

/* Voorbeeld: "menno:Menno:geheim;mijke:Mijke:geheim;nori:Nori:" (leeg wachtwoord = geen login). */
export function parseInitialUsers(text) {
  return String(text || '').split(';').map(x => x.trim()).filter(Boolean).map(entry => {
    const [username, name, ...pw] = entry.split(':');
    return { username: (username || '').trim(), name: (name || '').trim(), password: pw.join(':') };
  }).filter(u => /^[a-z0-9._-]{2,60}$/i.test(u.username));
}

/* ---------------------------------------------------------------- routes */
function route(S, ctx) {
  const { method, path, body, query, ip } = ctx;
  const nextId = () => ++S.seq;
  const user = id => S.users.find(u => u.id === id);
  const name = id => (user(id) || {}).display_name || null;
  const log = (task, action, detail, uid, cid) => S.activity.push({ id: nextId(), task_id: task.id, task_title: task.title,
    completion_id: cid || null, user_id: uid || ctx.me, action, detail: detail || '', created_at: stamp() });
  const getTask = id => { const t = S.tasks.find(x => x.id === id); if (!t) throw new ApiError('Taak niet gevonden.', 404); return t; };
  const lastC = id => S.completions.filter(c => c.task_id === id).sort((a, b) => b.done_on.localeCompare(a.done_on) || b.id - a.id)[0];
  let m;

  /* ---- inloggen ---- */
  if (path === '/login' && method === 'POST') {
    const now = Date.now();
    for (const k of Object.keys(S.attempts)) { S.attempts[k] = S.attempts[k].filter(t => now - t < 600000); if (!S.attempts[k].length) delete S.attempts[k]; }
    ctx.dirty = true;
    if ((S.attempts[ip] || []).length >= 8) throw new ApiError('Te veel mislukte pogingen. Probeer het over 10 minuten opnieuw.', 429);
    const u = S.users.find(x => x.username === str(body.username, 60).toLowerCase() && x.can_login && x.password_hash);
    if (!u || !verifyPassword(body.password || '', u.password_hash)) {
      (S.attempts[ip] = S.attempts[ip] || []).push(now);
      throw new ApiError('Gebruikersnaam of wachtwoord klopt niet.', 401);
    }
    ctx.setSession = { uid: u.id, pwv: u.pw_version };
    return userOut(u);
  }
  if (path === '/logout' && method === 'POST') { ctx.clearSession = true; return { ok: true }; }

  const me = ctx.me;
  if (!me) throw new ApiError('Log in om verder te gaan.', 401);
  const write = () => { ctx.dirty = true; };

  /* ---- accounts ---- */
  if (path === '/me') return userOut(user(me));
  if (path === '/users' && method === 'GET') return S.users.map(userOut).sort((a, b) => a.display_name.localeCompare(b.display_name, 'nl'));
  if (path === '/users' && method === 'POST') {
    const username = str(body.username, 60).toLowerCase();
    if (!/^[a-z0-9._-]{2,60}$/.test(username)) throw new ApiError('Kies een gebruikersnaam van minimaal 2 tekens: letters, cijfers, punt, streepje of underscore.');
    if (S.users.some(u => u.username === username)) throw new ApiError('Die gebruikersnaam bestaat al.');
    const pw = String(body.password || '');
    if (pw && pw.length < MIN_PASSWORD) throw new ApiError(`Een wachtwoord moet minimaal ${MIN_PASSWORD} tekens hebben.`);
    const u = { id: nextId(), username, display_name: str(body.display_name, 60) || username, password_hash: pw ? hashPassword(pw) : '',
      pw_version: 1, can_login: pw ? 1 : 0, created_at: stamp() };
    S.users.push(u); write(); ctx.status = 201; return { id: u.id };
  }
  if ((m = path.match(/^\/users\/(\d+)$/)) && method === 'PUT') {
    const u = user(+m[1]);
    if (!u) throw new ApiError('Account niet gevonden.', 404);
    const nm = str(body.display_name, 60);
    if (!nm) throw new ApiError('Geef een naam op.');
    const pw = String(body.password || '');
    if (pw) {
      if (pw.length < MIN_PASSWORD) throw new ApiError(`Een wachtwoord moet minimaal ${MIN_PASSWORD} tekens hebben.`);
      if (u.id === me && !verifyPassword(body.current_password || '', u.password_hash)) throw new ApiError('Je huidige wachtwoord klopt niet.');
      u.password_hash = hashPassword(pw); u.can_login = 1; u.pw_version++;
      if (u.id === me) ctx.setSession = { uid: u.id, pwv: u.pw_version };
    } else if (body.disable_login) {
      if (u.id === me) throw new ApiError('Je kunt je eigen login niet uitzetten.');
      u.password_hash = ''; u.can_login = 0; u.pw_version++;
    }
    u.display_name = nm; write(); return { ok: true };
  }

  /* ---- ruimtes ---- */
  const cleanSpace = p => {
    const nm = str(p.name, 120); if (!nm) throw new ApiError('Geef de ruimte een naam.');
    if (!CATEGORIES.includes(p.category || 'huis')) throw new ApiError('Onbekende categorie.');
    return { name: nm, category: p.category || 'huis', description: str(p.description, 2000) };
  };
  if (path === '/spaces' && method === 'GET') return S.spaces.slice().sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name, 'nl'));
  if (path === '/spaces' && method === 'POST') {
    const s = { id: nextId(), ...cleanSpace(body), created_at: stamp() };
    S.spaces.push(s); write(); ctx.status = 201; return { id: s.id };
  }
  if ((m = path.match(/^\/spaces\/(\d+)$/))) {
    const id = +m[1];
    if (method === 'PUT') {
      const s = S.spaces.find(x => x.id === id); if (!s) throw new ApiError('Ruimte niet gevonden.', 404);
      Object.assign(s, cleanSpace(body)); write(); return { ok: true };
    }
    if (method === 'DELETE') {
      S.spaces = S.spaces.filter(x => x.id !== id);
      S.tasks.forEach(t => { if (t.space_id === id) t.space_id = null; });
      write(); return { ok: true };
    }
  }

  /* ---- taken ---- */
  const taskOut = t => {
    const o = { ...t, season_months: [...(t.season_months || [])] };
    const sp = S.spaces.find(s => s.id === t.space_id); o.space_name = sp ? sp.name : null;
    o.assignee_name = name(t.assignee_id);
    const lc = lastC(t.id); o.last_done = lc ? lc.done_on : null; o.last_done_by = lc ? name(lc.user_id) : null;
    o.times_done = S.completions.filter(c => c.task_id === t.id).length;
    const td = today(), due = t.due_date ? parse(t.due_date) : null;
    o.days_left = due ? days(td, due) : null;
    const active = !['klaar', 'gepauzeerd'].includes(t.status);
    o.urgency = 'none'; o.progress = null;
    if (due && active) {
      o.urgency = due < td ? 'late' : (days(td, due) <= 7 ? 'soon' : 'ok');
      let start = t.recurrence === 'interval' && t.interval_value ? addInterval(due, -t.interval_value, t.interval_unit) : parse(t.created_at);
      if (o.last_done && parse(o.last_done) > start) start = parse(o.last_done);
      o.progress = due < td ? 1 : Math.max(0, Math.min(1, days(start, td) / Math.max(1, days(start, due))));
    }
    return o;
  };
  const cleanTask = p => {
    const title = str(p.title, 200);
    if (!title) throw new ApiError('Geef de taak een naam.');
    const category = p.category || 'huis';
    if (!CATEGORIES.includes(category)) throw new ApiError('Onbekende categorie.');
    const recurrence = p.recurrence === 'interval' ? 'interval' : 'once';
    let iv = null, unit = null;
    if (recurrence === 'interval') {
      iv = toInt(p.interval_value, 1, 1000, 'Interval'); unit = p.interval_unit;
      if (!iv || !UNITS.includes(unit)) throw new ApiError('Kies hoe vaak de taak terugkomt.');
    }
    const space_id = toInt(p.space_id, null, null, 'Ruimte');
    if (space_id && !S.spaces.some(s => s.id === space_id)) throw new ApiError('Die ruimte bestaat niet meer.');
    const assignee_id = toInt(p.assignee_id, null, null, 'Persoon');
    if (assignee_id && !user(assignee_id)) throw new ApiError('Die persoon bestaat niet.');
    const status = p.status || 'open';
    if (!STATUSES.includes(status)) throw new ApiError('Onbekende status.');
    const due = parse(p.due_date);
    return {
      title, description: str(p.description, 5000), instructions: str(p.instructions, 20000), space_id, category, recurrence,
      interval_value: iv, interval_unit: unit, schedule_mode: p.schedule_mode === 'fixed' ? 'fixed' : 'after_completion',
      season_months: [...new Set((Array.isArray(p.season_months) ? p.season_months : []).map(x => toInt(x, 1, 12, 'Maand')))].filter(Boolean).sort((a, b) => a - b),
      due_date: due ? iso(due) : null, status, priority: toInt(p.priority, 1, 3, 'Prioriteit') || 2, assignee_id,
      estimate_minutes: toInt(p.estimate_minutes, 0, 100000, 'Geschatte tijd'),
    };
  };

  if (path === '/tasks' && method === 'GET') {
    return S.tasks.map(taskOut).sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.title.localeCompare(b.title, 'nl'));
  }
  if (path === '/tasks' && method === 'POST') {
    const t = { id: nextId(), ...cleanTask(body), created_by: me, created_at: stamp(), updated_at: stamp() };
    S.tasks.push(t); log(t, 'aangemaakt'); write(); ctx.status = 201; return { id: t.id };
  }
  if ((m = path.match(/^\/tasks\/(\d+)(\/[a-z]+)?$/))) {
    const id = +m[1], sub = m[2] || '';
    const t = getTask(id);
    if (!sub && method === 'GET') {
      const o = taskOut(t);
      o.completions = S.completions.filter(c => c.task_id === id).sort((a, b) => b.done_on.localeCompare(a.done_on) || b.id - a.id)
        .map(c => ({ ...c, user_name: name(c.user_id), logged_by_name: name(c.logged_by) }));
      o.activity = S.activity.filter(a => a.task_id === id && !a.completion_id).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
        .slice(0, 50).map(a => ({ ...a, user_name: name(a.user_id) }));
      return o;
    }
    if (!sub && method === 'PUT') {
      const f = cleanTask(body), ch = [];
      if (t.status !== f.status) ch.push(`status: ${t.status} naar ${f.status}`);
      if (t.due_date !== f.due_date) ch.push(`datum: ${t.due_date || 'geen'} naar ${f.due_date || 'geen'}`);
      if (t.space_id !== f.space_id) ch.push('ruimte gewijzigd');
      Object.assign(t, f, { updated_at: stamp() }); log(t, 'bewerkt', ch.join('; ')); write(); return { ok: true };
    }
    if (!sub && method === 'DELETE') {
      log(t, 'verwijderd');
      const cids = new Set(S.completions.filter(c => c.task_id === id).map(c => c.id));
      S.completions = S.completions.filter(c => c.task_id !== id);
      S.activity = S.activity.filter(a => !cids.has(a.completion_id));
      S.activity.forEach(a => { if (a.task_id === id) a.task_id = null; });
      S.tasks = S.tasks.filter(x => x.id !== id); write(); return { ok: true };
    }
    if (sub === '/status' && method === 'POST') {
      const st = body.status;
      if (!STATUSES.includes(st)) throw new ApiError('Onbekende status.');
      if (st !== t.status) { log(t, 'status', `${t.status} naar ${st}`); t.status = st; t.updated_at = stamp(); write(); }
      return { ok: true };
    }
    if (sub === '/space' && method === 'POST') {
      const sid = toInt(body.space_id, null, null, 'Ruimte');
      const s = sid ? S.spaces.find(x => x.id === sid) : null;
      if (sid && !s) throw new ApiError('Die ruimte bestaat niet meer.');
      t.space_id = sid; t.updated_at = stamp(); log(t, 'bewerkt', s ? `naar ruimte ${s.name}` : 'uit ruimte gehaald'); write(); return { ok: true };
    }
    if (sub === '/duplicate' && method === 'POST') {
      const c = { ...JSON.parse(JSON.stringify(t)), id: nextId(), space_id: toInt(body.space_id, null, null, 'Ruimte'), created_by: me,
        created_at: stamp(), updated_at: stamp(), status: t.status === 'klaar' ? 'open' : t.status };
      S.tasks.push(c); log(c, 'aangemaakt', 'kopie van een bestaande taak'); write(); ctx.status = 201; return { id: c.id };
    }
    if (sub === '/complete' && method === 'POST') {
      const doneOn = parse(body.done_on) || today();
      if (doneOn > today()) throw new ApiError('De datum ligt in de toekomst.');
      const uid = toInt(body.user_id, null, null, 'Persoon') || me;
      if (!user(uid)) throw new ApiError('Die persoon bestaat niet.');
      let cost = null;
      if (body.cost !== undefined && body.cost !== null && body.cost !== '') {
        const c = String(body.cost).trim().replace(',', '.');
        if (!/^-?\d+(\.\d+)?$/.test(c)) throw new ApiError('Kosten moeten een bedrag zijn, bijvoorbeeld 12,50.');
        cost = Math.round(parseFloat(c) * 100) / 100;
      }
      const c = { id: nextId(), task_id: id, user_id: uid, done_on: iso(doneOn), note: str(body.note, 2000),
        minutes: toInt(body.minutes, 0, 100000, 'Tijd'), cost, logged_by: me, created_at: stamp() };
      S.completions.push(c);
      let detail;
      if (t.recurrence === 'interval') { t.due_date = iso(nextDue(t, doneOn)); t.status = 'open'; detail = `volgende keer ${t.due_date}`; }
      else { t.status = 'klaar'; detail = 'afgerond'; }
      t.updated_at = stamp();
      log(t, 'uitgevoerd', detail, uid, c.id); write(); return { ok: true };
    }
  }
  if ((m = path.match(/^\/completions\/(\d+)$/)) && method === 'DELETE') {
    const id = +m[1];
    S.completions = S.completions.filter(c => c.id !== id);
    S.activity = S.activity.filter(a => a.completion_id !== id);
    write(); return { ok: true };
  }

  /* ---- logboek en back-up ---- */
  if (path === '/activity' && method === 'GET') {
    const limit = toInt(query.get('limit'), 1, 2000, 'Limiet') || 300;
    return S.activity.map(a => {
      const c = a.completion_id ? S.completions.find(x => x.id === a.completion_id) : null;
      return { ...a, user_name: name(a.user_id), done_on: c ? c.done_on : null, note: c ? c.note : null,
        minutes: c ? c.minutes : null, cost: c ? c.cost : null, logged_by_name: c ? name(c.logged_by) : null };
    }).sort((a, b) => (b.done_on || b.created_at.slice(0, 10)).localeCompare(a.done_on || a.created_at.slice(0, 10)) || b.id - a.id).slice(0, limit);
  }
  if (path === '/export' && method === 'GET') {
    ctx.download = `huisboek-${todayISO()}.json`;
    return { exported_at: stamp(), users: S.users.map(userOut), spaces: S.spaces, tasks: S.tasks, completions: S.completions, activity: S.activity };
  }
  throw new ApiError('Niet gevonden.', 404);
}

/* ---------------------------------------------------------------- HTTP-laag */

/**
 * storage.read()  -> { state, etag } of null als er nog niets is
 * storage.write(state, etag) -> true als opgeslagen, false bij een conflict
 *   (etag null betekent: alleen opslaan als er nog niets is)
 */
export function createApi({ storage, initialUsers = () => [], basePath = '/api' }) {
  return async function handle(req, { ip = '?' } = {}) {
    const url = new URL(req.url);
    const path = '/' + url.pathname.slice(basePath.length).replace(/^\/+|\/+$/g, '');
    const method = req.method.toUpperCase();
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...headers, ...extra } });

    if (method !== 'GET' && req.headers.get('x-requested-with') !== 'huisboek') return json({ error: 'Verzoek geweigerd.' }, 403);
    let body = {};
    if (method !== 'GET') { try { body = await req.json(); } catch { body = {}; } if (!body || typeof body !== 'object') body = {}; }

    for (let attempt = 0; attempt < 6; attempt++) {
      const stored = await storage.read();
      const S = stored ? stored.state : emptyState();
      const etag = stored ? stored.etag : null;
      const ctx = { method, path, body, query: url.searchParams, ip, me: null, dirty: !stored, status: 200 };
      if (!S.users.length) {
        const init = initialUsers();
        if (init.length) { addInitialUsers(S, init); ctx.dirty = true; }
      }
      const sess = readSession(S.secret, cookieOf(req, COOKIE));
      if (sess) {
        const u = S.users.find(x => x.id === sess.uid);
        if (u && u.can_login && u.pw_version === sess.pwv) ctx.me = u.id;
      }
      let result, error = null;
      try { result = route(S, ctx); } catch (e) { error = e; }

      if (ctx.dirty) {
        const ok = await storage.write(S, etag);
        if (!ok) { await new Promise(r => setTimeout(r, 40 + Math.random() * 120)); continue; }
      }
      const cookies = [];
      const secure = url.protocol === 'https:' ? '; Secure' : '';
      if (ctx.setSession) {
        const token = signSession(S.secret, { ...ctx.setSession, exp: Date.now() + SESSION_DAYS * 86400000 });
        cookies.push(`${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
      }
      if (ctx.clearSession || (error && error.status === 401 && cookieOf(req, COOKIE))) {
        cookies.push(`${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
      }
      if (error) {
        if (error instanceof ApiError) {
          if (error.status === 401 && path === '/login') await new Promise(r => setTimeout(r, 400));
          return withCookies(json({ error: error.message }, error.status), cookies);
        }
        console.error('Huisboek:', error);
        return json({ error: 'Er ging iets mis op de server. Probeer het opnieuw.' }, 500);
      }
      if (ctx.download) {
        return new Response(JSON.stringify(result, null, 2), { status: 200, headers: { ...headers, 'Content-Disposition': `attachment; filename=${ctx.download}` } });
      }
      return withCookies(json(result, ctx.status), cookies);
    }
    return json({ error: 'Het is even druk. Probeer het opnieuw.' }, 503);
  };
}

function withCookies(res, cookies) {
  const h = new Headers(res.headers);
  h.delete('Set-Cookie');
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(res.body, { status: res.status, headers: h });
}
