# Security

CloudBill handles billing metadata and cross-account AWS access. Treat this project as an MVP and complete a security review before production use.

## Secrets and configuration

- Never commit `.env`, `.env.local`, credentials, private keys, or production secrets.
- Use a secret manager or hosting-provider environment settings for production.
- Rotate any credential that has been exposed in an archive, log, screenshot, or repository.
- The repository's `.env.example` contains placeholders only.
- `APP_ENCRYPTION_KEY` must be a base64-encoded 32-byte key. Plan a managed key lifecycle and rotation procedure before production.
- Use the AWS SDK credential provider chain / attached runtime IAM role. Do not store platform AWS access keys in the browser or request long-lived customer access keys.

## AWS access model

- Customer accounts connect through a dedicated IAM role with a unique External ID.
- CloudBill assumes the customer role server-side through STS and validates the assumed account identity.
- Grant only read-only actions required for enabled features.
- Temporary STS credentials remain server-side and are not persisted.
- Revoke access by removing the CloudBill principal from the customer trust policy or deleting the dedicated role.

See [AWS_SETUP.md](AWS_SETUP.md) for policy examples and feature-specific permissions.

## Tenant boundaries

- Organization membership is the authorization boundary.
- Derive the user identity from the server session and load the persisted membership before accessing tenant data.
- Never trust a client-supplied organization ID or role by itself.
- Keep negative cross-tenant tests in the release gate.

## Billing and recommendation integrity

- Preserve decimal billing values and label the selected cost metric.
- Gate analytics on successful sync coverage.
- Cost-only recommendations are investigation prompts, not proof of idleness or guaranteed savings.
- CloudBill does not automatically stop, resize, delete, or otherwise modify customer resources.

## Password recovery

CloudBill provides a time-limited password recovery flow through the Resend transactional email API. Configure `RESEND_API_KEY`, `EMAIL_FROM` (a verified sender), and `AUTH_URL` before enabling it. Reset tokens contain 256 bits of random entropy; only their SHA-256 hashes are stored. Tokens expire after 30 minutes, are single-use, and a new request invalidates any prior token for that user. Request responses do not reveal whether an email address has an account. Rate limits apply by source IP and email address.

After a successful password change, `passwordChangedAt` is updated and outstanding reset tokens are deleted. Auth.js JWT callbacks compare the token's password version with the database version and remove the user identity from stale sessions. Apply the `20261209150000_password_recovery` migration before deploying this release. Email delivery must use a verified domain and production HTTPS `AUTH_URL`.

## Reporting a vulnerability

Do not publish credentials, personal data, or exploit details in a public issue. Contact the repository maintainer privately.

## Production release gates

Before accepting real customer workloads, complete a threat model, dependency and secret scanning, end-to-end testing, managed key rotation, backup/restore testing, monitoring and alerting, rate-limit proxy validation, privacy review, and an independent security assessment.
