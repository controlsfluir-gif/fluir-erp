// Creates and upgrades the database from the module registry. Changes are additive:
// new modules and fields are created on start, existing columns are never dropped.
import { db } from './db.js';
import { ENTITIES, ACCOUNTS } from './entities.js';

const TYPES = {
  text: 'text', textarea: 'text', select: 'text', email: 'text', phone: 'text', gstin: 'text', auto: 'text', multi: 'text',
  int: 'integer', num: 'numeric(16,3)', money: 'numeric(16,2)', date: 'date', bool: 'boolean', ref: 'integer', file: 'integer',
};
const colType = (f) => (f.numeric ? 'numeric(6,2)' : TYPES[f.type]);

const SYSTEM = `
create or replace function app_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create table if not exists users (
  id serial primary key, name text not null, email text not null, password_hash text not null, role text not null,
  employee_id integer, active boolean not null default true, must_change boolean not null default false,
  failed_logins integer not null default 0, locked_until timestamptz, last_login timestamptz,
  email_alerts text not null default '', created_at timestamptz not null default now());
create unique index if not exists users_email_uq on users (lower(email));
create table if not exists sessions (
  token_hash text primary key, user_id integer not null references users(id) on delete cascade,
  created_at timestamptz not null default now(), expires_at timestamptz not null, ip text, agent text);
create table if not exists audit_logs (
  id bigserial primary key, at timestamptz not null default now(), user_id integer, user_name text, role text,
  action text not null, entity text, record_id integer, record_label text, changes jsonb, ip text);
create index if not exists audit_entity_ix on audit_logs (entity, record_id);
create index if not exists audit_at_ix on audit_logs (at desc);
create or replace function audit_is_permanent() returns trigger language plpgsql as $$ begin raise exception 'Activity log entries cannot be changed or deleted'; end $$;
drop trigger if exists audit_permanent on audit_logs;
create trigger audit_permanent before update or delete on audit_logs for each row execute function audit_is_permanent();
create table if not exists files (
  id serial primary key, name text not null, stored_name text not null, mime text, size integer not null, sha256 text,
  entity text not null, uploaded_by integer, created_at timestamptz not null default now());
create table if not exists notifications (
  id serial primary key, key text not null unique, type text not null, severity text not null, title text not null, detail text,
  link text, roles text not null, employee_id integer, created_at timestamptz not null default now(), resolved_at timestamptz, emailed_at timestamptz);
create table if not exists notification_reads (notification_id integer references notifications(id) on delete cascade, user_id integer references users(id) on delete cascade, primary key (notification_id, user_id));
create table if not exists settings (key text primary key, value jsonb not null);
create table if not exists doc_sequences (key text primary key, last integer not null);
create table if not exists accounts (code text primary key, name text not null, type text not null, grp text not null);
`;

