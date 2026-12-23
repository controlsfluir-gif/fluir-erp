// Accounting figures. Everything here reads the derived general ledger (gl_entries).
import { db, today, addMonths, monthStart, addDays, fyStart } from './db.js';
import { r2, setOff } from './gst.js';

/** Net movement by account between two dates, signed so that income and liabilities are positive credits. */
export async function movements(from, to) {
  return db.query(`select a.code, a.name, a.type, a.grp, coalesce(sum(g.debit),0) debit, coalesce(sum(g.credit),0) credit
    from accounts a join gl_entries g on g.account=a.code where ($1::date is null or g.date>=$1) and g.date<=$2 group by a.code,a.name,a.type,a.grp order by a.code`, [from, to]);
}
export async function pnl(from, to) {
  const rows = (await movements(from, to)).filter((r) => ['Income', 'Expense'].includes(r.type)).map((r) => ({ ...r, amount: r2(r.type === 'Income' ? r.credit - r.debit : r.debit - r.credit) }));
  const g = (grp) => r2(rows.filter((r) => r.grp === grp).reduce((a, r) => a + r.amount, 0));
  const revenue = g('Revenue'), direct = g('Direct costs'), other = g('Other income'), overheads = g('Overheads');
  const gross = r2(revenue - direct);
  return { rows, revenue, direct, gross, other, overheads, net: r2(gross + other - overheads), expenses: r2(direct + overheads) };
}
export async function balances(asOf) {
  return (await movements(null, asOf)).map((r) => ({ ...r, balance: r2(r.debit - r.credit) }));
}
export async function balanceSheet(asOf) {
  const b = await balances(asOf);
  const fy = await pnl(fyStart(asOf), asOf), all = await pnl('1950-01-01', asOf);
  const rows = b.filter((r) => ['Asset', 'Liability', 'Equity'].includes(r.type)).map((r) => ({ ...r, amount: r.type === 'Asset' ? r.balance : r2(-r.balance) }));
  const t = (type) => r2(rows.filter((r) => r.type === type).reduce((a, r) => a + r.amount, 0));
  const assets = t('Asset'), liabilities = t('Liability'), capital = t('Equity');
  const priorProfit = r2(all.net - fy.net);
  return { rows, assets, liabilities, capital, priorProfit, yearProfit: fy.net, equity: r2(capital + all.net), difference: r2(assets - liabilities - capital - all.net) };
}
export async function position(asOf = today()) {
  const b = await balances(asOf);
  const of = (c) => b.find((r) => r.code === c)?.balance || 0;
  const cur = (grp) => r2(b.filter((r) => r.grp === grp).reduce((a, r) => a + r.balance, 0));
  const banks = await db.query(`select b.type, coalesce(sum(g.debit-g.credit),0) bal from bank_accounts b join gl_entries g on g.bank_account_id=b.id and g.account='1000' where g.date<=$1 group by b.type`, [asOf]);
  const gst = gstPosition(of);
  return {
    receivable: of('1100'), payable: r2(-of('2000')), stock: of('1200'), wip: of('1210'),
    bank: banks.find((x) => x.type === 'Bank')?.bal || 0, cash: banks.find((x) => x.type === 'Cash')?.bal || 0,
    gstPayable: r2(gst.payable.cgst + gst.payable.sgst + gst.payable.igst), gst,
    workingCapital: r2(cur('Current assets') + cur('Current liabilities')),
  };
}
function gstPosition(of) {
  return setOff({ cgst: r2(-of('2100')), sgst: r2(-of('2101')), igst: r2(-of('2102')) }, { cgst: of('1300'), sgst: of('1301'), igst: of('1302') });
}
export async function monthlyTrend(to = today(), n = 12) {
  const start = addMonths(monthStart(to), 1 - n);
  const rows = await db.query(`select to_char(g.date,'YYYY-MM') m, a.grp, sum(g.credit-g.debit) amt from gl_entries g join accounts a on a.code=g.account
    where a.type in ('Income','Expense') and g.date>=$1 and g.date<$2 group by 1,2`, [start, addMonths(monthStart(to), 1)]);
  return months(start, n).map((m) => {
    const v = (g) => rows.find((r) => r.m === m && r.grp === g)?.amt || 0;
    const revenue = r2(v('Revenue')), gross = r2(revenue + v('Direct costs'));
    return { month: m, revenue, gross, expenses: r2(-v('Direct costs') - v('Overheads')), net: r2(gross + v('Other income') + v('Overheads')) };
  });
}
export const months = (start, n) => Array.from({ length: n }, (_, i) => addMonths(start, i).slice(0, 7));

export const BUCKETS = ['Not due', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days'];
export const bucketSql = (due) => `case when ${due}>=app_today() then 0 when app_today()-${due}<=30 then 1 when app_today()-${due}<=60 then 2 when app_today()-${due}<=90 then 3 else 4 end`;
export const openInvoices = `(select i.*, i.total
    - coalesce((select sum(a.amount) from receipts_lines a join receipts r on r.id=a.parent_id and r.status='Posted' where a.invoice_id=i.id),0)
    - coalesce((select sum(case n.type when 'Credit Note' then n.total else -n.total end) from sales_notes n where n.invoice_id=i.id and n.status='Posted'),0) open from sales_invoices i where i.status='Posted')`;
export const openBills = `(select i.*, i.total
    - coalesce((select sum(a.amount) from vendor_payments_lines a join vendor_payments r on r.id=a.parent_id and r.status='Posted' where a.bill_id=i.id),0)
    - coalesce((select sum(case n.type when 'Debit Note' then n.total else -n.total end) from purchase_notes n where n.bill_id=i.id and n.status='Posted'),0) open from purchase_invoices i where i.status='Posted')`;
export async function ageing(kind) {
  const rows = await db.query(`select ${bucketSql('d.due_date')} b, sum(d.open) amt from ${kind === 'ar' ? openInvoices : openBills} d where d.open>0.005 group by 1`);
  return BUCKETS.map((label, i) => ({ label, amount: r2(rows.find((r) => r.b === i)?.amt || 0) }));
}
export { addDays };
