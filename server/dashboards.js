// Department and director dashboards. Counts use the same presets as the lists they link to,
// so a tile and the records behind it always agree.
import { db, today, monthStart, monthEnd, addMonths, AppError } from './db.js';
import { count } from './crud.js';
import { ENTITIES, STAGES, ORDER_STAGES, can } from './entities.js';
import { pnl, position, monthlyTrend, ageing, months } from './finance.js';
import { monthName, REPORTS, canReport } from './reports.js';
import { r2 } from './gst.js';

const DASH = {
  director: { title: 'Management overview', roles: [] },
  production: { title: 'Production', roles: ['production', 'operations', 'quality'] },
  operations: { title: 'Operations', roles: ['operations', 'sales', 'production'] },
  accounts: { title: 'Accounts and finance', roles: ['accounts'] },
  sales: { title: 'Sales and CRM', roles: ['sales', 'operations'] },
  purchase: { title: 'Purchase', roles: ['purchase', 'accounts'] },
  inventory: { title: 'Inventory and stores', roles: ['purchase', 'accounts'] },
  quality: { title: 'Quality control', roles: ['quality', 'production', 'operations'] },
  dispatch: { title: 'Dispatch and logistics', roles: ['operations', 'accounts'] },
  hr: { title: 'Human resources', roles: ['hr'] },
};
export const dashboardsFor = (user) => Object.entries(DASH).filter(([, d]) => user.role === 'director' || d.roles.includes(user.role)).map(([key, d]) => ({ key, title: d.title }));

const v = async (sql, p) => Object.values((await db.one(sql, p)) || { v: 0 })[0] ?? 0;
const pct = (a, b) => (b ? r2((100 * a) / b) : null);
const kpi = (label, value, fmt = 'num', o = {}) => ({ label, value, fmt, ...o });

export async function dashboard(user, key, q) {
  const d = Object.hasOwn(DASH, key) ? DASH[key] : null;
  if (!d) throw new AppError('Dashboard not found.', 404);
  if (user.role !== 'director' && !d.roles.includes(user.role)) throw new AppError('Your role does not have access to this dashboard.', 403);
  const ok = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '') && !Number.isNaN(Date.parse(x));
  const p = { from: ok(q.from) ? q.from : monthStart(), to: ok(q.to) ? q.to : today() };
  const n = (e, preset, o = {}) => ({ then: (res, rej) => count(user, e, preset, o.period ? p : {}).then((val) => kpi(o.label || ENTITIES[e].presets?.[preset]?.[0] || ENTITIES[e].label, val, 'num', { to: `/m/${e}?${new URLSearchParams({ ...(preset ? { preset } : {}), ...(o.period ? p : {}) })}`, tone: o.bad && val > 0 ? o.bad : undefined })).then(res, rej) });
  const out = await BUILD[key]({ user, p, n, range: `from=${p.from}&to=${p.to}` });
  // Remove drill-down links to pages this role cannot open.
  const open = (to) => { const [, kind, name] = to.split(/[/?]/); return kind === 'm' ? can(user, name, 'r') : canReport(user, REPORTS[name]); };
  const strip = (o, k) => { if (o[k] && !open(o[k])) delete o[k]; };
  for (const g of out.groups) for (const x of g.kpis) strip(x, 'to');
  for (const ch of out.charts) for (const x of ch.data) strip(x, '_to');
  for (const t of out.tables) { strip(t, 'to'); for (const x of t.rows) strip(x, '_to'); }
  return { key, title: d.title, ...p, groups: out.groups, charts: out.charts, tables: out.tables, note: out.note };
}

