export type CostSignal = {
  service: string;
  currentAmount: number;
  previousAmount?: number;
  currency: string;
};
export type CostOpportunity = {
  title: string;
  service: string;
  reason: string;
  evidence: string[];
  estimatedMonthlySavings: null;
  confidence: 'low' | 'medium';
  complexity: 'low' | 'medium' | 'high';
  risk: string;
  nextStep: string;
  classification: 'investigation';
};

/** Cost-only signals create investigation tasks, never claims that a resource is idle or savings are guaranteed. */
export function buildCostOpportunities(signals: CostSignal[]): CostOpportunity[] {
  return signals.flatMap((s) => {
    if (![s.currentAmount, s.previousAmount ?? 0].every(Number.isFinite)) return [];
    if (s.currentAmount < 0) return [];
    const delta = s.previousAmount === undefined ? null : s.currentAmount - s.previousAmount;
    const increased = delta !== null && delta > 0 && delta >= Math.max(10, Math.abs(s.previousAmount ?? 0) * 0.2);
    const service = s.service.toLowerCase();
    let title: string | null = null;
    let nextStep = 'Review the Cost Explorer usage-type and operation breakdown for this service.';
    let risk = 'Do not modify resources until workload owners validate utilization and availability requirements.';
    let complexity: CostOpportunity['complexity'] = 'medium';
    if (service.includes('ec2')) {
      title = 'Investigate EC2 compute spend';
      nextStep = 'Correlate instance inventory with CloudWatch CPU, memory (if installed), and network metrics before considering rightsizing.';
    } else if (service.includes('elastic block store') || service === 'amazon ebs') {
      title = 'Review EBS storage spend';
      nextStep = 'Inventory volumes and snapshots; verify attachment, IOPS, throughput, and retention before changes.';
    } else if (service.includes('nat gateway')) {
      title = 'Investigate NAT Gateway charges';
      nextStep = 'Break down NAT Gateway hours and data processing; review architecture and cross-AZ traffic.';
    } else if (service.includes('s3') || service.includes('simple storage')) {
      title = 'Review S3 storage and request costs';
      nextStep = 'Inspect storage class, retrieval, lifecycle eligibility, and request patterns before proposing a transition.';
      complexity = 'low';
    } else if (service.includes('rds') || service.includes('relational database')) {
      title = 'Review database spend';
      nextStep = 'Check DB instance utilization, storage growth, I/O, and availability requirements.';
    }
    if (!title && !increased) return [];
    if (!title) title = `Investigate rising ${s.service} spend`;
    const evidence = [`Current period: ${s.currency} ${s.currentAmount.toFixed(2)}`];
    if (s.previousAmount !== undefined) evidence.push(`Previous period: ${s.currency} ${s.previousAmount.toFixed(2)}`);
    if (delta !== null) evidence.push(`Period change: ${delta >= 0 ? '+' : ''}${s.currency} ${delta.toFixed(2)}`);
    evidence.push('Billing data alone does not establish resource utilization or prove avoidable spend.');
    return [{ title, service: s.service, reason: increased ? 'Spend increased materially versus the supplied comparison period.' : 'This service has a cost pattern worth validating against resource and utilization data.', evidence, estimatedMonthlySavings: null, confidence: increased ? 'medium' as const : 'low' as const, complexity, risk, nextStep, classification: 'investigation' as const }];
  });
}
