# Code0 development record

This record covers five development activities within the assessment's requested range of three to five. The developer supplied the responses from CodeZero Chat. Codex performed the independent checks and prepared these notes. The extension sessions themselves were not independently observed.

## Activity 1 · Architecture review

**Recorded 14 December 2026.** The local APIWatch working tree was on `main` with no commits. The review covered the version with Quick Check and permanent monitor deletion. The [original response](code0-architecture-response.txt) is preserved as supplied.

**Question.** Which architecture and reliability concerns need work for a single-server monitoring app? Before adding new services, check which safeguards already exist.

### Prompt

The developer reported pasting the following prompt into CodeZero.

```text
I have developed a MERN stack application called APIWatch
for API health monitoring and incident management.

Review my complete project architecture, including the
React frontend, Express backend, MongoDB models,
health checker, scheduler and incident management.

Identify:
1. Architectural weaknesses.
2. Unnecessary code duplication.
3. Performance bottlenecks.
4. Missing error handling.
5. Recommended improvements.

Explain your findings with file names and reasons.
Do not modify any files yet.
```

### Findings and technical decisions

| CodeZero feedback | Independent finding | Decision |
| --- | --- | --- |
| A server outage stops monitoring and concurrency limits apply locally. | The API and scheduler run in one process. The scheduler holds locks and a five-check counter in memory. | Confirmed limitation. Keep a single server for the scope on page 9 of the plan. Investigate how long overdue checks wait. |
| Use Redis, a queue and circuit breakers. | No measurements established a need for distributed infrastructure. Suppressing checks during an outage could delay detection of recovery. | Defer these changes. Measure scheduling delays first. |
| Recent results are unlimited. | The dashboard caps recent checks at 30 per monitor, analytics returns up to 30 successful samples, and history supports paging. Full-window aggregation still has a cost. | Keep the existing limits. Measure query performance before recommending caching. |
| The scheduler should remove old checks. | The database has an expiry index on `checkedAt` set to 2,592,000 seconds. | Keep database-managed expiry. The check verified index configuration only. |
| Readiness relies only on connection state. | The route also sends a database ping with a 2,000 ms timeout. | Keep the current check. A connected but stalled database remains untested. |
| URL checks and ownership rules are duplicated, and Quick Check passes raw settings. | The routes reuse ownership helpers. Quick Check parses the body before comparing thresholds. URL format checks and connection-time address checks serve different purposes. | Preserve both validation stages. Keep checking addresses on each connection. |
| Transaction retries use waits of 100, 400 and 800 ms. | The outer loop makes up to three attempts, with waits of 100 and 200 ms between attempts. | Correct the description. No change to retry behavior in this review. |

### Independent verification

- Ran `npm.cmd test` from the project root. All 34 tests passed across four files.
- Used a disposable MongoDB replica set, a test account and simulated successful probes. With six monitors due together, manually invoking the scheduler scan twice started five checks on the first scan and one on the second. This tests batch selection. It does not measure wall-clock delay.
- Inserted 35 additional successful observations for one monitor. Analytics counted all 41 checks across six monitors and returned 30 samples. The selected monitor had 36 checks, 30 visible on the dashboard and six on page two of history with a page size of 30.
- Confirmed that equal slow and timeout thresholds and an edit expecting HTTP 302 each returned 400. Readiness returned 200 while connected and 503 after disconnecting the temporary database.

No application code changed during this review. The main follow-up is to assess scheduling delay and fairness under concurrent checks.

### Source references

[Scheduler](../server/src/services/scheduler.service.js) · [Readiness and Quick Check](../server/src/app.js) · [Models and indexes](../server/src/models/index.js) · [Monitor routes](../server/src/routes/monitors.js) · [Reports](../server/src/routes/reports.js) · [Analytics](../server/src/services/analytics.service.js) · [Transactions](../server/src/services/incident.service.js)

## Activity 2 · Scheduling and HTTP checks

**Recorded 14 December 2026.** The developer supplied the [CodeZero scheduling review](code0-scheduling-response.txt). At review time the local branch was `main` with no commits. The files linked below identify the implementation and tests.

**Problem.** The first review raised a question about waiting time. If the server starts five checks and one is slow, how soon can a sixth due monitor use a free slot?

### Prompt supplied for this activity

