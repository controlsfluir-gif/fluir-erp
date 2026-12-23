import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { X, ChevronDown, Search, Upload, FileText, AlertCircle } from 'lucide-react';
import { api, show, tone, uploadFile, useApp, STATUS_FIELDS, fdate } from './lib.jsx';

export const Badge = ({ children }) => (children ? <span className={`badge ${tone(children)}`}>{children}</span> : null);
export const Btn = ({ kind = '', icon: I, children, busy, ...p }) => <button type="button" className={`btn ${kind}`} disabled={busy || p.disabled} {...p}>{I && <I size={16} aria-hidden />}{children}</button>;
export const ErrorBox = ({ error, retry }) => (error ? <div className="error-box" role="alert"><AlertCircle size={18} aria-hidden /><span>{error.message || error}</span>{retry && <Btn kind="small" onClick={() => retry()}>Try again</Btn>}</div> : null);
export const Loading = () => <div className="loading" role="status"><span className="bar" /><span className="sr">Loading</span></div>;
export const Empty = ({ title, children }) => <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>;

export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null), id = useId();
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <header><h2 id={id}>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
    <div className="modal-body">{children}</div>{footer && <footer>{footer}</footer>}
  </dialog>;
}
export function Confirm({ title, text, action, danger, reason, onClose, onConfirm }) {
  const [r, setR] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const go = async () => { setBusy(true); setError(null); try { await onConfirm(r); onClose(); } catch (e) { setError(e); setBusy(false); } };
  return <Modal title={title} onClose={onClose} footer={<><Btn onClick={onClose}>Go back</Btn><Btn kind={danger ? 'danger' : 'primary'} busy={busy || (reason === 'required' && !r.trim())} onClick={go}>{action}</Btn></>}>
    {text && <p>{text}</p>}{reason && <label className="field"><span>Reason{reason === 'required' ? '' : ' (optional)'}</span><textarea rows={3} value={r} onChange={(e) => setR(e.target.value)} /></label>}<ErrorBox error={error} />
  </Modal>;
}

export function Menu({ label, icon: I, items, kind = '' }) {
  const [open, setOpen] = useState(false), ref = useRef(null);
  useEffect(() => { if (!open) return; const h = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', h); document.addEventListener('keydown', h); return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', h); }; }, [open]);
  if (!items.length) return null;
  return <div className="menu" ref={ref}><button type="button" className={`btn ${kind}`} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>{I && <I size={16} aria-hidden />}{label}<ChevronDown size={14} aria-hidden /></button>
    {open && <div className="menu-list">{items.map((x) => x.href ? <a key={x.label} href={x.href} target={x.blank ? '_blank' : undefined} rel="noreferrer" onClick={() => setOpen(false)}>{x.label}</a> : <button key={x.label} type="button" className={x.danger ? 'danger-text' : ''} onClick={() => { setOpen(false); x.onClick(); }}>{x.label}</button>)}</div>}</div>;
}

/** Search-as-you-type picker for linked records. */
export function RefSelect({ entity, value, label, onPick, params = {}, id, invalid, disabled, placeholder }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [opts, setOpts] = useState(null), [hi, setHi] = useState(0), [text, setText] = useState(label || ''), [err, setErr] = useState('');
  const box = useRef(null), key = JSON.stringify(params), list = useId();
  useEffect(() => { setText(label || ''); }, [label]);
  useEffect(() => { if (value && !label) api(`/options/${entity}?id=${value}`).then((r) => r[0] && setText(r[0].label)).catch(() => {}); if (!value) setText(''); }, [value, entity, label]);
  useEffect(() => {
    if (!open) return; let live = true; setErr('');
    const t = setTimeout(() => api(`/options/${entity}?${new URLSearchParams({ q, ...params })}`).then((r) => { if (live) { setOpts(r); setHi(0); } }).catch((e) => live && setErr(e.message)), q ? 180 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [open, q, entity, key]);
  const pick = (o) => { setText(o ? o.label : ''); setOpen(false); setQ(''); onPick(o ? o.value : null, o); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, (opts?.length || 1) - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); if (opts?.[hi]) pick(opts[hi]); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); setQ(''); }
  };
  return <div className="ref" ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) { setOpen(false); setQ(''); } }}>
    <input id={id} role="combobox" aria-expanded={open} aria-controls={list} aria-autocomplete="list" aria-invalid={invalid || undefined} disabled={disabled} autoComplete="off" placeholder={placeholder || 'Search and choose'} value={open ? q : text} title={text}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={onKey} />
    {value && !disabled && !open ? <button type="button" className="ref-x" aria-label="Clear" onClick={() => pick(null)}><X size={14} /></button> : <Search size={14} className="ref-i" aria-hidden />}
    {open && <ul id={list} role="listbox" className="ref-list">{err ? <li className="ref-none">{err}</li> : !opts ? <li className="ref-none">Searching…</li> : !opts.length ? <li className="ref-none">No match</li> : opts.map((o, i) => <li key={o.value} role="option" aria-selected={i === hi} className={i === hi ? 'hi' : ''} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>{o.label}</li>)}</ul>}
  </div>;
}

