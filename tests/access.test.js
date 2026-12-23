// Permissions, sign-in security, documents, audit trail, email alerts and backup.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';

const mails = [];
const smtp = net.createServer((s) => { let data = false, buf = ''; s.write('220 test\r\n'); s.on('error', () => {}); s.on('data', (d) => { buf += d; if (data) { if (buf.includes('\r\n.\r\n')) { mails.push(buf); buf = ''; data = false; s.write('250 ok\r\n'); } return; } let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); if (/^DATA/i.test(l)) { data = true; s.write('354 go\r\n'); break; } s.write(/^QUIT/i.test(l) ? '221 bye\r\n' : '250 ok\r\n'); } }); });
await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
process.env.TEST_SMTP_PORT = smtp.address().port;
const { boot, company, today, addDays, db, PW, dir } = await import('./helper.js');

let app, u; const T = today(), id = {};
before(async () => { app = await boot(); u = await company(app); });
after(async () => { await app.stop(); smtp.close(); });
const status = async (c, m, url, b, h) => (await c.call(m, url, b, h)).status;

test('sign-in rules', async () => {
  const c = app.client();
  assert.equal(await status(c, 'GET', '/records/customers'), 401);
  assert.equal(await status(c, 'POST', '/setup', { name: 'x', email: 'x@example.com', password: PW, code: 'test-setup-code' }), 403, 'setup works only once');
  assert.equal(await status(c, 'POST', '/login', { email: 'd@example.com', password: 'wrong' }), 401);
  assert.equal(await status(c, 'POST', '/login', { email: 'd@example.com', password: PW }, { 'X-Requested-With': '' }), 403, 'cross-site requests are refused');
  await u.director.post('/users', { name: 'New', email: 'new@example.com', role: 'sales', password: PW });
  await c.post('/login', { email: 'new@example.com', password: PW }); assert.equal(await status(c, 'GET', '/records/customers'), 403, 'temporary password must be changed first');
  const hash = (await db.one(`select password_hash h from users where email='d@example.com'`)).h; assert.ok(hash.startsWith('scrypt$') && !hash.includes(PW));
  const l = app.client(); for (let i = 0; i < 8; i++) await l.call('POST', '/login', { email: 'hr@example.com', password: 'bad' }); assert.equal(await status(l, 'POST', '/login', { email: 'hr@example.com', password: PW + 'x' }), 429);
});

test('each role reaches only its own departments', async () => {
  const no = [['production', 'sales_invoices'], ['production', 'salaries'], ['operations', 'salaries'], ['purchase', 'sales_invoices'], ['quality', 'expenses'], ['sales', 'purchase_invoices'], ['hr', 'customer_orders'], ['employee', 'customers'], ['employee', 'sales_invoices'], ['accounts', 'enquiries']];
  for (const [r, e] of no) assert.equal(await status(u[r], 'GET', `/records/${e}`), 403, `${r} must not read ${e}`);
  for (const [r, e] of [['production', 'production_orders'], ['operations', 'customer_orders'], ['accounts', 'sales_invoices'], ['purchase', 'items'], ['quality', 'inspections'], ['sales', 'enquiries'], ['hr', 'salaries'], ['employee', 'production_orders']]) assert.equal(await status(u[r], 'GET', `/records/${e}`), 200, `${r} should read ${e}`);
  for (const r of ['production', 'operations', 'sales', 'employee']) { assert.equal(await status(u[r], 'GET', '/reports/profit-loss'), 403); assert.equal(await status(u[r], 'GET', '/dashboard/director'), 403); assert.equal(await status(u[r], 'GET', '/users'), 403); assert.equal(await status(u[r], 'GET', '/activity'), 403); }
  assert.equal(await status(u.accounts, 'GET', '/dashboard/accounts'), 200); assert.equal(await status(u.accounts, 'PUT', '/settings/finance', { locked_until: '' }), 403);
  assert.equal(await status(u.employee, 'GET', '/export/customers?format=xlsx'), 403);
});

