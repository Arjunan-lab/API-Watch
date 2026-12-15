# Architecture

APIWatch runs as a single Node process with a browser client, Express API, scheduler and optional loopback simulator. An independent MongoDB replica set stores user and monitoring records. The local launcher starts one disk-backed member. The test runner starts a separate temporary member.

```mermaid
flowchart LR
  R[React and TanStack Query] -->|JWT| A[Express]
  A -->|CRUD| D[(MongoDB replica set)]
  A -->|Quick or manual| L[Lock and capacity check]
  S[Scheduler] -->|Due monitors| L
  L --> F[HTTP GET]
  F --> T[Validated HTTPS endpoint]
  F --> B[Local Failure Lab]
  F -->|Quick result only| A
  F -->|Saved monitor| U[Classify and transition]
  U -->|Atomic write| D
  S -->|Read next due| D
  D -->|Reports| A
```

## One-time checks and URL policy

Quick Check requires a signed-in user. The server normalizes the URL and identifies any matching preset. Trusted local mode accepts other public HTTPS URLs. A per-account lock and the shared five-request cap protect the checker. The result goes straight back to the caller with an optional link to the caller's own existing monitor. No check, incident, counter or due date is written.

Saving is a separate request. The server validates the URL again and checks DNS before creating a monitor. The server derives the target ID from the normalized URL and marks custom URLs separately from presets. It never adds a private user's URL to the shared catalog. Disabling custom URLs removes them from the due query and denies manual checks. Existing preset monitors without the custom flag keep their original behavior.

## One saved observation

1. A single scan reads up to 50 enabled, non-archived monitors in due-time order. Up to five workers take the next ID as capacity becomes available. The next scan starts five seconds after this one finishes. A new monitor outside the current set waits for the next scan. Manual requests bypass the due time and share the lock and capacity checks.
2. An in-process reservation precedes the first asynchronous operation. No two checks or edits run for one monitor at once. Capacity is five requests. A separate owner lock serializes creates for the ten-monitor limit. The design requires one backend instance.
3. Compare the saved endpoint and ID with the configured preset or revalidate the custom URL and its hash. Each HTTPS connection, including a quick check, uses a fresh DNS lookup that rejects mixed private and public IPv4 answers. The socket receives the vetted address while preserving the TLS hostname. The only HTTP target is the fixed local simulator, enabled separately. Redirects fail. Elapsed time ends at response headers. Only the exact GitHub status endpoint gets a JSON reader, limited to 16 KiB and the request deadline. It retains only an allowed status indicator. Other bodies are cancelled and no raw body is stored.
4. A matching status is a success even above the slow threshold. One or two failures mark the monitor unstable. The third opens one incident with separate first-observation and confirmation times. A subsequent failure increments its count. One success marks recovery in progress. Two consecutive successes resolve the incident. A new failure during recovery resets that streak.
5. Reread the monitor and open incident inside the transaction. Write the monitor first so concurrent attempts contend on the same record. The monitor, check and incident commit together. A unique run ID protects retries and a partial unique index prevents concurrent open incidents per monitor. The application retries recognized temporary errors up to twice, after 100 and 200 ms. MongoDB can also retry within a transaction attempt. Validation and duplicate key errors stop the application retry loop. A thrown scheduled job triggers a 15-second in-memory cooldown and its worker retires for that scan. Saved HTTP failures follow the normal interval.
6. Compute the next due time from completion. The browser refreshes independently. If the backend was off, it performs one due check on restart and does not invent missed observations.

## Incident consistency

An open incident takes precedence if its monitor has lost the open flag. When a flag points to a missing record, the service checks the retained observations from the recorded failure start. It looks for the first two unstable failures and the third failure marked down. It uses the third failure's timestamp and error type, counts the retained failures and takes the last failure time from the same period. The replacement incident gets a new ID. The current observation is applied in the same transaction, including when it confirms recovery.

If the original sequence cannot be verified or a matching resolved incident already exists, the service logs a warning and starts a new sequence with the current check. Checks older than the retention window may be unavailable. Pause retains the original outage start. Resume resets the recovery count, so two fresh successes are required.

## Storage and limits

- A normalized unique email identifies a user. bcrypt hashes use cost 12. One-hour HS256 bearer tokens stay in browser memory. Reloading or signing out clears access in that browser. Tokens have no server-side revocation list.
- Monitors keep settings, streaks, due time, and last observation. Pause retains any open incident. Resume starts a fresh confirmation sequence. Archive stops future checks and hides related records without claiming recovery.
- Check results have a 30-day TTL. Incidents persist separately. Pause intervals record time excluded from monitoring. Completed pause intervals expire after 30 days.
- History uses a compound index on monitor ID, descending check time and descending document ID to keep ties stable. A separate index on monitor ID, success, check time and latency supports the successful latency histogram. Startup creates missing indexes and leaves existing indexes in place.
- Availability uses all completed scheduled and manual checks on saved monitors. Quick Check is excluded. Failed and missing requests are distinct. Only matching responses contribute to average and nearest-rank P95 latency. MTTR uses incidents confirmed within the requested window that have resolved, measured from first failure to confirmed recovery.
- UTC buckets are one minute for up to one hour, hourly through 48 hours and daily thereafter. The edges are partial. The service clips pauses to the report window and each monitor's lifetime, counts overlapping intervals once per monitor and splits them at bucket boundaries. Paused time sums across monitors. An empty window counts an active monitor with no observation in a bucket long enough for its current interval. It estimates coverage. Changing an interval also changes this estimate for history.
- The short-history view plots the latest 30 successful observations in sequence. Bucket averages leave gaps for periods without successes. No samples produce null metrics.

## Boundaries

The local database and simulator trust the local computer. Keep both bound to loopback. A deployed service needs its own secret, TLS, database authentication, restricted outbound network access, backups and an always-on process. No infrastructure firewall is provisioned here. Public registration, in-memory rate limits, a single location and per-process locking make this a development MVP. Scaling the backend requires shared leases and rate-limit storage. Domain verification, external alerts and multi-region checks remain future work.
