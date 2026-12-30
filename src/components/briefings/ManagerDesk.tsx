'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Headphones, Pause, Sparkles } from 'lucide-react';
import { ArcMark } from '@/components/brand/ArcLogo';
import { managerBrief } from '@/lib/briefings/manager';
import type { BriefingReport } from '@/lib/types';
import styles from './manager.module.css';

export function ManagerDesk({report,playing,toggle,ask,busy,answer}:{
  report: BriefingReport; playing:boolean; toggle:()=>void; ask:(q:string)=>void;
  busy:boolean; answer?:{question:string;answer:string};
}) {
  const {conclusion,risks,review,isProvisional,provisionalNote,timeNote}=managerBrief(report);
  const [draft,setDraft]=useState<string | null>(null);
  const [date,setDate]=useState('');
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState('');
  const [question,setQuestion]=useState('');
  function propose(text:string) {
    setDraft(text.slice(0,240));setDate('');setMessage('');
  }
  async function save(){
    if(!draft?.trim() || saving) return;
    setSaving(true);
    try{
      const response=await fetch('/api/tasks',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({title:draft.trim(),due_date:date||null,priority:'medium'})});
      if(!response.ok) throw new Error(response.status===409?'This task is already open for that date.':'Could not confirm creation. Check Tasks before retrying.');
      setMessage('Follow-up created in Tasks.');setDraft(null);
    } catch(e){setMessage(e instanceof Error?e.message:'Check Tasks before retrying.');}
    finally{setSaving(false);}
  }
  return <section className={styles.desk}>
    <div className={styles.hero}>
      <div>
        <div className={styles.label}><Sparkles size={15}/>{report.report_type==='morning'?'Morning plan':isProvisional?'Evening review · provisional':'Evening review'} · {report.report_date}</div>
        <h2 className="font-editorial">{risks.length ? 'What needs your attention' : report.report_type==='morning'?'Your first move':isProvisional?'Day in progress':'How the day went'}</h2>
        <p>{conclusion}</p>
        {provisionalNote && risks.length > 0 && <p className={styles.note}>{provisionalNote}</p>}
        {timeNote && <p className={styles.note}>{timeNote}</p>}
        {review?.previous&&<p className={styles.note}>{review.previous}</p>}
        <div className={styles.actions}>
          <button type="button" onClick={toggle}>{playing?<Pause size={16}/>:<Headphones size={16}/>}{playing?'Pause':'Listen to briefing'}</button>
          <Link href="/insights">Open Pulse <ArrowUpRight size={15}/></Link>
        </div>
      </div>
      <ArcMark className={styles.mascot} state={playing?'speaking':busy?'thinking':risks.length?'focused':'wink'}/>
    </div>
    <div className={styles.inner}>
      {risks.length>0&&<details open><summary>What I’d change · {risks.length}</summary>
        {risks.map((r,i)=><article key={i}>
          <Link href={r.href}>{r.fact} ↗</Link>
          <p>{r.reason} {r.fix}</p>
          <button type="button" disabled={saving} onClick={()=>propose(r.fix)}>Draft follow-up</button>
        </article>)}
      </details>}
      {review ? <>
        {review.projects.length>0&&<details open><summary>Project decisions</summary>
          {review.projects.map(p=><article key={p.id}>
            <Link href={'/projects/'+p.id}>{p.name} ↗</Link><p className={styles.note}>{p.evidence}</p><p>{p.next}</p>
          </article>)}
        </details>}
        <details><summary>Weekly review</summary>{review.week.map(line=><p key={line}>{line}</p>)}</details>
        <details><summary>Across ARC · {review.sources.length} areas</summary>
          {review.sources.map(s=><article key={s.name}><Link href={s.href}>{s.name} ↗</Link><p>{s.detail}</p></article>)}
        </details>
      </>:<p>Generate a new report to include weekly comparisons and the full activity review.</p>}
      <div className={styles.ask}>
        <div className={styles.label}>Ask about this report</div>
        <div className={styles.actions}>{['What should I fix first?','Review this week','What is next for my projects?'].map(q=><button type="button" key={q} disabled={busy} onClick={()=>ask(q)}>{q}</button>)}</div>
        <form onSubmit={e=>{e.preventDefault();if(question.trim()&&!busy){ask(question);setQuestion('');}}}>
          <input aria-label="Follow-up question" maxLength={600} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Ask about your day…"/>
          <button disabled={!question.trim()||busy}>{busy?'Thinking…':'Ask ARC'}</button>
        </form>
        {answer&&<article aria-live="polite"><strong>{answer.question}</strong><p>{answer.answer}</p></article>}
      </div>
      {draft!==null&&<dialog ref={el=>{if(el && !el.open) el.showModal();}} onCancel={e=>{if(saving)e.preventDefault();else {setDraft(null);setMessage('');}}} className={styles.modal} aria-label="Review follow-up task">
        <form onSubmit={e=>{e.preventDefault();void save();}}>
          <strong>Review a new task</strong>
          <textarea autoFocus disabled={saving} rows={3} maxLength={240} aria-label="Task title" value={draft} onChange={e=>setDraft(e.target.value)}/>
          <label>Optional due date<input type="date" value={date} disabled={saving} onChange={e=>setDate(e.target.value)}/></label>
          <p>Medium priority. Existing tasks and calendar events stay unchanged.</p>
          <div className={styles.actions}><button disabled={!draft.trim()||saving}>{saving?'Saving…':'Approve & create task'}</button>
          <button type="button" disabled={saving} onClick={()=>{setDraft(null);setMessage('');}}>Cancel</button></div>
          <p role="status">{message}</p>
        </form>
      </dialog>}
      {draft===null && message&&<p role="status">{message}</p>}
    </div>
  </section>;
}
