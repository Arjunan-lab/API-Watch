import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ArrowUpRight, Plus } from 'lucide-react'
import { useRead, useWrite } from '../api'
import { Head, Result, ErrorText, Status, ms, PanelTitle, stamp } from '../components/ui'
import { RunCheck, Strip } from '../components/Monitors'
import { History } from './MonitorDetails'

const modes = [
  ['healthy', 'Healthy', '200 OK'],
  ['slow', 'Slow', '200 after 2.5s'],
  ['error', 'Server error', '500'],
  ['timeout', 'Timeout', '200 after 6.5s'],
  ['unavailable', 'Unavailable', '503'],
]
export default function FailureLab() {
  const mode = useRead('/lab')
  const dashboard = useRead('/dashboard?hours=24')
  const write = useWrite()
  const [chosen, setChosen] = useState('')
  const list = dashboard.data?.monitors.filter((m) => m.targetId === 'lab') || []
  const m = list.find((m) => m._id === chosen) || list[0]
  return (
    <>
      <Head
        title="Failure Lab"
        sub="Change the response of your local test endpoint. Other accounts are unaffected."
      />
      <div className="split lab">
        <section className="panel">
          <PanelTitle title="Endpoint response">
            <code>GET /demo/health</code>
          </PanelTitle>
          <Result query={mode}>
            {(r) => (
              <div className="modes">
                {modes.map(([id, name, note]) => (
                  <button
                    key={id}
                    disabled={write.isPending}
                    aria-pressed={r.mode === id}
                    onClick={() => write.mutate({ path: '/lab', method: 'PATCH', body: { mode: id } })}
                  >
                    <span>
                      {r.mode === id ? <Check /> : <i />}
                      {name}
                    </span>
                    <code>{note}</code>
                  </button>
                ))}
              </div>
            )}
          </Result>
          <ErrorText error={write.error} />
        </section>
        <section className="panel">
          <PanelTitle title="Lab monitor">
            {list.length > 1 && (
              <select
                className="mini"
                aria-label="Lab monitor"
                value={m._id}
                onChange={(e) => setChosen(e.target.value)}
              >
                {list.map((x) => (
                  <option key={x._id} value={x._id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
          </PanelTitle>
          <Result query={dashboard}>
            {() =>
              m ? (
                <div className="lab-detail">
                  <div className="between">
                    <Link className="identity" to={'/monitors/' + m._id}>
                      {m.name}
                      <ArrowUpRight />
                    </Link>
                    <Status value={m.status} />
                  </div>
                  <Strip recent={m.recent} />
                  <dl className="pairs">
                    {[
                      ['Last response', m.lastError || m.lastStatusCode || '—'],
                      ['Latency', ms(m.lastLatencyMs)],
                      ['Last check', stamp(m.lastCheckedAt)],
                      [
                        m.incidentOpen ? 'Recovery checks' : 'Failure streak',
                        m.incidentOpen ? m.successes + ' of 2' : m.failures + ' of 3',
                      ],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="between">
                    {m.enabled ? (
                      <RunCheck m={m} />
                    ) : (
                      <button
                        onClick={() =>
                          write.mutate({ path: '/monitors/' + m._id + '/resume', method: 'PATCH' })
                        }
                      >
                        Resume monitor
                      </button>
                    )}
                    <Link className="subtle" to="/incidents">
                      Incidents <ArrowUpRight />
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="notes">
                  <p>
                    Create a dedicated monitor with a 5-second timeout, a 1-second slow threshold and a
                    60-second interval. Your first check will run automatically.
                  </p>
                  <button
                    className="primary"
                    disabled={write.isPending}
                    onClick={() =>
                      write.mutate({ path: '/monitors', body: { name: 'Lab API', targetId: 'lab' } })
                    }
                  >
                    <Plus />
                    Create lab monitor
                  </button>
                </div>
              )
            }
          </Result>
        </section>
      </div>
      <section className="panel guide">
        <h2>Test an outage</h2>
        <p>
          Select <strong>Server error</strong> and run three checks to open one incident. Switch to{' '}
          <strong>Healthy</strong> and run two more to resolve it. Scheduled checks count too.
        </p>
        {m &&
          (m.timeoutMs >= 6500 ||
            m.expectedStatus !== 200 ||
            m.slowThresholdMs >= 2500 ||
            m.timeoutMs <= 2500) && (
            <p className="warning">
              This monitor has custom thresholds. Use HTTP 200, a 5-second timeout and a 1-second slow
              threshold for the demo.
            </p>
          )}
      </section>
      {m && <History key={m._id} monitorId={m._id} limit={8} />}
    </>
  )
}
