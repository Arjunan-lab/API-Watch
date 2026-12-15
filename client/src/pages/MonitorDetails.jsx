import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useRead } from '../api'
import { Head, Range, Result, PanelTitle, Status, Pager, ms, duration, stamp } from '../components/ui'
import { Summary, Trend } from '../components/Charts'
import { MonitorActions } from '../components/Monitors'
import { IncidentList } from './Incidents'

const githubDescriptions = {
  none: 'No issues reported',
  minor: 'Minor issues',
  major: 'Major issues',
  critical: 'Critical issues',
}

export function History({ monitorId, hours = 24, limit = 50 }) {
  const [page, setPage] = useState(1)
  const q = useRead(
    '/monitors/' + monitorId + '/checks?hours=' + hours + '&page=' + page + '&limit=' + limit,
  )
  return (
    <section className="panel">
      <PanelTitle title="Check history">
        <small>Local time</small>
      </PanelTitle>
      <Result query={q}>
        {(data) =>
          !data.items.length ? (
            <p className="empty">No completed checks in this period.</p>
          ) : (
            <>
              <table className="history">
                <thead>
                  <tr>
                    <th>Checked at</th>
                    <th>Source</th>
                    <th className="num">HTTP</th>
                    <th className="num">Latency</th>
                    <th>Observation</th>
                    <th>Health after check</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((c) => (
                    <tr key={c.runId}>
                      <td>{stamp(c.checkedAt)}</td>
                      <td>{c.source}</td>
                      <td className="num">{c.statusCode ?? '—'}</td>
                      <td className="num">{ms(c.latencyMs)}</td>
                      <td>
                        {c.errorType || (c.slow ? 'Slow response' : 'Success')}
                        {c.githubIndicator && (
                          <small>GitHub · {githubDescriptions[c.githubIndicator]}</small>
                        )}
                      </td>
                      <td>
                        <Status value={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager data={data} onChange={setPage} />
            </>
          )
        }
      </Result>
    </section>
  )
}

export default function MonitorDetails({ edit }) {
  const { id } = useParams(),
    navigate = useNavigate()
  const [hours, setHours] = useState(24)
  const m = useRead('/monitors/' + id)
  const report = useRead('/analytics?monitorId=' + id + '&hours=' + hours)
  const incidents = useRead('/incidents?monitorId=' + id + '&limit=3')
  return (
    <>
      <Link className="subtle back" to="/monitors">
        <ArrowLeft />
        Monitors
      </Link>
      <Result query={m}>
        {(item) => (
          <>
            <Head title={item.name} sub={<code>GET {item.endpoint}</code>}>
              <MonitorActions
                m={item}
                edit={edit}
                onRemoved={() => navigate('/monitors', { replace: true })}
              />
            </Head>
            <div className="between">
              <Status value={item.status} />
              <Range value={hours} onChange={setHours} />
            </div>
            {item.endpoint === 'https://www.githubstatus.com/api/v2/status.json' && (
              <section className="panel">
                <div className="between">
                  <h2>GitHub service status</h2>
                  <strong
                    className={
                      item.lastGithubIndicator && item.lastGithubIndicator !== 'none' ? 'warning' : ''
                    }
                  >
                    {githubDescriptions[item.lastGithubIndicator] ?? 'No report available'}
                  </strong>
                </div>
                <small>
                  {item.lastCheckedAt && 'Last check ' + stamp(item.lastCheckedAt) + ' · '}
                  GitHub reports service issues separately. Uptime and incidents measure the status API
                  itself.
                </small>
              </section>
            )}
            <Result query={report}>
              {(data) => (
                <>
                  <Summary data={data} />
                  <div className="split">
                    <Trend data={data} />
                    <section className="panel">
                      <h2>Configuration</h2>
                      <dl className="pairs">
                        {[
                          ['Interval', duration(item.interval * 1000)],
                          ['Timeout', ms(item.timeoutMs)],
                          ['Expected status', item.expectedStatus],
                          ['Slow above', ms(item.slowThresholdMs)],
                          ['Last check', stamp(item.lastCheckedAt)],
                          ['Next due', item.enabled ? stamp(item.nextCheckAt) : 'Paused'],
                        ].map(([k, v]) => (
                          <div key={k}>
                            <dt>{k}</dt>
                            <dd>{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  </div>
                </>
              )}
            </Result>
            <History key={hours} monitorId={id} hours={hours} />
            <section className="panel">
              <PanelTitle title="Recent incidents" link="/incidents" />
              <Result query={incidents}>
                {(d) => <IncidentList rows={d.items} monitors={[item]} />}
              </Result>
            </section>
          </>
        )}
      </Result>
    </>
  )
}
