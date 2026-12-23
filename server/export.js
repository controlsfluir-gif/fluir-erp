// Excel and PDF output for lists and reports, and printable business documents.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { db, AppError } from './db.js';
import { config } from './config.js';
import { ENTITIES, STATES, can } from './entities.js';
import { get, list } from './crud.js';
import { getSettings } from './settings.js';
import { logoPath } from './files.js';
import { lineTax, sum, r2 } from './gst.js';

const NUM = ['inr', 'num', 'pct'];
export const inr = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
const show = (v, fmt) => (v === null || v === undefined || v === '' ? '' : fmt === 'inr' ? inr(v) : fmt === 'date' ? dmy(v) : fmt === 'pct' ? `${v}%` : fmt === 'num' ? Number(v).toLocaleString('en-IN') : String(v));

/** Turn a list view into the same section shape reports use. */
export async function listAsReport(user, name, q) {
  const e = ENTITIES[name];
  const { rows, total } = await list(user, name, { ...q, page: 1, size: 5000 });
  const fields = e.fields.filter((f) => !f.hidden && f.type !== 'file' && rows.length && f.name in rows[0]);
  const columns = (rows.length ? fields : e.fields.filter((f) => f.list)).map((f) => ({ key: f.type === 'ref' ? `${f.name}_label` : f.name, label: f.label, list: f.list, fmt: { money: 'inr', num: 'num', int: 'num', percent: 'pct', date: 'date' }[f.type] || 'text' }));
  for (const r of rows) for (const f of fields) { if (f.type === 'bool') r[f.name] = r[f.name] ? 'Yes' : 'No'; if (f.type === 'multi') r[f.name] = (r[f.name] || '').replaceAll('|', ', '); }
  const flt = [q.preset && e.presets?.[q.preset]?.[0], q.from && `from ${dmy(q.from)}`, q.to && `to ${dmy(q.to)}`, q.q && `search "${q.q}"`].filter(Boolean).join(', ');
  return { title: e.label, subtitle: flt, sections: [{ columns, rows }], note: total > 5000 ? `Only the first 5,000 of ${total} records are included. Narrow the filters to export the rest.` : '' };
}

