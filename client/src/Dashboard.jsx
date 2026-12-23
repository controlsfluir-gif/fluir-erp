import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, LabelList, ComposedChart } from 'recharts';
import { Table2, BarChart3, AlertTriangle } from 'lucide-react';
import { useApp, useLoad, compact, axisMoney, num, money, show } from './lib.jsx';
import { DataTable, Empty, ErrorBox, Loading, Period } from './ui.jsx';

const S = ['var(--s1)', 'var(--s2)', 'var(--s3)'];
const fmtAxis = (f) => (v) => (f === 'inr' ? axisMoney(v) : f === 'pct' ? `${v}%` : num(v));
const fmtTip = (f) => (v) => (v === null || v === undefined ? 'No data' : f === 'inr' ? money(v) : f === 'pct' ? `${num(v)}%` : num(v));
const fmtLab = (f) => (v) => (v === null || v === undefined || v === 0 ? '' : f === 'inr' ? compact(v) : f === 'pct' ? `${num(v)}%` : num(v));

function Tip({ active, payload, label, fmt, keys }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="tip"><strong>{label ?? row.label}</strong>{keys.map((k) => <div key={k.key}><i style={{ background: k.color }} className={k.dash ? 'dash' : ''} /><span>{k.label}</span><b>{fmtTip(fmt)(row[k.key])}</b></div>)}</div>;
}
const Tick = ({ x, y, payload, width }) => { const t = String(payload.value), max = Math.floor((width || 130) / 6.3); return <text x={x} y={y} dy={4} textAnchor="end" className="tick"><title>{t}</title>{t.length > max ? t.slice(0, max - 1) + '…' : t}</text>; };

export function Chart({ c }) {
  const [asTable, setT] = useState(false), nav = useNavigate();
  const data = c.data, keys = [...c.series.map((s, i) => ({ ...s, color: S[i] })), ...(c.target ? [{ ...c.target, color: 'var(--ink-2)', dash: true }] : [])];
  const empty = !data.length || data.every((d) => c.series.every((s) => !d[s.key]));
  const h = c.type === 'hbar' ? Math.max(150, data.length * 34 + (c.stacked ? 40 : 24)) : 250;
  const go = (d) => { const p = d?.payload || d; if (p?._to) nav(p._to); };
  const click = data.some((d) => d._to), axis = { tick: { className: 'tick' }, axisLine: { stroke: 'var(--axis)' }, tickLine: false };
  const tip = <Tooltip cursor={{ fill: 'var(--hover)', stroke: 'var(--axis)' }} content={<Tip fmt={c.fmt} keys={keys} />} isAnimationActive={false} />;
  const grid = (v) => <CartesianGrid stroke="var(--grid)" vertical={v} horizontal={!v} />;
  const bars = (horizontal) => c.series.map((s, i) => { const last = i === c.series.length - 1; return <Bar key={s.key} dataKey={s.key} name={s.label} fill={S[i]} stackId={c.stacked ? 'a' : undefined} maxBarSize={horizontal ? 18 : 24} radius={c.stacked && !last ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} stroke={c.stacked ? 'var(--surface)' : undefined} strokeWidth={c.stacked ? 1 : 0} isAnimationActive={false} onClick={go} className={click ? 'click' : ''}>
    {horizontal && !c.stacked && <LabelList dataKey={s.key} position="right" formatter={fmtLab(c.fmt)} className="bar-label" />}</Bar>; });
  let plot;
  if (c.type === 'hbar') plot = <BarChart data={data} layout="vertical" margin={{ left: 4, right: c.stacked ? 12 : 62, top: 4, bottom: 0 }}>{grid(true)}<XAxis type="number" hide domain={[0, c.fmt === 'pct' ? 100 : 'auto']} /><YAxis type="category" dataKey="label" width={150} tick={<Tick width={150} />} axisLine={{ stroke: 'var(--axis)' }} tickLine={false} interval={0} />{tip}{bars(true)}</BarChart>;
  else {
    const X = <XAxis dataKey="label" {...axis} minTickGap={14} />, Y = <YAxis {...axis} axisLine={false} width={58} tickFormatter={fmtAxis(c.fmt)} allowDecimals={c.fmt !== 'num'} />;
    if (c.type === 'line') plot = <LineChart data={data} margin={{ left: 0, right: 14, top: 10 }} onClick={(e) => go(data[e?.activeTooltipIndex])}>{grid(false)}{X}{Y}{tip}{c.series.map((s, i) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={S[i]} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />)}</LineChart>;
    else plot = <ComposedChart data={data} margin={{ left: 0, right: 8, top: 10 }} barGap={2}>{grid(false)}{X}{Y}{tip}{bars(false)}{c.target && <Line dataKey={c.target.key} stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="6 4" dot={false} activeDot={false} isAnimationActive={false} />}</ComposedChart>;
  }
  return <section className={`panel chart ${c.wide ? 'wide' : ''}`}><header><h3>{c.title}</h3><button className="icon-btn" onClick={() => setT(!asTable)} aria-pressed={asTable} aria-label={asTable ? `Show ${c.title} as a chart` : `Show ${c.title} as a table`} title={asTable ? 'Show chart' : 'Show table'}>{asTable ? <BarChart3 size={16} /> : <Table2 size={16} />}</button></header>
    {keys.length > 1 && !asTable && !empty && <div className="legend">{keys.map((k) => <span key={k.key}><i style={{ background: k.dash ? undefined : k.color }} className={k.dash ? 'dash' : ''} />{k.label}</span>)}</div>}
    {empty ? <p className="none">No data for this period.</p> : asTable ? <DataTable columns={[{ key: 'label', label: '' }, ...keys.map((k) => ({ key: k.key, label: k.label, fmt: c.fmt }))]} rows={data} /> : <div role="img" aria-label={`${c.title}. Use the table button for the figures.`} style={{ height: h }}><ResponsiveContainer width="100%" height="100%">{plot}</ResponsiveContainer></div>}
  </section>;
}

