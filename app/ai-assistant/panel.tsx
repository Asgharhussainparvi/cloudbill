'use client';
import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Bot, LoaderCircle, Send, Sparkles } from 'lucide-react';

type Facts = { period: { start: string; endExclusive: string }; comparisonPeriod: { start: string; endExclusive: string }; metric: string; currency: string; currentTotal: string; previousTotal: string; changeAmount: string; changePercent: string|null; services: { service: string; currentAmount: string; previousAmount: string; changeAmount: string }[] };
type Explanation = { summary: string; findings: string[]; actions: string[]; caveats: string[] };
type Turn = { question: string; explanation: Explanation; facts: Facts };
type AccountOption = { awsAccountId: string; status: string };
const suggestions = ['Why is my AWS bill increasing?', 'Which services are driving the most spending?', 'What should I investigate first to reduce costs?', 'Explain my AWS bill in simple terms.'];
function money(value: string, currency: string) { const amount = Number(value); if (!Number.isFinite(amount)) return '—'; try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount); } catch { return `${currency} ${amount.toFixed(2)}`; } }

export default function AiAssistantPanel({ organizationId, organizationName }: { organizationId: string; organizationName: string }) {
  const [question, setQuestion] = useState('');
  const [accountId, setAccountId] = useState('');
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/aws/connections?organizationId=${encodeURIComponent(organizationId)}`, { cache: 'no-store' }).then((response) => response.ok ? response.json() : Promise.reject()).then((body) => { if (!cancelled) setAccounts(body.accounts as AccountOption[]); }).catch(() => { if (!cancelled) setAccounts([]); });
    return () => { cancelled = true; };
  }, [organizationId]);

  async function ask(event?: FormEvent<HTMLFormElement>, prompt?: string) {
    event?.preventDefault();
    const text = (prompt ?? question).trim();
    if (text.length < 4 || busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId, accountId: accountId || undefined, question: text }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'CloudBill AI is unavailable.');
      setTurns((previous) => [...previous, { question: text, explanation: body.explanation as Explanation, facts: body.facts as Facts }]);
      setQuestion('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'CloudBill AI is unavailable.'); }
    finally { setBusy(false); }
  }

  const latest = turns.at(-1);
  return <main className="ai-page">
    <header className="ai-page-header"><Link href="/" className="back-link"><ArrowLeft size={16}/> Dashboard</Link><div className="ai-page-title"><div className="ai-page-icon"><Sparkles size={22}/></div><div><h1>CloudBill AI</h1><p>{organizationName} · Billing explanations grounded in synchronized AWS data</p></div></div></header>
    <div className="ai-layout"><section className="ai-chat-panel"><div className="ai-chat-heading"><div className="ai-chat-avatar"><Bot size={18}/></div><div><b>FinOps assistant</b><small>Answers use verified billing data, not invented savings.</small></div><span className="beta">BETA</span></div>
      <div className="ai-conversation">{turns.length===0?<div className="ai-welcome"><div className="ai-welcome-icon"><Sparkles size={24}/></div><h2>Understand your AWS bill.</h2><p>Ask a question about spending, service changes, or what to investigate. CloudBill calculates the figures first, then asks Bedrock to explain them in plain language.</p><div className="ai-suggestions">{suggestions.map((item)=><button key={item} onClick={()=>void ask(undefined,item)} disabled={busy}>{item}</button>)}</div></div>:turns.map((turn,index)=><article className="ai-turn" key={`${turn.question}-${index}`}><div className="ai-user-question">{turn.question}</div><div className="ai-answer"><div className="ai-answer-label"><Bot size={15}/> CloudBill AI</div><p>{turn.explanation.summary}</p>{turn.explanation.findings.length>0&&<><h3>What the data suggests</h3><ul>{turn.explanation.findings.map((item,i)=><li key={i}>{item}</li>)}</ul></>}{turn.explanation.actions.length>0&&<><h3>Suggested investigations</h3><ul>{turn.explanation.actions.map((item,i)=><li key={i}>{item}</li>)}</ul></>}{turn.explanation.caveats.length>0&&<div className="ai-caveats">{turn.explanation.caveats.map((item,i)=><p key={i}>{item}</p>)}</div>}</div></article>)}</div>
      {error&&<div className="aws-alert error" role="alert">{error}</div>}
      <form className="ai-question-form" onSubmit={(event)=>void ask(event)}><textarea value={question} onChange={(event)=>setQuestion(event.target.value)} placeholder="Ask why your AWS bill changed…" rows={2} maxLength={1500}/><button className="primary-button" disabled={busy||question.trim().length<4}>{busy?<LoaderCircle size={16}/>:<Send size={16}/>} {busy?'Thinking…':'Ask CloudBill'}</button></form>
    </section>
    <aside className="ai-evidence-panel"><div className="ai-evidence-heading"><h2>Billing evidence</h2><p>Deterministic figures calculated by CloudBill.</p></div><label>AWS account<select value={accountId} onChange={(event)=>{setAccountId(event.target.value);setTurns([]);setError('')}}><option value="">All active accounts</option>{accounts.filter(account=>account.status==='ACTIVE').map(account=><option key={account.awsAccountId} value={account.awsAccountId}>{account.awsAccountId}</option>)}</select></label>{latest?<><div className="ai-fact-grid"><article><small>Selected period total</small><b>{money(latest.facts.currentTotal,latest.facts.currency)}</b><span>{latest.facts.period.start} to {latest.facts.period.endExclusive} (exclusive)</span></article><article><small>Comparison period</small><b>{money(latest.facts.previousTotal,latest.facts.currency)}</b><span>{latest.facts.comparisonPeriod.start} to {latest.facts.comparisonPeriod.endExclusive} (exclusive)</span></article><article><small>Period change</small><b>{money(latest.facts.changeAmount,latest.facts.currency)}</b><span>{latest.facts.changePercent===null?'Percentage unavailable because prior spend was zero':`${latest.facts.changePercent}% vs comparison period`}</span></article></div><div className="ai-service-facts"><h3>Service breakdown</h3>{latest.facts.services.slice(0,8).map((service)=><div className="ai-service-row" key={service.service}><span>{service.service}</span><b>{money(service.currentAmount,latest.facts.currency)}</b><small>{money(service.changeAmount,latest.facts.currency)} change</small></div>)}</div><small className="ai-metric-note">Cost metric: {latest.facts.metric}. The assistant narrative deliberately avoids generating financial numbers; use these server-calculated facts for exact amounts.</small></>:<div className="ai-no-evidence"><Bot size={22}/><b>No billing evidence loaded</b><span>Ask a question after syncing an AWS account. CloudBill will display the exact totals used for its explanation.</span></div>}</aside></div>
  </main>;
}
