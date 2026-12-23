// Report catalogue. Each report returns sections of columns and rows. Rows may carry _to (drill-down link)
// and _style ('total' or 'head'). The same output feeds the screen, Excel and PDF.
import { db, today, fyStart, monthStart, monthEnd, addMonths, AppError } from './db.js';
import { pnl, balanceSheet, movements, openInvoices, openBills, bucketSql, BUCKETS, months } from './finance.js';
import { r2, lineTax, setOff, sum } from './gst.js';
import { getSetting } from './settings.js';
import { STAGES } from './entities.js';

const c = (key, label, fmt = 'text') => ({ key, label, fmt });
const rec = (e, id) => `/m/${e}/${id}`;
const total = (rows, label, first, keys) => ({ [first]: label, ...Object.fromEntries(keys.map((k) => [k, sum(rows, k)])), _style: 'total' });
const withTotal = (rows, first, keys) => (rows.length ? [...rows, total(rows, 'Total', first, keys)] : rows);
const gl = (acc, p) => `/r/general-ledger?account=${acc}&from=${p.from}&to=${p.to}`;
const DOCS = { sales_invoices: 'Sales invoice', sales_notes: 'Customer note', receipts: 'Receipt', purchase_invoices: 'Purchase invoice', purchase_notes: 'Vendor note', vendor_payments: 'Vendor payment', expenses: 'Expense', salaries: 'Salary', journals: 'Journal', bank_accounts: 'Opening balance', stock_movements: 'Stock' };

async function ledger(p, filter, val, account, debitIsPlus) {
  const s = debitIsPlus ? 'g.debit-g.credit' : 'g.credit-g.debit';
  const { o } = await db.one(`select coalesce(sum(${s}),0) o from gl_entries g where g.account=$1 and ${filter}=$2 and g.date<$3`, [account, val, p.from]);
  const rows = await db.query(`select g.date, g.doc_type, g.doc_id, g.doc_no, g.narration, g.debit, g.credit from gl_entries g where g.account=$1 and ${filter}=$2 and g.date between $3 and $4 order by g.date, g.doc_type, g.doc_id`, [account, val, p.from, p.to]);
  return running(rows, o, debitIsPlus ? 1 : -1, p.from);
}
function running(rows, opening, sign, from) {
  let bal = r2(opening);
  const out = [{ date: from, doc_no: 'Opening balance', balance: bal, _style: 'head' }];
  for (const r of rows) { bal = r2(bal + sign * (r.debit - r.credit)); out.push({ ...r, type: DOCS[r.doc_type], balance: bal, _to: rec(r.doc_type, r.doc_id) }); }
  out.push({ doc_no: 'Closing balance', debit: sum(rows, 'debit'), credit: sum(rows, 'credit'), balance: bal, _style: 'total' });
  return out;
}
const LEDGER = [c('date', 'Date', 'date'), c('doc_no', 'Document'), c('type', 'Type'), c('narration', 'Narration'), c('debit', 'Debit', 'inr'), c('credit', 'Credit', 'inr'), c('balance', 'Balance', 'inr')];

// ---- GST -----------------------------------------------------------------------------
async function outwardLines(from, to) {
  const co = await getSetting('company');
  const rows = await db.query(`
    select 'INV' kind, i.id, i.no, i.date, i.customer_id, cu.name, cu.gstin, i.place_of_supply pos, i.supply_type, i.total, l.hsn, l.uom, l.qty, l.amount, l.gst_rate, 1 sign, null orig from sales_invoices i join customers cu on cu.id=i.customer_id join sales_invoices_lines l on l.parent_id=i.id where i.status='Posted' and i.date between $1 and $2
    union all select n.type, n.id, n.no, n.date, n.customer_id, cu.name, cu.gstin, i.place_of_supply, i.supply_type, n.total, l.hsn, l.uom, l.qty, l.amount, l.gst_rate, case n.type when 'Credit Note' then -1 else 1 end, i.no from sales_notes n join sales_invoices i on i.id=n.invoice_id join customers cu on cu.id=n.customer_id join sales_notes_lines l on l.parent_id=n.id where n.status='Posted' and n.date between $1 and $2 order by 4,3`, [from, to]);
  return rows.map((r) => {
    const kind = r.supply_type !== 'Regular' ? 'zero' : r.pos === co.state ? 'intra' : 'inter';
    return { ...r, kindOfTax: kind, taxable: r.amount, ...lineTax(r.amount, r.gst_rate, kind), invoice_value: r.total };
  });
}
const TAX = ['taxable', 'cgst', 'sgst', 'igst'];
const TAXCOLS = [c('taxable', 'Taxable value', 'inr'), c('cgst', 'CGST', 'inr'), c('sgst', 'SGST', 'inr'), c('igst', 'IGST', 'inr')];
function group(rows, keyFn, init, signed) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!m.has(k)) m.set(k, { ...init(r), taxable: 0, cgst: 0, sgst: 0, igst: 0, qty: 0 });
    const g = m.get(k), s = signed ? r.sign : 1;
    for (const t of [...TAX, 'qty']) g[t] = r2(g[t] + s * r[t]);
  }
  return [...m.values()];
}
async function inputTax(from, to) {
  return db.query(`
    select b.date, 'purchase_invoices' t, b.id, b.no, b.bill_no ref, v.name, v.gstin, b.taxable, b.cgst, b.sgst, b.igst, coalesce(b.itc_eligible,false) eligible, coalesce(b.in_gstr2b,false) in2b from purchase_invoices b join vendors v on v.id=b.vendor_id where b.status='Posted' and b.date between $1 and $2
    union all select n.date, 'purchase_notes', n.id, n.no, b.bill_no, v.name, v.gstin, s*n.taxable, s*n.cgst, s*n.sgst, s*n.igst, coalesce(b.itc_eligible,false), coalesce(b.in_gstr2b,false) from purchase_notes n join purchase_invoices b on b.id=n.bill_id join vendors v on v.id=n.vendor_id cross join lateral (select case n.type when 'Debit Note' then -1 else 1 end s) q where n.status='Posted' and n.date between $1 and $2
    union all select e.date, 'expenses', e.id, e.no, e.description, coalesce(v.name,'Expense'), v.gstin, e.amount, e.cgst, e.sgst, e.igst, coalesce(e.itc_eligible,false), false from expenses e left join vendors v on v.id=e.vendor_id where e.approval_status='Approved' and e.cgst+e.sgst+e.igst>0 and e.date between $1 and $2 order by 1`, [from, to]);
}
async function gstSummary(from, to) {
  const out = await outwardLines(from, to), inp = await inputTax(from, to);
  const o = Object.fromEntries(TAX.map((k) => [k, r2(out.reduce((a, r) => a + r.sign * r[k], 0))]));
  const i = Object.fromEntries(TAX.map((k) => [k, sum(inp.filter((r) => r.eligible), k)]));
  return { out, inp, o, i, net: setOff(o, i) };
}

