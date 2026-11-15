import {describe,it,expect} from 'vitest';
import {timerValue,sessionMinutes,restoreTimer,TIMER_LIMIT} from './focus-timing';
const timer={running:true,endAt:0,remaining:1500,total:1500,mode:'focus' as const,projectId:''};
describe('focus elapsed time',()=>{
  it('uses actual monotonic elapsed time even when renders skip ticks',()=>{expect(timerValue(timer,4199)).toBe(1496);expect(timerValue({...timer,remaining:100},60000)).toBe(40);expect(timerValue(timer,-5000)).toBe(1500);});
  it('credits worked time only and bounds stopwatch to valid session maximum',()=>{expect(sessionMinutes(timer,1440)).toBe(1);expect(sessionMinutes(timer,1500)).toBe(0);expect(timerValue({...timer,mode:'stopwatch',remaining:0},24*3600000)).toBe(TIMER_LIMIT);expect(sessionMinutes({...timer,mode:'stopwatch'},TIMER_LIMIT)).toBe(180);});
  it('restores interrupted sessions paused, rejecting unsafe snapshots',()=>{expect(restoreTimer({...timer,remaining:100})).toEqual({...timer,remaining:100,running:false});expect(restoreTimer({...timer,remaining:1501})).toBeNull();expect(restoreTimer({...timer,remaining:NaN})).toBeNull();expect(restoreTimer({...timer,mode:'bad'})).toBeNull();});
});
