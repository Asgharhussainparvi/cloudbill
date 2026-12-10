# GitHub and Devpost publishing checklist

## Before the first public push
- [ ] Confirm repository owner/name and public/private visibility.
- [ ] Confirm `.env` is absent from the commit and archive.
- [ ] Confirm `.env.example` contains placeholders only.
- [ ] Rotate credentials that appeared in the uploaded ZIP, especially the Resend API key; rotate database credentials too if they are real/shared.
- [ ] Review `git status` and run a secret scanner locally.
- [ ] Run `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`.
- [ ] Confirm the CI workflow passes on GitHub.
- [ ] Choose and add a license only after deciding the intended reuse terms.

## GitHub Pages
- [ ] Push to `main`.
- [ ] In repository Settings → Pages, select GitHub Actions as the source.
- [ ] Wait for the `Deploy project page` workflow.
- [ ] Replace generic GitHub links in `docs/index.html` with the actual repository URL.
- [ ] If the desired URL is `https://<username>.github.io/`, use `<username>.github.io` as the repository name; otherwise use the project Pages URL.

## Interactive demo
- [ ] Deploy the Next.js application to a server-capable host.
- [ ] Provision PostgreSQL and set all required production secrets.
- [ ] Configure the platform IAM role and a dedicated test AWS role.
- [ ] Verify AWS connection and run a real Cost Explorer sync.
- [ ] Configure Bedrock / email only if those features are part of the demo.
- [ ] Add the actual application URL to the README and Devpost submission.

## Devpost
- [ ] Add genuine product screenshots (dashboard, AWS connection flow, analytics, recommendations, AI assistant).
- [ ] Record a short walkthrough using a configured test account.
- [ ] Add the public repository, static project page, and interactive demo URLs.
- [ ] Ensure the write-up clearly distinguishes implemented features from roadmap items.
