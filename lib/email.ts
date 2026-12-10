/** Sends transactional email through Resend's HTTPS API. */
export async function sendPasswordResetEmail(input: { to: string; resetUrl: string }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) throw new Error('Email delivery is not configured (RESEND_API_KEY and EMAIL_FROM are required)');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [input.to], subject: 'Reset your CloudBill password',
      text: `Use this secure link to reset your CloudBill password. It expires in 30 minutes. If you did not request this, ignore this email.\n\n${input.resetUrl}`,
      html: `<p>Use this secure link to reset your CloudBill password. It expires in 30 minutes.</p><p><a href="${input.resetUrl}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`,
    }),
  });
  if (!response.ok) throw new Error(`Email provider rejected the message (${response.status})`);
}