```text
Review the API monitoring and scheduling mechanism
of my APIWatch MERN application.

Focus on these files:

1. server/src/services/scheduler.service.js
2. server/src/services/healthCheck.service.js
3. server/src/services/targets.js

Analyze the following scenarios:

- What happens when six or more APIs need checking
  simultaneously?
- Can scheduled and manual checks overlap?
- Are HTTP timeouts handled correctly?
- Are network resources properly released?
- Can a slow API delay other API checks?
- What happens when the server restarts?

Identify genuine problems with specific code references.

Suggest practical improvements suitable for a
single-server MERN application.

Avoid introducing Redis, microservices or additional
infrastructure unless absolutely necessary.

Suggest automated test cases to verify your findings.

Do not modify any files yet. Provide your analysis first.
```

### Findings and changes

CodeZero identified the five-at-a-time delay and suggested queueing scheduled work. The original scan stopped dispatching at five jobs, waited for all five to finish and then waited five more seconds. Free slots could sit unused. This was reproduced with one slow response and five fast responses on a temporary Failure Lab server.

The [scheduler](../server/src/services/scheduler.service.js) now takes up to 50 due IDs in order. Up to five workers take the next available ID after completing a check. If manual or one-time checks occupy the slots, waiting workers resume when capacity returns. Every scheduled check still acquires a per-monitor lock and rereads the monitor before sending a request. A monitor paused while waiting is skipped. The design keeps a hard cap of five and adds no new dependency.

| Other suggestion | Decision and verification |
| --- | --- |
| Allow overdue monitors to bypass the cap or let a simultaneous manual request run on the same monitor. | Rejected. One check per monitor and five total are deliberate limits. A conflicting manual request returned HTTP 409. |
| Add another request timer for delayed DNS and response bodies. | Retained the current request deadline. The delayed DNS test returned a timeout before the lookup callback. The ordinary response body was cancelled. An incomplete GitHub response returned an unavailable indicator, while the HTTP status remained 200. The underlying OS lookup can still finish later. |
| Add a second shutdown wait. | The 30 ms value is a polling interval. Shutdown already waits for active work. A test held five probes, started shutdown and released them. All five results were saved and a new scheduler picked up just the sixth overdue monitor. An abrupt process kill was not tested. |
| Persist the cooldown and impose per-host limits. | Deferred. The 15-second cooldown follows a thrown execution or persistence error. An ordinary HTTP failure is saved and uses the normal interval. The cooldown resets on restart. Saving it to a failing database cannot guarantee recovery. Multiple jobs targeting one host can still occupy all five slots. |

### Independent verification

Two regression tests reproduced the delay before the change. The existing shutdown logic passed its new test before the fix. Afterward, `npm.cmd test` passed 40 tests across five files, including the [scheduler tests](../server/tests/quick.test.js) and [deadline tests](../server/tests/check-deadlines.test.js). The production build and Chrome walkthrough passed with `npm.cmd run build` and `npm.cmd test --prefix e2e`.

| Local Failure Lab observation | Before | After |
| --- | ---: | ---: |
| Sixth check start after scheduler start | 7,623 ms | 152 ms |
| First slow check finish after scheduler start | 2,561 ms | 2,563 ms |
| Peak simultaneous probes | 5 | 5 |
| Scheduled results saved | 6 | 6 |

Each run used a disposable MongoDB replica set, six distinct overdue monitors in the same order and a 2.5-second delay on the first monitor. These are individual local measurements. They do not guarantee production timing. New arrivals outside the current scan still wait until the next scan.

## Activity 3 · Incident detection and recovery

**Recorded 14 December 2026.** The developer supplied the [CodeZero incident review](code0-incident-response.txt). At review time the local branch was `main` with no commits. The changes are in the [incident service](../server/src/services/incident.service.js) and [incident integration tests](../server/tests/incident.integration.test.js).

**Question.** Can APIWatch keep an accurate outage timeline if a database write fails, two results arrive together or the monitor and its incident disagree?

### Prompt supplied for this activity

```text
Review the incident detection and recovery mechanism
of my APIWatch MERN application.

Focus on these files:

1. server/src/services/incident.service.js
2. server/src/models/index.js
3. server/src/routes/monitors.js
4. server/tests/core.test.js

The application follows these rules:

- Three consecutive failures open an incident.
- Two consecutive successes resolve an incident.
- Slow successful responses indicate degraded health.

Analyze the following scenarios:

1. Two failures followed by a success.
2. Three consecutive failures.
3. Continuous failures after an incident opens.
4. One success followed by another failure during recovery.
5. Two successful responses after an outage.
6. Pausing and resuming during an active incident.
7. Server restart during an unresolved incident.
8. Duplicate incident prevention.
9. Database transaction failure during incident creation.

Identify genuine logical errors and missing edge cases.

Provide file references, proposed improvements and
automated test cases.

Do not modify any files yet. Provide your analysis first.
```

