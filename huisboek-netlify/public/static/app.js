'use strict';

/* ================================================================ state */
const S = { me: null, users: [], spaces: [], tasks: [] };
const F = { q: '', cat: '', status: 'actief', space: '', who: '', sort: 'due' };
const L = { who: '', type: 'done' };

const CAT = { huis: 'Huis', klus: 'Klussen', tuin: 'Tuin', auto: 'Auto', overig: 'Overig' };
const STATUS = { open: 'Te doen', bezig: 'Bezig', wacht: 'Wacht op iets', klaar: 'Afgerond', gepauzeerd: 'Gepauzeerd' };
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const MONTHS_LONG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const PRIO = { 1: 'Hoog', 2: 'Normaal', 3: 'Laag' };

const app = document.getElementById('app');
/* De PHP-versie zet data-api="api.php?r=" en data-accounts="1" op <html>. */
const API = document.documentElement.dataset.api || 'api';
const HAS_ACCOUNTS = document.documentElement.dataset.accounts === '1';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================================================================ api */
async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'huisboek' },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* geen json */ }
  if (res.status === 401 && path !== '/login') { S.me = null; renderLogin(data && data.error); throw new Error('auth'); }
  if (!res.ok) throw new Error((data && data.error) || `Er ging iets mis (code ${res.status}).`);
  return data;
}

async function loadAll() {
  [S.users, S.spaces, S.tasks] = await Promise.all([api('/users'), api('/spaces'), api('/tasks')]);
}

