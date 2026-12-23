// GST arithmetic. Amounts are rounded to the paisa per line so documents, returns and ledgers agree exactly.
export const r2 = (n) => {
  const x = Number(n) || 0;
  return (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7)) / 100;
};
export const sum = (list, f) => r2(list.reduce((a, x) => a + (Number(typeof f === 'function' ? f(x) : x[f]) || 0), 0));

export function lineAmount(l) { return r2(Number(l.qty) * Number(l.rate) * (1 - (Number(l.discount_pct) || 0) / 100)); }

/** kind: 'intra' splits into CGST and SGST, 'inter' is IGST, 'zero' has no tax (export or SEZ under LUT). */
export function lineTax(amount, rate, kind) {
  if (kind === 'zero') return { cgst: 0, sgst: 0, igst: 0 };
  if (kind === 'inter') return { cgst: 0, sgst: 0, igst: r2((amount * rate) / 100) };
  const half = r2((amount * rate) / 200);
  return { cgst: half, sgst: half, igst: 0 };
}

export function documentTotals(lines, kind) {
  const t = { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
  for (const l of lines) {
    l.amount = lineAmount(l);
    const x = lineTax(l.amount, Number(l.gst_rate) || 0, kind);
    t.taxable += l.amount; t.cgst += x.cgst; t.sgst += x.sgst; t.igst += x.igst;
  }
  for (const k of Object.keys(t)) t[k] = r2(t[k]);
  const exact = r2(t.taxable + t.cgst + t.sgst + t.igst);
  t.total = Math.round(exact);
  t.round_off = r2(t.total - exact);
  return t;
}

/** Apply input credit in the order the GST rules require: IGST credit first, then CGST and SGST credit
 *  against their own head and then IGST. CGST and SGST credit are never set off against each other. */
export function setOff(liability, credit) {
  const due = { ...liability }, cr = { ...credit }, used = [];
  const use = (from, to) => {
    const a = r2(Math.min(Math.max(cr[from], 0), Math.max(due[to], 0)));
    if (a > 0) { cr[from] = r2(cr[from] - a); due[to] = r2(due[to] - a); used.push({ from, to, amount: a }); }
  };
  use('igst', 'igst');
  // Remaining IGST credit may go to either head; use it where own-head credit falls shortest.
  const need = (h) => Math.max(due[h] - cr[h], 0);
  for (const h of need('cgst') >= need('sgst') ? ['cgst', 'sgst'] : ['sgst', 'cgst']) {
    const a = r2(Math.min(cr.igst, need(h)));
    if (a > 0) { cr.igst = r2(cr.igst - a); due[h] = r2(due[h] - a); used.push({ from: 'igst', to: h, amount: a }); }
  }
  use('igst', 'cgst'); use('igst', 'sgst');
  use('cgst', 'cgst'); use('sgst', 'sgst'); use('cgst', 'igst'); use('sgst', 'igst');
  return { payable: due, carry: cr, used };
}

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function gstinCheckDigit(first14) {
  let s = 0;
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    s += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (s % 36)) % 36];
}
export function validGstin(g) {
  return /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g) && gstinCheckDigit(g) === g[14];
}
