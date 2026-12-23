// One order taken from purchase to payment through the HTTP API, with every figure worked out by hand.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, company, today, addDays, db, row } from './helper.js';

let app, u; const T = today(), id = {};
before(async () => { app = await boot(); u = await company(app); });
after(() => app.stop());
const fails = async (p, re) => assert.rejects(p, (e) => { assert.match(e.message, re); return true; });
const balanced = async () => { const r = await db.one('select coalesce(sum(debit-credit),0) d from gl_entries'); assert.equal(r.d, 0, 'ledger must balance'); };

test('purchase: approval, receipt, stock and matched bill', async () => {
  id.bank = await u.accounts.add('bank_accounts', { name: 'Bank', type: 'Bank', opening_balance: 500000, opening_date: addDays(T, -30) });
  id.vendor = await u.purchase.add('vendors', { name: 'Vendor', state: '27', payment_days: 30 });
  id.customer = await u.sales.add('customers', { name: 'Customer', state: '24', payment_days: 15 });
  id.body = await u.purchase.add('items', { code: 'BODY', description: 'Body', category: 'Valve Bodies', purchase_rate: 900, reorder_level: 5 });
  id.fg = await u.purchase.add('items', { code: 'FG', description: 'Valve', category: 'Finished Goods' });
  id.po = await u.purchase.add('purchase_orders', { vendor_id: id.vendor, expected_date: addDays(T, 5), lines: [{ item_id: id.body, description: 'Body', qty: 10, rate: 1000, gst_rate: 18 }] });
  const lines = [{ item_id: id.body, qty_received: 10, qty_accepted: 8, qty_rejected: 2 }];
  await fails(u.purchase.add('material_receipts', { purchase_order_id: id.po, lines }), /not approved/);
  await fails(u.purchase.act('purchase_orders', id.po, 'approve'), /not allow/);
  await u.director.act('purchase_orders', id.po, 'approve');
  id.mrn = await u.purchase.add('material_receipts', { purchase_order_id: id.po, lines });
  assert.equal((await u.purchase.get(`/records/items/${id.body}`)).row.on_hand, 0, 'draft receipt must not move stock');
  await u.purchase.act('material_receipts', id.mrn, 'post');
  const it = (await u.purchase.get(`/records/items/${id.body}`)).row; assert.equal(it.on_hand, 8); assert.equal(it.stock_value, 8000);
  assert.equal((await u.purchase.get(`/records/purchase_orders/${id.po}`)).row.status, 'Partially Received');
  id.bill = await u.accounts.add('purchase_invoices', { bill_no: 'V1', vendor_id: id.vendor, purchase_order_id: id.po, lines: [{ item_id: id.body, description: 'Body', qty: 8, rate: 1000, gst_rate: 18 }] });
  await fails(u.accounts.add('purchase_invoices', { bill_no: 'v1', vendor_id: id.vendor, lines: [{ description: 'x', qty: 1, rate: 1, gst_rate: 18 }] }), /already recorded/);
  await u.accounts.act('purchase_invoices', id.bill, 'post');
  const g = await db.one(`select sum(debit-credit) v from gl_entries where account='2050'`); assert.equal(g.v, 0, 'bill clears goods received');
  await balanced();
});

test('production: issue at cost, stages, output into finished goods', async () => {
  id.order = await u.operations.add('customer_orders', { customer_id: id.customer, po_no: 'C-1', po_date: T, deadline: addDays(T, 20), advance_required: 2000, lines: [{ description: 'Valve', qty: 4, rate: 3000, gst_rate: 18 }] });
  assert.equal((await u.operations.get(`/records/customer_orders/${id.order}`)).row.stage, 'Awaiting Advance');
  id.wo = await u.production.add('production_orders', { order_id: id.order, customer_id: id.customer, description: 'Valve', quantity: 4, item_id: id.fg, planned_start: T, expected_completion: addDays(T, 10) });
  const w = (await u.production.get(`/records/production_orders/${id.wo}`)).row; assert.equal(w.stages.length, 11); assert.equal(w.current_stage, 'Raw Material Procurement'); assert.equal(w.po_no, 'C-1');
  await u.production.add('production_materials', { production_order_id: id.wo, item_id: id.body, qty_required: 10 });
  const rq = (await u.production.get(`/records/production_materials?f_production_order_id=${id.wo}`)).rows[0]; assert.equal(rq.shortage, 2);
  assert.equal((await u.purchase.get(`/records/items/${id.body}`)).row.reserved, 10);
  await fails(u.production.add('stock_movements', { type: 'Issue to Production', item_id: id.body, qty: 9, production_order_id: id.wo }), /Only 8/);
  await u.production.add('stock_movements', { type: 'Issue to Production', item_id: id.body, qty: 6, production_order_id: id.wo }); // 6000 into WIP
  await fails(u.production.add('stock_movements', { type: 'Sales Dispatch', item_id: id.body, qty: 1 }), /automatically/);
  await u.production.add('production_output', { production_order_id: id.wo, qty_good: 1, qty_rejected: 1 });
  assert.equal((await u.purchase.get(`/records/items/${id.fg}`)).row.stock_value, 1500);
  await u.production.add('production_output', { production_order_id: id.wo, qty_good: 3 });
  await fails(u.production.add('production_output', { production_order_id: id.wo, qty_good: 1 }), /for 4/);
  assert.equal((await db.one(`select coalesce(sum(debit-credit),0) v from gl_entries where account='1210'`)).v, 0, 'WIP is fully absorbed');
  for (const s of w.stages.slice(0, 10)) await u.production.put(`/records/production_stages/${s.id}`, { status: 'Completed' });
  assert.equal((await u.production.get(`/records/production_orders/${id.wo}`)).row.status, 'Completed');
  assert.equal((await u.operations.get(`/records/customer_orders/${id.order}`)).row.stage, 'Ready for Dispatch');
  assert.equal((await u.quality.get(`/records/production_orders/${id.wo}`)).row.missing_docs.length, 3);
  await balanced();
});

