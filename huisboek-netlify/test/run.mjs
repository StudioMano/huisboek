/* API-tests: node test/run.mjs */
import assert from 'node:assert/strict';
process.env.HUISBOEK_USERS = 'menno:Menno:pieppiep;mijke:Mijke:pieppiep;nori:Nori:pieppiep';
const { start } = await import('./server.mjs');
const srv = start(0); await new Promise(r => srv.on('listening', r));
const B = `http://127.0.0.1:${srv.address().port}/api`;
let cookie = '';
async function c(method, p, body, { header = true } = {}) {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(header ? { 'X-Requested-With': 'huisboek' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc[0].split(';')[0].endsWith('=') ? '' : sc[0].split(';')[0];
  return { status: r.status, data: await r.json() };
}
const ok = (name, cond) => { assert.ok(cond, name); console.log('ok  ', name); };

ok('zonder login 401', (await c('GET', '/tasks')).status === 401);
ok('zonder header 403', (await c('POST', '/login', {}, { header: false })).status === 403);
ok('fout wachtwoord', (await c('POST', '/login', { username: 'menno', password: 'x' })).status === 401);
ok('nori logt in', (await c('POST', '/login', { username: 'Nori', password: 'pieppiep' })).data.display_name === 'Nori');
ok('drie accounts', (await c('GET', '/users')).data.map(u => u.display_name).join() === 'Menno,Mijke,Nori');
const sp = (await c('POST', '/spaces', { name: 'Auto', category: 'auto' })).data.id;
const heg = (await c('POST', '/tasks', { title: 'Heg snoeien', category: 'tuin', recurrence: 'interval', interval_value: '2', interval_unit: 'month', season_months: [5, 6, 7, 8, 9], due_date: '2026-11-20' })).data.id;
const wb = (await c('POST', '/tasks', { title: 'Winterbanden', space_id: String(sp), recurrence: 'interval', interval_value: 1, interval_unit: 'year', schedule_mode: 'fixed', season_months: [10], due_date: '2027-10-01' })).data.id;
const kraan = (await c('POST', '/tasks', { title: 'Kraan', recurrence: 'once', assignee_id: '3', due_date: '2026-12-04' })).data.id;
let tasks = (await c('GET', '/tasks')).data;
ok('heg is te laat', tasks.find(t => t.id === heg).urgency === 'late');
ok('kraan aan Nori', tasks.find(t => t.id === kraan).assignee_name === 'Nori');
ok('afvinken heg door Mijke', (await c('POST', `/tasks/${heg}/complete`, { user_id: 2, cost: '12,50', minutes: '40', note: 'netjes' })).data.ok);
let t = (await c('GET', `/tasks/${heg}`)).data;
ok('heg schuift naar 1 mei', t.due_date.endsWith('-05-01') && t.last_done_by === 'Mijke' && t.completions[0].cost === 12.5);
await c('POST', `/tasks/${wb}/complete`, {});
ok('winterbanden vast schema', (await c('GET', `/tasks/${wb}`)).data.due_date === '2028-10-01');
await c('POST', `/tasks/${kraan}/complete`, {});
ok('eenmalig wordt afgerond', (await c('GET', `/tasks/${kraan}`)).data.status === 'klaar');
ok('lege naam geweigerd', (await c('POST', '/tasks', { title: '' })).status === 400);
ok('toekomstdatum geweigerd', (await c('POST', `/tasks/${heg}/complete`, { done_on: '2099-01-01' })).status === 400);
const dup = (await c('POST', `/tasks/${heg}/duplicate`, { space_id: String(sp) })).data.id;
ok('kopie in ruimte', (await c('GET', `/tasks/${dup}`)).data.space_name === 'Auto');
await c('POST', `/tasks/${dup}/status`, { status: 'wacht' });
await c('DELETE', `/tasks/${dup}`);
ok('kopie verwijderd', (await c('GET', `/tasks/${dup}`)).status === 404);
const act = (await c('GET', '/activity?limit=50')).data;
ok('logboek bevat afvinken door Mijke', act.some(a => a.action === 'uitgevoerd' && a.user_name === 'Mijke' && a.cost === 12.5 && a.logged_by_name === 'Nori'));
await c('DELETE', `/spaces/${sp}`);
ok('ruimte weg, taak blijft', (await c('GET', `/tasks/${wb}`)).data.space_id === null);
ok('accounts: huisgenoot zonder login', (await c('POST', '/users', { username: 'oma', display_name: 'Oma' })).status === 201);
ok('eigen ww wijzigen vraagt huidig', (await c('PUT', '/users/3', { display_name: 'Nori', password: 'nieuwwachtwoord' })).status === 400);
ok('eigen ww wijzigen', (await c('PUT', '/users/3', { display_name: 'Nori', password: 'nieuwwachtwoord', current_password: 'pieppiep' })).status === 200);
ok('sessie blijft geldig na eigen wijziging', (await c('GET', '/me')).status === 200);
ok('te kort ww geweigerd', (await c('PUT', '/users/1', { display_name: 'Menno', password: 'kort' })).status === 400);

// gelijktijdige wijzigingen: niets mag verloren gaan
const many = await Promise.all(Array.from({ length: 12 }, (_, i) => c('POST', '/spaces', { name: `Ruimte ${i}`, category: 'huis' })));
ok('12 gelijktijdige schrijfacties gelukt', many.every(r => r.status === 201));
ok('alle 12 opgeslagen', (await c('GET', '/spaces')).data.length === 12);

const exp = await fetch(B + '/export', { headers: { Cookie: cookie } });
ok('back-up download', exp.headers.get('content-disposition').includes('huisboek-') && (await exp.json()).users.every(u => !('password_hash' in u)));
await c('POST', '/logout');
ok('uitgelogd', (await c('GET', '/tasks')).status === 401);
for (let i = 0; i < 8; i++) await c('POST', '/login', { username: 'menno', password: 'fout' });
ok('blokkade na 8 pogingen', (await c('POST', '/login', { username: 'menno', password: 'pieppiep' })).status === 429);
srv.close();
console.log('\nAlle tests geslaagd.');