const VIEWS = `
create view v_stock as select item_id, sum(qty_signed) on_hand, sum(value) value from stock_movements group by item_id;

create view v_requirements as
  select r.id requirement_id, r.production_order_id, r.item_id, p.expected_completion,
    greatest(r.qty_required - coalesce((select -sum(m.qty_signed) from stock_movements m where m.production_order_id=r.production_order_id and m.item_id=r.item_id and m.type in ('Issue to Production','Return from Production')),0),0) pending
  from production_materials r join production_orders p on p.id=r.production_order_id where p.status not in ('Completed','Cancelled');
create view v_reserved as select item_id, sum(pending) reserved from v_requirements group by item_id;
-- Stock is promised to the earliest completion date first; whatever is left uncovered is short.
create view v_shortage as select * from (
  select q.*, least(q.pending, greatest(q.running - coalesce(s.on_hand,0), 0)) shortage from (
    select v.*, sum(pending) over (partition by item_id order by expected_completion, requirement_id) running from v_requirements v) q
  left join v_stock s on s.item_id=q.item_id) z where shortage > 0;

create view v_current_stage as
  select distinct on (s.production_order_id) s.* from production_stages s join production_orders p on p.id=s.production_order_id
  where p.status not in ('Completed','Cancelled') and s.status not in ('Completed','Not Applicable') order by s.production_order_id, s.seq;

create view v_missing_docs as
  select p.id production_order_id, p.order_id, d.type from production_orders p cross join lateral unnest(string_to_array(p.required_docs,'|')) d(type)
  where d.type<>'' and p.status<>'Cancelled'
    and exists (select 1 from production_stages s where s.production_order_id=p.id and s.seq=8 and s.status='Completed')
    and not exists (select 1 from documents x where x.production_order_id=p.id and x.type=d.type and x.approval_status<>'Rejected');

-- The general ledger is derived from posted documents, so it can never disagree with them.
-- amt is signed: positive is a debit, negative is a credit. Every document nets to zero.
create view gl_entries as
select z.date, z.account, greatest(z.amt,0)::numeric(16,2) debit, greatest(-z.amt,0)::numeric(16,2) credit, z.doc_type, z.doc_id, z.doc_no, z.customer_id, z.vendor_id, z.bank_account_id, z.order_id, z.narration from (
  select i.date, v.account, v.amt, 'sales_invoices' doc_type, i.id doc_id, i.no doc_no, i.customer_id, null::int vendor_id, null::int bank_account_id, i.order_id, 'Sales invoice' narration
  from sales_invoices i cross join lateral (values ('1100',i.total),('4000',-i.taxable),('2100',-i.cgst),('2101',-i.sgst),('2102',-i.igst),('6070',-i.round_off)) v(account,amt) where i.status='Posted'
  union all
  select n.date, v.account, v.amt * case n.type when 'Credit Note' then -1 else 1 end, 'sales_notes', n.id, n.no, n.customer_id, null, null, si.order_id, n.type||': '||coalesce(n.reason,'')
  from sales_notes n join sales_invoices si on si.id=n.invoice_id cross join lateral (values ('1100',n.total),(case n.type when 'Credit Note' then '4010' else '4000' end,-n.taxable),('2100',-n.cgst),('2101',-n.sgst),('2102',-n.igst),('6070',-n.round_off)) v(account,amt) where n.status='Posted'
  union all
  select r.date, v.account, v.amt, 'receipts', r.id, r.no, r.customer_id, null, case v.account when '1000' then r.bank_account_id end, r.order_id, 'Receipt '||coalesce(r.mode,'')||' '||coalesce(r.reference,'')
  from receipts r cross join lateral (values ('1000',r.amount),('1400',coalesce(r.tds_amount,0)),('1100',-r.amount-coalesce(r.tds_amount,0))) v(account,amt) where r.status='Posted'
  union all
  select b.date, v.account, v.amt, 'purchase_invoices', b.id, b.no, null, b.vendor_id, null, b.order_id, 'Bill '||b.bill_no
  from purchase_invoices b cross join lateral (select bill_account(b.cost_head, b.purchase_order_id) a) h cross join lateral (values
    ('2000',-b.total),(h.a,b.taxable),(case when b.itc_eligible then '1300' else '6080' end,b.cgst),(case when b.itc_eligible then '1301' else '6080' end,b.sgst),(case when b.itc_eligible then '1302' else '6080' end,b.igst),('6070',b.round_off)) v(account,amt) where b.status='Posted'
  union all
  select n.date, v.account, v.amt * case n.type when 'Debit Note' then -1 else 1 end, 'purchase_notes', n.id, n.no, null, n.vendor_id, null, b.order_id, n.type||': '||coalesce(n.reason,'')
  from purchase_notes n join purchase_invoices b on b.id=n.bill_id cross join lateral (select bill_account(b.cost_head, b.purchase_order_id) a) h cross join lateral (values
    ('2000',-n.total),(h.a,n.taxable),(case when b.itc_eligible then '1300' else '6080' end,n.cgst),(case when b.itc_eligible then '1301' else '6080' end,n.sgst),(case when b.itc_eligible then '1302' else '6080' end,n.igst),('6070',n.round_off)) v(account,amt) where n.status='Posted'
  union all
  select p.date, v.account, v.amt, 'vendor_payments', p.id, p.no, null, p.vendor_id, case v.account when '1000' then p.bank_account_id end, null, 'Payment '||coalesce(p.mode,'')||' '||coalesce(p.reference,'')
  from vendor_payments p cross join lateral (values ('2000',p.amount+coalesce(p.tds_amount,0)),('1000',-p.amount),('2200',-coalesce(p.tds_amount,0))) v(account,amt) where p.status='Posted'
  union all
  select e.date, v.account, v.amt, 'expenses', e.id, e.no, null, null, case v.account when '1000' then e.bank_account_id end, e.order_id, e.category||': '||e.description
  from expenses e cross join lateral (values (expense_account(e.category), e.amount + case when e.itc_eligible then 0 else e.cgst+e.sgst+e.igst end),
    ('1300',case when e.itc_eligible then e.cgst else 0 end),('1301',case when e.itc_eligible then e.sgst else 0 end),('1302',case when e.itc_eligible then e.igst else 0 end),('1000',-e.total)) v(account,amt) where e.approval_status='Approved'
  union all
  select (s.month + interval '1 month - 1 day')::date, v.account, v.amt, 'salaries', s.id, s.no, null, null, null, null, 'Salary'
  from salaries s cross join lateral (values ('6000',s.gross),('2300',-s.net),('2310',-(s.pf+s.esi+s.professional_tax)),('2200',-s.tds),('1600',-s.other_deductions)) v(account,amt) where s.status='Posted'
  union all
  select s.paid_on, v.account, v.amt, 'salaries', s.id, s.no, null, null, case v.account when '1000' then s.bank_account_id end, null, 'Salary paid'
  from salaries s cross join lateral (values ('2300',s.net),('1000',-s.net)) v(account,amt) where s.status='Posted' and s.paid_on is not null
  union all
  select j.date, l.account, coalesce(l.debit,0)-coalesce(l.credit,0), 'journals', j.id, j.no, l.customer_id, l.vendor_id, l.bank_account_id, null, j.narration
  from journals j join journals_lines l on l.parent_id=j.id where j.status='Posted'
  union all
  select b.opening_date, v.account, v.amt, 'bank_accounts', b.id, 'Opening', null, null, case v.account when '1000' then b.id end, null, 'Opening balance '||b.name
  from bank_accounts b cross join lateral (values ('1000',b.opening_balance),('3050',-b.opening_balance)) v(account,amt)
  union all
  select m.date, v.account, v.amt, 'stock_movements', m.id, 'STK-'||m.id, null, null, null, m.order_id, m.type
  from stock_movements m cross join lateral (values ('1200',m.value),(case m.type when 'Opening' then '3050' when 'Purchase Receipt' then '2050' when 'Sales Dispatch' then '5000' when 'Consumption' then '5070' when 'Adjustment In' then '5060' when 'Adjustment Out' then '5060' else '1210' end,-m.value)) v(account,amt)
) z where z.amt<>0;
`;