export async function toExcel(rep) {
  const { company } = await getSettings();
  const wb = new ExcelJS.Workbook();
  wb.creator = company.name;
  const used = new Set();
  rep.sections.forEach((s, i) => {
    let nm = (s.title || rep.title).replace(/[\\/*?:[\]]/g, ' ').slice(0, 28).trim() || `Sheet ${i + 1}`;
    while (used.has(nm)) nm = `${nm.slice(0, 25)} ${i + 1}`;
    used.add(nm);
    const ws = wb.addWorksheet(nm);
    ws.addRow([company.name + (config.demo ? ' (DEMO DATA)' : '')]).font = { bold: true, size: 13 };
    ws.addRow([[rep.title, rep.subtitle, s.title].filter(Boolean).join(' · ')]).font = { bold: true };
    if (rep.from) ws.addRow([`${dmy(rep.from)} to ${dmy(rep.to)}`]);
    ws.addRow([]);
    const h = ws.addRow(s.columns.map((c) => c.label));
    h.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + (company.brand).slice(1).toUpperCase() } }; });
    ws.views = [{ state: 'frozen', ySplit: h.number }];
    for (const r of s.rows) {
      const row = ws.addRow(s.columns.map((c) => { const v = r[c.key]; return v === null || v === undefined || v === '' ? null : c.fmt === 'date' ? new Date(String(v).slice(0, 10) + 'T00:00:00Z') : c.fmt === 'pct' ? Number(v) / 100 : v; }));
      if (r._style) row.font = { bold: true };
    }
    s.columns.forEach((c, k) => {
      const col = ws.getColumn(k + 1);
      if (c.fmt === 'inr') col.numFmt = '#,##,##0.00;[Red]-#,##,##0.00'; else if (c.fmt === 'pct') col.numFmt = '0.0%'; else if (c.fmt === 'date') col.numFmt = 'dd-mm-yyyy';
      let w = c.label.length; for (const r of s.rows.slice(0, 200)) w = Math.max(w, show(r[c.key], c.fmt).length);
      col.width = Math.min(Math.max(w + 2, 10), 46);
    });
    if (s.rows.length) ws.autoFilter = { from: { row: h.number, column: 1 }, to: { row: h.number + s.rows.length, column: s.columns.length } };
  });
  if (!rep.sections.length) wb.addWorksheet('Report').addRow(['No data for this selection']);
  if (rep.note) { const ws = wb.worksheets.at(-1); ws.addRow([]); ws.addRow([rep.note]); }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---- PDF -----------------------------------------------------------------------------
const finish = (doc) => new Promise((res, rej) => { const b = []; doc.on('data', (x) => b.push(x)); doc.on('end', () => res(Buffer.concat(b))); doc.on('error', rej); doc.end(); });
// The built-in PDF fonts cover Latin text only; replace what they cannot draw.
const lat = (s) => String(s ?? '').replaceAll('₹', 'Rs. ').replace(/[^\x09\x0a\x20-\x7e\xa0-\xff–—‘’“”•…]/g, '?');

async function header(doc, title, right = []) {
  const { company } = await getSettings();
  const L = doc.page.margins.left, W = doc.page.width - L - doc.page.margins.right;
  let x = L, y = doc.page.margins.top;
  const logo = await logoPath(company.logo_file);
  if (logo) { try { doc.image(logo.full, L, y, { fit: [120, 42] }); x = L + 134; } catch { /* unreadable image: print without it */ } }
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#111').text(lat(company.name), x, y, { width: W * 0.6 });
  doc.font('Helvetica').fontSize(8).fillColor('#444').text(lat([company.address, [company.phone, company.email].filter(Boolean).join('  '), company.gstin && `GSTIN ${company.gstin}`].filter(Boolean).join('\n')), { width: W * 0.55 });
  const left = doc.y;
  doc.font('Helvetica-Bold').fontSize(13).fillColor(company.brand).text(lat(title), L + W * 0.55, y, { width: W * 0.45, align: 'right' });
  doc.font('Helvetica').fontSize(8.5).fillColor('#222');
  for (const [k, v] of right) if (v) doc.text(lat(`${k}: ${v}`), L + W * 0.55, doc.y + 1, { width: W * 0.45, align: 'right' });
  doc.y = Math.max(left, doc.y, y + 46) + 6;
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(1.5).strokeColor(company.accent).stroke();
  doc.y += 8; doc.x = L; doc.fillColor('#111');
  return { L, W, company };
}
function grid(doc, cols, rows, { size = 8, W, L }) {
  const pad = 3;
  doc.font('Helvetica').fontSize(size);
  const want = cols.map((c) => { let w = doc.widthOfString(lat(c.label)) + 8; for (const r of rows.slice(0, 150)) w = Math.max(w, doc.widthOfString(lat(show(r[c.key], c.fmt))) + 8); return Math.min(w * 1.06, NUM.includes(c.fmt) || c.fmt === 'date' ? 110 : 190); });
  const tot = want.reduce((a, b) => a + b, 0);
  const w = want.map((x) => (x * W) / tot);
  const height = (vals, bold) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size); return Math.max(...vals.map((v, i) => doc.heightOfString(v || ' ', { width: w[i] - pad * 2 }))) + pad * 2; };
  const draw = (vals, { bold, fill, head }) => {
    const h = height(vals, bold);
    if (doc.y + h > doc.page.height - doc.page.margins.bottom - 14) { doc.addPage(); doc.y = doc.page.margins.top; if (!head) draw(cols.map((c) => lat(c.label)), { bold: true, fill: '#e9eef2', head: true }); }
    const y = doc.y;
    if (fill) doc.rect(L, y, W, h).fill(fill);
    doc.fillColor('#111').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    let x = L;
    vals.forEach((v, i) => { doc.text(v, x + pad, y + pad, { width: w[i] - pad * 2, align: NUM.includes(cols[i].fmt) ? 'right' : 'left' }); x += w[i]; });
    doc.moveTo(L, y + h).lineTo(L + W, y + h).lineWidth(0.4).strokeColor('#c9d1d7').stroke();
    doc.y = y + h; doc.x = L;
  };
  draw(cols.map((c) => lat(c.label)), { bold: true, fill: '#e9eef2', head: true });
  for (const r of rows) draw(cols.map((c) => lat(show(r[c.key], c.fmt))), { bold: !!r._style, fill: r._style === 'total' ? '#f4f6f8' : null });
}
function footers(doc) {
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    const b = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7.5).fillColor('#666').text(`${config.demo ? 'DEMO DATA, not a business record.   ' : ''}Page ${i - start + 1} of ${count}`, doc.page.margins.left, doc.page.height - 24, { width: doc.page.width - doc.page.margins.left * 2, align: 'center' });
    doc.page.margins.bottom = b;
  }
}
export async function toPdf(rep) {
  const wide = Math.max(0, ...rep.sections.map((s) => s.columns.length)) > 6;
  const doc = new PDFDocument({ size: wide ? 'A3' : 'A4', layout: wide ? 'landscape' : 'portrait', margin: 32, bufferPages: true });
  const h = await header(doc, rep.title, [['Period', rep.from && `${dmy(rep.from)} to ${dmy(rep.to)}`], ['For', rep.subtitle]]);
  if (!rep.sections.length) doc.text('No data for this selection.');
  for (const s of rep.sections) {
    if (s.title) { if (doc.y > doc.page.height - 110) doc.addPage(); doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).fillColor('#111').text(lat(s.title), h.L).moveDown(0.3); }
    // A printed page has limited width, so long list exports keep the main columns; Excel has them all.
    const cols = s.columns.length > 14 && s.columns.some((c) => c.list) ? s.columns.filter((c) => c.list) : s.columns;
    if (s.rows.length) grid(doc, cols, s.rows, h); else doc.font('Helvetica').fontSize(8.5).text('Nothing to show.');
  }
  if (rep.note) doc.moveDown(0.8).font('Helvetica-Oblique').fontSize(8).fillColor('#444').text(lat(rep.note), h.L, doc.y, { width: h.W });
  footers(doc);
  return finish(doc);
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`.trim();
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} Hundred ${words(n % 100)}`.trim();
  for (const [v, w] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) if (n >= v) return `${words(Math.floor(n / v))} ${w} ${words(n % v)}`.trim();
}
export const amountInWords = (n) => { const p = Math.round(Math.abs(n) * 100), r = Math.floor(p / 100); return `Rupees ${r ? words(r) : 'Zero'}${p % 100 ? ` and ${words(p % 100)} Paise` : ''} Only`; };

