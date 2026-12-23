// Demonstration data. Runs only in demo mode, against the separate demo database.
// A year of trading is replayed through the same validation and posting rules real users go through.
// All people, companies, GSTINs and figures are fictional.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import PDFDocument from 'pdfkit';
import { config } from './config.js';
import { db, openDb, assertFree, today, addDays, addMonths, monthStart, monthEnd } from './db.js';
import { migrate } from './schema.js';
import { hashPassword } from './auth.js';
import { save, act } from './crud.js';
import { saveSetting, getSettings } from './settings.js';
import { saveFile } from './files.js';
import { gstinCheckDigit, r2 } from './gst.js';
import { position } from './finance.js';
import { STAGES } from './entities.js';

const PASSWORD = 'FluirDemo2026';
const ROLE_USERS = [['director', 'Arjun Mehta', 'Director'], ['production', 'Suresh Patil', 'Production Manager'], ['operations', 'Neha Kulkarni', 'Operations Manager'], ['accounts', 'Ramesh Iyer', 'Accounts Manager'], ['purchase', 'Farida Shaikh', 'Purchase Manager'], ['quality', 'Vikram Rao', 'Quality Manager'], ['sales', 'Priya Nair', 'Sales Manager'], ['hr', 'Kavita Deshmukh', 'HR Manager'], ['employee', 'Imran Khan', 'Machinist']];
export const DEMO_LOGINS = ROLE_USERS.map(([role, name, title]) => ({ role, name, title, email: `${role}@demo.example.com`, password: PASSWORD }));

let s = 20261;
const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), of = (a) => a[int(0, a.length - 1)];
const gstin = (st, n) => { const b = `${st}ZZZZZ${String(n).padStart(4, '0')}Z1Z`; return b + gstinCheckDigit(b); };