test('dispatch, invoice, receipt and profit', async () => {
  const pre = await u.operations.get(`/prefill/dispatches?from=customer_orders&id=${id.order}`); assert.equal(pre.lines[0].qty, 4);
  id.dc = await u.operations.add('dispatches', { ...pre, status: 'Planned' });
  assert.equal((await u.purchase.get(`/records/items/${id.fg}`)).row.on_hand, 4);
  await u.operations.put(`/records/dispatches/${id.dc}`, { status: 'Dispatched' });
  assert.equal((await u.purchase.get(`/records/items/${id.fg}`)).row.on_hand, 0);
  const inv = await u.accounts.get(`/prefill/sales_invoices?from=dispatches&id=${id.dc}`); assert.equal(inv.lines[0].rate, 3000);
  id.inv = await u.accounts.add('sales_invoices', inv);
  let r = (await u.accounts.get(`/records/sales_invoices/${id.inv}`)).row; assert.equal(r.no, null); assert.equal(r.igst, 2160); assert.equal(r.total, 14160); assert.equal(r.due_date, addDays(T, 15));
  await u.accounts.act('sales_invoices', id.inv, 'post');
  r = (await u.accounts.get(`/records/sales_invoices/${id.inv}`)).row; assert.match(r.no, /^SI\/\d\d-\d\d\/0001$/);
  assert.equal((await u.accounts.call('PUT', `/records/sales_invoices/${id.inv}`, { notes: 'x' })).status, 400); assert.equal((await u.accounts.call('DELETE', `/records/sales_invoices/${id.inv}`)).status, 400);
  id.adv = await u.accounts.add('receipts', { customer_id: id.customer, order_id: id.order, bank_account_id: id.bank, amount: 5000 });
  assert.equal((await u.operations.get(`/records/customer_orders/${id.order}`)).row.advance_status, 'Received');
  await fails(u.accounts.act('receipts', id.adv, 'allocate', { lines: [{ invoice_id: id.inv, amount: 6000 }] }), /more than/);
  await u.accounts.act('receipts', id.adv, 'allocate', { lines: [{ invoice_id: id.inv, amount: 5000 }] });
  await fails(u.accounts.add('receipts', { customer_id: id.customer, bank_account_id: id.bank, amount: 9999, lines: [{ invoice_id: id.inv, amount: 9999 }] }), /outstanding/);
  await u.accounts.add('receipts', { customer_id: id.customer, bank_account_id: id.bank, amount: 9000, tds_amount: 160, lines: [{ invoice_id: id.inv, amount: 9160 }] });
  assert.equal((await u.accounts.get(`/records/sales_invoices/${id.inv}`)).row.payment_status, 'Paid');
  const q = `?from=${addDays(T, -1)}&to=${T}`, pl = await u.accounts.get(`/reports/profit-loss${q}`);
  assert.equal(row(pl, 'Net revenue').total, 12000); assert.equal(row(pl, 'Cost of goods sold').total, 6000); assert.equal(row(pl, 'Gross profit').total, 6000);
  const pr = (await u.accounts.get('/reports/order-profit')).sections[0].rows[0]; assert.equal(pr.profit, 6000); assert.equal(pr.margin, 50);
  assert.equal((await u.accounts.get(`/records/bank_accounts/${id.bank}`)).row.balance, 514000);
  await balanced();
});

