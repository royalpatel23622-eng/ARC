'use client';

import Link from 'next/link';
import { Pulse, projectTint } from './Pulse';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowUpRight, BookOpen, CalendarDays, ChartNoAxesCombined, CheckCircle2, Clock3, Code2, Globe2, Laptop, RefreshCw, Settings2, Target } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, cn } from '@/components/ui/Primitives';
import type { ProductivityCommandSnapshot } from '@/lib/domain/productivity-intelligence';
import { formatInsightMinutes as duration, formatSharePercent, groupInsightApps } from '@/lib/domain/insights-view';

type Range = '1d' | '7d' | '30d' | '90d';
type Device = { device_name: string; freshness_state: string; last_cloud_sync_at?: string | null; is_live?: boolean; capture_state?: string };
type Snapshot = ProductivityCommandSnapshot & {
  agentMode?: string;
  activeCloudDevice?: Device | null;
  localAgent?: { ok: boolean };
  settings?: { local_only?: boolean; tracking_enabled?: boolean; paused?: boolean };
};
type Project = {
  id: string; name: string; status: string; progress?: { percent: number; totalTasks: number; totalMilestones: number }; color?: string;
  health?: { label: string; nextAction: string; evidence?: { detail: string; severity: string }[] };
  productivity?: { openTasksCount: number };
};
type NextTask = { task: { id: string; project_id: string | null; title: string; due_date?: string | null; estimated_minutes?: number | null }; reasons?: string[] };
type ProjectPayload = { projects: Project[]; topNextTasks?: NextTask[] };
const RANGES: { id: Range; label: string }[] = [
  { id: '1d', label: 'Today' }, { id: '7d', label: '7 days' }, { id: '30d', label: '30 days' }, { id: '90d', label: '90 days' },
];
const COLORS = ['#d96f53', '#4f947d', '#c28b4e', '#8c83ab', '#76a0b3', '#aa7969', '#a6a08b', '#73917a', '#898989'];
const CATEGORY_LABELS: Record<string, string> = { coding: 'Coding', study: 'Study', meeting: 'Meetings', content: 'Content', focus: 'Focus sessions', browsing: 'Browsing', communication: 'Communication', other: 'Other', break: 'Break', idle: 'Idle' };
const subtle = 'text-[var(--arc-text-secondary)]';
const heading = 'font-editorial text-xl sm:text-2xl leading-tight';
const panel = 'min-w-0 overflow-hidden rounded-[24px]';

function Metric({ icon: Icon, label, value, note }: { icon: typeof Clock3; label: string; value: string; note: string }) {
  return <Card className={cn(panel, 'flex min-h-[126px] flex-col justify-between gap-2')}>
    <div className="flex items-center gap-2 text-sm font-medium"><span className="grid h-8 w-8 place-items-center rounded-xl border border-[var(--arc-border)] text-[var(--arc-accent-text)]"><Icon size={17}/></span>{label}</div>
    <p className="font-editorial text-3xl leading-none tabular-nums sm:text-4xl">{value}</p>
    <p className={cn('text-xs leading-relaxed', subtle)}>{note}</p>
  </Card>;
}
function Empty({ text }: { text: string }) {
  return <div className={cn('rounded-2xl border border-dashed border-[var(--arc-border)] p-6 text-center text-sm', subtle)}>{text}</div>;
}
function UsageBars({ rows, denominator }: { rows: { name: string; minutes: number }[]; denominator: number }) {
  const max = Math.max(1, ...rows.map(r => r.minutes));
  return <div className="space-y-3.5">{rows.map((r,i)=><div key={r.name}>
    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate font-medium" title={r.name}>{r.name}</span><span className="shrink-0 tabular-nums">{duration(r.minutes)} <span className={cn('ml-1 text-xs', subtle)}>{denominator > 0 ? formatSharePercent(r.minutes, denominator) : ''}</span></span></div>
    <div className="h-2 overflow-hidden rounded-full bg-[var(--arc-surface-elevated)]"><div className="h-full rounded-full" style={{ width: `${r.minutes > 0 ? Math.max(1.5, Math.min(100, r.minutes / max * 100)) : 0}%`, background: COLORS[i%COLORS.length] }}/></div>
  </div>)}</div>;
}