export function FileInput({ entity, value, label, onChange, id }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), inp = useRef(null);
  const up = async (f) => { if (!f) return; setBusy(true); setError(''); try { const r = await uploadFile(entity, f); onChange(r.id, r.name); } catch (e) { setError(e.message); } setBusy(false); if (inp.current) inp.current.value = ''; };
  return <div className="file" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); up(e.dataTransfer.files[0]); }}>
    <input ref={inp} id={id} type="file" className="sr" onChange={(e) => up(e.target.files[0])} />
    {value ? <a href={`/api/files/${value}?view=1`} target="_blank" rel="noreferrer"><FileText size={15} aria-hidden /> {label || 'View file'}</a> : <span className="muted">{busy ? 'Uploading…' : 'No file'}</span>}
    <Btn kind="small" icon={Upload} busy={busy} onClick={() => inp.current.click()}>{value ? 'Replace' : 'Upload'}</Btn>{value && <button type="button" className="icon-btn" aria-label="Remove file" onClick={() => onChange(null, null)}><X size={14} /></button>}
    {error && <em className="field-error">{error}</em>}
  </div>;
}

export function Input({ f, row, set, entity, id, invalid, refParams, compactMode }) {
  const { meta } = useApp(), v = row[f.name] ?? '';
  const common = { id, 'aria-invalid': invalid || undefined, value: v, onChange: (e) => set({ [f.name]: e.target.value }) };
  switch (f.type) {
    case 'textarea': return <textarea rows={3} {...common} />;
    case 'select': {
      let o = (f.options === 'accounts' ? meta.accounts : f.manual && !row.id ? f.manual : f.options).map((x) => (typeof x === 'object' ? x : { value: x, label: x }));
      return <select {...common}>{(!f.req || v === '') && <option value="">{compactMode ? '' : 'Choose'}</option>}{o.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select>;
    }
    case 'bool': return <span className="check"><input type="checkbox" id={id} checked={!!row[f.name]} onChange={(e) => set({ [f.name]: e.target.checked })} /><span>Yes</span></span>;
    case 'ref': return <RefSelect id={id} entity={f.ref} value={row[f.name]} label={row[`${f.name}_label`]} params={{ ...(f.filter || {}), ...refParams }} invalid={invalid} onPick={(val, o) => set({ [f.name]: val, [`${f.name}_label`]: o?.label || '' }, o)} />;
    case 'file': return <FileInput id={id} entity={entity} value={row[f.name]} label={row[`${f.name}_label`]} onChange={(val, name) => set({ [f.name]: val, [`${f.name}_label`]: name })} />;
    case 'multi': { const a = String(v).split('|').filter(Boolean); return <span className="multi">{f.options.map((o) => <label key={o}><input type="checkbox" checked={a.includes(o)} onChange={(e) => set({ [f.name]: (e.target.checked ? [...a, o] : a.filter((x) => x !== o)).join('|') })} />{o}</label>)}</span>; }
    case 'date': return <input type="date" {...common} />;
    case 'money': case 'num': case 'int': return <input type="number" inputMode="decimal" step={f.type === 'int' ? 1 : f.type === 'money' ? 0.01 : 0.001} min={f.min > 0 ? undefined : f.min} max={f.max} className="r" {...common} onWheel={(e) => e.currentTarget.blur()} />;
    default: return <input type={f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'} style={f.type === 'gstin' ? { textTransform: 'uppercase' } : undefined} {...common} />;
  }
}
export function Field({ f, error, ...p }) {
  const id = useId();
  return <div className={`field ${f.type === 'textarea' || f.type === 'multi' || f.wide ? 'span' : ''}`}><label htmlFor={id}>{f.label}{f.req && <b aria-hidden> *</b>}</label><Input f={f} id={id} invalid={!!error} {...p} />{error ? <em className="field-error">{error}</em> : f.help && <small>{f.help}</small>}</div>;
}

/** One value in a table or detail view. */
export function Value({ f, row }) {
  const { meta } = useApp(), v = row[f.name];
  if (v === null || v === undefined || v === '') return null;
  if (f.type === 'file') return <a href={`/api/files/${v}?view=1`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{row[`${f.name}_label`] || 'View'}</a>;
  if (f.type === 'ref') { const t = row[`${f.name}_label`]; return meta.entities[f.ref]?.can.r ? <Link to={`/m/${f.ref}/${v}`} onClick={(e) => e.stopPropagation()}>{t}</Link> : t; }
  if (f.type === 'bool') return v ? 'Yes' : 'No';
  if (f.type === 'multi') return v.replaceAll('|', ', ');
  if (f.type === 'percent') return <span className="prog" title={`${v}%`}><span><i style={{ width: `${v}%` }} /></span>{v}%</span>;
  if (STATUS_FIELDS.includes(f.name)) return <Badge>{v}</Badge>;
  if (f.type === 'select') { const o = (f.options === 'accounts' ? meta.accounts : f.options).find((x) => typeof x === 'object' && String(x.value) === String(v)); return o ? o.label : String(v); }
  return show(v, f.type);
}
export const isNum = (t) => ['money', 'num', 'int', 'inr', 'pct', 'late'].includes(t);

/** Table for dashboards and reports, whose columns arrive with the data. */
export function DataTable({ columns, rows, empty = 'Nothing to show.' }) {
  const nav = useNavigate();
  if (!rows.length) return <p className="none">{empty}</p>;
  return <div className="table-wrap"><table><thead><tr>{columns.map((c) => <th key={c.key} className={isNum(c.fmt) ? 'r' : ''}>{c.label}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} className={`${r._to ? 'click' : ''} ${r._style ? 'row-' + r._style : ''}`} onClick={r._to ? () => nav(r._to) : undefined}>{columns.map((c, k) => <td key={c.key} className={`${isNum(c.fmt) ? 'r' : ''} ${c.fmt === 'date' ? 'nw' : ''}`}>
      {c.fmt === 'late' ? r[c.key] > 0 ? <span className="late">{r[c.key]}</span> : '' : c.fmt === 'status' ? <Badge>{r[c.key]}</Badge> : k === 0 && r._to ? <Link to={r._to} onClick={(e) => e.stopPropagation()}>{show(r[c.key], c.fmt) || 'Open'}</Link> : show(r[c.key], c.fmt)}</td>)}</tr>)}</tbody></table></div>;
}

export function Period({ from, to, onChange, clearable }) {
  const { meta } = useApp(), t = meta.today, m = t.slice(0, 8) + '01';
  const shift = (d, n) => { const [y, mo] = d.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 10); };
  const prev = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
  const lastFy = `${Number(meta.fyStart.slice(0, 4)) - 1}-04-01`;
  const P = { month: ['This month', m, t], last: ['Last month', shift(m, -1), prev(m)], q: ['Last 3 months', shift(m, -2), t], fy: ['This financial year', meta.fyStart, t], lfy: ['Last financial year', lastFy, prev(meta.fyStart)], y: ['Last 12 months', shift(m, -11), t] };
  const cur = Object.keys(P).find((k) => P[k][1] === from && P[k][2] === to), [custom, setCustom] = useState(false);
  const sel = custom ? 'custom' : cur || (from || to ? 'custom' : 'all');
  return <span className="period"><select aria-label="Period" value={sel} onChange={(e) => { const k = e.target.value; setCustom(k === 'custom'); if (k === 'all') onChange('', ''); else if (P[k]) onChange(P[k][1], P[k][2]); }}>{clearable && <option value="all">All dates</option>}{Object.entries(P).map(([k, x]) => <option key={k} value={k}>{x[0]}</option>)}<option value="custom">Custom dates</option></select>
    {sel === 'custom' && <><input type="date" aria-label="From" value={from || ''} max={to || undefined} onChange={(e) => onChange(e.target.value, to)} /><span>to</span><input type="date" aria-label="To" value={to || ''} min={from || undefined} onChange={(e) => onChange(from, e.target.value)} /></>}
    {sel !== 'custom' && from && <span className="muted range">{fdate(from)} to {fdate(to)}</span>}</span>;
}
