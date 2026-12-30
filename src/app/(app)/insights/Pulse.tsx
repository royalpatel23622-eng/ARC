'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArcMark } from '@/components/brand/ArcLogo';
import { formatInsightMinutes as time, formatSharePercent } from '@/lib/domain/insights-view';
import type { ProductivityCommandSnapshot as Data } from '@/lib/domain/productivity-intelligence';
import css from './pulse.module.css';

export function projectTint(name:string,i:number){
  if (/lead[ _-]?sense/i.test(name)) return '#208476';
  if (/^arc\b/i.test(name)) return '#cc523a';
  return ['#8360ad','#507cb9','#a56739'][i%3];
}
function Ring({part,total,label,accent}:{part:number;total:number;label:string;accent:string}){
  const text=formatSharePercent(part,total);
  const rawPct=total>0&&part>0?Math.min(100,(part/total)*100):0;
  const arcPct=rawPct>0&&rawPct<1?2:rawPct;
  return <div className={css.metric}>
    <div className={css.ring} style={{background:`conic-gradient(${accent} ${arcPct}%,var(--arc-border) 0)`}}>
      <div>{text}</div>
    </div><span>{label}</span>
  </div>;
}
export function Pulse({data:d}:{data:Data}){
  const [index,pick]=useState<number|null>(null);
  const days=d.dailySeries;
  const peak=days.reduce((best,x,i)=>x.focusedMinutes>(days[best]?.focusedMinutes??0)?i:best,0);
  const selected=index??(days[peak]?.focusedMinutes?peak:days.length-1);
  const day=days[selected];
  const max=Math.max(1,...days.map(x=>x.activeMinutes));
  const k=d.kpis;
  const allocated=d.projectAllocation.filter(a=>a.projectId&&a.minutes>0);
  const leader=allocated[0];
  const linked=allocated.reduce((sum,a)=>sum+a.minutes,0);
  const hasMeasured=k.dataOrigin==='measured_and_logged';
  const text=!k.activeMinutes
    ? hasMeasured
      ? 'No active work time was recorded in this period (0m logged). Check tracker rules only if you expected desktop activity.'
      : 'No activity data is available yet for this period. Check device sync and tracking permissions before drawing conclusions.'
    : [`You logged ${time(k.activeMinutes)} of active work, including ${time(k.focusedMinutes)} of focus and study.`,
      leader?`${leader.projectName} led your linked projects with ${time(leader.minutes)} (${formatSharePercent(leader.minutes,k.activeMinutes)}).`:'No time was linked to a project. Review project rules or assign records manually.',
      k.completedTasksCount?`You closed ${k.completedTasksCount} ${k.completedTasksCount===1?'task':'tasks'}.`:''].join(' ');
  return <div className={css.wrap}>
    <div className={css.lead}>
      <ArcMark className={css.mark} state={d.workloadWarnings.length>0?'focused':'curious'}/>
      <div><h2 className="font-editorial">{d.workloadWarnings.length>0?'Your plan needs a second look':k.activeMinutes?'Here’s where your time went':'Let’s check what was recorded'}</h2>
        <p>{text}</p>
        {d.workloadWarnings[0]&&<p><strong>{d.workloadWarnings[0]}</strong> Check for overlapping commitments before moving one flexible task.</p>}
        <Link href="/briefings">Discuss my daily briefing ↗</Link>
      </div>
      <div className={css.rings}>
        <Ring part={k.focusedMinutes} total={k.activeMinutes} label="Focus share" accent="#df6949"/>
        <Ring part={linked} total={k.activeMinutes} label="Project-linked" accent="#2b9583"/>
      </div>
    </div>
    {day&&<div className={css.strip}>
      <div className={css.caption}><strong>{days.length===1?'Today':index===null && days[peak]?.focusedMinutes?'Best recorded focus day':'Explore a day'}</strong>
      <span aria-live="polite">{day.date} · {time(day.activeMinutes)} active · {time(day.focusedMinutes)} focus · {day.completedTasks} done</span></div>
      <div className={css.bars}>
        {days.map((item,i)=><button type="button" key={item.date} aria-pressed={selected===i} aria-label={item.date+' · '+time(item.activeMinutes)+' active · '+time(item.focusedMinutes)+' focus'} onClick={()=>pick(i)}>
          <span style={{height:Math.max(4,100*item.activeMinutes/max)+'%'}}><i style={{height:Math.min(100,100*item.focusedMinutes/Math.max(1,item.activeMinutes))+'%'}}/></span>
          {item.date.slice(-2)}
        </button>)}
      </div>
      <small>Choose a day to see its totals. Coral shows active time, teal shows the focused portion. Both rings use active time as their base and can overlap.</small>
    </div>}
  </div>;
}
