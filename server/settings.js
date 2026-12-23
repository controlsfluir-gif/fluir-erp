import { db } from './db.js';

export const DEFAULTS = {
  company: { name: 'FLUIR CONTROLS PRIVATE LIMITED', gstin: '', state: '', address: '', phone: '', email: '', website: '', bank_details: '', logo_file: null, brand: '#43484d', accent: '#c2151c' },
  finance: { locked_until: '', invoice_terms: 'Payment due by the date shown. Goods once sold are covered by the agreed warranty terms.' },
  alerts: { deadline_days: 7, payment_days: 5, inspection_days: 3, calibration_days: 30, email_enabled: false },
};
let cache = null;
export async function getSettings() {
  if (!cache) {
    const rows = await db.query('select key,value from settings');
    const c = structuredClone(DEFAULTS);
    for (const r of rows) if (c[r.key]) Object.assign(c[r.key], typeof r.value === 'string' ? JSON.parse(r.value) : r.value);
    cache = c;
  }
  return cache;
}
export const getSetting = async (k) => (await getSettings())[k];
export async function saveSetting(k, value) {
  const c = await getSettings();
  await db.query('insert into settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=excluded.value', [k, JSON.stringify(value)]);
  c[k] = { ...DEFAULTS[k], ...value }; // replaced in place: a transaction in progress must never have to reload it
}
export const clearSettingsCache = () => { cache = null; };