export const PRINTS = { invoice: 'Tax invoice', quotation: 'Quotation', 'purchase-order': 'Purchase order', challan: 'Delivery challan', 'packing-list': 'Packing list', note: 'Credit / debit note', mrn: 'Material receipt note' };
const stateName = (c) => STATES.find((s) => s.value === c)?.label || '';

export async function printDocument(user, name, id, kind) {
  const e = ENTITIES[name];
  if (!e?.print?.includes(kind) || !can(user, name, 'r')) throw new AppError('This document cannot be printed.', 403);
  const d = await get(user, name, id);
  const S = await getSettings();
  const doc = new PDFDocument({ size: 'A4', margin: 34, bufferPages: true });
  const seller = !['purchase-order', 'mrn'].includes(kind) && name !== 'purchase_notes';
  const pid = seller ? d.customer_id : d.vendor_id;
  const party = pid ? await db.one(`select * from ${seller ? 'customers' : 'vendors'} where id=$1`, [pid]) : null;
  const order = d.order_id ? await db.one('select no,po_no,po_date from customer_orders where id=$1', [d.order_id]) : null;
  const draft = d.status === 'Draft' ? ' (DRAFT)' : d.status === 'Cancelled' ? ' (CANCELLED)' : '';
  const title = { invoice: 'TAX INVOICE', quotation: 'QUOTATION', 'purchase-order': 'PURCHASE ORDER', challan: 'DELIVERY CHALLAN', 'packing-list': 'PACKING LIST', note: (d.type || '').toUpperCase(), mrn: 'MATERIAL RECEIPT NOTE' }[kind] + draft;
  const h = await header(doc, title, [['No.', d.no || 'Draft'], ['Date', dmy(d.date || d.dispatch_date)], ['Due date', kind === 'invoice' && dmy(d.due_date)], ['Valid until', kind === 'quotation' && dmy(d.valid_until)], ['Expected delivery', kind === 'purchase-order' && dmy(d.expected_date)], ['Order', order?.no], ['Customer PO', order && `${order.po_no} dated ${dmy(order.po_date)}`], ['E-way bill', d.eway_bill], ['Against', d.invoice_id_label || d.bill_id_label], ['Purchase order', kind === 'mrn' && d.purchase_order_id_label]]);
  if (party) {
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#555').text(seller ? (kind === 'challan' || kind === 'packing-list' ? 'CONSIGNEE' : 'BILL TO') : 'VENDOR', h.L);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text(lat(party.name));
    doc.font('Helvetica').fontSize(8.5).text(lat([d.delivery_address || party.address, [party.city, party.pincode].filter(Boolean).join(' '), `State: ${stateName(party.state)}`, party.gstin && `GSTIN ${party.gstin}`, d.place_of_supply && `Place of supply: ${stateName(d.place_of_supply)}`].filter(Boolean).join('\n')), { width: h.W * 0.65 });
    doc.moveDown(0.8);
  }
  const facts = (pairs) => { const p = pairs.filter(([, v]) => v); if (p.length) doc.font('Helvetica').fontSize(8.5).text(lat(p.map(([k, v]) => `${k}: ${v}`).join('     ')), h.L, doc.y, { width: h.W }).moveDown(0.6); };
  const col = (key, label, fmt) => ({ key, label, fmt });
  const lines = d.lines.map((l, i) => ({ ...l, sn: i + 1, item: l.item_id_label, wo: l.production_order_id_label }));
  if (['invoice', 'quotation', 'purchase-order', 'note'].includes(kind)) {
    if (d.subject) facts([['Subject', d.subject]]);
    if (d.reason) facts([['Reason', d.reason]]);
    const money = lines.some((l) => l.rate !== undefined);
    grid(doc, [col('sn', '#'), col('description', 'Description'), col('hsn', 'HSN/SAC'), col('qty', 'Qty', 'num'), col('uom', 'Unit'), ...(money ? [col('rate', 'Rate', 'inr'), ...(lines.some((l) => l.discount_pct) ? [col('discount_pct', 'Disc', 'pct')] : []), col('gst_rate', 'GST', 'pct'), col('amount', 'Amount', 'inr')] : [])], lines, h);
    if (money) {
      doc.y += 6;
      const top = doc.y, right = [['Taxable value', d.taxable], ...(d.igst > 0 ? [['IGST', d.igst]] : d.cgst > 0 ? [['CGST', d.cgst], ['SGST', d.sgst]] : []), ['Round off', d.round_off || null], ['Total (Rs.)', d.total]].filter(([, x]) => x !== null);
      if (top > doc.page.height - 190) doc.addPage();
      const y0 = doc.y;
      for (const [k, x] of right) { const y = doc.y, b = k.startsWith('Total'); doc.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(b ? 10 : 8.5); doc.text(k, h.L + h.W * 0.6, y, { width: h.W * 0.2 }); doc.text(inr(x), h.L + h.W * 0.8, y, { width: h.W * 0.2 - 3, align: 'right' }); doc.y = y + (b ? 15 : 12); }
      const y1 = doc.y;
      doc.font('Helvetica').fontSize(8.5).text(amountInWords(d.total), h.L, y0, { width: h.W * 0.55 });
      doc.y = Math.max(y1, doc.y) + 6; doc.x = h.L;
      if (kind === 'invoice') {
        const kindOf = d.supply_type !== 'Regular' ? 'zero' : d.place_of_supply === S.company.state ? 'intra' : 'inter', m = new Map();
        for (const l of lines) { const k = `${l.hsn}|${l.gst_rate}`, t = lineTax(l.amount, l.gst_rate, kindOf), g = m.get(k) || { hsn: l.hsn, rate: l.gst_rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 }; g.taxable = r2(g.taxable + l.amount); for (const x of ['cgst', 'sgst', 'igst']) g[x] = r2(g[x] + t[x]); m.set(k, g); }
        const tx = [...m.values()];
        grid(doc, [col('hsn', 'HSN/SAC'), col('rate', 'Rate', 'pct'), col('taxable', 'Taxable', 'inr'), col('cgst', 'CGST', 'inr'), col('sgst', 'SGST', 'inr'), col('igst', 'IGST', 'inr')], [...tx, { hsn: 'Total', ...Object.fromEntries(['taxable', 'cgst', 'sgst', 'igst'].map((k) => [k, sum(tx, k)])), _style: 'total' }], { ...h, size: 7.5 });
        if (kindOf === 'zero') doc.moveDown(0.4).fontSize(8).text('Supply meant for export or SEZ under Letter of Undertaking without payment of integrated tax.', h.L);
        doc.moveDown(0.5).fontSize(8).text('Tax payable on reverse charge: No', h.L);
      }
    }
  } else if (kind === 'mrn') {
    facts([['Vendor challan', d.challan_no], ['Vehicle', d.vehicle_no], ['Inspection', d.inspection_status]]);
    grid(doc, [col('sn', '#'), col('item', 'Material'), col('heat_no', 'Heat / batch'), col('qty_received', 'Received', 'num'), col('qty_accepted', 'Accepted', 'num'), col('qty_rejected', 'Rejected', 'num'), col('remarks', 'Remarks')], lines, h);
  } else {
    facts([['Transporter', d.transporter], ['LR no.', d.lr_no], ['Vehicle', d.vehicle_no], ['Freight', d.freight_terms]]);
    const pack = kind === 'packing-list';
    const cols = [col('sn', '#'), col('description', 'Description'), col('wo', 'Production order'), col('qty', 'Qty', 'num'), col('package_no', 'Package no.'), col('package_type', 'Type'), ...(pack ? [col('dimensions', 'Dimensions (mm)'), col('net_weight', 'Net kg', 'num'), col('gross_weight', 'Gross kg', 'num')] : [])];
    grid(doc, cols, [...lines, { description: `Total, ${new Set(lines.map((l) => l.package_no).filter(Boolean)).size || lines.length} package(s)`, qty: sum(lines, 'qty'), net_weight: sum(lines, 'net_weight'), gross_weight: sum(lines, 'gross_weight'), _style: 'total' }], h);
  }
  doc.moveDown(0.8);
  const terms = [d.payment_terms && `Payment terms: ${d.payment_terms}`, d.delivery_terms && `Delivery terms: ${d.delivery_terms}`, d.terms, d.notes, kind === 'invoice' && S.finance.invoice_terms, ['invoice', 'quotation'].includes(kind) && S.company.bank_details && `Bank details: ${S.company.bank_details}`].filter(Boolean).join('\n');
  if (terms) doc.font('Helvetica').fontSize(8).fillColor('#333').text(lat(terms), h.L, doc.y, { width: h.W });
  if (doc.y > doc.page.height - 120) doc.addPage();
  doc.y = Math.max(doc.y + 26, doc.y);
  const y = doc.y;
  if (['challan', 'packing-list', 'mrn'].includes(kind)) doc.font('Helvetica').fontSize(8.5).text(kind === 'mrn' ? 'Received and inspected by' : 'Received in good condition by', h.L, y + 34);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#111').text(lat(`For ${S.company.name}`), h.L + h.W * 0.5, y, { width: h.W * 0.5, align: 'right' });
  doc.font('Helvetica').text('Authorised signatory', h.L + h.W * 0.5, y + 34, { width: h.W * 0.5, align: 'right' });
  footers(doc);
  return { buf: await finish(doc), name: `${kind}-${(d.no || 'draft').replaceAll('/', '-')}.pdf` };
}
