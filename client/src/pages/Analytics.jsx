import { useState } from 'react'
import { useRead } from '../api'
import { Head, Result, Range, PanelTitle, count, duration, ms, percent } from '../components/ui'
import { Summary, Trend } from '../components/Charts'

export default function Analytics() {
  const [hours, setHours] = useState(24),
    [monitor, setMonitor] = useState('')
  const monitors = useRead('/monitors')
  const query = useRead('/analytics?hours=' + hours + (monitor ? '&monitorId=' + monitor : ''))
  return (
    <>
      <Head title="Analytics" sub="Availability and latency from completed checks.">
        <select aria-label="Monitor" value={monitor} onChange={(e) => setMonitor(e.target.value)}>
          <option value="">All monitors</option>
          {monitors.data?.map((m) => (
            <option key={m._id} value={m._id}>
              {m.name}
            </option>
          ))}
        </select>
        <Range value={hours} onChange={setHours} />
      </Head>
      <Result query={query}>
        {(data) => (
          <>
            <Summary data={data} />
            <div className="split">
              <Trend data={data} />
              <section className="panel">
                <h2>Sample coverage</h2>
                <dl className="pairs">
                  {[
                    ['Completed', count(data.total)],
                    ['Failed', count(data.total - data.successes)],
                    ['Incidents confirmed', data.confirmed],
                    ['Time paused', duration(data.pausedMs)],
                    ['Empty windows', data.emptyWindows],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <small>
                  Per monitor, an empty window has no observations despite enough active time for a
                  check.
                </small>
              </section>
            </div>
            <section className="panel">
              <PanelTitle title="Period breakdown">
                <small>UTC</small>
              </PanelTitle>
              {!data.total && !data.pausedMs ? (
                <p className="empty">No samples for this period.</p>
              ) : (
                <table className="period">
                  <thead>
                    <tr>
                      <th>Period starts</th>
                      <th className="num">Checks</th>
                      <th className="num">Uptime</th>
                      <th className="num">Mean latency</th>
                      <th className="num">Paused</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.buckets]
                      .reverse()
                      .filter((b) => b.total || b.pausedMs || b.emptyMonitors)
                      .map((b) => (
                        <tr key={b.time}>
                          <td>{new Date(b.time).toISOString().slice(0, 16).replace('T', ' ')}</td>
                          <td className="num">{b.total}</td>
                          <td className="num">
                            {b.total ? percent((b.successes / b.total) * 100) : '—'}
                          </td>
                          <td className="num">{ms(b.meanMs)}</td>
                          <td className="num">{duration(b.pausedMs)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}
      </Result>
    </>
  )
}
