// The module registry. Every record type in the ERP is declared here once: its fields,
// validation, permissions, quick filters and approval rules. Tables, API, forms, lists,
// exports and audit logs are all driven from this file. To add a module, add an entry.
//
// Permission letters: c create, r read, u update, d delete, a approve. Directors have all.

export const ROLES = {
  director: 'Director / Super Admin', production: 'Production Manager', operations: 'Operations Manager',
  accounts: 'Accounts Manager', purchase: 'Purchase Manager', quality: 'Quality Manager',
  sales: 'Sales Manager', hr: 'HR Manager', employee: 'Employee',
};
export const DEPARTMENTS = ['Management', 'Production', 'Operations', 'Accounts', 'Sales', 'Purchase', 'Stores', 'Quality', 'Dispatch', 'Human Resources'];

export const STATES = [['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra & Nagar Haveli and Daman & Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman & Nicobar Islands'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['96', 'Outside India'], ['97', 'Other Territory']]
  .map(([value, n]) => ({ value, label: `${value} ${n}` }));

export const STAGES = ['Raw Material Procurement', 'Material Inspection', 'Casting / Forging', 'Machining', 'Component Preparation', 'Assembly', 'Pressure Testing', 'Quality Inspection', 'Final Documentation', 'Packing', 'Dispatch'];
export const VALVE_TYPES = ['Ball Valve', 'Butterfly Valve', 'Gate Valve', 'Globe Valve', 'Check Valve', 'Knife Gate Valve', 'Plug Valve', 'Control Valve', 'Pneumatic Actuator', 'Electric Actuator', 'Other'];
export const PRESSURE = ['PN 10', 'PN 16', 'PN 25', 'PN 40', 'Class 150', 'Class 300', 'Class 600', 'Class 800', 'Class 900', 'Class 1500', 'Class 2500', 'Not applicable'];
export const END_CONN = ['Flanged RF', 'Flanged FF', 'Flanged RTJ', 'Wafer', 'Lug', 'Butt Weld', 'Socket Weld', 'Screwed NPT', 'Screwed BSP', 'Not applicable'];
export const CATEGORIES = ['Castings', 'Forgings', 'Valve Bodies', 'Discs', 'Shafts', 'Ball Valves', 'Gate Valves', 'Butterfly Valves', 'Ball Valve Components', 'Actuators', 'Pneumatic Accessories', 'Electrical Accessories', 'Fasteners', 'Consumables', 'Finished Goods'];
export const DOC_TYPES = ['MTC 3.1', 'Hydrotest Certificate', 'Leak Test Certificate', 'Calibration Certificate', 'Certificate of Conformity', 'Dimension Report', 'Inspection Report', 'QAP', 'Approved Drawing', 'Other'];
export const EXPENSE_CATEGORIES = ['Salaries', 'Rent', 'Electricity', 'Transportation', 'Freight', 'Raw Materials', 'Manufacturing Expenses', 'Office Expenses', 'Inspection Charges', 'Other Expenses'];
export const INSPECTION_TYPES = ['Incoming Material', 'In-process', 'Final', 'Hydrostatic Test', 'Pneumatic Test', 'Seat Leakage Test', 'Dimensional'];
export const MOVES = { Opening: 1, 'Purchase Receipt': 1, 'Issue to Production': -1, 'Return from Production': 1, 'Production Receipt': 1, 'Sales Dispatch': -1, Consumption: -1, 'Adjustment In': 1, 'Adjustment Out': -1 };
export const ORDER_STAGES = ['PO Received', 'Awaiting Advance', 'Confirmed', 'Awaiting Materials', 'In Production', 'Awaiting Inspection', 'Ready for Dispatch', 'Dispatched', 'Delivered', 'On Hold', 'Cancelled'];
const GST_RATES = [0, 0.1, 0.25, 3, 5, 12, 18, 28, 40].map((v) => ({ value: v, label: `${v}%` }));
const UOM = ['Nos', 'Set', 'Kg', 'Mtr', 'Ltr', 'Pair', 'Lot'];
const TERMINAL = `('Dispatched','Delivered','Cancelled')`;
const OPEN_PO = `t.status not in ('Completed','Cancelled')`;

// ---- field helpers -------------------------------------------------------------------
const F = (type) => (name, label, o = {}) => ({ name, label, type, ...o });
const text = F('text'), area = F('textarea'), int = F('int'), num = F('num'), money = F('money'), date = F('date'), bool = F('bool'), file = F('file'), email = F('email'), phone = F('phone');
const sel = (name, label, options, o = {}) => ({ name, label, type: 'select', options, ...o });
const ref = (name, label, to, o = {}) => ({ name, label, type: 'ref', ref: to, ...o });
const auto = (prefix, label = 'Number', o = {}) => ({ name: 'no', label, type: 'auto', prefix, list: true, ...o });
const calc = (name, label, o = {}) => ({ name, label, type: 'money', calc: true, ...o });           // stored, set by the server
const expr = (name, label, type, sql, o = {}) => ({ name, label, type, expr: sql, ...o });           // derived on read
const approval = [
  { name: 'approval_status', label: 'Approval', type: 'select', options: ['Pending', 'Approved', 'Rejected'], def: 'Pending', calc: true, list: true },
  { name: 'approval_remarks', label: 'Approval remarks', type: 'text', calc: true },
];
const taxTotals = [calc('taxable', 'Taxable value', { list: true, sum: true }), calc('cgst', 'CGST'), calc('sgst', 'SGST'), calc('igst', 'IGST'), calc('round_off', 'Round off'), calc('total', 'Total', { list: true, sum: true })];
const itemLines = (extra = []) => [
  ref('item_id', 'Item', 'items'), text('description', 'Description', { req: true, wide: true }), ...extra, text('hsn', 'HSN/SAC', { def: '8481' }),
  num('qty', 'Qty', { req: true, min: 0.001 }), sel('uom', 'UOM', UOM, { def: 'Nos' }), money('rate', 'Rate', { req: true, min: 0 }), num('discount_pct', 'Disc %', { min: 0, max: 100 }),
  sel('gst_rate', 'GST', GST_RATES, { def: 18, numeric: true }), calc('amount', 'Amount'),
];
const product = (o = {}) => [
  sel('valve_type', 'Valve type', VALVE_TYPES, o), text('valve_size', 'Valve size', o), sel('pressure_class', 'Pressure class / PN', PRESSURE, o),
  text('moc', 'Body material (MOC)', o), sel('end_connection', 'End connection', END_CONN, o),
];
const party = () => [
  text('name', 'Name', { req: true, list: true, wide: true }), text('contact_person', 'Contact person', { list: true }), phone('phone', 'Phone', { list: true }), email('email', 'Email'),
  { name: 'gstin', label: 'GSTIN', type: 'gstin', list: true }, sel('state', 'State', STATES, { req: true }), text('city', 'City', { list: true }), text('pincode', 'PIN code'), area('address', 'Address'),
];
const postable = (def = 'Draft') => sel('status', 'Status', ['Draft', 'Posted', 'Cancelled'], { def, calc: true, list: true });
const OUT_INV = `(case when t.status='Posted' then t.total
  - coalesce((select sum(a.amount) from receipts_lines a join receipts r on r.id=a.parent_id and r.status='Posted' where a.invoice_id=t.id),0)
  - coalesce((select sum(case n.type when 'Credit Note' then n.total else -n.total end) from sales_notes n where n.invoice_id=t.id and n.status='Posted'),0) else 0 end)`;
const OUT_BILL = `(case when t.status='Posted' then t.total
  - coalesce((select sum(a.amount) from vendor_payments_lines a join vendor_payments r on r.id=a.parent_id and r.status='Posted' where a.bill_id=t.id),0)
  - coalesce((select sum(case n.type when 'Debit Note' then n.total else -n.total end) from purchase_notes n where n.bill_id=t.id and n.status='Posted'),0) else 0 end)`;
const payStatus = (out) => `(case when t.status<>'Posted' then t.status when ${out}<=0.005 then 'Paid' when t.due_date<app_today() then 'Overdue' when ${out}<t.total-0.005 then 'Partially Paid' else 'Unpaid' end)`;
const ADV = `coalesce((select sum(r.amount+r.tds_amount) from receipts r where r.order_id=t.id and r.status='Posted'),0)`;
const ON_HAND = `coalesce((select s.on_hand from v_stock s where s.item_id=t.id),0)`;
const RESERVED = `coalesce((select s.reserved from v_reserved s where s.item_id=t.id),0)`;
const DONE_QTY = `coalesce((select sum(o.qty_good) from production_output o where o.production_order_id=t.id),0)`;

export const ENTITIES = {
  // ------------------------------------------------------------------------- Production
  production_orders: {
    label: 'Production orders', one: 'Production order', dept: 'production', title: 'no', subtitle: 'description', date: 'planned_start', view: 'production',
    perms: { production: 'crud', operations: 'cru', quality: 'r', purchase: 'r', sales: 'r' }, deptRead: ['Production', 'Quality', 'Stores', 'Dispatch'],
    fields: [
      auto('WO', 'Production order no.'), ref('order_id', 'Customer order', 'customer_orders', { list: true }), ref('customer_id', 'Customer', 'customers', { list: true, req: true }), text('po_no', 'Customer PO no.'),
      text('description', 'Product description', { req: true, list: true, wide: true }), ...product(), num('quantity', 'Quantity', { req: true, list: true, min: 0.001 }),
      ref('item_id', 'Finished goods item', 'items', { help: 'Completed quantity is received into this stock item.' }),
      date('planned_start', 'Planned start', { req: true }), date('expected_completion', 'Expected completion', { req: true, list: true }), date('actual_completion', 'Actual completion', { calc: true }),
      ref('supervisor_id', 'Production supervisor', 'employees', { list: true }), sel('priority', 'Priority', ['Normal', 'High', 'Urgent'], { def: 'Normal' }),
      sel('status', 'Status', ['Planned', 'In Progress', 'On Hold', 'Completed', 'Cancelled'], { def: 'Planned', list: true }),
      { name: 'required_docs', label: 'Quality documents required', type: 'multi', options: DOC_TYPES, def: 'MTC 3.1|Hydrotest Certificate|Certificate of Conformity' }, area('remarks', 'Remarks'),
      expr('current_stage', 'Pending at', 'text', `(select s.stage from production_stages s where s.production_order_id=t.id and s.status not in ('Completed','Not Applicable') order by s.seq limit 1)`, { list: true }),
      expr('progress', 'Progress', 'percent', `(select round(100.0*count(*) filter (where s.status in ('Completed','Not Applicable'))/greatest(count(*),1)) from production_stages s where s.production_order_id=t.id)`, { list: true }),
      expr('qty_completed', 'Completed qty', 'num', DONE_QTY),
    ],
    presets: {
      active: ['Active', OPEN_PO], completed: ['Completed', `t.status='Completed'`], pending: ['Not started', `t.status='Planned'`], wip: ['In progress', `t.status='In Progress'`],
      delayed: ['Delayed', `${OPEN_PO} and t.expected_completion<app_today()`], shortage: ['Material shortage', `${OPEN_PO} and exists (select 1 from v_shortage v where v.production_order_id=t.id)`],
      docs_missing: ['Documents missing', `t.id in (select production_order_id from v_missing_docs)`],
    },
  },
  production_stages: {
    label: 'Manufacturing stages', one: 'Stage', dept: 'production', title: 'stage', perms: { production: 'ru', operations: 'r', quality: 'ru', purchase: 'r', employee: 'ru' },
    scope: { field: 'assigned_to', roles: ['employee'] }, scopeWrite: ['status', 'start_date', 'completion_date', 'remarks'], noCreate: true, sort: 't.production_order_id desc, t.seq',
    fields: [
      ref('production_order_id', 'Production order', 'production_orders', { calc: true, list: true }), int('seq', 'Step', { calc: true, list: true }), text('stage', 'Stage', { calc: true, list: true }),
      sel('status', 'Status', ['Pending', 'In Progress', 'On Hold', 'Rework', 'Completed', 'Not Applicable'], { def: 'Pending', list: true }), ref('assigned_to', 'Assigned employee', 'employees', { list: true }),
      date('start_date', 'Start date', { list: true }), date('completion_date', 'Completion date', { list: true }), area('remarks', 'Remarks', { list: true }),
    ],
    presets: { open: ['In progress', `t.status in ('In Progress','Rework','On Hold')`], current: ['Pending now', `t.id in (select id from v_current_stage)`] },
  },
  production_output: {
    label: 'Daily output', one: 'Output entry', dept: 'production', title: 'date', date: 'date', perms: { production: 'crd', quality: 'r' }, immutable: true, deptRead: ['Production'],
    help: 'Record completed quantity each day. Good quantity is received into finished goods stock at accumulated material cost.',
    fields: [date('date', 'Date', { req: true, list: true, today: true }), ref('production_order_id', 'Production order', 'production_orders', { req: true, list: true }), num('qty_good', 'Good quantity', { req: true, list: true, min: 0, sum: true }),
      num('qty_rejected', 'Rejected', { list: true, min: 0, def: 0, sum: true }), num('qty_rework', 'Rework', { list: true, min: 0, def: 0, sum: true }), ref('recorded_by', 'Recorded by', 'employees', { list: true }), text('remarks', 'Remarks', { list: true })],
  },
  production_materials: {
    label: 'Material requirements', one: 'Material requirement', dept: 'production', title: 'id', perms: { production: 'crud', purchase: 'r', operations: 'r' },
    help: 'Materials needed by each production order. The balance still to be issued is held as reserved stock.',
    fields: [ref('production_order_id', 'Production order', 'production_orders', { req: true, list: true }), ref('item_id', 'Material', 'items', { req: true, list: true }), num('qty_required', 'Required', { req: true, list: true, min: 0.001 }),
      expr('qty_issued', 'Issued', 'num', `coalesce((select -sum(m.qty_signed) from stock_movements m where m.production_order_id=t.production_order_id and m.item_id=t.item_id and m.type in ('Issue to Production','Return from Production')),0)`, { list: true }),
      expr('available', 'In stock', 'num', `coalesce((select s.on_hand from v_stock s where s.item_id=t.item_id),0)`, { list: true }),
      expr('shortage', 'Short', 'num', `coalesce(((select jsonb_object_agg(v.requirement_id, v.shortage) from v_shortage v)->>t.id::text)::numeric,0)`, { list: true }), text('remarks', 'Remarks')],
    presets: { short: ['Shortages', `t.id in (select requirement_id from v_shortage)`] },
  },
  production_targets: {
    label: 'Production targets', one: 'Monthly target', dept: 'production', title: 'month', perms: { production: 'crud' },
    fields: [date('month', 'Month', { req: true, list: true, help: 'Any date in the month' }), num('target_qty', 'Target quantity', { req: true, list: true, min: 0 }), text('remarks', 'Remarks', { list: true })],
  },
  // ------------------------------------------------------------------------- Operations
  customer_orders: {
    label: 'Customer orders', one: 'Customer order', dept: 'operations', title: 'no', subtitle: 'po_no', date: 'po_date', view: 'order',
    perms: { operations: 'crud', sales: 'cru', production: 'r', accounts: 'r', quality: 'r', purchase: 'r' },
    fields: [
      auto('SO', 'Order no.'), ref('customer_id', 'Customer', 'customers', { req: true, list: true }), text('po_no', 'PO number', { req: true, list: true }), date('po_date', 'PO date', { req: true, list: true }), file('po_file', 'PO copy'),
      ref('quotation_id', 'Quotation', 'quotations'), calc('order_value', 'Order value', { list: true, sum: true, hide: ['production', 'quality'], help: 'Before GST' }), date('deadline', 'Delivery deadline', { req: true, list: true }),
      sel('stage', 'Current stage', ORDER_STAGES, { def: 'PO Received', list: true }), ref('responsible_id', 'Responsible employee', 'employees', { list: true }),
      money('advance_required', 'Advance required', { min: 0, def: 0, hide: ['production', 'quality'] }), expr('advance_received', 'Received against order', 'money', ADV, { hide: ['production', 'quality'] }),
      expr('advance_status', 'Advance status', 'text', `(case when coalesce(t.advance_required,0)=0 then 'Not Required' when ${ADV}>=t.advance_required then 'Received' when ${ADV}>0 then 'Partially Received' else 'Pending' end)`),
      date('confirmed_on', 'Order confirmed on'), date('inspection_on', 'Inspection scheduled for'), date('dispatch_planned_on', 'Dispatch planned for'), date('delivered_on', 'Delivered on'),
      text('next_action', 'Next action'), date('next_action_date', 'Next action date'), area('pending_activities', 'Pending activities'), area('delay_reason', 'Delay reason'), area('delivery_terms', 'Delivery terms'),
      expr('progress', 'Progress', 'percent', `(case when t.stage='Delivered' then 100 else coalesce((select round(100.0*count(*) filter (where s.status in ('Completed','Not Applicable'))/count(*)) from production_stages s join production_orders p on p.id=s.production_order_id where p.order_id=t.id and p.status<>'Cancelled' having count(*)>0),0) end)`, { list: true }),
    ],
    lines: { label: 'Order items', fields: [text('description', 'Description', { req: true, wide: true }), ...product(), text('hsn', 'HSN', { def: '8481' }), num('qty', 'Qty', { req: true, min: 0.001 }), money('rate', 'Rate', { req: true, min: 0 }), sel('gst_rate', 'GST', GST_RATES, { def: 18, numeric: true }), calc('amount', 'Amount')], hideMoney: ['production', 'quality'] },
    presets: {
      active: ['Active', `t.stage not in ('Delivered','Cancelled')`], executing: ['Under execution', `t.stage in ('Confirmed','Awaiting Materials','In Production','Awaiting Inspection')`], advance: ['Awaiting advance', `t.stage not in ${TERMINAL} and coalesce(t.advance_required,0)>${ADV}`],
      materials: ['Awaiting materials', `t.stage='Awaiting Materials'`], inspection: ['Awaiting inspection', `t.stage='Awaiting Inspection'`], ready: ['Ready for dispatch', `t.stage='Ready for Dispatch'`],
      overdue: ['Overdue', `t.stage not in ${TERMINAL} and t.deadline<app_today()`], due_soon: ['Due in 7 days', `t.stage not in ${TERMINAL} and t.deadline between app_today() and app_today()+7`], delivered: ['Delivered', `t.stage='Delivered'`],
    },
  },
  // ------------------------------------------------------------------------- Sales & CRM
  enquiries: {
    label: 'Enquiries & RFQs', one: 'Enquiry', dept: 'sales', title: 'no', subtitle: 'subject', date: 'date', perms: { sales: 'crud', operations: 'cru' },
    fields: [auto('ENQ', 'Enquiry no.'), date('date', 'Date', { req: true, list: true, today: true }), ref('customer_id', 'Customer', 'customers', { list: true }), text('prospect_name', 'Prospect (if not a customer)'), text('contact', 'Contact details'),
      text('subject', 'Requirement', { req: true, list: true, wide: true }), sel('source', 'Source', ['Existing Customer', 'Website', 'Referral', 'IndiaMART', 'Exhibition', 'Cold Call', 'Tender', 'Other']), date('rfq_received_on', 'RFQ received on'), text('rfq_ref', 'RFQ reference'), file('rfq_file', 'RFQ document'),
      money('estimated_value', 'Estimated value', { list: true, min: 0, sum: true }), ref('sales_engineer_id', 'Sales engineer', 'employees', { list: true }), date('quote_due', 'Quotation due by'),
      sel('stage', 'Stage', ['New', 'RFQ Received', 'Quoted', 'Negotiation', 'Won', 'Lost'], { def: 'New', list: true }), text('lost_reason', 'Reason if lost'), date('closed_on', 'Closed on', { calc: true }), date('next_followup', 'Next follow-up', { list: true }), area('remarks', 'Remarks')],
    presets: { open: ['Open', `t.stage not in ('Won','Lost')`], new: ['New', `t.stage='New'`], rfq: ['RFQs received', `t.rfq_received_on is not null`], to_quote: ['Quotation pending', `t.stage in ('New','RFQ Received')`], won: ['Won', `t.stage='Won'`], lost: ['Lost', `t.stage='Lost'`] },
  },
  quotations: {
    label: 'Quotations', one: 'Quotation', dept: 'sales', title: 'no', subtitle: 'subject', date: 'date', print: ['quotation'], perms: { sales: 'crud', operations: 'cru', accounts: 'r' }, taxed: 'customer',
    fields: [auto('QT', 'Quotation no.'), date('date', 'Date', { req: true, list: true, today: true }), ref('enquiry_id', 'Enquiry', 'enquiries'), ref('customer_id', 'Customer', 'customers', { req: true, list: true }), text('subject', 'Subject', { list: true, wide: true }), date('valid_until', 'Valid until', { list: true }), ref('sales_engineer_id', 'Sales engineer', 'employees', { list: true }),
      sel('status', 'Status', ['Draft', 'Submitted', 'Won', 'Lost', 'Expired'], { def: 'Draft', list: true }), date('submitted_on', 'Submitted on'), text('payment_terms', 'Payment terms'), text('delivery_terms', 'Delivery terms'), area('terms', 'Other terms'), ...taxTotals],
    lines: { label: 'Quoted items', fields: itemLines() },
    presets: { submitted: ['Submitted', `t.status='Submitted'`], pending: ['Drafts pending', `t.status='Draft'`], won: ['Won', `t.status='Won'`], lost: ['Lost', `t.status='Lost'`] },
  },
  follow_ups: {
    label: 'Follow-ups', one: 'Follow-up', dept: 'sales', title: 'subject', date: 'date', perms: { sales: 'crud', operations: 'cru', accounts: 'cr' },
    fields: [date('date', 'Follow-up date', { req: true, list: true, today: true }), ref('customer_id', 'Customer', 'customers', { list: true }), ref('enquiry_id', 'Enquiry', 'enquiries', { list: true }), sel('mode', 'Mode', ['Call', 'Email', 'Visit', 'Meeting', 'WhatsApp'], { def: 'Call', list: true }), text('subject', 'Subject', { req: true, list: true, wide: true }),
      area('outcome', 'Outcome'), ref('owner_id', 'Owner', 'employees', { list: true }), sel('status', 'Status', ['Planned', 'Done', 'Cancelled'], { def: 'Planned', list: true })],
    presets: { due: ['Due', `t.status='Planned' and t.date<=app_today()`], planned: ['Planned', `t.status='Planned'`] },
  },
  tenders: {
    label: 'Tenders', one: 'Tender', dept: 'sales', title: 'tender_id', subtitle: 'description', date: 'closing_date', perms: { sales: 'crud', operations: 'r', accounts: 'r' },
    fields: [text('tender_id', 'Tender ID', { req: true, list: true, unique: true }), sel('portal', 'Portal', ['GeM', 'CPPP', 'State e-Procurement', 'IREPS', 'PSU Portal', 'Other'], { req: true, list: true }), text('buyer', 'Buyer', { req: true, list: true }), text('description', 'Description', { wide: true }), money('value', 'Tender value', { list: true, min: 0, sum: true }), date('closing_date', 'Closing date', { req: true, list: true }),
      sel('eligibility', 'Technical eligibility', ['Under Review', 'Eligible', 'Not Eligible'], { def: 'Under Review', list: true }), money('emd_amount', 'EMD amount', { min: 0 }), sel('emd_status', 'EMD status', ['Not Required', 'Exempted', 'Pending', 'Submitted', 'Refund Due', 'Refunded'], { def: 'Pending', list: true }), sel('bid_status', 'Bid status', ['Preparing', 'Submitted', 'Not Submitted'], { def: 'Preparing', list: true }), date('submitted_on', 'Submitted on'),
      sel('result', 'Result', ['Awaited', 'Won', 'Lost', 'Cancelled'], { def: 'Awaited', list: true }), ref('owner_id', 'Owner', 'employees'), file('document', 'Tender document'), area('remarks', 'Remarks')],
    presets: { open: ['Open to bid', `t.bid_status='Preparing' and t.closing_date>=app_today()`], awaited: ['Result awaited', `t.bid_status='Submitted' and t.result='Awaited'`], won: ['Won', `t.result='Won'`] },
  },
  customers: {
    label: 'Customers', one: 'Customer', dept: 'sales', title: 'name', master: true, perms: { sales: 'crud', operations: 'cru', accounts: 'cru', production: 'r', quality: 'r' }, view: 'party',
    fields: [...party(), sel('segment', 'Segment', ['EPC Contractor', 'Water & Wastewater', 'Oil & Gas', 'Power', 'Chemical & Process', 'Steel & Metals', 'Pharma & Food', 'Government / PSU', 'Dealer', 'Other'], { list: true }), int('payment_days', 'Payment terms (days)', { def: 30, min: 0 }), money('credit_limit', 'Credit limit', { min: 0, hide: ['production', 'quality'] }), bool('active', 'Active', { def: true }), area('notes', 'Notes'),
      expr('outstanding', 'Outstanding', 'money', `coalesce((select sum(g.debit-g.credit) from gl_entries g where g.account='1100' and g.customer_id=t.id),0)`, { list: true, hide: ['production', 'quality'] })],
    presets: { active: ['Active', `t.active`] },
  },
  // ------------------------------------------------------------------------- Accounts
  sales_invoices: {
    label: 'Sales invoices', one: 'Sales invoice', dept: 'accounts', title: 'no', date: 'date', print: ['invoice'], perms: { accounts: 'crud', sales: 'r' }, taxed: 'customer', posting: true, late: true,
    fields: [auto('SI', 'Invoice no.', { late: true }), date('date', 'Invoice date', { req: true, list: true, today: true }), ref('customer_id', 'Customer', 'customers', { req: true, list: true }), ref('order_id', 'Customer order', 'customer_orders'), ref('dispatch_id', 'Dispatch', 'dispatches'), date('due_date', 'Due date', { list: true, help: 'Blank uses the customer payment terms' }),
      sel('supply_type', 'Supply type', ['Regular', 'Export / SEZ under LUT'], { def: 'Regular' }), sel('place_of_supply', 'Place of supply', STATES, { help: 'Blank uses the customer state' }), text('eway_bill', 'E-way bill no.'), area('notes', 'Notes'), ...taxTotals, postable(), expr('outstanding', 'Outstanding', 'money', OUT_INV, { list: true, sum: true }), expr('payment_status', 'Payment', 'text', payStatus(OUT_INV), { list: true })],
    lines: { label: 'Invoice items', fields: itemLines() },
    presets: { draft: ['Drafts', `t.status='Draft'`], posted: ['Posted', `t.status='Posted'`], unpaid: ['Outstanding', `t.status='Posted' and ${OUT_INV}>0.005`], overdue: ['Overdue', `t.status='Posted' and t.due_date<app_today() and ${OUT_INV}>0.005`] },
  },
  sales_notes: {
    label: 'Credit & debit notes', one: 'Customer note', dept: 'accounts', title: 'no', date: 'date', print: ['note'], perms: { accounts: 'crud', sales: 'r' }, taxed: 'customer', posting: true, late: true,
    fields: [auto('CN', 'Note no.', { late: true }), sel('type', 'Type', ['Credit Note', 'Debit Note'], { req: true, def: 'Credit Note', list: true }), date('date', 'Date', { req: true, list: true, today: true }), ref('invoice_id', 'Against invoice', 'sales_invoices', { req: true, list: true, filter: { status: 'Posted' } }), ref('customer_id', 'Customer', 'customers', { calc: true, list: true }), sel('place_of_supply', 'Place of supply', STATES, { calc: true }), text('reason', 'Reason', { req: true, list: true }), ...taxTotals, postable()],
    lines: { label: 'Note items', fields: itemLines() },
  },
  receipts: {
    label: 'Customer receipts', one: 'Receipt', dept: 'accounts', title: 'no', date: 'date', perms: { accounts: 'cr', sales: 'r', operations: 'r' }, posting: true, allocate: { entity: 'sales_invoices', field: 'invoice_id', party: 'customer_id' },
    help: 'Allocate the receipt to invoices, or leave it unallocated to hold it as an advance and allocate later.',
    fields: [auto('RC', 'Receipt no.'), date('date', 'Date', { req: true, list: true, today: true }), ref('customer_id', 'Customer', 'customers', { req: true, list: true }), ref('order_id', 'Customer order (for advances)', 'customer_orders'), ref('bank_account_id', 'Received in', 'bank_accounts', { req: true, list: true }), sel('mode', 'Mode', ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash', 'LC'], { def: 'NEFT', list: true }), text('reference', 'Reference / UTR', { list: true }),
      money('amount', 'Amount received', { req: true, list: true, min: 0.01, sum: true }), money('tds_amount', 'TDS deducted by customer', { def: 0, min: 0 }), text('remarks', 'Remarks'), postable('Posted'), expr('unallocated', 'Unallocated', 'money', `(case when t.status='Posted' then t.amount+coalesce(t.tds_amount,0)-coalesce((select sum(a.amount) from receipts_lines a where a.parent_id=t.id),0) else 0 end)`, { list: true })],
    lines: { label: 'Allocated to invoices', optional: true, fields: [ref('invoice_id', 'Invoice', 'sales_invoices', { req: true, filter: { preset: 'unpaid' }, match: 'customer_id' }), money('amount', 'Amount', { req: true, min: 0.01 })] },
    presets: { advance: ['Unallocated / advances', `t.status='Posted' and t.amount+coalesce(t.tds_amount,0)>coalesce((select sum(a.amount) from receipts_lines a where a.parent_id=t.id),0)`] },
  },
  purchase_invoices: {
    label: 'Purchase invoices', one: 'Purchase invoice', dept: 'accounts', title: 'no', subtitle: 'bill_no', date: 'date', perms: { accounts: 'crud', purchase: 'cr' }, taxed: 'vendor', posting: true,
    fields: [auto('PB', 'Voucher no.'), text('bill_no', 'Vendor bill no.', { req: true, list: true }), date('date', 'Bill date', { req: true, list: true, today: true }), ref('vendor_id', 'Vendor', 'vendors', { req: true, list: true }), ref('purchase_order_id', 'Purchase order', 'purchase_orders', { help: 'Link the PO so the bill is matched against goods received' }), ref('order_id', 'Customer order (direct cost)', 'customer_orders'),
      sel('cost_head', 'Cost head', ['Materials', 'Job Work', 'Freight', 'Inspection Charges', 'Manufacturing Expenses', 'Office Expenses', 'Capital Goods'], { def: 'Materials', req: true }), date('due_date', 'Due date', { list: true, help: 'Blank uses the vendor payment terms' }), bool('itc_eligible', 'GST credit eligible', { def: true }), bool('in_gstr2b', 'Appears in GSTR-2B', { def: false, late: true }), file('bill_file', 'Bill copy'), area('notes', 'Notes'),
      ...taxTotals, postable(), expr('outstanding', 'Outstanding', 'money', OUT_BILL, { list: true, sum: true }), expr('payment_status', 'Payment', 'text', payStatus(OUT_BILL), { list: true })],
    lines: { label: 'Bill items', fields: itemLines() },
    presets: { draft: ['Awaiting posting', `t.status='Draft'`], unpaid: ['Outstanding', `t.status='Posted' and ${OUT_BILL}>0.005`], overdue: ['Overdue', `t.status='Posted' and t.due_date<app_today() and ${OUT_BILL}>0.005`], due_soon: ['Due in 7 days', `t.status='Posted' and t.due_date between app_today() and app_today()+7 and ${OUT_BILL}>0.005`], not_2b: ['Not in GSTR-2B', `t.status='Posted' and t.itc_eligible and not coalesce(t.in_gstr2b,false)`] },
  },
  purchase_notes: {
    label: 'Vendor debit notes', one: 'Vendor note', dept: 'accounts', title: 'no', date: 'date', print: ['note'], perms: { accounts: 'crud', purchase: 'r' }, taxed: 'vendor', posting: true, late: true,
    fields: [auto('DN', 'Note no.', { late: true }), sel('type', 'Type', ['Debit Note', 'Credit Note'], { req: true, def: 'Debit Note', list: true, help: 'A debit note reduces what you owe the vendor' }), date('date', 'Date', { req: true, list: true, today: true }), ref('bill_id', 'Against bill', 'purchase_invoices', { req: true, list: true, filter: { status: 'Posted' } }), ref('vendor_id', 'Vendor', 'vendors', { calc: true, list: true }), text('reason', 'Reason', { req: true, list: true }), ...taxTotals, postable()],
    lines: { label: 'Note items', fields: itemLines() },
  },
  vendor_payments: {
    label: 'Vendor payments', one: 'Vendor payment', dept: 'accounts', title: 'no', date: 'date', perms: { accounts: 'cr', purchase: 'r' }, posting: true, allocate: { entity: 'purchase_invoices', field: 'bill_id', party: 'vendor_id' },
    help: 'Allocate the payment to bills, or leave it unallocated to record an advance.',
    fields: [auto('VP', 'Payment no.'), date('date', 'Date', { req: true, list: true, today: true }), ref('vendor_id', 'Vendor', 'vendors', { req: true, list: true }), ref('purchase_order_id', 'Purchase order (for advances)', 'purchase_orders'), ref('bank_account_id', 'Paid from', 'bank_accounts', { req: true, list: true }), sel('mode', 'Mode', ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash', 'LC'], { def: 'NEFT', list: true }), text('reference', 'Reference / UTR', { list: true }),
      money('amount', 'Amount paid', { req: true, list: true, min: 0.01, sum: true }), money('tds_amount', 'TDS deducted', { def: 0, min: 0 }), text('remarks', 'Remarks'), postable('Posted'), expr('unallocated', 'Unallocated', 'money', `(case when t.status='Posted' then t.amount+coalesce(t.tds_amount,0)-coalesce((select sum(a.amount) from vendor_payments_lines a where a.parent_id=t.id),0) else 0 end)`, { list: true })],
    lines: { label: 'Allocated to bills', optional: true, fields: [ref('bill_id', 'Bill', 'purchase_invoices', { req: true, filter: { preset: 'unpaid' }, match: 'vendor_id' }), money('amount', 'Amount', { req: true, min: 0.01 })] },
    presets: { advance: ['Unallocated / advances', `t.status='Posted' and t.amount+coalesce(t.tds_amount,0)>coalesce((select sum(a.amount) from vendor_payments_lines a where a.parent_id=t.id),0)`] },
  },
  expenses: {
    label: 'Expenses', one: 'Expense', dept: 'accounts', title: 'no', subtitle: 'description', date: 'date', perms: { accounts: 'crud', operations: 'cr', purchase: 'cr', hr: 'cr' }, approval: ['director'],
    help: 'Approved expenses are posted to the books and paid from the selected account.',
    fields: [auto('EX', 'Expense no.'), date('date', 'Date', { req: true, list: true, today: true }), sel('category', 'Category', EXPENSE_CATEGORIES, { req: true, list: true }), text('description', 'Description', { req: true, list: true, wide: true }), ref('vendor_id', 'Vendor', 'vendors'), ref('order_id', 'Customer order', 'customer_orders'), ref('bank_account_id', 'Paid from', 'bank_accounts', { req: true, list: true }),
      money('amount', 'Amount before GST', { req: true, min: 0.01, list: true, sum: true }), money('cgst', 'CGST', { def: 0, min: 0 }), money('sgst', 'SGST', { def: 0, min: 0 }), money('igst', 'IGST', { def: 0, min: 0 }), bool('itc_eligible', 'GST credit eligible', { def: false }), calc('total', 'Total', { list: true, sum: true }), file('receipt_file', 'Receipt'), ...approval],
    presets: { pending: ['Awaiting approval', `t.approval_status='Pending'`], approved: ['Approved', `t.approval_status='Approved'`] },
  },
  journals: {
    label: 'Journal vouchers', one: 'Journal voucher', dept: 'accounts', title: 'no', subtitle: 'narration', date: 'date', perms: { accounts: 'crud' }, posting: true,
    help: 'For opening balances, depreciation, loans, GST and TDS payments, bank transfers and corrections. Debits must equal credits.',
    fields: [auto('JV', 'Voucher no.'), date('date', 'Date', { req: true, list: true, today: true }), text('narration', 'Narration', { req: true, list: true, wide: true }), calc('total', 'Amount', { list: true }), postable()],
    lines: { label: 'Entries', fields: [sel('account', 'Account', 'accounts', { req: true, wide: true }), ref('bank_account_id', 'Bank / cash account', 'bank_accounts'), ref('customer_id', 'Customer', 'customers'), ref('vendor_id', 'Vendor', 'vendors'), money('debit', 'Debit', { min: 0 }), money('credit', 'Credit', { min: 0 })] },
  },
  bank_accounts: {
    label: 'Bank & cash accounts', one: 'Account', dept: 'accounts', title: 'name', master: true, perms: { accounts: 'cru', operations: '', purchase: '', hr: '' },
    fields: [text('name', 'Account name', { req: true, list: true, unique: true }), sel('type', 'Type', ['Bank', 'Cash'], { req: true, def: 'Bank', list: true }), text('account_no', 'Account number'), text('ifsc', 'IFSC'), text('branch', 'Branch', { list: true }), money('opening_balance', 'Opening balance', { def: 0 }), date('opening_date', 'Opening balance date', { req: true }), bool('active', 'Active', { def: true }),
      expr('balance', 'Balance', 'money', `coalesce((select sum(g.debit-g.credit) from gl_entries g where g.account='1000' and g.bank_account_id=t.id and g.date<=app_today()),0)`, { list: true, sum: true })],
  },
  gst_filings: {
    label: 'GST returns filed', one: 'GST return', dept: 'accounts', title: 'return_type', date: 'period', perms: { accounts: 'crud' },
    help: 'Enter the figures as filed on the GST portal. The GST reconciliation report compares them with the books.',
    fields: [date('period', 'Return month', { req: true, list: true, help: 'Any date in the month' }), sel('return_type', 'Return', ['GSTR-1', 'GSTR-3B'], { req: true, list: true }), money('taxable', 'Taxable value', { req: true, list: true }), money('cgst', 'CGST', { req: true, list: true }), money('sgst', 'SGST', { req: true, list: true }), money('igst', 'IGST', { req: true, list: true }), money('itc_claimed', 'ITC claimed (3B)', { list: true, def: 0 }), text('arn', 'ARN', { list: true }), date('filed_on', 'Filed on', { list: true })],
  },
  // ------------------------------------------------------------------------- Purchase
  requisitions: {
    label: 'Purchase requisitions', one: 'Requisition', dept: 'purchase', title: 'no', date: 'date', view: 'requisition', perms: { purchase: 'crud', production: 'cru', operations: 'r', quality: 'cr' }, approval: ['director', 'operations'],
    fields: [auto('PR', 'Requisition no.'), date('date', 'Date', { req: true, list: true, today: true }), ref('requested_by', 'Requested by', 'employees', { list: true }), ref('production_order_id', 'Production order', 'production_orders', { list: true }), date('required_by', 'Required by', { list: true }), sel('priority', 'Priority', ['Normal', 'High', 'Urgent'], { def: 'Normal', list: true }), sel('status', 'Status', ['Open', 'Quoted', 'Ordered', 'Closed'], { def: 'Open', list: true }), text('remarks', 'Remarks'), ...approval],
    lines: { label: 'Materials requested', fields: [ref('item_id', 'Item', 'items', { req: true, wide: true }), num('qty', 'Qty', { req: true, min: 0.001 }), text('specification', 'Specification', { wide: true })] },
    presets: { open: ['Open', `t.status in ('Open','Quoted')`], pending: ['Awaiting approval', `t.approval_status='Pending'`] },
  },
  vendor_quotes: {
    label: 'Vendor quotations', one: 'Vendor quotation', dept: 'purchase', title: 'no', date: 'date', perms: { purchase: 'crud', accounts: 'r' },
    fields: [auto('VQ', 'Quote no.'), ref('requisition_id', 'Requisition', 'requisitions', { req: true, list: true }), ref('vendor_id', 'Vendor', 'vendors', { req: true, list: true }), text('vendor_ref', 'Vendor reference'), date('date', 'Date', { req: true, list: true, today: true }), date('valid_until', 'Valid until'), int('delivery_days', 'Delivery (days)', { list: true, min: 0 }), text('payment_terms', 'Payment terms', { list: true }), money('freight', 'Freight', { def: 0, min: 0 }), file('quote_file', 'Quotation copy'), calc('total', 'Landed cost before GST', { list: true }), sel('status', 'Status', ['Received', 'Selected', 'Not Selected'], { def: 'Received', list: true })],
    lines: { label: 'Quoted rates', fields: [ref('item_id', 'Item', 'items', { req: true, wide: true }), num('qty', 'Qty', { req: true, min: 0.001 }), money('rate', 'Rate', { req: true, min: 0 }), sel('gst_rate', 'GST', GST_RATES, { def: 18, numeric: true }), calc('amount', 'Amount')] },
  },
  purchase_orders: {
    label: 'Purchase orders', one: 'Purchase order', dept: 'purchase', title: 'no', date: 'date', print: ['purchase-order'], perms: { purchase: 'crud', accounts: 'r', production: 'r', operations: 'r', quality: 'r' }, taxed: 'vendor', approval: ['director'],
    fields: [auto('PO', 'PO number'), date('date', 'Date', { req: true, list: true, today: true }), ref('vendor_id', 'Vendor', 'vendors', { req: true, list: true }), ref('requisition_id', 'Requisition', 'requisitions'), ref('production_order_id', 'Production order', 'production_orders'), date('expected_date', 'Expected delivery', { req: true, list: true }), sel('status', 'Status', ['Open', 'Partially Received', 'Received', 'Closed', 'Cancelled'], { def: 'Open', list: true }), text('payment_terms', 'Payment terms'), text('delivery_terms', 'Delivery terms'), area('terms', 'Special instructions'), ...taxTotals.map((f) => ({ ...f, hide: ['production', 'quality'] })), ...approval],
    lines: { label: 'Ordered items', fields: itemLines(), hideMoney: ['production', 'quality'] },
    presets: { open: ['Open', `t.status in ('Open','Partially Received')`], pending: ['Awaiting approval', `t.approval_status='Pending' and t.status<>'Cancelled'`], late: ['Overdue delivery', `t.status in ('Open','Partially Received') and t.expected_date<app_today()`] },
  },
  material_receipts: {
    label: 'Material receipts (MRN)', one: 'Material receipt', dept: 'purchase', title: 'no', date: 'date', print: ['mrn'], perms: { purchase: 'crud', quality: 'ru', accounts: 'r', production: 'r' }, posting: true, deptRead: ['Stores'],
    help: 'Stock is updated when the receipt is posted, after inspection quantities are entered.',
    fields: [auto('MRN', 'MRN no.'), date('date', 'Receipt date', { req: true, list: true, today: true }), ref('purchase_order_id', 'Purchase order', 'purchase_orders', { req: true, list: true }), ref('vendor_id', 'Vendor', 'vendors', { calc: true, list: true }), text('challan_no', 'Vendor challan no.', { list: true }), text('vehicle_no', 'Vehicle no.'), sel('inspection_status', 'Inspection', ['Pending', 'Accepted', 'Partially Accepted', 'Rejected'], { def: 'Pending', list: true }), text('remarks', 'Remarks'), postable()],
    lines: { label: 'Materials received', fields: [ref('item_id', 'Item', 'items', { req: true, wide: true }), num('qty_received', 'Received', { req: true, min: 0.001 }), num('qty_accepted', 'Accepted', { min: 0, def: 0 }), num('qty_rejected', 'Rejected', { min: 0, def: 0 }), text('heat_no', 'Heat / batch no.'), text('remarks', 'Remarks')] },
    presets: { inspect: ['Awaiting inspection', `t.status='Draft' and t.inspection_status='Pending'`], topost: ['Ready to post', `t.status='Draft' and t.inspection_status<>'Pending'`] },
  },
  vendors: {
    label: 'Vendors', one: 'Vendor', dept: 'purchase', title: 'name', master: true, perms: { purchase: 'crud', accounts: 'cru', quality: 'r' }, view: 'party',
    fields: [...party(), sel('category', 'Category', ['Castings', 'Forgings', 'Machining / Job Work', 'Actuators', 'Accessories', 'Fasteners', 'Consumables', 'Transport', 'Inspection Agency', 'Services', 'Other'], { list: true }), int('payment_days', 'Payment terms (days)', { def: 30, min: 0 }), bool('msme', 'MSME registered'), bool('active', 'Active', { def: true }), area('notes', 'Notes'),
      expr('outstanding', 'Payable', 'money', `coalesce((select sum(g.credit-g.debit) from gl_entries g where g.account='2000' and g.vendor_id=t.id),0)`, { list: true, hide: ['quality'] })],
  },
  // ------------------------------------------------------------------------- Inventory
  items: {
    label: 'Stock items', one: 'Stock item', dept: 'inventory', title: 'code', subtitle: 'description', master: true, perms: { purchase: 'crud', production: 'r', operations: 'r', quality: 'r', accounts: 'r', sales: 'r' }, deptRead: ['Stores', 'Production'],
    fields: [text('code', 'Item code', { req: true, list: true, unique: true }), text('description', 'Material description', { req: true, list: true, wide: true }), sel('category', 'Category', CATEGORIES, { req: true, list: true }), text('grade', 'Grade / MOC', { list: true }), text('size', 'Size'), sel('uom', 'Unit', UOM, { def: 'Nos', req: true }), text('hsn', 'HSN code', { def: '8481' }), sel('gst_rate', 'GST rate', GST_RATES, { def: 18, numeric: true }),
      expr('on_hand', 'In stock', 'num', ON_HAND, { list: true }), expr('reserved', 'Reserved', 'num', RESERVED, { list: true }), expr('available', 'Available', 'num', `(${ON_HAND}-${RESERVED})`, { list: true }), num('min_stock', 'Minimum stock', { def: 0, min: 0 }), num('reorder_level', 'Reorder level', { def: 0, min: 0, list: true }), text('location', 'Warehouse location', { list: true }), ref('vendor_id', 'Preferred supplier', 'vendors'), money('purchase_rate', 'Purchase rate', { min: 0, hide: ['production', 'quality', 'sales'] }),
      expr('stock_value', 'Stock value', 'money', `coalesce((select s.value from v_stock s where s.item_id=t.id),0)`, { list: true, sum: true, hide: ['production', 'quality', 'sales'] }), bool('active', 'Active', { def: true })],
    presets: { low: ['Low stock', `t.active and t.reorder_level>0 and ${ON_HAND}<=t.reorder_level`], critical: ['Below minimum', `t.active and t.min_stock>0 and ${ON_HAND}<t.min_stock`], fg: ['Finished goods', `t.category='Finished Goods'`] },
  },
  stock_movements: {
    label: 'Stock ledger', one: 'Stock entry', dept: 'inventory', title: 'type', date: 'date', perms: { purchase: 'cr', production: 'cr', accounts: 'r' }, immutable: true, deptRead: ['Stores'],
    help: 'Stock entries are permanent. Correct a mistake with an adjustment. Receipts, production output and dispatches post here automatically.',
    fields: [date('date', 'Date', { req: true, list: true, today: true }), sel('type', 'Movement', Object.keys(MOVES), { req: true, list: true, manual: ['Opening', 'Issue to Production', 'Return from Production', 'Consumption', 'Adjustment In', 'Adjustment Out'] }), ref('item_id', 'Item', 'items', { req: true, list: true }), num('qty', 'Quantity', { req: true, min: 0.001 }), expr('qty_in', 'In', 'num', `(case when t.qty_signed>0 then t.qty_signed end)`, { list: true }), expr('qty_out', 'Out', 'num', `(case when t.qty_signed<0 then -t.qty_signed end)`, { list: true }),
      money('rate', 'Rate', { min: 0, list: true, help: 'Needed for opening stock. Issues use average cost automatically.', hide: ['production'] }), calc('value', 'Value', { list: true, hide: ['production'] }), { name: 'qty_signed', label: 'Signed quantity', type: 'num', calc: true, hidden: true }, ref('production_order_id', 'Production order', 'production_orders', { list: true }), ref('order_id', 'Customer order', 'customer_orders', { calc: true }), ref('purchase_order_id', 'Purchase order', 'purchase_orders', { calc: true }), text('ref_type', 'Source', { calc: true, hidden: true }), int('ref_id', 'Source id', { calc: true, hidden: true }), text('remarks', 'Remarks', { list: true })],
  },
  // ------------------------------------------------------------------------- Quality
  inspections: {
    label: 'Inspections & tests', one: 'Inspection', dept: 'quality', title: 'no', date: 'date', perms: { quality: 'crud', production: 'cr', operations: 'r', purchase: 'r' }, deptRead: ['Quality'],
    fields: [auto('QC', 'Inspection no.'), sel('type', 'Type', INSPECTION_TYPES, { req: true, list: true }), date('date', 'Date', { req: true, list: true, today: true }), ref('production_order_id', 'Production order', 'production_orders', { list: true }), ref('material_receipt_id', 'Material receipt', 'material_receipts'), ref('item_id', 'Item', 'items'), text('standard', 'Standard', { help: 'For example API 598 or IS 14846' }), num('test_pressure', 'Test pressure (bar)', { min: 0 }), num('duration_min', 'Duration (min)', { min: 0 }), text('test_medium', 'Test medium'), ref('instrument_id', 'Instrument', 'calibrations'),
      num('qty_inspected', 'Inspected', { req: true, list: true, min: 0 }), num('qty_accepted', 'Accepted', { list: true, def: 0, min: 0 }), num('qty_rework', 'Rework', { list: true, def: 0, min: 0 }), num('qty_rejected', 'Rejected', { list: true, def: 0, min: 0 }), sel('result', 'Result', ['Pending', 'Pass', 'Fail', 'Conditional'], { def: 'Pending', list: true }), ref('inspector_id', 'Inspector', 'employees', { list: true }), area('observations', 'Observations'), file('report_file', 'Report')],
    presets: { pending: ['Pending', `t.result='Pending'`], failed: ['Failed / rework', `t.result='Fail' or coalesce(t.qty_rejected,0)+coalesce(t.qty_rework,0)>0`], tests: ['Pressure & leak tests', `t.type in ('Hydrostatic Test','Pneumatic Test','Seat Leakage Test')`] },
  },
  documents: {
    label: 'Quality documents', one: 'Quality document', dept: 'quality', title: 'title', date: 'date', perms: { quality: 'crud', production: 'cr', operations: 'r', sales: 'r' }, approval: ['director', 'quality'], deptRead: ['Quality'],
    fields: [sel('type', 'Document type', DOC_TYPES, { req: true, list: true }), text('title', 'Title / reference', { req: true, list: true, wide: true }), ref('production_order_id', 'Production order', 'production_orders', { req: true, list: true }), ref('order_id', 'Customer order', 'customer_orders', { calc: true, list: true }), text('po_no', 'Customer PO', { calc: true, list: true }), text('revision', 'Revision', { def: '0' }), date('date', 'Document date', { list: true, today: true }), file('file_id', 'File', { req: true, list: true }), text('remarks', 'Remarks'), ...approval],
    presets: { pending: ['Awaiting approval', `t.approval_status='Pending'`] },
  },
  tpi_calls: {
    label: 'Third-party inspection', one: 'Inspection call', dept: 'quality', title: 'call_no', date: 'inspection_date', perms: { quality: 'crud', operations: 'cru', production: 'r' },
    fields: [text('call_no', 'Inspection call no.', { req: true, list: true }), sel('agency', 'Agency', ['TUV', 'Bureau Veritas', 'SGS', 'DNV', 'RITES', 'EIL', 'IRCLASS', 'Lloyds', 'Customer Representative', 'Other'], { req: true, list: true }), ref('order_id', 'Customer order', 'customer_orders', { req: true, list: true }), ref('production_order_id', 'Production order', 'production_orders', { list: true }), date('call_date', 'Call raised on'), date('inspection_date', 'Inspection date', { req: true, list: true }), text('inspector_name', 'Inspector', { list: true }), text('inspector_contact', 'Inspector contact'),
      sel('status', 'Status', ['Scheduled', 'In Progress', 'Completed', 'Re-inspection Required', 'Cancelled'], { def: 'Scheduled', list: true }), area('observations', 'Observations'), date('reinspection_date', 'Re-inspection date'), sel('approval', 'Inspection approval', ['Awaited', 'Approved', 'Rejected'], { def: 'Awaited', list: true }), text('release_note_no', 'Release note no.'), file('report_file', 'Inspection report')],
    presets: { pending: ['Pending', `t.status in ('Scheduled','In Progress','Re-inspection Required')`], reinspect: ['Re-inspection', `t.status='Re-inspection Required'`] },
  },
  calibrations: {
    label: 'Calibration records', one: 'Instrument', dept: 'quality', title: 'instrument_id', subtitle: 'name', master: true, perms: { quality: 'crud', production: 'r' },
    fields: [text('instrument_id', 'Instrument ID', { req: true, list: true, unique: true }), text('name', 'Instrument', { req: true, list: true }), text('range', 'Range / least count', { list: true }), text('location', 'Location'), text('agency', 'Calibration agency'), text('certificate_no', 'Certificate no.', { list: true }), date('calibrated_on', 'Calibrated on', { req: true, list: true }), date('due_on', 'Next due', { req: true, list: true }), file('certificate', 'Certificate'), text('remarks', 'Remarks')],
    presets: { due: ['Due in 30 days', `t.due_on<=app_today()+30`], expired: ['Expired', `t.due_on<app_today()`] },
  },
  // ------------------------------------------------------------------------- Dispatch
  dispatches: {
    label: 'Dispatches', one: 'Dispatch', dept: 'dispatch', title: 'no', date: 'dispatch_date', print: ['challan', 'packing-list'], perms: { operations: 'crud', accounts: 'r', sales: 'r', production: 'r' }, deptRead: ['Dispatch', 'Stores'],
    fields: [auto('DC', 'Challan no.'), ref('order_id', 'Customer order', 'customer_orders', { req: true, list: true }), ref('customer_id', 'Customer', 'customers', { calc: true, list: true }), sel('status', 'Status', ['Planned', 'Packed', 'Dispatched', 'In Transit', 'Delivered', 'Cancelled'], { def: 'Planned', list: true }), date('dispatch_date', 'Dispatch date', { req: true, list: true }), date('expected_delivery', 'Expected delivery', { list: true }), text('transporter', 'Transporter', { list: true }), text('transporter_id', 'Transporter GSTIN / ID'), text('lr_no', 'LR number', { list: true }), text('vehicle_no', 'Vehicle no.'), text('eway_bill', 'E-way bill no.'), money('freight_charges', 'Freight charges', { min: 0, def: 0, help: 'For reference. Record the cost under Expenses or Purchase invoices.' }), sel('freight_terms', 'Freight terms', ['Paid', 'To Pay', 'Ex-Works'], { def: 'Paid' }), area('delivery_address', 'Delivery address'),
      text('tracking_note', 'Tracking update'), date('delivered_on', 'Delivered on'), text('received_by', 'Received by'), file('pod_file', 'Proof of delivery'), area('remarks', 'Remarks')],
    lines: { label: 'Packing details', fields: [ref('production_order_id', 'Production order', 'production_orders'), text('description', 'Description', { req: true, wide: true }), num('qty', 'Qty', { req: true, min: 0.001 }), text('package_no', 'Package no.'), sel('package_type', 'Package', ['Wooden Box', 'Pallet', 'Carton', 'Loose', 'Crate']), num('net_weight', 'Net wt (kg)', { min: 0 }), num('gross_weight', 'Gross wt (kg)', { min: 0 }), text('dimensions', 'Dimensions (mm)')] },
    presets: { pending: ['Pending dispatch', `t.status in ('Planned','Packed')`], transit: ['In transit', `t.status in ('Dispatched','In Transit')`], overdue: ['Overdue delivery', `t.status in ('Dispatched','In Transit') and t.expected_delivery<app_today()`], delivered: ['Delivered', `t.status='Delivered'`], no_pod: ['POD missing', `t.status='Delivered' and t.pod_file is null`] },
  },
  // ------------------------------------------------------------------------- HR
  employees: {
    label: 'Employees', one: 'Employee', dept: 'hr', title: 'name', subtitle: 'designation', master: true, perms: { hr: 'crud', accounts: 'r' },
    fields: [text('code', 'Employee code', { req: true, list: true, unique: true }), text('name', 'Name', { req: true, list: true }), sel('department', 'Department', DEPARTMENTS, { req: true, list: true }), text('designation', 'Designation', { list: true }), phone('phone', 'Phone', { list: true }), email('email', 'Email'), date('joined_on', 'Date of joining', { list: true }), ref('manager_id', 'Reports to', 'employees'), money('monthly_gross', 'Monthly gross salary', { min: 0 }), text('uan', 'UAN'), text('esi_no', 'ESI no.'), area('address', 'Address'), text('emergency_contact', 'Emergency contact'), sel('status', 'Status', ['Active', 'On Notice', 'Left'], { def: 'Active', list: true })],
    presets: { active: ['Active', `t.status<>'Left'`] },
  },
  attendance: {
    label: 'Attendance', one: 'Attendance entry', dept: 'hr', title: 'date', date: 'date', view: 'attendance', perms: { hr: 'crud', production: 'r', operations: 'r', accounts: 'r', purchase: 'r', quality: 'r', sales: 'r', employee: 'r' }, scope: { field: 'employee_id', roles: ['production', 'operations', 'purchase', 'quality', 'sales', 'employee'] }, uniqueOn: ['employee_id', 'date'],
    fields: [date('date', 'Date', { req: true, list: true, today: true }), ref('employee_id', 'Employee', 'employees', { req: true, list: true }), sel('status', 'Status', ['Present', 'Absent', 'Half Day', 'On Leave', 'Weekly Off', 'Holiday'], { req: true, def: 'Present', list: true }), text('check_in', 'In time', { list: true }), text('check_out', 'Out time', { list: true }), num('overtime_hours', 'Overtime (hrs)', { list: true, min: 0, def: 0 }), text('remarks', 'Remarks')],
  },
  leave_requests: {
    label: 'Leave requests', one: 'Leave request', dept: 'hr', title: 'type', date: 'from_date', perms: { hr: 'crud', production: 'cr', operations: 'cr', accounts: 'cr', purchase: 'cr', quality: 'cr', sales: 'cr', employee: 'cr' }, approval: ['director', 'hr'], scope: { field: 'employee_id', roles: ['production', 'operations', 'accounts', 'purchase', 'quality', 'sales', 'employee'] },
    fields: [ref('employee_id', 'Employee', 'employees', { list: true, selfDefault: true }), sel('type', 'Leave type', ['Casual', 'Sick', 'Earned', 'Compensatory', 'Unpaid'], { req: true, list: true }), date('from_date', 'From', { req: true, list: true }), date('to_date', 'To', { req: true, list: true }), expr('days', 'Days', 'num', `(t.to_date-t.from_date+1)`, { list: true }), text('reason', 'Reason', { req: true, list: true, wide: true }), ...approval],
    presets: { pending: ['Awaiting approval', `t.approval_status='Pending'`] },
  },
  salaries: {
    label: 'Salary records', one: 'Salary record', dept: 'hr', title: 'no', date: 'month', perms: { hr: 'crud', accounts: 'ru' }, uniqueOn: ['employee_id', 'month'], posting: true,
    help: 'Posting books the salary cost in its month. Enter the payment date and account when it is paid.',
    fields: [auto('SAL', 'Record no.'), date('month', 'Salary month', { req: true, list: true, help: 'Any date in the month' }), ref('employee_id', 'Employee', 'employees', { req: true, list: true }), num('days_paid', 'Days paid', { min: 0, max: 31 }), money('basic', 'Basic', { req: true, min: 0 }), money('hra', 'HRA', { def: 0, min: 0 }), money('allowances', 'Other allowances', { def: 0, min: 0 }), money('overtime', 'Overtime', { def: 0, min: 0 }), calc('gross', 'Gross', { list: true, sum: true }), money('pf', 'PF (employee)', { def: 0, min: 0 }), money('esi', 'ESI (employee)', { def: 0, min: 0 }), money('professional_tax', 'Professional tax', { def: 0, min: 0 }), money('tds', 'TDS', { def: 0, min: 0 }), money('other_deductions', 'Advance recovery / other', { def: 0, min: 0 }), calc('net', 'Net pay', { list: true, sum: true }), postable(),
      date('paid_on', 'Paid on', { list: true, late: true }), ref('bank_account_id', 'Paid from', 'bank_accounts', { late: true })],
    presets: { unpaid: ['Posted, not paid', `t.status='Posted' and t.paid_on is null`] },
  },
  tasks: {
    label: 'Tasks', one: 'Task', dept: 'hr', title: 'title', date: 'due_date', perms: { production: 'crud', operations: 'crud', accounts: 'crud', purchase: 'crud', quality: 'crud', sales: 'crud', hr: 'crud', employee: 'ru' }, scope: { field: 'assigned_to', roles: ['employee'] }, scopeWrite: ['status', 'progress', 'work_update'],
    fields: [text('title', 'Task', { req: true, list: true, wide: true }), area('description', 'Details'), ref('assigned_to', 'Assigned to', 'employees', { req: true, list: true }), sel('department', 'Department', DEPARTMENTS, { req: true, list: true }), ref('order_id', 'Customer order', 'customer_orders'), ref('production_order_id', 'Production order', 'production_orders'), sel('priority', 'Priority', ['Low', 'Normal', 'High', 'Urgent'], { def: 'Normal', list: true }), date('due_date', 'Due date', { req: true, list: true }), sel('status', 'Status', ['Open', 'In Progress', 'Blocked', 'Completed'], { def: 'Open', list: true }), int('progress', 'Progress %', { def: 0, min: 0, max: 100, list: true }), area('work_update', 'Work update'), date('completed_on', 'Completed on', { calc: true })],
    presets: { open: ['Open', `t.status<>'Completed'`], overdue: ['Overdue', `t.status<>'Completed' and t.due_date<app_today()`], completed: ['Completed', `t.status='Completed'`] },
  },
};
for (const [name, e] of Object.entries(ENTITIES)) {
  e.name = name;
}

export const DEPT_NAV = [
  ['production', 'Production'], ['operations', 'Operations'], ['accounts', 'Accounts & Finance'], ['sales', 'Sales & CRM'], ['purchase', 'Purchase'],
  ['inventory', 'Inventory & Stores'], ['quality', 'Quality Control'], ['dispatch', 'Dispatch & Logistics'], ['hr', 'Human Resources'],
];

/** Chart of accounts: code, name, type, group. */
export const ACCOUNTS = [
  ['1000', 'Bank and cash', 'Asset', 'Current assets'], ['1100', 'Trade receivables', 'Asset', 'Current assets'], ['1200', 'Stock in hand', 'Asset', 'Current assets'], ['1210', 'Work in progress', 'Asset', 'Current assets'],
  ['1300', 'Input CGST', 'Asset', 'Current assets'], ['1301', 'Input SGST', 'Asset', 'Current assets'], ['1302', 'Input IGST', 'Asset', 'Current assets'], ['1400', 'TDS receivable', 'Asset', 'Current assets'], ['1500', 'Fixed assets', 'Asset', 'Fixed assets'], ['1600', 'Deposits and other assets', 'Asset', 'Current assets'],
  ['2000', 'Trade payables', 'Liability', 'Current liabilities'], ['2050', 'Goods received, bill pending', 'Liability', 'Current liabilities'], ['2100', 'Output CGST', 'Liability', 'Current liabilities'], ['2101', 'Output SGST', 'Liability', 'Current liabilities'], ['2102', 'Output IGST', 'Liability', 'Current liabilities'],
  ['2200', 'TDS payable', 'Liability', 'Current liabilities'], ['2300', 'Salaries payable', 'Liability', 'Current liabilities'], ['2310', 'PF, ESI and other deductions payable', 'Liability', 'Current liabilities'], ['2400', 'Loans', 'Liability', 'Loans'], ['2500', 'Other liabilities', 'Liability', 'Current liabilities'],
  ['3000', 'Share capital', 'Equity', 'Capital and reserves'], ['3050', 'Opening balance equity', 'Equity', 'Capital and reserves'], ['3100', 'Reserves and surplus', 'Equity', 'Capital and reserves'],
  ['4000', 'Sales', 'Income', 'Revenue'], ['4010', 'Sales returns', 'Income', 'Revenue'], ['4100', 'Other income', 'Income', 'Other income'],
  ['5000', 'Cost of goods sold', 'Expense', 'Direct costs'], ['5010', 'Direct material purchases', 'Expense', 'Direct costs'], ['5030', 'Manufacturing expenses', 'Expense', 'Direct costs'], ['5040', 'Job work', 'Expense', 'Direct costs'], ['5050', 'Inspection charges', 'Expense', 'Direct costs'], ['5060', 'Stock adjustments', 'Expense', 'Direct costs'], ['5070', 'Consumables used', 'Expense', 'Direct costs'],
  ['6000', 'Salaries', 'Expense', 'Overheads'], ['6010', 'Rent', 'Expense', 'Overheads'], ['6020', 'Electricity', 'Expense', 'Overheads'], ['6030', 'Transportation', 'Expense', 'Overheads'], ['6040', 'Freight', 'Expense', 'Overheads'], ['6050', 'Office expenses', 'Expense', 'Overheads'], ['6060', 'Other expenses', 'Expense', 'Overheads'], ['6070', 'Round off', 'Expense', 'Overheads'], ['6080', 'GST not creditable', 'Expense', 'Overheads'], ['6090', 'Depreciation', 'Expense', 'Overheads'], ['6100', 'Interest and bank charges', 'Expense', 'Overheads'],
];

// ---- access rules --------------------------------------------------------------------
export function can(user, entityName, action) {
  const e = ENTITIES[entityName];
  if (!e || !user) return false;
  if (e.noCreate && 'cd'.includes(action)) return false;
  if (e.immutable && action === 'u') return false;
  if (action === 'a') return !!e.approval?.includes(user.role);
  if (user.role === 'director') return !(e.name === 'receipts' || e.name === 'vendor_payments') || !'ud'.includes(action);
  if ((e.perms[user.role] || '').includes(action)) return true;
  return action === 'r' && user.role === 'employee' && !!e.deptRead?.includes(user.department);
}
export function fieldHidden(user, e, f, inLines = false) {
  if (user.role === 'director') return false;
  if (f.hide?.includes(user.role)) return true;
  if (inLines && f.type === 'money' && e.lines?.hideMoney?.includes(user.role)) return true;
  // Employees never see amounts in departmental records.
  return user.role === 'employee' && f.type === 'money';
}
