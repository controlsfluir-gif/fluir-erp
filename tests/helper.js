// Starts the real application on an in-memory database with an empty temporary data folder.
// Set TEST_DATABASE_URL to run on a PostgreSQL server instead. A new database is created there for each test file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluir-erp-test-'));
Object.assign(process.env, { DATA_DIR: dir, ERP_DB_DIR: 'memory://', ERP_MODE: 'live', DATABASE_URL: '', SETUP_CODE: 'test-setup-code', SMTP_HOST: process.env.TEST_SMTP_PORT ? '127.0.0.1' : '', SMTP_PORT: process.env.TEST_SMTP_PORT || '', SMTP_FROM: 'erp@example.com', BACKUP_DIR: '', BACKUP_COPY_DIR: path.join(dir, 'second') });
if (process.env.TEST_DATABASE_URL) {
  const { default: pg } = await import('pg'), c = new pg.Client(process.env.TEST_DATABASE_URL), name = 'erp_test_' + process.pid, u = new URL(process.env.TEST_DATABASE_URL);
  await c.connect(); await c.query('create database ' + name); await c.end(); u.pathname = '/' + name; process.env.DATABASE_URL = u.href;
}
const { openDb, db, today, addDays } = await import('../server/db.js');
const { migrate } = await import('../server/schema.js');
const { createApp } = await import('../server/index.js');
export { db, today, addDays, dir };
export const PW = 'TestPass12345';

export async function boot() {
  await openDb(); await migrate();
  const server = await new Promise((r) => { const s = createApp().listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = '';
    const call = async (method, url, body, headers = {}) => {
      const raw = Buffer.isBuffer(body);
      const r = await fetch(base + url, { method, headers: { 'X-Requested-With': 'fluir-erp', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), cookie, ...headers }, body: raw ? body : body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const type = r.headers.get('content-type') || '';
      return { status: r.status, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), type };
    };
    const ok = (m) => async (...a) => { const r = await call(m, ...a); if (r.status >= 400) throw new Error(`${m} ${a[0]}: ${r.status} ${r.body.error}`); return r.body; };
    return { call, get: ok('GET'), post: ok('POST'), put: ok('PUT'), del: ok('DELETE'), add: async (e, b) => (await ok('POST')(`/records/${e}`, b)).id, act: (e, id, a, b = {}) => ok('POST')(`/records/${e}/${id}/${a}`, b) };
  };
  const stop = async () => { server.closeAllConnections(); server.close(); await new Promise((r) => setTimeout(r, 1800)); await db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { client, stop };
}
/** First account, company state, and one login per role. */
export async function company(app) {
  const d = app.client();
  await d.post('/setup', { name: 'Test Director', email: 'd@example.com', password: PW, code: 'test-setup-code' });
  await d.put('/settings/company', { state: '27' });
  const users = { director: d };
  for (const role of ['production', 'operations', 'accounts', 'purchase', 'quality', 'sales', 'hr', 'employee']) {
    const emp = await d.add('employees', { code: role, name: `Test ${role}`, department: role === 'employee' ? 'Production' : 'Management', monthly_gross: 20000 });
    await d.post('/users', { name: `Test ${role}`, email: `${role}@example.com`, role, employee_id: emp, password: PW });
    const c = app.client(); await c.post('/login', { email: `${role}@example.com`, password: PW }); await c.post('/me/password', { current: PW, next: PW + 'x' });
    users[role] = Object.assign(c, { emp });
  }
  return users;
}
export const row = (rep, name, sec = 0) => rep.sections[sec].rows.find((r) => r.name === name);
