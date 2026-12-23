// Generic record service: validates, authorises, saves and audits every record type.
import { db, today, fyLabel, AppError } from './db.js';
import { ENTITIES, can, fieldHidden } from './entities.js';
import { validGstin } from './gst.js';
import { audit } from './auth.js';
import { HOOKS, ACTIONS } from './hooks.js';
import { getSetting } from './settings.js';

export const entity = (name) => {
  const e = Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : null;
  if (!e) throw new AppError('Unknown record type.', 404);
  return e;
};
export function need(user, name, action) {
  const e = entity(name);
  if (!can(user, name, action)) throw new AppError(`Your role does not allow this for ${e.label.toLowerCase()}.`, 403);
  return e;
}

const LABEL = {
  items: `x.code||' · '||x.description`, purchase_invoices: `x.no||' · '||x.bill_no`, customer_orders: `x.no||' · '||x.po_no`,
  sales_invoices: `coalesce(x.no,'Draft '||x.id)`, sales_notes: `coalesce(x.no,'Draft '||x.id)`, purchase_notes: `coalesce(x.no,'Draft '||x.id)`,
  production_orders: `x.no`, calibrations: `x.instrument_id||' · '||x.name`, enquiries: `x.no||' · '||x.subject`,
};
export const labelSql = (name, alias = 'x') => (LABEL[name] || `x.${ENTITIES[name].title}::text`).replaceAll('x.', alias + '.');
const refLabel = (f, a) => (f.type === 'file' ? `(select x.name from files x where x.id=${a}.${f.name})` : `(select ${labelSql(f.ref)} from ${f.ref} x where x.id=${a}.${f.name})`);

function columns(user, e) {
  const cols = ['t.id', 't.version', 't.created_at', 't.updated_at'];
  for (const f of e.fields) {
    if (user && fieldHidden(user, e, f)) continue;
    cols.push(f.expr ? `${f.expr} as ${f.name}` : `t.${f.name}`);
    if (f.type === 'ref' || f.type === 'file') cols.push(`${refLabel(f, 't')} as ${f.name}_label`);
  }
  return cols.join(', ');
}

export function scopeSql(user, e, params) {
  if (e.scope?.roles.includes(user.role)) { params.push(user.employee_id ?? -1); return `t.${e.scope.field}=$${params.length}`; }
  return null;
}

function where(user, e, q) {
  const params = [], w = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  const s = scopeSql(user, e, params); if (s) w.push(s);
  if (q.preset) {
    if (!Object.hasOwn(e.presets || {}, q.preset)) throw new AppError('Unknown filter.');
    w.push(`(${e.presets[q.preset][1]})`);
  }
  if (e.date) {
    if (q.from) w.push(`t.${e.date}>=${p(isDate(q.from))}`);
    if (q.to) w.push(`t.${e.date}<=${p(isDate(q.to))}`);
  }
  for (const f of e.fields) {
    const v = q[`f_${f.name}`];
    if (v === undefined || v === '' || fieldHidden(user, e, f)) continue;
    const col = f.expr || `t.${f.name}`;
    if (f.type === 'bool') w.push(`coalesce(${col},false)=${p(v === 'true')}`);
    else if (f.type === 'ref') w.push(`${col}=${p(Number(v) || -1)}`);
    else if (['select', 'text', 'phone', 'email', 'gstin', 'auto'].includes(f.type)) {
      const many = String(v).split('|');
      w.push(`${col}::text = any(${p(many)}::text[])`);
    }
  }
  if (q.q) {
    const term = p('%' + String(q.q).slice(0, 100).replace(/[\\%_]/g, '\\$&') + '%');
    const cs = e.fields.filter((f) => !f.expr && !fieldHidden(user, e, f)).flatMap((f) =>
      ['text', 'textarea', 'auto', 'select', 'gstin', 'email', 'phone'].includes(f.type) ? [`t.${f.name}::text ilike ${term}`] : f.type === 'ref' ? [`${refLabel(f, 't')} ilike ${term}`] : []);
    w.push(`(${cs.join(' or ')})`);
  }
  return { sql: w.length ? `where ${w.join(' and ')}` : '', params };
}

