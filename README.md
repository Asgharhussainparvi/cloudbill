# CloudBill

**Understand Your AWS Spending. Optimize Every Dollar.**

CloudBill is a multi-tenant AWS FinOps SaaS foundation. This greenfield starter includes a polished responsive dashboard shell, tenant-aware PostgreSQL/Prisma schema, deterministic billing utilities, validated server-side AWS role verification foundation, and documentation. It intentionally does not fabricate billing numbers or claim a live AWS connection before one has been configured and verified.

## Current implementation status

- [x] Responsive dashboard shell and empty/synchronization states
- [x] PostgreSQL schema for users, organizations, RBAC memberships, AWS accounts, sync runs, cost records, and audit events
- [x] Deterministic cost aggregation, period comparison, simple anomaly thresholding, and linear month projection utilities
- [x] Zod validation for AWS account ID, role ARN, and External ID
- [x] Server-side AWS STS AssumeRole verification foundation and account identity check
- [x] Automated unit tests for core billing calculations
- [x] Auth.js credentials authentication, secure password hashing, signed sessions, and enforced organization membership checks
- [x] Persisted External ID challenge lifecycle with SHA-256 verification and AES-256-GCM encrypted storage
- [x] AWS account management screen for connection challenge, verification, status, revocation, and sync
- [x] Authenticated on-demand Cost Explorer sync with pagination, tenant-scoped persistence, and decimal-safe aggregation
- [ ] Scheduled Cost Explorer sync worker and CUR/Data Exports ingestion
- [x] Bedrock-backed billing explanations with server-calculated facts and numeric-claim validation
- [x] On-demand CloudWatch EC2 CPU, network, EBS I/O, status-check, and optional CloudWatch Agent memory/filesystem evidence (limited to a selected region, 25 running instances, and read-only investigation flags)
- [ ] Memory/disk/network-aware rightsizing, predictive anomaly/forecast models
- [ ] Complete Cost Explorer filters, reporting exports, team workflows, and end-to-end tests

Authentication, membership authorization, and the AWS connection challenge/verification API are now implemented. The complete SaaS is still not production-ready: scheduled billing synchronization, email verification, MFA, and several workflows remain release gates. See `AWS_SETUP.md` and `ARCHITECTURE.md`.

## Requirements

- Node.js 20+
- PostgreSQL 15+
- An AWS account for live integration (not needed for unit tests)

## Run locally

```bash
cp .env.example .env
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

Open http://localhost:3000. The dashboard displays connection-needed states until a verified account and real billing synchronization exist.

## Quality checks

Unit/integration tests are authored but were not executable in this environment because package installation could not complete (the npm registry request timed out). Run the checks below after dependencies are installed; a successful typecheck, test run, or production build has not yet been established.

```bash
npm run typecheck
npm test
npm run build
```

## Security principles

Never put AWS credentials in browser code. Prefer cross-account IAM roles with unique External IDs and short-lived STS sessions. Use read-only permissions. Treat all billing/resource metadata as untrusted. Scope every database query by the authenticated organization. Do not represent potential savings as realized savings.

## Added billing integration foundations

- `lib/cost-explorer.ts` implements validated Cost Explorer reads with pagination and explicit cost metric labels (`UnblendedCost`, `BlendedCost`, `AmortizedCost`, `NetAmortizedCost`).
- `lib/aws.ts` separates STS role assumption from Cost Explorer permission verification and keeps temporary credentials in server memory only.
- `lib/recommendations.ts` generates cost-backed investigation tasks. It never claims that billing alone proves idleness or calculates unsupported savings.
- `GET /api/costs` requires organization membership and returns only persisted billing records. `POST /api/aws/verify` requires Owner/Admin membership and validates the one-time External ID challenge before contacting AWS; `POST /api/aws/sync` retrieves and persists actual daily service costs.
- Additional tests cover Cost Explorer query validation and evidence-based recommendation behavior.

The default billing sync covers the previous UTC month and current month-to-date, with an exclusive end date. The 366-day Cost Explorer query ceiling is an application guardrail, not an AWS service limit. Cost Explorer dates use an inclusive start and exclusive end.

## Authentication and tenant onboarding

Phase 3 now includes Auth.js v5 credentials authentication, bcrypt password hashing, an eight-hour JWT session, account registration, workspace creation, database-backed request throttling, and membership-based organization authorization. The first member creating a workspace is assigned `OWNER`. External ID challenges expire after 24 hours. The dashboard route requires a valid session and redirects users without a workspace to onboarding.

Before starting, configure `AUTH_SECRET`, `APP_ENCRYPTION_KEY` (base64-encoded 32 random bytes), and `DATABASE_URL`. Apply the committed initial migration and generate Prisma Client:

```bash
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

Create an account at `/register`, sign in at `/login`, and create the first workspace at `/onboarding`. Organization and AWS account APIs resolve the signed-in user from the server session and check the persisted `Membership` row. Never trust an organization ID supplied by the browser without this membership check.

### AWS account connection API

1. `POST /api/aws/connections` with `{ "organizationId": "…", "accountId": "123456789012", "roleArn": "arn:aws:iam::123456789012:role/…" }` as an Owner/Admin. It returns a one-time External ID. Copy it immediately.
2. Configure the customer IAM role trust relationship using the returned External ID and the CloudBill platform principal described in `AWS_SETUP.md`.
3. `POST /api/aws/verify` with `{ "organizationId": "…", "accountId": "123456789012", "externalId": "…" }`. CloudBill assumes the role and makes a read-only Cost Explorer request before marking the connection active.
4. `GET /api/aws/connections?organizationId=…` lists tenant-scoped connection metadata. `DELETE /api/aws/connections` with the organization and account ID marks the connection revoked.

