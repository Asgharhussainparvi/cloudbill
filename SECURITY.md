
## Password recovery

CloudBill provides a time-limited password recovery flow through the Resend transactional email API. Configure `RESEND_API_KEY`, `EMAIL_FROM` (a verified sender), and `AUTH_URL` before enabling it. Reset tokens contain 256 bits of random entropy; only their SHA-256 hashes are stored. Tokens expire after 30 minutes, are single-use, and a new request invalidates any prior token for that user. Request responses do not reveal whether an email address has an account. Rate limits apply by source IP and email address.

After a successful password change, `passwordChangedAt` is updated and outstanding reset tokens are deleted. Auth.js JWT callbacks compare the token's password version with the database version and remove the user identity from stale sessions. Apply the `20261209150000_password_recovery` migration before deploying this release. Email delivery must use a verified domain and production HTTPS `AUTH_URL`.
