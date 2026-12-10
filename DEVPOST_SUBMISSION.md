# Devpost submission draft — CloudBill

## Project title
**CloudBill — AWS Cloud Cost Intelligence & Optimization Platform**

## Tagline
Understand cloud spending. Detect anomalies. Optimize with confidence.

## Short description
CloudBill is a multi-tenant AWS FinOps application that brings AWS cost visibility, anomaly signals, evidence-led investigation recommendations, and optional AI explanations into one workspace. It connects to customer AWS accounts through read-only cross-account IAM roles and retrieves billing data using AWS Cost Explorer.

## Inspiration / Problem
Cloud spending is difficult to manage when billing information is fragmented across accounts and teams. A monthly total tells a team what it spent, but not necessarily which services changed, whether a spike is unusual, or what evidence should be checked before taking action. Optimization tools can also create false confidence when they infer idle resources or guaranteed savings from cost totals alone.

CloudBill was designed around a practical principle: make cloud costs easier to understand, but do not present an unverified guess as a saving or an operational fact.

## What it does
CloudBill provides a tenant-aware workspace for connecting AWS accounts, synchronizing billing data, exploring cost dimensions, and investigating changes.

Key implemented capabilities:
- Organization membership and role-based access control.
- Secure AWS account connection workflow using a one-time External ID and AWS STS AssumeRole.
- On-demand AWS Cost Explorer synchronization with pagination and persisted daily cost records.
- Cost views across service, region, usage type, and linked account dimensions.
- Data-coverage-aware anomaly detection and month-end cost projection.
- CSV billing exports with output limits and spreadsheet formula-injection safeguards.
- Evidence-led recommendations that identify spending patterns for investigation without inventing savings estimates.
- Optional read-only EC2 and RDS utilization inspection through CloudWatch.
- Optional Amazon Bedrock explanations grounded in application-calculated billing aggregates.
- Password recovery flow using hashed, expiring, single-use reset tokens and transactional email integration.

## How we built it
CloudBill is built with Next.js 15, React 19, TypeScript, Auth.js, Prisma, and PostgreSQL. Its server-side AWS integration uses the AWS SDK for JavaScript.

The AWS connection flow is designed around cross-account role assumption:
1. An authorized workspace administrator creates a connection request.
2. CloudBill generates a unique External ID challenge.
3. The customer configures a read-only IAM role trust policy.
4. The server assumes the role through AWS STS and verifies the AWS account identity and Cost Explorer permissions.
5. An authorized workspace member starts an on-demand billing sync.

Cost analysis is computed from persisted billing records. Anomaly detection and forecasting are gated on the availability of successful sync coverage. Bedrock is used only for qualitative explanation: the backend calculates the financial facts and sends minimized aggregate context to the model. The model is not the source of truth for exact totals or percentages.

## AWS services used
- **AWS Cost Explorer:** retrieves cost and usage aggregates for supported dimensions and cost metrics.
- **AWS Security Token Service (STS):** assumes customer-provided cross-account roles using External IDs and short-lived credentials.
- **AWS Identity and Access Management (IAM):** defines the least-privilege trust and permission policies for the customer role and platform runtime role.
- **Amazon CloudWatch:** supplies optional EC2 and RDS utilization evidence.
- **Amazon Bedrock:** optionally generates qualitative explanations from minimized billing aggregates.

The project uses these AWS integrations in the application code. A working live AWS connection depends on deployment configuration and customer-side IAM setup; this submission does not claim that a public demo is already connected to a live AWS account.

## Challenges we ran into
- Maintaining tenant isolation across every API and persisted billing query.
- Designing an AWS role-assumption flow that avoids long-lived customer access keys and validates the assumed account identity.
- Preserving exact decimal billing values while aggregating and presenting costs.
- Handling partial or missing sync coverage so analytics do not imply certainty when data is incomplete.
- Keeping AI explanations grounded in deterministic backend calculations rather than allowing the model to invent financial facts.
- Separating cost-based investigation signals from actual resource-level optimization evidence.

## Accomplishments
- Built an end-to-end foundation for multi-tenant AWS account onboarding and on-demand Cost Explorer synchronization.
- Added tenant-scoped analytics, export, and recommendation APIs.
- Added optional CloudWatch inspection for EC2 and RDS resources.
- Integrated an optional Bedrock explanation flow with numeric-claim safeguards.
- Added automated test suites covering billing, authorization, tenant isolation, cryptography, analytics, exports, recommendations, AWS adapters, password recovery, and API behavior.

## What we learned
Reliable FinOps software needs more than attractive charts. It needs trustworthy data provenance, explicit sync coverage, strong tenant boundaries, and careful language around optimization. A billing anomaly is a reason to investigate; it is not proof that a resource is idle. An AI explanation can help interpret data, but deterministic code should remain responsible for financial facts.

## What's next
- Scheduled billing synchronization and historical backfills.
- AWS Cost and Usage Reports (CUR) / Data Exports ingestion.
- Deeper resource-level cost attribution and telemetry-aware optimization analysis.
- Persistent AI conversation history and richer evidence retrieval.
- Complete organization invitations, switching, and membership administration.
- End-to-end testing, security review, observability, key rotation, and production deployment hardening.

## Built with
Next.js, React, TypeScript, Auth.js, Prisma, PostgreSQL, AWS SDK for JavaScript, AWS Cost Explorer, AWS STS, AWS IAM, Amazon CloudWatch, Amazon Bedrock, Zod, Vitest.

## Links
- **Source code:** [Add the public GitHub repository URL after publication]
- **Project page:** [Add the GitHub Pages URL after Pages is enabled]
- **Interactive demo:** [Add the hosted application URL after deployment]
- **Demo video:** [Add a short walkthrough video URL if available]

## Demo instructions
A public source repository and static GitHub Pages project page are separate from the interactive application. To run the application locally, follow the README and configure PostgreSQL plus the required environment variables. To demonstrate AWS features, configure a test AWS account with the documented read-only IAM role and run the External ID verification and on-demand sync workflow. Bedrock and email features require their optional provider configuration.

## Submission accuracy notes — remove before posting if desired
- This draft describes the implementation represented in the supplied source archive.
- Do not state that the app is deployed, publicly accessible, connected to a live AWS account, or that CI/tests passed unless those steps have actually been completed.
- Add real screenshots, a demo URL, a repository URL, and a demo video only after they exist.
- The project is an MVP; scheduled sync, CUR ingestion, persistent AI history, and production hardening remain future work.