// ---- shared pieces ---------------------------------------------------------------------
async function outputByMonth(to) {
  const start = addMonths(monthStart(to), -11);
  const rows = await db.query(`select to_char(date,'YYYY-MM') m, sum(qty_good) good, sum(qty_rejected+qty_rework) bad from production_output where date>=$1 and date<=$2 group by 1`, [start, to]);
  const t = await db.query(`select to_char(month,'YYYY-MM') m, target_qty from production_targets where month>=$1`, [start]);
  return months(start, 12).map((m) => ({ label: monthName(m), good: rows.find((r) => r.m === m)?.good || 0, bad: rows.find((r) => r.m === m)?.bad || 0, target: t.find((r) => r.m === m)?.target_qty ?? null, _to: `/m/production_output?from=${m}-01&to=${monthEnd(m + '-01')}` }));
}
const outputTotals = (p) => db.one(`select coalesce(sum(qty_good),0) good, coalesce(sum(qty_rejected),0) rej, coalesce(sum(qty_rework),0) rew from production_output where date between $1 and $2`, [p.from, p.to]);
async function deliveryByMonth(to) {
  const start = addMonths(monthStart(to), -11);
  const rows = await db.query(`select to_char(delivered_on,'YYYY-MM') m, count(*) filter (where delivered_on<=deadline) ontime, count(*) filter (where delivered_on>deadline) late from customer_orders where stage='Delivered' and delivered_on>=$1 group by 1`, [start]);
  return months(start, 12).map((m) => { const r = rows.find((x) => x.m === m); return { label: monthName(m), ontime: r?.ontime || 0, late: r?.late || 0 }; });
}
const deliveryRate = async (p) => { const r = await db.one(`select count(*) n, count(*) filter (where delivered_on<=deadline) ok from customer_orders where stage='Delivered' and delivered_on between $1 and $2`, [p.from, p.to]); return kpi('Delivered on time', pct(r.ok, r.n), 'pct', { sub: `${r.ok} of ${r.n} orders`, to: `/r/delivery-performance?from=${p.from}&to=${p.to}` }); };
async function deptPerformance(p) {
  const rows = await db.query(`select department label, count(*) n, count(*) filter (where status='Completed' and completed_on<=due_date) ok from tasks where due_date between $1 and least($2::date, app_today()) group by 1 order by 1`, [p.from, p.to]);
  return rows.map((r) => ({ label: r.label, value: pct(r.ok, r.n), _to: `/m/tasks?f_department=${encodeURIComponent(r.label)}&from=${p.from}&to=${p.to}` })).sort((a, b) => b.value - a.value);
}
const ageChart = async (kind, title) => ({ type: 'bar', title, fmt: 'inr', series: [{ key: 'amount', label: 'Outstanding' }], data: (await ageing(kind)).map((x) => ({ ...x, _to: `/r/${kind === 'ar' ? 'customer' : 'vendor'}-outstanding` })) });
async function expenseChart(p) {
  const x = await pnl(p.from, p.to);
  const rows = x.rows.filter((r) => r.type === 'Expense' && r.amount > 0).sort((a, b) => b.amount - a.amount);
  const top = rows.slice(0, 7).map((r) => ({ label: r.name, value: r.amount, _to: `/r/general-ledger?account=${r.code}&from=${p.from}&to=${p.to}` }));
  if (rows.length > 7) top.push({ label: 'All others', value: r2(rows.slice(7).reduce((a, r) => a + r.amount, 0)), _to: `/r/expense-analysis?from=${p.from}&to=${p.to}` });
  return { type: 'hbar', title: 'Expense breakdown', fmt: 'inr', series: [{ key: 'value', label: 'Amount' }], data: top };
}
const customerChart = async (p) => ({ type: 'hbar', title: 'Revenue by customer', fmt: 'inr', series: [{ key: 'value', label: 'Sales before GST' }], data: (await db.query(`select cu.id, cu.name label, sum(i.taxable) value from sales_invoices i join customers cu on cu.id=i.customer_id where i.status='Posted' and i.date between $1 and $2 group by cu.id,cu.name order by value desc limit 8`, [p.from, p.to])).map((r) => ({ ...r, _to: `/m/sales_invoices?preset=posted&f_customer_id=${r.id}&from=${p.from}&to=${p.to}` })) });
const trendData = async (to) => (await monthlyTrend(to)).map((r) => ({ ...r, label: monthName(r.month), _to: `/r/profit-loss?from=${r.month}-01&to=${new Date(Date.parse(addMonths(r.month + '-01', 1)) - 864e5).toISOString().slice(0, 10)}` }));
const purchases = (p) => v(`select coalesce(sum(taxable),0) from purchase_invoices where status='Posted' and date between $1 and $2`, [p.from, p.to]);
const table = (title, to, columns, rows) => ({ title, to, columns, rows });
const c = (key, label, fmt) => ({ key, label, fmt });