export async function list(user, name, q = {}) {
  const e = need(user, name, 'r');
  const { sql, params } = where(user, e, q);
  const size = Math.min(Math.max(Number(q.size) || 25, 1), 5000), page = Math.max(Number(q.page) || 1, 1);
  const sf = e.fields.find((f) => f.name === q.sort && !fieldHidden(user, e, f));
  const dir = q.dir === 'asc' ? 'asc' : 'desc';
  let order = e.sort || (e.date ? `t.${e.date} desc nulls last, t.id desc` : e.master ? `t.${e.title}` : 't.id desc');
  if (sf) order = `${sf.type === 'ref' ? refLabel(sf, 't') : sf.expr || `t.${sf.name}`} ${dir} nulls last, t.id desc`;
  const sums = e.fields.filter((f) => f.sum && !fieldHidden(user, e, f));
  const [rows, agg] = await Promise.all([
    db.query(`select ${columns(user, e)} from ${name} t ${sql} order by ${order} limit ${size} offset ${(page - 1) * size}`, params),
    db.one(`select count(*) n ${sums.map((f) => `, coalesce(sum(${f.expr || `t.${f.name}`}),0) as ${f.name}`).join('')} from ${name} t ${sql}`, params),
  ]);
  const { n, ...totals } = agg;
  return { rows, total: n, page, size, totals };
}
export async function count(user, name, preset, extra = {}) {
  const e = entity(name), { sql, params } = where(user, e, { preset, ...extra });
  return (await db.one(`select count(*) n from ${name} t ${sql}`, params)).n;
}

export async function getLines(c, user, e, id) {
  if (!e.lines) return undefined;
  const fs = e.lines.fields.filter((f) => !user || !fieldHidden(user, e, f, true));
  const cols = ['t.id', 't.line_no', ...fs.flatMap((f) => [`t.${f.name}`, ...(f.type === 'ref' ? [`${refLabel(f, 't')} as ${f.name}_label`] : [])])];
  return c.query(`select ${cols.join(', ')} from ${e.name}_lines t where parent_id=$1 order by line_no`, [id]);
}
export async function get(user, name, id) {
  const e = need(user, name, 'r');
  const params = [toId(id)], w = ['t.id=$1'];
  const s = scopeSql(user, e, params); if (s) w.push(s);
  const row = await db.one(`select ${columns(user, e)} from ${name} t where ${w.join(' and ')}`, params);
  if (!row) throw new AppError('Record not found, or you do not have access to it.', 404);
  if (e.lines) row.lines = await getLines(db, user, e, row.id);
  return row;
}
export const toId = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new AppError('Record not found.', 404); return n; };
const isDate = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v || v < '1950' || v > '2100') throw new AppError('Enter a valid date.');
  return v;
};

