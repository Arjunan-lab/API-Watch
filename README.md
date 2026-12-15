# APIWatch

<p align="center">
  <a href="https://api-watch-arjunan.onrender.com/">
    <img src="https://img.shields.io/badge/OPEN%20LIVE%20DEMO-APIWATCH-39E6B5?style=for-the-badge&amp;logo=render&amp;logoColor=39E6B5&amp;labelColor=101924" alt="Open the APIWatch live demo on Render" width="360">
  </a>
</p>

<h3 align="center"><a href="https://api-watch-arjunan.onrender.com/">https://api-watch-arjunan.onrender.com</a></h3>

<p align="center">The first visit may take about a minute while the free Render service wakes up.</p>

**Detect. Diagnose. Recover.**

APIWatch checks public HTTPS endpoints, measures response times and groups consecutive failures into one incident. Try a URL once or save it for continuous monitoring. The Failure Lab lets you reproduce an outage on your own computer.

**[Watch or download the APIWatch demo (MP4, 2 min 50 sec)](https://github.com/Arjunan-lab/API-Watch/raw/refs/heads/main/docs/APIWatch-Demo.mp4)**

The [recorded walkthrough](docs/APIWatch-Demo.mp4) shows a live GitHub Status check, continuous monitoring, a simulated outage and recovery, analytics, and the CodeZero reviews. It includes English narration and captions.

![APIWatch after a lab outage and recovery](docs/screenshots/overview.png)

## Run on Windows

Clone the repository or download and extract the source ZIP.

```powershell
git clone https://github.com/Arjunan-lab/API-Watch.git
cd API-Watch
```

Use Node.js 22.13 or newer and npm. The verified setup uses Node 22.19.0 and npm 10.9.3. Open this folder in VS Code, then double-click **Start APIWatch.cmd** or run these commands from the project root in PowerShell.

```powershell
npm.cmd run setup
npm.cmd start
```

Open [APIWatch](http://127.0.0.1:4000) when the terminal prints “APIWatch ready”. Create an account using a name, email and password. Returning users can select **Sign in**. There is no preset account, verification email or remote registration service. Refreshing the page clears the session. Your monitors continue to run while the server is on. Press Ctrl+C in the running terminal to stop.

The launcher installs missing npm dependencies, builds the client and starts the app. On a fresh machine the first launch also downloads a MongoDB 8.0.12 binary. The Windows download is about 749 MB. Allow time for this step and keep a few GB of free disk space. No system MongoDB installation, Docker, hosted database or API key is needed in local mode.

### Local data and ports

| Component | Local address or folder |
| --- | --- |
| React client and Express API | [127.0.0.1:4000](http://127.0.0.1:4000) |
| Readiness | [/api/health](http://127.0.0.1:4000/api/health) |
| Failure Lab simulator | 127.0.0.1 port 4100 |
| MongoDB replica member | 127.0.0.1 port 27148 |
| Persistent accounts, monitors and measurements | `server/.data/db` |
| Cached database executable | `server/.cache/mongo` |

The launcher uses a fresh random JWT secret per process and enables the local simulator and pasted HTTPS URLs. It includes presets for GitHub's status API and `https://example.com/`. External requests run when you check a URL or configure a monitor. Keep the database folder private. It is excluded from Git and the source archive. Local mode is for a trusted computer, with a loopback-only database and no database password.

## Check an API and start monitoring

1. [Open Quick Check](http://127.0.0.1:4000/quick-check) and sign in. Paste the full public HTTPS endpoint or choose **Google API Discovery**, **AWS Price List** or **GitHub Status**. Selecting an example only fills the field.
2. Select **Check health** to send one GET request from this computer. The result shows the HTTP status, time to response headers and local check time. It leaves the database, uptime and incidents unchanged.
3. If you want regular checks, select **Add to continuous monitoring**. Give the monitor a name, choose an interval in seconds (300 means five minutes) and select **Start monitoring**. If you already monitor that URL, select **View existing monitor** instead. You can also go directly to **Monitors → Add monitor → Endpoint → Paste a public HTTPS URL**.
4. Watch **Check history** for the first scheduled result. The scheduler runs up to five checks at once and starts the next waiting check when a slot opens. It scans again five seconds after finishing the current set. Checks run with the browser closed while this computer is awake and APIWatch is running. Use **Pause** to stop checks or **Resume** to restart them. **Run check** on a saved monitor adds an observation to its history.

**Operational** means the endpoint returned the expected status (200 by default) within the slow threshold (1,000 ms). **Degraded** means the status matched but took longer. **Failed** means a single check missed the expected status or could not complete. The default timeout is 5,000 ms. Adjust these values under **Check settings**. A successful result describes the endpoint you entered. A provider's other services may differ.

Only use public, read-only endpoints you have permission to check. Leave out keys, passwords, personal data and signed links. Saved monitors store the full URL including query parameters. APIWatch blocks credentials, common secret parameter names, IP literals, private destinations, nonstandard ports and redirects. The hostname needs a public IPv4 address. If an API requires authentication, use a public health endpoint provided for this purpose.

[Quick Check on desktop](docs/screenshots/quick.png) · [Quick Check on mobile](docs/screenshots/quick-mobile.png) · [Saved monitor](docs/screenshots/quick-monitor.png)

### Delete a monitor

Open **Monitors** and select **Delete** beside the monitor. Review its name and URL, then select **Delete monitor** to permanently remove it and all its checks, incidents and pause history. **Cancel** leaves everything in place. Deletion is also available on the monitor's detail page. The separate **Archive** button retains the stored history.

### Restrict monitoring to presets

To limit the local launcher to the configured presets and lab, run `$env:ALLOW_PUBLIC_URLS='false'` in PowerShell before `npm.cmd start`. Set `APPROVED_ENDPOINTS` to change the comma-separated list of exact HTTPS presets without queries. Changes require a restart. Custom monitors stop being scheduled while pasted URLs are disabled. Removing a preset also stops its checks. Archive obsolete monitors before changing policy.

## Monitor GitHub's public status API

Open **Monitors** and select **GitHub Status API** if it is already listed. On a fresh account, select **Add monitor** and choose `https://www.githubstatus.com/api/v2/status.json`. Use a 300-second interval, expected HTTP 200, 5,000 ms timeout and 1,000 ms slow threshold. No API key is needed. The first scheduled check is due immediately. Subsequent checks run on the next scheduler scan after the interval has elapsed.

**Check history** shows the HTTP result, time to response headers and the [service indicator published by GitHub](https://www.githubstatus.com/api). A successful HTTP check can coincide with a reported service issue. The indicator is informational and the incident engine uses HTTP observations. Missing, invalid or oversized status documents show no report. Only an indicator from the known set is retained, never the response body.

Use **Run check** for an immediate observation or **Pause** to stop automatic checks. Filter **Analytics** by monitor to keep local lab results out of GitHub's metrics.

## Reproduce an outage

1. Open **Failure Lab** and choose **Create lab monitor**. Wait for the first scheduled HTTP 200.
2. Choose **Slow**, then **Run check**. A 2.5-second HTTP 200 counts as available and appears as **Degraded**.
3. Choose **Server error**. Run three checks, waiting for the button to re-enable between them. Watch **Unstable**, **Unstable**, **Down**. Expand the incident in **Incidents**.
4. Choose **Healthy** and run two checks. The first shows **Recovering**. The second resolves the incident and returns the default monitor to **Operational**.
5. Review the timestamps, failed-check count, observed uptime, P95 and recovery duration in **Overview**, **Monitors** and **Analytics**.

Scheduled checks count too. The lab changes real loopback responses, and one user's mode applies to that user's lab monitors. It resets to Healthy after restart. Timeout waits 6.5 seconds and the default check deadline is 5 seconds.

[Failure Lab screenshot](docs/screenshots/lab.png) · [Incident timeline](docs/screenshots/incident.png) · [Phone view](docs/screenshots/phone.png)

## Development

The client uses React, Vite, React Router, TanStack Query, Lucide, Recharts, locally bundled Inter and CSS. Express uses native Fetch with an Undici connector, timers, Mongoose, Zod, bcrypt, JWT, Helmet and rate limits. Dashboard metrics come from stored checks. The stack uses separate lockfiles for the client, server and optional browser suite.

For live client edits, leave the local API running and use a second terminal.

```powershell
npm.cmd run dev --prefix client
```

Open [the Vite development server](http://localhost:5173). Its proxy forwards `/api` to port 4000. Restart the local backend after editing server code.

### Use your own MongoDB replica set

Stop the local launcher first. Copy the example file and generate a secret. Save that value as `JWT_SECRET` in `server/.env`. Set `MONGODB_URI` to a dedicated database on a replica set or Atlas. A standalone database is rejected because checks and incidents need transactions.

```powershell
Copy-Item server/.env.example server/.env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm.cmd run build
npm.cmd run start --prefix server
```

Only the configured server scripts load `server/.env`. The root launcher uses its own local database. For server development with the configured database, use `npm.cmd run dev --prefix server`. Set `CLIENT_ORIGIN` to the exact client origin. Outside trusted development, set `ENABLE_DEMO=false` and `ALLOW_PUBLIC_URLS=false` and supply at least one HTTPS preset. The configured server defaults to preset-only access if the public URL setting is omitted. The API binds to loopback. Public hosting would require a separate HTTPS reverse proxy and outbound network controls.

## Verification

```powershell
npm.cmd test
npm.cmd run build
```

The latest local run passed 75 server tests and seven client tests, then verified the production build and Chrome walkthrough. Server tests use Vitest, Supertest, local HTTP and temporary replica sets. Client tests use Node's built-in test runner. You can run them separately with `npm.cmd test --prefix server` or `npm.cmd test --prefix client`. The [CI workflow](https://github.com/Arjunan-lab/API-Watch/actions) repeats installation, tests and build on GitHub.

Run `npm.cmd run benchmark --prefix server` for an optional database benchmark. It creates 66,600 synthetic checks in a disposable database, prints MongoDB query plans and checks analytics for one ten-monitor account. A separate service call exercises 1,000 synthetic monitors across 100 owners. The app still enforces the ten-monitor limit per account. See the [local measurements](docs/testing-report.md).

For the optional browser suite, install Chrome and run the following after building the client. It uses test ports 4088 and 4188 and a new temporary database. Set `$env:BROWSER_CHANNEL='msedge'` for installed Edge.

```powershell
npm.cmd ci --prefix e2e
npm.cmd test --prefix e2e
```

The browser walkthrough exercises Quick Check, saving and scheduled history against the real local server. The external example service uses a local fixture. Add `-- --no-screenshots` to skip captures or `-- --no-axe` to skip automated accessibility checks. By default both run.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Startup fails | Confirm Node version, available disk space, network access for the first download and free ports 4000, 4100 and 27148. Run one local launcher at a time. |
| MongoDB download blocked | Use an existing compatible mongod through `MONGOMS_SYSTEM_BINARY`, or run the configured server with a replica set. |
| No observations | Check the health endpoint, monitor pause status, approved endpoint and next due time. Wait for the next scan. |
| Monitor is busy | A scheduled or manual check is in progress. Retry when it completes. |
| Sign-in required | Reloads, one-hour expiration and a local backend restart require a new sign-in. |
| 429 | Wait for the manual cooldown or request-rate window. |

## Scope and evidence

This is a single-server, single-location MVP. Uptime is sampled. It supports public HTTPS GET checks, a 30-day check window and in-app incident notices. External messaging, public status pages, distributed execution and public deployment are outside this build.

- [Architecture, metrics and constraints](docs/architecture.md)
- [API reference](docs/api-reference.md)
- [Testing report and UI decisions](docs/testing-report.md)
- [Code0 activity record](docs/code0-experience.md) covers five developer-supplied reviews of architecture, scheduling, incident recovery, database consistency and testing. The fifth review led to independent integration tests, clearer timeout reporting and client coverage. Each entry links to the supplied response and explains the decisions and verification.
