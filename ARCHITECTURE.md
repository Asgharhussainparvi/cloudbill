# CloudBill architecture

## System shape

- **Web:** Next.js App Router, React, TypeScript strict mode, responsive dashboard.
- **API:** Next.js Node.js route handlers. AWS SDK calls and secret handling remain server-side.
- **Persistence:** PostgreSQL with Prisma. Organization membership is the authorization boundary; account and cost queries filter through the authorized organization.
- **Authentication:** Auth.js v5 Credentials provider, bcryptjs password hashes, eight-hour JWT sessions, Prisma adapter schema.
- **AWS:** Cross-account IAM role + External ID + STS AssumeRole. Cost Explorer is the current billing source; CUR/Data Exports are separate future adapters.
- **AI:** Amazon Bedrock receives server-calculated, minimized billing context. It generates qualitative explanations only; exact financial facts remain deterministic backend values.

## Core domain

`User -> Membership -> Organization -> AwsAccount -> (SyncRun, CostRecord)`. `OrgRole` is OWNER, ADMIN, ANALYST, VIEWER. A user may belong to multiple organizations. Organization switching and invitation UI are not yet implemented; the dashboard currently selects the user's earliest-created membership.

## Authentication and tenant enforcement

`/register` creates a local account after server-side Zod validation and bcrypt password hashing. `/login` uses Auth.js Credentials. The root dashboard redirects unauthenticated users to `/login` and users without a membership to `/onboarding`. The Prisma schema includes Auth.js adapter models, including the authenticator model for future passkey support.

`authorizeOrganization()` derives the user ID from the signed session and loads the exact `(userId, organizationId)` membership from PostgreSQL. API handlers must call this helper before tenant data access; never trust client-supplied roles or organization IDs on their own. The RBAC matrix is centralized in `lib/rbac.ts`. Owners/Admins can manage AWS connections; Analysts can trigger billing sync; Viewers can read billing.

## AWS connection lifecycle

1. An Owner/Admin submits a workspace ID, 12-digit AWS account ID, and matching IAM role ARN to `POST /api/aws/connections`.
2. CloudBill creates a random 256-bit External ID with a 24-hour challenge expiry. It stores a SHA-256 digest for constant-time challenge comparison and AES-256-GCM ciphertext for future server-side AssumeRole calls. Plaintext is returned only once.
3. The customer configures a read-only IAM role trust relationship using that External ID and the CloudBill runtime principal.
4. `POST /api/aws/verify` validates the authenticated membership and challenge, assumes the role, validates the account identity from the assumed-role ARN, and makes a Cost Explorer permission probe.
5. Only after both AWS checks succeed is the connection marked ACTIVE. Account status changes and audit events are persisted. Revoke marks the connection REVOKED and invalidates stored connection metadata.

`APP_ENCRYPTION_KEY` is a base64-encoded 32-byte AES-256 key. STS credentials remain in process memory only. For production, prefer envelope encryption backed by AWS KMS and define rotation/re-encryption procedures; the current AES-GCM helper is a development foundation, not a managed key lifecycle.

## Billing ingestion

`POST /api/aws/sync` is available to Owners, Admins, and Analysts. It selects an ACTIVE AWS account by the organization/account compound key, decrypts the stored External ID on the server, assumes the customer role, and queries paginated Cost Explorer data grouped by service at daily granularity. The date range is validated by the shared 366-day guardrail and the cost metric is explicit. A successful AWS read is persisted transactionally: the selected metric/date slice is replaced, a row lock prevents concurrent overlapping persistence, `SyncRun` is completed, `lastSyncedAt` is updated, and an audit event is written. Failure details returned to the browser are sanitized.

`GET /api/costs` reads only persisted rows whose related AWS account belongs to the authorized organization and is ACTIVE. Daily rows and service/overall aggregates are calculated in PostgreSQL using Decimal values; the API transmits monetary values as decimal strings. The dashboard loads actual records from this endpoint and renders daily spend/service breakdowns. Empty states are used when no sync exists.

The current sync is on-demand, not scheduled. It supports daily SERVICE grouping and does not yet ingest resource-level CUR/Data Exports, dimensions beyond service, or automated backfills. The cost endpoint is read-only and does not query AWS directly.

## Billing source abstraction

`lib/cost-explorer.ts` is the first source adapter. It validates date ranges and dimensions, queries Cost Explorer with temporary STS credentials, follows `NextPageToken`, and normalizes service/region/usage/account groupings while preserving the selected cost metric and original decimal amount string. CUR and Data Exports should be separate adapters with explicit source provenance and reconciliation rules to avoid double-counting.

