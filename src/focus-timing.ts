export type TimerMode = 'focus'|'break'|'stopwatch';
export type Timer = {running:boolean;endAt:number;remaining:number;total:number;mode:TimerMode;projectId:string;extension?:boolean;started?:boolean;returnToStopwatch?:boolean};
export const focusMilestones = [{minutes:25,xp:15},{minutes:50,xp:25},{minutes:90,xp:40}] as const;
export const focusBonus = (minutes:number, extension=false) => focusMilestones.reduce((sum,step)=>sum+(minutes>=step.minutes?step.xp:0),0)+(extension&&minutes>=15?10:0);
export const focusExperience = (sessions:{minutes:number;bonusXp?:number}[]) => Math.floor(sessions.reduce((sum,session)=>sum+session.minutes*2+(session.bonusXp??0),0));
export const TIMER_LIMIT=180*60;
export function timerValue(timer:Timer, elapsedMs:number) {
  const elapsed=Math.floor(Math.max(0,elapsedMs)/1000);
  return timer.mode==='stopwatch'?Math.min(TIMER_LIMIT,timer.remaining+elapsed):Math.max(0,timer.remaining-elapsed);
}
export function sessionMinutes(timer:Timer, value:number) {
  return Math.floor(Math.min(TIMER_LIMIT,focusElapsed(timer,value))/60*100)/100;
}
export function focusElapsed(timer:Timer, value:number) {
  return Math.max(0,timer.mode==='stopwatch'?value:timer.total-value);
}
export function startTimer(timer:Timer):Timer {
  return {...timer,started:true,running:true,endAt:timer.mode==='stopwatch'?0:Date.now()+timer.remaining*1000};
}
export function restoreTimer(value:unknown):Timer|null {
  if(!value||typeof value!=='object')return null;
  const t=value as Partial<Timer>&{formatVersion?:number};
  if(!['focus','break','stopwatch'].includes(t.mode||'')||typeof t.projectId!=='string'||t.projectId.length>100)return null;
  if(typeof t.total!=='number'||!Number.isFinite(t.total)||t.total<60||t.total>TIMER_LIMIT||typeof t.remaining!=='number'||!Number.isFinite(t.remaining)||t.remaining<0||t.remaining>TIMER_LIMIT)return null;
  if(t.mode!=='stopwatch'&&t.remaining>t.total)return null;
  const legacyDefault=t.formatVersion===undefined&&t.mode==='focus'&&t.total===1500&&!t.extension;
  const extension=t.extension===true&&t.mode==='focus'&&t.total===900;
  return {mode:legacyDefault?'stopwatch':t.mode as TimerMode,projectId:t.projectId,total:t.total,remaining:legacyDefault?t.total-t.remaining:t.remaining,running:false,endAt:0,...(t.started===true?{started:true}:{}),...(extension?{extension:true, ...(t.returnToStopwatch===true?{returnToStopwatch:true}:{})}:{})};
}