function Kpi({ k }) {
  const v = k.value === null || k.value === undefined ? 'No data' : k.fmt === 'inr' ? compact(k.value) : show(k.value, k.fmt);
  const inner = <><span className="k-label">{k.label}{k.tone && <AlertTriangle size={13} aria-label={k.tone === 'bad' ? 'Needs attention' : 'Watch'} />}</span><span className={`k-value ${v === 'No data' ? 'nil' : ''}`} title={k.fmt === 'inr' ? money(k.value) : undefined}>{v}</span>{k.sub && <span className="k-sub">{k.sub}</span>}</>;
  return k.to ? <Link to={k.to} className={`kpi ${k.tone || ''}`}>{inner}</Link> : <div className={`kpi ${k.tone || ''}`}>{inner}</div>;
}

export default function Dashboard() {
  const { key } = useParams(), { meta } = useApp(), [q, setQ] = useSearchParams();
  const from = q.get('from') || meta.today.slice(0, 8) + '01', to = q.get('to') || meta.today;
  const { data: d, error, loading, reload } = useLoad(`/dashboard/${key}?from=${from}&to=${to}`);
  if (error && !d) return <ErrorBox error={error} retry={reload} />;
  return <div className="page">
    <div className="page-head"><h1>{d?.key === key ? d.title : meta.dashboards.find((x) => x.key === key)?.title}</h1><Period from={from} to={to} onChange={(f, t) => setQ(f && t ? { from: f, to: t } : q)} /></div>
    {!d || d.key !== key ? <Loading /> : <div className={loading ? 'dim' : ''}>
      {d.note && <p className="note">{d.note}</p>}
      <div className="kpi-groups">{d.groups.map((g, i) => <section key={g.title || i} className="panel kpis" aria-label={g.title || 'Key figures'}>{g.title && <h3>{g.title}</h3>}<div className={`kpi-row ${g.title ? '' : 'five'}`}>{g.kpis.map((k) => <Kpi key={k.label} k={k} />)}</div></section>)}</div>
      <div className="charts">{d.charts.map((c) => <Chart key={c.title} c={c} />)}</div>
      {d.tables.map((t) => <section key={t.title} className="panel"><header><h3>{t.title}</h3>{t.to && <Link to={t.to}>View all</Link>}</header>{t.rows.length ? <DataTable columns={t.columns} rows={t.rows} /> : <Empty title="Nothing here right now" />}</section>)}
    </div>}
  </div>;
}
