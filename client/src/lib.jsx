import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export async function api(path, { method = 'GET', body, raw, headers } = {}) {
  let r;
  try {
    r = await fetch('/api' + path, { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'fluir-erp', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw ? body : body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('Could not reach the server. Check your connection and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !['/login', '/session'].includes(path)) window.dispatchEvent(new Event('signed-out'));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { fields: data.fields, status: r.status });
  return data;
}
export const uploadFile = (entity, file) => api(`/files/${entity}`, { method: 'POST', raw: true, body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) } });

/** Loads data and keeps it fresh when anyone else changes a record. */
export function useLoad(path, live = true) {
  const [s, set] = useState({ loading: true });
  const seq = useRef(0);
  const load = useCallback(async (quiet) => {
    if (!path) return;
    const n = ++seq.current;
    if (!quiet) set((x) => ({ ...x, loading: true, error: null }));
    try { const data = await api(path); if (n === seq.current) set({ data, loading: false }); }
    catch (error) { if (n === seq.current) set((x) => ({ data: quiet ? x.data : undefined, error, loading: false })); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!live) return;
    let t; const h = () => { clearTimeout(t); t = setTimeout(() => load(true), 400); };
    window.addEventListener('erp-change', h);
    return () => { clearTimeout(t); window.removeEventListener('erp-change', h); };
  }, [load, live]);
  return { ...s, reload: load };
}

const f2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), f0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }), f3 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
export const money = (n) => (n < 0 ? '−' : '') + '₹' + f2.format(Math.abs(n));
export function compact(n) {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  const d = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.0+$/, '');
  return a >= 1e7 ? `${s}₹${d(a / 1e7)} Cr` : a >= 1e5 ? `${s}₹${d(a / 1e5)} L` : `${s}₹${f0.format(a)}`;
}
export const axisMoney = (n) => (n === 0 ? '0' : compact(n).replace('₹', ''));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fdate = (d) => { if (!d) return ''; const [y, m, x] = String(d).slice(0, 10).split('-'); return `${x} ${MON[m - 1]} ${y}`; };
export const ftime = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const num = (n) => f3.format(n).replace('-', '−');
export const show = (v, fmt) => (v === null || v === undefined || v === '' ? '' : { inr: money, money, date: fdate, pct: (x) => `${num(x)}%`, percent: (x) => `${num(x)}%`, num, int: num }[fmt]?.(v) ?? String(v));

const TONES = {
  good: ['Completed', 'Approved', 'Posted', 'Paid', 'Delivered', 'Pass', 'Accepted', 'Won', 'Received', 'Present', 'Active', 'Selected', 'Eligible', 'On time', 'Matched', 'Done', 'Refunded'],
  bad: ['Overdue', 'Rejected', 'Cancelled', 'Fail', 'Lost', 'Absent', 'Not Eligible', 'Late', 'Blocked', 'Rework', 'Re-inspection Required', 'Urgent', 'Difference', 'high'],
  warn: ['Pending', 'On Hold', 'Awaiting Advance', 'Awaiting Materials', 'Awaiting Inspection', 'Partially Paid', 'Partially Received', 'Partially Accepted', 'Unpaid', 'Conditional', 'High', 'Awaited', 'Half Day', 'Refund Due', 'Under Review', 'Not filed', 'Partly filed', 'medium', 'Expired'],
  info: ['In Progress', 'In Production', 'Confirmed', 'Submitted', 'Dispatched', 'In Transit', 'Ready for Dispatch', 'Quoted', 'Negotiation', 'Scheduled', 'Open', 'RFQ Received', 'Packed', 'Ordered', 'New', 'PO Received'],
};
export const tone = (v) => Object.keys(TONES).find((k) => TONES[k].includes(v)) || 'plain';
export const STATUS_FIELDS = ['status', 'stage', 'approval_status', 'payment_status', 'result', 'inspection_status', 'approval', 'emd_status', 'bid_status', 'eligibility', 'priority', 'advance_status'];