### Findings and decisions

| Review finding | Independent decision and result |
| --- | --- |
| Permanent errors were retried. | Confirmed. A validation failure and a duplicate key both triggered extra attempts. The application now stops immediately on these errors. Recognized temporary errors get at most two additional attempts, after 100 and 200 ms. The old waits totaled 300 ms, correcting the review's 700 ms estimate. |
| A missing incident could block later checks. | Confirmed. The transaction now reads the current monitor and open incident together. It restores a stale flag from the existing record. If the record is missing, it can rebuild the timeline using the original three confirming failures and retained subsequent failures. This also works on the check that resolves an incident. |
| Two writers could attempt duplicate incident creation. | Reproduced by sending two distinct observations directly to persistence at the third-failure boundary. The service updates the shared monitor before inserting an incident. A retried transaction reads the new state. Both failures were counted and exactly one incident opened. The normal scheduler still locks each monitor. |
| Slow recovery needs an extra state. | Kept the existing rule. The first successful check shows Recovering and also stores its slow outcome and latency. A second slow success resolves the incident and shows Degraded. |
| Archive should resolve an outage or be blocked. | Kept history. A real archive request preserved an unresolved record and removed it from the active dashboard and incident list. Archiving gives no evidence of service recovery. |
| Test coverage and retry identity were incomplete. | Existing tests covered several transitions and repeated run IDs. Added transaction, drift and lifecycle tests. A replay of the same observation reuses its ID. A fresh probe has its own ID. A simulated lost acknowledgement produced one check for that run and one incident. |

### Independent verification

The focused command was `npm.cmd test --prefix server -- tests/incident.integration.test.js`. The first run against the original implementation passed five of twelve tests. Seven failed, covering permanent errors, conflicting writes and inconsistent incident records. All twelve passed after the changes. Two more tests then covered missing early evidence and a stale flag for a resolved incident.

The suite uses a disposable MongoDB replica set, HTTP routes for pause, resume and archive, and simulated database errors. Pausing during recovery requires two fresh successes after resume. A database reconnect with a new scheduler retained the same incident through recovery. This exercise did not simulate a machine power failure.

**Limits.** Rebuilding a deleted incident gives it a new database ID. The timeline depends on retained checks. If the initial failures cannot be established or an existing incident has already resolved, the service logs a warning and starts a fresh confirmation sequence. It makes no claim about missing observations. Scheduler cooldown remains in memory, as documented in activity 2.

## Activity 4 · Database design and data consistency

**Recorded 15 December 2026.** The developer supplied the [CodeZero database review](code0-database-response.txt). The local branch was `main` with no commits. The changes are in the [indexes](../server/src/models/index.js), [analytics service](../server/src/services/analytics.service.js), [integration tests](../server/tests/database.integration.test.js) and [benchmark](../server/scripts/analytics-benchmark.js).

**Question.** Can APIWatch keep each account's records separate, recover a failed deletion and calculate accurate analytics without reading unnecessary data?

### Prompt supplied for this activity

```text
Review the MongoDB database design and data consistency
of my APIWatch MERN application.

Focus on:

1. server/src/models/index.js
2. server/src/routes/monitors.js
3. server/src/routes/reports.js
4. server/src/services/analytics.service.js

Analyze:

- Database schema design and relationships.
- Index efficiency and query performance.
- Permanent monitor deletion and related record cleanup.
- Transaction rollback during deletion.
- User data isolation and ownership validation.
- Check history retention and TTL indexes.
- Analytics accuracy and database scalability.

Identify genuine issues with specific file references.

Recommend practical improvements for a single-server
MERN application and suggest automated test cases.

Avoid unnecessary infrastructure and dependencies.

Do not modify any files yet. Provide your analysis first.
```

### Findings and decisions

- **History.** Equal check times need a stable ordering. Adding the document ID to the monitor and time index lets MongoDB return the first page in order without sorting all the matching checks.
- **Latency.** The original query already used an index. Adding the success flag and latency to a separate index lets MongoDB group successful checks using only index keys. The bucket calculation still includes failed checks so the uptime denominator stays correct.
- **Pauses.** The previous loop inspected every pause for each monitor and time bucket. It also counted an overlapping ten seconds twice. The new calculation clips each interval to the monitor's lifetime and the report window, merges overlaps per monitor and visits only the buckets touched by the pause.
- **Retention.** The configured 2,592,000 seconds equal 30 days. A separate live expiry trial in a disposable replica set removed a 31-day-old check and completed pause. It retained 29-day-old records, an ongoing pause, an old incident and an archived monitor. Incidents and archived monitors keep their existing retention policy.
- **Existing queries.** MongoDB already used the incident and pause indexes. Additional indexes for those collections, a cache collection and a scheduled purge had no demonstrated benefit in this test.

