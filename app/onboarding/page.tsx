'use client';
import { FormEvent, useState } from 'react';
export default function OnboardingPage() {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setBusy(true); setError(''); const name = String(new FormData(event.currentTarget).get('name') ?? ''); const response = await fetch('/api/organizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); const body = await response.json().catch(() => ({})); setBusy(false); if (!response.ok) { setError(body.error ?? 'Could not create workspace.'); return; } window.location.assign('/'); }
  return <main className="auth-page"><form className="auth-card" onSubmit={submit}><div className="auth-brand">☁ cloud<span>bill</span></div><h1>Create your workspace</h1><p>Your organization is the secure boundary for AWS accounts, billing data, and teammates.</p><label>Organization name<input name="name" required minLength={2} maxLength={80} placeholder="Acme, Inc."/></label>{error&&<div className="auth-error" role="alert">{error}</div>}<button disabled={busy}>{busy?'Creating workspace…':'Create workspace'}</button></form></main>;
}