export default function InsightsPage() {
  const [range,setRange] = useState<Range>('7d');
  const [snapshot,setSnapshot] = useState<Snapshot|null>(null);
  const [projects,setProjects] = useState<ProjectPayload|null>(null);
  const [error,setError] = useState('');
  const [projectError,setProjectError] = useState(false);
  const [loading,setLoading] = useState(true);
  const [revision,setRevision] = useState(0);
  const [reviewOpen,setReviewOpen] = useState(false);
  const [reviewEvents,setReviewEvents] = useState<Array<{id:string;appName:string;title:string;dateKey:string;durationSeconds:number;projectId:string|null;confidence:string;isIdle:boolean}>>([]);
  const [reviewLoading,setReviewLoading] = useState(false);
  const [reviewMsg,setReviewMsg] = useState('');
  const [savingId,setSavingId] = useState('');
  const reviewOpenRef = useRef(false);
  const refresh = useCallback(()=>setRevision(n=>n+1),[]);
  const loadReviewEvents = useCallback(async (r: Range) => {
    setReviewLoading(true); setReviewMsg('');
    try {
      const res = await fetch(`/api/productivity?range=${r}&limit=40`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { timeline?: Array<{id:string;appName:string;title:string;dateKey:string;durationSeconds:number;projectId:string|null;confidence:string;isIdle:boolean}> };
      setReviewEvents((json.timeline ?? []).filter(e => e.id.startsWith('act-') && !e.isIdle && e.durationSeconds > 0));
    } catch {
      setReviewMsg('Could not load activity records. Try again.');
    } finally {
      setReviewLoading(false);
    }
  }, []);
  const handleAssignProject = useCallback(async (eventId: string, projectId: string) => {
    setSavingId(eventId); setReviewMsg('');
    try {
      const res = await fetch('/api/productivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'correct_project', event_id: eventId, project_id: projectId || null }),
      });
      if (!res.ok) throw new Error('Update failed');
      setReviewEvents(prev => prev.map(e => e.id === eventId ? { ...e, projectId: projectId || null, confidence: projectId ? 'high' : 'none' } : e));
      setReviewMsg(projectId ? 'Project assignment saved.' : 'Project unassigned.');
      refresh();
    } catch {
      setReviewMsg('Could not save project assignment.');
    } finally {
      setSavingId('');
    }
  }, [refresh]);
  useEffect(()=>{
    const abort = new AbortController();
    async function load() {
      setLoading(true); setError(''); setProjectError(false); setSnapshot(null); setProjects(null);
      if (reviewOpenRef.current) void loadReviewEvents(range); else setReviewEvents([]);
      const read = async (url: string) => { const r = await fetch(url,{signal:abort.signal,cache:'no-store'}); if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
      const [a,b] = await Promise.allSettled([read(`/api/productivity?range=${range}&limit=1`),read('/api/projects')]);
      if(abort.signal.aborted) return;
      if(a.status==='fulfilled') setSnapshot(a.value as Snapshot); else setError('Activity data could not be loaded. Please try again.');
      if(b.status==='fulfilled') setProjects(b.value as ProjectPayload); else setProjectError(true);
      setLoading(false);
    }
    void load();
    return ()=>abort.abort();
  },[range,revision,loadReviewEvents]);
  const s = snapshot;
  const apps = groupInsightApps(s?.appUsage ?? []);
  const appTime = (name: string) => apps.find(a=>a.name===name)?.minutes;
  const categories = (s?.categoryBreakdown ?? []).filter(c=>c.minutes>0);
  const catTotal = categories.reduce((n,c)=>n+c.minutes,0);
  const gradient = categories.map((c,i)=>{const start=categories.slice(0,i).reduce((n,item)=>n+item.minutes,0)/Math.max(1,catTotal)*100; const end=start+c.minutes/Math.max(1,catTotal)*100; return `${COLORS[i%COLORS.length]} ${start}% ${end}%`;}).join(',');
  const device = s?.activeCloudDevice;
  const cloud = s?.agentMode==='cloud';
  const state = s ? cloud ? device?.is_live ? `${device.device_name} · online` : device ? `${device.device_name} · ${device.freshness_state}` : 'No paired device' : s.localAgent?.ok ? 'Local agent connected' : 'Local agent unavailable' : 'Checking data…';
  const focusShare = s && s.kpis.activeMinutes > 0 ? formatSharePercent(s.kpis.focusedMinutes, s.kpis.activeMinutes) : null;
  const projectAlloc = s?.projectAllocation ?? [];
  const assignedProjects = projects?.projects ?? [];
  const projectNext = (id:string) => projects?.topNextTasks?.find(t=>t.task.project_id===id);
  const projectMinutes = (id:string) => projectAlloc.find(p=>p.projectId===id)?.minutes;
  const longRange = range==='90d'||range==='30d';
  const activityKnown = s?.kpis.dataOrigin==='measured_and_logged';

  return <section className="mx-auto max-w-[1500px] space-y-4 pb-28 md:pb-8">
    <Card className={cn(panel,'relative p-5 sm:p-7')}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]"><ChartNoAxesCombined size={16}/> Productivity insights</div><h1 className="font-editorial text-4xl leading-tight sm:text-5xl">ARC Pulse</h1></div>
        <div className="flex flex-wrap items-center gap-2"><Link href="/progress" className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] px-4 py-2 text-sm"><Settings2 size={16}/> Tracker settings</Link><button onClick={refresh} disabled={loading} className="inline-flex items-center gap-2 rounded-full bg-[var(--arc-accent)] px-4 py-2 text-sm font-semibold text-[var(--arc-accent-ink)] disabled:opacity-60"><RefreshCw size={16} className={loading?'animate-spin':''}/> Refresh</button></div>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arc-border)] pt-4">
        <div className="flex flex-wrap gap-1 rounded-2xl border border-[var(--arc-border)] p-1" aria-label="Date range">{RANGES.map(r=><button key={r.id} aria-pressed={range===r.id} onClick={()=>setRange(r.id)} className={cn('rounded-xl px-3 py-2 text-sm font-medium transition-colors',range===r.id?'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)]':'hover:bg-[var(--arc-surface-elevated)]')}>{r.label}</button>)}</div>
        <div className={cn('flex flex-wrap items-center gap-2 text-xs',subtle)}><Laptop size={15}/>{state}{s&&<span>· {s.range.from} — {s.range.to}</span>}</div>
      </div>
      {s && <p className={cn('mt-3 text-xs leading-relaxed',subtle)}>{cloud ? 'Cloud view shows synchronized aggregates, not live window details.' : 'Local view shows recorded data. Activity that has not been synced may be missing.'} {device?.last_cloud_sync_at && cloud ? `Last device sync: ${new Date(device.last_cloud_sync_at).toLocaleString()}. ` : ''}{s.settings?.local_only?'Local-only privacy mode is enabled. ':''}{s.kpis.overlapRemovedMinutes>0?`${duration(s.kpis.overlapRemovedMinutes)} of overlapping recorded intervals were excluded by ARC’s existing aggregation.`:''}</p>}
    </Card>
    {loading&&<Card aria-live="polite" className="min-h-[160px] animate-pulse"><p className={subtle}>Loading activity and project insights…</p></Card>}
    {error&&<Card role="alert"><p>{error}</p><button onClick={refresh} className="mt-2 text-sm font-semibold text-[var(--arc-accent-text)]">Try again</button></Card>}
    {s&&<>
      <Pulse data={s} key={range}/>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Clock3} label="Active work" value={duration(s.kpis.activeMinutes)} note="Active time reported by ARC"/>
        <Metric icon={Target} label="Focus & study" value={duration(s.kpis.focusedMinutes)} note={focusShare===null?'No recorded active time':`${focusShare} of reported active time`}/>
        <Metric icon={Code2} label="VS Code" value={duration(appTime('VS Code'))} note="Attributed app time · not all coding"/>
        <Metric icon={Globe2} label="Browsing" value={duration(categories.find(c=>c.category==='browsing')?.minutes)} note="Recorded browsing category · not all browser use"/>
      </div>
      <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr]">
        <Card className={panel}>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2"><div><h2 className={heading}>Your work rhythm</h2><p className={cn('text-sm',subtle)}>Active work and recorded focus over time</p></div><span className="inline-flex items-center gap-2 text-xs"><span className="size-2 rounded-full bg-[#d96f53]"/>Active<span className="ml-2 size-2 rounded-full bg-[#4f947d]"/>Focus</span></div>
          {s.dailySeries.length===1?<UsageBars rows={[{name:"Active",minutes:s.kpis.activeMinutes},{name:"Focused",minutes:s.kpis.focusedMinutes}]} denominator={s.kpis.activeMinutes}/>:s.dailySeries.length>0&&s.kpis.activeMinutes>0?<div className="h-[250px] w-full min-w-0" aria-label="Daily active and focused minutes chart"><ResponsiveContainer width="100%" height="100%" minWidth={0}><AreaChart data={s.dailySeries} margin={{top:10,right:12,bottom:4,left:0}}><defs><linearGradient id="insights-active" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#d96f53" stopOpacity={0.34}/><stop offset="100%" stopColor="#d96f53" stopOpacity={0.03}/></linearGradient></defs><CartesianGrid vertical={false} stroke="var(--arc-border)" strokeDasharray="4 5"/><XAxis dataKey="label" tick={{fill:'var(--arc-text-secondary)',fontSize:11}} tickLine={false} axisLine={false} interval={longRange?'preserveStartEnd':0}/><YAxis width={44} tickFormatter={v=>duration(v)} tick={{fill:'var(--arc-text-secondary)',fontSize:10}} tickLine={false} axisLine={false}/><Tooltip formatter={v=>duration(Number(v))} contentStyle={{background:'var(--arc-surface-solid)',color:'var(--arc-text)',border:'1px solid var(--arc-border)',borderRadius:14}}/><Area type="linear" dataKey="activeMinutes" name="Active work" stroke="#d96f53" fill="url(#insights-active)" strokeWidth={2.5} isAnimationActive={false}/><Area type="linear" dataKey="focusedMinutes" name="Focus" stroke="#4f947d" fill="transparent" strokeWidth={2} isAnimationActive={false}/></AreaChart></ResponsiveContainer></div>:<Empty text="No active work recorded in this range yet."/>}
          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[var(--arc-border)] pt-3">{[{label:'Planned',value:duration(s.kpis.plannedMinutes)},{label:'Tasks completed',value:s.kpis.completedTasksCount},{label:'Idle / break',value:duration(s.kpis.idleMinutes)}].map(m=><div key={m.label}><p className={cn('text-xs',subtle)}>{m.label}</p><p className="mt-1 font-editorial text-lg tabular-nums">{m.value}</p></div>)}</div>
          <p className={cn('mt-2 text-xs',subtle)}>Planned time and reported idle intervals are separate measures, not extra active work.</p><details className="mt-3 text-xs"><summary className="cursor-pointer text-[var(--arc-accent-text)]">View daily values</summary><div className="mt-2 max-h-56 overflow-auto"><table className="w-full text-left"><thead><tr><th>Date</th><th>Active</th><th>Focus</th><th>Tasks</th></tr></thead><tbody>{s.dailySeries.map(d=><tr key={d.date} className="border-t border-[var(--arc-border)]"><td className="py-1">{d.date}</td><td>{duration(d.activeMinutes)}</td><td>{duration(d.focusedMinutes)}</td><td>{d.completedTasks}</td></tr>)}</tbody></table></div></details>
        </Card>
        <Card className={panel}><h2 className={heading}>Activity mix</h2><p className={cn('text-sm',subtle)}>How recorded active time was classified</p>
          {catTotal>0?<><div className="mx-auto my-5 grid size-40 place-items-center rounded-full" style={{background:`conic-gradient(${gradient})`}} aria-hidden="true"><div className="grid size-[116px] place-content-center rounded-full bg-[var(--arc-surface-solid)] text-center"><p className="font-editorial text-2xl tabular-nums">{duration(catTotal)}</p><p className={cn('text-xs',subtle)}>classified</p></div></div><div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">{categories.map((c,i)=><div key={c.category} className="flex items-center gap-2 text-xs"><span className="size-2.5 shrink-0 rounded-full" style={{background:COLORS[i%COLORS.length]}}/><span className="flex-1">{CATEGORY_LABELS[c.category]??c.category}</span><span className="tabular-nums">{duration(c.minutes)}</span></div>)}</div></>:<div className="mt-4"><Empty text="No classified activity yet."/></div>}
        </Card>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card className={panel}>
          <div className="mb-4"><h2 className={heading}>App & tool time</h2><p className={cn('text-sm',subtle)}>Deduplicated active-time attribution, not raw screen time.</p></div>
          {!activityKnown&&<p className="mb-3 rounded-xl border border-[var(--arc-border)] p-3 text-xs">Only logged sessions are available in this range. App capture may not be synced.</p>}
          {apps.length?<UsageBars rows={apps} denominator={s.kpis.activeMinutes}/>:<Empty text="No app or session time recorded."/>}
          <p className={cn('mt-4 text-xs leading-relaxed',subtle)}>ARC Focus Timer is a session source, not time spent browsing the ARC app. A browser can also contain study or coding activity.</p>
        </Card>
        <Card className={panel}>
          <h2 className={heading}>Project allocation</h2><p className={cn('mb-4 text-sm',subtle)}>Actual attributed work, excluding planned time.</p>
          {projectAlloc.some(p=>p.minutes>0)?<UsageBars rows={projectAlloc.filter(p=>p.minutes>0).map(p=>({name:p.projectName,minutes:p.minutes}))} denominator={s.kpis.activeMinutes}/>:<Empty text="No project-attributed activity in this range. Link project rules in tracker settings."/>}
          <div className="mt-5 rounded-2xl border border-[var(--arc-border)] p-3 text-xs leading-relaxed">ARC and LeadSense only receive time when records are associated with their project IDs. Unassigned browser, terminal, or Antigravity time is not guessed. Configure rules covering <code className="rounded bg-[var(--arc-surface-elevated)] px-1">code, antigravity, windowsterminal, chrome</code> or assign individual records below.<Link href="/progress" className="mt-2 block font-medium text-[var(--arc-accent-text)]">Review project tracking rules <span aria-hidden>↗</span></Link></div>
          <details className="mt-3 text-xs" open={reviewOpen} onToggle={e=>{const open=(e.currentTarget as HTMLDetailsElement).open; reviewOpenRef.current=open; setReviewOpen(open); if(open && reviewEvents.length===0 && !reviewLoading) void loadReviewEvents(range);}}>
            <summary className="cursor-pointer font-semibold text-[var(--arc-accent-text)]">Review &amp; assign activity records</summary>
            <div className="mt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={subtle}>Manually assign uncertain records to a project. Durations stay deduplicated.</span>
                <button type="button" onClick={()=>void loadReviewEvents(range)} disabled={reviewLoading} className="rounded-full border border-[var(--arc-border)] px-3 py-1 font-medium disabled:opacity-60">{reviewLoading?'Loading…':'Reload'}</button>
              </div>
              {reviewMsg && <p role="status" className="text-[var(--arc-accent-text)]">{reviewMsg}</p>}
              {reviewEvents.length===0 ? <p className={subtle}>{reviewLoading?'Loading records…':'No reassignable activity records in this range.'}</p> : (
                <ul className="max-h-64 space-y-2 overflow-auto pr-1">
                  {reviewEvents.slice(0,25).map(ev=>(
                    <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)]/50 p-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{ev.appName} <span className={subtle}>· {duration(Math.max(1,Math.round(ev.durationSeconds/60)))}</span></p>
                        <p className={cn('truncate text-[11px]',subtle)}>{ev.dateKey} · {ev.title} {ev.projectId ? `· ${ev.confidence}` : '· unassigned'}</p>
                      </div>
                      <select
                        aria-label={`Assign ${ev.appName} on ${ev.dateKey} to project`}
                        disabled={savingId===ev.id}
                        value={ev.projectId||''}
                        onChange={e=>void handleAssignProject(ev.id, e.target.value)}
                        className="min-h-[34px] max-w-[150px] rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2 text-xs text-inherit disabled:opacity-60"
                      >
                        <option value="">Unassigned</option>
                        {assignedProjects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        </Card>
      </div>
    </>}
    <Card className={panel}>
      <div className="mb-4 flex items-center justify-between gap-3"><div><h2 className={heading}>Project radar</h2><p className={cn('text-sm',subtle)}>Next actions from your real tasks, milestones and project health</p></div><Link href="/projects" className="flex shrink-0 items-center gap-1 text-sm font-medium text-[var(--arc-accent-text)]">All projects <ArrowUpRight size={15}/></Link></div>
      {projectError?<Empty text="Project data is unavailable. Refresh to retry."/>:assignedProjects.length===0?<Empty text={loading?'Loading projects…':'No projects found.'}/>:<div className="grid gap-3 md:grid-cols-2">{assignedProjects.map((p,i)=>{const next=projectNext(p.id); const mins=projectMinutes(p.id); const evidence=p.health?.evidence?.find(e=>e.severity==='critical'||e.severity==='warning'); return <article key={p.id} style={{background:'linear-gradient(125deg,'+projectTint(p.name,i)+'20,transparent 70%)',borderTop:'3px solid '+projectTint(p.name,i)}} className="rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface)]/50 p-4"><div className="flex items-start justify-between gap-3"><div className="flex items-center gap-2"><span className="grid size-10 shrink-0 place-items-center rounded-xl text-white" style={{background:projectTint(p.name,i)}}>{p.name.slice(0,2).toUpperCase()}</span><div><h3 className="text-lg font-semibold">{p.name}</h3><p className={cn('text-xs',subtle)}>{p.health?.label??p.status}</p></div></div><Link href={`/projects/${p.id}`} aria-label={`Open ${p.name}`} className="rounded-full border border-[var(--arc-border)] p-2"><ArrowUpRight size={16}/></Link></div><div className="my-4 grid grid-cols-2 gap-2"><div><p className={cn('text-xs',subtle)}>Recorded project time</p><p className="font-editorial text-2xl">{duration(mins)}</p></div><div><p className={cn('text-xs',subtle)}>Open tasks · all dates</p><p className="font-editorial text-2xl">{p.productivity?.openTasksCount??'—'}</p></div></div>{p.progress && (p.progress.totalTasks + p.progress.totalMilestones > 0)&&<div className="mb-3"><div className={cn('mb-1 flex justify-between text-xs',subtle)}><span>Tasks & milestone progress</span><span>{Math.round(p.progress.percent)}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-[var(--arc-surface-elevated)]"><div className="h-full rounded-full" style={{background:projectTint(p.name,i),width:`${Math.max(0,Math.min(100,p.progress.percent))}%`}}/></div></div>}<div className="rounded-xl border border-[var(--arc-border)] p-3"><p className="mb-1 flex items-center gap-1 text-xs font-semibold text-[var(--arc-accent-text)]"><Target size={14}/> Next recommended action</p><p className="text-sm font-semibold">{next?.task.title??p.health?.nextAction??'Review project tasks and define the next milestone.'}</p>{next?.task.due_date&&<p className={cn('mt-1 text-xs',subtle)}>Due {next.task.due_date}{next.task.estimated_minutes?` · ${duration(next.task.estimated_minutes)} estimated`:''}</p>}{next?.reasons?.[0]&&<p className={cn('mt-1 text-xs',subtle)}>{next.reasons[0]}</p>}{evidence&&<p className="mt-2 text-xs text-[var(--arc-warning)]">{evidence.detail}</p>}</div></article>})}</div>}
      <p className={cn('mt-3 text-xs',subtle)}>Recommendations do not modify your tasks or calendar. Project progress and next actions reflect current project records, regardless of date filter.</p>
    </Card>
    {s&&<><Card className={panel}><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h2 className={heading}>30-day consistency</h2><p className={cn('text-sm',subtle)}>Daily recorded active work up to today · independent of selected range</p></div><span className={cn('flex items-center gap-1 text-xs',subtle)}>Less {[0,1,2,3,4].map((l)=><span key={l} className="size-3 rounded-sm" style={{background:l===0?'var(--arc-surface-elevated)':`rgba(217,111,83,${l*.22})`}}/>)} More</span></div><div className="grid grid-cols-10 gap-1.5 sm:grid-cols-15 lg:grid-cols-30">{s.heatmap30.map(d=><div key={d.date} title={`${d.date}: ${duration(d.minutes)}`} aria-label={`${d.date}: ${duration(d.minutes)}`} className="flex min-h-9 flex-col items-center justify-center rounded-md border border-[var(--arc-border)] text-[10px]" style={{background:d.level===0?'var(--arc-surface-elevated)':`rgba(217,111,83,${d.level*.20})`}}><span>{d.date.slice(-2)}</span></div>)}</div></Card>
    <Card className={panel}><h2 className={heading}>Protect your next focus block</h2><div className="mt-3 grid gap-3 md:grid-cols-2"><div><p className="mb-2 flex items-center gap-2 text-sm font-medium"><CalendarDays size={16}/> Suggested time blocks</p>{s.scheduleRecommendations.length? s.scheduleRecommendations.slice(0,3).map(r=><div key={r.id} className="mb-2 rounded-xl border border-[var(--arc-border)] p-3"><p className="text-sm font-medium">{r.title}</p><p className={cn('text-xs',subtle)}>{r.date} · {duration(r.durationMinutes)} · {r.projectName??'Study / personal'}</p></div>):<Empty text="No time blocks suggested."/>}</div><div><p className="mb-2 flex items-center gap-2 text-sm font-medium"><Activity size={16}/> Workload notes</p>{s.workloadWarnings.length?s.workloadWarnings.map((w,i)=><p key={i} className="mb-2 rounded-xl border border-[var(--arc-border)] p-3 text-sm">{w}</p>):<p className={cn('flex items-center gap-2 text-sm',subtle)}><CheckCircle2 size={16}/> No workload warnings reported.</p>}<Link href="/study" className="mt-3 inline-flex items-center gap-1 text-sm text-[var(--arc-accent-text)]"><BookOpen size={15}/> Open Study Lab <ArrowUpRight size={14}/></Link></div></div></Card></>}
    <p className={cn('text-center text-xs leading-relaxed',subtle)}>A dash means no attributed record, not zero real-world usage. All figures come from ARC&apos;s existing records; synced aggregates have limited detail. Times are not additive across app, category and project views.</p>
  </section>;
}