External IDs are stored as a SHA-256 verification hash and AES-256-GCM encrypted ciphertext; plaintext is returned only when the challenge is created. The encryption key is not stored in the database. Temporary AWS credentials are never persisted. `GET /api/costs?organizationId=…` returns persisted Cost Explorer records; `POST /api/aws/sync` performs an authenticated on-demand daily service-cost sync. A scheduled background worker is still not implemented.

### Bedrock assistant

`/ai-assistant` calls `POST /api/ai/chat`. CloudBill calculates exact period totals and service changes with Prisma Decimal; Bedrock receives only minimized billing aggregates and returns qualitative explanation text. The model response is schema-validated and rejected if it contains standalone numeric claims. Configure `BEDROCK_REGION`, `BEDROCK_MODEL_ID`, and `bedrock:InvokeModel` on the runtime IAM role. Conversation history is not persisted yet.

### Release gates still open

- Configure email verification, password reset, MFA/passkeys, and an abuse-monitoring workflow before broad public signup.
- Configure a trusted reverse proxy to overwrite `X-Real-IP`/`X-Forwarded-For`; the Postgres-backed fixed-window limiter hashes the identity and is shared across instances.
- Add organization invitations, organization switching, membership management, and a guided multi-step AWS IAM setup flow.
- Implement the scheduled Cost Explorer synchronization worker, data-source abstraction for CUR/Data Exports, and further stored billing analytics.
- Complete chat history persistence, anomaly detection, forecasting, CloudWatch evidence, report exports, and end-to-end tests.


## Analytics milestone

CloudBill now exposes `/api/analytics` for tenant-scoped anomaly detection and month-end forecasting. Both features are computed from persisted Cost Explorer data. Forecasts are withheld until all selected accounts have a successful current-month sync and at least three days of observed data. Anomaly detection is withheld until every selected account has a successful sync covering the prior 28 days; service spikes require at least 14 prior observations and a material increase. Forecasts are estimates with a volatility interval, not guaranteed bills.

### CSV billing exports

The overview's **Export CSV** action downloads stored daily service-level Cost Explorer records for the selected period and optional AWS account. Exports are tenant-authorized, end-date-exclusive, capped at 50,000 rows, and protected against spreadsheet formula injection. This export reflects the records already synchronized into CloudBill; it does not trigger a new AWS query.

### Evidence-based investigation recommendations

The Recommendations view now turns synchronized service-level cost patterns into read-only investigation tasks (for example, rising EC2, EBS, NAT Gateway, S3, or RDS spend). It compares the current month-to-date with the same elapsed days in the prior month and requires complete sync coverage for both periods across the selected accounts. Billing data alone does not prove idle capacity, so monthly savings remain unestimated and every recommendation includes a validation-oriented next step and risk note.


### Cost Explorer dimensions

Cost Explorer sync can persist SERVICE, REGION, USAGE_TYPE, and LINKED_ACCOUNT groups independently. Use the dimension selector on the AWS Accounts page to sync each view, then explore the saved data in Cost Explorer. Dimension sync coverage is tracked separately and cannot satisfy service analytics coverage. CSV export supports the selected dimension.


### Read-only EC2 utilization checks

The Recommendations view can inspect a selected connected AWS account and region using EC2 inventory and 14 days of CloudWatch CPU, network, EBS read/write, and status-check metrics. Low average/peak CPU is labeled only as an investigation lead and requires at least 168 hourly CPU datapoints. Network and EBS values are hourly sums averaged over available datapoints; unavailable data is not treated as zero. Standard EC2 metrics do not include guest memory or filesystem utilization. When the CloudWatch Agent is configured to publish `CWAgent` `mem_used_percent` and `disk_used_percent` metrics with an `InstanceId` dimension, CloudBill discovers and displays those series; missing agent metrics remain unavailable. Memory evidence summarizes up to three discovered dimension series, and disk evidence summarizes up to 10 filesystem series. The check does not claim an instance is idle, estimate savings, or modify resources. Add `ec2:DescribeInstances`, `cloudwatch:GetMetricStatistics`, and `cloudwatch:ListMetrics` to the customer role only if this optional feature is enabled; details and limitations are in `AWS_SETUP.md`.

### Read-only RDS utilization checks

The Recommendations workspace also supports on-demand RDS inspection for a selected connected account and region. It reads 14 days of hourly CPU, database connections, free storage, freeable memory, read/write IOPS, and read/write latency, capped at 25 DB instances. Low-activity labeling requires sufficient paired CPU/connection history and conservative thresholds; it is an investigation lead, not proof of idleness or guaranteed savings. Missing metrics remain unavailable, no raw telemetry is persisted, and no database resources are modified. Enable only with the optional `rds:DescribeDBInstances` and `cloudwatch:GetMetricStatistics` customer-role permissions documented in `AWS_SETUP.md`.


### AWS adapter reliability tests

EC2, RDS, and CloudWatch SDK clients explicitly use four total attempts under the AWS SDK standard retry strategy, allowing retryable throttling and transient service errors to be retried by the SDK. Mocked adapter tests cover EC2 and RDS inventory pagination, region/namespace-scoped metric requests, unavailable-metric handling, and the configured retry budget. These tests do not simulate the AWS SDK's internal retry middleware or replace live-account verification.

### Password recovery email

Password recovery uses Resend. Configure `RESEND_API_KEY`, `EMAIL_FROM` with a verified sender, and `AUTH_URL` in the deployment environment. Apply database migrations with `npm run db:deploy` before deploying. Reset links expire after 30 minutes; changing a password invalidates existing application sessions on their next Auth.js session check.
