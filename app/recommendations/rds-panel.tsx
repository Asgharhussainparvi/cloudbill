'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, Database, LoaderCircle, RefreshCw, ShieldAlert } from 'lucide-react';

type Account = { awsAccountId: string; status: string };
type RdsInstance = {
  dbInstanceIdentifier: string; engine: string; engineVersion: string | null; instanceClass: string;
  status: string; multiAz: boolean; allocatedStorageGiB: number | null;
  averageCpuPercent: number | null; peakCpuPercent: number | null;
  averageConnections: number | null; peakConnections: number | null;
  minimumFreeStorageGiB: number | null; averageFreeableMemoryGiB: number | null;
  averageReadIops: number | null; averageWriteIops: number | null;
  averageReadLatencyMs: number | null; averageWriteLatencyMs: number | null;
  cpuDatapoints: number; connectionDatapoints: number;
  classification: 'review_low_activity' | 'no_conclusion'; reason: string;
};
type Result = { accountId: string; region: string; historyStart: string; historyEnd: string; instancesScanned: number; truncated: boolean; instances: RdsInstance[]; limitations: string[] };
const display = (value: number | null, suffix = '') => value === null ? '—' : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${suffix}`;

export default function RdsPanel({ organizationId, accounts, initialAccountId }: { organizationId: string; accounts: Account[]; initialAccountId: string }) {
  const activeAccounts = useMemo(() => accounts.filter((account) => account.status === 'ACTIVE'), [accounts]);
  const [accountId, setAccountId] = useState(initialAccountId || activeAccounts[0]?.awsAccountId || '');
  const [region, setRegion] = useState('us-east-1');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialAccountId) setAccountId(initialAccountId);
    else if (!accountId && activeAccounts.length) setAccountId(activeAccounts[0].awsAccountId);
  }, [initialAccountId, accountId, activeAccounts]);

  async function inspect() {
    if (!accountId || !region.trim()) return;
    setLoading(true); setError(''); setResult(null);
    try {
      const params = new URLSearchParams({ organizationId, accountId, region: region.trim() });
      const response = await fetch(`/api/optimization/rds?${params.toString()}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'RDS telemetry check failed.');
      setResult(body as Result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'RDS telemetry check failed.'); }
    finally { setLoading(false); }
  }

  return <article className="panel opportunities cloudwatch-panel">
    <div className="panel-heading"><div><h3>RDS performance evidence</h3><p>Read-only CloudWatch CPU, connections, storage, memory, IOPS and latency · last 14 days</p></div><span className="beta">ON DEMAND</span></div>
    <div className="cloudwatch-controls">
      <label>AWS account<select className="account-select" value={accountId} onChange={(event) => setAccountId(event.target.value)}><option value="">Select account</option>{activeAccounts.map((account) => <option key={account.awsAccountId} value={account.awsAccountId}>{account.awsAccountId}</option>)}</select></label>
      <label>AWS region<input className="dimension-filter-input" value={region} onChange={(event) => setRegion(event.target.value)} maxLength={32} placeholder="e.g. us-east-1"/></label>
      <button className="secondary-button" onClick={inspect} disabled={loading || !accountId || !region.trim()}>{loading ? <LoaderCircle className="spin" size={15}/> : result ? <RefreshCw size={15}/> : <Database size={15}/>} {loading ? 'Checking…' : 'Inspect RDS'}</button>
    </div>
    {!activeAccounts.length && <p className="cloudwatch-note">Connect and verify an AWS account before inspecting database utilization.</p>}
    {error && <p className="cloudwatch-error" role="alert">{error}</p>}
    {result && <>
      <div className="cloudwatch-summary"><b>{result.instancesScanned} database instance{result.instancesScanned === 1 ? '' : 's'} inspected</b><span>{result.region} · {new Date(result.historyStart).toLocaleDateString()} – {new Date(result.historyEnd).toLocaleDateString()}</span></div>
      {result.truncated && <p className="cloudwatch-note">The result is capped at 25 DB instances. Narrow the review by account/region or run another check.</p>}
      {result.instances.length ? <div className="cloudwatch-instance-list">{result.instances.map((db) => <div className="cloudwatch-instance" key={db.dbInstanceIdentifier}>
        <div><b>{db.dbInstanceIdentifier}</b><small>{db.engine} {db.engineVersion ?? ''} · {db.instanceClass} · {db.status}{db.multiAz ? ' · Multi-AZ' : ''}</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageCpuPercent, '%')}</b><small>average CPU</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageConnections)}</b><small>average connections</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.minimumFreeStorageGiB, ' GiB')}</b><small>minimum free storage</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageFreeableMemoryGiB, ' GiB')}</b><small>average freeable memory</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageReadIops)}</b><small>average read IOPS</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageWriteIops)}</b><small>average write IOPS</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageReadLatencyMs, ' ms')}</b><small>average read latency</small></div>
        <div className="cloudwatch-metrics"><b>{display(db.averageWriteLatencyMs, ' ms')}</b><small>average write latency</small></div>
        <div className="cloudwatch-classification">{db.classification === 'review_low_activity' ? <><ShieldAlert size={15}/><b>Review activity</b></> : <b>No conclusion</b>}<small>{db.cpuDatapoints} CPU / {db.connectionDatapoints} connection points</small></div>
        <p>{db.reason}{db.allocatedStorageGiB === null ? '' : ` Allocated storage: ${db.allocatedStorageGiB} GiB.`}</p>
      </div>)}</div> : <p className="cloudwatch-note">No RDS DB instances were returned for this account and region.</p>}
      <ul className="cloudwatch-limitations">{result.limitations.map((item) => <li key={item}>{item}</li>)}</ul>
    </>}
    <p className="cloudwatch-note"><Activity size={13} style={{ display: 'inline', verticalAlign: 'middle' }}/> Low activity is an investigation lead, not proof that a database is idle or safe to resize.</p>
  </article>;
}
