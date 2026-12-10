# API status

Sensitive account and billing endpoints use `Cache-Control: no-store`; Auth.js manages its own session-cookie controls.

## `GET /api/costs`

Requires a valid organization membership. Returns persisted daily service-cost rows and decimal-string aggregates for the requested period and metric. If the account is connected but no sync exists, it returns `status: sync_required` with empty data. When multiple currencies are present, it returns 409 and requires a single `accountId` filter.

## `POST /api/aws/verify`

Requires Owner/Admin membership and a matching pending External ID challenge. It calls `verifyAwsRole` server-side and marks the account active only after STS identity and Cost Explorer permission checks succeed.

## AI assistant

- `POST /api/ai/chat` — organization-member access, rate-limited. Requires active accounts with successful current/comparison-period syncs. Bedrock explains server-calculated cost facts; numerical financial values are returned separately from the model narrative. Requires `BEDROCK_MODEL_ID` and runtime `bedrock:InvokeModel` permission. The request body accepts `organizationId`, `question`, and optional `accountId`, `start`, `end`, and `metric`.

## Server-side billing library

`lib/cost-explorer.ts` exports `CostQuerySchema` and `getCostAndUsage(credentials, query)`. It supports daily/monthly granularity, service/region/usage type/linked account grouping, four Cost Explorer cost metrics, date validation, a 366-day request ceiling, and AWS pagination. It accepts only short-lived credentials returned by the server-side STS role assumption flow. Do not call it from browser code or accept credentials from a client request.

The authenticated connection lifecycle and on-demand Cost Explorer persistence are implemented. Scheduled synchronization and CUR/Data Exports adapters remain unimplemented.

## Authentication and organizations

- `POST /api/auth/register` — create a local account. Passwords must be at least 12 characters, include uppercase, lowercase, and numeric characters, and fit within bcrypt’s 72-byte input limit.
- `/api/auth/[...nextauth]` — Auth.js session and credential sign-in endpoints.
- `GET /api/organizations` — list only the signed-in user's memberships.
- `POST /api/organizations` — create a workspace and OWNER membership atomically.

## AWS account lifecycle

- `POST /api/aws/connections` — Owner/Admin only; creates a tenant-scoped pending connection and one-time External ID challenge (24-hour expiry).
- `GET /api/aws/connections?organizationId=…` — list account metadata for organization members.
- `DELETE /api/aws/connections` — Owner/Admin only; revoke a connection.
- `POST /api/aws/verify` — Owner/Admin only; validates the pending challenge and performs STS AssumeRole plus a Cost Explorer read.
- `POST /api/aws/sync` — Owner/Admin/Analyst only; assumes the verified role, retrieves paginated daily service costs for a validated period, and atomically replaces that period in `CostRecord`. Without explicit dates it covers the previous UTC month and current month-to-date.
- `GET /api/costs?organizationId=…` — membership-protected. Returns stored daily service costs, decimal-string totals, and service aggregates for the requested date range and metric.

Every organization endpoint checks the current Auth.js session and persisted membership. AWS connection challenge and verification routes are server-only and do not return temporary AWS credentials.

## GET /api/analytics

Returns analytics derived only from persisted Cost Explorer records. Requires an authenticated organization membership. Optional query parameters: `accountId` (12-digit AWS account ID) and `metric` (`UnblendedCost`, `BlendedCost`, `AmortizedCost`, or `NetAmortizedCost`).

The response includes:
- Service spending anomalies evaluated against up to 28 calendar days of prior observed history. Alerts require a successful sync covering the prior 28-day window for every selected account, at least 14 prior observations for a service, and a material increase; missing dates are not silently interpreted as zero for anomaly detection.
- A month-end projection only when every selected active account has a successful sync covering the current month and at least three calendar days are available. The forecast uses observed month-to-date daily totals, including zero-spend dates within a complete sync, and reports a volatility interval.

Analytics are estimates, not guarantees. A missing forecast indicates insufficient synchronization coverage or history; it is not a zero-cost forecast.

### `GET /api/reports/export`

Exports persisted Cost Explorer service-level records as a CSV attachment. Requires an authenticated organization membership. Query parameters: `organizationId` (required), `start` and `end` (`YYYY-MM-DD`, end-exclusive; default current month to tomorrow), `metric` (`UnblendedCost`, `BlendedCost`, `AmortizedCost`, or `NetAmortizedCost`), and optional 12-digit `accountId`. The query is scoped to active AWS accounts belonging to the authorized organization. The export is capped at 50,000 rows, includes UTC period boundaries, account ID, service, metric, amount, and currency, and neutralizes spreadsheet formula prefixes. It reads stored records only and does not call AWS.

### `GET /api/recommendations`

