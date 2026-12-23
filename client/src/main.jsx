import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, ClipboardCheck, Factory, FolderKanban, IndianRupee, LayoutDashboard, LogOut, Menu as MenuIcon, Moon, PackageSearch, Search, Settings as Cog, ShieldCheck, ShoppingCart, Sun, Truck, UserRound, Users as People, Warehouse, History, ListTodo, UserCog, Handshake } from 'lucide-react';
import '@fontsource/ibm-plex-sans/latin-400.css'; import '@fontsource/ibm-plex-sans/latin-500.css'; import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-ext-400.css'; import '@fontsource/ibm-plex-sans/latin-ext-600.css'; import '@fontsource/ibm-plex-sans-condensed/latin-600.css';
import './styles.css';
import { api, Ctx, useApp, useLoad } from './lib.jsx';
import { Empty, Loading } from './ui.jsx';
import { FormPage, ListPage, RecordPage, ReportPage } from './Records.jsx';
import { Activity, AlertList, Alerts, Approvals, AttendanceDay, Brand, MyWork, PasswordForm, Profile, Settings, SignIn, Users } from './Pages.jsx';
const Dashboard = lazy(() => import('./Dashboard.jsx'));

const ICON = { production: Factory, operations: FolderKanban, accounts: IndianRupee, sales: Handshake, purchase: ShoppingCart, inventory: Warehouse, quality: ShieldCheck, dispatch: Truck, hr: People };
const home = (user, meta) => (user.role === 'employee' || !meta.dashboards.length ? '/my-work' : `/d/${meta.dashboards.some((d) => d.key === user.role) ? user.role : meta.dashboards[0].key}`);

function App() {
  const [session, setSession] = useState(null), [meta, setMeta] = useState(null), [fatal, setFatal] = useState(null), [toastMsg, setToast] = useState(null), t = useRef();
  const load = useCallback(async () => { try { const s = await api('/session'); if (s.user && !s.user.must_change) setMeta(await api('/meta')); else setMeta(null); setSession(s); setFatal(null); } catch (e) { setFatal(e); } }, []);
  useEffect(() => { load(); const h = () => load(); window.addEventListener('signed-out', h); return () => window.removeEventListener('signed-out', h); }, [load]);
  useEffect(() => { if (!session) return; const { brand, accent, name } = session.company, r = document.documentElement.style; r.setProperty('--brand', brand); r.setProperty('--accent', accent); document.title = `${name.split(' ').slice(0, 2).join(' ')} ERP`; }, [session]);
  const uid = session?.user?.id;
  useEffect(() => {
    if (!uid) return; const es = new EventSource('/api/events'), fire = () => window.dispatchEvent(new Event('erp-change')); es.onmessage = fire; const poll = setInterval(fire, 60000);
    return () => { es.close(); clearInterval(poll); };
  }, [uid]);
  const toast = (m) => { setToast(m); clearTimeout(t.current); t.current = setTimeout(() => setToast(null), 3500); };
  if (fatal) return <main className="signin"><div className="signin-box"><h1>The ERP is not responding</h1><p>{fatal.message}</p><button className="btn primary" onClick={load}>Try again</button></div></main>;
  if (!session) return <Loading />;
  if (!session.user) return <SignIn session={session} done={load} />;
  if (session.user.must_change) return <main className="signin"><div className="signin-box"><h1>Choose a new password</h1><PasswordForm forced done={load} /></div></main>;
  if (!meta) return <Loading />;
  return <Ctx.Provider value={{ user: session.user, session, meta, toast, refresh: load }}><Shell />{<div className="toast-area" role="status" aria-live="polite">{toastMsg && <div className="toast">{toastMsg}</div>}</div>}</Ctx.Provider>;
}