const ACC = ['accounts'];
export const REPORTS = {
  // ---- Finance
  'profit-loss': { title: 'Profit and loss', dept: 'accounts', roles: ACC, params: ['period'], async run(p) {
    const list = months(monthStart(p.from), Math.min(12, monthsBetween(p.from, p.to)));
    const full = await pnl(p.from, p.to);
    const per = [];
    for (const m of list) per.push(await pnl(max(m + '-01', p.from), min(monthEnd(m + '-01'), p.to)));
    const cols = [c('name', 'Particulars'), ...(list.length > 1 ? list.map((m) => c(m, monthName(m), 'inr')) : []), c('total', 'Total', 'inr')];
    const line = (name, f, extra) => ({ name, total: f(full), ...(list.length > 1 ? Object.fromEntries(list.map((m, i) => [m, f(per[i])])) : {}), ...extra });
    const block = (grp) => full.rows.filter((r) => r.grp === grp).map((r) => line(r.name, (x) => x.rows.find((y) => y.code === r.code)?.amount || 0, { _to: gl(r.code, p) }));
    return { sections: [{ columns: cols, rows: [
      { name: 'Revenue', _style: 'head' }, ...block('Revenue'), line('Net revenue', (x) => x.revenue, { _style: 'total' }),
      { name: 'Direct costs', _style: 'head' }, ...block('Direct costs'), line('Total direct costs', (x) => x.direct, { _style: 'total' }),
      line('Gross profit', (x) => x.gross, { _style: 'total' }),
      ...(full.other ? [{ name: 'Other income', _style: 'head' }, ...block('Other income')] : []),
      { name: 'Overheads', _style: 'head' }, ...block('Overheads'), line('Total overheads', (x) => x.overheads, { _style: 'total' }),
      line('Net profit before tax', (x) => x.net, { _style: 'total' }),
    ] }], note: 'Cost of goods sold is booked at average cost when goods are dispatched. Income tax is not included.' };
  } },
  'balance-sheet': { title: 'Balance sheet', dept: 'accounts', roles: ACC, params: ['asof'], async run(p) {
    const b = await balanceSheet(p.to);
    const cols = [c('name', 'Particulars'), c('amount', 'Amount', 'inr')];
    const block = (type) => [...new Set(b.rows.filter((r) => r.type === type).map((r) => r.grp))].flatMap((g) => [{ name: g, _style: 'head' }, ...b.rows.filter((r) => r.type === type && r.grp === g).map((r) => ({ name: r.name, amount: r.amount, _to: gl(r.code, { from: fyStart(p.to), to: p.to }) }))]);
    return { sections: [
      { title: 'Assets', columns: cols, rows: [...block('Asset'), { name: 'Total assets', amount: b.assets, _style: 'total' }] },
      { title: 'Liabilities and equity', columns: cols, rows: [...block('Liability'), { name: 'Total liabilities', amount: b.liabilities, _style: 'total' }, ...block('Equity'), { name: 'Profit from earlier years', amount: b.priorProfit }, { name: 'Profit for this financial year', amount: b.yearProfit, _to: `/r/profit-loss?from=${fyStart(p.to)}&to=${p.to}` }, { name: 'Total equity', amount: b.equity, _style: 'total' }, { name: 'Total liabilities and equity', amount: r2(b.liabilities + b.equity), _style: 'total' }] },
    ], note: b.difference === 0 ? 'The balance sheet agrees: assets equal liabilities plus equity.' : `The balance sheet is out by ${b.difference}. Contact your system administrator.` };
  } },
  'trial-balance': { title: 'Trial balance', dept: 'accounts', roles: ACC, params: ['asof'], async run(p) {
    const rows = (await movements(null, p.to)).map((r) => { const n = r2(r.debit - r.credit); return { code: r.code, name: r.name, debit: n > 0 ? n : 0, credit: n < 0 ? -n : 0, _to: gl(r.code, { from: fyStart(p.to), to: p.to }) }; }).filter((r) => r.debit || r.credit);
    return { sections: [{ columns: [c('code', 'Code'), c('name', 'Account'), c('debit', 'Debit', 'inr'), c('credit', 'Credit', 'inr')], rows: withTotal(rows, 'name', ['debit', 'credit']) }] };
  } },
  'general-ledger': { title: 'General ledger', dept: 'accounts', roles: ACC, params: ['account', 'period'], async run(p) {
    const a = await db.one('select * from accounts where code=$1', [p.account || '4000']);
    if (!a) throw new AppError('Choose an account.');
    const plus = ['Asset', 'Expense'].includes(a.type) ? 1 : -1;
    const temp = ['Income', 'Expense'].includes(a.type);
    const { o } = await db.one(`select coalesce(sum(debit-credit),0)*${plus} o from gl_entries where account=$1 and date<$2 and date>=$3`, [a.code, p.from, temp ? fyStart(p.from) : '1950-01-01']);
    const rows = await db.query(`select g.date,g.doc_type,g.doc_id,g.doc_no,coalesce(cu.name,v.name,b.name) party,g.narration,g.debit,g.credit from gl_entries g left join customers cu on cu.id=g.customer_id left join vendors v on v.id=g.vendor_id left join bank_accounts b on b.id=g.bank_account_id where g.account=$1 and g.date between $2 and $3 order by g.date,g.doc_type,g.doc_id`, [a.code, p.from, p.to]);
    return { subtitle: `${a.code} ${a.name}`, sections: [{ columns: [...LEDGER.slice(0, 3), c('party', 'Party'), ...LEDGER.slice(3)], rows: running(rows, o, plus, p.from) }] };
  } },
  'cash-flow': { title: 'Daily cash flow', dept: 'accounts', roles: ACC, params: ['period', 'bank_account_id'], async run(p) {
    const f = p.bank_account_id ? 'and bank_account_id=$3' : '', x = p.bank_account_id ? [p.bank_account_id] : [];
    const { o } = await db.one(`select coalesce(sum(debit-credit),0) o from gl_entries where account='1000' and date<$1 ${f.replace('$3', '$2')}`, [p.from, ...x]);
    const days = await db.query(`select date, sum(debit) inflow, sum(credit) outflow from gl_entries where account='1000' and date between $1 and $2 ${f} group by date order by date`, [p.from, p.to, ...x]);
    let b = r2(o);
    const rows = days.map((d) => { const opening = b; b = r2(b + d.inflow - d.outflow); return { ...d, opening, closing: b, _to: `/r/general-ledger?account=1000&from=${d.date}&to=${d.date}` }; });
    return { sections: [{ columns: [c('date', 'Date', 'date'), c('opening', 'Opening', 'inr'), c('inflow', 'Received', 'inr'), c('outflow', 'Paid', 'inr'), c('closing', 'Closing', 'inr')], rows: rows.length ? [...rows, { date: null, opening: r2(o), inflow: sum(rows, 'inflow'), outflow: sum(rows, 'outflow'), closing: b, _style: 'total' }] : [] }] };
  } },
  'customer-ledger': { title: 'Customer ledger', dept: 'accounts', roles: ['accounts', 'sales'], params: ['customer_id', 'period'], need: 'customer_id', async run(p) {
    const cu = await db.one('select name from customers where id=$1', [p.customer_id]);
    return { subtitle: cu?.name, sections: [{ columns: LEDGER, rows: await ledger(p, 'g.customer_id', p.customer_id, '1100', true) }] };
  } },
  'vendor-ledger': { title: 'Vendor ledger', dept: 'accounts', roles: ['accounts', 'purchase'], params: ['vendor_id', 'period'], need: 'vendor_id', async run(p) {
    const v = await db.one('select name from vendors where id=$1', [p.vendor_id]);
    return { subtitle: v?.name, sections: [{ columns: LEDGER, rows: await ledger(p, 'g.vendor_id', p.vendor_id, '2000', false) }] };
  } },
  'customer-outstanding': { title: 'Customer outstanding and ageing', dept: 'accounts', roles: ['accounts', 'sales'], params: [], run: () => outstanding('customer') },
  'vendor-outstanding': { title: 'Vendor outstanding and ageing', dept: 'accounts', roles: ['accounts', 'purchase'], params: [], run: () => outstanding('vendor') },
  'expense-analysis': { title: 'Expense analysis', dept: 'accounts', roles: ACC, params: ['period'], async run(p) {
    const x = await pnl(p.from, p.to);
    const rows = x.rows.filter((r) => r.type === 'Expense').sort((a, b) => b.amount - a.amount).map((r) => ({ name: r.name, grp: r.grp, amount: r.amount, share: x.expenses ? r2((100 * r.amount) / x.expenses) : 0, _to: gl(r.code, p) }));
    return { sections: [{ columns: [c('name', 'Expense'), c('grp', 'Group'), c('amount', 'Amount', 'inr'), c('share', 'Share', 'pct')], rows: withTotal(rows, 'name', ['amount']) }] };
  } },
  'sales-purchase': { title: 'Sales versus purchases', dept: 'accounts', roles: ACC, params: ['period'], async run(p) {
    const s = await db.query(`select m, sum(s) sales, sum(b) purchases from (select to_char(date,'YYYY-MM') m, taxable s, 0 b from sales_invoices where status='Posted' and date between $1 and $2 union all select to_char(date,'YYYY-MM'), case type when 'Credit Note' then -taxable else taxable end, 0 from sales_notes where status='Posted' and date between $1 and $2 union all select to_char(date,'YYYY-MM'), 0, taxable from purchase_invoices where status='Posted' and date between $1 and $2 union all select to_char(date,'YYYY-MM'),0, case type when 'Debit Note' then -taxable else taxable end from purchase_notes where status='Posted' and date between $1 and $2) q group by m order by m`, [p.from, p.to]);
    const rows = s.map((r) => ({ month: monthName(r.m), sales: r.sales, purchases: r.purchases, diff: r2(r.sales - r.purchases), _to: `/m/sales_invoices?preset=posted&from=${r.m}-01&to=${monthEnd(r.m + '-01')}` }));
    return { sections: [{ columns: [c('month', 'Month'), c('sales', 'Sales', 'inr'), c('purchases', 'Purchases', 'inr'), c('diff', 'Difference', 'inr')], rows: withTotal(rows, 'month', ['sales', 'purchases', 'diff']) }], note: 'Values are before GST, net of credit and debit notes.' };
  } },
  'order-profit': { title: 'Project-wise profitability', dept: 'accounts', roles: ACC, params: [], async run() {
    const rows = await db.query(`select o.id, o.no, cu.name customer, o.order_value,
      coalesce(sum(g.credit-g.debit) filter (where g.account in ('4000','4010')),0) revenue, coalesce(sum(g.debit-g.credit) filter (where g.account='5000'),0) material, coalesce(sum(g.debit-g.credit) filter (where a.type='Expense' and g.account not in ('5000','6070')),0) direct
      from customer_orders o join customers cu on cu.id=o.customer_id left join gl_entries g on g.order_id=o.id left join accounts a on a.code=g.account where o.stage<>'Cancelled' group by o.id,o.no,cu.name,o.order_value order by o.id desc`);
    const out = rows.map((r) => { const profit = r2(r.revenue - r.material - r.direct); return { ...r, profit, margin: r.revenue ? r2((100 * profit) / r.revenue) : null, _to: rec('customer_orders', r.id) }; });
    return { sections: [{ columns: [c('no', 'Order'), c('customer', 'Customer'), c('order_value', 'Order value', 'inr'), c('revenue', 'Invoiced', 'inr'), c('material', 'Material cost', 'inr'), c('direct', 'Other direct costs', 'inr'), c('profit', 'Contribution', 'inr'), c('margin', 'Margin', 'pct')], rows: withTotal(out, 'no', ['order_value', 'revenue', 'material', 'direct', 'profit']) }], note: 'Material cost is booked on dispatch. Other direct costs are bills and expenses linked to the order. Salaries and general overheads are not allocated.' };
  } },
  // ---- GST
  'gstr-1': { title: 'GSTR-1 outward supplies', dept: 'accounts', roles: ACC, params: ['month'], async run(p) {
    const all = await outwardLines(p.from, p.to), inv = all.filter((r) => r.kind === 'INV'), notes = all.filter((r) => r.kind !== 'INV');
    const isB2CL = (r) => !r.gstin && r.kindOfTax === 'inter' && r.invoice_value > 100000;
    const line = (r) => ({ no: r.no, date: r.date, name: r.name, gstin: r.gstin, pos: r.pos, value: r.invoice_value, rate: r.gst_rate, orig: r.orig, type: r.kind, _to: rec(r.kind === 'INV' ? 'sales_invoices' : 'sales_notes', r.id) });
    const byDoc = (rs) => group(rs, (r) => `${r.kind}${r.id}|${r.gst_rate}`, line);
    const dcols = [c('no', 'Number'), c('date', 'Date', 'date'), c('name', 'Customer'), c('gstin', 'GSTIN'), c('pos', 'Place of supply'), c('value', 'Document value', 'inr'), c('rate', 'Rate', 'pct'), ...TAXCOLS];
    const sec = (title, rs) => ({ title, columns: dcols, rows: withTotal(rs, 'no', TAX) });
    const reg = inv.filter((r) => r.kindOfTax !== 'zero');
    const b2cs = group([...reg.filter((r) => !r.gstin && !isB2CL(r)), ...notes.filter((r) => !r.gstin && r.kindOfTax !== 'zero')], (r) => `${r.pos}|${r.gst_rate}`, (r) => ({ pos: r.pos, rate: r.gst_rate }), true);
    const hsn = group(all, (r) => `${r.hsn}|${r.uom}|${r.gst_rate}`, (r) => ({ hsn: r.hsn, uom: r.uom, rate: r.gst_rate }), true);
    const numbers = await db.query(`select 'Invoices' kind, min(no) first, max(no) last, count(*) total, count(*) filter (where status='Cancelled') cancelled from sales_invoices where no is not null and date between $1 and $2 union all select type||'s', min(no), max(no), count(*), count(*) filter (where status='Cancelled') from sales_notes where no is not null and date between $1 and $2 group by type`, [p.from, p.to]);
    return { sections: [
      sec('B2B invoices (table 4)', byDoc(reg.filter((r) => r.gstin))), sec('B2C large, inter-state above Rs. 1 lakh (table 5)', byDoc(reg.filter(isB2CL))),
      { title: 'B2C others (table 7)', columns: [c('pos', 'Place of supply'), c('rate', 'Rate', 'pct'), ...TAXCOLS], rows: withTotal(b2cs, 'pos', TAX) },
      sec('Exports and SEZ under LUT (table 6)', byDoc(inv.filter((r) => r.kindOfTax === 'zero'))),
      { title: 'Credit and debit notes to registered customers (table 9B)', columns: [c('no', 'Number'), c('type', 'Type'), c('orig', 'Original invoice'), ...dcols.slice(1)], rows: byDoc(notes.filter((r) => r.gstin)) },
      { title: 'HSN summary (table 12)', columns: [c('hsn', 'HSN'), c('uom', 'Unit'), c('qty', 'Quantity', 'num'), c('rate', 'Rate', 'pct'), ...TAXCOLS], rows: withTotal(hsn, 'hsn', TAX) },
      { title: 'Documents issued (table 13)', columns: [c('kind', 'Document'), c('first', 'From'), c('last', 'To'), c('total', 'Total', 'num'), c('cancelled', 'Cancelled', 'num')], rows: numbers.filter((n) => n.total) },
    ], note: 'Working paper for preparing the return. Check it against the GST portal before filing.' };
  } },
  'gstr-3b': { title: 'GSTR-3B summary', dept: 'accounts', roles: ACC, params: ['month'], async run(p) {
    const g = await gstSummary(p.from, p.to);
    const z = (f) => Object.fromEntries(TAX.map((k) => [k, r2(g.out.filter(f).reduce((a, r) => a + r.sign * r[k], 0))]));
    const inel = Object.fromEntries(TAX.map((k) => [k, sum(g.inp.filter((r) => !r.eligible), k)]));
    const cols = [c('name', 'Particulars'), ...TAXCOLS];
    return { sections: [
      { title: '3.1 Outward supplies', columns: cols, rows: [{ name: 'Taxable supplies', ...z((r) => r.kindOfTax !== 'zero' && r.gst_rate > 0), _to: `/r/gstr-1?from=${p.from}` }, { name: 'Zero-rated (export and SEZ)', ...z((r) => r.kindOfTax === 'zero') }, { name: 'Nil rated and exempt', ...z((r) => r.kindOfTax !== 'zero' && !(r.gst_rate > 0)) }, { name: 'Total', ...g.o, _style: 'total' }] },
      { title: '4 Input tax credit', columns: cols, rows: [{ name: 'Eligible credit', ...g.i, _to: `/r/itc-register?from=${p.from}&to=${p.to}` }, { name: 'Not eligible', ...inel }] },
      { title: '6.1 Tax payable for the month', columns: [c('name', 'Particulars'), ...TAXCOLS.slice(1)], rows: [{ name: 'Output tax', ...g.o }, ...g.net.used.map((u) => ({ name: `Paid with ${u.from.toUpperCase()} credit`, [u.to]: -u.amount })), { name: 'Payable in cash', ...g.net.payable, _style: 'total' }, { name: 'Credit left for next month', ...g.net.carry }] },
    ], note: 'Credit brought forward from earlier months and reverse charge supplies are not included. Check the electronic credit ledger before paying.' };
  } },
  'gst-reconciliation': { title: 'GST reconciliation: books against returns', dept: 'accounts', roles: ACC, params: ['period'], async run(p) {
    const rows = [];
    for (const m of months(monthStart(p.from), Math.min(12, monthsBetween(p.from, p.to)))) {
      const d = m + '-01', g = await gstSummary(d, monthEnd(d));
      const filed = await db.query('select * from gst_filings where period=$1', [d]);
      const tax = (x) => r2(Number(x.cgst) + Number(x.sgst) + Number(x.igst));
      const r1 = filed.find((f) => f.return_type === 'GSTR-1'), r3 = filed.find((f) => f.return_type === 'GSTR-3B');
      const books = tax(g.o), itc = tax(g.i);
      if (!g.out.length && !g.inp.length && !filed.length) continue;
      const ok = r1 && r3 && [tax(r1) - books, tax(r3) - books, r3.itc_claimed - itc].every((x) => Math.abs(x) < 1);
      rows.push({ month: monthName(m), books, r1: r1 ? tax(r1) : null, d1: r1 ? r2(tax(r1) - books) : null, r3: r3 ? tax(r3) : null, d3: r3 ? r2(tax(r3) - books) : null, itc, claimed: r3 ? r3.itc_claimed : null, d4: r3 ? r2(r3.itc_claimed - itc) : null, status: !r1 && !r3 ? 'Not filed' : !r1 || !r3 ? 'Partly filed' : ok ? 'Matched' : 'Difference', _to: `/r/gstr-3b?from=${d}` });
    }
    return { sections: [{ columns: [c('month', 'Month'), c('books', 'Output tax in books', 'inr'), c('r1', 'GSTR-1', 'inr'), c('d1', 'Difference', 'inr'), c('r3', 'GSTR-3B', 'inr'), c('d3', 'Difference', 'inr'), c('itc', 'ITC in books', 'inr'), c('claimed', 'ITC claimed', 'inr'), c('d4', 'Difference', 'inr'), c('status', 'Status', 'status')], rows }], note: 'Enter filed figures under GST returns filed.' };
  } },
  'itc-register': { title: 'Input tax credit register', dept: 'accounts', roles: ACC, params: ['period'], async run(p) {
    const rows = (await inputTax(p.from, p.to)).map((r) => ({ ...r, eligible: r.eligible ? 'Eligible' : 'Not eligible', in2b: r.t !== 'purchase_invoices' ? '' : r.in2b ? 'Yes' : 'Not yet', _to: rec(r.t, r.id) }));
    return { sections: [{ columns: [c('date', 'Date', 'date'), c('no', 'Voucher'), c('ref', 'Vendor bill'), c('name', 'Vendor'), c('gstin', 'GSTIN'), ...TAXCOLS, c('eligible', 'Credit'), c('in2b', 'In GSTR-2B')], rows: withTotal(rows, 'no', TAX) }] };
  } },
  // ---- Sales
  'customer-sales': { title: 'Customer-wise sales', dept: 'sales', roles: ['accounts', 'sales'], params: ['period'], async run(p) {
    const rows = await db.query(`select cu.id, cu.name, cu.segment, count(distinct x.i) invoices, sum(x.v) sales, coalesce((select sum(debit-credit) from gl_entries g where g.account='1100' and g.customer_id=cu.id),0) outstanding from (select customer_id, id i, taxable v from sales_invoices where status='Posted' and date between $1 and $2 union all select customer_id, null, case type when 'Credit Note' then -taxable else taxable end from sales_notes where status='Posted' and date between $1 and $2) x join customers cu on cu.id=x.customer_id group by cu.id,cu.name,cu.segment order by sales desc`, [p.from, p.to]);
    return { sections: [{ columns: [c('name', 'Customer'), c('segment', 'Segment'), c('invoices', 'Invoices', 'num'), c('sales', 'Sales before GST', 'inr'), c('outstanding', 'Outstanding now', 'inr')], rows: withTotal(rows.map((r) => ({ ...r, _to: `/m/sales_invoices?preset=posted&f_customer_id=${r.id}&from=${p.from}&to=${p.to}` })), 'name', ['invoices', 'sales', 'outstanding']) }] };
  } },
  'sales-engineers': { title: 'Sales engineer performance', dept: 'sales', roles: ['sales'], params: ['period'], async run(p) {
    const rows = await db.query(`select e.id, e.name, (select count(*) from enquiries q where q.sales_engineer_id=e.id and q.date between $1 and $2) enquiries, (select count(*) from quotations q where q.sales_engineer_id=e.id and q.status<>'Draft' and q.date between $1 and $2) quotes, (select coalesce(sum(taxable),0) from quotations q where q.sales_engineer_id=e.id and q.status<>'Draft' and q.date between $1 and $2) quoted, (select count(*) from enquiries q where q.sales_engineer_id=e.id and q.stage='Won' and q.closed_on between $1 and $2) won, (select count(*) from enquiries q where q.sales_engineer_id=e.id and q.stage='Lost' and q.closed_on between $1 and $2) lost, (select coalesce(sum(o.order_value),0) from customer_orders o join quotations q on q.id=o.quotation_id where q.sales_engineer_id=e.id and o.stage<>'Cancelled' and o.po_date between $1 and $2) orders, (select count(*) from follow_ups f where f.owner_id=e.id and f.status='Done' and f.date between $1 and $2) followups from employees e where e.department='Sales' or e.id in (select sales_engineer_id from enquiries) order by orders desc`, [p.from, p.to]);
    return { sections: [{ columns: [c('name', 'Sales engineer'), c('enquiries', 'Enquiries', 'num'), c('followups', 'Follow-ups done', 'num'), c('quotes', 'Quotations', 'num'), c('quoted', 'Quoted value', 'inr'), c('won', 'Won', 'num'), c('lost', 'Lost', 'num'), c('rate', 'Win rate', 'pct'), c('orders', 'Order value', 'inr')], rows: withTotal(rows.map((r) => ({ ...r, rate: r.won + r.lost ? r2((100 * r.won) / (r.won + r.lost)) : null, _to: `/m/enquiries?f_sales_engineer_id=${r.id}&from=${p.from}&to=${p.to}` })), 'name', ['enquiries', 'followups', 'quotes', 'quoted', 'won', 'lost', 'orders']) }] };
  } },
  // ---- Production & operations
  'production-status': { title: 'Production status by stage', dept: 'production', roles: ['production', 'operations', 'quality'], params: [], async run() {
    const rows = await db.query(`select p.id,p.no,cu.name customer,p.description,p.quantity,p.expected_completion,v.seq,v.stage,v.status,e.name assigned,v.start_date,v.remarks,greatest(app_today()-p.expected_completion,0) late from v_current_stage v join production_orders p on p.id=v.production_order_id join customers cu on cu.id=p.customer_id left join employees e on e.id=v.assigned_to order by v.seq,p.expected_completion`);
    const cols = [c('no', 'Order'), c('customer', 'Customer'), c('description', 'Product'), c('quantity', 'Qty', 'num'), c('expected_completion', 'Expected', 'date'), c('late', 'Days late', 'num'), c('status', 'Stage status', 'status'), c('assigned', 'Assigned to'), c('start_date', 'Started', 'date'), c('remarks', 'Remarks')];
    return { sections: STAGES.map((s, i) => ({ title: `${i + 1}. ${s}`, columns: cols, rows: rows.filter((r) => r.seq === i + 1).map((r) => ({ ...r, _to: rec('production_orders', r.id) })) })).filter((s) => s.rows.length) };
  } },
  'production-output': { title: 'Production output and rejection', dept: 'production', roles: ['production', 'quality', 'operations'], params: ['period'], async run(p) {
    const rows = await db.query(`select w.id,w.no,w.description,w.quantity,sum(o.qty_good) good,sum(o.qty_rejected) rejected,sum(o.qty_rework) rework from production_output o join production_orders w on w.id=o.production_order_id where o.date between $1 and $2 group by w.id,w.no,w.description,w.quantity order by w.id desc`, [p.from, p.to]);
    const f = (r) => { const t = r.good + r.rejected + r.rework; return { ...r, rate: t ? r2((100 * (r.rejected + r.rework)) / t) : 0 }; };
    const t = f({ good: sum(rows, 'good'), rejected: sum(rows, 'rejected'), rework: sum(rows, 'rework') });
    return { sections: [{ columns: [c('no', 'Order'), c('description', 'Product'), c('quantity', 'Order qty', 'num'), c('good', 'Good', 'num'), c('rejected', 'Rejected', 'num'), c('rework', 'Rework', 'num'), c('rate', 'Rejection and rework', 'pct')], rows: rows.length ? [...rows.map((r) => ({ ...f(r), _to: rec('production_orders', r.id) })), { no: 'Total', ...t, _style: 'total' }] : [] }] };
  } },
  'material-shortage': { title: 'Material shortages', dept: 'production', roles: ['production', 'purchase', 'operations'], params: [], async run() {
    const rows = await db.query(`select v.requirement_id id, p.id pid, p.no, i.code, i.description, i.uom, v.pending, coalesce(s.on_hand,0) on_hand, v.shortage, v.expected_completion, coalesce((select sum(l.qty)-coalesce((select sum(m.qty_signed) from stock_movements m join purchase_orders po2 on po2.id=m.purchase_order_id where m.item_id=v.item_id and m.type='Purchase Receipt' and po2.status in ('Open','Partially Received')),0) from purchase_orders_lines l join purchase_orders po on po.id=l.parent_id where l.item_id=v.item_id and po.status in ('Open','Partially Received')),0) on_order from v_shortage v join production_orders p on p.id=v.production_order_id join items i on i.id=v.item_id left join v_stock s on s.item_id=v.item_id order by v.expected_completion`);
    return { sections: [{ columns: [c('no', 'Production order'), c('expected_completion', 'Needed by', 'date'), c('code', 'Item'), c('description', 'Material'), c('uom', 'Unit'), c('pending', 'Still needed', 'num'), c('on_hand', 'In stock', 'num'), c('shortage', 'Short', 'num'), c('on_order', 'On order', 'num')], rows: rows.map((r) => ({ ...r, _to: rec('production_orders', r.pid) })) }], note: 'Stock is allotted to the earliest completion date first.' };
  } },
  'order-status': { title: 'Order execution status', dept: 'operations', roles: ['operations', 'sales'], params: [], async run() {
    const rows = await db.query(`select o.id,o.no,cu.name customer,o.po_no,o.order_value,o.deadline,o.stage,e.name responsible,o.pending_activities,o.delay_reason,o.next_action,o.next_action_date,greatest(app_today()-o.deadline,0) late from customer_orders o join customers cu on cu.id=o.customer_id left join employees e on e.id=o.responsible_id where o.stage not in ('Delivered','Cancelled') order by o.deadline`);
    return { sections: [{ columns: [c('no', 'Order'), c('customer', 'Customer'), c('po_no', 'PO'), c('order_value', 'Value', 'inr'), c('deadline', 'Deadline', 'date'), c('late', 'Days late', 'num'), c('stage', 'Stage', 'status'), c('responsible', 'Responsible'), c('pending_activities', 'Pending'), c('delay_reason', 'Delay reason'), c('next_action', 'Next action'), c('next_action_date', 'On', 'date')], rows: withTotal(rows.map((r) => ({ ...r, _to: rec('customer_orders', r.id) })), 'no', ['order_value']) }] };
  } },
  'delivery-performance': { title: 'Delivery performance', dept: 'dispatch', roles: ['operations', 'sales'], params: ['period'], async run(p) {
    const rows = await db.query(`select o.id,o.no,cu.name customer,o.deadline,o.delivered_on,o.delivered_on-o.deadline late, o.delay_reason from customer_orders o join customers cu on cu.id=o.customer_id where o.stage='Delivered' and o.delivered_on between $1 and $2 order by o.delivered_on desc`, [p.from, p.to]);
    const on = rows.filter((r) => r.late <= 0).length;
    return { sections: [{ columns: [c('no', 'Order'), c('customer', 'Customer'), c('deadline', 'Deadline', 'date'), c('delivered_on', 'Delivered', 'date'), c('late', 'Days from deadline', 'num'), c('result', 'Result', 'status'), c('delay_reason', 'Delay reason')], rows: rows.map((r) => ({ ...r, result: r.late <= 0 ? 'On time' : 'Late', _to: rec('customer_orders', r.id) })) }], note: rows.length ? `${on} of ${rows.length} orders delivered on time (${Math.round((100 * on) / rows.length)}%).` : '' };
  } },
  // ---- Purchase & inventory
  'stock-valuation': { title: 'Stock valuation', dept: 'inventory', roles: ['purchase', 'accounts'], params: ['asof'], async run(p) {
    const rows = await db.query(`select i.id,i.code,i.description,i.category,i.uom,i.location,sum(m.qty_signed) qty,sum(m.value) value from stock_movements m join items i on i.id=m.item_id where m.date<=$1 group by i.id order by i.category,i.code`, [p.to]);
    return { sections: [{ columns: [c('code', 'Item'), c('description', 'Description'), c('category', 'Category'), c('location', 'Location'), c('uom', 'Unit'), c('qty', 'Quantity', 'num'), c('rate', 'Average cost', 'inr'), c('value', 'Value', 'inr')], rows: withTotal(rows.filter((r) => r.qty || r.value).map((r) => ({ ...r, rate: r.qty ? r2(r.value / r.qty) : null, _to: `/m/stock_movements?f_item_id=${r.id}` })), 'code', ['value']) }] };
  } },
  'reorder': { title: 'Low stock and reorder list', dept: 'inventory', roles: ['purchase', 'production'], params: [], async run() {
    const rows = await db.query(`select i.id,i.code,i.description,i.category,i.uom,coalesce(s.on_hand,0) on_hand,coalesce(r.reserved,0) reserved,i.min_stock,i.reorder_level,v.name supplier from items i left join v_stock s on s.item_id=i.id left join v_reserved r on r.item_id=i.id left join vendors v on v.id=i.vendor_id where i.active and i.reorder_level>0 and coalesce(s.on_hand,0)<=i.reorder_level order by coalesce(s.on_hand,0)/i.reorder_level`);
    return { sections: [{ columns: [c('code', 'Item'), c('description', 'Description'), c('category', 'Category'), c('uom', 'Unit'), c('on_hand', 'In stock', 'num'), c('reserved', 'Reserved', 'num'), c('min_stock', 'Minimum', 'num'), c('reorder_level', 'Reorder level', 'num'), c('supplier', 'Preferred supplier')], rows: rows.map((r) => ({ ...r, _to: rec('items', r.id) })) }] };
  } },
  'comparative-statement': { title: 'Vendor comparative statement', dept: 'purchase', roles: ['purchase', 'accounts'], params: ['requisition_id'], need: 'requisition_id', async run(p) {
    const q = await db.query(`select q.*, v.name vendor from vendor_quotes q join vendors v on v.id=q.vendor_id where q.requisition_id=$1 order by q.total`, [p.requisition_id]);
    const req = await db.query(`select l.item_id, i.code||' · '||i.description item, l.qty from requisitions_lines l join items i on i.id=l.item_id where l.parent_id=$1 order by l.line_no`, [p.requisition_id]);
    const lines = await db.query(`select l.* from vendor_quotes_lines l join vendor_quotes q on q.id=l.parent_id where q.requisition_id=$1`, [p.requisition_id]);
    const cols = [c('item', 'Item'), c('qty', 'Qty', 'num'), ...q.map((x) => c(`q${x.id}`, x.vendor, 'inr')), c('best', 'Lowest rate')];
    const rows = req.map((r) => {
      const o = { item: r.item, qty: r.qty }; let best = null;
      for (const x of q) { const l = lines.find((y) => y.parent_id === x.id && y.item_id === r.item_id); if (l) { o[`q${x.id}`] = l.rate; if (!best || l.rate < best.rate) best = { rate: l.rate, vendor: x.vendor }; } }
      return { ...o, best: best?.vendor };
    });
    const foot = (item, f) => ({ item, ...Object.fromEntries(q.map((x) => [`q${x.id}`, f(x)])), _style: 'total' });
    const terms = q.map((x) => ({ vendor: x.vendor, no: x.no, total: x.total, delivery_days: x.delivery_days, payment_terms: x.payment_terms, valid_until: x.valid_until, status: x.status, _to: rec('vendor_quotes', x.id) }));
    return { subtitle: (await db.one('select no from requisitions where id=$1', [p.requisition_id]))?.no, sections: q.length ? [{ title: 'Rates by item', columns: cols, rows: [...rows, foot('Freight', (x) => x.freight), foot('Landed cost before GST', (x) => x.total)] }, { title: 'Commercial terms, lowest landed cost first', columns: [c('vendor', 'Vendor'), c('no', 'Quotation'), c('total', 'Landed cost', 'inr'), c('delivery_days', 'Delivery (days)', 'num'), c('payment_terms', 'Payment terms'), c('valid_until', 'Valid until', 'date'), c('status', 'Status', 'status')], rows: terms }] : [], note: q.length ? 'Compare totals only where every vendor has quoted the same items.' : '' };
  } },
  'purchase-summary': { title: 'Vendor-wise purchases', dept: 'purchase', roles: ['purchase', 'accounts'], params: ['period'], async run(p) {
    const rows = await db.query(`select v.id,v.name,v.category,count(distinct x.i) bills,sum(x.v) amount from (select vendor_id,id i,taxable v from purchase_invoices where status='Posted' and date between $1 and $2 union all select vendor_id,null,case type when 'Debit Note' then -taxable else taxable end from purchase_notes where status='Posted' and date between $1 and $2) x join vendors v on v.id=x.vendor_id group by v.id,v.name,v.category order by amount desc`, [p.from, p.to]);
    return { sections: [{ columns: [c('name', 'Vendor'), c('category', 'Category'), c('bills', 'Bills', 'num'), c('amount', 'Purchases before GST', 'inr')], rows: withTotal(rows.map((r) => ({ ...r, _to: `/m/purchase_invoices?f_vendor_id=${r.id}&from=${p.from}&to=${p.to}` })), 'name', ['bills', 'amount']) }] };
  } },
  // ---- Quality
  'quality-summary': { title: 'Inspection and rejection summary', dept: 'quality', roles: ['quality', 'production', 'operations'], params: ['period'], async run(p) {
    const rows = await db.query(`select type,count(*) n,sum(qty_inspected) inspected,sum(qty_accepted) accepted,sum(qty_rework) rework,sum(qty_rejected) rejected from inspections where result<>'Pending' and date between $1 and $2 group by type order by type`, [p.from, p.to]);
    const f = (r) => ({ ...r, rate: r.inspected ? r2((100 * (r.rework + r.rejected)) / r.inspected) : 0 });
    return { sections: [{ columns: [c('type', 'Inspection'), c('n', 'Reports', 'num'), c('inspected', 'Inspected', 'num'), c('accepted', 'Accepted', 'num'), c('rework', 'Rework', 'num'), c('rejected', 'Rejected', 'num'), c('rate', 'Rejection and rework', 'pct')], rows: rows.map((r) => ({ ...f(r), _to: `/m/inspections?f_type=${encodeURIComponent(r.type)}&from=${p.from}&to=${p.to}` })) }] };
  } },
  'missing-documents': { title: 'Quality documents missing', dept: 'quality', roles: ['quality', 'production', 'operations'], params: [], async run() {
    const rows = await db.query(`select p.id,p.no,cu.name customer,p.po_no,string_agg(d.type,', ' order by d.type) missing,count(*) n from v_missing_docs d join production_orders p on p.id=d.production_order_id join customers cu on cu.id=p.customer_id group by p.id,p.no,cu.name,p.po_no order by p.id`);
    return { sections: [{ columns: [c('no', 'Production order'), c('customer', 'Customer'), c('po_no', 'Customer PO'), c('n', 'Missing', 'num'), c('missing', 'Documents')], rows: rows.map((r) => ({ ...r, _to: rec('production_orders', r.id) })) }], note: 'Lists orders that have passed quality inspection but lack a required document.' };
  } },
  // ---- HR
  'employee-performance': { title: 'Employee performance', dept: 'hr', roles: ['hr'], params: ['period'], async run(p) {
    const rows = await db.query(`select e.id,e.name,e.department,e.designation,
      (select count(*) from tasks t where t.assigned_to=e.id and t.due_date between $1 and $2) assigned,(select count(*) from tasks t where t.assigned_to=e.id and t.status='Completed' and t.due_date between $1 and $2) done,(select count(*) from tasks t where t.assigned_to=e.id and t.status='Completed' and t.completed_on<=t.due_date and t.due_date between $1 and $2) ontime,(select count(*) from tasks t where t.assigned_to=e.id and t.status<>'Completed' and t.due_date<app_today() and t.due_date between $1 and $2) overdue,
      (select count(*) from production_stages s where s.assigned_to=e.id and s.status='Completed' and s.completion_date between $1 and $2) stages,
      (select round(100.0*sum(case a.status when 'Present' then 1 when 'Half Day' then 0.5 else 0 end)/nullif(count(*) filter (where a.status not in ('Weekly Off','Holiday')),0),1) from attendance a where a.employee_id=e.id and a.date between $1 and $2) attendance from employees e where e.status<>'Left' order by e.department,e.name`, [p.from, p.to]);
    return { sections: [{ columns: [c('name', 'Employee'), c('department', 'Department'), c('designation', 'Designation'), c('assigned', 'Tasks due', 'num'), c('done', 'Completed', 'num'), c('ontime_pct', 'On time', 'pct'), c('overdue', 'Overdue', 'num'), c('stages', 'Stages completed', 'num'), c('attendance', 'Attendance', 'pct')], rows: rows.map((r) => ({ ...r, ontime_pct: r.assigned ? r2((100 * r.ontime) / r.assigned) : null, _to: `/m/tasks?f_assigned_to=${r.id}&from=${p.from}&to=${p.to}` })) }], note: 'On time is the share of tasks due in the period that were completed by their due date.' };
  } },
  'department-productivity': { title: 'Department-wise productivity', dept: 'hr', roles: ['hr'], params: ['period'], async run(p) {
    const rows = await db.query(`select department,count(*) due,count(*) filter (where status='Completed') done,count(*) filter (where status='Completed' and completed_on<=due_date) ontime,count(*) filter (where status<>'Completed' and due_date<app_today()) overdue from tasks where due_date between $1 and $2 group by department order by department`, [p.from, p.to]);
    return { sections: [{ columns: [c('department', 'Department'), c('due', 'Tasks due', 'num'), c('done', 'Completed', 'num'), c('completion', 'Completion', 'pct'), c('rate', 'On time', 'pct'), c('overdue', 'Overdue', 'num')], rows: rows.map((r) => ({ ...r, completion: r2((100 * r.done) / r.due), rate: r2((100 * r.ontime) / r.due), _to: `/m/tasks?f_department=${encodeURIComponent(r.department)}&from=${p.from}&to=${p.to}` })) }] };
  } },
  'attendance-summary': { title: 'Attendance summary', dept: 'hr', roles: ['hr', 'accounts'], params: ['period'], async run(p) {
    const rows = await db.query(`select e.id,e.code,e.name,e.department,count(*) filter (where a.status='Present') present,count(*) filter (where a.status='Half Day') half,count(*) filter (where a.status='On Leave') leave,count(*) filter (where a.status='Absent') absent,count(*) filter (where a.status in ('Weekly Off','Holiday')) off,coalesce(sum(a.overtime_hours),0) ot from employees e left join attendance a on a.employee_id=e.id and a.date between $1 and $2 where e.status<>'Left' group by e.id order by e.name`, [p.from, p.to]);
    return { sections: [{ columns: [c('code', 'Code'), c('name', 'Employee'), c('department', 'Department'), c('present', 'Present', 'num'), c('half', 'Half days', 'num'), c('leave', 'Leave', 'num'), c('absent', 'Absent', 'num'), c('off', 'Off days', 'num'), c('ot', 'Overtime (hrs)', 'num')], rows: rows.map((r) => ({ ...r, _to: `/m/attendance?f_employee_id=${r.id}&from=${p.from}&to=${p.to}` })) }] };
  } },
};

