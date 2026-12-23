import express from 'express';
import path from 'node:path';
import net from 'node:net';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config, root } from './config.js';
import { db, openDb, today, fyStart, AppError } from './db.js';
import { migrate } from './schema.js';
import { ENTITIES, ROLES, DEPARTMENTS, DEPT_NAV, STATES, can, fieldHidden } from './entities.js';
import * as auth from './auth.js';
import * as crud from './crud.js';
import { dashboard, dashboardsFor } from './dashboards.js';
import { REPORTS, canReport, runReport } from './reports.js';
import { listAsReport, toExcel, toPdf, printDocument, PRINTS } from './export.js';
import { saveFile, openFile, logoPath, MAX_FILE } from './files.js';
import { getSettings, saveSetting } from './settings.js';
import { alertsFor, markRead, refreshAlerts, ALERT_TYPES, emailReady } from './notify.js';
import { backup, copyOffsite, listBackups, offsiteStatus } from './backup.js';
import { transferRoutes, pullStatus } from './transfer.js';
import { prefill, nextFor } from './prefill.js';
import { validGstin } from './gst.js';

const director = (req) => { if (req.user.role !== 'director') throw new AppError('Only the director can do this.', 403); };

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);
  if (config.clientIpHeader) app.use((req, _res, next) => { const ip = req.headers[config.clientIpHeader]; if (net.isIP(ip || '')) Object.defineProperty(req, 'ip', { value: ip }); next(); });
  app.set('query parser', 'simple');
  app.use((_q, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'` });
    if (config.secureCookies) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  const api = express.Router();
  api.use((_q, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(auth.csrfGuard);
  api.post('/files/:entity', auth.loadUser, auth.requireUser, express.raw({ type: () => true, limit: MAX_FILE }), async (req, res) => {
    let name; try { name = decodeURIComponent(req.headers['x-file-name'] || ''); } catch { throw new AppError('The file name is not valid.'); }
    res.json(await saveFile(req.user, req.params.entity, name, req.body));
  });
  api.use('/transfer', transferRoutes());
  api.use(express.json({ limit: '2mb' }));
  api.use(auth.loadUser);

  // ---- open routes
  api.get('/session', async (req, res) => {
    const s = await getSettings();
    const setup = !(await db.one('select 1 from users limit 1'));
    res.json({ mode: config.mode, company: { name: s.company.name, brand: s.company.brand, accent: s.company.accent, logo: s.company.logo_file || 'official' }, setup, setupCode: setup && !!config.setupCode, user: req.user || null,
      demoLogins: config.demo && !req.user ? (await import('./seed-demo.js')).DEMO_LOGINS : undefined });
  });
  api.get('/logo', async (_req, res) => {
    const f = await logoPath((await getSettings()).company.logo_file);
    if (!f) throw new AppError('No logo uploaded.', 404);
    res.type(f.mime).sendFile(f.full);
  });
  api.get('/health', async (_q, res) => { await db.one('select 1 ok'); res.json({ ok: true }); });
  api.post('/login', async (req, res) => { await auth.login(req, res); res.json({ ok: true }); });
  api.post('/logout', async (req, res) => { await auth.logout(req, res); res.json({ ok: true }); });
  api.post('/setup', async (req, res) => {
    const b = req.body || {};
    if (config.databaseUrl && !config.setupCode) throw new AppError('Set SETUP_CODE on the server before creating the first account.', 403);
    if (config.setupCode && b.code !== config.setupCode) throw new AppError('The setup code is incorrect.', 403);
    if (!String(b.name || '').trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email || '')) throw new AppError('Enter your name and a valid email.');
    auth.checkPassword(b.password);
    const hash = await auth.hashPassword(b.password);
    const [u] = await db.query(`insert into users(name,email,password_hash,role) select $1,$2,$3,'director' where not exists (select 1 from users) returning *`, [b.name.trim(), b.email.trim(), hash]);
    if (!u) throw new AppError('The first account already exists. Sign in instead.', 403);
    await auth.startSession(req, res, u);
    res.json({ ok: true });
  });

  api.use(auth.requireUser);
  // ---- signed-in routes
  api.get('/meta', async (req, res) => {
    const u = req.user, ents = {};
    const fieldOut = (e, lines) => (f) => { const { expr, hide, ...x } = f; return { ...x, ro: !!(expr || f.calc || f.type === 'auto'), ...(f.options === 'accounts' ? {} : {}), lines: undefined }; };
    for (const e of Object.values(ENTITIES)) {
      if (!can(u, e.name, 'r') && !can(u, e.name, 'c')) continue;
      ents[e.name] = {
        name: e.name, label: e.label, one: e.one, dept: e.dept, title: e.title, date: e.date, help: e.help, view: e.view, posting: e.posting, approval: !!e.approval, immutable: e.immutable, allocate: e.allocate, taxed: e.taxed,
        print: (e.print || []).map((k) => ({ key: k, label: PRINTS[k] })), next: nextFor(u, e.name),
        can: Object.fromEntries(['c', 'r', 'u', 'd', 'a'].map((a) => [a, can(u, e.name, a)])), scoped: !!e.scope?.roles.includes(u.role), scopeWrite: e.scope?.roles.includes(u.role) ? e.scopeWrite : undefined,
        fields: e.fields.filter((f) => !f.hidden && !fieldHidden(u, e, f)).map(fieldOut(e)),
        lines: e.lines && { label: e.lines.label, optional: e.lines.optional, fields: e.lines.fields.filter((f) => !fieldHidden(u, e, f, true)).map(fieldOut(e)) },
        presets: Object.entries(e.presets || {}).map(([key, p]) => ({ key, label: p[0] })),
      };
    }
    const s = await getSettings();
    const accounts = (await db.query('select code,name from accounts order by code')).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));
    res.json({ entities: ents, nav: DEPT_NAV, roles: ROLES, departments: DEPARTMENTS, states: STATES, accounts, dashboards: dashboardsFor(u), reports: Object.entries(REPORTS).filter(([, r]) => canReport(u, r)).map(([key, r]) => ({ key, title: r.title, dept: r.dept, params: r.params })), alertTypes: ALERT_TYPES, company: s.company, today: today(), fyStart: fyStart(), emailReady: emailReady() });
  });
  api.get('/dashboard/:key', async (req, res) => res.json(await dashboard(req.user, req.params.key, req.query)));

  const send = (res, buf, name, type, inline) => res.set({ 'Content-Type': type, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}` }).send(buf);
  const deliver = async (res, rep, format) => {
    const name = `${rep.title.replace(/[^\w]+/g, '-')}-${today()}`;
    if (format === 'xlsx') return send(res, await toExcel(rep), name + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    if (format === 'pdf') return send(res, await toPdf(rep), name + '.pdf', 'application/pdf');
    throw new AppError('Choose Excel or PDF.');
  };
  api.get('/reports/:key', async (req, res) => {
    const rep = await runReport(req.user, req.params.key, req.query);
    if (!req.query.format) return res.json(rep);
    await auth.audit(db, req.user, 'exported', 'report', null, rep.title);
    return deliver(res, rep, req.query.format);
  });
  api.get('/print/:entity/:id/:kind', async (req, res) => { const { buf, name } = await printDocument(req.user, req.params.entity, req.params.id, req.params.kind); send(res, buf, name, 'application/pdf', true); });
  api.get('/export/:entity', async (req, res) => {
    crud.need(req.user, req.params.entity, 'r');
    const rep = await listAsReport(req.user, req.params.entity, req.query);
    await auth.audit(db, req.user, 'exported', req.params.entity, null, rep.title);
    return deliver(res, rep, req.query.format);
  });
  api.get('/files/:id', async (req, res) => {
    const f = await openFile(req.user, req.params.id);
    const inline = req.query.view && ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(f.mime);
    res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}` }).sendFile(f.full);
  });
  api.get('/options/:entity', async (req, res) => res.json(await crud.options(req.user, req.params.entity, req.query)));
  api.get('/prefill/:target', async (req, res) => res.json(await prefill(req.user, req.params.target, req.query.from, req.query.id, req.query.arg)));

  api.get('/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const names = ['customer_orders', 'production_orders', 'customers', 'vendors', 'sales_invoices', 'purchase_orders', 'purchase_invoices', 'quotations', 'enquiries', 'items', 'dispatches', 'tenders', 'documents', 'employees', 'tasks', 'inspections'].filter((n) => can(req.user, n, 'r'));
    const out = [];
    for (const n of names) {
      const e = ENTITIES[n], { rows } = await crud.list(req.user, n, { q, size: 4 });
      for (const r of rows) out.push({ entity: n, type: e.one, id: r.id, label: String(r[e.title] ?? 'Draft'), sub: r[e.subtitle] || r.customer_id_label || r.vendor_id_label || '' });
      if (out.length > 30) break;
    }
    res.json(out);
  });

  // ---- records
  api.get('/records/:entity', async (req, res) => res.json(await crud.list(req.user, req.params.entity, req.query)));
  api.get('/records/:entity/:id', async (req, res) => {
    const row = await crud.get(req.user, req.params.entity, req.params.id);
    res.json({ row, related: await related(req.user, req.params.entity, row), activity: await db.query('select at,user_name,role,action,changes from audit_logs where entity=$1 and record_id=$2 order by id desc limit 50', [req.params.entity, row.id]).then((a) => a.map((x) => ({ ...x, changes: visible(req.user, req.params.entity, x.changes) }))) });
  });
  const changed = (entity) => { broadcast({ entity }); scheduleAlerts(); };
  api.post('/records/:entity', async (req, res) => { const r = await crud.save(req.user, req.params.entity, null, req.body); changed(req.params.entity); res.status(201).json(r); });
  api.put('/records/:entity/:id', async (req, res) => { const r = await crud.save(req.user, req.params.entity, req.params.id, req.body); changed(req.params.entity); res.json(r); });
  api.delete('/records/:entity/:id', async (req, res) => { const r = await crud.remove(req.user, req.params.entity, req.params.id); changed(req.params.entity); res.json(r); });
  api.post('/records/:entity/:id/:action', async (req, res) => { const r = await crud.act(req.user, req.params.entity, req.params.id, req.params.action, req.body || {}); changed(req.params.entity); res.json(r); });

  // Mark a whole day's attendance in one step.
  api.post('/attendance/day', async (req, res) => {
    crud.need(req.user, 'attendance', 'c');
    const { date, entries } = req.body || {};
    if (!Array.isArray(entries) || entries.length > 1000) throw new AppError('Nothing to save.');
    for (const x of entries) {
      const old = await db.one('select id from attendance where employee_id=$1 and date=$2', [Number(x.employee_id) || 0, String(date)]);
      await crud.save(req.user, 'attendance', old?.id || null, { date, employee_id: x.employee_id, status: x.status, check_in: x.check_in || null, check_out: x.check_out || null, overtime_hours: x.overtime_hours || 0 });
    }
    changed('attendance'); res.json({ ok: true, saved: entries.length });
  });
  api.get('/approvals', async (req, res) => {
    const out = [];
    for (const e of Object.values(ENTITIES)) if (e.approval && can(req.user, e.name, 'a')) {
      const { rows } = await crud.list(req.user, e.name, { preset: e.presets?.pending ? 'pending' : undefined, ...(e.presets?.pending ? {} : { f_approval_status: 'Pending' }), size: 100 });
      for (const r of rows) out.push({ entity: e.name, type: e.one, id: r.id, label: String(r.no || r.title || r.employee_id_label), detail: r.vendor_id_label || r.description || r.reason || r.type || r.requested_by_label || '', amount: r.total ?? null, date: r[e.date], own: r.created_by === req.user.id });
    }
    res.json(out);
  });
  api.get('/alerts', async (req, res) => res.json(await alertsFor(req.user)));
  api.post('/alerts/read', async (req, res) => { await markRead(req.user, Array.isArray(req.body?.ids) ? req.body.ids : null); res.json({ ok: true }); });

  // ---- my profile
  api.post('/me/password', async (req, res) => { await auth.changePassword(req.user, req.body?.current, req.body?.next); await auth.startSession(req, res, req.user); res.json({ ok: true }); });
  api.post('/me/alerts', async (req, res) => { const t = (req.body?.types || []).filter((x) => Object.hasOwn(ALERT_TYPES, x)); await db.query('update users set email_alerts=$1 where id=$2', [t.join(','), req.user.id]); res.json({ ok: true }); });
  api.get('/mywork', async (req, res) => {
    const id = req.user.employee_id ?? -1;
    res.json({
      linked: id !== -1,
      tasks: await db.query(`select id,title,due_date,priority,status,progress,app_today()-due_date late from tasks where assigned_to=$1 and status<>'Completed' order by due_date`, [id]),
      stages: await db.query(`select s.id,p.id pid,p.no,p.description,s.stage,s.status,p.expected_completion,app_today()-p.expected_completion late from production_stages s join production_orders p on p.id=s.production_order_id where s.assigned_to=$1 and s.status not in ('Completed','Not Applicable') and p.status not in ('Completed','Cancelled') order by p.expected_completion,s.seq limit 50`, [id]),
      done: (await db.one(`select count(*) n from tasks where assigned_to=$1 and status='Completed' and completed_on>=date_trunc('month',app_today())`, [id])).n,
      leave: await db.query(`select id,type,from_date,to_date,approval_status from leave_requests where employee_id=$1 order by from_date desc limit 5`, [id]),
    });
  });

  // ---- administration
  api.get('/users', async (req, res) => { director(req); res.json(await db.query(`select u.id,u.name,u.email,u.role,u.employee_id,e.name employee,u.active,u.last_login,u.must_change from users u left join employees e on e.id=u.employee_id order by u.name`)); });
  api.post('/users', async (req, res) => {
    director(req); const b = await checkUser(req.body); auth.checkPassword(req.body.password);
    try {
      const u = await db.one('insert into users(name,email,password_hash,role,employee_id,must_change) values ($1,$2,$3,$4,$5,true) returning id', [b.name, b.email, await auth.hashPassword(req.body.password), b.role, b.employee_id]);
      await auth.audit(db, req.user, 'created', 'users', u.id, b.name, { email: b.email, role: b.role }); res.json(u);
    } catch (e) { if (e.code === '23505') throw new AppError('A user with this email already exists.'); throw e; }
  });
  api.put('/users/:id', async (req, res) => {
    director(req); const id = crud.toId(req.params.id), b = await checkUser(req.body), active = req.body.active !== false;
    const old = await db.one('select * from users where id=$1', [id]); if (!old) throw new AppError('User not found.', 404);
    if (id === req.user.id && (b.role !== 'director' || !active)) throw new AppError('You cannot remove your own director access.');
    if (req.body.password) auth.checkPassword(req.body.password);
    try { await db.query('update users set name=$1,email=$2,role=$3,employee_id=$4,active=$5 where id=$6', [b.name, b.email, b.role, b.employee_id, active, id]); } catch (e) { if (e.code === '23505') throw new AppError('A user with this email already exists.'); throw e; }
    if (req.body.password) await db.query('update users set password_hash=$1,must_change=$2,failed_logins=0,locked_until=null where id=$3', [await auth.hashPassword(req.body.password), id !== req.user.id, id]);
    if (!active || old.role !== b.role || req.body.password) await db.query('delete from sessions where user_id=$1 and user_id<>$2', [id, req.user.id]);
    const ch = {}; for (const [k, a, z] of [['name', old.name, b.name], ['email', old.email, b.email], ['role', old.role, b.role], ['active', old.active, active], ['employee_id', old.employee_id, b.employee_id]]) if (a !== z) ch[k] = [a, z]; if (req.body.password) ch.password = 'reset';
    await auth.audit(db, req.user, 'edited', 'users', id, b.name, ch); res.json({ ok: true });
  });
  api.get('/settings', async (req, res) => { director(req); res.json({ ...(await getSettings()), backups: listBackups().slice(0, 10), backupCopy: offsiteStatus(), backupPull: await pullStatus(), emailReady: emailReady(), database: db.kind }); });
  api.put('/settings/:key', async (req, res) => {
    director(req); const k = req.params.key, all = await getSettings(); if (!Object.hasOwn(all, k)) throw new AppError('Unknown setting.');
    const next = { ...all[k] }; for (const f of Object.keys(next)) if (req.body[f] !== undefined) next[f] = req.body[f];
    if (k === 'company') {
      if (!String(next.name || '').trim()) throw new AppError('Enter the company name.');
      next.gstin = String(next.gstin || '').trim().toUpperCase();
      if (next.gstin && !validGstin(next.gstin)) throw new AppError('The GSTIN is not valid. Check it against your registration certificate.');
      if (next.state && !STATES.some((s) => s.value === next.state)) throw new AppError('Choose a state from the list.');
      if (next.gstin && next.state && next.gstin.slice(0, 2) !== next.state) throw new AppError('The first two digits of the GSTIN do not match the state.');
      for (const x of ['brand', 'accent']) if (!/^#[0-9a-f]{6}$/i.test(next[x])) throw new AppError('Choose colours from the picker.');
      if (all.company.state && next.state !== all.company.state && (await db.one(`select 1 from sales_invoices where status='Posted' limit 1`))) throw new AppError('The company state cannot change once invoices are posted, because their tax depends on it.');
    }
    if (k === 'finance' && next.locked_until && !/^\d{4}-\d{2}-\d{2}$/.test(next.locked_until)) throw new AppError('Enter a valid date.');
    if (k === 'alerts') for (const x of Object.keys(next)) if (x.endsWith('_days')) { next[x] = Number(next[x]); if (!Number.isInteger(next[x]) || next[x] < 0 || next[x] > 365) throw new AppError('Alert days must be between 0 and 365.'); }
    const ch = {}; for (const f of Object.keys(next)) if (String(next[f] ?? '') !== String(all[k][f] ?? '')) ch[f] = [all[k][f], next[f]];
    await saveSetting(k, next); await auth.audit(db, req.user, 'edited', 'settings', null, k, ch); scheduleAlerts(); res.json({ ok: true });
  });
  api.post('/backup', async (req, res) => { director(req); const b = await backup(); await auth.audit(db, req.user, 'backed up', 'settings', null, b.name); res.json(b); });
  api.get('/activity', async (req, res) => {
    director(req); const w = [], p = [], q = req.query, add = (s, v) => { p.push(v); w.push(s.replace('?', `$${p.length}`)); };
    if (q.user_id) add('user_id=?', crud.toId(q.user_id)); if (q.entity) add('entity=?', q.entity); if (q.action) add('action=?', q.action);
    for (const k of ['from', 'to']) if (q[k] && !/^\d{4}-\d{2}-\d{2}$/.test(q[k])) throw new AppError('Enter a valid date.');
    if (q.from) add(`(at at time zone 'Asia/Kolkata')::date>=?`, q.from); if (q.to) add(`(at at time zone 'Asia/Kolkata')::date<=?`, q.to); if (q.q) add(`record_label ilike ?`, `%${q.q}%`);
    const ws = w.length ? 'where ' + w.join(' and ') : '', page = Math.max(Number(q.page) || 1, 1);
    res.json({ rows: await db.query(`select * from audit_logs ${ws} order by id desc limit 50 offset ${(Math.floor(page) - 1) * 50}`, p), total: (await db.one(`select count(*) n from audit_logs ${ws}`, p)).n, actions: (await db.query('select distinct action from audit_logs order by 1')).map((a) => a.action) });
  });

  // ---- live updates
  api.get('/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.flushHeaders(); res.write(': connected\n\n');
    clients.add(res); const t = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(t); clients.delete(res); });
  });
  api.use((_q, _r) => { throw new AppError('Not found.', 404); });
  api.use((err, _req, res, _next) => {
    if (res.headersSent) return res.end();
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message, fields: err.fields });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The file is too large. The limit is 25 MB.' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'The request could not be read.' });
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong on the server. The change was not saved. Try again, and tell your administrator if it continues.' });
  });
  app.use('/api', api);

  const dist = path.join(root, 'client', 'dist');
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(dist, { index: false }));
  app.use((req, res) => { if (req.method !== 'GET') return res.sendStatus(404); const f = path.join(dist, 'index.html'); return fs.existsSync(f) ? res.set('Cache-Control', 'no-cache').sendFile(f) : res.status(503).send('Run "npm run build" first.'); });
  return app;
}