const FUNCS = `
create or replace function bill_account(head text, po integer) returns text language sql immutable as $$
  select case head when 'Capital Goods' then '1500' when 'Job Work' then '5040' when 'Freight' then '6040' when 'Inspection Charges' then '5050' when 'Manufacturing Expenses' then '5030' when 'Office Expenses' then '6050' else case when po is null then '5010' else '2050' end end $$;
create or replace function expense_account(cat text) returns text language sql immutable as $$
  select case cat when 'Salaries' then '6000' when 'Rent' then '6010' when 'Electricity' then '6020' when 'Transportation' then '6030' when 'Freight' then '6040' when 'Raw Materials' then '5010' when 'Manufacturing Expenses' then '5030' when 'Office Expenses' then '6050' when 'Inspection Charges' then '5050' else '6060' end $$;
`;

const columnsOf = (fields) => fields.filter((f) => !f.expr);

async function ensureTable(table, fields, base) {
  await db.exec(`create table if not exists ${table} (${base})`);
  const have = new Set((await db.query('select column_name from information_schema.columns where table_schema=current_schema() and table_name=$1', [table])).map((r) => r.column_name));
  const add = columnsOf(fields).filter((f) => !have.has(f.name)).map((f) => `add column ${f.name} ${colType(f)}`);
  if (add.length) await db.exec(`alter table ${table} ${add.join(', ')}`);
}

