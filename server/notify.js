// Alerts. Each rule is a query; alerts appear when a record matches and clear when it no longer does.
import nodemailer from 'nodemailer';
import { db } from './db.js';
import { config } from './config.js';
import { getSettings } from './settings.js';
import { ENTITIES } from './entities.js';
import { openInvoices, openBills } from './finance.js';
import { offsiteStatus } from './backup.js';
import { pullStatus } from './transfer.js';

export const ALERT_TYPES = {
  production_delay: 'Production delays', deadline: 'Delivery deadline approaching', shortage: 'Material shortage', receivable: 'Pending customer payments', payable: 'Vendor payment due',
  inspection: 'Inspection pending', documents: 'Documents missing', dispatch: 'Orders ready for dispatch', approval: 'Approval requests', low_stock: 'Low stock', calibration: 'Calibration due', task: 'Tasks overdue', backup: 'Backup problems',
};
const inr = (n) => 'Rs. ' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

async function collect() {
  const a = (await getSettings()).alerts, out = [];
  const add = (type, id, severity, title, detail, link, roles, employee_id = null) => out.push({ key: `${type}:${id}`, type, severity, title, detail, link, roles: roles.join(','), employee_id });
  for (const r of await db.query(`select p.id,p.no,p.description,app_today()-p.expected_completion late,v.stage from production_orders p left join v_current_stage v on v.production_order_id=p.id where p.status not in ('Completed','Cancelled') and p.expected_completion<app_today()`))
    add('production_delay', r.id, 'high', `${r.no} is ${days(r.late)} late`, `${r.description}. Pending at ${r.stage || 'planning'}.`, `/m/production_orders/${r.id}`, ['production', 'operations']);
  for (const r of await db.query(`select o.id,o.no,cu.name,o.deadline-app_today() left_,o.stage from customer_orders o join customers cu on cu.id=o.customer_id where o.stage not in ('Dispatched','Delivered','Cancelled') and o.deadline<=app_today()+$1::int`, [a.deadline_days]))
    add('deadline', `${r.id}:${r.left_ < 0 ? 'late' : 'soon'}`, r.left_ < 0 ? 'high' : 'medium', r.left_ < 0 ? `${r.no} delivery is ${days(-r.left_)} overdue` : r.left_ === 0 ? `${r.no} is due for delivery today` : `${r.no} is due in ${days(r.left_)}`, `${r.name}. Stage: ${r.stage}.`, `/m/customer_orders/${r.id}`, ['operations', 'sales']);
  for (const r of await db.query(`select p.id,p.no,count(*) n,string_agg(i.code,', ') items from v_shortage v join production_orders p on p.id=v.production_order_id join items i on i.id=v.item_id group by p.id,p.no`))
    add('shortage', r.id, 'high', `${r.no} is short of ${r.n} material${r.n > 1 ? 's' : ''}`, r.items, `/m/production_orders/${r.id}`, ['purchase', 'production']);
  for (const r of await db.query(`select d.id,d.no,cu.name,d.open,app_today()-d.due_date late from ${openInvoices} d join customers cu on cu.id=d.customer_id where d.open>0.005 and d.due_date<app_today()`))
    add('receivable', r.id, r.late > 30 ? 'high' : 'medium', `${r.name} owes ${inr(r.open)} on ${r.no}`, `${days(r.late)} past due`, `/m/sales_invoices/${r.id}`, ['accounts', 'sales']);
  for (const r of await db.query(`select d.id,d.no,v.name,d.open,d.due_date-app_today() left_ from ${openBills} d join vendors v on v.id=d.vendor_id where d.open>0.005 and d.due_date<=app_today()+$1::int`, [a.payment_days]))
    add('payable', r.id, r.left_ < 0 ? 'high' : 'medium', `${inr(r.open)} payable to ${r.name}`, r.left_ < 0 ? `${r.no} is ${days(-r.left_)} overdue` : `${r.no} is due ${r.left_ === 0 ? 'today' : `in ${days(r.left_)}`}`, `/m/purchase_invoices/${r.id}`, ['accounts']);
  for (const r of await db.query(`select id,no,type from inspections where result='Pending' and date<=app_today()`)) add('inspection', `i${r.id}`, 'medium', `${r.type} ${r.no} is pending`, '', `/m/inspections/${r.id}`, ['quality', 'production']);
  for (const r of await db.query(`select id,no from material_receipts where status='Draft' and inspection_status='Pending'`)) add('inspection', `m${r.id}`, 'medium', `Material receipt ${r.no} needs inspection`, '', `/m/material_receipts/${r.id}`, ['quality', 'purchase']);
  for (const r of await db.query(`select c.id,c.call_no,c.agency,c.inspection_date,c.status from tpi_calls c where c.status in ('Scheduled','In Progress','Re-inspection Required') and coalesce(case when c.status='Re-inspection Required' then c.reinspection_date end,c.inspection_date)<=app_today()+$1::int`, [a.inspection_days])) add('inspection', `t${r.id}`, 'medium', `${r.agency} inspection ${r.call_no}: ${r.status.toLowerCase()}`, `Inspection date ${r.inspection_date}`, `/m/tpi_calls/${r.id}`, ['quality', 'operations']);
  for (const r of await db.query(`select p.id,p.no,string_agg(d.type,', ') t from v_missing_docs d join production_orders p on p.id=d.production_order_id group by p.id,p.no`)) add('documents', r.id, 'medium', `${r.no} has documents missing`, r.t, `/m/production_orders/${r.id}`, ['quality', 'operations']);
  for (const r of await db.query(`select o.id,o.no,cu.name from customer_orders o join customers cu on cu.id=o.customer_id where o.stage='Ready for Dispatch'`)) add('dispatch', r.id, 'info', `${r.no} is ready for dispatch`, r.name, `/m/customer_orders/${r.id}`, ['operations', 'accounts']);
  for (const e of Object.values(ENTITIES).filter((x) => x.approval)) {
    const who = e.fields.find((f) => f.type === 'auto') ? 't.no' : e.name === 'documents' ? 't.title' : `(select name from employees where id=t.employee_id)`;
    for (const r of await db.query(`select t.id, ${who} as label from ${e.name} t where t.approval_status='Pending' ${e.fields.some((f) => f.name === 'status') ? `and t.status<>'Cancelled'` : ''}`)) add('approval', `${e.name}:${r.id}`, 'medium', `${e.one} ${r.label} needs approval`, '', `/m/${e.name}/${r.id}`, e.approval);
  }
  for (const r of await db.query(`select i.id,i.code,i.description,i.uom,coalesce(s.on_hand,0) q,i.reorder_level,i.min_stock from items i left join v_stock s on s.item_id=i.id where i.active and i.reorder_level>0 and coalesce(s.on_hand,0)<=i.reorder_level`)) add('low_stock', r.id, r.q < r.min_stock ? 'high' : 'medium', `${r.code} is low: ${r.q} ${r.uom} left`, `${r.description}. Reorder level ${r.reorder_level}.`, `/m/items/${r.id}`, ['purchase']);
  for (const r of await db.query(`select id,instrument_id,name,due_on from calibrations where due_on<=app_today()+$1::int`, [a.calibration_days])) add('calibration', r.id, 'medium', `${r.instrument_id} calibration due ${r.due_on}`, r.name, `/m/calibrations/${r.id}`, ['quality']);
  for (const r of await db.query(`select id,title,assigned_to,app_today()-due_date late from tasks where status<>'Completed' and due_date<app_today()`)) add('task', r.id, 'medium', `Task overdue by ${days(r.late)}: ${r.title}`, '', `/m/tasks/${r.id}`, [], r.assigned_to);
  const pulled = await pullStatus(); if (pulled?.late) add('backup', 'pull', 'high', pulled.at ? 'No backup has been downloaded for 3 days' : 'No backup has been downloaded yet', 'On the office computer, run "Get cloud backup.cmd".', '/settings', ['director']);
  const copy = offsiteStatus(); if (copy && !copy.ok) add('backup', 'copy', 'high', 'The latest backup has no second copy', `Could not copy it to ${copy.dir}. The ERP tries again every hour.`, '/settings', ['director']);
  return out;
}

