// Run on the company's own computer. Needs CLOUD_URL and CLOUD_TOKEN in .env.
//   npm run cloud:pull            download the server's newest backup into BACKUP_COPY_DIR/cloud
//   npm run cloud:push -- --yes   send this computer's live data to a new, empty server
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { config } from './config.js';

const base = (process.env.CLOUD_URL || '').replace(/\/+$/, ''), token = process.env.CLOUD_TOKEN || '';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function call(method, url, body, headers = {}) {
  const r = await fetch(`${base}/api/transfer${url}`, { method, body, redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'X-Requested-With': 'fluir-erp', ...headers }, signal: AbortSignal.timeout(300e3) });
  const json = (r.headers.get('content-type') || '').includes('json');
  if (!r.ok) throw new Error(json ? (await r.json()).error : `The server answered ${r.status}.`);
  return json ? r.json() : Buffer.from(await r.arrayBuffer());
}
const put = (file, data) => { fs.writeFileSync(file + '.partial', data); fs.renameSync(file + '.partial', file); };

async function pull() {
  const root = path.join(config.backupCopyDir || config.backupsDir, 'cloud'), docs = path.join(root, 'documents');
  const last = await call('GET', '/latest'), dir = path.join(root, last.name);
  if (!/^\d{8}-\d{6}$/.test(last.name)) throw new Error('The server sent an unexpected answer.');
  fs.mkdirSync(docs, { recursive: true }); fs.mkdirSync(dir, { recursive: true });
  let fresh = 0;
  for (const d of last.documents) {
    if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?$/.test(d.name)) throw new Error('The server sent an unexpected file name.');
    const f = path.join(docs, d.name); if (fs.existsSync(f) && fs.statSync(f).size === d.size) continue;
    const data = await call('GET', `/${last.name}/documents/${d.name}`); if (data.length !== d.size) throw new Error(`Document ${d.name} arrived incomplete.`);
    put(f, data); fresh++;
  }
  const data = await call('GET', `/${last.name}/data`); if (sha(data) !== last.sha256) throw new Error('The backup arrived damaged. Try again.');
  put(path.join(dir, 'data.json.gz'), data); put(path.join(dir, 'data.sha256'), last.sha256); // written last: marks the copy as complete
  for (const old of fs.readdirSync(root).filter((d) => /^\d{8}-\d{6}$/.test(d)).sort().reverse().slice(config.backupKeep)) fs.rmSync(path.join(root, old), { recursive: true });
  await call('POST', `/${last.name}/done`);
  console.log(`Backup ${last.name} saved to ${dir} (${fresh} new documents).`);
  const [, y, mo, d, h, mi, s] = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/.exec(last.name);
  if (Date.now() - Date.UTC(y, mo - 1, d, h, mi, s) > 36 * 3600e3) throw new Error('Warning: the newest backup on the server is more than a day old. Check that the server is running.');
}

async function push() {
  if (!process.argv.includes('--yes')) throw new Error(`This sends ALL live data on this computer to ${base}. Stop the ERP here first, then run again with --yes.`);
  const { openDb, db } = await import('./db.js'), { migrate } = await import('./schema.js'), { backup } = await import('./backup.js');
  await openDb();
  try {
    await migrate(); const { name } = await backup(), dir = path.join(config.backupsDir, name), files = fs.readdirSync(path.join(dir, 'uploads'));
    const data = fs.readFileSync(path.join(dir, 'data.json.gz')), mine = JSON.parse(zlib.gunzipSync(data)).tables;
    for (const [i, f] of files.entries()) { await call('PUT', `/import/documents/${f}`, fs.readFileSync(path.join(dir, 'uploads', f)), { 'Content-Type': 'application/octet-stream' }); if ((i + 1) % 50 === 0) console.log(`${i + 1} of ${files.length} documents sent`); }
    const { counts } = await call('POST', '/import/data', data, { 'Content-Type': 'application/octet-stream', 'X-Sha256': sha(data) });
    const wrong = Object.entries(mine).filter(([t, rows]) => counts[t] !== rows.length).map(([t, rows]) => `${t}: sent ${rows.length}, server has ${counts[t]}`);
    if (wrong.length) throw new Error(`The counts do not match. Do not use the server yet.\n${wrong.join('\n')}`);
    fs.writeFileSync(path.join(config.dataDir, 'MOVED.txt'), `The live data moved to ${base} on ${new Date().toISOString().slice(0, 10)}. Use that address. To use this computer's old copy again, delete ${path.join(config.dataDir, 'MOVED.txt')}`);
    console.log(`Moved ${Object.values(mine).reduce((a, r) => a + r.length, 0)} records and ${files.length} documents. Every table matches.\nFrom now on use ${base} only. The ERP on this computer will no longer start with live data, so there is only one set of books.`);
  } finally { await db.close(); }
}

try {
  if (!base || !token) throw new Error('Set CLOUD_URL and CLOUD_TOKEN in the .env file first.');
  if (!/^https:\/\//.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(base)) throw new Error('CLOUD_URL must start with https://');
  if (config.demo) throw new Error('Only live data can be moved.');
  await (process.argv.includes('--push') ? push() : pull());
} catch (e) { console.error(e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message); process.exitCode = 1; }