async function checkUser(b = {}) {
  const name = String(b.name || '').trim(), email = String(b.email || '').trim();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Enter a name and a valid email.');
  if (!Object.hasOwn(ROLES, b.role)) throw new AppError('Choose a role.');
  const employee_id = b.employee_id ? crud.toId(b.employee_id) : null;
  if (b.role === 'employee' && !employee_id) throw new AppError('Link an Employee login to an employee record, so they can see their own work.');
  if (employee_id && !(await db.one('select 1 from employees where id=$1', [employee_id]))) throw new AppError('Employee record not found.');
  return { name, email, role: b.role, employee_id };
}
function visible(user, name, ch) {
  if (!ch) return ch;
  const e = ENTITIES[name];
  return Object.fromEntries(Object.entries(ch).filter(([k]) => { const f = e.fields.find((x) => x.name === k); return !f || !fieldHidden(user, e, f); }).map(([k, v]) => [e.fields.find((f) => f.name === k)?.label || k, v]));
}
/** Records that point at this one, for the Related section. */
const RELATED = {
  customer_orders: ['production_orders:order_id', 'dispatches:order_id', 'sales_invoices:order_id', 'receipts:order_id', 'documents:order_id', 'tpi_calls:order_id', 'expenses:order_id', 'tasks:order_id'],
  production_orders: ['production_materials:production_order_id', 'production_output:production_order_id', 'stock_movements:production_order_id', 'inspections:production_order_id', 'documents:production_order_id', 'requisitions:production_order_id', 'tpi_calls:production_order_id', 'tasks:production_order_id'],
  customers: ['customer_orders:customer_id', 'sales_invoices:customer_id', 'receipts:customer_id', 'quotations:customer_id', 'enquiries:customer_id', 'follow_ups:customer_id'],
  vendors: ['purchase_orders:vendor_id', 'purchase_invoices:vendor_id', 'vendor_payments:vendor_id', 'items:vendor_id'],
  requisitions: ['vendor_quotes:requisition_id', 'purchase_orders:requisition_id'], purchase_orders: ['material_receipts:purchase_order_id', 'purchase_invoices:purchase_order_id', 'vendor_payments:purchase_order_id'],
  items: ['stock_movements:item_id', 'production_materials:item_id'], enquiries: ['quotations:enquiry_id', 'follow_ups:enquiry_id'], quotations: ['customer_orders:quotation_id'], employees: ['tasks:assigned_to', 'leave_requests:employee_id', 'attendance:employee_id', 'salaries:employee_id'],
  sales_invoices: ['sales_notes:invoice_id'], purchase_invoices: ['purchase_notes:bill_id'], dispatches: ['sales_invoices:dispatch_id'], material_receipts: ['inspections:material_receipt_id'],
};
async function related(user, name, row) {
  const out = [];
  for (const r of RELATED[name] || []) {
    const [e, f] = r.split(':'); if (!can(user, e, 'r')) continue;
    const x = await crud.list(user, e, { [`f_${f}`]: row.id, size: 8 });
    out.push({ entity: e, field: f, total: x.total, rows: x.rows });
  }
  if (name === 'production_orders') out.stages = undefined;
  if (name === 'production_orders' && (can(user, 'production_stages', 'r'))) {
    const s = await db.query(`select s.*, e.name assigned_to_label from production_stages s left join employees e on e.id=s.assigned_to where s.production_order_id=$1 order by s.seq`, [row.id]);
    row.stages = user.role === 'employee' ? s.map((x) => ({ ...x, mine: x.assigned_to === user.employee_id })) : s;
    row.shortages = await db.query(`select i.code,i.description,v.shortage,i.uom from v_shortage v join items i on i.id=v.item_id where v.production_order_id=$1`, [row.id]);
    row.missing_docs = (await db.query('select type from v_missing_docs where production_order_id=$1', [row.id])).map((d) => d.type);
  }
  return out;
}

