import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Download, Search, SlidersHorizontal, ArrowUp, ArrowDown, Pencil, Printer, Trash2, X, Check, AlertTriangle } from 'lucide-react';
import { api, useApp, useLoad, show, money, ftime, fdate, num } from './lib.jsx';
import { Badge, Btn, Confirm, DataTable, Empty, ErrorBox, Field, Input, Loading, Menu, Modal, Period, RefSelect, Value, isNum } from './ui.jsx';

const useEntity = (name) => useApp().meta.entities[name];
const NoAccess = () => <Empty title="You do not have access to this page">Ask the director if you need it.</Empty>;

// ---- list ----------------------------------------------------------------------------
export function ListPage() {
  const { entity } = useParams(), e = useEntity(entity);
  return e?.can.r ? <List key={entity} e={e} /> : <NoAccess />;
}
function List({ e }) {
  const { meta } = useApp(), [q, setQ] = useSearchParams(), nav = useNavigate(), [filters, setFilters] = useState(false), [text, setText] = useState(q.get('q') || '');
  const { data, error, loading, reload } = useLoad(`/records/${e.name}?${q}`);
  const put = (o) => { const n = new URLSearchParams(q); n.delete('page'); for (const [k, v] of Object.entries(o)) v ? n.set(k, v) : n.delete(k); setQ(n, { replace: true }); };
  useEffect(() => { if (text === (q.get('q') || '')) return; const t = setTimeout(() => put({ q: text }), 300); return () => clearTimeout(t); }, [text]);
  const cols = e.fields.filter((f) => f.list), fs = e.fields.filter((f) => !f.expr && (f.type === 'select' || f.type === 'ref') && f.options !== 'accounts' && !(f.ro && f.type === 'ref' && !f.list));
  const on = fs.filter((f) => q.get(`f_${f.name}`)), page = data?.page || 1, pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  const sort = (f) => put({ sort: f.name, dir: q.get('sort') === f.name && q.get('dir') !== 'asc' ? 'asc' : 'desc' });
  const exp = (format) => { const n = new URLSearchParams(q); n.set('format', format); return `/api/export/${e.name}?${n}`; };
  const totals = data && Object.keys(data.totals).length > 0 && data.rows.length > 0;
  return <div className="page">
    <div className="page-head"><h1>{e.label}</h1><div className="actions">{e.view === 'attendance' && e.can.c && <Btn icon={Check} onClick={() => nav('/attendance')}>Mark the day</Btn>}<Menu label="Export" icon={Download} items={[{ label: 'Excel', href: exp('xlsx') }, { label: 'PDF', href: exp('pdf') }]} />{e.can.c && <Btn kind="primary" icon={Plus} onClick={() => nav(`/m/${e.name}/new`)}>New {e.one.toLowerCase()}</Btn>}</div></div>
    {e.help && <p className="note">{e.help}</p>}
    {e.presets.length > 0 && <div className="tabs" role="group" aria-label="Quick filters"><button aria-pressed={!q.get('preset')} onClick={() => put({ preset: '' })}>All</button>{e.presets.map((p) => <button key={p.key} aria-pressed={q.get('preset') === p.key} onClick={() => put({ preset: p.key })}>{p.label}</button>)}</div>}
    <div className="toolbar"><label className="searchbox"><Search size={16} aria-hidden /><input type="search" aria-label={`Search ${e.label}`} placeholder={`Search ${e.label.toLowerCase()}`} value={text} onChange={(x) => setText(x.target.value)} /></label>
      {e.date && <Period clearable from={q.get('from') || ''} to={q.get('to') || ''} onChange={(from, to) => put({ from, to })} />}
      {fs.length > 0 && <Btn icon={SlidersHorizontal} aria-expanded={filters} onClick={() => setFilters(!filters)}>Filters{on.length > 0 && ` (${on.length})`}</Btn>}{(on.length > 0 || q.get('preset') || q.get('q') || q.get('from')) && <Btn kind="link" onClick={() => { setText(''); setQ({}); }}>Clear all</Btn>}</div>
    {filters && <div className="panel filters">{fs.map((f) => <div className="field" key={f.name}><label>{f.label}</label>{f.type === 'ref' ? <RefSelect entity={f.ref} value={Number(q.get(`f_${f.name}`)) || null} onPick={(v) => put({ [`f_${f.name}`]: v ? String(v) : '' })} placeholder="Any" /> : <select aria-label={f.label} value={q.get(`f_${f.name}`) || ''} onChange={(x) => put({ [`f_${f.name}`]: x.target.value })}><option value="">Any</option>{f.options.map((o) => (typeof o === 'object' ? o : { value: o, label: o })).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}</div>)}</div>}
    <ErrorBox error={error} retry={reload} />
    {!data ? !error && <Loading /> : !data.rows.length ? <div className="panel"><Empty title={[...q.keys()].length ? 'No records match these filters' : `No ${e.label.toLowerCase()} yet`}>{![...q.keys()].length && e.can.c ? `Use New ${e.one.toLowerCase()} to add the first one.` : ''}</Empty></div> :
      <section className={`panel flush ${loading ? 'dim' : ''}`}><div className="table-wrap"><table><thead><tr>{cols.map((f) => { const s = q.get('sort') === f.name; return <th key={f.name} className={isNum(f.type) ? 'r' : ''} aria-sort={s ? (q.get('dir') === 'asc' ? 'ascending' : 'descending') : undefined}><button onClick={() => sort(f)}>{f.label}{s && (q.get('dir') === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button></th>; })}</tr></thead>
        <tbody>{data.rows.map((r) => <tr key={r.id} className="click" onClick={() => nav(`/m/${e.name}/${r.id}`)}>{cols.map((f, i) => <td key={f.name} className={`${isNum(f.type) ? 'r' : ''} ${['date', 'auto'].includes(f.type) ? 'nw' : ''}`}>{i === 0 ? <Link to={`/m/${e.name}/${r.id}`} onClick={(x) => x.stopPropagation()}>{f.type === 'ref' ? r[`${f.name}_label`] : show(r[f.name], f.type) || (f.type === 'auto' ? 'Draft' : 'Open')}</Link> : <Value f={f} row={r} />}</td>)}</tr>)}</tbody>
        {totals && <tfoot><tr>{cols.map((f, i) => <td key={f.name} className={isNum(f.type) ? 'r' : ''}>{f.name in data.totals ? show(data.totals[f.name], f.type) : i === 0 ? `Total of ${num(data.total)}` : ''}</td>)}</tr></tfoot>}</table></div>
        <div className="pager"><span>{(page - 1) * data.size + 1} to {Math.min(page * data.size, data.total)} of {num(data.total)}</span>{pages > 1 && <span><Btn kind="small" disabled={page <= 1} onClick={() => { const n = new URLSearchParams(q); n.set('page', page - 1); setQ(n); }}>Previous</Btn> Page {page} of {pages} <Btn kind="small" disabled={page >= pages} onClick={() => { const n = new URLSearchParams(q); n.set('page', page + 1); setQ(n); }}>Next</Btn></span>}</div></section>}
  </div>;
}

// ---- form ----------------------------------------------------------------------------
const editable = (e, f, row) => !f.ro && (!e.scopeWrite || e.scopeWrite.includes(f.name)) && (!(e.posting && row.id && row.status !== 'Draft') || f.late);
export function FormPage() {
  const { entity, id } = useParams(), e = useEntity(entity), [q] = useSearchParams();
  const src = !e ? null : id ? `/records/${entity}/${id}` : q.get('from') ? `/prefill/${entity}?${q}` : null;
  const { data, error, loading } = useLoad(src, false);
  if (!e || !(id ? e.can.u : e.can.c)) return <NoAccess />;
  if (error) return <ErrorBox error={error} />;
  if (src && (loading || !data)) return <Loading />;
  return <Form key={`${entity}/${id || q}`} e={e} start={id ? data.row : data || {}} id={id} />;
}
function Form({ e, start, id }) {
  const { meta, toast, user } = useApp(), nav = useNavigate();
  const [row, setRow] = useState(() => {
    const r = { ...start };
    if (!id) for (const f of e.fields) if (r[f.name] === undefined) { if (f.def !== undefined && !f.ro) r[f.name] = f.def; else if (f.today) r[f.name] = meta.today; }
    if (e.lines && !r.lines) r.lines = e.lines.optional ? [] : [blank(e)];
    if (e.lines && r.lines) r.lines = r.lines.map((l) => ({ ...(id ? {} : blank(e)), ...l, _k: Math.random() }));
    return r;
  });
  const [errors, setErrors] = useState({}), [error, setError] = useState(null), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) return; const h = (x) => x.preventDefault(); window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [dirty]);
  const set = (o) => { setDirty(true); setRow((r) => ({ ...r, ...o })); };
  const setLine = (i, o, opt) => { setDirty(true); setRow((r) => ({ ...r, lines: r.lines.map((l, k) => { if (k !== i) return l; const n = { ...l, ...o }; if (opt && 'item_id' in o) for (const x of ['description', 'hsn', 'gst_rate', 'uom', 'rate']) if (opt[x] !== undefined && opt[x] !== null && e.lines.fields.some((f) => f.name === x)) n[x] = opt[x]; if (opt?.outstanding !== undefined && !Number(l.amount)) n.amount = opt.outstanding; return n; }) })); };
  const fields = e.fields.filter((f) => editable(e, f, row) && !(e.scoped && f.selfDefault)), linesOpen = e.lines && fields.some((f) => !f.late) && !e.scopeWrite;
  const submit = async (x) => {
    x.preventDefault(); setBusy(true); setError(null); setErrors({});
    const body = Object.fromEntries(fields.map((f) => [f.name, row[f.name] ?? null]));
    if (id) body.version = row.version;
    if (linesOpen) body.lines = row.lines.filter((l) => e.lines.fields.some((f) => !f.ro && f.def === undefined && l[f.name] !== undefined && l[f.name] !== null && l[f.name] !== '')).map((l) => Object.fromEntries(e.lines.fields.filter((f) => !f.ro).map((f) => [f.name, l[f.name] ?? null])));
    try { const r = await api(`/records/${e.name}${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body }); setDirty(false); toast(`${e.one} ${id ? 'saved' : 'created'}`); nav(`/m/${e.name}/${r.id}`, { replace: true }); }
    catch (err) { setError(err); setErrors(err.fields || {}); setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };
  return <form className="page" onSubmit={submit} noValidate>
    <div className="page-head"><h1>{id ? `Edit ${row.no || e.one.toLowerCase()}` : `New ${e.one.toLowerCase()}`}</h1><div className="actions"><Btn onClick={() => nav(-1)}>Discard</Btn><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : `Save ${e.one.toLowerCase()}`}</button></div></div>
    <ErrorBox error={error} />
    <section className="panel form">{fields.map((f) => <Field key={f.name} f={f} row={row} set={set} entity={e.name} error={errors[f.name]} refParams={row.customer_id && f.name === 'order_id' ? { customer_id: row.customer_id } : row.vendor_id && f.name === 'purchase_order_id' ? { vendor_id: row.vendor_id } : undefined} />)}</section>
    {linesOpen && <Lines e={e} row={row} setLine={setLine} errors={errors} add={() => set({ lines: [...row.lines, { ...blank(e), _k: Math.random() }] })} remove={(i) => set({ lines: row.lines.filter((_, k) => k !== i) })} />}
    {user.role !== 'director' && e.approval && !e.scopeWrite && <p className="note">This goes for approval when you save it.</p>}
  </form>;
}
const blank = (e) => Object.fromEntries(e.lines.fields.filter((f) => f.def !== undefined && !f.ro).map((f) => [f.name, f.def]));
const lineAmt = (l) => Math.round((Number(l.qty) || 0) * (Number(l.rate) || 0) * (1 - (Number(l.discount_pct) || 0) / 100) * 100) / 100;
function Lines({ e, row, setLine, errors, add, remove }) {
  const L = e.lines, fs = L.fields.filter((f) => !f.ro), amt = L.fields.some((f) => f.name === 'amount' && f.ro), sum = (k) => row.lines.reduce((a, l) => a + (Number(l[k]) || 0), 0);
  const sub = row.lines.reduce((a, l) => a + lineAmt(l), 0), gst = e.taxed ? row.lines.reduce((a, l) => a + (lineAmt(l) * (Number(l.gst_rate) || 0)) / 100, 0) : 0;
  return <section className="panel lines"><header><h3>{L.label}</h3></header>{errors.lines && <em className="field-error">{errors.lines}</em>}
    {row.lines.length > 0 && <div className="table-wrap open"><table><thead><tr>{fs.map((f) => <th key={f.name}>{f.label}{f.req && <b> *</b>}</th>)}{amt && <th className="r">Amount</th>}<th><span className="sr">Remove</span></th></tr></thead><tbody>{row.lines.map((l, i) => <tr key={l._k ?? i}>{fs.map((f) => { const er = errors[`lines.${i}.${f.name}`]; return <td key={f.name} className={`c-${f.type} ${f.wide ? 'c-wide' : ''}`}><Input f={f} row={l} set={(o, opt) => setLine(i, o, opt)} compactMode id={`l-${i}-${f.name}`} invalid={!!er} refParams={f.match && row[f.match] ? { [f.match]: row[f.match] } : f.name === 'production_order_id' && row.order_id ? {} : undefined} />{er && <em className="field-error">{er.replace(/^Row \d+: /, '')}</em>}</td>; })}{amt && <td className="r nw">{money(lineAmt(l))}</td>}<td><button type="button" className="icon-btn" aria-label={`Remove row ${i + 1}`} onClick={() => remove(i)}><X size={15} /></button></td></tr>)}</tbody></table></div>}
    <footer><Btn kind="small" icon={Plus} onClick={add}>Add row</Btn>
      {amt && <dl className="sums"><div><dt>Subtotal</dt><dd>{money(sub)}</dd></div>{e.taxed && <><div><dt>GST</dt><dd>{money(gst)}</dd></div><div><dt>Estimated total</dt><dd>{money(sub + gst)}</dd></div></>}</dl>}
      {e.name === 'journals' && <dl className="sums"><div><dt>Debit</dt><dd>{money(sum('debit'))}</dd></div><div><dt>Credit</dt><dd>{money(sum('credit'))}</dd></div><div className={Math.abs(sum('debit') - sum('credit')) > 0.004 ? 'late' : ''}><dt>Difference</dt><dd>{money(sum('debit') - sum('credit'))}</dd></div></dl>}
      {e.allocate && <dl className="sums"><div><dt>Allocated</dt><dd>{money(sum('amount'))}</dd></div><div><dt>Left as advance</dt><dd>{money((Number(row.amount) || 0) + (Number(row.tds_amount) || 0) - sum('amount'))}</dd></div></dl>}</footer></section>;
}

// ---- detail --------------------------------------------------------------------------
export function RecordPage() {
  const { entity, id } = useParams(), e = useEntity(entity);
  return e?.can.r ? <Record key={`${entity}/${id}`} e={e} id={id} /> : <NoAccess />;
}
function Record({ e, id }) {
  const { meta, toast } = useApp(), nav = useNavigate(), { data, error, reload } = useLoad(`/records/${e.name}/${id}`), [ask, setAsk] = useState(null), [alloc, setAlloc] = useState(false);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const { row, related, activity } = data, draft = row.status === 'Draft';
  const run = (action, done) => async (remarks) => { const r = await api(`/records/${e.name}/${id}/${action}`, { method: 'POST', body: { remarks } }); toast(done + (r.no && !row.no ? ` as ${r.no}` : '')); reload(true); };
  const canEdit = e.can.u && (!e.posting || draft || (row.status === 'Posted' && e.fields.some((f) => f.late && !f.ro)));
  const canPost = e.posting && draft && e.can.c && !(e.name === 'purchase_invoices' && !e.can.u);
  const title = row[e.title] ? (e.fields.find((f) => f.name === e.title)?.type === 'date' ? fdate(row[e.title]) : row[e.title]) : `Draft ${e.one.toLowerCase()}`;
  const states = ['status', 'stage', 'approval_status', 'payment_status', 'result', 'inspection_status'].filter((k) => row[k] && e.fields.some((f) => f.name === k)).filter((k, i, a) => a.findIndex((x) => row[x] === row[k]) === i);
  const facts = e.fields.filter((f) => row[f.name] !== null && row[f.name] !== undefined && row[f.name] !== '' && !(f.name === e.title && f.type !== 'date') && !states.includes(f.name));
  const items = [];
  if (canPost) items.push(['post', `Post ${e.one.toLowerCase()}`, 'posted', `Posting updates the ${e.name === 'material_receipts' ? 'stock ledger' : 'accounts'}. After that it can be cancelled but not edited.`]);
  return <div className="page">
    <div className="page-head"><div><p className="crumb"><Link to={`/m/${e.name}`}>{e.label}</Link></p><h1>{title} {states.map((k) => <Badge key={k}>{row[k]}</Badge>)}</h1></div>
      <div className="actions">
        {e.can.a && row.approval_status === 'Pending' && <><Btn kind="primary" icon={Check} onClick={() => setAsk({ title: `Approve ${title}?`, action: 'Approve', reason: 'optional', go: run('approve', 'Approved') })}>Approve</Btn><Btn onClick={() => setAsk({ title: `Reject ${title}?`, action: 'Reject', danger: true, reason: 'required', go: run('reject', 'Rejected') })}>Reject</Btn></>}
        {items.map(([a, l, done, text]) => <Btn key={a} kind="primary" onClick={() => setAsk({ title: `${l}?`, text, action: l, go: run(a, `${e.one} ${done}`) })}>{l}</Btn>)}
        {e.allocate && row.status === 'Posted' && e.can.c && <Btn onClick={() => setAlloc(true)}>Allocate</Btn>}
        {e.name === 'vendor_quotes' && row.status !== 'Selected' && e.can.u && <Btn kind="primary" onClick={() => setAsk({ title: `Select ${row.vendor_id_label}?`, text: 'Other quotations for this requisition will be marked as not selected.', action: 'Select vendor', go: run('select', 'Vendor selected') })}>Select vendor</Btn>}
        {e.name === 'requisitions' && meta.reports.some((r) => r.key === 'comparative-statement') && <Btn onClick={() => nav(`/r/comparative-statement?requisition_id=${id}`)}>Compare quotations</Btn>}
        {e.view === 'party' && meta.reports.some((r) => r.key === `${e.name.slice(0, -1)}-ledger`) && <Btn onClick={() => nav(`/r/${e.name.slice(0, -1)}-ledger?${e.name.slice(0, -1)}_id=${id}`)}>Ledger</Btn>}
        <Menu label="Create" icon={Plus} items={e.next.flatMap((t) => e.name === 'customer_orders' && t === 'production_orders' && row.lines.length > 1 ? row.lines.map((l, i) => ({ label: `Production order: ${l.description}`, onClick: () => nav(`/m/${t}/new?from=${e.name}&id=${id}&arg=${i}`) })) : [{ label: meta.entities[t].one, onClick: () => nav(`/m/${t}/new?from=${e.name}&id=${id}`) }])} />
        <Menu label="Print" icon={Printer} items={e.print.map((p) => ({ label: p.label, href: `/api/print/${e.name}/${id}/${p.key}`, blank: true }))} />
        {canEdit && <Btn icon={Pencil} onClick={() => nav(`/m/${e.name}/${id}/edit`)}>Edit</Btn>}
        <Menu label="More" items={[
          ...(e.can.a && row.approval_status === 'Approved' ? [{ label: 'Withdraw approval', danger: true, onClick: () => setAsk({ title: `Withdraw approval of ${title}?`, action: 'Withdraw approval', danger: true, reason: 'required', go: run('reject', 'Approval withdrawn') }) }] : []),
          ...(e.posting && row.status === 'Posted' && e.can.c && !(e.name === 'purchase_invoices' && !e.can.u) ? [{ label: `Cancel ${e.one.toLowerCase()}`, danger: true, onClick: () => setAsk({ title: `Cancel ${title}?`, text: 'Its effect on the accounts and stock is reversed. The record and its number are kept.', action: `Cancel ${e.one.toLowerCase()}`, danger: true, reason: 'required', go: run('cancel', `${e.one} cancelled`) }) }] : []),
          ...(e.can.d && (!e.posting || draft) ? [{ label: 'Delete', danger: true, onClick: () => setAsk({ title: `Delete ${title}?`, text: 'This cannot be undone. The activity log keeps a copy of its details.', action: 'Delete', danger: true, go: async () => { await api(`/records/${e.name}/${id}`, { method: 'DELETE' }); toast(`${e.one} deleted`); nav(`/m/${e.name}`, { replace: true }); } }) }] : [])]} />
      </div></div>
    {row.approval_remarks && <p className="note">Approval remarks: {row.approval_remarks}</p>}
    {row.missing_docs?.length > 0 && <p className="note warn"><AlertTriangle size={16} aria-hidden /> Documents missing: {row.missing_docs.join(', ')}</p>}
    {row.shortages?.length > 0 && <p className="note warn"><AlertTriangle size={16} aria-hidden /> Material short: {row.shortages.map((s) => `${s.code} (${num(s.shortage)} ${s.uom})`).join(', ')}</p>}
    {row.stages && <Stages order={row} reload={reload} />}
    <section className="panel"><dl className="facts">{facts.map((f) => <div key={f.name} className={f.type === 'textarea' || f.type === 'multi' ? 'span' : ''}><dt>{f.label}</dt><dd><Value f={f} row={row} /></dd></div>)}</dl></section>
    {row.lines?.length > 0 && <section className="panel flush"><header><h3>{e.lines.label}</h3></header><div className="table-wrap"><table><thead><tr>{e.lines.fields.filter((f) => row.lines.some((l) => l[f.name] !== null && l[f.name] !== undefined)).map((f) => <th key={f.name} className={isNum(f.type) || f.name === 'gst_rate' ? 'r' : ''}>{f.label}</th>)}</tr></thead><tbody>{row.lines.map((l) => <tr key={l.id}>{e.lines.fields.filter((f) => row.lines.some((x) => x[f.name] !== null && x[f.name] !== undefined)).map((f) => <td key={f.name} className={isNum(f.type) || f.name === 'gst_rate' ? 'r' : ''}><Value f={f} row={l} /></td>)}</tr>)}</tbody></table></div></section>}
    {related.map((r) => <Related key={r.entity} r={r} id={id} />)}
    <section className="panel"><header><h3>Activity</h3></header><ol className="activity">{activity.map((a, i) => <li key={i}><div><b>{a.user_name}</b> {a.action} <time>{ftime(a.at)}</time></div><Changes c={a.changes} action={a.action} /></li>)}</ol></section>
    {ask && <Confirm {...ask} onClose={() => setAsk(null)} onConfirm={ask.go} />}
    {alloc && <Allocate e={e} row={row} onClose={() => setAlloc(false)} done={() => { setAlloc(false); toast('Allocation saved'); reload(true); }} />}
  </div>;
}
export function Changes({ c, action }) {
  const x = Object.entries(c || {}); if (!x.length || action === 'created') return null;
  const s = (v) => (v === null || v === '' ? 'blank' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return <ul>{x.slice(0, 8).map(([k, v]) => <li key={k}>{k}: {Array.isArray(v) ? <>{s(v[0])} → {s(v[1])}</> : s(v)}</li>)}{x.length > 8 && <li>and {x.length - 8} more</li>}</ul>;
}
function Related({ r, id }) {
  const e = useEntity(r.entity); if (!e || !r.total) return null;
  const cols = e.fields.filter((f) => f.list && f.name !== r.field).slice(0, 7);
  return <section className="panel flush"><header><h3>{e.label} <span className="muted">{r.total}</span></h3>{r.total > r.rows.length && <Link to={`/m/${r.entity}?f_${r.field}=${id}`}>View all</Link>}</header><RelTable e={e} cols={cols} rows={r.rows} /></section>;
}
function RelTable({ e, cols, rows }) {
  const nav = useNavigate();
  return <div className="table-wrap"><table><thead><tr>{cols.map((f) => <th key={f.name} className={isNum(f.type) ? 'r' : ''}>{f.label}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r.id} className="click" onClick={() => nav(`/m/${e.name}/${r.id}`)}>{cols.map((f, i) => <td key={f.name} className={`${isNum(f.type) ? 'r' : ''} ${f.type === 'date' ? 'nw' : ''}`}>{i === 0 ? <Link to={`/m/${e.name}/${r.id}`} onClick={(x) => x.stopPropagation()}>{f.type === 'ref' ? r[`${f.name}_label`] : show(r[f.name], f.type) || 'Draft'}</Link> : <Value f={f} row={r} />}</td>)}</tr>)}</tbody></table></div>;
}

/** The eleven manufacturing stages drawn as one flow line, so the point where work has stopped is obvious. */
function Stages({ order, reload }) {
  const e = useEntity('production_stages'), { user, toast } = useApp(), [edit, setEdit] = useState(null);
  const done = (s) => ['Completed', 'Not Applicable'].includes(s.status), cur = order.stages.find((s) => !done(s));
  const can = (s) => e?.can.u && !['Cancelled'].includes(order.status) && (user.role !== 'employee' || s.mine);
  return <section className="panel"><header><h3>Manufacturing stages</h3><span className="muted">{cur ? `Pending at ${cur.stage}` : 'All stages complete'}</span></header>
    <ol className="flow">{order.stages.map((s) => <li key={s.id} className={`${done(s) ? 'done' : ''} ${s.id === cur?.id ? 'now' : ''} ${['On Hold', 'Rework'].includes(s.status) ? 'held' : ''}`}>
      <button type="button" disabled={!can(s)} onClick={() => setEdit(s)} aria-label={`${s.stage}: ${s.status}${can(s) ? '. Update' : ''}`}><span className="node">{done(s) ? <Check size={14} /> : s.seq}</span><span className="st"><b>{s.stage}</b><em>{s.status}</em>{s.assigned_to_label && <span>{s.assigned_to_label}</span>}{(s.completion_date || s.start_date) && <span>{s.completion_date ? fdate(s.completion_date) : `since ${fdate(s.start_date)}`}</span>}{s.remarks && <span className="rem" title={s.remarks}>{s.remarks}</span>}</span></button></li>)}</ol>
    {edit && <StageEdit s={edit} e={e} onClose={() => setEdit(null)} done={() => { setEdit(null); toast(`${edit.stage} updated`); reload(true); }} />}</section>;
}
function StageEdit({ s, e, onClose, done }) {
  const [row, setRow] = useState(s), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const fs = e.fields.filter((f) => editable(e, f, {}));
  const save = async () => { setBusy(true); try { await api(`/records/production_stages/${s.id}`, { method: 'PUT', body: { version: s.version, ...Object.fromEntries(fs.map((f) => [f.name, row[f.name] ?? null])) } }); done(); } catch (x) { setError(x); setBusy(false); } };
  return <Modal title={`${s.seq}. ${s.stage}`} onClose={onClose} footer={<><Btn onClick={onClose}>Go back</Btn><Btn kind="primary" busy={busy} onClick={save}>Save stage</Btn></>}><ErrorBox error={error} /><div className="form">{fs.map((f) => <Field key={f.name} f={f} row={row} set={(o) => setRow((r) => ({ ...r, ...o }))} />)}</div></Modal>;
}
function Allocate({ e, row, onClose, done }) {
  const a = e.allocate, [lines, setLines] = useState(() => (row.lines.length ? row.lines : [{}]).map((l) => ({ ...l, _k: Math.random() }))), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const have = row.amount + (row.tds_amount || 0), used = lines.reduce((x, l) => x + (Number(l.amount) || 0), 0), f = useMemo(() => e.lines.fields.find((x) => x.name === a.field), []);
  const save = async () => { setBusy(true); try { await api(`/records/${e.name}/${row.id}/allocate`, { method: 'POST', body: { lines: lines.filter((l) => l[a.field] || l.amount).map((l) => ({ [a.field]: l[a.field], amount: Number(l.amount) })) } }); done(); } catch (x) { setError(x); setBusy(false); } };
  const put = (i, o) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...o } : l)));
  return <Modal wide title={`Allocate ${row.no}`} onClose={onClose} footer={<><Btn onClick={onClose}>Go back</Btn><Btn kind="primary" busy={busy} onClick={save}>Save allocation</Btn></>}><ErrorBox error={error} />
    {lines.map((l, i) => <div className="alloc" key={l._k}><RefSelect entity={f.ref} value={l[a.field]} label={l[`${a.field}_label`]} params={{ preset: 'unpaid', [a.party]: row[a.party] }} onPick={(v, o) => put(i, { [a.field]: v, [`${a.field}_label`]: o?.label, ...(o && !l.amount ? { amount: Math.max(0, Math.min(o.outstanding ?? 0, Math.round((have - used) * 100) / 100)) } : {}) })} /><input type="number" className="r" step="0.01" aria-label="Amount" value={l.amount ?? ''} onChange={(x) => put(i, { amount: x.target.value })} /><button className="icon-btn" aria-label="Remove row" onClick={() => setLines((x) => x.filter((_, k) => k !== i))}><Trash2 size={15} /></button></div>)}
    <Btn kind="small" icon={Plus} onClick={() => setLines((x) => [...x, { _k: Math.random() }])}>Add row</Btn><p className={have - used < -0.004 ? 'late' : 'muted'}>{money(used)} of {money(have)} allocated</p></Modal>;
}

// ---- reports -------------------------------------------------------------------------
export function ReportPage() {
  const { key } = useParams(), { meta } = useApp(), def = meta.reports.find((r) => r.key === key), [q, setQ] = useSearchParams(), { data: d, error, loading, reload } = useLoad(def ? `/reports/${key}?${q}` : null);
  if (!def) return <NoAccess />;
  const put = (o) => { const n = new URLSearchParams(q); for (const [k, v] of Object.entries(o)) v ? n.set(k, v) : n.delete(k); setQ(n, { replace: true }); };
  const exp = (format) => { const n = new URLSearchParams(q); n.set('format', format); return `/api/reports/${key}?${n}`; }, refs = { customer_id: 'customers', vendor_id: 'vendors', bank_account_id: 'bank_accounts', requisition_id: 'requisitions' };
  return <div className="page">
    <div className="page-head"><div><h1>{def.title}</h1>{d?.subtitle && <p className="sub">{d.subtitle}</p>}</div>{!d?.needs && <Menu label="Export" icon={Download} items={[{ label: 'Excel', href: exp('xlsx') }, { label: 'PDF', href: exp('pdf') }]} />}</div>
    {def.params.length > 0 && <div className="toolbar">{def.params.map((p) => p === 'period' ? <Period key={p} from={q.get('from') || meta.fyStart} to={q.get('to') || meta.today} onChange={(from, to) => put({ from, to })} /> : p === 'asof' ? <label key={p} className="inline">As of <input type="date" value={q.get('to') || meta.today} onChange={(x) => put({ to: x.target.value })} /></label> : p === 'month' ? <label key={p} className="inline">Month <input type="month" max={meta.today.slice(0, 7)} value={(q.get('from') || meta.today).slice(0, 7)} onChange={(x) => put({ from: x.target.value && x.target.value + '-01' })} /></label> : p === 'account' ? <label key={p} className="inline">Account <select value={q.get('account') || '4000'} onChange={(x) => put({ account: x.target.value })}>{meta.accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></label> : <div className="pick" key={p}><RefSelect entity={refs[p]} value={Number(q.get(p)) || null} onPick={(v) => put({ [p]: v ? String(v) : '' })} placeholder={`Choose ${meta.entities[refs[p]]?.one.toLowerCase() || 'record'}`} /></div>)}</div>}
    <ErrorBox error={error} retry={reload} />
    {!d ? !error && <Loading /> : d.needs ? <Empty title="Choose a record above to see this report" /> : <div className={loading ? 'dim' : ''}>{!d.sections.length && <div className="panel"><Empty title="No data for this selection" /></div>}{d.sections.map((s, i) => <section key={s.title || i} className="panel flush">{s.title && <header><h3>{s.title}</h3></header>}<DataTable columns={s.columns} rows={s.rows} /></section>)}{d.note && <p className="note">{d.note}</p>}</div>}
  </div>;
}
