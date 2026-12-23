// Opens every dashboard, list, record, form source, report, export and printout as every role against a running demo server.
//   npm run demo      then, in another terminal:  node tests/sweep.mjs
const base = (process.argv[2] || 'http://127.0.0.1:4100') + '/api', H = { 'X-Requested-With': 'fluir-erp' };
const bad = [], slow = []; let n = 0;
const { demoLogins } = await (await fetch(base + '/session')).json();
if (!demoLogins) throw new Error('Start the server with npm run demo first.');
for (const l of demoLogins) {
  const r = await fetch(base + '/login', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(l) }), cookie = r.headers.get('set-cookie').split(';')[0];
  const get = async (url, bin) => { n++; const t = performance.now(), x = await fetch(base + url, { headers: { ...H, cookie } }), b = bin ? Buffer.from(await x.arrayBuffer()) : await x.json(), ms = performance.now() - t; if (!x.ok) bad.push(`${l.role} ${url}: ${x.status} ${bin ? b.toString().slice(0, 120) : b.error}`); else if (bin && !['%PDF', 'PK\x03\x04'].includes(b.subarray(0, 4).toString('latin1'))) bad.push(`${l.role} ${url}: not a valid file`); if (ms > 700) slow.push(`${url} ${Math.round(ms)}ms`); return b; };
  const m = await get('/meta');
  for (const u of ['/mywork', '/alerts', '/approvals', '/search?q=val']) await get(u);
  for (const d of m.dashboards) {
    const x = await get(`/dashboard/${d.key}?from=${m.fyStart}&to=${m.today}`);
    for (const k of (x.groups || []).flatMap((g) => g.kpis)) if (k.to?.startsWith('/m/') && k.fmt === 'num') { const [p, q] = k.to.slice(3).split('?'); const c = await get(`/records/${p}?${q}`); if (c.total !== k.value && !/Output|Rejected|Rework|Present/.test(k.label)) bad.push(`${l.role} ${d.key} "${k.label}" shows ${k.value} but its list has ${c.total}`); }
  }
  for (const e of Object.values(m.entities)) {
    if (!e.can.r) continue;
    const list = await get(`/records/${e.name}?size=2`); for (const p of e.presets) await get(`/records/${e.name}?preset=${p.key}`);
    for (const f of e.fields.filter((f) => f.list)) if (l.role === 'director') await get(`/records/${e.name}?sort=${f.name}&dir=asc&size=1`);
    if (list.rows?.[0]) { const id = list.rows[0].id; await get(`/records/${e.name}/${id}`); for (const t of e.next) await get(`/prefill/${t}?from=${e.name}&id=${id}`); for (const p of e.print) await get(`/print/${e.name}/${id}/${p.key}`, true); }
    if (l.role === 'director') for (const f of ['xlsx', 'pdf']) await get(`/export/${e.name}?format=${f}${['attendance', 'stock_movements', 'production_materials', 'production_stages'].includes(e.name) ? '&q=a&from=' + m.today : ''}`, true);
  }
  const id = async (e) => (m.entities[e]?.can.r ? (await get(`/records/${e}?size=1`)).rows[0]?.id : null);
  for (const r of m.reports) { const ids = { customer_id: await id('customers'), vendor_id: await id('vendors'), requisition_id: await id('requisitions') }, q = new URLSearchParams(Object.entries(ids).filter(([, v]) => v)).toString(); await get(`/reports/${r.key}?${q}`); if (l.role === 'director') for (const f of ['xlsx', 'pdf']) await get(`/reports/${r.key}?${q}&format=${f}`, true); }
}
console.log(`${n} requests, ${bad.length} problems`); for (const b of bad.slice(0, 40)) console.log(' ', b); if (slow.length) console.log(`Slower than 700 ms: ${[...new Set(slow)].slice(0, 12).join('; ')}`);
process.exitCode = bad.length ? 1 : 0;
