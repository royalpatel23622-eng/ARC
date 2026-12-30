import { describe,expect,it } from 'vitest';
import type { BriefingReport } from '@/lib/types';
import { explainTimeDifferences,managerBrief,savedAnswer } from '../manager';

function fixture(night=false){
  return {report_type:night?'nightly':'morning', source_metadata:{}, recommended_first_priority:'Review the plan.',
    sections:{studySummary:{targetMinutes:120,completedTodayMinutes:0,dueRevisions:[],lowConfidenceChapters:[]},
      prioritiesAndTasks:{totalOpenCount:3,overdue:[]},calendarSummary:{conflicts:[],freeSlots:[]},
      businessSummary:{dueFollowUps:[]}}} as unknown as BriefingReport;
}
describe('Manager briefing',()=>{
  it('avoids judging missing logs in the morning',()=>{
    expect(managerBrief(fixture()).risks).toEqual([]);
    expect(savedAnswer(fixture(),'this week')).toContain('Regenerate');
  });
  it('uses the study gap at night without claiming inactivity',()=>{
    const brief=managerBrief(fixture(true));
    expect(brief.conclusion).toContain('120 min short');
    expect(brief.conclusion).toContain('incomplete');
  });
  it('offers real conflict evidence and a proposed slot',()=>{
    const report=fixture();
    report.sections.calendarSummary.conflicts=['Physics overlaps team call'];
    report.sections.calendarSummary.freeSlots=['17:00'];
    expect(savedAnswer(report,'What should I fix first?')).toContain('17:00');
    expect(managerBrief(report).risks[0].fact).toContain('Physics');
  });
  it('answers covered source questions from saved totals',()=>{
    const report=fixture();
    report.source_metadata.managerV1={projects:[],sources:[{name:'Habits',detail:'Two completed'}],week:[],completed:2};
    expect(savedAnswer(report,'How are my habits?')).toBe('Two completed');
  });
  it('answers from saved project evidence and leaves the report unchanged',()=>{
    const report=fixture();
    report.source_metadata.managerV1={projects:[{name:'ARC',evidence:'A',next:'X'},{name:'LeadSense',evidence:'B',next:'Y'}],sources:[],week:['Example'],completed:3};
    const before=JSON.stringify(report);
    expect(savedAnswer(report,'LeadSense project')).toBe('LeadSense — B Y');
    expect(savedAnswer(report,'review this week')).toBe('Example');
    expect(JSON.stringify(report)).toBe(before);
  });
  it('marks early evening reviews provisional without judging an unfinished day as failed',()=>{
    const report=fixture(true);
    report.source_metadata.managerV1={projects:[],sources:[],week:[],completed:1,isProvisional:true,generatedHourLocal:11};
    const brief=managerBrief(report);
    expect(brief.isProvisional).toBe(true);
    expect(brief.risks).toEqual([]);
    expect(brief.provisionalNote).toContain('in progress');
    expect(brief.conclusion).toContain('120 min');
    expect(brief.conclusion).not.toContain('fell 120 min short');
  });
  it('explains significant differences between study, focused and active minutes',()=>{
    const note=explainTimeDifferences({studyMinutes:0,focusedMinutes:90,activeMinutes:240});
    expect(note).toContain('Active time (240m) exceeds focused time (90m)');
    expect(note).toContain('Focused time (90m) is higher than logged study (0m)');
    const localNote=explainTimeDifferences({studyMinutes:60,focusedMinutes:0,activeMinutes:0,localOnly:true});
    expect(localNote).toContain('Local-only privacy mode');
    const report=fixture();
    report.source_metadata.managerV1={projects:[],sources:[{name:'Work & tools',detail:'240m active',href:'/insights'}],week:[],completed:0,activeMinutes:240,focusedMinutes:90};
    expect(savedAnswer(report,'Why is there a gap between active and study time?')).toContain('Active time (240m)');
  });
});