let running = null;
export function refreshAlerts() { return (running ??= run().finally(() => { running = null; })); }
async function run() {
  const list = await collect();
  for (const n of list) {
    await db.query(`insert into notifications(key,type,severity,title,detail,link,roles,employee_id) values ($1,$2,$3,$4,$5,$6,$7,$8)
      on conflict (key) do update set severity=excluded.severity,title=excluded.title,detail=excluded.detail,roles=excluded.roles,employee_id=excluded.employee_id,
        created_at=case when notifications.resolved_at is not null then now() else notifications.created_at end, emailed_at=case when notifications.resolved_at is not null then null else notifications.emailed_at end, resolved_at=null`,
      [n.key, n.type, n.severity, n.title, n.detail, n.link, n.roles, n.employee_id]);
  }
  await db.query(`delete from notification_reads r using notifications n where n.id=r.notification_id and n.resolved_at is not null`);
  await db.query(`update notifications set resolved_at=now() where resolved_at is null and not (key = any($1::text[]))`, [list.map((n) => n.key)]);
  await sendEmails().catch((e) => console.error('Email alerts failed:', e.message));
}

const mine = (user, i) => (user.role === 'director' ? `(n.roles<>'' or n.employee_id=$${i + 1} or true) and $${i}::text is not null` : `($${i}::text = any(string_to_array(n.roles,',')) or n.employee_id=$${i + 1})`);
export async function alertsFor(user) {
  return db.query(`select n.id,n.type,n.severity,n.title,n.detail,n.link,n.created_at,(r.user_id is not null) as read from notifications n left join notification_reads r on r.notification_id=n.id and r.user_id=$3
    where n.resolved_at is null and ${mine(user, 1)} order by (r.user_id is not null), case n.severity when 'high' then 0 when 'medium' then 1 else 2 end, n.created_at desc limit 300`, [user.role, user.employee_id ?? -1, user.id]);
}
export async function markRead(user, ids) {
  for (const n of await alertsFor(user)) if (!n.read && (!ids || ids.includes(n.id))) await db.query('insert into notification_reads values ($1,$2) on conflict do nothing', [n.id, user.id]);
}

