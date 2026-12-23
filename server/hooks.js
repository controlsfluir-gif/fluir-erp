// Business rules that go beyond field validation. `before` runs inside the transaction ahead of the
// save and may change ctx.row and ctx.lines; `after` runs once the record has an id.
import { AppError, today, monthStart, addDays } from './db.js';
import { MOVES, STAGES } from './entities.js';
import { documentTotals, r2, sum } from './gst.js';
import { getSetting } from './settings.js';
import { nextNo } from './crud.js';

const one = async (c, sql, p) => (await c.query(sql, p))[0];
const byId = async (c, table, id, what = 'linked record') => {
  const r = await one(c, `select * from ${table} where id=$1`, [id]);
  if (!r) throw new AppError(`The ${what} was not found.`);
  return r;
};
const fail = (m) => { throw new AppError(m); };
const inr = (n) => `Rs. ${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

async function companyState() {
  const s = (await getSetting('company')).state;
  if (!s) fail('Set the company state under Settings first. It decides whether CGST and SGST or IGST applies.');
  return s;
}
async function applyTax(ctx, place, zero) {
  if (!ctx.lines && ctx.oldLines) ctx.lines = ctx.oldLines.map((l) => ({ ...l }));
  const kind = zero ? 'zero' : place === (await companyState()) ? 'intra' : 'inter';
  Object.assign(ctx.row, documentTotals(ctx.lines, kind));
}

// ---- stock ---------------------------------------------------------------------------
export async function postStock(c, m) {
  await c.query('select id from items where id=$1 for update', [m.item_id]);
  const s = (await one(c, 'select on_hand, value from v_stock where item_id=$1', [m.item_id])) || { on_hand: 0, value: 0 };
  const item = await byId(c, 'items', m.item_id, 'stock item');
  const sign = MOVES[m.type];
  let value;
  if (sign < 0) {
    if (m.qty > s.on_hand + 1e-9) fail(`Only ${s.on_hand} ${item.uom} of ${item.code} in stock, so ${m.qty} cannot be issued.`);
    value = -(Math.abs(m.qty - s.on_hand) < 1e-9 ? s.value : r2((s.value / s.on_hand) * m.qty));
  } else if (m.value !== undefined) value = r2(m.value);
  else {
    const rate = m.rate ?? (s.on_hand > 0 ? s.value / s.on_hand : item.purchase_rate);
    if (rate === null || rate === undefined) fail(`Enter a rate for ${item.code}. It has no average cost yet.`);
    value = r2(rate * m.qty);
  }
  const rec = {
    date: m.date, type: m.type, item_id: m.item_id, qty: m.qty, qty_signed: sign * m.qty, value, rate: r2(Math.abs(value) / m.qty),
    production_order_id: m.production_order_id ?? null, order_id: m.order_id ?? null, purchase_order_id: m.purchase_order_id ?? null, ref_type: m.ref_type ?? null, ref_id: m.ref_id ?? null, remarks: m.remarks ?? null, created_by: m.user_id ?? null,
  };
  const k = Object.keys(rec);
  return one(c, `insert into stock_movements (${k.join(',')}) values (${k.map((_, i) => `$${i + 1}`).join(',')}) returning *`, Object.values(rec));
}
/** Undo the stock effect of a document with equal and opposite entries, keeping the originals. */
async function reverseStock(c, type, id, user) {
  const rows = await c.query('select * from stock_movements where ref_type=$1 and ref_id=$2 order by id', [type, id]);
  const net = new Map();
  for (const m of rows) {
    const k = `${m.item_id}|${m.type}|${m.production_order_id}`;
    const n = net.get(k) || { ...m, q: 0, v: 0 };
    n.q = r3(n.q + m.qty_signed); n.v = r2(n.v + m.value); net.set(k, n);
  }
  for (const n of net.values()) {
    if (Math.abs(n.q) < 1e-9 && Math.abs(n.v) < 0.005) continue;
    await c.query('select id from items where id=$1 for update', [n.item_id]);
    const s = (await one(c, 'select on_hand from v_stock where item_id=$1', [n.item_id]))?.on_hand || 0;
    if (s - n.q < -1e-9) fail('This cannot be reversed because some of the stock has already been used.');
    await c.query(`insert into stock_movements (date,type,item_id,qty,qty_signed,value,rate,production_order_id,order_id,purchase_order_id,ref_type,ref_id,remarks,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [today() > n.date ? today() : n.date, n.type, n.item_id, Math.abs(n.q), -n.q, -n.v, n.rate, n.production_order_id, n.order_id, n.purchase_order_id, type, id, 'Reversal', user.id]);
  }
}
const r3 = (n) => Math.round(n * 1000) / 1000;