function coerce(f, v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  switch (f.type) {
    case 'int': case 'num': case 'money': {
      const n = Number(v);
      if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new Error('must be a number');
      if (f.type === 'int' && !Number.isInteger(n)) throw new Error('must be a whole number');
      if (f.min !== undefined && n < f.min) throw new Error(f.min > 0 ? 'must be more than zero' : `cannot be less than ${f.min}`);
      if (f.max !== undefined && n > f.max) throw new Error(`cannot be more than ${f.max}`);
      return f.type === 'int' ? n : Number(n.toFixed(f.type === 'money' ? 2 : 3));
    }
    case 'date': try { return isDate(String(v)); } catch { throw new Error('is not a valid date'); }
    case 'bool': return v === true || v === 'true';
    case 'ref': case 'file': { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error('is not a valid choice'); return n; }
    case 'select': {
      const opts = f.options === 'accounts' ? null : f.options.map((o) => (typeof o === 'object' ? o.value : o));
      if (opts && !opts.some((o) => String(o) === String(v))) throw new Error('is not a valid choice');
      return f.numeric ? Number(v) : String(v);
    }
    case 'multi': {
      const a = Array.isArray(v) ? v : String(v).split('|');
      if (a.some((x) => !f.options.includes(x))) throw new Error('has an invalid choice');
      return a.join('|');
    }
    case 'gstin': { const g = String(v).trim().toUpperCase(); if (!validGstin(g)) throw new Error('is not a valid GSTIN (check digit does not match)'); return g; }
    case 'email': { const s = String(v).trim(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Error('is not a valid email address'); return s; }
    case 'phone': { const s = String(v).trim(); if (!/^[+\d][\d\s()/-]{5,24}$/.test(s)) throw new Error('is not a valid phone number'); return s; }
    default: { const s = String(v).trim(); if (s.length > (f.type === 'textarea' ? 10000 : 500)) throw new Error('is too long'); return s; }
  }
}

function clean(user, e, fields, input, { partial, inLines, allowed } = {}) {
  const out = {}, errors = {};
  for (const f of fields) {
    if (f.expr || f.calc || f.type === 'auto') continue;
    if (user && fieldHidden(user, e, f, inLines)) continue;
    if (allowed && !allowed.includes(f.name)) continue;
    let v = input[f.name];
    if (v === undefined && partial) continue;
    if (v === undefined && f.def !== undefined) v = f.def;
    if (v === undefined && f.today) v = today();
    try {
      out[f.name] = coerce(f, v);
      if (out[f.name] === null && ['money', 'num', 'int'].includes(f.type) && f.def === 0) out[f.name] = 0;
      if (f.req && out[f.name] === null) throw new Error('is required');
    } catch (x) { errors[f.name] = `${f.label} ${x.message}`; }
  }
  return { out, errors };
}

export async function nextNo(c, prefix, date) {
  const key = `${prefix}/${fyLabel(date)}`;
  const [r] = await c.query('insert into doc_sequences(key,last) values ($1,1) on conflict (key) do update set last=doc_sequences.last+1 returning last', [key]);
  return `${key}/${String(r.last).padStart(4, '0')}`;
}

export async function checkLock(e, ...dates) {
  if (!(e.posting || ['expenses', 'stock_movements', 'production_output', 'bank_accounts'].includes(e.name))) return;
  const until = (await getSetting('finance'))?.locked_until;
  if (until && dates.some((d) => d && d <= until)) throw new AppError(`The books are closed up to ${until}. Use a later date, or ask the director to reopen the period.`);
}

const display = (v) => (v === null || v === undefined ? null : v);
function diff(e, before, after) {
  const ch = {};
  for (const f of e.fields) {
    if (f.expr || f.hidden) continue;
    if (!(f.name in after)) continue;
    const a = display(before?.[f.name]), b = display(after[f.name]);
    if (String(a ?? '') !== String(b ?? '')) ch[f.name] = before ? [a, b] : b;
  }
  return ch;
}
const sig = (e, ls) => JSON.stringify(ls.map((l) => e.lines.fields.filter((f) => !f.calc).map((f) => String(l[f.name] ?? ''))));
const linesChanged = (e, a, b) => !!b && sig(e, a || []) !== sig(e, b);
export const recordLabel = (e, row) => String(row[e.title] ?? `#${row.id}`);

export async function save(user, name, id, input = {}, opt = {}) {
  const e = need(user, name, id ? 'u' : 'c');
  return friendly(e, () => (opt.c ? saveIn(opt.c, user, e, id, input) : db.tx((c) => saveIn(c, user, e, id, input))));
}

async function saveIn(c, user, e, id, input) {
  const name = e.name;
  let old = null, oldLines, allowed = null;
  if (id) {
    [old] = await c.query(`select * from ${name} where id=$1 for update`, [toId(id)]);
    if (!old) throw new AppError('Record not found.', 404);
    const scoped = e.scope?.roles.includes(user.role);
    if (scoped && old[e.scope.field] !== user.employee_id) throw new AppError('Record not found, or you do not have access to it.', 404);
    if (scoped && e.scopeWrite) allowed = e.scopeWrite;
    if (input.version !== undefined && Number(input.version) !== old.version) throw new AppError('Someone else changed this record while you were editing. Reload it and try again.', 409);
    if (e.posting && old.status !== 'Draft') {
      allowed = e.fields.filter((f) => f.late && f.type !== 'auto').map((f) => f.name);
      if (old.status === 'Cancelled' || !allowed.length) throw new AppError(`${old.status} records cannot be edited. Cancel it, or correct it with a new entry.`);
    }
    oldLines = e.lines ? await c.query(`select * from ${name}_lines where parent_id=$1 order by line_no`, [old.id]) : undefined;
  }
  const { out, errors } = clean(user, e, e.fields, input, { partial: !!id, allowed });

  let lines;
  const linesLocked = allowed !== null;
  if (e.lines && !linesLocked && (input.lines !== undefined || !id)) {
    lines = [];
    const src = (Array.isArray(input.lines) ? input.lines : []).slice(0, 500);
    src.forEach((l, i) => {
      const r = clean(user, e, e.lines.fields, l || {}, { inLines: true });
      for (const [k, m] of Object.entries(r.errors)) errors[`lines.${i}.${k}`] = `Row ${i + 1}: ${m}`;
      lines.push(r.out);
    });
    if (!lines.length && !e.lines.optional) errors.lines = `Add at least one row under ${e.lines.label}`;
  }
  if (Object.keys(errors).length) throw new AppError(Object.values(errors)[0] + '.', 422, errors);

  const row = { ...(old || {}), ...out };
  if (!id) for (const f of e.fields) if (f.calc && f.def !== undefined && row[f.name] === undefined) row[f.name] = f.def;
  const ctx = { c, user, e, row, lines, old, oldLines, input, set: out };
  await checkLock(e, old?.[e.date], row[e.date], row.paid_on !== old?.paid_on ? row.paid_on : null);
  await HOOKS[name]?.before?.(ctx);
  if (e.approval) {
    if (!id) row.approval_status = user.role === 'director' || (name === 'documents' && user.role === 'quality') ? 'Approved' : 'Pending';
    else if (old.approval_status !== 'Pending' && (linesChanged(e, oldLines, ctx.lines) || Object.keys(diff(e, old, out)).some((k) => !['status', 'remarks'].includes(k)))) {
      row.approval_status = user.role === 'director' ? 'Approved' : 'Pending'; row.approval_remarks = null;
    }
  }
  lines = ctx.lines;
  if (!id) {
    const a = e.fields.find((f) => f.type === 'auto');
    if (a && !a.late) row[a.name] = await nextNo(c, a.prefix, row[e.date] || today());
  }
  const cols = e.fields.filter((f) => !f.expr && row[f.name] !== undefined).map((f) => f.name);
  let rec;
  if (id) {
    const vals = cols.map((k) => row[k]);
    [rec] = await c.query(`update ${name} set ${cols.map((k, i) => `${k}=$${i + 1}`).join(', ')}, version=version+1, updated_at=now(), updated_by=$${cols.length + 1} where id=$${cols.length + 2} returning *`, [...vals, user.id, old.id]);
  } else {
    [rec] = await c.query(`insert into ${name} (${cols.join(',')}, created_by, updated_by) values (${cols.map((_, i) => `$${i + 1}`).join(',')}, $${cols.length + 1}, $${cols.length + 1}) returning *`, [...cols.map((k) => row[k]), user.id]);
  }
  if (lines) await writeLines(c, e, rec.id, lines);
  ctx.rec = rec;
  await HOOKS[name]?.after?.(ctx);
  const changes = diff(e, old, rec);
  if (linesChanged(e, oldLines, lines)) changes[e.lines.label] = `${lines.length} row${lines.length === 1 ? '' : 's'}${oldLines ? ' (changed)' : ''}`;
  if (!id || Object.keys(changes).length) await audit(c, user, id ? 'edited' : 'created', name, rec.id, recordLabel(e, rec), changes);
  return { id: rec.id, no: rec.no };
}

export async function writeLines(c, e, id, lines) {
  await c.query(`delete from ${e.name}_lines where parent_id=$1`, [id]);
  const cols = e.lines.fields.filter((f) => !f.expr).map((f) => f.name);
  for (const [i, l] of lines.entries()) {
    await c.query(`insert into ${e.name}_lines (parent_id,line_no,${cols.join(',')}) values ($1,$2,${cols.map((_, k) => `$${k + 3}`).join(',')})`, [id, i + 1, ...cols.map((k) => l[k] ?? null)]);
  }
}

export async function remove(user, name, id) {
  const e = need(user, name, 'd');
  return friendly(e, () => db.tx(async (c) => {
    const [old] = await c.query(`select * from ${name} where id=$1 for update`, [toId(id)]);
    if (!old) throw new AppError('Record not found.', 404);
    if (e.scope?.roles.includes(user.role) && old[e.scope.field] !== user.employee_id) throw new AppError('Record not found.', 404);
    if (e.posting && old.status !== 'Draft') throw new AppError('Posted records cannot be deleted. Cancel it instead, so the history is kept.');
    if (name === 'expenses' && old.approval_status === 'Approved') throw new AppError('Approved expenses cannot be deleted. The director can reject it to remove it from the books.');
    await checkLock(e, old[e.date]);
    await HOOKS[name]?.remove?.({ c, user, e, old });
    await c.query(`delete from ${name} where id=$1`, [old.id]);
    const kept = Object.fromEntries(e.fields.filter((f) => !f.expr && old[f.name] !== null).map((f) => [f.name, old[f.name]]));
    await audit(c, user, 'deleted', name, old.id, recordLabel(e, old), kept);
    return { ok: true };
  }), true);
}

export async function act(user, name, id, action, input = {}) {
  const e = need(user, name, 'r');
  return friendly(e, () => db.tx(async (c) => {
    const [old] = await c.query(`select * from ${name} where id=$1 for update`, [toId(id)]);
    if (!old) throw new AppError('Record not found.', 404);
    let label = action;
    if (action === 'approve' || action === 'reject') {
      if (!can(user, name, 'a') || !e.approval) throw new AppError('Your role does not allow approvals here.', 403);
      if (old.created_by === user.id && user.role !== 'director') throw new AppError('You cannot approve a record you created.', 403);
      if (action === 'reject' && !String(input.remarks || '').trim()) throw new AppError('Give a reason for rejecting.');
      await checkLock(e, old[e.date]);
      const st = action === 'approve' ? 'Approved' : 'Rejected';
      if (old.approval_status === st) throw new AppError(`Already ${st.toLowerCase()}.`);
      await HOOKS[name]?.approving?.({ c, user, e, old, status: st });
      await c.query(`update ${name} set approval_status=$1, approval_remarks=$2, version=version+1, updated_at=now(), updated_by=$3 where id=$4`, [st, String(input.remarks || '').slice(0, 500) || null, user.id, old.id]);
      label = st.toLowerCase();
    } else {
      const fn = Object.hasOwn(ACTIONS, name) && Object.hasOwn(ACTIONS[name], action) ? ACTIONS[name][action] : e.posting && Object.hasOwn(ACTIONS.posting, action) ? ACTIONS.posting[action] : null;
      if (!fn) throw new AppError('Unknown action.', 404);
      // Posting, cancelling and allocating belong to whoever may create the record; purchase staff may only draft vendor bills.
      if (!can(user, name, 'c') || (name === 'purchase_invoices' && !can(user, name, 'u'))) throw new AppError('Your role does not allow this action.', 403);
      await checkLock(e, old[e.date]);
      label = (await fn({ c, user, e, old, input })) || action;
    }
    const [now] = await c.query(`select * from ${name} where id=$1`, [old.id]);
    await audit(c, user, label, name, old.id, recordLabel(e, now), { ...diff(e, old, now), ...(input.remarks ? { remarks: String(input.remarks).slice(0, 500) } : {}) });
    return { ok: true, no: now.no };
  }));
}

async function friendly(e, fn, deleting) {
  try { return await fn(); } catch (x) {
    if (x instanceof AppError) throw x;
    if (x.code === '23503') {
      if (deleting) {
        const t = String(x.table || x.message.match(/on table "([^"]+)"\s*$/)?.[1] || '').replace(/_lines$/, '');
        throw new AppError(`This ${e.one.toLowerCase()} is used in ${ENTITIES[t]?.label.toLowerCase() || 'other records'}, so it cannot be deleted.`);
      }
      throw new AppError('A linked record no longer exists. Reload and choose again.');
    }
    if (x.code === '23505') {
      if (e.uniqueOn) throw new AppError(`An entry already exists for this ${e.uniqueOn.map((k) => e.fields.find((f) => f.name === k).label.toLowerCase()).join(' and ')}.`);
      if (/bill_no/.test(x.constraint || x.message)) throw new AppError('This vendor bill number is already recorded.');
      const f = e.fields.find((y) => new RegExp(`_${y.name}$|_${y.name}"`).test(x.constraint || x.message));
      throw new AppError(f ? `${f.label} is already in use.` : 'This entry already exists.');
    }
    throw x;
  }
}

/** Choices for a reference field. Allowed when the user can read the target or can write a record that points to it. */
export async function options(user, name, q) {
  const e = entity(name);
  const linked = Object.values(ENTITIES).some((x) => ['c', 'u', 'r'].some((a) => can(user, x.name, a)) && [...x.fields, ...(x.lines?.fields || [])].some((f) => f.ref === name));
  if (!can(user, name, 'r') && !linked) throw new AppError('Not allowed.', 403);
  const params = [], w = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  if (q.id) w.push(`t.id=${p(toId(q.id))}`);
  else {
    if (q.q) w.push(`(${labelSql(name, 't')}) ilike ${p('%' + String(q.q).slice(0, 80).replace(/[\\%_]/g, '\\$&') + '%')}`);
    if (e.fields.some((f) => f.name === 'active')) w.push('coalesce(t.active,true)');
    if (name === 'employees') w.push(`t.status<>'Left'`);
    if (q.preset && Object.hasOwn(e.presets || {}, q.preset)) w.push(`(${e.presets[q.preset][1]})`);
    if (q.status) w.push(`t.status=${p(q.status)}`);
    for (const k of ['customer_id', 'vendor_id']) if (q[k] && e.fields.some((f) => f.name === k)) w.push(`t.${k}=${p(toId(q[k]))}`);
  }
  const extra = name === 'items' ? `, t.description, t.hsn, t.gst_rate, t.uom${fieldHidden(user, e, e.fields.find((f) => f.name === 'purchase_rate')) ? '' : ', t.purchase_rate as rate'}` : ['sales_invoices', 'purchase_invoices'].includes(name) && can(user, name, 'r') ? `, ${e.fields.find((f) => f.name === 'outstanding').expr} as outstanding` : '';
  return db.query(`select t.id as value, ${labelSql(name, 't')} as label ${extra} from ${name} t ${w.length ? 'where ' + w.join(' and ') : ''} order by ${e.master ? labelSql(name, 't') : 't.id desc'} limit 30`, params);
}