/* ================================================================ format helpers */
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function toDate(iso) { return new Date(String(iso).slice(0, 10) + 'T00:00:00'); }
function fmtDate(iso, withYear) {
  if (!iso) return '';
  const d = toDate(iso);
  const y = withYear || d.getFullYear() !== new Date().getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${y ? ' ' + d.getFullYear() : ''}`;
}
function fmtLongDay(iso) {
  const d = toDate(iso);
  const t = todayISO();
  if (iso === t) return 'Vandaag';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (toDate(iso).toDateString() === y.toDateString()) return 'Gisteren';
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }
function intervalText(t) {
  if (t.recurrence !== 'interval') return 'eenmalig';
  const n = t.interval_value, u = t.interval_unit;
  if (n === 1) return { day: 'elke dag', week: 'elke week', month: 'elke maand', year: 'elk jaar' }[u];
  return `elke ${n} ${{ day: 'dagen', week: 'weken', month: 'maanden', year: 'jaar' }[u]}`;
}
function dueText(t) {
  if (t.status === 'klaar') return 'afgerond';
  if (t.status === 'gepauzeerd') return 'gepauzeerd';
  if (t.days_left === null || t.days_left === undefined) return 'geen datum';
  const d = t.days_left;
  if (d < -1) return `${-d} dagen te laat`;
  if (d === -1) return 'sinds gisteren';
  if (d === 0) return 'vandaag';
  if (d === 1) return 'morgen';
  if (d <= 13) return `over ${d} dagen`;
  return fmtDate(t.due_date);
}
function seasonText(months) {
  if (!months || !months.length) return '';
  return months.map(m => MONTHS[m - 1]).join(', ');
}
function userName(id) { const u = S.users.find(x => x.id === id); return u ? u.display_name : ''; }
function money(v) { return v == null ? '' : '€ ' + Number(v).toFixed(2).replace('.', ','); }

/* tiny, safe markdown: headings, lists, checklists, bold, links */
function md(src) {
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  let out = '', list = null;
  const close = () => { if (list) { out += list === 'ol' ? '</ol>' : '</ul>'; list = null; } };
  const open = kind => {
    if (list === kind) return;
    close();
    out += kind === 'ol' ? '<ol>' : kind === 'checks' ? '<ul class="checks">' : '<ul>';
    list = kind;
  };
  const inline = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  for (const raw of lines) {
    const l = raw.replace(/\s+$/, '');
    let m;
    if (!l.trim()) { close(); continue; }
    if ((m = l.match(/^#{1,4}\s+(.*)/))) { close(); out += `<h4>${inline(m[1])}</h4>`; continue; }
    if ((m = l.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)/))) {
      open('checks');
      out += `<li><label><input type="checkbox"${m[1] === ' ' ? '' : ' checked'}><span>${inline(m[2])}</span></label></li>`;
      continue;
    }
    if ((m = l.match(/^\s*[-*]\s+(.*)/))) { open('ul'); out += `<li>${inline(m[1])}</li>`; continue; }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { open('ol'); out += `<li>${inline(m[1])}</li>`; continue; }
    close();
    out += `<p>${inline(l)}</p>`;
  }
  close();
  return out;
}

/* ================================================================ toast */
let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ================================================================ shell */
const ICONS = {
  overzicht: '<svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7v9H3z"/><path d="M9 20v-6h6v6"/></svg>',
  taken: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/></svg>',
  ruimtes: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>',
  logboek: '<svg viewBox="0 0 24 24"><path d="M5 3h12a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2z"/><path d="M5 19a2 2 0 0 1 2-2h12M9 7h6M9 11h6"/></svg>',
};

function shell(active, content) {
  const late = S.tasks.filter(t => t.urgency === 'late').length;
  const tab = (key, href, label, extra = '') =>
    `<a class="tab" href="${href}"${active === key ? ' aria-current="page"' : ''}>${ICONS[key]}<span>${label}</span>${extra}</a>`;
  app.innerHTML = `
  <div class="shell">
    <nav class="nav" aria-label="Hoofdmenu">
      <div class="brand"><img src="static/icon.svg" alt="">Huisboek</div>
      ${tab('overzicht', '#/', 'Overzicht', late ? `<span class="count num" title="${late} te laat">${late}</span>` : '')}
      ${tab('taken', '#/taken', 'Taken')}
      ${tab('ruimtes', '#/ruimtes', 'Ruimtes')}
      ${tab('logboek', '#/logboek', 'Logboek')}
      <div class="nav-foot">
        <span>Ingelogd als <strong>${esc(S.me.display_name)}</strong></span>
        ${HAS_ACCOUNTS ? '<button class="linkish" data-act="accounts">Accounts beheren</button>' : ''}
        <a class="linkish" href="${API}/export" download>Back-up downloaden</a>
        <button class="linkish" data-act="logout">Uitloggen</button>
      </div>
    </nav>
    <main id="main">${content}</main>
  </div>`;
  window.scrollTo(0, 0);
}

/* ================================================================ task row */
function taskRow(t, opts = {}) {
  const meta = [];
  if (!opts.hideSpace && t.space_name) meta.push(`<span class="tag c-${t.category}">${esc(t.space_name)}</span>`);
  else meta.push(`<span class="tag c-${t.category}">${CAT[t.category]}</span>`);
  if (t.status !== 'open' && t.status !== 'klaar') meta.push(`<span class="status-pill s-${t.status}">${STATUS[t.status]}</span>`);
  if (t.assignee_name) meta.push(`<span>${esc(t.assignee_name)}</span>`);
  if (t.priority === 1) meta.push('<span>Hoge prioriteit</span>');
  if (t.last_done) meta.push(`<span>laatst ${fmtDate(t.last_done)}${t.last_done_by ? ' door ' + esc(t.last_done_by) : ''}</span>`);
  const p = t.progress == null ? 0 : t.progress;
  const canDo = t.status !== 'klaar';
  return `
  <li class="task u-${t.urgency}" data-row="${t.id}">
    <div class="gauge" title="${t.progress == null ? '' : Math.round(p * 100) + '% van de periode verstreken'}"><i style="--p:${p.toFixed(3)}"></i></div>
    <a class="task-main" href="#/taak/${t.id}"><h3>${esc(t.title)}</h3><div class="meta">${meta.join('')}</div></a>
    <div class="due"><strong>${dueText(t)}</strong><small>${intervalText(t)}</small></div>
    ${canDo ? `<button class="btn small done-btn" data-act="complete" data-id="${t.id}">Gedaan</button>`
            : `<button class="btn small ghost done-btn" data-act="reopen" data-id="${t.id}">Heropen</button>`}
  </li>`;
}
function taskList(tasks, opts) {
  return `<ul class="list panel">${tasks.map(t => taskRow(t, opts)).join('')}</ul>`;
}
function section(title, tasks, cls = '') {
  if (!tasks.length) return '';
  return `<section class="section ${cls}"><header><h2>${title}</h2><span class="n num">${tasks.length}</span></header>${taskList(tasks)}</section>`;
}

/* ================================================================ views */
function viewOverview() {
  const active = S.tasks.filter(t => !['klaar', 'gepauzeerd'].includes(t.status));
  const late = active.filter(t => t.urgency === 'late');
  const week = active.filter(t => t.days_left != null && t.days_left >= 0 && t.days_left <= 7);
  const busy = active.filter(t => ['bezig', 'wacht'].includes(t.status) && !late.includes(t) && !week.includes(t));
  const soon = active.filter(t => t.days_left != null && t.days_left > 7 && t.days_left <= 31 && !busy.includes(t));
  const noDate = active.filter(t => t.days_left == null && !busy.includes(t));

  const now = new Date();
  const dateLine = `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS_LONG[now.getMonth()]}`;
  let sum;
  if (!S.tasks.length) sum = 'Nog niets ingepland.';
  else if (!late.length && !week.length) sum = 'Niets te laat en niets deze week. Alles is bij.';
  else {
    const parts = [];
    if (late.length) parts.push(`<b>${plural(late.length, 'taak', 'taken')}</b> te laat`);
    if (week.length) parts.push(`<b>${week.length}</b> in de komende 7 dagen`);
    sum = parts.join(' en ') + '.';
  }

  let body;
  if (!S.tasks.length) {
    body = `<div class="panel empty">
      <h2>Begin met je eerste ruimte</h2>
      <p>Maak ruimtes zoals keuken, tuin of auto en hang daar terugkerende taken aan. Je ziet hier dan vanzelf wat eraan komt.</p>
      <div class="inline" style="max-width:420px"><button class="btn primary" data-act="new-space">Ruimte toevoegen</button><button class="btn" data-act="new-task">Taak toevoegen</button></div>
    </div>`;
  } else {
    body = section('Te laat', late, 'late') + section('Deze week', week) + section('Bezig of wacht', busy) +
      section('Binnenkort', soon) + section('Zonder datum', noDate);
    if (!late.length && !week.length && !busy.length && !soon.length && !noDate.length) {
      body += `<div class="panel empty section"><h2>Niets gepland voor de komende maand</h2><p>Bekijk alle taken of voeg een nieuwe toe.</p><a class="btn" href="#/taken">Alle taken</a></div>`;
    }
  }
  shell('overzicht', `
    <div class="page-head">
      <div class="today"><div class="date">${dateLine[0].toUpperCase() + dateLine.slice(1)}</div><p class="sum">${sum}</p></div>
      <div class="actions"><button class="btn primary" data-act="new-task">Nieuwe taak</button></div>
    </div>${body}`);
}

function viewTasks() {
  const spaceOpts = S.spaces.map(s => `<option value="${s.id}"${String(s.id) === F.space ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
  const userOpts = S.users.map(u => `<option value="${u.id}"${String(u.id) === F.who ? ' selected' : ''}>${esc(u.display_name)}</option>`).join('');
  const statusOpts = [['actief', 'Actief (niet afgerond)'], ['alle', 'Alle statussen'], ...Object.entries(STATUS)]
    .map(([k, v]) => `<option value="${k}"${F.status === k ? ' selected' : ''}>${v}</option>`).join('');
  shell('taken', `
    <div class="page-head"><div><h1>Taken</h1><p class="sub">${plural(S.tasks.length, 'taak', 'taken')} in totaal</p></div>
      <div class="actions"><button class="btn primary" data-act="new-task">Nieuwe taak</button></div></div>
    <div class="toolbar">
      <div class="chips" role="group" aria-label="Categorie">
        ${[['', 'Alles'], ...Object.entries(CAT)].map(([k, v]) => `<button class="chip" data-act="filter-cat" data-cat="${k}" aria-pressed="${F.cat === k}">${v}</button>`).join('')}
      </div>
      <div class="row">
        <input type="search" data-filter="q" placeholder="Zoek op naam of beschrijving" value="${esc(F.q)}" aria-label="Zoeken">
        <select data-filter="status" aria-label="Status">${statusOpts}</select>
        <select data-filter="space" aria-label="Ruimte"><option value="">Alle ruimtes</option><option value="none"${F.space === 'none' ? ' selected' : ''}>Zonder ruimte</option>${spaceOpts}</select>
        <select data-filter="who" aria-label="Toegewezen aan"><option value="">Iedereen</option>${userOpts}</select>
        <select data-filter="sort" aria-label="Sorteren">
          <option value="due"${F.sort === 'due' ? ' selected' : ''}>Op datum</option>
          <option value="title"${F.sort === 'title' ? ' selected' : ''}>Op naam</option>
          <option value="space"${F.sort === 'space' ? ' selected' : ''}>Op ruimte</option>
          <option value="prio"${F.sort === 'prio' ? ' selected' : ''}>Op prioriteit</option>
        </select>
      </div>
    </div>
    <div id="task-results"></div>`);
  renderTaskResults();
}

