export type TimerMode = 'focus'|'break'|'stopwatch';
export type Timer = {running:boolean;endAt:number;remaining:number;total:number;mode:TimerMode;projectId:string};
export const TIMER_LIMIT=180*60;
export function timerValue(timer:Timer, elapsedMs:number) {
  const elapsed=Math.floor(Math.max(0,elapsedMs)/1000);
  return timer.mode==='stopwatch'?Math.min(TIMER_LIMIT,timer.remaining+elapsed):Math.max(0,timer.remaining-elapsed);
}
export function sessionMinutes(timer:Timer, value:number) {
  return Math.floor(Math.min(TIMER_LIMIT,Math.max(0,timer.mode==='stopwatch'?value:timer.total-value))/60*100)/100;
}
export function restoreTimer(value:unknown):Timer|null {
  if(!value||typeof value!=='object')return null;
  const t=value as Partial<Timer>;
  if(!['focus','break','stopwatch'].includes(t.mode||'')||typeof t.projectId!=='string'||t.projectId.length>100)return null;
  if(typeof t.total!=='number'||!Number.isFinite(t.total)||t.total<60||t.total>TIMER_LIMIT||typeof t.remaining!=='number'||!Number.isFinite(t.remaining)||t.remaining<0||t.remaining>TIMER_LIMIT)return null;
  if(t.mode!=='stopwatch'&&t.remaining>t.total)return null;
  return {mode:t.mode as TimerMode,projectId:t.projectId,total:t.total,remaining:t.remaining,running:false,endAt:0};
}
