// Moves whole backups between this server and the company's own computer (see cloud.js).
// Off unless TRANSFER_TOKEN is set. The token can read everything, so treat it like the Director's password.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.js';
import { db, AppError } from './db.js';
import { audit } from './auth.js';
import { MAX_FILE } from './files.js';
import { clearSettingsCache, getSettings } from './settings.js';
import { backup, listBackups, restore } from './backup.js';

const sha = (v) => crypto.createHash('sha256').update(v).digest();
const DOC = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?$/, STAMP = /^\d{8}-\d{6}$/;
const incoming = path.join(config.dataDir, 'incoming');

/** When a backup was last downloaded in full. Null when transfers are off. */
export async function pullStatus() {
  if (!config.transferToken) return null;
  const r = await db.one(`select value from settings where key='last_pull'`), v = typeof r?.value === 'string' ? JSON.parse(r.value) : r?.value;
  return { at: v?.at || null, name: v?.name || null, late: !v || Date.now() - Date.parse(v.at) > 3 * 864e5 };
}

export function transferRoutes() {
  const r = express.Router(), raw = (limit) => express.raw({ type: () => true, limit });
  r.use((req, _res, next) => {
    if (!config.transferToken) throw new AppError('Not found.', 404);
    const given = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';
    if (!crypto.timingSafeEqual(sha(given), sha(config.transferToken))) throw new AppError('The transfer token is not correct.', 401);
    next();
  });

  // ---- download the newest backup
  const folder = (name) => { if (!STAMP.test(name) || !listBackups().some((b) => b.name === name)) throw new AppError('That backup does not exist.', 404); return path.join(config.backupsDir, name); };
  r.get('/latest', async (_req, res) => {
    const last = listBackups()[0] || await backup(), dir = folder(last.name), up = path.join(dir, 'uploads');
    res.json({ name: last.name, sha256: fs.readFileSync(path.join(dir, 'data.sha256'), 'utf8').trim(), documents: fs.readdirSync(up).map((name) => ({ name, size: fs.statSync(path.join(up, name)).size })) });
  });
  r.get('/:name/data', (req, res) => { res.type('application/octet-stream').send(fs.readFileSync(path.join(folder(req.params.name), 'data.json.gz'))); });
  r.get('/:name/documents/:doc', (req, res) => {
    const f = path.join(folder(req.params.name), 'uploads', DOC.test(req.params.doc) ? req.params.doc : '-');
    if (!fs.existsSync(f)) throw new AppError('That document does not exist.', 404);
    res.type('application/octet-stream').send(fs.readFileSync(f));
  });
  r.post('/:name/done', async (req, res) => {
    folder(req.params.name);
    await db.query(`insert into settings(key,value) values ('last_pull',$1::jsonb) on conflict (key) do update set value=excluded.value`, [JSON.stringify({ at: new Date().toISOString(), name: req.params.name })]);
    res.json({ ok: true });
  });

  // ---- receive a company's data, only while this server has no accounts at all
  const empty = async () => { if (await db.one('select 1 from users limit 1')) throw new AppError('This server already has accounts, so its data cannot be replaced.', 409); };
  r.put('/import/documents/:doc', raw(MAX_FILE + 1024), async (req, res) => {
    await empty(); if (!DOC.test(req.params.doc)) throw new AppError('The document name is not valid.');
    fs.mkdirSync(path.join(incoming, 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(incoming, 'uploads', req.params.doc), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    res.json({ ok: true });
  });
  r.post('/import/data', raw('200mb'), async (req, res) => {
    await empty();
    if (!Buffer.isBuffer(req.body) || sha(req.body).toString('hex') !== req.headers['x-sha256']) throw new AppError('The data arrived damaged. Try again.');
    const b = JSON.parse(zlib.gunzipSync(req.body)), up = path.join(incoming, 'uploads');
    if (!b.tables?.users?.length) throw new AppError('That data has no user accounts, so nobody could sign in.');
    const missing = (b.tables.files || []).filter((f) => !fs.existsSync(path.join(up, f.stored_name)));
    if (missing.length) throw new AppError(`${missing.length} documents have not arrived yet.`);
    fs.mkdirSync(up, { recursive: true });
    fs.writeFileSync(path.join(incoming, 'data.json.gz'), req.body); fs.writeFileSync(path.join(incoming, 'data.sha256'), req.headers['x-sha256']);
    await restore(incoming); clearSettingsCache(); await getSettings();
    fs.rmSync(incoming, { recursive: true, force: true });
    const counts = {}; for (const t of Object.keys(b.tables)) if (/^[a-z_]+$/.test(t)) counts[t] = (await db.one(`select count(*) n from "${t}"`)).n;
    await audit(db, null, 'restored', 'settings', null, 'Data moved to this server');
    await backup(); // so the newest backup is never the empty one from before the move
    res.json({ counts });
  });
  return r;
}