## Security boundaries

1. Browser receives no AWS credentials, External ID plaintext after the one-time challenge, Bedrock keys, or role session tokens.
2. AWS roles are read-only and use unique External IDs; no root credentials or long-lived customer access keys are requested.
3. STS credentials remain in process memory only and are short-lived. Never log them.
4. Validate the assumed role account identity before any billing query.
5. Encrypt sensitive metadata; use KMS envelope encryption and key rotation for production.
6. Enforce tenant scope through the authenticated membership helper and add negative cross-tenant integration tests.
7. PostgreSQL-backed fixed-window rate limits protect registration, login, workspace creation, AWS challenge, verification, and sync endpoints. Configure the reverse proxy to overwrite `X-Real-IP`/`X-Forwarded-For`.
8. Security headers are configured in `next.config.ts`; HSTS is enabled only in production.
9. Audit events omit credentials and External ID plaintext.

## Recommendation evidence policy

Cost-only recommendations are classified as investigations. Estimated savings remain null until resource-level utilization and pricing evidence are available. EC2 rightsizing, idle resource claims, and automated infrastructure changes are not inferred from billing totals. The app does not automatically stop, delete, resize, or modify customer resources.

## Current gaps and release gates

- Scheduled billing sync, CUR/Data Exports ingestion, resource-level analysis, broader Cost Explorer dimensions/filters, and historical backfills.
- Email verification, password reset, MFA/passkeys, organization invitations/switching, membership administration, and a complete AWS connection wizard UI.
- Persistent AI chat history, anomaly baselines, forecasting, CloudWatch utilization evidence, PDF/CSV reports, and full Cost Explorer UX.
- Negative cross-tenant integration tests, end-to-end tests, production build, dependency audit, CI/CD, and a managed secret/key-rotation plan.

The repository is a development MVP, not a production SaaS release. No live AWS account connection or sync is claimed until configured and run in a customer's AWS environment.


## Bedrock billing assistant (Phase 5 initial slice)

`POST /api/ai/chat` is membership-protected and rate-limited. It requires active AWS accounts with successful sync coverage for the selected and comparison periods. CloudBill calculates current/previous totals, period deltas, and service-level changes with Prisma Decimal before calling Bedrock. The model receives only that minimized aggregate context and the user's question. Its JSON response is schema-validated and rejected if it contains standalone numeric claims; exact amounts and percentages are returned separately from deterministic backend calculations. The system prompt treats user text and AWS labels as untrusted data and forbids idle-resource or guaranteed-savings claims from billing-only evidence.

The `/ai-assistant` page shows the model explanation alongside the exact financial facts. Conversation turns are currently held only in browser memory; persistent chat history, retrieval from CUR/resource metadata, and CloudWatch-backed evidence are not implemented. Configure `BEDROCK_REGION`, `BEDROCK_MODEL_ID`, and the runtime's Bedrock invocation IAM permission to enable this feature.

## Cost analytics: anomalies and forecasts

`GET /api/analytics` is tenant-authorized and reads only persisted Cost Explorer records. It never synthesizes billing values. Service anomaly detection uses a rolling 28-calendar-day lookback, requires at least 14 prior observations per service, and applies a robust median/MAD threshold plus a minimum absolute increase. The endpoint withholds anomaly results until every selected active account has a successful sync covering the full lookback window.

Month-end forecasting is a deterministic month-to-date daily-average projection with a volatility interval. The API fills dates with zero only after verifying a successful sync that covers the current month for every selected account. At least three elapsed calendar days are required. The projection is explicitly an estimate and is not represented as a guaranteed bill.

## Read-only cost recommendations

`GET /api/recommendations` compares current month-to-date service charges with the same elapsed days in the previous month. It requires successful sync coverage for both comparison windows across every selected active AWS account. `lib/recommendations.ts` converts billing signals into investigation tasks, not resource-state claims: estimated savings remain null, and next steps call for inventory/telemetry validation (for example, CloudWatch for EC2). No infrastructure mutation APIs are called.

## Billing CSV exports

`GET /api/reports/export` streams tenant-scoped persisted Cost Explorer service rows as CSV. It validates the date window and metric, optionally narrows to one active account, caps output at 50,000 rows, and neutralizes spreadsheet formula prefixes. Export is read-only and does not initiate an AWS synchronization.


## Cost Explorer dimension persistence