const STAFF = [['Anil Jadhav', 'Production', 'Assembly Supervisor', 42000], ['Deepak Shinde', 'Production', 'Machine Shop Supervisor', 41000], ['Ravi Kumar', 'Production', 'Fitter', 26000], ['Sanjay Pawar', 'Production', 'Assembler', 24000], ['Mahesh Gaikwad', 'Production', 'Assembler', 23500], ['Lakshmi Menon', 'Quality', 'QC Engineer', 38000], ['Ajay Thakur', 'Quality', 'Testing Technician', 27000], ['Rohit Verma', 'Sales', 'Sales Engineer', 45000], ['Sneha Joshi', 'Sales', 'Sales Engineer', 43000], ['Pooja Bhatt', 'Accounts', 'Accountant', 34000], ['Manoj Yadav', 'Stores', 'Store Keeper', 25000], ['Ganesh More', 'Dispatch', 'Dispatch Assistant', 23000], ['Asha Pillai', 'Operations', 'Project Coordinator', 36000]];
const CUSTOMERS = [['Sahyadri Water Projects', '27', 'Pune', 'Water & Wastewater', 30], ['Narmada Process Industries', '24', 'Vadodara', 'Chemical & Process', 45], ['Kaveri EPC Contractors', '33', 'Chennai', 'EPC Contractor', 45], ['Godavari Thermal Services', '36', 'Hyderabad', 'Power', 60], ['Aravalli Petrochem', '08', 'Jaipur', 'Oil & Gas', 45], ['Konkan Steel Works', '27', 'Ratnagiri', 'Steel & Metals', 30], ['Vindhya Pharma Utilities', '23', 'Indore', 'Pharma & Food', 30], ['Sutlej Municipal Works (demo)', '03', 'Ludhiana', 'Government / PSU', 60], ['Deccan Valve Traders', '29', 'Bengaluru', 'Dealer', 15]];
const VENDORS = [['Shivneri Castings', '27', 'Kolhapur', 'Castings', 45], ['Panchavati Forge', '27', 'Nashik', 'Forgings', 30], ['Rajkot Precision Parts', '24', 'Rajkot', 'Machining / Job Work', 30], ['Coimbatore Actuation', '33', 'Coimbatore', 'Actuators', 30], ['Ludhiana Fasteners', '03', 'Ludhiana', 'Fasteners', 15], ['Mumbai Seals & Consumables', '27', 'Mumbai', 'Consumables', 30], ['Western Roadlines', '27', 'Pune', 'Transport', 15]];
// code, description, category, grade, uom, rate, vendor, opening qty, min, reorder
const ITEMS = [
  ['CST-BV-100', 'Butterfly valve body casting DN100', 'Castings', 'CI FG260', 'Nos', 780, 0, 25, 10, 20], ['CST-BV-200', 'Butterfly valve body casting DN200', 'Castings', 'WCB', 'Nos', 3650, 0, 14, 5, 12], ['CST-BV-300', 'Butterfly valve body casting DN300', 'Castings', 'WCB', 'Nos', 7900, 0, 6, 3, 8], ['BDY-BL-050', 'Ball valve body DN50, 3 piece', 'Valve Bodies', 'CF8M', 'Nos', 2350, 0, 30, 15, 25], ['BDY-BL-080', 'Ball valve body DN80, 2 piece', 'Valve Bodies', 'WCB', 'Nos', 3100, 0, 18, 10, 20], ['BDY-GT-150', 'Gate valve body and bonnet DN150', 'Valve Bodies', 'WCB', 'Nos', 8900, 0, 8, 4, 8],
  ['FRG-ST-025', 'Forged stem blank 25 mm', 'Forgings', 'SS 410', 'Nos', 420, 1, 80, 40, 60], ['DSC-100', 'Disc DN100', 'Discs', 'CF8M', 'Nos', 640, 2, 30, 10, 20], ['DSC-200', 'Disc DN200', 'Discs', 'CF8M', 'Nos', 2450, 2, 12, 6, 12], ['DSC-300', 'Disc DN300', 'Discs', 'CF8M', 'Nos', 5200, 2, 5, 3, 6], ['SHF-020', 'Valve shaft 20 mm', 'Shafts', 'SS 410', 'Nos', 380, 1, 60, 25, 40], ['SHF-032', 'Valve shaft 32 mm', 'Shafts', 'SS 431', 'Nos', 890, 1, 28, 12, 20],
  ['BLL-050', 'Ball DN50, polished', 'Ball Valve Components', 'CF8M', 'Nos', 760, 2, 35, 15, 25], ['BLL-080', 'Ball DN80, polished', 'Ball Valve Components', 'CF8M', 'Nos', 1480, 2, 16, 8, 16], ['ACT-DA-083', 'Pneumatic actuator double acting 83 mm', 'Actuators', 'Aluminium', 'Nos', 4300, 3, 12, 5, 10], ['ACT-SR-125', 'Pneumatic actuator spring return 125 mm', 'Actuators', 'Aluminium', 'Nos', 9800, 3, 6, 3, 6], ['PNA-SOL-24', 'Solenoid valve 5/2, 24 V DC', 'Pneumatic Accessories', 'Aluminium', 'Nos', 1650, 3, 22, 10, 18], ['ELA-LSB-01', 'Limit switch box, 2 SPDT', 'Electrical Accessories', 'Aluminium', 'Nos', 1950, 3, 14, 10, 16],
  ['FST-M16-65', 'Stud and nut M16 x 65', 'Fasteners', 'B7 / 2H', 'Set', 34, 4, 2600, 800, 1500], ['CNS-PTFE-S', 'PTFE seat and seal kit', 'Consumables', 'RPTFE', 'Set', 310, 5, 160, 60, 120], ['CNS-EPDM-L', 'EPDM liner', 'Consumables', 'EPDM', 'Nos', 460, 5, 70, 30, 60], ['CNS-PNT-E', 'Epoxy paint, blue', 'Consumables', 'Epoxy', 'Ltr', 395, 5, 14, 20, 40],
  ['FG-BFV-100', 'Butterfly valve DN100 PN16 wafer', 'Finished Goods', 'CI', 'Nos', null, null, 0, 0, 0], ['FG-BFV-200', 'Butterfly valve DN200 Class 150', 'Finished Goods', 'WCB', 'Nos', null, null, 0, 0, 0], ['FG-BFV-300A', 'Actuated butterfly valve DN300 Class 150', 'Finished Goods', 'WCB', 'Nos', null, null, 0, 0, 0], ['FG-BLV-050', 'Ball valve DN50 Class 800 socket weld', 'Finished Goods', 'CF8M', 'Nos', null, null, 0, 0, 0], ['FG-BLV-080A', 'Actuated ball valve DN80 Class 150', 'Finished Goods', 'WCB', 'Nos', null, null, 0, 0, 0], ['FG-GTV-150', 'Gate valve DN150 Class 300', 'Finished Goods', 'WCB', 'Nos', null, null, 0, 0, 0],
];
const PRODUCTS = [
  { fg: 'FG-BFV-100', d: 'Wafer butterfly valve, lever operated', t: 'Butterfly Valve', z: 'DN100 (4")', p: 'PN 16', m: 'CI IS 210 FG260', e: 'Wafer', rate: 5450, q: [60, 140], bom: { 'CST-BV-100': 1, 'DSC-100': 1, 'SHF-020': 1, 'CNS-EPDM-L': 1, 'FST-M16-65': 4 } },
  { fg: 'FG-BFV-200', d: 'Double flanged butterfly valve, gear operated', t: 'Butterfly Valve', z: 'DN200 (8")', p: 'Class 150', m: 'ASTM A216 WCB', e: 'Flanged RF', rate: 16800, q: [24, 50], bom: { 'CST-BV-200': 1, 'DSC-200': 1, 'SHF-032': 1, 'CNS-EPDM-L': 1, 'FST-M16-65': 8 } },
  { fg: 'FG-BFV-300A', d: 'Butterfly valve with spring return actuator', t: 'Butterfly Valve', z: 'DN300 (12")', p: 'Class 150', m: 'ASTM A216 WCB', e: 'Lug', rate: 57500, q: [8, 20], bom: { 'CST-BV-300': 1, 'DSC-300': 1, 'SHF-032': 1, 'ACT-SR-125': 1, 'ELA-LSB-01': 1, 'PNA-SOL-24': 1, 'FST-M16-65': 12 } },
  { fg: 'FG-BLV-050', d: 'Three piece ball valve', t: 'Ball Valve', z: 'DN50 (2")', p: 'Class 800', m: 'ASTM A351 CF8M', e: 'Socket Weld', rate: 8450, q: [40, 110], bom: { 'BDY-BL-050': 1, 'BLL-050': 1, 'FRG-ST-025': 1, 'CNS-PTFE-S': 1, 'FST-M16-65': 4 } },
  { fg: 'FG-BLV-080A', d: 'Ball valve with double acting actuator', t: 'Ball Valve', z: 'DN80 (3")', p: 'Class 150', m: 'ASTM A216 WCB', e: 'Flanged RF', rate: 27400, q: [16, 40], bom: { 'BDY-BL-080': 1, 'BLL-080': 1, 'FRG-ST-025': 1, 'CNS-PTFE-S': 1, 'ACT-DA-083': 1, 'ELA-LSB-01': 1, 'PNA-SOL-24': 1, 'FST-M16-65': 8 } },
  { fg: 'FG-GTV-150', d: 'Gate valve, bolted bonnet, rising stem', t: 'Gate Valve', z: 'DN150 (6")', p: 'Class 300', m: 'ASTM A216 WCB', e: 'Flanged RF', rate: 21200, q: [20, 46], bom: { 'BDY-GT-150': 1, 'FRG-ST-025': 1, 'CNS-PTFE-S': 1, 'FST-M16-65': 12 } },
];

export async function seedIfEmpty() {
  if (!config.demo) throw new Error('Demonstration data can only be loaded in demo mode.');
  if (await db.one(`select 1 from settings where key='demo_loaded'`)) return;
  if (await db.one('select 1 from users limit 1')) throw new Error('The demonstration data was only partly loaded. Run: npm run demo:reset');
  console.log('Loading demonstration data. This takes a minute the first time.');
  await seed();
  await db.query(`insert into settings(key,value) values ('demo_loaded','{}'::jsonb)`);
}