// ---- production & order progress -------------------------------------------------------
async function syncProduction(c, id) {
  const p = await byId(c, 'production_orders', id);
  if (['Cancelled', 'On Hold'].includes(p.status)) return;
  const s = await c.query('select seq,status,completion_date from production_stages where production_order_id=$1 order by seq', [id]);
  const done = (x) => ['Completed', 'Not Applicable'].includes(x.status);
  const made = s.filter((x) => x.seq <= 10);
  let status = 'Planned', actual = null;
  if (made.length && made.every(done)) { status = 'Completed'; actual = made.map((x) => x.completion_date).filter(Boolean).sort().at(-1) || today(); }
  else if (s.some((x) => x.status !== 'Pending' && x.status !== 'Not Applicable')) status = 'In Progress';
  if (status !== p.status || actual !== p.actual_completion) await c.query('update production_orders set status=$1, actual_completion=$2, version=version+1, updated_at=now() where id=$3', [status, actual, id]);
  if (p.order_id) await syncOrder(c, p.order_id);
}
async function syncOrder(c, id) {
  const o = await byId(c, 'customer_orders', id);
  if (['Cancelled', 'On Hold', 'Delivered'].includes(o.stage)) return;
  const wos = await c.query(`select id,status from production_orders where order_id=$1 and status<>'Cancelled'`, [id]);
  const { ordered } = await one(c, 'select coalesce(sum(qty),0) ordered from customer_orders_lines where parent_id=$1', [id]);
  const ship = await one(c, `select coalesce(sum(l.qty) filter (where d.status in ('Dispatched','In Transit','Delivered')),0) sent, coalesce(sum(l.qty) filter (where d.status='Delivered'),0) delivered, max(d.delivered_on) last from dispatches d join dispatches_lines l on l.parent_id=d.id where d.order_id=$1`, [id]);
  let stage = o.stage, delivered = o.delivered_on;
  if (ordered > 0 && ship.delivered >= ordered) { stage = 'Delivered'; delivered = ship.last || today(); }
  else if (ordered > 0 && ship.sent >= ordered) stage = 'Dispatched';
  else if (wos.length && wos.every((w) => w.status === 'Completed')) stage = 'Ready for Dispatch';
  else if (wos.length) {
    const cur = await c.query(`select v.seq,v.status from v_current_stage v join production_orders p on p.id=v.production_order_id where p.order_id=$1`, [id]);
    const min = Math.min(...cur.map((x) => x.seq));
    if (cur.length && min >= 7 && min <= 9) stage = 'Awaiting Inspection';
    else if (wos.some((w) => w.status !== 'Planned')) stage = 'In Production';
    else if (['Dispatched', 'Ready for Dispatch', 'Awaiting Inspection'].includes(stage)) stage = 'Confirmed';
  }
  if (stage !== o.stage || delivered !== o.delivered_on) await c.query('update customer_orders set stage=$1, delivered_on=$2, version=version+1, updated_at=now() where id=$3', [stage, delivered, id]);
}
const wipValue = async (c, id) => (await one(c, `select coalesce(-sum(value),0) v from stock_movements where production_order_id=$1 and type in ('Issue to Production','Return from Production','Production Receipt')`, [id])).v;

const partyTaxed = (field, table) => async (ctx) => { const p = await byId(ctx.c, table, ctx.row[field]); await applyTax(ctx, p.state); return p; };
const dueFrom = (row, party) => { if (!row.due_date) row.due_date = addDays(row.date, party.payment_days ?? 30); if (row.due_date < row.date) fail('Due date cannot be before the document date.'); };

async function checkAllocations(ctx, cfg) {
  const { c, row, lines = [], old } = ctx;
  if (!lines.length) return;
  const total = sum(lines, 'amount'), have = r2(Number(row.amount) + Number(row.tds_amount || 0));
  if (total > have + 0.005) fail(`Allocated ${inr(total)} is more than the ${inr(have)} available on this entry.`);
  const seen = new Set();
  for (const l of lines) {
    const id = l[cfg.field];
    if (seen.has(id)) fail('Each document can be listed only once.');
    seen.add(id);
    const [d] = await c.query(`select * from ${cfg.doc} where id=$1 for update`, [id]);
    if (!d || d.status !== 'Posted') fail('Allocate only to posted documents.');
    if (d[cfg.party] !== row[cfg.party]) fail(`${d.no} belongs to a different ${cfg.partyName}.`);
    const { paid } = await one(c, `select coalesce(sum(a.amount),0) paid from ${cfg.table}_lines a join ${cfg.table} r on r.id=a.parent_id and r.status='Posted' where a.${cfg.field}=$1 and r.id<>$2`, [id, old?.id || 0]);
    const { noted } = await one(c, `select coalesce(sum(case type when $2 then total else -total end),0) noted from ${cfg.notes} where ${cfg.field}=$1 and status='Posted'`, [id, cfg.reduces]);
    const open = r2(d.total - paid - noted);
    if (l.amount > open + 0.005) fail(`${d.no} has only ${inr(open)} outstanding.`);
  }
}
const AR = { table: 'receipts', doc: 'sales_invoices', field: 'invoice_id', party: 'customer_id', partyName: 'customer', notes: 'sales_notes', reduces: 'Credit Note' };
const AP = { table: 'vendor_payments', doc: 'purchase_invoices', field: 'bill_id', party: 'vendor_id', partyName: 'vendor', notes: 'purchase_notes', reduces: 'Debit Note' };

