'use client';
import { FormEvent, useState } from 'react';
import { signIn } from 'next-auth/react';
import Link from 'next/link';
export default function LoginPage() {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setBusy(true); setError(''); const form = new FormData(event.currentTarget); const result = await signIn('credentials', { email: form.get('email'), password: form.get('password'), redirect: false, redirectTo: '/' }); setBusy(false); if (result?.error) setError('Email or password is incorrect.'); else window.location.assign('/'); }
  return <main className="auth-page"><form className="auth-card" onSubmit={submit}><div className="auth-brand">☁ cloud<span>bill</span></div><h1>Welcome back</h1><p>Sign in to your CloudBill workspace.</p><label>Email<input name="email" type="email" autoComplete="email" required maxLength={254}/></label><label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={128}/></label>{error&&<div className="auth-error" role="alert">{error}</div>}<button disabled={busy}>{busy?'Signing in…':'Sign in'}</button><small><Link href="/forgot-password">Forgot password?</Link></small><small><Link href="/forgot-password">Forgot password?</Link></small><small>New to CloudBill? <Link href="/register">Create an account</Link></small></form></main>;
}
