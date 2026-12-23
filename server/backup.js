// Backup and restore of all records plus uploaded documents. Works with either database.
//   npm run backup                      write a backup now
//   npm run restore -- <folder>         replace everything with a backup (add --yes to confirm)
// Add --demo to work on the demonstration data instead of live data.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { db, openDb } from './db.js';
import { config } from './config.js';
import { migrate, allTables } from './schema.js';

const SKIP = ['sessions'];
const q = (s) => `"${s}"`;

export async function backup() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dir = path.join(config.backupsDir, stamp), tmp = dir + '.partial';
  fs.mkdirSync(path.join(tmp, 'uploads'), { recursive: true });
  // One transaction gives a consistent picture across every table.
  const data = await db.tx(async (c) => {
    await c.query('set transaction isolation level repeatable read');
    const out = {};
    for (const t of (await c.query(`select table_name n from information_schema.tables where table_schema=current_schema() and table_type='BASE TABLE' order by 1`)).map((r) => r.n)) if (!SKIP.includes(t)) out[t] = (await c.query(`select row_to_json(x)::text j from ${q(t)} x`)).map((r) => r.j);
    return out;
  });
  const body = `{"mode":"${config.mode}","created_at":"${new Date().toISOString()}","tables":{${Object.entries(data).map(([t, rows]) => `"${t}":[${rows.join(',')}]`).join(',')}}}`;
  const gz = zlib.gzipSync(body);
  fs.writeFileSync(path.join(tmp, 'data.json.gz'), gz);
  fs.writeFileSync(path.join(tmp, 'data.sha256'), crypto.createHash('sha256').update(gz).digest('hex'));
  if (fs.existsSync(config.uploadsDir)) for (const f of fs.readdirSync(config.uploadsDir)) (config.backupLink ? fs.linkSync : fs.copyFileSync)(path.join(config.uploadsDir, f), path.join(tmp, 'uploads', f));
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true });
  fs.renameSync(tmp, dir);
  const all = listBackups();
  for (const old of all.slice(config.backupKeep)) fs.rmSync(path.join(config.backupsDir, old.name), { recursive: true });
  copyOffsite();
  return { name: stamp, copied: config.backupCopyDir ? !offsite.error : undefined, records: Object.values(data).reduce((a, r) => a + r.length, 0), size: gz.length };
}
/** Second copy. Documents never change once stored, so each is copied once and shared by all backups there. */
const offsite = { error: null };
const putFile = (from, to) => {
  const size = fs.statSync(from).size;
  if (fs.existsSync(to) && fs.statSync(to).size === size) return;
  fs.copyFileSync(from, to + '.partial'); fs.renameSync(to + '.partial', to);
  if (fs.statSync(to).size !== size) throw new Error('a copied file is incomplete');
};
export function copyOffsite() {
  const root = config.backupCopyDir, last = root && listBackups()[0]?.name;
  if (!last) return;
  try {
    const from = path.join(config.backupsDir, last), to = path.join(root, last), docs = path.join(root, 'documents');
    if (fs.existsSync(path.join(to, 'data.sha256'))) { offsite.error = null; return; }
    fs.mkdirSync(docs, { recursive: true }); fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(path.join(from, 'uploads'))) putFile(path.join(from, 'uploads', f), path.join(docs, f));
    putFile(path.join(from, 'data.json.gz'), path.join(to, 'data.json.gz'));
    putFile(path.join(from, 'data.sha256'), path.join(to, 'data.sha256')); // written last: marks the copy as complete
    for (const old of offsiteNames().slice(config.backupKeep)) fs.rmSync(path.join(root, old), { recursive: true });
    offsite.error = null; console.log(`Backup ${last} copied to ${root}`);
  } catch (e) { offsite.error = e.message; console.error('BACKUP COPY FAILED:', e.message); }
}
const offsiteNames = () => { try { return fs.readdirSync(config.backupCopyDir).filter((d) => /^\d{8}-\d{6}$/.test(d) && fs.existsSync(path.join(config.backupCopyDir, d, 'data.sha256'))).sort().reverse(); } catch { return []; } };
export function offsiteStatus() {
  if (!config.backupCopyDir) return null;
  const names = offsiteNames(), last = listBackups()[0]?.name;
  return { dir: config.backupCopyDir, names, ok: !!last && names.includes(last), error: offsite.error };
}
export function listBackups() {
  if (!fs.existsSync(config.backupsDir)) return [];
  return fs.readdirSync(config.backupsDir).filter((d) => /^\d{8}-\d{6}$/.test(d) && fs.existsSync(path.join(config.backupsDir, d, 'data.json.gz'))).sort().reverse().map((name) => ({ name, at: fs.statSync(path.join(config.backupsDir, name, 'data.json.gz')).mtime.toISOString(), size: fs.statSync(path.join(config.backupsDir, name, 'data.json.gz')).size }));
}

