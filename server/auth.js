import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db, AppError } from './db.js';
import { config } from './config.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = `fluir_${config.mode}`;
const HOURS = 12;

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verify(pw, stored) {
  const [, salt, key] = stored.split('$');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(got, Buffer.from(key, 'base64'));
}
export function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw new AppError('Use a password of at least 10 characters.');
  if (pw.length > 200) throw new AppError('Password is too long.');
  if (!/[a-z]/i.test(pw) || !/\d/.test(pw)) throw new AppError('Use both letters and numbers in the password.');
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const dummy = hashPassword(crypto.randomBytes(12).toString('hex'));

const attempts = new Map(); // ip -> {n, until}
function throttle(ip) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || a.until < now) attempts.set(ip, { n: 1, until: now + 15 * 60e3 });
  else if (++a.n > 50) throw new AppError('Too many sign-in attempts. Try again in 15 minutes.', 429);
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
}

export async function login(req, res) {
  const { email, password } = req.body || {};
  throttle(req.ip);
  if (typeof email !== 'string' || typeof password !== 'string') throw new AppError('Enter your email and password.');
  const bad = new AppError('Email or password is incorrect.', 401);
  const u = await db.one('select * from users where lower(email)=lower($1) and active', [email.trim()]);
  if (!u) { await verify(password, await dummy); throw bad; }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new AppError('This account is locked after repeated failed sign-ins. Try again in 15 minutes.', 429);
  if (!(await verify(password, u.password_hash))) {
    await db.query(`update users set failed_logins=case when failed_logins>=7 then 0 else failed_logins+1 end, locked_until=case when failed_logins>=7 then now()+interval '15 minutes' end where id=$1`, [u.id]);
    await audit(db, { id: u.id, name: u.name, role: u.role, ip: req.ip }, 'sign-in failed', 'users', u.id, u.name);
    throw bad;
  }
  await db.query('update users set failed_logins=0, locked_until=null, last_login=now() where id=$1', [u.id]);
  await startSession(req, res, u);
}
export async function startSession(req, res, u) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('delete from sessions where expires_at<now()');
  await db.query(`insert into sessions(token_hash,user_id,expires_at,ip,agent) values ($1,$2,now()+interval '${HOURS} hours',$3,$4)`, [sha(token), u.id, req.ip, String(req.headers['user-agent'] || '').slice(0, 200)]);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: config.secureCookies, maxAge: HOURS * 3600e3, path: '/' });
  await audit(db, { id: u.id, name: u.name, role: u.role, ip: req.ip }, 'signed in', 'users', u.id, u.name);
}
const readCookie = (req) => (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);

export async function logout(req, res) {
  const t = readCookie(req);
  if (t) await db.query('delete from sessions where token_hash=$1', [sha(t)]);
  res.clearCookie(COOKIE, { path: '/' });
}

export async function loadUser(req, _res, next) {
  const t = readCookie(req);
  if (t) {
    const u = await db.one(`select u.id,u.name,u.email,u.role,u.employee_id,u.must_change,u.email_alerts,e.department,e.designation from sessions s join users u on u.id=s.user_id left join employees e on e.id=u.employee_id
      where s.token_hash=$1 and s.expires_at>now() and u.active`, [sha(t)]);
    if (u) req.user = { ...u, ip: req.ip };
  }
  next();
}
export function requireUser(req, _res, next) {
  if (!req.user) throw new AppError('Please sign in.', 401);
  if (req.user.must_change && req.path !== '/me/password') throw new AppError('Change your temporary password to continue.', 403);
  next();
}
/** Browsers cannot send this header cross-site without permission, which blocks forged requests. */
export function csrfGuard(req, _res, next) {
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'fluir-erp') throw new AppError('Request blocked.', 403);
  next();
}

export async function changePassword(user, current, next) {
  const u = await db.one('select * from users where id=$1', [user.id]);
  if (!(await verify(String(current || ''), u.password_hash))) throw new AppError('Current password is incorrect.');
  checkPassword(next);
  if (current === next) throw new AppError('Choose a different password.');
  await db.query('update users set password_hash=$1, must_change=false where id=$2', [await hashPassword(next), u.id]);
  await db.query('delete from sessions where user_id=$1', [u.id]);
  await audit(db, user, 'changed password', 'users', u.id, u.name);
}

export function audit(c, user, action, entity, id, label, changes, at) {
  const cols = 'user_id,user_name,role,action,entity,record_id,record_label,changes,ip';
  const vals = [user?.id ?? null, user?.name ?? 'System', user?.role ?? 'system', action, entity ?? null, id ?? null, label ?? null, changes ? JSON.stringify(changes) : null, user?.ip ?? null];
  return at ? c.query(`insert into audit_logs(${cols},at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [...vals, at]) : c.query(`insert into audit_logs(${cols}) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, vals);
}