Returns read-only cost investigation opportunities derived from persisted Cost Explorer service totals. Requires `organizationId`; accepts optional `accountId` (12 digits) and `metric` (defaults to `UnblendedCost`). Compares the current month-to-date against the same elapsed number of days in the previous month (clamped to that month's length). It returns no recommendations until every selected active account has successful sync coverage for both periods. Billing-only signals never claim a resource is idle, never estimate savings, and never perform infrastructure changes; utilization-dependent checks require additional telemetry such as CloudWatch.

### Cost Explorer dimensions

`POST /api/aws/sync` accepts an optional `groupBy` value: `SERVICE` (default), `REGION`, `USAGE_TYPE`, or `LINKED_ACCOUNT`. Each dimension is persisted independently for each account, date, and cost metric. Re-syncing a dimension replaces only that dimension's rows for the selected period; it does not overwrite service data.

`GET /api/costs` accepts the same optional `groupBy` query parameter and returns `totalsByDimension` alongside the daily series. Sync coverage is checked against the requested dimension, so a region sync cannot be mistaken for a complete service sync.

`GET /api/costs` and `GET /api/reports/export` also accept an optional `dimension` substring filter (maximum 100 characters), applied case-insensitively to the selected dimension values. This filters within the selected grouping; it is not a cross-dimension join.


## EC2 CloudWatch utilization evidence

`GET /api/optimization/ec2?organizationId=…&accountId=123456789012&region=us-east-1` performs an authenticated, tenant-scoped, on-demand read-only inspection. The account must be ACTIVE and the caller must be a member of the organization. CloudBill assumes the stored customer role, lists running instances in the requested region, and reads hourly `AWS/EC2` CPU, network-in/out, EBS read/write, and status-check metrics for the previous 14 days. The request is rate-limited to four checks per user/account per 15 minutes and scans at most 25 instances.

A result is marked `investigate_low_cpu` only when at least 168 hourly datapoints are present, mean hourly CPU is at most 10%, and the maximum observed hourly CPU is at most 40%. Otherwise the result is `no_conclusion`, including when telemetry is sparse. Network and EBS byte sums are averaged across observed hourly datapoints and converted to MiB/hour; missing metrics are returned as unavailable, not zero. The endpoint returns limitations with every successful response. It does not store metric samples, estimate savings, or change AWS resources. If the customer has configured the CloudWatch Agent to publish `CWAgent` `mem_used_percent` and `disk_used_percent` with an `InstanceId` dimension, the endpoint discovers those series with `cloudwatch:ListMetrics` and reads them with `cloudwatch:GetMetricStatistics`. It examines at most three memory dimension series and 10 filesystem series per instance, reporting the highest average/peak series values. Missing agent metrics remain unavailable. Required customer-role permissions are `ec2:DescribeInstances`, `cloudwatch:GetMetricStatistics`, and `cloudwatch:ListMetrics`; see `AWS_SETUP.md`.

## RDS CloudWatch utilization evidence

`GET /api/optimization/rds?organizationId=…&accountId=123456789012&region=us-east-1` performs a tenant-authorized, rate-limited, on-demand RDS inspection using the selected active AWS account's assumed role. It describes at most 25 DB instances and reads hourly `AWS/RDS` CPU, database connections, free storage, freeable memory, read/write IOPS, and read/write latency over the prior 14 days. It returns compact evidence and limitations, persists only a completion/failure audit event, and never changes customer resources. Required optional customer-role permissions are `rds:DescribeDBInstances` and `cloudwatch:GetMetricStatistics`.

An instance receives `review_low_activity` only with at least 168 CPU and connection datapoints, average CPU ≤10%, peak CPU ≤40%, average connections ≤5, and peak connections ≤20. Otherwise it receives `no_conclusion`. This classification is an investigation lead, not a claim that the database is unused or safe to resize. Missing metric series remain null. See `AWS_SETUP.md` for the optional IAM policy.


### AWS SDK retry behavior

The EC2, RDS, and CloudWatch SDK clients use four total attempts with the AWS SDK standard retry strategy. Retryable throttling and transient service failures are handled by the SDK; non-retryable authorization or validation errors are surfaced as failed inspections. Adapter tests mock service responses and verify retry configuration, but do not emulate the SDK's internal retry middleware.

### Tenant authorization and isolation

AWS account unique lookups use the organization/account composite key. Billing and export queries must filter through an active AWS account whose `organizationId` equals the authorized membership organization; optional account filters are applied inside that same tenant predicate. Shared query builders live in `lib/tenant-scope.ts` and are covered by `tests/tenant-scope.test.ts`.

Organization-scoped API handlers resolve the signed-in user from the server session and verify a persisted `(userId, organizationId)` membership before querying tenant data. Client-supplied organization IDs are selectors only, never proof of access. AWS account lookups and billing queries must additionally constrain the account through the authorized organization. Mutating AWS connection operations require OWNER or ADMIN membership. `tests/tenant-isolation.test.ts` covers identity/tenant mismatch and the separation between billing-read and administrative permissions.

### API regression coverage

The Vitest API route suites exercise authorization-denied paths and verify that AWS account challenge, verification, revocation, billing retrieval, and CSV export queries use the organization returned by the authorization layer. Billing and export tests also assert active-account and optional AWS-account filters. Run with `npm test` after installing dependencies; tests use mocked persistence and AWS adapters and do not require live AWS credentials or a database.

## Registration and workspace onboarding tests

`tests/auth-onboarding-api.test.ts` exercises registration validation, email normalization, password hashing, duplicate-account handling, rate limiting, authenticated workspace creation, atomic OWNER membership/audit creation, and user-scoped organization listing. These tests mock Prisma, password hashing, and rate-limit boundaries; they are regression tests for route behavior, not a substitute for a deployed database/authentication integration test.

### Password recovery

- `POST /api/auth/password-reset/request` accepts `{ "email": "..." }`, applies IP and email rate limits, and returns a non-enumerating response when delivery is configured.
- `POST /api/auth/password-reset/confirm` accepts `{ "token": "...", "password": "..." }`; it validates the token and password, updates the password, and deletes all outstanding reset tokens for the account.
- Reset tokens are single-use, expire after 30 minutes, and are stored only as SHA-256 hashes. A password change invalidates previously issued JWT sessions on their next session check.
