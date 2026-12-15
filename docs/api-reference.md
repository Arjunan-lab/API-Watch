# HTTP API

All paths are under `/api`. Send JSON bodies under 16 KB. Success responses wrap the result in `data`. Failures contain `error.code` and `error.message`. Use `Authorization: Bearer <token>` except for authentication and readiness. UTC timestamps use ISO 8601. Monitor and incident documents expose `_id`.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | /health | Database readiness, 200 or 503 |
| POST | /auth/register | Name, email and password. Returns user and token |
| POST | /auth/login | Email and password. Returns user and token |
| GET | /settings | Preset targets with stable IDs, demo availability and allowPublicUrls |
| POST | /quick-check | Run one HTTPS GET. No saved check, monitor or incident |
| GET | /monitors | Active and paused monitors owned by the caller |
| POST | /monitors | Create a monitor due immediately |
| GET | /monitors/:id | Configuration and current status |
| PATCH | /monitors/:id | Change name, interval, timeout, slow threshold or expected status |
| DELETE | /monitors/:id | Archive and hide history |
| DELETE | /monitors/:id/permanent | Permanently delete an owned monitor with its checks, incidents and pause records in one transaction |
| PATCH | /monitors/:id/pause | Pause an enabled monitor |
| PATCH | /monitors/:id/resume | Resume and schedule an immediate check |
| POST | /monitors/:id/check | Run a real check and return the committed observation |
| GET | /monitors/:id/checks | Check history in descending order, with paging and range |
| GET | /dashboard | Current monitors, recent checks, open count, latest incidents and period analytics |
| GET | /incidents | Paged incidents. Filter by status (open or resolved) and monitorId |
| GET | /incidents/:id | Incident timeline and symptom |
| GET | /analytics | Metrics, UTC buckets and recent successful samples |
| GET / PATCH | /lab | Read or change this user's simulator mode when enabled |

## Examples

Use a password of at least 8 characters and at most 72 UTF-8 bytes. An account registration body has fields `name`, `email`, `password`. Sign-in uses just the last two fields.

Send this body to `POST /api/quick-check` for a single observation. Only `url` is required. The other fields below show their defaults.

```json
{
  "url": "https://discovery.googleapis.com/discovery/v1/apis",
  "expectedStatus": 200,
  "timeoutMs": 5000,
  "slowThresholdMs": 1000
}
```

The result includes the normalized URL, effective settings, `status` (operational, degraded or failed), `statusCode` (null without HTTP headers), `latencyMs`, `checkedAt`, `ok`, `slow` and `errorType`. The optional GitHub indicator is separate. `existingMonitorId` identifies a matching unarchived monitor owned by this account, otherwise it is null. An observed failure still returns APIWatch HTTP 200. Validation and restricted destinations return 400. The limit is ten quick requests per minute per IP and one concurrent quick request per account.

To start monitoring, send a new request to `POST /api/monitors` with a name and either `url` or a preset `targetId`. Do not copy result fields into this request. The API interval defaults to 60 seconds. The Quick Check save form starts at 300 seconds.

```json
{
  "name": "Google API Discovery",
  "url": "https://discovery.googleapis.com/discovery/v1/apis",
  "interval": 300
}
```

Public URLs must use HTTPS, a public IPv4-resolvable DNS name and the standard port. The limit is 2,048 characters. Omit credentials, secrets and fragments. The URL is stored with each monitor. Active or paused duplicates submitted by URL return 409. With `allowPublicUrls` disabled, only exact HTTPS presets work in Quick Check and URL creation. Select the lab by its preset ID.

A lab monitor can be created with this body. Only the name and targetId are required.

```json
{
  "name": "Checkout health",
  "targetId": "lab",
  "interval": 60,
  "timeoutMs": 5000,
  "slowThresholdMs": 1000,
  "expectedStatus": 200
}
```

The interval is 60–3600 seconds. Timeout is 1000–10000 ms and the slow threshold is a positive integer below it. Expected status is 100–599 excluding redirects. The method is GET. Use a new monitor for a different endpoint to preserve the meaning of older observations.

Send `{"mode":"error"}` to PATCH /lab. Available modes are `healthy`, `slow`, `error`, `timeout` and `unavailable`. The timeout mode waits 6.5 seconds. A custom timeout longer than that can succeed.

## Reports and errors

For the exact [GitHub status endpoint](https://www.githubstatus.com/api), `lastGithubIndicator` on the monitor and `githubIndicator` on each check can carry `none`, `minor`, `major` or `critical`. A missing or null field means no valid report was available. HTTP availability is tracked independently.

- Use `?hours=24` or a UTC range such as `?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z`. The maximum span is 30 days. Dashboard and analytics default to 24 hours, history to 30 days. The optional `monitorId` filters reports.
- Paged endpoints accept `page` from 1 and `limit` from 1 to 100. The default size is 50. The payload contains items, total, page and limit.
- Bad input returns 400, missing or expired credentials 401, inaccessible resources 404, conflicts or busy checks 409, oversized requests 413, rate limits 429, unexpected errors 500 and readiness failures 503.
- Authentication allows 20 requests per IP in 15 minutes. The overall API limit is 300 per IP per minute. Allow two seconds after a manual check completes before starting another on the same monitor. A failed HTTP observation still returns a successful API response if it was saved.
- If a saved hostname later resolves to a restricted address, the checker blocks the connection and stores a failed observation with `errorType` set to `Destination blocked` and no HTTP status from the target. If the operator removes a preset or disables custom URLs, the scheduler skips the affected monitors and manual checks return 409.