function Shell() {
  const { user, meta, session, refresh } = useApp(), loc = useLocation(), nav = useNavigate(), [open, setOpen] = useState(false), [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const out = async () => { await api('/logout', { method: 'POST', body: {} }).catch(() => {}); nav('/'); refresh(); };
  const [, kind, name] = loc.pathname.split('/'), activeDept = kind === 'd' ? name : kind === 'm' ? meta.entities[name]?.dept : kind === 'r' ? meta.reports.find((r) => r.key === name)?.dept : null;
  const approver = Object.values(meta.entities).some((e) => e.can.a);
  return <div className={`shell ${open ? 'nav-open' : ''}`}>
    <a href="#main" className="skip">Skip to content</a>
    <aside className="side"><Link to={home(user, meta)} className="brand"><Brand company={session.company} /></Link>
      <nav aria-label="Main">
        {meta.dashboards.some((d) => d.key === 'director') && <NavLink to="/d/director" className="top-link"><LayoutDashboard size={18} aria-hidden />Management overview</NavLink>}
        <NavLink to="/my-work" className="top-link"><ListTodo size={18} aria-hidden />My work</NavLink>
        {approver && <NavLink to="/approvals" className="top-link"><ClipboardCheck size={18} aria-hidden />Approvals</NavLink>}
        <hr />
        {meta.nav.map(([k, label]) => <Dept key={k} k={k} label={label} active={activeDept === k} />)}
        {user.role === 'director' && <><hr /><NavLink to="/users" className="top-link"><UserCog size={18} aria-hidden />Users and roles</NavLink><NavLink to="/activity" className="top-link"><History size={18} aria-hidden />Activity log</NavLink><NavLink to="/settings" className="top-link"><Cog size={18} aria-hidden />Settings</NavLink></>}
      </nav></aside>
    <div className="scrim" onClick={() => setOpen(false)} />
    <div className="body">
      {session.mode === 'demo' && <div className="demo-bar"><b>Demonstration data.</b> Nothing here is a real business record.</div>}
      <header className="topbar"><button className="icon-btn burger" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}><MenuIcon size={20} /></button><GlobalSearch /><div className="top-right"><Bells /><button className="icon-btn" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => setDark(!dark)}>{dark ? <Sun size={19} /> : <Moon size={19} />}</button>{user.role === 'director' && <Link className="icon-btn hide-s" to="/settings" aria-label="Settings"><Cog size={19} /></Link>}<Link to="/profile" className="me"><UserRound size={18} aria-hidden /><span><b>{user.name}</b><em>{meta.roles[user.role]}</em></span></Link><button className="icon-btn" onClick={out} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button></div></header>
      <main id="main"><Suspense fallback={<Loading />}><Routes>
        <Route path="/" element={<Navigate to={home(user, meta)} replace />} /><Route path="/d/:key" element={<Dashboard />} />
        <Route path="/m/:entity" element={<ListPage />} /><Route path="/m/:entity/new" element={<FormPage />} /><Route path="/m/:entity/:id" element={<RecordPage />} /><Route path="/m/:entity/:id/edit" element={<FormPage />} /><Route path="/r/:key" element={<ReportPage />} />
        <Route path="/my-work" element={<MyWork />} /><Route path="/approvals" element={<Approvals />} /><Route path="/alerts" element={<Alerts />} /><Route path="/profile" element={<Profile />} /><Route path="/attendance" element={<AttendanceDay />} />
        {user.role === 'director' && <><Route path="/users" element={<Users />} /><Route path="/settings" element={<Settings />} /><Route path="/activity" element={<Activity />} /></>}
        <Route path="*" element={<Empty title="Page not found"><Link to="/">Go to the home page</Link></Empty>} /></Routes></Suspense></main>
    </div></div>;
}
function Dept({ k, label, active }) {
  const { meta } = useApp(), [open, setOpen] = useState(active), I = ICON[k] || PackageSearch;
  useEffect(() => { if (active) setOpen(true); }, [active]);
  const ents = Object.values(meta.entities).filter((e) => e.dept === k && e.can.r), reps = meta.reports.filter((r) => r.dept === k), dash = meta.dashboards.some((d) => d.key === k);
  if (!ents.length && !reps.length && !dash) return null;
  return <div className={`dept ${active ? 'active' : ''}`}><button aria-expanded={open} onClick={() => setOpen(!open)}><I size={18} aria-hidden /><span>{label}</span><ChevronRight size={15} className="chev" aria-hidden /></button>
    {open && <div className="sub-nav">{dash && <NavLink to={`/d/${k}`}>Dashboard</NavLink>}{ents.map((e) => <NavLink key={e.name} to={`/m/${e.name}`}>{e.label}</NavLink>)}{reps.length > 0 && <span className="sub-head">Reports</span>}{reps.map((r) => <NavLink key={r.key} to={`/r/${r.key}`}>{r.title}</NavLink>)}</div>}</div>;
}
function usePopover() {
  const [open, setOpen] = useState(false), ref = useRef(null);
  useEffect(() => { if (!open) return; const h = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', h); document.addEventListener('keydown', h); return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', h); }; }, [open]);
  return [open, setOpen, ref];
}
function GlobalSearch() {
  const [q, setQ] = useState(''), [res, setRes] = useState(null), [open, setOpen, ref] = usePopover(), nav = useNavigate();
  useEffect(() => { if (q.trim().length < 2) { setRes(null); return; } let live = true; const t = setTimeout(() => api(`/search?q=${encodeURIComponent(q)}`).then((r) => live && setRes(r)).catch(() => live && setRes([])), 250); return () => { live = false; clearTimeout(t); }; }, [q]);
  const go = (r) => { setOpen(false); setQ(''); nav(`/m/${r.entity}/${r.id}`); };
  return <div className="gsearch" ref={ref}><Search size={17} aria-hidden /><input type="search" aria-label="Search everything" placeholder="Search orders, customers, invoices, items" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={(e) => e.key === 'Enter' && res?.[0] && go(res[0])} />
    {open && res && <div className="pop">{!res.length ? <p className="none">Nothing matches "{q}".</p> : res.map((r) => <button key={r.entity + r.id} onClick={() => go(r)}><b>{r.label}</b><span>{r.sub}</span><em>{r.type}</em></button>)}</div>}</div>;
}
function Bells() {
  const { data, reload } = useLoad('/alerts'), [open, setOpen, ref] = usePopover(), unread = data?.filter((a) => !a.read).length || 0;
  return <div className="bells" ref={ref}><button className="icon-btn" aria-label={`Alerts, ${unread} unread`} aria-expanded={open} onClick={() => setOpen(!open)}><Bell size={19} />{unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}</button>
    {open && <div className="pop right"><header><b>Alerts</b><Link to="/alerts" onClick={() => setOpen(false)}>View all</Link></header>{!data?.length ? <p className="none">No alerts.</p> : <AlertList rows={data.slice(0, 12)} onPick={() => { setOpen(false); setTimeout(() => reload(true), 500); }} />}</div>}</div>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