const clients = new Set();
function broadcast(m) { const s = `data: ${JSON.stringify(m)}\n\n`; for (const c of clients) c.write(s); }
let timer = null;
function scheduleAlerts() { if (!timer) { timer = setTimeout(() => { timer = null; refreshAlerts().then(() => broadcast({ entity: 'alerts' })).catch((e) => console.error('Alert refresh failed:', e.message)); }, 1500); timer.unref(); } }

export async function start() {
  if (!config.demo && fs.existsSync(path.join(config.dataDir, 'MOVED.txt'))) throw new Error(fs.readFileSync(path.join(config.dataDir, 'MOVED.txt'), 'utf8'));
  await openDb(); await migrate(); await getSettings();
  if (config.demo) await (await import('./seed-demo.js')).seedIfEmpty();
  await refreshAlerts();
  setInterval(scheduleAlerts, 10 * 60e3).unref();
  const daily = async () => { copyOffsite(); const last = listBackups()[0]; if (!last || Date.now() - Date.parse(last.at) > 23.5 * 3600e3) { try { const b = await backup(); console.log(`Backup ${b.name}: ${b.records} records`); } catch (e) { console.error('BACKUP FAILED:', e.message); } } };
  daily(); setInterval(daily, 3600e3).unref();
  const app = createApp();
  return new Promise((ok, bad) => { const s = app.listen(config.port, config.host, (e) => (e ? bad(e) : ok(s))); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await start();
    console.log(`FLUIR CONTROLS ERP (${config.mode.toUpperCase()} data, ${db.kind} database) at http://localhost:${config.port}`);
  } catch (e) { console.error('Could not start:', e.message); process.exit(1); }
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await db.close().catch(() => {}); process.exit(0); });
}