export async function restore(dir) {
  const gz = fs.readFileSync(path.join(dir, 'data.json.gz'));
  if (crypto.createHash('sha256').update(gz).digest('hex') !== fs.readFileSync(path.join(dir, 'data.sha256'), 'utf8').trim()) throw new Error('This backup is damaged: its checksum does not match.');
  const b = JSON.parse(zlib.gunzipSync(gz));
  if (b.mode !== config.mode) throw new Error(`This is a ${b.mode} backup. It cannot be restored into ${config.mode} data.`);
  const tables = await allTables();
  await db.tx(async (c) => {
    // Foreign keys are dropped for the load and re-created by migrate(), which also re-checks every link.
    for (const k of await c.query(`select conname, conrelid::regclass::text t from pg_constraint where contype='f' and connamespace=current_schema()::regnamespace`)) if (/^fk_/.test(k.conname)) await c.query(`alter table ${k.t} drop constraint ${q(k.conname)}`);
    await c.query(`truncate ${tables.map(q).join(',')} cascade`);
    for (const t of [...tables].sort((x, y) => x.endsWith('_lines') - y.endsWith('_lines') || (x === 'notification_reads') - (y === 'notification_reads'))) {
      const rows = b.tables[t]; if (!rows?.length) continue;
      const have = (await c.query('select column_name n from information_schema.columns where table_schema=current_schema() and table_name=$1', [t])).map((r) => r.n);
      const cols = Object.keys(rows[0]).filter((k) => have.includes(k)).map(q).join(',');
      for (let i = 0; i < rows.length; i += 500) await c.query(`insert into ${q(t)} (${cols}) select ${cols} from json_populate_recordset(null::${q(t)}, $1::json)`, [JSON.stringify(rows.slice(i, i + 500))]);
      if (have.includes('id')) await c.query(`select setval(pg_get_serial_sequence('${t}','id'), greatest((select max(id) from ${q(t)}),1))`);
    }
  });
  await migrate();
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const own = path.join(dir, 'uploads'), up = fs.existsSync(own) ? own : path.join(dir, '..', 'documents');
  if (fs.existsSync(up)) for (const f of fs.readdirSync(up)) { const to = path.join(config.uploadsDir, f); fs.rmSync(to, { force: true }); fs.copyFileSync(path.join(up, f), to); }
  return { created_at: b.created_at, records: Object.values(b.tables).reduce((a, r) => a + r.length, 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    await openDb(); await migrate();
    if (args.includes('--restore')) {
      const name = args.find((a) => !a.startsWith('--'));
      if (!name) throw new Error('Give the backup folder, for example: npm run restore -- 20261223-143000 --yes');
      const dir = fs.existsSync(name) ? name : path.join(config.backupsDir, name);
      if (!args.includes('--yes')) throw new Error(`This replaces ALL ${config.mode} data with the backup in ${dir}. Run again with --yes to confirm.`);
      const safety = await backup();
      console.log(`Current data saved first as ${safety.name}.`);
      console.log('Restored', await restore(dir));
    } else console.log('Backup written to', path.join(config.backupsDir, (await backup()).name));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  await db.close();
}
