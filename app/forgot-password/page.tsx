'use client';
import { FormEvent, useState } from 'react';
import Link from 'next/link';
export default function ForgotPasswordPage() {
  const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setBusy(true); setError(''); setMessage(''); const email = new FormData(event.currentTarget).get('email'); try { const response = await fetch('/api/auth/password-reset/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Unable to process request.'); setMessage(data.message); } catch (err) { setError(err instanceof Error ? err.message : 'Unable to process request.'); } finally { setBusy(false); } }
  return <main className="auth-page"><form className="auth-card" onSubmit={submit}><div className="auth-brand">☁ cloud<span>bill</span></div><h1>Reset your password</h1><p>Enter your account email. If it exists, we’ll send a secure reset link.</p><label>Email<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>{error&&<div className="auth-error" role="alert">{error}</div>}{message&&<div role="status">{message}</div>}<button disabled={busy}>{busy?'Sending…':'Send reset link'}</button><small><Link href="/login">Back to sign in</Link></small></form></main>;
}