function renderTaskResults() {
  const el = document.getElementById('task-results');
  if (!el) return;
  const q = F.q.trim().toLowerCase();
  let list = S.tasks.filter(t =>
    (!F.cat || t.category === F.cat) &&
    (F.status === 'alle' || (F.status === 'actief' ? t.status !== 'klaar' : t.status === F.status)) &&
    (!F.space || (F.space === 'none' ? !t.space_id : String(t.space_id) === F.space)) &&
    (!F.who || String(t.assignee_id) === F.who) &&
    (!q || (t.title + ' ' + t.description + ' ' + (t.space_name || '')).toLowerCase().includes(q)));
  const byDue = (a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999');
  const sorts = {
    due: byDue,
    title: (a, b) => a.title.localeCompare(b.title, 'nl'),
    space: (a, b) => (a.space_name || '~').localeCompare(b.space_name || '~', 'nl') || byDue(a, b),
    prio: (a, b) => a.priority - b.priority || byDue(a, b),
  };
  list = list.slice().sort(sorts[F.sort]);
  el.innerHTML = list.length ? taskList(list)
    : `<div class="panel empty"><h2>Geen taken gevonden</h2><p>Pas de filters aan of voeg een nieuwe taak toe.</p><button class="btn" data-act="reset-filters">Filters wissen</button></div>`;
}

function viewSpaces() {
  const groups = Object.keys(CAT).map(cat => {
    const spaces = S.spaces.filter(s => s.category === cat);
    if (!spaces.length) return '';
    return `<section class="space-group c-${cat}"><h2>${CAT[cat]}</h2><div class="spaces">${spaces.map(spaceTile).join('')}</div></section>`;
  }).join('');
  const loose = S.tasks.filter(t => !t.space_id);
  const looseTile = loose.length ? `<section class="space-group c-overig"><h2>Overig</h2><div class="spaces">
      <a class="space dashed" href="#/taken" data-act="filter-nospace"><h3>Taken zonder ruimte</h3><div class="counts"><span>${plural(loose.length, 'taak', 'taken')}</span></div></a></div></section>` : '';
  shell('ruimtes', `
    <div class="page-head"><div><h1>Ruimtes</h1><p class="sub">Plekken en dingen die onderhoud nodig hebben: kamers, tuin, auto, fietsen.</p></div>
      <div class="actions"><button class="btn primary" data-act="new-space">Nieuwe ruimte</button></div></div>
    ${S.spaces.length ? groups + looseTile : `<div class="panel empty"><h2>Nog geen ruimtes</h2><p>Voeg bijvoorbeeld Keuken, Badkamer, Achtertuin of Auto toe.</p><button class="btn primary" data-act="new-space">Ruimte toevoegen</button></div>` + looseTile}`);
}
function spaceTile(s) {
  const tasks = S.tasks.filter(t => t.space_id === s.id);
  const active = tasks.filter(t => t.status !== 'klaar');
  const late = tasks.filter(t => t.urgency === 'late').length;
  return `<a class="space c-${s.category}" href="#/ruimtes/${s.id}">
    <h3>${esc(s.name)}</h3>${s.description ? `<p>${esc(s.description)}</p>` : ''}
    <div class="counts num"><span>${plural(active.length, 'taak', 'taken')}</span>${late ? `<span class="late">${late} te laat</span>` : ''}</div></a>`;
}

function viewSpace(id) {
  const s = S.spaces.find(x => x.id === id);
  if (!s) return notFound('Deze ruimte bestaat niet (meer).', '#/ruimtes', 'Naar ruimtes');
  const tasks = S.tasks.filter(t => t.space_id === id).sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
  const open = tasks.filter(t => t.status !== 'klaar');
  const done = tasks.filter(t => t.status === 'klaar');
  shell('ruimtes', `
    <a class="back" href="#/ruimtes">Ruimtes</a>
    <div class="page-head"><div><h1>${esc(s.name)}</h1><p class="sub">${CAT[s.category]}${s.description ? '. ' + esc(s.description) : ''}</p></div>
      <div class="actions">
        <button class="btn" data-act="edit-space" data-id="${s.id}">Bewerken</button>
        <button class="btn" data-act="add-existing" data-id="${s.id}">Bestaande taak toevoegen</button>
        <button class="btn primary" data-act="new-task" data-space="${s.id}">Nieuwe taak</button>
      </div></div>
    ${open.length ? taskList(open, { hideSpace: true })
      : `<div class="panel empty"><h2>Nog geen taken in ${esc(s.name)}</h2><p>Maak een nieuwe taak of verplaats een bestaande taak naar deze ruimte.</p></div>`}
    ${done.length ? `<section class="section"><header><h2>Afgeronde klussen</h2><span class="n num">${done.length}</span></header>${taskList(done, { hideSpace: true })}</section>` : ''}
    <p style="margin-top:40px"><button class="linkish" data-act="delete-space" data-id="${s.id}">Ruimte verwijderen</button></p>`);
}

async function viewTask(id) {
  let t;
  try { t = await api('/tasks/' + id); } catch (e) {
    if (e.message === 'auth') return;
    return notFound('Deze taak bestaat niet (meer).', '#/taken', 'Naar taken');
  }
  const p = t.progress == null ? 0 : t.progress;
  let gauge = '';
  if (t.due_date && !['klaar', 'gepauzeerd'].includes(t.status)) {
    const from = t.last_done ? `laatst <b>${fmtDate(t.last_done)}</b>` : 'nog nooit gedaan';
    gauge = `<div class="big-gauge"><div class="track"><div class="fill" style="--p:${p.toFixed(3)}"></div></div>
      <div class="ends"><span>${from}</span><span>volgende <b class="next">${fmtDate(t.due_date, true)}</b>${t.days_left <= 13 ? ` (${dueText(t)})` : ''}</span></div></div>`;
  }
  const statusSeg = Object.entries(STATUS).filter(([k]) => k !== 'klaar' || t.recurrence === 'once')
    .map(([k, v]) => `<label><input type="radio" name="st" value="${k}" data-act="set-status" data-id="${t.id}"${t.status === k ? ' checked' : ''}><span>${v}</span></label>`).join('');

  const hist = [
    ...t.completions.map(c => ({ key: c.done_on + 'Z' + String(c.id).padStart(8, '0'), html: `
      <li><time>${fmtDate(c.done_on, true)}</time>
        <div class="what"><span class="done-mark">Gedaan</span> door <b>${esc(c.user_name || 'onbekend')}</b>${[c.minutes ? plural(c.minutes, 'minuut', 'minuten') : '', c.cost != null ? money(c.cost) : ''].filter(Boolean).map(x => `<span class="num">, ${x}</span>`).join('')}
          ${c.note ? `<p>${esc(c.note)}</p>` : ''}
          ${c.logged_by_name && c.logged_by !== c.user_id ? `<p>Genoteerd door ${esc(c.logged_by_name)}</p>` : ''}</div>
        <button class="icon-btn" data-act="del-completion" data-id="${c.id}" data-task="${t.id}" aria-label="Registratie verwijderen" title="Registratie verwijderen">×</button></li>` })),
    ...t.activity.map(a => ({ key: a.created_at.slice(0, 10) + 'A' + String(a.id).padStart(8, '0'), html: `
      <li><time>${fmtDate(a.created_at, true)}</time>
        <div class="what">${esc(a.action[0].toUpperCase() + a.action.slice(1))} door ${esc(a.user_name || 'systeem')}${a.detail ? `<p>${esc(a.detail)}</p>` : ''}</div><span></span></li>` })),
  ].sort((a, b) => b.key.localeCompare(a.key)).map(x => x.html).join('');

  const facts = [
    ['Ruimte', t.space_name ? `<a href="#/ruimtes/${t.space_id}">${esc(t.space_name)}</a>` : 'geen'],
    ['Categorie', CAT[t.category]],
    ['Herhaling', intervalText(t)],
    t.recurrence === 'interval' ? ['Planning', t.schedule_mode === 'fixed' ? 'vast schema' : 'vanaf laatste keer'] : null,
    t.season_months.length ? ['Alleen in', seasonText(t.season_months)] : null,
    ['Toegewezen aan', esc(t.assignee_name || 'iedereen')],
    ['Prioriteit', PRIO[t.priority]],
    t.estimate_minutes ? ['Geschatte tijd', plural(t.estimate_minutes, 'minuut', 'minuten')] : null,
    ['Keer gedaan', String(t.times_done)],
  ].filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

  shell(null, `
    <a class="back" href="${t.space_id ? '#/ruimtes/' + t.space_id : '#/taken'}">${t.space_id ? esc(t.space_name) : 'Taken'}</a>
    <div class="detail u-${t.urgency}">
      <div>
        <h1>${esc(t.title)}</h1>
        ${t.description ? `<p class="sub" style="color:var(--muted);margin:8px 0 0;max-width:65ch">${esc(t.description)}</p>` : ''}
        ${gauge}
        <div class="detail-actions">
          ${t.status !== 'klaar' ? `<button class="btn primary" data-act="complete" data-id="${t.id}">Markeer als gedaan</button>`
                                 : `<button class="btn primary" data-act="reopen" data-id="${t.id}">Heropen taak</button>`}
          <button class="btn" data-act="edit-task" data-id="${t.id}">Bewerken</button>
          <button class="btn" data-act="dup-task" data-id="${t.id}">Kopiëren naar ruimte</button>
          <button class="btn ghost" data-act="delete-task" data-id="${t.id}">Verwijderen</button>
        </div>
        <div class="status-row"><span>Status</span><div class="seg" role="radiogroup" aria-label="Status">${statusSeg}</div></div>
        <section class="block"><h2>Instructies</h2>
          <div class="panel prose">${t.instructions ? md(t.instructions) : '<p class="empty-note" style="padding:0">Nog geen instructies. Voeg stappen, maten, onderdeelnummers of links toe via Bewerken.</p>'}</div></section>
        <section class="block"><h2>Geschiedenis</h2>
          ${hist ? `<ul class="history panel">${hist}</ul>` : '<div class="panel"><p class="empty-note">Nog niets gebeurd met deze taak.</p></div>'}</section>
      </div>
      <aside><dl class="facts panel">${facts}</dl></aside>
    </div>`);
}

async function viewLog() {
  let rows;
  try { rows = await api('/activity?limit=500'); } catch (e) { if (e.message === 'auth') return; throw e; }
  const since = new Date(); since.setDate(since.getDate() - 30);
  const sinceISO = since.toISOString().slice(0, 10);
  const recentDone = rows.filter(r => r.action === 'uitgevoerd' && (r.done_on || '') >= sinceISO);
  const stats = S.users.map(u => {
    const mine = recentDone.filter(r => r.user_id === u.id);
    const mins = mine.reduce((s, r) => s + (r.minutes || 0), 0);
    return `<div class="panel stat"><b>${mine.length}</b><span>keer gedaan door ${esc(u.display_name)}${mins ? `, ${String(Math.round(mins / 6) / 10).replace('.', ',')} uur` : ''}</span></div>`;
  }).join('');
  const cost = recentDone.reduce((s, r) => s + (r.cost || 0), 0);

  let list = rows.filter(r => (L.type === 'all' || r.action === 'uitgevoerd') && (!L.who || String(r.user_id) === L.who));
  const groups = {};
  for (const r of list) { const d = r.done_on || r.created_at.slice(0, 10); (groups[d] = groups[d] || []).push(r); }
  const html = Object.keys(groups).sort().reverse().map(d => `
    <div class="day-group"><h3>${fmtLongDay(d)}</h3><ul class="history log panel">${groups[d].map(r => `
      <li class="act-${r.action}"><div class="what"><span class="who">${esc(r.user_name || 'Systeem')}</span>
        <span class="verb">${{ uitgevoerd: 'deed', aangemaakt: 'maakte', bewerkt: 'wijzigde', status: 'zette status van', verwijderd: 'verwijderde' }[r.action] || esc(r.action)}</span>
        ${r.task_id ? `<a href="#/taak/${r.task_id}">${esc(r.task_title)}</a>` : `<span>${esc(r.task_title)}</span>`}
        ${r.action === 'status' ? `<p>${esc(r.detail)}</p>` : ''}
        ${r.action === 'uitgevoerd' ? [[r.minutes ? plural(r.minutes, 'minuut', 'minuten') : '', r.cost != null ? money(r.cost) : ''].filter(Boolean).join(', '), r.note ? esc(r.note) : '', r.logged_by_name && r.logged_by_name !== r.user_name ? 'Genoteerd door ' + esc(r.logged_by_name) : ''].filter(Boolean).map(x => `<p>${x}</p>`).join('') : ''}
        ${r.action === 'bewerkt' && r.detail ? `<p>${esc(r.detail)}</p>` : ''}
      </div></li>`).join('')}</ul></div>`).join('');

  shell('logboek', `
    <div class="page-head"><div><h1>Logboek</h1><p class="sub">Wie deed wat, en wanneer.</p></div></div>
    <div class="stats">${stats}<div class="panel stat"><b class="num">${money(cost) || '€ 0,00'}</b><span>uitgegeven, afgelopen 30 dagen</span></div></div>
    <div class="toolbar"><div class="row">
      <div class="seg" role="radiogroup" aria-label="Soort">
        <label><input type="radio" name="lt" value="done" data-log="type"${L.type === 'done' ? ' checked' : ''}><span>Uitgevoerd</span></label>
        <label><input type="radio" name="lt" value="all" data-log="type"${L.type === 'all' ? ' checked' : ''}><span>Alle wijzigingen</span></label>
      </div>
      <select data-log="who" aria-label="Persoon"><option value="">Iedereen</option>${S.users.map(u => `<option value="${u.id}"${String(u.id) === L.who ? ' selected' : ''}>${esc(u.display_name)}</option>`).join('')}</select>
    </div></div>
    ${html || '<div class="panel empty"><h2>Nog niets gelogd</h2><p>Zodra iemand een taak als gedaan markeert, verschijnt dat hier met naam en datum.</p></div>'}`);
}

function notFound(msg, href, label) {
  shell(null, `<div class="panel empty"><h2>${esc(msg)}</h2><p>Misschien is hij verwijderd.</p><a class="btn" href="${href}">${label}</a></div>`);
}

/* ================================================================ login */
function renderLogin(msg) {
  app.innerHTML = `
  <div class="login-wrap"><form class="login" id="login-form">
    <div class="brand"><img src="static/icon.svg" alt="">Huisboek</div>
    <p class="lead">Onderhoud in en om het huis.</p>
    <label class="field"><span>Gebruikersnaam</span><input type="text" name="username" autocomplete="username" autocapitalize="none" required autofocus></label>
    <label class="field"><span>Wachtwoord</span><input type="password" name="password" autocomplete="current-password" required></label>
    <p class="form-error" role="alert" style="margin:0"${msg && msg !== 'Log in om verder te gaan.' ? '' : ' hidden'}>${esc(msg || '')}</p>
    <button class="btn primary" type="submit">Inloggen</button>
  </form></div>`;
  const form = document.getElementById('login-form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = form.querySelector('.form-error');
    const btn = form.querySelector('button');
    btn.disabled = true; err.hidden = true;
    try {
      S.me = await api('/login', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      await loadAll();
      route();
    } catch (x) { err.textContent = x.message; err.hidden = false; }
    finally { btn.disabled = false; }
  });
}

/* ================================================================ dialogs */
function openDialog({ title, body, submit = 'Opslaan', danger = false, wide = false, onSubmit }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'dlg' + (wide ? ' wide' : '');
  dlg.innerHTML = `<form class="dlg-form" novalidate>
    <header><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Sluiten">×</button></header>
    <div class="dlg-body">${body}</div>
    <p class="form-error" role="alert" hidden></p>
    <footer><button type="button" class="btn ghost" data-close>Annuleren</button><button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(submit)}</button></footer>
  </form>`;
  document.body.appendChild(dlg);
  const form = dlg.querySelector('form');
  dlg.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dlg.close()));
  dlg.addEventListener('close', () => dlg.remove());
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = form.querySelector('.form-error');
    const btn = form.querySelector('[type=submit]');
    err.hidden = true; btn.disabled = true;
    try { await onSubmit(form); dlg.close(); }
    catch (x) { if (x.message !== 'auth') { err.textContent = x.message; err.hidden = false; } else dlg.close(); }
    finally { btn.disabled = false; }
  });
  dlg.showModal();
  const first = dlg.querySelector('.dlg-body input:not([type=hidden]), .dlg-body select, .dlg-body textarea');
  if (first) first.focus();
  return dlg;
}