async function seed() {
  const T = today(), D = (n) => addDays(T, n);
  await saveSetting('company', { ...(await getSettings()).company, state: '27', gstin: gstin('27', 1), address: 'Demo address, Industrial Area, Maharashtra 000000', phone: '+91 00000 00000', email: 'office@demo.example.com', bank_details: 'Demo Bank, A/c 0000000000, IFSC DEMO0000000' });

  const root = { id: null, name: 'Demo setup', role: 'director', employee_id: null, ip: null };
  const E = {}, U = {};
  let n = 0;
  const emp = async (name, department, designation, gross) => { const r = await save(root, 'employees', null, { code: `FC-${String(++n).padStart(3, '0')}`, name, department, designation, monthly_gross: gross, joined_on: D(-int(500, 2800)), phone: `+91 00000 ${String(10000 + n)}`, email: `${name.toLowerCase().replace(/\W+/g, '.')}@demo.example.com`, status: 'Active' }); E[name] = r.id; return r.id; };
  const dept = { director: 'Management', production: 'Production', operations: 'Operations', accounts: 'Accounts', purchase: 'Purchase', quality: 'Quality', sales: 'Sales', hr: 'Human Resources', employee: 'Production' };
  const pay = { director: 150000, employee: 28000 };
  const hash = await hashPassword(PASSWORD);
  for (const [role, name, title] of ROLE_USERS) {
    const id = await emp(name, dept[role], title, pay[role] || 68000);
    const u = await db.one('insert into users(name,email,password_hash,role,employee_id) values ($1,$2,$3,$4,$5) returning id', [name, `${role}@demo.example.com`, hash, role, id]);
    U[role] = { id: u.id, name, role, employee_id: id, ip: null, department: dept[role] };
  }
  for (const x of STAFF) await emp(...x);
  const C = [], V = [], I = {}, P = {};
  for (const [i, [name, state, city, segment, payment_days]] of CUSTOMERS.entries()) C.push({ id: (await save(U.sales, 'customers', null, { name, state, city, segment, payment_days, gstin: gstin(state, 100 + i), contact_person: of(['A. Shah', 'R. Menon', 'S. Gupta', 'M. Reddy', 'K. Singh']), phone: `+91 00000 2${String(1000 + i)}`, email: `purchase${i + 1}@customer.example.com`, address: `Plot ${int(3, 90)}, Industrial Estate`, credit_limit: 5000000 })).id, state, payment_days, late: [0, 6, 0, 24, 12, 0, 3, 38, 0][i] });
  for (const [i, [name, state, city, category, payment_days]] of VENDORS.entries()) V.push({ id: (await save(U.purchase, 'vendors', null, { name, state, city, category, payment_days, gstin: gstin(state, 200 + i), contact_person: of(['P. Desai', 'N. Kaur', 'T. Raman']), phone: `+91 00000 3${String(1000 + i)}`, msme: i % 2 === 0 })).id, payment_days });
  const bank = (await save(U.accounts, 'bank_accounts', null, { name: 'Demo Bank current account', type: 'Bank', account_no: '0000000000', opening_balance: 9500000, opening_date: D(-366), branch: 'Main' })).id;
  const cash = (await save(U.accounts, 'bank_accounts', null, { name: 'Petty cash', type: 'Cash', opening_balance: 150000, opening_date: D(-366) })).id;
  for (const [code, description, category, grade, uom, rate, v, open, min_stock, reorder_level] of ITEMS) {
    I[code] = { id: (await save(U.purchase, 'items', null, { code, description, category, grade, uom, purchase_rate: rate, vendor_id: v === null ? null : V[v].id, min_stock, reorder_level, location: `${category === 'Finished Goods' ? 'FG' : 'RM'}-${String.fromCharCode(65 + int(0, 4))}${int(1, 9)}`, hsn: category === 'Fasteners' ? '7318' : category === 'Consumables' ? '3926' : '8481' })).id, v, rate, description, uom };
    if (open) await save(U.purchase, 'stock_movements', null, { date: D(-365), type: 'Opening', item_id: I[code].id, qty: open, rate, remarks: 'Opening stock' });
  }
  const jv = async (date, narration, lines) => { const r = await save(U.accounts, 'journals', null, { date, narration, lines }); await act(U.accounts, 'journals', r.id, 'post'); };
  await jv(D(-365), 'Opening fixed assets, capital and term loan', [{ account: '1500', debit: 8500000 }, { account: '3000', credit: 5000000 }, { account: '2400', credit: 3500000 }]);

  const file = {};
  for (const t of ['MTC 3.1', 'Hydrotest Certificate', 'Certificate of Conformity', 'Dimension Report', 'Approved Drawing', 'Proof of delivery']) {
    const doc = new PDFDocument({ size: 'A4' }), b = []; doc.on('data', (x) => b.push(x)); const end = new Promise((r) => doc.on('end', r));
    doc.fontSize(22).text('DEMONSTRATION DOCUMENT').moveDown().fontSize(14).text(t).moveDown().fontSize(11).text('This sample file shows how documents are stored in the ERP. It is not a real certificate.'); doc.end(); await end;
    file[t] = (await saveFile(t === 'Proof of delivery' ? U.operations : U.quality, t === 'Proof of delivery' ? 'dispatches' : 'documents', `demo-${t.toLowerCase().replace(/\W+/g, '-')}.pdf`, Buffer.concat(b))).id;
  }

  // Build a timetable of events, then replay it in date order.
  const ev = [];
  const at = (day, fn) => { if (day <= 0) ev.push({ day, k: ev.length, fn: () => fn(D(day)) }); };
  const eng = [E['Rohit Verma'], E['Sneha Joshi'], U.sales.employee_id], line = [E['Anil Jadhav'], E['Deepak Shinde']];
  const who = [U.purchase.employee_id, E['Lakshmi Menon'], E['Deepak Shinde'], U.employee.employee_id, E['Ravi Kumar'], E['Sanjay Pawar'], E['Ajay Thakur'], E['Lakshmi Menon'], E['Lakshmi Menon'], E['Ganesh More'], E['Ganesh More']];
  const PO_DAYS = [-352, -340, -327, -318, -306, -293, -281, -270, -262, -249, -238, -226, -215, -203, -190, -181, -168, -155, -147, -134, -121, -110, -98, -86, -74, -66, -57, -48, -39, -30, -21, -12, -5];

  PO_DAYS.forEach((po, i) => {
    const c = C[(i * 4 + 1) % C.length], prods = i % 4 === 1 ? [PRODUCTS[i % 6], PRODUCTS[(i + 3) % 6]] : [PRODUCTS[(i * 5 + 2) % 6]];
    const lines = prods.map((p) => ({ p, qty: int(...p.q) * 2, rate: Math.round((p.rate * (0.97 + rnd() * 0.08)) / 10) * 10 }));
    const slip = i === 24 ? 19 : [0, 0, 11, 0, 4, 0, 19][i % 7], o = { lines };
    const val = lines.reduce((a, l) => a + l.qty * l.rate, 0), adv = i % 3 === 0 ? Math.round((val * 0.25) / 1000) * 1000 : 0, en = eng[i % 3];
    at(po - 24, async (d) => { o.enq = (await save(U.sales, 'enquiries', null, { date: d, customer_id: c.id, subject: `${prods.map((p) => p.d).join(' and ')} for ${of(['plant expansion', 'pipeline project', 'annual contract', 'maintenance stock'])}`, source: of(['Existing Customer', 'Referral', 'Website', 'Exhibition']), rfq_received_on: d, rfq_ref: `RFQ-${1000 + i}`, estimated_value: Math.round(val / 1000) * 1000, sales_engineer_id: en, stage: 'RFQ Received', quote_due: addDays(d, 7) })).id; });
    at(po - 18, async (d) => { o.qt = (await save(U.sales, 'quotations', null, { date: d, enquiry_id: o.enq, customer_id: c.id, subject: `Offer for ${prods.map((p) => p.t.toLowerCase()).join(' and ')}s`, valid_until: addDays(d, 45), sales_engineer_id: en, status: 'Submitted', submitted_on: d, payment_terms: `${adv ? '25% advance, balance' : 'Payment'} within ${c.payment_days} days`, delivery_terms: 'Ex-works, 9 to 10 weeks', lines: lines.map((l) => ({ description: `${l.p.d}, ${l.p.z}, ${l.p.p}, ${l.p.m}`, hsn: '8481', qty: l.qty, rate: l.rate, gst_rate: 18 })) })).id; });
    at(po - 9, async (d) => { await save(U.sales, 'follow_ups', null, { date: d, customer_id: c.id, enquiry_id: o.enq, subject: 'Discuss offer and delivery', mode: of(['Call', 'Visit', 'Email']), owner_id: en, status: 'Done', outcome: 'Customer reviewing the offer' }); });
    at(po, async (d) => { o.id = (await save(U.operations, 'customer_orders', null, { customer_id: c.id, quotation_id: o.qt, po_no: `PO/${4500 + i * 7}`, po_date: d, deadline: addDays(d, 72), advance_required: adv, responsible_id: i % 2 ? U.operations.employee_id : E['Asha Pillai'], stage: adv ? 'Awaiting Advance' : 'Confirmed', confirmed_on: adv ? null : d, next_action: 'Release production order', next_action_date: addDays(d, 5), delivery_terms: 'Ex-works', lines: lines.map((l) => ({ description: l.p.d, valve_type: l.p.t, valve_size: l.p.z, pressure_class: l.p.p, moc: l.p.m, end_connection: l.p.e, qty: l.qty, rate: l.rate, gst_rate: 18 })) })).id; });
    if (adv && i !== 30) at(po + 4, async (d) => { o.adv = (await save(U.accounts, 'receipts', null, { date: d, customer_id: c.id, order_id: o.id, bank_account_id: bank, mode: 'NEFT', reference: `DEMOUTR${10000 + i}`, amount: adv, remarks: 'Advance' })).id; await save(U.operations, 'customer_orders', o.id, { stage: 'Confirmed', confirmed_on: d }); });

    lines.forEach((l, j) => {
      const st = [[5, 22], [22, 24], [24, 34 + (slip > 10 ? slip : 0)], [34, 44 + slip], [44, 48 + slip], [48, 54 + slip], [54, 56 + slip], [56, 58 + slip], [58, 60 + slip], [60, 62 + slip]].map(([a, b], k) => [po + (k > 2 ? a + (slip > 10 && k === 3 ? slip : k > 3 ? slip : 0) : a), po + b]);
      const need = Object.entries(l.p.bom);
      at(po + 5, async (d) => {
        l.id = (await save(U.production, 'production_orders', null, { order_id: o.id, customer_id: c.id, description: l.p.d, valve_type: l.p.t, valve_size: l.p.z, pressure_class: l.p.p, moc: l.p.m, end_connection: l.p.e, quantity: l.qty, item_id: I[l.p.fg].id, planned_start: d, expected_completion: addDays(D(po), 64), supervisor_id: line[(i + j) % 2], priority: i % 6 === 0 ? 'High' : 'Normal' })).id;
        for (const [code, q] of need) await save(U.production, 'production_materials', null, { production_order_id: l.id, item_id: I[code].id, qty_required: q * l.qty });
        l.st = await db.query('select id from production_stages where production_order_id=$1 order by seq', [l.id]);
        for (const [k, x] of l.st.entries()) await db.query('update production_stages set assigned_to=$1 where id=$2', [who[k], x.id]);
        await db.query(`update customer_orders set next_action=$1, next_action_date=$2 where id=$3`, ['Review material receipt', addDays(d, 14), o.id]);
      });
      const byV = {};
      for (const [code, q] of need) (byV[I[code].v] ??= []).push({ code, qty: Math.ceil(q * l.qty * (code === 'FST-M16-65' ? 1 : 1.02)) });
      for (const [v, its] of Object.entries(byV)) {
        const x = {}, ven = V[v];
        const late = i === PO_DAYS.length - 4 && v === '3' ? 60 : 0; // one supplier delivery is still outstanding
        at(po + 6, async (d) => {
          const app = !(i >= PO_DAYS.length - 2);
          if (Number(v) === 0) { x.pr = (await save(U.production, 'requisitions', null, { date: d, requested_by: U.production.employee_id, production_order_id: l.id, required_by: addDays(d, 16), lines: its.map((t) => ({ item_id: I[t.code].id, qty: t.qty })) })).id; if (app) await act(U.director, 'requisitions', x.pr, 'approve'); }
          x.po = (await save(U.purchase, 'purchase_orders', null, { date: d, vendor_id: ven.id, requisition_id: x.pr, production_order_id: l.id, expected_date: addDays(d, 15), payment_terms: `${ven.payment_days} days from bill`, lines: its.map((t) => ({ item_id: I[t.code].id, description: I[t.code].description, hsn: '8481', qty: t.qty, uom: I[t.code].uom, rate: r2(I[t.code].rate * (0.98 + rnd() * 0.06)), gst_rate: 18 })) })).id;
          if (app || Number(v) > 3) await act(U.director, 'purchase_orders', x.po, 'approve');
        });
        at(po + 21 + late, async (d) => {
          const rej = Number(v) === 0 && i % 8 === 3 ? 1 : 0;
          x.mrn = (await save(U.purchase, 'material_receipts', null, { date: d, purchase_order_id: x.po, challan_no: `CH-${int(1000, 9999)}`, vehicle_no: `MH12 XX ${int(1000, 9999)}`, lines: its.map((t, k) => ({ item_id: I[t.code].id, qty_received: t.qty, qty_accepted: po + 22 + late <= 0 ? t.qty - (k === 0 ? rej : 0) : 0, qty_rejected: po + 22 + late <= 0 && k === 0 ? rej : 0, heat_no: Number(v) < 2 ? `H${int(10000, 99999)}` : null })) })).id;
          x.rej = rej;
        });
        at(po + 22 + late, async (d) => {
          const q = its.reduce((a, t) => a + t.qty, 0);
          if (Number(v) < 3) await save(U.quality, 'inspections', null, { type: 'Incoming Material', date: d, material_receipt_id: x.mrn, item_id: I[its[0].code].id, qty_inspected: q, qty_accepted: q - x.rej, qty_rejected: x.rej, result: x.rej ? 'Conditional' : 'Pass', inspector_id: E['Lakshmi Menon'], observations: x.rej ? 'Porosity on one casting, returned to supplier' : null });
          await act(U.purchase, 'material_receipts', x.mrn, 'post');
        });
        at(po + 24 + late, async (d) => {
          const [p] = await db.query('select * from purchase_orders where id=$1', [x.po]); const pl = await db.query('select * from purchase_orders_lines where parent_id=$1 order by line_no', [x.po]);
          x.bill = (await save(U.accounts, 'purchase_invoices', null, { bill_no: `${VENDORS[v][0].slice(0, 3).toUpperCase()}/${1000 + i * 10 + j}`, date: d, vendor_id: ven.id, purchase_order_id: p.id, cost_head: 'Materials', in_gstr2b: po + 24 < -40, lines: pl.map((t) => ({ item_id: t.item_id, description: t.description, hsn: t.hsn, qty: t.qty, uom: t.uom, rate: t.rate, gst_rate: t.gst_rate })) })).id;
          if (po + 26 <= 0) await act(U.accounts, 'purchase_invoices', x.bill, 'post');
          if (x.rej) { const t = pl[0]; const dn = await save(U.accounts, 'purchase_notes', null, { type: 'Debit Note', date: d, bill_id: x.bill, reason: 'Rejected casting returned', lines: [{ description: t.description, hsn: t.hsn, qty: x.rej, uom: t.uom, rate: t.rate, gst_rate: t.gst_rate }] }); await act(U.accounts, 'purchase_notes', dn.id, 'post'); }
        });
        at(po + 24 + late + ven.payment_days + int(-4, 5), async (d) => {
          const [b] = await db.query(`select b.*, b.total-coalesce((select sum(total) from purchase_notes n where n.bill_id=b.id and n.status='Posted'),0) open from purchase_invoices b where id=$1`, [x.bill]);
          if (b.status === 'Posted') await save(U.accounts, 'vendor_payments', null, { date: d, vendor_id: ven.id, bank_account_id: bank, mode: 'RTGS', reference: `DEMOPAY${int(10000, 99999)}`, amount: b.open, lines: [{ bill_id: b.id, amount: b.open }] });
        });
      }
      const hold = i === PO_DAYS.length - 4;
      at(po + 24, async (d) => {
        for (const [code, q] of need) {
          const { on_hand } = (await db.one('select on_hand from v_stock where item_id=$1', [I[code].id])) || { on_hand: 0 };
          const qty = Math.min(on_hand, q * l.qty); if (qty > 0) await save(U.production, 'stock_movements', null, { date: d, type: 'Issue to Production', item_id: I[code].id, qty, production_order_id: l.id });
        }
      });
      st.forEach(([a, b], k) => {
        if (hold && k > 2) return;
        at(a, async (d) => { await save(U.production, 'production_stages', l.st[k].id, { status: 'In Progress', start_date: d }); });
        at(b, async (d) => {
          await save(U.production, 'production_stages', l.st[k].id, { status: 'Completed', completion_date: d, remarks: k === 3 && slip > 10 ? 'Machine breakdown delayed this stage' : null });
          if (k === 3 && slip > 10) await save(U.operations, 'customer_orders', o.id, { delay_reason: 'Machine breakdown in the machine shop', pending_activities: 'Assembly and testing' });
          if (k === 6) {
            const bad = i % 5 === 2 ? 2 : i % 5 === 4 ? 1 : 0;
            for (const [type, std, bar, med] of [['Hydrostatic Test', 'API 598', 30, 'Water'], ['Seat Leakage Test', 'API 598', 22, 'Water']]) await save(U.quality, 'inspections', null, { type, date: d, production_order_id: l.id, standard: std, test_pressure: bar, duration_min: 2, test_medium: med, qty_inspected: l.qty, qty_accepted: l.qty - (type[0] === 'S' ? bad : 0), qty_rework: type[0] === 'S' ? bad : 0, result: type[0] === 'S' && bad ? 'Conditional' : 'Pass', inspector_id: E['Ajay Thakur'], observations: type[0] === 'S' && bad ? 'Seat reseated and retested' : null });
          }
          if (k === 7) {
            await save(U.quality, 'inspections', null, { type: 'Final', date: d, production_order_id: l.id, qty_inspected: l.qty, qty_accepted: l.qty, result: 'Pass', inspector_id: E['Lakshmi Menon'] });
            if (i % 3 === 1) await save(U.quality, 'tpi_calls', null, { call_no: `IC-${700 + i}${j ? 'B' : ''}`, agency: of(['TUV', 'Bureau Veritas', 'SGS']), order_id: o.id, production_order_id: l.id, call_date: addDays(d, -6), inspection_date: d, inspector_name: 'Demo inspector', status: 'Completed', approval: 'Approved', release_note_no: `RN-${900 + i}` });
          }
          if (k === 8) for (const t of ['MTC 3.1', 'Hydrotest Certificate', 'Certificate of Conformity']) if (!(i === PO_DAYS.length - 8 && t !== 'MTC 3.1')) await save(U.quality, 'documents', null, { type: t, title: `${t} for order ${i + 1}${j ? 'B' : ''}`, production_order_id: l.id, date: d, file_id: file[t] });
        });
      });
      const half = Math.floor(l.qty / 2);
      at(st[8][1], async (d) => { await save(U.production, 'production_output', null, { date: d, production_order_id: l.id, qty_good: half, qty_rejected: i % 6 === 1 ? 1 : 0, qty_rework: i % 5 === 2 ? 2 : 0, recorded_by: line[(i + j) % 2] }); });
      if (!hold) at(st[9][1], async (d) => { await save(U.production, 'production_output', null, { date: d, production_order_id: l.id, qty_good: l.qty - half, qty_rejected: 0, qty_rework: i % 7 === 3 ? 1 : 0, recorded_by: line[(i + j) % 2] }); });
    });

    if (i === PO_DAYS.length - 4) return;
    const ship = po + 63 + slip;
    at(ship, async (d) => {
      o.dc = (await save(U.operations, 'dispatches', null, { order_id: o.id, status: 'Dispatched', dispatch_date: d, expected_delivery: addDays(d, 5), transporter: 'Western Roadlines', lr_no: `LR${int(100000, 999999)}`, vehicle_no: `MH14 XX ${int(1000, 9999)}`, eway_bill: `0000${int(10000000, 99999999)}`, freight_charges: int(8, 32) * 1000, delivery_address: 'Customer site stores', lines: lines.map((l, k) => ({ production_order_id: l.id, description: `${l.p.d}, ${l.p.z}`, qty: l.qty, package_no: `${k + 1}`, package_type: 'Wooden Box', net_weight: l.qty * 9, gross_weight: l.qty * 10, dimensions: '1200 x 900 x 800' })) })).id;
      const inv = await save(U.accounts, 'sales_invoices', null, { date: d, customer_id: c.id, order_id: o.id, dispatch_id: o.dc, lines: lines.map((l) => ({ description: `${l.p.d}, ${l.p.z}, ${l.p.p}`, hsn: '8481', qty: l.qty, uom: 'Nos', rate: l.rate, gst_rate: 18 })) });
      o.inv = inv.id; await act(U.accounts, 'sales_invoices', inv.id, 'post');
      if (o.adv) await act(U.accounts, 'receipts', o.adv, 'allocate', { lines: [{ invoice_id: inv.id, amount: adv }] });
      const fr = await save(U.accounts, 'expenses', null, { date: d, category: 'Freight', description: `Freight for order dispatch ${i + 1}`, vendor_id: V[6].id, order_id: o.id, bank_account_id: bank, amount: int(8, 32) * 1000 }); await act(U.director, 'expenses', fr.id, 'approve');
    });
    at(ship + 5 + (i % 4), async (d) => { await save(U.operations, 'dispatches', o.dc, { status: 'Delivered', delivered_on: d, received_by: 'Stores in-charge', pod_file: i % 6 === 5 && po > -160 ? null : file['Proof of delivery'] }); });
    at(ship + c.payment_days + c.late + int(-3, 4), async (d) => {
      const [v] = await db.query(`select i.total-coalesce((select sum(total) from sales_notes n where n.invoice_id=i.id and n.status='Posted'),0) total from sales_invoices i where id=$1`, [o.inv]); const open = r2(v.total - (o.adv ? adv : 0));
      const part = i === 21 || i === 18 ? r2(Math.round(open * 0.6)) : open;
      await save(U.accounts, 'receipts', null, { date: d, customer_id: c.id, order_id: o.id, bank_account_id: bank, mode: of(['NEFT', 'RTGS']), reference: `DEMOUTR${int(20000, 99999)}`, amount: part, lines: [{ invoice_id: o.inv, amount: part }] });
    });
    if (i === 9) at(ship + 12, async (d) => { const l = lines[0]; const cn = await save(U.accounts, 'sales_notes', null, { type: 'Credit Note', date: d, invoice_id: o.inv, reason: 'Rate difference agreed with customer', lines: [{ description: l.p.d, hsn: '8481', qty: l.qty, uom: 'Nos', rate: 50, gst_rate: 18 }] }); await act(U.accounts, 'sales_notes', cn.id, 'post'); });
  });

  // Enquiries that did not become orders, and open pipeline.
  for (let i = 0; i < 22; i++) {
    const day = -340 + i * 16, p = PRODUCTS[i % 6], c = C[(i * 2) % C.length], lost = day < -45, stage = lost ? 'Lost' : ['New', 'RFQ Received', 'Quoted', 'Negotiation'][i % 4];
    at(day, async (d) => {
      const e = await save(U.sales, 'enquiries', null, { date: d, customer_id: c.id, subject: `${p.d}, ${p.z}`, source: of(['Website', 'IndiaMART', 'Referral', 'Existing Customer']), rfq_received_on: stage === 'New' ? null : d, estimated_value: int(4, 32) * 50000, sales_engineer_id: eng[i % 3], stage, lost_reason: lost ? of(['Price', 'Delivery time', 'Project on hold']) : null, next_followup: lost ? null : D(int(-2, 9)) });
      if (lost) await db.query('update enquiries set closed_on=$1 where id=$2', [addDays(d, 25), e.id]);
      else await save(U.sales, 'follow_ups', null, { date: D(int(-2, 8)), customer_id: c.id, enquiry_id: e.id, subject: 'Follow up on enquiry', mode: 'Call', owner_id: eng[i % 3], status: 'Planned' });
      if (stage === 'Quoted' || stage === 'Negotiation') await save(U.sales, 'quotations', null, { date: d, enquiry_id: e.id, customer_id: c.id, subject: p.d, valid_until: addDays(T, 20), status: 'Submitted', submitted_on: d, sales_engineer_id: eng[i % 3], lines: [{ description: `${p.d}, ${p.z}`, qty: int(...p.q), rate: p.rate, gst_rate: 18 }] });
    });
  }
  // Monthly running costs, payroll and statutory payments.
  const staff = await db.query('select id,monthly_gross from employees order by id');
  for (let m = 12; m >= 0; m--) {
    const ms = addMonths(monthStart(T), -m), off = (d) => Math.round((Date.parse(d) - Date.parse(T)) / 864e5);
    const ex = (dd, category, description, amount, o = {}) => at(off(addDays(ms, dd - 1)), async (d) => { const e = await save(U.accounts, 'expenses', null, { date: d, category, description, amount, bank_account_id: bank, ...o }); if (off(d) < -3) await act(U.director, 'expenses', e.id, 'approve'); });
    if (off(ms) < -300) continue; // running costs start with the first deliveries
    ex(3, 'Rent', 'Factory and office rent', 185000, { cgst: 16650, sgst: 16650, itc_eligible: true }); ex(9, 'Electricity', 'Factory electricity', int(92, 128) * 1000); ex(12, 'Manufacturing Expenses', 'Tooling, gases and job work', int(70, 150) * 1000); ex(16, 'Transportation', 'Staff bus and local transport', int(32, 48) * 1000); ex(18, 'Office Expenses', 'Internet, stationery and software', int(18, 40) * 1000); ex(21, 'Inspection Charges', 'Third-party inspection fees', int(15, 45) * 1000); ex(22, 'Other Expenses', 'Security and housekeeping', int(24, 36) * 1000, { bank_account_id: cash, amount: int(6, 11) * 1000 });
    const nx = addMonths(ms, 1);
    at(off(nx), async () => {
      for (const e of staff) { const g = e.monthly_gross, basic = r2(g * 0.5), hra = r2(g * 0.2), pf = Math.min(1800, r2(basic * 0.12)); const r = await save(U.hr, 'salaries', null, { month: ms, employee_id: e.id, days_paid: 30, basic, hra, allowances: r2(g - basic - hra), pf, esi: g <= 21000 ? r2(g * 0.0075) : 0, professional_tax: 200, tds: g > 60000 ? r2(g * 0.08) : 0 }); await act(U.hr, 'salaries', r.id, 'post'); }
    });
    at(off(addDays(nx, 4)), async (d) => { for (const r of await db.query('select id from salaries where month=$1', [ms])) await save(U.accounts, 'salaries', r.id, { paid_on: d, bank_account_id: bank }); });
    at(off(addDays(nx, 19)), async (d) => {
      const g = (await position(monthEnd(ms))).gst, used = (f, t) => g.used.filter((u) => (f ? u.from === f : true) && (t ? u.to === t : true)).reduce((a, u) => r2(a + u.amount), 0), code = { cgst: '0', sgst: '1', igst: '2' };
      const L = []; for (const h of ['cgst', 'sgst', 'igst']) { const deb = r2(used(null, h) + g.payable[h]); if (deb > 0) L.push({ account: '210' + code[h], debit: deb }); const cr = used(h, null); if (cr > 0) L.push({ account: '130' + code[h], credit: cr }); }
      const pay_ = r2(g.payable.cgst + g.payable.sgst + g.payable.igst); if (pay_ > 0) L.push({ account: '1000', bank_account_id: bank, credit: pay_ });
      if (L.length > 1) await jv(d, 'GST set-off and payment for the month', L);
      const { runReport } = await import('./reports.js'); const rep = await runReport(U.accounts, 'gstr-3b', { from: ms });
      const o = rep.sections[0].rows.at(-1), itc = rep.sections[1].rows[0], itcT = r2(itc.cgst + itc.sgst + itc.igst);
      await save(U.accounts, 'gst_filings', null, { period: ms, return_type: 'GSTR-1', taxable: o.taxable, cgst: o.cgst, sgst: o.sgst, igst: o.igst, arn: `DEMO${ms.replaceAll('-', '')}1`, filed_on: addDays(nx, 10) });
      await save(U.accounts, 'gst_filings', null, { period: ms, return_type: 'GSTR-3B', taxable: o.taxable, cgst: o.cgst, sgst: o.sgst, igst: o.igst, itc_claimed: m === 3 ? r2(itcT - 4500) : itcT, arn: `DEMO${ms.replaceAll('-', '')}3`, filed_on: d });
    });
    at(off(addDays(nx, 14)), async (d) => { const b = await db.query(`select account, sum(credit-debit) v from gl_entries where account in ('2200','2310') and date<=$1 group by 1`, [monthEnd(ms)]); const L = b.filter((x) => x.v > 0).map((x) => ({ account: x.account, debit: x.v })); if (L.length) await jv(d, 'PF, ESI, professional tax and TDS paid', [...L, { account: '1000', bank_account_id: bank, credit: r2(L.reduce((a, x) => a + x.debit, 0)) }]); });
    at(off(monthEnd(ms)), async (d) => { await jv(d, 'Depreciation and loan interest for the month', [{ account: '6090', debit: 70000 }, { account: '1500', credit: 70000 }, { account: '6100', debit: 28000 }, { account: '1000', bank_account_id: bank, credit: 28000 }]); });
    await save(U.production, 'production_targets', null, { month: ms, target_qty: 340 + ((12 - m) % 3) * 40 });
  }
  // A vendor comparison waiting for a decision.
  at(-6, async (d) => {
    const lines = [{ item_id: I['CNS-PNT-E'].id, qty: 60 }, { item_id: I['ELA-LSB-01'].id, qty: 20 }];
    const pr = await save(U.purchase, 'requisitions', null, { date: d, requested_by: E['Manoj Yadav'], required_by: D(12), priority: 'High', lines }); await act(U.director, 'requisitions', pr.id, 'approve');
    for (const [v, a, b, days, f] of [[5, 402, 1990, 7, 1200], [3, 388, 1925, 12, 2500], [2, 415, 1890, 5, 0]]) await save(U.purchase, 'vendor_quotes', null, { requisition_id: pr.id, vendor_id: V[v].id, date: D(-3), valid_until: D(25), delivery_days: days, payment_terms: `${V[v].payment_days} days`, freight: f, lines: [{ ...lines[0], rate: a }, { ...lines[1], rate: b }] });
  });
  ev.sort((a, b) => a.day - b.day || a.k - b.k);
  for (const e of ev) { try { await e.fn(); } catch (x) { x.message = `Demo event on day ${e.day}: ${x.message}`; throw x; } }

  // Records that describe the present day.
  for (const [k, [name, range, last, due]] of [['Pressure gauge 0 to 100 bar', '0 to 100 bar, 1 bar', -340, 25], ['Digital vernier 300 mm', '0 to 300 mm, 0.01 mm', -200, 165], ['Hydro test bench gauge', '0 to 250 bar, 2 bar', -372, -7], ['Outside micrometer 25 to 50 mm', '25 to 50 mm, 0.01 mm', -90, 275], ['Torque wrench', '20 to 200 Nm', -300, 65]].entries()) await save(U.quality, 'calibrations', null, { instrument_id: `INS-${String(k + 1).padStart(3, '0')}`, name, range, location: 'QC lab', agency: 'Demo Calibration Lab', certificate_no: `CAL-${3000 + k}`, calibrated_on: D(last), due_on: D(due) });
  const live = await db.query(`select p.id,p.order_id,p.quantity,p.no from production_orders p where p.status='In Progress' order by p.expected_completion`);
  if (live[0]) await save(U.quality, 'inspections', null, { type: 'In-process', date: D(-1), production_order_id: live[0].id, qty_inspected: live[0].quantity, inspector_id: E['Lakshmi Menon'] });
  if (live[1]) { await save(U.quality, 'tpi_calls', null, { call_no: 'IC-790', agency: 'TUV', order_id: live[1].order_id, production_order_id: live[1].id, call_date: D(-3), inspection_date: D(2), inspector_name: 'Demo inspector', status: 'Scheduled' }); await save(U.quality, 'tpi_calls', null, { call_no: 'IC-784', agency: 'Bureau Veritas', order_id: live[0].order_id, production_order_id: live[0].id, call_date: D(-12), inspection_date: D(-6), inspector_name: 'Demo inspector', status: 'Re-inspection Required', reinspection_date: D(3), observations: 'Nameplate details to be corrected' }); }
  for (const [i, [portal, buyer, description, value, close, el, emd, bid, res]] of [['GeM', 'Municipal Water Board (demo)', 'Butterfly valves DN100 to DN300', 4200000, 9, 'Eligible', 'Pending', 'Preparing', 'Awaited'], ['CPPP', 'State Power Utility (demo)', 'Actuated ball valves', 6800000, 4, 'Under Review', 'Pending', 'Preparing', 'Awaited'], ['GeM', 'Irrigation Department (demo)', 'Sluice and gate valves', 3100000, -12, 'Eligible', 'Exempted', 'Submitted', 'Awaited'], ['PSU Portal', 'Refinery Services (demo)', 'Gate valves Class 300', 8800000, -58, 'Eligible', 'Refund Due', 'Submitted', 'Lost'], ['GeM', 'Smart City Cell (demo)', 'Butterfly valves with actuators', 2650000, -90, 'Eligible', 'Refunded', 'Submitted', 'Won']].entries()) await save(U.sales, 'tenders', null, { tender_id: `DEMO/2026/${8100 + i * 13}`, portal, buyer, description, value, closing_date: D(close), eligibility: el, emd_amount: value * 0.02, emd_status: emd, bid_status: bid, submitted_on: bid === 'Submitted' ? D(close - 1) : null, result: res, owner_id: eng[i % 3] });
  const TASKS = [['Production', 'Set up fixture for DN200 body', U.employee.employee_id], ['Production', 'Clear assembly backlog', E['Anil Jadhav']], ['Quality', 'Update hydrotest log', E['Ajay Thakur']], ['Sales', 'Send revised offer', E['Rohit Verma']], ['Accounts', 'Reconcile bank statement', E['Pooja Bhatt']], ['Purchase', 'Chase casting delivery', U.purchase.employee_id], ['Stores', 'Count fastener stock', E['Manoj Yadav']], ['Dispatch', 'Collect proof of delivery', E['Ganesh More']], ['Operations', 'Update customers on delivery dates', E['Asha Pillai']]];
  const boss = { Production: U.production, Quality: U.quality, Sales: U.sales, Accounts: U.accounts, Purchase: U.purchase, Stores: U.purchase, Dispatch: U.operations, Operations: U.operations };
  for (let w = -12; w <= 1; w++) for (const [i, [department, title, id]] of TASKS.entries()) {
    const due = w * 7 + (i % 5), done = due < 0 && !(w > -3 && i % 4 === 1); if (due > 9) continue;
    const t = await save(boss[department], 'tasks', null, { title, department, assigned_to: id, due_date: D(due), priority: i % 4 === 0 ? 'High' : 'Normal', status: done ? 'Completed' : due < 4 ? 'In Progress' : 'Open', progress: done ? 100 : due < 4 ? 40 : 0 });
    if (done) await db.query('update tasks set completed_on=$1 where id=$2', [D(Math.min(due + (rnd() < 0.2 ? int(1, 3) : -int(0, 2)), 0)), t.id]);
  }
  for (let d = -45; d <= 0; d++) { const day = D(d), sun = new Date(day).getUTCDay() === 0; for (const e of staff) { const x = rnd(), st = sun ? 'Weekly Off' : x < 0.025 ? 'Absent' : x < 0.05 ? 'Half Day' : 'Present'; await db.query('insert into attendance(date,employee_id,status,check_in,check_out,overtime_hours) values ($1,$2,$3,$4,$5,$6) on conflict do nothing', [day, e.id, st, ['Present', 'Half Day'].includes(st) ? `08:${int(40, 59)}` : null, st === 'Present' && d < 0 ? `17:${int(30, 59)}` : null, st === 'Present' && rnd() < 0.12 ? int(1, 3) : 0]); } }
  await save(U.employee, 'leave_requests', null, { type: 'Casual', from_date: D(6), to_date: D(7), reason: 'Family function' });
  const lv = await save(U.production, 'leave_requests', null, { type: 'Sick', from_date: D(-9), to_date: D(-8), reason: 'Fever' }); await act(U.hr, 'leave_requests', lv.id, 'approve');
  console.log(`Demonstration data ready: ${ev.length} business events replayed over ${STAGES.length} manufacturing stages.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!config.demo) { console.error('Run this with --demo. It never touches live data.'); process.exit(1); }
  if (process.argv.includes('--reset')) { if (config.databaseUrl) { console.error('Empty the demo database on your PostgreSQL server first.'); process.exit(1); } if (fs.existsSync(config.dbDir)) assertFree(config.dbDir + '.lock'); fs.rmSync(config.dbDir, { recursive: true, force: true }); fs.rmSync(config.uploadsDir, { recursive: true, force: true }); }
  await openDb(); await migrate(); await seedIfEmpty(); await db.close();
}