async function outstanding(kind) {
  const ar = kind === 'customer', t = ar ? 'customers' : 'vendors', f = `${kind}_id`, acc = ar ? '1100' : '2000', sg = ar ? 'debit-credit' : 'credit-debit';
  const rows = await db.query(`with d as (select ${f} pid, ${bucketSql('x.due_date')} b, x.open from ${ar ? openInvoices : openBills} x where x.open>0.005)
    select p.id, p.name, coalesce((select sum(${sg}) from gl_entries g where g.account='${acc}' and g.${f}=p.id),0) ledger, ${BUCKETS.map((_, i) => `coalesce((select sum(open) from d where d.pid=p.id and d.b=${i}),0) b${i}`).join(', ')} from ${t} p order by ledger desc`);
  const out = rows.map((r) => ({ ...r, un: r2(r.ledger - r.b0 - r.b1 - r.b2 - r.b3 - r.b4), _to: `/r/${kind}-ledger?${f}=${r.id}` })).filter((r) => r.ledger || r.b0 + r.b1 + r.b2 + r.b3 + r.b4);
  return { sections: [{ columns: [c('name', ar ? 'Customer' : 'Vendor'), ...BUCKETS.map((b, i) => c(`b${i}`, b, 'inr')), c('un', 'Advances and unallocated', 'inr'), c('ledger', 'Net outstanding', 'inr')], rows: withTotal(out, 'name', ['b0', 'b1', 'b2', 'b3', 'b4', 'un', 'ledger']) }], note: 'As of today. Aged by days past the due date.' };
}
const max = (a, b) => (a > b ? a : b), min = (a, b) => (a < b ? a : b);
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + 1;
export const monthName = (m) => new Date(m.slice(0, 7) + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export const canReport = (user, r) => user.role === 'director' || r.roles.includes(user.role);
export async function runReport(user, key, q) {
  const r = Object.hasOwn(REPORTS, key) ? REPORTS[key] : null;
  if (!r) throw new AppError('Report not found.', 404);
  if (!canReport(user, r)) throw new AppError('Your role does not have access to this report.', 403);
  const d = (v, def) => { if (!v) return def; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new AppError('Enter a valid date.'); return v; };
  const p = { from: d(q.from, fyStart()), to: d(q.to, today()) };
  if (r.params.includes('month')) { p.from = monthStart(d(q.from, monthStart())); p.to = monthEnd(p.from); }
  if (p.from > p.to) throw new AppError('The start date must be before the end date.');
  for (const k of ['customer_id', 'vendor_id', 'bank_account_id', 'requisition_id']) if (q[k]) { p[k] = Number(q[k]); if (!Number.isInteger(p[k])) throw new AppError('Choose a valid record.'); }
  if (q.account) p.account = String(q.account);
  const base = { key, title: r.title, params: r.params, from: p.from, to: p.to };
  if (r.need && !p[r.need]) return { ...base, needs: r.need, sections: [] };
  return { ...base, ...(await r.run(p, user)) };
}
export { addMonths };