const note = (cfg, docTable) => ({
  async before(ctx) {
    const { c, row } = ctx;
    const d = await byId(c, docTable, row[cfg.field], 'original document');
    if (d.status !== 'Posted') fail('Notes can be raised only against posted documents.');
    if (row.date < d.date) fail('The note date cannot be before the original document date.');
    row[cfg.party] = d[cfg.party];
    const party = await byId(c, cfg.party === 'customer_id' ? 'customers' : 'vendors', d[cfg.party]);
    if (cfg.party === 'customer_id') row.place_of_supply = d.place_of_supply;
    await applyTax(ctx, d.place_of_supply || party.state, d.supply_type && d.supply_type !== 'Regular');
    if (row.type === cfg.reduces) {
      const { prior } = await one(c, `select coalesce(sum(total),0) prior from ${cfg.notes} where ${cfg.field}=$1 and type=$2 and status<>'Cancelled' and id<>$3`, [d.id, cfg.reduces, ctx.old?.id || 0]);
      if (row.total + prior > d.total + 0.005) fail(`This is more than the value of ${d.no} (${inr(d.total)}).`);
    }
  },
});

const checkOrder = async (c, row) => {
  if (!row.order_id) return;
  const o = await byId(c, 'customer_orders', row.order_id, 'customer order');
  if (row.customer_id && o.customer_id !== row.customer_id) fail(`Order ${o.no} belongs to a different customer.`);
  return o;
};
const monthly = (field) => ({ before: ({ row }) => { row[field] = monthStart(row[field]); } });

