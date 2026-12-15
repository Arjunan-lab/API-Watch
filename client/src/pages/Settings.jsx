import { useSession } from '../api'
import { Head } from '../components/ui'
export default function Settings({ cfg, signout }) {
  const { user } = useSession()
  return (
    <>
      <Head title="Settings" sub="Account and monitoring policy" />
      <div className="settings">
        <section>
          <div>
            <h2>Account</h2>
            <p>Sessions last one hour. Reloading this page signs you out.</p>
          </div>
          <div className="panel">
            <strong>{user.name}</strong>
            <p>{user.email}</p>
            <button onClick={signout}>Sign out</button>
          </div>
        </section>
        <section>
          <div>
            <h2>Endpoint presets</h2>
            <p>
              {cfg.allowPublicUrls
                ? 'You can also paste a public HTTPS URL in Quick Check or Add monitor.'
                : 'This server accepts only the listed endpoints.'}{' '}
              Redirects are blocked.
            </p>
          </div>
          <div className="panel targets">
            {!cfg.targets.length && <p>No presets configured.</p>}
            {cfg.targets.map((t) => (
              <div key={t.id}>
                <strong>{t.id === 'lab' ? 'Failure Lab' : 'HTTPS'}</strong>
                <code>{t.url}</code>
              </div>
            ))}
          </div>
        </section>
        <section>
          <div>
            <h2>Monitoring rules</h2>
            <p>
              Checks continue with the browser closed while the API server and database are running.
              Availability is sampled.
            </p>
          </div>
          <dl className="panel pairs">
            {[
              ['Monitors per account', '10'],
              ['Quick checks per minute', '10 per IP'],
              ['Minimum interval', '60 seconds'],
              ['Open incident', '3 failures in a row'],
              ['Resolve incident', '2 successes in a row'],
              ['History retention', '30 days'],
              ['Dashboard refresh', '5 seconds'],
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
  )
}