test('expenses, salary, notes and journals keep the balance sheet equal', async () => {
  const ex = await u.accounts.add('expenses', { category: 'Rent', description: 'Rent', bank_account_id: id.bank, amount: 1000, cgst: 90, sgst: 90, itc_eligible: true });
  let pl = await u.accounts.get(`/reports/profit-loss?from=${T}&to=${T}`); assert.equal(row(pl, 'Rent'), undefined, 'unapproved expense is not booked');
  await u.director.act('expenses', ex, 'approve'); pl = await u.accounts.get(`/reports/profit-loss?from=${T}&to=${T}`); assert.equal(row(pl, 'Rent').total, 1000);
  await fails(u.accounts.add('journals', { narration: 'bad', lines: [{ account: '6090', debit: 10 }, { account: '1500', credit: 9 }] }), /must be equal/);
  const jv = await u.accounts.add('journals', { narration: 'Capital', lines: [{ account: '1000', bank_account_id: id.bank, debit: 10000 }, { account: '3000', credit: 10000 }] }); await u.accounts.act('journals', jv, 'post');
  const cn = await u.accounts.add('sales_notes', { type: 'Credit Note', invoice_id: id.inv, reason: 'Rate', lines: [{ description: 'Valve', qty: 1, rate: 100, gst_rate: 18 }] }); await u.accounts.act('sales_notes', cn, 'post');
  await fails(u.accounts.add('sales_notes', { type: 'Credit Note', invoice_id: id.inv, reason: 'Too much', lines: [{ description: 'Valve', qty: 1, rate: 90000, gst_rate: 18 }] }), /more than/);
  const sal = await u.hr.add('salaries', { month: addDays(T, -31), employee_id: u.employee.emp, basic: 10000, hra: 4000, pf: 1200, professional_tax: 200 }); await u.hr.act('salaries', sal, 'post');
  await u.accounts.put(`/records/salaries/${sal}`, { paid_on: T, bank_account_id: id.bank });
  assert.equal((await db.one(`select sum(debit-credit) v from gl_entries where account='2300'`)).v, 0);
  const bs = await u.accounts.get(`/reports/balance-sheet?to=${T}`); assert.match(bs.note, /agrees/); assert.equal(row(bs, 'Total assets').amount, row(bs, 'Total liabilities and equity', 1).amount);
  const tb = await u.accounts.get(`/reports/trial-balance?to=${T}`), t = tb.sections[0].rows.at(-1); assert.equal(t.debit, t.credit);
  const g1 = await u.accounts.get(`/reports/gstr-1?from=${T}`), hsn = g1.sections[5].rows.at(-1); assert.equal(hsn.taxable, 11900); assert.equal(hsn.igst, 2142);
  await balanced();
});

test('cancelling reverses books and stock, in the right order', async () => {
  await fails(u.operations.put(`/records/dispatches/${id.dc}`, { status: 'Cancelled' }), /Cancel the invoice/);
  await fails(u.accounts.act('sales_invoices', id.inv, 'cancel', { remarks: 'x' }), /allocated/);
  await fails(u.purchase.act('material_receipts', id.mrn, 'cancel', { remarks: 'x' }), /already been used/);
  const v = await u.accounts.add('vendor_payments', { vendor_id: id.vendor, bank_account_id: id.bank, amount: 9440, lines: [{ bill_id: id.bill, amount: 9440 }] });
  await fails(u.accounts.act('vendor_payments', v, 'cancel'), /reason/);
  await u.accounts.act('vendor_payments', v, 'cancel', { remarks: 'Wrong vendor' });
  assert.equal((await u.accounts.get(`/records/purchase_invoices/${id.bill}`)).row.outstanding, 9440);
  await u.director.put('/settings/finance', { locked_until: T });
  await fails(u.accounts.add('receipts', { customer_id: id.customer, bank_account_id: id.bank, amount: 1 }), /books are closed/);
  await u.director.put('/settings/finance', { locked_until: '' }); await balanced();
});

test('two people cannot overwrite each other', async () => {
  const a = (await u.sales.get(`/records/customers/${id.customer}`)).row;
  await u.sales.put(`/records/customers/${id.customer}`, { version: a.version, city: 'Surat' });
  assert.equal((await u.accounts.call('PUT', `/records/customers/${id.customer}`, { version: a.version, city: 'Pune' })).status, 409);
});

test('simultaneous issues cannot take more than is in stock', async () => {
  const r = await Promise.all(Array.from({ length: 6 }, () => u.purchase.call('POST', '/records/stock_movements', { type: 'Consumption', item_id: id.body, qty: 1 })));
  assert.equal(r.filter((x) => x.status === 201).length, 2); assert.equal((await u.purchase.get(`/records/items/${id.body}`)).row.on_hand, 0);
});