test('money is hidden from roles that should not see it', async () => {
  id.cust = await u.sales.add('customers', { name: 'Hidden Money Co', state: '27', credit_limit: 777 });
  id.order = await u.sales.add('customer_orders', { customer_id: id.cust, po_no: 'P1', po_date: T, deadline: addDays(T, 3), lines: [{ description: 'V', qty: 2, rate: 4321, gst_rate: 18 }] });
  const { row } = await u.production.get(`/records/customer_orders/${id.order}`); assert.ok(!('order_value' in row)); assert.ok(!('rate' in row.lines[0]) && !('amount' in row.lines[0]));
  assert.ok(!('credit_limit' in (await u.production.get(`/records/customers/${id.cust}`)).row));
  assert.ok(!JSON.stringify(await u.production.get(`/records/customer_orders/${id.order}`)).includes('8642'));
  assert.ok(!JSON.stringify(await u.production.get('/options/items')).includes('rate"'));
});

test('employees see and update only their own work', async () => {
  id.mine = await u.production.add('tasks', { title: 'Mine', assigned_to: u.employee.emp, department: 'Production', due_date: T }); id.other = await u.production.add('tasks', { title: 'Other', assigned_to: u.production.emp, department: 'Production', due_date: T });
  assert.deepEqual((await u.employee.get('/records/tasks')).rows.map((r) => r.title), ['Mine']); assert.equal(await status(u.employee, 'GET', `/records/tasks/${id.other}`), 404); assert.equal(await status(u.employee, 'PUT', `/records/tasks/${id.other}`, { status: 'Completed' }), 404);
  await u.employee.put(`/records/tasks/${id.mine}`, { status: 'Completed', title: 'Hacked' }); const t = (await u.employee.get(`/records/tasks/${id.mine}`)).row; assert.equal(t.title, 'Mine'); assert.equal(t.status, 'Completed'); assert.equal(t.progress, 100);
  const lv = await u.employee.add('leave_requests', { type: 'Casual', from_date: addDays(T, 1), to_date: addDays(T, 2), reason: 'x', employee_id: u.hr.emp }); assert.equal((await u.employee.get(`/records/leave_requests/${lv}`)).row.employee_id, u.employee.emp, 'cannot request leave for someone else');
  assert.equal(await status(u.employee, 'POST', `/records/leave_requests/${lv}/approve`, {}), 403);
  await u.hr.act('leave_requests', lv, 'approve'); assert.equal((await db.query(`select 1 from attendance where employee_id=$1 and status='On Leave'`, [u.employee.emp])).length, 2);
});

test('input is validated and never trusted as SQL', async () => {
  for (const b of [{ name: '', state: '27' }, { name: 'x', state: '99' }, { name: 'x', state: '27', gstin: '27AAPFU0939F1ZW' }, { name: 'x', state: '24', gstin: '27AAPFU0939F1ZV' }, { name: 'x', state: '27', email: 'nope' }]) assert.ok((await status(u.sales, 'POST', '/records/customers', b)) >= 400);
  for (const p of [`preset=x'`, `sort=name;drop`, `q=${encodeURIComponent(`'; drop table customers; --`)}`, `f_state=${encodeURIComponent(`27' or 1=1`)}`, `from=2026-02-31`]) assert.ok([200, 400].includes(await status(u.sales, 'GET', `/records/customers?${p}`)), p);
  assert.equal(await status(u.director, 'GET', '/records/__proto__'), 404); assert.equal(await status(u.director, 'GET', '/records/customers/abc'), 404); assert.ok((await db.one('select count(*) n from customers')).n >= 1);
});

test('search finds records in every module a role can open', async () => {
  const meta = await u.director.get('/meta');
  for (const e of Object.keys(meta.entities)) assert.equal(await status(u.director, 'GET', `/records/${e}?q=zz`), 200, e);
  assert.ok((await u.sales.get('/search?q=hidden')).some((r) => r.label === 'Hidden Money Co')); assert.ok(!(await u.employee.get('/search?q=hidden')).length);
});

