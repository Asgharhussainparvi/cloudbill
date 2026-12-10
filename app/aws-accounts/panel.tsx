'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clipboard, Cloud, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';

type AwsAccount = { id: string; awsAccountId: string; roleArn: string; status: 'PENDING'|'ACTIVE'|'ERROR'|'REVOKED'; lastVerifiedAt: string|null; lastSyncedAt: string|null; createdAt: string };
type Challenge = { connectionId: string; externalId: string; expiresAt: string; status: string; warning: string };

export default function AwsAccountsPanel({ organizationId, organizationName, role }: { organizationId: string; organizationName: string; role: string }) {
  const [accounts, setAccounts] = useState<AwsAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const [roleArn, setRoleArn] = useState('');
  const [externalId, setExternalId] = useState('');
  const [challengeAccountId, setChallengeAccountId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncDimension, setSyncDimension] = useState<'SERVICE'|'REGION'|'USAGE_TYPE'|'LINKED_ACCOUNT'>('SERVICE');
  const [loading, setLoading] = useState(true);
  const canManage = role === 'OWNER' || role === 'ADMIN';
  const canSync = canManage || role === 'ANALYST';

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/aws/connections?organizationId=${encodeURIComponent(organizationId)}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Could not load AWS accounts.');
      setAccounts(body.accounts as AwsAccount[]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load AWS accounts.'); }
    finally { setLoading(false); }
  }, [organizationId]);

  useEffect(() => { void loadAccounts(); }, [loadAccounts]);

  async function createChallenge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setMessage(''); setExternalId('');
    try {
      const response = await fetch('/api/aws/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId, accountId, roleArn }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Could not create connection challenge.');
      const challenge = body as Challenge;
      setExternalId(challenge.externalId); setChallengeAccountId(accountId); setMessage(`Challenge created. Copy the External ID and add it to the customer IAM role trust policy before verification. It expires ${new Date(challenge.expiresAt).toLocaleString()}.`);
      await loadAccounts();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create connection challenge.'); }
    finally { setBusy(false); }
  }

  async function verifyConnection() {
    setBusy(true); setError(''); setMessage('Verifying STS access and Cost Explorer permissions…');
    try {
      const response = await fetch('/api/aws/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId, accountId: challengeAccountId, externalId }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'AWS verification failed.');
      setMessage(`AWS account ${body.accountId} verified successfully.`); setExternalId(''); setChallengeAccountId(''); await loadAccounts();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'AWS verification failed.'); }
    finally { setBusy(false); }
  }

  async function revoke(account: AwsAccount) {
    if (!window.confirm(`Revoke CloudBill access to AWS account ${account.awsAccountId}?`)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/aws/connections', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId, accountId: account.awsAccountId }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? 'Could not revoke account.');
      setMessage(`Connection to ${account.awsAccountId} was revoked in CloudBill.`); await loadAccounts();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not revoke account.'); }
    finally { setBusy(false); }
  }

  async function sync(account: AwsAccount) {
    setBusy(true); setError(''); setMessage(`Synchronizing billing for ${account.awsAccountId}…`);
    try {
      const response = await fetch('/api/aws/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId, accountId: account.awsAccountId, groupBy: syncDimension }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? 'Billing sync failed.');
      setMessage(`Imported ${body.rowsImported} daily ${String(body.groupBy).toLowerCase()} cost rows (${body.metric}).`); await loadAccounts();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Billing sync failed.'); }
    finally { setBusy(false); }
  }

  async function copyExternalId() {
    try { await navigator.clipboard.writeText(externalId); setMessage('External ID copied. Keep it in your customer IAM trust policy.'); }
    catch { setError('Clipboard access was blocked. Select and copy the External ID manually.'); }
  }

  return <main className="aws-page">
    <header className="aws-page-header"><Link href="/" className="back-link"><ArrowLeft size={16}/> Dashboard</Link><div className="aws-page-title"><div className="aws-page-icon"><Cloud size={22}/></div><div><h1>AWS accounts</h1><p>{organizationName} · {role}</p></div></div><p className="aws-page-description">Connect customer AWS accounts using a read-only cross-account IAM role. CloudBill never asks for root credentials or permanent access keys.</p></header>
    {error&&<div className="aws-alert error" role="alert">{error}</div>}{message&&<div className="aws-alert info" role="status">{message}</div>}
    <section className="aws-panel"><div className="aws-panel-heading"><div><h2>Connected accounts</h2><p>Each connection is scoped to this organization.</p></div><label className="sync-dimension-control">Sync dimension<select value={syncDimension} onChange={(event)=>setSyncDimension(event.target.value as typeof syncDimension)}><option value="SERVICE">Service</option><option value="REGION">Region</option><option value="USAGE_TYPE">Usage type</option><option value="LINKED_ACCOUNT">Linked account</option></select></label><button className="secondary-button" onClick={()=>void loadAccounts()} disabled={loading}><RefreshCw size={14}/> Refresh</button></div>
      {loading?<div className="aws-empty"><LoaderCircle size={20}/> Loading AWS accounts…</div>:accounts.length===0?<div className="aws-empty"><Cloud size={24}/><b>No AWS accounts connected</b><span>Create a connection challenge below to get started.</span></div>:<div className="aws-account-list">{accounts.map((account)=><article className="aws-account-row" key={account.id}><div className="aws-account-icon"><Cloud size={18}/></div><div className="aws-account-main"><b>{account.awsAccountId}</b><span>{account.roleArn}</span><small>Verified: {account.lastVerifiedAt?new Date(account.lastVerifiedAt).toLocaleString():'Not verified'} · Last sync: {account.lastSyncedAt?new Date(account.lastSyncedAt).toLocaleString():'Never'}</small></div><span className={`aws-status ${account.status.toLowerCase()}`}>{account.status}</span><div className="aws-account-actions">{account.status==='ACTIVE'&&canSync&&<button onClick={()=>void sync(account)} disabled={busy}><RefreshCw size={14}/> Sync</button>}{canManage&&account.status!=='REVOKED'&&<button className="danger-action" onClick={()=>void revoke(account)} disabled={busy}><Trash2 size={14}/> Revoke</button>}</div></article>)}</div>}
    </section>
    {canManage?<section className="aws-panel"><div className="aws-panel-heading"><div><h2>Connect an AWS account</h2><p>Generate a unique External ID challenge, configure the customer role, then verify.</p></div><Plus size={18}/></div>
      <form className="aws-connect-form" onSubmit={createChallenge}><label>AWS account ID<input value={accountId} onChange={(event)=>setAccountId(event.target.value)} inputMode="numeric" pattern="[0-9]{12}" minLength={12} maxLength={12} placeholder="123456789012" required/></label><label>Customer IAM role ARN<input value={roleArn} onChange={(event)=>setRoleArn(event.target.value)} placeholder="arn:aws:iam::123456789012:role/CloudBillReadOnly" required/></label><button className="primary-button" disabled={busy}><Plus size={15}/> Generate External ID</button></form>
      {externalId&&<div className="external-id-card"><div className="external-id-heading"><ShieldCheck size={17}/><b>One-time External ID</b></div><p>Copy this value into the `sts:ExternalId` condition in the customer IAM role trust policy. It expires in 24 hours and cannot be retrieved after leaving this page.</p><code>{externalId}</code><div className="external-id-actions"><button className="secondary-button" onClick={()=>void copyExternalId()}><Clipboard size={14}/> Copy External ID</button><button className="primary-button" onClick={()=>void verifyConnection()} disabled={busy||!externalId}><CheckCircle2 size={14}/> Verify AWS role</button></div></div>}
    </section>:<section className="aws-panel"><h2>Connection permissions</h2><p>Your {role.toLowerCase()} role can view connection metadata. Ask an Owner or Admin to add or revoke AWS accounts.</p></section>}
    <p className="aws-footnote">Verification uses AWS STS AssumeRole and a read-only Cost Explorer request. Billing data is only retrieved after a successful verification and an explicit sync. See `AWS_SETUP.md` in the project documentation for the customer IAM policy details.</p>
  </main>;
}