export const emailReady = () => !!config.smtp;
async function sendEmails() {
  const s = await getSettings();
  if (!config.smtp || !s.alerts.email_enabled) return;
  const pending = await db.query('select * from notifications where resolved_at is null and emailed_at is null order by severity');
  if (!pending.length) return;
  const users = await db.query(`select id,name,email,role,employee_id,email_alerts from users where active and email_alerts<>''`);
  const mail = nodemailer.createTransport(config.smtp);
  for (const u of users) {
    const types = u.email_alerts.split(',');
    const list = pending.filter((n) => types.includes(n.type) && (u.role === 'director' || n.roles.split(',').includes(u.role) || (n.employee_id && n.employee_id === u.employee_id)));
    if (!list.length) continue;
    const text = list.map((n) => `- ${n.title}${n.detail ? ` (${n.detail})` : ''}${config.appUrl ? `\n  ${config.appUrl}${n.link}` : ''}`).join('\n');
    await mail.sendMail({ from: config.smtp.from, to: u.email, subject: `${config.demo ? '[DEMO] ' : ''}${list.length} new ERP alert${list.length > 1 ? 's' : ''}`, text: `Hello ${u.name},\n\n${text}\n\nChange which alerts you receive under My profile in the ERP.` });
  }
  await db.query('update notifications set emailed_at=now() where id = any($1::int[])', [pending.map((n) => n.id)]);
}