const BUILD = {
  async director({ p, n, range }) {
    const [x, pos, out, trend, prod] = [await pnl(p.from, p.to), await position(p.to), await outputTotals(p), await trendData(p.to), await outputByMonth(p.to)];
    const pipeline = await v(`select coalesce(sum(estimated_value),0) from enquiries where stage not in ('Won','Lost')`);
    const conv = await db.one(`select count(*) filter (where stage='Won') w, count(*) n from enquiries where stage in ('Won','Lost') and closed_on between $1 and $2`, [p.from, p.to]);
    const fg = await v(`select coalesce(sum(s.value),0) from v_stock s join items i on i.id=s.item_id where i.category='Finished Goods'`);
    const late = await db.query(`select o.id,o.no,cu.name customer,o.stage,o.deadline,app_today()-o.deadline late,o.delay_reason from customer_orders o join customers cu on cu.id=o.customer_id where o.stage not in ('Dispatched','Delivered','Cancelled') and o.deadline<app_today()+8 order by o.deadline limit 8`);
    return {
      groups: [
        { title: 'Accounts', kpis: [
          kpi('Revenue', x.revenue, 'inr', { to: `/m/sales_invoices?preset=posted&${range}` }), kpi('Expenses', x.expenses, 'inr', { to: `/r/expense-analysis?${range}` }), kpi('Gross profit', x.gross, 'inr', { sub: x.revenue ? `${pct(x.gross, x.revenue)}% of revenue` : '', to: `/r/profit-loss?${range}`, tone: x.gross < 0 ? 'bad' : undefined }), kpi('Net profit', x.net, 'inr', { sub: x.revenue ? `${pct(x.net, x.revenue)}% of revenue` : '', to: `/r/profit-loss?${range}`, tone: x.net < 0 ? 'bad' : undefined }),
          kpi('Customer outstanding', pos.receivable, 'inr', { to: '/r/customer-outstanding' }), kpi('Vendor outstanding', pos.payable, 'inr', { to: '/r/vendor-outstanding' }), kpi('Bank balance', pos.bank, 'inr', { to: `/r/cash-flow?${range}` }), kpi('Cash balance', pos.cash, 'inr', { to: `/r/cash-flow?${range}` })] },
        { title: 'Production', kpis: [await n('production_orders', undefined, { label: 'Total orders' }), await n('production_orders', 'completed'), await n('production_orders', 'delayed', { bad: 'bad' }), await n('production_orders', 'wip', { label: 'Work in progress' })] },
        { title: 'Operations', kpis: [await n('customer_orders', 'active', { label: 'Active orders' }), await n('customer_orders', 'inspection'), await n('customer_orders', 'ready', { label: 'Awaiting dispatch' }), await deliveryRate(p)] },
        { title: 'Inventory', kpis: [kpi('Inventory value', pos.stock, 'inr', { to: '/r/stock-valuation', sub: 'Excludes work in progress' }), await n('items', 'low', { bad: 'warn' }), await n('production_materials', 'short', { label: 'Material shortages', bad: 'bad' }), kpi('Finished goods', fg, 'inr', { to: '/m/items?preset=fg' })] },
        { title: 'Sales', kpis: [kpi('Orders booked', await v(`select coalesce(sum(order_value),0) from customer_orders where stage<>'Cancelled' and po_date between $1 and $2`, [p.from, p.to]), 'inr', { to: `/m/customer_orders?${range}` }), kpi('Sales pipeline', pipeline, 'inr', { to: '/m/enquiries?preset=open' }), await n('enquiries', undefined, { label: 'New enquiries', period: true }), kpi('Order conversion', pct(conv.w, conv.n), 'pct', { sub: `${conv.w} won of ${conv.n} closed`, to: `/r/sales-engineers?${range}` })] },
      ],
      charts: [
        { type: 'bar', title: 'Revenue by month', fmt: 'inr', series: [{ key: 'revenue', label: 'Revenue' }], data: trend },
        { type: 'line', title: 'Profit by month', fmt: 'inr', series: [{ key: 'gross', label: 'Gross profit' }, { key: 'net', label: 'Net profit' }], data: trend },
        { type: 'bar', title: 'Production against target', fmt: 'num', series: [{ key: 'good', label: 'Good output' }], target: { key: 'target', label: 'Target' }, data: prod },
        { type: 'bar', stacked: true, title: 'Order delivery performance', fmt: 'num', series: [{ key: 'ontime', label: 'On time' }, { key: 'late', label: 'Late' }], data: await deliveryByMonth(p.to) },
        await ageChart('ar', 'Receivables ageing'), await customerChart(p), await expenseChart(p),
        { type: 'hbar', title: 'Tasks completed on time by department', fmt: 'pct', series: [{ key: 'value', label: 'On time' }], data: await deptPerformance(p) },
      ],
      tables: [table('Orders needing attention', '/m/customer_orders?preset=overdue', [c('no', 'Order'), c('customer', 'Customer'), c('stage', 'Stage', 'status'), c('deadline', 'Deadline', 'date'), c('late', 'Days late', 'late'), c('delay_reason', 'Delay reason')], late.map((r) => ({ ...r, _to: `/m/customer_orders/${r.id}` })))],
      note: out.good + out.rej + out.rew ? undefined : 'No production output is recorded for this period.',
    };
  },

  async production({ p, n, range }) {
    const o = await outputTotals(p), t = await db.one(`select sum(target_qty) t from production_targets where month between $1 and $2`, [monthStart(p.from), p.to]);
    const todayQty = await v(`select coalesce(sum(qty_good),0) from production_output where date=app_today()`);
    const byStage = await db.query(`select seq, count(*) n, count(*) filter (where p.expected_completion<app_today()) late from v_current_stage v join production_orders p on p.id=v.production_order_id group by seq`);
    const daily = await db.query(`select to_char(d,'DD Mon') label, coalesce((select sum(qty_good) from production_output o where o.date=d::date),0) good, coalesce((select sum(qty_rejected+qty_rework) from production_output o where o.date=d::date),0) bad, d::date::text dt from generate_series($1::date-13,$1::date,interval '1 day') d`, [p.to]);
    const late = await db.query(`select p.id,p.no,cu.name customer,p.description,v.stage,e.name assigned,p.expected_completion,app_today()-p.expected_completion late from production_orders p join customers cu on cu.id=p.customer_id left join v_current_stage v on v.production_order_id=p.id left join employees e on e.id=v.assigned_to where p.status not in ('Completed','Cancelled') order by p.expected_completion limit 10`);
    return {
      groups: [{ kpis: [await n('production_orders', 'active', { label: 'Active orders' }), await n('production_orders', 'completed'), await n('production_orders', 'pending'), await n('production_orders', 'wip', { label: 'Work in progress' }), await n('production_orders', 'delayed', { bad: 'bad' }), await n('production_materials', 'short', { label: 'Material shortages', bad: 'bad' }),
        kpi('Output today', todayQty, 'num', { to: `/m/production_output?from=${today()}&to=${today()}` }), kpi('Output in period', o.good, 'num', { to: `/r/production-output?${range}` }), kpi('Production efficiency', pct(o.good, t.t), 'pct', { sub: t.t ? `${o.good} of ${t.t} targeted` : 'No target set', to: '/m/production_targets' }), kpi('Rejection and rework', pct(o.rej + o.rew, o.good + o.rej + o.rew), 'pct', { sub: `${o.rej} rejected, ${o.rew} rework`, to: `/r/production-output?${range}` })] }],
      charts: [
        { type: 'hbar', wide: true, title: 'Where production orders are pending', fmt: 'num', series: [{ key: 'n', label: 'Orders' }], data: STAGES.map((s, i) => ({ label: s, n: byStage.find((b) => b.seq === i + 1)?.n || 0, _to: '/r/production-status' })) },
        { type: 'bar', stacked: true, title: 'Daily output, last 14 days', fmt: 'num', series: [{ key: 'good', label: 'Good' }, { key: 'bad', label: 'Rejected or rework' }], data: daily.map((d) => ({ ...d, _to: `/m/production_output?from=${d.dt}&to=${d.dt}` })) },
        { type: 'bar', title: 'Monthly output against target', fmt: 'num', series: [{ key: 'good', label: 'Good output' }], target: { key: 'target', label: 'Target' }, data: await outputByMonth(p.to) },
      ],
      tables: [table('Open production orders by due date', '/m/production_orders?preset=active', [c('no', 'Order'), c('customer', 'Customer'), c('description', 'Product'), c('stage', 'Pending at'), c('assigned', 'Assigned to'), c('expected_completion', 'Expected', 'date'), c('late', 'Days late', 'late')], late.map((r) => ({ ...r, _to: `/m/production_orders/${r.id}` })))],
    };
  },

  async operations({ p, n }) {
    const st = await db.query('select stage, count(*) n from customer_orders group by stage');
    const next = await db.query(`select o.id,o.no,cu.name customer,o.next_action,o.next_action_date,o.deadline,e.name responsible,o.stage,app_today()-o.deadline late from customer_orders o join customers cu on cu.id=o.customer_id left join employees e on e.id=o.responsible_id where o.stage not in ('Dispatched','Delivered','Cancelled') order by o.deadline limit 12`);
    const funnel = await db.one(`select (select count(*) from enquiries where date between $1 and $2) enq, (select count(*) from enquiries where rfq_received_on between $1 and $2) rfq, (select count(*) from quotations where submitted_on between $1 and $2) qt, (select count(*) from customer_orders where po_date between $1 and $2) po, (select count(*) from customer_orders where confirmed_on between $1 and $2) conf, (select count(*) from customer_orders where delivered_on between $1 and $2) del`, [p.from, p.to]);
    return {
      groups: [{ kpis: [await n('customer_orders', undefined, { label: 'Total orders received' }), await n('customer_orders', 'executing'), await n('customer_orders', 'advance', { bad: 'warn' }), await n('customer_orders', 'materials', { bad: 'warn' }), await n('customer_orders', 'inspection'), await n('customer_orders', 'ready'), await n('customer_orders', 'overdue', { bad: 'bad' }), await n('customer_orders', 'due_soon', { bad: 'warn' }), await n('customer_orders', 'delivered'), await deliveryRate(p)] }],
      charts: [
        { type: 'hbar', title: 'Orders by stage', fmt: 'num', series: [{ key: 'n', label: 'Orders' }], data: ORDER_STAGES.map((s) => ({ label: s, n: st.find((x) => x.stage === s)?.n || 0, _to: `/m/customer_orders?f_stage=${encodeURIComponent(s)}` })) },
        { type: 'hbar', title: 'Order cycle in this period', fmt: 'num', series: [{ key: 'n', label: 'Count' }], data: [['Enquiries', funnel.enq], ['RFQs received', funnel.rfq], ['Quotations submitted', funnel.qt], ['Purchase orders received', funnel.po], ['Orders confirmed', funnel.conf], ['Orders delivered', funnel.del]].map(([label, x]) => ({ label, n: x })) },
        { type: 'bar', stacked: true, title: 'Delivery performance', fmt: 'num', series: [{ key: 'ontime', label: 'On time' }, { key: 'late', label: 'Late' }], data: await deliveryByMonth(p.to) },
      ],
      tables: [table('Open orders by deadline', '/m/customer_orders?preset=active', [c('no', 'Order'), c('customer', 'Customer'), c('stage', 'Stage', 'status'), c('deadline', 'Deadline', 'date'), c('late', 'Days late', 'late'), c('responsible', 'Responsible'), c('next_action', 'Next action'), c('next_action_date', 'On', 'date')], next.map((r) => ({ ...r, _to: `/m/customer_orders/${r.id}` })))],
    };
  },

  async accounts({ p, n, range }) {
    const x = await pnl(p.from, p.to), pos = await position(p.to), trend = await trendData(p.to), buy = await purchases(p);
    const sp = await db.query(`select to_char(date,'YYYY-MM') m, sum(taxable) v from purchase_invoices where status='Posted' and date>=$1 group by 1`, [addMonths(monthStart(p.to), -11)]);
    const due = await db.query(`select * from (select 'Receivable' kind, i.id, i.no, cu.name party, i.due_date, i.total - coalesce((select sum(a.amount) from receipts_lines a join receipts r on r.id=a.parent_id and r.status='Posted' where a.invoice_id=i.id),0) - coalesce((select sum(case type when 'Credit Note' then total else -total end) from sales_notes n where n.invoice_id=i.id and n.status='Posted'),0) open from sales_invoices i join customers cu on cu.id=i.customer_id where i.status='Posted') q where open>0.005 and due_date<app_today() order by due_date limit 8`);
    const pay = await db.query(`select * from (select b.id, b.no, v.name party, b.due_date, b.total - coalesce((select sum(a.amount) from vendor_payments_lines a join vendor_payments r on r.id=a.parent_id and r.status='Posted' where a.bill_id=b.id),0) - coalesce((select sum(case type when 'Debit Note' then total else -total end) from purchase_notes n where n.bill_id=b.id and n.status='Posted'),0) open from purchase_invoices b join vendors v on v.id=b.vendor_id where b.status='Posted') q where open>0.005 order by due_date limit 8`);
    const cols = [c('no', 'Document'), c('party', 'Party'), c('due_date', 'Due', 'date'), c('open', 'Outstanding', 'inr')];
    return {
      groups: [
        { title: 'Performance', kpis: [kpi('Total sales', x.revenue, 'inr', { sub: 'Before GST', to: `/m/sales_invoices?preset=posted&${range}` }), kpi('Total purchases', buy, 'inr', { sub: 'Before GST', to: `/r/purchase-summary?${range}` }), kpi('Gross profit', x.gross, 'inr', { to: `/r/profit-loss?${range}`, tone: x.gross < 0 ? 'bad' : undefined }), kpi('Net profit', x.net, 'inr', { to: `/r/profit-loss?${range}`, tone: x.net < 0 ? 'bad' : undefined }), kpi('Expenses', x.expenses, 'inr', { sub: 'Including cost of goods', to: `/r/expense-analysis?${range}` })] },
        { title: 'Position', kpis: [kpi('Outstanding receivables', pos.receivable, 'inr', { to: '/r/customer-outstanding' }), kpi('Outstanding payables', pos.payable, 'inr', { to: '/r/vendor-outstanding' }), kpi('Bank balance', pos.bank, 'inr', { to: '/m/bank_accounts' }), kpi('Cash balance', pos.cash, 'inr', { to: '/m/bank_accounts' }), kpi('GST payable', pos.gstPayable, 'inr', { sub: 'After input credit', to: '/r/gstr-3b' }), kpi('Working capital', pos.workingCapital, 'inr', { to: '/r/balance-sheet' })] },
        { title: 'Needs action', kpis: [await n('sales_invoices', 'draft', { label: 'Invoices to post' }), await n('sales_invoices', 'overdue', { label: 'Overdue invoices', bad: 'bad' }), await n('receipts', 'advance', { label: 'Receipts to allocate' }), await n('purchase_invoices', 'draft', { label: 'Vendor bills pending' }), await n('purchase_invoices', 'overdue', { label: 'Vendor bills overdue', bad: 'bad' }), await n('expenses', 'pending', { label: 'Expenses for approval' })] },
      ],
      charts: [
        { type: 'bar', title: 'Sales and purchases', fmt: 'inr', series: [{ key: 'revenue', label: 'Sales' }, { key: 'purchases', label: 'Purchases' }], data: trend.map((t) => ({ ...t, purchases: sp.find((s) => s.m === t.month)?.v || 0 })) },
        { type: 'line', title: 'Profit by month', fmt: 'inr', series: [{ key: 'gross', label: 'Gross profit' }, { key: 'net', label: 'Net profit' }], data: trend },
        await ageChart('ar', 'Receivables ageing'), await ageChart('ap', 'Payables ageing'), await expenseChart(p), await customerChart(p),
      ],
      tables: [table('Overdue from customers', '/m/sales_invoices?preset=overdue', cols, due.map((r) => ({ ...r, _to: `/m/sales_invoices/${r.id}` }))), table('Next vendor payments', '/m/purchase_invoices?preset=unpaid', cols, pay.map((r) => ({ ...r, _to: `/m/purchase_invoices/${r.id}` })))],
    };
  },

  async sales({ p, n, range }) {
    const conv = await db.one(`select count(*) filter (where stage='Won') w, count(*) n from enquiries where stage in ('Won','Lost') and closed_on between $1 and $2`, [p.from, p.to]);
    const start = addMonths(monthStart(p.to), -11);
    const wl = await db.query(`select to_char(closed_on,'YYYY-MM') m, count(*) filter (where stage='Won') won, count(*) filter (where stage='Lost') lost from enquiries where closed_on>=$1 group by 1`, [start]);
    const book = await db.query(`select to_char(po_date,'YYYY-MM') m, sum(order_value) v from customer_orders where stage<>'Cancelled' and po_date>=$1 group by 1`, [start]);
    const pipe = await db.query(`select stage label, sum(estimated_value) value from enquiries where stage not in ('Won','Lost') group by 1`);
    const eng = await db.query(`select e.id, e.name label, sum(o.order_value) value from customer_orders o join quotations q on q.id=o.quotation_id join employees e on e.id=q.sales_engineer_id where o.po_date between $1 and $2 and o.stage<>'Cancelled' group by e.id,e.name order by value desc`, [p.from, p.to]);
    const fu = await db.query(`select f.id,f.date,coalesce(cu.name,e.prospect_name) party,f.subject,f.mode,o.name as owner from follow_ups f left join customers cu on cu.id=f.customer_id left join enquiries e on e.id=f.enquiry_id left join employees o on o.id=f.owner_id where f.status='Planned' order by f.date limit 8`);
    const td = await db.query(`select id,tender_id,portal,buyer,value,closing_date,emd_status,bid_status from tenders where result='Awaited' and (bid_status='Submitted' or closing_date>=app_today()) order by closing_date limit 8`);
    return {
      groups: [{ kpis: [await n('enquiries', undefined, { label: 'New enquiries', period: true }), await n('enquiries', 'rfq', { period: true }), await n('quotations', 'submitted', { label: 'Quotations awaiting decision' }), await n('enquiries', 'to_quote', { label: 'Quotations pending', bad: 'warn' }), await n('enquiries', 'won', { label: 'Orders won' }), await n('enquiries', 'lost', { label: 'Orders lost' }), kpi('Conversion rate', pct(conv.w, conv.n), 'pct', { sub: `${conv.w} won of ${conv.n} closed`, to: `/r/sales-engineers?${range}` }), kpi('Sales pipeline', await v(`select coalesce(sum(estimated_value),0) from enquiries where stage not in ('Won','Lost')`), 'inr', { to: '/m/enquiries?preset=open' }), await n('follow_ups', 'due', { label: 'Follow-ups due', bad: 'warn' }), await n('tenders', 'open', { label: 'Tenders open to bid' })] }],
      charts: [
        { type: 'bar', title: 'Orders booked by month', fmt: 'inr', series: [{ key: 'v', label: 'Order value' }], data: months(start, 12).map((m) => ({ label: monthName(m), v: book.find((b) => b.m === m)?.v || 0, _to: `/m/customer_orders?from=${m}-01&to=${monthEnd(m + '-01')}` })) },
        { type: 'bar', stacked: true, title: 'Enquiries won and lost', fmt: 'num', series: [{ key: 'won', label: 'Won' }, { key: 'lost', label: 'Lost' }], data: months(start, 12).map((m) => ({ label: monthName(m), won: wl.find((b) => b.m === m)?.won || 0, lost: wl.find((b) => b.m === m)?.lost || 0 })) },
        { type: 'hbar', title: 'Pipeline by stage', fmt: 'inr', series: [{ key: 'value', label: 'Estimated value' }], data: ['New', 'RFQ Received', 'Quoted', 'Negotiation'].map((s) => ({ label: s, value: pipe.find((x) => x.label === s)?.value || 0, _to: `/m/enquiries?f_stage=${encodeURIComponent(s)}` })) },
        await customerChart(p), { type: 'hbar', title: 'Orders by sales engineer', fmt: 'inr', series: [{ key: 'value', label: 'Order value' }], data: eng.map((e) => ({ ...e, _to: `/r/sales-engineers?${range}` })) },
      ],
      tables: [table('Next follow-ups', '/m/follow_ups?preset=planned', [c('date', 'Date', 'date'), c('party', 'Customer'), c('subject', 'Subject'), c('mode', 'Mode'), c('owner', 'Owner')], fu.map((r) => ({ ...r, _to: `/m/follow_ups/${r.id}` }))), table('Live tenders', '/m/tenders', [c('tender_id', 'Tender'), c('portal', 'Portal'), c('buyer', 'Buyer'), c('value', 'Value', 'inr'), c('closing_date', 'Closes', 'date'), c('emd_status', 'EMD', 'status'), c('bid_status', 'Bid', 'status')], td.map((r) => ({ ...r, _to: `/m/tenders/${r.id}` })))],
    };
  },

  async purchase({ p, n, range }) {
    const start = addMonths(monthStart(p.to), -11);
    const m = await db.query(`select to_char(date,'YYYY-MM') m, sum(taxable) v from purchase_invoices where status='Posted' and date>=$1 group by 1`, [start]);
    const vend = await db.query(`select v.id, v.name label, sum(b.taxable) value from purchase_invoices b join vendors v on v.id=b.vendor_id where b.status='Posted' and b.date between $1 and $2 group by v.id,v.name order by value desc limit 8`, [p.from, p.to]);
    const po = await db.query(`select o.id,o.no,v.name vendor,o.expected_date,o.status,o.approval_status,o.total,app_today()-o.expected_date late from purchase_orders o join vendors v on v.id=o.vendor_id where o.status in ('Open','Partially Received') order by o.expected_date limit 10`);
    const val = await v(`select coalesce(sum(taxable),0) from purchase_orders where status in ('Open','Partially Received')`);
    return {
      groups: [{ kpis: [await n('requisitions', 'open', { label: 'Open requisitions' }), await n('requisitions', 'pending', { label: 'Requisitions for approval' }), await n('purchase_orders', 'open', { label: 'Open purchase orders' }), kpi('Open order value', val, 'inr', { sub: 'Before GST', to: '/m/purchase_orders?preset=open' }), await n('purchase_orders', 'pending', { label: 'POs for approval', bad: 'warn' }), await n('purchase_orders', 'late', { bad: 'bad' }), await n('material_receipts', 'inspect', { label: 'Receipts to inspect' }), await n('material_receipts', 'topost', { label: 'Receipts to post' }), await n('items', 'low', { bad: 'warn' }), kpi('Purchases in period', await purchases(p), 'inr', { to: `/r/purchase-summary?${range}` })] }],
      charts: [{ type: 'bar', title: 'Purchases by month', fmt: 'inr', series: [{ key: 'v', label: 'Purchases before GST' }], data: months(start, 12).map((x) => ({ label: monthName(x), v: m.find((b) => b.m === x)?.v || 0 })) }, { type: 'hbar', title: 'Purchases by vendor', fmt: 'inr', series: [{ key: 'value', label: 'Purchases before GST' }], data: vend.map((r) => ({ ...r, _to: `/r/vendor-ledger?vendor_id=${r.id}&${range}` })) }, await ageChart('ap', 'Supplier payment ageing')],
      tables: [table('Purchase orders awaiting delivery', '/m/purchase_orders?preset=open', [c('no', 'PO'), c('vendor', 'Vendor'), c('total', 'Value', 'inr'), c('expected_date', 'Expected', 'date'), c('late', 'Days late', 'late'), c('status', 'Status', 'status'), c('approval_status', 'Approval', 'status')], po.map((r) => ({ ...r, _to: `/m/purchase_orders/${r.id}` })))],
    };
  },

  async inventory({ p, n }) {
    const cat = await db.query(`select i.category label, sum(s.value) value from v_stock s join items i on i.id=s.item_id group by 1 having sum(s.value)>0 order by value desc`);
    const start = addMonths(monthStart(p.to), -11);
    const mv = await db.query(`select to_char(date,'YYYY-MM') m, coalesce(sum(value) filter (where value>0),0) i, coalesce(-sum(value) filter (where value<0),0) o from stock_movements where date>=$1 and type<>'Opening' group by 1`, [start]);
    const low = await db.query(`select i.id,i.code,i.description,coalesce(s.on_hand,0) on_hand,i.min_stock,i.reorder_level,v.name supplier from items i left join v_stock s on s.item_id=i.id left join vendors v on v.id=i.vendor_id where i.active and i.reorder_level>0 and coalesce(s.on_hand,0)<=i.reorder_level order by coalesce(s.on_hand,0)/i.reorder_level limit 10`);
    const val = await v('select coalesce(sum(value),0) from v_stock'), fg = await v(`select coalesce(sum(s.value),0) from v_stock s join items i on i.id=s.item_id where i.category='Finished Goods'`);
    const pos = await position(p.to);
    return {
      groups: [{ kpis: [kpi('Inventory value', val, 'inr', { to: '/r/stock-valuation' }), kpi('Finished goods', fg, 'inr', { to: '/m/items?preset=fg' }), kpi('Work in progress', pos.wip, 'inr', { sub: 'Material issued to production', to: '/m/stock_movements?f_type=Issue%20to%20Production' }), await n('items', undefined, { label: 'Stock items' }), await n('items', 'low', { bad: 'warn' }), await n('items', 'critical', { bad: 'bad' }), await n('production_materials', 'short', { label: 'Material shortages', bad: 'bad' })] }],
      charts: [{ type: 'hbar', title: 'Stock value by category', fmt: 'inr', series: [{ key: 'value', label: 'Value' }], data: cat.map((r) => ({ ...r, _to: `/m/items?f_category=${encodeURIComponent(r.label)}` })) }, { type: 'bar', title: 'Stock inward and outward', fmt: 'inr', series: [{ key: 'i', label: 'Inward' }, { key: 'o', label: 'Outward' }], data: months(start, 12).map((m) => ({ label: monthName(m), i: mv.find((x) => x.m === m)?.i || 0, o: mv.find((x) => x.m === m)?.o || 0 })) }],
      tables: [table('Reorder now', '/r/reorder', [c('code', 'Item'), c('description', 'Description'), c('on_hand', 'In stock', 'num'), c('min_stock', 'Minimum', 'num'), c('reorder_level', 'Reorder level', 'num'), c('supplier', 'Preferred supplier')], low.map((r) => ({ ...r, _to: `/m/items/${r.id}` })))],
    };
  },

  async quality({ p, n, range }) {
    const t = await db.one(`select coalesce(sum(qty_inspected),0) i, coalesce(sum(qty_accepted),0) a, coalesce(sum(qty_rework),0) w, coalesce(sum(qty_rejected),0) r from inspections where result<>'Pending' and date between $1 and $2`, [p.from, p.to]);
    const ty = await db.query(`select type label, sum(qty_accepted) a, sum(qty_rework) w, sum(qty_rejected) r from inspections where result<>'Pending' and date between $1 and $2 group by 1 order by 1`, [p.from, p.to]);
    const start = addMonths(monthStart(p.to), -11);
    const m = await db.query(`select to_char(date,'YYYY-MM') m, sum(qty_rejected+qty_rework) b, sum(qty_inspected) i from inspections where result<>'Pending' and date>=$1 group by 1`, [start]);
    const tpi = await db.query(`select c.id,c.call_no,c.agency,o.no,c.inspection_date,c.inspector_name,c.status,c.approval from tpi_calls c join customer_orders o on o.id=c.order_id where c.status in ('Scheduled','In Progress','Re-inspection Required') order by c.inspection_date limit 8`);
    const pend = await db.query(`select i.id,i.no,i.type,p.no wo,i.date,e.name inspector from inspections i left join production_orders p on p.id=i.production_order_id left join employees e on e.id=i.inspector_id where i.result='Pending' order by i.date limit 8`);
    return {
      groups: [{ kpis: [await n('inspections', 'pending', { label: 'Inspections pending', bad: 'warn' }), await n('material_receipts', 'inspect', { label: 'Incoming material to inspect', bad: 'warn' }), await n('tpi_calls', 'pending', { label: 'Third-party calls pending' }), await n('tpi_calls', 'reinspect', { bad: 'bad' }), kpi('First-pass acceptance', pct(t.a, t.i), 'pct', { sub: `${t.a} of ${t.i} pieces`, to: `/r/quality-summary?${range}` }), kpi('Rejected', t.r, 'num', { to: `/m/inspections?preset=failed&${range}` }), kpi('Rework', t.w, 'num', { to: `/m/inspections?preset=failed&${range}` }), await n('production_orders', 'docs_missing', { label: 'Orders missing documents', bad: 'bad' }), await n('documents', 'pending', { label: 'Documents for approval' }), await n('calibrations', 'due', { label: 'Calibration due', bad: 'warn' })] }],
      charts: [{ type: 'hbar', stacked: true, title: 'Results by inspection type', fmt: 'num', series: [{ key: 'a', label: 'Accepted' }, { key: 'w', label: 'Rework' }, { key: 'r', label: 'Rejected' }], data: ty.map((x) => ({ ...x, _to: `/m/inspections?f_type=${encodeURIComponent(x.label)}&${range}` })) }, { type: 'line', title: 'Rejection and rework rate', fmt: 'pct', series: [{ key: 'v', label: 'Rejection and rework' }], data: months(start, 12).map((x) => { const r = m.find((y) => y.m === x); return { label: monthName(x), v: r?.i ? pct(r.b, r.i) : null }; }) }],
      tables: [table('Third-party inspection calls', '/m/tpi_calls?preset=pending', [c('call_no', 'Call'), c('agency', 'Agency'), c('no', 'Order'), c('inspection_date', 'Date', 'date'), c('inspector_name', 'Inspector'), c('status', 'Status', 'status')], tpi.map((r) => ({ ...r, _to: `/m/tpi_calls/${r.id}` }))), table('Pending inspections', '/m/inspections?preset=pending', [c('no', 'Inspection'), c('type', 'Type'), c('wo', 'Production order'), c('date', 'Date', 'date'), c('inspector', 'Inspector')], pend.map((r) => ({ ...r, _to: `/m/inspections/${r.id}` })))],
    };
  },

  async dispatch({ p, n }) {
    const start = addMonths(monthStart(p.to), -11);
    const fr = await db.query(`select to_char(dispatch_date,'YYYY-MM') m, sum(freight_charges) f, count(*) n from dispatches where status in ('Dispatched','In Transit','Delivered') and dispatch_date>=$1 group by 1`, [start]);
    const rows = await db.query(`select d.id,d.no,o.no as so,cu.name customer,d.status,d.dispatch_date,d.expected_delivery,d.transporter,d.lr_no,app_today()-d.expected_delivery late from dispatches d join customer_orders o on o.id=d.order_id join customers cu on cu.id=d.customer_id where d.status not in ('Delivered','Cancelled') order by d.expected_delivery limit 12`);
    const ready = await db.query(`select o.id,o.no,cu.name customer,o.deadline,app_today()-o.deadline late from customer_orders o join customers cu on cu.id=o.customer_id where o.stage='Ready for Dispatch' order by o.deadline`);
    return {
      groups: [{ kpis: [await n('customer_orders', 'ready', { label: 'Orders ready for dispatch' }), await n('dispatches', 'pending'), await n('dispatches', 'transit'), await n('dispatches', 'overdue', { bad: 'bad' }), await n('dispatches', 'delivered', { period: true }), await n('dispatches', 'no_pod', { label: 'Proof of delivery missing', bad: 'warn' }), kpi('Freight in period', await v(`select coalesce(sum(freight_charges),0) from dispatches where status in ('Dispatched','In Transit','Delivered') and dispatch_date between $1 and $2`, [p.from, p.to]), 'inr', { to: `/m/dispatches?from=${p.from}&to=${p.to}` }), await deliveryRate(p)] }],
      charts: [{ type: 'bar', title: 'Dispatches by month', fmt: 'num', series: [{ key: 'n', label: 'Dispatches' }], data: months(start, 12).map((m) => ({ label: monthName(m), n: fr.find((x) => x.m === m)?.n || 0 })) }, { type: 'bar', stacked: true, title: 'Delivery against deadline', fmt: 'num', series: [{ key: 'ontime', label: 'On time' }, { key: 'late', label: 'Late' }], data: await deliveryByMonth(p.to) }],
      tables: [table('Dispatches in progress', '/m/dispatches', [c('no', 'Challan'), c('so', 'Order'), c('customer', 'Customer'), c('status', 'Status', 'status'), c('dispatch_date', 'Dispatch', 'date'), c('expected_delivery', 'Expected', 'date'), c('late', 'Days late', 'late'), c('transporter', 'Transporter'), c('lr_no', 'LR no.')], rows.map((r) => ({ ...r, _to: `/m/dispatches/${r.id}` }))), table('Orders ready for dispatch', '/m/customer_orders?preset=ready', [c('no', 'Order'), c('customer', 'Customer'), c('deadline', 'Deadline', 'date'), c('late', 'Days late', 'late')], ready.map((r) => ({ ...r, _to: `/m/customer_orders/${r.id}` })))],
    };
  },

  async hr({ p, n, range }) {
    const d = await db.query(`select department label, count(*) value from employees where status<>'Left' group by 1 order by 2 desc`);
    const a = await db.one(`select count(*) filter (where status='Present') p, count(*) filter (where status='Half Day') h, count(*) filter (where status='On Leave') l, count(*) filter (where status='Absent') x, count(*) n from attendance where date=app_today()`);
    const at = await db.query(`select to_char(d,'DD Mon') label, (select round(100.0*sum(case a.status when 'Present' then 1 when 'Half Day' then 0.5 else 0 end)/nullif(count(*) filter (where a.status not in ('Weekly Off','Holiday')),0),1) from attendance a where a.date=d::date) v from generate_series($1::date-13,$1::date,interval '1 day') d`, [p.to]);
    const lv = await db.query(`select l.id,e.name,l.type,l.from_date,l.to_date,l.reason from leave_requests l join employees e on e.id=l.employee_id where l.approval_status='Pending' order by l.from_date limit 8`);
    const pay = await v(`select coalesce(sum(gross),0) from salaries where status='Posted' and month between $1 and $2`, [monthStart(p.from), p.to]);
    return {
      groups: [{ kpis: [await n('employees', 'active', { label: 'Employees' }), kpi('Present today', a.p + a.h, 'num', { sub: a.n ? `${a.l} on leave, ${a.x} absent` : 'Attendance not marked yet', to: `/m/attendance?from=${today()}&to=${today()}` }), await n('leave_requests', 'pending', { label: 'Leave requests pending', bad: 'warn' }), await n('tasks', 'open', { label: 'Open tasks' }), await n('tasks', 'overdue', { label: 'Overdue tasks', bad: 'bad' }), kpi('Salary cost in period', pay, 'inr', { to: `/m/salaries?from=${monthStart(p.from)}&to=${p.to}` }), await n('salaries', 'unpaid', { label: 'Salaries posted, not paid' })] }],
      charts: [{ type: 'hbar', title: 'Tasks completed on time by department', fmt: 'pct', series: [{ key: 'value', label: 'On time' }], data: await deptPerformance(p) }, { type: 'line', title: 'Attendance, last 14 days', fmt: 'pct', series: [{ key: 'v', label: 'Attendance' }], data: at }, { type: 'hbar', title: 'Employees by department', fmt: 'num', series: [{ key: 'value', label: 'Employees' }], data: d.map((r) => ({ ...r, _to: `/m/employees?f_department=${encodeURIComponent(r.label)}` })) }],
      tables: [table('Leave awaiting approval', '/m/leave_requests?preset=pending', [c('name', 'Employee'), c('type', 'Type'), c('from_date', 'From', 'date'), c('to_date', 'To', 'date'), c('reason', 'Reason')], lv.map((r) => ({ ...r, _to: `/m/leave_requests/${r.id}` })))],
      note: undefined, range,
    };
  },
};
