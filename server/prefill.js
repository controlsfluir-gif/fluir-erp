// "Create the next document from this one": returns a draft form, which the user reviews and saves normally.
import { db, today, addDays, AppError } from './db.js';
import { ENTITIES, can } from './entities.js';
import { get, labelSql } from './crud.js';

const pick = (o, ...k) => Object.fromEntries(k.filter((x) => o[x] !== undefined && o[x] !== null).map((x) => [x, o[x]]));
const L = (l) => pick(l, 'item_id', 'description', 'hsn', 'qty', 'uom', 'rate', 'discount_pct', 'gst_rate');
const itemText = (x) => [x.description, x.valve_size, x.pressure_class !== 'Not applicable' && x.pressure_class, x.moc, x.end_connection !== 'Not applicable' && x.end_connection].filter(Boolean).join(', ');

export const FLOWS = {
  enquiries: { quotations: (e) => ({ enquiry_id: e.id, customer_id: e.customer_id, subject: e.subject, sales_engineer_id: e.sales_engineer_id, valid_until: addDays(today(), 30), lines: [{ description: e.subject, qty: 1 }] }), follow_ups: (e) => ({ enquiry_id: e.id, customer_id: e.customer_id, subject: e.subject, owner_id: e.sales_engineer_id }) },
  quotations: { customer_orders: (q) => ({ quotation_id: q.id, customer_id: q.customer_id, po_date: today(), delivery_terms: q.delivery_terms, lines: q.lines.map((l) => ({ ...pick(l, 'description', 'hsn', 'qty', 'gst_rate'), rate: Number((l.amount / l.qty).toFixed(2)) })) }) },
  customer_orders: {
    production_orders: async (o, i) => { const l = o.lines[Number(i) || 0] || o.lines[0]; return { order_id: o.id, customer_id: o.customer_id, po_no: o.po_no, ...pick(l, 'description', 'valve_type', 'valve_size', 'pressure_class', 'moc', 'end_connection'), quantity: l.qty, planned_start: today(), expected_completion: o.deadline >= today() ? o.deadline : today() }; },
    dispatches: async (o) => {
      const w = await db.query(`select p.*, p.quantity-coalesce((select sum(x.qty) from dispatches_lines x join dispatches d on d.id=x.parent_id where x.production_order_id=p.id and d.status<>'Cancelled'),0) left_ from production_orders p where p.order_id=$1 and p.status<>'Cancelled' order by p.id`, [o.id]);
      const cu = await db.one('select address,city,pincode from customers where id=$1', [o.customer_id]);
      const lines = w.filter((p) => p.left_ > 0).map((p, i) => ({ production_order_id: p.id, description: itemText(p), qty: p.left_, package_no: String(i + 1), package_type: 'Wooden Box' }));
      return { order_id: o.id, dispatch_date: today(), expected_delivery: addDays(today(), 5), delivery_address: [cu.address, cu.city, cu.pincode].filter(Boolean).join(', '), lines: lines.length ? lines : w.length ? [] : o.lines.map((l) => ({ description: itemText(l), qty: l.qty })) };
    },
    sales_invoices: (o) => ({ order_id: o.id, customer_id: o.customer_id, lines: o.lines.map((l) => ({ ...pick(l, 'hsn', 'qty', 'rate', 'gst_rate'), description: itemText(l), uom: 'Nos' })) }),
    receipts: (o) => ({ order_id: o.id, customer_id: o.customer_id, amount: Math.max((o.advance_required || 0) - (o.advance_received || 0), 0) || undefined, remarks: `Advance against PO ${o.po_no}` }),
    tpi_calls: (o) => ({ order_id: o.id, call_date: today() }),
  },
  production_orders: {
    documents: (p) => ({ production_order_id: p.id }), inspections: (p) => ({ production_order_id: p.id, type: 'Hydrostatic Test', qty_inspected: p.quantity }), production_output: (p) => ({ production_order_id: p.id }), production_materials: (p) => ({ production_order_id: p.id }),
    stock_movements: (p) => ({ production_order_id: p.id, type: 'Issue to Production' }),
    requisitions: async (p) => ({ production_order_id: p.id, required_by: p.planned_start > today() ? p.planned_start : today(), lines: (await db.query('select item_id, shortage from v_shortage where production_order_id=$1', [p.id])).map((r) => ({ item_id: r.item_id, qty: r.shortage })) }),
  },
  requisitions: { vendor_quotes: async (r) => ({ requisition_id: r.id, lines: r.lines.map((l) => ({ item_id: l.item_id, qty: l.qty })) }), purchase_orders: async (r) => ({ requisition_id: r.id, production_order_id: r.production_order_id, expected_date: r.required_by >= today() ? r.required_by : addDays(today(), 14), lines: await itemLines(r.lines) }) },
  vendor_quotes: { purchase_orders: async (q) => { const r = await db.one('select production_order_id from requisitions where id=$1', [q.requisition_id]); return { requisition_id: q.requisition_id, production_order_id: r.production_order_id, vendor_id: q.vendor_id, payment_terms: q.payment_terms, expected_date: addDays(today(), q.delivery_days || 14), lines: await itemLines(q.lines) }; } },
  purchase_orders: {
    material_receipts: async (p) => {
      const got = await db.query(`select item_id, sum(qty_signed) q from stock_movements where purchase_order_id=$1 and type='Purchase Receipt' group by 1`, [p.id]);
      return { purchase_order_id: p.id, lines: p.lines.filter((l) => l.item_id).map((l) => ({ item_id: l.item_id, qty_received: l.qty - (got.find((g) => g.item_id === l.item_id)?.q || 0) })).filter((l) => l.qty_received > 0) };
    },
    purchase_invoices: (p) => ({ purchase_order_id: p.id, vendor_id: p.vendor_id, cost_head: 'Materials', lines: p.lines.map(L) }),
    vendor_payments: (p) => ({ purchase_order_id: p.id, vendor_id: p.vendor_id, remarks: `Advance against ${p.no}` }),
  },
  material_receipts: { inspections: (m) => ({ material_receipt_id: m.id, type: 'Incoming Material', item_id: m.lines[0]?.item_id, qty_inspected: m.lines.reduce((a, l) => a + l.qty_received, 0) }) },
  dispatches: { sales_invoices: async (d) => {
    const o = await db.query('select * from customer_orders_lines where parent_id=$1 order by line_no', [d.order_id]);
    return { order_id: d.order_id, dispatch_id: d.id, customer_id: d.customer_id, eway_bill: d.eway_bill, lines: await Promise.all(d.lines.map(async (l, i) => {
      const p = l.production_order_id && (await db.one('select description from production_orders where id=$1', [l.production_order_id]));
      const m = o.find((x) => p && x.description === p.description) || (o.length === d.lines.length ? o[i] : o.length === 1 ? o[0] : null);
      return { description: l.description, qty: l.qty, uom: 'Nos', hsn: m?.hsn || '8481', rate: m?.rate, gst_rate: m?.gst_rate ?? 18 };
    })) };
  } },
  sales_invoices: { receipts: (i) => ({ customer_id: i.customer_id, order_id: i.order_id, amount: i.outstanding, lines: [{ invoice_id: i.id, amount: i.outstanding }] }), sales_notes: (i) => ({ invoice_id: i.id, type: 'Credit Note', lines: i.lines.map(L) }) },
  purchase_invoices: { vendor_payments: (b) => ({ vendor_id: b.vendor_id, amount: b.outstanding, lines: [{ bill_id: b.id, amount: b.outstanding }] }), purchase_notes: (b) => ({ bill_id: b.id, type: 'Debit Note', lines: b.lines.map(L) }) },
  customers: { enquiries: (c) => ({ customer_id: c.id }), follow_ups: (c) => ({ customer_id: c.id }) },
  items: { stock_movements: (i) => ({ item_id: i.id }) },
};
async function itemLines(lines) {
  return Promise.all(lines.map(async (l) => { const i = await db.one('select description,hsn,uom,gst_rate,purchase_rate from items where id=$1', [l.item_id]); return { item_id: l.item_id, description: i.description, hsn: i.hsn, uom: i.uom, qty: l.qty, rate: l.rate ?? i.purchase_rate, gst_rate: l.gst_rate ?? i.gst_rate ?? 18 }; }));
}

/** Which follow-on documents this user may create from a record type. */
export const nextFor = (user, name) => Object.keys(FLOWS[name] || {}).filter((t) => can(user, t, 'c'));

export async function prefill(user, target, from, id, arg) {
  const fn = FLOWS[from]?.[target];
  if (!fn || !Object.hasOwn(FLOWS, from) || !can(user, target, 'c')) throw new AppError('This cannot be created from here.', 403);
  const src = await get(user, from, id);
  const out = Object.fromEntries(Object.entries(await fn(src, arg)).filter(([, v]) => v !== null && v !== undefined));
  const e = ENTITIES[target];
  const label = async (f, row) => { if (f.type === 'ref' && row[f.name]) row[`${f.name}_label`] = (await db.one(`select ${labelSql(f.ref)} l from ${f.ref} x where x.id=$1`, [row[f.name]]))?.l; };
  for (const f of e.fields) await label(f, out);
  for (const l of out.lines || []) for (const f of e.lines.fields) await label(f, l);
  return out;
}
