'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, LoaderCircle, RefreshCw, ShieldAlert } from 'lucide-react';

type Account = { awsAccountId: string; status: string };
type InstanceEvidence = {
  instanceId: string; instanceType: string; name: string | null;
  averageCpuPercent: number | null; peakCpuPercent: number | null; datapoints: number;
  networkInMiBPerHour: number | null; networkOutMiBPerHour: number | null;
  ebsReadMiBPerHour: number | null; ebsWriteMiBPerHour: number | null; statusCheckFailedHours: number | null;
  memoryUsedPercentAverage: number | null; memoryUsedPercentPeak: number | null;
  diskUsedPercentMaxAverage: number | null; diskUsedPercentMaxPeak: number | null; diskMounts: string[];
  classification: 'investigate_low_cpu' | 'no_conclusion'; reason: string;
};
type Result = {
  accountId: string; region: string; historyStart: string; historyEnd: string;
  instancesScanned: number; truncated: boolean; instances: InstanceEvidence[]; limitations: string[];
};

export default function CloudWatchPanel({ organizationId, accounts, initialAccountId }: {
  organizationId: string; accounts: Account[]; initialAccountId: string;
}) {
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
      const response = await fetch(`/api/optimization/ec2?${params.toString()}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'EC2 telemetry check failed.');
      setResult(body as Result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'EC2 telemetry check failed.'); }
    finally { setLoading(false); }
  }

  return <article className="panel opportunities cloudwatch-panel">
    <div className="panel-heading"><div><h3>EC2 utilization evidence</h3><p>Read-only CloudWatch CPU, network, EBS, status and optional agent metrics · last 14 days</p></div><span className="beta">ON DEMAND</span></div>
    <div className="cloudwatch-controls">
      <label>AWS account<select className="account-select" value={accountId} onChange={(event) => setAccountId(event.target.value)}><option value="">Select account</option>{activeAccounts.map((account) => <option key={account.awsAccountId} value={account.awsAccountId}>{account.awsAccountId}</option>)}</select></label>
      <label>AWS region<input className="dimension-filter-input" value={region} onChange={(event) => setRegion(event.target.value)} maxLength={32} placeholder="e.g. us-east-1"/></label>
      <button className="secondary-button" onClick={inspect} disabled={loading || !accountId || !region.trim()}>{loading ? <LoaderCircle className="spin" size={15}/> : result ? <RefreshCw size={15}/> : <Activity size={15}/>} {loading ? 'Checking…' : 'Inspect EC2'}</button>
    </div>
    {!activeAccounts.length && <p className="cloudwatch-note">Connect and verify an AWS account before inspecting utilization.</p>}
    {error && <p className="cloudwatch-error" role="alert">{error}</p>}
    {result && <>
      <div className="cloudwatch-summary"><b>{result.instancesScanned} running instance{result.instancesScanned === 1 ? '' : 's'} inspected</b><span>{result.region} · {new Date(result.historyStart).toLocaleDateString()} – {new Date(result.historyEnd).toLocaleDateString()}</span></div>
      {result.truncated && <p className="cloudwatch-note">The result is capped at 25 instances. Narrow the review by account/region or run another check.</p>}
      {result.instances.length ? <div className="cloudwatch-instance-list">{result.instances.map((instance) => <div className="cloudwatch-instance" key={instance.instanceId}>
        <div><b>{instance.name || instance.instanceId}</b><small>{instance.instanceType} · {instance.instanceId}</small></div>
        <div className="cloudwatch-metrics"><b>{instance.averageCpuPercent === null ? '—' : `${instance.averageCpuPercent}%`}</b><small>average CPU</small></div>
        <div className="cloudwatch-metrics"><b>{instance.peakCpuPercent === null ? '—' : `${instance.peakCpuPercent}%`}</b><small>peak CPU</small></div>
        <div className="cloudwatch-metrics"><b>{instance.networkInMiBPerHour === null ? '—' : `${instance.networkInMiBPerHour} MiB`}</b><small>avg hourly network in</small></div>
        <div className="cloudwatch-metrics"><b>{instance.networkOutMiBPerHour === null ? '—' : `${instance.networkOutMiBPerHour} MiB`}</b><small>avg hourly network out</small></div>
        <div className="cloudwatch-metrics"><b>{instance.ebsReadMiBPerHour === null ? '—' : `${instance.ebsReadMiBPerHour} MiB`}</b><small>avg hourly EBS read</small></div>
        <div className="cloudwatch-metrics"><b>{instance.ebsWriteMiBPerHour === null ? '—' : `${instance.ebsWriteMiBPerHour} MiB`}</b><small>avg hourly EBS write</small></div>
        <div className="cloudwatch-metrics"><b>{instance.statusCheckFailedHours === null ? '—' : instance.statusCheckFailedHours}</b><small>status-check failure hours</small></div>
        <div className="cloudwatch-metrics"><b>{instance.memoryUsedPercentAverage === null ? '—' : `${instance.memoryUsedPercentAverage}%`}</b><small>highest avg memory series</small></div>
        <div className="cloudwatch-metrics"><b>{instance.memoryUsedPercentPeak === null ? '—' : `${instance.memoryUsedPercentPeak}%`}</b><small>highest memory-series peak</small></div>
        <div className="cloudwatch-metrics"><b>{instance.diskUsedPercentMaxAverage === null ? '—' : `${instance.diskUsedPercentMaxAverage}%`}</b><small>highest avg filesystem use</small></div>
        <div className="cloudwatch-metrics"><b>{instance.diskUsedPercentMaxPeak === null ? '—' : `${instance.diskUsedPercentMaxPeak}%`}</b><small>highest filesystem peak</small></div>
        {instance.diskMounts.length > 0 && <small>Agent filesystem series: {instance.diskMounts.join(', ')}</small>}
        <div className="cloudwatch-classification">{instance.classification === 'investigate_low_cpu' ? <><ShieldAlert size={15}/><b>Investigate</b></> : <b>No conclusion</b>}<small>{instance.datapoints} hourly points</small></div>
        <p>{instance.reason}</p>
      </div>)}</div> : <p className="cloudwatch-note">No running EC2 instances were returned for this account and region.</p>}
      <p className="cloudwatch-note">Guest memory and filesystem utilization require the CloudWatch Agent; unavailable agent metrics are shown as —.</p>
      <ul className="cloudwatch-limitations">{result.limitations.map((item) => <li key={item}>{item}</li>)}</ul>
    </>}
  </article>;
}