### Independent verification

The original code passed four of the six new tests. The first history page read 60 documents to return 30. A bucket contained 60 seconds of pause time when only 50 were covered. Both tests passed after the changes.

The deletion test injected a failure after child records were deleted inside the transaction. The rollback preserved the parent, three checks, an incident and a pause. Retrying removed all five child records and the monitor. The remaining tests checked account isolation, retention indexes and five simultaneous attempts to save one URL with one slot free. Exactly one request succeeded.

The [verification report](testing-report.md) records query plans and timing for a ten-monitor account and a separate 1,000-monitor synthetic workload. These results were measured locally. The app still limits an account to ten unarchived monitors.

## Activity 5 · Testing and refactoring

**Recorded 15 December 2026.** The developer supplied the [CodeZero test and code quality review](code0-testing-response.txt), including its follow-up corrections. The local branch was `main` with no commits. The following prompt was provided to the developer for this activity.

### Prompt supplied for this activity

```text
Review the testing strategy and code quality of my
APIWatch MERN application.

Focus on:

1. Backend automated test coverage.
2. Frontend user interaction testing.
3. Quick Check and continuous monitoring.
4. Error handling and edge cases.
5. Code readability and maintainability.
6. Unnecessary code duplication.
7. Missing integration and end-to-end tests.

Inspect the existing tests in server/tests and
e2e/smoke.mjs before recommending changes.

Identify genuine issues with specific file references.
Prioritize improvements based on their importance.

Suggest practical automated test cases without
introducing unnecessary dependencies.

Do not modify any files yet.
Provide your analysis first.
```

### Findings and decisions

The review identified a dependency between tests. Running the manual check alone failed because a previous test had supplied the owner's token. Several other cases assumed specific counts left in the database. The [integration suite](../server/tests/integration.test.js) now creates each scenario's monitors and observations explicitly. Four suites use a [shared test helper](../server/tests/helpers.js) to start and clean up disposable databases.

- **Timeouts.** The checker displayed a generic connection failure for `ETIMEDOUT`. The [network classification](../server/src/services/healthCheck.service.js) now reports Timeout.
- **Percentiles.** A synthetic histogram containing a row with zero samples returned 25 ms. The [analytics helper](../server/src/services/analytics.service.js) now returns no latency for that input. MongoDB normally returns an empty histogram when every observation failed. That case already worked.
- **Monitor policy.** The [lifecycle tests](../server/tests/quick.test.js) confirm that disabled targets are skipped and manual attempts return 409. A restricted DNS result prevents the connection. A one-time request returns 400 without storing history. An existing monitor records the blocked attempt as a failed observation, so the user can see the gap in availability. Suppressing that failure would hide it from reports.
- **Existing coverage.** Earlier work already exercised shutdown, transaction retries and pause overlap. A new process-level test also confirmed that a port conflict closes the database connection and exits with code 1. The existing cleanup path worked without forcing process termination.
- **Client and browser.** [Client tests](../client/tests/client.test.js) use Node's built-in runner. The [Chrome walkthrough](../e2e/smoke.mjs) goes through APIWatch's Quick Check endpoint, saving, scheduling, history and deletion. A [local fixture](../e2e/offline-example.mjs) supplies the example service's DNS and response. The browser still runs the Failure Lab over local HTTP. Layout and accessibility findings accumulate in a [separate helper](../e2e/audits.mjs).

### Independent verification

The following commands run from the project root after setup.

```powershell
npm.cmd test --prefix server -- tests/integration.test.js -t "makes a real manual request"
npm.cmd test
npm.cmd test --prefix server -- --sequence.shuffle --sequence.seed=20261215
npm.cmd run build
npm.cmd test --prefix e2e
```

The isolated manual check passed after the refactor. The [verification report](testing-report.md) records the server, client and browser results. Browser tests for 429 and 500 messages supply controlled error responses. They verify how those messages appear on screen. Separate server tests exercise real request limits. The browser walkthrough still follows a single sequence of user actions, so a failed interaction can stop later steps.
