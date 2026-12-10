# Deployment

1. Provision PostgreSQL 15+ and a Node.js 20+ runtime.
2. Set the variables in `.env.example` using a secrets manager. Generate `AUTH_SECRET` and a base64-encoded 32-byte `APP_ENCRYPTION_KEY`; never commit `.env`.
3. Attach a platform IAM role to the runtime through the AWS credential provider chain. Scope `sts:AssumeRole` to the approved customer role ARNs. Follow `AWS_SETUP.md` for the customer-side trust policy and least-privilege Cost Explorer permissions.
4. Configure Auth.js host trust for local development or only behind a trusted HTTPS reverse proxy in production. The proxy must overwrite forwarding headers used by the database-backed rate limiter.
5. Run `npm install` once to resolve dependencies and generate `package-lock.json`, then commit the lockfile. CI should use `npm ci`, `npx prisma generate`, `npx prisma migrate deploy`, `npm run typecheck`, `npm test`, `npm run lint`, and `npm run build`. Do not release until these checks pass against the committed lockfile.
6. Deploy behind HTTPS. Enable managed database backups, secret rotation, structured redacted logs, monitoring, and periodic cleanup of expired rate-limit buckets.
7. Connect an AWS account through the authenticated External ID challenge workflow, verify it, then trigger the on-demand billing sync. No scheduled sync worker is included yet.

## Current release gate

This repository is a development MVP, not a production deployment. Authentication, organization membership authorization, encrypted External ID storage, AWS STS verification, on-demand Cost Explorer sync, and tenant-scoped cost reads are implemented. Scheduled sync, CUR/Data Exports, persistent AI chat history, email verification, MFA, invitations, complete dashboard workflows, end-to-end tests, and CI/CD remain release blockers. Bedrock explanations are implemented but require `bedrock:InvokeModel` permission for the configured model. No live AWS connection or billing sync is claimed from this code-only implementation.

## GitHub Pages project site

The repository includes a static landing page under `docs/` and a Pages workflow under `.github/workflows/pages.yml`. After the repository is created and pushed:

1. Open **Settings → Pages** in the GitHub repository.
2. Set the build/deployment source to **GitHub Actions** if it is not selected automatically.
3. Push a change to `main` (or manually run the Pages workflow).
4. GitHub will publish the static page at the repository's Pages URL.

For the special root URL `https://<username>.github.io/`, the repository itself must be named `<username>.github.io`. A normal project repository receives a project URL such as `https://<username>.github.io/<repository>/`.

GitHub Pages is static hosting. It cannot run the Next.js server routes, Prisma, PostgreSQL, AWS STS, Cost Explorer calls, or Bedrock requests. Deploy the interactive application separately to a server-capable host and configure its database and secrets there.

## CI workflow

The included GitHub Actions workflow runs dependency installation, Prisma Client generation, lint, TypeScript checking, tests, and a production build. The first successful workflow run is the point at which these checks can be reported as passing. This preparation run could not complete `npm ci` because the package registry request timed out.
