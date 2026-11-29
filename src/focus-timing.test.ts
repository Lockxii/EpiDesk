import {describe,it,expect} from 'vitest';
import {timerValue,sessionMinutes,restoreTimer,TIMER_LIMIT,focusBonus,focusExperience} from './focus-timing';
const timer={running:true,endAt:0,remaining:1500,total:1500,mode:'focus' as const,projectId:''};
describe('focus elapsed time',()=>{
  it('migrates the legacy 25-minute default with elapsed time and preserves explicit Pomodoros',()=>{
    expect(restoreTimer({...timer,running:false})).toMatchObject({mode:'stopwatch',remaining:0});
    expect(restoreTimer({...timer,running:false,formatVersion:2})).toMatchObject({mode:'focus',remaining:1500});
    expect(restoreTimer({...timer,running:false,remaining:1480})).toMatchObject({mode:'stopwatch',remaining:20});
    expect(restoreTimer({...timer,running:false,total:1800,remaining:1480})).toMatchObject({mode:'focus',remaining:1480});
    expect(restoreTimer({...timer,running:false,remaining:0,mode:'stopwatch',started:true})).toMatchObject({mode:'stopwatch',remaining:0,started:true});
  });
  it('awards earned milestones and only completed extensions without changing old sessions',()=>{
    expect(focusBonus(24.99)).toBe(0);expect(focusBonus(25)).toBe(15);expect(focusBonus(50)).toBe(40);expect(focusBonus(90)).toBe(80);
    expect(focusBonus(14.99,true)).toBe(0);expect(focusBonus(15,true)).toBe(10);
    expect(focusExperience([{minutes:25},{minutes:25,bonusXp:15}])).toBe(115);
    expect(restoreTimer({...timer,total:900,remaining:500,extension:true})?.extension).toBe(true);
    expect(restoreTimer({...timer,extension:true})?.extension).toBeUndefined();
  });
  it('uses actual monotonic elapsed time even when renders skip ticks',()=>{expect(timerValue(timer,4199)).toBe(1496);expect(timerValue({...timer,remaining:100},60000)).toBe(40);expect(timerValue(timer,-5000)).toBe(1500);});
  it('credits worked time only and bounds stopwatch to valid session maximum',()=>{expect(sessionMinutes(timer,1440)).toBe(1);expect(sessionMinutes(timer,1500)).toBe(0);expect(timerValue({...timer,mode:'stopwatch',remaining:0},24*3600000)).toBe(TIMER_LIMIT);expect(sessionMinutes({...timer,mode:'stopwatch'},TIMER_LIMIT)).toBe(180);});
  it('restores interrupted sessions paused, rejecting unsafe snapshots',()=>{expect(restoreTimer({...timer,formatVersion:2,remaining:100})).toEqual({...timer,remaining:100,running:false});expect(restoreTimer({...timer,remaining:1501})).toBeNull();expect(restoreTimer({...timer,remaining:NaN})).toBeNull();expect(restoreTimer({...timer,mode:'bad'})).toBeNull();});
});
