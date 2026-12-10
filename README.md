# CloudBill

**AWS Cloud Cost Intelligence & Optimization Platform**

> Understand cloud spending. Detect anomalies. Optimize with confidence.

CloudBill is a multi-tenant FinOps application that helps teams inspect AWS costs, understand spending changes, and investigate potential optimization opportunities. It connects to customer AWS accounts through read-only cross-account IAM roles, retrieves billing data through AWS Cost Explorer, and keeps AWS credentials on the server side.

CloudBill is an **MVP / development project**, not a production-ready managed SaaS. It does not automatically change customer infrastructure, and it does not claim savings from billing data alone.

## What is implemented

- **Multi-tenant foundation:** PostgreSQL + Prisma data model for users, organizations, memberships, AWS accounts, billing records, sync runs, and audit events.
- **Authentication and authorization:** Auth.js credentials sign-in, password hashing, registration, organization onboarding, role-based membership checks, rate limiting, and password recovery.
- **AWS account connection:** one-time External ID challenge, encrypted External ID storage, STS AssumeRole verification, AWS account identity check, connection revocation, and audit events.
- **Billing ingestion:** authenticated, on-demand AWS Cost Explorer sync with pagination and persisted daily cost data.
- **Cost analysis:** tenant-scoped cost APIs, service/region/usage-type/linked-account dimensions, anomaly detection, month-end projection, and CSV exports.
- **Evidence-led investigations:** cost-pattern recommendations are investigation tasks; estimated savings remain unset unless stronger resource-level evidence exists.
- **Utilization inspection:** optional, on-demand read-only EC2 and RDS CloudWatch checks. EC2 checks can include CloudWatch Agent memory/filesystem metrics when configured.
- **AI explanations:** optional Amazon Bedrock assistant that receives minimized billing aggregates; exact financial values are calculated by the application, not invented by the model.
- **Security-oriented defaults:** server-side AWS calls, short-lived STS credentials, tenant-scoped data access, no-store responses for sensitive APIs, rate limits, and formula-safe CSV output.

## Current limitations

This repository should be presented as an MVP. The following are not implemented or not complete:

- Scheduled/background billing synchronization.
- Cost and Usage Reports (CUR) / Data Exports ingestion.
- Full resource-level cost attribution and broad rightsizing automation.
- Automated infrastructure changes (CloudBill is read-only).
- Persistent AI conversation history.
- Complete organization invitations, switching, and membership administration.
- Full end-to-end production validation and a managed production key-rotation lifecycle.
- A hosted live demo is not included in this source archive.

An anomaly or forecast is shown only when the relevant synchronized data coverage is available. Cost-only recommendations are prompts to investigate, not proof that a resource is idle or that a particular amount can be saved.

## Technology

- Next.js 15 App Router, React 19, TypeScript
- Auth.js v5, Prisma 6, PostgreSQL
- AWS SDK for JavaScript: STS, Cost Explorer, CloudWatch, EC2, RDS, Bedrock Runtime
- Zod, Vitest, ESLint

## Architecture at a glance

1. A user signs in and is authorized through a persisted organization membership.
2. An Owner/Admin registers an AWS account and receives a one-time External ID challenge.
3. The customer configures a read-only IAM role trust policy using that External ID.
4. CloudBill assumes the role server-side through AWS STS and verifies the target account identity and Cost Explorer access.
5. An authorized user starts an on-demand Cost Explorer sync. CloudBill persists normalized daily billing rows under the authorized organization.
6. Dashboard analytics and investigation recommendations use stored billing records. Optional CloudWatch checks add utilization evidence.
7. If configured, Amazon Bedrock receives minimized, server-calculated billing aggregates and produces qualitative explanations.

See [ARCHITECTURE.md](ARCHITECTURE.md), [AWS_SETUP.md](AWS_SETUP.md), and [API.md](API.md).

## Requirements

- Node.js 20 or newer
- PostgreSQL 15 or newer
- AWS account and read-only customer IAM role for live AWS integration
- Optional: Amazon Bedrock model access
- Optional: Resend account and verified sender domain for password recovery email

## Run locally

```bash
git clone <your-repository-url>
cd cloudbill
cp .env.example .env
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Set `DATABASE_URL`, `AUTH_SECRET`, and `APP_ENCRYPTION_KEY` before running. `APP_ENCRYPTION_KEY` must be a base64-encoded 32-byte key. For local development, generate values with:

```bash
openssl rand -base64 32
openssl rand -base64 32
```

Use the first output for `APP_ENCRYPTION_KEY` and the second for `AUTH_SECRET`. Never commit `.env`.

## Environment variables

| Variable | Required | Purpose |
|---|---:|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `AUTH_SECRET` | Yes | Auth.js signing/encryption secret |
| `APP_ENCRYPTION_KEY` | Yes | Base64-encoded 32-byte key for encrypted connection metadata |
| `AUTH_URL` | Yes for password recovery links | Public application URL |
| `AUTH_TRUST_HOST` | Deployment-dependent | Auth.js trusted-host setting; only trust a controlled proxy |
| `AWS_REGION` | For AWS integration | Default AWS region |
| `BEDROCK_REGION` | Optional | Region for Amazon Bedrock |
| `BEDROCK_MODEL_ID` | Optional | Bedrock model identifier |
| `RESEND_API_KEY` | Optional | Transactional email API key |
| `EMAIL_FROM` | Optional | Verified sender identity for password recovery |

The runtime should use an attached IAM role / AWS credential provider chain. Do not put platform AWS access keys in browser code or commit them to source control. Production secrets belong in the hosting provider's secret manager.

## Database migrations

Apply committed migrations before starting the app:

```bash
npx prisma migrate deploy
npx prisma generate
```

The current migration set includes the initial schema, Cost Explorer dimension persistence, and password recovery.

## Quality checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

The test suites are included in the repository. **They have not been verified in this preparation run**: dependency installation timed out while attempting to reach the npm registry. Do not claim that CI or a production build passed until those commands complete successfully in a network-enabled environment.

## AWS setup

Follow [AWS_SETUP.md](AWS_SETUP.md) for the customer-side IAM trust relationship, External ID flow, required read-only permissions, and optional CloudWatch / Bedrock permissions.

CloudBill does not request long-lived customer AWS access keys. The platform runtime role must be narrowly authorized to assume approved customer roles. Customer-side permissions should be limited to the features they enable.

## Documentation

- [Architecture](ARCHITECTURE.md)
- [API reference and implementation status](API.md)
- [AWS account setup](AWS_SETUP.md)
- [Deployment guide](DEPLOYMENT.md)
- [Security notes](SECURITY.md)
- [Devpost submission draft](DEVPOST_SUBMISSION.md)

## Demo and project page

The static project page is in [`docs/index.html`](docs/index.html) and can be published with GitHub Pages using the included workflow. GitHub Pages hosts this static landing page only; it does **not** host the Next.js API, database, AWS integrations, or Bedrock backend.

For an interactive demo, deploy the Next.js app to a server-capable host (for example, Vercel) and provision PostgreSQL, environment secrets, and AWS IAM roles. No live application URL is claimed by this repository.

## Security disclosure

If you discover a security issue, do not post credentials or exploit details in a public issue. Contact the repository maintainer privately. Never upload or commit `.env`, AWS credentials, Resend tokens, database passwords, private keys, or production secrets.

## Project status

CloudBill is under active development. Features and deployment instructions may change. Review the release gates in [DEPLOYMENT.md](DEPLOYMENT.md) before using it with real customer data.
