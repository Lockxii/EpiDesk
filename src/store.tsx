import { createContext,useContext,useState,useEffect,useRef,useCallback,useMemo } from 'react';
import type { ReactNode } from 'react';
import { initialWorkspace,now,uid,localDate } from './model';
import type { Workspace } from './model';
import { loadData,persistData,errorText,native,notify,prepareWorkspace } from './bridge';
import { ActivityProvider } from './activity-tracking';
import { timerValue,sessionMinutes,restoreTimer,TIMER_LIMIT,focusBonus } from './focus-timing';
import type { Timer } from './focus-timing';
import { fontFamily,loadFont } from './fonts';
import { onAgentAction } from './agent-actions';
import { playFocusSound } from './focus-sounds';

type Setter = (change:Workspace|((prev:Workspace)=>Workspace))=>void;
export type ToastAction = {label:string;run:()=>void};
type Toast = {id:number,text:string,error:boolean,action?:ToastAction};
type StoreValue = {
  data:Workspace;update:Setter;current:()=>Workspace;ready:boolean;loadError:string;saveError:string;
  toast:(message:string,error?:boolean,action?:ToastAction)=>void;
  timer:Timer;setTimer:React.Dispatch<React.SetStateAction<Timer>>;
  finishTimer:()=>void;focusReward:{minutes:number;xp:number;extend:boolean;projectId:string}|null;extendFocus:()=>void;
  retrySave:()=>void;flush:()=>Promise<void>;recover:(data:Workspace)=>Promise<void>;
};
// Keep the clock, notifications and live application samples separate from workspace subscribers.
const Context=createContext<StoreValue|null>(null);
const SecondsContext=createContext(0);
const StatusContext=createContext<{saving:boolean;toasts:Toast[];dismissToast:(id:number)=>void}>({saving:false,toasts:[],dismissToast:()=>{}});
export function Store({children}:{children:ReactNode}) {
  const [data,setData]=useState<Workspace>(initialWorkspace);
  const [ready,setReady]=useState(false),[loadError,setLoadError]=useState(''),[saveError,setSaveError]=useState(''),[saving,setSaving]=useState(false);
  const [toasts,setToasts]=useState<Toast[]>([]);
  const dataRef=useRef(data),dirty=useRef(false),flushingEditors=useRef(false),queue=useRef(Promise.resolve()),pending=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const dismissToast=useCallback((id:number)=>setToasts(x=>x.filter(t=>t.id!==id)),[]);
  const toast=useCallback((text:string,error=false,action?:ToastAction)=>{const id=Date.now()+Math.random();setToasts(x=>[...x.slice(-2),{id,text,error,action}]);setTimeout(()=>dismissToast(id),error?9000:action?7000:3500);},[dismissToast]);
  const flush=useCallback(async()=>{
    // Editors answer this event by committing their draft and calling flush() again: never re-dispatch from inside it.
    if(!flushingEditors.current){flushingEditors.current=true;try{window.dispatchEvent(new Event('epidesk:flush-editors'));}finally{flushingEditors.current=false;}}
    clearTimeout(pending.current);
    if(!dirty.current) {await queue.current;return;}
    dirty.current=false;const snapshot=dataRef.current;setSaving(true);
    const task=queue.current.catch(()=>{}).then(()=>persistData(snapshot));queue.current=task;
    try {await task;setSaveError('');} catch(e){dirty.current=true;setSaveError(errorText(e));throw e;} finally {if(queue.current===task)setSaving(false);}
  },[]);
  const update=useCallback<Setter>((change)=>{const next=typeof change==='function'?change(dataRef.current):change;if(next===dataRef.current)return;dataRef.current=next;setData(next);dirty.current=true;clearTimeout(pending.current);pending.current=setTimeout(()=>{void flush().catch(()=>{});},300);},[flush]);
  const current=useCallback(()=>dataRef.current,[]);
  const recover=useCallback(async(value:Workspace)=>{const prepared=await prepareWorkspace(value);await persistData(prepared);dataRef.current=prepared;setData(prepared);dirty.current=false;setLoadError('');setReady(true);},[]);
  const retrySave=useCallback(()=>{void flush().catch(()=>{});},[flush]);
  useEffect(()=>{let alive=true;loadData().then(async value=>{if(!alive)return;if(value){dataRef.current=value;setData(value);}setReady(true);
    // Desktop only: move inline note images to files, then drop files nothing references any more.
    if(!value&&native)update(d=>({...d,activity:{...d.activity,enabled:true}}));
    if(value){const prepared=await prepareWorkspace(value,true);if(alive&&prepared!==value&&dataRef.current===value)update(prepared);}
  }).catch(e=>{if(alive)setLoadError(errorText(e));});return()=>{alive=false;};},[update]);
  useEffect(()=>{const visibility=()=>{if(document.visibilityState==='hidden')void flush().catch(()=>{});};const before=(e:BeforeUnloadEvent)=>{if(dirty.current){void flush().catch(()=>{});e.preventDefault();}};document.addEventListener('visibilitychange',visibility);window.addEventListener('beforeunload',before);return()=>{document.removeEventListener('visibilitychange',visibility);window.removeEventListener('beforeunload',before);};},[flush]);
  useEffect(()=>{const media=matchMedia('(prefers-color-scheme: light)');const apply=()=>{document.documentElement.dataset.theme=data.settings.theme==='system'?(media.matches?'light':'dark'):data.settings.theme;document.documentElement.dataset.motion=data.settings.reduceMotion?'reduce':'normal';document.documentElement.dataset.radius=data.settings.radius;document.documentElement.style.setProperty('--brand',data.settings.accent);};apply();media.addEventListener('change',apply);return()=>media.removeEventListener('change',apply);},[data.settings.theme,data.settings.reduceMotion,data.settings.radius,data.settings.accent]);
  // Fonts and reading preferences: only the chosen font files are fetched.
  useEffect(()=>{const root=document.documentElement,{font,notesFont,density,notesSize,notesWidth}=data.settings;void loadFont(font);if(notesFont!=='same')void loadFont(notesFont);root.style.setProperty('--font-ui',fontFamily(font));root.style.setProperty('--font-notes',notesFont==='same'?fontFamily(font):fontFamily(notesFont));if(font==='poppins')delete root.dataset.font;else root.dataset.font=font;root.dataset.density=density;root.dataset.notesSize=notesSize;root.dataset.notesWidth=notesWidth;},[data.settings.font,data.settings.notesFont,data.settings.density,data.settings.notesSize,data.settings.notesWidth]);
  const restoredTimer=useRef(false);
  const [timer,setTimer]=useState<Timer>(()=>{try{const restored=restoreTimer(JSON.parse(localStorage.getItem('epidesk-focus')||'null'));if(restored){restoredTimer.current=true;return restored;}}catch{/* Invalid interrupted snapshot: start clean. */}return{running:false,endAt:0,remaining:0,total:25*60,mode:'stopwatch',projectId:''};});
  // An agent's tool may start a focus session, unless a timer is already running.
  const timerNow=useRef(timer);timerNow.current=timer;
  useEffect(()=>onAgentAction(action=>{if(action.type!=='focus')return undefined;if(timerNow.current.running||timerNow.current.started||sessionMinutes(timerNow.current,timerNow.current.remaining)>0)return 'Une session est déjà en cours ou suspendue. Termine-la avant d’en lancer une autre.';const length=action.minutes*60;setTimer(t=>({...t,mode:'focus',running:true,started:true,remaining:length,total:length,endAt:Date.now()+length*1000,projectId:action.projectId,extension:false}));return '';}),[]);
  useEffect(()=>{if(!ready)return;if(restoredTimer.current){restoredTimer.current=false;return;}setTimer(t=>!t.running&&!t.started&&t.mode==='focus'&&t.remaining===t.total?{...t,remaining:data.settings.focusMinutes*60,total:data.settings.focusMinutes*60}:t);},[data.settings.focusMinutes,ready]);
  // Promethee's sessionTicker uses a monotonic anchor. Intervals repaint; they never own elapsed time.
  const [clock,setClock]=useState(performance.now());
  const anchor=useRef({timer,at:performance.now()});
  if(anchor.current.timer!==timer)anchor.current={timer,at:performance.now()};
  const seconds=timer.running?timerValue(timer,clock-anchor.current.at):timer.remaining;
  const currentSeconds=useRef(seconds);currentSeconds.current=seconds;
  // The interval checks four times a second but only repaints when the displayed second changes.
  useEffect(()=>{
    if(!timer.running)return;
    let previous=performance.now();
    const tick=()=>{
      const at=performance.now(),gap=at-previous;
      previous=at;
      if(gap>30000){setTimer(t=>({...t,running:false,remaining:currentSeconds.current,endAt:0}));toast('Session mise en pause après interruption.');return;}
      if(timerValue(anchor.current.timer,at-anchor.current.at)!==currentSeconds.current)setClock(at);
    };
    const interval=setInterval(tick,250);
    window.addEventListener('epidesk:focus-tick',tick);
    return()=>{clearInterval(interval);window.removeEventListener('epidesk:focus-tick',tick);};
  },[timer.running,toast]);
  // A restored timer is always paused; closed-app time is never credited.
  useEffect(()=>{
    const save=()=>{try{localStorage.setItem('epidesk-focus',JSON.stringify({...timer,formatVersion:2,running:false,endAt:0,remaining:currentSeconds.current}));}catch{/* Workspace persistence remains authoritative for recorded sessions. */}};
    const hidden=()=>{if(document.hidden)save();};
    save();
    if(!timer.running)return;
    const checkpoint=setInterval(save,10000);
    window.addEventListener('pagehide',save);window.addEventListener('epidesk:flush-editors',save);document.addEventListener('visibilitychange',hidden);
    return()=>{clearInterval(checkpoint);window.removeEventListener('pagehide',save);window.removeEventListener('epidesk:flush-editors',save);document.removeEventListener('visibilitychange',hidden);};
  },[timer]);
  const soundRunning=useRef(timer.running);
  useEffect(()=>{if(timer.running&&!soundRunning.current&&timer.mode!=='break'&&(timer.mode==='stopwatch'?timer.remaining===0:timer.remaining===timer.total)&&dataRef.current.settings.focusSound)playFocusSound('start');soundRunning.current=timer.running;},[timer]);
  const completedRef=useRef<Timer|null>(null);
  const [focusReward,setFocusReward]=useState<StoreValue['focusReward']>(null);
  const extendFocus=useCallback(()=>{if(!focusReward?.extend||timerNow.current.running&&timerNow.current.mode!=='break')return;setFocusReward(null);setTimer({mode:'focus',running:true,started:true,returnToStopwatch:timerNow.current.mode==='stopwatch',total:900,remaining:900,endAt:Date.now()+900000,projectId:focusReward.projectId,extension:true});},[focusReward]);
  useEffect(()=>{if(timer.running&&timer.mode!=='break')setFocusReward(null);},[timer.running,timer.mode]);
  const finishTimer=useCallback(()=>{if(completedRef.current===timer)return;completedRef.current=timer;const minutes=sessionMinutes(timer,currentSeconds.current),natural=timer.mode!=='stopwatch'&&currentSeconds.current===0,settings=dataRef.current.settings;setTimer(t=>({...t,mode:t.returnToStopwatch?'stopwatch':t.mode,running:false,started:false,remaining:t.returnToStopwatch||t.mode==='stopwatch'?0:t.total,endAt:0,extension:false,returnToStopwatch:false}));if(natural&&settings.focusSound)playFocusSound(timer.mode!=='break'&&focusBonus(minutes,!!timer.extension)>0?'reward':'end');
    if(natural&&settings.notifications&&!document.hasFocus())notify(timer.mode==='break'?'Pause terminée':'Session de focus terminée',timer.mode==='break'?'Prêt pour la prochaine session ?':`${Math.round(minutes).toLocaleString('fr-FR')} min enregistrées.`);
    if(timer.mode!=='break'&&minutes>=1){const bonusXp=focusBonus(minutes,!!timer.extension);update(prev=>({...prev,sessions:[...prev.sessions,{id:uid(),projectId:timer.projectId,minutes,at:now(),...(bonusXp?{bonusXp}:{})}].slice(-20000)}));setFocusReward({minutes,xp:Math.floor(minutes*2)+bonusXp,extend:!timer.extension&&(natural&&minutes>=15||timer.mode==='stopwatch'&&minutes>=25),projectId:timer.projectId});toast(`${minutes.toLocaleString('fr-FR')} min enregistrées · +${Math.floor(minutes*2)+bonusXp} XP`);
    if(timer.mode==='focus'&&natural&&settings.autoBreak){const day=localDate(),count=dataRef.current.sessions.filter(s=>localDate(new Date(s.at))===day).length,long=count%settings.longBreakEvery===0,length=(long?settings.longBreakMinutes:settings.breakMinutes)*60;setTimer(t=>({...t,mode:'break',running:true,started:true,remaining:length,total:length,endAt:Date.now()+length*1000,extension:false,returnToStopwatch:false}));toast(long?'Pause longue lancée':'Pause lancée');}}else if(timer.mode==='break')toast('Pause terminée');else toast('Session trop courte : 1 min minimum');},[timer,update,toast]);
  useEffect(()=>{if(timer.running&&(timer.mode==='stopwatch'?seconds>=TIMER_LIMIT:seconds===0))finishTimer();},[seconds,timer,finishTimer]);
  useEffect(()=>{document.title=timer.running?`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')} · ${timer.mode==='break'?'Pause':'Focus'} — EpiDesk`:'EpiDesk';},[timer.running,timer.mode,seconds]);
  const trackApps=ready&&data.activity.enabled&&(data.settings.trackAlways||timer.running&&timer.mode!=='break');
  const value=useMemo<StoreValue>(()=>({data,update,current,ready,loadError,saveError,toast,timer,setTimer,finishTimer,focusReward,extendFocus,retrySave,flush,recover}),[data,update,current,ready,loadError,saveError,toast,timer,finishTimer,focusReward,extendFocus,retrySave,flush,recover]);
  const status=useMemo(()=>({saving,toasts,dismissToast}),[saving,toasts,dismissToast]);
  return <Context.Provider value={value}><StatusContext.Provider value={status}><SecondsContext.Provider value={seconds}><ActivityProvider activity={data.activity} requested={trackApps} update={update}>{children}</ActivityProvider></SecondsContext.Provider></StatusContext.Provider></Context.Provider>;
}
export function useStore(){const value=useContext(Context);if(!value)throw new Error('Store absent');return value;}
/** Remaining (or elapsed) seconds of the focus timer: changes once per second while it runs. */
export function useSeconds(){return useContext(SecondsContext);}
/** Saving indicator and toasts, kept apart from the workspace. */
export function useStatus(){return useContext(StatusContext);}