export async function migrate() {
  await db.exec(SYSTEM);
  const views = ['gl_entries', 'v_missing_docs', 'v_current_stage', 'v_shortage', 'v_reserved', 'v_requirements', 'v_stock'];
  await db.exec(views.map((v) => `drop view if exists ${v};`).join('\n'));
  for (const e of Object.values(ENTITIES)) {
    await ensureTable(e.name, e.fields, `id serial primary key, version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), created_by integer, updated_by integer`);
    if (e.lines) await ensureTable(`${e.name}_lines`, e.lines.fields, `id serial primary key, parent_id integer not null references ${e.name}(id) on delete cascade, line_no integer not null`);
  }
  const constraints = new Set((await db.query(`select conname from pg_constraint`)).map((r) => r.conname));
  const sql = [];
  const fk = (table, f) => {
    const target = f.type === 'file' ? 'files' : f.ref;
    const name = `fk_${table}_${f.name}`.slice(0, 63);
    if (!constraints.has(name)) sql.push(`alter table ${table} add constraint ${name} foreign key (${f.name}) references ${target}(id);`);
    sql.push(`create index if not exists ${`ix_${table}_${f.name}`.slice(0, 63)} on ${table} (${f.name});`);
  };
  for (const e of Object.values(ENTITIES)) {
    for (const f of columnsOf(e.fields)) {
      if (f.type === 'ref' || f.type === 'file') fk(e.name, f);
      if (f.unique || f.type === 'auto') sql.push(`create unique index if not exists uq_${e.name}_${f.name} on ${e.name} (lower(${f.name}));`);
    }
    if (e.date) sql.push(`create index if not exists ix_${e.name}_dt on ${e.name} (${e.date});`);
    if (e.uniqueOn) sql.push(`create unique index if not exists uq_${e.name}_key on ${e.name} (${e.uniqueOn.join(',')});`);
    if (e.lines) {
      sql.push(`create index if not exists ix_${e.name}_lines_p on ${e.name}_lines (parent_id);`);
      for (const f of e.lines.fields) if (f.type === 'ref') fk(`${e.name}_lines`, f);
    }
  }
  sql.push(`create unique index if not exists uq_bill_no on purchase_invoices (vendor_id, lower(bill_no)) where status<>'Cancelled';`);
  sql.push(`create unique index if not exists uq_target_month on production_targets (month);`);
  sql.push(`create unique index if not exists uq_gst_filing on gst_filings (period, return_type);`);
  if (!constraints.has('fk_users_employee')) sql.push(`alter table users add constraint fk_users_employee foreign key (employee_id) references employees(id);`);
  await db.exec(sql.join('\n'));
  await db.exec(FUNCS + VIEWS);
  for (const a of ACCOUNTS) await db.query('insert into accounts(code,name,type,grp) values ($1,$2,$3,$4) on conflict (code) do update set name=excluded.name, type=excluded.type, grp=excluded.grp', a);
}

/** Every table, parents before children, for backup and restore. */
export async function allTables() {
  return (await db.query(`select table_name from information_schema.tables where table_schema=current_schema() and table_type='BASE TABLE' order by 1`)).map((r) => r.table_name);
}
