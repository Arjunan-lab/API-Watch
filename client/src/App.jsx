import { useEffect, useRef, useState } from 'react'
import { Routes, Route, NavLink, Navigate, useNavigate, Link, useLocation } from 'react-router-dom'
import {
  LayoutDashboard,
  Activity,
  TriangleAlert,
  ChartNoAxesColumn,
  FlaskConical,
  Settings2,
  LogOut,
  Menu,
  X,
  RefreshCw,
  Zap,
} from 'lucide-react'
import { Session, client, useRead, useSession } from './api'
import { Brand, Result, clock } from './components/ui'
import { MonitorEditor } from './components/Monitors'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Monitors from './pages/Monitors'
import MonitorDetails from './pages/MonitorDetails'
import Incidents from './pages/Incidents'
import Analytics from './pages/Analytics'
import FailureLab from './pages/FailureLab'
import Settings from './pages/Settings'
import QuickCheck from './pages/QuickCheck'

const links = [
  ['/', 'Overview', LayoutDashboard],
  ['/quick-check', 'Quick Check', Zap],
  ['/monitors', 'Monitors', Activity],
  ['/incidents', 'Incidents', TriangleAlert],
  ['/analytics', 'Analytics', ChartNoAxesColumn],
  ['/lab', 'Failure Lab', FlaskConical],
  ['/settings', 'Settings', Settings2],
]
function Workspace({ signout }) {
  const { user } = useSession()
  const settings = useRead('/settings', { refetchInterval: false })
  const summary = useRead('/dashboard?hours=24')
  const [menu, setMenu] = useState(false),
    [editor, setEditor] = useState(null),
    [notice, notify] = useState('')
  const { pathname } = useLocation()
  const previous = useRef()
  const navigate = useNavigate()
  useEffect(() => {
    const report = summary.data
    if (!report) return
    if (previous.current) {
      for (const m of report.monitors) {
        const old = previous.current.get(m._id)
        if (old !== undefined && old !== m.incidentOpen) {
          notify(m.name + (m.incidentOpen ? ' has an open incident.' : ' recovered.'))
          break
        }
      }
    }
    previous.current = new Map(report.monitors.map((m) => [m._id, m.incidentOpen]))
  }, [summary.data])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 10000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    setMenu(false)
    setEditor(null)
    window.scrollTo(0, 0)
  }, [pathname])
  useEffect(() => {
    const esc = (e) => {
      if (e.key === 'Escape') setMenu(false)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [])
  const actions = { create: () => setEditor({}), edit: (m) => setEditor({ monitor: m }) }
  return (
    <div className="shell">
      <div className="mobilebar">
        <Brand />
        <button
          aria-label="Navigation"
          aria-expanded={menu}
          className="icon"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
      </div>
      <aside className={menu ? 'visible' : ''}>
        <Link className="wordmark" to="/">
          <Brand />
        </Link>
        <nav aria-label="Workspace">
          {links.map(([to, name, Icon]) =>
            to === '/lab' && !settings.data?.demo ? null : (
              <NavLink key={to} to={to} end={to === '/'} onClick={() => setMenu(false)}>
                <Icon />
                <span>{name}</span>
                {to === '/incidents' && !!summary.data?.openCount && <b>{summary.data.openCount}</b>}
              </NavLink>
            ),
          )}
        </nav>
        <div className="bottom">
          <button
            className="bare sync"
            onClick={() => client.invalidateQueries({ queryKey: [user.id] })}
          >
            <RefreshCw className={summary.isFetching ? 'spin' : ''} />
            {summary.isError
              ? 'Offline · Retry'
              : summary.dataUpdatedAt
                ? 'Updated ' + clock(summary.dataUpdatedAt)
                : 'Connecting…'}
          </button>
          <div className="account">
            <span className="avatar">{user.name[0].toUpperCase()}</span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
            <button className="icon bare" onClick={signout} aria-label="Sign out" title="Sign out">
              <LogOut />
            </button>
          </div>
        </div>
      </aside>
      <main className="content" inert={menu}>
        {notice && (
          <div role="status" className="notice">
            {notice}
            <Link to="/incidents" onClick={() => notify('')}>
              Review incidents
            </Link>
            <button className="icon bare" aria-label="Dismiss" onClick={() => notify('')}>
              <X />
            </button>
          </div>
        )}
        <Result query={settings}>
          {(cfg) => (
            <>
              <Routes>
                <Route path="/" element={<Dashboard {...actions} demo={cfg.demo} />} />
                <Route
                  path="/quick-check"
                  element={<QuickCheck cfg={cfg} onTrack={(checked) => setEditor({ checked })} />}
                />
                <Route path="/monitors" element={<Monitors {...actions} />} />
                <Route path="/monitors/:id" element={<MonitorDetails {...actions} />} />
                <Route path="/incidents" element={<Incidents />} />
                <Route path="/analytics" element={<Analytics />} />
                <Route path="/lab" element={cfg.demo ? <FailureLab /> : <Navigate to="/" replace />} />
                <Route path="/settings" element={<Settings cfg={cfg} signout={signout} />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              {editor && (
                <MonitorEditor
                  {...editor}
                  targets={cfg.targets}
                  allowPublicUrls={cfg.allowPublicUrls}
                  onClose={() => setEditor(null)}
                  onSaved={(m) => {
                    setEditor(null)
                    navigate('/monitors/' + m._id)
                  }}
                />
              )}
            </>
          )}
        </Result>
      </main>
    </div>
  )
}

export default function App() {
  const [auth, setAuth] = useState(null),
    [expired, setExpired] = useState(false)
  const navigate = useNavigate()
  function logout(stale = false) {
    client.clear()
    setAuth(null)
    setExpired(stale)
    navigate('/', { replace: true })
  }
  useEffect(() => {
    function expire(event) {
      if (event.detail === auth?.token) logout(true)
    }
    window.addEventListener('session-expired', expire)
    return () => window.removeEventListener('session-expired', expire)
  }, [auth])
  if (!auth) return <Login onAuth={setAuth} expired={expired} />
  return (
    <Session.Provider value={auth}>
      <Workspace signout={() => logout()} />
    </Session.Provider>
  )
}