function opts(pairs, selected) {
  return pairs.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(selected ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('');
}

function taskForm(t) {
  const isInt = t.recurrence === 'interval';
  const season = t.season_months || [];
  return `
    <label class="field"><span>Naam</span><input type="text" name="title" value="${esc(t.title)}" required maxlength="200" placeholder="Bijvoorbeeld: dakgoot schoonmaken"></label>
    <div class="grid-2">
      <label class="field"><span>Ruimte</span><select name="space_id">${opts([['', 'Geen ruimte'], ...S.spaces.map(s => [s.id, s.name])], t.space_id)}</select></label>
      <label class="field"><span>Categorie</span><select name="category">${opts(Object.entries(CAT), t.category)}</select></label>
    </div>
    <label class="field"><span>Korte beschrijving</span><input type="text" name="description" value="${esc(t.description)}" maxlength="5000"></label>
    <fieldset><legend>Herhaling</legend>
      <div class="seg">
        <label><input type="radio" name="recurrence" value="once"${!isInt ? ' checked' : ''}><span>Eenmalig</span></label>
        <label><input type="radio" name="recurrence" value="interval"${isInt ? ' checked' : ''}><span>Terugkerend</span></label>
      </div>
      <div class="recur-box" data-recur${isInt ? '' : ' hidden'}>
        <div class="inline"><span class="label">Elke</span>
          <input type="number" name="interval_value" min="1" max="1000" value="${esc(t.interval_value || 1)}" aria-label="Aantal">
          <select name="interval_unit" aria-label="Eenheid">${opts([['day', 'dag(en)'], ['week', 'week/weken'], ['month', 'maand(en)'], ['year', 'jaar']], t.interval_unit || 'month')}</select>
        </div>
        <label class="field"><span>Volgende keer plannen</span>
          <select name="schedule_mode">${opts([['after_completion', 'Vanaf de dag dat het gedaan is'], ['fixed', 'Op vast schema (ook als je te laat was)']], t.schedule_mode)}</select></label>
        <fieldset><legend>Alleen in deze maanden <small style="font-weight:400;color:var(--muted)">(optioneel)</small></legend>
          <div class="months">${MONTHS.map((m, i) => `<label><input type="checkbox" name="season" value="${i + 1}"${season.includes(i + 1) ? ' checked' : ''}><span>${m}</span></label>`).join('')}</div>
          <small style="color:var(--muted)">Valt de volgende datum buiten deze maanden, dan schuift hij door naar de eerstvolgende toegestane maand.</small>
        </fieldset>
      </div>
    </fieldset>
    <div class="grid-3">
      <label class="field"><span>Volgende datum</span><input type="date" name="due_date" value="${esc(t.due_date || '')}"></label>
      <label class="field"><span>Status</span><select name="status">${opts(Object.entries(STATUS), t.status)}</select></label>
      <label class="field"><span>Prioriteit</span><select name="priority">${opts(Object.entries(PRIO), t.priority)}</select></label>
    </div>
    <div class="grid-2">
      <label class="field"><span>Toegewezen aan</span><select name="assignee_id">${opts([['', 'Iedereen'], ...S.users.map(u => [u.id, u.display_name])], t.assignee_id)}</select></label>
      <label class="field"><span>Geschatte tijd (minuten)</span><input type="number" name="estimate_minutes" min="0" value="${esc(t.estimate_minutes ?? '')}"></label>
    </div>
    <label class="field"><span>Instructies</span>
      <textarea name="instructions" rows="8" placeholder="1. Zet de kraan dicht&#10;2. ...&#10;- [ ] afvinkbare stap&#10;**vet**, links met https://...">${esc(t.instructions)}</textarea>
      <small>Genummerde stappen (1.), opsommingen (-), afvinklijstjes (- [ ]), **vet**, kopjes (#) en links worden netjes weergegeven.</small></label>`;
}

function readTaskForm(form) {
  const fd = new FormData(form);
  const o = Object.fromEntries(fd);
  o.season_months = fd.getAll('season').map(Number);
  delete o.season;
  return o;
}

function wireTaskForm(dlg) {
  const box = dlg.querySelector('[data-recur]');
  dlg.querySelectorAll('input[name=recurrence]').forEach(r => r.addEventListener('change', () => {
    box.hidden = dlg.querySelector('input[name=recurrence]:checked').value !== 'interval';
  }));
  // Nieuwe ruimte kiezen? Neem de categorie van die ruimte over.
  dlg.querySelector('select[name=space_id]').addEventListener('change', e => {
    const s = S.spaces.find(x => String(x.id) === e.target.value);
    if (s) dlg.querySelector('select[name=category]').value = s.category;
  });
}

function newTaskDialog(spaceId) {
  const space = S.spaces.find(s => String(s.id) === String(spaceId));
  const t = { title: '', description: '', instructions: '', recurrence: 'interval', interval_value: 1, interval_unit: 'month',
    schedule_mode: 'after_completion', season_months: [], due_date: todayISO(), status: 'open', priority: 2,
    space_id: space ? space.id : '', category: space ? space.category : (F.cat || 'huis'), assignee_id: '' };
  const dlg = openDialog({ title: 'Nieuwe taak', body: taskForm(t), submit: 'Taak toevoegen', wide: true, onSubmit: async form => {
    const r = await api('/tasks', { method: 'POST', body: readTaskForm(form) });
    await loadAll(); toast('Taak toegevoegd');
    location.hash = '#/taak/' + r.id;
  } });
  wireTaskForm(dlg);
}

async function editTaskDialog(id) {
  const t = await api('/tasks/' + id);
  const dlg = openDialog({ title: 'Taak bewerken', body: taskForm(t), wide: true, onSubmit: async form => {
    await api('/tasks/' + id, { method: 'PUT', body: readTaskForm(form) });
    await loadAll(); toast('Wijzigingen opgeslagen'); route();
  } });
  wireTaskForm(dlg);
}

function completeDialog(id) {
  const t = S.tasks.find(x => x.id === id);
  if (!t) return;
  const next = t.recurrence === 'interval'
    ? `<p style="margin:0;color:var(--muted)">De volgende keer wordt automatisch gepland (${intervalText(t)}).</p>`
    : `<p style="margin:0;color:var(--muted)">Dit is een eenmalige taak; hij wordt afgerond.</p>`;
  openDialog({ title: t.title, submit: 'Opslaan als gedaan', body: `
    <div class="grid-2">
      <label class="field"><span>Gedaan door</span><select name="user_id">${opts(S.users.map(u => [u.id, u.display_name]), S.me.id)}</select></label>
      <label class="field"><span>Datum</span><input type="date" name="done_on" value="${todayISO()}" max="${todayISO()}" required></label>
    </div>
    <div class="grid-2">
      <label class="field"><span>Tijd besteed (minuten)</span><input type="number" name="minutes" min="0" value="${esc(t.estimate_minutes ?? '')}"></label>
      <label class="field"><span>Kosten (€)</span><input type="text" name="cost" inputmode="decimal" placeholder="0,00"></label>
    </div>
    <label class="field"><span>Notitie</span><textarea name="note" rows="3" placeholder="Bijvoorbeeld: filter vervangen, nieuw type gekocht bij..."></textarea></label>
    ${next}`,
  onSubmit: async form => {
    await api(`/tasks/${id}/complete`, { method: 'POST', body: Object.fromEntries(new FormData(form)) });
    await loadAll(); toast('Genoteerd als gedaan'); route();
    const row = document.querySelector(`[data-row="${id}"]`);
    if (row) row.classList.add('just-done');
  } });
}

function spaceDialog(s) {
  const isNew = !s;
  s = s || { name: '', category: 'huis', description: '' };
  openDialog({ title: isNew ? 'Nieuwe ruimte' : 'Ruimte bewerken', submit: isNew ? 'Ruimte toevoegen' : 'Opslaan', body: `
    <label class="field"><span>Naam</span><input type="text" name="name" value="${esc(s.name)}" required maxlength="120" placeholder="Bijvoorbeeld: Badkamer, Voortuin, Auto"></label>
    <label class="field"><span>Categorie</span><select name="category">${opts(Object.entries(CAT), s.category)}</select></label>
    <label class="field"><span>Omschrijving</span><textarea name="description" rows="3" placeholder="Handige vaste gegevens: kenteken, maten, type ketel, verfkleur...">${esc(s.description)}</textarea></label>`,
  onSubmit: async form => {
    const body = Object.fromEntries(new FormData(form));
    if (isNew) {
      const r = await api('/spaces', { method: 'POST', body });
      await loadAll(); toast('Ruimte toegevoegd'); location.hash = '#/ruimtes/' + r.id;
    } else {
      await api('/spaces/' + s.id, { method: 'PUT', body });
      await loadAll(); toast('Ruimte opgeslagen'); route();
    }
  } });
}

function confirmDialog(title, text, submit, fn) {
  openDialog({ title, body: `<p style="margin:0">${text}</p>`, submit, danger: true, onSubmit: fn });
}

/* ================================================================ accounts (PHP-versie) */
async function accountsDialog() {
  S.users = await api('/users');
  const rows = S.users.map(u => `
    <li><div class="what"><b>${esc(u.display_name)}</b>${u.id === S.me.id ? ' (jij)' : ''}
      <p>${esc(u.username)}, ${u.can_login ? 'kan inloggen' : 'geen login'}</p></div>
      <button type="button" class="btn small" data-act="edit-user" data-id="${u.id}">Wijzigen</button></li>`).join('');
  const dlg = openDialog({ title: 'Accounts', submit: 'Huisgenoot toevoegen', body: `
    <ul class="history panel accounts">${rows}</ul>
    <fieldset><legend>Nieuwe huisgenoot</legend>
      <div class="grid-2">
        <label class="field"><span>Gebruikersnaam</span><input type="text" name="username" autocapitalize="none" maxlength="60"></label>
        <label class="field"><span>Naam</span><input type="text" name="display_name" maxlength="60"></label>
      </div>
      <label class="field"><span>Wachtwoord</span><input type="password" name="password" autocomplete="new-password">
        <small>Laat leeg voor iemand die wel taken krijgt maar niet inlogt. Minimaal 8 tekens.</small></label>
    </fieldset>`,
  onSubmit: async form => {
    await api('/users', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
    await loadAll(); toast('Huisgenoot toegevoegd'); route();
  } });
  dlg.querySelector('.dlg-body input').blur();
}

function editUserDialog(id) {
  const u = S.users.find(x => x.id === id);
  if (!u) return;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  const self = u.id === S.me.id;
  openDialog({ title: `${u.display_name} wijzigen`, body: `
    <label class="field"><span>Naam</span><input type="text" name="display_name" value="${esc(u.display_name)}" maxlength="60" required></label>
    ${self ? `<label class="field"><span>Huidig wachtwoord</span><input type="password" name="current_password" autocomplete="current-password">
      <small>Alleen nodig als je je wachtwoord wijzigt.</small></label>` : ''}
    <label class="field"><span>Nieuw wachtwoord</span><input type="password" name="password" autocomplete="new-password">
      <small>Leeg laten om niets te veranderen. Minimaal 8 tekens.${u.can_login ? '' : ' Met een wachtwoord kan deze persoon voortaan inloggen.'}</small></label>
    ${!self && u.can_login ? `<label class="inline" style="gap:10px"><input type="checkbox" name="disable_login" value="1" style="flex:none;width:18px;height:18px"><span>Login uitzetten (geschiedenis blijft bewaard)</span></label>` : ''}`,
  onSubmit: async form => {
    await api('/users/' + id, { method: 'PUT', body: Object.fromEntries(new FormData(form)) });
    await loadAll(); toast('Account opgeslagen'); route();
  } });
}

/* ================================================================ actions */
const ACTIONS = {
  'new-task': b => newTaskDialog(b.dataset.space),
  'edit-task': b => editTaskDialog(+b.dataset.id),
  'complete': b => completeDialog(+b.dataset.id),
  'reopen': async b => {
    await api(`/tasks/${b.dataset.id}/status`, { method: 'POST', body: { status: 'open' } });
    await loadAll(); toast('Taak heropend'); route();
  },
  'set-status': async b => {
    await api(`/tasks/${b.dataset.id}/status`, { method: 'POST', body: { status: b.value } });
    await loadAll(); toast(`Status: ${STATUS[b.value]}`); route();
  },
  'delete-task': b => {
    const t = S.tasks.find(x => x.id === +b.dataset.id);
    confirmDialog('Taak verwijderen?', `“${esc(t ? t.title : '')}” en de bijbehorende registraties worden verwijderd. In het logboek blijft staan dat de taak verwijderd is.`, 'Verwijderen', async () => {
      await api('/tasks/' + b.dataset.id, { method: 'DELETE' });
      await loadAll(); toast('Taak verwijderd');
      location.hash = t && t.space_id ? '#/ruimtes/' + t.space_id : '#/taken';
    });
  },
  'dup-task': b => {
    openDialog({ title: 'Kopiëren naar ruimte', submit: 'Kopie maken', body: `
      <p style="margin:0;color:var(--muted)">Handig voor dezelfde klus op meerdere plekken, zoals ramen lappen per kamer. De kopie krijgt eigen status en geschiedenis.</p>
      <label class="field"><span>Naar ruimte</span><select name="space_id">${opts([['', 'Geen ruimte'], ...S.spaces.map(s => [s.id, s.name])])}</select></label>`,
    onSubmit: async form => {
      const r = await api(`/tasks/${b.dataset.id}/duplicate`, { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      await loadAll(); toast('Kopie gemaakt'); location.hash = '#/taak/' + r.id;
    } });
  },
  'del-completion': b => confirmDialog('Registratie verwijderen?', 'Deze uitvoering verdwijnt uit de geschiedenis en het logboek. De geplande datum verandert niet; pas die zo nodig aan via Bewerken.', 'Verwijderen', async () => {
    await api('/completions/' + b.dataset.id, { method: 'DELETE' });
    await loadAll(); toast('Registratie verwijderd'); route();
  }),
  'new-space': () => spaceDialog(null),
  'edit-space': b => spaceDialog(S.spaces.find(s => s.id === +b.dataset.id)),
  'delete-space': b => {
    const s = S.spaces.find(x => x.id === +b.dataset.id);
    const n = S.tasks.filter(t => t.space_id === s.id).length;
    confirmDialog('Ruimte verwijderen?', `“${esc(s.name)}” wordt verwijderd.${n ? ` De ${plural(n, 'taak', 'taken')} blijven bestaan, zonder ruimte.` : ''}`, 'Verwijderen', async () => {
      await api('/spaces/' + s.id, { method: 'DELETE' });
      await loadAll(); toast('Ruimte verwijderd'); location.hash = '#/ruimtes';
    });
  },
  'add-existing': b => {
    const sid = +b.dataset.id;
    const others = S.tasks.filter(t => t.space_id !== sid).sort((a, b2) => a.title.localeCompare(b2.title, 'nl'));
    if (!others.length) { toast('Er zijn geen andere taken om toe te voegen'); return; }
    openDialog({ title: 'Bestaande taak toevoegen', submit: 'Verplaatsen naar deze ruimte', body: `
      <label class="field"><span>Taak</span><select name="task" required>${opts(others.map(t => [t.id, t.title + (t.space_name ? ` (nu in ${t.space_name})` : '')]))}</select>
      <small>De taak verhuist naar deze ruimte. Wil je hem op beide plekken? Gebruik dan Kopiëren naar ruimte op de taak zelf.</small></label>`,
    onSubmit: async form => {
      await api(`/tasks/${form.task.value}/space`, { method: 'POST', body: { space_id: sid } });
      await loadAll(); toast('Taak toegevoegd aan ruimte'); route();
    } });
  },
  'filter-cat': b => { F.cat = b.dataset.cat; document.querySelectorAll('[data-act=filter-cat]').forEach(c => c.setAttribute('aria-pressed', c === b)); renderTaskResults(); },
  'filter-nospace': (b, e) => { e.preventDefault(); Object.assign(F, { space: 'none', status: 'actief', cat: '', q: '' }); location.hash = '#/taken'; },
  'reset-filters': () => { Object.assign(F, { q: '', cat: '', status: 'actief', space: '', who: '' }); viewTasks(); },
  'accounts': () => accountsDialog(),
  'edit-user': b => editUserDialog(+b.dataset.id),
  'logout': async () => { await api('/logout', { method: 'POST' }); S.me = null; renderLogin(); },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.type === 'radio') return;
  const fn = ACTIONS[b.dataset.act];
  if (!fn) return;
  Promise.resolve(fn(b, e)).catch(err => { if (err.message !== 'auth') toast(err.message); });
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.act === 'set-status') {
    Promise.resolve(ACTIONS['set-status'](el)).catch(err => { if (err.message !== 'auth') toast(err.message); });
  } else if (el.dataset.filter) { F[el.dataset.filter] = el.value; renderTaskResults(); }
  else if (el.dataset.log) { L[el.dataset.log] = el.value; viewLog(); }
});
document.addEventListener('input', e => {
  if (e.target.dataset.filter === 'q') { F.q = e.target.value; renderTaskResults(); }
});

/* ================================================================ router */
async function route() {
  if (!S.me) return renderLogin();
  const h = location.hash.replace(/^#/, '') || '/';
  let m;
  try {
    if (h === '/' || h === '') viewOverview();
    else if (h === '/taken') viewTasks();
    else if (h === '/ruimtes') viewSpaces();
    else if ((m = h.match(/^\/ruimtes\/(\d+)$/))) viewSpace(+m[1]);
    else if ((m = h.match(/^\/taak\/(\d+)$/))) await viewTask(+m[1]);
    else if (h === '/logboek') await viewLog();
    else viewOverview();
  } catch (err) {
    if (err.message !== 'auth') toast(err.message);
  }
}
window.addEventListener('hashchange', route);

/* Gegevens verversen als je terugkomt naar het tabblad (bijv. na wijziging door je partner) */
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && S.me && !document.querySelector('dialog[open]')) {
    try { await loadAll(); route(); } catch (_) { /* afgehandeld in api() */ }
  }
});

(async function start() {
  try {
    S.me = await api('/me');
    await loadAll();
  } catch (_) { return; }
  route();
})();