test('documents need a real file, a production order and permission', async () => {
  const pdf = Buffer.from('%PDF-1.4 test'), up = (c, e, n, b) => c.call('POST', `/files/${e}`, b, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(n) });
  assert.equal((await up(u.quality, 'documents', 'a.exe', pdf)).status, 400); assert.equal((await up(u.quality, 'documents', 'fake.pdf', Buffer.from('MZ..'))).status, 400); assert.equal((await up(u.hr, 'documents', 'a.pdf', pdf)).status, 403);
  const f = (await up(u.quality, 'documents', '../../evil é.pdf', pdf)).body; assert.ok(!/[\\/]/.test(f.name));
  id.wo = await u.production.add('production_orders', { order_id: id.order, customer_id: id.cust, description: 'V', quantity: 2, planned_start: T, expected_completion: T });
  const d = await u.production.add('documents', { type: 'MTC 3.1', title: 'MTC', production_order_id: id.wo, file_id: f.id }); const r = (await u.quality.get(`/records/documents/${d}`)).row; assert.equal(r.po_no, 'P1'); assert.equal(r.order_id, id.order); assert.equal(r.approval_status, 'Pending');
  await u.quality.act('documents', d, 'approve'); assert.equal((await u.operations.call('GET', `/files/${f.id}`)).body.toString(), '%PDF-1.4 test'); assert.equal(await status(u.accounts, 'GET', `/files/${f.id}`), 403);
});

test('the activity log is complete and permanent', async () => {
  await u.sales.put(`/records/customers/${id.cust}`, { city: 'Pune' });
  const x = await u.sales.add('customers', { name: 'Temp', state: '27' }); await u.sales.del(`/records/customers/${x}`);
  const log = (await u.director.get('/activity')).rows; const e = log.find((a) => a.action === 'edited' && a.entity === 'customers'); assert.deepEqual(e.changes.city, [null, 'Pune']); assert.equal(e.user_name, 'Test sales'); assert.ok(log.some((a) => a.action === 'deleted' && a.record_label === 'Temp'));
  await assert.rejects(db.query('delete from audit_logs'), /cannot be changed/); await assert.rejects(db.query(`update audit_logs set user_name='x'`), /cannot be changed/);
  assert.match((await u.sales.call('DELETE', `/records/customers/${id.cust}`)).body.error, /is used in/);
});

test('alerts appear, clear themselves and are emailed once', async () => {
  const { refreshAlerts } = await import('../server/notify.js');
  await u.director.put('/settings/alerts', { email_enabled: true }); await u.operations.post('/me/alerts', { types: ['deadline'] });
  await refreshAlerts(); let a = await u.operations.get('/alerts'); assert.ok(a.some((n) => n.type === 'deadline' && /due in 3 days/.test(n.title)));
  assert.equal(mails.length, 1); assert.match(mails[0], /due in 3 days/); await refreshAlerts(); assert.equal(mails.length, 1, 'no repeat email');
  assert.ok(!(await u.hr.get('/alerts')).some((n) => n.type === 'deadline'));
  await u.operations.put(`/records/customer_orders/${id.order}`, { stage: 'Cancelled' }); await refreshAlerts(); a = await u.operations.get('/alerts'); assert.ok(!a.some((n) => n.type === 'deadline'));
});