export const HOOKS = {
  enquiries: { before({ row }) {
    if (!row.customer_id && !row.prospect_name) fail('Choose a customer or enter the prospect name.');
    if (row.stage === 'Lost' && !row.lost_reason) fail('Enter the reason the enquiry was lost.');
    if (row.stage === 'RFQ Received' && !row.rfq_received_on) row.rfq_received_on = row.date;
    row.closed_on = ['Won', 'Lost'].includes(row.stage) ? row.closed_on || today() : null;
  } },
  quotations: {
    async before(ctx) { await partyTaxed('customer_id', 'customers')(ctx); const { row } = ctx; if (row.status !== 'Draft' && !row.submitted_on) row.submitted_on = row.date > today() ? row.date : today(); },
    async after({ c, rec }) {
      const to = { Submitted: 'Quoted', Won: 'Won' }[rec.status];
      if (rec.enquiry_id && to) await c.query(`update enquiries set stage=$1, closed_on=case when $1='Won' then app_today() end where id=$2 and stage not in ('Won','Lost') and stage<>$1`, [to, rec.enquiry_id]);
    },
  },
  customer_orders: {
    async before(ctx) {
      const { c, row, old } = ctx;
      if (ctx.lines) { for (const l of ctx.lines) l.amount = r2(l.qty * (l.rate ?? 0));
        // Roles that cannot see rates cannot edit orders, so rates are always present here.
        row.order_value = sum(ctx.lines, 'amount'); }
      if (row.deadline < row.po_date) fail('The delivery deadline cannot be before the PO date.');
      if (row.advance_required > row.order_value * 1.5) fail('The advance is larger than the order value.');
      if (row.quotation_id) { const q = await byId(c, 'quotations', row.quotation_id); if (q.customer_id !== row.customer_id) fail('The quotation belongs to a different customer.'); }
      if (!old && row.stage === 'PO Received' && row.advance_required > 0) row.stage = 'Awaiting Advance';
      if (row.stage === 'Delivered') row.delivered_on ||= today(); else if (old?.stage === 'Delivered') row.delivered_on = null;
      if (row.stage === 'Confirmed') row.confirmed_on ||= today();
    },
    async after({ c, rec, old }) {
      if (rec.quotation_id && !old) {
        await c.query(`update quotations set status='Won' where id=$1`, [rec.quotation_id]);
        await c.query(`update enquiries set stage='Won', closed_on=app_today() where id=(select enquiry_id from quotations where id=$1) and stage<>'Won'`, [rec.quotation_id]);
      }
    },
  },
  production_orders: {
    async before({ c, row }) {
      if (row.order_id) { const o = await byId(c, 'customer_orders', row.order_id); row.customer_id = o.customer_id; row.po_no = o.po_no; }
      if (row.expected_completion < row.planned_start) fail('Expected completion cannot be before the planned start.');
      if (row.status === 'Completed') row.actual_completion ||= today(); else row.actual_completion = null;
    },
    async after({ c, rec, old }) {
      if (!old) for (const [i, s] of STAGES.entries()) await c.query('insert into production_stages (production_order_id,seq,stage,status) values ($1,$2,$3,$4)', [rec.id, i + 1, s, 'Pending']);
      if (rec.order_id) await syncOrder(c, rec.order_id);
    },
    async remove({ c, old }) {
      const used = await one(c, `select (select count(*) from stock_movements where production_order_id=$1)+(select count(*) from production_output where production_order_id=$1) n`, [old.id]);
      if (used.n) fail('Material or output is recorded against this production order. Set its status to Cancelled instead.');
      await c.query('delete from production_stages where production_order_id=$1', [old.id]);
      await c.query('delete from production_materials where production_order_id=$1', [old.id]);
    },
  },
  production_stages: {
    async before({ c, row, old }) {
      const p = await byId(c, 'production_orders', old.production_order_id);
      if (p.status === 'Cancelled') fail('This production order is cancelled.');
      if (row.status === 'Pending') { row.start_date = null; row.completion_date = null; }
      if (['In Progress', 'Rework', 'On Hold', 'Completed'].includes(row.status)) row.start_date ||= row.completion_date && row.completion_date < today() ? row.completion_date : today();
      if (row.status === 'Completed') row.completion_date ||= today(); else row.completion_date = null;
      if (row.completion_date && row.completion_date < row.start_date) fail('The completion date cannot be before the start date.');
      if (row.completion_date > today()) fail('The completion date cannot be in the future.');
    },
    after: ({ c, rec }) => syncProduction(c, rec.production_order_id),
  },
  production_output: {
    async before(ctx) {
      const { c, row } = ctx;
      const [p] = await c.query('select * from production_orders where id=$1 for update', [row.production_order_id]);
      if (!p || p.status === 'Cancelled') fail('Choose a production order that is not cancelled.');
      if (!(row.qty_good + row.qty_rejected + row.qty_rework > 0)) fail('Enter a quantity.');
      if (row.date > today()) fail('Output cannot be dated in the future.');
      const { made } = await one(c, 'select coalesce(sum(qty_good),0) made from production_output where production_order_id=$1', [p.id]);
      if (made + row.qty_good > p.quantity + 1e-9) fail(`${p.no} is for ${p.quantity}. ${made} already recorded, so at most ${r3(p.quantity - made)} more can be added.`);
      Object.assign(ctx, { p, made });
    },
    async after({ c, rec, p, made, user }) {
      if (!p.item_id || !(rec.qty_good > 0)) return;
      const wip = Math.max(await wipValue(c, p.id), 0);
      const left = p.quantity - made;
      const value = Math.abs(rec.qty_good - left) < 1e-9 ? wip : r2((wip * rec.qty_good) / left);
      await postStock(c, { date: rec.date, type: 'Production Receipt', item_id: p.item_id, qty: rec.qty_good, value, production_order_id: p.id, ref_type: 'production_output', ref_id: rec.id, remarks: p.no, user_id: user.id });
    },
    remove: ({ c, old, user }) => reverseStock(c, 'production_output', old.id, user),
  },
  production_targets: monthly('month'),
  gst_filings: monthly('period'),
  stock_movements: {
    async before(ctx) {
      const { c, row, user } = ctx;
      if (!ctx.e.fields.find((f) => f.name === 'type').manual.includes(row.type)) fail('This movement is posted automatically by its document.');
      if (row.date > today()) fail('Stock cannot be dated in the future.');
      if (['Issue to Production', 'Return from Production'].includes(row.type) && !row.production_order_id) fail('Choose the production order.');
      if (row.type === 'Opening' && !(row.rate >= 0 && row.rate !== null)) fail('Enter the rate for opening stock.');
      if (user.role === 'production' && !row.type.includes('Production')) fail('Production can issue and return material only.');
      if (row.type.startsWith('Adjustment') && !row.remarks) fail('Enter the reason for the adjustment in remarks.');
      let value;
      if (row.type === 'Return from Production') {
        const i = await one(c, `select coalesce(-sum(qty_signed),0) q, coalesce(-sum(value),0) v from stock_movements where production_order_id=$1 and item_id=$2 and type in ('Issue to Production','Return from Production')`, [row.production_order_id, row.item_id]);
        if (row.qty > i.q + 1e-9) fail(`Only ${i.q} has been issued to this production order.`);
        value = r2((i.v / i.q) * row.qty);
        if (value > Math.max(await wipValue(c, row.production_order_id), 0) + 0.005) fail('This material has already been costed into finished goods. Use a stock adjustment.');
      }
      // Work out cost with the same routine automatic postings use, then let the normal save store it.
      const rate = ['Opening', 'Adjustment In'].includes(row.type) ? row.rate ?? undefined : undefined;
      const m = await postStock(c, { ...row, rate, value, user_id: user.id });
      await c.query('delete from stock_movements where id=$1', [m.id]);
      Object.assign(row, { qty_signed: m.qty_signed, value: m.value, rate: m.rate });
    },
  },
  requisitions: {},
  vendor_quotes: { before({ row, lines }) { if (lines) { for (const l of lines) l.amount = r2(l.qty * l.rate); row.total = r2(sum(lines, 'amount') + Number(row.freight || 0)); } } },
  purchase_orders: {
    async before(ctx) {
      const { c, row, old } = ctx;
      await partyTaxed('vendor_id', 'vendors')(ctx);
      if (row.expected_date < row.date) fail('Expected delivery cannot be before the PO date.');
      if (old) {
        const { n } = await one(c, `select count(*) n from material_receipts where purchase_order_id=$1 and status='Posted'`, [old.id]);
        const key = (ls) => JSON.stringify(ls.map((l) => [l.item_id, Number(l.qty), Number(l.rate), Number(l.discount_pct || 0)]));
        if (n && (key(ctx.lines) !== key(ctx.oldLines) || row.vendor_id !== old.vendor_id)) fail('Material has been received against this PO, so its items cannot be changed.');
        if (n && row.status === 'Cancelled') fail('Material has been received against this PO. Close it instead of cancelling.');
      }
    },
    async after({ c, rec }) { if (rec.requisition_id) await c.query(`update requisitions set status='Ordered' where id=$1 and status in ('Open','Quoted')`, [rec.requisition_id]); },
  },
  material_receipts: {
    async before({ c, row, lines }) {
      const po = await byId(c, 'purchase_orders', row.purchase_order_id, 'purchase order');
      if (po.approval_status !== 'Approved') fail(`${po.no} is not approved yet.`);
      if (['Cancelled', 'Closed'].includes(po.status)) fail(`${po.no} is ${po.status.toLowerCase()}.`);
      if (row.date > today()) fail('A receipt cannot be dated in the future.');
      row.vendor_id = po.vendor_id;
      if (lines) {
        const items = new Set((await c.query('select item_id from purchase_orders_lines where parent_id=$1', [po.id])).map((l) => l.item_id));
        const seen = new Set();
        for (const l of lines) {
          if (!items.has(l.item_id)) fail('Only items on the purchase order can be received.');
          if (seen.has(`${l.item_id}|${l.heat_no}`)) fail('The same item and heat number is listed twice.');
          seen.add(`${l.item_id}|${l.heat_no}`);
          if (l.qty_accepted + l.qty_rejected > l.qty_received + 1e-9) fail('Accepted plus rejected cannot be more than received.');
        }
        const a = lines.reduce((s, l) => s + l.qty_accepted, 0), j = lines.reduce((s, l) => s + l.qty_rejected, 0);
        if (a + j > 0) row.inspection_status = !j ? 'Accepted' : !a ? 'Rejected' : 'Partially Accepted';
      }
    },
  },
  sales_invoices: { async before(ctx) {
    const { c, row } = ctx;
    const cust = await byId(c, 'customers', row.customer_id);
    await checkOrder(c, row);
    row.place_of_supply ||= cust.state;
    if (cust.state === '96' && row.supply_type === 'Regular') row.place_of_supply = '96';
    dueFrom(row, cust);
    await applyTax(ctx, row.place_of_supply, row.supply_type !== 'Regular');
  } },
  sales_notes: note(AR, 'sales_invoices'),
  purchase_notes: note(AP, 'purchase_invoices'),
  purchase_invoices: { async before(ctx) {
    const { c, row, old } = ctx;
    if (old && old.status !== 'Draft') return;
    if (row.purchase_order_id) { const po = await byId(c, 'purchase_orders', row.purchase_order_id); if (po.vendor_id !== row.vendor_id) fail(`${po.no} is for a different vendor.`); }
    const v = await partyTaxed('vendor_id', 'vendors')(ctx);
    dueFrom(row, v);
  } },
  receipts: { async before(ctx) { await checkOrder(ctx.c, ctx.row); await checkAllocations(ctx, AR); if (ctx.row.date > today()) fail('A receipt cannot be dated in the future.'); } },
  vendor_payments: { async before(ctx) {
    const { c, row } = ctx;
    if (row.purchase_order_id) { const po = await byId(c, 'purchase_orders', row.purchase_order_id); if (po.vendor_id !== row.vendor_id) fail(`${po.no} is for a different vendor.`); }
    if (row.date > today()) fail('A payment cannot be dated in the future.');
    await checkAllocations(ctx, AP);
  } },
  expenses: { before({ row }) {
    for (const k of ['cgst', 'sgst', 'igst']) row[k] ??= 0;
    if (row.igst > 0 && row.cgst + row.sgst > 0) fail('Enter either IGST, or CGST and SGST, not both.');
    if (Math.abs(row.cgst - row.sgst) > 0.05) fail('CGST and SGST should be equal.');
    row.total = r2(row.amount + row.cgst + row.sgst + row.igst);
  } },
  journals: { async before(ctx) {
    const { c, row, lines } = ctx;
    if (!lines) return;
    const known = new Set((await c.query('select code from accounts')).map((a) => a.code));
    for (const [i, l] of lines.entries()) {
      const at = `Row ${i + 1}: `;
      if (!known.has(l.account)) fail(at + 'choose an account.');
      if ((l.debit > 0) === (l.credit > 0)) fail(at + 'enter either a debit or a credit.');
      if (l.account === '1000' && !l.bank_account_id) fail(at + 'choose the bank or cash account.');
      if (l.account === '1100' && !l.customer_id) fail(at + 'choose the customer.');
      if (l.account === '2000' && !l.vendor_id) fail(at + 'choose the vendor.');
      if (l.account !== '1000') l.bank_account_id = null;
      if (l.account !== '1100') l.customer_id = null;
      if (l.account !== '2000') l.vendor_id = null;
    }
    const d = sum(lines, 'debit'), k = sum(lines, 'credit');
    if (Math.abs(d - k) > 0.004) fail(`Debits (${inr(d)}) and credits (${inr(k)}) must be equal.`);
    row.total = d;
  } },
  inspections: { before({ row }) {
    const n = row.qty_accepted + row.qty_rework + row.qty_rejected;
    if (n > row.qty_inspected + 1e-9) fail('Accepted, rework and rejected add up to more than the inspected quantity.');
    if (row.result !== 'Pending' && Math.abs(n - row.qty_inspected) > 1e-9) fail('Account for every inspected piece as accepted, rework or rejected before giving a result.');
    if (row.result === 'Pass' && row.qty_rejected + row.qty_rework > 0) fail('Use Conditional or Fail when some pieces are rejected or need rework.');
    if (row.type === 'Incoming Material' ? !row.material_receipt_id && !row.item_id : !row.production_order_id) fail(row.type === 'Incoming Material' ? 'Choose the material receipt or item.' : 'Choose the production order.');
  } },
  documents: { async before({ c, row }) {
    const p = await byId(c, 'production_orders', row.production_order_id);
    row.order_id = p.order_id; row.po_no = p.po_no;
  } },
  tpi_calls: { async before({ c, row }) {
    if (row.production_order_id) { const p = await byId(c, 'production_orders', row.production_order_id); if (p.order_id !== row.order_id) fail(`${p.no} belongs to a different customer order.`); }
    if (row.status === 'Re-inspection Required' && !row.observations) fail('Enter the observations that need re-inspection.');
  } },
  calibrations: { before({ row }) { if (row.due_on <= row.calibrated_on) fail('The next due date must be after the calibration date.'); } },
  dispatches: {
    async before(ctx) {
      const { c, row, old, lines, oldLines } = ctx;
      const o = await byId(c, 'customer_orders', row.order_id, 'customer order');
      if (o.stage === 'Cancelled') fail('This customer order is cancelled.');
      row.customer_id = o.customer_id;
      const sent = ['Dispatched', 'In Transit', 'Delivered'];
      const was = old && sent.includes(old.status);
      if (old?.status === 'Cancelled') fail('A cancelled dispatch cannot be changed.');
      if (was && ['Planned', 'Packed'].includes(row.status)) fail('Goods have left. Cancel the dispatch to return them to stock.');
      if (was && lines) {
        const key = (ls) => JSON.stringify(ls.map((l) => [l.production_order_id ?? null, l.description, Number(l.qty)]));
        if (key(lines) !== key(oldLines)) fail('Quantities cannot be changed after dispatch.');
      }
      for (const l of lines || []) {
        if (!l.production_order_id) continue;
        const p = await byId(c, 'production_orders', l.production_order_id);
        if (p.order_id !== o.id) fail(`${p.no} belongs to a different customer order.`);
        const { q } = await one(c, `select coalesce(sum(x.qty),0) q from dispatches_lines x join dispatches d on d.id=x.parent_id where x.production_order_id=$1 and d.status<>'Cancelled' and d.id<>$2`, [p.id, old?.id || 0]);
        const here = lines.filter((x) => x.production_order_id === p.id).reduce((s, x) => s + x.qty, 0);
        if (q + here > p.quantity + 1e-9) fail(`${p.no} is for ${p.quantity}. ${q} is already on other dispatches.`);
      }
      if (row.status === 'Delivered') { row.delivered_on ||= today(); if (row.delivered_on < row.dispatch_date) fail('Delivery cannot be before dispatch.'); } else row.delivered_on = null;
      if (sent.includes(row.status) && row.dispatch_date > today()) fail('The dispatch date is in the future. Keep the status as Planned or Packed.');
      ctx.ship = !was && sent.includes(row.status);
      ctx.unship = was && row.status === 'Cancelled';
      if (ctx.unship) {
        const inv = await one(c, `select no from sales_invoices where dispatch_id=$1 and status='Posted'`, [old.id]);
        if (inv) fail(`Invoice ${inv.no} is posted for this dispatch. Cancel the invoice first.`);
      }
    },
    async after({ c, rec, ship, unship, user }) {
      const lines = await c.query('select l.*, p.item_id, p.quantity, p.no wo from dispatches_lines l left join production_orders p on p.id=l.production_order_id where l.parent_id=$1', [rec.id]);
      if (ship) for (const l of lines) if (l.item_id) await postStock(c, { date: rec.dispatch_date, type: 'Sales Dispatch', item_id: l.item_id, qty: l.qty, production_order_id: null, order_id: rec.order_id, ref_type: 'dispatches', ref_id: rec.id, remarks: `${rec.no} ${l.wo}`, user_id: user.id });
      if (unship) await reverseStock(c, 'dispatches', rec.id, user);
      if (ship || unship) for (const id of new Set(lines.map((l) => l.production_order_id).filter(Boolean))) {
        const { q } = await one(c, `select coalesce(sum(x.qty),0) q from dispatches_lines x join dispatches d on d.id=x.parent_id where x.production_order_id=$1 and d.status in ('Dispatched','In Transit','Delivered')`, [id]);
        const p = await byId(c, 'production_orders', id);
        const st = q >= p.quantity ? 'Completed' : q > 0 ? 'In Progress' : 'Pending';
        await c.query(`update production_stages set status=$1, start_date=case when $1='Pending' then null else coalesce(start_date,$2::date) end, completion_date=case when $1='Completed' then $2::date end, version=version+1 where production_order_id=$3 and seq=11`, [st, rec.dispatch_date, id]);
      }
      await syncOrder(c, rec.order_id);
    },
    remove({ old }) { if (!['Planned', 'Packed'].includes(old.status)) fail('Goods have left on this dispatch. Cancel it instead.'); },
  },
  employees: { before({ row, old }) { if (old && row.manager_id === old.id) fail('An employee cannot report to themselves.'); } },
  attendance: { before({ row }) {
    for (const k of ['check_in', 'check_out']) if (row[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(row[k])) fail('Enter times as HH:MM in 24-hour format.');
    if (row.date > today()) fail('Attendance cannot be marked for a future date.');
  } },
  leave_requests: {
    async before({ c, row, user, e }) {
      if (e.scope.roles.includes(user.role)) row.employee_id = user.employee_id;
      if (!row.employee_id) fail('Your login is not linked to an employee record. Ask the director to link it.');
      if (row.to_date < row.from_date) fail('The end date cannot be before the start date.');
      const x = await one(c, `select 1 from leave_requests where employee_id=$1 and approval_status<>'Rejected' and from_date<=$3 and to_date>=$2 and id<>$4`, [row.employee_id, row.from_date, row.to_date, row.id || 0]);
      if (x) fail('Leave is already requested for some of these dates.');
    },
    async after({ c, rec, old }) { if (!old && rec.approval_status === 'Approved') await markLeave(c, rec); },
    async approving({ c, old, status }) { if (status === 'Approved') await markLeave(c, old); },
  },
  salaries: { before({ row, set, old }) {
    row.month = monthStart(row.month);
    row.gross = r2(row.basic + row.hra + row.allowances + row.overtime);
    row.net = r2(row.gross - row.pf - row.esi - row.professional_tax - row.tds - row.other_deductions);
    if (row.net < 0) fail('Deductions are more than the gross salary.');
    if (row.paid_on && !row.bank_account_id) fail('Choose the account the salary was paid from.');
    if (row.paid_on && row.paid_on > today()) fail('The payment date cannot be in the future.');
    if (set.paid_on && old?.status !== 'Posted') fail('Post the salary record before recording its payment.');
  } },
  tasks: { before({ row }) {
    if (row.status === 'Completed') { row.progress = 100; row.completed_on ||= today(); } else { row.completed_on = null; if (row.progress === 100) row.progress = 90; }
  } },
  customers: { before: gstinState }, vendors: { before: gstinState },
};
function gstinState({ row }) { if (row.gstin && row.gstin.slice(0, 2) !== row.state) fail('The first two digits of the GSTIN do not match the state.'); }
async function markLeave(c, l) {
  for (let d = l.from_date, i = 0; d <= l.to_date && i < 366; d = addDays(d, 1), i++) await c.query(`insert into attendance (date,employee_id,status,remarks) values ($1,$2,'On Leave',$3) on conflict (employee_id,date) do update set status='On Leave', remarks=excluded.remarks`, [d, l.employee_id, `${l.type} leave`]);
}

const setStatus = (c, e, id, status) => c.query(`update ${e.name} set status=$1, version=version+1, updated_at=now() where id=$2`, [status, id]);
const allocate = (cfg) => async ({ c, old, e, input }) => {
  if (old.status !== 'Posted') fail('Only posted entries can be allocated.');
  const lines = (Array.isArray(input.lines) ? input.lines : []).map((l) => ({ [cfg.field]: Number(l[cfg.field]), amount: r2(l.amount) }));
  if (lines.some((l) => !(l.amount > 0) || !Number.isInteger(l[cfg.field]))) fail('Choose a document and enter an amount on every row.');
  await checkAllocations({ c, row: old, old, lines }, cfg);
  await c.query(`delete from ${e.name}_lines where parent_id=$1`, [old.id]);
  for (const [i, l] of lines.entries()) await c.query(`insert into ${e.name}_lines (parent_id,line_no,${cfg.field},amount) values ($1,$2,$3,$4)`, [old.id, i + 1, l[cfg.field], l.amount]);
  return 'allocated';
};

export const ACTIONS = {
  posting: {
    async post({ c, e, old, user }) {
      if (old.status !== 'Draft') fail('Only drafts can be posted.');
      if (old.date && old.date > today()) fail('Documents cannot be posted with a future date.');
      if (e.name === 'material_receipts') {
        if (old.inspection_status === 'Pending') fail('Enter the accepted and rejected quantities before posting.');
        const lines = await c.query('select * from material_receipts_lines where parent_id=$1', [old.id]);
        if (lines.some((l) => Math.abs(l.qty_accepted + l.qty_rejected - l.qty_received) > 1e-9)) fail('Accept or reject the full received quantity on every row before posting.');
        await c.query('select id from purchase_orders where id=$1 for update', [old.purchase_order_id]);
        const po = await c.query('select item_id, sum(qty) qty, sum(amount) amount from purchase_orders_lines where parent_id=$1 group by item_id', [old.purchase_order_id]);
        const got = new Map((await receivedQty(c, old.purchase_order_id)).map((r) => [r.item_id, r.qty]));
        for (const l of lines) {
          const o = po.find((p) => p.item_id === l.item_id);
          const n = (got.get(l.item_id) || 0) + l.qty_accepted;
          if (n > o.qty * 1.05 + 1e-9) fail(`Accepted quantity is more than ordered (${o.qty} ordered, ${got.get(l.item_id) || 0} already received). A 5% tolerance is allowed.`);
          got.set(l.item_id, n);
          if (l.qty_accepted > 0) await postStock(c, { date: old.date, type: 'Purchase Receipt', item_id: l.item_id, qty: l.qty_accepted, value: r2((o.amount / o.qty) * l.qty_accepted), purchase_order_id: old.purchase_order_id, ref_type: 'material_receipts', ref_id: old.id, remarks: [old.no, l.heat_no && `Heat ${l.heat_no}`].filter(Boolean).join(' '), user_id: user.id });
        }
        await setStatus(c, e, old.id, 'Posted');
        await poStatus(c, old.purchase_order_id);
        return 'posted';
      }
      const a = e.fields.find((f) => f.type === 'auto');
      if (a.late && !old.no) {
        // Tax documents take their number when posted, so the series stays continuous.
        const prefix = e.name === 'sales_notes' && old.type === 'Debit Note' ? 'DB' : e.name === 'purchase_notes' && old.type === 'Credit Note' ? 'VC' : a.prefix;
        if (e.name === 'sales_invoices') {
          const later = await one(c, `select no,date from sales_invoices where no like $1 and date>$2 order by date desc limit 1`, [`SI/%`, old.date]);
          if (later && later.date > old.date) fail(`Invoice ${later.no} is already dated ${later.date}. Use that date or later to keep invoice numbers in date order.`);
        }
        await c.query(`update ${e.name} set no=$1 where id=$2`, [await nextNo(c, prefix, old.date), old.id]);
      }
      if (e.name.endsWith('_notes')) await HOOKS[e.name].before({ c, row: { ...old }, old, lines: undefined, oldLines: await c.query(`select * from ${e.name}_lines where parent_id=$1`, [old.id]) });
      await setStatus(c, e, old.id, 'Posted');
      return 'posted';
    },
    async cancel({ c, e, old, user, input }) {
      if (old.status !== 'Posted') fail('Only posted records can be cancelled. Delete the draft instead.');
      if (!String(input.remarks || '').trim()) fail('Give a reason for cancelling.');
      if (e.name === 'sales_invoices' || e.name === 'purchase_invoices') {
        const cfg = e.name === 'sales_invoices' ? AR : AP;
        const p = await one(c, `select r.no from ${cfg.table}_lines a join ${cfg.table} r on r.id=a.parent_id and r.status='Posted' where a.${cfg.field}=$1`, [old.id]);
        if (p) fail(`${p.no} is allocated to this document. Remove that allocation first.`);
        const n = await one(c, `select no from ${cfg.notes} where ${cfg.field}=$1 and status='Posted'`, [old.id]);
        if (n) fail(`Note ${n.no} is posted against this document. Cancel the note first.`);
      }
      if (e.name === 'salaries' && old.paid_on) fail('This salary is marked as paid. Clear the payment date first.');
      if (e.name === 'material_receipts') await reverseStock(c, 'material_receipts', old.id, user);
      await setStatus(c, e, old.id, 'Cancelled');
      if (e.name === 'material_receipts') await poStatus(c, old.purchase_order_id);
      return 'cancelled';
    },
  },
  receipts: { allocate: allocate(AR) },
  vendor_payments: { allocate: allocate(AP) },
  vendor_quotes: { async select({ c, old }) {
    await c.query(`update vendor_quotes set status=case when id=$1 then 'Selected' else 'Not Selected' end, version=version+1 where requisition_id=$2`, [old.id, old.requisition_id]);
    await c.query(`update requisitions set status='Quoted' where id=$1 and status='Open'`, [old.requisition_id]);
    return 'selected';
  } },
};
const receivedQty = (c, po) => c.query(`select item_id, sum(qty_signed) qty from stock_movements where purchase_order_id=$1 and type='Purchase Receipt' group by item_id`, [po]);
async function poStatus(c, id) {
  const lines = await c.query('select item_id, sum(qty) qty from purchase_orders_lines where parent_id=$1 and item_id is not null group by item_id', [id]);
  const got = new Map((await receivedQty(c, id)).map((r) => [r.item_id, r.qty]));
  const full = lines.every((l) => (got.get(l.item_id) || 0) >= l.qty - 1e-9), any = [...got.values()].some((q) => q > 0);
  await c.query(`update purchase_orders set status=$1, version=version+1 where id=$2 and status not in ('Closed','Cancelled')`, [full ? 'Received' : any ? 'Partially Received' : 'Open', id]);
}
