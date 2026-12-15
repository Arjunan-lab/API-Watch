# Local verification · 14–15 December 2026

The local build was exercised on Windows using Node 22.19.0, npm 10.9.3, MongoDB 8.0.12 and headless Chrome. The browser suite used a disposable database and the app's actual loopback simulator. No public API was required.

## Testing and refactoring · 15 December

The final local run passed **82 tests** across the server and client. The production build and Chrome walkthrough also passed. The [fifth Code0 activity](code0-experience.md#activity-5--testing-and-refactoring) records the prompt, findings and commands.

| Check | Observed result |
| --- | --- |
| Isolated manual check | Failed with a missing token before setup was separated. Passed independently afterward. |
| Server | All 75 tests passed in the normal run and again in shuffled order with seed 20261215. |
| Client | All seven tests passed, covering display formatting, chart ticks, requests, session expiry, failure messages, cancellation and cache updates after deletion. |
| Scheduler | Two overlapping scans started one batch. The first 50 due monitors ran once each and the next scan handled the remaining monitor. A failed write was skipped at 14,999 ms and retried at 15,000 ms using a controlled clock. |
| Startup | With the API port already occupied, the child process disconnected from the temporary database and exited with code 1. |
| Analytics | The repeat benchmark returned 59,940 successes out of 66,600 observations. The latency histogram read zero documents and the history page read 50. |

Chrome went through the local Quick Check route, saved a 300-second monitor, waited for the scheduler and displayed one scheduled observation. A repeat quick check opened the existing monitor and left its history count at one. The test deleted that monitor before continuing through the local Failure Lab. The external service's DNS answer and response were simulated in the test process.

The browser displayed errors for duplicate registration, an incorrect password, rate limiting, a server failure and an expired session. The 429 and 500 display checks used controlled responses. The remaining errors came from the local server. Layout checks passed at widths from 360 to 1,440 pixels. The selected axe rules reported no violations on the account, Quick Check, Failure Lab and overview screens.

## Database review · 15 December

All 60 backend tests across seven files passed, followed by the production build and the Chrome walkthrough. The [six new tests](../server/tests/database.integration.test.js) cover retention indexes, deletion rollback and retry, account isolation, competing requests for the final monitor slot, stable history pages and overlapping pauses. The [fourth Code0 activity](code0-experience.md#activity-4--database-design-and-data-consistency) describes the two failures reproduced before the changes and the separate expiry trial.

Run `npm.cmd run benchmark --prefix server` from the project root to repeat the [synthetic benchmark](../server/scripts/analytics-benchmark.js) on the current code. It creates a temporary replica set and 30 days of history. Ten monitors have 720 observations each. Another 990 have 60 each. Every monitor has one completed pause and one resolved incident.

| Local measurement | Before | After |
| --- | ---: | ---: |
| History documents read for 50 rows | 720 | 50 |
| Documents fetched for the successful latency histogram | 7,200 | 0 |
| Analytics for one ten-monitor account | 41 ms | 33 ms |
| Direct analytics call across 1,000 synthetic monitors | 19,176 ms | 499 ms |

The first two measurements use MongoDB execution statistics for the page query and histogram respectively. The history query no longer needed a separate sort. The histogram read 6,480 index keys and fetched no documents. The incident and pause queries used their existing indexes and each read ten documents. Indexes add storage and write costs. Existing installations keep the earlier history index on startup.

The timing figures are single local runs. The larger case calls the service directly across 100 synthetic owners to exercise the calculation. The HTTP routes remain account-scoped. Both runs returned 59,940 successes out of 66,600 checks, 90% uptime, five minutes of mean recovery time and 900,000,000 milliseconds of pause time across all monitors. The timing excludes seeding and startup.

## Incident recovery review

The full suite passed 54 tests in six files. The production build and Chrome walkthrough also passed. Seven of twelve initial incident tests failed before the fix. All twelve passed after the change, followed by two additional checks for incomplete history and a stale flag on a resolved incident.

The [incident integration suite](../server/tests/incident.integration.test.js) uses a temporary replica set. It verifies rollback on an injected validation error, duplicate key handling, bounded network retries, replay after a simulated lost acknowledgement, and two competing observations at the incident threshold. Further tests cover reconstruction, pause during recovery, archive, database reconnection and scheduler replacement. The [activity record](code0-experience.md) describes the accepted suggestions and limits.

## Scheduling review

The full backend suite passed 40 tests in five files. The production build and Chrome walkthrough passed. Two new tests failed on the original scheduler and passed after the change. They cover starting a sixth monitor when an earlier check finishes and reusing capacity released by Quick Check. Additional tests cover a queued pause, graceful shutdown and scheduler restart, a delayed resolver and unfinished HTTP bodies. See the [second Code0 review](code0-experience.md#activity-2--scheduling-and-http-checks) for the before and after measurements.

## Quick Check and continuous monitoring

The production build, all 33 backend tests across four files and the Chrome walkthrough passed. Seven new tests cover URL validation, restricted mode, request limits, mixed private and public DNS answers, one-time observations, scheduling, ownership and concurrency. The offline browser suite uses a controlled response to verify the slow status, editable thresholds, clearing a stale result and prefilled save form. The selected automated axe checks found no violations on Quick Check.

In a separate live Chrome test with a temporary account, Google API Discovery returned HTTP 200 in 873 ms and AWS Price List returned HTTP 200 in 435 ms. Both quick checks left the monitor and observation counts at zero. Saving Google from the result created a 300-second monitor and the first scheduled request returned 200. Checking the same URL again linked to the existing monitor and left the observation count at one. The direct Add monitor path also accepted the AWS endpoint. The temporary database was discarded.

[Desktop result](screenshots/quick.png) · [Mobile result](screenshots/quick-mobile.png) · [Google monitor history](screenshots/quick-monitor.png)

## Real API monitoring update

The extended backend suite passed 26 tests in three files and the production client built successfully. Five additional tests exercise GitHub's four service indicators, malformed and oversized documents, and error responses. The tests use controlled responses and do not require external connectivity. A separate live verification confirmed that a scheduled request reached GitHub's public status API, returned HTTP 200, and stored its service indicator independently of the HTTP outcome. The next due time was exactly 300 seconds after completion.

The [desktop](screenshots/github-desktop.png) and [phone](screenshots/github-phone.png) views come from a second, isolated account used for browser verification. This separate live check returned HTTP 200 in 1,016 ms. The response exceeded the 1,000 ms threshold, so the monitor correctly showed Degraded even though GitHub reported no service issues. The status page and check history both rendered at 1,440 and 390 pixels without horizontal overflow.

## Original local build results

| Check | Observed result |
| --- | --- |
| Clean source install | Both npm lockfiles installed in a separate directory. The MongoDB binary cache was reused. |
| Backend | 21 of 21 Vitest tests passed across two files, including eight integration tests. |
| Client | The Vite production build passed in the working directory and the clean copy. |
| Browser | The scripted walkthrough passed using a temporary account. No browser exceptions or console errors remained. |
| Accessibility | axe reported zero violations for the selected WCAG A and AA rules on signup, Failure Lab and the populated overview. This is a limited automated check. |
| Layout | Screenshots at 1440, 768, 390 and 360 pixels wide. The browser script checked horizontal overflow at each capture. |
| Restart | A stored test user was still present when a separate Node process reopened the same data directory. The integration test also verified due time across a Mongoose disconnect and reconnect. |
| Launcher | The Windows launcher built and served the app. The home page, readiness route and simulator each returned HTTP 200. |

## Evidence from the browser

The [lab](screenshots/lab.png) recorded a scheduled healthy response, a 2,506 ms slow success and three HTTP 500 responses. The [incident](screenshots/incident.png) shows the first failed check and confirmation at the third failure. Two subsequent HTTP 200 checks moved through Recovering to Operational. The [overview](screenshots/overview.png) and [phone view](screenshots/phone.png) report four successes in seven checks, or 57.14% observed uptime. These durations and timestamps come from this run and will differ on the next run.

The browser suite also exercised signup using Enter, navigating on a phone, expanding a timeline, pausing, editing, resuming, changing the analytics range, opening settings, adding and archiving monitors, signing out, signing in again and clearing the session on reload. Use the commands in the README to repeat the tests. Browser captures go to the ignored `e2e/results` directory.

## Regression checks

- The first backend run passed 20 of 21 tests. Reconnecting exposed early Mongoose collection creation. Initialization now builds indexes explicitly after connecting. Reconnection passed on rerun.
- A single hourly bucket hid short lab sequences. Short histories now start with successful checks in observation order, with UTC times. Aggregated views remain available.
- The overview's metric list initially had invalid definition-list markup. The hint now uses a description element. The corresponding axe check passed on rerun.
- Archiving originally triggered 404 requests when the UI refreshed the deleted detail page. Refresh now excludes queries for that ID. The browser suite checks for console errors.
- A synthetic second database startup in the same Node process requested a different port due to the helper's port cache. The supported local launcher starts one member per process on port 27148. Two separate launches with the same data directory passed. Avoid starting competing instances.

## Test coverage and limits

Backend tests exercise status sequences, recovery interrupted by failure, duplicate incident prevention, run ID idempotency, bcrypt input bounds, normalized email uniqueness, JWT expiry, ownership isolation, private address filtering, HTTP redirects and error classification. They also cover real 200, slow, 500, 503 and timeout responses, manual cooldown, pause and archive, a five-slot scheduling barrier with failed persistence, known metric fixtures and no-data behavior.

The suite does not certify production security or availability. Live HTTPS checks covered individual GitHub, Google and AWS endpoints. Atlas, infrastructure egress rules, other browser engines, production load, GitHub Actions and deployment were not verified. The simulator is for trusted local use.

## Interface notes

The Data terminal direction (seed 892301322, no redraws) uses the plan's navy and mint palette, Inter, an original pulse mark and a 30-observation strip. Each segment maps to a stored check and unused positions stay neutral. Labels accompany status colors. The seven destinations use a labelled sidebar. It collapses behind a menu on narrow screens. There are no hardcoded health figures. The signup wireframe is decorative.

| Screen | Main question |
| --- | --- |
| Account | How do I enter my workspace? |
| Overview | Which monitors need attention? |
| Quick Check | How did this URL respond, and should I monitor it? |
| Monitors | Which endpoint should I inspect or check? |
| Details | Which observations explain the current state? |
| Incidents | When did a failure start, confirm and resolve? |
| Analytics | How reliable and fast were the observed responses? |
| Failure Lab | How does this real response change the monitor? |
| Settings | Which targets and limits apply to my account? |

The design source lint reported zero failures. Its punctuation warning concerned the dash used to distinguish unavailable metrics from zeros. The separate design inspector timed out while opening its browser session. Playwright and axe supplied the browser checks above.