test('the second backup copy restores alone, stores documents once and reports failure', async () => {
  const { backup, restore, copyOffsite, offsiteStatus } = await import('../server/backup.js'), { config } = await import('../server/config.js'), fs = await import('node:fs'), { refreshAlerts } = await import('../server/notify.js');
  const b = await backup(), copy = path.join(config.backupCopyDir, b.name); assert.equal(b.copied, true); assert.ok(offsiteStatus().ok); assert.ok(!fs.existsSync(path.join(copy, 'uploads')));
  const docs = fs.readdirSync(config.uploadsDir); assert.ok(docs.length > 0); assert.deepEqual(fs.readdirSync(path.join(config.backupCopyDir, 'documents')).sort(), docs.sort());
  await db.query(`update customers set city='Damaged'`); fs.rmSync(config.uploadsDir, { recursive: true });
  await restore(copy); assert.equal((await db.query(`select 1 from customers where city='Damaged'`)).length, 0); assert.deepEqual(fs.readdirSync(config.uploadsDir).sort(), docs);
  await u.director.post('/login', { email: 'd@example.com', password: PW }); // a restore signs everyone out
  const good = config.backupCopyDir, blocked = path.join(dir, 'blocked'); fs.writeFileSync(blocked, ''); config.backupCopyDir = blocked;
  copyOffsite(); assert.equal(offsiteStatus().ok, false); await refreshAlerts(); assert.ok((await u.director.get('/alerts')).some((n) => n.type === 'backup'));
  config.backupCopyDir = good; copyOffsite(); assert.ok(offsiteStatus().ok); await refreshAlerts(); assert.ok(!(await u.director.get('/alerts')).some((n) => n.type === 'backup'));
  await new Promise((r) => setTimeout(r, 1100)); // backup names are one per second
});

test('backup transfer needs the token, sends whole backups and never replaces a server in use', async () => {
  const { config } = await import('../server/config.js'), { backup } = await import('../server/backup.js'), crypto = await import('node:crypto');
  const get = (m, url, t, body) => u.director.call(m, '/transfer' + url, body, t ? { Authorization: 'Bearer ' + t } : {}), token = 'k'.repeat(44);
  assert.equal((await get('GET', '/latest', token)).status, 404);
  config.transferToken = token;
  try {
    assert.equal((await get('GET', '/latest')).status, 401); assert.equal((await get('GET', '/latest', 'x'.repeat(44))).status, 401);
    const b = await backup(), last = (await get('GET', '/latest', token)).body; assert.equal(last.name, b.name); assert.ok(last.documents.length > 0);
    const data = (await get('GET', `/${last.name}/data`, token)).body; assert.equal(crypto.createHash('sha256').update(data).digest('hex'), last.sha256);
    assert.equal((await get('GET', `/${last.name}/documents/${last.documents[0].name}`, token)).body.length, last.documents[0].size);
    assert.equal((await get('GET', `/${last.name}/documents/..%2Fdata.json.gz`, token)).status, 404); assert.equal((await get('GET', '/..%2F..%2Fdb/data', token)).status, 404);
    assert.equal((await get('POST', '/import/data', token, data)).status, 409); assert.equal((await get('PUT', '/import/documents/a.pdf', token, data)).status, 409);
    assert.ok((await u.director.get('/settings')).backupPull.late); await get('POST', `/${last.name}/done`, token); assert.equal((await u.director.get('/settings')).backupPull.late, false);
  } finally { config.transferToken = ''; }
  await new Promise((r) => setTimeout(r, 1100));
});

test('backup restores everything exactly', async () => {
  const { backup, restore } = await import('../server/backup.js'), { config } = await import('../server/config.js');
  const snap = async () => JSON.stringify([await db.query('select * from customers order by id'), await db.query('select * from audit_logs order by id'), await db.query('select id,email,role from users order by id'), await db.query('select * from customer_orders_lines order by id')]);
  const before_ = await snap(), b = await backup(); assert.ok(config.backupsDir.startsWith(dir));
  await db.query(`update customers set name='Damaged'`); await db.query('delete from customer_orders_lines');
  await restore(path.join(config.backupsDir, b.name)); assert.equal(await snap(), before_);
  const n = await db.one(`insert into customers(name) values ('next') returning id`); assert.ok(n.id > id.cust); await assert.rejects(db.query('delete from audit_logs'), /cannot be changed/); await assert.rejects(db.query('update customers set id=id+1000 where id=$1', [id.cust]), /foreign key|violates/);
});