Cost Explorer syncs are tracked independently by `groupBy` (`SERVICE`, `REGION`, `USAGE_TYPE`, or `LINKED_ACCOUNT`). `CostRecord.dimensionType` and `dimensionValue` preserve each grouping without conflating it with service spend. The dimension-specific unique key prevents linked-account and other dimension values from colliding. The costs API filters by the requested dimension, while forecast, anomaly, AI, and recommendation workflows explicitly consume SERVICE rows only. CSV exports follow the selected dimension. Apply the `20261208190000_cost_explorer_dimensions` migration before deploying this version.


## CloudWatch utilization evidence

The optional EC2 inspection path reuses the encrypted per-account External ID and the existing STS AssumeRole helper. It is tenant-authorized and rate-limited, then uses the assumed credentials to call EC2 `DescribeInstances` and CloudWatch `GetMetricStatistics` in one explicitly selected region. Work is bounded to 25 running instances with four concurrent per-instance inspections; each inspection reads six standard EC2 metric series. Only a compact audit event is persisted; resource names and raw metric datapoints remain response-only. A pure classifier requires at least 168 hourly samples across the 14-day lookback, average CPU ≤10%, and maximum hourly CPU ≤40% before returning an investigation flag. This is not a complete rightsizing signal and never triggers resource changes.


### Expanded EC2 telemetry evidence

The on-demand EC2 inspection reads standard `AWS/EC2` CloudWatch metrics for CPU, NetworkIn/NetworkOut, EBSReadBytes/EBSWriteBytes, and StatusCheckFailed over a 14-day hourly window. It caps inventory at 25 running instances and limits concurrent instance inspections. Byte sums are converted to MiB per observed hour; missing metric series are null, not zero. Only CPU is currently used for the low-utilization investigation classification, with at least 168 hourly observations. Optional guest memory and filesystem evidence is discovered from `CWAgent` `mem_used_percent` and `disk_used_percent` metrics when the customer has configured the agent to publish an `InstanceId` dimension. Discovery uses `ListMetrics`; at most 10 disk series per instance are read. Missing agent series remain null, and these metrics do not change the CPU-only investigation classifier.

## Read-only RDS telemetry

`lib/rds.ts` provides an on-demand, region-scoped RDS inventory and CloudWatch evidence path using the existing STS AssumeRole credentials. The API checks organization membership and active account ownership, rate-limits requests, caps the inventory at 25 DB instances, and stores only a compact audit event. The 14-day hourly evidence includes CPU, database connections, free storage, freeable memory, read/write IOPS, and read/write latency. The pure `lib/rds-analysis.ts` classifier requires at least 168 observations for both CPU and connection metrics plus conservative average/peak thresholds before returning `review_low_activity`. Missing metrics are null; no resource mutation or savings estimate is made. Engine-specific metric availability and application demand remain limitations.


### AWS adapter retry and test coverage

EC2, RDS, and CloudWatch clients set `maxAttempts: 4`, retaining the AWS SDK standard retry behavior for retryable throttling and transient failures. Adapter-level mocked tests exercise inventory pagination, metric namespace/dimension construction, sparse telemetry, and retry configuration without credentials. SDK middleware retry timing and actual IAM behavior still require AWS integration verification.

### Tenant isolation checks


Prisma filters for AWS account lookup, active account listing, and cost-record tenant scoping are centralized in `lib/tenant-scope.ts`. API routes should use these builders rather than assembling relation filters independently. Regression tests assert organization, active-status, and optional AWS-account constraints.

The authorization layer rejects missing identities and any mismatch between the authenticated user, persisted membership, and requested organization. Resource-level queries must retain organization scoping through their account relation; callers must not fetch a resource by globally unique identifier and assume membership grants access. AWS connection mutations use OWNER/ADMIN role gates, while billing views remain read-only for all four organization roles.

### API route security regression tests

Route-level tests mock the authorization, Prisma, rate-limit, and AWS boundaries. They verify denied requests stop before persistence access and that permitted AWS/billing/export queries remain scoped to the authorized organization and active AWS accounts. These are deterministic regression tests, not substitutes for staging tests against a real PostgreSQL database and AWS role.

### Account and workspace onboarding

Registration accepts validated name/email/password input, normalizes email to lowercase, hashes passwords before persistence, and rate-limits by request identity. Workspace creation requires an authenticated session and writes the organization, creator's OWNER membership, and audit event in one database transaction. Organization listing is always scoped by the authenticated user ID; client-supplied user identifiers are not accepted as an authorization source.
