// Document storage. Files are kept outside the web root under random names and served only after a permission check.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, AppError } from './db.js';
import { config, root } from './config.js';
import { ENTITIES, can } from './entities.js';
import { audit } from './auth.js';
import { scopeSql, toId } from './crud.js';

const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', csv: 'text/csv', txt: 'text/plain', dwg: 'application/acad', dxf: 'application/dxf', step: 'application/step', stp: 'application/step', zip: 'application/zip' };
const MAGIC = { pdf: [0x25, 0x50, 0x44, 0x46], png: [0x89, 0x50, 0x4e, 0x47], jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff], xlsx: [0x50, 0x4b], docx: [0x50, 0x4b], zip: [0x50, 0x4b] };
export const MAX_FILE = 25 * 1024 * 1024;

export async function saveFile(user, entity, rawName, buf) {
  const branding = entity === 'settings';
  if (branding ? user.role !== 'director' : !(can(user, entity, 'c') || can(user, entity, 'u'))) throw new AppError('Your role cannot upload here.', 403);
  if (!Buffer.isBuffer(buf) || !buf.length) throw new AppError('The file is empty.');
  const name = path.basename(String(rawName || '').replace(/[\\/\x00-\x1f<>:"|?*]/g, '_')).slice(0, 160);
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!TYPES[ext] || (branding && !['png', 'jpg', 'jpeg'].includes(ext))) throw new AppError(branding ? 'Upload the logo as PNG or JPG.' : `This file type is not accepted. Use ${Object.keys(TYPES).join(', ')}.`);
  if (MAGIC[ext] && !MAGIC[ext].every((b, i) => buf[i] === b)) throw new AppError(`This does not look like a real .${ext} file.`);
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const stored = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(config.uploadsDir, stored), buf, { flag: 'wx' });
  const f = await db.one('insert into files(name,stored_name,mime,size,sha256,entity,uploaded_by) values ($1,$2,$3,$4,$5,$6,$7) returning id,name,size', [name, stored, TYPES[ext], buf.length, crypto.createHash('sha256').update(buf).digest('hex'), entity, user.id]);
  await audit(db, user, 'uploaded', entity, null, name, { size: buf.length });
  return f;
}

export async function openFile(user, id) {
  const f = await db.one('select * from files where id=$1', [toId(id)]);
  if (!f) throw new AppError('File not found.', 404);
  let ok = f.uploaded_by === user.id || user.role === 'director';
  const e = ENTITIES[f.entity];
  if (!ok && e && can(user, f.entity, 'r')) {
    for (const x of e.fields.filter((y) => y.type === 'file')) {
      const p = [f.id], s = scopeSql(user, e, p);
      if (await db.one(`select 1 from ${e.name} t where t.${x.name}=$1 ${s ? 'and ' + s : ''}`, p)) ok = true;
    }
  }
  if (!ok) throw new AppError('You do not have access to this file.', 403);
  const full = path.join(config.uploadsDir, f.stored_name);
  if (!fs.existsSync(full)) throw new AppError('The stored file is missing. Restore it from a backup.', 404);
  return { ...f, full };
}
export async function logoPath(id) {
  if (!id) return { full: path.join(root, 'server', 'assets', 'logo.png'), mime: 'image/png' };
  const f = await db.one(`select * from files where id=$1 and entity='settings'`, [id]);
  const full = f && path.join(config.uploadsDir, f.stored_name);
  return full && fs.existsSync(full) ? { full, mime: f.mime } : null;
}
