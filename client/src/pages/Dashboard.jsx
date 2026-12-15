import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, FlaskConical } from 'lucide-react'
import { useRead } from '../api'
import { Head, PanelTitle, Result, Add, Range, percent, ms, count } from '../components/ui'
import { MonitorList, QuickLink } from '../components/Monitors'
import { Metrics, Trend } from '../components/Charts'
import { IncidentList } from './Incidents'

function Overview({ data, demo, create }) {
  const { monitors: list, summary: s, incidents, openCount } = data
  const attention = list.filter((m) => ['unstable', 'degraded', 'down', 'recovering'].includes(m.status))
  const ordered = [...attention, ...list.filter((m) => !attention.includes(m))]
  if (!list.length)
    return (
      <div className="setup">
        <section className="panel">
          <h2>Add your first monitor</h2>
          <p>
            Choose an endpoint, set a check interval and see the results here. Checks continue while the
            server is running.
          </p>
          <button onClick={create}>
            Choose endpoint <ArrowRight />
          </button>
        </section>
        {demo && (
          <section className="panel">
            <h2>
              <FlaskConical />
              Try the Failure Lab
            </h2>
            <p>
              Run real requests against a local API. Switch between healthy, slow and failing responses
              to test incident recovery.
            </p>
            <Link className="textlink" to="/lab">
              Open Failure Lab <ArrowRight />
            </Link>
          </section>
        )}
      </div>
    )
  return (
    <>
      <Metrics
        items={[
          ['Monitors', list.length, list.filter((m) => m.enabled).length + ' enabled'],
          ['Observed uptime', percent(s.uptime), count(s.total) + ' checks'],
          ['Mean latency', ms(s.meanMs), 'P95 · ' + ms(s.p95Ms)],
          ['Open incidents', openCount, s.confirmed + ' confirmed in range'],
        ]}
      />
      <div className="split equal">
        <Trend data={s} />
        <section className="panel">
          <PanelTitle title="Recent incidents" link="/incidents" />
          <IncidentList rows={incidents.slice(0, 3)} monitors={list} />
        </section>
      </div>
      <section className="panel">
        <PanelTitle title="Monitor health" link="/monitors" />
        <MonitorList monitors={ordered.slice(0, 5)} />
      </section>
    </>
  )
}
export default function Dashboard({ create, demo }) {
  const [hours, setHours] = useState(24)
  const q = useRead('/dashboard?hours=' + hours)
  const list = q.data?.monitors
  const down = list?.filter((m) => m.status === 'down').length,
    unstable = list?.filter((m) => m.status === 'unstable').length
  const sub = !list?.length
    ? 'Monitor API health and track incidents.'
    : down
      ? down + ' down · ' + unstable + ' unstable'
      : list.filter((m) => m.status === 'operational').length +
        ' of ' +
        list.length +
        ' operational · ' +
        list.filter((m) => !m.enabled).length +
        ' paused'
  return (
    <>
      <Head title="System overview" sub={sub}>
        {!!list?.length && <Range value={hours} onChange={setHours} />}
        <QuickLink />
        <Add onClick={create} />
      </Head>
      <Result query={q}>{(data) => <Overview data={data} create={create} demo={demo} />}</Result>
    </>
  )
}
