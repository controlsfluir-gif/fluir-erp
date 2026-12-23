// Database access. Uses a PostgreSQL server when a connection URL is configured,
// otherwise an embedded PostgreSQL engine (PGlite) stored under ./data.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const parsers = {
  20: Number,        // int8 / count(*)
  1700: Number,      // numeric
  1082: (v) => v,    // date stays 'YYYY-MM-DD'
  1114: (v) => v,
  1184: (v) => new Date(v).toISOString(),
};

/** The embedded database allows one process at a time. Opening it twice would damage it. */
export function assertFree(file) {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8'));
    let alive = pid !== process.pid; try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; }
    if (alive) throw new AppError(`The ERP is already running (process ${pid}). Stop it first, or use the Back up now button in Settings.`);
    fs.rmSync(file);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function lockDir(file) {
  assertFree(file);
  fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
  const free = () => fs.rmSync(file, { force: true });
  process.on('exit', free);
  return free;
}

let impl;

export async function openDb() {
  if (impl) return impl;
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    for (const [oid, fn] of Object.entries(parsers)) pg.types.setTypeParser(Number(oid), fn);
    const pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 15,
      ssl: config.databaseSsl ? { rejectUnauthorized: true } : undefined,
    });
    pool.on('error', (e) => console.error('Database pool error:', e.message));
    impl = {
      kind: 'server',
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      exec: async (sql) => { await pool.query(sql); },
      tx: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const out = await fn({ query: async (s, p) => (await c.query(s, p)).rows });
          await c.query('COMMIT');
          return out;
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { c.release(); }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (config.dbDir !== 'memory://') fs.mkdirSync(path.dirname(config.dbDir), { recursive: true });
    const release = config.dbDir === 'memory://' ? () => {} : lockDir(config.dbDir + '.lock');
    const lite = await PGlite.create(config.dbDir, { parsers });
    impl = {
      kind: 'embedded',
      query: async (sql, params) => (await lite.query(sql, params)).rows,
      exec: async (sql) => { await lite.exec(sql); },
      tx: (fn) => lite.transaction((t) => fn({ query: async (s, p) => (await t.query(s, p)).rows })),
      close: async () => { await lite.close(); release(); },
    };
  }
  return impl;
}

export const db = {
  query: (sql, params) => impl.query(sql, params),
  one: async (sql, params) => (await impl.query(sql, params))[0],
  exec: (sql) => impl.exec(sql),
  tx: (fn) => impl.tx(fn),
  close: async () => { if (impl) { await impl.close(); impl = null; } },
  get kind() { return impl?.kind; },
};

/** Business dates are Indian Standard Time regardless of where the server runs. */
export const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const monthStart = (d = today()) => d.slice(0, 8) + '01';
export const addMonths = (d, n) => {
  const [y, m] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
};
export const monthEnd = (d) => addDays(addMonths(d, 1), -1);
/** Indian financial year runs April to March. */
export const fyStart = (d = today()) => {
  const [y, m] = d.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
};
export const fyLabel = (d = today()) => {
  const y = Number(fyStart(d).slice(0, 4));
  return `${String(y).slice(2)}-${String(y + 1).slice(2)}`;
};

export class AppError extends Error {
  constructor(message, status = 400, fields) { super(message); this.status = status; this.fields = fields; }
}
